import { create } from "zustand";
import { persist } from "zustand/middleware";

const MIN_RATIO = 0.25;
const MAX_RATIO = 0.65;

type LayoutState = {
  sidebarCollapsed: boolean;
  responseRatio: number;
  responseResizing: boolean;
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setResponseRatio: (ratio: number) => void;
  setResponseResizing: (resizing: boolean) => void;
};

export const useLayoutStore = create<LayoutState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      responseRatio: 0.45,
      responseResizing: false,
      toggleSidebar: () =>
        set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
      setResponseRatio: (ratio) =>
        set({
          responseRatio: Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio)),
        }),
      setResponseResizing: (responseResizing) => set({ responseResizing }),
    }),
    {
      name: "nixman.layout",
      partialize: (state) => ({
        sidebarCollapsed: state.sidebarCollapsed,
        responseRatio: state.responseRatio,
      }),
    },
  ),
);
