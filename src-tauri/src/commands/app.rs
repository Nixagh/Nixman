use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::state::AppState;
use nixman_core::error::CoreError;

/// Serialisable error envelope returned to the frontend.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct IpcError {
    pub code: String,
    pub message: String,
    pub retryable: bool,
}

/// Basic app metadata used by the shell to prove typed IPC works.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub core_version: String,
    pub platform: String,
    pub arch: String,
}

#[tauri::command]
#[specta::specta]
pub fn app_info() -> Result<AppInfo, IpcError> {
    tracing::debug!("app_info requested over IPC");
    Ok(AppInfo {
        name: "Nixman".to_owned(),
        version: env!("CARGO_PKG_VERSION").to_owned(),
        core_version: nixman_core::VERSION.to_owned(),
        platform: std::env::consts::OS.to_owned(),
        arch: std::env::consts::ARCH.to_owned(),
    })
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ApplicationDataLocation {
    pub path: String,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ApplicationDataMigration {
    pub source_path: String,
    pub destination_path: String,
    pub restart_required: bool,
}

#[tauri::command]
#[specta::specta]
pub fn application_data_folder(state: State<'_, AppState>) -> ApplicationDataLocation {
    let library = state
        .library
        .lock()
        .unwrap_or_else(|poison| poison.into_inner());
    ApplicationDataLocation {
        path: library.app_data_dir().to_string_lossy().into_owned(),
    }
}

#[tauri::command]
#[specta::specta]
pub async fn application_data_change_location(
    state: State<'_, AppState>,
    destination: String,
) -> Result<ApplicationDataMigration, IpcError> {
    let _operation = state.data_operation.clone().write_owned().await;
    if !state
        .cancellations
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .is_empty()
    {
        return Err(nixman_core::error::CoreError::Validation(
            "wait for active requests to finish before changing application data".to_owned(),
        )
        .into());
    }
    let library = state
        .library
        .lock()
        .unwrap_or_else(|poison| poison.into_inner());
    // Capture cookies held in memory, including session cookies.
    state.engine.save_cookies()?;
    let source = library.app_data_dir().to_path_buf();
    let destination = nixman_core::storage::stage_data_location(
        &state.config_dir,
        &source,
        std::path::Path::new(&destination),
    )?;
    tracing::info!(from = %source.display(), to = %destination.display(), "application data staged");
    Ok(ApplicationDataMigration {
        source_path: source.to_string_lossy().into_owned(),
        destination_path: destination.to_string_lossy().into_owned(),
        restart_required: true,
    })
}

#[tauri::command]
#[specta::specta]
pub fn open_app_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<(), IpcError> {
    let requested = std::path::Path::new(&path);
    let canonical = std::fs::canonicalize(requested).map_err(|error| {
        CoreError::Io(format!(
            "cannot resolve folder {}: {error}",
            requested.display()
        ))
    })?;
    let library = state
        .library
        .lock()
        .unwrap_or_else(|poison| poison.into_inner());
    let library_root = std::fs::canonicalize(library.root())
        .map_err(|error| CoreError::Io(format!("cannot resolve library folder: {error}")))?;
    let app_data_root = std::fs::canonicalize(library.app_data_dir()).map_err(|error| {
        CoreError::Io(format!("cannot resolve application data folder: {error}"))
    })?;
    if canonical != library_root && canonical != app_data_root {
        return Err(CoreError::Validation(
            "only the Library and Application data folders can be opened".to_owned(),
        )
        .into());
    }
    app.opener()
        .open_path(canonical.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|error| IpcError {
            code: "OPEN_FOLDER".to_owned(),
            message: format!("could not open folder: {error}"),
            retryable: false,
        })
}

#[tauri::command]
#[specta::specta]
pub fn application_restart(app: tauri::AppHandle) -> Result<(), IpcError> {
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_info_reports_versions() {
        let info = app_info().expect("app_info should succeed");

        assert_eq!(info.name, "Nixman");
        assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
        assert_eq!(info.core_version, nixman_core::VERSION);
    }
}
