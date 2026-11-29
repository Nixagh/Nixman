use serde::Serialize;

#[derive(Debug, Clone, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ImportCounts {
    pub folders: u32,
    pub requests: u32,
    pub scripts: u32,
    pub variables: u32,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ImportWarning {
    pub path: String,
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub kind: String,
    pub id: String,
    pub name: String,
    pub counts: ImportCounts,
    pub warnings: Vec<ImportWarning>,
    pub duration_ms: u32,
    pub contains_secrets: bool,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PostmanExportWarning {
    pub path: String,
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PostmanExportReport {
    pub bytes: u32,
    pub contains_secrets: bool,
    pub warnings: Vec<PostmanExportWarning>,
}
