import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TopBar } from "./TopBar";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("TopBar Windows titlebar", () => {
  it("renders the brand icon and one deep drag region without making controls draggable", () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    vi.stubGlobal("navigator", { userAgent: "Windows" });

    const html = renderToStaticMarkup(createElement(TopBar));

    expect(html).toContain('data-tauri-drag-region="deep"');
    expect(html).toContain("<img");
    expect(html).toContain("Nixman</span>");
    expect(html).toContain('aria-label="Minimize window"');
    expect(html).toContain('aria-label="Maximize window"');
    expect(html).toContain('aria-label="Close window"');
    expect(html).not.toContain('aria-label="Hide sidebar"');
    expect(html).not.toContain('data-tauri-drag-region="deep"><button');
  });

  it("does not add a native drag region outside the Windows desktop shell", () => {
    vi.stubGlobal("window", {});

    const html = renderToStaticMarkup(createElement(TopBar));

    expect(html).not.toContain("data-tauri-drag-region");
    expect(html).not.toContain("<img");
  });
});
