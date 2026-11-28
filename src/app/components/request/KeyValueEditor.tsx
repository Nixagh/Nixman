import { Plus, X } from "lucide-react";
import { useRef } from "react";

import { createRow, ensureTrailingRow, type KeyValueRow } from "@/lib/rows";
import type { ScopeVariable } from "@/lib/variables";

import { TemplateEditor, type TemplateEditorHandle } from "./TemplateEditor";

type KeyValueEditorProps = {
  rows: KeyValueRow[];
  onChange: (rows: KeyValueRow[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  variables: ScopeVariable[];
  onVariableClick: (token: string) => void;
  rowLabel?: string;
};

export function KeyValueEditor({
  rows,
  onChange,
  keyPlaceholder = "Key",
  valuePlaceholder = "Value",
  variables,
  onVariableClick,
  rowLabel = "Row",
}: KeyValueEditorProps) {
  const keyEditors = useRef(new Map<string, TemplateEditorHandle>());

  const focusTrailingRow = (next: KeyValueRow[]) => {
    const trailing = next[next.length - 1];
    if (!trailing) {
      return;
    }
    requestAnimationFrame(() => keyEditors.current.get(trailing.id)?.focus());
  };

  const update = (id: string, patch: Partial<KeyValueRow>) => {
    const next = rows.map((row) => (row.id === id ? { ...row, ...patch } : row));
    onChange(ensureTrailingRow(next));
  };

  const remove = (id: string) => {
    const next = rows.filter((row) => row.id !== id);
    onChange(ensureTrailingRow(next.length > 0 ? next : [createRow()]));
  };

  return (
    <div className="rounded-md border border-[var(--border)]">
      <div className="grid grid-cols-[18px_minmax(80px,0.9fr)_minmax(110px,1.4fr)_26px] items-center gap-2 border-b border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
        <span />
        <span>Key</span>
        <span>Value</span>
        <span />
      </div>

      {rows.map((row, index) => (
        <div
          key={row.id}
          className={`grid grid-cols-[18px_minmax(80px,0.9fr)_minmax(110px,1.4fr)_26px] items-center gap-2 border-b border-[var(--border)] px-2 last:border-b-0 ${
            row.enabled ? "" : "opacity-55"
          }`}
        >
          <input
            type="checkbox"
            checked={row.enabled}
            onChange={(event) => update(row.id, { enabled: event.target.checked })}
            aria-label="Enable row"
            className="h-3 w-3 accent-[var(--accent)]"
          />
          <TemplateEditor
            ref={(editor) => {
              if (editor) {
                keyEditors.current.set(row.id, editor);
              } else {
                keyEditors.current.delete(row.id);
              }
            }}
            value={row.key}
            onChange={(value) => update(row.id, { key: value })}
            variables={variables}
            onVariableClick={onVariableClick}
            placeholder={keyPlaceholder}
            ariaLabel={`${rowLabel} key ${index + 1}`}
            variant="compact"
            className="h-[28px] w-full overflow-hidden"
          />
          <TemplateEditor
            value={row.value}
            onChange={(value) => update(row.id, { value })}
            variables={variables}
            onVariableClick={onVariableClick}
            placeholder={valuePlaceholder}
            ariaLabel={`${rowLabel} value ${index + 1}`}
            variant="compact"
            className="h-[28px] w-full overflow-hidden"
          />
          <button
            type="button"
            onClick={() => remove(row.id)}
            aria-label="Remove row"
            className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface-2)] hover:text-[var(--danger)]"
          >
            <X size={12} />
          </button>
        </div>
      ))}

      <button
        type="button"
        onClick={() => {
          const next = ensureTrailingRow(rows);
          onChange(next);
          focusTrailingRow(next);
        }}
        className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-[11px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
      >
        <Plus size={12} />
        Add row
      </button>
    </div>
  );
}
