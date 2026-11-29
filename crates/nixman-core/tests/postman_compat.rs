use std::time::Instant;

use nixman_core::{
    model::{Auth, Collection, Item, Request, RequestBody, RequestProtocol, Variable},
    postman::{
        ImportPayload, collection_contains_secrets, export_collection,
        export_collection_with_warnings, export_environment, import_postman,
    },
};

fn import_collection(json: &str) -> nixman_core::postman::ImportedCollection {
    match import_postman(json).expect("import") {
        ImportPayload::Collection(imported) => *imported,
        ImportPayload::Environment(_) => panic!("expected collection"),
    }
}

fn import_environment(json: &str) -> nixman_core::postman::ImportedEnvironment {
    match import_postman(json).expect("import") {
        ImportPayload::Environment(imported) => *imported,
        ImportPayload::Collection(_) => panic!("expected environment"),
    }
}

fn find_request<'a>(
    collection: &'a Collection,
    name: &str,
) -> Option<&'a nixman_core::model::Request> {
    fn walk<'a>(items: &'a [Item], name: &str) -> Option<&'a nixman_core::model::Request> {
        for item in items {
            match item {
                Item::Request(request) if request.name == name => return Some(request),
                Item::Folder(folder) => {
                    if let Some(found) = walk(&folder.items, name) {
                        return Some(found);
                    }
                }
                Item::Request(_) => {}
            }
        }
        None
    }
    walk(&collection.items, name)
}

fn warning_codes(report: &nixman_core::postman::ImportReport) -> Vec<&str> {
    report
        .warnings
        .iter()
        .map(|warning| warning.code.as_str())
        .collect()
}

#[test]
fn export_skips_non_http_requests_and_reports_paths_in_order() {
    let mut collection = Collection::new("Mixed protocols");
    collection.items.push(Item::Request(Request::new(
        "HTTP first",
        "GET",
        "https://example.test/first",
    )));
    let mut nested = nixman_core::model::Folder::new("Nested");
    let mut websocket = Request::new("Live socket", "GET", "wss://example.test/live");
    websocket.protocol = RequestProtocol::Websocket;
    nested.items.push(Item::Request(websocket));
    nested.items.push(Item::Request(Request::new(
        "HTTP nested",
        "POST",
        "https://example.test/nested",
    )));
    let mut grpc = Request::new("RPC", "POST", "grpc://example.test/service");
    grpc.protocol = RequestProtocol::Grpc;
    collection.items.push(Item::Folder(nested));
    collection.items.push(Item::Request(grpc));
    collection.items.push(Item::Request(Request::new(
        "HTTP last",
        "GET",
        "https://example.test/last",
    )));

    let (exported, warnings) = export_collection_with_warnings(&collection);
    let items = exported["item"].as_array().expect("items");
    assert_eq!(items.len(), 3);
    assert_eq!(items[0]["name"], "HTTP first");
    assert_eq!(items[1]["name"], "Nested");
    assert_eq!(items[1]["item"][0]["name"], "HTTP nested");
    assert_eq!(items[2]["name"], "HTTP last");
    assert_eq!(warnings.len(), 2);
    assert_eq!(warnings[0].code, "UNSUPPORTED_PROTOCOL");
    assert_eq!(warnings[0].path, "Mixed protocols/Nested/Live socket");
    assert_eq!(warnings[1].path, "Mixed protocols/RPC");
    assert_eq!(
        export_collection(&collection)["item"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
}

#[test]
fn imports_nested_items_query_headers_scripts_and_extras() {
    let imported = import_collection(include_str!("fixtures/postman/echo-full.json"));
    let collection = &imported.collection;

    assert_eq!(collection.name, "Echo Full");
    assert_eq!(collection.id, "019ac000-0000-7000-8000-000000000001");
    assert_eq!(imported.report.counts.folders, 2);
    assert_eq!(imported.report.counts.requests, 1);
    assert_eq!(imported.report.counts.scripts, 1);
    assert_eq!(imported.report.counts.variables, 1);
    assert_eq!(
        collection
            .extras
            .get("x-vendor")
            .and_then(|value| value.as_str()),
        Some("keep-me")
    );

    let request = find_request(collection, "Get users").expect("request");
    assert_eq!(request.method, "GET");
    assert!(!request.headers[1].enabled);
    assert_eq!(request.headers[1].key, "X-Off");
    assert!(!request.url.query[1].enabled);
    assert!(request.scripts.tests.contains("pm.test"));

    let exported = export_collection(collection);
    assert_eq!(
        exported.get("x-vendor").and_then(|value| value.as_str()),
        Some("keep-me")
    );
    assert!(
        exported
            .get("item")
            .and_then(|value| value.as_array())
            .is_some()
    );
}

#[test]
fn maps_auth_kinds_and_warns_on_oauth() {
    let imported = import_collection(include_str!("fixtures/postman/auth-kinds.json"));
    let collection = &imported.collection;
    let bearer = find_request(collection, "Bearer").expect("bearer");
    assert_eq!(bearer.auth.kind, "bearer");
    assert_eq!(bearer.auth.token.as_deref(), Some("{{token}}"));

    let basic = find_request(collection, "Basic").expect("basic");
    assert_eq!(basic.auth.kind, "basic");
    assert_eq!(basic.auth.username.as_deref(), Some("alice"));

    let api = find_request(collection, "Api key").expect("api key");
    assert_eq!(api.auth.kind, "apiKey");
    assert_eq!(api.auth.location.as_deref(), Some("query"));

    let oauth = find_request(collection, "OAuth").expect("oauth");
    assert_eq!(oauth.auth.kind, "none");
    let public = find_request(collection, "Public").expect("public");
    assert_eq!(public.auth.kind, "none");
    let inherited = find_request(collection, "Inherited").expect("inherited");
    assert_eq!(inherited.auth, Auth::default());

    assert!(warning_codes(&imported.report).contains(&"UNSUPPORTED_AUTH"));
    assert!(collection_contains_secrets(collection));
}

#[test]
fn maps_bodies_and_roundtrips_graphql() {
    let imported = import_collection(include_str!("fixtures/postman/bodies.json"));
    let collection = &imported.collection;

    let raw = find_request(collection, "Raw JSON").expect("raw");
    assert!(matches!(
        &raw.body,
        RequestBody::Raw { language, .. } if language == "json"
    ));
    let xml = find_request(collection, "Raw XML").expect("xml");
    assert!(matches!(
        &xml.body,
        RequestBody::Raw { language, .. } if language == "xml"
    ));
    let encoded = find_request(collection, "Urlencoded").expect("encoded");
    assert!(matches!(
        &encoded.body,
        RequestBody::Urlencoded { entries } if !entries[1].enabled
    ));
    let multipart = find_request(collection, "Multipart").expect("multipart");
    assert!(matches!(
        &multipart.body,
        RequestBody::FormData { entries }
            if entries[1].kind == "file" && entries[1].value.ends_with("payload.bin")
    ));
    let binary = find_request(collection, "Binary").expect("binary");
    assert!(matches!(
        &binary.body,
        RequestBody::Binary { file_path } if file_path.ends_with("payload.bin")
    ));
    let graphql = find_request(collection, "GraphQL").expect("graphql");
    let RequestBody::Graphql {
        query,
        variables,
        operation_name,
    } = &graphql.body
    else {
        panic!("expected graphql body");
    };
    assert!(query.contains("query User"));
    assert!(variables.contains("\"id\":42"));
    assert_eq!(operation_name, "User");
    assert!(warning_codes(&imported.report).contains(&"BODY_DISABLED"));

    let roundtrip =
        import_collection(&serde_json::to_string(&export_collection(collection)).unwrap());
    assert_eq!(
        find_request(&roundtrip.collection, "GraphQL")
            .expect("graphql")
            .body,
        graphql.body
    );
}

#[test]
fn scans_scripts_and_warns_for_examples_and_external_src() {
    let imported = import_collection(include_str!("fixtures/postman/scripts.json"));
    let codes = warning_codes(&imported.report);
    assert!(codes.contains(&"SCRIPT_API_UNSUPPORTED"));
    assert!(codes.contains(&"EXTERNAL_SCRIPT_SRC"));
    assert!(codes.contains(&"EXAMPLES_DROPPED"));
    assert!(codes.contains(&"SCRIPTS_PRESENT"));

    let collection = &imported.collection;
    assert!(
        collection
            .scripts
            .pre_request
            .contains("collectionVariables")
    );
    let folder = match &collection.items[0] {
        Item::Folder(folder) => folder,
        Item::Request(_) => panic!("expected folder"),
    };
    assert!(folder.scripts.tests.contains("folder"));
    let request = find_request(collection, "Request scripts").expect("request");
    assert!(request.scripts.pre_request.contains("require"));
    assert!(request.scripts.tests.contains("pm.test"));
    assert_eq!(imported.report.counts.scripts, 4);
}

#[test]
fn environment_roundtrip_preserves_secret_and_enabled() {
    let imported = import_environment(include_str!("fixtures/postman/env-staging.json"));
    let environment = &imported.environment;
    assert_eq!(environment.name, "Staging");
    assert_eq!(environment.values.len(), 3);
    assert!(environment.values[1].secret);
    assert!(!environment.values[2].enabled);
    assert!(imported.report.contains_secrets);

    let roundtrip =
        import_environment(&serde_json::to_string(&export_environment(environment)).unwrap());
    assert_eq!(roundtrip.environment.id, environment.id);
    assert_eq!(roundtrip.environment.values, environment.values);
}

#[test]
fn supported_corpus_roundtrips_canonically() {
    let fixtures = [
        include_str!("fixtures/postman/echo-full.json"),
        include_str!("fixtures/postman/auth-kinds.json"),
        include_str!("fixtures/postman/bodies.json"),
        include_str!("fixtures/postman/scripts.json"),
        include_str!("fixtures/postman/variables.json"),
        include_str!("fixtures/postman/unicode.json"),
        include_str!("fixtures/postman/empty.json"),
    ];
    for fixture in fixtures {
        let first = import_collection(fixture).collection;
        let exported = export_collection(&first);
        let second = import_collection(&serde_json::to_string(&exported).unwrap()).collection;
        assert_eq!(canonical_collection(&first), canonical_collection(&second));
    }
}

#[test]
fn rejects_v1_invalid_and_oversized_collections() {
    let error = import_postman(include_str!("fixtures/postman/v1-legacy.json"))
        .err()
        .expect("v1 should fail");
    assert!(error.to_string().contains("v1"));

    let error = import_postman("not json").err().expect("invalid json");
    assert!(error.to_string().contains("invalid Postman JSON"));

    let error = import_postman(include_str!("fixtures/postman/invalid-schema.json"))
        .err()
        .expect("missing info");
    assert!(error.to_string().contains("missing info"));

    let items = (0..5_001)
        .map(|index| {
            serde_json::json!({
                "name": format!("Request {index}"),
                "request": { "method": "GET", "url": "https://example.test" }
            })
        })
        .collect::<Vec<_>>();
    let oversized = serde_json::json!({
        "info": {
            "_postman_id": "019ac000-0000-7000-8000-000000000009",
            "name": "Too large",
            "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"
        },
        "item": items
    });
    let error = import_postman(&oversized.to_string()).err().expect("limit");
    assert!(error.to_string().contains("5,000"));
}

#[test]
fn imports_500_requests_under_two_seconds() {
    let items = (0..500)
        .map(|index| {
            serde_json::json!({
                "name": format!("Request {index}"),
                "request": {
                    "method": "GET",
                    "url": {
                        "raw": "https://example.test/items?limit=10",
                        "query": [{ "key": "limit", "value": "10" }]
                    }
                }
            })
        })
        .collect::<Vec<_>>();
    let json = serde_json::json!({
        "info": {
            "_postman_id": "019ac000-0000-7000-8000-000000000020",
            "name": "Large",
            "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"
        },
        "item": items
    })
    .to_string();

    let started = Instant::now();
    let imported = import_collection(&json);
    let elapsed = started.elapsed();
    assert_eq!(imported.report.counts.requests, 500);
    assert!(elapsed.as_secs_f64() < 2.0, "500 requests took {elapsed:?}");
}

#[test]
fn variable_fixture_maps_secret_and_disabled() {
    let imported = import_collection(include_str!("fixtures/postman/variables.json"));
    let variables = &imported.collection.variables;
    assert_eq!(
        variables[1],
        Variable {
            key: "token".to_owned(),
            value: "secret-value".to_owned(),
            enabled: true,
            secret: true,
            secret_ref: None,
        }
    );
    assert!(!variables[2].enabled);
}

fn canonical_collection(collection: &Collection) -> serde_json::Value {
    fn walk(value: &mut serde_json::Value) {
        if let Some(items) = value
            .get_mut("items")
            .and_then(|value| value.as_array_mut())
        {
            for item in items {
                if let Some(object) = item.as_object_mut() {
                    object.insert(
                        "id".to_owned(),
                        serde_json::Value::String("item".to_owned()),
                    );
                }
                walk(item);
            }
        }
    }
    let mut value = serde_json::to_value(collection).expect("serialize");
    walk(&mut value);
    value
}

#[test]
fn environment_corpus_is_detected() {
    let imported = import_environment(include_str!("fixtures/postman/env-staging.json"));
    assert_eq!(imported.environment.name, "Staging");
}
