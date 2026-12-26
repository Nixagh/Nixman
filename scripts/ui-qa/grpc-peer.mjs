import http2 from "node:http2";
import { setTimeout as sleep } from "node:timers/promises";

/**
 * Loopback gRPC peer for the UI spec, built on Node's own HTTP/2 module.
 *
 * Nixman speaks gRPC over cleartext HTTP/2 (prior knowledge) with a dynamic codec, so the
 * peer only has to accept h2c, read length-prefixed protobuf frames and answer with a
 * TRAILERS frame carrying grpc-status — exactly the shape the Rust test server uses.
 * The message types are hand encoded because the QA schema has two fields each; a
 * protobuf library would be a dependency for nothing.
 */

const WIRE_VARINT = 0;
const WIRE_LENGTH = 2;

function varint(value) {
  let rest = BigInt(value);
  const bytes = [];
  for (;;) {
    const part = Number(rest & 0x7fn);
    rest >>= 7n;
    if (rest === 0n) {
      bytes.push(part);
      return Buffer.from(bytes);
    }
    bytes.push(part | 0x80);
  }
}

function readVarint(buffer, at) {
  let value = 0n;
  let shift = 0n;
  let index = at;
  for (;;) {
    const byte = buffer[index];
    index += 1;
    value |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: Number(value), at: index };
    }
    shift += 7n;
  }
}

/** One gRPC message: compressed flag, big-endian length, then the protobuf payload. */
function frame(payload) {
  const head = Buffer.alloc(5);
  head.writeUInt8(0, 0);
  head.writeUInt32BE(payload.length, 1);
  return Buffer.concat([head, payload]);
}

function unframe(buffer) {
  const messages = [];
  let index = 0;
  while (index + 5 <= buffer.length) {
    const length = buffer.readUInt32BE(index + 1);
    messages.push(buffer.subarray(index + 5, index + 5 + length));
    index += 5 + length;
  }
  return messages;
}

function textField(index, text) {
  const body = Buffer.from(text, "utf8");
  return Buffer.concat([Buffer.from([(index << 3) | WIRE_LENGTH, body.length]), body]);
}

function intField(index, value) {
  return Buffer.concat([Buffer.from([(index << 3) | WIRE_VARINT]), varint(value)]);
}

/** message Req { string name = 1; int32 count = 2; } */
function encodeReq(name, count) {
  return Buffer.concat([textField(1, name ?? ""), intField(2, count ?? 0)]);
}

/** message Res { string text = 1; int32 seq = 2; } */
function encodeRes(text, seq) {
  return Buffer.concat([textField(1, text), intField(2, seq)]);
}

function decodeFields(buffer) {
  const fields = {};
  let index = 0;
  while (index < buffer.length) {
    const tag = readVarint(buffer, index);
    index = tag.at;
    const field = tag.value >> 3;
    const wire = tag.value & 7;
    if (wire === WIRE_VARINT) {
      const value = readVarint(buffer, index);
      index = value.at;
      fields[field] = value.value;
    } else if (wire === WIRE_LENGTH) {
      const length = readVarint(buffer, index);
      index = length.at;
      fields[field] = buffer.subarray(index, index + length.value).toString("utf8");
      index += length.value;
    } else {
      throw new Error(`grpc-peer: wire type ${wire} is not encoded in the QA schema`);
    }
  }
  return fields;
}

const GRPC_HEADERS = { "content-type": "application/grpc" };

/**
 * Starts the peer on an ephemeral 127.0.0.1 port. `calls` records what the server actually
 * received so a spec can prove the request crossed the wire rather than trusting the UI text.
 */
export async function startGrpcPeer({ streamGapMs = 250 } = {}) {
  const calls = [];
  const server = http2.createServer();
  server.on("error", () => {});

  server.on("stream", async (stream, requestHeaders) => {
    const path = requestHeaders[":path"] ?? "";
    const chunks = [];
    stream.on("data", (chunk) => chunks.push(chunk));
    stream.on("error", () => {});
    await new Promise((resolve) => {
      stream.once("end", resolve);
      stream.once("close", resolve);
    });
    const [first] = unframe(Buffer.concat(chunks));
    const fields = first ? decodeFields(first) : {};
    const req = { name: fields[1] ?? "", count: fields[2] ?? 0 };
    const call = {
      path,
      name: req.name,
      count: req.count,
      contentType: requestHeaders["content-type"] ?? null,
      metadata: requestHeaders["x-nixman-qa"] ?? null,
      timeout: requestHeaders["grpc-timeout"] ?? null,
      sent: 0,
      aborted: false,
    };
    calls.push(call);

    if (stream.destroyed || stream.closed) {
      return;
    }
    // waitForTrailers keeps the stream open after the last DATA frame so grpc-status
    // can travel in a TRAILERS frame the way a gRPC client expects.
    const respond = (headers) => {
      stream.respond({ ":status": 200, ...GRPC_HEADERS, ...headers }, { waitForTrailers: true });
      stream.on("error", () => {});
    };

    if (path === "/qa.Echo/Unary") {
      respond({ "x-qa-header": "unary-hello" });
      stream.on("wantTrailers", () =>
        stream.sendTrailers({ "grpc-status": "0", "x-qa-trailer": "unary-end" }));
      stream.end(frame(encodeRes(`hello ${req.name}`, 1)));
      return;
    }

    if (path === "/qa.Echo/Stream") {
      respond({ "x-qa-header": "stream-open" });
      stream.on("wantTrailers", () =>
        stream.sendTrailers({ "grpc-status": "0", "x-qa-trailer": "stream-end" }));
      const total = req.count > 0 ? req.count : 3;
      for (let seq = 1; seq <= total; seq += 1) {
        if (stream.destroyed || stream.closed) {
          // The client reset the stream, so the rest of the ticks were never sent.
          call.aborted = true;
          return;
        }
        stream.write(frame(encodeRes(`tick ${seq} for ${req.name}`, seq)));
        call.sent = seq;
        await sleep(streamGapMs);
      }
      stream.end();
      return;
    }

    if (path === "/qa.Echo/Fail") {
      respond({ "x-qa-header": "fail-hello" });
      stream.on("wantTrailers", () =>
        stream.sendTrailers({
          "grpc-status": "5",
          "grpc-message": "widget missing",
          "x-qa-trailer": "fail-end",
        }));
      stream.write(frame(encodeRes("a reply before the error", 1)));
      stream.end();
      return;
    }

    respond({});
    stream.on("wantTrailers", () => stream.sendTrailers({ "grpc-status": "12" }));
    stream.end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  return {
    port,
    url: `http://127.0.0.1:${port}`,
    calls,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeIdleConnections?.();
      }),
  };
}

/** Exported so a scratch check can build the same bytes the Rust encoder produces. */
export const qaCodec = { encodeReq, encodeRes, frame, unframe, decodeFields };
