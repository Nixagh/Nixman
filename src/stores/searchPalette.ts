import { create } from "zustand";

type SearchPaletteState = {
  open: boolean;
  openPalette: () => void;
  closePalette: () => void;
};

export const useSearchPaletteStore = create<SearchPaletteState>((set) => ({
  open: false,
  openPalette: () => set({ open: true }),
  closePalette: () => set({ open: false }),
}));
