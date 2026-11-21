import { useMemo, useState } from "react";

import { listFolders } from "@/lib/collection";
import type { Collection_Serialize } from "@/lib/ipc/bindings";
import { useDialogStore } from "@/stores/dialog";
import { useLibraryStore } from "@/stores/library";
import { useRequestStore } from "@/stores/request";

import { Modal } from "../ui/Modal";

type SaveRequestDialogProps = {
  initialName: string;
  initialCollectionId: string | null;
  collections: Collection_Serialize[];
  onClose: () => void;
};

export function SaveRequestDialog({
  initialName,
  initialCollectionId,
  collections,
  onClose,
}: SaveRequestDialogProps) {
  const saveNewActive = useRequestStore((state) => state.saveNewActive);
  const createCollection = useLibraryStore((state) => state.createCollection);
  const [name, setName] = useState(initialName);
  const [collectionId, setCollectionId] = useState(
    initialCollectionId ?? collections[0]?.id ?? "",
  );
  const [folderId, setFolderId] = useState("");
  const [saving, setSaving] = useState(false);

  const collection = collections.find((item) => item.id === collectionId);
  const folders = useMemo(
    () => (collection ? listFolders(collection) : []),
    [collection],
  );

  const submit = async () => {
    if (!collectionId || !name.trim() || saving) {
      return;
    }
    setSaving(true);
    const saved = await saveNewActive({
      collectionId,
      folderId: folderId || null,
      name,
    });
    setSaving(false);
    if (saved) {
      onClose();
    }
  };

  const createNewCollection = async () => {
    const name = await useDialogStore.getState().prompt({
      title: "New collection",
      label: "Collection name",
      initialValue: "My API",
      confirmLabel: "Create",
    });
    if (!name?.trim()) {
      return;
    }
    const created = await createCollection(name.trim());
    if (created) {
      setCollectionId(created.id);
      setFolderId("");
    }
  };

  return (
    <Modal
      title="Save request"
      onClose={onClose}
      widthClass="max-w-[460px]"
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
            onClick={() => void submit()}
            disabled={!collectionId || !name.trim() || saving}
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
            Request name
          </span>
          <input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void submit();
              }
            }}
            className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2.5 text-[12px] outline-none focus:border-[var(--accent)]"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
            Collection
          </span>
          <select
            value={collectionId}
            onChange={(event) => {
              setCollectionId(event.target.value);
              setFolderId("");
            }}
            className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[12px] outline-none focus:border-[var(--accent)]"
          >
            {collections.length === 0 ? <option value="">No collections</option> : null}
            {collections.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
            Folder
          </span>
          <select
            value={folderId}
            onChange={(event) => setFolderId(event.target.value)}
            disabled={!collection}
            className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[12px] outline-none focus:border-[var(--accent)]"
          >
            <option value="">Collection root</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.label}
              </option>
            ))}
          </select>
        </label>

        {collections.length === 0 ? (
          <button
            type="button"
            onClick={() => void createNewCollection()}
            className="mt-1 h-[28px] self-start rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-3 text-[11px] text-[var(--text)] hover:bg-[var(--accent)]/15"
          >
            Create a collection
          </button>
        ) : null}
      </div>
    </Modal>
  );
}
