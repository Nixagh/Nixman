import { describe, expect, it } from "vitest";

import { streamKindForMime, streamRows, type StreamRow } from "./stream";

const row = (rows: StreamRow[], index: number): StreamRow => {
  const found = rows[index];
  if (!found) {
    throw new Error(`missing stream row ${index}`);
  }
  return found;
};

describe("streamKindForMime", () => {
  it("maps the stream content types the engine forwards", () => {
    expect(streamKindForMime("text/event-stream")).toBe("sse");
    expect(streamKindForMime("Text/Event-Stream; charset=UTF-8")).toBe("sse");
    expect(streamKindForMime("application/x-ndjson")).toBe("ndjson");
    expect(streamKindForMime("application/stream+json")).toBe("ndjson");
    expect(streamKindForMime("application/jsonl")).toBe("ndjson");
  });

  it("leaves ordinary bodies alone", () => {
    expect(streamKindForMime("application/json")).toBeNull();
    expect(streamKindForMime("text/plain")).toBeNull();
    expect(streamKindForMime(null)).toBeNull();
  });
});

describe("streamRows for text/event-stream", () => {
  it("splits frames on blank lines", () => {
    const rows = streamRows("data: one\n\ndata: two\n\n", "sse");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ index: 1, name: "message", body: "one", partial: false });
    expect(row(rows, 1)).toMatchObject({ index: 2, body: "two" });
  });

  it("handles CRLF and lone CR terminators", () => {
    expect(streamRows("data: one\r\n\r\ndata: two\r\n\r\n", "sse")).toHaveLength(2);
    expect(streamRows("data: one\rdata: two\r", "sse")).toHaveLength(1);
  });

  it("joins multiple data lines and keeps the field spacing rule", () => {
    const rows = streamRows("data:l1\ndata:  l2\n\n", "sse");
    expect(row(rows, 0).body).toBe("l1\n l2");
  });

  it("uses the event name plus id and retry metadata", () => {
    const rows = streamRows("event: ping\nid: 42\nretry: 3000\ndata: hi\n\n", "sse");
    expect(rows[0]).toMatchObject({ name: "ping", body: "hi" });
    expect(row(rows, 0).meta).toEqual(["id 42", "retry 3000ms"]);
  });

  it("ignores comments, keep-alives and frames without data", () => {
    const rows = streamRows(": ping - keep alive\n\nevent: noop\n\ndata: real\n\n", "sse");
    expect(rows).toHaveLength(1);
    expect(row(rows, 0).body).toBe("real");
  });

  it("pretty-prints JSON payloads", () => {
    const rows = streamRows('data: {"a":1,"b":[2]}\n\n', "sse");
    expect(row(rows, 0).json).toBe(true);
    expect(row(rows, 0).body).toBe('{\n  "a": 1,\n  "b": [\n    2\n  ]\n}');
  });

  it("flags the trailing frame as partial while it is still arriving", () => {
    const rows = streamRows('data: done\n\ndata: {"a":', "sse");
    expect(rows).toHaveLength(2);
    expect(row(rows, 0).partial).toBe(false);
    expect(rows[1]).toMatchObject({ body: '{"a":', partial: true });
  });

  it("grows as more bytes arrive without losing earlier frames", () => {
    const first = streamRows("data: a\n\ndata: b", "sse");
    const second = streamRows("data: a\n\ndata: b\n\n", "sse");
    expect(first).toHaveLength(2);
    expect(second).toHaveLength(2);
    expect(row(second, 1).partial).toBe(false);
    expect(row(first, 1).partial).toBe(true);
  });
});

describe("streamRows for ndjson", () => {
  it("emits one row per line and labels it by payload type", () => {
    const rows = streamRows('{"a":1}\n\n{"b":2}\n', "ndjson");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ name: "json", json: true, body: '{\n  "a": 1\n}' });
    expect(row(rows, 1)).toMatchObject({ name: "json" });
  });

  it("flags an unterminated last line as partial", () => {
    const rows = streamRows('{"a":1}\n{"b":', "ndjson");
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ body: '{"b":', json: false, partial: true });
  });

  it("keeps non-JSON lines verbatim", () => {
    const rows = streamRows("plain text\n", "ndjson");
    expect(rows[0]).toMatchObject({ name: "text", body: "plain text", json: false });
  });
});
