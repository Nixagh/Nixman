import { create } from "zustand";

import type { ImportReport } from "@/lib/ipc/bindings";
import { importPostman } from "@/lib/ipc/postman";
import { useLibraryStore } from "@/stores/library";
import { useToastStore } from "@/stores/toast";

type TransferState = {
  importOpen: boolean;
  importPath: string;
  importing: boolean;
  error: string | null;
  report: ImportReport | null;
  openImport: (path?: string) => void;
  closeImport: () => void;
  setImportPath: (path: string) => void;
  runImport: (path?: string) => Promise<void>;
  closeReport: () => void;
};

export const useTransferStore = create<TransferState>((set, get) => ({
  importOpen: false,
  importPath: "",
  importing: false,
  error: null,
  report: null,

  openImport: (path = "") =>
    set({ importOpen: true, importPath: path, error: null }),

  closeImport: () =>
    set((state) => (state.importing ? state : { importOpen: false, error: null })),

  setImportPath: (importPath) => set({ importPath }),

  runImport: async (path) => {
    const target = (path ?? get().importPath).trim();
    if (!target) {
      set({ error: "Choose a collection, environment or API spec file first." });
      return;
    }
    if (get().importing) {
      return;
    }
    set({ importing: true, error: null, importPath: target });
    try {
      const report = await importPostman(target);
      await useLibraryStore.getState().refresh();
      if (report.kind === "collection") {
        const library = useLibraryStore.getState();
        library.setExpandedIds([
          ...new Set([...library.expandedIds, report.id]),
        ]);
      }
      set({ report, importOpen: false, importing: false, error: null });
      useToastStore.getState().push(`Imported ${report.name}`, "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      set({ importing: false, error: message });
      useToastStore.getState().push(message, "error");
    }
  },

  closeReport: () => set({ report: null }),
}));
