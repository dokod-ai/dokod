import type { ConversationFindMatch, FindDirection } from "./domain/conversationFind";
import type { PublishedReply } from "./domain/publishedReplies";
import type { TaskDrawerLocation } from "./domain/models";
import type { ThreadSettingsService } from "../threads/contract";
import type { TaskAttention } from "./domain/taskCompletionSoundTracker";
import type { DocumentHeight, QueuedInput, ThreadProgressListSection, ThreadProgressSection } from "@dokod/sdk";
import type {
  ManagedAgent,
  AgentManagementService,
  AgentRef,
} from "../agent-management/contract";
import { createDecorator } from "@dokod/infra/di";
import type { RealtimeHintName, RealtimeHintSubscription } from "./ports/dokodPort";
import type { WebsiteCommentDraft, WebsiteCommentSource } from "../web-preview/contract";
import type {
  Account,
  DraftAttachmentBatch,
  HistoricalAttachment,
  AccountState,
  AgentState,
  ConversationChange,
  ConversationMessage,
  ConversationSnapshot,
  Interaction,
  InteractionAnswer,
  QuickReplySendOptions,
  ReplyQuote,
  Thread,
  ThreadState,
  ComposerCommandsState,
  Run,
  WorkbenchSurface,
  WorkbenchLocation,
  WorkbenchExtensionsTab,
  DriveItemSummary,
  SubTask,
} from "./domain/models";
import type { ObservedPullRequest } from "./domain/threadPullRequests";
import type { ConversationQuotePayload, MessageQuotePayload } from "./domain/messageQuoteMentions";
import type { IComputerDirectory } from "../computer-directory/contract";
export type { ConversationQuotePayload, MessageQuotePayload };
export const loadInlineChoiceDismissal = () => import("./domain/previewChoiceDismissal");
export { threadAcceptsInput } from "./domain/models";
export { voiceRequestWorks } from "./domain/interaction";
export { threadIdFromLink } from "./domain/threadLink";
export { threadWorkDurationMs, threadWorkStartMs } from "./domain/threadTiming";
export { withLatestRunModel } from "./domain/latestRunModel";
export { compareThreadVersion, newestThreadVersion } from "./domain/threadVersion";
export { applyObservedPullRequestToList } from "./domain/threadPullRequests";
export { resolveTaskLinkDisplayTitle } from "./domain/taskHandoffChain";
export type { ObservedPullRequest };
export type ReadonlyState<T> = T extends readonly (infer Value)[]
  ? readonly ReadonlyState<Value>[]
  : T extends object
    ? { readonly [Key in keyof T]: ReadonlyState<T[Key]> }
    : T;
/** A Workspace file a Run published, found by the path its reply cites. */
export type RunOutputFile = {
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly width?: number;
  readonly height?: number;
  readonly sizeBytes?: string;
  readonly sha256?: string;
  readonly screenshotAttachmentId?: string;
  readonly documentHeights?: readonly DocumentHeight[];
};

/**
 * What opening a cited Workspace file finds among its Run's outputs:
 * published, still being published (the Run is not delivered), timed out while
 * waiting for publication, failed to check status, or never published (the Run
 * is delivered without it).
 */
export type RunOutputResolution =
  | { readonly status: "published"; readonly file: RunOutputFile }
  | { readonly status: "pending" }
  | { readonly status: "retrying" }
  | { readonly status: "timed_out" }
  | { readonly status: "failed" }
  | { readonly status: "unavailable" | "too_large" | "workspace_not_running" | "publish_timed_out" | "file_unavailable" };

export interface ConversationFindState {
  query: string;
  phase: "idle" | "searching" | "ready" | "failed";
  /** The messages that contain `foundQuery`, oldest first. They stay while the next text is looked up. */
  matches: readonly ConversationFindMatch[];
  foundQuery: string;
  /** Older matches were left out. */
  truncated: boolean;
  currentId: string;
  /** Counts the answers received, so that a view acts on each one once. */
  answers: number;
}

/** One find inside an open conversation, from opening the bar to closing it. */
export interface ConversationFindService {
  readonly store: ReadonlyState<ConversationFindState>;
  /** True while the typed text waits for a pause, before it is sent. */
  readonly waiting: boolean;
  /** Drops the text still being looked up. */
  close(): void;
  type(text: string): void;
  /** Looks the text up now, without waiting for a pause in typing. */
  search(): Promise<void>;
  select(messageId: string): void;
  /** Re-merges unindexed live messages into the current match list. */
  syncLive(): void;
  /** Moves to the next matching message, including one that arrived since the last answer. */
  step(direction: FindDirection): ConversationFindMatch | undefined;
}

export type MessageContextLoadResult = "located" | "missing" | "superseded";

/** Live Router reply context supplied by the open conversation view when finding text. */
export interface ConversationFindLiveContext {
  readonly publishedReplies?: readonly PublishedReply[];
  readonly suppressedNativeReplyRunIds?: readonly string[];
}

/** Follows the files Runs publish after they settle, until delivered. */
export interface RunOutputsService {
  file(threadId: string, runId: string, path: string): RunOutputFile | null;
  status(threadId: string, runId: string, path: string): RunOutputResolution["status"];
  /** Whether it is known by now which files the Run published, or that this cannot be read. */
  answered(threadId: string, runId: string): boolean;
  subscribe(listener: () => void): () => void;
  /**
   * Watches a Run's outputs while an unresolved reference is mounted.
   * Returns an idempotent cleanup function to release the watch on unmount.
   */
  watch(threadId: string, runId: string): () => void;
  /**
   * Forces a fresh read-only check for a Run's published outputs (without
   * waking any sandbox) and restarts fallback watching if still pending.
   */
  retry(threadId: string, runId: string): void;
  /**
   * Finds the file a Run published from path, reading its outputs again
   * unless they are already known or delivered. Rejects when the read fails.
   */
  resolve(
    threadId: string,
    runId: string,
    path: string,
    signal: AbortSignal,
    options?: { readonly forceRefresh?: boolean },
  ): Promise<RunOutputResolution>;
}

/** Files replies delivered from this Mac, shown before their upload is done and in place of it afterwards. */
export interface LocalRunFilesService {
  file(threadId: string, messageId: string, path: string): RunOutputFile | null;
  subscribe(listener: () => void): () => void;
  /** Looks for the file, and keeps it while a card shows it. */
  watch(threadId: string, messageId: string, path: string): () => void;
  /** Has an upload shown from this Mac's copy, if this page shows that already or it is still the same file. */
  link(upload: RunOutputFile, at: { computerId: string; threadId: string; messageId: string; path: string }): void;
  /** Keeps this Mac's copy while a card shows the upload. */
  holdUpload(uploadId: string): () => void;
  /** Shows the upload itself from now on. */
  refuseUpload(uploadId: string): void;
}

export interface HistoricalAttachmentService {
  readonly store: ReadonlyState<{
    items: Record<string, HistoricalAttachment>;
    localPreviews: Record<string, string>;
  }>;
  setLocalPreview(id: string, url: string): void;
  releaseLocalPreview(id: string): void;
  markPreviewFailed(id: string): void;
  prepare(id: string, options?: { forceRefresh?: boolean }): Promise<void>;
  /** Name, type and size for a card that does not show the file itself; `prepare` gets that ready too. */
  prepareDetails(id: string): Promise<void>;
  resolveMany(ids: readonly string[], signal: AbortSignal): Promise<void>;
  peekContent(
    id: string,
  ): {
    url: string;
    previewUrl?: string;
    /** The top of a long image, for chat cards that crop the rest away. */
    topPreviewUrl?: string;
    fileName: string;
    mimeType: string;
    sizeBytes?: string;
    resourceId?: string;
    threadId?: string;
    screenshotAttachmentId?: string;
    width?: number;
    height?: number;
    durationMs?: number;
    documentTitle?: string;
    documentHeights?: readonly DocumentHeight[];
  } | null;
  resolveDownload(id: string, signal: AbortSignal): Promise<{ url: string; fileName: string }>;
  /** Another address for this Mac's copy of an attachment, which whoever asked revokes; undefined without a copy. */
  copyLocalUrl(id: string): string | undefined;
  resolveContent(
    id: string,
    signal: AbortSignal,
    options?: { forceRefresh?: boolean },
  ): Promise<{
    url: string;
    previewUrl?: string;
    /** The top of a long image, for chat cards that crop the rest away. */
    topPreviewUrl?: string;
    fileName: string;
    mimeType: string;
    sizeBytes?: string;
    resourceId?: string;
    threadId?: string;
    screenshotAttachmentId?: string;
    width?: number;
    height?: number;
    durationMs?: number;
    documentTitle?: string;
    documentHeights?: readonly DocumentHeight[];
  }>;
}
export interface ThreadComposerService {
  readonly store: ReadonlyState<ComposerCommandsState>;
  openCommands(): Promise<void>;
  refreshCommands(): Promise<void>;
}
export type ComposerSettingsPreparation = Pick<ThreadSettingsService, "prepareSend" | "executionSignal" | "hasPendingSave"> & {
  readonly store: Pick<ThreadSettingsService["store"], "switchingExecution">;
};
export type WebsiteImageComment = WebsiteCommentDraft & { content: Extract<WebsiteCommentDraft["content"], { type: "image" }> };
export interface WebsiteCommentPreparation {
  annotate(comment: WebsiteImageComment, snapshot: Blob, number: number, signal: AbortSignal): Promise<Blob>;
  release(sources: readonly WebsiteCommentSource[]): void;
}
export interface DraftSubmission {
  readonly text: string;
  readonly files: File[];
  readonly captured?: import("../../shared/chat/composerDraftStore").CapturedComposerDraft;
  readonly selection: { readonly computerId: string; readonly agentKey: string; readonly modelSourceId: string; readonly model: string };
}
export type ThreadSendMode = "queue" | "steer" | "auto";
export interface QuestionAnswerRef {
  readonly replyId: string;
  readonly optionId?: string;
}

export interface ThreadSendOptions {
  /** Runs within the captured input's delivery, not before capturing its composer. */
  readonly beforeSubmit?: () => Promise<void>;
  readonly onArchived?: () => Promise<void>;
  /** Optional explicit formal Router question being answered by this submission. */
  readonly questionAnswer?: QuestionAnswerRef;
  /** Runs synchronously once the draft passes validation and is captured for submission. */
  readonly onAccepted?: () => void;
  /** Runs once when the Server confirms the submitted input. */
  readonly onConfirmed?: () => void;
  /** Runs if the captured input is permanently rejected (whether or not the draft was restored). */
  readonly onRejected?: (draftRestored: boolean) => void;
  /** Runs when this input is canceled or the queue reports a delivery failure. */
  readonly onQueueInvalidated?: () => void;
}
export type { ConversationReadPort } from "./ports/dokodPort";
/**
 * A view of a conversation, asked before early messages go. Null while the reader is not idle at its end; otherwise
 * tells whether nothing before `first` is on screen or still has to be pointed out.
 */
export type TrimGuard = () => ((first: ConversationMessage) => boolean) | null;
export interface ThreadService {
  readonly _serviceBrand: undefined;
  readonly store: ReadonlyState<ThreadState>;
  readonly composer: ThreadComposerService;
  readonly historicalAttachments: HistoricalAttachmentService;
  readonly runOutputs: RunOutputsService;
  readonly localRunFiles: LocalRunFilesService;
  /** Starts finding text inside this conversation, loading its code on first use. */
  startFind(liveContext?: () => ConversationFindLiveContext): Promise<ConversationFindService>;
  readonly composerDraftRevision: number;
  readonly steerTarget: Run | undefined;
  readonly activeRun: Run | undefined;
  configureComposerSettings(settings: ComposerSettingsPreparation, onDispose?: () => void): () => void;
  /** Names the Router conversation a Router Thread continues; its input is addressed there. */
  configureRouterConversation(routerConversationId: string): void;
  /** Opens the main conversation on a Matter ("" for all of it): sends go there, and the composer shows its draft. */
  focusMatter?(matterId: string): void;
  hasMatterDraft?(matterId: string): boolean;
  /** Adds the draft of one Matter to another's, or to the whole conversation's. */
  moveMatterDraft?(from: string, to: string): void;
  /** Optional override for conversation page reads (e.g. Router hydrated timeline endpoints). */
  configureConversationReader?(reader: import("./ports/dokodPort").ConversationReadPort | null): void;
  /** Returns all loaded `kind === "reference"` messages across both the live tail and any active history focus slice. */
  loadedReferenceMessages?(): readonly ConversationMessage[];
  configureWebsiteComments(preparation: WebsiteCommentPreparation): () => void;
  saveWebsiteComment(comment: WebsiteCommentDraft, snapshot?: Blob): boolean;
  removeWebsiteComment(id: string): void;
  invalidateWebsiteComments(frameId: string, reason: string, layoutTokens?: readonly string[]): void;
  selectReply(messageId: string): void;
  selectReplyQuote(quote: ReplyQuote): void;
  /** Populates an inline choice into the composer draft (preserving existing text) with its reply quote and focuses the composer. Returns false when rejected. */
  draftQuickReply(
    text: string,
    replyTo?: ReplyQuote,
  ): boolean;
  clearReply(): void;
  /** Returns focus to the composer after an external action inserts text. */
  focusComposer(): void;
  /** Inserts a canonical inline mention at the composer caret and focuses it. */
  insertComposerMention(markdown: string): boolean;
  takeComposerInsert(): string | undefined;
  /** Whether the draft has room for one more quote. */
  canInsertMessageQuote(): boolean;
  /** Inserts an excerpt message quote as an inline mention chip at the composer caret. */
  insertMessageQuote(
    payload: MessageQuotePayload,
    options?: { readonly label?: string },
  ): boolean;
  /** Loads a message's context page or reveals it on the live page without writing `commandError`. */
  loadMessageContext(
    messageId: string,
    terms?: readonly string[],
    intent?: AbortSignal,
    quote?: ConversationQuotePayload,
  ): Promise<MessageContextLoadResult>;
  /** Shows a message in its context; `terms` are the search words to mark around it. */
  locateMessage(messageId: string, terms?: readonly string[], intent?: AbortSignal, quote?: ConversationQuotePayload): Promise<boolean>;
  /** Aborts an in-flight off-page locate request without leaving the current slice. */
  cancelLocate(): void;
  /** Clears any temporarily revealed hidden message. */
  clearRevealedMessage(): void;
  /** Clears a pending in-page scroll target (optionally only if matching `revision`). */
  clearScrollTarget?(revision?: number): void;
  returnToConversation(): void;
  revealMessage(
    messageId: string,
    terms?: readonly string[],
    quote?: ConversationQuotePayload,
    options?: import("./domain/models").RevealMessageRequestOptions,
  ): void;
  returnToLatest(): Promise<boolean>;
  /**
   * Changes the open draft. A composer names its own `draft` and the text it last saw there:
   * once set aside, it may only change a draft that is still the one it knows.
   */
  changeText(
    text: string,
    composerEdit?: boolean,
    draft?: { readonly matterId: string; readonly seenText: string },
  ): void;
  addFiles(files: File[]): void;
  addResourceAttachment(input: {
    readonly name: string;
    readonly resourceId: string;
    readonly mimeType?: string;
    readonly sizeBytes?: number;
    readonly previewUrl?: string;
    readonly previewFallbackUrl?: string;
  }): boolean;
  removeAttachment(id: string): void;
  /** Uploads one failed attachment again; the draft and its other attachments stay as they are. */
  reuploadAttachment(id: string): void;
  /** Puts a newly picked file in the place of a failed attachment. */
  replaceAttachment(id: string, file: File): void;
  /** Adopts a DraftAttachmentBatch directly into the composer draft. */
  adoptDraftAttachments?(batch: DraftAttachmentBatch): void;
  /** Returns the local browser File for a draft/pending attachment when still in memory. */
  localAttachmentFile?(id: string): File | undefined;
  refresh(): Promise<void>;
  /** Reads the conversation again after a failed catch-up, reporting it as one. */
  retryCatchUp(): void;
  /** Reflects a 0-latency optimistic stop initiated outside this ThreadService (e.g. Router /stop). */
  noteExternalStopRequested?(): void;
  older(options?: { pageSize?: number; singlePage?: boolean }): Promise<void>;
  /** Loads what follows an earlier page (`historyFocus`), until it meets the live conversation. */
  newer(): Promise<void>;
  /**
   * Silently prefetches the next older history page into an in-memory buffer
   * without toggling `loadingOlder` or surfacing errors.
   */
  prefetchOlder(pageSize?: number): void;
  /** Enough messages arrived in this open conversation to let its earliest ones go. */
  readonly trimDue: boolean;
  /** Registers a view whose agreement `trimOldMessages` needs. */
  guardTrim(guard: TrimGuard): () => void;
  /** Lets go of early rounds if the conversation and all its views are idle; scrolling up reads them again. */
  trimOldMessages(): Promise<void>;
  /** True when an older history page is buffered in memory for instant prepend. */
  hasPrefetchedOlder(): boolean;
  /** Reads the steps of a Run named in `store.omittedSteps`; does nothing for any other Run. Never wakes a sandbox. */
  loadRunSteps(runId: string): Promise<void>;
  loadToolDetails(refs: readonly { id: string; version: string }[], signal: AbortSignal): Promise<void>;
  loadMessageBody(messageId: string, version: string, signal?: AbortSignal, sourceThreadId?: string): Promise<string | null>;
  /** A caller handing off a draft can reclaim it if this input is refused due to archival. */
  send(mode?: ThreadSendMode, options?: ThreadSendOptions): Promise<void>;
  /** The composer goes on being written after its last send, as by voice input: if that input is rejected it returns in front of the new text. */
  keepLastInputIfRejected(): void;
  /** Submits a previously captured initialization draft without touching a newer composer. */
  sendCapturedDraft(draft: Pick<DraftSubmission, "text" | "files" | "captured">, options?: ThreadSendOptions): Promise<void>;
  /**
   * Refuses the message this conversation was created with, when it could not start: says why and withdraws it, so it
   * does not hold back the next one. The caller returns its text and files to the composer.
   */
  rejectCreatingInput(queuedInput: QueuedInput): void;
  /** Enqueues text independently of the draft. Returns the drain promise if accepted. */
  sendTextPreservingDraft(
    text: string,
    mode?: "queue" | "auto",
    options?: {
      readonly prepared?: boolean;
      readonly questionAnswer?: QuestionAnswerRef;
      readonly onRejected?: () => void;
      readonly onQueueInvalidated?: () => void;
    } & QuickReplySendOptions,
  ): Promise<void> | undefined;
  retrySend(id?: string): Promise<void>;
  removeQueuedInput(id: string): Promise<void>;
  editQueuedInput(id: string): Promise<void>;
  cancel(runId?: string): Promise<void>;
  /** Re-sends a stop whose outcome is unknown; the server wakes the computer if needed. */
  retryStop(): Promise<void>;
  /** Ends the dialogue's plan refusal notice once the account recovered. */
  clearPlanRefusal(): void;
  /** Stops one running background task; the Thread reports its end. */
  stopBackgroundTask(taskId: string): Promise<void>;
  answer(
    interaction: Interaction,
    answer: InteractionAnswer,
  ): Promise<void>;
}
export interface AgentDraftService {
  readonly _serviceBrand: undefined;
  readonly target: AgentRef;
  readonly store: ReadonlyState<AgentState>;
  readonly managed: ManagedAgent | null;
  selectModel(modelSourceId: string, model: string): void;
  /** Ensures an Assistant configuration draft has a valid source and model choice. */
  ensureDraftDefaults(): Promise<void>;
  waitForFirstInstallModel(signal: AbortSignal): Promise<boolean>;
  /** Reads every bound source without changing the draft selection. */
  openModelMenu(): Promise<void>;
  refreshModelMenu(modelSourceId?: string): Promise<void>;
  addFiles(files: File[]): void;
  removeAttachment(id: string): void;
  /** Returns the local browser File for a draft attachment when still in memory. */
  localAttachmentFile?(id: string): File | undefined;
  readonly draftSubmission: DraftSubmission | null;
  changeDraftText(text: string): void;
  /** Locks the Assistant draft text and files for its first send. */
  beginDraftSubmission(text: string): DraftSubmission | null;
  confirmDraftSubmission(): void;
  rejectDraftSubmission(message: string): void;
}
export {
  threadSidebarScopeKey,
  workbenchSidebarScopeKey,
} from "./domain/sidebarScope";
export {
  SUBTASK_SIDEBAR_KIND,
  createSubTaskSidebarContent,
  type SubTaskSidebarPayload,
} from "./domain/subTaskSidebar";

export interface AgentWorkbenchService {
  readonly _serviceBrand: undefined;
  readonly account: Account;
  readonly store: ReadonlyState<AccountState & {
    assistantThreadId: string;
    stoppingThreadIds: readonly string[];
    /** True once authoritative network thread data has been observed (distinguishes cache hydration from live runs). */
    threadsFromNetwork: boolean;
    /** True once a full network directory snapshot has landed (single-thread realtime pushes alone do not set this). */
    directoryFromNetwork: boolean;
    driveItems: readonly DriveItemSummary[];
    driveItemsLoading: boolean;
    driveItemsError: string;
  }>;
  readonly view: WorkbenchViewService;
  readonly taskProgress: TaskProgressViewService;
  readonly previewAttachments: HistoricalAttachmentService;
  readonly draftRegistry?: import("../../shared/chat/composerDraftStore").ComposerDraftRegistryHandle;
  readonly management: AgentManagementService;
  /** The account's computer directory, both kinds. */
  readonly computers: IComputerDirectory;
  readonly preferredDraftComputerId: string;
  readonly location: WorkbenchLocation;
  setAssistantThread(threadId: string): void;
  restoreLocation(location: WorkbenchLocation): Promise<void>;
  /** Synchronously returns an already-instantiated ThreadService without creating one or changing leases. */
  peekLoadedThread(id: string): ThreadService | null;
  /** Synchronously reads a Thread from the loaded services, the directory, or the on-demand cache. */
  peekThread(id: string): Thread | undefined;
  /** Read-only server keyword search across historical Threads (never wakes a sandbox). */
  searchThreads(
    query: string,
    signal: AbortSignal,
    options?: { readonly includeRouter?: boolean; readonly limit?: number },
  ): Promise<import("@dokod/sdk").ThreadSearchResult>;
  /**
   * Pins a ThreadService instance against LRU reclamation/disposal while an
   * external view or controller keeps a strong reference to it across switches.
   * Pinned cold threads still pauseLive(false) to drop heavy state and listeners.
   */
  retainThread(id: string): () => void;
  /** Observes an existing owned Thread without changing the selected surface or execution target. */
  observeThread(
    id: string,
    signal: AbortSignal,
    initialConversation?: import("@dokod/sdk").ConversationSnapshot | null,
    options?: {
      readonly viewMode?: "outline" | "dialogue";
      readonly conversationReader?: import("./ports/dokodPort").ConversationReadPort;
    },
  ): Promise<{ thread: ThreadService; opened: Promise<void>; release(): void }>;
  /**
   * Lightweight read-only live stream for one Thread: reads a conversation
   * snapshot (skipping queued-inputs, GetThread and Computer refreshes)
   * and forwards pushed ConversationChanges while holding a LiveDemand lease.
   * Never wakes a sandbox.
   */
  subscribeThreadLive(
    threadId: string,
    callbacks: {
      onSnapshot(snapshot: ConversationSnapshot): void;
      onChanges(changes: readonly ConversationChange[]): void;
      onError(error: unknown): void;
    },
    signal: AbortSignal,
    options?: { readonly pageSize?: number; readonly maxBodyBytes?: number; readonly viewMode?: "outline" | "dialogue" },
  ): () => void;
  /** Observes live task transitions that need attention, excluding historical snapshots. */
  onTaskAttention(listener: (event: TaskAttention) => void): () => void;
  /** Subscribes to a pushed hint of the account socket; returns the release. */
  onRealtimeHint<N extends RealtimeHintName>(name: N, subscription: RealtimeHintSubscription<N>): () => void;
  /** Borrows ordinary draft defaults without navigating, opening history, or executing. */
  draftAgent(computerId: string, agentKey?: string, allowedAgentKeys?: readonly string[]): AgentDraftService | null;
  pendingDraftAgent(): AgentDraftService | null;
  navigate(surface: WorkbenchSurface): void;
  openExtensionsTab(tab: WorkbenchExtensionsTab): void;
  refresh(): Promise<void>;
  /** Reflects a 0-latency optimistic stop initiated outside this ThreadService (e.g. Router /stop). */
  noteExternalStopRequested?(): void;
  refreshThreads(): Promise<void>;
  /** Searches or lists recent dokod Drive items for the composer `@` picker. */
  refreshDriveItems(query?: string): Promise<void>;
  /** Reflects a pull request state observed by the drawer (e.g. after merge) on linked tasks immediately. */
  notePullRequest(pr: ObservedPullRequest): void;
  /** Requests stopping a running Thread's active Run; never wakes an offline computer on read. */
  stopThread(id: string): Promise<"stopped" | "already_ended">;
  /** Reads a delegated child Thread within a root Thread's tree without waking a sandbox. */
  subTask(
    rootThreadId: string,
    childId: string,
    signal: AbortSignal,
    options?: { readonly cursor?: string; readonly includeConversation?: boolean; readonly pageSize?: number },
  ): Promise<SubTask>;
  /** Stops a delegated child Thread (and any nested children) within a root Thread's tree. */
  stopSubTask(rootThreadId: string, childId: string, signal: AbortSignal): Promise<SubTask>;
  toggleThreadPinned(id: string): Promise<void>;
  setThreadPinned(id: string, pinned: boolean, options?: { readonly silent?: boolean }): Promise<void>;
  /** Archives a Thread (reversible) and stops its running Run and delegated children; stopping may wake the computer like stopThread. */
  closeThread(id: string): Promise<Thread>;
  /** Reopens a closed Thread; never wakes a sandbox. */
  reopenThread(id: string): Promise<Thread>;
  /** Opens a Thread in the right-side Task Detail Drawer; with a message it also locates and highlights that message. */
  openById(id: string, options?: TaskDrawerLocation): Promise<void>;
  /** Closes the right-side Task Detail Drawer. */
  closeTaskDrawer(): void;
  /** Marks a queued message-locate request for the Task Detail Drawer as consumed. */
  consumeTaskDrawerLocate(nonce: number): void;
  /** Speculatively warms a Thread's recent conversation snapshot without activating any sandbox. */
  prefetchThread(id: string, options?: { viewMode?: "outline" | "dialogue" }): Promise<void>;
  /** Returns whether a fresh prefetched snapshot is already cached in memory for the Thread. */
  hasPrefetchedSnapshot(id: string, viewMode?: "outline" | "dialogue"): boolean;
  /** Joins an existing prefetch for this view only. A failed or retired read resolves to null. */
  pendingThreadPrefetch(id: string, viewMode: "outline" | "dialogue"): Promise<ConversationSnapshot | null> | undefined;
  /** Reads a fresh prefetched conversation snapshot without consuming it; never wakes a sandbox. */
  peekPrefetchedSnapshot(id: string): ConversationSnapshot | null;
  openAutomation(automationId: string): void;
  /** Tracks whether the Agent management cards are visible on screen (including unified view on /workspaces). */
  setComputersVisible?(visible: boolean): void;
}
export interface WorkbenchViewService {
  readonly store: ReadonlyState<{
    workspaceOrder: readonly string[];
    agentOrder: readonly string[];
    /** Developer option: personal Router Threads also appear in Tasks. */
    showRouterThreads: boolean;
  }>;
  toggleRouterThreads(): void;
  setWorkspaceOrder(order: readonly string[]): void;
  setAgentOrder(order: readonly string[]): void;
}
export const IAgentWorkbench = createDecorator<AgentWorkbenchService>(
  "dokod-agent-workbench",
);
export { directoryStatus, type DirectoryStatus } from "./domain/threadProgress";
export { isHiddenThreadOrigin, isWorkThreadVisible } from "./domain/threadNavigation";
export {
  extractRunDeliverables,
  parseDokodArtifactMention,
  type RunDeliverable,
} from "./domain/runDeliverables";
export { parseWebPreviewMention } from "./domain/webPreviewMentions";
export {
  matchesMessageContextTarget,
  parseMessageContextTarget,
  resolveRouterReplyTarget,
} from "../../shared/chat/messageContextTarget";
export {
  formatPublishedReplyMarkdown,
  projectPublishedReplies,
  publishedReplyBodyText,
  validReplyAttachmentId,
  type PublishedReply,
} from "./domain/publishedReplies";
export type { TaskExecutionStatus } from "./domain/taskContext";
export {
  isSettledTaskExecutionStatus,
  isWorkingAfterRunEnded,
  resolveThreadExecutionStatus,
  type ThreadExecutionStatusInput,
} from "./domain/taskExecutionStatus";
export { errorMessage, threadLabel } from "./domain/models";
export {
  listThreads,
  readListedThreads,
  subscribeListedThreads,
  type ListedThreads,
  type TaskProgressSections,
} from "./domain/listedThreads";
export type { TaskAgentLabel } from "./domain/threadTaskTraceProjection";
export {
  ActiveTaskOrderTracker,
  compareActiveTaskOrder,
  compareProgress,
  isActiveTaskThread,
  progressTimeLabel,
  stabilizeVisibleActiveTaskOrder,
  resolveActiveTaskAnchorTime,
  type ActiveTaskOrderAnchor,
  type ActiveTaskOrderAnchors,
} from "./domain/threadProgress";
export type * from "./domain/models";

export interface TaskProgressSectionState {
  /** The listed Threads in order; each is in the directory's `threadsById`. */
  ids: string[];
  cursor: string;
  loaded: boolean;
  loading: boolean;
  error: string;
}
/** A Thread list the page pages through. */
export type TaskProgressListSection = Exclude<ThreadProgressListSection, ThreadProgressSection | "closed">;
/** A total the Server counts: each list, and the progress sections that split "active" and "completed". */
export type TaskProgressCountKey = Exclude<ThreadProgressListSection, "closed">;
export interface TaskProgressState {
  sections: Record<TaskProgressListSection, TaskProgressSectionState>;
  counts: Partial<Record<TaskProgressCountKey, number>>;
  activeOrderAnchors: Record<string, import("./domain/threadProgress").ActiveTaskOrderAnchor>;
  previewRefreshing: Record<string, true>;
}
export interface TaskProgressViewService {
  readonly store: ReadonlyState<TaskProgressState>;
  activate(): void;
  /** Read-only counts activation for closed badges without eagerly loading full section lists. */
  activateCounts(): void;
  /** Tracks whether a visible Tasks list consumer is on screen so background recovery defers list reloads. */
  setListVisible?(visible: boolean): void;
  /** Retains a visible consumer of running Tasks (e.g. WorkspacesPage, TaskLiveWallPanel), which keeps "active" fully loaded. */
  retainWorkingSectionConsumer?(): () => void;
  showPinned(visible: boolean): void;
  reloadPinned(): void;
  /** Reads the next page of 20. A failure keeps the rows and the cursor; calling again retries. */
  loadMore(section: TaskProgressListSection): Promise<void>;
  /** Reads the rest of a list, for a consumer that needs every row. */
  loadAll(section: TaskProgressListSection): Promise<void>;
  refreshPreview(threadId: string): void;
  /** Synchronously reads in-memory Thread metadata/preview without network or sandbox activation. */
  peekThreadMetadata(threadId: string): Thread | null;
  /** Reads HTTP-only Thread metadata with preview on demand without waking any sandbox. */
  readThreadMetadata(threadId: string): Promise<Thread | null>;
  markDone(thread: Thread, done: boolean): Promise<void>;
  /** Sets a Thread that stopped to wait aside as done, when the user asks for it. False when it still waits or went on in a new Run. */
  markWaitDone(thread: Thread): Promise<boolean>;
}
