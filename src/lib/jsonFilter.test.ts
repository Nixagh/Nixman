import { describe, expect, it } from "vitest";

import { filterJson } from "./jsonFilter";

const source = JSON.stringify({
  data: {
    items: [
      { id: 1, name: "one" },
      { id: 2, name: "two" },
    ],
  },
});

function filtered(sourceText: string, filter: string): unknown {
  const result = filterJson(sourceText, filter);
  if (!result.ok) {
    throw new Error(result.error);
  }
  return JSON.parse(result.text);
}

describe("JSON filter", () => {
  it("selects nested keys and array indexes", () => {
    expect(filtered(source, "data.items[1].name")).toBe("two");
    expect(filtered(source, "$.data.items[0]")).toEqual({
      id: 1,
      name: "one",
    });
  });

  it("supports wildcards and quoted keys", () => {
    expect(filtered(source, "data.items[*].id")).toEqual([1, 2]);
    expect(filtered(source, "$['data']['items'][0]['id']")).toBe(1);
  });

  it("reports empty and invalid filters without throwing", () => {
    expect(filterJson(source, "").ok).toBe(true);
    const missing = filterJson(source, "data.nope");
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error).toContain("No value matched");
    }
    const invalid = filterJson(source, "data[id");
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.error).toContain("Missing ]");
    }
  });
});
