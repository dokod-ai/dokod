import { createContext, memo, useContext, type RefObject } from "react";
import type { TodoProgress } from "@dokod/sdk";
import type { ChatAvatarActivity } from "../../../shared/chat/toolPresentation";
import type { TaskWorkspaceEnvironment } from "../../../shared/taskWorkspaceLocation";
import type { AssistantTaskLink, ConversationTaskTrace, TaskExecutionStatus } from "../domain/taskContext";
import {
  AssistantReplyTasks,
  type TaskHeaderUnreadTone,
} from "./TaskTraceBar";

export interface AssistantTaskFooterLiveContextValue {
  readonly taskTraceRef: RefObject<ConversationTaskTrace | null>;
  readonly filterVisibleTaskLinks: (
    links: readonly AssistantTaskLink[],
    ownerKey?: string,
  ) => readonly AssistantTaskLink[];
  readonly resolveSupersededTaskIds: (
    links: readonly AssistantTaskLink[],
    ownerKey: string,
  ) => ReadonlySet<string> | undefined;
  readonly resolveBubbleTaskStatuses: (
    links: readonly { readonly threadId: string }[],
    avatarActivity?: ChatAvatarActivity,
    ownerKey?: string,
  ) => Map<string, TaskExecutionStatus> | undefined;
  readonly resolveTaskTodoProgress: (
    links: readonly AssistantTaskLink[],
    ownerKey: string,
  ) => Map<string, TodoProgress>;
  readonly taskStatusById: ReadonlyMap<string, TaskExecutionStatus>;
  readonly taskEnvironments?: Readonly<Record<string, TaskWorkspaceEnvironment>>;
  readonly runningTaskIds: ReadonlySet<string>;
  readonly stoppingTaskIds: ReadonlySet<string>;
  readonly unreadTaskTones?: Readonly<Record<string, TaskHeaderUnreadTone>>;
  readonly onAcknowledgeUnreadTask?: (threadId: string) => void;
  readonly onStopTask?: (threadId: string, control: Element) => void;
  readonly jumpToLatestTask: (threadId: string, ownerKey: string) => void;
  readonly openAgentThread: (threadId: string) => void;
  readonly prefetchAgentThread: (threadId: string) => Promise<void>;
}

export const AssistantTaskFooterLiveContext =
  createContext<AssistantTaskFooterLiveContextValue | null>(null);

function runningThreadIds(statuses: ReadonlyMap<string, TaskExecutionStatus> | undefined) {
  let running: Set<string> | undefined;
  if (statuses) {
    for (const [id, status] of statuses) {
      if (status !== "running") continue;
      running ??= new Set<string>();
      running.add(id);
    }
  }
  return running;
}

export const LiveAssistantTaskFooter = memo(function LiveAssistantTaskFooter({
  messageId,
  runId,
  avatarActivity,
}: {
  readonly messageId: string;
  readonly runId?: string;
  readonly avatarActivity?: ChatAvatarActivity;
}) {
  const ctx = useContext(AssistantTaskFooterLiveContext);
  if (!ctx) return null;
  const trace = ctx.taskTraceRef.current?.byMessageId.get(messageId);
  if (!trace) return null;
  const ownerKey = `msg:${messageId}`;
  const footerTaskLinks = ctx.filterVisibleTaskLinks(trace.taskLinks, ownerKey);
  if (!footerTaskLinks.length && !trace.taskLinks.some((link) => link.dispatched)) return null;

  const footerStatuses = footerTaskLinks.length
    ? ctx.resolveBubbleTaskStatuses(footerTaskLinks, avatarActivity, ownerKey)
    : undefined;

  return (
    <AssistantReplyTasks
      taskLinks={trace.taskLinks}
      reportedLinks={footerTaskLinks}
      origins={trace.originPrompts}
      identityKey={ownerKey}
      sourceMessageId={messageId}
      sourceRunId={runId}
      taskStatuses={ctx.taskStatusById}
      runningThreadIds={ctx.runningTaskIds}
      reportedStatuses={footerStatuses}
      reportedRunningThreadIds={runningThreadIds(footerStatuses)}
      taskEnvironments={ctx.taskEnvironments}
      supersededThreadIds={ctx.resolveSupersededTaskIds(trace.taskLinks, ownerKey)}
      stoppingThreadIds={ctx.stoppingTaskIds}
      todoProgressByThreadId={ctx.resolveTaskTodoProgress(footerTaskLinks, ownerKey)}
      unreadTaskTones={ctx.unreadTaskTones}
      onAcknowledgeUnreadTask={ctx.onAcknowledgeUnreadTask}
      onJumpToLatestTask={(id) => ctx.jumpToLatestTask(id, ownerKey)}
      onOpenTask={ctx.openAgentThread}
      onPrefetchTask={ctx.prefetchAgentThread}
      onStopTask={ctx.onStopTask}
    />
  );
});
