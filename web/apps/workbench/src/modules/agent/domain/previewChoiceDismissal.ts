import type { AssistantReply, AssistantWork, RouterRunTaskLink } from "@dokod/sdk";
import { resolveDismissedChoiceMessageIds } from "./inlineChoiceDismissal";
import { buildConversationTaskTrace } from "./taskContext";

type ChoiceInput = Parameters<typeof resolveDismissedChoiceMessageIds>[0];

/** Match report ownership to the live conversation, including runs with multiple replies. */
export function resolvePreviewChoiceDismissals(input: ChoiceInput & {
  readonly currentThreadId: string;
  readonly linkedReplies: readonly Pick<AssistantReply, "runId" | "taskThreadId" | "handoffId">[];
  readonly runLinks: readonly RouterRunTaskLink[];
  readonly workDispatches: readonly AssistantWork[];
}) {
  const { currentThreadId, linkedReplies, runLinks, workDispatches, messages } = input;
  if (!linkedReplies.length && !runLinks.length && !workDispatches.length) return resolveDismissedChoiceMessageIds(input);

  const runLinksByRunId = new Map<string, RouterRunTaskLink[]>();
  const dispatchThreadsByRun = new Map<string, Set<string>>();
  const relatedThreadsByRun = new Map<string, Set<string>>();
  const reportOnlyThreadsByRun = new Map<string, Set<string>>();
  function add(map: Map<string, Set<string>>, runId: string | undefined, taskId: string) {
    if (!runId || !taskId || taskId === currentThreadId) return;
    const ids = map.get(runId) ?? new Set<string>();
    ids.add(taskId);
    map.set(runId, ids);
  }
  for (const link of runLinks) {
    const { routerRunId, taskThreadId, relation } = link;
    if (!routerRunId || !taskThreadId || taskThreadId === currentThreadId) continue;
    const links = runLinksByRunId.get(routerRunId) ?? [];
    links.push(link);
    runLinksByRunId.set(routerRunId, links);
    add(relatedThreadsByRun, routerRunId, taskThreadId);
    if (relation === "dispatch") add(dispatchThreadsByRun, routerRunId, taskThreadId);
  }
  const handoffTasks = new Map<string, string>();
  for (const { handoffId, sourceRunId, lastRun, taskThreadId } of workDispatches) {
    if (handoffId) handoffTasks.set(handoffId, taskThreadId);
    add(dispatchThreadsByRun, sourceRunId, taskThreadId);
    add(dispatchThreadsByRun, lastRun?.sourceRunId, taskThreadId);
    add(reportOnlyThreadsByRun, lastRun?.reportRouterRunId || lastRun?.report?.routerRunId, taskThreadId);
  }
  for (const reply of linkedReplies) {
    const taskId = reply.taskThreadId || handoffTasks.get(reply.handoffId ?? "");
    if (taskId) add(relatedThreadsByRun, reply.runId, taskId);
  }
  const trace = buildConversationTaskTrace({
    currentThreadId, origin: globalThis.location?.origin ?? "",
    visibleMessages: messages, runLinksByRunId, dispatchThreadsByRun,
    relatedThreadsByRun, reportOnlyThreadsByRun, threadTitlesById: new Map(),
  });
  return resolveDismissedChoiceMessageIds({
    ...input, dispatchThreadsByRun, messageTaskLinksByMessageId: trace.byMessageId,
  });
}
