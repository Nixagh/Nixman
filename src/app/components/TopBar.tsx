import { ChevronDown, PanelLeft, Search, Settings } from "lucide-react";

import { ThemeMenu } from "./ThemeMenu";

type TopBarProps = {
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
};

export function TopBar({ sidebarCollapsed, onToggleSidebar }: TopBarProps) {
  return (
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
          disabled
          aria-label="No environment"
          title="Environments arrive in M2"
          className="flex h-[28px] cursor-not-allowed items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[11px] text-[var(--text-muted)]"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--text-faint)]" />
          <span className="hidden lg:inline">No environment</span>
          <ChevronDown size={12} />
        </button>
        <ThemeMenu />
        <button
          type="button"
          disabled
          aria-label="Settings"
          title="Settings arrive in M2"
          className="flex h-[28px] w-[28px] cursor-not-allowed items-center justify-center rounded-md border border-transparent text-[var(--text-muted)]"
        >
          <Settings size={15} />
        </button>
      </div>
    </header>
  );
}
