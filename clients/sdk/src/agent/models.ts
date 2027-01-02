import type { Schemas } from "../transport/http.generated.js";
import type { ImagePreview } from "../resources/image-preview.js";
import type { ConversationMessage, MessageQuote, WebsiteComment } from "./conversation.generated.js";
import type { ThreadOrigin } from "./realtime-events.generated.js";
export { THREAD_ORIGINS, type ThreadOrigin } from "./realtime-events.generated.js";
export type {
  ConversationMessage,
  MessageQuote,
  WebsiteComment,
  WebsiteCommentDOM,
  WebsiteCommentNode,
  WebsiteCommentRect,
  ConversationGuidance,
  ConversationInput,
  ConversationInputBlock,
  ConversationFileEditCounts,
  Item,
  Subagent,
} from "./conversation.generated.js";

export interface ReplyTarget { messageId: string; version: string }
/** Inline mentions of an input: its text marks each one's place as [label](mention://<kind>/<id>). */
export interface InputMentions {
  readonly messageQuotes?: readonly MessageQuote[];
  readonly websiteComments?: readonly WebsiteComment[];
}
export interface ReplyQuote { target: ReplyTarget; sourceThreadId: string; runId: string; role: "user" | "assistant"; excerpt: string; truncated: boolean }
export interface ThreadSettingsPatch {
  /** An Agent change starts a fresh native lineage on the same Cloud Computer. */
  agentKey?: string;
  modelSourceId?: string;
  model?: string;
  reasoningEffort?: string;
  speed?: string;
  /** Compact threshold in tokens; "0" leaves it to the Agent. A model change resets it unless set in the same edit. */
  compactThreshold?: string;
}
export interface BackgroundTask {
  id: string;
  kind: "command" | "monitor" | "subagent" | "other";
  description?: string;
  command?: string;
}
export interface ContextUsage {
  usedTokens?: string;
  windowTokens?: string;
  /** Model the Agent reports running; may differ from the selected one. */
  model?: string;
}
export type ThreadProgressSection = "needs_me" | "working" | "done";
/** `active` waits for the user or works; `completed` is every other open Thread. Pinned and archived Threads span both. */
export type ThreadProgressListSection = ThreadProgressSection | "active" | "completed" | "pinned" | "closed";
export interface TodoProgress {
  completedSteps: number;
  totalSteps: number;
}
export interface ThreadRunInputPreview {
  runId: string;
  inputId: string;
  excerpt: string;
  createdAt?: string;
}
export interface ThreadRunReplyPreview {
  messageId: string;
  excerpt: string;
  updatedAt?: string;
}
export interface ThreadRunFailurePreview {
  errorClass?: FailureClass;
  errorCode?: string;
  message?: string;
}
export interface ThreadPublishedFilePreview {
  attachmentId: string;
  name: string;
  mimeType?: string;
  sizeBytes?: string;
  screenshotId?: string;
  runId?: string;
}
export interface ThreadWebPreview {
  url: string;
  title?: string;
  screenshotId?: string;
  runId?: string;
}
export interface ThreadCurrentRunPreview {
  runId: string;
  input?: ThreadRunInputPreview;
  reply?: ThreadRunReplyPreview;
  failure?: ThreadRunFailurePreview;
}
/** HTTP-only read projection separating static first-run input, current-run facts, and Thread-level deliverables. */
export interface ThreadPreview {
  userRunCount?: number;
  firstRunInput?: ThreadRunInputPreview;
  currentRun?: ThreadCurrentRunPreview;
  files?: readonly ThreadPublishedFilePreview[];
  webPreviews?: readonly ThreadWebPreview[];
}
export interface ThreadProgress {
  section: ThreadProgressSection;
  state: string;
  runId?: string;
  canMarkDone?: boolean;
  /** The DoneMark can be removed; unrelated to reopening a closed Thread. */
  canUnmarkDone?: boolean;
  /**
   * The user can set this waiting Thread aside as done: it waits for an ordinary reply, not for an open question,
   * an approval or a setup request. Only a press of the user sends that mark; reading the Thread never does.
   */
  canMarkWaitDone?: boolean;
  /** Thread.version after the write; only the reply of markThreadDone has it. */
  threadVersion?: string;
  lastActivityAt: string;
  /** Authoritative start time of runId (dokod_thread_runs.created_at, RFC3339Nano). */
  runStartedAt?: string;
  /** When the work runId belongs to began (RFC3339Nano): kept while a task goes on over several Runs. */
  workStartedAt?: string;
  /** Settlement time of runId (dokod_thread_runs.settled_at, RFC3339Nano) once settled. */
  runSettledAt?: string;
  todoProgress?: TodoProgress;
  /** Objective summary of what the Thread is waiting for when state === "waiting". */
  waitingSummary?: string;
}
export interface ThreadListPage {
  threads: Thread[];
  nextCursor?: string;
}
export interface ThreadProgressPage {
  threads: Thread[];
  nextCursor?: string;
}
export interface ThreadProgressCounts {
  needsMe: number;
  working: number;
  done: number;
  active: number;
  completed: number;
  pinned: number;
}
export interface ThreadDirectorySnapshot {
  threads: Thread[];
  olderActiveCursor: string;
  olderCompletedCursor: string;
  olderPinnedCursor: string;
  counts: ThreadProgressCounts;
}
/** Thread lifecycle, not whether work is running. */
export type ThreadStatus =
  | "open"
  | "closed"
  /** Only in a realtime push when a deletion completes; reads return NOT_FOUND. */
  | "deleted";
export interface ThreadActivityRun {
  runId: string;
  status: string;
  createdAt: string;
  errorCode?: string;
  errorClass?: FailureClass;
}
/** guest_conversation: only its channel speaks there; archived_router: no longer the current Thread of a Router conversation (reset, or the Router moved to another Cloud Computer); computer_deleted: the Thread's Workspace computer was deleted and it can no longer run. */
export type ThreadReadOnlyReason = "guest_conversation" | "archived_router" | "computer_deleted";
export interface WorkspaceGitSummary {
  repoRoot?: string;
  branch?: string;
  headOid?: string;
  baseRef?: string;
  branchFiles?: number;
  branchAdditions?: number;
  branchDeletions?: number;
  workingTreeFiles?: number;
  workingTreeAdditions?: number;
  workingTreeDeletions?: number;
  truncated?: boolean;
  observedAt?: string;
}
/** Where a pull request linked to a Task Thread stands on GitHub, as dokod last read it. */
export type TaskPullRequestState = Exclude<
  NonNullable<Schemas["dokod.v1.TaskPullRequest"]["state"]>,
  "TASK_PULL_REQUEST_STATE_UNSPECIFIED"
>;
/** A GitHub pull request the Agent linked to a Task Thread. */
export interface TaskPullRequest {
  /** Lowercase owner/repo. */
  repository: string;
  number: number;
  url: string;
  title: string;
  state: TaskPullRequestState;
  /** Only on an open pull request. */
  draft?: boolean;
  /** Line additions reported by GitHub; omitted or 0 when unavailable. */
  additions?: number;
  /** Line deletions reported by GitHub; omitted or 0 when unavailable. */
  deletions?: number;
  /** When dokod last read GitHub for it. */
  checkedAt?: string;
  linkedAt: string;
}

export interface LatestRunModel {
  /** Monotonic within a Thread, serialized as a decimal uint64. */
  runSequence: string;
  model: string;
  modelSourceId: string;
  reasoningEffort?: string;
  /** Model the Agent reported running in that Run; omitted until reported. */
  reportedModel?: string;
}
/** Active recovery state of an open Run waiting for reconnect or confirmation. */
export type RunRecoveryState = "" | "confirming" | "waiting_reconnect";

export interface Thread {
  id: string;
  /** ThreadOrigin: "task", "router", "guest", "voice", "subtask", or "memory_dream". */
  origin?: ThreadOrigin;
  /** Why the owner reads this Thread but cannot change it; empty or omitted when changes are allowed. */
  readOnlyReason?: ThreadReadOnlyReason | "";
  /** Computer the Agent runs on. */
  agentComputerId: string;
  agentKey: string;
  /** Computer whose Workspace the Thread works in; equals agentComputerId when the Agent works on its own computer. */
  workspaceComputerId: string;
  modelSourceId: string;
  cwd: string;
  /** Original repository directory when cwd is a dokod-managed worktree. */
  baseCwd?: string;
  /** Thread lifecycle, not whether work is running; a closed Thread still accepts input (sending reopens it). */
  status: ThreadStatus;
  /** Current Run: earliest unfinished, otherwise latest. Omitted before the first input. */
  currentRunState?: string;
  /** Active recovery state of the current open Run ("waiting_reconnect" or "confirming"). */
  currentRunRecoveryState?: RunRecoveryState;
  /** Saved execution and queue activity; requested with includeActivity. */
  activity?: {
    activeRun?: ThreadActivityRun;
    latestRun?: ThreadActivityRun;
    pendingInputCount?: number;
  };
  progress?: ThreadProgress;
  latestRunModel?: LatestRunModel;
  /** Model selection for the next Run. */
  model: string;
  reasoningEffort?: string;
  /** Compact threshold in tokens; omitted or "0" leaves it to the Agent. */
  compactThreshold?: string;
  createdAt: string;
  title?: string;
  /** The owner pinned this Thread to the top of the tasks rail. Omitted when false. */
  pinned?: boolean;
  /** Background work of the Agent that is still running. */
  backgroundTasks?: readonly BackgroundTask[];
  contextUsage?: ContextUsage;
  /** Last observed Git diff summary for this Thread's Workspace directory. */
  gitSummary?: WorkspaceGitSummary;
  /** HTTP-only read projection requested with includePreview; absent from realtime hints. */
  preview?: ThreadPreview;
  /** Pull requests linked to this Task Thread, newest link first. HTTP-only; absent from realtime hints. */
  pullRequests?: readonly TaskPullRequest[];
  /** A request of a voice call runs, or waits for an answer. Its Run is not in the conversation. Omitted when false. */
  voiceRequestActive?: boolean;
  /** Monotonic Thread change cursor version (decimal uint64); higher is strictly newer for display, progress, and currentRunState. */
  version?: string;
}
export type InputBlock =
  | { type: "text"; text: string }
  | ({ type: "image" | "file" } & (
      | { attachmentId: string; resourceId?: never; name?: never }
      | { attachmentId?: never; resourceId: string; name: string }
    ));

export interface InputBlockView {
  type: string;
  text?: string;
  attachmentId?: string;
  name?: string;
  mimeType?: string;
}
/** The closed failure class of a Run, receipt or blocked queued input. */
export type FailureClass = NonNullable<Schemas["dokod.v1.Receipt"]["errorClass"]>;

/**
 * One input of a Thread's queue. Saving an input starts it at once when the
 * Thread is idle; otherwise it waits until the previous Run ends.
 * queued: waiting; errorClass identifies a blocked start the user may retry.
 * admitted: opened runId. steered: became guidance of runId.
 * canceled: withdrawn; withdrawalReason says why (removed, closed, deleted).
 */
export interface QueuedInput {
  replyTo?: ReplyQuote;
  threadId: string;
  /** Identity of the input, generated by the client when the input was created. */
  inputId: string;
  state: "queued" | "admitted" | "steered" | "canceled";
  version: string;
  prompt: string;
  content: InputBlockView[];
  messageQuotes?: readonly MessageQuote[];
  websiteComments?: readonly WebsiteComment[];
  /** Queue position. */
  acceptedOrder: string;
  acceptedAtUnixMs: string;
  runId?: string;
  /** Present while queued waiting to steer a pending Run once it starts. */
  steerTargetRunId?: string;
  /** Present while queued waiting to steer an unstarted opening input once it opens a Run. */
  steerTargetInputId?: string;
  /** True when this queued input was previously sent as guidance to a Run that did not consume it in time. */
  guidanceRequeued?: boolean;
  /** Present while queued behind an incompatible channel's work on a Router Thread (e.g. "feishu", "telegram", "voice"). */
  waitingOnChannel?: string;
  errorClass?: FailureClass;
  errorCode?: string;
  /** When the usage limit that keeps this input from starting is expected to reset, Unix ms; "0" when unknown. */
  errorResetsAtUnixMs?: string;
  /** Reason a withdrawn input left the queue without running: removed, closed, deleted, or target_withdrawn. */
  withdrawalReason?: string;
  /** Present once admitted: the Run's opening receipt. */
  receipt?: Receipt;
}
export interface Run {
  /** Actual failed attempt eligible for Cloud Computer memory recovery. */
  computerMemoryRecoveryRunId?: string;
  /** Agent that executed this Run, frozen at admission; differs from the Thread's current Agent after an Agent switch. */
  agentKey?: string;
  /** Model selected for this Run, frozen at admission. */
  model?: string;
  /** Model the Agent reported running in this Run, which may differ from `model`; omitted until reported. */
  reportedModel?: string;
  /** Visibility scope of this Run in the conversation: `"public"` or `"reply_only"`. */
  exposure?: string;
  /** Non-default reason the execution target switched before this Run (empty for routine/manual changes). */
  switchReason?: string;
  /** Computer whose Agent executed this Run, frozen at admission. */
  agentComputerId?: string;
  /** Computer whose Workspace this Run worked in, with the working directory recorded for it. */
  workspaceComputerId?: string;
  cwd?: string;
  replyTo?: ReplyQuote;
  id: string;
  threadId: string;
  commandId: string;
  prompt: string;
  /**
   * pending (accepted; the Cloud Computer has not confirmed the start yet), running,
   * completed, failed, canceled or interrupted.
   */
  state: string;
  /** Active recovery state ("waiting_reconnect" or "confirming") while the Run waits on reconnect or confirmation. */
  recoveryState?: RunRecoveryState;
  /** Recovery wait deadline, Unix ms, when recoveryState is active. */
  recoveryDeadlineUnixMs?: string;
  /** A stop was asked for; the Run stays open until its computer confirms it, which an offline computer does once it is back. */
  stopRequested?: boolean;
  createdAt: string;
  order: string;
  content: InputBlockView[];
  /** Zero for user input; automatic retry attempts are 1..3. */
  retryAttempt?: number;
  /** Earliest start of an automatic retry, Unix ms. */
  retryAfterUnixMs?: string;
  /** Database-clock receipt from admission to observation or authoritative settlement. */
  totalElapsedMs?: string;
  errorClass?: FailureClass;
  /** Stable failure code of a failed or interrupted Run, recorded with its terminal. */
  errorCode?: string;
  /** The Agent's own explanation of the failure. */
  errorMessage?: string;
  errorRetryable?: boolean;
  /** When a usage limit is expected to reset, Unix ms. */
  errorResetsAtUnixMs?: string;
}
/** What an Agent asks. Approvals and plans offer options, questions are answered one by one. */
export interface InteractionForm {
  kind: NonNullable<Schemas["dokod.agent.v1.InteractionForm"]["kind"]>;
  title: string;
  options: readonly Required<Schemas["dokod.agent.v1.InteractionOption"]>[];
  questions: readonly InteractionQuestion[];
  plan: string;
}
export interface InteractionQuestion {
  id: string;
  title: string;
  options: readonly { id: string; label: string; description: string }[];
  multiple: boolean;
  header: string;
  allowFreeText: boolean;
}
export interface QuestionAnswer {
  optionIds: readonly string[];
  text: string;
}
/** The user's answer, named by the identities of the form. */
export type InteractionAnswer =
  | { optionId: string }
  | { questions: { byQuestionId: Record<string, QuestionAnswer> } }
  | { cancel: Record<string, never> };
/** The answer the Agent accepted. */
export interface Answer {
  id: string;
  answer: InteractionAnswer;
}
export interface Interaction {
  id: string;
  threadId: string;
  runId: string;
  requestId: string;
  /** pending, answered, superseded, or interrupted. */
  status: "pending" | "answered" | "superseded" | "interrupted";
  form: InteractionForm;
  answer?: Answer;
  /** When the Agent asked, Unix ms. */
  openedAtUnixMs?: string;
  /** A request of a voice call asked. Its Run is not in the conversation, so openedAtUnixMs places the card. */
  fromVoiceCall?: boolean;
}
/** The origins a client may name for an input it submits; without one it is typed in the composer. */
export type ClientInputOrigin = "inline_html";

export interface Receipt {
  replyTo?: ReplyQuote;
  id: string;
  /**
   * Identity of the input carried by submit_run / steer_run. Absent for control
   * operations, automatic retries and guidance converted from a queued input.
   */
  inputId?: string;
  /** Where the carried input came from, as on the conversation message. */
  inputOrigin?: string;
  threadId: string;
  runId: string;
  kind: string;
  state: string;
  /** Active recovery state ("waiting_reconnect" or "confirming") while the Run waits on reconnect or confirmation. */
  recoveryState?: RunRecoveryState;
  /** Recovery wait deadline, Unix ms, when recoveryState is active. */
  recoveryDeadlineUnixMs?: string;
  errorClass?: FailureClass;
  errorCode: string;
  /** Reason a withdrawn input left the queue without running: removed, closed, or deleted. */
  withdrawalReason?: string;
  createdAt: string;
  order: string;
  content: InputBlockView[];
}
export interface CancelRunResult {
  receipt: Receipt;
}

export interface RunResult {
  run: Run;
  interactions: Interaction[];
  guidance: Receipt[];
}
export interface ConversationSnapshot {
  thread: Thread;
  messages: ConversationMessage[];
  runs: RunResult[];
  interactions: Interaction[];
  /** Decimal uint64 cursor of the Thread view ("0" before any committed change). */
  changeCursor: string;
  nextHistoryCursor: string;
  hasMore: boolean;
  /** Opaque next newer page when continuing forward from a historical window. */
  nextNewerCursor?: string;
  /** True when newer items exist beyond windowEndOrdinal in this view. */
  hasNewer?: boolean;
  /** Continuous ordinal coverage bounds [windowStartOrdinal, windowEndOrdinal] of the paged window. */
  windowStartOrdinal?: string;
  windowEndOrdinal?: string;
  /** ReadPosition: the owner has read every message through this ordinal on some device. Absent when no device has reported one. */
  readOrdinal?: string;
  /** Outline view only: Runs with more steps than `messages` holds; `runSteps` reads them. */
  omittedStepRunIds?: string[];
}
export interface ConversationChange {
  /** Monotonic decimal uint64 cursor assigned when this entity changed. */
  cursor: string;
  threadId: string;
  /** message, run, interaction or thread. */
  kind: string;
  message?: ConversationMessage;
  run?: RunResult;
  interaction?: Interaction;
  thread?: Thread;
}
/** One committed page of ConversationChanges delimited by decimal uint64 cursors. */
export interface ChangesPage {
  threadId?: string;
  changes: ConversationChange[];
  afterCursor: string;
  throughCursor: string;
  hasMore: boolean;
  /** As ConversationSnapshot.readOrdinal; never present on a pushed page. */
  readOrdinal?: string;
}
/** One pushed page of ConversationChanges for a specific observed Thread. */
export interface PushedChangesPage extends ChangesPage {
  threadId: string;
}
/** The signed AttachmentScreenshot that stands for an image attachment on screen. */
export interface AttachmentScreenshot {
  url: string;
  /** RFC3339 UTC timestamp when url expires. */
  expiresAt?: string;
  preview?: ImagePreview;
  width?: number;
  height?: number;
}
/** Natural CSS pixel height of an HTML document measured at a viewport width. */
export interface DocumentHeight {
  readonly width: number;
  readonly height: number;
}
/** Every field except screenshot describes the attached file itself. */
export interface Attachment {
  resourceId?: string;
  id: string;
  threadId: string;
  name: string;
  mimeType: string;
  sizeBytes: string;
  sha256?: string;
  createdAt?: string;
  downloadUrl: string;
  /** RFC3339 UTC timestamp when downloadUrl expires; omitted when downloadUrl is empty. */
  expiresAt?: string;
  /** Optional AttachmentScreenshot ID: an image dokod rendered from this file. */
  screenshotAttachmentId?: string;
  /** Optional server-signed ImagePreview descriptor for eligible static raster images. */
  preview?: ImagePreview;
  /** Physical media width in pixels (orientation-corrected) extracted at write time. */
  width?: number;
  /** Physical media height in pixels (orientation-corrected) extracted at write time. */
  height?: number;
  /** Video duration in milliseconds extracted at write time. */
  durationMs?: number;
  documentTitle?: string;
  /** Pre-measured HTML content heights at standard viewport widths. */
  documentHeights?: readonly DocumentHeight[];
  /** The image to show for an image attachment instead of the file; absent when the file shows itself. */
  screenshot?: AttachmentScreenshot;
}
/** A file a Run published; workspacePath is the absolute Workspace path it came from. */
export interface RunOutputFile {
  attachment: Attachment;
  workspacePath?: string;
  outputKind?: "deliverable" | "normal";
}
/** An unpublished Run output: why it failed and whether Server is still retrying it. */
export interface RunUnpublishedOutput {
  reason: string;
  retrying: boolean;
}
/** The files a Run published; once delivered they no longer change except via background retries. */
export interface RunOutputs {
  files: RunOutputFile[];
  /** Unpublished output facts keyed by cited Workspace path. */
  unpublished?: Readonly<Record<string, RunUnpublishedOutput>>;
  delivered: boolean;
}
export type SubTaskState =
  | "running"
  | "waiting_input"
  | "completed"
  | "failed"
  | "interrupted"
  | "stopped";
export interface SubTaskFile {
  attachmentId: string;
  name: string;
  mimeType: string;
  sizeBytes: string;
  runId: string;
  workspacePath?: string;
}
export interface SubTask {
  childId: string;
  parentId: string;
  title: string;
  state: SubTaskState | string;
  runId?: string;
  agentKey?: string;
  model?: string;
  /** Model the Agent reported running for the current `model`; omitted until reported. */
  reportedModel?: string;
  agentComputerId?: string;
  workspaceComputerId?: string;
  cwd?: string;
  stopRequested?: boolean;
  conversation?: ConversationSnapshot;
  files?: SubTaskFile[];
}
