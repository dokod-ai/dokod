import type {
  ReplyTarget,
  RunOutputs,
  CancelRunResult,
  InputBlock,
  ClientInputOrigin,
  InputMentions,
  QueuedInput,
  Interaction,
  InteractionAnswer,
  Receipt,
  RunResult,
  Run,
} from "./models.js";

export interface AgentExecuteClient {
  /** Read/control operations share the same owner-scoped execution service as Web and Router. */
  runs(id: string, afterOrder: string, pageSize: number, signal: AbortSignal): Promise<{ runs: Run[]; nextAfterOrder: string }>;
  run(id: string, signal: AbortSignal): Promise<RunResult>;
  /** Returns the latest observed state at the deadline; a wait timeout does not cancel work. */
  waitForRun(
    id: string,
    waitMs: number,
    signal: AbortSignal,
  ): Promise<RunResult>;
  /** Waits until a queued input starts, is steered or withdrawn, or its start is blocked. */
  waitForInput(
    id: string,
    waitMs: number,
    signal: AbortSignal,
  ): Promise<QueuedInput>;
  /** Reads the files a Run published and whether it is delivered; never wakes a sandbox. */
  runOutputs(threadId: string, runId: string, signal: AbortSignal): Promise<RunOutputs>;
  /** inputId identifies this input; generate it when the input is created and reuse it on retry. */
  submit(
    threadId: string,
    inputId: string,
    content: InputBlock[],
    signal: AbortSignal,
    replyTo?: ReplyTarget,
    mentions?: InputMentions,
  ): Promise<QueuedInput>;
  acceptInput(
    threadId: string,
    inputId: string,
    content: InputBlock[],
    signal: AbortSignal,
    replyTo?: ReplyTarget,
    deliveryMode?: "auto",
    mentions?: InputMentions,
    steerTargetRunId?: string,
    inputOrigin?: ClientInputOrigin,
  ): Promise<QueuedInput>;
  queuedInputs(
    threadId: string,
    after: string | undefined,
    signal: AbortSignal,
    recoveryInputIds?: readonly string[],
  ): Promise<{ queuedInputs: QueuedInput[]; nextAfter: string }>;
  queuedInput(id: string, signal: AbortSignal): Promise<QueuedInput>;
  cancelQueuedInput(
    id: string,
    expectedVersion: string,
    signal: AbortSignal,
  ): Promise<QueuedInput>;
  retryQueuedInput(
    id: string,
    expectedVersion: string,
    signal: AbortSignal,
  ): Promise<QueuedInput>;
  /** Continues the caller's queued inputs the plan held back, wherever they are; refused while the plan still would. */
  resumeBlockedInputs(signal: AbortSignal): Promise<void>;
  steerQueuedInput(
    id: string,
    expectedVersion: string,
    runId: string,
    signal: AbortSignal,
  ): Promise<QueuedInput>;
  steer(
    runId: string,
    inputId: string,
    content: InputBlock[],
    signal: AbortSignal,
    replyTo?: ReplyTarget,
    mentions?: InputMentions,
  ): Promise<Receipt>;
  cancel(runId: string, signal: AbortSignal): Promise<CancelRunResult>;
  /** Stops one running background task of the Agent; its end is reported by the Thread. */
  stopBackgroundTask(threadId: string, taskId: string, signal: AbortSignal): Promise<void>;
  answer(
    runId: string,
    interactionId: string,
    answer: InteractionAnswer,
    signal: AbortSignal,
  ): Promise<Interaction>;
}
