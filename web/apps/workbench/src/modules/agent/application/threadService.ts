import { prependOlder } from "../../../shared/chat/prependOlder";
import { subscribeKey } from "valtio/vanilla/utils";
import { settingsFailureMessage } from "../../threads/contract";
import { nextThreadRequestSequence } from "../../../shared/threadRequestSequence";
import { INITIAL_OUTLINE_READ } from "../../../shared/initialConversationRead";
import { combineAbortSignals } from "../../../shared/combineAbortSignals";
import {
  compareConversationCursors,
  DokodRequestError,
  DokodServerError,
  type ConversationDeltaHint,
  type MessageQuote,
} from "@dokod/sdk";
import {
  conversationMessageText,
  isBlankAssistantText,
  resolveActiveRunRecoveryState,
} from "../../../shared/chat/conversation";
import { blockedInputFailureMessage } from "../../../shared/chat/failure";
import { planUpgradeRefusalOf } from "../../../shared/errors";
import { accountPlanStore, reportRefusedSend, type PlanRefusal } from "../../../shared/planUpgrade";
import {
  readLocalReadCache,
  writeLocalReadCache,
} from "../../../shared/localReadCache";
import { t } from "../../../i18n";
import {
  findMessageForJumpTarget,
  matchesMessageContextTarget,
  parseMessageContextTarget,
} from "../../../shared/chat/messageContextTarget";
import {
  SETTLED_REPLY_RUN_STATES,
  canCanonicalReplyTo,
  canReplyTo,
  draftReply,
  mergeQuickReplyDraft,
} from "../domain/replies";
import {
  MESSAGE_QUOTE_MAX_COUNT,
  MESSAGE_QUOTE_MAX_TEXT,
  countMessageQuoteMentions,
  createMessageQuoteMention,
  createMessageQuotePlaceholder,
  messageQuoteLabel,
  parseQuoteOrigin,
  type ConversationQuotePayload,
  type MessageQuotePayload,
} from "../domain/messageQuoteMentions";
import { extractDurableChoiceAnswerEntries } from "../domain/durableChoiceAnswers";
import { ThreadComposerService } from "./threadComposerService";
import { ComposerPrewarm, isComposerSlashMenuPrefix } from "./composerPrewarm";
import { proxy, ref, snapshot, subscribe } from "valtio/vanilla";
import {
  canonicalInputFor,
  projectThreadInputView,
  reconcileProjectedMessages,
  resolveStreamProjectionMode,
  type StreamProjectionMode,
  isBlockedInput as isBlocked,
  planRefusalOfFailure,
} from "../domain/conversationInputs";
import { advanceMaxCanonicalOrdinal } from "../domain/canonicalOrdinal";
import type { AttachmentDeliveries } from "./attachmentDeliveries";
import { LocalRunFilesService } from "./localRunFilesService";
import { RunOutputsService, type SharedDeliveredRunOutputs } from "./runOutputsService";
import type { ConversationFindService } from "./conversationFindService";
import { HistoricalAttachmentService, type SharedAttachmentCache } from "./historicalAttachmentService";
import { PageResourcePreloader, type ResourcePrefetchHooks } from "./pageResourcePreloader";
import type { AgentWorkbenchService, ConversationFindLiveContext, DraftAttachmentBatch, ThreadService as ThreadContract, ComposerSettingsPreparation, DraftSubmission, ThreadSendMode, ThreadSendOptions, TrimGuard, WebsiteCommentPreparation } from "../contract";
import { MAX_WEBSITE_COMMENTS, websiteCommentTextError, type WebsiteCommentDraft } from "../../web-preview/contract";
import { createPendingFileDraft, isRunImageMime } from "../../../shared/chat/attachmentLimits";
import {
  createBoundedFileUploader,
  isBoundedFileUploader,
  type AccountFileUploader,
} from "../../../shared/chat/draftUploadQueue";
import {
  ComposerDraftRegistry,
  type ComposerDraftSlotConfig,
  type ComposerDraftStore,
  type DraftKey,
  createDraftUploadTask,
  filterDraftQuotesForText,
  matterDraftKey,
  releaseDraftAttachmentBatch,
  threadDraftKey,
  uploadRecovery,
  type DraftUploadTask,
} from "../../../shared/chat/composerDraftStore";
import { workbenchDraftSlotConfig } from "../../../shared/chat/workbenchDraftSlotConfig";
import { isImageDecoded } from "../../../shared/chat/imagePreloadCache";
import {
  clearRecentUserSends,
  markRecentUserSend,
} from "../../../shared/chat/sendMotion";
import { INPUT_IMAGE_BYTES, inputBudgetError, websiteInputText } from "../domain/websiteComments";
import { composedText, mentionPayloads, submittedInput } from "../domain/inputMentions";
import {
  extractWebsiteCommentIds,
  replaceWebsiteCommentMention,
  websiteCommentContextError,
  websiteCommentMention,
} from "../domain/websiteCommentMentions";
import { type ConversationReadPort, type DokodPort } from "../ports/dokodPort";
import {
  errorMessage,
  isRunning,
  type ThreadState,
  type ConversationChange,
  type ConversationSnapshot,
  type PushedChangesPage,
  type InputBlock,
  type DraftAttachmentReference,
  type QueuedInput,
  type PendingInput,
  type QuickReplySendOptions,
  type QueuedInputView,
  type ConversationMessage,
  type Interaction,
  type InteractionAnswer,
  type Receipt,
  type ReplyQuote,
  type Thread,
  type Run,
  type RunResult,
  threadAcceptsInput,
} from "../domain/models";
import { withLatestRunModel } from "../domain/latestRunModel";
import { preserveMergedPullRequests, withPullRequests } from "../domain/threadPullRequests";
import {
  compareThreadVersion,
  mergeThreadPreview,
  mergeThreadProgress,
  newestThreadVersion,
  normalizeThreadVersion,
  preferNewerGitSummary,
  withMergedThreadFields,
} from "../domain/threadVersion";
import { STOP_SETTLE_MS, stopOutcome } from "../domain/stop";
import { threadReadHighWaterStore } from "../../../shared/chat/threadReadPosition";
import { SyncConvergence, type ConvergenceEvidence } from "./syncConvergence";

/**
 * A stalled acceptance or steer becomes `unconfirmed` and is recovered by
 * retrying the same input ID. Must exceed a cold Cloud Computer wake (sandbox
 * resume + 60 s readiness poll) so dokod can return a concrete result instead
 * of having the browser abort a live wake midway.
 */
export const INPUT_DELIVERY_TIMEOUT_MS = 90_000;
/** Caps automatic delivery reconciliation so a hung sync never traps manual recovery. */
export const INPUT_RECONCILE_WAIT_MS = 10_000;
/** Caps one cursor-changes HTTP page so a hung catch-up read releases syncing and lets recovery proceed. */
export const SYNC_CHANGES_TIMEOUT_MS = 15_000;
/** Caps a full GetConversation snapshot read (heavier than a single /changes page). */
export const SYNC_SNAPSHOT_TIMEOUT_MS = 45_000;
const INPUT_RECONCILE_MAX_SYNCS = 3;
const MESSAGE_CONTEXT_TIMEOUT_MS = 20_000;

function withTimeoutAbort<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  parentSignal: AbortSignal,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<T> {
  if (parentSignal.aborted) {
    return Promise.reject(parentSignal.reason ?? new DOMException("Aborted", "AbortError"));
  }
  const deadline = new AbortController();
  const { signal, dispose } = combineAbortSignals([parentSignal, deadline.signal]);
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      dispose();
    };
    const onAbort = () => {
      cleanup();
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => deadline.abort(new Error(timeoutMessage)), timeoutMs);
    signal.addEventListener("abort", onAbort, { once: true });
    let promise: Promise<T>;
    try {
      promise = fn(signal);
    } catch (error) {
      cleanup();
      reject(error);
      return;
    }
    promise.then(
      (value) => {
        if (settled) return;
        cleanup();
        resolve(value);
      },
      (error) => {
        if (settled) return;
        cleanup();
        reject(error);
      },
    );
  });
}
/** Deltas held per item while its message or an earlier byte range is still on the way. */
const PREVIEW_WAIT_LIMIT = 64;
const PREVIEW_WAIT_ITEMS = 16;
const PREVIEW_UTF8 = new TextEncoder();
const PREVIEW_UTF8_STRICT = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const PREVIEW_KINDS: readonly ConversationDeltaHint["kind"][] = ["KIND_ASSISTANT_TEXT", "KIND_REASONING", "KIND_TOOL_OUTPUT"];

function previewTextOf(message: ConversationMessage, kind: ConversationDeltaHint["kind"]): string | null {
  const agent = message.agentItem;
  const item = agent?.item;
  if (kind === "KIND_TOOL_OUTPUT") {
    if (message.kind !== "tool_call" || !agent || !item) return null;
    if (item.commandExecution) return item.commandExecution.output ?? "";
    if (item.mcpToolCall) return item.mcpToolCall.text ?? "";
    if (item.otherTool) return item.otherTool.text ?? "";
    return null;
  }
  if (message.role !== "assistant" || message.kind !== (kind === "KIND_REASONING" ? "reasoning" : "text")) return null;
  return message.textBody?.text ?? agent?.text ?? item?.assistantText?.text ?? item?.reasoning?.text ?? "";
}

function previewChangesVisibility(row: ConversationMessage, next: ConversationMessage): boolean {
  if (row.role !== "assistant" || row.kind !== "text") return false;
  if (isBlankAssistantText(row) !== isBlankAssistantText(next)) return true;
  // The transcript retains truncated or body-less placeholders. First text
  // still changes whether the Run shows a processing indicator.
  if (row.bodyTruncated || (!row.textBody && !row.agentItem)) {
    return Boolean(conversationMessageText(row)?.trim()) !== Boolean(conversationMessageText(next)?.trim());
  }
  return false;
}

function appendPreview(message: ConversationMessage, kind: ConversationDeltaHint["kind"], suffix: string): { before: string; updated: ConversationMessage } | null {
  const before = previewTextOf(message, kind);
  if (before === null) return null;
  const agent = message.agentItem;
  const item = agent?.item;
  if (kind === "KIND_TOOL_OUTPUT") {
    if (!agent || !item) return null;
    if (item.commandExecution) {
      return { before, updated: { ...message, agentItem: { ...agent, item: { ...item, commandExecution: { ...item.commandExecution, output: before + suffix } } } } };
    }
    if (item.mcpToolCall) {
      return { before, updated: { ...message, agentItem: { ...agent, item: { ...item, mcpToolCall: { ...item.mcpToolCall, text: before + suffix } } } } };
    }
    if (item.otherTool) {
      return { before, updated: { ...message, agentItem: { ...agent, item: { ...item, otherTool: { ...item.otherTool, text: before + suffix } } } } };
    }
    return null;
  }
  const text = before + suffix;
  if (!agent) return { before, updated: { ...message, textBody: { text } } };
  const nextItem = item?.assistantText ? { ...item, assistantText: { ...item.assistantText, text } }
    : item?.reasoning ? { ...item, reasoning: { ...item.reasoning, text } } : item;
  const updated = { ...message, agentItem: { ...agent, text, item: nextItem } };
  if (message.textBody) updated.textBody = { ...message.textBody, text };
  return { before, updated };
}

/**
 * A durable message read while its item still runs may trail the preview this page
 * already shows (checkpoints lag the stream). Keep the longer text when the durable
 * text is its prefix; any other durable text wins.
 */
function keepLongerPreview(incoming: ConversationMessage, shown: ConversationMessage | undefined): ConversationMessage {
  if (!shown || shown.runId !== incoming.runId || incoming.status !== "running") return incoming;
  for (const kind of PREVIEW_KINDS) {
    const durable = previewTextOf(incoming, kind);
    if (durable === null) continue;
    const local = previewTextOf(shown, kind);
    if (local === null || local.length <= durable.length || !local.startsWith(durable)) return incoming;
    return appendPreview(incoming, kind, local.slice(durable.length))?.updated ?? incoming;
  }
  return incoming;
}
interface AsideThreadMeta {
  readonly replyTo?: ReplyQuote;
  readonly websiteComments?: readonly WebsiteCommentDraft[];
}

const FRESH_BASELINE_REPLY_WINDOW_MS = 10 * 60_000;

function isCompletedAssistantReply(message: ConversationMessage): boolean {
  return (
    message.role === "assistant" &&
    !message.notice &&
    message.kind === "text" &&
    message.status !== "running"
  );
}

function messageTimestampMs(message: ConversationMessage): number | null {
  const raw = message.updatedAtUnixMs || message.occurredAtUnixMs || message.createdAtUnixMs;
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** A saved queued input that could not start; the user starts it again. */
/** No dokod reply decided the request: it may or may not have taken effect. */
const isActiveRunState = (state?: string) =>
  state === "pending" || state === "running" || state === "cancel_requested";
const unconfirmed = (error: unknown) => !(error instanceof ReadOnlyThreadError) && !(error instanceof DokodRequestError && !error.uncertain);

function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

function observeRun(result: RunResult, now: number): RunResult {
  return {
    ...result,
    run: { ...result.run, elapsedObservedAtMonotonicMs: now },
  };
}

function observeChanges(changes: ConversationChange[]): ConversationChange[] {
  const now = performance.now();
  return changes.map((change) =>
    change.run ? { ...change, run: observeRun(change.run, now) } : change,
  );
}

function recordAppliedChange(
  change: ConversationChange,
  freshReplies: ConversationMessage[],
  completedRunIds: Set<string>,
): void {
  if (change.message && isCompletedAssistantReply(change.message)) {
    freshReplies.push(change.message);
  }
  if (change.run && !isRunning(change.run.run) && change.run.run.id) {
    completedRunIds.add(change.run.run.id);
  }
}

function observePages(pages: PushedChangesPage[]): PushedChangesPage[] {
  return pages.map((page) => ({
    ...page,
    changes: observeChanges(page.changes),
  }));
}

function upsert<T>(rows: T[], item: T, key: (value: T) => string): T[] {
  const id = key(item),
    index = rows.findIndex((row) => key(row) === id);
  if (index < 0) return [...rows, item];
  const result = [...rows];
  result[index] = item;
  return result;
}

/** A change blocked by the read-only state already visible on the page. */
class ReadOnlyThreadError extends Error {
  constructor(readonly readOnlyReason: NonNullable<Thread["readOnlyReason"]>) {
    super(
      t(
        readOnlyReason === "guest_conversation"
          ? "agent.errors.threadGuestConversation"
          : readOnlyReason === "computer_deleted"
            ? "common.requestErrors.computerDeleted"
            : "agent.errors.threadArchived",
      ),
    );
  }
}

class ConversationCursorDiscontinuityError extends Error {}

/** The server no longer accepts this page's sign-in. An unreachable account service is a different error. */
export function isSignInRefusal(error: unknown): boolean {
  return error instanceof DokodServerError && error.reason === "UNAUTHENTICATED";
}

function isArchivedRefusal(error: unknown): boolean {
  return (error instanceof ReadOnlyThreadError && error.readOnlyReason === "archived_router") ||
    (error instanceof DokodServerError && error.reason === "ROUTER_ARCHIVED");
}

interface FrozenWireInput {
  readonly wireText: string;
  readonly replyTo: ReplyQuote["target"] | undefined;
}

interface InputReceipt {
  files: Map<string, File>;
  prepared: boolean;
  submitted: boolean;
  confirmed: boolean;
  attempt?: number;
  frozenWire?: FrozenWireInput;
  beforeSubmit?: () => Promise<void>;
  onArchived?: () => Promise<void>;
  onRejected?: () => void;
  onSendRejected?: ThreadSendOptions["onRejected"];
  onConfirmed?: ThreadSendOptions["onConfirmed"];
  onQueueInvalidated?: ThreadSendOptions["onQueueInvalidated"];
  /** The send may have been accepted, and checking did not tell. */
  onUnconfirmed?: (message: string) => void;
  questionAnswer?: { readonly replyId: string; readonly optionId?: string };
  matterId?: string;
  /** The Matter whose draft was sent, "" for the whole conversation's. */
  draftMatterId?: string;
  capturedDraft?: boolean;
  reclaimCapturedOnArchived?: boolean;
  /** The composer goes on being written after this send: a rejected input returns in front of it. */
  draftContinues?: boolean;
  websiteRendered?: boolean;
  websiteAttachmentIds?: Set<string>;
  baseText?: string;
  abort: AbortController;
  sizes?: Map<string, number>;
  websitePreparation?: WebsiteCommentPreparation;
  clearedDraftRevision?: number;
  uploads?: Map<string, DraftUploadTask>;
}

const GUIDANCE_QUOTES_STORAGE_PREFIX = "dokod:guidance-quotes:v1:";
const MAX_STORED_GUIDANCE_QUOTES = 32;

function readStoredGuidanceQuotes(threadId: string): Map<string, readonly MessageQuote[]> {
  const result = new Map<string, readonly MessageQuote[]>();
  if (!threadId || typeof sessionStorage === "undefined") return result;
  try {
    const raw = sessionStorage.getItem(`${GUIDANCE_QUOTES_STORAGE_PREFIX}${threadId}`);
    if (!raw) return result;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return result;
    for (const [inputId, quotes] of Object.entries(parsed as Record<string, unknown>)) {
      if (!inputId || !Array.isArray(quotes)) continue;
      const valid = quotes.filter(
        (quote): quote is MessageQuote =>
          Boolean(
            quote &&
              typeof quote === "object" &&
              typeof (quote as MessageQuote).id === "string" &&
              typeof (quote as MessageQuote).text === "string" &&
              (parseQuoteOrigin((quote as MessageQuote).origin) ||
                (typeof (quote as MessageQuote).messageId === "string" &&
                  ((quote as MessageQuote).role === "user" || (quote as MessageQuote).role === "assistant"))),
          ),
      );
      if (valid.length > 0) result.set(inputId, valid);
    }
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
  return result;
}

function writeStoredGuidanceQuotes(
  threadId: string,
  entries: ReadonlyMap<string, readonly MessageQuote[]>,
): void {
  if (!threadId || typeof sessionStorage === "undefined") return;
  const key = `${GUIDANCE_QUOTES_STORAGE_PREFIX}${threadId}`;
  try {
    if (entries.size === 0) {
      sessionStorage.removeItem(key);
      return;
    }
    const payload: Record<string, readonly MessageQuote[]> = {};
    for (const [inputId, quotes] of entries) {
      if (quotes.length > 0) payload[inputId] = quotes;
    }
    sessionStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

/**
 * When leaving a preserved Thread view after paginating deep into history,
 * trim held canonical messages back to a recent page boundary once above this
 * threshold, recycling trimmed pages into the non-reactive cold buffer so
 * returning and scrolling back up is still instant while memory stays bounded.
 */
const HELD_MESSAGES_TRIM_THRESHOLD = 200;
const HELD_MESSAGES_KEEP_WINDOW = 120;
/** A conversation left open is trimmed once per this many messages that arrived live. */
const LIVE_MESSAGES_PER_TRIM = 150;
export const INITIAL_DIALOGUE_PAGE_SIZE = 96;
export const INITIAL_OUTLINE_PAGE_SIZE = INITIAL_OUTLINE_READ.pageSize;
export const DEFAULT_DIALOGUE_OLDER_PAGE_SIZE = 20;
export const DEFAULT_OUTLINE_OLDER_PAGE_SIZE = 40;
const MAX_CACHED_SNAPSHOT_MESSAGES = 20;
const MAX_PREFETCHED_DIALOGUE_OLDER_PAGES = 3;
const MAX_PREFETCHED_DIALOGUE_OLDER_MESSAGES = 50;
const MAX_PREFETCHED_OUTLINE_OLDER_PAGES = 3;
const MAX_PREFETCHED_OUTLINE_OLDER_MESSAGES = 200;
const RUN_STEPS_TIMEOUT_MS = 15_000;
export type ConversationViewMode = "outline" | "dialogue";

function defaultOlderPageSize(viewMode: ConversationViewMode): number {
  return viewMode === "outline" ? DEFAULT_OUTLINE_OLDER_PAGE_SIZE : DEFAULT_DIALOGUE_OLDER_PAGE_SIZE;
}

function prefetchBudgetFor(viewMode: ConversationViewMode): {
  readonly maxPages: number;
  readonly maxMessages: number;
} {
  return viewMode === "outline"
    ? {
        maxPages: MAX_PREFETCHED_OUTLINE_OLDER_PAGES,
        maxMessages: MAX_PREFETCHED_OUTLINE_OLDER_MESSAGES,
      }
    : {
        maxPages: MAX_PREFETCHED_DIALOGUE_OLDER_PAGES,
        maxMessages: MAX_PREFETCHED_DIALOGUE_OLDER_MESSAGES,
      };
}

const DECIMAL_UINT64_ORDINAL = /^(0|[1-9]\d*)$/;
const MAX_EMPTY_NEWER_PAGES = 5;

function parsePositiveOrdinal(value: string | undefined): string | null {
  if (!value || value === "0" || !DECIMAL_UINT64_ORDINAL.test(value)) return null;
  return value;
}

function compareOrdinals(left: string, right: string): number {
  if (left === right) return 0;
  if (DECIMAL_UINT64_ORDINAL.test(left) && DECIMAL_UINT64_ORDINAL.test(right)) {
    return compareConversationCursors(left, right);
  }
  return left < right ? -1 : 1;
}

function minOrdinal(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return compareOrdinals(a, b) <= 0 ? a : b;
}

function maxOrdinal(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return compareOrdinals(a, b) >= 0 ? a : b;
}

function mergeByOrdinal(
  primary: readonly ConversationMessage[],
  additions: readonly ConversationMessage[],
): ConversationMessage[] {
  const held = new Set(primary.map((item) => item.id));
  const extra = additions.filter((item) => !held.has(item.id));
  if (extra.length === 0) return [...primary];
  return [...extra, ...primary].sort((a, b) => compareOrdinals(a.ordinal, b.ordinal));
}

function mergeRunsByOrder(
  primary: readonly RunResult[],
  additions: readonly RunResult[],
): RunResult[] {
  const held = new Set(primary.map((item) => item.run.id));
  const extra = additions.filter((item) => !held.has(item.run.id));
  if (extra.length === 0) return [...primary];
  return [...extra, ...primary].sort((a, b) => {
    const ao = runOrderOf(a.run);
    const bo = runOrderOf(b.run);
    if (ao !== null && bo !== null && ao !== bo) return ao < bo ? -1 : 1;
    return 0;
  });
}

interface BufferedOlderPage {
  readonly cursor: string;
  readonly viewMode: ConversationViewMode;
  readonly headGeneration: number;
  readonly messages: ConversationMessage[];
  readonly runs: RunResult[];
  readonly interactions: Interaction[];
  readonly nextHistoryCursor: string;
  readonly hasMore: boolean;
  readonly windowStartOrdinal?: string;
  readonly windowEndOrdinal?: string;
  readonly omittedStepRunIds: readonly string[];
}

function mergeOlderPages(newer: BufferedOlderPage, older: BufferedOlderPage): BufferedOlderPage {
  const windowStartOrdinal = minOrdinal(
    parsePositiveOrdinal(newer.windowStartOrdinal),
    parsePositiveOrdinal(older.windowStartOrdinal),
  );
  const windowEndOrdinal = maxOrdinal(
    parsePositiveOrdinal(newer.windowEndOrdinal),
    parsePositiveOrdinal(older.windowEndOrdinal),
  );
  return {
    cursor: newer.cursor,
    viewMode: newer.viewMode,
    headGeneration: newer.headGeneration,
    messages: prependOlder(newer.messages, older.messages, (item) => item.id),
    runs: mergeRunsByOrder(newer.runs, older.runs),
    interactions: prependOlder(newer.interactions, older.interactions, (item) => item.id),
    nextHistoryCursor: older.nextHistoryCursor,
    hasMore: older.hasMore,
    ...(windowStartOrdinal !== null ? { windowStartOrdinal } : {}),
    ...(windowEndOrdinal !== null ? { windowEndOrdinal } : {}),
    omittedStepRunIds: [...newer.omittedStepRunIds, ...older.omittedStepRunIds],
  };
}

type OlderPrefetchResult =
  | { readonly ok: true; readonly page: BufferedOlderPage }
  | { readonly ok: false; readonly error: unknown };

let nextScrollTargetRevision = 0;

function runOrderOf(run: Run | undefined): bigint | null {
  return run && /^\d+$/.test(run.order ?? "") ? BigInt(run.order) : null;
}

/**
 * Indices where a whole Run starts and no Run has messages on both sides, newest first, each leaving at least
 * `keep` messages. Cutting there never splits a round. Messages caught up after a disconnect may be held out of
 * order; what goes is read back by ordinal, so everything before an index must also be older than all that stays.
 */
function wholeRunStarts(messages: readonly ConversationMessage[], keep: number): number[] {
  const lastIndexByRun = new Map<string, number>();
  messages.forEach((message, index) => {
    if (message.runId) lastIndexByRun.set(message.runId, index);
  });
  const earliestFrom = messages.map((message) => Number(message.ordinal));
  for (let index = earliestFrom.length - 2; index >= 0; index -= 1) {
    earliestFrom[index] = Math.min(earliestFrom[index]!, earliestFrom[index + 1]!);
  }
  const starts: number[] = [];
  const seen = new Set<string>();
  let openThrough = -1;
  let latestBefore = -Infinity;
  for (let index = 0; index <= messages.length - keep; index += 1) {
    const { runId, kind, optimisticPrompt } = messages[index]!;
    const ordinal = Number(messages[index]!.ordinal);
    const splitsByOrdinal = latestBefore < ordinal && earliestFrom[index] === ordinal;
    latestBefore = Math.max(latestBefore, ordinal);
    if (!runId) continue;
    if (
      index > openThrough && index > 0 && splitsByOrdinal && !seen.has(runId) &&
      kind !== "tool_call" && kind !== "reasoning" && !optimisticPrompt
    ) {
      starts.push(index);
    }
    seen.add(runId);
    openThrough = Math.max(openThrough, lastIndexByRun.get(runId)!);
  }
  return starts.reverse();
}

function filterRunsForMessages(
  runs: readonly RunResult[],
  messages: readonly ConversationMessage[],
): RunResult[] {
  if (runs.length === 0 || messages.length === 0) return [];
  const runIds = new Set<string>();
  for (const message of messages) {
    if (message.runId) runIds.add(message.runId);
  }
  return runs.filter((item) => runIds.has(item.run.id));
}

/** One Thread owns its cursor, history, draft, uploads and accepted input identities. */
export class ThreadService implements ThreadContract {
  readonly _serviceBrand = undefined;
  readonly store: ThreadState;
  readonly composer: ThreadComposerService;
  readonly historicalAttachments: HistoricalAttachmentService;
  readonly runOutputs: RunOutputsService;
  private readonly pageResourcePreloader: PageResourcePreloader;
  private readonly lifetime = new AbortController();
  private readonly prewarm: ComposerPrewarm;
  private stopExecutionWatch?: () => void;
  private composerSettings: ComposerSettingsPreparation | null = null;
  private onComposerSettingsDisposed: (() => void) | null = null;
  private websitePreparation: WebsiteCommentPreparation | null = null;
  private readonly websiteCaptures = new Map<string, { blob: Blob; previewUrl: string }>();
  private readonly pendingWebsiteCommentInserts = new Set<string>();
  configureWebsiteComments(preparation: WebsiteCommentPreparation): () => void {
    this.websitePreparation = preparation;
    return () => { if (this.websitePreparation === preparation) this.websitePreparation = null; };
  }
  configureResourcePrefetch(hooks: ResourcePrefetchHooks): () => void {
    return this.pageResourcePreloader.configure(hooks);
  }
  configureComposerSettings(settings: ComposerSettingsPreparation, onDispose?: () => void): () => void {
    this.stopExecutionWatch?.();
    this.composerSettings = settings;
    this.onComposerSettingsDisposed = onDispose ?? null;
    let signal = settings.executionSignal;
    const failWaitingInputs = () => {
      // A Thread outlives its drawer. Include inputs queued before this
      // binding, but leave any admission already in flight untouched.
      for (const input of [...this.store.pendingInputs]) {
        const receipt = this.inputs.get(input.id);
        if (!receipt || receipt.submitted || input.status === "failed") continue;
        receipt.abort.abort(signal.reason);
        this.cancelInputUploads(receipt);
        if (input.status === "queued") {
          this.store.commandError = errorMessage(signal.reason);
          this.rejectPendingInput(input, receipt);
        }
      }
      this.projectInputs();
    };
    signal.addEventListener("abort", failWaitingInputs, { once: true });
    if (signal.aborted) failWaitingInputs();
    this.store.switchingExecution = settings.store.switchingExecution;
    const unsubscribe = subscribeKey(settings.store, "switchingExecution", switching => {
      if (signal !== settings.executionSignal) {
        signal.removeEventListener("abort", failWaitingInputs);
        signal = settings.executionSignal;
        signal.addEventListener("abort", failWaitingInputs, { once: true });
      }
      this.store.switchingExecution = switching;
    }, true);
    const stop = () => {
      unsubscribe();
      signal.removeEventListener("abort", failWaitingInputs);
    };
    this.stopExecutionWatch = stop;
    return () => {
      stop();
      if (this.stopExecutionWatch !== stop) return;
      this.composerSettings = null;
      this.onComposerSettingsDisposed = null;
      this.stopExecutionWatch = undefined;
      this.store.switchingExecution = false;
    };
  }
  /** The personal assistant names the Router conversation this Router Thread continues; its input is addressed there. */
  configureRouterConversation(routerConversationId: string): void {
    this.routerConversationId = routerConversationId;
  }
  /** The Matter the main conversation is open on, "" for the whole conversation. */
  private focusedMatterId = "";
  /** Thread-local reply target and website comments for non-active Matter slices. */
  private readonly asideThreadMeta = new Map<string, AsideThreadMeta>();
  /** Sends go to this Matter, and the composer shows its draft. */
  focusMatter(matterId: string): void {
    const next = matterId.trim();
    if (next === this.focusedMatterId || this.disposed) return;
    this.setDraftAside();
    this.focusedMatterId = next;
    this.store.draftMatterId = next;
    this.bindDraftSlot(this.draftKey());
    this.showThreadMeta(this.takeAsideThreadMeta(next));
    this.prewarm.cancel();
    this.activeDraft.startPendingUploads();
  }
  hasMatterDraft(matterId: string): boolean {
    return this.draftRegistry.get(this.draftKey(matterId), this.draftSlotConfig()).hasContent();
  }
  /** Adds the draft of one Matter to another's, or to the whole conversation's. */
  moveMatterDraft(from: string, to: string): void {
    if (!from || from === to || this.disposed) return;
    const open = this.focusedMatterId === from ? to : this.focusedMatterId;
    this.focusMatter(to);
    this.draftRegistry.promote(this.draftKey(from), this.draftKey(to), {
      mergeMode: "append",
      separator: "\n",
      persist: true,
      disposeSource: true,
    });
    const movedMeta = this.takeAsideThreadMeta(from);
    if (movedMeta.replyTo || movedMeta.websiteComments?.length) {
      this.showThreadMeta({
        replyTo: this.store.replyTo ?? movedMeta.replyTo,
        websiteComments: [
          ...this.store.websiteComments,
          ...(movedMeta.websiteComments ?? []),
        ],
      });
    }
    this.activeDraft.startPendingUploads();
    for (const receipt of this.inputs.values()) if (receipt.draftMatterId === from) receipt.draftMatterId = to;
    this.focusMatter(open);
  }
  /** A Matter outlives the Thread the main conversation continues in, and so does its draft. */
  private draftKey(matterId = this.focusedMatterId): DraftKey {
    return matterId ? matterDraftKey(matterId) : threadDraftKey(this.store.thread.id);
  }
  private draftSlotConfig(): ComposerDraftSlotConfig {
    return {
      reserveRouterEnvelope: this.store.thread.origin === "router",
      enforceBudgetOnAdd: false,
      preuploadEnabled: true,
      persist: true,
      canPreupload: () =>
        !this.disposed &&
        this.store.phase === "ready" &&
        this.takesInput(),
      extraBudgetEntries: () =>
        this.store.websiteComments.flatMap((item) =>
          item.content.type === "image"
            ? [{ type: "image", size: this.websiteCaptures.get(item.content.assetId)?.blob.size ?? 0 }]
            : [],
        ),
      resolveAttachmentPreview: (type, attachmentId) =>
        this.draftImagePreviewFields(type, attachmentId),
    };
  }
  private takesInput(): boolean {
    return !this.store.thread.readOnlyReason && threadAcceptsInput(this.store.thread.status);
  }
  private bindDraftSlot(key: DraftKey): void {
    this.stopDraftSubscription?.();
    const slot = this.draftRegistry.get(key, this.draftSlotConfig());
    this.activeDraft = slot;
    this.lastSyncedDraftRevision = slot.revision;
    this.lastSyncedAttachmentsSnap = undefined;
    this.lastSyncedQuotesSnap = undefined;
    this.lastSyncedEditable = undefined;
    this.syncActiveDraftToStore();
    this.stopDraftSubscription = subscribe(slot.store, () => this.syncActiveDraftToStore(), true);
  }
  /** Shows the open draft, or nothing while the Thread takes no input. The slot keeps the draft either way. */
  private syncActiveDraftToStore(): void {
    if (this.disposed) return;
    const slot = this.activeDraft;
    const editable = this.takesInput();
    const editableChanged = editable !== this.lastSyncedEditable;
    this.lastSyncedEditable = editable;
    const nextText = editable ? slot.store.text : "";
    if (this.store.text !== nextText) {
      this.store.text = nextText;
    }
    const snap = snapshot(slot.store);
    if (editableChanged || snap.attachments !== this.lastSyncedAttachmentsSnap) {
      this.lastSyncedAttachmentsSnap = snap.attachments;
      this.store.attachments = editable ? slot.store.attachments.map((item) => ({ ...item })) : [];
    }
    if (editableChanged || snap.draftMessageQuotes !== this.lastSyncedQuotesSnap) {
      this.lastSyncedQuotesSnap = snap.draftMessageQuotes;
      this.store.draftMessageQuotes = editable ? { ...slot.store.draftMessageQuotes } : {};
    }
    if (slot.revision !== this.lastSyncedDraftRevision) {
      this.lastSyncedDraftRevision = slot.revision;
      ++this.draftRevision;
    }
  }
  private setDraftAside(): void {
    const { replyTo, websiteComments } = this.store;
    this.activeDraft.persistCurrent();
    if (replyTo || websiteComments.length > 0) {
      this.asideThreadMeta.set(this.focusedMatterId, {
        replyTo: replyTo && { ...replyTo, target: { ...replyTo.target } },
        websiteComments: websiteComments.map(({ previewUrl: _preview, anchor: _anchor, ...item }) =>
          JSON.parse(JSON.stringify(item)) as WebsiteCommentDraft,
        ),
      });
    } else {
      this.asideThreadMeta.delete(this.focusedMatterId);
    }
    // A refused send returns to the draft it left, whichever is open by then.
    for (const receipt of this.inputs.values()) {
      if (receipt.clearedDraftRevision !== undefined && !receipt.capturedDraft && receipt.draftMatterId === this.focusedMatterId) {
        receipt.draftContinues = true;
      }
    }
  }
  private takeAsideThreadMeta(matterId: string): AsideThreadMeta {
    const meta = this.asideThreadMeta.get(matterId);
    this.asideThreadMeta.delete(matterId);
    return meta ?? {};
  }
  private showThreadMeta(meta: AsideThreadMeta): void {
    this.pendingWebsiteCommentInserts.clear();
    this.store.replyTo = meta.replyTo;
    this.store.websiteComments = this.projectWebsiteComments(meta.websiteComments ?? []);
    ++this.draftRevision;
  }
  /** Optional override for conversation page reads (e.g. Router hydrated timeline endpoints). */
  configureConversationReader(reader: ConversationReadPort | null): void {
    this.conversationReader = reader;
  }
  /** Returns all loaded `kind === "reference"` messages across both the live tail and any active history focus slice. */
  loadedReferenceMessages(): readonly ConversationMessage[] {
    const out: ConversationMessage[] = [];
    const seen = new Set<string>();
    const collect = (list: readonly ConversationMessage[] | undefined) => {
      if (!list) return;
      for (const message of list) {
        if (message.kind !== "reference" || !message.reference?.refKind || !message.reference.refId) continue;
        if (seen.has(message.id)) continue;
        seen.add(message.id);
        out.push(message);
      }
    };
    collect(this.focusedSlice?.messages);
    collect(this.canonicalMessages);
    return out;
  }
  private get reader(): ConversationReadPort {
    return this.conversationReader ?? this.port;
  }
  private routerConversationId = "";
  private conversationReader: ConversationReadPort | null = null;
  private cursor: string | null = null;
  private viewMode: ConversationViewMode;
  private loadedViewMode: ConversationViewMode | null = null;
  /** ViewMode of currently held `canonicalMessages`; retained across cursor-discontinuity recovery so resync preserves earlier loaded pages. */
  private canonicalViewMode: ConversationViewMode | null = null;
  private observing = true;
  private observation = new AbortController();
  private readSignal = combineAbortSignals([this.lifetime.signal, this.observation.signal]).signal;
  private historyCursor = "";
  private historyHeadGeneration = 0;
  /** Continuous lower ordinal bound of the live window (excludes out-of-window open-Run overlays). */
  private liveWindowStartOrdinal: string | null = null;
  private historyPageBoundaries: Array<{ firstMessageId: string; historyCursor: string; windowStartOrdinal?: string }> = [];
  /** Early rounds were let go while open: what is older than the messages held is read from the server again. */
  private earlyRoundsDropped = false;
  private liveMessagesSinceTrim = 0;
  private trimRequest: Promise<void> | null = null;
  private readonly trimGuards = new Set<TrimGuard>();
  /** Changes to history let go, received while pages of it are buffered or being read: those pages may predate them. */
  private readonly changedHistory = { messages: new Map<string, ConversationMessage>(), runs: new Map<string, RunResult>() };
  private prefetchedPages: BufferedOlderPage[] = [];
  private olderPrefetchAbort: AbortController | null = null;
  private olderPrefetchBudgetExhausted: {
    readonly cursor: string;
    readonly viewMode: ConversationViewMode;
    readonly headGeneration: number;
  } | null = null;
  private olderPrefetchRequest: {
    readonly cursor: string;
    readonly viewMode: ConversationViewMode;
    readonly headGeneration: number;
    readonly promise: Promise<OlderPrefetchResult>;
  } | null = null;
  private buffered: PushedChangesPage[] = [];
  private syncing: Promise<{ readonly generation: number; readonly ok: boolean }> | null = null;
  private syncGeneration = 0;
  private syncingGeneration = 0;
  /**
   * The next sync reads the whole conversation again: "preserve" keeps earlier
   * pages the reader already loaded, "replace" starts over from the latest page.
   */
  private snapshotRequest: "preserve" | "replace" | null = null;
  private threadCurrent = false;
  private readChangesBeforeRealtime = false;
  private syncAgain = false;
  private readonly uploadDraftFile: AccountFileUploader;
  private readonly draftRegistry: ComposerDraftRegistry;
  private readonly ownsDraftRegistry: boolean;
  private activeDraft!: ComposerDraftStore<DraftKey>;
  private stopDraftSubscription: (() => void) | null = null;
  private lastSyncedDraftRevision = 0;
  private lastSyncedAttachmentsSnap: unknown = undefined;
  private lastSyncedQuotesSnap: unknown = undefined;
  private lastSyncedEditable: boolean | undefined = undefined;
  private readonly withdrawingBlockedIds = new Set<string>();
  private queueReading = false;
  private queueReadAgain = false;
  /** Blocked inputs this session withdrew. A queue read that started before the withdrawal still lists them. */
  private readonly withdrawnBlockedIds = new Set<string>();
  private draftRevision = 0;
  get composerDraftRevision(): number { return this.draftRevision; }
  private canonicalMessages: ConversationMessage[] = [];
  private projectedMessages: ConversationMessage[] = [];
  private readonly runningRows = new WeakMap<ConversationMessage, ConversationMessage>();
  private readonly canonicalMessageIndex = new Map<string, number>();
  private maxCanonicalOrdinal = 0;
  private readonly stepReads = new Set<string>();
  /** Settled Runs whose steps were read into `canonicalMessages`; they stay when a snapshot replaces the messages. */
  private readonly loadedStepRunIds = new Set<string>();
  private readonly previewBytes = new Map<string, number>();
  /** Deltas whose message or earlier bytes have not arrived yet, by message ID. */
  private readonly previewWaiting = new Map<string, ConversationDeltaHint[]>();
  private readonly dirtyPreviewMessageIds = new Set<string>();
  private pendingStreamMode: StreamProjectionMode = "none";
  private canonicalProjectionDirty = false;
  private pendingProjectionFrame: number | ReturnType<typeof setTimeout> | null = null;
  private pendingProjectionKind: "raf" | "timeout" | null = null;
  private projectionDeferredWhileHidden = false;
  private readonly handleVisibilityChange = () => {
    if (typeof document === "undefined" || this.disposed || !this.observing) {
      return;
    }
    if (document.hidden) {
      // Switch active convergence to background slow cadence instead of stalling.
      this.syncConvergence();
      return;
    }
    if (this.projectionDeferredWhileHidden) {
      this.projectionDeferredWhileHidden = false;
      this.projectInputs();
    }
    this.convergence.onForeground();
    this.syncConvergence();
    this.refreshLiveDemandIfStale();
  };
  private runsDirty = true;
  private focusedSlice: {
    messages: ConversationMessage[];
    newerCursor: string;
    hasNewer: boolean;
    windowStartOrdinal: string | null;
    windowEndOrdinal: string | null;
    liveHistoryWindow: { cursor: string; hasMore: boolean };
  } | null = null;
  private focusRequest: AbortController | null = null;
  private newerRequest: AbortController | null = null;
  private readonly inputs = new Map<string, InputReceipt>();
  private readonly guidanceMessageQuotes = new Map<string, readonly MessageQuote[]>();
  private sendRequest: Promise<void> | null = null;
  private readonly stopRequestedAt = new Map<string, number>();
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly optimisticCanceledIds = new Set<string>();
  private leaseTimer: ReturnType<typeof setTimeout> | null = null;
  private leaseId: string | null = null;
  private leaseGeneration = 0;
  private leaseIssuedWall = 0;
  private leaseIssuedMono: number | null = null;
  private leaseTtlMs = 0;
  private leaseRecoveryRequired = false;
  private recoveryTargetCursor: string | null = null;
  private lastContradictionSnapshotKey: string | null = null;
  /** Accepted inputs the server's queue no longer holds; the snapshot read next must show them. */
  private inputsLeftQueue: ReadonlySet<string> = new Set();
  private readonly convergence: SyncConvergence;
  private catchUpTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private liveWanted = false;
  private leaseRequest: Promise<void> | null = null;
  private readonly releases = new Set<Promise<void>>();
  private readonly hydratingMessages = new Map<string, Promise<string | null>>();
  private hydratedFromDisk = false;
  private diskHydrationStarted = false;
  private pendingPrefetch: Promise<ConversationSnapshot | null> | null = null;
  private idleOlderPrefetchTimer: ReturnType<typeof setTimeout> | null = null;
  private visibilityListening = false;
  private pausedWithActiveRun = false;
  private pausedActiveRunId: string | null = null;
  private pausedActiveRunCreatedAtMs = Number.NaN;
  private pausedPriorRunIds = new Set<string>();
  private releaseComputerHint: (() => void) | null = null;
  constructor(
    private readonly port: DokodPort,
    thread: Thread,
    private readonly clientId: string,
    private readonly onThreadEntity: (thread: Thread) => void,
    private readonly onThreadRead: (thread: Thread, response: Thread) => void,
    private readonly realtimeReady: () => boolean = () => false,
    private readonly accountId = "",
    private readonly consumePrefetchedSnapshot?: (
      id: string,
      viewMode: ConversationViewMode,
    ) => ConversationSnapshot | Promise<ConversationSnapshot | null> | null,
    sharedAttachmentCache?: SharedAttachmentCache,
    sharedDeliveredRunOutputs?: SharedDeliveredRunOutputs,
    private readonly onRealtimeHint?: AgentWorkbenchService["onRealtimeHint"],
    private readonly onStopLifecycle?: {
      readonly onStart: (threadId: string, runId: string) => number | null;
      readonly onRollback: (threadId: string, token: number) => void;
      readonly onSettled: (threadId: string, settledRunState?: string) => void;
    },
    readonly localRunFiles = new LocalRunFilesService(),
    private readonly onSignInChecked?: (signedOut: boolean) => void,
    private readonly onForceReconnect?: () => void,
    attachmentDeliveries?: AttachmentDeliveries,
    sharedDraftRegistry?: ComposerDraftRegistry,
  ) {
    this.convergence = new SyncConvergence(
      () => this.convergenceEvidence(),
      ({ fromCursor, wasWorkPoll }) => {
        void this.refreshInternal(undefined, fromCursor, wasWorkPoll);
      },
    );
    this.uploadDraftFile = isBoundedFileUploader(port.uploadFile)
      ? port.uploadFile
      : createBoundedFileUploader((file, signal) => this.port.uploadFile(file, signal));
    if (sharedDraftRegistry) {
      this.draftRegistry = sharedDraftRegistry;
      this.ownsDraftRegistry = false;
    } else {
      this.draftRegistry = new ComposerDraftRegistry({
        accountId,
        uploadFile: this.uploadDraftFile,
        lifetimeSignal: this.lifetime.signal,
        resolveSlotConfig: workbenchDraftSlotConfig,
      });
      this.ownsDraftRegistry = true;
    }
    this.viewMode = thread.origin === "router" ? "dialogue" : "outline";
    this.prewarm = new ComposerPrewarm(port, this.lifetime.signal, (exhausted) => {
      this.store.computerQuotaExhausted = exhausted;
      // It proves only that Cloud Computer time is left: a plan limit stands until a send goes through.
      if (!exhausted && this.store.planRefusal === "time") this.store.planRefusal = "";
    });
    this.historicalAttachments = new HistoricalAttachmentService(
      port,
      sharedAttachmentCache,
      // A guest conversation is never read from the owner's disk, not even for a file a Task shows from there.
      thread.origin === "guest" ? undefined : this.localRunFiles,
      // The main conversation forwards files its Tasks delivered.
      thread.origin === "router" ? attachmentDeliveries : undefined,
    );
    this.runOutputs = new RunOutputsService(
      port,
      sharedDeliveredRunOutputs,
      (threadId, runId, files) => {
        if (
          this.disposed ||
          !this.observing ||
          threadId !== this.store.thread.id ||
          files.length === 0
        ) {
          return;
        }
        const latestRunId = this.latestAssistantRunId();
        if (!latestRunId || latestRunId !== runId) return;
        this.pageResourcePreloader.warmRunOutputFiles({
          threadId,
          runId,
          files,
          parentSignal: this.readSignal,
        });
      },
      onRealtimeHint,
    );
    this.pageResourcePreloader = new PageResourcePreloader(
      this.historicalAttachments,
      this.runOutputs,
    );
    this.store = proxy<ThreadState>({
      acceptedInputRevision: 0,
      liveTailSnapRevision: 0,
      locatingMessage: false,
      matchTerms: [],
      locateQuote: undefined,
      scrollTarget: undefined,
      revealedMessageId: undefined,
      composerFocusRevision: 0,
      thread,
      phase: "loading",
      snapshotAuthoritative: false,
      liveSynced: false,
      liveSyncRevision: 0,
      error: "",
      messages: [],
      choiceAnswerEvidence: {},
      guidanceMessageQuotes: {},
      pendingInputs: [],
      queuedInputs: [],
      returnedInput: null,
      queueBusyIds: [],
      conversationRuns: [],
      focusedRuns: [],
      focusedInteractions: [],
      preparingInputId: null,
      startingRun: null,
      inputBusy: false,
      hasActiveRun: false,
      runs: [],
      interactions: [],
      omittedSteps: {},
      hasMore: false,
      loadingOlder: false,
      olderError: "",
      loadingNewer: false,
      newerError: "",
      command: "",
      commandError: "",
      commandErrorRevision: 0,
      text: "",
      attachments: [],
      draftMessageQuotes: {},
      websiteComments: [],
      switchingExecution: false,
      sendUnconfirmed: false,
      sendReconciling: false,
      sendUnconfirmedError: "",
      computerQuotaExhausted: false,
      planRefusal: "",
      stopOutcome: "",
      stoppingTaskIds: [],
    });
    this.bindDraftSlot(this.draftKey());
    this.composer = new ThreadComposerService(
      () => this.store.thread,
      (input, signal) => port.composerOptions(input, signal),
    );
    for (const [inputId, quotes] of readStoredGuidanceQuotes(thread.id)) {
      this.guidanceMessageQuotes.set(inputId, quotes);
    }
    if (this.guidanceMessageQuotes.size > 0) {
      this.syncGuidanceMessageQuotesStore();
    }
  }
  private attachObservationListeners(): void {
    if (this.disposed) return;
    if (!this.visibilityListening && typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.handleVisibilityChange);
      this.visibilityListening = true;
    }
    if (!this.releaseComputerHint && this.onRealtimeHint) {
      this.releaseComputerHint = this.onRealtimeHint("dokod.computer.changed", {
        apply: ({ computerId }) => {
          const th = this.store.thread;
          if (computerId === th.agentComputerId || computerId === th.workspaceComputerId) {
            this.computerMayHaveReturned();
          }
        },
        reread: () => {
          this.computerMayHaveReturned();
        },
      });
    }
  }
  private computerMayHaveReturned(): void {
    const run = this.activeRun;
    // A returned computer gets a recorded stop only now, so its settling bound starts over.
    if (run?.stopRequested && !this.disposed) {
      this.stopRequestedAt.set(run.id, performance.now());
      this.trackStop();
    }
    this.refreshIfRecovering();
  }
  private refreshIfRecovering(): void {
    if (this.disposed || !this.observing) return;
    if (
      resolveActiveRunRecoveryState(this.store.runs, this.store.thread) ||
      this.localActiveRun()?.state === "pending"
    ) {
      void this.refresh();
    }
  }
  private detachObservationListeners(): void {
    if (this.visibilityListening && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.handleVisibilityChange);
      this.visibilityListening = false;
    }
    const releaseComputer = this.releaseComputerHint;
    this.releaseComputerHint = null;
    releaseComputer?.();
  }
  private localActiveRun(): Run | undefined {
    const runs = this.store.runs
      .map((result) => result.run)
      .filter((run) => isRunning(run) || run.state === "cancel_requested");
    return runs.find((run) => run.state === "running") ?? runs[0];
  }
  private directoryTerminalResolvesLocalRun(options?: {
    readonly currentRunState?: string;
    readonly runId?: string;
    readonly lastActivityAt?: string;
    readonly runStateUpdatedAfterPause?: boolean;
  }): boolean {
    if (this.observing || options?.currentRunState === undefined) return false;
    if (isActiveRunState(options.currentRunState)) return false;
    const localRunId = this.localActiveRun()?.id ?? this.pausedActiveRunId;
    if (!localRunId) return true;
    // Without a same-source progress.runId paired with currentRunState, we cannot
    // prove this terminal state is not a late event from an earlier Run.
    if (!options.runId) return false;
    if (options.runId === localRunId) return true;
    if (this.pausedPriorRunIds.has(options.runId)) return false;
    const activityMs = options.lastActivityAt ? Date.parse(options.lastActivityAt) : Number.NaN;
    if (Number.isFinite(activityMs) && Number.isFinite(this.pausedActiveRunCreatedAtMs)) {
      return activityMs >= this.pausedActiveRunCreatedAtMs;
    }
    return Boolean(options.runStateUpdatedAfterPause);
  }
  /**
   * Returns true when this Thread still holds user-authored drafts, local files,
   * website comments, pending/delivering inputs, in-flight mutations, or an
   * active Run and therefore must not be reclaimed while unobserved.
   */
  hasRetainedLocalState(options?: {
    readonly currentRunState?: string;
    readonly runId?: string;
    readonly lastActivityAt?: string;
    readonly runStateUpdatedAfterPause?: boolean;
  }): boolean {
    if (this.disposed) return false;
    const dirState = !this.observing ? options?.currentRunState : undefined;
    const dirRunActive = isActiveRunState(dirState);
    const threadRunActive = isActiveRunState(this.store.thread.currentRunState);
    const resolvedByDirectory = this.directoryTerminalResolvesLocalRun(options);
    const hasLocalActiveRun = resolvedByDirectory
      ? false
      : this.pausedWithActiveRun ||
        Boolean(this.localActiveRun()) ||
        (dirState === undefined && threadRunActive);
    return (
      this.store.text.trim().length > 0 ||
      Boolean(this.store.composerInsert) ||
      this.store.attachments.length > 0 ||
      this.activeDraft.hasLiveState() ||
      this.store.websiteComments.length > 0 ||
      this.websiteCaptures.size > 0 ||
      this.pendingWebsiteCommentInserts.size > 0 ||
      Boolean(this.store.replyTo) ||
      this.store.pendingInputs.length > 0 ||
      this.inputs.size > 0 ||
      this.sendRequest !== null ||
      this.store.preparingInputId !== null ||
      this.store.startingRun !== null ||
      this.store.inputBusy ||
      this.store.sendUnconfirmed ||
      this.store.queueBusyIds.length > 0 ||
      this.withdrawingBlockedIds.size > 0 ||
      this.store.command !== "" ||
      this.store.stoppingTaskIds.length > 0 ||
      this.stopTimer !== null ||
      Boolean(this.composerSettings?.hasPendingSave?.()) ||
      hasLocalActiveRun ||
      dirRunActive
    );
  }
  get hasLoadedSnapshot(): boolean {
    return this.cursor !== null && !this.hydratedFromDisk;
  }
  private hydrateFromDiskCache(requestedViewMode: ConversationViewMode): void {
    if (
      !this.accountId ||
      requestedViewMode !== "outline" ||
      this.diskHydrationStarted ||
      this.cursor !== null ||
      this.disposed
    ) {
      return;
    }
    this.diskHydrationStarted = true;
    const threadId = this.store.thread.id;
    void readLocalReadCache<ConversationSnapshot>(this.accountId, "thread", threadId).then((cached) => {
      if (
        !cached ||
        this.disposed ||
        !this.observing ||
        this.cursor !== null ||
        this.loadedViewMode !== null ||
        cached.thread?.id !== threadId ||
        !Array.isArray(cached.messages)
      ) {
        return;
      }
      this.hydratedFromDisk = true;
      this.store.snapshotAuthoritative = false;
      this.store.liveSynced = false;
      this.setCanonicalMessages(cached.messages);
      const observedAt = performance.now();
      this.runsDirty = true;
      this.setRuns((cached.runs ?? []).map((result) => observeRun(result, observedAt)));
      this.store.interactions = cached.interactions ?? [];
      this.markStepsOmitted(cached.omittedStepRunIds);
      this.store.hasMore = Boolean(cached.hasMore);
      this.projectInputs();
      this.store.phase = "ready";
    });
  }
  private scheduleIdleOlderPrefetch(): void {
    if (this.disposed || !this.observing || !this.store.hasMore || this.viewMode !== "outline") {
      return;
    }
    if (this.idleOlderPrefetchTimer !== null) {
      clearTimeout(this.idleOlderPrefetchTimer);
    }
    this.idleOlderPrefetchTimer = setTimeout(() => {
      this.idleOlderPrefetchTimer = null;
      if (!this.disposed && this.observing && this.store.hasMore && !this.store.loadingOlder) {
        this.prefetchOlder(DEFAULT_OUTLINE_OLDER_PAGE_SIZE);
      }
    }, 180);
  }
  /** `snapshot` is a Thread the caller has just read; `initialConversation` seeds the opening page. */
  async open(
    snapshot?: Thread,
    initialConversation?: ConversationSnapshot | null,
    viewMode?: ConversationViewMode,
  ): Promise<void> {
    if (this.disposed) return;
    if (snapshot) {
      this.updateThread(snapshot);
      this.threadCurrent = true;
    }
    if (viewMode === "outline") {
      this.viewMode = "outline";
    }
    let confirmed = Boolean(snapshot);
    if (this.cursor === null && (this.viewMode === "outline" || this.viewMode === "dialogue")) {
      let opening = initialConversation?.thread.id === this.store.thread.id ? initialConversation : null;
      if (!opening && this.consumePrefetchedSnapshot) {
        const prefetched = this.consumePrefetchedSnapshot(this.store.thread.id, this.viewMode);
        if (prefetched && typeof (prefetched as Promise<ConversationSnapshot | null>).then === "function") {
          this.pendingPrefetch = prefetched as Promise<ConversationSnapshot | null>;
        } else {
          const ready = prefetched as ConversationSnapshot | null;
          if (ready?.thread?.id === this.store.thread.id && ready.changeCursor) opening = ready;
        }
      }
      if (opening) {
        this.baseline(opening, this.viewMode);
        this.threadCurrent = true;
        this.store.phase = "ready";
        confirmed = true;
      }
    }
    if (confirmed) this.publishThreadConfirmation(this.store.thread, nextThreadRequestSequence());
    this.store.liveSynced = false;
    if (!this.observing) {
      this.observing = true;
      this.observation = new AbortController();
      this.readSignal = combineAbortSignals([this.lifetime.signal, this.observation.signal]).signal;
      this.runOutputs.resume();
    }
    this.attachObservationListeners();
    this.syncConvergence();
    if (this.cursor === null && this.viewMode === "outline") {
      this.hydrateFromDiskCache("outline");
    }
    // The read waits for the demand only before its catch-up changes.
    await Promise.all([this.retainLive(), this.refresh()]);
  }
  get activeRun() {
    const runs = this.store.runs
      .map((result) => result.run)
      .filter((run) => isRunning(run));
    return (
      runs.find((run) => run.state === "running") ?? runs[0]
    );
  }
  get steerTarget() {
    const runs = this.store.runs.map((result) => result.run);
    return (
      runs.find((run) => run.state === "running") ??
      runs.find((run) => run.state === "pending")
    );
  }
  private isRunSettled(runId: string | undefined): boolean {
    if (!runId) return false;
    const state = this.store.runs.find((result) => result.run.id === runId)?.run.state;
    return Boolean(state && SETTLED_REPLY_RUN_STATES.has(state));
  }
  private isCanonicalReplyTarget(quote: ReplyQuote | undefined): boolean {
    if (!quote?.target.messageId || !quote.target.version || quote.target.version === "0") {
      return false;
    }
    if (quote.target.messageId.startsWith("channel-reply:")) return false;
    const source =
      this.canonicalMessages.find((item) => item.id === quote.target.messageId) ??
      this.focusedSlice?.messages.find((item) => item.id === quote.target.messageId);
    return Boolean(source && canCanonicalReplyTo(source));
  }
  private resolveWireInput(
    input: Pick<PendingInput, "id" | "text" | "replyTo">,
  ): FrozenWireInput {
    if (!input.replyTo) {
      return { wireText: input.text, replyTo: undefined };
    }
    if (this.isCanonicalReplyTarget(input.replyTo)) {
      return { wireText: input.text, replyTo: input.replyTo.target };
    }
    const quoteText = (
      input.replyTo.excerpt.trim() ||
      t("agent.conversation.taskTrace.quotedReplyFallback").trim() ||
      "Assistant reply"
    ).slice(0, MESSAGE_QUOTE_MAX_TEXT);
    const mention = createMessageQuoteMention(
      {
        messageId: input.replyTo.target.messageId,
        role: input.replyTo.role,
        text: quoteText,
        scope: "message",
      },
      `reply-${input.id}`,
      messageQuoteLabel(quoteText),
    );
    const trimmedText = input.text.trimStart();
    return {
      wireText: trimmedText ? `${mention}\n${trimmedText}` : mention,
      replyTo: undefined,
    };
  }
  private resolveOrFreezeWireInput(
    input: Pick<PendingInput, "id" | "text" | "replyTo">,
    receipt?: InputReceipt,
  ): FrozenWireInput {
    if (receipt?.frozenWire) {
      return receipt.frozenWire;
    }
    const resolved = this.resolveWireInput(input);
    if (receipt) {
      receipt.frozenWire = resolved;
    }
    return resolved;
  }
  private recordChoiceAnswerEvidence(messages: readonly ConversationMessage[]): void {
    const entries = extractDurableChoiceAnswerEntries(messages);
    if (entries.length === 0) return;
    let next: Record<string, string[]> | null = null;
    const current = this.store.choiceAnswerEvidence;
    const clone = () => {
      const copy: Record<string, string[]> = {};
      for (const [key, list] of Object.entries(current)) {
        copy[key] = [...list];
      }
      return copy;
    };
    for (const [targetId, replyText] of entries) {
      const existing = (next ?? current)[targetId];
      if (!existing) {
        next ??= clone();
        next[targetId] = replyText ? [replyText] : [];
      } else if (replyText && !existing.includes(replyText)) {
        next ??= clone();
        next[targetId] = [...next[targetId]!, replyText];
      }
    }
    if (next) {
      this.store.choiceAnswerEvidence = next;
    }
  }
  private rememberGuidanceMessageQuotes(
    inputId: string | undefined,
    quotes: readonly MessageQuote[] | undefined,
  ): void {
    const id = inputId?.trim();
    if (!id || !quotes?.length) return;
    const prev = this.guidanceMessageQuotes.get(id);
    if (
      prev &&
      prev.length === quotes.length &&
      prev.every((item, idx) => item.id === quotes[idx]?.id && item.messageId === quotes[idx]?.messageId)
    ) {
      return;
    }
    this.guidanceMessageQuotes.set(id, [...quotes]);
    while (this.guidanceMessageQuotes.size > MAX_STORED_GUIDANCE_QUOTES) {
      const oldest = this.guidanceMessageQuotes.keys().next().value;
      if (!oldest) break;
      this.guidanceMessageQuotes.delete(oldest);
    }
    writeStoredGuidanceQuotes(this.store.thread.id, this.guidanceMessageQuotes);
    this.syncGuidanceMessageQuotesStore();
  }
  private forgetGuidanceMessageQuotes(inputId: string | undefined): void {
    const id = inputId?.trim();
    if (!id || !this.guidanceMessageQuotes.delete(id)) return;
    writeStoredGuidanceQuotes(this.store.thread.id, this.guidanceMessageQuotes);
    this.syncGuidanceMessageQuotesStore();
  }
  private migrateGuidanceMessageQuotes(fromInputId: string, toInputId: string): void {
    const prev = this.guidanceMessageQuotes.get(fromInputId);
    if (!prev?.length) return;
    this.guidanceMessageQuotes.delete(fromInputId);
    if (!this.guidanceMessageQuotes.has(toInputId)) {
      this.guidanceMessageQuotes.set(toInputId, prev);
    }
    writeStoredGuidanceQuotes(this.store.thread.id, this.guidanceMessageQuotes);
    this.syncGuidanceMessageQuotesStore();
  }
  private syncGuidanceMessageQuotesStore(): void {
    const next: Record<string, readonly MessageQuote[]> = {};
    for (const [inputId, quotes] of this.guidanceMessageQuotes) {
      if (quotes.length > 0) next[inputId] = quotes;
    }
    this.store.guidanceMessageQuotes = next;
  }
  private pruneGuidanceMessageQuotes(): void {
    if (this.guidanceMessageQuotes.size === 0) return;
    const canonicalSubmitIds = new Set<string>();
    for (const message of this.canonicalMessages) {
      if (message.role === "user" && !message.optimisticPrompt && message.input?.inputId) {
        canonicalSubmitIds.add(message.input.inputId);
      }
    }
    const activeGuidanceOrPendingIds = new Set<string>();
    for (const pending of this.store.pendingInputs) {
      activeGuidanceOrPendingIds.add(pending.id);
    }
    for (const result of this.store.runs) {
      for (const receipt of result.guidance ?? []) {
        if (receipt.kind === "steer_run" && receipt.state === "pending" && receipt.inputId) {
          activeGuidanceOrPendingIds.add(receipt.inputId);
        }
      }
    }
    let changed = false;
    for (const inputId of [...this.guidanceMessageQuotes.keys()]) {
      if (
        canonicalSubmitIds.has(inputId) ||
        (this.store.snapshotAuthoritative && !activeGuidanceOrPendingIds.has(inputId))
      ) {
        this.guidanceMessageQuotes.delete(inputId);
        changed = true;
      }
    }
    if (changed) {
      writeStoredGuidanceQuotes(this.store.thread.id, this.guidanceMessageQuotes);
      this.syncGuidanceMessageQuotesStore();
    }
  }
  selectReply(messageId: string): void {
    if (!this.takesInput()) return;
    // The canonical text may already include a delta queued for the next frame.
    const index = this.canonicalMessageIndex.get(messageId);
    const message = index === undefined
      ? this.store.messages.find(item => item.id === messageId)
      : this.canonicalMessages[index];
    if (!message || !canReplyTo(message, { runSettled: this.isRunSettled(message.runId) })) return;
    this.store.replyTo = draftReply(message);
    this.store.composerFocusRevision++;
    ++this.draftRevision;
  }
  selectReplyQuote(quote: ReplyQuote): void {
    if (!this.takesInput()) return;
    if (!quote.target.messageId || !quote.excerpt.trim()) return;
    this.store.replyTo = quote;
    this.store.composerFocusRevision++;
    ++this.draftRevision;
  }
  draftQuickReply(
    text: string,
    replyTo?: ReplyQuote,
  ): boolean {
    const trimmed = text.trim();
    if (
      !trimmed ||
      this.disposed ||
      this.store.switchingExecution ||
      this.store.command ||
      this.store.sendUnconfirmed ||
      !this.takesInput()
    ) {
      return false;
    }
    const current = this.store.text;
    const next = mergeQuickReplyDraft(current, trimmed);
    if (next !== current) {
      this.changeText(next);
      this.activeDraft.persistCurrent();
    }
    if (
      replyTo?.target.messageId &&
      replyTo.excerpt.trim() &&
      !next.trimStart().startsWith("/")
    ) {
      this.store.replyTo = replyTo;
      ++this.draftRevision;
    }
    this.store.composerFocusRevision++;
    return true;
  }
  clearReply(): void {
    // Binding an assistant question also clears the reply target. That changes
    // draft ownership even when there was no ordinary message quote.
    this.store.replyTo = undefined;
    ++this.draftRevision;
  }
  focusComposer(): void {
    if (this.store.thread.readOnlyReason) return;
    this.store.composerFocusRevision++;
  }
  private quoteMentionCount(): number {
    return (
      countMessageQuoteMentions(this.store.text) +
      countMessageQuoteMentions(this.store.composerInsert ?? "")
    );
  }
  canInsertMessageQuote(): boolean {
    return this.quoteMentionCount() < MESSAGE_QUOTE_MAX_COUNT;
  }
  insertComposerMention(markdown: string): boolean {
    if (this.disposed || !this.takesInput()) return false;
    const addedQuotes = countMessageQuoteMentions(markdown);
    if (addedQuotes > 0 && this.quoteMentionCount() + addedQuotes > MESSAGE_QUOTE_MAX_COUNT) {
      this.reportCommandError(t("agent.errors.maxQuotesExceeded"));
      return false;
    }
    this.store.commandError = "";
    this.store.composerInsert = this.store.composerInsert
      ? `${this.store.composerInsert}${markdown}`
      : markdown;
    return true;
  }
  takeComposerInsert(): string | undefined {
    const markdown = this.store.composerInsert;
    this.store.composerInsert = undefined;
    return markdown;
  }
  insertMessageQuote(
    payload: MessageQuotePayload,
    options?: { readonly label?: string },
  ): boolean {
    if (this.disposed || !this.takesInput()) return false;
    if ((!payload.origin && !payload.messageId) || !payload.text.trim() || payload.text.length > MESSAGE_QUOTE_MAX_TEXT) return false;
    if (!this.canInsertMessageQuote()) {
      this.reportCommandError(t("agent.errors.maxQuotesExceeded"));
      return false;
    }
    const id = crypto.randomUUID();
    const normalized: MessageQuotePayload = payload.origin ? payload : {
      messageId: payload.messageId,
      role: payload.role,
      text: payload.text,
      ...(payload.startOffset !== undefined && payload.endOffset !== undefined
        ? { startOffset: payload.startOffset, endOffset: payload.endOffset }
        : {}),
      ...(payload.prefix ? { prefix: payload.prefix } : {}),
      ...(payload.suffix ? { suffix: payload.suffix } : {}),
      ...(payload.scope ? { scope: payload.scope } : {}),
    };
    this.activeDraft.insertMessageQuote(id, normalized);
    const customLabel = options?.label?.replace(/\s+/gu, " ").trim();
    const chipLabel = customLabel || messageQuoteLabel(normalized.text);
    const markdown = `${createMessageQuotePlaceholder(id, chipLabel)} `;
    this.store.commandError = "";
    this.store.composerInsert = this.store.composerInsert
      ? `${this.store.composerInsert}${markdown}`
      : markdown;
    return true;
  }
  async loadMessageContext(
    messageId: string,
    terms: readonly string[] = [],
    intent?: AbortSignal,
    quote?: ConversationQuotePayload,
  ): Promise<"located" | "missing" | "superseded"> {
    if (this.disposed || intent?.aborted) return "superseded";
    const target = parseMessageContextTarget(messageId);
    if (this.canonicalMessages.some((message) => matchesMessageContextTarget(message, target))) {
      if (this.hasHistoryFocusState()) {
        this.exitHistoryFocusForLive();
        this.projectInputs({ historyOnly: true });
      }
      if (this.store.messages.some((message) => matchesMessageContextTarget(message, target))) {
        this.revealMessage(messageId, terms, quote);
        return "located";
      }
    }
    this.focusRequest?.abort();
    const request = new AbortController();
    this.focusRequest = request;
    this.store.locatingMessage = true;
    const { signal, dispose } = combineAbortSignals([
      this.lifetime.signal, request.signal, AbortSignal.timeout(MESSAGE_CONTEXT_TIMEOUT_MS), ...(intent ? [intent] : []),
    ]);
    try {
      const requestMessageId =
        target.kind === "reference"
          ? target.refId
          : target.kind === "request_card"
            ? target.requestId
            : target.messageId;
      const page = await this.reader.messageContext(
        this.store.thread.id,
        requestMessageId,
        signal,
        target.kind === "reference"
          ? { viewMode: this.viewMode, around: true, referenceKind: target.referenceKind }
          : target.kind === "request_card"
            ? { viewMode: this.viewMode, around: true, requestCardKind: target.requestCardKind }
            : { viewMode: this.viewMode, around: true },
      );
      if (request.signal.aborted || this.disposed || intent?.aborted) return "superseded";
      if (!page.messages.some((message) => matchesMessageContextTarget(message, target))) {
        return "missing";
      }
      const liveHistoryWindow = this.focusedSlice?.liveHistoryWindow ?? {
        cursor: this.historyCursor,
        hasMore: this.store.hasMore,
      };
      const observedAt = performance.now();
      let sliceRuns: RunResult[] = [];
      for (const run of page.runs) {
        sliceRuns = upsert(sliceRuns, observeRun(run, observedAt), item => item.run.id);
      }
      this.cancelNewer();
      this.focusedSlice = {
        messages: page.messages,
        newerCursor: page.nextNewerCursor ?? "",
        hasNewer: Boolean(page.hasNewer),
        windowStartOrdinal:
          parsePositiveOrdinal(page.windowStartOrdinal) ?? parsePositiveOrdinal(page.messages[0]?.ordinal),
        windowEndOrdinal:
          parsePositiveOrdinal(page.windowEndOrdinal) ?? parsePositiveOrdinal(page.messages.at(-1)?.ordinal),
        liveHistoryWindow,
      };
      this.store.focusedRuns = filterRunsForMessages(sliceRuns, page.messages);
      this.store.focusedInteractions = page.interactions;
      this.markStepsOmitted(page.omittedStepRunIds);
      this.recordChoiceAnswerEvidence(page.messages);
      this.historyHeadGeneration += 1;
      this.clearOlderPrefetch();
      this.historyCursor = page.nextHistoryCursor;
      this.store.hasMore = page.hasMore;
      this.store.historyFocus = messageId;
      this.store.revealedMessageId = messageId;
      this.store.matchTerms = [...terms];
      this.store.locateQuote = quote;
      this.store.scrollTarget = undefined;
      this.store.olderError = "";
      this.projectInputs({ historyOnly: true });
      return "located";
    } catch (error) {
      if (request.signal.aborted || this.disposed || intent?.aborted) return "superseded";
      if (error instanceof DokodServerError && error.reason === "NOT_FOUND") return "missing";
      throw error;
    } finally {
      dispose();
      if (this.focusRequest === request) {
        this.focusRequest = null;
        this.store.locatingMessage = false;
      }
    }
  }
  async locateMessage(
    messageId: string,
    terms: readonly string[] = [],
    intent?: AbortSignal,
    quote?: ConversationQuotePayload,
  ): Promise<boolean> {
    if (this.disposed || intent?.aborted) return false;
    this.store.commandError = "";
    try {
      const outcome = await this.loadMessageContext(messageId, terms, intent, quote);
      if (outcome === "missing") {
        this.store.commandError = t("agent.conversation.locateMessageFailed");
        return false;
      }
      return outcome === "located";
    } catch (error) {
      if (!this.disposed && !intent?.aborted) this.store.commandError = errorMessage(error);
      return false;
    }
  }
  /** Aborts an in-flight off-page locate request without exiting the current slice. */
  cancelLocate(): void {
    if (!this.focusRequest) return;
    this.focusRequest.abort();
    this.focusRequest = null;
    this.store.locatingMessage = false;
  }
  clearRevealedMessage(): void {
    this.store.revealedMessageId = undefined;
  }
  clearScrollTarget(revision?: number): void {
    if (revision === undefined || this.store.scrollTarget?.revision === revision) {
      this.store.scrollTarget = undefined;
    }
  }
  /** Scrolls the live transcript to one of its loaded messages, without entering
   *  the history focus view. Aborts any in-flight off-page locate so it cannot
   *  overwrite the user's newer in-page navigation. */
  revealMessage(
    messageId: string,
    terms?: readonly string[],
    quote?: ConversationQuotePayload,
    options?: import("../domain/models").RevealMessageRequestOptions,
  ): void {
    const target = parseMessageContextTarget(messageId);
    if (!this.store.messages.some((item) => matchesMessageContextTarget(item, target))) return;
    this.cancelLocate();
    this.store.revealedMessageId = messageId;
    if (terms !== undefined) {
      this.store.matchTerms = [...terms];
    }
    this.store.locateQuote = quote;
    nextScrollTargetRevision += 1;
    this.store.scrollTarget = {
      messageId,
      revision: nextScrollTargetRevision,
      ...(options?.align ? { align: options.align } : {}),
      ...(options?.instant ? { instant: true } : {}),
      ...(options?.oneWay ? { oneWay: true } : {}),
    };
  }
  private clearHistoryFocus(options?: { readonly preserveHead?: boolean }): void {
    if (this.focusedSlice || this.store.historyFocus) {
      clearRecentUserSends(this.store.thread.id);
    }
    this.focusRequest?.abort();
    this.focusRequest = null;
    this.cancelNewer();
    this.focusedSlice = null;
    if (this.store.focusedRuns.length > 0) {
      this.store.focusedRuns = [];
    }
    if (this.store.focusedInteractions.length > 0) {
      this.store.focusedInteractions = [];
    }
    if (!options?.preserveHead) {
      this.historyHeadGeneration += 1;
      this.clearOlderPrefetch();
    }
    this.store.locatingMessage = false;
    this.store.historyFocus = undefined;
    this.store.matchTerms = [];
    this.store.locateQuote = undefined;
    this.store.scrollTarget = undefined;
    this.store.olderError = "";
  }
  private cancelNewer(): void {
    this.newerRequest?.abort();
    this.newerRequest = null;
    this.store.loadingNewer = false;
    this.store.newerError = "";
  }
  /** Loads what follows an earlier page via the server's forward cursor. Once coverage meets the live window, both become one transcript. */
  async newer(): Promise<void> {
    const slice = this.focusedSlice;
    if (
      !slice || this.newerRequest || this.store.locatingMessage ||
      this.store.phase !== "ready" || !this.observing || this.disposed
    ) {
      return;
    }
    if (this.sliceMeetsLive(slice)) {
      this.joinLive(slice);
      return;
    }
    const request = new AbortController();
    this.newerRequest = request;
    this.store.loadingNewer = true;
    this.store.newerError = "";
    const { signal, dispose } = combineAbortSignals([
      this.readSignal, request.signal, AbortSignal.timeout(MESSAGE_CONTEXT_TIMEOUT_MS),
    ]);
    const active = () => this.newerRequest === request && !this.disposed && !this.store.locatingMessage;
    const viewMode = this.loadedViewMode ?? this.viewMode;
    try {
      let emptyPages = 0;
      let latestPageCursor: string | null = null;
      while (active()) {
        if (this.sliceMeetsLive(slice)) {
          this.joinLive(slice, latestPageCursor);
          return;
        }
        const cursor = slice.newerCursor;
        if (!cursor) {
          throw new Error(t("agent.errors.historyPaginationStalled"));
        }
        const page = await this.reader.snapshot(this.store.thread.id, undefined, signal, {
          ...this.snapshotOptions(viewMode, defaultOlderPageSize(viewMode)),
          newerCursor: cursor,
        });
        if (!active()) return;
        if (page.thread.id !== this.store.thread.id) {
          throw new Error(t("agent.errors.historyThreadMismatch"));
        }
        const nextCursor = page.nextNewerCursor ?? "";
        const hasNewer = Boolean(page.hasNewer);
        if (hasNewer && (!nextCursor || nextCursor === cursor)) {
          throw new Error(t("agent.errors.historyPaginationStalled"));
        }
        latestPageCursor = page.changeCursor || latestPageCursor;
        slice.newerCursor = nextCursor;
        slice.hasNewer = hasNewer;
        slice.windowEndOrdinal = maxOrdinal(
          slice.windowEndOrdinal,
          parsePositiveOrdinal(page.windowEndOrdinal) ?? parsePositiveOrdinal(page.messages.at(-1)?.ordinal),
        );
        if (page.messages.length > 0) {
          const observedAt = performance.now();
          slice.messages = mergeByOrdinal(page.messages, slice.messages);
          this.markStepsOmitted(page.omittedStepRunIds);
          this.store.focusedInteractions = prependOlder(
            page.interactions, this.store.focusedInteractions, (item) => item.id,
          );
          this.store.focusedRuns = filterRunsForMessages(
            mergeRunsByOrder(
              page.runs.map((run) => observeRun(run, observedAt)),
              this.store.focusedRuns,
            ),
            slice.messages,
          );
          this.recordChoiceAnswerEvidence(page.messages);
        }
        if (this.sliceMeetsLive(slice)) {
          this.joinLive(slice, latestPageCursor);
          return;
        }
        if (page.messages.length > 0) {
          this.projectInputs();
          return;
        }
        emptyPages += 1;
        if (emptyPages >= MAX_EMPTY_NEWER_PAGES || !slice.hasNewer || !slice.newerCursor) {
          this.projectInputs();
          return;
        }
      }
    } catch (error) {
      if (active()) this.store.newerError = errorMessage(error);
    } finally {
      dispose();
      if (this.newerRequest === request) {
        this.newerRequest = null;
        this.store.loadingNewer = false;
      }
    }
  }
  /** Reports whether the focused slice's continuous coverage meets the live window with no gap. */
  private sliceMeetsLive(slice: NonNullable<typeof this.focusedSlice>): boolean {
    if (!slice.hasNewer) return true;
    if (!slice.liveHistoryWindow.hasMore) return true;
    const liveStart = this.liveWindowStartOrdinal;
    const sliceEnd = slice.windowEndOrdinal;
    if (liveStart !== null && sliceEnd !== null) {
      return compareOrdinals(sliceEnd, liveStart) >= 0;
    }
    return false;
  }
  private prependIntoLive(
    messages: readonly ConversationMessage[],
    runs: RunResult[],
    interactions: Interaction[],
  ): void {
    this.setCanonicalMessages(mergeByOrdinal(this.canonicalMessages, messages));
    this.runsDirty = true;
    this.setRuns(mergeRunsByOrder(this.store.runs, runs));
    this.store.interactions = prependOlder(this.store.interactions, interactions, (item) => item.id);
  }
  /** Merges a connected historical slice into the live transcript by message ID (live wins on duplicates), preserving the oldest head cursor. */
  private joinLive(slice: NonNullable<typeof this.focusedSlice>, latestPageCursor?: string | null): void {
    const { focusedRuns, focusedInteractions, hasMore } = this.store;
    const previousLiveStart = this.liveWindowStartOrdinal;
    const sliceStart = slice.windowStartOrdinal ?? parsePositiveOrdinal(slice.messages[0]?.ordinal);
    const extendsEarlier =
      previousLiveStart === null ||
      (sliceStart !== null && compareOrdinals(sliceStart, previousLiveStart) < 0);

    if (extendsEarlier) {
      this.clearHistoryFocus({ preserveHead: true });
      this.prependIntoLive(slice.messages, focusedRuns, focusedInteractions);
      this.liveWindowStartOrdinal = minOrdinal(previousLiveStart, sliceStart);
      if (previousLiveStart !== null) {
        this.historyPageBoundaries = this.historyPageBoundaries.filter((boundary) => {
          const idx = this.canonicalMessageIndex.get(boundary.firstMessageId);
          const msg = idx === undefined ? undefined : this.canonicalMessages[idx];
          const boundaryStart = parsePositiveOrdinal(boundary.windowStartOrdinal) ?? parsePositiveOrdinal(msg?.ordinal);
          return Boolean(msg && boundaryStart !== null && compareOrdinals(boundaryStart, previousLiveStart) >= 0);
        });
      }
      const oldestMessage = slice.messages[0];
      if (hasMore && this.historyCursor && oldestMessage && this.historyPageBoundaries[0]?.firstMessageId !== oldestMessage.id) {
        this.historyPageBoundaries.unshift({
          firstMessageId: oldestMessage.id,
          historyCursor: this.historyCursor,
          ...(this.liveWindowStartOrdinal !== null ? { windowStartOrdinal: this.liveWindowStartOrdinal } : {}),
        });
      }
    } else {
      this.clearHistoryFocus();
      this.prependIntoLive(slice.messages, focusedRuns, focusedInteractions);
      this.historyCursor = slice.liveHistoryWindow.cursor;
      this.store.hasMore = slice.liveHistoryWindow.hasMore;
    }
    this.projectInputs();
    if (
      !slice.hasNewer &&
      latestPageCursor &&
      this.cursor !== null &&
      compareOrdinals(latestPageCursor, this.cursor) > 0 &&
      this.observing &&
      !this.disposed
    ) {
      void this.refresh();
    }
  }
  private hasHistoryFocusState(): boolean {
    return Boolean(
      this.focusedSlice ||
        this.store.historyFocus ||
        this.focusRequest ||
        this.store.locatingMessage,
    );
  }
  private exitHistoryFocusForLive(): boolean {
    const liveWindow = this.focusedSlice?.liveHistoryWindow;
    this.clearHistoryFocus();
    if (liveWindow) {
      this.historyCursor = liveWindow.cursor;
      this.store.hasMore = liveWindow.hasMore;
      return true;
    }
    if (!this.cursor) {
      this.historyCursor = "";
    }
    return false;
  }
  private exitHistoryFocusOnWrite(options?: { readonly projectHistoryOnly?: boolean }): boolean {
    this.store.revealedMessageId = undefined;
    if (!this.hasHistoryFocusState()) return false;
    this.exitHistoryFocusForLive();
    this.store.liveTailSnapRevision += 1;
    if (options?.projectHistoryOnly) {
      this.projectInputs({ historyOnly: true });
    }
    if (this.observing && !this.cursor && !this.disposed) {
      void this.refresh();
    }
    return true;
  }
  returnToConversation(): void {
    this.store.revealedMessageId = undefined;
    if (!this.hasHistoryFocusState()) return;
    this.exitHistoryFocusForLive();
    this.projectInputs({ historyOnly: true });
    if (this.observing && !this.cursor && !this.disposed) {
      void this.refresh();
    }
  }
  async returnToLatest(): Promise<boolean> {
    this.store.revealedMessageId = undefined;
    if (!this.exitHistoryFocusForLive()) {
      this.historyCursor = "";
    }
    this.projectInputs({ historyOnly: true });
    // Defer resetting `cursor` / `loadedViewMode` until the next sync actually
    // starts (via `snapshotRequest`), so an already in-flight `changes`
    // sync finishes cleanly instead of tripping `ConversationCursorDiscontinuityError`.
    this.requestSnapshot("replace");
    this.store.liveSynced = false;
    if (this.disposed || !this.observing) {
      this.snapshotRequest = null;
      this.cursor = null;
      this.loadedViewMode = null;
      return false;
    }
    const observation = this.observation;
    const minGeneration = this.syncGeneration + 1;
    let result = await this.refreshInternal(minGeneration);
    while (
      result.generation < minGeneration &&
      !this.disposed &&
      this.observing &&
      observation === this.observation &&
      !observation.signal.aborted
    ) {
      result = await this.refreshInternal(minGeneration);
    }
    if (
      this.disposed ||
      !this.observing ||
      observation !== this.observation ||
      observation.signal.aborted
    ) {
      return false;
    }
    return result.ok;
  }
  changeText(
    value: string,
    composerEdit = false,
    draft?: { readonly matterId: string; readonly seenText: string },
  ): void {
    if (!this.takesInput()) return;
    if (draft && draft.matterId !== this.focusedMatterId) {
      // A composer set aside can still finish work of its own, such as taking back dictated words.
      // It must not overwrite what reached its draft since, such as a refused message.
      const slot = this.draftRegistry.peek(this.draftKey(draft.matterId));
      if (slot?.store.text !== draft.seenText) return;
      slot.setText(value, { persist: composerEdit, clearPersistedIfEmpty: true });
      return;
    }
    if (value === this.store.text) return;
    const hadManualDraft =
      Boolean(this.store.text.trim()) &&
      !isComposerSlashMenuPrefix(this.store.text);
    this.activeDraft.setText(value, { persist: composerEdit, clearPersistedIfEmpty: true });
    this.syncWebsiteCommentsWithText(value);
    if (!composerEdit) {
      // Programmatic or palette-driven draft updates (stagePrompt, `/` selection, modal pick)
      // must never wake a sleeping computer and must revoke any pending prewarm timer.
      this.prewarm.cancel();
      return;
    }
    if (isComposerSlashMenuPrefix(value)) {
      this.prewarm.cancel();
      return;
    }
    this.prewarm.changed(!hadManualDraft, !!value.trim(), () => {
      const thread = this.store.thread;
      // Server picks the computer this send will run on.
      return threadAcceptsInput(thread.status) && !this.store.inputBusy && !this.activeRun
        ? { threadId: thread.id }
        : null;
    });
  }
  private nextWebsiteCommentNumber(): number {
    const used = new Set(
      this.store.websiteComments.map((item, index) => item.number ?? index + 1),
    );
    for (let n = 1; n <= MAX_WEBSITE_COMMENTS; n++) {
      if (!used.has(n)) return n;
    }
    return Math.min(MAX_WEBSITE_COMMENTS, this.store.websiteComments.length + 1);
  }
  private syncWebsiteCommentsWithText(text: string): void {
    if (!this.store.websiteComments.length) return;
    const presentIds = extractWebsiteCommentIds(text);
    for (const id of presentIds) {
      this.pendingWebsiteCommentInserts.delete(id);
    }
    const removed = this.store.websiteComments.filter(
      (item) => !presentIds.has(item.id) && !this.pendingWebsiteCommentInserts.has(item.id),
    );
    if (!removed.length) return;
    const removedIds = new Set(removed.map((item) => item.id));
    this.store.websiteComments = this.projectWebsiteComments(
      this.store.websiteComments.filter((item) => !removedIds.has(item.id)),
    );
    this.websitePreparation?.release(removed.map((item) => item.source));
    this.collectWebsiteCaptures();
    if (this.store.attachments.length > 0) this.activeDraft.startPendingUploads();
  }
  saveWebsiteComment(comment: WebsiteCommentDraft, snapshot?: Blob): boolean {
    if (this.disposed || !this.takesInput() || comment.source.threadId !== this.store.thread.id) return false;
    const error = websiteCommentTextError(comment.comment) || websiteCommentContextError(comment);
    if (error) { this.store.commandError = error; return false; }
    const existing = this.store.websiteComments.find(item => item.id === comment.id);
    if (!existing && this.store.websiteComments.length >= MAX_WEBSITE_COMMENTS) {
      this.store.commandError = t("agent.errors.maxWebsiteCommentsExceeded");
      return false;
    }
    if (comment.content.type === "image") {
      if (!snapshot || snapshot.type !== "image/png" || !snapshot.size) {
        this.store.commandError = t("agent.errors.invalidCommentScreenshot");
        return false;
      }
      const draftBytes = this.store.websiteComments.filter(item => item.id !== comment.id).reduce((sum, item) => sum + (item.content.type === "image" ? this.websiteCaptures.get(item.content.assetId)?.blob.size ?? 0 : 0), 0);
      const ordinaryBytes = this.store.attachments
        .filter(item => item.type === "image")
        .reduce((sum, item) => sum + (this.activeDraft.localFile(item.id)?.size ?? item.sizeBytes ?? 0), 0);
      if (draftBytes + snapshot.size + ordinaryBytes > INPUT_IMAGE_BYTES) {
        this.store.commandError = t("agent.errors.combinedImageSizeExceeded");
        return false;
      }
      const prevCapture = this.websiteCaptures.get(comment.content.assetId);
      if (prevCapture?.previewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(prevCapture.previewUrl);
      }
      const previewUrl = URL.createObjectURL(snapshot);
      this.websiteCaptures.set(comment.content.assetId, { blob: snapshot, previewUrl });
    }
    const number = existing?.number ?? comment.number ?? this.nextWebsiteCommentNumber();
    const value: WebsiteCommentDraft = {
      ...(JSON.parse(JSON.stringify(comment)) as WebsiteCommentDraft),
      number,
      comment: comment.comment.trim(),
    };
    this.store.websiteComments = this.projectWebsiteComments(existing ? this.store.websiteComments.map(item => item.id === value.id ? value : item) : [...this.store.websiteComments, value]);
    if (existing) this.websitePreparation?.release([existing.source]);
    this.collectWebsiteCaptures();
    const anchor = websiteCommentMention(value, number);
    if (existing) {
      const updated = replaceWebsiteCommentMention(this.store.text, value.id, anchor);
      if (updated.replaced) {
        this.activeDraft.setText(updated.text, { persist: false, clearPersistedIfEmpty: false });
        this.focusComposer();
      } else {
        this.pendingWebsiteCommentInserts.add(value.id);
        this.insertComposerMention(`${anchor} `);
        this.focusComposer();
      }
    } else {
      this.pendingWebsiteCommentInserts.add(value.id);
      this.insertComposerMention(`${anchor} `);
      this.focusComposer();
    }
    this.store.commandError = "";
    ++this.draftRevision;
    if (this.store.attachments.length > 0) this.activeDraft.startPendingUploads();
    return true;
  }
  removeWebsiteComment(id: string): void {
    if (this.disposed || this.store.thread.readOnlyReason) return;
    this.pendingWebsiteCommentInserts.delete(id);
    const removed = this.store.websiteComments.find(item => item.id === id);
    this.store.websiteComments = this.projectWebsiteComments(this.store.websiteComments.filter(item => item.id !== id));
    const cleaned = replaceWebsiteCommentMention(this.store.text, id, "");
    if (cleaned.replaced) {
      this.activeDraft.setText(cleaned.text.replace(/[ \t]{2,}/gu, " ").trimStart(), { persist: false, clearPersistedIfEmpty: false });
    }
    if (removed) {
      this.websitePreparation?.release([removed.source]);
      ++this.draftRevision;
    }
    this.collectWebsiteCaptures();
    if (removed && this.store.attachments.length > 0) this.activeDraft.startPendingUploads();
  }
  invalidateWebsiteComments(frameId: string, reason: string, layoutTokens?: readonly string[]): void {
    const matches = (item: WebsiteCommentDraft) => item.source.frameId === frameId && (!layoutTokens || layoutTokens.includes(item.source.layoutToken));
    // send() freezes the selection and screenshot. Only drafts follow the live page.
    this.store.websiteComments = this.projectWebsiteComments(
      this.store.websiteComments.map(item => matches(item) ? { ...item, validity: "stale" as const, error: reason } : item),
    );
  }
  private collectWebsiteCaptures(): void {
    const used = new Set([
      ...this.store.websiteComments.flatMap(item => item.content.type === "image" ? [item.content.assetId] : []),
      ...this.store.pendingInputs.flatMap(input => input.websiteComments?.flatMap(item => item.content.type === "image" ? [item.content.assetId] : []) ?? []),
      ...[...this.asideThreadMeta.values()].flatMap(draft =>
        (draft.websiteComments ?? []).flatMap(item => item.content.type === "image" ? [item.content.assetId] : []),
      ),
    ]);
    for (const [id, capture] of this.websiteCaptures) if (!used.has(id)) {
      URL.revokeObjectURL(capture.previewUrl);
      this.websiteCaptures.delete(id);
    }
  }
  private projectWebsiteComments(comments: readonly WebsiteCommentDraft[]) {
    return comments.map((item, index) => ({ ...item,
      previewUrl: item.content.type === "image" ? this.websiteCaptures.get(item.content.assetId)?.previewUrl ?? "" : "",
      anchor: websiteCommentMention(item, item.number ?? index + 1),
    }));
  }
  private draftBudgetOptions() {
    return this.store.thread.origin === "router" ? { reserveRouterEnvelope: true } : undefined;
  }
  private reportCommandError(message: string): void {
    this.store.commandError = message;
    if (message) {
      this.store.commandErrorRevision = (this.store.commandErrorRevision ?? 0) + 1;
    }
  }
  addFiles(files: File[]): void {
    if (this.disposed || this.store.thread.readOnlyReason) return;
    const result = this.activeDraft.addFiles(files);
    if (result.error) {
      this.reportCommandError(result.error);
    } else if (result.added > 0) {
      this.store.commandError = "";
    }
  }
  addResourceAttachment(input: {
    readonly name: string;
    readonly resourceId: string;
    readonly mimeType?: string;
    readonly sizeBytes?: number;
    readonly previewUrl?: string;
    readonly previewFallbackUrl?: string;
  }): boolean {
    if (this.disposed || !this.takesInput()) return false;
    return this.activeDraft.addResourceAttachment(input);
  }
  removeAttachment(id: string): void {
    if (this.disposed || this.store.thread.readOnlyReason) return;
    if (this.activeDraft.removeAttachment(id)) {
      this.store.commandError = "";
    }
  }
  reuploadAttachment(id: string): void {
    if (this.disposed || this.store.thread.readOnlyReason) return;
    const result = this.activeDraft.reupload(id);
    if (result.error) {
      this.reportCommandError(result.error);
    }
  }
  replaceAttachment(id: string, file: File): void {
    if (this.disposed || this.store.thread.readOnlyReason) return;
    const result = this.activeDraft.replace(id, file);
    if (result.error) {
      this.reportCommandError(result.error);
    } else if (result.added > 0) {
      this.store.commandError = "";
    }
  }
  adoptDraftAttachments(batch: DraftAttachmentBatch): void {
    if (this.disposed || !this.takesInput()) {
      releaseDraftAttachmentBatch(batch);
      return;
    }
    this.activeDraft.adoptBatch(batch, "append");
  }
  localAttachmentFile(id: string): File | undefined {
    if (this.disposed || !id) return undefined;
    const file = this.activeDraft.localFile(id);
    if (file) return file;
    for (const matterId of this.asideThreadMeta.keys()) {
      const asideFile = this.draftRegistry.peek(this.draftKey(matterId))?.localFile(id);
      if (asideFile) return asideFile;
    }
    for (const r of this.inputs.values()) { const f = r.files.get(id); if (f) return f; }
    return undefined;
  }
  receive(pages: PushedChangesPage[]): void {
    this.receiveObserved(observePages(pages));
  }
  private receiveObserved(pages: PushedChangesPage[]): void {
    if (this.disposed || !this.observing) return;
    const relevant = pages.filter(
      (page) => page.threadId === this.store.thread.id,
    );
    if (relevant.length === 0) return;
    // A page without conversation changes says the Thread itself moved. Between Runs that is how a queued input that
    // could not start is announced, and the page carries neither the input nor its reason.
    if (
      !this.activeRun &&
      relevant.some(page => page.changes.length === 0 &&
        (this.cursor === null || compareConversationCursors(page.throughCursor, this.cursor) > 0))
    ) void this.rereadQueue();
    if (this.cursor === null || this.syncing) {
      this.buffered.push(...relevant);
      if (this.buffered.length > 256) {
        for (const page of this.buffered) {
          this.noteRecoveryTargetVersion(page.throughCursor);
        }
        this.buffered = [];
        this.store.liveSynced = false;
        this.syncAgain = true;
      }
      return;
    }
    const hadUnprojectedCanonical = this.canonicalProjectionDirty;
    const hadPendingRecoveryTarget = this.hasPendingRecoveryCursor();
    let applied = false;
    let provedContiguousAdvance = false;
    let immediateProjection = false;
    const hasPendingInputs = this.store.pendingInputs.length > 0;
    const freshReplies: ConversationMessage[] = [];
    const completedRunIds = new Set<string>();
    const flushApplied = () => {
      if (!applied) return;
      if (immediateProjection) {
        this.projectionDeferredWhileHidden = false;
        this.projectInputs();
      } else {
        this.scheduleStreamProjection("full");
      }
      this.collectAndWarmFreshReplies(freshReplies, completedRunIds);
    };
    for (const page of relevant) {
      if (compareConversationCursors(page.throughCursor, this.cursor) <= 0)
        continue;
      if (compareConversationCursors(page.afterCursor, this.cursor) > 0) {
        this.store.liveSynced = false;
        this.noteRecoveryTargetVersion(page.throughCursor);
        flushApplied();
        void this.refresh();
        return;
      }
      const baseCursor = this.cursor;
      for (const change of page.changes) {
        if (compareConversationCursors(change.cursor, baseCursor) <= 0)
          continue;
        if (
          change.thread ||
          change.interaction ||
          (change.run && (hasPendingInputs || change.run.run.state !== "running")) ||
          change.message?.role === "user"
        ) {
          immediateProjection = true;
        }
        this.apply(change, false);
        recordAppliedChange(change, freshReplies, completedRunIds);
        applied = true;
      }
      this.cursor = page.throughCursor;
      provedContiguousAdvance = true;
      this.onCursorAdvanced();
    }
    if (
      provedContiguousAdvance &&
      !this.hasPendingRecoveryCursor() &&
      this.store.snapshotAuthoritative &&
      !this.hydratedFromDisk &&
      !this.syncing &&
      !this.syncAgain
    ) {
      if (this.store.error) {
        this.store.error = "";
      }
      if (!this.store.liveSynced) {
        if (hadUnprojectedCanonical || hadPendingRecoveryTarget) {
          immediateProjection = true;
          this.store.liveSyncRevision = (this.store.liveSyncRevision ?? 0) + 1;
        }
        this.store.liveSynced = true;
      }
    }
    flushApplied();
  }
  private scheduleStreamProjection(mode: "preview-only" | "full"): void {
    if (this.disposed || !this.observing) return;
    this.pendingStreamMode = resolveStreamProjectionMode({
      current: this.pendingStreamMode,
      requested: mode,
      canonicalDirty: this.canonicalProjectionDirty,
    });
    if (this.pendingProjectionFrame !== null) return;
    const hidden = typeof document !== "undefined" && document.hidden;
    if (hidden) {
      // Suspend high-frequency store projections while the tab is hidden;
      // canonicalMessages stays current and flushes synchronously on visibilitychange or terminal run state.
      this.projectionDeferredWhileHidden = true;
      return;
    }
    this.projectionDeferredWhileHidden = false;
    const flush = () => {
      this.pendingProjectionFrame = null;
      this.pendingProjectionKind = null;
      const pendingMode = this.pendingStreamMode;
      this.pendingStreamMode = "none";
      if (this.disposed || !this.observing) return;
      if (pendingMode === "preview-only") {
        this.flushPreviewUpdates();
      } else {
        this.projectInputs();
      }
    };
    if (typeof requestAnimationFrame === "function") {
      this.pendingProjectionKind = "raf";
      this.pendingProjectionFrame = requestAnimationFrame(flush);
    } else {
      this.pendingProjectionKind = "timeout";
      this.pendingProjectionFrame = setTimeout(flush, 50);
    }
  }
  private cancelScheduledProjection(): void {
    this.projectionDeferredWhileHidden = false;
    this.pendingStreamMode = "none";
    if (this.pendingProjectionFrame === null) return;
    if (this.pendingProjectionKind === "raf" && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.pendingProjectionFrame as number);
    } else {
      clearTimeout(this.pendingProjectionFrame as ReturnType<typeof setTimeout>);
    }
    this.pendingProjectionFrame = null;
    this.pendingProjectionKind = null;
  }
  private flushPreviewUpdates(): void {
    if (this.canonicalProjectionDirty) {
      this.dirtyPreviewMessageIds.clear();
      this.projectInputs();
      return;
    }
    if (this.focusedSlice || this.dirtyPreviewMessageIds.size === 0) {
      this.dirtyPreviewMessageIds.clear();
      return;
    }
    let aligned = true;
    for (const id of this.dirtyPreviewMessageIds) {
      const index = this.canonicalMessageIndex.get(id);
      if (
        index === undefined ||
        this.canonicalMessages[index]?.id !== id ||
        this.projectedMessages[index]?.id !== id ||
        !this.projectedMessages[index]?.preview ||
        // The first visible token inserts a row, including in dialogue-only views.
        previewChangesVisibility(this.projectedMessages[index], this.canonicalMessages[index])
      ) {
        aligned = false;
        break;
      }
    }
    if (!aligned) {
      this.dirtyPreviewMessageIds.clear();
      this.projectInputs();
      return;
    }
    for (const id of this.dirtyPreviewMessageIds) {
      const index = this.canonicalMessageIndex.get(id)!;
      this.projectedMessages[index]!.preview!.store.current = this.canonicalMessages[index]!;
    }
    this.dirtyPreviewMessageIds.clear();
  }
  private setRuns(runs: RunResult[]): void {
    this.store.runs = runs;
    if (runs.some((result) => result.run.errorClass === "FAILURE_CLASS_COMPUTER_DELETED")) this.markComputerDeleted();
    const hasActive = Boolean(this.activeRun);
    if (this.store.hasActiveRun !== hasActive) {
      this.store.hasActiveRun = hasActive;
      this.syncConvergence();
    }
    if (this.observing) {
      this.pausedWithActiveRun = false;
      this.pausedActiveRunId = null;
      this.pausedActiveRunCreatedAtMs = Number.NaN;
      this.pausedPriorRunIds.clear();
    }
  }
  private projectMessageRow(message: ConversationMessage): ConversationMessage {
    if (message.status !== "running") return message;
    const previous = this.runningRows.get(message);
    if (previous) return previous;
    // Keep the handle local to this projection. A replacement (even the same
    // ID after a checkpoint or history switch) never inherits a stale stream.
    const row = { ...message, preview: ref({ store: proxy<{ current?: ConversationMessage }>({}) }) };
    this.runningRows.set(message, row);
    return row;
  }
  private reconcileStoreMessages(nextMessages: readonly ConversationMessage[]): void {
    const result = reconcileProjectedMessages({
      target: this.store.messages,
      replaceTarget: (next) => {
        this.store.messages = next;
      },
      prevProjected: this.projectedMessages,
      nextMessages: nextMessages.map((message) => this.projectMessageRow(message)),
    });
    this.projectedMessages = result.projected;
  }
  /**
   * Applies a transient byte range of a running item. A range whose message or earlier
   * bytes have not arrived waits for the item's next durable change: the Agent records a
   * running item at least every few seconds and that change carries the latest preview,
   * so a lost or early range never needs a page read of its own.
   */
  receivePreview(delta: ConversationDeltaHint): void {
    if (this.disposed || !this.observing || delta.threadId !== this.store.thread.id) return;
    const outcome = this.applyPreview(delta);
    if (outcome === "wait") {
      this.holdPreview(delta);
      return;
    }
    if (outcome === "applied") {
      this.drainPreview(delta.messageId);
      this.dirtyPreviewMessageIds.add(delta.messageId);
      this.scheduleStreamProjection("preview-only");
    }
  }

  private applyPreview(delta: ConversationDeltaHint): "applied" | "stale" | "wait" {
    const index = this.canonicalMessageIndex.get(delta.messageId);
    const message = index === undefined ? undefined : this.canonicalMessages[index];
    if (!message || index === undefined) return "wait";
    if (message.runId !== delta.runId || message.status !== "running") return "stale";
    const before = previewTextOf(message, delta.kind);
    if (before === null) return "stale";
    const shown = this.previewBytes.get(message.id) ?? PREVIEW_UTF8.encode(before).length;
    const bytes = PREVIEW_UTF8.encode(delta.text);
    const end = delta.offset + bytes.length;
    if (end <= shown) return "stale";
    if (delta.offset > shown) return "wait";
    let suffix = delta.text;
    if (delta.offset < shown) {
      try {
        suffix = PREVIEW_UTF8_STRICT.decode(bytes.subarray(shown - delta.offset));
      } catch {
        // The shown text ends inside this range's character: it is not the streamed text.
        return "wait";
      }
    }
    const next = appendPreview(message, delta.kind, suffix);
    if (!next) return "stale";
    this.canonicalMessages[index] = next.updated;
    this.previewBytes.set(message.id, end);
    return "applied";
  }

  private holdPreview(delta: ConversationDeltaHint): void {
    let held = this.previewWaiting.get(delta.messageId);
    if (!held) {
      held = [];
      this.previewWaiting.set(delta.messageId, held);
      // Items hidden from this view never arrive; keep only the latest few.
      if (this.previewWaiting.size > PREVIEW_WAIT_ITEMS) {
        this.previewWaiting.delete(this.previewWaiting.keys().next().value!);
      }
    }
    held.push(delta);
    // The oldest ranges are the first a durable change covers.
    if (held.length > PREVIEW_WAIT_LIMIT) held.shift();
  }

  private drainPreview(messageId: string): void {
    const held = this.previewWaiting.get(messageId);
    if (!held) return;
    held.sort((a, b) => a.offset - b.offset);
    const still = held.filter((delta) => this.applyPreview(delta) === "wait");
    if (still.length === 0) this.previewWaiting.delete(messageId);
    else this.previewWaiting.set(messageId, still);
  }

  private setCanonicalMessages(messages: ConversationMessage[]): void {
    const shown = new Map<string, ConversationMessage>();
    for (const message of messages) {
      if (message.status !== "running") continue;
      const index = this.canonicalMessageIndex.get(message.id);
      const current = index === undefined ? undefined : this.canonicalMessages[index];
      if (current?.id === message.id) shown.set(message.id, current);
    }
    this.previewBytes.clear();
    this.canonicalMessages = messages.map((message) => keepLongerPreview(message, shown.get(message.id)));
    this.canonicalMessageIndex.clear();
    let maxOrdinal = 0;
    for (let i = 0; i < this.canonicalMessages.length; i += 1) {
      const msg = this.canonicalMessages[i]!;
      this.canonicalMessageIndex.set(msg.id, i);
      const ordinal = Number(msg.ordinal);
      if (Number.isFinite(ordinal) && ordinal > maxOrdinal) {
        maxOrdinal = ordinal;
      }
    }
    this.maxCanonicalOrdinal = maxOrdinal;
    this.recordChoiceAnswerEvidence(this.canonicalMessages);
    for (const id of [...this.previewWaiting.keys()]) this.drainPreview(id);
  }
  private noteChangedHistory({ message, run }: { message?: ConversationMessage; run?: RunResult }): void {
    const { messages, runs } = this.changedHistory;
    if (!this.store.loadingOlder && !this.olderPrefetchRequest && this.prefetchedPages.length === 0) {
      messages.clear();
      runs.clear();
      return;
    }
    if (message) messages.set(message.id, message);
    if (run) runs.set(run.run.id, run);
  }
  private withChangedHistory(page: BufferedOlderPage): BufferedOlderPage {
    const { messages, runs } = this.changedHistory;
    const latest = {
      ...page,
      // The page may also be the newer one, read before the push of its change arrives.
      messages: page.messages.map((read) => {
        const changed = messages.get(read.id);
        return changed && compareThreadVersion(changed.version, read.version) !== -1 ? changed : read;
      }),
      runs: page.runs.map((read) => runs.get(read.run.id) ?? read),
    };
    for (const { id } of page.messages) messages.delete(id);
    for (const { run } of page.runs) runs.delete(run.id);
    return latest;
  }
  private upsertCanonicalMessage(message: ConversationMessage): void {
    this.previewBytes.delete(message.id);
    const i = this.canonicalMessageIndex.get(message.id);
    const existing = i !== undefined && this.canonicalMessages[i]?.id === message.id ? this.canonicalMessages[i] : undefined;
    if (!existing && this.earlyRoundsDropped && Number(message.ordinal) < Number(this.canonicalMessages[0]?.ordinal)) {
      this.previewWaiting.delete(message.id);
      this.recordChoiceAnswerEvidence([message]);
      this.noteChangedHistory({ message });
      return;
    }
    const prevOrdinal = existing?.ordinal;
    if (existing) {
      this.canonicalMessages[i!] = keepLongerPreview(message, existing);
      if (prevOrdinal !== message.ordinal) {
        this.canonicalMessages.sort((a, b) => Number(a.ordinal) - Number(b.ordinal));
        this.canonicalMessageIndex.clear();
        this.canonicalMessages.forEach((m, idx) => this.canonicalMessageIndex.set(m.id, idx));
      }
    } else {
      this.canonicalMessageIndex.set(message.id, this.canonicalMessages.length);
      this.canonicalMessages.push(message);
      this.liveMessagesSinceTrim += 1;
    }
    this.maxCanonicalOrdinal = advanceMaxCanonicalOrdinal(
      this.maxCanonicalOrdinal,
      prevOrdinal,
      message.ordinal,
      this.canonicalMessages,
    );
    this.recordChoiceAnswerEvidence([message]);
    this.drainPreview(message.id);
  }
  /** Runs older than this one were let go with their messages. */
  private firstHeldRunOrder(): bigint | null {
    const runId = this.canonicalMessages.find((message) => message.runId)?.runId;
    return runOrderOf(this.store.runs.find(({ run }) => run.id === runId)?.run);
  }
  private upsertRun(result: RunResult): void {
    const runs = this.store.runs;
    const order = runOrderOf(result.run);
    const firstOrder = this.firstHeldRunOrder();
    if (
      !this.earlyRoundsDropped || order === null || firstOrder === null || order >= firstOrder ||
      runs.some((item) => item.run.id === result.run.id)
    ) {
      this.setRuns(upsert(runs, result, (item) => item.run.id));
      return;
    }
    // A Run let go with its messages. Appending it would make it the latest Run.
    if (!isRunning(result.run) && !this.canonicalMessages.some((message) => message.runId === result.run.id)) {
      this.noteChangedHistory({ run: result });
      return;
    }
    const at = runs.findIndex((item) => (runOrderOf(item.run) ?? order) > order);
    this.setRuns(at < 0 ? [...runs, result] : [...runs.slice(0, at), result, ...runs.slice(at)]);
  }
  private apply(change: ConversationChange, project = true): void {
    if (change.thread) {
      this.updateThread(change.thread);
      this.onThreadEntity(this.store.thread);
    }
    if (change.message) this.upsertCanonicalMessage(change.message);
    if (change.run) {
      const { id, state } = change.run.run;
      if (SETTLED_REPLY_RUN_STATES.has(state)) {
        const previous = this.store.runs.find((item) => item.run.id === id);
        if (!previous || !SETTLED_REPLY_RUN_STATES.has(previous.run.state)) {
          this.runOutputs.refreshIfWatched(change.threadId, id);
          // Only the queue tells whether a failed Run gave its message back.
          if (state === "failed") void this.refresh();
        }
      }
      this.runsDirty = true;
      this.upsertRun(change.run);
    }
    if (change.interaction)
      this.store.interactions = upsert(
        this.store.interactions,
        change.interaction,
        (item) => item.id,
      );
    if (project) {
      this.projectInputs();
    } else {
      this.canonicalProjectionDirty = true;
      if (this.pendingStreamMode === "preview-only") {
        this.pendingStreamMode = "full";
      }
    }
  }
  private baseline(
    snapshot: ConversationSnapshot,
    viewMode: ConversationViewMode,
    options?: { readonly replaceCanonical?: boolean },
  ): void {
    const snapshotCursor = snapshot.changeCursor;
    if (
      (snapshotCursor !== "0" && normalizeThreadVersion(snapshotCursor) === null) ||
      snapshot.thread.id !== this.store.thread.id
    ) {
      throw new Error(t("agent.errors.snapshotInvalid"));
    }
    // Before the messages: what counts as unread is decided when they appear.
    threadReadHighWaterStore.mergeServerOrdinal(snapshot.thread.id, snapshot.readOrdinal);
    this.hydratedFromDisk = false;
    this.store.snapshotAuthoritative = true;
    this.updateThread(snapshot.thread);
    this.onThreadEntity(this.store.thread);
    this.loadedViewMode = viewMode;
    this.earlyRoundsDropped = false;
    this.liveMessagesSinceTrim = 0;
    const snapStart =
      parsePositiveOrdinal(snapshot.windowStartOrdinal) ??
      (snapshot.windowStartOrdinal === undefined && snapshot.hasMore
        ? parsePositiveOrdinal(snapshot.messages[0]?.ordinal)
        : null);
    const prevLiveStart = this.liveWindowStartOrdinal;
    const prevMaxOrdinal = parsePositiveOrdinal(this.canonicalMessages.at(-1)?.ordinal);
    // On cursor-discontinuity recovery for the same viewMode, preserve earlier
    // loaded pages (from older() or joinLive()) that connect cleanly to the new
    // baseline so an in-flight resync never wipes the reader's position.
    const preserveEarlier =
      !options?.replaceCanonical &&
      !this.focusedSlice &&
      this.canonicalViewMode === viewMode &&
      snapshot.hasMore &&
      prevLiveStart !== null &&
      snapStart !== null &&
      prevMaxOrdinal !== null &&
      compareOrdinals(prevLiveStart, snapStart) < 0 &&
      compareOrdinals(prevMaxOrdinal, snapStart) >= 0 &&
      // A Run still active here that the snapshot no longer has ended meanwhile;
      // keeping its page would keep it running on screen.
      !this.store.runs.some(({ run }) =>
        isActiveRunState(run.state) && !snapshot.runs.some((result) => result.run.id === run.id));
    const observedAt = performance.now();
    this.runsDirty = true;
    const previouslySettled = new Set(this.store.runs
      .filter(({ run }) => SETTLED_REPLY_RUN_STATES.has(run.state))
      .map(({ run }) => run.id));
    for (const { run } of snapshot.runs) {
      if (!previouslySettled.has(run.id) && SETTLED_REPLY_RUN_STATES.has(run.state)) {
        this.runOutputs.refreshIfWatched(snapshot.thread.id, run.id);
      }
    }
    const snapshotRuns = snapshot.runs.map((result) => observeRun(result, observedAt));
    if (options?.replaceCanonical) this.loadedStepRunIds.clear();
    const heldSteps = this.canonicalMessages.filter((message) => this.loadedStepRunIds.has(message.runId));
    const snapshotMessages = mergeByOrdinal(snapshot.messages, heldSteps.filter((message) =>
      snapshot.omittedStepRunIds?.includes(message.runId)));
    this.markStepsOmitted(snapshot.omittedStepRunIds?.filter((id) => !this.loadedStepRunIds.has(id)));
    if (preserveEarlier) {
      const keptEarlierMessages = this.canonicalMessages.filter(
        (m) => compareOrdinals(m.ordinal, snapStart) < 0,
      );
      const keptRunIds = new Set(keptEarlierMessages.map((m) => m.runId).filter(Boolean));
      const keptEarlierRuns = this.store.runs.filter((r) => keptRunIds.has(r.run.id));
      const keptEarlierInteractions = this.store.interactions.filter((ix) => keptRunIds.has(ix.runId));
      this.setCanonicalMessages(mergeByOrdinal(snapshotMessages, keptEarlierMessages));
      this.setRuns(mergeRunsByOrder(snapshotRuns, keptEarlierRuns));
      this.store.interactions = prependOlder(snapshot.interactions, keptEarlierInteractions, (item) => item.id);
    } else {
      this.setCanonicalMessages(snapshotMessages);
      this.setRuns(snapshotRuns);
      this.store.interactions = snapshot.interactions;
    }
    this.canonicalViewMode = viewMode;
    this.projectInputs();
    const advanced = this.cursor === null || compareConversationCursors(snapshotCursor, this.cursor) > 0;
    this.cursor = snapshotCursor;
    // Reading the same state again is no progress: it must not restart the backoff.
    if (advanced) this.onCursorAdvanced();
    if (preserveEarlier) {
      this.liveWindowStartOrdinal = prevLiveStart;
      if (snapshot.nextHistoryCursor && snapshot.messages[0]) {
        const snapBoundaryId = snapshot.messages[0].id;
        if (!this.historyPageBoundaries.some((b) => b.firstMessageId === snapBoundaryId)) {
          this.historyPageBoundaries.push({
            firstMessageId: snapBoundaryId,
            historyCursor: snapshot.nextHistoryCursor,
            windowStartOrdinal: snapStart,
          });
        }
      }
    } else {
      this.liveWindowStartOrdinal = snapStart;
      if (!this.focusedSlice) {
        this.historyHeadGeneration += 1;
        this.clearOlderPrefetch();
        this.historyCursor = snapshot.nextHistoryCursor;
        this.store.hasMore = snapshot.hasMore;
        this.store.olderError = "";
      } else {
        this.focusedSlice.liveHistoryWindow = { cursor: snapshot.nextHistoryCursor, hasMore: snapshot.hasMore };
      }
      this.historyPageBoundaries =
        snapshot.hasMore && snapshot.nextHistoryCursor && snapshot.messages[0]
          ? [{
              firstMessageId: snapshot.messages[0].id,
              historyCursor: snapshot.nextHistoryCursor,
              ...(snapStart !== null ? { windowStartOrdinal: snapStart } : {}),
            }]
          : [];
    }
    if (this.accountId && viewMode === "outline") {
      const compactMessages =
        snapshot.messages.length > MAX_CACHED_SNAPSHOT_MESSAGES
          ? snapshot.messages.slice(-MAX_CACHED_SNAPSHOT_MESSAGES)
          : snapshot.messages;
      const keptRunIds = new Set(compactMessages.map((m) => m.runId).filter(Boolean));
      const compactRuns = snapshot.runs.filter(
        (item) => !item.run.id || keptRunIds.has(item.run.id),
      );
      writeLocalReadCache<ConversationSnapshot>(
        this.accountId,
        "thread",
        this.store.thread.id,
        {
          ...snapshot,
          messages: compactMessages,
          runs: compactRuns,
        },
        600,
      );
    }
    if (this.observing && snapshot.messages.length > 0) {
      this.pageResourcePreloader.warmPage({
        pageKey: `baseline:${viewMode}:${snapshot.changeCursor}`,
        threadId: this.store.thread.id,
        messages: snapshot.messages,
        parentSignal: this.readSignal,
        priority: "visible",
      });
      this.warmRecentTailAssistantReply(snapshot.messages);
    }
    if (snapshot.hasMore && viewMode === "outline" && this.observing) {
      this.scheduleIdleOlderPrefetch();
    }
  }
  recoverInitialConnection(): void {
    if (this.disposed || !this.observing || !this.readChangesBeforeRealtime) return;
    this.store.liveSynced = false;
    void this.refreshInternal(undefined, true);
  }
  private refreshInternal(
    awaitMinGeneration?: number,
    fromCursor = false,
    wasWorkPoll = this.hasBusyConvergenceWork(),
  ): Promise<{ readonly generation: number; readonly ok: boolean }> {
    if (this.disposed || !this.observing) {
      return Promise.resolve({ generation: this.syncGeneration, ok: false });
    }
    if (this.realtimeReady()) this.readChangesBeforeRealtime = false;
    if (this.syncing) {
      if (
        awaitMinGeneration === undefined ||
        this.syncingGeneration < awaitMinGeneration
      ) {
        this.syncAgain = true;
      }
      return this.syncing;
    }
    const snapshotRequest = this.snapshotRequest;
    this.snapshotRequest = null;
    const observation = this.observation;
    const generation = ++this.syncGeneration;
    this.syncingGeneration = generation;
    const cursorBefore = this.cursor;
    let syncOk = false;
    let settleAttempts: ReadonlyMap<string, number> | null = null;
    const isCurrent = () =>
      !this.disposed &&
      observation === this.observation &&
      !observation.signal.aborted;
    const run = this.synchronize(observation, fromCursor, snapshotRequest)
      .then((attempts) => {
        if (attempts === null && snapshotRequest) this.requestSnapshot(snapshotRequest);
        const ok = isCurrent();
        syncOk = ok;
        if (ok) settleAttempts = attempts;
        return { generation, ok };
      })
      .catch((error) => {
        // The convergence loop retries the snapshot from the cursor held so far.
        if (snapshotRequest) this.requestSnapshot(snapshotRequest);
        if (isCurrent()) {
          this.store.error = errorMessage(error);
          if (this.cursor === null) this.store.phase = "error";
          // Without a connection the reconnect reads again; until then only the deadline ends the catch-up.
          if (this.store.catchUp && !this.syncAgain && this.realtimeReady()) this.endCatchUp("failed");
        }
        return { generation, ok: false };
      })
      .finally(() => {
        this.syncing = null;
        if (this.disposed) return;
        if (observation !== this.observation) {
          if (this.syncAgain && this.observing) {
            this.syncAgain = false;
            void this.refreshInternal();
          }
          return;
        }
        const buffered = this.buffered;
        this.buffered = [];
        this.receiveObserved(buffered);
        if (settleAttempts?.size && !this.syncing && !this.syncAgain) {
          this.#settleUnconfirmed(settleAttempts);
        }
        const cursorAdvanced =
          this.cursor !== null &&
          (cursorBefore === null || compareConversationCursors(this.cursor, cursorBefore) > 0);
        const outcome = this.convergence.onSyncFinished({
          ok: syncOk,
          cursorAdvanced,
          wasWorkPoll,
        });
        if (outcome.sustainedFailure && this.realtimeReady() && !this.syncAgain) {
          this.endCatchUp("failed");
        }
        if (this.syncAgain) {
          this.syncAgain = false;
          void this.refreshInternal();
        } else {
          this.syncConvergence();
        }
      });
    this.syncing = run;
    return run;
  }
  private requestSnapshot(mode: "preserve" | "replace"): void {
    if (this.snapshotRequest !== "replace") this.snapshotRequest = mode;
  }
  refresh(): Promise<void> {
    return this.refreshInternal().then(() => undefined);
  }
  private hasLiveDelivery(): boolean {
    return (
      this.realtimeReady() &&
      !this.leaseRequest &&
      !this.leaseRecoveryRequired &&
      this.leaseRemainingMs() > LIVE_DEMAND_RECOVERY_MARGIN_MS
    );
  }
  private leaseRemainingMs(): number {
    return this.leaseIssuedWall > 0 && this.leaseIssuedMono !== null && this.leaseTtlMs > 0
      ? this.leaseTtlMs - Math.max(monotonicNowMs() - this.leaseIssuedMono, Date.now() - this.leaseIssuedWall)
      : 0;
  }
  private hasBusyConvergenceWork(): boolean {
    return (
      this.store.hasActiveRun ||
      this.store.preparingInputId !== null ||
      this.store.startingRun !== null ||
      this.store.sendReconciling ||
      this.store.queuedInputs.some((queued) => !queued.canRetry && !queued.failureDetail)
    );
  }
  private convergenceEvidence(): ConvergenceEvidence {
    const hasUnblockedQueued = this.store.queuedInputs.some(
      (queued) => !queued.canRetry && !queued.failureDetail,
    );
    const hasTransientWork =
      this.store.preparingInputId !== null ||
      this.store.startingRun !== null ||
      this.store.sendReconciling ||
      (!this.store.hasActiveRun && hasUnblockedQueued) ||
      this.snapshotRequest !== null ||
      (this.cursor !== null && !this.store.liveSynced);
    return {
      observing: this.observing && !this.disposed,
      hasCursor: this.cursor !== null,
      hidden: typeof document !== "undefined" && document.hidden,
      syncing: this.syncing !== null,
      hasVersionGap: this.hasPendingRecoveryCursor(),
      hasTransientWork,
      hasActiveRun: this.store.hasActiveRun,
    };
  }
  private syncConvergence(): void {
    if (this.disposed) return;
    this.convergence.sync();
  }
  private pendingRecoveryTargetCursor(): string | null {
    if (this.cursor === null || this.recoveryTargetCursor === null) return null;
    return compareConversationCursors(this.cursor, this.recoveryTargetCursor) < 0
      ? this.recoveryTargetCursor
      : null;
  }
  private hasPendingRecoveryCursor(): boolean {
    return this.pendingRecoveryTargetCursor() !== null;
  }
  noteRecoveryTargetVersion(version: string | undefined): boolean {
    const normalized = normalizeThreadVersion(version);
    if (this.disposed || !normalized) return false;
    if (
      this.cursor !== null &&
      compareConversationCursors(normalized, this.cursor) <= 0
    ) {
      return false;
    }
    if (
      this.recoveryTargetCursor &&
      compareConversationCursors(normalized, this.recoveryTargetCursor) <= 0
    ) {
      return false;
    }
    this.recoveryTargetCursor = normalized;
    return true;
  }
  /**
   * Observes a server-known Thread version (e.g. from `dokod.thread.changed`).
   * Arms the unified convergence loop at a short grace delay so normal
   * `conversation.changed` pushes cancel it with zero extra HTTP reads, while
   * dropped tail pushes self-heal via HTTP without giving up or storming.
   */
  observeServerVersion(version: string | undefined): void {
    const normalized = normalizeThreadVersion(version);
    if (this.disposed || !this.observing || !normalized) return;
    const isHigher = this.noteRecoveryTargetVersion(normalized);
    if (this.cursor === null) return;
    if (compareConversationCursors(normalized, this.cursor) <= 0) return;
    if (isHigher) {
      this.convergence.onNewHigherTarget();
    }
    this.syncConvergence();
  }
  private onCursorAdvanced(): void {
    if (
      this.recoveryTargetCursor &&
      this.cursor !== null &&
      compareConversationCursors(this.cursor, this.recoveryTargetCursor) >= 0
    ) {
      this.recoveryTargetCursor = null;
    }
    this.lastContradictionSnapshotKey = null;
    this.convergence.onProgress();
    this.syncConvergence();
  }
  /** Reports the recovery reads that follow as a catch-up; it never starts a read itself. */
  beginCatchUp(): void {
    if (this.disposed || !this.observing) return;
    this.endCatchUp();
    this.store.catchUp = "syncing";
    this.catchUpTimer = setTimeout(() => this.endCatchUp("failed"), CATCH_UP_DEADLINE_MS);
  }
  private endCatchUp(outcome?: "failed"): void {
    if (this.catchUpTimer !== null) clearTimeout(this.catchUpTimer);
    this.catchUpTimer = null;
    this.store.catchUp = outcome;
  }
  retryCatchUp(): void {
    if (this.disposed) return;
    this.beginCatchUp();
    this.requestSnapshot("replace");
    this.lastContradictionSnapshotKey = null;
    this.convergence.onForeground();
    this.onForceReconnect?.();
    this.refreshLiveDemandIfStale(true);
    void this.refresh();
  }
  recoverAfterForegroundOrGap(): void {
    if (this.disposed || !this.observing) return;
    this.store.liveSynced = false;
    this.convergence.onForeground();
    this.refreshLiveDemandIfStale(true);
    void this.refresh();
  }
  /**
   * Keeps buffered socket pages that cleanly continue from `snapshotCursor`.
   * Returns false when the buffered sequence cannot be proven contiguous, so
   * the caller falls back to canonical `/v1/threads/{id}/conversation/changes`.
   */
  private retainContiguousBuffer(snapshotCursor: string): boolean {
    if (this.buffered.length === 0) return true;
    const remaining = this.buffered.filter(
      (page) => compareConversationCursors(page.throughCursor, snapshotCursor) > 0,
    );
    let expected = snapshotCursor;
    for (const page of remaining) {
      if (compareConversationCursors(page.afterCursor, expected) > 0) {
        return false;
      }
      if (compareConversationCursors(page.throughCursor, expected) > 0) {
        expected = page.throughCursor;
      }
    }
    this.buffered = remaining;
    return true;
  }
  /** Reads the queue alone; a failure is left to the next synchronization. */
  private async rereadQueue(): Promise<void> {
    if (this.queueReading) {
      this.queueReadAgain = true;
      return;
    }
    const observation = this.observation;
    this.queueReading = true;
    try {
      do {
        this.queueReadAgain = false;
        const queued = await this.readAllQueuedInputs(observation.signal, []);
        if (this.disposed || !this.observing || observation !== this.observation || observation.signal.aborted) return;
        for (const queuedInput of queued) this.acceptQueuedInput(queuedInput);
        this.projectInputs();
      } while (this.queueReadAgain);
    } catch {
      // The next synchronization reads the queue again.
    } finally {
      this.queueReading = false;
    }
  }
  private async readAllQueuedInputs(
    signal: AbortSignal,
    recoveryInputIds: readonly string[],
  ): Promise<QueuedInput[]> {
    const queued: QueuedInput[] = [];
    let preparationAfter: string | undefined;
    const preparationPages = new Set<string>();
    do {
      const reply = await withTimeoutAbort(
        (pageSignal) =>
          this.port.queuedInputs(
            this.store.thread.id,
            preparationAfter,
            pageSignal,
            recoveryInputIds,
          ),
        signal,
        SYNC_CHANGES_TIMEOUT_MS,
        t("agent.errors.changesPaginationStalled"),
      );
      if (signal.aborted || this.disposed) return queued;
      queued.push(...reply.queuedInputs);
      preparationAfter = reply.nextAfter || undefined;
      if (preparationAfter && preparationPages.has(preparationAfter))
        throw new Error(t("agent.errors.queuedPaginationStalled"));
      if (preparationAfter) preparationPages.add(preparationAfter);
    } while (preparationAfter);
    return queued;
  }
  private snapshotOptions(viewMode: ConversationViewMode, pageSizeOverride?: number) {
    const defaultSize = viewMode === "dialogue" ? INITIAL_DIALOGUE_PAGE_SIZE : INITIAL_OUTLINE_READ.pageSize;
    const pageSize =
      pageSizeOverride !== undefined && Number.isFinite(pageSizeOverride)
        ? Math.max(1, Math.min(200, Math.round(pageSizeOverride)))
        : defaultSize;
    return { ...INITIAL_OUTLINE_READ, viewMode, pageSize };
  }
  private async applyChangesSince(
    afterCursor: string,
    signal: AbortSignal,
    active: () => boolean,
  ): Promise<void> {
    this.readChangesBeforeRealtime = !this.realtimeReady();
    let cursor = afterCursor;
    const freshReplies: ConversationMessage[] = [];
    const completedRunIds = new Set<string>();
    for (;;) {
      const reply = await withTimeoutAbort(
        (pageSignal) => this.port.changes(this.store.thread.id, cursor, pageSignal),
        signal,
        SYNC_CHANGES_TIMEOUT_MS,
        t("agent.errors.changesPaginationStalled"),
      );
      if (!active()) return;
      // Before the messages, as in baseline().
      threadReadHighWaterStore.mergeServerOrdinal(this.store.thread.id, reply.readOrdinal);
      const baseCursor = this.cursor!;
      if (compareConversationCursors(reply.afterCursor, baseCursor) > 0) {
        throw new ConversationCursorDiscontinuityError(t("agent.errors.changesDiscontinuous"));
      }
      let pageHasRunChange = false;
      for (const change of observeChanges(reply.changes)) {
        if (compareConversationCursors(change.cursor, baseCursor) <= 0)
          continue;
        this.apply(change, false);
        if (change.run) pageHasRunChange = true;
        recordAppliedChange(change, freshReplies, completedRunIds);
      }
      if (compareConversationCursors(reply.throughCursor, baseCursor) > 0) {
        this.cursor = reply.throughCursor;
        this.onCursorAdvanced();
      }
      // Commit Run lifecycle transitions as soon as a complete cursor page lands,
      // so a later page or sibling read failure never leaves store.runs and
      // projected view state (conversationRuns / startingRun / preparingInputId) out of sync.
      if (pageHasRunChange && this.canonicalProjectionDirty && active()) {
        this.projectInputs();
      }
      if (!reply.hasMore) break;
      if (compareConversationCursors(reply.throughCursor, cursor) <= 0) {
        throw new Error(t("agent.errors.changesPaginationStalled"));
      }
      // Record that at least one further cursor exists so if a subsequent page fails
      // after a terminal Run on this page, bounded version catch-up still recovers the tail.
      try {
        this.noteRecoveryTargetVersion(String(BigInt(reply.throughCursor) + 1n));
      } catch {
        // Ignore non-numeric cursors.
      }
      cursor = reply.throughCursor;
    }
    if (this.observing) {
      this.collectAndWarmFreshReplies(freshReplies, completedRunIds);
    }
  }
  private async synchronize(
    observation: AbortController,
    fromCursor: boolean,
    snapshotRequest: "preserve" | "replace" | null,
  ): Promise<ReadonlyMap<string, number> | null> {
    try {
      return await this.synchronizeOnce(observation, fromCursor, snapshotRequest);
    } catch (error) {
      if (
        !(error instanceof ConversationCursorDiscontinuityError) ||
        this.disposed ||
        !this.observing ||
        observation !== this.observation ||
        observation.signal.aborted
      ) {
        throw error;
      }
      this.buffered = [];
      this.store.liveSynced = false;
      // Stays requested when this read fails, so the convergence loop retries it.
      this.requestSnapshot("preserve");
      const attempts = await this.synchronizeOnce(observation, false, "preserve");
      if (attempts && this.snapshotRequest === "preserve") this.snapshotRequest = null;
      return attempts;
    }
  }
  private async synchronizeOnce(
    observation: AbortController,
    fromCursor: boolean,
    snapshotRequest: "preserve" | "replace" | null,
  ): Promise<ReadonlyMap<string, number> | null> {
    const syncAbort = new AbortController();
    const { signal, dispose: disposeSyncSignal } = combineAbortSignals([
      this.readSignal,
      syncAbort.signal,
    ]);
    const active = () =>
      !this.disposed &&
      this.observing &&
      observation === this.observation &&
      !signal.aborted;
    const snapshotCleanups: Array<() => void> = [];
    try {
      const recoveryAttempts = new Map<string, number>();
      const acceptedBefore = this.store.pendingInputs
        .filter((input) => input.status === "accepted")
        .map((input) => input.id);
      for (const input of this.store.pendingInputs) {
        if (input.queuedInput || input.status === "unconfirmed") {
          recoveryAttempts.set(input.id, this.inputs.get(input.id)?.attempt ?? 0);
        }
      }
      const requestedViewMode = this.viewMode;
      const needsSnapshot =
        snapshotRequest !== null ||
        this.cursor === null ||
        (requestedViewMode === "outline" && this.loadedViewMode !== "outline");
      const cursorOnly =
        fromCursor && !needsSnapshot && recoveryAttempts.size === 0 && !this.store.error;
      // Archival changes control authority without creating conversation events, so the
      // Thread is re-read even when the cursor is current, except right after open(),
      // the first read, or when a full conversation snapshot already carries the Thread.
      const reuseThread = cursorOnly || this.threadCurrent || needsSnapshot;
      const sequence = nextThreadRequestSequence();
      const reading = reuseThread
        ? Promise.resolve(this.store.thread)
        : withTimeoutAbort(
            (reqSignal) => this.port.thread(this.store.thread.id, reqSignal),
            signal,
            SYNC_CHANGES_TIMEOUT_MS,
            t("agent.errors.changesPaginationStalled"),
          ).then((fetched) => {
            if (active()) this.noteRecoveryTargetVersion(fetched.version);
            return fetched;
          });
      void reading.catch(() => {});
      this.threadCurrent = false;
      // When no unconfirmed input needs post-catch-up reconciliation, read queued
      // inputs in parallel with the thread/snapshot reads instead of serially after.
      const parallelQueued =
        recoveryAttempts.size || cursorOnly ? null : this.readAllQueuedInputs(signal, []);
      void parallelQueued?.catch(() => {});
      // Start the conversation snapshot in parallel with live-demand registration
      // (never block first-paint snapshot behind the live-demand RTT). If the
      // socket/demand was not already active before snapshot, the catch-up changes
      // pass reconciles any gap once live-demand settles.
      let liveBeforeSnapshot = false;
      let snapshotFromPrefetch = false;
      let snapshotPromise: Promise<ConversationSnapshot | null>;
      let liveBeforeChanges = false;
      let parallelChangesPromise: Promise<void> | null = null;
      if (needsSnapshot) {
        const inflightPrefetch = this.pendingPrefetch;
        this.pendingPrefetch = null;
        liveBeforeSnapshot = this.hasLiveDelivery();
        const readSnapshot = () => {
          const snapshotDeadline = new AbortController();
          const combined = combineAbortSignals([signal, snapshotDeadline.signal]);
          const timer = setTimeout(
            () => snapshotDeadline.abort(new Error(t("agent.errors.changesPaginationStalled"))),
            SYNC_SNAPSHOT_TIMEOUT_MS,
          );
          snapshotCleanups.push(() => {
            clearTimeout(timer);
            combined.dispose();
          });
          return this.reader.snapshot(
            this.store.thread.id,
            undefined,
            combined.signal,
            this.snapshotOptions(requestedViewMode),
          );
        };
        snapshotPromise = inflightPrefetch
          ? inflightPrefetch.then((prefetched) => {
              if (prefetched?.thread?.id === this.store.thread.id && prefetched.changeCursor) {
                snapshotFromPrefetch = true;
                return prefetched;
              }
              return active() ? readSnapshot() : null;
            })
          : readSnapshot();
      } else {
        this.pendingPrefetch = null;
        snapshotPromise = Promise.resolve(null);
        // Returning to a retained thread: start `changes?afterCursor=` immediately
        // in parallel with `retainLive()` and `GetThread` instead of waiting a full
        // serial RTT for live-demand registration.
        liveBeforeChanges = this.hasLiveDelivery();
        parallelChangesPromise = this.applyChangesSince(this.cursor!, signal, active);
        void parallelChangesPromise.catch(() => {});
      }
      // Wait for an in-flight parallel changes pass (bounded by SYNC_CHANGES_TIMEOUT_MS)
      // even when GetThread rejects first, so transient Thread metadata errors never
      // abort a healthy event stream catch-up.
      const settled = await Promise.allSettled([
        reading,
        snapshotPromise,
        ...(parallelChangesPromise ? [parallelChangesPromise] : []),
      ]);
      const readingResult = settled[0] as PromiseSettledResult<Thread>;
      const snapshotResult = settled[1] as PromiseSettledResult<ConversationSnapshot | null>;
      const parallelChangesResult = settled[2] as PromiseSettledResult<void> | undefined;
      if (parallelChangesResult?.status === "rejected") throw parallelChangesResult.reason;
      if (readingResult.status === "rejected") throw readingResult.reason;
      if (snapshotResult.status === "rejected") throw snapshotResult.reason;
      const current = readingResult.value;
      const snapshot = snapshotResult.value;
      if (!active()) return null;
      if (current.id !== this.store.thread.id) throw new Error(t("agent.errors.threadIdentityMismatch"));
      this.updateThread(current);
      if (!reuseThread) {
        this.publishThreadConfirmation(this.store.thread, sequence);
        this.onThreadRead(this.store.thread, current);
      }
      let skipChanges = false;
      let leaseJoinTimedOut = false;
      if (snapshot) {
        this.baseline(snapshot, requestedViewMode, { replaceCanonical: snapshotRequest === "replace" });
        this.publishThreadConfirmation(this.store.thread, sequence);
        this.store.phase = "ready";
        // Wait briefly for an in-flight live-demand started in parallel with snapshot
        // so normal opens avoid two serial changes RTTs, without letting a hung demand
        // wedge synchronization or buffer terminal WS events.
        if (!liveBeforeSnapshot && this.leaseRequest) {
          const joined = await this.waitForLeaseJoin(this.leaseRequest, signal);
          if (!joined) leaseJoinTimedOut = true;
          if (!active()) return null;
        }
        skipChanges =
          this.hasLiveDelivery() &&
          !this.syncAgain &&
          ((!snapshotFromPrefetch &&
            !this.hasPendingRecoveryCursor() &&
            this.buffered.length === 0 &&
            !this.activeRun &&
            !isActiveRunState(this.store.thread.currentRunState)) ||
            (liveBeforeSnapshot && this.retainContiguousBuffer(snapshot.changeCursor)));
        if (!skipChanges) {
          // The HTTP snapshot and socket may overlap. Canonical changes establish the suffix.
          for (const page of this.buffered) {
            this.noteRecoveryTargetVersion(page.throughCursor);
          }
          this.buffered = [];
        }
      }
      if (!skipChanges) {
        const hadLive = parallelChangesPromise
          ? liveBeforeChanges
          : this.hasLiveDelivery();
        const pendingLease = this.leaseRequest;
        if (!parallelChangesPromise) {
          await this.applyChangesSince(this.cursor!, signal, active);
          if (!active()) return null;
        }
        // If live demand was still registering when catch-up began, join briefly
        // and seal any active-run gap; if the lease finishes later, retainLive()
        // nudges a lightweight changes pass on its own.
        if (!hadLive && pendingLease && !leaseJoinTimedOut) {
          const joined = await this.waitForLeaseJoin(pendingLease, signal);
          if (!active()) return null;
          if (joined && (this.activeRun || this.store.thread.currentRunState === "running" || this.buffered.length > 0)) {
            await this.applyChangesSince(this.cursor!, signal, active);
            if (!active()) return null;
          }
        }
      }
      // The transcript owns admitted history. Explicitly look up local receipts
      // even after admission, so a lost response can still be reconciled.
      const queuedInputs = cursorOnly
        ? []
        : await (
            parallelQueued ?? this.readAllQueuedInputs(signal, [...recoveryAttempts.keys()])
          );
      if (!active()) return null;
      if (!cursorOnly) this.store.returnedInput = null;
      for (const queuedInput of queuedInputs) this.acceptQueuedInput(queuedInput);
      if (this.canonicalProjectionDirty || !cursorOnly) {
        this.projectInputs();
      }
      if (!cursorOnly) {
        this.reconcileServerIdleContradiction(
          snapshot ? snapshot.thread : current,
          queuedInputs,
          acceptedBefore,
          needsSnapshot,
        );
      }
      this.store.phase = "ready";
      if (!this.syncAgain) {
        const pendingTarget = this.pendingRecoveryTargetCursor();
        if (pendingTarget) {
          this.syncConvergence();
        } else {
          this.recoveryTargetCursor = null;
          if (!this.store.liveSynced) {
            this.store.liveSyncRevision = (this.store.liveSyncRevision ?? 0) + 1;
          }
          this.store.liveSynced = true;
        }
      }
      this.activeDraft.startPendingUploads();
      this.store.error = "";
      if (!this.syncAgain) this.endCatchUp();
      return recoveryAttempts;
    } finally {
      for (const cleanup of snapshotCleanups) cleanup();
      // Abort sibling parallel requests (e.g. queuedInputs still in flight after an error)
      // so they cannot mutate canonical state or cursor after this sync attempt has ended.
      syncAbort.abort();
      disposeSyncSignal();
      // Always flush any canonical changes already applied before an error/abort and
      // let the unified convergence loop continue without resetting its backoff.
      if (
        !this.disposed &&
        this.observing &&
        observation === this.observation &&
        !observation.signal.aborted
      ) {
        if (this.canonicalProjectionDirty) {
          this.projectInputs();
        }
      }
    }
  }
  /**
   * Waits briefly for an in-flight live-demand registration so healthy opens
   * avoid duplicate `/changes` RTTs, while guaranteeing a hung `demand` never
   * wedges `this.syncing`. Returns true if the lease settled within the budget.
   */
  private waitForLeaseJoin(lease: Promise<void>, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      let done = false;
      const finish = (joined: boolean) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        resolve(joined);
      };
      const onAbort = () => finish(false);
      const timer = setTimeout(() => finish(false), LIVE_DEMAND_JOIN_TIMEOUT_MS);
      signal.addEventListener("abort", onAbort, { once: true });
      void lease.then(() => finish(true), () => finish(false));
    });
  }
  /**
   * Detects when freshly read Thread metadata + empty queue prove the server is
   * idle while local state still displays busy work (active Run, startingRun, or
   * preparingInputId). An incremental sync asks once for a full snapshot, which
   * keeps loaded history. An accepted input that had left the server's queue
   * before that snapshot was read, and that the snapshot does not show either,
   * is gone and is released.
   */
  private reconcileServerIdleContradiction(
    current: Thread,
    queuedInputs: readonly QueuedInput[],
    acceptedBefore: readonly string[],
    fromSnapshot: boolean,
  ): void {
    const leftQueue = this.inputsLeftQueue;
    if (fromSnapshot) this.inputsLeftQueue = new Set();
    if (this.sendRequest !== null || queuedInputs.length > 0) return;
    const serverIdle =
      current.currentRunState !== undefined && !isActiveRunState(current.currentRunState);
    if (!serverIdle) return;
    const localBusy =
      this.store.hasActiveRun ||
      this.store.preparingInputId !== null ||
      this.store.startingRun !== null ||
      this.store.queuedInputs.some((queued) => !queued.canRetry && !queued.failureDetail);
    if (!localBusy) return;
    if (!fromSnapshot) {
      const contradictionKey = [
        this.cursor ?? "",
        current.version ?? "",
        this.store.preparingInputId ?? "",
        this.activeRun?.id ?? "",
        this.store.startingRun?.id ?? "",
        ...acceptedBefore,
      ].join(":");
      if (this.lastContradictionSnapshotKey !== contradictionKey) {
        this.lastContradictionSnapshotKey = contradictionKey;
        this.inputsLeftQueue = new Set(acceptedBefore);
        this.requestSnapshot("preserve");
        this.syncAgain = true;
      }
      return;
    }
    const gone = this.store.pendingInputs.filter(
      (input) => input.status === "accepted" && leftQueue.has(input.id),
    );
    for (const input of gone) this.releaseInput(input);
    if (gone.length > 0) this.projectInputs();
  }
  /**
   * One complete canonical reread settles every still-unconfirmed input:
   * delivery proof (a matching
   * queuedInput or canonical input message) already confirmed it in
   * projectInputs; an input with none was definitively not delivered, so its
   * exact draft is restored when the composer is untouched or released
   * otherwise — the user resends it as a new input. A failed reread never
   * reaches here, so unconfirmed survives only while evidence is truly
   * unavailable.
   */
  #settleUnconfirmed(recoveryAttempts: ReadonlyMap<string, number>): void {
    let settled = false;
    for (const input of [...this.store.pendingInputs]) {
      const capturedAttempt = recoveryAttempts.get(input.id);
      if (input.status !== "unconfirmed" || capturedAttempt === undefined) continue;
      const receipt = this.inputs.get(input.id);
      if (!receipt || input.queuedInput || receipt.confirmed || (receipt.attempt ?? 0) !== capturedAttempt) continue;
      settled = true;
      this.store.commandError = t("agent.errors.inputNotAcceptedResend");
      receipt.submitted = false;
      receipt.frozenWire = undefined;
      this.forgetGuidanceMessageQuotes(input.id);
      if (this.returnsToDraft(receipt))
        this.restorePendingDraft(input);
      else {
        this.releaseInput(input);
        receipt.onRejected?.();
        receipt.onSendRejected?.(false);
      }
    }
    if (settled) this.projectInputs();
  }
  private clearOlderPrefetch(): void {
    this.olderPrefetchAbort?.abort();
    this.olderPrefetchAbort = null;
    this.olderPrefetchRequest = null;
    this.olderPrefetchBudgetExhausted = null;
    this.prefetchedPages = [];
    this.changedHistory.messages.clear();
    this.changedHistory.runs.clear();
    this.pageResourcePreloader.clear();
  }
  private latestAssistantRunId(): string {
    for (let i = this.canonicalMessages.length - 1; i >= 0; i -= 1) {
      const message = this.canonicalMessages[i];
      if (!message) continue;
      if (message.role === "assistant" && message.runId) {
        return message.runId;
      }
    }
    return "";
  }
  private collectAndWarmFreshReplies(
    directReplies: readonly ConversationMessage[],
    completedRunIds: ReadonlySet<string>,
  ): void {
    if (this.disposed || !this.observing) return;
    if (directReplies.length === 0 && completedRunIds.size === 0) return;

    const byId = new Map<string, ConversationMessage>();
    for (const message of directReplies) {
      if (isCompletedAssistantReply(message)) {
        byId.set(message.id, message);
      }
    }
    if (completedRunIds.size > 0) {
      let addedFromRuns = 0;
      for (let i = this.canonicalMessages.length - 1; i >= 0 && addedFromRuns < 2; i -= 1) {
        const message = this.canonicalMessages[i];
        if (!message || !message.runId || !completedRunIds.has(message.runId)) continue;
        if (!isCompletedAssistantReply(message)) continue;
        if (!byId.has(message.id)) {
          byId.set(message.id, message);
          addedFromRuns += 1;
        }
      }
    }
    if (byId.size === 0) return;

    const picked = [...byId.values()].slice(-2);
    const replyKey = `fresh:${this.store.thread.id}:${picked
      .map((m) => `${m.id}:${m.version}:${m.status}`)
      .join(",")}`;
    this.pageResourcePreloader.warmFreshReply({
      replyKey,
      threadId: this.store.thread.id,
      messages: picked,
      parentSignal: this.readSignal,
    });
  }
  private warmRecentTailAssistantReply(messages: readonly ConversationMessage[]): void {
    if (this.disposed || !this.observing || messages.length === 0) return;
    // Only consider the latest completed assistant reply after the last user message,
    // and only if it was produced recently (never preloading bodies for old history).
    let candidate: ConversationMessage | null = null;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const message = messages[i]!;
      if (message.role === "user") break;
      if (isCompletedAssistantReply(message)) {
        candidate = message;
        break;
      }
    }
    if (!candidate) return;
    const ts = messageTimestampMs(candidate);
    if (ts === null || Date.now() - ts > FRESH_BASELINE_REPLY_WINDOW_MS) {
      return;
    }
    this.pageResourcePreloader.warmFreshReply({
      replyKey: `fresh-tail:${this.store.thread.id}:${candidate.id}:${candidate.version}:${candidate.status}`,
      threadId: this.store.thread.id,
      messages: [candidate],
      parentSignal: this.readSignal,
    });
  }
  private warmNextPrefetchedPageResources(): void {
    if (this.disposed || !this.observing) return;
    const nextPage = this.prefetchedPages[0];
    if (!nextPage || nextPage.messages.length === 0) return;
    this.pageResourcePreloader.warmPage({
      pageKey: `${nextPage.viewMode}:${nextPage.headGeneration}:${nextPage.cursor}`,
      threadId: this.store.thread.id,
      messages: nextPage.messages,
      parentSignal: this.readSignal,
    });
  }
  private capPrefetchedPages(viewMode: ConversationViewMode): boolean {
    const budget = prefetchBudgetFor(viewMode);
    let totalMessages = 0;
    const kept: BufferedOlderPage[] = [];
    for (const page of this.prefetchedPages) {
      if (kept.length >= budget.maxPages) break;
      if (totalMessages + page.messages.length > budget.maxMessages) break;
      kept.push(page);
      totalMessages += page.messages.length;
    }
    const keptAll = kept.length === this.prefetchedPages.length;
    this.prefetchedPages = kept;
    return keptAll;
  }
  private nextPrefetchTarget(
    viewMode: ConversationViewMode,
    headGeneration: number,
    requestedPageSize?: number,
  ): { cursor: string; hasMore: boolean } | null {
    if (this.prefetchedPages.length > 0) {
      const head = this.prefetchedPages[0]!;
      if (
        head.cursor !== this.historyCursor ||
        head.viewMode !== viewMode ||
        head.headGeneration !== headGeneration
      ) {
        this.clearOlderPrefetch();
      } else {
        const budget = prefetchBudgetFor(viewMode);
        if (this.prefetchedPages.length >= budget.maxPages) return null;
        const total = this.prefetchedPages.reduce((sum, item) => sum + item.messages.length, 0);
        if (total >= budget.maxMessages) return null;
        if (requestedPageSize !== undefined && total + requestedPageSize > budget.maxMessages) {
          return null;
        }
        const tail = this.prefetchedPages[this.prefetchedPages.length - 1]!;
        if (!tail.hasMore || !tail.nextHistoryCursor) return null;
        if (
          this.olderPrefetchBudgetExhausted &&
          this.olderPrefetchBudgetExhausted.cursor === tail.nextHistoryCursor &&
          this.olderPrefetchBudgetExhausted.viewMode === viewMode &&
          this.olderPrefetchBudgetExhausted.headGeneration === headGeneration
        ) {
          return null;
        }
        return { cursor: tail.nextHistoryCursor, hasMore: true };
      }
    }
    if (!this.store.hasMore || !this.historyCursor) return null;
    if (
      this.olderPrefetchBudgetExhausted &&
      this.olderPrefetchBudgetExhausted.cursor === this.historyCursor &&
      this.olderPrefetchBudgetExhausted.viewMode === viewMode &&
      this.olderPrefetchBudgetExhausted.headGeneration === headGeneration
    ) {
      return null;
    }
    return { cursor: this.historyCursor, hasMore: true };
  }
  private applyOlderPage(read: BufferedOlderPage): void {
    const page = this.withChangedHistory(read);
    const observedAt = performance.now();
    const observedRuns = page.runs.map((result) => observeRun(result, observedAt));
    const pageStart =
      parsePositiveOrdinal(page.windowStartOrdinal) ?? parsePositiveOrdinal(page.messages[0]?.ordinal);
    if (this.focusedSlice) {
      const nextMessages = mergeByOrdinal(this.focusedSlice.messages, page.messages);
      this.focusedSlice.messages = nextMessages;
      this.focusedSlice.windowStartOrdinal = minOrdinal(this.focusedSlice.windowStartOrdinal, pageStart);
      this.store.focusedInteractions = prependOlder(
        this.store.focusedInteractions, page.interactions, (interaction) => interaction.id,
      );
      const mergedRuns = prependOlder(this.store.focusedRuns, observedRuns, (result) => result.run.id);
      this.store.focusedRuns = filterRunsForMessages(mergedRuns, nextMessages);
      this.recordChoiceAnswerEvidence(page.messages);
    } else {
      this.prependIntoLive(page.messages, observedRuns, page.interactions);
      this.liveWindowStartOrdinal = minOrdinal(this.liveWindowStartOrdinal, pageStart);
    }
    this.markStepsOmitted(page.omittedStepRunIds);
    this.historyCursor = page.nextHistoryCursor;
    this.store.hasMore = page.hasMore;
    this.olderPrefetchBudgetExhausted = null;
    if (!this.focusedSlice && page.hasMore && page.nextHistoryCursor && page.messages[0]) {
      const firstMessageId = page.messages[0].id;
      if (this.historyPageBoundaries[0]?.firstMessageId !== firstMessageId) {
        this.historyPageBoundaries.unshift({
          firstMessageId,
          historyCursor: page.nextHistoryCursor,
          ...(pageStart !== null ? { windowStartOrdinal: pageStart } : {}),
        });
      }
    }
    this.projectInputs();
  }
  hasPrefetchedOlder(): boolean {
    if (!this.prefetchedPages.length) return false;
    const head = this.prefetchedPages[0]!;
    const viewMode = this.loadedViewMode ?? this.viewMode;
    return (
      head.cursor === this.historyCursor &&
      head.viewMode === viewMode &&
      head.headGeneration === this.historyHeadGeneration
    );
  }
  prefetchOlder(pageSize?: number): void {
    if (
      this.disposed ||
      !this.observing ||
      this.store.phase !== "ready" ||
      this.store.loadingOlder ||
      this.store.locatingMessage
    ) {
      return;
    }
    const viewMode = this.loadedViewMode ?? this.viewMode;
    const headGeneration = this.historyHeadGeneration;
    const budget = prefetchBudgetFor(viewMode);
    const rawPageSize = pageSize ?? defaultOlderPageSize(viewMode);
    const resolvedPageSize = Math.max(
      1,
      Math.min(
        budget.maxMessages,
        Number.isFinite(rawPageSize) ? Math.round(rawPageSize) : defaultOlderPageSize(viewMode),
      ),
    );
    const target = this.nextPrefetchTarget(viewMode, headGeneration, resolvedPageSize);
    if (!target) return;
    if (
      this.olderPrefetchRequest &&
      this.olderPrefetchRequest.cursor === target.cursor &&
      this.olderPrefetchRequest.viewMode === viewMode &&
      this.olderPrefetchRequest.headGeneration === headGeneration
    ) {
      return;
    }
    this.olderPrefetchAbort?.abort();
    const controller = new AbortController();
    this.olderPrefetchAbort = controller;
    const observation = this.observation;
    const cursor = target.cursor;
    const { signal, dispose } = combineAbortSignals([this.readSignal, controller.signal]);
    const stillValid = () =>
      !this.disposed &&
      !controller.signal.aborted &&
      observation === this.observation &&
      !observation.signal.aborted &&
      headGeneration === this.historyHeadGeneration &&
      viewMode === (this.loadedViewMode ?? this.viewMode);

    let entry!: {
      readonly cursor: string;
      readonly viewMode: ConversationViewMode;
      readonly headGeneration: number;
      readonly promise: Promise<OlderPrefetchResult>;
    };
    const promise: Promise<OlderPrefetchResult> = this.reader
      .snapshot(this.store.thread.id, cursor, signal, this.snapshotOptions(viewMode, resolvedPageSize))
      .then((snapshot): OlderPrefetchResult => {
        if (!stillValid()) return { ok: false, error: new Error("aborted") };
        if (snapshot.thread.id !== this.store.thread.id) {
          return { ok: false, error: new Error(t("agent.errors.historyThreadMismatch")) };
        }
        if (snapshot.hasMore && (!snapshot.nextHistoryCursor || snapshot.nextHistoryCursor === cursor)) {
          return { ok: false, error: new Error(t("agent.errors.historyPaginationStalled")) };
        }
        const pageWindowStart = parsePositiveOrdinal(snapshot.windowStartOrdinal);
        const pageWindowEnd = parsePositiveOrdinal(snapshot.windowEndOrdinal);
        const page: BufferedOlderPage = {
          cursor,
          viewMode,
          headGeneration,
          messages: snapshot.messages,
          runs: snapshot.runs,
          interactions: snapshot.interactions,
          nextHistoryCursor: snapshot.nextHistoryCursor,
          hasMore: snapshot.hasMore,
          ...(pageWindowStart !== null ? { windowStartOrdinal: pageWindowStart } : {}),
          ...(pageWindowEnd !== null ? { windowEndOrdinal: pageWindowEnd } : {}),
          omittedStepRunIds: snapshot.omittedStepRunIds ?? [],
        };
        const expectedCursor =
          this.prefetchedPages.length > 0
            ? this.prefetchedPages[this.prefetchedPages.length - 1]!.nextHistoryCursor
            : this.historyCursor;
        if (expectedCursor === cursor) {
          this.prefetchedPages.push(page);
          const keptAll = this.capPrefetchedPages(viewMode);
          if (!keptAll) {
            this.olderPrefetchBudgetExhausted = { cursor, viewMode, headGeneration };
          } else {
            this.olderPrefetchBudgetExhausted = null;
          }
          this.warmNextPrefetchedPageResources();
        }
        return { ok: true, page };
      })
      .catch((error): OlderPrefetchResult => ({ ok: false, error }))
      .finally(() => {
        dispose();
        if (this.olderPrefetchRequest === entry) {
          this.olderPrefetchRequest = null;
        }
        if (this.olderPrefetchAbort === controller) {
          this.olderPrefetchAbort = null;
        }
      });

    entry = { cursor, viewMode, headGeneration, promise };
    this.olderPrefetchRequest = entry;
    void promise;
  }
  async older(options?: { pageSize?: number; singlePage?: boolean }): Promise<void> {
    if (
      this.store.loadingOlder ||
      !this.store.hasMore ||
      this.snapshotRequest !== null ||
      !this.observing ||
      this.disposed
    )
      return;
    const viewMode = this.loadedViewMode ?? this.viewMode;
    const defaultPageSize = defaultOlderPageSize(viewMode);
    const requestedSize = options?.pageSize ?? defaultPageSize;
    const singlePage = options?.singlePage === true;
    const explicitLargePage =
      options?.pageSize !== undefined &&
      Number.isFinite(options.pageSize) &&
      requestedSize > defaultPageSize;
    const headGeneration = this.historyHeadGeneration;
    const cursor = this.historyCursor;
    let directLargeFetches = 0;
    const needsLargeTopUp = (page: BufferedOlderPage) =>
      explicitLargePage &&
      directLargeFetches === 0 &&
      page.hasMore &&
      Boolean(page.nextHistoryCursor) &&
      page.messages.length < requestedSize;

    let accumulated: BufferedOlderPage | null = null;

    // Fast path: consume already-buffered page(s) synchronously (0ms, zero loading state).
    while (this.prefetchedPages.length > 0) {
      const expectedCursor = accumulated ? accumulated.nextHistoryCursor : cursor;
      const head = this.prefetchedPages[0]!;
      if (
        head.cursor === expectedCursor &&
        head.viewMode === viewMode &&
        head.headGeneration === headGeneration
      ) {
        if (
          singlePage &&
          accumulated &&
          accumulated.messages.length + head.messages.length > requestedSize
        ) {
          break;
        }
        this.prefetchedPages.shift();
        this.olderPrefetchBudgetExhausted = null;
        accumulated = accumulated ? mergeOlderPages(accumulated, head) : head;
        if (!needsLargeTopUp(accumulated)) break;
        continue;
      }
      if (!accumulated) this.clearOlderPrefetch();
      break;
    }

    if (accumulated && !needsLargeTopUp(accumulated)) {
      this.store.olderError = "";
      this.applyOlderPage(accumulated);
      if (!singlePage && this.store.hasMore) {
        this.warmNextPrefetchedPageResources();
        this.prefetchOlder(Math.min(requestedSize, defaultPageSize));
      }
      return;
    }

    this.store.loadingOlder = true;
    this.store.olderError = "";
    const observation = this.observation;
    const sameObservationAndMode = () =>
      !this.disposed &&
      observation === this.observation &&
      !observation.signal.aborted &&
      viewMode === (this.loadedViewMode ?? this.viewMode);
    const active = () =>
      sameObservationAndMode() &&
      cursor === this.historyCursor &&
      headGeneration === this.historyHeadGeneration;
    // If an older() started inside historyFocus and joinLive(extendsEarlier=false)
    // cleared focus before older() resolved, accept the returned page when its
    // coverage overlaps and strictly extends the live window earlier with no gap.
    const canAdoptAfterJoin = (page: BufferedOlderPage): boolean => {
      if (!sameObservationAndMode() || this.focusedSlice) return false;
      const liveStart = this.liveWindowStartOrdinal;
      const pageStart =
        parsePositiveOrdinal(page.windowStartOrdinal) ?? parsePositiveOrdinal(page.messages[0]?.ordinal);
      const pageEnd =
        parsePositiveOrdinal(page.windowEndOrdinal) ?? parsePositiveOrdinal(page.messages.at(-1)?.ordinal);
      return (
        liveStart !== null &&
        pageStart !== null &&
        pageEnd !== null &&
        compareOrdinals(pageStart, liveStart) < 0 &&
        compareOrdinals(pageEnd, liveStart) >= 0
      );
    };
    const startedInFocus = Boolean(this.focusedSlice);
    let loaded = false;
    try {
      while (!accumulated || needsLargeTopUp(accumulated)) {
        const nextCursor = accumulated ? accumulated.nextHistoryCursor : cursor;
        let nextPage: BufferedOlderPage | null = null;

        if (this.prefetchedPages.length > 0) {
          const head = this.prefetchedPages[0]!;
          if (
            head.cursor === nextCursor &&
            head.viewMode === viewMode &&
            head.headGeneration === headGeneration
          ) {
            this.prefetchedPages.shift();
            this.olderPrefetchBudgetExhausted = null;
            nextPage = head;
          }
        }

        if (!nextPage) {
          const inflight = this.olderPrefetchRequest;
          if (
            inflight &&
            inflight.cursor === nextCursor &&
            inflight.viewMode === viewMode &&
            inflight.headGeneration === headGeneration
          ) {
            const outcome = await inflight.promise;
            if (!active() && !(startedInFocus && outcome.ok && canAdoptAfterJoin(outcome.page))) return;
            if (!outcome.ok) throw outcome.error;
            if (this.prefetchedPages[0] === outcome.page) {
              this.prefetchedPages.shift();
              this.olderPrefetchBudgetExhausted = null;
            }
            nextPage = outcome.page;
          } else {
            const fetchSize =
              explicitLargePage && accumulated && accumulated.messages.length < requestedSize
                ? requestedSize - accumulated.messages.length
                : requestedSize;
            const snapshot = await this.reader.snapshot(
              this.store.thread.id,
              nextCursor,
              this.readSignal,
              this.snapshotOptions(viewMode, fetchSize),
            );
            const pageWindowStart = parsePositiveOrdinal(snapshot.windowStartOrdinal);
            const pageWindowEnd = parsePositiveOrdinal(snapshot.windowEndOrdinal);
            const candidate: BufferedOlderPage = {
              cursor: nextCursor,
              viewMode,
              headGeneration,
              messages: snapshot.messages,
              runs: snapshot.runs,
              interactions: snapshot.interactions,
              nextHistoryCursor: snapshot.nextHistoryCursor,
              hasMore: snapshot.hasMore,
              ...(pageWindowStart !== null ? { windowStartOrdinal: pageWindowStart } : {}),
              ...(pageWindowEnd !== null ? { windowEndOrdinal: pageWindowEnd } : {}),
              omittedStepRunIds: snapshot.omittedStepRunIds ?? [],
            };
            if (!active() && !(startedInFocus && canAdoptAfterJoin(candidate))) return;
            if (snapshot.thread.id !== this.store.thread.id)
              throw new Error(t("agent.errors.historyThreadMismatch"));
            if (
              snapshot.hasMore &&
              (!snapshot.nextHistoryCursor || snapshot.nextHistoryCursor === nextCursor)
            ) {
              throw new Error(t("agent.errors.historyPaginationStalled"));
            }
            if (explicitLargePage) {
              directLargeFetches += 1;
            }
            nextPage = candidate;
          }
        }

        accumulated = accumulated ? mergeOlderPages(accumulated, nextPage) : nextPage;
        if (!active()) break;
      }

      if (accumulated && (active() || (startedInFocus && canAdoptAfterJoin(accumulated)))) {
        this.applyOlderPage(accumulated);
        loaded = true;
      }
    } catch (error) {
      if (active()) {
        if (accumulated) {
          this.applyOlderPage(accumulated);
          loaded = true;
        }
        this.store.olderError = errorMessage(error);
      }
    } finally {
      if (!this.disposed && observation === this.observation) {
        this.store.loadingOlder = false;
        if (!singlePage && loaded && this.store.hasMore && !this.store.olderError) {
          this.warmNextPrefetchedPageResources();
          this.prefetchOlder(Math.min(requestedSize, defaultPageSize));
        }
      }
    }
  }
  private markStepsOmitted(runIds: readonly string[] | undefined): void {
    if (!runIds?.length) return;
    const next = { ...this.store.omittedSteps };
    for (const id of runIds) next[id] = this.stepReads.has(id) ? "loading" : "unloaded";
    this.store.omittedSteps = next;
  }
  async loadRunSteps(runId: string): Promise<void> {
    if (!this.store.omittedSteps[runId] || this.stepReads.has(runId) || this.disposed) return;
    this.stepReads.add(runId);
    this.store.omittedSteps = { ...this.store.omittedSteps, [runId]: "loading" };
    const settled = [...this.store.runs, ...this.store.focusedRuns]
      .some(({ run }) => run.id === runId && SETTLED_REPLY_RUN_STATES.has(run.state));
    const { signal, dispose } = combineAbortSignals([this.lifetime.signal, AbortSignal.timeout(RUN_STEPS_TIMEOUT_MS)]);
    const { summarizeTools, maxBodyBytes } = INITIAL_OUTLINE_READ;
    try {
      const steps: ConversationMessage[] = [];
      let after: string | undefined;
      do {
        const page = await this.port.runSteps(this.store.thread.id, runId, after, signal, { summarizeTools, maxBodyBytes });
        steps.push(...page.messages);
        after = page.nextAfter;
      } while (after);
      if (this.disposed) return;
      const holdsRun = (messages: readonly ConversationMessage[]) => messages.some((message) => message.runId === runId);
      if (holdsRun(this.canonicalMessages)) {
        this.setCanonicalMessages(mergeByOrdinal(this.canonicalMessages, steps));
        if (settled) this.loadedStepRunIds.add(runId);
      }
      if (this.focusedSlice && holdsRun(this.focusedSlice.messages)) {
        this.focusedSlice.messages = mergeByOrdinal(this.focusedSlice.messages, steps);
      }
      const { [runId]: _loaded, ...omittedSteps } = this.store.omittedSteps;
      this.store.omittedSteps = omittedSteps;
      this.projectInputs();
    } catch {
      if (!this.disposed && this.store.omittedSteps[runId]) {
        this.store.omittedSteps = { ...this.store.omittedSteps, [runId]: "failed" };
      }
    } finally {
      dispose();
      this.stepReads.delete(runId);
    }
  }
  async loadToolDetails(refs: readonly { id: string; version: string }[], signal: AbortSignal): Promise<void> {
    const { signal: request, dispose } = combineAbortSignals([signal, this.readSignal]);
    const sid = this.store.thread.id;
    const reads = refs.map(async ref => {
      const detail = await this.port.toolCall(sid, ref.id, ref.version, request);
      if (detail.id !== ref.id || detail.version !== ref.version || detail.kind !== "tool_call")
        throw new Error(t("agent.errors.toolDetailsMismatch"));
      return [ref.id, detail] as const;
    });
    // Keep cancellation wired for reads still in flight if another read fails.
    void Promise.allSettled(reads).then(dispose);
    const details = new Map(await Promise.all(reads));
    if (request.aborted) return;
    const hydrate = (message: ConversationMessage): ConversationMessage => {
      const detail = details.get(message.id);
      return detail?.version === message.version && message.toolDetailVersion && message.toolDetailVersion !== "0"
        ? { ...message, agentItem: detail.agentItem, toolDetailVersion: message.version, toolDetailLoaded: true }
        : message;
    };
    this.setCanonicalMessages(this.canonicalMessages.map(hydrate));
    if (this.focusedSlice) this.focusedSlice.messages = this.focusedSlice.messages.map(hydrate);
    this.projectInputs();
  }
  loadMessageBody(messageId: string, version: string, signal?: AbortSignal, sourceThreadId?: string): Promise<string | null> {
    const sid = sourceThreadId || this.store.thread.id;
    const key = `${sid}:${messageId}:${version}`;
    const existing = this.hydratingMessages.get(key);
    if (existing) return existing;
    const combined = signal && combineAbortSignals([signal, this.readSignal]);
    const request = combined ? combined.signal : this.readSignal;
    const task = (async (): Promise<string | null> => {
      const detail = await this.port.message(sid, messageId, version, request);
      if (detail.id !== messageId) throw new Error(t("agent.errors.messageBodyMismatch"));
      if (request.aborted || this.disposed) return null;
      if (sid === this.store.thread.id) {
        const hydrate = (message: ConversationMessage): ConversationMessage =>
          message.id === detail.id && message.version === detail.version
            ? { ...detail, bodyHydrated: true }
            : message;
        this.setCanonicalMessages(this.canonicalMessages.map(hydrate));
        if (this.focusedSlice) {
          this.focusedSlice.messages = this.focusedSlice.messages.map(hydrate);
          this.recordChoiceAnswerEvidence([detail]);
        }
        this.projectInputs();
      }
      return conversationMessageText(detail) ?? null;
    })().finally(() => {
      if (combined) combined.dispose();
      if (this.hydratingMessages.get(key) === task) {
        this.hydratingMessages.delete(key);
      }
    });
    this.hydratingMessages.set(key, task);
    return task;
  }

  /** A channel question, inline quick reply, or queued follow-up submits independently of the composer. */
  sendTextPreservingDraft(
    text: string,
    mode: "queue" | "auto" = "queue",
    options?: {
      readonly prepared?: boolean;
      readonly questionAnswer?: { readonly replyId: string; readonly optionId?: string };
      readonly onRejected?: () => void;
      readonly onQueueInvalidated?: () => void;
    } & QuickReplySendOptions,
  ): Promise<void> | undefined {
    if (this.store.sendUnconfirmed || !text.trim() || !this.canSubmitInput()) return;
    const replyTo = options?.replyTo;
    if (replyTo && text.trimStart().startsWith("/")) {
      this.store.commandError = t("agent.errors.replyNoSlashCommand");
      return;
    }
    if (replyTo && !this.isCanonicalReplyTarget(replyTo)) {
      const quoteCount = countMessageQuoteMentions(text);
      if (quoteCount >= MESSAGE_QUOTE_MAX_COUNT) {
        this.reportCommandError(t("agent.errors.maxQuotesExceeded"));
        return;
      }
    }
    return this.enqueueInput(
      {
        text,
        attachments: [],
        ...(replyTo ? { replyTo } : {}),
        ...(options?.questionAnswer ? { questionAnswer: options.questionAnswer } : {}),
        ...(mode === "auto" ? { deliveryMode: "auto" as const } : {}),
        ...(mode === "auto" && this.store.thread.origin !== "router" && this.steerTarget?.id
          ? { autoSteerTargetRunId: this.steerTarget.id }
          : {}),
        ...(options?.skipSendPush ? { skipSendPush: true } : {}),
        ...(options?.inputOrigin ? { inputOrigin: options.inputOrigin } : {}),
      },
      {
        files: new Map(),
        prepared: options?.prepared,
        ...(options?.matterId ? { matterId: options.matterId } : {}),
        questionAnswer: options?.questionAnswer,
        onRejected: () => {
          options?.onRejected?.();
          options?.onSettled?.({ ok: false, reason: "failed", message: this.store.commandError });
        },
        onQueueInvalidated: options?.onQueueInvalidated,
        onConfirmed: () => options?.onSettled?.({ ok: true }),
        onUnconfirmed: (message) => options?.onSettled?.({ ok: false, reason: "unconfirmed", message }),
      },
    );
  }
  private canSubmitInput(): boolean {
    if (this.store.thread.readOnlyReason || this.disposed) return false;
    if (threadAcceptsInput(this.store.thread.status)) return true;
    this.store.commandError = t("agent.errors.threadNotAcceptingInput");
    return false;
  }
  send(mode: ThreadSendMode = "queue", options?: ThreadSendOptions): Promise<void> {
    if (!this.canSubmitInput() ||
      (!this.store.text.trim() && !this.store.attachments.length && !this.store.websiteComments.length)) return Promise.resolve();
    const target = mode === "steer" ? this.steerTarget : undefined;
    if (mode === "steer" && !target) {
      this.reportCommandError(t("agent.errors.noActiveRunToSteer"));
      return Promise.resolve();
    }
    const stale = this.store.websiteComments.find(item => item.validity === "stale");
    if (stale) {
      this.reportCommandError(stale.error || t("agent.composer.websiteComments.staleFallback"));
      return Promise.resolve();
    }
    const commentError = this.store.websiteComments.map(item => websiteCommentTextError(item.comment)).find(Boolean);
    if (commentError) { this.reportCommandError(commentError); return Promise.resolve(); }
    const comments = this.store.websiteComments.map(({ previewUrl: _preview, anchor: _anchor, ...item }) => JSON.parse(JSON.stringify(item)) as WebsiteCommentDraft);
    if (this.store.replyTo && this.store.text.trimStart().startsWith("/")) {
      this.reportCommandError(t("agent.errors.replyNoSlashCommand"));
      return Promise.resolve();
    }
    const nonCanonicalReplyQuoteCount = this.store.replyTo && !this.isCanonicalReplyTarget(this.store.replyTo) ? 1 : 0;
    if (countMessageQuoteMentions(this.store.text) + nonCanonicalReplyQuoteCount > MESSAGE_QUOTE_MAX_COUNT) {
      this.reportCommandError(t("agent.errors.maxQuotesExceeded"));
      return Promise.resolve();
    }
    const draftMessageQuotes = filterDraftQuotesForText(this.store.text, this.store.draftMessageQuotes);
    const composedText = websiteInputText(this.store.text, comments);
    const previewWire = this.resolveWireInput({
      id: "draft",
      text: composedText,
      replyTo: this.store.replyTo,
    });
    const budgetError = this.activeDraft.budgetError(previewWire.wireText);
    if (budgetError) { this.reportCommandError(budgetError); return Promise.resolve(); }
    const replyTo = this.store.replyTo;
    const captured = this.activeDraft.capture({ clearPersisted: true });
    this.store.replyTo = undefined;
    this.store.websiteComments = [];
    this.pendingWebsiteCommentInserts.clear();
    const clearedDraftRevision = ++this.draftRevision;
    const receipt = {
      files: captured.files,
      draftMatterId: this.focusedMatterId,
      beforeSubmit: options?.beforeSubmit,
      onArchived: options?.onArchived,
      onSendRejected: options?.onRejected,
      onConfirmed: options?.onConfirmed,
      onQueueInvalidated: options?.onQueueInvalidated,
      questionAnswer: options?.questionAnswer,
      clearedDraftRevision,
      baseText: captured.text,
      uploads: captured.uploads,
      ...(this.websitePreparation ? { websitePreparation: this.websitePreparation } : {}),
    };
    const content = {
      replyTo,
      text: composedText,
      ...(Object.keys(draftMessageQuotes).length > 0 ? { draftMessageQuotes } : {}),
      ...(options?.questionAnswer ? { questionAnswer: options.questionAnswer } : {}),
      websiteComments: comments,
      attachments: captured.attachments,
      ...(mode === "auto" ? { deliveryMode: "auto" as const } : {}),
      ...(mode === "auto" && this.store.thread.origin !== "router" && this.steerTarget?.id
        ? { autoSteerTargetRunId: this.steerTarget.id }
        : {}),
      ...(target ? { steerRunId: target.id } : {}),
    };
    options?.onAccepted?.();
    return this.enqueueInput(content, receipt);
  }
  sendCapturedDraft(draft: Pick<DraftSubmission, "text" | "files" | "captured">, options?: ThreadSendOptions): Promise<void> {
    if (!this.canSubmitInput()) throw new Error(t("agent.errors.threadNotAcceptingInput"));
    let files: Map<string, File>;
    let attachments: PendingInput["attachments"];
    let uploads: Map<string, DraftUploadTask> | undefined;
    let draftMessageQuotes: Record<string, MessageQuotePayload> | undefined;
    if (draft.captured) {
      const budgetError = inputBudgetError(
        draft.captured.text,
        draft.captured.attachments.map((item) => ({
          type: item.type,
          size: draft.captured!.files.get(item.id)?.size ?? item.sizeBytes ?? 0,
        })),
        this.draftBudgetOptions(),
      );
      if (budgetError) throw new Error(budgetError);
      files = new Map(draft.captured.files);
      attachments = draft.captured.attachments.map((item) => ({ ...item }));
      uploads = new Map(draft.captured.uploads);
      if (Object.keys(draft.captured.draftMessageQuotes).length > 0) {
        draftMessageQuotes = { ...draft.captured.draftMessageQuotes };
      }
    } else {
      files = new Map<string, File>();
      attachments = [];
      const budgetError = inputBudgetError(draft.text, draft.files.map(file => ({
        type: isRunImageMime(file.type) ? "image" : "file",
        size: file.size,
      })), this.draftBudgetOptions());
      if (budgetError) throw new Error(budgetError);
      for (const file of draft.files) {
        const staged = createPendingFileDraft(file);
        if (!staged.ok) {
          for (const item of attachments) {
            if (item.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(item.previewUrl);
            if (item.videoPreviewUrl?.startsWith("blob:")) URL.revokeObjectURL(item.videoPreviewUrl);
          }
          throw new Error(t("agent.errors.fileSizeLimitExceeded", { name: file.name, limit: staged.limitMiB }));
        }
        files.set(staged.id, file);
        attachments.push(staged.attachment);
      }
    }
    if (!this.store.text.trim()) {
      this.activeDraft.persistCurrent();
    }
    return this.enqueueInput(
      {
        text: draft.text,
        attachments,
        ...(draftMessageQuotes ? { draftMessageQuotes } : {}),
        deliveryMode: "auto",
        ...(this.store.thread.origin !== "router" && this.steerTarget?.id
          ? { autoSteerTargetRunId: this.steerTarget.id }
          : {}),
      },
      {
      files, ...(uploads ? { uploads } : {}), capturedDraft: true,
      reclaimCapturedOnArchived: Boolean(draft.captured && options?.onArchived),
      baseText: draft.text, clearedDraftRevision: this.draftRevision,
      beforeSubmit: options?.beforeSubmit, onArchived: options?.onArchived,
      onSendRejected: options?.onRejected,
      onConfirmed: options?.onConfirmed,
      onRejected: () => {
        if (this.disposed) return;
        if (this.store.thread.readOnlyReason === "archived_router") { void options?.onArchived?.(); return; }
        if (this.store.thread.readOnlyReason) return;
        this.changeText([draft.text, this.store.text].filter(Boolean).join("\n\n"));
        this.addFiles(draft.files);
      },
    });
  }
  private enqueueInput(
    content: Pick<PendingInput, "text" | "attachments" | "replyTo" | "draftMessageQuotes" | "questionAnswer" | "websiteComments" | "deliveryMode" | "autoSteerTargetRunId" | "skipSendPush" | "inputOrigin" | "steerRunId">,
    receipt: Omit<InputReceipt, "prepared" | "submitted" | "confirmed" | "abort"> & { prepared?: boolean },
  ): Promise<void> {
    this.store.commandError = "";
    const id = crypto.randomUUID();
    const frozenWire = this.resolveWireInput({
      id,
      text: content.text,
      replyTo: content.replyTo,
    });
    const wasHistoryFocused = this.exitHistoryFocusOnWrite();
    const matterId = receipt.matterId ?? (this.store.thread.origin === "router" && this.focusedMatterId ? this.focusedMatterId : undefined);
    this.inputs.set(id, { ...receipt, matterId, abort: new AbortController(), frozenWire, prepared: receipt.prepared ?? false, submitted: false, confirmed: false });
    this.store.lastEnqueuedInput = { id, transcriptAnchorOrdinal: this.maxCanonicalOrdinal, ...(matterId ? { matterId } : {}) };
    this.store.pendingInputs.push({
      ...content, ...(matterId ? { matterId } : {}), id, status: "queued", error: "", createdAtUnixMs: Date.now(),
      transcriptAnchorOrdinal: this.maxCanonicalOrdinal,
    });
    if (
      content.skipSendPush &&
      (content.deliveryMode === "auto" || Boolean(content.steerRunId)) &&
      !wasHistoryFocused
    ) {
      markRecentUserSend(this.store.thread.id, { kind: "settle", inputId: id });
    }
    this.store.commandError = "";
    this.projectInputs();
    return this.drainInputs();
  }
  retrySend(id?: string): Promise<void> {
    if (this.store.switchingExecution) return Promise.resolve();
    const blocked = this.returnedInput(id) ??
      this.store.pendingInputs.find(input => input.queuedInput && isBlocked(input.queuedInput) && (!id || input.id === id))?.queuedInput;
    if (blocked) {
      this.exitHistoryFocusOnWrite({ projectHistoryOnly: true });
      return this.queuedInputCommand(blocked, async queuedInput => {
        const retried = await this.port.retryQueuedInput(queuedInput.inputId, queuedInput.version, this.lifetime.signal);
        if (isBlocked(retried)) reportRefusedSend(planRefusalOfFailure(retried.errorClass));
        return retried;
      });
    }
    const pending = this.store.pendingInputs.find(input => input.status === "unconfirmed" && (!id || input.id === id));
    if (!pending || pending.reconciling || this.disposed || this.store.thread.readOnlyReason) return Promise.resolve();
    this.exitHistoryFocusOnWrite();
    const receipt = this.inputs.get(pending.id);
    if (receipt) receipt.attempt = (receipt.attempt ?? 0) + 1;
    pending.status = "queued";
    pending.error = "";
    this.store.commandError = "";
    this.projectInputs();
    return this.drainInputs();
  }
  private returnedInput(id: string | undefined): QueuedInput | undefined {
    const queuedInput = this.store.returnedInput?.queuedInput;
    return queuedInput?.inputId === id ? queuedInput : undefined;
  }
  private canRestoreDraft(receipt: InputReceipt): boolean {
    return !this.store.thread.readOnlyReason && receipt.clearedDraftRevision === this.draftRevision &&
      !this.store.text && !this.store.replyTo && !this.store.attachments.length &&
      !this.store.websiteComments.length;
  }
  private returnsToDraft(receipt: InputReceipt): boolean {
    return this.canRestoreDraft(receipt) || (!!receipt.draftContinues && !this.store.thread.readOnlyReason);
  }
  keepLastInputIfRejected(): void {
    const receipt = this.inputs.get(this.store.lastEnqueuedInput?.id ?? "");
    if (receipt) receipt.draftContinues = true;
  }
  private rejectPendingInput(input: PendingInput, receipt: InputReceipt, reclaimDraft = false): void {
    receipt.frozenWire = undefined;
    this.forgetGuidanceMessageQuotes(input.id);
    // The first input came from a separate composer. Preserve it ahead of any
    // follow-up with its already-uploaded references and failed statuses intact.
    if (!reclaimDraft && !this.store.thread.readOnlyReason && (this.canRestoreDraft(receipt) || receipt.capturedDraft || receipt.draftContinues)) {
      this.restorePendingDraft(input);
      return;
    }
    // A newer draft owns the composer. Keep the failed send editable in the
    // queue, with its original files, until the user edits or removes it.
    if (!reclaimDraft && !this.store.thread.readOnlyReason && receipt.clearedDraftRevision !== undefined &&
        !input.questionAnswer && input.attachments.some(item => item.status === "failed" && !receipt.websiteAttachmentIds?.has(item.id))) {
      receipt.onSendRejected?.(false);
      receipt.onSendRejected = undefined;
      return;
    }
    if (
      receipt.reclaimCapturedOnArchived &&
      (reclaimDraft || this.store.thread.readOnlyReason === "archived_router")
    ) {
      // The caller's `onArchived` callback reclaims `draft.captured` (its blob preview URLs
      // and live upload tasks); release this pending entry without revoking or aborting them.
      const preservedPreviewUrls = new Set<string>();
      for (const item of input.attachments) {
        if (item.previewUrl?.startsWith("blob:")) preservedPreviewUrls.add(item.previewUrl);
        if (item.videoPreviewUrl?.startsWith("blob:")) preservedPreviewUrls.add(item.videoPreviewUrl);
      }
      receipt.uploads = undefined;
      this.releaseInput(input, preservedPreviewUrls);
    } else {
      this.releaseInput(input);
    }
    if (!reclaimDraft) {
      receipt.onRejected?.();
      receipt.onSendRejected?.(false);
    }
  }
  /** Puts an input back into the draft it was sent from, or into the one of `matterId`. */
  private restorePendingDraft(input: PendingInput, matterId?: string): void {
    const receipt = this.inputs.get(input.id)!;
    const open = this.focusedMatterId;
    this.focusMatter(matterId ?? receipt.draftMatterId ?? open);
    this.store.replyTo ??= input.replyTo;
    const restoreFromBase = Boolean(input.websiteComments?.length);
    const restoreText = restoreFromBase ? (receipt.baseText ?? "") : input.text;
    const ordinary = input.attachments.filter(item => !receipt.websiteAttachmentIds?.has(item.id));
    const ordinaryCopies = ordinary.map(item => ({ ...item }));
    // The draft now owns the preview; releasing the queued input leaves it available.
    for (const attachment of ordinary) {
      attachment.previewUrl = undefined;
      attachment.videoPreviewUrl = undefined;
    }
    const ordinaryIds = new Set(ordinaryCopies.map(item => item.id));
    const ordinaryFiles = new Map<string, File>();
    for (const [key, file] of receipt.files) {
      if (ordinaryIds.has(key)) ordinaryFiles.set(key, file);
    }
    const restoredComments = [];
    for (const comment of input.websiteComments ?? []) {
      let previewUrl = "";
      if (comment.content.type === "image") {
        const capture = this.websiteCaptures.get(comment.content.assetId);
        if (!capture) throw new Error(t("agent.errors.commentScreenshotReleased"));
        previewUrl = capture.previewUrl;
      }
      restoredComments.push({ ...comment, previewUrl });
    }
    this.store.websiteComments = this.projectWebsiteComments([...this.store.websiteComments, ...restoredComments]);
    const canceled = receipt.abort.signal.aborted;
    this.activeDraft.prependRestored({
      text: restoreText,
      textPosition: receipt.capturedDraft || receipt.draftContinues ? "prepend" : "append",
      textSeparator: receipt.capturedDraft ? "\n\n" : "\n",
      attachments: ordinaryCopies,
      files: ordinaryFiles,
      uploads: receipt.uploads,
      quotes: input.draftMessageQuotes,
      canceled,
      deferPendingOnFailure: true,
      persist: true,
    });
    if (receipt.onSendRejected) receipt.onSendRejected(true);
    else receipt.onQueueInvalidated?.();
    ++this.draftRevision;
    this.releaseInput(input);
    this.focusMatter(open);
  }
  private cancelInputUploads(receipt?: InputReceipt): void {
    for (const task of receipt?.uploads?.values() ?? []) task.controller.abort();
  }
  removeQueuedInput(id: string): Promise<void> {
    const queued = this.store.queuedInputs.find(input => input.id === id);
    if (!queued?.canCancel || this.store.command || this.store.queueBusyIds.includes(id)) return Promise.resolve();
    const queuedInput = this.store.pendingInputs.find(input => input.queuedInput?.inputId === queued.queuedInputId)?.queuedInput;
    if (queuedInput) {
      this.optimisticCanceledIds.add(queuedInput.inputId);
      this.projectInputs();
      return this.queuedInputCommand(
        queuedInput,
        value => this.port.cancelQueuedInput(value.inputId, value.version, this.lifetime.signal),
      );
    }
    if (queued.localInputId) {
      const input = this.store.pendingInputs.find(input => input.id === queued.localInputId);
      if (!input) return Promise.resolve();
      this.inputs.get(input.id)?.onQueueInvalidated?.();
      this.releaseInput(input);
      this.projectInputs();
    }
    return Promise.resolve();
  }
  editQueuedInput(id: string): Promise<void> {
    const returned = this.returnedInput(id);
    const queued = returned ?? this.store.queuedInputs.find(input => input.id === id && input.canEdit);
    if (!queued || this.store.command || this.store.queueBusyIds.includes(id)) return Promise.resolve();
    const pending = this.store.pendingInputs.find(input => input.id === id);
    const queuedInput = returned ?? pending?.queuedInput;
    if (queuedInput) {
      const draft = this.activeDraft;
      const prevText = this.store.text;
      const prevReplyTo = this.store.replyTo;
      const addedAttachmentIds: string[] = [];
      const mentions = mentionPayloads([queuedInput]);
      const text = composedText(
        queued.content.filter(block => block.type === "text").map(block => block.text).join("\n"),
        mentions,
      );
      this.store.replyTo ??= queued.replyTo;
      draft.setText([this.store.text, text].filter(Boolean).join("\n"), {
        persist: false,
        clearPersistedIfEmpty: false,
      });
      for (const block of queued.content) {
        if (!block.attachmentId || (block.type !== "image" && block.type !== "file")) continue;
        const attachmentDraftId = draft.addAttachmentReference({
          type: block.type,
          name: block.name || t("agent.conversation.attachmentFallbackName"),
          attachmentId: block.attachmentId,
          ...(block.mimeType ? { mimeType: block.mimeType } : {}),
        });
        addedAttachmentIds.push(attachmentDraftId);
      }
      const takenBackRevision = draft.revision;
      const optimisticRevision = ++this.draftRevision;
      this.optimisticCanceledIds.add(queuedInput.inputId);
      this.projectInputs();
      this.focusComposer();
      return this.queuedInputCommand(
        queuedInput,
        value => this.port.cancelQueuedInput(value.inputId, value.version, this.lifetime.signal),
        canceled => {
          if (canceled) {
            draft.persistCurrent();
            return;
          }
          if (this.draftRevision === optimisticRevision) this.store.replyTo = prevReplyTo;
          if (draft.revision === takenBackRevision) {
            // Leaving the draft for another Matter has saved it with this text.
            draft.setText(prevText, { persist: true });
            draft.removeAttachmentsById(new Set(addedAttachmentIds));
            ++this.draftRevision;
          }
        },
      );
    }
    if (pending) {
      this.restorePendingDraft(pending, this.focusedMatterId);
      this.projectInputs();
      this.focusComposer();
    }
    return Promise.resolve();
  }
  private draftImagePreviewFields(
    type: "image" | "file",
    attachmentId: string,
  ): { previewUrl?: string; previewFallbackUrl?: string } {
    if (type !== "image") return {};
    const localPreview = this.historicalAttachments.store.localPreviews[attachmentId];
    const peeked = this.historicalAttachments.peekContent(attachmentId);
    const previewUrl = localPreview || peeked?.previewUrl || peeked?.url;
    const previewFallbackUrl =
      !localPreview && peeked?.previewUrl && peeked.previewUrl !== peeked.url
        ? peeked.url
        : undefined;
    return {
      ...(previewUrl ? { previewUrl } : {}),
      ...(previewFallbackUrl ? { previewFallbackUrl } : {}),
    };
  }
  /** Router input is addressed to the Router conversation, every other input to the Thread. */
  private inputTarget(): string {
    if (this.store.thread.origin !== "router") return this.store.thread.id;
    if (!this.routerConversationId) throw new Error(t("agent.errors.routerConversationUnknown"));
    return this.routerConversationId;
  }
  private drainInputs(): Promise<void> {
    if (this.sendRequest) return this.sendRequest;
    this.sendRequest = this.deliverInputs().finally(() => { this.sendRequest = null; });
    return this.sendRequest;
  }
  private async deliverInputs(): Promise<void> {
    while (!this.disposed) {
      // A lost admission response must be recovered before admitting later input.
      if (this.store.pendingInputs.some(input => input.status === "unconfirmed")) return;
      const input = this.store.pendingInputs.find(item => item.status === "queued");
      if (!input) return;
      await this.deliverInput(input);
    }
  }
  private async prepareWebsiteInput(input: PendingInput): Promise<void> {
    const comments = input.websiteComments;
    if (!comments?.length) return;
    const receipt = this.inputs.get(input.id)!;
    if (receipt.submitted || receipt.websiteRendered) return;
    const preparation = receipt.websitePreparation;
    if (!preparation) throw new Error(t("agent.errors.websiteToolDisconnected"));
    const { signal, dispose } = combineAbortSignals([this.lifetime.signal, receipt.abort.signal, AbortSignal.timeout(30_000)]);
    const generated: { id: string; file: File }[] = [];
    try {
      for (const [index, comment] of comments.entries()) {
        signal.throwIfAborted();
        if (comment.content.type !== "image") continue;
        const capture = this.websiteCaptures.get(comment.content.assetId);
        if (!capture) throw new Error(t("agent.errors.commentScreenshotExpired"));
        const number = comment.number ?? index + 1;
        const image = await untilAborted(preparation.annotate({ ...comment, content: comment.content }, capture.blob, number, signal), signal);
        signal.throwIfAborted();
        if (!image.size || image.type !== "image/png") throw new Error(t("agent.errors.commentScreenshotEncodeFailed"));
        generated.push({ id: `website:${input.id}:${comment.id}`, file: new File([image], `website-comment-${number}.png`, { type: "image/png" }) });
      }
    } finally {
      dispose();
    }
    const error = inputBudgetError(input.text, [
      ...input.attachments.map(item => ({ type: item.type, size: receipt.files.get(item.id)?.size ?? item.sizeBytes ?? 0 })),
      ...generated.map(item => ({ type: "image", size: item.file.size })),
    ], this.draftBudgetOptions());
    if (error) throw new Error(error);
    receipt.websiteAttachmentIds = new Set(generated.map(item => item.id));
    for (const { id, file } of generated) {
      receipt.files.set(id, file);
      input.attachments.push({ id, name: file.name, type: "image", status: "pending", previewUrl: URL.createObjectURL(file) });
    }
    receipt.websiteRendered = true;
  }
  private async checkInputBudget(input: PendingInput): Promise<void> {
    const receipt = this.inputs.get(input.id)!;
    if (receipt.submitted) return;
    const attachments = [];
    for (const item of input.attachments) {
      let size = receipt.sizes?.get(item.id) ?? receipt.files.get(item.id)?.size ?? item.sizeBytes;
      // Existing queue images have only an attachment ID. When mixed with new
      // website images, obtain authoritative sizes rather than counting them as zero.
      if (size === undefined && item.reference?.attachmentId && input.websiteComments?.length) {
        const { signal, dispose } = combineAbortSignals([this.lifetime.signal, receipt.abort.signal]);
        try {
          signal.throwIfAborted();
          const attachment = await untilAborted(this.port.attachment(item.reference.attachmentId, signal), signal);
          size = Number(attachment.sizeBytes);
        } finally {
          dispose();
        }
        if (!Number.isSafeInteger(size) || size < 0) throw new Error(t("agent.errors.invalidAttachmentSize"));
        (receipt.sizes ??= new Map()).set(item.id, size);
      }
      attachments.push({ type: item.type, size: size ?? 0 });
    }
    const { wireText } = this.resolveOrFreezeWireInput(input, receipt);
    const error = inputBudgetError(wireText, attachments, this.draftBudgetOptions());
    if (error) throw new Error(error);
  }
  private async deliverInput(input: PendingInput): Promise<void> {
    const receipt = this.inputs.get(input.id)!;
    const onArchived = receipt.onArchived;
    delete receipt.onArchived;
    try {
      input.status = "sending";
      this.refreshLiveDemandIfStale();
      const signal = receipt.abort.signal;
      if (!receipt.submitted) {
        signal.throwIfAborted();
        this.composerSettings?.executionSignal.throwIfAborted();
      }
      if (!receipt.prepared) {
        if (receipt.beforeSubmit) await untilAborted(receipt.beforeSubmit(), signal);
        if (this.disposed) return;
        signal.throwIfAborted();
        receipt.prepared = true;
      }
      if (this.disposed) return;
      if (input.websiteComments?.length) await this.prepareWebsiteInput(input);
      signal.throwIfAborted();
      for (const item of input.attachments) {
        if (this.store.thread.readOnlyReason) throw new ReadOnlyThreadError(this.store.thread.readOnlyReason);
        if (item.reference) continue;
        input.status = "uploading";
        item.status = "uploading";
        this.projectInputs();
        try {
          const file = receipt.files.get(item.id);
          if (!file) throw new Error(t("agent.errors.attachmentContentExpired"));
          const existingTask = receipt.uploads?.get(item.id);
          const task = existingTask && !existingTask.error && !existingTask.controller.signal.aborted
            ? existingTask
            : createDraftUploadTask(this.uploadDraftFile, file, this.lifetime.signal);
          (receipt.uploads ??= new Map()).set(item.id, task);
          await untilAborted(task.promise.then(() => undefined, () => undefined), signal);
          if (this.disposed) return;
          if (!task.resourceId) throw task.error ?? new Error(t("agent.errors.attachmentUploadInvalid"));
          item.reference = { resourceId: task.resourceId };
          item.status = "ready";
          item.error = undefined;
          signal.throwIfAborted();
        } catch (error) {
          item.status = "failed";
          item.error = errorMessage(error);
          item.recovery = uploadRecovery(error, receipt.files.get(item.id));
          throw error;
        }
      }
      if (this.store.thread.readOnlyReason) throw new ReadOnlyThreadError(this.store.thread.readOnlyReason);
      await this.checkInputBudget(input);
      signal.throwIfAborted();
      // A move can start during beforeSubmit, upload, or while another input
      // owns the queue. Check at admission and never replay a failed switch.
      if (!receipt.submitted) {
        let settings: ComposerSettingsPreparation | null;
        do {
          signal.throwIfAborted();
          settings = this.composerSettings;
          if (!settings) break;
          const result = await untilAborted(settings.prepareSend(), signal);
          signal.throwIfAborted();
          if (!result.ok) throw new Error(settingsFailureMessage(result.failure));
          this.composerSettings?.executionSignal.throwIfAborted();
        } while (!this.disposed && (this.store.switchingExecution || settings !== this.composerSettings));
        if (this.store.thread.readOnlyReason) throw new ReadOnlyThreadError(this.store.thread.readOnlyReason);
      }
      if (this.disposed) return;
      const content: InputBlock[] = [];
      const images = new Map<string, DraftAttachmentReference>();
      for (const { type, name, reference } of input.attachments) {
        if (!reference) throw new Error(t("agent.errors.attachmentUploadInvalid"));
        if (type === "image") images.set(name, reference);
        content.push(reference.resourceId !== undefined
          ? { type, resourceId: reference.resourceId, name }
          : { type, attachmentId: reference.attachmentId });
      }
      const { wireText, replyTo } = this.resolveOrFreezeWireInput(input, receipt);
      const submitted = submittedInput(wireText, name => images.get(name), input.draftMessageQuotes);
      if (submitted.text) content.push({ type: "text", text: submitted.text });
      if (submitted.mentions.messageQuotes?.length) {
        this.rememberGuidanceMessageQuotes(input.id, submitted.mentions.messageQuotes);
      }
      input.status = "sending";
      receipt.submitted = true;
      this.projectInputs();
      const isRouter = this.store.thread.origin === "router";
      if (!input.steerRunId) {
        const accepted = await this.withDeliveryDeadline(signal => {
          const args = [this.inputTarget(), input.id, content, signal, replyTo, input.deliveryMode, submitted.mentions] as const;
          return isRouter
            ? this.port.routerInputs.acceptInput(...args, receipt.questionAnswer, input.inputOrigin, receipt.matterId || input.matterId)
            : this.port.acceptInput(...args, input.autoSteerTargetRunId, input.inputOrigin);
        });
        if (this.disposed) return;
        if (isBlocked(accepted)) {
          this.rejectBlockedInput(input, receipt, accepted);
          this.projectInputs();
          return;
        }
        if (accepted.inputId !== input.id) {
          const oldId = input.id;
          this.migrateGuidanceMessageQuotes(oldId, accepted.inputId);
          const existing = this.store.pendingInputs.find(item => item.id === accepted.inputId);
          if (existing) {
            this.releaseInput(input);
          } else {
            input.id = accepted.inputId;
            this.inputs.delete(oldId);
            this.inputs.set(accepted.inputId, receipt);
          }
        }
        this.acceptQueuedInput(accepted);
        this.projectInputs();
        if (!this.hasLiveDelivery()) {
          void this.refresh();
        }
        return;
      }
      const steerRunId = input.steerRunId;
      const steered = await this.withDeliveryDeadline(signal => {
        const args = [steerRunId, input.id, content, signal, replyTo, submitted.mentions] as const;
        return isRouter
          ? this.port.routerInputs.steer(...args, receipt.questionAnswer, receipt.matterId || input.matterId)
          : this.port.steer(...args);
      });
      if (this.disposed) return;
      input.commandId = steered.id;
      input.runId = steered.runId;
      this.confirmInput(input, receipt);
      this.projectInputs();
      if (!this.hasLiveDelivery()) {
        void this.refresh();
      }
    } catch (error) {
      if (this.disposed) return;
      if (receipt.confirmed) return; // A committed socket fact already settled admission.
      const uncertain = receipt.submitted && unconfirmed(error);
      const reclaimDraft = isArchivedRefusal(error) ? onArchived : undefined;
      input.reconciling = uncertain;
      input.status = uncertain ? "unconfirmed" : "failed";
      input.error = error instanceof DOMException && error.name === "TimeoutError" ? t(uncertain ? "agent.errors.submitTimedOutUnconfirmed" : "agent.errors.submitTimedOut") : errorMessage(error);
      if (!uncertain) {
        this.store.commandError = input.error;
        const refusal = planUpgradeRefusalOf(error);
        if (refusal) this.reportRefusedInput(receipt, refusal);
        if (error instanceof DokodServerError && error.reason === "COMPUTER_DELETED") this.markComputerDeleted();
        if (!input.queuedInput) {
          receipt.submitted = false;
          // The Matter was deleted elsewhere: nobody can open its draft again.
          if (receipt.draftMatterId && error instanceof DokodServerError && error.reason === "NOT_FOUND") {
            receipt.draftMatterId = undefined;
          }
          this.rejectPendingInput(input, receipt, !!reclaimDraft);
        }
      }
      this.projectInputs();
      await this.refreshArchivedRefusal(error);
      await reclaimDraft?.();
      if (uncertain) {
        const active = () =>
          !this.disposed &&
          this.inputs.get(input.id) === receipt &&
          !receipt.confirmed &&
          input.status === "unconfirmed";
        const deadline = new AbortController();
        const timer = setTimeout(() => deadline.abort(), INPUT_RECONCILE_WAIT_MS);
        const { signal, dispose } = combineAbortSignals([this.lifetime.signal, deadline.signal]);
        try {
          if (!input.steerRunId) {
            // Admission has its own authoritative receipt lookup. Unlike the
            // conversation observation it must settle even after the view detaches.
            try {
              const accepted = await untilAborted(this.port.queuedInput(input.id, signal), signal);
              if (this.disposed) return;
              if (accepted.inputId === input.id && accepted.threadId === this.store.thread.id) {
                this.acceptQueuedInput(accepted);
                this.projectInputs();
              }
            } catch { /* A missing receipt alone cannot disprove a late admission. */ }
          }
          if (active() && !signal.aborted) {
            // Follow in-flight and gap-triggered follow-up syncs within a bounded
            // budget before escalating the bubble and composer to danger.
            let next: Promise<unknown> | null = this.refreshInternal();
            try {
              for (let pass = 0; next && pass < INPUT_RECONCILE_MAX_SYNCS && active(); pass++) {
                await untilAborted(next, signal);
                next = this.syncing !== next ? this.syncing : null;
              }
            } catch { /* Wait cap or disposal ends checking without aborting background sync. */ }
          } else if (!this.disposed) {
            void this.refresh();
          }
        } finally {
          dispose();
          clearTimeout(timer);
        }
        if (active()) {
          input.reconciling = false;
          this.projectInputs();
          receipt.onUnconfirmed?.(input.error);
        }
      }
    }
  }
  /**
   * Inputs are delivered one at a time, so a stalled request must not hold
   * the queue: it times out as unconfirmed and is recovered by retrying the
   * same input ID.
   */
  private async withDeliveryDeadline<T>(send: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(new DOMException(t("agent.errors.submitTimedOut"), "TimeoutError")), INPUT_DELIVERY_TIMEOUT_MS);
    const { signal, dispose } = combineAbortSignals([this.lifetime.signal, deadline.signal]);
    try {
      return await send(signal);
    } finally {
      dispose();
      clearTimeout(timer);
    }
  }
  private confirmInput(input: PendingInput, receipt: InputReceipt, blocked = false): void {
    input.status = "accepted";
    input.reconciling = false;
    input.error = "";
    if (!receipt.confirmed) {
      receipt.confirmed = true;
      this.store.acceptedInputRevision++;
      if (!blocked) receipt.onConfirmed?.();
    }
    if (input.websiteComments?.length) {
      this.inputs.get(input.id)?.websitePreparation?.release(input.websiteComments.map(item => item.source));
      input.websiteComments = undefined;
      this.collectWebsiteCaptures();
    }
  }
  private releaseInput(input: PendingInput, preservedPreviewUrls: ReadonlySet<string> = new Set()): void {
    const receipt = this.inputs.get(input.id);
    const restored = new Set(this.store.websiteComments.map(item => item.source.layoutToken));
    const unused = input.websiteComments?.filter(item => !restored.has(item.source.layoutToken));
    if (unused?.length) receipt?.websitePreparation?.release(unused.map(item => item.source));
    receipt?.abort.abort();
    this.cancelInputUploads(receipt);
    for (const item of input.attachments) {
      if (item.previewUrl?.startsWith("blob:") && !preservedPreviewUrls.has(item.previewUrl)) URL.revokeObjectURL(item.previewUrl);
      if (item.videoPreviewUrl?.startsWith("blob:") && !preservedPreviewUrls.has(item.videoPreviewUrl)) URL.revokeObjectURL(item.videoPreviewUrl);
    }
    this.inputs.delete(input.id);
    this.store.pendingInputs = this.store.pendingInputs.filter(item => item.id !== input.id);
    this.collectWebsiteCaptures();
  }
  private withdrawBlockedQueuedInput(queuedInput: QueuedInput): void {
    if (this.store.thread.readOnlyReason || this.withdrawingBlockedIds.has(queuedInput.inputId)) return;
    this.withdrawingBlockedIds.add(queuedInput.inputId);
    void this.port.cancelQueuedInput(queuedInput.inputId, queuedInput.version, this.lifetime.signal)
      .then(() => { this.withdrawnBlockedIds.add(queuedInput.inputId); }, () => undefined)
      .finally(() => { this.withdrawingBlockedIds.delete(queuedInput.inputId); });
  }
  /**
   * Tells the user a queued input was blocked from starting. Used-up Cloud Computer time and plan limits become the
   * composer's notice with the ways past them instead of a toast; text that returned to the composer is sent again
   * from there.
   */
  private reportBlockedInput(queuedInput: QueuedInput, message: string): void {
    const refusal = planRefusalOfFailure(queuedInput.errorClass);
    if (refusal) {
      this.store.planRefusal = refusal;
      this.store.commandError = "";
      return;
    }
    this.store.commandError = message;
  }
  /** Ends the plan refusal notice: the account recovered. */
  clearPlanRefusal(): void {
    this.store.computerQuotaExhausted = false;
    this.store.planRefusal = "";
  }
  rejectCreatingInput(queuedInput: QueuedInput): void {
    if (this.disposed || !isBlocked(queuedInput)) return;
    this.reportBlockedInput(queuedInput, blockedInputFailureMessage(queuedInput, undefined, accountPlanStore));
    reportRefusedSend(planRefusalOfFailure(queuedInput.errorClass));
    this.withdrawBlockedQueuedInput(queuedInput);
    const shown = this.store.pendingInputs.find(input => input.id === queuedInput.inputId);
    if (!shown) return;
    this.releaseInput(shown);
    this.projectInputs();
  }
  /**
   * The plan refused a message the user just sent, saved by the Server or not: the composer says why. The user sends it
   * again once the plan allows, so it returns to the composer ahead of anything typed meanwhile.
   */
  private reportRefusedInput(receipt: InputReceipt, refusal: Exclude<PlanRefusal, "">): void {
    this.store.planRefusal = refusal;
    this.store.commandError = "";
    reportRefusedSend(refusal);
    if (receipt.clearedDraftRevision !== undefined && !receipt.capturedDraft) receipt.draftContinues = true;
  }
  private rejectBlockedInput(input: PendingInput, receipt: InputReceipt, accepted: QueuedInput): void {
    const refusal = planRefusalOfFailure(accepted.errorClass);
    if (refusal) this.reportRefusedInput(receipt, refusal);
    else this.store.commandError = blockedInputFailureMessage(accepted, undefined, accountPlanStore);
    if (accepted.errorClass === "FAILURE_CLASS_COMPUTER_DELETED") this.markComputerDeleted();
    this.withdrawBlockedQueuedInput(accepted);
    receipt.submitted = false;
    receipt.frozenWire = undefined;
    this.forgetGuidanceMessageQuotes(input.id);
    if (this.returnsToDraft(receipt))
      this.restorePendingDraft(input);
    else {
      this.releaseInput(input);
      receipt.onRejected?.();
      receipt.onSendRejected?.(false);
    }
  }
  private acceptQueuedInput(queuedInput: QueuedInput): void {
    if (this.disposed) return;
    let input = this.store.pendingInputs.find(item => item.id === queuedInput.inputId);
    if (input?.queuedInput && BigInt(input.queuedInput.version) > BigInt(queuedInput.version)) return;
    if (input && queuedInput.replyTo) input.replyTo = queuedInput.replyTo;
    const blocked = isBlocked(queuedInput);
    const newFailure = blocked && input?.queuedInput?.version !== queuedInput.version;
    const returned = this.returnedInput(queuedInput.inputId);
    if (returned && !blocked) this.store.returnedInput = null;
    if (queuedInput.state === "canceled") {
      this.inputs.get(queuedInput.inputId)?.onQueueInvalidated?.();
      if (input) this.releaseInput(input);
      return;
    }
    if (queuedInput.messageQuotes?.length) {
      this.rememberGuidanceMessageQuotes(queuedInput.inputId, queuedInput.messageQuotes);
    }
    // A send of this session went through: the plan no longer refuses it.
    if (input && (queuedInput.state === "admitted" || queuedInput.state === "steered")) this.store.planRefusal = "";
    if (blocked && (this.withdrawingBlockedIds.has(queuedInput.inputId) || this.withdrawnBlockedIds.has(queuedInput.inputId))) return;
    const shown = this.canonicalMessages.find(message => message.role === "user" && message.input?.inputId === queuedInput.inputId);
    if (blocked && shown) {
      // The timeline says why its Run failed. A retry refused before it opened a Run has no other place to say so.
      if (returned && returned.version !== queuedInput.version)
        this.reportBlockedInput(queuedInput, blockedInputFailureMessage(queuedInput, undefined, accountPlanStore));
      this.store.returnedInput = { runId: shown.runId, queuedInput };
      return;
    }
    if (!input) {
      // Admitted history is owned by canonical conversation pagination.
      if (queuedInput.state === "admitted" || queuedInput.state === "steered" || shown) return;
      input = {
        id: queuedInput.inputId, replyTo: queuedInput.replyTo, text: queuedInput.prompt || queuedInput.content.filter(item => item.type === "text").map(item => item.text).join("\n"),
        attachments: queuedInput.content.flatMap(item => item.attachmentId && (item.type === "image" || item.type === "file") ? [{
          id: item.attachmentId,
          reference: { attachmentId: item.attachmentId },
          name: item.name || t("agent.conversation.attachmentFallbackName"),
          ...(item.mimeType ? { mimeType: item.mimeType } : {}),
          type: item.type,
          status: "ready" as const,
        }] : []), status: "accepted", error: "", createdAtUnixMs: Number(queuedInput.acceptedAtUnixMs),
        transcriptAnchorOrdinal: this.maxCanonicalOrdinal,
      };
      this.store.pendingInputs.push(input);
      this.inputs.set(input.id, { files: new Map(), abort: new AbortController(), prepared: true, submitted: true, confirmed: true });
    } else if (queuedInput.content?.length && input.attachments.length) {
      const blocks = queuedInput.content.filter(b => b.attachmentId && (b.type === "image" || b.type === "file"));
      for (const a of input.attachments) {
        if (a.reference?.attachmentId) continue;
        const idx = blocks.findIndex(b => b.type === a.type && (!b.name || b.name === a.name));
        if (idx < 0) continue;
        const [b] = blocks.splice(idx, 1);
        a.reference = { attachmentId: b!.attachmentId! };
        if (b!.mimeType && !a.mimeType) a.mimeType = b!.mimeType;
      }
    }
    input.queuedInput = queuedInput;
    input.commandId = queuedInput.receipt?.id || undefined;
    input.runId = queuedInput.runId || undefined;
    if (queuedInput.state === "steered") input.steerRunId = queuedInput.runId;
    this.confirmInput(input, this.inputs.get(input.id)!, blocked);
    if (blocked) {
      input.status = "failed";
      input.error = blockedInputFailureMessage(queuedInput, undefined, accountPlanStore);
      if (queuedInput.errorClass === "FAILURE_CLASS_COMPUTER_DELETED") this.markComputerDeleted();
      if (newFailure) {
        const receipt = this.inputs.get(input.id)!;
        receipt.onQueueInvalidated?.();
        // Later cancellation of this blocked input must not undo a replacement answer.
        delete receipt.onQueueInvalidated;
        this.reportBlockedInput(queuedInput, input.error);
      }
    } else if (input.status === "failed") {
      input.status = "accepted";
      input.error = "";
    }
  }
  private async queuedInputCommand(
    queuedInput: QueuedInput,
    run: (queuedInput: QueuedInput) => Promise<QueuedInput>,
    onSettled?: (canceled: boolean) => void,
  ): Promise<void> {
    const id = queuedInput.inputId;
    if (this.disposed || this.store.thread.readOnlyReason || this.store.command || this.store.queueBusyIds.includes(id)) return;
    this.store.queueBusyIds.push(id);
    this.store.commandError = "";
    const settle = (canceled: boolean) => {
      this.optimisticCanceledIds.delete(id);
      onSettled?.(canceled);
    };
    const accept = (latest: QueuedInput) => {
      settle(latest.state === "canceled");
      this.acceptQueuedInput(latest);
      this.projectInputs();
      void this.refresh();
    };
    try {
      accept(await run(queuedInput));
    } catch (error) {
      if (this.disposed) return;
      if (!unconfirmed(error)) {
        settle(false);
        this.projectInputs();
      }
      this.store.commandError = errorMessage(error);
      try {
        accept(await this.port.queuedInput(id, this.lifetime.signal));
      } catch { /* Preserve the original operation and its identity until a read succeeds. */ }
    } finally {
      if (!this.disposed) this.store.queueBusyIds = this.store.queueBusyIds.filter(item => item !== id);
    }
  }
  private projectInputs({ historyOnly = false } = {}): void {
    this.canonicalProjectionDirty = false;
    this.cancelScheduledProjection();
    this.dirtyPreviewMessageIds.clear();
    if (this.store.pendingInputs.length > 1) {
      this.store.pendingInputs.sort((a, b) => a.queuedInput && b.queuedInput
        ? (BigInt(a.queuedInput.acceptedOrder) < BigInt(b.queuedInput.acceptedOrder) ? -1 : BigInt(a.queuedInput.acceptedOrder) > BigInt(b.queuedInput.acceptedOrder) ? 1 : 0)
        : a.createdAtUnixMs - b.createdAtUnixMs);
    }
    if (this.store.pendingInputs.length > 0) {
      for (const input of [...this.store.pendingInputs]) {
        const receipt = this.inputs.get(input.id)!;
        // A bubble is matched only by its input identity or the Receipt that accepted it.
        const canonical = canonicalInputFor(input, this.canonicalMessages);
        if (canonical) {
          const preservedPreviewUrls = new Set<string>();
          const bound = canonical.input?.content?.filter(block => block.attachmentId) ?? [];
          for (const [index, item] of input.attachments.entries()) {
            // A cited sidebar image may already be on screen via a signed URL.
            const imageUrl = item.previewFallbackUrl && isImageDecoded(item.previewFallbackUrl) && !isImageDecoded(item.previewUrl)
              ? item.previewFallbackUrl
              : item.previewUrl;
            const preview = item.type === "image" ? imageUrl
              : item.videoPreviewUrl?.startsWith("blob:") ? item.videoPreviewUrl : undefined;
            if (!preview) continue;
            const saved = bound[index];
            const attachmentId = item.reference?.attachmentId ??
              (saved?.type === item.type && saved.name === item.name ? saved.attachmentId : undefined);
            if (!attachmentId) continue;
            this.historicalAttachments.setLocalPreview(attachmentId, preview);
            if (preview.startsWith("blob:")) preservedPreviewUrls.add(preview);
          }
          this.confirmInput(input, receipt);
          this.releaseInput(input, preservedPreviewUrls);
        }
      }
    }
    this.pruneGuidanceMessageQuotes();
    const view = projectThreadInputView({
      threadId: this.store.thread.id, canonical: this.canonicalMessages,
      runs: this.store.runs, pending: this.store.pendingInputs,
      attachments: this.historicalAttachments.store.items,
      guidanceMessageQuotes: this.guidanceMessageQuotes,
      editableLocalIds: this.store.pendingInputs.length > 0
        ? new Set(this.store.pendingInputs.filter(input => input.status === "queued" && !this.inputs.get(input.id)!.submitted).map(input => input.id))
        : new Set(),
      readOnly: !!this.store.thread.readOnlyReason,
    });
    this.reconcileStoreMessages(this.focusedSlice?.messages ?? view.messages);
    const prevRuns = this.store.conversationRuns;
    if (
      prevRuns.length !== view.runs.length ||
      prevRuns.some((item, index) => item !== view.runs[index])
    ) {
      this.store.conversationRuns = view.runs;
    }
    this.store.preparingInputId = view.preparingInputId;
    this.store.startingRun = view.startingRun;
    const nextQueuedInputs = view.queue
      .filter(input => !this.optimisticCanceledIds.has(input.id));
    if (!sameQueuedInputs(this.store.queuedInputs, nextQueuedInputs)) {
      this.store.queuedInputs = nextQueuedInputs;
    }
    let sendUnconfirmed = false;
    let sendReconciling = false;
    let sendUnconfirmedError = "";
    for (const input of this.store.pendingInputs) {
      if (input.status === "unconfirmed") {
        sendUnconfirmed = true;
        if (input.reconciling) sendReconciling = true;
        else if (!sendUnconfirmedError && input.error) sendUnconfirmedError = input.error;
      }
    }
    if (sendReconciling) this.store.sendReconciling = true;
    this.store.sendUnconfirmedError = sendReconciling ? "" : sendUnconfirmedError;
    this.store.sendUnconfirmed = sendUnconfirmed;
    if (!sendReconciling) this.store.sendReconciling = false;
    this.store.inputBusy = this.store.pendingInputs.some(input => !["accepted", "failed"].includes(input.status));
    if (historyOnly) return;
    for (const queued of view.queue) {
      for (const block of queued.content) {
        if (block.type === "image" && block.attachmentId && !this.historicalAttachments.store.items[block.attachmentId]) {
          void this.historicalAttachments.prepare(block.attachmentId).then(() => { if (!this.disposed) this.projectInputs(); });
        }
      }
    }
    if (this.runsDirty || this.stopRequestedAt.size > 0) {
      this.runsDirty = false;
      this.trackStop();
    }
    // Realtime confirmation can unblock inputs waiting behind an uncertain admission.
    if (!this.store.sendUnconfirmed && this.store.pendingInputs.some(input => input.status === "queued")) queueMicrotask(() => { if (!this.disposed) void this.drainInputs(); });
    this.syncConvergence();
  }
  async stopBackgroundTask(taskId: string): Promise<void> {
    if (this.disposed || this.store.stoppingTaskIds.includes(taskId)) return;
    this.store.stoppingTaskIds = [...this.store.stoppingTaskIds, taskId];
    this.store.commandError = "";
    try {
      await this.port.stopBackgroundTask(this.store.thread.id, taskId, this.lifetime.signal);
    } catch (error) {
      if (!this.disposed) this.store.commandError = errorMessage(error);
    } finally {
      if (!this.disposed) this.store.stoppingTaskIds = this.store.stoppingTaskIds.filter(id => id !== taskId);
    }
  }
  /** Bounds the stopping state: it either settles or becomes an explicit unknown. */
  private trackStop(): void {
    const run = this.activeRun;
    if (this.stopTimer) clearTimeout(this.stopTimer);
    this.stopTimer = null;
    // Asked for on another page or before a reload.
    if (run?.stopRequested && !this.stopRequestedAt.has(run.id)) this.stopRequestedAt.set(run.id, performance.now());
    const requestedAt = run ? this.stopRequestedAt.get(run.id) : undefined;
    if (!run) {
      this.store.stopOutcome = "";
      if (this.stopRequestedAt.size > 0) {
        const latestRun = this.store.runs.at(-1)?.run;
        this.stopRequestedAt.clear();
        this.onStopLifecycle?.onSettled(this.store.thread.id, latestRun?.state);
      }
      return;
    }
    if (requestedAt === undefined && run.state !== "cancel_requested") {
      this.store.stopOutcome = "";
      return;
    }
    const now = performance.now();
    this.store.stopOutcome = stopOutcome(run.state, requestedAt, now);
    if (this.store.stopOutcome === "stopping" && requestedAt !== undefined && !this.disposed)
      this.stopTimer = setTimeout(() => { this.stopTimer = null; this.trackStop(); }, Math.max(0, requestedAt + STOP_SETTLE_MS - now));
  }
  /**
   * Runs one control operation. dokod does not deduplicate it, so it is never
   * replayed: an unconfirmed result rereads the conversation once and shows
   * the real state, and the user decides whether to repeat the operation.
   * `applied` recognizes the operation's effect in the observed state.
   */
  private async command(
    key: string,
    run: () => Promise<Receipt | Interaction | Run>,
    applied: () => boolean = () => false,
    options?: { readonly allowReadOnly?: boolean },
  ): Promise<void> {
    const queueId = key.startsWith("queue-") ? key.slice(key.indexOf(":") + 1) : null;
    const blockedByReadOnly =
      Boolean(this.store.thread.readOnlyReason) &&
      !(options?.allowReadOnly && this.store.thread.readOnlyReason === "guest_conversation");
    if (this.store.command || this.disposed || blockedByReadOnly || (queueId && this.store.queueBusyIds.includes(queueId))) return;
    if (queueId) this.store.queueBusyIds.push(queueId);
    else this.store.command = key;
    this.store.commandError = "";
    try {
      const result = await run();
      if (this.disposed) return;
      // Control receipts are execution tracking; the conversation shows their effect.
      if (!("order" in result))
        this.store.interactions = upsert(
          this.store.interactions,
          result,
          (item) => item.id,
        );
      await this.refresh();
    } catch (error) {
      if (this.disposed) return;
      // A realtime fact already confirmed the operation before its reply failed.
      if (applied()) return;
      if (unconfirmed(error)) {
        await this.refresh();
        if (!this.disposed) this.store.commandError = applied() ? "" : errorMessage(error);
        return;
      }
      this.store.commandError = errorMessage(error);
      await this.refreshArchivedRefusal(error);
      if (queueId) void this.refresh();
    } finally {
      if (!this.disposed) {
        if (queueId) this.store.queueBusyIds = this.store.queueBusyIds.filter(id => id !== queueId);
        else this.store.command = "";
      }
    }
  }
  cancel(runId?: string): Promise<void> {
    const run = runId ? this.store.runs.find(item => item.run.id === runId)?.run : this.activeRun;
    // A delivered stop in progress is not repeated; an unknown one may be.
    return run && isRunning(run) && !(run.id === this.activeRun?.id && this.store.stopOutcome === "stopping")
      ? this.stop(`cancel:${run.id}`, run.id)
      : Promise.resolve();
  }
  /**
   * Explicit retry of a stop whose outcome is unknown. It is a new stop
   * request; the server wakes the computer if needed.
   */
  retryStop(): Promise<void> {
    const run = this.activeRun;
    if (!run || this.store.stopOutcome !== "unknown") return Promise.resolve();
    return this.stop(`retry-stop:${run.id}`, run.id);
  }
  /** A failed stop may be repeated at once, even when Server recorded it before failing. */
  private noteStopFailed(run: Run | undefined): void {
    if (run?.stopRequested && isRunning(run)) this.stopRequestedAt.set(run.id, performance.now() - STOP_SETTLE_MS);
    else if (run) this.stopRequestedAt.delete(run.id);
    this.trackStop();
  }
  /** Shows "stopping" until the Run settles or the settling bound passes. */
  private stop(key: string, runId: string): Promise<void> {
    return this.command(key, async () => {
      this.stopRequestedAt.set(runId, performance.now());
      this.trackStop();
      const optimisticToken = this.onStopLifecycle?.onStart(this.store.thread.id, runId) ?? null;
      try {
        const result = await this.port.cancel(runId, this.lifetime.signal);
        if (
          result.receipt?.state &&
          ["completed", "failed", "canceled", "interrupted"].includes(result.receipt.state)
        ) {
          this.onStopLifecycle?.onSettled(this.store.thread.id, result.receipt.state);
        }
        return result.receipt;
      } catch (error) {
        this.stopRequestedAt.delete(runId);
        // The stop failed; the Run may still have ended on its own.
        await this.refresh();
        const currentRun = this.store.runs.find(item => item.run.id === runId)?.run;
        this.noteStopFailed(currentRun);
        const alreadyEnded = !currentRun || !isRunning(currentRun);
        if (alreadyEnded) {
          this.onStopLifecycle?.onSettled(this.store.thread.id, currentRun?.state);
        } else if (optimisticToken !== null) {
          this.onStopLifecycle?.onRollback(this.store.thread.id, optimisticToken);
        }
        throw error;
      }
    }, () => {
      const run = this.store.runs.find(item => item.run.id === runId)?.run;
      return !run || !isRunning(run) || run.state === "cancel_requested";
    }, { allowReadOnly: true });
  }
  async answer(
    interaction: Interaction,
    answer: InteractionAnswer,
  ): Promise<void> {
    if (this.store.command || this.disposed || this.store.thread.readOnlyReason) return;
    this.exitHistoryFocusOnWrite({ projectHistoryOnly: true });
    this.store.command = `answer:${interaction.id}`;
    this.store.commandError = "";
    try {
      const result = await this.port.answer(
        interaction.runId,
        interaction.id,
        answer,
        this.lifetime.signal,
      );
      if (this.disposed) return;
      this.store.interactions = upsert(
        this.store.interactions,
        result,
        (item) => item.id,
      );
      await this.refresh();
    } catch (error) {
      if (this.disposed) return;
      if (unconfirmed(error)) {
        // The answer may have been taken: show the question as dokod has it now.
        await this.refresh();
        const current = this.store.interactions.find(item => item.id === interaction.id);
        if (!this.disposed && current?.status === "pending") this.store.commandError = errorMessage(error);
        return;
      }
      this.store.commandError = errorMessage(error);
      await this.refreshArchivedRefusal(error);
    } finally {
      if (!this.disposed) this.store.command = "";
    }
  }
  /** Applies a lifecycle reply (close, reopen, delete) the Account received for this Thread. */
  noteThreadStatus(status: Thread["status"]): void {
    if (this.disposed || this.store.thread.status === status) return;
    this.store.thread = { ...this.store.thread, status };
    this.syncActiveDraftToStore();
  }
  /** Reflects a 0-latency optimistic stop initiated outside this ThreadService (e.g. HomeTasksPanel). */
  noteExternalStopRequested(): void {
    if (this.disposed) return;
    const run = this.activeRun;
    if (run) {
      this.stopRequestedAt.set(run.id, performance.now());
      this.trackStop();
    }
    if (this.store.thread.currentRunState !== "cancel_requested") {
      this.store.thread = { ...this.store.thread, currentRunState: "cancel_requested" };
    }
  }
  /** Rolls back an optimistic external stop when the stop request failed. */
  rollbackExternalStopRequested(previousRunState: string | undefined): void {
    if (this.disposed) return;
    const run = this.activeRun;
    if (run) this.noteStopFailed(run);
    if (this.store.thread.currentRunState === "cancel_requested") {
      this.store.thread = { ...this.store.thread, currentRunState: previousRunState };
    }
  }
  noteThreadPinned(pinned: boolean | undefined): void {
    if (!this.disposed && this.store.thread.pinned !== pinned) {
      this.store.thread = { ...this.store.thread, pinned };
    }
  }
  /** Applies updated linked pull requests observed by the Account for this Thread. */
  noteThreadPullRequests(pullRequests: Thread["pullRequests"]): void {
    if (this.disposed) return;
    const next = withPullRequests(this.store.thread, pullRequests);
    if (next !== this.store.thread) {
      this.store.thread = next;
    }
  }
  private publishThreadConfirmation(thread: Thread, sequence: number): void {
    if (sequence > (this.store.threadConfirmation?.sequence ?? 0)) {
      this.store.threadConfirmation = { sequence, thread };
    }
  }
  private normalizeThread(thread: Thread): Thread {
    // Older history and responses cannot undo archival, downgrade model use, or unmerge pull requests.
    const known = this.store.thread;
    const stale = compareThreadVersion(thread.version, known.version) === -1;
    const [base, other] = stale ? [known, thread] : [thread, known];
    const readOnlyReason = known.readOnlyReason || thread.readOnlyReason;
    let next = withLatestRunModel(
      readOnlyReason && base.readOnlyReason !== readOnlyReason ? { ...base, readOnlyReason } : base,
      other.latestRunModel,
    );
    const progress = mergeThreadProgress(next.progress, other.progress);
    const currentRunState =
      next.currentRunState ??
      (!next.progress?.runId || !other.progress?.runId || next.progress.runId === other.progress.runId
        ? other.currentRunState
        : undefined);
    if (progress !== next.progress || currentRunState !== next.currentRunState) {
      next = {
        ...next,
        ...(progress ? { progress } : {}),
        ...(currentRunState ? { currentRunState } : {}),
      };
    }
    return withMergedThreadFields(next, {
      version: newestThreadVersion(next.version, other.version),
      gitSummary: !other.workspaceComputerId || next.workspaceComputerId === other.workspaceComputerId
        ? preferNewerGitSummary(next.gitSummary, other.gitSummary, true)
        : next.gitSummary,
      preview: mergeThreadPreview(next, other.preview),
      pullRequests:
        thread.pullRequests === undefined
          ? (!stale && known.pullRequests?.length ? known.pullRequests : undefined)
          : stale && known.pullRequests !== undefined
            ? preserveMergedPullRequests(known.pullRequests, thread.pullRequests)
            : preserveMergedPullRequests(thread.pullRequests, known.pullRequests),
    });
  }
  private updateThread(thread: Thread): void {
    this.store.thread = this.normalizeThread(thread);
    this.syncActiveDraftToStore();
    this.composer.acceptThread();
  }
  /** The Thread's computer is gone: it can only be read from now on. */
  private markComputerDeleted(): void {
    // Router conversations migrate onto the account's saved RouterProfile on the
    // next Turn rather than becoming permanently read-only when a computer is deleted.
    if (this.store.thread.origin === "router" || this.store.thread.readOnlyReason) return;
    this.updateThread({ ...this.store.thread, readOnlyReason: "computer_deleted" });
  }
  private async refreshArchivedRefusal(error: unknown): Promise<void> {
    if (this.disposed || !isArchivedRefusal(error)) return;
    this.updateThread({ ...this.store.thread, readOnlyReason: "archived_router" });
    this.onThreadEntity(this.store.thread);
    this.store.commandError = t("agent.errors.routerArchivedReadOnly");
    await this.refresh();
  }
  private refreshLiveDemandIfStale(skipAutoRefresh = false): boolean {
    if (this.disposed || !this.observing || !this.liveWanted) return false;
    const stale =
      this.leaseRecoveryRequired ||
      (this.leaseTtlMs > 0 && this.leaseRemainingMs() <= LIVE_DEMAND_RECOVERY_MARGIN_MS);
    if (!stale) return false;
    if (this.leaseTimer !== null) clearTimeout(this.leaseTimer);
    this.leaseTimer = null;
    void this.retainLive(skipAutoRefresh);
    return true;
  }
  retainLive(skipAutoRefresh = false): Promise<void> {
    if (this.disposed) return Promise.resolve();
    this.liveWanted = true;
    if (this.leaseRequest) return this.leaseRequest;
    if (this.leaseTimer !== null) return Promise.resolve();
    const leaseId = this.leaseId ?? crypto.randomUUID();
    const generation = this.leaseGeneration;
    this.leaseId = leaseId;
    const requestStartWall = Date.now();
    const requestStartMono = monotonicNowMs();
    const request = (async () => {
      try {
        const lease = await withTimeoutAbort(
          (reqSignal) =>
            this.port.demand(
              this.store.thread.id,
              this.clientId,
              leaseId,
              reqSignal,
            ),
          this.lifetime.signal,
          SYNC_CHANGES_TIMEOUT_MS,
          t("agent.errors.changesPaginationStalled"),
        );
        this.onSignInChecked?.(false);
        if (
          this.disposed ||
          !this.liveWanted ||
          this.leaseId !== leaseId ||
          generation !== this.leaseGeneration
        ) {
          this.releaseLease(leaseId);
          return;
        }
        const hadLeaseBefore = this.leaseIssuedWall > 0;
        const ttlMs = liveDemandTtlMs(lease.expiresAt, requestStartWall);
        const recover =
          this.leaseRecoveryRequired ||
          (this.leaseTtlMs > 0 && this.leaseRemainingMs() <= LIVE_DEMAND_RECOVERY_MARGIN_MS);
        this.leaseIssuedWall = requestStartWall;
        this.leaseIssuedMono = requestStartMono;
        this.leaseTtlMs = ttlMs;
        this.leaseRecoveryRequired = false;
        this.leaseTimer = setTimeout(() => {
          this.leaseTimer = null;
          void this.retainLive();
        }, liveDemandRenewDelayMs(ttlMs));
        if (recover && !skipAutoRefresh) {
          void this.refresh();
        } else if (
          hadLeaseBefore &&
          !skipAutoRefresh &&
          this.observing &&
          this.cursor !== null &&
          !this.syncing
        ) {
          // Routine 4-minute lease renewal piggybacks a lightweight cursor check
          // so even idle pure-receiver threads recover dropped tails at zero extra timer cost.
          void this.refreshInternal(undefined, true, false);
        } else if (
          !hadLeaseBefore &&
          !skipAutoRefresh &&
          this.observing &&
          this.cursor !== null &&
          !this.syncing &&
          (this.buffered.length > 0 || this.hasBusyConvergenceWork())
        ) {
          // Seal any gap if the initial lease finished after synchronizeOnce moved on.
          void this.refreshInternal(undefined, true);
        }
      } catch (error) {
        const signedOut = isSignInRefusal(error);
        if (signedOut) this.onSignInChecked?.(true);
        if (
          !this.disposed &&
          this.liveWanted &&
          generation === this.leaseGeneration
        ) {
          this.leaseRecoveryRequired = true;
          // Only signing in again helps, so the next try waits for the user to return to the page.
          if (signedOut) {
            if (this.observing && (this.store.catchUp === "syncing" || this.hasBusyConvergenceWork())) {
              this.endCatchUp("failed");
            }
            return;
          }
          this.leaseTimer = setTimeout(() => {
            this.leaseTimer = null;
            void this.retainLive();
          }, 10000);
        }
      }
    })().finally(() => {
      if (this.leaseRequest !== request) return;
      this.leaseRequest = null;
      // A page can leave and return while the old registration is still in flight.
      // Join its release, then register the new page lease before the new snapshot.
      if (
        !this.disposed &&
        this.liveWanted &&
        generation !== this.leaseGeneration
      )
        return this.retainLive();
    });
    this.leaseRequest = request;
    return request;
  }
  private releaseLease(leaseId: string): void {
    const release = this.port
      .releaseDemand(
        this.store.thread.id,
        this.clientId,
        leaseId,
        AbortSignal.timeout(5000),
      )
      .catch(() => {
        /* Server lease expiration bounds a disconnected page's remaining demand. */
      });
    this.releases.add(release);
    void release.finally(() => this.releases.delete(release));
  }
  /**
   * Trims paginated older history back to a server-cursor-backed recent window
   * when leaving a preserved Thread view, without disturbing historyFocus.
   */
  private trimHeldMessages(): void {
    if (
      this.store.historyFocus ||
      this.focusedSlice ||
      this.store.loadingOlder ||
      this.canonicalMessages.length <= HELD_MESSAGES_TRIM_THRESHOLD ||
      this.historyPageBoundaries.length === 0
    ) {
      return;
    }
    let chosenBoundaryIndex = -1;
    let chosenCutIndex = -1;
    for (let index = this.historyPageBoundaries.length - 1; index >= 0; index -= 1) {
      const boundary = this.historyPageBoundaries[index]!;
      const cutIndex = this.canonicalMessages.findIndex((item) => item.id === boundary.firstMessageId);
      if (cutIndex <= 0) continue;
      chosenBoundaryIndex = index;
      chosenCutIndex = cutIndex;
      if (this.canonicalMessages.length - cutIndex >= HELD_MESSAGES_KEEP_WINDOW) {
        break;
      }
    }
    if (chosenBoundaryIndex < 0 || chosenCutIndex <= 0) {
      return;
    }
    const chosenBoundary = this.historyPageBoundaries[chosenBoundaryIndex]!;
    const prevHistoryCursor = this.historyCursor;
    const prevHasMore = this.store.hasMore;
    const viewMode = this.loadedViewMode ?? this.viewMode;

    // Recycle trimmed page slices into the non-reactive cold buffer (ordered
    // newest-trimmed first) so returning to this thread and scrolling back up
    // hits memory immediately without re-fetching from the server.
    const recycled: BufferedOlderPage[] = [];
    const buildPage = (
      slice: ConversationMessage[],
      cursor: string,
      nextHistoryCursor: string,
      hasMore: boolean,
    ): BufferedOlderPage => {
      const runIds = new Set<string>();
      for (const message of slice) {
        if (message.runId) runIds.add(message.runId);
      }
      return {
        cursor,
        viewMode,
        headGeneration: this.historyHeadGeneration,
        messages: slice,
        runs: this.store.runs.filter((result) => runIds.has(result.run.id)),
        interactions: this.store.interactions.filter((item) => runIds.has(item.runId)),
        nextHistoryCursor,
        hasMore,
        omittedStepRunIds: Object.keys(this.store.omittedSteps).filter((id) => runIds.has(id)),
      };
    };

    // Walk boundaries from chosenBoundaryIndex down to 0 to split trimmed
    // messages along their original server-cursor page boundaries.
    let upperCut = chosenCutIndex;
    let upperCursor = chosenBoundary.historyCursor;
    for (let idx = chosenBoundaryIndex - 1; idx >= 0 && upperCut > 0; idx -= 1) {
      const boundary = this.historyPageBoundaries[idx]!;
      const lowerCut = this.canonicalMessages.findIndex((item) => item.id === boundary.firstMessageId);
      if (lowerCut < 0 || lowerCut >= upperCut) continue;
      const slice = this.canonicalMessages.slice(lowerCut, upperCut);
      if (slice.length > 0) {
        const isOldestSlice = lowerCut === 0;
        recycled.push(
          buildPage(
            slice,
            upperCursor,
            isOldestSlice ? prevHistoryCursor : boundary.historyCursor,
            isOldestSlice ? prevHasMore : true,
          ),
        );
        upperCut = lowerCut;
        upperCursor = boundary.historyCursor;
      }
    }
    if (upperCut > 0) {
      const slice = this.canonicalMessages.slice(0, upperCut);
      if (slice.length > 0) {
        recycled.push(buildPage(slice, upperCursor, prevHistoryCursor, prevHasMore));
      }
    }

    this.olderPrefetchAbort?.abort();
    this.olderPrefetchAbort = null;
    this.olderPrefetchRequest = null;
    this.olderPrefetchBudgetExhausted = null;
    const retainedPrefetch =
      recycled.length > 0 &&
      this.prefetchedPages.length > 0 &&
      this.prefetchedPages[0]!.cursor === prevHistoryCursor &&
      this.prefetchedPages[0]!.viewMode === viewMode &&
      this.prefetchedPages[0]!.headGeneration === this.historyHeadGeneration
        ? this.prefetchedPages
        : [];
    this.prefetchedPages = [...recycled, ...retainedPrefetch];
    this.capPrefetchedPages(viewMode);
    this.dropMessagesBefore(chosenCutIndex, chosenBoundary.historyCursor);
  }
  /** Lets go of the messages before `cutIndex`, whose page `historyCursor` reads, with the Runs only they show. */
  private dropMessagesBefore(cutIndex: number, historyCursor: string): void {
    const firstMessage = this.canonicalMessages[cutIndex]!;
    const firstMessageId = firstMessage.id;
    const matchedBoundary = this.historyPageBoundaries.find((b) => b.firstMessageId === firstMessageId);
    const nextStart =
      parsePositiveOrdinal(matchedBoundary?.windowStartOrdinal) ?? parsePositiveOrdinal(firstMessage.ordinal);
    const cutRunIds = new Set(this.canonicalMessages.slice(0, cutIndex).map((message) => message.runId));
    this.setCanonicalMessages(this.canonicalMessages.slice(cutIndex));
    for (const id of cutRunIds) this.loadedStepRunIds.delete(id);
    // A Run cut in two may have lost steps it still shows a row to unfold for.
    this.markStepsOmitted([...new Set(this.canonicalMessages.map((message) => message.runId))].filter((id) => id && cutRunIds.has(id)));
    this.liveWindowStartOrdinal = nextStart;
    this.historyPageBoundaries = [
      { firstMessageId, historyCursor, ...(nextStart !== null ? { windowStartOrdinal: nextStart } : {}) },
      ...this.historyPageBoundaries.filter((boundary) => (this.canonicalMessageIndex.get(boundary.firstMessageId) ?? 0) > 0),
    ];
    this.historyCursor = historyCursor;
    this.store.hasMore = true;
    this.store.olderError = "";
    const keptRunIds = new Set<string>();
    for (const message of this.canonicalMessages) {
      if (message.runId) keptRunIds.add(message.runId);
    }
    // A Run that just failed or stopped may have no message yet; it is as recent as those kept.
    const firstOrder = this.firstHeldRunOrder();
    const latestRunId = this.store.runs.at(-1)?.run.id;
    this.setRuns(
      this.store.runs.filter(({ run }) => {
        if (keptRunIds.has(run.id) || isRunning(run) || run.id === latestRunId) return true;
        const order = runOrderOf(run);
        return firstOrder !== null && order !== null && order > firstOrder;
      }),
    );
    const activeRunIds = new Set(this.store.runs.map((result) => result.run.id));
    this.store.interactions = this.store.interactions.filter(
      (interaction) => interaction.status === "pending" || activeRunIds.has(interaction.runId),
    );
    this.projectInputs({ historyOnly: true });
  }
  guardTrim(guard: TrimGuard): () => void {
    this.trimGuards.add(guard);
    return () => this.trimGuards.delete(guard);
  }
  get trimDue(): boolean {
    return (
      this.liveMessagesSinceTrim >= LIVE_MESSAGES_PER_TRIM &&
      this.canonicalMessages.length > HELD_MESSAGES_TRIM_THRESHOLD
    );
  }
  /** Nothing is running, waiting, being read, or still on its way to the screen. */
  private isQuiet(): boolean {
    const { store } = this;
    return (
      !this.disposed && this.observing && this.trimDue &&
      store.phase === "ready" && store.snapshotAuthoritative && store.liveSynced === true &&
      this.cursor !== null && !this.syncing && !this.syncAgain && this.snapshotRequest === null &&
      this.loadedViewMode === this.viewMode && !this.hasPendingRecoveryCursor() &&
      !this.canonicalProjectionDirty && this.pendingProjectionFrame === null && !this.projectionDeferredWhileHidden &&
      !this.hasHistoryFocusState() && !store.loadingOlder &&
      !this.localActiveRun() && this.stopRequestedAt.size === 0 && !store.command &&
      store.pendingInputs.length === 0 && store.queuedInputs.length === 0 && !store.returnedInput &&
      !store.preparingInputId && !store.startingRun && !store.inputBusy && !store.sendUnconfirmed && this.sendRequest === null &&
      !store.interactions.some((interaction) => interaction.status === "pending")
    );
  }
  /** The newest round start everything before which may go now. */
  private trimCut(): ConversationMessage | null {
    if (!this.isQuiet() || this.trimGuards.size === 0) return null;
    const checks: ReturnType<TrimGuard>[] = [];
    for (const guard of this.trimGuards) {
      const mayStartAt = guard();
      if (!mayStartAt) return null;
      checks.push(mayStartAt);
    }
    const replyTarget = findMessageForJumpTarget(this.canonicalMessages, this.store.replyTo?.target.messageId ?? "");
    const replyIndex = replyTarget && this.canonicalMessageIndex.get(replyTarget.id);
    const orderedRunIds = new Set(this.store.runs.filter(({ run }) => runOrderOf(run) !== null).map(({ run }) => run.id));
    for (const index of wholeRunStarts(this.canonicalMessages, HELD_MESSAGES_KEEP_WINDOW)) {
      const cut = this.canonicalMessages[index]!;
      if (replyIndex !== undefined && replyIndex < index) continue;
      if (orderedRunIds.has(cut.runId) && checks.every((mayStartAt) => mayStartAt!(cut))) return cut;
    }
    return null;
  }
  /**
   * Lets go of early whole rounds of a conversation left open; scrolling up reads them again. Anything that happens
   * while the way back to them is read leaves the conversation as it is, to be trimmed at the next quiet moment.
   */
  trimOldMessages(): Promise<void> {
    // Asked again meanwhile: something arrived, which ends the request under way without trimming.
    if (this.trimRequest) return this.trimRequest.then(() => this.trimOldMessages());
    const cut = this.trimCut();
    if (!cut) return Promise.resolve();
    const { observation, syncGeneration, cursor, historyCursor } = this;
    const { signal, dispose } = combineAbortSignals([
      this.readSignal, AbortSignal.timeout(MESSAGE_CONTEXT_TIMEOUT_MS),
    ]);
    const request = this.port
      .messageContext(this.store.thread.id, cut.id, signal, {
        // A round can start with a message only the full view lists; the way back does not depend on the view.
        ...this.snapshotOptions(this.viewMode, 1),
        viewMode: "full",
      })
      .then((page) => {
        if (
          signal.aborted || observation !== this.observation || syncGeneration !== this.syncGeneration ||
          cursor !== this.cursor || historyCursor !== this.historyCursor ||
          page.messages.length !== 1 || page.messages[0]!.id !== cut.id ||
          !page.hasMore || !page.nextHistoryCursor || this.trimCut()?.id !== cut.id
        ) {
          return;
        }
        this.clearOlderPrefetch();
        this.dropMessagesBefore(this.canonicalMessageIndex.get(cut.id)!, page.nextHistoryCursor);
        this.earlyRoundsDropped = true;
        this.liveMessagesSinceTrim = 0;
      })
      .catch(() => {
        /* The messages stay; the next quiet moment tries again. */
      })
      .finally(() => {
        dispose();
        this.trimRequest = null;
      });
    this.trimRequest = request;
    return request;
  }
  pauseLive(preserveView = false): void {
    const active = this.localActiveRun();
    if (active) {
      this.pausedWithActiveRun = true;
      this.pausedActiveRunId = active.id;
      this.pausedActiveRunCreatedAtMs = Date.parse(active.createdAt ?? "");
      this.pausedPriorRunIds = new Set(
        this.store.runs
          .map((result) => result.run.id)
          .filter((id) => id && id !== active.id),
      );
    } else if (preserveView) {
      this.pausedWithActiveRun = false;
      this.pausedActiveRunId = null;
      this.pausedActiveRunCreatedAtMs = Number.NaN;
      this.pausedPriorRunIds.clear();
    }
    this.detachObservationListeners();
    this.activeDraft.flush();
    this.cancelScheduledProjection();
    this.prewarm.cancel();
    if (this.idleOlderPrefetchTimer !== null) {
      clearTimeout(this.idleOlderPrefetchTimer);
      this.idleOlderPrefetchTimer = null;
    }
    this.pendingPrefetch = null;
    if (!preserveView) {
      this.hydratedFromDisk = false;
      this.diskHydrationStarted = false;
      this.historicalAttachments.clear();
      this.runOutputs.clear();
      this.pageResourcePreloader.clear();
    } else {
      this.runOutputs.pause();
      this.pageResourcePreloader.cancel();
    }
    this.observing = false;
    this.store.liveSynced = false;
    this.endCatchUp();
    this.observation.abort();
    this.previewWaiting.clear();
    this.olderPrefetchAbort?.abort();
    this.olderPrefetchAbort = null;
    this.olderPrefetchRequest = null;
    this.focusRequest?.abort();
    this.focusRequest = null;
    this.cancelNewer();
    this.store.locatingMessage = false;
    this.store.loadingOlder = false;
    this.readChangesBeforeRealtime = false;
    if (!preserveView) {
      this.threadCurrent = false;
      this.cursor = null;
      this.loadedViewMode = null;
      this.canonicalViewMode = null;
      this.viewMode = this.store.thread.origin === "router" ? "dialogue" : "outline";
      this.historyCursor = "";
      this.historyHeadGeneration += 1;
      this.liveWindowStartOrdinal = null;
      this.historyPageBoundaries = [];
      this.earlyRoundsDropped = false;
      this.liveMessagesSinceTrim = 0;
      this.clearOlderPrefetch();
    }
    this.buffered = [];
    if (!preserveView) {
      this.dirtyPreviewMessageIds.clear();
      this.canonicalProjectionDirty = false;
      this.setCanonicalMessages([]);
      this.loadedStepRunIds.clear();
      this.store.omittedSteps = {};
      this.store.choiceAnswerEvidence = {};
      this.runsDirty = true;
      this.focusedSlice = null;
      this.store.focusedRuns = [];
      this.store.focusedInteractions = [];
      this.projectedMessages = [];
      this.store.messages = [];
      this.store.conversationRuns = [];
      this.store.preparingInputId = null;
      this.store.startingRun = null;
      this.setRuns([]);
      this.store.interactions = [];
      this.store.phase = "loading";
      this.store.snapshotAuthoritative = false;
      this.store.hasMore = false;
      this.store.historyFocus = undefined;
      this.store.matchTerms = [];
      this.store.locateQuote = undefined;
      this.store.scrollTarget = undefined;
      this.store.revealedMessageId = undefined;
      this.store.olderError = "";
    } else {
      this.trimHeldMessages();
    }
    this.convergence.stop();
    this.recoveryTargetCursor = null;
    this.lastContradictionSnapshotKey = null;
    this.inputsLeftQueue = new Set();
    this.liveWanted = false;
    this.leaseGeneration += 1;
    this.leaseIssuedWall = 0;
    this.leaseIssuedMono = null;
    this.leaseTtlMs = 0;
    this.leaseRecoveryRequired = false;
    if (this.leaseTimer !== null) clearTimeout(this.leaseTimer);
    this.leaseTimer = null;
    const leaseId = this.leaseId;
    this.leaseId = null;
    if (leaseId) this.releaseLease(leaseId);
  }
  async settled(): Promise<void> {
    await Promise.allSettled([
      ...(this.syncing ? [this.syncing] : []),
      ...(this.leaseRequest ? [this.leaseRequest] : []),
      ...(this.sendRequest ? [this.sendRequest] : []),
      ...this.releases,
      this.historicalAttachments.settled(),
    ]);
  }
  async startFind(liveContext?: () => ConversationFindLiveContext): Promise<ConversationFindService> {
    const { ConversationFindService } = await import("./conversationFindService");
    return new ConversationFindService(this.port, () => ({
      threadId: this.store.thread.id,
      live: this.canonicalMessages,
      ...liveContext?.(),
    }));
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const onSettingsDisposed = this.onComposerSettingsDisposed;
    this.composerSettings = null;
    this.onComposerSettingsDisposed = null;
    this.detachObservationListeners();
    for (const input of [...this.store.pendingInputs]) this.releaseInput(input);
    this.stopExecutionWatch?.();
    this.lifetime.abort();
    this.pauseLive();
    if (this.stopTimer) clearTimeout(this.stopTimer);
    this.stopTimer = null;
    this.stopDraftSubscription?.();
    this.stopDraftSubscription = null;
    this.activeDraft.flush();
    for (const meta of this.asideThreadMeta.values()) {
      this.websitePreparation?.release((meta.websiteComments ?? []).map(item => item.source));
    }
    this.asideThreadMeta.clear();
    if (this.ownsDraftRegistry) {
      this.draftRegistry.dispose();
    } else if (!this.activeDraft.hasLiveState()) {
      this.draftRegistry.disposeSlot(this.activeDraft.key);
    }
    this.store.attachments = [];
    this.historicalAttachments.dispose();
    this.runOutputs.dispose();
    this.pageResourcePreloader.dispose();
    this.composer.dispose();
    this.websitePreparation?.release(this.store.websiteComments.map(item => item.source));
    for (const capture of this.websiteCaptures.values()) URL.revokeObjectURL(capture.previewUrl);
    this.websiteCaptures.clear();
    this.websitePreparation = null;
    this.buffered = [];
    onSettingsDisposed?.();
  }
}

const DEFAULT_LIVE_DEMAND_TTL_MS = 180_000;
const MIN_LIVE_DEMAND_TTL_MS = 10_000;
/** The Server's ten minutes, plus a minute of clock difference. */
const MAX_LIVE_DEMAND_TTL_MS = 660_000;
const LIVE_DEMAND_RENEW_MAX_DELAY_MS = 240_000;
const LIVE_DEMAND_RECOVERY_MARGIN_MS = 5_000;
const LIVE_DEMAND_JOIN_TIMEOUT_MS = 5_000;
/** A single request may hang for minutes, so the page reports a catch-up as failed well before that. */
const CATCH_UP_DEADLINE_MS = 15_000;

/** How long a live demand lasts from its request; clocks too far apart to tell get the default. */
export function liveDemandTtlMs(expiresAt: string, requestedAt: number): number {
  const ttlMs = Date.parse(expiresAt) - requestedAt;
  return ttlMs >= MIN_LIVE_DEMAND_TTL_MS && ttlMs <= MAX_LIVE_DEMAND_TTL_MS ? ttlMs : DEFAULT_LIVE_DEMAND_TTL_MS;
}

/** Renews by half the lease, which leaves time for throttled timers and retries. */
export function liveDemandRenewDelayMs(ttlMs: number): number {
  return Math.min(LIVE_DEMAND_RENEW_MAX_DELAY_MS, ttlMs / 2);
}

function monotonicNowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function sameQueuedInputs(
  prev: readonly QueuedInputView[],
  next: readonly QueuedInputView[],
): boolean {
  if (prev.length !== next.length) return false;
  if (prev.length === 0) return true;
  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i]!;
    const b = next[i]!;
    if (
      a.id !== b.id ||
      a.localInputId !== b.localInputId ||
      a.queuedInputId !== b.queuedInputId ||
      a.text !== b.text ||
      a.canEdit !== b.canEdit ||
      a.canCancel !== b.canCancel ||
      a.canRetry !== b.canRetry ||
      a.failureDetail !== b.failureDetail ||
      a.failureResetsAtUnixMs !== b.failureResetsAtUnixMs ||
      a.planRefusal !== b.planRefusal ||
      a.busy !== b.busy ||
      a.replyTo?.target.messageId !== b.replyTo?.target.messageId ||
      a.replyTo?.target.version !== b.replyTo?.target.version ||
      a.replyTo?.excerpt !== b.replyTo?.excerpt ||
      a.content.length !== b.content.length ||
      a.images.length !== b.images.length ||
      a.files.length !== b.files.length
    ) {
      return false;
    }
    if (a.files.some((f, j) => { const g = b.files[j]!; return f.name !== g.name || f.mimeType !== g.mimeType || f.sizeBytes !== g.sizeBytes || f.attachmentId !== g.attachmentId; })) return false;
    for (let j = 0; j < a.images.length; j += 1) {
      if (
        a.images[j]!.src !== b.images[j]!.src ||
        a.images[j]!.fallbackSrc !== b.images[j]!.fallbackSrc ||
        a.images[j]!.attachmentId !== b.images[j]!.attachmentId ||
        a.images[j]!.name !== b.images[j]!.name
      ) {
        return false;
      }
    }
    for (let j = 0; j < a.content.length; j += 1) {
      const ca = a.content[j]!;
      const cb = b.content[j]!;
      if (
        ca.type !== cb.type ||
        ca.text !== cb.text ||
        ca.attachmentId !== cb.attachmentId ||
        ca.name !== cb.name
      ) {
        return false;
      }
    }
  }
  return true;
}
