import type { Draft } from "./requestTypes";
import { extractTokens } from "./variables";

const scriptScopeAccess =
  /pm\.(?:environment|collectionVariables|globals|variables)\.(?:get|has|replaceIn)\(\s*['"]([^'"]+)['"]/g;

export function collectUsedVariableKeys(
  draft: Draft,
  inheritedScripts: string[] = [],
): string[] {
  const texts: string[] = [draft.url];

  for (const row of draft.params) {
    if (row.enabled) {
      texts.push(row.key, row.value);
    }
  }
  for (const row of draft.headers) {
    if (row.enabled) {
      texts.push(row.key, row.value);
    }
  }
  if (draft.protocol === "http") {
    if (draft.bodyMode === "raw") {
      texts.push(draft.bodyText);
    }
    if (draft.bodyMode === "urlencoded" || draft.bodyMode === "formData") {
      for (const row of draft.bodyEntries) {
        if (row.enabled) {
          texts.push(row.key, row.value);
        }
      }
    }
    if (draft.bodyMode === "binary") {
      texts.push(draft.binaryPath);
    }
    if (draft.bodyMode === "graphql") {
      texts.push(draft.graphqlQuery, draft.graphqlVariables, draft.graphqlOperationName);
    }
  }
  if (draft.grpc) {
    texts.push(draft.grpc.message);
    for (const row of draft.grpc.metadata) {
      if (row.enabled) {
        texts.push(row.key, row.value);
      }
    }
  }
  if (draft.auth.type !== "inherit" && draft.auth.type !== "none") {
    texts.push(
      draft.auth.username,
      draft.auth.password,
      draft.auth.token,
      draft.auth.key,
      draft.auth.value,
    );
  }
  if (draft.auth.type === "oauth2" && draft.auth.oauth2) {
    texts.push(
      draft.auth.oauth2.authorizationUrl,
      draft.auth.oauth2.tokenUrl,
      draft.auth.oauth2.clientId,
      draft.auth.oauth2.audience ?? "",
      ...draft.auth.oauth2.scopes,
    );
  }

  const scripts =
    draft.protocol === "http"
      ? [draft.scripts.preRequest, draft.scripts.tests, ...inheritedScripts]
      : [];
  texts.push(...scripts);

  const keys = new Set(extractTokens(texts));
  for (const source of scripts) {
    for (const match of source.matchAll(scriptScopeAccess)) {
      const key = match[1]?.trim();
      if (key) {
        keys.add(key);
      }
    }
  }
  return [...keys];
}
