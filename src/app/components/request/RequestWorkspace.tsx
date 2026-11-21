import { ChevronDown, Plus, Save, Send, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { findCollection } from "@/lib/collection";
import { methodColor, HTTP_METHODS } from "@/lib/method";
import { missingTokens, mergeVariables } from "@/lib/variables";
import { useDialogStore } from "@/stores/dialog";
import { useLibraryStore } from "@/stores/library";
import {
  useActiveTab,
  useRequestStore,
  type BodyMode,
  type RequestTab,
} from "@/stores/request";

import { ResponsePane } from "../response/ResponsePane";
import { KeyValueEditor } from "./KeyValueEditor";
import { SaveRequestDialog } from "./SaveRequestDialog";
import { VariableInput } from "./VariableInput";

const TABS: Array<{ id: RequestTab; label: string }> = [
  { id: "params", label: "Params" },
  { id: "headers", label: "Headers" },
  { id: "body", label: "Body" },
];

const LOCKED_TABS = [
  { label: "Auth", milestone: "M3" },
  { label: "Scripts", milestone: "M5" },
  { label: "Settings", milestone: "M3" },
];

export function RequestWorkspace() {
  const tabs = useRequestStore((state) => state.tabs);
  const activeTabId = useRequestStore((state) => state.activeTabId);
  const tab = useActiveTab();
  const newTab = useRequestStore((state) => state.newTab);
  const activateTab = useRequestStore((state) => state.activateTab);
  const closeTab = useRequestStore((state) => state.closeTab);
  const setActiveEditorTab = useRequestStore((state) => state.setActiveEditorTab);
  const setMethod = useRequestStore((state) => state.setMethod);
  const setUrl = useRequestStore((state) => state.setUrl);
  const setParams = useRequestStore((state) => state.setParams);
  const setHeaders = useRequestStore((state) => state.setHeaders);
  const setBodyMode = useRequestStore((state) => state.setBodyMode);
  const setBodyText = useRequestStore((state) => state.setBodyText);
  const send = useRequestStore((state) => state.send);
  const cancel = useRequestStore((state) => state.cancel);
  const saveActive = useRequestStore((state) => state.saveActive);

  const collections = useLibraryStore((state) => state.collections);
  const environments = useLibraryStore((state) => state.environments);
  const activeEnvironmentId = useLibraryStore(
    (state) => state.activeEnvironmentId,
  );
  const globals = useLibraryStore((state) => state.globals);

  const [saveOpen, setSaveOpen] = useState(false);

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
      if (event.key === "Enter") {
        event.preventDefault();
        void send();
      } else if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        void handleSave();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [send, handleSave]);

  if (!tab) {
    return null;
  }

  const collection = findCollection(collections, tab.collectionId);
  const environment =
    environments.find((value) => value.id === activeEnvironmentId) ?? null;
  const variables = mergeVariables({
    globals,
    collection: collection?.variables ?? [],
    environment: environment?.values ?? [],
  });
  const missing = missingTokens(
    [
      tab.draft.url,
      ...tab.draft.headers.map((row) => `${row.key} ${row.value}`),
      ...(tab.draft.bodyMode === "raw" ? [tab.draft.bodyText] : []),
    ],
    variables,
  );

  const closeWithConfirm = async (id: string, dirty: boolean, isNew: boolean) => {
    if (dirty || isNew) {
      const confirmed = await useDialogStore.getState().confirm({
        title: "Close tab?",
        message: "This tab has unsaved changes. Closing it will discard the draft.",
        confirmLabel: "Close tab",
      });
      if (!confirmed) {
        return;
      }
    }
    closeTab(id);
  };

  const enabledParams = tab.draft.params.filter(
    (row) => row.enabled && row.key.trim() !== "",
  ).length;
  const enabledHeaders = tab.draft.headers.filter(
    (row) => row.enabled && row.key.trim() !== "",
  ).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-end gap-1 border-b border-[var(--border)] bg-[var(--bg)] px-2">
        <div className="flex min-w-0 flex-1 items-end gap-1 overflow-x-auto">
          {tabs.map((value) => {
            const active = value.id === activeTabId;
            return (
              <div
                key={value.id}
                className={`flex h-[30px] shrink-0 items-center gap-1.5 rounded-t-md border border-b-0 px-2.5 text-[11px] ${
                  active
                    ? "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
                    : "border-transparent text-[var(--text-muted)] hover:bg-[var(--surface)]/60"
                }`}
              >
                <button
                  type="button"
                  onClick={() => activateTab(value.id)}
                  className="flex items-center gap-1.5"
                >
                  <span
                    className="font-mono text-[9px] font-bold"
                    style={{ color: methodColor(value.draft.method) }}
                  >
                    {value.draft.method}
                  </span>
                  <span className="max-w-[140px] truncate">{value.name}</span>
                  {value.dirty ? (
                    <span className="h-1 w-1 rounded-full bg-[var(--warning)]" />
                  ) : null}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void closeWithConfirm(value.id, value.dirty, !value.requestId)
                  }
                  aria-label={`Close ${value.name}`}
                  className="flex h-4 w-4 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                >
                  <X size={11} />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            onClick={newTab}
            aria-label="New request"
            title="New request (Ctrl+N)"
            className="mb-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface)] hover:text-[var(--text)]"
          >
            <Plus size={14} />
          </button>
        </div>
      </div>

      <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3">
        <div className="relative">
          <select
            value={tab.draft.method}
            onChange={(event) => setMethod(event.target.value)}
            aria-label="HTTP method"
            className="h-[32px] appearance-none rounded-md border border-[var(--border)] bg-[var(--surface-2)] pl-2 pr-6 font-mono text-[11px] font-bold outline-none hover:border-[var(--border-strong)]"
            style={{ color: methodColor(tab.draft.method) }}
          >
            {HTTP_METHODS.map((method) => (
              <option key={method} value={method} className="text-[var(--text)]">
                {method}
              </option>
            ))}
          </select>
          <ChevronDown
            size={12}
            className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-faint)]"
          />
        </div>

        <VariableInput
          value={tab.draft.url}
          onChange={setUrl}
          variables={variables}
          placeholder="https://api.example.com/users"
          ariaLabel="Request URL"
          containerClassName="min-w-0 flex-1"
          inputClassName="h-[32px] w-full rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2.5 font-mono text-[12px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]"
        />

        <button
          type="button"
          onClick={() => void handleSave()}
          title="Save request (Ctrl+S)"
          aria-label="Save request"
          className={`flex h-[32px] w-[32px] items-center justify-center rounded-md border ${
            tab.dirty
              ? "border-[var(--warning)]/50 text-[var(--warning)]"
              : "border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]"
          }`}
        >
          <Save size={13} />
        </button>

        {tab.response.phase === "loading" ? (
          <button
            type="button"
            onClick={cancel}
            disabled={tab.response.cancelling}
            className="h-[32px] min-w-[80px] rounded-md border border-[var(--danger)]/50 px-3 text-[11px] font-medium text-[var(--danger)] hover:bg-[var(--danger)]/10 disabled:opacity-60"
          >
            {tab.response.cancelling ? "Cancelling…" : "Cancel"}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void send()}
            title="Send request (Ctrl+Enter)"
            className="flex h-[32px] min-w-[80px] items-center justify-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-[11px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
          >
            <Send size={12} />
            Send
          </button>
        )}
      </div>

      {missing.length > 0 ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--warning)]/30 bg-[var(--warning)]/10 px-3 py-1.5 text-[10px] text-[var(--warning)]">
          <span>Unresolved variables:</span>
          {missing.map((token) => (
            <span key={token} className="rounded border border-[var(--warning)]/30 px-1 font-mono">
              {`{{${token}}}`}
            </span>
          ))}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col bg-[var(--surface)]">
          <div className="flex h-9 shrink-0 items-stretch gap-0.5 border-b border-[var(--border)] px-2">
            {TABS.map((editorTab) => {
              const active = editorTab.id === tab.activeEditorTab;
              const count =
                editorTab.id === "params"
                  ? enabledParams
                  : editorTab.id === "headers"
                    ? enabledHeaders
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
                  {active ? (
                    <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-[var(--accent)]" />
                  ) : null}
                </button>
              );
            })}

            <div className="mx-1 my-2 w-px bg-[var(--border)]" />

            {LOCKED_TABS.map((item) => (
              <button
                key={item.label}
                type="button"
                disabled
                title={`${item.label} arrives in ${item.milestone}`}
                className="flex cursor-not-allowed items-center gap-1 px-2 text-[11px] text-[var(--text-faint)] opacity-70"
              >
                {item.label}
                <span className="rounded border border-[var(--border)] px-1 text-[8px]">
                  {item.milestone}
                </span>
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-auto p-3">
            {tab.activeEditorTab === "params" ? (
              <div className="flex flex-col gap-2">
                <p className="text-[10px] text-[var(--text-faint)]">
                  Query params stay in sync with the URL.
                </p>
                <KeyValueEditor
                  rows={tab.draft.params}
                  onChange={setParams}
                  keyPlaceholder="param"
                  valuePlaceholder="value"
                />
              </div>
            ) : null}

            {tab.activeEditorTab === "headers" ? (
              <div className="flex flex-col gap-2">
                <p className="text-[10px] text-[var(--text-faint)]">
                  Disabled rows are kept but not sent.
                </p>
                <KeyValueEditor
                  rows={tab.draft.headers}
                  onChange={setHeaders}
                  keyPlaceholder="Header"
                  valuePlaceholder="Value"
                />
              </div>
            ) : null}

            {tab.activeEditorTab === "body" ? (
              <BodyEditor
                mode={tab.draft.bodyMode}
                body={tab.draft.bodyText}
                onMode={setBodyMode}
                onBody={setBodyText}
              />
            ) : null}
          </div>
        </div>

        <ResponsePane />
      </div>

      {saveOpen ? (
        <SaveRequestDialog
          initialName={tab.name}
          initialCollectionId={tab.collectionId}
          collections={collections}
          onClose={() => setSaveOpen(false)}
        />
      ) : null}
    </div>
  );
}

type BodyEditorProps = {
  mode: BodyMode;
  body: string;
  onMode: (mode: BodyMode) => void;
  onBody: (body: string) => void;
};

function BodyEditor({ mode, body, onMode, onBody }: BodyEditorProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center gap-1">
        {(["none", "raw"] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => onMode(value)}
            className={`h-[26px] rounded-md border px-2.5 text-[11px] capitalize transition-colors ${
              mode === value
                ? "border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--text)]"
                : "border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]"
            }`}
          >
            {value}
          </button>
        ))}
        <span className="ml-2 text-[10px] text-[var(--text-faint)]">
          JSON bodies get Content-Type automatically
        </span>
      </div>

      {mode === "raw" ? (
        <textarea
          value={body}
          onChange={(event) => onBody(event.target.value)}
          placeholder={'{\n  "name": "Nixman"\n}'}
          spellCheck={false}
          className="min-h-[120px] w-full flex-1 resize-none rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-3 font-mono text-[11px] leading-5 text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]"
        />
      ) : (
        <div className="flex min-h-[120px] flex-1 items-center justify-center rounded-md border border-dashed border-[var(--border)] text-[11px] text-[var(--text-faint)]">
          This request has no body
        </div>
      )}

      <p className="text-[10px] text-[var(--text-faint)]">
        Form-data, urlencoded and binary bodies arrive in M3.
      </p>
    </div>
  );
}
