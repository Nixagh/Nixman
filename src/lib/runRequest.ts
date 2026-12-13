import { authToPayload, resolveEffectiveAuth } from "./auth";
import { bodyFromDraft, findCollection, folderChainForRequest } from "./collection";
import { newId } from "./id";
import { isTauriRuntime } from "./ipc/commands";
import { normalizeIpcError } from "./ipc/errors";
import {
  createRequestChannel,
  getResponseBodyText,
  sendHttpRequest,
} from "./ipc/http";
import { runScriptPhase } from "./ipc/script";
import { networkOptionsForRequest } from "./requestSettings";
import {
  applyScriptScopes,
  buildScriptRequest,
  buildScriptResponse,
  buildScriptScopes,
  resolveScriptVariableEntries,
  scriptSourcesForPhase,
  scriptVariables,
} from "./scripting";
import { useLibraryStore } from "@/stores/library";
import type {
  HttpEvent,
  IpcError,
  RequestSpec_Deserialize,
  ResponseEnvelope_Serialize,
  ScriptConsoleEntry,
  ScriptError,
  ScriptRequest_Serialize,
  ScriptTestResult_Serialize,
} from "./ipc/bindings";
import type { Draft } from "./requestTypes";
import {
  buildUrlWithParams,
  normalizeUrl,
  parseQueryParams,
  stripQuery,
} from "./url";
import { mergeVariables, toHeaderEntries } from "./variables";

/** The request one send is built from, whether it lives in a tab or in a collection. */
export type RunSubject = {
  name: string;
  collectionId: string | null;
  requestId: string | null;
  draft: Draft;
};

export type RunHooks = {
  /** Fires once the spec exists and the request is about to leave the app. */
  onSending?: (info: { requestId: string; startedAt: number }) => void;
  onEvent?: (event: HttpEvent) => void;
  onScriptError?: (phase: "preRequest" | "test", message: string) => void;
};

export type RunResult = {
  requestId: string;
  startedAt: number;
  /** True when nothing went out, so callers can drop any partial response view. */
  beforeSend: boolean;
  envelope: ResponseEnvelope_Serialize | null;
  error: IpcError | null;
  scriptTests: ScriptTestResult_Serialize[];
  scriptConsole: ScriptConsoleEntry[];
  scriptErrors: ScriptError[];
  scriptDurationMs: number;
};

/** Variables visible to a subject, in Postman precedence order. */
export function variablesForSubject(
  subject: RunSubject,
): ReturnType<typeof mergeVariables> {
  const library = useLibraryStore.getState();
  const collection = findCollection(library.collections, subject.collectionId);
  const folders = collection
    ? folderChainForRequest(collection, subject.requestId).map((folder) => ({
        id: folder.id,
        name: folder.name,
        variables: folder.variables,
      }))
    : [];
  const environment =
    library.environments.find(
      (value) => value.id === library.activeEnvironmentId,
    ) ?? null;

  return mergeVariables({
    globals: library.globals,
    collection: collection?.variables ?? [],
    folders,
    environment: environment?.values ?? [],
  });
}

/**
 * Sends one request through the path the manual Send button uses: scope
 * resolution, pre-request scripts, the IPC send, then test scripts. Callers own
 * presentation through `hooks`, so the collection runner inherits auth
 * inheritance, per-scope variables and scripts instead of duplicating them.
 */
export async function runRequest(input: {
  subject: RunSubject;
  hooks?: RunHooks;
}): Promise<RunResult> {
  const { subject, hooks } = input;
  const requestId = newId();
  const startedAt = Date.now();
  const scriptTests: ScriptTestResult_Serialize[] = [];
  const scriptConsole: ScriptConsoleEntry[] = [];
  const scriptErrors: ScriptError[] = [];
  let scriptDurationMs = 0;

  const failure = (
    error: IpcError,
    beforeSend: boolean,
  ): RunResult => ({
    requestId,
    startedAt,
    beforeSend,
    envelope: null,
    error,
    scriptTests,
    scriptConsole,
    scriptErrors,
    scriptDurationMs,
  });

  const normalized = normalizeUrl(subject.draft.url);
  if (!normalized) {
    return failure(
      { code: "VALIDATION", message: "Enter a URL before sending", retryable: false },
      true,
    );
  }
  if (!isTauriRuntime()) {
    return failure(
      {
        code: "RUNTIME",
        message: "Run the desktop app (npm run tauri dev) to send requests",
        retryable: false,
      },
      true,
    );
  }

  const library = useLibraryStore.getState();
  const collection = findCollection(library.collections, subject.collectionId);
  const folders = collection ? folderChainForRequest(collection, subject.requestId) : [];
  const environment =
    library.environments.find(
      (value) => value.id === library.activeEnvironmentId,
    ) ?? null;
  const effectiveAuth = resolveEffectiveAuth({
    requestAuth: subject.draft.auth,
    folders,
    collection,
  });
  const network = networkOptionsForRequest(subject.draft.settings, library.settings);
  const baseVariables = variablesForSubject(subject);
  const scriptsEnabled = library.settings?.scriptsEnabled !== false;
  const scriptTimeoutMs = Math.min(
    30_000,
    Math.max(500, library.settings?.scriptTimeoutMs ?? 5_000),
  );
  const allowSendRequest =
    library.settings?.allowSendRequestInScripts ?? true;

  let scopes = buildScriptScopes({
    collection,
    environment,
    globals: library.globals,
    merged: baseVariables,
  });
  let variableEntries = toHeaderEntries(baseVariables);
  let redactValues = baseVariables
    .filter((variable) => variable.secret && variable.value.trim() !== "")
    .map((variable) => variable.value);
  let scriptedRequest: ScriptRequest_Serialize | null = null;

  if (scriptsEnabled) {
    const sources = scriptSourcesForPhase({
      phase: "preRequest",
      collection,
      folders,
      draft: subject.draft,
    });
    if (sources.length > 0) {
      try {
        const scriptRequest = buildScriptRequest({
          draft: subject.draft,
          collection,
          folders,
        });
        scriptRequest.url = buildUrlWithParams(normalized, subject.draft.params);
        const result = await runScriptPhase(
          {
            phase: "preRequest",
            scripts: sources,
            request: scriptRequest,
            response: null,
            scopes,
            timeoutMs: scriptTimeoutMs,
            allowSendRequest,
          },
          network,
        );
        applyScriptScopes(result.scopes, {
          collectionId: subject.collectionId,
          environmentId: library.activeEnvironmentId,
        });
        scopes = result.scopes;
        scriptedRequest = result.request;
        const refreshedVariables = variablesForSubject(subject);
        variableEntries = resolveScriptVariableEntries(
          baseVariables,
          refreshedVariables,
          scriptVariables(result.scopes),
        );
        const secretKeys = new Set(
          refreshedVariables
            .filter((variable) => variable.secret)
            .map((variable) => variable.key),
        );
        redactValues = variableEntries
          .filter(
            (variable) =>
              secretKeys.has(variable.key) && variable.value.trim() !== "",
          )
          .map((variable) => variable.value);
        scriptTests.push(...result.tests);
        scriptConsole.push(...result.console);
        scriptErrors.push(...result.errors);
        scriptDurationMs = result.durationMs;
      } catch (caught) {
        const message = normalizeIpcError(caught).message;
        scriptErrors.push({ source: "engine", message });
        hooks?.onScriptError?.("preRequest", message);
      }
    }
  }

  const scriptedUrl = scriptedRequest
    ? normalizeUrl(scriptedRequest.url) ?? scriptedRequest.url
    : normalized;
  const spec: RequestSpec_Deserialize = {
    method: scriptedRequest?.method ?? subject.draft.method,
    url: stripQuery(scriptedUrl),
    query: scriptedRequest
      ? parseQueryParams(scriptedUrl).map((row) => ({
          key: row.key.trim(),
          value: row.value,
          enabled: true,
        }))
      : subject.draft.params
          .filter((row) => row.enabled && row.key.trim() !== "")
          .map((row) => ({
            key: row.key.trim(),
            value: row.value,
            enabled: true,
          })),
    headers: scriptedRequest
      ? scriptedRequest.headers.map((header) => ({
          key: header.key,
          value: header.value,
          enabled: true,
        }))
      : subject.draft.headers
          .filter((row) => row.enabled && row.key.trim() !== "")
          .map((row) => ({
            key: row.key.trim(),
            value: row.value,
            enabled: true,
          })),
    body: bodyFromDraft(subject.draft),
    auth: authToPayload(effectiveAuth.auth),
    network,
    timeoutMs: subject.draft.settings.timeoutMs,
  };

  hooks?.onSending?.({ requestId, startedAt });

  const channel = createRequestChannel((event: HttpEvent) => {
    hooks?.onEvent?.(event);
  });

  let envelope: ResponseEnvelope_Serialize;
  try {
    envelope = await sendHttpRequest(
      requestId,
      spec,
      variableEntries,
      {
        name: subject.name,
        collectionId: subject.collectionId,
        requestId: subject.requestId,
        environmentId: library.activeEnvironmentId,
      },
      redactValues,
      channel,
    );
  } catch (caught) {
    return failure(normalizeIpcError(caught), false);
  }

  if (scriptsEnabled) {
    const testSources = scriptSourcesForPhase({
      phase: "test",
      collection,
      folders,
      draft: subject.draft,
    });
    if (testSources.length > 0) {
      try {
        let responseBody: string | null = null;
        let bodyTruncated = false;
        if (envelope.body.kind === "text") {
          if (envelope.body.sizeBytes > 10 * 1024 * 1024) {
            bodyTruncated = true;
          } else {
            try {
              const full = await getResponseBodyText(requestId, 10 * 1024 * 1024);
              responseBody = full.text;
              bodyTruncated = full.truncated;
            } catch {
              responseBody = envelope.body.previewText;
              bodyTruncated = true;
            }
          }
        }
        const result = await runScriptPhase(
          {
            phase: "test",
            scripts: testSources,
            request: scriptedRequest
              ? {
                  method: scriptedRequest.method,
                  url: scriptedRequest.url,
                  headers: scriptedRequest.headers,
                  body: scriptedRequest.body,
                  authType: scriptedRequest.authType,
                }
              : buildScriptRequest({
                  draft: subject.draft,
                  collection,
                  folders,
                }),
            response: buildScriptResponse({
              envelope,
              body: responseBody,
              bodyTruncated,
            }),
            scopes,
            timeoutMs: scriptTimeoutMs,
            allowSendRequest,
          },
          network,
        );
        applyScriptScopes(result.scopes, {
          collectionId: subject.collectionId,
          environmentId: library.activeEnvironmentId,
        });
        scriptTests.push(...result.tests);
        scriptConsole.push(...result.console);
        scriptErrors.push(...result.errors);
        scriptDurationMs += result.durationMs;
      } catch (caught) {
        scriptErrors.push({
          source: "engine",
          message: normalizeIpcError(caught).message,
        });
      }
    }
  }

  return {
    requestId,
    startedAt,
    beforeSend: false,
    envelope,
    error: null,
    scriptTests,
    scriptConsole,
    scriptErrors,
    scriptDurationMs,
  };
}
