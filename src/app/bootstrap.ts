import { parseUiState } from "@/lib/uiState";
import { loadUiState } from "@/lib/ipc/library";
import { useLibraryStore } from "@/stores/library";
import { useRequestStore } from "@/stores/request";
import { useToastStore } from "@/stores/toast";

let bootPromise: Promise<void> | null = null;

export function bootstrap(): Promise<void> {
  bootPromise ??= run();
  return bootPromise;
}

async function run(): Promise<void> {
  const library = useLibraryStore.getState();
  await library.load();

  try {
    const raw = await loadUiState();
    const ui = parseUiState(raw);
    if (ui) {
      useLibraryStore.getState().setExpandedIds(ui.sidebar.expandedIds);
      useRequestStore.getState().restore(ui);
    } else {
      useLibraryStore
        .getState()
        .setExpandedIds(
          useLibraryStore
            .getState()
            .collections.map((collection) => collection.id),
        );
      if (raw) {
        useToastStore.getState().push("UI state was invalid and was ignored", "error");
      }
    }
  } catch (error) {
    useLibraryStore
      .getState()
      .setError(error instanceof Error ? error.message : String(error));
  } finally {
    useLibraryStore.getState().markReady();
  }
}
