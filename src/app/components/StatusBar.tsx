import type { IpcStatus } from "@/app/useAppInfo";
import type { AppInfo } from "@/lib/ipc/commands";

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
      </div>
      <div className="flex min-w-0 items-center gap-3">
        <span className="hidden lg:inline">Local-only · No AI · No telemetry</span>
        <span className="shrink-0">Nixman {info?.version ?? "0.1.0"}</span>
      </div>
    </footer>
  );
}
