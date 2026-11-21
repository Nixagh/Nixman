import { describe, expect, it } from "vitest";

import { looksLikeCurl, parseCurl } from "./curl";

function parse(command: string) {
  const result = parseCurl(command);
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.request;
}

describe("cURL import", () => {
  it("detects and parses URL, headers and default method", () => {
    const request = parse(
      `curl 'https://api.test/users?limit=10' -H 'Accept: application/json' -H "X-Env: staging"`,
    );
    expect(looksLikeCurl("  curl https://api.test")).toBe(true);
    expect(request.method).toBe("GET");
    expect(request.url).toBe("https://api.test/users?limit=10");
    expect(request.headers).toEqual([
      { key: "Accept", value: "application/json" },
      { key: "X-Env", value: "staging" },
    ]);
  });

  it("parses multiline POST JSON", () => {
    const request = parse(`curl -sS -X POST https://api.test/users \\
      -H "Content-Type: application/json" \\
      -d '{"name":"Nixman","active":true}'`);
    expect(request.method).toBe("POST");
    expect(request.bodyMode).toBe("raw");
    expect(request.bodyLanguage).toBe("json");
    expect(JSON.parse(request.bodyText)).toEqual({
      name: "Nixman",
      active: true,
    });
  });

  it("parses multipart forms including Windows file paths", () => {
    const request = parse(
      `curl -F 'name=Nixman' -F "file=@C:\\Users\\me\\a.txt;type=text/plain" https://api.test/upload`,
    );
    expect(request.method).toBe("POST");
    expect(request.bodyMode).toBe("formData");
    expect(request.bodyEntries).toMatchObject([
      { key: "name", value: "Nixman", type: "text" },
      {
        key: "file",
        value: "C:\\Users\\me\\a.txt",
        type: "file",
      },
    ]);
  });

  it("supports basic auth, insecure, timeout and -G", () => {
    const request = parse(
      `curl -sSLk -u user:pass --max-time 5 -G 'https://api.test/search' -d 'q=nix man'`,
    );
    expect(request.method).toBe("GET");
    expect(request.url).toBe("https://api.test/search?q=nix man");
    expect(request.auth).toMatchObject({
      type: "basic",
      username: "user",
      password: "pass",
    });
    expect(request.settings).toMatchObject({
      followRedirects: true,
      verifyTls: false,
      timeoutMs: 5000,
    });
  });

  it("infers urlencoded bodies and decodes entries", () => {
    const request = parse(
      `curl -d 'a=1&b=hello+world' https://api.test/form`,
    );
    expect(request.method).toBe("POST");
    expect(request.bodyMode).toBe("urlencoded");
    expect(request.bodyEntries).toMatchObject([
      { key: "a", value: "1" },
      { key: "b", value: "hello world" },
    ]);
  });

  it("supports OAuth2 bearer tokens and rejects broken commands", () => {
    const request = parse(
      `curl --oauth2-bearer abc https://api.test/me`,
    );
    expect(request.auth).toMatchObject({ type: "bearer", token: "abc" });
    expect(parseCurl("curl 'https://api.test").ok).toBe(false);
    expect(parseCurl("https://api.test").ok).toBe(false);
  });
});
