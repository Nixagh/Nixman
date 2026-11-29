import { Eye, EyeOff, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { revealSecret } from "@/lib/ipc/secrets";
import { useToastStore } from "@/stores/toast";
import {
  emptyVariableRow,
  type VariableRow,
} from "@/lib/variableRows";

export function VariableTable({
  rows,
  onChange,
}: {
  rows: VariableRow[];
  onChange: (rows: VariableRow[]) => void;
}) {
  const [revealed, setRevealed] = useState<Set<string>>(new Set());

  const update = (id: string, patch: Partial<VariableRow>) => {
    const next = rows.map((row) => (row.id === id ? { ...row, ...patch } : row));
    const last = next[next.length - 1];
    onChange(
      !last || last.key !== "" || last.value !== ""
        ? [...next, emptyVariableRow()]
        : next,
    );
  };

  const remove = (id: string) => {
    const next = rows.filter((row) => row.id !== id);
    onChange(next.length > 0 ? next : [emptyVariableRow()]);
  };

  const toggleReveal = async (row: VariableRow) => {
    if (revealed.has(row.id)) {
      update(row.id, row.secretRef ? { value: "" } : {});
      setRevealed((current) => {
        const next = new Set(current);
        next.delete(row.id);
        return next;
      });
      return;
    }
    if (row.secretRef) {
      try {
        const value = await revealSecret(row.secretRef);
        update(row.id, { value });
      } catch (error) {
        useToastStore.getState().push(error instanceof Error ? error.message : String(error), "error");
        return;
      }
    }
    setRevealed((current) => new Set(current).add(row.id));
  };

  return (
    <div className="rounded-md border border-[var(--border)]">
      <div className="grid grid-cols-[18px_minmax(90px,0.9fr)_minmax(130px,1.3fr)_44px_24px_24px] items-center gap-2 border-b border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-[9px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
        <span />
        <span>Key</span>
        <span>Value</span>
        <span>Secret</span>
        <span />
        <span />
      </div>
      {rows.map((row) => (
        <div
          key={row.id}
          className={`grid grid-cols-[18px_minmax(90px,0.9fr)_minmax(130px,1.3fr)_44px_24px_24px] items-center gap-2 border-b border-[var(--border)] px-2 last:border-b-0 ${
            row.enabled ? "" : "opacity-55"
          }`}
        >
          <input
            type="checkbox"
            checked={row.enabled}
            onChange={(event) => update(row.id, { enabled: event.target.checked })}
            aria-label="Enable variable"
            className="h-3 w-3 accent-[var(--accent)]"
          />
          <input
            value={row.key}
            onChange={(event) => update(row.id, { key: event.target.value })}
            placeholder="key"
            spellCheck={false}
            className="h-[28px] min-w-0 border-0 bg-transparent font-mono text-[11px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
          />
          <input
            value={row.value}
            onChange={(event) => update(row.id, { value: event.target.value })}
            placeholder={row.secretRef ? "OS keychain" : "value"}
            type={row.secret && !revealed.has(row.id) ? "password" : "text"}
            spellCheck={false}
            className="h-[28px] min-w-0 border-0 bg-transparent font-mono text-[11px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
          />
          <label className="flex items-center justify-center gap-1 text-[9px] text-[var(--text-faint)]">
            <input
              type="checkbox"
              checked={row.secret}
              onChange={(event) => update(row.id, { secret: event.target.checked })}
              aria-label="Secret variable"
              className="h-3 w-3 accent-[var(--accent)]"
            />
            secret
          </label>
          <button
            type="button"
            onClick={() => void toggleReveal(row)}
            aria-label={revealed.has(row.id) ? "Hide value" : "Reveal value"}
            className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-faint)] hover:text-[var(--text)]"
          >
            {revealed.has(row.id) ? <EyeOff size={11} /> : <Eye size={11} />}
          </button>
          <button
            type="button"
            onClick={() => remove(row.id)}
            aria-label="Remove variable"
            className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-faint)] hover:text-[var(--danger)]"
          >
            <Trash2 size={11} />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...rows, emptyVariableRow()])}
        className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
      >
        <Plus size={11} />
        Add variable
      </button>
    </div>
  );
}
