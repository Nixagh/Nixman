use serde::{Deserialize, Serialize};

use crate::model::{Auth, HeaderEntry};

pub const MAX_MESSAGE_BYTES: usize = 10 * 1024 * 1024;
pub const MAX_FRAME_LOG: usize = 5_000;

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WsConnectSpec {
    pub url: String,
    #[serde(default)]
    pub query: Vec<HeaderEntry>,
    #[serde(default)]
    pub headers: Vec<HeaderEntry>,
    #[serde(default)]
    pub auth: Auth,
    #[serde(default = "default_connect_timeout_ms")]
    pub connect_timeout_ms: u32,
    #[serde(default = "default_true")]
    pub verify_tls: bool,
    #[serde(default)]
    pub subprotocols: Vec<String>,
}

fn default_connect_timeout_ms() -> u32 {
    10_000
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(tag = "type", rename_all = "lowercase", content = "value")]
pub enum WsMessage {
    Text(String),
    Binary(Vec<u8>),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum WsConnectionState {
    Connecting,
    Open,
    Closing,
    Closed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum WsDirection {
    Sent,
    Received,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum WsFrameType {
    Text,
    Binary,
    Ping,
    Pong,
    Close,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum WsEvent {
    StateChanged {
        state: WsConnectionState,
        #[serde(skip_serializing_if = "Option::is_none")]
        subprotocol: Option<String>,
    },
    Frame {
        direction: WsDirection,
        #[serde(rename = "frameType")]
        frame_type: WsFrameType,
        #[serde(rename = "timestampMs")]
        timestamp_ms: f64,
        #[serde(rename = "sizeBytes")]
        size_bytes: u32,
        preview: String,
        truncated: bool,
    },
    Error {
        code: String,
        message: String,
        retryable: bool,
    },
    Closed {
        code: u16,
        reason: String,
    },
}
