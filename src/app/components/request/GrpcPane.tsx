import {
  AlertTriangle,
  ArrowDownToLine,
  Ban,
  Check,
  ChevronDown,
  ChevronUp,
  Play,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { formatBytes } from "@/lib/format";
import { formatJson } from "@/lib/body";
import { grpcStatusName } from "@/lib/grpc";
import { useGrpcStore, emptyCall, type GrpcCall, type GrpcMessage } from "@/stores/grpc";
import { useLayoutStore } from "@/stores/layout";

const ROW_HEIGHT = 30;
const OVERSCAN = 8;

// The selector below has to return a stable object, so one shared idle call is enough.
const idleCall: GrpcCall = emptyCall();

export function GrpcPane({
  tabId,
  blocker,
  collapsed,
  onToggleCollapsed,
  onInvoke,
  onCancel,
}: {
  tabId: string;
  blocker: string | null;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onInvoke: () => void;
  onCancel: () => void;
}) {
  const call = useGrpcStore((state) => state.calls[tabId]) ?? idleCall;
  const clear = useGrpcStore((state) => state.clear);
  const responseRatio = useLayoutStore((state) => state.responseRatio);
  const responseResizing = useLayoutStore((state) => state.responseResizing);
  const [section, setSection] = useState<"messages" | "headers" | "trailers">("messages");
  const [selection, setSelection] = useState<{
    tabId: string;
    generation: number;
    seq: number | null;
  }>({ tabId, generation: call.generation, seq: null });
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(200);
  const scrollRef = useRef<HTMLDivElement>(null);
  const running = call.phase === "invoking" || call.phase === "streaming";

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) {
      return;
    }
    const observer = new ResizeObserver(() => setViewportHeight(element.clientHeight));
    observer.observe(element);
    setViewportHeight(element.clientHeight);
    return () => observer.disconnect();
  }, [section, collapsed]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element || element.scrollHeight - element.scrollTop - element.clientHeight > 80) {
      return;
    }
    element.scrollTop = element.scrollHeight;
  }, [call.messages.length]);

  const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(
    call.messages.length,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN,
  );
  const visible = call.messages.slice(start, end);
  // A message only belongs to the call it was clicked in, so changing tab or starting a new
  // call drops the highlight instead of relabelling an unrelated message with the same seq.
  const selected =
    selection.tabId === tabId && selection.generation === call.generation ? selection.seq : null;
  const selectedMessage: GrpcMessage | null =
    selected === null ? null : call.messages.find((item) => item.seq === selected) ?? null;

  return (
    <section
      aria-label="gRPC response"
      style={collapsed ? undefined : { height: `${Math.round(responseRatio * 100)}%` }}
      className={`flex shrink-0 flex-col overflow-hidden border-t border-[var(--border)] bg-[var(--surface)] ${
        responseResizing
          ? ""
          : "transition-[height] duration-[var(--motion-pane)] ease-[var(--ease-out)]"
      } ${collapsed ? "h-[var(--compact-height)]" : "min-h-[180px]"}`}
    >
      {collapsed ? (
        <div className="flex h-full items-center gap-2 px-3">
          <StatusPill call={call} />
          <span className="text-[10px] text-[var(--text-muted)]">gRPC response</span>
          <div className="flex-1" />
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label="Expand gRPC response"
            className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
          >
            <ChevronUp size={13} />
          </button>
        </div>
      ) : (
        <>
          <div className="flex min-h-[var(--toolbar-height)] shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border)] px-3 py-1.5">
            <StatusPill call={call} />
            {call.result ? (
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {call.result.messageCount.toLocaleString()} msg · {formatBytes(call.result.totalBytes)} ·{" "}
                {call.result.durationMs.toLocaleString()} ms
              </span>
            ) : call.messages.length > 0 ? (
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {call.messages.length.toLocaleString()} msg
              </span>
            ) : null}
            {call.result?.statusMessage ? (
              <span
                data-grpc-status-message
                title={call.result.statusMessage}
                className="selectable max-w-[40%] truncate font-mono text-[10px] text-[var(--text-muted)]"
              >
                {call.result.statusMessage}
              </span>
            ) : null}
            <div className="flex-1" />
            {running ? (
              <button
                type="button"
                onClick={onCancel}
                className="flex h-[26px] items-center gap-1.5 rounded-md border border-[var(--danger)]/40 px-2 text-[10px] text-[var(--danger)] hover:bg-[var(--danger)]/10"
              >
                <Ban size={11} />
                Cancel
              </button>
            ) : (
              <button
                type="button"
                onClick={onInvoke}
                disabled={blocker !== null}
                title={blocker ?? "Invoke the selected method"}
                aria-label="Invoke gRPC method"
                className="flex h-[26px] items-center gap-1.5 rounded-md bg-[var(--accent)] px-2.5 text-[10px] font-medium text-white hover:bg-[var(--accent-hover)] disabled:cursor-default disabled:opacity-40"
              >
                <Play size={11} />
                Invoke
              </button>
            )}
            <button
              type="button"
              onClick={onToggleCollapsed}
              aria-label="Collapse gRPC response"
              className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
            >
              <ChevronDown size={13} />
            </button>
          </div>

          {blocker && call.phase === "idle" ? (
            <div className="flex shrink-0 items-start gap-2 border-b border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-[10px] leading-4 text-[var(--text-faint)]">
              <ArrowDownToLine size={11} className="mt-0.5 shrink-0" />
              {blocker}
            </div>
          ) : null}

          {call.error ? (
            <div className="flex shrink-0 items-start gap-2 border-b border-[var(--danger)]/30 bg-[var(--danger)]/10 px-3 py-1.5 text-[10px] leading-4 text-[var(--danger)]">
              <AlertTriangle size={11} className="mt-0.5 shrink-0" />
              <span className="selectable break-all">
                {call.error.code}: {call.error.message}
              </span>
            </div>
          ) : null}

          {call.notice ? (
            <div className="flex shrink-0 items-start gap-2 border-b border-[var(--warning)]/30 bg-[var(--warning)]/10 px-3 py-1.5 text-[10px] leading-4 text-[var(--warning)]">
              <AlertTriangle size={11} className="mt-0.5 shrink-0" />
              <span className="selectable break-all">{call.notice}</span>
            </div>
          ) : null}

          <div className="flex h-[var(--compact-height)] shrink-0 items-center gap-1 border-b border-[var(--border)] px-3">
            {(["messages", "headers", "trailers"] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setSection(value)}
                aria-pressed={section === value}
                className={`h-[22px] rounded px-2 text-[10px] capitalize ${
                  section === value
                    ? "bg-[var(--surface-2)] text-[var(--text)]"
                    : "text-[var(--text-faint)] hover:text-[var(--text-muted)]"
                }`}
              >
                {value}
                <span className="ml-1 font-mono text-[9px] text-[var(--text-faint)]">
                  {value === "messages"
                    ? call.messages.length
                    : value === "headers"
                      ? call.headers.length
                      : call.trailers.length}
                </span>
              </button>
            ))}
            <div className="flex-1" />
            <button
              type="button"
              onClick={() => clear(tabId)}
              disabled={call.phase === "idle"}
              aria-label="Clear gRPC response"
              className="flex h-7 items-center gap-1 rounded px-2 text-[10px] text-[var(--text-faint)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-40"
            >
              <Trash2 size={10} />
              Clear
            </button>
          </div>

          {section === "messages" ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div
                ref={scrollRef}
                onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
                role="log"
                aria-label="gRPC messages"
                className="min-h-[80px] flex-1 overflow-auto bg-[var(--bg)]"
              >
                {call.messages.length === 0 ? (
                  <div className="flex h-full min-h-[80px] items-center justify-center px-4 text-center text-[11px] text-[var(--text-faint)]">
                    {running
                      ? "Waiting for the first message…"
                      : "Invoke a unary or server-streaming method to see its messages."}
                  </div>
                ) : (
                  <div
                    className="relative"
                    style={{ height: call.messages.length * ROW_HEIGHT }}
                  >
                    {visible.map((message, offset) => {
                      const index = start + offset;
                      const active = selected === message.seq;
                      return (
                        <button
                          key={message.seq}
                          type="button"
                          data-grpc-message-row
                          onClick={() =>
                            setSelection({
                              tabId,
                              generation: call.generation,
                              seq: active ? null : message.seq,
                            })
                          }
                          className={`absolute inset-x-0 flex items-center gap-2 border-b border-[var(--border)]/50 px-2 text-left font-mono text-[9px] hover:bg-[var(--surface-2)] ${
                            active ? "bg-[var(--surface-2)]" : ""
                          }`}
                          style={{ top: index * ROW_HEIGHT, height: ROW_HEIGHT }}
                        >
                          <span className="w-[42px] shrink-0 text-[var(--text-faint)]">
                            #{message.seq}
                          </span>
                          <span className="w-[52px] shrink-0 text-[var(--text-muted)]">
                            {formatBytes(message.sizeBytes)}
                          </span>
                          <span className="selectable truncate text-[var(--text-muted)]">
                            {preview(message.json)}
                            {message.truncated ? " ·truncated" : ""}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {selectedMessage ? (
                <pre
                  aria-label="Selected gRPC message"
                  className="selectable max-h-[40%] min-h-[80px] shrink-0 overflow-auto border-t border-[var(--border)] bg-[var(--surface)] p-3 font-mono text-[10px] leading-4 text-[var(--text)]"
                >
                  {prettyJson(selectedMessage.json)}
                </pre>
              ) : null}
            </div>
          ) : (
            <HeaderTable
              rows={section === "headers" ? call.headers : call.trailers}
              empty={
                section === "headers"
                  ? "Response headers appear once the server accepts the call."
                  : "Trailers carry the gRPC status; they appear when the call ends."
              }
            />
          )}
        </>
      )}
    </section>
  );
}

function HeaderTable({ rows, empty }: { rows: { key: string; value: string }[]; empty: string }) {
  return (
    <div className="min-h-0 flex-1 overflow-auto bg-[var(--bg)]">
      {rows.length === 0 ? (
        <div className="flex h-full min-h-[80px] items-center justify-center px-4 text-center text-[11px] text-[var(--text-faint)]">
          {empty}
        </div>
      ) : (
        <table className="w-full border-collapse text-[10px]">
          <tbody>
            {rows.map((row, index) => (
              <tr key={`${row.key}-${index}`} className="border-b border-[var(--border)]/50">
                <td className="w-[38%] px-3 py-1 align-top font-mono text-[var(--text-muted)]">
                  {row.key}
                </td>
                <td className="selectable break-all px-3 py-1 align-top font-mono text-[var(--text)]">
                  {row.value}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function StatusPill({ call }: { call: GrpcCall }) {
  const code = call.result?.code ?? null;
  const label =
    call.phase === "invoking"
      ? "invoking"
      : call.phase === "streaming"
        ? "streaming"
        : call.phase === "error"
          ? "error"
          : code === null
            ? "idle"
            : `${code} ${call.result?.status || grpcStatusName(code)}`;
  const tone =
    call.phase === "error"
      ? "border-[var(--danger)]/40 bg-[var(--danger)]/10 text-[var(--danger)]"
      : code === null
        ? "border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-muted)]"
        : code === 0
          ? "border-[var(--success)]/40 bg-[var(--success)]/10 text-[var(--success)]"
          : "border-[var(--danger)]/40 bg-[var(--danger)]/10 text-[var(--danger)]";
  return (
    <span
      data-grpc-status
      className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[9px] font-medium ${tone}`}
    >
      {code === 0 ? <Check size={10} /> : code === null ? null : <X size={10} />}
      {label}
    </span>
  );
}

function prettyJson(json: string): string {
  const result = formatJson(json);
  return "value" in result ? result.value : json;
}

function preview(json: string): string {
  const collapsed = json.replace(/\s+/g, " ").trim();
  return collapsed.length > 160 ? `${collapsed.slice(0, 160)}…` : collapsed;
}
