import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Braces,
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
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import {
  addItem,
  collectRequestIds,
  collectionRequestIds,
  countRequests,
  duplicateItem,
  findItem,
  newFolderItem,
  newRequestItem,
  removeItem,
  renameItem,
} from "@/lib/collection";
import type {
  Collection_Serialize as Collection,
  HistoryEntry_Serialize,
  Item_Serialize as Item,
} from "@/lib/ipc/bindings";
import { clearHistory, getHistory } from "@/lib/ipc/http";
import { methodColor } from "@/lib/method";
import { exportCollectionToPostman } from "@/lib/postman";
import { requestSettingsFromApp } from "@/lib/requestSettings";
import { useAuthEditorStore } from "@/stores/authEditor";
import { useDialogStore } from "@/stores/dialog";
import { useLibraryStore } from "@/stores/library";
import { useRequestStore } from "@/stores/request";
import { useScopeVariablesStore } from "@/stores/scopeVariables";
import { useScriptEditorStore } from "@/stores/scriptEditor";
import { useToastStore } from "@/stores/toast";

export function Sidebar() {
  const collections = useLibraryStore((state) => state.collections);
  const expandedIds = useLibraryStore((state) => state.expandedIds);
  const filter = useLibraryStore((state) => state.filter);
  const ready = useLibraryStore((state) => state.ready);
  const root = useLibraryStore((state) => state.root);
  const setFilter = useLibraryStore((state) => state.setFilter);
  const toggleExpanded = useLibraryStore((state) => state.toggleExpanded);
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
    <aside className="flex w-[260px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] transition-colors duration-200 xl:w-[280px]">
      <div className="flex h-[38px] items-center border-b border-[var(--border)] px-2">
        <div className="flex flex-1 rounded-md bg-[var(--surface-2)] p-0.5 text-[11px]">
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
        <div className="flex items-center gap-1.5 border-b border-[var(--border)] px-2 py-1.5">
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
        <div className="flex items-center gap-1.5 border-b border-[var(--border)] px-2 py-1.5">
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
              onToggle={() => toggleExpanded(collection.id)}
            />
          ))
        )}
      </div>

      <div className="truncate border-t border-[var(--border)] px-3 py-2 text-[10px] text-[var(--text-faint)]" title={root}>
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

type CollectionNodeProps = {
  collection: Collection;
  expanded: boolean;
  forceExpanded: boolean;
  expandedIds: string[];
  query: string;
  dirty: boolean;
  onToggle: () => void;
};

function CollectionNode({
  collection,
  expanded,
  forceExpanded,
  expandedIds,
  query,
  dirty,
  onToggle,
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
        data-collection-id={collection.id}
        data-tree-depth={0}
        data-tree-expandable="true"
        data-tree-expanded={String(expanded)}
        className="group flex h-[28px] items-center gap-1 rounded px-1 text-[12px] text-[var(--text)] outline-none hover:bg-[var(--surface-2)] focus:bg-[var(--surface-2)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
        onClick={onToggle}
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
              depth={1}
              expandedIds={expandedIds}
              forceExpanded={forceExpanded}
              query={query}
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

type TreeItemProps = {
  collectionId: string;
  collection: Collection;
  item: Item;
  depth: number;
  expandedIds: string[];
  forceExpanded: boolean;
  query: string;
};

function TreeItem({
  collectionId,
  collection,
  item,
  depth,
  expandedIds,
  forceExpanded,
  query,
}: TreeItemProps) {
  if (item.type === "request") {
    return (
      <div
        role="treeitem"
        aria-level={depth + 1}
        tabIndex={-1}
        data-tree-row
        data-tree-name={item.name}
        data-tree-kind="request"
        data-collection-id={collectionId}
        data-item-id={item.id}
        data-tree-depth={depth}
        data-tree-expandable="false"
        className="group flex h-[28px] items-center gap-1 rounded px-1 text-[12px] outline-none hover:bg-[var(--surface-2)] focus:bg-[var(--surface-2)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
        style={{ paddingLeft: depth * 10 }}
        onClick={() =>
          useRequestStore.getState().openRequest(collectionId, item.id)
        }
      >
        <span
          className="w-[30px] shrink-0 font-mono text-[9px] font-bold"
          style={{ color: methodColor(item.method) }}
        >
          {item.method}
        </span>
        <span className="min-w-0 flex-1 truncate text-[var(--text)]">{item.name}</span>
        <RequestMenu collection={collection} requestId={item.id} name={item.name} />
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
        data-collection-id={collectionId}
        data-item-id={item.id}
        data-tree-depth={depth}
        data-tree-expandable="true"
        data-tree-expanded={String(expanded)}
        className="group flex h-[28px] items-center gap-1 rounded px-1 text-[12px] text-[var(--text)] outline-none hover:bg-[var(--surface-2)] focus:bg-[var(--surface-2)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
        style={{ paddingLeft: depth * 10 }}
        onClick={() => useLibraryStore.getState().toggleExpanded(item.id)}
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
              depth={depth + 1}
              expandedIds={expandedIds}
              forceExpanded={forceExpanded}
              query={query}
            />
          ))}
        </div>
      ) : null}
    </div>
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
          onSelect: () => void createRequest(collection, null),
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
          label: "Export to Postman…",
          icon: <Download size={12} />,
          onSelect: () => void exportCollectionToPostman(collection),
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
          onSelect: () => void createRequest(collection, folderId),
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
  onSelect: () => void;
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
          {actions.map((action) => (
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
          ))}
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
): Promise<void> {
  const request = newRequestItem(
    "New Request",
    "GET",
    "",
    requestSettingsFromApp(useLibraryStore.getState().settings),
  );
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
        matchesText(item.method, query)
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
