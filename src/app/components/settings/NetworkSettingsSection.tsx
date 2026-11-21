import { useState } from "react";
import { ShieldAlert } from "lucide-react";

import type { AppSettings_Serialize } from "@/lib/ipc/bindings";
import {
  maxRedirectsError,
  proxyModeError,
  timeoutError,
} from "@/lib/requestSettings";

export function NetworkSettingsSection({
  settings,
  saveSettings,
}: {
  settings: AppSettings_Serialize;
  saveSettings: (settings: AppSettings_Serialize) => Promise<boolean>;
}) {
  const [proxyUrl, setProxyUrl] = useState(settings.proxyUrl);
  const [noProxy, setNoProxy] = useState(settings.noProxy);
  const [timeout, setTimeoutValue] = useState(String(settings.defaultTimeoutMs));
  const [maxRedirects, setMaxRedirects] = useState(
    String(settings.maxRedirects),
  );

  const commit = (patch: Partial<AppSettings_Serialize>) =>
    saveSettings({ ...settings, ...patch });

  const commitProxyUrl = () => {
    if (proxyModeError(settings.proxyMode, proxyUrl)) {
      return;
    }
    if (proxyUrl !== settings.proxyUrl) {
      void commit({ proxyUrl });
    }
  };

  const commitNoProxy = () => {
    if (noProxy !== settings.noProxy) {
      void commit({ noProxy });
    }
  };

  const commitTimeout = () => {
    const value = Number(timeout);
    if (timeoutError(value)) {
      return;
    }
    if (value !== settings.defaultTimeoutMs) {
      void commit({ defaultTimeoutMs: value });
    }
  };

  const commitMaxRedirects = () => {
    const value = Number(maxRedirects);
    if (maxRedirectsError(value)) {
      return;
    }
    if (value !== settings.maxRedirects) {
      void commit({ maxRedirects: value });
    }
  };

  const proxyWarning = proxyModeError(settings.proxyMode, proxyUrl);
  const timeoutWarning = timeoutError(Number(timeout));
  const redirectWarning = maxRedirectsError(Number(maxRedirects));

  return (
    <section>
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-faint)]">
        Network
      </h3>
      <p className="mt-1 text-[11px] leading-5 text-[var(--text-muted)]">
        Defaults apply to new requests. Existing requests keep their own
        settings. Proxy settings apply to every request at send time.
      </p>

      <div className="mt-3 flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
              Proxy mode
            </span>
            <select
              value={settings.proxyMode}
              onChange={(event) =>
                void commit({ proxyMode: event.target.value })
              }
              aria-label="Proxy mode"
              className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[11px] outline-none focus:border-[var(--accent)]"
            >
              <option value="none">None (direct)</option>
              <option value="system">System / environment</option>
              <option value="manual">Manual</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
              Proxy URL
            </span>
            <input
              value={proxyUrl}
              onChange={(event) => setProxyUrl(event.target.value)}
              onBlur={commitProxyUrl}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.currentTarget.blur();
                }
              }}
              disabled={settings.proxyMode !== "manual"}
              placeholder="http://127.0.0.1:8888"
              spellCheck={false}
              aria-label="Proxy URL"
              className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 font-mono text-[10px] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)] disabled:opacity-50"
            />
          </label>
        </div>

        <label className="flex flex-col gap-1">
          <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
            No proxy
          </span>
          <input
            value={noProxy}
            onChange={(event) => setNoProxy(event.target.value)}
            onBlur={commitNoProxy}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.currentTarget.blur();
              }
            }}
            placeholder="localhost, 127.0.0.1"
            spellCheck={false}
            aria-label="No proxy list"
            className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 font-mono text-[10px] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]"
          />
        </label>

        {proxyWarning ? (
          <p className="text-[10px] text-[var(--danger)]">{proxyWarning}</p>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
              Default timeout (ms)
            </span>
            <input
              type="number"
              min={0}
              max={600_000}
              value={timeout}
              onChange={(event) => setTimeoutValue(event.target.value)}
              onBlur={commitTimeout}
              aria-label="Default timeout"
              className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 font-mono text-[10px] outline-none focus:border-[var(--accent)]"
            />
            {timeoutWarning ? (
              <span className="text-[10px] text-[var(--danger)]">
                {timeoutWarning}
              </span>
            ) : null}
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
              Max redirects
            </span>
            <input
              type="number"
              min={0}
              max={50}
              value={maxRedirects}
              onChange={(event) => setMaxRedirects(event.target.value)}
              onBlur={commitMaxRedirects}
              disabled={!settings.followRedirects}
              aria-label="Default max redirects"
              className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 font-mono text-[10px] outline-none focus:border-[var(--accent)] disabled:opacity-50"
            />
            {redirectWarning ? (
              <span className="text-[10px] text-[var(--danger)]">
                {redirectWarning}
              </span>
            ) : null}
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <label className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
            <input
              type="checkbox"
              checked={settings.followRedirects}
              onChange={(event) =>
                void commit({ followRedirects: event.target.checked })
              }
              className="h-3 w-3 accent-[var(--accent)]"
            />
            Follow redirects by default
          </label>
          <label className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
            <input
              type="checkbox"
              checked={settings.http2}
              onChange={(event) => void commit({ http2: event.target.checked })}
              className="h-3 w-3 accent-[var(--accent)]"
            />
            Enable HTTP/2 by default
          </label>
          <label className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
            <input
              type="checkbox"
              checked={settings.verifyTls}
              onChange={(event) =>
                void commit({ verifyTls: event.target.checked })
              }
              className="h-3 w-3 accent-[var(--accent)]"
            />
            Verify TLS by default
          </label>
        </div>

        {!settings.verifyTls ? (
          <div className="flex items-start gap-2 rounded-md border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-3 py-2 text-[10px] leading-4 text-[var(--warning)]">
            <ShieldAlert size={12} className="mt-0.5 shrink-0" />
            New requests will not verify TLS certificates by default.
          </div>
        ) : null}
      </div>
    </section>
  );
}
