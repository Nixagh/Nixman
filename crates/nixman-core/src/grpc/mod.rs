//! gRPC descriptor compilation, message validation and dynamic transport.

pub mod client;
pub mod events;
pub mod proto;

pub use client::{BytesCodec, BytesDecoder, BytesEncoder, GrpcEventSink, invoke};
pub use events::{
    CONNECT_TIMEOUT_MS, GrpcCallResult, GrpcCallSpec, GrpcEvent, MAX_DEADLINE_MS,
    MAX_MESSAGE_BYTES, MAX_METADATA_ENTRIES, MAX_STREAM_BYTES, MAX_STREAM_MESSAGES,
    MIN_DEADLINE_MS,
};
pub use proto::{
    CompiledProtos, GrpcMethodInfo, GrpcServiceInfo, MAX_IMPORT_DEPTH, MAX_PROTO_FILE_BYTES,
    MAX_PROTO_FILES, MAX_TOTAL_PROTO_BYTES, ProtoCatalog, ProtoFileSummary, compile_protos,
    decode_bytes_to_json, encode_json_for_descriptor, method_kind, sample_json_for_message,
    sample_json_string, validate_proto_file_name,
};
