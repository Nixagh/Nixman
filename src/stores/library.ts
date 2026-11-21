import { create } from "zustand";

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
  AppSettings_Serialize,
  Collection_Serialize,
  Environment_Serialize,
  Variable_Serialize,
} from "@/lib/ipc/bindings";

import { useToastStore } from "./toast";

type LibraryState = {
  ready: boolean;
  loading: boolean;
  root: string;
  appDataDir: string;
  collections: Collection_Serialize[];
  environments: Environment_Serialize[];
  globals: Variable_Serialize[];
  activeEnvironmentId: string | null;
  settings: AppSettings_Serialize | null;
  warnings: string[];
  expandedIds: string[];
  filter: string;
  error: string | null;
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
  saveSettings: (settings: AppSettings_Serialize) => Promise<boolean>;
  changeLibraryLocation: (path: string) => Promise<boolean>;
  setExpandedIds: (ids: string[]) => void;
  toggleExpanded: (id: string) => void;
  setFilter: (filter: string) => void;
  setError: (error: string | null) => void;
};

let loadPromise: Promise<void> | null = null;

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

export const useLibraryStore = create<LibraryState>((set, get) => ({
  ready: false,
  loading: false,
  root: "",
  appDataDir: "",
  collections: [],
  environments: [],
  globals: [],
  activeEnvironmentId: null,
  settings: null,
  warnings: [],
  expandedIds: [],
  filter: "",
  error: null,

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
            current.id === collection.id ? collection : current,
          ),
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
            current.id === environment.id ? environment : current,
          ),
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
      set({ globals: values, error: null });
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      useToastStore.getState().push(errorMessage(error), "error");
      return false;
    }
  },

  saveSettings: async (settings) => {
    try {
      const updated = await saveSettingsApi(settings);
      set({ settings: updated, error: null });
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      useToastStore.getState().push(errorMessage(error), "error");
      return false;
    }
  },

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
