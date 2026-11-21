import { useEffect } from "react";

import { closeTabWithConfirm } from "@/lib/tabActions";
import { requestOpenEnvironments, requestOpenSettings } from "@/lib/uiEvents";
import { useLayoutStore } from "@/stores/layout";
import { useRequestStore } from "@/stores/request";
import { useSearchPaletteStore } from "@/stores/searchPalette";

export function focusRequestUrl(): void {
  window.requestAnimationFrame(() => {
    const editor = document.querySelector<HTMLElement>(
      '[aria-label="Request URL"]',
    );
    editor?.scrollIntoView({ block: "nearest" });
    editor?.focus();
  });
}

function cycleTab(direction: 1 | -1): void {
  const { tabs, activeTabId, activateTab } = useRequestStore.getState();
  if (tabs.length < 2) {
    return;
  }
  const current = tabs.findIndex((tab) => tab.id === activeTabId);
  const index = current === -1 ? 0 : current;
  const next = (index + direction + tabs.length) % tabs.length;
  const nextTab = tabs[next];
  if (nextTab) {
    activateTab(nextTab.id);
  }
}

function activateTabAt(position: number): void {
  const { tabs, activateTab } = useRequestStore.getState();
  const index = position === 9 ? tabs.length - 1 : position - 1;
  const tab = tabs[index];
  if (tab) {
    activateTab(tab.id);
  }
}

export function useGlobalShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) {
        return;
      }
      const key = event.key.toLowerCase();
      const palette = useSearchPaletteStore.getState();

      if (key === "k") {
        event.preventDefault();
        if (palette.open) {
          palette.closePalette();
        } else {
          palette.openPalette();
        }
        return;
      }
      if (palette.open || document.querySelector('[role="dialog"]')) {
        return;
      }

      if (key === "tab") {
        event.preventDefault();
        cycleTab(event.shiftKey ? -1 : 1);
        return;
      }
      if (/^[1-9]$/.test(key)) {
        event.preventDefault();
        activateTabAt(Number(key));
        return;
      }

      switch (key) {
        case "b": {
          event.preventDefault();
          const active = document.activeElement;
          const insideSidebar =
            active instanceof HTMLElement && Boolean(active.closest("aside"));
          const nextCollapsed = !useLayoutStore.getState().sidebarCollapsed;
          useLayoutStore.getState().toggleSidebar();
          if (insideSidebar && nextCollapsed) {
            window.setTimeout(() => {
              document
                .querySelector<HTMLElement>('[aria-label="Show sidebar"]')
                ?.focus();
            }, 0);
          }
          break;
        }
        case "n":
          event.preventDefault();
          useRequestStore.getState().newTab();
          window.setTimeout(focusRequestUrl, 0);
          break;
        case "w": {
          const activeTabId = useRequestStore.getState().activeTabId;
          if (activeTabId) {
            event.preventDefault();
            void closeTabWithConfirm(activeTabId);
          }
          break;
        }
        case "l":
          if (useRequestStore.getState().activeTabId) {
            event.preventDefault();
            focusRequestUrl();
          }
          break;
        case "e":
          event.preventDefault();
          requestOpenEnvironments();
          break;
        case ",":
          event.preventDefault();
          requestOpenSettings();
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
