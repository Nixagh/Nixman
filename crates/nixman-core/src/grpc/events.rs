use serde::{Deserialize, Serialize};

use crate::model::{GrpcMethodKind, HeaderEntry, ResponseHeader};

pub const MAX_METADATA_ENTRIES: usize = 200;
pub const MAX_MESSAGE_BYTES: usize = 10 * 1024 * 1024;
pub const MAX_STREAM_MESSAGES: usize = 1_000;
pub const MAX_STREAM_BYTES: usize = 32 * 1024 * 1024;
pub const MIN_DEADLINE_MS: u32 = 100;
pub const MAX_DEADLINE_MS: u32 = 600_000;
pub const CONNECT_TIMEOUT_MS: u32 = 10_000;

/// One gRPC call. The descriptors stay in the shell, so the payload travels as JSON text.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GrpcCallSpec {
    pub url: String,
    pub service: String,
    pub method: String,
    #[serde(default)]
    pub message: String,
    #[serde(default)]
    pub metadata: Vec<HeaderEntry>,
    #[serde(default = "default_deadline_ms")]
    pub deadline_ms: u32,
    #[serde(default)]
    pub streaming: GrpcMethodKind,
    #[serde(default = "default_true")]
    pub verify_tls: bool,
}

fn default_deadline_ms() -> u32 {
    30_000
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum GrpcEvent {
    ResponseHeaders {
        headers: Vec<ResponseHeader>,
    },
    Message {
        seq: u32,
        json: String,
        #[serde(rename = "sizeBytes")]
        size_bytes: u32,
        truncated: bool,
    },
    Trailers {
        code: u32,
        status: String,
        message: String,
        trailers: Vec<ResponseHeader>,
    },
    Error {
        code: String,
        message: String,
        retryable: bool,
    },
}

/// Terminal state of a call. A non-OK gRPC status is data, not an IPC failure,
/// so the response pane can show status and trailers the way `grpcurl` does.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GrpcCallResult {
    pub code: u32,
    pub status: String,
    pub status_message: String,
    pub message_count: u32,
    pub total_bytes: u32,
    pub duration_ms: u32,
    pub streaming: GrpcMethodKind,
    pub headers: Vec<ResponseHeader>,
    pub trailers: Vec<ResponseHeader>,
    pub truncated: bool,
}
