import { PanelLeft, Search, Settings, Upload } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";

import { UI_EVENTS } from "@/lib/uiEvents";
import { useSearchPaletteStore } from "@/stores/searchPalette";
import { useTransferStore } from "@/stores/transfer";

import { EnvironmentSwitcher } from "./environment/EnvironmentSwitcher";
import { ThemeMenu } from "./ThemeMenu";

const SettingsModal = lazy(() =>
  import("./SettingsModal").then((module) => ({
    default: module.SettingsModal,
  })),
);

type TopBarProps = {
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
};

export function TopBar({ sidebarCollapsed, onToggleSidebar }: TopBarProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const openPalette = useSearchPaletteStore((state) => state.openPalette);

  useEffect(() => {
    const openSettings = () => setSettingsOpen(true);
    window.addEventListener(UI_EVENTS.openSettings, openSettings);
    return () =>
      window.removeEventListener(UI_EVENTS.openSettings, openSettings);
  }, []);

  return (
    <>
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-2.5 transition-colors duration-200">
        <div className="flex flex-1 items-center">
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"}
            aria-pressed={!sidebarCollapsed}
            title={`${sidebarCollapsed ? "Show" : "Hide"} sidebar (Ctrl+B)`}
            className="flex h-[28px] w-[28px] items-center justify-center rounded-md border border-transparent text-[var(--text-muted)] transition-colors hover:border-[var(--border)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <PanelLeft size={16} />
          </button>
        </div>

        <div className="w-[min(560px,42vw)] shrink-0">
          <button
            type="button"
            onClick={() => openPalette()}
            aria-label="Search collections and history"
            title="Search collections and history (Ctrl+K)"
            className="flex h-[30px] w-full items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-left text-[var(--text-faint)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-muted)]"
          >
            <Search size={14} />
            <span className="min-w-0 flex-1 truncate text-[12px]">
              Search collections and history
            </span>
            <kbd className="hidden lg:inline">Ctrl K</kbd>
          </button>
        </div>

        <div className="flex flex-1 items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => useTransferStore.getState().openImport()}
            aria-label="Import collection or API spec"
            title="Import collection, environment or OpenAPI/Swagger spec"
            className="flex h-[28px] w-[28px] items-center justify-center rounded-md border border-transparent text-[var(--text-muted)] hover:border-[var(--border)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <Upload size={15} />
          </button>
          <EnvironmentSwitcher />
          <ThemeMenu />
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="Settings"
            title="Settings"
            className="flex h-[28px] w-[28px] items-center justify-center rounded-md border border-transparent text-[var(--text-muted)] hover:border-[var(--border)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <Settings size={15} />
          </button>
        </div>
      </header>

      {settingsOpen ? (
        <Suspense fallback={null}>
          <SettingsModal onClose={() => setSettingsOpen(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
