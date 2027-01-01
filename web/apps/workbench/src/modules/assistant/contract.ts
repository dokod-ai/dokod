import type { PreviewImages } from "../../shared/chat/previewImages";
import type { ThreadResources } from "./ports/assistant";

import type { InboxSettingsService } from "./application/inbox-settings-service";
import type { InboxService } from "./application/inbox-service";
import type { HandoffListController } from "../handoffs/contract";
import { createDecorator } from "@dokod/infra/di";
import type { AssistantRouterProfile } from "./ports/router-profile";
import type { ThreadSettingsService } from "../threads/contract";
import type { ThreadService } from "../agent/contract";
import type { RegistrationState, RegistrationBrand } from "./domain/registration";

import type { AssistantState as Assistant, AssistantReply as RouterReply, ChannelConnectionPermissions, DiscordBotDiagnostics, GuestConversationSettings, GuestConversation, GuestParticipant, PendingSetupRequest, PendingSetupRequestKind, RouterExecutionTarget as AssistantDraftSelection, TelegramBotDiagnostics, TelegramBotSettings } from "@dokod/sdk";
import type { TaskOriginalPromptQuery, TaskPromptRound } from "../../shared/chat/taskPromptHistory";

export interface AssistantTaskThreads {
  readonly _serviceBrand: undefined;
  observe(
    threadId: string,
    signal: AbortSignal,
    options?: { readonly router?: boolean },
  ): ThreadResources | Promise<ThreadResources>;
}
export const IAssistantTaskThreads = createDecorator<AssistantTaskThreads>("dokod.assistant.taskThreads");


export type { AssistantBinding as Binding, AssistantState as Assistant, AssistantReply as RouterReply, ChannelConnectionPermissions, GuestPermission, GuestConversationSettings, GuestConversation, GuestParticipant, PendingSetupRequest, PendingSetupRequestKind, RouterExecutionTarget as AssistantDraftSelection, TelegramBotDiagnostics, TelegramBotSettings } from "@dokod/sdk";
export interface PendingInitialDraftAttachment {
  readonly id: string;
  readonly name: string;
  readonly type: "image" | "file";
  readonly mimeType?: string;
  readonly sizeBytes?: number;
  readonly previewUrl?: string;
  readonly videoPreviewUrl?: string;
  readonly file?: File;
}
export interface PendingInitialDraft {
  readonly inputId: string;
  readonly text: string;
  readonly agentKey: string;
  readonly attachments: readonly PendingInitialDraftAttachment[];
}
/** Exposes the mounted layout's actual coverage to notification navigation. */
export interface AssistantPageVisibility {
  routerVisible(): boolean;
  overlayOpen: boolean;
  closeOverlay(): void;
}

export interface ConversationMatterAttribution {
  readonly refsById: Readonly<Record<string, import("@dokod/sdk").MatterRef>>;
  readonly byInputId: Readonly<Record<string, readonly string[]>>;
  readonly byRunId: Readonly<Record<string, readonly string[]>>;
  readonly byTaskThreadId: Readonly<Record<string, string>>;
}

export interface AssistantRouterViewSnapshot {
  readonly replies: readonly RouterReply[];
  readonly toolSettledRunIds?: readonly string[];
  readonly suppressedNativeReplyRunIds?: readonly string[];
  readonly dispatchReceiptRunIds?: readonly string[];
  readonly focusedMatterByInputId?: Readonly<Record<string, string>>;
  readonly matterAttribution?: ConversationMatterAttribution;
  readonly handoffs: readonly import("../handoffs/contract").AgentHandoff[];
  readonly runLinks: readonly import("../handoffs/contract").RouterRunTaskLink[];
  /** Runs whose `runLinks` were read after they completed. */
  readonly handoffReadRunIds?: readonly string[];
  readonly guestConversations: readonly GuestConversation[];
  readonly missingReferences?: readonly import("@dokod/sdk").ConversationReference[];
  readonly referenceHydrationErrors?: Readonly<Record<string, string>>;
}
export interface ChannelPermissionSnapshot {
  readonly missingScopes: readonly string[];
  readonly missingEvents?: readonly string[];
  readonly updateUrl: string;
  readonly slackHomeTabDisabled?: boolean;
  readonly telegram?: TelegramBotDiagnostics;
  readonly discord?: DiscordBotDiagnostics;
  readonly checkErrorCode?: string;
  readonly checking: boolean;
  /** The Telegram setting being turned on, or the webhook being registered again, from this page. */
  readonly applying?: keyof TelegramBotSettings | "webhook";
}
export interface AssistantSnapshot {
  readonly firstInstallSendPending?: boolean;
  /** The selected tab's Router conversation; empty for a local draft tab. */
  readonly selectedRouterConversationId: string;
  /** The current Thread of the selected Router conversation once observed. */
  readonly currentRouterThreadId: string;
  /** Replies, handoffs and guests of each kept Router pane, by Router conversation. */
  readonly routerViews: Readonly<Record<string, AssistantRouterViewSnapshot>>;
  readonly guestConversations: readonly GuestConversation[];
  readonly guestSettings: Readonly<Record<string, { readonly value: GuestConversationSettings | null; readonly busy: boolean; readonly error: string }>>;
  readonly channelPermissions: Readonly<Record<string, ChannelPermissionSnapshot>>;
  readonly slackSharedAppEnabled: boolean;
  readonly slackOAuthStarting: boolean;
  readonly guestHistory: { readonly entry: GuestConversation; readonly participants: readonly GuestParticipant[]; readonly loading: boolean; readonly error: string } | null;
  readonly guestParticipantsByThread?: Readonly<Record<string, readonly GuestParticipant[]>>;
  readonly phase: "loading" | "ready" | "failed" | "signed_out";
  /** True only after the authoritative Home bootstrap has settled (never flipped by `refreshBindings()`). */
  readonly homeReady: boolean;
  readonly error: string;
  readonly agent: Assistant | null;
  readonly replies: readonly RouterReply[];
  /** Authoritative account-wide unresolved formal questions across strictly active Routers. */
  readonly pendingQuestions: readonly RouterReply[];
  /** Authoritative account-wide unresolved setup requests across active Routers and direct Task Threads. */
  readonly pendingSetupRequests: readonly PendingSetupRequest[];
  readonly toolSettledRunIds?: readonly string[];
  readonly suppressedNativeReplyRunIds?: readonly string[];
  readonly dispatchReceiptRunIds?: readonly string[];
  readonly focusedMatterByInputId?: Readonly<Record<string, string>>;
  readonly matterAttribution?: ConversationMatterAttribution;
  readonly text: string;
  /** Initial main-thread draft captured synchronously while Initialize + Thread observe run. */
  readonly pendingInitialDraft: PendingInitialDraft | null;
  readonly command: string;
  readonly initialTargetRouterConversationId: string;
  readonly returnedDraft: boolean;
  /** Newly bound channel connection IDs currently waiting for listener startup. */
  readonly connectingBindings: readonly string[];
  /** Incremented when an external action writes the draft and should return focus to the composer. */
  readonly composerFocusRevision: number;
  /** Incremented when returning focus to the Home composer should also close open right-side drawers and overlays. */
  readonly rightPaneDismissRevision: number;
  /** Incremented whenever the attached Router thread/settings handles change. */
  readonly routerThreadRevision: number;
  readonly loadingMoreRouters: boolean;
  readonly creatingDraftTab: boolean;
  readonly resetMainConfirmId?: string;
  /** Question answers submitted locally in each Router conversation while waiting for server settlement (`replyId -> fullAnswerText`). */
  readonly locallyAnsweredQuestions: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Option IDs chosen locally when answering preset options (`replyId -> optionId`) while waiting for server settlement. */
  readonly locallyAnsweredQuestionOptions?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Question reply IDs currently submitting an explicit dismiss request. */
  readonly dismissingQuestionReplyIds: Readonly<Record<string, boolean>>;
  /** Option being submitted from a Needs you card (`replyId -> optionId`), until Server accepts or refuses it. */
  readonly answeringQuestionOptionIds: Readonly<Record<string, string>>;
}
export interface AssistantDraftChoice { readonly value: string; readonly label: string; }
export interface AssistantDraftComputerChoice extends AssistantDraftChoice {
  readonly computerLocation: "cloud" | "local";
  /** It takes no work now, so it is never the default choice. */
  readonly unavailable?: boolean;
}
export interface AssistantDraftSourceChoice extends AssistantDraftChoice { readonly kind?: string; }
export interface AssistantDraftModelChoice extends AssistantDraftChoice {
  /** Versioned model an alias ID currently stands for. */
  readonly resolvedModel?: string;
  /** Needs the account's extra usage: "off" is locked, "on" is billed on top of the plan. */
  readonly extraUsage?: "off" | "on";
}
export interface AssistantDraftModelGroup extends AssistantDraftSourceChoice {
  readonly models: readonly AssistantDraftModelChoice[];
  readonly loading: boolean;
  readonly error: string;
}
export interface AssistantDraftRefreshOptions {
  readonly preserveDraft?: boolean;
  readonly preferredTarget?: {
    readonly computerId: string;
    readonly agentKey?: string;
  };
}
export interface AssistantDraftSnapshot {
  readonly text: string;
  readonly loading: boolean;
  readonly attachments: import("../agent/contract").ReadonlyState<import("../agent/contract").AssistantDraftInputState["attachments"]>;
  readonly error: string;
  readonly computers: readonly AssistantDraftComputerChoice[];
  /** The computer directory was read and the account has no Cloud Computer. */
  readonly computerless: boolean;
  readonly agents: readonly AssistantDraftChoice[];
  readonly modelGroups: readonly AssistantDraftModelGroup[];
  readonly selection: AssistantDraftSelection;
}
export interface AssistantDraftController {
  readonly store: AssistantDraftSnapshot;
  readonly canSubmit: boolean;
  waitForFirstInstallModel(signal: AbortSignal): Promise<boolean>;
  /** The computer directory was read and the account has no Cloud Computer. */
  readonly computerless: boolean;
  /** Monotonic revision incremented on user draft text, attachment, or target edits. */
  readonly draftRevision: number;
  /** True while local staged attachments have not yet been handed off to a bound Agent draft. */
  readonly hasUnboundAttachments: boolean;
  readonly pendingSubmission: import("../agent/contract").DraftSubmission | null;
  /** Offers the retained profile as the draft's default selection after a reset; null clears it. An explicit choice releases the seed. Metadata reads only. */
  retain(selection: AssistantDraftSelection | null): Promise<void>;
  changeText(text: string): void;
  load(): Promise<void>;
  refresh(options?: AssistantDraftRefreshOptions): Promise<void>;
  selectTarget(computerId: string, agentKey: string): Promise<void>;
  /** Takes the unsent text and files along to an Agent on another computer. */
  moveTo(target: { readonly computerId: string; readonly agentKey: string }): Promise<void>;
  selectModel(modelSourceId: string, model: string): void;
  openModels(): Promise<void>;
  refreshModels(modelSourceId?: string): Promise<void>;
  openComputers(): void;
  addFiles(files: File[]): void;
  removeAttachment(id: string): void;
  localAttachmentFile?(id: string): File | undefined;
  beginSubmission(text: string): import("../agent/contract").DraftSubmission | null;
  confirmSubmission(): void;
  rejectSubmission(message: string): void;
}
export interface RegistrationController {
  readonly store: RegistrationState;
  open(brand?: RegistrationBrand): void;
  close(): void;
  restart(): void;
  retry(): void;
}
export interface FeishuResourcesController {
  preload(id: string): void;
  readonly store: import("./domain/feishu-resources").FeishuResourcesState;
  open(connectionId: string, brand?: RegistrationBrand): void;
  close(): void;
  authorize(): void;
  retry(): void;
  reauthorize(): void;
  changeAdditionalScopes(text: string): void;
  extend(): void;
}
export interface RouterMigrationResult {
  readonly ok: boolean;
  readonly busy?: boolean;
  readonly error?: string;
}
export interface AssistantAccount { readonly id: string; readonly displayName: string; readonly avatarUrl: string; }
export interface IAssistantService {
  previewImages(routerConversationId: string, threadId: string): PreviewImages;
  readonly account: AssistantAccount;
  readonly _serviceBrand: undefined;
  readonly store: AssistantSnapshot;
  readonly thread: ThreadService | null;
  readonly settings: ThreadSettingsService | null;
  /** Cached Thread and settings handles for a visited Router conversation tab. */
  routerResources(routerConversationId: string): {
    readonly thread: ThreadService;
    readonly settings: ThreadSettingsService;
  } | null;
  readonly draft: AssistantDraftController;
  readonly guestThread: ThreadService | null;
  readonly taskOriginalPrompts: {
    peek(query: TaskOriginalPromptQuery): readonly TaskPromptRound[] | undefined;
    observe(query: TaskOriginalPromptQuery, publish: (rounds: readonly TaskPromptRound[] | null) => void): () => void;
    prefetch(query: TaskOriginalPromptQuery): () => void;
  };
  loadGuestSettings(connectionId: string): Promise<void>;
  saveGuestSettings(connectionId: string, value: GuestConversationSettings): Promise<void>;
  openGuestHistory(entry: GuestConversation): Promise<void>;
  closeGuestHistory(): void;
  ensureGuestParticipants?(guestThreadId: string, requiredUserId?: string): void;
  /**
   * Appends without sending. An explicit main target waits for Home to resolve the main tab.
   * Closes the right pane unless `dismissRightPane` is false.
   */
  stagePrompt(prompt: string, target?: "main", options?: { readonly dismissRightPane?: boolean }): void;
  /** Focuses the active Home composer without altering draft text. */
  focusComposer(): void;
  /**
   * Inserts one inline mention chip followed by a trailing space into the Home composer.
   * Closes the right pane unless `dismissRightPane` is false.
   */
  stageMention(markdown: string, options?: { readonly dismissRightPane?: boolean }): void;
  /** Whether the open Home composer can take a quote now. */
  canInsertMessageQuote(): boolean;
  /** Inserts a quote chip into the open Home composer; false when it takes none now. */
  insertMessageQuote(
    payload: import("../agent/contract").MessageQuotePayload,
    options?: { readonly label?: string },
  ): boolean;
  readonly registration: RegistrationController;
  preloadSlackRegistration(id: string): void;
  readSlackRegistration(id: string, signal: AbortSignal): import("@dokod/sdk").SlackRegistration | Promise<import("@dokod/sdk").SlackRegistration>;
  readonly slackApi: import("@dokod/sdk").SlackClient;
  readonly telegram: import("./domain/telegram").TelegramController;
  preloadDiscordRegistration(id: string): void;
  readDiscordRegistration(id: string, signal: AbortSignal): import("@dokod/sdk").DiscordRegistration | Promise<import("@dokod/sdk").DiscordRegistration>;
  readonly discordApi: import("@dokod/sdk").DiscordClient;
  readonly feishuResources: FeishuResourcesController;
  readonly handoffs: HandoffListController;
  dismissQuestion(replyId: string, options?: { readonly routerConversationId?: string }): Promise<void>;
  /** Removes a settled/dismissed setup request from the local pending snapshot and advances the read fence. */
  markPendingSetupRequestSettled?(kind: PendingSetupRequestKind, requestId: string): void;
  answerQuestion(replyId: string, optionId: string): Promise<void>;
  /** Answers a question of any Router conversation, open or not, without switching to it. */
  answerPendingQuestion(routerConversationId: string, replyId: string, optionId: string): Promise<void>;
  /** Same as `answerPendingQuestion`, with the owner's own words instead of an option. */
  answerPendingQuestionText(routerConversationId: string, replyId: string, text: string): Promise<void>;
  answerQuestionText(replyId: string, text: string): Promise<void>;
  selectQuickReply(
    text: string,
    mode?: "auto" | "queue",
    options?: {
      /** Runs once the message is on its way; not called when nothing was sent. */
      readonly onAccepted?: () => void;
      /** Runs when a message on its way ends up not sent. */
      readonly onRejected?: () => void;
    } & import("../agent/contract").QuickReplySendOptions,
  ): Promise<void>;
  /** Opens or closes the Web main-Router reset confirmation dialog for a specific main conversation ID. */
  requestResetMain?(routerConversationId?: string): void;
  cancelResetMain?(): void;
  /** Starts or stops client-side Matter input hydration. */
  configureMattersEnabled?(enabled: boolean, visible?: boolean): void;
  /** Sends a clickable empty-state starter choice through the real send flow with settle motion. */
  sendStarterPrompt(
    text: string,
    beforeSubmit?: () => Promise<void>,
  ): Promise<boolean>;
  /** Speculatively warms a background Router tab's dialogue snapshot (read-only, never wakes sandboxes). */
  prefetchTab(id: string): void;
  load(): Promise<void>;
  refresh(): Promise<void>;
  /** Refreshes the account-wide pending questions and setup requests snapshot without waking sandboxes. */
  refreshPendingItems?(): Promise<void>;
  /** Keeps the main conversation's current Agent up to date while Computers is open. */
  observeMainRouter(): () => void;
  /** Reads Assistant bindings without opening or observing the Router Thread. */
  preloadBindings(): Promise<void>;
  refreshBindings(): Promise<void>;
  /** Checks granted platform permissions for active bindings that support upgrades. */
  syncChannelPermissions(): void;
  /** Checks one channel connection's granted platform permissions; never wakes sandboxes. */
  checkChannelPermissions(connectionId: string, refresh?: boolean): Promise<ChannelConnectionPermissions | null>;
  /** Turns one Telegram bot setting on; resolves to whether Telegram now reports it on, null when left unanswered. */
  enableTelegramSetting(connectionId: string, setting: keyof TelegramBotSettings): Promise<boolean | null>;
  /** Reconnects the bot's webhook and checks it; returns the outcome, or null when left unanswered. */
  repairTelegramWebhook(
    connectionId: string,
    options?: { readonly takeOver?: boolean },
  ): Promise<"repaired" | "token_invalid" | "conflict" | "failed" | null>;
  loadSlackOAuthConfig(): Promise<void>;
  startSlackOAuth(options?: {
    readonly returnPath?: string;
    readonly connectionId?: string;
  }): Promise<string | null>;
  /**
   * Authorizes Slack where this window cannot navigate to the provider: `open`
   * hands the page to the system browser, and each return to this window asks
   * whether it finished. Resolves to whether Slack connected before the
   * authorization expired or another one replaced it.
   */
  authorizeSlackExternally(
    options: { readonly returnPath?: string; readonly connectionId?: string },
    open: (authorizeUrl: string) => void,
  ): Promise<boolean>;
  /** Follows a newly bound channel briefly until its listener connects or errors. */
  followBinding(connectionId: string): void;
  changeText(text: string): void;
  /** Unified composer draft store for any logical slot (`boot-preview`, `router-setup`, `router-draft:<id>`, `thread:<id>`, `matter:<id>`). */
  composerDraft(key: import("../../shared/chat/composerDraftStore").DraftKey): import("../../shared/chat/composerDraftStore").ComposerDraftHandle;
  captureFirstInstallDraft(
    beforeSubmit: () => Promise<void>,
    routerConversationId?: string,
    options?: { readonly starterText?: string },
  ): import("../computers/contract").FirstInstallContinuation | undefined;
  cancelFirstInstallDraft(): void;
  addPreviewFiles(files: File[]): void;
  removePreviewAttachment(id: string): void;
  send(
    mode?: "auto" | "queue",
    beforeSubmit?: () => Promise<void>,
    onConfirmed?: () => void,
  ): Promise<void>;
  recoverComputerMemoryInput(runId: string, targetComputerId?: string, beforeSubmit?: () => Promise<void>): Promise<boolean>;
  restoreInitialDraft(): void;
  /** Selects a tab; `setupTabId` selects the first slot while the account has no main, where the setup composer sits. */
  selectTab(id: string): void;
  /** Only a confirmed missing active Router can fall back to read-only history. */
  openRouterThread(
    threadId: string,
    options?: {
      readonly signal?: AbortSignal;
      readonly messageId?: string;
      readonly runId?: string;
      readonly authorRole?: string;
      readonly terms?: readonly string[];
      readonly quote?: import("../agent/contract").ConversationQuotePayload;
    },
  ): Promise<"opened" | "archived" | "cancelled">;
  loadTaskReply(routerId: string, runId: string, signal: AbortSignal): Promise<void>;
  /** Ensures Router replies for `runIds` are loaded (joining any in-flight batch for the same Run). */
  ensureRepliesForRuns(
    routerId: string,
    runIds: readonly string[],
    signal: AbortSignal,
    options?: { readonly requireReplyId?: string },
  ): Promise<void>;
  /** Returns the server-resolved message location from fresh loaded handoffs, or null to fall back to locate API. */
  resolveLoadedHandoffMessageLocation(taskThreadId: string): import("../handoffs/contract").HandoffMessageLocation | null;
  readHistoricalReply(routerId: string, replyId: string, runId: string, signal: AbortSignal, taskThreadId?: string): Promise<{
    reply?: RouterReply;
    toolSettledRunIds?: readonly string[];
    suppressedNativeReplyRunIds?: readonly string[];
  }>;
  retryHydrateReferences?(routerId: string): void;
  /** Records a locally submitted input's focused Matter (or empty string for free send) immediately. */
  recordLocalInputMatter?(routerConversationId: string, inputId: string, matterId: string): void;
  /** Selects the Router tab only while it still owns this Thread as its current one. */
  selectRouterThread(routerConversationId: string, signal: AbortSignal): Promise<boolean>;
  createDraftTab(title: string, signal: AbortSignal): Promise<boolean>;
  loadMoreRouters(): Promise<void>;
  /** Lists archived Router conversations (projects and reset main conversations); metadata read only. */
  /** Closes a side conversation's tab (archives it). The main has no close: see `resetMain`. */
  archiveTab(id: string): Promise<void>;
  /** Resets the main conversation after the user confirmed. When `expectedRouterConversationId` is given, refuses if the main has changed. */
  resetMain(expectedRouterConversationId?: string): Promise<void>;
  renameTab(id: string, title: string): Promise<void>;
  editDraftProfile(id: string, profile: AssistantDraftSelection): void;
  syncRouterProfile(profile: AssistantRouterProfile | null): void;
  /** Disconnects a channel; a failure is reported in a toast and resolves to false. */
  unbind(connectionId: string): Promise<boolean>;
}
export const IAssistantService = createDecorator<IAssistantService>("personal-assistant");

export interface RouterMigrationCandidate {
  readonly computerId: string;
  readonly agentKey: string;
  readonly computerLabel: string;
  readonly agentLabel: string;
  /** Why it is shown but cannot be chosen now. */
  readonly unavailable: ComputerUnavailable | null;
}
export type RouterMigrationAction = "migrate" | "fallback";
export type RouterOwnershipCheck =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly error: string }
  | { readonly status: "unaffected" }
  | { readonly status: "affects_router" };
/** Narrow Workbench-scoped service for checking and migrating the Router from environment pages. */
export interface RouterMigrationService {
  readonly _serviceBrand: undefined;
  inspectComputerOwnership(computerId: string, signal?: AbortSignal): Promise<RouterOwnershipCheck>;
  inspectAgentOwnership(computerId: string, agentKey: string, signal?: AbortSignal): Promise<RouterOwnershipCheck>;
  candidatesForComputerDeletion(deletingComputerId: string): readonly RouterMigrationCandidate[];
  candidatesForAgentUninstall(
    computerId: string,
    agentKey: string,
    currentComputerLabel?: string,
  ): readonly RouterMigrationCandidate[];
  deleteComputerWithDisposition(input: {
    computerId: string;
    ownership: RouterOwnershipCheck;
    action: RouterMigrationAction;
    target?: { computerId: string; agentKey: string };
  }): Promise<{ readonly ok: boolean; readonly error?: string }>;
  migrateRouterTarget(input: {
    computerId: string;
    agentKey: string;
    /** The computer about to be deleted: a backup that runs on it is dropped. */
    deletingComputerId?: string;
  }): Promise<RouterMigrationResult>;
  notifyRouterEnvironmentChanged(): void;
}
export const IRouterMigrationService = createDecorator<RouterMigrationService>(
  "dokod-router-migration",
);
import type { AssistantDocument, DocumentKind } from "./domain/documents";
import type { ComputerUnavailable } from "../computer-directory/contract";
import type { MemoryFileEntry } from "@dokod/sdk";
import type { MemoryTreeFile } from "./ports/documents";
export interface AssistantDocumentBase {
  readonly base: AssistantDocument | null;
}
export interface MemoryFileDraft {
  readonly base: MemoryTreeFile | null;
  readonly loading: boolean;
}
export interface AssistantDocumentsSnapshot {
  readonly loading: boolean;
  readonly error: string;
  readonly drafts: Readonly<Record<DocumentKind, AssistantDocumentBase>>;
  readonly memoryFiles: readonly MemoryFileEntry[];
  readonly memoryFilesLoaded: boolean;
  readonly memoryFilesLoading: boolean;
  readonly memoryFilesError: string;
  readonly fileDrafts: Readonly<Record<string, MemoryFileDraft>>;
  readonly activeEdits: Readonly<Record<string, import("@dokod/sdk").MemoryEditJob>>;
  readonly lastUndoableRevision: Readonly<
    Record<string, { readonly revision: number; readonly paths: readonly string[] } | null>
  >;
  readonly editErrors: Readonly<Record<string, string>>;
  readonly editErrorCodes: Readonly<Record<string, string>>;
  readonly editNotices: Readonly<Record<string, string>>;
  readonly editDrafts: Readonly<Record<string, string>>;
  readonly lastSubmittedInstruction: Readonly<Record<string, string>>;
  readonly undoingScope: string;
}
export interface AssistantDocumentsController {
  readonly _serviceBrand: undefined;
  readonly store: AssistantDocumentsSnapshot;
  ensureMemoryFiles(paths: readonly string[], silent?: boolean): Promise<void>;
  loadMemoryFiles(paths: readonly string[]): Promise<void>;
  readonly lastRefreshedAt: number;
  refresh(options?: { readonly silent?: boolean }): Promise<void>;
  refreshMemoryFiles(options?: { readonly silent?: boolean }): Promise<void>;
  changeEditDraft(key: string, text: string): void;
  submitMemoryEdit(
    scope: import("@dokod/sdk").MemoryEditScope,
    instruction: string,
    projectKey?: string,
  ): Promise<import("@dokod/sdk").MemoryEditJob | null>;
  syncActiveEdits(): Promise<void>;
  handleMemoryEditHint(change: import("@dokod/sdk").MemoryEditChange): Promise<void>;
  undoScopeEdit(scope: import("@dokod/sdk").MemoryEditScope, projectKey?: string): Promise<boolean>;
  onMemoryScopeChanged(
    listener: (scope: import("@dokod/sdk").MemoryEditScope, projectKey: string) => void,
  ): () => void;
}
export const IAssistantDocuments = createDecorator<AssistantDocumentsController>("personal-assistant-documents");

export type { SlackController } from "./domain/slack";
export type { DiscordController } from "./domain/discord";

export type AssistantPromptDebug = Pick<
  import("./application/prompt-debug-service").PromptDebugService,
  | "_serviceBrand"
  | "store"
  | "load"
  | "save"
  | "selectPolicy"
  | "importPolicyPrompt"
  | "changePolicyText"
  | "changePolicyOverride"
  | "changeCapture"
  | "addSkillOverride"
  | "updateSkillRoot"
  | "updateSkillName"
  | "updateSkillContent"
  | "importSkillMarkdown"
  | "toggleSkillExpanded"
  | "removeSkillOverride"
  | "resetAllOverrides"
  | "openInput"
  | "closeInput"
>;
export const IAssistantPromptDebug = createDecorator<AssistantPromptDebug>("assistant-prompt-debug");

export type AssistantTimeZoneController = Pick<import("./application/time-zone-service").AssistantTimeZoneService, "_serviceBrand" | "store" | "preload" | "sync" | "saveOverride" | "ready">;
export const IAssistantTimeZone = createDecorator<AssistantTimeZoneController>("personal-assistant-time-zone");
export type AssistantLocaleController = Pick<import("./application/locale-service").AssistantLocaleService, "_serviceBrand" | "sync">;
export const IAssistantLocale = createDecorator<AssistantLocaleController>("personal-assistant-locale");

export type {
  UsageLimitRelayPolicy,
  AssistantAgentPreference,
  AssistantAgentPreferenceInput,
  ResolvedAgentRouting,
  ResolvedExecutionRecommendation,
  ResolvedRoutingSlot,
} from "./ports/agent-preference";
export type AssistantAgentPreferenceController = Pick<import("./application/agent-preference-service").AssistantAgentPreferenceService, "_serviceBrand" | "store" | "refresh" | "save">;
export const IAssistantAgentPreference = createDecorator<AssistantAgentPreferenceController>("personal-assistant-agent-preference");

export type {
  AssistantCustomPersona,
  AssistantPersonaPreset,
  AssistantPersonasState,
  SaveCustomPersonaInput,
} from "./ports/personas";
export type { PersonaMutationResult } from "./application/personas-service";
export type AssistantPersonasController = Pick<import("./application/personas-service").AssistantPersonasService, "_serviceBrand" | "store" | "refresh" | "select" | "saveCustom" | "deleteCustom">;
export const IAssistantPersonas = createDecorator<AssistantPersonasController>("personal-assistant-personas");

export type { AssistantRouterBackup, AssistantRouterProfile, AssistantRouterProfileState, AssistantRouterProfileStatus, SaveAssistantRouterProfileInput } from "./ports/router-profile";
export type {
  AssistantRouterProfilePhase,
  AssistantRouterProfileSnapshot,
  OptimisticRouterProfilePatch,
  RouterProfileErrorScope,
  SaveRouterProfileResult,
} from "./application/router-profile-service";
export type AssistantRouterProfileController = Pick<import("./application/router-profile-service").AssistantRouterProfileService, "_serviceBrand" | "store" | "captureVersion" | "syncFromAssistant" | "observeUsageLimits" | "refresh" | "save" | "applyOptimistic" | "dismissSaveError">;
export const IAssistantRouterProfile = createDecorator<AssistantRouterProfileController>("personal-assistant-router-profile");

export const IAssistantInboxSettings = createDecorator<InboxSettingsService>("personal-assistant-inbox-settings");

export type AssistantProactiveSuggestionsController = Pick<
  import("./application/proactive-suggestions-service").AssistantProactiveSuggestionsService,
  "_serviceBrand" | "store" | "refresh" | "setEnabled" | "save" | "runNow"
>;
export const IAssistantProactiveSuggestions = createDecorator<AssistantProactiveSuggestionsController>(
  "personal-assistant-proactive-suggestions",
);
export const IAssistantInbox = createDecorator<InboxService>("personal-assistant-inbox");
export type {
  OpenPullRequestOptions,
  PullRequestLinkTab,
  PullRequestStatusGlyph,
  PullRequestStatusStore,
} from "../../shared/chat/MarkdownPullRequestContext";
export {
  taskPullRequestGlyph,
  type TaskPullRequestGlyph,
} from "./domain/taskPullRequests";
export interface PullRequestStatusesController {
  readonly _serviceBrand: undefined;
  readonly store: import("../../shared/chat/MarkdownPullRequestContext").PullRequestStatusStore;
  observe(repository: string, number: number): void;
  recordTaskPullRequests(pullRequests: readonly import("@dokod/sdk").TaskPullRequest[]): void;
  setConnectionStatus(status: "unknown" | "connected" | "disconnected" | "reauth_required"): void;
}
export const IAssistantPullRequestStatuses = createDecorator<PullRequestStatusesController>("personal-assistant-pull-request-statuses");
export type {
  OpenPullRequest,
  OpenPullRequestViewerOptions,
  PullRequestDetailState,
  PullRequestFilesState,
  PullRequestObservedOptions,
  PullRequestObserver,
} from "./application/pull-request-viewer-service";
export type IPullRequestViewerService = Pick<
  import("./application/pull-request-viewer-service").PullRequestViewerService,
  | "_serviceBrand"
  | "store"
  | "open"
  | "close"
  | "refresh"
  | "reconcilePullRequestDetail"
  | "reconcileRemovedPullRequests"
  | "onPullRequestObserved"
  | "closePullRequest"
  | "revertPullRequest"
  | "openRevertPullRequest"
  | "mergePullRequest"
  | "disablePullRequestAutoMerge"
  | "loadPullRequestFiles"
>;
export const IPullRequestViewerService = createDecorator<IPullRequestViewerService>(
  "personal-assistant-pull-request-viewer",
);
export {
  INBOX_ITEM_MENTION_KIND,
  inboxItemMentionHref,
  inboxItemMentionMarkdown,
  parseInboxItemMention,
} from "./domain/inboxMentions";
export { inboxSuggestedAction } from "./domain/inboxSuggestedAction";

export const IComputerPreference = createDecorator<Pick<import("./application/computer-preference-service").ComputerPreferenceService, "_serviceBrand" | "store" | "save" | "refresh">>("assistant-computer-preference");

export type AssistantSettingsController = Pick<import("./application/assistant-settings-service").AssistantSettingsService, "_serviceBrand" | "preload" | "loadOnOpen" | "revalidateIfStale">;
export const IAssistantSettings = createDecorator<AssistantSettingsController>("personal-assistant-settings");

export {
  assistantSettingsSections,
  isMemorySettingsAlias,
  resolveAssistantSettingsSection,
  resolveAssistantSettingsUrlIntent,
  type AssistantSettingsSection,
} from "./domain/settingsModal";

export { sleepingDokoIcon } from "./domain/assistant-avatar/flowAppearance";
export { setupTabId } from "./domain/routerConversations";
export type { RouterConversationActivity, RouterConversationRecord, RouterConversationsSnapshot, RouterDraft } from "./domain/routerConversations";
export interface RouterConversationsController {
  readonly _serviceBrand: undefined;
  readonly activeTabRevision: number;
  readonly store: import("./domain/routerConversations").RouterConversationsSnapshot;
  setOpenTabOrder(ids: readonly string[]): void;
}

export const IRouterConversations = createDecorator<RouterConversationsController>("personal-assistant-router-conversations");

/** Restores archived (closed) tasks. */
export type ArchivedHistoryController = Pick<import("./application/archived-history-service").ArchivedHistoryService,
  "_serviceBrand" | "unarchiveTask">;
export const IAssistantArchivedHistory = createDecorator<ArchivedHistoryController>("personal-assistant-archived-history");

export type { LocalGitDiffTarget } from "./domain/local-git-diff";
export type {
  LocalGitDiffPhase,
  LocalGitFileDiffEntry,
} from "./application/local-git-diff-service";
export type LocalGitDiffController = Pick<
  import("./application/local-git-diff-service").LocalGitDiffService,
  "_serviceBrand" | "store" | "open" | "refresh" | "loadFileDiff" | "wakeAndLoad" | "close"
>;
export const ILocalGitDiffDrawer = createDecorator<LocalGitDiffController>("assistant-local-git-diff-drawer");

export type {
  AssistantLastScreenPreviewBaseline,
  AssistantLastScreenPreviewSnapshot,
} from "./application/assistant-last-screen-preview-service";
export type AssistantLastScreenPreviewController = Pick<
  import("./application/assistant-last-screen-preview-service").AssistantLastScreenPreviewService,
  "_serviceBrand" | "store" | "consumeHandedOffBaseline"
>;
export const IAssistantLastScreenPreview = createDecorator<AssistantLastScreenPreviewController>(
  "assistant-last-screen-preview",
);

export type {
  HomeOutputItem,
  HomeOutputKind,
  HomeOutputLocateTarget,
} from "./domain/homeOutputs";
export type {
  HomeOutputOpenOptions,
  HomeOutputsSnapshot,
} from "./application/home-outputs-service";
export type HomeOutputsController = Pick<
  import("./application/home-outputs-service").HomeOutputsService,
  | "_serviceBrand"
  | "store"
  | "activate"
  | "deactivate"
  | "watch"
  | "prewarm"
  | "refresh"
  | "retry"
  | "loadMore"
  | "retryLoadMore"
  | "openOutput"
  | "locateOutput"
  | "canResolveThumbnail"
  | "peekThumbnailUrl"
  | "resolveThumbnailUrl"
  | "markThumbnailFailed"
>;
export type AssistantHomeOutputs = Pick<
  import("./application/home-outputs-entry").HomeOutputsEntry,
  "_serviceBrand" | "loaded" | "open" | "prewarm"
>;
export const IAssistantHomeOutputs = createDecorator<AssistantHomeOutputs>(
  "assistant-home-outputs",
);

export type { MattersStoreSnapshot } from "./application/matters-service";
export type AssistantMatters = Pick<
  import("./application/matters-service").AssistantMattersService,
  "_serviceBrand" | "store" | "controller" | "open" | "requestOpenMatter" | "exitMatter" | "deactivate"
>;
export const IAssistantMatters = createDecorator<AssistantMatters>(
  "personal-assistant-matters",
);
