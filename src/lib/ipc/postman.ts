import { commands } from "./bindings";
import type { ImportReport, PostmanExportReport } from "./bindings";

export function importPostman(path: string): Promise<ImportReport> {
  return commands.postmanImport(path);
}

export function exportPostmanCollection(
  collectionId: string,
  path: string,
): Promise<PostmanExportReport> {
  return commands.postmanExportCollection(collectionId, path);
}

export function exportPostmanEnvironment(
  environmentId: string,
  path: string,
): Promise<PostmanExportReport> {
  return commands.postmanExportEnvironment(environmentId, path);
}
