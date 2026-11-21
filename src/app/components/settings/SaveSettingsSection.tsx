import { FolderOpen } from "lucide-react";
import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";

import type { AppSettings_Serialize } from "@/lib/ipc/bindings";
import { useToastStore } from "@/stores/toast";

export function SaveSettingsSection({
  settings,
  saveSettings,
}: {
  settings: AppSettings_Serialize;
  saveSettings: (settings: AppSettings_Serialize) => Promise<boolean>;
}) {
  const [path, setPath] = useState(settings.defaultSavePath);

  const commitPath = () => {
    const next = path.trim();
    if (next === settings.defaultSavePath) {
      return;
    }
    void saveSettings({ ...settings, defaultSavePath: next });
  };

  const chooseFolder = async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Choose default save folder",
    });
    if (typeof selected === "string") {
      setPath(selected);
      const saved = await saveSettings({
        ...settings,
        defaultSavePath: selected,
      });
      if (saved) {
        useToastStore
          .getState()
          .push("Default save folder updated", "success");
      }
    }
  };

  return (
    <section>
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-faint)]">
        Downloads
      </h3>
      <p className="mt-1 text-[11px] leading-5 text-[var(--text-muted)]">
        Default folder for response bodies and Send and Download. Saved files get
        a timestamp suffix so an existing file is not overwritten.
      </p>
      <div className="mt-2 flex items-center gap-2">
        <input
          value={path}
          onChange={(event) => setPath(event.target.value)}
          onBlur={commitPath}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.currentTarget.blur();
            }
          }}
          placeholder="Choose a folder or paste a path"
          spellCheck={false}
          aria-label="Default save folder"
          className="h-[28px] min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 font-mono text-[10px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]"
        />
        <button
          type="button"
          onClick={() => void chooseFolder()}
          aria-label="Choose default save folder"
          className="flex h-[28px] shrink-0 items-center gap-1.5 rounded-md border border-[var(--border)] px-2 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)]"
        >
          <FolderOpen size={12} />
          Choose
        </button>
      </div>
      <label className="mt-2 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
        <input
          type="checkbox"
          checked={settings.saveWithoutPrompt}
          onChange={(event) =>
            void saveSettings({
              ...settings,
              saveWithoutPrompt: event.target.checked,
            })
          }
          aria-label="Save without asking"
          className="h-3 w-3 accent-[var(--accent)]"
        />
        Save responses without asking
      </label>
      {settings.saveWithoutPrompt && !path.trim() ? (
        <p className="mt-1 text-[10px] text-[var(--warning)]">
          Choose a default folder to enable one-click saving.
        </p>
      ) : null}
    </section>
  );
}
