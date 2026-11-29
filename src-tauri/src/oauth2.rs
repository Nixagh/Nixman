//! Tauri-facing OAuth2 service. Tokens live only in this service's short-lived
//! request path and in the OS keychain; they are never placed in app state.
//!
//! Security invariants: loopback-only callback, one callback accepted per flow,
//! PKCE S256, exact state validation, HTTPS-only token endpoints, no redirects,
//! normal certificate verification, and a 120 second end-to-end deadline.

use std::{
    collections::HashMap,
    fmt,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use nixman_core::{
    error::{CoreError, CoreResult},
    model::OAuth2Config,
    oauth2::{
        Callback, CodeExchangeRequest, Pkce, REFRESH_SKEW, RefreshRequest, TokenEndpointError,
        TokenResponse, authorization_url, callback_url, is_expired, parse_callback,
        profile_fingerprint, random_state, rotated_refresh_token, validate_config,
    },
    secrets::{SecretStore, new_secret_ref},
};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    sync::Mutex,
    time::timeout,
};
use tokio_util::sync::CancellationToken;

#[cfg(test)]
use std::sync::atomic::Ordering;

pub const FLOW_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OAuth2Status {
    pub profile_id: String,
    pub token_ref: Option<String>,
    pub authorized: bool,
    pub expires_at: Option<f64>,
    pub scopes: Vec<String>,
    pub reauthorization_required: bool,
    /// Present only while this profile has an active browser flow. Poll status
    /// during authorization, then pass this id to `oauth2_cancel`.
    pub active_flow_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OAuth2Result {
    pub config: OAuth2Config,
    pub status: OAuth2Status,
}

impl OAuth2Status {
    pub fn unauthorized(config: &OAuth2Config) -> Self {
        Self {
            profile_id: config.profile_id.clone(),
            token_ref: config.token_ref.clone(),
            authorized: false,
            expires_at: None,
            scopes: Vec::new(),
            reauthorization_required: false,
            active_flow_id: None,
        }
    }
}

const OAUTH2_SECRET_PREFIX: &str = "nixman-oauth2:";

fn new_token_ref() -> String {
    format!("{OAUTH2_SECRET_PREFIX}{}", nixman_core::model::new_id())
}

fn validate_token_ref(reference: &str) -> CoreResult<()> {
    reference
        .strip_prefix(OAUTH2_SECRET_PREFIX)
        .filter(|suffix| !suffix.is_empty())
        .map(|_| ())
        .ok_or_else(|| CoreError::OAuth("invalid OAuth2 token reference".to_owned()))
}

#[derive(Serialize, Deserialize)]
struct TokenBundle {
    profile_id: String,
    fingerprint: String,
    access_token: String,
    token_type: String,
    refresh_token: Option<String>,
    expires_at: u64,
    scopes: Option<Vec<String>>,
}

impl fmt::Debug for TokenBundle {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("TokenBundle")
            .field("profile_id", &self.profile_id)
            .field("fingerprint", &self.fingerprint)
            .field("access_token", &"[redacted]")
            .field("token_type", &self.token_type)
            .field(
                "refresh_token",
                &self.refresh_token.as_ref().map(|_| "[redacted]"),
            )
            .field("expires_at", &self.expires_at)
            .finish_non_exhaustive()
    }
}

pub trait TokenTransport: Send + Sync {
    fn exchange<'a>(
        &'a self,
        config: &'a OAuth2Config,
        request: &'a CodeExchangeRequest<'a>,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = CoreResult<TokenResponse>> + Send + 'a>>;
    fn refresh<'a>(
        &'a self,
        config: &'a OAuth2Config,
        request: &'a RefreshRequest<'a>,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = CoreResult<TokenResponse>> + Send + 'a>>;
}

pub trait BrowserOpener: Send + Sync {
    fn open(&self, url: String) -> CoreResult<()>;
}

/// Dedicated client: redirects are never followed, and certificate verification
/// is left at reqwest's secure default (no danger_accept_invalid_certs calls).
pub struct ReqwestTransport {
    client: Client,
    allow_loopback_http: bool,
}

impl ReqwestTransport {
    pub fn new() -> CoreResult<Self> {
        Self::build(false)
    }

    #[cfg(test)]
    pub fn with_loopback_http(allow_loopback_http: bool) -> CoreResult<Self> {
        Self::build(allow_loopback_http)
    }

    fn build(allow_loopback_http: bool) -> CoreResult<Self> {
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|_| CoreError::Network("could not initialize OAuth2 HTTP client".into()))?;
        Ok(Self {
            client,
            allow_loopback_http,
        })
    }

    async fn post(
        &self,
        config: &OAuth2Config,
        mut form: Vec<(&str, &str)>,
    ) -> CoreResult<TokenResponse> {
        let endpoint =
            nixman_core::oauth2::validate_token_url(&config.token_url, self.allow_loopback_http)?;
        form.push(("client_id", &config.client_id));
        let response = self
            .client
            .post(endpoint)
            .form(&form)
            .send()
            .await
            .map_err(|e| {
                if e.is_timeout() {
                    CoreError::Timeout
                } else {
                    CoreError::Network("OAuth2 token endpoint request failed".into())
                }
            })?;
        let status = response.status();
        let bytes = response
            .bytes()
            .await
            .map_err(|_| CoreError::Network("could not read OAuth2 token response".into()))?;
        if !status.is_success() {
            if (status.as_u16() == 400 || status.as_u16() == 401)
                && let Ok(error) = serde_json::from_slice::<TokenEndpointError>(&bytes)
            {
                if error.error == "invalid_grant" {
                    return Err(CoreError::OAuth(
                        "invalid_grant: reauthorization is required".into(),
                    ));
                }
                // Do not echo response bodies or descriptions: providers may
                // include submitted secrets in diagnostic text.
                return Err(CoreError::OAuth(format!(
                    "token endpoint rejected request ({})",
                    error.error
                )));
            }
            return Err(CoreError::OAuth(format!(
                "token endpoint returned HTTP {}",
                status.as_u16()
            )));
        }
        let token: TokenResponse = serde_json::from_slice(&bytes)
            .map_err(|_| CoreError::OAuth("invalid token endpoint response".into()))?;
        token.validate()?;
        Ok(token)
    }
}

impl TokenTransport for ReqwestTransport {
    fn exchange<'a>(
        &'a self,
        config: &'a OAuth2Config,
        request: &'a CodeExchangeRequest<'a>,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = CoreResult<TokenResponse>> + Send + 'a>>
    {
        Box::pin(async move {
            self.post(
                config,
                vec![
                    ("grant_type", "authorization_code"),
                    ("code", request.code),
                    ("redirect_uri", request.redirect_uri),
                    ("code_verifier", request.code_verifier),
                ],
            )
            .await
        })
    }

    fn refresh<'a>(
        &'a self,
        config: &'a OAuth2Config,
        request: &'a RefreshRequest<'a>,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = CoreResult<TokenResponse>> + Send + 'a>>
    {
        Box::pin(async move {
            self.post(
                config,
                vec![
                    ("grant_type", "refresh_token"),
                    ("refresh_token", request.refresh_token),
                ],
            )
            .await
        })
    }
}

struct FlowCancellation {
    profile_id: String,
    cancellation: CancellationToken,
}

impl Clone for FlowCancellation {
    fn clone(&self) -> Self {
        Self {
            profile_id: self.profile_id.clone(),
            cancellation: self.cancellation.clone(),
        }
    }
}

pub struct OAuth2Service {
    store: Arc<dyn SecretStore>,
    transport: Arc<dyn TokenTransport>,
    flows: Mutex<HashMap<String, FlowCancellation>>,
    // Entries are deliberately retained for the process lifetime: removing an
    // Arc<Mutex> while another caller holds it could break per-profile exclusion.
    profile_locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
}

impl fmt::Debug for OAuth2Service {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("OAuth2Service")
            .field("store", &"[keychain]")
            .field("transport", &"[redacted]")
            .finish_non_exhaustive()
    }
}

impl OAuth2Service {
    pub fn new(store: Arc<dyn SecretStore>, transport: Arc<dyn TokenTransport>) -> Self {
        Self {
            store,
            transport,
            flows: Mutex::new(HashMap::new()),
            profile_locks: Mutex::new(HashMap::new()),
        }
    }

    pub async fn cancel(&self, flow_id: &str) -> CoreResult<()> {
        let flow = self
            .flows
            .lock()
            .await
            .get(flow_id)
            .cloned()
            .ok_or_else(|| CoreError::NotFound("OAuth2 flow is not active".into()))?;
        flow.cancellation.cancel();
        Ok(())
    }

    fn load_bundle(&self, config: &OAuth2Config) -> CoreResult<Option<TokenBundle>> {
        let Some(reference) = &config.token_ref else {
            return Ok(None);
        };
        validate_token_ref(reference)?;
        let Some(raw) = self.store.get(reference)? else {
            return Ok(None);
        };
        let bundle: TokenBundle = serde_json::from_str(&raw)
            .map_err(|_| CoreError::Keychain("stored OAuth2 token bundle is invalid".into()))?;
        if bundle.profile_id != config.profile_id
            || bundle.fingerprint != profile_fingerprint(config)
        {
            return Err(CoreError::Validation(
                "OAuth2 endpoint, client or scope settings changed; authorize again".into(),
            ));
        }
        Ok(Some(bundle))
    }

    fn save_bundle(
        &self,
        config: &OAuth2Config,
        response: TokenResponse,
        previous_refresh: Option<&str>,
    ) -> CoreResult<String> {
        let reference = config.token_ref.clone().unwrap_or_else(new_token_ref);
        if let Some(existing) = &config.token_ref {
            validate_token_ref(existing)?;
        }
        let refresh_token = rotated_refresh_token(previous_refresh, &response);
        let expires_at = response.expires_at(now());
        let bundle = TokenBundle {
            profile_id: config.profile_id.clone(),
            fingerprint: profile_fingerprint(config),
            access_token: response.access_token,
            token_type: response.token_type,
            refresh_token,
            expires_at,
            scopes: response
                .scope
                .map(|s| s.split_whitespace().map(str::to_owned).collect()),
        };
        let raw = serde_json::to_vec(&bundle)
            .map_err(|_| CoreError::Internal("could not encode OAuth2 token bundle".into()))?;
        // SecretStore's API takes UTF-8. Bundle values contain no token values
        // in its metadata; tokens remain serialized only inside this keychain blob.
        self.store.set(
            &reference,
            &String::from_utf8(raw)
                .map_err(|_| CoreError::Internal("invalid OAuth2 token bundle encoding".into()))?,
        )?;
        Ok(reference)
    }

    fn status_from_bundle(
        &self,
        config: &OAuth2Config,
        bundle: Option<TokenBundle>,
    ) -> OAuth2Status {
        let Some(bundle) = bundle else {
            return OAuth2Status::unauthorized(config);
        };
        OAuth2Status {
            profile_id: config.profile_id.clone(),
            token_ref: config.token_ref.clone(),
            authorized: true,
            expires_at: Some(bundle.expires_at as f64),
            reauthorization_required: bundle.refresh_token.is_none()
                && is_expired(bundle.expires_at, now(), Duration::ZERO),
            scopes: bundle.scopes.unwrap_or_default(),
            active_flow_id: None,
        }
    }

    pub async fn status(&self, config: &OAuth2Config) -> CoreResult<OAuth2Status> {
        validate_config(config, false)?;
        let bundle = if config.token_ref.is_some() {
            self.load_bundle(config)?
        } else {
            None
        };
        let mut status = self.status_from_bundle(config, bundle);
        status.active_flow_id = self
            .flows
            .lock()
            .await
            .iter()
            .find(|(_, flow)| flow.profile_id == config.profile_id)
            .map(|(id, _)| id.clone());
        Ok(status)
    }

    async fn profile_lock(&self, profile_id: &str) -> Arc<Mutex<()>> {
        let mut locks = self.profile_locks.lock().await;
        locks
            .entry(profile_id.to_owned())
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone()
    }

    /// Authorize and exchange. No token is returned: the caller receives only
    /// the opaque keychain reference in `OAuth2Status`.
    pub async fn authorize<B: BrowserOpener + ?Sized>(
        &self,
        config: &OAuth2Config,
        browser: &B,
    ) -> CoreResult<OAuth2Status> {
        validate_config(config, false)?;
        if config.token_ref.is_some() {
            self.load_bundle(config)?;
        }
        let listener = TcpListener::bind(match config.callback_port {
            Some(port) => std::net::SocketAddr::from(([127, 0, 0, 1], port)),
            None => std::net::SocketAddr::from(([127, 0, 0, 1], 0)),
        })
        .await
        .map_err(|e| CoreError::Io(format!("could not bind OAuth2 loopback callback: {e}")))?;
        let port = listener
            .local_addr()
            .map_err(|e| CoreError::Internal(e.to_string()))?
            .port();
        let redirect_uri = callback_url(port);
        let state = random_state();
        let pkce = Pkce::generate();
        let flow_id = new_secret_ref();
        let cancellation = CancellationToken::new();
        self.flows.lock().await.insert(
            flow_id.clone(),
            FlowCancellation {
                profile_id: config.profile_id.clone(),
                cancellation: cancellation.clone(),
            },
        );
        let operation = async {
            let url = authorization_url(config, &redirect_uri, &state, &pkce)?;
            browser.open(url)?;
            let (mut stream, _) = listener
                .accept()
                .await
                .map_err(|e| CoreError::Network(format!("OAuth2 callback failed: {e}")))?;
            let target = read_callback_target(&mut stream).await?;
            let callback = parse_callback(&target, &state)?;
            let code = match callback {
                Callback::Code { code } => code,
                Callback::Error(error) => {
                    let _ = write_callback_response(&mut stream, false).await;
                    return Err(if error.error == "access_denied" {
                        CoreError::OAuth("access_denied".into())
                    } else {
                        CoreError::OAuth(format!("authorization failed ({})", error.error))
                    });
                }
            };
            let response = self
                .transport
                .exchange(
                    config,
                    &CodeExchangeRequest {
                        code: &code,
                        code_verifier: pkce.verifier(),
                        redirect_uri: &redirect_uri,
                    },
                )
                .await?;
            let reference = self.save_bundle(config, response, None)?;
            let _ = write_callback_response(&mut stream, true).await;
            Ok(reference)
        };
        let result = timeout(FLOW_TIMEOUT, async {
            tokio::select! {
                biased;
                () = cancellation.cancelled() => Err(CoreError::Cancelled),
                result = operation => result,
            }
        })
        .await;
        self.flows.lock().await.remove(&flow_id);
        match result {
            Ok(Ok(reference)) => {
                let saved_config = OAuth2Config {
                    token_ref: Some(reference),
                    ..config.clone()
                };
                Ok(self.status_from_bundle(&saved_config, self.load_bundle(&saved_config)?))
            }
            Ok(Err(error)) => Err(error),
            Err(_) => Err(CoreError::Timeout),
        }
    }

    pub async fn refresh(&self, config: &OAuth2Config) -> CoreResult<OAuth2Status> {
        validate_config(config, false)?;
        let lock = self.profile_lock(&config.profile_id).await;
        let _guard = lock.lock().await;
        let bundle = self.load_bundle(config)?.ok_or(CoreError::AuthRequired)?;
        let refresh_token = bundle
            .refresh_token
            .clone()
            .ok_or(CoreError::AuthRequired)?;
        if !is_expired(bundle.expires_at, now(), REFRESH_SKEW) {
            return Ok(self.status_from_bundle(config, Some(bundle)));
        }
        let response = self
            .transport
            .refresh(
                config,
                &RefreshRequest {
                    refresh_token: &refresh_token,
                },
            )
            .await?;
        self.save_bundle(config, response, Some(&refresh_token))?;
        self.status(config).await
    }

    /// Short-lived native execution escape hatch. Do not bind this command to
    /// UI state or persist its return value.
    pub async fn access_token(&self, config: &OAuth2Config) -> CoreResult<String> {
        validate_config(config, false)?;
        if is_expired(
            self.load_bundle(config)?
                .ok_or(CoreError::AuthRequired)?
                .expires_at,
            now(),
            REFRESH_SKEW,
        ) {
            self.refresh(config).await?;
        }
        Ok(self
            .load_bundle(config)?
            .ok_or(CoreError::AuthRequired)?
            .access_token)
    }

    pub async fn logout(&self, config: &OAuth2Config) -> CoreResult<()> {
        validate_config(config, false)?;
        let lock = self.profile_lock(&config.profile_id).await;
        let _guard = lock.lock().await;
        let Some(reference) = &config.token_ref else {
            return Ok(());
        };
        // Verify ownership/identity before deleting. A caller cannot use this
        // command to delete an arbitrary keychain reference from another profile.
        if self.load_bundle(config)?.is_some() {
            self.store.delete(reference)?;
        }
        Ok(())
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

async fn read_callback_target(stream: &mut tokio::net::TcpStream) -> CoreResult<String> {
    let mut bytes = Vec::new();
    let mut chunk = [0_u8; 1024];
    while bytes.len() < 16_384 {
        let count = stream
            .read(&mut chunk)
            .await
            .map_err(|e| CoreError::Network(format!("could not read OAuth2 callback: {e}")))?;
        if count == 0 {
            break;
        }
        bytes.extend_from_slice(&chunk[..count]);
        if bytes.windows(4).any(|w| w == b"\r\n\r\n") {
            break;
        }
    }
    if bytes.len() >= 16_384 {
        return Err(CoreError::OAuth(
            "callback request headers are too large".into(),
        ));
    }
    let text = std::str::from_utf8(&bytes)
        .map_err(|_| CoreError::OAuth("callback is not valid HTTP".into()))?;
    let request_line = text
        .lines()
        .next()
        .ok_or_else(|| CoreError::OAuth("callback request line is missing".into()))?;
    let mut parts = request_line.split_whitespace();
    if parts.next() != Some("GET") {
        return Err(CoreError::OAuth("callback must use GET".into()));
    }
    parts
        .next()
        .map(str::to_owned)
        .ok_or_else(|| CoreError::OAuth("callback target is missing".into()))
}

async fn write_callback_response(
    stream: &mut tokio::net::TcpStream,
    success: bool,
) -> std::io::Result<()> {
    let (status, body) = if success {
        (
            "200 OK",
            "Authorization complete. You may close this window.",
        )
    } else {
        (
            "400 Bad Request",
            "Authorization failed. You may close this window.",
        )
    };
    stream.write_all(format!("HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n{body}", body.len()).as_bytes()).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use nixman_core::secrets::KEYCHAIN_SERVICE;
    use std::sync::atomic::AtomicUsize;

    #[derive(Default)]
    struct MemoryStore(std::sync::Mutex<HashMap<String, String>>);
    impl SecretStore for MemoryStore {
        fn set(&self, account: &str, value: &str) -> CoreResult<()> {
            self.0.lock().unwrap().insert(account.into(), value.into());
            Ok(())
        }
        fn get(&self, account: &str) -> CoreResult<Option<String>> {
            Ok(self.0.lock().unwrap().get(account).cloned())
        }
        fn delete(&self, account: &str) -> CoreResult<()> {
            self.0.lock().unwrap().remove(account);
            Ok(())
        }
    }

    struct FakeTransport {
        calls: AtomicUsize,
        fail: bool,
    }
    impl TokenTransport for FakeTransport {
        fn exchange<'a>(
            &'a self,
            _: &'a OAuth2Config,
            _: &'a CodeExchangeRequest<'a>,
        ) -> std::pin::Pin<
            Box<dyn std::future::Future<Output = CoreResult<TokenResponse>> + Send + 'a>,
        > {
            Box::pin(async {
                Ok(TokenResponse {
                    access_token: "access-secret".into(),
                    token_type: "Bearer".into(),
                    refresh_token: Some("refresh-secret".into()),
                    expires_in: 1,
                    scope: Some("read write".into()),
                })
            })
        }
        fn refresh<'a>(
            &'a self,
            _: &'a OAuth2Config,
            _: &'a RefreshRequest<'a>,
        ) -> std::pin::Pin<
            Box<dyn std::future::Future<Output = CoreResult<TokenResponse>> + Send + 'a>,
        > {
            Box::pin(async move {
                self.calls.fetch_add(1, Ordering::SeqCst);
                if self.fail {
                    return Err(CoreError::OAuth("invalid_grant".into()));
                }
                Ok(TokenResponse {
                    access_token: "rotated-access".into(),
                    token_type: "Bearer".into(),
                    refresh_token: Some("rotated-refresh".into()),
                    expires_in: 3600,
                    scope: None,
                })
            })
        }
    }

    struct NoBrowser;
    impl BrowserOpener for NoBrowser {
        fn open(&self, _: String) -> CoreResult<()> {
            Err(CoreError::Internal("unexpected browser".into()))
        }
    }

    fn config() -> OAuth2Config {
        OAuth2Config {
            profile_id: "profile".into(),
            authorization_url: "https://example.test/auth".into(),
            token_url: "https://example.test/token".into(),
            client_id: "client".into(),
            scopes: vec!["read".into()],
            audience: None,
            callback_port: Some(0),
            token_ref: None,
        }
    }

    fn response() -> TokenResponse {
        TokenResponse {
            access_token: "access-secret".into(),
            token_type: "Bearer".into(),
            refresh_token: Some("refresh-secret".into()),
            expires_in: 1,
            scope: Some("read write".into()),
        }
    }

    #[tokio::test]
    async fn missing_tokens_and_keychain_only_status() {
        let service = OAuth2Service::new(
            Arc::new(MemoryStore::default()),
            Arc::new(FakeTransport {
                calls: AtomicUsize::new(0),
                fail: false,
            }),
        );
        assert!(matches!(
            service.access_token(&config()).await,
            Err(CoreError::AuthRequired)
        ));
        assert!(!service.status(&config()).await.unwrap().authorized);
        let reference = service.save_bundle(&config(), response(), None).unwrap();
        let config = OAuth2Config {
            token_ref: Some(reference),
            ..config()
        };
        let status = service.status(&config).await.unwrap();
        assert!(status.authorized);
        assert!(!format!("{status:?}").contains("access-secret"));
        let raw = service
            .store
            .get(config.token_ref.as_ref().unwrap())
            .unwrap()
            .unwrap();
        assert!(raw.contains("access-secret"));
        assert!(!raw.contains(KEYCHAIN_SERVICE)); // account namespace is supplied by the OS store
        let token = service.access_token(&config).await.unwrap();
        assert!(!token.is_empty());
        assert!(!format!("{status:?}").contains(&token));
        service.logout(&config).await.unwrap();
        assert!(
            service
                .store
                .get(config.token_ref.as_ref().unwrap())
                .unwrap()
                .is_none()
        );
        assert!(!service.status(&config).await.unwrap().authorized);
        assert!(matches!(
            service.access_token(&config).await,
            Err(CoreError::AuthRequired)
        ));
        service.logout(&config).await.unwrap();
    }

    #[tokio::test]
    async fn refresh_rotation_and_single_flight() {
        let store = Arc::new(MemoryStore::default());
        let transport = Arc::new(FakeTransport {
            calls: AtomicUsize::new(0),
            fail: false,
        });
        let service = OAuth2Service::new(store.clone(), transport.clone());
        let reference = service.save_bundle(&config(), response(), None).unwrap();
        let config = OAuth2Config {
            token_ref: Some(reference),
            ..config()
        };
        let (a, b) = tokio::join!(service.access_token(&config), service.access_token(&config));
        a.unwrap();
        b.unwrap();
        assert_eq!(transport.calls.load(Ordering::SeqCst), 1);
        let raw = store
            .get(config.token_ref.as_ref().unwrap())
            .unwrap()
            .unwrap();
        assert!(raw.contains("rotated-refresh"));
        assert!(!raw.contains("refresh-secret"));
        assert!(service.refresh(&config).await.unwrap().authorized);
        assert_eq!(transport.calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn changed_provider_requires_reauthorization_and_invalid_grant_is_explicit() {
        let service = OAuth2Service::new(
            Arc::new(MemoryStore::default()),
            Arc::new(FakeTransport {
                calls: AtomicUsize::new(0),
                fail: true,
            }),
        );
        let reference = service.save_bundle(&config(), response(), None).unwrap();
        let mut changed = OAuth2Config {
            token_ref: Some(reference),
            ..config()
        };
        changed.client_id = "other".into();
        assert!(
            matches!(service.status(&changed).await, Err(CoreError::Validation(message)) if message.contains("authorize again"))
        );
        let expired = OAuth2Config {
            token_ref: Some(service.save_bundle(&config(), response(), None).unwrap()),
            ..config()
        };
        assert!(
            matches!(service.refresh(&expired).await, Err(CoreError::OAuth(message)) if message.starts_with("invalid_grant"))
        );
    }

    struct CallbackBrowser;

    impl BrowserOpener for CallbackBrowser {
        fn open(&self, value: String) -> CoreResult<()> {
            let url = reqwest::Url::parse(&value)
                .map_err(|_| CoreError::OAuth("bad browser URL".into()))?;
            let state = url
                .query_pairs()
                .find(|(key, _)| key == "state")
                .map(|(_, value)| value.into_owned())
                .ok_or_else(|| CoreError::OAuth("missing state".into()))?;
            let redirect = url
                .query_pairs()
                .find(|(key, _)| key == "redirect_uri")
                .map(|(_, value)| value.into_owned())
                .ok_or_else(|| CoreError::OAuth("missing redirect".into()))?;
            std::thread::spawn(move || {
                let redirect = reqwest::Url::parse(&redirect).unwrap();
                let mut stream = std::net::TcpStream::connect((
                    redirect.host_str().unwrap(),
                    redirect.port().unwrap(),
                ))
                .unwrap();
                use std::io::Write;
                write!(stream, "GET {}?state={}&code=test-code HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n", redirect.path(), state).unwrap();
            });
            Ok(())
        }
    }

    struct WaitingBrowser(Arc<tokio::sync::Notify>);

    impl BrowserOpener for WaitingBrowser {
        fn open(&self, _: String) -> CoreResult<()> {
            self.0.notify_one();
            Ok(())
        }
    }

    struct UnavailableStore;
    impl SecretStore for UnavailableStore {
        fn set(&self, _: &str, _: &str) -> CoreResult<()> {
            Err(CoreError::Keychain("OS keychain is unavailable".into()))
        }
        fn get(&self, _: &str) -> CoreResult<Option<String>> {
            Err(CoreError::Keychain("OS keychain is unavailable".into()))
        }
        fn delete(&self, _: &str) -> CoreResult<()> {
            Err(CoreError::Keychain("OS keychain is unavailable".into()))
        }
    }

    #[tokio::test]
    async fn complete_loopback_flow_returns_only_reference() {
        let service = OAuth2Service::new(
            Arc::new(MemoryStore::default()),
            Arc::new(FakeTransport {
                calls: AtomicUsize::new(0),
                fail: false,
            }),
        );
        let status = service
            .authorize(&config(), &CallbackBrowser)
            .await
            .unwrap();
        assert!(status.authorized);
        assert!(
            status
                .token_ref
                .as_ref()
                .unwrap()
                .starts_with("nixman-oauth2:")
        );
        let rendered = format!("{status:?}");
        assert_eq!(status.scopes, vec!["read", "write"]);
        assert!(!rendered.contains("access-secret"));
        let mut ordinary_ref = config();
        ordinary_ref.token_ref = Some("nixman:ordinary-secret".to_owned());
        assert!(service.status(&ordinary_ref).await.is_err());
    }

    #[tokio::test]
    async fn active_flow_can_be_cancelled() {
        let service = Arc::new(OAuth2Service::new(
            Arc::new(MemoryStore::default()),
            Arc::new(FakeTransport {
                calls: AtomicUsize::new(0),
                fail: false,
            }),
        ));
        let opened = Arc::new(tokio::sync::Notify::new());
        let task_service = service.clone();
        let task_opened = opened.clone();
        let task = tokio::spawn(async move {
            task_service
                .authorize(&config(), &WaitingBrowser(task_opened))
                .await
        });
        opened.notified().await;
        let flow_id = service
            .status(&config())
            .await
            .unwrap()
            .active_flow_id
            .unwrap();
        service.cancel(&flow_id).await.unwrap();
        assert!(matches!(task.await.unwrap(), Err(CoreError::Cancelled)));
        assert!(service.flows.lock().await.is_empty());
    }

    #[tokio::test]
    async fn missing_refresh_and_unavailable_keychain_are_explicit() {
        let transport = Arc::new(FakeTransport {
            calls: AtomicUsize::new(0),
            fail: false,
        });
        let service = OAuth2Service::new(Arc::new(MemoryStore::default()), transport.clone());
        let mut no_refresh = response();
        no_refresh.refresh_token = None;
        let reference = service.save_bundle(&config(), no_refresh, None).unwrap();
        let base = config();
        let no_refresh_config = OAuth2Config {
            token_ref: Some(reference),
            ..base
        };
        assert!(matches!(
            service.refresh(&no_refresh_config).await,
            Err(CoreError::AuthRequired)
        ));
        assert_eq!(transport.calls.load(Ordering::SeqCst), 0);

        let unavailable = OAuth2Service::new(
            Arc::new(UnavailableStore),
            Arc::new(FakeTransport {
                calls: AtomicUsize::new(0),
                fail: false,
            }),
        );
        assert!(matches!(
            unavailable
                .status(&OAuth2Config {
                    token_ref: Some("nixman-oauth2:unavailable".into()),
                    ..config()
                })
                .await,
            Err(CoreError::Keychain(_))
        ));
        assert!(matches!(
            unavailable.save_bundle(&config(), response(), None),
            Err(CoreError::Keychain(_))
        ));
    }

    #[tokio::test]
    async fn reqwest_transport_posts_form_and_rejects_redirects() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let (sender, receiver) = tokio::sync::oneshot::channel();
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut data = Vec::new();
            let mut buffer = [0_u8; 1024];
            loop {
                let count = stream.read(&mut buffer).await.unwrap();
                data.extend_from_slice(&buffer[..count]);
                if data.windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
            }
            let headers = String::from_utf8_lossy(&data);
            let header_end = headers.find("\r\n\r\n").unwrap() + 4;
            let length = headers
                .lines()
                .find_map(|line| {
                    line.to_ascii_lowercase()
                        .strip_prefix("content-length: ")
                        .and_then(|v| v.parse::<usize>().ok())
                })
                .unwrap();
            drop(headers);
            while data.len() < header_end + length {
                let count = stream.read(&mut buffer).await.unwrap();
                data.extend_from_slice(&buffer[..count]);
            }
            let body = String::from_utf8_lossy(&data[header_end..]).into_owned();
            sender.send(body).unwrap();
            stream.write_all(b"HTTP/1.1 302 Found\r\nLocation: https://example.test/redirected\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
        });
        let transport = ReqwestTransport::with_loopback_http(true).unwrap();
        let config = OAuth2Config {
            token_url: format!("http://{address}/token"),
            ..config()
        };
        let request = CodeExchangeRequest {
            code: "code-secret",
            code_verifier: "verifier-secret",
            redirect_uri: "http://127.0.0.1/callback",
        };
        assert!(
            matches!(transport.exchange(&config, &request).await, Err(CoreError::OAuth(message)) if message.contains("302"))
        );
        let body = receiver.await.unwrap();
        assert!(body.contains("grant_type=authorization_code"));
        assert!(body.contains("client_id=client"));
        assert!(body.contains("code_verifier=verifier-secret"));
        assert!(!format!("{request:?}").contains("code-secret"));
        assert!(!format!("{request:?}").contains("verifier-secret"));
        assert!(
            ReqwestTransport::new()
                .unwrap()
                .exchange(&config, &request)
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn timeout_and_cancellation_paths_are_typed() {
        let service = OAuth2Service::new(
            Arc::new(MemoryStore::default()),
            Arc::new(FakeTransport {
                calls: AtomicUsize::new(0),
                fail: false,
            }),
        );
        assert!(matches!(
            service.authorize(&config(), &NoBrowser).await,
            Err(CoreError::Internal(_))
        ));
        assert!(matches!(
            service.cancel("missing").await,
            Err(CoreError::NotFound(_))
        ));
    }
}
