import { ChevronDown, ChevronRight, Folder, FolderOpen } from "lucide-react";
import { useMemo, useState } from "react";

import type {
  Collection_Serialize,
  Item_Serialize,
} from "@/lib/ipc/bindings";

type FolderTreeProps = {
  collections: Collection_Serialize[];
  collectionId: string;
  folderId: string | null;
  onSelect: (selection: { collectionId: string; folderId: string | null }) => void;
};

function folderPath(items: Item_Serialize[], target: string, trail: string[] = []): string[] | null {
  for (const item of items) {
    if (item.type !== "folder") {
      continue;
    }
    const next = [...trail, item.id];
    if (item.id === target) {
      return next;
    }
    const found = folderPath(item.items, target, next);
    if (found) {
      return found;
    }
  }
  return null;
}

export function FolderTree({
  collections,
  collectionId,
  folderId,
  onSelect,
}: FolderTreeProps) {
  const selectionPath = useMemo(() => {
    if (!collectionId) {
      return [];
    }
    if (!folderId) {
      return [collectionId];
    }
    const collection = collections.find((item) => item.id === collectionId);
    return collection ? [collectionId, ...(folderPath(collection.items, folderId) ?? [])] : [collectionId];
  }, [collectionId, collections, folderId]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(selectionPath));

  const toggle = (id: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  return (
    <div
      role="tree"
      aria-label="Save destination"
      className="max-h-[240px] overflow-auto rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-1"
    >
      {collections.length === 0 ? (
        <div className="px-2 py-6 text-center text-[10px] text-[var(--text-faint)]">
          No collections
        </div>
      ) : (
        collections.map((collection) => {
          const isOpen = expanded.has(collection.id);
          const hasFolders = collection.items.some((item) => item.type === "folder");
          const selected = collection.id === collectionId && !folderId;
          return (
            <div key={collection.id}>
              <div
                role="treeitem"
                aria-level={1}
                aria-expanded={hasFolders ? isOpen : undefined}
                aria-selected={selected}
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelect({ collectionId: collection.id, folderId: null });
                  } else if (event.key === "ArrowRight" && hasFolders) {
                    event.preventDefault();
                    setExpanded((current) => new Set(current).add(collection.id));
                  } else if (event.key === "ArrowLeft") {
                    event.preventDefault();
                    setExpanded((current) => {
                      const next = new Set(current);
                      next.delete(collection.id);
                      return next;
                    });
                  }
                }}
                className={`flex h-[28px] items-center gap-1 rounded px-1 text-[11px] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)] ${
                  selected ? "bg-[var(--accent)]/10 text-[var(--text)]" : "text-[var(--text-muted)] hover:bg-[var(--surface)]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggle(collection.id)}
                  disabled={!hasFolders}
                  aria-label={`${isOpen ? "Collapse" : "Expand"} ${collection.name}`}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface-2)] disabled:opacity-30"
                >
                  {hasFolders ? isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : <span className="w-3" />}
                </button>
                <button
                  type="button"
                  onClick={() => onSelect({ collectionId: collection.id, folderId: null })}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  {isOpen ? <FolderOpen size={13} /> : <Folder size={13} />}
                  <span className="truncate">{collection.name}</span>
                </button>
              </div>
              {isOpen ? (
                <div role="group" className="ml-3 border-l border-[var(--border)] pl-1">
                  <FolderBranches
                    items={collection.items}
                    collectionId={collection.id}
                    selectedFolderId={selected ? null : folderId}
                    expanded={expanded}
                    depth={2}
                    onToggle={toggle}
                    onSelect={onSelect}
                  />
                </div>
              ) : null}
            </div>
          );
        })
      )}
    </div>
  );
}

function FolderBranches({
  items,
  collectionId,
  selectedFolderId,
  expanded,
  depth,
  onToggle,
  onSelect,
}: {
  items: Item_Serialize[];
  collectionId: string;
  selectedFolderId: string | null;
  expanded: Set<string>;
  depth: number;
  onToggle: (id: string) => void;
  onSelect: FolderTreeProps["onSelect"];
}) {
  return (
    <>
      {items.map((item) => {
        if (item.type !== "folder") {
          return null;
        }
        const isOpen = expanded.has(item.id);
        const hasFolders = item.items.some((child) => child.type === "folder");
        const selected = selectedFolderId === item.id;
        return (
          <div key={item.id}>
            <div
              role="treeitem"
              aria-level={depth}
              aria-expanded={hasFolders ? isOpen : undefined}
              aria-selected={selected}
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect({ collectionId, folderId: item.id });
                } else if (event.key === "ArrowRight" && hasFolders && !isOpen) {
                  event.preventDefault();
                  onToggle(item.id);
                } else if (event.key === "ArrowLeft" && isOpen) {
                  event.preventDefault();
                  onToggle(item.id);
                }
              }}
              style={{ paddingLeft: (depth - 1) * 10 }}
              className={`flex h-[28px] items-center gap-1 rounded px-1 text-[11px] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)] ${
                selected ? "bg-[var(--accent)]/10 text-[var(--text)]" : "text-[var(--text-muted)] hover:bg-[var(--surface)]"
              }`}
            >
              <button
                type="button"
                onClick={() => onToggle(item.id)}
                disabled={!hasFolders}
                aria-label={`${isOpen ? "Collapse" : "Expand"} ${item.name}`}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface-2)] disabled:opacity-30"
              >
                {hasFolders ? isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : <span className="w-3" />}
              </button>
              <button
                type="button"
                onClick={() => onSelect({ collectionId, folderId: item.id })}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              >
                {isOpen ? <FolderOpen size={13} /> : <Folder size={13} />}
                <span className="truncate">{item.name}</span>
              </button>
            </div>
            {isOpen ? (
              <div role="group" className="ml-3 border-l border-[var(--border)] pl-1">
                <FolderBranches
                  items={item.items}
                  collectionId={collectionId}
                  selectedFolderId={selectedFolderId}
                  expanded={expanded}
                  depth={depth + 1}
                  onToggle={onToggle}
                  onSelect={onSelect}
                />
              </div>
            ) : null}
          </div>
        );
      })}
    </>
  );
}
