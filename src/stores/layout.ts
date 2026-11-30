import { create } from "zustand";
import { persist } from "zustand/middleware";

export const MIN_RESPONSE_RATIO = 0.25;
const MAX_RESPONSE_RATIO = 0.65;
export const MIN_INSPECTOR_WIDTH = 240;

type LayoutState = {
  sidebarCollapsed: boolean;
  responseRatio: number;
  responseResizing: boolean;
  inspectorOpen: boolean;
  inspectorTab: "variables" | "curl";
  inspectorWidth: number;
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setResponseRatio: (ratio: number) => void;
  setResponseResizing: (resizing: boolean) => void;
  setInspectorOpen: (open: boolean) => void;
  setInspectorTab: (tab: "variables" | "curl") => void;
  setInspectorWidth: (width: number) => void;
};

export const useLayoutStore = create<LayoutState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      responseRatio: 0.45,
      responseResizing: false,
      inspectorOpen: false,
      inspectorTab: "variables",
      inspectorWidth: 300,
      toggleSidebar: () =>
        set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
      setResponseRatio: (ratio) =>
        set({
          responseRatio: Math.min(MAX_RESPONSE_RATIO, Math.max(MIN_RESPONSE_RATIO, ratio)),
        }),
      setResponseResizing: (responseResizing) => set({ responseResizing }),
      setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
      setInspectorTab: (inspectorTab) => set({ inspectorTab, inspectorOpen: true }),
      setInspectorWidth: (width) =>
        set({ inspectorWidth: Math.min(520, Math.max(MIN_INSPECTOR_WIDTH, width)) }),
    }),
    {
      name: "nixman.layout",
      partialize: (state) => ({
        sidebarCollapsed: state.sidebarCollapsed,
        responseRatio: state.responseRatio,
        inspectorOpen: state.inspectorOpen,
        inspectorTab: state.inspectorTab,
        inspectorWidth: state.inspectorWidth,
      }),
    },
  ),
);
