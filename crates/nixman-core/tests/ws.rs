use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use futures_util::{SinkExt, StreamExt};

use nixman_core::ws::{
    self, WsConnectSpec, WsConnectionState, WsDirection, WsEvent, WsFrameType, WsMessage,
};
use rustls_pki_types::{CertificateDer, PrivateKeyDer, pem::PemObject};
use tokio::{
    net::TcpListener,
    time::{sleep, timeout},
};
use tokio_tungstenite::{accept_async, accept_hdr_async, tungstenite::Message};

#[derive(Default)]
struct EventLog {
    events: Mutex<Vec<WsEvent>>,
}

impl EventLog {
    fn sink(self: &Arc<Self>) -> ws::EventSink {
        let log = self.clone();
        Arc::new(move |event| log.events.lock().unwrap().push(event))
    }

    fn has(&self, predicate: impl Fn(&WsEvent) -> bool) -> bool {
        self.events.lock().unwrap().iter().any(predicate)
    }
}

async fn wait_for(log: &EventLog, predicate: impl Fn(&WsEvent) -> bool) {
    let result = timeout(Duration::from_secs(5), async {
        while !log.has(&predicate) {
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await;
    if result.is_err() {
        panic!(
            "timed out waiting for WebSocket event: {result:?}; events: {:?}",
            log.events.lock().unwrap()
        );
    }
}

fn spec(url: String) -> WsConnectSpec {
    WsConnectSpec {
        url,
        query: Vec::new(),
        headers: Vec::new(),
        auth: nixman_core::model::Auth::default(),
        connect_timeout_ms: 2_000,
        verify_tls: true,
        subprotocols: Vec::new(),
    }
}

async fn spawn_echo_server() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                break;
            };
            tokio::spawn(async move {
                let mut socket = match accept_async(stream).await {
                    Ok(socket) => socket,
                    Err(_) => return,
                };
                let mut pinged = false;
                while let Some(Ok(message)) = socket.next().await {
                    match message {
                        Message::Text(value) => {
                            let _ = socket.send(Message::Text(value)).await;
                            if !pinged {
                                pinged = true;
                                let _ = socket.send(Message::Ping(b"hb".to_vec().into())).await;
                            }
                        }
                        Message::Binary(value) => {
                            let _ = socket.send(Message::Binary(value)).await;
                        }
                        Message::Ping(value) => {
                            let _ = socket.send(Message::Pong(value)).await;
                        }
                        Message::Close(frame) => {
                            let _ = socket.send(Message::Close(frame)).await;
                            let _ = socket.flush().await;
                            break;
                        }
                        _ => {}
                    }
                }
            });
        }
    });
    format!("ws://{address}")
}

#[tokio::test]
async fn echoes_text_binary_handles_ping_and_close_and_reconnects() {
    let url = spawn_echo_server().await;
    let log = Arc::new(EventLog::default());
    let connection = ws::connect(spec(url.clone()), &[], log.sink())
        .await
        .unwrap();

    connection
        .send(WsMessage::Text("xin chào".to_owned()))
        .await
        .unwrap();
    wait_for(&log, |event| {
        matches!(event, WsEvent::Frame { direction: WsDirection::Received, frame_type: WsFrameType::Text, preview, .. } if preview == "xin chào")
    })
    .await;
    wait_for(&log, |event| {
        matches!(
            event,
            WsEvent::Frame {
                direction: WsDirection::Received,
                frame_type: WsFrameType::Ping,
                ..
            }
        )
    })
    .await;

    connection
        .send(WsMessage::Binary(vec![0, 1, 2, 255]))
        .await
        .unwrap();
    wait_for(&log, |event| {
        matches!(event, WsEvent::Frame { direction: WsDirection::Received, frame_type: WsFrameType::Binary, preview, .. } if preview == "AAEC/w==")
    })
    .await;

    connection
        .close(Some(1000), Some("done".to_owned()))
        .await
        .unwrap();
    wait_for(
        &log,
        |event| matches!(event, WsEvent::Closed { code: 1000, reason } if reason == "done"),
    )
    .await;

    let second = ws::connect(spec(url), &[], log.sink()).await.unwrap();
    second
        .send(WsMessage::Text("again".to_owned()))
        .await
        .unwrap();
    wait_for(&log, |event| {
        matches!(event, WsEvent::Frame { direction: WsDirection::Received, frame_type: WsFrameType::Text, preview, .. } if preview == "again")
    })
    .await;
    second.close(None, None).await.unwrap();
}

#[tokio::test]
async fn rejects_oversized_outgoing_message() {
    let url = spawn_echo_server().await;
    let log = Arc::new(EventLog::default());
    let connection = ws::connect(spec(url), &[], log.sink()).await.unwrap();
    let error = connection
        .send(WsMessage::Binary(vec![0; ws::MAX_MESSAGE_BYTES + 1]))
        .await
        .unwrap_err();
    assert_eq!(error.code(), "VALIDATION");
    connection.abort();
}

#[tokio::test]
async fn rejects_invalid_urls_and_reserved_headers() {
    for url in ["https://example.com", "ws://example.com/#fragment"] {
        assert!(
            ws::connect(spec(url.to_owned()), &[], Arc::new(|_| {}))
                .await
                .is_err()
        );
    }
    let mut invalid = spec("ws://127.0.0.1:9".to_owned());
    invalid.headers.push(nixman_core::model::HeaderEntry {
        key: "Sec-WebSocket-Key".to_owned(),
        value: "override".to_owned(),
        enabled: true,
        secret_ref: None,
    });
    assert!(ws::connect(invalid, &[], Arc::new(|_| {})).await.is_err());
}

#[tokio::test]
async fn emits_open_and_terminal_state_once() {
    let url = spawn_echo_server().await;
    let log = Arc::new(EventLog::default());
    let connection = ws::connect(spec(url), &[], log.sink()).await.unwrap();
    assert!(log.has(|event| matches!(
        event,
        WsEvent::StateChanged {
            state: WsConnectionState::Open,
            ..
        }
    )));
    connection.close(Some(1000), None).await.unwrap();
    wait_for(&log, |event| matches!(event, WsEvent::Closed { .. })).await;
    let closed = log
        .events
        .lock()
        .unwrap()
        .iter()
        .filter(|event| matches!(event, WsEvent::Closed { .. }))
        .count();
    assert_eq!(closed, 1);
}

#[tokio::test]
async fn caps_frame_log_at_5000_without_closing_connection() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let (stream, _) = listener.accept().await.unwrap();
        let mut socket = accept_async(stream).await.unwrap();
        for index in 0..ws::MAX_FRAME_LOG + 1 {
            socket
                .send(Message::Text(index.to_string().into()))
                .await
                .unwrap();
        }
        let _ = socket.flush().await;
        while let Some(Ok(message)) = socket.next().await {
            if matches!(message, Message::Close(_)) {
                break;
            }
        }
    });
    let log = Arc::new(EventLog::default());
    let connection = ws::connect(spec(format!("ws://{address}")), &[], log.sink())
        .await
        .unwrap();
    wait_for(
        &log,
        |event| matches!(event, WsEvent::Error { code, .. } if code == "FRAME_LIMIT"),
    )
    .await;
    let frames = log
        .events
        .lock()
        .unwrap()
        .iter()
        .filter(|event| matches!(event, WsEvent::Frame { .. }))
        .count();
    assert_eq!(frames, ws::MAX_FRAME_LOG);
    assert!(!connection.is_closed());
    connection.close(Some(1000), None).await.unwrap();
}

#[tokio::test]
async fn rejects_incoming_message_over_10mb() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let (stream, _) = listener.accept().await.unwrap();
        let mut socket = accept_async(stream).await.unwrap();
        socket
            .send(Message::Binary(vec![0; ws::MAX_MESSAGE_BYTES + 1].into()))
            .await
            .unwrap();
        let _ = socket.flush().await;
    });
    let log = Arc::new(EventLog::default());
    let connection = ws::connect(spec(format!("ws://{address}")), &[], log.sink())
        .await
        .unwrap();
    wait_for(
        &log,
        |event| matches!(event, WsEvent::Error { code, .. } if code == "VALIDATION"),
    )
    .await;
    wait_for(&log, |event| {
        matches!(event, WsEvent::Closed { code: 1006, .. })
    })
    .await;
    assert!(connection.is_closed());
}

#[tokio::test]
#[allow(clippy::result_large_err)]
async fn resolves_and_encodes_structured_query_variables() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let (path_tx, path_rx) = tokio::sync::oneshot::channel();
    tokio::spawn(async move {
        let (stream, _) = listener.accept().await.unwrap();
        let mut socket = accept_hdr_async(
            stream,
            |request: &tokio_tungstenite::tungstenite::handshake::server::Request, response| {
                let _ = path_tx.send(request.uri().path_and_query().unwrap().to_string());
                Ok(response)
            },
        )
        .await
        .unwrap();
        while let Some(Ok(message)) = socket.next().await {
            if matches!(message, Message::Close(_)) {
                break;
            }
        }
    });
    let mut request = spec(format!("ws://{address}/socket"));
    request.query.push(nixman_core::model::HeaderEntry {
        key: "token".to_owned(),
        value: "{{token}}".to_owned(),
        enabled: true,
        secret_ref: None,
    });
    let variables = [nixman_core::model::HeaderEntry {
        key: "token".to_owned(),
        value: "a&b #?".to_owned(),
        enabled: true,
        secret_ref: None,
    }];
    let connection = ws::connect(request, &variables, Arc::new(|_| {}))
        .await
        .unwrap();
    let path = path_rx.await.unwrap();
    assert_eq!(path, "/socket?token=a%26b+%23%3F");
    connection.close(Some(1000), None).await.unwrap();
}

#[tokio::test]
async fn accepts_self_signed_tls_only_when_verification_is_disabled() {
    let certificate = rcgen::generate_simple_self_signed(vec!["localhost".to_owned()]).unwrap();
    let cert_pem = certificate.cert.pem().into_bytes();
    let key_pem = certificate.signing_key.serialize_pem().into_bytes();
    let key = PrivateKeyDer::from_pem_slice(&key_pem).unwrap();
    let certs = CertificateDer::pem_slice_iter(&cert_pem)
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    let config = rustls::ServerConfig::builder()
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .unwrap();
    let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                break;
            };
            let acceptor = acceptor.clone();
            tokio::spawn(async move {
                let Ok(stream) = acceptor.accept(stream).await else {
                    return;
                };
                let Ok(mut socket) = accept_async(stream).await else {
                    return;
                };
                while let Some(Ok(message)) = socket.next().await {
                    match message {
                        Message::Close(frame) => {
                            let _ = socket.send(Message::Close(frame)).await;
                            let _ = socket.flush().await;
                            break;
                        }
                        message => {
                            let _ = socket.send(message).await;
                        }
                    }
                }
            });
        }
    });

    let url = format!("wss://{address}");
    let mut trusted = spec(url.clone());
    assert!(
        ws::connect(trusted.clone(), &[], Arc::new(|_| {}))
            .await
            .is_err()
    );
    trusted.verify_tls = false;
    let log = Arc::new(EventLog::default());
    let connection = ws::connect(trusted, &[], log.sink()).await.unwrap();
    connection
        .send(WsMessage::Text("tls".to_owned()))
        .await
        .unwrap();
    wait_for(&log, |event| {
        matches!(event, WsEvent::Frame { direction: WsDirection::Received, frame_type: WsFrameType::Text, preview, .. } if preview == "tls")
    })
    .await;
    connection.close(Some(1000), None).await.unwrap();
}
