import { Channel } from "@tauri-apps/api/core";

import { commands } from "./bindings";
import type {
  WsConnectSpec_Deserialize,
  WsEvent_Deserialize,
  WsMessage,
  HeaderEntry_Deserialize,
} from "./bindings";

export function createWebSocketChannel(
  onEvent: (event: WsEvent_Deserialize) => void,
): Channel<WsEvent_Deserialize> {
  const channel = new Channel<WsEvent_Deserialize>();
  channel.onmessage = onEvent;
  return channel;
}

export function connectWebSocket(
  connectionId: string,
  spec: WsConnectSpec_Deserialize,
  variables: HeaderEntry_Deserialize[],
  channel: Channel<WsEvent_Deserialize>,
): Promise<null> {
  return commands.wsConnect(connectionId, spec, variables, channel);
}

export function sendWebSocketMessage(
  connectionId: string,
  message: WsMessage,
): Promise<null> {
  return commands.wsSend(connectionId, message);
}

export function closeWebSocket(
  connectionId: string,
  code: number | null = null,
  reason: string | null = null,
): Promise<null> {
  return commands.wsClose(connectionId, code, reason);
}
