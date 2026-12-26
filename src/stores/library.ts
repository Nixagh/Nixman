import { create } from "zustand";

import { commands } from "@/lib/ipc/bindings";
import {
  activateEnvironment as activateEnvironmentApi,
  changeLibraryLocation,
  createCollection as createCollectionApi,
  createEnvironment as createEnvironmentApi,
  deleteCollection as deleteCollectionApi,
  deleteEnvironment as deleteEnvironmentApi,
  getLibrarySnapshot,
  getSettings,
  saveCollection as saveCollectionApi,
  saveEnvironment as saveEnvironmentApi,
  saveGlobals as saveGlobalsApi,
  saveSettings as saveSettingsApi,
} from "@/lib/ipc/library";
import type {
  ApplicationDataMigration,
  AppSettings_Serialize,
  Auth_Serialize,
  Collection_Serialize,
  Environment_Serialize,
  Item_Serialize,
  ScriptScopeVariable,
  Variable_Serialize,
} from "@/lib/ipc/bindings";

import { useToastStore } from "./toast";

type LibraryState = {
  ready: boolean;
  loading: boolean;
  root: string;
  appDataDir: string;
  changingApplicationData: boolean;
  collections: Collection_Serialize[];
  environments: Environment_Serialize[];
  globals: Variable_Serialize[];
  activeEnvironmentId: string | null;
  settings: AppSettings_Serialize | null;
  warnings: string[];
  expandedIds: string[];
  filter: string;
  error: string | null;
  dirtyEnvironmentIds: string[];
  dirtyCollectionIds: string[];
  dirtyGlobals: boolean;
  load: () => Promise<void>;
  refresh: () => Promise<void>;
  markReady: () => void;
  createCollection: (name: string) => Promise<Collection_Serialize | null>;
  saveCollection: (collection: Collection_Serialize) => Promise<boolean>;
  updateCollection: (
    collectionId: string,
    updater: (collection: Collection_Serialize) => Collection_Serialize,
  ) => Promise<boolean>;
  deleteCollection: (id: string) => Promise<boolean>;
  createEnvironment: (name: string) => Promise<Environment_Serialize | null>;
  duplicateEnvironment: (id: string) => Promise<Environment_Serialize | null>;
  saveEnvironment: (environment: Environment_Serialize) => Promise<boolean>;
  deleteEnvironment: (id: string) => Promise<boolean>;
  activateEnvironment: (id: string | null) => Promise<boolean>;
  saveGlobals: (values: Variable_Serialize[]) => Promise<boolean>;
  saveSettings: (patch: Partial<AppSettings_Serialize>) => Promise<boolean>;
  changeLibraryLocation: (path: string) => Promise<boolean>;
  changeApplicationDataLocation: (path: string) => Promise<ApplicationDataMigration | null>;
  setChangingApplicationData: (changing: boolean) => void;
  applyScriptEnvironment: (
    id: string,
    values: ScriptScopeVariable[],
  ) => void;
  applyScriptCollectionVariables: (
    id: string,
    values: ScriptScopeVariable[],
  ) => void;
  applyScriptGlobals: (values: ScriptScopeVariable[]) => void;
  setExpandedIds: (ids: string[]) => void;
  toggleExpanded: (id: string) => void;
  setFilter: (filter: string) => void;
  setError: (error: string | null) => void;
};

let loadPromise: Promise<void> | null = null;
let latestUiStateJson: string | null = null;
let uiStateSaveQueue: Promise<void> = Promise.resolve();

export function rememberUiState(stateJson: string): void {
  latestUiStateJson = stateJson;
}

export function queueUiStateSave(stateJson: string): Promise<void> {
  rememberUiState(stateJson);
  const save = uiStateSaveQueue.then(async () => {
    await commands.uiStateSave(stateJson);
  });
  uiStateSaveQueue = save.catch(() => undefined);
  return save;
}

export async function flushUiStateSave(): Promise<void> {
  await uiStateSaveQueue;
  if (latestUiStateJson !== null) {
    await queueUiStateSave(latestUiStateJson);
    await uiStateSaveQueue;
  }
}

function errorMessage(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message) {
      return message;
    }
  }
  return String(error);
}

function sortByName<T extends { name: string }>(items: T[]): T[] {
  return [...items].sort((left, right) =>
    left.name.localeCompare(right.name, undefined, { sensitivity: "base" }),
  );
}

function sanitizeSecretValues<T extends { value: string; secretRef?: string }>(
  values: T[],
): T[] {
  return values.map((value) =>
    value.secretRef ? { ...value, value: "" } : value,
  );
}

function sanitizeAuth(auth: Auth_Serialize): Auth_Serialize {
  return {
    ...auth,
    ...(auth.passwordRef ? { password: "" } : {}),
    ...(auth.tokenRef ? { token: "" } : {}),
    ...(auth.valueRef ? { value: "" } : {}),
  };
}

function sanitizeItems(items: Item_Serialize[]): Item_Serialize[] {
  return items.map((item) =>
    item.type === "folder"
      ? {
          ...item,
          variables: sanitizeSecretValues(item.variables),
          auth: sanitizeAuth(item.auth),
          items: sanitizeItems(item.items),
        }
      : {
          ...item,
          headers: item.headers.map((header) =>
            header.secretRef ? { ...header, value: "" } : header,
          ),
          auth: sanitizeAuth(item.auth),
        },
  );
}

function sanitizeCollection(collection: Collection_Serialize): Collection_Serialize {
  return {
    ...collection,
    variables: sanitizeSecretValues(collection.variables),
    auth: sanitizeAuth(collection.auth),
    items: sanitizeItems(collection.items),
  };
}

function mergeScriptVariables(
  existing: Variable_Serialize[],
  updates: ScriptScopeVariable[],
): Variable_Serialize[] {
  const updateMap = new Map(
    updates.map((variable) => [variable.key, variable]),
  );
  const merged: Variable_Serialize[] = [];
  for (const variable of existing) {
    if (!variable.enabled) {
      merged.push(variable);
      continue;
    }
    const update = updateMap.get(variable.key);
    if (update) {
      merged.push({
        ...variable,
        value: update.value,
        secretRef: update.secretRef ?? variable.secretRef ?? undefined,
      });
      updateMap.delete(variable.key);
    } else {
      merged.push(variable);
    }
  }
  for (const [key, update] of updateMap) {
    merged.push({
      key,
      value: update.value,
      enabled: true,
      secret: false,
      secretRef: update.secretRef ?? undefined,
    });
  }
  return merged;
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  ready: false,
  loading: false,
  root: "",
  appDataDir: "",
  changingApplicationData: false,
  collections: [],
  environments: [],
  globals: [],
  activeEnvironmentId: null,
  settings: null,
  warnings: [],
  expandedIds: [],
  filter: "",
  error: null,
  dirtyEnvironmentIds: [],
  dirtyCollectionIds: [],
  dirtyGlobals: false,

  load: () => {
    if (loadPromise) {
      return loadPromise;
    }

    loadPromise = (async () => {
      set({ loading: true });
      try {
        const [snapshot, settings] = await Promise.all([
          getLibrarySnapshot(),
          getSettings(),
        ]);
        set({
          loading: false,
          root: snapshot.root,
          appDataDir: snapshot.appDataDir,
          collections: snapshot.collections,
          environments: snapshot.environments,
          globals: snapshot.globals,
          activeEnvironmentId: snapshot.activeEnvironmentId,
          warnings: snapshot.warnings,
          settings,
          error: null,
        });
      } catch (error) {
        loadPromise = null;
        set({ loading: false, error: errorMessage(error) });
        useToastStore.getState().push(errorMessage(error), "error");
      }
    })();

    return loadPromise;
  },

  refresh: async () => {
    try {
      const snapshot = await getLibrarySnapshot();
      set({
        root: snapshot.root,
        appDataDir: snapshot.appDataDir,
        collections: snapshot.collections,
        environments: snapshot.environments,
        globals: snapshot.globals,
        activeEnvironmentId: snapshot.activeEnvironmentId,
        warnings: snapshot.warnings,
        dirtyEnvironmentIds: [],
        dirtyCollectionIds: [],
        dirtyGlobals: false,
      });
    } catch (error) {
      set({ error: errorMessage(error) });
    }
  },

  markReady: () => set({ ready: true }),

  createCollection: async (name) => {
    try {
      const collection = await createCollectionApi(name);
      set((state) => ({
        collections: sortByName([...state.collections, collection]),
        error: null,
        expandedIds: state.expandedIds.includes(collection.id)
          ? state.expandedIds
          : [...state.expandedIds, collection.id],
      }));
      return collection;
    } catch (error) {
      set({ error: errorMessage(error) });
      useToastStore.getState().push(errorMessage(error), "error");
      return null;
    }
  },

  saveCollection: async (collection) => {
    try {
      await saveCollectionApi(collection);
      set((state) => ({
        collections: sortByName(
          state.collections.map((current) =>
            current.id === collection.id ? sanitizeCollection(collection) : current,
          ),
        ),
        dirtyCollectionIds: state.dirtyCollectionIds.filter(
          (id) => id !== collection.id,
        ),
        error: null,
      }));
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      useToastStore.getState().push(errorMessage(error), "error");
      return false;
    }
  },

  updateCollection: async (collectionId, updater) => {
    const current = get().collections.find(
      (collection) => collection.id === collectionId,
    );
    if (!current) {
      return false;
    }
    return get().saveCollection(updater(current));
  },

  deleteCollection: async (id) => {
    try {
      await deleteCollectionApi(id);
      set((state) => ({
        collections: state.collections.filter((collection) => collection.id !== id),
        expandedIds: state.expandedIds.filter((expanded) => expanded !== id),
        dirtyCollectionIds: state.dirtyCollectionIds.filter(
          (dirtyId) => dirtyId !== id,
        ),
        error: null,
      }));
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      useToastStore.getState().push(errorMessage(error), "error");
      return false;
    }
  },

  createEnvironment: async (name) => {
    try {
      const environment = await createEnvironmentApi(name);
      set((state) => ({
        environments: sortByName([...state.environments, environment]),
        error: null,
      }));
      return environment;
    } catch (error) {
      set({ error: errorMessage(error) });
      useToastStore.getState().push(errorMessage(error), "error");
      return null;
    }
  },

  duplicateEnvironment: async (id) => {
    const source = get().environments.find((environment) => environment.id === id);
    if (!source) {
      return null;
    }

    const created = await get().createEnvironment(`${source.name} copy`);
    if (!created) {
      return null;
    }

    const duplicate = {
      ...created,
      color: source.color,
      values: structuredClone(source.values),
    };
    const saved = await get().saveEnvironment(duplicate);
    if (!saved) {
      await get().deleteEnvironment(created.id);
      return null;
    }
    return duplicate;
  },

  saveEnvironment: async (environment) => {
    try {
      await saveEnvironmentApi(environment);
      set((state) => ({
        environments: sortByName(
          state.environments.map((current) =>
            current.id === environment.id
              ? { ...environment, values: sanitizeSecretValues(environment.values) }
              : current,
          ),
        ),
        dirtyEnvironmentIds: state.dirtyEnvironmentIds.filter(
          (id) => id !== environment.id,
        ),
        error: null,
      }));
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      useToastStore.getState().push(errorMessage(error), "error");
      return false;
    }
  },

  deleteEnvironment: async (id) => {
    try {
      await deleteEnvironmentApi(id);
      set((state) => ({
        environments: state.environments.filter(
          (environment) => environment.id !== id,
        ),
        activeEnvironmentId:
          state.activeEnvironmentId === id ? null : state.activeEnvironmentId,
        dirtyEnvironmentIds: state.dirtyEnvironmentIds.filter(
          (dirtyId) => dirtyId !== id,
        ),
        error: null,
      }));
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      useToastStore.getState().push(errorMessage(error), "error");
      return false;
    }
  },

  activateEnvironment: async (id) => {
    try {
      await activateEnvironmentApi(id);
      set((state) => ({
        activeEnvironmentId: id,
        settings: state.settings
          ? { ...state.settings, activeEnvironmentId: id }
          : state.settings,
        error: null,
      }));
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      useToastStore.getState().push(errorMessage(error), "error");
      return false;
    }
  },

  saveGlobals: async (values) => {
    try {
      await saveGlobalsApi(values);
      set({ globals: sanitizeSecretValues(values), dirtyGlobals: false, error: null });
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      useToastStore.getState().push(errorMessage(error), "error");
      return false;
    }
  },

  saveSettings: async (patch) => {
    const current = get().settings;
    if (!current) {
      return false;
    }
    // The patch lands on the settings the store holds now, so two writes in one interaction
    // (blur a field, then click the box under it) compose instead of the second one restoring
    // the snapshot both were built from.
    const payload = { ...current, ...patch };
    set({ settings: payload });
    try {
      const updated = await saveSettingsApi(payload);
      set({ settings: updated, error: null });
      return true;
    } catch (error) {
      set({ settings: current, error: errorMessage(error) });
      useToastStore.getState().push(errorMessage(error), "error");
      return false;
    }
  },

  applyScriptEnvironment: (id, values) =>
    set((state) => {
      const environment = state.environments.find((item) => item.id === id);
      if (!environment) {
        return {};
      }
      const merged = mergeScriptVariables(environment.values, values);
      if (JSON.stringify(merged) === JSON.stringify(environment.values)) {
        return {};
      }
      return {
        environments: state.environments.map((item) =>
          item.id === id ? { ...item, values: merged } : item,
        ),
        dirtyEnvironmentIds: state.dirtyEnvironmentIds.includes(id)
          ? state.dirtyEnvironmentIds
          : [...state.dirtyEnvironmentIds, id],
      };
    }),

  applyScriptCollectionVariables: (id, values) =>
    set((state) => {
      const collection = state.collections.find((item) => item.id === id);
      if (!collection) {
        return {};
      }
      const merged = mergeScriptVariables(collection.variables, values);
      if (JSON.stringify(merged) === JSON.stringify(collection.variables)) {
        return {};
      }
      return {
        collections: state.collections.map((item) =>
          item.id === id ? { ...item, variables: merged } : item,
        ),
        dirtyCollectionIds: state.dirtyCollectionIds.includes(id)
          ? state.dirtyCollectionIds
          : [...state.dirtyCollectionIds, id],
      };
    }),

  applyScriptGlobals: (values) =>
    set((state) => {
      const merged = mergeScriptVariables(state.globals, values);
      if (JSON.stringify(merged) === JSON.stringify(state.globals)) {
        return {};
      }
      return { globals: merged, dirtyGlobals: true };
    }),

  changeLibraryLocation: async (path) => {
    try {
      const snapshot = await changeLibraryLocation(path, true);
      set((state) => ({
        root: snapshot.root,
        appDataDir: snapshot.appDataDir,
        collections: snapshot.collections,
        environments: snapshot.environments,
        globals: snapshot.globals,
        activeEnvironmentId: snapshot.activeEnvironmentId,
        warnings: snapshot.warnings,
        settings: state.settings
          ? { ...state.settings, libraryPath: snapshot.root }
          : state.settings,
        error: null,
      }));
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      useToastStore.getState().push(errorMessage(error), "error");
      return false;
    }
  },

  changeApplicationDataLocation: async (path) => {
    set({ changingApplicationData: true });
    try {
      await flushUiStateSave();
      const result = await commands.applicationDataChangeLocation(path);
      set({ error: null });
      return result;
    } catch (error) {
      set({ changingApplicationData: false, error: errorMessage(error) });
      useToastStore.getState().push(errorMessage(error), "error");
      return null;
    }
  },

  setChangingApplicationData: (changing) =>
    set({ changingApplicationData: changing }),

  setExpandedIds: (ids) => set({ expandedIds: [...new Set(ids)] }),

  toggleExpanded: (id) =>
    set((state) => ({
      expandedIds: state.expandedIds.includes(id)
        ? state.expandedIds.filter((expanded) => expanded !== id)
        : [...state.expandedIds, id],
    })),

  setFilter: (filter) => set({ filter }),

  setError: (error) => set({ error }),
}));
