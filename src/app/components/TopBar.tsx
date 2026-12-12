import {
  Copy,
  Minus,
  Search,
  Settings,
  Square,
  Upload,
  X,
} from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

import brandIcon from "../../../assets/app-icon.png";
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

export function TopBar() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [windowsTitlebar] = useState(
    () =>
      "__TAURI_INTERNALS__" in window && navigator.userAgent.includes("Windows"),
  );
  const [maximized, setMaximized] = useState(false);
  const openPalette = useSearchPaletteStore((state) => state.openPalette);

  useEffect(() => {
    if (
      !("__TAURI_INTERNALS__" in window) ||
      !navigator.userAgent.includes("Windows")
    ) {
      return;
    }

    let disposed = false;
    let unlisten: (() => void) | undefined;

    const appWindow = getCurrentWindow();
    void appWindow
      .isMaximized()
      .then(setMaximized)
      .catch(() => undefined);
    void appWindow
      .onResized(() => {
        void appWindow.isMaximized().then(setMaximized).catch(() => undefined);
      })
      .then((cleanup) => {
        if (disposed) {
          cleanup();
        } else {
          unlisten = cleanup;
        }
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const toggleMaximize = () => {
    if (!windowsTitlebar || !("__TAURI_INTERNALS__" in window)) return;
    void getCurrentWindow().toggleMaximize().catch(() => undefined);
  };

  useEffect(() => {
    const openSettings = () => setSettingsOpen(true);
    window.addEventListener(UI_EVENTS.openSettings, openSettings);
    return () =>
      window.removeEventListener(UI_EVENTS.openSettings, openSettings);
  }, []);

  return (
    <>
      <header
        data-tauri-drag-region={windowsTitlebar ? "deep" : undefined}
        className="flex h-11 shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-2.5 transition-colors duration-[var(--motion-ui)]"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {windowsTitlebar ? (
            <div
              data-tauri-drag-region="deep"
              className="flex shrink-0 items-center gap-2 select-none"
            >
              <img
                src={brandIcon}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="h-[18px] w-[18px] rounded-[4px]"
              />
              <span className="truncate text-[12px] font-semibold text-[var(--text-muted)]">
                Nixman
              </span>
            </div>
          ) : null}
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
          {windowsTitlebar ? (
            <div className="ml-1 flex h-8 items-center gap-0.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
              <button
                type="button"
                onClick={() => {
                  void getCurrentWindow().minimize().catch(() => undefined);
                }}
                aria-label="Minimize window"
                title="Minimize"
                className="flex h-6 w-6 items-center justify-center rounded-[4px] border border-transparent text-[var(--text-muted)] hover:border-[var(--border)] hover:bg-[var(--surface)] hover:text-[var(--text)]"
              >
                <Minus size={12} />
              </button>
              <button
                type="button"
                onClick={toggleMaximize}
                aria-label={maximized ? "Restore window" : "Maximize window"}
                title={maximized ? "Restore" : "Maximize"}
                className="flex h-6 w-6 items-center justify-center rounded-[4px] border border-transparent text-[var(--text-muted)] hover:border-[var(--border)] hover:bg-[var(--surface)] hover:text-[var(--text)]"
              >
                {maximized ? <Copy size={11} /> : <Square size={11} />}
              </button>
              <button
                type="button"
                onClick={() => {
                  void getCurrentWindow().close().catch(() => undefined);
                }}
                aria-label="Close window"
                title="Close"
                className="flex h-6 w-6 items-center justify-center rounded-[4px] border border-transparent text-[var(--text-muted)] hover:border-[var(--danger)] hover:bg-[var(--danger)] hover:text-white"
              >
                <X size={12} />
              </button>
            </div>
          ) : null}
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
