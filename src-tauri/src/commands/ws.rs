use std::sync::Arc;

use nixman_core::{
    error::CoreError,
    http,
    model::HeaderEntry,
    secrets::{resolve_auth, resolve_variable_entries},
    ws::{self, WsConnectSpec, WsEvent, WsMessage},
};
use tauri::{State, ipc::Channel};

use crate::state::AppState;

use super::app::IpcError;

#[tauri::command]
#[specta::specta]
pub async fn ws_connect(
    state: State<'_, AppState>,
    connection_id: String,
    spec: WsConnectSpec,
    mut variables: Vec<HeaderEntry>,
    on_event: Channel<WsEvent>,
) -> Result<(), IpcError> {
    http::validate_request_id(&connection_id)?;
    let _connect_guard = state.ws_connect_lock.lock().await;
    {
        let mut connections = state
            .ws_connections
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        connections.retain(|_, connection| !connection.is_closed());
        if connections.contains_key(&connection_id) {
            return Err(CoreError::Validation(format!(
                "WebSocket tab '{connection_id}' is already connected"
            ))
            .into());
        }
    }

    let channel = on_event.clone();
    let sink = Arc::new(move |event: WsEvent| {
        if let Err(error) = channel.send(event) {
            tracing::debug!(%error, "failed to send WebSocket event");
        }
    });
    resolve_variable_entries(state.secret_store.as_ref(), &mut variables)?;
    let mut spec = spec;
    resolve_auth(state.secret_store.as_ref(), &mut spec.auth)?;
    if spec.auth.kind.eq_ignore_ascii_case("oauth2") {
        return Err(CoreError::Validation(
            "OAuth2 is not supported for WebSocket connections in v1.1".to_owned(),
        )
        .into());
    }
    let connection = ws::connect(spec, &variables, sink).await?;
    state
        .ws_connections
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .insert(connection_id, Arc::new(connection));
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn ws_send(
    state: State<'_, AppState>,
    connection_id: String,
    message: WsMessage,
) -> Result<(), IpcError> {
    let connection = {
        let connections = state
            .ws_connections
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        connections
            .get(&connection_id)
            .cloned()
            .ok_or_else(|| CoreError::NotFound("WebSocket connection is not open".to_owned()))?
    };
    connection.send(message).await?;
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn ws_close(
    state: State<'_, AppState>,
    connection_id: String,
    code: Option<u16>,
    reason: Option<String>,
) -> Result<(), IpcError> {
    let connection = state
        .ws_connections
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .remove(&connection_id)
        .ok_or_else(|| CoreError::NotFound("WebSocket connection is not open".to_owned()))?;
    connection.close(code, reason).await?;
    Ok(())
}
