import { create } from "zustand";

import { grpcScopeRevision, GRPC_MAX_CACHED_SCOPES } from "@/lib/grpc";
import { createGrpcChannel, invokeGrpc, loadGrpcProtos } from "@/lib/ipc/grpc";
import type {
  GrpcCallResult,
  GrpcCallSpec_Serialize,
  GrpcEvent,
  HeaderEntry_Deserialize,
  IpcError,
  ProtoCatalog,
  ProtoFile,
  ResponseHeader,
} from "@/lib/ipc/bindings";
import { cancelHttpRequest } from "@/lib/ipc/http";
import { newId } from "@/lib/id";
import { useToastStore } from "./toast";

/** The shell stops a stream at 1000 messages, so the UI never needs a larger window. */
export const MAX_GRPC_MESSAGES = 1_000;

export type GrpcPhase = "idle" | "invoking" | "streaming" | "done" | "error";

export type GrpcMessage = {
  seq: number;
  json: string;
  sizeBytes: number;
  truncated: boolean;
};

export type GrpcCall = {
  phase: GrpcPhase;
  sendId: string | null;
  startedAt: number | null;
  headers: ResponseHeader[];
  trailers: ResponseHeader[];
  messages: GrpcMessage[];
  result: GrpcCallResult | null;
  error: IpcError | null;
  notice: string | null;
  generation: number;
};

export type GrpcScope = {
  catalog: ProtoCatalog | null;
  revision: string;
  loading: boolean;
  error: IpcError | null;
};

type GrpcState = {
  scopes: Record<string, GrpcScope>;
  calls: Record<string, GrpcCall>;
  ensureProtos: (scopeId: string, files: ProtoFile[]) => Promise<ProtoCatalog | null>;
  recompile: (scopeId: string, files: ProtoFile[]) => Promise<ProtoCatalog | null>;
  invoke: (
    tabId: string,
    scopeId: string,
    spec: GrpcCallSpec_Serialize,
    variables?: HeaderEntry_Deserialize[],
  ) => Promise<GrpcCallResult | null>;
  cancel: (tabId: string) => Promise<void>;
  clear: (tabId: string) => void;
  closeTab: (tabId: string) => void;
};

export function emptyCall(generation = 0): GrpcCall {
  return {
    phase: "idle",
    sendId: null,
    startedAt: null,
    headers: [],
    trailers: [],
    messages: [],
    result: null,
    error: null,
    notice: null,
    generation,
  };
}

const emptyScope: GrpcScope = {
  catalog: null,
  revision: "",
  loading: false,
  error: null,
};

/**
 * The shell drops the descriptors of every *other* scope once a new one overfills its cache, so a
 * memo of a scope it no longer holds would promise a compile that never happens and leave every
 * later call failing with a stale-scope error. Forgetting the same scopes keeps both sides in step,
 * including a failed compile, which the shell never caches but still occupies a key here.
 */
function rememberScope(
  scopes: Record<string, GrpcScope>,
  scopeId: string,
  next: GrpcScope,
): Record<string, GrpcScope> {
  const others = Object.keys(scopes).filter((key) => key !== scopeId);
  if (others.length >= GRPC_MAX_CACHED_SCOPES) {
    return { [scopeId]: next };
  }
  return { ...scopes, [scopeId]: next };
}

/**
 * Event reducer. `trailers` ends the call and carries the gRPC status, while an `error`
 * event only reports a dropped stream tail — the shell can still return a result after it.
 */
export function applyGrpcEvent(call: GrpcCall, event: GrpcEvent): GrpcCall {
  switch (event.type) {
    case "responseHeaders":
      return {
        ...call,
        phase: "streaming",
        headers: call.headers.length > 0 ? call.headers : event.headers,
      };
    case "message":
      return {
        ...call,
        messages: [
          ...call.messages,
          {
            seq: event.seq,
            json: event.json,
            sizeBytes: event.sizeBytes,
            truncated: event.truncated,
          },
        ].slice(-MAX_GRPC_MESSAGES),
      };
    case "trailers":
      return {
        ...call,
        trailers: call.trailers.length > 0 ? call.trailers : event.trailers,
      };
    case "error":
      return { ...call, notice: `${event.code}: ${event.message}` };
  }
}

function normalizeIpcError(error: unknown): IpcError {
  if (error && typeof error === "object") {
    const candidate = error as Record<string, unknown>;
    if (typeof candidate.code === "string" && typeof candidate.message === "string") {
      return {
        code: candidate.code,
        message: candidate.message,
        retryable: candidate.retryable === true,
      };
    }
  }
  return {
    code: "GRPC",
    message: error instanceof Error ? error.message : String(error),
    retryable: false,
  };
}

export const useGrpcStore = create<GrpcState>((set, get) => {
  /** One compile per scope, so a second caller awaits it instead of seeing a failed catalog. */
  const pending = new Map<string, Promise<ProtoCatalog | null>>();

  const loadScope = (scopeId: string, files: ProtoFile[], revision: string) => {
    const run = async (): Promise<ProtoCatalog | null> => {
      set((state) => ({
        scopes: {
          ...state.scopes,
          [scopeId]: { ...(state.scopes[scopeId] ?? emptyScope), loading: true, revision },
        },
      }));
      try {
        const catalog = await loadGrpcProtos(scopeId, files);
        set((state) => ({
          scopes: rememberScope(state.scopes, scopeId, {
            catalog,
            revision,
            loading: false,
            error: null,
          }),
        }));
        return catalog;
      } catch (caught) {
        const error = normalizeIpcError(caught);
        set((state) => ({
          scopes: rememberScope(state.scopes, scopeId, {
            catalog: null,
            revision,
            loading: false,
            error,
          }),
        }));
        return null;
      }
    };
    const promise = run().finally(() => {
      if (pending.get(scopeId) === promise) {
        pending.delete(scopeId);
      }
    });
    pending.set(scopeId, promise);
    return promise;
  };

  return {
    scopes: {},
    calls: {},

    ensureProtos: async (scopeId, files) => {
      const running = pending.get(scopeId);
      if (running) {
        return running;
      }
      const revision = grpcScopeRevision(files);
      const scope = get().scopes[scopeId];
      if (scope && scope.revision === revision && !scope.loading) {
        return scope.catalog;
      }
      return loadScope(scopeId, files, revision);
    },

    recompile: (scopeId, files) => loadScope(scopeId, files, grpcScopeRevision(files)),

    invoke: async (tabId, scopeId, spec, variables = []) => {
      const previous = get().calls[tabId];
      if (previous?.sendId) {
        // A stream the shell is still feeding keeps holding one of the six shared permits, so
        // starting over has to stop the old call rather than just stop listening to it.
        void cancelHttpRequest(previous.sendId).catch(() => undefined);
      }
      const generation = (previous?.generation ?? 0) + 1;
      const sendId = newId();
      set((state) => ({
        calls: {
          ...state.calls,
          [tabId]: {
            ...emptyCall(generation),
            phase: "invoking",
            sendId,
            startedAt: Date.now(),
          },
        },
      }));

      const channel = createGrpcChannel((event) => {
        const call = get().calls[tabId];
        if (!call || call.generation !== generation) {
          return;
        }
        set((state) => ({ calls: { ...state.calls, [tabId]: applyGrpcEvent(call, event) } }));
      });

      try {
        const result = await invokeGrpc(sendId, scopeId, spec, variables, channel);
        const call = get().calls[tabId];
        if (!call || call.generation !== generation) {
          return result;
        }
        set((state) => ({
          calls: {
            ...state.calls,
            [tabId]: {
              ...call,
              phase: "done",
              sendId: null,
              result,
              headers: call.headers.length > 0 ? call.headers : result.headers,
              trailers: call.trailers.length > 0 ? call.trailers : result.trailers,
            },
          },
        }));
        return result;
      } catch (caught) {
        const call = get().calls[tabId];
        if (!call || call.generation !== generation) {
          return null;
        }
        const error = normalizeIpcError(caught);
        set((state) => ({
          calls: {
            ...state.calls,
            [tabId]: { ...call, phase: "error", sendId: null, error },
          },
        }));
        useToastStore.getState().push(`${error.code}: ${error.message}`, "error");
        return null;
      }
    },

    cancel: async (tabId) => {
      const call = get().calls[tabId];
      if (!call?.sendId) {
        return;
      }
      const generation = call.generation;
      try {
        await cancelHttpRequest(call.sendId);
      } catch (caught) {
        const current = get().calls[tabId];
        if (!current || current.generation !== generation) {
          return;
        }
        set((state) => ({
          calls: { ...state.calls, [tabId]: { ...current, error: normalizeIpcError(caught) } },
        }));
      }
    },

    clear: (tabId) => {
      const call = get().calls[tabId];
      if (!call) {
        return;
      }
      if (call.sendId) {
        void cancelHttpRequest(call.sendId).catch(() => undefined);
      }
      // A fresh generation, so the call that was just cleared cannot answer and repopulate
      // the pane with messages the user asked to throw away.
      set((state) => ({ calls: { ...state.calls, [tabId]: emptyCall(call.generation + 1) } }));
    },

    closeTab: (tabId) => {
      const call = get().calls[tabId];
      if (call?.sendId) {
        void cancelHttpRequest(call.sendId).catch(() => undefined);
      }
      set((state) => {
        if (!state.calls[tabId]) {
          return state;
        }
        const calls = { ...state.calls };
        delete calls[tabId];
        return { ...state, calls };
      });
    },
  };
});
