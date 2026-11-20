import { useEffect } from "react";

import { applyTheme, resolveTheme } from "@/lib/theme";
import { useLayoutStore } from "@/stores/layout";
import { useRequestStore } from "@/stores/request";
import { useThemeStore } from "@/stores/theme";

import { EmptyWorkspace } from "./components/EmptyWorkspace";
import { RequestWorkspace } from "./components/request/RequestWorkspace";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { Toaster } from "./components/Toaster";
import { TopBar } from "./components/TopBar";
import { useAppInfo } from "./useAppInfo";

export function App() {
  const mode = useThemeStore((state) => state.mode);
  const sidebarCollapsed = useLayoutStore((state) => state.sidebarCollapsed);
  const toggleSidebar = useLayoutStore((state) => state.toggleSidebar);
  const requestOpen = useRequestStore((state) => state.isOpen);
  const newRequest = useRequestStore((state) => state.newRequest);
  const { info, status } = useAppInfo();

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
      newRequest();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [newRequest]);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--bg)] text-[var(--text)] transition-colors duration-200">
      <TopBar sidebarCollapsed={sidebarCollapsed} onToggleSidebar={toggleSidebar} />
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
          {requestOpen ? <RequestWorkspace /> : <EmptyWorkspace />}
        </main>
      </div>
      <StatusBar info={info} status={status} />
      <Toaster />
    </div>
  );
}
