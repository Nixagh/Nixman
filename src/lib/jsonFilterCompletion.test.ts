import { describe, expect, it } from "vitest";

import { completeJsonFilter } from "./jsonFilterCompletion";

const source = JSON.stringify({
  data: {
    items: [
      { id: 1, name: "first" },
      { id: 2, name: "second" },
    ],
    "odd key": true,
    tags: ["one", "two"],
  },
  users: [{ email: "a@example.test" }],
});

describe("JSON filter autocomplete", () => {
  it("suggests root keys and preserves a canonical path", () => {
    const result = completeJsonFilter(source, "");
    expect(result.map((item) => item.label)).toEqual(["data", "users"]);
    expect(result[0]?.text).toBe("data");
  });

  it("completes nested object keys after a dot", () => {
    const result = completeJsonFilter(source, "$.data.it");
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      label: "items",
      text: "$.data.items",
      detail: "array",
    });
  });

  it("suggests only wildcard inside an array bracket", () => {
    const result = completeJsonFilter(source, "$.data.items[");
    expect(result.map((item) => item.label)).toEqual(["[*]"]);
    expect(result[0]?.text).toBe("$.data.items[*]");
  });

  it("suggests only wildcard after a complete array path", () => {
    const result = completeJsonFilter(source, "$.data.items");
    expect(result.map((item) => item.label)).toEqual(["[*]"]);
    expect(result[0]?.text).toBe("$.data.items[*]");
  });

  it("suggests child keys after a wildcard instead of repeating indexes", () => {
    const result = completeJsonFilter(source, "$.data.items[*]");
    expect(result.map((item) => item.label)).toEqual(["id", "name"]);
    expect(result[1]?.text).toBe("$.data.items[*].name");
  });

  it("suggests child keys after a wildcard dot", () => {
    const result = completeJsonFilter(source, "$.data.items[*].");
    expect(result.map((item) => item.label)).toEqual(["id", "name"]);
    expect(result[1]?.text).toBe("$.data.items[*].name");
  });

  it("does not suggest wildcard for arrays of primitive values", () => {
    expect(completeJsonFilter(source, "$.data.tags")).toEqual([]);
    expect(completeJsonFilter(source, "$.data.tags[*]")).toEqual([]);
  });

  it("suggests child keys after a complete array item", () => {
    const result = completeJsonFilter(source, "$.data.items[0].");
    expect(result.map((item) => item.label)).toEqual(["id", "name"]);
    expect(result[1]?.text).toBe("$.data.items[0].name");
  });

  it("uses bracket notation for keys with spaces", () => {
    const result = completeJsonFilter(source, '$.data["odd');
    expect(result).toHaveLength(1);
    expect(result[0]?.text).toBe('$.data["odd key"]');
  });

  it("returns no suggestions for invalid JSON or missing paths", () => {
    expect(completeJsonFilter("not json", "")).toEqual([]);
    expect(completeJsonFilter(source, "$.missing.")).toEqual([]);
  });
});
