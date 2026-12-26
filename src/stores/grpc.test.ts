import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GrpcCallResult, GrpcEvent, ProtoFile, ResponseHeader } from "@/lib/ipc/bindings";

import { GRPC_DEADLINE_DEFAULT_MS, GRPC_MAX_CACHED_SCOPES } from "@/lib/grpc";

const emit = vi.hoisted(() => vi.fn());
const createGrpcChannel = vi.hoisted(() => vi.fn());
const invokeGrpc = vi.hoisted(() => vi.fn());
const loadGrpcProtos = vi.hoisted(() => vi.fn());
const cancelHttpRequest = vi.hoisted(() => vi.fn());
const pushToast = vi.hoisted(() => vi.fn());

vi.mock("@/lib/ipc/grpc", () => ({
  createGrpcChannel: (onEvent: (event: GrpcEvent) => void) => {
    emit.mockReturnValue(onEvent);
    return createGrpcChannel(onEvent);
  },
  invokeGrpc: (
    sendId: string,
    scopeId: string,
    spec: unknown,
    variables: unknown,
    channel: unknown,
  ) => invokeGrpc(sendId, scopeId, spec, variables, channel),
  loadGrpcProtos: (scopeId: string, files: ProtoFile[]) => loadGrpcProtos(scopeId, files),
}));

vi.mock("@/lib/ipc/http", () => ({
  cancelHttpRequest: (sendId: string) => cancelHttpRequest(sendId),
}));

vi.mock("./toast", () => ({
  useToastStore: { getState: () => ({ push: pushToast }) },
}));

const { applyGrpcEvent, emptyCall, MAX_GRPC_MESSAGES, useGrpcStore } = await import("./grpc");

const header = (key: string, value: string): ResponseHeader => ({ key, value });

function result(overrides: Partial<GrpcCallResult> = {}): GrpcCallResult {
  return {
    code: 0,
    status: "OK",
    statusMessage: "",
    messageCount: 1,
    totalBytes: 12,
    durationMs: 42,
    streaming: "unary",
    headers: [header("content-type", "application/grpc")],
    trailers: [header("grpc-status", "0")],
    truncated: false,
    ...overrides,
  };
}

function message(seq: number): GrpcEvent {
  return { type: "message", seq, json: `{"seq":${seq}}`, sizeBytes: 8, truncated: false };
}

function files(...contents: string[]): ProtoFile[] {
  return contents.map((content, index) => ({
    id: `file-${index}`,
    name: `service-${index}.proto`,
    content,
    sizeBytes: content.length,
  }));
}

function reset() {
  useGrpcStore.setState({ scopes: {}, calls: {} });
  createGrpcChannel.mockReset().mockReturnValue({ id: "channel" });
  invokeGrpc.mockReset();
  loadGrpcProtos.mockReset();
  cancelHttpRequest.mockReset().mockResolvedValue(undefined);
  pushToast.mockReset();
}

describe("gRPC event reducer", () => {
  it("takes the first headers and marks the call as streaming", () => {
    const withHeaders = applyGrpcEvent(emptyCall(), {
      type: "responseHeaders",
      headers: [header("x-a", "1")],
    });

    expect(withHeaders.phase).toBe("streaming");
    expect(withHeaders.headers).toEqual([header("x-a", "1")]);

    const repeated = applyGrpcEvent(withHeaders, { type: "responseHeaders", headers: [] });
    expect(repeated.headers).toEqual([header("x-a", "1")]);
  });

  it("appends messages and keeps only the newest window", () => {
    let call = emptyCall();
    for (let seq = 1; seq <= MAX_GRPC_MESSAGES + 25; seq += 1) {
      call = applyGrpcEvent(call, message(seq));
    }

    expect(call.messages).toHaveLength(MAX_GRPC_MESSAGES);
    expect(call.messages[0]?.seq).toBe(26);
    expect(call.messages.at(-1)?.seq).toBe(MAX_GRPC_MESSAGES + 25);
  });

  it("keeps the trailers that arrived first", () => {
    const once = applyGrpcEvent(emptyCall(), {
      type: "trailers",
      code: 0,
      status: "OK",
      message: "",
      trailers: [header("x-t", "keep")],
    });
    const twice = applyGrpcEvent(once, {
      type: "trailers",
      code: 0,
      status: "OK",
      message: "",
      trailers: [header("x-t", "later")],
    });

    expect(twice.trailers).toEqual([header("x-t", "keep")]);
    expect(twice.messages).toEqual([]);
  });

  it("records a stream error as a notice without losing the phase", () => {
    const streaming = applyGrpcEvent(emptyCall(), { type: "responseHeaders", headers: [] });
    const errored = applyGrpcEvent(streaming, {
      type: "error",
      code: "DECODE",
      message: "trailing bytes",
      retryable: false,
    });

    expect(errored.notice).toBe("DECODE: trailing bytes");
    expect(errored.phase).toBe("streaming");
    expect(errored.error).toBeNull();
  });
});

describe("proto scope loading", () => {
  beforeEach(reset);

  it("compiles once per revision and recompiles when the schema changes", async () => {
    loadGrpcProtos.mockResolvedValue({ files: [], services: [] });

    await useGrpcStore.getState().ensureProtos("col-1", files("syntax = \"proto3\";"));
    await useGrpcStore.getState().ensureProtos("col-1", files("syntax = \"proto3\";"));
    expect(loadGrpcProtos).toHaveBeenCalledTimes(1);

    await useGrpcStore.getState().ensureProtos("col-1", files("syntax = \"proto3\"; package qa;"));
    expect(loadGrpcProtos).toHaveBeenCalledTimes(2);
    expect(useGrpcStore.getState().scopes["col-1"]?.loading).toBe(false);
  });

  it("awaits the compile that is already running instead of reporting a failure", async () => {
    let release: (value: { files: []; services: [] }) => void = () => undefined;
    loadGrpcProtos.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );

    const first = useGrpcStore.getState().ensureProtos("col-1", files("a"));
    const second = useGrpcStore.getState().ensureProtos("col-1", files("b"));
    expect(loadGrpcProtos).toHaveBeenCalledTimes(1);

    release({ files: [], services: [] });
    expect(await second).toEqual({ files: [], services: [] });
    await first;
    expect(useGrpcStore.getState().scopes["col-1"]?.revision).toBe("file-0:1:1");
  });

  it("drops scopes the shell no longer holds descriptors for", async () => {
    loadGrpcProtos.mockResolvedValue({ files: [], services: [] });
    const scopes = Array.from({ length: GRPC_MAX_CACHED_SCOPES }, (_, index) => `col-${index}`);
    for (const scopeId of scopes) {
      await useGrpcStore.getState().ensureProtos(scopeId, files("syntax = \"proto3\";"));
    }
    expect(Object.keys(useGrpcStore.getState().scopes)).toHaveLength(GRPC_MAX_CACHED_SCOPES);

    await useGrpcStore.getState().ensureProtos("col-new", files("syntax = \"proto3\";"));
    expect(Object.keys(useGrpcStore.getState().scopes)).toEqual(["col-new"]);

    // The evicted scope is compiled again instead of being trusted from a memo the shell cannot honour.
    loadGrpcProtos.mockClear();
    await useGrpcStore.getState().ensureProtos(scopes[0] as string, files("syntax = \"proto3\";"));
    expect(loadGrpcProtos).toHaveBeenCalledTimes(1);
  });

  it("keeps a failed compile inside the same scope cap the shell enforces", async () => {
    loadGrpcProtos.mockRejectedValue({ code: "GRPC_COMPILE", message: "expected ;", retryable: false });

    for (let index = 0; index <= GRPC_MAX_CACHED_SCOPES; index += 1) {
      await useGrpcStore.getState().ensureProtos(`col-${index}`, files("nope"));
    }

    // The shell never caches a failure, so a failed memo must not push the count past its cap.
    const scopes = useGrpcStore.getState().scopes;
    expect(Object.keys(scopes).length).toBeLessThanOrEqual(GRPC_MAX_CACHED_SCOPES);
    expect(scopes[`col-${GRPC_MAX_CACHED_SCOPES}`]?.error?.code).toBe("GRPC_COMPILE");
  });

  it("keeps an explicit recompile even for the same revision", async () => {
    loadGrpcProtos.mockResolvedValue({ files: [], services: [] });
    const protos = files("syntax = \"proto3\";");

    await useGrpcStore.getState().ensureProtos("col-1", protos);
    await useGrpcStore.getState().recompile("col-1", protos);
    expect(loadGrpcProtos).toHaveBeenCalledTimes(2);
  });

  it("stores the compile error instead of throwing", async () => {
    loadGrpcProtos.mockRejectedValue({ code: "GRPC_COMPILE", message: "expected ;", retryable: false });

    const catalog = await useGrpcStore.getState().ensureProtos("col-1", files("nope"));

    expect(catalog).toBeNull();
    expect(useGrpcStore.getState().scopes["col-1"]).toEqual({
      catalog: null,
      revision: "file-0:4:4",
      loading: false,
      error: { code: "GRPC_COMPILE", message: "expected ;", retryable: false },
    });
  });
});

describe("gRPC calls", () => {
  beforeEach(reset);

  const spec = {
    url: "http://127.0.0.1:50051",
    service: "qa.Echo",
    method: "Unary",
    message: '{"name":"nix"}',
    metadata: [],
    deadlineMs: GRPC_DEADLINE_DEFAULT_MS,
    verifyTls: true,
  };

  it("settles a unary call and adopts headers from the result", async () => {
    invokeGrpc.mockResolvedValue(result());

    const settled = await useGrpcStore.getState().invoke("tab-1", "col-1", spec);

    expect(settled?.durationMs).toBe(42);
    const call = useGrpcStore.getState().calls["tab-1"];
    expect(call?.phase).toBe("done");
    expect(call?.sendId).toBeNull();
    expect(call?.headers).toEqual([header("content-type", "application/grpc")]);
    expect(call?.result?.code).toBe(0);
    expect(invokeGrpc.mock.calls[0]?.[1]).toBe("col-1");
  });

  it("prefers headers and trailers that streamed in over the summary", async () => {
    invokeGrpc.mockImplementation(async () => {
      emit()({ type: "responseHeaders", headers: [header("x-early", "1")] });
      emit()({ type: "trailers", code: 0, status: "OK", message: "", trailers: [header("x-tail", "1")] });
      return result({
        headers: [header("content-type", "application/grpc")],
        trailers: [header("grpc-status", "0")],
      });
    });

    await useGrpcStore.getState().invoke("tab-1", "col-1", spec);
    const call = useGrpcStore.getState().calls["tab-1"];

    expect(call?.headers).toEqual([header("x-early", "1")]);
    expect(call?.trailers).toEqual([header("x-tail", "1")]);
  });

  it("raises the generation so events from a cancelled call are dropped", async () => {
    let late: ((event: GrpcEvent) => void) | null = null;
    createGrpcChannel.mockImplementation((onEvent: (event: GrpcEvent) => void) => {
      late = onEvent;
      return { id: "channel" };
    });
    emit.mockImplementation((event: GrpcEvent) => {
      late?.(event);
    });
    invokeGrpc.mockResolvedValue(result());

    await useGrpcStore.getState().invoke("tab-1", "col-1", spec);
    const firstGeneration = useGrpcStore.getState().calls["tab-1"]?.generation;

    await useGrpcStore.getState().invoke("tab-1", "col-1", spec);
    expect(useGrpcStore.getState().calls["tab-1"]?.generation).toBe((firstGeneration ?? 0) + 1);

    const stale = createGrpcChannel.mock.calls[0]?.[0];
    stale?.({ type: "message", seq: 99, json: "{}", sizeBytes: 2, truncated: false });
    expect(useGrpcStore.getState().calls["tab-1"]?.messages).toEqual([]);
  });

  it("keeps a non-OK status as a result, not an error", async () => {
    invokeGrpc.mockResolvedValue(
      result({ code: 5, status: "NOT_FOUND", statusMessage: "widget missing", messageCount: 1 }),
    );

    const settled = await useGrpcStore.getState().invoke("tab-1", "col-1", spec);

    expect(settled?.code).toBe(5);
    expect(useGrpcStore.getState().calls["tab-1"]).toMatchObject({
      phase: "done",
      error: null,
      result: { status: "NOT_FOUND", statusMessage: "widget missing" },
    });
    expect(pushToast).not.toHaveBeenCalled();
  });

  it("normalises a transport failure and warns once", async () => {
    invokeGrpc.mockRejectedValue({ code: "NETWORK", message: "connection refused", retryable: true });

    const settled = await useGrpcStore.getState().invoke("tab-1", "col-1", spec);

    expect(settled).toBeNull();
    expect(useGrpcStore.getState().calls["tab-1"]).toMatchObject({
      phase: "error",
      error: { code: "NETWORK", message: "connection refused", retryable: true },
    });
    expect(pushToast).toHaveBeenCalledWith("NETWORK: connection refused", "error");
  });

  it("wraps a thrown Error that carries no code", async () => {
    invokeGrpc.mockRejectedValue(new Error("channel closed"));

    await useGrpcStore.getState().invoke("tab-1", "col-1", spec);

    expect(useGrpcStore.getState().calls["tab-1"]?.error).toEqual({
      code: "GRPC",
      message: "channel closed",
      retryable: false,
    });
  });

  it("cancels through the send id the call was started with", async () => {
    let started!: (event: GrpcEvent) => void;
    createGrpcChannel.mockImplementation((onEvent: (event: GrpcEvent) => void) => {
      started = onEvent;
      return { id: "channel" };
    });
    emit.mockImplementation((event: GrpcEvent) => {
      started?.(event);
    });
    let finish!: (value: GrpcCallResult) => void;
    invokeGrpc.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );

    const running = useGrpcStore.getState().invoke("tab-1", "col-1", spec);
    const sendId = useGrpcStore.getState().calls["tab-1"]?.sendId;
    expect(sendId).toBeTruthy();
    emit()({ type: "message", seq: 1, json: '{"seq":1}', sizeBytes: 9, truncated: false });

    await useGrpcStore.getState().cancel("tab-1");
    expect(cancelHttpRequest).toHaveBeenCalledWith(sendId);

    finish(result({ messageCount: 1 }));
    await running;
    expect(useGrpcStore.getState().calls["tab-1"]?.messages.map((row) => row.seq)).toEqual([1]);
  });

  it("ignores cancel when nothing is in flight", async () => {
    await useGrpcStore.getState().cancel("tab-1");
    expect(cancelHttpRequest).not.toHaveBeenCalled();
  });

  it("clears a finished call onto a new generation", async () => {
    invokeGrpc.mockResolvedValue(result());
    await useGrpcStore.getState().invoke("tab-1", "col-1", spec);
    const generation = useGrpcStore.getState().calls["tab-1"]?.generation;

    useGrpcStore.getState().clear("tab-1");

    expect(useGrpcStore.getState().calls["tab-1"]).toEqual(emptyCall((generation ?? 0) + 1));
    expect(useGrpcStore.getState().calls["tab-1"]?.phase).toBe("idle");
  });

  it("stops a running call on clear and ignores what it says afterwards", async () => {
    let late!: (event: GrpcEvent) => void;
    createGrpcChannel.mockImplementation((onEvent: (event: GrpcEvent) => void) => {
      late = onEvent;
      return { id: "channel" };
    });
    let finish!: (value: GrpcCallResult) => void;
    invokeGrpc.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );

    const running = useGrpcStore.getState().invoke("tab-1", "col-1", spec);
    const sendId = useGrpcStore.getState().calls["tab-1"]?.sendId;

    useGrpcStore.getState().clear("tab-1");
    expect(cancelHttpRequest).toHaveBeenCalledWith(sendId);

    late({ type: "responseHeaders", headers: [header("x-late", "1")] });
    late({ type: "message", seq: 1, json: "{}", sizeBytes: 2, truncated: false });
    expect(useGrpcStore.getState().calls["tab-1"]).toMatchObject({
      phase: "idle",
      messages: [],
      headers: [],
    });

    finish(result());
    await running;
    expect(useGrpcStore.getState().calls["tab-1"]?.result).toBeNull();
  });

  it("stops the stream it replaces when invoked again", async () => {
    invokeGrpc.mockReturnValueOnce(new Promise<GrpcCallResult>(() => undefined));
    const abandoned = useGrpcStore.getState().invoke("tab-1", "col-1", spec);
    const firstSendId = useGrpcStore.getState().calls["tab-1"]?.sendId;
    expect(firstSendId).toBeTruthy();

    invokeGrpc.mockResolvedValueOnce(result());
    await useGrpcStore.getState().invoke("tab-1", "col-1", spec);

    expect(cancelHttpRequest).toHaveBeenCalledWith(firstSendId);
    void abandoned;
  });

  it("stops the stream and forgets the tab when it closes", async () => {
    let started!: (event: GrpcEvent) => void;
    createGrpcChannel.mockImplementation((onEvent: (event: GrpcEvent) => void) => {
      started = onEvent;
      return { id: "channel" };
    });
    emit.mockImplementation((event: GrpcEvent) => {
      started?.(event);
    });
    invokeGrpc.mockReturnValue(new Promise(() => undefined));

    const pending = useGrpcStore.getState().invoke("tab-1", "col-1", spec);
    const sendId = useGrpcStore.getState().calls["tab-1"]?.sendId;

    useGrpcStore.getState().closeTab("tab-1");

    expect(cancelHttpRequest).toHaveBeenCalledWith(sendId);
    expect(useGrpcStore.getState().calls["tab-1"]).toBeUndefined();
    expect(useGrpcStore.getState().closeTab("tab-1")).toBeUndefined();
    void pending;
  });
});
