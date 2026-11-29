import { create } from "zustand";

import type {
  IpcError,
  HeaderEntry_Deserialize,
  WsConnectSpec_Deserialize,
  WsDirection,
  WsEvent_Deserialize,
  WsFrameType,
  WsMessage,
} from "@/lib/ipc/bindings";
import {
  closeWebSocket,
  connectWebSocket,
  createWebSocketChannel,
  sendWebSocketMessage,
} from "@/lib/ipc/websocket";

import { useToastStore } from "./toast";

export const MAX_WS_FRAMES = 5_000;

export type WsPhase =
  | "disconnected"
  | "connecting"
  | "open"
  | "closing"
  | "closed"
  | "error";

export type WsFrame = {
  direction: WsDirection;
  frameType: WsFrameType;
  timestampMs: number | null;
  sizeBytes: number;
  preview: string;
  truncated: boolean;
};

export type WebSocketSession = {
  phase: WsPhase;
  subprotocol: string | null;
  frames: WsFrame[];
  closeCode: number | null;
  closeReason: string;
  error: IpcError | null;
  generation: number;
};

type WebSocketState = {
  sessions: Record<string, WebSocketSession>;
  connect: (
    tabId: string,
    spec: WsConnectSpec_Deserialize,
    variables?: HeaderEntry_Deserialize[],
  ) => Promise<void>;
  disconnect: (tabId: string, code?: number, reason?: string) => Promise<void>;
  send: (tabId: string, message: WsMessage) => Promise<void>;
  clear: (tabId: string) => void;
  reconnect: (
    tabId: string,
    spec: WsConnectSpec_Deserialize,
    variables?: HeaderEntry_Deserialize[],
  ) => Promise<void>;
  closeTab: (tabId: string) => void;
};

function emptySession(generation = 0): WebSocketSession {
  return {
    phase: "disconnected",
    subprotocol: null,
    frames: [],
    closeCode: null,
    closeReason: "",
    error: null,
    generation,
  };
}

export function appendWsFrames(frames: WsFrame[], added: WsFrame[]): WsFrame[] {
  return [...frames, ...added].slice(-MAX_WS_FRAMES);
}

export function isCurrentWsSession(
  session: WebSocketSession | undefined,
  generation: number,
): session is WebSocketSession {
  return session?.generation === generation;
}

export function applyWsEvent(
  session: WebSocketSession,
  event: WsEvent_Deserialize,
): WebSocketSession {
  switch (event.type) {
    case "stateChanged":
      return {
        ...session,
        phase: event.state,
        subprotocol:
          event.state === "closed" ? null : (event.subprotocol ?? session.subprotocol),
        error: event.state === "open" ? null : session.error,
      };
    case "frame":
      return {
        ...session,
        frames: appendWsFrames(session.frames, [
          {
            direction: event.direction,
            frameType: event.frameType,
            timestampMs: event.timestampMs,
            sizeBytes: event.sizeBytes,
            preview: event.preview,
            truncated: event.truncated,
          },
        ]),
      };
    case "error":
      return {
        ...session,
        phase: event.code === "FRAME_LIMIT" ? session.phase : "error",
        error: {
          code: event.code,
          message: event.message,
          retryable: event.retryable,
        },
      };
    case "closed":
      return {
        ...session,
        phase: "closed",
        subprotocol: null,
        closeCode: event.code,
        closeReason: event.reason,
      };
  }
}

function normalizeIpcError(error: unknown): IpcError {
  if (error && typeof error === "object") {
    const candidate = error as Record<string, unknown>;
    if (typeof candidate.code === "string" && typeof candidate.message === "string") {
      return {
        code: candidate.code,
        message: candidate.message,
        retryable: candidate.retryable === true,
      };
    }
  }
  return {
    code: "WS",
    message: error instanceof Error ? error.message : String(error),
    retryable: false,
  };
}

export const useWebSocketStore = create<WebSocketState>((set, get) => ({
  sessions: {},

  connect: async (tabId, spec, variables = []) => {
    const previous = get().sessions[tabId];
    const generation = (previous?.generation ?? 0) + 1;
    set((state) => ({
      sessions: {
        ...state.sessions,
        [tabId]: {
          ...emptySession(generation),
          phase: "connecting",
        },
      },
    }));

    if (previous && ["connecting", "open", "closing"].includes(previous.phase)) {
      await closeWebSocket(tabId, 1000, "Reconnecting").catch(() => undefined);
      if (!isCurrentWsSession(get().sessions[tabId], generation)) {
        return;
      }
    }

    const channel = createWebSocketChannel((event) => {
      const session = get().sessions[tabId];
      if (!isCurrentWsSession(session, generation)) {
        return;
      }
      const next = applyWsEvent(session, event);
      set((state) => ({
        sessions: { ...state.sessions, [tabId]: next },
      }));
      if (event.type === "error") {
        useToastStore.getState().push(`${event.code}: ${event.message}`, "error");
      }
    });

    try {
      await connectWebSocket(tabId, spec, variables, channel);
      if (!isCurrentWsSession(get().sessions[tabId], generation)) {
        await closeWebSocket(tabId, 1000, "Tab closed").catch(() => undefined);
      }
    } catch (caught) {
      const session = get().sessions[tabId];
      if (!isCurrentWsSession(session, generation)) {
        return;
      }
      const error = normalizeIpcError(caught);
      set((state) => ({
        sessions: {
          ...state.sessions,
          [tabId]: { ...session, phase: "error", error },
        },
      }));
      useToastStore.getState().push(`${error.code}: ${error.message}`, "error");
    }
  },

  disconnect: async (tabId, code = 1000, reason = "") => {
    const session = get().sessions[tabId];
    if (!session || !["connecting", "open", "closing"].includes(session.phase)) {
      return;
    }
    const generation = session.generation;
    set((state) => ({
      sessions: {
        ...state.sessions,
        [tabId]: { ...session, phase: "closing" },
      },
    }));
    try {
      await closeWebSocket(tabId, code, reason || null);
    } catch (caught) {
      const current = get().sessions[tabId];
      if (!isCurrentWsSession(current, generation)) {
        return;
      }
      const error = normalizeIpcError(caught);
      set((state) => ({
        sessions: {
          ...state.sessions,
          [tabId]: { ...current, phase: "error", error },
        },
      }));
    } finally {
      const current = get().sessions[tabId];
      if (isCurrentWsSession(current, generation) && current.phase === "closing") {
        set((state) => ({
          sessions: {
            ...state.sessions,
            [tabId]: {
              ...current,
              phase: "closed",
              closeCode: code,
              closeReason: reason,
            },
          },
        }));
      }
    }
  },

  send: async (tabId, message) => {
    const session = get().sessions[tabId];
    if (!session || session.phase !== "open") {
      return;
    }
    const generation = session.generation;
    try {
      await sendWebSocketMessage(tabId, message);
    } catch (caught) {
      const current = get().sessions[tabId];
      if (!isCurrentWsSession(current, generation)) {
        return;
      }
      const error = normalizeIpcError(caught);
      set((state) => ({
        sessions: {
          ...state.sessions,
          [tabId]: { ...current, error },
        },
      }));
      useToastStore.getState().push(`${error.code}: ${error.message}`, "error");
      throw caught;
    }
  },

  clear: (tabId) => {
    set((state) => {
      const session = state.sessions[tabId];
      if (!session) {
        return state;
      }
      return {
        sessions: {
          ...state.sessions,
          [tabId]: { ...session, frames: [] },
        },
      };
    });
  },

  reconnect: async (tabId, spec, variables = []) => {
    await get().connect(tabId, spec, variables);
  },

  closeTab: (tabId) => {
    const session = get().sessions[tabId];
    if (session && ["connecting", "open", "closing"].includes(session.phase)) {
      void closeWebSocket(tabId, 1000, "").catch(() => undefined);
    }
    set((state) => {
      const sessions = { ...state.sessions };
      delete sessions[tabId];
      return { sessions };
    });
  },
}));
