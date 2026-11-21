import { useState } from "react";

import {
  findItem,
  updateCollectionVariables,
  updateFolderVariables,
} from "@/lib/collection";
import type { Collection_Serialize as Collection } from "@/lib/ipc/bindings";
import {
  variableRowsFrom,
  variablesFromRows,
  type VariableRow,
} from "@/lib/variableRows";
import { useLibraryStore } from "@/stores/library";
import { useScopeVariablesStore } from "@/stores/scopeVariables";
import { useToastStore } from "@/stores/toast";

import { Modal } from "../ui/Modal";
import { VariableTable } from "./VariableTable";

export function ScopeVariablesModalHost() {
  const target = useScopeVariablesStore((state) => state.target);
  const close = useScopeVariablesStore((state) => state.close);
  const collections = useLibraryStore((state) => state.collections);

  if (!target) {
    return null;
  }

  const collection = collections.find(
    (item) => item.id === target.collectionId,
  );
  if (!collection) {
    return null;
  }

  return (
    <ScopeVariablesEditor
      key={`${target.collectionId}-${target.folderId ?? "root"}`}
      collection={collection}
      folderId={target.folderId}
      title={target.title}
      onClose={close}
    />
  );
}

function ScopeVariablesEditor({
  collection,
  folderId,
  title,
  onClose,
}: {
  collection: Collection;
  folderId: string | null;
  title: string;
  onClose: () => void;
}) {
  const initial = folderId
    ? (() => {
        const item = findItem(collection, folderId);
        return item?.type === "folder" ? item.variables : [];
      })()
    : collection.variables;

  const [rows, setRows] = useState<VariableRow[]>(() => variableRowsFrom(initial));
  const [saving, setSaving] = useState(false);
  const updateCollection = useLibraryStore((state) => state.updateCollection);

  const save = async () => {
    if (saving) {
      return;
    }
    setSaving(true);
    const variables = variablesFromRows(rows);
    const saved = await updateCollection(collection.id, (current) =>
      folderId
        ? updateFolderVariables(current, folderId, variables)
        : updateCollectionVariables(current, variables),
    );
    setSaving(false);
    if (saved) {
      useToastStore.getState().push("Variables saved", "success");
      onClose();
    }
  };

  return (
    <Modal
      title={title}
      onClose={onClose}
      widthClass="max-w-[680px]"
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
            disabled={saving}
            className="h-[28px] rounded-md bg-[var(--accent)] px-3 text-[11px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save variables"}
          </button>
        </>
      }
    >
      <div className="p-4">
        <p className="mb-3 text-[10px] leading-4 text-[var(--text-faint)]">
          Priority: globals → collection → folders (outer to inner) → environment.
        </p>
        <VariableTable rows={rows} onChange={setRows} />
      </div>
    </Modal>
  );
}
