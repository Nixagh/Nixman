import type { AuthDraft } from "./auth";
import type { BodyEntryRow, RawLanguage } from "./body";
import type {
  RequestProtocol,
  RequestSettings_Serialize,
  Scripts_Serialize,
} from "./ipc/bindings";
import type { KeyValueRow } from "./rows";

export type RequestTab =
  | "params"
  | "headers"
  | "body"
  | "auth"
  | "scripts"
  | "settings"
  | "protos"
  | "message"
  | "metadata";
export type BodyMode =
  | "none"
  | "raw"
  | "urlencoded"
  | "formData"
  | "binary"
  | "graphql";

/** gRPC request fields; the method kind belongs to the compiled protos, not the request. */
export type GrpcDraft = {
  service: string;
  method: string;
  message: string;
  metadata: KeyValueRow[];
  deadlineMs: number;
};

export type Draft = {
  protocol: RequestProtocol;
  method: string;
  url: string;
  params: KeyValueRow[];
  headers: KeyValueRow[];
  bodyMode: BodyMode;
  bodyText: string;
  bodyLanguage: RawLanguage;
  bodyEntries: BodyEntryRow[];
  binaryPath: string;
  graphqlQuery: string;
  graphqlVariables: string;
  graphqlOperationName: string;
  grpc?: GrpcDraft;
  auth: AuthDraft;
  settings: RequestSettings_Serialize;
  scripts: Scripts_Serialize;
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
  runner: {
    /** Request ids kept per `collectionId:folderId` target; an absent key runs everything. */
    selections: Record<string, string[]>;
  };
};
