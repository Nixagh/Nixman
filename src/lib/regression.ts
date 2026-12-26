export const REGRESSION_DEFAULT_PCT = 20;
export const REGRESSION_DEFAULT_FLOOR_MS = 150;

export type RegressionThresholds = { pct: number; floorMs: number };

export type RegressionStep = {
  requestId: string;
  iteration: number;
  /** Raw step duration; extra caller fields such as `url` are ignored. */
  timeMs: number;
  /** A failed step is never judged: its time mostly reflects the retry budget, not the service. */
  isFailure: boolean;
};

export type RegressionState = "regressed" | "improved" | "same" | "unknown";

export type RegressionVerdict = {
  state: RegressionState;
  deltaMs: number;
  /** null when there is no usable baseline for this step. */
  deltaPct: number | null;
};

export type RegressionSummary = { regressed: number; improved: number; comparable: number };

const UNKNOWN_VERDICT: RegressionVerdict = { state: "unknown", deltaMs: 0, deltaPct: null };

/** Thresholds arrive from a text input, so garbage degrades to "no gate" instead of NaN verdicts. */
function sane(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function stepKey(step: { requestId: string; iteration: number }): string {
  return `${step.iteration}:${step.requestId}`;
}

export function buildBaselineIndex(baseline: readonly RegressionStep[]): Map<string, number> {
  const index = new Map<string, number>();
  for (const step of baseline) {
    if (step.isFailure || step.timeMs <= 0) {
      continue;
    }
    const key = stepKey(step);
    if (!index.has(key)) {
      index.set(key, step.timeMs);
    }
  }
  return index;
}

export function classifyStep(
  baselineMs: number | undefined,
  current: Pick<RegressionStep, "timeMs" | "isFailure">,
  thresholds: RegressionThresholds,
): RegressionVerdict {
  if (baselineMs === undefined || !Number.isFinite(baselineMs) || baselineMs <= 0 || current.isFailure) {
    return UNKNOWN_VERDICT;
  }
  const pct = sane(thresholds.pct);
  const floorMs = sane(thresholds.floorMs);
  const deltaMs = current.timeMs - baselineMs;
  const deltaPct = Math.round((deltaMs / baselineMs) * 1000) / 10;
  const pctGate = (baselineMs * pct) / 100;
  if (deltaMs > floorMs && deltaMs > pctGate) {
    return { state: "regressed", deltaMs, deltaPct };
  }
  if (-deltaMs > floorMs && -deltaMs > pctGate) {
    return { state: "improved", deltaMs, deltaPct };
  }
  return { state: "same", deltaMs, deltaPct };
}

export function summarizeRegression(
  rows: readonly RegressionStep[],
  baseline: ReadonlyMap<string, number>,
  thresholds: RegressionThresholds,
): RegressionSummary {
  let regressed = 0;
  let improved = 0;
  let comparable = 0;
  for (const row of rows) {
    const verdict = classifyStep(baseline.get(stepKey(row)), row, thresholds);
    if (verdict.state === "unknown") {
      continue;
    }
    comparable += 1;
    if (verdict.state === "regressed") {
      regressed += 1;
    } else if (verdict.state === "improved") {
      improved += 1;
    }
  }
  return { regressed, improved, comparable };
}
