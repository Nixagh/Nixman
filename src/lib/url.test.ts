import { describe, expect, it } from "vitest";

import { buildUrlWithParams, normalizeUrl, parseQueryParams, stripQuery } from "./url";

describe("parseQueryParams", () => {
  it("parses encoded keys, values and plus signs", () => {
    expect(parseQueryParams("https://api.test/users?a=1&name=John+Doe&x=%2F")).toEqual([
      { key: "a", value: "1", enabled: true },
      { key: "name", value: "John Doe", enabled: true },
      { key: "x", value: "/", enabled: true },
    ]);
  });

  it("ignores the hash and empty params", () => {
    expect(parseQueryParams("https://api.test?b=2#top")).toEqual([
      { key: "b", value: "2", enabled: true },
    ]);
    expect(parseQueryParams("https://api.test/path")).toEqual([]);
  });
});

describe("buildUrlWithParams", () => {
  it("rebuilds the query while preserving path and hash", () => {
    expect(
      buildUrlWithParams("https://api.test/users?old=1#top", [
        { key: "page", value: "2", enabled: true },
        { key: "debug", value: "1", enabled: false },
      ]),
    ).toBe("https://api.test/users?page=2#top");
  });

  it("removes the query when no enabled params remain", () => {
    expect(
      buildUrlWithParams("https://api.test/users?a=1", [
        { key: "a", value: "1", enabled: false },
      ]),
    ).toBe("https://api.test/users");
  });

  it("keeps variable tokens readable in the URL display", () => {
    expect(
      buildUrlWithParams("https://api.test/users", [
        { key: "q", value: "{{token}}", enabled: true },
      ]),
    ).toBe("https://api.test/users?q={{token}}");
  });
});

describe("normalizeUrl", () => {
  it("keeps existing schemes", () => {
    expect(normalizeUrl("https://api.test")).toBe("https://api.test");
  });

  it("adds http:// for bare hosts", () => {
    expect(normalizeUrl("localhost:8787/health")).toBe("http://localhost:8787/health");
  });

  it("does not prefix URLs that start with a variable", () => {
    expect(normalizeUrl("{{baseUrl}}/health")).toBe("{{baseUrl}}/health");
  });
});

describe("stripQuery", () => {
  it("removes the query and keeps the hash", () => {
    expect(stripQuery("{{baseUrl}}/health?a=1#top")).toBe("{{baseUrl}}/health#top");
  });
});
