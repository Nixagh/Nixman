//! gRPC transport tests against a hand-rolled h2 peer.
//!
//! The server below speaks the gRPC wire format directly (5 byte length prefix,
//! protobuf varints, `grpc-status` trailers) instead of using generated stubs, so
//! these tests prove the encoder and decoder agree with real bytes on the wire and
//! not just with themselves.

use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use bytes::Bytes;
use futures_util::future::poll_fn;
use h2::{RecvStream, SendStream, server::SendResponse};
use http::{HeaderMap, Request, Response};
use rustls_pki_types::{CertificateDer, PrivateKeyDer, pem::PemObject};
use tokio::{
    net::TcpListener,
    time::{sleep, timeout},
};
use tokio_util::sync::CancellationToken;

use nixman_core::{
    error::CoreError,
    grpc::{GrpcCallSpec, MAX_STREAM_MESSAGES, compile_protos, events::GrpcEvent, invoke},
    model::{GrpcMethodKind, HeaderEntry, ProtoFile},
};

const PROTO: &str = r#"syntax = "proto3";

package qa.v1;

service EchoService {
  rpc Echo (EchoRequest) returns (EchoRequest);
  rpc Count (EchoRequest) returns (stream EchoRequest);
  rpc Partial (EchoRequest) returns (stream EchoRequest);
  rpc Fail (EchoRequest) returns (EchoRequest);
  rpc FailLate (EchoRequest) returns (EchoRequest);
  rpc Hang (EchoRequest) returns (stream EchoRequest);
  rpc Chat (stream EchoRequest) returns (EchoRequest);
  rpc Ghost (EchoRequest) returns (EchoRequest);
}

message EchoRequest {
  string text = 1;
  int32 count = 2;
}
"#;

const SERVICE: &str = "qa.v1.EchoService";
/// Nothing listens here, so a call that reaches the network fails fast instead of passing.
const DEAD_URL: &str = "http://127.0.0.1:1";

#[derive(Default)]
struct EventLog {
    events: Mutex<Vec<GrpcEvent>>,
}

impl EventLog {
    fn sink(self: &Arc<Self>) -> Arc<dyn Fn(GrpcEvent) + Send + Sync> {
        let log = self.clone();
        Arc::new(move |event| log.events.lock().unwrap().push(event))
    }

    fn has(&self, predicate: impl Fn(&GrpcEvent) -> bool) -> bool {
        self.events.lock().unwrap().iter().any(predicate)
    }

    fn messages(&self) -> Vec<String> {
        self.events
            .lock()
            .unwrap()
            .iter()
            .filter_map(|event| match event {
                GrpcEvent::Message { json, .. } => Some(json.clone()),
                _ => None,
            })
            .collect()
    }

    fn count_messages(&self) -> usize {
        self.events
            .lock()
            .unwrap()
            .iter()
            .filter(|event| matches!(event, GrpcEvent::Message { .. }))
            .count()
    }
}

fn protos() -> Vec<ProtoFile> {
    vec![ProtoFile {
        id: "proto-1".to_owned(),
        name: "echo.proto".to_owned(),
        content: PROTO.to_owned(),
        size_bytes: PROTO.len() as u32,
    }]
}

fn spec(url: &str, method: &str) -> GrpcCallSpec {
    GrpcCallSpec {
        url: url.to_owned(),
        service: SERVICE.to_owned(),
        method: method.to_owned(),
        message: r#"{"text":"pi_123","count":3}"#.to_owned(),
        metadata: Vec::new(),
        deadline_ms: 5_000,
        verify_tls: true,
    }
}

fn header(key: &str, value: &str) -> HeaderEntry {
    HeaderEntry {
        key: key.to_owned(),
        value: value.to_owned(),
        enabled: true,
        secret_ref: None,
    }
}

/// Request headers of the calls the fake server accepted, for assertions on the wire.
#[derive(Default)]
struct Seen(Mutex<Vec<(String, String)>>);

impl Seen {
    fn record(&self, headers: &HeaderMap) {
        let mut stored = self.0.lock().unwrap();
        for (key, value) in headers {
            if let Ok(text) = value.to_str() {
                stored.push((key.as_str().to_owned(), text.to_owned()));
            }
        }
    }

    fn get(&self, key: &str) -> Option<String> {
        self.0
            .lock()
            .unwrap()
            .iter()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value.clone())
    }
}

async fn spawn_plain_server() -> (String, Arc<Seen>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let seen = Arc::new(Seen::default());
    let server_seen = seen.clone();
    tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                break;
            };
            let seen = server_seen.clone();
            tokio::spawn(async move {
                serve(stream, seen).await;
            });
        }
    });
    (format!("http://{address}"), seen)
}

async fn spawn_tls_server() -> (String, Arc<Seen>) {
    let certificate = rcgen::generate_simple_self_signed(vec!["localhost".to_owned()]).unwrap();
    let certs = CertificateDer::pem_slice_iter(certificate.cert.pem().as_bytes())
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    let key =
        PrivateKeyDer::from_pem_slice(certificate.signing_key.serialize_pem().as_bytes()).unwrap();
    let mut config = rustls::ServerConfig::builder()
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .unwrap();
    // gRPC needs ALPN; without it the client refuses the connection as HTTP/1.1.
    config.alpn_protocols = vec![b"h2".to_vec()];
    let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen = Arc::new(Seen::default());
    let server_seen = seen.clone();
    tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                break;
            };
            let acceptor = acceptor.clone();
            let seen = server_seen.clone();
            tokio::spawn(async move {
                let Ok(stream) = acceptor.accept(stream).await else {
                    return;
                };
                serve(stream, seen).await;
            });
        }
    });
    // The certificate is issued to localhost, so the client has to connect by name.
    (format!("https://localhost:{port}"), seen)
}

async fn serve<I>(stream: I, seen: Arc<Seen>)
where
    I: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
{
    let Ok(mut connection) = h2::server::handshake(stream).await else {
        return;
    };
    while let Some(accepted) = connection.accept().await {
        let Ok((request, respond)) = accepted else {
            break;
        };
        tokio::spawn(handle(request, respond, seen.clone()));
    }
}

async fn handle(
    mut request: Request<RecvStream>,
    mut respond: SendResponse<Bytes>,
    seen: Arc<Seen>,
) {
    let path = request.uri().path().to_owned();
    seen.record(request.headers());
    let mut body = Vec::new();
    while let Some(chunk) = request.body_mut().data().await {
        match chunk {
            Ok(bytes) => body.extend_from_slice(&bytes),
            Err(_) => return,
        }
    }
    let payloads = read_frames(&body);
    let payload = payloads.first().cloned().unwrap_or_default();
    let count = read_int_field(&payload, 2).unwrap_or(3).clamp(1, 4_096) as usize;

    match path.as_str() {
        "/qa.v1.EchoService/Echo" => {
            let Ok(mut sender) = send(
                &mut respond,
                response_headers(&[("x-server", "nixman-qa")]),
                false,
            ) else {
                return;
            };
            let trailers = trailers(&[
                ("grpc-status", "0"),
                ("grpc-message", ""),
                ("x-trailer", "done"),
            ]);
            finish(&mut sender, vec![frame(&payload)], trailers).await;
        }
        "/qa.v1.EchoService/Count" => {
            let Ok(mut sender) = send(&mut respond, response_headers(&[]), false) else {
                return;
            };
            let frames = (1..=count)
                .map(|index| frame(&echo_request(&format!("m{index}"), index as i32)))
                .collect();
            finish(&mut sender, frames, trailers(&[("grpc-status", "0")])).await;
        }
        "/qa.v1.EchoService/Partial" => {
            let Ok(mut sender) = send(&mut respond, response_headers(&[]), false) else {
                return;
            };
            let frames = vec![
                frame(&echo_request("first", 1)),
                frame(&echo_request("second", 2)),
            ];
            finish(
                &mut sender,
                frames,
                trailers(&[("grpc-status", "3"), ("grpc-message", "bad count")]),
            )
            .await;
        }
        "/qa.v1.EchoService/FailLate" => {
            // A unary method that answers first and fails afterwards: the status only exists
            // in the trailer block, after the reply the client already decoded.
            let Ok(mut sender) = send(
                &mut respond,
                response_headers(&[("x-server", "nixman-qa")]),
                false,
            ) else {
                return;
            };
            let trailers = trailers(&[
                ("grpc-status", "5"),
                ("grpc-message", "widget missing"),
                ("x-trailer", "late"),
            ]);
            finish(&mut sender, vec![frame(&payload)], trailers).await;
        }
        "/qa.v1.EchoService/Fail" => {
            // Trailers-only: the answer travels in the header block with no body at all.
            let headers = response_headers(&[
                ("grpc-status", "5"),
                ("grpc-message", "no such widget"),
                ("x-server", "nixman-qa"),
            ]);
            let _ = send(&mut respond, headers, true);
        }
        "/qa.v1.EchoService/Hang" => {
            let Ok(mut sender) = send(&mut respond, response_headers(&[]), false) else {
                return;
            };
            let bytes = frame(&echo_request("slow", 1));
            reserve(&mut sender, bytes.len()).await;
            if sender.send_data(bytes, false).is_err() {
                return;
            }
            // Hold the stream open until the client's deadline or cancellation wins.
            sleep(Duration::from_secs(30)).await;
        }
        _ => {
            let message = format!("unknown method {path}");
            let _ = send(
                &mut respond,
                response_headers(&[("grpc-status", "12"), ("grpc-message", &message)]),
                true,
            );
        }
    }
}

fn response_headers(extra: &[(&str, &str)]) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(
        http::header::CONTENT_TYPE,
        "application/grpc+proto".parse().unwrap(),
    );
    headers.extend(trailers(extra));
    headers
}

fn trailers(entries: &[(&str, &str)]) -> HeaderMap {
    let mut map = HeaderMap::new();
    for (key, value) in entries {
        map.insert(
            key.parse::<http::header::HeaderName>().unwrap(),
            value.parse().unwrap(),
        );
    }
    map
}

fn send(
    respond: &mut SendResponse<Bytes>,
    headers: HeaderMap,
    end_of_stream: bool,
) -> Result<SendStream<Bytes>, h2::Error> {
    let mut response = Response::builder().status(200).body(()).unwrap();
    *response.headers_mut() = headers;
    respond.send_response(response, end_of_stream)
}

async fn finish(sender: &mut SendStream<Bytes>, frames: Vec<Bytes>, trailers: HeaderMap) {
    for bytes in frames {
        reserve(sender, bytes.len()).await;
        if sender.send_data(bytes, false).is_err() {
            return;
        }
    }
    let _ = sender.send_trailers(trailers);
}

async fn reserve(sender: &mut SendStream<Bytes>, needed: usize) {
    sender.reserve_capacity(needed);
    while sender.capacity() < needed {
        match poll_fn(|cx| sender.poll_capacity(cx)).await {
            Some(Ok(_)) => {}
            Some(Err(_)) | None => break,
        }
    }
}

/// gRPC length-prefixed message: one compression flag byte plus a big-endian length.
fn frame(payload: &[u8]) -> Bytes {
    let mut out = Vec::with_capacity(payload.len() + 5);
    out.push(0);
    out.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    out.extend_from_slice(payload);
    Bytes::from(out)
}

fn read_frames(mut body: &[u8]) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    while body.len() >= 5 {
        let len = u32::from_be_bytes([body[1], body[2], body[3], body[4]]) as usize;
        body = &body[5..];
        if body.len() < len {
            break;
        }
        out.push(body[..len].to_vec());
        body = &body[len..];
    }
    out
}

/// Hand-encoded `EchoRequest`, so a passing test also proves the shape our JSON
/// encoder produces can be read by an independent protobuf parser.
fn echo_request(text: &str, count: i32) -> Vec<u8> {
    let mut out = vec![0x0A, text.len() as u8];
    out.extend_from_slice(text.as_bytes());
    out.push(0x10);
    out.extend(write_varint(count as u64));
    out
}

fn write_varint(mut value: u64) -> Vec<u8> {
    let mut out = Vec::new();
    loop {
        let byte = (value & 0x7F) as u8;
        value >>= 7;
        out.push(if value == 0 { byte } else { byte | 0x80 });
        if value == 0 {
            return out;
        }
    }
}

fn read_int_field(payload: &[u8], wanted: u64) -> Option<u64> {
    let mut index = 0;
    while index < payload.len() {
        let tag = payload[index];
        index += 1;
        let field = u64::from(tag >> 3);
        match tag & 0x07 {
            0 => {
                let (value, used) = read_varint(&payload[index..])?;
                index += used;
                if field == wanted {
                    return Some(value);
                }
            }
            2 => {
                let (len, used) = read_varint(&payload[index..])?;
                index += used + usize::try_from(len).ok()?;
            }
            _ => return None,
        }
    }
    None
}

fn read_varint(bytes: &[u8]) -> Option<(u64, usize)> {
    let mut value = 0u64;
    let mut shift = 0;
    for (index, byte) in bytes.iter().enumerate() {
        value |= u64::from(byte & 0x7F) << shift;
        if byte & 0x80 == 0 {
            return Some((value, index + 1));
        }
        shift += 7;
    }
    None
}

#[tokio::test]
async fn unary_call_returns_message_headers_and_trailers() {
    let (url, _seen) = spawn_plain_server().await;
    let compiled = compile_protos(&protos()).unwrap();
    let log = Arc::new(EventLog::default());
    let result = invoke(
        &compiled,
        spec(&url, "Echo"),
        &[],
        CancellationToken::new(),
        log.sink(),
    )
    .await
    .unwrap();

    assert_eq!(result.code, 0, "call result: {result:?}");
    assert_eq!(result.status, "OK");
    assert_eq!(result.message_count, 1);
    assert_eq!(result.streaming, GrpcMethodKind::Unary);
    assert!(!result.truncated);
    assert!(
        result
            .headers
            .iter()
            .any(|h| h.key == "x-server" && h.value == "nixman-qa"),
        "{:?}",
        result.headers
    );
    assert!(
        result
            .trailers
            .iter()
            .any(|h| h.key == "x-trailer" && h.value == "done"),
        "{:?}",
        result.trailers
    );

    let messages = log.messages();
    assert_eq!(
        messages.len(),
        1,
        "events: {:?}",
        log.events.lock().unwrap()
    );
    assert!(messages[0].contains("pi_123"), "{}", messages[0]);
    assert!(
        log.has(|event| matches!(event, GrpcEvent::ResponseHeaders { .. })),
        "headers event missing"
    );
    assert!(
        log.has(|event| matches!(event, GrpcEvent::Trailers { code: 0, .. })),
        "trailers event missing"
    );
    // The event the response pane keys on carries its own sequence number and size.
    let seen = log
        .events
        .lock()
        .unwrap()
        .iter()
        .filter_map(|event| match event {
            GrpcEvent::Message {
                seq, size_bytes, ..
            } => Some((*seq, *size_bytes)),
            _ => None,
        })
        .collect::<Vec<_>>();
    assert_eq!(seen, vec![(0, result.total_bytes)]);
    assert!(result.duration_ms < 5_000, "{}", result.duration_ms);
}

#[tokio::test]
async fn server_streaming_emits_every_message_in_order() {
    let (url, _seen) = spawn_plain_server().await;
    let compiled = compile_protos(&protos()).unwrap();
    let log = Arc::new(EventLog::default());
    let mut call = spec(&url, "Count");
    call.message = r#"{"text":"batch","count":4}"#.to_owned();

    let result = invoke(&compiled, call, &[], CancellationToken::new(), log.sink())
        .await
        .unwrap();

    assert_eq!(result.message_count, 4);
    assert_eq!(result.streaming, GrpcMethodKind::ServerStreaming);
    assert_eq!(result.code, 0);
    let messages = log.messages();
    assert_eq!(messages.len(), 4);
    for (index, json) in messages.iter().enumerate() {
        let expected = format!("m{}", index + 1);
        assert!(json.contains(&expected), "{json} should contain {expected}");
    }
    assert!(result.total_bytes > 0);
    let seqs = log
        .events
        .lock()
        .unwrap()
        .iter()
        .filter_map(|event| match event {
            GrpcEvent::Message { seq, .. } => Some(*seq),
            _ => None,
        })
        .collect::<Vec<_>>();
    assert_eq!(seqs, vec![0, 1, 2, 3]);
}

#[tokio::test]
async fn trailers_only_failure_is_reported_as_data() {
    let (url, _seen) = spawn_plain_server().await;
    let compiled = compile_protos(&protos()).unwrap();
    let log = Arc::new(EventLog::default());
    let result = invoke(
        &compiled,
        spec(&url, "Fail"),
        &[],
        CancellationToken::new(),
        log.sink(),
    )
    .await
    .unwrap();

    assert_eq!(result.code, 5);
    assert_eq!(result.status, "NOT_FOUND");
    assert_eq!(result.status_message, "no such widget");
    assert_eq!(result.message_count, 0);
    assert!(
        !log.has(|event| matches!(event, GrpcEvent::ResponseHeaders { .. })),
        "trailers-only must not emit a headers event: {:?}",
        log.events.lock().unwrap()
    );
    assert!(result.headers.is_empty(), "{:?}", result.headers);
    // Tonic folds grpc-status and grpc-message into the code and message fields, so the
    // trailer list carries only what the server added beside them.
    assert!(
        result
            .trailers
            .iter()
            .any(|h| h.key == "x-server" && h.value == "nixman-qa"),
        "{:?}",
        result.trailers
    );
    assert!(
        !result.trailers.iter().any(|h| h.key == "grpc-status"),
        "{:?}",
        result.trailers
    );
    assert_eq!(log.count_messages(), 0);
    assert!(log.has(|event| matches!(
        event,
        GrpcEvent::Trailers {
            code: 5,
            status,
            ..
        } if status == "NOT_FOUND"
    )));
}

#[tokio::test]
async fn status_after_messages_keeps_the_messages_already_read() {
    let (url, _seen) = spawn_plain_server().await;
    let compiled = compile_protos(&protos()).unwrap();
    let log = Arc::new(EventLog::default());
    let call = spec(&url, "Partial");
    let result = invoke(&compiled, call, &[], CancellationToken::new(), log.sink())
        .await
        .unwrap();

    assert_eq!(result.message_count, 2);
    assert_eq!(log.messages().len(), 2);
    assert_eq!(result.code, 3);
    assert_eq!(result.status, "INVALID_ARGUMENT");
    assert_eq!(result.status_message, "bad count");
}

#[tokio::test]
async fn unary_status_after_the_reply_overrides_the_ok_default() {
    let (url, _seen) = spawn_plain_server().await;
    let compiled = compile_protos(&protos()).unwrap();
    let log = Arc::new(EventLog::default());
    let result = invoke(
        &compiled,
        spec(&url, "FailLate"),
        &[],
        CancellationToken::new(),
        log.sink(),
    )
    .await
    .unwrap();

    // The reply was decoded, so it stays, but the trailer status is the answer to the call.
    assert_eq!(result.message_count, 1, "call result: {result:?}");
    assert_eq!(result.code, 5);
    assert_eq!(result.status, "NOT_FOUND");
    assert_eq!(result.status_message, "widget missing");
    assert!(
        result
            .trailers
            .iter()
            .any(|h| h.key == "x-trailer" && h.value == "late"),
        "{:?}",
        result.trailers
    );
    assert!(log.has(|event| matches!(
        event,
        GrpcEvent::Trailers {
            code: 5,
            status,
            ..
        } if status == "NOT_FOUND"
    )));
}

#[tokio::test]
async fn sends_metadata_content_type_and_deadline_to_the_server() {
    let (url, seen) = spawn_plain_server().await;
    let compiled = compile_protos(&protos()).unwrap();
    let mut call = spec(&url, "Echo");
    call.metadata = vec![header("x-token", "qa"), header("X-Mixed-Case", "value")];
    call.deadline_ms = 12_345;
    invoke(
        &compiled,
        call,
        &[],
        CancellationToken::new(),
        Arc::new(|_| {}),
    )
    .await
    .unwrap();

    assert_eq!(seen.get("x-token").as_deref(), Some("qa"));
    // Keys travel lower-cased, so a mixed-case key has to survive the round trip.
    assert_eq!(seen.get("x-mixed-case").as_deref(), Some("value"));
    assert_eq!(
        seen.get("content-type").as_deref(),
        Some("application/grpc")
    );
    assert_eq!(seen.get("grpc-timeout").as_deref(), Some("12345000u"));
}

#[tokio::test]
async fn resolves_templates_in_url_message_and_metadata() {
    let (url, seen) = spawn_plain_server().await;
    let compiled = compile_protos(&protos()).unwrap();
    let log = Arc::new(EventLog::default());
    let mut call = spec("{{host}}", "Echo");
    call.message = r#"{"text":"{{word}}","count":1}"#.to_owned();
    call.metadata = vec![header("x-token", "{{token}}")];
    let variables = vec![
        header("host", &url),
        header("word", "resolved"),
        header("token", "secret-value"),
    ];
    let result = invoke(
        &compiled,
        call,
        &variables,
        CancellationToken::new(),
        log.sink(),
    )
    .await
    .unwrap();

    assert_eq!(result.code, 0);
    assert_eq!(seen.get("x-token").as_deref(), Some("secret-value"));
    // The echo comes back through the decoder, proving the message body was resolved too.
    assert_eq!(log.messages().len(), 1);
    assert!(
        log.messages()[0].contains("resolved"),
        "{}",
        log.messages()[0]
    );
}

#[tokio::test]
async fn stream_message_cap_stops_the_call_without_failing_it() {
    let (url, _seen) = spawn_plain_server().await;
    let compiled = compile_protos(&protos()).unwrap();
    let log = Arc::new(EventLog::default());
    let mut call = spec(&url, "Count");
    call.message = format!(r#"{{"text":"flood","count":{}}}"#, MAX_STREAM_MESSAGES + 5);

    let result = invoke(&compiled, call, &[], CancellationToken::new(), log.sink())
        .await
        .unwrap();

    assert_eq!(result.message_count as usize, MAX_STREAM_MESSAGES);
    assert_eq!(log.count_messages(), MAX_STREAM_MESSAGES);
    assert!(result.truncated);
    assert!(log.has(|event| matches!(
        event,
        GrpcEvent::Error { code, .. } if code == "STREAM_LIMIT"
    )));
}

#[tokio::test]
async fn deadline_closes_a_stalled_stream() {
    let (url, _seen) = spawn_plain_server().await;
    let compiled = compile_protos(&protos()).unwrap();
    let log = Arc::new(EventLog::default());
    let mut call = spec(&url, "Hang");
    call.deadline_ms = 400;

    let error = invoke(&compiled, call, &[], CancellationToken::new(), log.sink())
        .await
        .unwrap_err();

    assert_eq!(error.code(), "TIMEOUT");
    // The message that arrived before the deadline still reached the UI.
    assert_eq!(log.count_messages(), 1);
}

#[tokio::test]
async fn cancellation_stops_an_open_stream() {
    let (url, _seen) = spawn_plain_server().await;
    let compiled = compile_protos(&protos()).unwrap();
    let log = Arc::new(EventLog::default());
    let cancel = CancellationToken::new();
    let watcher = log.clone();
    let cancelling = cancel.clone();
    tokio::spawn(async move {
        let _ = timeout(Duration::from_secs(5), async {
            while !watcher.has(|event| matches!(event, GrpcEvent::Message { .. })) {
                sleep(Duration::from_millis(5)).await;
            }
        })
        .await;
        cancelling.cancel();
    });

    let mut call = spec(&url, "Hang");
    call.deadline_ms = 20_000;

    let error = timeout(
        Duration::from_secs(10),
        invoke(&compiled, call, &[], cancel, log.sink()),
    )
    .await
    .unwrap()
    .unwrap_err();

    assert_eq!(error.code(), "CANCELLED");
    assert_eq!(log.count_messages(), 1);
}

#[tokio::test]
async fn refuses_requests_the_transport_cannot_send() {
    let compiled = compile_protos(&protos()).unwrap();
    let client_streaming = spec(DEAD_URL, "Chat");
    assert_eq!(
        invoke(
            &compiled,
            client_streaming,
            &[],
            CancellationToken::new(),
            Arc::new(|_| {})
        )
        .await
        .unwrap_err()
        .code(),
        "VALIDATION"
    );

    // An unknown method is caught against the descriptor, before any socket is opened.
    assert_eq!(
        invoke(
            &compiled,
            spec(DEAD_URL, "Nope"),
            &[],
            CancellationToken::new(),
            Arc::new(|_| {})
        )
        .await
        .unwrap_err()
        .code(),
        "NOT_FOUND"
    );

    // So is metadata the client manages itself, or that cannot be encoded at all.
    for (label, metadata) in [
        ("reserved key", vec![header("grpc-timeout", "1s")]),
        ("binary key", vec![header("authorization-bin", "value")]),
        (
            "non ASCII value",
            vec![header("x-token", "không phải ASCII")],
        ),
        ("control character", vec![header("x-token", "line\nbreak")]),
    ] {
        let mut call = spec(DEAD_URL, "Echo");
        call.metadata = metadata;
        let error = invoke(
            &compiled,
            call,
            &[],
            CancellationToken::new(),
            Arc::new(|_| {}),
        )
        .await
        .unwrap_err();
        assert_eq!(error.code(), "VALIDATION", "{label} should be rejected");
    }

    // A request body that does not match the descriptor fails locally, not on the wire.
    let mut bad_message = spec(DEAD_URL, "Echo");
    bad_message.message = r#"{"text": 42}"#.to_owned();
    assert_eq!(
        invoke(
            &compiled,
            bad_message,
            &[],
            CancellationToken::new(),
            Arc::new(|_| {})
        )
        .await
        .unwrap_err()
        .code(),
        "VALIDATION"
    );
}

#[tokio::test]
async fn rejects_urls_that_are_not_a_plain_origin() {
    let compiled = compile_protos(&protos()).unwrap();
    for url in [
        "ws://127.0.0.1:1",
        "127.0.0.1:1",
        "http://user:pass@127.0.0.1:1",
        "http://127.0.0.1:1/?x=1",
        "http://127.0.0.1:1/base",
        "",
    ] {
        let error = invoke(
            &compiled,
            spec(url, "Echo"),
            &[],
            CancellationToken::new(),
            Arc::new(|_| {}),
        )
        .await
        .unwrap_err();
        assert_eq!(error.code(), "VALIDATION", "{url} should be rejected");
    }
}

#[tokio::test]
async fn rejects_deadlines_outside_the_supported_range() {
    let compiled = compile_protos(&protos()).unwrap();
    for deadline in [50, 700_000] {
        let mut call = spec(DEAD_URL, "Echo");
        call.deadline_ms = deadline;
        let error = invoke(
            &compiled,
            call,
            &[],
            CancellationToken::new(),
            Arc::new(|_| {}),
        )
        .await
        .unwrap_err();
        assert_eq!(
            error.code(),
            "VALIDATION",
            "{deadline} ms should be rejected"
        );
    }
}

#[tokio::test]
async fn reports_a_refused_connection_as_a_network_error() {
    let compiled = compile_protos(&protos()).unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    drop(listener);
    let error = invoke(
        &compiled,
        spec(&format!("http://127.0.0.1:{port}"), "Echo"),
        &[],
        CancellationToken::new(),
        Arc::new(|_| {}),
    )
    .await
    .unwrap_err();

    assert_eq!(error.code(), "NETWORK");
    // Tonic alone would say "transport error"; the cause has to reach the UI.
    assert!(
        error.to_string().contains("refused") || error.to_string().contains("connect"),
        "{error}"
    );
}

#[tokio::test]
async fn accepts_self_signed_tls_only_when_verification_is_disabled() {
    let (url, _seen) = spawn_tls_server().await;
    let compiled = compile_protos(&protos()).unwrap();
    let error = invoke(
        &compiled,
        spec(&url, "Echo"),
        &[],
        CancellationToken::new(),
        Arc::new(|_| {}),
    )
    .await
    .unwrap_err();
    assert!(
        matches!(error, CoreError::Tls(_) | CoreError::Network(_)),
        "{error:?}"
    );
    assert!(
        error
            .to_string()
            .to_ascii_lowercase()
            .contains("certificate"),
        "the TLS reason must survive tonic's bare error label: {error}"
    );

    let mut skip = spec(&url, "Echo");
    skip.verify_tls = false;
    let log = Arc::new(EventLog::default());
    let result = invoke(&compiled, skip, &[], CancellationToken::new(), log.sink())
        .await
        .unwrap();
    assert_eq!(result.code, 0);
    assert_eq!(log.count_messages(), 1);
}

#[tokio::test]
async fn unimplemented_method_reports_status_as_data() {
    let (url, _seen) = spawn_plain_server().await;
    // `Ghost` exists in the protos, so the call goes out, but the fake server only
    // answers the paths it registered. UNIMPLEMENTED is the server's answer.
    let compiled = compile_protos(&protos()).unwrap();
    let log = Arc::new(EventLog::default());
    let result = invoke(
        &compiled,
        spec(&url, "Ghost"),
        &[],
        CancellationToken::new(),
        log.sink(),
    )
    .await
    .unwrap();

    assert_eq!(result.code, 12);
    assert_eq!(result.status, "UNIMPLEMENTED");
    assert!(
        result.status_message.contains("unknown method"),
        "{}",
        result.status_message
    );
    assert_eq!(log.count_messages(), 0);
}

#[tokio::test]
async fn concurrent_calls_keep_their_own_streams() {
    let (url, _seen) = spawn_plain_server().await;
    let compiled = Arc::new(compile_protos(&protos()).unwrap());
    let mut tasks = Vec::new();
    for index in 0..6 {
        let compiled = compiled.clone();
        let target = url.clone();
        tasks.push(tokio::spawn(async move {
            let log = Arc::new(EventLog::default());
            let mut call = spec(&target, "Count");
            call.message = format!(r#"{{"text":"c{index}","count":2}}"#);

            let result = invoke(&compiled, call, &[], CancellationToken::new(), log.sink())
                .await
                .unwrap();
            (result.message_count, log.messages())
        }));
    }
    for task in tasks {
        let (count, messages) = task.await.unwrap();
        assert_eq!(count, 2);
        assert_eq!(messages.len(), 2);
    }
}
