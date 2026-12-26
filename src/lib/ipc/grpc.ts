import { Channel } from "@tauri-apps/api/core";

import { commands } from "./bindings";
import type {
  GrpcCallResult,
  GrpcCallSpec_Serialize,
  GrpcEvent,
  HeaderEntry_Deserialize,
  ProtoCatalog,
  ProtoFile,
} from "./bindings";

export function createGrpcChannel(
  onEvent: (event: GrpcEvent) => void,
): Channel<GrpcEvent> {
  const channel = new Channel<GrpcEvent>();
  channel.onmessage = onEvent;
  return channel;
}

export function loadGrpcProtos(
  scopeId: string,
  files: ProtoFile[],
): Promise<ProtoCatalog> {
  return commands.grpcLoadProtos(scopeId, files);
}

/** Reads the `.proto` a native open dialog returned; the shell caps it at 1 MiB. */
export function readProtoFile(path: string): Promise<string> {
  return commands.grpcReadProto(path);
}

export function invokeGrpc(
  requestId: string,
  scopeId: string,
  spec: GrpcCallSpec_Serialize,
  variables: HeaderEntry_Deserialize[],
  channel: Channel<GrpcEvent>,
): Promise<GrpcCallResult> {
  return commands.grpcInvoke(requestId, scopeId, spec, variables, channel);
}
