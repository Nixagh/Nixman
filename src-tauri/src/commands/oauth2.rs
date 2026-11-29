use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::{
    commands::app::IpcError,
    oauth2::{BrowserOpener, OAuth2Result, OAuth2Status},
    state::AppState,
};
use nixman_core::{
    error::{CoreError, CoreResult},
    model::OAuth2Config,
};

struct SystemBrowser<'a>(&'a AppHandle);

impl BrowserOpener for SystemBrowser<'_> {
    fn open(&self, url: String) -> CoreResult<()> {
        self.0.opener().open_url(url, None::<&str>).map_err(|_| {
            CoreError::OAuth("could not open system browser for OAuth2 authorization".into())
        })
    }
}

fn result(mut config: OAuth2Config, status: OAuth2Status) -> OAuth2Result {
    config.token_ref = status.token_ref.clone();
    OAuth2Result { config, status }
}

#[tauri::command]
#[specta::specta]
pub async fn oauth2_authorize(
    app: AppHandle,
    state: State<'_, AppState>,
    config: OAuth2Config,
) -> Result<OAuth2Result, IpcError> {
    let status = state
        .oauth2
        .authorize(&config, &SystemBrowser(&app))
        .await?;
    Ok(result(config, status))
}

#[tauri::command]
#[specta::specta]
pub async fn oauth2_cancel(state: State<'_, AppState>, flow_id: String) -> Result<(), IpcError> {
    state.oauth2.cancel(&flow_id).await.map_err(Into::into)
}

#[tauri::command]
#[specta::specta]
pub async fn oauth2_refresh(
    state: State<'_, AppState>,
    config: OAuth2Config,
) -> Result<OAuth2Result, IpcError> {
    let status = state.oauth2.refresh(&config).await?;
    Ok(result(config, status))
}

#[tauri::command]
#[specta::specta]
pub async fn oauth2_logout(
    state: State<'_, AppState>,
    config: OAuth2Config,
) -> Result<OAuth2Result, IpcError> {
    state.oauth2.logout(&config).await?;
    let config = OAuth2Config {
        token_ref: None,
        ..config
    };
    let status = OAuth2Status::unauthorized(&config);
    Ok(result(config, status))
}

#[tauri::command]
#[specta::specta]
pub async fn oauth2_status(
    state: State<'_, AppState>,
    config: OAuth2Config,
) -> Result<OAuth2Status, IpcError> {
    state.oauth2.status(&config).await.map_err(Into::into)
}
