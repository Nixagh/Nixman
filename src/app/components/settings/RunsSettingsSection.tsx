import { useState } from "react";

import type { AppSettings_Serialize } from "@/lib/ipc/bindings";

export function RunsSettingsSection({
  settings,
  saveSettings,
}: {
  settings: AppSettings_Serialize;
  saveSettings: (settings: AppSettings_Serialize) => Promise<boolean>;
}) {
  const [maxRuns, setMaxRuns] = useState(String(settings.runsMaxPerTarget));
  const value = Number(maxRuns);
  const invalid = !Number.isInteger(value) || value < 1 || value > 500;

  const commitMaxRuns = () => {
    if (invalid || value === settings.runsMaxPerTarget) {
      return;
    }
    void saveSettings({ ...settings, runsMaxPerTarget: value });
  };

  return (
    <section>
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-faint)]">
        Runs
      </h3>
      <p className="mt-1 text-[11px] leading-5 text-[var(--text-muted)]">
        A finished or stopped collection run is saved locally as timings and step
        summaries only — no bodies, headers or secret values. The newest runs are
        kept per collection or folder.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={settings.recordRuns}
            onChange={(event) =>
              void saveSettings({
                ...settings,
                recordRuns: event.target.checked,
              })
            }
            aria-label="Record collection runs"
            className="h-3 w-3 accent-[var(--accent)]"
          />
          Record collection runs
        </label>
        <label className="flex items-center gap-2 text-[10px] text-[var(--text-faint)]">
          Runs kept
          <input
            type="number"
            min={1}
            max={500}
            value={maxRuns}
            onChange={(event) => setMaxRuns(event.target.value)}
            onBlur={commitMaxRuns}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.currentTarget.blur();
              }
            }}
            aria-label="Saved runs per collection or folder"
            className="h-[26px] w-[90px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 font-mono text-[10px] outline-none focus:border-[var(--accent)]"
          />
        </label>
      </div>
      {invalid ? (
        <p className="mt-1 text-[10px] text-[var(--danger)]">
          Runs kept must be between 1 and 500.
        </p>
      ) : null}
    </section>
  );
}
