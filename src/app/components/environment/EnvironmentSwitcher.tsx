import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, Settings2 } from "lucide-react";
import { useEffect, useState } from "react";

import { UI_EVENTS } from "@/lib/uiEvents";
import { normalizeEnvironmentColor } from "@/lib/variables";
import { useLibraryStore } from "@/stores/library";

import { EnvironmentModal } from "./EnvironmentModal";

export function EnvironmentSwitcher() {
  const environments = useLibraryStore((state) => state.environments);
  const activeEnvironmentId = useLibraryStore(
    (state) => state.activeEnvironmentId,
  );
  const activateEnvironment = useLibraryStore(
    (state) => state.activateEnvironment,
  );
  const dirty = useLibraryStore((state) =>
    state.dirtyEnvironmentIds.includes(state.activeEnvironmentId ?? ""),
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const openMenu = () => setMenuOpen(true);
    window.addEventListener(UI_EVENTS.openEnvironments, openMenu);
    return () =>
      window.removeEventListener(UI_EVENTS.openEnvironments, openMenu);
  }, []);

  const active =
    environments.find((environment) => environment.id === activeEnvironmentId) ??
    null;

  return (
    <>
      <DropdownMenu.Root open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label={active ? `Environment: ${active.name}` : "No environment"}
            title={
              dirty
                ? "Switch environment · unsaved script changes"
                : "Switch environment"
            }
            className="flex h-[28px] max-w-[160px] items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[11px] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
          >
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                active ? "" : "bg-[var(--text-faint)]"
              }`}
              style={
                active
                  ? {
                      backgroundColor:
                        normalizeEnvironmentColor(active.color) ??
                        "var(--var-environment)",
                    }
                  : undefined
              }
            />
            <span className="hidden truncate lg:inline">
              {active?.name ?? "No environment"}
            </span>
            {dirty ? (
              <span
                aria-label="Unsaved script changes"
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--warning)]"
              />
            ) : null}
            <ChevronDown size={12} className="shrink-0" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={6}
            className="animate-pop-in z-50 min-w-[210px] rounded-md border border-[var(--border-strong)] bg-[var(--surface-2)] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.35)]"
          >
            <DropdownMenu.Label className="px-2 py-1 text-[9px] uppercase tracking-[0.08em] text-[var(--text-faint)]">
              Active environment
            </DropdownMenu.Label>
            <DropdownMenu.Item
              onSelect={() => void activateEnvironment(null)}
              className="flex cursor-default items-center gap-2 rounded px-2 py-1.5 text-[11px] text-[var(--text-muted)] outline-none data-[highlighted]:bg-[var(--surface)]"
            >
              <span className="flex-1">No environment</span>
              {activeEnvironmentId === null ? (
                <Check size={12} className="text-[var(--accent)]" />
              ) : null}
            </DropdownMenu.Item>
            {environments.map((environment) => (
              <DropdownMenu.Item
                key={environment.id}
                onSelect={() => void activateEnvironment(environment.id)}
                className="flex cursor-default items-center gap-2 rounded px-2 py-1.5 text-[11px] text-[var(--text)] outline-none data-[highlighted]:bg-[var(--surface)]"
              >
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{
                    backgroundColor:
                      normalizeEnvironmentColor(environment.color) ??
                      "var(--var-environment)",
                  }}
                />
                <span className="flex-1 truncate">{environment.name}</span>
                {activeEnvironmentId === environment.id ? (
                  <Check size={12} className="text-[var(--accent)]" />
                ) : null}
              </DropdownMenu.Item>
            ))}
            <DropdownMenu.Separator className="my-1 h-px bg-[var(--border)]" />
            <DropdownMenu.Item
              onSelect={() => setModalOpen(true)}
              className="flex cursor-default items-center gap-2 rounded px-2 py-1.5 text-[11px] text-[var(--text-muted)] outline-none data-[highlighted]:bg-[var(--surface)] data-[highlighted]:text-[var(--text)]"
            >
              <Settings2 size={12} />
              <span className="flex-1">Manage environments…</span>
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      {modalOpen ? (
        <EnvironmentModal onClose={() => setModalOpen(false)} />
      ) : null}
    </>
  );
}
