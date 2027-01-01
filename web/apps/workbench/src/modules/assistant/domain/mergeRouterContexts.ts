import type { RouterConversationContext } from "@dokod/sdk";
import type { Snapshot } from "valtio";

/** Each item once, where it first stands and as the last list has it. */
export function mergeBy<T>(lists: readonly (readonly T[] | undefined)[], key: (item: T) => string): T[] {
  return [...new Map(lists.flatMap((list) => list ?? []).map((item) => [key(item), item])).values()];
}

const id = (value: string) => value;

/** One context over several conversations or pages; a later context wins. */
export function mergeRouterContexts(
  contexts: readonly Partial<Snapshot<RouterConversationContext>>[],
): RouterConversationContext {
  return {
    replies: mergeBy(contexts.map((c) => c.replies), (r) => r.id),
    handoffs: mergeBy(contexts.map((c) => c.handoffs), (h) => h.handoffId),
    runLinks: mergeBy(contexts.map((c) => c.runLinks), (l) => `${l.routerRunId}:${l.taskThreadId}:${l.relation}`),
    handoffsUnavailable: contexts.some((c) => c.handoffsUnavailable),
    guestConversations: mergeBy(contexts.map((c) => c.guestConversations), (g) => g.threadId),
    toolSettledRunIds: mergeBy(contexts.map((c) => c.toolSettledRunIds), id),
    suppressedNativeReplyRunIds: mergeBy(contexts.map((c) => c.suppressedNativeReplyRunIds), id),
    dispatchReceiptRunIds: mergeBy(contexts.map((c) => c.dispatchReceiptRunIds), id),
    focusedMatterByInputId: Object.assign({}, ...contexts.map((c) => c.focusedMatterByInputId)),
    matters: mergeBy(contexts.map((c) => c.matters), (m) => m.id),
    inputMattersByInputId: Object.assign({}, ...contexts.map((c) => c.inputMattersByInputId)),
    runMattersByRunId: Object.assign({}, ...contexts.map((c) => c.runMattersByRunId)),
    taskMatterByThreadId: Object.assign({}, ...contexts.map((c) => c.taskMatterByThreadId)),
    missingReferences: mergeBy(contexts.map((c) => c.missingReferences), (r) => `${r.refKind}\u0000${r.refId}`),
  } as RouterConversationContext;
}
