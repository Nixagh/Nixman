import { describe, expect, it } from "vitest";

import { defaultAuth } from "./auth";
import {
  createBodyRow,
  formatJson,
  graphqlVariablesError,
  normalizeRawLanguage,
} from "./body";
import { bodyFromDraft, draftFromRequest } from "./collection";
import type { Request_Serialize } from "./ipc/bindings";
import { FALLBACK_REQUEST_SETTINGS } from "./requestSettings";
import { createRow } from "./rows";
import type { Draft } from "./requestTypes";

function draft(patch: Partial<Draft> = {}): Draft {
  return {
    protocol: "http",
    method: "POST",
    url: "",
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
    settings: { ...FALLBACK_REQUEST_SETTINGS },
    scripts: { preRequest: "", tests: "" },
    ...patch,
  };
}

function request(body: Request_Serialize["body"]): Request_Serialize {
  return {
    id: "request-1",
    name: "Test",
    description: "",
    protocol: "http",
    method: "POST",
    url: { raw: "", query: [], pathVariables: [] },
    headers: [],
    body,
    auth: { type: "inherit" },
    scripts: { preRequest: "", tests: "" },
    settings: {
      followRedirects: true,
      maxRedirects: 10,
      timeoutMs: 30_000,
      connectTimeoutMs: 10_000,
      subprotocols: [],
      verifyTls: true,
      http2: true,
    },
  };
}

describe("bodyFromDraft", () => {
  it("serializes urlencoded entries and ignores the trailing empty row", () => {
    expect(
      bodyFromDraft(
        draft({
          bodyMode: "urlencoded",
          bodyEntries: [
            createBodyRow({ key: "a", value: "1" }),
            createBodyRow({ key: "off", value: "2", enabled: false }),
            createBodyRow(),
          ],
        }),
      ),
    ).toEqual({
      mode: "urlencoded",
      entries: [
        { key: "a", value: "1", enabled: true },
        { key: "off", value: "2", enabled: false },
      ],
    });
  });

  it("keeps text/file type for form data", () => {
    expect(
      bodyFromDraft(
        draft({
          bodyMode: "formData",
          bodyEntries: [
            createBodyRow({ key: "name", value: "nixman" }),
            createBodyRow({ key: "upload", value: "C:/tmp/a.bin", type: "file" }),
          ],
        }),
      ),
    ).toMatchObject({
      mode: "formData",
      entries: [
        { key: "name", type: "text" },
        { key: "upload", type: "file" },
      ],
    });
  });

  it("serializes GraphQL fields", () => {
    expect(
      bodyFromDraft(
        draft({
          bodyMode: "graphql",
          graphqlQuery: "{ ping }",
          graphqlVariables: '{"id":1}',
          graphqlOperationName: "Ping",
        }),
      ),
    ).toEqual({
      mode: "graphql",
      query: "{ ping }",
      variables: '{"id":1}',
      operationName: "Ping",
    });
  });
});

describe("draftFromRequest", () => {
  it("infers a language for legacy raw bodies without one", () => {
    const parsed = draftFromRequest(
      request({ mode: "raw", content: '{"a":1}', language: "" }),
    );
    expect(parsed.bodyLanguage).toBe("json");
    expect(parsed.bodyText).toBe('{"a":1}');
  });

  it("restores binary and GraphQL fields", () => {
    expect(
      draftFromRequest(request({ mode: "binary", filePath: "C:/tmp/a.bin" })),
    ).toMatchObject({ bodyMode: "binary", binaryPath: "C:/tmp/a.bin" });
    expect(
      draftFromRequest(
        request({
          mode: "graphql",
          query: "{ ping }",
          variables: '{"id":1}',
          operationName: "Ping",
        }),
      ),
    ).toMatchObject({
      bodyMode: "graphql",
      graphqlQuery: "{ ping }",
      graphqlVariables: '{"id":1}',
      graphqlOperationName: "Ping",
    });
  });
});

describe("GraphQL variables", () => {
  it("accepts empty and object JSON", () => {
    expect(graphqlVariablesError("")).toBeNull();
    expect(graphqlVariablesError('{"id":1}')).toBeNull();
  });

  it("rejects invalid or non-object JSON", () => {
    expect(graphqlVariablesError("{bad")).toContain("Expected");
    expect(graphqlVariablesError("[1,2]")).toContain("JSON object");
    expect(graphqlVariablesError("null")).toContain("JSON object");
  });
});

describe("formatJson", () => {
  it("formats plain JSON", () => {
    expect(formatJson('{"a":1}')).toEqual({
      value: '{\n  "a": 1\n}',
    });
  });

  it("keeps bare variables in values and keys", () => {
    const input =
      '{"id":{{petId}},{{dynamicKey}}:true,"query":"find {{name}}"}';
    expect(formatJson(input)).toEqual({
      value:
        '{\n  "id": {{petId}},\n  {{dynamicKey}}: true,\n  "query": "find {{name}}"\n}',
    });
  });

  it("keeps quoted variables quoted", () => {
    expect(formatJson('{"id":"{{petId}}"}')).toEqual({
      value: '{\n  "id": "{{petId}}"\n}',
    });
  });

  it("keeps variables inside escaped strings", () => {
    const input = '{"tpl":"say \\"{{token}}\\""}';
    expect(formatJson(input)).toEqual({
      value: '{\n  "tpl": "say \\"{{token}}\\""\n}',
    });
  });

  it("reports invalid JSON", () => {
    const result = formatJson('{"a": }');
    expect("error" in result).toBe(true);
  });
});

describe("raw language", () => {
  it("normalizes legacy bodies", () => {
    expect(normalizeRawLanguage(undefined, '{"a":1}')).toBe("json");
    expect(normalizeRawLanguage(undefined, "<root />")).toBe("xml");
    expect(normalizeRawLanguage(undefined, "plain")).toBe("text");
    expect(normalizeRawLanguage("html", "whatever")).toBe("html");
  });
});
