use nixman_core::model::HistoryEntry;
use tauri::State;

use crate::state::AppState;

use super::app::IpcError;

#[tauri::command]
#[specta::specta]
pub fn history_list(
    state: State<'_, AppState>,
    limit: Option<u32>,
) -> Result<Vec<HistoryEntry>, IpcError> {
    let mut entries = state.history.list()?;
    entries.reverse();
    if let Some(limit) = limit {
        entries.truncate(limit.min(10_000) as usize);
    }
    Ok(entries)
}

#[tauri::command]
#[specta::specta]
pub async fn history_clear(state: State<'_, AppState>) -> Result<(), IpcError> {
    let _operation = state.data_operation.clone().write_owned().await;
    state.history.clear()?;
    Ok(())
}
