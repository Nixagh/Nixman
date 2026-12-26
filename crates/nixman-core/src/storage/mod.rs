//! File storage: library scan, atomic writes, settings, history, run records and cookie jar.

pub mod data_location;
pub mod history;
pub mod library;
pub mod runs;

pub use data_location::{resolve_data_root, stage_data_location, validate_destination};
pub use library::{Library, export_collection_json};
