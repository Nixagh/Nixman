import { useMemo } from "react";

import { findCollection } from "@/lib/collection";
import { useLibraryStore } from "@/stores/library";
import {
  planForRun,
  planTree,
  useRunnerStore,
  type PlanNode,
} from "@/stores/runner";

export type RunnerPlan = {
  nodes: PlanNode[];
  allIds: string[];
  skipped: number;
  chosen: Set<string>;
  running: boolean;
};

/**
 * The plan the runner would execute right now, shared by the sidebar picker and the
 * screen footer so both count the same steps.
 */
export function useRunnerPlan(): RunnerPlan {
  const collections = useLibraryStore((state) => state.collections);
  const target = useRunnerStore((state) => state.target);
  const selected = useRunnerStore((state) => state.selected);
  const phase = useRunnerStore((state) => state.phase);

  const { nodes, allIds, skipped } = useMemo(() => {
    const collection = target ? findCollection(collections, target.collectionId) : null;
    if (!collection || !target) {
      return { nodes: [] as PlanNode[], allIds: [] as string[], skipped: 0 };
    }
    const runnable = planForRun(collection, target.folderId, null);
    return {
      nodes: planTree(collection, target.folderId),
      allIds: runnable.plan.map((entry) => entry.request.id),
      skipped: runnable.skipped,
    };
  }, [collections, target]);

  const chosen = useMemo(
    () => new Set(selected === null ? allIds : selected.filter((id) => allIds.includes(id))),
    [allIds, selected],
  );

  return {
    nodes,
    allIds,
    skipped,
    chosen,
    running: phase === "running" || phase === "paused",
  };
}
