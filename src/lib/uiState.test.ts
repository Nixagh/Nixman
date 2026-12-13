import { describe, expect, it } from "vitest";

import { defaultAuth } from "./auth";
import { createBodyRow } from "./body";
import { FALLBACK_REQUEST_SETTINGS } from "./requestSettings";
import type { Draft } from "./requestTypes";
import { createRow } from "./rows";
import { buildUiState, parseUiState } from "./uiState";

function draft(patch: Partial<Draft> = {}): Draft {
  return {
    protocol: "http",
    method: "GET",
    url: "wss://example.test/socket",
    params: [createRow()],
    headers: [createRow()],
    bodyMode: "none",
    bodyText: "",
    bodyLanguage: "json",
    bodyEntries: [createBodyRow()],
    binaryPath: "",
    graphqlQuery: "",
    graphqlVariables: "",
    graphqlOperationName: "",
    auth: defaultAuth(),
    settings: {
      ...FALLBACK_REQUEST_SETTINGS,
      connectTimeoutMs: 4_000,
      subprotocols: ["chat", "superchat"],
    },
    scripts: { preRequest: "", tests: "" },
    ...patch,
  };
}

describe("UI state protocol persistence", () => {
  it("roundtrips WebSocket protocol and connection settings", () => {
    const state = buildUiState(
      [
        {
          id: "tab-1",
          collectionId: null,
          requestId: "request-1",
          name: "Socket",
          dirty: false,
          activeEditorTab: "settings",
          draft: draft({ protocol: "websocket" }),
        },
      ],
      "tab-1",
      [],
    );

    const parsed = parseUiState(JSON.stringify(state));
    expect(parsed?.tabs[0]?.draft.protocol).toBe("websocket");
    expect(parsed?.tabs[0]?.draft.settings).toMatchObject({
      connectTimeoutMs: 4_000,
      subprotocols: ["chat", "superchat"],
    });
  });

  it("scrubs plaintext auth secrets while preserving keychain references", () => {
    const state = buildUiState(
      [
        {
          id: "tab-1",
          collectionId: null,
          requestId: null,
          name: "Secure",
          dirty: true,
          activeEditorTab: "auth",
          draft: draft({
            auth: {
              ...defaultAuth(),
              type: "oauth2",
              password: "plaintext",
              token: "plaintext",
              value: "plaintext",
              oauth2: {
                profileId: "profile-1",
                authorizationUrl: "https://provider.test/authorize",
                tokenUrl: "https://provider.test/token",
                clientId: "client-1",
                scopes: ["openid"],
                audience: "",
                callbackPort: undefined,
                tokenRef: "nixman-oauth2:oauth",
              },
            },
          }),
        },
      ],
      "tab-1",
      [],
      true,
    );

    expect(state.tabs[0]?.draft.auth).toMatchObject({
      password: "",
      token: "",
      value: "",
      oauth2: { tokenRef: "nixman-oauth2:oauth" },
    });
    expect(JSON.stringify(state)).not.toContain("plaintext");
  });
  it("scrubs referenced auth even when keychain is later disabled", () => {
    const state = buildUiState(
      [
        {
          id: "tab-1",
          collectionId: null,
          requestId: null,
          name: "Secure",
          dirty: true,
          activeEditorTab: "auth",
          draft: draft({
            headers: [{ id: "h1", key: "X-Secret", value: "header-secret", enabled: true, secretRef: "nixman:header" }],
            auth: {
              ...defaultAuth(),
              type: "bearer",
              token: "plaintext",
              tokenRef: "nixman:token",
            },
          }),
        },
      ],
      "tab-1",
      [],
      false,
    );

    expect(state.tabs[0]?.draft.auth.token).toBe("");
    expect(state.tabs[0]?.draft.headers[0]?.value).toBe("");
    expect(JSON.stringify(state)).not.toContain("plaintext");
    expect(JSON.stringify(state)).not.toContain("header-secret");
  });

  it("defaults old drafts to HTTP and excludes runtime session data", () => {
    const persisted = buildUiState(
      [
        {
          id: "tab-1",
          collectionId: null,
          requestId: null,
          name: "Old",
          dirty: false,
          activeEditorTab: "params",
          draft: draft(),
        },
      ],
      "tab-1",
      [],
    );
    const old = JSON.parse(JSON.stringify(persisted)) as {
      tabs: { draft: Record<string, unknown> }[];
    };
    delete old.tabs[0]!.draft.protocol;
    Object.assign(old.tabs[0]!.draft, {
      frames: [{ preview: "secret" }],
      status: 101,
      error: "secret",
    });

    const parsed = parseUiState(JSON.stringify(old));
    expect(parsed?.tabs[0]?.draft.protocol).toBe("http");
    expect(JSON.stringify(parsed)).not.toContain("frames");
    expect(JSON.stringify(parsed)).not.toContain("status");
    expect(JSON.stringify(parsed)).not.toContain("error");
  });

  it("keeps runner plan selections across a restart", () => {
    const state = buildUiState([], null, [], false, {
      "collection:root": ["request-a", "request-b"],
      "collection:folder": ["request-a"],
    });

    expect(parseUiState(JSON.stringify(state))?.runner.selections).toEqual({
      "collection:root": ["request-a", "request-b"],
      "collection:folder": ["request-a"],
    });
  });

  it("accepts ui-state written before runner selections existed", () => {
    const legacy = JSON.stringify({
      schemaVersion: 1,
      activeTabId: null,
      tabs: [],
      sidebar: { expandedIds: [] },
    });

    expect(parseUiState(legacy)?.runner.selections).toEqual({});
    expect(parseUiState('{"runner":{"selections":"nope"}}')?.runner.selections).toEqual({});
  });
});
