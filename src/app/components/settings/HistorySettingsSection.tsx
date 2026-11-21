import { useState } from "react";

import type { AppSettings_Serialize } from "@/lib/ipc/bindings";

export function HistorySettingsSection({
  settings,
  saveSettings,
}: {
  settings: AppSettings_Serialize;
  saveSettings: (settings: AppSettings_Serialize) => Promise<boolean>;
}) {
  const [maxEntries, setMaxEntries] = useState(String(settings.historyMaxEntries));
  const value = Number(maxEntries);
  const invalid = !Number.isInteger(value) || value < 100 || value > 100_000;

  const commitMaxEntries = () => {
    if (invalid || value === settings.historyMaxEntries) {
      return;
    }
    void saveSettings({ ...settings, historyMaxEntries: value });
  };

  return (
    <section>
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-faint)]">
        History
      </h3>
      <p className="mt-1 text-[11px] leading-5 text-[var(--text-muted)]">
        Requests are stored locally with Authorization, cookies and secret
        values redacted. Retention is applied on the next app start.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={settings.recordHistory}
            onChange={(event) =>
              void saveSettings({
                ...settings,
                recordHistory: event.target.checked,
              })
            }
            aria-label="Record request history"
            className="h-3 w-3 accent-[var(--accent)]"
          />
          Record request history
        </label>
        <label className="flex items-center gap-2 text-[10px] text-[var(--text-faint)]">
          Max entries
          <input
            type="number"
            min={100}
            max={100_000}
            value={maxEntries}
            onChange={(event) => setMaxEntries(event.target.value)}
            onBlur={commitMaxEntries}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.currentTarget.blur();
              }
            }}
            aria-label="History max entries"
            className="h-[26px] w-[90px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 font-mono text-[10px] outline-none focus:border-[var(--accent)]"
          />
        </label>
      </div>
      {invalid ? (
        <p className="mt-1 text-[10px] text-[var(--danger)]">
          Max entries must be between 100 and 100,000.
        </p>
      ) : null}
    </section>
  );
}
