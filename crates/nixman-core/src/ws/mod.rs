pub mod events;

use std::{
    sync::{
        Arc,
        atomic::{AtomicU8, Ordering},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use futures_util::{SinkExt, StreamExt};
use reqwest::header::{HeaderName, HeaderValue};
use rustls::RootCertStore;
use tokio::{
    sync::{Notify, mpsc},
    time::{Instant, timeout},
};
use tokio_tungstenite::{
    Connector,
    tungstenite::{
        client::IntoClientRequest,
        handshake::client::Request,
        protocol::{CloseFrame, Message, WebSocketConfig, frame::coding::CloseCode},
    },
};
use tokio_util::sync::CancellationToken;
use url::Url;

use crate::{
    error::{CoreError, CoreResult},
    model::HeaderEntry,
    vars::{self, resolve_template},
};

pub use events::{
    MAX_FRAME_LOG, MAX_MESSAGE_BYTES, WsConnectSpec, WsConnectionState, WsDirection, WsEvent,
    WsFrameType, WsMessage,
};

pub type EventSink = Arc<dyn Fn(WsEvent) + Send + Sync>;

const STATE_OPEN: u8 = 1;
const STATE_CLOSING: u8 = 2;
const STATE_CLOSED: u8 = 3;
const TEXT_PREVIEW_BYTES: usize = 4 * 1024;
const BINARY_PREVIEW_BYTES: usize = 1024;

enum Command {
    Send(WsMessage, tokio::sync::oneshot::Sender<CoreResult<()>>),
    Close(Option<CloseFrame>),
}

pub struct WsHandle {
    commands: mpsc::Sender<Command>,
    cancel: CancellationToken,
    done: Arc<Notify>,
    state: Arc<AtomicU8>,
}

impl WsHandle {
    pub async fn send(&self, message: WsMessage) -> CoreResult<()> {
        if self.state.load(Ordering::Acquire) != STATE_OPEN {
            return Err(CoreError::Validation(
                "WebSocket connection is not open".to_owned(),
            ));
        }
        let size = match &message {
            WsMessage::Text(value) => value.len(),
            WsMessage::Binary(value) => value.len(),
        };
        if size > MAX_MESSAGE_BYTES {
            return Err(CoreError::Validation(format!(
                "WebSocket message exceeds the {MAX_MESSAGE_BYTES} byte limit"
            )));
        }
        let (acknowledge, delivered) = tokio::sync::oneshot::channel();
        self.commands
            .try_send(Command::Send(message, acknowledge))
            .map_err(|error| match error {
                tokio::sync::mpsc::error::TrySendError::Full(_) => CoreError::Validation(
                    "WebSocket send queue is full; retry after the connection drains".to_owned(),
                ),
                tokio::sync::mpsc::error::TrySendError::Closed(_) => {
                    CoreError::Network("WebSocket connection is closed".to_owned())
                }
            })?;
        delivered.await.map_err(|_| {
            CoreError::Network("WebSocket connection closed before delivery".to_owned())
        })?
    }

    pub async fn close(&self, code: Option<u16>, reason: Option<String>) -> CoreResult<()> {
        if self.state.load(Ordering::Acquire) == STATE_CLOSED {
            return Ok(());
        }
        let frame = code.map(|code| {
            if !valid_close_code(code) {
                return CloseFrame {
                    code: CloseCode::Bad(code),
                    reason: reason.unwrap_or_default().into(),
                };
            }
            CloseFrame {
                code: CloseCode::from(code),
                reason: reason.unwrap_or_default().into(),
            }
        });
        if let Some(frame) = &frame
            && (frame.reason.len() > 123 || !valid_close_code(frame.code.into()))
        {
            return Err(CoreError::Validation(
                "WebSocket close reason must be at most 123 bytes and use a valid close code"
                    .to_owned(),
            ));
        }
        self.state.store(STATE_CLOSING, Ordering::Release);
        let notified = self.done.notified();
        match self.commands.try_send(Command::Close(frame)) {
            Ok(()) => {}
            Err(tokio::sync::mpsc::error::TrySendError::Full(_)) => self.cancel.cancel(),
            Err(tokio::sync::mpsc::error::TrySendError::Closed(_)) => {
                return Err(CoreError::Network(
                    "WebSocket connection is closed".to_owned(),
                ));
            }
        }
        timeout(Duration::from_secs(3), notified)
            .await
            .map_err(|_| CoreError::Timeout)?;
        Ok(())
    }

    pub fn abort(&self) {
        self.cancel.cancel();
    }

    pub fn is_closed(&self) -> bool {
        self.state.load(Ordering::Acquire) == STATE_CLOSED
    }
}

impl Drop for WsHandle {
    fn drop(&mut self) {
        self.cancel.cancel();
    }
}

pub async fn connect(
    mut spec: WsConnectSpec,
    variables: &[HeaderEntry],
    sink: EventSink,
) -> CoreResult<WsHandle> {
    resolve_spec(&mut spec, variables);
    let request = build_request(&spec)?;
    sink(WsEvent::StateChanged {
        state: WsConnectionState::Connecting,
        subprotocol: None,
    });

    let connector = tls_connector(spec.verify_tls)?;
    let connect_timeout = Duration::from_millis(u64::from(spec.connect_timeout_ms));
    let mut config = WebSocketConfig::default();
    config.max_message_size = Some(MAX_MESSAGE_BYTES);
    config.max_frame_size = Some(MAX_MESSAGE_BYTES);
    let (stream, response) = timeout(
        connect_timeout,
        tokio_tungstenite::connect_async_tls_with_config(
            request,
            Some(config),
            true,
            Some(connector),
        ),
    )
    .await
    .map_err(|_| CoreError::Timeout)?
    .map_err(|error| {
        if matches!(error, tokio_tungstenite::tungstenite::Error::Tls(_)) {
            CoreError::Tls(error.to_string())
        } else {
            CoreError::Network(error.to_string())
        }
    })?;

    let subprotocol = response
        .headers()
        .get("sec-websocket-protocol")
        .and_then(|value| value.to_str().ok())
        .map(ToOwned::to_owned);
    let (commands, command_rx) = mpsc::channel(8);
    let cancel = CancellationToken::new();
    let done = Arc::new(Notify::new());
    let state = Arc::new(AtomicU8::new(STATE_OPEN));

    sink(WsEvent::StateChanged {
        state: WsConnectionState::Open,
        subprotocol,
    });

    let actor_sink = sink.clone();
    let actor_cancel = cancel.clone();
    let actor_done = done.clone();
    let actor_state = state.clone();
    tokio::spawn(async move {
        let (code, reason) = run_connection(
            stream,
            command_rx,
            actor_cancel,
            actor_state.clone(),
            actor_sink.clone(),
        )
        .await;
        actor_state.store(STATE_CLOSED, Ordering::Release);
        actor_done.notify_waiters();
        sink_closed(&actor_sink, code, reason);
    });

    Ok(WsHandle {
        commands,
        cancel,
        done,
        state,
    })
}

fn sink_closed(sink: &EventSink, code: u16, reason: String) {
    sink(WsEvent::StateChanged {
        state: WsConnectionState::Closed,
        subprotocol: None,
    });
    sink(WsEvent::Closed { code, reason });
}

fn resolve_spec(spec: &mut WsConnectSpec, variables: &[HeaderEntry]) {
    let values: std::collections::HashMap<String, String> = variables
        .iter()
        .filter(|entry| entry.enabled && !entry.key.trim().is_empty())
        .map(|entry| (entry.key.trim().to_owned(), entry.value.clone()))
        .collect();
    spec.url = vars::resolve_template(&spec.url, &values).0;
    for entry in spec.query.iter_mut().filter(|entry| entry.enabled) {
        entry.key = resolve_template(&entry.key, &values).0;
        entry.value = resolve_template(&entry.value, &values).0;
    }
    for header in spec.headers.iter_mut().filter(|header| header.enabled) {
        header.key = resolve_template(&header.key, &values).0;
        header.value = resolve_template(&header.value, &values).0;
    }
    for protocol in &mut spec.subprotocols {
        *protocol = resolve_template(protocol, &values).0;
    }
    for field in [
        &mut spec.auth.username,
        &mut spec.auth.password,
        &mut spec.auth.token,
        &mut spec.auth.key,
        &mut spec.auth.value,
    ]
    .into_iter()
    .flatten()
    {
        *field = resolve_template(field, &values).0;
    }
}

fn build_request(spec: &WsConnectSpec) -> CoreResult<Request> {
    if !(100..=60_000).contains(&spec.connect_timeout_ms) {
        return Err(CoreError::Validation(
            "WebSocket connect timeout must be between 100 and 60000 ms".to_owned(),
        ));
    }
    if spec.headers.len() > 200 {
        return Err(CoreError::Validation(
            "WebSocket exceeds the 200 header limit".to_owned(),
        ));
    }
    let mut url = Url::parse(spec.url.trim())
        .map_err(|error| CoreError::Validation(format!("invalid WebSocket URL: {error}")))?;
    if !matches!(url.scheme(), "ws" | "wss") {
        return Err(CoreError::Validation(
            "WebSocket URL must use ws:// or wss://".to_owned(),
        ));
    }
    if url.host_str().is_none() || url.fragment().is_some() {
        return Err(CoreError::Validation(
            "WebSocket URL must have a host and no fragment".to_owned(),
        ));
    }

    for entry in spec
        .query
        .iter()
        .filter(|entry| entry.enabled && !entry.key.trim().is_empty())
    {
        url.query_pairs_mut()
            .append_pair(entry.key.trim(), &entry.value);
    }
    if spec.auth.kind.eq_ignore_ascii_case("apikey")
        && spec.auth.location.as_deref() == Some("query")
        && let Some(key) = spec.auth.key.as_deref().filter(|key| !key.is_empty())
    {
        url.query_pairs_mut()
            .append_pair(key, spec.auth.value.as_deref().unwrap_or_default());
    }

    let mut request = url
        .as_str()
        .into_client_request()
        .map_err(|error| CoreError::HttpBuild(error.to_string()))?;
    let headers = request.headers_mut();
    for entry in &spec.headers {
        if !entry.enabled || entry.key.trim().is_empty() {
            continue;
        }
        let name = entry.key.trim().to_ascii_lowercase();
        if matches!(
            name.as_str(),
            "host"
                | "connection"
                | "upgrade"
                | "sec-websocket-key"
                | "sec-websocket-version"
                | "sec-websocket-protocol"
                | "sec-websocket-extensions"
        ) {
            return Err(CoreError::Validation(format!(
                "WebSocket header '{}' is managed by the client",
                entry.key.trim()
            )));
        }
        let name = HeaderName::from_bytes(entry.key.trim().as_bytes())
            .map_err(|_| CoreError::Validation(format!("invalid header name '{}'", entry.key)))?;
        let value = HeaderValue::from_str(&entry.value).map_err(|_| {
            CoreError::Validation(format!("invalid value for header '{}'", entry.key))
        })?;
        headers.append(name, value);
    }
    apply_auth(&spec.auth, headers)?;
    if !spec.subprotocols.is_empty() {
        if spec.subprotocols.len() > 20 {
            return Err(CoreError::Validation(
                "WebSocket supports at most 20 subprotocols".to_owned(),
            ));
        }
        for protocol in &spec.subprotocols {
            if protocol.trim().is_empty()
                || !protocol
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&byte))
            {
                return Err(CoreError::Validation(format!(
                    "invalid WebSocket subprotocol '{protocol}'"
                )));
            }
        }
        let value = spec.subprotocols.join(", ");
        headers.insert(
            "sec-websocket-protocol",
            HeaderValue::from_str(&value)
                .map_err(|_| CoreError::Validation("invalid WebSocket subprotocols".to_owned()))?,
        );
    }
    Ok(request)
}

fn apply_auth(
    auth: &crate::model::Auth,
    headers: &mut reqwest::header::HeaderMap,
) -> CoreResult<()> {
    let has = |name: &str| headers.contains_key(name);
    match auth.kind.trim().to_ascii_lowercase().as_str() {
        "basic" => {
            if has("authorization") {
                return Ok(());
            }
            let username = auth.username.as_deref().unwrap_or_default();
            let password = auth.password.as_deref().unwrap_or_default();
            let encoded = STANDARD.encode(format!("{username}:{password}"));
            headers.insert(
                "authorization",
                HeaderValue::from_str(&format!("Basic {encoded}")).map_err(|_| {
                    CoreError::Validation("invalid Basic auth credentials".to_owned())
                })?,
            );
        }
        "bearer" => {
            if !has("authorization")
                && let Some(token) = auth.token.as_deref().filter(|token| !token.is_empty())
            {
                headers.insert(
                    "authorization",
                    HeaderValue::from_str(&format!("Bearer {token}"))
                        .map_err(|_| CoreError::Validation("invalid Bearer token".to_owned()))?,
                );
            }
        }
        "apikey" if auth.location.as_deref() != Some("query") => {
            if let Some(key) = auth.key.as_deref().filter(|key| !key.is_empty())
                && !has(key)
            {
                let name = HeaderName::from_bytes(key.as_bytes())
                    .map_err(|_| CoreError::Validation("invalid API key header name".to_owned()))?;
                let value = HeaderValue::from_str(auth.value.as_deref().unwrap_or_default())
                    .map_err(|_| {
                        CoreError::Validation("invalid API key header value".to_owned())
                    })?;
                headers.insert(name, value);
            }
        }
        _ => {}
    }
    Ok(())
}

fn tls_connector(verify_tls: bool) -> CoreResult<Connector> {
    let config = if verify_tls {
        rustls::ClientConfig::builder()
            .with_root_certificates(RootCertStore {
                roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
            })
            .with_no_client_auth()
    } else {
        rustls::ClientConfig::builder()
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(NoCertificateVerification))
            .with_no_client_auth()
    };
    Ok(Connector::Rustls(Arc::new(config)))
}

#[derive(Debug)]
struct NoCertificateVerification;

impl rustls::client::danger::ServerCertVerifier for NoCertificateVerification {
    fn verify_server_cert(
        &self,
        _end_entity: &rustls::pki_types::CertificateDer<'_>,
        _intermediates: &[rustls::pki_types::CertificateDer<'_>],
        _server_name: &rustls::pki_types::ServerName<'_>,
        _ocsp_response: &[u8],
        _now: rustls::pki_types::UnixTime,
    ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(rustls::client::danger::ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &rustls::pki_types::CertificateDer<'_>,
        _dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _message: &[u8],
        _cert: &rustls::pki_types::CertificateDer<'_>,
        _dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }

    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        vec![
            rustls::SignatureScheme::RSA_PKCS1_SHA1,
            rustls::SignatureScheme::ECDSA_SHA1_Legacy,
            rustls::SignatureScheme::RSA_PKCS1_SHA256,
            rustls::SignatureScheme::ECDSA_NISTP256_SHA256,
            rustls::SignatureScheme::RSA_PKCS1_SHA384,
            rustls::SignatureScheme::ECDSA_NISTP384_SHA384,
            rustls::SignatureScheme::RSA_PKCS1_SHA512,
            rustls::SignatureScheme::ECDSA_NISTP521_SHA512,
            rustls::SignatureScheme::RSA_PSS_SHA256,
            rustls::SignatureScheme::RSA_PSS_SHA384,
            rustls::SignatureScheme::RSA_PSS_SHA512,
            rustls::SignatureScheme::ED25519,
        ]
    }
}

async fn run_connection<S>(
    stream: tokio_tungstenite::WebSocketStream<S>,
    mut commands: mpsc::Receiver<Command>,
    cancel: CancellationToken,
    state: Arc<AtomicU8>,
    sink: EventSink,
) -> (u16, String)
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
{
    let (mut writer, mut reader) = stream.split();
    let mut close_deadline: Option<Instant> = None;
    let mut logged_frames = 0usize;
    let mut limit_warned = false;

    loop {
        tokio::select! {
            biased;
            _ = cancel.cancelled() => {
                state.store(STATE_CLOSED, Ordering::Release);
                return (1000, "connection cancelled".to_owned());
            }
            command = commands.recv() => {
                let Some(command) = command else {
                    state.store(STATE_CLOSED, Ordering::Release);
                    return (1006, "connection handle dropped".to_owned());
                };
                match command {
                    Command::Send(message, acknowledge) => {
                        let logged = frame_from_sent(&message);
                        let tungstenite_message = match message {
                            WsMessage::Text(value) => Message::Text(value.into()),
                            WsMessage::Binary(value) => Message::Binary(value.into()),
                        };
                        let result = tokio::select! {
                            biased;
                            _ = cancel.cancelled() => {
                                let _ = acknowledge.send(Err(CoreError::Cancelled));
                                state.store(STATE_CLOSED, Ordering::Release);
                                return (1000, "connection cancelled".to_owned());
                            }
                            result = writer.send(tungstenite_message) => result,
                        };
                        if let Err(error) = result {
                            let _ = acknowledge.send(Err(CoreError::Network(error.to_string())));
                            emit_error(&sink, CoreError::Network(error.to_string()));
                            state.store(STATE_CLOSED, Ordering::Release);
                            return (1006, error.to_string());
                        }
                        let flushed = tokio::select! {
                            biased;
                            _ = cancel.cancelled() => {
                                let _ = acknowledge.send(Err(CoreError::Cancelled));
                                state.store(STATE_CLOSED, Ordering::Release);
                                return (1000, "connection cancelled".to_owned());
                            }
                            result = writer.flush() => result,
                        };
                        if let Err(error) = flushed {
                            let _ = acknowledge.send(Err(CoreError::Network(error.to_string())));
                            emit_error(&sink, CoreError::Network(error.to_string()));
                            state.store(STATE_CLOSED, Ordering::Release);
                            return (1006, error.to_string());
                        }
                        let _ = acknowledge.send(Ok(()));
                        log_frame(&sink, WsDirection::Sent, logged, &mut logged_frames, &mut limit_warned);
                    }
                    Command::Close(frame) => {
                        if close_deadline.is_some() {
                            continue;
                        }
                        state.store(STATE_CLOSING, Ordering::Release);
                        sink(WsEvent::StateChanged { state: WsConnectionState::Closing, subprotocol: None });
                        let close_result = tokio::select! {
                            biased;
                            _ = cancel.cancelled() => {
                                state.store(STATE_CLOSED, Ordering::Release);
                                return (1000, "connection cancelled".to_owned());
                            }
                            result = writer.send(Message::Close(frame)) => result,
                        };
                        if let Err(error) = close_result {
                            emit_error(&sink, CoreError::Network(error.to_string()));
                            state.store(STATE_CLOSED, Ordering::Release);
                            return (1006, error.to_string());
                        }
                        tokio::select! {
                            biased;
                            _ = cancel.cancelled() => {}
                            result = writer.flush() => { let _ = result; },
                        };
                        close_deadline = Some(Instant::now() + Duration::from_secs(2));
                    }
                }
            }
            incoming = reader.next(), if close_deadline.is_none_or(|deadline| Instant::now() < deadline) => {
                let Some(incoming) = incoming else {
                    state.store(STATE_CLOSED, Ordering::Release);
                    return (1006, "server closed the connection without a close frame".to_owned());
                };
                match incoming {
                    Ok(Message::Close(frame)) => {
                        let code = frame.as_ref().map_or(1005, |frame| frame.code.into());
                        let reason = frame.as_ref().map_or_else(String::new, |frame| frame.reason.to_string());
                        log_frame(&sink, WsDirection::Received, LoggedFrame::Close { reason: reason.clone() }, &mut logged_frames, &mut limit_warned);
                        if close_deadline.is_none() {
                            tokio::select! {
                                biased;
                                _ = cancel.cancelled() => {}
                                result = writer.send(Message::Close(frame)) => { let _ = result; },
                            };
                        }
                        state.store(STATE_CLOSED, Ordering::Release);
                        return (code, reason);
                    }
                    Ok(message) => {
                        let logged = match &message {
                            Message::Text(value) => LoggedFrame::Text(value.to_string()),
                            Message::Binary(value) => LoggedFrame::Binary(value.to_vec()),
                            Message::Ping(value) => LoggedFrame::Ping(value.to_vec()),
                            Message::Pong(value) => LoggedFrame::Pong(value.to_vec()),
                            Message::Frame(_) => continue,
                            Message::Close(_) => unreachable!(),
                        };
                        log_frame(&sink, WsDirection::Received, logged, &mut logged_frames, &mut limit_warned);
                    }
                    Err(error) => {
                        let error = if matches!(error, tokio_tungstenite::tungstenite::Error::Capacity(_)) {
                            CoreError::Validation(format!("WebSocket message exceeds the {MAX_MESSAGE_BYTES} byte limit: {error}"))
                        } else {
                            CoreError::Network(error.to_string())
                        };
                        let reason = error_message(&error);
                        emit_error(&sink, error);
                        state.store(STATE_CLOSED, Ordering::Release);
                        return (1006, reason);
                    }
                }
            }
            _ = async {
                if let Some(deadline) = close_deadline {
                    tokio::time::sleep_until(deadline).await;
                } else {
                    std::future::pending::<()>().await;
                }
            }, if close_deadline.is_some() => {
                state.store(STATE_CLOSED, Ordering::Release);
                return (1000, "close handshake timed out".to_owned());
            }
        }
    }
}

enum LoggedFrame {
    Text(String),
    Binary(Vec<u8>),
    Ping(Vec<u8>),
    Pong(Vec<u8>),
    Close { reason: String },
}

fn frame_from_sent(message: &WsMessage) -> LoggedFrame {
    match message {
        WsMessage::Text(value) => LoggedFrame::Text(value.clone()),
        WsMessage::Binary(value) => LoggedFrame::Binary(value.clone()),
    }
}

fn log_frame(
    sink: &EventSink,
    direction: WsDirection,
    frame: LoggedFrame,
    count: &mut usize,
    limit_warned: &mut bool,
) {
    if *count >= MAX_FRAME_LOG {
        if !*limit_warned {
            *limit_warned = true;
            sink(WsEvent::Error {
                code: "FRAME_LIMIT".to_owned(),
                message: format!(
                    "WebSocket frame log reached {MAX_FRAME_LOG} frames; further frames are not recorded"
                ),
                retryable: false,
            });
        }
        return;
    }
    *count += 1;
    let (frame_type, size_bytes, preview, truncated) = match frame {
        LoggedFrame::Text(value) => {
            let size = value.len().min(u32::MAX as usize) as u32;
            let preview = truncate_string(&value, TEXT_PREVIEW_BYTES).to_owned();
            (
                WsFrameType::Text,
                size,
                preview,
                value.len() > TEXT_PREVIEW_BYTES,
            )
        }
        LoggedFrame::Binary(value) => {
            let size = value.len().min(u32::MAX as usize) as u32;
            let preview = STANDARD.encode(&value[..value.len().min(BINARY_PREVIEW_BYTES)]);
            (
                WsFrameType::Binary,
                size,
                preview,
                value.len() > BINARY_PREVIEW_BYTES,
            )
        }
        LoggedFrame::Ping(value) => {
            let size = value.len().min(u32::MAX as usize) as u32;
            (WsFrameType::Ping, size, STANDARD.encode(value), false)
        }
        LoggedFrame::Pong(value) => {
            let size = value.len().min(u32::MAX as usize) as u32;
            (WsFrameType::Pong, size, STANDARD.encode(value), false)
        }
        LoggedFrame::Close { reason } => (
            WsFrameType::Close,
            reason.len().min(u32::MAX as usize) as u32,
            reason,
            false,
        ),
    };
    sink(WsEvent::Frame {
        direction,
        frame_type,
        timestamp_ms: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as f64,
        size_bytes,
        preview,
        truncated,
    });
}

fn truncate_string(value: &str, max_bytes: usize) -> &str {
    if value.len() <= max_bytes {
        return value;
    }
    let mut end = max_bytes;
    while !value.is_char_boundary(end) {
        end -= 1;
    }
    &value[..end]
}

fn emit_error(sink: &EventSink, error: CoreError) {
    sink(WsEvent::Error {
        code: error.code().to_owned(),
        message: error.to_string(),
        retryable: error.retryable(),
    });
}

fn valid_close_code(code: u16) -> bool {
    matches!(
        code,
        1000 | 1001 | 1002 | 1003 | 1007 | 1008 | 1009 | 1010 | 1011 | 1012 | 1013 | 1014 | 3000
            ..=4999
    )
}

fn error_message(error: &CoreError) -> String {
    match error {
        CoreError::Network(message) | CoreError::Validation(message) => message.clone(),
        _ => error.to_string(),
    }
}
