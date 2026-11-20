import { ChevronDown, Plus, Send, X } from "lucide-react";
import { useEffect } from "react";

import { methodColor, HTTP_METHODS } from "@/lib/method";
import {
  useRequestStore,
  type BodyMode,
  type RequestTab,
} from "@/stores/request";

import { ResponsePane } from "../response/ResponsePane";
import { KeyValueEditor } from "./KeyValueEditor";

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
  const draft = useRequestStore((state) => state.draft);
  const activeTab = useRequestStore((state) => state.activeTab);
  const setActiveTab = useRequestStore((state) => state.setActiveTab);
  const setMethod = useRequestStore((state) => state.setMethod);
  const setUrl = useRequestStore((state) => state.setUrl);
  const setParams = useRequestStore((state) => state.setParams);
  const setHeaders = useRequestStore((state) => state.setHeaders);
  const setBodyMode = useRequestStore((state) => state.setBodyMode);
  const setBodyText = useRequestStore((state) => state.setBodyText);
  const send = useRequestStore((state) => state.send);
  const cancel = useRequestStore((state) => state.cancel);
  const close = useRequestStore((state) => state.close);
  const newRequest = useRequestStore((state) => state.newRequest);
  const phase = useRequestStore((state) => state.response.phase);
  const cancelling = useRequestStore((state) => state.response.cancelling);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        void send();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [send]);

  const enabledParams = draft.params.filter(
    (row) => row.enabled && row.key.trim() !== "",
  ).length;
  const enabledHeaders = draft.headers.filter(
    (row) => row.enabled && row.key.trim() !== "",
  ).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-end gap-1 border-b border-[var(--border)] bg-[var(--bg)] px-2">
        <div className="flex h-[30px] items-center gap-2 rounded-t-md border border-b-0 border-[var(--border)] bg-[var(--surface)] px-3 text-[11px] text-[var(--text)]">
          <span
            className="font-mono text-[9px] font-bold"
            style={{ color: methodColor(draft.method) }}
          >
            {draft.method}
          </span>
          <span>New Request</span>
          <button
            type="button"
            onClick={close}
            aria-label="Close request"
            className="ml-1 flex h-5 w-5 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <X size={12} />
          </button>
        </div>
        <button
          type="button"
          onClick={newRequest}
          aria-label="New request"
          title="New request (single tab in M1)"
          className="mb-1 flex h-6 w-6 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface)] hover:text-[var(--text)]"
        >
          <Plus size={14} />
        </button>
      </div>

      <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3">
        <div className="relative">
          <select
            value={draft.method}
            onChange={(event) => setMethod(event.target.value)}
            aria-label="HTTP method"
            className="h-[32px] appearance-none rounded-md border border-[var(--border)] bg-[var(--surface-2)] pl-2 pr-6 font-mono text-[11px] font-bold outline-none hover:border-[var(--border-strong)]"
            style={{ color: methodColor(draft.method) }}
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

        <input
          value={draft.url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://api.example.com/users"
          spellCheck={false}
          autoComplete="off"
          aria-label="Request URL"
          className="h-[32px] min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2.5 font-mono text-[12px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]"
        />

        {phase === "loading" ? (
          <button
            type="button"
            onClick={cancel}
            disabled={cancelling}
            className="h-[32px] min-w-[80px] rounded-md border border-[var(--danger)]/50 px-3 text-[11px] font-medium text-[var(--danger)] hover:bg-[var(--danger)]/10 disabled:opacity-60"
          >
            {cancelling ? "Cancelling…" : "Cancel"}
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

      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col bg-[var(--surface)]">
          <div className="flex h-9 shrink-0 items-stretch gap-0.5 border-b border-[var(--border)] px-2">
            {TABS.map((tab) => {
              const active = tab.id === activeTab;
              const count =
                tab.id === "params"
                  ? enabledParams
                  : tab.id === "headers"
                    ? enabledHeaders
                    : 0;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative flex items-center gap-1.5 px-3 text-[11px] transition-colors ${
                    active
                      ? "text-[var(--text)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text)]"
                  }`}
                >
                  {tab.label}
                  {count > 0 ? (
                    <span className="rounded-full bg-[var(--surface-2)] px-1.5 py-px text-[9px] text-[var(--text-muted)]">
                      {count}
                    </span>
                  ) : null}
                  {tab.id === "body" &&
                  draft.bodyMode === "raw" &&
                  draft.bodyText.trim() !== "" ? (
                    <span className="h-1 w-1 rounded-full bg-[var(--accent)]" />
                  ) : null}
                  {active ? (
                    <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-[var(--accent)]" />
                  ) : null}
                </button>
              );
            })}

            <div className="mx-1 my-2 w-px bg-[var(--border)]" />

            {LOCKED_TABS.map((tab) => (
              <button
                key={tab.label}
                type="button"
                disabled
                title={`${tab.label} arrives in ${tab.milestone}`}
                className="flex cursor-not-allowed items-center gap-1 px-2 text-[11px] text-[var(--text-faint)] opacity-70"
              >
                {tab.label}
                <span className="rounded border border-[var(--border)] px-1 text-[8px]">
                  {tab.milestone}
                </span>
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-auto p-3">
            {activeTab === "params" ? (
              <div className="flex flex-col gap-2">
                <p className="text-[10px] text-[var(--text-faint)]">
                  Query params stay in sync with the URL.
                </p>
                <KeyValueEditor
                  rows={draft.params}
                  onChange={setParams}
                  keyPlaceholder="param"
                  valuePlaceholder="value"
                />
              </div>
            ) : null}

            {activeTab === "headers" ? (
              <div className="flex flex-col gap-2">
                <p className="text-[10px] text-[var(--text-faint)]">
                  Disabled rows are kept but not sent.
                </p>
                <KeyValueEditor
                  rows={draft.headers}
                  onChange={setHeaders}
                  keyPlaceholder="Header"
                  valuePlaceholder="Value"
                />
              </div>
            ) : null}

            {activeTab === "body" ? (
              <BodyEditor
                mode={draft.bodyMode}
                body={draft.bodyText}
                onMode={setBodyMode}
                onBody={setBodyText}
              />
            ) : null}
          </div>
        </div>

        <ResponsePane />
      </div>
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
