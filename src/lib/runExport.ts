import type {
  RunOptionsSnapshot_Serialize,
  RunPlanInfo_Serialize,
  RunRecord_Serialize,
  RunStats_Serialize,
  RunStepRecord_Serialize,
} from "@/lib/ipc/bindings";
import { sanitizeFileName } from "@/lib/savePaths";

export type RunExportFormat = "csv" | "json";

/** Accepts both `RunRecord_Serialize` and the all-optional `RunRecord_Deserialize`. */
export type RunRecordExport = Partial<
  Omit<RunRecord_Serialize, "steps" | "options" | "plan" | "stats">
> & {
  options?: Partial<RunOptionsSnapshot_Serialize>;
  plan?: Partial<RunPlanInfo_Serialize>;
  stats?: Partial<RunStats_Serialize>;
  steps?: readonly Partial<RunStepRecord_Serialize>[];
};

export const RUN_EXPORT_HEADER =
  "run,runLabel,iteration,requestName,method,url,status,responseTimeMs,responseSizeBytes,testsPassed,testsFailed,attempts,error";

// Excel on Windows only guesses UTF-8 when the first bytes are a BOM; without it
// Vietnamese run labels turn into mojibake on a double-click.
const UTF8_BOM = "\uFEFF";
const LINE_BREAK = "\r\n";
const JSON_FORMAT = "nixman-run-export";
const JSON_VERSION = 1;

function text(value: string | null | undefined): string {
  return value ?? "";
}

function count(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** RFC 4180: quote on comma/quote/CR/LF, double any inner quote. */
function csvField(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return "";
  }
  const raw = String(value);
  return /[",\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

function csvRow(
  run: RunRecordExport,
  step: Partial<RunStepRecord_Serialize>,
): string {
  return [
    run.id?.trim() ?? "",
    run.label?.trim() ?? "",
    count(step.iteration),
    text(step.name),
    text(step.method),
    text(step.url),
    // null status means the transport died before a response — an empty cell, not a 0.
    step.status ?? "",
    count(step.timeMs),
    count(step.sizeBytes),
    count(step.passed),
    count(step.failed),
    count(step.attempts),
    text(step.error),
  ]
    .map(csvField)
    .join(",");
}

/** Newman-style layout: one row per executed step, no summary row, completion order kept. */
export function buildRunCsv(runs: readonly RunRecordExport[]): string {
  const lines: string[] = [RUN_EXPORT_HEADER];
  for (const run of runs) {
    for (const step of run.steps ?? []) {
      lines.push(csvRow(run, step));
    }
  }
  return UTF8_BOM + lines.join(LINE_BREAK) + LINE_BREAK;
}

function normalizeOptions(options: RunRecordExport["options"]) {
  return {
    iterations: count(options?.iterations),
    delayMs: count(options?.delayMs),
    retries: count(options?.retries),
    stopOnFailure: options?.stopOnFailure ?? false,
    // Records written before the field existed store 0, which means "one lane at a time".
    concurrency: count(options?.concurrency) || 1,
  };
}

function normalizePlan(plan: RunRecordExport["plan"]) {
  return {
    planned: count(plan?.planned),
    skipped: count(plan?.skipped),
    deselected: count(plan?.deselected),
  };
}

function normalizeStats(stats: RunRecordExport["stats"]) {
  return {
    total: count(stats?.total),
    passed: count(stats?.passed),
    failed: count(stats?.failed),
    testsPassed: count(stats?.testsPassed),
    testsFailed: count(stats?.testsFailed),
    avgMs: count(stats?.avgMs),
    medianMs: count(stats?.medianMs),
    p95Ms: count(stats?.p95Ms),
    slowestMs: count(stats?.slowestMs),
    timedSteps: count(stats?.timedSteps),
    totalBytes: count(stats?.totalBytes),
    durationMs: count(stats?.durationMs),
  };
}

function normalizeStep(step: Partial<RunStepRecord_Serialize>) {
  return {
    requestId: text(step.requestId),
    name: text(step.name),
    method: text(step.method),
    url: text(step.url),
    iteration: count(step.iteration),
    status: step.status ?? null,
    timeMs: count(step.timeMs),
    sizeBytes: count(step.sizeBytes),
    passed: count(step.passed),
    failed: count(step.failed),
    attempts: count(step.attempts),
    error: step.error ?? null,
  };
}

/** Absent fields collapse to the type's zero value so every key is present for consumers. */
function normalizeRun(run: RunRecordExport) {
  return {
    id: text(run.id),
    startedAt: text(run.startedAt),
    endedAt: text(run.endedAt),
    collectionId: text(run.collectionId),
    folderId: run.folderId ?? null,
    label: text(run.label),
    environmentId: run.environmentId ?? null,
    outcome: text(run.outcome),
    options: normalizeOptions(run.options),
    plan: normalizePlan(run.plan),
    stats: normalizeStats(run.stats),
    steps: (run.steps ?? []).map(normalizeStep),
  };
}

/** Metadata only, same posture as the run store: no bodies, headers, or resolved URLs. */
export function buildRunJson(
  runs: readonly RunRecordExport[],
  exportedAt: string,
): string {
  return JSON.stringify(
    {
      format: JSON_FORMAT,
      version: JSON_VERSION,
      exportedAt: text(exportedAt),
      runs: runs.map(normalizeRun),
    },
    null,
    2,
  );
}

function exportBaseName(label: string): string {
  const trimmed = label?.trim() ?? "";
  return /[^\s.]/.test(trimmed) ? sanitizeFileName(trimmed) : "run";
}

export function runExportFileName(label: string, format: RunExportFormat): string {
  // The save path rules stamp this name, so an export never clobbers the previous report.
  return `${exportBaseName(label)}-run.${format}`;
}
