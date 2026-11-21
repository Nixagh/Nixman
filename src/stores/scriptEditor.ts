import { create } from "zustand";

type ScriptEditorTarget = {
  collectionId: string;
  folderId: string | null;
  title: string;
};

type ScriptEditorState = {
  target: ScriptEditorTarget | null;
  open: (collectionId: string, folderId: string | null, title: string) => void;
  close: () => void;
};

export const useScriptEditorStore = create<ScriptEditorState>((set) => ({
  target: null,
  open: (collectionId, folderId, title) =>
    set({ target: { collectionId, folderId, title } }),
  close: () => set({ target: null }),
}));
