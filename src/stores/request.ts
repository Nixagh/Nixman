import { create } from "zustand";
import type { MouseEvent } from "react";

import {
  authToPayload,
  defaultAuth,
  resolveEffectiveAuth,
  type AuthDraft,
} from "@/lib/auth";
import {
  createBodyRow,
  type BodyEntryRow,
  type RawLanguage,
} from "@/lib/body";
import {
  addItem,
  bodyFromDraft,
  collectionRequestIds,
  draftFromRequest,
  findCollection,
  findRequest,
  folderChainForRequest,
  requestFromDraft,
  updateRequestItem,
} from "@/lib/collection";
import {
  networkOptionsForRequest,
  requestSettingsFromApp,
} from "@/lib/requestSettings";
import type {
  HistoryEntry_Serialize,
  HttpEvent,
  IpcError,
  RequestSpec_Deserialize,
  RequestProtocol,
  ResponseEnvelope_Serialize,
  ScriptConsoleEntry,
  ScriptError,
  ScriptRequest_Serialize,
  ScriptTestResult_Serialize,
} from "@/lib/ipc/bindings";
import { draftFromHistory, responseFromHistory } from "@/lib/history";
import { isTauriRuntime } from "@/lib/ipc/commands";
import { runScriptPhase } from "@/lib/ipc/script";
import {
  applyScriptScopes,
  buildScriptRequest,
  buildScriptResponse,
  buildScriptScopes,
  resolveScriptVariableEntries,
  scriptSourcesForPhase,
  scriptVariables,
} from "@/lib/scripting";
import {
  cancelHttpRequest,
  createRequestChannel,
  getResponseBodyText,
  sendHttpRequest,
} from "@/lib/ipc/http";
import type { ParsedCurl } from "@/lib/curl";
import { newId } from "@/lib/id";
import type {
  BodyMode,
  Draft,
  PersistedUiState,
  RequestTab,
} from "@/lib/requestTypes";
import { createRow, ensureTrailingRow, type KeyValueRow } from "@/lib/rows";
import { buildUrlWithParams, normalizeUrl, parseQueryParams, stripQuery } from "@/lib/url";
import { mergeVariables, toHeaderEntries } from "@/lib/variables";

import { reorderTabs as reorderVisibleTabs } from "@/app/components/request/tabStripLayout";

import { useLibraryStore } from "./library";
import { useToastStore } from "./toast";
import { useWebSocketStore } from "./websocket";

export type { BodyMode, Draft, RequestTab } from "@/lib/requestTypes";

export type ResponsePhase = "idle" | "loading" | "success" | "error";

export type ResponseState = {
  phase: ResponsePhase;
  envelope: ResponseEnvelope_Serialize | null;
  error: IpcError | null;
  source?: "live" | "history";
  bodyCached?: boolean;
  startedAt: number | null;
  elapsedMs: number;
  downloadedBytes: number;
  status: number | null;
  statusText: string;
  ttfbMs: number | null;
  cancelling: boolean;
  fullBody: { text: string; truncated: boolean } | null;
  loadingFullBody: boolean;
  scriptTests: ScriptTestResult_Serialize[];
  scriptConsole: ScriptConsoleEntry[];
  scriptErrors: ScriptError[];
  scriptDurationMs: number | null;
};

export type RequestTabState = {
  id: string;
  collectionId: string | null;
  requestId: string | null;
  name: string;
  dirty: boolean;
  activeEditorTab: RequestTab;
  draft: Draft;
  history: Draft[];
  future: Draft[];
  response: ResponseState;
  activeRequestId: string | null;
  responseCollapsed: boolean;
  responseFilter: string;
};

type RequestState = {
  tabs: RequestTabState[];
  activeTabId: string | null;
  // MouseEvent keeps legacy direct onClick={newTab} handlers HTTP-only.
  newTab: (protocol?: RequestProtocol | MouseEvent) => void;
  openRequest: (collectionId: string, requestId: string) => void;
  openHistory: (entry: HistoryEntry_Serialize) => void;
  closeTab: (id: string) => void;
  closeOtherTabs: (keepId: string) => void;
  closeAllTabs: () => void;
  closeTabsForRequests: (requestIds: string[]) => void;
  syncRequestName: (
    collectionId: string,
    requestId: string,
    name: string,
  ) => void;
  activateTab: (id: string) => void;
  reorderTabs: (
    draggedId: string,
    targetId: string,
    position: "before" | "after",
    visibleIds: string[],
  ) => void;
  setActiveEditorTab: (tab: RequestTab) => void;
  setMethod: (method: string) => void;
  applyCurlImport: (parsed: ParsedCurl) => void;
  setUrl: (url: string) => void;
  setParams: (rows: KeyValueRow[]) => void;
  setHeaders: (rows: KeyValueRow[]) => void;
  setBodyMode: (mode: BodyMode) => void;
  setBodyText: (text: string) => void;
  setBodyLanguage: (language: RawLanguage) => void;
  setBodyEntries: (entries: BodyEntryRow[]) => void;
  setBinaryPath: (path: string) => void;
  setGraphqlQuery: (query: string) => void;
  setGraphqlVariables: (variables: string) => void;
  setGraphqlOperationName: (name: string) => void;
  setAuth: (auth: AuthDraft) => void;
  setRequestSettings: (settings: Draft["settings"]) => void;
  setPreRequestScript: (source: string) => void;
  setTestsScript: (source: string) => void;
  undo: () => void;
  redo: () => void;
  toggleResponseCollapsed: () => void;
  setResponseCollapsed: (collapsed: boolean) => void;
  setResponseFilter: (filter: string) => void;
  send: () => Promise<ResponseEnvelope_Serialize | null>;
  cancel: () => void;
  loadFullBody: () => Promise<void>;
  saveActive: () => Promise<boolean>;
  saveNewActive: (input: {
    collectionId: string;
    folderId: string | null;
    name: string;
  }) => Promise<boolean>;
  restore: (ui: PersistedUiState | null) => void;
};

const timers = new Map<string, ReturnType<typeof setInterval>>();

function stopTimer(tabId: string): void {
  const timer = timers.get(tabId);
  if (timer !== undefined) {
    window.clearInterval(timer);
    timers.delete(tabId);
  }
}

function defaultDraft(protocol: RequestProtocol = "http"): Draft {
  return {
    protocol,
    method: "GET",
    url: "",
    params: [createRow()],
    headers: [createRow()],
    bodyMode: "none",
    bodyText: "",
    bodyLanguage: "json",
    bodyEntries: [createBodyRow()],
    binaryPath: "",
    graphqlQuery: "",
    graphqlVariables: "",
    graphqlOperationName: "",
    auth: defaultAuth(),
    settings: requestSettingsFromApp(useLibraryStore.getState().settings),
    scripts: { preRequest: "", tests: "" },
  };
}

function idleResponse(): ResponseState {
  return {
    phase: "idle",
    envelope: null,
    error: null,
    source: "live",
    bodyCached: false,
    startedAt: null,
    elapsedMs: 0,
    downloadedBytes: 0,
    status: null,
    statusText: "",
    ttfbMs: null,
    cancelling: false,
    fullBody: null,
    loadingFullBody: false,
    scriptTests: [],
    scriptConsole: [],
    scriptErrors: [],
    scriptDurationMs: null,
  };
}

function makeTab(input: {
  collectionId: string | null;
  requestId: string | null;
  name: string;
  draft: Draft;
  dirty: boolean;
  activeEditorTab?: RequestTab;
  response?: ResponseState;
}): RequestTabState {
  return {
    id: newId(),
    collectionId: input.collectionId,
    requestId: input.requestId,
    name: input.name,
    dirty: input.dirty,
    activeEditorTab: input.activeEditorTab ?? "params",
    draft: input.draft,
    history: [],
    future: [],
    response: input.response ?? idleResponse(),
    activeRequestId: null,
    responseCollapsed: false,
    responseFilter: "",
  };
}

function historyResponse(entry: HistoryEntry_Serialize): ResponseState {
  const base = idleResponse();
  const startedAt = Date.parse(entry.ts);
  const common = {
    ...base,
    source: "history" as const,
    bodyCached: false,
    startedAt: Number.isFinite(startedAt) ? startedAt : null,
    elapsedMs: entry.timeMs,
    downloadedBytes: entry.sizeBytes,
    status: entry.status || null,
    statusText: entry.statusText,
  };
  if (entry.error) {
    return {
      ...common,
      phase: "error",
      error: {
        code: "HISTORY",
        message: entry.error,
        retryable: false,
      },
    };
  }
  return {
    ...common,
    phase: "success",
    envelope: responseFromHistory(entry),
  };
}

function activeTab(state: RequestState): RequestTabState | null {
  return state.tabs.find((tab) => tab.id === state.activeTabId) ?? null;
}

function updateTab(
  tabs: RequestTabState[],
  tabId: string,
  updater: (tab: RequestTabState) => RequestTabState,
): RequestTabState[] {
  return tabs.map((tab) => (tab.id === tabId ? updater(tab) : tab));
}

function nextActiveId(tabs: RequestTabState[], closedId: string): string | null {
  const index = tabs.findIndex((tab) => tab.id === closedId);
  const remaining = tabs.filter((tab) => tab.id !== closedId);
  if (remaining.length === 0) {
    return null;
  }
  const next = remaining[Math.min(index, remaining.length - 1)];
  return next?.id ?? null;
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
    code: "IPC",
    message: error instanceof Error ? error.message : String(error),
    retryable: false,
  };
}

function variablesForTab(tab: RequestTabState): ReturnType<typeof mergeVariables> {
  const library = useLibraryStore.getState();
  const collection = findCollection(library.collections, tab.collectionId);
  const folders = collection
    ? folderChainForRequest(collection, tab.requestId).map((folder) => ({
        id: folder.id,
        name: folder.name,
        variables: folder.variables,
      }))
    : [];
  const environment =
    library.environments.find(
      (value) => value.id === library.activeEnvironmentId,
    ) ?? null;

  return mergeVariables({
    globals: library.globals,
    collection: collection?.variables ?? [],
    folders,
    environment: environment?.values ?? [],
  });
}

export const useRequestStore = create<RequestState>((set, get) => ({
  tabs: [],
  activeTabId: null,

  newTab: (protocol = "http") =>
    set((state) => {
      const requestedProtocol =
        protocol === "websocket" || protocol === "grpc" ? protocol : "http";
      const tab = makeTab({
        collectionId: null,
        requestId: null,
        name: "Untitled request",
        draft: defaultDraft(requestedProtocol),
        dirty: false,
      });
      return { tabs: [...state.tabs, tab], activeTabId: tab.id };
    }),

  openRequest: (collectionId, requestId) =>
    set((state) => {
      const existing = state.tabs.find(
        (tab) =>
          tab.collectionId === collectionId && tab.requestId === requestId,
      );
      if (existing) {
        return { activeTabId: existing.id };
      }

      const collection = findCollection(
        useLibraryStore.getState().collections,
        collectionId,
      );
      const request = collection ? findRequest(collection, requestId) : null;
      if (!request) {
        return {};
      }

      const tab = makeTab({
        collectionId,
        requestId,
        name: request.name,
        draft: draftFromRequest(request),
        dirty: false,
      });
      return { tabs: [...state.tabs, tab], activeTabId: tab.id };
    }),

  openHistory: (entry) =>
    set((state) => {
      const tab = makeTab({
        collectionId: null,
        requestId: null,
        name: entry.name || `${entry.method} request`,
        draft: draftFromHistory(
          entry,
          requestSettingsFromApp(useLibraryStore.getState().settings),
        ),
        dirty: true,
        response: historyResponse(entry),
      });
      return { tabs: [...state.tabs, tab], activeTabId: tab.id };
    }),

  closeTab: (id) =>
    set((state) => {
      const closing = state.tabs.find((tab) => tab.id === id);
      if (!closing) {
        return {};
      }
      if (closing.activeRequestId) {
        void cancelHttpRequest(closing.activeRequestId).catch(() => undefined);
      }
      stopTimer(id);
      if (closing.draft.protocol === "websocket") {
        useWebSocketStore.getState().closeTab(id);
      }
      return {
        tabs: state.tabs.filter((tab) => tab.id !== id),
        activeTabId:
          state.activeTabId === id
            ? nextActiveId(state.tabs, id)
            : state.activeTabId,
      };
    }),

  closeOtherTabs: (keepId) =>
    set((state) => {
      const keep = state.tabs.find((tab) => tab.id === keepId);
      if (!keep) {
        return {};
      }
      for (const tab of state.tabs) {
        if (tab.id === keepId) {
          continue;
        }
        if (tab.activeRequestId) {
          void cancelHttpRequest(tab.activeRequestId).catch(() => undefined);
        }
        stopTimer(tab.id);
        if (tab.draft.protocol === "websocket") {
          useWebSocketStore.getState().closeTab(tab.id);
        }
      }
      return { tabs: [keep], activeTabId: keep.id };
    }),

  closeAllTabs: () =>
    set((state) => {
      for (const tab of state.tabs) {
        if (tab.activeRequestId) {
          void cancelHttpRequest(tab.activeRequestId).catch(() => undefined);
        }
        stopTimer(tab.id);
        if (tab.draft.protocol === "websocket") {
          useWebSocketStore.getState().closeTab(tab.id);
        }
      }
      return { tabs: [], activeTabId: null };
    }),

  closeTabsForRequests: (requestIds) =>
    set((state) => {
      const ids = new Set(requestIds);
      const closing = state.tabs.filter(
        (tab) => tab.requestId !== null && ids.has(tab.requestId),
      );
      for (const tab of closing) {
        if (tab.activeRequestId) {
          void cancelHttpRequest(tab.activeRequestId).catch(() => undefined);
        }
        stopTimer(tab.id);
        if (tab.draft.protocol === "websocket") {
          useWebSocketStore.getState().closeTab(tab.id);
        }
      }
      const tabs = state.tabs.filter(
        (tab) => tab.requestId === null || !ids.has(tab.requestId),
      );
      return {
        tabs,
        activeTabId: tabs.some((tab) => tab.id === state.activeTabId)
          ? state.activeTabId
          : tabs[0]?.id ?? null,
      };
    }),

  syncRequestName: (collectionId, requestId, name) =>
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.collectionId === collectionId && tab.requestId === requestId
          ? { ...tab, name }
          : tab,
      ),
    })),

  activateTab: (id) => set({ activeTabId: id }),

  reorderTabs: (draggedId, targetId, position, visibleIds) =>
    set((state) => {
      const tabs = reorderVisibleTabs({
        tabs: state.tabs,
        visibleIds,
        draggedId,
        targetId,
        position,
      });
      return tabs === state.tabs ? {} : { tabs };
    }),

  setActiveEditorTab: (editorTab) => {
    const state = get();
    const current = activeTab(state);
    if (!current) {
      return;
    }
    set({
      tabs: updateTab(state.tabs, current.id, (tab) => ({
        ...tab,
        activeEditorTab: editorTab,
      })),
    });
  },

  setMethod: (method) => updateDraftAction(set, get, (draft) => ({ ...draft, method })),

  applyCurlImport: (parsed) =>
    updateDraftAction(set, get, (draft) => ({
      ...draft,
      method: parsed.method,
      url: parsed.url,
      params: ensureTrailingRow(
        parseQueryParams(parsed.url).map((param) => createRow(param)),
      ),
      headers: ensureTrailingRow(
        parsed.headers.map((header) => createRow(header)),
      ),
      bodyMode: parsed.bodyMode,
      bodyText: parsed.bodyText,
      bodyLanguage: parsed.bodyLanguage,
      bodyEntries:
        parsed.bodyEntries.length > 0
          ? [...parsed.bodyEntries, createBodyRow()]
          : [createBodyRow()],
      binaryPath: "",
      auth: parsed.auth,
      settings: { ...draft.settings, ...parsed.settings },
    })),

  setUrl: (url) => {
    const params = ensureTrailingRow(
      parseQueryParams(url).map((param) => createRow(param)),
    );
    updateDraftAction(set, get, (draft) => ({ ...draft, url, params }));
  },

  setParams: (rows) =>
    updateDraftAction(set, get, (draft) => ({
      ...draft,
      params: rows,
      url: draft.url.trim() ? buildUrlWithParams(draft.url, rows) : draft.url,
    })),

  setHeaders: (rows) =>
    updateDraftAction(set, get, (draft) => ({ ...draft, headers: rows })),

  setBodyMode: (mode) =>
    updateDraftAction(set, get, (draft) => ({ ...draft, bodyMode: mode })),

  setBodyText: (text) =>
    updateDraftAction(set, get, (draft) => ({ ...draft, bodyText: text })),

  setBodyLanguage: (bodyLanguage) =>
    updateDraftAction(set, get, (draft) => ({ ...draft, bodyLanguage })),

  setBodyEntries: (bodyEntries) =>
    updateDraftAction(set, get, (draft) => ({ ...draft, bodyEntries })),

  setBinaryPath: (binaryPath) =>
    updateDraftAction(set, get, (draft) => ({ ...draft, binaryPath })),

  setGraphqlQuery: (graphqlQuery) =>
    updateDraftAction(set, get, (draft) => ({ ...draft, graphqlQuery })),

  setGraphqlVariables: (graphqlVariables) =>
    updateDraftAction(set, get, (draft) => ({ ...draft, graphqlVariables })),

  setGraphqlOperationName: (graphqlOperationName) =>
    updateDraftAction(set, get, (draft) => ({ ...draft, graphqlOperationName })),

  setAuth: (auth) =>
    updateDraftAction(set, get, (draft) => ({ ...draft, auth })),

  setRequestSettings: (settings) =>
    updateDraftAction(set, get, (draft) => ({ ...draft, settings })),

  setPreRequestScript: (source) =>
    updateDraftAction(set, get, (draft) => ({
      ...draft,
      scripts: { ...draft.scripts, preRequest: source },
    })),

  setTestsScript: (source) =>
    updateDraftAction(set, get, (draft) => ({
      ...draft,
      scripts: { ...draft.scripts, tests: source },
    })),

  undo: () =>
    set((state) => {
      const tab = activeTab(state);
      const previous = tab?.history.at(-1);
      if (!tab || !previous) {
        return {};
      }
      return {
        tabs: updateTab(state.tabs, tab.id, (current) => ({
          ...current,
          draft: previous,
          history: current.history.slice(0, -1),
          future: [current.draft, ...current.future].slice(0, 100),
          dirty: true,
        })),
      };
    }),

  redo: () =>
    set((state) => {
      const tab = activeTab(state);
      const next = tab?.future[0];
      if (!tab || !next) {
        return {};
      }
      return {
        tabs: updateTab(state.tabs, tab.id, (current) => ({
          ...current,
          draft: next,
          history: [...current.history, current.draft].slice(-100),
          future: current.future.slice(1),
          dirty: true,
        })),
      };
    }),

  toggleResponseCollapsed: () => {
    const state = get();
    const current = activeTab(state);
    if (!current) {
      return;
    }
    set({
      tabs: updateTab(state.tabs, current.id, (tab) => ({
        ...tab,
        responseCollapsed: !tab.responseCollapsed,
      })),
    });
  },

  setResponseCollapsed: (collapsed) => {
    const state = get();
    const current = activeTab(state);
    if (!current) {
      return;
    }
    set({
      tabs: updateTab(state.tabs, current.id, (tab) => ({
        ...tab,
        responseCollapsed: collapsed,
      })),
    });
  },

  setResponseFilter: (filter) => {
    const state = get();
    const current = activeTab(state);
    if (!current) {
      return;
    }
    set({
      tabs: updateTab(state.tabs, current.id, (tab) => ({
        ...tab,
        responseFilter: filter,
      })),
    });
  },

  send: async () => {
    const state = get();
    const tab = activeTab(state);
    if (!tab || tab.response.phase === "loading" || tab.draft.protocol !== "http") {
      return null;
    }

    const toast = useToastStore.getState().push;
    const normalized = normalizeUrl(tab.draft.url);

    if (!normalized) {
      const error: IpcError = {
        code: "VALIDATION",
        message: "Enter a URL before sending",
        retryable: false,
      };
      set({
        tabs: updateTab(state.tabs, tab.id, (current) => ({
          ...current,
          response: { ...idleResponse(), phase: "error", error },
        })),
      });
      toast(error.message, "error");
      return null;
    }

    if (!isTauriRuntime()) {
      const error: IpcError = {
        code: "RUNTIME",
        message: "Run the desktop app (npm run tauri dev) to send requests",
        retryable: false,
      };
      set({
        tabs: updateTab(state.tabs, tab.id, (current) => ({
          ...current,
          response: { ...idleResponse(), phase: "error", error },
        })),
      });
      toast(error.message, "error");
      return null;
    }

    const requestId = newId();
    const startedAt = Date.now();
    const library = useLibraryStore.getState();
    const collection = findCollection(library.collections, tab.collectionId);
    const folders = collection
      ? folderChainForRequest(collection, tab.requestId)
      : [];
    const environment =
      library.environments.find(
        (value) => value.id === library.activeEnvironmentId,
      ) ?? null;
    const effectiveAuth = resolveEffectiveAuth({
      requestAuth: tab.draft.auth,
      folders,
      collection,
    });
    const network = networkOptionsForRequest(
      tab.draft.settings,
      library.settings,
    );
    const baseVariables = variablesForTab(tab);
    const scriptsEnabled = library.settings?.scriptsEnabled !== false;
    const scriptTimeoutMs = Math.min(
      30_000,
      Math.max(500, library.settings?.scriptTimeoutMs ?? 5_000),
    );
    const allowSendRequest =
      library.settings?.allowSendRequestInScripts ?? true;

    let scopes = buildScriptScopes({
      collection,
      environment,
      globals: library.globals,
      merged: baseVariables,
    });
    let variableEntries = toHeaderEntries(baseVariables);
    let redactValues = baseVariables
      .filter((variable) => variable.secret && variable.value.trim() !== "")
      .map((variable) => variable.value);
    let scriptedRequest: ScriptRequest_Serialize | null = null;
    const preTests: ScriptTestResult_Serialize[] = [];
    const preConsole: ScriptConsoleEntry[] = [];
    const preErrors: ScriptError[] = [];
    let preDuration = 0;

    if (scriptsEnabled) {
      const sources = scriptSourcesForPhase({
        phase: "preRequest",
        collection,
        folders,
        draft: tab.draft,
      });
      if (sources.length > 0) {
        try {
          const scriptRequest = buildScriptRequest({
            draft: tab.draft,
            collection,
            folders,
          });
          scriptRequest.url = buildUrlWithParams(
            normalized,
            tab.draft.params,
          );
          const result = await runScriptPhase(
            {
              phase: "preRequest",
              scripts: sources,
              request: scriptRequest,
              response: null,
              scopes,
              timeoutMs: scriptTimeoutMs,
              allowSendRequest,
            },
            network,
          );
          applyScriptScopes(result.scopes, {
            collectionId: tab.collectionId,
            environmentId: library.activeEnvironmentId,
          });
          scopes = result.scopes;
          scriptedRequest = result.request;
          const refreshedVariables = variablesForTab(tab);
          variableEntries = resolveScriptVariableEntries(
            baseVariables,
            refreshedVariables,
            scriptVariables(result.scopes),
          );
          const secretKeys = new Set(
            refreshedVariables
              .filter((variable) => variable.secret)
              .map((variable) => variable.key),
          );
          redactValues = variableEntries
            .filter(
              (variable) =>
                secretKeys.has(variable.key) && variable.value.trim() !== "",
            )
            .map((variable) => variable.value);
          preTests.push(...result.tests);
          preConsole.push(...result.console);
          preErrors.push(...result.errors);
          preDuration = result.durationMs;
        } catch (caught) {
          const message = normalizeIpcError(caught).message;
          preErrors.push({ source: "engine", message });
          toast(`Pre-request script: ${message}`, "error");
        }
      }
    }

    const scriptedUrl = scriptedRequest
      ? normalizeUrl(scriptedRequest.url) ?? scriptedRequest.url
      : normalized;
    const spec: RequestSpec_Deserialize = {
      method: scriptedRequest?.method ?? tab.draft.method,
      url: stripQuery(scriptedUrl),
      query: scriptedRequest
        ? parseQueryParams(scriptedUrl).map((row) => ({
            key: row.key.trim(),
            value: row.value,
            enabled: true,
          }))
        : tab.draft.params
            .filter((row) => row.enabled && row.key.trim() !== "")
            .map((row) => ({
              key: row.key.trim(),
              value: row.value,
              enabled: true,
            })),
      headers: scriptedRequest
        ? scriptedRequest.headers.map((header) => ({
            key: header.key,
            value: header.value,
            enabled: true,
          }))
        : tab.draft.headers
            .filter((row) => row.enabled && row.key.trim() !== "")
            .map((row) => ({
              key: row.key.trim(),
              value: row.value,
              enabled: true,
            })),
      body: bodyFromDraft(tab.draft),
      auth: authToPayload(effectiveAuth.auth),
      network,
      timeoutMs: tab.draft.settings.timeoutMs,
    };

    set({
      tabs: updateTab(state.tabs, tab.id, (current) => ({
        ...current,
        responseCollapsed: false,
        activeRequestId: requestId,
        response: { ...idleResponse(), phase: "loading", startedAt },
      })),
    });

    stopTimer(tab.id);
    timers.set(
      tab.id,
      window.setInterval(() => {
        const current = get().tabs.find((value) => value.id === tab.id);
        if (!current || current.activeRequestId !== requestId) {
          stopTimer(tab.id);
          return;
        }
        set({
          tabs: updateTab(get().tabs, tab.id, (value) => ({
            ...value,
            response: {
              ...value.response,
              elapsedMs: Date.now() - startedAt,
            },
          })),
        });
      }, 100),
    );

    const channel = createRequestChannel((event: HttpEvent) => {
      const current = get().tabs.find((value) => value.id === tab.id);
      if (!current || current.activeRequestId !== requestId) {
        return;
      }

      if (event.type === "progress") {
        set({
          tabs: updateTab(get().tabs, tab.id, (value) => ({
            ...value,
            response: {
              ...value.response,
              downloadedBytes: event.downloadedBytes,
              elapsedMs: Math.max(value.response.elapsedMs, event.elapsedMs),
            },
          })),
        });
      } else if (event.type === "responseHeaders") {
        set({
          tabs: updateTab(get().tabs, tab.id, (value) => ({
            ...value,
            response: {
              ...value.response,
              status: event.status,
              statusText: event.statusText,
              ttfbMs: event.ttfbMs,
            },
          })),
        });
      }
    });

    try {
      const envelope = await sendHttpRequest(
        requestId,
        spec,
        variableEntries,
        {
          name: tab.name,
          collectionId: tab.collectionId,
          requestId: tab.requestId,
          environmentId: library.activeEnvironmentId,
        },
        redactValues,
        channel,
      );
      const scriptTests = [...preTests];
      const scriptConsole = [...preConsole];
      const scriptErrors = [...preErrors];
      let scriptDurationMs = preDuration;

      if (scriptsEnabled) {
        const testSources = scriptSourcesForPhase({
          phase: "test",
          collection,
          folders,
          draft: tab.draft,
        });
        if (testSources.length > 0) {
          try {
            let responseBody: string | null = null;
            let bodyTruncated = false;
            if (envelope.body.kind === "text") {
              if (envelope.body.sizeBytes > 10 * 1024 * 1024) {
                bodyTruncated = true;
              } else {
                try {
                  const full = await getResponseBodyText(
                    requestId,
                    10 * 1024 * 1024,
                  );
                  responseBody = full.text;
                  bodyTruncated = full.truncated;
                } catch {
                  responseBody = envelope.body.previewText;
                  bodyTruncated = true;
                }
              }
            }
            const scriptResponse = buildScriptResponse({
              envelope,
              body: responseBody,
              bodyTruncated,
            });
            const result = await runScriptPhase(
              {
                phase: "test",
                scripts: testSources,
                request: scriptedRequest
                  ? {
                      method: scriptedRequest.method,
                      url: scriptedRequest.url,
                      headers: scriptedRequest.headers,
                      body: scriptedRequest.body,
                      authType: scriptedRequest.authType,
                    }
                  : buildScriptRequest({
                      draft: tab.draft,
                      collection,
                      folders,
                    }),
                response: scriptResponse,
                scopes,
                timeoutMs: scriptTimeoutMs,
                allowSendRequest,
              },
              network,
            );
            applyScriptScopes(result.scopes, {
              collectionId: tab.collectionId,
              environmentId: library.activeEnvironmentId,
            });
            scriptTests.push(...result.tests);
            scriptConsole.push(...result.console);
            scriptErrors.push(...result.errors);
            scriptDurationMs += result.durationMs;
          } catch (caught) {
            scriptErrors.push({
              source: "engine",
              message: normalizeIpcError(caught).message,
            });
          }
        }
      }

      const current = get().tabs.find((value) => value.id === tab.id);
      if (!current || current.activeRequestId !== requestId) {
        return null;
      }
      stopTimer(tab.id);
      const result = structuredClone(envelope);
      set({
        tabs: updateTab(get().tabs, tab.id, (value) => ({
          ...value,
          activeRequestId: null,
          response: {
            phase: "success",
            envelope,
            error: null,
            source: "live",
            bodyCached: true,
            startedAt,
            elapsedMs: envelope.timings.totalMs,
            downloadedBytes: envelope.body.sizeBytes,
            status: envelope.status,
            statusText: envelope.statusText,
            ttfbMs: envelope.timings.ttfbMs,
            cancelling: false,
            fullBody: null,
            loadingFullBody: false,
            scriptTests,
            scriptConsole,
            scriptErrors,
            scriptDurationMs,
          },
        })),
      });
      return result;
    } catch (caught) {
      const current = get().tabs.find((value) => value.id === tab.id);
      if (!current || current.activeRequestId !== requestId) {
        return null;
      }
      stopTimer(tab.id);
      const error = normalizeIpcError(caught);
      set({
        tabs: updateTab(get().tabs, tab.id, (value) => ({
          ...value,
          activeRequestId: null,
          response: {
            ...value.response,
            phase: "error",
            error,
            elapsedMs: Date.now() - startedAt,
            cancelling: false,
          },
        })),
      });
      if (error.code !== "CANCELLED") {
        toast(`${error.code}: ${error.message}`, "error");
      }
      return null;
    }
  },

  cancel: () => {
    const state = get();
    const tab = activeTab(state);
    if (!tab?.activeRequestId || tab.response.phase !== "loading") {
      return;
    }
    set({
      tabs: updateTab(state.tabs, tab.id, (current) => ({
        ...current,
        response: { ...current.response, cancelling: true },
      })),
    });
    void cancelHttpRequest(tab.activeRequestId).catch((caught) => {
      useToastStore.getState().push(normalizeIpcError(caught).message, "error");
    });
  },

  loadFullBody: async () => {
    const state = get();
    const tab = activeTab(state);
    const envelope = tab?.response.envelope;
    if (
      !tab ||
      tab.response.source === "history" ||
      !tab.response.bodyCached ||
      !envelope ||
      envelope.body.kind !== "text" ||
      tab.response.loadingFullBody ||
      envelope.body.previewBytes >= envelope.body.sizeBytes
    ) {
      return;
    }

    set({
      tabs: updateTab(state.tabs, tab.id, (current) => ({
        ...current,
        response: { ...current.response, loadingFullBody: true },
      })),
    });

    try {
      const body = await getResponseBodyText(envelope.requestId, null);
      const current = get().tabs.find((value) => value.id === tab.id);
      if (!current || current.response.envelope?.requestId !== envelope.requestId) {
        return;
      }
      set({
        tabs: updateTab(get().tabs, tab.id, (value) => ({
          ...value,
          response: { ...value.response, loadingFullBody: false, fullBody: body },
        })),
      });
    } catch (caught) {
      const current = get().tabs.find((value) => value.id === tab.id);
      if (!current) {
        return;
      }
      set({
        tabs: updateTab(get().tabs, tab.id, (value) => ({
          ...value,
          response: { ...value.response, loadingFullBody: false },
        })),
      });
      useToastStore.getState().push(normalizeIpcError(caught).message, "error");
    }
  },

  saveActive: async () => {
    const state = get();
    const tab = activeTab(state);
    if (!tab?.collectionId || !tab.requestId) {
      return false;
    }

    const library = useLibraryStore.getState();
    const collection = findCollection(library.collections, tab.collectionId);
    if (!collection) {
      library.setError("The collection for this request no longer exists");
      return false;
    }
    const existing = findRequest(collection, tab.requestId);
    if (!existing) {
      set({
        tabs: updateTab(state.tabs, tab.id, (current) => ({
          ...current,
          requestId: null,
          dirty: true,
        })),
      });
      useToastStore
        .getState()
        .push("Request no longer exists — save it as a new request", "error");
      return false;
    }

    const request = requestFromDraft({
      requestId: tab.requestId,
      name: tab.name,
      draft: tab.draft,
      existing,
    });
    const updated = updateRequestItem(collection, request.id, request);
    const saved = await library.saveCollection(updated);
    if (!saved) {
      return false;
    }

    set((current) => ({
      tabs: updateTab(current.tabs, tab.id, (value) => ({
        ...value,
        name: request.name,
        dirty: false,
      })),
    }));
    useToastStore.getState().push("Request saved", "success");
    return true;
  },

  saveNewActive: async ({ collectionId, folderId, name }) => {
    const state = get();
    const tab = activeTab(state);
    if (!tab) {
      return false;
    }
    const trimmedName = name.trim();
    if (!trimmedName) {
      return false;
    }

    const library = useLibraryStore.getState();
    const collection = findCollection(library.collections, collectionId);
    if (!collection) {
      library.setError("Select a valid collection");
      return false;
    }

    const requestId = newId();
    const request = requestFromDraft({
      requestId,
      name: trimmedName,
      draft: tab.draft,
    });
    const withItem = addItem(collection, folderId, {
      type: "request",
      ...request,
    });
    const saved = await library.saveCollection(withItem);
    if (!saved) {
      return false;
    }

    set((current) => ({
      tabs: updateTab(current.tabs, tab.id, (value) => ({
        ...value,
        collectionId,
        requestId,
        name: trimmedName,
        dirty: false,
      })),
    }));
    useToastStore.getState().push("Request saved", "success");
    return true;
  },

  restore: (ui) => {
    if (!ui) {
      return;
    }
    const library = useLibraryStore.getState();
    const tabs = ui.tabs.map((persisted) => {
      let collectionId = persisted.collectionId;
      let requestId = persisted.requestId;
      let dirty = persisted.dirty;

      if (collectionId) {
        const collection = findCollection(library.collections, collectionId);
        if (!collection) {
          collectionId = null;
          requestId = null;
          dirty = true;
        } else if (requestId && !findRequest(collection, requestId)) {
          requestId = null;
          dirty = true;
        }
      }

      return {
        id: persisted.id,
        collectionId,
        requestId,
        name: persisted.name,
        dirty,
        activeEditorTab: persisted.activeEditorTab,
        draft: persisted.draft,
        history: [],
        future: [],
        response: idleResponse(),
        activeRequestId: null,
        responseCollapsed: false,
        responseFilter: "",
      } satisfies RequestTabState;
    });

    const activeTabId =
      ui.activeTabId && tabs.some((tab) => tab.id === ui.activeTabId)
        ? ui.activeTabId
        : tabs[0]?.id ?? null;

    set({ tabs, activeTabId });
    for (const tab of tabs) {
      if (tab.draft.protocol === "websocket") {
        useWebSocketStore.getState().closeTab(tab.id);
      }
    }
  },
}));

function updateDraftAction(
  set: (
    partial:
      | Partial<RequestState>
      | ((state: RequestState) => Partial<RequestState>),
  ) => void,
  get: () => RequestState,
  updater: (draft: Draft) => Draft,
): void {
  const state = get();
  const tab = activeTab(state);
  if (!tab) {
    return;
  }
  set({
    tabs: updateTab(state.tabs, tab.id, (current) => ({
      ...current,
      draft: updater(current.draft),
      history: [...current.history, current.draft].slice(-100),
      future: [],
      dirty: true,
    })),
  });
}

export function useActiveTab(): RequestTabState | null {
  return useRequestStore(
    (state) => state.tabs.find((tab) => tab.id === state.activeTabId) ?? null,
  );
}

/** Request ids belonging to a collection, used when deleting a collection. */
export function requestIdsForCollection(collectionId: string): string[] {
  const collection = findCollection(
    useLibraryStore.getState().collections,
    collectionId,
  );
  return collection ? collectionRequestIds(collection) : [];
}
