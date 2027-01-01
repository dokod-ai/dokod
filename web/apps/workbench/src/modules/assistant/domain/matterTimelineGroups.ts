import type { MatterMilestone } from "@dokod/sdk";
import type { MilestoneOwnerPrompt } from "./matterMilestonePrompt";

export interface MatterTimelineGroup {
  readonly id: string;
  readonly ownerPrompt?: MilestoneOwnerPrompt;
  /** Latest step of each distinct visible task (or standalone decision) in this prompt group, newest first. */
  readonly primaryItems: readonly MatterMilestone[];
  /** Secondary process steps (failed predecessors under the same source, earlier steps of the same task, linked decisions) in chronological order. */
  readonly trail: readonly MatterMilestone[];
}

interface MutableGroup {
  readonly id: string;
  readonly ownerPrompt?: MilestoneOwnerPrompt;
  readonly primaryItems: MatterMilestone[];
  readonly primaryTaskIds: Set<string>;
  readonly allTaskIds: Set<string>;
  readonly sourceInputIds: Set<string>;
  readonly sourceRunIds: Set<string>;
  readonly trailNewestFirst: MatterMilestone[];
}

function recordGroupKeys(group: MutableGroup, item: MatterMilestone) {
  if (item.taskThreadId) group.allTaskIds.add(item.taskThreadId);
  if (item.sourceInputId) group.sourceInputIds.add(item.sourceInputId);
  if (item.sourceRunId) group.sourceRunIds.add(item.sourceRunId);
}

/**
 * Groups newest-first Matter milestones into prompt-first timeline entries using explicit links only:
 * - Milestones sharing the same owner prompt message, task thread, or causal source (`sourceInputId`/`sourceRunId`)
 *   belong to one group.
 * - Distinct non-failed tasks dispatched by the same prompt or causal source each keep their latest step visible in
 *   `primaryItems`.
 * - Earlier steps of the same task thread, failed predecessors under the same prompt/source, and linked decisions
 *   fold into `trail` so failure/handoff history stays expandable.
 * - Unrelated decisions or tasks without an explicit link remain standalone groups.
 */
export function groupMatterTimelineMilestones(
  displayMilestones: readonly MatterMilestone[],
  promptByMilestoneId: ReadonlyMap<string, MilestoneOwnerPrompt>,
  isFailedMilestone: (milestone: MatterMilestone) => boolean,
): readonly MatterTimelineGroup[] {
  const groups: MutableGroup[] = [];

  for (const item of displayMilestones) {
    const prompt = promptByMilestoneId.get(item.id);
    const current = groups.at(-1);

    const samePrompt = Boolean(
      current && prompt && current.ownerPrompt && prompt.messageId === current.ownerPrompt.messageId,
    );
    const hasDifferentPrompt = Boolean(prompt && (!current?.ownerPrompt || !samePrompt));

    const sameTask = Boolean(current && item.taskThreadId && current.allTaskIds.has(item.taskThreadId));
    const sameCausalSource = Boolean(
      current &&
        ((item.sourceInputId && current.sourceInputIds.has(item.sourceInputId)) ||
          (item.sourceRunId && current.sourceRunIds.has(item.sourceRunId))),
    );

    const shouldAttach =
      Boolean(current) && !hasDifferentPrompt && (samePrompt || sameTask || sameCausalSource);

    if (shouldAttach && current) {
      const isDistinctActiveTask =
        (samePrompt || sameCausalSource) &&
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
      groups.push({
        id: item.id,
        ownerPrompt: prompt,
        primaryItems: [item],
        primaryTaskIds,
        allTaskIds,
        sourceInputIds,
        sourceRunIds,
        trailNewestFirst: [],
      });
    }
  }

  return groups.map((group) => ({
    id: group.id,
    ownerPrompt: group.ownerPrompt,
    primaryItems: group.primaryItems,
    trail: [...group.trailNewestFirst].reverse(),
  }));
}
