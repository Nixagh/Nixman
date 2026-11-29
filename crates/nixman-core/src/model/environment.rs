use serde::{Deserialize, Serialize};

use super::collection::Variable;

pub const SCHEMA_VERSION: u32 = 2;

fn default_schema_version() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Environment {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    #[serde(default = "environment_kind")]
    pub kind: String,
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub values: Vec<Variable>,
}

fn environment_kind() -> String {
    "environment".to_owned()
}

impl Environment {
    pub fn new(name: impl Into<String>) -> Self {
        Self {
            schema_version: SCHEMA_VERSION,
            kind: environment_kind(),
            id: super::new_id(),
            name: name.into(),
            color: None,
            values: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySnapshot {
    pub root: String,
    pub app_data_dir: String,
    pub collections: Vec<super::collection::Collection>,
    pub environments: Vec<Environment>,
    pub globals: Vec<Variable>,
    pub active_environment_id: Option<String>,
    pub warnings: Vec<String>,
}
