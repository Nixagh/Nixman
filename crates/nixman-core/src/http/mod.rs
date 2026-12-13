//! HTTP engine: request building, streaming response with spill-to-disk,
//! truncation limits, cancellation and error mapping.

pub mod events;

use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use cookie_store::{CookieDomain, CookieExpiration};
use encoding_rs::Encoding;
use futures_util::StreamExt;
use reqwest::{
    Method, NoProxy, Url,
    header::{AUTHORIZATION, CONTENT_LENGTH, CONTENT_TYPE, HeaderName, HeaderValue, SET_COOKIE},
    multipart::{Form, Part},
    redirect::Policy,
};
use reqwest_cookie_store::{CookieStore, CookieStoreMutex, RawCookie};
use time::format_description::well_known::Rfc3339;
use tokio::io::AsyncWriteExt;
use tokio_util::{io::ReaderStream, sync::CancellationToken};

use crate::{
    error::{CoreError, CoreResult},
    model::{
        Auth, BodyKind, CookieInfo, HeaderEntry, NetworkOptions, RequestBody, RequestSpec,
        ResponseBody, ResponseCookie, ResponseEnvelope, ResponseHeader, Timings,
    },
};

pub use events::HttpEvent;

/// Callback used to stream progress events; the Tauri layer forwards them to a
/// `Channel`, the CLI can print them or ignore.
pub type EventSink = Arc<dyn Fn(HttpEvent) + Send + Sync>;

const DEFAULT_MAX_RESPONSE_BYTES: u64 = 50 * 1024 * 1024;
const DEFAULT_PREVIEW_BYTES: usize = 256 * 1024;
/// Live forwarding is a convenience view, not a second copy of the body, so it stays
/// bounded even when the response itself keeps going.
const LIVE_STREAM_MAX_BYTES: usize = 256 * 1024;
const LIVE_STREAM_FLUSH_BYTES: usize = 4 * 1024;
const LIVE_STREAM_FLUSH_INTERVAL: Duration = Duration::from_millis(100);

pub struct HttpEngine {
    clients: Mutex<HashMap<NetworkOptions, reqwest::Client>>,
    cookies: Arc<CookieStoreMutex>,
    cookie_path: Option<PathBuf>,
    max_response_bytes: u64,
    preview_bytes: usize,
}

impl HttpEngine {
    pub fn new(max_response_bytes: u64, preview_bytes: usize) -> CoreResult<Self> {
        Self::with_cookie_file(max_response_bytes, preview_bytes, None)
    }

    pub fn with_cookie_file(
        max_response_bytes: u64,
        preview_bytes: usize,
        cookie_path: Option<PathBuf>,
    ) -> CoreResult<Self> {
        let store = cookie_path
            .as_deref()
            .map(load_cookie_store)
            .unwrap_or_default();

        Ok(Self {
            clients: Mutex::new(HashMap::new()),
            cookies: Arc::new(CookieStoreMutex::new(store)),
            cookie_path,
            max_response_bytes: max_response_bytes.max(1),
            preview_bytes: preview_bytes.max(1024),
        })
    }

    pub fn with_defaults() -> CoreResult<Self> {
        Self::new(DEFAULT_MAX_RESPONSE_BYTES, DEFAULT_PREVIEW_BYTES)
    }

    pub fn with_default_cookie_file(path: Option<PathBuf>) -> CoreResult<Self> {
        Self::with_cookie_file(DEFAULT_MAX_RESPONSE_BYTES, DEFAULT_PREVIEW_BYTES, path)
    }

    fn client_for(&self, options: &NetworkOptions) -> CoreResult<reqwest::Client> {
        if let Some(client) = self
            .clients
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
            .get(options)
        {
            return Ok(client.clone());
        }

        let client = build_client(options, &self.cookies)?;
        let mut clients = self
            .clients
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        if clients.len() >= 8 {
            clients.clear();
        }
        clients.insert(options.clone(), client.clone());
        Ok(client)
    }

    pub fn list_cookies(&self) -> Vec<CookieInfo> {
        let store = self
            .cookies
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        let mut cookies: Vec<CookieInfo> = store
            .iter_unexpired()
            .map(|cookie| {
                let (expires, session) = match cookie.expires {
                    CookieExpiration::AtUtc(value) => (
                        Some(value.format(&Rfc3339).unwrap_or_else(|_| value.to_string())),
                        false,
                    ),
                    CookieExpiration::SessionEnd => (None, true),
                };
                CookieInfo {
                    name: cookie.name().to_owned(),
                    value: cookie.value().to_owned(),
                    domain: cookie_domain(&cookie.domain),
                    path: cookie.path.as_ref().to_owned(),
                    secure: cookie.secure().unwrap_or(false),
                    http_only: cookie.http_only().unwrap_or(false),
                    same_site: cookie.same_site().map(|value| value.to_string()),
                    expires,
                    session,
                }
            })
            .collect();
        cookies.sort_by(|left, right| {
            (&left.domain, &left.path, &left.name).cmp(&(&right.domain, &right.path, &right.name))
        });
        cookies
    }

    pub fn delete_cookie(&self, domain: &str, path: &str, name: &str) -> CoreResult<bool> {
        let removed = {
            let mut store = self
                .cookies
                .lock()
                .unwrap_or_else(|poison| poison.into_inner());
            store.remove(domain, path, name).is_some()
        };
        if removed {
            self.save_cookies()?;
        }
        Ok(removed)
    }

    pub fn clear_cookies(&self) -> CoreResult<()> {
        self.cookies
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
            .clear();
        self.save_cookies()
    }

    pub fn save_cookies(&self) -> CoreResult<()> {
        let Some(path) = &self.cookie_path else {
            return Ok(());
        };

        let mut raw = Vec::new();
        let store = self
            .cookies
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        cookie_store::serde::json::save_incl_expired_and_nonpersistent(&store, &mut raw)
            .map_err(|error| CoreError::Io(format!("cannot serialize cookies: {error}")))?;
        drop(store);
        let cookies = serde_json::from_slice::<serde_json::Value>(&raw)
            .map_err(|error| CoreError::Io(format!("cannot encode cookies: {error}")))?;
        let envelope = serde_json::json!({
            "schemaVersion": 1,
            "cookies": cookies,
        });
        let bytes = serde_json::to_vec_pretty(&envelope)
            .map_err(|error| CoreError::Io(format!("cannot encode cookie file: {error}")))?;

        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| {
                CoreError::Io(format!(
                    "cannot create cookie directory {}: {error}",
                    parent.display()
                ))
            })?;
        }
        let temp = path.with_extension("json.tmp");
        std::fs::write(&temp, bytes).map_err(|error| {
            CoreError::Io(format!(
                "cannot write cookie file {}: {error}",
                temp.display()
            ))
        })?;
        std::fs::rename(&temp, path).map_err(|error| {
            CoreError::Io(format!(
                "cannot replace cookie file {}: {error}",
                path.display()
            ))
        })
    }
}

fn load_cookie_store(path: &Path) -> CookieStore {
    let Ok(content) = std::fs::read_to_string(path) else {
        return CookieStore::default();
    };
    let value = match serde_json::from_str::<serde_json::Value>(&content) {
        Ok(value) => value,
        Err(error) => {
            tracing::warn!(path = %path.display(), %error, "ignoring invalid cookie file");
            return CookieStore::default();
        }
    };
    let cookies = value.get("cookies").cloned().unwrap_or(value);
    let Ok(bytes) = serde_json::to_vec(&cookies) else {
        return CookieStore::default();
    };
    match cookie_store::serde::json::load_all(bytes.as_slice()) {
        Ok(store) => store,
        Err(error) => {
            tracing::warn!(path = %path.display(), %error, "ignoring invalid cookie data");
            CookieStore::default()
        }
    }
}

fn cookie_domain(domain: &CookieDomain) -> String {
    match domain {
        CookieDomain::HostOnly(value) | CookieDomain::Suffix(value) => value.clone(),
        CookieDomain::NotPresent | CookieDomain::Empty => String::new(),
    }
}

fn response_cookies(headers: &reqwest::header::HeaderMap) -> Vec<ResponseCookie> {
    headers
        .get_all(SET_COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .map(|raw| match RawCookie::parse(raw.to_owned()) {
            Ok(cookie) => ResponseCookie {
                name: cookie.name().to_owned(),
                value: cookie.value().to_owned(),
                domain: cookie.domain().map(str::to_owned),
                path: cookie.path().map(str::to_owned),
                secure: cookie.secure().unwrap_or(false),
                http_only: cookie.http_only().unwrap_or(false),
                same_site: cookie.same_site().map(|value| value.to_string()),
                raw: raw.to_owned(),
            },
            Err(_) => ResponseCookie {
                name: String::new(),
                value: String::new(),
                domain: None,
                path: None,
                secure: false,
                http_only: false,
                same_site: None,
                raw: raw.to_owned(),
            },
        })
        .collect()
}

fn build_client(
    options: &NetworkOptions,
    cookies: &Arc<CookieStoreMutex>,
) -> CoreResult<reqwest::Client> {
    if options.max_redirects > 50 {
        return Err(CoreError::Validation(
            "max redirects must be between 0 and 50".to_owned(),
        ));
    }

    let redirects = if options.follow_redirects && options.max_redirects > 0 {
        Policy::limited(options.max_redirects as usize)
    } else {
        Policy::none()
    };

    let mut builder = reqwest::Client::builder()
        .user_agent(format!("Nixman/{}", crate::VERSION))
        .redirect(redirects)
        .danger_accept_invalid_certs(!options.verify_tls)
        .cookie_provider(cookies.clone());

    if !options.http2 {
        builder = builder.http1_only();
    }

    match options.proxy_mode.trim().to_ascii_lowercase().as_str() {
        "" | "none" => {
            builder = builder.no_proxy();
        }
        "system" => {}
        "manual" => {
            let proxy_url = options.proxy_url.trim();
            if proxy_url.is_empty() {
                return Err(CoreError::Validation(
                    "manual proxy URL is required".to_owned(),
                ));
            }
            let mut proxy = reqwest::Proxy::all(proxy_url)
                .map_err(|err| CoreError::Validation(format!("invalid proxy URL: {err}")))?;
            if !options.no_proxy.trim().is_empty() {
                proxy = proxy.no_proxy(NoProxy::from_string(options.no_proxy.trim()));
            }
            builder = builder.no_proxy().proxy(proxy);
        }
        other => {
            return Err(CoreError::Validation(format!(
                "unsupported proxy mode '{other}'"
            )));
        }
    }

    builder
        .build()
        .map_err(|err| CoreError::Internal(format!("failed to build HTTP client: {err}")))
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
    let builder = build_request(engine, spec).await?;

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
    let response_cookies = response_cookies(response.headers());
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
    let mut live = LiveStream::new(mime_type.as_deref());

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
                live.push(slice, false, &on_event);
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

        live.push(&chunk, false, &on_event);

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

    live.push(&[], true, &on_event);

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

    if let Err(error) = engine.save_cookies() {
        tracing::warn!(%error, "failed to persist cookies");
    }

    Ok(ResponseEnvelope {
        request_id: request_id.to_owned(),
        status: status.as_u16(),
        status_text,
        http_version,
        headers: response_headers,
        cookies: response_cookies,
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

async fn build_request(
    engine: &HttpEngine,
    spec: &RequestSpec,
) -> CoreResult<reqwest::RequestBuilder> {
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
    let manual_query_keys: HashSet<String> = query_entries
        .iter()
        .map(|entry| entry.key.trim().to_ascii_lowercase())
        .collect();
    if !query_entries.is_empty() {
        let mut pairs = url.query_pairs_mut();
        for entry in query_entries {
            pairs.append_pair(entry.key.trim(), &entry.value);
        }
        pairs.finish();
    }

    let auth_kind = spec.auth.kind.trim().to_ascii_lowercase();
    let api_key_location = spec
        .auth
        .location
        .as_deref()
        .unwrap_or("header")
        .trim()
        .to_ascii_lowercase();

    if auth_kind == "apikey" && api_key_location == "query" {
        let key = auth_api_key_name(&spec.auth)?;
        if !manual_query_keys.contains(&key.to_ascii_lowercase()) {
            url.query_pairs_mut()
                .append_pair(key, spec.auth.value.as_deref().unwrap_or(""));
        }
    }

    if spec.timeout_ms != 0 && !(1_000..=600_000).contains(&spec.timeout_ms) {
        return Err(CoreError::Validation(
            "timeout must be 0 (disabled) or between 1000 and 600000 ms".to_owned(),
        ));
    }
    let mut builder = engine.client_for(&spec.network)?.request(method, url);
    let mut has_content_type = false;
    let mut manual_headers = HashSet::new();

    for header in spec
        .headers
        .iter()
        .filter(|header| header.enabled && !header.key.trim().is_empty())
    {
        let key = header.key.trim();
        if key.eq_ignore_ascii_case("content-type") {
            has_content_type = true;
        }
        let name = HeaderName::from_bytes(key.as_bytes())
            .map_err(|_| CoreError::Validation(format!("invalid header name '{key}'")))?;
        let value = HeaderValue::from_str(&header.value).map_err(|_| {
            CoreError::Validation(format!("invalid value for header '{}'", header.key))
        })?;
        manual_headers.insert(key.to_ascii_lowercase());
        builder = builder.header(name, value);
    }

    builder = apply_auth(builder, &spec.auth, &manual_headers)?;

    if spec.timeout_ms > 0 {
        builder = builder.timeout(Duration::from_millis(u64::from(spec.timeout_ms)));
    }

    builder = build_body(builder, &spec.body, has_content_type, &manual_headers).await?;

    Ok(builder)
}

async fn build_body(
    mut builder: reqwest::RequestBuilder,
    body: &RequestBody,
    has_content_type: bool,
    manual_headers: &HashSet<String>,
) -> CoreResult<reqwest::RequestBuilder> {
    match body {
        RequestBody::None => {}
        RequestBody::Raw { content, language } => {
            if content.is_empty() {
                return Ok(builder);
            }
            if !has_content_type {
                builder = builder.header(CONTENT_TYPE, raw_content_type(language, content));
            }
            builder = builder.body(content.clone());
        }
        RequestBody::Urlencoded { entries } => {
            let mut serializer = url::form_urlencoded::Serializer::new(String::new());
            for entry in entries
                .iter()
                .filter(|entry| entry.enabled && !entry.key.trim().is_empty())
            {
                serializer.append_pair(entry.key.trim(), &entry.value);
            }
            if !has_content_type {
                builder = builder.header(CONTENT_TYPE, "application/x-www-form-urlencoded");
            }
            builder = builder.body(serializer.finish());
        }
        RequestBody::FormData { entries } => {
            let mut form = Form::new();
            let mut fields = 0usize;
            for entry in entries
                .iter()
                .filter(|entry| entry.enabled && !entry.key.trim().is_empty())
            {
                let key = entry.key.trim();
                if entry.kind.trim().eq_ignore_ascii_case("file") {
                    let part = file_part(&entry.value, key).await?;
                    form = form.part(key.to_owned(), part);
                } else {
                    form = form.text(key.to_owned(), entry.value.clone());
                }
                fields += 1;
            }
            if fields > 0 {
                builder = builder.multipart(form);
            }
        }
        RequestBody::Binary { file_path } => {
            let (file, length) = open_body_file(file_path, "binary body").await?;
            if !has_content_type {
                builder = builder.header(CONTENT_TYPE, "application/octet-stream");
            }
            if !manual_headers.contains("content-length") {
                builder = builder.header(CONTENT_LENGTH, length.to_string());
            }
            builder = builder.body(reqwest::Body::wrap_stream(ReaderStream::new(file)));
        }
        RequestBody::Graphql {
            query,
            variables,
            operation_name,
        } => {
            let mut payload = serde_json::Map::new();
            payload.insert("query".to_owned(), serde_json::Value::String(query.clone()));
            if !variables.trim().is_empty() {
                let parsed =
                    serde_json::from_str::<serde_json::Value>(variables).map_err(|err| {
                        CoreError::Validation(format!(
                            "GraphQL variables must be valid JSON: {err}"
                        ))
                    })?;
                payload.insert("variables".to_owned(), parsed);
            }
            if !operation_name.trim().is_empty() {
                payload.insert(
                    "operationName".to_owned(),
                    serde_json::Value::String(operation_name.clone()),
                );
            }
            let encoded = serde_json::to_vec(&serde_json::Value::Object(payload))
                .map_err(|err| CoreError::Internal(format!("cannot encode GraphQL body: {err}")))?;
            if !has_content_type {
                builder = builder.header(CONTENT_TYPE, "application/json");
            }
            builder = builder.body(encoded);
        }
    }
    Ok(builder)
}

fn raw_content_type(language: &str, content: &str) -> &'static str {
    match language.trim().to_ascii_lowercase().as_str() {
        "json" => "application/json",
        "xml" => "application/xml",
        "html" => "text/html; charset=utf-8",
        "text" => "text/plain; charset=utf-8",
        _ if looks_like_json(content) => "application/json",
        _ => "text/plain; charset=utf-8",
    }
}

async fn open_body_file(file_path: &str, label: &str) -> CoreResult<(tokio::fs::File, u64)> {
    let path = Path::new(file_path.trim());
    if file_path.trim().is_empty() {
        return Err(CoreError::Validation(format!(
            "{label} file path is required"
        )));
    }
    let metadata = tokio::fs::metadata(path).await.map_err(|err| {
        CoreError::Validation(format!(
            "{label} file is not accessible ({}): {err}",
            path.display()
        ))
    })?;
    if !metadata.is_file() {
        return Err(CoreError::Validation(format!(
            "{label} path is not a file: {}",
            path.display()
        )));
    }
    let file = tokio::fs::File::open(path).await.map_err(|err| {
        CoreError::Validation(format!(
            "{label} file cannot be opened ({}): {err}",
            path.display()
        ))
    })?;
    Ok((file, metadata.len()))
}

async fn file_part(file_path: &str, field: &str) -> CoreResult<Part> {
    let (file, length) = open_body_file(file_path, &format!("form-data field '{field}'")).await?;
    let name = Path::new(file_path.trim())
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("file")
        .to_owned();
    Part::stream_with_length(file, length)
        .file_name(name)
        .mime_str("application/octet-stream")
        .map_err(|err| CoreError::Internal(format!("cannot build multipart file: {err}")))
}

fn apply_auth(
    builder: reqwest::RequestBuilder,
    auth: &Auth,
    manual_headers: &HashSet<String>,
) -> CoreResult<reqwest::RequestBuilder> {
    match auth.kind.trim().to_ascii_lowercase().as_str() {
        "" | "none" | "inherit" => Ok(builder),
        "basic" => {
            if manual_headers.contains("authorization") {
                return Ok(builder);
            }
            let raw = format!(
                "{}:{}",
                auth.username.as_deref().unwrap_or(""),
                auth.password.as_deref().unwrap_or("")
            );
            add_auth_header(
                builder,
                AUTHORIZATION,
                &format!("Basic {}", BASE64.encode(raw.as_bytes())),
            )
        }
        "bearer" => {
            if manual_headers.contains("authorization") {
                return Ok(builder);
            }
            add_auth_header(
                builder,
                AUTHORIZATION,
                &format!("Bearer {}", auth.token.as_deref().unwrap_or("")),
            )
        }
        "apikey" => {
            let location = auth
                .location
                .as_deref()
                .unwrap_or("header")
                .trim()
                .to_ascii_lowercase();
            if location.is_empty() || location == "header" {
                let key = auth_api_key_name(auth)?;
                if manual_headers.contains(&key.to_ascii_lowercase()) {
                    return Ok(builder);
                }
                let name = HeaderName::from_bytes(key.as_bytes()).map_err(|_| {
                    CoreError::Validation(format!("invalid API key header name '{key}'"))
                })?;
                add_auth_header(builder, name, auth.value.as_deref().unwrap_or(""))
            } else if location == "query" {
                Ok(builder)
            } else {
                Err(CoreError::Validation(format!(
                    "API key location must be 'header' or 'query', got '{location}'"
                )))
            }
        }
        other => Err(CoreError::Validation(format!(
            "unsupported auth type '{other}'"
        ))),
    }
}

fn add_auth_header(
    builder: reqwest::RequestBuilder,
    name: HeaderName,
    value: &str,
) -> CoreResult<reqwest::RequestBuilder> {
    let value = HeaderValue::from_str(value)
        .map_err(|_| CoreError::Validation("auth value contains invalid characters".to_owned()))?;
    Ok(builder.header(name, value))
}

fn auth_api_key_name(auth: &Auth) -> CoreResult<&str> {
    auth.key
        .as_deref()
        .map(str::trim)
        .filter(|key| !key.is_empty())
        .ok_or_else(|| CoreError::Validation("API key name is required".to_owned()))
}

fn looks_like_json(content: &str) -> bool {
    let trimmed = content.trim_start();
    (trimmed.starts_with('{') || trimmed.starts_with('['))
        && serde_json::from_str::<serde_json::Value>(content).is_ok()
}

/// Content types whose body is worth rendering while still in flight.
fn is_stream_mime(mime_type: Option<&str>) -> bool {
    let Some(mime_type) = mime_type else {
        return false;
    };
    let mime_type = mime_type.to_ascii_lowercase();
    mime_type.contains("text/event-stream")
        || mime_type.contains("application/x-ndjson")
        || mime_type.contains("application/stream+json")
        || mime_type.contains("application/jsonl")
}

/// Buffers chunk text for the live view and flushes it by size or time so a chatty
/// stream cannot flood the IPC channel.
struct LiveStream {
    enabled: bool,
    pending: Vec<u8>,
    forwarded: usize,
    last_flush: Instant,
}

impl LiveStream {
    fn new(mime_type: Option<&str>) -> Self {
        Self {
            enabled: is_stream_mime(mime_type),
            pending: Vec::new(),
            forwarded: 0,
            last_flush: Instant::now(),
        }
    }

    fn push(&mut self, chunk: &[u8], force: bool, on_event: &EventSink) {
        if !self.enabled || self.forwarded >= LIVE_STREAM_MAX_BYTES {
            return;
        }

        self.pending.extend_from_slice(chunk);
        if !force
            && self.pending.len() < LIVE_STREAM_FLUSH_BYTES
            && self.last_flush.elapsed() < LIVE_STREAM_FLUSH_INTERVAL
        {
            return;
        }

        // A chunk boundary can split a multi-byte code point, so hold the tail back
        // until it arrives instead of decoding it as a replacement character.
        let (text, rest) = split_complete_utf8(&self.pending);
        self.pending = rest;
        if text.is_empty() {
            return;
        }

        let text = truncate_utf8(&text, LIVE_STREAM_MAX_BYTES - self.forwarded);
        self.forwarded += text.len();
        self.last_flush = Instant::now();
        on_event(HttpEvent::Stream { text });
    }
}

/// Longest valid UTF-8 prefix of `bytes`, plus the trailing partial code point if any.
fn split_complete_utf8(bytes: &[u8]) -> (String, Vec<u8>) {
    match std::str::from_utf8(bytes) {
        Ok(text) => (text.to_owned(), Vec::new()),
        Err(error) => match error.error_len() {
            // Unexpected end of input: only the tail is incomplete.
            None => {
                let valid = error.valid_up_to();
                (
                    String::from_utf8_lossy(&bytes[..valid]).into_owned(),
                    bytes[valid..].to_vec(),
                )
            }
            // Genuinely invalid bytes mid-stream: decode lossily, nothing to hold back.
            Some(_) => (String::from_utf8_lossy(bytes).into_owned(), Vec::new()),
        },
    }
}

fn truncate_utf8(text: &str, max_bytes: usize) -> String {
    if text.len() <= max_bytes {
        return text.to_owned();
    }
    let mut end = max_bytes;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    text[..end].to_owned()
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

#[cfg(test)]
mod tests {
    use super::*;

    fn recorder() -> (EventSink, Arc<Mutex<Vec<String>>>) {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let sink = {
            let seen = Arc::clone(&seen);
            Arc::new(move |event: HttpEvent| {
                if let HttpEvent::Stream { text } = event {
                    seen.lock().unwrap().push(text);
                }
            })
        };
        (sink, seen)
    }

    #[test]
    fn only_stream_content_types_are_forwarded() {
        assert!(is_stream_mime(Some("text/event-stream")));
        assert!(is_stream_mime(Some("Text/Event-Stream; charset=UTF-8")));
        assert!(is_stream_mime(Some("application/x-ndjson")));
        assert!(is_stream_mime(Some("application/stream+json")));
        assert!(is_stream_mime(Some("application/jsonl")));
        assert!(!is_stream_mime(Some("application/json")));
        assert!(!is_stream_mime(Some("text/plain")));
        assert!(!is_stream_mime(None));
    }

    #[test]
    fn split_waits_for_a_partial_code_point() {
        let bytes = "é".as_bytes();
        let (text, rest) = split_complete_utf8(&bytes[..1]);
        assert_eq!(text, "");
        assert_eq!(rest, bytes[..1]);

        let (text, rest) = split_complete_utf8(bytes);
        assert_eq!(text, "é");
        assert!(rest.is_empty());
    }

    #[test]
    fn split_replaces_genuinely_invalid_bytes() {
        let bytes = b"ok\xff".to_vec();
        let (text, rest) = split_complete_utf8(&bytes);
        assert_eq!(text, "ok\u{FFFD}");
        assert!(rest.is_empty());
    }

    #[test]
    fn truncate_never_splits_a_code_point() {
        assert_eq!(truncate_utf8("aéb", 2), "a");
        assert_eq!(truncate_utf8("aéb", 3), "aé");
        assert_eq!(truncate_utf8("aéb", 1), "a");
        assert_eq!(truncate_utf8("abc", 99), "abc");
    }

    #[test]
    fn live_flush_holds_small_payloads_until_forced() {
        let (sink, seen) = recorder();
        let mut live = LiveStream::new(Some("text/event-stream"));

        live.push(b"data: 1\n\n", false, &sink);
        assert!(seen.lock().unwrap().is_empty());
        assert_eq!(live.pending, b"data: 1\n\n");

        live.push(&[], true, &sink);
        assert_eq!(*seen.lock().unwrap(), vec!["data: 1\n\n".to_owned()]);
        assert!(live.pending.is_empty());
        assert_eq!(live.forwarded, 9);
    }

    #[test]
    fn live_flush_stops_at_the_forward_cap() {
        let (sink, seen) = recorder();
        let mut live = LiveStream::new(Some("application/x-ndjson"));
        live.pending = vec![b'x'; LIVE_STREAM_MAX_BYTES + 1024];

        live.push(&[], true, &sink);
        let texts = seen.lock().unwrap();
        assert_eq!(texts.len(), 1);
        assert_eq!(texts[0].len(), LIVE_STREAM_MAX_BYTES);
        assert_eq!(live.forwarded, LIVE_STREAM_MAX_BYTES);

        let before = texts.len();
        drop(texts);
        live.push(b"data: more\n\n", true, &sink);
        assert_eq!(seen.lock().unwrap().len(), before);
    }

    #[test]
    fn live_flush_skips_non_stream_content_types() {
        let (sink, seen) = recorder();
        let mut live = LiveStream::new(Some("application/json"));

        live.push(b"{\"a\":1}", false, &sink);
        live.push(&[], true, &sink);
        assert!(seen.lock().unwrap().is_empty());
    }
}
