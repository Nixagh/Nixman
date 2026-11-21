import { useState } from "react";

import type { Scripts_Serialize } from "@/lib/ipc/bindings";
import { findCollection, findItem, updateFolderScripts } from "@/lib/collection";
import { useLibraryStore } from "@/stores/library";
import { useScriptEditorStore } from "@/stores/scriptEditor";
import { useToastStore } from "@/stores/toast";

import { ScriptPairEditor } from "./ScriptPairEditor";
import { Modal } from "../ui/Modal";

export function ScriptsModalHost() {
  const target = useScriptEditorStore((state) => state.target);
  if (!target) {
    return null;
  }
  return (
    <ScriptsModal
      key={`${target.collectionId}:${target.folderId ?? "root"}`}
      collectionId={target.collectionId}
      folderId={target.folderId}
      title={target.title}
    />
  );
}

function ScriptsModal({
  collectionId,
  folderId,
  title,
}: {
  collectionId: string;
  folderId: string | null;
  title: string;
}) {
  const collections = useLibraryStore((state) => state.collections);
  const updateCollection = useLibraryStore((state) => state.updateCollection);
  const close = useScriptEditorStore((state) => state.close);
  const collection = findCollection(collections, collectionId) ?? null;
  const folder =
    folderId && collection ? findItem(collection, folderId) : null;
  const savedScripts =
    folder?.type === "folder" ? folder.scripts : collection?.scripts;
  const [scripts, setScripts] = useState<Scripts_Serialize>(() => ({
    preRequest: savedScripts?.preRequest ?? "",
    tests: savedScripts?.tests ?? "",
  }));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!collection || saving) {
      return;
    }
    setSaving(true);
    const saved = await updateCollection(collection.id, (current) =>
      folderId
        ? updateFolderScripts(current, folderId, scripts)
        : { ...current, scripts },
    );
    setSaving(false);
    if (saved) {
      useToastStore.getState().push("Scripts saved", "success");
      close();
    }
  };

  return (
    <Modal
      title={title}
      onClose={close}
      widthClass="max-w-[760px]"
      zClass="z-[110]"
      footer={
        <>
          <button
            type="button"
            onClick={close}
            className="h-[28px] rounded-md border border-[var(--border)] px-3 text-[11px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={!collection || saving}
            className="h-[28px] rounded-md bg-[var(--accent)] px-3 text-[11px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save scripts"}
          </button>
        </>
      }
    >
      <div className="flex min-h-[360px] flex-col p-4">
        {collection ? (
          <ScriptPairEditor scripts={scripts} onChange={setScripts} />
        ) : (
          <p className="text-[11px] text-[var(--danger)]">
            Collection no longer exists.
          </p>
        )}
      </div>
    </Modal>
  );
}
