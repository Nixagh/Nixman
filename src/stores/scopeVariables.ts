import { create } from "zustand";

type ScopeVariablesTarget = {
  collectionId: string;
  folderId: string | null;
  title: string;
};

type ScopeVariablesStore = {
  target: ScopeVariablesTarget | null;
  open: (collectionId: string, folderId: string | null, title: string) => void;
  close: () => void;
};

export const useScopeVariablesStore = create<ScopeVariablesStore>((set) => ({
  target: null,
  open: (collectionId, folderId, title) =>
    set({ target: { collectionId, folderId, title } }),
  close: () => set({ target: null }),
}));
