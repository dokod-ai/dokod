import type { AgentHandoff, RouterRunTaskLink } from "../../handoffs/contract";

export const questionAttachmentId = (replyId: string) => `question:${replyId}`;

export function conversationDispatches<T extends Pick<AgentHandoff, "routerConversationId" | "taskThreadStatus">>(
  handoffs: readonly T[],
  routerConversationId: string,
  allowedRouterConversationIds?: ReadonlySet<string>,
): T[] {
  return handoffs.filter(
    handoff =>
      (allowedRouterConversationIds
        ? allowedRouterConversationIds.has(handoff.routerConversationId)
        : handoff.routerConversationId === routerConversationId) &&
      handoff.taskThreadStatus !== "preparing",
  );
}

/** The computer the conversation's most recently dispatched Task works on; "" when unknown. */
export function lastDispatchedComputerId(
  runLinks: readonly Pick<RouterRunTaskLink, "relation" | "taskThreadId" | "createdAt">[],
  handoffs: readonly Pick<AgentHandoff, "taskThreadId" | "target">[],
  threads: ReadonlyMap<string, { readonly workspaceComputerId?: string }>,
): string {
  let latestAt = -Infinity;
  let taskThreadId = "";
  for (const link of runLinks) {
    if (link.relation !== "dispatch") continue;
    const at = Date.parse(link.createdAt ?? "");
    if (at >= latestAt) {
      latestAt = at;
      taskThreadId = link.taskThreadId;
    }
  }
  if (!taskThreadId) return "";
  return (
    threads.get(taskThreadId)?.workspaceComputerId ||
    handoffs.find((handoff) => handoff.taskThreadId === taskThreadId)?.target.workspaceComputerId ||
    ""
  );
}
