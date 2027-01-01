import { resolveThreadDisplayModel, threadDisplayModelLabel } from "../../../shared/chat/compactModelLabel";
import type { TaskAgentLabel } from "../../agent/contract";
import type { AgentHandoff } from "../../handoffs/contract";

/** The latest handoff of each Task in `taskIds`; a later list replaces an earlier copy of the same handoff. */
export function latestTaskHandoffs(
  lists: Iterable<readonly AgentHandoff[]>,
  taskIds: ReadonlySet<string>,
): ReadonlyMap<string, AgentHandoff> {
  const byId = new Map<string, AgentHandoff>();
  for (const list of lists) {
    for (const handoff of list) {
      if (handoff.handoffId && taskIds.has(handoff.taskThreadId)) byId.set(handoff.handoffId, handoff);
    }
  }
  const updatedAt = (handoff: AgentHandoff) => Date.parse(handoff.updatedAt || "") || 0;
  const latest = new Map<string, AgentHandoff>();
  for (const handoff of byId.values()) {
    if (handoff.taskThreadStatus === "deleted") continue;
    const existing = latest.get(handoff.taskThreadId);
    if (!existing || updatedAt(handoff) >= updatedAt(existing)) latest.set(handoff.taskThreadId, handoff);
  }
  return latest;
}

/** The Agent and model each Task's handoff names, by the same rule as a Task the directory holds. */
export function handoffTaskAgents(
  handoffs: ReadonlyMap<string, AgentHandoff>,
): Readonly<Record<string, TaskAgentLabel>> {
  const agents: Record<string, TaskAgentLabel> = {};
  for (const [taskId, handoff] of handoffs) {
    const agentKey = handoff.agentKey?.trim();
    if (!agentKey) continue;
    agents[taskId] = { agentKey, modelLabel: threadDisplayModelLabel(resolveThreadDisplayModel(handoff)) };
  }
  return agents;
}
