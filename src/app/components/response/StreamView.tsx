import { useEffect, useMemo, useRef, useState } from "react";

import { streamRows, type StreamKind } from "@/lib/stream";

export function StreamView({
  kind,
  text,
  live,
  truncated,
}: {
  kind: StreamKind;
  text: string;
  live: boolean;
  truncated: boolean;
}) {
  const rows = useMemo(() => streamRows(text, kind), [text, kind]);
  const listRef = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);

  useEffect(() => {
    const list = listRef.current;
    if (list && follow) {
      list.scrollTop = list.scrollHeight;
    }
  }, [rows.length, follow, text]);

  const onScroll = () => {
    const list = listRef.current;
    if (!list) {
      return;
    }
    const awayFromBottom =
      list.scrollHeight - list.scrollTop - list.clientHeight > 24;
    setFollow(!awayFromBottom);
  };

  const jumpToLatest = () => {
    const list = listRef.current;
    if (list) {
      list.scrollTop = list.scrollHeight;
    }
    setFollow(true);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-[26px] shrink-0 items-center gap-2 overflow-hidden border-b border-[var(--border)] px-3 text-[10px] text-[var(--text-muted)]">
        <span className="shrink-0 font-medium text-[var(--text)]">
          {kind === "sse" ? "Server-Sent Events" : "NDJSON"}
        </span>
        <span className="shrink-0">
          {rows.length} {kind === "sse" ? `frame${rows.length === 1 ? "" : "s"}` : `line${rows.length === 1 ? "" : "s"}`}
        </span>
        {live ? (
          <span className="flex shrink-0 items-center gap-1 text-[var(--success)]">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--success)]" />
            streaming
          </span>
        ) : null}
        {truncated ? (
          <span className="min-w-0 truncate text-[var(--warning)]">
            live view capped · full body on completion
          </span>
        ) : null}
        <div className="flex-1" />
        {live && !follow ? (
          <button
            type="button"
            onClick={jumpToLatest}
            className="flex h-[20px] shrink-0 items-center rounded border border-[var(--border-strong)] px-1.5 text-[10px] text-[var(--text)] hover:bg-[var(--surface-2)]"
          >
            Jump to latest
          </button>
        ) : null}
      </div>

      <div
        ref={listRef}
        onScroll={onScroll}
        role="log"
        aria-label="Stream frames"
        className="min-h-0 flex-1 overflow-auto px-2 py-1.5"
      >
        {rows.length === 0 ? (
          <p className="px-1 py-2 text-[11px] text-[var(--text-faint)]">
            {live ? "Waiting for the first frame…" : "No frames in this body."}
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {rows.map((row) => (
              <li
                key={row.index}
                className={`rounded border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 ${
                  row.partial ? "border-dashed opacity-70" : ""
                }`}
              >
                <div className="flex items-center gap-2 overflow-hidden text-[10px]">
                  <span className="w-6 shrink-0 tabular-nums text-[var(--text-faint)]">
                    {row.index}
                  </span>
                  <span
                    className={`min-w-0 truncate rounded px-1 font-medium ${
                      row.json
                        ? "text-[var(--accent)]"
                        : "text-[var(--text-muted)]"
                    }`}
                  >
                    {row.name}
                  </span>
                  {row.meta.map((value) => (
                    <span key={value} className="shrink-0 text-[var(--text-faint)]">
                      {value}
                    </span>
                  ))}
                  {row.partial ? (
                    <span className="text-[var(--text-faint)]">in flight…</span>
                  ) : null}
                </div>
                {row.body ? (
                  <pre className="mt-0.5 overflow-x-auto whitespace-pre-wrap break-words pl-8 font-mono text-[11px] leading-[16px] text-[var(--text)]">
                    {row.body}
                  </pre>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
