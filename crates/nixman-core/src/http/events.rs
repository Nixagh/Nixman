use serde::Serialize;

use crate::model::ResponseHeader;

/// Progress emitted while a request is in flight.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum HttpEvent {
    Started,
    Progress {
        #[serde(rename = "downloadedBytes")]
        downloaded_bytes: u32,
        #[serde(rename = "elapsedMs")]
        elapsed_ms: u32,
    },
    ResponseHeaders {
        status: u16,
        #[serde(rename = "statusText")]
        status_text: String,
        headers: Vec<ResponseHeader>,
        #[serde(rename = "ttfbMs")]
        ttfb_ms: u32,
    },
    /// Decoded body text for streaming content types, flushed while the response
    /// is still in flight.
    Stream {
        text: String,
    },
}
