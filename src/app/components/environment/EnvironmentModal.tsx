import { Copy, Download, Eye, EyeOff, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import type {
  Environment_Serialize,
  Variable_Serialize,
} from "@/lib/ipc/bindings";
import { newId } from "@/lib/id";
import { exportEnvironmentToPostman } from "@/lib/postman";
import { normalizeEnvironmentColor } from "@/lib/variables";
import { useDialogStore } from "@/stores/dialog";
import { useLibraryStore } from "@/stores/library";
import { useToastStore } from "@/stores/toast";

import { Modal } from "../ui/Modal";

type VariableRow = Variable_Serialize & { id: string };

const ENVIRONMENT_COLORS = [
  "#16a34a",
  "#0891b2",
  "#2563eb",
  "#7c3aed",
  "#db2777",
  "#dc2626",
  "#d97706",
  "#64748b",
];

function rowsFrom(values: Variable_Serialize[]): VariableRow[] {
  const rows = values.map((value) => ({ ...value, id: newId() }));
  if (rows.length === 0 || rows[rows.length - 1]?.key || rows[rows.length - 1]?.value) {
    rows.push(emptyRow());
  }
  return rows;
}

function emptyRow(): VariableRow {
  return { id: newId(), key: "", value: "", enabled: true, secret: false };
}

function valuesFrom(rows: VariableRow[]): Variable_Serialize[] {
  return rows
    .filter((row) => row.key.trim() !== "")
    .map((row) => ({
      key: row.key.trim(),
      value: row.value,
      enabled: row.enabled,
      secret: row.secret,
    }));
}

type EnvironmentModalProps = { onClose: () => void };

export function EnvironmentModal({ onClose }: EnvironmentModalProps) {
  const environments = useLibraryStore((state) => state.environments);
  const globals = useLibraryStore((state) => state.globals);
  const activeEnvironmentId = useLibraryStore(
    (state) => state.activeEnvironmentId,
  );
  const [selectedId, setSelectedId] = useState(
    activeEnvironmentId ?? environments[0]?.id ?? "globals",
  );

  const selected =
    selectedId === "globals"
      ? null
      : environments.find((environment) => environment.id === selectedId) ??
        environments[0] ??
        null;

  const createEnvironment = async () => {
    const name = await useDialogStore.getState().prompt({
      title: "New environment",
      label: "Environment name",
      initialValue: "New environment",
      confirmLabel: "Create",
    });
    if (!name?.trim()) {
      return;
    }
    const created = await useLibraryStore
      .getState()
      .createEnvironment(name.trim());
    if (created) {
      setSelectedId(created.id);
    }
  };

  return (
    <Modal
      title="Environments"
      onClose={onClose}
      widthClass="max-w-[820px]"
    >
      <div className="flex h-[480px]">
        <aside className="flex w-[210px] shrink-0 flex-col border-r border-[var(--border)]">
          <div className="border-b border-[var(--border)] px-2 py-2">
            <button
              type="button"
              onClick={() => void createEnvironment()}
              className="flex h-[26px] w-full items-center justify-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-2)] text-[11px] text-[var(--text-muted)] hover:text-[var(--text)]"
            >
              <Plus size={12} />
              New environment
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-1">
            <button
              type="button"
              onClick={() => setSelectedId("globals")}
              className={`flex h-[28px] w-full items-center rounded px-2 text-left text-[11px] ${
                selectedId === "globals"
                  ? "bg-[var(--surface-2)] text-[var(--text)]"
                  : "text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              }`}
            >
              Globals
            </button>
            {environments.map((environment) => (
              <button
                key={environment.id}
                type="button"
                onClick={() => setSelectedId(environment.id)}
                className={`flex h-[28px] w-full items-center gap-1.5 rounded px-2 text-left text-[11px] ${
                  selected?.id === environment.id
                    ? "bg-[var(--surface-2)] text-[var(--text)]"
                    : "text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                }`}
              >
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{
                    backgroundColor:
                      normalizeEnvironmentColor(environment.color) ??
                      "var(--var-environment)",
                  }}
                />
                <span className="min-w-0 flex-1 truncate">{environment.name}</span>
                {activeEnvironmentId === environment.id ? (
                  <span className="rounded-full border border-[var(--success)]/40 px-1 text-[8px] text-[var(--success)]">
                    active
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          {selectedId === "globals" ? (
            <GlobalsEditor key="globals" initial={globals} />
          ) : selected ? (
            <EnvironmentEditor
              key={selected.id}
              environment={selected}
              active={activeEnvironmentId === selected.id}
              onDeleted={() => setSelectedId("globals")}
              onDuplicated={(id) => setSelectedId(id)}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-[11px] text-[var(--text-faint)]">
              Create an environment to get started
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

function EnvironmentEditor({
  environment,
  active,
  onDeleted,
  onDuplicated,
}: {
  environment: Environment_Serialize;
  active: boolean;
  onDeleted: () => void;
  onDuplicated: (id: string) => void;
}) {
  const [name, setName] = useState(environment.name);
  const [color, setColor] = useState<string | null>(
    () => normalizeEnvironmentColor(environment.color) ?? null,
  );
  const [rows, setRows] = useState<VariableRow[]>(() => rowsFrom(environment.values));
  const [saving, setSaving] = useState(false);
  const saveEnvironment = useLibraryStore((state) => state.saveEnvironment);
  const duplicateEnvironment = useLibraryStore(
    (state) => state.duplicateEnvironment,
  );
  const activateEnvironment = useLibraryStore((state) => state.activateEnvironment);
  const deleteEnvironment = useLibraryStore((state) => state.deleteEnvironment);

  const save = async () => {
    if (!name.trim() || saving) {
      return;
    }
    setSaving(true);
    const saved = await saveEnvironment({
      ...environment,
      name: name.trim(),
      color,
      values: valuesFrom(rows),
    });
    setSaving(false);
    if (saved) {
      useToastStore.getState().push("Environment saved", "success");
    }
  };

  const remove = async () => {
    const confirmed = await useDialogStore.getState().confirm({
      title: "Delete environment?",
      message: `"${environment.name}" will be deleted.`,
      confirmLabel: "Delete",
    });
    if (!confirmed) {
      return;
    }
    const deleted = await deleteEnvironment(environment.id);
    if (deleted) {
      onDeleted();
    }
  };

  const duplicate = async () => {
    const copy = await duplicateEnvironment(environment.id);
    if (copy) {
      useToastStore.getState().push("Environment duplicated", "success");
      onDuplicated(copy.id);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-label="Environment name"
          className="h-[28px] min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[12px] outline-none focus:border-[var(--accent)]"
        />
        {active ? (
          <span className="rounded-full border border-[var(--success)]/40 bg-[var(--success)]/10 px-2 py-0.5 text-[9px] text-[var(--success)]">
            Active
          </span>
        ) : (
          <button
            type="button"
            onClick={() => void activateEnvironment(environment.id)}
            className="h-[24px] rounded-md border border-[var(--border)] px-2 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            Set active
          </button>
        )}
        <button
          type="button"
          onClick={() => void exportEnvironmentToPostman(environment)}
          aria-label="Export environment"
          title="Export saved environment to Postman"
          className="flex h-[24px] w-[24px] items-center justify-center rounded text-[var(--text-faint)] hover:text-[var(--text)]"
        >
          <Download size={12} />
        </button>
        <button
          type="button"
          onClick={() => void duplicate()}
          aria-label="Duplicate environment"
          title="Duplicate environment"
          className="flex h-[24px] w-[24px] items-center justify-center rounded text-[var(--text-faint)] hover:text-[var(--text)]"
        >
          <Copy size={12} />
        </button>
        <button
          type="button"
          onClick={() => void remove()}
          aria-label="Delete environment"
          className="flex h-[24px] w-[24px] items-center justify-center rounded text-[var(--text-faint)] hover:text-[var(--danger)]"
        >
          <Trash2 size={12} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-3">
        <div className="mb-3 flex flex-wrap items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-2)]/50 px-2.5 py-2">
          <span className="mr-1 text-[9px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
            Token color
          </span>
          {ENVIRONMENT_COLORS.map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setColor(value)}
              aria-label={`Use color ${value}`}
              aria-pressed={color === value}
              title={value}
              className={`h-4 w-4 rounded-full border border-black/10 transition-transform hover:scale-110 ${
                color === value
                  ? "ring-2 ring-[var(--text)] ring-offset-2 ring-offset-[var(--surface-2)]"
                  : ""
              }`}
              style={{ backgroundColor: value }}
            />
          ))}
          <label
            className="relative ml-1 flex h-5 items-center gap-1.5 rounded px-1 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)]"
            title="Custom color"
          >
            <input
              type="color"
              value={color ?? "#16a34a"}
              onChange={(event) => setColor(event.target.value)}
              aria-label="Custom environment color"
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
            <span
              className="h-4 w-4 rounded-full border border-[var(--border-strong)]"
              style={{
                backgroundColor:
                  color && !ENVIRONMENT_COLORS.includes(color)
                    ? color
                    : "conic-gradient(from 0deg, #ef4444, #f59e0b, #22c55e, #3b82f6, #a855f7, #ef4444)",
              }}
            />
            Custom
          </label>
          {color ? (
            <button
              type="button"
              onClick={() => setColor(null)}
              className="ml-auto rounded px-1.5 py-0.5 text-[10px] text-[var(--text-faint)] hover:bg-[var(--surface)] hover:text-[var(--text)]"
            >
              Clear
            </button>
          ) : null}
        </div>
        <VariableTable rows={rows} onChange={setRows} />
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-3 py-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="h-[28px] rounded-md bg-[var(--accent)] px-3 text-[11px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save environment"}
        </button>
      </div>
    </div>
  );
}

function GlobalsEditor({ initial }: { initial: Variable_Serialize[] }) {
  const [rows, setRows] = useState<VariableRow[]>(() => rowsFrom(initial));
  const [saving, setSaving] = useState(false);
  const saveGlobals = useLibraryStore((state) => state.saveGlobals);

  const save = async () => {
    setSaving(true);
    const saved = await saveGlobals(valuesFrom(rows));
    setSaving(false);
    if (saved) {
      useToastStore.getState().push("Globals saved", "success");
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-[var(--border)] px-3 py-2 text-[12px] font-medium">
        Globals
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        <p className="mb-2 text-[10px] text-[var(--text-faint)]">
          Globals have the lowest priority behind collection and environment variables.
        </p>
        <VariableTable rows={rows} onChange={setRows} />
      </div>
      <div className="flex items-center justify-end border-t border-[var(--border)] px-3 py-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="h-[28px] rounded-md bg-[var(--accent)] px-3 text-[11px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save globals"}
        </button>
      </div>
    </div>
  );
}

function VariableTable({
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
      !last || last.key !== "" || last.value !== "" ? [...next, emptyRow()] : next,
    );
  };

  const remove = (id: string) => {
    const next = rows.filter((row) => row.id !== id);
    onChange(next.length > 0 ? next : [emptyRow()]);
  };

  const toggleReveal = (id: string) => {
    setRevealed((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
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
            placeholder="value"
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
            onClick={() => toggleReveal(row.id)}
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
        onClick={() => onChange([...rows, emptyRow()])}
        className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
      >
        <Plus size={11} />
        Add variable
      </button>
    </div>
  );
}
