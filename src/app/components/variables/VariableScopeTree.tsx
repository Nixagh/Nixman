import { ChevronDown, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";

import { variableScopeColor } from "@/lib/variables";

import type { VariableScopeOption } from "./VariableDialog";

type VariableScopeTreeProps = {
  options: VariableScopeOption[];
  value: string;
  onChange: (id: string) => void;
};

function selectedPath(options: VariableScopeOption[], value: string): string[] {
  const selected = options.find((option) => option.id === value);
  if (!selected) {
    return [];
  }
  if (selected.kind !== "folder") {
    return [selected.id];
  }
  const byFolder = new Map(
    options
      .filter((option) => option.kind === "folder" && option.folderId)
      .map((option) => [option.folderId as string, option]),
  );
  const path = [selected.id];
  let parentId = selected.parentFolderId;
  while (parentId) {
    const parent = byFolder.get(parentId);
    if (!parent) {
      break;
    }
    path.unshift(parent.id);
    parentId = parent.parentFolderId;
  }
  const collection = options.find(
    (option) =>
      option.kind === "collection" &&
      option.collectionId === selected.collectionId,
  );
  if (collection) {
    path.unshift(collection.id);
  }
  return path;
}

export function VariableScopeTree({
  options,
  value,
  onChange,
}: VariableScopeTreeProps) {
  const path = useMemo(() => selectedPath(options, value), [options, value]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(path));
  const roots = options.filter((option) => option.kind !== "folder");

  const childrenOf = (option: VariableScopeOption) =>
    options.filter(
      (child) =>
        child.kind === "folder" &&
        child.collectionId === option.collectionId &&
        (child.parentFolderId ?? null) ===
          (option.kind === "folder" ? option.folderId ?? null : null),
    );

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
      aria-label="Variable scope"
      className="max-h-[220px] overflow-auto rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-1"
    >
      {roots.map((option) => (
        <ScopeBranch
          key={option.id}
          option={option}
          value={value}
          expanded={expanded}
          depth={1}
          childrenOf={childrenOf}
          onToggle={toggle}
          onChange={onChange}
        />
      ))}
    </div>
  );
}

function ScopeBranch({
  option,
  value,
  expanded,
  depth,
  childrenOf,
  onToggle,
  onChange,
}: {
  option: VariableScopeOption;
  value: string;
  expanded: Set<string>;
  depth: number;
  childrenOf: (option: VariableScopeOption) => VariableScopeOption[];
  onToggle: (id: string) => void;
  onChange: (id: string) => void;
}) {
  const children = childrenOf(option);
  const isOpen = expanded.has(option.id);
  const selected = value === option.id;
  const color = variableScopeColor(option.kind, option.color);
  const label = option.label.replace(/^[^·]+·\s*/, "");

  return (
    <div>
      <div
        role="treeitem"
        aria-level={depth}
        aria-expanded={children.length > 0 ? isOpen : undefined}
        aria-selected={selected}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onChange(option.id);
          } else if (event.key === "ArrowRight" && children.length > 0 && !isOpen) {
            event.preventDefault();
            onToggle(option.id);
          } else if (event.key === "ArrowLeft" && isOpen) {
            event.preventDefault();
            onToggle(option.id);
          }
        }}
        style={{ paddingLeft: (depth - 1) * 12 }}
        className={`flex h-[30px] items-center gap-1 rounded px-1 text-[11px] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)] ${
          selected ? "bg-[var(--accent)]/10 text-[var(--text)]" : "text-[var(--text-muted)] hover:bg-[var(--surface)]"
        }`}
      >
        <button
          type="button"
          onClick={() => onToggle(option.id)}
          disabled={children.length === 0}
          aria-label={`${isOpen ? "Collapse" : "Expand"} ${label}`}
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface-2)] disabled:opacity-30"
        >
          {children.length > 0 ? isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : <span className="w-3" />}
        </button>
        <button
          type="button"
          onClick={() => onChange(option.id)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <span className="truncate">{label}</span>
        </button>
        <ScopeTag kind={option.kind} color={color} />
      </div>
      {isOpen ? (
        <div role="group" className="ml-3 border-l border-[var(--border)] pl-1">
          {children.map((child) => (
            <ScopeBranch
              key={child.id}
              option={child}
              value={value}
              expanded={expanded}
              depth={depth + 1}
              childrenOf={childrenOf}
              onToggle={onToggle}
              onChange={onChange}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ScopeTag({
  kind,
  color,
}: {
  kind: VariableScopeOption["kind"];
  color: string;
}) {
  return (
    <span
      className="shrink-0 rounded border px-1 py-px text-[8px] font-medium uppercase"
      style={{
        color,
        borderColor: color,
        backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)`,
      }}
    >
      {kind}
    </span>
  );
}
