import type { RequestProtocol } from "./ipc/bindings";
import { methodColor } from "./method";

export function protocolLabel(protocol: RequestProtocol): string {
  switch (protocol) {
    case "websocket":
      return "WS";
    case "grpc":
      return "gRPC";
    default:
      return "HTTP";
  }
}

export function requestBadge(
  protocol: RequestProtocol,
  method: string,
): { label: string; color: string } {
  if (protocol !== "http") {
    return {
      label: protocolLabel(protocol),
      color: protocol === "websocket" ? "var(--accent)" : "var(--text-muted)",
    };
  }
  return { label: method, color: methodColor(method) };
}
