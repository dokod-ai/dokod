import type { AgentExecuteClient, AssistantQuestionAnswer } from "@dokod/sdk";
import type { ClientInputOrigin, ReplyTarget, InputMentions } from "@dokod/sdk";
import type { AgentComposerOptions, AgentComposerRequest, AgentThreadPrewarmTarget, MessageContextOptions, RealtimeHintName, RealtimeHintSubscription, ThreadClient } from "@dokod/sdk";
export type { RealtimeHintName, RealtimeHintSubscription, RouterStateChange, ThreadSummary, WorkspaceGitSummaryChange } from "@dokod/sdk";
import type {
  ChangesPage,
  ConversationMessage,
  ConversationSnapshot,
  InputBlock,
  PushedChangesPage,
  QueuedInput,
  Interaction,
  InteractionAnswer,
  Receipt,
  DriveItemSummary,
} from "../domain/models";

export type ConversationReadPort = Pick<DokodPort, "snapshot" | "messageContext">;

export interface DokodPort {
  prewarmComposer(input: AgentThreadPrewarmTarget, signal: AbortSignal): Promise<void>;
  composerOptions(input: AgentComposerRequest, signal: AbortSignal): Promise<AgentComposerOptions>;
  directory: ThreadClient["directory"];
  threadsByProgress: ThreadClient["threadsByProgress"];
  progressCounts: ThreadClient["progressCounts"];
  markThreadDone: ThreadClient["markThreadDone"];
  searchThreads: ThreadClient["search"];
  findInConversation: ThreadClient["findInConversation"];
  /** Read-only dokod Drive summaries for the composer `@` picker. */
  driveItems?(query: string, signal: AbortSignal): Promise<readonly DriveItemSummary[]>;
  thread: ThreadClient["thread"];
  setThreadPinned: ThreadClient["setThreadPinned"];
  /** Saves how far the owner has read, for their other devices; never wakes a sandbox. */
  reportReadPosition: ThreadClient["reportReadPosition"];
  stopThread: ThreadClient["stop"];
  /** dokod-only and reversible; never wakes a sandbox. */
  closeThread: ThreadClient["close"];
  reopenThread: ThreadClient["reopen"];
  subTask: ThreadClient["subTask"];
  stopSubTask: ThreadClient["stopSubTask"];
  messageContext(
    threadId: string,
    messageId: string,
    signal: AbortSignal,
    options?: MessageContextOptions,
  ): Promise<ConversationSnapshot>;
  message(threadId: string, messageId: string, version: string, signal: AbortSignal): Promise<ConversationMessage>;
  toolCall(threadId: string, messageId: string, version: string, signal: AbortSignal): Promise<ConversationMessage>;
  runSteps: ThreadClient["runSteps"];
  snapshot(
    id: string,
    historyCursor: string | undefined,
    signal: AbortSignal,
    options?: {
      readonly viewMode?: "outline" | "dialogue";
      readonly maxBodyBytes?: number;
      readonly pageSize?: number;
      readonly newerCursor?: string;
    },
  ): Promise<ConversationSnapshot>;
  changes(
    id: string,
    after: string,
    signal: AbortSignal,
  ): Promise<ChangesPage>;
  uploadFile(file: File, signal: AbortSignal): Promise<string>;
  attachment: ThreadClient["attachment"];
  batchResolveAttachments: ThreadClient["batchResolveAttachments"];
  /** The files a Run published and its delivery; never wakes a sandbox. */
  runOutputs: AgentExecuteClient["runOutputs"];
  /** inputId is the bubble's identity: created with the input, reused on every retry. */
  acceptInput: AgentExecuteClient["acceptInput"];
  queuedInputs(threadId: string, after: string | undefined, signal: AbortSignal, recoveryInputIds?: readonly string[]): Promise<{ queuedInputs: QueuedInput[]; nextAfter: string }>;
  queuedInput(id: string, signal: AbortSignal): Promise<QueuedInput>;
  cancelQueuedInput(id: string, expectedVersion: string, signal: AbortSignal): Promise<QueuedInput>;
  retryQueuedInput(id: string, expectedVersion: string, signal: AbortSignal): Promise<QueuedInput>;
  steer(
    runId: string,
    inputId: string,
    content: InputBlock[],
    signal: AbortSignal,
    replyTo?: ReplyTarget,
    mentions?: InputMentions,
  ): Promise<Receipt>;
  /**
   * Messages and guidance to the personal assistant's Router Thread. The
   * assistant records and prepares them, then hands them to the Thread;
   * every other Router Thread operation uses the ordinary methods above.
   * acceptInput is addressed to the Router conversation, not its Thread.
   */
  routerInputs: {
    acceptInput(
      routerConversationId: string,
      inputId: string,
      content: InputBlock[],
      signal: AbortSignal,
      replyTo?: ReplyTarget,
      deliveryMode?: "auto",
      mentions?: InputMentions,
      answer?: AssistantQuestionAnswer,
      inputOrigin?: ClientInputOrigin,
      matterId?: string,
    ): Promise<QueuedInput>;
    steer(
      runId: string,
      inputId: string,
      content: InputBlock[],
      signal: AbortSignal,
      replyTo?: ReplyTarget,
      mentions?: InputMentions,
      answer?: AssistantQuestionAnswer,
      matterId?: string,
    ): Promise<Pick<Receipt, "id" | "runId" | "state">>;
  };
  /** Operations below act on existing objects and carry no caller identity; a repeat acts on current state. */
  cancel: AgentExecuteClient["cancel"];
  stopBackgroundTask(threadId: string, taskId: string, signal: AbortSignal): Promise<void>;
  answer(
    runId: string,
    interactionId: string,
    answer: InteractionAnswer,
    signal: AbortSignal,
  ): Promise<Interaction>;
  endpoint(signal: AbortSignal): Promise<{ url: string; tenantId: string }>;
  demand(
    threadId: string,
    clientId: string,
    leaseId: string,
    signal: AbortSignal,
  ): Promise<{ expiresAt: string }>;
  releaseDemand(
    threadId: string,
    clientId: string,
    leaseId: string,
    signal: AbortSignal,
  ): Promise<void>;
}
export interface RealtimePort {
  readonly isReady: boolean;
  /** True while a connection attempt is open or a retry is scheduled. */
  readonly isConnecting?: boolean;
  readonly clientId: string;
  readonly lastInboundActivityAt?: number;
  isHealthy?(staleAfterMs?: number): boolean;
  hasDeliveryGap?(gapAfterMs?: number): boolean;
  acknowledgeDeliveryGap?(): void;
  onDeliveryGap?(listener: () => void): () => void;
  start(
    onChanges: (pages: PushedChangesPage[]) => void,
    onRecovery: (threadId?: string) => void,
    onState: (state: string) => void,
  ): void;
  on<N extends RealtimeHintName>(name: N, subscription: RealtimeHintSubscription<N>): () => void;
  reconnect(): void;
  dispose(): void;
}
