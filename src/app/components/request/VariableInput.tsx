import { useRef, useState } from "react";

import {
  DYNAMIC_VARIABLES,
  type ScopeVariable,
} from "@/lib/variables";

type VariableInputProps = {
  value: string;
  onChange: (value: string) => void;
  variables: ScopeVariable[];
  placeholder?: string;
  ariaLabel: string;
  containerClassName?: string;
  inputClassName?: string;
};

type Suggestion = {
  key: string;
  meta: string;
  secret: boolean;
};

export function VariableInput({
  value,
  onChange,
  variables,
  placeholder,
  ariaLabel,
  containerClassName,
  inputClassName,
}: VariableInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [triggerStart, setTriggerStart] = useState<number | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);

  const updateSuggestions = (nextValue: string, caret: number) => {
    const before = nextValue.slice(0, caret);
    const opening = before.lastIndexOf("{{");
    const closing = before.lastIndexOf("}}");

    if (opening === -1 || opening < closing) {
      setOpen(false);
      setTriggerStart(null);
      return;
    }

    const prefix = before.slice(opening + 2).trim().toLowerCase();
    const scoped: Suggestion[] = variables.map((variable) => ({
      key: variable.key,
      meta: variable.scope,
      secret: variable.secret,
    }));
    const dynamic: Suggestion[] = DYNAMIC_VARIABLES.map((key) => ({
      key,
      meta: "dynamic",
      secret: false,
    }));

    const options = [...scoped, ...dynamic].filter((option) =>
      option.key.toLowerCase().startsWith(prefix),
    );

    setTriggerStart(opening);
    setSuggestions(options.slice(0, 8));
    setActiveIndex(0);
    setOpen(options.length > 0);
  };

  const insert = (key: string) => {
    if (triggerStart === null) {
      return;
    }
    const caret = inputRef.current?.selectionStart ?? value.length;
    const next = `${value.slice(0, triggerStart)}{{${key}}}${value.slice(caret)}`;
    onChange(next);
    setOpen(false);
    setTriggerStart(null);

    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) {
        return;
      }
      input.focus();
      const position = triggerStart + key.length + 4;
      input.setSelectionRange(position, position);
    });
  };

  return (
    <div className={`relative ${containerClassName ?? ""}`}>
      <input
        ref={inputRef}
        value={value}
        onChange={(event) => {
          const next = event.target.value;
          onChange(next);
          updateSuggestions(next, event.target.selectionStart ?? next.length);
        }}
        onClick={(event) =>
          updateSuggestions(event.currentTarget.value, event.currentTarget.selectionStart ?? 0)
        }
        onKeyDown={(event) => {
          if (!open) {
            return;
          }
          if (event.key === "Escape") {
            setOpen(false);
            return;
          }
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setActiveIndex((index) => (index + 1) % suggestions.length);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActiveIndex(
              (index) => (index - 1 + suggestions.length) % suggestions.length,
            );
          } else if (event.key === "Enter") {
            const suggestion = suggestions[activeIndex];
            if (suggestion) {
              event.preventDefault();
              insert(suggestion.key);
            }
          }
        }}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        spellCheck={false}
        autoComplete="off"
        className={inputClassName}
      />

      {open && suggestions.length > 0 ? (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-auto rounded-md border border-[var(--border-strong)] bg-[var(--surface-2)] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.35)]">
          {suggestions.map((suggestion, index) => (
            <button
              key={`${suggestion.meta}-${suggestion.key}`}
              type="button"
              onMouseDown={(event) => {
                event.preventDefault();
                insert(suggestion.key);
              }}
              onMouseEnter={() => setActiveIndex(index)}
              className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[11px] ${
                index === activeIndex
                  ? "bg-[var(--surface)] text-[var(--text)]"
                  : "text-[var(--text-muted)]"
              }`}
            >
              <span className="font-mono text-[var(--accent)]">
                {`{{${suggestion.key}}}`}
              </span>
              <span className="ml-auto text-[9px] uppercase tracking-wide text-[var(--text-faint)]">
                {suggestion.secret ? "secret" : suggestion.meta}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
