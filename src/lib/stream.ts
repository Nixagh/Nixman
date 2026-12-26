export type StreamKind = "sse" | "ndjson";

/** Mirrors `LIVE_STREAM_MAX_BYTES` in the Rust HTTP engine. */
export const STREAM_LIVE_MAX_BYTES = 256 * 1024;

const BLOCK_BREAK = /\r\n\r\n|\n\n|\r\r/;
const LINE_BREAK = /\r\n|\n|\r/;

export function streamKindForMime(mime: string | null): StreamKind | null {
  const normalized = (mime ?? "").split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (normalized === "text/event-stream") {
    return "sse";
  }
  if (
    normalized === "application/x-ndjson" ||
    normalized === "application/stream+json" ||
    normalized === "application/jsonl"
  ) {
    return "ndjson";
  }
  return null;
}

export type StreamRow = {
  index: number;
  name: string;
  meta: string[];
  body: string;
  json: boolean;
  /** The frame has not been terminated yet, so more data may still arrive. */
  partial: boolean;
};

export function streamRows(text: string, kind: StreamKind): StreamRow[] {
  return kind === "sse" ? sseRows(text) : ndjsonRows(text);
}

function sseRows(text: string): StreamRow[] {
  const blocks = text.split(BLOCK_BREAK);
  const pending = blocks.pop() ?? "";
  const rows: StreamRow[] = [];

  for (const block of blocks) {
    const frame = parseFrame(block);
    if (frame === null) {
      continue;
    }
    rows.push({
      index: rows.length + 1,
      name: frame.event,
      meta: frameMeta(frame),
      body: frame.body,
      json: frame.json,
      partial: false,
    });
  }

  if (pending.trim() !== "") {
    const frame = parseFrame(pending);
    rows.push({
      index: rows.length + 1,
      name: frame?.event ?? "message",
      meta: frame ? frameMeta(frame) : [],
      body: frame?.body ?? pending,
      json: frame?.json ?? false,
      partial: true,
    });
  }

  return rows;
}

function parseFrame(block: string): { event: string; body: string; json: boolean; id: string | null; retry: number | null } | null {
  let event = "";
  let id: string | null = null;
  let retry: number | null = null;
  const data: string[] = [];

  for (const line of block.split(LINE_BREAK)) {
    if (line === "" || line.startsWith(":")) {
      continue;
    }
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    const raw = colon === -1 ? "" : line.slice(colon + 1);
    const value = raw.startsWith(" ") ? raw.slice(1) : raw;
    if (field === "event") {
      event = value;
    } else if (field === "data") {
      data.push(value);
    } else if (field === "id") {
      id = value;
    } else if (field === "retry") {
      const parsed = Number(value);
      retry = Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
    }
  }

  // Per the SSE spec a block whose data buffer is empty never dispatches an event,
  // so keep-alive comments and bare `event:` lines show up as nothing.
  if (data.length === 0) {
    return null;
  }

  const body = data.join("\n");
  const pretty = prettyJson(body);
  return {
    event: event || "message",
    body: pretty ?? body,
    json: pretty !== null,
    id,
    retry,
  };
}

function frameMeta(frame: { id: string | null; retry: number | null }): string[] {
  const meta: string[] = [];
  if (frame.id !== null) {
    meta.push(`id ${frame.id}`);
  }
  if (frame.retry !== null) {
    meta.push(`retry ${frame.retry}ms`);
  }
  return meta;
}

function ndjsonRows(text: string): StreamRow[] {
  const lines = text.split(LINE_BREAK);
  const pending = lines.pop() ?? "";
  const rows: StreamRow[] = [];

  for (const line of lines) {
    if (line.trim() === "") {
      continue;
    }
    const pretty = prettyJson(line);
    rows.push({
      index: rows.length + 1,
      name: pretty === null ? "text" : "json",
      meta: [],
      body: pretty ?? line,
      json: pretty !== null,
      partial: false,
    });
  }

  if (pending.trim() !== "") {
    rows.push({
      index: rows.length + 1,
      name: "text",
      meta: [],
      body: pending,
      json: false,
      partial: true,
    });
  }

  return rows;
}

function prettyJson(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === "" || (!(trimmed.startsWith("{")) && !trimmed.startsWith("["))) {
    return null;
  }
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return null;
  }
}
