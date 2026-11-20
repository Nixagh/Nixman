import { commands } from "./bindings";
import type { AppInfo } from "./bindings";

export type { AppInfo, IpcError } from "./bindings";

/** True when the page runs inside the Tauri webview (IPC is available). */
export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function getAppInfo(): Promise<AppInfo> {
  return commands.appInfo();
}
