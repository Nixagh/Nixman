import type {
  Draft,
  PersistedTab,
  PersistedUiState,
  RequestTab,
} from "./requestTypes";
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
        method: tab.draft.method,
        url: tab.draft.url,
        params: tab.draft.params,
        headers: tab.draft.headers,
        bodyMode: tab.draft.bodyMode,
        bodyText: tab.draft.bodyText,
      },
    })),
    sidebar: { expandedIds },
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

    return {
      schemaVersion: 1,
      activeTabId,
      tabs,
      sidebar: { expandedIds },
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
    activeEditorTab: isEditorTab(value.activeEditorTab)
      ? value.activeEditorTab
      : "params",
    draft,
  };
}

function parseDraft(value: unknown): Draft | null {
  if (!isRecord(value)) {
    return null;
  }

  const method = typeof value.method === "string" ? value.method : "GET";
  const url = typeof value.url === "string" ? value.url : "";
  const bodyMode = value.bodyMode === "raw" ? "raw" : "none";
  const bodyText = typeof value.bodyText === "string" ? value.bodyText : "";

  return {
    method,
    url,
    params: ensureTrailingRow(parseRows(value.params)),
    headers: ensureTrailingRow(parseRows(value.headers)),
    bodyMode,
    bodyText,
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
  return value === "params" || value === "headers" || value === "body";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
