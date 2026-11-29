import type {
  AppSettings_Serialize,
  NetworkOptions_Deserialize,
  RequestSettings_Serialize,
} from "./ipc/bindings";

export type ProxyMode = "none" | "system" | "manual";

export const FALLBACK_REQUEST_SETTINGS: RequestSettings_Serialize = {
  followRedirects: true,
  maxRedirects: 10,
  timeoutMs: 30_000,
  connectTimeoutMs: 10_000,
  subprotocols: [],
  verifyTls: true,
  http2: true,
};

function normalizeSubprotocols(saved?: string[] | null): string[] {
  if (!Array.isArray(saved)) {
    return [];
  }
  return [...new Set(saved.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean))];
}

export function normalizeRequestSettings(
  saved?: Partial<RequestSettings_Serialize> | null,
): RequestSettings_Serialize {
  return {
    followRedirects:
      saved?.followRedirects ?? FALLBACK_REQUEST_SETTINGS.followRedirects,
    maxRedirects: saved?.maxRedirects ?? FALLBACK_REQUEST_SETTINGS.maxRedirects,
    timeoutMs: saved?.timeoutMs ?? FALLBACK_REQUEST_SETTINGS.timeoutMs,
    connectTimeoutMs:
      saved?.connectTimeoutMs ?? FALLBACK_REQUEST_SETTINGS.connectTimeoutMs,
    subprotocols: normalizeSubprotocols(saved?.subprotocols),
    verifyTls: saved?.verifyTls ?? FALLBACK_REQUEST_SETTINGS.verifyTls,
    http2: saved?.http2 ?? FALLBACK_REQUEST_SETTINGS.http2,
  };
}

export function requestSettingsFromApp(
  settings?: AppSettings_Serialize | null,
): RequestSettings_Serialize {
  if (!settings) {
    return { ...FALLBACK_REQUEST_SETTINGS };
  }
  return {
    followRedirects: settings.followRedirects,
    maxRedirects: settings.maxRedirects,
    timeoutMs: settings.defaultTimeoutMs,
    connectTimeoutMs: FALLBACK_REQUEST_SETTINGS.connectTimeoutMs,
    subprotocols: [],
    verifyTls: settings.verifyTls,
    http2: settings.http2,
  };
}

export function networkOptionsForRequest(
  settings: RequestSettings_Serialize,
  app: AppSettings_Serialize | null,
): NetworkOptions_Deserialize {
  return {
    followRedirects: settings.followRedirects,
    maxRedirects: settings.maxRedirects,
    verifyTls: settings.verifyTls,
    http2: settings.http2,
    proxyMode: app?.proxyMode ?? "none",
    proxyUrl: app?.proxyUrl ?? "",
    noProxy: app?.noProxy ?? "",
  };
}

export function timeoutError(timeoutMs: number): string | null {
  if (timeoutMs === 0 || (timeoutMs >= 1_000 && timeoutMs <= 600_000)) {
    return null;
  }
  return "Timeout must be 0 (disabled) or between 1,000 and 600,000 ms.";
}

export function maxRedirectsError(maxRedirects: number): string | null {
  if (maxRedirects >= 0 && maxRedirects <= 50) {
    return null;
  }
  return "Max redirects must be between 0 and 50.";
}

export function proxyModeError(
  mode: string,
  proxyUrl: string,
): string | null {
  if (mode === "manual") {
    if (!proxyUrl.trim()) {
      return "Manual proxy mode requires a proxy URL.";
    }
    try {
      const parsed = new URL(proxyUrl.trim());
      if (!["http:", "https:"].includes(parsed.protocol)) {
        return "Proxy URL must use http or https.";
      }
    } catch {
      return "Proxy URL is not a valid URL.";
    }
  }
  return null;
}
