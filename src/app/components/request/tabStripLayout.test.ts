import { describe, expect, it } from "vitest";

import { partitionTabStrip, reorderTabs, sameTabStripLayout } from "./tabStripLayout";

const tabs = ["a", "b", "c", "d"].map((id) => ({ id }));
const widths = [80, 80, 80, 80];

describe("sameTabStripLayout", () => {
  it("detects tab state changes even when ids and order stay the same", () => {
    const before = [{ id: "a", dirty: true }];
    const after = [{ id: "a", dirty: false }];
    expect(
      sameTabStripLayout(
        { visible: before, hidden: [] },
        { visible: after, hidden: [] },
      ),
    ).toBe(false);
  });

  it("keeps the current layout when tab references are unchanged", () => {
    const current = { visible: tabs, hidden: [] };
    expect(sameTabStripLayout(current, { visible: tabs, hidden: [] })).toBe(true);
  });
});

describe("reorderTabs", () => {
  const reorder = (
    draggedId: string,
    targetId: string,
    position: "before" | "after",
    visibleIds = ["a", "b", "c", "d"],
  ) => reorderTabs({ tabs, visibleIds, draggedId, targetId, position });

  it("moves a tab before another tab", () => {
    expect(reorder("d", "b", "before").map((tab) => tab.id)).toEqual([
      "a", "d", "b", "c",
    ]);
  });

  it("moves a tab after another tab", () => {
    expect(reorder("a", "c", "after").map((tab) => tab.id)).toEqual([
      "b", "c", "a", "d",
    ]);
  });

  it("leaves the order unchanged for the same source and target", () => {
    expect(reorder("b", "b", "after")).toBe(tabs);
  });

  it.each([
    ["missing", "b"],
    ["a", "missing"],
    ["e", "f"],
  ])("ignores invalid ids (%s, %s)", (draggedId, targetId) => {
    expect(reorder(draggedId, targetId, "before")).toBe(tabs);
  });

  it("leaves hidden tabs in their original order", () => {
    expect(reorder("a", "b", "after", ["a", "b"]).map((tab) => tab.id)).toEqual([
      "b", "a", "c", "d",
    ]);
  });

  it("preserves hidden tab positions and order while reordering visible slots", () => {
    const items = ["a", "hidden-1", "b", "hidden-2", "c", "d"].map((id) => ({ id }));
    expect(
      reorderTabs({
        tabs: items,
        visibleIds: ["a", "b", "c", "d"],
        draggedId: "d",
        targetId: "a",
        position: "before",
      }).map((tab) => tab.id),
    ).toEqual(["d", "hidden-1", "a", "hidden-2", "b", "c"]);
  });

  it("reorders a sliding visible window without disturbing preceding tabs", () => {
    expect(
      reorderTabs({
        tabs,
        visibleIds: ["c", "d"],
        draggedId: "d",
        targetId: "c",
        position: "before",
      }).map((tab) => tab.id),
    ).toEqual(["a", "b", "d", "c"]);
  });
});

describe("partitionTabStrip", () => {
  it("keeps every tab visible when they fit", () => {
    expect(
      partitionTabStrip({
        tabs,
        widths,
        viewportWidth: 400,
        activeId: "a",
      }),
    ).toEqual({ visible: tabs, hidden: [] });
  });

  it("reserves space for the overflow trigger", () => {
    const result = partitionTabStrip({
      tabs,
      widths,
      viewportWidth: 250,
      activeId: "a",
    });
    expect(result.visible.map((tab) => tab.id)).toEqual(["a", "b"]);
    expect(result.hidden.map((tab) => tab.id)).toEqual(["c", "d"]);
  });

  it("slides the visible window to keep the active tab visible", () => {
    const result = partitionTabStrip({
      tabs,
      widths,
      viewportWidth: 250,
      activeId: "d",
    });
    expect(result.visible.map((tab) => tab.id)).toEqual(["c", "d"]);
    expect(result.hidden.map((tab) => tab.id)).toEqual(["a", "b"]);
  });

  it("uses only the overflow menu when no tab fits", () => {
    const result = partitionTabStrip({
      tabs,
      widths,
      viewportWidth: 70,
      activeId: "c",
    });
    expect(result.visible).toEqual([]);
    expect(result.hidden).toEqual(tabs);
  });
});
