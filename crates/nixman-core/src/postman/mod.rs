//! Postman Collection v2.1 import/export and compatibility warnings.
//!
//! Implemented in M4 per `docs/04-postman-compat.md`.

mod export;
mod import;
mod report;

pub use export::{
    collection_contains_secrets, export_collection, export_collection_with_warnings,
    export_environment, export_environment_with_warnings,
};
pub use import::{ImportPayload, ImportedCollection, ImportedEnvironment, import_postman};
pub use report::{
    ImportCounts, ImportReport, ImportWarning, PostmanExportReport, PostmanExportWarning,
};

pub fn import_document(text: &str) -> crate::error::CoreResult<ImportPayload> {
    if let Some(result) = crate::openapi::try_import(text) {
        return result;
    }
    import_postman(text)
}

pub fn decode_import_bytes(bytes: &[u8]) -> (String, bool) {
    if let Ok(text) = std::str::from_utf8(bytes) {
        return (text.to_owned(), false);
    }
    let (text, _, _) = encoding_rs::WINDOWS_1252.decode(bytes);
    (text.into_owned(), true)
}

pub const COLLECTION_SCHEMA: &str =
    "https://schema.getpostman.com/json/collection/v2.1.0/collection.json";
