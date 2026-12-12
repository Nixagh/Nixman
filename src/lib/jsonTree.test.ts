import { describe, expect, it } from "vitest";

import {
  childCount,
  childEntries,
  isContainer,
  jsonKind,
  suggestVariableName,
  valuePreview,
  valueToText,
} from "./jsonTree";

describe("json tree shapes", () => {
  it("classifies every JSON value", () => {
    expect(jsonKind({})).toBe("object");
    expect(jsonKind([])).toBe("array");
    expect(jsonKind("x")).toBe("string");
    expect(jsonKind(1)).toBe("number");
    expect(jsonKind(true)).toBe("boolean");
    expect(jsonKind(null)).toBe("null");
    expect(jsonKind(undefined)).toBe("string");
  });

  it("lists object keys and array indices in order", () => {
    expect(childEntries({ b: 1, a: 2 }).map((entry) => entry.key)).toEqual(["b", "a"]);
    expect(childEntries(["x", "y"])).toEqual([
      { key: "0", value: "x" },
      { key: "1", value: "y" },
    ]);
    expect(childEntries("nope")).toEqual([]);
    expect(childCount({ a: 1, b: 2 })).toBe(2);
    expect(isContainer([])).toBe(true);
    expect(isContainer("[]")).toBe(false);
  });
});

describe("json tree values", () => {
  it("keeps scalars bare and stores containers as compact JSON", () => {
    expect(valueToText("abc")).toBe("abc");
    expect(valueToText(42)).toBe("42");
    expect(valueToText(true)).toBe("true");
    expect(valueToText(null)).toBe("null");
    expect(valueToText({ a: [1] })).toBe('{"a":[1]}');
    expect(valueToText([])).toBe("[]");
  });

  it("previews values on one line", () => {
    expect(valuePreview("sid")).toBe('"sid"');
    expect(valuePreview("a\nb")).toBe('"a b"');
    expect(valuePreview(null)).toBe("null");
    expect(valuePreview({ a: 1, b: 2 })).toBe("2 keys");
    expect(valuePreview([1, 2, 3])).toBe("3 items");
    expect(valuePreview("x".repeat(200))).toMatch(/…"$/);
  });
});

describe("variable name suggestions", () => {
  it("uses the leaf key", () => {
    expect(suggestVariableName(["latitude"])).toBe("latitude");
    expect(suggestVariableName(["data", "created_at"])).toBe("created_at");
    expect(suggestVariableName([])).toBe("value");
    expect(suggestVariableName(["0"])).toBe("value");
  });

  it("qualifies generic leaves with their parent", () => {
    expect(suggestVariableName(["data", "items", "0", "id"])).toBe("item_id");
    expect(suggestVariableName(["users", "1", "name"])).toBe("user_name");
    expect(suggestVariableName(["policies", "0", "type"])).toBe("policy_type");
    expect(suggestVariableName(["cities", "0", "id"])).toBe("city_id");
    expect(suggestVariableName(["id"])).toBe("id");
  });

  it("stays a usable identifier", () => {
    expect(suggestVariableName(["content-type"])).toBe("content_type");
    expect(suggestVariableName(["2fa"])).toBe("_2fa");
    expect(suggestVariableName([""])).toBe("value");
    expect(suggestVariableName(["__proto__"])).toBe("proto");
  });
});
