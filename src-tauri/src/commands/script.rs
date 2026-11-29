use std::sync::Arc;

use nixman_core::{
    error::CoreError,
    http,
    model::{Auth, HeaderEntry, NetworkOptions, RequestBody, RequestSpec},
    script::{
        ScriptAuxRequest, ScriptAuxResponse, ScriptHeader, ScriptRunInput, ScriptRunOutput,
        ScriptSendBridge, run_scripts as execute_scripts,
    },
    secrets::{resolve_script_scopes, restore_script_scopes},
};
use tauri::State;
use tokio_util::sync::CancellationToken;

use crate::state::AppState;

use super::app::IpcError;

const MAX_SCRIPT_RESPONSE_BYTES: u64 = 10 * 1024 * 1024;

#[tauri::command]
#[specta::specta]
pub async fn run_scripts(
    state: State<'_, AppState>,
    input: ScriptRunInput,
    network: NetworkOptions,
) -> Result<ScriptRunOutput, IpcError> {
    let engine = state.engine.clone();
    let handle = tokio::runtime::Handle::current();
    let responses_dir = state.responses_dir.clone();
    let bridge: ScriptSendBridge = Arc::new(move |request: ScriptAuxRequest| {
        handle
            .block_on(send_aux_request(&engine, &responses_dir, request, &network))
            .map_err(|error| error.to_string())
    });
    let mut input = input;
    resolve_script_scopes(state.secret_store.as_ref(), &mut input.scopes)?;
    let resolved_scopes = input.scopes.clone();
    let mut output = execute_scripts(input, bridge).await?;
    restore_script_scopes(&resolved_scopes, &mut output.scopes)?;
    Ok(output)
}

async fn send_aux_request(
    engine: &http::HttpEngine,
    responses_dir: &std::path::Path,
    request: ScriptAuxRequest,
    network: &NetworkOptions,
) -> Result<ScriptAuxResponse, CoreError> {
    let request_id = format!("script-{}", nixman_core::model::new_id());
    http::validate_request_id(&request_id)?;
    let spec = RequestSpec {
        method: request.method,
        url: request.url,
        query: Vec::new(),
        headers: request
            .headers
            .into_iter()
            .filter(|header| !header.key.trim().is_empty())
            .map(|header| HeaderEntry {
                key: header.key,
                value: header.value,
                enabled: true,
                secret_ref: None,
            })
            .collect(),
        body: request
            .body
            .map(|content| RequestBody::Raw {
                content,
                language: "text".to_owned(),
            })
            .unwrap_or(RequestBody::None),
        auth: Auth::default(),
        network: network.clone(),
        timeout_ms: request.timeout_ms.clamp(1_000, 600_000),
    };
    let output_path = responses_dir.join(format!("{request_id}.bin"));
    let envelope = http::send_request(
        engine,
        &request_id,
        &spec,
        CancellationToken::new(),
        &output_path,
        Arc::new(|_| {}),
    )
    .await?;

    let read_limit = MAX_SCRIPT_RESPONSE_BYTES + 1;
    let bytes = tokio::fs::read(&output_path)
        .await
        .map_err(|error| CoreError::Io(format!("cannot read script response body: {error}")))?;
    let _ = tokio::fs::remove_file(&output_path).await;
    if bytes.len() as u64 > read_limit {
        return Err(CoreError::Validation(
            "pm.sendRequest response exceeds the 10MB script limit".to_owned(),
        ));
    }
    let body = http::decode_text(&bytes, envelope.body.charset.as_deref());

    Ok(ScriptAuxResponse {
        code: envelope.status,
        status: envelope.status_text,
        headers: envelope
            .headers
            .into_iter()
            .map(|header| ScriptHeader {
                key: header.key,
                value: header.value,
            })
            .collect(),
        body,
        response_time_ms: envelope.timings.total_ms,
        response_size: envelope.body.size_bytes,
    })
}
