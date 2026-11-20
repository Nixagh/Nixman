import { Braces, FolderPlus, History, Plus, Upload } from "lucide-react";
import type { ReactNode } from "react";

import { useRequestStore } from "@/stores/request";

import { Logo } from "./Logo";

export function EmptyWorkspace() {
  const newRequest = useRequestStore((state) => state.newRequest);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-end gap-1 border-b border-[var(--border)] bg-[var(--bg)] px-2">
        <div className="flex h-[30px] items-center rounded-t-md border border-b-0 border-[var(--border)] bg-[var(--surface)] px-3 text-[11px] text-[var(--text-muted)]">
          No request open
        </div>
        <button
          type="button"
          onClick={newRequest}
          aria-label="New request"
          title="New request (Ctrl+N)"
          className="mb-1 flex h-6 w-6 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface)] hover:text-[var(--text)]"
        >
          <Plus size={14} />
        </button>
      </div>

      <div className="flex flex-1 items-center justify-center overflow-auto px-4 py-6 lg:px-8 lg:py-10">
        <div className="animate-rise-in w-full max-w-[560px] rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 transition-colors duration-200 lg:p-8">
          <div className="flex items-center gap-3">
            <Logo size={36} />
            <div>
              <h1 className="text-[18px] font-semibold tracking-[-0.01em]">Nixman</h1>
              <p className="text-[12px] text-[var(--text-muted)]">
                Local-first HTTP client
              </p>
            </div>
          </div>

          <p className="mt-5 text-[12px] leading-5 text-[var(--text-muted)]">
            Send requests, inspect responses, and keep everything on your machine.
            Collections and environments arrive next.
          </p>

          <div className="mt-5 grid gap-2">
            <button
              type="button"
              onClick={newRequest}
              className="flex h-[34px] w-full items-center gap-2 rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-3 text-[12px] text-[var(--text)] transition-colors hover:bg-[var(--accent)]/15"
            >
              <Braces size={15} className="text-[var(--accent)]" />
              <span className="flex-1 text-left">New request</span>
              <kbd>Ctrl N</kbd>
            </button>
            <DisabledAction icon={<Upload size={15} />} title="Import from Postman" milestone="M4" />
            <DisabledAction icon={<FolderPlus size={15} />} title="Create collection" milestone="M2" />
            <DisabledAction icon={<History size={15} />} title="Browse history" milestone="M3" />
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-4 text-[10px] text-[var(--text-faint)]">
            <span>Local-only</span>
            <span>·</span>
            <span>No AI</span>
            <span>·</span>
            <span>No telemetry</span>
          </div>
        </div>
      </div>
    </div>
  );
}

type DisabledActionProps = {
  icon: ReactNode;
  title: string;
  milestone: string;
};

function DisabledAction({ icon, title, milestone }: DisabledActionProps) {
  return (
    <div
      aria-disabled="true"
      className="flex h-[34px] cursor-not-allowed items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-3 text-[12px] text-[var(--text-faint)]"
    >
      {icon}
      <span className="flex-1">{title}</span>
      <span className="rounded-full border border-[var(--border)] px-1.5 py-0.5 text-[9px] uppercase tracking-wide">
        {milestone}
      </span>
    </div>
  );
}
