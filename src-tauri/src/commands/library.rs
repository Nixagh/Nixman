use std::sync::MutexGuard;

use nixman_core::{
    model::{AppSettings, Collection, Environment, LibrarySnapshot, Variable},
    storage::Library,
};
use tauri::State;

use crate::state::AppState;

use super::app::IpcError;

fn lock_library<'a>(state: &'a State<'a, AppState>) -> MutexGuard<'a, Library> {
    state
        .library
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
}

#[tauri::command]
#[specta::specta]
pub fn library_snapshot(state: State<'_, AppState>) -> Result<LibrarySnapshot, IpcError> {
    Ok(lock_library(&state).snapshot()?)
}

#[tauri::command]
#[specta::specta]
pub fn collection_create(state: State<'_, AppState>, name: String) -> Result<Collection, IpcError> {
    Ok(lock_library(&state).create_collection(&name)?)
}

#[tauri::command]
#[specta::specta]
pub fn collection_save(state: State<'_, AppState>, collection: Collection) -> Result<(), IpcError> {
    lock_library(&state).save_collection(&collection)?;
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn collection_delete(state: State<'_, AppState>, id: String) -> Result<(), IpcError> {
    lock_library(&state).delete_collection(&id)?;
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn environment_create(
    state: State<'_, AppState>,
    name: String,
) -> Result<Environment, IpcError> {
    Ok(lock_library(&state).create_environment(&name)?)
}

#[tauri::command]
#[specta::specta]
pub fn environment_save(
    state: State<'_, AppState>,
    environment: Environment,
) -> Result<(), IpcError> {
    lock_library(&state).save_environment(&environment)?;
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn environment_delete(state: State<'_, AppState>, id: String) -> Result<(), IpcError> {
    lock_library(&state).delete_environment(&id)?;
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn environment_activate(
    state: State<'_, AppState>,
    id: Option<String>,
) -> Result<(), IpcError> {
    lock_library(&state).activate_environment(id)?;
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn globals_save(state: State<'_, AppState>, values: Vec<Variable>) -> Result<(), IpcError> {
    lock_library(&state).save_globals(values)?;
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn settings_get(state: State<'_, AppState>) -> Result<AppSettings, IpcError> {
    Ok(lock_library(&state).settings().clone())
}

#[tauri::command]
#[specta::specta]
pub fn settings_save(
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<AppSettings, IpcError> {
    Ok(lock_library(&state).save_settings(settings)?)
}

#[tauri::command]
#[specta::specta]
pub fn library_change_location(
    state: State<'_, AppState>,
    path: String,
    copy: bool,
) -> Result<LibrarySnapshot, IpcError> {
    let mut library = lock_library(&state);
    library.change_location(path, copy)?;
    Ok(library.snapshot()?)
}

#[tauri::command]
#[specta::specta]
pub fn ui_state_load(state: State<'_, AppState>) -> Result<Option<String>, IpcError> {
    Ok(lock_library(&state).load_ui_state()?)
}

#[tauri::command]
#[specta::specta]
pub fn ui_state_save(state: State<'_, AppState>, state_json: String) -> Result<(), IpcError> {
    lock_library(&state).save_ui_state(&state_json)?;
    Ok(())
}
