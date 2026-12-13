import type { RunRecord_Serialize, RunStepRecord_Serialize } from "@/lib/ipc/bindings";

/** A step reduced to what the numbers need, so this module stays free of store imports. */
export type RunStatRow = {
  requestId: string;
  name: string;
  method: string;
  /** URL exactly as the request holds it, with `{{tokens}}` unresolved. */
  url: string;
  iteration: number;
  status: number | null;
  timeMs: number;
  sizeBytes: number;
  passed: number;
  failed: number;
  attempts: number;
  error: string | null;
  /** Failed step: excluded from the timing figures, still counted in total and bytes. */
  isFailure: boolean;
};

export type RunTiming = {
  avgMs: number;
  medianMs: number;
  p95Ms: number;
  slowestMs: number;
  timedSteps: number;
  totalBytes: number;
  durationMs: number;
};

export type RunStepCounts = {
  total: number;
  passed: number;
  failed: number;
  testsPassed: number;
  testsFailed: number;
};

export type RunOptionsSnapshot = {
  iterations: number;
  delayMs: number;
  retries: number;
  stopOnFailure: boolean;
  /** Parallel iterations; a lane walks the plan in order. */
  concurrency: number;
};

export type RunPlanSnapshot = {
  planned: number;
  skipped: number;
  deselected: number;
};

const U32_MAX = 4_294_967_295;
const EMPTY_TIMING: RunTiming = {
  avgMs: 0,
  medianMs: 0,
  p95Ms: 0,
  slowestMs: 0,
  timedSteps: 0,
  totalBytes: 0,
  durationMs: 0,
};

function clampU32(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.min(Math.round(value), U32_MAX);
}

/** Nearest-rank percentile over an ascending list, so the reported value is a step that happened. */
function percentile(sorted: number[], share: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const rank = Math.max(1, Math.ceil(share * sorted.length));
  return sorted[Math.min(sorted.length, rank) - 1] ?? 0;
}

/**
 * Timing over passing steps only. A timeout or a connection refused takes the full retry
 * budget, so including failures would report the wait rather than the service.
 */
export function timingStats(rows: RunStatRow[], durationMs: number): RunTiming {
  const times = rows
    .filter((row) => !row.isFailure)
    .map((row) => row.timeMs)
    .sort((left, right) => left - right);
  const duration = clampU32(durationMs);
  // Bytes stay counted even when every step failed: that traffic really did cross the wire.
  const totalBytes = clampU32(rows.reduce((sum2, row) => sum2 + row.sizeBytes, 0));
  if (times.length === 0) {
    return { ...EMPTY_TIMING, totalBytes, durationMs: duration };
  }
  const sum = times.reduce((left, right) => left + right, 0);
  return {
    avgMs: clampU32(sum / times.length),
    medianMs: clampU32(percentile(times, 0.5)),
    p95Ms: clampU32(percentile(times, 0.95)),
    slowestMs: clampU32(times[times.length - 1] ?? 0),
    timedSteps: times.length,
    totalBytes,
    durationMs: duration,
  };
}

export function stepCounts(rows: RunStatRow[]): RunStepCounts {
  const failed = rows.filter((row) => row.isFailure).length;
  return {
    total: rows.length,
    passed: rows.length - failed,
    failed,
    testsPassed: rows.reduce((sum, row) => sum + row.passed, 0),
    testsFailed: rows.reduce((sum, row) => sum + row.failed, 0),
  };
}

export function statsFor(rows: RunStatRow[], durationMs: number) {
  return { ...stepCounts(rows), ...timingStats(rows, durationMs) };
}

/** Metadata only: bodies, headers and credentials never reach the run store. */
export function buildRunRecord(input: {
  id: string;
  startedAtMs: number;
  endedAtMs: number;
  collectionId: string;
  folderId: string | null;
  label: string;
  environmentId: string | null;
  outcome: "done" | "stopped";
  options: RunOptionsSnapshot;
  plan: RunPlanSnapshot;
  rows: RunStatRow[];
}): RunRecord_Serialize {
  const durationMs = Math.max(0, input.endedAtMs - input.startedAtMs);
  const steps: RunStepRecord_Serialize[] = input.rows.map((row) => ({
    requestId: row.requestId,
    name: row.name,
    method: row.method.toUpperCase(),
    url: row.url,
    iteration: Math.max(1, Math.floor(row.iteration)),
    status: row.status,
    timeMs: clampU32(row.timeMs),
    sizeBytes: clampU32(row.sizeBytes),
    passed: clampU32(row.passed),
    failed: clampU32(row.failed),
    attempts: clampU32(row.attempts),
    error: row.error,
  }));
  return {
    id: input.id,
    startedAt: new Date(input.startedAtMs).toISOString(),
    endedAt: new Date(input.endedAtMs).toISOString(),
    collectionId: input.collectionId,
    folderId: input.folderId,
    label: input.label,
    environmentId: input.environmentId,
    outcome: input.outcome,
    options: {
      iterations: clampU32(input.options.iterations),
      delayMs: clampU32(input.options.delayMs),
      retries: clampU32(input.options.retries),
      stopOnFailure: input.options.stopOnFailure,
      concurrency: clampU32(input.options.concurrency) || 1,
    },
    plan: {
      planned: clampU32(input.plan.planned),
      skipped: clampU32(input.plan.skipped),
      deselected: clampU32(input.plan.deselected),
    },
    stats: statsFor(input.rows, durationMs),
    steps,
  };
}
