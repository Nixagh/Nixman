import { describe, expect, it } from "vitest";

import { draftFromHistory, responseFromHistory } from "./history";
import type { HistoryEntry_Serialize } from "./ipc/bindings";
import { FALLBACK_REQUEST_SETTINGS } from "./requestSettings";

function entry(patch: Partial<HistoryEntry_Serialize> = {}): HistoryEntry_Serialize {
  return {
    id: "history-1",
    ts: "2026-11-21T08:00:00Z",
    name: "Login",
    collectionId: "collection-1",
    requestId: "request-1",
    environmentId: null,
    method: "POST",
    url: "https://api.test/login?tenant=acme",
    status: 200,
    statusText: "OK",
    timeMs: 12,
    sizeBytes: 34,
    error: null,
    request: {
      headers: [
        { key: "Authorization", value: "[redacted]" },
        { key: "X-Trace", value: "visible" },
      ],
      authType: "bearer",
      bodyPreview: '{"password":"***"}',
      bodySize: 19,
    },
    response: { contentType: "application/json", preview: "{}" },
    ...patch,
  };
}

describe("responseFromHistory", () => {
  it("restores a display-only text response preview", () => {
    const response = responseFromHistory(entry());

    expect(response.requestId).toBe("history:history-1");
    expect(response.status).toBe(200);
    expect(response.statusText).toBe("OK");
    expect(response.finalUrl).toBe("https://api.test/login?tenant=acme");
    expect(response.timings.totalMs).toBe(12);
    expect(response.body).toMatchObject({
      sizeBytes: 34,
      kind: "text",
      mime: "application/json",
      previewText: "{}",
      truncated: true,
    });
  });

  it("represents empty and unavailable binary bodies without fabricating text", () => {
    expect(
      responseFromHistory(
        entry({
          sizeBytes: 0,
          response: { contentType: null, preview: "" },
        }),
      ).body.kind,
    ).toBe("empty");
    expect(
      responseFromHistory(
        entry({
          sizeBytes: 128,
          response: { contentType: "application/octet-stream", preview: "" },
        }),
      ).body,
    ).toMatchObject({ kind: "binary", previewText: null, previewBytes: 0 });
  });
});

describe("draftFromHistory", () => {
  it("restores method, URL, params, headers, body and auth type", () => {
    const draft = draftFromHistory(entry(), {
      ...FALLBACK_REQUEST_SETTINGS,
      timeoutMs: 5_000,
    });

    expect(draft.method).toBe("POST");
    expect(draft.url).toBe("https://api.test/login");
    expect(draft.params[0]).toMatchObject({ key: "tenant", value: "acme" });
    expect(draft.headers[0]).toMatchObject({
      key: "Authorization",
      value: "[redacted]",
    });
    expect(draft.bodyMode).toBe("raw");
    expect(draft.bodyText).toContain("***");
    expect(draft.auth).toMatchObject({ type: "bearer", token: "" });
    expect(draft.settings.timeoutMs).toBe(5_000);
  });

  it("uses an empty body draft when there is no preview", () => {
    const draft = draftFromHistory(
      entry({
        method: "GET",
        request: {
          headers: [],
          authType: "none",
          bodyPreview: "",
          bodySize: 0,
        },
      }),
    );
    expect(draft.bodyMode).toBe("none");
    expect(draft.auth.type).toBe("none");
  });
});
