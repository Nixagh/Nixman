type Segment =
  | { kind: "key"; key: string }
  | { kind: "index"; index: number }
  | { kind: "wildcard" };

export type JsonFilterResult =
  | { ok: true; text: string; value: unknown }
  | { ok: false; error: string };

function parseSegments(filter: string): Segment[] {
  let input = filter.trim();
  if (input.startsWith("$")) {
    input = input.slice(1);
  }
  const segments: Segment[] = [];
  let index = 0;
  while (index < input.length) {
    const char = input[index];
    if (char === ".") {
      index += 1;
      continue;
    }
    if (char === "[") {
      const close = input.indexOf("]", index + 1);
      if (close === -1) {
        throw new Error("Missing ] in filter");
      }
      const raw = input.slice(index + 1, close).trim();
      if (raw === "*") {
        segments.push({ kind: "wildcard" });
      } else if (/^\d+$/.test(raw)) {
        segments.push({ kind: "index", index: Number(raw) });
      } else {
        const key = raw.replace(/^['"]|['"]$/g, "");
        if (!key) {
          throw new Error("Empty key in filter");
        }
        segments.push({ kind: "key", key });
      }
      index = close + 1;
      continue;
    }
    let end = index;
    while (end < input.length && input[end] !== "." && input[end] !== "[") {
      end += 1;
    }
    const key = input.slice(index, end).trim();
    if (!key) {
      throw new Error("Invalid filter path");
    }
    segments.push({ kind: "key", key });
    index = end;
  }
  return segments;
}

function walk(
  value: unknown,
  segments: Segment[],
  index = 0,
): unknown {
  if (index >= segments.length) {
    return value;
  }
  const segment = segments[index];
  if (!segment) {
    return undefined;
  }
  if (segment.kind === "wildcard") {
    if (Array.isArray(value)) {
      const output = value
        .map((item) => walk(item, segments, index + 1))
        .filter((item) => item !== undefined);
      return output.length > 0 ? output : undefined;
    }
    if (value && typeof value === "object") {
      const output = Object.values(value as Record<string, unknown>)
        .map((item) => walk(item, segments, index + 1))
        .filter((item) => item !== undefined);
      return output.length > 0 ? output : undefined;
    }
    return undefined;
  }
  if (segment.kind === "index") {
    if (!Array.isArray(value)) {
      return undefined;
    }
    const next = value[segment.index];
    return next === undefined ? undefined : walk(next, segments, index + 1);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (!Object.prototype.hasOwnProperty.call(record, segment.key)) {
    return undefined;
  }
  return walk(record[segment.key], segments, index + 1);
}

export function resolveJsonFilterPath(source: string, path: string): unknown {
  return walk(JSON.parse(source), parseSegments(path));
}

export function filterJson(source: string, filter: string): JsonFilterResult {
  const trimmed = filter.trim();
  if (!trimmed) {
    return { ok: true, text: source, value: undefined };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    return {
      ok: false,
      error: `Response is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  try {
    const result = walk(parsed, parseSegments(trimmed), 0);
    if (result === undefined) {
      return { ok: false, error: `No value matched “${trimmed}”` };
    }
    return {
      ok: true,
      text: JSON.stringify(result, null, 2),
      value: result,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
