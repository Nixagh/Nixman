import type { PointerEvent as ReactPointerEvent } from "react";

import { MIN_RESPONSE_RATIO, useLayoutStore } from "@/stores/layout";
import { useRequestStore } from "@/stores/request";

export function ResponseSplitter() {
  const setResponseRatio = useLayoutStore((state) => state.setResponseRatio);
  const setResponseResizing = useLayoutStore(
    (state) => state.setResponseResizing,
  );

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    const container = event.currentTarget.parentElement;
    if (!container) {
      return;
    }
    event.preventDefault();
    setResponseResizing(true);
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";

    const onMove = (moveEvent: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const ratio = (rect.bottom - moveEvent.clientY) / rect.height;
      if (ratio < MIN_RESPONSE_RATIO) {
        useRequestStore.getState().setResponseCollapsed(true);
      }
      setResponseRatio(ratio);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setResponseResizing(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <div
      role="separator"
      aria-label="Resize response pane"
      aria-orientation="horizontal"
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={startDrag}
      onDoubleClick={() => setResponseRatio(0.45)}
      onKeyDown={(event) => {
        if (event.key === "ArrowUp") {
          event.preventDefault();
          setResponseRatio(useLayoutStore.getState().responseRatio + 0.05);
        } else if (event.key === "ArrowDown") {
          event.preventDefault();
          setResponseRatio(useLayoutStore.getState().responseRatio - 0.05);
        } else if (event.key === "Home") {
          event.preventDefault();
          setResponseRatio(0.45);
        }
      }}
      className="group relative z-10 h-1.5 shrink-0 cursor-row-resize bg-[var(--border)] outline-none transition-colors hover:bg-[var(--accent)]/40 focus-visible:bg-[var(--accent)]/40"
    >
      <span className="pointer-events-none absolute left-1/2 top-1/2 h-[3px] w-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--border-strong)] transition-colors group-hover:bg-[var(--accent)]" />
    </div>
  );
}
