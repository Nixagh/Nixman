import { useState } from "react";

import type { Variable_Serialize } from "@/lib/ipc/bindings";
import {
  isDynamicVariable,
  normalizeEnvironmentColor,
  type ScopeVariable,
  type VariableScope,
} from "@/lib/variables";
import { useLibraryStore } from "@/stores/library";
import { useToastStore } from "@/stores/toast";

import { Modal } from "../ui/Modal";

export type VariableScopeOption = {
  id: string;
  kind: VariableScope;
  label: string;
  collectionId?: string;
  folderId?: string;
  environmentId?: string;
  color?: string | null;
  variables: Variable_Serialize[];
};

const scopeColor: Record<VariableScope, string> = {
  globals: "var(--var-global)",
  collection: "var(--var-collection)",
  folder: "var(--var-folder)",
  environment: "var(--var-environment)",
};

type VariableDialogProps = {
  token: string;
  existing: ScopeVariable | null;
  options: VariableScopeOption[];
  onClose: () => void;
};

function chooseOption(
  options: VariableScopeOption[],
  existing: ScopeVariable | null,
): string {
  if (existing) {
    if (existing.scope === "folder") {
      const match = options.find(
        (option) => option.kind === "folder" && option.folderId === existing.scopeId,
      );
      if (match) {
        return match.id;
      }
    }
    const byKind = options.find((option) => option.kind === existing.scope);
    if (byKind) {
      return byKind.id;
    }
  }

  return (
    options.find((option) => option.kind === "environment")?.id ??
    options.find((option) => option.kind === "collection")?.id ??
    [...options].reverse().find((option) => option.kind === "folder")?.id ??
    options[0]?.id ??
    ""
  );
}

export function VariableDialog({
  token,
  existing,
  options,
  onClose,
}: VariableDialogProps) {
  const [optionId, setOptionId] = useState(() => chooseOption(options, existing));
  const [key, setKey] = useState(token);
  const [value, setValue] = useState(existing?.value ?? "");
  const [secret, setSecret] = useState(existing?.secret ?? false);
  const [saving, setSaving] = useState(false);

  const option = options.find((item) => item.id === optionId) ?? options[0];
  const keyLocked = token !== "";

  const save = async () => {
    const trimmedKey = key.trim();
    if (!option || !trimmedKey || saving) {
      return;
    }

    setSaving(true);
    const nextValues = [...option.variables];
    const index = nextValues.findIndex((item) => item.key.trim() === trimmedKey);
    const nextValue = { key: trimmedKey, value, enabled: true, secret };
    if (index >= 0) {
      nextValues[index] = nextValue;
    } else {
      nextValues.push(nextValue);
    }

    const library = useLibraryStore.getState();
    let saved = false;

    if (option.kind === "globals") {
      saved = await library.saveGlobals(nextValues);
    } else if (option.kind === "environment" && option.environmentId) {
      const environment = library.environments.find(
        (item) => item.id === option.environmentId,
      );
      if (environment) {
        saved = await library.saveEnvironment({ ...environment, values: nextValues });
      }
    } else if (option.kind === "collection" && option.collectionId) {
      saved = await library.updateCollection(option.collectionId, (collection) => ({
        ...collection,
        variables: nextValues,
      }));
    } else if (
      option.kind === "folder" &&
      option.collectionId &&
      option.folderId
    ) {
      saved = await library.updateCollection(option.collectionId, (collection) => {
        const update = (items: typeof collection.items): boolean => {
          for (const item of items) {
            if (item.type === "folder") {
              if (item.id === option.folderId) {
                item.variables = nextValues;
                return true;
              }
              if (update(item.items)) {
                return true;
              }
            }
          }
          return false;
        };
        const next = structuredClone(collection);
        update(next.items);
        return next;
      });
    }

    setSaving(false);
    if (saved) {
      useToastStore.getState().push("Variable saved", "success");
      onClose();
    }
  };

  const changeScope = (nextId: string) => {
    setOptionId(nextId);
    const next = options.find((item) => item.id === nextId);
    const match = next?.variables.find((item) => item.key.trim() === key.trim());
    if (match) {
      setValue(match.value);
      setSecret(match.secret);
    }
  };

  return (
    <Modal
      title={existing ? `Edit {{${token}}}` : `Create {{${token || "variable"}}}`}
      onClose={onClose}
      widthClass="max-w-[440px]"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="h-[28px] rounded-md border border-[var(--border)] px-3 text-[11px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={!key.trim() || saving}
            className="h-[28px] rounded-md bg-[var(--accent)] px-3 text-[11px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <label className="flex flex-col gap-1">
          <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
            Scope
          </span>
          <select
            value={option?.id ?? ""}
            onChange={(event) => changeScope(event.target.value)}
            className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[12px] outline-none focus:border-[var(--accent)]"
          >
            {options.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
          {option ? (
            <span className="flex items-center gap-1.5 text-[10px] text-[var(--text-faint)]">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{
                  backgroundColor:
                    option.kind === "environment"
                      ? normalizeEnvironmentColor(option.color) ??
                        scopeColor.environment
                      : scopeColor[option.kind],
                }}
              />
              {option.kind}
            </span>
          ) : null}
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
            Key
          </span>
          <input
            value={key}
            onChange={(event) => setKey(event.target.value)}
            disabled={keyLocked}
            placeholder="baseUrl"
            spellCheck={false}
            className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2.5 font-mono text-[12px] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)] disabled:opacity-60"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
            Value
          </span>
          <input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            autoFocus
            placeholder="https://api.example.com"
            spellCheck={false}
            type={secret ? "password" : "text"}
            className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2.5 font-mono text-[12px] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]"
          />
        </label>

        <label className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={secret}
            onChange={(event) => setSecret(event.target.checked)}
            className="h-3 w-3 accent-[var(--accent)]"
          />
          Secret value (masked in UI)
        </label>

        {existing ? (
          <p className="text-[10px] leading-4 text-[var(--text-faint)]">
            Effective value comes from {existing.scopeLabel}. Changing the scope
            creates/updates a value in that scope.
          </p>
        ) : null}

        {isDynamicVariable(token) ? (
          <p className="text-[10px] leading-4 text-[var(--text-faint)]">
            Dynamic variables are generated when the request is sent.
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
