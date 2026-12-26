mod commands;
mod logging;
mod oauth2;
mod state;

use tauri::Manager;
use tauri_specta::Builder;

/// Shared specta builder so the app and the bindings exporter stay in sync.
pub fn specta_builder() -> Builder<tauri::Wry> {
    Builder::<tauri::Wry>::new().commands(tauri_specta::collect_commands![
        commands::app::app_info,
        commands::app::application_data_folder,
        commands::app::application_data_change_location,
        commands::app::open_app_folder,
        commands::app::application_restart,
        commands::http::send_request,
        commands::http::cancel_request,
        commands::http::response_body_text,
        commands::http::response_body_bytes,
        commands::http::response_body_save,
        commands::http::cookies_list,
        commands::http::cookie_delete,
        commands::http::cookies_clear,
        commands::ws::ws_connect,
        commands::ws::ws_send,
        commands::ws::ws_close,
        commands::grpc::grpc_load_protos,
        commands::grpc::grpc_read_proto,
        commands::grpc::grpc_invoke,
        commands::oauth2::oauth2_authorize,
        commands::oauth2::oauth2_cancel,
        commands::oauth2::oauth2_refresh,
        commands::oauth2::oauth2_logout,
        commands::oauth2::oauth2_status,
        commands::history::history_list,
        commands::history::history_clear,
        commands::runs::runs_list,
        commands::runs::runs_append,
        commands::runs::runs_delete,
        commands::runs::runs_clear,
        commands::runs::runs_export,
        commands::postman::postman_import,
        commands::postman::postman_export_collection,
        commands::postman::postman_export_environment,
        commands::script::run_scripts,
        commands::library::library_snapshot,
        commands::library::collection_create,
        commands::library::collection_save,
        commands::library::collection_export_native,
        commands::library::collection_delete,
        commands::library::environment_create,
        commands::library::environment_save,
        commands::library::environment_delete,
        commands::library::environment_activate,
        commands::library::globals_save,
        commands::library::secret_resolve,
        commands::library::secret_reveal,
        commands::library::keychain_test,
        commands::library::settings_get,
        commands::library::settings_save,
        commands::library::library_change_location,
        commands::library::ui_state_load,
        commands::library::ui_state_save
    ])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = specta_builder();

    tauri::Builder::default()
        // single-instance must be the first plugin registered.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(builder.invoke_handler())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                window.state::<state::AppState>().shutdown_ws();
            }
        })
        .setup(|app| {
            let window = app
                .get_webview_window("main")
                .ok_or("main window was not created")?;

            // Configure decorations while the window is still hidden so Windows
            // never flashes the native titlebar before the custom titlebar renders.
            #[cfg(target_os = "windows")]
            window.set_decorations(false)?;
            window.show()?;

            logging::init(app.handle());
            app.manage(state::AppState::new(app.handle())?);
            tracing::info!(
                app_version = env!("CARGO_PKG_VERSION"),
                core_version = nixman_core::VERSION,
                "Nixman started"
            );
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Nixman");
}
