import { create } from "zustand";

type AuthEditorTarget = {
  collectionId: string;
  folderId: string | null;
  title: string;
};

type AuthEditorState = {
  target: AuthEditorTarget | null;
  open: (collectionId: string, folderId: string | null, title: string) => void;
  close: () => void;
};

export const useAuthEditorStore = create<AuthEditorState>((set) => ({
  target: null,
  open: (collectionId, folderId, title) =>
    set({ target: { collectionId, folderId, title } }),
  close: () => set({ target: null }),
}));
