import { describe, expect, it } from "vitest";

import type { AppSettings_Serialize } from "./ipc/bindings";
import {
  FALLBACK_REQUEST_SETTINGS,
  maxRedirectsError,
  networkOptionsForRequest,
  normalizeRequestSettings,
  proxyModeError,
  requestSettingsFromApp,
  timeoutError,
} from "./requestSettings";

function appSettings(patch: Partial<AppSettings_Serialize> = {}): AppSettings_Serialize {
  return {
    libraryPath: "C:/library",
    activeEnvironmentId: null,
    recordHistory: true,
    historyMaxEntries: 10_000,
    recordRuns: true,
    runsMaxPerTarget: 30,
    maxResponseBytes: 52_428_800,
    defaultTimeoutMs: 15_000,
    followRedirects: false,
    maxRedirects: 3,
    verifyTls: false,
    http2: false,
    theme: "system",
    proxyMode: "manual",
    proxyUrl: "http://127.0.0.1:8888",
    noProxy: "localhost",
    scriptTimeoutMs: 5_000,
    allowSendRequestInScripts: true,
    scriptsEnabled: true,
    defaultSavePath: "",
    saveWithoutPrompt: false,
    keychainEnabled: false,
    ...patch,
  };
}

describe("request settings", () => {
  it("maps app defaults into a new request", () => {
    expect(requestSettingsFromApp(appSettings())).toEqual({
      followRedirects: false,
      maxRedirects: 3,
      timeoutMs: 15_000,
      connectTimeoutMs: 10_000,
      subprotocols: [],
      verifyTls: false,
      http2: false,
    });
  });

  it("normalizes missing request settings to safe defaults", () => {
    expect(normalizeRequestSettings()).toEqual(FALLBACK_REQUEST_SETTINGS);
    expect(normalizeRequestSettings({ timeoutMs: 5_000 })).toMatchObject({
      timeoutMs: 5_000,
      followRedirects: true,
      verifyTls: true,
    });
  });

  it("normalizes WebSocket timeout and subprotocols", () => {
    expect(
      normalizeRequestSettings({
        connectTimeoutMs: 2_500,
        subprotocols: [" chat ", "", "chat", "superchat"],
      }),
    ).toMatchObject({
      connectTimeoutMs: 2_500,
      subprotocols: ["chat", "superchat"],
    });
  });

  it("builds network options from request and app settings", () => {
    expect(
      networkOptionsForRequest(FALLBACK_REQUEST_SETTINGS, appSettings()),
    ).toMatchObject({
      followRedirects: true,
      maxRedirects: 10,
      proxyMode: "manual",
      proxyUrl: "http://127.0.0.1:8888",
      noProxy: "localhost",
    });
  });

  it("validates timeout, redirects and proxy settings", () => {
    expect(timeoutError(0)).toBeNull();
    expect(timeoutError(1_000)).toBeNull();
    expect(timeoutError(999)).toContain("1,000");
    expect(maxRedirectsError(0)).toBeNull();
    expect(maxRedirectsError(51)).toContain("50");
    expect(proxyModeError("none", "")).toBeNull();
    expect(proxyModeError("manual", "")).toContain("requires");
    expect(proxyModeError("manual", "not a url")).toContain("valid URL");
    expect(proxyModeError("manual", "http://127.0.0.1:8888")).toBeNull();
  });
});
