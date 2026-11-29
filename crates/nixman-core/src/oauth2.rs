//! OAuth2 authorization-code primitives. This module never logs token values.
//!
//! Provider settings (endpoints, client id, scopes and audience) are part of the
//! persisted token identity. Changing any of them requires a new `profile_id`;
//! otherwise old tokens could be sent to a different provider or client.

use std::{collections::BTreeMap, fmt, time::Duration};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Deserializer, Serialize};
use sha2::{Digest, Sha256};
use url::Url;

use crate::{
    error::{CoreError, CoreResult},
    model::OAuth2Config,
};

pub const REFRESH_SKEW: Duration = Duration::from_secs(30);
const CALLBACK_PATH: &str = "/callback";

fn oauth_error(message: impl Into<String>) -> CoreError {
    CoreError::OAuth(message.into())
}

/// A random RFC 7636 verifier and its S256 challenge. Both values are redacted.
#[derive(Clone)]
pub struct Pkce {
    verifier: String,
    challenge: String,
}

impl fmt::Debug for Pkce {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Pkce")
            .field("verifier", &"[redacted]")
            .field("challenge", &"[redacted]")
            .finish_non_exhaustive()
    }
}

impl Pkce {
    pub fn generate() -> Self {
        // UUID v4 supplies 122 random bits per value; three values exceed RFC
        // 7636's 256-bit entropy recommendation without a new RNG dependency.
        let raw = format!(
            "{}{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        );
        let verifier = URL_SAFE_NO_PAD.encode(raw);
        Self::from_verifier(verifier).expect("generated PKCE verifier satisfies RFC 7636")
    }

    pub fn from_verifier(verifier: impl Into<String>) -> CoreResult<Self> {
        let verifier = verifier.into();
        if verifier.len() < 43
            || verifier.len() > 128
            || !verifier
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~'))
        {
            return Err(oauth_error("invalid PKCE verifier"));
        }
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        Ok(Self {
            verifier,
            challenge,
        })
    }

    pub fn challenge(&self) -> &str {
        &self.challenge
    }
    pub fn verifier(&self) -> &str {
        &self.verifier
    }
}

pub fn random_state() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

pub fn validate_authorization_url(value: &str) -> CoreResult<Url> {
    let url = Url::parse(value).map_err(|_| oauth_error("invalid authorization endpoint"))?;
    if url.scheme() != "https"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return Err(oauth_error(
            "authorization endpoint must be an HTTPS URL without credentials or fragment",
        ));
    }
    Ok(url)
}

pub fn validate_token_url(value: &str, allow_loopback_http: bool) -> CoreResult<Url> {
    let url = Url::parse(value).map_err(|_| oauth_error("invalid token endpoint"))?;
    let loopback = matches!(url.host_str(), Some("127.0.0.1" | "::1"));
    let allowed =
        url.scheme() == "https" || (allow_loopback_http && url.scheme() == "http" && loopback);
    if !allowed
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return Err(oauth_error(if allow_loopback_http {
            "token endpoint must use HTTPS (loopback HTTP is allowed only in tests)"
        } else {
            "token endpoint must use HTTPS"
        }));
    }
    Ok(url)
}

pub fn validate_config(config: &OAuth2Config, allow_loopback_http: bool) -> CoreResult<()> {
    if config.profile_id.trim().is_empty() || config.client_id.trim().is_empty() {
        return Err(oauth_error("profile_id and client_id are required"));
    }
    validate_authorization_url(&config.authorization_url)?;
    validate_token_url(&config.token_url, allow_loopback_http)?;
    if config
        .scopes
        .iter()
        .any(|scope| scope.trim().is_empty() || scope.chars().any(char::is_control))
    {
        return Err(oauth_error(
            "OAuth2 scopes must be non-empty and contain no control characters",
        ));
    }
    if config
        .audience
        .as_ref()
        .is_some_and(|a| a.chars().any(char::is_control))
    {
        return Err(oauth_error("audience must contain no control characters"));
    }
    Ok(())
}

pub fn callback_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}{CALLBACK_PATH}")
}

pub fn authorization_url(
    config: &OAuth2Config,
    redirect_uri: &str,
    state: &str,
    pkce: &Pkce,
) -> CoreResult<String> {
    validate_config(config, false)?;
    let mut url = validate_authorization_url(&config.authorization_url)?;
    if url.query_pairs().any(|(key, _)| {
        matches!(
            key.as_ref(),
            "response_type"
                | "client_id"
                | "redirect_uri"
                | "scope"
                | "state"
                | "code_challenge"
                | "code_challenge_method"
                | "audience"
        )
    }) {
        return Err(oauth_error(
            "authorization endpoint must not contain OAuth2 protocol parameters",
        ));
    }
    {
        let mut pairs = url.query_pairs_mut();
        pairs.append_pair("response_type", "code");
        pairs.append_pair("client_id", &config.client_id);
        pairs.append_pair("redirect_uri", redirect_uri);
        pairs.append_pair("scope", &config.scopes.join(" "));
        pairs.append_pair("state", state);
        pairs.append_pair("code_challenge", pkce.challenge());
        pairs.append_pair("code_challenge_method", "S256");
        if let Some(audience) = &config.audience {
            pairs.append_pair("audience", audience);
        }
    }
    Ok(url.into())
}

/// Identity stored with the keychain bundle to detect provider/client changes.
/// `token_ref` and callback port are intentionally excluded: they are not
/// authorization-server or client identity settings.
pub fn profile_fingerprint(config: &OAuth2Config) -> String {
    let canonical = serde_json::json!({
        "authorization_url": config.authorization_url,
        "token_url": config.token_url,
        "client_id": config.client_id,
        "scopes": config.scopes,
        "audience": config.audience,
    });
    URL_SAFE_NO_PAD.encode(Sha256::digest(canonical.to_string().as_bytes()))
}

#[derive(Clone, PartialEq, Eq)]
pub struct CallbackError {
    pub error: String,
    pub description: Option<String>,
}

impl fmt::Debug for CallbackError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CallbackError")
            .field("error", &self.error)
            .finish_non_exhaustive()
    }
}

impl fmt::Display for CallbackError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "authorization server returned error: {}", self.error)
    }
}

/// Parsed callback. The authorization code is redacted from diagnostics.
#[derive(Clone, PartialEq, Eq)]
pub enum Callback {
    Code { code: String },
    Error(CallbackError),
}

impl fmt::Debug for Callback {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Code { .. } => f
                .debug_struct("Callback::Code")
                .field("code", &"[redacted]")
                .finish(),
            Self::Error(error) => f
                .debug_struct("Callback::Error")
                .field("error", &error.error)
                .finish_non_exhaustive(),
        }
    }
}

impl Callback {
    pub fn code(&self) -> Option<&str> {
        if let Self::Code { code } = self {
            Some(code)
        } else {
            None
        }
    }
}

/// Parse a callback request target and enforce exact state matching. State is
/// public but high-entropy, and each flow accepts only one callback.
pub fn parse_callback(target: &str, expected_state: &str) -> CoreResult<Callback> {
    let url = Url::parse(&format!("http://127.0.0.1{target}"))
        .map_err(|_| oauth_error("malformed callback URL"))?;
    if url.path() != CALLBACK_PATH || url.fragment().is_some() {
        return Err(oauth_error("unexpected callback path or fragment"));
    }
    let mut values = BTreeMap::<String, String>::new();
    for (key, value) in url.query_pairs() {
        if values
            .insert(key.into_owned(), value.into_owned())
            .is_some()
        {
            return Err(oauth_error("malformed callback: duplicate parameter"));
        }
    }
    let state = values
        .get("state")
        .ok_or_else(|| oauth_error("callback state is missing"))?;
    if state != expected_state {
        return Err(oauth_error("callback state mismatch"));
    }
    if let Some(error) = values.get("error") {
        if error.is_empty() {
            return Err(oauth_error("callback error is empty"));
        }
        return Ok(Callback::Error(CallbackError {
            error: error.clone(),
            description: values.get("error_description").cloned(),
        }));
    }
    let code = values
        .get("code")
        .filter(|code| !code.is_empty())
        .ok_or_else(|| oauth_error("callback authorization code is missing"))?;
    if values.contains_key("error") {
        return Err(oauth_error("malformed callback: code and error"));
    }
    Ok(Callback::Code { code: code.clone() })
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeExchangeRequest<'a> {
    #[serde(serialize_with = "redact")]
    pub code: &'a str,
    #[serde(serialize_with = "redact")]
    pub code_verifier: &'a str,
    pub redirect_uri: &'a str,
}

impl fmt::Debug for CodeExchangeRequest<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CodeExchangeRequest")
            .field("code", &"[redacted]")
            .field("code_verifier", &"[redacted]")
            .field("redirect_uri", &self.redirect_uri)
            .finish()
    }
}

impl fmt::Debug for RefreshRequest<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RefreshRequest")
            .field("refresh_token", &"[redacted]")
            .finish()
    }
}

fn redact<S: serde::Serializer>(value: &str, serializer: S) -> Result<S::Ok, S::Error> {
    let _ = value;
    serializer.serialize_str("[redacted]")
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RefreshRequest<'a> {
    #[serde(serialize_with = "redact")]
    pub refresh_token: &'a str,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct TokenEndpointError {
    pub error: String,
    #[serde(default)]
    pub error_description: Option<String>,
}

impl fmt::Debug for TokenEndpointError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("TokenEndpointError")
            .field("error", &self.error)
            .finish_non_exhaustive()
    }
}

impl fmt::Display for TokenEndpointError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.error)
    }
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct TokenResponse {
    #[serde(deserialize_with = "deserialize_nonempty_secret")]
    pub access_token: String,
    pub token_type: String,
    #[serde(default, deserialize_with = "deserialize_optional_secret")]
    pub refresh_token: Option<String>,
    pub expires_in: u64,
    #[serde(default)]
    pub scope: Option<String>,
}

fn deserialize_nonempty_secret<'de, D: Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    let value = String::deserialize(d)?;
    if value.trim().is_empty() {
        return Err(serde::de::Error::custom("access_token is empty"));
    }
    Ok(value)
}

fn deserialize_optional_secret<'de, D: Deserializer<'de>>(
    d: D,
) -> Result<Option<String>, D::Error> {
    let value = Option::<String>::deserialize(d)?;
    if value.as_ref().is_some_and(|v| v.trim().is_empty()) {
        return Err(serde::de::Error::custom("refresh_token is empty"));
    }
    Ok(value)
}

impl fmt::Debug for TokenResponse {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("TokenResponse")
            .field("access_token", &"[redacted]")
            .field("token_type", &self.token_type)
            .field(
                "refresh_token",
                &self.refresh_token.as_ref().map(|_| "[redacted]"),
            )
            .field("expires_in", &self.expires_in)
            .field("scope", &self.scope)
            .finish()
    }
}

impl TokenResponse {
    /// Validate provider responses before anything reaches the keychain.
    pub fn validate(&self) -> CoreResult<()> {
        if self.token_type.trim().is_empty() {
            return Err(oauth_error("token_type is empty"));
        }
        if self.expires_in == 0 {
            return Err(oauth_error("expires_in must be greater than zero"));
        }
        if self
            .scope
            .as_ref()
            .is_some_and(|s| s.chars().any(char::is_control))
        {
            return Err(oauth_error("scope contains control characters"));
        }
        Ok(())
    }

    pub fn expires_at(&self, now: u64) -> u64 {
        now.saturating_add(self.expires_in)
    }
}

pub fn is_expired(expires_at: u64, now: u64, skew: Duration) -> bool {
    now.saturating_add(skew.as_secs()) >= expires_at
}

/// Merge a refresh response per RFC 6749 section 6: an omitted refresh token
/// means the existing one remains valid. A rotated token replaces it.
pub fn rotated_refresh_token(existing: Option<&str>, response: &TokenResponse) -> Option<String> {
    response
        .refresh_token
        .clone()
        .or_else(|| existing.map(str::to_owned))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_rfc7636_known_vector() {
        let pkce = Pkce::from_verifier("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk").unwrap();
        assert_eq!(
            pkce.challenge(),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        assert!(!format!("{pkce:?}").contains("dBjft"));
        assert!(Pkce::from_verifier("short").is_err());
        assert!(!format!("{:?}", Pkce::generate()).contains("verifier\":\""));
    }

    #[test]
    fn callback_validates_state_and_errors() {
        let expected = random_state();
        let callback = parse_callback(
            &format!("/callback?state={expected}&code=secret"),
            &expected,
        )
        .unwrap();
        assert_eq!(callback.code(), Some("secret"));
        assert!(!format!("{callback:?}").contains("secret"));
        assert!(parse_callback("/callback?state=wrong&code=x", &expected).is_err());
        assert!(parse_callback("/callback?code=x", &expected).is_err());
        assert!(parse_callback("/callback?state=a&state=a&code=x", "a").is_err());
        assert!(parse_callback("/callback?state=a", "a").is_err());
        assert!(parse_callback("/callback?state=a&code=x#fragment", "a").is_err());
        let callback = parse_callback(
            "/callback?state=a&error=access_denied&error_description=no",
            "a",
        )
        .unwrap();
        assert!(matches!(callback, Callback::Error(_)));
    }

    #[test]
    fn expiry_uses_skew() {
        assert!(is_expired(100, 70, REFRESH_SKEW));
        assert!(!is_expired(101, 70, REFRESH_SKEW));
    }

    #[test]
    fn validates_token_response_and_rotation() {
        let response: TokenResponse = serde_json::from_str(
            r#"{"access_token":"at","token_type":"Bearer","expires_in":3600}"#,
        )
        .unwrap();
        response.validate().unwrap();
        assert_eq!(
            rotated_refresh_token(Some("old"), &response).as_deref(),
            Some("old")
        );
        let rotated: TokenResponse = serde_json::from_str(
            r#"{"access_token":"at","token_type":"Bearer","refresh_token":"new","expires_in":60}"#,
        )
        .unwrap();
        assert_eq!(
            rotated_refresh_token(Some("old"), &rotated).as_deref(),
            Some("new")
        );
        assert!(!format!("{rotated:?}").contains("\"new\""));
        assert!(
            serde_json::from_str::<TokenResponse>(
                r#"{"access_token":"","token_type":"Bearer","expires_in":60}"#
            )
            .is_err()
        );
        assert!(
            serde_json::from_str::<TokenResponse>(
                r#"{"access_token":"at","token_type":"","expires_in":60}"#
            )
            .unwrap()
            .validate()
            .is_err()
        );
        assert!(
            serde_json::from_str::<TokenResponse>(
                r#"{"access_token":"at","token_type":"Bearer","expires_in":0}"#
            )
            .unwrap()
            .validate()
            .is_err()
        );
    }

    #[test]
    fn endpoint_and_identity_validation() {
        assert!(validate_token_url("http://example.test/token", false).is_err());
        assert!(validate_token_url("http://example.test/token", true).is_err());
        assert!(validate_token_url("http://127.0.0.1:1234/token", true).is_ok());
        assert!(validate_token_url("http://localhost:1234/token", true).is_err());
        let config = OAuth2Config {
            profile_id: "one".into(),
            authorization_url: "https://example.test/auth".into(),
            token_url: "https://example.test/token".into(),
            client_id: "client".into(),
            scopes: vec!["read".into()],
            audience: None,
            callback_port: None,
            token_ref: None,
        };
        let mut changed = config.clone();
        changed.client_id = "different".into();
        assert_ne!(profile_fingerprint(&config), profile_fingerprint(&changed));
        changed = config.clone();
        changed.callback_port = Some(1234);
        assert_eq!(profile_fingerprint(&config), profile_fingerprint(&changed));
        let pkce = Pkce::generate();
        let url =
            authorization_url(&config, "http://127.0.0.1/callback", "state-value", &pkce).unwrap();
        assert!(url.contains("code_challenge_method=S256"));
        assert!(url.contains("scope=read"));
        assert!(!url.contains(pkce.verifier()));
        let request = CodeExchangeRequest {
            code: "private-code",
            code_verifier: "private-verifier",
            redirect_uri: "http://127.0.0.1/callback",
        };
        let rendered = format!("{request:?}");
        assert!(!rendered.contains("private-code"));
        assert!(!rendered.contains("private-verifier"));
        let json = serde_json::to_string(&request).unwrap();
        assert!(!json.contains("private-code"));
        assert!(!json.contains("private-verifier"));
    }
}
