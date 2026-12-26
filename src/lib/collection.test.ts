import { describe, expect, it } from "vitest";

import {
  findItemParentId,
  draftFromRequest,
  itemAncestorIds,
  itemContainsId,
  moveItem,
  newFolderItem,
  newRequestItem,
  requestFromDraft,
  requestsInOrder,
  treeItemDropPosition,
  validateTreeItemMove,
} from "./collection";
import type { Collection_Serialize as Collection } from "./ipc/bindings";

function collection(): Collection {
  return {
    schemaVersion: 1,
    kind: "collection",
    id: "collection",
    name: "Collection",
    description: "",
    variables: [],
    auth: { type: "inherit" },
    scripts: { preRequest: "", tests: "" },
    items: [],
  };
}

function ids(items: Collection["items"]): string[] {
  return items.map((item) =>
    item.type === "folder" ? `${item.id}[${ids(item.items)}]` : item.id,
  );
}

describe("collection request protocol", () => {
  it("defaults new requests to HTTP", () => {
    expect(newRequestItem("Request", "GET", "").protocol).toBe("http");
  });

  it("preserves WebSocket protocol and connection settings through drafts", () => {
    const request = newRequestItem("Socket", "GET", "wss://example.test", {
      followRedirects: true,
      maxRedirects: 10,
      timeoutMs: 30_000,
      connectTimeoutMs: 2_500,
      subprotocols: ["chat"],
      verifyTls: false,
      http2: true,
    });
    request.protocol = "websocket";

    const draft = draftFromRequest(request);
    expect(draft.protocol).toBe("websocket");
    expect(draft.settings).toMatchObject({
      connectTimeoutMs: 2_500,
      subprotocols: ["chat"],
    });

    const converted = requestFromDraft({
      requestId: request.id,
      name: request.name,
      draft,
    });
    expect(converted.protocol).toBe("websocket");
    expect(converted.settings).toEqual(draft.settings);
  });
});

describe("collection tree reveal", () => {
  it("returns the folder path from the root down to a request", () => {
    const base = collection();
    const deep = newRequestItem("Deep", "GET", "");
    const nested = newFolderItem("Nested");
    nested.items.push(deep);
    const outer = newFolderItem("Outer");
    outer.items.push(nested);
    const root = newRequestItem("Root", "GET", "");
    base.items.push(root, outer);

    expect(itemAncestorIds(base, root.id)).toEqual([]);
    expect(itemAncestorIds(base, deep.id)).toEqual([outer.id, nested.id]);
    expect(itemAncestorIds(base, "missing")).toEqual([]);
  });
});

describe("collection run order", () => {
  it("lists requests in tree order with their folder chain", () => {
    const base = collection();
    const deep = newRequestItem("Deep", "GET", "");
    const nested = newFolderItem("Nested");
    nested.items.push(deep);
    const outer = newFolderItem("Outer");
    outer.items.push(newRequestItem("Shallow", "GET", ""), nested);
    const root = newRequestItem("Root", "GET", "");
    base.items.push(root, outer);

    const ordered = requestsInOrder(base);
    expect(ordered.map((entry) => entry.request.name)).toEqual([
      "Root",
      "Shallow",
      "Deep",
    ]);
    expect(ordered.map((entry) => entry.folders.map((folder) => folder.name))).toEqual([
      [],
      ["Outer"],
      ["Outer", "Nested"],
    ]);
  });

  it("keeps ancestor folders when restricted to one folder", () => {
    const base = collection();
    const deep = newRequestItem("Deep", "GET", "");
    const nested = newFolderItem("Nested");
    nested.items.push(deep);
    const outer = newFolderItem("Outer");
    outer.items.push(nested);
    base.items.push(newRequestItem("Root", "GET", ""), outer);

    expect(requestsInOrder(base, nested.id).map((entry) => entry.request.name)).toEqual([
      "Deep",
    ]);
    expect(requestsInOrder(base, nested.id)[0]!.folders.map((folder) => folder.id)).toEqual(
      [outer.id, nested.id],
    );
    expect(requestsInOrder(base, outer.id)).toHaveLength(1);
    expect(requestsInOrder(base, "missing")).toHaveLength(0);
  });
});

describe("collection tree moves", () => {
  it("appends requests and folders to a destination folder", () => {
    const original = collection();
    const first = newFolderItem("First");
    const nested = newFolderItem("Nested");
    const request = newRequestItem("Request", "GET", "");
    const destination = newFolderItem("Destination");
    nested.items.push(request);
    first.items.push(nested);
    original.items = [first, destination];

    const moved = moveItem(original, first.id, {
      parentId: destination.id,
      position: "inside",
    });

    expect(moved && ids(moved.items)).toEqual([
      `${destination.id}[${first.id}[${nested.id}[${request.id}]]]`,
    ]);
    expect(original.items).toHaveLength(2);

    const appendedRequest = moveItem(original, request.id, {
      parentId: destination.id,
      position: "inside",
    });
    const destinationAfterRequest = appendedRequest?.items[1];
    expect(
      destinationAfterRequest?.type === "folder" &&
        ids(destinationAfterRequest.items),
    ).toEqual([request.id]);
  });

  it("reorders before and after siblings, including nested rows", () => {
    const original = collection();
    const first = newRequestItem("First", "GET", "");
    const second = newRequestItem("Second", "GET", "");
    const third = newRequestItem("Third", "GET", "");
    const folder = newFolderItem("Folder");
    folder.items = [first, second, third];
    original.items = [folder];

    const before = moveItem(original, third.id, {
      parentId: folder.id,
      beforeId: first.id,
      position: "before",
    });
    const after = moveItem(original, first.id, {
      parentId: folder.id,
      beforeId: third.id,
      position: "after",
    });

    const beforeFolder = before?.items[0];
    const afterFolder = after?.items[0];
    expect(beforeFolder?.type === "folder" && ids(beforeFolder.items)).toEqual([
      third.id,
      first.id,
      second.id,
    ]);
    expect(afterFolder?.type === "folder" && ids(afterFolder.items)).toEqual([
      second.id,
      third.id,
      first.id,
    ]);
  });

  it("supports reordering at collection root but does not drag collections", () => {
    const original = collection();
    const first = newRequestItem("First", "GET", "");
    const second = newRequestItem("Second", "GET", "");
    original.items = [first, second];

    const moved = moveItem(original, second.id, {
      parentId: null,
      beforeId: first.id,
      position: "before",
    });

    expect(moved && ids(moved.items)).toEqual([second.id, first.id]);
  });

  it("rejects self, descendant, invalid parent and stale target moves", () => {
    const original = collection();
    const parent = newFolderItem("Parent");
    const child = newFolderItem("Child");
    parent.items = [child];
    original.items = [parent];

    expect(
      validateTreeItemMove(original, parent.id, {
        parentId: parent.id,
        position: "inside",
      }),
    ).toMatch(/itself/);
    expect(
      validateTreeItemMove(original, parent.id, {
        parentId: child.id,
        position: "inside",
      }),
    ).toMatch(/descendants/);
    expect(
      validateTreeItemMove(original, parent.id, {
        parentId: child.id,
        beforeId: child.id,
        position: "before",
      }),
    ).not.toBeNull();
    expect(
      validateTreeItemMove(original, child.id, {
        parentId: "missing",
        position: "inside",
      }),
    ).toMatch(/no longer exists/);
    expect(
      validateTreeItemMove(original, child.id, {
        parentId: parent.id,
        beforeId: "missing",
        position: "after",
      }),
    ).toMatch(/no longer available/);
    expect(
      moveItem(original, parent.id, {
        parentId: child.id,
        position: "inside",
      }),
    ).toBeNull();
    expect(original.items[0]).toBe(parent);
  });

  it("treats a drop on the dragged row as a no-op", () => {
    const original = collection();
    const request = newRequestItem("Request", "GET", "");
    original.items = [request];

    expect(
      validateTreeItemMove(original, request.id, {
        parentId: null,
        beforeId: request.id,
        position: "after",
      }),
    ).toBeNull();
    expect(
      moveItem(original, request.id, {
        parentId: null,
        beforeId: request.id,
        position: "after",
      }),
    ).toBe(original);
  });

  it("finds parents and descendants without mutating the tree", () => {
    const original = collection();
    const parent = newFolderItem("Parent");
    const child = newFolderItem("Child");
    const request = newRequestItem("Request", "GET", "");
    child.items = [request];
    parent.items = [child];
    original.items = [parent];

    expect(findItemParentId(original, parent.id)).toBeNull();
    expect(findItemParentId(original, child.id)).toBe(parent.id);
    expect(findItemParentId(original, request.id)).toBe(child.id);
    expect(findItemParentId(original, "missing")).toBeUndefined();
    expect(itemContainsId(parent, request.id)).toBe(true);
    expect(itemContainsId(child, parent.id)).toBe(false);
  });

  it("chooses the insertion side from the row midpoint", () => {
    expect(treeItemDropPosition(99, 100, 28)).toBe("before");
    expect(treeItemDropPosition(113, 100, 28)).toBe("before");
    expect(treeItemDropPosition(115, 100, 28)).toBe("after");
    expect(treeItemDropPosition(140, 100, 28)).toBe("after");
  });
});
