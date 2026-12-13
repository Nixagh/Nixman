import { commands } from "./bindings";
import type { RunRecord_Deserialize, RunRecord_Serialize } from "./bindings";

export function listRuns(
  collectionId: string | null = null,
  limit: number | null = 200,
): Promise<RunRecord_Serialize[]> {
  return commands.runsList(collectionId, limit);
}

export function appendRun(record: RunRecord_Deserialize): Promise<null> {
  return commands.runsAppend(record);
}

export function deleteRuns(ids: string[]): Promise<number> {
  return commands.runsDelete(ids);
}

export function clearRuns(collectionId: string | null): Promise<number> {
  return commands.runsClear(collectionId);
}

/** Writes an export the caller has already shaped; returns the byte count. */
export function writeRunExport(path: string, contents: string): Promise<number> {
  return commands.runsExport(path, contents);
}
