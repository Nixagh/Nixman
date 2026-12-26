import {
  ChevronDown,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Download,
  Eye,
  Filter,
  Loader2,
  RefreshCw,
  Search,
  Variable,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { formatBytes, formatMs, prettyBody } from "@/lib/format";
import { saveResponseBody } from "@/lib/ipc/http";
import { filterJson } from "@/lib/jsonFilter";
import { suggestVariableName } from "@/lib/jsonTree";
import { responsePreviewKind } from "@/lib/responsePreview";
import { streamKindForMime } from "@/lib/stream";
import { responseFileName } from "@/lib/responseFileName";
import { resolveSavePath } from "@/lib/savePaths";
import { useLayoutStore } from "@/stores/layout";
import { useLibraryStore } from "@/stores/library";
import { useActiveTab, useRequestStore } from "@/stores/request";
import { useToastStore } from "@/stores/toast";

import { CodeViewer, type CodeViewerHandle } from "./CodeViewer";
import { JsonFilterInput } from "./JsonFilterInput";
import { JsonTree } from "./JsonTree";
import { StreamView } from "./StreamView";
import { VisualPreview } from "./VisualPreview";

type Panel = "body" | "headers" | "cookies" | "tests" | "console";
type View = "pretty" | "raw" | "preview" | "tree" | "events";

export function ResponsePane({
  onSetVariable,
}: {
  /** Opens the variable dialog prefilled with a value taken from the response. */
  onSetVariable?: (name: string, value: string) => void;
}) {
  const tab = useActiveTab();
  const response = tab?.response;
  const collapsed = tab?.responseCollapsed ?? false;
  const toggleCollapsed = useRequestStore(
    (state) => state.toggleResponseCollapsed,
  );
  const send = useRequestStore((state) => state.send);
  const loadFullBody = useRequestStore((state) => state.loadFullBody);
  const setResponseFilter = useRequestStore((state) => state.setResponseFilter);
  const responseRatio = useLayoutStore((state) => state.responseRatio);
  const responseResizing = useLayoutStore((state) => state.responseResizing);
  const settings = useLibraryStore((state) => state.settings);
  const [selectedPanel, setSelectedPanel] = useState<Panel>("body");
  const [view, setView] = useState<View>("pretty");
  const viewerRef = useRef<CodeViewerHandle>(null);
  const streamKind =
    response?.streamKind ?? streamKindForMime(response?.envelope?.body.mime ?? null);
  const streamKey = `${response?.envelope?.requestId ?? ""}:${response?.startedAt ?? ""}`;
  const autoStreamed = useRef<string | null>(null);

  // A stream should land on the frame list instead of dropping back to the text
  // view once it finishes, but only the first time per response.
  useEffect(() => {
    if (streamKind && autoStreamed.current !== streamKey) {
      autoStreamed.current = streamKey;
      setView("events");
    }
  }, [streamKind, streamKey]);

  if (!tab || !response) {
    return null;
  }

  const jsonFilter = tab.responseFilter;

  const envelope = response.envelope;
  const isHistory = response.source === "history";
  const scriptTests = response.scriptTests;
  const scriptErrors = response.scriptErrors;
  const scriptConsole = response.scriptConsole;
  const panels: Panel[] = isHistory ? ["body"] : ["body", "headers", "cookies"];
  if (scriptTests.length > 0 || scriptErrors.length > 0) {
    panels.push("tests");
  }
  if (scriptConsole.length > 0) {
    panels.push("console");
  }
  const panel: Panel = panels.includes(selectedPanel) ? selectedPanel : "body";
  const failedTests = scriptTests.filter((test) => !test.passed).length;
  const testSources = [...new Set(scriptTests.map((test) => test.source))];

  const rawText = response.fullBody?.text ?? envelope?.body.previewText ?? "";
  const previewKind = responsePreviewKind(envelope?.body.mime ?? null);
  const canPreview = Boolean(previewKind) && (!isHistory || previewKind === "html");
  const jsonBody =
    envelope?.body.kind === "text" && isJsonBody(rawText, envelope?.body.mime ?? null);
  // Once the body is complete it is authoritative; the live buffer may have been capped.
  const streamText = response.phase === "success" ? rawText : response.streamText;
  // Only a view the current body cannot show falls back, so pretty, raw and the
  // preview-only choices keep working independently.
  const activeView: View =
    (view === "preview" && !canPreview) ||
    (view === "tree" && !jsonBody) ||
    (view === "events" && !streamKind)
      ? "pretty"
      : view;
  const baseViews: View[] =
    jsonBody && onSetVariable ? ["pretty", "tree", "raw"] : ["pretty", "raw"];
  const textViews: View[] = streamKind ? [...baseViews, "events"] : baseViews;
  const availableViews: View[] =
    envelope?.body.kind === "text"
      ? canPreview
        ? [...textViews, "preview"]
        : textViews
      : canPreview
        ? ["preview"]
        : [];
  const displayText =
    activeView === "pretty" ? prettyBody(rawText, envelope?.body.mime ?? null) : rawText;
  const filterResult =
    jsonBody && (activeView === "pretty" || activeView === "tree") && jsonFilter.trim()
      ? filterJson(rawText, jsonFilter)
      : null;
  const viewerText =
    filterResult?.ok === true ? filterResult.text : displayText;
  const canLoadFull =
    !isHistory &&
    response.bodyCached === true &&
    envelope?.body.kind === "text" &&
    activeView !== "preview" &&
    envelope.body.sizeBytes > envelope.body.previewBytes &&
    response.fullBody === null;

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      useToastStore.getState().push("Copied to clipboard", "success");
    } catch {
      useToastStore.getState().push("Could not copy to clipboard", "error");
    }
  };

  const saveBody = async () => {
    if (!envelope || isHistory || response.bodyCached !== true) {
      return;
    }
    const path = await resolveSavePath(
      settings,
      "Save response body",
      responseFileName(envelope.finalUrl, envelope.body.mime),
    );
    if (!path) {
      return;
    }
    try {
      await saveResponseBody(envelope.requestId, path);
      useToastStore.getState().push("Response saved", "success");
    } catch (error) {
      useToastStore
        .getState()
        .push(error instanceof Error ? error.message : String(error), "error");
    }
  };

  return (
    <section
      data-request-id={isHistory ? undefined : (envelope?.requestId ?? undefined)}
      style={
        collapsed
          ? undefined
          : { height: `${Math.round(responseRatio * 100)}%` }
      }
      className={`flex shrink-0 flex-col border-t border-[var(--border)] bg-[var(--surface)] ${
        responseResizing ? "" : "transition-[height] duration-[var(--motion-pane)] ease-[var(--ease-out)]"
      } ${collapsed ? "h-[var(--compact-height)]" : "min-h-[180px]"}`}
    >
      <header className="flex h-[var(--compact-height)] shrink-0 items-center gap-1.5 overflow-hidden border-b border-[var(--border)] px-2">
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-label={collapsed ? "Expand response" : "Collapse response"}
          title={collapsed ? "Expand response" : "Collapse response"}
          className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
        >
          {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
        <span className="text-[11px] font-medium">Response</span>
        {isHistory ? (
          <span className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[9px] text-[var(--text-faint)]">
            History preview
          </span>
        ) : null}

        <div
          className="ml-1 flex min-w-0 items-center gap-1.5 truncate text-[10px] text-[var(--text-muted)]"
          aria-live="polite"
        >
          {response.phase === "loading" ? (
            <>
              <Loader2 size={11} className="animate-spin text-[var(--accent)]" />
              <span className="truncate">
                {response.status
                  ? `${response.status} ${response.statusText}`
                  : "Waiting for headers…"}
              </span>
              <span>· {formatMs(response.elapsedMs)}</span>
              {response.downloadedBytes > 0 ? (
                <span>· {formatBytes(response.downloadedBytes)}</span>
              ) : null}
            </>
          ) : response.phase === "success" && envelope ? (
            <>
              <StatusPill status={envelope.status} text={envelope.statusText} />
              <span>· {formatMs(envelope.timings.totalMs)}</span>
              <span>· {formatBytes(envelope.body.sizeBytes)}</span>
              <span className="hidden lg:inline">
                · TTFB {isHistory ? "—" : formatMs(envelope.timings.ttfbMs)}
              </span>
            </>
          ) : response.phase === "error" && response.error ? (
            <span
              className={
                response.error.code === "CANCELLED"
                  ? "text-[var(--warning)]"
                  : "text-[var(--danger)]"
              }
            >
              {response.error.code === "CANCELLED"
                ? "Request cancelled"
                : "Request failed"}
            </span>
          ) : (
            <span>Idle</span>
          )}
        </div>
      </header>

      {collapsed ? null : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {response.phase === "idle" ? (
            <div className="flex flex-1 items-center justify-center text-[11px] text-[var(--text-faint)]">
              Send a request to see the response
            </div>
          ) : null}

          {response.phase === "loading" ? (
            streamKind ? (
              <StreamView
                kind={streamKind}
                text={response.streamText}
                live
                truncated={response.streamTruncated}
              />
            ) : (
              <div className="flex flex-1 flex-col gap-2 p-4">
                <div className="h-3 w-2/3 animate-pulse rounded bg-[var(--surface-2)]" />
                <div className="h-3 w-1/2 animate-pulse rounded bg-[var(--surface-2)]" />
                <div className="h-3 w-3/4 animate-pulse rounded bg-[var(--surface-2)]" />
                <div className="h-3 w-1/3 animate-pulse rounded bg-[var(--surface-2)]" />
                <p className="mt-2 text-[10px] text-[var(--text-faint)]">
                  {response.status
                    ? "Headers received, downloading body…"
                    : "Waiting for the server…"}
                </p>
              </div>
            )
          ) : null}

          {response.phase === "error" && response.error ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="shrink-0 p-3">
                <div
                  className={`rounded-md border p-3 ${
                    response.error.code === "CANCELLED"
                      ? "border-[var(--warning)]/40 bg-[var(--warning)]/10"
                      : "border-[var(--danger)]/40 bg-[var(--danger)]/10"
                  }`}
                >
                  <div className="font-mono text-[10px] font-semibold tracking-wide text-[var(--text-muted)]">
                    {response.error.code}
                  </div>
                  <p className="mt-1 text-[12px] leading-5 text-[var(--text)]">
                    {response.error.message}
                  </p>
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void send()}
                      className="flex h-[26px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] px-2 text-[11px] text-[var(--text)] hover:bg-[var(--surface-2)]"
                    >
                      <RefreshCw size={11} />
                      Retry
                    </button>
                    {response.error.retryable ? (
                      <span className="text-[10px] text-[var(--text-faint)]">
                        Safe to retry
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
              {streamKind && response.streamText ? (
                <StreamView
                  kind={streamKind}
                  text={response.streamText}
                  live={false}
                  truncated={response.streamTruncated}
                />
              ) : null}
            </div>
          ) : null}

          {response.phase === "success" && envelope ? (
            <>
              <div className="flex h-[30px] shrink-0 items-center gap-1 border-b border-[var(--border)] px-2">
                {panels.map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setSelectedPanel(value)}
                    aria-label={`Response tab ${value}`}
                    className={`flex h-[22px] items-center rounded px-2 text-[10px] capitalize transition-colors ${
                      panel === value
                        ? "bg-[var(--surface-2)] text-[var(--text)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text)]"
                    }`}
                  >
                    {value}
                    {value === "headers" ? (
                      <span className="ml-1 text-[var(--text-faint)]">
                        {envelope.headers.length}
                      </span>
                    ) : null}
                    {value === "cookies" && envelope.cookies.length > 0 ? (
                      <span className="ml-1 text-[var(--text-faint)]">
                        {envelope.cookies.length}
                      </span>
                    ) : null}
                    {value === "tests" ? (
                      <span
                        className={`ml-1 ${
                          failedTests > 0 || scriptErrors.length > 0
                            ? "text-[var(--danger)]"
                            : "text-[var(--success)]"
                        }`}
                      >
                        {scriptTests.length - failedTests}/{scriptTests.length}
                      </span>
                    ) : null}
                    {value === "console" ? (
                      <span className="ml-1 text-[var(--text-faint)]">
                        {scriptConsole.length}
                      </span>
                    ) : null}
                  </button>
                ))}

                <div className="flex-1" />

                {panel === "body" && availableViews.length > 0 ? (
                  <>
                    {availableViews.map((value) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setView(value)}
                        className={`flex h-[22px] items-center gap-1 rounded px-2 text-[10px] capitalize ${
                          activeView === value
                            ? "bg-[var(--surface-2)] text-[var(--text)]"
                            : "text-[var(--text-muted)] hover:text-[var(--text)]"
                        }`}
                      >
                        {value === "preview" ? <Eye size={11} /> : null}
                        {value}
                      </button>
                    ))}
                    {envelope.body.kind === "text" &&
                    activeView !== "preview" &&
                    activeView !== "events" ? (
                      <>
                        {activeView !== "tree" ? (
                          <>
                            <button
                              type="button"
                              onClick={() => viewerRef.current?.openSearch()}
                              aria-label="Find in response body"
                              title="Find in response body (Ctrl+F)"
                              className="flex h-[22px] w-[22px] items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                            >
                              <Search size={11} />
                            </button>
                            {jsonBody ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => viewerRef.current?.foldAll()}
                                  aria-label="Fold all JSON"
                                  title="Fold all JSON"
                                  className="flex h-[22px] w-[22px] items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                                >
                                  <ChevronsDownUp size={11} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => viewerRef.current?.unfoldAll()}
                                  aria-label="Unfold all JSON"
                                  title="Unfold all JSON"
                                  className="flex h-[22px] w-[22px] items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                                >
                                  <ChevronsUpDown size={11} />
                                </button>
                              </>
                            ) : null}
                          </>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => void copy(viewerText)}
                          className="flex h-[22px] items-center gap-1 rounded px-2 text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                        >
                          <Copy size={11} />
                          Copy
                        </button>
                      </>
                    ) : null}
                  </>
                ) : null}

                {panel === "headers" ? (
                  <button
                    type="button"
                    onClick={() =>
                      void copy(
                        envelope.headers
                          .map((header) => `${header.key}: ${header.value}`)
                          .join("\n"),
                      )
                    }
                    className="flex h-[22px] items-center gap-1 rounded px-2 text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  >
                    <Copy size={11} />
                    Copy all
                  </button>
                ) : null}

                {panel === "cookies" ? (
                  <button
                    type="button"
                    onClick={() =>
                      void copy(
                        envelope.cookies.map((cookie) => cookie.raw).join("\n"),
                      )
                    }
                    className="flex h-[22px] items-center gap-1 rounded px-2 text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  >
                    <Copy size={11} />
                    Copy all
                  </button>
                ) : null}

                {panel === "tests" ? (
                  <button
                    type="button"
                    onClick={() =>
                      void copy(
                        JSON.stringify(
                          {
                            tests: scriptTests,
                            errors: scriptErrors,
                            durationMs: response.scriptDurationMs,
                          },
                          null,
                          2,
                        ),
                      )
                    }
                    className="flex h-[22px] items-center gap-1 rounded px-2 text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  >
                    <Copy size={11} />
                    Copy report
                  </button>
                ) : null}

                {panel === "console" ? (
                  <button
                    type="button"
                    onClick={() =>
                      void copy(
                        scriptConsole
                          .map(
                            (entry) =>
                              `[${entry.level}] (${entry.source}) ${entry.message}`,
                          )
                          .join("\n"),
                      )
                    }
                    className="flex h-[22px] items-center gap-1 rounded px-2 text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  >
                    <Copy size={11} />
                    Copy all
                  </button>
                ) : null}

                {panel === "body" && canLoadFull ? (
                  <button
                    type="button"
                    onClick={() => void loadFullBody()}
                    disabled={response.loadingFullBody}
                    className="flex h-[22px] items-center gap-1 rounded border border-[var(--border)] px-2 text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-60"
                  >
                    {response.loadingFullBody ? (
                      <Loader2 size={10} className="animate-spin" />
                    ) : null}
                    {response.loadingFullBody ? "Loading…" : "Load full body"}
                  </button>
                ) : null}

                {!isHistory ? (
                  <button
                    type="button"
                    onClick={() => void saveBody()}
                    title="Save response body"
                    aria-label="Save response body"
                    className="flex h-[22px] items-center gap-1 rounded border border-[var(--border)] px-2 text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  >
                    <Download size={11} />
                    Save
                  </button>
                ) : null}
              </div>

              {panel === "body" ? (
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                  {envelope.body.truncated ? (
                    <div className="border-b border-[var(--warning)]/30 bg-[var(--warning)]/10 px-3 py-1.5 text-[10px] text-[var(--warning)]">
                      Response exceeded the size limit and was truncated.
                    </div>
                  ) : null}
                  {response.fullBody?.truncated ? (
                    <div className="border-b border-[var(--warning)]/30 bg-[var(--warning)]/10 px-3 py-1.5 text-[10px] text-[var(--warning)]">
                      Loaded body is truncated at the configured limit.
                    </div>
                  ) : null}

                  {activeView === "events" && streamKind ? (
                    <StreamView
                      kind={streamKind}
                      text={streamText}
                      live={false}
                      truncated={response.streamTruncated}
                    />
                  ) : activeView === "preview" && canPreview ? (
                    <VisualPreview
                      key={`${envelope.requestId}:${previewKind ?? "none"}`}
                      requestId={envelope.requestId}
                      mime={envelope.body.mime}
                      charset={envelope.body.charset}
                      sizeBytes={envelope.body.sizeBytes}
                      historyText={isHistory ? rawText : null}
                      isHistory={isHistory}
                    />
                  ) : envelope.body.kind === "text" ? (
                    <>
                      {jsonBody && (activeView === "pretty" || activeView === "tree") ? (
                        <div className="relative border-b border-[var(--border)] px-3 py-1.5">
                          <div className="flex items-center gap-2">
                            <Filter
                              size={11}
                              className="shrink-0 text-[var(--text-faint)]"
                            />
                            <JsonFilterInput
                              source={rawText}
                              value={jsonFilter}
                              onChange={setResponseFilter}
                            />
                            {jsonFilter ? (
                              <button
                                type="button"
                                onClick={() => setResponseFilter("")}
                                aria-label="Clear JSON filter"
                                className="flex h-[24px] w-[24px] items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                              >
                                <X size={11} />
                              </button>
                            ) : null}
                          </div>
                          {filterResult && !filterResult.ok ? (
                            <p
                              aria-live="polite"
                              className="absolute left-3 right-3 top-full z-20 mt-1 rounded border border-[var(--danger)]/30 bg-[var(--danger)]/10 px-2 py-1 text-[10px] leading-4 text-[var(--danger)] shadow-sm"
                            >
                              {filterResult.error}
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                      {activeView === "tree" && jsonBody && onSetVariable ? (
                        <JsonTree
                          source={rawText}
                          filter={jsonFilter}
                          onSetVariable={onSetVariable}
                          className="min-h-0 flex-1"
                        />
                      ) : (
                        <CodeViewer
                          key={`${envelope.requestId}:${activeView}:${jsonBody}`}
                          ref={viewerRef}
                          value={viewerText}
                          language={jsonBody ? "json" : "text"}
                          ariaLabel="Response body"
                          className="min-h-0 flex-1"
                        />
                      )}
                    </>
                  ) : envelope.body.kind === "empty" ? (
                    <div className="flex flex-1 items-center justify-center text-[11px] text-[var(--text-faint)]">
                      Empty response body
                    </div>
                  ) : (
                    <div className="flex flex-1 items-center justify-center px-6 text-center text-[11px] text-[var(--text-faint)]">
                      Binary response · {formatBytes(envelope.body.sizeBytes)}.
                      {isHistory
                        ? " Body bytes were not retained in history."
                        : " Use Save to export the exact bytes."}
                    </div>
                  )}
                </div>
              ) : panel === "cookies" ? (
                <div className="min-h-0 flex-1 overflow-auto">
                  {envelope.cookies.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-[11px] text-[var(--text-faint)]">
                      This response did not set any cookies.
                    </div>
                  ) : (
                    envelope.cookies.map((cookie, index) => (
                      <div
                        key={`${cookie.name}-${index}`}
                        className="group grid grid-cols-[minmax(110px,0.8fr)_minmax(0,1.4fr)] gap-3 border-b border-[var(--border)] px-3 py-1.5 last:border-b-0 hover:bg-[var(--surface-2)]"
                      >
                        <div className="min-w-0">
                          <div className="selectable truncate font-mono text-[10px] text-[var(--text)]">
                            {cookie.name || "(invalid)"}
                          </div>
                          <div className="truncate text-[9px] text-[var(--text-faint)]">
                            {[cookie.domain, cookie.path]
                              .filter(Boolean)
                              .join(" · ") || "response cookie"}
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-start gap-1">
                            <div className="selectable min-w-0 flex-1 break-all font-mono text-[10px] text-[var(--text-muted)]">
                              {cookie.value}
                            </div>
                            {onSetVariable && cookie.name ? (
                              <button
                                type="button"
                                onClick={() =>
                                  onSetVariable(suggestVariableName([cookie.name]), cookie.value)
                                }
                                aria-label={`Set ${cookie.name} as variable`}
                                title="Set as variable"
                                className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-faint)] opacity-0 hover:bg-[var(--surface)] hover:text-[var(--text)] focus-visible:opacity-100 group-hover:opacity-100"
                              >
                                <Variable size={12} />
                              </button>
                            ) : null}
                          </div>
                          <div className="mt-0.5 flex flex-wrap gap-1.5 text-[9px] text-[var(--text-faint)]">
                            {cookie.secure ? <span>Secure</span> : null}
                            {cookie.httpOnly ? <span>HttpOnly</span> : null}
                            {cookie.sameSite ? (
                              <span>SameSite={cookie.sameSite}</span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              ) : panel === "tests" ? (
                <div className="min-h-0 flex-1 overflow-auto">
                  <div className="flex flex-wrap items-center gap-3 border-b border-[var(--border)] px-3 py-2 text-[10px]">
                    <span className="text-[var(--success)]">
                      {scriptTests.length - failedTests} passed
                    </span>
                    <span
                      className={
                        failedTests > 0
                          ? "text-[var(--danger)]"
                          : "text-[var(--text-faint)]"
                      }
                    >
                      {failedTests} failed
                    </span>
                    <span className="text-[var(--text-faint)]">
                      {scriptTests.length} total ·{" "}
                      {response.scriptDurationMs ?? 0} ms scripts
                    </span>
                  </div>

                  {scriptErrors.length > 0 ? (
                    <div className="border-b border-[var(--danger)]/30 bg-[var(--danger)]/10 px-3 py-2">
                      <div className="text-[9px] font-semibold uppercase tracking-[0.06em] text-[var(--danger)]">
                        Script errors
                      </div>
                      {scriptErrors.map((error, index) => (
                        <div
                          key={`${error.source}-${index}`}
                          className="mt-1 text-[10px] leading-4 text-[var(--danger)]"
                        >
                          <span className="font-mono text-[9px]">
                            [{error.source}]
                          </span>{" "}
                          {error.message}
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {scriptTests.length === 0 ? (
                    <div className="p-3 text-[10px] text-[var(--text-faint)]">
                      No pm.test results were recorded.
                    </div>
                  ) : (
                    testSources.map((source) => (
                      <div key={source}>
                        <div className="bg-[var(--surface-2)]/50 px-3 py-1 text-[9px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
                          {source}
                        </div>
                        {scriptTests
                          .filter((test) => test.source === source)
                          .map((test, index) => (
                            <div
                              key={`${test.name}-${index}`}
                              className="border-b border-[var(--border)] px-3 py-1.5 last:border-b-0"
                            >
                              <div className="flex items-center gap-2">
                                <span
                                  className={`font-mono text-[9px] font-bold ${
                                    test.passed
                                      ? "text-[var(--success)]"
                                      : "text-[var(--danger)]"
                                  }`}
                                >
                                  {test.passed ? "PASS" : "FAIL"}
                                </span>
                                <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text)]">
                                  {test.name}
                                </span>
                                <span className="text-[9px] text-[var(--text-faint)]">
                                  {test.durationMs} ms
                                </span>
                              </div>
                              {test.errorMessage ? (
                                <p className="mt-0.5 break-words text-[10px] leading-4 text-[var(--danger)]">
                                  {test.errorMessage}
                                </p>
                              ) : null}
                            </div>
                          ))}
                      </div>
                    ))
                  )}
                </div>
              ) : panel === "console" ? (
                <div className="min-h-0 flex-1 overflow-auto">
                  {scriptConsole.map((entry, index) => (
                    <div
                      key={`${entry.source}-${index}`}
                      className="grid grid-cols-[52px_minmax(90px,0.6fr)_minmax(0,1.4fr)] gap-2 border-b border-[var(--border)] px-3 py-1.5 last:border-b-0"
                    >
                      <span
                        className={`font-mono text-[9px] font-semibold uppercase ${
                          entry.level === "error"
                            ? "text-[var(--danger)]"
                            : entry.level === "warn"
                              ? "text-[var(--warning)]"
                              : "text-[var(--text-faint)]"
                        }`}
                      >
                        {entry.level}
                      </span>
                      <span className="truncate font-mono text-[9px] text-[var(--text-faint)]">
                        {entry.source}
                      </span>
                      <span className="selectable whitespace-pre-wrap break-words font-mono text-[10px] text-[var(--text-muted)]">
                        {entry.message}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="min-h-0 flex-1 overflow-auto">
                  {envelope.headers.map((header, index) => (
                    <div
                      key={`${header.key}-${index}`}
                      className="grid grid-cols-[minmax(120px,0.8fr)_minmax(0,1.4fr)] gap-3 border-b border-[var(--border)] px-3 py-1.5 last:border-b-0"
                    >
                      <span className="selectable truncate font-mono text-[10px] text-[var(--text-muted)]">
                        {header.key}
                      </span>
                      <span className="selectable break-all font-mono text-[10px] text-[var(--text)]">
                        {header.value}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null}
        </div>
      )}
    </section>
  );
}

function isJsonBody(text: string, mime: string | null): boolean {
  if ((mime ?? "").toLowerCase().includes("json")) {
    return true;
  }
  const trimmed = text.trimStart();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return false;
  }
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function StatusPill({ status, text }: { status: number; text: string }) {  const tone =
    status >= 500
      ? "border-[var(--danger)]/40 bg-[var(--danger)]/10 text-[var(--danger)]"
      : status >= 400
        ? "border-[var(--warning)]/40 bg-[var(--warning)]/10 text-[var(--warning)]"
        : status >= 300
          ? "border-[var(--accent)]/40 bg-[var(--accent)]/10 text-[var(--accent)]"
          : "border-[var(--success)]/40 bg-[var(--success)]/10 text-[var(--success)]";

  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-[9px] ${tone}`}>
      <span className="font-semibold">{status}</span>
      <span className="truncate">{text}</span>
    </span>
  );
}
