import { useEffect } from "react";

import { buildUiState } from "@/lib/uiState";
import {
  queueUiStateSave,
  rememberUiState,
  useLibraryStore,
} from "@/stores/library";
import { useRequestStore } from "@/stores/request";
import { useRunnerStore } from "@/stores/runner";

/** Debounced persistence of tabs, drafts and sidebar expansion into ui-state.json. */
export function useUiStateSync(): void {
  const ready = useLibraryStore((state) => state.ready);
  const changingApplicationData = useLibraryStore(
    (state) => state.changingApplicationData,
  );
  const expandedIds = useLibraryStore((state) => state.expandedIds);
  const tabs = useRequestStore((state) => state.tabs);
  const keychainEnabled = useLibraryStore((state) => state.settings?.keychainEnabled === true);
  const activeTabId = useRequestStore((state) => state.activeTabId);
  const runnerSelections = useRunnerStore((state) => state.selections);

  useEffect(() => {
    if (!ready || changingApplicationData) {
      return;
    }

    const payload = buildUiState(
      tabs,
      activeTabId,
      expandedIds,
      keychainEnabled,
      runnerSelections,
    );
    const stateJson = JSON.stringify(payload, null, 2);
    rememberUiState(stateJson);
    const timer = window.setTimeout(() => {
      void queueUiStateSave(stateJson).catch((error) => {
        useLibraryStore
          .getState()
          .setError(error instanceof Error ? error.message : String(error));
      });
    }, 500);

    return () => window.clearTimeout(timer);
  }, [
    ready,
    changingApplicationData,
    tabs,
    activeTabId,
    expandedIds,
    keychainEnabled,
    runnerSelections,
  ]);
}
