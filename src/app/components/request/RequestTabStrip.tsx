import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";

import type { RequestProtocol } from "@/lib/ipc/bindings";
import { requestBadge } from "@/lib/protocol";
import { useRequestStore, type RequestTabState } from "@/stores/request";

import { NewRequestMenu } from "./NewRequestMenu";
import { partitionTabStrip, sameTabStripLayout, type TabDropPosition } from "./tabStripLayout";

type RequestTabStripProps = {
  tabs: RequestTabState[];
  activeTabId: string | null;
  onActivate: (tabId: string) => void;
  onNew: (protocol: RequestProtocol) => void;
  onClose: (tabId: string) => void;
};

export function RequestTabStrip({
  tabs,
  activeTabId,
  onActivate,
  onNew,
  onClose,
}: RequestTabStripProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef(tabs);
  const activeIdRef = useRef(activeTabId);
  const [drag, setDrag] = useState<{
    draggedId: string;
    targetId: string;
    position: TabDropPosition;
  } | null>(null);
  const dragRef = useRef<typeof drag>(null);
  const [pointerSession, setPointerSession] = useState<{
    draggedId: string;
    startX: number;
    startY: number;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const [layout, setLayout] = useState<{
    visible: RequestTabState[];
    hidden: RequestTabState[];
  }>({ visible: tabs, hidden: [] });
  const layoutRef = useRef(layout);

  const measure = useCallback(() => {
    const currentTabs = tabsRef.current;
    const viewportWidth = rootRef.current?.clientWidth ?? 0;
    const widths = Array.from(measureRef.current?.children ?? []).map(
      (element) => element.getBoundingClientRect().width,
    );
    const next = partitionTabStrip({
      tabs: currentTabs,
      widths,
      viewportWidth,
      activeId: activeIdRef.current,
    });
    setLayout((current) =>
      sameTabStripLayout(current, next) ? current : next,
    );
  }, []);

  useLayoutEffect(() => {
    tabsRef.current = tabs;
    activeIdRef.current = activeTabId;
    measure();
  }, [measure, tabs, activeTabId]);

  useEffect(() => {
    layoutRef.current = layout;
  }, [layout]);

  useEffect(() => {
    const root = rootRef.current;
    const measureElement = measureRef.current;
    if (!root || !measureElement) {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(measureElement);
    void document.fonts.ready.then(measure);
    return () => observer.disconnect();
  }, [measure]);

  useEffect(() => {
    if (!pointerSession) {
      return;
    }
    const previousUserSelect = document.body.style.userSelect;
    let active = false;
    const onMove = (event: PointerEvent) => {
      if (
        !active &&
        Math.hypot(
          event.clientX - pointerSession.startX,
          event.clientY - pointerSession.startY,
        ) < 6
      ) {
        return;
      }
      active = true;
      document.body.style.userSelect = "none";
      const element = document.elementFromPoint(event.clientX, event.clientY);
      const tabElement = element?.closest<HTMLElement>("[data-request-tab-id]");
      const targetId = tabElement?.dataset.requestTabId;
      if (!targetId || targetId === pointerSession.draggedId || !tabElement) {
        dragRef.current = null;
        setDrag(null);
        return;
      }
      const bounds = tabElement.getBoundingClientRect();
      const next = {
        draggedId: pointerSession.draggedId,
        targetId,
        position:
          event.clientX < bounds.left + bounds.width / 2
            ? ("before" as const)
            : ("after" as const),
      };
      dragRef.current = next;
      setDrag(next);
    };
    const finish = () => {
      if (active) {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
        const current = dragRef.current;
        if (current && current.draggedId !== current.targetId) {
          useRequestStore.getState().reorderTabs(
            current.draggedId,
            current.targetId,
            current.position,
            layoutRef.current.visible.map((tab) => tab.id),
          );
        }
      }
      document.body.style.userSelect = previousUserSelect;
      dragRef.current = null;
      setDrag(null);
      setPointerSession(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      document.body.style.userSelect = previousUserSelect;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, [pointerSession]);

  return (
    <div
      ref={rootRef}
      className="flex min-w-0 flex-1 items-end gap-1 overflow-hidden"
    >
      <div
        ref={measureRef}
        aria-hidden="true"
        inert
        className="pointer-events-none absolute left-[-10000px] top-0 flex items-end gap-1"
      >
        {tabs.map((tab) => (
          <div
            key={tab.id}
            data-tab-measure-id={tab.id}
            className={`flex h-[30px] shrink-0 items-center gap-1.5 rounded-t-md border border-b-0 px-2.5 text-[11px] ${
              tab.id === activeTabId
                ? "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
                : "border-transparent text-[var(--text-muted)]"
            }`}
          >
            <span
              className="font-mono text-[9px] font-bold"
              style={{ color: requestBadge(tab.draft.protocol, tab.draft.method).color }}
            >
              {requestBadge(tab.draft.protocol, tab.draft.method).label}
            </span>
            <span className="max-w-[140px] truncate" title={tab.name}>{tab.name}</span>
            {tab.dirty ? (
              <span className="h-1 w-1 rounded-full bg-[var(--warning)]" />
            ) : null}
            <span className="h-4 w-4" />
          </div>
        ))}
      </div>

      {layout.visible.map((value) => {
        const active = value.id === activeTabId;
        return (
          <div
            key={value.id}
            data-request-tab-id={value.id}
            onPointerDown={(event: ReactPointerEvent<HTMLDivElement>) => {
              if (event.button !== 0) {
                return;
              }
              if (
                event.target instanceof Element &&
                event.target.closest('button[aria-label^="Close "]')
              ) {
                return;
              }
              setPointerSession({
                draggedId: value.id,
                startX: event.clientX,
                startY: event.clientY,
              });
            }}
            onMouseDown={(event) => {
              if (event.button === 1) {
                event.preventDefault();
                onClose(value.id);
              }
            }}
            onAuxClick={(event) => {
              if (event.button === 1) {
                event.preventDefault();
              }
            }}
            className={`relative flex h-[30px] shrink-0 select-none items-center gap-1.5 rounded-t-md border border-b-0 px-2.5 text-[11px] ${
              active
                ? "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
                : "border-transparent text-[var(--text-muted)] hover:bg-[var(--surface)]/60"
            } ${drag?.draggedId === value.id ? "opacity-50" : ""}`}
          >
            {drag && drag.targetId === value.id ? (
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute top-[5px] z-10 h-5 w-0.5 rounded-full bg-[var(--accent)] ${
                  drag.position === "before" ? "-left-1" : "-right-1"
                }`}
              />
            ) : null}
            <button
              type="button"
              onClick={() => {
                if (suppressClickRef.current) {
                  suppressClickRef.current = false;
                  return;
                }
                onActivate(value.id);
              }}
              aria-current={active ? "page" : undefined}
              className="flex min-w-0 items-center gap-1.5"
            >
              <span
                className="font-mono text-[9px] font-bold"
                style={{ color: requestBadge(value.draft.protocol, value.draft.method).color }}
              >
                {requestBadge(value.draft.protocol, value.draft.method).label}
              </span>
              <span className="max-w-[140px] truncate" title={value.name}>{value.name}</span>
              {value.dirty ? (
                <span className="h-1 w-1 rounded-full bg-[var(--warning)]" />
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => onClose(value.id)}
              aria-label={`Close ${value.name}`}
              className="flex h-4 w-4 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
            >
              <X size={11} />
            </button>
          </div>
        );
      })}

      {layout.hidden.length > 0 ? (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              aria-label={`${layout.hidden.length} more request tabs`}
              title={`${layout.hidden.length} more request tabs`}
              className="mb-1 flex h-6 min-w-[34px] shrink-0 items-center justify-center rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 font-mono text-[10px] text-[var(--text-muted)] hover:text-[var(--text)]"
            >
              +{layout.hidden.length}
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={5}
              className="animate-pop-in z-[120] max-h-[360px] w-[260px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.22)]"
            >
              {layout.hidden.map((value) => (
                <DropdownMenu.Item
                  key={value.id}
                  onSelect={() => onActivate(value.id)}
                  className="flex cursor-default select-none items-center gap-2 rounded px-2 py-1.5 text-[11px] text-[var(--text-muted)] outline-none data-[highlighted]:bg-[var(--surface)] data-[highlighted]:text-[var(--text)]"
                >
                  <span
                    className="w-[30px] shrink-0 font-mono text-[9px] font-bold"
                    style={{ color: requestBadge(value.draft.protocol, value.draft.method).color }}
                  >
                    {requestBadge(value.draft.protocol, value.draft.method).label}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{value.name}</span>
                  {value.dirty ? (
                    <span className="h-1 w-1 shrink-0 rounded-full bg-[var(--warning)]" />
                  ) : null}
                  {value.id === activeTabId ? (
                    <span className="text-[9px] text-[var(--accent)]">Active</span>
                  ) : null}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      ) : null}

      <NewRequestMenu onNew={onNew} />
    </div>
  );
}
