import { Channel } from "@tauri-apps/api/core";

import { commands } from "./bindings";
import type {
  BodyBytesResponse,
  BodyTextResponse,
  CookieInfo_Serialize,
  HeaderEntry_Deserialize,
  HistoryEntry_Serialize,
  HistoryMeta_Deserialize,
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
  variables: HeaderEntry_Deserialize[],
  historyMeta: HistoryMeta_Deserialize,
  redactValues: string[],
  channel: Channel<HttpEvent>,
): Promise<ResponseEnvelope_Serialize> {
  return commands.sendRequest(
    requestId,
    spec,
    variables,
    historyMeta,
    redactValues,
    channel,
  );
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

export function getResponseBodyBytes(
  requestId: string,
  maxBytes: number | null = null,
): Promise<BodyBytesResponse> {
  return commands.responseBodyBytes(requestId, maxBytes);
}

export function saveResponseBody(
  requestId: string,
  destination: string,
): Promise<number> {
  return commands.responseBodySave(requestId, destination);
}

export function listCookies(): Promise<CookieInfo_Serialize[]> {
  return commands.cookiesList();
}

export function deleteCookie(
  domain: string,
  path: string,
  name: string,
): Promise<boolean> {
  return commands.cookieDelete(domain, path, name);
}

export function clearCookies(): Promise<null> {
  return commands.cookiesClear();
}

export function getHistory(limit: number | null = 1000): Promise<HistoryEntry_Serialize[]> {
  return commands.historyList(limit);
}

export function clearHistory(): Promise<null> {
  return commands.historyClear();
}
