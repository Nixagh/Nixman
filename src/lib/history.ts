import { authFromSaved } from "./auth";
import { createBodyRow, normalizeRawLanguage, type RawLanguage } from "./body";
import type {
  BodyKind,
  HistoryEntry_Serialize,
  RequestSettings_Serialize,
  ResponseEnvelope_Serialize,
} from "./ipc/bindings";
import { FALLBACK_REQUEST_SETTINGS } from "./requestSettings";
import type { Draft } from "./requestTypes";
import { createRow, ensureTrailingRow } from "./rows";
import { parseQueryParams, stripQuery } from "./url";

export function responseFromHistory(entry: HistoryEntry_Serialize): ResponseEnvelope_Serialize {
  const previewBytes = new TextEncoder().encode(entry.response.preview).length;
  const kind = historyBodyKind(entry);
  return {
    requestId: `history:${entry.id}`,
    status: entry.status,
    statusText: entry.statusText,
    httpVersion: "",
    headers: [],
    cookies: [],
    finalUrl: entry.url,
    timings: {
      ttfbMs: 0,
      downloadMs: 0,
      totalMs: entry.timeMs,
    },
    body: {
      sizeBytes: entry.sizeBytes,
      previewBytes: kind === "text" ? previewBytes : 0,
      truncated: entry.sizeBytes > previewBytes || entry.response.preview.endsWith("…"),
      kind,
      mime: entry.response.contentType,
      charset: null,
      previewText: kind === "text" ? entry.response.preview : null,
    },
  };
}

function historyBodyKind(entry: HistoryEntry_Serialize): BodyKind {
  if (entry.sizeBytes === 0) {
    return "empty";
  }
  const mime = entry.response.contentType?.toLowerCase() ?? "";
  const textual =
    mime.startsWith("text/") ||
    /(?:json|xml|javascript|graphql|html|css|csv|x-www-form-urlencoded)/.test(mime) ||
    (!mime && entry.response.preview.length > 0);
  return textual && entry.response.preview.length > 0 ? "text" : "binary";
}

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
    protocol: "http",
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
