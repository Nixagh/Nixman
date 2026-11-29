import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { newFolderItem, newRequestItem } from "@/lib/collection";
import type { Collection_Serialize } from "@/lib/ipc/bindings";

import { FolderTree } from "./FolderTree";

function collection(): Collection_Serialize {
  const child = { ...newFolderItem("Child"), id: "folder-child" };
  const parent = {
    ...newFolderItem("Parent"),
    id: "folder-parent",
    items: [child, newRequestItem("Hidden request", "GET", "https://example.test")],
  };
  return {
    schemaVersion: 2,
    kind: "collection",
    id: "collection-1",
    name: "My API",
    description: "",
    variables: [],
    auth: { type: "none" },
    scripts: { preRequest: "", tests: "" },
    items: [parent],
  };
}

describe("FolderTree", () => {
  it("renders selected nested folders and omits requests", () => {
    const html = renderToStaticMarkup(
      createElement(FolderTree, {
        collections: [collection()],
        collectionId: "collection-1",
        folderId: "folder-child",
        onSelect: () => undefined,
      }),
    );

    expect(html).toContain('role="tree"');
    expect(html).toContain("My API");
    expect(html).toContain("Parent");
    expect(html).toContain("Child");
    expect(html).toContain('aria-selected="true"');
    expect(html).not.toContain("Hidden request");
  });

  it("shows an empty collection as a selectable root", () => {
    const empty: Collection_Serialize = {
      ...collection(),
      items: [],
    };
    const html = renderToStaticMarkup(
      createElement(FolderTree, {
        collections: [empty],
        collectionId: empty.id,
        folderId: null,
        onSelect: () => undefined,
      }),
    );

    expect(html).toContain("My API");
    expect(html).toContain('aria-selected="true"');
  });
});
