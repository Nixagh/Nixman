import { create } from "zustand";

import { isTauriRuntime } from "@/lib/ipc/commands";
import {
  cancelHttpRequest,
  createRequestChannel,
  getResponseBodyText,
  sendHttpRequest,
} from "@/lib/ipc/http";
import type {
  HttpEvent,
  IpcError,
  RequestSpec_Deserialize,
  ResponseEnvelope_Serialize,
} from "@/lib/ipc/bindings";
import { newId } from "@/lib/id";
import { createRow, ensureTrailingRow, type KeyValueRow } from "@/lib/rows";
import { buildUrlWithParams, normalizeUrl, parseQueryParams } from "@/lib/url";

import { useToastStore } from "./toast";

export type RequestTab = "params" | "headers" | "body";
export type BodyMode = "none" | "raw";

export type Draft = {
  method: string;
  url: string;
  params: KeyValueRow[];
  headers: KeyValueRow[];
  bodyMode: BodyMode;
  bodyText: string;
};

export type ResponsePhase = "idle" | "loading" | "success" | "error";

export type ResponseState = {
  phase: ResponsePhase;
  envelope: ResponseEnvelope_Serialize | null;
  error: IpcError | null;
  startedAt: number | null;
  elapsedMs: number;
  downloadedBytes: number;
  status: number | null;
  statusText: string;
  ttfbMs: number | null;
  cancelling: boolean;
  fullBody: { text: string; truncated: boolean } | null;
  loadingFullBody: boolean;
};

type RequestState = {
  isOpen: boolean;
  activeTab: RequestTab;
  responseCollapsed: boolean;
  draft: Draft;
  response: ResponseState;
  activeRequestId: string | null;
  newRequest: () => void;
  close: () => void;
  setMethod: (method: string) => void;
  setUrl: (url: string) => void;
  setParams: (rows: KeyValueRow[]) => void;
  setHeaders: (rows: KeyValueRow[]) => void;
  setBodyMode: (mode: BodyMode) => void;
  setBodyText: (text: string) => void;
  setActiveTab: (tab: RequestTab) => void;
  toggleResponseCollapsed: () => void;
  send: () => Promise<void>;
  cancel: () => void;
  loadFullBody: () => Promise<void>;
};

let elapsedTimer: ReturnType<typeof setInterval> | null = null;

function stopElapsedTimer(): void {
  if (elapsedTimer !== null) {
    window.clearInterval(elapsedTimer);
    elapsedTimer = null;
  }
}

function defaultDraft(): Draft {
  return {
    method: "GET",
    url: "",
    params: [createRow()],
    headers: [createRow()],
    bodyMode: "none",
    bodyText: "",
  };
}

function idleResponse(): ResponseState {
  return {
    phase: "idle",
    envelope: null,
    error: null,
    startedAt: null,
    elapsedMs: 0,
    downloadedBytes: 0,
    status: null,
    statusText: "",
    ttfbMs: null,
    cancelling: false,
    fullBody: null,
    loadingFullBody: false,
  };
}

function normalizeIpcError(error: unknown): IpcError {
  if (error && typeof error === "object") {
    const candidate = error as Record<string, unknown>;
    if (
      typeof candidate.code === "string" &&
      typeof candidate.message === "string"
    ) {
      return {
        code: candidate.code,
        message: candidate.message,
        retryable: candidate.retryable === true,
      };
    }
  }

  return {
    code: "IPC",
    message: error instanceof Error ? error.message : String(error),
    retryable: false,
  };
}

function cancelActiveRequest(requestId: string | null): void {
  if (!requestId) {
    return;
  }
  void cancelHttpRequest(requestId).catch(() => undefined);
}

export const useRequestStore = create<RequestState>((set, get) => ({
  isOpen: false,
  activeTab: "params",
  responseCollapsed: false,
  draft: defaultDraft(),
  response: idleResponse(),
  activeRequestId: null,

  newRequest: () => {
    stopElapsedTimer();
    cancelActiveRequest(get().activeRequestId);
    set({
      isOpen: true,
      activeTab: "params",
      responseCollapsed: false,
      draft: defaultDraft(),
      response: idleResponse(),
      activeRequestId: null,
    });
  },

  close: () => {
    stopElapsedTimer();
    cancelActiveRequest(get().activeRequestId);
    set({
      isOpen: false,
      activeTab: "params",
      responseCollapsed: false,
      draft: defaultDraft(),
      response: idleResponse(),
      activeRequestId: null,
    });
  },

  setMethod: (method) =>
    set((state) => ({ draft: { ...state.draft, method } })),

  setUrl: (url) => {
    const params = ensureTrailingRow(
      parseQueryParams(url).map((param) => createRow(param)),
    );
    set((state) => ({ draft: { ...state.draft, url, params } }));
  },

  setParams: (rows) => {
    set((state) => ({
      draft: {
        ...state.draft,
        params: rows,
        url: state.draft.url.trim()
          ? buildUrlWithParams(state.draft.url, rows)
          : state.draft.url,
      },
    }));
  },

  setHeaders: (rows) =>
    set((state) => ({ draft: { ...state.draft, headers: rows } })),

  setBodyMode: (mode) =>
    set((state) => ({ draft: { ...state.draft, bodyMode: mode } })),

  setBodyText: (text) =>
    set((state) => ({ draft: { ...state.draft, bodyText: text } })),

  setActiveTab: (tab) => set({ activeTab: tab }),

  toggleResponseCollapsed: () =>
    set((state) => ({ responseCollapsed: !state.responseCollapsed })),

  send: async () => {
    const { draft, response, activeRequestId } = get();
    if (response.phase === "loading") {
      return;
    }

    stopElapsedTimer();
    cancelActiveRequest(activeRequestId);

    const toast = useToastStore.getState().push;
    const normalized = normalizeUrl(draft.url);

    if (!normalized) {
      const error: IpcError = {
        code: "VALIDATION",
        message: "Enter a URL before sending",
        retryable: false,
      };
      set({ response: { ...idleResponse(), phase: "error", error } });
      toast(error.message, "error");
      return;
    }

    if (!isTauriRuntime()) {
      const error: IpcError = {
        code: "RUNTIME",
        message: "Run the desktop app (npm run tauri dev) to send requests",
        retryable: false,
      };
      set({ response: { ...idleResponse(), phase: "error", error } });
      toast(error.message, "error");
      return;
    }

    const requestId = newId();
    const startedAt = Date.now();
    const spec: RequestSpec_Deserialize = {
      method: draft.method,
      url: buildUrlWithParams(normalized, draft.params),
      headers: draft.headers
        .filter((row) => row.enabled && row.key.trim() !== "")
        .map((row) => ({
          key: row.key.trim(),
          value: row.value,
          enabled: true,
        })),
      body:
        draft.bodyMode === "raw"
          ? { mode: "raw", content: draft.bodyText }
          : { mode: "none" },
      timeoutMs: 30_000,
    };

    set({
      activeRequestId: requestId,
      responseCollapsed: false,
      response: {
        ...idleResponse(),
        phase: "loading",
        startedAt,
      },
    });

    elapsedTimer = window.setInterval(() => {
      const current = get();
      if (
        current.activeRequestId !== requestId ||
        current.response.phase !== "loading"
      ) {
        stopElapsedTimer();
        return;
      }
      set({
        response: {
          ...current.response,
          elapsedMs: Date.now() - startedAt,
        },
      });
    }, 100);

    const channel = createRequestChannel((event: HttpEvent) => {
      const current = get();
      if (current.activeRequestId !== requestId) {
        return;
      }

      if (event.type === "progress") {
        set({
          response: {
            ...current.response,
            downloadedBytes: event.downloadedBytes,
            elapsedMs: Math.max(current.response.elapsedMs, event.elapsedMs),
          },
        });
      } else if (event.type === "responseHeaders") {
        set({
          response: {
            ...current.response,
            status: event.status,
            statusText: event.statusText,
            ttfbMs: event.ttfbMs,
          },
        });
      }
    });

    try {
      const envelope = await sendHttpRequest(requestId, spec, channel);
      if (get().activeRequestId !== requestId) {
        return;
      }
      stopElapsedTimer();
      set({
        activeRequestId: null,
        response: {
          phase: "success",
          envelope,
          error: null,
          startedAt,
          elapsedMs: envelope.timings.totalMs,
          downloadedBytes: envelope.body.sizeBytes,
          status: envelope.status,
          statusText: envelope.statusText,
          ttfbMs: envelope.timings.ttfbMs,
          cancelling: false,
          fullBody: null,
          loadingFullBody: false,
        },
      });
    } catch (caught) {
      if (get().activeRequestId !== requestId) {
        return;
      }
      stopElapsedTimer();
      const error = normalizeIpcError(caught);
      set({
        activeRequestId: null,
        response: {
          ...get().response,
          phase: "error",
          error,
          elapsedMs: Date.now() - startedAt,
          cancelling: false,
        },
      });
      if (error.code !== "CANCELLED") {
        toast(`${error.code}: ${error.message}`, "error");
      }
    }
  },

  cancel: () => {
    const { activeRequestId, response } = get();
    if (!activeRequestId || response.phase !== "loading") {
      return;
    }

    set({ response: { ...response, cancelling: true } });
    void cancelHttpRequest(activeRequestId).catch((caught) => {
      useToastStore.getState().push(normalizeIpcError(caught).message, "error");
    });
  },

  loadFullBody: async () => {
    const { response } = get();
    const envelope = response.envelope;
    if (
      !envelope ||
      envelope.body.kind !== "text" ||
      response.loadingFullBody ||
      envelope.body.previewBytes >= envelope.body.sizeBytes
    ) {
      return;
    }

    set({ response: { ...response, loadingFullBody: true } });
    try {
      const body = await getResponseBodyText(envelope.requestId, null);
      if (get().response.envelope?.requestId !== envelope.requestId) {
        return;
      }
      set({
        response: { ...get().response, loadingFullBody: false, fullBody: body },
      });
    } catch (caught) {
      set({ response: { ...get().response, loadingFullBody: false } });
      useToastStore
        .getState()
        .push(normalizeIpcError(caught).message, "error");
    }
  },
}));
