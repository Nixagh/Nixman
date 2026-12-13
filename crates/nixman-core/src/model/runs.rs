use serde::{Deserialize, Serialize};

/// One finished collection run, kept as metadata only: no bodies, no headers, no secrets.
#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct RunRecord {
    pub id: String,
    pub started_at: String,
    pub ended_at: String,
    pub collection_id: String,
    pub folder_id: Option<String>,
    /// Scope name at run time, so a renamed collection does not erase the label.
    pub label: String,
    pub environment_id: Option<String>,
    /// `done` or `stopped`.
    pub outcome: String,
    pub options: RunOptionsSnapshot,
    pub plan: RunPlanInfo,
    pub stats: RunStats,
    pub steps: Vec<RunStepRecord>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct RunOptionsSnapshot {
    pub iterations: u32,
    pub delay_ms: u32,
    pub retries: u32,
    pub stop_on_failure: bool,
    /// Parallel iterations; 0 only appears in records written before the field existed.
    pub concurrency: u32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct RunPlanInfo {
    /// Steps the run intended to execute (selected requests x iterations).
    pub planned: u32,
    /// Requests left out because they need another protocol.
    pub skipped: u32,
    /// Runnable requests the user unticked.
    pub deselected: u32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct RunStats {
    pub total: u32,
    pub passed: u32,
    pub failed: u32,
    pub tests_passed: u32,
    pub tests_failed: u32,
    /// Timing below covers passed steps only, so one timeout cannot bend the average.
    pub avg_ms: u32,
    pub median_ms: u32,
    pub p95_ms: u32,
    pub slowest_ms: u32,
    /// Passed steps the timings came from.
    pub timed_steps: u32,
    pub total_bytes: u32,
    pub duration_ms: u32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct RunStepRecord {
    pub request_id: String,
    pub name: String,
    pub method: String,
    /// URL with secret values already redacted by the caller.
    pub url: String,
    pub iteration: u32,
    /// HTTP status, or null when the transport failed.
    pub status: Option<u16>,
    pub time_ms: u32,
    pub size_bytes: u32,
    pub passed: u32,
    pub failed: u32,
    pub attempts: u32,
    /// Error class and message, capped by the store.
    pub error: Option<String>,
}
