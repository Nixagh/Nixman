use std::collections::HashSet;

use nixman_core::{
    error::CoreError,
    postman::{
        ImportPayload, ImportReport, ImportWarning, PostmanExportReport, PostmanExportWarning,
        collection_contains_secrets, decode_import_bytes, export_collection_with_warnings,
        export_environment_with_warnings, import_document,
    },
    secrets::{protect_collection, protect_environment},
};
use tauri::State;

use crate::state::AppState;

use super::app::IpcError;

const MAX_IMPORT_BYTES: u64 = 50 * 1024 * 1024;

#[tauri::command]
#[specta::specta]
pub async fn postman_import(
    state: State<'_, AppState>,
    path: String,
) -> Result<ImportReport, IpcError> {
    let path = path.trim();
    if path.is_empty() {
        return Err(CoreError::Validation("import path is required".to_owned()).into());
    }
    let metadata = tokio::fs::metadata(path)
        .await
        .map_err(|error| CoreError::Io(format!("cannot read import file: {error}")))?;
    if metadata.len() > MAX_IMPORT_BYTES {
        return Err(
            CoreError::Validation("API file exceeds the 50MB import limit".to_owned()).into(),
        );
    }
    let bytes = tokio::fs::read(path)
        .await
        .map_err(|error| CoreError::Io(format!("cannot read import file: {error}")))?;
    let (text, encoding_fallback) = decode_import_bytes(&bytes);
    let payload = import_document(&text)?;

    let library = state
        .library
        .lock()
        .unwrap_or_else(|poison| poison.into_inner());

    let mut report = match payload {
        ImportPayload::Collection(imported) => {
            let mut collection = imported.collection;
            let mut report = imported.report;
            let snapshot = library.snapshot()?;
            let existing_ids: HashSet<&str> = snapshot
                .collections
                .iter()
                .map(|item| item.id.as_str())
                .collect();
            if existing_ids.contains(collection.id.as_str()) {
                collection.id = nixman_core::model::new_id();
                report.warnings.push(ImportWarning {
                    path: report.name.clone(),
                    code: "DUPLICATE_ID".to_owned(),
                    message: "Collection id already exists; a new id was generated.".to_owned(),
                });
            }
            collection.name = unique_name(
                snapshot.collections.iter().map(|item| item.name.as_str()),
                &collection.name,
            );
            report.contains_secrets = collection_contains_secrets(&collection);
            report.id = collection.id.clone();
            report.name = collection.name.clone();
            let enabled = library.settings().keychain_enabled;
            protect_collection(state.secret_store.as_ref(), &mut collection, enabled)?;
            library.save_collection(&collection)?;
            report
        }
        ImportPayload::Environment(imported) => {
            let mut environment = imported.environment;
            let mut report = imported.report;
            let snapshot = library.snapshot()?;
            if snapshot
                .environments
                .iter()
                .any(|item| item.id == environment.id)
            {
                environment.id = nixman_core::model::new_id();
                report.warnings.push(ImportWarning {
                    path: report.name.clone(),
                    code: "DUPLICATE_ID".to_owned(),
                    message: "Environment id already exists; a new id was generated.".to_owned(),
                });
            }
            environment.name = unique_name(
                snapshot.environments.iter().map(|item| item.name.as_str()),
                &environment.name,
            );
            report.contains_secrets = environment.values.iter().any(|variable| variable.secret);
            report.id = environment.id.clone();
            report.name = environment.name.clone();
            let enabled = library.settings().keychain_enabled;
            protect_environment(state.secret_store.as_ref(), &mut environment, enabled)?;
            library.save_environment(&environment)?;
            report
        }
    };

    if encoding_fallback {
        report.warnings.push(ImportWarning {
            path: String::new(),
            code: "ENCODING_FALLBACK".to_owned(),
            message: "File was not valid UTF-8; decoded as windows-1252.".to_owned(),
        });
    }
    report.warnings.shrink_to_fit();
    Ok(report)
}

#[tauri::command]
#[specta::specta]
pub fn postman_export_collection(
    state: State<'_, AppState>,
    collection_id: String,
    path: String,
) -> Result<PostmanExportReport, IpcError> {
    let library = state
        .library
        .lock()
        .unwrap_or_else(|poison| poison.into_inner());
    let snapshot = library.snapshot()?;
    let collection = snapshot
        .collections
        .iter()
        .find(|item| item.id == collection_id)
        .ok_or_else(|| IpcError {
            code: "NOT_FOUND".to_owned(),
            message: "collection no longer exists".to_owned(),
            retryable: false,
        })?;
    let contains_secrets = collection_contains_secrets(collection);
    let (value, warnings) = export_collection_with_warnings(collection);
    write_export(path.as_str(), &value, contains_secrets, warnings)
}

#[tauri::command]
#[specta::specta]
pub fn postman_export_environment(
    state: State<'_, AppState>,
    environment_id: String,
    path: String,
) -> Result<PostmanExportReport, IpcError> {
    let library = state
        .library
        .lock()
        .unwrap_or_else(|poison| poison.into_inner());
    let snapshot = library.snapshot()?;
    let environment = snapshot
        .environments
        .iter()
        .find(|item| item.id == environment_id)
        .ok_or_else(|| IpcError {
            code: "NOT_FOUND".to_owned(),
            message: "environment no longer exists".to_owned(),
            retryable: false,
        })?;
    let contains_secrets = environment
        .values
        .iter()
        .any(|variable| variable.secret || variable.secret_ref.is_some());
    let (value, warnings) = export_environment_with_warnings(environment);
    write_export(path.as_str(), &value, contains_secrets, warnings)
}

fn write_export(
    path: &str,
    value: &serde_json::Value,
    contains_secrets: bool,
    warnings: Vec<PostmanExportWarning>,
) -> Result<PostmanExportReport, IpcError> {
    let path = path.trim();
    if path.is_empty() {
        return Err(CoreError::Validation("export path is required".to_owned()).into());
    }
    let mut json = serde_json::to_string_pretty(value)
        .map_err(|error| CoreError::Internal(format!("cannot encode Postman export: {error}")))?;
    json.push('\n');
    let path = std::path::Path::new(path);
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        std::fs::create_dir_all(parent)
            .map_err(|error| CoreError::Io(format!("cannot create export folder: {error}")))?;
    }
    std::fs::write(path, json.as_bytes())
        .map_err(|error| CoreError::Io(format!("cannot write export file: {error}")))?;
    Ok(PostmanExportReport {
        bytes: json.len().min(u32::MAX as usize) as u32,
        contains_secrets,
        warnings,
    })
}

fn unique_name<'a>(existing: impl Iterator<Item = &'a str>, desired: &str) -> String {
    let desired = clean_name(desired, "Imported");
    let names: HashSet<String> = existing.map(|name| name.to_lowercase()).collect();
    if !names.contains(&desired.to_lowercase()) {
        return desired;
    }
    let mut counter = 1u32;
    loop {
        let candidate = if counter == 1 {
            format!("{desired} (imported)")
        } else {
            format!("{desired} (imported {counter})")
        };
        if !names.contains(&candidate.to_lowercase()) {
            return candidate;
        }
        counter += 1;
    }
}

fn clean_name(name: &str, fallback: &str) -> String {
    let cleaned: String = name
        .trim()
        .chars()
        .map(|character| {
            if character.is_control() {
                ' '
            } else {
                character
            }
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        fallback.to_owned()
    } else {
        trimmed.to_owned()
    }
}
