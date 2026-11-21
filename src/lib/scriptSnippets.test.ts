import { describe, expect, it } from "vitest";

import { SCRIPT_SNIPPETS } from "./scriptSnippets";

describe("script snippets", () => {
  it("has unique ids, valid phases and non-empty code", () => {
    const ids = new Set<string>();
    for (const snippet of SCRIPT_SNIPPETS) {
      expect(snippet.id).toBeTruthy();
      expect(ids.has(snippet.id)).toBe(false);
      ids.add(snippet.id);
      expect(["preRequest", "tests"]).toContain(snippet.phase);
      expect(snippet.code.trim().length).toBeGreaterThan(0);
    }
  });

  it("covers common pre-request and test workflows", () => {
    expect(SCRIPT_SNIPPETS.some((snippet) => snippet.phase === "preRequest")).toBe(true);
    expect(SCRIPT_SNIPPETS.some((snippet) => snippet.phase === "tests")).toBe(true);
    expect(SCRIPT_SNIPPETS.some((snippet) => snippet.code.includes("pm.sendRequest"))).toBe(true);
    expect(SCRIPT_SNIPPETS.some((snippet) => snippet.code.includes("pm.response.json"))).toBe(true);
  });
});
