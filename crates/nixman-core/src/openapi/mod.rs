use std::{collections::HashMap, time::Instant};

use serde_json::{Map, Value, json};

use crate::{
    error::{CoreError, CoreResult},
    model::{
        Auth, Collection, Folder, FormEntry, HeaderEntry, Item, Request, RequestBody, UrlSpec,
        Variable,
    },
    postman::{
        ImportCounts, ImportPayload, ImportReport, ImportWarning, ImportedCollection,
        collection_contains_secrets,
    },
};

const MAX_OPERATIONS: usize = 5_000;
const MAX_SCHEMA_DEPTH: usize = 20;

pub fn try_import(text: &str) -> Option<CoreResult<ImportPayload>> {
    let trimmed = text.trim_start_matches('\u{feff}');
    if !trimmed.contains("\"openapi\"")
        && !trimmed.contains("\"swagger\"")
        && !trimmed.contains("openapi:")
        && !trimmed.contains("swagger:")
    {
        return None;
    }
    let root = match parse_document(trimmed) {
        Ok(value) => value,
        Err(error) => return Some(Err(error)),
    };
    if root.get("openapi").is_none() && root.get("swagger").is_none() {
        return None;
    }
    Some(import_root(root))
}

fn parse_document(text: &str) -> CoreResult<Value> {
    if let Ok(value) = serde_json::from_str::<Value>(text) {
        return Ok(value);
    }
    serde_yaml::from_str::<Value>(text)
        .map_err(|error| CoreError::Parse(format!("invalid OpenAPI JSON/YAML: {error}")))
}

fn import_root(root: Value) -> CoreResult<ImportPayload> {
    let started = Instant::now();
    if root.get("swagger").and_then(Value::as_str) == Some("2.0") {
        return import_spec(&root, 2, started);
    }
    if root
        .get("openapi")
        .and_then(Value::as_str)
        .is_some_and(|version| version.starts_with("3."))
    {
        return import_spec(&root, 3, started);
    }
    Err(CoreError::Validation(
        "Only OpenAPI 3.x and Swagger 2.0 documents are supported".to_owned(),
    ))
}

fn import_spec(root: &Value, version: u32, started: Instant) -> CoreResult<ImportPayload> {
    let info = root.get("info").and_then(Value::as_object);
    let name = info
        .and_then(|info| info.get("title"))
        .and_then(Value::as_str)
        .unwrap_or("Imported API")
        .trim()
        .to_owned();
    let description = info
        .and_then(|info| info.get("description"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_owned();
    let paths = root
        .get("paths")
        .and_then(Value::as_object)
        .ok_or_else(|| CoreError::Validation("spec has no paths object".to_owned()))?;

    let mut collection = Collection::new(name.clone());
    collection.description = description;
    let (base_url, mut warnings) = document_base_url(root, version);
    collection.variables.push(Variable {
        key: "baseUrl".to_owned(),
        value: base_url,
        enabled: true,
        secret: false,
        secret_ref: None,
    });
    let (auth, auth_warnings) = document_auth(root, version);
    collection.auth = auth;
    warnings.extend(auth_warnings);

    let mut importer = Importer {
        root,
        warnings,
        counts: ImportCounts::default(),
        folders: Vec::new(),
        folder_index: HashMap::new(),
        root_requests: Vec::new(),
        tag_descriptions: tag_descriptions(root),
        path_variables: HashMap::new(),
        security_warned: false,
        base_url_warned: false,
    };

    'paths: for (path, path_item) in paths {
        let Some(path_item) = path_item.as_object() else {
            continue;
        };
        let path_parameters = path_item
            .get("parameters")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        for method in [
            "get", "post", "put", "patch", "delete", "head", "options", "trace",
        ] {
            let Some(operation) = path_item.get(method) else {
                continue;
            };
            if !operation.is_object() {
                continue;
            }
            if importer.counts.requests as usize >= MAX_OPERATIONS {
                importer.warn(
                    path,
                    "OPENAPI_LIMIT",
                    "Operation limit reached; remaining paths were skipped.",
                );
                break 'paths;
            }
            let operation = operation.as_object().cloned().unwrap_or_default();
            importer.import_operation(
                &mut collection,
                path,
                method,
                &path_parameters,
                &operation,
                version,
            );
        }
    }

    if importer.counts.requests == 0 {
        return Err(CoreError::Validation(
            "No HTTP operations were found in the spec".to_owned(),
        ));
    }
    if root.get("webhooks").is_some() {
        importer.warn(
            "",
            "OPENAPI_WEBHOOKS",
            "OpenAPI webhooks are not supported and were skipped.",
        );
    }

    let folder_count = importer.folders.len() as u32;
    for folder in importer.folders {
        collection.items.push(Item::Folder(folder));
    }
    collection.items.extend(importer.root_requests);
    importer.counts.folders = folder_count;
    importer.counts.variables = collection.variables.len() as u32;

    let mut report = ImportReport {
        kind: "collection".to_owned(),
        id: collection.id.clone(),
        name: collection.name.clone(),
        counts: importer.counts,
        warnings: importer.warnings,
        duration_ms: started.elapsed().as_millis().min(u128::from(u32::MAX)) as u32,
        contains_secrets: false,
    };
    report.contains_secrets = collection_contains_secrets(&collection);
    Ok(ImportPayload::Collection(Box::new(ImportedCollection {
        collection,
        report,
    })))
}

struct Importer<'a> {
    root: &'a Value,
    warnings: Vec<ImportWarning>,
    counts: ImportCounts,
    folders: Vec<Folder>,
    folder_index: HashMap<String, usize>,
    root_requests: Vec<Item>,
    tag_descriptions: HashMap<String, String>,
    path_variables: HashMap<String, String>,
    security_warned: bool,
    base_url_warned: bool,
}

impl<'a> Importer<'a> {
    fn warn(&mut self, path: &str, code: &str, message: impl Into<String>) {
        self.warnings.push(ImportWarning {
            path: path.to_owned(),
            code: code.to_owned(),
            message: message.into(),
        });
    }

    fn import_operation(
        &mut self,
        collection: &mut Collection,
        path: &str,
        method: &str,
        path_parameters: &[Value],
        operation: &Map<String, Value>,
        version: u32,
    ) {
        if operation.get("security").is_some() && !self.security_warned {
            self.security_warned = true;
            self.warn(
                path,
                "OPENAPI_SECURITY_OVERRIDE",
                "Per-operation security requirements are not applied; the document-level auth is used.",
            );
        }
        if operation.get("callbacks").is_some() {
            self.warn(
                path,
                "OPENAPI_CALLBACKS",
                "Callbacks are not supported and were skipped.",
            );
        }

        let mut parameters = path_parameters.to_vec();
        if let Some(items) = operation.get("parameters").and_then(Value::as_array) {
            parameters.extend(items.iter().cloned());
        }
        let parameters = self.merge_parameters(parameters, path);

        let mut request_path = path.to_owned();
        let mut query = Vec::new();
        let mut headers = Vec::new();
        for parameter in &parameters {
            let parameter = self.resolve(parameter, path, &mut Vec::new());
            let location = parameter.get("in").and_then(Value::as_str).unwrap_or("");
            let key = parameter
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            if key.is_empty() {
                continue;
            }
            let required = parameter
                .get("required")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let value = self.parameter_value(&parameter, path);
            match location {
                "query" => query.push(HeaderEntry {
                    key: key.to_owned(),
                    value: value.clone(),
                    enabled: required || !value.is_empty(),
                    secret_ref: None,
                }),
                "header" => headers.push(HeaderEntry {
                    key: key.to_owned(),
                    value: value.clone(),
                    enabled: required || !value.is_empty(),
                    secret_ref: None,
                }),
                "path" => {
                    let token = variable_name(key);
                    request_path =
                        request_path.replace(&format!("{{{key}}}"), &format!("{{{{{token}}}}}"));
                    self.path_variables.entry(token).or_insert_with(|| value);
                }
                "cookie" => self.warn(
                    path,
                    "OPENAPI_COOKIE_PARAM",
                    format!("Cookie parameter {key} is not imported."),
                ),
                _ => {}
            }
        }

        for (token, value) in &self.path_variables {
            if !collection.variables.iter().any(|item| item.key == *token) {
                collection.variables.push(Variable {
                    key: token.clone(),
                    value: value.clone(),
                    enabled: true,
                    secret: false,
                    secret_ref: None,
                });
            }
        }

        let base_url = collection
            .variables
            .iter()
            .find(|variable| variable.key == "baseUrl")
            .map(|variable| variable.value.as_str())
            .unwrap_or("");
        let url_raw = if base_url.is_empty() {
            if !self.base_url_warned {
                self.base_url_warned = true;
                self.warn(
                    path,
                    "OPENAPI_BASE_URL_MISSING",
                    "No server URL was found; fill the baseUrl variable before sending.",
                );
            }
            request_path
        } else {
            format!("{{{{baseUrl}}}}{request_path}")
        };

        let (body, body_headers) = if version == 3 {
            self.openapi3_body(operation, path)
        } else {
            self.swagger2_body(&parameters, operation, path)
        };
        headers.extend(body_headers);

        let name = operation
            .get("summary")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .or_else(|| {
                operation
                    .get("operationId")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
            })
            .map(str::to_owned)
            .unwrap_or_else(|| format!("{} {path}", method.to_uppercase()));
        let description = operation
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_owned();
        let mut request = Request::new(name, method.to_uppercase(), url_raw);
        request.description = description;
        request.url = UrlSpec {
            raw: request.url.raw,
            query,
            path_variables: Vec::new(),
        };
        request.headers = headers;
        request.body = body;
        self.counts.requests += 1;

        let tag = operation
            .get("tags")
            .and_then(Value::as_array)
            .and_then(|tags| tags.first())
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty());
        if let Some(tag) = tag {
            let index = if let Some(index) = self.folder_index.get(tag) {
                *index
            } else {
                let mut folder = Folder::new(tag);
                folder.description = self.tag_descriptions.get(tag).cloned().unwrap_or_default();
                let index = self.folders.len();
                self.folders.push(folder);
                self.folder_index.insert(tag.to_owned(), index);
                index
            };
            self.folders[index].items.push(Item::Request(request));
        } else {
            self.root_requests.push(Item::Request(request));
        }
    }

    fn merge_parameters(&mut self, values: Vec<Value>, path: &str) -> Vec<Value> {
        let mut seen = HashMap::new();
        let mut output = Vec::new();
        for value in values {
            let resolved = self.resolve(&value, path, &mut Vec::new());
            let name = resolved.get("name").and_then(Value::as_str).unwrap_or("");
            let location = resolved.get("in").and_then(Value::as_str).unwrap_or("");
            let key = format!("{location}:{name}");
            if let Some(index) = seen.get(&key) {
                output[*index] = resolved;
            } else {
                seen.insert(key, output.len());
                output.push(resolved);
            }
        }
        output
    }

    fn resolve(&mut self, value: &Value, path: &str, stack: &mut Vec<String>) -> Value {
        let Some(reference) = value.get("$ref").and_then(Value::as_str) else {
            return value.clone();
        };
        if stack.iter().any(|item| item == reference) {
            return Value::Object(Map::new());
        }
        if !reference.starts_with("#/") {
            self.warn(
                path,
                "OPENAPI_EXTERNAL_REF",
                format!("External reference {reference} is not supported."),
            );
            return Value::Object(Map::new());
        }
        let Some(target) = self.root.pointer(&reference[1..]) else {
            self.warn(
                path,
                "OPENAPI_REF_MISSING",
                format!("Reference {reference} was not found."),
            );
            return Value::Object(Map::new());
        };
        stack.push(reference.to_owned());
        let resolved = self.resolve(target, path, stack);
        stack.pop();
        resolved
    }

    fn parameter_value(&mut self, parameter: &Value, path: &str) -> String {
        if let Some(value) = parameter.get("example") {
            return value_as_string(value);
        }
        if let Some(value) = parameter
            .get("examples")
            .and_then(Value::as_object)
            .and_then(|examples| examples.values().next())
            .and_then(|example| example.get("value"))
        {
            return value_as_string(value);
        }
        if let Some(value) = parameter.get("default") {
            return value_as_string(value);
        }
        if let Some(schema) = parameter.get("schema") {
            let example = self.schema_example(schema, path, &mut Vec::new(), 0);
            if !example.is_null() {
                return value_as_string(&example);
            }
        }
        String::new()
    }

    fn schema_example(
        &mut self,
        schema: &Value,
        path: &str,
        stack: &mut Vec<String>,
        depth: usize,
    ) -> Value {
        if depth >= MAX_SCHEMA_DEPTH {
            return Value::Null;
        }
        let schema = self.resolve(schema, path, stack);
        if let Some(example) = schema.get("example") {
            return example.clone();
        }
        if let Some(example) = schema
            .get("examples")
            .and_then(Value::as_object)
            .and_then(|examples| examples.values().next())
        {
            return example
                .get("value")
                .cloned()
                .unwrap_or_else(|| example.clone());
        }
        if let Some(default) = schema.get("default") {
            return default.clone();
        }
        if let Some(value) = schema
            .get("enum")
            .and_then(Value::as_array)
            .and_then(|values| values.first())
        {
            return value.clone();
        }

        if let Some(all_of) = schema.get("allOf").and_then(Value::as_array) {
            let mut merged = Map::new();
            for item in all_of {
                let value = self.schema_example(item, path, stack, depth + 1);
                if let Value::Object(object) = value {
                    merged.extend(object);
                }
            }
            return Value::Object(merged);
        }
        for key in ["oneOf", "anyOf"] {
            if let Some(options) = schema.get(key).and_then(Value::as_array)
                && let Some(first) = options.first()
            {
                return self.schema_example(first, path, stack, depth + 1);
            }
        }

        let kind = schema
            .get("type")
            .and_then(Value::as_str)
            .or_else(|| {
                schema
                    .get("type")
                    .and_then(Value::as_array)
                    .and_then(|types| types.first())
                    .and_then(Value::as_str)
            })
            .unwrap_or("");
        match kind {
            "object" | "" if schema.get("properties").is_some() => {
                let mut object = Map::new();
                if let Some(properties) = schema.get("properties").and_then(Value::as_object) {
                    for (name, property) in properties.iter().take(200) {
                        object.insert(
                            name.clone(),
                            self.schema_example(property, path, stack, depth + 1),
                        );
                    }
                }
                Value::Object(object)
            }
            "array" => {
                let item = schema
                    .get("items")
                    .map(|item| self.schema_example(item, path, stack, depth + 1))
                    .unwrap_or(Value::Null);
                Value::Array(if item.is_null() {
                    Vec::new()
                } else {
                    vec![item]
                })
            }
            "integer" | "number" => json!(0),
            "boolean" => json!(false),
            "null" => Value::Null,
            "string" | "" => {
                let format = schema.get("format").and_then(Value::as_str).unwrap_or("");
                let value = match format {
                    "date-time" => "2024-01-01T00:00:00Z",
                    "date" => "2024-01-01",
                    "email" => "user@example.com",
                    "uuid" => "00000000-0000-4000-8000-000000000000",
                    "uri" | "url" => "https://example.com",
                    _ => "",
                };
                json!(value)
            }
            _ => Value::Null,
        }
    }

    fn openapi3_body(
        &mut self,
        operation: &Map<String, Value>,
        path: &str,
    ) -> (RequestBody, Vec<HeaderEntry>) {
        let Some(body) = operation.get("requestBody") else {
            return (RequestBody::None, Vec::new());
        };
        let body = self.resolve(body, path, &mut Vec::new());
        let Some(content) = body.get("content").and_then(Value::as_object) else {
            return (RequestBody::None, Vec::new());
        };
        let Some((mime, media)) = content
            .iter()
            .find(|(mime, _)| {
                let mime = mime.to_ascii_lowercase();
                mime.contains("json")
            })
            .or_else(|| {
                content
                    .iter()
                    .find(|(mime, _)| mime.to_ascii_lowercase().contains("x-www-form-urlencoded"))
            })
            .or_else(|| {
                content
                    .iter()
                    .find(|(mime, _)| mime.to_ascii_lowercase().contains("multipart/form-data"))
            })
            .or_else(|| content.iter().next())
        else {
            return (RequestBody::None, Vec::new());
        };
        let mime = mime.to_ascii_lowercase();
        let schema = media.get("schema").cloned().unwrap_or(Value::Null);
        let example = media
            .get("example")
            .cloned()
            .or_else(|| {
                media
                    .get("examples")
                    .and_then(Value::as_object)
                    .and_then(|examples| examples.values().next())
                    .and_then(|example| example.get("value").cloned())
            })
            .or_else(|| {
                if schema.is_null() {
                    None
                } else {
                    Some(self.schema_example(&schema, path, &mut Vec::new(), 0))
                }
            });
        let headers = vec![HeaderEntry {
            key: "Content-Type".to_owned(),
            value: mime.clone(),
            enabled: true,
            secret_ref: None,
        }];

        if mime.contains("json") {
            let value = example.unwrap_or_else(|| json!({}));
            return (
                RequestBody::Raw {
                    content: serde_json::to_string_pretty(&value).unwrap_or_default(),
                    language: "json".to_owned(),
                },
                headers,
            );
        }
        if mime.contains("x-www-form-urlencoded") {
            let entries = self
                .schema_entries(&schema, path, false)
                .into_iter()
                .map(|entry| HeaderEntry {
                    key: entry.key,
                    value: entry.value,
                    enabled: entry.enabled,
                    secret_ref: None,
                })
                .collect();
            return (RequestBody::Urlencoded { entries }, headers);
        }
        if mime.contains("multipart/form-data") {
            let entries = self.schema_entries(&schema, path, true);
            return (RequestBody::FormData { entries }, headers);
        }
        if let Some(example) = example {
            return (
                RequestBody::Raw {
                    content: match example {
                        Value::String(text) => text,
                        other => serde_json::to_string_pretty(&other).unwrap_or_default(),
                    },
                    language: "text".to_owned(),
                },
                headers,
            );
        }
        self.warn(
            path,
            "OPENAPI_BODY_UNSUPPORTED",
            format!("Unsupported request body content type {mime}."),
        );
        (RequestBody::None, Vec::new())
    }

    fn schema_entries(&mut self, schema: &Value, path: &str, allow_files: bool) -> Vec<FormEntry> {
        let schema = self.resolve(schema, path, &mut Vec::new());
        let Some(properties) = schema.get("properties").and_then(Value::as_object) else {
            return Vec::new();
        };
        properties
            .iter()
            .take(200)
            .map(|(name, property)| {
                let resolved = self.resolve(property, path, &mut Vec::new());
                let file =
                    allow_files && resolved.get("format").and_then(Value::as_str) == Some("binary");
                FormEntry {
                    key: name.clone(),
                    value: if file {
                        String::new()
                    } else {
                        value_as_string(&self.schema_example(&resolved, path, &mut Vec::new(), 0))
                    },
                    enabled: true,
                    kind: if file {
                        "file".to_owned()
                    } else {
                        "text".to_owned()
                    },
                }
            })
            .collect()
    }

    fn swagger2_body(
        &mut self,
        parameters: &[Value],
        operation: &Map<String, Value>,
        path: &str,
    ) -> (RequestBody, Vec<HeaderEntry>) {
        let consumes = operation
            .get("consumes")
            .and_then(Value::as_array)
            .and_then(|items| items.first())
            .and_then(Value::as_str)
            .unwrap_or("");
        let mut headers = Vec::new();
        if !consumes.is_empty() {
            headers.push(HeaderEntry {
                key: "Content-Type".to_owned(),
                value: consumes.to_owned(),
                enabled: true,
                secret_ref: None,
            });
        }
        for parameter in parameters {
            let location = parameter.get("in").and_then(Value::as_str).unwrap_or("");
            if location == "body" {
                let schema = parameter.get("schema").cloned().unwrap_or(Value::Null);
                let example = if schema.is_null() {
                    json!({})
                } else {
                    self.schema_example(&schema, path, &mut Vec::new(), 0)
                };
                return (
                    RequestBody::Raw {
                        content: serde_json::to_string_pretty(&example).unwrap_or_default(),
                        language: "json".to_owned(),
                    },
                    headers,
                );
            }
            if location == "formData" {
                let entries = parameters
                    .iter()
                    .filter(|item| item.get("in").and_then(Value::as_str) == Some("formData"))
                    .map(|item| {
                        let name = item.get("name").and_then(Value::as_str).unwrap_or("");
                        let kind = item.get("type").and_then(Value::as_str).unwrap_or("");
                        let file = kind == "file";
                        FormEntry {
                            key: name.to_owned(),
                            value: if file {
                                String::new()
                            } else {
                                self.parameter_value(item, path)
                            },
                            enabled: true,
                            kind: if file {
                                "file".to_owned()
                            } else {
                                "text".to_owned()
                            },
                        }
                    })
                    .collect::<Vec<_>>();
                if consumes
                    .to_ascii_lowercase()
                    .contains("x-www-form-urlencoded")
                {
                    return (
                        RequestBody::Urlencoded {
                            entries: entries
                                .into_iter()
                                .map(|entry| HeaderEntry {
                                    key: entry.key,
                                    value: entry.value,
                                    enabled: entry.enabled,
                                    secret_ref: None,
                                })
                                .collect(),
                        },
                        headers,
                    );
                }
                return (RequestBody::FormData { entries }, headers);
            }
        }
        (RequestBody::None, Vec::new())
    }
}

fn value_as_string(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

fn variable_name(key: &str) -> String {
    let name = key
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || character == '_' {
                character
            } else {
                '_'
            }
        })
        .collect::<String>();
    if name.is_empty() {
        "pathParam".to_owned()
    } else {
        name
    }
}

fn tag_descriptions(root: &Value) -> HashMap<String, String> {
    root.get("tags")
        .and_then(Value::as_array)
        .map(|tags| {
            tags.iter()
                .filter_map(|tag| {
                    let name = tag.get("name").and_then(Value::as_str)?;
                    let description = tag.get("description").and_then(Value::as_str).unwrap_or("");
                    Some((name.to_owned(), description.to_owned()))
                })
                .collect()
        })
        .unwrap_or_default()
}

fn document_base_url(root: &Value, version: u32) -> (String, Vec<ImportWarning>) {
    let mut warnings = Vec::new();
    if version == 3 {
        let Some(servers) = root.get("servers").and_then(Value::as_array) else {
            warnings.push(ImportWarning {
                path: String::new(),
                code: "OPENAPI_BASE_URL_MISSING".to_owned(),
                message: "No servers defined; requests need a baseUrl variable.".to_owned(),
            });
            return (String::new(), warnings);
        };
        if servers.len() > 1 {
            warnings.push(ImportWarning {
                path: String::new(),
                code: "OPENAPI_MULTIPLE_SERVERS".to_owned(),
                message: "Multiple servers found; the first one is used.".to_owned(),
            });
        }
        let Some(server) = servers.first().and_then(Value::as_object) else {
            return (String::new(), warnings);
        };
        let mut url = server
            .get("url")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned();
        if let Some(variables) = server.get("variables").and_then(Value::as_object) {
            for (key, definition) in variables {
                let default = definition
                    .get("default")
                    .map(value_as_string)
                    .unwrap_or_default();
                url = url.replace(&format!("{{{key}}}"), &default);
            }
        }
        return (url, warnings);
    }

    let host = root.get("host").and_then(Value::as_str).unwrap_or("");
    let base_path = root
        .get("basePath")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim_end_matches('/');
    if host.is_empty() {
        warnings.push(ImportWarning {
            path: String::new(),
            code: "OPENAPI_BASE_URL_MISSING".to_owned(),
            message: "No host defined; requests need a baseUrl variable.".to_owned(),
        });
        return (base_path.to_owned(), warnings);
    }
    let scheme = root
        .get("schemes")
        .and_then(Value::as_array)
        .and_then(|items| items.first())
        .and_then(Value::as_str)
        .unwrap_or("https");
    (format!("{scheme}://{host}{base_path}"), warnings)
}

fn document_auth(root: &Value, version: u32) -> (Auth, Vec<ImportWarning>) {
    let schemes = if version == 3 {
        root.get("components")
            .and_then(|value| value.get("securitySchemes"))
            .and_then(Value::as_object)
    } else {
        root.get("securityDefinitions").and_then(Value::as_object)
    };
    let Some(schemes) = schemes else {
        return (Auth::default(), Vec::new());
    };
    let selected = root
        .get("security")
        .and_then(Value::as_array)
        .and_then(|values| values.first())
        .and_then(Value::as_object)
        .and_then(|value| value.keys().next())
        .and_then(|key| schemes.get(key))
        .or_else(|| schemes.values().next());
    let Some(scheme) = selected else {
        return (Auth::default(), Vec::new());
    };
    let kind = scheme
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    let unsupported = |name: &str| {
        vec![ImportWarning {
            path: String::new(),
            code: "OPENAPI_AUTH_UNSUPPORTED".to_owned(),
            message: format!("{name} security is not supported; no collection auth was set."),
        }]
    };
    if kind == "http" {
        return match scheme.get("scheme").and_then(Value::as_str) {
            Some("basic") => (
                Auth {
                    kind: "basic".to_owned(),
                    ..Auth::default()
                },
                Vec::new(),
            ),
            Some("bearer") => (
                Auth {
                    kind: "bearer".to_owned(),
                    ..Auth::default()
                },
                Vec::new(),
            ),
            Some(other) => (Auth::default(), unsupported(other)),
            None => (Auth::default(), unsupported("HTTP")),
        };
    }
    if kind == "basic" {
        return (
            Auth {
                kind: "basic".to_owned(),
                ..Auth::default()
            },
            Vec::new(),
        );
    }
    if kind == "apikey" {
        return (
            Auth {
                kind: "apiKey".to_owned(),
                key: scheme
                    .get("name")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                location: Some(
                    scheme
                        .get("in")
                        .and_then(Value::as_str)
                        .unwrap_or("header")
                        .to_owned(),
                ),
                ..Auth::default()
            },
            Vec::new(),
        );
    }
    (Auth::default(), unsupported(&kind))
}
