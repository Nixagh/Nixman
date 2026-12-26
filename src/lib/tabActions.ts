import { useDialogStore } from "@/stores/dialog";
import { useGrpcStore } from "@/stores/grpc";
import { useRequestStore, type RequestTabState } from "@/stores/request";
import { useWebSocketStore } from "@/stores/websocket";

function tabRisk(tabs: RequestTabState[]): {
  unsaved: number;
  running: number;
} {
  return {
    unsaved: tabs.filter((tab) => tab.dirty || !tab.requestId).length,
    running: tabs.filter((tab) => {
      if (tab.activeRequestId) {
        return true;
      }
      if (tab.draft.protocol === "websocket") {
        const phase = useWebSocketStore.getState().sessions[tab.id]?.phase;
        return phase === "open" || phase === "connecting";
      }
      if (tab.draft.protocol === "grpc") {
        const phase = useGrpcStore.getState().calls[tab.id]?.phase;
        return phase === "invoking" || phase === "streaming";
      }
      return false;
    }).length,
  };
}

function riskMessage(tabs: RequestTabState[]): string | null {
  const { unsaved, running } = tabRisk(tabs);
  if (unsaved === 0 && running === 0) {
    return null;
  }
  const parts: string[] = [];
  if (unsaved > 0) {
    parts.push(`${unsaved} unsaved tab${unsaved === 1 ? "" : "s"}`);
  }
  if (running > 0) {
    parts.push(
      `${running} request${running === 1 ? " is" : "s are"} still running and will be cancelled`,
    );
  }
  return `${parts.join(". ")}. This cannot be undone.`;
}

export async function closeTabWithConfirm(tabId: string): Promise<void> {
  const tab = useRequestStore
    .getState()
    .tabs.find((value) => value.id === tabId);
  if (!tab) {
    return;
  }
  const message = riskMessage([tab]) ?? "Close this tab?";
  const runningGrpc =
    tab.draft.protocol === "grpc" &&
    ["invoking", "streaming"].includes(useGrpcStore.getState().calls[tab.id]?.phase ?? "");
  if (
    tab.dirty ||
    !tab.requestId ||
    tab.activeRequestId ||
    runningGrpc ||
    (tab.draft.protocol === "websocket" &&
      ["open", "connecting"].includes(
        useWebSocketStore.getState().sessions[tab.id]?.phase ?? "",
      ))
  ) {
    const confirmed = await useDialogStore.getState().confirm({
      title: "Close tab?",
      message,
      confirmLabel: "Close tab",
    });
    if (!confirmed) {
      return;
    }
  }
  useRequestStore.getState().closeTab(tabId);
}

export async function closeOtherTabsWithConfirm(keepId: string): Promise<void> {
  const tabs = useRequestStore
    .getState()
    .tabs.filter((tab) => tab.id !== keepId);
  if (tabs.length === 0) {
    return;
  }
  const message = riskMessage(tabs);
  if (message) {
    const confirmed = await useDialogStore.getState().confirm({
      title: "Close other tabs?",
      message,
      confirmLabel: "Close other tabs",
    });
    if (!confirmed) {
      return;
    }
  }
  useRequestStore.getState().closeOtherTabs(keepId);
}

export async function closeAllTabsWithConfirm(): Promise<void> {
  const tabs = useRequestStore.getState().tabs;
  if (tabs.length === 0) {
    return;
  }
  const message = riskMessage(tabs);
  if (message) {
    const confirmed = await useDialogStore.getState().confirm({
      title: "Close all tabs?",
      message,
      confirmLabel: "Close all tabs",
    });
    if (!confirmed) {
      return;
    }
  }
  useRequestStore.getState().closeAllTabs();
}

export function forceCloseTab(tabId: string): void {
  useRequestStore.getState().closeTab(tabId);
}
