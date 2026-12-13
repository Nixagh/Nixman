use nixman_core::model::RunRecord;
use tauri::State;

use crate::state::AppState;

use super::app::IpcError;
use super::library::lock_library;

const MAX_LISTED_RUNS: u32 = 500;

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
