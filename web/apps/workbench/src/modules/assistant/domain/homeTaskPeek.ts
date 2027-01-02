import { summarizeWorkspaceGitDiff } from "./local-git-diff";
import { taskPromptQuery, type TaskOriginalPromptQuery } from "../../../shared/chat/taskPromptHistory";
import type {
  FailureClass,
  InboxAsset,
  InboxItem,
  Item,
  ThreadPublishedFilePreview,
  ThreadWebPreview,
  TaskPullRequest,
} from "@dokod/sdk";
import type { ConversationMessage, Thread } from "../../agent/contract";
import type { AgentHandoff, HandoffRunReport } from "../../handoffs/contract";
import {
  conversationMessageText,
  isVisibleAssistantReplyMessage,
} from "../../../shared/chat/conversation";
import {
  stripLeadingQuotePrefix,
  stripMarkdownForPlainText,
} from "../../../shared/chat/textPreview";

export type HomeTaskStatus = "running" | "stopping" | "stopped" | "waiting" | "done" | "failed";

export type HomeTaskPeekSummaryState = "content" | "thinking" | "empty";

/**
 * Determines whether the assistant progress/summary row in `TaskPeekCard`
 * renders resolved text, falls back to the thinking label for running tasks
 * when no activity/step summary is available yet, or stays absent for
 * non-running tasks without a summary. Never enters a loading/skeleton state.
 */
export function resolveTaskPeekSummaryState(input: {
  readonly status: HomeTaskStatus;
  readonly summary: string;
}): HomeTaskPeekSummaryState {
  if (input.summary.trim()) return "content";
  if (input.status === "running") return "thinking";
  return "empty";
}

export interface HomeTaskDiffSummary {
  readonly additions: number;
  readonly deletions: number;
  readonly files: number;
  readonly branch?: string;
  readonly baseRef?: string;
  readonly repoRoot?: string;
  readonly branchFiles?: number;
  readonly workingTreeFiles?: number;
}

export type HomeTaskDeliverable =
  | {
      readonly key: string;
      readonly kind: "inbox-asset";
      readonly label: string;
      readonly itemId: string;
      readonly asset: InboxAsset;
      readonly mimeType?: string;
    }
  | {
      readonly key: string;
      readonly kind: "image";
      readonly label: string;
      readonly attachmentId: string;
      readonly mimeType?: string;
    }
  | {
      readonly key: string;
      readonly kind: "video";
      readonly label: string;
      readonly attachmentId: string;
      readonly mimeType?: string;
    }
  | {
      readonly key: string;
      readonly kind: "web-preview";
      /** Empty when the page has no title. */
      readonly label: string;
      readonly subtitle: string;
      readonly url: string;
      readonly screenshotId?: string;
    }
  | {
      readonly key: string;
      readonly kind: "drive-item";
      readonly label: string;
      readonly itemId: string;
      readonly mimeType?: string;
    }
  | {
      readonly key: string;
      readonly kind: "attachment";
      readonly label: string;
      readonly attachmentId: string;
      readonly mimeType?: string;
      readonly screenshotId?: string;
    }
  | {
      readonly key: string;
      readonly kind: "external-link";
      readonly label: string;
      readonly subtitle: string;
      readonly url: string;
    };

export type HomeTaskPrimaryArtifact =
  | Omit<Extract<HomeTaskDeliverable, { kind: "web-preview" }>, "key">
  | Omit<Extract<HomeTaskDeliverable, { kind: "drive-item" }>, "key">
  | Omit<Extract<HomeTaskDeliverable, { kind: "attachment" }>, "key">
  | Omit<Extract<HomeTaskDeliverable, { kind: "external-link" }>, "key">
  | {
      readonly kind: "git-diff";
      readonly label: string;
      readonly baseRef?: string;
      readonly repoRoot?: string;
      readonly additions: number;
      readonly deletions: number;
      readonly files: number;
    };

export interface HomeTaskPeekData {
  readonly initialTitle?: string;
  /** Set when the task failed for a recorded reason; the card words it. */
  readonly failureClass?: FailureClass;
  /** The task's own words: its question, report or reply. */
  readonly summary: string;
  readonly lastResultSummary?: string;
  readonly runningRunId?: string;
  readonly originalPrompt?: string;
  readonly promptQuery?: TaskOriginalPromptQuery;
  readonly stepsProgress?: { readonly completed: number; readonly total: number };
  readonly diff: HomeTaskDiffSummary | null;
  readonly deliverables: readonly HomeTaskDeliverable[];
  readonly primaryArtifact: HomeTaskPrimaryArtifact | null;
  /** Pull requests the Agent linked to the task, newest link first. */
  readonly pullRequests: readonly TaskPullRequest[];
}

const HTTP_URL_RE = /^https?:\/\/\S+$/i;
const IMAGE_FILE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/iu;
const VIDEO_FILE_EXT_RE = /\.(mp4|webm|mov|m4v|ogv)$/iu;
const MAX_PEEK_DELIVERABLES = 8;
const MAX_PEEK_PROMPT_CHARS = 1200;
const MAX_PEEK_SUMMARY_CHARS = 1200;

function clipPreviewChars(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  return `${chars.slice(0, maxChars - 1).join("").trimEnd()}…`;
}

function isImageDeliverableMeta(name?: string, mimeType?: string): boolean {
  if (mimeType && /^image\//iu.test(mimeType.trim())) return true;
  if (name && IMAGE_FILE_EXT_RE.test(name.trim())) return true;
  return false;
}

export function isVideoDeliverableMeta(name?: string, mimeType?: string): boolean {
  const normalizedMime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (normalizedMime.startsWith("video/")) return true;
  if (name && VIDEO_FILE_EXT_RE.test(name.trim())) return true;
  return false;
}

function parseTimestampMs(value: string | undefined): number {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

function safeHostFromUrl(rawUrl: string): string {
  try {
    return new URL(rawUrl).host;
  } catch {
    return rawUrl;
  }
}

export function cleanTaskPrompt(raw: string): string {
  const trimmed = stripLeadingQuotePrefix(raw);
  if (!trimmed) return "";
  const cleaned = stripMarkdownForPlainText(trimmed, {
    dropDeliverableMentions: false,
    stripLeadingAt: true,
    stripFencedCode: false,
  });
  return clipPreviewChars(cleaned, MAX_PEEK_PROMPT_CHARS);
}

export function cleanTaskReply(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const cleaned = stripMarkdownForPlainText(trimmed, {
    dropDeliverableMentions: false,
    stripLeadingAt: true,
    stripFencedCode: false,
  });
  return clipPreviewChars(cleaned, MAX_PEEK_PROMPT_CHARS);
}

/**
 * Strips Markdown formatting and mention/link syntax into clean, single-paragraph
 * plain text for the task peek card, leaving visual overflow truncation to CSS
 * `-webkit-line-clamp` rather than an early character cutoff.
 */
export function stripMarkdownForPeek(raw: string): string {
  const text = stripMarkdownForPlainText(raw, {
    dropDeliverableMentions: true,
    stripLeadingAt: true,
    trimTrailingColon: true,
  });
  return clipPreviewChars(text, MAX_PEEK_SUMMARY_CHARS);
}

export function extractHomeTaskDiff(thread: Thread): HomeTaskDiffSummary | null {
  const summary = thread.gitSummary;
  if (!summary) return null;
  const counts = summarizeWorkspaceGitDiff(summary);
  if (counts.additions <= 0 && counts.deletions <= 0 && counts.files <= 0) return null;
  return {
    additions: counts.additions,
    deletions: counts.deletions,
    files: counts.files,
    branch: summary.branch?.trim() || undefined,
    baseRef: counts.hasBranch ? summary.baseRef?.trim() || undefined : undefined,
    repoRoot: summary.repoRoot?.trim() || undefined,
    branchFiles: counts.branchFiles,
    workingTreeFiles: counts.workingTreeFiles,
  };
}

const EMPTY_HANDOFFS: readonly AgentHandoff[] = [];
const EMPTY_INBOX_ITEMS: readonly InboxItem[] = [];

export interface HomeTaskPeekIndex {
  /** Deduplicated (last-write-wins by handoffId) and descending-updatedAt sorted handoffs per taskThreadId. */
  readonly handoffsByTaskId: ReadonlyMap<string, readonly AgentHandoff[]>;
  /** Non-archived inbox items grouped by originThreadId, preserving original inboxItems order. */
  readonly activeInboxByOriginThreadId: ReadonlyMap<string, readonly InboxItem[]>;
}

function appendToBucket<T>(map: Map<string, T[]>, key: string, item: T): void {
  let bucket = map.get(key);
  if (!bucket) {
    bucket = [];
    map.set(key, bucket);
  }
  bucket.push(item);
}

/**
 * Builds O(1) lookup buckets across handoffs and inbox items so projecting N home
 * task cards runs in O(H log H_bucket + I + N) instead of O(N * (H + 2I)).
 *
 * Preserves exact equivalence with linear scans:
 * - Handoffs are deduplicated by `handoffId` (last write wins while preserving
 *   Map insertion order), bucketed by `taskThreadId`, and stably sorted by
 *   descending `updatedAt`.
 * - Active (non-archived) inbox items are bucketed by `originThreadId` in their
 *   original array order.
 */
export function createHomeTaskPeekIndex(input: {
  readonly handoffSources: readonly (readonly AgentHandoff[])[];
  readonly inboxItems: readonly InboxItem[];
}): HomeTaskPeekIndex {
  const handoffById = new Map<string, AgentHandoff>();
  for (const source of input.handoffSources) {
    for (const handoff of source) {
      if (handoff.handoffId) {
        handoffById.set(handoff.handoffId, handoff);
      }
    }
  }

  const handoffsByTaskId = new Map<string, AgentHandoff[]>();
  for (const handoff of handoffById.values()) {
    if (!handoff.taskThreadId) continue;
    appendToBucket(handoffsByTaskId, handoff.taskThreadId, handoff);
  }
  for (const bucket of handoffsByTaskId.values()) {
    if (bucket.length > 1) {
      bucket.sort((a, b) => parseTimestampMs(b.updatedAt) - parseTimestampMs(a.updatedAt));
    }
  }

  const activeInboxByOriginThreadId = new Map<string, InboxItem[]>();
  for (const item of input.inboxItems) {
    if (item.originThreadId && item.state !== "archived" && item.facts.agentPost) {
      appendToBucket(activeInboxByOriginThreadId, item.originThreadId, item);
    }
  }

  return {
    handoffsByTaskId,
    activeInboxByOriginThreadId,
  };
}

export { isVisibleAssistantReplyMessage };

export type PeekTodoExtraction =
  | {
      readonly kind: "found";
      readonly steps: NonNullable<NonNullable<Item["todoList"]>["steps"]>;
      readonly explanation?: string;
    }
  | { readonly kind: "cleared" }
  | null;

export function extractLatestPeekTodoList(
  messages: readonly ConversationMessage[],
  targetRunId?: string,
): PeekTodoExtraction {
  const message = latestPeekTodoMessage(messages, targetRunId);
  const todoList = message?.agentItem?.item?.todoList;
  if (!todoList) return null;
  if (todoList.steps?.length) {
    return { kind: "found", steps: todoList.steps, explanation: todoList.explanation?.trim() || undefined };
  }
  return { kind: "cleared" };
}

function latestPeekTodoMessage(
  messages: readonly ConversationMessage[],
  targetRunId?: string,
): ConversationMessage | undefined {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message || message.child || message.semantics?.memorySync) continue;
    if (targetRunId && message.runId !== targetRunId) continue;
    if (message.agentItem?.item?.todoList) return message;
  }
}

export interface HomeTaskPeekActivity {
  readonly runId: string;
  readonly ordinal: bigint;
  readonly version: bigint;
  readonly text: string;
}

/** Messages are ordered by their position in the Run, oldest first. */
export function latestHomeTaskProgress(
  messages: readonly ConversationMessage[],
  runId: string,
  describeTool: (message: ConversationMessage) => string | undefined,
): HomeTaskPeekActivity | null {
  const latestTodo = latestPeekTodoMessage(messages, runId);
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (
      message.runId !== runId ||
      message.role !== "assistant" ||
      message.child ||
      message.notice ||
      message.semantics?.memorySync
    ) {
      continue;
    }
    let text = "";
    if (message === latestTodo) {
      const step = message.agentItem?.item?.todoList?.steps?.find(
        (step) => step.status === "TODO_STATUS_IN_PROGRESS",
      );
      text = stripMarkdownForPeek(step?.text ?? "");
    } else if (message.kind === "tool_call" && ["running", "working"].includes(message.status)) {
      text = describeTool(message)?.trim() ?? "";
    } else if (message.kind === "text" && message.status === "completed") {
      const phase = message.agentItem?.item?.assistantText?.phase;
      // Native commentary appears in chat as live activity.
      if (phase !== "ASSISTANT_PHASE_FINAL" &&
        (phase === "ASSISTANT_PHASE_COMMENTARY" ||
          message.semantics?.userVisibleAssistantResponse === true)) {
        text = stripMarkdownForPeek(conversationMessageText(message) ?? "");
      }
    }
    if (text) {
      return { runId, ordinal: BigInt(message.ordinal), version: BigInt(message.version), text };
    }
  }
  return null;
}

export function retainHomeTaskPeekActivity(
  previous: HomeTaskPeekActivity | null,
  next: HomeTaskPeekActivity | null,
): HomeTaskPeekActivity | null {
  if (!next) return previous;
  if (previous?.runId === next.runId &&
    (previous.ordinal > next.ordinal ||
      (previous.ordinal === next.ordinal && previous.version > next.version))) {
    return previous;
  }
  return next;
}

function collectStructuredDeliverables(input: {
  readonly currentRunId?: string;
  readonly publishedFiles?: readonly ThreadPublishedFilePreview[];
  readonly webPreviews?: readonly ThreadWebPreview[];
  readonly reportContent?: HandoffRunReport["content"];
  readonly inboxAssets?: readonly InboxAsset[];
  readonly inboxItemId?: string;
}): readonly HomeTaskDeliverable[] {
  const items: HomeTaskDeliverable[] = [];
  const seenKeys = new Set<string>();
  const webPreviewUrls = new Set<string>();
  const push = (item: HomeTaskDeliverable) => {
    if (items.length >= MAX_PEEK_DELIVERABLES) return;
    if (seenKeys.has(item.key)) return;
    seenKeys.add(item.key);
    if (item.kind === "web-preview") {
      webPreviewUrls.add(item.url);
    }
    items.push(item);
  };

  const pushPublishedFile = (file: ThreadPublishedFilePreview) => {
    if (!file.attachmentId) return;
    const label = file.name?.trim() || file.attachmentId;
    if (isImageDeliverableMeta(label, file.mimeType)) {
      push({
        key: `att:${file.attachmentId}`,
        kind: "image",
        label,
        attachmentId: file.attachmentId,
        mimeType: file.mimeType,
      });
    } else if (isVideoDeliverableMeta(label, file.mimeType)) {
      push({
        key: `att:${file.attachmentId}`,
        kind: "video",
        label,
        attachmentId: file.attachmentId,
        mimeType: file.mimeType,
      });
    } else {
      push({
        key: `att:${file.attachmentId}`,
        kind: "attachment",
        label,
        attachmentId: file.attachmentId,
        mimeType: file.mimeType,
        screenshotId: file.screenshotId,
      });
    }
  };

  const pushWebPreview = (preview: ThreadWebPreview) => {
    const url = preview.url?.trim();
    if (!url || !HTTP_URL_RE.test(url)) return;
    const subtitle = safeHostFromUrl(url);
    const label = preview.title?.trim() || "";
    push({
      key: `web:${url}`,
      kind: "web-preview",
      label,
      subtitle,
      url,
      ...(preview.screenshotId ? { screenshotId: preview.screenshotId } : {}),
    });
  };

  const currentRunId = input.currentRunId?.trim() || "";
  const isCurrentRun = (runId?: string) => Boolean(currentRunId && runId === currentRunId);

  // 1. Current-run published files and web previews first.
  for (const file of input.publishedFiles ?? []) {
    if (isCurrentRun(file.runId)) pushPublishedFile(file);
  }
  for (const wp of input.webPreviews ?? []) {
    if (isCurrentRun(wp.runId)) pushWebPreview(wp);
  }

  // 2. Current-run router report attachments and inbox assets.
  for (const part of input.reportContent ?? []) {
    if (!part.attachmentId) continue;
    const label = part.name?.trim() || part.attachmentId;
    if (part.type === "image" || isImageDeliverableMeta(label, part.mimeType)) {
      push({
        key: `att:${part.attachmentId}`,
        kind: "image",
        label,
        attachmentId: part.attachmentId,
        mimeType: part.mimeType,
      });
    } else if (part.type === "video" || isVideoDeliverableMeta(label, part.mimeType)) {
      push({
        key: `att:${part.attachmentId}`,
        kind: "video",
        label,
        attachmentId: part.attachmentId,
        mimeType: part.mimeType,
      });
    } else {
      push({
        key: `att:${part.attachmentId}`,
        kind: "attachment",
        label,
        attachmentId: part.attachmentId,
        mimeType: part.mimeType,
      });
    }
  }

  for (const asset of input.inboxAssets ?? []) {
    if (asset.type === "drive_item" && asset.driveItemId) {
      push({
        key: `drive-item:${asset.driveItemId}`,
        kind: "drive-item",
        label: asset.name?.trim() || asset.label?.trim() || asset.driveItemId,
        itemId: asset.driveItemId,
        mimeType: asset.mimeType,
      });
    } else if (asset.type === "resource" && asset.id && input.inboxItemId) {
      push({
        key: `inbox:${input.inboxItemId}:${asset.id}`,
        kind: "inbox-asset",
        itemId: input.inboxItemId,
        asset,
        label: asset.name?.trim() || asset.label?.trim() || asset.id,
        mimeType: asset.mimeType,
      });
    } else if (asset.type === "external_link" && asset.url && HTTP_URL_RE.test(asset.url.trim())) {
      const url = asset.url.trim();
      if (webPreviewUrls.has(url)) continue;
      const label = asset.label?.trim() || asset.name?.trim() || safeHostFromUrl(url);
      push({
        key: `url:${url}`,
        kind: "external-link",
        label,
        subtitle: safeHostFromUrl(url),
        url,
      });
    }
  }

  // 3. Remaining Thread-level published files and active web previews from
  // earlier Runs (already newest-first from the server).
  for (const file of input.publishedFiles ?? []) {
    if (!isCurrentRun(file.runId)) pushPublishedFile(file);
  }
  for (const wp of input.webPreviews ?? []) {
    if (!isCurrentRun(wp.runId)) pushWebPreview(wp);
  }

  return items;
}

export interface BuildHomeTaskPeekInput {
  readonly thread: Thread;
  readonly status: HomeTaskStatus;
  readonly handoffs?: readonly AgentHandoff[];
  readonly inboxItems?: readonly InboxItem[];
  readonly index?: HomeTaskPeekIndex;
  readonly previousResultSummary?: string;
}

function resolveTaskCurrentRunFacts(input: {
  readonly threadId: string;
  readonly thread?: Thread;
  readonly handoffs?: readonly AgentHandoff[];
  readonly inboxItems?: readonly InboxItem[];
  readonly index?: HomeTaskPeekIndex;
}) {
  const { threadId, thread, index } = input;
  const matchedHandoffs = index
    ? (index.handoffsByTaskId.get(threadId) ?? EMPTY_HANDOFFS)
    : (input.handoffs ?? EMPTY_HANDOFFS)
        .filter((h) => h.taskThreadId === threadId)
        .sort((a, b) => parseTimestampMs(b.updatedAt) - parseTimestampMs(a.updatedAt));
  const latestHandoff = matchedHandoffs[0];
  const preview = thread?.preview;
  const currentRunId =
    thread?.progress?.runId || preview?.currentRun?.runId || "";
  const previewCurrentRun =
    preview?.currentRun &&
    (!currentRunId ||
      !preview.currentRun.runId ||
      preview.currentRun.runId === currentRunId)
      ? preview.currentRun
      : undefined;
  const matchedHandoffRun =
    latestHandoff?.lastRun &&
    (!currentRunId ||
      !latestHandoff.lastRun.runId ||
      latestHandoff.lastRun.runId === currentRunId)
      ? latestHandoff.lastRun
      : null;
  const currentReport = matchedHandoffRun?.report ?? null;
  const threadActiveInbox = index
    ? (index.activeInboxByOriginThreadId.get(threadId) ?? EMPTY_INBOX_ITEMS)
    : null;
  const matchedInbox = threadActiveInbox
    ? threadActiveInbox.find(
        (item) =>
          Boolean(item.facts.agentPost) &&
          (!currentRunId || !item.originRunId || item.originRunId === currentRunId),
      )
    : (input.inboxItems ?? EMPTY_INBOX_ITEMS).find(
        (item) =>
          item.originThreadId === threadId &&
          item.state !== "archived" &&
          Boolean(item.facts.agentPost) &&
          (!currentRunId || !item.originRunId || item.originRunId === currentRunId),
      );
  const diff = thread ? extractHomeTaskDiff(thread) : null;
  const deliverables = collectStructuredDeliverables({
    currentRunId,
    publishedFiles: preview?.files,
    webPreviews: preview?.webPreviews,
    reportContent: currentReport?.content,
    inboxAssets: matchedInbox?.facts.agentPost?.assets,
    inboxItemId: matchedInbox?.id,
  });
  return {
    matchedHandoffs,
    latestHandoff,
    preview,
    previewCurrentRun,
    currentRunId,
    matchedHandoffRun,
    currentReport,
    threadActiveInbox,
    matchedInbox,
    diff,
    deliverables,
  };
}

/**
 * Deterministic projection of a Home task's peek card from server-owned facts:
 *   - Thread.progress (high-frequency status, runId, todoProgress)
 *   - Thread.preview (HTTP-only static first input + current-run facts)
 *   - Handoff (causal dispatch/report linkage strictly keyed by task runId)
 */
export function buildHomeTaskPeekData(input: BuildHomeTaskPeekInput): HomeTaskPeekData {
  const { thread, status, handoffs, inboxItems, index } = input;
  const threadId = thread.id;

  const {
    matchedHandoffs,
    latestHandoff,
    previewCurrentRun,
    currentReport,
    threadActiveInbox,
    matchedInbox,
    diff,
    deliverables,
  } = resolveTaskCurrentRunFacts({
    threadId,
    thread,
    handoffs,
    inboxItems,
    index,
  });

  const currentTitle = thread.title?.trim() ?? "";
  let initialTitle: string | undefined;
  if (currentTitle) {
    for (const handoff of matchedHandoffs) {
      const candidate = handoff.initialTitle?.trim() || handoff.title.trim();
      if (candidate && candidate !== currentTitle) {
        initialTitle = candidate;
        break;
      }
    }
  }

  // The Task preview identifies the opening input. Its text can be the
  // Router's instructions, even when the conversation presents it as "user".
  const promptQuery = taskPromptQuery(threadId, thread, latestHandoff);
  const originalPrompt = cleanTaskPrompt(
    (promptQuery.resultRunId && latestHandoff?.lastRun?.runId === promptQuery.resultRunId
      ? latestHandoff.lastRun.userPromptExcerpt : undefined) ||
    (promptQuery.firstRunId && promptQuery.firstRunId === promptQuery.resultRunId &&
      (!latestHandoff?.lastRun || latestHandoff.lastRun.sourceRunId === latestHandoff.sourceRunId)
      ? latestHandoff?.firstRunPromptExcerpt : undefined) || "",
  );

  // 3. Keep the last result available while the next Run is running.
  const pendingQuestionPrompt =
    matchedHandoffs.find((h) => h.question?.pending && h.question.prompt.trim())?.question?.prompt.trim() ||
    "";
  const threadWaitingSummary =
    thread.progress?.state === "waiting" ? (thread.progress.waitingSummary?.trim() ?? "") : "";
  const effectiveWaitingSummary = pendingQuestionPrompt || threadWaitingSummary;
  const failure = status === "failed" ? previewCurrentRun?.failure : undefined;
  const currentTaskReply = previewCurrentRun?.reply?.excerpt?.trim() || "";
  const currentRouterReport = currentReport?.excerpt?.trim() || "";
  const inboxSummary = matchedInbox?.facts.agentPost?.summary?.trim() || "";

  let rawSummary = "";
  if (status === "waiting" && effectiveWaitingSummary) {
    rawSummary = effectiveWaitingSummary;
  } else if (status === "failed") {
    rawSummary = currentRouterReport || currentTaskReply;
  } else if (status !== "running" && status !== "stopping") {
    rawSummary = currentRouterReport || currentTaskReply || inboxSummary;
  }
  const summary = stripMarkdownForPeek(rawSummary);
  const lastResultSummary =
    (status === "done" ? summary : "") ||
    input.previousResultSummary ||
    stripMarkdownForPeek(
      matchedHandoffs.find((handoff) => handoff.lastRun?.report?.excerpt.trim())?.lastRun?.report?.excerpt ||
      (threadActiveInbox
        ? threadActiveInbox.find((item) => item.facts.agentPost?.summary?.trim())
        : (inboxItems ?? EMPTY_INBOX_ITEMS).find((item) =>
            item.originThreadId === threadId &&
            item.state !== "archived" &&
            item.facts.agentPost?.summary?.trim(),
          )
      )?.facts.agentPost?.summary ||
      "",
    );

  // 4. Todo steps progress
  const todo = thread.progress?.todoProgress;
  const stepsProgress =
    todo && todo.totalSteps > 0
      ? { completed: todo.completedSteps, total: todo.totalSteps }
      : undefined;

  // 5. Git diff & structured current-run deliverables (resolved in resolveTaskCurrentRunFacts)

  const pullRequests = thread.pullRequests ?? [];
  let primaryArtifact: HomeTaskPrimaryArtifact | null = null;
  if (deliverables.length === 0 && pullRequests.length === 0 && diff) {
    primaryArtifact = {
      kind: "git-diff",
      label: diff.branch || "",
      ...(diff.baseRef ? { baseRef: diff.baseRef } : {}),
      ...(diff.repoRoot ? { repoRoot: diff.repoRoot } : {}),
      additions: diff.additions,
      deletions: diff.deletions,
      files: diff.files,
    };
  }

  return {
    ...(initialTitle ? { initialTitle } : {}),
    ...(failure ? { failureClass: failure.errorClass ?? "FAILURE_CLASS_UNKNOWN" } : {}),
    summary,
    lastResultSummary: lastResultSummary || undefined,
    runningRunId: status === "running" ? thread.progress?.runId : undefined,
    originalPrompt: originalPrompt || undefined,
    promptQuery,
    stepsProgress,
    diff,
    deliverables,
    primaryArtifact,
    pullRequests,
  };
}
