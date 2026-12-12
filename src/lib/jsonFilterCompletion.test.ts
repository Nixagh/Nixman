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

  it("completes root keys from a partial word without a separator", () => {
    expect(completeJsonFilter(source, "da").map((item) => item.text)).toEqual([
      "data",
    ]);
    expect(completeJsonFilter(source, "us").map((item) => item.text)).toEqual([
      "users",
    ]);
    expect(completeJsonFilter(source, "nope")).toEqual([]);
  });

  it("completes a partial key after a dot when the parent is an object", () => {
    expect(completeJsonFilter(source, "data.t").map((item) => item.text)).toEqual([
      "data.tags",
    ]);
  });

  it("drops suggestions that repeat the text already typed", () => {
    expect(completeJsonFilter(source, "data.items[0].id")).toEqual([]);
    expect(completeJsonFilter(source, "data").map((item) => item.text)).toEqual([
      "data.items",
      'data["odd key"]',
      "data.tags",
    ]);
  });

  it("completes the reported weather payload from the root", () => {
    const weather = JSON.stringify({
      latitude: 52.51,
      longitude: 13.41,
      generationtime_ms: 0.09,
      timezone: "GMT",
      elevation: 38,
      current_weather_units: { time: "iso8601", interval: "seconds" },
      current_weather: { time: "2026-12-12T03:30", temperature: 1 },
    });
    expect(completeJsonFilter(weather, "l").map((item) => item.label)).toEqual([
      "latitude",
      "longitude",
    ]);
    expect(
      completeJsonFilter(weather, "current_weather_units.t").map((i) => i.text),
    ).toEqual(["current_weather_units.time"]);
    expect(completeJsonFilter(weather, "current_weather.t").map((i) => i.text)).toEqual(
      ["current_weather.temperature", "current_weather.time"],
    );
  });
});
