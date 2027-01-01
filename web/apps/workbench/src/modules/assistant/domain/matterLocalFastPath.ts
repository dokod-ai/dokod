import type { Snapshot } from "valtio/vanilla";
import type {
  ConversationMessage,
  Interaction,
  MatterConversationReply,
  MatterMilestone,
  RouterConversationContext,
  RunResult,
  TaskPullRequest,
  ThreadPublishedFilePreview,
} from "@dokod/sdk";
import type { MatterLocateSource } from "../../../shared/chat/bubbleMatterContext";
import {
  CHANNEL_REPLY_PREFIX,
  QUESTION_PREFIX,
  ROUTER_REPLY_REF_KIND,
  matchesMessageContextTarget,
  parseMessageContextTarget,
} from "../../../shared/chat/messageContextTarget";
import { isVisibleAssistantReplyMessage } from "./homeTaskPeek";

export interface LocalMatterAttribution {
  readonly byInputId?: Readonly<Record<string, readonly string[]>>;
  readonly byRunId?: Readonly<Record<string, readonly string[]>>;
  readonly byTaskThreadId?: Readonly<Record<string, string>>;
}

export interface LocalMatterSliceSource {
  readonly matterId: string;
  readonly routerConversationId: string;
  readonly messages: readonly Snapshot<ConversationMessage>[];
  readonly runs: readonly Snapshot<RunResult>[];
  readonly interactions: readonly Snapshot<Interaction>[];
  readonly context: Partial<Snapshot<RouterConversationContext>>;
  readonly attribution?: LocalMatterAttribution | null;
}

/**
 * Synchronously derives a 0-frame optimistic Matter slice from messages and
 * runs already resident in the main Router conversation window.
 * Returns `null` when no visible message matches so older Matters outside the
 * loaded window do not flash an empty state before GetMatterConversation returns.
 */
export function buildLocalMatterSlice(
  source: LocalMatterSliceSource,
): MatterConversationReply | null {
  const { matterId, routerConversationId, messages, runs, interactions, context, attribution } = source;
  if (!matterId || !routerConversationId || messages.length === 0) return null;

  const byInputId = attribution?.byInputId ?? context.inputMattersByInputId;
  const byRunId = attribution?.byRunId ?? context.runMattersByRunId;
  const byTaskThreadId = attribution?.byTaskThreadId ?? context.taskMatterByThreadId;
  const focusedByInputId = context.focusedMatterByInputId;

  const matchedRunIds = new Set<string>();
  if (byRunId) {
    for (const [runId, ids] of Object.entries(byRunId)) {
      if (runId && ids?.includes(matterId)) matchedRunIds.add(runId);
    }
  }
  const matchedInputIds = new Set<string>();
  if (byInputId) {
    for (const [inputId, ids] of Object.entries(byInputId)) {
      if (inputId && ids?.includes(matterId)) matchedInputIds.add(inputId);
    }
  }
  if (focusedByInputId) {
    for (const [inputId, mid] of Object.entries(focusedByInputId)) {
      if (inputId && mid === matterId) matchedInputIds.add(inputId);
    }
  }
  const matchedTaskIds = new Set<string>();
  if (byTaskThreadId) {
    for (const [taskId, mid] of Object.entries(byTaskThreadId)) {
      if (taskId && mid === matterId) matchedTaskIds.add(taskId);
    }
  }
  for (const link of context.runLinks ?? []) {
    if (link.routerRunId && link.taskThreadId && matchedTaskIds.has(link.taskThreadId)) {
      matchedRunIds.add(link.routerRunId);
    }
  }
  for (const msg of messages) {
    if (
      msg.role === "user" &&
      msg.runId &&
      ((msg.input?.inputId && matchedInputIds.has(msg.input.inputId)) || matchedInputIds.has(msg.id))
    ) {
      matchedRunIds.add(msg.runId);
    }
  }

  if (matchedRunIds.size === 0 && matchedInputIds.size === 0) return null;

  const filteredMessages = messages.filter(
    (msg) =>
      (msg.runId && matchedRunIds.has(msg.runId)) ||
      (msg.role === "user" &&
        ((msg.input?.inputId && matchedInputIds.has(msg.input.inputId)) || matchedInputIds.has(msg.id))),
  );
  if (filteredMessages.length === 0) return null;

  const filteredRuns = runs.filter((entry) => matchedRunIds.has(entry.run.id));
  const filteredInteractions = interactions.filter((ix) => matchedRunIds.has(ix.runId));
  const filteredReplies = (context.replies ?? []).filter((r) => matchedRunIds.has(r.runId));
  const filteredRunLinks = (context.runLinks ?? []).filter((l) => matchedRunIds.has(l.routerRunId));
  const referencedTaskIds = new Set<string>(matchedTaskIds);
  for (const link of filteredRunLinks) {
    if (link.taskThreadId) referencedTaskIds.add(link.taskThreadId);
  }
  const filteredHandoffs = (context.handoffs ?? []).filter((h) =>
    referencedTaskIds.has(h.taskThreadId),
  );

  const filterRunList = (ids: readonly string[] | undefined): string[] =>
    (ids ?? []).filter((id) => matchedRunIds.has(id));

  const nextFocused: Record<string, string> = {};
  if (focusedByInputId) {
    for (const msg of filteredMessages) {
      if (msg.role !== "user") continue;
      const key =
        msg.input?.inputId && focusedByInputId[msg.input.inputId]
          ? msg.input.inputId
          : focusedByInputId[msg.id]
            ? msg.id
            : "";
      if (key) {
        nextFocused[key] = focusedByInputId[key]!;
      }
    }
  }

  return {
    matterId,
    nextCursor: "",
    segments: [
      {
        routerConversationId,
        isCurrentMain: true,
        messages: filteredMessages as unknown as ConversationMessage[],
        runs: filteredRuns as unknown as RunResult[],
        interactions: filteredInteractions as unknown as Interaction[],
        context: {
          replies: filteredReplies as unknown as RouterConversationContext["replies"],
          handoffs: filteredHandoffs as unknown as RouterConversationContext["handoffs"],
          runLinks: filteredRunLinks as unknown as RouterConversationContext["runLinks"],
          guestConversations: (context.guestConversations ?? []) as unknown as RouterConversationContext["guestConversations"],
          missingReferences: (context.missingReferences ?? []) as unknown as RouterConversationContext["missingReferences"],
          handoffsUnavailable: Boolean(context.handoffsUnavailable),
          toolSettledRunIds: filterRunList(context.toolSettledRunIds),
          dispatchReceiptRunIds: filterRunList(context.dispatchReceiptRunIds),
          suppressedNativeReplyRunIds: filterRunList(context.suppressedNativeReplyRunIds),
          focusedMatterByInputId: nextFocused,
          ...(context.matters ? { matters: context.matters as unknown as RouterConversationContext["matters"] } : {}),
          ...(byInputId ? { inputMattersByInputId: byInputId as Record<string, string[]> } : {}),
          ...(byRunId ? { runMattersByRunId: byRunId as Record<string, string[]> } : {}),
          ...(byTaskThreadId ? { taskMatterByThreadId: byTaskThreadId as Record<string, string> } : {}),
        },
      },
    ],
  };
}

/** Deduplicates pull requests for one milestone step across authoritative milestone PRs and live Thread PRs. */
export function mergeStepPullRequests(
  milestonePullRequests: readonly TaskPullRequest[] | undefined,
  livePullRequests: readonly TaskPullRequest[] | undefined,
): readonly TaskPullRequest[] {
  const combined: TaskPullRequest[] = [];
  const seen = new Set<string>();
  const add = (pr: TaskPullRequest) => {
    const key = `${pr.repository.trim().toLowerCase()}#${pr.number}`;
    if (!pr.repository || pr.number <= 0 || seen.has(key)) return;
    seen.add(key);
    combined.push(pr);
  };
  for (const pr of milestonePullRequests ?? []) add(pr);
  for (const pr of livePullRequests ?? []) add(pr);
  return combined;
}

/**
 * Filters a single Task's path-deduplicated deliverables down to the files
 * belonging to one milestone step (matching `taskRunIds`). Falls back to the
 * milestone's inline files when `taskRunIds` is empty.
 */
export function filterStepPublishedFiles(
  milestone: Pick<MatterMilestone, "files" | "taskRunIds">,
  allTaskDeliverables: readonly ThreadPublishedFilePreview[] | undefined,
): readonly ThreadPublishedFilePreview[] {
  if (!allTaskDeliverables?.length) return milestone.files;
  if (!milestone.taskRunIds?.length) return milestone.files;
  const runSet = new Set(milestone.taskRunIds);
  const matched = allTaskDeliverables.filter((file) => !file.runId || runSet.has(file.runId));
  return matched.length > 0 ? matched : milestone.files;
}

/**
 * Resolves a progress milestone to a concrete message/attachment target ID
 * inside the currently loaded Matter conversation slice (`ThreadConversation`).
 * Returns `null` when the target is not yet present in loaded pages.
 */
export function resolveMilestoneSliceTargetId(
  milestone: Pick<
    MatterMilestone,
    "id" | "kind" | "status" | "sourceInputId" | "sourceRunId" | "taskThreadId"
  >,
  slice: MatterConversationReply | null | undefined,
): string | null {
  if (!slice?.segments?.length) return null;

  const findReplyTarget = (replyId: string, preferQuestion: boolean): string | null => {
    if (!replyId) return null;
    for (const seg of slice.segments) {
      const reply = seg.context?.replies?.find((item) => item.id === replyId);
      if (reply) {
        if (preferQuestion || (reply.question && !reply.question.resolvedAt)) {
          return `${QUESTION_PREFIX}${reply.id}`;
        }
        return `${CHANNEL_REPLY_PREFIX}${reply.id}`;
      }
      const refMsg = seg.messages.find(
        (msg) =>
          msg.kind === "reference" &&
          msg.reference?.refKind === ROUTER_REPLY_REF_KIND &&
          msg.reference.refId === replyId,
      );
      if (refMsg) {
        return preferQuestion
          ? `${QUESTION_PREFIX}${replyId}`
          : `${CHANNEL_REPLY_PREFIX}${replyId}`;
      }
    }
    return null;
  };

  const findRunTarget = (runId: string): string | null => {
    if (!runId) return null;
    for (let i = slice.segments.length - 1; i >= 0; i -= 1) {
      const seg = slice.segments[i]!;
      const replies = seg.context?.replies ?? [];
      for (let r = replies.length - 1; r >= 0; r -= 1) {
        const reply = replies[r]!;
        if (reply.runId === runId && reply.id) {
          return reply.question && !reply.question.resolvedAt
            ? `${QUESTION_PREFIX}${reply.id}`
            : `${CHANNEL_REPLY_PREFIX}${reply.id}`;
        }
      }
      const suppressed = new Set(seg.context?.suppressedNativeReplyRunIds ?? []);
      if (!suppressed.has(runId)) {
        for (let m = seg.messages.length - 1; m >= 0; m -= 1) {
          const msg = seg.messages[m]!;
          if (msg.runId === runId && isVisibleAssistantReplyMessage(msg)) {
            return msg.id;
          }
        }
      }
      for (let m = seg.messages.length - 1; m >= 0; m -= 1) {
        const msg = seg.messages[m]!;
        if (msg.runId === runId && msg.role === "user") {
          return msg.id;
        }
      }
    }
    return null;
  };

  const findUserInputTarget = (inputId: string): string | null => {
    if (!inputId) return null;
    for (let i = slice.segments.length - 1; i >= 0; i -= 1) {
      const seg = slice.segments[i]!;
      for (let m = seg.messages.length - 1; m >= 0; m -= 1) {
        const msg = seg.messages[m]!;
        if (msg.role === "user" && (msg.input?.inputId === inputId || msg.id === inputId)) {
          return msg.id;
        }
      }
    }
    return null;
  };

  if (milestone.kind === "owner_decision") {
    const byReply = findReplyTarget(milestone.id, milestone.status === "needs_attention");
    if (byReply) return byReply;
  }

  if (milestone.sourceRunId) {
    const byRun = findRunTarget(milestone.sourceRunId);
    if (byRun) return byRun;
  }

  if (milestone.sourceInputId) {
    const byInput = findUserInputTarget(milestone.sourceInputId);
    if (byInput) return byInput;
  }

  if (milestone.taskThreadId) {
    for (let i = slice.segments.length - 1; i >= 0; i -= 1) {
      const seg = slice.segments[i]!;
      const links = seg.context?.runLinks ?? [];
      for (let l = links.length - 1; l >= 0; l -= 1) {
        const link = links[l]!;
        if (link.taskThreadId === milestone.taskThreadId && link.routerRunId) {
          const byLinkedRun = findRunTarget(link.routerRunId);
          if (byLinkedRun) return byLinkedRun;
        }
      }
    }
  }

  return null;
}

/**
 * The ID one message has in the loaded Matter conversation, or `null` while the
 * page that holds it is not loaded. A message the server had not confirmed when
 * it was clicked has another ID there; its input is the same.
 */
export function resolveSliceMessageId(
  source: Pick<MatterLocateSource, "messageId" | "inputId">,
  slice: MatterConversationReply | Snapshot<MatterConversationReply> | null | undefined,
): string | null {
  const target = parseMessageContextTarget(source.messageId);
  for (const seg of slice?.segments ?? []) {
    if (target.kind === "reference" && seg.context?.replies?.some((reply) => reply.id === target.refId)) {
      return source.messageId;
    }
    if (seg.messages.some((msg) => matchesMessageContextTarget(msg, target))) return source.messageId;
    const sent = source.inputId
      ? seg.messages.find((msg) => msg.role === "user" && msg.input?.inputId === source.inputId)
      : undefined;
    if (sent) return sent.id;
  }
  return null;
}

/**
 * The timeline entry a clicked message or Task row stands for, or `null` when
 * the timeline has none: another entry of the same Task would mislead.
 */
export function resolveSourceMilestoneId(
  source: Omit<MatterLocateSource, "messageId">,
  milestones:
    | readonly Pick<
        MatterMilestone,
        "id" | "kind" | "sourceInputId" | "sourceRunId" | "taskThreadId" | "taskRunIds"
      >[]
    | undefined,
): string | null {
  const { inputId, runId, replyId, taskThreadId, taskRunId, dispatched } = source;
  const newest = (matches: (item: NonNullable<typeof milestones>[number]) => boolean) =>
    milestones?.findLast(matches)?.id ?? null;
  // A step lists every Run it covers, but only the Router Run of its newest dispatch.
  const stepOfTaskRun = () =>
    taskRunId
      ? newest((item) => item.taskThreadId === taskThreadId && item.taskRunIds.includes(taskRunId))
      : null;

  if (taskThreadId && dispatched) {
    return (
      stepOfTaskRun() ??
      (runId
        ? newest(
            (item) =>
              item.kind === "task_step" && item.taskThreadId === taskThreadId && item.sourceRunId === runId,
          )
        : null)
    );
  }
  const question = replyId
    ? newest((item) => item.kind === "owner_decision" && item.id === replyId)
    : null;
  if (question || taskThreadId) return question ?? stepOfTaskRun();
  return (
    (inputId ? newest((item) => item.sourceInputId === inputId) : null) ??
    (runId ? newest((item) => item.sourceRunId === runId) : null)
  );
}
