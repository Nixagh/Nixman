import { describe, expect, it } from "vitest";

import { newFolderItem, newRequestItem } from "@/lib/collection";
import type {
  Collection_Serialize as Collection,
  IpcError,
  ResponseEnvelope_Serialize,
} from "@/lib/ipc/bindings";

import {
  appendRunRow,
  clampConcurrency,
  DEFAULT_RUN_OPTIONS,
  liveRunRecord,
  MAX_RETAINED_RESPONSES,
  MAX_RUN_CONCURRENCY,
  planForRun,
  planTree,
  requestIdsUnder,
  rowFailed,
  runSummary,
  statRows,
  toggleSelection,
  type RunRow,
} from "./runner";

function collection(): Collection {
  return {
    schemaVersion: 1,
    kind: "collection",
    id: "collection",
    name: "Collection",
    description: "",
    variables: [],
    auth: { type: "inherit" },
    scripts: { preRequest: "", tests: "" },
    items: [],
  };
}

function envelope(): ResponseEnvelope_Serialize {
  return { status: 200 } as ResponseEnvelope_Serialize;
}

function row(overrides: Partial<RunRow> = {}): RunRow {
  return {
    id: "1:request",
    iteration: 1,
    requestId: "request",
    name: "Request",
    method: "GET",
    url: "http://127.0.0.1/get",
    requestUrl: "http://127.0.0.1/get",
    startedAt: 1_000,
    endedAt: 1_012,
    status: 200,
    timeMs: 12,
    sizeBytes: 128,
    passed: 1,
    failed: 0,
    attempts: 1,
    error: null,
    scriptTests: [],
    scriptErrors: [],
    envelope: envelope(),
    ...overrides,
  };
}

function request(
  name: string,
  protocol?: "http" | "websocket" | "grpc",
): Collection["items"][number] {
  const item = newRequestItem(name, "GET", "");
  return protocol ? { ...item, protocol } : item;
}

describe("run planning", () => {
  it("keeps HTTP requests in tree order and reports what was skipped", () => {
    const base = collection();
    const folder = newFolderItem("Folder");
    folder.items.push(
      request("Socket", "websocket"),
      request("Second"),
    );
    base.items.push(request("First"), folder, request("Third", "grpc"));

    const { plan, skipped } = planForRun(base, null);
    expect(plan.map((entry) => entry.request.name)).toEqual([
      "First",
      "Second",
    ]);
    expect(skipped).toBe(2);
  });

  it("limits a folder run to that folder while keeping its ancestors", () => {
    const base = collection();
    const inner = newFolderItem("Inner");
    inner.items.push(request("Inside"));
    const outer = newFolderItem("Outer");
    outer.items.push(request("Outside"), inner);
    base.items.push(request("Root"), outer);

    const { plan } = planForRun(base, inner.id);
    expect(plan.map((entry) => entry.request.name)).toEqual(["Inside"]);
    expect(plan[0]?.folders.map((folder) => folder.id)).toEqual([
      outer.id,
      inner.id,
    ]);
  });
});

describe("plan selection", () => {
  it("lists folders and requests with their tree depth", () => {
    const base = collection();
    const inner = newFolderItem("Inner");
    inner.items.push(request("Inside"));
    const outer = newFolderItem("Outer");
    outer.items.push(request("Outside"), inner);
    base.items.push(request("Root"), outer);

    expect(
      planTree(base, null).map((node) => `${node.kind}:${node.label}@${node.depth}`),
    ).toEqual([
      "request:Root@0",
      "folder:Outer@0",
      "request:Outside@1",
      "folder:Inner@1",
      "request:Inside@2",
    ]);
  });

  it("marks other protocols so the picker shows them without running them", () => {
    const base = collection();
    base.items.push(request("Socket", "websocket"), request("Plain"));
    expect(planTree(base, null).map((node) => node.runnable)).toEqual([false, true]);
  });

  it("hides the ancestors of a folder scope while keeping their inheritance", () => {
    const base = collection();
    const inner = newFolderItem("Inner");
    inner.items.push(request("Inside"));
    const outer = newFolderItem("Outer");
    outer.items.push(request("Outside"), inner);
    base.items.push(outer);

    expect(
      planTree(base, inner.id).map((node) => `${node.kind}:${node.label}@${node.depth}`),
    ).toEqual(["request:Inside@0"]);
    expect(planForRun(base, inner.id).plan[0]?.folders.map((folder) => folder.id)).toEqual(
      [outer.id, inner.id],
    );
  });

  it("counts deselected requests apart from skipped protocols", () => {
    const base = collection();
    const first = request("First");
    base.items.push(first, request("Second"), request("Socket", "websocket"));

    const { plan, skipped, deselected } = planForRun(base, null, [first.id]);
    expect(plan.map((entry) => entry.request.id)).toEqual([first.id]);
    expect({ skipped, deselected }).toEqual({ skipped: 1, deselected: 1 });
  });

  it("covers nested requests for a folder checkbox", () => {
    const base = collection();
    const inside = request("Inside");
    const inner = newFolderItem("Inner");
    inner.items.push(inside);
    const outside = request("Outside");
    const outer = newFolderItem("Outer");
    outer.items.push(outside, inner);
    const sibling = request("Sibling");
    base.items.push(outer, sibling);

    const nodes = planTree(base, null);
    expect(requestIdsUnder(nodes, outer.id)).toEqual([outside.id, inside.id]);
    expect(requestIdsUnder(nodes, inner.id)).toEqual([inside.id]);
  });

  it("keeps tree order and drops stale ids when toggling", () => {
    const ids = ["a", "b", "c"];
    expect(toggleSelection(null, ids, ["b"], false)).toEqual(["a", "c"]);
    expect(toggleSelection(["a", "c"], ids, ["b"], true)).toEqual(ids);
    expect(toggleSelection(["a", "gone"], ids, ["c"], true)).toEqual(["a", "c"]);
  });
});

describe("run rows", () => {
  it("hands the stats layer the stored URL and a flattened error", () => {
    const rows = statRows([
      row({
        requestUrl: "http://127.0.0.1/{{baseUrl}}/users",
        envelope: {
          ...envelope(),
          finalUrl: "http://127.0.0.1/users?token=super-secret",
        } as ResponseEnvelope_Serialize,
        error: { code: "NETWORK", message: "connection refused", retryable: true },
      }),
    ]);
    expect(rows[0]).toMatchObject({
      url: "http://127.0.0.1/{{baseUrl}}/users",
      error: "NETWORK: connection refused",
      isFailure: true,
    });
  });

  it("counts a transport error or a failed assertion as a failed step", () => {
    const error: IpcError = {
      code: "NETWORK",
      message: "connection refused",
      retryable: true,
    };
    expect(rowFailed(row())).toBe(false);
    expect(rowFailed(row({ failed: 1 }))).toBe(true);
    expect(rowFailed(row({ error }))).toBe(true);
  });

  it("summarizes steps and assertions separately", () => {
    const rows = [
      row({ id: "a", passed: 2, failed: 0 }),
      row({ id: "b", passed: 1, failed: 1 }),
      row({
        id: "c",
        status: null,
        passed: 0,
        failed: 0,
        error: { code: "NETWORK", message: "boom", retryable: true },
      }),
    ];
    expect(runSummary(rows)).toEqual({
      total: 3,
      passed: 1,
      failed: 2,
      testsPassed: 3,
      testsFailed: 1,
    });
  });

  it("releases the oldest response once the retention window slides past it", () => {
    let rows: RunRow[] = [];
    let retainedFrom = 0;
    for (let index = 0; index < MAX_RETAINED_RESPONSES + 3; index += 1) {
      const appended = appendRunRow(rows, retainedFrom, row({ id: `${index}` }));
      rows = appended.rows;
      retainedFrom = appended.retainedFrom;
    }

    expect(rows).toHaveLength(MAX_RETAINED_RESPONSES + 3);
    expect(retainedFrom).toBe(3);
    expect(rows[0]?.envelope).toBeNull();
    expect(rows[2]?.envelope).toBeNull();
    expect(rows[3]?.envelope).not.toBeNull();
    expect(rows.at(-1)?.envelope).not.toBeNull();
  });

  it("keeps step summaries while trimming only their responses", () => {
    let rows: RunRow[] = [];
    let retainedFrom = 0;
    for (let index = 0; index < MAX_RETAINED_RESPONSES + 1; index += 1) {
      const appended = appendRunRow(
        rows,
        retainedFrom,
        row({ id: `${index}`, passed: 1 }),
      );
      rows = appended.rows;
      retainedFrom = appended.retainedFrom;
    }

    expect(rows.map((entry) => entry.id)).toEqual(
      rows.map((_, index) => `${index}`),
    );
    expect(runSummary(rows).passed).toBe(rows.length);
  });
});

describe("parallel lanes and the on-screen record", () => {
  it("keeps lanes inside the transport permit count", () => {
    expect(clampConcurrency(1)).toBe(1);
    expect(clampConcurrency(0)).toBe(1);
    expect(clampConcurrency(-4)).toBe(1);
    expect(clampConcurrency(Number.NaN)).toBe(1);
    expect(clampConcurrency(2.9)).toBe(2);
    expect(clampConcurrency(99)).toBe(MAX_RUN_CONCURRENCY);
  });

  it("records the lanes the run actually used", () => {
    const record = liveRunRecord({
      target: { collectionId: "collection", folderId: null, label: "Collection" },
      rows: [row(), row({ id: "2:request", iteration: 2, requestId: "request" })],
      options: { ...DEFAULT_RUN_OPTIONS, concurrency: 3, iterations: 2 },
      planInfo: { planned: 2, skipped: 0, deselected: 1 },
      runStartedAt: 1_000,
      runEndedAt: 5_250,
      recordId: "record",
      phase: "stopped",
    });
    expect(record?.options).toEqual({
      iterations: 2,
      delayMs: 0,
      retries: 0,
      stopOnFailure: false,
      concurrency: 3,
    });
    expect(record?.outcome).toBe("stopped");
    expect(record?.steps.map((step) => step.iteration)).toEqual([1, 2]);
    expect(record?.stats.durationMs).toBe(4_250);
  });

  it("refuses to invent a record for a run with no steps", () => {
    expect(
      liveRunRecord({
        target: { collectionId: "collection", folderId: null, label: "Collection" },
        rows: [],
        options: DEFAULT_RUN_OPTIONS,
        planInfo: { planned: 0, skipped: 0, deselected: 0 },
        runStartedAt: 1_000,
        runEndedAt: 2_000,
        recordId: "record",
        phase: "running",
      }),
    ).toBeNull();
  });
});
