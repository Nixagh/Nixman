use std::{
    collections::HashSet,
    fs,
    io::Write,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize, de::DeserializeOwned};

use crate::{
    error::{CoreError, CoreResult},
    model::{AppSettings, Collection, Environment, Item, LibrarySnapshot, RequestBody, Variable},
};

const COLLECTIONS_DIR: &str = "collections";
const ENVIRONMENTS_DIR: &str = "environments";
const GLOBALS_FILE: &str = "globals.json";

pub struct Library {
    app_data_dir: PathBuf,
    root: PathBuf,
    settings: AppSettings,
    warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct GlobalsFile {
    schema_version: u32,
    kind: String,
    values: Vec<Variable>,
}

impl Library {
    pub fn load(app_data_dir: impl Into<PathBuf>) -> CoreResult<Self> {
        let app_data_dir = app_data_dir.into();
        fs::create_dir_all(&app_data_dir).map_err(|err| {
            CoreError::Io(format!(
                "cannot create app data dir {}: {err}",
                app_data_dir.display()
            ))
        })?;

        let settings_path = app_data_dir.join("settings.json");
        let mut warnings = Vec::new();
        let mut needs_settings_save = false;

        let mut settings = match read_json_optional::<AppSettings>(&settings_path) {
            Ok(Some(settings)) => settings,
            Ok(None) => {
                needs_settings_save = true;
                AppSettings::default()
            }
            Err(error) => {
                warnings.push(format!("settings.json: {error}"));
                needs_settings_save = true;
                AppSettings::default()
            }
        };

        if settings.library_path.trim().is_empty() {
            settings.library_path = app_data_dir.join("library").to_string_lossy().into_owned();
            needs_settings_save = true;
        }

        let root = PathBuf::from(&settings.library_path);
        ensure_library_dirs(&root)?;

        let library = Self {
            app_data_dir,
            root,
            settings,
            warnings,
        };

        if needs_settings_save {
            library.persist_settings()?;
        }

        Ok(library)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn app_data_dir(&self) -> &Path {
        &self.app_data_dir
    }

    pub fn settings(&self) -> &AppSettings {
        &self.settings
    }

    pub fn snapshot(&self) -> CoreResult<LibrarySnapshot> {
        let mut warnings = self.warnings.clone();
        let collections = read_collections(&self.root.join(COLLECTIONS_DIR), &mut warnings)?;
        let environments = read_environments(&self.root.join(ENVIRONMENTS_DIR), &mut warnings)?;
        let globals = read_globals(&self.root.join(GLOBALS_FILE), &mut warnings)?;

        Ok(LibrarySnapshot {
            root: self.root.to_string_lossy().into_owned(),
            app_data_dir: self.app_data_dir.to_string_lossy().into_owned(),
            collections,
            environments,
            globals,
            active_environment_id: self.settings.active_environment_id.clone(),
            warnings,
        })
    }

    pub fn create_collection(&self, name: &str) -> CoreResult<Collection> {
        validate_name(name, "collection")?;
        let collection = Collection::new(name.trim());
        self.save_collection(&collection)?;
        Ok(collection)
    }

    pub fn save_collection(&self, collection: &Collection) -> CoreResult<()> {
        validate_collection(collection)?;
        let path = self
            .root
            .join(COLLECTIONS_DIR)
            .join(format!("{}.json", collection.id));
        write_json_atomic(&path, collection)
    }

    pub fn delete_collection(&self, id: &str) -> CoreResult<()> {
        validate_file_id(id)?;
        delete_file_set(&self.root.join(COLLECTIONS_DIR).join(format!("{id}.json")))
    }

    pub fn create_environment(&self, name: &str) -> CoreResult<Environment> {
        validate_name(name, "environment")?;
        let environment = Environment::new(name.trim());
        self.save_environment(&environment)?;
        Ok(environment)
    }

    pub fn save_environment(&self, environment: &Environment) -> CoreResult<()> {
        validate_name(&environment.name, "environment")?;
        validate_file_id(&environment.id)?;
        if let Some(color) = &environment.color
            && !is_hex_color(color)
        {
            return Err(CoreError::Validation(
                "environment color must be a #RRGGBB hex value".to_owned(),
            ));
        }
        if environment.values.len() > 500 {
            return Err(CoreError::Validation(
                "environment exceeds the 500 variable limit".to_owned(),
            ));
        }
        let path = self
            .root
            .join(ENVIRONMENTS_DIR)
            .join(format!("{}.json", environment.id));
        write_json_atomic(&path, environment)
    }

    pub fn delete_environment(&mut self, id: &str) -> CoreResult<()> {
        validate_file_id(id)?;
        delete_file_set(&self.root.join(ENVIRONMENTS_DIR).join(format!("{id}.json")))?;

        if self.settings.active_environment_id.as_deref() == Some(id) {
            self.settings.active_environment_id = None;
            self.persist_settings()?;
        }
        Ok(())
    }

    pub fn activate_environment(&mut self, id: Option<String>) -> CoreResult<()> {
        if let Some(id) = &id {
            validate_file_id(id)?;
            let path = self.root.join(ENVIRONMENTS_DIR).join(format!("{id}.json"));
            if !path.exists() {
                return Err(CoreError::NotFound(format!("environment {id}")));
            }
        }

        let mut next = self.settings.clone();
        next.active_environment_id = id;
        self.save_settings(next)?;
        Ok(())
    }

    pub fn save_globals(&self, values: Vec<Variable>) -> CoreResult<()> {
        if values.len() > 500 {
            return Err(CoreError::Validation(
                "globals exceed the 500 variable limit".to_owned(),
            ));
        }

        let file = GlobalsFile {
            schema_version: 1,
            kind: "globals".to_owned(),
            values,
        };
        write_json_atomic(&self.root.join(GLOBALS_FILE), &file)
    }

    pub fn save_settings(&mut self, mut next: AppSettings) -> CoreResult<AppSettings> {
        next.library_path = self.root.to_string_lossy().into_owned();
        self.settings = next;
        self.persist_settings()?;
        Ok(self.settings.clone())
    }

    pub fn load_ui_state(&self) -> CoreResult<Option<String>> {
        let path = self.app_data_dir.join("ui-state.json");
        match fs::read_to_string(&path) {
            Ok(content) => Ok(Some(content)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(CoreError::Io(format!(
                "cannot read {}: {error}",
                path.display()
            ))),
        }
    }

    pub fn save_ui_state(&self, state_json: &str) -> CoreResult<()> {
        serde_json::from_str::<serde_json::Value>(state_json)
            .map_err(|err| CoreError::Parse(format!("invalid ui state JSON: {err}")))?;

        let path = self.app_data_dir.join("ui-state.json");
        let mut data = state_json.trim_end().as_bytes().to_vec();
        data.push(b'\n');
        write_bytes_atomic(&path, &data)
    }

    pub fn change_location(&mut self, new_root: impl Into<PathBuf>, copy: bool) -> CoreResult<()> {
        let requested = new_root.into();
        if requested.as_os_str().is_empty() {
            return Err(CoreError::Validation(
                "library path must not be empty".to_owned(),
            ));
        }

        fs::create_dir_all(&requested).map_err(|err| {
            CoreError::Io(format!(
                "cannot create library directory {}: {err}",
                requested.display()
            ))
        })?;
        let new_root = fs::canonicalize(&requested).map_err(|err| {
            CoreError::Io(format!(
                "cannot resolve library directory {}: {err}",
                requested.display()
            ))
        })?;

        if new_root == self.root {
            return Ok(());
        }

        if directory_not_empty(&new_root)? {
            return Err(CoreError::Validation(
                "choose an empty folder for the new library location".to_owned(),
            ));
        }

        if copy {
            copy_library_contents(&self.root, &new_root)?;
        }

        ensure_library_dirs(&new_root)?;

        let previous_root = self.root.clone();
        let previous_settings = self.settings.clone();
        self.root = new_root;
        self.settings.library_path = self.root.to_string_lossy().into_owned();

        if let Err(error) = self.persist_settings() {
            self.root = previous_root;
            self.settings = previous_settings;
            return Err(error);
        }

        Ok(())
    }

    fn persist_settings(&self) -> CoreResult<()> {
        write_json_atomic(&self.app_data_dir.join("settings.json"), &self.settings)
    }
}

fn ensure_library_dirs(root: &Path) -> CoreResult<()> {
    for dir in [COLLECTIONS_DIR, ENVIRONMENTS_DIR] {
        let path = root.join(dir);
        fs::create_dir_all(&path).map_err(|err| {
            CoreError::Io(format!(
                "cannot create library dir {}: {err}",
                path.display()
            ))
        })?;
    }
    Ok(())
}

fn directory_not_empty(path: &Path) -> CoreResult<bool> {
    let mut entries = fs::read_dir(path)
        .map_err(|err| CoreError::Io(format!("cannot read {}: {err}", path.display())))?;
    Ok(entries.next().is_some())
}

fn copy_library_contents(from: &Path, to: &Path) -> CoreResult<()> {
    copy_json_dir(&from.join(COLLECTIONS_DIR), &to.join(COLLECTIONS_DIR))?;
    copy_json_dir(&from.join(ENVIRONMENTS_DIR), &to.join(ENVIRONMENTS_DIR))?;

    let globals = from.join(GLOBALS_FILE);
    if globals.exists() {
        fs::copy(&globals, to.join(GLOBALS_FILE)).map_err(|err| {
            CoreError::Io(format!("cannot copy globals to {}: {err}", to.display()))
        })?;
    }
    Ok(())
}

fn copy_json_dir(from: &Path, to: &Path) -> CoreResult<()> {
    fs::create_dir_all(to)
        .map_err(|err| CoreError::Io(format!("cannot create {}: {err}", to.display())))?;
    let Ok(entries) = fs::read_dir(from) else {
        return Ok(());
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        let Some(name) = path.file_name() else {
            continue;
        };
        fs::copy(&path, to.join(name))
            .map_err(|err| CoreError::Io(format!("cannot copy {}: {err}", path.display())))?;
    }
    Ok(())
}

fn read_collections(dir: &Path, warnings: &mut Vec<String>) -> CoreResult<Vec<Collection>> {
    let mut items = Vec::new();
    for (path, content) in read_json_files(dir, warnings)? {
        match serde_json::from_str::<Collection>(&content) {
            Ok(collection) if collection.kind == "collection" => items.push(collection),
            Ok(_) => warnings.push(format!("{}: not a collection file", path.display())),
            Err(error) => warnings.push(format!("{}: {error}", path.display())),
        }
    }
    items.sort_by_key(|collection| collection.name.to_lowercase());
    Ok(items)
}

fn read_environments(dir: &Path, warnings: &mut Vec<String>) -> CoreResult<Vec<Environment>> {
    let mut items = Vec::new();
    for (path, content) in read_json_files(dir, warnings)? {
        match serde_json::from_str::<Environment>(&content) {
            Ok(environment) if environment.kind == "environment" => items.push(environment),
            Ok(_) => warnings.push(format!("{}: not an environment file", path.display())),
            Err(error) => warnings.push(format!("{}: {error}", path.display())),
        }
    }
    items.sort_by_key(|environment| environment.name.to_lowercase());
    Ok(items)
}

fn read_json_files(dir: &Path, warnings: &mut Vec<String>) -> CoreResult<Vec<(PathBuf, String)>> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => {
            return Err(CoreError::Io(format!(
                "cannot read {}: {error}",
                dir.display()
            )));
        }
    };

    let mut files = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        match fs::read_to_string(&path) {
            Ok(content) => files.push((path, content)),
            Err(error) => warnings.push(format!("{}: {error}", path.display())),
        }
    }
    Ok(files)
}

fn read_globals(path: &Path, warnings: &mut Vec<String>) -> CoreResult<Vec<Variable>> {
    match read_json_optional::<GlobalsFile>(path) {
        Ok(Some(file)) => Ok(file.values),
        Ok(None) => Ok(Vec::new()),
        Err(error) => {
            warnings.push(format!("{}: {error}", path.display()));
            Ok(Vec::new())
        }
    }
}

fn validate_collection(collection: &Collection) -> CoreResult<()> {
    validate_file_id(&collection.id)?;
    validate_name(&collection.name, "collection")?;
    if collection.description.chars().count() > 20_000 {
        return Err(CoreError::Validation(
            "collection description is too long".to_owned(),
        ));
    }
    if collection.variables.len() > 500 {
        return Err(CoreError::Validation(
            "collection exceeds the 500 variable limit".to_owned(),
        ));
    }

    let mut ids = HashSet::new();
    let mut count = 0usize;
    validate_items(&collection.items, 1, &mut count, &mut ids)
}

fn validate_items(
    items: &[Item],
    depth: u32,
    count: &mut usize,
    ids: &mut HashSet<String>,
) -> CoreResult<()> {
    if depth > 50 {
        return Err(CoreError::Validation(
            "folder nesting exceeds the 50 level limit".to_owned(),
        ));
    }

    for item in items {
        *count += 1;
        if *count > 5_000 {
            return Err(CoreError::Validation(
                "collection exceeds the 5000 item limit".to_owned(),
            ));
        }

        match item {
            Item::Folder(folder) => {
                validate_item_id(&folder.id, ids)?;
                validate_name(&folder.name, "folder")?;
                if folder.variables.len() > 500 {
                    return Err(CoreError::Validation(
                        "folder exceeds the 500 variable limit".to_owned(),
                    ));
                }
                validate_items(&folder.items, depth + 1, count, ids)?;
            }
            Item::Request(request) => {
                validate_item_id(&request.id, ids)?;
                validate_name(&request.name, "request")?;
                if request.headers.len() > 200 {
                    return Err(CoreError::Validation(
                        "request exceeds the 200 header limit".to_owned(),
                    ));
                }
                if request.url.raw.chars().count() > 32_768 {
                    return Err(CoreError::Validation("request URL is too long".to_owned()));
                }
                if request.url.query.len() > 200 {
                    return Err(CoreError::Validation(
                        "request exceeds the 200 query parameter limit".to_owned(),
                    ));
                }
                if request.scripts.pre_request.chars().count() > 1_048_576
                    || request.scripts.tests.chars().count() > 1_048_576
                {
                    return Err(CoreError::Validation(
                        "request script exceeds the 1MB limit".to_owned(),
                    ));
                }
                if let RequestBody::Raw { content, .. } = &request.body
                    && content.chars().count() > 20 * 1024 * 1024
                {
                    return Err(CoreError::Validation(
                        "request body exceeds the 20MB limit".to_owned(),
                    ));
                }
            }
        }
    }
    Ok(())
}

fn validate_error_for_id(value: &str) -> CoreError {
    CoreError::Validation(format!("invalid id '{value}'"))
}

fn validate_file_id(id: &str) -> CoreResult<()> {
    let valid = !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_');

    if valid {
        Ok(())
    } else {
        Err(validate_error_for_id(id))
    }
}

fn is_hex_color(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(|byte| byte.is_ascii_hexdigit())
}

fn validate_item_id(id: &str, ids: &mut HashSet<String>) -> CoreResult<()> {
    if id.trim().is_empty() || id.len() > 128 {
        return Err(validate_error_for_id(id));
    }
    if !ids.insert(id.to_owned()) {
        return Err(CoreError::Validation(format!("duplicate item id '{id}'")));
    }
    Ok(())
}

fn validate_name(name: &str, label: &str) -> CoreResult<()> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(CoreError::Validation(format!("{label} name is required")));
    }
    if trimmed.chars().count() > 200 {
        return Err(CoreError::Validation(format!(
            "{label} name must be 200 characters or fewer"
        )));
    }
    if trimmed.chars().any(char::is_control) {
        return Err(CoreError::Validation(format!(
            "{label} name contains control characters"
        )));
    }
    Ok(())
}

fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> CoreResult<()> {
    let mut data = serde_json::to_vec_pretty(value)
        .map_err(|err| CoreError::Parse(format!("cannot serialize {}: {err}", path.display())))?;
    data.push(b'\n');
    write_bytes_atomic(path, &data)
}

fn write_bytes_atomic(path: &Path, data: &[u8]) -> CoreResult<()> {
    let parent = path
        .parent()
        .ok_or_else(|| CoreError::Internal(format!("path has no parent: {}", path.display())))?;
    fs::create_dir_all(parent)
        .map_err(|err| CoreError::Io(format!("cannot create {}: {err}", parent.display())))?;

    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| CoreError::Internal(format!("invalid file name: {}", path.display())))?;
    let tmp = parent.join(format!("{file_name}.tmp"));
    let bak = parent.join(format!("{file_name}.bak"));

    let write_result = (|| -> std::io::Result<()> {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(data)?;
        file.sync_all()
    })();

    if let Err(error) = write_result {
        let _ = fs::remove_file(&tmp);
        return Err(CoreError::Io(format!(
            "cannot write {}: {error}",
            tmp.display()
        )));
    }

    if path.exists() {
        if bak.exists() {
            let _ = fs::remove_file(&bak);
        }
        if let Err(error) = fs::copy(path, &bak) {
            let _ = fs::remove_file(&tmp);
            return Err(CoreError::Io(format!(
                "cannot back up {}: {error}",
                path.display()
            )));
        }
        if let Err(error) = fs::remove_file(path) {
            let _ = fs::remove_file(&tmp);
            return Err(CoreError::Io(format!(
                "cannot replace {}: {error}",
                path.display()
            )));
        }
    }

    if let Err(error) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(CoreError::Io(format!(
            "cannot finish writing {}: {error}",
            path.display()
        )));
    }

    Ok(())
}

fn delete_file_set(path: &Path) -> CoreResult<()> {
    if !path.exists() {
        return Err(CoreError::NotFound(format!("file {}", path.display())));
    }

    fs::remove_file(path)
        .map_err(|err| CoreError::Io(format!("cannot delete {}: {err}", path.display())))?;

    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    if let Some(parent) = path.parent() {
        for suffix in ["bak", "tmp"] {
            let _ = fs::remove_file(parent.join(format!("{file_name}.{suffix}")));
        }
    }
    Ok(())
}

fn read_json_optional<T: DeserializeOwned>(path: &Path) -> CoreResult<Option<T>> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice::<T>(&bytes)
            .map(Some)
            .map_err(|err| CoreError::Parse(format!("{}: {err}", path.display()))),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(CoreError::Io(format!(
            "cannot read {}: {error}",
            path.display()
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{HeaderEntry, Request, Variable};

    fn library() -> (tempfile::TempDir, Library) {
        let dir = tempfile::tempdir().expect("temp dir");
        let library = Library::load(dir.path().join("appdata")).expect("library");
        (dir, library)
    }

    #[test]
    fn creates_default_settings_and_directories() {
        let (dir, library) = library();
        let settings_path = dir.path().join("appdata").join("settings.json");
        assert!(settings_path.exists());
        assert!(library.root().join("collections").is_dir());
        assert!(library.root().join("environments").is_dir());

        let settings: AppSettings =
            serde_json::from_slice(&fs::read(settings_path).expect("settings")).expect("json");
        assert_eq!(settings.library_path, library.root().to_string_lossy());
    }

    #[test]
    fn saves_and_loads_collection_with_backup() {
        let (_dir, library) = library();
        let mut collection = library.create_collection("Payments").expect("create");
        collection.items.push(Item::Request(Request::new(
            "Health",
            "GET",
            "{{baseUrl}}/health",
        )));
        library.save_collection(&collection).expect("save");

        collection.name = "Payments v2".to_owned();
        library.save_collection(&collection).expect("save again");

        let snapshot = library.snapshot().expect("snapshot");
        assert_eq!(snapshot.collections.len(), 1);
        assert_eq!(snapshot.collections[0].name, "Payments v2");
        assert!(
            library
                .root()
                .join("collections")
                .join(format!("{}.json.bak", collection.id))
                .exists()
        );
    }

    #[test]
    fn reports_corrupt_collection_files() {
        let (_dir, library) = library();
        fs::write(
            library.root().join("collections").join("broken.json"),
            "{ not json",
        )
        .expect("write");

        let snapshot = library.snapshot().expect("snapshot");
        assert!(
            snapshot
                .warnings
                .iter()
                .any(|warning| warning.contains("broken.json"))
        );
    }

    #[test]
    fn environment_activation_and_globals_roundtrip() {
        let (_dir, mut library) = library();
        let environment = library.create_environment("Staging").expect("env");
        library
            .save_globals(vec![Variable {
                key: "region".to_owned(),
                value: "ap-southeast-1".to_owned(),
                enabled: true,
                secret: false,
            }])
            .expect("globals");
        library
            .activate_environment(Some(environment.id.clone()))
            .expect("activate");

        let snapshot = library.snapshot().expect("snapshot");
        assert_eq!(snapshot.active_environment_id, Some(environment.id));
        assert_eq!(snapshot.globals.len(), 1);
    }

    #[test]
    fn environment_color_roundtrip_and_validation() {
        let (_dir, library) = library();
        let mut environment = library.create_environment("Dev").expect("env");
        environment.color = Some("#2563eb".to_owned());
        library.save_environment(&environment).expect("save color");

        let snapshot = library.snapshot().expect("snapshot");
        assert_eq!(snapshot.environments[0].color.as_deref(), Some("#2563eb"));

        environment.color = Some("blue".to_owned());
        assert!(library.save_environment(&environment).is_err());
    }

    #[test]
    fn ui_state_is_stored_as_json() {
        let (_dir, library) = library();
        assert!(library.load_ui_state().expect("load").is_none());
        library
            .save_ui_state(r#"{"schemaVersion":1,"tabs":[]}"#)
            .expect("save");
        assert!(
            library
                .load_ui_state()
                .expect("load")
                .expect("state")
                .contains("schemaVersion")
        );
        assert!(library.save_ui_state("not json").is_err());
    }

    #[test]
    fn rejects_invalid_collection_names() {
        let (_dir, library) = library();
        assert!(library.create_collection("   ").is_err());

        let mut collection = Collection::new("Valid");
        collection.name = String::new();
        assert!(library.save_collection(&collection).is_err());
    }

    #[test]
    fn copies_library_to_new_location() {
        let (dir, mut library) = library();
        let collection = library.create_collection("Copy me").expect("create");
        let new_root = dir.path().join("new-library");
        library
            .change_location(&new_root, true)
            .expect("change location");

        let snapshot = library.snapshot().expect("snapshot");
        assert_eq!(
            snapshot.collections[0].id, collection.id,
            "collection should be copied"
        );
        assert!(
            new_root
                .join("collections")
                .join(format!("{}.json", collection.id))
                .exists()
        );
        assert!(
            dir.path()
                .join("appdata")
                .join("library")
                .join("collections")
                .join(format!("{}.json", collection.id))
                .exists()
        );
    }

    #[test]
    fn header_entry_serialization_matches_native_format() {
        let (_dir, library) = library();
        let mut collection = Collection::new("Headers");
        let mut request = Request::new("Req", "GET", "https://example.com");
        request.headers.push(HeaderEntry {
            key: "Accept".to_owned(),
            value: "application/json".to_owned(),
            enabled: true,
        });
        collection.items.push(Item::Request(request));
        library.save_collection(&collection).expect("save");

        let raw = fs::read_to_string(
            library
                .root()
                .join("collections")
                .join(format!("{}.json", collection.id)),
        )
        .expect("read");
        assert!(raw.contains("\"type\": \"request\""));
        assert!(raw.contains("\"enabled\": true"));
        assert!(raw.ends_with('\n'));
    }
}
