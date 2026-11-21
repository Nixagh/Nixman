use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HistoryMeta {
    pub name: String,
    pub collection_id: Option<String>,
    pub request_id: Option<String>,
    pub environment_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: String,
    pub ts: String,
    pub name: String,
    pub collection_id: Option<String>,
    pub request_id: Option<String>,
    pub environment_id: Option<String>,
    pub method: String,
    pub url: String,
    pub status: u16,
    pub status_text: String,
    pub time_ms: u32,
    pub size_bytes: u32,
    pub error: Option<String>,
    pub request: HistoryRequestSnapshot,
    pub response: HistoryResponseSnapshot,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HistoryRequestSnapshot {
    pub headers: Vec<HistoryHeader>,
    pub auth_type: String,
    pub body_preview: String,
    pub body_size: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HistoryHeader {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HistoryResponseSnapshot {
    pub content_type: Option<String>,
    pub preview: String,
}
