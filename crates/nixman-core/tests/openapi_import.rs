use nixman_core::{
    model::{Item, Request, RequestBody},
    openapi::try_import,
    postman::ImportPayload,
};

fn import_collection(text: &str) -> nixman_core::postman::ImportedCollection {
    let payload = try_import(text)
        .expect("document should be detected")
        .expect("document should import");
    match payload {
        ImportPayload::Collection(collection) => *collection,
        ImportPayload::Environment(_) => panic!("expected collection"),
    }
}

fn find_request<'a>(items: &'a [Item], name: &str) -> Option<&'a Request> {
    for item in items {
        match item {
            Item::Request(request) if request.name == name => return Some(request),
            Item::Folder(folder) => {
                if let Some(found) = find_request(&folder.items, name) {
                    return Some(found);
                }
            }
            _ => {}
        }
    }
    None
}

#[test]
fn imports_openapi3_operations_parameters_and_json_body() {
    let imported = import_collection(include_str!("fixtures/openapi/petstore.json"));
    let collection = &imported.collection;
    assert_eq!(collection.name, "Pet Store");
    assert_eq!(
        collection
            .variables
            .iter()
            .find(|variable| variable.key == "baseUrl")
            .map(|variable| variable.value.as_str()),
        Some("https://api.pets.test/v1")
    );
    assert_eq!(collection.auth.kind, "bearer");
    assert_eq!(imported.report.counts.requests, 3);
    assert_eq!(imported.report.counts.folders, 1);

    let folder = match &collection.items[0] {
        Item::Folder(folder) => folder,
        Item::Request(_) => panic!("expected pets folder first"),
    };
    assert_eq!(folder.name, "pets");
    assert_eq!(folder.description, "Pet operations");

    let list = find_request(&collection.items, "List pets").expect("list");
    assert_eq!(list.method, "GET");
    assert_eq!(list.url.raw, "{{baseUrl}}/pets");
    assert_eq!(list.url.query[0].key, "limit");
    assert_eq!(list.url.query[0].value, "10");

    let create = find_request(&collection.items, "Create pet").expect("create");
    assert_eq!(create.method, "POST");
    let RequestBody::Raw { content, language } = &create.body else {
        panic!("expected raw JSON body");
    };
    assert_eq!(language, "json");
    let body: serde_json::Value = serde_json::from_str(content).expect("json");
    assert_eq!(body["name"], "Nixman");
    assert_eq!(body["tags"][0], "cat");

    let get = find_request(&collection.items, "getPet").expect("get pet");
    assert_eq!(get.url.raw, "{{baseUrl}}/pets/{{petId}}");
    assert!(
        collection
            .variables
            .iter()
            .any(|variable| variable.key == "petId" && variable.value == "42")
    );
    assert_eq!(get.headers[0].key, "X-Trace");
    assert_eq!(get.headers[0].value, "trace");
}

#[test]
fn imports_swagger2_yaml_body_and_form_data() {
    let imported = import_collection(include_str!("fixtures/openapi/swagger.yaml"));
    let collection = &imported.collection;
    assert_eq!(collection.name, "Legacy Users");
    assert_eq!(collection.auth.kind, "apiKey");
    assert_eq!(collection.auth.key.as_deref(), Some("X-API-Key"));
    assert_eq!(
        collection
            .variables
            .iter()
            .find(|variable| variable.key == "baseUrl")
            .map(|variable| variable.value.as_str()),
        Some("https://api.legacy.test/v2")
    );

    let list = find_request(&collection.items, "List users").expect("list");
    assert_eq!(list.url.raw, "{{baseUrl}}/users");
    assert_eq!(list.url.query[0].value, "");
    assert!(list.url.query[0].enabled);

    let upload = find_request(&collection.items, "Upload avatar").expect("upload");
    let RequestBody::FormData { entries } = &upload.body else {
        panic!("expected form data");
    };
    assert_eq!(entries[0].key, "file");
    assert_eq!(entries[0].kind, "file");
    assert_eq!(entries[1].key, "note");
    assert_eq!(entries[1].value, "hello");
}

#[test]
fn warns_for_oauth_and_invalid_specs() {
    let imported = import_collection(include_str!("fixtures/openapi/oauth.yaml"));
    assert_eq!(imported.collection.auth.kind, "inherit");
    assert!(
        imported
            .report
            .warnings
            .iter()
            .any(|warning| warning.code == "OPENAPI_AUTH_UNSUPPORTED")
    );

    let invalid =
        try_import(r#"{"openapi":"3.0.0","info":{"title":"x","version":"1"},"paths":{}}"#)
            .expect("detected");
    let invalid = match invalid {
        Ok(_) => panic!("expected import error"),
        Err(error) => error,
    };
    assert!(invalid.to_string().contains("No HTTP operations"));
}

#[test]
fn ignores_postman_documents() {
    let fixture = include_str!("fixtures/postman/echo-full.json");
    assert!(try_import(fixture).is_none());
}
