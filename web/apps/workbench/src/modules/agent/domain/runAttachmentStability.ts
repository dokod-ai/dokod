import type { TodoProgress } from "@dokod/sdk";
import type { TaskWorkspaceEnvironment } from "../../../shared/taskWorkspaceLocation";
import {
  serializeAssistantTaskLinks,
  serializeTaskWorkspaceEnvironment,
  serializeTodoProgress,
} from "./conversationDirectoryProjection";
import type {
  AssistantOriginAutomation,
  AssistantOriginPrompt,
  AssistantTaskLink,
  ConversationTaskTrace,
  TaskExecutionStatus,
} from "./taskContext";

export interface StableItemEntry<TItem> {
  readonly id: string;
  readonly signature: string;
  readonly build: () => TItem;
}

export interface StableItemCache<TItem> {
  reconcile(entries: readonly StableItemEntry<TItem>[]): readonly TItem[];
}

/**
 * Reconciles a keyed list of projected items (such as run attachments) by
 * structural signature: unchanged items keep their exact previous object
 * identity (and React element reference) without invoking `build()`, and the
 * returned array reference stays identical when every entry is unchanged.
 */
export function createStableItemCache<TItem>(): StableItemCache<TItem> {
  let prevById = new Map<string, { readonly signature: string; readonly item: TItem }>();
  let prevList: readonly TItem[] = [];

  return {
    reconcile(entries: readonly StableItemEntry<TItem>[]): readonly TItem[] {
      const nextById = new Map<string, { readonly signature: string; readonly item: TItem }>();
      const nextList: TItem[] = new Array(entries.length);
      let anyChanged = entries.length !== prevList.length;

      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i]!;
        const cached = prevById.get(entry.id);
        let item: TItem;
        if (cached && cached.signature === entry.signature) {
          item = cached.item;
          nextById.set(entry.id, cached);
        } else {
          item = entry.build();
          nextById.set(entry.id, { signature: entry.signature, item });
        }
        nextList[i] = item;
        if (!anyChanged && prevList[i] !== item) {
          anyChanged = true;
        }
      }

      prevById = nextById;
      if (!anyChanged) {
        return prevList;
      }
      prevList = nextList;
      return nextList;
    },
  };
}

export function stabilizeArrayByElementIdentity<TItem>(
  prev: readonly TItem[],
  next: readonly TItem[],
): readonly TItem[] {
  if (prev.length !== next.length) return next;
  for (let i = 0; i < next.length; i += 1) {
    if (prev[i] !== next[i]) return next;
  }
  return prev;
}

export function serializeOriginPrompts(
  prompts: readonly AssistantOriginPrompt[],
): string {
  if (!prompts.length) return "";
  return prompts
    .map(
      (prompt) =>
        `${prompt.taskRunId ?? ""}:${prompt.sourceRole ?? ""}:${prompt.messageId ?? ""}:${prompt.answeredMessageId ?? ""}:${prompt.taskId ?? ""}:${prompt.excerpt}:${prompt.truncated ? "1" : "0"}`,
    )
    .join(",");
}

export function serializeOriginAutomation(
  automation: AssistantOriginAutomation | undefined,
): string {
  if (!automation) return "";
  return `${automation.automationId ?? ""}:${automation.title ?? ""}`;
}

const EMPTY_ASSISTANT_CHROME_SIGNATURES: ReadonlyMap<string, string> = new Map();

export function computeAssistantChromeSignaturesByMessageId(input: {
  readonly dialogueOnly: boolean;
  readonly taskTrace: ConversationTaskTrace | null;
  readonly filterVisibleTaskLinks: (
    links: readonly AssistantTaskLink[],
    ownerKey?: string,
  ) => readonly AssistantTaskLink[];
}): ReadonlyMap<string, string> {
  if (!input.dialogueOnly || !input.taskTrace) {
    return EMPTY_ASSISTANT_CHROME_SIGNATURES;
  }
  const byMessageId = new Map<string, string>();
  for (const [messageId, trace] of input.taskTrace.byMessageId) {
    const hasHeader = trace.originPrompts.length > 0 || Boolean(trace.originAutomation);
    const hasDispatched = trace.taskLinks.some((link) => link.dispatched);
    const hasFooter =
      hasDispatched ||
      input.filterVisibleTaskLinks(trace.taskLinks, `msg:${messageId}`).length > 0;
    if (!hasHeader && !hasFooter) continue;
    const originSig = serializeOriginPrompts(trace.originPrompts);
    const autoSig = serializeOriginAutomation(trace.originAutomation);
    byMessageId.set(
      messageId,
      `${hasHeader ? "1" : "0"}|${originSig}|${autoSig}|${hasFooter ? "1" : "0"}`,
    );
  }
  return byMessageId.size > 0 ? byMessageId : EMPTY_ASSISTANT_CHROME_SIGNATURES;
}

export function stabilizeStringMap(
  prev: ReadonlyMap<string, string>,
  next: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  if (prev === next) return prev;
  if (prev.size !== next.size) return next;
  for (const [key, value] of next) {
    if (prev.get(key) !== value) return next;
  }
  return prev;
}

export function buildFallbackDispatchAttachmentSignature(input: {
  readonly anchorRunId: string;
  readonly taskThreadId: string;
  readonly title: string;
  readonly dispatchStatus: TaskExecutionStatus | undefined;
  readonly locale: string;
}): string {
  return `${input.anchorRunId}\u0000${input.taskThreadId}\u0000${input.title}\u0000${input.dispatchStatus ?? ""}\u0000${input.locale}`;
}

export function buildChannelReplyAttachmentSignature(input: {
  readonly threadId: string;
  readonly replyAttachmentId: string;
  readonly anchorRunId: string | null;
  readonly createdAt: string;
  readonly locale: string;
  readonly replyContent: string;
  readonly copyableReplyText: string;
  readonly replyBodyWithoutChoices: string;
  readonly replyTaskTitle: string | undefined;
  readonly canReply: boolean;
  readonly hasReplyQuote: boolean;
  readonly originReturnRevision?: number;
  readonly hasAcknowledgeUnread?: boolean;
  readonly hasSelectQuickReply: boolean;
  readonly hasEditQuickReply?: boolean;
  readonly choicesDisabled: boolean;
  readonly choicesDismissed: boolean;
  readonly pendingConfirmation?: boolean;
  readonly replyOriginPrompts: readonly AssistantOriginPrompt[];
  readonly replyOriginAutomation: AssistantOriginAutomation | undefined;
  readonly replyDispatchedLinks: readonly AssistantTaskLink[];
  readonly replyFooterLinks: readonly AssistantTaskLink[];
  readonly taskStatusById: ReadonlyMap<string, TaskExecutionStatus>;
  readonly replyTaskStatuses: ReadonlyMap<string, TaskExecutionStatus> | undefined;
  readonly replySupersededTaskIds: ReadonlySet<string> | undefined;
  readonly runningTaskIds: ReadonlySet<string>;
  readonly replyRunningThreadIds: ReadonlySet<string> | undefined;
  readonly replyTodoProgressByThreadId: ReadonlyMap<string, TodoProgress>;
  readonly taskEnvironments?: Readonly<Record<string, TaskWorkspaceEnvironment>>;
  readonly unreadTaskTones?: Readonly<Record<string, string>>;
  readonly collapseState: "none" | "collapsed" | "expanded";
  readonly inboxSaveState?: string;
}): string {
  const dispatchedDetails = input.replyDispatchedLinks
    .map((link) => {
      const id = link.threadId;
      return `${id}:${input.taskStatusById.get(id) ?? ""}:${input.runningTaskIds.has(id) ? "1" : "0"}:${input.replySupersededTaskIds?.has(id) ? "1" : "0"}:${serializeTaskWorkspaceEnvironment(input.taskEnvironments?.[id])}`;
    })
    .join(",");

  const footerDetails = input.replyFooterLinks
    .map((link) => {
      const id = link.threadId;
      return `${id}:${input.replyTaskStatuses?.get(id) ?? ""}:${input.replySupersededTaskIds?.has(id) ? "1" : "0"}:${input.replyRunningThreadIds?.has(id) ? "1" : "0"}:${serializeTodoProgress(input.replyTodoProgressByThreadId.get(id))}:${serializeTaskWorkspaceEnvironment(input.taskEnvironments?.[id])}:${input.unreadTaskTones?.[id] ?? ""}`;
    })
    .join(",");

  return [
    input.threadId,
    input.replyAttachmentId,
    input.anchorRunId ?? "",
    input.createdAt,
    input.locale,
    input.replyContent,
    input.copyableReplyText,
    input.replyBodyWithoutChoices,
    input.replyTaskTitle ?? "",
    input.canReply ? "1" : "0",
    input.hasReplyQuote ? "1" : "0",
    input.originReturnRevision ?? "",
    input.hasAcknowledgeUnread ? "1" : "0",
    input.hasSelectQuickReply ? "1" : "0",
    input.hasEditQuickReply ? "1" : "0",
    input.choicesDisabled ? "1" : "0",
    input.choicesDismissed ? "1" : "0",
    input.pendingConfirmation ? "1" : "0",
    serializeOriginPrompts(input.replyOriginPrompts),
    serializeOriginAutomation(input.replyOriginAutomation),
    serializeAssistantTaskLinks(input.replyDispatchedLinks),
    dispatchedDetails,
    serializeAssistantTaskLinks(input.replyFooterLinks),
    footerDetails,
    input.collapseState,
    input.inboxSaveState ?? "",
  ].join("\u0000");
}
