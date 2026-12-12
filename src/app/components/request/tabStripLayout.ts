export type TabStripLayoutInput<Item extends { id: string }> = {
  tabs: Item[];
  widths: number[];
  viewportWidth: number;
  activeId: string | null;
  newButtonWidth?: number;
  overflowButtonWidth?: number;
  gap?: number;
};

export type TabStripLayout<Item> = {
  visible: Item[];
  hidden: Item[];
};

export type TabDropPosition = "before" | "after";

export function sameTabStripLayout<Item>(
  current: TabStripLayout<Item>,
  next: TabStripLayout<Item>,
): boolean {
  return (
    current.visible.length === next.visible.length &&
    current.hidden.length === next.hidden.length &&
    current.visible.every((tab, index) => tab === next.visible[index]) &&
    current.hidden.every((tab, index) => tab === next.hidden[index])
  );
}

export type ReorderTabsInput<Item extends { id: string }> = {
  tabs: Item[];
  visibleIds: string[];
  draggedId: string;
  targetId: string;
  position: TabDropPosition;
};

/** Reorders visible slots without moving hidden tabs or changing their order. */
export function reorderTabs<Item extends { id: string }>({
  tabs,
  visibleIds,
  draggedId,
  targetId,
  position,
}: ReorderTabsInput<Item>): Item[] {
  if (draggedId === targetId) {
    return tabs;
  }

  const visible = new Set(visibleIds);
  const slots = tabs.flatMap((tab, index) =>
    visible.has(tab.id) ? [{ tab, index }] : [],
  );
  const draggedIndex = slots.findIndex(({ tab }) => tab.id === draggedId);
  const targetIndex = slots.findIndex(({ tab }) => tab.id === targetId);
  if (draggedIndex < 0 || targetIndex < 0) {
    return tabs;
  }

  const reordered = slots.map(({ tab }) => tab);
  const dragged = reordered.splice(draggedIndex, 1)[0];
  if (!dragged) {
    return tabs;
  }
  const insertionIndex =
    reordered.findIndex((tab) => tab.id === targetId) +
    (position === "after" ? 1 : 0);
  reordered.splice(insertionIndex, 0, dragged);
  if (reordered.every((tab, index) => tab.id === slots[index]?.tab.id)) {
    return tabs;
  }

  const result = [...tabs];
  slots.forEach(({ index }, slotIndex) => {
    const tab = reordered[slotIndex];
    if (tab) {
      result[index] = tab;
    }
  });
  return result;
}

export function partitionTabStrip<Item extends { id: string }>({
  tabs,
  widths,
  viewportWidth,
  activeId,
  newButtonWidth = 24,
  overflowButtonWidth = 40,
  gap = 4,
}: TabStripLayoutInput<Item>): TabStripLayout<Item> {
  if (tabs.length === 0) {
    return { visible: [], hidden: [] };
  }
  const available = Math.max(0, viewportWidth - newButtonWidth - gap);
  const totalWidth =
    widths.reduce((sum, width) => sum + width, 0) + gap * Math.max(0, tabs.length - 1);
  if (totalWidth <= available) {
    return { visible: tabs, hidden: [] };
  }

  const overflowSpace = overflowButtonWidth + gap;
  let count = 0;
  let used = 0;
  for (let index = 0; index < tabs.length; index += 1) {
    const width = widths[index] ?? 0;
    const next = used + (count > 0 ? gap : 0) + width;
    if (next > available - overflowSpace) {
      break;
    }
    count += 1;
    used = next;
  }

  if (count === 0) {
    return { visible: [], hidden: tabs };
  }

  const activeIndex = tabs.findIndex((tab) => tab.id === activeId);
  const start =
    activeIndex >= count
      ? Math.min(tabs.length - count, activeIndex - count + 1)
      : 0;
  const visibleIds = new Set(
    tabs.slice(start, start + count).map((tab) => tab.id),
  );
  return {
    visible: tabs.filter((tab) => visibleIds.has(tab.id)),
    hidden: tabs.filter((tab) => !visibleIds.has(tab.id)),
  };
}
