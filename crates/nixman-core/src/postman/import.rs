use std::time::Instant;

use serde_json::{Map, Value};
use uuid::Uuid;

use crate::{
    error::{CoreError, CoreResult},
    model::{
        Auth, Collection, Environment, Folder, FormEntry, HeaderEntry, Item, Request, RequestBody,
        Scripts, UrlSpec, Variable,
    },
};

use super::report::{ImportCounts, ImportReport, ImportWarning};

const MAX_IMPORT_BYTES: usize = 50 * 1024 * 1024;
const MAX_ITEMS: usize = 5_000;
const MAX_DEPTH: usize = 50;

pub struct ImportedCollection {
    pub collection: Collection,
    pub report: ImportReport,
}

pub struct ImportedEnvironment {
    pub environment: Environment,
    pub report: ImportReport,
}

pub enum ImportPayload {
    Collection(Box<ImportedCollection>),
    Environment(Box<ImportedEnvironment>),
}

struct Importer {
    warnings: Vec<ImportWarning>,
    counts: ImportCounts,
    item_count: usize,
    contains_secrets: bool,
}

impl Importer {
    fn new() -> Self {
        Self {
            warnings: Vec::new(),
            counts: ImportCounts::default(),
            item_count: 0,
            contains_secrets: false,
        }
    }

    fn warn(&mut self, path: &str, code: &str, message: impl Into<String>) {
        self.warnings.push(ImportWarning {
            path: path.to_owned(),
            code: code.to_owned(),
            message: message.into(),
        });
    }
}

pub fn import_postman(json: &str) -> CoreResult<ImportPayload> {
    let started = Instant::now();
    if json.len() > MAX_IMPORT_BYTES {
        return Err(CoreError::Validation(
            "Postman file exceeds the 50MB import limit".to_owned(),
        ));
    }
    let content = json.trim_start_matches('\u{feff}');
    let root = serde_json::from_str::<Value>(content)
        .map_err(|error| CoreError::Parse(format!("invalid Postman JSON: {error}")))?;
    let object = root
        .as_object()
        .ok_or_else(|| CoreError::Validation("Postman file must be a JSON object".to_owned()))?;

    let scope = value_str(object.get("_postman_variable_scope"));
    if scope == "globals" {
        return Err(CoreError::Validation(
            "Postman globals import is not supported; import as an environment file".to_owned(),
        ));
    }
    if scope == "environment" || (object.get("values").is_some() && object.get("info").is_none()) {
        return import_environment_value(object, started)
            .map(|environment| ImportPayload::Environment(Box::new(environment)));
    }
    import_collection_value(object, started)
        .map(|collection| ImportPayload::Collection(Box::new(collection)))
}

fn import_collection_value(
    root: &Map<String, Value>,
    started: Instant,
) -> CoreResult<ImportedCollection> {
    let mut importer = Importer::new();
    let info = root
        .get("info")
        .and_then(Value::as_object)
        .ok_or_else(|| CoreError::Validation("Postman collection is missing info".to_owned()))?;

    let schema = value_str(info.get("schema"));
    if schema.contains("/v1.0.0/") || root.contains_key("requests") || root.contains_key("folders")
    {
        return Err(CoreError::Validation(
            "Postman v1 collections are not supported. Export the collection as v2.1 from Postman and import again.".to_owned(),
        ));
    }
    if schema.contains("/v2.0.0/") {
        importer.warn(
            "",
            "V2_WARNING",
            "Postman v2.0 file imported with v2.1-compatible mapping.",
        );
    } else if !schema.contains("/v2.1.0/") {
        importer.warn(
            "",
            "V2_WARNING",
            "Missing or unknown schema; attempting v2.x import.",
        );
    }

    let name = clean_name(&value_str(info.get("name")), "Imported collection");
    let id = import_id(info.get("_postman_id"), &name, &mut importer);
    let description = description(info.get("description"), &name, &mut importer);
    let variables = map_variables(root.get("variable"), &name, &mut importer);
    importer.counts.variables += variables.len() as u32;
    let auth = map_auth(root.get("auth"), &name, &mut importer);
    let scripts = map_events(root.get("event"), &name, &mut importer);
    let extras = unknown_fields(root, &["info", "item", "variable", "auth", "event"]);

    let items = map_items(root.get("item"), &name, 0, &mut importer)?;

    let mut collection = Collection::new(name.clone());
    collection.id = id;
    collection.description = description;
    collection.variables = variables;
    collection.auth = auth;
    collection.scripts = scripts;
    collection.items = items;
    collection.extras = extras;

    Ok(ImportedCollection {
        report: build_report("collection", &collection.id, &name, importer, started),
        collection,
    })
}

fn import_environment_value(
    root: &Map<String, Value>,
    started: Instant,
) -> CoreResult<ImportedEnvironment> {
    let mut importer = Importer::new();
    let name = clean_name(&value_str(root.get("name")), "Imported environment");
    let id = import_id(
        root.get("id").or_else(|| root.get("_postman_id")),
        &name,
        &mut importer,
    );
    let values = map_variables(root.get("values"), &name, &mut importer);
    importer.counts.variables = values.len() as u32;
    for variable in &values {
        if variable.secret {
            importer.contains_secrets = true;
        }
    }

    let mut environment = Environment::new(name.clone());
    environment.id = id;
    environment.values = values;

    Ok(ImportedEnvironment {
        report: build_report("environment", &environment.id, &name, importer, started),
        environment,
    })
}

fn build_report(
    kind: &str,
    id: &str,
    name: &str,
    mut importer: Importer,
    started: Instant,
) -> ImportReport {
    if importer.counts.scripts > 0 {
        importer.warn(
            "",
            "SCRIPTS_PRESENT",
            "Collection contains scripts. Scripts only run when you press Send.",
        );
    }
    ImportReport {
        kind: kind.to_owned(),
        id: id.to_owned(),
        name: name.to_owned(),
        counts: importer.counts,
        warnings: importer.warnings,
        duration_ms: started.elapsed().as_millis().min(u128::from(u32::MAX)) as u32,
        contains_secrets: importer.contains_secrets,
    }
}

fn import_id(value: Option<&Value>, path: &str, importer: &mut Importer) -> String {
    let raw = value_str(value);
    if Uuid::parse_str(&raw).is_ok() {
        return raw;
    }
    importer.warn(
        path,
        "INVALID_UUID",
        "Collection/environment id is missing or not a UUID; generated a new id.",
    );
    crate::model::new_id()
}

fn description(value: Option<&Value>, path: &str, importer: &mut Importer) -> String {
    match value {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Object(object)) => {
            importer.warn(
                path,
                "DESCRIPTION_OBJECT",
                "Object description converted to plain text.",
            );
            value_str(object.get("content"))
        }
        _ => String::new(),
    }
}

fn map_items(
    value: Option<&Value>,
    parent_path: &str,
    depth: usize,
    importer: &mut Importer,
) -> CoreResult<Vec<Item>> {
    if depth > MAX_DEPTH {
        return Err(CoreError::Validation(
            "Postman collection nesting exceeds 50 levels".to_owned(),
        ));
    }
    let Some(items) = value.and_then(Value::as_array) else {
        return Ok(Vec::new());
    };

    let mut mapped = Vec::new();
    for (index, item) in items.iter().enumerate() {
        let Some(object) = item.as_object() else {
            importer.warn(
                parent_path,
                "INVALID_ITEM",
                format!("Item #{index} is not an object and was skipped."),
            );
            continue;
        };
        importer.item_count += 1;
        if importer.item_count > MAX_ITEMS {
            return Err(CoreError::Validation(
                "Postman collection exceeds the 5,000 item limit".to_owned(),
            ));
        }

        let name = {
            let value = value_str(object.get("name")).trim().to_owned();
            if value.is_empty() {
                "Untitled".to_owned()
            } else {
                value
            }
        };
        let path = join_path(parent_path, &name);
        if object.get("request").is_some() {
            if object.get("item").is_some() {
                importer.warn(
                    &path,
                    "ITEM_AMBIGUOUS",
                    "Item has both request and item; request was imported.",
                );
            }
            mapped.push(Item::Request(map_request(object, &path, importer)));
        } else if object.get("item").is_some() {
            mapped.push(Item::Folder(map_folder(object, &path, depth, importer)?));
        } else {
            importer.warn(
                &path,
                "INVALID_ITEM",
                "Item has neither request nor item and was skipped.",
            );
        }
    }
    Ok(mapped)
}

fn map_folder(
    object: &Map<String, Value>,
    path: &str,
    depth: usize,
    importer: &mut Importer,
) -> CoreResult<Folder> {
    importer.counts.folders += 1;
    let name = clean_name(&value_str(object.get("name")), "Untitled folder");
    let mut folder = Folder::new(name);
    folder.description = description(object.get("description"), path, importer);
    folder.auth = map_auth(object.get("auth"), path, importer);
    folder.scripts = map_events(object.get("event"), path, importer);
    folder.variables = map_variables(object.get("variable"), path, importer);
    importer.counts.variables += folder.variables.len() as u32;
    folder.items = map_items(object.get("item"), path, depth + 1, importer)?;
    Ok(folder)
}

fn map_request(object: &Map<String, Value>, path: &str, importer: &mut Importer) -> Request {
    importer.counts.requests += 1;
    if object
        .get("response")
        .and_then(Value::as_array)
        .is_some_and(|examples| !examples.is_empty())
    {
        importer.warn(
            path,
            "EXAMPLES_DROPPED",
            "Response examples were not imported.",
        );
    }

    let request_value = object.get("request");
    let request_obj = request_value.and_then(Value::as_object);
    let name = clean_name(&value_str(object.get("name")), "Untitled request");

    let method = request_obj
        .and_then(|request| request.get("method"))
        .map(|value| value_str(Some(value)))
        .filter(|value| !value.trim().is_empty())
        .map(|value| value.trim().to_uppercase())
        .unwrap_or_else(|| {
            importer.warn(
                path,
                "METHOD_DEFAULTED",
                "Request had no method; GET was used.",
            );
            "GET".to_owned()
        });

    let url = if let Some(Value::String(raw)) = request_value {
        map_url(Some(&Value::String(raw.clone())), path, importer)
    } else {
        map_url(
            request_obj.and_then(|request| request.get("url")),
            path,
            importer,
        )
    };
    let headers = map_headers(
        request_obj.and_then(|request| request.get("header")),
        path,
        importer,
    );
    let body = map_body(
        request_obj.and_then(|request| request.get("body")),
        path,
        importer,
    );
    let auth = map_auth(
        request_obj.and_then(|request| request.get("auth")),
        path,
        importer,
    );
    let description = description(
        request_obj
            .and_then(|request| request.get("description"))
            .or_else(|| object.get("description")),
        path,
        importer,
    );
    let scripts = map_events(object.get("event"), path, importer);

    let mut request = Request::new(name, method, url.raw.clone());
    request.description = description;
    request.url = url;
    request.headers = headers;
    request.body = body;
    request.auth = auth;
    request.scripts = scripts;
    request
}

fn map_url(value: Option<&Value>, path: &str, importer: &mut Importer) -> UrlSpec {
    match value {
        Some(Value::String(raw)) => UrlSpec {
            query: parse_raw_query(raw),
            raw: raw.clone(),
            path_variables: Vec::new(),
        },
        Some(Value::Object(object)) => {
            let mut raw = value_str(object.get("raw"));
            let query = map_query(object.get("query"), path, importer);
            let path_variables = map_path_variables(object.get("variable"));
            if raw.trim().is_empty() {
                raw = build_raw_url(object);
                if !query.is_empty() && !raw.contains('?') {
                    let mut serializer = url::form_urlencoded::Serializer::new(String::new());
                    for entry in &query {
                        serializer.append_pair(&entry.key, &entry.value);
                    }
                    raw.push('?');
                    raw.push_str(&serializer.finish());
                }
            }
            if let Some(hash) = object.get("hash").map(|value| value_str(Some(value)))
                && !hash.is_empty()
                && !raw.contains('#')
            {
                raw.push('#');
                raw.push_str(&hash);
            }
            if raw.trim().is_empty() {
                importer.warn(path, "URL_MISSING", "Request has no URL.");
            }
            UrlSpec {
                raw,
                query,
                path_variables,
            }
        }
        None => {
            importer.warn(path, "URL_MISSING", "Request has no URL.");
            UrlSpec::default()
        }
        _ => UrlSpec::default(),
    }
}

fn build_raw_url(object: &Map<String, Value>) -> String {
    let protocol = {
        let value = value_str(object.get("protocol"));
        if value.is_empty() {
            "http".to_owned()
        } else {
            value
        }
    };
    let host = value_array(object.get("host")).join(".");
    if host.is_empty() {
        return String::new();
    }
    let port = value_str(object.get("port"));
    let mut path = value_array(object.get("path")).join("/");
    if !path.is_empty() && !path.starts_with('/') {
        path.insert(0, '/');
    }
    format!(
        "{protocol}://{host}{}{path}",
        if port.is_empty() {
            String::new()
        } else {
            format!(":{port}")
        }
    )
}

fn parse_raw_query(raw: &str) -> Vec<HeaderEntry> {
    let without_fragment = raw.split('#').next().unwrap_or(raw);
    let Some((_, query)) = without_fragment.split_once('?') else {
        return Vec::new();
    };
    url::form_urlencoded::parse(query.as_bytes())
        .map(|(key, value)| HeaderEntry {
            key: key.into_owned(),
            value: value.into_owned(),
            enabled: true,
            secret_ref: None,
        })
        .collect()
}

fn map_query(value: Option<&Value>, path: &str, importer: &mut Importer) -> Vec<HeaderEntry> {
    let Some(entries) = value.and_then(Value::as_array) else {
        return Vec::new();
    };
    entries
        .iter()
        .filter_map(|entry| {
            let object = entry.as_object()?;
            let key = value_str(object.get("key"));
            if key.is_empty() {
                importer.warn(
                    path,
                    "INVALID_QUERY_ENTRY",
                    "Query entry without a key was skipped.",
                );
                return None;
            }
            Some(HeaderEntry {
                key,
                value: value_str(object.get("value")),
                enabled: !object
                    .get("disabled")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                secret_ref: None,
            })
        })
        .collect()
}

fn map_path_variables(value: Option<&Value>) -> Vec<crate::model::PathVariable> {
    value
        .and_then(Value::as_array)
        .map(|entries| {
            entries
                .iter()
                .filter_map(|entry| {
                    let object = entry.as_object()?;
                    let key = value_str(object.get("key"));
                    if key.is_empty() {
                        return None;
                    }
                    Some(crate::model::PathVariable {
                        key,
                        value: value_str(object.get("value")),
                        enabled: !object
                            .get("disabled")
                            .and_then(Value::as_bool)
                            .unwrap_or(false),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn map_headers(value: Option<&Value>, path: &str, importer: &mut Importer) -> Vec<HeaderEntry> {
    match value {
        Some(Value::String(raw)) => raw
            .lines()
            .filter_map(|line| {
                let (key, value) = line.split_once(':')?;
                let key = key.trim();
                if key.is_empty() {
                    return None;
                }
                Some(HeaderEntry {
                    key: key.to_owned(),
                    value: value.trim().to_owned(),
                    enabled: true,
                    secret_ref: None,
                })
            })
            .collect(),
        Some(Value::Array(entries)) => entries
            .iter()
            .filter_map(|entry| {
                let object = entry.as_object()?;
                let key = value_str(object.get("key")).trim().to_owned();
                if key.is_empty() {
                    importer.warn(path, "INVALID_HEADER", "Header without a key was skipped.");
                    return None;
                }
                Some(HeaderEntry {
                    key,
                    value: value_str(object.get("value")),
                    enabled: !object
                        .get("disabled")
                        .and_then(Value::as_bool)
                        .unwrap_or(false),
                    secret_ref: None,
                })
            })
            .collect(),
        _ => Vec::new(),
    }
}

fn map_body(value: Option<&Value>, path: &str, importer: &mut Importer) -> RequestBody {
    let Some(object) = value.and_then(Value::as_object) else {
        return RequestBody::None;
    };
    if object
        .get("disabled")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        importer.warn(path, "BODY_DISABLED", "Disabled body imported as none.");
        return RequestBody::None;
    }

    match value_str(object.get("mode")).as_str() {
        "raw" => {
            let content = value_str(object.get("raw"));
            let language_value = object
                .get("options")
                .and_then(Value::as_object)
                .and_then(|options| options.get("raw"))
                .and_then(Value::as_object)
                .and_then(|raw| raw.get("language"))
                .map(|value| value_str(Some(value)))
                .unwrap_or_default();
            let language = match language_value.as_str() {
                "json" | "xml" | "html" | "text" => language_value,
                "" => sniff_language(&content),
                other => {
                    importer.warn(
                        path,
                        "UNSUPPORTED_RAW_LANGUAGE",
                        format!("Raw language '{other}' mapped to text."),
                    );
                    "text".to_owned()
                }
            };
            RequestBody::Raw { content, language }
        }
        "urlencoded" => RequestBody::Urlencoded {
            entries: map_key_value_entries(object.get("urlencoded")),
        },
        "formdata" => {
            let entries = object
                .get("formdata")
                .and_then(Value::as_array)
                .map(|entries| {
                    entries
                        .iter()
                        .filter_map(|entry| {
                            let entry = entry.as_object()?;
                            let key = value_str(entry.get("key")).trim().to_owned();
                            if key.is_empty() {
                                return None;
                            }
                            let kind = value_str(entry.get("type"));
                            let value = if kind == "file" {
                                map_form_file_value(entry.get("src"), path, importer)
                            } else {
                                value_str(entry.get("value"))
                            };
                            Some(FormEntry {
                                key,
                                value,
                                enabled: !entry
                                    .get("disabled")
                                    .and_then(Value::as_bool)
                                    .unwrap_or(false),
                                kind: if kind == "file" {
                                    "file".to_owned()
                                } else {
                                    "text".to_owned()
                                },
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            RequestBody::FormData { entries }
        }
        "file" => {
            let src = object
                .get("file")
                .and_then(Value::as_object)
                .and_then(|file| file.get("src"));
            let file_path = map_single_file(src, path, importer);
            RequestBody::Binary { file_path }
        }
        "graphql" => {
            let graphql = object.get("graphql").and_then(Value::as_object);
            let query = graphql
                .map(|graphql| value_str(graphql.get("query")))
                .unwrap_or_default();
            let variables = graphql
                .and_then(|graphql| graphql.get("variables"))
                .map(|value| match value {
                    Value::String(text) => text.clone(),
                    Value::Null => String::new(),
                    other => serde_json::to_string(other).unwrap_or_default(),
                })
                .unwrap_or_default();
            let operation_name = graphql
                .map(|graphql| value_str(graphql.get("operationName")))
                .unwrap_or_default();
            RequestBody::Graphql {
                query,
                variables,
                operation_name,
            }
        }
        "" | "none" => RequestBody::None,
        mode => {
            importer.warn(
                path,
                "UNSUPPORTED_BODY_MODE",
                format!("Body mode '{mode}' imported as none."),
            );
            RequestBody::None
        }
    }
}

fn map_form_file_value(value: Option<&Value>, path: &str, importer: &mut Importer) -> String {
    match value {
        Some(Value::Array(files)) => {
            if files.len() > 1 {
                importer.warn(
                    path,
                    "MULTIFILE_FORMDATA",
                    "Multiple form-data files imported using the first file.",
                );
            }
            files
                .first()
                .map(|value| value_str(Some(value)))
                .unwrap_or_default()
        }
        Some(Value::String(file)) => file.clone(),
        _ => {
            importer.warn(path, "FILE_PATH_MISSING", "Form-data file path is missing.");
            String::new()
        }
    }
}

fn map_single_file(value: Option<&Value>, path: &str, importer: &mut Importer) -> String {
    match value {
        Some(Value::String(file)) => file.clone(),
        Some(Value::Array(_)) => map_form_file_value(value, path, importer),
        _ => {
            importer.warn(path, "FILE_PATH_MISSING", "Binary file path is missing.");
            String::new()
        }
    }
}

fn map_key_value_entries(value: Option<&Value>) -> Vec<HeaderEntry> {
    value
        .and_then(Value::as_array)
        .map(|entries| {
            entries
                .iter()
                .filter_map(|entry| {
                    let object = entry.as_object()?;
                    let key = value_str(object.get("key"));
                    if key.is_empty() {
                        return None;
                    }
                    Some(HeaderEntry {
                        key,
                        value: value_str(object.get("value")),
                        enabled: !object
                            .get("disabled")
                            .and_then(Value::as_bool)
                            .unwrap_or(false),
                        secret_ref: None,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn map_auth(value: Option<&Value>, path: &str, importer: &mut Importer) -> Auth {
    let Some(object) = value.and_then(Value::as_object) else {
        return Auth::default();
    };
    let kind = value_str(object.get("type"));
    match kind.as_str() {
        "" | "inherit" => Auth::default(),
        "noauth" => Auth {
            kind: "none".to_owned(),
            ..Auth::default()
        },
        "basic" => Auth {
            kind: "basic".to_owned(),
            username: auth_parameter(object, "basic", "username"),
            password: auth_parameter(object, "basic", "password"),
            ..Auth::default()
        },
        "bearer" => Auth {
            kind: "bearer".to_owned(),
            token: auth_parameter(object, "bearer", "token"),
            ..Auth::default()
        },
        "apikey" => Auth {
            kind: "apiKey".to_owned(),
            key: auth_parameter(object, "apikey", "key"),
            value: auth_parameter(object, "apikey", "value"),
            location: auth_parameter(object, "apikey", "in").or_else(|| Some("header".to_owned())),
            ..Auth::default()
        },
        other => {
            importer.warn(
                path,
                "UNSUPPORTED_AUTH",
                format!("Auth type '{other}' imported as none. Configure it manually."),
            );
            Auth {
                kind: "none".to_owned(),
                ..Auth::default()
            }
        }
    }
}

fn auth_parameter(object: &Map<String, Value>, auth_type: &str, key: &str) -> Option<String> {
    object
        .get(auth_type)
        .and_then(Value::as_array)
        .and_then(|entries| {
            entries.iter().find_map(|entry| {
                let entry = entry.as_object()?;
                (value_str(entry.get("key")) == key).then(|| value_str(entry.get("value")))
            })
        })
}

fn map_events(value: Option<&Value>, path: &str, importer: &mut Importer) -> Scripts {
    let mut scripts = Scripts::default();
    let Some(events) = value.and_then(Value::as_array) else {
        return scripts;
    };
    for event in events {
        let Some(object) = event.as_object() else {
            continue;
        };
        let listen = value_str(object.get("listen"));
        let Some(script) = object.get("script").and_then(Value::as_object) else {
            continue;
        };
        if script.get("src").is_some() {
            importer.warn(
                path,
                "EXTERNAL_SCRIPT_SRC",
                "External script source is not supported and was skipped.",
            );
        }
        let source = match script.get("exec") {
            Some(Value::String(text)) => text.clone(),
            Some(Value::Array(lines)) => lines
                .iter()
                .map(|value| value_str(Some(value)))
                .collect::<Vec<_>>()
                .join("\n"),
            _ => String::new(),
        };
        let source = source.replace("\r\n", "\n").replace('\r', "\n");
        if source.trim().is_empty() {
            continue;
        }
        scan_script(&source, path, importer);
        match listen.as_str() {
            "prerequest" => {
                if !scripts.pre_request.is_empty() {
                    scripts.pre_request.push('\n');
                }
                scripts.pre_request.push_str(&source);
                importer.counts.scripts += 1;
            }
            "test" => {
                if !scripts.tests.is_empty() {
                    scripts.tests.push('\n');
                }
                scripts.tests.push_str(&source);
                importer.counts.scripts += 1;
            }
            _ => {}
        }
    }
    scripts
}

fn scan_script(source: &str, path: &str, importer: &mut Importer) {
    let checks = [
        "require(",
        "pm.visualizer",
        "pm.execution",
        "setTimeout(",
        "setInterval(",
        "pm.cookies.set",
        "cheerio",
        "lodash",
        "xml2js",
    ];
    let found: Vec<&str> = checks
        .iter()
        .copied()
        .filter(|needle| source.contains(needle))
        .collect();
    if !found.is_empty() {
        importer.warn(
            path,
            "SCRIPT_API_UNSUPPORTED",
            format!(
                "Script uses APIs that may not be supported: {}.",
                found.join(", ")
            ),
        );
    }
}

fn map_variables(value: Option<&Value>, path: &str, importer: &mut Importer) -> Vec<Variable> {
    let Some(entries) = value.and_then(Value::as_array) else {
        return Vec::new();
    };
    entries
        .iter()
        .filter_map(|entry| {
            let object = entry.as_object()?;
            let key = value_str(object.get("key")).trim().to_owned();
            if key.is_empty() {
                importer.warn(
                    path,
                    "INVALID_VARIABLE",
                    "Variable without a key was skipped.",
                );
                return None;
            }
            let secret = value_str(object.get("type")) == "secret";
            let enabled = if let Some(enabled) = object.get("enabled").and_then(Value::as_bool) {
                enabled
            } else {
                !object
                    .get("disabled")
                    .and_then(Value::as_bool)
                    .unwrap_or(false)
            };
            if secret {
                importer.contains_secrets = true;
            }
            Some(Variable {
                key,
                value: value_str(object.get("value")),
                enabled,
                secret,
                secret_ref: None,
            })
        })
        .collect()
}

fn unknown_fields(object: &Map<String, Value>, known: &[&str]) -> Map<String, Value> {
    object
        .iter()
        .filter(|(key, _)| !known.contains(&key.as_str()))
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect()
}

fn sniff_language(content: &str) -> String {
    let trimmed = content.trim_start();
    if (trimmed.starts_with('{') || trimmed.starts_with('['))
        && serde_json::from_str::<Value>(content).is_ok()
    {
        return "json".to_owned();
    }
    if trimmed.starts_with('<') {
        return "xml".to_owned();
    }
    "text".to_owned()
}

fn value_str(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) => number.to_string(),
        Some(Value::Bool(boolean)) => boolean.to_string(),
        Some(Value::Null) | None => String::new(),
        Some(other) => serde_json::to_string(other).unwrap_or_default(),
    }
}

fn value_array(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::Array(values)) => values.iter().map(|value| value_str(Some(value))).collect(),
        Some(Value::String(value)) => value.split('/').map(str::to_owned).collect(),
        _ => Vec::new(),
    }
}

fn join_path(parent: &str, name: &str) -> String {
    if parent.trim().is_empty() {
        name.to_owned()
    } else {
        format!("{parent} / {name}")
    }
}

fn clean_name(value: &str, fallback: &str) -> String {
    let cleaned: String = value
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
