import { describe, expect, it } from "vitest";

import {
  appendWsFrames,
  applyWsEvent,
  isCurrentWsSession,
  MAX_WS_FRAMES,
  type WsFrame,
} from "./websocket";

function frame(index: number): WsFrame {
  return {
    direction: "received",
    frameType: "text",
    timestampMs: index,
    sizeBytes: 1,
    preview: String(index),
    truncated: false,
  };
}

describe("WebSocket session helpers", () => {
  it("retains only the newest 5000 event previews", () => {
    const frames = appendWsFrames(
      Array.from({ length: MAX_WS_FRAMES }, (_, index) => frame(index)),
      [frame(MAX_WS_FRAMES)],
    );

    expect(frames).toHaveLength(MAX_WS_FRAMES);
    expect(frames[0]?.preview).toBe("1");
    expect(frames.at(-1)?.preview).toBe(String(MAX_WS_FRAMES));
  });

  it("ignores sessions whose generation is stale or missing", () => {
    const session = applyWsEvent(
      {
        phase: "disconnected",
        subprotocol: null,
        frames: [],
        closeCode: null,
        closeReason: "",
        error: null,
        generation: 2,
      },
      { type: "stateChanged", state: "open", subprotocol: "chat" },
    );

    expect(isCurrentWsSession(session, 2)).toBe(true);
    expect(isCurrentWsSession(session, 1)).toBe(false);
    expect(isCurrentWsSession(undefined, 2)).toBe(false);
  });

  it("keeps an open session usable when only the frame log is full", () => {
    const session = applyWsEvent(
      {
        phase: "open",
        subprotocol: null,
        frames: [],
        closeCode: null,
        closeReason: "",
        error: null,
        generation: 1,
      },
      {
        type: "error",
        code: "FRAME_LIMIT",
        message: "frame log full",
        retryable: false,
      },
    );

    expect(session.phase).toBe("open");
    expect(session.error?.code).toBe("FRAME_LIMIT");
  });

  it("stores only preview metadata from frame events", () => {
    const session = applyWsEvent(
      {
        phase: "open",
        subprotocol: "chat",
        frames: [],
        closeCode: null,
        closeReason: "",
        error: null,
        generation: 1,
      },
      {
        type: "frame",
        direction: "received",
        frameType: "text",
        timestampMs: 10,
        sizeBytes: 12,
        preview: "hello",
        truncated: true,
      },
    );

    expect(session.frames).toEqual([
      {
        direction: "received",
        frameType: "text",
        timestampMs: 10,
        sizeBytes: 12,
        preview: "hello",
        truncated: true,
      },
    ]);
  });
});
