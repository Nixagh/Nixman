import { describe, expect, it } from "vitest";

import {
  buildBaselineIndex,
  classifyStep,
  REGRESSION_DEFAULT_FLOOR_MS,
  REGRESSION_DEFAULT_PCT,
  stepKey,
  summarizeRegression,
  type RegressionStep,
  type RegressionThresholds,
} from "@/lib/regression";
import type { RunStatRow } from "@/lib/runStats";

const DEFAULTS: RegressionThresholds = {
  pct: REGRESSION_DEFAULT_PCT,
  floorMs: REGRESSION_DEFAULT_FLOOR_MS,
};

function step(overrides: Partial<RegressionStep> = {}): RegressionStep {
  return {
    requestId: "request",
    iteration: 1,
    timeMs: 100,
    isFailure: false,
    ...overrides,
  };
}

/** Compile-time proof that a stored RunStatRow feeds RegressionStep without casting. */
const sampleStatRow = {
  requestId: "request",
  name: "Get users",
  method: "get",
  url: "http://127.0.0.1/users",
  iteration: 1,
  status: 200,
  timeMs: 42,
  sizeBytes: 10,
  passed: 1,
  failed: 0,
  attempts: 1,
  error: null,
  isFailure: false,
} satisfies RunStatRow;

const rowAsRegression: RegressionStep = sampleStatRow;

describe("regression defaults", () => {
  it("exposes the agreed 20 percent and 150 ms gates", () => {
    expect(REGRESSION_DEFAULT_PCT).toBe(20);
    expect(REGRESSION_DEFAULT_FLOOR_MS).toBe(150);
  });

  it("keys a step by iteration then request id", () => {
    expect(stepKey({ requestId: "abc", iteration: 2 })).toBe("2:abc");
  });

  it("accepts a RunStatRow wherever a RegressionStep is expected", () => {
    expect(rowAsRegression.timeMs).toBe(42);
  });
});

describe("buildBaselineIndex", () => {
  it("indexes only usable timings", () => {
    const index = buildBaselineIndex([
      step({ requestId: "a", timeMs: 100 }),
      step({ requestId: "b", timeMs: 500, isFailure: true }),
      step({ requestId: "c", timeMs: 0 }),
    ]);
    expect([...index.entries()]).toEqual([["1:a", 100]]);
  });

  it("separates iterations of the same request", () => {
    const index = buildBaselineIndex([
      step({ requestId: "a", iteration: 1, timeMs: 100 }),
      step({ requestId: "a", iteration: 2, timeMs: 120 }),
    ]);
    expect(index.get("1:a")).toBe(100);
    expect(index.get("2:a")).toBe(120);
  });

  it("keeps the first of a duplicated key", () => {
    const index = buildBaselineIndex([
      step({ requestId: "a", timeMs: 100 }),
      step({ requestId: "a", timeMs: 999 }),
    ]);
    expect(index.get("1:a")).toBe(100);
    expect(index.size).toBe(1);
  });
});

describe("classifyStep", () => {
  it("flags a tripling of a fast step as regressed", () => {
    expect(classifyStep(100, step({ timeMs: 300 }), DEFAULTS)).toEqual({
      state: "regressed",
      deltaMs: 200,
      deltaPct: 200,
    });
  });

  it("stays same when both gates fail", () => {
    expect(classifyStep(100, step({ timeMs: 110 }), DEFAULTS)).toEqual({
      state: "same",
      deltaMs: 10,
      deltaPct: 10,
    });
  });

  it("stays same when only the absolute gate would matter on a slow step", () => {
    expect(classifyStep(1_000, step({ timeMs: 1_120 }), DEFAULTS)).toMatchObject({
      state: "same",
      deltaMs: 120,
    });
  });

  it("requires the floor too: 149 ms on a huge step is same", () => {
    expect(classifyStep(10_000, step({ timeMs: 10_149 }), DEFAULTS)).toMatchObject({
      state: "same",
      deltaMs: 149,
      deltaPct: 1.5,
    });
  });

  it("passes the floor but not the percent gate: 10000 to 10201 is same", () => {
    expect(classifyStep(10_000, step({ timeMs: 10_201 }), DEFAULTS)).toMatchObject({
      state: "same",
      deltaMs: 201,
      deltaPct: 2,
    });
  });

  it("passes the percent gate but not the floor: 100 to 125 is same", () => {
    expect(classifyStep(100, step({ timeMs: 125 }), DEFAULTS)).toMatchObject({
      state: "same",
      deltaMs: 25,
      deltaPct: 25,
    });
  });

  it("needs both gates to call it regressed: 10000 to 12151 is regressed", () => {
    expect(classifyStep(10_000, step({ timeMs: 12_151 }), DEFAULTS)).toMatchObject({
      state: "regressed",
      deltaMs: 2_151,
      deltaPct: 21.5,
    });
  });

  it("mirrors both gates for an improvement", () => {
    expect(classifyStep(1_000, step({ timeMs: 700 }), DEFAULTS)).toEqual({
      state: "improved",
      deltaMs: -300,
      deltaPct: -30,
    });
    expect(classifyStep(1_000, step({ timeMs: 850 }), DEFAULTS)).toMatchObject({
      state: "same",
      deltaMs: -150,
    });
  });

  it("treats exact boundaries as same because both gates are strict", () => {
    expect(classifyStep(750, step({ timeMs: 900 }), DEFAULTS)).toEqual({
      state: "same",
      deltaMs: 150,
      deltaPct: 20,
    });
  });

  it("never judges a failed current step", () => {
    expect(classifyStep(10, step({ timeMs: 5_000, isFailure: true }), DEFAULTS)).toEqual({
      state: "unknown",
      deltaMs: 0,
      deltaPct: null,
    });
  });

  it("reports unknown without a usable baseline", () => {
    expect(classifyStep(undefined, step({ timeMs: 500 }), DEFAULTS)).toEqual({
      state: "unknown",
      deltaMs: 0,
      deltaPct: null,
    });
    expect(classifyStep(0, step({ timeMs: 500 }), DEFAULTS)).toMatchObject({ state: "unknown" });
    expect(classifyStep(-5, step({ timeMs: 500 }), DEFAULTS)).toMatchObject({ state: "unknown" });
  });

  it("rounds deltaPct to one decimal", () => {
    expect(classifyStep(300, step({ timeMs: 334 }), DEFAULTS)).toMatchObject({ deltaPct: 11.3 });
    expect(classifyStep(300, step({ timeMs: 333 }), DEFAULTS)).toMatchObject({ deltaPct: 11 });
    expect(classifyStep(60, step({ timeMs: 67 }), DEFAULTS)).toMatchObject({ deltaPct: 11.7 });
  });

  it("treats negative and NaN thresholds as zero", () => {
    const broken: RegressionThresholds = { pct: Number.NaN, floorMs: -40 };
    expect(classifyStep(100, step({ timeMs: 101 }), broken)).toMatchObject({ state: "regressed", deltaMs: 1 });
    expect(classifyStep(100, step({ timeMs: 99 }), broken)).toMatchObject({ state: "improved", deltaMs: -1 });
    expect(classifyStep(100, step({ timeMs: 100 }), broken)).toMatchObject({ state: "same", deltaMs: 0 });
  });
});

describe("summarizeRegression", () => {
  const baseline = buildBaselineIndex([
    step({ requestId: "a", timeMs: 100 }),
    step({ requestId: "b", timeMs: 1_000 }),
    step({ requestId: "c", timeMs: 500 }),
    step({ requestId: "d", timeMs: 200 }),
  ]);

  it("counts regressed, improved and comparable over mixed rows", () => {
    const rows = [
      step({ requestId: "a", timeMs: 400 }),
      step({ requestId: "b", timeMs: 700 }),
      step({ requestId: "c", timeMs: 520 }),
      step({ requestId: "d", timeMs: 5_000, isFailure: true }),
      step({ requestId: "e", timeMs: 90 }),
      step({ requestId: "f", timeMs: 80 }),
    ];
    expect(summarizeRegression(rows, baseline, DEFAULTS)).toEqual({
      regressed: 1,
      improved: 1,
      comparable: 3,
    });
  });

  it("judges duplicate rows independently", () => {
    const rows = [
      step({ requestId: "a", timeMs: 400 }),
      step({ requestId: "a", timeMs: 400 }),
      step({ requestId: "a", timeMs: 105 }),
    ];
    expect(summarizeRegression(rows, baseline, DEFAULTS)).toEqual({
      regressed: 2,
      improved: 0,
      comparable: 3,
    });
  });

  it("returns zeroes for an empty run", () => {
    expect(summarizeRegression([], baseline, DEFAULTS)).toEqual({
      regressed: 0,
      improved: 0,
      comparable: 0,
    });
  });
});
