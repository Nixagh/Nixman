import { create } from "zustand";

import { newId } from "@/lib/id";

type PromptDialog = {
  id: string;
  kind: "prompt";
  title: string;
  label: string;
  value: string;
  confirmLabel: string;
  resolve: (value: string | null) => void;
};

type ConfirmDialog = {
  id: string;
  kind: "confirm";
  title: string;
  message: string;
  confirmLabel: string;
  resolve: (value: boolean) => void;
};

export type DialogState = PromptDialog | ConfirmDialog;

type DialogStore = {
  dialog: DialogState | null;
  prompt: (options: {
    title: string;
    label?: string;
    initialValue?: string;
    confirmLabel?: string;
  }) => Promise<string | null>;
  confirm: (options: {
    title: string;
    message: string;
    confirmLabel?: string;
  }) => Promise<boolean>;
  setPromptValue: (value: string) => void;
  submitPrompt: () => void;
  resolveConfirm: (value: boolean) => void;
  cancel: () => void;
};

export const useDialogStore = create<DialogStore>((set, get) => ({
  dialog: null,
  prompt: ({ title, label = "Name", initialValue = "", confirmLabel = "OK" }) =>
    new Promise<string | null>((resolve) => {
      const previous = get().dialog;
      resolvePrevious(previous);
      set({
        dialog: {
          id: newId(),
          kind: "prompt",
          title,
          label,
          value: initialValue,
          confirmLabel,
          resolve,
        },
      });
    }),
  confirm: ({ title, message, confirmLabel = "Delete" }) =>
    new Promise<boolean>((resolve) => {
      const previous = get().dialog;
      resolvePrevious(previous);
      set({
        dialog: {
          id: newId(),
          kind: "confirm",
          title,
          message,
          confirmLabel,
          resolve,
        },
      });
    }),
  setPromptValue: (value) =>
    set((state) =>
      state.dialog?.kind === "prompt"
        ? { dialog: { ...state.dialog, value } }
        : {},
    ),
  submitPrompt: () => {
    const dialog = get().dialog;
    if (dialog?.kind === "prompt") {
      dialog.resolve(dialog.value);
      set({ dialog: null });
    }
  },
  resolveConfirm: (value) => {
    const dialog = get().dialog;
    if (dialog?.kind === "confirm") {
      dialog.resolve(value);
      set({ dialog: null });
    }
  },
  cancel: () => {
    const dialog = get().dialog;
    if (!dialog) {
      return;
    }
    if (dialog.kind === "prompt") {
      dialog.resolve(null);
    } else {
      dialog.resolve(false);
    }
    set({ dialog: null });
  },
}));

function resolvePrevious(dialog: DialogState | null): void {
  if (!dialog) {
    return;
  }
  if (dialog.kind === "prompt") {
    dialog.resolve(null);
  } else {
    dialog.resolve(false);
  }
}
