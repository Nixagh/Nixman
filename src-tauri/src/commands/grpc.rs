use std::sync::Arc;

use nixman_core::{
    error::CoreError,
    grpc::{self, GrpcCallResult, GrpcCallSpec, GrpcEvent, MAX_PROTO_FILE_BYTES, ProtoCatalog},
    http,
    model::{HeaderEntry, ProtoFile},
    secrets::resolve_variable_entries,
};
use tauri::{State, ipc::Channel};
use tokio_util::sync::CancellationToken;

use crate::state::AppState;

use super::app::IpcError;

/// Compiled descriptors are cached per collection so switching tabs costs one compile.
const MAX_CACHED_SCOPES: usize = 16;

/// Compiles the `.proto` text of one scope and returns the service tree for the picker.
#[tauri::command]
#[specta::specta]
pub async fn grpc_load_protos(
    state: State<'_, AppState>,
    scope_id: String,
    files: Vec<ProtoFile>,
) -> Result<ProtoCatalog, IpcError> {
    // Compiling touches no application data, but it must not run during a migration.
    let _data_operation = state.data_operation.clone().read_owned().await;
    http::validate_request_id(&scope_id)?;
    let compiled = grpc::compile_protos(&files)?;
    let catalog = compiled.catalog().clone();
    let mut cache = state
        .grpc_protos
        .lock()
        .unwrap_or_else(|poison| poison.into_inner());
    if cache.len() >= MAX_CACHED_SCOPES && !cache.contains_key(&scope_id) {
        // Each entry holds descriptors that can reach megabytes; dropping the whole cache
        // is cheaper than tracking recency for something a session uses in one scope.
        cache.clear();
    }
    cache.insert(scope_id, Arc::new(compiled));
    Ok(catalog)
}

/// Reads one `.proto` the user picked in the open dialog. The path never comes from the webview,
/// so the guard is the extension plus the same size cap the compiler enforces.
#[tauri::command]
#[specta::specta]
pub async fn grpc_read_proto(state: State<'_, AppState>, path: String) -> Result<String, IpcError> {
    let _data_operation = state.data_operation.clone().read_owned().await;
    let trimmed = path.trim();
    if !trimmed.to_ascii_lowercase().ends_with(".proto") {
        return Err(CoreError::Validation("select a .proto file".to_owned()).into());
    }
    let path = trimmed.to_owned();
    let meta = tokio::fs::metadata(&path)
        .await
        .map_err(|error| CoreError::Io(format!("cannot read proto file: {error}")))?;
    if meta.len() > MAX_PROTO_FILE_BYTES as u64 {
        return Err(CoreError::Validation(format!(
            "proto file exceeds the {} KiB limit",
            MAX_PROTO_FILE_BYTES / 1024
        ))
        .into());
    }
    tokio::fs::read_to_string(&path)
        .await
        .map_err(|error| CoreError::Io(format!("cannot read proto file: {error}")).into())
}

/// Runs one unary or server-streaming call. The gRPC status stays a result, so a
/// PERMISSION_DENIED answer reaches the UI as a response, not as a failed command.
#[tauri::command]
#[specta::specta]
pub async fn grpc_invoke(
    state: State<'_, AppState>,
    request_id: String,
    scope_id: String,
    spec: GrpcCallSpec,
    mut variables: Vec<HeaderEntry>,
    on_event: Channel<GrpcEvent>,
) -> Result<GrpcCallResult, IpcError> {
    let _data_operation = state.data_operation.clone().read_owned().await;
    http::validate_request_id(&request_id)?;
    let compiled = {
        let cache = state
            .grpc_protos
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        cache
            .get(&scope_id)
            .cloned()
            .ok_or_else(|| CoreError::NotFound(format!("no protos are loaded for '{scope_id}'")))?
    };

    // Metadata and message may both reference a keychain entry through a variable.
    resolve_variable_entries(state.secret_store.as_ref(), &mut variables)?;
    let mut spec = spec;
    resolve_variable_entries(state.secret_store.as_ref(), &mut spec.metadata)?;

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

    let channel = on_event.clone();
    let sink = Arc::new(move |event: GrpcEvent| {
        if let Err(error) = channel.send(event) {
            tracing::debug!(%error, "failed to send gRPC event");
        }
    });

    let result = grpc::invoke(&compiled, spec, &variables, cancel, sink).await;
    state
        .cancellations
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .remove(&request_id);
    Ok(result?)
}
