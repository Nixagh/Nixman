use std::sync::Arc;

use nixman_core::{
    error::CoreError,
    http::{self, HttpEvent},
    model::{BodyKind, BodyTextResponse, HeaderEntry, RequestSpec, ResponseEnvelope},
};
use tauri::{State, ipc::Channel};
use tokio::io::AsyncReadExt;
use tokio_util::sync::CancellationToken;

use crate::state::AppState;

use super::app::IpcError;

impl From<CoreError> for IpcError {
    fn from(error: CoreError) -> Self {
        Self {
            code: error.code().to_owned(),
            message: error.to_string(),
            retryable: error.retryable(),
        }
    }
}

#[tauri::command]
#[specta::specta]
pub async fn send_request(
    state: State<'_, AppState>,
    request_id: String,
    spec: RequestSpec,
    variables: Vec<HeaderEntry>,
    on_event: Channel<HttpEvent>,
) -> Result<ResponseEnvelope, IpcError> {
    http::validate_request_id(&request_id)?;
    let (spec, missing) = nixman_core::vars::resolve_spec(spec, &variables);
    if !missing.is_empty() {
        tracing::debug!(?missing, "request contains unresolved variables");
    }

    let cancel = CancellationToken::new();
    state
        .cancellations
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .insert(request_id.clone(), cancel.clone());

    let _permit = state
        .semaphore
        .clone()
        .acquire_owned()
        .await
        .map_err(|_| IpcError {
            code: "INTERNAL".to_owned(),
            message: "request queue is closed".to_owned(),
            retryable: false,
        })?;

    let output_path = state.output_path(&request_id);
    let channel = on_event.clone();
    let sink = Arc::new(move |event: HttpEvent| {
        if let Err(error) = channel.send(event) {
            tracing::debug!(%error, "failed to send HTTP progress event");
        }
    });

    let result = http::send_request(
        &state.engine,
        &request_id,
        &spec,
        cancel,
        &output_path,
        sink,
    )
    .await;

    state
        .cancellations
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .remove(&request_id);

    match result {
        Ok(envelope) => {
            state.store_response(&request_id, &envelope, output_path);
            Ok(envelope)
        }
        Err(error) => {
            let _ = tokio::fs::remove_file(&output_path).await;
            Err(error.into())
        }
    }
}

#[tauri::command]
#[specta::specta]
pub fn cancel_request(state: State<'_, AppState>, request_id: String) -> Result<(), IpcError> {
    let cancellations = state
        .cancellations
        .lock()
        .unwrap_or_else(|poison| poison.into_inner());

    if let Some(token) = cancellations.get(&request_id) {
        token.cancel();
    }

    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn response_body_text(
    state: State<'_, AppState>,
    request_id: String,
    max_bytes: Option<u32>,
) -> Result<BodyTextResponse, IpcError> {
    let Some(cached) = state.cached_response(&request_id) else {
        return Err(IpcError {
            code: "NOT_FOUND".to_owned(),
            message: "response body is no longer available".to_owned(),
            retryable: false,
        });
    };

    if cached.kind == BodyKind::Binary {
        return Err(CoreError::Validation(
            "binary response bodies cannot be loaded as text".to_owned(),
        )
        .into());
    }

    let limit = u64::from(
        max_bytes
            .unwrap_or(8 * 1024 * 1024)
            .clamp(1, 50 * 1024 * 1024),
    );
    let file = tokio::fs::File::open(&cached.path)
        .await
        .map_err(|error| CoreError::Io(format!("cannot open response body: {error}")))?;
    let mut bytes = Vec::new();
    let mut reader = file.take(limit + 1);
    reader
        .read_to_end(&mut bytes)
        .await
        .map_err(|error| CoreError::Io(format!("cannot read response body: {error}")))?;

    let hit_limit = bytes.len() as u64 > limit;
    if hit_limit {
        bytes.truncate(limit as usize);
    }

    Ok(BodyTextResponse {
        text: http::decode_text(&bytes, cached.charset.as_deref()),
        truncated: hit_limit || cached.truncated,
    })
}
