import type { IpcError } from "./bindings";

/** Turns whatever a Tauri command rejected into the structured error the UI expects. */
export function normalizeIpcError(error: unknown, fallbackCode = "IPC"): IpcError {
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
    code: fallbackCode,
    message: error instanceof Error ? error.message : String(error),
    retryable: false,
  };
}
