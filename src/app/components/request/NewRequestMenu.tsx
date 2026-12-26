import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ArrowLeftRight, Boxes, FileJson, Plus } from "lucide-react";
import type { ReactNode } from "react";

import type { RequestProtocol } from "@/lib/ipc/bindings";

export function NewRequestMenu({
  onNew,
  trigger = (
    <button
      type="button"
      aria-label="New request"
      title="New request (Ctrl+N)"
      className="mb-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
    >
      <Plus size={14} />
    </button>
  ),
}: {
  onNew: (protocol: RequestProtocol) => void;
  trigger?: ReactNode;
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={5}
          className="animate-pop-in z-[120] w-[210px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.25)]"
        >
          <DropdownMenu.Item
            onSelect={() => onNew("http")}
            className="flex cursor-default items-center gap-2 rounded px-2 py-2 text-[11px] text-[var(--text)] outline-none data-[highlighted]:bg-[var(--surface)]"
          >
            <FileJson size={13} className="text-[var(--method-get)]" />
            <span className="flex-1">HTTP request</span>
            <span className="font-mono text-[9px] text-[var(--text-faint)]">HTTP</span>
          </DropdownMenu.Item>
          <DropdownMenu.Item
            onSelect={() => onNew("websocket")}
            className="flex cursor-default items-center gap-2 rounded px-2 py-2 text-[11px] text-[var(--text)] outline-none data-[highlighted]:bg-[var(--surface)]"
          >
            <ArrowLeftRight size={13} className="text-[var(--accent)]" />
            <span className="flex-1">WebSocket</span>
            <span className="font-mono text-[9px] text-[var(--text-faint)]">WS</span>
          </DropdownMenu.Item>
          <DropdownMenu.Item
            onSelect={() => onNew("grpc")}
            className="flex cursor-default items-center gap-2 rounded px-2 py-2 text-[11px] text-[var(--text)] outline-none data-[highlighted]:bg-[var(--surface)]"
          >
            <Boxes size={13} className="text-[var(--accent)]" />
            <span className="flex-1">gRPC</span>
            <span className="font-mono text-[9px] text-[var(--text-faint)]">gRPC</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
