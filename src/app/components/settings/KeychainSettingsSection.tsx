import { KeyRound, ShieldCheck } from "lucide-react";
import { useState } from "react";

import type { AppSettings_Serialize } from "@/lib/ipc/bindings";
import { testKeychain } from "@/lib/ipc/secrets";
import { useToastStore } from "@/stores/toast";

export function KeychainSettingsSection({
  settings,
  saveSettings,
}: {
  settings: AppSettings_Serialize;
  saveSettings: (settings: AppSettings_Serialize) => Promise<boolean>;
}) {
  const [checking, setChecking] = useState(false);

  const check = async () => {
    setChecking(true);
    try {
      const ok = await testKeychain();
      useToastStore.getState().push(
        ok ? "OS keychain is available" : "OS keychain is unavailable",
        ok ? "success" : "error",
      );
    } catch (error) {
      useToastStore.getState().push(error instanceof Error ? error.message : String(error), "error");
    } finally {
      setChecking(false);
    }
  };

  const toggle = async (enabled: boolean) => {
    if (enabled) {
      setChecking(true);
      try {
        if (!(await testKeychain())) {
          useToastStore.getState().push("OS keychain is unavailable", "error");
          return;
        }
      } catch (error) {
        useToastStore.getState().push(error instanceof Error ? error.message : String(error), "error");
        return;
      } finally {
        setChecking(false);
      }
    }
    await saveSettings({ ...settings, keychainEnabled: enabled });
  };

  return (
    <section>
      <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-faint)]">
        <KeyRound size={12} />
        OS keychain
      </h3>
      <p className="mt-1 text-[11px] leading-5 text-[var(--text-muted)]">
        Store secret variables and auth credentials in Windows Credential Manager,
        macOS Keychain or Linux Secret Service. Collection files keep only device-local
        references; exports never include the protected values.
      </p>
      <label className="mt-2 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
        <input
          type="checkbox"
          checked={settings.keychainEnabled}
          onChange={(event) => void toggle(event.target.checked)}
          disabled={checking}
          className="h-3 w-3 accent-[var(--accent)]"
        />
        Use OS keychain for newly saved secrets
      </label>
      <button
        type="button"
        onClick={() => void check()}
        disabled={checking}
        className="mt-2 flex h-[28px] items-center gap-1.5 rounded-md border border-[var(--border)] px-2.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-50"
      >
        <ShieldCheck size={11} />
        {checking ? "Checking…" : "Test OS keychain"}
      </button>
    </section>
  );
}
