import { X } from "lucide-react";

import type { IpcStatus } from "@/app/useAppInfo";
import type { AppInfo } from "@/lib/ipc/commands";
import { runSummary, useRunnerStore } from "@/stores/runner";

type StatusBarProps = {
  info: AppInfo | null;
  status: IpcStatus;
};

function dotClass(status: IpcStatus): string {
  if (status === "ok") {
    return "bg-[var(--success)]";
  }
  if (status === "loading") {
    return "bg-[var(--warning)]";
  }
  return "bg-[var(--text-faint)]";
}

function label(status: IpcStatus): string {
  if (status === "ok") {
    return "Core connected";
  }
  if (status === "loading") {
    return "Connecting…";
  }
  return "Browser preview";
}

export function StatusBar({ info, status }: StatusBarProps) {
  return (
    <footer className="flex h-6 shrink-0 items-center justify-between border-t border-[var(--border)] bg-[var(--surface)] px-3 text-[10px] text-[var(--text-faint)] transition-colors duration-[var(--motion-ui)]">
      <div className="flex items-center gap-2">
        <span
          className={`h-1.5 w-1.5 rounded-full ${dotClass(status)} ${
            status === "loading" ? "animate-pulse" : ""
          }`}
        />
        <span aria-live="polite">{label(status)}</span>
        {info ? (
          <span className="hidden lg:inline">
            · {info.platform}/{info.arch}
          </span>
        ) : null}
        <RunnerPill />
      </div>
      <div className="flex min-w-0 items-center gap-3">
        <span className="hidden lg:inline">Local-only · No AI · No telemetry</span>
        <span className="shrink-0">Nixman {info?.version ?? "0.1.0"}</span>
      </div>
    </footer>
  );
}

/**
 * The runner keeps working while the request workspace is shown, so the run reports
 * itself here: clicking returns to the runner screen, and the cross forgets the report.
 */
function RunnerPill() {
  const open = useRunnerStore((state) => state.open);
  const target = useRunnerStore((state) => state.target);
  const phase = useRunnerStore((state) => state.phase);
  const rows = useRunnerStore((state) => state.rows);
  const planSize = useRunnerStore((state) => state.planSize);
  const show = useRunnerStore((state) => state.show);
  const dismiss = useRunnerStore((state) => state.dismiss);
  if (open || !target || phase === "idle") {
    return null;
  }
  const summary = runSummary(rows);
  const live = phase === "running" || phase === "paused";
  const tone = live
    ? "text-[var(--warning)]"
    : summary.failed > 0
      ? "text-[var(--danger)]"
      : "text-[var(--success)]";
  return (
    <span
      data-runner-pill
      className={`flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-2)] px-1.5 ${tone}`}
    >
      <button
        type="button"
        onClick={show}
        title="Back to the collection runner"
        className="flex items-center gap-1"
      >
        <span>Runner</span>
        <span className="max-w-[120px] truncate text-[var(--text-muted)]">{target.label}</span>
        <span className="tabular-nums">
          {live ? `${rows.length}/${planSize}` : `${summary.total - summary.failed}/${summary.total} passed`}
        </span>
      </button>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss runner report"
        title="Dismiss runner report"
        className="flex h-3.5 w-3.5 items-center justify-center rounded hover:bg-[var(--surface)]"
      >
        <X size={9} />
      </button>
    </span>
  );
}
