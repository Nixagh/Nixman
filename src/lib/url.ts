export type QueryParam = {
  key: string;
  value: string;
  enabled: boolean;
};

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, " "));
  } catch {
    return value;
  }
}

function splitHash(rawUrl: string): [string, string] {
  const hashIndex = rawUrl.indexOf("#");
  if (hashIndex === -1) {
    return [rawUrl, ""];
  }
  return [rawUrl.slice(0, hashIndex), rawUrl.slice(hashIndex)];
}

/** Parse the query string of a URL into editable rows (hash is ignored). */
export function parseQueryParams(rawUrl: string): QueryParam[] {
  const queryIndex = rawUrl.indexOf("?");
  if (queryIndex === -1) {
    return [];
  }

  const [beforeHash] = splitHash(rawUrl.slice(queryIndex + 1));
  if (!beforeHash) {
    return [];
  }

  return beforeHash
    .split("&")
    .filter((pair) => pair.length > 0)
    .map((pair) => {
      const equals = pair.indexOf("=");
      const key = equals === -1 ? pair : pair.slice(0, equals);
      const value = equals === -1 ? "" : pair.slice(equals + 1);
      return { key: safeDecode(key), value: safeDecode(value), enabled: true };
    });
}

function encodePreservingTokens(value: string): string {
  return value
    .split(/(\{\{[^{}]*\}\})/g)
    .map((part) =>
      part.startsWith("{{") && part.endsWith("}}")
        ? part
        : encodeURIComponent(part),
    )
    .join("");
}

/** Rebuild a URL's query string from rows; disabled/blank rows are omitted. */
export function buildUrlWithParams(rawUrl: string, params: QueryParam[]): string {
  const [withoutHash, hash] = splitHash(rawUrl);
  const queryIndex = withoutHash.indexOf("?");
  const base = queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);

  const query = params
    .filter((param) => param.enabled && param.key.trim() !== "")
    .map(
      (param) =>
        `${encodePreservingTokens(param.key.trim())}=${encodePreservingTokens(param.value)}`,
    )
    .join("&");

  return `${base}${query ? `?${query}` : ""}${hash}`;
}

/** Remove the query string while preserving the path and hash. */
export function stripQuery(rawUrl: string): string {
  const [withoutHash, hash] = splitHash(rawUrl);
  const queryIndex = withoutHash.indexOf("?");
  const base = queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);
  return `${base}${hash}`;
}

/** Add a default scheme when the user types a bare host (Postman-style). */
export function normalizeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return "";
  }
  if (trimmed.startsWith("{{")) {
    // The variable may expand to a full URL (including its scheme); core resolves
    // templates before parsing, so do not blindly prepend http://.
    return trimmed;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    return trimmed;
  }
  return `http://${trimmed}`;
}
