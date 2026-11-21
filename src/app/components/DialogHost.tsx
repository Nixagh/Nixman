import { useDialogStore } from "@/stores/dialog";

import { Modal } from "./ui/Modal";

export function DialogHost() {
  const dialog = useDialogStore((state) => state.dialog);
  const setPromptValue = useDialogStore((state) => state.setPromptValue);
  const submitPrompt = useDialogStore((state) => state.submitPrompt);
  const resolveConfirm = useDialogStore((state) => state.resolveConfirm);
  const cancel = useDialogStore((state) => state.cancel);

  if (!dialog) {
    return null;
  }

  if (dialog.kind === "prompt") {
    return (
      <Modal
        title={dialog.title}
        onClose={cancel}
        widthClass="max-w-[420px]"
        footer={
          <>
            <button
              type="button"
              onClick={cancel}
              className="h-[28px] rounded-md border border-[var(--border)] px-3 text-[11px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={submitPrompt}
              className="h-[28px] rounded-md bg-[var(--accent)] px-3 text-[11px] font-semibold text-white hover:bg-[var(--accent-hover)]"
            >
              {dialog.confirmLabel}
            </button>
          </>
        }
      >
        <div className="p-4">
          <label className="mb-1 block text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
            {dialog.label}
          </label>
          <input
            autoFocus
            value={dialog.value}
            onChange={(event) => setPromptValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                submitPrompt();
              }
            }}
            className="h-[32px] w-full rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2.5 text-[12px] outline-none focus:border-[var(--accent)]"
          />
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title={dialog.title}
      onClose={cancel}
      widthClass="max-w-[440px]"
      footer={
        <>
          <button
            type="button"
            onClick={() => resolveConfirm(false)}
            className="h-[28px] rounded-md border border-[var(--border)] px-3 text-[11px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => resolveConfirm(true)}
            className="h-[28px] rounded-md bg-[var(--danger)] px-3 text-[11px] font-semibold text-white hover:opacity-90"
          >
            {dialog.confirmLabel}
          </button>
        </>
      }
    >
      <p className="px-4 py-5 text-[12px] leading-5 text-[var(--text-muted)]">
        {dialog.message}
      </p>
    </Modal>
  );
}
