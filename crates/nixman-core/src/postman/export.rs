use serde_json::{Map, Value, json};

use crate::model::{
    Auth, Collection, Environment, Folder, HeaderEntry, Item, Request, RequestBody,
    RequestProtocol, Scripts, Variable,
};

use super::{COLLECTION_SCHEMA, PostmanExportWarning};

pub fn export_collection(collection: &Collection) -> Value {
    export_collection_with_warnings(collection).0
}

pub fn export_collection_with_warnings(
    collection: &Collection,
) -> (Value, Vec<PostmanExportWarning>) {
    let mut warnings = Vec::new();
    if has_secret_refs(collection) {
        warnings.push(PostmanExportWarning {
            path: collection.name.clone(),
            code: "KEYCHAIN_SECRET_OMITTED".to_owned(),
            message: "OS-keychain secret values were omitted from this Postman export.".to_owned(),
        });
    }
    let mut collection = collection.clone();
    crate::secrets::redact_collection_secrets(&mut collection);
    let mut root = Map::new();
    root.insert(
        "info".to_owned(),
        json!({
            "_postman_id": collection.id,
            "name": collection.name,
            "description": collection.description,
            "schema": COLLECTION_SCHEMA,
        }),
    );
    root.insert(
        "item".to_owned(),
        Value::Array(export_items(
            &collection.items,
            &collection.name,
            &mut warnings,
        )),
    );
    if !collection.variables.is_empty() {
        root.insert(
            "variable".to_owned(),
            Value::Array(collection.variables.iter().map(export_variable).collect()),
        );
    }
    if let Some(event) = export_events(&collection.scripts) {
        root.insert("event".to_owned(), event);
    }
    if let Some(auth) = export_auth(Some(&collection.auth)) {
        root.insert("auth".to_owned(), auth);
    }
    merge_extras(&mut root, &collection.extras);
    (Value::Object(root), warnings)
}

pub fn export_environment(environment: &Environment) -> Value {
    export_environment_with_warnings(environment).0
}

pub fn export_environment_with_warnings(
    environment: &Environment,
) -> (Value, Vec<PostmanExportWarning>) {
    let mut warnings = Vec::new();
    if environment
        .values
        .iter()
        .any(|variable| variable.secret_ref.is_some())
    {
        warnings.push(PostmanExportWarning {
            path: environment.name.clone(),
            code: "KEYCHAIN_SECRET_OMITTED".to_owned(),
            message: "OS-keychain secret values were omitted from this Postman export.".to_owned(),
        });
    }
    let mut environment = environment.clone();
    crate::secrets::redact_environment_secrets(&mut environment);
    (
        json!({
            "id": environment.id,
            "name": environment.name,
            "values": environment.values.iter().map(export_variable).collect::<Vec<_>>(),
            "_postman_variable_scope": "environment",
        }),
        warnings,
    )
}

pub fn collection_contains_secrets(collection: &Collection) -> bool {
    has_secret_refs(collection)
        || collection.variables.iter().any(|variable| variable.secret)
        || auth_has_secret(&collection.auth)
        || items_have_secrets(&collection.items)
}

fn has_secret_refs(collection: &Collection) -> bool {
    collection
        .variables
        .iter()
        .any(|variable| variable.secret_ref.is_some())
        || auth_has_refs(&collection.auth)
        || items_have_refs(&collection.items)
}

fn items_have_refs(items: &[Item]) -> bool {
    items.iter().any(|item| match item {
        Item::Folder(folder) => {
            folder
                .variables
                .iter()
                .any(|variable| variable.secret_ref.is_some())
                || auth_has_refs(&folder.auth)
                || items_have_refs(&folder.items)
        }
        Item::Request(request) => {
            auth_has_refs(&request.auth)
                || request
                    .headers
                    .iter()
                    .any(|entry| entry.secret_ref.is_some())
                || request
                    .url
                    .query
                    .iter()
                    .any(|entry| entry.secret_ref.is_some())
                || matches!(
                    &request.body,
                    RequestBody::Urlencoded { entries }
                        if entries.iter().any(|entry| entry.secret_ref.is_some())
                )
        }
    })
}

fn auth_has_refs(auth: &Auth) -> bool {
    auth.password_ref.is_some()
        || auth.token_ref.is_some()
        || auth.value_ref.is_some()
        || auth
            .oauth2
            .as_ref()
            .is_some_and(|oauth2| oauth2.token_ref.is_some())
}

fn items_have_secrets(items: &[Item]) -> bool {
    items.iter().any(|item| match item {
        Item::Folder(folder) => {
            folder
                .variables
                .iter()
                .any(|variable| variable.secret || variable.secret_ref.is_some())
                || auth_has_secret(&folder.auth)
                || items_have_secrets(&folder.items)
        }
        Item::Request(request) => {
            auth_has_secret(&request.auth)
                || request
                    .headers
                    .iter()
                    .any(|entry| entry.secret_ref.is_some())
                || request
                    .url
                    .query
                    .iter()
                    .any(|entry| entry.secret_ref.is_some())
                || matches!(
                    &request.body,
                    RequestBody::Urlencoded { entries }
                        if entries.iter().any(|entry| entry.secret_ref.is_some())
                )
        }
    })
}

fn auth_has_secret(auth: &Auth) -> bool {
    auth.password_ref.is_some()
        || auth.token_ref.is_some()
        || auth.value_ref.is_some()
        || auth
            .oauth2
            .as_ref()
            .is_some_and(|oauth2| oauth2.token_ref.is_some())
        || auth
            .password
            .as_deref()
            .is_some_and(|value| !value.is_empty())
        || auth.token.as_deref().is_some_and(|value| !value.is_empty())
        || auth.value.as_deref().is_some_and(|value| !value.is_empty())
}

fn export_items(
    items: &[Item],
    parent_path: &str,
    warnings: &mut Vec<PostmanExportWarning>,
) -> Vec<Value> {
    items
        .iter()
        .filter_map(|item| export_item(item, parent_path, warnings))
        .collect()
}

fn export_item(
    item: &Item,
    parent_path: &str,
    warnings: &mut Vec<PostmanExportWarning>,
) -> Option<Value> {
    match item {
        Item::Folder(folder) => Some(export_folder(folder, parent_path, warnings)),
        Item::Request(request) if request.protocol == RequestProtocol::Http => {
            Some(export_request(request))
        }
        Item::Request(request) => {
            warnings.push(PostmanExportWarning {
                path: format!("{parent_path}/{}", request.name),
                code: "UNSUPPORTED_PROTOCOL".to_owned(),
                message: format!(
                    "Request '{}' uses unsupported protocol '{:?}' and was skipped.",
                    request.name, request.protocol
                ),
            });
            None
        }
    }
}

fn export_folder(
    folder: &Folder,
    parent_path: &str,
    warnings: &mut Vec<PostmanExportWarning>,
) -> Value {
    let path = format!("{parent_path}/{}", folder.name);
    let mut object = Map::new();
    object.insert("name".to_owned(), Value::String(folder.name.clone()));
    if !folder.description.is_empty() {
        object.insert(
            "description".to_owned(),
            Value::String(folder.description.clone()),
        );
    }
    object.insert(
        "item".to_owned(),
        Value::Array(export_items(&folder.items, &path, warnings)),
    );
    if !folder.variables.is_empty() {
        object.insert(
            "variable".to_owned(),
            Value::Array(folder.variables.iter().map(export_variable).collect()),
        );
    }
    if let Some(event) = export_events(&folder.scripts) {
        object.insert("event".to_owned(), event);
    }
    if let Some(auth) = export_auth(Some(&folder.auth)) {
        object.insert("auth".to_owned(), auth);
    }
    Value::Object(object)
}

fn export_request(request: &Request) -> Value {
    let mut request_object = Map::new();
    request_object.insert("method".to_owned(), Value::String(request.method.clone()));
    if !request.description.is_empty() {
        request_object.insert(
            "description".to_owned(),
            Value::String(request.description.clone()),
        );
    }
    request_object.insert(
        "header".to_owned(),
        Value::Array(request.headers.iter().map(export_header).collect()),
    );
    request_object.insert("url".to_owned(), export_url(request));
    if let Some(body) = export_body(&request.body) {
        request_object.insert("body".to_owned(), body);
    }
    if let Some(auth) = export_auth(Some(&request.auth)) {
        request_object.insert("auth".to_owned(), auth);
    }

    let mut item = Map::new();
    item.insert("name".to_owned(), Value::String(request.name.clone()));
    item.insert("request".to_owned(), Value::Object(request_object));
    if let Some(event) = export_events(&request.scripts) {
        item.insert("event".to_owned(), event);
    }
    Value::Object(item)
}

fn export_header(header: &HeaderEntry) -> Value {
    json!({
        "key": header.key,
        "value": header.value,
        "disabled": !header.enabled,
    })
}

fn export_url(request: &Request) -> Value {
    if request.url.query.is_empty() && request.url.path_variables.is_empty() {
        return Value::String(request.url.raw.clone());
    }

    let mut object = Map::new();
    object.insert("raw".to_owned(), Value::String(request.url.raw.clone()));
    if let Ok(url) = url::Url::parse(&request.url.raw) {
        object.insert(
            "protocol".to_owned(),
            Value::String(url.scheme().to_owned()),
        );
        if let Some(host) = url.host_str() {
            object.insert(
                "host".to_owned(),
                Value::Array(
                    host.split('.')
                        .map(|part| Value::String(part.to_owned()))
                        .collect(),
                ),
            );
        }
        if let Some(port) = url.port() {
            object.insert("port".to_owned(), Value::String(port.to_string()));
        }
        object.insert(
            "path".to_owned(),
            Value::Array(
                url.path()
                    .split('/')
                    .filter(|segment| !segment.is_empty())
                    .map(|segment| Value::String(segment.to_owned()))
                    .collect(),
            ),
        );
        if let Some(fragment) = url.fragment()
            && !fragment.is_empty()
        {
            object.insert("hash".to_owned(), Value::String(fragment.to_owned()));
        }
    }
    object.insert(
        "query".to_owned(),
        Value::Array(request.url.query.iter().map(export_query).collect()),
    );
    if !request.url.path_variables.is_empty() {
        object.insert(
            "variable".to_owned(),
            Value::Array(
                request
                    .url
                    .path_variables
                    .iter()
                    .map(|variable| {
                        json!({
                            "key": variable.key,
                            "value": variable.value,
                            "disabled": !variable.enabled,
                        })
                    })
                    .collect(),
            ),
        );
    }
    Value::Object(object)
}

fn export_query(entry: &HeaderEntry) -> Value {
    json!({
        "key": entry.key,
        "value": entry.value,
        "disabled": !entry.enabled,
    })
}

fn export_body(body: &RequestBody) -> Option<Value> {
    match body {
        RequestBody::None => None,
        RequestBody::Raw { content, language } => Some(json!({
            "mode": "raw",
            "raw": content,
            "options": { "raw": { "language": language } },
        })),
        RequestBody::Urlencoded { entries } => Some(json!({
            "mode": "urlencoded",
            "urlencoded": entries
                .iter()
                .map(|entry| json!({
                    "key": entry.key,
                    "value": entry.value,
                    "disabled": !entry.enabled,
                }))
                .collect::<Vec<_>>(),
        })),
        RequestBody::FormData { entries } => Some(json!({
            "mode": "formdata",
            "formdata": entries
                .iter()
                .map(|entry| {
                    let mut object = Map::new();
                    object.insert("key".to_owned(), Value::String(entry.key.clone()));
                    object.insert("type".to_owned(), Value::String(entry.kind.clone()));
                    if entry.kind.eq_ignore_ascii_case("file") {
                        object.insert("src".to_owned(), Value::String(entry.value.clone()));
                    } else {
                        object.insert("value".to_owned(), Value::String(entry.value.clone()));
                    }
                    object.insert("disabled".to_owned(), Value::Bool(!entry.enabled));
                    Value::Object(object)
                })
                .collect::<Vec<_>>(),
        })),
        RequestBody::Binary { file_path } => Some(json!({
            "mode": "file",
            "file": { "src": file_path },
        })),
        RequestBody::Graphql {
            query,
            variables,
            operation_name,
        } => {
            let mut graphql = Map::new();
            graphql.insert("query".to_owned(), Value::String(query.clone()));
            graphql.insert("variables".to_owned(), Value::String(variables.clone()));
            if !operation_name.is_empty() {
                graphql.insert(
                    "operationName".to_owned(),
                    Value::String(operation_name.clone()),
                );
            }
            Some(json!({
                "mode": "graphql",
                "graphql": Value::Object(graphql),
            }))
        }
    }
}

fn export_auth(auth: Option<&Auth>) -> Option<Value> {
    let auth = auth?;
    match auth.kind.trim().to_ascii_lowercase().as_str() {
        "" | "inherit" => None,
        "none" => Some(json!({ "type": "noauth" })),
        "basic" => Some(json!({
            "type": "basic",
            "basic": [
                auth_parameter("username", auth.username.as_deref().unwrap_or("")),
                auth_parameter("password", auth.password.as_deref().unwrap_or("")),
            ],
        })),
        "bearer" => Some(json!({
            "type": "bearer",
            "bearer": [auth_parameter("token", auth.token.as_deref().unwrap_or(""))],
        })),
        "apikey" => Some(json!({
            "type": "apikey",
            "apikey": [
                auth_parameter("key", auth.key.as_deref().unwrap_or("")),
                auth_parameter("value", auth.value.as_deref().unwrap_or("")),
                auth_parameter("in", auth.location.as_deref().unwrap_or("header")),
            ],
        })),
        _ => None,
    }
}

fn auth_parameter(key: &str, value: &str) -> Value {
    json!({ "key": key, "value": value, "type": "string" })
}

fn export_events(scripts: &Scripts) -> Option<Value> {
    let mut events = Vec::new();
    if !scripts.pre_request.is_empty() {
        events.push(export_event("prerequest", &scripts.pre_request));
    }
    if !scripts.tests.is_empty() {
        events.push(export_event("test", &scripts.tests));
    }
    if events.is_empty() {
        None
    } else {
        Some(Value::Array(events))
    }
}

fn export_event(listen: &str, source: &str) -> Value {
    json!({
        "listen": listen,
        "script": {
            "type": "text/javascript",
            "exec": source.split('\n').collect::<Vec<_>>(),
        },
    })
}

fn export_variable(variable: &Variable) -> Value {
    json!({
        "key": variable.key,
        "value": variable.value,
        "type": if variable.secret { "secret" } else { "default" },
        "enabled": variable.enabled,
        "disabled": !variable.enabled,
    })
}

fn merge_extras(object: &mut Map<String, Value>, extras: &Map<String, Value>) {
    for (key, value) in extras {
        if !object.contains_key(key) {
            object.insert(key.clone(), value.clone());
        }
    }
}
