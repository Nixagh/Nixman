//! HTTP engine: request building, streaming response with spill-to-disk,
//! truncation limits, cancellation and error mapping.

pub mod events;

use std::{
    path::Path,
    sync::Arc,
    time::{Duration, Instant},
};

use encoding_rs::Encoding;
use futures_util::StreamExt;
use reqwest::{
    Method, Url,
    header::{CONTENT_TYPE, HeaderName, HeaderValue},
    redirect::Policy,
};
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;

use crate::{
    error::{CoreError, CoreResult},
    model::{
        BodyKind, HeaderEntry, RequestBody, RequestSpec, ResponseBody, ResponseEnvelope,
        ResponseHeader, Timings,
    },
};

pub use events::HttpEvent;

/// Callback used to stream progress events; the Tauri layer forwards them to a
/// `Channel`, the CLI can print them or ignore.
pub type EventSink = Arc<dyn Fn(HttpEvent) + Send + Sync>;

const DEFAULT_MAX_RESPONSE_BYTES: u64 = 50 * 1024 * 1024;
const DEFAULT_PREVIEW_BYTES: usize = 256 * 1024;

pub struct HttpEngine {
    client: reqwest::Client,
    max_response_bytes: u64,
    preview_bytes: usize,
}

impl HttpEngine {
    pub fn new(max_response_bytes: u64, preview_bytes: usize) -> CoreResult<Self> {
        let client = reqwest::Client::builder()
            .user_agent(format!("Nixman/{}", crate::VERSION))
            .redirect(Policy::limited(10))
            // M2 has no proxy settings yet; ignore system proxy env so local
            // requests are not routed through an unrelated corporate proxy.
            .no_proxy()
            .build()
            .map_err(|err| CoreError::Internal(format!("failed to build HTTP client: {err}")))?;

        Ok(Self {
            client,
            max_response_bytes: max_response_bytes.max(1),
            preview_bytes: preview_bytes.max(1024),
        })
    }

    pub fn with_defaults() -> CoreResult<Self> {
        Self::new(DEFAULT_MAX_RESPONSE_BYTES, DEFAULT_PREVIEW_BYTES)
    }
}

pub fn validate_request_id(request_id: &str) -> CoreResult<()> {
    let valid = !request_id.is_empty()
        && request_id.len() <= 64
        && request_id
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_');

    if valid {
        Ok(())
    } else {
        Err(CoreError::Validation("invalid request id".to_owned()))
    }
}

/// Send an HTTP request, streaming the body into `output_path`.
pub async fn send_request(
    engine: &HttpEngine,
    request_id: &str,
    spec: &RequestSpec,
    cancel: CancellationToken,
    output_path: &Path,
    on_event: EventSink,
) -> CoreResult<ResponseEnvelope> {
    validate_request_id(request_id)?;
    let builder = build_request(engine, spec)?;

    on_event(HttpEvent::Started);
    let started = Instant::now();

    let response = tokio::select! {
        _ = cancel.cancelled() => return Err(CoreError::Cancelled),
        result = builder.send() => result.map_err(map_reqwest_error)?,
    };

    let ttfb = started.elapsed();
    let status = response.status();
    let status_text = status.canonical_reason().unwrap_or_default().to_owned();
    let http_version = version_label(response.version()).to_owned();
    let final_url = response.url().to_string();
    let response_headers: Vec<ResponseHeader> = response
        .headers()
        .iter()
        .map(|(name, value)| ResponseHeader {
            key: name.as_str().to_owned(),
            value: header_value(value),
        })
        .collect();
    let (mime_type, charset) = content_type_parts(response.headers());

    on_event(HttpEvent::ResponseHeaders {
        status: status.as_u16(),
        status_text: status_text.clone(),
        headers: response_headers.clone(),
        ttfb_ms: elapsed_ms(ttfb),
    });

    if let Some(parent) = output_path.parent()
        && let Err(err) = tokio::fs::create_dir_all(parent).await
    {
        return Err(CoreError::Io(format!(
            "cannot create response directory {}: {err}",
            parent.display()
        )));
    }

    let mut file = tokio::fs::File::create(output_path).await.map_err(|err| {
        CoreError::Io(format!(
            "cannot create response temp file {}: {err}",
            output_path.display()
        ))
    })?;

    let mut stream = response.bytes_stream();
    let mut total: u64 = 0;
    let mut preview: Vec<u8> = Vec::with_capacity(engine.preview_bytes.min(64 * 1024));
    let mut truncated = false;
    let mut last_progress = Instant::now();

    loop {
        let next = tokio::select! {
            _ = cancel.cancelled() => {
                drop(file);
                remove_quietly(output_path).await;
                return Err(CoreError::Cancelled);
            }
            next = stream.next() => next,
        };

        let Some(chunk) = next else {
            break;
        };

        let chunk = match chunk {
            Ok(chunk) => chunk,
            Err(err) => {
                drop(file);
                remove_quietly(output_path).await;
                return Err(map_reqwest_error(err));
            }
        };

        let remaining = engine.max_response_bytes.saturating_sub(total);
        if chunk.len() as u64 > remaining {
            if remaining > 0 {
                let slice = &chunk[..remaining as usize];
                if let Err(err) = file.write_all(slice).await {
                    drop(file);
                    remove_quietly(output_path).await;
                    return Err(CoreError::Io(format!("cannot write response body: {err}")));
                }
                append_preview(&mut preview, engine.preview_bytes, slice);
                total += remaining;
            }
            truncated = true;
            break;
        }

        if let Err(err) = file.write_all(&chunk).await {
            drop(file);
            remove_quietly(output_path).await;
            return Err(CoreError::Io(format!("cannot write response body: {err}")));
        }

        total += chunk.len() as u64;
        append_preview(&mut preview, engine.preview_bytes, &chunk);

        if last_progress.elapsed() >= Duration::from_millis(100) {
            on_event(HttpEvent::Progress {
                downloaded_bytes: u32_from_u64(total),
                elapsed_ms: elapsed_ms(started.elapsed()),
            });
            last_progress = Instant::now();
        }
    }

    if let Err(err) = file.flush().await {
        drop(file);
        remove_quietly(output_path).await;
        return Err(CoreError::Io(format!("cannot flush response body: {err}")));
    }
    drop(file);

    on_event(HttpEvent::Progress {
        downloaded_bytes: u32_from_u64(total),
        elapsed_ms: elapsed_ms(started.elapsed()),
    });

    let total_time = started.elapsed();
    let kind = classify_body(mime_type.as_deref(), &preview, total);
    let preview_text = if kind == BodyKind::Text {
        Some(decode_text(&preview, charset.as_deref()))
    } else {
        None
    };

    Ok(ResponseEnvelope {
        request_id: request_id.to_owned(),
        status: status.as_u16(),
        status_text,
        http_version,
        headers: response_headers,
        final_url,
        timings: Timings {
            ttfb_ms: elapsed_ms(ttfb),
            download_ms: elapsed_ms(total_time.saturating_sub(ttfb)),
            total_ms: elapsed_ms(total_time),
        },
        body: ResponseBody {
            size_bytes: u32_from_u64(total),
            preview_bytes: preview.len() as u32,
            truncated,
            kind,
            mime: mime_type,
            charset,
            preview_text,
        },
    })
}

fn build_request(engine: &HttpEngine, spec: &RequestSpec) -> CoreResult<reqwest::RequestBuilder> {
    let method = Method::from_bytes(spec.method.to_uppercase().as_bytes())
        .map_err(|_| CoreError::Validation(format!("unsupported method '{}'", spec.method)))?;

    if !matches!(
        method,
        Method::GET
            | Method::POST
            | Method::PUT
            | Method::PATCH
            | Method::DELETE
            | Method::HEAD
            | Method::OPTIONS
    ) {
        return Err(CoreError::Validation(format!(
            "unsupported method '{}'",
            spec.method
        )));
    }

    let mut url = Url::parse(spec.url.trim())
        .map_err(|err| CoreError::Validation(format!("invalid URL: {err}")))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(CoreError::Validation(
            "only http:// and https:// URLs are supported".to_owned(),
        ));
    }

    let query_entries: Vec<&HeaderEntry> = spec
        .query
        .iter()
        .filter(|entry| entry.enabled && !entry.key.trim().is_empty())
        .collect();
    if !query_entries.is_empty() {
        let mut pairs = url.query_pairs_mut();
        for entry in query_entries {
            pairs.append_pair(entry.key.trim(), &entry.value);
        }
        pairs.finish();
    }

    if spec.timeout_ms != 0 && !(1_000..=600_000).contains(&spec.timeout_ms) {
        return Err(CoreError::Validation(
            "timeout must be 0 (disabled) or between 1000 and 600000 ms".to_owned(),
        ));
    }
    let mut builder = engine.client.request(method, url);
    let mut has_content_type = false;

    for header in spec
        .headers
        .iter()
        .filter(|header| header.enabled && !header.key.trim().is_empty())
    {
        if header.key.trim().eq_ignore_ascii_case("content-type") {
            has_content_type = true;
        }
        let name = HeaderName::from_bytes(header.key.trim().as_bytes())
            .map_err(|_| CoreError::Validation(format!("invalid header name '{}'", header.key)))?;
        let value = HeaderValue::from_str(&header.value).map_err(|_| {
            CoreError::Validation(format!("invalid value for header '{}'", header.key))
        })?;
        builder = builder.header(name, value);
    }

    if spec.timeout_ms > 0 {
        builder = builder.timeout(Duration::from_millis(u64::from(spec.timeout_ms)));
    }

    if let RequestBody::Raw { content } = &spec.body
        && !content.is_empty()
    {
        if !has_content_type {
            let content_type = if looks_like_json(content) {
                "application/json"
            } else {
                "text/plain; charset=utf-8"
            };
            builder = builder.header(CONTENT_TYPE, content_type);
        }
        builder = builder.body(content.clone());
    }

    Ok(builder)
}

fn looks_like_json(content: &str) -> bool {
    let trimmed = content.trim_start();
    (trimmed.starts_with('{') || trimmed.starts_with('['))
        && serde_json::from_str::<serde_json::Value>(content).is_ok()
}

fn classify_body(mime_type: Option<&str>, preview: &[u8], total: u64) -> BodyKind {
    if total == 0 {
        return BodyKind::Empty;
    }

    let mime_type = mime_type.unwrap_or_default();
    let text_hint = mime_type.starts_with("text/")
        || mime_type.contains("json")
        || mime_type.contains("xml")
        || mime_type.contains("javascript")
        || mime_type.contains("x-www-form-urlencoded")
        || mime_type.contains("graphql");

    if text_hint {
        return BodyKind::Text;
    }
    if mime_type.starts_with("image/") {
        return BodyKind::Binary;
    }

    if preview.contains(&0) || std::str::from_utf8(preview).is_err() {
        BodyKind::Binary
    } else {
        BodyKind::Text
    }
}

/// Decode bytes using an explicit charset, BOM, or UTF-8 lossy as a fallback.
pub fn decode_text(bytes: &[u8], charset: Option<&str>) -> String {
    if let Some(label) = charset
        && let Some(encoding) = Encoding::for_label(label.as_bytes())
    {
        let (text, _, _) = encoding.decode(bytes);
        return text.into_owned();
    }

    if let Some((encoding, bom_len)) = Encoding::for_bom(bytes) {
        let (text, _, _) = encoding.decode(&bytes[bom_len..]);
        return text.into_owned();
    }

    String::from_utf8_lossy(bytes).into_owned()
}

fn content_type_parts(headers: &reqwest::header::HeaderMap) -> (Option<String>, Option<String>) {
    let Some(raw) = headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
    else {
        return (None, None);
    };

    match raw.parse::<mime::Mime>() {
        Ok(parsed) => {
            let charset = parsed
                .get_param(mime::CHARSET)
                .map(|param| param.as_str().to_ascii_lowercase());
            (Some(parsed.essence_str().to_owned()), charset)
        }
        Err(_) => {
            let essence = raw
                .split(';')
                .next()
                .unwrap_or(raw)
                .trim()
                .to_ascii_lowercase();
            (Some(essence), None)
        }
    }
}

fn append_preview(preview: &mut Vec<u8>, cap: usize, bytes: &[u8]) {
    if preview.len() >= cap {
        return;
    }
    let take = (cap - preview.len()).min(bytes.len());
    preview.extend_from_slice(&bytes[..take]);
}

fn map_reqwest_error(err: reqwest::Error) -> CoreError {
    if err.is_timeout() {
        return CoreError::Timeout;
    }
    if err.is_builder() {
        return CoreError::HttpBuild(err.to_string());
    }
    if err.is_connect() {
        let message = err.to_string().to_ascii_lowercase();
        if message.contains("certificate")
            || message.contains("tls")
            || message.contains("ssl")
            || message.contains("handshake")
        {
            return CoreError::Tls(err.to_string());
        }
        return CoreError::Network(err.to_string());
    }
    CoreError::Network(err.to_string())
}

fn version_label(version: reqwest::Version) -> &'static str {
    match version {
        reqwest::Version::HTTP_09 => "HTTP/0.9",
        reqwest::Version::HTTP_10 => "HTTP/1.0",
        reqwest::Version::HTTP_11 => "HTTP/1.1",
        reqwest::Version::HTTP_2 => "HTTP/2",
        reqwest::Version::HTTP_3 => "HTTP/3",
        _ => "HTTP",
    }
}

fn header_value(value: &HeaderValue) -> String {
    value
        .to_str()
        .map(str::to_owned)
        .unwrap_or_else(|_| String::from_utf8_lossy(value.as_bytes()).into_owned())
}

fn elapsed_ms(duration: Duration) -> u32 {
    duration.as_millis().min(u128::from(u32::MAX)) as u32
}

fn u32_from_u64(value: u64) -> u32 {
    value.min(u64::from(u32::MAX)) as u32
}

async fn remove_quietly(path: &Path) {
    if let Err(err) = tokio::fs::remove_file(path).await
        && err.kind() != std::io::ErrorKind::NotFound
    {
        tracing::debug!(path = %path.display(), error = %err, "failed to remove temp response");
    }
}
