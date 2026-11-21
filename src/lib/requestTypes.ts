import type { KeyValueRow } from "./rows";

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

export type PersistedTab = {
  id: string;
  collectionId: string | null;
  requestId: string | null;
  name: string;
  dirty: boolean;
  activeEditorTab: RequestTab;
  draft: Draft;
};

export type PersistedUiState = {
  schemaVersion: 1;
  activeTabId: string | null;
  tabs: PersistedTab[];
  sidebar: {
    expandedIds: string[];
  };
};
