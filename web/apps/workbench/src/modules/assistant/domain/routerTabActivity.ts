import { resolveThreadExecutionStatus, type AgentWorkbenchService, type ListedThreads } from "../../agent/contract";
import type { AgentHandoff } from "../../handoffs/contract";
import type { AssistantSnapshot } from "../contract";
import type { RouterConversationActivity, RouterConversationsSnapshot } from "./routerConversations";
import { resolveHandoffExecutionStatus } from "./handoffExecutionStatus";

export function resolveRouterTabActivities(
  assistant: Pick<AssistantSnapshot, "agent" | "routerViews" | "selectedRouterConversationId">,
  tabs: RouterConversationsSnapshot,
  { byId: directory, sections }: ListedThreads,
  computers: AgentWorkbenchService["computers"]["store"]["directory"],
  selectedHandoffs: readonly AgentHandoff[],
): Readonly<Record<string, RouterConversationActivity>> {
  const knownComputerIds = computers.synced
    ? new Set(computers.computers.map(computer => computer.computerId))
    : null;
  const activeExhaustive = sections.active.loaded && !sections.active.cursor;
  const activity: Record<string, RouterConversationActivity> = {};

  for (const router of assistant.agent?.routers ?? []) {
    const id = router.routerConversationId;
    const thread = directory.get(id);
    const own = tabs.runActivity[id] || (thread ? resolveThreadExecutionStatus(thread, null) : undefined);
    const handoffs = assistant.routerViews[id]?.handoffs ??
      (id === assistant.selectedRouterConversationId ? selectedHandoffs : []);
    // Read before the `||` chains: the topbar redraws only for snapshot fields that were read.
    const { queuedInputs, runningRunId } = router;
    const pendingQuestion = tabs.pendingQuestions[id];
    let waiting = own === "waiting" || pendingQuestion;
    let running = own === "running" || own === "stopping" || Boolean(queuedInputs) ||
      (tabs.runActivity[id] === undefined && Boolean(runningRunId));
    let latestTaskTime = "";
    let latestTaskFailed = false;

    for (const handoff of handoffs) {
      const task = handoff.taskThreadId ? directory.get(handoff.taskThreadId) : undefined;
      const status = resolveHandoffExecutionStatus(handoff, task, knownComputerIds,
        resolveThreadExecutionStatus, activeExhaustive);
      if (status === "waiting") waiting = true;
      if (status === "running" || status === "stopping") running = true;
      const time = task?.progress?.lastActivityAt || handoff.updatedAt;
      if (status && time > latestTaskTime) {
        latestTaskTime = time;
        latestTaskFailed = status === "failed";
      }
    }

    if (waiting) activity[id] = "waiting";
    else if (running) activity[id] = "running";
    else if (own === "failed" || latestTaskFailed) activity[id] = "failed";
  }
  return activity;
}
