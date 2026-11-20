import { Plus, X } from "lucide-react";

import { createRow, ensureTrailingRow, type KeyValueRow } from "@/lib/rows";

type KeyValueEditorProps = {
  rows: KeyValueRow[];
  onChange: (rows: KeyValueRow[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
};

export function KeyValueEditor({
  rows,
  onChange,
  keyPlaceholder = "Key",
  valuePlaceholder = "Value",
}: KeyValueEditorProps) {
  const update = (id: string, patch: Partial<KeyValueRow>) => {
    const next = rows.map((row) => (row.id === id ? { ...row, ...patch } : row));
    onChange(ensureTrailingRow(next));
  };

  const remove = (id: string) => {
    const next = rows.filter((row) => row.id !== id);
    onChange(ensureTrailingRow(next.length > 0 ? next : [createRow()]));
  };

  return (
    <div className="overflow-hidden rounded-md border border-[var(--border)]">
      <div className="grid grid-cols-[18px_minmax(80px,0.9fr)_minmax(110px,1.4fr)_26px] items-center gap-2 border-b border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
        <span />
        <span>Key</span>
        <span>Value</span>
        <span />
      </div>

      {rows.map((row) => (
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
          <input
            value={row.key}
            onChange={(event) => update(row.id, { key: event.target.value })}
            placeholder={keyPlaceholder}
            spellCheck={false}
            className="h-[30px] min-w-0 border-0 bg-transparent font-mono text-[11px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
          />
          <input
            value={row.value}
            onChange={(event) => update(row.id, { value: event.target.value })}
            placeholder={valuePlaceholder}
            spellCheck={false}
            className="h-[30px] min-w-0 border-0 bg-transparent font-mono text-[11px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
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
        onClick={() => onChange(ensureTrailingRow(rows))}
        className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-[11px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
      >
        <Plus size={12} />
        Add row
      </button>
    </div>
  );
}
