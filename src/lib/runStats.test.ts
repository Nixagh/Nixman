import { describe, expect, it } from "vitest";

import {
  buildRunRecord,
  statsFor,
  timingStats,
  type RunStatRow,
} from "./runStats";

function step(overrides: Partial<RunStatRow> = {}): RunStatRow {
  return {
    requestId: "request",
    name: "Get users",
    method: "get",
    url: "http://127.0.0.1/{{baseUrl}}/users",
    iteration: 1,
    status: 200,
    timeMs: 20,
    sizeBytes: 100,
    passed: 1,
    failed: 0,
    attempts: 1,
    error: null,
    isFailure: false,
    ...overrides,
  };
}

describe("run timing", () => {
  it("ignores failed steps so one timeout cannot bend the average", () => {
    const rows = [
      step({ timeMs: 10 }),
      step({ timeMs: 20 }),
      step({ timeMs: 30 }),
      step({ timeMs: 40 }),
      step({
        timeMs: 5_000,
        sizeBytes: 0,
        status: null,
        passed: 0,
        failed: 1,
        isFailure: true,
      }),
    ];
    const timing = timingStats(rows, 6_000);
    expect(timing).toMatchObject({
      avgMs: 25,
      medianMs: 20,
      p95Ms: 40,
      slowestMs: 40,
      timedSteps: 4,
      durationMs: 6_000,
    });
    expect(timing.totalBytes).toBe(400);
  });

  it("takes the p95 as a step that actually happened", () => {
    const rows = [10, 20, 30, 40, 50].map((timeMs) => step({ timeMs }));
    expect(timingStats(rows, 100)).toMatchObject({
      avgMs: 30,
      medianMs: 30,
      p95Ms: 50,
      slowestMs: 50,
      timedSteps: 5,
    });
  });

  it("reports zeros instead of NaN when nothing passed", () => {
    const rows = [step({ isFailure: true, failed: 1, passed: 0, timeMs: 700 })];
    expect(timingStats(rows, 900)).toEqual({
      avgMs: 0,
      medianMs: 0,
      p95Ms: 0,
      slowestMs: 0,
      timedSteps: 0,
      totalBytes: 100,
      durationMs: 900,
    });
  });

  it("merges step counts with the timing figures", () => {
    const rows = [step({ timeMs: 10 }), step({ timeMs: 30 })];
    expect(statsFor(rows, 200)).toEqual({
      total: 2,
      passed: 2,
      failed: 0,
      testsPassed: 2,
      testsFailed: 0,
      avgMs: 20,
      medianMs: 10,
      p95Ms: 30,
      slowestMs: 30,
      timedSteps: 2,
      totalBytes: 200,
      durationMs: 200,
    });
  });
});

describe("run records", () => {
  const base = {
    id: "run-1",
    startedAtMs: Date.parse("2026-12-13T09:00:00.000Z"),
    endedAtMs: Date.parse("2026-12-13T09:00:04.250Z"),
    collectionId: "collection",
    folderId: null,
    label: "Runner QA",
    environmentId: "env",
    outcome: "done" as const,
    options: { iterations: 2, delayMs: 50, retries: 1, stopOnFailure: false, concurrency: 2 },
    plan: { planned: 4, skipped: 1, deselected: 0 },
  };

  it("stores metadata with wall-clock duration and normalized steps", () => {
    const record = buildRunRecord({
      ...base,
      rows: [
        step({ timeMs: 120 }),
        step({
          timeMs: 80,
          method: "post",
          status: null,
          passed: 0,
          failed: 2,
          attempts: 2,
          error: "NETWORK: connection refused",
          isFailure: true,
        }),
      ],
    });

    expect(record.startedAt).toBe("2026-12-13T09:00:00.000Z");
    expect(record.endedAt).toBe("2026-12-13T09:00:04.250Z");
    expect(record.stats.durationMs).toBe(4_250);
    expect(record.stats).toMatchObject({
      total: 2,
      passed: 1,
      failed: 1,
      avgMs: 120,
      timedSteps: 1,
      totalBytes: 200,
    });
    expect(record.steps.map((entry) => entry.method)).toEqual(["GET", "POST"]);
    expect(record.steps[0]?.url).toContain("{{baseUrl}}");
    expect(record.steps[1]?.error).toBe("NETWORK: connection refused");
    expect(record.options).toEqual(base.options);
    expect(record.plan).toEqual(base.plan);
  });

  it("keeps the folder scope and clamps absurd numbers into the stored range", () => {
    const record = buildRunRecord({
      ...base,
      folderId: "folder",
      outcome: "stopped",
      rows: [step({ timeMs: -5, sizeBytes: 9e15, iteration: 0, attempts: 1.7 })],
    });

    expect(record.folderId).toBe("folder");
    expect(record.outcome).toBe("stopped");
    expect(record.steps[0]).toMatchObject({
      timeMs: 0,
      sizeBytes: 4_294_967_295,
      iteration: 1,
      attempts: 2,
    });
    expect(record.stats.durationMs).toBe(4_250);
  });

  it("never lets an end before the start produce a negative duration", () => {
    const record = buildRunRecord({
      ...base,
      endedAtMs: base.startedAtMs - 1_000,
      rows: [step()],
    });
    expect(record.stats.durationMs).toBe(0);
  });
});
