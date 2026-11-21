import { PanelLeft, Search, Settings, Upload } from "lucide-react";
import { useState } from "react";

import { useTransferStore } from "@/stores/transfer";

import { EnvironmentSwitcher } from "./environment/EnvironmentSwitcher";
import { SettingsModal } from "./SettingsModal";
import { ThemeMenu } from "./ThemeMenu";

type TopBarProps = {
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
};

export function TopBar({ sidebarCollapsed, onToggleSidebar }: TopBarProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);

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
          <div
            aria-disabled="true"
            title="Global search arrives in M6"
            className="flex h-[30px] cursor-not-allowed items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[var(--text-faint)]"
          >
            <Search size={14} />
            <span className="min-w-0 flex-1 truncate text-[12px]">
              Search collections and history
            </span>
            <kbd className="hidden lg:inline">Ctrl K</kbd>
          </div>
        </div>

        <div className="flex flex-1 items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => useTransferStore.getState().openImport()}
            aria-label="Import from Postman"
            title="Import from Postman"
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
        <SettingsModal onClose={() => setSettingsOpen(false)} />
      ) : null}
    </>
  );
}
