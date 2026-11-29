import { describe, expect, it } from "vitest";

import { defaultAuth } from "./auth";
import { createBodyRow } from "./body";
import { generateCurl } from "./curlGenerate";
import type { BodyMode } from "./requestTypes";
import { createRow } from "./rows";
import type { ScopeVariable } from "./variables";

const variables: ScopeVariable[] = [
  {
    key: "baseUrl",
    value: "https://api.test",
    secret: false,
    scope: "environment",
    scopeLabel: "Environment",
  },
  {
    key: "token",
    value: "abc",
    secret: true,
    scope: "environment",
    scopeLabel: "Environment",
  },
];

function baseInput() {
  return {
    method: "POST",
    url: "{{baseUrl}}/users",
    params: [createRow({ key: "limit", value: "10" })],
    headers: [createRow({ key: "Accept", value: "application/json" })],
    bodyMode: "raw" as BodyMode,
    bodyText: '{"name":"{{token}}"}',
    bodyLanguage: "json" as const,
    bodyEntries: [createBodyRow()],
    binaryPath: "",
    graphqlQuery: "",
    graphqlVariables: "",
    graphqlOperationName: "",
    auth: defaultAuth(),
    settings: {
      followRedirects: false,
      maxRedirects: 10,
      timeoutMs: 30_000,
      connectTimeoutMs: 10_000,
      subprotocols: [],
      verifyTls: true,
      http2: true,
    },
    variables,
  };
}

describe("cURL generation", () => {
  it("resolves variables and includes JSON content type", () => {
    const curl = generateCurl(baseInput());
    expect(curl).toContain("--request POST");
    expect(curl).toContain("--url 'https://api.test/users?limit=10'");
    expect(curl).toContain("--header 'Content-Type: application/json'");
    expect(curl).toContain("--data-raw '{\"name\":\"abc\"}'");
  });

  it("adds basic auth and request settings", () => {
    const input = baseInput();
    input.auth = { ...defaultAuth(), type: "basic", username: "user", password: "pass" };
    input.settings.verifyTls = false;
    input.settings.followRedirects = true;
    input.settings.timeoutMs = 5_000;
    const curl = generateCurl(input);
    expect(curl).toContain("--user 'user:pass'");
    expect(curl).toContain("--insecure");
    expect(curl).toContain("--location");
    expect(curl).toContain("--max-time 5");
  });

  it("supports bearer auth and form data files", () => {
    const input = baseInput();
    input.bodyMode = "formData";
    input.bodyEntries = [
      createBodyRow({ key: "file", value: "C:/tmp/a.png", type: "file" }),
      createBodyRow({ key: "name", value: "{{token}}" }),
    ];
    input.auth = { ...defaultAuth(), type: "bearer", token: "{{token}}" };
    const curl = generateCurl(input);
    expect(curl).toContain("--header 'Authorization: Bearer abc'");
    expect(curl).toContain("--form 'file=@C:/tmp/a.png'");
    expect(curl).toContain("--form 'name=abc'");
  });
});
