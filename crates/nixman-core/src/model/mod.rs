//! Domain model: request/response DTOs shared by the HTTP engine and IPC.

pub mod request;
pub mod response;

pub use request::{HeaderEntry, RequestBody, RequestSpec};
pub use response::{
    BodyKind, BodyTextResponse, ResponseBody, ResponseEnvelope, ResponseHeader, Timings,
};
