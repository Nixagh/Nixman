import {
  resolveEffectiveAuth,
  type AuthDraft,
} from "./auth";
import type {
  Collection_Serialize,
  Environment_Serialize,
  Folder_Serialize,
  HeaderEntry_Deserialize,
  ResponseEnvelope_Serialize,
  ScriptRequest_Deserialize,
  ScriptResponse_Deserialize,
  ScriptScopeVariable,
  ScriptScopes_Deserialize,
  ScriptSource,
  ScriptTestResult_Serialize,
} from "./ipc/bindings";
import type { Draft } from "./requestTypes";
import type { ScopeVariable } from "./variables";
import { buildUrlWithParams } from "./url";
import { useLibraryStore } from "@/stores/library";

export function scriptSourcesForPhase(input: {
  phase: "preRequest" | "test";
  collection: Collection_Serialize | null;
  folders: Folder_Serialize[];
  draft: Draft;
}): ScriptSource[] {
  const sources: ScriptSource[] = [];
  const add = (label: string, source: string) => {
    if (source.trim()) {
      sources.push({ label, source });
    }
  };

  if (input.phase === "preRequest") {
    if (input.collection) {
      add("collection", input.collection.scripts.preRequest);
    }
    for (const folder of input.folders) {
      add(`folder:${folder.name}`, folder.scripts.preRequest);
    }
    add("request", input.draft.scripts.preRequest);
  } else {
    add("request", input.draft.scripts.tests);
    for (const folder of [...input.folders].reverse()) {
      add(`folder:${folder.name}`, folder.scripts.tests);
    }
    if (input.collection) {
      add("collection", input.collection.scripts.tests);
    }
  }
  return sources;
}

export function buildScriptRequest(input: {
  draft: Draft;
  collection: Collection_Serialize | null;
  folders: Folder_Serialize[];
}): ScriptRequest_Deserialize {
  const auth: AuthDraft = resolveEffectiveAuth({
    requestAuth: input.draft.auth,
    folders: input.folders,
    collection: input.collection,
  }).auth;
  return {
    method: input.draft.method,
    url: buildUrlWithParams(input.draft.url, input.draft.params),
    headers: input.draft.headers
      .filter((row) => row.enabled && row.key.trim() !== "")
      .map((row) => ({ key: row.key.trim(), value: row.value })),
    body: input.draft.bodyMode === "raw" ? input.draft.bodyText : null,
    authType: auth.type === "inherit" ? "none" : auth.type,
  };
}

export function buildScriptResponse(input: {
  envelope: ResponseEnvelope_Serialize;
  body: string | null;
  bodyTruncated: boolean;
}): ScriptResponse_Deserialize {
  return {
    code: input.envelope.status,
    status: input.envelope.statusText,
    responseTimeMs: input.envelope.timings.totalMs,
    responseSize: input.envelope.body.sizeBytes,
    headers: input.envelope.headers.map((header) => ({
      key: header.key,
      value: header.value,
    })),
    cookies: input.envelope.cookies.map((cookie) => cookie.raw),
    body: input.body,
    bodyTruncated: input.bodyTruncated,
  };
}

export function buildScriptScopes(input: {
  collection: Collection_Serialize | null;
  environment: Environment_Serialize | null;
  globals: ScopeVariable[] | Array<{ key: string; value: string; secretRef?: string | null }>;
  merged: ScopeVariable[];
}): ScriptScopes_Deserialize {
  const enabled = (
    values: Array<{
      key: string;
      value: string;
      enabled?: boolean;
      secretRef?: string | null;
    }> | undefined,
  ): ScriptScopeVariable[] =>
    (values ?? [])
      .filter((variable) => variable.enabled !== false && variable.key.trim() !== "")
      .map((variable) => ({
        key: variable.key.trim(),
        value: variable.value,
        ...(variable.secretRef ? { secretRef: variable.secretRef } : {}),
      }));

  return {
    environment: enabled(input.environment?.values),
    collection: enabled(input.collection?.variables),
    globals: input.globals
      .filter((variable) => variable.key.trim() !== "")
      .map((variable) => ({
        key: variable.key.trim(),
        value: variable.value,
        ...(variable.secretRef ? { secretRef: variable.secretRef } : {}),
      })),
    runtime: input.merged.map((variable) => ({
      key: variable.key,
      value: variable.value,
      ...(variable.secretRef ? { secretRef: variable.secretRef } : {}),
    })),
  };
}

export function scriptVariables(
  scopes: ScriptScopes_Deserialize,
): Array<{ key: string; value: string; enabled: boolean }> {
  return (scopes.runtime ?? []).map((variable) => ({
    key: variable.key,
    value: variable.value,
    enabled: true,
    ...(variable.secretRef ? { secretRef: variable.secretRef } : {}),
  }));
}

export function resolveScriptVariableEntries(
  base: ScopeVariable[],
  refreshed: ScopeVariable[],
  runtime: ScriptScopeVariable[],
): HeaderEntry_Deserialize[] {
  const baseValues = new Map(
    base.map((variable) => [variable.key, variable.value]),
  );
  const refs = new Map(
    [...base, ...refreshed].map((variable) => [variable.key, variable.secretRef]),
  );
  const merged = new Map(
    refreshed.map((variable) => [variable.key, variable.value]),
  );
  for (const variable of runtime) {
    if (baseValues.get(variable.key) !== variable.value) {
      merged.set(variable.key, variable.value);
      refs.set(variable.key, variable.secretRef);
    }
  }
  return [...merged].map(([key, value]) => ({
    key,
    value,
    enabled: true,
    ...(refs.get(key) ? { secretRef: refs.get(key) } : {}),
  }));
}

export function applyScriptScopes(
  scopes: ScriptScopes_Deserialize,
  input: {
    collectionId: string | null;
    environmentId: string | null;
  },
): void {
  const library = useLibraryStore.getState();
  if (input.environmentId && scopes.environment) {
    library.applyScriptEnvironment(input.environmentId, scopes.environment);
  }
  if (input.collectionId && scopes.collection) {
    library.applyScriptCollectionVariables(
      input.collectionId,
      scopes.collection,
    );
  }
  if (scopes.globals) {
    library.applyScriptGlobals(scopes.globals);
  }
}

export function testSummary(tests: ScriptTestResult_Serialize[]): {
  passed: number;
  failed: number;
} {
  return {
    passed: tests.filter((test) => test.passed).length,
    failed: tests.filter((test) => !test.passed).length,
  };
}
