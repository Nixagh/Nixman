use thiserror::Error;

/// Result alias used across the core crate.
pub type CoreResult<T> = Result<T, CoreError>;

/// Error taxonomy shared by every core module.
///
/// Variants map 1:1 to IPC error codes; see [`CoreError::code`].
#[derive(Debug, Error)]
pub enum CoreError {
    #[error("validation failed: {0}")]
    Validation(String),

    #[error("not found: {0}")]
    NotFound(String),

    #[error("io error: {0}")]
    Io(String),

    #[error("parse error: {0}")]
    Parse(String),

    #[error("could not build request: {0}")]
    HttpBuild(String),

    #[error("network error: {0}")]
    Network(String),

    #[error("request timed out")]
    Timeout,

    #[error("tls error: {0}")]
    Tls(String),

    #[error("request cancelled")]
    Cancelled,

    #[error("keychain error: {0}")]
    Keychain(String),

    #[error("OAuth2 error: {0}")]
    OAuth(String),

    #[error("authorization required")]
    AuthRequired,

    #[error("script error: {0}")]
    Script(String),

    #[error("import failed: {0}")]
    Import(String),

    #[error("export failed: {0}")]
    Export(String),

    #[error("internal error: {0}")]
    Internal(String),
}

impl CoreError {
    /// Stable machine-readable code exposed to the UI.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Validation(_) => "VALIDATION",
            Self::NotFound(_) => "NOT_FOUND",
            Self::Io(_) => "IO",
            Self::Parse(_) => "PARSE",
            Self::HttpBuild(_) => "HTTP_BUILD",
            Self::Network(_) => "NETWORK",
            Self::Timeout => "TIMEOUT",
            Self::Tls(_) => "TLS",
            Self::Cancelled => "CANCELLED",
            Self::Keychain(_) => "KEYCHAIN",
            Self::OAuth(_) => "OAUTH",
            Self::AuthRequired => "AUTH_REQUIRED",
            Self::Script(_) => "SCRIPT",
            Self::Import(_) => "IMPORT",
            Self::Export(_) => "EXPORT",
            Self::Internal(_) => "INTERNAL",
        }
    }

    /// Whether retrying the same operation may succeed without user changes.
    pub fn retryable(&self) -> bool {
        matches!(self, Self::Network(_) | Self::Timeout | Self::OAuth(_))
    }
}
