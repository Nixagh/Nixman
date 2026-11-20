use std::sync::Mutex;

use tauri::Manager;
use tracing_subscriber::EnvFilter;

/// Initialise file logging and a panic hook.
///
/// Logs go to the OS app log directory (`app_log_dir()`), one file per day.
pub fn init(app: &tauri::AppHandle) {
    let log_dir = app.path().app_log_dir().unwrap_or_else(|error| {
        eprintln!("could not resolve app log dir: {error}");
        std::env::temp_dir().join("nixman-logs")
    });

    if let Err(error) = std::fs::create_dir_all(&log_dir) {
        eprintln!("could not create log dir {}: {error}", log_dir.display());
    }

    let file_appender = tracing_appender::rolling::daily(&log_dir, "nixman.log");
    let (non_blocking, guard) = tracing_appender::non_blocking(file_appender);
    // Keep the worker guard alive for the whole app lifetime.
    app.manage(Mutex::new(guard));

    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("info,nixman_lib=debug,nixman_core=debug"));

    if let Err(error) = tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_writer(non_blocking)
        .with_ansi(false)
        .try_init()
    {
        eprintln!("could not install tracing subscriber: {error}");
    }

    std::panic::set_hook(Box::new(|info| {
        tracing::error!(panic = %info, "unhandled panic");
    }));

    tracing::debug!(path = %log_dir.display(), "file logging initialised");
}
