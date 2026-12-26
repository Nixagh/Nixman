import { RotateCcw, ShieldAlert } from "lucide-react";

import type {
  AppSettings_Serialize,
  RequestProtocol,
  RequestSettings_Serialize,
} from "@/lib/ipc/bindings";
import {
  maxRedirectsError,
  requestSettingsFromApp,
  timeoutError,
} from "@/lib/requestSettings";

export function RequestSettingsEditor({
  settings,
  onChange,
  appSettings,
  protocol = "http",
}: {
  settings: RequestSettings_Serialize;
  onChange: (settings: RequestSettings_Serialize) => void;
  appSettings: AppSettings_Serialize | null;
  protocol?: RequestProtocol;
}) {
  const update = (patch: Partial<RequestSettings_Serialize>) =>
    onChange({ ...settings, ...patch });
  const timeoutWarning = timeoutError(settings.timeoutMs);
  const redirectWarning = maxRedirectsError(settings.maxRedirects);

  if (protocol === "websocket") {
    return (
      <div className="flex max-w-[720px] flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-[11px] font-medium text-[var(--text)]">WebSocket settings</h3>
            <p className="mt-0.5 text-[10px] leading-4 text-[var(--text-faint)]">
              Connection settings are stored with this request. Frames are session-only.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onChange(requestSettingsFromApp(appSettings))}
            className="flex h-[26px] shrink-0 items-center gap-1.5 rounded-md border border-[var(--border)] px-2 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            <RotateCcw size={10} />
            Use app defaults
          </button>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">Connect timeout (ms)</span>
            <input
              type="number"
              min={100}
              max={60_000}
              step={100}
              value={settings.connectTimeoutMs}
              onChange={(event) => update({ connectTimeoutMs: Number(event.target.value) || 0 })}
              aria-label="WebSocket connect timeout"
              className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
            />
            <span className="text-[9px] text-[var(--text-faint)]">100–60,000 ms for the opening handshake.</span>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">Subprotocols</span>
            <input
              value={settings.subprotocols.join(", ")}
              onChange={(event) =>
                update({
                  subprotocols: event.target.value
                    .split(",")
                    .map((value) => value.trim())
                    .filter(Boolean),
                })
              }
              placeholder="graphql-ws, chat.v1"
              aria-label="WebSocket subprotocols"
              className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
            />
            <span className="text-[9px] text-[var(--text-faint)]">Comma-separated, maximum 20.</span>
          </label>
        </div>
        <label className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={settings.verifyTls}
            onChange={(event) => update({ verifyTls: event.target.checked })}
            aria-label="Verify WebSocket TLS certificates"
            className="h-3 w-3 accent-[var(--accent)]"
          />
          Verify TLS certificates
        </label>
        {!settings.verifyTls ? (
          <div className="flex items-start gap-2 rounded-md border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-3 py-2 text-[10px] leading-4 text-[var(--warning)]">
            <ShieldAlert size={12} className="mt-0.5 shrink-0" />
            TLS verification is disabled. Only use this for trusted development servers.
          </div>
        ) : null}
      </div>
    );
  }

  if (protocol === "grpc") {
    return (
      <div className="flex max-w-[720px] flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-[11px] font-medium text-[var(--text)]">gRPC settings</h3>
            <p className="mt-0.5 text-[10px] leading-4 text-[var(--text-faint)]">
              The call deadline sits next to the method picker. Protos are stored with the
              collection, not the request.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onChange(requestSettingsFromApp(appSettings))}
            className="flex h-[26px] shrink-0 items-center gap-1.5 rounded-md border border-[var(--border)] px-2 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            <RotateCcw size={10} />
            Use app defaults
          </button>
        </div>
        <label className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={settings.verifyTls}
            onChange={(event) => update({ verifyTls: event.target.checked })}
            aria-label="Verify gRPC TLS certificates"
            className="h-3 w-3 accent-[var(--accent)]"
          />
          Verify TLS certificates
        </label>
        {!settings.verifyTls ? (
          <div className="flex items-start gap-2 rounded-md border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-3 py-2 text-[10px] leading-4 text-[var(--warning)]">
            <ShieldAlert size={12} className="mt-0.5 shrink-0" />
            TLS verification is disabled. Only use this for trusted development servers.
          </div>
        ) : null}
        <p className="text-[10px] leading-4 text-[var(--text-faint)]">
          gRPC always runs on HTTP/2, so the HTTP timeout, redirect and HTTP/2 switches do not
          apply to this request.
        </p>
      </div>
    );
  }

  return (
    <div className="flex max-w-[720px] flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-[11px] font-medium text-[var(--text)]">
            Request settings
          </h3>
          <p className="mt-0.5 text-[10px] leading-4 text-[var(--text-faint)]">
            These values are stored with this request and do not follow future
            app defaults.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onChange(requestSettingsFromApp(appSettings))}
          className="flex h-[26px] shrink-0 items-center gap-1.5 rounded-md border border-[var(--border)] px-2 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)]"
        >
          <RotateCcw size={10} />
          Use app defaults
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
            Timeout (ms)
          </span>
          <input
            type="number"
            min={0}
            max={600_000}
            step={1_000}
            value={settings.timeoutMs}
            onChange={(event) =>
              update({ timeoutMs: Number(event.target.value) || 0 })
            }
            aria-label="Request timeout"
            className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
          />
          <span className="text-[9px] text-[var(--text-faint)]">
            0 disables the timeout. Otherwise 1,000–600,000.
          </span>
          {timeoutWarning ? (
            <span className="text-[10px] text-[var(--danger)]">
              {timeoutWarning}
            </span>
          ) : null}
        </label>

        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
            <input
              type="checkbox"
              checked={settings.followRedirects}
              onChange={(event) =>
                update({ followRedirects: event.target.checked })
              }
              aria-label="Follow redirects"
              className="h-3 w-3 accent-[var(--accent)]"
            />
            Follow redirects
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
              Max redirects
            </span>
            <input
              type="number"
              min={0}
              max={50}
              value={settings.maxRedirects}
              disabled={!settings.followRedirects}
              onChange={(event) =>
                update({ maxRedirects: Number(event.target.value) || 0 })
              }
              aria-label="Max redirects"
              className="h-[30px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 font-mono text-[11px] outline-none focus:border-[var(--accent)] disabled:opacity-50"
            />
            {redirectWarning ? (
              <span className="text-[10px] text-[var(--danger)]">
                {redirectWarning}
              </span>
            ) : null}
          </label>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <label className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={settings.verifyTls}
            onChange={(event) => update({ verifyTls: event.target.checked })}
            aria-label="Verify TLS certificates"
            className="h-3 w-3 accent-[var(--accent)]"
          />
          Verify TLS certificates
        </label>
        <label className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={settings.http2}
            onChange={(event) => update({ http2: event.target.checked })}
            aria-label="Enable HTTP/2"
            className="h-3 w-3 accent-[var(--accent)]"
          />
          Enable HTTP/2
        </label>
      </div>

      {!settings.verifyTls ? (
        <div className="flex items-start gap-2 rounded-md border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-3 py-2 text-[10px] leading-4 text-[var(--warning)]">
          <ShieldAlert size={12} className="mt-0.5 shrink-0" />
          TLS verification is disabled for this request. Only use this for
          trusted development servers.
        </div>
      ) : null}
    </div>
  );
}
