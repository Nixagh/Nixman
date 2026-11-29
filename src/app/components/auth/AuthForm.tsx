import { KeyRound, LogOut, RefreshCw, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";

import {
  AUTH_KINDS,
  type AuthDraft,
  type OAuth2Draft,
} from "@/lib/auth";
import {
  authorizeOAuth2,
  logoutOAuth2,
  oauth2Status,
  refreshOAuth2,
  type OAuth2Status,
} from "@/lib/ipc/oauth2";
import { revealSecret } from "@/lib/ipc/secrets";
import { useToastStore } from "@/stores/toast";

import { SelectMenu } from "../ui/SelectMenu";

function emptyOAuth2(): OAuth2Draft {
  return {
    profileId: "",
    authorizationUrl: "",
    tokenUrl: "",
    clientId: "",
    scopes: [],
    audience: "",
    callbackPort: undefined,
    tokenRef: undefined,
  };
}

export function AuthForm({
  value,
  onChange,
}: {
  value: AuthDraft;
  onChange: (value: AuthDraft) => void;
}) {
  const update = (patch: Partial<AuthDraft>) =>
    onChange({ ...value, ...patch });
  const [status, setStatus] = useState<OAuth2Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [revealing, setRevealing] = useState<string | null>(null);

  useEffect(() => {
    if (value.type !== "oauth2" || !value.oauth2?.tokenRef) {
      return;
    }
    let active = true;
    void oauth2Status(value.oauth2)
      .then((next) => {
        if (active) setStatus(next);
      })
      .catch(() => {
        if (active) setStatus(null);
      });
    return () => {
      active = false;
    };
  }, [value.type, value.oauth2]);

  const oauth2 = value.oauth2 ?? emptyOAuth2();
  const updateOAuth2 = (patch: Partial<OAuth2Draft>) => {
    const securityChanged = [
      "authorizationUrl",
      "tokenUrl",
      "clientId",
      "scopes",
      "audience",
    ].some((key) => key in patch);
    const next = { ...oauth2, ...patch };
    if (securityChanged && oauth2.tokenRef) {
      setStatus(null);
    }
    if (!next.profileId) {
      next.profileId = crypto.randomUUID();
    }
    update({ oauth2: next });
  };

  const runOAuth2 = async (
    action: (config: OAuth2Draft) => Promise<{ config: OAuth2Draft; status: OAuth2Status }>,
  ) => {
    if (busy) return;
    const config = { ...oauth2, profileId: oauth2.profileId || crypto.randomUUID() };
    setBusy(true);
    try {
      const result = await action(config);
      update({ oauth2: result.config });
      setStatus(result.status);
    } catch (error) {
      useToastStore.getState().push(error instanceof Error ? error.message : String(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const reveal = async (reference: string, field: "password" | "token" | "value") => {
    if (revealing) return;
    setRevealing(reference);
    try {
      update({ [field]: await revealSecret(reference) });
    } catch (error) {
      useToastStore.getState().push(error instanceof Error ? error.message : String(error), "error");
    } finally {
      setRevealing(null);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1">
        <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
          Auth type
        </span>
        <SelectMenu
          value={value.type}
          onValueChange={(type) => update({ type })}
          options={[
            {
              options: AUTH_KINDS.map((kind) => ({
                value: kind.id,
                label: kind.label,
              })),
            },
          ]}
          ariaLabel="Auth type"
          triggerClassName="h-[30px] w-full rounded-md text-[12px]"
        />
      </label>

      {value.type === "inherit" ? (
        <p className="rounded-md border border-[var(--border)] bg-[var(--surface-2)]/50 px-2.5 py-2 text-[10px] leading-4 text-[var(--text-faint)]">
          Use the nearest auth configured on a folder, or the collection auth.
        </p>
      ) : null}

      {value.type === "none" ? (
        <p className="rounded-md border border-[var(--border)] bg-[var(--surface-2)]/50 px-2.5 py-2 text-[10px] leading-4 text-[var(--text-faint)]">
          No auth header or query parameter will be attached.
        </p>
      ) : null}

      {value.type === "basic" ? (
        <>
          <AuthField
            label="Username"
            value={value.username}
            onChange={(username) => update({ username })}
            placeholder="username"
          />
          <AuthField
            label="Password"
            value={value.password}
            onChange={(password) => update({ password })}
            placeholder="password"
            password
            secretRef={value.passwordRef}
            revealing={Boolean(value.passwordRef) && revealing === value.passwordRef}
            onReveal={() => value.passwordRef && void reveal(value.passwordRef, "password")}
          />
        </>
      ) : null}

      {value.type === "bearer" ? (
        <AuthField
          label="Token"
          value={value.token}
          onChange={(token) => update({ token })}
          placeholder="{{token}}"
          mono
          secretRef={value.tokenRef}
          revealing={Boolean(value.tokenRef) && revealing === value.tokenRef}
          onReveal={() => value.tokenRef && void reveal(value.tokenRef, "token")}
        />
      ) : null}

      {value.type === "apiKey" ? (
        <>
          <AuthField
            label="Key"
            value={value.key}
            onChange={(key) => update({ key })}
            placeholder="X-API-Key"
            mono
          />
          <AuthField
            label="Value"
            value={value.value}
            onChange={(nextValue) => update({ value: nextValue })}
            placeholder="{{apiKey}}"
            mono
            secretRef={value.valueRef}
            revealing={Boolean(value.valueRef) && revealing === value.valueRef}
            onReveal={() => value.valueRef && void reveal(value.valueRef, "value")}
          />
          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
              Add to
            </span>
            <SelectMenu
              value={value.in}
              onValueChange={(location) => update({ in: location })}
              options={[
                {
                  options: [
                    { value: "header", label: "Header" },
                    { value: "query", label: "Query parameter" },
                  ],
                },
              ]}
              ariaLabel="API key location"
              triggerClassName="h-[30px] w-full rounded-md text-[12px]"
            />
          </label>
        </>
      ) : null}

      {value.type === "oauth2" ? (
        <div className="flex flex-col gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-2)]/40 p-3">
          <AuthField
            label="Authorization URL"
            value={oauth2.authorizationUrl}
            onChange={(authorizationUrl) => updateOAuth2({ authorizationUrl })}
            placeholder="https://provider.example/authorize"
            mono
          />
          <AuthField
            label="Token URL"
            value={oauth2.tokenUrl}
            onChange={(tokenUrl) => updateOAuth2({ tokenUrl })}
            placeholder="https://provider.example/token"
            mono
          />
          <AuthField
            label="Client ID"
            value={oauth2.clientId}
            onChange={(clientId) => updateOAuth2({ clientId })}
            placeholder="public-client-id"
            mono
          />
          <AuthField
            label="Scopes"
            value={oauth2.scopes.join(", ")}
            onChange={(scopes) =>
              updateOAuth2({ scopes: scopes.split(",").map((scope) => scope.trim()).filter(Boolean) })
            }
            placeholder="openid, profile, api"
            mono
          />
          <AuthField
            label="Audience (optional)"
            value={oauth2.audience ?? ""}
            onChange={(audience) => updateOAuth2({ audience })}
            placeholder="https://api.example.com"
            mono
          />
          <AuthField
            label="Callback port (optional)"
            value={oauth2.callbackPort == null ? "" : String(oauth2.callbackPort)}
            onChange={(port) =>
              updateOAuth2({ callbackPort: port ? Number(port) : undefined })
            }
            placeholder="Automatic"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void runOAuth2(authorizeOAuth2)}
              disabled={busy || !oauth2.authorizationUrl || !oauth2.tokenUrl || !oauth2.clientId}
              className="flex h-[28px] items-center gap-1.5 rounded-md bg-[var(--accent)] px-2.5 text-[10px] font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              <ShieldCheck size={11} />
              {busy ? "Authorizing…" : "Authorize with PKCE"}
            </button>
            <button
              type="button"
              onClick={() => void runOAuth2(refreshOAuth2)}
              disabled={busy || !oauth2.tokenRef}
              className="flex h-[28px] items-center gap-1.5 rounded-md border border-[var(--border)] px-2.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] disabled:opacity-50"
            >
              <RefreshCw size={11} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => void runOAuth2(logoutOAuth2)}
              disabled={busy || !oauth2.tokenRef}
              className="flex h-[28px] items-center gap-1.5 rounded-md border border-[var(--border)] px-2.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] disabled:opacity-50"
            >
              <LogOut size={11} />
              Log out
            </button>
          </div>
          <p className="text-[10px] leading-4 text-[var(--text-faint)]">
            {status?.authorized
              ? `Authorized${status.expiresAt ? ` · expires ${new Date(status.expiresAt * 1000).toLocaleString()}` : ""}`
              : oauth2.tokenRef
                ? "Authorization required"
                : "Tokens are stored only in the OS keychain after authorization."}
          </p>
        </div>
      ) : null}
    </div>
  );
}

function AuthField({
  label,
  value,
  onChange,
  placeholder,
  password = false,
  mono = false,
  secretRef = null,
  revealing = false,
  onReveal,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  password?: boolean;
  mono?: boolean;
  secretRef?: string | null;
  revealing?: boolean;
  onReveal?: () => void;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
        {label}
      </span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={secretRef ? "Stored in OS keychain" : placeholder}
        spellCheck={false}
        autoComplete="off"
        type={password ? "password" : "text"}
        className={`h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2.5 text-[12px] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)] ${
          mono ? "font-mono" : ""
        }`}
      />
      {secretRef ? (
        <button
          type="button"
          onClick={onReveal}
          disabled={revealing}
          className="flex h-[24px] items-center gap-1 self-start rounded px-1 text-[9px] text-[var(--text-faint)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-50"
        >
          <KeyRound size={10} />
          {revealing ? "Revealing…" : "Reveal OS keychain secret"}
        </button>
      ) : null}
    </label>
  );
}
