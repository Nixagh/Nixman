import { authToPayload, type AuthDraft } from "./auth";
import type {
  HeaderEntry_Serialize,
  WsConnectSpec_Serialize,
  WsMessage,
} from "./ipc/bindings";
import type { Draft } from "./requestTypes";
import { stripQuery } from "./url";

export const WS_MAX_MESSAGE_BYTES = 10 * 1024 * 1024;

export function buildWsConnectSpec(
  draft: Draft,
  auth: AuthDraft,
): WsConnectSpec_Serialize {
  return {
    url: stripQuery(draft.url),
    query: draft.params
      .filter((row) => row.enabled && row.key.trim() !== "")
      .map((row): HeaderEntry_Serialize => ({
        key: row.key.trim(),
        value: row.value,
        enabled: true,
      })),
    headers: draft.headers
      .filter((row) => row.enabled && row.key.trim() !== "")
      .map((row): HeaderEntry_Serialize => ({
        key: row.key.trim(),
        value: row.value,
        enabled: true,
      })),
    auth: authToPayload(auth),
    connectTimeoutMs: draft.settings.connectTimeoutMs,
    verifyTls: draft.settings.verifyTls,
    subprotocols: draft.settings.subprotocols,
  };
}

export function decodeBinaryFrame(value: string): Uint8Array {
  const normalized = value.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 !== 0) {
    throw new Error("Binary frame must be valid base64");
  }
  const decoded = atob(normalized);
  const bytes = Uint8Array.from(decoded, (character) => character.charCodeAt(0));
  if (bytes.length > WS_MAX_MESSAGE_BYTES) {
    throw new Error("Binary frame exceeds the 10MB limit");
  }
  return bytes;
}

export function wsMessageSize(message: WsMessage): number {
  return message.type === "binary"
    ? message.value.length
    : new TextEncoder().encode(message.value).length;
}

export function formatWsTimestamp(timestampMs: number | null): string {
  if (timestampMs === null || !Number.isFinite(timestampMs)) {
    return "—";
  }
  return new Date(timestampMs).toLocaleTimeString([], {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    fractionalSecondDigits: 3,
  });
}
