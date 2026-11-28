import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

export type SelectMenuOption<Value extends string> = {
  value: Value;
  label: string;
  description?: string;
  color?: string;
  disabled?: boolean;
};

export type SelectMenuGroup<Value extends string> = {
  label?: string;
  options: SelectMenuOption<Value>[];
};

type SelectMenuProps<Value extends string> = {
  value: Value;
  onValueChange: (value: Value) => void;
  options: SelectMenuGroup<Value>[];
  ariaLabel: string;
  placeholder?: string;
  triggerClassName?: string;
  contentClassName?: string;
  align?: "start" | "center" | "end";
  renderValue?: (option: SelectMenuOption<Value>) => ReactNode;
};

export function SelectMenu<Value extends string>({
  value,
  onValueChange,
  options,
  ariaLabel,
  placeholder = "Select…",
  triggerClassName = "h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[11px] text-[var(--text)] outline-none hover:border-[var(--border-strong)] focus:border-[var(--accent)]",
  contentClassName = "",
  align = "start",
  renderValue,
}: SelectMenuProps<Value>) {
  const selected =
    options.flatMap((group) => group.options).find((option) => option.value === value) ??
    null;

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className={`flex min-w-0 items-center gap-1.5 ${triggerClassName}`}
        >
          <span className="min-w-0 flex-1 truncate text-left">
            {selected ? (
              renderValue ? (
                renderValue(selected)
              ) : (
                <span style={selected.color ? { color: selected.color } : undefined}>
                  {selected.label}
                </span>
              )
            ) : (
              <span className="text-[var(--text-muted)]">{placeholder}</span>
            )}
          </span>
          <ChevronDown size={12} className="shrink-0 text-[var(--text-faint)]" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={5}
          className={`animate-pop-in z-[120] max-h-[360px] min-w-[190px] overflow-y-auto rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-1 text-[var(--text)] shadow-[0_12px_32px_rgba(0,0,0,0.22)] ${contentClassName}`}
        >
          <DropdownMenu.RadioGroup
            value={value}
            onValueChange={(next) => onValueChange(next as Value)}
          >
            {options.map((group, groupIndex) => (
              <div key={group.label ?? groupIndex}>
                {group.label ? (
                  <DropdownMenu.Label className="px-2 pb-1 pt-1.5 text-[9px] uppercase tracking-[0.08em] text-[var(--text-faint)]">
                    {group.label}
                  </DropdownMenu.Label>
                ) : null}
                {group.options.map((option) => (
                  <DropdownMenu.RadioItem
                    key={option.value}
                    value={option.value}
                    disabled={option.disabled}
                    className="flex cursor-default select-none items-start gap-2 rounded px-2 py-1.5 text-[11px] text-[var(--text-muted)] outline-none data-[highlighted]:bg-[var(--surface)] data-[highlighted]:text-[var(--text)] data-[disabled]:pointer-events-none data-[disabled]:opacity-40"
                  >
                    <span className="mt-0.5 flex h-3 w-3 shrink-0 items-center justify-center">
                      <DropdownMenu.ItemIndicator>
                        <Check size={11} className="text-[var(--accent)]" />
                      </DropdownMenu.ItemIndicator>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        className="block truncate"
                        style={option.color ? { color: option.color } : undefined}
                      >
                        {option.label}
                      </span>
                      {option.description ? (
                        <span className="mt-0.5 block text-[9px] leading-3 text-[var(--text-faint)]">
                          {option.description}
                        </span>
                      ) : null}
                    </span>
                  </DropdownMenu.RadioItem>
                ))}
                {groupIndex < options.length - 1 ? (
                  <DropdownMenu.Separator className="my-1 h-px bg-[var(--border)]" />
                ) : null}
              </div>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
