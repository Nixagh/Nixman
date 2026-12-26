import type {
  GrpcCallSpec_Serialize,
  GrpcConfig_Serialize,
  GrpcMethodKind,
  GrpcServiceInfo,
  HeaderEntry_Serialize,
  ProtoCatalog,
  ProtoFile,
} from "./ipc/bindings";
import { newId } from "./id";
import { createRow, ensureTrailingRow, type KeyValueRow } from "./rows";
import type { Draft, GrpcDraft } from "./requestTypes";

/** Mirrors the shell bounds in `nixman_core::grpc::events`; a value outside them is rejected. */
export const GRPC_DEADLINE_MIN_MS = 100;
export const GRPC_DEADLINE_MAX_MS = 600_000;
/**
 * Mirrors `MAX_CACHED_SCOPES` in `src-tauri/src/commands/grpc.rs`. The shell drops every other
 * descriptor set when a new scope pushes the cache past this, so the store memo has to forget the
 * same scopes — otherwise it keeps answering "already compiled" for descriptors that are gone and
 * every call then fails with a stale-scope error the UI cannot recover from.
 */
export const GRPC_MAX_CACHED_SCOPES = 16;

export const GRPC_DEADLINE_DEFAULT_MS = 30_000;

/** What a brand-new saved gRPC request carries; mirrors the Rust `GrpcConfig::default`. */
export function emptyGrpcConfig(): GrpcConfig_Serialize {
  return {
    service: "",
    method: "",
    message: "{}",
    metadata: [],
    deadlineMs: GRPC_DEADLINE_DEFAULT_MS,
  };
}

export function defaultGrpcDraft(): GrpcDraft {
  return {
    service: "",
    method: "",
    message: "{}",
    metadata: [createRow()],
    deadlineMs: GRPC_DEADLINE_DEFAULT_MS,
  };
}

export function normalizeGrpcDraft(value: unknown): GrpcDraft {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const rows = Array.isArray(record.metadata)
    ? record.metadata
        .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object")
        .map((row) =>
          createRow({
            key: typeof row.key === "string" ? row.key : "",
            value: typeof row.value === "string" ? row.value : "",
            enabled: row.enabled !== false,
            ...(typeof row.secretRef === "string" ? { secretRef: row.secretRef } : {}),
          }),
        )
    : [];
  return {
    service: typeof record.service === "string" ? record.service : "",
    method: typeof record.method === "string" ? record.method : "",
    message: typeof record.message === "string" ? record.message : "{}",
    metadata: ensureTrailingRow(rows),
    deadlineMs: normalizeDeadlineMs(record.deadlineMs),
  };
}

export function normalizeDeadlineMs(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    return GRPC_DEADLINE_DEFAULT_MS;
  }
  return Math.min(GRPC_DEADLINE_MAX_MS, Math.max(GRPC_DEADLINE_MIN_MS, Math.round(parsed)));
}

/** Rows the shell will actually read: enabled, named, and keeping any keychain reference. */
export function enabledMetadataRows(rows: KeyValueRow[]): HeaderEntry_Serialize[] {
  return rows
    .filter((row) => row.enabled && row.key.trim() !== "")
    .map((row): HeaderEntry_Serialize => ({
      key: row.key.trim(),
      value: row.value,
      enabled: true,
      ...(row.secretRef ? { secretRef: row.secretRef } : {}),
    }));
}

export function grpcDraftFromSaved(config: GrpcConfig_Serialize | null | undefined): GrpcDraft {
  if (!config) {
    return defaultGrpcDraft();
  }
  return {
    service: config.service,
    method: config.method,
    message: config.message || "{}",
    metadata: ensureTrailingRow(
      config.metadata.map((entry) =>
        createRow({
          key: entry.key,
          value: entry.value,
          enabled: entry.enabled,
          ...(entry.secretRef ? { secretRef: entry.secretRef } : {}),
        }),
      ),
    ),
    deadlineMs: normalizeDeadlineMs(config.deadlineMs),
  };
}

/** Saves only what the transport reads; the compiled protos decide whether a call streams. */
export function grpcConfigFromDraft(draft: Draft): GrpcConfig_Serialize {
  const grpc = draft.grpc ?? defaultGrpcDraft();
  return {
    service: grpc.service,
    method: grpc.method,
    message: grpc.message,
    metadata: grpc.metadata
      .filter((row) => row.key.trim() !== "")
      .map((row): HeaderEntry_Serialize => ({
        key: row.key.trim(),
        value: row.value,
        enabled: row.enabled,
        ...(row.secretRef ? { secretRef: row.secretRef } : {}),
      })),
    deadlineMs: normalizeDeadlineMs(grpc.deadlineMs),
  };
}

export function buildGrpcCallSpec(draft: Draft): GrpcCallSpec_Serialize {
  const grpc = draft.grpc ?? defaultGrpcDraft();
  return {
    url: draft.url.trim(),
    service: grpc.service.trim(),
    method: grpc.method.trim(),
    message: grpc.message,
    metadata: enabledMetadataRows(grpc.metadata),
    deadlineMs: normalizeDeadlineMs(grpc.deadlineMs),
    verifyTls: draft.settings.verifyTls,
  };
}

/**
 * Why Invoke cannot run yet, phrased for the button tooltip. `null` means the
 * request is ready; the shell still validates the same rules and reports harder errors.
 */
export function grpcInvokeBlocker(
  draft: Draft,
  catalog: ProtoCatalog | null,
): string | null {
  const grpc = draft.grpc ?? defaultGrpcDraft();
  if (!draft.url.trim()) {
    return "Enter the gRPC server URL";
  }
  if (!catalog || catalog.services.length === 0) {
    return "Compile at least one .proto file in the Protos tab";
  }
  if (!grpc.service.trim()) {
    return "Pick a service";
  }
  if (!grpc.method.trim()) {
    return "Pick a method";
  }
  const method = findCatalogMethod(catalog, grpc.service, grpc.method);
  if (!method) {
    return "This service and method are not in the compiled protos";
  }
  if (!method.supported) {
    return `${methodKindLabel(method.kind)} is not supported; only unary and server streaming can be invoked`;
  }
  return null;
}

export function findCatalogService(
  catalog: ProtoCatalog | null,
  fullName: string,
): GrpcServiceInfo | null {
  if (!catalog) {
    return null;
  }
  return catalog.services.find((service) => service.fullName === fullName) ?? null;
}

export function findCatalogMethod(
  catalog: ProtoCatalog | null,
  service: string,
  method: string,
): GrpcServiceInfo["methods"][number] | null {
  return findCatalogService(catalog, service)?.methods.find((item) => item.name === method) ?? null;
}

const GRPC_STATUS_NAMES = [
  "OK",
  "CANCELLED",
  "UNKNOWN",
  "INVALID_ARGUMENT",
  "DEADLINE_EXCEEDED",
  "NOT_FOUND",
  "ALREADY_EXISTS",
  "PERMISSION_DENIED",
  "RESOURCE_EXHAUSTED",
  "FAILED_PRECONDITION",
  "ABORTED",
  "OUT_OF_RANGE",
  "UNIMPLEMENTED",
  "INTERNAL",
  "UNAVAILABLE",
  "DATA_LOSS",
  "UNAUTHENTICATED",
];

/** Canonical name for a numeric gRPC status; an unmapped code keeps its number visible. */
export function grpcStatusName(code: number): string {
  return GRPC_STATUS_NAMES[code] ?? `CODE_${code}`;
}

export function methodKindLabel(kind: GrpcMethodKind): string {
  switch (kind) {
    case "serverStreaming":
      return "Server streaming";
    case "clientStreaming":
      return "Client streaming";
    case "bidiStreaming":
      return "Bidirectional streaming";
    default:
      return "Unary";
  }
}

/**
 * A cheap identity for the proto set of a collection: byte size and text length move with
 * every meaningful edit, so the pane recompiles after a save without watching the disk.
 */
export function grpcScopeRevision(files: ProtoFile[]): string {
  return files.map((file) => `${file.id}:${file.sizeBytes}:${file.content.length}`).join("|");
}

export function newProtoFile(name: string, content: string): ProtoFile {
  return {
    id: newId(),
    name,
    content,
    sizeBytes: new TextEncoder().encode(content).length,
  };
}

export function protoFileSize(content: string): number {
  return new TextEncoder().encode(content).length;
}
