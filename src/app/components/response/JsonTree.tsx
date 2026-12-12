import { ChevronDown, ChevronRight, Variable } from "lucide-react";
import { useMemo, useState } from "react";

import { resolveJsonFilterPath } from "@/lib/jsonFilter";
import {
  childEntries,
  isContainer,
  jsonKind,
  MAX_TREE_SIBLINGS,
  suggestVariableName,
  valuePreview,
  valueToText,
} from "@/lib/jsonTree";

export type JsonTreeProps = {
  source: string;
  filter: string;
  onSetVariable: (name: string, value: string) => void;
  className?: string;
};

const VALUE_TONE: Record<string, string> = {
  string: "text-[var(--success)]",
  number: "text-[var(--warning)]",
  boolean: "text-[var(--var-dynamic)]",
  null: "text-[var(--var-dynamic)]",
  object: "text-[var(--text-faint)]",
  array: "text-[var(--text-faint)]",
};

/** The body itself, the filter path, or a tree that is ready to render. */
type TreeRoot =
  | { state: "ok"; value: unknown }
  | { state: "bad-body" }
  | { state: "unmatched" };

function useTreeRoot(source: string, filter: string): TreeRoot {
  return useMemo(() => {
    let base: unknown;
    try {
      base = JSON.parse(source);
    } catch {
      return { state: "bad-body" };
    }
    const path = filter.trim();
    if (!path) {
      return { state: "ok", value: base };
    }
    try {
      const value = resolveJsonFilterPath(source, path);
      return value === undefined ? { state: "unmatched" } : { state: "ok", value };
    } catch {
      // A malformed path throws here as well; the filter bar reports that one
      // precisely, so the tree only says it found nothing.
      return { state: "unmatched" };
    }
  }, [source, filter]);
}

type NodeProps = {
  name: string;
  value: unknown;
  path: string[];
  depth: number;
  open: Set<string>;
  onToggle: (key: string) => void;
  onSetVariable: (name: string, value: string) => void;
};

function TreeNode({ name, value, path, depth, open, onToggle, onSetVariable }: NodeProps) {
  const key = JSON.stringify(path);
  const container = isContainer(value);
  const expanded = container && open.has(key);
  const entries = expanded ? childEntries(value) : [];
  const shown = entries.slice(0, MAX_TREE_SIBLINGS);
  const hidden = entries.length - shown.length;
  const kind = jsonKind(value);
  const label = name || "root";

  return (
    <>
      <div
        className="group flex h-[22px] items-center gap-1 rounded pr-1 text-[11px] hover:bg-[var(--surface-2)]"
        style={{ paddingLeft: depth * 12 }}
        onClick={container ? () => onToggle(key) : undefined}
      >
        {container ? (
          <button
            type="button"
            aria-label={`${expanded ? "Collapse" : "Expand"} ${label}`}
            onClick={(event) => {
              event.stopPropagation();
              onToggle(key);
            }}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface)] hover:text-[var(--text)]"
          >
            {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
        ) : (
          <span className="w-5 shrink-0" />
        )}
        {name ? <span className="shrink-0 text-[var(--accent)]">{name}</span> : null}
        <span
          className={`min-w-0 flex-1 truncate ${VALUE_TONE[kind] ?? "text-[var(--text)]"}`}
          title={container ? undefined : String(value)}
        >
          {container && expanded ? (kind === "array" ? "[" : "{") : valuePreview(value)}
        </span>
        <button
          type="button"
          aria-label={`Set ${label} as variable`}
          title="Set as variable"
          onClick={(event) => {
            event.stopPropagation();
            onSetVariable(suggestVariableName(path), valueToText(value));
          }}
          className="ml-auto flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-faint)] opacity-0 hover:bg-[var(--surface)] hover:text-[var(--text)] focus-visible:opacity-100 group-hover:opacity-100"
        >
          <Variable size={12} />
        </button>
      </div>
      {shown.map((entry) => (
        <TreeNode
          key={entry.key}
          name={entry.key}
          value={entry.value}
          path={[...path, entry.key]}
          depth={depth + 1}
          open={open}
          onToggle={onToggle}
          onSetVariable={onSetVariable}
        />
      ))}
      {hidden > 0 ? (
        <div
          className="flex h-[22px] items-center text-[11px] text-[var(--text-faint)]"
          style={{ paddingLeft: (depth + 1) * 12 + 20 }}
        >
          {`${hidden.toLocaleString()} more not shown`}
        </div>
      ) : null}
    </>
  );
}

export function JsonTree({ source, filter, onSetVariable, className }: JsonTreeProps) {
  const root = useTreeRoot(source, filter);
  const [open, setOpen] = useState<Set<string>>(() => new Set(["[]"]));

  const toggle = (key: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });

  if (root.state === "bad-body") {
    return (
      <p className="px-3 py-2 text-[11px] text-[var(--text-muted)]">
        The response body could not be parsed as JSON.
      </p>
    );
  }
  if (root.state === "unmatched") {
    return (
      <p className="px-3 py-2 text-[11px] text-[var(--text-muted)]">
        The filter matched nothing in this response.
      </p>
    );
  }
  const { value } = root;

  return (
    <div
      role="tree"
      aria-label="Response JSON"
      className={`overflow-auto px-1 py-1 ${className ?? ""}`}
    >
      <TreeNode
        name=""
        value={value}
        path={[]}
        depth={0}
        open={open}
        onToggle={toggle}
        onSetVariable={onSetVariable}
      />
    </div>
  );
}
