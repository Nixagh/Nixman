use serde::{Deserialize, Deserializer, Serialize};

use super::request::{HeaderEntry, RequestBody};

pub const SCHEMA_VERSION: u32 = 2;

pub(crate) fn default_schema_version() -> u32 {
    1
}

pub(crate) fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CollectionExportReport {
    pub bytes: u32,
    pub contains_secrets: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    #[serde(default = "collection_kind")]
    pub kind: String,
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub variables: Vec<Variable>,
    #[serde(default)]
    pub auth: Auth,
    #[serde(default)]
    pub scripts: Scripts,
    #[serde(default)]
    pub items: Vec<Item>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub proto_files: Vec<ProtoFile>,
    #[serde(flatten)]
    #[specta(skip)]
    pub extras: serde_json::Map<String, serde_json::Value>,
}

fn collection_kind() -> String {
    "collection".to_owned()
}

impl Collection {
    pub fn new(name: impl Into<String>) -> Self {
        Self {
            schema_version: SCHEMA_VERSION,
            kind: collection_kind(),
            id: super::new_id(),
            name: name.into(),
            description: String::new(),
            variables: Vec::new(),
            auth: Auth::default(),
            scripts: Scripts::default(),
            items: Vec::new(),
            proto_files: Vec::new(),
            extras: serde_json::Map::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProtoFile {
    pub id: String,
    pub name: String,
    pub content: String,
    pub size_bytes: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Item {
    Folder(Folder),
    Request(Request),
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub variables: Vec<Variable>,
    #[serde(default)]
    pub auth: Auth,
    #[serde(default)]
    pub scripts: Scripts,
    #[serde(default)]
    pub items: Vec<Item>,
}

impl Folder {
    pub fn new(name: impl Into<String>) -> Self {
        Self {
            id: super::new_id(),
            name: name.into(),
            description: String::new(),
            variables: Vec::new(),
            auth: Auth::default(),
            scripts: Scripts::default(),
            items: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default, deserialize_with = "deserialize_protocol")]
    #[specta(type = RequestProtocol)]
    pub protocol: RequestProtocol,
    #[serde(default = "default_method")]
    pub method: String,
    #[serde(default)]
    pub url: UrlSpec,
    #[serde(default)]
    pub headers: Vec<HeaderEntry>,
    #[serde(default)]
    pub body: RequestBody,
    #[serde(default)]
    pub auth: Auth,
    #[serde(default)]
    pub scripts: Scripts,
    #[serde(default)]
    pub settings: RequestSettings,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grpc: Option<Box<GrpcConfig>>,
}

fn default_method() -> String {
    "GET".to_owned()
}

impl Request {
    pub fn new(
        name: impl Into<String>,
        method: impl Into<String>,
        raw_url: impl Into<String>,
    ) -> Self {
        Self {
            id: super::new_id(),
            name: name.into(),
            description: String::new(),
            protocol: RequestProtocol::Http,
            method: method.into(),
            url: UrlSpec {
                raw: raw_url.into(),
                ..UrlSpec::default()
            },
            headers: Vec::new(),
            body: RequestBody::None,
            auth: Auth::default(),
            scripts: Scripts::default(),
            settings: RequestSettings::default(),
            grpc: None,
        }
    }

    pub fn new_grpc(name: impl Into<String>, raw_url: impl Into<String>) -> Self {
        Self {
            id: super::new_id(),
            name: name.into(),
            description: String::new(),
            protocol: RequestProtocol::Grpc,
            method: "POST".to_owned(),
            url: UrlSpec {
                raw: raw_url.into(),
                ..UrlSpec::default()
            },
            headers: Vec::new(),
            body: RequestBody::None,
            auth: Auth::default(),
            scripts: Scripts::default(),
            settings: RequestSettings::default(),
            grpc: Some(Box::default()),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UrlSpec {
    #[serde(default)]
    pub raw: String,
    #[serde(default)]
    pub query: Vec<HeaderEntry>,
    #[serde(default)]
    pub path_variables: Vec<PathVariable>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PathVariable {
    pub key: String,
    #[serde(default)]
    pub value: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Scripts {
    #[serde(default)]
    pub pre_request: String,
    #[serde(default)]
    pub tests: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Variable {
    pub key: String,
    #[serde(default)]
    pub value: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub secret: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secret_ref: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Auth {
    #[serde(rename = "type", default = "default_auth_kind")]
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    #[serde(rename = "in", default, skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub oauth2: Option<OAuth2Config>,
}

fn default_auth_kind() -> String {
    "inherit".to_owned()
}

impl Default for Auth {
    fn default() -> Self {
        Self {
            kind: default_auth_kind(),
            username: None,
            password: None,
            token: None,
            key: None,
            value: None,
            location: None,
            password_ref: None,
            token_ref: None,
            value_ref: None,
            oauth2: None,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OAuth2Config {
    pub profile_id: String,
    pub authorization_url: String,
    pub token_url: String,
    pub client_id: String,
    #[serde(default)]
    pub scopes: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audience: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub callback_port: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token_ref: Option<String>,
}

fn deserialize_protocol<'de, D>(deserializer: D) -> Result<RequestProtocol, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(Option::<RequestProtocol>::deserialize(deserializer)?.unwrap_or_default())
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum RequestProtocol {
    #[default]
    Http,
    Websocket,
    Grpc,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum GrpcMethodKind {
    #[default]
    Unary,
    ServerStreaming,
    ClientStreaming,
    BidiStreaming,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GrpcConfig {
    #[serde(default)]
    pub service: String,
    #[serde(default)]
    pub method: String,
    #[serde(default)]
    pub proto_file_ids: Vec<String>,
    #[serde(default = "default_grpc_message")]
    pub message: String,
    #[serde(default)]
    pub metadata: Vec<HeaderEntry>,
    #[serde(default = "default_timeout_ms")]
    pub deadline_ms: u32,
    #[serde(default)]
    pub streaming: GrpcMethodKind,
}

fn default_grpc_message() -> String {
    "{}".to_owned()
}

impl Default for GrpcConfig {
    fn default() -> Self {
        Self {
            service: String::new(),
            method: String::new(),
            proto_file_ids: Vec::new(),
            message: default_grpc_message(),
            metadata: Vec::new(),
            deadline_ms: default_timeout_ms(),
            streaming: GrpcMethodKind::Unary,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RequestSettings {
    #[serde(default = "default_true")]
    pub follow_redirects: bool,
    #[serde(default = "default_max_redirects")]
    pub max_redirects: u32,
    #[serde(default = "default_timeout_ms")]
    pub timeout_ms: u32,
    #[serde(default = "default_connect_timeout_ms")]
    pub connect_timeout_ms: u32,
    #[serde(default)]
    pub subprotocols: Vec<String>,
    #[serde(default = "default_true")]
    pub verify_tls: bool,
    #[serde(default = "default_true")]
    pub http2: bool,
}

fn default_max_redirects() -> u32 {
    10
}

fn default_timeout_ms() -> u32 {
    30_000
}

fn default_connect_timeout_ms() -> u32 {
    10_000
}

impl Default for RequestSettings {
    fn default() -> Self {
        Self {
            follow_redirects: true,
            max_redirects: default_max_redirects(),
            timeout_ms: default_timeout_ms(),
            connect_timeout_ms: default_connect_timeout_ms(),
            subprotocols: Vec::new(),
            verify_tls: true,
            http2: true,
        }
    }
}
