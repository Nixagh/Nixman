import { AlertTriangle, X } from "lucide-react";
import { useEffect } from "react";

import { applyTheme, resolveTheme } from "@/lib/theme";
import { useLayoutStore } from "@/stores/layout";
import { useLibraryStore } from "@/stores/library";
import { useRequestStore } from "@/stores/request";
import { useThemeStore } from "@/stores/theme";

import { bootstrap } from "./bootstrap";
import { AuthModalHost } from "./components/auth/AuthModal";
import { DialogHost } from "./components/DialogHost";
import { EmptyWorkspace } from "./components/EmptyWorkspace";
import { RequestWorkspace } from "./components/request/RequestWorkspace";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { Toaster } from "./components/Toaster";
import { TopBar } from "./components/TopBar";
import { ScopeVariablesModalHost } from "./components/variables/ScopeVariablesModal";
import { useAppInfo } from "./useAppInfo";
import { useUiStateSync } from "./useUiStateSync";

export function App() {
  const mode = useThemeStore((state) => state.mode);
  const sidebarCollapsed = useLayoutStore((state) => state.sidebarCollapsed);
  const toggleSidebar = useLayoutStore((state) => state.toggleSidebar);
  const requestOpen = useRequestStore((state) => state.tabs.length > 0);
  const newTab = useRequestStore((state) => state.newTab);
  const ready = useLibraryStore((state) => state.ready);
  const error = useLibraryStore((state) => state.error);
  const clearError = useLibraryStore((state) => state.setError);
  const { info, status } = useAppInfo();

  useUiStateSync();

  useEffect(() => {
    void bootstrap();
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => applyTheme(resolveTheme(mode, media.matches));

    apply();

    if (mode !== "system") {
      return;
    }

    const onChange = () => apply();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [mode]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "b") {
        return;
      }
      event.preventDefault();
      toggleSidebar();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleSidebar]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "n") {
        return;
      }
      event.preventDefault();
      newTab();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [newTab]);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--bg)] text-[var(--text)] transition-colors duration-200">
      <TopBar sidebarCollapsed={sidebarCollapsed} onToggleSidebar={toggleSidebar} />

      {error ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--danger)]/30 bg-[var(--danger)]/10 px-3 py-1.5 text-[11px] text-[var(--danger)]">
          <AlertTriangle size={13} />
          <span className="min-w-0 flex-1 truncate" title={error}>
            {error}
          </span>
          <button
            type="button"
            onClick={() => clearError(null)}
            aria-label="Dismiss error"
            className="flex h-5 w-5 items-center justify-center rounded hover:bg-[var(--danger)]/10"
          >
            <X size={12} />
          </button>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1">
        <div
          className={`flex h-full shrink-0 overflow-hidden transition-[width] duration-200 ease-out ${
            sidebarCollapsed ? "w-0" : "w-[260px] xl:w-[280px]"
          }`}
          aria-hidden={sidebarCollapsed}
          inert={sidebarCollapsed}
        >
          <Sidebar />
        </div>
        <main className="flex min-w-0 flex-1 flex-col">
          {!ready ? (
            <WorkspaceSkeleton />
          ) : requestOpen ? (
            <RequestWorkspace />
          ) : (
            <EmptyWorkspace />
          )}
        </main>
      </div>
      <StatusBar info={info} status={status} />
      <DialogHost />
      <ScopeVariablesModalHost />
      <AuthModalHost />
      <Toaster />
    </div>
  );
}

function WorkspaceSkeleton() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 text-[11px] text-[var(--text-faint)]">
      <div className="h-3 w-44 animate-pulse rounded bg-[var(--surface-2)]" />
      <div className="h-3 w-64 animate-pulse rounded bg-[var(--surface-2)]" />
      <div className="h-3 w-36 animate-pulse rounded bg-[var(--surface-2)]" />
      <span className="mt-2">Loading workspace…</span>
    </div>
  );
}
