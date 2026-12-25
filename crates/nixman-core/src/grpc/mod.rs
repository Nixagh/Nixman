//! gRPC descriptor compilation, message validation and dynamic transport.

pub mod proto;

pub use proto::{
    CompiledProtos, GrpcMethodInfo, GrpcServiceInfo, MAX_IMPORT_DEPTH, MAX_PROTO_FILE_BYTES,
    MAX_PROTO_FILES, MAX_TOTAL_PROTO_BYTES, ProtoCatalog, ProtoFileSummary, compile_protos,
    decode_bytes_to_json, encode_json_for_descriptor, method_kind, sample_json_for_message,
    sample_json_string, validate_proto_file_name,
};
