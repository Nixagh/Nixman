//! Nixman core engine.
//!
//! This crate owns everything sensitive: the HTTP engine, variable resolution,
//! the JavaScript sandbox, file storage, and Postman compatibility. It must not
//! depend on Tauri so it can be reused by a future CLI runner and tested with
//! plain temp directories.

pub mod error;
pub mod grpc;
pub mod http;
pub mod model;
pub mod oauth2;
pub mod openapi;
pub mod postman;
pub mod script;
pub mod secrets;
pub mod storage;
pub mod tls;
pub mod vars;
pub mod ws;

pub use error::{CoreError, CoreResult};

/// Version of the core crate.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_is_not_empty() {
        assert!(!VERSION.is_empty());
    }

    #[test]
    fn error_codes_are_stable() {
        assert_eq!(CoreError::Validation("x".into()).code(), "VALIDATION");
        assert_eq!(CoreError::NotFound("x".into()).code(), "NOT_FOUND");
        assert_eq!(CoreError::Timeout.code(), "TIMEOUT");
        assert_eq!(CoreError::Cancelled.code(), "CANCELLED");
        assert_eq!(CoreError::Internal("x".into()).code(), "INTERNAL");
    }
}
