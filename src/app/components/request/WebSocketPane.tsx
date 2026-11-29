import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Plug,
  Radio,
  RefreshCw,
  Send,
  Trash2,
  Unplug,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { formatBytes } from "@/lib/format";
import type { HeaderEntry_Deserialize, WsConnectSpec_Serialize, WsMessage } from "@/lib/ipc/bindings";
import {
  decodeBinaryFrame,
  formatWsTimestamp,
  wsMessageSize,
  WS_MAX_MESSAGE_BYTES,
} from "@/lib/websocket";
import { useLayoutStore } from "@/stores/layout";
import {
  useWebSocketStore,
  type WebSocketSession,
} from "@/stores/websocket";
import { useToastStore } from "@/stores/toast";

const ROW_HEIGHT = 34;
const OVERSCAN = 8;

const emptySession: WebSocketSession = {
  phase: "disconnected",
  subprotocol: null,
  frames: [],
  closeCode: null,
  closeReason: "",
  error: null,
  generation: 0,
};

export function WebSocketPane({
  tabId,
  spec,
  variables,
  collapsed,
  onToggleCollapsed,
}: {
  tabId: string;
  spec: WsConnectSpec_Serialize;
  variables: HeaderEntry_Deserialize[];
  collapsed: boolean;
  onToggleCollapsed: () => void;
}) {
  const session = useWebSocketStore((state) => state.sessions[tabId]) ?? emptySession;
  const connect = useWebSocketStore((state) => state.connect);
  const disconnect = useWebSocketStore((state) => state.disconnect);
  const reconnect = useWebSocketStore((state) => state.reconnect);
  const send = useWebSocketStore((state) => state.send);
  const clear = useWebSocketStore((state) => state.clear);
  const responseRatio = useLayoutStore((state) => state.responseRatio);
  const responseResizing = useLayoutStore((state) => state.responseResizing);
  const [kind, setKind] = useState<"text" | "binary">("text");
  const [text, setText] = useState("");
  const [binary, setBinary] = useState("");
  const [framesOpen, setFramesOpen] = useState(true);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(240);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const active = ["connecting", "open", "closing"].includes(session.phase);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) {
      return;
    }
    const observer = new ResizeObserver(() => setViewportHeight(element.clientHeight));
    observer.observe(element);
    setViewportHeight(element.clientHeight);
    return () => observer.disconnect();
  }, [framesOpen]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element || element.scrollHeight - element.scrollTop - element.clientHeight > 80) {
      return;
    }
    element.scrollTop = element.scrollHeight;
  }, [session.frames.length]);

  const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(
    session.frames.length,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN,
  );
  const visibleFrames = session.frames.slice(start, end);

  const submit = async () => {
    if (session.phase !== "open" || sendingRef.current) {
      return;
    }
    sendingRef.current = true;
    setSending(true);
    try {
      const message: WsMessage =
        kind === "text"
          ? { type: "text", value: text }
          : { type: "binary", value: [...decodeBinaryFrame(binary)] };
      if (wsMessageSize(message) > WS_MAX_MESSAGE_BYTES) {
        throw new Error("WebSocket message exceeds the 10MB limit");
      }
      await send(tabId, message);
      if (kind === "text") {
        setText("");
      } else {
        setBinary("");
      }
    } catch (error) {
      useToastStore.getState().push(error instanceof Error ? error.message : String(error), "error");
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  return (
    <section
      aria-label="WebSocket session"
      style={collapsed ? undefined : { height: `${Math.round(responseRatio * 100)}%` }}
      className={`flex shrink-0 flex-col overflow-hidden border-t border-[var(--border)] bg-[var(--surface)] ${
        responseResizing ? "" : "transition-[height] duration-[var(--motion-pane)] ease-[var(--ease-out)]"
      } ${collapsed ? "h-[var(--compact-height)]" : "min-h-[180px]"}`}
    >
      {collapsed ? (
        <div className="flex h-full items-center gap-2 px-3">
          <Radio size={12} className="text-[var(--accent)]" />
          <span className="text-[10px] text-[var(--text-muted)]">WebSocket frames</span>
          <StatusPill session={session} />
          <div className="flex-1" />
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label="Expand WebSocket frames"
            className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
          >
            <ChevronUp size={13} />
          </button>
        </div>
      ) : (
        <>
      <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="flex min-h-[var(--toolbar-height)] shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border)] px-3 py-1.5">
        <StatusPill session={session} />
        {session.subprotocol ? (
          <span className="rounded border border-[var(--border)] px-1.5 py-0.5 font-mono text-[9px] text-[var(--text-faint)]">
            {session.subprotocol}
          </span>
        ) : null}
        <span className="text-[10px] text-[var(--text-faint)]">
          {session.frames.length.toLocaleString()} frames
        </span>
        {session.closeCode !== null ? (
          <span className="font-mono text-[9px] text-[var(--text-muted)]">
            Closed {session.closeCode}{session.closeReason ? ` · ${session.closeReason}` : ""}
          </span>
        ) : null}
        <div className="flex-1" />
        {active ? (
          <button
            type="button"
            onClick={() => void disconnect(tabId, 1000, "")}
            disabled={session.phase === "connecting" || session.phase === "closing"}
            className="flex h-[26px] items-center gap-1.5 rounded-md border border-[var(--danger)]/40 px-2 text-[10px] text-[var(--danger)] hover:bg-[var(--danger)]/10 disabled:opacity-50"
          >
            <Unplug size={11} />
            Disconnect
          </button>
        ) : (
          <button
            type="button"
            onClick={() =>
              void (session.phase === "closed" || session.phase === "error"
                ? reconnect(tabId, spec, variables)
                : connect(tabId, spec, variables))
            }
            className="flex h-[26px] items-center gap-1.5 rounded-md bg-[var(--accent)] px-2.5 text-[10px] font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            {session.phase === "closed" || session.phase === "error" ? <RefreshCw size={11} /> : <Plug size={11} />}
            {session.phase === "closed" || session.phase === "error" ? "Reconnect" : "Connect"}
          </button>
        )}
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-label="Collapse WebSocket frames"
          className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
        >
          <ChevronDown size={13} />
        </button>
      </div>

      {spec.url.trim().toLowerCase().startsWith("ws://") || !spec.verifyTls ? (
        <div className="flex shrink-0 items-start gap-2 border-b border-[var(--warning)]/30 bg-[var(--warning)]/10 px-3 py-1.5 text-[10px] leading-4 text-[var(--warning)]">
          <AlertTriangle size={11} className="mt-0.5 shrink-0" />
          {spec.url.trim().toLowerCase().startsWith("ws://")
            ? "ws:// is unencrypted. Prefer wss:// for sensitive traffic."
            : "TLS verification is disabled for this connection."}
        </div>
      ) : null}

      {session.error ? (
        <div className="flex shrink-0 items-start gap-2 border-b border-[var(--danger)]/30 bg-[var(--danger)]/10 px-3 py-1.5 text-[10px] leading-4 text-[var(--danger)]">
          <AlertTriangle size={11} className="mt-0.5 shrink-0" />
          <span className="selectable break-all">{session.error.code}: {session.error.message}</span>
        </div>
      ) : null}

      <div className="flex shrink-0 items-center border-b border-[var(--border)] px-3">
        <button
          type="button"
          onClick={() => setFramesOpen((open) => !open)}
          className="flex h-8 items-center gap-1.5 text-[10px] font-medium text-[var(--text-muted)] hover:text-[var(--text)]"
        >
          {framesOpen ? <ChevronDown size={11} /> : <ChevronUp size={11} />}
          Frames
        </button>
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => clear(tabId)}
          disabled={session.frames.length === 0}
          className="flex h-7 items-center gap-1 rounded px-2 text-[10px] text-[var(--text-faint)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-40"
        >
          <Trash2 size={10} />
          Clear
        </button>
      </div>

      {framesOpen ? (
        <div
          ref={scrollRef}
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
          className="min-h-[120px] flex-1 overflow-auto bg-[var(--bg)]"
        >
          {session.frames.length === 0 ? (
            <div className="flex h-full min-h-[120px] items-center justify-center px-4 text-center text-[11px] text-[var(--text-faint)]">
              Connect to a WebSocket server, then send a text or binary frame.
            </div>
          ) : (
            <div className="relative" style={{ height: session.frames.length * ROW_HEIGHT }}>
              {visibleFrames.map((frame, offset) => {
                const index = start + offset;
                return (
                  <div
                    key={`${frame.timestampMs}-${index}`}
                    className="absolute inset-x-0 grid grid-cols-[18px_48px_58px_58px_minmax(0,1fr)] items-center gap-1 border-b border-[var(--border)]/50 px-2 font-mono text-[9px] hover:bg-[var(--surface-2)]"
                    style={{ top: index * ROW_HEIGHT, height: ROW_HEIGHT }}
                    title={frame.preview}
                  >
                    <span className={frame.direction === "sent" ? "text-[var(--accent)]" : "text-[var(--success)]"}>
                      {frame.direction === "sent" ? <ArrowUpRight size={11} /> : <ArrowDownLeft size={11} />}
                    </span>
                    <span className="uppercase text-[var(--text-muted)]">{frame.direction}</span>
                    <span className="uppercase text-[var(--text)]">{frame.frameType}</span>
                    <span className="flex flex-col text-[var(--text-faint)]">
                      <span>{formatBytes(frame.sizeBytes)}</span>
                      <span className="text-[8px]">{formatWsTimestamp(frame.timestampMs)}</span>
                    </span>
                    <span className="selectable truncate text-[var(--text-muted)]">
                      {frame.preview || (frame.frameType === "text" ? "(empty)" : "—")}
                      {frame.truncated ? "…" : ""}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}
      </div>

      <div className="flex h-[var(--compact-height)] shrink-0 items-center gap-2 overflow-hidden border-t border-[var(--border)] px-3">
        <div className="flex h-[24px] shrink-0 rounded-md border border-[var(--border)] p-0.5">
          {(["text", "binary"] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setKind(value)}
              aria-pressed={kind === value}
              className={`rounded px-2 text-[10px] capitalize ${kind === value ? "bg-[var(--surface-2)] text-[var(--text)]" : "text-[var(--text-faint)]"}`}
            >
              {value}
            </button>
          ))}
        </div>
        <textarea
          value={kind === "text" ? text : binary}
          onChange={(event) => (kind === "text" ? setText(event.target.value) : setBinary(event.target.value))}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
              event.preventDefault();
              void submit();
            }
          }}
          placeholder={kind === "text" ? "Message text · Ctrl+Enter to send" : "Base64-encoded binary frame"}
          aria-label={kind === "text" ? "WebSocket text message" : "WebSocket binary base64"}
          spellCheck={false}
          className="selectable h-[24px] min-w-0 flex-1 resize-none overflow-hidden rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 py-0 font-mono text-[10px] leading-[16px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
        />
        <button
          type="button"
          onClick={() => void submit()}
          disabled={sending || session.phase !== "open" || (kind === "text" ? text.length === 0 : binary.trim().length === 0)}
          className="flex h-[24px] items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-[10px] font-medium text-white hover:bg-[var(--accent-hover)] disabled:cursor-default disabled:opacity-40"
        >
          <Send size={11} />
          {sending ? "Sending…" : "Send"}
        </button>
      </div>
        </>
      )}
    </section>
  );
}

function StatusPill({ session }: { session: WebSocketSession }) {
  const tone =
    session.phase === "open"
      ? "border-[var(--success)]/40 bg-[var(--success)]/10 text-[var(--success)]"
      : session.phase === "error"
        ? "border-[var(--danger)]/40 bg-[var(--danger)]/10 text-[var(--danger)]"
        : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-muted)]";
  return (
    <span className={`flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[9px] font-medium capitalize ${tone}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {session.phase}
    </span>
  );
}
