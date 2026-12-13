use std::sync::MutexGuard;

use nixman_core::{
    error::CoreError,
    model::{
        AppSettings, Collection, CollectionExportReport, Environment, LibrarySnapshot, Variable,
    },
    postman::collection_contains_secrets,
    secrets::{
        SecretStore, new_secret_ref, protect_collection, protect_environment, protect_globals,
    },
    storage::{Library, export_collection_json},
};
use tauri::State;

use crate::state::AppState;

use super::app::IpcError;

pub(crate) fn lock_library<'a>(state: &'a State<'a, AppState>) -> MutexGuard<'a, Library> {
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
    let library = lock_library(&state);
    let mut collection = collection;
    let enabled = library.settings().keychain_enabled;
    protect_collection(state.secret_store.as_ref(), &mut collection, enabled)?;
    library.save_collection(&collection)?;
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn collection_export_native(
    state: State<'_, AppState>,
    collection_id: String,
    path: String,
) -> Result<CollectionExportReport, IpcError> {
    let path = path.trim();
    if path.is_empty() {
        return Err(CoreError::Validation("export path is required".to_owned()).into());
    }
    let library = lock_library(&state);
    let snapshot = library.snapshot()?;
    let collection = snapshot
        .collections
        .iter()
        .find(|item| item.id == collection_id)
        .ok_or_else(|| IpcError {
            code: "NOT_FOUND".to_owned(),
            message: "collection no longer exists".to_owned(),
            retryable: false,
        })?;
    let bytes = export_collection_json(collection)?;
    let path = std::path::Path::new(path);
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        std::fs::create_dir_all(parent)
            .map_err(|error| CoreError::Io(format!("cannot create export folder: {error}")))?;
    }
    std::fs::write(path, &bytes)
        .map_err(|error| CoreError::Io(format!("cannot write export file: {error}")))?;
    Ok(CollectionExportReport {
        bytes: bytes.len().min(u32::MAX as usize) as u32,
        contains_secrets: collection_contains_secrets(collection),
    })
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
    let library = lock_library(&state);
    let mut environment = environment;
    let enabled = library.settings().keychain_enabled;
    protect_environment(state.secret_store.as_ref(), &mut environment, enabled)?;
    library.save_environment(&environment)?;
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
    let library = lock_library(&state);
    let mut values = values;
    let enabled = library.settings().keychain_enabled;
    protect_globals(state.secret_store.as_ref(), &mut values, enabled)?;
    library.save_globals(values)?;
    Ok(())
}

#[derive(serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SecretValue {
    pub r#ref: String,
    pub value: String,
}

fn resolve_ref(store: &dyn SecretStore, secret_ref: &str) -> Result<String, IpcError> {
    if secret_ref
        .strip_prefix("nixman:")
        .is_none_or(|suffix| suffix.is_empty())
    {
        return Err(CoreError::Validation("invalid secret reference".to_owned()).into());
    }
    store
        .get(secret_ref)?
        .ok_or_else(|| CoreError::Keychain("secret reference was not found".to_owned()).into())
}

#[tauri::command]
#[specta::specta]
pub fn secret_resolve(
    state: State<'_, AppState>,
    refs: Vec<String>,
) -> Result<Vec<SecretValue>, IpcError> {
    refs.iter()
        .map(|secret_ref| {
            Ok(SecretValue {
                r#ref: secret_ref.clone(),
                value: resolve_ref(state.secret_store.as_ref(), secret_ref)?,
            })
        })
        .collect()
}

#[tauri::command]
#[specta::specta]
pub fn secret_reveal(state: State<'_, AppState>, secret_ref: String) -> Result<String, IpcError> {
    resolve_ref(state.secret_store.as_ref(), &secret_ref)
}

#[tauri::command]
#[specta::specta]
pub fn keychain_test(state: State<'_, AppState>) -> Result<bool, IpcError> {
    let reference = new_secret_ref();
    let canary = format!("nixman-keychain-test-{}", nixman_core::model::new_id());
    state.secret_store.set(&reference, &canary)?;
    let read = state.secret_store.get(&reference);
    let cleanup = state.secret_store.delete(&reference);
    let value = read?;
    cleanup?;
    Ok(value.as_deref() == Some(canary.as_str()))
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
