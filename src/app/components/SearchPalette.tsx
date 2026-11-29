import { ArrowDown, CornerDownLeft, Search } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import {
  type Collection_Serialize as Collection,
  type HistoryEntry_Serialize,
  type Item_Serialize as Item,
  type RequestProtocol,
} from "@/lib/ipc/bindings";
import { getHistory } from "@/lib/ipc/http";
import { methodColor } from "@/lib/method";
import { requestBadge } from "@/lib/protocol";
import { useLibraryStore } from "@/stores/library";
import { useRequestStore } from "@/stores/request";
import { useSearchPaletteStore } from "@/stores/searchPalette";
import { useToastStore } from "@/stores/toast";

import { Modal } from "./ui/Modal";

type RequestHit = {
  kind: "request";
  key: string;
  name: string;
  method: string;
  protocol: RequestProtocol;
  url: string;
  collectionId: string;
  requestId: string;
  ancestorIds: string[];
  path: string;
  search: string;
};

type HistoryHit = {
  kind: "history";
  key: string;
  entry: HistoryEntry_Serialize;
  search: string;
};

type Hit = RequestHit | HistoryHit;

const MAX_REQUESTS = 20;
const MAX_HISTORY = 10;

function collectRequests(collections: Collection[]): RequestHit[] {
  const hits: RequestHit[] = [];
  const walk = (
    collection: Collection,
    items: Item[],
    ancestorIds: string[],
    labels: string[],
  ) => {
    for (const item of items) {
      if (item.type === "folder") {
        walk(
          collection,
          item.items,
          [...ancestorIds, item.id],
          [...labels, item.name],
        );
        continue;
      }
      const url = item.url.raw;
      const path = [collection.name, ...labels].join(" / ");
      hits.push({
        kind: "request",
        key: `request:${collection.id}:${item.id}`,
        name: item.name,
        method: item.method,
        protocol: item.protocol,
        url,
        collectionId: collection.id,
        requestId: item.id,
        ancestorIds,
        path,
        search: `${item.name} ${item.method} ${item.protocol} ${url} ${path}`.toLowerCase(),
      });
    }
  };
  for (const collection of collections) {
    walk(collection, collection.items, [collection.id], []);
  }
  return hits;
}

function historyHit(entry: HistoryEntry_Serialize): HistoryHit {
  return {
    kind: "history",
    key: `history:${entry.id}`,
    entry,
    search: `${entry.name} ${entry.method} ${entry.url} ${entry.statusText} ${entry.status}`.toLowerCase(),
  };
}

function openRequestHit(hit: RequestHit) {
  const library = useLibraryStore.getState();
  library.setFilter("");
  library.setExpandedIds([...library.expandedIds, ...hit.ancestorIds]);
  useRequestStore.getState().openRequest(hit.collectionId, hit.requestId);
}

export function SearchPalette() {
  const open = useSearchPaletteStore((state) => state.open);
  const closePalette = useSearchPaletteStore((state) => state.closePalette);
  const collections = useLibraryStore((state) => state.collections);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [history, setHistory] = useState<HistoryEntry_Serialize[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    let active = true;
    getHistory(1000)
      .then((entries) => {
        if (active) {
          setHistory(entries);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          useToastStore
            .getState()
            .push(
              error instanceof Error ? error.message : String(error),
              "error",
            );
        }
      })
      .finally(() => {
        if (active) {
          setHistoryLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [open]);

  const requests = useMemo(() => collectRequests(collections), [collections]);
  const needle = query.trim().toLowerCase();

  const requestHits = useMemo(
    () =>
      requests
        .filter((hit) => !needle || hit.search.includes(needle))
        .slice(0, needle ? MAX_REQUESTS : 6),
    [requests, needle],
  );
  const historyHits = useMemo(
    () =>
      history
        .map(historyHit)
        .filter((hit) => !needle || hit.search.includes(needle))
        .slice(0, needle ? MAX_HISTORY : 6),
    [history, needle],
  );
  const hits: Hit[] = [...requestHits, ...historyHits];
  const activeIndex = hits.length === 0 ? 0 : Math.min(selected, hits.length - 1);

  useEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>(
      `[data-search-index="${activeIndex}"]`,
    );
    node?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (!open) {
    return null;
  }

  const choose = (hit: Hit) => {
    closePalette();
    if (hit.kind === "request") {
      openRequestHit(hit);
    } else {
      useRequestStore.getState().openHistory(hit.entry);
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelected((current) =>
        hits.length === 0 ? 0 : (Math.min(current, hits.length - 1) + 1) % hits.length,
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((current) =>
        hits.length === 0
          ? 0
          : (Math.min(current, hits.length - 1) - 1 + hits.length) % hits.length,
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      const hit = hits[activeIndex];
      if (hit) {
        choose(hit);
      }
    }
  };

  return (
    <Modal
      title="Search collections and history"
      onClose={closePalette}
      widthClass="max-w-[620px]"
    >
      <div className="flex flex-col">
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2.5">
          <Search size={15} className="text-[var(--text-faint)]" />
          <input
            ref={inputRef}
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(0);
            }}
            onKeyDown={onKeyDown}
            aria-label="Global search"
            placeholder="Search requests by name, URL or collection…"
            className="search-palette-input h-7 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1 text-[12px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)] focus:outline-none"
          />
          <kbd>Ctrl K</kbd>
        </div>

        <div
          ref={listRef}
          role="listbox"
          aria-label="Search results"
          className="max-h-[380px] min-h-[120px] overflow-auto py-1"
        >
          {historyLoading && history.length === 0 ? (
            <div className="flex items-center gap-2 px-3 py-2 text-[10px] text-[var(--text-faint)]">
              <span className="h-3 w-3 animate-spin rounded-full border border-[var(--border-strong)] border-t-[var(--accent)]" />
              Loading history…
            </div>
          ) : null}

          {requestHits.length > 0 ? (
            <div>
              <div className="px-3 py-1 text-[9px] uppercase tracking-[0.08em] text-[var(--text-faint)]">
                Requests
              </div>
              {requestHits.map((hit, index) => {
                const active = index === activeIndex;
                return (
                  <button
                    key={hit.key}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-search-index={index}
                    onMouseEnter={() => setSelected(index)}
                    onClick={() => choose(hit)}
                    className={`flex w-full items-center gap-2 px-3 py-1.5 text-left ${
                      active ? "bg-[var(--surface-2)]" : ""
                    }`}
                  >
                    <span
                      className="w-[38px] shrink-0 font-mono text-[9px] font-bold"
                      style={{ color: requestBadge(hit.protocol, hit.method).color }}
                    >
                      {requestBadge(hit.protocol, hit.method).label}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[11px] text-[var(--text)]">
                        {hit.name}
                      </span>
                      <span className="block truncate text-[9px] text-[var(--text-faint)]">
                        {hit.path}
                      </span>
                    </span>
                    <span className="max-w-[45%] truncate font-mono text-[9px] text-[var(--text-faint)]">
                      {hit.url}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {historyHits.length > 0 ? (
            <div>
              <div className="px-3 py-1 text-[9px] uppercase tracking-[0.08em] text-[var(--text-faint)]">
                History
              </div>
              {historyHits.map((hit, index) => {
                const resultIndex = requestHits.length + index;
                const active = resultIndex === activeIndex;
                return (
                  <button
                    key={hit.key}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-search-index={resultIndex}
                    onMouseEnter={() => setSelected(resultIndex)}
                    onClick={() => choose(hit)}
                    className={`flex w-full items-center gap-2 px-3 py-1.5 text-left ${
                      active ? "bg-[var(--surface-2)]" : ""
                    }`}
                  >
                    <span
                      className="w-[38px] shrink-0 font-mono text-[9px] font-bold"
                      style={{ color: methodColor(hit.entry.method) }}
                    >
                      {hit.entry.method}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[11px] text-[var(--text)]">
                        {hit.entry.name}
                      </span>
                      <span className="block truncate font-mono text-[9px] text-[var(--text-faint)]">
                        {hit.entry.url}
                      </span>
                    </span>
                    <span className="text-[9px] text-[var(--text-faint)]">
                      {hit.entry.error ? "ERR" : hit.entry.status}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {!historyLoading && hits.length === 0 ? (
            <div className="px-3 py-8 text-center text-[11px] text-[var(--text-faint)]">
              No requests or history matching “{query.trim()}”.
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-3 border-t border-[var(--border)] px-3 py-2 text-[9px] text-[var(--text-faint)]">
          <span className="flex items-center gap-1">
            <ArrowDown size={10} /> navigate
          </span>
          <span className="flex items-center gap-1">
            <CornerDownLeft size={10} /> open
          </span>
          <span className="ml-auto">Esc to close</span>
        </div>
      </div>
    </Modal>
  );
}
