import type { RouterRunTaskLink, TodoProgress } from "@dokod/sdk";
import {
  isActiveChatAvatarActivity,
  isAssistantCommentary,
  isBlankAssistantText,
  type DokodTranscriptMessage,
  type Transcript,
} from "../../../shared/chat/conversation";
import type { ChatAvatarActivity } from "../../../shared/chat/toolPresentation";
import type { ReferencedTaskThreadProjection } from "./conversationDirectoryProjection";
import type { ConversationMessage, Thread } from "./models";
import type { ThreadPreviewCatalogSource } from "./previewCatalog";
import type { PublishedReply } from "./publishedReplies";
import type { RunDeliverable } from "./runDeliverables";
import { isRunOpeningUserMessage } from "./taskContext";
import { isSettledTaskExecutionStatus } from "./taskExecutionStatus";
import type { TaskSummaryDispatch, TaskSummaryReportBinding } from "./taskSummaryTransition";
import {
  channelReplyOwnsReport,
  isLaterTaskFooter,
  resolveTaskDispatchKind,
  resolveTaskDispatchRunId,
  resolveTaskFooterTimeline,
  taskAccentTone,
  type AssistantTaskLink,
  type ConversationTaskTrace,
  type TaskExecutionStatus,
} from "./taskHandoffChain";

const EMPTY_STRING_MAP: ReadonlyMap<string, string> = new Map();

export interface RunLinkedThread {
  readonly runId: string;
  readonly threadId: string;
  readonly title?: string;
}

export function reuseStringMap(
  previous: ReadonlyMap<string, string>,
  next: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  return next.size ? reuseMap(previous, next) : EMPTY_STRING_MAP;
}

export function reuseStringListMap(
  prev: Map<string, string[]> | undefined,
  next: Map<string, string[]>,
): Map<string, string[]> {
  if (prev?.size !== next.size) return next;
  for (const [key, nextList] of next) {
    const prevList = prev.get(key);
    if (!prevList || prevList.length !== nextList.length) return next;
    for (let i = 0; i < nextList.length; i += 1) {
      if (prevList[i] !== nextList[i]) return next;
    }
  }
  return prev;
}

export function samePreviewCatalogSources(
  prev: readonly ThreadPreviewCatalogSource[],
  next: readonly ThreadPreviewCatalogSource[],
): boolean {
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i]!;
    const b = next[i]!;
    if (
      a.key !== b.key ||
      a.kind !== b.kind ||
      a.title !== b.title ||
      a.subtitle !== b.subtitle ||
      a.messageId !== b.messageId ||
      a.createdAtMs !== b.createdAtMs ||
      a.runId !== b.runId ||
      a.replyId !== b.replyId
    ) {
      return false;
    }
    if ("url" in a && "url" in b && a.url !== b.url) return false;
    if ("imageUrl" in a && "imageUrl" in b && a.imageUrl !== b.imageUrl) return false;
    if ("attachmentId" in a && "attachmentId" in b && (a.attachmentId !== b.attachmentId || a.mimeType !== b.mimeType)) return false;
    if ("driveItemId" in a && "driveItemId" in b && a.driveItemId !== b.driveItemId) return false;
  }
  return true;
}

export function sameDeliverableList(
  prev: readonly RunDeliverable[],
  next: readonly RunDeliverable[],
): boolean {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i]!;
    const b = next[i]!;
    if (a.key !== b.key || a.kind !== b.kind || a.href !== b.href) return false;
    if (a.kind === "drive-item" && b.kind === "drive-item") {
      if (a.itemId !== b.itemId || a.name !== b.name) return false;
    } else if (a.kind === "artifact" && b.kind === "artifact") {
      if (a.artifactId !== b.artifactId || a.scopeId !== b.scopeId || a.name !== b.name || a.mimeType !== b.mimeType) {
        return false;
      }
    } else if (a.kind === "web-preview" && b.kind === "web-preview") {
      if (a.url !== b.url || a.host !== b.host || a.title !== b.title || a.screenshotId !== b.screenshotId) {
        return false;
      }
    }
  }
  return true;
}

export function sameTaskFooterOwnerMap(
  prev: ReadonlyMap<string, { readonly key: string }>,
  next: ReadonlyMap<string, { readonly key: string }>,
): boolean {
  if (prev === next) return true;
  if (prev.size !== next.size) return false;
  for (const [id, entry] of next) {
    if (prev.get(id)?.key !== entry.key) return false;
  }
  return true;
}

export const ACTIVE_DIALOGUE_RUN_STATES = new Set(["pending", "running", "cancel_requested"]);

export function isDialogueVisibleMessage(message: DokodTranscriptMessage): boolean {
  if (message.child) return false;
  if (message.kind === "reasoning") return false;
  const item = message.agentItem?.item;
  if (item?.compaction || message.notice?.noticeKind === "compaction") return false;
  if (message.notice && message.notice.severity !== "error") return false;
  if (item?.notice) {
    const kind = item.notice.kind;
    if (
      kind !== "NOTICE_KIND_ERROR" &&
      kind !== "NOTICE_KIND_CONTEXT_FULL" &&
      kind !== "NOTICE_KIND_BACKGROUND_REPORT"
    ) {
      return false;
    }
  }
  if (message.role === "assistant" && message.kind === "text") {
    if (message.semantics?.memorySync) {
      return false;
    }
    if (isAssistantCommentary(message) && !message.revealed) {
      return false;
    }
    if (isBlankAssistantText(message)) {
      return false;
    }
  }
  return true;
}

function reuseMap<M extends ReadonlyMap<string, unknown>>(previous: M | undefined, next: M): M {
  if (previous?.size !== next.size) return next;
  for (const [key, value] of next) {
    if (previous.get(key) !== value) return next;
  }
  return previous;
}

function reuseSet(previous: Set<string> | undefined, next: Set<string>): Set<string> {
  if (previous?.size !== next.size) return next;
  for (const id of next) {
    if (!previous.has(id)) return next;
  }
  return previous;
}

interface RunTaskIndexes {
  readonly runDispatchThreads: Map<string, string[]>;
  readonly runReportThreads: Map<string, string[]>;
  readonly runCompletionReportBindings: Map<string, TaskSummaryReportBinding[]>;
  readonly questionRunIds: Set<string>;
}

export function indexRunTaskLinks(
  runLinks: readonly RouterRunTaskLink[],
  threadId: string,
  previous?: RunTaskIndexes,
): RunTaskIndexes & { readonly runLinksByRunId: Map<string, RouterRunTaskLink[]> } {
  const linksByRunId = new Map<string, RouterRunTaskLink[]>();
  const dispatchRaw = new Map<string, string[]>();
  const reportRaw = new Map<string, string[]>();
  const completionReportRaw = new Map<string, TaskSummaryReportBinding[]>();
  const questionRunsRaw = new Set<string>();
  const pushUnique = (target: Map<string, string[]>, runId: string, taskId: string) => {
    let list = target.get(runId);
    if (!list) {
      list = [];
      target.set(runId, list);
    }
    if (!list.includes(taskId)) list.push(taskId);
  };
  const pushUniqueBinding = (
    target: Map<string, TaskSummaryReportBinding[]>,
    runId: string,
    taskId: string,
    taskRunId?: string,
  ) => {
    let list = target.get(runId);
    if (!list) {
      list = [];
      target.set(runId, list);
    }
    const existingIdx = list.findIndex((item) => item.taskThreadId === taskId);
    if (existingIdx < 0) {
      list.push({
        taskThreadId: taskId,
        ...(taskRunId ? { taskRunId } : {}),
      });
    } else if (taskRunId && !list[existingIdx]!.taskRunId) {
      list[existingIdx] = { taskThreadId: taskId, taskRunId };
    }
  };
  for (const link of runLinks) {
    if (!link.routerRunId || !link.taskThreadId || link.taskThreadId === threadId) continue;
    let links = linksByRunId.get(link.routerRunId);
    if (!links) {
      links = [];
      linksByRunId.set(link.routerRunId, links);
    }
    links.push(link);
    if (link.relation === "dispatch") {
      pushUnique(dispatchRaw, link.routerRunId, link.taskThreadId);
    } else if (link.relation === "report") {
      pushUnique(reportRaw, link.routerRunId, link.taskThreadId);
      pushUniqueBinding(
        completionReportRaw,
        link.routerRunId,
        link.taskThreadId,
        link.taskRunId,
      );
    } else if (link.relation === "question") {
      pushUnique(reportRaw, link.routerRunId, link.taskThreadId);
      questionRunsRaw.add(link.routerRunId);
    }
  }
  const prevBindings = previous?.runCompletionReportBindings;
  const sameBindings = prevBindings?.size === completionReportRaw.size &&
    [...completionReportRaw].every(([runId, bindings]) => {
      const prevList = prevBindings.get(runId);
      return prevList?.length === bindings.length &&
        bindings.every((binding, i) =>
          prevList[i]!.taskThreadId === binding.taskThreadId &&
          prevList[i]!.taskRunId === binding.taskRunId,
        );
    });
  return {
    runLinksByRunId: linksByRunId,
    runDispatchThreads: reuseStringListMap(previous?.runDispatchThreads, dispatchRaw),
    runReportThreads: reuseStringListMap(previous?.runReportThreads, reportRaw),
    runCompletionReportBindings: sameBindings ? prevBindings : completionReportRaw,
    questionRunIds: reuseSet(previous?.questionRunIds, questionRunsRaw),
  };
}

export function groupTaskDispatches(
  runs: Transcript["runs"],
  messages: readonly DokodTranscriptMessage[],
  runDispatchThreads: ReadonlyMap<string, readonly string[]>,
  workDispatches: readonly TaskSummaryDispatch[],
) {
  const emptyByRun = new Map<string, Set<string>>();
  if (!workDispatches.length && runDispatchThreads.size === 0) {
    return {
      dispatchEntries: [] as { order: number; anchorRunId: string; taskThreadId: string; title: string }[],
      dispatchThreadsByRun: emptyByRun,
    };
  }
  const visibleRuns = new Set<string>();
  const runOrder = new Map<string, number>();
  runs.forEach(({ run }, index) => {
    visibleRuns.add(run.id);
    runOrder.set(run.id, index);
  });
  const runMessageIndex = new Map<string, number>();
  messages.forEach((message, index) => {
    if (message.runId) {
      visibleRuns.add(message.runId);
      if (!runMessageIndex.has(message.runId)) runMessageIndex.set(message.runId, index);
    }
  });

  const threads = new Set<string>();
  const byRun = new Map<string, Set<string>>();
  const entries: {
    order: number;
    anchorRunId: string;
    taskThreadId: string;
    title: string;
  }[] = [];
  const addRunDispatch = (runId: string, taskThreadId: string) => {
    let runSet = byRun.get(runId);
    if (!runSet) {
      runSet = new Set<string>();
      byRun.set(runId, runSet);
    }
    runSet.add(taskThreadId);
  };
  for (const { sourceRunId, lastRun, taskThreadId, title } of workDispatches) {
    const latestSourceRunId = lastRun?.sourceRunId ?? "";
    if (latestSourceRunId && visibleRuns.has(latestSourceRunId)) {
      addRunDispatch(latestSourceRunId, taskThreadId);
    }
    const anchorRunId = visibleRuns.has(sourceRunId) ? sourceRunId : latestSourceRunId;
    if (!visibleRuns.has(anchorRunId) || threads.has(taskThreadId)) continue;
    threads.add(taskThreadId);
    addRunDispatch(anchorRunId, taskThreadId);
    const order =
      runMessageIndex.get(anchorRunId) ??
      runOrder.get(anchorRunId) ??
      Number.MAX_SAFE_INTEGER;
    entries.push({
      order,
      anchorRunId,
      taskThreadId,
      title,
    });
  }
  for (const [runId, dispatchedIds] of runDispatchThreads) {
    if (!visibleRuns.has(runId)) continue;
    for (const taskThreadId of dispatchedIds) {
      addRunDispatch(runId, taskThreadId);
    }
  }
  entries.sort((a, b) => a.order - b.order);
  return {
    dispatchEntries: entries,
    dispatchThreadsByRun: byRun,
  };
}

/** The Agent and model a Task row names. */
export interface TaskAgentLabel {
  readonly agentKey: string;
  readonly modelLabel: string;
}

/** Agents of the referenced Tasks; `handoffAgents` names those the directory does not hold. */
export function projectTaskAgentKeys(
  tasks: ReadonlyMap<string, ReferencedTaskThreadProjection>,
  handoffAgents: Readonly<Record<string, TaskAgentLabel>> = {},
  previous?: Map<string, string>,
): Map<string, string> {
  const byId = new Map<string, string>();
  for (const [id, { agentKey }] of Object.entries(handoffAgents)) {
    if (agentKey && !tasks.has(id)) byId.set(id, agentKey);
  }
  for (const task of tasks.values()) {
    if (task.agentKey) {
      byId.set(task.id, task.agentKey);
    }
  }
  return reuseMap(previous, byId);
}

/** Model labels of the referenced Tasks, from the same place as each one's Agent. */
export function projectTaskModels(
  tasks: ReadonlyMap<string, ReferencedTaskThreadProjection>,
  handoffAgents: Readonly<Record<string, TaskAgentLabel>> = {},
  previous: ReadonlyMap<string, string> = EMPTY_STRING_MAP,
): ReadonlyMap<string, string> {
  const models = new Map<string, string>();
  for (const [id, { modelLabel }] of Object.entries(handoffAgents)) {
    if (modelLabel && !tasks.has(id)) models.set(id, modelLabel);
  }
  for (const task of tasks.values()) {
    if (task.modelLabel) models.set(task.id, task.modelLabel);
  }
  return reuseStringMap(previous, models);
}

export function projectTaskTitles(
  tasks: ReadonlyMap<string, ReferencedTaskThreadProjection>,
  workDispatches: readonly TaskSummaryDispatch[],
  runLinkedThreads: readonly RunLinkedThread[],
  previous?: Map<string, string>,
): Map<string, string> {
  const byId = new Map<string, string>();
  for (const task of tasks.values()) {
    if (task.title) {
      byId.set(task.id, task.title);
    }
  }
  for (const dispatch of workDispatches) {
    const title = dispatch.title.trim();
    if (title && dispatch.taskThreadId) {
      byId.set(dispatch.taskThreadId, title);
    }
  }
  for (const { threadId, title } of runLinkedThreads) {
    if (title?.trim() && !byId.has(threadId)) byId.set(threadId, title.trim());
  }
  return reuseMap(previous, byId);
}

export function indexThreadsByHandoffId(workDispatches: readonly TaskSummaryDispatch[]) {
  const map = new Map<string, string>();
  for (const dispatch of workDispatches) {
    if (dispatch.handoffId && dispatch.taskThreadId) {
      map.set(dispatch.handoffId, dispatch.taskThreadId);
    }
  }
  return map;
}

export function groupRelatedThreads(
  currentThreadId: string,
  runLinkedThreads: readonly RunLinkedThread[],
  runReportThreads: ReadonlyMap<string, readonly string[]>,
) {
  const byRun = new Map<string, Set<string>>();
  const add = (runId: string, threadId: string) => {
    if (!runId || !threadId || threadId === currentThreadId) return;
    let threads = byRun.get(runId);
    if (!threads) {
      threads = new Set();
      byRun.set(runId, threads);
    }
    threads.add(threadId);
  };
  for (const { runId, threadId } of runLinkedThreads) add(runId, threadId);
  for (const [runId, threadIds] of runReportThreads) {
    for (const threadId of threadIds) add(runId, threadId);
  }
  return byRun;
}

export function groupCompletionReports(
  currentThreadId: string,
  workDispatches: readonly TaskSummaryDispatch[],
  runCompletionReportBindings: ReadonlyMap<string, readonly TaskSummaryReportBinding[]>,
  runLinksByRunId: ReadonlyMap<string, readonly RouterRunTaskLink[]>,
) {
  const byRun = new Map<string, Set<string>>();
  const taskRunByRouterRun = new Map<string, Map<string, string>>();
  const add = (runId: string | undefined, threadId: string | undefined) => {
    const normalizedRun = runId?.trim() ?? "";
    const normalizedThread = threadId?.trim() ?? "";
    if (!normalizedRun || !normalizedThread || normalizedThread === currentThreadId) return;
    let set = byRun.get(normalizedRun);
    if (!set) {
      set = new Set<string>();
      byRun.set(normalizedRun, set);
    }
    set.add(normalizedThread);
  };
  const setTaskRun = (
    routerRunId: string | undefined,
    taskThreadId: string | undefined,
    taskRunId: string | undefined,
  ) => {
    const normalizedRouterRun = routerRunId?.trim() ?? "";
    const normalizedThread = taskThreadId?.trim() ?? "";
    const normalizedTaskRun = taskRunId?.trim() ?? "";
    if (
      !normalizedRouterRun ||
      !normalizedThread ||
      !normalizedTaskRun ||
      normalizedThread === currentThreadId
    ) {
      return;
    }
    let inner = taskRunByRouterRun.get(normalizedRouterRun);
    if (!inner) {
      inner = new Map<string, string>();
      taskRunByRouterRun.set(normalizedRouterRun, inner);
    }
    inner.set(normalizedThread, normalizedTaskRun);
  };
  for (const dispatch of workDispatches) {
    const reportRunId =
      dispatch.lastRun?.reportRouterRunId?.trim() ||
      dispatch.lastRun?.report?.routerRunId?.trim() ||
      "";
    if (reportRunId) {
      add(reportRunId, dispatch.taskThreadId);
      setTaskRun(reportRunId, dispatch.taskThreadId, dispatch.lastRun?.runId);
    }
  }
  for (const [runId, bindings] of runCompletionReportBindings) {
    for (const binding of bindings) {
      add(runId, binding.taskThreadId);
      setTaskRun(runId, binding.taskThreadId, binding.taskRunId);
    }
  }
  for (const [routerRunId, links] of runLinksByRunId) {
    for (const link of links) {
      if (link.relation !== "report") continue;
      setTaskRun(routerRunId, link.taskThreadId, link.taskRunId);
    }
  }
  return {
    reportOnlyThreadsByRun: byRun,
    reportTaskRunIdByRouterRun: taskRunByRouterRun,
  };
}

export function projectTaskStatuses({
  tasks,
  workspaceDirectory,
  computersSynced,
  referencedTaskThreadIds,
  taskStatuses,
  previous,
}: {
  tasks: ReadonlyMap<string, ReferencedTaskThreadProjection>;
  workspaceDirectory: readonly { readonly computerId: string }[];
  computersSynced: boolean;
  referencedTaskThreadIds: ReadonlySet<string>;
  taskStatuses?: Readonly<Record<string, TaskExecutionStatus>>;
  previous?: Map<string, TaskExecutionStatus>;
}): Map<string, TaskExecutionStatus> {
  const map = new Map<string, TaskExecutionStatus>();
  const knownComputerIds = computersSynced
    ? new Set(workspaceDirectory.map((h) => h.computerId))
    : null;
  for (const task of tasks.values()) {
    if (knownComputerIds && task.computerId && !knownComputerIds.has(task.computerId)) continue;
    if (task.executionStatus) {
      map.set(task.id, task.executionStatus);
    }
  }
  if (taskStatuses) {
    for (const id of referencedTaskThreadIds) {
      const status = taskStatuses[id];
      if (status) map.set(id, status);
    }
  }
  return reuseMap(previous, map);
}

interface RunActivities {
  readonly effectiveRunActivities: Readonly<Record<string, ChatAvatarActivity>> | undefined;
  readonly runningTaskIds: Set<string>;
}

export function projectRunActivities({
  runActivities,
  pendingRequestRunIds,
  taskTrace,
  taskStatusById,
  tasks,
  workDispatches,
  runLinkedThreads,
  visibleMessages,
  previous,
}: {
  runActivities?: Readonly<Record<string, ChatAvatarActivity>>;
  pendingRequestRunIds: ReadonlySet<string>;
  taskTrace: ConversationTaskTrace | null;
  taskStatusById: ReadonlyMap<string, TaskExecutionStatus>;
  tasks: ReadonlyMap<string, ReferencedTaskThreadProjection>;
  workDispatches: readonly TaskSummaryDispatch[];
  runLinkedThreads: readonly RunLinkedThread[];
  visibleMessages: readonly DokodTranscriptMessage[];
  previous?: RunActivities;
}): RunActivities {
  const emptyRunning = new Set<string>();
  const base: Record<string, ChatAvatarActivity> = runActivities
    ? { ...runActivities }
    : {};
  let changed = false;
  for (const runId of pendingRequestRunIds) {
    if (base[runId] !== "waiting" && base[runId] !== "orchestrating") {
      base[runId] = "waiting";
      changed = true;
    }
  }
  if (!taskTrace || taskTrace.messageIdsByTaskId.size === 0) {
    return {
      effectiveRunActivities: changed ? base : runActivities,
      runningTaskIds: emptyRunning,
    };
  }
  const activeByTaskId = new Map<string, ChatAvatarActivity>();
  for (const [taskId, status] of taskStatusById) {
    if (status === "waiting") {
      activeByTaskId.set(taskId, "waiting");
    } else if (status === "running") {
      activeByTaskId.set(taskId, "orchestrating");
    }
  }
  for (const task of tasks.values()) {
    if (taskStatusById.get(task.id) === "closed" || taskStatusById.get(task.id) === "stopping") continue;
    if (task.inWorkingSection && activeByTaskId.get(task.id) !== "waiting") {
      activeByTaskId.set(task.id, "orchestrating");
    }
  }
  for (const dispatch of workDispatches) {
    if (!dispatch.taskThreadId) continue;
    const known = taskStatusById.get(dispatch.taskThreadId);
    if (isSettledTaskExecutionStatus(known)) continue;
    const sourceActivity =
      (dispatch.lastRun?.sourceRunId
        ? base[dispatch.lastRun.sourceRunId]
        : undefined) ||
      (dispatch.sourceRunId ? base[dispatch.sourceRunId] : undefined);
    if (sourceActivity === "waiting") {
      activeByTaskId.set(dispatch.taskThreadId, "waiting");
    } else if (
      sourceActivity === "orchestrating" &&
      activeByTaskId.get(dispatch.taskThreadId) !== "waiting"
    ) {
      activeByTaskId.set(dispatch.taskThreadId, "orchestrating");
    }
  }
  for (const linked of runLinkedThreads) {
    if (!linked.threadId || !linked.runId) continue;
    const known = taskStatusById.get(linked.threadId);
    if (isSettledTaskExecutionStatus(known)) continue;
    const linkedActivity = base[linked.runId];
    if (linkedActivity === "waiting") {
      activeByTaskId.set(linked.threadId, "waiting");
    } else if (
      linkedActivity === "orchestrating" &&
      activeByTaskId.get(linked.threadId) !== "waiting"
    ) {
      activeByTaskId.set(linked.threadId, "orchestrating");
    }
  }
  if (activeByTaskId.size === 0) {
    return {
      effectiveRunActivities: changed ? base : runActivities,
      runningTaskIds: emptyRunning,
    };
  }

  const runningIds = new Set(activeByTaskId.keys());

  const messageRunById = new Map<string, string>();
  for (const message of visibleMessages) {
    if (message.role === "assistant" && message.runId) {
      messageRunById.set(message.id, message.runId);
    }
  }
  for (const [taskId, activity] of activeByTaskId) {
    const ids = taskTrace.messageIdsByTaskId.get(taskId);
    if (!ids?.length) continue;
    for (let i = ids.length - 1; i >= 0; i -= 1) {
      const messageId = ids[i]!;
      const trace = taskTrace.byMessageId.get(messageId);
      if (
        trace &&
        !trace.taskLinks.some((link) => link.threadId === taskId && !link.dispatched)
      ) {
        continue;
      }
      const runId = messageRunById.get(messageId);
      if (!runId) continue;
      const current = base[runId];
      if (
        activity === "waiting"
          ? current !== "waiting"
          : current !== "waiting" && current !== "orchestrating"
      ) {
        base[runId] = activity;
        changed = true;
      }
      break;
    }
  }
  const nextActivities = changed ? base : runActivities;
  const previousActivities = previous?.effectiveRunActivities;
  return {
    effectiveRunActivities: nextActivities && reuseMessageActivities(previousActivities, nextActivities),
    runningTaskIds: reuseSet(previous?.runningTaskIds, runningIds),
  };
}

export function projectTaskFooterTimeline({
  dialogueOnly,
  taskTrace,
  visibleMessages,
  allMessages,
  runReportThreads,
  channelReplies,
  dispatchThreadsByRun,
  dispatchedThreadsByChannelReplyId,
  threadIdByHandoffId,
  runLinksByRunId,
  currentThreadId,
  relatedThreadsByRun,
  reportTaskRunIdByRouterRun,
  threadTitlesById,
  reportOnlyThreadsByRun,
  taskStatusById,
  pendingRequestRunIds,
  previousReplyGroups,
}: {
  dialogueOnly: boolean;
  taskTrace: ConversationTaskTrace | null;
  visibleMessages: readonly DokodTranscriptMessage[];
  allMessages: readonly ConversationMessage[];
  runReportThreads: ReadonlyMap<string, readonly string[]>;
  channelReplies: readonly PublishedReply[];
  dispatchThreadsByRun: ReadonlyMap<string, ReadonlySet<string>>;
  dispatchedThreadsByChannelReplyId: ReadonlyMap<string, ReadonlySet<string>>;
  threadIdByHandoffId: ReadonlyMap<string, string>;
  runLinksByRunId: ReadonlyMap<string, readonly RouterRunTaskLink[]>;
  currentThreadId: string;
  relatedThreadsByRun: ReadonlyMap<string, ReadonlySet<string>>;
  reportTaskRunIdByRouterRun: ReadonlyMap<string, ReadonlyMap<string, string>>;
  threadTitlesById: ReadonlyMap<string, string>;
  reportOnlyThreadsByRun: ReadonlyMap<string, ReadonlySet<string>>;
  taskStatusById: ReadonlyMap<string, TaskExecutionStatus>;
  pendingRequestRunIds: ReadonlySet<string>;
  previousReplyGroups?: ReadonlyMap<string, string>;
}) {
  const suppressed = new Set<string>();
  const directRuns = new Set<string>();
  const channelReplyTaskLinks = new Map<string, AssistantTaskLink[]>();
  const replyGroupById = new Map<string, string>();
  if (!dialogueOnly || !taskTrace) {
    return {
      latestTaskFooterOwnerByThreadId: new Map<string, { key: string }>(),
      suppressedTaskHeaderKeys: suppressed,
      directUserInitiatedRuns: directRuns,
      channelReplyTaskLinks,
      replyGroupById: EMPTY_STRING_MAP,
    };
  }
  for (const message of visibleMessages) {
    if (message.role !== "user" || message.child?.agentSessionId || !message.runId) continue;
    if (isRunOpeningUserMessage(message) && !runReportThreads.get(message.runId)?.length) {
      directRuns.add(message.runId);
    }
  }
  const refMessageIdByReplyId = new Map<string, string>();
  for (const message of allMessages) {
    if (
      message.kind === "reference" &&
      message.reference?.refKind === "router_reply" &&
      message.reference.refId &&
      message.id
    ) {
      refMessageIdByReplyId.set(message.reference.refId, message.id);
    }
  }
  const claimedReportRuns = new Set(taskTrace.claimedReportRuns);
  for (const reply of channelReplies) {
    const canInheritReport = !claimedReportRuns.has(reply.runId);
    const runDispatches = dispatchThreadsByRun.get(reply.runId);
    const anchoredDispatches = dispatchedThreadsByChannelReplyId.get(reply.id);
    const replyMessageId = refMessageIdByReplyId.get(reply.id);
    const directTaskThreadId =
      reply.taskThreadId ||
      (reply.handoffId ? threadIdByHandoffId.get(reply.handoffId) : undefined);
    const links = runLinksByRunId.get(reply.runId);
    const ownsReport = (id: string) =>
      channelReplyOwnsReport(reply, id, directTaskThreadId, links, canInheritReport);
    const ids = new Set<string>();
    if (directTaskThreadId && directTaskThreadId !== currentThreadId) {
      ids.add(directTaskThreadId);
    }
    for (const id of anchoredDispatches ?? []) ids.add(id);
    if (ids.size === 0 && !directRuns.has(reply.runId)) {
      for (const id of relatedThreadsByRun.get(reply.runId) ?? []) {
        const isExplicitReport = Boolean(
          links?.some((link) => link.relation !== "dispatch" && link.taskThreadId === id),
        );
        if ((!runDispatches?.has(id) || isExplicitReport) && ownsReport(id)) ids.add(id);
      }
    } else if (anchoredDispatches?.size && reply.runId && reply.kind !== "question") {
      // A reply that also dispatches still reports the Tasks whose results it answers.
      for (const id of reportOnlyThreadsByRun.get(reply.runId) ?? []) {
        if (ownsReport(id)) ids.add(id);
      }
    }

    const replyReportTaskRunIds =
      reply.kind === "question" || !reply.runId
        ? undefined
        : reportTaskRunIdByRouterRun.get(reply.runId);
    const taskLinks: AssistantTaskLink[] = [];
    for (const threadId of ids) {
      const dispatched = anchoredDispatches?.has(threadId) ?? false;
      const reportTaskRunId = dispatched
        ? undefined
        : replyReportTaskRunIds?.get(threadId);
      taskLinks.push({
        threadId,
        title: threadTitlesById.get(threadId) || threadId,
        tone: taskAccentTone(threadId),
        ...(dispatched
          ? {
              dispatched: true,
              dispatchKind: resolveTaskDispatchKind(links, threadId, replyMessageId),
              dispatchTaskRunId: resolveTaskDispatchRunId(links, threadId, replyMessageId),
            }
          : {}),
        ...(reportTaskRunId ? { reportTaskRunId } : {}),
      });
    }
    if (taskLinks.length > 0) channelReplyTaskLinks.set(reply.id, taskLinks);
    if (taskLinks.some((link) => !link.dispatched)) claimedReportRuns.add(reply.runId);
  }
  const taskFooterTimeline = resolveTaskFooterTimeline(
    taskTrace,
    channelReplyTaskLinks,
  );
  const owners = new Map<string, { key: string }>();
  for (const [threadId, keys] of taskFooterTimeline) {
    const latest = keys[keys.length - 1];
    if (latest) owners.set(threadId, { key: latest });
  }

  const deduplicateAssistantStretchHeaders = () => {
    const questionReplyIds = new Set(
      channelReplies.filter((reply) => reply.kind === "question").map((reply) => reply.id),
    );
    const stretchHeadersByTaskId = new Map<string, string>();
    const stretchDispatchedTasks = new Set<string>();
    const processAssistantBubble = (
      kind: "msg" | "reply",
      id: string,
      taskLinks: readonly AssistantTaskLink[],
      isQuestion: boolean,
    ) => {
      const ownerKey = `${kind}:${id}`;
      const reportLinks = taskLinks.filter((link) => !link.dispatched);
      if (reportLinks.length === 1) {
        const groupThreadId = reportLinks[0]!.threadId;
        if (kind === "reply") {
          replyGroupById.set(`channel-reply:${id}`, groupThreadId);
          if (!isQuestion) {
            const refMessageId = refMessageIdByReplyId.get(id);
            if (refMessageId) replyGroupById.set(refMessageId, groupThreadId);
          }
        } else {
          replyGroupById.set(id, groupThreadId);
        }
      }
      if (reportLinks.length === 0) {
        for (const { threadId } of taskLinks) stretchDispatchedTasks.add(threadId);
        return;
      }
      for (const { threadId } of reportLinks) {
        const prevOwnerKey = stretchHeadersByTaskId.get(threadId);
        if (prevOwnerKey && prevOwnerKey !== ownerKey) {
          suppressed.add(`${prevOwnerKey}::${threadId}`);
          stretchHeadersByTaskId.set(threadId, ownerKey);
          continue;
        }
        if (stretchDispatchedTasks.has(threadId) && !isQuestion) {
          const latest = owners.get(threadId);
          const isSuperseded = isLaterTaskFooter(taskTrace.originContext.timeline, ownerKey, latest?.key);
          const status = taskStatusById.get(threadId);
          if (isSuperseded || status === "running") {
            suppressed.add(`${ownerKey}::${threadId}`);
            continue;
          }
        }
        stretchHeadersByTaskId.set(threadId, ownerKey);
      }
    };
    for (const key of taskTrace.originContext.timeline.indexByKey.keys()) {
      if (key.startsWith("reply:")) {
        const id = key.slice(6);
        processAssistantBubble("reply", id, channelReplyTaskLinks.get(id) ?? [], questionReplyIds.has(id));
        continue;
      }
      const message = taskTrace.originContext.messagesById.get(key.slice(4));
      if (message?.role === "user") {
        stretchHeadersByTaskId.clear();
        stretchDispatchedTasks.clear();
      } else if (message?.role === "assistant") {
        processAssistantBubble(
          "msg",
          message.id,
          taskTrace.byMessageId.get(message.id)?.taskLinks ?? [],
          Boolean(message.runId && pendingRequestRunIds.has(message.runId)),
        );
      }
    }
  };
  deduplicateAssistantStretchHeaders();

  return {
    latestTaskFooterOwnerByThreadId: owners,
    suppressedTaskHeaderKeys: suppressed,
    directUserInitiatedRuns: directRuns,
    channelReplyTaskLinks,
    replyGroupById: reuseStringMap(previousReplyGroups ?? EMPTY_STRING_MAP, replyGroupById),
  };
}

export function resolveBubbleTaskStatuses(
  links: readonly { readonly threadId: string }[],
  avatarActivity: ChatAvatarActivity | undefined,
  ownerKey: string | undefined,
  taskStatusById: ReadonlyMap<string, TaskExecutionStatus>,
  runningTaskIds: ReadonlySet<string>,
  hasLaterTaskFooter: (threadId: string, ownerKey: string) => boolean,
): Map<string, TaskExecutionStatus> | undefined {
  const isLatestForTask = (threadId: string): boolean => {
    if (!ownerKey) return true;
    return !hasLaterTaskFooter(threadId, ownerKey);
  };
  let map: Map<string, TaskExecutionStatus> | undefined;
  for (const link of links) {
    if (!isLatestForTask(link.threadId)) continue;
    const known = taskStatusById.get(link.threadId);
    if (!known) continue;
    if (!map) map = new Map<string, TaskExecutionStatus>();
    map.set(link.threadId, known);
  }
  if (isActiveChatAvatarActivity(avatarActivity)) {
    const activeStatus: TaskExecutionStatus =
      avatarActivity === "waiting" ? "waiting" : "running";
    let hasActiveInBubble = false;
    if (map) {
      for (const value of map.values()) {
        if (value === "running" || value === "stopping" || value === "waiting") {
          hasActiveInBubble = true;
          break;
        }
      }
    }
    if (!hasActiveInBubble) {
      let matchedRunning = false;
      if (runningTaskIds.size > 0) {
        for (const link of links) {
          if (!runningTaskIds.has(link.threadId)) continue;
          if (!isLatestForTask(link.threadId)) continue;
          if (map?.get(link.threadId) === "closed") continue;
          if (!map) map = new Map<string, TaskExecutionStatus>();
          map.set(link.threadId, activeStatus);
          matchedRunning = true;
        }
      }
      if (!matchedRunning) {
        for (const link of links) {
          if (!isLatestForTask(link.threadId)) continue;
          if (!map || !map.has(link.threadId)) {
            if (!map) map = new Map<string, TaskExecutionStatus>();
            map.set(link.threadId, activeStatus);
          }
        }
      }
    }
  }
  return map;
}

function resolveBubbleAvatarActivity(
  runActivity: ChatAvatarActivity | undefined,
  links: readonly { readonly threadId: string }[],
  bubbleStatuses: ReadonlyMap<string, TaskExecutionStatus> | undefined,
  ownerKey: string,
  hasLaterTaskFooter: (threadId: string, ownerKey: string) => boolean,
): ChatAvatarActivity | undefined {
  if (!links.length) return runActivity;
  let hasWaiting = false;
  let hasRunning = false;
  let hasUnknownLatest = false;
  for (const link of links) {
    const status = bubbleStatuses?.get(link.threadId);
    if (status === "waiting") {
      hasWaiting = true;
    } else if (status === "running") {
      hasRunning = true;
    } else if (!status && !hasLaterTaskFooter(link.threadId, ownerKey)) {
      hasUnknownLatest = true;
    }
  }
  if (hasWaiting) return "waiting";
  if (hasRunning) return "orchestrating";
  if (!hasUnknownLatest) return "idle";
  return runActivity;
}

function reuseMessageActivities(
  previous: Readonly<Record<string, ChatAvatarActivity>> | undefined,
  next: Readonly<Record<string, ChatAvatarActivity>>,
) {
  const ids = Object.keys(next);
  if (previous && ids.length === Object.keys(previous).length &&
      ids.every((id) => previous[id] === next[id])) {
    return previous;
  }
  return next;
}

export function projectMessageActivities({
  dialogueOnly,
  taskTrace,
  visibleMessages,
  suppressedTaskHeaderKeys,
  effectiveRunActivities,
  taskStatusById,
  runningTaskIds,
  hasLaterTaskFooter,
  previous,
}: {
  dialogueOnly: boolean;
  taskTrace: ConversationTaskTrace | null;
  visibleMessages: readonly DokodTranscriptMessage[];
  suppressedTaskHeaderKeys: ReadonlySet<string>;
  effectiveRunActivities?: Readonly<Record<string, ChatAvatarActivity>>;
  taskStatusById: ReadonlyMap<string, TaskExecutionStatus>;
  runningTaskIds: ReadonlySet<string>;
  hasLaterTaskFooter: (threadId: string, ownerKey: string) => boolean;
  previous?: Readonly<Record<string, ChatAvatarActivity>>;
}) {
  if (!dialogueOnly || !taskTrace) return undefined;
  const map: Record<string, ChatAvatarActivity> = {};
  for (const message of visibleMessages) {
    if (message.role !== "assistant") continue;
    const trace = taskTrace.byMessageId.get(message.id);
    if (!trace?.taskLinks.length) continue;
    const ownerKey = `msg:${message.id}`;
    const visibleTaskLinks = filterVisibleTaskLinks(trace.taskLinks, ownerKey, suppressedTaskHeaderKeys);
    if (!visibleTaskLinks.length) {
      map[message.id] = "idle";
      continue;
    }
    const runActivity = message.runId
      ? effectiveRunActivities?.[message.runId]
      : undefined;
    const bubbleStatuses = resolveBubbleTaskStatuses(
      visibleTaskLinks,
      runActivity,
      ownerKey,
      taskStatusById,
      runningTaskIds,
      hasLaterTaskFooter,
    );
    const resolved = resolveBubbleAvatarActivity(
      runActivity,
      visibleTaskLinks,
      bubbleStatuses,
      ownerKey,
      hasLaterTaskFooter,
    );
    if (resolved !== undefined) {
      map[message.id] = resolved;
    }
  }
  return Object.keys(map).length ? reuseMessageActivities(previous, map) : undefined;
}

export function projectTaskThreads(tasks: ReadonlyMap<string, ReferencedTaskThreadProjection>) {
  const map = new Map<string, Thread>();
  for (const task of tasks.values()) {
    map.set(task.id, task.thread);
  }
  return map;
}

export function resolveTaskTodoProgress(
  links: readonly Pick<AssistantTaskLink, "threadId">[],
  ownerKey: string,
  threadById: ReadonlyMap<string, Thread>,
  hasLaterTaskFooter: (threadId: string, ownerKey: string) => boolean,
): Map<string, TodoProgress> {
  const progress = new Map<string, TodoProgress>();
  for (const { threadId } of links) {
    const todo = threadById.get(threadId)?.progress?.todoProgress;
    if (!todo) continue;
    if (hasLaterTaskFooter(threadId, ownerKey)) continue;
    progress.set(threadId, todo);
  }
  return progress;
}

export function filterVisibleTaskLinks(
  links: readonly AssistantTaskLink[],
  ownerKey: string | undefined,
  suppressedTaskHeaderKeys: ReadonlySet<string>,
): readonly AssistantTaskLink[] {
  let filtered: AssistantTaskLink[] | undefined;
  for (let i = 0; i < links.length; i += 1) {
    const link = links[i]!;
    const isHidden =
      Boolean(link.dispatched) ||
      Boolean(ownerKey && suppressedTaskHeaderKeys.has(`${ownerKey}::${link.threadId}`));
    if (isHidden) {
      if (!filtered) filtered = links.slice(0, i);
    } else if (filtered) {
      filtered.push(link);
    }
  }
  return filtered ?? links;
}

export function resolveSupersededTaskIds(
  links: readonly Pick<AssistantTaskLink, "threadId">[],
  ownerKey: string,
  hasLaterTaskFooter: (threadId: string, ownerKey: string) => boolean,
): ReadonlySet<string> | undefined {
  let result: Set<string> | undefined;
  for (const link of links) {
    if (hasLaterTaskFooter(link.threadId, ownerKey)) {
      if (!result) result = new Set<string>();
      result.add(link.threadId);
    }
  }
  return result;
}

export function projectVisibleTaskConversation(
  conversation: Pick<Transcript, "messages" | "runs">,
  dialogueOnly: boolean,
) {
  const filtered = dialogueOnly
    ? conversation.messages.filter(isDialogueVisibleMessage)
    : conversation.messages;
  const runs = dialogueOnly
    ? (() => {
        const visibleRunIds = new Set<string>();
        for (const message of filtered) {
          if (message.runId) visibleRunIds.add(message.runId);
        }
        return conversation.runs.filter(
          ({ run }) =>
            visibleRunIds.has(run.id) ||
            ACTIVE_DIALOGUE_RUN_STATES.has(run.state),
        );
      })()
    : conversation.runs;
  const runningRunIds = new Set<string>();
  for (const { run } of conversation.runs) {
    if (ACTIVE_DIALOGUE_RUN_STATES.has(run.state)) {
      runningRunIds.add(run.id);
    }
  }
  return { visibleMessages: filtered, visibleRuns: runs, runningRunIds };
}

/**
 * Runs whose Task links still wait for the message that carries them. The server records
 * those messages just after a Run ends, so a Run seen running keeps its running placement
 * until they arrive; otherwise the quote bar and Task row leave the bubble and come back.
 */
export function projectAnchoringRunIds(
  runningRunIds: ReadonlySet<string>,
  runLinksByRunId: ReadonlyMap<string, readonly RouterRunTaskLink[]>,
  previous: ReadonlySet<string>,
): ReadonlySet<string> {
  const result = new Set(runningRunIds);
  for (const runId of previous) {
    const links = runLinksByRunId.get(runId);
    if (!links?.length) continue;
    // An explicit reply records its report while the Run is still going; dispatches are recorded only at its end.
    const dispatches = links.filter((link) => link.relation === "dispatch");
    if (!(dispatches.length ? dispatches : links).some((link) => link.messageId)) result.add(runId);
  }
  return result;
}
