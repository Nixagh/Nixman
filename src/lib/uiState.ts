import type {
  Draft,
  PersistedTab,
  PersistedUiState,
  RequestTab,
} from "./requestTypes";
import { authFromSaved, defaultAuth } from "./auth";
import {
  createBodyRow,
  ensureBodyTrailingRow,
  normalizeRawLanguage,
  type BodyEntryRow,
} from "./body";
import { normalizeRequestSettings } from "./requestSettings";
import { normalizeGrpcDraft } from "./grpc";
import type { RequestProtocol } from "./ipc/bindings";
import { createRow, ensureTrailingRow, type KeyValueRow } from "./rows";

type TabLike = {
  id: string;
  collectionId: string | null;
  requestId: string | null;
  name: string;
  dirty: boolean;
  activeEditorTab: RequestTab;
  draft: Draft;
};

export function buildUiState(
  tabs: TabLike[],
  activeTabId: string | null,
  expandedIds: string[],
  scrubSecrets = false,
  runnerSelections: Record<string, string[]> = {},
): PersistedUiState {
  return {
    schemaVersion: 1,
    activeTabId,
    tabs: tabs.map((tab) => ({
      id: tab.id,
      collectionId: tab.collectionId,
      requestId: tab.requestId,
      name: tab.name,
      dirty: tab.dirty,
      activeEditorTab: tab.activeEditorTab,
      draft: {
        protocol: tab.draft.protocol,
        method: tab.draft.method,
        url: tab.draft.url,
        params: tab.draft.params,
        headers:
          scrubSecrets || tab.draft.headers.some((header) => header.secretRef)
            ? tab.draft.headers.map((header) =>
                header.secretRef ? { ...header, value: "" } : header,
              )
            : tab.draft.headers,
        bodyMode: tab.draft.bodyMode,
        bodyText: tab.draft.bodyText,
        bodyLanguage: tab.draft.bodyLanguage,
        bodyEntries: tab.draft.bodyEntries,
        binaryPath: tab.draft.binaryPath,
        graphqlQuery: tab.draft.graphqlQuery,
        graphqlVariables: tab.draft.graphqlVariables,
        graphqlOperationName: tab.draft.graphqlOperationName,
        grpc:
          !tab.draft.grpc
            ? undefined
            : scrubSecrets || tab.draft.grpc.metadata.some((row) => row.secretRef)
              ? {
                  ...tab.draft.grpc,
                  metadata: tab.draft.grpc.metadata.map((row) =>
                    row.secretRef ? { ...row, value: "" } : row,
                  ),
                }
              : tab.draft.grpc,
        auth:
          scrubSecrets ||
          tab.draft.auth.passwordRef ||
          tab.draft.auth.tokenRef ||
          tab.draft.auth.valueRef
            ? {
                ...tab.draft.auth,
                password: tab.draft.auth.passwordRef || scrubSecrets ? "" : tab.draft.auth.password,
                token: tab.draft.auth.tokenRef || scrubSecrets ? "" : tab.draft.auth.token,
                value: tab.draft.auth.valueRef || scrubSecrets ? "" : tab.draft.auth.value,
              }
            : tab.draft.auth,
        settings: tab.draft.settings,
        scripts: tab.draft.scripts,
      },
    })),
    sidebar: { expandedIds },
    runner: { selections: runnerSelections },
  };
}

export function parseUiState(raw: string | null): PersistedUiState | null {
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) {
      return null;
    }

    const rawTabs = Array.isArray(parsed.tabs) ? parsed.tabs : [];
    const tabs = rawTabs
      .map((value) => parseTab(value))
      .filter((tab): tab is PersistedTab => tab !== null);

    const sidebar = isRecord(parsed.sidebar) ? parsed.sidebar : {};
    const expandedIds = Array.isArray(sidebar.expandedIds)
      ? sidebar.expandedIds.filter((id): id is string => typeof id === "string")
      : [];

    const activeTabId =
      typeof parsed.activeTabId === "string" ? parsed.activeTabId : null;

    const runner = isRecord(parsed.runner) ? parsed.runner : {};
    const selections: Record<string, string[]> = {};
    if (isRecord(runner.selections)) {
      for (const [key, ids] of Object.entries(runner.selections)) {
        if (Array.isArray(ids)) {
          selections[key] = ids.filter((id): id is string => typeof id === "string");
        }
      }
    }

    return {
      schemaVersion: 1,
      activeTabId,
      tabs,
      sidebar: { expandedIds },
      runner: { selections },
    };
  } catch {
    return null;
  }
}

function parseTab(value: unknown): PersistedTab | null {
  if (!isRecord(value) || typeof value.id !== "string") {
    return null;
  }

  const draft = parseDraft(value.draft);
  if (!draft) {
    return null;
  }

  return {
    id: value.id,
    collectionId: typeof value.collectionId === "string" ? value.collectionId : null,
    requestId: typeof value.requestId === "string" ? value.requestId : null,
    name: typeof value.name === "string" ? value.name : "Untitled request",
    dirty: Boolean(value.dirty),
    activeEditorTab: resolveEditorTab(value.activeEditorTab, draft.protocol),
    draft,
  };
}

function parseDraft(value: unknown): Draft | null {
  if (!isRecord(value)) {
    return null;
  }

  const method = typeof value.method === "string" ? value.method : "GET";
  const protocol = parseProtocol(value.protocol);
  const url = typeof value.url === "string" ? value.url : "";
  const bodyMode = parseBodyMode(value.bodyMode);
  const bodyText = typeof value.bodyText === "string" ? value.bodyText : "";
  const text = (key: string) =>
    typeof value[key] === "string" ? (value[key] as string) : "";

  return {
    protocol,
    method,
    url,
    params: ensureTrailingRow(parseRows(value.params)),
    headers: ensureTrailingRow(parseRows(value.headers)),
    bodyMode,
    bodyText,
    bodyLanguage: normalizeRawLanguage(
      typeof value.bodyLanguage === "string" ? value.bodyLanguage : undefined,
      bodyText,
    ),
    bodyEntries: parseBodyRows(value.bodyEntries),
    binaryPath: text("binaryPath"),
    graphqlQuery: text("graphqlQuery"),
    graphqlVariables: text("graphqlVariables"),
    graphqlOperationName: text("graphqlOperationName"),
    grpc: protocol === "grpc" || isRecord(value.grpc) ? normalizeGrpcDraft(value.grpc) : undefined,
    auth: parseAuth(value.auth),
    settings: parseSettings(value.settings),
    scripts: parseScripts(value.scripts),
  };
}

function parseScripts(value: unknown): Draft["scripts"] {
  if (!isRecord(value)) {
    return { preRequest: "", tests: "" };
  }
  return {
    preRequest:
      typeof value.preRequest === "string" ? value.preRequest : "",
    tests: typeof value.tests === "string" ? value.tests : "",
  };
}

function parseSettings(value: unknown): Draft["settings"] {
  if (!isRecord(value)) {
    return normalizeRequestSettings();
  }
  const bool = (key: string) =>
    typeof value[key] === "boolean" ? (value[key] as boolean) : undefined;
  const number = (key: string) =>
    typeof value[key] === "number" ? (value[key] as number) : undefined;
  return normalizeRequestSettings({
    followRedirects: bool("followRedirects"),
    maxRedirects: number("maxRedirects"),
    timeoutMs: number("timeoutMs"),
    connectTimeoutMs: number("connectTimeoutMs"),
    subprotocols: Array.isArray(value.subprotocols)
      ? value.subprotocols.filter((item): item is string => typeof item === "string")
      : undefined,
    verifyTls: bool("verifyTls"),
    http2: bool("http2"),
  });
}

function parseProtocol(value: unknown): RequestProtocol {
  return value === "websocket" || value === "grpc" ? value : "http";
}

function parseBodyMode(value: unknown): Draft["bodyMode"] {
  return value === "raw" ||
    value === "urlencoded" ||
    value === "formData" ||
    value === "binary" ||
    value === "graphql"
    ? value
    : "none";
}

function parseBodyRows(value: unknown): BodyEntryRow[] {
  if (!Array.isArray(value)) {
    return [createBodyRow()];
  }

  const rows = value
    .map((row) => {
      if (!isRecord(row)) {
        return null;
      }
      return createBodyRow({
        key: typeof row.key === "string" ? row.key : "",
        value: typeof row.value === "string" ? row.value : "",
        enabled: row.enabled !== false,
        type: row.type === "file" ? "file" : "text",
      });
    })
    .filter((row): row is BodyEntryRow => row !== null);

  return ensureBodyTrailingRow(rows.length > 0 ? rows : [createBodyRow()]);
}

function parseAuth(value: unknown): Draft["auth"] {
  if (!isRecord(value)) {
    return defaultAuth();
  }
  const text = (key: string) =>
    typeof value[key] === "string" ? (value[key] as string) : undefined;
  return authFromSaved({
    type: text("type"),
    username: text("username"),
    password: text("password"),
    passwordRef: text("passwordRef"),
    token: text("token"),
    tokenRef: text("tokenRef"),
    key: text("key"),
    value: text("value"),
    valueRef: text("valueRef"),
    in: text("in"),
    oauth2: parseOAuth2(value.oauth2) ?? undefined,
  });
}

function parseOAuth2(value: unknown): Draft["auth"]["oauth2"] {
  if (!isRecord(value)) {
    return null;
  }
  const text = (key: string) =>
    typeof value[key] === "string" ? (value[key] as string) : "";
  const port = typeof value.callbackPort === "number" ? value.callbackPort : undefined;
  return {
    profileId: text("profileId"),
    authorizationUrl: text("authorizationUrl"),
    tokenUrl: text("tokenUrl"),
    clientId: text("clientId"),
    scopes: Array.isArray(value.scopes)
      ? value.scopes.filter((scope): scope is string => typeof scope === "string")
      : [],
    audience: text("audience"),
    callbackPort: port,
    tokenRef: text("tokenRef") || undefined,
  };
}

function parseRows(value: unknown): KeyValueRow[] {
  if (!Array.isArray(value)) {
    return [createRow()];
  }

  const rows = value
    .map((row) => {
      if (!isRecord(row)) {
        return null;
      }
      return createRow({
        key: typeof row.key === "string" ? row.key : "",
        value: typeof row.value === "string" ? row.value : "",
        enabled: row.enabled !== false,
      });
    })
    .filter((row): row is KeyValueRow => row !== null);

  return rows.length > 0 ? rows : [createRow()];
}

function isEditorTab(value: unknown): value is RequestTab {
  return (
    value === "params" ||
    value === "headers" ||
    value === "body" ||
    value === "auth" ||
    value === "scripts" ||
    value === "settings" ||
    value === "protos" ||
    value === "message" ||
    value === "metadata"
  );
}

/** Tabs the workspace can actually render for a protocol; anything else falls back. */
function resolveEditorTab(value: unknown, protocol: RequestProtocol): RequestTab {
  if (!isEditorTab(value)) {
    return protocol === "grpc" ? "message" : "params";
  }
  if (protocol === "grpc" && !GRPC_EDITOR_TABS.includes(value)) {
    return "message";
  }
  if (protocol === "websocket" && (value === "body" || value === "scripts")) {
    return "params";
  }
  return value;
}

const GRPC_EDITOR_TABS: RequestTab[] = ["protos", "message", "metadata", "settings"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
