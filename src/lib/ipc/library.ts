import { commands } from "./bindings";
import type {
  AppSettings_Deserialize,
  AppSettings_Serialize,
  Collection_Deserialize,
  Collection_Serialize,
  CollectionExportReport,
  Environment_Deserialize,
  Environment_Serialize,
  LibrarySnapshot_Serialize,
  Variable_Deserialize,
  Variable_Serialize,
} from "./bindings";

export function getLibrarySnapshot(): Promise<LibrarySnapshot_Serialize> {
  return commands.librarySnapshot();
}

export function getSettings(): Promise<AppSettings_Serialize> {
  return commands.settingsGet();
}

export async function saveSettings(
  settings: AppSettings_Serialize,
): Promise<AppSettings_Serialize> {
  return commands.settingsSave(settings as unknown as AppSettings_Deserialize);
}

export function createCollection(name: string): Promise<Collection_Serialize> {
  return commands.collectionCreate(name);
}

export async function saveCollection(collection: Collection_Serialize): Promise<void> {
  await commands.collectionSave(collection as unknown as Collection_Deserialize);
}

export function exportNativeCollection(
  collectionId: string,
  path: string,
): Promise<CollectionExportReport> {
  return commands.collectionExportNative(collectionId, path);
}

export async function deleteCollection(id: string): Promise<void> {
  await commands.collectionDelete(id);
}

export function createEnvironment(name: string): Promise<Environment_Serialize> {
  return commands.environmentCreate(name);
}

export async function saveEnvironment(
  environment: Environment_Serialize,
): Promise<void> {
  await commands.environmentSave(
    environment as unknown as Environment_Deserialize,
  );
}

export async function deleteEnvironment(id: string): Promise<void> {
  await commands.environmentDelete(id);
}

export async function activateEnvironment(id: string | null): Promise<void> {
  await commands.environmentActivate(id);
}

export async function saveGlobals(values: Variable_Serialize[]): Promise<void> {
  await commands.globalsSave(values as unknown as Variable_Deserialize[]);
}

export function changeLibraryLocation(
  path: string,
  copy: boolean,
): Promise<LibrarySnapshot_Serialize> {
  return commands.libraryChangeLocation(path, copy);
}

export function loadUiState(): Promise<string | null> {
  return commands.uiStateLoad();
}

export async function saveUiState(stateJson: string): Promise<void> {
  await commands.uiStateSave(stateJson);
}
