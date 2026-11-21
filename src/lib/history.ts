import { authFromSaved } from "./auth";
import { createBodyRow, normalizeRawLanguage, type RawLanguage } from "./body";
import type { HistoryEntry_Serialize, RequestSettings_Serialize } from "./ipc/bindings";
import { FALLBACK_REQUEST_SETTINGS } from "./requestSettings";
import type { Draft } from "./requestTypes";
import { createRow, ensureTrailingRow } from "./rows";
import { parseQueryParams, stripQuery } from "./url";

export function draftFromHistory(
  entry: HistoryEntry_Serialize,
  settings: RequestSettings_Serialize = FALLBACK_REQUEST_SETTINGS,
): Draft {
  const url = stripQuery(entry.url);
  const params = parseQueryParams(entry.url).map((row) => createRow(row));
  const headers = entry.request.headers.map((header) =>
    createRow({ key: header.key, value: header.value, enabled: true }),
  );
  const rawBody = entry.request.bodyPreview;
  const auth = authFromSaved({ type: entry.request.authType });
  const bodyLanguage: RawLanguage = normalizeRawLanguage(undefined, rawBody);

  return {
    method: entry.method,
    url,
    params: ensureTrailingRow(params.length > 0 ? params : [createRow()]),
    headers: ensureTrailingRow(headers.length > 0 ? headers : [createRow()]),
    bodyMode: rawBody ? "raw" : "none",
    bodyText: rawBody,
    bodyLanguage,
    bodyEntries: [createBodyRow()],
    binaryPath: "",
    graphqlQuery: "",
    graphqlVariables: "",
    graphqlOperationName: "",
    auth,
    settings: { ...settings },
    scripts: { preRequest: "", tests: "" },
  };
}
