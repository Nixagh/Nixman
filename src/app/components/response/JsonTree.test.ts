import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { JsonTree } from "./JsonTree";

const SOURCE = JSON.stringify({
  data: { items: [{ id: 7, sku: "A-1" }, { id: 8 }] },
  token: "eyJabc",
  flag: true,
  missing: null,
});

const render = (source: string, filter = "") =>
  renderToStaticMarkup(
    createElement(JsonTree, { source, filter, onSetVariable: () => undefined }),
  );

describe("response json tree", () => {
  it("shows the top level and hides what is collapsed", () => {
    const html = render(SOURCE);
    expect(html).toContain(">data<");
    expect(html).toContain(">token<");
    expect(html).toContain(">flag<");
    expect(html).toContain(">missing<");
    expect(html).not.toContain(">sku<");
    expect(html).toContain("1 keys");
    expect(html).toContain("&quot;eyJabc&quot;");
  });

  it("offers to lift any row into a variable", () => {
    const html = render(SOURCE);
    expect(html).toContain('aria-label="Set data as variable"');
    expect(html).toContain('aria-label="Set token as variable"');
    expect(html).toContain('aria-label="Set root as variable"');
    expect(html).toContain('aria-label="Collapse root"');
  });

  it("follows the filter down to the matched value", () => {
    const html = render(SOURCE, "data.items[0].sku");
    expect(html).toContain("A-1");
    expect(html).not.toContain(">token<");
  });

  it("reports a filter that matches nothing", () => {
    expect(render(SOURCE, "data.missing")).toContain("matched nothing");
  });

  it("does not claim the body is broken when only the path is", () => {
    const html = render(SOURCE, "data[");
    expect(html).toContain("matched nothing");
    expect(html).not.toContain("could not be parsed");
  });

  it("says so when the body is not JSON", () => {
    expect(render("<html/>")).toContain("could not be parsed");
  });

  it("keeps deep rows out of the markup until they are opened", () => {
    const html = render(JSON.stringify({ list: Array.from({ length: 3 }, (_, i) => i) }));
    expect(html).toContain("3 items");
    expect(html).not.toContain('aria-label="Set 2 as variable"');
  });
});
