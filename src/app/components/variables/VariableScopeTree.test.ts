import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { VariableScopeOption } from "./VariableDialog";
import { VariableScopeTree } from "./VariableScopeTree";

const options: VariableScopeOption[] = [
  { id: "globals", kind: "globals", label: "Globals", variables: [] },
  {
    id: "collection:c1",
    kind: "collection",
    label: "Collection · My API",
    collectionId: "c1",
    variables: [],
  },
  {
    id: "folder:parent",
    kind: "folder",
    label: "Folder · Parent",
    collectionId: "c1",
    folderId: "parent",
    variables: [],
  },
  {
    id: "folder:child",
    kind: "folder",
    label: "Folder · Child",
    collectionId: "c1",
    folderId: "child",
    parentFolderId: "parent",
    variables: [],
  },
  {
    id: "environment:e1",
    kind: "environment",
    label: "Environment · Staging",
    environmentId: "e1",
    color: "#12AB34",
    variables: [],
  },
];

describe("VariableScopeTree", () => {
  it("renders nested folder scopes and colored tags", () => {
    const html = renderToStaticMarkup(
      createElement(VariableScopeTree, {
        options,
        value: "folder:child",
        onChange: () => undefined,
      }),
    );

    expect(html).toContain('role="tree"');
    expect(html).toContain("My API");
    expect(html).toContain("Parent");
    expect(html).toContain("Child");
    expect(html).toContain("Staging");
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain("var(--var-folder)");
    expect(html).toContain("#12ab34");
  });
});
