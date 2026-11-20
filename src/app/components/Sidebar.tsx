import { FolderOpen, Plus, SlidersHorizontal } from "lucide-react";

export function Sidebar() {
  return (
    <aside className="flex w-[260px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] transition-colors duration-200 xl:w-[280px]">
      <div className="flex h-[38px] items-center border-b border-[var(--border)] px-2">
        <div className="flex flex-1 rounded-md bg-[var(--surface-2)] p-0.5 text-[11px]">
          <span className="flex-1 rounded bg-[var(--surface)] px-2 py-1 text-center font-medium text-[var(--text)]">
            Collections
          </span>
          <span
            className="flex-1 cursor-not-allowed px-2 py-1 text-center text-[var(--text-faint)]"
            title="History arrives in M3"
          >
            History
          </span>
        </div>
      </div>

      <div className="flex items-center gap-1.5 border-b border-[var(--border)] px-2 py-1.5">
        <button
          type="button"
          disabled
          title="Collections arrive in M2"
          className="flex h-[26px] cursor-not-allowed items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[11px] text-[var(--text-muted)]"
        >
          <Plus size={13} />
          New
        </button>
        <button
          type="button"
          disabled
          aria-label="Filter collections"
          title="Filter arrives in M2"
          className="flex h-[26px] w-[26px] cursor-not-allowed items-center justify-center rounded-md border border-transparent text-[var(--text-faint)]"
        >
          <SlidersHorizontal size={13} />
        </button>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <FolderOpen size={22} className="text-[var(--text-faint)]" />
        <p className="text-[12px] font-medium text-[var(--text-muted)]">No collections yet</p>
        <p className="text-[11px] leading-4 text-[var(--text-faint)]">
          Create a collection or import a Postman file. Collections are plain JSON files you can
          commit.
        </p>
      </div>

      <div className="border-t border-[var(--border)] px-3 py-2 text-[10px] text-[var(--text-faint)]">
        Local library · arrives in M2
      </div>
    </aside>
  );
}
