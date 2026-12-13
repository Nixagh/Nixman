use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};

use httpmock::prelude::*;
use nixman_core::{
    error::CoreError,
    http::{EventSink, HttpEngine, HttpEvent, send_request},
    model::{Auth, BodyKind, FormEntry, HeaderEntry, RequestBody, RequestSpec},
};
use tokio_util::sync::CancellationToken;

fn engine(max_response_bytes: u64) -> HttpEngine {
    HttpEngine::new(max_response_bytes, 256 * 1024).expect("engine should build")
}

fn request(url: &str) -> RequestSpec {
    RequestSpec {
        method: "GET".to_owned(),
        url: url.to_owned(),
        query: Vec::new(),
        headers: Vec::new(),
        body: RequestBody::None,
        auth: Auth::default(),
        network: nixman_core::model::NetworkOptions::default(),
        timeout_ms: 5_000,
    }
}

fn sink() -> EventSink {
    Arc::new(|_| {})
}

fn temp_path(name: &str) -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().expect("temp dir");
    let path = dir.path().join(name);
    (dir, path)
}

#[tokio::test]
async fn get_json_response_and_spill_file() {
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(GET)
            .path("/hello")
            .header("accept", "application/json");
        then.status(200)
            .header("content-type", "application/json; charset=utf-8")
            .body(r#"{"ok":true}"#);
    });

    let engine = engine(1024 * 1024);
    let mut spec = request(&server.url("/hello"));
    spec.headers.push(HeaderEntry {
        key: "Accept".to_owned(),
        value: "application/json".to_owned(),
        enabled: true,
        secret_ref: None,
    });
    let (_dir, path) = temp_path("body.bin");

    let envelope = send_request(
        &engine,
        "req-get-ok",
        &spec,
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect("request should succeed");

    mock.assert();
    assert_eq!(envelope.status, 200);
    assert_eq!(envelope.status_text, "OK");
    assert_eq!(envelope.body.kind, BodyKind::Text);
    assert_eq!(
        envelope.body.preview_text.as_deref(),
        Some(r#"{"ok":true}"#)
    );
    assert_eq!(std::fs::read(&path).expect("spill file"), br#"{"ok":true}"#);
}

#[tokio::test]
async fn post_raw_json_sets_content_type() {
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(POST)
            .path("/echo")
            .query_param("tenant", "acme")
            .header("content-type", "application/json")
            .body(r#"{"a":1}"#);
        then.status(201).body("created");
    });

    let engine = engine(1024 * 1024);
    let mut spec = request(&server.url("/echo"));
    spec.method = "POST".to_owned();
    spec.query.push(HeaderEntry {
        key: "tenant".to_owned(),
        value: "acme".to_owned(),
        enabled: true,
        secret_ref: None,
    });
    spec.body = RequestBody::Raw {
        content: r#"{"a":1}"#.to_owned(),
        language: "json".to_owned(),
    };
    let (_dir, path) = temp_path("post.bin");

    let envelope = send_request(
        &engine,
        "req-post-json",
        &spec,
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect("request should succeed");

    mock.assert();
    assert_eq!(envelope.status, 201);
    assert_eq!(envelope.http_version, "HTTP/1.1");
}

#[tokio::test]
async fn applies_bearer_auth() {
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(GET)
            .path("/auth")
            .header("authorization", "Bearer abc123");
        then.status(200);
    });

    let mut spec = request(&server.url("/auth"));
    spec.auth = Auth {
        kind: "bearer".to_owned(),
        token: Some("abc123".to_owned()),
        ..Auth::default()
    };
    let (_dir, path) = temp_path("bearer.bin");
    send_request(
        &engine(1024 * 1024),
        "req-auth-bearer",
        &spec,
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect("bearer request");

    mock.assert();
}

#[tokio::test]
async fn applies_basic_auth() {
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(GET)
            .path("/auth")
            .header("authorization", "Basic dXNlcjpwYXNz");
        then.status(200);
    });

    let mut spec = request(&server.url("/auth"));
    spec.auth = Auth {
        kind: "basic".to_owned(),
        username: Some("user".to_owned()),
        password: Some("pass".to_owned()),
        ..Auth::default()
    };
    let (_dir, path) = temp_path("basic.bin");
    send_request(
        &engine(1024 * 1024),
        "req-auth-basic",
        &spec,
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect("basic request");

    mock.assert();
}

#[tokio::test]
async fn applies_api_key_header_and_query() {
    let server = MockServer::start();
    let header_mock = server.mock(|when, then| {
        when.method(GET)
            .path("/header")
            .header("x-api-key", "secret");
        then.status(200);
    });
    let query_mock = server.mock(|when, then| {
        when.method(GET)
            .path("/query")
            .query_param("api_key", "secret");
        then.status(200);
    });

    let mut header_spec = request(&server.url("/header"));
    header_spec.auth = Auth {
        kind: "apiKey".to_owned(),
        key: Some("X-Api-Key".to_owned()),
        value: Some("secret".to_owned()),
        location: Some("header".to_owned()),
        ..Auth::default()
    };
    let (_dir, header_path) = temp_path("api-key-header.bin");
    send_request(
        &engine(1024 * 1024),
        "req-auth-api-key-header",
        &header_spec,
        CancellationToken::new(),
        &header_path,
        sink(),
    )
    .await
    .expect("api key header request");

    let mut query_spec = request(&server.url("/query"));
    query_spec.auth = Auth {
        kind: "apiKey".to_owned(),
        key: Some("api_key".to_owned()),
        value: Some("secret".to_owned()),
        location: Some("query".to_owned()),
        ..Auth::default()
    };
    let (_dir, query_path) = temp_path("api-key-query.bin");
    send_request(
        &engine(1024 * 1024),
        "req-auth-api-key-query",
        &query_spec,
        CancellationToken::new(),
        &query_path,
        sink(),
    )
    .await
    .expect("api key query request");

    header_mock.assert();
    query_mock.assert();
}

#[tokio::test]
async fn manual_authorization_header_overrides_auth() {
    let server = MockServer::start();
    let auth_mock = server.mock(|when, then| {
        when.method(GET)
            .path("/override")
            .header("authorization", "Bearer auth-token");
        then.status(201);
    });
    let manual_mock = server.mock(|when, then| {
        when.method(GET)
            .path("/override")
            .header("authorization", "Manual xyz");
        then.status(202);
    });

    let mut spec = request(&server.url("/override"));
    spec.auth = Auth {
        kind: "bearer".to_owned(),
        token: Some("auth-token".to_owned()),
        ..Auth::default()
    };
    spec.headers.push(HeaderEntry {
        key: "Authorization".to_owned(),
        value: "Manual xyz".to_owned(),
        enabled: true,
        secret_ref: None,
    });
    let (_dir, path) = temp_path("override.bin");
    let envelope = send_request(
        &engine(1024 * 1024),
        "req-auth-override",
        &spec,
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect("override request");

    manual_mock.assert();
    auth_mock.assert_calls(0);
    assert_eq!(envelope.status, 202);
}

#[tokio::test]
async fn rejects_unsupported_auth_type() {
    let server = MockServer::start();
    let mut spec = request(&server.url("/auth"));
    spec.auth = Auth {
        kind: "oauth2".to_owned(),
        ..Auth::default()
    };
    let (_dir, path) = temp_path("unsupported-auth.bin");

    let error = send_request(
        &engine(1024 * 1024),
        "req-auth-unsupported",
        &spec,
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect_err("unsupported auth should fail");
    assert!(error.to_string().contains("unsupported auth type"));
}

#[tokio::test]
async fn sends_urlencoded_body() {
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(POST)
            .path("/form")
            .header("content-type", "application/x-www-form-urlencoded")
            .body("a=1&b=hello+world");
        then.status(200);
    });

    let mut spec = request(&server.url("/form"));
    spec.method = "POST".to_owned();
    spec.body = RequestBody::Urlencoded {
        entries: vec![
            HeaderEntry {
                key: "a".to_owned(),
                value: "1".to_owned(),
                enabled: true,
                secret_ref: None,
            },
            HeaderEntry {
                key: "b".to_owned(),
                value: "hello world".to_owned(),
                enabled: true,
                secret_ref: None,
            },
        ],
    };
    let (_dir, path) = temp_path("urlencoded.bin");
    send_request(
        &engine(1024 * 1024),
        "req-urlencoded",
        &spec,
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect("urlencoded request");

    mock.assert();
}

#[tokio::test]
async fn sends_multipart_form_data_with_file() {
    let dir = tempfile::tempdir().expect("temp dir");
    let file_path = dir.path().join("payload.txt");
    std::fs::write(&file_path, "file-content").expect("write test file");

    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(POST)
            .path("/multipart")
            .header_matches("content-type", "multipart/form-data.*")
            .body_includes("nixman")
            .body_includes("payload.txt")
            .body_includes("file-content");
        then.status(200);
    });

    let mut spec = request(&server.url("/multipart"));
    spec.method = "POST".to_owned();
    spec.body = RequestBody::FormData {
        entries: vec![
            FormEntry {
                key: "name".to_owned(),
                value: "nixman".to_owned(),
                enabled: true,
                kind: "text".to_owned(),
            },
            FormEntry {
                key: "upload".to_owned(),
                value: file_path.to_string_lossy().to_string(),
                enabled: true,
                kind: "file".to_owned(),
            },
        ],
    };
    let (_dir, path) = temp_path("multipart.bin");
    send_request(
        &engine(1024 * 1024),
        "req-multipart",
        &spec,
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect("multipart request");

    mock.assert();
}

#[tokio::test]
async fn sends_binary_file_body() {
    let dir = tempfile::tempdir().expect("temp dir");
    let file_path = dir.path().join("payload.bin");
    let bytes = b"NIXMAN-BINARY-ROUNDTRIP";
    std::fs::write(&file_path, bytes).expect("write test file");

    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(POST)
            .path("/binary")
            .header("content-type", "application/octet-stream")
            .body_includes("NIXMAN-BINARY-ROUNDTRIP");
        then.status(200);
    });

    let mut spec = request(&server.url("/binary"));
    spec.method = "POST".to_owned();
    spec.body = RequestBody::Binary {
        file_path: file_path.to_string_lossy().to_string(),
    };
    let (_dir, path) = temp_path("binary.bin");
    send_request(
        &engine(1024 * 1024),
        "req-binary",
        &spec,
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect("binary request");

    mock.assert();
}

#[tokio::test]
async fn sends_graphql_json_body() {
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(POST)
            .path("/graphql")
            .header("content-type", "application/json")
            .body_includes(r#""operationName":"User""#)
            .body_includes(r#""variables":{"id":42}"#)
            .body_includes(r#""query":"query User($id: ID!) { user(id: $id) { id } }""#);
        then.status(200);
    });

    let mut spec = request(&server.url("/graphql"));
    spec.method = "POST".to_owned();
    spec.body = RequestBody::Graphql {
        query: "query User($id: ID!) { user(id: $id) { id } }".to_owned(),
        variables: r#"{"id":42}"#.to_owned(),
        operation_name: "User".to_owned(),
    };
    let (_dir, path) = temp_path("graphql.bin");
    send_request(
        &engine(1024 * 1024),
        "req-graphql",
        &spec,
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect("graphql request");

    mock.assert();
}

#[tokio::test]
async fn rejects_invalid_graphql_variables_and_missing_files() {
    let server = MockServer::start();
    let mut graphql = request(&server.url("/graphql"));
    graphql.method = "POST".to_owned();
    graphql.body = RequestBody::Graphql {
        query: "{ ping }".to_owned(),
        variables: "{not-json".to_owned(),
        operation_name: String::new(),
    };
    let (_dir, graphql_path) = temp_path("graphql-invalid.bin");
    let error = send_request(
        &engine(1024 * 1024),
        "req-graphql-invalid",
        &graphql,
        CancellationToken::new(),
        &graphql_path,
        sink(),
    )
    .await
    .expect_err("invalid variables should fail");
    assert!(error.to_string().contains("valid JSON"));

    let mut binary = request(&server.url("/binary"));
    binary.method = "POST".to_owned();
    binary.body = RequestBody::Binary {
        file_path: "C:/definitely/missing/nixman.bin".to_owned(),
    };
    let (_dir, binary_path) = temp_path("missing.bin");
    let error = send_request(
        &engine(1024 * 1024),
        "req-binary-missing",
        &binary,
        CancellationToken::new(),
        &binary_path,
        sink(),
    )
    .await
    .expect_err("missing file should fail");
    assert!(error.to_string().contains("not accessible"));
}

#[tokio::test]
async fn respects_follow_redirects_setting() {
    let server = MockServer::start();
    let final_mock = server.mock(|when, then| {
        when.method(GET).path("/final");
        then.status(200);
    });
    server.mock(|when, then| {
        when.method(GET).path("/start");
        then.status(302).header("location", "/final");
    });

    let mut spec = request(&server.url("/start"));
    spec.network.follow_redirects = false;
    let (_dir, path) = temp_path("no-redirect.bin");
    let envelope = send_request(
        &engine(1024 * 1024),
        "req-no-redirect",
        &spec,
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect("request should return the redirect");

    assert_eq!(envelope.status, 302);
    final_mock.assert_calls(0);
}

#[tokio::test]
async fn rejects_invalid_manual_proxy() {
    let server = MockServer::start();
    let mut spec = request(&server.url("/proxy"));
    spec.network.proxy_mode = "manual".to_owned();
    spec.network.proxy_url = "not a proxy url".to_owned();
    let (_dir, path) = temp_path("proxy-invalid.bin");

    let error = send_request(
        &engine(1024 * 1024),
        "req-proxy-invalid",
        &spec,
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect_err("invalid proxy should fail");
    assert!(error.to_string().contains("invalid proxy URL"));
}

#[tokio::test]
async fn cookie_jar_roundtrip_and_response_cookies() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/login");
        then.status(200)
            .header("set-cookie", "session=abc; Path=/; HttpOnly; SameSite=Lax");
    });
    let me_mock = server.mock(|when, then| {
        when.method(GET).path("/me").header("cookie", "session=abc");
        then.status(200).body("ok");
    });

    let engine = engine(1024 * 1024);
    let (_dir, login_path) = temp_path("cookie-login.bin");
    let login = send_request(
        &engine,
        "req-cookie-login",
        &request(&server.url("/login")),
        CancellationToken::new(),
        &login_path,
        sink(),
    )
    .await
    .expect("login");
    assert_eq!(login.cookies.len(), 1);
    assert_eq!(login.cookies[0].name, "session");
    assert_eq!(login.cookies[0].value, "abc");
    assert!(login.cookies[0].http_only);
    assert_eq!(login.cookies[0].same_site.as_deref(), Some("Lax"));

    let cookies = engine.list_cookies();
    assert_eq!(cookies.len(), 1);
    assert_eq!(cookies[0].name, "session");

    let (_dir, me_path) = temp_path("cookie-me.bin");
    send_request(
        &engine,
        "req-cookie-me",
        &request(&server.url("/me")),
        CancellationToken::new(),
        &me_path,
        sink(),
    )
    .await
    .expect("me");
    me_mock.assert_calls(1);
}

#[tokio::test]
async fn manual_cookie_header_skips_jar_cookies() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/login");
        then.status(200)
            .header("set-cookie", "session=from-jar; Path=/");
    });
    let manual_mock = server.mock(|when, then| {
        when.method(GET)
            .path("/manual")
            .header("cookie", "manual=1");
        then.status(200);
    });

    let engine = engine(1024 * 1024);
    let (_dir, login_path) = temp_path("manual-login.bin");
    send_request(
        &engine,
        "req-manual-login",
        &request(&server.url("/login")),
        CancellationToken::new(),
        &login_path,
        sink(),
    )
    .await
    .expect("login");

    let mut spec = request(&server.url("/manual"));
    spec.headers.push(HeaderEntry {
        key: "Cookie".to_owned(),
        value: "manual=1".to_owned(),
        enabled: true,
        secret_ref: None,
    });
    let (_dir, manual_path) = temp_path("manual.bin");
    send_request(
        &engine,
        "req-manual-cookie",
        &spec,
        CancellationToken::new(),
        &manual_path,
        sink(),
    )
    .await
    .expect("manual cookie request");

    manual_mock.assert_calls(1);
}

#[tokio::test]
async fn cookie_file_persists_across_engines() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/login");
        then.status(200)
            .header("set-cookie", "persisted=yes; Path=/; Max-Age=3600");
    });
    let me_mock = server.mock(|when, then| {
        when.method(GET)
            .path("/me")
            .header("cookie", "persisted=yes");
        then.status(200);
    });

    let dir = tempfile::tempdir().expect("temp dir");
    let cookie_path = dir.path().join("cookies").join("default.json");
    let engine_one =
        HttpEngine::with_cookie_file(1024 * 1024, 256 * 1024, Some(cookie_path.clone()))
            .expect("engine");
    let (_dir, login_path) = temp_path("persist-login.bin");
    send_request(
        &engine_one,
        "req-persist-login",
        &request(&server.url("/login")),
        CancellationToken::new(),
        &login_path,
        sink(),
    )
    .await
    .expect("login");

    assert!(cookie_path.exists());
    let content = std::fs::read_to_string(&cookie_path).expect("cookie file");
    assert!(content.contains("schemaVersion"));
    assert!(content.contains("persisted"));

    let engine_two =
        HttpEngine::with_cookie_file(1024 * 1024, 256 * 1024, Some(cookie_path)).expect("engine");
    let (_dir, me_path) = temp_path("persist-me.bin");
    send_request(
        &engine_two,
        "req-persist-me",
        &request(&server.url("/me")),
        CancellationToken::new(),
        &me_path,
        sink(),
    )
    .await
    .expect("me");
    me_mock.assert_calls(1);
}

#[tokio::test]
async fn not_found_status_is_returned() {
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(GET).path("/missing");
        then.status(404).body("nope");
    });

    let engine = engine(1024 * 1024);
    let (_dir, path) = temp_path("404.bin");
    let envelope = send_request(
        &engine,
        "req-404",
        &request(&server.url("/missing")),
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect("404 is still a response");

    mock.assert();
    assert_eq!(envelope.status, 404);
    assert_eq!(envelope.body.preview_text.as_deref(), Some("nope"));
}

#[tokio::test]
async fn follows_redirects_and_reports_final_url() {
    let server = MockServer::start();
    let final_mock = server.mock(|when, then| {
        when.method(GET).path("/final");
        then.status(200).body("done");
    });
    let redirect_mock = server.mock(|when, then| {
        when.method(GET).path("/start");
        then.status(302).header("location", "/final");
    });

    let engine = engine(1024 * 1024);
    let (_dir, path) = temp_path("redirect.bin");
    let envelope = send_request(
        &engine,
        "req-redirect",
        &request(&server.url("/start")),
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect("redirect should be followed");

    redirect_mock.assert();
    final_mock.assert();
    assert_eq!(envelope.status, 200);
    assert_eq!(envelope.final_url, server.url("/final"));
}

#[tokio::test]
async fn timeout_maps_to_timeout_error() {
    let server = MockServer::start();
    let _mock = server.mock(|when, then| {
        when.method(GET).path("/slow");
        then.status(200)
            .delay(Duration::from_millis(1_500))
            .body("late");
    });

    let engine = engine(1024 * 1024);
    let mut spec = request(&server.url("/slow"));
    spec.timeout_ms = 1_000;
    let (_dir, path) = temp_path("timeout.bin");

    let error = send_request(
        &engine,
        "req-timeout",
        &spec,
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect_err("request should time out");

    assert!(
        matches!(error, CoreError::Timeout),
        "unexpected error: {error:?}"
    );
}

#[tokio::test]
async fn cancellation_stops_request_and_removes_file() {
    let server = MockServer::start();
    let _mock = server.mock(|when, then| {
        when.method(GET).path("/cancel");
        then.status(200)
            .delay(Duration::from_millis(700))
            .body("too late");
    });

    let engine = Arc::new(engine(1024 * 1024));
    let spec = request(&server.url("/cancel"));
    let (_dir, path) = temp_path("cancel.bin");
    let path_check = path.clone();
    let token = CancellationToken::new();
    let cancel = token.clone();

    let handle = tokio::spawn(async move {
        send_request(
            &engine,
            "req-cancel",
            &spec,
            cancel,
            &path,
            Arc::new(|_| {}),
        )
        .await
    });

    tokio::time::sleep(Duration::from_millis(120)).await;
    token.cancel();

    let result = handle.await.expect("task should finish");
    assert!(matches!(result, Err(CoreError::Cancelled)));
    assert!(!path_check.exists(), "temp file should be removed");
}

#[tokio::test]
async fn truncates_body_at_limit() {
    let server = MockServer::start();
    let _mock = server.mock(|when, then| {
        when.method(GET).path("/big");
        then.status(200)
            .header("content-type", "text/plain")
            .body("x".repeat(100));
    });

    let engine = engine(32);
    let (_dir, path) = temp_path("truncated.bin");
    let envelope = send_request(
        &engine,
        "req-truncate",
        &request(&server.url("/big")),
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect("request should succeed");

    assert!(envelope.body.truncated);
    assert_eq!(envelope.body.size_bytes, 32);
    assert_eq!(std::fs::metadata(&path).expect("file").len(), 32);
}

#[tokio::test]
async fn connection_refused_maps_to_network_error() {
    let engine = engine(1024 * 1024);
    let (_dir, path) = temp_path("refused.bin");

    let error = send_request(
        &engine,
        "req-refused",
        &request("http://127.0.0.1:1/"),
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect_err("connection should fail");

    assert!(matches!(error, CoreError::Network(_)));
}

#[tokio::test]
async fn emits_progress_and_header_events() {
    let server = MockServer::start();
    let _mock = server.mock(|when, then| {
        when.method(GET).path("/events");
        then.status(200)
            .header("content-type", "text/plain")
            .body("ok");
    });

    let events = Arc::new(Mutex::new(Vec::<HttpEvent>::new()));
    let events_sink = {
        let events = events.clone();
        Arc::new(move |event: HttpEvent| {
            events.lock().expect("events lock").push(event);
        })
    };

    let engine = engine(1024 * 1024);
    let (_dir, path) = temp_path("events.bin");
    send_request(
        &engine,
        "req-events",
        &request(&server.url("/events")),
        CancellationToken::new(),
        &path,
        events_sink,
    )
    .await
    .expect("request should succeed");

    let events = events.lock().expect("events lock");
    assert!(
        events
            .iter()
            .any(|event| matches!(event, HttpEvent::Started))
    );
    assert!(
        events
            .iter()
            .any(|event| matches!(event, HttpEvent::ResponseHeaders { status: 200, .. }))
    );
    assert!(
        events
            .iter()
            .any(|event| matches!(event, HttpEvent::Progress { .. }))
    );
}

#[tokio::test]
async fn rejects_header_injection() {
    let server = MockServer::start();
    let engine = engine(1024 * 1024);
    let (_dir, path) = temp_path("inject.bin");
    let mut spec = request(&server.url("/inject"));
    spec.headers.push(HeaderEntry {
        key: "X-Test".to_owned(),
        value: "value\r\nInjected: yes".to_owned(),
        enabled: true,
        secret_ref: None,
    });

    let error = send_request(
        &engine,
        "req-inject",
        &spec,
        CancellationToken::new(),
        &path,
        sink(),
    )
    .await
    .expect_err("CRLF header value must be rejected");

    assert!(matches!(error, CoreError::Validation(_)));
}

fn stream_recorder() -> (EventSink, Arc<Mutex<Vec<String>>>) {
    let texts = Arc::new(Mutex::new(Vec::<String>::new()));
    let sink = {
        let texts = texts.clone();
        Arc::new(move |event: HttpEvent| {
            if let HttpEvent::Stream { text } = event {
                texts.lock().expect("stream lock").push(text);
            }
        })
    };
    (sink, texts)
}

#[tokio::test]
async fn forwards_live_text_for_event_streams() {
    let server = MockServer::start();
    let body = "event: tick\ndata: {\"seq\":1}\n\n: keep-alive\n\ndata: done\n\n";
    let _mock = server.mock(|when, then| {
        when.method(GET).path("/sse");
        then.status(200)
            .header("content-type", "text/event-stream")
            .body(body);
    });

    let engine = engine(1024 * 1024);
    let (sink, texts) = stream_recorder();
    let (_dir, path) = temp_path("sse.bin");

    let envelope = send_request(
        &engine,
        "req-sse",
        &request(&server.url("/sse")),
        CancellationToken::new(),
        &path,
        sink,
    )
    .await
    .expect("streaming request should succeed");

    // The live view must carry the raw framing, comments included, so the UI can parse it.
    assert_eq!(texts.lock().expect("stream lock").concat(), body);
    assert_eq!(envelope.body.kind, BodyKind::Text);
    assert_eq!(envelope.body.preview_text.as_deref(), Some(body));
    assert_eq!(std::fs::read(&path).expect("spill file"), body.as_bytes());
}

#[tokio::test]
async fn skips_live_text_for_non_stream_content_types() {
    let server = MockServer::start();
    let _mock = server.mock(|when, then| {
        when.method(GET).path("/plain");
        then.status(200)
            .header("content-type", "application/json")
            .body(r#"{"ok":true}"#);
    });

    let engine = engine(1024 * 1024);
    let (sink, texts) = stream_recorder();
    let (_dir, path) = temp_path("plain.bin");

    send_request(
        &engine,
        "req-plain",
        &request(&server.url("/plain")),
        CancellationToken::new(),
        &path,
        sink,
    )
    .await
    .expect("request should succeed");

    assert!(texts.lock().expect("stream lock").is_empty());
}
