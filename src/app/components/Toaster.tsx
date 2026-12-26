import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

import { useRunnerStore } from "@/stores/runner";
import { useToastStore, type ToastTone } from "@/stores/toast";

function ToneIcon({ tone }: { tone: ToastTone }) {
  if (tone === "success") {
    return <CheckCircle2 size={14} className="text-[var(--success)]" />;
  }
  if (tone === "error") {
    return <AlertCircle size={14} className="text-[var(--danger)]" />;
  }
  return <Info size={14} className="text-[var(--accent)]" />;
}

export function Toaster() {
  const toasts = useToastStore((state) => state.toasts);
  const dismiss = useToastStore((state) => state.dismiss);
  const runnerOpen = useRunnerStore((state) => state.open);

  if (toasts.length === 0) {
    return null;
  }

  return (
    <div
      data-toaster
      className={`pointer-events-none fixed right-3 z-50 flex w-[min(360px,calc(100vw-24px))] flex-col gap-2 ${
        runnerOpen ? "bottom-[74px]" : "bottom-8"
      }`}
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="animate-pop-in pointer-events-auto flex items-start gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--surface-2)] p-2.5 text-[11px] text-[var(--text)] shadow-[0_12px_32px_rgba(0,0,0,0.35)]"
        >
          <ToneIcon tone={toast.tone} />
          <p className="min-w-0 flex-1 leading-4">{toast.message}</p>
          <button
            type="button"
            onClick={() => dismiss(toast.id)}
            aria-label="Dismiss notification"
            className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--text-faint)] hover:text-[var(--text)]"
          >
            <X size={11} />
          </button>
        </div>
      ))}
    </div>
  );
}
