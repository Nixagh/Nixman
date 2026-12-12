import { newId } from "./id";

export type CompositeKind = "cookie" | "query" | "headers" | "auth";

export type CompositeField = {
  id: string;
  /** Verbatim text emitted before the key (separators, indentation). */
  lead: string;
  key: string;
  /** Verbatim text between key and value, such as `=`, `: ` or a space. */
  join: string;
  value: string;
  /** Verbatim text emitted after the value, such as a line terminator. */
  trail: string;
};

export type CompositeValue = {
  kind: CompositeKind;
  /** Verbatim text kept before the first field, such as a URL and its `?`. */
  prefix: string;
  fields: CompositeField[];
};

export const COMPOSITE_KINDS: CompositeKind[] = [
  "cookie",
  "query",
  "headers",
  "auth",
];

export const COMPOSITE_LABELS: Record<CompositeKind, string> = {
  cookie: "Cookie",
  query: "Query string",
  headers: "Headers",
  auth: "Authorization",
};

export const COMPOSITE_DESCRIPTIONS: Record<CompositeKind, string> = {
  cookie: "name=value pairs separated by ;",
  query: "name=value pairs separated by &",
  headers: "Name: value lines",
  auth: "scheme and credentials",
};

function makeField(partial: Partial<CompositeField>): CompositeField {
  return { id: newId(), lead: "", key: "", join: "", value: "", trail: "", ...partial };
}

function isBlank(text: string): boolean {
  return text.trim() === "";
}

function isSpaceAt(text: string, index: number): boolean {
  return index >= 0 && index < text.length && /\s/.test(text[index] ?? "");
}

/**
 * Round-trips the whole string: every byte that is not a key or a value lives
 * in `prefix`, `lead`, `join` or `trail`, so applying untouched fields cannot
 * rewrite the original value. Rows with no key and no value are the blank row
 * the user has not filled in yet, so they emit nothing.
 */
export function serializeComposite(parsed: CompositeValue): string {
  return (
    parsed.prefix +
    parsed.fields
      .map((field) =>
        field.key === "" && field.value === ""
          ? ""
          : field.lead + field.key + field.join + field.value + field.trail,
      )
      .join("")
  );
}

/** Splits `text` into segments plus the delimiter and whitespace that precede them. */
function splitDelimited(text: string, delimiter: string): { lead: string; body: string }[] {
  const parts: { lead: string; body: string }[] = [];
  let lead = "";
  let cursor = 0;
  for (;;) {
    const index = text.indexOf(delimiter, cursor);
    const rawBody = index < 0 ? text.slice(cursor) : text.slice(cursor, index);
    const indent = rawBody.match(/^\s*/)?.[0] ?? "";
    parts.push({ lead: lead + indent, body: rawBody.slice(indent.length) });
    if (index < 0) {
      return parts;
    }
    let next = index + 1;
    while (isSpaceAt(text, next)) {
      next += 1;
    }
    lead = text.slice(index, next);
    cursor = next;
  }
}

function splitKeyValue(body: string): { key: string; join: string; value: string } {
  const index = body.indexOf("=");
  if (index < 0) {
    return { key: body, join: "", value: "" };
  }
  return { key: body.slice(0, index), join: "=", value: body.slice(index + 1) };
}

function parsePairs(
  kind: CompositeKind,
  value: string,
  delimiter: string,
): CompositeValue {
  let prefix = "";
  let rest = value;
  if (kind === "query") {
    const question = value.indexOf("?");
    if (question > 0 && !value.slice(0, question).includes("=")) {
      prefix = value.slice(0, question + 1);
      rest = value.slice(question + 1);
    }
  }

  const fields: CompositeField[] = [];
  for (const part of splitDelimited(rest, delimiter)) {
    const raw = part.lead + part.body;
    const pair = splitKeyValue(part.body);
    // A fragment with nothing to edit (a stray `=`) is text, not a row, so it
    // folds into the neighbouring field instead of becoming an invisible row.
    if (isBlank(part.body) || (pair.key === "" && pair.value === "")) {
      const last = fields[fields.length - 1];
      if (last) {
        last.trail += raw;
      } else {
        prefix += raw;
      }
      continue;
    }
    fields.push(
      makeField({
        lead: part.lead,
        key: pair.key,
        join: pair.join,
        value: pair.value,
      }),
    );
  }

  return { kind, prefix, fields };
}

function splitLines(value: string): { body: string; eol: string }[] {
  const lines: { body: string; eol: string }[] = [];
  let cursor = 0;
  while (cursor < value.length) {
    const index = value.indexOf("\n", cursor);
    if (index < 0) {
      lines.push({ body: value.slice(cursor), eol: "" });
      return lines;
    }
    const crlf = index > cursor && value[index - 1] === "\r";
    lines.push({
      body: value.slice(cursor, crlf ? index - 1 : index),
      eol: value.slice(index - (crlf ? 1 : 0), index + 1),
    });
    cursor = index + 1;
  }
  return lines;
}

function parseHeaderLines(kind: CompositeKind, value: string): CompositeValue {
  const fields: CompositeField[] = [];
  let prefix = "";
  for (const line of splitLines(value)) {
    const last = fields[fields.length - 1];
    if (line.body === "") {
      if (last) {
        last.trail += line.eol;
      } else {
        prefix += line.eol;
      }
      continue;
    }
    if (last && /^[ \t]/.test(line.body)) {
      last.value += last.trail + line.body;
      last.trail = line.eol;
      continue;
    }
    const index = line.body.indexOf(":");
    const key = index < 0 ? line.body : line.body.slice(0, index);
    const remainder = index < 0 ? "" : line.body.slice(index + 1);
    const indent = remainder.match(/^\s*/)?.[0] ?? "";
    const value = index < 0 ? "" : remainder.slice(indent.length);
    if (key === "" && value === "") {
      if (last) {
        last.trail += line.body + line.eol;
      } else {
        prefix += line.body + line.eol;
      }
      continue;
    }
    fields.push(
      makeField({
        key,
        join: index < 0 ? "" : `:${indent}`,
        value,
        trail: line.eol,
      }),
    );
  }
  return { kind, prefix, fields };
}

function parseTokens(kind: CompositeKind, value: string): CompositeValue {
  const tokens: { lead: string; body: string }[] = [];
  let lead = "";
  let cursor = 0;
  while (cursor < value.length) {
    if (isSpaceAt(value, cursor)) {
      lead += value.slice(cursor, cursor + 1);
      cursor += 1;
      continue;
    }
    let end = cursor;
    while (end < value.length && !isSpaceAt(value, end)) {
      end += 1;
    }
    tokens.push({ lead, body: value.slice(cursor, end) });
    lead = "";
    cursor = end;
  }

  const fields: CompositeField[] = [];
  for (let index = 0; index < tokens.length; index += 2) {
    const head = tokens[index];
    const tail = tokens[index + 1];
    if (!head) {
      continue;
    }
    const isLast = !tail || index + 2 >= tokens.length;
    fields.push(
      makeField({
        lead: head.lead,
        key: head.body,
        join: tail ? tail.lead : "",
        value: tail ? tail.body : "",
        trail: isLast ? lead : "",
      }),
    );
  }

  return { kind, prefix: tokens.length === 0 ? lead : "", fields };
}

export function parseComposite(value: string, kind: CompositeKind): CompositeValue {
  if (kind === "cookie") {
    return parsePairs("cookie", value, ";");
  }
  if (kind === "query") {
    return parsePairs("query", value, "&");
  }
  if (kind === "headers") {
    return parseHeaderLines("headers", value);
  }
  return parseTokens("auth", value);
}

const KEY_HINTS: { pattern: RegExp; kind: CompositeKind }[] = [
  { pattern: /^(cookies?|cookiejar|set?cookies)$/, kind: "cookie" },
  { pattern: /^(authorization|proxyauthorization|auth|authtoken|credentials)$/, kind: "auth" },
  { pattern: /^(headers?|extraheaders|defaultheaders)$/, kind: "headers" },
  { pattern: /^(query|querystring|search|params|queryparams)$/, kind: "query" },
];

const AUTH_SCHEMES = /^(basic|bearer|digest|ntlm|negotiate|token|maccat|aws4-hmac-sha256)$/i;
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function normalizeKey(key: string): string {
  return key.replace(/[^a-z0-9]/gi, "").toLowerCase();
}

function looksLikeHeaders(value: string): boolean {
  const lines = value.split(/\r?\n/).filter((line) => line.trim() !== "");
  if (lines.length < 2) {
    return false;
  }
  return lines.every((line) => {
    const index = line.indexOf(":");
    return (
      index > 0 &&
      !line.slice(index + 1).startsWith("//") &&
      HEADER_NAME.test(line.slice(0, index).trim())
    );
  });
}

function countPairs(value: string, delimiter: string): number {
  return value
    .split(delimiter)
    .filter((part) => part.includes("=") && (part.split("=")[0] ?? "").trim() !== "")
    .length;
}

/** Best-effort guess of the shape of a composite variable or header value. */
export function detectCompositeKind(key: string, value: string): CompositeKind | null {
  if (value.trim() === "") {
    return null;
  }
  const hinted = KEY_HINTS.find((entry) => entry.pattern.test(normalizeKey(key)));
  if (hinted && /[a-z0-9]/i.test(value)) {
    return hinted.kind;
  }

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value.trim())) {
    const hasQuery = value.includes("?") && value.includes("=");
    return hasQuery ? "query" : null;
  }

  const semicolons = countPairs(value, ";");
  const ampersands = countPairs(value, "&");
  if (!value.includes("\n")) {
    if (semicolons >= 1 && semicolons >= ampersands) {
      return "cookie";
    }
    if (ampersands >= 1) {
      return "query";
    }
  }
  if (looksLikeHeaders(value) && !value.includes("=")) {
    return "headers";
  }
  const tokens = value.trim().split(/\s+/);
  const [scheme, credentials] = tokens;
  if (
    tokens.length === 2 &&
    scheme !== undefined &&
    credentials !== undefined &&
    AUTH_SCHEMES.test(scheme) &&
    !credentials.includes("=")
  ) {
    return "auth";
  }
  return null;
}

export function canEditComposite(key: string, value: string): boolean {
  const kind = detectCompositeKind(key, value);
  return kind !== null && parseComposite(value, kind).fields.length > 0;
}

const DEFAULT_JOIN: Record<CompositeKind, string> = {
  cookie: "=",
  query: "=",
  headers: ": ",
  auth: " ",
};

const DEFAULT_LEAD: Record<CompositeKind, string> = {
  cookie: "; ",
  query: "&",
  headers: "",
  auth: " ",
};

/** New rows reuse the layout of the last row so hand-written spacing survives. */
export function appendCompositeField(parsed: CompositeValue): CompositeValue {
  const last = parsed.fields[parsed.fields.length - 1];
  const field = makeField({
    // A line-structured value keeps its break in front of the new row, so an
    // untouched extra row still serialises to the original text.
    lead: !last
      ? ""
      : last.lead ||
        (parsed.kind === "headers" && !last.trail ? "\n" : DEFAULT_LEAD[parsed.kind]),
    join: last ? last.join || DEFAULT_JOIN[parsed.kind] : DEFAULT_JOIN[parsed.kind],
    key: "",
    value: "",
  });
  return { ...parsed, fields: [...parsed.fields, field] };
}

export function removeCompositeField(parsed: CompositeValue, id: string): CompositeValue {
  const index = parsed.fields.findIndex((field) => field.id === id);
  if (index < 0) {
    return parsed;
  }
  const removed = parsed.fields[index];
  if (!removed) {
    return parsed;
  }
  const fields = parsed.fields.filter((field) => field.id !== id);
  const first = fields[0];
  if (index === 0 && first) {
    // A separator only makes sense with a row in front of it.
    fields[0] = { ...first, lead: "" };
  }
  const last = fields[fields.length - 1];
  if (index === parsed.fields.length - 1 && last && !last.trail && removed.trail) {
    fields[fields.length - 1] = { ...last, trail: removed.trail };
  }
  return { ...parsed, fields };
}

export function updateCompositeField(
  parsed: CompositeValue,
  id: string,
  patch: Partial<Pick<CompositeField, "key" | "value">>,
): CompositeValue {
  return {
    ...parsed,
    fields: parsed.fields.map((field) =>
      field.id === id ? { ...field, ...patch } : field,
    ),
  };
}

export function reparseAs(
  parsed: CompositeValue,
  kind: CompositeKind,
): CompositeValue {
  return kind === parsed.kind ? parsed : parseComposite(serializeComposite(parsed), kind);
}
