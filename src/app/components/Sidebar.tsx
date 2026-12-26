import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Braces,
  ArrowLeftRight,
  Boxes,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  KeyRound,
  MoreHorizontal,
  PanelLeft,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import {
  addItem,
  collectRequestIds,
  collectionRequestIds,
  countRequests,
  duplicateItem,
  findItem,
  itemAncestorIds,
  newFolderItem,
  moveItem,
  newRequestItem,
  removeItem,
  renameItem,
  treeItemDropPosition,
  validateTreeItemMove,
  type TreeItemDropTarget,
} from "@/lib/collection";
import type {
  Collection_Serialize as Collection,
  HistoryEntry_Serialize,
  Item_Serialize as Item,
  RequestProtocol,
} from "@/lib/ipc/bindings";
import { clearHistory, getHistory } from "@/lib/ipc/http";
import { methodColor } from "@/lib/method";
import { emptyGrpcConfig } from "@/lib/grpc";
import { requestBadge } from "@/lib/protocol";
import {
  exportCollectionToNixman,
  exportCollectionToPostman,
} from "@/lib/postman";
import { requestSettingsFromApp } from "@/lib/requestSettings";
import { useAuthEditorStore } from "@/stores/authEditor";
import { useDialogStore } from "@/stores/dialog";
import { useLibraryStore } from "@/stores/library";
import { useRequestStore } from "@/stores/request";
import { useRunnerStore } from "@/stores/runner";
import { useScopeVariablesStore } from "@/stores/scopeVariables";
import { useScriptEditorStore } from "@/stores/scriptEditor";
import { useToastStore } from "@/stores/toast";

export function Sidebar({ onToggleSidebar }: { onToggleSidebar: () => void }) {
  const collections = useLibraryStore((state) => state.collections);
  const expandedIds = useLibraryStore((state) => state.expandedIds);
  const filter = useLibraryStore((state) => state.filter);
  const ready = useLibraryStore((state) => state.ready);
  const root = useLibraryStore((state) => state.root);
  const setFilter = useLibraryStore((state) => state.setFilter);
  const toggleExpanded = useLibraryStore((state) => state.toggleExpanded);
  const activeTab = useRequestStore((state) =>
    state.tabs.find((item) => item.id === state.activeTabId) ?? null,
  );
  const activeRequest = activeTab?.collectionId && activeTab.requestId
    ? { collectionId: activeTab.collectionId, requestId: activeTab.requestId }
    : null;
  const dirtyCollectionIds = useLibraryStore(
    (state) => state.dirtyCollectionIds,
  );
  const [section, setSection] = useState<"collections" | "history">(
    "collections",
  );
  const [history, setHistory] = useState<HistoryEntry_Serialize[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const typeahead = useRef({ buffer: "", timer: 0 });
  const [draggedItem, setDraggedItem] = useState<{
    collectionId: string;
    itemId: string;
  } | null>(null);
  const draggedItemRef = useRef<{
    collectionId: string;
    itemId: string;
  } | null>(null);
  const [dropTarget, setDropTarget] = useState<TreeDropTarget | null>(null);
  const dropTargetRef = useRef<TreeDropTarget | null>(null);
  const hoverTimer = useRef<number | null>(null);
  const hoveredFolderId = useRef<string | null>(null);
  const [pointerSession, setPointerSession] = useState<{
    collectionId: string;
    itemId: string;
    startX: number;
    startY: number;
  } | null>(null);
  const suppressTreeClickRef = useRef(false);
  const treeRef = useRef<HTMLDivElement>(null);
  const revealKey = activeRequest
    ? `${activeRequest.collectionId}:${activeRequest.requestId}`
    : "";

  useEffect(() => {
    if (!revealKey) {
      return;
    }
    const [collectionId, requestId] = revealKey.split(":");
    const collection = collections.find((item) => item.id === collectionId);
    if (!collection || !requestId) {
      return;
    }
    const library = useLibraryStore.getState();
    const path = [collection.id, ...itemAncestorIds(collection, requestId)];
    const missing = path.filter((id) => !library.expandedIds.includes(id));
    if (missing.length > 0) {
      library.setExpandedIds([...library.expandedIds, ...missing]);
    }
    const frame = window.requestAnimationFrame(() => {
      treeRef.current
        ?.querySelector<HTMLElement>(
          `[data-tree-kind="request"][data-item-id="${CSS.escape(requestId)}"]`,
        )
        ?.scrollIntoView({ block: "nearest" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [revealKey, collections]);

  useEffect(
    () => () => {
      if (hoverTimer.current !== null) {
        window.clearTimeout(hoverTimer.current);
      }
    },
    [],
  );

  const clearDropTarget = useCallback(() => {
    if (hoverTimer.current !== null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
    hoveredFolderId.current = null;
    dropTargetRef.current = null;
    setDropTarget(null);
  }, []);

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      clearDropTarget();
    }
  };

  const startItemPointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
    collectionId: string,
    itemId: string,
  ) => {
    if (
      event.button !== 0 ||
      (event.target instanceof Element &&
        event.target.closest("button, input, [contenteditable='true']"))
    ) {
      return;
    }
    setPointerSession({
      collectionId,
      itemId,
      startX: event.clientX,
      startY: event.clientY,
    });
  };

  const startItemDrag = (
    event: DragEvent<HTMLDivElement>,
    collectionId: string,
    itemId: string,
  ) => {
    if (
      event.target instanceof Element &&
      event.target.closest("button, input, [contenteditable='true']")
    ) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-nixman-tree-item", itemId);
    draggedItemRef.current = { collectionId, itemId };
    setDraggedItem({ collectionId, itemId });
  };

  const dragOverItem = (
    event: DragEvent<HTMLDivElement>,
    collectionId: string,
    parentId: string | null,
    itemId: string,
    kind: "request" | "folder",
  ) => {
    if (!draggedItemRef.current) {
      return;
    }
    const draggedItem = draggedItemRef.current;
    if (draggedItem.collectionId !== collectionId) {
      event.dataTransfer.dropEffect = "none";
      dropTargetRef.current = null;
      setDropTarget(null);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    const bounds = event.currentTarget.getBoundingClientRect();
    const offset = (event.clientY - bounds.top) / bounds.height;
    const position =
      kind === "folder" && offset >= 0.25 && offset <= 0.75
        ? "inside"
        : treeItemDropPosition(event.clientY, bounds.top, bounds.height);
    const targetParentId =
      position === "inside"
        ? kind === "folder"
          ? itemId
          : null
        : parentId;
    const target: TreeDropTarget = {
      collectionId,
      itemId,
      kind,
      parentId: targetParentId,
      beforeId: position === "inside" ? undefined : itemId,
      position,
    };
    const collection = useLibraryStore
      .getState()
      .collections.find((value) => value.id === collectionId);
    if (
      !collection ||
      validateTreeItemMove(collection, draggedItem.itemId, target)
    ) {
      event.dataTransfer.dropEffect = "none";
      dropTargetRef.current = null;
      setDropTarget(null);
      return;
    }
    setDropTarget(target);
    dropTargetRef.current = target;
    if (
      position === "inside" &&
      kind === "folder" &&
      itemId !== draggedItem.itemId
    ) {
      if (hoveredFolderId.current !== itemId) {
        if (hoverTimer.current !== null) {
          window.clearTimeout(hoverTimer.current);
        }
        hoveredFolderId.current = itemId;
      }
      if (hoverTimer.current === null) {
        hoverTimer.current = window.setTimeout(() => {
          const library = useLibraryStore.getState();
          if (!library.expandedIds.includes(itemId)) {
            library.setExpandedIds([...library.expandedIds, itemId]);
          }
          hoverTimer.current = null;
          hoveredFolderId.current = null;
        }, 550);
      }
    } else if (hoverTimer.current !== null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
      hoveredFolderId.current = null;
    }
  };

  const dragOverCollection = (
    event: DragEvent<HTMLDivElement>,
    collectionId: string,
  ) => {
    if (!draggedItemRef.current || draggedItemRef.current.collectionId !== collectionId) {
      if (draggedItemRef.current) {
        event.dataTransfer.dropEffect = "none";
        dropTargetRef.current = null;
        setDropTarget(null);
      }
      return;
    }
    const draggedItem = draggedItemRef.current;
    event.preventDefault();
    event.stopPropagation();
    const target: TreeDropTarget = {
      collectionId,
      itemId: collectionId,
      kind: "collection",
      parentId: null,
      position: "inside",
    };
    const collection = useLibraryStore
      .getState()
      .collections.find((value) => value.id === collectionId);
    if (!collection || validateTreeItemMove(collection, draggedItem.itemId, target)) {
      event.dataTransfer.dropEffect = "none";
      dropTargetRef.current = null;
      setDropTarget(null);
      return;
    }
    event.dataTransfer.dropEffect = "move";
    setDropTarget(target);
    dropTargetRef.current = target;
  };

  const commitTreeDrop = useCallback(
    async (
      source: { collectionId: string; itemId: string },
      target: TreeDropTarget,
    ) => {
      if (source.collectionId !== target.collectionId) {
        return;
      }
      const state = useLibraryStore.getState();
      const collection = state.collections.find(
        (value) => value.id === target.collectionId,
      );
      if (!collection) {
        return;
      }
      const moved = moveItem(collection, source.itemId, target);
      if (!moved || moved === collection) {
        return;
      }
      const saved = await state.saveCollection(moved);
      if (!saved) {
        return;
      }
      const expanded = useLibraryStore.getState().expandedIds;
      const ids = [target.collectionId, target.parentId].filter(
        (value): value is string => Boolean(value),
      );
      useLibraryStore
        .getState()
        .setExpandedIds([...new Set([...ids, ...expanded])]);
      requestAnimationFrame(() => {
        const escaped = CSS.escape(source.itemId);
        document
          .querySelector<HTMLElement>(
            `[data-tree-row][data-collection-id="${CSS.escape(target.collectionId)}"][data-item-id="${escaped}"]`,
          )
          ?.focus();
      });
    },
    [],
  );

  const dropItem = async (
    event: DragEvent<HTMLDivElement>,
    collectionId: string,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const source = draggedItemRef.current;
    const target =
      dropTargetRef.current?.collectionId === collectionId
        ? dropTargetRef.current
        : null;
    draggedItemRef.current = null;
    setDraggedItem(null);
    clearDropTarget();
    if (!source || !target) {
      return;
    }
    await commitTreeDrop(source, target);
  };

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
      const source = {
        collectionId: pointerSession.collectionId,
        itemId: pointerSession.itemId,
      };
      draggedItemRef.current = source;
      setDraggedItem(source);
      const row = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>("[data-tree-row]");
      const targetCollectionId = row?.dataset.collectionId;
      if (!row || !targetCollectionId || targetCollectionId !== source.collectionId) {
        clearDropTarget();
        return;
      }
      let target: TreeDropTarget;
      if (row.dataset.treeDepth === "0") {
        target = {
          collectionId: targetCollectionId,
          itemId: targetCollectionId,
          kind: "collection",
          parentId: null,
          position: "inside",
        };
      } else {
        const itemId = row.dataset.itemId;
        const kind = row.dataset.treeKind;
        if (!itemId || (kind !== "folder" && kind !== "request")) {
          clearDropTarget();
          return;
        }
        const bounds = row.getBoundingClientRect();
        const offset = (event.clientY - bounds.top) / bounds.height;
        const position =
          kind === "folder" && offset >= 0.25 && offset <= 0.75
            ? "inside"
            : treeItemDropPosition(event.clientY, bounds.top, bounds.height);
        target = {
          collectionId: targetCollectionId,
          itemId,
          kind,
          parentId:
            position === "inside"
              ? kind === "folder"
                ? itemId
                : null
              : row.dataset.treeParentId || null,
          beforeId: position === "inside" ? undefined : itemId,
          position,
        };
      }
      const collection = useLibraryStore
        .getState()
        .collections.find((value) => value.id === targetCollectionId);
      if (!collection || validateTreeItemMove(collection, source.itemId, target)) {
        clearDropTarget();
        return;
      }
      dropTargetRef.current = target;
      setDropTarget(target);
      if (
        target.position === "inside" &&
        target.kind === "folder" &&
        target.parentId &&
        target.parentId !== source.itemId
      ) {
        const folderId = target.parentId;
        if (hoveredFolderId.current !== folderId) {
          if (hoverTimer.current !== null) {
            window.clearTimeout(hoverTimer.current);
          }
          hoveredFolderId.current = folderId;
        }
        if (hoverTimer.current === null) {
          hoverTimer.current = window.setTimeout(() => {
            const library = useLibraryStore.getState();
            if (!library.expandedIds.includes(folderId)) {
              library.setExpandedIds([...library.expandedIds, folderId]);
            }
            hoverTimer.current = null;
            hoveredFolderId.current = null;
          }, 550);
        }
      } else if (hoverTimer.current !== null) {
        window.clearTimeout(hoverTimer.current);
        hoverTimer.current = null;
        hoveredFolderId.current = null;
      }
    };
    const finish = () => {
      if (active) {
        suppressTreeClickRef.current = true;
        window.setTimeout(() => {
          suppressTreeClickRef.current = false;
        }, 0);
        const source = draggedItemRef.current;
        const target = dropTargetRef.current;
        if (source && target) {
          void commitTreeDrop(source, target);
        }
      }
      document.body.style.userSelect = previousUserSelect;
      draggedItemRef.current = null;
      setDraggedItem(null);
      clearDropTarget();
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
  }, [pointerSession, clearDropTarget, commitTreeDrop]);

  useEffect(() => {
    if (section !== "history") {
      return;
    }
    let active = true;
    getHistory(1000)
      .then((entries) => {
        if (!active) return;
        setHistory(entries);
        setHistoryError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setHistoryError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [section, historyVersion]);

  const query = filter.trim().toLowerCase();
  const filteredHistory = history.filter((entry) => {
    if (!query) {
      return true;
    }
    return [
      entry.name,
      entry.method,
      entry.url,
      entry.statusText,
      String(entry.status),
    ].some((value) => value.toLowerCase().includes(query));
  });
  const historyGroups = groupHistory(filteredHistory);

  const refreshHistory = () => {
    setHistoryLoading(true);
    setHistoryVersion((current) => current + 1);
  };

  const clearAllHistory = async () => {
    const confirmed = await useDialogStore.getState().confirm({
      title: "Clear history?",
      message:
        "All recorded requests will be removed. Collections and environments are not affected.",
      confirmLabel: "Clear history",
    });
    if (!confirmed) {
      return;
    }
    try {
      await clearHistory();
      setHistory([]);
    } catch (error) {
      useToastStore
        .getState()
        .push(error instanceof Error ? error.message : String(error), "error");
    }
  };

  const createCollection = async () => {
    const name = await useDialogStore.getState().prompt({
      title: "New collection",
      label: "Collection name",
      initialValue: "My API",
      confirmLabel: "Create",
    });
    if (name?.trim()) {
      await useLibraryStore.getState().createCollection(name.trim());
    }
  };

  const onTreeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (
      event.target instanceof HTMLElement &&
      event.target.closest(
        'button, a, input, select, textarea, [contenteditable="true"]',
      )
    ) {
      return;
    }
    const rows = [
      ...event.currentTarget.querySelectorAll<HTMLElement>("[data-tree-row]"),
    ];
    if (rows.length === 0) {
      return;
    }
    const active =
      document.activeElement instanceof HTMLElement
        ? document.activeElement.closest<HTMLElement>("[data-tree-row]")
        : null;
    const index = active ? rows.indexOf(active) : -1;
    const current = index >= 0 ? rows[index] : null;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const next =
        index === -1
          ? 0
          : Math.min(rows.length - 1, Math.max(0, index + delta));
      rows[next]?.focus();
      return;
    }

    if (event.key === "ArrowRight") {
      if (!current) {
        return;
      }
      event.preventDefault();
      if (current.dataset.treeExpandable === "true") {
        if (current.dataset.treeExpanded !== "true") {
          current.click();
        } else {
          rows[index + 1]?.focus();
        }
      }
      return;
    }

    if (event.key === "ArrowLeft") {
      if (!current) {
        return;
      }
      event.preventDefault();
      if (
        current.dataset.treeExpandable === "true" &&
        current.dataset.treeExpanded === "true"
      ) {
        current.click();
        return;
      }
      const depth = Number(current.dataset.treeDepth ?? 0);
      for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
        const row = rows[cursor];
        if (row && Number(row.dataset.treeDepth ?? 0) < depth) {
          row.focus();
          break;
        }
      }
      return;
    }

    if (event.key === "Enter") {
      if (current) {
        event.preventDefault();
        current.click();
      }
      return;
    }

    if (event.key === "F2" || event.key === "Delete") {
      if (!current) {
        return;
      }
      event.preventDefault();
      const kind = current.dataset.treeKind;
      const collection = useLibraryStore
        .getState()
        .collections.find((value) => value.id === current.dataset.collectionId);
      if (!collection) {
        return;
      }
      const name = current.dataset.treeName ?? "";
      if (event.key === "F2") {
        if (kind === "collection") {
          void renameCollection(collection);
        } else if (kind === "folder") {
          void renameFolder(
            collection,
            current.dataset.itemId ?? "",
            name,
          );
        } else if (kind === "request") {
          void renameRequest(
            collection,
            current.dataset.itemId ?? "",
            name,
          );
        }
      } else if (kind === "collection") {
        void deleteCollection(collection);
      } else {
        void deleteItem(collection, current.dataset.itemId ?? "", name);
      }
      return;
    }

    if (event.key.length !== 1) {
      return;
    }

    event.preventDefault();
    window.clearTimeout(typeahead.current.timer);
    typeahead.current.buffer += event.key.toLowerCase();
    typeahead.current.timer = window.setTimeout(() => {
      typeahead.current.buffer = "";
    }, 700);
    const prefix = typeahead.current.buffer;
    const ordered = [...rows.slice(index + 1), ...rows.slice(0, index + 1)];
    const match = ordered.find((row) =>
      (row.dataset.treeName ?? "").toLowerCase().startsWith(prefix),
    );
    match?.focus();
  };

  return (
    <aside
      onClickCapture={(event) => {
        if (suppressTreeClickRef.current) {
          event.preventDefault();
          event.stopPropagation();
          suppressTreeClickRef.current = false;
        }
      }}
      className="flex w-[260px] shrink-0 flex-col overflow-hidden border-r border-[var(--border)] bg-[var(--surface)] transition-colors duration-[var(--motion-ui)] xl:w-[280px]"
    >
      <div className="flex h-[var(--toolbar-height)] items-center gap-1 border-b border-[var(--border)] px-2">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label="Hide sidebar"
          title="Hide sidebar (Ctrl+B)"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
        >
          <PanelLeft size={15} />
        </button>
        <div className="flex min-w-0 flex-1 rounded-md bg-[var(--surface-2)] p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setSection("collections")}
            aria-pressed={section === "collections"}
            className={`flex-1 rounded px-2 py-1 text-center font-medium ${
              section === "collections"
                ? "bg-[var(--surface)] text-[var(--text)]"
                : "text-[var(--text-faint)] hover:text-[var(--text-muted)]"
            }`}
          >
            Collections
          </button>
          <button
            type="button"
            onClick={() => {
              setHistoryLoading(true);
              setSection("history");
              setHistoryVersion((current) => current + 1);
            }}
            aria-pressed={section === "history"}
            className={`flex-1 rounded px-2 py-1 text-center font-medium ${
              section === "history"
                ? "bg-[var(--surface)] text-[var(--text)]"
                : "text-[var(--text-faint)] hover:text-[var(--text-muted)]"
            }`}
          >
            History
          </button>
        </div>
      </div>

      {section === "collections" ? (
        <div className="flex h-[var(--toolbar-height)] items-center gap-1.5 border-b border-[var(--border)] px-2">
          <button
            type="button"
            onClick={() => void createCollection()}
            title="New collection"
            className="flex h-[26px] shrink-0 items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[11px] text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            <Plus size={13} />
            New
          </button>
          <div className="flex h-[26px] min-w-0 flex-1 items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[var(--text-faint)] focus-within:border-[var(--accent)]">
            <Search size={12} />
            <input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Filter…"
              aria-label="Filter collections"
              className="min-w-0 flex-1 border-0 bg-transparent text-[11px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
            />
          </div>
        </div>
      ) : (
        <div className="flex h-[var(--toolbar-height)] items-center gap-1.5 border-b border-[var(--border)] px-2">
          <button
            type="button"
            onClick={refreshHistory}
            aria-label="Refresh history"
            title="Refresh history"
            className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            <RefreshCw
              size={12}
              className={historyLoading ? "animate-spin" : ""}
            />
          </button>
          <div className="flex h-[26px] min-w-0 flex-1 items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[var(--text-faint)] focus-within:border-[var(--accent)]">
            <Search size={12} />
            <input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Filter history…"
              aria-label="Filter history"
              className="min-w-0 flex-1 border-0 bg-transparent text-[11px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
            />
          </div>
          <button
            type="button"
            onClick={() => void clearAllHistory()}
            disabled={history.length === 0}
            aria-label="Clear history"
            title="Clear history"
            className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-faint)] hover:text-[var(--danger)] disabled:opacity-35"
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}

      <div
        ref={treeRef}
        role={section === "collections" ? "tree" : undefined}
        aria-label={section === "collections" ? "Collections" : undefined}
        tabIndex={section === "collections" ? 0 : undefined}
        onKeyDown={section === "collections" ? onTreeKeyDown : undefined}
        className="min-h-0 flex-1 overflow-auto px-1 py-1 outline-none"
      >
        {section === "history" ? (
          historyLoading && history.length === 0 ? (
            <div className="flex flex-col gap-2 p-3">
              <div className="h-3 w-3/4 animate-pulse rounded bg-[var(--surface-2)]" />
              <div className="h-3 w-2/3 animate-pulse rounded bg-[var(--surface-2)]" />
              <div className="h-3 w-4/5 animate-pulse rounded bg-[var(--surface-2)]" />
            </div>
          ) : historyError ? (
            <div className="p-3 text-[10px] leading-4 text-[var(--danger)]">
              {historyError}
            </div>
          ) : filteredHistory.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-5 py-10 text-center">
              <p className="text-[12px] font-medium text-[var(--text-muted)]">
                {history.length === 0 ? "No history yet" : "No matching requests"}
              </p>
              <p className="text-[11px] leading-4 text-[var(--text-faint)]">
                {history.length === 0
                  ? "Sent requests appear here with secrets redacted."
                  : "Try a different method, status or URL."}
              </p>
            </div>
          ) : (
            historyGroups.map(([label, entries]) => (
              <div key={label}>
                <div className="px-2 py-1 text-[9px] uppercase tracking-[0.08em] text-[var(--text-faint)]">
                  {label}
                </div>
                {entries.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => useRequestStore.getState().openHistory(entry)}
                    title={`${new Date(entry.ts).toLocaleString()} · ${entry.url}`}
                    className="flex w-full flex-col gap-1 rounded px-2 py-1.5 text-left hover:bg-[var(--surface-2)]"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="font-mono text-[9px] font-bold"
                        style={{ color: methodColor(entry.method) }}
                      >
                        {entry.method}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text)]">
                        {entry.name}
                      </span>
                      <span
                        className={`font-mono text-[9px] ${
                          entry.error
                            ? "text-[var(--danger)]"
                            : entry.status >= 400
                              ? "text-[var(--warning)]"
                              : "text-[var(--success)]"
                        }`}
                      >
                        {entry.error ? "ERR" : entry.status}
                      </span>
                      <span className="text-[9px] text-[var(--text-faint)]">
                        {entry.timeMs} ms
                      </span>
                    </div>
                    <div className="truncate font-mono text-[9px] text-[var(--text-faint)]">
                      {entry.url}
                    </div>
                  </button>
                ))}
              </div>
            ))
          )
        ) : !ready ? (
          <div className="flex flex-col gap-2 p-3">
            <div className="h-3 w-3/4 animate-pulse rounded bg-[var(--surface-2)]" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-[var(--surface-2)]" />
            <div className="h-3 w-4/5 animate-pulse rounded bg-[var(--surface-2)]" />
          </div>
        ) : collections.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-5 py-10 text-center">
            <FolderOpen size={22} className="text-[var(--text-faint)]" />
            <p className="text-[12px] font-medium text-[var(--text-muted)]">
              No collections yet
            </p>
            <p className="text-[11px] leading-4 text-[var(--text-faint)]">
              Collections are plain JSON files you can commit. Create one to get
              started.
            </p>
            <button
              type="button"
              onClick={() => void createCollection()}
              className="mt-1 flex h-[26px] items-center gap-1 rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-2.5 text-[11px] text-[var(--text)] hover:bg-[var(--accent)]/15"
            >
              <Plus size={12} />
              New collection
            </button>
          </div>
        ) : (
          collections.map((collection) => (
            <CollectionNode
              key={collection.id}
              collection={collection}
              expanded={query !== "" || expandedIds.includes(collection.id)}
              forceExpanded={query !== ""}
              expandedIds={expandedIds}
              query={query}
              dirty={dirtyCollectionIds.includes(collection.id)}
              activeRequest={activeRequest}
              onToggle={() => toggleExpanded(collection.id)}
              draggedItem={draggedItem}
              dropTarget={dropTarget}
              onItemDragStart={startItemDrag}
              onItemPointerDown={startItemPointerDown}
              onItemDragEnd={() => {
                draggedItemRef.current = null;
                setDraggedItem(null);
                clearDropTarget();
              }}
              onItemDragOver={dragOverItem}
              onCollectionDragOver={dragOverCollection}
              onDrop={(event) => void dropItem(event, collection.id)}
              onDragLeave={handleDragLeave}
            />
          ))
        )}
      </div>

      <div className="flex h-[var(--compact-height)] shrink-0 items-center overflow-hidden truncate border-t border-[var(--border)] px-3 text-[10px] text-[var(--text-faint)]" title={root}>
        Local library
      </div>
    </aside>
  );
}

function groupHistory(
  entries: HistoryEntry_Serialize[],
): Array<[string, HistoryEntry_Serialize[]]> {
  const groups = new Map<string, HistoryEntry_Serialize[]>();
  for (const entry of entries) {
    const label = historyDayLabel(entry.ts);
    const group = groups.get(label);
    if (group) {
      group.push(entry);
    } else {
      groups.set(label, [entry]);
    }
  }
  return [...groups.entries()];
}

function historyDayLabel(ts: string): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) {
    return "Unknown date";
  }
  const today = new Date();
  const startOfDay = (value: Date) =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const difference = Math.round(
    (startOfDay(today) - startOfDay(date)) / 86_400_000,
  );
  if (difference === 0) {
    return "Today";
  }
  if (difference === 1) {
    return "Yesterday";
  }
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

type TreeDropTarget = TreeItemDropTarget & {
  collectionId: string;
  itemId: string;
  kind: "collection" | "folder" | "request";
};

type ActiveTreeRequest = { collectionId: string; requestId: string };

type TreeDndProps = {
  draggedItem: { collectionId: string; itemId: string } | null;
  dropTarget: TreeDropTarget | null;
  onItemDragStart: (
    event: DragEvent<HTMLDivElement>,
    collectionId: string,
    itemId: string,
  ) => void;
  onItemPointerDown: (
    event: ReactPointerEvent<HTMLDivElement>,
    collectionId: string,
    itemId: string,
  ) => void;
  onItemDragEnd: () => void;
  onItemDragOver: (
    event: DragEvent<HTMLDivElement>,
    collectionId: string,
    parentId: string | null,
    itemId: string,
    kind: "request" | "folder",
  ) => void;
  onDrop: (event: DragEvent<HTMLDivElement>) => void;
  onDragLeave: (event: DragEvent<HTMLDivElement>) => void;
};

type CollectionNodeProps = TreeDndProps & {
  collection: Collection;
  onCollectionDragOver: (
    event: DragEvent<HTMLDivElement>,
    collectionId: string,
  ) => void;
  expanded: boolean;
  forceExpanded: boolean;
  expandedIds: string[];
  query: string;
  dirty: boolean;
  activeRequest: ActiveTreeRequest | null;
  onToggle: () => void;
};

function CollectionNode({
  collection,
  expanded,
  forceExpanded,
  expandedIds,
  query,
  dirty,
  activeRequest,
  onToggle,
  draggedItem,
  dropTarget,
  onItemDragStart,
  onItemPointerDown,
  onItemDragEnd,
  onItemDragOver,
  onCollectionDragOver,
  onDrop,
  onDragLeave,
}: CollectionNodeProps) {
  const items = filterItems(collection.items, query);
  const nameMatches = matchesText(collection.name, query);

  if (query && !nameMatches && items.length === 0) {
    return null;
  }

  const visibleItems = nameMatches && query ? collection.items : items;
  const total = countRequests(collection);

  return (
    <div>
      <div
        role="treeitem"
        aria-expanded={expanded}
        aria-level={1}
        tabIndex={-1}
        data-tree-row
        data-tree-name={collection.name}
        data-tree-kind="collection"
        title={collection.name}
        data-collection-id={collection.id}
        data-tree-depth={0}
        data-tree-expandable="true"
        data-tree-expanded={String(expanded)}
        className={`group relative flex h-[28px] items-center gap-1 rounded px-1 text-[12px] outline-none hover:bg-[var(--surface-2)] focus:bg-[var(--surface-2)] focus-visible:ring-1 focus-visible:ring-[var(--accent)] ${
          dropTarget?.collectionId === collection.id &&
          dropTarget.itemId === collection.id
            ? "bg-[var(--accent)]/10 ring-1 ring-inset ring-[var(--accent)]"
            : ""
        }`}
        onClick={onToggle}
        onDragOver={(event) => onCollectionDragOver(event, collection.id)}
        onDragEnter={(event) => onCollectionDragOver(event, collection.id)}
        onDrop={onDrop}
        onDragLeave={onDragLeave}
      >
        <button
          type="button"
          aria-label={expanded ? "Collapse collection" : "Expand collection"}
          className="flex h-5 w-5 items-center justify-center text-[var(--text-faint)]"
        >
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        {expanded ? (
          <FolderOpen size={14} className="text-[var(--text-muted)]" />
        ) : (
          <Folder size={14} className="text-[var(--text-muted)]" />
        )}
        <span className="min-w-0 flex-1 truncate font-medium">{collection.name}</span>
        {collection.scripts.preRequest.trim() ||
        collection.scripts.tests.trim() ? (
          <span
            title="Collection has scripts"
            className="rounded border border-[var(--border)] px-1 font-mono text-[8px] text-[var(--text-faint)]"
          >
            {"{}"}
          </span>
        ) : null}
        {dirty ? (
          <span
            title="Script changed variables; open the variables editor and save to persist"
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--warning)]"
          />
        ) : null}
        <span className="text-[9px] text-[var(--text-faint)]">{total}</span>
        <CollectionMenu collection={collection} />
      </div>

      {expanded ? (
        <div
          role="group"
          className="ml-3 border-l border-[var(--border)] pl-1"
        >
          {visibleItems.map((item) => (
            <TreeItem
              key={item.id}
              collectionId={collection.id}
              collection={collection}
              item={item}
              parentId={null}
              depth={1}
              expandedIds={expandedIds}
              forceExpanded={forceExpanded}
              query={query}
              activeRequest={activeRequest}
              draggedItem={draggedItem}
              dropTarget={dropTarget}
              onItemDragStart={onItemDragStart}
              onItemPointerDown={onItemPointerDown}
              onItemDragEnd={onItemDragEnd}
              onItemDragOver={onItemDragOver}
              onDrop={onDrop}
              onDragLeave={onDragLeave}
            />
          ))}
          {visibleItems.length === 0 ? (
            <p className="px-3 py-2 text-[10px] text-[var(--text-faint)]">
              Empty collection
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

type TreeItemProps = TreeDndProps & {
  collectionId: string;
  collection: Collection;
  item: Item;
  parentId: string | null;
  depth: number;
  expandedIds: string[];
  forceExpanded: boolean;
  query: string;
  activeRequest: ActiveTreeRequest | null;
};

function TreeItem({
  collectionId,
  collection,
  item,
  parentId,
  depth,
  expandedIds,
  forceExpanded,
  query,
  activeRequest,
  draggedItem,
  dropTarget,
  onItemDragStart,
  onItemPointerDown,
  onItemDragEnd,
  onItemDragOver,
  onDrop,
  onDragLeave,
}: TreeItemProps) {
  const isDragging =
    draggedItem?.collectionId === collectionId && draggedItem.itemId === item.id;
  const isTarget =
    dropTarget?.collectionId === collectionId && dropTarget.itemId === item.id;
  const active =
    item.type === "request" &&
    activeRequest?.collectionId === collectionId &&
    activeRequest.requestId === item.id;
  const dropProps = {
    draggable: false,
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) =>
      onItemPointerDown(event, collectionId, item.id),
    onDragStart: (event: DragEvent<HTMLDivElement>) =>
      onItemDragStart(event, collectionId, item.id),
    onDragEnd: onItemDragEnd,
    onDragOver: (event: DragEvent<HTMLDivElement>) =>
      onItemDragOver(event, collectionId, parentId, item.id, item.type),
    onDragEnter: (event: DragEvent<HTMLDivElement>) =>
      onItemDragOver(event, collectionId, parentId, item.id, item.type),
    onDrop,
    onDragLeave: onDragLeave,
  };

  if (item.type === "request") {
    return (
      <div
        role="treeitem"
        aria-level={depth + 1}
        tabIndex={-1}
        data-tree-row
        data-tree-name={item.name}
        data-tree-kind="request"
        title={item.name}
        aria-current={active ? "page" : undefined}
        data-collection-id={collectionId}
        data-item-id={item.id}
        data-tree-parent-id={parentId ?? ""}
        data-tree-depth={depth}
        data-tree-expandable="false"
        className={`group relative flex h-[28px] items-center gap-1 rounded px-1 text-[12px] outline-none hover:bg-[var(--surface-2)] focus:bg-[var(--surface-2)] focus-visible:ring-1 focus-visible:ring-[var(--accent)] ${active ? "bg-[var(--accent)]/10 text-[var(--text)] ring-1 ring-inset ring-[var(--accent)]/40" : ""} ${isDragging ? "opacity-40" : ""}`}
        style={{ paddingLeft: depth * 10 }}
        onClick={() =>
          useRequestStore.getState().openRequest(collectionId, item.id)
        }
        {...dropProps}
      >
        <span
          className="w-[30px] shrink-0 font-mono text-[9px] font-bold"
          style={{ color: requestBadge(item.protocol, item.method).color }}
        >
          {requestBadge(item.protocol, item.method).label}
        </span>
        <span className="min-w-0 flex-1 truncate text-[var(--text)]">{item.name}</span>
        <RequestMenu collection={collection} requestId={item.id} name={item.name} />
        <DropIndicator target={dropTarget} collectionId={collectionId} itemId={item.id} />
      </div>
    );
  }

  const expanded = forceExpanded || expandedIds.includes(item.id);
  const visibleChildren = query
    ? filterItems(item.items, query)
    : item.items;

  return (
    <div>
      <div
        role="treeitem"
        aria-expanded={expanded}
        aria-level={depth + 1}
        tabIndex={-1}
        data-tree-row
        data-tree-name={item.name}
        data-tree-kind="folder"
        title={item.name}
        data-collection-id={collectionId}
        data-item-id={item.id}
        data-tree-parent-id={parentId ?? ""}
        data-tree-depth={depth}
        data-tree-expandable="true"
        data-tree-expanded={String(expanded)}
        className={`group relative flex h-[28px] items-center gap-1 rounded px-1 text-[12px] outline-none hover:bg-[var(--surface-2)] focus:bg-[var(--surface-2)] focus-visible:ring-1 focus-visible:ring-[var(--accent)] ${isDragging ? "opacity-40" : ""} ${
          isTarget && dropTarget?.position === "inside"
            ? "bg-[var(--accent)]/10 ring-1 ring-inset ring-[var(--accent)]"
            : ""
        }`}
        style={{ paddingLeft: depth * 10 }}
        onClick={() => useLibraryStore.getState().toggleExpanded(item.id)}
        {...dropProps}
      >
        <span className="flex h-5 w-5 items-center justify-center text-[var(--text-faint)]">
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </span>
        {expanded ? (
          <FolderOpen size={14} className="text-[var(--text-muted)]" />
        ) : (
          <Folder size={14} className="text-[var(--text-muted)]" />
        )}
        <span className="min-w-0 flex-1 truncate">{item.name}</span>
        {item.scripts.preRequest.trim() || item.scripts.tests.trim() ? (
          <span
            title="Folder has scripts"
            className="rounded border border-[var(--border)] px-1 font-mono text-[8px] text-[var(--text-faint)]"
          >
            {"{}"}
          </span>
        ) : null}
        <FolderMenu collection={collection} folderId={item.id} name={item.name} />
        <DropIndicator target={dropTarget} collectionId={collectionId} itemId={item.id} />
      </div>

      {expanded ? (
        <div
          role="group"
          className="ml-3 border-l border-[var(--border)] pl-1"
        >
          {visibleChildren.map((child) => (
            <TreeItem
              key={child.id}
              collectionId={collectionId}
              collection={collection}
              item={child}
              parentId={item.id}
              depth={depth + 1}
              expandedIds={expandedIds}
              forceExpanded={forceExpanded}
              query={query}
              activeRequest={activeRequest}
              draggedItem={draggedItem}
              dropTarget={dropTarget}
              onItemDragStart={onItemDragStart}
              onItemPointerDown={onItemPointerDown}
              onItemDragEnd={onItemDragEnd}
              onItemDragOver={onItemDragOver}
              onDrop={onDrop}
              onDragLeave={onDragLeave}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function DropIndicator({
  target,
  collectionId,
  itemId,
}: {
  target: TreeDropTarget | null;
  collectionId: string;
  itemId: string;
}) {
  if (
    !target ||
    target.collectionId !== collectionId ||
    target.itemId !== itemId ||
    target.position === "inside"
  ) {
    return null;
  }
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute left-1 right-1 h-0.5 rounded bg-[var(--accent)] ${
        target.position === "before" ? "-top-px" : "-bottom-px"
      }`}
    />
  );
}

function CollectionMenu({ collection }: { collection: Collection }) {
  return (
    <NodeMenu
      label={`Actions for ${collection.name}`}
      actions={[
        {
          label: "New request",
          icon: <FilePlus2 size={12} />,
          children: [
            {
              label: "HTTP request",
              onSelect: () => void createRequest(collection, null, "http"),
            },
            {
              label: "WebSocket",
              icon: <ArrowLeftRight size={12} />,
              onSelect: () => void createRequest(collection, null, "websocket"),
            },
            {
              label: "gRPC",
              icon: <Boxes size={12} />,
              onSelect: () => void createRequest(collection, null, "grpc"),
            },
          ],
        },
        {
          label: "New folder",
          icon: <FolderPlus size={12} />,
          onSelect: () => void createFolder(collection, null),
        },
        {
          label: "Edit variables…",
          icon: <Braces size={12} />,
          onSelect: () =>
            useScopeVariablesStore
              .getState()
              .open(collection.id, null, `${collection.name} variables`),
        },
        {
          label: "Edit auth…",
          icon: <KeyRound size={12} />,
          onSelect: () =>
            useAuthEditorStore
              .getState()
              .open(collection.id, null, `Auth · ${collection.name}`),
        },
        {
          label: "Edit scripts…",
          icon: <Code2 size={12} />,
          onSelect: () =>
            useScriptEditorStore
              .getState()
              .open(collection.id, null, `Scripts · ${collection.name}`),
        },
        {
          label: "Run collection…",
          icon: <Play size={12} />,
          onSelect: () =>
            useRunnerStore
              .getState()
              .openFor({
                collectionId: collection.id,
                folderId: null,
                label: collection.name,
              }),
        },
        {
          label: "Export collection…",
          icon: <Download size={12} />,
          children: [
            {
              label: "Nixman JSON (includes WebSocket)",
              onSelect: () => void exportCollectionToNixman(collection),
            },
            {
              label: "HTTP to Postman v2.1…",
              onSelect: () => void exportCollectionToPostman(collection),
            },
          ],
        },
        {
          label: "Rename",
          icon: <Pencil size={12} />,
          onSelect: () => void renameCollection(collection),
        },
        {
          label: "Delete",
          icon: <Trash2 size={12} />,
          danger: true,
          onSelect: () => void deleteCollection(collection),
        },
      ]}
    />
  );
}

function FolderMenu({
  collection,
  folderId,
  name,
}: {
  collection: Collection;
  folderId: string;
  name: string;
}) {
  return (
    <NodeMenu
      label={`Actions for folder ${name}`}
      actions={[
        {
          label: "New request",
          icon: <FilePlus2 size={12} />,
          children: [
            {
              label: "HTTP request",
              onSelect: () => void createRequest(collection, folderId, "http"),
            },
            {
              label: "WebSocket",
              icon: <ArrowLeftRight size={12} />,
              onSelect: () => void createRequest(collection, folderId, "websocket"),
            },
            {
              label: "gRPC",
              icon: <Boxes size={12} />,
              onSelect: () => void createRequest(collection, folderId, "grpc"),
            },
          ],
        },
        {
          label: "New folder",
          icon: <FolderPlus size={12} />,
          onSelect: () => void createFolder(collection, folderId),
        },
        {
          label: "Edit variables…",
          icon: <Braces size={12} />,
          onSelect: () =>
            useScopeVariablesStore
              .getState()
              .open(collection.id, folderId, `${name} variables`),
        },
        {
          label: "Edit auth…",
          icon: <KeyRound size={12} />,
          onSelect: () =>
            useAuthEditorStore
              .getState()
              .open(collection.id, folderId, `Auth · ${name}`),
        },
        {
          label: "Edit scripts…",
          icon: <Code2 size={12} />,
          onSelect: () =>
            useScriptEditorStore
              .getState()
              .open(collection.id, folderId, `Scripts · ${name}`),
        },
        {
          label: "Run folder…",
          icon: <Play size={12} />,
          onSelect: () =>
            useRunnerStore
              .getState()
              .openFor({
                collectionId: collection.id,
                folderId,
                label: name,
              }),
        },
        {
          label: "Duplicate",
          icon: <Copy size={12} />,
          onSelect: () => void duplicateNode(collection, folderId, "folder"),
        },
        {
          label: "Rename",
          icon: <Pencil size={12} />,
          onSelect: () => void renameFolder(collection, folderId, name),
        },
        {
          label: "Delete",
          icon: <Trash2 size={12} />,
          danger: true,
          onSelect: () => void deleteItem(collection, folderId, name),
        },
      ]}
    />
  );
}

function RequestMenu({
  collection,
  requestId,
  name,
}: {
  collection: Collection;
  requestId: string;
  name: string;
}) {
  return (
    <NodeMenu
      label={`Actions for request ${name}`}
      actions={[
        {
          label: "Open",
          onSelect: () =>
            useRequestStore.getState().openRequest(collection.id, requestId),
        },
        {
          label: "Duplicate",
          icon: <Copy size={12} />,
          onSelect: () => void duplicateNode(collection, requestId, "request"),
        },
        {
          label: "Rename",
          icon: <Pencil size={12} />,
          onSelect: () => void renameRequest(collection, requestId, name),
        },
        {
          label: "Delete",
          icon: <Trash2 size={12} />,
          danger: true,
          onSelect: () => void deleteItem(collection, requestId, name),
        },
      ]}
    />
  );
}

type MenuAction = {
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  onSelect?: () => void;
  children?: MenuAction[];
};

function NodeMenu({ label, actions }: { label: string; actions: MenuAction[] }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={label}
          onClick={(event) => event.stopPropagation()}
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-faint)] opacity-0 hover:bg-[var(--surface)] hover:text-[var(--text)] group-hover:opacity-100 data-[state=open]:opacity-100"
        >
          <MoreHorizontal size={13} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={4}
          onClick={(event) => event.stopPropagation()}
          className="z-50 min-w-[160px] rounded-md border border-[var(--border-strong)] bg-[var(--surface-2)] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.35)]"
        >
          {actions.map((action) =>
            action.children ? (
              <DropdownMenu.Sub key={action.label}>
                <DropdownMenu.SubTrigger
                  className="flex cursor-default items-center gap-2 rounded px-2 py-1.5 text-[11px] text-[var(--text)] outline-none data-[highlighted]:bg-[var(--surface)]"
                >
                  {action.icon}
                  <span className="flex-1 text-left">{action.label}</span>
                  <ChevronRight size={11} className="text-[var(--text-faint)]" />
                </DropdownMenu.SubTrigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.SubContent
                    sideOffset={4}
                    className="z-50 min-w-[170px] rounded-md border border-[var(--border-strong)] bg-[var(--surface-2)] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.35)]"
                  >
                    {action.children.map((child) => (
                      <DropdownMenu.Item
                        key={child.label}
                        onSelect={child.onSelect}
                        className="flex cursor-default items-center gap-2 rounded px-2 py-1.5 text-[11px] text-[var(--text)] outline-none data-[highlighted]:bg-[var(--surface)]"
                      >
                        {child.icon}
                        <span className="flex-1">{child.label}</span>
                      </DropdownMenu.Item>
                    ))}
                  </DropdownMenu.SubContent>
                </DropdownMenu.Portal>
              </DropdownMenu.Sub>
            ) : (
              <DropdownMenu.Item
                key={action.label}
                onSelect={action.onSelect}
                className={`flex cursor-default items-center gap-2 rounded px-2 py-1.5 text-[11px] outline-none data-[highlighted]:bg-[var(--surface)] ${
                  action.danger ? "text-[var(--danger)]" : "text-[var(--text)]"
                }`}
              >
                {action.icon}
                <span className="flex-1">{action.label}</span>
              </DropdownMenu.Item>
            ),
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

async function createFolder(
  collection: Collection,
  parentId: string | null,
): Promise<void> {
  const name = await useDialogStore.getState().prompt({
    title: "New folder",
    label: "Folder name",
    initialValue: "New folder",
    confirmLabel: "Create",
  });
  if (!name?.trim()) {
    return;
  }

  const folder = newFolderItem(name.trim());
  const ok = await useLibraryStore
    .getState()
    .updateCollection(collection.id, (current) =>
      addItem(current, parentId, folder),
    );
  if (ok) {
    const expanded = useLibraryStore.getState().expandedIds;
    useLibraryStore.getState().setExpandedIds([
      ...new Set(
        [collection.id, folder.id, parentId].filter(
          (value): value is string => Boolean(value),
        ),
      ),
      ...expanded,
    ]);
  }
}

async function createRequest(
  collection: Collection,
  parentId: string | null,
  protocol: RequestProtocol = "http",
): Promise<void> {
  const request = {
    ...newRequestItem(
      protocol === "websocket"
        ? "New WebSocket"
        : protocol === "grpc"
          ? "New gRPC"
          : "New Request",
      protocol === "grpc" ? "POST" : "GET",
      "",
      requestSettingsFromApp(useLibraryStore.getState().settings),
    ),
    protocol,
    ...(protocol === "grpc" ? { grpc: emptyGrpcConfig() } : {}),
  };
  const ok = await useLibraryStore
    .getState()
    .updateCollection(collection.id, (current) =>
      addItem(current, parentId, request),
    );
  if (ok) {
    const expanded = useLibraryStore.getState().expandedIds;
    useLibraryStore.getState().setExpandedIds([
      ...new Set(
        [collection.id, parentId].filter(
          (value): value is string => Boolean(value),
        ),
      ),
      ...expanded,
    ]);
    useRequestStore.getState().openRequest(collection.id, request.id);
  }
}

async function renameCollection(collection: Collection): Promise<void> {
  const name = await useDialogStore.getState().prompt({
    title: "Rename collection",
    label: "Collection name",
    initialValue: collection.name,
    confirmLabel: "Rename",
  });
  if (!name?.trim()) {
    return;
  }
  await useLibraryStore.getState().updateCollection(collection.id, (current) => ({
    ...current,
    name: name.trim(),
  }));
}

async function renameFolder(
  collection: Collection,
  folderId: string,
  currentName: string,
): Promise<void> {
  const name = await useDialogStore.getState().prompt({
    title: "Rename folder",
    label: "Folder name",
    initialValue: currentName,
    confirmLabel: "Rename",
  });
  if (!name?.trim()) {
    return;
  }
  await useLibraryStore
    .getState()
    .updateCollection(collection.id, (current) =>
      renameItem(current, folderId, name.trim()),
    );
}

async function renameRequest(
  collection: Collection,
  requestId: string,
  currentName: string,
): Promise<void> {
  const name = await useDialogStore.getState().prompt({
    title: "Rename request",
    label: "Request name",
    initialValue: currentName,
    confirmLabel: "Rename",
  });
  if (!name?.trim()) {
    return;
  }
  const updated = await useLibraryStore
    .getState()
    .updateCollection(collection.id, (current) =>
      renameItem(current, requestId, name.trim()),
    );
  if (updated) {
    useRequestStore
      .getState()
      .syncRequestName(collection.id, requestId, name.trim());
  }
}

async function duplicateNode(
  collection: Collection,
  itemId: string,
  kind: "request" | "folder",
): Promise<void> {
  let duplicatedId = "";
  const ok = await useLibraryStore.getState().updateCollection(
    collection.id,
    (current) => {
      const result = duplicateItem(current, itemId);
      if (!result) {
        return current;
      }
      duplicatedId = result.duplicatedId;
      return result.collection;
    },
  );
  if (!ok || !duplicatedId) {
    return;
  }
  const expanded = useLibraryStore.getState().expandedIds;
  useLibraryStore
    .getState()
    .setExpandedIds([...new Set([...expanded, collection.id])]);
  if (kind === "request") {
    useRequestStore.getState().openRequest(collection.id, duplicatedId);
  }
  useToastStore
    .getState()
    .push(kind === "request" ? "Request duplicated" : "Folder duplicated", "success");
}

async function deleteItem(
  collection: Collection,
  itemId: string,
  name: string,
): Promise<void> {
  const item = findItem(collection, itemId);
  if (!item) {
    return;
  }

  const isFolder = item.type === "folder";
  const ids = collectRequestIds(item);
  const confirmed = await useDialogStore.getState().confirm({
    title: isFolder ? "Delete folder?" : "Delete request?",
    message: isFolder
      ? `"${name}" and ${ids.length} request(s) will be deleted. This cannot be undone.`
      : `"${name}" will be deleted from the collection. This cannot be undone.`,
    confirmLabel: "Delete",
  });
  if (!confirmed) {
    return;
  }

  const ok = await useLibraryStore
    .getState()
    .updateCollection(collection.id, (current) => removeItem(current, itemId));
  if (ok) {
    useRequestStore.getState().closeTabsForRequests(ids);
  }
}

async function deleteCollection(collection: Collection): Promise<void> {
  const ids = collectionRequestIds(collection);
  const confirmed = await useDialogStore.getState().confirm({
    title: "Delete collection?",
    message: `"${collection.name}" with ${ids.length} request(s) will be deleted. This cannot be undone.`,
    confirmLabel: "Delete collection",
  });
  if (!confirmed) {
    return;
  }
  const ok = await useLibraryStore.getState().deleteCollection(collection.id);
  if (ok) {
    useRequestStore.getState().closeTabsForRequests(ids);
  }
}

function matchesText(value: string, query: string): boolean {
  return query === "" || value.toLowerCase().includes(query);
}

function filterItems(items: Item[], query: string): Item[] {
  if (!query) {
    return items;
  }

  return items.flatMap((item): Item[] => {
    if (item.type === "request") {
      return matchesText(item.name, query) ||
        matchesText(item.url.raw, query) ||
        matchesText(item.method, query) ||
        matchesText(item.protocol, query)
        ? [item]
        : [];
    }

    const children = filterItems(item.items, query);
    if (matchesText(item.name, query)) {
      return [item];
    }
    return children.length > 0 ? [{ ...item, items: children }] : [];
  });
}
