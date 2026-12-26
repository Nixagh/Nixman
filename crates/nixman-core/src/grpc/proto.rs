use std::collections::{HashMap, HashSet};
use std::path::Path;

use prost::Message as _;
use prost_reflect::{
    DescriptorPool, DeserializeOptions, DynamicMessage, FieldDescriptor, FileDescriptor, Kind,
    MessageDescriptor, MethodDescriptor, SerializeOptions,
};
use protox::file::{ChainFileResolver, File, FileResolver, GoogleFileResolver};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::error::{CoreError, CoreResult};
use crate::model::{GrpcMethodKind, ProtoFile};

pub const MAX_PROTO_FILE_BYTES: usize = 1024 * 1024;
pub const MAX_PROTO_FILES: usize = 50;
pub const MAX_IMPORT_DEPTH: usize = 20;
pub const MAX_TOTAL_PROTO_BYTES: usize = 16 * 1024 * 1024;
const MAX_SAMPLE_DEPTH: usize = 8;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProtoFileSummary {
    pub name: String,
    pub package: String,
    pub services_count: u32,
    pub messages_count: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GrpcMethodInfo {
    pub name: String,
    pub full_name: String,
    pub path: String,
    pub input_type: String,
    pub output_type: String,
    pub kind: GrpcMethodKind,
    pub supported: bool,
    pub sample_request_json: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GrpcServiceInfo {
    pub full_name: String,
    pub name: String,
    pub package: String,
    pub methods: Vec<GrpcMethodInfo>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProtoCatalog {
    pub files: Vec<ProtoFileSummary>,
    pub services: Vec<GrpcServiceInfo>,
}

#[derive(Debug, Clone)]
pub struct CompiledProtos {
    pool: DescriptorPool,
    catalog: ProtoCatalog,
}

impl CompiledProtos {
    pub fn pool(&self) -> &DescriptorPool {
        &self.pool
    }

    pub fn catalog(&self) -> &ProtoCatalog {
        &self.catalog
    }

    pub fn find_method(
        &self,
        service_full_name: &str,
        method_name: &str,
    ) -> CoreResult<MethodDescriptor> {
        let service_name = service_full_name.trim();
        let method = method_name.trim();
        if service_name.is_empty() {
            return Err(CoreError::Validation(
                "gRPC service name is required".to_owned(),
            ));
        }
        if method.is_empty() {
            return Err(CoreError::Validation(
                "gRPC method name is required".to_owned(),
            ));
        }
        let service = self.pool.get_service_by_name(service_name).ok_or_else(|| {
            CoreError::NotFound(format!(
                "gRPC service '{service_name}' not found in loaded protos"
            ))
        })?;
        service
            .methods()
            .find(|item| item.name() == method)
            .ok_or_else(|| {
                CoreError::NotFound(format!(
                    "gRPC method '{method}' not found on service '{service_name}'"
                ))
            })
    }

    pub fn validate_json_message(
        &self,
        service_full_name: &str,
        method_name: &str,
        json_input: &str,
    ) -> CoreResult<()> {
        let method = self.find_method(service_full_name, method_name)?;
        let _ = encode_json_for_descriptor(&method.input(), json_input)?;
        Ok(())
    }

    pub fn encode_request_json(
        &self,
        service_full_name: &str,
        method_name: &str,
        json_input: &str,
    ) -> CoreResult<Vec<u8>> {
        let method = self.find_method(service_full_name, method_name)?;
        encode_json_for_descriptor(&method.input(), json_input)
    }

    pub fn decode_response_bytes(
        &self,
        service_full_name: &str,
        method_name: &str,
        wire_bytes: &[u8],
    ) -> CoreResult<String> {
        let method = self.find_method(service_full_name, method_name)?;
        decode_bytes_to_json(&method.output(), wire_bytes)
    }
}

pub fn validate_proto_file_name(raw_name: &str) -> CoreResult<String> {
    let trimmed = raw_name.trim();
    if trimmed.is_empty() {
        return Err(CoreError::Validation(
            "proto file name must not be empty".to_owned(),
        ));
    }
    if trimmed.chars().any(char::is_control) {
        return Err(CoreError::Validation(format!(
            "proto file name '{trimmed}' contains control characters"
        )));
    }
    let normalized = trimmed.replace('\\', "/");
    if normalized.starts_with('/') || has_windows_drive_prefix(&normalized) {
        return Err(CoreError::Validation(format!(
            "proto file name '{trimmed}' must be a relative path"
        )));
    }
    let mut parts = Vec::new();
    for (idx, segment) in normalized.split('/').enumerate() {
        if segment == "." && idx == 0 {
            continue;
        }
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(CoreError::Validation(format!(
                "proto file name '{trimmed}' contains an invalid path segment"
            )));
        }
        parts.push(segment);
    }
    if parts.is_empty() {
        return Err(CoreError::Validation(format!(
            "proto file name '{trimmed}' is invalid"
        )));
    }
    let clean = parts.join("/");
    if !clean.ends_with(".proto") {
        return Err(CoreError::Validation(format!(
            "proto file '{clean}' must end with .proto"
        )));
    }
    Ok(clean)
}

fn has_windows_drive_prefix(path: &str) -> bool {
    let bytes = path.as_bytes();
    bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
}

struct MemoryFileResolver {
    files: HashMap<String, String>,
}

impl FileResolver for MemoryFileResolver {
    fn resolve_path(&self, path: &Path) -> Option<String> {
        let normalized = path.to_string_lossy().replace('\\', "/");
        if self.files.contains_key(&normalized) {
            Some(normalized)
        } else {
            None
        }
    }

    fn open_file(&self, name: &str) -> Result<File, protox::Error> {
        let normalized = name.replace('\\', "/");
        match self.files.get(&normalized) {
            Some(source) => File::from_source(&normalized, source),
            None => Err(protox::Error::file_not_found(name)),
        }
    }
}

pub fn compile_protos(files: &[ProtoFile]) -> CoreResult<CompiledProtos> {
    if files.len() > MAX_PROTO_FILES {
        return Err(CoreError::Validation(format!(
            "too many proto files ({}, limit is {MAX_PROTO_FILES})",
            files.len()
        )));
    }
    if files.is_empty() {
        return Ok(CompiledProtos {
            pool: DescriptorPool::new(),
            catalog: ProtoCatalog::default(),
        });
    }

    let mut total_bytes = 0usize;
    let mut map = HashMap::with_capacity(files.len());
    let mut ordered_names = Vec::with_capacity(files.len());

    for file in files {
        let name = validate_proto_file_name(&file.name)?;
        let len = file.content.len();
        if len > MAX_PROTO_FILE_BYTES {
            return Err(CoreError::Validation(format!(
                "proto file '{name}' exceeds the 1MB size limit ({len} bytes)"
            )));
        }
        total_bytes = total_bytes.saturating_add(len);
        if total_bytes > MAX_TOTAL_PROTO_BYTES {
            return Err(CoreError::Validation(format!(
                "combined proto files exceed the {}MB limit",
                MAX_TOTAL_PROTO_BYTES / (1024 * 1024)
            )));
        }
        if map.insert(name.clone(), file.content.clone()).is_some() {
            return Err(CoreError::Validation(format!(
                "duplicate proto file name '{name}'"
            )));
        }
        ordered_names.push(name);
    }

    // Only user-supplied in-memory sources and protobuf well-known types are resolvable;
    // the local filesystem is never exposed to proto `import` statements.
    let mut chain = ChainFileResolver::new();
    chain.add(MemoryFileResolver { files: map });
    chain.add(GoogleFileResolver::new());

    let mut compiler = protox::Compiler::with_file_resolver(chain);
    compiler.include_imports(true);
    compiler.include_source_info(false);

    for name in &ordered_names {
        compiler
            .open_file(name)
            .map_err(|err| CoreError::Parse(format!("failed to compile proto '{name}': {err}")))?;
    }

    let pool = compiler.descriptor_pool();
    enforce_import_depth(&pool)?;

    let user_file_set: HashSet<&str> = ordered_names.iter().map(String::as_str).collect();
    let catalog = build_catalog(&pool, &user_file_set);

    Ok(CompiledProtos { pool, catalog })
}

fn enforce_import_depth(pool: &DescriptorPool) -> CoreResult<()> {
    let mut depths: HashMap<String, usize> = HashMap::new();
    for file in pool.files() {
        let depth = compute_import_depth(&file, &mut depths);
        if depth > MAX_IMPORT_DEPTH {
            return Err(CoreError::Validation(format!(
                "proto import depth for '{}' is {depth}, exceeding limit of {MAX_IMPORT_DEPTH}",
                file.name()
            )));
        }
    }
    Ok(())
}

fn compute_import_depth(file: &FileDescriptor, memo: &mut HashMap<String, usize>) -> usize {
    if let Some(&cached) = memo.get(file.name()) {
        return cached;
    }
    let depth = file
        .dependencies()
        .map(|dep| 1 + compute_import_depth(&dep, memo))
        .max()
        .unwrap_or(0);
    memo.insert(file.name().to_owned(), depth);
    depth
}

fn build_catalog(pool: &DescriptorPool, user_files: &HashSet<&str>) -> ProtoCatalog {
    let mut files: Vec<ProtoFileSummary> = pool
        .files()
        .filter(|file| user_files.contains(file.name()))
        .map(|file| ProtoFileSummary {
            name: file.name().to_owned(),
            package: file.package_name().to_owned(),
            services_count: file.services().count() as u32,
            messages_count: file.messages().count() as u32,
        })
        .collect();
    files.sort_by(|left, right| left.name.cmp(&right.name));

    let mut services: Vec<GrpcServiceInfo> = pool
        .files()
        .filter(|file| user_files.contains(file.name()))
        .flat_map(|file| {
            let package = file.package_name().to_owned();
            file.services()
                .map(move |service| {
                    let service_full = service.full_name().to_owned();
                    let methods = service
                        .methods()
                        .map(|method| {
                            let kind = method_kind(&method);
                            let supported = matches!(
                                kind,
                                GrpcMethodKind::Unary | GrpcMethodKind::ServerStreaming
                            );
                            let sample = sample_json_string(&method.input());
                            GrpcMethodInfo {
                                name: method.name().to_owned(),
                                full_name: method.full_name().to_owned(),
                                path: format!("/{service_full}/{}", method.name()),
                                input_type: method.input().full_name().to_owned(),
                                output_type: method.output().full_name().to_owned(),
                                kind,
                                supported,
                                sample_request_json: sample,
                            }
                        })
                        .collect();
                    GrpcServiceInfo {
                        full_name: service_full,
                        name: service.name().to_owned(),
                        package: package.clone(),
                        methods,
                    }
                })
                .collect::<Vec<_>>()
        })
        .collect();
    services.sort_by(|left, right| left.full_name.cmp(&right.full_name));

    ProtoCatalog { files, services }
}

pub fn method_kind(method: &MethodDescriptor) -> GrpcMethodKind {
    match (method.is_client_streaming(), method.is_server_streaming()) {
        (false, false) => GrpcMethodKind::Unary,
        (false, true) => GrpcMethodKind::ServerStreaming,
        (true, false) => GrpcMethodKind::ClientStreaming,
        (true, true) => GrpcMethodKind::BidiStreaming,
    }
}

pub fn encode_json_for_descriptor(
    descriptor: &MessageDescriptor,
    json_input: &str,
) -> CoreResult<Vec<u8>> {
    let trimmed = json_input.trim();
    let source = if trimmed.is_empty() { "{}" } else { trimmed };
    let mut deserializer = serde_json::Deserializer::from_str(source);
    let options = DeserializeOptions::new().deny_unknown_fields(true);
    let message =
        DynamicMessage::deserialize_with_options(descriptor.clone(), &mut deserializer, &options)
            .map_err(|err| {
            CoreError::Validation(format!(
                "invalid JSON for {}: {err}",
                descriptor.full_name()
            ))
        })?;
    deserializer.end().map_err(|err| {
        CoreError::Validation(format!(
            "trailing characters in JSON for {}: {err}",
            descriptor.full_name()
        ))
    })?;
    Ok(message.encode_to_vec())
}

pub fn decode_bytes_to_json(
    descriptor: &MessageDescriptor,
    wire_bytes: &[u8],
) -> CoreResult<String> {
    let message = DynamicMessage::decode(descriptor.clone(), wire_bytes).map_err(|err| {
        CoreError::Parse(format!(
            "failed to decode {} protobuf payload: {err}",
            descriptor.full_name()
        ))
    })?;
    let options = SerializeOptions::new().skip_default_fields(false);
    let mut out = Vec::new();
    let mut serializer = serde_json::Serializer::pretty(&mut out);
    message
        .serialize_with_options(&mut serializer, &options)
        .map_err(|err| {
            CoreError::Parse(format!(
                "failed to serialize {} to JSON: {err}",
                descriptor.full_name()
            ))
        })?;
    String::from_utf8(out).map_err(|err| CoreError::Parse(format!("non-UTF-8 JSON output: {err}")))
}

pub fn sample_json_string(descriptor: &MessageDescriptor) -> String {
    let value = sample_json_for_message(descriptor);
    serde_json::to_string_pretty(&value).unwrap_or_else(|_| "{}".to_owned())
}

pub fn sample_json_for_message(descriptor: &MessageDescriptor) -> Value {
    let mut visited = HashSet::new();
    sample_message_inner(descriptor, &mut visited, 0)
}

fn sample_message_inner(
    descriptor: &MessageDescriptor,
    visited: &mut HashSet<String>,
    depth: usize,
) -> Value {
    if let Some(wkt) = well_known_sample(descriptor.full_name()) {
        return wkt;
    }
    if depth >= MAX_SAMPLE_DEPTH || !visited.insert(descriptor.full_name().to_owned()) {
        return Value::Object(Map::new());
    }

    let mut object = Map::new();
    let mut seen_oneofs = HashSet::new();

    for field in descriptor.fields() {
        if let Some(oneof) = field.containing_oneof() {
            // Proto3 `optional` creates a synthetic single-field oneof; keep those,
            // while real oneofs emit only the first branch so the sample validates.
            if !oneof.is_synthetic() && !seen_oneofs.insert(oneof.name().to_owned()) {
                continue;
            }
        }
        let sample = sample_field(&field, visited, depth + 1);
        object.insert(field.json_name().to_owned(), sample);
    }

    visited.remove(descriptor.full_name());
    Value::Object(object)
}

fn sample_field(field: &FieldDescriptor, visited: &mut HashSet<String>, depth: usize) -> Value {
    if field.is_map() {
        if let Kind::Message(entry) = field.kind() {
            let mut map = Map::new();
            let key = map_key_sample(&entry.map_entry_key_field());
            let val = sample_kind(&entry.map_entry_value_field().kind(), visited, depth);
            map.insert(key, val);
            return Value::Object(map);
        }
        return Value::Object(Map::new());
    }
    if field.is_list() {
        if let Kind::Message(nested) = field.kind()
            && (depth >= MAX_SAMPLE_DEPTH || visited.contains(nested.full_name()))
        {
            return Value::Array(Vec::new());
        }
        return Value::Array(vec![sample_kind(&field.kind(), visited, depth)]);
    }
    sample_kind(&field.kind(), visited, depth)
}

fn map_key_sample(field: &FieldDescriptor) -> String {
    match field.kind() {
        Kind::Bool => "false".to_owned(),
        Kind::Int32
        | Kind::Int64
        | Kind::Sint32
        | Kind::Sint64
        | Kind::Sfixed32
        | Kind::Sfixed64
        | Kind::Uint32
        | Kind::Uint64
        | Kind::Fixed32
        | Kind::Fixed64 => "0".to_owned(),
        _ => "key".to_owned(),
    }
}

fn sample_kind(kind: &Kind, visited: &mut HashSet<String>, depth: usize) -> Value {
    match kind {
        Kind::Double | Kind::Float => Value::from(0.0),
        Kind::Int32 | Kind::Sint32 | Kind::Sfixed32 | Kind::Uint32 | Kind::Fixed32 => {
            Value::from(0)
        }
        Kind::Int64 | Kind::Sint64 | Kind::Sfixed64 | Kind::Uint64 | Kind::Fixed64 => {
            Value::String("0".to_owned())
        }
        Kind::Bool => Value::Bool(false),
        Kind::String | Kind::Bytes => Value::String(String::new()),
        Kind::Enum(enum_desc) => enum_desc
            .values()
            .next()
            .map(|value| Value::String(value.name().to_owned()))
            .unwrap_or_else(|| Value::from(0)),
        Kind::Message(msg_desc) => sample_message_inner(msg_desc, visited, depth),
    }
}

fn well_known_sample(full_name: &str) -> Option<Value> {
    match full_name {
        "google.protobuf.Timestamp" => Some(Value::String("1970-01-01T00:00:00Z".to_owned())),
        "google.protobuf.Duration" => Some(Value::String("0s".to_owned())),
        "google.protobuf.Empty" | "google.protobuf.Struct" | "google.protobuf.Any" => {
            Some(Value::Object(Map::new()))
        }
        "google.protobuf.Value" => Some(Value::Null),
        "google.protobuf.ListValue" => Some(Value::Array(Vec::new())),
        "google.protobuf.FieldMask"
        | "google.protobuf.StringValue"
        | "google.protobuf.BytesValue" => Some(Value::String(String::new())),
        "google.protobuf.BoolValue" => Some(Value::Bool(false)),
        "google.protobuf.Int32Value" | "google.protobuf.UInt32Value" => Some(Value::from(0)),
        "google.protobuf.FloatValue" | "google.protobuf.DoubleValue" => Some(Value::from(0.0)),
        "google.protobuf.Int64Value" | "google.protobuf.UInt64Value" => {
            Some(Value::String("0".to_owned()))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn proto(name: &str, content: &str) -> ProtoFile {
        ProtoFile {
            id: format!("id-{name}"),
            name: name.to_owned(),
            content: content.to_owned(),
            size_bytes: content.len() as u32,
        }
    }

    #[test]
    fn compiles_unary_and_streaming_services_with_well_known_types() {
        let files = vec![
            proto(
                "common/money.proto",
                r#"
                syntax = "proto3";
                package common.v1;
                message Money {
                  string currency = 1;
                  int64 amount_minor = 2;
                }
                "#,
            ),
            proto(
                "payments/v1/payment.proto",
                r#"
                syntax = "proto3";
                package payments.v1;
                import "common/money.proto";
                import "google/protobuf/timestamp.proto";
                import "google/protobuf/empty.proto";

                enum Status {
                  STATUS_UNSPECIFIED = 0;
                  STATUS_PAID = 1;
                }

                message GetPaymentRequest {
                  string payment_id = 1;
                  optional bool include_events = 2;
                  repeated string tags = 3;
                  map<string, int32> limits = 4;
                  oneof filter {
                    string account_id = 5;
                    int64 sequence = 6;
                  }
                  Status status = 7;
                  google.protobuf.Timestamp since = 8;
                  common.v1.Money min_amount = 9;
                }

                message Payment {
                  string id = 1;
                  common.v1.Money amount = 2;
                  Status status = 3;
                }

                service PaymentService {
                  rpc GetPayment(GetPaymentRequest) returns (Payment);
                  rpc WatchPayments(google.protobuf.Empty) returns (stream Payment);
                  rpc UploadPayments(stream Payment) returns (google.protobuf.Empty);
                  rpc SyncPayments(stream Payment) returns (stream Payment);
                }
                "#,
            ),
        ];

        let compiled = compile_protos(&files).expect("compile protos");
        let catalog = compiled.catalog();
        assert_eq!(catalog.files.len(), 2);
        assert_eq!(catalog.services.len(), 1);

        let svc = &catalog.services[0];
        assert_eq!(svc.full_name, "payments.v1.PaymentService");
        assert_eq!(svc.package, "payments.v1");
        assert_eq!(svc.methods.len(), 4);

        assert_eq!(svc.methods[0].name, "GetPayment");
        assert_eq!(
            svc.methods[0].path,
            "/payments.v1.PaymentService/GetPayment"
        );
        assert_eq!(svc.methods[0].kind, GrpcMethodKind::Unary);
        assert!(svc.methods[0].supported);

        assert_eq!(svc.methods[1].kind, GrpcMethodKind::ServerStreaming);
        assert!(svc.methods[1].supported);

        assert_eq!(svc.methods[2].kind, GrpcMethodKind::ClientStreaming);
        assert!(!svc.methods[2].supported);

        assert_eq!(svc.methods[3].kind, GrpcMethodKind::BidiStreaming);
        assert!(!svc.methods[3].supported);

        for method in &svc.methods {
            compiled
                .validate_json_message(&svc.full_name, &method.name, &method.sample_request_json)
                .unwrap_or_else(|err| {
                    panic!("sample JSON for {} must validate: {err}", method.name)
                });
        }
    }

    #[test]
    fn encodes_and_decodes_roundtrip_and_rejects_unknown_fields() {
        let files = vec![proto(
            "echo.proto",
            r#"
            syntax = "proto3";
            package echo.v1;
            message EchoRequest {
              string text = 1;
              int32 repeat = 2;
            }
            message EchoResponse {
              string text = 1;
              int32 count = 2;
            }
            service EchoService {
              rpc Echo(EchoRequest) returns (EchoResponse);
            }
            "#,
        )];
        let compiled = compile_protos(&files).expect("compile");

        let bytes = compiled
            .encode_request_json(
                "echo.v1.EchoService",
                "Echo",
                r#"{"text":"xin chào","repeat":3}"#,
            )
            .expect("encode request");
        assert!(!bytes.is_empty());

        let unknown = compiled
            .validate_json_message("echo.v1.EchoService", "Echo", r#"{"unknownField":1}"#)
            .expect_err("unknown field must fail");
        assert_eq!(unknown.code(), "VALIDATION");

        let trailing = compiled
            .validate_json_message("echo.v1.EchoService", "Echo", r#"{"text":"ok"} trailing"#)
            .expect_err("trailing tokens must fail");
        assert_eq!(trailing.code(), "VALIDATION");

        let method = compiled
            .find_method("echo.v1.EchoService", "Echo")
            .expect("method");
        let resp_bytes =
            encode_json_for_descriptor(&method.output(), r#"{"text":"hello","count":0}"#)
                .expect("encode response");
        let decoded = compiled
            .decode_response_bytes("echo.v1.EchoService", "Echo", &resp_bytes)
            .expect("decode response");
        let parsed: Value = serde_json::from_str(&decoded).expect("valid json");
        assert_eq!(parsed["text"], "hello");
        assert_eq!(parsed["count"], 0);
    }

    #[test]
    fn recursive_message_sample_terminates_and_validates() {
        let files = vec![proto(
            "tree.proto",
            r#"
            syntax = "proto3";
            package tree.v1;
            message Node {
              string name = 1;
              Node parent = 2;
              repeated Node children = 3;
            }
            service TreeService {
              rpc Walk(Node) returns (Node);
            }
            "#,
        )];
        let compiled = compile_protos(&files).expect("compile");
        let sample = &compiled.catalog().services[0].methods[0].sample_request_json;
        compiled
            .validate_json_message("tree.v1.TreeService", "Walk", sample)
            .expect("recursive sample must validate");
    }

    #[test]
    fn rejects_path_traversal_and_filesystem_imports() {
        assert!(validate_proto_file_name("../secret.proto").is_err());
        assert!(validate_proto_file_name("/etc/passwd.proto").is_err());
        assert!(validate_proto_file_name(r"C:\secret.proto").is_err());
        assert!(validate_proto_file_name("notes.txt").is_err());
        assert_eq!(
            validate_proto_file_name(r".\api\v1\svc.proto").expect("normalize"),
            "api/v1/svc.proto"
        );

        let files = vec![proto(
            "evil.proto",
            r#"
            syntax = "proto3";
            import "Cargo.toml";
            message Evil { string x = 1; }
            "#,
        )];
        let err = compile_protos(&files).expect_err("must not read host filesystem");
        assert_eq!(err.code(), "PARSE");
    }

    #[test]
    fn enforces_file_size_file_count_and_import_depth_limits() {
        let big = "a".repeat(MAX_PROTO_FILE_BYTES + 1);
        let err = compile_protos(&[proto("big.proto", &big)]).expect_err("size cap");
        assert_eq!(err.code(), "VALIDATION");

        let too_many: Vec<ProtoFile> = (0..=MAX_PROTO_FILES)
            .map(|idx| proto(&format!("f{idx}.proto"), "syntax = \"proto3\";"))
            .collect();
        let err = compile_protos(&too_many).expect_err("count cap");
        assert_eq!(err.code(), "VALIDATION");

        // Chain of 22 files -> depth 21 > MAX_IMPORT_DEPTH (20).
        let mut chain = Vec::new();
        for idx in 0..=21 {
            let content = if idx == 0 {
                "syntax = \"proto3\"; message M0 { string a = 1; }".to_owned()
            } else {
                format!(
                    "syntax = \"proto3\"; import \"c{}.proto\"; message M{idx} {{ M{} prev = 1; }}",
                    idx - 1,
                    idx - 1
                )
            };
            chain.push(proto(&format!("c{idx}.proto"), &content));
        }
        let err = compile_protos(&chain).expect_err("import depth cap");
        assert_eq!(err.code(), "VALIDATION");
    }
}
