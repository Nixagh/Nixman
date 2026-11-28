import { FileUp, Plus, X } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { useRef } from "react";

import {
  createBodyRow,
  ensureBodyTrailingRow,
  type BodyEntryRow,
} from "@/lib/body";
import type { ScopeVariable } from "@/lib/variables";

import { TemplateEditor, type TemplateEditorHandle } from "../request/TemplateEditor";
import { SelectMenu } from "../ui/SelectMenu";

export function BodyEntriesEditor({
  rows,
  onChange,
  variables,
  onVariableClick,
  allowFiles,
  label,
}: {
  rows: BodyEntryRow[];
  onChange: (rows: BodyEntryRow[]) => void;
  variables: ScopeVariable[];
  onVariableClick: (token: string) => void;
  allowFiles: boolean;
  label: string;
}) {
  const keyEditors = useRef(new Map<string, TemplateEditorHandle>());
  const grid = allowFiles
    ? "grid-cols-[18px_minmax(70px,0.8fr)_minmax(150px,1.6fr)_78px_24px]"
    : "grid-cols-[18px_minmax(80px,0.9fr)_minmax(150px,1.4fr)_24px]";

  const focusTrailingRow = (next: BodyEntryRow[]) => {
    const trailing = next[next.length - 1];
    if (!trailing) {
      return;
    }
    requestAnimationFrame(() => keyEditors.current.get(trailing.id)?.focus());
  };

  const update = (id: string, patch: Partial<BodyEntryRow>) => {
    onChange(
      ensureBodyTrailingRow(
        rows.map((row) => (row.id === id ? { ...row, ...patch } : row)),
      ),
    );
  };

  const remove = (id: string) => {
    const next = rows.filter((row) => row.id !== id);
    onChange(ensureBodyTrailingRow(next.length > 0 ? next : [createBodyRow()]));
  };

  const chooseFile = async (id: string) => {
    const selected = await open({
      multiple: false,
      title: "Choose file",
    });
    if (typeof selected === "string") {
      update(id, { value: selected });
    }
  };

  return (
    <div className="rounded-md border border-[var(--border)]">
      <div
        className={`grid ${grid} items-center gap-2 border-b border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-[9px] uppercase tracking-[0.06em] text-[var(--text-faint)]`}
      >
        <span />
        <span>Key</span>
        <span>{allowFiles ? "Value / file" : "Value"}</span>
        {allowFiles ? <span>Type</span> : null}
        <span />
      </div>
      {rows.map((row, index) => (
        <div
          key={row.id}
          className={`grid ${grid} items-center gap-2 border-b border-[var(--border)] px-2 last:border-b-0 ${
            row.enabled ? "" : "opacity-55"
          }`}
        >
          <input
            type="checkbox"
            checked={row.enabled}
            onChange={(event) => update(row.id, { enabled: event.target.checked })}
            aria-label={`Enable ${label} row`}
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
            onChange={(key) => update(row.id, { key })}
            variables={variables}
            onVariableClick={onVariableClick}
            placeholder="key"
            ariaLabel={`${label} key ${index + 1}`}
            variant="compact"
            className="h-[28px] w-full overflow-hidden"
          />
          {allowFiles && row.type === "file" ? (
            <div className="flex min-w-0 items-center gap-1">
              <input
                value={row.value}
                onChange={(event) => update(row.id, { value: event.target.value })}
                placeholder="No file selected"
                spellCheck={false}
                aria-label={`${label} file ${index + 1}`}
                className="h-[28px] min-w-0 flex-1 border-0 bg-transparent px-1 font-mono text-[10px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
              />
              <button
                type="button"
                onClick={() => void chooseFile(row.id)}
                aria-label={`Choose file ${index + 1}`}
                className="flex h-[24px] shrink-0 items-center gap-1 rounded border border-[var(--border)] px-1.5 text-[9px] text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                <FileUp size={10} />
                Choose
              </button>
            </div>
          ) : (
            <TemplateEditor
              value={row.value}
              onChange={(value) => update(row.id, { value })}
              variables={variables}
              onVariableClick={onVariableClick}
              placeholder="value"
              ariaLabel={`${label} value ${index + 1}`}
              variant="compact"
              className="h-[28px] w-full overflow-hidden"
            />
          )}
          {allowFiles ? (
            <SelectMenu
              value={row.type}
              onValueChange={(type) =>
                update(row.id, {
                  type: type === "file" ? "file" : "text",
                })
              }
              options={[
                {
                  options: [
                    { value: "text", label: "Text" },
                    { value: "file", label: "File" },
                  ],
                },
              ]}
              ariaLabel={`${label} type ${index + 1}`}
              triggerClassName="h-[24px] w-[78px] rounded px-1 text-[9px] text-[var(--text-muted)]"
              contentClassName="w-[120px]"
            />
          ) : null}
          <button
            type="button"
            onClick={() => remove(row.id)}
            aria-label="Remove body row"
            className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface-2)] hover:text-[var(--danger)]"
          >
            <X size={12} />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => {
          const next = ensureBodyTrailingRow(rows);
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
