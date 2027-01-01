import type { AgentComposerOptions, AgentComposerRequest, AgentThreadPrewarmTarget } from "./composer-models.js";
import type { ThreadSearchClient } from "./thread-search.js";
import type {
  Attachment,
  ChangesPage,
  ConversationMessage,
  ConversationSnapshot,
  Receipt,
  Thread,
  ThreadListPage,
  ThreadProgress,
  ThreadProgressPage,
  ThreadProgressCounts,
  ThreadDirectorySnapshot,
  ThreadProgressListSection,
  ThreadPublishedFilePreview,
  ThreadSettingsPatch,
  SubTask,
} from "./models.js";
export interface ConversationReadOptions {
  readonly summarizeTools?: boolean;
  /**
   * "outline" reads every message except RunSteps: a settled Run has only its first step, and `runSteps`
   * reads the rest of the Runs named in `omittedStepRunIds`.
   */
  readonly viewMode?: "full" | "dialogue" | "outline";
  readonly maxBodyBytes?: number;
  readonly pageSize?: number;
  readonly newerCursor?: string;
}
export type MessageContextSelector =
  | { readonly referenceKind?: never; readonly requestCardKind?: never }
  | { readonly referenceKind: string; readonly requestCardKind?: never }
  | { readonly referenceKind?: never; readonly requestCardKind: string };
export type MessageContextOptions = ConversationReadOptions & {
  readonly around?: boolean;
} & MessageContextSelector;
export interface RunStepsPage {
  readonly messages: ConversationMessage[];
  /** Absent when this page holds the last step. */
  readonly nextAfter?: string;
}
export interface BatchResolvedAttachment {
  readonly id: string;
  readonly attachment?: Attachment;
  readonly errorCode?: string;
}
export interface StopThreadResult {
  receipt?: Receipt;
  stopped?: boolean;
}

export interface MoveThreadExecutionInput extends ThreadSettingsPatch {
  agentComputerId: string;
  /** Omit to work in the Agent computer's own Workspace. */
  workspaceComputerId?: string;
  /** The Thread's main checkout comes from the managed worktree dokod recorded for cwd on the target. */
  cwd?: string;
  /** Allows interruption of an unfinished Run. */
  stopRunning?: boolean;
}

export interface ThreadClient extends ThreadSearchClient {
  /** Reads an already-running native target; never activates or renews a sandbox. */
  composerOptions(input: AgentComposerRequest, signal: AbortSignal): Promise<AgentComposerOptions>;
  composerPrewarmEnabled(signal: AbortSignal): Promise<boolean>;
  prewarmComposer(input: AgentThreadPrewarmTarget, signal: AbortSignal): Promise<void>;
  /** Requests a native next-prompt suggestion for an idle Thread after runId; never wakes a sandbox. */
  suggestPrompt(id: string, runId: string, signal: AbortSignal): Promise<{ text: string }>;
  /** Stops the current Run without closing the Thread. An idle Thread returns no receipt. */
  stop(id: string, signal: AbortSignal): Promise<StopThreadResult>;
  /**
   * Closes the Thread (an archived task): withdraws its queue, then stops its running Run and its
   * child SubTasks; stopping wakes the Cloud Computer like a stop. Reversible with reopen or any
   * new input; closing again stops again.
   */
  close(id: string, signal: AbortSignal): Promise<Thread>;
  /** Reopens a closed Thread; never wakes the Cloud Computer. */
  reopen(id: string, signal: AbortSignal): Promise<Thread>;
  /**
   * Deletes the Thread irreversibly. The receipt is completed, running (the Cloud Computer
   * deletes its native history) or failed (delete again for a new attempt).
   */
  delete(id: string, signal: AbortSignal): Promise<Receipt>;
  directory(
    options: { includeRouter?: boolean; includePreview?: boolean } | undefined,
    signal: AbortSignal,
  ): Promise<ThreadDirectorySnapshot>;
  threadsPage(
    options: { workspaceComputerId?: string; cursor?: string; limit?: number } | undefined,
    signal: AbortSignal,
  ): Promise<ThreadListPage>;
  threadsByProgress(query: {
    section: ThreadProgressListSection;
    includeRouter?: boolean;
    cursor?: string;
    limit?: number;
    includePreview?: boolean;
  }, signal: AbortSignal): Promise<ThreadProgressPage>;
  progressCounts(includeRouter: boolean, signal: AbortSignal): Promise<ThreadProgressCounts>;
  markThreadDone(id: string, runId: string, done: boolean, signal: AbortSignal): Promise<ThreadProgress>;
  thread(id: string, signal: AbortSignal, options?: { includeActivity?: boolean; includePreview?: boolean }): Promise<Thread>;
  /** Lists published files of one Thread (deduplicated by path, newest first); never wakes a sandbox. */
  publishedFiles(
    id: string,
    signal: AbortSignal,
    options?: { readonly outputKind?: "deliverable" | "normal" },
  ): Promise<readonly ThreadPublishedFilePreview[]>;
  updateThreadSettings(
    id: string,
    input: ThreadSettingsPatch,
    signal: AbortSignal,
  ): Promise<Thread>;
  /** Moves execution while preserving the Thread and its history. */
  moveExecution(id: string, input: MoveThreadExecutionInput, signal: AbortSignal): Promise<Thread>;
  renameThread(
    id: string,
    title: string,
    signal: AbortSignal,
  ): Promise<Thread>;
  setThreadPinned(threadId: string, pinned: boolean, signal: AbortSignal): Promise<Thread>;
  /**
   * Reports the owner's ReadPosition: every message through readOrdinal has been read. The position never moves
   * back. Never wakes a sandbox. Set keepalive when the page may be closing.
   */
  reportReadPosition(
    threadId: string,
    readOrdinal: string,
    signal: AbortSignal,
    options?: { readonly keepalive?: boolean },
  ): Promise<void>;
  messageContext(
    threadId: string,
    messageId: string,
    signal: AbortSignal,
    options?: boolean | MessageContextOptions,
  ): Promise<ConversationSnapshot>;
  message(
    threadId: string,
    messageId: string,
    version: string,
    signal: AbortSignal,
  ): Promise<ConversationMessage>;
  toolCall(threadId: string, messageId: string, version: string, signal: AbortSignal): Promise<ConversationMessage>;
  /** One page of a Run's steps in timeline order; `after` is the previous page's `nextAfter`. Never wakes a sandbox. */
  runSteps(
    threadId: string,
    runId: string,
    after: string | undefined,
    signal: AbortSignal,
    options?: Pick<ConversationReadOptions, "summarizeTools" | "maxBodyBytes" | "pageSize">,
  ): Promise<RunStepsPage>;
  snapshot(
    id: string,
    historyCursor: string | undefined,
    signal: AbortSignal,
    options?: boolean | ConversationReadOptions,
  ): Promise<ConversationSnapshot>;
  changes(
    id: string,
    after: string,
    signal: AbortSignal,
    options?: boolean | ConversationReadOptions,
  ): Promise<ChangesPage>;
  /** Request a short-lived attachment URL for saving instead of inline media playback. */
  attachment(id: string, signal: AbortSignal, options?: { download?: boolean }): Promise<Attachment>;
  /**
   * Resolves up to {@link MAX_BATCH_RESOLVE_ATTACHMENTS} attachment IDs in one
   * read-only POST call without waking any sandbox. Missing, invalid, or
   * inaccessible items return per-item `errorCode` instead of failing the whole batch.
   */
  batchResolveAttachments(ids: readonly string[], signal: AbortSignal): Promise<BatchResolvedAttachment[]>;
  subTask(
    threadId: string,
    childId: string,
    signal: AbortSignal,
    options?: ConversationReadOptions & {
      readonly cursor?: string;
      readonly includeConversation?: boolean;
    },
  ): Promise<SubTask>;
  stopSubTask(
    threadId: string,
    childId: string,
    signal: AbortSignal,
  ): Promise<SubTask>;
}
