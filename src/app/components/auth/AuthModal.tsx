import { useState } from "react";

import { authFromSaved, authToPayload, type AuthDraft } from "@/lib/auth";
import { findCollection, findItem, updateFolderAuth } from "@/lib/collection";
import { useAuthEditorStore } from "@/stores/authEditor";
import { useLibraryStore } from "@/stores/library";
import { useToastStore } from "@/stores/toast";

import { AuthForm } from "./AuthForm";
import { Modal } from "../ui/Modal";

export function AuthModalHost() {
  const target = useAuthEditorStore((state) => state.target);
  if (!target) {
    return null;
  }
  return (
    <AuthModal
      key={`${target.collectionId}:${target.folderId ?? "root"}`}
      collectionId={target.collectionId}
      folderId={target.folderId}
      title={target.title}
    />
  );
}

function AuthModal({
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
  const close = useAuthEditorStore((state) => state.close);
  const collection =
    findCollection(collections, collectionId) ?? null;
  const folder =
    folderId && collection ? findItem(collection, folderId) : null;
  const savedAuth =
    folder?.type === "folder"
      ? folder.auth
      : collection?.auth;
  const [auth, setAuth] = useState<AuthDraft>(() =>
    authFromSaved(savedAuth),
  );
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!collection || saving) {
      return;
    }
    setSaving(true);
    const payload = authToPayload(auth);
    const saved = await updateCollection(collection.id, (current) =>
      folderId ? updateFolderAuth(current, folderId, payload) : { ...current, auth: payload },
    );
    setSaving(false);
    if (saved) {
      useToastStore.getState().push("Auth saved", "success");
      close();
    }
  };

  return (
    <Modal
      title={title}
      onClose={close}
      widthClass="max-w-[440px]"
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
            {saving ? "Saving…" : "Save auth"}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <p className="text-[10px] leading-4 text-[var(--text-faint)]">
          Requests inherit this auth unless a nearer folder or the request
          overrides it.
        </p>
        {collection ? (
          <AuthForm value={auth} onChange={setAuth} />
        ) : (
          <p className="text-[11px] text-[var(--danger)]">
            Collection no longer exists.
          </p>
        )}
      </div>
    </Modal>
  );
}
