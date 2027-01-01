import type { RouterRunTaskLink, TodoProgress } from "@dokod/sdk";
import type { TaskWorkspaceEnvironment } from "../../../shared/taskWorkspaceLocation";
import type { Thread } from "./models";
import { resolveThreadDisplayModel, threadDisplayModelLabel } from "../../../shared/chat/compactModelLabel";
import type { PublishedReply } from "./publishedReplies";
import { resolveThreadExecutionStatus } from "./taskExecutionStatus";
import type { AssistantTaskLink, ConversationTaskTrace, TaskExecutionStatus } from "./taskContext";

export interface DirectoryStoreShape {
  readonly surface: string;
  readonly threadsById: Readonly<Record<string, Thread>>;
  readonly stoppingThreadIds?: readonly string[];
  readonly taskDrawerLocate?: { readonly threadId: string } | null;
}

export interface TaskProgressStoreShape {
  readonly counts: {
    readonly working?: number;
    readonly needs_me?: number;
  };
  readonly sections: {
    readonly active: { readonly ids: readonly string[] };
    readonly completed: { readonly ids: readonly string[] };
  };
}

export interface ReferencedTaskThreadProjection {
  readonly id: string;
  readonly thread: Thread;
  readonly title: string;
  readonly computerId: string;
  readonly agentKey: string;
  /** Model label of the last started Run, or the Thread's configured model before the first Run starts. */
  readonly modelLabel: string;
  /** Reasoning effort of the last started Run, or the Thread's configured effort before the first Run starts. */
  readonly reasoningEffort: string;
  readonly executionStatus: TaskExecutionStatus | undefined;
  readonly inWorkingSection: boolean;
  readonly status: string;
  readonly currentRunState: string;
  readonly latestRunStatus: string;
  readonly progressState: string;
  readonly completionToken: string;
  readonly todoProgress: TodoProgress | undefined;
}

export interface ConversationDirectorySlice {
  readonly surface: string;
  readonly isTaskDrawerLocateTarget: boolean;
  readonly hasActiveTaskProgress: boolean;
  readonly referencedTasks: ReadonlyMap<string, ReferencedTaskThreadProjection>;
  readonly stoppingTaskIds: ReadonlySet<string>;
}

export function sameTodoProgress(
  a: TodoProgress | undefined,
  b: TodoProgress | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.completedSteps === b.completedSteps && a.totalSteps === b.totalSteps;
}

export function collectReferencedTaskThreadIds(input: {
  readonly currentThreadId: string;
  readonly workDispatches: readonly { readonly taskThreadId?: string }[];
  readonly runLinks: readonly Pick<RouterRunTaskLink, "taskThreadId">[];
  readonly runLinkedThreads: readonly { readonly threadId?: string }[];
  readonly publishedReplies: readonly Pick<PublishedReply, "taskThreadId">[];
}): Set<string> {
  const ids = new Set<string>();
  const add = (id: string | undefined) => {
    if (id && id !== input.currentThreadId) {
      ids.add(id);
    }
  };
  for (const dispatch of input.workDispatches) add(dispatch.taskThreadId);
  for (const link of input.runLinks) add(link.taskThreadId);
  for (const linked of input.runLinkedThreads) add(linked.threadId);
  for (const reply of input.publishedReplies) add(reply.taskThreadId);
  return ids;
}

export function sameStringSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const item of b) {
    if (!a.has(item)) return false;
  }
  return true;
}

export function projectConversationDirectorySlice(input: {
  readonly directory: DirectoryStoreShape;
  readonly taskProgress: TaskProgressStoreShape;
  readonly currentThreadId: string;
  readonly isRouterThread?: boolean;
  readonly dialogueOnly: boolean;
  readonly referencedTaskThreadIds: ReadonlySet<string>;
}): ConversationDirectorySlice {
  const {
    directory,
    taskProgress,
    currentThreadId,
    dialogueOnly,
    referencedTaskThreadIds,
  } = input;

  const surface = directory.surface;
  const isTaskDrawerLocateTarget = Boolean(
    directory.taskDrawerLocate && directory.taskDrawerLocate.threadId === currentThreadId,
  );
  const hasActiveTaskProgress =
    dialogueOnly &&
    ((taskProgress.counts.working ?? 0) > 0 || (taskProgress.counts.needs_me ?? 0) > 0);

  const referencedTasks = new Map<string, ReferencedTaskThreadProjection>();
  const stoppingTaskIds = new Set<string>();
  if (referencedTaskThreadIds.size > 0) {
    if (directory.stoppingThreadIds?.length) {
      for (const id of directory.stoppingThreadIds) {
        if (referencedTaskThreadIds.has(id)) {
          stoppingTaskIds.add(id);
        }
      }
    }
    const { active, completed } = taskProgress.sections;
    const listedIds = new Set([...active.ids, ...completed.ids]);
    for (const id of referencedTaskThreadIds) {
      const thread = directory.threadsById[id];
      if (!thread) continue;
      const displayModel = resolveThreadDisplayModel(thread);
      referencedTasks.set(id, {
        id,
        thread,
        title: thread.title?.trim() ?? "",
        computerId: thread.agentComputerId ?? "",
        agentKey: thread.agentKey?.trim() ?? "",
        modelLabel: threadDisplayModelLabel(displayModel),
        reasoningEffort: displayModel.reasoningEffort,
        executionStatus: resolveThreadExecutionStatus(thread, null),
        inWorkingSection: thread.progress?.section === "working" && listedIds.has(id),
        status: thread.status ?? "",
        currentRunState: thread.currentRunState ?? "",
        latestRunStatus: thread.activity?.latestRun?.status ?? "",
        progressState: thread.progress?.state ?? "",
        completionToken: thread.progress?.runId || thread.progress?.lastActivityAt || "",
        todoProgress: thread.progress?.todoProgress,
      });
    }
  }

  return {
    surface,
    isTaskDrawerLocateTarget,
    hasActiveTaskProgress,
    referencedTasks,
    stoppingTaskIds,
  };
}

export function sameConversationDirectorySlice(
  prev: ConversationDirectorySlice,
  next: ConversationDirectorySlice,
): boolean {
  if (prev === next) return true;
  if (
    prev.surface !== next.surface ||
    prev.isTaskDrawerLocateTarget !== next.isTaskDrawerLocateTarget ||
    prev.hasActiveTaskProgress !== next.hasActiveTaskProgress ||
    prev.referencedTasks.size !== next.referencedTasks.size ||
    !sameStringSet(prev.stoppingTaskIds, next.stoppingTaskIds)
  ) {
    return false;
  }
  for (const [id, nextTask] of next.referencedTasks) {
    const prevTask = prev.referencedTasks.get(id);
    if (!prevTask) return false;
    if (
      prevTask.title !== nextTask.title ||
      prevTask.computerId !== nextTask.computerId ||
      prevTask.agentKey !== nextTask.agentKey ||
      prevTask.modelLabel !== nextTask.modelLabel ||
      prevTask.reasoningEffort !== nextTask.reasoningEffort ||
      prevTask.executionStatus !== nextTask.executionStatus ||
      prevTask.inWorkingSection !== nextTask.inWorkingSection ||
      prevTask.status !== nextTask.status ||
      prevTask.currentRunState !== nextTask.currentRunState ||
      prevTask.latestRunStatus !== nextTask.latestRunStatus ||
      prevTask.progressState !== nextTask.progressState ||
      prevTask.completionToken !== nextTask.completionToken ||
      !sameTodoProgress(prevTask.todoProgress, nextTask.todoProgress)
    ) {
      return false;
    }
  }
  return true;
}

export function serializeTaskWorkspaceEnvironment(
  env: TaskWorkspaceEnvironment | null | undefined,
): string {
  if (!env) return "";
  return `${env.location}:${env.workspaceName ?? ""}`;
}

export function serializeTodoProgress(todo: TodoProgress | null | undefined): string {
  if (!todo) return "";
  return `${todo.completedSteps}/${todo.totalSteps}`;
}

export function serializeAssistantTaskLinks(
  links: readonly AssistantTaskLink[],
): string {
  if (!links.length) return "";
  let out = "";
  for (let i = 0; i < links.length; i += 1) {
    const link = links[i]!;
    if (i > 0) out += ",";
    out += `${link.threadId}|${link.title}|${link.tone}|${link.dispatched ? "1" : "0"}|${link.dispatchKind ?? ""}|${link.reportTaskRunId ?? link.dispatchTaskRunId ?? ""}`;
  }
  return out;
}

/**
 * Computes a compact signature covering every field displayed by mounted
 * `LiveAssistantTaskFooter` instances for tasks referenced by the current
 * conversation. Changes to unrelated tasks leave the signature unchanged so
 * `AssistantTaskFooterLiveContext` keeps its exact reference.
 */
export function computeAssistantTaskFooterDisplaySignature(input: {
  readonly footerMetaRevision: number;
  readonly referencedTaskThreadIds: ReadonlySet<string>;
  readonly taskTrace: ConversationTaskTrace | null;
  readonly threadById: ReadonlyMap<string, Thread>;
  readonly taskStatusById: ReadonlyMap<string, TaskExecutionStatus>;
  readonly runningTaskIds: ReadonlySet<string>;
  readonly stoppingTaskIds?: ReadonlySet<string>;
  readonly taskEnvironments?: Readonly<Record<string, TaskWorkspaceEnvironment>>;
  readonly unreadTaskTones?: Readonly<Record<string, string>>;
}): string {
  const {
    footerMetaRevision,
    referencedTaskThreadIds,
    taskTrace,
    threadById,
    taskStatusById,
    runningTaskIds,
    stoppingTaskIds,
    taskEnvironments,
    unreadTaskTones,
  } = input;

  const parts: string[] = [`m:${footerMetaRevision}`];

  if (referencedTaskThreadIds.size > 0) {
    const sortedIds = [...referencedTaskThreadIds].sort();
    for (const id of sortedIds) {
      const status = taskStatusById.get(id) ?? "";
      const running = runningTaskIds.has(id) ? "1" : "0";
      const stopping = stoppingTaskIds?.has(id) ? "1" : "0";
      const todo = serializeTodoProgress(threadById.get(id)?.progress?.todoProgress);
      const env = serializeTaskWorkspaceEnvironment(taskEnvironments?.[id]);
      const unread = unreadTaskTones?.[id] ?? "";
      parts.push(`t:${id}|${status}|${running}|${stopping}|${todo}|${env}|${unread}`);
    }
  }

  if (taskTrace) {
    for (const [messageId, trace] of taskTrace.byMessageId) {
      if (!trace.taskLinks.length) continue;
      const originTaskId = trace.originPrompts[trace.originPrompts.length - 1]?.taskId ?? "";
      parts.push(`msg:${messageId}|${originTaskId}|${serializeAssistantTaskLinks(trace.taskLinks)}`);
    }
  }

  return parts.join("\n");
}
