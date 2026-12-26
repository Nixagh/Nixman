import { Boxes, Braces, Upload } from "lucide-react";

import { useRequestStore } from "@/stores/request";
import { useTransferStore } from "@/stores/transfer";

import { Logo } from "./Logo";
import { NewRequestMenu } from "./request/NewRequestMenu";

export function EmptyWorkspace() {
  const newTab = useRequestStore((state) => state.newTab);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-[var(--toolbar-height)] shrink-0 items-end gap-1 border-b border-[var(--border)] bg-[var(--bg)] px-2">
        <div className="flex h-[30px] items-center rounded-t-md border border-b-0 border-[var(--border)] bg-[var(--surface)] px-3 text-[11px] text-[var(--text-muted)]">
          No request open
        </div>
        <NewRequestMenu onNew={newTab} />
      </div>

      <div className="flex flex-1 items-center justify-center overflow-auto px-4 py-6 lg:px-8 lg:py-10">
        <div className="animate-rise-in w-full max-w-[560px] rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 transition-colors duration-[var(--motion-ui)] lg:p-8">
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
            Organise requests in file-based collections, switch environments and
            use variables like {"{{baseUrl}}"}. Everything stays on your machine.
          </p>

          <div className="mt-5 grid gap-2">
            <button
              type="button"
              onClick={() => newTab("http")}
              className="flex h-[34px] w-full items-center gap-2 rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-3 text-[12px] text-[var(--text)] transition-colors hover:bg-[var(--accent)]/15"
            >
              <Braces size={15} className="text-[var(--accent)]" />
              <span className="flex-1 text-left">New request</span>
              <kbd>Ctrl N</kbd>
            </button>
            <button
              type="button"
              onClick={() => newTab("websocket")}
              className="flex h-[34px] w-full items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-3 text-[12px] text-[var(--text)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface)]"
            >
              <Braces size={15} className="text-[var(--accent)]" />
              <span className="flex-1 text-left">New WebSocket</span>
              <span className="font-mono text-[9px] text-[var(--text-faint)]">ws / wss</span>
            </button>
            <button
              type="button"
              onClick={() => newTab("grpc")}
              className="flex h-[34px] w-full items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-3 text-[12px] text-[var(--text)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface)]"
            >
              <Boxes size={15} className="text-[var(--accent)]" />
              <span className="flex-1 text-left">New gRPC</span>
              <span className="font-mono text-[9px] text-[var(--text-faint)]">.proto</span>
            </button>
            <button
              type="button"
              onClick={() => useTransferStore.getState().openImport()}
              className="flex h-[34px] w-full items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-3 text-[12px] text-[var(--text)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface)]"
            >
              <Upload size={15} className="text-[var(--text-muted)]" />
              <span className="flex-1 text-left">Import collection or API spec</span>
            </button>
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
