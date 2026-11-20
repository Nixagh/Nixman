use serde::Serialize;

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
