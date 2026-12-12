import { useId, useMemo, useState } from "react";

import {
  completeJsonFilter,
  type JsonFilterCompletion,
} from "@/lib/jsonFilterCompletion";

export function JsonFilterInput({
  source,
  value,
  onChange,
}: {
  source: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const completions = useMemo(
    () => completeJsonFilter(source, value),
    [source, value],
  );
  const visible = open && completions.length > 0;
  const activePosition = completions.length > 0 ? Math.min(activeIndex, completions.length - 1) : 0;
  const active = completions[activePosition];

  const select = (item: JsonFilterCompletion) => {
    onChange(item.text);
    setActiveIndex(0);
    setOpen(true);
  };

  return (
    <div className="relative min-w-0 flex-1">
      <input
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setActiveIndex(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={(event) => {
          if (!event.currentTarget.parentElement?.contains(event.relatedTarget as Node | null)) {
            setOpen(false);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            if (!visible && completions.length > 0) {
              setOpen(true);
              setActiveIndex(0);
            } else if (visible) {
              setActiveIndex((activePosition + 1) % completions.length);
            }
          } else if (event.key === "ArrowUp" && visible) {
            event.preventDefault();
            setActiveIndex((activePosition - 1 + completions.length) % completions.length);
          } else if ((event.key === "Enter" || event.key === "Tab") && visible && active) {
            event.preventDefault();
            select(active);
          } else if (event.key === "Escape" && open) {
            event.preventDefault();
            setOpen(false);
          }
        }}
        placeholder="JSON filter · data.items[0].name or data.items[*].id"
        aria-label="JSON filter"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={visible}
        aria-controls={listId}
        aria-activedescendant={visible && active ? `${listId}-${activePosition}` : undefined}
        spellCheck={false}
        className="h-[24px] w-full rounded border border-[var(--border)] bg-[var(--surface-2)] px-2 font-mono text-[10px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]"
      />
      {visible ? (
        <div
          id={listId}
          role="listbox"
          aria-label="JSON filter suggestions"
          className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-auto rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.22)]"
        >
          {completions.map((item, index) => (
            <button
              key={`${item.kind}:${item.label}`}
              id={`${listId}-${index}`}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              tabIndex={-1}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => select(item)}
              className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[10px] ${
                index === activePosition
                  ? "bg-[var(--surface)] text-[var(--text)]"
                  : "text-[var(--text-muted)]"
              }`}
            >
              <span className="min-w-0 flex-1 truncate font-mono">{item.label}</span>
              <span className="shrink-0 text-[9px] text-[var(--text-faint)]">
                {item.detail}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
