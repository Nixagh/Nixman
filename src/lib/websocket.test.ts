import { describe, expect, it } from "vitest";

import { defaultAuth } from "./auth";
import { FALLBACK_REQUEST_SETTINGS } from "./requestSettings";
import type { Draft } from "./requestTypes";
import {
  buildWsConnectSpec,
  decodeBinaryFrame,
  wsMessageSize,
} from "./websocket";

const draft: Draft = {
  protocol: "websocket",
  method: "GET",
  url: "wss://example.test/ws?existing=1",
  params: [
    { id: "0", key: "existing", value: "1", enabled: true },
    { id: "1", key: "token", value: "{{token}}", enabled: true },
    { id: "2", key: "ignored", value: "x", enabled: false },
  ],
  headers: [
    { id: "3", key: "Origin", value: "https://example.test", enabled: true },
    { id: "4", key: "X-Disabled", value: "x", enabled: false },
  ],
  bodyMode: "none",
  bodyText: "",
  bodyLanguage: "json",
  bodyEntries: [],
  binaryPath: "",
  graphqlQuery: "",
  graphqlVariables: "",
  graphqlOperationName: "",
  auth: { ...defaultAuth(), type: "bearer", token: "{{token}}" },
  settings: { ...FALLBACK_REQUEST_SETTINGS, subprotocols: ["chat.v1"] },
  scripts: { preRequest: "", tests: "" },
};

describe("WebSocket helpers", () => {
  it("builds a spec with enabled params, headers, auth and WS settings", () => {
    expect(buildWsConnectSpec(draft, draft.auth)).toEqual({
      url: "wss://example.test/ws",
      query: [
        { key: "existing", value: "1", enabled: true },
        { key: "token", value: "{{token}}", enabled: true },
      ],
      headers: [
        { key: "Origin", value: "https://example.test", enabled: true },
      ],
      auth: { type: "bearer", token: "{{token}}" },
      connectTimeoutMs: 10_000,
      verifyTls: true,
      subprotocols: ["chat.v1"],
    });
  });

  it("decodes base64 binary frames and rejects malformed input", () => {
    expect([...decodeBinaryFrame("AAEC/w==")]).toEqual([0, 1, 2, 255]);
    expect(() => decodeBinaryFrame("not base64!")).toThrow(/valid base64/);
  });

  it("measures UTF-8 text and binary payloads", () => {
    expect(wsMessageSize({ type: "text", value: "xin chào" })).toBe(9);
    expect(wsMessageSize({ type: "binary", value: [1, 2, 3] })).toBe(3);
  });
});
