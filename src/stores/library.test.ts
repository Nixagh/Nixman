import { beforeEach, describe, expect, it, vi } from "vitest";

import { commands } from "@/lib/ipc/bindings";
import type { AppSettings_Serialize } from "@/lib/ipc/bindings";

const { writes } = vi.hoisted(() => ({ writes: [] as AppSettings_Serialize[] }));

vi.mock("@/lib/ipc/bindings", () => ({
  commands: {
    settingsSave: vi.fn(async (settings: AppSettings_Serialize) => {
      writes.push(structuredClone(settings));
      return settings;
    }),
    uiStateSave: async () => null,
  },
}));

const { useLibraryStore } = await import("./library");

function settings(): AppSettings_Serialize {
  return {
    libraryPath: "C:/library",
    activeEnvironmentId: null,
    recordHistory: true,
    historyMaxEntries: 10000,
    recordRuns: true,
    runsMaxPerTarget: 30,
    maxResponseBytes: 52428800,
    defaultTimeoutMs: 30000,
    followRedirects: true,
    maxRedirects: 10,
    verifyTls: true,
    http2: true,
    theme: "system",
    proxyMode: "none",
    proxyUrl: "",
    noProxy: "",
    scriptTimeoutMs: 5000,
    allowSendRequestInScripts: true,
    scriptsEnabled: true,
    defaultSavePath: "",
    saveWithoutPrompt: false,
    keychainEnabled: false,
  };
}

describe("saveSettings", () => {
  beforeEach(() => {
    writes.length = 0;
    useLibraryStore.setState({ settings: settings(), error: null });
  });

  it("composes two writes issued in the same interaction", async () => {
    // A blurred field and the checkbox clicked right after it are one blur-and-click apart, so
    // the second write must not carry the folder back to the value it was rendered with.
    await Promise.all([
      useLibraryStore.getState().saveSettings({ defaultSavePath: "C:/exports" }),
      useLibraryStore.getState().saveSettings({ saveWithoutPrompt: true }),
    ]);
    expect(writes[0]).toMatchObject({
      defaultSavePath: "C:/exports",
      saveWithoutPrompt: false,
    });
    expect(writes[1]).toMatchObject({
      defaultSavePath: "C:/exports",
      saveWithoutPrompt: true,
      libraryPath: "C:/library",
    });
    expect(useLibraryStore.getState().settings).toMatchObject({
      defaultSavePath: "C:/exports",
      saveWithoutPrompt: true,
    });
  });

  it("clears a field the caller sets back to empty", async () => {
    useLibraryStore.setState({
      settings: { ...settings(), defaultSavePath: "C:/exports", saveWithoutPrompt: true },
    });
    await useLibraryStore.getState().saveSettings({
      defaultSavePath: "",
      saveWithoutPrompt: false,
    });
    expect(writes[0]).toMatchObject({ defaultSavePath: "", saveWithoutPrompt: false });
    expect(useLibraryStore.getState().settings).toMatchObject({
      defaultSavePath: "",
      saveWithoutPrompt: false,
    });
  });

  it("puts the settings back when the write fails", async () => {
    // The toast store schedules its own dismissal, which needs a window the node env lacks.
    vi.stubGlobal("window", { setTimeout: (fn: () => void) => setTimeout(fn, 0) });
    vi.mocked(commands.settingsSave).mockRejectedValueOnce(new Error("disk full"));
    const saved = await useLibraryStore.getState().saveSettings({ theme: "dark" });
    expect(saved).toBe(false);
    expect(useLibraryStore.getState().settings?.theme).toBe("system");
    expect(useLibraryStore.getState().error).toBe("disk full");
    vi.unstubAllGlobals();
  });
});
