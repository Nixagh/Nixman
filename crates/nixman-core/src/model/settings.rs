use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub library_path: String,
    pub active_environment_id: Option<String>,
    pub record_history: bool,
    pub history_max_entries: u32,
    pub record_runs: bool,
    pub runs_max_per_target: u32,
    pub max_response_bytes: u32,
    pub default_timeout_ms: u32,
    pub follow_redirects: bool,
    pub max_redirects: u32,
    pub verify_tls: bool,
    pub http2: bool,
    pub theme: String,
    pub proxy_mode: String,
    pub proxy_url: String,
    pub no_proxy: String,
    pub script_timeout_ms: u32,
    pub allow_send_request_in_scripts: bool,
    pub scripts_enabled: bool,
    pub default_save_path: String,
    pub save_without_prompt: bool,
    pub keychain_enabled: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            library_path: String::new(),
            active_environment_id: None,
            record_history: true,
            history_max_entries: 10_000,
            record_runs: true,
            runs_max_per_target: 30,
            max_response_bytes: 52_428_800,
            default_timeout_ms: 30_000,
            follow_redirects: true,
            max_redirects: 10,
            verify_tls: true,
            http2: true,
            theme: "system".to_owned(),
            proxy_mode: "none".to_owned(),
            proxy_url: String::new(),
            no_proxy: String::new(),
            script_timeout_ms: 5_000,
            allow_send_request_in_scripts: true,
            scripts_enabled: true,
            default_save_path: String::new(),
            save_without_prompt: false,
            keychain_enabled: false,
        }
    }
}
