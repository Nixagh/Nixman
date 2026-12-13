import { describe, expect, it } from "vitest";

import type {
  RunRecord_Deserialize,
  RunRecord_Serialize,
  RunStepRecord_Serialize,
} from "@/lib/ipc/bindings";

import { timestampedFileName } from "@/lib/savePaths";

import {
  buildRunCsv,
  buildRunJson,
  RUN_EXPORT_HEADER,
  runExportFileName,
} from "./runExport";

const BOM = String.fromCodePoint(0xfeff);
const WHEN = new Date(2026, 10, 21, 9, 8, 7, 6);

function step(overrides: Partial<RunStepRecord_Serialize> = {}): RunStepRecord_Serialize {
  return {
    requestId: "req-1",
    name: "Get users",
    method: "GET",
    url: "http://127.0.0.1:8080/users",
    iteration: 1,
    status: 200,
    timeMs: 120,
    sizeBytes: 2048,
    passed: 2,
    failed: 0,
    attempts: 1,
    error: null,
    ...overrides,
  };
}

function record(overrides: Partial<RunRecord_Serialize> = {}): RunRecord_Serialize {
  return {
    id: "run-1",
    startedAt: "2026-12-13T09:00:00.000Z",
    endedAt: "2026-12-13T09:00:04.250Z",
    collectionId: "collection-1",
    folderId: null,
    label: "Runner QA",
    environmentId: "env-1",
    outcome: "done",
    options: { iterations: 2, delayMs: 50, retries: 1, stopOnFailure: false, concurrency: 2 },
    plan: { planned: 4, skipped: 1, deselected: 0 },
    stats: {
      total: 2,
      passed: 1,
      failed: 1,
      testsPassed: 2,
      testsFailed: 1,
      avgMs: 120,
      medianMs: 120,
      p95Ms: 120,
      slowestMs: 120,
      timedSteps: 1,
      totalBytes: 2048,
      durationMs: 4250,
    },
    steps: [step()],
    ...overrides,
  };
}

function csvRows(csv: string): string[] {
  return csv.slice(BOM.length).replace(/\r\n$/, "").split("\r\n");
}

describe("run csv export", () => {
  it("exposes the header in fixed order with no trailing newline", () => {
    expect(RUN_EXPORT_HEADER).toBe(
      "run,runLabel,iteration,requestName,method,url,status,responseTimeMs,responseSizeBytes,testsPassed,testsFailed,attempts,error",
    );
    expect(RUN_EXPORT_HEADER.includes("\n")).toBe(false);
    expect(csvRows(buildRunCsv([]))).toEqual([RUN_EXPORT_HEADER]);
  });

  it("emits one row per step, in call order, distinguished by run columns", () => {
    const csv = buildRunCsv([
      record({
        id: "run-a",
        label: "First",
        steps: [step({ name: "Alpha", iteration: 2 }), step({ name: "Beta", iteration: 1 })],
      }),
      record({ id: "run-b", label: "Second", steps: [step({ name: "Gamma" })] }),
    ]);
    const rows = csvRows(csv);
    expect(rows).toHaveLength(4);
    expect(rows.every((row) => row.length > 0)).toBe(true);
    expect(rows.slice(1)).toEqual([
      "run-a,First,2,Alpha,GET,http://127.0.0.1:8080/users,200,120,2048,2,0,1,",
      "run-a,First,1,Beta,GET,http://127.0.0.1:8080/users,200,120,2048,2,0,1,",
      "run-b,Second,1,Gamma,GET,http://127.0.0.1:8080/users,200,120,2048,2,0,1,",
    ]);
  });

  it("leaves status and error cells empty on a transport failure", () => {
    const csv = buildRunCsv([record({ steps: [step({ status: null, error: null })] })]);
    expect(csvRows(csv)[1]).toBe(
      "run-1,Runner QA,1,Get users,GET,http://127.0.0.1:8080/users,,120,2048,2,0,1,",
    );
  });

  it("quotes commas, doubled quotes and newlines per RFC 4180", () => {
    const csv = buildRunCsv([
      record({ steps: [step({ name: 'Get, "users"\nlist' })] }),
    ]);
    expect(csv).toContain(
      'run-1,Runner QA,1,"Get, ""users""\nlist",GET,http://127.0.0.1:8080/users,200,120,2048,2,0,1,',
    );
  });

  it("carries the BOM exactly once and separates records with CRLF", () => {
    const csv = buildRunCsv([record(), record({ id: "run-2" })]);
    expect(csv.startsWith(BOM)).toBe(true);
    expect([...csv].filter((character) => character === BOM)).toHaveLength(1);
    expect(csvRows(csv)).toHaveLength(3);
    const withoutCrlf = csv.slice(BOM.length).replaceAll("\r\n", "");
    expect(withoutCrlf.includes("\n")).toBe(false);
  });

  it("ends the document with a line break so a appended export stays on its own row", () => {
    expect(buildRunCsv([record({ steps: [] })])).toBe(`${BOM}${RUN_EXPORT_HEADER}\r\n`);
    expect(buildRunCsv([record()]).endsWith("\r\n")).toBe(true);
  });
});

describe("run json export", () => {
  it("wraps the full record and round-trips nested numbers", () => {
    const parsed = JSON.parse(buildRunJson([record()], "2026-12-13T10:00:00.000Z"));
    expect(parsed.format).toBe("nixman-run-export");
    expect(parsed.version).toBe(1);
    expect(parsed.exportedAt).toBe("2026-12-13T10:00:00.000Z");
    expect(parsed.runs).toHaveLength(1);
    expect(Object.keys(parsed.runs[0])).toEqual([
      "id",
      "startedAt",
      "endedAt",
      "collectionId",
      "folderId",
      "label",
      "environmentId",
      "outcome",
      "options",
      "plan",
      "stats",
      "steps",
    ]);
    expect(parsed.runs[0]).toMatchObject({
      id: "run-1",
      startedAt: "2026-12-13T09:00:00.000Z",
      outcome: "done",
      stats: { avgMs: 120, durationMs: 4250 },
      plan: { planned: 4, skipped: 1, deselected: 0 },
      options: { stopOnFailure: false, delayMs: 50 },
      steps: [{ name: "Get users", error: null }],
    });
  });

  it("pretty-prints with two-space indent", () => {
    const json = buildRunJson([record()], "now");
    expect(json.startsWith('{\n  "format": "nixman-run-export",')).toBe(true);
    expect(json.includes('\n      "stats": {')).toBe(true);
  });

  it("zeroes every absent field instead of dropping keys", () => {
    const parsed = JSON.parse(buildRunJson([{}], ""));
    expect(parsed.runs[0]).toMatchObject({
      id: "",
      folderId: null,
      environmentId: null,
      outcome: "",
      options: { iterations: 0, stopOnFailure: false },
      plan: { planned: 0 },
      stats: { avgMs: 0, durationMs: 0 },
      steps: [],
    });
    expect(Object.keys(parsed.runs[0].stats)).toHaveLength(12);
  });

  it("accepts a nearly empty _Deserialize record in both formats", () => {
    const loose: RunRecord_Deserialize = {
      id: "run-loose",
      label: "Nghiệm thu",
      steps: [{ name: "Ping", status: null }],
    };
    expect(csvRows(buildRunCsv([loose]))[1]).toBe(
      "run-loose,Nghiệm thu,0,Ping,,,,0,0,0,0,0,",
    );
    const parsed = JSON.parse(buildRunJson([loose], "2026-12-13T10:00:00.000Z"));
    expect(parsed.runs[0].startedAt).toBe("");
    expect(parsed.runs[0].steps[0]).toEqual({
      requestId: "",
      name: "Ping",
      method: "",
      url: "",
      iteration: 0,
      status: null,
      timeMs: 0,
      sizeBytes: 0,
      passed: 0,
      failed: 0,
      attempts: 0,
      error: null,
    });
  });
});

describe("run export file name", () => {
  it("replaces reserved characters in a Vietnamese label", () => {
    expect(runExportFileName("Đặt hàng/Thanh toán: nhanh", "csv")).toBe(
      "Đặt hàng_Thanh toán_ nhanh-run.csv",
    );
  });

  it("falls back to run when the label sanitizes to nothing", () => {
    expect(runExportFileName("", "json")).toBe("run-run.json");
    expect(runExportFileName(" ... ", "csv")).toBe("run-run.csv");
  });

  it("matches the extension to the requested format", () => {
    expect(runExportFileName("Smoke", "json")).toBe("Smoke-run.json");
    expect(runExportFileName("Smoke", "csv")).toBe("Smoke-run.csv");
  });

  it("is stamped exactly once by the save path rules", () => {
    expect(timestampedFileName(runExportFileName("Smoke", "csv"), WHEN)).toBe(
      "Smoke-run-20261121-090807006.csv",
    );
  });
});
