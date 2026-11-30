import { Braces, Plus, X } from "lucide-react";
import { useRef } from "react";

import { canEditComposite } from "@/lib/compositeValue";
import { createRow, ensureTrailingRow, type KeyValueRow } from "@/lib/rows";
import { extractTokens, type ScopeVariable } from "@/lib/variables";

import { TemplateEditor, type TemplateEditorHandle } from "./TemplateEditor";

type KeyValueEditorProps = {
  rows: KeyValueRow[];
  onChange: (rows: KeyValueRow[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  variables: ScopeVariable[];
  onVariableClick: (token: string) => void;
  onValueFields?: (row: KeyValueRow) => void;
  rowLabel?: string;
};

export function KeyValueEditor({
  rows,
  onChange,
  keyPlaceholder = "Key",
  valuePlaceholder = "Value",
  variables,
  onVariableClick,
  onValueFields,
  rowLabel = "Row",
}: KeyValueEditorProps) {
  const keyEditors = useRef(new Map<string, TemplateEditorHandle>());
  const columns =
    onValueFields && rows.some((row) => canEditComposite(row.key, row.value))
      ? "grid-cols-[18px_minmax(80px,0.9fr)_minmax(110px,1.4fr)_50px]"
      : "grid-cols-[18px_minmax(80px,0.9fr)_minmax(110px,1.4fr)_26px]";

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

  const showsFields = (row: KeyValueRow) => {
    if (!onValueFields || !canEditComposite(row.key, row.value)) {
      return false;
    }
    const tokens = extractTokens([row.value]);
    const only = tokens.length === 1 ? tokens[0] : undefined;
    if (only !== undefined && row.value.trim() === `{{${only}}}`) {
      // A lone unresolved token has no stored text to break into fields yet.
      return variables.some((variable) => variable.key === only);
    }
    return true;
  };

  return (
    <div className="rounded-md border border-[var(--border)]">
      <div className={`grid ${columns} items-center gap-2 border-b border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]`}>
        <span />
        <span>Key</span>
        <span>Value</span>
        <span />
      </div>

      {rows.map((row, index) => (
        <div
          key={row.id}
          className={`grid ${columns} items-center gap-2 border-b border-[var(--border)] px-2 last:border-b-0 ${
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
          <div className="flex items-center justify-end gap-0.5">
            {showsFields(row) ? (
              <button
                type="button"
                onClick={() => onValueFields?.(row)}
                aria-label="Edit value fields"
                title="Edit this value field by field"
                className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface-2)] hover:text-[var(--accent)]"
              >
                <Braces size={12} />
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => remove(row.id)}
              aria-label="Remove row"
              className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface-2)] hover:text-[var(--danger)]"
            >
              <X size={12} />
            </button>
          </div>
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
