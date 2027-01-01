import type { RouterRunTaskLink } from "@dokod/sdk";
import { conversationMessageText, type TranscriptRun } from "../../../shared/chat/conversation";
import { extractInlineChoices } from "../../../shared/chat/inlineChoices";
import { parseMessageTimestampMs } from "../../../shared/chat/messageTimestamp";
import type { ChatAvatarActivity } from "../../../shared/chat/toolPresentation";
import {
  resolvePendingInteractionConfirmations,
  type BlockingConfirmationItem,
} from "./blockingConfirmationState";
import { resolveChoiceGroups, type ChoiceGuidanceReceiptInput, type ChoicePendingInput } from "./inlineChoiceDismissal";
import type { ConversationMessage, ThreadState } from "./models";
import { formatPublishedReplyMarkdown, publishedReplyBodyText, type PublishedReply } from "./publishedReplies";
import { draftChannelReplyQuote } from "./replies";
import { resolveChannelReplyOrigin, type TaskExecutionStatus } from "./taskContext";
import type { AssistantTaskLink, ConversationTaskTrace } from "./taskHandoffChain";
import { removeDispatchLinks } from "./threadLink";
import { ACTIVE_DIALOGUE_RUN_STATES } from "./threadTaskTraceProjection";

export function prepareChannelReplies({
  channelReplies,
  channelReplyTaskLinks,
  dialogueOnly,
  effectiveRunActivities,
  extractChoices,
  fallbackImageLabel,
  filterVisibleTaskLinks,
  origin,
  replyTaskTitles,
  resolveBubbleTaskStatuses,
  resolveSupersededTaskIds,
  resolvedRunTaskTitles,
  runLinksByRunId,
  runReportThreads,
  taskTrace,
  threadId,
  threadIdByHandoffId,
}: {
  readonly channelReplies: readonly PublishedReply[];
  readonly channelReplyTaskLinks: ReadonlyMap<string, readonly AssistantTaskLink[]>;
  readonly dialogueOnly: boolean;
  readonly effectiveRunActivities?: Readonly<Record<string, ChatAvatarActivity>>;
  readonly extractChoices: boolean;
  readonly fallbackImageLabel: string;
  readonly filterVisibleTaskLinks: (links: readonly AssistantTaskLink[], ownerKey: string) => readonly AssistantTaskLink[];
  readonly origin: string;
  readonly replyTaskTitles: Readonly<Record<string, string>>;
  readonly resolveBubbleTaskStatuses: (
    links: readonly AssistantTaskLink[],
    activity: ChatAvatarActivity,
    ownerKey: string,
  ) => ReadonlyMap<string, TaskExecutionStatus> | undefined;
  readonly resolveSupersededTaskIds: (links: readonly AssistantTaskLink[], ownerKey: string) => ReadonlySet<string> | undefined;
  readonly resolvedRunTaskTitles: ReadonlyMap<string, string>;
  readonly runLinksByRunId: ReadonlyMap<string, readonly RouterRunTaskLink[]>;
  readonly runReportThreads: ReadonlyMap<string, readonly string[]>;
  readonly taskTrace?: Pick<ConversationTaskTrace, "originContext"> | null;
  readonly threadId: string;
  readonly threadIdByHandoffId: ReadonlyMap<string, string>;
}) {
  return channelReplies.map((reply) => {
    const rawReplyText = publishedReplyBodyText(reply);
    const directTaskThreadId =
      reply.taskThreadId ||
      (reply.handoffId ? threadIdByHandoffId.get(reply.handoffId) : undefined);
    const links = reply.runId ? runLinksByRunId.get(reply.runId) : undefined;
    const replyTaskLinks = channelReplyTaskLinks.get(reply.id) ?? [];
    const replyOwnerKey = `reply:${reply.id}`;
    const replyDispatchedLinks = replyTaskLinks.filter((link) => link.dispatched);
    const replyFooterLinks = filterVisibleTaskLinks(replyTaskLinks, replyOwnerKey);
    const resolvedReplyOrigin =
      dialogueOnly && taskTrace
        ? resolveChannelReplyOrigin({
            replyId: reply.id,
            runId: reply.runId || undefined,
            inputId: reply.inputId || undefined,
            isReportRun: Boolean(reply.runId && runReportThreads.get(reply.runId)?.length),
            links,
            taskThreadId: directTaskThreadId,
            originContext: taskTrace.originContext,
          })
        : { originPrompts: [] };
    const replyOriginPrompts = resolvedReplyOrigin.originPrompts;
    const replyOriginAutomation = resolvedReplyOrigin.originAutomation;
    const renderedThreadIds = new Set(
      [...replyDispatchedLinks, ...replyFooterLinks].map((link) => link.threadId),
    );
    const replyContent = formatPublishedReplyMarkdown(reply, {
      transformText: renderedThreadIds.size > 0
        ? (body) => removeDispatchLinks(body, renderedThreadIds, origin)
        : undefined,
      fallbackImageLabel,
    });
    const replyBodyWithoutChoices = extractInlineChoices(rawReplyText).body;
    const copyableReplyText = extractChoices ? replyBodyWithoutChoices : rawReplyText;
    const replyAttachmentId = `channel-reply:${reply.id}`;
    const replyTaskTitle =
      replyTaskTitles[reply.id] ||
      (reply.runId ? resolvedRunTaskTitles.get(reply.runId) : undefined) ||
      replyTaskLinks[0]?.title ||
      undefined;
    const runReplyActivity =
      (reply.runId ? effectiveRunActivities?.[reply.runId] : undefined) ?? "idle";
    const replySupersededTaskIds = resolveSupersededTaskIds(replyTaskLinks, replyOwnerKey);
    const replyTaskStatuses =
      replyFooterLinks.length > 0
        ? resolveBubbleTaskStatuses(replyFooterLinks, runReplyActivity, replyOwnerKey)
        : undefined;
    let replyRunningThreadIds: Set<string> | undefined;
    if (replyTaskStatuses) {
      for (const [id, status] of replyTaskStatuses) {
        if (status === "running") {
          if (!replyRunningThreadIds) replyRunningThreadIds = new Set<string>();
          replyRunningThreadIds.add(id);
        }
      }
    }
    const replyAtMs = parseMessageTimestampMs(reply.createdAt) || undefined;
    const workspaceFileContext = {
      threadId,
      runId: reply.runId || undefined,
    };
    const replyQuote = draftChannelReplyQuote({
      replyAttachmentId,
      runId: reply.runId || undefined,
      threadId,
      text: copyableReplyText,
      mediaParts: reply.content,
    });
    return {
      reply,
      replyAttachmentId,
      replyContent,
      copyableReplyText,
      replyQuote,
      replyTaskTitle,
      replyBodyWithoutChoices,
      replyOriginPrompts,
      replyOriginAutomation,
      replyTaskLinks,
      replyFooterLinks,
      replyDispatchedLinks,
      replyTaskStatuses,
      replySupersededTaskIds,
      replyRunningThreadIds,
      replyOwnerKey,
      replyAtMs,
      workspaceFileContext,
    };
  });
}

export function resolvePendingGuidanceReceipts(
  runs: readonly { readonly guidance?: readonly ChoiceGuidanceReceiptInput[] }[],
  messageQuotes: ThreadState["guidanceMessageQuotes"],
) {
  return runs.flatMap((result) =>
    (result.guidance ?? [])
      .filter((receipt) => receipt.kind === "steer_run" && receipt.state === "pending")
      .map((receipt) => {
        const cachedQuotes = receipt.inputId ? messageQuotes[receipt.inputId] : undefined;
        return cachedQuotes?.length ? { ...receipt, messageQuotes: cachedQuotes } : receipt;
      }),
  );
}

type PreparedChannelReply = ReturnType<typeof prepareChannelReplies>[number];

export function projectInlineChoices({
  preparedChannelReplies,
  ownerDecisionRunIds,
  pendingInputs,
  queuedInputs,
  ...input
}: Omit<Parameters<typeof resolveChoiceGroups>[0], "channelReplies" | "pendingInputs" | "queuedInputs"> & {
  readonly preparedChannelReplies: readonly Pick<
    PreparedChannelReply,
    "reply" | "replyAttachmentId" | "replyAtMs" | "replyContent" |
    "replyTaskLinks" | "replySupersededTaskIds" | "replyRunningThreadIds"
  >[];
  readonly ownerDecisionRunIds?: ReadonlySet<string>;
  readonly pendingInputs: readonly (ChoicePendingInput & { readonly status: string })[];
  readonly queuedInputs: readonly (ChoicePendingInput & { readonly failureDetail?: unknown })[];
}) {
  const groups = resolveChoiceGroups({
    ...input,
    pendingInputs: pendingInputs.filter((item) => item.status !== "failed"),
    queuedInputs: queuedInputs.filter((item) => !item.failureDetail),
    channelReplies: preparedChannelReplies.map((item) => ({
      id: item.replyAttachmentId,
      rawId: item.reply.id,
      runId: item.reply.runId,
      text: item.replyContent,
      createdAtMs: item.replyAtMs,
      taskLinks: item.replyTaskLinks,
      supersededTaskIds: item.replySupersededTaskIds,
      runningTaskIds: item.replyRunningThreadIds,
    })),
  });
  let dismissed = groups.dismissed;
  if (ownerDecisionRunIds?.size) {
    const merged = new Set(dismissed);
    for (const message of input.messages) {
      if (message.runId && ownerDecisionRunIds.has(message.runId)) merged.add(message.id);
    }
    for (const item of preparedChannelReplies) {
      if (item.reply.runId && ownerDecisionRunIds.has(item.reply.runId)) merged.add(item.replyAttachmentId);
    }
    dismissed = merged;
  }
  return { dismissed, open: groups.open.filter((id) => !dismissed.has(id)) };
}

const EMPTY_CONFIRMATIONS: readonly BlockingConfirmationItem[] = [];
const EMPTY_IDS: ReadonlySet<string> = new Set();

export function projectBlockingConfirmations({
  externalItems,
  preparedChannelReplies,
  ...input
}: Parameters<typeof resolvePendingInteractionConfirmations>[0] & {
  readonly externalItems?: readonly BlockingConfirmationItem[];
  readonly preparedChannelReplies: readonly Pick<PreparedChannelReply, "reply" | "replyAttachmentId">[];
}) {
  const blockingConfirmationItems = input.readOnly
    ? EMPTY_CONFIRMATIONS
    : externalItems ?? resolvePendingInteractionConfirmations(input);
  const pendingConfirmationIds = new Set<string>();
  if (blockingConfirmationItems.length > 0 && preparedChannelReplies.length > 0) {
    const questionIds = new Set<string>();
    for (const item of blockingConfirmationItems) {
      if (item.kind === "question-card" && item.id.startsWith("question:")) {
        questionIds.add(item.id.slice("question:".length));
      }
    }
    if (questionIds.size > 0) {
      for (const item of preparedChannelReplies) {
        if (questionIds.has(item.reply.id)) pendingConfirmationIds.add(item.replyAttachmentId);
      }
    }
  }
  return { blockingConfirmationItems, pendingConfirmationIds };
}

export function resolvePendingRequestRunIds(items?: readonly BlockingConfirmationItem[]): ReadonlySet<string> {
  if (!items?.length) return EMPTY_IDS;
  const runIds = new Set<string>();
  for (const item of items) {
    if (item.kind === "request-card" && item.runId) runIds.add(item.runId);
  }
  return runIds.size > 0 ? runIds : EMPTY_IDS;
}

export { projectRequestCardAnchors, type RequestCardAnchorEntry } from "../../../shared/chat/requestCardAnchors";

export function isRunDeliverableReply(message: ConversationMessage): boolean {
  return message.role === "assistant" && !message.notice && Boolean(message.runId) && message.kind === "text";
}

export function indexRunDeliverableBodies(
  assistantMessages: readonly ConversationMessage[],
  channelReplies: readonly PublishedReply[],
) {
  const bodiesByRunId = new Map<string, string[]>();
  const activeRunIds = new Set<string>();
  for (const m of assistantMessages) {
    const text = conversationMessageText(m);
    if (!text) continue;
    if (m.status === "running") activeRunIds.add(m.runId);
    const bodies = bodiesByRunId.get(m.runId) ?? [];
    bodies.push(text);
    bodiesByRunId.set(m.runId, bodies);
  }
  for (const reply of channelReplies) {
    if (!reply.runId) continue;
    const body = formatPublishedReplyMarkdown(reply);
    if (!body.trim()) continue;
    const bodies = bodiesByRunId.get(reply.runId) ?? [];
    bodies.push(body);
    bodiesByRunId.set(reply.runId, bodies);
  }
  return { bodiesByRunId, activeRunIds };
}

export function findRunsWithVisibleReplyOrActivity(
  messages: readonly ConversationMessage[],
  channelReplies: readonly PublishedReply[],
  runs: readonly { readonly run: TranscriptRun }[],
): ReadonlySet<string> {
  const runIds = new Set<string>();
  for (const message of messages) {
    if (message.runId && message.role === "assistant" && !message.child?.agentSessionId && message.kind === "text") {
      runIds.add(message.runId);
    }
  }
  for (const reply of channelReplies) {
    if (reply.runId) runIds.add(reply.runId);
  }
  for (const { run } of runs) {
    if (ACTIVE_DIALOGUE_RUN_STATES.has(run.state)) runIds.add(run.id);
  }
  return runIds;
}

export function resolveChannelReplyArrivals(
  publishedReplies: readonly Pick<PublishedReply, "id">[],
  channelReplies: readonly Pick<PublishedReply, "id" | "createdAt">[],
  seenIds: ReadonlySet<string>,
  baselineSettled: boolean,
  nowMs: number,
) {
  if (!baselineSettled) {
    return { seen: [...publishedReplies, ...channelReplies].map((reply) => reply.id), live: [] };
  }
  const seen = new Set<string>();
  const live: string[] = [];
  for (const reply of channelReplies) {
    if (seenIds.has(reply.id) || seen.has(reply.id)) continue;
    seen.add(reply.id);
    const createdMs = Date.parse(reply.createdAt);
    if (Number.isFinite(createdMs) && createdMs > 0 && nowMs - createdMs < 15_000) {
      live.push(reply.id);
    }
  }
  return { seen: [...seen], live };
}

export function isLiveChannelReply(recordedAt: number, nowMs: number): boolean {
  return nowMs - recordedAt <= 2_500;
}
