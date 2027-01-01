import type { MatterMilestone } from "@dokod/sdk";
import type { MilestoneOrigin, MilestoneOwnerEntry } from "./matterMilestonePrompt";

export interface MatterTimelineGroup {
  readonly id: string;
  readonly origin?: MilestoneOrigin;
  /** Every sentence of the owner's behind the group, newest first; they share the one result below them. */
  readonly ownerPrompts: readonly MilestoneOwnerEntry[];
  /** Latest step of each distinct visible task (or standalone decision) in this prompt group, newest first. */
  readonly primaryItems: readonly MatterMilestone[];
  /** Secondary process steps (failed predecessors under the same source, earlier steps of the same task, linked decisions) in chronological order. */
  readonly trail: readonly MatterMilestone[];
}

interface MutableGroup {
  readonly id: string;
  readonly origin?: MilestoneOrigin;
  readonly ownerPrompts: Map<string, MilestoneOwnerEntry>;
  readonly primaryItems: MatterMilestone[];
  readonly primaryTaskIds: Set<string>;
  readonly allTaskIds: Set<string>;
  readonly sourceInputIds: Set<string>;
  readonly sourceRunIds: Set<string>;
  readonly trailNewestFirst: MatterMilestone[];
}

function recordOwnerPrompts(group: MutableGroup, origin: MilestoneOrigin | undefined) {
  if (origin?.kind !== "owner_prompt") return;
  for (const prompt of origin.prompts) {
    if (!group.ownerPrompts.has(prompt.messageId)) group.ownerPrompts.set(prompt.messageId, prompt);
  }
}

function recordGroupKeys(group: MutableGroup, item: MatterMilestone) {
  if (item.taskThreadId) group.allTaskIds.add(item.taskThreadId);
  if (item.sourceInputId) group.sourceInputIds.add(item.sourceInputId);
  if (item.sourceRunId) group.sourceRunIds.add(item.sourceRunId);
}

/**
 * Groups newest-first Matter milestones into origin-first timeline entries using explicit links only:
 * - Milestones sharing the same origin, task thread, or causal source (`sourceInputId`/`sourceRunId`)
 *   belong to one group.
 * - Distinct non-failed tasks dispatched by the same origin or causal source each keep their latest step visible in
 *   `primaryItems`.
 * - Earlier steps of the same task thread, failed predecessors under the same origin/source, and linked decisions
 *   fold into `trail` so failure/handoff history stays expandable.
 * - Empty steps whose sentences are listed with the step that did the work are left out.
 * - Unrelated decisions or tasks without an explicit link remain standalone groups.
 */
export function groupMatterTimelineMilestones(
  displayMilestones: readonly MatterMilestone[],
  originByMilestoneId: ReadonlyMap<string, MilestoneOrigin>,
  isFailedMilestone: (milestone: MatterMilestone) => boolean,
): readonly MatterTimelineGroup[] {
  const groups: MutableGroup[] = [];

  for (const item of displayMilestones) {
    const origin = originByMilestoneId.get(item.id);
    if (origin?.kind === "owner_prompt" && origin.absorbedBy) continue;
    const current = groups.at(-1);

    const sameOrigin = Boolean(
      current && origin && current.origin && origin.groupKey === current.origin.groupKey,
    );
    const sameTask = Boolean(current && item.taskThreadId && current.allTaskIds.has(item.taskThreadId));
    const consecutiveTaskContinuation = Boolean(
      sameTask &&
        origin?.kind === "continue_previous" &&
        current?.origin?.kind === "continue_previous",
    );
    const hasDifferentOrigin = Boolean(
      origin && (!current?.origin || (!sameOrigin && !consecutiveTaskContinuation)),
    );

    const sameCausalSource = Boolean(
      current &&
        ((item.sourceInputId && current.sourceInputIds.has(item.sourceInputId)) ||
          (item.sourceRunId && current.sourceRunIds.has(item.sourceRunId))),
    );

    const shouldAttach =
      Boolean(current) && !hasDifferentOrigin && (sameOrigin || sameTask || sameCausalSource);

    if (shouldAttach && current) {
      const isDistinctActiveTask =
        (sameOrigin || sameCausalSource) &&
        item.kind === "task_step" &&
        Boolean(item.taskThreadId) &&
        !current.primaryTaskIds.has(item.taskThreadId) &&
        !isFailedMilestone(item);

      if (isDistinctActiveTask) {
        current.primaryItems.push(item);
        current.primaryTaskIds.add(item.taskThreadId);
      } else {
        current.trailNewestFirst.push(item);
      }
      recordGroupKeys(current, item);
      recordOwnerPrompts(current, origin);
    } else {
      const primaryTaskIds = new Set<string>();
      const allTaskIds = new Set<string>();
      const sourceInputIds = new Set<string>();
      const sourceRunIds = new Set<string>();
      if (item.taskThreadId) {
        primaryTaskIds.add(item.taskThreadId);
        allTaskIds.add(item.taskThreadId);
      }
      if (item.sourceInputId) sourceInputIds.add(item.sourceInputId);
      if (item.sourceRunId) sourceRunIds.add(item.sourceRunId);
      const group: MutableGroup = {
        id: item.id,
        origin,
        ownerPrompts: new Map(),
        primaryItems: [item],
        primaryTaskIds,
        allTaskIds,
        sourceInputIds,
        sourceRunIds,
        trailNewestFirst: [],
      };
      recordOwnerPrompts(group, origin);
      groups.push(group);
    }
  }

  return groups.map((group) => ({
    id: group.id,
    origin: group.origin,
    ownerPrompts: [...group.ownerPrompts.values()].sort((a, b) => b.saidAtMs - a.saidAtMs),
    primaryItems: group.primaryItems,
    trail: [...group.trailNewestFirst].reverse(),
  }));
}
