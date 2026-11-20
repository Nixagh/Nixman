import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, Monitor, Moon, Sun } from "lucide-react";

import type { ThemeMode } from "@/lib/theme";
import { useThemeStore } from "@/stores/theme";

const themeOptions: Array<{ value: ThemeMode; label: string; Icon: typeof Sun }> = [
  { value: "system", label: "System", Icon: Monitor },
  { value: "dark", label: "Dark", Icon: Moon },
  { value: "light", label: "Light", Icon: Sun },
];

export function ThemeMenu() {
  const mode = useThemeStore((state) => state.mode);
  const setMode = useThemeStore((state) => state.setMode);
  const CurrentIcon = themeOptions.find((option) => option.value === mode)?.Icon ?? Monitor;

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={`Theme: ${mode}`}
          title="Change theme"
          className="flex h-[28px] w-[28px] items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text)]"
        >
          <CurrentIcon size={15} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="animate-pop-in z-50 min-w-[160px] rounded-md border border-[var(--border-strong)] bg-[var(--surface-2)] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.35)]"
        >
          <DropdownMenu.Label className="px-2 py-1 text-[10px] uppercase tracking-[0.08em] text-[var(--text-faint)]">
            Theme
          </DropdownMenu.Label>
          {themeOptions.map(({ value, label, Icon }) => (
            <DropdownMenu.Item
              key={value}
              onSelect={() => setMode(value)}
              className="flex cursor-default items-center gap-2 rounded px-2 py-1.5 text-[12px] outline-none data-[highlighted]:bg-[var(--surface)]"
            >
              <Icon size={14} className="text-[var(--text-muted)]" />
              <span className="flex-1">{label}</span>
              {mode === value ? <Check size={13} className="text-[var(--accent)]" /> : null}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
