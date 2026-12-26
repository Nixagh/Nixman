import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  FileUp,
  Play,
  Plug,
  Redo2,
  Save,
  Search,
  Send,
  Undo2,
  Unplug,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  findCollection,
  findItem,
  folderChainForRequest,
  updateCollectionVariables,
  updateFolderVariables,
} from "@/lib/collection";
import {
  resolveEffectiveAuth,
  type AuthSource,
} from "@/lib/auth";
import {
  BODY_MODES,
  RAW_LANGUAGES,
  formatJson,
  graphqlVariablesError,
  type BodyEntryRow,
  type RawLanguage,
} from "@/lib/body";
import { looksLikeCurl, parseCurl } from "@/lib/curl";
import {
  detectCompositeKind,
  type CompositeKind,
} from "@/lib/compositeValue";
import { generateCurl } from "@/lib/curlGenerate";
import {
  buildGrpcCallSpec,
  defaultGrpcDraft,
  findCatalogMethod,
  grpcInvokeBlocker,
} from "@/lib/grpc";
import { methodColor, HTTP_METHODS } from "@/lib/method";
import { saveResponseBody } from "@/lib/ipc/http";
import { responseFileName } from "@/lib/responseFileName";
import type { KeyValueRow } from "@/lib/rows";
import { resolveSavePath } from "@/lib/savePaths";
import {
  closeAllTabsWithConfirm,
  closeOtherTabsWithConfirm,
  closeTabWithConfirm,
  forceCloseTab,
} from "@/lib/tabActions";
import { collectUsedVariableKeys } from "@/lib/requestVariables";
import {
  extractTokens,
  isDynamicVariable,
  mergeVariables,
  toHeaderEntries,
  type ScopeVariable,
} from "@/lib/variables";
import { useAuthEditorStore } from "@/stores/authEditor";
import { useGrpcStore } from "@/stores/grpc";
import { useLibraryStore } from "@/stores/library";
import {
  useActiveTab,
  useRequestStore,
  type BodyMode,
  type RequestTab,
} from "@/stores/request";
import { useToastStore } from "@/stores/toast";
import { useWebSocketStore } from "@/stores/websocket";
import { buildWsConnectSpec } from "@/lib/websocket";
import type { HeaderEntry_Deserialize, Item_Serialize } from "@/lib/ipc/bindings";

import { ResponsePane } from "../response/ResponsePane";
import { ScriptPairEditor } from "../scripts/ScriptPairEditor";
import { SelectMenu } from "../ui/SelectMenu";
import { CompositeFieldsModal } from "../variables/CompositeFieldsModal";
import { VariableDialog, type VariableScopeOption } from "../variables/VariableDialog";
import { AuthEditor } from "./AuthEditor";
import { BodyEntriesEditor } from "./BodyEntriesEditor";
import { GrpcMessagePanel } from "./GrpcMessagePanel";
import { GrpcMethodBar } from "./GrpcMethodBar";
import { GrpcPane } from "./GrpcPane";
import { GrpcProtosPanel } from "./GrpcProtosPanel";
import { RequestInspector } from "./RequestInspector";
import { ResponseSplitter } from "./ResponseSplitter";
import { KeyValueEditor } from "./KeyValueEditor";
import { RequestSettingsEditor } from "./RequestSettingsEditor";
import { RequestTabStrip } from "./RequestTabStrip";
import { SaveRequestDialog } from "./SaveRequestDialog";
import { WebSocketPane } from "./WebSocketPane";
import {
  TemplateEditor,
  type TemplateEditorHandle,
} from "./TemplateEditor";

const TABS: Array<{ id: RequestTab; label: string }> = [
  { id: "params", label: "Params" },
  { id: "headers", label: "Headers" },
  { id: "body", label: "Body" },
  { id: "auth", label: "Auth" },
  { id: "scripts", label: "Scripts" },
  { id: "settings", label: "Settings" },
];

const GRPC_TABS: Array<{ id: RequestTab; label: string }> = [
  { id: "protos", label: "Protos" },
  { id: "message", label: "Message" },
  { id: "metadata", label: "Metadata" },
  { id: "settings", label: "Settings" },
];

export function RequestWorkspace() {
  const tabs = useRequestStore((state) => state.tabs);
  const activeTabId = useRequestStore((state) => state.activeTabId);
  const tab = useActiveTab();
  const newTab = useRequestStore((state) => state.newTab);
  const activateTab = useRequestStore((state) => state.activateTab);
  const setActiveEditorTab = useRequestStore((state) => state.setActiveEditorTab);
  const setMethod = useRequestStore((state) => state.setMethod);
  const applyCurlImport = useRequestStore((state) => state.applyCurlImport);
  const setUrl = useRequestStore((state) => state.setUrl);
  const setParams = useRequestStore((state) => state.setParams);
  const setHeaders = useRequestStore((state) => state.setHeaders);
  const setBodyMode = useRequestStore((state) => state.setBodyMode);
  const setBodyText = useRequestStore((state) => state.setBodyText);
  const setBodyLanguage = useRequestStore((state) => state.setBodyLanguage);
  const setBodyEntries = useRequestStore((state) => state.setBodyEntries);
  const setBinaryPath = useRequestStore((state) => state.setBinaryPath);
  const setGraphqlQuery = useRequestStore((state) => state.setGraphqlQuery);
  const setGraphqlVariables = useRequestStore(
    (state) => state.setGraphqlVariables,
  );
  const setGraphqlOperationName = useRequestStore(
    (state) => state.setGraphqlOperationName,
  );
  const setGrpcService = useRequestStore((state) => state.setGrpcService);
  const setGrpcMethod = useRequestStore((state) => state.setGrpcMethod);
  const setGrpcMessage = useRequestStore((state) => state.setGrpcMessage);
  const setGrpcMetadata = useRequestStore((state) => state.setGrpcMetadata);
  const setGrpcDeadlineMs = useRequestStore((state) => state.setGrpcDeadlineMs);
  const setAuth = useRequestStore((state) => state.setAuth);
  const setRequestSettings = useRequestStore(
    (state) => state.setRequestSettings,
  );
  const setPreRequestScript = useRequestStore(
    (state) => state.setPreRequestScript,
  );
  const setTestsScript = useRequestStore((state) => state.setTestsScript);
  const send = useRequestStore((state) => state.send);
  const cancel = useRequestStore((state) => state.cancel);
  const saveActive = useRequestStore((state) => state.saveActive);
  const undo = useRequestStore((state) => state.undo);
  const redo = useRequestStore((state) => state.redo);
  const wsSession = useWebSocketStore((state) =>
    tab ? state.sessions[tab.id] : undefined,
  );
  const wsConnect = useWebSocketStore((state) => state.connect);
  const wsReconnect = useWebSocketStore((state) => state.reconnect);
  const wsDisconnect = useWebSocketStore((state) => state.disconnect);
  const grpcScope = useGrpcStore((state) =>
    tab && tab.draft.protocol === "grpc" && tab.collectionId
      ? state.scopes[tab.collectionId]
      : undefined,
  );
  const grpcCall = useGrpcStore((state) => (tab ? state.calls[tab.id] : undefined));

  const collections = useLibraryStore((state) => state.collections);
  const environments = useLibraryStore((state) => state.environments);
  const activeEnvironmentId = useLibraryStore(
    (state) => state.activeEnvironmentId,
  );
  const globals = useLibraryStore((state) => state.globals);
  const appSettings = useLibraryStore((state) => state.settings);

  const [saveOpen, setSaveOpen] = useState(false);
  const [tabMenu, setTabMenu] = useState<{
    x: number;
    y: number;
    tabId: string;
  } | null>(null);
  const tabMenuRef = useRef<HTMLDivElement>(null);
  const [variableDialog, setVariableDialog] = useState<{
    token: string;
    existing: ScopeVariable | null;
    initialValue?: string;
    lockKey?: boolean;
  } | null>(null);
  const [fieldsEdit, setFieldsEdit] = useState<{
    title: string;
    kind: CompositeKind;
    value: string;
    target:
      | { type: "variable"; variable: ScopeVariable }
      | { type: "params"; rowId: string }
      | { type: "headers"; rowId: string };
  } | null>(null);

  const handleSave = useCallback(async () => {
    const current = useRequestStore
      .getState()
      .tabs.find((value) => value.id === useRequestStore.getState().activeTabId);
    if (!current) {
      return;
    }
    if (current.collectionId && current.requestId) {
      await saveActive();
    } else {
      setSaveOpen(true);
    }
  }, [saveActive]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) {
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        const requestState = useRequestStore.getState();
        const current = requestState.tabs.find(
          (value) => value.id === requestState.activeTabId,
        );
        if (current?.draft.protocol === "grpc") {
          void invokeActiveGrpc();
        } else {
          void send();
        }
      } else if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        void handleSave();
      } else if (event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) {
          redo();
        } else {
          undo();
        }
      } else if (event.key.toLowerCase() === "y") {
        event.preventDefault();
        redo();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [send, handleSave, undo, redo]);

  useEffect(() => {
    if (!tabMenu) {
      return;
    }
    const closeOnPointerDown = (event: MouseEvent) => {
      if (!tabMenuRef.current?.contains(event.target as Node)) {
        setTabMenu(null);
      }
    };
    const closeOnKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setTabMenu(null);
      }
    };
    const closeOnScroll = () => setTabMenu(null);
    window.addEventListener("mousedown", closeOnPointerDown);
    window.addEventListener("keydown", closeOnKeyDown);
    window.addEventListener("blur", closeOnScroll);
    window.addEventListener("scroll", closeOnScroll, true);
    return () => {
      window.removeEventListener("mousedown", closeOnPointerDown);
      window.removeEventListener("keydown", closeOnKeyDown);
      window.removeEventListener("blur", closeOnScroll);
      window.removeEventListener("scroll", closeOnScroll, true);
    };
  }, [tabMenu]);

  // The compile scope is the collection, not the tab, so switching between gRPC tabs of the same
  // collection reuses the descriptors that are already loaded.
  const grpcCollectionId = tab?.draft.protocol === "grpc" ? tab.collectionId : null;

  useEffect(() => {
    if (!grpcCollectionId) {
      return;
    }
    const protoCollection = findCollection(collections, grpcCollectionId);
    const files = protoCollection?.protoFiles ?? [];
    if (!protoCollection || files.length === 0) {
      return;
    }
    void useGrpcStore.getState().ensureProtos(protoCollection.id, files);
  }, [grpcCollectionId, collections]);

  if (!tab) {
    return null;
  }

  const isWebSocket = tab.draft.protocol === "websocket";
  const isGrpc = tab.draft.protocol === "grpc";
  const grpcDraft = tab.draft.grpc ?? defaultGrpcDraft();
  const editorTabs = isGrpc
    ? GRPC_TABS
    : isWebSocket
      ? TABS.filter((editorTab) => !["body", "scripts"].includes(editorTab.id))
      : TABS;
  const currentEditorTab = editorTabs.some((editorTab) => editorTab.id === tab.activeEditorTab)
    ? tab.activeEditorTab
    : isGrpc
      ? "message"
      : "headers";
  const collection = findCollection(collections, tab.collectionId);
  const environment =
    environments.find((value) => value.id === activeEnvironmentId) ?? null;
  const folderChain = collection
    ? folderChainForRequest(collection, tab.requestId)
    : [];
  const variables = mergeVariables({
    globals,
    collection: collection?.variables ?? [],
    folders: folderChain.map((folder) => ({
      id: folder.id,
      name: folder.name,
      variables: folder.variables,
    })),
    environment: environment?.values ?? [],
    environmentColor: environment?.color ?? null,
  });

  const folderScopeOptions: VariableScopeOption[] = [];
  const collectFolderScopes = (
    items: Item_Serialize[],
    parentFolderId?: string,
  ) => {
    for (const item of items) {
      if (item.type !== "folder") {
        continue;
      }
      folderScopeOptions.push({
        id: `folder:${item.id}`,
        kind: "folder",
        label: `Folder · ${item.name}`,
        collectionId: collection?.id,
        folderId: item.id,
        parentFolderId,
        variables: item.variables,
      });
      collectFolderScopes(item.items, item.id);
    }
  };
  if (collection) {
    collectFolderScopes(collection.items);
  }

  const scopeOptions: VariableScopeOption[] = [
    { id: "globals", kind: "globals", label: "Globals", variables: globals },
    ...(collection
      ? [
          {
            id: `collection:${collection.id}`,
            kind: "collection" as const,
            label: `Collection · ${collection.name}`,
            collectionId: collection.id,
            variables: collection.variables,
          },
        ]
      : []),
    ...folderScopeOptions,
    ...(environment
      ? [
          {
            id: `environment:${environment.id}`,
            kind: "environment" as const,
            label: `Environment · ${environment.name}`,
            environmentId: environment.id,
            color: environment.color,
            variables: environment.values,
          },
        ]
      : []),
  ];

  const effectiveAuth = resolveEffectiveAuth({
    requestAuth: tab.draft.auth,
    folders: folderChain,
    collection,
  }).auth;
  const curlPreview =
    isWebSocket || isGrpc
      ? ""
      : generateCurl({
          ...tab.draft,
          auth: effectiveAuth,
          variables,
        });
  const wsSpec = isWebSocket
    ? buildWsConnectSpec(tab.draft, effectiveAuth)
    : null;
  const wsVariables = toHeaderEntries(variables);
  const grpcCatalog = grpcScope?.catalog ?? null;
  const grpcBlocker = isGrpc ? grpcInvokeBlocker(tab.draft, grpcCatalog) : null;
  const grpcMethod = isGrpc
    ? findCatalogMethod(grpcCatalog, grpcDraft.service, grpcDraft.method)
    : null;
  const enabledMetadata = isGrpc
    ? grpcDraft.metadata.filter((row) => row.enabled && row.key.trim() !== "").length
    : 0;
  const usedVariableKeys = new Set(
    collectUsedVariableKeys(tab.draft, [
      collection?.scripts.preRequest ?? "",
      collection?.scripts.tests ?? "",
      ...folderChain.flatMap((folder) => [
        folder.scripts.preRequest,
        folder.scripts.tests,
      ]),
      effectiveAuth.username,
      effectiveAuth.password,
      effectiveAuth.token,
      effectiveAuth.key,
      effectiveAuth.value,
    ]),
  );
  const inspectorVariables = variables.filter((variable) =>
    usedVariableKeys.has(variable.key),
  );

  const saveInspectorVariable = async (
    variable: ScopeVariable,
    value: string,
  ): Promise<boolean> => {
    const library = useLibraryStore.getState();
    const updateValues = (values: typeof globals) =>
      values.map((item) =>
        item.key === variable.key ? { ...item, value } : item,
      );

    if (variable.scope === "globals") {
      return library.saveGlobals(updateValues(library.globals));
    }
    if (variable.scope === "environment") {
      const active = library.environments.find(
        (item) => item.id === library.activeEnvironmentId,
      );
      if (!active) {
        return false;
      }
      return library.saveEnvironment({
        ...active,
        values: updateValues(active.values),
      });
    }
    if (!collection) {
      return false;
    }
    if (variable.scope === "collection") {
      return library.updateCollection(collection.id, (current) =>
        updateCollectionVariables(
          current,
          current.variables.map((item) =>
            item.key === variable.key ? { ...item, value } : item,
          ),
        ),
      );
    }
    if (variable.scope === "folder" && variable.scopeId) {
      const folderId = variable.scopeId;
      return library.updateCollection(collection.id, (current) => {
        const folder = findItem(current, folderId);
        if (!folder || folder.type !== "folder") {
          return current;
        }
        return updateFolderVariables(
          current,
          folderId,
          folder.variables.map((item) =>
            item.key === variable.key ? { ...item, value } : item,
          ),
        );
      });
    }
    return false;
  };

  const openVariable = (token: string) => {
    const existing = variables.find((variable) => variable.key === token) ?? null;
    if (!existing && isDynamicVariable(token)) {
      useToastStore
        .getState()
        .push(`{{${token}}} is generated when the request is sent.`, "info");
      return;
    }
    setVariableDialog({ token, existing });
  };

  // Values lifted out of a response start as a draft the user can rename.
  const setResponseVariable = (name: string, value: string) => {
    setVariableDialog({
      token: name,
      existing: null,
      initialValue: value,
      lockKey: false,
    });
  };

  const openValueFields =
    (editor: "params" | "headers") =>
    (row: KeyValueRow) => {
      const fallback: CompositeKind =
        detectCompositeKind(row.key, row.value) ?? "cookie";
      const tokens = extractTokens([row.value]);
      const only = tokens.length === 1 ? tokens[0] : undefined;
      const isSingleToken = only !== undefined && row.value.trim() === `{{${only}}}`;
      const variable = isSingleToken
        ? variables.find((item) => item.key === only)
        : undefined;

      if (variable && variable.secretRef) {
        // The stored value is only a keychain reference until it is revealed.
        setVariableDialog({ token: variable.key, existing: variable });
        return;
      }
      if (variable && variable.value.trim() !== "") {
        setFieldsEdit({
          title: `Edit fields · {{${variable.key}}}`,
          kind: detectCompositeKind(variable.key, variable.value) ?? fallback,
          value: variable.value,
          target: { type: "variable", variable },
        });
        return;
      }
      setFieldsEdit({
        title: `Edit fields · ${row.key || (editor === "params" ? "param" : "header")}`,
        kind: fallback,
        value: row.value,
        target: { type: editor, rowId: row.id },
      });
    };

  const applyValueFields = async (next: string) => {
    const edit = fieldsEdit;
    setFieldsEdit(null);
    if (!edit) {
      return;
    }
    const target = edit.target;
    if (target.type === "variable") {
      const variable = target.variable;
      const saved = await saveInspectorVariable(variable, next);
      useToastStore
        .getState()
        .push(
          saved ? `{{${variable.key}}} updated` : "Could not save the variable",
          saved ? "success" : "error",
        );
      return;
    }
    const rows = target.type === "params" ? tab.draft.params : tab.draft.headers;
    const setter = target.type === "params" ? setParams : setHeaders;
    setter(
      rows.map((row) =>
        row.id === target.rowId ? { ...row, value: next } : row,
      ),
    );
  };

  const importCurl = (text: string): boolean => {
    if (isWebSocket || !looksLikeCurl(text)) {
      return false;
    }
    const result = parseCurl(text);
    if (!result.ok) {
      useToastStore.getState().push(result.error, "error");
      return true;
    }
    applyCurlImport(result.request);
    useToastStore
      .getState()
      .push(`cURL imported · ${result.request.method} ${result.request.url}`, "success");
    if (result.request.warnings.length > 0) {
      useToastStore
        .getState()
        .push(result.request.warnings.join(" · "), "info");
    }
    return true;
  };

  const openAuthSource = (source: AuthSource) => {
    if (!collection) {
      return;
    }
    useAuthEditorStore
      .getState()
      .open(collection.id, source.folderId ?? null, `Auth · ${source.label}`);
  };

  const sendAndDownload = async () => {
    const envelope = await send();
    if (!envelope) {
      return;
    }
    const path = await resolveSavePath(
      appSettings,
      "Save response body",
      responseFileName(envelope.finalUrl, envelope.body.mime),
    );
    if (!path) {
      return;
    }
    try {
      await saveResponseBody(envelope.requestId, path);
      useToastStore.getState().push("Response saved", "success");
    } catch (error) {
      useToastStore
        .getState()
        .push(error instanceof Error ? error.message : String(error), "error");
    }
  };

  const enabledParams = tab.draft.params.filter(
    (row) => row.enabled && row.key.trim() !== "",
  ).length;
  const enabledHeaders = tab.draft.headers.filter(
    (row) => row.enabled && row.key.trim() !== "",
  ).length;
  const tabMenuButtonClass =
    "flex w-full items-center px-3 py-1.5 text-left text-[12px] text-[var(--text)] hover:bg-[var(--surface-2)] disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        className="flex h-[var(--toolbar-height)] shrink-0 items-end gap-1 border-b border-[var(--border)] bg-[var(--bg)] px-2"
        onContextMenu={(event) => {
          event.preventDefault();
          const tabElement = (event.target as HTMLElement).closest<HTMLElement>(
            "[data-request-tab-id]",
          );
          const tabId = tabElement?.dataset.requestTabId;
          if (!tabId) {
            setTabMenu(null);
            return;
          }
          setTabMenu({
            x: Math.max(4, Math.min(event.clientX, window.innerWidth - 200)),
            y: Math.max(4, Math.min(event.clientY, window.innerHeight - 170)),
            tabId,
          });
        }}
      >
        <RequestTabStrip
          tabs={tabs}
          activeTabId={activeTabId}
          onActivate={activateTab}
          onNew={newTab}
          onClose={(tabId) => void closeTabWithConfirm(tabId)}
        />
      </div>

      <div className="flex h-[var(--toolbar-height)] shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3">
        {isGrpc ? (
          <span className="flex h-[26px] w-[88px] items-center justify-center rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/10 font-mono text-[11px] font-bold text-[var(--accent)]">
            gRPC
          </span>
        ) : isWebSocket ? (
          <span className="flex h-[26px] w-[88px] items-center justify-center rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/10 font-mono text-[11px] font-bold text-[var(--accent)]">
            WS
          </span>
        ) : (
          <SelectMenu
            value={tab.draft.method}
            onValueChange={setMethod}
            options={[
              {
                options: HTTP_METHODS.map((method) => ({
                  value: method,
                  label: method,
                  color: methodColor(method),
                })),
              },
            ]}
            ariaLabel="HTTP method"
            triggerClassName="h-[26px] w-[88px] pr-1 font-mono text-[11px] font-bold"
            contentClassName="w-[120px]"
          />
        )}

        <TemplateEditor
          value={tab.draft.url}
          onChange={setUrl}
          variables={variables}
          onVariableClick={openVariable}
          onPaste={isWebSocket || isGrpc ? undefined : importCurl}
          placeholder={
            isGrpc
              ? "http://127.0.0.1:50051  —  host and port of the gRPC server"
              : isWebSocket
                ? "wss://api.example.com/ws"
                : "https://api.example.com/users  —  or paste a cURL command"
          }
          ariaLabel="Request URL"
          className="no-scrollbar h-[26px] min-w-0 flex-1 overflow-hidden rounded-md border border-[var(--border)] bg-[var(--surface-2)] focus-within:border-[var(--accent)]"
        />

        <div className="ml-auto flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={undo}
          disabled={tab.history.length === 0}
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          className="flex h-[26px] w-[26px] items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-35"
        >
          <Undo2 size={13} />
        </button>
        <button
          type="button"
          onClick={redo}
          disabled={tab.future.length === 0}
          aria-label="Redo"
          title="Redo (Ctrl+Shift+Z)"
          className="flex h-[26px] w-[26px] items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-35"
        >
          <Redo2 size={13} />
        </button>

        <button
          type="button"
          onClick={() => void handleSave()}
          title="Save request (Ctrl+S)"
          aria-label="Save request"
          className={`flex h-[26px] w-[32px] items-center justify-center rounded-md border ${
            tab.dirty
              ? "border-[var(--warning)]/50 text-[var(--warning)]"
              : "border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]"
          }`}
        >
          <Save size={13} />
        </button>

        {isGrpc ? (
          grpcCall && (grpcCall.phase === "invoking" || grpcCall.phase === "streaming") ? (
            <button
              type="button"
              onClick={() => void useGrpcStore.getState().cancel(tab.id)}
              className="h-[26px] min-w-[80px] rounded-md border border-[var(--danger)]/50 px-3 text-[11px] font-medium text-[var(--danger)] hover:bg-[var(--danger)]/10"
            >
              Cancel
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void invokeActiveGrpc()}
              disabled={grpcBlocker !== null}
              title={grpcBlocker ?? "Invoke (Ctrl+Enter)"}
              aria-label="Invoke gRPC request"
              className="flex h-[26px] min-w-[80px] items-center justify-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-[11px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:cursor-default disabled:opacity-40"
            >
              <Play size={12} />
              Invoke
            </button>
          )
        ) : isWebSocket && wsSpec ? (
          wsSession && ["connecting", "open", "closing"].includes(wsSession.phase) ? (
            <button
              type="button"
              onClick={() => void wsDisconnect(tab.id, 1000, "")}
              disabled={wsSession.phase === "connecting" || wsSession.phase === "closing"}
              className="h-[26px] min-w-[104px] rounded-md border border-[var(--danger)]/50 px-3 text-[11px] font-medium text-[var(--danger)] hover:bg-[var(--danger)]/10 disabled:opacity-60"
            >
              {wsSession.phase === "open" ? "Disconnect" : wsSession.phase === "closing" ? "Closing…" : "Connecting…"}
            </button>
          ) : (
            <button
              type="button"
              onClick={() =>
                void (wsSession?.phase === "closed" || wsSession?.phase === "error"
                  ? wsReconnect(tab.id, wsSpec, wsVariables)
                  : wsConnect(tab.id, wsSpec, wsVariables))
              }
              className="flex h-[26px] min-w-[104px] items-center justify-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-[11px] font-semibold text-white hover:bg-[var(--accent-hover)]"
            >
              {wsSession?.phase === "closed" || wsSession?.phase === "error" ? <Unplug size={12} /> : <Plug size={12} />}
              {wsSession?.phase === "closed" || wsSession?.phase === "error" ? "Reconnect" : "Connect"}
            </button>
          )
        ) : tab.response.phase === "loading" ? (
          <button
            type="button"
            onClick={cancel}
            disabled={tab.response.cancelling}
            className="h-[26px] min-w-[80px] rounded-md border border-[var(--danger)]/50 px-3 text-[11px] font-medium text-[var(--danger)] hover:bg-[var(--danger)]/10 disabled:opacity-60"
          >
            {tab.response.cancelling ? "Cancelling…" : "Cancel"}
          </button>
        ) : (
          <div className="flex h-[26px]">
            <button
              type="button"
              onClick={() => void send()}
              title="Send request (Ctrl+Enter)"
              className="flex h-[26px] min-w-[72px] items-center justify-center gap-1.5 rounded-l-md bg-[var(--accent)] px-3 text-[11px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
            >
              <Send size={12} />
              Send
            </button>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  aria-label="Send options"
                  title="Send options"
                  className="flex h-[26px] w-[24px] items-center justify-center rounded-r-md border-l border-white/20 bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]"
                >
                  <ChevronDown size={11} />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="end"
                  sideOffset={6}
                  className="animate-pop-in z-50 min-w-[190px] rounded-md border border-[var(--border-strong)] bg-[var(--surface-2)] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.35)]"
                >
                  <DropdownMenu.Item
                    onSelect={() => void sendAndDownload()}
                    className="flex cursor-default items-center gap-2 rounded px-2 py-1.5 text-[11px] text-[var(--text-muted)] outline-none data-[highlighted]:bg-[var(--surface)] data-[highlighted]:text-[var(--text)]"
                  >
                    <Download size={12} />
                    Send and Download…
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        )}
        </div>
      </div>

      <div className="flex min-h-0 min-w-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--surface)]">
          {isGrpc ? (
            <GrpcMethodBar
              catalog={grpcCatalog}
              grpc={grpcDraft}
              loading={Boolean(grpcScope?.loading)}
              compileError={
                grpcScope?.error ? `${grpcScope.error.code}: ${grpcScope.error.message}` : null
              }
              onService={setGrpcService}
              onMethod={setGrpcMethod}
              onDeadline={setGrpcDeadlineMs}
            />
          ) : null}
          <div className="flex h-[var(--toolbar-height)] shrink-0 items-stretch gap-0.5 border-b border-[var(--border)] px-2">
            {editorTabs.map((editorTab) => {
              const active = editorTab.id === currentEditorTab;
              const count =
                editorTab.id === "params"
                  ? enabledParams
                  : editorTab.id === "headers"
                    ? enabledHeaders
                    : editorTab.id === "metadata"
                      ? enabledMetadata
                      : editorTab.id === "protos"
                        ? (collection?.protoFiles?.length ?? 0)
                        : 0;
              return (
                <button
                  key={editorTab.id}
                  type="button"
                  onClick={() => setActiveEditorTab(editorTab.id)}
                  className={`relative flex items-center gap-1.5 px-3 text-[11px] transition-colors ${
                    active
                      ? "text-[var(--text)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text)]"
                  }`}
                >
                  {editorTab.label}
                  {count > 0 ? (
                    <span className="rounded-full bg-[var(--surface-2)] px-1.5 py-px text-[9px] text-[var(--text-muted)]">
                      {count}
                    </span>
                  ) : null}
                  {editorTab.id === "body" &&
                  tab.draft.bodyMode === "raw" &&
                  tab.draft.bodyText.trim() !== "" ? (
                    <span className="h-1 w-1 rounded-full bg-[var(--accent)]" />
                  ) : null}
                  {editorTab.id === "scripts" &&
                  (tab.draft.scripts.preRequest.trim() !== "" ||
                    tab.draft.scripts.tests.trim() !== "") ? (
                    <span className="h-1 w-1 rounded-full bg-[var(--accent)]" />
                  ) : null}
                  {active ? (
                    <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-[var(--accent)]" />
                  ) : null}
                </button>
              );
            })}

            <div className="flex-1" />
          </div>

          <div
            className={`min-h-0 flex-1 ${
              currentEditorTab === "body" ||
              currentEditorTab === "scripts" ||
              currentEditorTab === "protos" ||
              currentEditorTab === "message"
                ? "flex flex-col overflow-clip"
                : "overflow-auto p-3"
            }`}
          >
            {currentEditorTab === "protos" ? (
              <GrpcProtosPanel
                collectionId={collection?.id ?? null}
                files={collection?.protoFiles ?? []}
                catalog={grpcCatalog}
                compileError={
                  grpcScope?.error
                    ? `${grpcScope.error.code}: ${grpcScope.error.message}`
                    : null
                }
                variables={variables}
                onVariableClick={openVariable}
              />
            ) : null}

            {currentEditorTab === "message" ? (
              <GrpcMessagePanel
                message={grpcDraft.message}
                sample={grpcMethod?.supported ? grpcMethod.sampleRequestJson : null}
                variables={variables}
                onChange={setGrpcMessage}
                onVariableClick={openVariable}
              />
            ) : null}

            {currentEditorTab === "metadata" ? (
              <div className="flex flex-col gap-2">
                <p className="text-[10px] text-[var(--text-faint)]">
                  Metadata travels as HTTP/2 trailers-safe headers. Reserved names such as
                  <code className="font-mono"> grpc-timeout</code> are set by the transport.
                </p>
                <KeyValueEditor
                  rows={grpcDraft.metadata}
                  onChange={setGrpcMetadata}
                  variables={variables}
                  onVariableClick={openVariable}
                  rowLabel="Metadata"
                  keyPlaceholder="authorization"
                  valuePlaceholder="Bearer {{token}}"
                />
              </div>
            ) : null}

            {currentEditorTab === "params" ? (
              <div className="flex flex-col gap-2">
                <p className="text-[10px] text-[var(--text-faint)]">
                  Query params stay in sync with the URL.
                </p>
                <KeyValueEditor
                  rows={tab.draft.params}
                  onChange={setParams}
                  variables={variables}
                  onVariableClick={openVariable}
                  onValueFields={openValueFields("params")}
                  rowLabel="Param"
                  keyPlaceholder="param"
                  valuePlaceholder="value"
                />
              </div>
            ) : null}

            {currentEditorTab === "headers" ? (
              <div className="flex flex-col gap-2">
                <p className="text-[10px] text-[var(--text-faint)]">
                  Disabled rows are kept but not sent.
                </p>
                <KeyValueEditor
                  rows={tab.draft.headers}
                  onChange={setHeaders}
                  variables={variables}
                  onVariableClick={openVariable}
                  onValueFields={openValueFields("headers")}
                  rowLabel="Header"
                  keyPlaceholder="Header"
                  valuePlaceholder="Value"
                />
              </div>
            ) : null}

            {currentEditorTab === "body" ? (
              <BodyEditor
                mode={tab.draft.bodyMode}
                body={tab.draft.bodyText}
                language={tab.draft.bodyLanguage}
                entries={tab.draft.bodyEntries}
                binaryPath={tab.draft.binaryPath}
                graphqlQuery={tab.draft.graphqlQuery}
                graphqlVariables={tab.draft.graphqlVariables}
                graphqlOperationName={tab.draft.graphqlOperationName}
                variables={variables}
                onVariableClick={openVariable}
                onMode={setBodyMode}
                onBody={setBodyText}
                onLanguage={setBodyLanguage}
                onEntries={setBodyEntries}
                onBinaryPath={setBinaryPath}
                onGraphqlQuery={setGraphqlQuery}
                onGraphqlVariables={setGraphqlVariables}
                onGraphqlOperationName={setGraphqlOperationName}
              />
            ) : null}

            {currentEditorTab === "auth" ? (
              <div className="flex flex-col gap-2">
                <p className="text-[10px] text-[var(--text-faint)]">
                  Auth is resolved from this request, its folders, then the
                  collection.
                </p>
                <AuthEditor
                  auth={tab.draft.auth}
                  onChange={setAuth}
                  collection={collection}
                  folders={folderChain}
                  headers={tab.draft.headers}
                  onEditSource={openAuthSource}
                />
              </div>
            ) : null}

            {currentEditorTab === "scripts" ? (
              <div className="flex min-h-0 flex-1 flex-col gap-2">
                <p className="shrink-0 text-[10px] text-[var(--text-faint)]">
                  Collection and folder scripts run around this request. Maximum
                  1MB per script; timeout from Settings → Scripts.
                </p>
                <ScriptPairEditor
                  scripts={tab.draft.scripts}
                  onChange={(scripts) => {
                    if (scripts.preRequest !== tab.draft.scripts.preRequest) {
                      setPreRequestScript(scripts.preRequest);
                    }
                    if (scripts.tests !== tab.draft.scripts.tests) {
                      setTestsScript(scripts.tests);
                    }
                  }}
                  variables={variables}
                  onVariableClick={openVariable}
                  labelPrefix="Request"
                />
              </div>
            ) : null}

            {currentEditorTab === "settings" ? (
              <RequestSettingsEditor
                settings={tab.draft.settings}
                onChange={setRequestSettings}
                appSettings={appSettings}
                protocol={tab.draft.protocol}
              />
            ) : null}
          </div>
        </div>

        {tab.responseCollapsed ? null : <ResponseSplitter />}
        {isGrpc ? (
          <GrpcPane
            tabId={tab.id}
            blocker={grpcBlocker}
            collapsed={tab.responseCollapsed}
            onToggleCollapsed={useRequestStore.getState().toggleResponseCollapsed}
            onInvoke={() => void invokeActiveGrpc()}
            onCancel={() => void useGrpcStore.getState().cancel(tab.id)}
          />
        ) : isWebSocket && wsSpec ? (
          <WebSocketPane
            tabId={tab.id}
            spec={wsSpec}
            variables={wsVariables}
            collapsed={tab.responseCollapsed}
            onToggleCollapsed={useRequestStore.getState().toggleResponseCollapsed}
          />
        ) : (
          <ResponsePane onSetVariable={setResponseVariable} />
        )}
        </div>
        <RequestInspector
          variables={inspectorVariables}
          curl={curlPreview}
          showCurl={(!isWebSocket && !isGrpc) || import.meta.env.DEV}
          onSaveVariable={saveInspectorVariable}
          onEditVariable={openVariable}
        />
      </div>

      {tabMenu ? (
        <div
          ref={tabMenuRef}
          role="menu"
          aria-label="Tab actions"
          onContextMenu={(event) => event.preventDefault()}
          className="fixed z-[140] w-[190px] overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] py-1 shadow-2xl"
          style={{ left: tabMenu.x, top: tabMenu.y }}
        >
          <button
            type="button"
            role="menuitem"
            autoFocus
            className={tabMenuButtonClass}
            onClick={() => {
              const tabId = tabMenu.tabId;
              setTabMenu(null);
              void closeTabWithConfirm(tabId);
            }}
          >
            Close
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={tabs.length < 2}
            className={tabMenuButtonClass}
            onClick={() => {
              const tabId = tabMenu.tabId;
              setTabMenu(null);
              void closeOtherTabsWithConfirm(tabId);
            }}
          >
            Close other tabs
          </button>
          <button
            type="button"
            role="menuitem"
            className={tabMenuButtonClass}
            onClick={() => {
              setTabMenu(null);
              void closeAllTabsWithConfirm();
            }}
          >
            Close all tabs
          </button>
          <div className="my-1 h-px bg-[var(--border)]" />
          <button
            type="button"
            role="menuitem"
            className={tabMenuButtonClass}
            onClick={() => {
              const tabId = tabMenu.tabId;
              setTabMenu(null);
              forceCloseTab(tabId);
            }}
          >
            Force close
          </button>
        </div>
      ) : null}

      {saveOpen ? (
        <SaveRequestDialog
          initialName={tab.name}
          initialCollectionId={tab.collectionId}
          collections={collections}
          onClose={() => setSaveOpen(false)}
        />
      ) : null}

      {variableDialog ? (
        <VariableDialog
          token={variableDialog.token}
          existing={variableDialog.existing}
          options={scopeOptions}
          variables={variables}
          initialValue={variableDialog.initialValue}
          lockKey={variableDialog.lockKey ?? true}
          onClose={() => setVariableDialog(null)}
        />
      ) : null}

      {fieldsEdit ? (
        <CompositeFieldsModal
          title={fieldsEdit.title}
          source={fieldsEdit.value}
          kind={fieldsEdit.kind}
          variables={variables}
          onVariableClick={openVariable}
          onApply={(next) => void applyValueFields(next)}
          onClose={() => setFieldsEdit(null)}
        />
      ) : null}
    </div>
  );
}

type BodyEditorProps = {
  mode: BodyMode;
  body: string;
  language: RawLanguage;
  entries: BodyEntryRow[];
  binaryPath: string;
  graphqlQuery: string;
  graphqlVariables: string;
  graphqlOperationName: string;
  variables: ReturnType<typeof mergeVariables>;
  onMode: (mode: BodyMode) => void;
  onBody: (body: string) => void;
  onLanguage: (language: RawLanguage) => void;
  onEntries: (entries: BodyEntryRow[]) => void;
  onBinaryPath: (path: string) => void;
  onGraphqlQuery: (query: string) => void;
  onGraphqlVariables: (variables: string) => void;
  onGraphqlOperationName: (name: string) => void;
  onVariableClick: (token: string) => void;
};

const BODY_HINTS: Record<BodyMode, string> = {
  none: "This request has no body.",
  raw: "Content-Type follows the selected language unless overridden in Headers.",
  urlencoded: "Entries are sent as application/x-www-form-urlencoded.",
  formData: "Text and file fields are sent as multipart/form-data.",
  binary: "The selected file is streamed as application/octet-stream.",
  graphql: "Sent as JSON with query, variables and operationName.",
};

function BodyEditor({
  mode,
  body,
  language,
  entries,
  binaryPath,
  graphqlQuery,
  graphqlVariables,
  graphqlOperationName,
  variables,
  onMode,
  onBody,
  onLanguage,
  onEntries,
  onBinaryPath,
  onGraphqlQuery,
  onGraphqlVariables,
  onGraphqlOperationName,
  onVariableClick,
}: BodyEditorProps) {
  const variablesError =
    mode === "graphql" ? graphqlVariablesError(graphqlVariables) : null;
  const rawEditorRef = useRef<TemplateEditorHandle>(null);

  const chooseBinary = async () => {
    const selected = await open({
      multiple: false,
      title: "Choose request body file",
    });
    if (typeof selected === "string") {
      onBinaryPath(selected);
    }
  };

  const formatRaw = () => {
    const result = formatJson(body);
    if ("error" in result) {
      useToastStore.getState().push(`Invalid JSON: ${result.error}`, "error");
    } else {
      onBody(result.value);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2">
        {BODY_MODES.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onMode(item.id)}
            aria-label={`Body mode ${item.label}`}
            aria-pressed={mode === item.id}
            className={`h-[26px] rounded-md border px-2.5 text-[10px] transition-colors ${
              mode === item.id
                ? "border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--text)]"
                : "border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]"
            }`}
          >
            {item.label}
          </button>
        ))}

        {mode === "raw" ? (
          <>
            <SelectMenu
              value={language}
              onValueChange={(next) => onLanguage(next as RawLanguage)}
              options={[
                {
                  options: RAW_LANGUAGES.map((item) => ({
                    value: item.id,
                    label: item.label,
                  })),
                },
              ]}
              ariaLabel="Raw body language"
              triggerClassName="ml-1 h-[26px] rounded-md text-[10px] text-[var(--text-muted)]"
              contentClassName="w-[140px]"
            />
            {language === "json" ? (
              <button
                type="button"
                onClick={formatRaw}
                className="h-[26px] rounded-md border border-[var(--border)] px-2 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                Format JSON
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => rawEditorRef.current?.openSearch()}
              title="Find in body (Ctrl+F)"
              aria-label="Find in request body"
              className="flex h-[26px] w-[26px] items-center justify-center rounded-md border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]"
            >
              <Search size={11} />
            </button>
            {language === "json" ? (
              <>
                <button
                  type="button"
                  onClick={() => rawEditorRef.current?.foldAll()}
                  title="Fold all JSON"
                  aria-label="Fold all JSON"
                  className="flex h-[26px] w-[26px] items-center justify-center rounded-md border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]"
                >
                  <ChevronsDownUp size={11} />
                </button>
                <button
                  type="button"
                  onClick={() => rawEditorRef.current?.unfoldAll()}
                  title="Unfold all JSON"
                  aria-label="Unfold all JSON"
                  className="flex h-[26px] w-[26px] items-center justify-center rounded-md border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]"
                >
                  <ChevronsUpDown size={11} />
                </button>
              </>
            ) : null}
          </>
        ) : null}
      </div>

      <div
        className={`flex min-h-0 flex-1 flex-col gap-2 p-3 ${
          mode === "raw" ? "" : "overflow-auto"
        }`}
      >
      {mode === "none" ? (
        <div className="flex min-h-[120px] flex-1 items-center justify-center rounded-md border border-dashed border-[var(--border)] text-[11px] text-[var(--text-faint)]">
          This request has no body
        </div>
      ) : null}

      {mode === "raw" ? (
        <TemplateEditor
          key={language}
          ref={rawEditorRef}
          value={body}
          onChange={onBody}
          variables={variables}
          onVariableClick={onVariableClick}
          placeholder={'{\n  "name": "Nixman"\n}'}
          ariaLabel="Request body"
          variant="body"
          language={language === "json" ? "json" : "text"}
          className="min-h-0 flex-1 overflow-hidden rounded-md border border-[var(--border)] bg-[var(--surface-2)] focus-within:border-[var(--accent)]"
        />
      ) : null}

      {mode === "urlencoded" ? (
        <BodyEntriesEditor
          rows={entries}
          onChange={onEntries}
          variables={variables}
          onVariableClick={onVariableClick}
          allowFiles={false}
          label="URL encoded"
        />
      ) : null}

      {mode === "formData" ? (
        <BodyEntriesEditor
          rows={entries}
          onChange={onEntries}
          variables={variables}
          onVariableClick={onVariableClick}
          allowFiles
          label="Form data"
        />
      ) : null}

      {mode === "binary" ? (
        <div className="flex min-h-[160px] flex-1 flex-col items-center justify-center gap-2 rounded-md border border-dashed border-[var(--border)] px-4">
          <FileUp size={20} className="text-[var(--text-faint)]" />
          <input
            value={binaryPath}
            onChange={(event) => onBinaryPath(event.target.value)}
            placeholder="No file selected — choose or paste a path"
            spellCheck={false}
            aria-label="Binary file path"
            className="h-[28px] w-full max-w-[520px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-center font-mono text-[10px] text-[var(--text-muted)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void chooseBinary()}
              className="h-[26px] rounded-md border border-[var(--border)] px-2 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)]"
            >
              Choose file
            </button>
            {binaryPath ? (
              <button
                type="button"
                onClick={() => onBinaryPath("")}
                className="h-[26px] rounded-md px-2 text-[10px] text-[var(--text-faint)] hover:text-[var(--danger)]"
              >
                Clear
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {mode === "graphql" ? (
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2">
            <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
              Operation name
            </span>
            <input
              value={graphqlOperationName}
              onChange={(event) => onGraphqlOperationName(event.target.value)}
              placeholder="Optional"
              spellCheck={false}
              aria-label="GraphQL operation name"
              className="h-[26px] min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 font-mono text-[10px] outline-none focus:border-[var(--accent)]"
            />
          </label>

          <div className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
              Query
            </span>
            <TemplateEditor
              value={graphqlQuery}
              onChange={onGraphqlQuery}
              variables={variables}
              onVariableClick={onVariableClick}
              placeholder={"query User($id: ID!) {\n  user(id: $id) { id }\n}"}
              ariaLabel="GraphQL query"
              variant="body"
              className="min-h-[170px] overflow-hidden rounded-md border border-[var(--border)] bg-[var(--surface-2)] focus-within:border-[var(--accent)]"
            />
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
              Variables (JSON)
            </span>
            <TemplateEditor
              value={graphqlVariables}
              onChange={onGraphqlVariables}
              variables={variables}
              onVariableClick={onVariableClick}
              placeholder={'{\n  "id": 42\n}'}
              ariaLabel="GraphQL variables"
              variant="body"
              language="json"
              className="min-h-[100px] overflow-hidden rounded-md border border-[var(--border)] bg-[var(--surface-2)] focus-within:border-[var(--accent)]"
            />
            {variablesError ? (
              <p className="text-[10px] text-[var(--danger)]">
                {variablesError}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      <p className="text-[10px] text-[var(--text-faint)]">
        {BODY_HINTS[mode]}
      </p>
      </div>
    </div>
  );
}

/** Variables for a tab's own scopes, so a keyboard Invoke resolves secrets like the panel does. */
function grpcVariables(
  collectionId: string | null,
  requestId: string | null,
): HeaderEntry_Deserialize[] {
  const library = useLibraryStore.getState();
  const home = collectionId
    ? findCollection(library.collections, collectionId)
    : null;
  const environment =
    library.environments.find((item) => item.id === library.activeEnvironmentId) ?? null;
  const chain = home && requestId ? folderChainForRequest(home, requestId) : [];
  return toHeaderEntries(
    mergeVariables({
      globals: library.globals,
      collection: home?.variables ?? [],
      folders: chain.map((folder) => ({
        id: folder.id,
        name: folder.name,
        variables: folder.variables,
      })),
      environment: environment?.values ?? [],
      environmentColor: environment?.color ?? null,
    }),
  );
}

async function invokeActiveGrpc(): Promise<void> {
  const requestState = useRequestStore.getState();
  const tab = requestState.tabs.find((value) => value.id === requestState.activeTabId);
  if (!tab || tab.draft.protocol !== "grpc") {
    return;
  }
  const grpc = useGrpcStore.getState();
  const collectionId = tab.collectionId;
  if (!collectionId) {
    useToastStore
      .getState()
      .push("Save this request into a collection — its .proto files live there", "error");
    return;
  }
  const home = findCollection(useLibraryStore.getState().collections, collectionId);
  const files = home?.protoFiles ?? [];
  if (files.length === 0) {
    useToastStore.getState().push("Add the .proto files in the Protos tab first", "error");
    return;
  }
  const catalog = await grpc.ensureProtos(collectionId, files);
  if (!catalog) {
    useToastStore.getState().push("The protos did not compile — see the Protos tab", "error");
    return;
  }
  const blocker = grpcInvokeBlocker(tab.draft, catalog);
  if (blocker) {
    useToastStore.getState().push(blocker, "error");
    return;
  }
  await grpc.invoke(
    tab.id,
    collectionId,
    buildGrpcCallSpec(tab.draft),
    grpcVariables(collectionId, tab.requestId),
  );
}
