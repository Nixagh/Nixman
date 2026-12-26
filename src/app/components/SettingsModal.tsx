import { Cookie, FolderOpen, RefreshCw } from "lucide-react";
import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";

import { commands } from "@/lib/ipc/bindings";
import { useLibraryStore } from "@/stores/library";
import { useToastStore } from "@/stores/toast";

import { useAppInfo } from "../useAppInfo";
import { CookieManagerModal } from "./settings/CookieManagerModal";
import { HistorySettingsSection } from "./settings/HistorySettingsSection";
import { KeychainSettingsSection } from "./settings/KeychainSettingsSection";
import { NetworkSettingsSection } from "./settings/NetworkSettingsSection";
import { RunsSettingsSection } from "./settings/RunsSettingsSection";
import { SaveSettingsSection } from "./settings/SaveSettingsSection";
import { ScriptsSettingsSection } from "./settings/ScriptsSettingsSection";
import { Modal } from "./ui/Modal";

// Shell launchers on Windows do not consistently accept verbatim paths.
// Preserve other prefixes (including volume GUID paths) and non-Windows paths.
// eslint-disable-next-line react-refresh/only-export-components
export function normalizeFolderPath(path: string): string {
  if (/^\\\\\?\\UNC\\/i.test(path)) {
    return `\\\\${path.slice(8)}`;
  }
  if (/^\\\\\?\\[A-Za-z]:\\/.test(path)) {
    return path.slice(4);
  }
  return path;
}

export function SettingsModal({ onClose }: { onClose: () => void }) {
  const { info } = useAppInfo();
  const root = useLibraryStore((state) => state.root);
  const appDataDir = useLibraryStore((state) => state.appDataDir);
  const settings = useLibraryStore((state) => state.settings);
  const saveSettings = useLibraryStore((state) => state.saveSettings);
  const environments = useLibraryStore((state) => state.environments);
  const activeEnvironmentId = useLibraryStore(
    (state) => state.activeEnvironmentId,
  );
  const warnings = useLibraryStore((state) => state.warnings);
  const changeLibraryLocation = useLibraryStore(
    (state) => state.changeLibraryLocation,
  );
  const [moving, setMoving] = useState(false);
  const changingApplicationData = useLibraryStore(
    (state) => state.changingApplicationData,
  );
  const changeApplicationDataLocation = useLibraryStore(
    (state) => state.changeApplicationDataLocation,
  );
  const setChangingApplicationData = useLibraryStore(
    (state) => state.setChangingApplicationData,
  );
  const [cookiesOpen, setCookiesOpen] = useState(false);

  const activeEnvironment =
    environments.find((environment) => environment.id === activeEnvironmentId) ??
    null;
  const visibleRoot = normalizeFolderPath(root);
  const visibleAppDataDir = normalizeFolderPath(appDataDir);

  const openFolder = async (path: string) => {
    try {
      await commands.openAppFolder(normalizeFolderPath(path));
    } catch (error) {
      useToastStore
        .getState()
        .push(error instanceof Error ? error.message : String(error), "error");
    }
  };

  const changeLocation = async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Choose library folder",
    });
    if (typeof selected !== "string") {
      return;
    }

    setMoving(true);
    const moved = await changeLibraryLocation(selected);
    setMoving(false);
    if (moved) {
      useToastStore.getState().push("Library location updated", "success");
    }
  };

  const changeDataLocation = async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Choose an empty application data folder",
    });
    if (typeof selected !== "string") {
      return;
    }

    const result = await changeApplicationDataLocation(selected);
    if (!result) {
      return;
    }
    try {
      await commands.applicationRestart();
    } catch {
      setChangingApplicationData(false);
      useToastStore
        .getState()
        .push(
          "Data copied. Restart Nixman manually to use the new folder; the old folder remains active until then.",
          "error",
        );
    }
  };

  return (
    <>
      <Modal
        title="Settings"
        onClose={onClose}
        widthClass="max-w-[560px]"
      >
      <div className="flex flex-col gap-5 p-4">
        <section>
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-faint)]">
            Library
          </h3>
          <p className="mt-1 text-[11px] leading-5 text-[var(--text-muted)]">
            Collections and environments are plain JSON files in this folder.
          </p>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 font-mono text-[10px] text-[var(--text-muted)]">
              {visibleRoot || "Not loaded"}
            </code>
            <button
              type="button"
              onClick={() => void openFolder(root)}
              disabled={!root}
              title="Open library folder"
              className="flex h-[28px] items-center gap-1.5 rounded-md border border-[var(--border)] px-2 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-50"
            >
              <FolderOpen size={12} />
              Open
            </button>
          </div>
          <button
            type="button"
            onClick={() => void changeLocation()}
            disabled={moving}
            className="mt-2 flex h-[28px] items-center gap-1.5 rounded-md border border-[var(--border)] px-2.5 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-50"
          >
            <RefreshCw size={11} className={moving ? "animate-spin" : ""} />
            {moving ? "Copying library…" : "Change location (copy existing data)"}
          </button>
        </section>

        {settings ? (
          <KeychainSettingsSection settings={settings} saveSettings={saveSettings} />
        ) : null}

        <section>
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-faint)]">
            Application data folder
          </h3>
          <p className="mt-1 text-[11px] leading-5 text-[var(--text-muted)]">
            Settings, UI state, history and cookies live here (never in git).
            Changing this folder restarts Nixman. Your Library folder is unchanged.
          </p>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 font-mono text-[10px] text-[var(--text-muted)]">
              {visibleAppDataDir || "Not loaded"}
            </code>
            <button
              type="button"
              onClick={() => void openFolder(appDataDir)}
              disabled={!appDataDir}
              title="Open data folder"
              className="flex h-[28px] items-center gap-1.5 rounded-md border border-[var(--border)] px-2 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-50"
            >
              <FolderOpen size={12} />
              Open
            </button>
          </div>
          <p className="mt-2 text-[10px] leading-4 text-[var(--warning)]">
            The destination must be an existing empty folder. Data is copied and verified;
            the original is never moved or deleted. Temporary responses, WebView data,
            window state and logs remain OS-managed.
          </p>
          <button
            type="button"
            onClick={() => void changeDataLocation()}
            disabled={changingApplicationData || !appDataDir}
            className="mt-2 flex h-[28px] items-center gap-1.5 rounded-md border border-[var(--border)] px-2.5 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-50"
          >
            <RefreshCw size={11} className={changingApplicationData ? "animate-spin" : ""} />
            {changingApplicationData ? "Copying and verifying…" : "Change folder"}
          </button>
          <button
            type="button"
            onClick={() => setCookiesOpen(true)}
            aria-label="Manage cookies"
            className="mt-2 flex h-[28px] items-center gap-1.5 rounded-md border border-[var(--border)] px-2.5 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            <Cookie size={12} />
            Manage cookies…
          </button>
        </section>

        {settings ? (
          <SaveSettingsSection
            settings={settings}
            saveSettings={saveSettings}
          />
        ) : null}

        {settings ? (
          <NetworkSettingsSection
            settings={settings}
            saveSettings={saveSettings}
          />
        ) : null}

        {settings ? (
          <HistorySettingsSection
            settings={settings}
            saveSettings={saveSettings}
          />
        ) : null}

        {settings ? (
          <RunsSettingsSection settings={settings} saveSettings={saveSettings} />
        ) : null}

        {settings ? (
          <ScriptsSettingsSection
            settings={settings}
            saveSettings={saveSettings}
          />
        ) : null}

        <section>
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-faint)]">
            Active environment
          </h3>
          <p className="mt-1 text-[11px] text-[var(--text-muted)]">
            {activeEnvironment?.name ?? "No environment selected"}
          </p>
        </section>

        {warnings.length > 0 ? (
          <section>
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--warning)]">
              Library warnings
            </h3>
            <ul className="mt-1 flex list-disc flex-col gap-1 pl-4 text-[10px] text-[var(--text-muted)]">
              {warnings.map((warning) => (
                <li key={warning} className="break-all">
                  {warning}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="border-t border-[var(--border)] pt-3 text-[10px] text-[var(--text-faint)]">
          Local-only · No AI · No telemetry · Nixman {info?.version ?? "1.0.0"}
        </section>
      </div>
      </Modal>
      {cookiesOpen ? (
        <CookieManagerModal onClose={() => setCookiesOpen(false)} />
      ) : null}
    </>
  );
}
