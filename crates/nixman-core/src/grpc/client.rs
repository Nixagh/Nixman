//! Dynamic gRPC transport for unary and server-streaming methods.
//!
//! A gRPC status other than OK is the server's answer, so it comes back as a
//! result the response pane can render, not as an IPC failure. Connect, deadline
//! and cancellation problems stay `CoreError`s. A call that never received
//! response headers and reports UNAVAILABLE is a transport failure, which is how
//! the HTTP and WebSocket clients treat the same situation.

use std::collections::HashMap;
use std::error::Error as _;
use std::sync::Arc;
use std::time::{Duration, Instant};

use bytes::{Buf as _, BufMut as _};
use http::uri::PathAndQuery;
use prost_reflect::MethodDescriptor;
use tokio::time::timeout;
use tokio_util::sync::CancellationToken;
use tonic::client::Grpc;
use tonic::codec::{Codec, DecodeBuf, Decoder, EncodeBuf, Encoder};
use tonic::metadata::{AsciiMetadataKey, AsciiMetadataValue, KeyAndValueRef, MetadataMap};
use tonic::transport::{Channel, ClientTlsConfig, Endpoint};
use tonic::{Code, Request, Status};
use url::Url;

use crate::error::{CoreError, CoreResult};
use crate::grpc::events::{
    CONNECT_TIMEOUT_MS, GrpcCallResult, GrpcCallSpec, GrpcEvent, MAX_DEADLINE_MS,
    MAX_MESSAGE_BYTES, MAX_METADATA_ENTRIES, MAX_STREAM_BYTES, MAX_STREAM_MESSAGES,
    MIN_DEADLINE_MS,
};
use crate::grpc::proto::{CompiledProtos, decode_bytes_to_json, method_kind};
use crate::model::{GrpcMethodKind, HeaderEntry, ResponseHeader};
use crate::tls::NoCertificateVerification;
use crate::vars::resolve_template;

pub type GrpcEventSink = Arc<dyn Fn(GrpcEvent) + Send + Sync>;

const CODE_NAMES: [&str; 17] = [
    "OK",
    "CANCELLED",
    "UNKNOWN",
    "INVALID_ARGUMENT",
    "DEADLINE_EXCEEDED",
    "NOT_FOUND",
    "ALREADY_EXISTS",
    "PERMISSION_DENIED",
    "RESOURCE_EXHAUSTED",
    "FAILED_PRECONDITION",
    "ABORTED",
    "OUT_OF_RANGE",
    "UNIMPLEMENTED",
    "INTERNAL",
    "UNAVAILABLE",
    "DATA_LOSS",
    "UNAUTHENTICATED",
];

const RESERVED_METADATA: [&str; 6] = [
    "te",
    "content-type",
    "grpc-timeout",
    "grpc-status",
    "grpc-message",
    "host",
];

const MESSAGE_JSON_PREVIEW_BYTES: usize = 1024 * 1024;
const MAX_DISPLAYED_HEADERS: usize = 200;

/// Encodes and decodes raw protobuf payloads so no generated Rust type is needed.
#[derive(Debug, Clone, Copy, Default)]
pub struct BytesCodec;

impl Codec for BytesCodec {
    type Encode = Vec<u8>;
    type Decode = Vec<u8>;
    type Encoder = BytesEncoder;
    type Decoder = BytesDecoder;

    fn encoder(&mut self) -> Self::Encoder {
        BytesEncoder
    }

    fn decoder(&mut self) -> Self::Decoder {
        BytesDecoder
    }
}

pub struct BytesEncoder;

impl Encoder for BytesEncoder {
    type Item = Vec<u8>;
    type Error = Status;

    fn encode(&mut self, item: Vec<u8>, dst: &mut EncodeBuf<'_>) -> Result<(), Status> {
        dst.put_slice(&item);
        Ok(())
    }
}

pub struct BytesDecoder;

impl Decoder for BytesDecoder {
    type Item = Vec<u8>;
    type Error = Status;

    fn decode(&mut self, src: &mut DecodeBuf<'_>) -> Result<Option<Vec<u8>>, Status> {
        Ok(Some(src.copy_to_bytes(src.remaining()).to_vec()))
    }
}

pub async fn invoke(
    compiled: &CompiledProtos,
    mut spec: GrpcCallSpec,
    variables: &[HeaderEntry],
    cancel: CancellationToken,
    sink: GrpcEventSink,
) -> CoreResult<GrpcCallResult> {
    resolve_spec(&mut spec, variables);
    validate_spec(&spec)?;
    let method = compiled.find_method(&spec.service, &spec.method)?;
    let kind = method_kind(&method);
    if !matches!(
        kind,
        GrpcMethodKind::Unary | GrpcMethodKind::ServerStreaming
    ) {
        return Err(CoreError::Validation(format!(
            "gRPC method '{}.{}' uses {kind:?}; Nixman sends unary and server-streaming calls only",
            spec.service, spec.method
        )));
    }
    let request_bytes = compiled.encode_request_json(&spec.service, &spec.method, &spec.message)?;
    if request_bytes.len() > MAX_MESSAGE_BYTES {
        return Err(CoreError::Validation(format!(
            "gRPC request message exceeds the {MAX_MESSAGE_BYTES} byte limit"
        )));
    }

    let deadline = Duration::from_millis(u64::from(spec.deadline_ms));
    let started = Instant::now();
    let outcome = race(
        &cancel,
        timeout(
            deadline,
            drive(
                &spec,
                &method,
                kind,
                request_bytes,
                deadline,
                &cancel,
                &sink,
            ),
        ),
    )
    .await?;
    let mut result = match outcome {
        Err(_elapsed) => return Err(CoreError::Timeout),
        Ok(result) => result?,
    };
    result.duration_ms = elapsed_ms(started);
    Ok(result)
}

async fn drive(
    spec: &GrpcCallSpec,
    method: &MethodDescriptor,
    kind: GrpcMethodKind,
    request_bytes: Vec<u8>,
    deadline: Duration,
    cancel: &CancellationToken,
    sink: &GrpcEventSink,
) -> CoreResult<GrpcCallResult> {
    // Building the request first keeps a bad metadata key from opening a connection.
    let mut request = Request::new(request_bytes);
    request.set_timeout(deadline);
    apply_metadata(request.metadata_mut(), &spec.metadata)?;

    let channel = connect(spec, cancel).await?;
    let mut grpc = Grpc::new(channel)
        .max_decoding_message_size(MAX_MESSAGE_BYTES)
        .max_encoding_message_size(MAX_MESSAGE_BYTES);
    // A tonic channel is a tower buffer that aborts if it is called without a reserved
    // permit, and `Grpc::streaming` never reserves one itself.
    race(cancel, grpc.ready())
        .await?
        .map_err(|error| transport_error(&error))?;
    let path = method_path(method)?;

    // Unary calls ride the streaming path on purpose: `Grpc::unary` merges trailers
    // into the response headers, and the response pane shows both separately.
    let call_outcome = race(cancel, grpc.server_streaming(request, path, BytesCodec)).await?;
    let (mut stream, mut call) = match call_outcome {
        Ok(response) => {
            let headers = header_list(response.metadata());
            sink(GrpcEvent::ResponseHeaders {
                headers: headers.clone(),
            });
            let call = empty_call(kind, headers);
            (response.into_inner(), call)
        }
        // A server that answers with trailers only never sends response headers, so this
        // is the usual shape of a failed unary call. UNAVAILABLE without any headers is
        // the transport failing instead, which stays an error.
        Err(status) if status.code() == Code::Unavailable => {
            return Err(CoreError::Network(status.to_string()));
        }
        Err(status) => {
            let mut call = empty_call(kind, Vec::new());
            apply_status(&mut call, &status);
            sink(trailers_event(&call));
            return Ok(call);
        }
    };

    let mut wire_bytes = 0usize;
    loop {
        if kind == GrpcMethodKind::Unary && call.message_count >= 1 {
            break;
        }
        match race(cancel, stream.message()).await? {
            Ok(Some(bytes)) => {
                if call.message_count as usize >= MAX_STREAM_MESSAGES
                    || wire_bytes + bytes.len() > MAX_STREAM_BYTES
                {
                    call.truncated = true;
                    sink(GrpcEvent::Error {
                        code: "STREAM_LIMIT".to_owned(),
                        message: format!(
                            "gRPC stream reached the {MAX_STREAM_MESSAGES} message / {MAX_STREAM_BYTES} byte cap; further messages are not recorded"
                        ),
                        retryable: false,
                    });
                    break;
                }
                wire_bytes += bytes.len();
                let json = decode_bytes_to_json(&method.output(), &bytes)?;
                let preview = truncate_str(&json, MESSAGE_JSON_PREVIEW_BYTES).to_owned();
                let truncated = preview.len() < json.len();
                sink(GrpcEvent::Message {
                    seq: call.message_count,
                    json: preview,
                    size_bytes: bytes.len().min(u32::MAX as usize) as u32,
                    truncated,
                });
                call.message_count += 1;
                call.total_bytes = wire_bytes.min(u32::MAX as usize) as u32;
            }
            Ok(None) => break,
            // The server answered, so a non-OK status mid-stream is reported as data.
            Err(status) => {
                apply_status(&mut call, &status);
                sink(trailers_event(&call));
                return Ok(call);
            }
        }
    }

    match race(cancel, stream.trailers()).await {
        Ok(Ok(Some(trailers))) => call.trailers = header_list(&trailers),
        // A unary reply that fails afterwards has its status only in the trailer block, and
        // tonic hands that back as an error instead of headers. Dropping it would report OK.
        Ok(Err(status)) => apply_status(&mut call, &status),
        _ => {}
    }
    sink(trailers_event(&call));
    Ok(call)
}

async fn connect(spec: &GrpcCallSpec, cancel: &CancellationToken) -> CoreResult<Channel> {
    let (origin, tls) = endpoint_target(&spec.url)?;
    let mut endpoint = Endpoint::from_shared(origin)
        .map_err(|error| CoreError::Validation(error.to_string()))?
        .connect_timeout(Duration::from_millis(u64::from(CONNECT_TIMEOUT_MS)));
    if tls {
        let config = ClientTlsConfig::new();
        endpoint = if spec.verify_tls {
            endpoint.tls_config(config.with_webpki_roots())
        } else {
            endpoint.tls_config_with_verifier(config, Arc::new(NoCertificateVerification))
        }
        .map_err(|error| CoreError::Tls(error.to_string()))?;
    }
    race(cancel, endpoint.connect())
        .await?
        .map_err(|error| transport_error(&error))
}

/// Tonic labels every connect failure "transport error" and keeps the reason in the
/// source chain, so the chain has to be walked before the message says anything the user
/// can act on. A rejected certificate is reported as a TLS problem because that is the
/// one the user can fix in the request pane.
fn transport_error(error: &tonic::transport::Error) -> CoreError {
    let mut parts = vec![error.to_string()];
    let mut source = error.source();
    while let Some(next) = source {
        parts.push(next.to_string());
        if parts.len() >= 4 {
            break;
        }
        source = next.source();
    }
    let text = parts.join(": ");
    let lower = text.to_ascii_lowercase();
    if lower.contains("tls") || lower.contains("certificate") {
        CoreError::Tls(text)
    } else {
        CoreError::Network(text)
    }
}

async fn race<F: std::future::Future>(
    cancel: &CancellationToken,
    future: F,
) -> CoreResult<F::Output> {
    tokio::select! {
        biased;
        _ = cancel.cancelled() => Err(CoreError::Cancelled),
        value = future => Ok(value),
    }
}

fn resolve_spec(spec: &mut GrpcCallSpec, variables: &[HeaderEntry]) {
    let values: HashMap<String, String> = variables
        .iter()
        .filter(|entry| entry.enabled && !entry.key.trim().is_empty())
        .map(|entry| (entry.key.trim().to_owned(), entry.value.clone()))
        .collect();
    spec.url = resolve_template(&spec.url, &values).0;
    spec.message = resolve_template(&spec.message, &values).0;
    for entry in spec.metadata.iter_mut().filter(|entry| entry.enabled) {
        entry.key = resolve_template(&entry.key, &values).0;
        entry.value = resolve_template(&entry.value, &values).0;
    }
}

fn validate_spec(spec: &GrpcCallSpec) -> CoreResult<()> {
    if !(MIN_DEADLINE_MS..=MAX_DEADLINE_MS).contains(&spec.deadline_ms) {
        return Err(CoreError::Validation(format!(
            "gRPC deadline must be between {MIN_DEADLINE_MS} and {MAX_DEADLINE_MS} ms"
        )));
    }
    let enabled = spec
        .metadata
        .iter()
        .filter(|entry| entry.enabled && !entry.key.trim().is_empty())
        .count();
    if enabled > MAX_METADATA_ENTRIES {
        return Err(CoreError::Validation(format!(
            "gRPC metadata exceeds the {MAX_METADATA_ENTRIES} entry limit"
        )));
    }
    endpoint_target(&spec.url)?;
    Ok(())
}

fn endpoint_target(raw_url: &str) -> CoreResult<(String, bool)> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return Err(CoreError::Validation("gRPC URL is required".to_owned()));
    }
    let url = Url::parse(trimmed)
        .map_err(|error| CoreError::Validation(format!("invalid gRPC URL: {error}")))?;
    let tls = match url.scheme() {
        "http" => false,
        "https" => true,
        other => {
            return Err(CoreError::Validation(format!(
                "gRPC URL must use http:// or https://, got '{other}'"
            )));
        }
    };
    let host = url
        .host_str()
        .ok_or_else(|| CoreError::Validation("gRPC URL must include a host".to_owned()))?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err(CoreError::Validation(
            "gRPC URL must not carry credentials; use metadata".to_owned(),
        ));
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err(CoreError::Validation(
            "gRPC URL must be the server origin without a query or fragment".to_owned(),
        ));
    }
    if !url.path().trim_matches('/').is_empty() {
        return Err(CoreError::Validation(
            "gRPC URL must be the server origin; the method path comes from the protos".to_owned(),
        ));
    }
    let port = url
        .port_or_known_default()
        .unwrap_or(if tls { 443 } else { 80 });
    let authority = if host.contains(':') {
        format!("[{host}]")
    } else {
        host.to_owned()
    };
    let scheme = if tls { "https" } else { "http" };
    Ok((format!("{scheme}://{authority}:{port}"), tls))
}

/// The wire path is `/package.Service/Method`. `MethodDescriptor::full_name` joins with
/// dots, which is the descriptor name and not what a gRPC server routes on.
fn method_path(method: &MethodDescriptor) -> CoreResult<PathAndQuery> {
    format!("/{}/{}", method.parent_service().full_name(), method.name())
        .parse::<PathAndQuery>()
        .map_err(|error| CoreError::Validation(format!("invalid gRPC method path: {error}")))
}

fn apply_metadata(map: &mut MetadataMap, entries: &[HeaderEntry]) -> CoreResult<()> {
    for entry in entries
        .iter()
        .filter(|entry| entry.enabled && !entry.key.trim().is_empty())
    {
        let key = entry.key.trim().to_ascii_lowercase();
        if key.ends_with("-bin") {
            return Err(CoreError::Validation(format!(
                "gRPC metadata key '{key}' is binary; '-bin' metadata is not supported yet"
            )));
        }
        if RESERVED_METADATA.contains(&key.as_str()) {
            return Err(CoreError::Validation(format!(
                "gRPC metadata key '{key}' is managed by the client"
            )));
        }
        let name = AsciiMetadataKey::from_bytes(key.as_bytes()).map_err(|_| {
            CoreError::Validation(format!("invalid gRPC metadata key '{}'", entry.key))
        })?;
        // Tonic's ASCII value parser accepts any header-safe byte, so the printable
        // range gRPC requires has to be checked here or the server rejects the call.
        if !entry.value.bytes().all(|byte| (0x20..0x7f).contains(&byte)) {
            return Err(CoreError::Validation(format!(
                "gRPC metadata value for '{}' must be printable ASCII",
                entry.key
            )));
        }
        let value = entry.value.parse::<AsciiMetadataValue>().map_err(|_| {
            CoreError::Validation(format!(
                "gRPC metadata value for '{}' must be printable ASCII",
                entry.key
            ))
        })?;
        map.insert(name, value);
    }
    Ok(())
}

fn header_list(map: &MetadataMap) -> Vec<ResponseHeader> {
    map.iter()
        .take(MAX_DISPLAYED_HEADERS)
        .map(|entry| match entry {
            KeyAndValueRef::Ascii(key, value) => ResponseHeader {
                key: key.to_string(),
                value: match value.to_str() {
                    Ok(text) => text.to_owned(),
                    Err(_) => format!("<{} bytes unprintable>", value.len()),
                },
            },
            KeyAndValueRef::Binary(key, value) => ResponseHeader {
                key: key.to_string(),
                value: format!("<{} bytes binary>", value.as_encoded_bytes().len()),
            },
        })
        .collect()
}

fn empty_call(kind: GrpcMethodKind, headers: Vec<ResponseHeader>) -> GrpcCallResult {
    GrpcCallResult {
        code: 0,
        status: "OK".to_owned(),
        status_message: String::new(),
        message_count: 0,
        total_bytes: 0,
        duration_ms: 0,
        streaming: kind,
        headers,
        trailers: Vec::new(),
        truncated: false,
    }
}

fn apply_status(call: &mut GrpcCallResult, status: &Status) {
    let code = status.code() as u32;
    call.code = code;
    call.status = code_name(code).to_owned();
    call.status_message = status.message().to_owned();
    call.trailers = header_list(status.metadata());
}

fn trailers_event(call: &GrpcCallResult) -> GrpcEvent {
    GrpcEvent::Trailers {
        code: call.code,
        status: call.status.clone(),
        message: call.status_message.clone(),
        trailers: call.trailers.clone(),
    }
}

fn code_name(code: u32) -> &'static str {
    CODE_NAMES.get(code as usize).copied().unwrap_or("UNKNOWN")
}

fn truncate_str(value: &str, max_bytes: usize) -> &str {
    if value.len() <= max_bytes {
        return value;
    }
    let mut end = max_bytes;
    while end > 0 && !value.is_char_boundary(end) {
        end -= 1;
    }
    &value[..end]
}

fn elapsed_ms(started: Instant) -> u32 {
    started
        .elapsed()
        .as_millis()
        .min(u128::from(u32::MAX))
        .try_into()
        .unwrap_or(u32::MAX)
}
