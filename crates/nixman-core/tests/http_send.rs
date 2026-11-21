use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};

use httpmock::prelude::*;
use nixman_core::{
    error::CoreError,
    http::{EventSink, HttpEngine, HttpEvent, send_request},
    model::{BodyKind, HeaderEntry, RequestBody, RequestSpec},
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
    });
    spec.body = RequestBody::Raw {
        content: r#"{"a":1}"#.to_owned(),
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
