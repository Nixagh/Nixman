import type {
  Auth_Serialize,
  Collection_Serialize as Collection,
  Folder_Serialize as Folder,
  Item_Serialize as Item,
  Request_Serialize as Request,
  RequestBody_Serialize,
  RequestSettings_Serialize,
  Scripts_Serialize,
  Variable_Serialize,
} from "./ipc/bindings";
import { authFromSaved, authToPayload } from "./auth";
import {
  bodyRowsFromFormEntries,
  bodyRowsFromHeaderEntries,
  createBodyRow,
  ensureBodyTrailingRow,
  normalizeRawLanguage,
} from "./body";
import { newId } from "./id";
import { grpcConfigFromDraft, grpcDraftFromSaved } from "./grpc";
import { normalizeRequestSettings } from "./requestSettings";
import type { Draft } from "./requestTypes";
import { createRow, ensureTrailingRow } from "./rows";
import { buildUrlWithParams, parseQueryParams } from "./url";

const DEFAULT_SETTINGS: RequestSettings_Serialize = {
  followRedirects: true,
  maxRedirects: 10,
  timeoutMs: 30_000,
  connectTimeoutMs: 10_000,
  subprotocols: [],
  verifyTls: true,
  http2: true,
};

const DEFAULT_SCRIPTS: Scripts_Serialize = {
  preRequest: "",
  tests: "",
};

export function findCollection(
  collections: Collection[],
  collectionId: string | null,
): Collection | null {
  if (!collectionId) {
    return null;
  }
  return collections.find((collection) => collection.id === collectionId) ?? null;
}

export function findRequest(
  collection: Collection,
  requestId: string | null,
): Request | null {
  if (!requestId) {
    return null;
  }
  return findByPredicate(collection.items, (item) =>
    item.type === "request" && item.id === requestId
      ? item
      : null,
  );
}

export function findItem(collection: Collection, itemId: string): Item | null {
  return findByPredicate(collection.items, (item) =>
    item.id === itemId ? item : null,
  );
}

function findByPredicate<T>(
  items: Item[],
  predicate: (item: Item) => T | null,
): T | null {
  for (const item of items) {
    const found = predicate(item);
    if (found !== null) {
      return found;
    }
    if (item.type === "folder") {
      const nested = findByPredicate(item.items, predicate);
      if (nested !== null) {
        return nested;
      }
    }
  }
  return null;
}

export function addItem(
  collection: Collection,
  parentId: string | null,
  item: Item,
): Collection {
  const next = structuredClone(collection) as Collection;
  if (!parentId) {
    next.items.push(item);
    return next;
  }

  const folder = findFolderIn(next.items, parentId);
  if (!folder) {
    return collection;
  }
  folder.items.push(item);
  return next;
}

function cloneItem(item: Item): Item {
  if (item.type === "request") {
    return {
      ...structuredClone(item),
      id: newId(),
      name: `${item.name} copy`,
    };
  }
  return {
    ...structuredClone(item),
    id: newId(),
    name: `${item.name} copy`,
    items: item.items.map(cloneItem),
  };
}

export function duplicateItem(
  collection: Collection,
  itemId: string,
): { collection: Collection; duplicatedId: string } | null {
  const next = structuredClone(collection) as Collection;
  const insert = (items: Item[]): string | null => {
    const index = items.findIndex((item) => item.id === itemId);
    if (index !== -1) {
      const source = items[index];
      if (!source) {
        return null;
      }
      const duplicate = cloneItem(source);
      items.splice(index + 1, 0, duplicate);
      return duplicate.id;
    }
    for (const item of items) {
      if (item.type === "folder") {
        const found = insert(item.items);
        if (found) {
          return found;
        }
      }
    }
    return null;
  };
  const duplicatedId = insert(next.items);
  return duplicatedId ? { collection: next, duplicatedId } : null;
}

function findFolderIn(items: Item[], folderId: string): Folder | null {
  for (const item of items) {
    if (item.type === "folder") {
      if (item.id === folderId) {
        return item;
      }
      const nested = findFolderIn(item.items, folderId);
      if (nested) {
        return nested;
      }
    }
  }
  return null;
}

export function removeItem(collection: Collection, itemId: string): Collection {
  const next = structuredClone(collection) as Collection;
  removeFromItems(next.items, itemId);
  return next;
}

function removeFromItems(items: Item[], itemId: string): boolean {
  const index = items.findIndex((item) => item.id === itemId);
  if (index !== -1) {
    items.splice(index, 1);
    return true;
  }
  for (const item of items) {
    if (item.type === "folder" && removeFromItems(item.items, itemId)) {
      return true;
    }
  }
  return false;
}

export type TreeItemPosition = "before" | "after" | "inside";

export type TreeItemDropTarget = {
  parentId: string | null;
  beforeId?: string;
  position: TreeItemPosition;
};

export function treeItemDropPosition(
  clientY: number,
  rowTop: number,
  rowHeight: number,
): "before" | "after" {
  return clientY < rowTop + rowHeight / 2 ? "before" : "after";
}

export function itemContainsId(item: Item, itemId: string): boolean {
  return (
    item.id === itemId ||
    (item.type === "folder" && item.items.some((child) => itemContainsId(child, itemId)))
  );
}

export function findItemParentId(
  collection: Collection,
  itemId: string,
): string | null | undefined {
  const find = (items: Item[], parentId: string | null): string | null | undefined => {
    for (const item of items) {
      if (item.id === itemId) {
        return parentId;
      }
      if (item.type === "folder") {
        const found = find(item.items, item.id);
        if (found !== undefined) {
          return found;
        }
      }
    }
    return undefined;
  };
  return find(collection.items, null);
}

export function itemAncestorIds(
  collection: Collection,
  itemId: string,
): string[] {
  const walk = (items: Item[], trail: string[]): string[] | null => {
    for (const item of items) {
      if (item.id === itemId) {
        return trail;
      }
      if (item.type === "folder") {
        const found = walk(item.items, [...trail, item.id]);
        if (found) {
          return found;
        }
      }
    }
    return null;
  };
  return walk(collection.items, []) ?? [];
}

export function validateTreeItemMove(
  collection: Collection,
  itemId: string,
  target: TreeItemDropTarget,
): string | null {
  const source = findItem(collection, itemId);
  if (!source) {
    return "The dragged item no longer exists.";
  }
  if (target.position === "inside") {
    if (!target.parentId) {
      return null;
    }
    const parent = findItem(collection, target.parentId);
    if (!parent || parent.type !== "folder") {
      return "The destination folder no longer exists.";
    }
    if (source.type === "folder" && itemContainsId(source, target.parentId)) {
      return "A folder cannot be moved into itself or one of its descendants.";
    }
    return null;
  }

  if (!target.beforeId) {
    return "The drop position is no longer available.";
  }
  const items = target.parentId
    ? findItem(collection, target.parentId)
    : null;
  const siblings = target.parentId
    ? items?.type === "folder"
      ? items.items
      : []
    : collection.items;
  if (!siblings.some((item) => item.id === target.beforeId)) {
    return "The drop position is no longer available.";
  }
  if (source.type === "folder" && itemContainsId(source, target.beforeId)) {
    return "A folder cannot be moved into itself or one of its descendants.";
  }
  return null;
}

export function moveItem(
  collection: Collection,
  itemId: string,
  target: TreeItemDropTarget,
): Collection | null {
  if (validateTreeItemMove(collection, itemId, target)) {
    return null;
  }
  if (target.beforeId === itemId) {
    return collection;
  }

  const next = structuredClone(collection) as Collection;
  const sourceParentId = findItemParentId(next, itemId);
  const sourceSiblings = sourceParentId
    ? findFolderIn(next.items, sourceParentId)?.items
    : next.items;
  const sourceIndex = sourceSiblings?.findIndex((item) => item.id === itemId) ?? -1;
  if (!sourceSiblings || sourceIndex === -1) {
    return null;
  }
  const [source] = sourceSiblings.splice(sourceIndex, 1);
  if (!source) {
    return null;
  }

  if (target.position === "inside") {
    if (!target.parentId) {
      next.items.push(source);
      return next;
    }
    const parent = findFolderIn(next.items, target.parentId);
    if (!parent) {
      return null;
    }
    parent.items.push(source);
    return next;
  }

  const targetParentId = target.parentId;
  const destinationSiblings = targetParentId
    ? findFolderIn(next.items, targetParentId)?.items
    : next.items;
  if (!destinationSiblings) {
    return null;
  }
  const targetIndex = destinationSiblings.findIndex(
    (item) => item.id === target.beforeId,
  );
  if (targetIndex === -1) {
    return null;
  }
  destinationSiblings.splice(
    targetIndex + (target.position === "after" ? 1 : 0),
    0,
    source,
  );
  return next;
}

export function updateRequestItem(
  collection: Collection,
  requestId: string,
  request: Request,
): Collection {
  const next = structuredClone(collection) as Collection;
  const replace = (items: Item[]): boolean => {
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (item?.type === "request" && item.id === requestId) {
        items[index] = { type: "request", ...request };
        return true;
      }
      if (item?.type === "folder" && replace(item.items)) {
        return true;
      }
    }
    return false;
  };
  replace(next.items);
  return next;
}

export function renameItem(
  collection: Collection,
  itemId: string,
  name: string,
): Collection {
  const next = structuredClone(collection) as Collection;
  const rename = (items: Item[]): boolean => {
    for (const item of items) {
      if (item.id === itemId) {
        item.name = name;
        return true;
      }
      if (item.type === "folder" && rename(item.items)) {
        return true;
      }
    }
    return false;
  };
  rename(next.items);
  return next;
}

export function collectRequestIds(item: Item): string[] {
  if (item.type === "request") {
    return [item.id];
  }
  return item.items.flatMap(collectRequestIds);
}

export function collectionRequestIds(collection: Collection): string[] {
  return collection.items.flatMap(collectRequestIds);
}

export function countRequests(collection: Collection): number {
  return countRequestsIn(collection.items);
}

function countRequestsIn(items: Item[]): number {
  let count = 0;
  for (const item of items) {
    if (item.type === "request") {
      count += 1;
    } else {
      count += countRequestsIn(item.items);
    }
  }
  return count;
}

export type OrderedRequest = { request: Request; folders: Folder[] };

/**
 * Requests in tree order with the folders that contain them (outer → inner), which is
 * the same inheritance chain the variable and script resolvers use. Restricting to a
 * `folderId` keeps ancestor folders so a folder run resolves like opening it by hand.
 */
export function requestsInOrder(
  collection: Collection,
  folderId?: string | null,
): OrderedRequest[] {
  const out: OrderedRequest[] = [];
  const walk = (items: Item[], chain: Folder[]) => {
    for (const item of items) {
      if (item.type === "request") {
        if (!folderId || chain.some((folder) => folder.id === folderId)) {
          out.push({ request: item, folders: chain });
        }
      } else {
        walk(item.items, [...chain, item]);
      }
    }
  };
  walk(collection.items, []);
  return out;
}

export type FolderOption = { id: string; label: string };
export function listFolders(collection: Collection): FolderOption[] {
  const options: FolderOption[] = [];
  const walk = (items: Item[], prefix: string) => {
    for (const item of items) {
      if (item.type === "folder") {
        const label = prefix ? `${prefix} / ${item.name}` : item.name;
        options.push({ id: item.id, label });
        walk(item.items, label);
      }
    }
  };
  walk(collection.items, "");
  return options;
}

export function newRequestItem(
  name: string,
  method: string,
  rawUrl: string,
  settings: RequestSettings_Serialize = DEFAULT_SETTINGS,
): Extract<Item, { type: "request" }> {
  return {
    type: "request",
    id: newId(),
    name,
    description: "",
    protocol: "http",
    method,
    url: { raw: rawUrl, query: [], pathVariables: [] },
    headers: [],
    body: { mode: "none" },
    auth: { type: "inherit" },
    scripts: { ...DEFAULT_SCRIPTS },
    settings,
  };
}

export function newFolderItem(name: string): Extract<Item, { type: "folder" }> {
  return {
    type: "folder",
    id: newId(),
    name,
    description: "",
    variables: [],
    auth: { type: "inherit" },
    scripts: { ...DEFAULT_SCRIPTS },
    items: [],
  };
}

export function folderChainForRequest(
  collection: Collection,
  requestId: string | null,
): Folder[] {
  if (!requestId) {
    return [];
  }

  const walk = (items: Item[], chain: Folder[]): Folder[] | null => {
    for (const item of items) {
      if (item.type === "request" && item.id === requestId) {
        return chain;
      }
      if (item.type === "folder") {
        const found = walk(item.items, [...chain, item]);
        if (found) {
          return found;
        }
      }
    }
    return null;
  };

  return walk(collection.items, []) ?? [];
}

export function updateFolderVariables(
  collection: Collection,
  folderId: string,
  variables: Variable_Serialize[],
): Collection {
  const next = structuredClone(collection) as Collection;
  const update = (items: Item[]): boolean => {
    for (const item of items) {
      if (item.type === "folder") {
        if (item.id === folderId) {
          item.variables = variables;
          return true;
        }
        if (update(item.items)) {
          return true;
        }
      }
    }
    return false;
  };
  update(next.items);
  return next;
}

export function updateFolderAuth(
  collection: Collection,
  folderId: string,
  auth: Auth_Serialize,
): Collection {
  const next = structuredClone(collection) as Collection;
  const update = (items: Item[]): boolean => {
    for (const item of items) {
      if (item.type === "folder") {
        if (item.id === folderId) {
          item.auth = auth;
          return true;
        }
        if (update(item.items)) {
          return true;
        }
      }
    }
    return false;
  };
  update(next.items);
  return next;
}

export function updateFolderScripts(
  collection: Collection,
  folderId: string,
  scripts: Scripts_Serialize,
): Collection {
  const next = structuredClone(collection) as Collection;
  const update = (items: Item[]): boolean => {
    for (const item of items) {
      if (item.type === "folder") {
        if (item.id === folderId) {
          item.scripts = scripts;
          return true;
        }
        if (update(item.items)) {
          return true;
        }
      }
    }
    return false;
  };
  update(next.items);
  return next;
}

export function updateCollectionVariables(
  collection: Collection,
  variables: Variable_Serialize[],
): Collection {
  return { ...collection, variables };
}

export function draftFromRequest(request: Request): Draft {
  const params =
    request.url.query.length > 0
      ? request.url.query.map((entry) =>
          createRow({
            key: entry.key,
            value: entry.value,
            enabled: entry.enabled,
          }),
        )
      : parseQueryParams(request.url.raw).map((entry) => createRow(entry));

  const headers = request.headers.map((entry) =>
    createRow({
      key: entry.key,
      value: entry.value,
      enabled: entry.enabled,
    }),
  );

  let bodyMode = "none" as Draft["bodyMode"];
  let bodyText = "";
  let bodyLanguage: Draft["bodyLanguage"] = "json";
  let bodyEntries = [createBodyRow()];
  let binaryPath = "";
  let graphqlQuery = "";
  let graphqlVariables = "";
  let graphqlOperationName = "";

  switch (request.body.mode) {
    case "raw":
      bodyMode = "raw";
      bodyText = request.body.content;
      bodyLanguage = normalizeRawLanguage(
        request.body.language,
        request.body.content,
      );
      break;
    case "urlencoded":
      bodyMode = "urlencoded";
      bodyEntries = bodyRowsFromHeaderEntries(request.body.entries);
      break;
    case "formData":
      bodyMode = "formData";
      bodyEntries = bodyRowsFromFormEntries(request.body.entries);
      break;
    case "binary":
      bodyMode = "binary";
      binaryPath = request.body.filePath;
      break;
    case "graphql":
      bodyMode = "graphql";
      graphqlQuery = request.body.query;
      graphqlVariables = request.body.variables;
      graphqlOperationName = request.body.operationName;
      break;
    case "none":
      break;
  }

  return {
    protocol: request.protocol ?? "http",
    method: request.method,
    url: request.url.raw,
    params: ensureTrailingRow(params),
    headers: ensureTrailingRow(headers),
    bodyMode,
    bodyText,
    bodyLanguage,
    bodyEntries: ensureBodyTrailingRow(bodyEntries),
    binaryPath,
    graphqlQuery,
    graphqlVariables,
    graphqlOperationName,
    grpc:
      (request.protocol ?? "http") === "grpc" ? grpcDraftFromSaved(request.grpc) : undefined,
    auth: authFromSaved(request.auth),
    settings: normalizeRequestSettings(request.settings),
    scripts: { ...request.scripts },
  };
}

export function bodyFromDraft(draft: Draft): RequestBody_Serialize {
  switch (draft.bodyMode) {
    case "raw":
      return {
        mode: "raw",
        content: draft.bodyText,
        language: draft.bodyLanguage,
      };
    case "urlencoded":
      return {
        mode: "urlencoded",
        entries: draft.bodyEntries
          .filter((row) => row.key.trim() !== "")
          .map((row) => ({
            key: row.key.trim(),
            value: row.value,
            enabled: row.enabled,
          })),
      };
    case "formData":
      return {
        mode: "formData",
        entries: draft.bodyEntries
          .filter((row) => row.key.trim() !== "")
          .map((row) => ({
            key: row.key.trim(),
            value: row.value,
            enabled: row.enabled,
            type: row.type,
          })),
      };
    case "binary":
      return { mode: "binary", filePath: draft.binaryPath };
    case "graphql":
      return {
        mode: "graphql",
        query: draft.graphqlQuery,
        variables: draft.graphqlVariables,
        operationName: draft.graphqlOperationName,
      };
    case "none":
      return { mode: "none" };
  }
}

export function requestFromDraft(input: {
  requestId: string;
  name: string;
  draft: Draft;
  existing?: Request | null;
}): Request {
  const { requestId, name, draft, existing } = input;
  const query = draft.params
    .filter((row) => row.key.trim() !== "")
    .map((row) => ({
      key: row.key.trim(),
      value: row.value,
      enabled: row.enabled,
    }));

  return {
    id: requestId,
    name,
    description: existing?.description ?? "",
    protocol: draft.protocol,
    method: draft.method,
    url: {
      raw: buildUrlWithParams(draft.url, draft.params),
      query,
      pathVariables: existing?.url.pathVariables ?? [],
    },
    headers: draft.headers
      .filter((row) => row.key.trim() !== "")
      .map((row) => ({
        key: row.key.trim(),
        value: row.value,
        enabled: row.enabled,
      })),
    body: bodyFromDraft(draft),
    grpc: draft.protocol === "grpc" ? grpcConfigFromDraft(draft) : undefined,
    auth: authToPayload(draft.auth),
    scripts: draft.scripts,
    settings: draft.settings,
  };
}
