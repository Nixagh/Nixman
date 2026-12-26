//! Domain model: collections, folders, requests, environments and variables.

pub mod collection;
pub mod cookie;
pub mod environment;
pub mod history;
pub mod request;
pub mod response;
pub mod runs;
pub mod settings;

pub use collection::{
    Auth, Collection, CollectionExportReport, Folder, GrpcConfig, GrpcMethodKind, Item,
    OAuth2Config, PathVariable, ProtoFile, Request, RequestProtocol, RequestSettings, Scripts,
    UrlSpec, Variable,
};
pub use cookie::{CookieInfo, ResponseCookie};
pub use environment::{Environment, LibrarySnapshot};
pub use history::{
    HistoryEntry, HistoryHeader, HistoryMeta, HistoryRequestSnapshot, HistoryResponseSnapshot,
};
pub use request::{FormEntry, HeaderEntry, NetworkOptions, RequestBody, RequestSpec};
pub use response::{
    BodyBytesResponse, BodyKind, BodyTextResponse, ResponseBody, ResponseEnvelope, ResponseHeader,
    Timings,
};
pub use runs::{RunOptionsSnapshot, RunPlanInfo, RunRecord, RunStats, RunStepRecord};
pub use settings::AppSettings;

pub fn new_id() -> String {
    uuid::Uuid::now_v7().to_string()
}
