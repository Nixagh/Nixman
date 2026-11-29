use serde::{Deserialize, Serialize};

use super::collection::Auth;

/// HTTP request as sent by the UI.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RequestSpec {
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub query: Vec<HeaderEntry>,
    #[serde(default)]
    pub headers: Vec<HeaderEntry>,
    #[serde(default)]
    pub body: RequestBody,
    #[serde(default)]
    pub auth: Auth,
    #[serde(default)]
    pub network: NetworkOptions,
    #[serde(default = "default_timeout_ms")]
    pub timeout_ms: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct NetworkOptions {
    pub follow_redirects: bool,
    pub max_redirects: u32,
    pub verify_tls: bool,
    pub http2: bool,
    pub proxy_mode: String,
    pub proxy_url: String,
    pub no_proxy: String,
}

impl Default for NetworkOptions {
    fn default() -> Self {
        Self {
            follow_redirects: true,
            max_redirects: 10,
            verify_tls: true,
            http2: true,
            proxy_mode: "none".to_owned(),
            proxy_url: String::new(),
            no_proxy: String::new(),
        }
    }
}

fn default_timeout_ms() -> u32 {
    30_000
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HeaderEntry {
    pub key: String,
    pub value: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secret_ref: Option<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(
    tag = "mode",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum RequestBody {
    #[default]
    None,
    Raw {
        content: String,
        #[serde(default)]
        language: String,
    },
    Urlencoded {
        entries: Vec<HeaderEntry>,
    },
    FormData {
        entries: Vec<FormEntry>,
    },
    Binary {
        file_path: String,
    },
    Graphql {
        query: String,
        #[serde(default)]
        variables: String,
        #[serde(default)]
        operation_name: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FormEntry {
    pub key: String,
    #[serde(default)]
    pub value: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(rename = "type", default = "default_form_entry_kind")]
    pub kind: String,
}

fn default_form_entry_kind() -> String {
    "text".to_owned()
}
