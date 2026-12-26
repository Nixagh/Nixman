import { PanelLeft } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useRunnerPlan } from "@/app/useRunnerPlan";
import { formatBytes, formatMs } from "@/lib/format";
import type {
  RunRecord_Serialize,
  RunStepRecord_Serialize,
} from "@/lib/ipc/bindings";
import { writeRunExport } from "@/lib/ipc/runs";
import { normalizeIpcError } from "@/lib/ipc/errors";
import {
  buildBaselineIndex,
  classifyStep,
  stepKey,
  summarizeRegression,
  type RegressionThresholds,
  type RegressionVerdict,
} from "@/lib/regression";
import { resolveSavePath } from "@/lib/savePaths";
import {
  buildRunCsv,
  buildRunJson,
  runExportFileName,
  type RunExportFormat,
  type RunRecordExport,
} from "@/lib/runExport";
import { statsFor } from "@/lib/runStats";
import { useDialogStore } from "@/stores/dialog";
import { useLibraryStore } from "@/stores/library";
import {
  liveRunRecord,
  MAX_RUN_CONCURRENCY,
  MAX_RETAINED_RESPONSES,
  requestIdsUnder,
  rowFailed,
  runSummary,
  statRows,
  targetKey,
  useRunnerStore,
  type PlanNode,
  type RunRow,
  type RunView,
} from "@/stores/runner";
import { useToastStore } from "@/stores/toast";

/** Rendering thousands of rows would stall the webview, so the table shows the tail. */
const MAX_VISIBLE_ROWS = 300;

/** Baseline steps are stored per run; a failed one measures the retry budget, not the service. */
function failedStep(step: RunStepRecord_Serialize): boolean {
  return step.error !== null || step.failed > 0;
}

function baselineSteps(run: RunRecord_Serialize | null | undefined) {
  return (run?.steps ?? []).map((step) => ({
    requestId: step.requestId,
    iteration: step.iteration,
    timeMs: step.timeMs,
    isFailure: failedStep(step),
  }));
}

/** Shares the Save path rules with response exports, including "save without prompt". */
async function exportRuns(
  runs: RunRecordExport[],
  label: string,
  format: RunExportFormat,
): Promise<void> {
  const toast = useToastStore.getState().push;
  if (runs.length === 0) {
    toast("Nothing to export yet", "info");
    return;
  }
  const settings = useLibraryStore.getState().settings ?? null;
  try {
    const path = await resolveSavePath(
      settings,
      `Export ${format === "csv" ? "spreadsheet" : "JSON"} run`,
      runExportFileName(label, format),
    );
    if (!path) {
      return;
    }
    const contents =
      format === "csv"
        ? buildRunCsv(runs)
        : buildRunJson(runs, new Date().toISOString());
    const bytes = await writeRunExport(path, contents);
    toast(`Exported ${runs.length} run${runs.length === 1 ? "" : "s"} · ${bytes} bytes`, "success");
  } catch (error) {
    toast(`Export failed: ${normalizeIpcError(error).message}`, "error");
  }
}

export function RunnerScreenHost() {
  const target = useRunnerStore((state) => state.target);
  if (!target) {
    return null;
  }
  return <RunnerScreen key={targetKey(target)} label={target.label} />;
}

/** The plan picker lives in the sidebar slot, so it collapses with the same control. */
export function RunnerPlanPanelHost({
  onToggleSidebar,
}: {
  onToggleSidebar: () => void;
}) {
  const target = useRunnerStore((state) => state.target);
  if (!target) {
    return null;
  }
  return (
    <RunnerPlanPanel
      key={targetKey(target)}
      label={target.label}
      onToggleSidebar={onToggleSidebar}
    />
  );
}

export function RunnerPlanPanel({
  label,
  onToggleSidebar,
}: {
  label: string;
  onToggleSidebar: () => void;
}) {
  const selectAll = useRunnerStore((state) => state.selectAll);
  const selectNone = useRunnerStore((state) => state.selectNone);
  const toggleRequests = useRunnerStore((state) => state.toggleRequests);
  const { nodes, allIds, skipped, chosen, running } = useRunnerPlan();

  return (
    <aside
      data-runner-plan-panel
      title={label}
      className="flex w-full min-w-0 shrink-0 flex-col overflow-hidden border-r border-[var(--border)] bg-[var(--surface)] transition-colors duration-[var(--motion-ui)]"
    >
      <div className="flex h-[var(--toolbar-height)] shrink-0 items-center gap-1 border-b border-[var(--border)] px-2">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label="Hide sidebar"
          title="Hide sidebar (Ctrl+B)"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
        >
          <PanelLeft size={15} />
        </button>
        <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-faint)]">
          Plan
        </span>
        <div className="flex-1" />
        <button
          type="button"
          onClick={selectAll}
          disabled={running || allIds.length === 0}
          className="h-[18px] rounded px-1 text-[11px] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-40"
        >
          All
        </button>
        <button
          type="button"
          onClick={selectNone}
          disabled={running || allIds.length === 0}
          className="h-[18px] rounded px-1 text-[11px] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-40"
        >
          None
        </button>
      </div>
      <div data-runner-plan className="min-h-0 flex-1 overflow-auto px-1.5 py-2">
        {nodes.map((node) =>
          node.kind === "folder" ? (
            <FolderRow
              key={`folder:${node.id}`}
              node={node}
              nodes={nodes}
              chosen={chosen}
              disabled={running}
              onToggle={(ids, include) => toggleRequests(ids, include)}
            />
          ) : (
            <RequestRow
              key={`request:${node.id}`}
              node={node}
              checked={chosen.has(node.id)}
              disabled={running}
              onToggle={(include) => toggleRequests([node.id], include)}
            />
          ),
        )}
        {nodes.length === 0 ? (
          <p className="px-1.5 py-3 text-[11px] text-[var(--text-faint)]">
            No requests in this collection yet.
          </p>
        ) : null}
      </div>
      <p className="shrink-0 border-t border-[var(--border)] px-2 py-1 text-[10px] text-[var(--text-faint)]">
        {chosen.size}/{allIds.length} selected
        {skipped > 0 ? ` · ${skipped} non-HTTP skipped` : ""}
      </p>
    </aside>
  );
}

export function RunnerScreen({ label }: { label: string }) {
  const options = useRunnerStore((state) => state.options);
  const phase = useRunnerStore((state) => state.phase);
  const rows = useRunnerStore((state) => state.rows);
  const activeSendIds = useRunnerStore((state) => state.activeSendIds);
  const planSize = useRunnerStore((state) => state.planSize);
  const view = useRunnerStore((state) => state.activeView);
  const runs = useRunnerStore((state) => state.runs);
  const leave = useRunnerStore((state) => state.leave);
  const setOptions = useRunnerStore((state) => state.setOptions);
  const setActiveView = useRunnerStore((state) => state.setActiveView);
  const start = useRunnerStore((state) => state.start);
  const pause = useRunnerStore((state) => state.pause);
  const resume = useRunnerStore((state) => state.resume);
  const stop = useRunnerStore((state) => state.stop);
  const { chosen } = useRunnerPlan();

  const planned = chosen.size;
  const running = phase === "running" || phase === "paused";
  const summary = runSummary(rows);

  return (
    <section
      data-runner-screen
      aria-label={`Run ${label}`}
      className="flex min-h-0 flex-1 flex-col bg-[var(--bg)]"
    >
      <header className="flex h-[var(--toolbar-height)] shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3">
        <span className="text-[12px] font-medium text-[var(--text)]">Run {label}</span>
        {phase === "idle" ? null : <PhaseChip phase={phase} summary={summary} />}
        <div className="flex-1" />
        <ViewSwitch view={view} savedCount={runs.length} onSelect={setActiveView} />
        <button
          type="button"
          onClick={leave}
          aria-label="Close runner"
          title="Back to the request workspace"
          className="h-[22px] rounded border border-[var(--border-strong)] px-2 text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
        >
          Back to requests
        </button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <NumberField
            label="Iterations"
            value={options.iterations}
            min={1}
            max={10_000}
            disabled={running}
            onChange={(iterations) => setOptions({ iterations })}
          />
          <NumberField
            label="Delay (ms)"
            value={options.delayMs}
            min={0}
            max={600_000}
            step={100}
            disabled={running}
            onChange={(delayMs) => setOptions({ delayMs })}
          />
          <NumberField
            label="Retries"
            value={options.retries}
            min={0}
            max={10}
            disabled={running}
            onChange={(retries) => setOptions({ retries })}
          />
          <NumberField
            label="Parallel"
            value={options.concurrency}
            min={1}
            max={MAX_RUN_CONCURRENCY}
            disabled={running}
            onChange={(concurrency) => setOptions({ concurrency })}
          />
          <label className="flex h-[26px] items-center gap-1.5 text-[11px] text-[var(--text)]">
            <input
              type="checkbox"
              checked={options.stopOnFailure}
              disabled={running}
              onChange={(event) => setOptions({ stopOnFailure: event.target.checked })}
              className="h-3 w-3 accent-[var(--accent)]"
            />
            Stop on failure
          </label>
        </div>

        {options.concurrency > 1 ? (
          <p data-runner-concurrency-note className="-mt-1 text-[10px] text-[var(--warning)]">
            {options.concurrency} iterations run at once, in request order inside each one.
            Variables are shared, so a script in one iteration can change what another sends —
            keep chained flows at 1. Timings widen under parallelism.
            {options.iterations < options.concurrency
              ? ` Only ${options.iterations} iteration${options.iterations === 1 ? "" : "s"} planned, so fewer lanes start.`
              : ""}
          </p>
        ) : null}

        {view === "report" ? <ReportBody /> : <RunsBody />}
      </div>

      <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-3 py-2">
        <span className="mr-auto text-[11px] text-[var(--text-muted)]">
          {phase === "idle"
            ? `${planned} request${planned === 1 ? "" : "s"} · ${options.iterations} iteration${options.iterations === 1 ? "" : "s"}`
            : `${rows.length}/${planSize} steps${
                running && activeSendIds.length > 0
                  ? ` · ${activeSendIds.length} in flight`
                  : ""
              }`}
        </span>
        {running ? (
          <button
            type="button"
            onClick={phase === "paused" ? resume : pause}
            className="h-[26px] rounded border border-[var(--border-strong)] px-2.5 text-[11px] hover:bg-[var(--surface-2)]"
          >
            {phase === "paused" ? "Resume" : "Pause"}
          </button>
        ) : null}
        {running ? (
          <button
            type="button"
            onClick={stop}
            className="h-[26px] rounded border border-[var(--danger)] px-2.5 text-[11px] text-[var(--danger)] hover:bg-[var(--surface-2)]"
          >
            Stop
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void start()}
            disabled={planned === 0}
            className="h-[26px] rounded border border-[var(--accent)] bg-[var(--accent)] px-2.5 text-[11px] font-medium text-white disabled:opacity-50"
          >
            {rows.length > 0 ? "Run again" : "Run"}
          </button>
        )}
      </footer>
    </section>
  );
}

function ViewSwitch({
  view,
  savedCount,
  onSelect,
}: {
  view: RunView;
  savedCount: number;
  onSelect: (view: RunView) => void;
}) {
  return (
    <div
      data-runner-views
      className="flex shrink-0 items-center gap-0.5 rounded border border-[var(--border-strong)] p-0.5"
    >
      {(["report", "runs"] as const).map((key) => (
        <button
          key={key}
          type="button"
          data-runner-view={key}
          aria-pressed={view === key}
          onClick={() => onSelect(key)}
          className={`h-[20px] rounded px-2 text-[10px] ${
            view === key
              ? "bg-[var(--surface-2)] text-[var(--text)]"
              : "text-[var(--text-muted)] hover:text-[var(--text)]"
          }`}
        >
          {key === "report" ? "Report" : `Runs (${savedCount})`}
        </button>
      ))}
    </div>
  );
}

/** The run on screen: progress, per-step rows, and the timing figures over passing steps. */
function ReportBody() {
  const phase = useRunnerStore((state) => state.phase);
  const rows = useRunnerStore((state) => state.rows);
  const planSize = useRunnerStore((state) => state.planSize);
  const failuresOnly = useRunnerStore((state) => state.failuresOnly);
  const setFailuresOnly = useRunnerStore((state) => state.setFailuresOnly);
  const reopen = useRunnerStore((state) => state.reopen);
  const startedAt = useRunnerStore((state) => state.runStartedAt);
  const endedAt = useRunnerStore((state) => state.runEndedAt);
  const runs = useRunnerStore((state) => state.runs);
  const target = useRunnerStore((state) => state.target);
  const baselineId = useRunnerStore((state) => state.baselineId);
  const setBaseline = useRunnerStore((state) => state.setBaseline);
  const regression = useRunnerStore((state) => state.regression);
  const listRef = useRef<HTMLDivElement>(null);
  const [stick, setStick] = useState(true);

  const stepRows = useMemo(() => statRows(rows), [rows]);
  const summary = runSummary(rows);
  const baselineRun = useMemo(
    () => runs.find((run) => run.id === baselineId) ?? null,
    [baselineId, runs],
  );
  // Wall clock only exists once the run ends; while it goes the progress bar is the timer.
  const stats = useMemo(
    () => statsFor(stepRows, startedAt && endedAt ? endedAt - startedAt : 0),
    [endedAt, startedAt, stepRows],
  );
  const { verdicts, gate } = useMemo(() => {
    if (!baselineRun) {
      return { verdicts: null as Map<string, RegressionVerdict> | null, gate: null };
    }
    const index = buildBaselineIndex(baselineSteps(baselineRun));
    const map = new Map<string, RegressionVerdict>();
    for (const row of stepRows) {
      const verdict = classifyStep(index.get(stepKey(row)), row, regression);
      if (verdict.state !== "unknown") {
        map.set(stepKey(row), verdict);
      }
    }
    return { verdicts: map, gate: summarizeRegression(stepRows, index, regression) };
  }, [baselineRun, regression, stepRows]);
  const visible = useMemo(() => {
    const indexed = rows.map((row, position) => ({ row, position }));
    const filtered = failuresOnly
      ? indexed.filter((entry) => rowFailed(entry.row))
      : indexed;
    return filtered.slice(-MAX_VISIBLE_ROWS);
  }, [failuresOnly, rows]);

  useEffect(() => {
    const list = listRef.current;
    if (list && stick) {
      list.scrollTop = list.scrollHeight;
    }
  }, [rows.length, stick]);

  const progress =
    phase === "done" || phase === "stopped"
      ? 100
      : planSize > 0
        ? Math.min(100, Math.round((rows.length / planSize) * 100))
        : 0;

  return (
    <>
      <div className="flex items-center gap-2">
        <div className="h-1 flex-1 overflow-hidden rounded bg-[var(--surface-2)]">
          <div
            className="h-full rounded transition-[width] duration-200"
            style={{
              width: `${progress}%`,
              background: summary.failed > 0 ? "var(--danger)" : "var(--success)",
            }}
          />
        </div>
        <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-muted)]">
          {progress}%
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <Chip tone="muted">{summary.total} steps</Chip>
        <Chip tone="success">{summary.passed} passed</Chip>
        <Chip tone="danger">{summary.failed} failed</Chip>
        <Chip tone="muted">
          {summary.testsPassed} assertions passed · {summary.testsFailed} failed
        </Chip>
        <TimingChip stats={stats} />
        {gate && verdicts ? (
          <span
            data-runner-gate
            className={`rounded border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 ${
              gate.regressed > 0 ? "text-[var(--danger)]" : "text-[var(--text-muted)]"
            }`}
          >
            {gate.regressed} slower · {gate.improved} faster of {gate.comparable} vs baseline
            <button
              type="button"
              onClick={() => setBaseline(null)}
              title="Stop comparing against this baseline"
              className="ml-1.5 text-[var(--text-faint)] hover:text-[var(--text)]"
            >
              clear
            </button>
          </span>
        ) : null}
        <div className="flex-1" />
        <ExportPair
          scope="report"
          disabled={rows.length === 0}
          label={target?.label ?? "run"}
          getRecords={() => {
            const record = liveRunRecord(useRunnerStore.getState());
            return record ? [record] : [];
          }}
        />
        <label className="flex h-[22px] items-center gap-1.5 text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={failuresOnly}
            onChange={(event) => setFailuresOnly(event.target.checked)}
            className="h-3 w-3 accent-[var(--accent)]"
          />
          Failures only
        </label>
      </div>

      <div
        ref={listRef}
        onScroll={() => {
          const list = listRef.current;
          if (!list) {
            return;
          }
          setStick(list.scrollHeight - list.scrollTop - list.clientHeight < 24);
        }}
        className="min-h-[160px] flex-1 overflow-auto rounded border border-[var(--border)]"
      >
        <table className="w-full border-collapse text-[11px]">
          <thead className="sticky top-0 bg-[var(--surface-2)] text-[var(--text-muted)]">
            <tr className="[&>th]:h-[26px] [&>th]:px-2 [&>th]:text-left [&>th]:font-medium">
              <th className="w-10">#</th>
              <th>Request</th>
              <th className="w-16">Status</th>
              <th className="w-20 text-right">Time</th>
              <th className="w-20 text-right">Size</th>
              <th className="w-24">Tests</th>
              <th className="w-16" />
            </tr>
          </thead>
          <tbody>
            {visible.map(({ row, position }) => (
              <RunRowView
                key={row.id}
                row={row}
                number={position + 1}
                verdict={verdicts?.get(stepKey(row))}
                onReopen={() => reopen(row.id)}
              />
            ))}
            {visible.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  className="h-[120px] px-2 text-center text-[var(--text-faint)]"
                >
                  {phase === "idle"
                    ? "Not started yet"
                    : failuresOnly
                      ? "No failures so far"
                      : "Waiting for the first response…"}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {rows.length > MAX_VISIBLE_ROWS ? (
        <p className="text-[10px] text-[var(--text-faint)]">
          Showing the last {MAX_VISIBLE_ROWS} of {rows.length} steps. Responses stay open
          for the newest {MAX_RETAINED_RESPONSES} steps.
        </p>
      ) : null}
    </>
  );
}

/** Finished runs kept for this collection, with a two-run diff when both are ticked. */
function RunsBody() {
  const runs = useRunnerStore((state) => state.runs);
  const compared = useRunnerStore((state) => state.compared);
  const recordId = useRunnerStore((state) => state.recordId);
  const target = useRunnerStore((state) => state.target);
  const toggleCompare = useRunnerStore((state) => state.toggleCompare);
  const deleteRun = useRunnerStore((state) => state.deleteRun);
  const clearSavedRuns = useRunnerStore((state) => state.clearSavedRuns);
  const baselineId = useRunnerStore((state) => state.baselineId);
  const setBaseline = useRunnerStore((state) => state.setBaseline);
  const regression = useRunnerStore((state) => state.regression);
  const setRegression = useRunnerStore((state) => state.setRegression);
  const recordRuns = useLibraryStore((state) => state.settings?.recordRuns ?? true);
  const maxPerTarget = useLibraryStore((state) => state.settings?.runsMaxPerTarget ?? 30);

  const ordered = useMemo(
    () => [...runs].sort((left, right) => right.startedAt.localeCompare(left.startedAt)),
    [runs],
  );
  const picked = useMemo(
    () =>
      compared
        .map((id) => runs.find((run) => run.id === id))
        .filter((run): run is RunRecord_Serialize => Boolean(run)),
    [compared, runs],
  );
  const baselineRun = useMemo(
    () => runs.find((run) => run.id === baselineId) ?? null,
    [baselineId, runs],
  );
  const pair = useMemo(() => {
    if (picked.length !== 2) {
      return null;
    }
    const [first, second] = picked;
    if (!first || !second) {
      return null;
    }
    return first.startedAt.localeCompare(second.startedAt) <= 0
      ? { baseline: first, candidate: second }
      : { baseline: second, candidate: first };
  }, [picked]);

  const askClear = async () => {
    const confirmed = await useDialogStore.getState().confirm({
      title: "Clear saved runs?",
      message: `${ordered.length} saved run${ordered.length === 1 ? "" : "s"} for "${target?.label ?? "this collection"}" will be deleted. This cannot be undone.`,
      confirmLabel: "Clear saved runs",
    });
    if (confirmed) {
      await clearSavedRuns();
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="text-[var(--text-muted)]">
          {ordered.length} saved run{ordered.length === 1 ? "" : "s"} · keeps the newest{" "}
          {maxPerTarget} per collection or folder
        </span>
        <div className="flex-1" />
        <ExportPair
          scope="runs"
          label={target?.label ?? "runs"}
          disabled={ordered.length === 0}
          getRecords={() => (picked.length > 0 ? picked : ordered)}
        />
        <button
          type="button"
          data-clear-runs
          onClick={() => void askClear()}
          disabled={ordered.length === 0}
          className="h-[22px] rounded border border-[var(--border-strong)] px-2 text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-40"
        >
          Clear runs
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="text-[var(--text-muted)]">Regression gate</span>
        <NumberField
          label="slower by %"
          value={regression.pct}
          min={0}
          max={1_000}
          disabled={false}
          onChange={(pct) => setRegression({ pct })}
        />
        <NumberField
          label="and by ms"
          value={regression.floorMs}
          min={0}
          max={600_000}
          step={10}
          disabled={false}
          onChange={(floorMs) => setRegression({ floorMs })}
        />
        <span
          data-runner-baseline-note
          className="text-[10px] text-[var(--text-faint)]"
        >
          {baselineRun
            ? `Baseline: ${baselineRun.label} · ${formatRunTime(baselineRun.startedAt)} — a step is red only when both gates are exceeded.`
            : "Mark a run as the baseline to flag steps that got slower."}
        </span>
      </div>
      {recordRuns ? null : (
        <p className="text-[10px] text-[var(--warning)]">
          Saving is switched off in Settings, so finished runs will not be added here.
        </p>
      )}

      <div
        data-runner-runs
        className="min-h-[140px] flex-1 overflow-auto rounded border border-[var(--border)]"
      >
        <table className="w-full border-collapse text-[11px]">
          <thead className="sticky top-0 bg-[var(--surface-2)] text-[var(--text-muted)]">
            <tr className="[&>th]:h-[26px] [&>th]:px-2 [&>th]:text-left [&>th]:font-medium">
              <th className="w-8" aria-label="Compare" />
              <th className="w-32">Started</th>
              <th>Scope</th>
              <th className="w-20">Steps</th>
              <th className="w-20">Assertions</th>
              <th className="w-16 text-right">Avg</th>
              <th className="w-16 text-right">Δ avg</th>
              <th className="w-20 text-right">Took</th>
              <th className="w-40" />
            </tr>
          </thead>
          <tbody>
            {ordered.map((run) => (
              <SavedRunRow
                key={run.id}
                run={run}
                checked={compared.includes(run.id)}
                isCurrent={run.id === recordId}
                deltaAvgMs={
                  pair && run.id !== pair.baseline.id
                    ? run.stats.avgMs - pair.baseline.stats.avgMs
                    : null
                }
                onToggle={() => toggleCompare(run.id)}
                isBaseline={run.id === baselineId}
                onBaseline={() => setBaseline(run.id === baselineId ? null : run.id)}
                onDelete={() => void deleteRun(run.id)}
              />
            ))}
            {ordered.length === 0 ? (
              <tr>
                <td colSpan={9} className="h-[120px] px-2 text-center text-[var(--text-faint)]">
                  Nothing saved yet — finished runs land here automatically.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {pair ? (
        <RunDiff
          baseline={pair.baseline}
          candidate={pair.candidate}
          thresholds={regression}
        />
      ) : picked.length === 1 ? (
        <p className="text-[10px] text-[var(--text-faint)]">
          Tick one more run to see a step-by-step comparison.
        </p>
      ) : null}
    </>
  );
}

function SavedRunRow({
  run,
  checked,
  isCurrent,
  isBaseline,
  deltaAvgMs,
  onToggle,
  onBaseline,
  onDelete,
}: {
  run: RunRecord_Serialize;
  checked: boolean;
  isCurrent: boolean;
  isBaseline: boolean;
  deltaAvgMs: number | null;
  onToggle: () => void;
  onBaseline: () => void;
  onDelete: () => void;
}) {
  const stats = run.stats;
  const testsTotal = stats.testsPassed + stats.testsFailed;
  const slower = deltaAvgMs !== null && deltaAvgMs > 0;
  return (
    <tr
      data-saved-run={run.id}
      className={`[&>td]:border-t [&>td]:border-[var(--border)] [&>td]:px-2 [&>td]:py-1 ${
        stats.failed > 0 ? "bg-[var(--danger)]/10" : ""
      }`}
      title={`${run.label} · ${run.outcome} · ${run.steps.length} steps`}
    >
      <td>
        <input
          type="checkbox"
          checked={checked}
          aria-label={`Compare run started ${formatRunTime(run.startedAt)}`}
          onChange={onToggle}
          className="h-3 w-3 accent-[var(--accent)]"
        />
      </td>
      <td className="tabular-nums text-[var(--text)]">{formatRunTime(run.startedAt)}</td>
      <td className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate">{run.label}</span>
          {run.outcome === "stopped" ? (
            <span className="shrink-0 text-[10px] text-[var(--warning)]">stopped</span>
          ) : null}
          {isBaseline ? (
            <span data-run-baseline-flag className="shrink-0 text-[10px] text-[var(--accent)]">
              baseline
            </span>
          ) : null}
          {isCurrent ? (
            <span className="shrink-0 text-[10px] text-[var(--text-faint)]">this run</span>
          ) : null}
        </div>
      </td>
      <td className="tabular-nums">
        <span className={stats.failed > 0 ? "text-[var(--danger)]" : "text-[var(--success)]"}>
          {stats.passed}/{stats.total}
        </span>
      </td>
      <td className="tabular-nums text-[var(--text-muted)]">
        {testsTotal === 0 ? "—" : `${stats.testsPassed}/${testsTotal}`}
      </td>
      <td className="text-right tabular-nums text-[var(--text)]">
        {stats.timedSteps > 0 ? formatMs(stats.avgMs) : "—"}
      </td>
      <td
        className={`text-right tabular-nums ${
          deltaAvgMs === null || deltaAvgMs === 0
            ? "text-[var(--text-faint)]"
            : slower
              ? "text-[var(--danger)]"
              : "text-[var(--success)]"
        }`}
      >
        {deltaAvgMs === null ? "—" : formatDeltaMs(deltaAvgMs)}
      </td>
      <td className="text-right tabular-nums text-[var(--text-muted)]">
        {formatMs(stats.durationMs)}
      </td>
      <td>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-run-baseline={run.id}
            aria-pressed={isBaseline}
            onClick={onBaseline}
            title={isBaseline ? "Use no baseline" : "Flag steps slower than this run"}
            className={`h-[22px] rounded border px-1.5 text-[10px] ${
              isBaseline
                ? "border-[var(--accent)] text-[var(--accent)]"
                : "border-[var(--border-strong)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
            }`}
          >
            Baseline
          </button>
          <button
            type="button"
            onClick={onDelete}
            aria-label={`Delete run started ${formatRunTime(run.startedAt)}`}
            title="Delete this saved run"
            className="h-[22px] rounded border border-[var(--border-strong)] px-1.5 text-[10px] text-[var(--text-muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
          >
            Delete
          </button>
        </div>
      </td>
    </tr>
  );
}

/** Per-request diff between two saved runs; the earlier one is the baseline. */
function RunDiff({
  baseline,
  candidate,
  thresholds,
}: {
  baseline: RunRecord_Serialize;
  candidate: RunRecord_Serialize;
  thresholds: RegressionThresholds;
}) {
  const rows = useMemo(() => diffRows(baseline.steps, candidate.steps), [baseline, candidate]);
  const gate = useMemo(
    () =>
      summarizeRegression(
        baselineSteps(candidate),
        buildBaselineIndex(baselineSteps(baseline)),
        thresholds,
      ),
    [baseline, candidate, thresholds],
  );
  const notes = diffNotes(baseline, candidate);
  const deltaAvg = candidate.stats.avgMs - baseline.stats.avgMs;
  const label = (run: RunRecord_Serialize) =>
    `${run.label} · ${formatRunTime(run.startedAt)}`;

  return (
    <div data-run-diff className="shrink-0">
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="font-medium text-[var(--text)]">
          {label(baseline)} → {label(candidate)}
        </span>
        <Chip tone={deltaAvg > 0 ? "danger" : "success"}>
          avg {formatMs(baseline.stats.avgMs)} → {formatMs(candidate.stats.avgMs)} (
          {formatDeltaMs(deltaAvg)})
        </Chip>
        <Chip tone="muted">
          p95 {formatMs(baseline.stats.p95Ms)} → {formatMs(candidate.stats.p95Ms)}
        </Chip>
        <Chip tone={gate.regressed > 0 ? "danger" : gate.improved > 0 ? "success" : "muted"}>
          {gate.regressed} slower · {gate.improved} faster of {gate.comparable} comparable
        </Chip>
      </div>
      {notes.length > 0 ? (
        <p className="mt-1 text-[10px] text-[var(--warning)]">{notes.join(" · ")}</p>
      ) : null}
      <div className="mt-1 max-h-[30vh] overflow-auto rounded border border-[var(--border)]">
        <table className="w-full border-collapse text-[11px]">
          <thead className="sticky top-0 bg-[var(--surface-2)] text-[var(--text-muted)]">
            <tr className="[&>th]:h-[26px] [&>th]:px-2 [&>th]:text-left [&>th]:font-medium">
              <th>Request</th>
              <th className="w-28">Status</th>
              <th className="w-32 text-right">Time</th>
              <th className="w-20 text-right">Δ time</th>
              <th className="w-20">Tests</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <DiffRowView key={stepKey(row)} row={row} thresholds={thresholds} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type DiffRow = {
  requestId: string;
  iteration: number;
  name: string;
  method: string;
  before: RunStepRecord_Serialize | null;
  after: RunStepRecord_Serialize | null;
};

function DiffRowView({
  row,
  thresholds,
}: {
  row: DiffRow;
  thresholds: RegressionThresholds;
}) {
  const before = row.before;
  const after = row.after;
  const missing = !before || !after;
  const delta = before && after ? after.timeMs - before.timeMs : null;
  const broke = !missing && statusOf(before) !== statusOf(after);
  // The same gates as the live report: a failed baseline step measured retries, not service.
  const verdict =
    before && after && !failedStep(before)
      ? classifyStep(
          before.timeMs,
          { timeMs: after.timeMs, isFailure: failedStep(after) },
          thresholds,
        )
      : null;
  const regressed = verdict?.state === "regressed";
  const improved = verdict?.state === "improved";
  return (
    <tr
      data-diff-row={`${row.iteration}:${row.requestId}`}
      data-diff-regression={verdict?.state ?? ""}
      className={`[&>td]:border-t [&>td]:border-[var(--border)] [&>td]:px-2 [&>td]:py-1 ${
        broke || regressed ? "bg-[var(--danger)]/10" : ""
      }`}
    >
      <td className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 font-medium text-[var(--text-muted)]">{row.method}</span>
          <span className="min-w-0 truncate">{row.name}</span>
          {row.iteration > 1 ? (
            <span className="shrink-0 text-[10px] text-[var(--text-faint)]">
              #{row.iteration}
            </span>
          ) : null}
        </div>
      </td>
      <td className="tabular-nums">
        {missing ? (
          <span className="text-[var(--text-faint)]">
            {before ? "only in baseline" : "only in this run"}
          </span>
        ) : (
          <span className={broke ? "text-[var(--danger)]" : "text-[var(--text)]"}>
            {statusOf(before)} → {statusOf(after)}
          </span>
        )}
      </td>
      <td className="text-right tabular-nums text-[var(--text-muted)]">
        {before ? formatMs(before.timeMs) : "—"} → {after ? formatMs(after.timeMs) : "—"}
      </td>
      <td
        className={`text-right tabular-nums ${
          delta === null || delta === 0
            ? "text-[var(--text-faint)]"
            : regressed || broke
              ? "text-[var(--danger)]"
              : improved
                ? "text-[var(--success)]"
                : delta > 0
                  ? "text-[var(--warning)]"
                  : "text-[var(--success)]"
        }`}
      >
        {delta === null
          ? "—"
          : `${formatDeltaMs(delta)}${verdict && verdict.state !== "same" ? ` · ${verdict.deltaPct ?? 0}%` : ""}`}
      </td>
      <td className="tabular-nums text-[var(--text-muted)]">
        {testsOf(row.before)} → {testsOf(row.after)}
      </td>
    </tr>
  );
}

function statusOf(step: RunStepRecord_Serialize | null): string {
  if (!step) {
    return "—";
  }
  return step.error ? "error" : String(step.status ?? "—");
}

function testsOf(step: RunStepRecord_Serialize | null): string {
  if (!step) {
    return "—";
  }
  const total = step.passed + step.failed;
  return total === 0 ? "—" : `${step.passed}/${total}`;
}

/** Steps matched by request and iteration, in baseline order with additions after. */
function diffRows(
  before: RunStepRecord_Serialize[],
  after: RunStepRecord_Serialize[],
): DiffRow[] {
  const keys: string[] = [];
  const byKey = new Map<string, DiffRow>();
  const add = (step: RunStepRecord_Serialize, slot: "before" | "after") => {
    const key = `${step.iteration}:${step.requestId}`;
    const existing = byKey.get(key);
    if (existing) {
      existing[slot] = step;
      return;
    }
    const row: DiffRow = {
      requestId: step.requestId,
      iteration: step.iteration,
      name: step.name,
      method: step.method,
      before: slot === "before" ? step : null,
      after: slot === "after" ? step : null,
    };
    byKey.set(key, row);
    keys.push(key);
  };
  before.forEach((step) => add(step, "before"));
  after.forEach((step) => add(step, "after"));
  return keys
    .map((key) => byKey.get(key))
    .filter((row): row is DiffRow => Boolean(row));
}

/** The comparison is only as honest as the conditions, so say what changed. */
function diffNotes(
  baseline: RunRecord_Serialize,
  candidate: RunRecord_Serialize,
): string[] {
  const notes: string[] = [];
  if (baseline.environmentId !== candidate.environmentId) {
    notes.push("different environment");
  }
  const before = baseline.options;
  const after = candidate.options;
  // Records saved before the field existed store 0, which meant "one lane at a time".
  const changed: Array<[string, string | number | boolean, string | number | boolean]> = [
    ["iterations", before.iterations, after.iterations],
    ["delay", before.delayMs, after.delayMs],
    ["retries", before.retries, after.retries],
    ["parallel", before.concurrency || 1, after.concurrency || 1],
    ["stop on failure", before.stopOnFailure, after.stopOnFailure],
  ];
  for (const [name, left, right] of changed) {
    if (left !== right) {
      notes.push(`${name} ${left} → ${right}`);
    }
  }
  if (baseline.plan.planned !== candidate.plan.planned) {
    notes.push(`plan ${baseline.plan.planned} → ${candidate.plan.planned} steps`);
  }
  if (baseline.label !== candidate.label) {
    notes.push(`scope "${baseline.label}" → "${candidate.label}"`);
  }
  return notes;
}

function formatRunTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  const time = date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${date.toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
}

function formatDeltaMs(delta: number): string {
  const rounded = Math.round(delta);
  return `${rounded > 0 ? "+" : rounded < 0 ? "−" : "±"}${formatMs(Math.abs(rounded))}`;
}

function FolderRow({
  node,
  nodes,
  chosen,
  disabled,
  onToggle,
}: {
  node: PlanNode;
  nodes: PlanNode[];
  chosen: Set<string>;
  disabled: boolean;
  onToggle: (ids: string[], include: boolean) => void;
}) {
  const ids = useMemo(() => requestIdsUnder(nodes, node.id), [nodes, node.id]);
  const picked = ids.filter((id) => chosen.has(id)).length;
  return (
    <label
      className="flex h-[24px] cursor-pointer items-center gap-1.5 rounded text-[11px] font-medium text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
      style={{ paddingLeft: 4 + node.depth * 12 }}
    >
      <TriCheckbox
        checked={ids.length > 0 && picked === ids.length}
        indeterminate={picked > 0 && picked < ids.length}
        disabled={disabled || ids.length === 0}
        ariaLabel={`Toggle folder ${node.label}`}
        onChange={(include) => onToggle(ids, include)}
      />
      <span className="min-w-0 truncate">{node.label}</span>
      <span className="ml-auto shrink-0 text-[10px] text-[var(--text-faint)]">
        {picked}/{ids.length}
      </span>
    </label>
  );
}

function RequestRow({
  node,
  checked,
  disabled,
  onToggle,
}: {
  node: PlanNode;
  checked: boolean;
  disabled: boolean;
  onToggle: (include: boolean) => void;
}) {
  return (
    <label
      className={`flex h-[24px] items-center gap-1.5 rounded text-[11px] ${
        node.runnable
          ? "cursor-pointer text-[var(--text)] hover:bg-[var(--surface-2)]"
          : "text-[var(--text-faint)]"
      }`}
      style={{ paddingLeft: 4 + node.depth * 12 }}
      title={node.runnable ? undefined : "Only HTTP requests run in a collection"}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled || !node.runnable}
        onChange={(event) => onToggle(event.target.checked)}
        aria-label={`Run ${node.label}`}
        className="h-3 w-3 shrink-0 accent-[var(--accent)]"
      />
      <span className="shrink-0 font-mono text-[9px] font-bold text-[var(--text-muted)]">
        {node.runnable ? node.method : node.method || "—"}
      </span>
      <span className="min-w-0 truncate">{node.label}</span>
    </label>
  );
}

function TriCheckbox({
  checked,
  indeterminate,
  disabled,
  ariaLabel,
  onChange,
}: {
  checked: boolean;
  indeterminate: boolean;
  disabled: boolean;
  ariaLabel: string;
  onChange: (include: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(event) => onChange(event.target.checked)}
      className="h-3 w-3 shrink-0 accent-[var(--accent)]"
    />
  );
}

function PhaseChip({
  phase,
  summary,
}: {
  phase: string;
  summary: { total: number; failed: number };
}) {
  const tone =
    phase === "running" || phase === "paused"
      ? "text-[var(--warning)]"
      : summary.failed > 0
        ? "text-[var(--danger)]"
        : "text-[var(--success)]";
  const text =
    phase === "done"
      ? `${summary.total - summary.failed}/${summary.total} steps passed`
      : phase === "stopped"
        ? `stopped at ${summary.total} step${summary.total === 1 ? "" : "s"}`
        : phase === "paused"
          ? "paused"
          : `running · ${summary.total} step${summary.total === 1 ? "" : "s"} done`;
  return (
    <span className={`shrink-0 text-[11px] ${tone}`} data-runner-phase>
      {text}
    </span>
  );
}

function RunRowView({
  row,
  number,
  verdict,
  onReopen,
}: {
  row: RunRow;
  number: number;
  verdict?: RegressionVerdict;
  onReopen: () => void;
}) {
  const failed = rowFailed(row);
  const regressed = verdict?.state === "regressed";
  return (
    <tr
      data-runner-row={row.id}
      data-runner-regression={verdict?.state ?? ""}
      className={`[&>td]:border-t [&>td]:border-[var(--border)] [&>td]:px-2 [&>td]:py-1 ${
        failed || regressed ? "bg-[var(--danger)]/10" : ""
      }`}
      title={
        row.error?.message ??
        (regressed && verdict
          ? `${row.url} · ${formatMs(row.timeMs - verdict.deltaMs)} in the baseline (${formatDeltaMs(verdict.deltaMs)}, ${verdict.deltaPct ?? 0}%)`
          : row.url)
      }
    >
      <td className="tabular-nums text-[var(--text-faint)]">{number}</td>
      <td className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 font-medium text-[var(--text-muted)]">{row.method}</span>
          <span className="min-w-0 truncate">{row.name}</span>
          {row.attempts > 1 ? (
            <span className="shrink-0 text-[var(--text-faint)]">×{row.attempts}</span>
          ) : null}
        </div>
      </td>
      <td
        className={`tabular-nums ${
          row.error ? "text-[var(--danger)]" : "text-[var(--success)]"
        }`}
      >
        {row.error ? row.error.code : (row.status ?? "—")}
      </td>
      <td
        className={`text-right tabular-nums ${
          regressed
            ? "text-[var(--danger)]"
            : verdict?.state === "improved"
              ? "text-[var(--success)]"
              : "text-[var(--text-muted)]"
        }`}
      >
        {formatMs(row.timeMs)}
        {verdict && verdict.state !== "same" ? (
          <span className="ml-1 text-[10px]">{formatDeltaMs(verdict.deltaMs)}</span>
        ) : null}
      </td>
      <td className="text-right tabular-nums text-[var(--text-muted)]">
        {row.envelope || row.sizeBytes ? formatBytes(row.sizeBytes) : "—"}
      </td>
      <td className="tabular-nums">
        {row.passed + row.failed === 0 ? (
          <span className="text-[var(--text-faint)]">no tests</span>
        ) : (
          <span
            className={row.failed > 0 ? "text-[var(--danger)]" : "text-[var(--success)]"}
          >
            {row.passed}/{row.passed + row.failed}
          </span>
        )}
      </td>
      <td>
        <button
          type="button"
          onClick={onReopen}
          disabled={!row.envelope}
          title={row.envelope ? "Open this response in a tab" : "Response no longer held"}
          className="h-[22px] rounded border border-[var(--border-strong)] px-1.5 text-[10px] hover:bg-[var(--surface-2)] disabled:opacity-40"
        >
          View
        </button>
      </td>
    </tr>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex h-[26px] items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
      {label}
      <input
        type="number"
        aria-label={label}
        value={value}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (Number.isFinite(next)) {
            onChange(Math.min(max, Math.max(min, next)));
          }
        }}
        className="h-[26px] w-20 rounded border border-[var(--border)] bg-[var(--surface-2)] px-1.5 tabular-nums text-[var(--text)] disabled:opacity-60"
      />
    </label>
  );
}

/** The Save-path export affordance, shared by the live report and the saved-run table. */
function ExportPair({
  scope,
  label,
  disabled,
  getRecords,
}: {
  scope: "report" | "runs";
  label: string;
  disabled: boolean;
  getRecords: () => RunRecordExport[];
}) {
  const shape =
    "h-[22px] rounded border border-[var(--border-strong)] px-2 text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-40";
  return (
    <>
      <button
        type="button"
        data-export={`${scope}-csv`}
        onClick={() => void exportRuns(getRecords(), label, "csv")}
        disabled={disabled}
        title="Export one row per step as a spreadsheet"
        className={shape}
      >
        Export CSV
      </button>
      <button
        type="button"
        data-export={`${scope}-json`}
        onClick={() => void exportRuns(getRecords(), label, "json")}
        disabled={disabled}
        title="Export the full run records, metadata only"
        className={shape}
      >
        Export JSON
      </button>
    </>
  );
}

/** The figures a comparison reads: average, median and p95 over passing steps only. */
function TimingChip({ stats }: { stats: ReturnType<typeof statsFor> }) {
  if (stats.timedSteps === 0) {
    return <Chip tone="muted">no timing yet</Chip>;
  }
  return (
    <span
      data-runner-timing
      className="rounded border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 text-[var(--text-muted)]"
    >
      avg {formatMs(stats.avgMs)} · p50 {formatMs(stats.medianMs)} · p95{" "}
      {formatMs(stats.p95Ms)}
      {stats.failed > 0 ? ` · ${stats.failed} failed excluded` : ""}
    </span>
  );
}

function Chip({
  tone,
  children,
}: {
  tone: "muted" | "success" | "danger";
  children: ReactNode;
}) {
  const color =
    tone === "success"
      ? "text-[var(--success)]"
      : tone === "danger"
        ? "text-[var(--danger)]"
        : "text-[var(--text-muted)]";
  return (
    <span
      className={`rounded border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 ${color}`}
    >
      {children}
    </span>
  );
}
