use serde::Serialize;

use super::cookie::ResponseCookie;

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ResponseHeader {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Timings {
    pub ttfb_ms: u32,
    pub download_ms: u32,
    pub total_ms: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum BodyKind {
    Text,
    Binary,
    Empty,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ResponseBody {
    pub size_bytes: u32,
    /// Number of bytes captured in `preview_text` (0 for binary/empty).
    pub preview_bytes: u32,
    pub truncated: bool,
    pub kind: BodyKind,
    pub mime: Option<String>,
    pub charset: Option<String>,
    pub preview_text: Option<String>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ResponseEnvelope {
    pub request_id: String,
    pub status: u16,
    pub status_text: String,
    pub http_version: String,
    pub headers: Vec<ResponseHeader>,
    pub cookies: Vec<ResponseCookie>,
    pub final_url: String,
    pub timings: Timings,
    pub body: ResponseBody,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BodyTextResponse {
    pub text: String,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BodyBytesResponse {
    pub data_base64: String,
    pub charset: Option<String>,
    pub truncated: bool,
}
