import { useDialogStore } from "@/stores/dialog";
import { useRequestStore } from "@/stores/request";

export async function closeTabWithConfirm(tabId: string): Promise<void> {
  const tab = useRequestStore
    .getState()
    .tabs.find((value) => value.id === tabId);
  if (!tab) {
    return;
  }
  if (tab.dirty || !tab.requestId) {
    const confirmed = await useDialogStore.getState().confirm({
      title: "Close tab?",
      message: "This tab has unsaved changes. Closing it will discard the draft.",
      confirmLabel: "Close tab",
    });
    if (!confirmed) {
      return;
    }
  }
  useRequestStore.getState().closeTab(tabId);
}
