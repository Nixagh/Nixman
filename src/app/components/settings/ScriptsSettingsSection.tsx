import { useState } from "react";

import type { AppSettings_Serialize } from "@/lib/ipc/bindings";

export function ScriptsSettingsSection({
  settings,
  saveSettings,
}: {
  settings: AppSettings_Serialize;
  saveSettings: (settings: AppSettings_Serialize) => Promise<boolean>;
}) {
  const [timeout, setTimeoutValue] = useState(String(settings.scriptTimeoutMs));
  const value = Number(timeout);
  const invalid = !Number.isFinite(value) || value < 500 || value > 30_000;

  const commitTimeout = () => {
    if (invalid || value === settings.scriptTimeoutMs) {
      return;
    }
    void saveSettings({ ...settings, scriptTimeoutMs: value });
  };

  return (
    <section>
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-faint)]">
        Scripts
      </h3>
      <p className="mt-1 text-[11px] leading-5 text-[var(--text-muted)]">
        Scripts run in an isolated JavaScript sandbox with no filesystem or
        process access. Collection scripts only run when you press Send.
      </p>
      <div className="mt-2 flex flex-col gap-2">
        <label className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={settings.scriptsEnabled}
            onChange={(event) =>
              void saveSettings({
                ...settings,
                scriptsEnabled: event.target.checked,
              })
            }
            aria-label="Enable scripts"
            className="h-3 w-3 accent-[var(--accent)]"
          />
          Enable pre-request and test scripts
        </label>
        <label className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={settings.allowSendRequestInScripts}
            onChange={(event) =>
              void saveSettings({
                ...settings,
                allowSendRequestInScripts: event.target.checked,
              })
            }
            aria-label="Allow pm.sendRequest"
            className="h-3 w-3 accent-[var(--accent)]"
          />
          Allow pm.sendRequest (max 10 per script)
        </label>
        <label className="flex items-center gap-2 text-[10px] text-[var(--text-faint)]">
          Timeout (ms)
          <input
            type="number"
            min={500}
            max={30_000}
            step={500}
            value={timeout}
            onChange={(event) => setTimeoutValue(event.target.value)}
            onBlur={commitTimeout}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.currentTarget.blur();
              }
            }}
            aria-label="Script timeout"
            className="h-[26px] w-[90px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 font-mono text-[10px] outline-none focus:border-[var(--accent)]"
          />
        </label>
        {invalid ? (
          <p className="text-[10px] text-[var(--danger)]">
            Script timeout must be between 500 and 30,000 ms.
          </p>
        ) : null}
      </div>
    </section>
  );
}
