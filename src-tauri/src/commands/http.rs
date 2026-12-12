use std::sync::Arc;

use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use nixman_core::{
    error::CoreError,
    http::{self, HttpEvent},
    model::{
        BodyBytesResponse, BodyKind, BodyTextResponse, CookieInfo, HeaderEntry, HistoryMeta,
        RequestSpec, ResponseEnvelope,
    },
    secrets::{resolve_auth, resolve_variable_entries},
    storage::history::{HistoryOutcome, build_entry},
};
use tauri::{State, ipc::Channel};
use tokio::io::AsyncReadExt;
use tokio_util::sync::CancellationToken;

use crate::state::AppState;

use super::app::IpcError;

pub(crate) fn core_error_to_ipc(error: CoreError) -> IpcError {
    IpcError {
        code: error.code().to_owned(),
        message: error.to_string(),
        retryable: error.retryable(),
    }
}

impl From<CoreError> for IpcError {
    fn from(error: CoreError) -> Self {
        core_error_to_ipc(error)
    }
}

#[tauri::command]
#[specta::specta]
pub async fn send_request(
    state: State<'_, AppState>,
    request_id: String,
    spec: RequestSpec,
    mut variables: Vec<HeaderEntry>,
    history_meta: HistoryMeta,
    mut redact_values: Vec<String>,
    on_event: Channel<HttpEvent>,
) -> Result<ResponseEnvelope, IpcError> {
    // Keep history/cookie writes and response creation in the same quiescent
    // section as application-data migration.
    let _data_operation = state.data_operation.clone().read_owned().await;
    http::validate_request_id(&request_id)?;
    let started = std::time::Instant::now();
    redact_values.extend(resolve_variable_entries(
        state.secret_store.as_ref(),
        &mut variables,
    )?);
    let mut spec = spec;
    resolve_auth(state.secret_store.as_ref(), &mut spec.auth)?;
    let (mut spec, missing) = nixman_core::vars::resolve_spec(spec, &variables);
    let history_spec = spec.clone();
    if spec.auth.kind.eq_ignore_ascii_case("oauth2") {
        let manual_authorization = spec.headers.iter().any(|header| {
            header.enabled && header.key.trim().eq_ignore_ascii_case("authorization")
        });
        if manual_authorization {
            spec.auth = nixman_core::model::Auth::default();
        } else {
            let config = spec.auth.oauth2.clone().ok_or_else(|| {
                CoreError::Validation("OAuth2 configuration is missing".to_owned())
            })?;
            let token = state.oauth2.access_token(&config).await?;
            redact_values.push(token.clone());
            spec.auth = nixman_core::model::Auth {
                kind: "bearer".to_owned(),
                token: Some(token),
                ..Default::default()
            };
        }
    }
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

    let record_history = {
        let library = state
            .library
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        library.settings().record_history
    };

    if record_history {
        let elapsed = started.elapsed().as_millis().min(u128::from(u32::MAX)) as u32;
        let outcome = match &result {
            Ok(envelope) => HistoryOutcome {
                status: envelope.status,
                status_text: &envelope.status_text,
                time_ms: envelope.timings.total_ms,
                size_bytes: envelope.body.size_bytes,
                error: None,
                content_type: envelope.body.mime.as_deref(),
                preview: envelope.body.preview_text.as_deref(),
            },
            Err(error) => HistoryOutcome {
                status: 0,
                status_text: "",
                time_ms: elapsed,
                size_bytes: 0,
                error: Some(error.to_string()),
                content_type: None,
                preview: None,
            },
        };
        let entry = build_entry(&history_meta, &history_spec, &redact_values, outcome);
        if let Err(error) = state.history.append(&entry) {
            tracing::warn!(%error, "failed to record request history");
        }
    }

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
pub fn cookies_list(state: State<'_, AppState>) -> Vec<CookieInfo> {
    state.engine.list_cookies()
}

#[tauri::command]
#[specta::specta]
pub async fn cookie_delete(
    state: State<'_, AppState>,
    domain: String,
    path: String,
    name: String,
) -> Result<bool, IpcError> {
    let _operation = state.data_operation.clone().write_owned().await;
    Ok(state.engine.delete_cookie(&domain, &path, &name)?)
}

#[tauri::command]
#[specta::specta]
pub async fn cookies_clear(state: State<'_, AppState>) -> Result<(), IpcError> {
    let _operation = state.data_operation.clone().write_owned().await;
    state.engine.clear_cookies()?;
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn response_body_save(
    state: State<'_, AppState>,
    request_id: String,
    destination: String,
) -> Result<u32, IpcError> {
    let Some(cached) = state.cached_response(&request_id) else {
        return Err(IpcError {
            code: "NOT_FOUND".to_owned(),
            message: "response body is no longer available".to_owned(),
            retryable: false,
        });
    };
    let destination = destination.trim();
    if destination.is_empty() {
        return Err(CoreError::Validation("save path is required".to_owned()).into());
    }
    let path = std::path::Path::new(destination);
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|error| CoreError::Io(format!("cannot create save folder: {error}")))?;
    }
    let bytes = tokio::fs::copy(&cached.path, path)
        .await
        .map_err(|error| CoreError::Io(format!("cannot save response body: {error}")))?;
    Ok(bytes.min(u64::from(u32::MAX)) as u32)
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

#[tauri::command]
#[specta::specta]
pub async fn response_body_bytes(
    state: State<'_, AppState>,
    request_id: String,
    max_bytes: Option<u32>,
) -> Result<BodyBytesResponse, IpcError> {
    let Some(cached) = state.cached_response(&request_id) else {
        return Err(IpcError {
            code: "NOT_FOUND".to_owned(),
            message: "response body is no longer available".to_owned(),
            retryable: false,
        });
    };

    let limit = u64::from(
        max_bytes
            .unwrap_or(10 * 1024 * 1024)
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

    Ok(BodyBytesResponse {
        data_base64: BASE64.encode(bytes),
        charset: cached.charset.clone(),
        truncated: hit_limit || cached.truncated,
    })
}
