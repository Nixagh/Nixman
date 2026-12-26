import { describe, expect, it } from "vitest";

import { defaultAuth } from "./auth";
import {
  buildGrpcCallSpec,
  defaultGrpcDraft,
  enabledMetadataRows,
  emptyGrpcConfig,
  findCatalogMethod,
  grpcConfigFromDraft,
  grpcDraftFromSaved,
  grpcInvokeBlocker,
  grpcScopeRevision,
  grpcStatusName,
  GRPC_DEADLINE_DEFAULT_MS,
  GRPC_DEADLINE_MAX_MS,
  GRPC_DEADLINE_MIN_MS,
  methodKindLabel,
  newProtoFile,
  normalizeDeadlineMs,
  normalizeGrpcDraft,
  protoFileSize,
} from "./grpc";
import { createRow } from "./rows";
import type { Draft, GrpcDraft } from "./requestTypes";
import type { GrpcMethodInfo, GrpcServiceInfo, ProtoCatalog, RequestSettings_Serialize } from "./ipc/bindings";

function method(overrides: Partial<GrpcMethodInfo> = {}): GrpcMethodInfo {
  return {
    name: "Unary",
    fullName: "qa.Echo.Unary",
    path: "/qa.Echo/Unary",
    inputType: "qa.Req",
    outputType: "qa.Res",
    kind: "unary",
    supported: true,
    sampleRequestJson: '{"name":""}',
    ...overrides,
  };
}

function catalog(...methods: GrpcMethodInfo[]): ProtoCatalog {
  const service: GrpcServiceInfo = {
    fullName: "qa.Echo",
    name: "Echo",
    package: "qa",
    methods,
  };
  return { files: [{ name: "echo.proto", package: "qa", servicesCount: 1, messagesCount: 2 }], services: [service] };
}

const noProtos: ProtoCatalog = { files: [], services: [] };

function settings(overrides: Partial<RequestSettings_Serialize> = {}): RequestSettings_Serialize {
  return {
    followRedirects: true,
    maxRedirects: 10,
    timeoutMs: 30_000,
    connectTimeoutMs: 10_000,
    subprotocols: [],
    verifyTls: true,
    http2: false,
    ...overrides,
  };
}

function draft(grpc: Partial<GrpcDraft> = {}, overrides: Partial<Draft> = {}): Draft {
  return {
    protocol: "grpc",
    method: "POST",
    url: "http://127.0.0.1:50051",
    params: [],
    headers: [],
    bodyMode: "none",
    bodyText: "",
    bodyLanguage: "json",
    bodyEntries: [],
    binaryPath: "",
    graphqlQuery: "",
    graphqlVariables: "",
    graphqlOperationName: "",
    grpc: { ...defaultGrpcDraft(), ...grpc },
    auth: defaultAuth(),
    settings: settings(),
    scripts: { preRequest: "", tests: "" },
    ...overrides,
  };
}

describe("gRPC deadline bounds", () => {
  it("clamps into the range the shell accepts", () => {
    expect(normalizeDeadlineMs(1)).toBe(GRPC_DEADLINE_MIN_MS);
    expect(normalizeDeadlineMs(GRPC_DEADLINE_MAX_MS + 10_000)).toBe(GRPC_DEADLINE_MAX_MS);
    expect(normalizeDeadlineMs(2_500)).toBe(2_500);
    expect(normalizeDeadlineMs(1_999.6)).toBe(2_000);
  });

  it("falls back to the default for anything unparseable", () => {
    for (const value of [undefined, "soon", Number.NaN, Number.POSITIVE_INFINITY, {}]) {
      expect(normalizeDeadlineMs(value)).toBe(GRPC_DEADLINE_DEFAULT_MS);
    }
  });

  it("reads an absent number as the shortest deadline the shell allows", () => {
    expect(normalizeDeadlineMs(null)).toBe(GRPC_DEADLINE_MIN_MS);
    expect(normalizeDeadlineMs("")).toBe(GRPC_DEADLINE_MIN_MS);
  });
});

describe("gRPC draft normalisation", () => {
  it("keeps a saved message, service and method verbatim", () => {
    const draftValue = grpcDraftFromSaved({
      service: "qa.Echo",
      method: "Stream",
      message: '{"name":"nix"}',
      metadata: [{ key: "authorization", value: "Bearer x", enabled: true, secretRef: "key/1" }],
      deadlineMs: 5_000,
    });

    expect(draftValue.service).toBe("qa.Echo");
    expect(draftValue.method).toBe("Stream");
    expect(draftValue.message).toBe('{"name":"nix"}');
    expect(draftValue.metadata[0]?.secretRef).toBe("key/1");
    expect(draftValue.deadlineMs).toBe(5_000);
  });

  it("always shows a spare metadata row and never invents a streaming mode", () => {
    const draftValue = grpcDraftFromSaved({
      service: "",
      method: "",
      message: "",
      metadata: [],
      deadlineMs: 0,
    });

    expect(draftValue.message).toBe("{}");
    expect(draftValue.metadata).toHaveLength(1);
    expect(draftValue.deadlineMs).toBe(GRPC_DEADLINE_MIN_MS);
    expect(Object.keys(draftValue)).not.toContain("streaming");
  });

  it("drops junk from an imported draft but keeps usable rows", () => {
    const normalized = normalizeGrpcDraft({
      service: 42,
      method: "Unary",
      message: null,
      metadata: [null, { key: " x", value: "y", enabled: false }, { key: "a", value: "b" }],
      deadlineMs: "900",
    });

    expect(normalized.service).toBe("");
    expect(normalized.message).toBe("{}");
    expect(normalized.deadlineMs).toBe(900);
    expect(normalized.metadata.map((row) => row.key)).toEqual([" x", "a", ""]);
    expect(normalized.metadata[0]?.enabled).toBe(false);
  });

  it("survives a payload that is not an object at all", () => {
    expect(normalizeGrpcDraft(undefined).metadata).toHaveLength(1);
    expect(normalizeGrpcDraft("nope").service).toBe("");
  });
});

describe("metadata rows reaching the shell", () => {
  it("sends only enabled, named rows and keeps their keychain reference", () => {
    const rows = [
      createRow({ key: "authorization", value: "Bearer x", secretRef: "key/9" }),
      createRow({ key: "  ", value: "blank key" }),
      createRow({ key: "x-trace", value: "off", enabled: false }),
      createRow({ key: "  padded  ", value: "kept" }),
    ];

    expect(enabledMetadataRows(rows)).toEqual([
      { key: "authorization", value: "Bearer x", enabled: true, secretRef: "key/9" },
      { key: "padded", value: "kept", enabled: true },
    ]);
  });

  it("persists disabled rows so the user gets them back on reload", () => {
    const saved = grpcConfigFromDraft(
      draft({
        metadata: [
          createRow({ key: "a", value: "1" }),
          createRow({ key: "b", value: "2", enabled: false }),
          createRow({ key: "  ", value: "dropped" }),
        ],
      }),
    );

    expect(saved.metadata).toEqual([
      { key: "a", value: "1", enabled: true },
      { key: "b", value: "2", enabled: false },
    ]);
  });
});

describe("call spec construction", () => {
  it("trims the wire identity and clamps the deadline", () => {
    const spec = buildGrpcCallSpec(
      draft(
        { service: " qa.Echo ", method: " Unary ", deadlineMs: 1 },
        { url: "  http://127.0.0.1:50051/  " },
      ),
    );

    expect(spec.url).toBe("http://127.0.0.1:50051/");
    expect(spec.service).toBe("qa.Echo");
    expect(spec.method).toBe("Unary");
    expect(spec.deadlineMs).toBe(GRPC_DEADLINE_MIN_MS);
    expect(spec.verifyTls).toBe(true);
  });

  it("carries the TLS choice from the settings tab", () => {
    const spec = buildGrpcCallSpec(draft({}, { settings: settings({ verifyTls: false }) }));
    expect(spec.verifyTls).toBe(false);
  });

  it("sends a config without a call spec, so nothing invents a streaming flag", () => {
    const config = grpcConfigFromDraft(draft({ service: "qa.Echo", method: "Unary" }));

    expect(Object.keys(config).sort()).toEqual(
      ["deadlineMs", "message", "metadata", "method", "service"].sort(),
    );
    expect(emptyGrpcConfig().message).toBe("{}");
  });
});

describe("invoke blockers", () => {
  it("walks the ladder from URL to method", () => {
    expect(grpcInvokeBlocker(draft({}, { url: "   " }), null)).toBe("Enter the gRPC server URL");
    expect(grpcInvokeBlocker(draft(), null)).toBe("Compile at least one .proto file in the Protos tab");
    expect(grpcInvokeBlocker(draft(), noProtos)).toBe("Compile at least one .proto file in the Protos tab");
    expect(grpcInvokeBlocker(draft({ service: "  " }), catalog(method()))).toBe("Pick a service");
    expect(grpcInvokeBlocker(draft({ service: "qa.Echo" }), catalog(method()))).toBe("Pick a method");
    expect(grpcInvokeBlocker(draft({ service: "qa.Echo", method: "Ghost" }), catalog(method()))).toBe(
      "This service and method are not in the compiled protos",
    );
    expect(
      grpcInvokeBlocker(draft({ service: "other.Service", method: "Unary" }), catalog(method())),
    ).toBe("This service and method are not in the compiled protos");
  });

  it("names the streaming kind it refuses", () => {
    const unsupported = catalog(
      method({ name: "Push", kind: "clientStreaming", supported: false }),
      method({ name: "Exchange", kind: "bidiStreaming", supported: false }),
    );

    expect(
      grpcInvokeBlocker(draft({ service: "qa.Echo", method: "Push" }), unsupported),
    ).toBe("Client streaming is not supported; only unary and server streaming can be invoked");
    expect(
      grpcInvokeBlocker(draft({ service: "qa.Echo", method: "Exchange" }), unsupported),
    ).toBe("Bidirectional streaming is not supported; only unary and server streaming can be invoked");
  });

  it("clears once a supported method is chosen", () => {
    expect(
      grpcInvokeBlocker(
        draft({ service: "qa.Echo", method: "Stream" }),
        catalog(method({ name: "Stream", kind: "serverStreaming" })),
      ),
    ).toBeNull();
  });
});

describe("catalog lookup", () => {
  it("finds a method only inside its own service", () => {
    const value = catalog(method());

    expect(findCatalogMethod(value, "qa.Echo", "Unary")?.path).toBe("/qa.Echo/Unary");
    expect(findCatalogMethod(value, "qa.Other", "Unary")).toBeNull();
    expect(findCatalogMethod(null, "qa.Echo", "Unary")).toBeNull();
  });
});

describe("status and kind labels", () => {
  it("maps canonical codes and keeps unknown ones visible", () => {
    expect(grpcStatusName(0)).toBe("OK");
    expect(grpcStatusName(5)).toBe("NOT_FOUND");
    expect(grpcStatusName(12)).toBe("UNIMPLEMENTED");
    expect(grpcStatusName(14)).toBe("UNAVAILABLE");
    expect(grpcStatusName(16)).toBe("UNAUTHENTICATED");
    expect(grpcStatusName(99)).toBe("CODE_99");
    expect(grpcStatusName(-1)).toBe("CODE_-1");
  });

  it("labels every method kind", () => {
    expect(methodKindLabel("unary")).toBe("Unary");
    expect(methodKindLabel("serverStreaming")).toBe("Server streaming");
    expect(methodKindLabel("clientStreaming")).toBe("Client streaming");
    expect(methodKindLabel("bidiStreaming")).toBe("Bidirectional streaming");
  });
});

describe("proto scope revision", () => {
  it("moves when a file grows or is renamed away", () => {
    const first = [newProtoFile("a.proto", "syntax = \"proto3\";")];
    const edited = [{ ...first[0]!, content: first[0]!.content + " package qa;" }];
    const renamed = [{ ...first[0]!, id: "other" }];

    expect(grpcScopeRevision(first)).not.toBe(grpcScopeRevision(edited));
    expect(grpcScopeRevision(first)).not.toBe(grpcScopeRevision(renamed));
    expect(grpcScopeRevision(first)).toBe(grpcScopeRevision([...first]));
    expect(grpcScopeRevision([])).toBe("");
  });

  it("sizes a proto in UTF-8 bytes, not characters", () => {
    const file = newProtoFile("ké.proto", "syntax = \"proto3\"; // trợ");

    expect(file.sizeBytes).toBe(protoFileSize(file.content));
    expect(file.sizeBytes).toBe(new TextEncoder().encode(file.content).length);
    expect(file.sizeBytes).toBeGreaterThan(file.content.length);
    expect(file.id).not.toBe("");
  });
});
