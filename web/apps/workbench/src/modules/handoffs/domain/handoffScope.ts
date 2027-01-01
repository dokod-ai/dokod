import type { AgentHandoff, HandoffListSnapshot, RouterRunTaskLink } from "../contract";

/** The Router Runs and Tasks one handoff read covers. */
export interface HandoffScope {
  readonly runIds?: readonly string[];
  readonly taskThreadIds?: readonly string[];
}

const linkKey = (link: RouterRunTaskLink) =>
  [link.routerRunId, link.taskThreadId, link.relation, link.handoffId, link.taskRunId, link.messageId ?? ""].join("\0");

/**
 * Applies what a read of `scope` returned: the scope's Runs get exactly the returned
 * links, its Tasks keep only returned handoffs, and everything outside it stays.
 */
export function mergeHandoffs(
  current: HandoffListSnapshot,
  scope: HandoffScope,
  read: HandoffListSnapshot,
): HandoffListSnapshot {
  const runs = new Set(scope.runIds);
  // A read also covers the Tasks its links name; one it leaves out moved to another Router.
  const tasks = new Set([...(scope.taskThreadIds ?? []), ...read.runLinks.map((link) => link.taskThreadId)]);
  const returned = new Set(read.handoffs.map((handoff) => handoff.handoffId));
  const handoffs = new Map<string, AgentHandoff>();
  for (const handoff of current.handoffs) {
    if (!tasks.has(handoff.taskThreadId) || returned.has(handoff.handoffId)) {
      handoffs.set(handoff.handoffId, handoff);
    }
  }
  for (const handoff of read.handoffs) {
    const known = handoffs.get(handoff.handoffId);
    // Two reads of one Task can finish out of order.
    if (!known || !(Date.parse(handoff.updatedAt) < Date.parse(known.updatedAt))) {
      handoffs.set(handoff.handoffId, handoff);
    }
  }
  const links = new Map<string, RouterRunTaskLink>();
  for (const link of current.runLinks) if (!runs.has(link.routerRunId)) links.set(linkKey(link), link);
  for (const link of read.runLinks) links.set(linkKey(link), link);
  return {
    handoffs: [...handoffs.values()].sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0)),
    runLinks: [...links.values()],
  };
}
