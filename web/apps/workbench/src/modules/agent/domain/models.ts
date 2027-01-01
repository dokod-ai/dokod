import type { DokodTranscriptMessage as ConversationMessage } from "../../../shared/chat/conversation";
export type { ConversationMessage };
import type { AssistantReply, ClientInputOrigin, DocumentHeight, ReplyQuote } from "@dokod/sdk";
export type { ReplyQuote } from "@dokod/sdk";
import type { MessageQuotePayload } from "./messageQuoteMentions";
import { formatLocaleDateTime } from "../../../i18n";
import type { StopOutcome } from "./stop";
import type { PlanRefusal } from "../../../shared/planUpgrade";
import type { WebsiteCommentDraft } from "../../web-preview/contract";
export type WebsiteCommentView = WebsiteCommentDraft & { previewUrl: string; anchor: string };
/** Read-only dokod Drive summary used by the composer `@` picker. */
export interface DriveItemSummary {
  id: string;
  name: string;
  kind: "file" | "folder";
  contentSourceType: "" | "resource" | "link";
  path: string;
  contentType: string;
}
import type { SourceModel as AgentModel, Thread, InputBlockView, QueuedInput, Run as ServiceRun, Interaction, RunResult as ServiceRunResult, ConversationSnapshot as ServiceConversationSnapshot, ConversationChange as ServiceConversationChange, ChangesPage as ServiceChangesPage, PushedChangesPage as ServicePushedChangesPage } from "@dokod/sdk";
export type {
  Account,
  SourceModel as AgentModel,
  Thread,
  WorkspaceGitSummary,
  InputBlock,
  InputBlockView,
  QueuedInput,
  Interaction,
  InteractionAnswer,
  InteractionForm,
  QuestionAnswer,
  Receipt,
  Attachment,
  SubTask,
  SubTaskFile,
  SubTaskState,
} from "@dokod/sdk";
export interface ComposerCommandsState {
  commandsSelectionKey: string;
  commands: import("@dokod/sdk").AgentComposerCommand[];
  commandsKnown: boolean;
  commandsLoading: boolean;
  commandsError: string;
}
export interface AgentModelGroup {
  modelSourceId: string;
  name: string;
  kind?: string;
  models: AgentModel[];
  loading: boolean;
  error: string;
}
export interface HistoricalAttachment {
  status: "loading" | "ready" | "error";
  error: string;
  threadId?: string;
  name?: string;
  mimeType?: string;
  sizeBytes?: string;
  resourceId?: string;
  url?: string;
  previewUrl?: string;
  /** The top of a long image, for chat cards that crop the rest away. */
  topPreviewUrl?: string;
  previewFailed?: boolean;
  /** Epoch ms when the cached signed URLs (url / previewUrl) expire. */
  expiresAt?: number;
  screenshotAttachmentId?: string;
  width?: number;
  height?: number;
  durationMs?: number;
  documentTitle?: string;
  documentHeights?: readonly DocumentHeight[];
}
import type {
  AttachmentDraft,
  ComposerDraftState,
  DraftAttachmentBatch,
  DraftAttachmentReference,
} from "../../../shared/chat/draftAttachments";
export type { AttachmentDraft, ComposerDraftState, DraftAttachmentBatch, DraftAttachmentReference };
/** Local input receipt; never a durable Run or an execution authority. */
/** How a text sent independently of the composer ended. `message` is what the owner was shown; empty when a notice explains it. */
export type TextSendResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "failed" | "unconfirmed"; readonly message: string };

/** A message the owner sends by clicking outside the composer: an inline choice, or a button in an inline HTML page. */
export interface QuickReplySendOptions {
  readonly replyTo?: ReplyQuote;
  readonly matterId?: string;
  readonly skipSendPush?: boolean;
  readonly inputOrigin?: ClientInputOrigin;
  /** Runs once the server took the message, refused it, or could not be asked. The conversation has already shown a failure. */
  readonly onSettled?: (result: TextSendResult) => void;
}

export interface PendingInput {
  replyTo?: ReplyQuote;
  id: string;
  text: string;
  draftMessageQuotes?: Record<string, MessageQuotePayload>;
  questionAnswer?: { readonly replyId: string; readonly optionId?: string };
  websiteComments?: WebsiteCommentDraft[];
  deliveryMode?: "auto";
  /** Active Run observed by the client when deliveryMode="auto" was submitted on a Task Thread. */
  autoSteerTargetRunId?: string;
  /** Optional focused Matter ID stamped when sending from a main-conversation Matter slice. */
  matterId?: string;
  /** Skip the upward send-push recoil animation when appended (e.g. inline choice pills). */
  skipSendPush?: boolean;
  inputOrigin?: ClientInputOrigin;
  steerRunId?: string;
  commandId?: string;
  runId?: string;
  queuedInput?: QueuedInput;
  status: "queued" | "uploading" | "sending" | "accepted" | "unconfirmed" | "failed";
  /** True while automatic delivery reconciliation is in flight for an unconfirmed input. */
  reconciling?: boolean;
  error: string;
  createdAtUnixMs: number;
  transcriptAnchorOrdinal: number;
  attachments: AttachmentDraft[];
}
export interface QueuedInputView {
  replyTo?: ReplyQuote;
  id: string;
  localInputId?: string;
  queuedInputId?: string;
  text: string;
  content: InputBlockView[];
  images: { src: string; fallbackSrc?: string; attachmentId?: string; name: string }[];
  files: { name: string; mimeType?: string; sizeBytes?: number; attachmentId?: string }[];
  canEdit: boolean;
  canCancel: boolean;
  canRetry?: boolean;
  statusLabel?: string;
  failureDetail?: string;
  /** When the used-up limit that blocked it resets, when the provider said so. */
  failureResetsAtUnixMs?: number;
  /** The plan refusal that blocked it; the composer's notice for the same refusal already gives the reason. */
  planRefusal?: PlanRefusal;
  busy: boolean;
}
export type AssistantDraftInputState = ComposerDraftState;
export function threadLabel(thread: Thread): string {
  return (
    thread.title ||
    `${thread.agentKey} - ${formatLocaleDateTime(thread.createdAt, { dateStyle: "short", timeStyle: "medium" })}`
  );
}
/** A closed Thread still accepts input: the server reopens it with the input. */
export function threadAcceptsInput(status: string): boolean {
  return status === "open" || status === "closed";
}
export function isRunning(run: Run): boolean {
  return ["pending", "running", "cancel_requested"].includes(run.state);
}
export { errorMessage } from "../../../shared/errors";

export interface RevealMessageRequestOptions {
  readonly align?: "center" | "top";
  readonly instant?: boolean;
  readonly oneWay?: boolean;
}

export interface ThreadScrollTarget extends RevealMessageRequestOptions {
  readonly messageId: string;
  readonly revision: number;
}

export interface ThreadState {
  threadConfirmation?: { sequence: number; thread: Thread };
  /** Background tasks whose stop request is in flight. */
  stoppingTaskIds: string[];
  replyTo?: ReplyQuote;
  historyFocus?: string;
  /** The search terms to mark in the transcript around `historyFocus`; empty when it was not opened from a search. */
  matchTerms: readonly string[];
  /** Optional excerpt quote to highlight when arriving at the located message. */
  locateQuote?: import("./messageQuoteMentions").ConversationQuotePayload;
  /** A request to scroll the live transcript to an already loaded message. */
  scrollTarget?: ThreadScrollTarget;
  /** Message temporarily revealed in the transcript for an explicit jump to a hidden item. */
  revealedMessageId?: string;
  locatingMessage: boolean;
  composerFocusRevision: number;
  composerInsert?: string;
  /** The Matter whose draft the fields below hold, "" for the whole conversation's. */
  draftMatterId?: string;
  stopOutcome: StopOutcome;
  acceptedInputRevision: number;
  /** Monotonic counter incremented when a user write exits `historyFocus` so scroll snaps back to the live tail. */
  liveTailSnapRevision: number;
  thread: Thread;
  phase: "loading" | "ready" | "error";
  /** True once a server snapshot has populated this Thread (false while showing only disk cache). */
  snapshotAuthoritative: boolean;
  /** True once the current observation has completed its server baseline or resume catch-up. */
  liveSynced?: boolean;
  /**
   * Monotonic counter incremented each time a server baseline or reconnect/resume
   * catch-up settles (`liveSynced: false -> true`), ensuring fast handovers still
   * snap silently even if React batches the intermediate `false` state.
   */
  liveSyncRevision?: number;
  /** Reading back what a wake, a reconnect, or a long absence missed; unset once the messages are current. */
  catchUp?: "syncing" | "failed";
  error: string;
  messages: ConversationMessage[];
  /**
   * Durable choice-answer evidence accumulated across all loaded slices of this
   * Thread (maps target messageId -> distinct trimmed user reply texts) so
   * switching to an older historyFocus slice never resurrects answered choices.
   */
  choiceAnswerEvidence: Readonly<Record<string, readonly string[]>>;
  /** Cached non-canonical quote payloads keyed by guidance `inputId` so historyFocus slices still recognize pending `steer_run` receipts. */
  guidanceMessageQuotes: Readonly<Record<string, readonly import("@dokod/sdk").MessageQuote[]>>;
  pendingInputs: PendingInput[];
  lastEnqueuedInput?: { id: string; transcriptAnchorOrdinal: number; matterId?: string };
  queuedInputs: QueuedInputView[];
  /**
   * The message whose Run failed before the computer got it, with that Run. It is back at the head of the queue, so
   * later messages wait for it; the timeline shows it, not the queue.
   */
  returnedInput: { runId: string; queuedInput: QueuedInput } | null;
  queueBusyIds: string[];
  conversationRuns: RunResult[];
  /** Runs belonging to the active `historyFocus` slice (empty when viewing the live conversation). */
  focusedRuns: RunResult[];
  /** Questions the Agent asked in the active `historyFocus` slice. */
  focusedInteractions: Interaction[];
  /** Local user input waiting for server admission before its Run is known. */
  preparingInputId: string | null;
  /** Server-admitted `pending` Run whose start has not been confirmed yet (null while another Run is `running`). */
  startingRun: Run | null;
  inputBusy: boolean;
  /** Narrow boolean derived from `runs` so composers do not subscribe to the full `runs` array. */
  hasActiveRun: boolean;
  runs: RunResult[];
  interactions: Interaction[];
  /**
   * Runs whose steps are not all in `messages`: a page of a Task leaves the steps of finished Runs out until one
   * is unfolded.
   */
  omittedSteps: Readonly<Record<string, "unloaded" | "loading" | "failed">>;
  hasMore: boolean;
  loadingOlder: boolean;
  olderError: string;
  /** Loading what follows an earlier page (`historyFocus`), on the way back to the live conversation. */
  loadingNewer: boolean;
  newerError: string;
  command: string;
  commandError: string;
  commandErrorRevision?: number;
  switchingExecution: boolean;
  sendUnconfirmed: boolean;
  /** True while an unconfirmed send is still being automatically reconciled. */
  sendReconciling: boolean;
  /** Delivery error shown in the unconfirmed recovery bar after reconciliation finishes. */
  sendUnconfirmedError: string;
  /** Typing warmed nothing because the account's Cloud Computer time is used up; the composer offers the ways past it. */
  computerQuotaExhausted?: boolean;
  /**
   * The last send was refused for used-up Cloud Computer time or a plan limit: the composer shows one notice
   * with the ways past it instead of a toast, until a send goes through or the account recovers. "" when none.
   */
  planRefusal?: PlanRefusal;
  text: string;
  attachments: AttachmentDraft[];
  /** Sidecar payloads for bare `[label](mention://message-quote/<id>)` placeholders in `text`. */
  draftMessageQuotes: Record<string, MessageQuotePayload>;
  websiteComments: WebsiteCommentView[];
}
export interface AgentState {
  draft: {
    computerId: string;
    agentKey: string;
    modelSourceId: string;
    model: string;
    reasoningEffort: string;
  };
  input: AssistantDraftInputState;
  models: AgentModel[];
  modelGroups: AgentModelGroup[];
  modelsLoading: boolean;
  modelsError: string;
}
export type WorkbenchSurface =
  | "home"
  | "automations"
  | "assets"
  | "usage"
  | "computers"
  | "workspaces"
  | "channels"
  | "connectors";

export type WorkbenchLocationTab = "tasks" | "status" | "files" | "terminal" | "usage";

export type WorkbenchExtensionsTab = "connectors" | "skills";

export interface WorkbenchLocation {
  readonly surface: WorkbenchSurface;
  /** The computer the computers surface or the Workspaces page shows. */
  readonly computerId?: string;
  readonly automationId?: string;
  readonly agentKey?: string;
  readonly tab?: WorkbenchLocationTab;
  readonly extensionsTab?: WorkbenchExtensionsTab;
  readonly assistantSettings?: string;
  readonly memoryPath?: string;
}

export interface TaskDrawerLocation {
  readonly messageId?: string;
  readonly attachmentId?: string;
  readonly runId?: string;
  readonly reply?: AssistantReply;
  readonly toolSettledRunIds?: readonly string[];
  readonly suppressedNativeReplyRunIds?: readonly string[];
  readonly terms?: readonly string[];
  readonly quote?: import("./messageQuoteMentions").ConversationQuotePayload;
  readonly forceDrawer?: boolean;
}

export interface TaskDrawerLocateRequest extends TaskDrawerLocation {
  readonly nonce: number;
  readonly threadId: string;
  readonly terms: readonly string[];
}

export interface AccountState {
  surface: WorkbenchSurface;
  /** Every Thread this page holds, by ID; the Task lists refer to it by ID. */
  threadsById: Record<string, Thread>;
  loading: boolean;
  error: string;
  taskDrawerThreadId: string;
  taskDrawerOpenSeq: number;
  taskDrawerLocate: TaskDrawerLocateRequest | null;
  automationId: string;
  extensionsTab: WorkbenchExtensionsTab | "";
  realtime: string;
  /** True while a connection that had been ready stays down and is being re-established. */
  realtimeReconnecting?: boolean;
  /** The server refused this page's sign-in; live updates wait until the user signs in again. */
  signedOut: boolean;
}

export interface Run extends ServiceRun { elapsedObservedAtMonotonicMs?: number }
export interface RunResult extends Omit<ServiceRunResult, "run"> { run: Run }
export interface ConversationSnapshot extends Omit<ServiceConversationSnapshot, "runs"> { runs: RunResult[] }
export interface ConversationChange extends Omit<ServiceConversationChange, "run"> { run?: RunResult }
export interface ChangesPage extends Omit<ServiceChangesPage, "changes"> { changes: ConversationChange[] }
export interface PushedChangesPage extends Omit<ServicePushedChangesPage, "changes"> { changes: ConversationChange[] }
