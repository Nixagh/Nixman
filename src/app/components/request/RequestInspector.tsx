import {
  Braces,
  Check,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  Terminal,
} from "lucide-react";
import { useState, type PointerEvent as ReactPointerEvent } from "react";

import { variableColor, type ScopeVariable } from "@/lib/variables";
import { revealSecret } from "@/lib/ipc/secrets";
import { MIN_INSPECTOR_WIDTH, useLayoutStore } from "@/stores/layout";
import { useToastStore } from "@/stores/toast";

type RequestInspectorProps = {
  variables: ScopeVariable[];
  curl: string;
  showCurl?: boolean;
  onSaveVariable: (variable: ScopeVariable, value: string) => Promise<boolean>;
  onEditVariable: (key: string) => void;
};

export function RequestInspector({
  variables,
  curl,
  showCurl = true,
  onSaveVariable,
  onEditVariable,
}: RequestInspectorProps) {
  const open = useLayoutStore((state) => state.inspectorOpen);
  const tab = useLayoutStore((state) => state.inspectorTab);
  const width = useLayoutStore((state) => state.inspectorWidth);
  const setOpen = useLayoutStore((state) => state.setInspectorOpen);
  const setTab = useLayoutStore((state) => state.setInspectorTab);
  const setWidth = useLayoutStore((state) => state.setInspectorWidth);
  const activeTab = showCurl ? tab : "variables";

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const onMove = (moveEvent: PointerEvent) => {
      const nextWidth = startWidth + startX - moveEvent.clientX;
      if (nextWidth < MIN_INSPECTOR_WIDTH) {
        setOpen(false);
      } else {
        setWidth(nextWidth);
      }
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const railWidth = 36;
  const panelWidth = open ? width : railWidth;

  return (
    <aside
      aria-label="Request inspector"
      style={{
        width: panelWidth,
        transition: "width var(--motion-ui) var(--ease-out)",
      }}
      className="relative flex shrink-0 flex-col overflow-hidden border-l border-[var(--border)] bg-[var(--surface)]"
    >
      <div
        className={`absolute inset-y-0 right-0 flex w-9 flex-col items-center gap-1 bg-[var(--surface)] py-2 transition-opacity duration-[var(--motion-fast)] ${
          open ? "pointer-events-none opacity-0" : "opacity-100"
        }`}
      >
        <button
          type="button"
          onClick={() => setTab("variables")}
          aria-label="Open variables inspector"
          title="Variables"
          className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-faint)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
        >
          <Braces size={14} />
        </button>
        {showCurl ? (
          <button
            type="button"
            onClick={() => setTab("curl")}
            aria-label="Open cURL inspector"
            title="cURL"
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-faint)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <Terminal size={14} />
          </button>
        ) : null}
      </div>

      <div
        style={{ width }}
        className={`absolute inset-y-0 right-0 flex flex-col bg-[var(--surface)] transition-opacity duration-[var(--motion-fast)] ${
          open ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        <div
          role="separator"
          aria-label="Resize request inspector"
          aria-orientation="vertical"
          onPointerDown={startResize}
          className="absolute left-0 top-0 z-10 h-full w-1 cursor-col-resize bg-transparent hover:bg-[var(--accent)]/40"
        />
        <div className="flex h-[var(--toolbar-height)] shrink-0 items-center gap-1 overflow-hidden border-b border-[var(--border)] px-1.5">
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Collapse request inspector"
            title="Collapse inspector"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <ChevronRight size={13} />
          </button>
          {(
            [
              ["variables", "Variables", <Braces key="v" size={12} />],
              ...(showCurl
                ? ([["curl", "cURL", <Terminal key="c" size={12} />]] as const)
                : []),
            ] as const
          ).map(([id, label, icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              aria-pressed={tab === id}
              className={`flex h-[26px] shrink-0 items-center gap-1 rounded px-2 text-[10px] ${
                tab === id
                  ? "bg-[var(--surface-2)] text-[var(--text)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text)]"
              }`}
            >
              {icon}
              {label}
            </button>
          ))}
          <div className="flex-1" />
          {activeTab === "curl" ? <CopyCurlButton curl={curl} /> : null}
        </div>

        {activeTab === "variables" ? (
          <div className="min-h-0 flex-1 overflow-auto p-2">
            <p className="px-1 pb-1 text-[9px] text-[var(--text-faint)]">
              Variables used by this request · {variables.length}
            </p>
            <div className="flex flex-col gap-1">
              {variables.length === 0 ? (
                <div className="px-2 py-6 text-center text-[10px] text-[var(--text-faint)]">
                  This request does not use any variables.
                </div>
              ) : (
                variables.map((variable) => (
                  <VariableQuickRow
                    key={`${variable.scope}:${variable.key}:${variable.value}`}
                    variable={variable}
                    onSave={onSaveVariable}
                    onEdit={() => onEditVariable(variable.key)}
                  />
                ))
              )}
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto">
            <pre
              aria-label="Generated cURL"
              className="whitespace-pre-wrap break-all p-3 font-mono text-[10px] leading-5 text-[var(--text-muted)]"
            >
              {curl}
            </pre>
          </div>
        )}
      </div>
    </aside>
  );
}

function CopyCurlButton({ curl }: { curl: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(curl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch (error) {
      useToastStore
        .getState()
        .push(error instanceof Error ? error.message : String(error), "error");
    }
  };
  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label="Copy cURL"
      title="Copy cURL"
      className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
    >
      {copied ? <Check size={12} className="text-[var(--success)]" /> : <Copy size={12} />}
    </button>
  );
}

function VariableQuickRow({
  variable,
  onSave,
  onEdit,
}: {
  variable: ScopeVariable;
  onSave: (variable: ScopeVariable, value: string) => Promise<boolean>;
  onEdit: () => void;
}) {
  const [value, setValue] = useState(variable.value);
  const [reveal, setReveal] = useState(false);
  const [saving, setSaving] = useState(false);

  const toggleReveal = async () => {
    if (reveal) {
      if (variable.secretRef) {
        setValue("");
      }
      setReveal(false);
      return;
    }
    if (variable.secretRef) {
      try {
        setValue(await revealSecret(variable.secretRef));
      } catch (error) {
        useToastStore.getState().push(error instanceof Error ? error.message : String(error), "error");
        return;
      }
    }
    setReveal(true);
  };
  const commit = async () => {
    if (value === variable.value || saving) {
      return;
    }
    setSaving(true);
    const saved = await onSave(variable, value);
    setSaving(false);
    if (!saved) {
      setValue(variable.value);
    }
  };

  return (
    <div
      className="rounded-md border border-[var(--border)] bg-[var(--surface-2)]/40 px-2 py-1.5"
      title={`${variable.scopeLabel}${variable.scopeId ? ` · ${variable.scopeId}` : ""}`}
    >
      <div className="flex items-center gap-1.5">
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: variableColor(variable) }}
        />
        <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-[var(--text)]">
          {variable.key}
        </span>
        <span className="truncate text-[8px] uppercase tracking-[0.04em] text-[var(--text-faint)]">
          {variable.scopeLabel}
        </span>
        {variable.secret ? (
          <button
            type="button"
            onClick={() => void toggleReveal()}
            aria-label={reveal ? "Hide variable value" : "Reveal variable value"}
            className="flex h-4 w-4 items-center justify-center rounded text-[var(--text-faint)] hover:text-[var(--text)]"
          >
            {variable.secretRef ? <KeyRound size={10} /> : reveal ? <EyeOff size={10} /> : <Eye size={10} />}
          </button>
        ) : null}
        <button
          type="button"
          onClick={onEdit}
          aria-label={`Edit variable ${variable.key}`}
          title="Edit key / delete"
          className="flex h-4 w-4 items-center justify-center rounded text-[var(--text-faint)] hover:text-[var(--text)]"
        >
          <Pencil size={10} />
        </button>
      </div>
      <input
        value={value}
        type={variable.secret && !reveal ? "password" : "text"}
        spellCheck={false}
        disabled={saving}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            setValue(variable.value);
            event.currentTarget.blur();
          }
        }}
        placeholder={variable.secretRef ? "OS keychain" : ""}
        aria-label={`Value for ${variable.key}`}
        className="mt-1 h-[24px] w-full rounded border border-transparent bg-transparent px-1 font-mono text-[10px] text-[var(--text-muted)] outline-none hover:border-[var(--border)] focus:border-[var(--accent)] focus:bg-[var(--surface)]"
      />
    </div>
  );
}
