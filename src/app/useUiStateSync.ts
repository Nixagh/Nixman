import { useEffect } from "react";

import { saveUiState } from "@/lib/ipc/library";
import { buildUiState } from "@/lib/uiState";
import { useLibraryStore } from "@/stores/library";
import { useRequestStore } from "@/stores/request";

/** Debounced persistence of tabs, drafts and sidebar expansion into ui-state.json. */
export function useUiStateSync(): void {
  const ready = useLibraryStore((state) => state.ready);
  const expandedIds = useLibraryStore((state) => state.expandedIds);
  const tabs = useRequestStore((state) => state.tabs);
  const activeTabId = useRequestStore((state) => state.activeTabId);

  useEffect(() => {
    if (!ready) {
      return;
    }

    const payload = buildUiState(tabs, activeTabId, expandedIds);
    const timer = window.setTimeout(() => {
      void saveUiState(JSON.stringify(payload, null, 2)).catch((error) => {
        useLibraryStore
          .getState()
          .setError(error instanceof Error ? error.message : String(error));
      });
    }, 500);

    return () => window.clearTimeout(timer);
  }, [ready, tabs, activeTabId, expandedIds]);
}
