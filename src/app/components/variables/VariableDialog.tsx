import { useState } from "react";

import { canEditComposite, detectCompositeKind } from "@/lib/compositeValue";
import type { Variable_Serialize } from "@/lib/ipc/bindings";
import {
  isDynamicVariable,
  type ScopeVariable,
  type VariableScope,
} from "@/lib/variables";
import { useLibraryStore } from "@/stores/library";
import { useToastStore } from "@/stores/toast";
import { revealSecret } from "@/lib/ipc/secrets";

import { Modal } from "../ui/Modal";
import { CompositeFieldsModal } from "./CompositeFieldsModal";
import { VariableScopeTree } from "./VariableScopeTree";

export type VariableScopeOption = {
  id: string;
  kind: VariableScope;
  label: string;
  collectionId?: string;
  folderId?: string;
  parentFolderId?: string;
  environmentId?: string;
  color?: string | null;
  variables: Variable_Serialize[];
};

type VariableDialogProps = {
  token: string;
  existing: ScopeVariable | null;
  options: VariableScopeOption[];
  variables?: ScopeVariable[];
  /** Seeds the value field when the dialog opens for a brand new variable. */
  initialValue?: string;
  /** A token typed by the caller names an existing variable, so it stays fixed. */
  lockKey?: boolean;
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
  variables = [],
  initialValue,
  lockKey = true,
  onClose,
}: VariableDialogProps) {
  const [optionId, setOptionId] = useState(() => chooseOption(options, existing));
  const [key, setKey] = useState(token);
  const [value, setValue] = useState(existing?.value ?? initialValue ?? "");
  const [secret, setSecret] = useState(existing?.secret ?? false);
  const [saving, setSaving] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [fieldsOpen, setFieldsOpen] = useState(false);

  const option = options.find((item) => item.id === optionId) ?? options[0];
  const selectedVariable = option?.variables.find(
    (item) => item.key.trim() === key.trim(),
  );
  const secretRef = selectedVariable?.secretRef ?? existing?.secretRef ?? null;
  const keyLocked = lockKey && token !== "";

  const save = async () => {
    const trimmedKey = key.trim();
    if (!option || !trimmedKey || saving) {
      return;
    }

    setSaving(true);
    const nextValues = [...option.variables];
    const index = nextValues.findIndex((item) => item.key.trim() === trimmedKey);
    const nextValue = {
      key: trimmedKey,
      value,
      enabled: true,
      secret,
      ...(index >= 0 && secretRef ? { secretRef } : {}),
    };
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

  const reveal = async () => {
    if (!secretRef || revealing) {
      return;
    }
    setRevealing(true);
    try {
      setValue(await revealSecret(secretRef));
    } catch (error) {
      useToastStore.getState().push(error instanceof Error ? error.message : String(error), "error");
    } finally {
      setRevealing(false);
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
      title={existing ? `Edit {{${token}}}` : `Create {{${key || "variable"}}}`}
      onClose={onClose}
      widthClass="max-w-[520px]"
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
        <div className="flex flex-col gap-1">
          <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
            Scope
          </span>
          <VariableScopeTree
            key={option?.id ?? ""}
            options={options}
            value={option?.id ?? ""}
            onChange={changeScope}
          />
        </div>

        <label className="flex flex-col gap-1">
          <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
            Key
          </span>
          <input
            value={key}
            onChange={(event) => setKey(event.target.value)}
            disabled={keyLocked}
            aria-label="Variable key"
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
            aria-label="Variable value"
            placeholder={secretRef ? "Stored in OS keychain" : "https://api.example.com"}
            spellCheck={false}
            type={secret ? "password" : "text"}
            className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2.5 font-mono text-[12px] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]"
          />
        </label>

        {canEditComposite(key, value) ? (
          <button
            type="button"
            onClick={() => setFieldsOpen(true)}
            className="h-[28px] self-start rounded-md border border-[var(--border)] px-2.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            Break into fields…
          </button>
        ) : null}

        {secretRef ? (
          <button
            type="button"
            onClick={() => void reveal()}
            disabled={revealing}
            className="h-[28px] self-start rounded-md border border-[var(--border)] px-2.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-50"
          >
            {revealing ? "Revealing…" : "Reveal OS keychain secret"}
          </button>
        ) : null}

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

        {fieldsOpen ? (
          <CompositeFieldsModal
            title={`Edit fields · ${key || "variable"}`}
            source={value}
            kind={detectCompositeKind(key, value) ?? "cookie"}
            variables={variables}
            zClass="z-[110]"
            onApply={(next) => {
              setValue(next);
              setFieldsOpen(false);
            }}
            onClose={() => setFieldsOpen(false)}
          />
        ) : null}
      </div>
    </Modal>
  );
}
