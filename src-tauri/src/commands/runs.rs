use nixman_core::{error::CoreError, model::RunRecord};
use tauri::State;

use crate::state::AppState;

use super::app::IpcError;
use super::library::lock_library;

const MAX_LISTED_RUNS: u32 = 500;
const MAX_EXPORT_BYTES: usize = 8 * 1024 * 1024;

#[tauri::command]
#[specta::specta]
pub fn runs_list(
    state: State<'_, AppState>,
    collection_id: Option<String>,
    limit: Option<u32>,
) -> Result<Vec<RunRecord>, IpcError> {
    let mut records = state.runs.list()?;
    records.reverse();
    if let Some(collection_id) = collection_id.filter(|value| !value.trim().is_empty()) {
        records.retain(|record| record.collection_id == collection_id);
    }
    records.truncate(limit.unwrap_or(200).clamp(1, MAX_LISTED_RUNS) as usize);
    Ok(records)
}

#[tauri::command]
#[specta::specta]
pub async fn runs_append(state: State<'_, AppState>, record: RunRecord) -> Result<(), IpcError> {
    let _operation = state.data_operation.clone().write_owned().await;
    let max_per_target = {
        let library = lock_library(&state);
        library.settings().runs_max_per_target
    };
    state.runs.append(&record, max_per_target)?;
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn runs_delete(state: State<'_, AppState>, ids: Vec<String>) -> Result<u32, IpcError> {
    let _operation = state.data_operation.clone().write_owned().await;
    let removed = state.runs.delete(&ids)?;
    Ok(removed as u32)
}

#[tauri::command]
#[specta::specta]
pub async fn runs_clear(
    state: State<'_, AppState>,
    collection_id: Option<String>,
) -> Result<u32, IpcError> {
    let _operation = state.data_operation.clone().write_owned().await;
    let removed = state.runs.clear(collection_id.as_deref())?;
    Ok(removed as u32)
}

/// Writes a run export the frontend has already shaped. The extension allowlist keeps a
/// mistyped path from landing a CSV somewhere the shell would later treat as executable.
#[tauri::command]
#[specta::specta]
pub async fn runs_export(
    state: State<'_, AppState>,
    path: String,
    contents: String,
) -> Result<u32, IpcError> {
    let _operation = state.data_operation.clone().write_owned().await;
    let path = path.trim();
    if path.is_empty() {
        return Err(CoreError::Validation("export path is required".to_owned()).into());
    }
    let extension = std::path::Path::new(path)
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
        .unwrap_or_default();
    if extension != "csv" && extension != "json" {
        return Err(CoreError::Validation(format!(
            "export must end in .csv or .json, got .{extension}"
        ))
        .into());
    }
    let bytes = contents.as_bytes();
    if bytes.len() > MAX_EXPORT_BYTES {
        return Err(CoreError::Validation(format!(
            "export is too large to write ({} bytes)",
            bytes.len()
        ))
        .into());
    }
    let target = std::path::Path::new(path);
    if let Some(parent) = target.parent()
        && !parent.as_os_str().is_empty()
    {
        std::fs::create_dir_all(parent)
            .map_err(|error| CoreError::Io(format!("cannot create export folder: {error}")))?;
    }
    std::fs::write(target, bytes)
        .map_err(|error| CoreError::Io(format!("cannot write export file: {error}")))?;
    Ok(bytes.len().min(u32::MAX as usize) as u32)
}
