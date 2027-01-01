import type { RouterRunTaskLink } from "@dokod/sdk";
import type { ConversationMessage } from "./models";
import type { PublishedReply } from "./publishedReplies";

/**
 * Resolves a human-readable task display title, ensuring raw thread IDs are
 * never exposed as visible labels while titles are still loading.
 */
export function resolveTaskLinkDisplayTitle(
  rawTitle: string | undefined,
  threadId: string,
  fallbackTitle: string,
): string {
  const trimmed = rawTitle?.trim() ?? "";
  const id = threadId.trim();
  if (!trimmed || (id && trimmed === id)) {
    return fallbackTitle;
  }
  return trimmed;
}

export type TaskAccentTone = "blue" | "green" | "orange" | "pink" | "brand";

export type TaskExecutionStatus = "running" | "stopping" | "stopped" | "waiting" | "failed" | "completed" | "closed";

export type TaskDispatchKind = "dispatched" | "continued";

const TASK_ACCENT_TONES: readonly TaskAccentTone[] = [
  "blue",
  "green",
  "orange",
  "pink",
  "brand",
];

export function taskAccentTone(taskId: string): TaskAccentTone {
  let hash = 2166136261;
  for (let i = 0; i < taskId.length; i += 1) {
    hash ^= taskId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return TASK_ACCENT_TONES[Math.abs(hash) % TASK_ACCENT_TONES.length]!;
}

export interface AssistantOriginPrompt {
  readonly taskRunId?: string;
  readonly messageId?: string;
  /** The user's message the reply answers; not `messageId` when that message quotes a reply. */
  readonly answeredMessageId?: string;
  /** Role of the referenced message ("assistant" when resolved from an explicit user quote). */
  readonly sourceRole?: "user" | "assistant";
  readonly excerpt: string;
  readonly truncated: boolean;
  readonly taskId?: string;
  /** Triggering user prompt summary, retained when `sourceRole === "assistant"` for task history round matching. */
  readonly userPromptExcerpt?: string;
  readonly userPromptTruncated?: boolean;
}

export interface AssistantOriginAutomation {
  readonly automationId?: string;
  readonly title?: string;
}

export interface AssistantTaskLink {
  readonly threadId: string;
  readonly title: string;
  readonly tone: TaskAccentTone;
  readonly dispatched?: boolean;
  readonly dispatchKind?: TaskDispatchKind;
  /** Task run ID that produced this completion report, when confirmed by report metadata. */
  readonly reportTaskRunId?: string;
  /** Task run ID that this dispatch started, once that run exists. */
  readonly dispatchTaskRunId?: string;
}

export interface AssistantMessageTrace {
  readonly originPrompts: readonly AssistantOriginPrompt[];
  /** The user's messages a combined report answers, which has no single origin to show. */
  readonly answeredMessageIds?: readonly string[];
  readonly originAutomation?: AssistantOriginAutomation;
  readonly taskLinks: readonly AssistantTaskLink[];
  readonly primaryTaskId?: string;
}

export interface UserMessageEntry {
  readonly message: ConversationMessage;
  readonly index: number;
}

export type ChannelReplyTimelineEntry = Pick<PublishedReply, "id" | "runId" | "createdAt"> &
  Partial<Pick<PublishedReply, "text" | "content" | "taskThreadId" | "handoffId">>;

export interface VisibleChatTimeline {
  readonly indexByKey: ReadonlyMap<string, number>;
}

export interface OriginContext {
  readonly timeline: VisibleChatTimeline;
  readonly userMessagesByRunId: ReadonlyMap<string, readonly UserMessageEntry[]>;
  readonly automationOriginByRunId: ReadonlyMap<string, AssistantOriginAutomation>;
  readonly messagesById: ReadonlyMap<string, ConversationMessage>;
  readonly channelRepliesByAttachmentId: ReadonlyMap<string, ChannelReplyTimelineEntry>;
  readonly reportLinksByInputId?: ReadonlyMap<string, readonly RouterRunTaskLink[]>;
  readonly hasReportLinkInputIds?: boolean;
  readonly mentions?: ReadonlyMap<string, string>;
}

export interface ConversationTaskTrace {
  readonly originContext: OriginContext;
  readonly claimedReportRuns: ReadonlySet<string>;
  readonly byMessageId: ReadonlyMap<string, AssistantMessageTrace>;
  readonly taskIdsByMessageId: ReadonlyMap<string, readonly string[]>;
  readonly messageIdsByTaskId: ReadonlyMap<string, readonly string[]>;
  readonly userMessagesByRunId: ReadonlyMap<string, readonly UserMessageEntry[]>;
}

/** Channel replies are inserted at their Run's end (or by time when unanchored).
 * Compare the same timeline used for reply origins, never two independent clocks. */
export function isLaterTaskFooter(
  timeline: VisibleChatTimeline | undefined,
  currentKey: string,
  targetKey: string | undefined,
): boolean {
  const current = timeline?.indexByKey.get(currentKey);
  const target = targetKey ? timeline?.indexByKey.get(targetKey) : undefined;
  return current !== undefined && target !== undefined && target > current;
}

export function resolveTaskFooterTimeline(
  trace: ConversationTaskTrace,
  channelLinks: ReadonlyMap<string, readonly AssistantTaskLink[]>,
): Map<string, readonly string[]> {
  const timeline = new Map<string, string[]>();
  const append = (threadId: string, key: string) => {
    let keys = timeline.get(threadId);
    if (!keys) {
      keys = [key];
      timeline.set(threadId, keys);
      return;
    }
    if (keys[keys.length - 1] !== key) keys.push(key);
  };
  for (const key of trace.originContext.timeline.indexByKey.keys()) {
    const native = key.startsWith("msg:") ? trace.byMessageId.get(key.slice(4)) : undefined;
    const links = key.startsWith("reply:") ? channelLinks.get(key.slice(6)) : native?.taskLinks;
    for (const link of links ?? []) {
      if (!link.dispatched) append(link.threadId, key);
    }
  }
  return timeline;
}

/** Explicit channel bindings win. A Run-wide report is only a fallback for
 * an unclaimed report, never evidence that a later dispatch is another handoff. */
export function channelReplyOwnsReport(
  reply: Pick<PublishedReply, "inputId">,
  threadId: string,
  directTaskThreadId: string | undefined,
  links: readonly RouterRunTaskLink[] | undefined,
  canInheritReport: boolean,
): boolean {
  if (directTaskThreadId) return directTaskThreadId === threadId;
  if (reply.inputId && links?.some((link) => link.relation !== "dispatch" && link.inputId)) {
    return links.some((link) =>
      link.relation !== "dispatch" && link.taskThreadId === threadId && link.inputId === reply.inputId,
    );
  }
  return canInheritReport;
}

function findDispatchLink(
  links: readonly RouterRunTaskLink[] | undefined,
  threadId: string,
  messageId?: string,
): RouterRunTaskLink | undefined {
  const exact = messageId
    ? links?.find(
        (item) =>
          item.relation === "dispatch" &&
          item.taskThreadId === threadId &&
          item.messageId === messageId,
      )
    : undefined;
  return (
    exact ??
    links?.find(
      (item) => item.relation === "dispatch" && item.taskThreadId === threadId,
    )
  );
}

export function resolveTaskDispatchKind(
  links: readonly RouterRunTaskLink[] | undefined,
  threadId: string,
  messageId?: string,
): TaskDispatchKind {
  return findDispatchLink(links, threadId, messageId)?.dispatchKind === "continue"
    ? "continued"
    : "dispatched";
}

export function resolveTaskDispatchRunId(
  links: readonly RouterRunTaskLink[] | undefined,
  threadId: string,
  messageId?: string,
): string | undefined {
  return findDispatchLink(links, threadId, messageId)?.taskRunId || undefined;
}
