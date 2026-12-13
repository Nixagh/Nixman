import { create } from "zustand";

import {
  draftFromRequest,
  findCollection,
  findRequest,
  requestsInOrder,
  type OrderedRequest,
} from "@/lib/collection";
import type {
  Collection_Serialize as Collection,
  IpcError,
  ResponseEnvelope_Serialize,
  RunRecord_Serialize,
  ScriptError,
  ScriptTestResult_Serialize,
} from "@/lib/ipc/bindings";
import { cancelHttpRequest } from "@/lib/ipc/http";
import { normalizeIpcError } from "@/lib/ipc/errors";
import * as runsApi from "@/lib/ipc/runs";
import { newId } from "@/lib/id";
import { REGRESSION_DEFAULT_FLOOR_MS, REGRESSION_DEFAULT_PCT, type RegressionThresholds } from "@/lib/regression";
import { runRequest } from "@/lib/runRequest";
import { buildRunRecord, type RunStatRow } from "@/lib/runStats";
import { testSummary } from "@/lib/scripting";
import { streamKindForMime } from "@/lib/stream";

import { useLibraryStore } from "./library";
import { idleResponse, useRequestStore } from "./request";
import { useToastStore } from "./toast";

export type RunTarget = {
  collectionId: string;
  folderId: string | null;
  label: string;
};

export type RunOptions = {
  iterations: number;
  delayMs: number;
  retries: number;
  stopOnFailure: boolean;
  /** Iterations in flight at once. 1 keeps the strict plan order the scripts rely on. */
  concurrency: number;
};

export type RunPhase = "idle" | "running" | "paused" | "done" | "stopped";

/** Which half of the runner screen is showing. */
export type RunView = "report" | "runs";

export type RunRow = {
  id: string;
  iteration: number;
  requestId: string;
  name: string;
  method: string;
  url: string;
  /** URL as the collection holds it, so a saved run never carries a resolved secret. */
  requestUrl: string;
  startedAt: number;
  endedAt: number;
  status: number | null;
  timeMs: number;
  sizeBytes: number;
  passed: number;
  failed: number;
  attempts: number;
  error: IpcError | null;
  scriptTests: ScriptTestResult_Serialize[];
  scriptErrors: ScriptError[];
  envelope: ResponseEnvelope_Serialize | null;
};

/** `null` means every runnable request in scope, including ones added later. */
export type RunSelection = string[] | null;

export type PlanNode = {
  kind: "folder" | "request";
  id: string;
  label: string;
  depth: number;
  method: string;
  /** False for requests on another protocol, which the runner cannot execute. */
  runnable: boolean;
  /** Folder ids from the run scope down to this node. */
  path: string[];
};

export const DEFAULT_RUN_OPTIONS: RunOptions = {
  iterations: 1,
  delayMs: 0,
  retries: 0,
  stopOnFailure: false,
  concurrency: 1,
};

/** The shell holds six HTTP permits for the whole app, so a seventh lane would only queue. */
export const MAX_RUN_CONCURRENCY = 6;

export function clampConcurrency(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }
  return Math.min(MAX_RUN_CONCURRENCY, Math.max(1, Math.floor(value)));
}

/** A run row can be reopened, but only the newest responses stay held in memory. */
export const MAX_RETAINED_RESPONSES = 200;

export function targetKey(target: RunTarget): string {
  return `${target.collectionId}:${target.folderId ?? "root"}`;
}

export function rowFailed(row: RunRow): boolean {
  return row.error !== null || row.failed > 0;
}

export function runSummary(rows: RunRow[]): {
  total: number;
  passed: number;
  failed: number;
  testsPassed: number;
  testsFailed: number;
} {
  const failed = rows.filter(rowFailed).length;
  return {
    total: rows.length,
    passed: rows.length - failed,
    failed,
    testsPassed: rows.reduce((sum, row) => sum + row.passed, 0),
    testsFailed: rows.reduce((sum, row) => sum + row.failed, 0),
  };
}

/** Rows shaped for the timing helpers, so `rowFailed` stays the single failure rule. */
export function statRows(rows: RunRow[]): RunStatRow[] {
  return rows.map((row) => ({
    requestId: row.requestId,
    name: row.name,
    method: row.method,
    url: row.requestUrl,
    iteration: row.iteration,
    status: row.status,
    timeMs: row.timeMs,
    sizeBytes: row.sizeBytes,
    passed: row.passed,
    failed: row.failed,
    attempts: row.attempts,
    error: row.error ? `${row.error.code}: ${row.error.message}` : null,
    isFailure: rowFailed(row),
  }));
}

function runnable(entry: OrderedRequest): boolean {
  return (entry.request.protocol ?? "http") === "http";
}

/** Requests a run executes, in tree order, plus what was skipped or taken out. */
export function planForRun(
  collection: Collection,
  folderId: string | null,
  selected: RunSelection = null,
): { plan: OrderedRequest[]; skipped: number; deselected: number } {
  const ordered = requestsInOrder(collection, folderId);
  const runnableEntries = ordered.filter(runnable);
  const plan =
    selected === null
      ? runnableEntries
      : runnableEntries.filter((entry) => selected.includes(entry.request.id));
  return {
    plan,
    skipped: ordered.length - runnableEntries.length,
    deselected: runnableEntries.length - plan.length,
  };
}

/**
 * The plan picker: folder rows for context and request rows as leaves, in tree order.
 * Folders above the run scope are inheritance context, so they are not listed.
 */
export function planTree(
  collection: Collection,
  folderId: string | null,
): PlanNode[] {
  const nodes: PlanNode[] = [];
  const listed = new Set<string>();
  let previousIds: string[] = [];
  for (const entry of requestsInOrder(collection, folderId)) {
    const scopeAt = folderId
      ? entry.folders.findIndex((folder) => folder.id === folderId)
      : -1;
    const chain = entry.folders.slice(scopeAt + 1);
    const path = chain.map((folder) => folder.id);
    let shared = 0;
    while (
      shared < path.length &&
      shared < previousIds.length &&
      path[shared] === previousIds[shared]
    ) {
      shared += 1;
    }
    for (let depth = shared; depth < path.length; depth += 1) {
      const folder = chain[depth];
      if (!folder || listed.has(folder.id)) {
        continue;
      }
      nodes.push({
        kind: "folder",
        id: folder.id,
        label: folder.name,
        depth,
        method: "",
        runnable: true,
        path: path.slice(0, depth),
      });
      listed.add(folder.id);
    }
    previousIds = path;
    nodes.push({
      kind: "request",
      id: entry.request.id,
      label: entry.request.name,
      depth: path.length,
      method: entry.request.method,
      runnable: runnable(entry),
      path,
    });
  }
  return nodes;
}

/** Request ids a folder row covers, so its checkbox can be tri-state. */
export function requestIdsUnder(nodes: PlanNode[], folderId: string): string[] {
  const folder = nodes.find(
    (node) => node.kind === "folder" && node.id === folderId,
  );
  if (!folder) {
    return [];
  }
  return nodes
    .filter(
      (node) =>
        node.kind === "request" &&
        node.runnable &&
        node.path[folder.depth] === folderId,
    )
    .map((node) => node.id);
}

export function toggleSelection(
  current: RunSelection,
  allIds: string[],
  ids: string[],
  include: boolean,
): string[] {
  const kept = new Set(
    current === null ? allIds : current.filter((id) => allIds.includes(id)),
  );
  for (const id of ids) {
    if (include) {
      kept.add(id);
    } else {
      kept.delete(id);
    }
  }
  return allIds.filter((id) => kept.has(id));
}

/** Appends a step and releases the oldest response once the retention window slides past it. */
export function appendRunRow(
  rows: RunRow[],
  retainedFrom: number,
  row: RunRow,
): { rows: RunRow[]; retainedFrom: number } {
  const next = [...rows, row];
  let first = retainedFrom;
  while (next.length - first > MAX_RETAINED_RESPONSES) {
    const oldest = next[first];
    if (oldest && oldest.envelope) {
      next[first] = { ...oldest, envelope: null };
    }
    first += 1;
  }
  return { rows: next, retainedFrom: first };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/** The slice of the store setters the loop helpers need. */
type RunnerSetter = (
  partial: Partial<RunnerState> | ((state: RunnerState) => Partial<RunnerState>),
) => void;

type RunnerState = {
  /** The runner occupies the main region; a run keeps going when it is hidden. */
  open: boolean;
  target: RunTarget | null;
  options: RunOptions;
  selected: RunSelection;
  /** Per-target selections kept in ui-state so a plan survives a restart. */
  selections: Record<string, string[]>;
  phase: RunPhase;
  rows: RunRow[];
  /** Total steps planned, so the progress bar knows the denominator. */
  planSize: number;
  /** Index of the first row whose response is still held. */
  retainedFrom: number;
  failuresOnly: boolean;
  /** Every send currently in flight, so Stop can cancel all of them. */
  activeSendIds: string[];
  /** Wall clock bounds of the run on screen, used for the saved record. */
  runStartedAt: number | null;
  runEndedAt: number | null;
  /** Record id of the run on screen, so the saved row can be found and deleted. */
  recordId: string | null;
  /** The plan as it was when the run started, kept for comparison across runs. */
  planInfo: { planned: number; skipped: number; deselected: number };
  /** Saved runs for this collection, newest first. */
  runs: RunRecord_Serialize[];
  runsLoaded: boolean;
  activeView: RunView;
  /** Saved runs ticked for the diff table, at most two. */
  compared: string[];
  /** Saved run the report is judged against for regression flags; null turns the gate off. */
  baselineId: string | null;
  regression: RegressionThresholds;
  openFor: (target: RunTarget) => void;
  show: () => void;
  /** Hide the runner without touching the run. */
  leave: () => void;
  /** Hide the runner and forget its report. */
  dismiss: () => void;
  hydrateSelections: (selections: Record<string, string[]>) => void;
  setOptions: (patch: Partial<RunOptions>) => void;
  setFailuresOnly: (value: boolean) => void;
  selectAll: () => void;
  selectNone: () => void;
  toggleRequests: (ids: string[], include: boolean) => void;
  start: () => Promise<void>;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  reopen: (rowId: string) => void;
  loadRuns: () => Promise<void>;
  setActiveView: (view: RunView) => void;
  toggleCompare: (id: string) => void;
  setBaseline: (id: string | null) => void;
  setRegression: (patch: Partial<RegressionThresholds>) => void;
  deleteRun: (id: string) => Promise<void>;
  clearSavedRuns: () => Promise<void>;
};

/** Invalidates the loop of a previous run; a stale loop stops touching the store. */
let runToken = 0;

/** Flags the scheduler drains on: set from outside the async loop by Stop and stop-on-failure. */
type RunLoop = { stopping: boolean; halted: boolean };

let activeLoop: RunLoop | null = null;

export const useRunnerStore = create<RunnerState>((set, get) => ({
  open: false,
  target: null,
  options: DEFAULT_RUN_OPTIONS,
  selected: null,
  selections: {},
  phase: "idle",
  rows: [],
  planSize: 0,
  retainedFrom: 0,
  failuresOnly: false,
  activeSendIds: [],
  runStartedAt: null,
  runEndedAt: null,
  recordId: null,
  planInfo: { planned: 0, skipped: 0, deselected: 0 },
  runs: [],
  runsLoaded: false,
  activeView: "report",
  compared: [],
  baselineId: null,
  regression: { pct: REGRESSION_DEFAULT_PCT, floorMs: REGRESSION_DEFAULT_FLOOR_MS },

  openFor: (target) => {
    const state = get();
    const key = targetKey(target);
    if (state.target && targetKey(state.target) === key) {
      set({ open: true });
      return;
    }
    if (state.phase === "running" || state.phase === "paused") {
      state.stop();
    }
    runToken += 1;
    activeLoop = null;
    const collection = findCollection(
      useLibraryStore.getState().collections,
      target.collectionId,
    );
    const known = collection
      ? new Set(requestsInOrder(collection, target.folderId).map((entry) => entry.request.id))
      : new Set<string>();
    const stored = state.selections[key];
    set({
      open: true,
      target,
      selected: stored ? stored.filter((id) => known.has(id)) : null,
      phase: "idle",
      rows: [],
      planSize: 0,
      retainedFrom: 0,
      failuresOnly: false,
      activeSendIds: [],
      runStartedAt: null,
      runEndedAt: null,
      recordId: null,
      planInfo: { planned: 0, skipped: 0, deselected: 0 },
      runs: [],
      runsLoaded: false,
      activeView: "report",
      compared: [],
      baselineId: null,
    });
  },

  show: () => set({ open: true }),

  leave: () => set({ open: false }),

  dismiss: () => {
    runToken += 1;
    activeLoop = null;
    set({
      open: false,
      target: null,
      phase: "idle",
      rows: [],
      planSize: 0,
      retainedFrom: 0,
      selected: null,
      activeSendIds: [],
      runStartedAt: null,
      runEndedAt: null,
      recordId: null,
      planInfo: { planned: 0, skipped: 0, deselected: 0 },
      activeView: "report",
      compared: [],
      baselineId: null,
    });
  },

  hydrateSelections: (selections) => set({ selections }),

  setOptions: (patch) => set((state) => ({ options: { ...state.options, ...patch } })),

  setFailuresOnly: (value) => set({ failuresOnly: value }),

  selectAll: () => commitSelection(set, get, null),

  selectNone: () => commitSelection(set, get, []),

  toggleRequests: (ids, include) => {
    const state = get();
    const all = scopeRequestIds(state.target);
    if (all.length === 0 || ids.length === 0) {
      return;
    }
    const next = toggleSelection(state.selected, all, ids, include);
    commitSelection(set, get, next.length === all.length ? null : next);
  },

  start: async () => {
    const target = get().target;
    if (!target) {
      return;
    }
    const toast = useToastStore.getState().push;
    const collection = findCollection(
      useLibraryStore.getState().collections,
      target.collectionId,
    );
    if (!collection) {
      toast("Collection is no longer available", "error");
      return;
    }

    const { plan, skipped, deselected } = planForRun(
      collection,
      target.folderId,
      get().selected,
    );
    if (plan.length === 0) {
      toast(
        deselected > 0
          ? "Select at least one request to run"
          : skipped > 0
            ? "No HTTP requests to run here"
            : "This collection has no requests yet",
        "error",
      );
      set({ phase: "idle", rows: [], planSize: 0 });
      return;
    }
    if (skipped > 0) {
      toast(`${skipped} non-HTTP request${skipped === 1 ? "" : "s"} skipped`, "info");
    }

    const { options } = get();
    const iterations = Math.max(1, Math.floor(options.iterations));
    const retries = Math.max(0, Math.floor(options.retries));
    const delayMs = Math.max(0, Math.floor(options.delayMs));
    const concurrency = clampConcurrency(options.concurrency);
    const totalSteps = plan.length * iterations;
    const token = (runToken += 1);
    const alive = () => runToken === token;
    /** `stopping` drains steps already in flight instead of dropping their rows. */
    const loop: RunLoop = { stopping: false, halted: false };
    activeLoop = loop;
    /** A pause stops starting new steps but never cancels the request in flight. */
    const waitWhilePaused = async () => {
      while (alive() && !loop.stopping && get().phase === "paused") {
        await sleep(120);
      }
      return alive() && !loop.stopping;
    };

    set({
      phase: "running",
      rows: [],
      retainedFrom: 0,
      planSize: totalSteps,
      // The record has to describe the run that happens, not the numbers typed in the box.
      options: { iterations, delayMs, retries, stopOnFailure: options.stopOnFailure, concurrency },
      runStartedAt: Date.now(),
      runEndedAt: null,
      recordId: newId(),
      planInfo: { planned: totalSteps, skipped, deselected },
      activeView: "report",
      activeSendIds: [],
    });

    // One lane walks the whole plan in order, so a script that sets a variable still feeds
    // the next request of its own lane. Lanes only overlap with each other.
    const queue: number[] = [];
    for (let iteration = 1; iteration <= iterations; iteration += 1) {
      queue.push(iteration);
    }
    const runLane = async (iteration: number) => {
      for (const entry of plan) {
        if (!(await waitWhilePaused())) {
          return;
        }
        const row = await runStep({
          entry,
          target,
          iteration,
          retries,
          alive,
          set,
        });
        if (!alive()) {
          return;
        }
        appendRow(set, row);
        if (rowFailed(row) && options.stopOnFailure) {
          loop.halted = true;
          return;
        }
        if (loop.stopping || loop.halted) {
          return;
        }
        if (delayMs > 0 && get().rows.length < totalSteps) {
          await sleep(delayMs);
          if (!(await waitWhilePaused())) {
            return;
          }
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, iterations) }, () =>
        (async () => {
          for (;;) {
            if (loop.stopping || loop.halted || !alive()) {
              return;
            }
            const iteration = queue.shift();
            if (iteration === undefined) {
              return;
            }
            await runLane(iteration);
          }
        })()),
    );

    if (!alive()) {
      return;
    }
    if (activeLoop === loop) {
      activeLoop = null;
    }
    const outcome = loop.stopping || loop.halted ? "stopped" : "done";
    set({ phase: outcome, activeSendIds: [] });
    if (outcome === "done" || get().rows.length > 0) {
      finishRun(set, get, toast, outcome);
    }
  },

  pause: () => set((state) => (state.phase === "running" ? { phase: "paused" } : {})),

  resume: () => set((state) => (state.phase === "paused" ? { phase: "running" } : {})),

  stop: () => {
    const phase = get().phase;
    for (const id of get().activeSendIds) {
      void cancelHttpRequest(id).catch(() => undefined);
    }
    const loop = activeLoop;
    if (loop && (phase === "running" || phase === "paused")) {
      // The run ends where it started: the loop records whatever lands after this cancel.
      loop.stopping = true;
      set({ phase: "stopped" });
      return;
    }
    runToken += 1;
    set({ phase: "stopped", activeSendIds: [] });
    if (get().rows.length > 0) {
      finishRun(set, get, useToastStore.getState().push, "stopped");
    }
  },

  loadRuns: async () => {
    const target = get().target;
    if (!target) {
      set({ runs: [], runsLoaded: true });
      return;
    }
    try {
      const runs = await runsApi.listRuns(target.collectionId);
      set({ runs, runsLoaded: true });
    } catch (error) {
      useToastStore
        .getState()
        .push(`Could not load saved runs: ${normalizeIpcError(error).message}`, "error");
    }
  },

  setActiveView: (view) => {
    set({ activeView: view });
    if (view === "runs" && !get().runsLoaded) {
      void get().loadRuns();
    }
  },

  toggleCompare: (id) =>
    set((state) => ({
      compared: state.compared.includes(id)
        ? state.compared.filter((value) => value !== id)
        : [...state.compared, id].slice(-2),
    })),

  setBaseline: (id) => set({ baselineId: id }),

  setRegression: (patch) =>
    set((state) => ({ regression: { ...state.regression, ...patch } })),

  deleteRun: async (id) => {
    try {
      await runsApi.deleteRuns([id]);
      set((state) => ({
        runs: state.runs.filter((run) => run.id !== id),
        compared: state.compared.filter((value) => value !== id),
        baselineId: state.baselineId === id ? null : state.baselineId,
      }));
      if (get().recordId === id) {
        set({ recordId: null });
      }
    } catch (error) {
      useToastStore
        .getState()
        .push(`Could not delete the run: ${normalizeIpcError(error).message}`, "error");
    }
  },

  clearSavedRuns: async () => {
    const target = get().target;
    if (!target) {
      return;
    }
    try {
      await runsApi.clearRuns(target.collectionId);
      set({ runs: [], compared: [], baselineId: null, runsLoaded: true });
      useToastStore.getState().push("Saved runs cleared for this collection", "success");
    } catch (error) {
      useToastStore
        .getState()
        .push(`Could not clear saved runs: ${normalizeIpcError(error).message}`, "error");
    }
  },

  reopen: (rowId) => {
    const state = get();
    const row = state.rows.find((value) => value.id === rowId);
    const target = state.target;
    if (!row || !target) {
      return;
    }
    const toast = useToastStore.getState().push;
    if (!row.envelope) {
      toast(
        `Only the newest ${MAX_RETAINED_RESPONSES} responses are kept open for review`,
        "error",
      );
      return;
    }
    const collection = findCollection(
      useLibraryStore.getState().collections,
      target.collectionId,
    );
    const request = collection ? findRequest(collection, row.requestId) : null;
    if (!request) {
      toast("The request was removed from the collection", "error");
      return;
    }
    const envelope = row.envelope;
    useRequestStore.getState().openResult({
      collectionId: target.collectionId,
      requestId: row.requestId,
      name: `${row.name} · iteration ${row.iteration}`,
      draft: draftFromRequest(request),
      response: {
        ...idleResponse(),
        phase: "success",
        envelope,
        source: "live",
        bodyCached: true,
        elapsedMs: envelope.timings.totalMs,
        downloadedBytes: envelope.body.sizeBytes,
        status: envelope.status,
        statusText: envelope.statusText,
        ttfbMs: envelope.timings.ttfbMs,
        streamKind: streamKindForMime(envelope.body.mime),
        scriptTests: row.scriptTests,
        scriptErrors: row.scriptErrors,
      },
    });
    // The tab holds the response, so the workspace has to come forward to show it.
    set({ open: false });
  },
}));

/**
 * The runner occupies the main region, so anything that puts a request on screen takes it
 * back. The run itself keeps going and the status bar pill brings the report forward.
 */
let lastTabId = useRequestStore.getState().activeTabId;
useRequestStore.subscribe((state) => {
  if (state.activeTabId === lastTabId) {
    return;
  }
  lastTabId = state.activeTabId;
  if (useRunnerStore.getState().open) {
    useRunnerStore.getState().leave();
  }
});

function scopeRequestIds(target: RunTarget | null): string[] {
  if (!target) {
    return [];
  }
  const collection = findCollection(
    useLibraryStore.getState().collections,
    target.collectionId,
  );
  if (!collection) {
    return [];
  }
  return planForRun(collection, target.folderId, null).plan.map((entry) => entry.request.id);
}

function commitSelection(
  set: RunnerSetter,
  get: () => RunnerState,
  selected: RunSelection,
): void {
  const state = get();
  const key = state.target ? targetKey(state.target) : null;
  const selections = { ...state.selections };
  if (key) {
    if (selected === null) {
      delete selections[key];
    } else {
      selections[key] = selected;
    }
  }
  set({ selected, selections });
}

async function runStep(input: {
  entry: ReturnType<typeof requestsInOrder>[number];
  target: RunTarget;
  iteration: number;
  retries: number;
  alive: () => boolean;
  set: RunnerSetter;
}): Promise<RunRow> {
  const { entry, target, iteration, retries, alive, set } = input;
  const draft = draftFromRequest(entry.request);
  const requestUrl = draft.url;
  let attempts = 0;
  let firstAttemptAt = Date.now();

  for (;;) {
    attempts += 1;
    const result = await runRequest({
      subject: {
        name: entry.request.name,
        collectionId: target.collectionId,
        requestId: entry.request.id,
        draft,
      },
      hooks: {
        onSending: ({ requestId }) =>
          set((state) => ({ activeSendIds: [...state.activeSendIds, requestId] })),
      },
    });
    set((state) =>
      state.activeSendIds.length === 0
        ? {}
        : { activeSendIds: state.activeSendIds.filter((id) => id !== result.requestId) },
    );
    const envelope = result.envelope;
    const tests = testSummary(result.scriptTests);
    const finishedAt = Date.now();
    if (attempts === 1) {
      firstAttemptAt = result.startedAt;
    }
    const row: RunRow = {
      id: `${iteration}:${entry.request.id}`,
      iteration,
      requestId: entry.request.id,
      name: entry.request.name,
      method: draft.method,
      url: envelope?.finalUrl || draft.url,
      requestUrl,
      startedAt: firstAttemptAt,
      endedAt: finishedAt,
      status: envelope?.status ?? null,
      timeMs: envelope ? envelope.timings.totalMs : Date.now() - result.startedAt,
      sizeBytes: envelope?.body.sizeBytes ?? 0,
      passed: tests.passed,
      failed: tests.failed,
      attempts,
      error: result.error,
      scriptTests: result.scriptTests,
      scriptErrors: result.scriptErrors,
      envelope,
    };
    if (!rowFailed(row) || attempts > retries || !alive()) {
      return row;
    }
  }
}

function appendRow(set: RunnerSetter, row: RunRow): void {
  set((state) => appendRunRow(state.rows, state.retainedFrom, row));
}

/** Ends a run: stamp the wall clock, tell the user, and offer the record to the store. */
function finishRun(
  set: RunnerSetter,
  get: () => RunnerState,
  toast: (message: string, tone?: "info" | "success" | "error") => void,
  outcome: "done" | "stopped",
): void {
  const rows = get().rows;
  const summary = runSummary(rows);
  set({ runEndedAt: Date.now() });
  toast(
    `${outcome === "done" ? "Run finished" : "Run stopped"} · ${summary.passed}/${summary.total} steps passed`,
    summary.failed > 0 ? "error" : "success",
  );
  if (rows.length > 0) {
    void persistRun(get);
  }
}

/**
 * The record for the run on screen. Shared with export so a saved run and an exported
 * file describe exactly the same numbers.
 */
export function liveRunRecord(state: {
  target: RunTarget | null;
  rows: RunRow[];
  options: RunOptions;
  planInfo: { planned: number; skipped: number; deselected: number };
  runStartedAt: number | null;
  runEndedAt: number | null;
  recordId: string | null;
  phase: RunPhase;
}): RunRecord_Serialize | null {
  const target = state.target;
  const startedAt = state.runStartedAt;
  if (!target || !startedAt || state.rows.length === 0) {
    return null;
  }
  const endedAt = state.runEndedAt ?? Date.now();
  return buildRunRecord({
    id: state.recordId ?? newId(),
    startedAtMs: startedAt,
    endedAtMs: endedAt < startedAt ? startedAt : endedAt,
    collectionId: target.collectionId,
    folderId: target.folderId,
    label: target.label,
    environmentId: useLibraryStore.getState().activeEnvironmentId,
    outcome: state.phase === "stopped" ? "stopped" : "done",
    options: state.options,
    plan: state.planInfo,
    rows: statRows(state.rows),
  });
}

async function persistRun(get: () => RunnerState): Promise<void> {
  const state = get();
  if (useLibraryStore.getState().settings?.recordRuns === false) {
    return;
  }
  const record = liveRunRecord(state);
  if (!record) {
    return;
  }
  try {
    await runsApi.appendRun(record);
    if (get().runsLoaded) {
      void get().loadRuns();
    }
  } catch (error) {
    useToastStore
      .getState()
      .push(`Could not save this run: ${normalizeIpcError(error).message}`, "error");
  }
}
