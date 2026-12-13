import { AlertTriangle, FileUp, PanelLeft, X } from "lucide-react";import { lazy, Suspense, useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { applyTheme, resolveTheme } from "@/lib/theme";
import { useAuthEditorStore } from "@/stores/authEditor";
import { useLayoutStore } from "@/stores/layout";
import { useLibraryStore } from "@/stores/library";
import { useRequestStore } from "@/stores/request";
import { useRunnerStore } from "@/stores/runner";
import { useScopeVariablesStore } from "@/stores/scopeVariables";
import { useScriptEditorStore } from "@/stores/scriptEditor";
import { useSearchPaletteStore } from "@/stores/searchPalette";
import { useThemeStore } from "@/stores/theme";
import { useToastStore } from "@/stores/toast";
import { useTransferStore } from "@/stores/transfer";

import { bootstrap } from "./bootstrap";
import { DialogHost } from "./components/DialogHost";
import { EmptyWorkspace } from "./components/EmptyWorkspace";
import { TransferHost } from "./components/postman/TransferHost";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { Toaster } from "./components/Toaster";
import { TopBar } from "./components/TopBar";
import { useAppInfo } from "./useAppInfo";
import { useGlobalShortcuts } from "./useGlobalShortcuts";
import { useUiStateSync } from "./useUiStateSync";

const RequestWorkspace = lazy(() =>
  import("./components/request/RequestWorkspace").then((module) => ({
    default: module.RequestWorkspace,
  })),
);

const SearchPalette = lazy(() =>
  import("./components/SearchPalette").then((module) => ({
    default: module.SearchPalette,
  })),
);

const AuthModalHost = lazy(() =>
  import("./components/auth/AuthModal").then((module) => ({
    default: module.AuthModalHost,
  })),
);

const ScopeVariablesModalHost = lazy(() =>
  import("./components/variables/ScopeVariablesModal").then((module) => ({
    default: module.ScopeVariablesModalHost,
  })),
);

const ScriptsModalHost = lazy(() =>
  import("./components/scripts/ScriptsModal").then((module) => ({
    default: module.ScriptsModalHost,
  })),
);

const RunnerScreenHost = lazy(() =>
  import("./components/RunnerScreen").then((module) => ({
    default: module.RunnerScreenHost,
  })),
);

const RunnerPlanPanelHost = lazy(() =>
  import("./components/RunnerScreen").then((module) => ({
    default: module.RunnerPlanPanelHost,
  })),
);

export function App() {
  const mode = useThemeStore((state) => state.mode);
  const sidebarCollapsed = useLayoutStore((state) => state.sidebarCollapsed);
  const toggleSidebar = useLayoutStore((state) => state.toggleSidebar);
  const requestOpen = useRequestStore((state) => state.tabs.length > 0);
  const ready = useLibraryStore((state) => state.ready);
  const paletteOpen = useSearchPaletteStore((state) => state.open);
  const authTargetOpen = useAuthEditorStore((state) => state.target !== null);
  const scopeTargetOpen = useScopeVariablesStore(
    (state) => state.target !== null,
  );
  const scriptTargetOpen = useScriptEditorStore(
    (state) => state.target !== null,
  );
  const runnerOpen = useRunnerStore((state) => state.open);
  const runnerTarget = useRunnerStore((state) => state.target);
  const error = useLibraryStore((state) => state.error);
  const clearError = useLibraryStore((state) => state.setError);
  const { info, status } = useAppInfo();
  const [draggingFile, setDraggingFile] = useState(false);

  useUiStateSync();
  useGlobalShortcuts();

  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;

    let unlisten: (() => void) | undefined;
    void getCurrentWindow()
      .onDragDropEvent((event) => {
        if (event.payload.type === "enter" || event.payload.type === "over") {
          setDraggingFile(true);
        } else if (event.payload.type === "leave") {
          setDraggingFile(false);
        } else if (event.payload.type === "drop") {
          setDraggingFile(false);
          const path = event.payload.paths.find((value) =>
            /\.(json|ya?ml)$/i.test(value),
          );
          if (path) {
            useTransferStore.getState().openImport(path);
          } else {
            useToastStore
              .getState()
              .push("Drop a Postman or OpenAPI JSON/YAML file to import", "error");
          }
        }
      })
      .then((cleanup) => {
        unlisten = cleanup;
      })
      .catch(() => undefined);
    return () => unlisten?.();
  }, []);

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

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--bg)] text-[var(--text)] transition-colors duration-[var(--motion-ui)]">
      <TopBar />

      {error ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--danger)]/30 bg-[var(--danger)]/10 px-3 py-1.5 text-[11px] text-[var(--danger)]">
          <AlertTriangle size={13} />
          <span className="selectable min-w-0 flex-1 truncate" title={error}>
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
          className={`flex h-full shrink-0 overflow-hidden transition-[width] duration-[var(--motion-pane)] ease-[var(--ease-out)] ${
            sidebarCollapsed ? "w-0" : "w-[260px] xl:w-[280px]"
          }`}
          aria-hidden={sidebarCollapsed}
          inert={sidebarCollapsed}
        >
          {runnerOpen && runnerTarget ? (
            <Suspense fallback={<WorkspaceSkeleton />}>
              <RunnerPlanPanelHost onToggleSidebar={toggleSidebar} />
            </Suspense>
          ) : (
            <Sidebar onToggleSidebar={toggleSidebar} />
          )}
        </div>

        <main className="flex min-w-0 flex-1">
          {sidebarCollapsed ? (
            <div className="flex w-8 shrink-0 flex-col items-center border-r border-[var(--border)] bg-[var(--surface)] pt-1.5">
              <button
                type="button"
                onClick={toggleSidebar}
                aria-label="Show sidebar"
                title="Show sidebar (Ctrl+B)"
                className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              >
                <PanelLeft size={15} />
              </button>
            </div>
          ) : null}
          <div className="flex min-w-0 flex-1 flex-col">
            {!ready ? (
              <WorkspaceSkeleton />
            ) : runnerTarget && runnerOpen ? (
              <Suspense fallback={<WorkspaceSkeleton />}>
                <RunnerScreenHost />
              </Suspense>
            ) : requestOpen ? (
              <Suspense fallback={<WorkspaceSkeleton />}>
                <RequestWorkspace />
              </Suspense>
            ) : (
              <EmptyWorkspace />
            )}
          </div>
        </main>
      </div>
      <StatusBar info={info} status={status} />
      <DialogHost />
      <Suspense fallback={null}>
        {authTargetOpen ? <AuthModalHost /> : null}
        {scopeTargetOpen ? <ScopeVariablesModalHost /> : null}
        {scriptTargetOpen ? <ScriptsModalHost /> : null}
      </Suspense>
      <TransferHost />
      <Suspense fallback={null}>
        {paletteOpen ? <SearchPalette /> : null}
      </Suspense>
      <Toaster />
      {draggingFile ? (
        <div className="pointer-events-none fixed inset-0 z-[90] flex items-center justify-center bg-[var(--bg)]/80 p-8 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-3 rounded-xl border-2 border-dashed border-[var(--accent)]/60 bg-[var(--surface)] px-12 py-10 shadow-[0_24px_64px_rgba(0,0,0,0.35)]">
            <FileUp size={28} className="text-[var(--accent)]" />
            <div className="text-[13px] font-medium text-[var(--text)]">
              Drop Postman, OpenAPI or Swagger file
            </div>
            <p className="text-[10px] text-[var(--text-faint)]">
              Collection v2.1/v2.0 · environment · OpenAPI 3 · Swagger 2 (JSON/YAML)
            </p>
          </div>
        </div>
      ) : null}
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
