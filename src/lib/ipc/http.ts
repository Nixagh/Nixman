import { Channel } from "@tauri-apps/api/core";

import { commands } from "./bindings";
import type {
  BodyTextResponse,
  HttpEvent,
  RequestSpec_Deserialize,
  ResponseEnvelope_Serialize,
} from "./bindings";

export function createRequestChannel(
  onEvent: (event: HttpEvent) => void,
): Channel<HttpEvent> {
  const channel = new Channel<HttpEvent>();
  channel.onmessage = onEvent;
  return channel;
}

export function sendHttpRequest(
  requestId: string,
  spec: RequestSpec_Deserialize,
  channel: Channel<HttpEvent>,
): Promise<ResponseEnvelope_Serialize> {
  return commands.sendRequest(requestId, spec, channel);
}

export function cancelHttpRequest(requestId: string): Promise<null> {
  return commands.cancelRequest(requestId);
}

export function getResponseBodyText(
  requestId: string,
  maxBytes: number | null = null,
): Promise<BodyTextResponse> {
  return commands.responseBodyText(requestId, maxBytes);
}
