import { Cookie, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { clearCookies, deleteCookie, listCookies } from "@/lib/ipc/http";
import type { CookieInfo_Serialize } from "@/lib/ipc/bindings";
import { useDialogStore } from "@/stores/dialog";
import { useToastStore } from "@/stores/toast";

import { Modal } from "../ui/Modal";

export function CookieManagerModal({ onClose }: { onClose: () => void }) {
  const [cookies, setCookies] = useState<CookieInfo_Serialize[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    listCookies()
      .then((items) => {
        if (!active) return;
        setCookies(items);
        setError(null);
      })
      .catch((caught: unknown) => {
        if (!active) return;
        setError(caught instanceof Error ? caught.message : String(caught));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [version]);

  const refresh = () => {
    setLoading(true);
    setVersion((current) => current + 1);
  };

  const remove = async (cookie: CookieInfo_Serialize) => {
    try {
      await deleteCookie(cookie.domain, cookie.path, cookie.name);
      refresh();
    } catch (caught) {
      useToastStore
        .getState()
        .push(caught instanceof Error ? caught.message : String(caught), "error");
    }
  };

  const clearAll = async () => {
    const confirmed = await useDialogStore.getState().confirm({
      title: "Clear cookie jar?",
      message: "All stored cookies will be removed. This cannot be undone.",
      confirmLabel: "Clear cookies",
    });
    if (!confirmed) {
      return;
    }
    try {
      await clearCookies();
      refresh();
      useToastStore.getState().push("Cookie jar cleared", "success");
    } catch (caught) {
      useToastStore
        .getState()
        .push(caught instanceof Error ? caught.message : String(caught), "error");
    }
  };

  return (
    <Modal
      title="Cookie jar"
      onClose={onClose}
      widthClass="max-w-[760px]"
      zClass="z-[120]"
      footer={
        <>
          <button
            type="button"
            onClick={() => void clearAll()}
            disabled={cookies.length === 0}
            className="h-[28px] rounded-md border border-[var(--danger)]/40 px-3 text-[11px] text-[var(--danger)] hover:bg-[var(--danger)]/10 disabled:opacity-40"
          >
            Clear all cookies
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-[28px] rounded-md bg-[var(--accent)] px-3 text-[11px] font-semibold text-white hover:bg-[var(--accent-hover)]"
          >
            Close
          </button>
        </>
      }
    >
      <div className="flex h-[360px] flex-col">
        {error ? (
          <div className="border-b border-[var(--danger)]/30 bg-[var(--danger)]/10 px-3 py-2 text-[10px] text-[var(--danger)]">
            {error}
          </div>
        ) : null}
        {loading ? (
          <div className="flex flex-1 items-center justify-center text-[11px] text-[var(--text-faint)]">
            Loading cookies…
          </div>
        ) : cookies.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-[11px] text-[var(--text-faint)]">
            <Cookie size={22} />
            No cookies in the jar
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto">
            <div className="grid grid-cols-[minmax(130px,0.8fr)_minmax(100px,0.6fr)_minmax(0,1.4fr)_72px_26px] gap-2 border-b border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-[9px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
              <span>Name</span>
              <span>Domain</span>
              <span>Value</span>
              <span>Flags</span>
              <span />
            </div>
            {cookies.map((cookie) => (
              <div
                key={`${cookie.domain}:${cookie.path}:${cookie.name}`}
                className="grid grid-cols-[minmax(130px,0.8fr)_minmax(100px,0.6fr)_minmax(0,1.4fr)_72px_26px] items-center gap-2 border-b border-[var(--border)] px-3 py-1.5 last:border-b-0"
              >
                <div className="min-w-0">
                  <div className="truncate font-mono text-[10px] text-[var(--text)]">
                    {cookie.name}
                  </div>
                  <div className="truncate text-[9px] text-[var(--text-faint)]">
                    {cookie.path}
                  </div>
                </div>
                <span className="truncate font-mono text-[9px] text-[var(--text-muted)]">
                  {cookie.domain || "(no domain)"}
                </span>
                <div className="min-w-0">
                  <div
                    className="truncate font-mono text-[10px] text-[var(--text-muted)]"
                    title={cookie.value}
                  >
                    {cookie.value}
                  </div>
                  <div className="truncate text-[9px] text-[var(--text-faint)]">
                    {cookie.session ? "Session" : cookie.expires ?? ""}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1 text-[8px] uppercase text-[var(--text-faint)]">
                  {cookie.secure ? <span>secure</span> : null}
                  {cookie.httpOnly ? <span>httpOnly</span> : null}
                  {cookie.sameSite ? <span>{cookie.sameSite}</span> : null}
                </div>
                <button
                  type="button"
                  onClick={() => void remove(cookie)}
                  aria-label={`Delete cookie ${cookie.name}`}
                  className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-faint)] hover:text-[var(--danger)]"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
