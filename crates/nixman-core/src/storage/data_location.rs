//! Relocatable native application data with a restart-bound location pointer.

use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::error::{CoreError, CoreResult};

const ACTIVE_POINTER: &str = "data-location.json";
const PENDING_POINTER: &str = "pending-data-location.json";
const MANIFEST_FILE: &str = "migration-manifest.json";
const FREE_SPACE_MARGIN: u64 = 64 * 1024 * 1024;
const NATIVE_FILES: &[&str] = &[
    "settings.json",
    "settings.json.bak",
    "ui-state.json",
    "ui-state.json.bak",
    "history.jsonl",
    "history.jsonl.bak",
    "runs.jsonl",
    "runs.jsonl.bak",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LocationPointer {
    schema_version: u32,
    path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    manifest: Option<MigrationManifest>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct FileManifestEntry {
    path: String,
    size: u64,
    sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MigrationManifest {
    files: Vec<FileManifestEntry>,
    total_bytes: u64,
}

/// Promote a previously verified migration before any stores are opened.
///
/// The pointer lives in Tauri's stable config directory. It may share the default
/// data root, but remains outside a user-selected custom root. A pending pointer is
/// promoted first; the active pointer is the fallback when there is no pending migration.
pub fn resolve_data_root(config_dir: &Path, fallback: &Path) -> CoreResult<PathBuf> {
    let pending_path = config_dir.join(PENDING_POINTER);
    if pending_path.exists() {
        match read_pointer(&pending_path).and_then(|pointer| {
            let root = validate_root(Path::new(&pointer.path))?;
            if let Some(manifest) = &pointer.manifest {
                verify_staging(&root, manifest)?;
                if snapshot_source(&root)?
                    != (MigrationManifest {
                        files: manifest.files.clone(),
                        total_bytes: manifest.total_bytes,
                    })
                {
                    return Err(CoreError::Validation(
                        "pending application data no longer matches its verified manifest"
                            .to_owned(),
                    ));
                }
            }
            Ok(root)
        }) {
            Ok(root) => {
                write_pointer_atomic(&config_dir.join(ACTIVE_POINTER), &root, None)?;
                // Promotion is idempotent if the process stops between these steps.
                if let Err(error) = fs::remove_file(&pending_path) {
                    tracing::warn!(%error, "could not remove promoted data location pointer");
                }
                return Ok(root);
            }
            Err(error) => {
                // Keep the current root usable rather than losing access to all data.
                tracing::warn!(%error, "ignoring invalid pending application data location");
            }
        }
    }

    let active_path = config_dir.join(ACTIVE_POINTER);
    if active_path.exists() {
        return read_pointer(&active_path)
            .and_then(|pointer| validate_root(Path::new(&pointer.path)));
    }
    Ok(fallback.to_path_buf())
}

/// Validate an absolute, existing, empty, writable destination outside the source.
pub fn validate_destination(source: &Path, destination: &Path) -> CoreResult<PathBuf> {
    if !destination.is_absolute() {
        return Err(CoreError::Validation(
            "application data destination must be an absolute path".to_owned(),
        ));
    }
    if !destination.is_dir() {
        return Err(CoreError::Validation(
            "application data destination must be an existing folder".to_owned(),
        ));
    }
    let source = fs::canonicalize(source).map_err(io_error("resolve current application data"))?;
    let destination =
        fs::canonicalize(destination).map_err(io_error("resolve application data destination"))?;
    if source == destination {
        return Err(CoreError::Validation(
            "application data destination is already in use".to_owned(),
        ));
    }
    if source.starts_with(&destination) || destination.starts_with(&source) {
        return Err(CoreError::Validation(
            "application data folders must not contain one another".to_owned(),
        ));
    }
    if fs::read_dir(&destination)
        .map_err(io_error("read application data destination"))?
        .next()
        .is_some()
    {
        return Err(CoreError::Validation(
            "choose an empty folder for application data".to_owned(),
        ));
    }

    let probe = destination.join(format!(".nixman-write-test-{}", uuid::Uuid::new_v4()));
    let result = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
        .and_then(|mut file| file.write_all(b"nixman"));
    if let Err(error) = result {
        let _ = fs::remove_file(&probe);
        return Err(CoreError::Io(format!(
            "application data destination is not writable: {error}"
        )));
    }
    if let Err(error) = fs::remove_file(&probe) {
        return Err(CoreError::Io(format!(
            "cannot clean application data write test: {error}"
        )));
    }
    Ok(destination)
}

/// Copy and verify native data, install it at the destination, then write the
/// pending pointer. Stores in this process remain open on the source root.
pub fn stage_data_location(
    config_dir: &Path,
    source: &Path,
    destination: &Path,
) -> CoreResult<PathBuf> {
    let source = fs::canonicalize(source).map_err(io_error("resolve current application data"))?;
    let destination = validate_destination(&source, destination)?;
    fs::create_dir_all(config_dir).map_err(io_error("create app config directory"))?;
    let config_dir =
        fs::canonicalize(config_dir).map_err(io_error("resolve app config directory"))?;
    let manifest = snapshot_source(&source)?;
    let required = manifest
        .total_bytes
        .checked_add(FREE_SPACE_MARGIN)
        .ok_or_else(|| CoreError::Validation("application data size overflow".to_owned()))?;
    let available = fs2::available_space(&destination)
        .map_err(|error| CoreError::Io(format!("cannot check destination free space: {error}")))?;
    if available < required {
        return Err(CoreError::Validation(format!(
            "destination needs at least {} bytes free ({} available)",
            required, available
        )));
    }

    let parent = destination.parent().ok_or_else(|| {
        CoreError::Internal("application data destination has no parent".to_owned())
    })?;
    let staging = parent.join(format!(".nixman-data-staging-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&staging).map_err(io_error("create application data staging folder"))?;
    let result = (|| -> CoreResult<()> {
        copy_manifest(&source, &staging, &manifest)?;
        if snapshot_source(&source)? != manifest {
            return Err(CoreError::Validation(
                "application data changed during copying; try again after requests finish"
                    .to_owned(),
            ));
        }
        verify_staging(&staging, &manifest)?;
        write_json_atomic(&staging.join(MANIFEST_FILE), &manifest)?;

        // Staging is a sibling on the destination volume, so this rename cannot
        // cross filesystems. Only the empty, newly selected destination is removed.
        fs::remove_dir(&destination).map_err(io_error("prepare application data destination"))?;
        if let Err(error) = fs::rename(&staging, &destination) {
            let _ = fs::create_dir(&destination);
            return Err(CoreError::Io(format!(
                "cannot install application data at {}: {error}",
                destination.display()
            )));
        }
        write_pointer_atomic(
            &config_dir.join(PENDING_POINTER),
            &destination,
            Some(manifest.clone()),
        )?;
        Ok(())
    })();

    if result.is_err() {
        let _ = fs::remove_dir_all(&staging);
        // The destination was empty before this operation. Never remove source.
        if destination.is_dir() {
            let _ = fs::remove_dir_all(&destination);
        }
    }
    result?;
    Ok(destination)
}

fn read_pointer(path: &Path) -> CoreResult<LocationPointer> {
    let bytes = fs::read(path).map_err(io_error("read application data pointer"))?;
    let pointer: LocationPointer = serde_json::from_slice(&bytes)
        .map_err(|error| CoreError::Parse(format!("{}: {error}", path.display())))?;
    if pointer.schema_version != 1 || pointer.path.trim().is_empty() {
        return Err(CoreError::Parse(format!(
            "{}: unsupported location pointer",
            path.display()
        )));
    }
    Ok(pointer)
}

fn validate_root(path: &Path) -> CoreResult<PathBuf> {
    if !path.is_absolute() || !path.is_dir() {
        return Err(CoreError::Validation(format!(
            "application data pointer does not reference an existing absolute folder: {}",
            path.display()
        )));
    }
    fs::canonicalize(path).map_err(io_error("resolve application data pointer"))
}

fn snapshot_source(source: &Path) -> CoreResult<MigrationManifest> {
    let mut paths = Vec::new();
    for name in NATIVE_FILES {
        let path = source.join(name);
        if path.exists() {
            paths.push(path);
        }
    }
    let cookies = source.join("cookies");
    if cookies.exists() {
        collect_files(&cookies, &mut paths)?;
    }
    paths.sort();

    let mut entries = Vec::new();
    let mut total_bytes: u64 = 0;
    for path in paths {
        let relative = path
            .strip_prefix(source)
            .map_err(|error| CoreError::Internal(error.to_string()))?;
        let metadata = fs::symlink_metadata(&path).map_err(io_error("inspect application data"))?;
        if !metadata.is_file() {
            return Err(CoreError::Validation(format!(
                "application data contains a non-file entry: {}",
                path.display()
            )));
        }
        let bytes = fs::read(&path).map_err(io_error("read application data"))?;
        if path.extension().and_then(|value| value.to_str()) == Some("json") {
            serde_json::from_slice::<serde_json::Value>(&bytes)
                .map_err(|error| CoreError::Parse(format!("{}: {error}", path.display())))?;
        }
        total_bytes = total_bytes
            .checked_add(metadata.len())
            .ok_or_else(|| CoreError::Validation("application data size overflow".to_owned()))?;
        entries.push(FileManifestEntry {
            path: relative.to_string_lossy().replace('\\', "/"),
            size: metadata.len(),
            sha256: hex(&bytes),
        });
    }
    Ok(MigrationManifest {
        files: entries,
        total_bytes,
    })
}

fn collect_files(dir: &Path, output: &mut Vec<PathBuf>) -> CoreResult<()> {
    let entries = fs::read_dir(dir).map_err(io_error("read cookies directory"))?;
    for entry in entries {
        let entry = entry.map_err(io_error("read cookies directory"))?;
        let path = entry.path();
        let kind = entry
            .file_type()
            .map_err(io_error("inspect cookies directory"))?;
        if kind.is_symlink() {
            return Err(CoreError::Validation(format!(
                "symbolic links are not supported in application data: {}",
                path.display()
            )));
        }
        if kind.is_dir() {
            collect_files(&path, output)?;
        } else if kind.is_file() {
            output.push(path);
        }
    }
    Ok(())
}

fn copy_manifest(source: &Path, staging: &Path, manifest: &MigrationManifest) -> CoreResult<()> {
    fs::create_dir_all(staging.join("cookies"))
        .map_err(io_error("create destination cookies directory"))?;
    for entry in &manifest.files {
        let relative = Path::new(&entry.path);
        let destination = staging.join(relative);
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent).map_err(io_error("create staged data directory"))?;
        }
        fs::copy(source.join(relative), destination).map_err(io_error("copy application data"))?;
    }
    Ok(())
}

fn verify_staging(staging: &Path, expected: &MigrationManifest) -> CoreResult<()> {
    let mut paths = Vec::new();
    for name in NATIVE_FILES {
        let path = staging.join(name);
        if path.exists() {
            paths.push(path);
        }
    }
    collect_files(&staging.join("cookies"), &mut paths)?;
    paths.sort();
    if paths.len() != expected.files.len() {
        return Err(CoreError::Validation(
            "staged application data file count does not match".to_owned(),
        ));
    }
    for (path, entry) in paths.iter().zip(&expected.files) {
        let bytes = fs::read(path).map_err(io_error("verify staged application data"))?;
        if path
            .strip_prefix(staging)
            .map_err(|error| CoreError::Internal(error.to_string()))?
            != Path::new(&entry.path)
            || bytes.len() as u64 != entry.size
            || hex(&bytes) != entry.sha256
        {
            return Err(CoreError::Validation(format!(
                "staged application data verification failed: {}",
                entry.path
            )));
        }
    }
    Ok(())
}

fn write_pointer_atomic(
    path: &Path,
    root: &Path,
    manifest: Option<MigrationManifest>,
) -> CoreResult<()> {
    let pointer = LocationPointer {
        schema_version: 1,
        path: root.to_string_lossy().into_owned(),
        manifest,
    };
    let mut bytes = serde_json::to_vec_pretty(&pointer)
        .map_err(|error| CoreError::Parse(format!("cannot encode location pointer: {error}")))?;
    bytes.push(b'\n');
    write_bytes_atomic(path, &bytes)
}

fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> CoreResult<()> {
    let mut bytes = serde_json::to_vec_pretty(value)
        .map_err(|error| CoreError::Parse(format!("cannot encode manifest: {error}")))?;
    bytes.push(b'\n');
    write_bytes_atomic(path, &bytes)
}

fn write_bytes_atomic(path: &Path, bytes: &[u8]) -> CoreResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(io_error("create pointer directory"))?;
    }
    let temp = path.with_extension("json.tmp");
    let mut file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(&temp)
        .map_err(io_error("write location pointer temporary file"))?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(io_error("write location pointer"))?;
    drop(file);
    fs::rename(temp, path).map_err(io_error("atomically replace location pointer"))
}

fn hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn io_error(context: &'static str) -> impl Fn(std::io::Error) -> CoreError {
    move |error| CoreError::Io(format!("{context}: {error}"))
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;

    fn write_source(root: &Path) {
        fs::create_dir_all(root.join("cookies")).expect("cookies");
        fs::create_dir_all(root.join("library")).expect("library");
        fs::write(root.join("settings.json"), br#"{"libraryPath":"external"}"#).expect("settings");
        fs::write(root.join("settings.json.bak"), b"backup").expect("backup");
        fs::write(root.join("ui-state.json"), br#"{"tabs":[]}"#).expect("ui state");
        fs::write(root.join("history.jsonl"), b"{}\n").expect("history");
        fs::write(root.join("cookies/default.json"), b"{\"cookies\":[]}").expect("cookie");
        fs::write(root.join("library/collection.json"), b"do not copy").expect("library");
        fs::create_dir_all(root.join("temp/responses")).expect("temp");
        fs::write(root.join("temp/responses/body.bin"), b"transient").expect("response");
    }

    #[test]
    fn resolves_active_pending_and_fallback_pointers() {
        let dir = tempfile::tempdir().expect("temp");
        let fallback = dir.path().join("fallback");
        let active = dir.path().join("active");
        let pending = dir.path().join("pending");
        fs::create_dir_all(&fallback).expect("fallback");
        fs::create_dir_all(&active).expect("active");
        fs::create_dir_all(&pending).expect("pending");
        assert_eq!(
            resolve_data_root(dir.path(), &fallback).expect("fallback"),
            fallback
        );

        write_pointer_atomic(&dir.path().join(ACTIVE_POINTER), &active, None).expect("active");
        assert_eq!(
            resolve_data_root(dir.path(), &fallback).expect("active"),
            fs::canonicalize(&active).expect("canonical active")
        );
        write_pointer_atomic(&dir.path().join(PENDING_POINTER), &pending, None).expect("pending");
        assert_eq!(
            resolve_data_root(dir.path(), &fallback).expect("pending"),
            fs::canonicalize(&pending).expect("canonical pending")
        );
        assert!(!dir.path().join(PENDING_POINTER).exists());
        assert_eq!(
            resolve_data_root(dir.path(), &fallback).expect("promoted"),
            fs::canonicalize(&pending).expect("canonical promoted")
        );
    }

    #[test]
    fn validates_destination_and_rejects_nested_or_nonempty_paths() {
        let dir = tempfile::tempdir().expect("temp");
        let source = dir.path().join("source");
        let destination = dir.path().join("destination");
        fs::create_dir_all(&source).expect("source");
        fs::create_dir_all(&destination).expect("destination");
        assert!(validate_destination(&source, Path::new("relative")).is_err());
        assert!(validate_destination(&source, &source.join("nested")).is_err());
        fs::write(destination.join("keep"), b"x").expect("file");
        assert!(validate_destination(&source, &destination).is_err());
    }

    #[test]
    fn stages_verifies_and_preserves_only_native_data() {
        let dir = tempfile::tempdir().expect("temp");
        let source = dir.path().join("source");
        let destination = dir.path().join("destination");
        fs::create_dir_all(&source).expect("source");
        fs::create_dir_all(&destination).expect("destination");
        write_source(&source);

        stage_data_location(dir.path(), &source, &destination).expect("stage");
        assert!(source.join("settings.json").exists());
        assert!(source.join("library/collection.json").exists());
        assert!(destination.join("settings.json.bak").exists());
        assert!(destination.join("cookies/default.json").exists());
        assert!(destination.join("cookies").is_dir());
        assert!(!destination.join("library").exists());
        assert!(!destination.join("temp").exists());
        assert!(dir.path().join(PENDING_POINTER).exists());
        assert!(!dir.path().join(ACTIVE_POINTER).exists());
        assert_eq!(
            resolve_data_root(dir.path(), &source).expect("resolve"),
            fs::canonicalize(&destination).expect("canonical destination")
        );
    }

    #[test]
    fn allows_default_data_root_shared_with_config_dir() {
        let source_dir = tempfile::tempdir().expect("source temp");
        let destination_dir = tempfile::tempdir().expect("destination temp");
        let source = source_dir.path();
        let destination = destination_dir.path();
        write_source(source);

        stage_data_location(source, source, destination).expect("stage");
        assert!(source.join("settings.json").exists());
        assert!(source.join(PENDING_POINTER).exists());
        assert_eq!(
            resolve_data_root(source, source).expect("resolve"),
            fs::canonicalize(destination).expect("canonical destination")
        );
    }

    #[test]
    fn pending_promotion_rechecks_the_verified_manifest() {
        let dir = tempfile::tempdir().expect("temp");
        let source = dir.path().join("source");
        let destination = dir.path().join("destination");
        fs::create_dir_all(&source).expect("source");
        fs::create_dir_all(&destination).expect("destination");
        write_source(&source);
        stage_data_location(dir.path(), &source, &destination).expect("stage");
        fs::write(destination.join("settings.json"), b"{\"changed\":true}").expect("tamper");
        assert_eq!(
            resolve_data_root(dir.path(), &source).expect("safe fallback"),
            source
        );
        assert!(dir.path().join(PENDING_POINTER).exists());
    }

    #[test]
    fn keeps_external_library_untouched() {
        let dir = tempfile::tempdir().expect("temp");
        let source = dir.path().join("source");
        let library = dir.path().join("external-library");
        let destination = dir.path().join("destination");
        fs::create_dir_all(&source).expect("source");
        fs::create_dir_all(&destination).expect("destination");
        fs::create_dir_all(&library).expect("library");
        fs::write(library.join("collections.json"), b"external").expect("collection");
        fs::write(
            source.join("settings.json"),
            serde_json::to_vec(&BTreeMap::from([(
                "libraryPath",
                library.to_string_lossy().into_owned(),
            )]))
            .expect("settings bytes"),
        )
        .expect("settings");
        stage_data_location(dir.path(), &source, &destination).expect("stage");
        assert_eq!(
            fs::read(library.join("collections.json")).expect("read"),
            b"external"
        );
        let settings: BTreeMap<String, String> =
            serde_json::from_slice(&fs::read(destination.join("settings.json")).expect("read"))
                .expect("json");
        assert_eq!(Path::new(&settings["libraryPath"]), library);
    }

    #[test]
    fn rejects_corrupt_json_and_hash_mismatches() {
        let dir = tempfile::tempdir().expect("temp");
        let source = dir.path().join("source");
        fs::create_dir_all(&source).expect("source");
        fs::write(source.join("settings.json"), b"broken").expect("write");
        assert!(snapshot_source(&source).is_err());

        fs::write(source.join("settings.json"), b"{}").expect("write");
        let manifest = snapshot_source(&source).expect("manifest");
        let staging = dir.path().join("staging");
        copy_manifest(&source, &staging, &manifest).expect("copy");
        fs::write(staging.join("settings.json"), b"{\"changed\":true}").expect("change");
        assert!(verify_staging(&staging, &manifest).is_err());
    }
}
