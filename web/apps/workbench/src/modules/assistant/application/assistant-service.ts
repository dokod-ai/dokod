import type { FirstInstallContinuation } from "../../computers/contract";
import { raceWithAbort } from "../../../shared/raceWithAbort";
import { retryDynamicImport } from "../../../shared/preloadableLazy";
import type { RouterConversationsService } from "./router-conversations-service";
import type { AssistantRouterProfile, AssistantRouterProfileStatus, ChannelConnectionPermissions, ConversationReference, CreateRouterInput, InputBlock, QueuedInput, RouterConversationContext, RouterSummary, TelegramBotSettings } from "@dokod/sdk";
import type { AssistantAccount, AssistantDraftController, Assistant, AssistantRouterProfileController, AssistantRouterViewSnapshot, Binding, ChannelPermissionSnapshot, GuestConversation, GuestConversationSettings, PendingSetupRequestKind, RouterReply } from "../contract";
import type { AgentWorkbenchService, ConversationReadPort, DraftSubmission, MessageQuotePayload, QuickReplySendOptions, ThreadService } from "../../agent/contract";
import type { AgentHandoff, HandoffListController, HandoffScope } from "../../handoffs/contract";
import type { ThreadSettingsService, ThreadSettingsSnapshot } from "../../threads/contract";
import type { RouterStateChange } from "../../agent/ports/dokodPort";
import { proxy, subscribe } from "valtio/vanilla";
import {
  hasThreadMessageMetaChange,
  hasThreadMessageRunIdChange,
  subscribeStoreFields,
} from "../../../shared/valtioFieldSubscribe";
import { DokodRequestError, DokodClientError, DokodServerError } from "@dokod/sdk";
import { toast } from "@dokod/ui-system/components/sonner";
import { BackgroundReadPacing } from "./background-read-pacing";
import { observeDocumentVisibility } from "../../../shared/useVisibleInterval";
import {
  BOOT_PREVIEW_DRAFT_KEY,
  ComposerDraftRegistry,
  ROUTER_SETUP_DRAFT_KEY,
  buildInputBlocksFromAttachments,
  checkAccountDraftBudget,
  ensureDraftAttachmentsUploaded,
  releaseDraftAttachmentBatch,
  routerDraftKey,
  threadDraftKey,
  toPendingDraftAttachments,
  type CapturedComposerDraft,
  type ComposerDraftHandle,
  type ComposerDraftRegistryHandle,
  type ComposerDraftStore,
  type DraftAttachmentBatch,
  type DraftKey,
  type PromoteDraftOptions,
} from "../../../shared/chat/composerDraftStore";
import { workbenchDraftSlotConfig } from "../../../shared/chat/workbenchDraftSlotConfig";
import type { AssistantSnapshot } from "../contract";
import { retainedTargetUnavailable, setupBlocker, setupUnchecked } from "../domain/setup";
import { selectNeedsYouItems } from "../domain/needsYouItems";
import { setupTabId } from "../domain/routerConversations";
import { resolveLoadedHandoffMessageLocation } from "../domain/taskConversationTarget";
import { errorMessage } from "../../../shared/errors";
import { t } from "../../../i18n";
import type { AssistantApiPort, AssistantHomePayload, ThreadFactory, ThreadResources } from "../ports/assistant";
import { TaskOriginalPromptCache } from "./taskOriginalPromptCache";
import { canStartComputerMemoryRecovery, computerMemoryRecovery, routerIdleForRecovery } from "../domain/computerMemoryRecovery";
import { conversationMessageText, isAssistantCommentary } from "../../../shared/chat/conversation";
import {
  captureAssistantPreviewWriteLease,
  clearAccountAssistantLastScreenPreview,
  onAssistantLastScreenCacheInvalidated,
  type AssistantPreviewWriteLease,
} from "../../../shared/assistantLastScreenCache";
import { clearMainLightTrialPrelude } from "../../../shared/signedOutAssistantDraft";
import {
  EMPTY_CONVERSATION_MATTER_ATTRIBUTION,
  MatterAttributionTracker,
  type MatterAttributionApplyOptions,
  type MatterAttributionPatch,
} from "../domain/matterAttributionState";
import { parseDokodArtifactMention } from "../../agent/contract";
import { parseUnresolvedWorkspaceFileLink, resolveMarkdownMediaKind } from "../../../shared/chat/markdownPlugins";
import { peekImageMetrics } from "../../../shared/chat/imagePreloadCache";
import { livePreviewImages, scheduleWriteAssistantLastScreenPreview } from "../../../shared/assistantLastScreenWriter";
import { readExplicitUrlRouterConversationId } from "../../../shared/assistantBootPrefs";
import type { AssistantLastScreenPreviewService } from "./assistant-last-screen-preview-service";
import { submittedInput } from "../../agent/domain/inputMentions";
import { threadAcceptsInput } from "../../agent/domain/models";
import { sameAgentRef, type AgentRef } from "../../agent-management/contract";
import { isBlockedInput } from "../../agent/domain/conversationInputs";
import {
  MESSAGE_QUOTE_MAX_COUNT,
  countMessageQuoteMentions,
  createMessageQuoteMention,
  createMessageQuotePlaceholder,
  messageQuoteLabel,
} from "../../agent/domain/messageQuoteMentions";
import { conversationDispatches } from "../domain/handoff-anchor";
import { resolveHandoffExecutionStatus } from "../domain/handoffExecutionStatus";
import { loadInlineChoiceDismissal, projectPublishedReplies, readListedThreads, resolveThreadExecutionStatus } from "../../agent/contract";
import { isPublishedChannelReply, isSuppressedNativeAssistantText } from "../../../shared/chat/publishedReplySuppression";
import { markRecentUserSend } from "../../../shared/chat/sendMotion";
import { appendStagedPrompt, type StagedPromptEntry } from "../domain/stagedPrompt";
import { isRouterClearCommand, isRouterStopCommand } from "../domain/stopCommand";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
function message(error: unknown): string {
  if (error instanceof DokodServerError) {
    if (error.reason === "UNAUTHENTICATED") return t("assistant.errors.unauthenticatedRefresh");
    if (error.reason === "ROUTER_BUSY") return t("assistant.errors.routerBusy");
    return errorMessage(error, t("assistant.errors.dokodUnavailable"));
  }
  return errorMessage(error, t("assistant.errors.dokodUnavailable"));
}
type StagedPrompt = StagedPromptEntry & { readonly dismissRightPane?: boolean };
const mainPromptTarget = Symbol("main");
type PromptTarget = string | typeof mainPromptTarget;

function appendPrompt(current: string, entry: StagedPrompt): string {
  return appendStagedPrompt(current, entry);
}

type RouterResource = RouterStateChange["resource"] | "summaries" | "resume";

const MAX_KEPT_ROUTER_CONTEXTS = 8;
// Only the Home response is capped. The client batches all remaining IDs.
const MAX_HOME_HANDOFF_IDS = 200;
const ACTIVE_RUN_STATES: ReadonlySet<string> = new Set(["pending", "running", "cancel_requested"]);
/** Stands in for the option ID while a typed answer is on its way; no option uses it. */
const TYPED_ANSWER_MARK = "typed-answer";
/** How long Server accepts the return from one Slack authorization. */
const SLACK_OAUTH_LIFETIME_MS = 10 * 60_000;
const EMPTY_MATTER_ATTRIBUTION = EMPTY_CONVERSATION_MATTER_ATTRIBUTION;
const EMPTY_ROUTER_VIEW: AssistantRouterViewSnapshot = {
  replies: [],
  toolSettledRunIds: [],
  suppressedNativeReplyRunIds: [],
  dispatchReceiptRunIds: [],
  focusedMatterByInputId: {},
  matterAttribution: EMPTY_MATTER_ATTRIBUTION,
  handoffs: [],
  runLinks: [],
  guestConversations: [],
  missingReferences: [],
  referenceHydrationErrors: {},
};
/** Marks these messages as sent from no Matter; what the Server says of them goes over it. */
function freeInputs(
  messages: readonly Pick<import("../../../shared/chat/conversation").DokodTranscriptMessage, "role" | "input">[] = [],
): Record<string, string> {
  return Object.fromEntries(
    messages.flatMap(({ role, input }) => (role === "user" && input?.inputId ? [[input.inputId, ""]] : [])),
  );
}
const MAX_REFERENCE_HYDRATION_BATCH = 200;
const INPUT_MATTERS_RETRY_MS = 10_000;
const MATTER_ATTRIBUTION_DEBOUNCE_MS = 150;
const MATTER_ATTRIBUTION_RETRY_BASE_MS = 5_000;
const MAX_MATTER_ATTRIBUTION_RETRIES = 3;
const PERMANENT_MATTER_ERRORS = new Set([
  "INVALID_ARGUMENT",
  "UNIMPLEMENTED",
  "PERMISSION_DENIED",
  "NOT_FOUND",
  "UNAUTHENTICATED",
]);
function referenceKey(ref: ConversationReference): string {
  return `${ref.refKind}\u0000${ref.refId}`;
}
function isQuestionSettled(reply: RouterReply | undefined): boolean {
  if (!reply?.question) return false;
  return !reply.question.pending || (Boolean(reply.question.decisionState) && reply.question.decisionState !== "pending");
}
function mergeIncomingReply(existing: RouterReply | undefined, incoming: RouterReply): RouterReply {
  if (!existing) return incoming;
  if (isQuestionSettled(existing) && incoming.question?.pending) {
    return existing;
  }
  if (existing.referenceMessageId && !incoming.referenceMessageId) {
    return { ...incoming, referenceMessageId: existing.referenceMessageId };
  }
  return incoming;
}
function mergeGuestConversations(
  existing: readonly GuestConversation[],
  incoming: readonly GuestConversation[],
): GuestConversation[] {
  if (!incoming.length) return [...existing];
  const byThreadId = new Map<string, GuestConversation>();
  for (const item of existing) byThreadId.set(item.threadId, item);
  for (const item of incoming) byThreadId.set(item.threadId, item);
  return [...byThreadId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** A kept Router pane, keyed by its Router conversation ID (1:1 with its Thread ID). */
interface RouterContextEntry {
  thread: ThreadService;
  settings: ThreadSettingsService;
  activeResources: ThreadResources | null;
  releaseRetain: () => void;
  readonly dirtyResources: Set<RouterStateChange["resource"]>;
  readonly observedRunIds: Set<string>;
  readonly pendingRepliesByRun: Map<string, Promise<void>>;
}
/** Runs whose handoffs a home response covers. */
function homeRunIds(home: AssistantHomePayload): string[] {
  return [...new Set([
    ...(home.conversation?.runs ?? []).map(({ run }) => run.id),
    ...(home.conversation?.messages ?? []).map(message => message.runId),
  ].filter((id): id is string => Boolean(id)))];
}
function completedRunIds(runs: readonly { readonly run: { readonly id: string; readonly state: string } }[] | undefined): string[] {
  return (runs ?? []).flatMap(({ run }) => (run.state === "completed" ? [run.id] : []));
}
function routerChangedMessage(): string { return t("assistant.errors.routerChanged"); }
function documentHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}
function unique<T extends { readonly id: string; readonly routerConversationId: string }>(rows: readonly T[], routerConversationId: string): T[] {
  return [...new Map(rows.filter(row => row.routerConversationId === routerConversationId).map(row => [row.id, row])).values()];
}
function uniqueAccountReplies(rows: readonly RouterReply[]): RouterReply[] {
  return [...new Map(rows.filter(row => Boolean(row.id && row.routerConversationId)).map(row => [row.id, row])).values()];
}
function uniqueAccountSetupRequests(
  rows: readonly import("../contract").PendingSetupRequest[],
): import("../contract").PendingSetupRequest[] {
  return [
    ...new Map(
      rows
        .filter((row) => Boolean(row.requestId && (row.routerConversationId || row.sourceThreadId)))
        .map((row) => [`${row.kind}:${row.requestId}`, row]),
    ).values(),
  ];
}
function mergeToolSettledRunIds(
  prev: readonly string[] | undefined,
  queriedRunIds: readonly string[],
  nextSettled: readonly string[] | undefined,
): string[] {
  const queried = new Set(queriedRunIds);
  const out = new Set<string>();
  for (const id of prev ?? []) {
    if (id && !queried.has(id)) out.add(id);
  }
  for (const id of nextSettled ?? []) {
    if (id) out.add(id);
  }
  return [...out];
}
/** Whether routerConversationId is an active Router conversation in agent. */
function hasActiveRouter(agent: Assistant | null, routerConversationId: string): boolean {
  return Boolean(routerConversationId && agent?.routers.some(router => router.routerConversationId === routerConversationId));
}
class InitialSettingsChanged extends Error {}

function uncertain(error: unknown): boolean {
  return !(error instanceof InitialSettingsChanged) && (!(error instanceof DokodRequestError) || error.uncertain || (error instanceof DokodClientError && error.kind === "INVALID_RESPONSE"));
}
function guestSettingsEqual(a: GuestConversationSettings, b: GuestConversationSettings): boolean {
  return a.requireGroupMention === b.requireGroupMention
    && a.enabled === b.enabled
    && a.permission === b.permission;
}

const routerPageSize = 100;

/** Owns only Router-specific intents. Ordinary Thread services own history and settings. */
export class AssistantService {
  declare readonly _serviceBrand: undefined;
  private readonly state = proxy<Mutable<AssistantSnapshot>>({
    selectedRouterConversationId: "", currentRouterThreadId: "", routerViews: {}, phase: "loading", homeReady: false, error: "", agent: null, replies: [], pendingQuestions: [], pendingSetupRequests: [], toolSettledRunIds: [], suppressedNativeReplyRunIds: [], dispatchReceiptRunIds: [], focusedMatterByInputId: {}, matterAttribution: EMPTY_MATTER_ATTRIBUTION,
    guestConversations: [], guestSettings: {}, channelPermissions: {}, slackSharedAppEnabled: false, slackOAuthStarting: false, guestHistory: null, guestParticipantsByThread: {},
    text: "", pendingInitialDraft: null, command: "", initialTargetRouterConversationId: "", returnedDraft: false, connectingBindings: [], composerFocusRevision: 0, rightPaneDismissRevision: 0, routerThreadRevision: 0, loadingMoreRouters: false, creatingDraftTab: false, resetMainConfirmId: "", locallyAnsweredQuestions: {}, locallyAnsweredQuestionOptions: {}, dismissingQuestionReplyIds: {}, answeringQuestionOptionIds: {},
  });
  readonly store: AssistantSnapshot = this.state;
  private readonly fetchedTaskHandoffs = new Map<string, AgentHandoff | null>();
  private readonly inflightGuestParticipants = new Set<string>();
  private readonly checkedGuestParticipantUsers = new Map<string, Set<string>>();
  private readonly resolveKnownTaskHandoff = (threadId: string): AgentHandoff | null | undefined => {
    for (const handoff of this.handoffs.store.handoffs) {
      if (handoff.taskThreadId === threadId) return handoff;
    }
    for (const view of Object.values(this.state.routerViews)) {
      for (const handoff of view.handoffs) {
        if (handoff.taskThreadId === threadId) return handoff;
      }
    }
    return this.fetchedTaskHandoffs.has(threadId)
      ? (this.fetchedTaskHandoffs.get(threadId) ?? null)
      : undefined;
  };
  private readonly rememberFetchedTaskHandoff = (
    threadId: string,
    handoff: AgentHandoff | undefined,
  ): void => {
    this.fetchedTaskHandoffs.set(threadId, handoff ?? null);
    if (this.fetchedTaskHandoffs.size > 256) {
      this.fetchedTaskHandoffs.delete(this.fetchedTaskHandoffs.keys().next().value!);
    }
  };
  readonly taskOriginalPrompts = new TaskOriginalPromptCache(async (query, signal, previous) => {
    const { readTaskOriginalPrompt } = await retryDynamicImport(() => import("./taskOriginalPrompt"));
    return readTaskOriginalPrompt(this.api, query, signal, previous, {
      resolveKnownHandoff: this.resolveKnownTaskHandoff,
      rememberHandoff: this.rememberFetchedTaskHandoff,
    });
  });
  private readonly lifetime = new AbortController();
  private resources: ThreadResources | null = null;
  private readonly routerContexts = new Map<string, RouterContextEntry>();
  private readonly repliesReadSeqByRouter = new Map<string, number>();
  private readonly repliesAppliedSeqByRouter = new Map<string, { refresh: number; latest: number }>();
  private readonly inflightReferenceKeys = new Map<string, Set<string>>();
  private readonly inflightInputMatterIds = new Map<string, Set<string>>();
  private inputMattersRetryAt = 0;
  private mattersEnabled = false;
  private mattersVisible = true;
  private matterAttributionSeq = 0;
  private lastMatterHint = 0;
  private readonly matterAttributionTrackers = new Map<string, MatterAttributionTracker>();
  private matterAttributionDirty = false;
  private matterAttributionInFlight: Promise<void> | null = null;
  private matterAttributionInFlightDirty = false;
  private matterAttributionDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  private matterAttributionRetryTimer: ReturnType<typeof setTimeout> | undefined;
  private matterRetries = 0;
  private stopMatterHints?: () => void;
  configureMattersEnabled(enabled: boolean, visible = true): void {
    const nextEnabled = Boolean(enabled);
    const nextVisible = Boolean(visible);
    const changed = this.mattersEnabled !== nextEnabled || this.mattersVisible !== nextVisible;
    this.mattersEnabled = nextEnabled;
    this.mattersVisible = nextVisible;
    if (!nextEnabled || !nextVisible) {
      clearTimeout(this.matterAttributionDebounceTimer);
      this.matterAttributionDebounceTimer = undefined;
      clearTimeout(this.matterAttributionRetryTimer);
      this.matterAttributionRetryTimer = undefined;
      return;
    }
    if (!changed) return;
    this.matterRetries = 0;
    if (this.routerId && this.thread) {
      this.hydrateMissingInputMatters(this.routerId, this.thread);
    }
    if (this.matterAttributionDirty) {
      this.scheduleMatterAttributionRefresh();
    }
  }
  private readonly queuedHintedReferences = new Map<string, Map<string, ConversationReference>>();
  private readonly referenceReadSeqByRouter = new Map<string, number>();
  private readonly referenceAppliedSeqByRouter = new Map<string, Map<string, number>>();
  private readonly permissionChecks = new Map<string, AbortController>();
  private guestResources: ThreadResources | null = null;
  private guestRead: AbortController | null = null;
  private loading: Promise<void> | null = null;
  private loaded = false;
  private routerPages: number;
  private pendingReads = new Set<RouterResource>();
  private readonly draftRegistry: ComposerDraftRegistryHandle;
  private readonly ownsDraftRegistry: boolean;
  private bootPreviewOwnerId = "";
  private pendingReadForeground = false;
  private pendingBackgroundReplyIds = new Set<string>();
  private readonly backgroundReads = new BackgroundReadPacing();
  private backgroundReadTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly stopVisibilityObservation: () => void;
  /** Router settings mismatches already reconciled by reading the Router list, keyed by Router conversation ID. */
  private readonly reconciledRouterSettings = new Map<string, string>();
  private bindingsRead: Promise<void> | null = null;
  private observingMainRouter = false;
  private bindingsReadQueued = false;
  private bindingDeadlines = new Map<string, number>();
  private bindingTimer: ReturnType<typeof setTimeout> | undefined;
  private stopDraftObservation: (() => void) | null = null;
  private stopRouterObservation: (() => void) | null = null;
  private stopRunObservation: (() => void) | null = null;
  private observedRunIds = new Set<string>();
  private readonly settledDispatchReplyRuns = new Set<string>();
  private readonly handoffReads = new Set<Promise<void>>();
  /** The selected Router conversation whose current Thread `resources` observe. */
  private routerId = "";
  /** Current Thread of the Router an initial send targets. */
  private initialTargetThreadId = "";
  private draftRecovered = false;
  private selectionRead = new AbortController();
  private routerListRevision = 0;
  private stopThreadHints?: () => void;
  private stopTaskListObservation?: () => void;
  private readonly stopPreviewInvalidation: () => void;
  private writeAuthorizationRevoked = false;
  private readonly confirmedPreviewLeases = new Map<string, AssistantPreviewWriteLease>();
  private resolveDismissedChoiceIds: Awaited<ReturnType<typeof loadInlineChoiceDismissal>>["resolvePreviewChoiceDismissals"] | null = null;
  private loadingDismissedChoiceIds = false;
  private adjacentTabWarmupTimer: ReturnType<typeof setTimeout> | undefined;
  private pendingItemsReadSeq = 0;
  private pendingItemsAppliedSeq = 0;
  private pendingItemsInflight: Promise<void> | null = null;
  private pendingItemsDirty = false;
  private pendingItemsExpiryTimer: ReturnType<typeof setTimeout> | undefined;
  private pendingItemsExpiryBackoff: { earliestMs: number; attempts: number } | null = null;
  private pendingItemsRetryTimer: ReturnType<typeof setTimeout> | undefined;
  private pendingItemsRetryCount = 0;
  private readonly stagedPrompts = new Map<PromptTarget, StagedPrompt[]>();
  private pendingRouterLocate: {
    readonly token: number;
    readonly threadId: string;
    readonly messageId: string;
    readonly runId: string;
    readonly authorRole: string;
    readonly terms: readonly string[];
    readonly quote?: import("../../agent/contract").ConversationQuotePayload;
  } | null = null;
  private routerLocateSeq = 0;
  private readonly guestConfirmed = new Map<string, GuestConversationSettings>();
  private readonly guestQueuedSave = new Map<string, GuestConversationSettings>();
  private readonly guestActiveFlush = new Map<string, Promise<void>>();
  private readonly guestLoading = new Map<string, Promise<void>>();
  private initialExplicitRouterId: string;
  constructor(
    private readonly api: AssistantApiPort,
    private readonly threads: ThreadFactory,
    readonly handoffs: HandoffListController & { dispose(): void },
    readonly account: AssistantAccount,
    readonly draft: AssistantDraftController,
    private readonly tabs: RouterConversationsService,
    private readonly workbench:
      | (Pick<AgentWorkbenchService, "location" | "onRealtimeHint" | "peekLoadedThread" | "peekPrefetchedSnapshot" | "store" | "taskProgress" | "management" | "computers"> &
          Partial<Pick<AgentWorkbenchService, "retainThread" | "refreshThreads" | "draftRegistry">>)
      | undefined,
    private readonly onRetireRouter: ((threadId: string) => void) | undefined,
    private readonly lastScreenPreview: Pick<
      AssistantLastScreenPreviewService,
      "store" | "markAuthoritativeReady" | "markAuthoritativeFailed" | "dismissForLostAccess"
    > | undefined = undefined,
    initialExplicitRouterId = typeof window !== "undefined"
      ? readExplicitUrlRouterConversationId(window.location.search)
      : "",
    private readonly routerProfile?: Pick<
      AssistantRouterProfileController,
      "store" | "captureVersion" | "syncFromAssistant" | "save"
    >,
    sharedDraftRegistry?: ComposerDraftRegistryHandle,
  ) {
    this.initialExplicitRouterId = initialExplicitRouterId;
    const inheritedRegistry = sharedDraftRegistry ?? workbench?.draftRegistry;
    if (inheritedRegistry) {
      this.draftRegistry = inheritedRegistry;
      this.ownsDraftRegistry = false;
    } else {
      this.draftRegistry = new ComposerDraftRegistry({
        accountId: account.id,
        uploadFile: this.api.uploadFile ? (file, signal) => this.api.uploadFile!(file, signal) : undefined,
        lifetimeSignal: this.lifetime.signal,
        resolveSlotConfig: workbenchDraftSlotConfig,
        onUploadError: (msg) => {
          toast.error(msg, { id: `draft-upload-error:${msg}` });
        },
      });
      this.ownsDraftRegistry = true;
    }
    if (workbench) {
      void retryDynamicImport(() => import("./router-tab-unread")).then(({ bindRouterTabUnread }) => {
        if (!this.lifetime.signal.aborted) bindRouterTabUnread(
          tabs, api, this.lifetime.signal, this.store, workbench,
          (id, home) => {
            this.seedRouterHandoffs(id, home);
            this.readMissingHandoffs(id);
          },
        );
      }, error => console.error("[dokod] Conversation tab updates unavailable:", error));
    }
    this.stopPreviewInvalidation = onAssistantLastScreenCacheInvalidated((reason) => {
      this.confirmedPreviewLeases.clear();
      if (reason === "auth" || reason === "account-switch") {
        this.writeAuthorizationRevoked = true;
        this.bootPreviewOwnerId = "";
        this.draftRegistry.clearSlot(BOOT_PREVIEW_DRAFT_KEY);
        this.draftRegistry.setPreuploadEnabled(ROUTER_SETUP_DRAFT_KEY, false);
      }
    });
    this.routerPages = Math.max(1, Math.ceil(tabs.store.openTabOrder.length / routerPageSize));
    if (this.localDraft) {
      this.state.text = this.localDraftSlot(this.tabs.store.activeTabId).store.text;
    }
    this.stopDraftObservation = subscribe(draft.store, () => this.restoreDraft(), true);
    this.stopVisibilityObservation = observeDocumentVisibility((visible) => {
      if (this.lifetime.signal.aborted) return;
      if (!visible) {
        clearTimeout(this.pendingItemsRetryTimer);
        this.pendingItemsRetryTimer = undefined;
        clearTimeout(this.matterAttributionDebounceTimer);
        this.matterAttributionDebounceTimer = undefined;
        clearTimeout(this.matterAttributionRetryTimer);
        this.matterAttributionRetryTimer = undefined;
        return;
      }
      // Returning to the tab reads what hints asked for while it was hidden, and lifts the breaker.
      this.resetBackgroundReadPacing();
      this.resumeBackgroundReads();
      if (this.loaded || this.state.agent) void this.refreshPendingItems();
      this.matterRetries = 0;
      if (this.matterAttributionDirty) this.scheduleMatterAttributionRefresh();
    });
    const changed = ({ resource, routerConversationId, runId, taskThreadId, replyId, guestThreadId }: RouterStateChange) => {
      if (resource === "pending_items") {
        if ((this.loaded || this.state.agent) && !documentHidden()) {
          void this.refreshPendingItems();
        }
        return;
      }
      if (this.observingMainRouter && !this.loaded && resource === "current") {
        void this.refreshBindings();
        return;
      }
      if (
        resource === "replies" &&
        routerConversationId &&
        (replyId || guestThreadId) &&
        this.api.routerConversationContext
      ) {
        const handled = this.handleTargetedRouterEntityHint(
          routerConversationId,
          replyId,
          guestThreadId,
        );
        if (handled) return;
      }
      // The Run and Task a hint names are all that changed; without them everything on screen may have.
      const handoffScope: HandoffScope | null = resource === "handoffs" && routerConversationId && (runId || taskThreadId)
        ? { runIds: runId ? [runId] : [], taskThreadIds: taskThreadId ? [taskThreadId] : [] }
        : null;
      if (!routerConversationId && resource !== "bindings") {
        this.markAllBackgroundRoutersDirty(resource);
        if (this.loaded && (resource === "replies" || resource === "current")) {
          this.queueAllBackgroundRepliesRefresh();
        }
      }
      if (routerConversationId && resource !== "bindings" && routerConversationId !== this.state.selectedRouterConversationId) {
        if (handoffScope) {
          if (this.routerContexts.has(routerConversationId)) this.handoffs.invalidate(routerConversationId, handoffScope);
          return;
        }
        this.markRouterDirty(routerConversationId, resource);
        if (this.loaded && (resource === "replies" || resource === "current") && this.routerContexts.has(routerConversationId)) {
          this.requestBackgroundRepliesRefresh(routerConversationId);
        }
        if ((resource === "current" || resource === "handoffs") && this.loaded) {
          void this.requestRead(this.routerId || this.localDraft ? "summaries" : "current", undefined, true);
        }
        return;
      }
      if (resource === "bindings") {
        if (this.loaded || this.state.agent) void this.refreshBindings();
        return;
      }
      if (resource === "handoffs" && this.loaded) {
        const id = this.state.selectedRouterConversationId;
        this.handoffs.invalidate(id, handoffScope ?? this.loadedHandoffScope(id));
      }
      if (this.loaded) void this.requestRead(resource, undefined, true);
      else if (resource === "current" && this.state.agent) void this.refreshBindings();
    };
    this.stopRouterObservation = workbench?.onRealtimeHint("dokod.router.state.changed", {
      apply: changed,
      // A missed or unreadable hint reads the current Router again and marks cached background Routers dirty.
      reread: () => {
        this.markAllBackgroundRoutersDirty("current");
        if (this.routerId && this.thread) {
          this.hydrateMissingReferences(this.routerId, this.thread, { forceAll: true });
        }
        if (this.loaded || this.state.agent) void this.refreshPendingItems();
        changed({ resource: "current" });
      },
    }) ?? null;
    this.stopThreadHints = workbench?.onRealtimeHint("dokod.thread.changed", {
      apply: ({ threadId, currentRunState, threadState, progress }) => {
        const router = this.state.agent?.routers.find(item => item.routerConversationId === threadId);
        if (!router) return;
        if (this.observingMainRouter && threadId === this.state.agent?.mainRouterConversationId &&
            (threadState || (currentRunState && currentRunState !== "running"))) {
          if (!this.loaded) void this.refreshBindings();
          else if (threadState && this.routerId === threadId) void this.requestRead("summaries", undefined, true);
        }
        if (router.routerConversationId === this.routerId) {
          if (
            !threadState &&
            this.loaded &&
            (currentRunState === "completed" ||
              currentRunState === "failed" ||
              currentRunState === "interrupted" ||
              currentRunState === "canceled")
          ) {
            this.handoffs.invalidate(
              this.routerId,
              progress?.runId ? { runIds: [progress.runId] } : this.liveHandoffScope(this.routerId),
            );
            void this.requestRead("handoffs", undefined, true);
            void this.requestRead("summaries", undefined, true);
            if (currentRunState === "completed") {
              this.maybeReadSettledDispatchReplies(this.routerId, progress?.runId ? [progress.runId] : undefined);
            }
          }
          return;
        }
        // Streamed text and tool output omit progress. A cursor catch-up covers
        // these checkpoints, but must never clear an earlier invalidation.
        // Skip global summaries rereads on progress-only background ticks; tab
        // running indicators already update locally from the hint itself.
        const progressOnly =
          currentRunState === "running" &&
          !threadState &&
          (!progress || (progress.section === "working" && (progress.state === "working" || progress.state === "running"))) &&
          !this.tabs.store.pendingQuestions[threadId] &&
          this.tabs.store.runActivity[threadId] !== "waiting";
        if (!progressOnly) {
          this.markRouterDirty(threadId, "current");
          if (this.loaded) void this.requestRead("summaries", undefined, true);
        }
      },
      reread: () => {
        this.markAllBackgroundRoutersDirty("current");
        if (this.loaded) {
          void this.requestRead("current", undefined, true);
          // That read waits while the page is hidden, but the title still counts unread replies.
          if (documentHidden()) void this.refreshRouterSummaries(this.lifetime.signal, this.routerListRevision).catch(() => {});
        } else if (this.observingMainRouter) void this.refreshBindings();
      },
    });
    this.stopMatterHints = workbench?.onRealtimeHint("dokod.assistant.matter.changed", {
      apply: () => this.markMatterAttributionDirty(),
      reread: () => this.markMatterAttributionDirty(),
    }) ?? undefined;
    const taskList = workbench?.taskProgress?.store;
    if (taskList) {
      this.stopTaskListObservation = subscribe(taskList, () => {
        const id = this.routerId;
        if (!this.state.homeReady || !this.handoffs.request(id, { taskThreadIds: this.listedTaskIds() })) return;
        void this.refreshRouterHandoffs(id);
      });
    }
  }

  private markRouterDirty(routerConversationId: string, resource: RouterStateChange["resource"]): void {
    const cached = this.routerContexts.get(routerConversationId);
    if (cached && resource !== "bindings" && resource !== "pending_items") {
      cached.dirtyResources.add(resource);
    }
  }

  private markAllBackgroundRoutersDirty(resource: RouterStateChange["resource"]): void {
    if (resource === "bindings" || resource === "pending_items") return;
    for (const [id, entry] of this.routerContexts) {
      if (id !== this.routerId) entry.dirtyResources.add(resource);
    }
  }

  private touchRouterContext(
    routerConversationId: string,
    thread: ThreadService,
    settings: ThreadSettingsService,
    activeResources: ThreadResources | null,
  ): RouterContextEntry {
    const existing = this.routerContexts.get(routerConversationId);
    if (existing) {
      this.routerContexts.delete(routerConversationId);
      existing.thread = thread;
      existing.settings = settings;
      existing.activeResources = activeResources;
      this.routerContexts.set(routerConversationId, existing);
      return existing;
    }
    const created: RouterContextEntry = {
      thread,
      settings,
      activeResources,
      releaseRetain: this.workbench?.retainThread?.(routerConversationId) ?? (() => {}),
      dirtyResources: new Set(),
      observedRunIds: new Set(),
      pendingRepliesByRun: new Map(),
    };
    this.routerContexts.set(routerConversationId, created);
    this.trimRouterContexts();
    return created;
  }

  private trimRouterContexts(): void {
    if (this.routerContexts.size <= MAX_KEPT_ROUTER_CONTEXTS) return;
    const mainId = this.state.agent?.mainRouterConversationId ?? "";
    for (const id of [...this.routerContexts.keys()]) {
      if (this.routerContexts.size <= MAX_KEPT_ROUTER_CONTEXTS) break;
      if (id === this.routerId || (mainId && id === mainId)) continue;
      this.evictRouterContext(id, false);
    }
  }

  private evictRouterContext(id: string, retired = false): void {
    const entry = this.routerContexts.get(id);
    this.routerContexts.delete(id);
    if (retired) {
      this.stagedPrompts.delete(id);
      this.matterAttributionTrackers.delete(id);
    }
    if (entry?.activeResources) {
      if (this.resources === entry.activeResources) {
        this.resources = null;
      }
      entry.activeResources.dispose();
      entry.activeResources = null;
    }
    entry?.releaseRetain();
    this.handoffs.forget(id);
    if (id in this.state.routerViews) {
      const nextViews = { ...this.state.routerViews };
      delete nextViews[id];
      this.state.routerViews = nextViews;
    }
    if (retired) {
      if (id in this.state.locallyAnsweredQuestions) {
        const nextAnswered = { ...this.state.locallyAnsweredQuestions };
        delete nextAnswered[id];
        this.state.locallyAnsweredQuestions = nextAnswered;
      }
      if (this.state.locallyAnsweredQuestionOptions && id in this.state.locallyAnsweredQuestionOptions) {
        const nextOptions = { ...this.state.locallyAnsweredQuestionOptions };
        delete nextOptions[id];
        this.state.locallyAnsweredQuestionOptions = nextOptions;
      }
      const nextQuestions = this.state.pendingQuestions.filter(q => q.routerConversationId !== id);
      const nextSetups = this.state.pendingSetupRequests.filter(r => r.routerConversationId !== id);
      if (
        nextQuestions.length !== this.state.pendingQuestions.length ||
        nextSetups.length !== this.state.pendingSetupRequests.length
      ) {
        this.state.pendingQuestions = nextQuestions;
        this.state.pendingSetupRequests = nextSetups;
        this.schedulePendingItemsExpiryTimer();
        this.syncTabPendingIndicators();
      }
    }
    if (retired && entry) {
      this.onRetireRouter?.(id);
    }
    if (entry) {
      this.state.routerThreadRevision++;
    }
  }

  private writeRouterView(
    routerConversationId: string,
    patch: Partial<AssistantRouterViewSnapshot>,
  ): void {
    if (!routerConversationId) return;
    const prev = this.state.routerViews[routerConversationId] ?? EMPTY_ROUTER_VIEW;
    const next: AssistantRouterViewSnapshot = {
      replies: patch.replies ?? prev.replies,
      toolSettledRunIds: patch.toolSettledRunIds ?? prev.toolSettledRunIds ?? [],
      suppressedNativeReplyRunIds: patch.suppressedNativeReplyRunIds ?? prev.suppressedNativeReplyRunIds ?? [],
      dispatchReceiptRunIds: patch.dispatchReceiptRunIds ?? prev.dispatchReceiptRunIds ?? [],
      focusedMatterByInputId: patch.focusedMatterByInputId ?? prev.focusedMatterByInputId ?? {},
      matterAttribution: patch.matterAttribution ?? prev.matterAttribution ?? EMPTY_MATTER_ATTRIBUTION,
      handoffs: patch.handoffs ?? prev.handoffs,
      runLinks: patch.runLinks ?? prev.runLinks,
      handoffReadRunIds: patch.handoffReadRunIds ?? prev.handoffReadRunIds,
      guestConversations: patch.guestConversations ?? prev.guestConversations,
      missingReferences: patch.missingReferences ?? prev.missingReferences ?? [],
      referenceHydrationErrors:
        patch.referenceHydrationErrors !== undefined
          ? patch.referenceHydrationErrors
          : (prev.referenceHydrationErrors ?? {}),
    };
    this.state.routerViews = { ...this.state.routerViews, [routerConversationId]: next };
    if (this.routerId === routerConversationId) {
      if (patch.replies !== undefined) this.state.replies = [...next.replies];
      if (patch.toolSettledRunIds !== undefined) {
        this.state.toolSettledRunIds = [...(next.toolSettledRunIds ?? [])];
      }
      if (patch.suppressedNativeReplyRunIds !== undefined) {
        this.state.suppressedNativeReplyRunIds = [...(next.suppressedNativeReplyRunIds ?? [])];
      }
      if (patch.dispatchReceiptRunIds !== undefined) {
        this.state.dispatchReceiptRunIds = [...(next.dispatchReceiptRunIds ?? [])];
      }
      if (patch.focusedMatterByInputId !== undefined) {
        this.state.focusedMatterByInputId = { ...(next.focusedMatterByInputId ?? {}) };
      }
      if (patch.matterAttribution !== undefined) {
        this.state.matterAttribution = next.matterAttribution;
      }
      if (patch.guestConversations !== undefined) {
        this.state.guestConversations = [...next.guestConversations];
      }
      if (
        patch.replies !== undefined || patch.toolSettledRunIds !== undefined ||
        patch.suppressedNativeReplyRunIds !== undefined ||
        patch.handoffs !== undefined || patch.runLinks !== undefined
      ) {
        this.persistLastScreenPreview();
      }
    }
    if (patch.replies !== undefined) {
      this.pruneSettledQuestionsFromReplies(routerConversationId, next.replies);
    }
  }

  private mergedQuestionReplies(
    replies: readonly import("../contract").RouterReply[],
    pendingQuestions?: readonly import("../contract").RouterReply[],
  ): import("../contract").RouterReply[] {
    if (!pendingQuestions?.length) return [...replies];
    const byId = new Map<string, import("../contract").RouterReply>();
    for (const item of pendingQuestions) byId.set(item.id, item);
    for (const item of replies) byId.set(item.id, item);
    return [...byId.values()];
  }

  private allQuestionRepliesFor(routerConversationId: string): import("../contract").RouterReply[] {
    const view = this.state.routerViews[routerConversationId];
    const replies =
      view?.replies ??
      (routerConversationId === this.routerId ? this.state.replies : []);
    const pendingQuestions = this.state.pendingQuestions.filter(
      q => q.routerConversationId === routerConversationId,
    );
    return this.mergedQuestionReplies(replies, pendingQuestions);
  }

  private locallyAnsweredSet(routerConversationId: string): Set<string> {
    return new Set(Object.keys(this.state.locallyAnsweredQuestions[routerConversationId] ?? {}));
  }

  private markQuestionAnsweredLocally(
    routerConversationId: string,
    replyId: string,
    answerText: string,
    optionId?: string,
  ): void {
    if (!routerConversationId || !replyId) return;
    const current = this.state.locallyAnsweredQuestions[routerConversationId] ?? {};
    const fullAnswer = answerText.trim();
    const currentOptions = this.state.locallyAnsweredQuestionOptions?.[routerConversationId] ?? {};
    const normalizedOptionId = optionId?.trim() ?? "";
    const answerUnchanged = current[replyId] === fullAnswer;
    const optionUnchanged = (currentOptions[replyId] ?? "") === normalizedOptionId;
    if (answerUnchanged && optionUnchanged) return;
    if (!answerUnchanged) {
      this.state.locallyAnsweredQuestions = {
        ...this.state.locallyAnsweredQuestions,
        [routerConversationId]: { ...current, [replyId]: fullAnswer },
      };
    }
    if (!optionUnchanged) {
      const nextOptions = { ...(this.state.locallyAnsweredQuestionOptions ?? {}) };
      if (normalizedOptionId) {
        nextOptions[routerConversationId] = { ...currentOptions, [replyId]: normalizedOptionId };
      } else if (replyId in currentOptions) {
        const remainingOptions = { ...currentOptions };
        delete remainingOptions[replyId];
        if (Object.keys(remainingOptions).length > 0) nextOptions[routerConversationId] = remainingOptions;
        else delete nextOptions[routerConversationId];
      }
      this.state.locallyAnsweredQuestionOptions = nextOptions;
    }
    this.syncTabPendingIndicators();
  }

  private unmarkQuestionAnsweredLocally(routerConversationId: string, replyId: string): void {
    if (!routerConversationId || !replyId) return;
    const current = this.state.locallyAnsweredQuestions[routerConversationId];
    const currentOptions = this.state.locallyAnsweredQuestionOptions?.[routerConversationId];
    const hasAnswer = Boolean(current && replyId in current);
    const hasOption = Boolean(currentOptions && replyId in currentOptions);
    if (!hasAnswer && !hasOption) return;
    if (hasAnswer && current) {
      const remaining = { ...current };
      delete remaining[replyId];
      const next = { ...this.state.locallyAnsweredQuestions };
      if (Object.keys(remaining).length > 0) next[routerConversationId] = remaining;
      else delete next[routerConversationId];
      this.state.locallyAnsweredQuestions = next;
    }
    if (hasOption && currentOptions) {
      const remainingOptions = { ...currentOptions };
      delete remainingOptions[replyId];
      const nextOptions = { ...(this.state.locallyAnsweredQuestionOptions ?? {}) };
      if (Object.keys(remainingOptions).length > 0) nextOptions[routerConversationId] = remainingOptions;
      else delete nextOptions[routerConversationId];
      this.state.locallyAnsweredQuestionOptions = nextOptions;
    }
    this.syncTabPendingIndicators();
  }

  private routerThreadFor(routerConversationId: string): ThreadService | null {
    if (routerConversationId === this.routerId) return this.thread;
    return this.routerContexts.get(routerConversationId)?.thread ?? null;
  }

  private syncTabPendingIndicators(): void {
    const { pendingQuestions, pendingSetupRequests, locallyAnsweredQuestions } = this.state;
    const routerIds = new Set([...pendingQuestions, ...pendingSetupRequests].map(item => item.routerConversationId));
    // The same selection as the "Needs you" list, so a lit tab always has an item there.
    const pendingRouters = new Set(selectNeedsYouItems({
      routerGroups: [...routerIds].map(routerConversationId => ({
        routerConversationId,
        pendingQuestions: pendingQuestions.filter(q => q.routerConversationId === routerConversationId),
        pendingSetupRequests: pendingSetupRequests.filter(r => r.routerConversationId === routerConversationId),
        locallyAnsweredReplyIds: Object.keys(locallyAnsweredQuestions[routerConversationId] ?? {}),
      })),
    }).map(item => item.routerConversationId));
    const allIds = new Set<string>([
      ...(this.tabs.store.openTabOrder ?? []),
      ...Object.keys(this.tabs.store.pendingQuestions ?? {}),
      ...pendingRouters,
    ]);
    for (const id of allIds) {
      this.tabs.setPendingQuestion(id, pendingRouters.has(id));
    }
  }

  private pruneSettledQuestionsFromReplies(
    routerConversationId: string,
    replies: readonly import("../contract").RouterReply[],
  ): void {
    const settledIds = new Set<string>();
    for (const reply of replies) {
      if (isQuestionSettled(reply)) settledIds.add(reply.id);
    }
    if (settledIds.size === 0) return;
    let pendingChanged = false;
    const nextPending = this.state.pendingQuestions.filter(q => {
      if (q.routerConversationId === routerConversationId && settledIds.has(q.id)) {
        pendingChanged = true;
        return false;
      }
      return true;
    });
    if (pendingChanged) {
      this.state.pendingQuestions = nextPending;
    }
    const existingAnswered = this.state.locallyAnsweredQuestions[routerConversationId];
    if (existingAnswered) {
      const kept: Record<string, string> = {};
      let answeredChanged = false;
      for (const [id, answerText] of Object.entries(existingAnswered)) {
        if (settledIds.has(id)) {
          answeredChanged = true;
        } else {
          kept[id] = answerText;
        }
      }
      if (answeredChanged) {
        const nextAnswered = { ...this.state.locallyAnsweredQuestions };
        if (Object.keys(kept).length > 0) nextAnswered[routerConversationId] = kept;
        else delete nextAnswered[routerConversationId];
        this.state.locallyAnsweredQuestions = nextAnswered;
      }
    }
    const existingOptions = this.state.locallyAnsweredQuestionOptions?.[routerConversationId];
    if (existingOptions) {
      const keptOptions: Record<string, string> = {};
      let optionsChanged = false;
      for (const [id, optionId] of Object.entries(existingOptions)) {
        if (settledIds.has(id)) {
          optionsChanged = true;
        } else {
          keptOptions[id] = optionId;
        }
      }
      if (optionsChanged) {
        const nextOptions = { ...(this.state.locallyAnsweredQuestionOptions ?? {}) };
        if (Object.keys(keptOptions).length > 0) nextOptions[routerConversationId] = keptOptions;
        else delete nextOptions[routerConversationId];
        this.state.locallyAnsweredQuestionOptions = nextOptions;
      }
    }
    if (pendingChanged) {
      this.syncTabPendingIndicators();
    }
  }

  private reconcileLocallyAnsweredFromPendingItems(
    pendingQuestions: readonly import("../contract").RouterReply[],
  ): void {
    const entries = Object.entries(this.state.locallyAnsweredQuestions);
    if (entries.length === 0) return;
    const stillPendingByRouter = new Map<string, Set<string>>();
    for (const reply of pendingQuestions) {
      if (!reply.question?.pending || !reply.routerConversationId) continue;
      let set = stillPendingByRouter.get(reply.routerConversationId);
      if (!set) {
        set = new Set<string>();
        stillPendingByRouter.set(reply.routerConversationId, set);
      }
      set.add(reply.id);
    }
    let changed = false;
    const nextAnswered: Record<string, Record<string, string>> = {};
    for (const [routerId, answered] of entries) {
      const stillPending = stillPendingByRouter.get(routerId);
      const viewReplies =
        this.state.routerViews[routerId]?.replies ??
        (routerId === this.routerId ? this.state.replies : undefined);
      const kept: Record<string, string> = {};
      for (const [replyId, answerText] of Object.entries(answered)) {
        const stillPendingInView = Boolean(
          viewReplies?.some((reply) => reply.id === replyId && Boolean(reply.question?.pending)),
        );
        if (stillPending?.has(replyId) || stillPendingInView) {
          kept[replyId] = answerText;
        } else {
          changed = true;
        }
      }
      if (Object.keys(kept).length > 0) {
        nextAnswered[routerId] = kept;
      } else {
        changed = true;
      }
    }
    if (changed) {
      this.state.locallyAnsweredQuestions = nextAnswered;
      const prevOptions = this.state.locallyAnsweredQuestionOptions ?? {};
      const nextOptions: Record<string, Record<string, string>> = {};
      for (const [routerId, options] of Object.entries(prevOptions)) {
        const keptAnswers = nextAnswered[routerId];
        if (!keptAnswers) continue;
        const keptOpts: Record<string, string> = {};
        for (const [replyId, optionId] of Object.entries(options)) {
          if (replyId in keptAnswers) keptOpts[replyId] = optionId;
        }
        if (Object.keys(keptOpts).length > 0) nextOptions[routerId] = keptOpts;
      }
      this.state.locallyAnsweredQuestionOptions = nextOptions;
    }
  }

  private schedulePendingItemsExpiryTimer(): void {
    if (this.pendingItemsExpiryTimer !== undefined) {
      clearTimeout(this.pendingItemsExpiryTimer);
      this.pendingItemsExpiryTimer = undefined;
    }
    if (this.lifetime.signal.aborted) return;
    let earliestMs = Number.POSITIVE_INFINITY;
    for (const req of this.state.pendingSetupRequests) {
      if (!req.expiresAt) continue;
      const ms = Date.parse(req.expiresAt);
      if (Number.isFinite(ms) && ms < earliestMs) {
        earliestMs = ms;
      }
    }
    if (!Number.isFinite(earliestMs)) {
      this.pendingItemsExpiryBackoff = null;
      return;
    }
    const MAX_TIMEOUT_MS = 2_147_483_647;
    const EXPIRY_BACKOFF_BASE_MS = 30_000;
    const EXPIRY_BACKOFF_MAX_MS = 300_000;
    const rawDelayMs = earliestMs - Date.now() + 250;
    let delayMs: number;
    if (rawDelayMs > 250) {
      this.pendingItemsExpiryBackoff = null;
      delayMs = Math.min(rawDelayMs, MAX_TIMEOUT_MS);
    } else if (!this.pendingItemsExpiryBackoff || this.pendingItemsExpiryBackoff.earliestMs !== earliestMs) {
      this.pendingItemsExpiryBackoff = { earliestMs, attempts: 1 };
      delayMs = 250;
    } else {
      const nextAttempts = this.pendingItemsExpiryBackoff.attempts + 1;
      this.pendingItemsExpiryBackoff = { earliestMs, attempts: nextAttempts };
      delayMs = Math.min(EXPIRY_BACKOFF_BASE_MS * 2 ** (nextAttempts - 2), EXPIRY_BACKOFF_MAX_MS);
    }
    const timer = setTimeout(() => {
      if (this.pendingItemsExpiryTimer === timer) {
        this.pendingItemsExpiryTimer = undefined;
      }
      if (!this.lifetime.signal.aborted && !documentHidden()) {
        void this.refreshPendingItems();
      }
    }, delayMs);
    this.pendingItemsExpiryTimer = timer;
    const unref = (timer as { unref?: () => void }).unref;
    if (typeof unref === "function") unref.call(timer);
  }

  private schedulePendingItemsRetry(): void {
    if (this.lifetime.signal.aborted || documentHidden() || this.pendingItemsRetryCount >= 3) {
      return;
    }
    clearTimeout(this.pendingItemsRetryTimer);
    const delayMs = 2_000 * 2 ** this.pendingItemsRetryCount;
    this.pendingItemsRetryCount += 1;
    const timer = setTimeout(() => {
      if (this.pendingItemsRetryTimer === timer) {
        this.pendingItemsRetryTimer = undefined;
      }
      if (!this.lifetime.signal.aborted && !documentHidden()) {
        void this.runPendingItemsRefresh();
      }
    }, delayMs);
    this.pendingItemsRetryTimer = timer;
    const unref = (timer as { unref?: () => void }).unref;
    if (typeof unref === "function") unref.call(timer);
  }

  refreshPendingItems(): Promise<void> {
    this.pendingItemsRetryCount = 0;
    if (this.pendingItemsRetryTimer !== undefined) {
      clearTimeout(this.pendingItemsRetryTimer);
      this.pendingItemsRetryTimer = undefined;
    }
    return this.runPendingItemsRefresh();
  }

  private runPendingItemsRefresh(): Promise<void> {
    if (this.lifetime.signal.aborted || !this.api.pendingItems) {
      return Promise.resolve();
    }
    if (this.pendingItemsInflight) {
      this.pendingItemsDirty = true;
      return this.pendingItemsInflight;
    }
    let run: Promise<void> | null = null;
    run = (async () => {
      try {
        do {
          this.pendingItemsDirty = false;
          const seq = ++this.pendingItemsReadSeq;
          try {
            const payload = await this.api.pendingItems!(this.lifetime.signal);
            if (this.lifetime.signal.aborted) return;
            if (seq < this.pendingItemsAppliedSeq) {
              this.pendingItemsDirty = true;
              continue;
            }
            this.pendingItemsAppliedSeq = seq;
            this.pendingItemsRetryCount = 0;
            if (this.pendingItemsRetryTimer !== undefined) {
              clearTimeout(this.pendingItemsRetryTimer);
              this.pendingItemsRetryTimer = undefined;
            }
            const nextQuestions = uniqueAccountReplies(payload.pendingQuestions ?? []);
            const nextSetupRequests = uniqueAccountSetupRequests(payload.pendingSetupRequests ?? []);
            this.state.pendingQuestions = nextQuestions;
            this.state.pendingSetupRequests = nextSetupRequests;
            this.reconcileLocallyAnsweredFromPendingItems(nextQuestions);
            this.syncTabPendingIndicators();
            this.schedulePendingItemsExpiryTimer();
          } catch {
            // Fail closed: preserve last known good snapshot and schedule bounded retry.
            this.schedulePendingItemsRetry();
          }
        } while (this.pendingItemsDirty && !this.lifetime.signal.aborted);
      } finally {
        if (this.pendingItemsInflight === run) {
          this.pendingItemsInflight = null;
        }
      }
    })();
    this.pendingItemsInflight = run;
    return run;
  }

  /** Home already read the handoffs of its Runs; a failed handoff read leaves them to a separate one. */
  private seedRouterHandoffs(routerConversationId: string, home: AssistantHomePayload): void {
    if (!routerConversationId) return;
    const runIds = homeRunIds(home);
    if (home.handoffsUnavailable) this.handoffs.invalidate(routerConversationId, { runIds });
    else this.handoffs.merge(
      routerConversationId,
      { runIds: runIds.slice(0, MAX_HOME_HANDOFF_IDS) },
      home,
      completedRunIds(home.conversation?.runs),
    );
    this.showRouterHandoffs(routerConversationId);
  }

  private showRouterHandoffs(routerConversationId: string): void {
    const { handoffs, runLinks, readRunIds = [] } = this.handoffs.snapshot(routerConversationId);
    this.writeRouterView(routerConversationId, {
      handoffs: [...handoffs],
      runLinks: [...runLinks],
      handoffReadRunIds: [...readRunIds],
    });
  }

  private nextMatterAttributionSeq(): number {
    this.matterAttributionSeq += 1;
    return this.matterAttributionSeq;
  }

  private matterAttributionTrackerFor(routerConversationId: string): MatterAttributionTracker {
    let tracker = this.matterAttributionTrackers.get(routerConversationId);
    if (!tracker) {
      tracker = new MatterAttributionTracker();
      this.matterAttributionTrackers.set(routerConversationId, tracker);
    }
    return tracker;
  }

  private applyMatterAttribution(
    routerConversationId: string,
    prev: AssistantRouterViewSnapshot["matterAttribution"],
    patch: MatterAttributionPatch | null | undefined,
    options: MatterAttributionApplyOptions,
  ): NonNullable<AssistantRouterViewSnapshot["matterAttribution"]> {
    if (!routerConversationId || !patch) return prev ?? EMPTY_MATTER_ATTRIBUTION;
    return this.matterAttributionTrackerFor(routerConversationId).apply(prev, patch, options);
  }

  private canRefreshMainMatterAttribution(): boolean {
    const mainId = this.state.agent?.mainRouterConversationId ?? "";
    return Boolean(
      this.mattersEnabled &&
      this.mattersVisible &&
      !documentHidden() &&
      !this.lifetime.signal.aborted &&
      this.api.matterAttribution &&
      mainId &&
      this.routerId === mainId &&
      this.thread,
    );
  }

  private hasLiveRouterView(id: string): boolean {
    return Boolean(id && (this.routerId === id || id in this.state.routerViews));
  }

  private markMatterAttributionDirty(fromHint = true): void {
    if (this.lifetime.signal.aborted) return;
    if (fromHint) {
      this.lastMatterHint = this.nextMatterAttributionSeq();
      this.matterRetries = 0;
    }
    this.matterAttributionDirty = true;
    if (this.matterAttributionInFlight) {
      this.matterAttributionInFlightDirty = true;
      return;
    }
    if (this.canRefreshMainMatterAttribution()) {
      this.scheduleMatterAttributionRefresh();
    }
  }

  private noteStaleMatterRead(id: string, seq: number | undefined, hasIds: boolean): void {
    if (seq !== undefined && hasIds && seq < this.lastMatterHint && id && id === this.state.agent?.mainRouterConversationId) {
      this.markMatterAttributionDirty(false);
    }
  }

  private scheduleMatterAttributionRefresh(delayMs = MATTER_ATTRIBUTION_DEBOUNCE_MS): void {
    if (!this.canRefreshMainMatterAttribution()) return;
    clearTimeout(this.matterAttributionRetryTimer);
    this.matterAttributionRetryTimer = undefined;
    if (this.matterAttributionDebounceTimer !== undefined) return;
    this.matterAttributionDebounceTimer = setTimeout(() => {
      this.matterAttributionDebounceTimer = undefined;
      if (!this.canRefreshMainMatterAttribution()) return;
      void this.refreshMatterAttribution();
    }, delayMs);
  }

  private collectLoadedMatterAttributionScope(
    routerConversationId: string,
    thread: ThreadService,
  ): { readonly inputIds: string[]; readonly runIds: string[]; readonly taskThreadIds: string[] } {
    const view = this.state.routerViews[routerConversationId];
    const inputIds = new Set<string>();
    const runIds = new Set<string>();
    const taskThreadIds = new Set<string>();
    for (const item of thread.store.conversationRuns) {
      if (item.run.id) runIds.add(item.run.id);
    }
    for (const msg of thread.store.messages) {
      if (msg.runId) runIds.add(msg.runId);
      if (msg.role === "user" && msg.input?.inputId) inputIds.add(msg.input.inputId);
    }
    for (const reply of view?.replies ?? []) {
      if (reply.runId) runIds.add(reply.runId);
      if (reply.taskThreadId) taskThreadIds.add(reply.taskThreadId);
    }
    for (const h of view?.handoffs ?? []) {
      if (h.taskThreadId) taskThreadIds.add(h.taskThreadId);
    }
    for (const link of view?.runLinks ?? []) {
      if (link.routerRunId) runIds.add(link.routerRunId);
      if (link.taskThreadId) taskThreadIds.add(link.taskThreadId);
    }
    return {
      inputIds: [...inputIds],
      runIds: [...runIds],
      taskThreadIds: [...taskThreadIds],
    };
  }

  private async refreshMatterAttribution(): Promise<void> {
    if (this.matterAttributionInFlight) {
      this.matterAttributionInFlightDirty = true;
      return this.matterAttributionInFlight;
    }
    if (!this.canRefreshMainMatterAttribution() || !this.api.matterAttribution) return;
    const routerConversationId = this.routerId;
    const thread = this.thread;
    if (!routerConversationId || !thread) return;

    this.matterAttributionDirty = false;
    this.matterAttributionInFlightDirty = false;
    const run = async () => {
      const scope = this.collectLoadedMatterAttributionScope(routerConversationId, thread);
      if (!scope.inputIds.length && !scope.runIds.length && !scope.taskThreadIds.length) {
        return;
      }
      const batches = Math.max(
        Math.ceil(scope.inputIds.length / MAX_REFERENCE_HYDRATION_BATCH),
        Math.ceil(scope.runIds.length / MAX_REFERENCE_HYDRATION_BATCH),
        Math.ceil(scope.taskThreadIds.length / MAX_REFERENCE_HYDRATION_BATCH),
      );
      try {
        for (let i = 0; i < batches; i += 1) {
          if (this.lifetime.signal.aborted) return;
          const inputChunk = scope.inputIds.slice(i * MAX_REFERENCE_HYDRATION_BATCH, (i + 1) * MAX_REFERENCE_HYDRATION_BATCH);
          const runChunk = scope.runIds.slice(i * MAX_REFERENCE_HYDRATION_BATCH, (i + 1) * MAX_REFERENCE_HYDRATION_BATCH);
          const taskChunk = scope.taskThreadIds.slice(i * MAX_REFERENCE_HYDRATION_BATCH, (i + 1) * MAX_REFERENCE_HYDRATION_BATCH);
          const seq = this.nextMatterAttributionSeq();
          const res = await this.api.matterAttribution!(
            { inputIds: inputChunk, runIds: runChunk, taskThreadIds: taskChunk },
            this.lifetime.signal,
          );
          if (this.lifetime.signal.aborted || !this.hasLiveRouterView(routerConversationId)) return;
          const view = this.state.routerViews[routerConversationId];
          const nextAttribution = this.applyMatterAttribution(routerConversationId, view?.matterAttribution, res, {
            seq,
            queriedInputIds: inputChunk,
            queriedRunIds: runChunk,
            queriedTaskThreadIds: taskChunk,
            replaceMissing: true,
          });
          if (nextAttribution !== view?.matterAttribution) {
            this.writeRouterView(routerConversationId, { matterAttribution: nextAttribution });
          }
        }
        this.matterRetries = 0;
      } catch (error) {
        if (this.lifetime.signal.aborted) return;
        if (error instanceof DokodServerError && PERMANENT_MATTER_ERRORS.has(error.reason)) return;
        this.matterAttributionDirty = true;
        if (
          this.canRefreshMainMatterAttribution() &&
          this.matterRetries < MAX_MATTER_ATTRIBUTION_RETRIES &&
          this.matterAttributionRetryTimer === undefined
        ) {
          const delayMs = MATTER_ATTRIBUTION_RETRY_BASE_MS * 2 ** this.matterRetries;
          this.matterRetries += 1;
          this.matterAttributionRetryTimer = setTimeout(() => {
            this.matterAttributionRetryTimer = undefined;
            if (this.matterAttributionDirty && this.canRefreshMainMatterAttribution()) {
              void this.refreshMatterAttribution();
            }
          }, delayMs);
        }
      }
    };
    const p = run().finally(() => {
      this.matterAttributionInFlight = null;
      if (this.matterAttributionInFlightDirty && !this.lifetime.signal.aborted) {
        this.matterAttributionInFlightDirty = false;
        this.matterAttributionDirty = true;
        if (this.canRefreshMainMatterAttribution()) {
          this.scheduleMatterAttributionRefresh();
        }
      }
    });
    this.matterAttributionInFlight = p;
    return p;
  }

  /** Reads `changed` and whatever an earlier hint or failed read left queued. */
  private async refreshRouterHandoffs(routerConversationId: string, changed?: HandoffScope): Promise<void> {
    if (!routerConversationId) return;
    if (changed) this.handoffs.invalidate(routerConversationId, changed);
    if (!this.handoffs.stale(routerConversationId)) return;
    // Each Router drains its own scopes. A slow batch must never hold the
    // conversation read queue.
    const read = this.handoffs.refresh(
      routerConversationId,
      () => completedRunIds(this.routerThreadFor(routerConversationId)?.store.conversationRuns),
      {
        beforeRead: () => this.nextMatterAttributionSeq(),
        afterRead: (scope, snapshot, seq) => {
          if (this.lifetime.signal.aborted || !this.hasLiveRouterView(routerConversationId)) return;
          const queriedTaskIds = [
            ...new Set([
              ...(scope.taskThreadIds ?? []),
              ...snapshot.handoffs.map((h) => h.taskThreadId),
              ...snapshot.runLinks.map((l) => l.taskThreadId),
            ].filter(Boolean)),
          ];
          const resolved = snapshot.mattersResolved === true;
          if (resolved || snapshot.matters?.length || snapshot.taskMatterByThreadId) {
            const view = this.state.routerViews[routerConversationId];
            const nextAttribution = this.applyMatterAttribution(
              routerConversationId,
              view?.matterAttribution,
              {
                matters: snapshot.matters,
                taskMatterByThreadId: snapshot.taskMatterByThreadId,
              },
              {
                seq,
                queriedTaskThreadIds: queriedTaskIds,
                replaceMissing: resolved,
              },
            );
            if (nextAttribution !== view?.matterAttribution) {
              this.writeRouterView(routerConversationId, { matterAttribution: nextAttribution });
            }
          }
          this.noteStaleMatterRead(routerConversationId, seq, snapshot.handoffs.length > 0 || snapshot.runLinks.length > 0);
        },
      },
    );
    if (this.handoffReads.has(read)) return;
    this.handoffReads.add(read);
    try {
      await read;
      if (this.lifetime.signal.aborted ||
          (this.routerId !== routerConversationId && !this.state.routerViews[routerConversationId])) return;
      this.showRouterHandoffs(routerConversationId);
      if (this.routerId === routerConversationId) this.maybeReadSettledDispatchReplies(routerConversationId);
    } finally {
      this.handoffReads.delete(read);
    }
  }

  /** Reads the on-screen Runs and Tasks whose handoffs were never read. */
  private readMissingHandoffs(routerConversationId: string): void {
    this.handoffs.request(routerConversationId, this.loadedHandoffScope(routerConversationId));
    void this.refreshRouterHandoffs(routerConversationId);
  }

  private listedTaskIds(): string[] {
    const sections = this.workbench?.taskProgress?.store?.sections;
    if (!sections) return [];
    return [...new Set(Object.values(sections).flatMap(section => section.ids))];
  }

  /** The Runs and Tasks of a Router conversation the page shows now. */
  private loadedHandoffScope(routerConversationId: string): HandoffScope {
    const view = this.state.routerViews[routerConversationId];
    const runIds = new Set(this.loadedRunIds(this.routerThreadFor(routerConversationId)));
    const routerPendingQuestions = this.state.pendingQuestions.filter(
      q => q.routerConversationId === routerConversationId,
    );
    const routerPendingSetups = this.state.pendingSetupRequests.filter(
      r => r.routerConversationId === routerConversationId,
    );
    for (const { runId } of routerPendingQuestions) if (runId) runIds.add(runId);
    for (const { runId } of routerPendingSetups) if (runId) runIds.add(runId);
    // Reading a Run already returns the Tasks it links to.
    const linked = new Set<string>();
    for (const link of view?.runLinks ?? []) if (runIds.has(link.routerRunId)) linked.add(link.taskThreadId);
    const taskThreadIds = new Set([
      ...this.listedTaskIds(),
      ...routerPendingSetups.flatMap(({ sourceThreadId }) =>
        sourceThreadId && sourceThreadId !== routerConversationId ? [sourceThreadId] : []),
      ...(view?.handoffs ?? []).map(handoff => handoff.taskThreadId),
    ]);
    return { runIds: [...runIds], taskThreadIds: [...taskThreadIds].filter(id => !linked.has(id)) };
  }

  /** The latest Run, and Tasks with an unfinished report or question: what a queue or reply change can touch. */
  private liveHandoffScope(routerConversationId: string): HandoffScope {
    const runIds = new Set<string>();
    const latest = this.routerThreadFor(routerConversationId)?.store.conversationRuns.at(-1)?.run.id;
    if (latest) runIds.add(latest);
    const running = this.state.agent?.routers.find(item => item.routerConversationId === routerConversationId)?.runningRunId;
    if (running) runIds.add(running);
    const taskThreadIds = new Set<string>();
    for (const report of this.state.agent?.pendingReports ?? []) {
      if (report.routerConversationId === routerConversationId) taskThreadIds.add(report.taskThreadId);
    }
    for (const { taskThreadId, lastRun, question } of this.state.routerViews[routerConversationId]?.handoffs ?? []) {
      if (question?.pending || lastRun?.reportState === "pending" || lastRun?.reportState === "processing") {
        taskThreadIds.add(taskThreadId);
      }
    }
    return { runIds: [...runIds], taskThreadIds: [...taskThreadIds] };
  }

  resolveLoadedHandoffMessageLocation(
    taskThreadId: string,
  ): import("../../handoffs/contract").HandoffMessageLocation | null {
    if (!taskThreadId) return null;
    const activeId = this.routerId || this.state.selectedRouterConversationId;
    const isFresh = (id: string) => {
      if (!id || this.handoffs.stale(id)) return false;
      if (id === this.routerId && (this.pendingReads.has("handoffs") || this.pendingReads.has("current"))) return false;
      const dirty = this.routerContexts.get(id)?.dirtyResources;
      return !dirty?.has("handoffs") && !dirty?.has("current");
    };
    const fresh: AgentHandoff[] = [];
    if (isFresh(activeId)) {
      fresh.push(...(this.state.routerViews[activeId]?.handoffs ?? this.handoffs.store.handoffs));
    }
    for (const [id, view] of Object.entries(this.state.routerViews)) {
      if (id !== activeId && isFresh(id) && view.handoffs.length) fresh.push(...view.handoffs);
    }
    return resolveLoadedHandoffMessageLocation(fresh, taskThreadId);
  }

  private maybeReadSettledDispatchReplies(routerConversationId: string, completedRunIds?: readonly string[]): void {
    const links = this.state.routerViews[routerConversationId]?.runLinks;
    if (!links?.length) return;
    const completed = new Set(completedRunIds);
    const target = this.routerId === routerConversationId ? this.thread : this.routerContexts.get(routerConversationId)?.thread;
    for (const item of target?.store.conversationRuns ?? []) {
      if (item.run.state === "completed" && item.run.id) completed.add(item.run.id);
    }
    const fresh = links.filter(l => l.relation === "dispatch" && l.routerRunId && completed.has(l.routerRunId) && !this.settledDispatchReplyRuns.has(l.routerRunId));
    if (!fresh.length) return;
    for (const link of fresh) this.settledDispatchReplyRuns.add(link.routerRunId);
    void this.requestRead("replies", undefined, true);
  }

  private deactivateCurrentRouter(): void {
    const prevId = this.routerId;
    const prevResources = this.resources;
    this.observeThreadRuns(null, "");
    this.closeGuestHistory();
    if (prevResources) {
      if (prevId && this.tabs.store.openTabOrder.includes(prevId)) {
        const cached = this.routerContexts.get(prevId);
        if (cached) {
          cached.thread = prevResources.thread;
          cached.settings = prevResources.settings;
          cached.activeResources = null;
        }
      }
      prevResources.dispose();
    }
    this.resources = null;
    this.routerId = "";
    this.state.currentRouterThreadId = "";
  }

  private get localDraft() { return this.tabs.store.drafts[this.tabs.store.activeTabId]; }

  private inheritedDraftProfile(agent: Assistant): Omit<CreateRouterInput, "title"> {
    const selected = agent.routers.find(router => router.routerConversationId === this.tabs.store.activeTabId);
    const confirmed = this.settings?.store.thread;
    if (confirmed && confirmed.id === selected?.routerConversationId) {
      const { agentComputerId, agentKey, modelSourceId, model, reasoningEffort } = confirmed;
      return { computerId: agentComputerId, agentKey, modelSourceId, model, reasoningEffort };
    }
    return this.localDraft?.profile ?? this.routerProfile?.store.profile ?? agent.routerProfile ?? selected ?? agent.routers[0] ?? this.draft.store.selection;
  }

  async createDraftTab(title: string, cancellation: AbortSignal): Promise<boolean> {
    const signal = AbortSignal.any([this.lifetime.signal, cancellation]);
    if (signal.aborted || !this.state.homeReady || !this.state.agent || this.state.creatingDraftTab) return false;
    const origin = this.tabs.store.activeTabId;
    const inherited = this.inheritedDraftProfile(this.state.agent);
    this.state.creatingDraftTab = true;
    try {
      const accountProfile =
        this.routerProfile?.store.phase === "ready"
          ? this.routerProfile.store.profile
          : this.state.agent.routerProfileState === "configured" ||
              this.state.agent.routerProfileState === "inherited"
            ? this.state.agent.routerProfile
            : await this.api.routerProfile(signal).then(state => state.profile).catch(() => null);
      if (signal.aborted) return false;
      const current = this.state.agent && this.tabs.store.activeTabId === origin
        ? this.inheritedDraftProfile(this.state.agent)
        : inherited;
      const chosen = accountProfile ?? current;
      const { computerId, agentKey, modelSourceId, model, reasoningEffort } = chosen;
      if (!computerId || !agentKey || !modelSourceId || !model) return false;
      this.tabs.createDraft({
        computerId, agentKey, modelSourceId, model, title,
        ...(reasoningEffort ? { reasoningEffort } : {}),
      });
      this.showTab();
      return true;
    } finally {
      this.state.creatingDraftTab = false;
    }
  }

  syncRouterProfile(profile: AssistantRouterProfile | null): void {
    if (!profile) return;
    const { computerId, agentKey, modelSourceId, model } = profile;
    const agent = this.state.agent;
    if (agent) {
      this.routerListRevision++;
      this.state.agent = {
        ...agent,
        routerProfile: profile,
        routerProfileState: "configured",
        routers: agent.routers.map(item =>
          item.routerConversationId === agent.mainRouterConversationId
            ? { ...item, setupState: setupUnchecked }
            : item,
        ),
        ...(!agent.mainRouterConversationId ? { setupState: "ready" as const } : {}),
      };
    }
    if (!agent?.mainRouterConversationId) {
      void this.draft.retain({ computerId, agentKey, modelSourceId, model });
    }
    // The user just saved this profile: read it back without waiting on background spacing.
    this.resetBackgroundReadPacing();
    void this.requestRead("current", undefined, true);
  }

  confirmRouterSettings({ id, agentComputerId: computerId, agentKey, modelSourceId, model }: NonNullable<ThreadSettingsSnapshot["thread"]>): void {
    const agent = this.state.agent;
    const router = agent?.routers.find(item => item.routerConversationId === id);
    if (!agent || !router) return;
    const executionChanged = router.computerId !== computerId || router.agentKey !== agentKey;
    if (!executionChanged && router.modelSourceId === modelSourceId && router.model === model) {
      this.reconciledRouterSettings.delete(id);
      return;
    }
    this.routerListRevision++;
    this.state.agent = {
      ...agent,
      routers: agent.routers.map(item => item.routerConversationId === id ? { ...item, computerId, agentKey, modelSourceId, model } : item),
    };
    // The Thread settings stay authoritative on screen. When the Router list keeps returning the
    // same row this snapshot already corrected, reading the list again cannot converge.
    const mismatch = JSON.stringify([router.computerId, router.agentKey, router.modelSourceId, router.model, computerId, agentKey, modelSourceId, model]);
    if (this.reconciledRouterSettings.get(id) === mismatch) return;
    this.reconciledRouterSettings.set(id, mismatch);
    if (executionChanged || this.loading) void this.requestRead("current", undefined, true);
  }

  selectTab(id: string): void {
    if (!this.state.homeReady) return;
    // The setup slot has no conversation: selecting it empties the active tab id, and it exists only while the account has no main.
    const setup = id === setupTabId;
    const target = setup ? "" : id;
    const known = setup ? !this.state.agent?.mainRouterConversationId : this.tabs.store.openTabOrder.includes(id);
    if (target === this.tabs.store.activeTabId || !known) return;
    this.initialExplicitRouterId = "";
    this.tabs.select(target);
    this.showTab();
  }

  private pickMessageIdForRun(
    thread: ThreadService,
    runId: string,
    authorRole: string,
    terms: readonly string[],
  ): string {
    const runMessages = thread.store.messages.filter(msg => msg.runId === runId);
    if (runMessages.length === 0) return "";
    const view = this.state.routerViews[thread.store.thread.id];
    const suppressed = new Set((view?.suppressedNativeReplyRunIds ?? []).filter(Boolean));
    const replyById = new Map<string, RouterReply>();
    for (const reply of view?.replies ?? []) replyById.set(reply.id, reply);
    const candidates = runMessages.filter(msg => {
      if (msg.child?.agentSessionId || msg.semantics?.memorySync || msg.notice) return false;
      if (msg.kind === "reference") {
        if (msg.reference?.refKind !== "router_reply" || !msg.reference.refId) return false;
        const reply = replyById.get(msg.reference.refId);
        return !reply || reply.origin !== "native_mirror";
      }
      if (msg.kind !== "text" || isAssistantCommentary(msg)) return false;
      return !isSuppressedNativeAssistantText(msg, suppressed);
    });
    if (candidates.length === 0) return "";
    const loweredTerms = terms.map(term => term.toLowerCase()).filter(Boolean);
    const candidateRole = (msg: (typeof candidates)[number]) =>
      msg.kind === "reference" ? "assistant" : msg.role;
    const matchesTerms = (msg: (typeof candidates)[number]) => {
      if (loweredTerms.length === 0) return false;
      const body = (
        msg.kind === "reference" && msg.reference?.refId
          ? (replyById.get(msg.reference.refId)?.text ?? "")
          : (conversationMessageText(msg) ?? "")
      ).toLowerCase();
      return loweredTerms.every(term => body.includes(term));
    };
    const normalizedRole = authorRole.trim().toLowerCase();
    const roleFiltered =
      normalizedRole === "user" || normalizedRole === "assistant"
        ? candidates.filter(msg => candidateRole(msg) === normalizedRole)
        : candidates;
    const pool = roleFiltered.length > 0 ? roleFiltered : candidates;
    const termHit = [...pool].reverse().find(matchesTerms);
    if (termHit) return termHit.id;
    return pool[pool.length - 1]?.id ?? "";
  }

  private async locateRunInThread(
    thread: ThreadService,
    locate: {
      readonly token: number;
      readonly threadId: string;
      readonly runId: string;
      readonly authorRole: string;
      readonly terms: readonly string[];
    },
  ): Promise<void> {
    const tryReveal = (): boolean => {
      if (this.lifetime.signal.aborted || this.routerLocateSeq !== locate.token) return true;
      if (thread.store.thread.id !== locate.threadId) return true;
      const messageId = this.pickMessageIdForRun(thread, locate.runId, locate.authorRole, locate.terms);
      if (messageId) {
        thread.revealMessage(messageId, locate.terms);
        return true;
      }
      return false;
    };
    if (tryReveal()) return;
    const MAX_OLDER_PAGES = 6;
    for (let page = 0; page < MAX_OLDER_PAGES; page += 1) {
      if (this.lifetime.signal.aborted || this.routerLocateSeq !== locate.token) return;
      if (!thread.store.hasMore) return;
      const prevCount = thread.store.messages.length;
      try {
        await thread.older();
      } catch {
        return;
      }
      if (tryReveal()) return;
      if (thread.store.messages.length <= prevCount) return;
    }
  }

  private async resolveActiveRouterByThreadId(threadId: string, intent?: AbortSignal): Promise<RouterSummary | null> {
    const existing = this.state.agent?.routers.find(item => item.routerConversationId === threadId);
    if (existing) return existing;
    const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(8_000), ...(intent ? [intent] : [])]);
    try {
      const found = await this.api.activeRouter(threadId, signal);
      signal.throwIfAborted();
      return found;
    } catch (error) {
      if (!(error instanceof DokodServerError && error.reason === "NOT_FOUND")) throw error;
      return null;
    }
  }

  async openRouterThread(
    threadId: string,
    options?: {
      readonly signal?: AbortSignal;
      readonly messageId?: string;
      readonly runId?: string;
      readonly authorRole?: string;
      readonly terms?: readonly string[];
      readonly quote?: import("../../agent/contract").ConversationQuotePayload;
    },
  ): Promise<"opened" | "archived" | "cancelled"> {
    const trimmed = threadId.trim();
    if (!trimmed) return "cancelled";
    const token = ++this.routerLocateSeq;
    const previousTab = this.tabs.store.activeTabId;
    const selectedAt = this.tabs.lastSelectedAt(previousTab);
    const current = () => !options?.signal?.aborted && !this.lifetime.signal.aborted &&
      this.routerLocateSeq === token && previousTab === this.tabs.store.activeTabId &&
      selectedAt === this.tabs.lastSelectedAt(previousTab);
    if (!current()) return "cancelled";
    let router: RouterSummary | null;
    try {
      router = await this.resolveActiveRouterByThreadId(trimmed, options?.signal);
    } catch (error) {
      if (!current()) return "cancelled";
      throw error;
    }
    if (!current()) return "cancelled";
    if (!router) return "archived";
    const agent = this.state.agent;
    if (agent && !agent.routers.some(item => item.routerConversationId === router.routerConversationId)) {
      this.routerListRevision++;
      this.state.agent = { ...agent, routers: [...agent.routers, router] };
      this.reconcileRouters(this.state.agent);
    }
    const messageId = options?.messageId?.trim() ?? "";
    const runId = options?.runId?.trim() ?? "";
    const authorRole = options?.authorRole?.trim() ?? "";
    const terms = options?.terms ? [...options.terms] : [];
    const sameActive =
      this.tabs.store.activeTabId === router.routerConversationId &&
      this.routerId === router.routerConversationId;
    if (!sameActive) {
      this.initialExplicitRouterId = "";
      this.tabs.select(router.routerConversationId);
      this.showTab();
    }
    if (!messageId && !runId) {
      this.pendingRouterLocate = null;
      return "opened";
    }
    const attached = this.routerResources(router.routerConversationId)?.thread;
    if (attached && attached.store.thread.id === trimmed && attached.store.phase === "ready") {
      this.pendingRouterLocate = null;
      if (messageId) {
        void attached.locateMessage(messageId, terms, undefined, options?.quote);
      } else if (runId) {
        void this.locateRunInThread(attached, { token, threadId: trimmed, runId, authorRole, terms });
      }
    } else {
      this.pendingRouterLocate = { token, threadId: trimmed, messageId, runId, authorRole, terms, quote: options?.quote };
    }
    return "opened";
  }


  private trackEntryRepliesPromise(entry: RouterContextEntry, runIds: readonly string[], task: Promise<void>): void {
    for (const id of runIds) {
      if (id) entry.pendingRepliesByRun.set(id, task);
    }
    void task.finally(() => {
      for (const id of runIds) {
        if (entry.pendingRepliesByRun.get(id) === task) {
          entry.pendingRepliesByRun.delete(id);
        }
      }
    });
  }

  private commitScopedRepliesRead(
    routerId: string,
    entry: RouterContextEntry,
    seq: number,
    runIds: readonly string[],
    page: Awaited<ReturnType<AssistantApiPort["replies"]>>,
    options?: { readonly backfillIfSuperseded?: boolean },
  ): void {
    if (this.lifetime.signal.aborted || this.routerContexts.get(routerId) !== entry) return;
    const hasPayload =
      page.replies.length > 0 ||
      (page.toolSettledRunIds?.length ?? 0) > 0 ||
      (page.suppressedNativeReplyRunIds?.length ?? 0) > 0 ||
      (page.dispatchReceiptRunIds?.length ?? 0) > 0;
    if (!hasPayload) return;
    const applied = this.repliesAppliedSeqByRouter.get(routerId);
    const view = this.state.routerViews[routerId];
    if (seq < (applied?.refresh ?? 0)) {
      if (!options?.backfillIfSuperseded) return;
      // Superseded by a newer refresh: only add missing replies and settled runs,
      // never overwriting fresher state already in routerViews.
      this.writeRouterView(routerId, {
        replies: unique([...page.replies, ...(view?.replies ?? [])], routerId),
        toolSettledRunIds: [...new Set([...(view?.toolSettledRunIds ?? []), ...(page.toolSettledRunIds ?? [])])],
        suppressedNativeReplyRunIds: [...new Set([...(view?.suppressedNativeReplyRunIds ?? []), ...(page.suppressedNativeReplyRunIds ?? [])])],
        dispatchReceiptRunIds: [...new Set([...(view?.dispatchReceiptRunIds ?? []), ...(page.dispatchReceiptRunIds ?? [])])],
      });
      return;
    }
    const refresh = applied?.refresh ?? 0;
    const prevLatest = applied?.latest ?? 0;
    this.repliesAppliedSeqByRouter.set(routerId, { refresh, latest: Math.max(seq, prevLatest) });
    this.writeRouterView(routerId, {
      replies: unique([...(view?.replies ?? []), ...page.replies], routerId),
      toolSettledRunIds: mergeToolSettledRunIds(view?.toolSettledRunIds, runIds, page.toolSettledRunIds),
      suppressedNativeReplyRunIds: mergeToolSettledRunIds(view?.suppressedNativeReplyRunIds, runIds, page.suppressedNativeReplyRunIds),
      dispatchReceiptRunIds: mergeToolSettledRunIds(view?.dispatchReceiptRunIds, runIds, page.dispatchReceiptRunIds),
    });
  }

  async ensureRepliesForRuns(
    routerId: string,
    runIds: readonly string[],
    signal: AbortSignal,
    options?: { readonly requireReplyId?: string },
  ): Promise<void> {
    if (!routerId || signal.aborted || this.lifetime.signal.aborted) return;
    const entry = this.routerContexts.get(routerId);
    if (!entry) return;
    const requireReplyId = options?.requireReplyId?.trim();
    const hasRequiredReply = () => {
      if (!requireReplyId) return false;
      const view = this.state.routerViews[routerId];
      return Boolean(
        view?.replies.some((item) => item.id === requireReplyId) ||
        this.state.pendingQuestions.some(
          (item) => item.routerConversationId === routerId && item.id === requireReplyId,
        ),
      );
    };
    if (hasRequiredReply()) return;

    const uniqueIds = [...new Set(runIds.map((id) => id.trim()).filter(Boolean))];
    if (uniqueIds.length === 0) return;

    const inflight = [
      ...new Set(
        uniqueIds
          .map((id) => entry.pendingRepliesByRun.get(id))
          .filter((pending): pending is Promise<void> => Boolean(pending)),
      ),
    ];
    if (inflight.length > 0) {
      await raceWithAbort(Promise.all(inflight).then(() => undefined), signal);
      if (
        signal.aborted ||
        this.lifetime.signal.aborted ||
        this.routerContexts.get(routerId) !== entry ||
        hasRequiredReply()
      ) {
        return;
      }
    }

    const missing = requireReplyId
      ? uniqueIds
      : uniqueIds.filter((id) => !entry.pendingRepliesByRun.has(id));
    if (missing.length === 0) return;

    const seq = this.nextRepliesReadSeq(routerId);
    const task = this.api
      .replies(routerId, "", this.lifetime.signal, missing)
      .then((page) => {
        this.commitScopedRepliesRead(routerId, entry, seq, missing, page, { backfillIfSuperseded: true });
      })
      .catch(() => {
        // Callers fall back to checking whether the target was drawn.
      });
    this.trackEntryRepliesPromise(entry, missing, task);
    await raceWithAbort(task, signal);
  }

  async loadTaskReply(routerId: string, runId: string, signal: AbortSignal): Promise<void> {
    const page = await this.api.replies(routerId, "", signal, runId ? [runId] : undefined);
    if (signal.aborted || this.lifetime.signal.aborted || this.routerId !== routerId) return;
    const view = this.state.routerViews[routerId];
    // Only add missing replies. A live read may already have refreshed questions.
    this.writeRouterView(routerId, {
      replies: unique([...page.replies, ...(view?.replies ?? [])], routerId),
      toolSettledRunIds: [...new Set([...(view?.toolSettledRunIds ?? []), ...(page.toolSettledRunIds ?? [])])],
      suppressedNativeReplyRunIds: [...new Set([...(view?.suppressedNativeReplyRunIds ?? []), ...(page.suppressedNativeReplyRunIds ?? [])])],
      dispatchReceiptRunIds: [...new Set([...(view?.dispatchReceiptRunIds ?? []), ...(page.dispatchReceiptRunIds ?? [])])],
    });
  }

  async readHistoricalReply(routerId: string, replyId: string, runId: string, signal: AbortSignal, taskThreadId?: string) {
    if (replyId && this.api.routerConversationContext) {
      const ctx = await this.api.routerConversationContext(
        routerId,
        {
          references: [{ refKind: "router_reply", refId: replyId }],
          ...(runId ? { runIds: [runId] } : {}),
        },
        signal,
      );
      const reply = ctx.replies.find(item => item.id === replyId);
      return {
        reply,
        toolSettledRunIds: ctx.toolSettledRunIds,
        suppressedNativeReplyRunIds: ctx.suppressedNativeReplyRunIds,
      };
    }
    const page = await this.api.replies(routerId, "", signal, runId ? [runId] : undefined);
    const reply = replyId
      ? page.replies.find(item => item.id === replyId)
      : page.replies.findLast(item =>
          item.origin !== "native_mirror" && isPublishedChannelReply(item) &&
          (taskThreadId && item.taskThreadId
            ? item.taskThreadId === taskThreadId
            : Boolean(runId) && item.runId === runId),
        );
    return {
      reply,
      toolSettledRunIds: page.toolSettledRunIds,
      suppressedNativeReplyRunIds: page.suppressedNativeReplyRunIds,
    };
  }

  retryHydrateReferences(routerId: string): void {
    if (!routerId || this.lifetime.signal.aborted) return;
    const thread =
      this.routerId === routerId
        ? this.thread
        : (this.routerContexts.get(routerId)?.thread ?? null);
    this.writeRouterView(routerId, { referenceHydrationErrors: {} });
    this.hydrateMissingReferences(routerId, thread);
  }

  private nextReferenceReadSeq(routerConversationId: string): number {
    const next = (this.referenceReadSeqByRouter.get(routerConversationId) ?? 0) + 1;
    this.referenceReadSeqByRouter.set(routerConversationId, next);
    return next;
  }

  private appliedReferenceSeqMap(routerConversationId: string): Map<string, number> {
    let map = this.referenceAppliedSeqByRouter.get(routerConversationId);
    if (!map) {
      map = new Map<string, number>();
      this.referenceAppliedSeqByRouter.set(routerConversationId, map);
    }
    return map;
  }

  /** Exposes a Router-scoped conversation reader for archived Router drawers. */
  observeRouterConversationReader(routerConversationId: string): ConversationReadPort | undefined {
    return this.routerConversationReader(routerConversationId);
  }

  /**
   * Hydrates Router replies, guest references, and authoritative suppressed-Run
   * sets for an already-loaded Thread snapshot (chunked in batches of 200 so
   * large histories never drop IDs; failures propagate to the caller for retry).
   */
  async hydrateRouterConversationSnapshot(
    routerConversationId: string,
    snapshot: {
      readonly messages: readonly import("@dokod/sdk").ConversationMessage[];
      readonly runs: readonly { readonly run: { readonly id: string } }[];
    },
    signal: AbortSignal,
  ): Promise<void> {
    if (!routerConversationId || !this.api.routerConversationContext || signal.aborted || this.lifetime.signal.aborted) {
      return;
    }
    const runIds = new Set<string>();
    const inputIds = new Set<string>();
    const refMap = new Map<string, ConversationReference>();
    for (const item of snapshot.runs) {
      if (item.run.id) runIds.add(item.run.id);
    }
    for (const msg of snapshot.messages) {
      if (msg.runId) runIds.add(msg.runId);
      if (msg.role === "user" && msg.input?.inputId) inputIds.add(msg.input.inputId);
      if (
        msg.kind === "reference" &&
        (msg.reference?.refKind === "router_reply" || msg.reference?.refKind === "guest_conversation") &&
        msg.reference.refId
      ) {
        const ref: ConversationReference = {
          refKind: msg.reference.refKind,
          refId: msg.reference.refId,
        };
        refMap.set(referenceKey(ref), ref);
      }
    }
    const allRunIds = [...runIds];
    const allInputIds = [...inputIds];
    const allRefs = [...refMap.values()];
    if (allRunIds.length === 0 && allRefs.length === 0 && allInputIds.length === 0) return;

    const BATCH_LIMIT = 200;
    const batches = Math.max(
      Math.ceil(allRunIds.length / BATCH_LIMIT),
      Math.ceil(allRefs.length / BATCH_LIMIT),
      Math.ceil(allInputIds.length / BATCH_LIMIT),
    );
    for (let i = 0; i < batches; i += 1) {
      if (signal.aborted || this.lifetime.signal.aborted) return;
      const runChunk = allRunIds.slice(i * BATCH_LIMIT, (i + 1) * BATCH_LIMIT);
      const refChunk = allRefs.slice(i * BATCH_LIMIT, (i + 1) * BATCH_LIMIT);
      const inputChunk = allInputIds.slice(i * BATCH_LIMIT, (i + 1) * BATCH_LIMIT);
      const readSeq = this.nextReferenceReadSeq(routerConversationId);
      const matterSeq = this.nextMatterAttributionSeq();
      const ctx = await this.api.routerConversationContext(
        routerConversationId,
        { references: refChunk, runIds: runChunk, inputIds: inputChunk },
        signal,
      );
      if (signal.aborted || this.lifetime.signal.aborted) return;
      this.mergeRouterContext(routerConversationId, ctx, runChunk, {
        readSeq,
        matterSeq,
        requestedRefKeys: refChunk.map(referenceKey),
      });
    }
  }

  private routerConversationReader(routerConversationId: string): ConversationReadPort | undefined {
    if (!routerConversationId || !this.api.routerConversation || !this.api.routerMessageContext) {
      return undefined;
    }
    const readConversation = this.api.routerConversation;
    const readMessageContext = this.api.routerMessageContext;
    const recordObservedRuns = (conversation: import("@dokod/sdk").ConversationSnapshot): string[] => {
      const ids = new Set<string>();
      for (const item of conversation.runs ?? []) {
        if (item.run.id) ids.add(item.run.id);
      }
      for (const msg of conversation.messages ?? []) {
        if (msg.runId) ids.add(msg.runId);
      }
      const runSet =
        this.routerId === routerConversationId
          ? this.observedRunIds
          : this.routerContexts.get(routerConversationId)?.observedRunIds;
      if (runSet) {
        for (const id of ids) runSet.add(id);
      }
      return [...ids];
    };
    return {
      snapshot: async (_id, historyCursor, signal, options) => {
        const readSeq = this.nextReferenceReadSeq(routerConversationId);
        const matterSeq = this.nextMatterAttributionSeq();
        const page = await readConversation(routerConversationId, historyCursor, signal, options);
        if (!signal.aborted && !this.lifetime.signal.aborted) {
          const runIds = recordObservedRuns(page.conversation);
          this.mergeRouterContext(routerConversationId, page.context, runIds, {
            readSeq,
            matterSeq,
            completedRunIds: completedRunIds(page.conversation.runs),
            freeInputs: freeInputs(page.conversation.messages),
          });
        }
        return page.conversation;
      },
      messageContext: async (_id, messageId, signal, options) => {
        const readSeq = this.nextReferenceReadSeq(routerConversationId);
        const matterSeq = this.nextMatterAttributionSeq();
        const page = await readMessageContext(routerConversationId, messageId, signal, options);
        if (!signal.aborted && !this.lifetime.signal.aborted) {
          const runIds = recordObservedRuns(page.conversation);
          this.mergeRouterContext(routerConversationId, page.context, runIds, {
            readSeq,
            matterSeq,
            completedRunIds: completedRunIds(page.conversation.runs),
            freeInputs: freeInputs(page.conversation.messages),
          });
        }
        return page.conversation;
      },
    };
  }

  private mergeRouterContext(
    routerConversationId: string,
    context: RouterConversationContext,
    runIds: readonly string[] = [],
    options?: {
      readonly readSeq?: number;
      readonly matterSeq?: number;
      readonly requestedRefKeys?: readonly string[];
      readonly completedRunIds?: readonly string[];
      readonly freeInputs?: Readonly<Record<string, string>>;
    },
  ): void {
    if (!routerConversationId || this.lifetime.signal.aborted) {
      return;
    }
    const view = this.state.routerViews[routerConversationId];
    const appliedSeq = this.appliedReferenceSeqMap(routerConversationId);
    const readSeq = options?.readSeq;

    const existingReplyById = new Map<string, RouterReply>();
    for (const r of view?.replies ?? []) existingReplyById.set(r.id, r);
    const existingPendingById = new Map<string, RouterReply>();
    for (const q of this.state.pendingQuestions) {
      if (q.routerConversationId === routerConversationId) existingPendingById.set(q.id, q);
    }

    const acceptedReplies: RouterReply[] = [];
    for (const incoming of context.replies) {
      const key = referenceKey({ refKind: "router_reply", refId: incoming.id });
      const prevSeq = appliedSeq.get(key) ?? 0;
      const existing = existingReplyById.get(incoming.id) ?? existingPendingById.get(incoming.id);
      if (readSeq !== undefined && readSeq < prevSeq) {
        if (!existing) {
          acceptedReplies.push(incoming);
        }
        continue;
      }
      if (readSeq !== undefined) appliedSeq.set(key, readSeq);
      acceptedReplies.push(mergeIncomingReply(existing, incoming));
    }
    const nextReplies = acceptedReplies.length
      ? unique([...(view?.replies ?? []), ...acceptedReplies], routerConversationId)
      : (view?.replies ?? []);

    const acceptedGuests: GuestConversation[] = [];
    const existingGuestById = new Map<string, GuestConversation>();
    for (const g of view?.guestConversations ?? []) existingGuestById.set(g.threadId, g);
    for (const incoming of context.guestConversations) {
      const key = referenceKey({ refKind: "guest_conversation", refId: incoming.threadId });
      const prevSeq = appliedSeq.get(key) ?? 0;
      if (readSeq !== undefined && readSeq < prevSeq && existingGuestById.has(incoming.threadId)) {
        continue;
      }
      if (readSeq !== undefined) appliedSeq.set(key, readSeq);
      acceptedGuests.push(incoming);
    }
    const nextGuests = acceptedGuests.length
      ? mergeGuestConversations(view?.guestConversations ?? [], acceptedGuests)
      : (view?.guestConversations ?? []);

    const hydratedKeys = new Set<string>();
    for (const reply of context.replies) hydratedKeys.add(referenceKey({ refKind: "router_reply", refId: reply.id }));
    for (const guest of context.guestConversations) hydratedKeys.add(referenceKey({ refKind: "guest_conversation", refId: guest.threadId }));
    const missingByKey = new Map<string, ConversationReference>();
    for (const ref of view?.missingReferences ?? []) {
      const key = referenceKey(ref);
      if (!hydratedKeys.has(key)) missingByKey.set(key, ref);
    }
    for (const ref of context.missingReferences ?? []) {
      missingByKey.set(referenceKey(ref), ref);
    }

    const nextErrors: Record<string, string> = { ...(view?.referenceHydrationErrors ?? {}) };
    for (const key of hydratedKeys) delete nextErrors[key];
    for (const ref of context.missingReferences ?? []) delete nextErrors[referenceKey(ref)];
    for (const key of options?.requestedRefKeys ?? []) delete nextErrors[key];

    this.writeRouterView(routerConversationId, {
      replies: nextReplies,
      guestConversations: nextGuests,
      toolSettledRunIds: mergeToolSettledRunIds(view?.toolSettledRunIds, runIds, context.toolSettledRunIds),
      suppressedNativeReplyRunIds: mergeToolSettledRunIds(view?.suppressedNativeReplyRunIds, runIds, context.suppressedNativeReplyRunIds),
      dispatchReceiptRunIds: mergeToolSettledRunIds(view?.dispatchReceiptRunIds, runIds, context.dispatchReceiptRunIds),
      focusedMatterByInputId: { ...options?.freeInputs, ...view?.focusedMatterByInputId, ...context.focusedMatterByInputId },
      matterAttribution: this.applyMatterAttribution(routerConversationId, view?.matterAttribution, context, {
        seq: options?.matterSeq ?? this.nextMatterAttributionSeq(),
      }),
      missingReferences: [...missingByKey.values()],
      referenceHydrationErrors: nextErrors,
    });
    this.noteStaleMatterRead(
      routerConversationId,
      options?.matterSeq,
      context.replies.length > 0 ||
        context.handoffs.length > 0 ||
        context.runLinks.length > 0 ||
        runIds.length > 0 ||
        Boolean(options?.freeInputs && Object.keys(options.freeInputs).length > 0),
    );

    if (context.handoffsUnavailable) {
      if (runIds.length > 0) {
        this.handoffs.invalidate(routerConversationId, { runIds: [...runIds] });
        void this.refreshRouterHandoffs(routerConversationId);
      }
    } else if (context.handoffs.length > 0 || context.runLinks.length > 0 || runIds.length > 0) {
      this.handoffs.merge(
        routerConversationId,
        runIds.length > 0 ? { runIds: runIds.slice(0, MAX_HOME_HANDOFF_IDS) } : {},
        { handoffs: context.handoffs, runLinks: context.runLinks },
        options?.completedRunIds,
      );
      this.showRouterHandoffs(routerConversationId);
    }
  }

  /** Runs that produced the given references, from the loaded reference messages. */
  private referencedRunIds(routerConversationId: string, refKeys: readonly string[]): string[] {
    const thread = this.routerThreadFor(routerConversationId);
    const keys = new Set(refKeys);
    const runIds = new Set<string>();
    for (const { reference, runId } of thread?.loadedReferenceMessages?.() ?? thread?.store.messages ?? []) {
      if (!runId || !reference?.refKind || !reference.refId) continue;
      if (keys.has(referenceKey({ refKind: reference.refKind, refId: reference.refId }))) runIds.add(runId);
    }
    return [...runIds];
  }

  private hydrateReferenceBatch(
    routerConversationId: string,
    chunk: readonly ConversationReference[],
  ): void {
    if (!this.api.routerConversationContext || !chunk.length || this.lifetime.signal.aborted) return;
    let inflight = this.inflightReferenceKeys.get(routerConversationId);
    if (!inflight) {
      inflight = new Set<string>();
      this.inflightReferenceKeys.set(routerConversationId, inflight);
    }
    const chunkKeys = chunk.map(referenceKey);
    for (const k of chunkKeys) inflight.add(k);
    const readSeq = this.nextReferenceReadSeq(routerConversationId);
    const matterSeq = this.nextMatterAttributionSeq();
    // The Server says which Runs hide their closing text only for the Run IDs asked. Without them a
    // reply read here would show next to the same text repeated by its Run.
    const runIds = this.referencedRunIds(routerConversationId, chunkKeys);
    void this.api
      .routerConversationContext(
        routerConversationId,
        runIds.length ? { references: chunk, runIds } : { references: chunk },
        this.lifetime.signal,
      )
      .then((ctx) => {
        this.mergeRouterContext(routerConversationId, ctx, runIds, {
          readSeq,
          matterSeq,
          requestedRefKeys: chunkKeys,
        });
      })
      .catch((error) => {
        if (this.lifetime.signal.aborted) return;
        const view = this.state.routerViews[routerConversationId];
        const knownReplies = new Set((view?.replies ?? []).map(r => r.id));
        const knownGuests = new Set((view?.guestConversations ?? []).map(g => g.threadId));
        const errText = message(error);
        const nextErrors: Record<string, string> = { ...(view?.referenceHydrationErrors ?? {}) };
        let changed = false;
        for (const ref of chunk) {
          const alreadyHydrated =
            (ref.refKind === "router_reply" && knownReplies.has(ref.refId)) ||
            (ref.refKind === "guest_conversation" && knownGuests.has(ref.refId));
          if (!alreadyHydrated) {
            nextErrors[referenceKey(ref)] = errText;
            changed = true;
          }
        }
        if (changed) {
          this.writeRouterView(routerConversationId, { referenceHydrationErrors: nextErrors });
        }
      })
      .finally(() => {
        const current = this.inflightReferenceKeys.get(routerConversationId);
        if (current) {
          for (const k of chunkKeys) current.delete(k);
        }
        const queued = this.queuedHintedReferences.get(routerConversationId);
        if (queued && queued.size > 0 && !this.lifetime.signal.aborted) {
          const followUp: ConversationReference[] = [];
          for (const k of chunkKeys) {
            const ref = queued.get(k);
            if (ref) {
              queued.delete(k);
              followUp.push(ref);
            }
          }
          if (followUp.length > 0) {
            this.hydrateReferenceBatch(routerConversationId, followUp);
          }
        }
      });
  }

  private handleTargetedRouterEntityHint(
    routerConversationId: string,
    replyId?: string,
    guestThreadId?: string,
  ): boolean {
    if (!this.api.routerConversationContext) return false;
    const view = this.state.routerViews[routerConversationId];
    const targetThread =
      this.routerId === routerConversationId
        ? this.thread
        : (this.routerContexts.get(routerConversationId)?.thread ?? null);
    const messages = targetThread?.loadedReferenceMessages?.() ?? targetThread?.store.messages ?? [];
    const references: ConversationReference[] = [];
    let replyLoaded = false;
    if (replyId) {
      const inView =
        Boolean(view?.replies.some(r => r.id === replyId)) ||
        Boolean(
          this.state.pendingQuestions.some(
            r => r.routerConversationId === routerConversationId && r.id === replyId,
          ),
        );
      const inMessages = messages.some(
        m => m.kind === "reference" && m.reference?.refKind === "router_reply" && m.reference.refId === replyId,
      );
      if (inView || inMessages) {
        replyLoaded = true;
        references.push({ refKind: "router_reply", refId: replyId });
      }
    }
    if (guestThreadId) {
      const inView = Boolean(view?.guestConversations.some(g => g.threadId === guestThreadId));
      const inMessages = messages.some(
        m => m.kind === "reference" && m.reference?.refKind === "guest_conversation" && m.reference.refId === guestThreadId,
      );
      if (inView || inMessages) {
        references.push({ refKind: "guest_conversation", refId: guestThreadId });
      }
    }
    if (references.length > 0) {
      const inflight = this.inflightReferenceKeys.get(routerConversationId);
      const immediate: ConversationReference[] = [];
      for (const ref of references) {
        const key = referenceKey(ref);
        if (inflight?.has(key)) {
          let queued = this.queuedHintedReferences.get(routerConversationId);
          if (!queued) {
            queued = new Map<string, ConversationReference>();
            this.queuedHintedReferences.set(routerConversationId, queued);
          }
          queued.set(key, ref);
        } else {
          immediate.push(ref);
        }
      }
      if (immediate.length > 0) {
        this.hydrateReferenceBatch(routerConversationId, immediate);
      }
      return !replyId || replyLoaded;
    }
    // A guest-only update for an unloaded guest entry needs no read.
    if (guestThreadId && !replyId) return true;
    return false;
  }

  private hydrateMissingReferences(
    routerConversationId: string,
    thread: ThreadService | null,
    options?: { readonly forceAll?: boolean },
  ): void {
    if (!this.api.routerConversationContext || !thread || !routerConversationId || this.lifetime.signal.aborted) {
      return;
    }
    const view = this.state.routerViews[routerConversationId];
    const knownReplies = new Set((view?.replies ?? []).map(r => r.id));
    const knownGuests = new Set((view?.guestConversations ?? []).map(g => g.threadId));
    const knownMissing = new Set((view?.missingReferences ?? []).map(referenceKey));
    const failedErrors = view?.referenceHydrationErrors ?? {};
    const inflight = this.inflightReferenceKeys.get(routerConversationId);
    const pending: ConversationReference[] = [];
    const seen = new Set<string>();
    const sourceMessages = options?.forceAll
      ? (thread.loadedReferenceMessages?.() ?? thread.store.messages)
      : thread.store.messages;
    for (const msg of sourceMessages) {
      if (msg.kind !== "reference" || !msg.reference?.refKind || !msg.reference.refId) continue;
      const ref: ConversationReference = {
        refKind: msg.reference.refKind,
        refId: msg.reference.refId,
      };
      const key = referenceKey(ref);
      if (seen.has(key) || inflight?.has(key)) continue;
      if (!options?.forceAll) {
        if (ref.refKind === "router_reply" && knownReplies.has(ref.refId)) continue;
        if (ref.refKind === "guest_conversation" && knownGuests.has(ref.refId)) continue;
        if (knownMissing.has(key) || failedErrors[key]) continue;
      }
      seen.add(key);
      pending.push(ref);
    }
    if (!pending.length) return;
    for (let i = 0; i < pending.length; i += MAX_REFERENCE_HYDRATION_BATCH) {
      this.hydrateReferenceBatch(routerConversationId, pending.slice(i, i + MAX_REFERENCE_HYDRATION_BATCH));
    }
  }

  /** Shows the main conversation's own draft again, before anything is added to it. */
  leaveMatter(): void {
    this.mainThread?.focusMatter?.("");
  }
  moveMatterDraft(from: string, to: string): void {
    this.mainThread?.moveMatterDraft?.(from, to);
  }
  private get mainThread(): ThreadService | undefined {
    return this.routerResources(this.state.agent?.mainRouterConversationId ?? "")?.thread;
  }

  recordLocalInputMatter(
    routerConversationId: string,
    inputId: string,
    matterId: string,
  ): void {
    const id = inputId.trim();
    if (!routerConversationId || !id || this.lifetime.signal.aborted) return;
    const prevMap = this.state.routerViews[routerConversationId]?.focusedMatterByInputId;
    if (prevMap?.[id] === matterId) return;
    this.writeRouterView(routerConversationId, {
      focusedMatterByInputId: {
        ...prevMap,
        [id]: matterId,
      },
    });
    if (matterId && routerConversationId === this.state.agent?.mainRouterConversationId) {
      this.markMatterAttributionDirty();
    }
  }

  private hydrateMissingInputMatters(
    routerConversationId: string,
    thread: ThreadService | null,
  ): void {
    if (
      !this.mattersEnabled ||
      Date.now() < this.inputMattersRetryAt ||
      !this.api.routerConversationContext ||
      !thread ||
      !routerConversationId ||
      this.lifetime.signal.aborted
    ) {
      return;
    }
    const known = this.state.routerViews[routerConversationId]?.focusedMatterByInputId ?? {};
    let inflight = this.inflightInputMatterIds.get(routerConversationId);
    const missing = Object.keys(freeInputs(thread.store.messages))
      .filter((id) => !(id in known) && !inflight?.has(id));
    if (!missing.length) return;
    if (!inflight) {
      inflight = new Set<string>();
      this.inflightInputMatterIds.set(routerConversationId, inflight);
    }
    for (let i = 0; i < missing.length; i += MAX_REFERENCE_HYDRATION_BATCH) {
      const chunk = missing.slice(i, i + MAX_REFERENCE_HYDRATION_BATCH);
      for (const id of chunk) inflight.add(id);
      const readSeq = this.nextReferenceReadSeq(routerConversationId);
      const matterSeq = this.nextMatterAttributionSeq();
      void this.api
        .routerConversationContext(
          routerConversationId,
          { inputIds: chunk },
          this.lifetime.signal,
        )
        .then((ctx) => {
          this.mergeRouterContext(routerConversationId, ctx, [], {
            readSeq,
            matterSeq,
            freeInputs: Object.fromEntries(chunk.map((id) => [id, ""])),
          });
        })
        .catch(() => {
          // These stay unknown, so a message sent from a Matter elsewhere never marks other replies read.
          this.inputMattersRetryAt = Date.now() + INPUT_MATTERS_RETRY_MS;
        })
        .finally(() => {
          const current = this.inflightInputMatterIds.get(routerConversationId);
          if (current) {
            for (const id of chunk) current.delete(id);
          }
        });
    }
  }

  private flushPendingRouterLocate(thread: ThreadService | undefined): void {
    const pending = this.pendingRouterLocate;
    if (!pending || !thread || thread.store.thread.id !== pending.threadId) return;
    this.pendingRouterLocate = null;
    if (pending.messageId) {
      void thread.locateMessage(pending.messageId, pending.terms, undefined, pending.quote);
    } else if (pending.runId) {
      void this.locateRunInThread(thread, pending);
    }
  }

  async selectRouterThread(routerConversationId: string, signal: AbortSignal): Promise<boolean> {
    const request = AbortSignal.any([signal, this.lifetime.signal]);
    try {
      const router = await this.api.activeRouter(routerConversationId, request);
      request.throwIfAborted();
      if (router.status !== "active") return false;
      const agent = this.state.agent;
      if (agent) {
        const routers = new Map(agent.routers.map(item => [item.routerConversationId, item]));
        routers.set(routerConversationId, router);
        this.routerListRevision++;
        this.state.agent = { ...agent, routers: [...routers.values()] };
        this.reconcileRouters(this.state.agent);
      }
      // visibleRouters retains the selected Router even outside the first page.
      this.initialExplicitRouterId = "";
      this.tabs.select(routerConversationId);
      this.showTab();
      return true;
    } catch (error) {
      if (error instanceof DokodServerError && error.reason === "NOT_FOUND") return false;
      throw error;
    }
  }

  prefetchTab(id: string): void {
    if (!id || id === setupTabId || this.lifetime.signal.aborted) return;
    if (this.tabs.store.drafts[id]) return;
    if (id === this.routerId || this.routerContexts.has(id)) return;
    if (hasActiveRouter(this.state.agent, id)) this.threads.prefetchDialogue?.(id);
  }

  private scheduleAdjacentTabsWarmup(): void {
    if (this.lifetime.signal.aborted || this.adjacentTabWarmupTimer !== undefined) return;
    if (!this.state.agent || this.state.agent.routers.length <= 1) return;
    this.adjacentTabWarmupTimer = setTimeout(() => {
      this.adjacentTabWarmupTimer = undefined;
      if (this.lifetime.signal.aborted || !this.state.agent) return;
      const order = this.tabs.store.openTabOrder;
      const activeIdx = order.indexOf(this.tabs.store.activeTabId);
      const candidates: string[] = [];
      const addCandidate = (id: string | undefined) => {
        if (!id || id === setupTabId || id === this.routerId) return;
        if (this.tabs.store.drafts[id] || this.routerContexts.has(id)) return;
        if (!hasActiveRouter(this.state.agent, id)) return;
        if (!candidates.includes(id)) candidates.push(id);
      };
      if (activeIdx >= 0) {
        addCandidate(order[activeIdx + 1]);
        addCandidate(order[activeIdx - 1]);
      }
      for (const id of order) {
        if (candidates.length >= 2) break;
        addCandidate(id);
      }
      for (const id of candidates.slice(0, 2)) {
        this.threads.prefetchDialogue?.(id);
      }
    }, 600);
  }

  private showTab(options?: { readonly skipRead?: boolean }): void {
    this.selectionRead.abort();
    this.selectionRead = new AbortController();
    this.deactivateCurrentRouter();
    const nextId = this.localDraft ? "" : this.tabs.store.activeTabId;
    this.state.selectedRouterConversationId = nextId;
    let cached = nextId ? this.routerContexts.get(nextId) : undefined;
    if (cached && !hasActiveRouter(this.state.agent, nextId)) {
      this.evictRouterContext(nextId, false);
      cached = undefined;
    }
    if (nextId && cached) {
      this.touchRouterContext(nextId, cached.thread, cached.settings, null);
      this.routerId = nextId;
      this.state.currentRouterThreadId = nextId;
      const view = this.state.routerViews[nextId] ?? EMPTY_ROUTER_VIEW;
      this.state.replies = [...view.replies];
      this.state.toolSettledRunIds = [...(view.toolSettledRunIds ?? [])];
      this.state.suppressedNativeReplyRunIds = [...(view.suppressedNativeReplyRunIds ?? [])];
      this.state.dispatchReceiptRunIds = [...(view.dispatchReceiptRunIds ?? [])];
      this.state.focusedMatterByInputId = { ...(view.focusedMatterByInputId ?? {}) };
      this.state.matterAttribution = view.matterAttribution ?? EMPTY_MATTER_ATTRIBUTION;
      this.state.guestConversations = [...view.guestConversations];
      this.handoffs.select(nextId);
      this.state.text = "";
      this.flushPromotedSlotToThread(nextId, cached.thread);
      this.flushSetupDraftToMain(cached.thread, nextId, this.state.agent);
      this.state.routerThreadRevision++;
      this.bumpComposerFocus();
      if (this.matterAttributionDirty) this.scheduleMatterAttributionRefresh();
      if (!options?.skipRead) void this.requestRead("resume");
      return;
    }
    this.state.replies = [];
    this.state.toolSettledRunIds = [];
    this.state.suppressedNativeReplyRunIds = [];
    this.state.dispatchReceiptRunIds = [];
    this.state.focusedMatterByInputId = {};
    this.state.matterAttribution = EMPTY_MATTER_ATTRIBUTION;
    this.state.guestConversations = [];
    this.handoffs.select("");
    this.state.routerThreadRevision++;
    this.state.text = this.localDraft
      ? this.localDraftSlot(this.tabs.store.activeTabId).store.text
      : this.state.pendingInitialDraft && this.isOnInitialDraftSlot()
        ? this.setupDraft.store.text
        : "";
    this.bumpComposerFocus();
    if (!this.localDraft && !options?.skipRead) void this.requestRead("current");
  }

  editDraftProfile(id: string, { computerId, agentKey, modelSourceId, model }: Omit<CreateRouterInput, "title">): void {
    const draft = this.tabs.store.drafts[id];
    if (!draft || draft.pending) return;
    const previous = draft.profile;
    const sameTarget = computerId === previous.computerId && agentKey === previous.agentKey &&
      modelSourceId === previous.modelSourceId && model === previous.model;
    if (!sameTarget) this.tabs.updateDraft(id, { profile: { computerId, agentKey, modelSourceId, model, title: previous.title } });
  }

  async renameTab(id: string, title: string): Promise<void> {
    if (!this.state.homeReady) return;
    const trimmed = title.trim();
    if (!trimmed) return;
    const draft = this.tabs.store.drafts[id];
    if (draft) {
      if (draft.pending || (draft.profile.title?.trim() ?? "") === trimmed) return;
      this.tabs.updateDraft(id, { profile: { ...draft.profile, title: trimmed } });
      return;
    }
    const existing = this.state.agent?.routers.find(r => r.routerConversationId === id);
    if (!existing || existing.title.trim() === trimmed) return;
    const previousTitle = existing.title;
    const previousUserTitleSet = existing.userTitleSet;
    this.state.agent = {
      ...this.state.agent!,
      routers: this.state.agent!.routers.map(r =>
        r.routerConversationId === id ? { ...r, title: trimmed, userTitleSet: true } : r,
      ),
    };
    try {
      await this.api.rename(id, trimmed, this.lifetime.signal);
      await this.requestRead("summaries");
    } catch (error) {
      if (!this.lifetime.signal.aborted) {
        if (this.state.agent && existing) {
          this.state.agent = {
            ...this.state.agent,
            routers: this.state.agent.routers.map(r =>
              r.routerConversationId === id && r.title === trimmed
                ? {
                    ...r,
                    title: previousTitle,
                    userTitleSet: previousUserTitleSet ?? r.userTitleSet,
                  }
                : r,
            ),
          };
        }
        toast.error(message(error));
      }
    }
  }

  async archiveTab(id: string): Promise<void> {
    if (!this.state.homeReady) return;
    const draft = this.tabs.store.drafts[id];
    if (draft?.pending) return;
    // The main has no close; it is replaced only by resetMain.
    if (!draft && id === this.state.agent?.mainRouterConversationId) return;
    const wasLocal = Boolean(draft);
    // A busy Router is archived too: the user confirmed that its running work stops.
    const selected = this.tabs.store.activeTabId === id;
    this.tabs.remove(id);
    if (wasLocal) {
      this.draftRegistry.disposeSlot(routerDraftKey(id), { clearPersisted: true });
    } else {
      void clearAccountAssistantLastScreenPreview(this.account.id);
      this.evictRouterContext(id, true);
      if (this.state.agent) {
        this.routerListRevision++;
        // Closing a side never changes the main, which stays what the server reported.
        const routers = this.state.agent.routers.filter(r => r.routerConversationId !== id);
        this.state.agent = { ...this.state.agent, routers };
        this.reconcileThreads(this.state.agent);
      }
    }
    if (selected) {
      this.showTab();
    }
    if (!wasLocal) {
      try {
        await this.api.archive(id, this.lifetime.signal);
        if (!this.lifetime.signal.aborted) {
          this.draftRegistry.clearSlot(threadDraftKey(id), { clearPersisted: true });
          void this.refresh();
        }
      } catch (error) {
        if (!this.lifetime.signal.aborted) {
          toast.error(message(error));
          await this.refresh();
        }
      }
    }
  }

  requestResetMain(routerConversationId?: string): void {
    if (!this.state.homeReady) return;
    const mainId = this.state.agent?.mainRouterConversationId ?? "";
    const targetId = routerConversationId ?? mainId;
    if (!targetId || targetId !== mainId) return;
    this.state.resetMainConfirmId = targetId;
  }

  cancelResetMain(): void {
    this.state.resetMainConfirmId = "";
  }

  async resetMain(expectedRouterConversationId?: string): Promise<void> {
    if (!this.state.homeReady) return;
    const currentMainId = this.state.agent?.mainRouterConversationId ?? "";
    const id = expectedRouterConversationId ?? currentMainId;
    if (!id || id !== currentMainId) {
      if (expectedRouterConversationId && this.state.resetMainConfirmId === expectedRouterConversationId) {
        this.state.resetMainConfirmId = "";
      }
      return;
    }
    // A busy main is reset too: the user confirmed that its running work stops.
    const profileVersion = this.routerProfile?.captureVersion();
    let snapshot: Assistant;
    try { snapshot = await this.api.resetMain(id, this.lifetime.signal); }
    catch (error) {
      if (this.lifetime.signal.aborted) return;
      await this.refresh();
      if (this.lifetime.signal.aborted) return;
      // The archive may have committed before the server's snapshot read failed.
      if (this.state.agent?.mainRouterConversationId !== id) {
        void clearAccountAssistantLastScreenPreview(this.account.id);
        clearMainLightTrialPrelude(this.account.id);
        if (this.state.resetMainConfirmId === id) {
          this.state.resetMainConfirmId = "";
        }
        return;
      }
      toast.error(message(error));
      return;
    }
    if (this.lifetime.signal.aborted) return;
    void clearAccountAssistantLastScreenPreview(this.account.id);
    clearMainLightTrialPrelude(this.account.id);
    // Apply the server's post-reset Assistant snapshot atomically so the setup
    // slot never observes a torn state (empty mainRouterConversationId with
    // stale setupAvailable=false). A user who was on the main lands on the
    // setup slot, where the new main starts, not on a side.
    const previous = this.state.agent;
    const nextAgent = this.syncRouterProfileStore(snapshot, profileVersion);
    const selected = this.tabs.store.activeTabId === id;
    if (selected) this.tabs.select("");
    this.tabs.remove(id);
    this.draftRegistry.clearSlot(threadDraftKey(id), { clearPersisted: true });
    this.evictRouterContext(id, true);
    const partial = Boolean(nextAgent.routersNextAfter);
    this.state.agent = nextAgent;
    this.reconcileRouters(nextAgent, undefined, partial);
    this.routerListRevision++;
    if (this.state.resetMainConfirmId === id) {
      this.state.resetMainConfirmId = "";
    }
    if (selected) {
      this.showTab({ skipRead: true });
    } else if (!this.localDraft && this.tabs.store.activeTabId !== this.routerId) {
      this.showTab({ skipRead: true });
      if (this.tabs.store.activeTabId) {
        await this.requestRead(this.routerId ? "resume" : "current");
      }
    } else if (!this.localDraft && this.tabs.store.activeTabId) {
      await this.requestRead("current");
    }
    void this.refreshPendingItems();
    await this.readDraftProfile(nextAgent, previous);
    if (partial) {
      void this.requestRead("summaries");
    }
  }

  composerDraft(key: DraftKey): ComposerDraftHandle {
    return key.startsWith("router-draft:")
      ? this.draftRegistry.get(key, { onAddError: (msg) => toast.error(msg) })
      : this.draftRegistry.get(key);
  }

  private get bootPreviewDraft(): ComposerDraftStore {
    return this.draftRegistry.get(BOOT_PREVIEW_DRAFT_KEY);
  }

  private get setupDraft(): ComposerDraftStore {
    return this.draftRegistry.get(ROUTER_SETUP_DRAFT_KEY);
  }

  private localDraftSlot(draftId: string): ComposerDraftStore {
    return this.draftRegistry.get(routerDraftKey(draftId), {
      onAddError: (msg) => toast.error(msg),
    });
  }

  private deliverBatchToIsolatedThread(
    thread: ThreadService,
    batch: DraftAttachmentBatch,
  ): void {
    if (batch.attachments.length === 0) return;
    if (thread.adoptDraftAttachments) {
      thread.adoptDraftAttachments(batch);
    } else {
      thread.addFiles([...batch.files.values()]);
      releaseDraftAttachmentBatch(batch);
    }
  }

  private promoteDraftToThread(
    fromKey: DraftKey,
    thread: ThreadService,
    options?: PromoteDraftOptions & { readonly composerEdit?: boolean },
  ): void {
    const from = this.draftRegistry.peek(fromKey);
    if (!from || !from.hasContent()) {
      if (options?.disposeSource && from) {
        this.draftRegistry.disposeSlot(fromKey, { clearPersisted: true });
      }
      return;
    }
    if (thread.store.thread.readOnlyReason) {
      if (options?.disposeSource) {
        this.draftRegistry.disposeSlot(fromKey, { clearPersisted: true });
      } else {
        from.clear();
      }
      return;
    }
    if (!this.ownsDraftRegistry) {
      this.draftRegistry.promote(fromKey, threadDraftKey(thread.store.thread.id), options);
      return;
    }
    const taken = from.takeState(true);
    if (options?.disposeSource) {
      this.draftRegistry.disposeSlot(fromKey, { clearPersisted: true });
    }
    const separator = options?.separator ?? "\n\n";
    if (taken.text) {
      const current = thread.store.text;
      const merged =
        options?.mergeMode === "prepend"
          ? [taken.text, current].filter(Boolean).join(separator)
          : [current, taken.text].filter(Boolean).join(separator);
      thread.changeText(merged, options?.composerEdit);
    }
    this.deliverBatchToIsolatedThread(thread, taken);
  }

  private flushPromotedSlotToThread(routerConversationId: string, thread: ThreadService): void {
    if (!this.ownsDraftRegistry || thread.store.thread.readOnlyReason) return;
    const key = threadDraftKey(routerConversationId);
    const staged = this.draftRegistry.peek(key);
    if (!staged || !staged.hasContent()) return;
    const taken = staged.takeState(false);
    this.draftRegistry.disposeSlot(key);
    if (taken.text && !thread.store.text) {
      thread.changeText(taken.text);
    }
    this.deliverBatchToIsolatedThread(thread, taken);
  }

  private flushSetupDraftToMain(
    thread: ThreadService,
    routerConversationId: string,
    agent: Assistant | null,
  ): void {
    if (
      !agent ||
      routerConversationId !== agent.mainRouterConversationId ||
      this.state.pendingInitialDraft ||
      this.pendingSend ||
      thread.store.thread.readOnlyReason ||
      !this.draftRegistry.hasContent(ROUTER_SETUP_DRAFT_KEY)
    ) {
      return;
    }
    this.promoteDraftToThread(ROUTER_SETUP_DRAFT_KEY, thread, {
      mergeMode: "append",
      separator: "\n",
      persist: true,
    });
  }

  private async sendDraft(
    id: string,
    beforeSubmit?: () => Promise<void>,
    options?: {
      readonly textOverride?: string;
      readonly skipSendPush?: boolean;
      readonly onAccepted?: () => void;
    },
  ): Promise<void> {
    const draft = this.tabs.store.drafts[id];
    if (!draft || draft.pending) return;
    const draftKey = routerDraftKey(id);
    const draftSlot = this.localDraftSlot(id);
    const isStarterOverride = Boolean(options?.textOverride);
    const text = (options?.textOverride ?? draftSlot.store.text).trim();
    const hasDraftAttachments = !isStarterOverride && draftSlot.hasAttachments();
    if (!text && !hasDraftAttachments) return;
    if (countMessageQuoteMentions(text) > MESSAGE_QUOTE_MAX_COUNT) {
      toast.error(t("agent.errors.maxQuotesExceeded"));
      return;
    }
    const inputId = crypto.randomUUID();
    const budgetErr = checkAccountDraftBudget(text, hasDraftAttachments ? draftSlot.store.attachments : []);
    if (budgetErr) {
      toast.error(budgetErr);
      return;
    }
    const captured: CapturedComposerDraft | null = isStarterOverride
      ? null
      : draftSlot.capture({ clearPersisted: false });
    const optimisticAttachments = captured && captured.attachments.length > 0
      ? toPendingDraftAttachments(captured.attachments, captured.files)
      : [];
    if (options?.skipSendPush) {
      markRecentUserSend("assistant-draft", { kind: "settle", inputId });
    }
    this.tabs.updateDraft(
      id,
      isStarterOverride
        ? { pending: { text, inputId } }
        : {
            pending: {
              text,
              inputId,
              ...(optimisticAttachments.length > 0 ? { attachments: optimisticAttachments } : {}),
            },
          },
    );
    if (!isStarterOverride && this.tabs.store.activeTabId === id) {
      this.state.text = "";
    }
    options?.onAccepted?.();
    const signal = this.lifetime.signal;
    try {
      await beforeSubmit?.();
      if (signal.aborted) {
        releaseDraftAttachmentBatch(captured);
        return;
      }
      if (captured && captured.attachments.length > 0) {
        await ensureDraftAttachmentsUploaded(
          captured,
          this.api.uploadFile ? (file, uploadSignal) => this.api.uploadFile!(file, uploadSignal) : undefined,
          signal,
        );
        if (signal.aborted) {
          releaseDraftAttachmentBatch(captured);
          return;
        }
      }
      const submitted = submittedInput(text, () => undefined, captured?.draftMessageQuotes);
      const content: InputBlock[] = captured && captured.attachments.length > 0
        ? buildInputBlocksFromAttachments(submitted.text, captured.attachments)
        : [{ type: "text", text: submitted.text }];
      const { profile: liveProfile } = this.effectiveAccountProfile();
      const createProfile: CreateRouterInput = liveProfile
        ? {
            computerId: liveProfile.computerId,
            agentKey: liveProfile.agentKey,
            modelSourceId: liveProfile.modelSourceId,
            model: liveProfile.model,
            ...(liveProfile.reasoningEffort ? { reasoningEffort: liveProfile.reasoningEffort } : {}),
            ...(draft.profile.title ? { title: draft.profile.title } : {}),
          }
        : draft.profile;
      const result = await this.api.createAndSend(createProfile, inputId, content, signal, submitted.mentions);
      if (signal.aborted) {
        releaseDraftAttachmentBatch(captured);
        return;
      }
      const refused = isBlockedInput(result.queuedInput);
      // Whether the refused message left the conversation and so returns to the composer.
      let returned = false;
      // Keep the draft conversation smoothly mounted while priming the new
      // Router Thread so the handoff never flashes AssistantLoadingSkeleton.
      let preloaded: ThreadResources | null = null;
      if (this.tabs.store.activeTabId === id) {
        this.selectionRead.abort();
        this.selectionRead = new AbortController();
        const observeSignal = AbortSignal.any([signal, this.selectionRead.signal]);
        try {
          const observed = await this.threads.observe(
            result.queuedInput.threadId,
            result.routerConversationId,
            observeSignal,
            undefined,
            undefined,
            this.routerConversationReader(result.routerConversationId),
          );
          if (refused) {
            observed.thread.rejectCreatingInput(result.queuedInput);
            returned = true;
          }
          if (observeSignal.aborted) {
            observed.dispose();
          } else {
            if (observed.thread.store.phase === "ready") {
              // ThreadService.open() handles live-demand retries and catch-up
              // errors internally (setting leaseRecoveryRequired / store.error),
              // so handoff can mount immediately once the opening snapshot is ready.
              void observed.initialRead();
            } else {
              await observed.initialRead();
            }
            if (observeSignal.aborted) {
              observed.dispose();
            } else {
              preloaded = observed;
            }
          }
        } catch {
          preloaded?.dispose();
          preloaded = null;
        }
      } else if (refused) {
        // The user moved to another tab: the refused message is withdrawn all the same.
        try {
          const observed = await this.threads.observe(
            result.queuedInput.threadId,
            result.routerConversationId,
            signal,
            undefined,
            undefined,
            this.routerConversationReader(result.routerConversationId),
          );
          observed.thread.rejectCreatingInput(result.queuedInput);
          observed.dispose();
          returned = true;
        } catch {
          // The message stays in the conversation as not sent, where the user can retry or remove it.
        }
      }
      if (signal.aborted) {
        preloaded?.dispose();
        releaseDraftAttachmentBatch(captured);
        return;
      }
      const selected = this.tabs.store.activeTabId === id;
      // A refused message goes back to the composer, to be sent again once the plan allows.
      if (returned) {
        if (captured) {
          draftSlot.prependRestored({
            text: captured.text,
            textPosition: "prepend",
            textSeparator: "\n",
            attachments: captured.attachments,
            files: captured.files,
            uploads: captured.uploads,
            quotes: captured.draftMessageQuotes,
            deferPendingOnFailure: false,
            persist: true,
          });
        } else {
          draftSlot.setText([text, draftSlot.store.text].filter(Boolean).join("\n"), { persist: true });
        }
      } else {
        const handedOver = new Set<string>();
        if (selected && preloaded && captured) {
          // The new conversation shows the sent images from here until the server's copies have loaded.
          const saved = result.queuedInput.content.filter(block => block.attachmentId);
          for (const [index, item] of captured.attachments.entries()) {
            if (item.type !== "image" || !item.previewUrl) continue;
            const block = saved[index];
            if (block?.type !== "image" || !block.attachmentId || block.name !== item.name) continue;
            preloaded.thread.historicalAttachments.setLocalPreview(block.attachmentId, item.previewUrl);
            handedOver.add(item.previewUrl);
          }
        }
        releaseDraftAttachmentBatch(captured, handedOver);
      }
      const keepsDraft = isStarterOverride || returned;
      this.routerListRevision++;
      if (this.state.agent && !this.state.agent.routers.some(r => r.routerConversationId === result.routerConversationId)) {
        const now = new Date().toISOString();
        const title = draft.profile.title?.trim() ?? "";
        this.state.agent = {
          ...this.state.agent,
          routers: [
            ...this.state.agent.routers,
            {
              routerConversationId: result.routerConversationId,
              title,
              userTitleSet: Boolean(title),
              computerId: createProfile.computerId,
              agentKey: createProfile.agentKey,
              modelSourceId: createProfile.modelSourceId,
              model: createProfile.model,
              status: "active",
              runningRunId: result.queuedInput.runId ?? "",
              queuedInputs: result.queuedInput.state === "queued" && !returned ? 1 : 0,
              // A side the server has not checked yet; the next read says more.
              setupState: setupUnchecked,
              version: "",
              createdAt: now,
              updatedAt: now,
            },
          ],
        };
      }
      if (selected && preloaded) {
        const routerConversationId = result.routerConversationId;
        this.deactivateCurrentRouter();
        this.resources = preloaded;
        this.routerId = routerConversationId;
        this.state.currentRouterThreadId = routerConversationId;
        const entry = this.touchRouterContext(
          routerConversationId,
          preloaded.thread,
          preloaded.settings,
          preloaded,
        );
        entry.dirtyResources.clear();
        this.writeRouterView(routerConversationId, {
          replies: [],
          toolSettledRunIds: [],
          suppressedNativeReplyRunIds: [],
          dispatchReceiptRunIds: [],
          handoffs: [],
          guestConversations: [],
        });
        this.handoffs.select(routerConversationId);
        this.observeThreadRuns(preloaded, routerConversationId, entry.observedRunIds);
        if (keepsDraft) {
          this.promoteDraftToThread(draftKey, preloaded.thread, {
            mergeMode: "prepend",
            separator: "\n",
            persist: true,
            disposeSource: true,
          });
        } else {
          this.draftRegistry.disposeSlot(draftKey, { clearPersisted: true });
        }
        this.tabs.replaceDraft(id, routerConversationId);
        if (this.state.agent) this.reconcileRouters(this.state.agent);
        this.state.selectedRouterConversationId = routerConversationId;
        this.state.text = preloaded.thread.store.text;
        this.state.routerThreadRevision++;
        this.bumpComposerFocus();
        void this.requestRead("summaries");
        return;
      }
      preloaded?.dispose();
      if (selected) {
        this.selectionRead.abort();
        this.selectionRead = new AbortController();
      }
      const nextComposerText = keepsDraft ? draftSlot.store.text : "";
      if (keepsDraft) {
        this.draftRegistry.promote(draftKey, threadDraftKey(result.routerConversationId), {
          mergeMode: "prepend",
          separator: "\n",
          persist: true,
          disposeSource: true,
        });
      } else {
        this.draftRegistry.disposeSlot(draftKey, { clearPersisted: true });
      }
      this.tabs.replaceDraft(id, result.routerConversationId);
      if (this.state.agent) this.reconcileRouters(this.state.agent);
      if (selected) {
        this.state.selectedRouterConversationId = result.routerConversationId;
        this.state.text = nextComposerText;
        this.bumpComposerFocus();
        await this.requestRead("current");
      } else {
        if (refused) this.tabs.markUnread(result.routerConversationId, { failure: "send" });
        void this.requestRead("summaries");
      }
    } catch (error) {
      if (signal.aborted) {
        releaseDraftAttachmentBatch(captured);
        return;
      }
      if (captured) {
        draftSlot.prependRestored({
          text: captured.text,
          textPosition: "prepend",
          textSeparator: "\n",
          attachments: captured.attachments,
          files: captured.files,
          uploads: captured.uploads,
          quotes: captured.draftMessageQuotes,
          deferPendingOnFailure: false,
          persist: true,
        });
      }
      this.tabs.updateDraft(id, { pending: undefined });
      if (this.tabs.store.activeTabId === id) {
        this.state.text = draftSlot.store.text;
      }
      if (this.state.agent) this.reconcileRouters(this.state.agent);
      toast.error(message(error));
    }
  }

  private get pendingSend() { return this.draft.pendingSubmission; }
  private isOnInitialDraftSlot(): boolean {
    const activeId = this.tabs.store.activeTabId;
    const target = this.state.initialTargetRouterConversationId;
    return !this.localDraft && (!activeId || (Boolean(target) && activeId === target));
  }
  private restoreDraft(): void {
    if (this.lifetime.signal.aborted || this.localDraft) return;
    if (this.state.pendingInitialDraft) {
      if (!this.thread && this.isOnInitialDraftSlot()) {
        this.state.text = this.setupDraft.store.text;
      }
      return;
    }
    const pending = this.pendingSend;
    if (pending && !this.thread) this.state.text = pending.text;
    else if (!this.thread && (this.state.agent?.setupState !== retainedTargetUnavailable || !this.state.text)) this.state.text = this.draft.store.text;
  }

  /**
   * Restores a draft staged before signing in at most once per authenticated session.
   * Never overwrites an account's existing non-empty draft and never auto-sends.
   */
  private async restoreSignedOutDraft(selectedId: string, signal: AbortSignal): Promise<void> {
    if (this.draftRecovered || this.lifetime.signal.aborted || signal.aborted) return;
    let staged = false;
    try {
      staged = Boolean(sessionStorage.getItem("dokod.assistant.signed-out-draft"));
    } catch {
      // Treat restricted storage as empty.
    }
    if (!staged) {
      this.draftRecovered = true;
      return;
    }
    const hadLocalDraft = Boolean(this.localDraft);
    const activeTabId = this.tabs.store.activeTabId;
    const targetThread = this.thread;
    try {
      const { applySignedOutDraftRecovery } = await import("./signedOutDraftRecovery");
      if (
        this.draftRecovered ||
        this.lifetime.signal.aborted ||
        signal.aborted ||
        Boolean(this.localDraft) !== hadLocalDraft ||
        this.tabs.store.activeTabId !== activeTabId ||
        this.routerId !== selectedId ||
        this.thread !== targetThread
      ) {
        return;
      }
      this.draftRecovered = true;
      applySignedOutDraftRecovery(
        this.account.id,
        selectedId,
        this.localDraft ? { pending: this.localDraft.pending, draft: this.localDraftSlot(activeTabId) } : null,
        this.state,
        Boolean(this.pendingSend),
        targetThread,
        this.draft,
        this.localDraft ? () => this.tabs.notifyDraftChanged(activeTabId) : undefined,
      );
    } catch {
      // Leave unchecked so a subsequent refresh can retry recovery.
    }
  }
  get thread() {
    if (this.resources) return this.resources.thread;
    return this.routerId ? (this.routerContexts.get(this.routerId)?.thread ?? null) : null;
  }
  get settings() {
    if (this.resources) return this.resources.settings;
    return this.routerId ? (this.routerContexts.get(this.routerId)?.settings ?? null) : null;
  }
  /** The kept pane of a Router conversation: its current Thread and settings. */
  routerResources(routerConversationId: string): {
    readonly thread: ThreadService;
    readonly settings: ThreadSettingsService;
  } | null {
    if (!routerConversationId) return null;
    if (this.routerId === routerConversationId && this.resources) {
      return { thread: this.resources.thread, settings: this.resources.settings };
    }
    const cached = this.routerContexts.get(routerConversationId);
    return cached ? { thread: cached.thread, settings: cached.settings } : null;
  }
  get guestThread() { return this.guestResources?.thread ?? null; }
  loadGuestSettings(connectionId: string): Promise<void> {
    const signal = this.lifetime.signal;
    if (signal.aborted) return Promise.resolve();
    const activeFlush = this.guestActiveFlush.get(connectionId);
    if (activeFlush) return activeFlush;
    const existingLoad = this.guestLoading.get(connectionId);
    if (existingLoad) return existingLoad;
    const previous = this.state.guestSettings[connectionId];
    this.writeGuestSettings(connectionId, { value: previous?.value ?? null, busy: true, error: "" });
    let run!: Promise<void>;
    run = (async () => {
      try {
        const result = await this.api.guestSettings(connectionId, signal);
        if (signal.aborted) return;
        this.guestConfirmed.set(connectionId, result);
        if (!this.guestActiveFlush.has(connectionId) && !this.guestQueuedSave.has(connectionId)) {
          this.writeGuestSettings(connectionId, { value: result, busy: false, error: "" });
        }
      } catch (error) {
        if (!signal.aborted && !this.guestActiveFlush.has(connectionId) && !this.guestQueuedSave.has(connectionId)) {
          this.writeGuestSettings(connectionId, { value: previous?.value ?? null, busy: false, error: message(error) });
        }
      } finally {
        if (this.guestLoading.get(connectionId) === run) {
          this.guestLoading.delete(connectionId);
        }
      }
    })();
    this.guestLoading.set(connectionId, run);
    return run;
  }
  saveGuestSettings(connectionId: string, value: GuestConversationSettings): Promise<void> {
    const signal = this.lifetime.signal;
    if (signal.aborted) return Promise.resolve();
    const previous = this.state.guestSettings[connectionId];
    if (!this.guestConfirmed.has(connectionId) && previous?.value) {
      this.guestConfirmed.set(connectionId, { ...previous.value });
    }
    const next: GuestConversationSettings = {
      requireGroupMention: value.requireGroupMention,
      enabled: value.enabled,
      permission: value.permission,
    };
    this.writeGuestSettings(connectionId, { value: next, busy: true, error: "" });
    this.guestQueuedSave.set(connectionId, next);
    let flush = this.guestActiveFlush.get(connectionId);
    if (!flush) {
      flush = this.flushGuestSettings(connectionId).finally(() => {
        if (this.guestActiveFlush.get(connectionId) === flush) {
          this.guestActiveFlush.delete(connectionId);
        }
      });
      this.guestActiveFlush.set(connectionId, flush);
    }
    return flush;
  }
  private writeGuestSettings(
    connectionId: string,
    settings: { value: GuestConversationSettings | null; busy: boolean; error: string },
  ): void {
    if (!this.lifetime.signal.aborted) {
      this.state.guestSettings = { ...this.state.guestSettings, [connectionId]: settings };
    }
  }
  private async flushGuestSettings(connectionId: string): Promise<void> {
    const signal = this.lifetime.signal;
    try {
      while (this.guestQueuedSave.has(connectionId) && !signal.aborted) {
        const payload = this.guestQueuedSave.get(connectionId)!;
        this.guestQueuedSave.delete(connectionId);
        const confirmed = this.guestConfirmed.get(connectionId);
        if (confirmed && guestSettingsEqual(confirmed, payload)) {
          if (!this.guestQueuedSave.has(connectionId)) {
            this.writeGuestSettings(connectionId, { value: confirmed, busy: false, error: "" });
          }
          continue;
        }
        try {
          const result = await this.api.saveGuestSettings(connectionId, payload, signal);
          if (signal.aborted) return;
          this.guestConfirmed.set(connectionId, result);
          if (!this.guestQueuedSave.has(connectionId)) {
            this.writeGuestSettings(connectionId, { value: result, busy: false, error: "" });
          }
        } catch (error) {
          if (signal.aborted) return;
          if (this.guestQueuedSave.has(connectionId)) continue;
          const errMsg = message(error);
          if (uncertain(error)) {
            try {
              const latest = await this.api.guestSettings(connectionId, signal);
              if (signal.aborted || this.guestQueuedSave.has(connectionId)) continue;
              this.guestConfirmed.set(connectionId, latest);
              if (guestSettingsEqual(latest, payload)) {
                this.writeGuestSettings(connectionId, { value: latest, busy: false, error: "" });
              } else {
                this.writeGuestSettings(connectionId, { value: latest, busy: false, error: errMsg });
                toast.error(errMsg);
              }
              continue;
            } catch {
              if (signal.aborted || this.guestQueuedSave.has(connectionId)) continue;
            }
          }
          const rollback = this.guestConfirmed.get(connectionId) ?? null;
          this.writeGuestSettings(connectionId, { value: rollback, busy: false, error: errMsg });
          toast.error(errMsg);
        }
      }
    } finally {
      if (!signal.aborted && !this.guestQueuedSave.has(connectionId)) {
        const current = this.state.guestSettings[connectionId];
        if (current?.busy) {
          this.writeGuestSettings(connectionId, { ...current, busy: false });
        }
      }
    }
  }
  async openGuestHistory(entry: GuestConversation): Promise<void> {
    this.closeGuestHistory();
    const read = new AbortController();
    this.guestRead = read;
    this.state.guestHistory = { entry, participants: [], loading: true, error: "" };
    // Participants only name the speakers; without them the transcript still shows.
    const participants = this.api.guestParticipants(entry.threadId, read.signal).then(page => page.participants ?? [], () => []);
    try {
      const resources = await this.threads.observe(entry.threadId, "", read.signal);
      if (read.signal.aborted) { resources.dispose(); return; }
      this.guestResources = resources;
      await resources.initialRead();
      const known = await participants;
      if (!read.signal.aborted) {
        this.state.guestHistory = { entry, participants: known, loading: false, error: "" };
        this.state.guestParticipantsByThread = {
          ...this.state.guestParticipantsByThread,
          [entry.threadId]: known,
        };
      }
    } catch (error) {
      if (!read.signal.aborted) this.state.guestHistory = { entry, participants: [], loading: false, error: message(error) };
    }
  }
  ensureGuestParticipants(guestThreadId: string, requiredUserId?: string): void {
    const id = guestThreadId.trim();
    if (!id || this.lifetime.signal.aborted || this.inflightGuestParticipants.has(id)) return;
    const cached = this.state.guestParticipantsByThread?.[id];
    const missingUser = requiredUserId?.trim() ?? "";
    if (cached !== undefined) {
      if (!missingUser || cached.some((item) => item.userId === missingUser)) return;
      const checked = this.checkedGuestParticipantUsers.get(id);
      if (checked?.has(missingUser)) return;
      if (checked) {
        checked.add(missingUser);
      } else {
        this.checkedGuestParticipantUsers.set(id, new Set([missingUser]));
      }
    }
    this.inflightGuestParticipants.add(id);
    void this.api.guestParticipants(id, this.lifetime.signal)
      .then((page) => {
        if (this.lifetime.signal.aborted) return;
        this.state.guestParticipantsByThread = {
          ...this.state.guestParticipantsByThread,
          [id]: page.participants ?? [],
        };
      }, () => {})
      .finally(() => {
        this.inflightGuestParticipants.delete(id);
      });
  }
  closeGuestHistory(): void {
    this.guestRead?.abort();
    this.guestRead = null;
    this.guestResources?.dispose();
    this.guestResources = null;
    this.state.guestHistory = null;
  }
  private bumpComposerFocus(options?: { readonly dismissRightPane?: boolean }): void {
    this.state.composerFocusRevision++;
    if (options?.dismissRightPane !== false) {
      this.state.rightPaneDismissRevision++;
    }
  }
  focusComposer(): void {
    if (this.thread) this.thread.focusComposer();
    this.bumpComposerFocus();
  }
  stagePrompt(prompt: string, target?: "main", options?: { readonly dismissRightPane?: boolean }): void {
    const entry: StagedPrompt = { kind: "prompt", text: prompt.trim(), dismissRightPane: options?.dismissRightPane };
    if (!entry.text || this.lifetime.signal.aborted) return;
    if (target === "main") {
      // The first slot has no conversation ID until Home loads. Keep its
      // prompts separate from the remembered side tab across failed reads.
      this.queueComposerEntry(mainPromptTarget, entry);
      this.flushMainPrompts();
      return;
    }
    this.stageComposerEntry(entry);
  }

  private flushMainPrompts(): void {
    const pending = this.stagedPrompts.get(mainPromptTarget);
    if (!pending || !this.state.homeReady || this.lifetime.signal.aborted) return;
    const mainId = this.state.agent?.mainRouterConversationId || "";
    this.selectTab(mainId || setupTabId);
    if (this.tabs.store.activeTabId !== mainId || this.state.selectedRouterConversationId !== mainId) return;
    this.stagedPrompts.delete(mainPromptTarget);
    for (const entry of pending) this.stageComposerEntry(entry);
  }

  private queueComposerEntry(id: PromptTarget, entry: StagedPrompt): void {
    const staged = this.stagedPrompts.get(id) ?? [];
    if (!staged.some(item => item.kind === entry.kind && item.text === entry.text)) {
      this.stagedPrompts.set(id, [...staged, entry]);
    }
  }

  stageMention(markdown: string, options?: { readonly dismissRightPane?: boolean }): void {
    this.stageComposerEntry({ kind: "mention", text: markdown.trim(), dismissRightPane: options?.dismissRightPane });
  }

  canInsertMessageQuote(): boolean {
    if (this.lifetime.signal.aborted) return false;
    if (!this.localDraft) {
      if (this.state.pendingInitialDraft) return false;
      if (this.thread) return !this.thread.store.thread.readOnlyReason && threadAcceptsInput(this.thread.store.thread.status);
    }
    return !this.state.command && !this.pendingSend && !this.localDraft?.pending;
  }

  insertMessageQuote(payload: MessageQuotePayload, options?: { readonly label?: string }): boolean {
    if (!this.canInsertMessageQuote()) return false;
    if (!this.localDraft && this.thread) {
      // ThreadService queues an inline insert that focuses DraftInputRich at the insertion
      // caret without bumping rightPaneDismissRevision (keeping the PR drawer open) or
      // calling thread.focusComposer() (which would force a mid-text caret to the end).
      return this.thread.insertMessageQuote(payload, options);
    }
    if (this.localDraft) {
      const slot = this.localDraftSlot(this.tabs.store.activeTabId);
      if (countMessageQuoteMentions(slot.store.text) >= MESSAGE_QUOTE_MAX_COUNT) {
        toast.error(t("agent.errors.maxQuotesExceeded"));
        return false;
      }
      const id = crypto.randomUUID();
      slot.insertMessageQuote(id, payload, { persist: true });
      const chipLabel = options?.label?.replace(/\s+/gu, " ").trim() || messageQuoteLabel(payload.text);
      const placeholder = createMessageQuotePlaceholder(id, chipLabel).trim();
      this.stageComposerEntry({
        kind: "mention",
        text: placeholder,
        dismissRightPane: false,
      });
      return true;
    }
    const staged = this.stagedPrompts.get(this.state.selectedRouterConversationId || this.initialExplicitRouterId || this.tabs.store.activeTabId) ?? [];
    const waiting = !this.state.homeReady || Boolean(this.state.selectedRouterConversationId);
    const text = waiting ? staged.map((item) => item.text).join(" ") : this.draft.store.text;
    if (countMessageQuoteMentions(text) >= MESSAGE_QUOTE_MAX_COUNT) {
      toast.error(t("agent.errors.maxQuotesExceeded"));
      return false;
    }
    this.stageComposerEntry({
      kind: "mention",
      text: createMessageQuoteMention(payload, undefined, options?.label).trim(),
      dismissRightPane: false,
    });
    return true;
  }

  private stageComposerEntry(entry: StagedPrompt): void {
    const { kind, text } = entry;
    const localDraft = this.localDraft;
    if (!text || this.state.command || this.pendingSend || localDraft?.pending) return;
    const thread = this.thread;
    if (!localDraft && !thread && (!this.state.homeReady || this.state.selectedRouterConversationId)) {
      const id = this.state.selectedRouterConversationId || this.initialExplicitRouterId || this.tabs.store.activeTabId;
      this.queueComposerEntry(id, entry);
      return;
    }
    const current = localDraft
      ? this.localDraftSlot(this.tabs.store.activeTabId).store.text
      : thread?.store.text ??
        (this.state.pendingInitialDraft ? this.setupDraft.store.text : this.draft.store.text);
    const next = appendPrompt(current, entry);
    if (next !== current) {
      if (kind === "mention" && !localDraft && thread) thread.insertComposerMention(next.slice(current.length));
      else this.changeText(next);
    }
    if (entry.dismissRightPane === false) this.bumpComposerFocus({ dismissRightPane: false });
    else this.focusComposer();
  }

  private applyStagedPrompt(id: string, thread: ThreadService): void {
    if (thread.store.thread.readOnlyReason || this.pendingSend) return;
    const staged = this.stagedPrompts.get(id);
    if (!staged) return;
    this.stagedPrompts.delete(id);
    const next = staged.reduce(appendPrompt, thread.store.text);
    if (next !== thread.store.text) thread.changeText(next);
    thread.focusComposer();
  }

  load(): Promise<void> {
    if (this.loaded) return this.loading ?? Promise.resolve();
    return this.refresh();
  }
  refresh(): Promise<void> {
    this.loaded = true;
    void this.refreshPendingItems();
    return this.requestRead("current");
  }
  private requestRead(resource: RouterResource, snapshot?: Assistant, background = false): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    this.pendingReads.add(resource);
    if (!background) {
      this.pendingReadForeground = true;
      this.resetBackgroundReadPacing();
    }
    this.loading ??= this.drainReads(snapshot);
    return this.loading;
  }
  private resetBackgroundReadPacing(): void {
    this.backgroundReads.reset();
    clearTimeout(this.backgroundReadTimer);
    this.backgroundReadTimer = undefined;
  }
  private requestBackgroundRepliesRefresh(routerConversationId: string): void {
    if (!routerConversationId || this.lifetime.signal.aborted) return;
    this.pendingBackgroundReplyIds.add(routerConversationId);
    this.loading ??= this.drainReads();
  }
  private queueAllBackgroundRepliesRefresh(): void {
    for (const id of this.routerContexts.keys()) {
      if (id !== this.routerId) this.pendingBackgroundReplyIds.add(id);
    }
  }
  private resumeBackgroundReads(): void {
    if ((this.pendingReads.size || this.pendingBackgroundReplyIds.size) && !this.lifetime.signal.aborted) {
      this.loading ??= this.drainReads();
    }
  }
  /**
   * Whether a background pass may run now. Otherwise the queued resources wait for the spacing
   * timer, the tab becoming visible, or the next user-requested read.
   */
  private startBackgroundPass(): boolean {
    if (documentHidden()) return false;
    const now = Date.now();
    const delay = this.backgroundReads.delay(now);
    if (delay === 0) {
      this.backgroundReads.started(now);
      return true;
    }
    if (delay !== Number.POSITIVE_INFINITY && this.backgroundReadTimer === undefined) {
      this.backgroundReadTimer = setTimeout(() => {
        this.backgroundReadTimer = undefined;
        this.resumeBackgroundReads();
      }, delay);
    }
    return false;
  }
  // A change arriving during an HTTP read gets another pass after that read.
  // Serializing these passes also prevents a slow old reply list replacing a newer one.
  private async drainReads(snapshot?: Assistant): Promise<void> {
    try {
      while ((this.pendingReads.size || this.pendingBackgroundReplyIds.size) && !this.lifetime.signal.aborted) {
        // Coalesce multiple background hints queued in the same turn/microtask
        // (e.g. handoffs + summaries on Run completion) into a single read pass.
        if (!snapshot && !this.pendingReadForeground) {
          await Promise.resolve();
          if ((!this.pendingReads.size && !this.pendingBackgroundReplyIds.size) || this.lifetime.signal.aborted) break;
          if (!this.pendingReadForeground && !this.startBackgroundPass()) break;
        }
        const resources = this.pendingReads;
        const foreground = this.pendingReadForeground;
        const backgroundReplyIds = [...this.pendingBackgroundReplyIds];
        this.pendingReads = new Set();
        this.pendingReadForeground = false;
        this.pendingBackgroundReplyIds.clear();
        if (resources.size) {
          await this.read(resources, snapshot, foreground);
          this.flushMainPrompts();
        }
        if (backgroundReplyIds.length && !this.lifetime.signal.aborted) {
          await Promise.all(
            backgroundReplyIds.map((id) =>
              id !== this.routerId && this.routerContexts.has(id)
                ? this.readReplies(id, this.lifetime.signal).catch(() => {})
                : Promise.resolve(),
            ),
          );
        }
        snapshot = undefined;
      }
    } finally {
      this.loading = null;
    }
  }

  async loadMoreRouters(): Promise<void> {
    const after = this.state.agent?.routersNextAfter;
    if (!after || this.state.loadingMoreRouters) return;
    this.state.loadingMoreRouters = true;
    this.routerPages++;
    try {
      await this.requestRead("summaries");
    } finally {
      if (this.state.agent?.routersNextAfter === after) this.routerPages--;
      this.state.loadingMoreRouters = false;
    }
  }
  private async visibleRouters(
    agent: Assistant,
    signal: AbortSignal,
    explicitRouterId = "",
    unavailableRouterId = "",
  ): Promise<Assistant> {
    if (!agent.routersNextAfter) return agent;
    const routers = new Map(agent.routers.map(router => [router.routerConversationId, router]));
    let after = agent.routersNextAfter;
    for (let page = 1; after && page < this.routerPages; page++) {
      const next = await this.api.listActiveRouters(after, routerPageSize, signal);
      for (const router of next.routers) routers.set(router.routerConversationId, router);
      after = next.nextAfter;
    }
    // A just-created, URL-targeted, or restored tab can be beyond the pages the user has opened.
    const selected = explicitRouterId || (!this.localDraft ? this.tabs.store.activeTabId : "");
    if (after && selected && selected !== unavailableRouterId && !routers.has(selected)) {
      try {
        routers.set(selected, await this.api.activeRouter(selected, signal));
      } catch (error) {
        if (!(error instanceof DokodServerError && (error.reason === "NOT_FOUND" || error.reason === "PERMISSION_DENIED"))) {
          throw error;
        }
      }
    }
    return { ...agent, routers: [...routers.values()], routersNextAfter: after };
  }

  /** `partial`: only the first Router page is known; unlisted tabs and Thread state stay until the full list arrives. */
  private reconcileRouters(agent: Assistant, preferredFallbackId?: string, partial = false): void {
    this.tabs.reconcile(agent.routers, agent.mainRouterConversationId, preferredFallbackId, { keepUnlisted: partial });
    if (!partial) this.reconcileThreads(agent);
    this.syncTabPendingIndicators();
  }
  /** Keeps per-Thread state only for active Routers (1:1 ID). */
  private reconcileThreads(agent: Assistant): void {
    const threadIds = agent.routers.map(router => router.routerConversationId);
    this.threads.reconcileRouters(threadIds);
    const active = new Set(threadIds);
    for (const id of [...this.routerContexts.keys()]) {
      if (!active.has(id)) {
        this.draftRegistry.clearSlot(threadDraftKey(id), { clearPersisted: true });
        this.evictRouterContext(id, true);
      }
    }
    this.trimRouterContexts();
  }
  private async refreshRouterSummaries(signal: AbortSignal, revision: number): Promise<void> {
    const profileVersion = this.routerProfile?.captureVersion();
    const latest = await this.visibleRouters(await this.api.get(signal), signal);
    if (signal.aborted || revision !== this.routerListRevision || !this.state.agent) return;
    const synced = this.syncRouterProfileStore(latest, profileVersion);
    this.reconcileRouters(synced);
    this.state.agent = {
      ...this.state.agent,
      routers: synced.routers,
      routersNextAfter: synced.routersNextAfter,
      mainRouterConversationId: synced.mainRouterConversationId,
      setupAvailable: synced.setupAvailable,
      setupState: synced.setupState,
      routerProfile: synced.routerProfile,
      routerProfileState: synced.routerProfileState,
      pendingReports: synced.pendingReports,
    };
    if (!this.localDraft && (this.tabs.store.activeTabId !== this.routerId ||
        (this.routerId && !hasActiveRouter(latest, this.routerId)))) this.pendingReads.add("current");
  }
  private effectiveAccountProfile(agent: Assistant | null = this.state.agent): {
    readonly profile: AssistantRouterProfile | null;
    readonly profileState: AssistantRouterProfileStatus;
  } {
    if (this.routerProfile?.store.phase === "ready") {
      const profile = this.routerProfile.store.profile;
      const profileState =
        this.routerProfile.store.profileState ?? (profile ? "configured" : "uninitialized");
      return {
        profile: profileState === "cleared" ? null : profile,
        profileState,
      };
    }
    const profile = agent?.routerProfile ?? null;
    const profileState: AssistantRouterProfileStatus =
      agent?.routerProfileState ?? (profile ? "configured" : "uninitialized");
    return {
      profile: profileState === "cleared" ? null : profile,
      profileState,
    };
  }
  private syncRouterProfileStore(agent: Assistant, capturedVersion?: number): Assistant {
    if (!this.routerProfile) return agent;
    const status: AssistantRouterProfileStatus =
      agent.routerProfileState ?? (agent.routerProfile ? "configured" : "uninitialized");
    const applied = this.routerProfile.syncFromAssistant(
      agent.routerProfile ?? null,
      status,
      capturedVersion,
    );
    if (!applied && this.routerProfile.store.phase === "ready") {
      const { profile, profileState } = this.effectiveAccountProfile(agent);
      return { ...agent, routerProfile: profile, routerProfileState: profileState };
    }
    return agent;
  }
  private async read(resources: ReadonlySet<RouterResource>, snapshot?: Assistant, foreground = true): Promise<void> {
    const signal = AbortSignal.any([this.lifetime.signal, this.selectionRead.signal]);
    const revision = this.routerListRevision;
    let resumedRepliesAbort: AbortController | undefined;
    try {
      if (resources.has("summaries") && !resources.has("current") && !resources.has("queue") && this.state.agent) {
        const otherResources = new Set(resources);
        otherResources.delete("summaries");
        const [summaries] = await Promise.allSettled([
          this.refreshRouterSummaries(signal, revision),
          otherResources.size && !this.localDraft
            ? this.read(otherResources, snapshot, foreground)
            : undefined,
        ]);
        if (summaries.status === "rejected") throw summaries.reason;
        return;
      }
      let attachedInPass = false;
      let dirtyCurrent = false;
      const resumeEligible =
        resources.has("resume") &&
        !resources.has("current") &&
        !resources.has("queue") &&
        Boolean(this.routerId) &&
        Boolean(this.state.agent) &&
        !this.state.error &&
        !this.localDraft &&
        this.tabs.store.activeTabId === this.routerId &&
        this.routerContexts.has(this.routerId);
      if (resumeEligible) {
        const targetId = this.routerId;
        const cached = this.routerContexts.get(targetId)!;
        if (!hasActiveRouter(this.state.agent, targetId)) cached.dirtyResources.add("current");
        else if (!this.resources || this.resources.thread.store.thread.id !== targetId) {
          const next = await this.threads.observe(
            targetId,
            targetId,
            signal,
            undefined,
            undefined,
            this.routerConversationReader(targetId),
          );
          if (signal.aborted || revision !== this.routerListRevision || this.routerId !== targetId) {
            next.dispose();
            return;
          }
          this.resources?.dispose();
          this.resources = next;
          attachedInPass = true;
          const resourcesChanged =
            cached.thread !== next.thread || cached.settings !== next.settings;
          this.touchRouterContext(targetId, next.thread, next.settings, next);
          if (resourcesChanged) {
            this.state.routerThreadRevision++;
          }
          this.observeThreadRuns(next, targetId, cached.observedRunIds);
          this.applyStagedPrompt(targetId, next.thread);
        }
        // Switching tabs aborts this read. Consume the invalidations only after
        // the selected project finishes its targeted or full refresh.
        const dirty = cached.dirtyResources;
        // A queued input also changes the Router summary.
        if (!dirty.has("current") && !dirty.has("queue")) {
          void this.refreshRouterHandoffs(targetId, dirty.has("handoffs") ? this.loadedHandoffScope(targetId) : undefined);
          await Promise.all([
            attachedInPass ? this.resources?.initialRead() : this.resources?.thread.refresh(),
            dirty.has("replies") || resources.has("replies")
              ? this.refreshReplies(targetId, signal)
              : undefined,
          ]);
          if (!signal.aborted) {
            dirty.clear();
            this.flushPendingRouterLocate(this.resources?.thread);
            this.captureConfirmedPreviewLease(targetId, targetId);
            this.persistLastScreenPreview();
          }
          return;
        }
        dirtyCurrent = true;
      }
      if (resources.size === 1 && resources.has("handoffs")) {
        void this.refreshRouterHandoffs(this.routerId);
        return;
      }
      const full = resources.has("current") || dirtyCurrent || !this.routerId || !this.state.agent || !!this.state.error;
      if (!full && !resources.has("queue")) {
        void this.refreshRouterHandoffs(this.routerId, this.liveHandoffScope(this.routerId));
        await this.refreshReplies(this.routerId, signal);
        return;
      }
      const explicitUrlId = !this.state.homeReady && !this.routerId ? this.initialExplicitRouterId : "";
      const savedInitialTabId =
        !this.state.homeReady && !this.routerId && !this.localDraft
          ? this.tabs.store.activeTabId
          : "";
      const requestedId =
        explicitUrlId ||
        this.state.selectedRouterConversationId ||
        (savedInitialTabId && !this.tabs.isLikelyMain(savedInitialTabId) ? savedInitialTabId : "");
      // A dialogue the workbench already prefetched for the selected Router's
      // current Thread opens without the home read; the conversation's
      // earlier Threads are read alongside.
      const requestedThreadId = hasActiveRouter(this.state.agent, requestedId) ? requestedId : "";
      // On a cached tab, read published replies alongside the project list.
      // Capture failures immediately, even if reconciliation selects another Router.
      if (dirtyCurrent && requestedThreadId) resumedRepliesAbort = new AbortController();
      const resumedReplies = resumedRepliesAbort
        ? Promise.allSettled([
            this.refreshReplies(requestedThreadId, AbortSignal.any([signal, resumedRepliesAbort.signal])),
          ])
        : undefined;
      const canUsePrefetchedDialogue = Boolean(
        !snapshot &&
        !this.routerId &&
        !this.localDraft &&
        requestedThreadId &&
        this.state.agent &&
        !this.state.error &&
        this.threads.hasPrefetchedDialogue?.(requestedThreadId),
      );
      const useHomeBootstrap =
        full &&
        !snapshot &&
        !canUsePrefetchedDialogue &&
        !this.routerId &&
        (!this.localDraft || Boolean(explicitUrlId)) &&
        !!this.api.home;
      const profileVersion = this.routerProfile?.captureVersion();
      const homeSeq = useHomeBootstrap && requestedId ? this.nextRepliesReadSeq(requestedId) : undefined;
      const homeMatterSeq = useHomeBootstrap ? this.nextMatterAttributionSeq() : undefined;
      const homeResult = useHomeBootstrap
        ? await this.readHome(requestedId, signal, revision)
        : { home: null, fellBackToMain: false, targetPermanentlyUnavailable: false };
      if (signal.aborted || revision !== this.routerListRevision) return;
      if (useHomeBootstrap && this.resources) attachedInPass = true;
      let home = homeResult.home;
      let routersPartial = false;
      let agent: Assistant;
      if (canUsePrefetchedDialogue) {
        agent = this.state.agent!;
      } else {
        const firstPage = home ? home.assistant : (snapshot ?? await this.api.get(signal));
        const unavailableId = homeResult.targetPermanentlyUnavailable ? requestedId : "";
        // Cold boot: the current tab is usable as soon as its Router is in the first
        // page. Further pages only feed the other tabs, so they load in the background
        // (a follow-up "summaries" read) instead of holding the read-only preview.
        const selectedTab = explicitUrlId || (!this.localDraft ? this.tabs.store.activeTabId : "");
        routersPartial =
          !this.state.homeReady &&
          Boolean(firstPage.routersNextAfter) &&
          this.routerPages > 1 &&
          (!selectedTab ||
            selectedTab === unavailableId ||
            firstPage.routers.some((router) => router.routerConversationId === selectedTab));
        agent = routersPartial
          ? firstPage
          : await this.visibleRouters(
              firstPage,
              signal,
              homeResult.targetPermanentlyUnavailable ? "" : explicitUrlId,
              unavailableId,
            );
      }
      if (signal.aborted || revision !== this.routerListRevision) return;
      const previewRouterId = this.lastScreenPreview?.store.preview?.routerConversationId;
      if (
        !routersPartial &&
        previewRouterId &&
        !agent.routers.some((router) => router.routerConversationId === previewRouterId)
      ) {
        this.lastScreenPreview?.dismissForLostAccess();
      }
      const fallbackTargetId = homeResult.fellBackToMain
        ? (home?.routerConversation?.id || agent.mainRouterConversationId)
        : undefined;
      const initialPendingId = explicitUrlId || savedInitialTabId;
      this.reconcileRouters(agent, fallbackTargetId, routersPartial);
      if (homeResult.fellBackToMain) {
        if (explicitUrlId) {
          this.initialExplicitRouterId = "";
        }
        const resolvedFallback =
          fallbackTargetId && agent.routers.some((router) => router.routerConversationId === fallbackTargetId)
            ? fallbackTargetId
            : agent.mainRouterConversationId;
        if (resolvedFallback && this.tabs.store.activeTabId !== resolvedFallback) {
          this.tabs.select(resolvedFallback);
        }
      } else if (explicitUrlId) {
        if (agent.routers.some((router) => router.routerConversationId === explicitUrlId)) {
          this.tabs.select(explicitUrlId);
        }
        // Only clear the explicit boot target once it has been confirmed
        // accessible (selected above) or permanently absent from visibleRouters.
        this.initialExplicitRouterId = "";
      }
      const selectedId = this.localDraft ? "" : this.tabs.store.activeTabId;
      if (selectedId !== requestedThreadId) resumedRepliesAbort?.abort();
      // Transfer the cold-start entries before observing the resolved tab, so a
      // retry or another selection during observe cannot strand them on a lost tab.
      if (!this.state.homeReady && initialPendingId !== selectedId &&
          (homeResult.fellBackToMain || !initialPendingId || !hasActiveRouter(agent, initialPendingId))) {
        const pending = this.stagedPrompts.get(initialPendingId);
        if (pending) {
          this.stagedPrompts.delete(initialPendingId);
          this.stagedPrompts.set(selectedId, [...pending, ...(this.stagedPrompts.get(selectedId) ?? [])]);
        }
      }
      this.state.selectedRouterConversationId = selectedId;
      if (home && selectedId !== home.routerConversation?.id) home = null;
      const threadId = hasActiveRouter(agent, selectedId) ? selectedId : "";
      const changedThread = selectedId !== this.routerId || threadId !== this.state.currentRouterThreadId || (Boolean(selectedId) && !this.resources);
      if (!full && !changedThread && this.state.agent) {
        const synced = canUsePrefetchedDialogue
          ? agent
          : this.syncRouterProfileStore(agent, profileVersion);
        this.state.agent = {
          ...this.state.agent,
          routers: synced.routers,
          routersNextAfter: synced.routersNextAfter,
          mainRouterConversationId: synced.mainRouterConversationId,
          setupAvailable: synced.setupAvailable,
          setupState: synced.setupState,
          routerProfile: synced.routerProfile,
          routerProfileState: synced.routerProfileState,
          pendingReports: synced.pendingReports,
        };
        void this.refreshRouterHandoffs(this.routerId, this.liveHandoffScope(this.routerId));
        if (resources.has("replies")) await this.refreshReplies(this.routerId, signal);
        if (this.resources) {
          this.flushPromotedSlotToThread(this.routerId, this.resources.thread);
          this.flushSetupDraftToMain(this.resources.thread, this.routerId, this.state.agent);
        }
        return;
      }
      if (changedThread || (attachedInPass && home)) {
        const opening = home?.conversation?.thread?.id === threadId ? home.conversation : null;
        const next = !changedThread ? this.resources : threadId
          ? await this.threads.observe(
              threadId,
              selectedId,
              signal,
              opening,
              undefined,
              this.routerConversationReader(selectedId),
            )
          : null;
        if (signal.aborted || revision !== this.routerListRevision) {
          next?.dispose();
          return;
        }
        if (changedThread) {
          this.attachRouter(selectedId, threadId, next);
          attachedInPass = Boolean(next);
        }
        if (selectedId) {
          const existingView = this.state.routerViews[selectedId];
          // Runs may already have published replies while Home was in flight.
          const seq = home && selectedId === requestedId ? homeSeq : undefined;
          const keepNewer = seq !== undefined && !this.canApplyRepliesRead(selectedId, seq);
          const nextReplies = home
            ? unique([...home.replies, ...(keepNewer ? existingView?.replies ?? [] : [])], selectedId)
            : (existingView?.replies ?? []);
          const nextToolSettledRunIds = home
            ? mergeToolSettledRunIds(home.toolSettledRunIds, [], keepNewer ? existingView?.toolSettledRunIds : [])
            : [...(existingView?.toolSettledRunIds ?? [])];
          const nextSuppressedNativeReplyRunIds = home
            ? mergeToolSettledRunIds(home.suppressedNativeReplyRunIds, [], keepNewer ? existingView?.suppressedNativeReplyRunIds : [])
            : [...(existingView?.suppressedNativeReplyRunIds ?? [])];
          const nextDispatchReceiptRunIds = home
            ? mergeToolSettledRunIds(home.dispatchReceiptRunIds, [], keepNewer ? existingView?.dispatchReceiptRunIds : [])
            : [...(existingView?.dispatchReceiptRunIds ?? [])];
          if (home && !keepNewer) {
            this.recordRepliesRefresh(selectedId, seq ?? this.nextRepliesReadSeq(selectedId));
          }
          const nextGuests = home
            ? [...home.guestConversations].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
            : (existingView?.guestConversations ?? []);
          this.writeRouterView(selectedId, {
            replies: nextReplies,
            toolSettledRunIds: nextToolSettledRunIds,
            suppressedNativeReplyRunIds: nextSuppressedNativeReplyRunIds,
            dispatchReceiptRunIds: nextDispatchReceiptRunIds,
            focusedMatterByInputId: {
              ...freeInputs(home?.conversation?.messages),
              ...existingView?.focusedMatterByInputId,
              ...home?.focusedMatterByInputId,
            },
            matterAttribution: this.applyMatterAttribution(selectedId, existingView?.matterAttribution, home, {
              seq: homeMatterSeq ?? this.nextMatterAttributionSeq(),
            }),
            guestConversations: nextGuests,
            ...(home?.missingReferences !== undefined
              ? { missingReferences: [...home.missingReferences] }
              : {}),
            referenceHydrationErrors: {},
          });
          this.handoffs.select(selectedId);
        } else {
          this.state.replies = [];
          this.state.toolSettledRunIds = [];
          this.state.suppressedNativeReplyRunIds = [];
          this.state.dispatchReceiptRunIds = [];
          this.state.focusedMatterByInputId = {};
          this.state.matterAttribution = EMPTY_MATTER_ATTRIBUTION;
          this.state.guestConversations = [];
          this.handoffs.select("");
        }
        if (next) {
          this.applyStagedPrompt(selectedId, next.thread);
          this.flushPromotedSlotToThread(selectedId, next.thread);
        }
        this.flushPendingRouterLocate(next?.thread);
        // Carry over any follow-up draft staged in router-setup once the main Router
        // Thread is mounted and ready, even if the user briefly visited another tab
        // while setup finished.
        if (next) {
          this.flushSetupDraftToMain(next.thread, selectedId, agent);
        }
      }
      if (signal.aborted) return;
      const previous = this.state.agent;
      if (!canUsePrefetchedDialogue) {
        agent = this.syncRouterProfileStore(agent, profileVersion);
      }
      this.state.agent = agent;
      if (home && selectedId) {
        this.noteStaleMatterRead(
          selectedId,
          homeMatterSeq,
          Boolean(
            home.conversation?.messages?.length ||
              home.conversation?.runs?.length ||
              home.handoffs.length ||
              home.runLinks.length ||
              home.replies.length,
          ),
        );
      }
      if (this.matterAttributionDirty) {
        this.scheduleMatterAttributionRefresh();
      }
      this.trimRouterContexts();
      this.reconcileConnectingBindings(agent.bindings);
      this.state.homeReady = true;
      this.state.phase = "ready";
      this.state.error = "";
      this.draftRegistry.setPreuploadEnabled(ROUTER_SETUP_DRAFT_KEY, !this.writeAuthorizationRevoked);
      this.carryBootstrapDraft(selectedId);
      if (routersPartial) this.pendingReads.add("summaries");
      this.lastScreenPreview?.markAuthoritativeReady({
        threadId: this.state.currentRouterThreadId,
        routerConversationId: this.state.selectedRouterConversationId,
      });
      this.restoreDraft();
      if (!selectedId && !this.localDraft && !this.pendingSend) {
        const pending = this.stagedPrompts.get("");
        this.stagedPrompts.delete("");
        for (const entry of pending ?? []) this.stageComposerEntry(entry);
      }
      this.scheduleAdjacentTabsWarmup();
      if (this.localDraft) {
        await this.restoreSignedOutDraft(selectedId, signal);
        return;
      }
      if (this.thread) {
        await this.restoreSignedOutDraft(selectedId, signal);
      }
      if (home && selectedId) {
        this.seedRouterHandoffs(selectedId, home);
        this.readMissingHandoffs(selectedId);
        await Promise.all([
          changedThread || attachedInPass ? this.resources?.initialRead() : this.resources?.thread.refresh(),
          this.readDraftProfile(agent, previous),
        ]);
      } else {
        const reuseReplies = resumedReplies && selectedId === requestedThreadId;
        void this.refreshRouterHandoffs(selectedId, this.loadedHandoffScope(selectedId));
        await Promise.all([
          changedThread || attachedInPass ? this.resources?.initialRead() : this.resources?.thread.refresh(),
          this.readDraftProfile(agent, previous),
          selectedId && !reuseReplies ? this.refreshReplies(selectedId, signal) : undefined,
        ]);
        if (reuseReplies) {
          const [result] = await resumedReplies;
          resumedRepliesAbort = undefined;
          if (result.status === "rejected") throw result.reason;
        }
      }
      if (!signal.aborted) {
        await this.restoreSignedOutDraft(selectedId, signal);
        if (selectedId && threadId) {
          this.routerContexts.get(selectedId)?.dirtyResources.clear();
          this.captureConfirmedPreviewLease(selectedId, threadId);
        }
        this.persistLastScreenPreview();
      }
    } catch (error) {
      if (signal.aborted || revision !== this.routerListRevision) return;
      const authOrAccessError =
        error instanceof DokodServerError &&
        (error.reason === "UNAUTHENTICATED" || error.reason === "PERMISSION_DENIED");
      if (authOrAccessError) {
        this.writeAuthorizationRevoked = true;
        this.bootPreviewOwnerId = "";
        this.draftRegistry.clearSlot(BOOT_PREVIEW_DRAFT_KEY);
        this.draftRegistry.setPreuploadEnabled(ROUTER_SETUP_DRAFT_KEY, false);
        this.confirmedPreviewLeases.clear();
        this.lastScreenPreview?.markAuthoritativeFailed({ authOrAccessError: true });
      }
      if (error instanceof DokodServerError && error.reason === "UNAUTHENTICATED") {
        this.state.error = message(error);
        this.state.phase = "signed_out";
      } else if (!this.state.homeReady || !this.state.agent) {
        this.lastScreenPreview?.markAuthoritativeFailed({ authOrAccessError });
        this.state.error = message(error);
        this.state.phase = "failed";
        this.bootPreviewOwnerId = "";
        this.draftRegistry.clearSlot(BOOT_PREVIEW_DRAFT_KEY);
      } else if (foreground) {
        this.state.error = message(error);
      }
    } finally {
      resumedRepliesAbort?.abort();
    }
  }

  private attachRouter(selectedId: string, threadId: string, next: ThreadResources | null): void {
    const previousId = this.routerId;
    const previous = this.resources;
    if (previous && previousId) {
      const prevCached = this.routerContexts.get(previousId);
      if (prevCached && prevCached.activeResources === previous) {
        prevCached.activeResources = null;
      }
    }
    this.resources = next;
    if (next && selectedId) {
      this.touchRouterContext(selectedId, next.thread, next.settings, next);
    }
    this.routerId = selectedId;
    this.state.currentRouterThreadId = next ? threadId : "";
    this.state.routerThreadRevision++;
    this.closeGuestHistory();
    previous?.dispose();
    this.observeThreadRuns(next, selectedId, this.routerContexts.get(selectedId)?.observedRunIds);
  }

  private async readHome(
    routerConversationId: string,
    signal: AbortSignal,
    revision: number,
  ): Promise<{
    readonly home: AssistantHomePayload | null;
    readonly fellBackToMain: boolean;
    readonly targetPermanentlyUnavailable: boolean;
  }> {
    // The serial read queue must advance on selection change even if the
    // transport continues reading the abandoned response body.
    const request = raceWithAbort(this.api.home!(signal, routerConversationId || undefined), signal);
    // Only an already known, selected project can open ahead of Home. Cold
    // boot and deep links still need Home to establish the accessible target.
    const pending = this.state.homeReady && !this.state.error &&
      hasActiveRouter(this.state.agent, routerConversationId)
      ? this.threads.pendingDialogue?.(routerConversationId)
      : undefined;
    if (pending) {
      const current = () => !signal.aborted && revision === this.routerListRevision &&
        this.tabs.store.activeTabId === routerConversationId;
      const opening = await Promise.race([pending, request.then(() => null, () => null)]);
      if (opening?.thread.id === routerConversationId && current()) {
        const next = await this.threads.observe(
          routerConversationId,
          routerConversationId,
          signal,
          opening,
          undefined,
          this.routerConversationReader(routerConversationId),
        );
        if (!current()) {
          next.dispose();
        } else {
          this.attachRouter(routerConversationId, routerConversationId, next);
          // If we leave before Home seeds the view, resume must still fetch
          // summaries, handoffs, replies and guests for this retained Thread.
          this.routerContexts.get(routerConversationId)!.dirtyResources.add("current");
        }
      }
    }
    try {
      const home = await request;
      return { home, fellBackToMain: false, targetPermanentlyUnavailable: false };
    } catch (error) {
      if (signal.aborted || revision !== this.routerListRevision) throw error;
      if (routerConversationId && error instanceof DokodServerError &&
          (error.reason === "NOT_FOUND" || error.reason === "PERMISSION_DENIED" || error.reason === "UNAUTHENTICATED")) {
        if (this.routerId === routerConversationId) {
          this.deactivateCurrentRouter();
          this.evictRouterContext(routerConversationId, true);
        }
        if (error.reason === "UNAUTHENTICATED") throw error;
        this.lastScreenPreview?.dismissForLostAccess();
        const fallbackHome = await raceWithAbort(this.api.home!(signal), signal).catch(() => null);
        return { home: fallbackHome, fellBackToMain: true, targetPermanentlyUnavailable: true };
      }
      throw error;
    }
  }

  previewImages(routerConversationId: string, threadId: string) {
    return livePreviewImages(this.account.id, routerConversationId, threadId);
  }

  private previewLeaseKey(routerConversationId: string, threadId: string): string {
    return `${routerConversationId}:${threadId}`;
  }

  private captureConfirmedPreviewLease(routerConversationId: string, threadId: string): void {
    if (
      this.lifetime.signal.aborted ||
      this.writeAuthorizationRevoked ||
      !routerConversationId ||
      !threadId
    ) {
      return;
    }
    const lease = captureAssistantPreviewWriteLease(this.account.id);
    if (lease) {
      this.confirmedPreviewLeases.set(this.previewLeaseKey(routerConversationId, threadId), lease);
    }
  }

  private persistLastScreenPreview(omitChoices = false): void {
    if (
      this.lifetime.signal.aborted ||
      this.writeAuthorizationRevoked ||
      !this.state.homeReady ||
      this.state.phase !== "ready" ||
      this.localDraft
    ) {
      return;
    }
    const routerId = this.routerId;
    const resources = this.resources;
    const agent = this.state.agent;
    if (!routerId || !resources || !agent) {
      if (agent && !this.localDraft && !routerId) {
        void clearAccountAssistantLastScreenPreview(this.account.id);
      }
      return;
    }
    const threadState = resources.thread.store;
    if (threadState.phase !== "ready" || threadState.historyFocus) {
      return;
    }
    const router = agent.routers.find((item) => item.routerConversationId === routerId);
    if (!router || router.routerConversationId !== threadState.thread.id) {
      return;
    }
    const writeLease = this.confirmedPreviewLeases.get(
      this.previewLeaseKey(routerId, threadState.thread.id),
    );
    if (!writeLease) {
      return;
    }
    const view = this.state.routerViews[routerId];
    const replies = view?.replies ?? this.state.replies;
    const publishedReplies = replies.filter(isPublishedChannelReply);
    const suppressedNativeReplyRunIds = view?.suppressedNativeReplyRunIds ?? this.state.suppressedNativeReplyRunIds ?? [];
    const runs =
      threadState.conversationRuns.length > 0 ? threadState.conversationRuns : threadState.runs;
    const messages =
      publishedReplies.length > 0 || suppressedNativeReplyRunIds.length > 0
        ? projectPublishedReplies(
            threadState.messages,
            runs,
            publishedReplies,
            suppressedNativeReplyRunIds,
          ).messages
        : threadState.messages;
    const hasPotentialChoices = !omitChoices && messages.some((item) => {
      if (
        item.role !== "assistant" ||
        item.bodyTruncated ||
        item.status === "running" ||
        item.semantics?.memorySync ||
        isAssistantCommentary(item)
      ) {
        return false;
      }
      const text = conversationMessageText(item) ?? "";
      return (text.includes("```") || text.includes("~~~")) && /choices/i.test(text);
    });
    let dismissedChoiceMessageIds: ReadonlySet<string> | undefined;
    if (hasPotentialChoices) {
      if (!this.resolveDismissedChoiceIds) {
        if (!this.loadingDismissedChoiceIds) {
          this.loadingDismissedChoiceIds = true;
          void retryDynamicImport(loadInlineChoiceDismissal).then(
            ({ resolvePreviewChoiceDismissals }) => {
              this.resolveDismissedChoiceIds = resolvePreviewChoiceDismissals;
              this.loadingDismissedChoiceIds = false;
              if (!this.lifetime.signal.aborted) this.persistLastScreenPreview();
            },
            () => {
              this.loadingDismissedChoiceIds = false;
              // Recheck the current thread and write lease. A missing chunk must not freeze the body.
              this.persistLastScreenPreview(true);
            },
          );
        }
        return;
      }
      const workDispatches = conversationDispatches(view?.handoffs ?? this.handoffs.store.handoffs, routerId);
      const runLinks = view?.runLinks ?? this.handoffs.store.runLinks;
      const taskStatuses = new Map<string, string>();
      const linkedReplies = replies.filter(reply => reply.runId && (reply.taskThreadId || reply.handoffId));
      if (runLinks.length || workDispatches.length || linkedReplies.length) {
        const directory = this.workbench?.computers.store.directory;
        const computerIds = directory?.synced ? new Set(directory.computers.map(computer => computer.computerId)) : null;
        const listed = this.workbench && readListedThreads(this.workbench);
        const tasks = listed?.byId;
        const linkedTaskIds = new Set(runLinks.map(link => link.taskThreadId));
        for (const reply of linkedReplies) {
          if (reply.taskThreadId) linkedTaskIds.add(reply.taskThreadId);
        }
        for (const id of linkedTaskIds) {
          const task = tasks?.get(id);
          const status = task && resolveThreadExecutionStatus(task, computerIds);
          if (status) taskStatuses.set(id, status);
        }
        for (const handoff of workDispatches) {
          const status = resolveHandoffExecutionStatus(
            handoff, tasks?.get(handoff.taskThreadId), computerIds, resolveThreadExecutionStatus,
            listed?.sections.active.loaded && !listed.sections.active.cursor,
          );
          if (status) taskStatuses.set(handoff.taskThreadId, status);
        }
        const settled = this.locallyAnsweredSet(routerId);
        for (const { id, taskThreadId, question } of linkedReplies) {
          if (taskThreadId && question?.pending && !settled.has(id) && taskStatuses.get(taskThreadId) !== "closed") {
            taskStatuses.set(taskThreadId, "waiting");
          }
        }
      }
      const pendingGuidanceReceipts = threadState.runs.flatMap((result) =>
        (result.guidance ?? [])
          .filter((receipt) => receipt.kind === "steer_run" && receipt.state === "pending")
          .map((receipt) => {
            const cachedQuotes = receipt.inputId
              ? threadState.guidanceMessageQuotes[receipt.inputId]
              : undefined;
            return cachedQuotes?.length ? { ...receipt, messageQuotes: cachedQuotes } : receipt;
          }),
      );
      dismissedChoiceMessageIds = this.resolveDismissedChoiceIds({
        messages,
        runs,
        currentThreadId: threadState.thread.id,
        linkedReplies,
        runLinks,
        workDispatches,
        taskStatuses,
        pendingInputs: threadState.pendingInputs.filter((input) => input.status !== "failed"),
        queuedInputs: threadState.queuedInputs.filter((input) => !input.failureDetail),
        guidanceReceipts: pendingGuidanceReceipts,
        answeredEvidence: threadState.choiceAnswerEvidence,
        isRouterConversation: true,
      });
    }
    scheduleWriteAssistantLastScreenPreview({
      accountId: this.account.id,
      writeLease,
      omitChoices,
      dismissedChoiceMessageIds,
      imageMetrics(message, src) {
        const ref = parseUnresolvedWorkspaceFileLink(src, "");
        const file = ref ? resources.thread.runOutputs.file(
          ref.threadId ?? message.threadId, ref.runId ?? message.runId, ref.path,
        ) : null;
        const mention = parseDokodArtifactMention(src);
        const id = file?.attachmentId ?? mention?.artifactId;
        if (!id) return peekImageMetrics(src) ?? undefined;
        const attachment = resources.thread.historicalAttachments.peekContent(id);
        const kind = resolveMarkdownMediaKind(
          attachment?.fileName || file?.name || src,
          attachment?.mimeType || file?.mimeType || mention?.mimeType,
        );
        if (kind !== "image") return kind ? undefined : peekImageMetrics(null, `dokod:${id}`) ?? undefined;
        const dimensions = attachment?.width && attachment.height ? attachment
          : file?.width && file.height ? file : peekImageMetrics(null, `dokod:${id}`);
        return {
          width: dimensions?.width, height: dimensions?.height,
          sizeBytes: Number(attachment?.sizeBytes || file?.sizeBytes),
        };
      },
      routerConversationId: routerId,
      threadId: threadState.thread.id,
      agentKey: threadState.thread.agentKey || router.agentKey || "codex",
      title: router.title || threadState.thread.title || "",
      isMain: routerId === agent.mainRouterConversationId,
      messages,
    });
  }

  private async readDraftProfile(agent: Assistant, previous: Assistant | null): Promise<void> {
    if (this.firstInstallDraft) return;
    const { profile, profileState } = this.effectiveAccountProfile(agent);
    const retained =
      !agent.mainRouterConversationId &&
      profileState !== "cleared" &&
      agent.setupState !== retainedTargetUnavailable
        ? profile
        : null;
    const reselect = agent.setupAvailable && agent.setupState === retainedTargetUnavailable &&
      previous?.setupState !== retainedTargetUnavailable && !this.pendingSend;
    const selection = this.draft.retain(retained);
    await (reselect ? this.draft.refresh() : selection);
  }

  private async refreshReplies(routerConversationId: string, signal: AbortSignal): Promise<void> {
    await this.readReplies(routerConversationId, signal);
    const targetThread =
      this.routerId === routerConversationId
        ? this.thread
        : (this.routerContexts.get(routerConversationId)?.thread ?? null);
    this.hydrateMissingReferences(routerConversationId, targetThread);
  }
  /**
   * Hydrates newly arriving timeline references and live-run derived metadata.
   */
  private observeThreadRuns(
    resources: ThreadResources | null,
    routerConversationId: string,
    knownRunIds?: Set<string>,
  ): void {
    this.stopRunObservation?.();
    this.stopRunObservation = null;
    const runSet = knownRunIds ?? new Set<string>();
    for (const id of this.loadedRunIds(resources?.thread ?? null)) {
      runSet.add(id);
    }
    this.observedRunIds = runSet;
    if (!resources || !routerConversationId) return;
    this.hydrateMissingReferences(routerConversationId, resources.thread);
    if (resources.thread.store.lastEnqueuedInput?.id) {
      this.recordLocalInputMatter(
        routerConversationId,
        resources.thread.store.lastEnqueuedInput.id,
        resources.thread.store.lastEnqueuedInput.matterId ?? "",
      );
    }
    this.hydrateMissingInputMatters(routerConversationId, resources.thread);
    const activeRuns = () => new Set(resources.thread.store.conversationRuns
      .filter(({ run }) => ACTIVE_RUN_STATES.has(run.state)).map(({ run }) => run.id));
    let active = activeRuns();
    const readAdded = () => {
      if (this.lifetime.signal.aborted || this.routerId !== routerConversationId) return;
      const added: string[] = [];
      for (const id of this.loadedRunIds(resources.thread)) {
        if (!this.observedRunIds.has(id)) {
          this.observedRunIds.add(id);
          added.push(id);
        }
      }
      const running = activeRuns();
      // What was read while a Run was active may miss Tasks it sent out later, and
      // hints report only the conversation's current Run, so each Run is read once it completes.
      const read = new Set(this.handoffs.snapshot(routerConversationId).readRunIds);
      const completed = completedRunIds(resources.thread.store.conversationRuns)
        .filter(id => (active.has(id) || added.includes(id)) && !read.has(id));
      active = running;
      if (completed.length > 0) void this.refreshRouterHandoffs(routerConversationId, { runIds: completed });
      if (added.length > 0) {
        // A running Run's handoffs arrive through its own hints.
        if (this.handoffs.request(routerConversationId, { runIds: added.filter(id => !running.has(id)) })) {
          void this.refreshRouterHandoffs(routerConversationId);
        }
        const entry = this.routerContexts.get(routerConversationId);
        const toRead = entry ? added.filter((id) => !entry.pendingRepliesByRun.has(id)) : [];
        if (entry && toRead.length > 0) {
          const seq = this.nextRepliesReadSeq(routerConversationId);
          const task = this.api.replies(routerConversationId, "", this.lifetime.signal, toRead).then(page => {
            this.commitScopedRepliesRead(routerConversationId, entry, seq, toRead, page);
          }).catch(() => {
            if (!this.lifetime.signal.aborted && this.observedRunIds === runSet) {
              for (const id of toRead) runSet.delete(id);
            }
          });
          this.trackEntryRepliesPromise(entry, toRead, task);
        }
      }
    };
    const stopThread = subscribeStoreFields(
      resources.thread.store,
      ["messages", "runs", "conversationRuns", "phase", "lastEnqueuedInput"],
      (changed, next, prev) => {
        if (changed.has("lastEnqueuedInput") && next.lastEnqueuedInput?.id) {
          this.recordLocalInputMatter(
            routerConversationId,
            next.lastEnqueuedInput.id,
            next.lastEnqueuedInput.matterId ?? "",
          );
        }
        const runsChanged = changed.has("runs") || changed.has("conversationRuns");
        if (changed.has("messages") || (runsChanged && this.routerId === routerConversationId)) {
          this.hydrateMissingReferences(routerConversationId, resources.thread);
          this.hydrateMissingInputMatters(routerConversationId, resources.thread);
        }
        if (
          runsChanged ||
          (changed.has("messages") &&
            hasThreadMessageRunIdChange(prev.messages, next.messages))
        ) {
          readAdded();
        }
        if (
          runsChanged ||
          changed.has("phase") ||
          (changed.has("messages") &&
            hasThreadMessageMetaChange(prev.messages, next.messages, {
              checkUserInput: true,
              checkBodyTruncated: true,
            }))
        ) {
          this.persistLastScreenPreview();
        }
      },
    );
    this.stopRunObservation = stopThread;
  }
  private loadedRunIds(targetThread: ThreadService | null = this.thread): string[] {
    const thread = targetThread;
    if (!thread) return [];
    const seen = new Set<string>();
    const ids: string[] = [];
    const add = (id: string) => { if (id && !seen.has(id)) { seen.add(id); ids.push(id); } };
    for (const item of thread.store.conversationRuns) add(item.run.id);
    for (const message of thread.store.messages) add(message.runId);
    return ids;
  }
  private nextRepliesReadSeq(routerConversationId: string): number {
    const next = (this.repliesReadSeqByRouter.get(routerConversationId) ?? 0) + 1;
    this.repliesReadSeqByRouter.set(routerConversationId, next);
    return next;
  }
  private canApplyRepliesRead(routerConversationId: string, seq: number): boolean {
    return seq >= (this.repliesAppliedSeqByRouter.get(routerConversationId)?.latest ?? 0);
  }
  private recordRepliesRefresh(id: string, seq: number): void {
    const latest = Math.max(seq, this.repliesAppliedSeqByRouter.get(id)?.latest ?? 0);
    this.repliesAppliedSeqByRouter.set(id, { refresh: seq, latest });
  }
  private async readReplies(routerConversationId: string, signal: AbortSignal): Promise<void> {
    const targetThread =
      this.routerId === routerConversationId
        ? this.thread
        : (this.routerContexts.get(routerConversationId)?.thread ?? null);
    const runIds = this.loadedRunIds(targetThread).slice(-200);
    const seq = this.nextRepliesReadSeq(routerConversationId);
    const page = await this.api.replies(routerConversationId, "", signal, runIds.length ? runIds : undefined);
    // A later read for newly observed Runs cannot supersede the cached Runs
    // in this scoped refresh. An unfiltered page replaces the whole view.
    const applied = this.repliesAppliedSeqByRouter.get(routerConversationId);
    if (
      !signal.aborted &&
      seq >= ((runIds.length ? applied?.refresh : applied?.latest) ?? 0) &&
      (this.routerId === routerConversationId || this.routerContexts.has(routerConversationId))
    ) {
      this.recordRepliesRefresh(routerConversationId, seq);
      const view = this.state.routerViews[routerConversationId];
      const baseReplies = view?.replies ?? [];
      const merged = runIds.length ? [...baseReplies, ...page.replies] : page.replies;
      this.writeRouterView(routerConversationId, {
        replies: unique(merged, routerConversationId),
        toolSettledRunIds: runIds.length
          ? mergeToolSettledRunIds(view?.toolSettledRunIds, runIds, page.toolSettledRunIds)
          : [...(page.toolSettledRunIds ?? [])],
        suppressedNativeReplyRunIds: runIds.length
          ? mergeToolSettledRunIds(view?.suppressedNativeReplyRunIds, runIds, page.suppressedNativeReplyRunIds)
          : [...(page.suppressedNativeReplyRunIds ?? [])],
        dispatchReceiptRunIds: runIds.length
          ? mergeToolSettledRunIds(view?.dispatchReceiptRunIds, runIds, page.dispatchReceiptRunIds)
          : [...(page.dispatchReceiptRunIds ?? [])],
      });
    }
  }
  changeText(text: string): void {
    if (this.localDraft) {
      const tabId = this.tabs.store.activeTabId;
      const slot = this.localDraftSlot(tabId);
      const hadText = slot.store.text.trim().length > 0;
      slot.setText(text, { persist: true });
      this.state.text = text;
      if (hadText !== (text.trim().length > 0)) {
        this.tabs.notifyDraftChanged(tabId);
      }
      return;
    }
    if (this.thread) {
      this.thread.changeText(text);
      return;
    }
    if (this.state.pendingInitialDraft) {
      this.state.text = text;
      if (this.isOnInitialDraftSlot()) {
        this.setupDraft.setText(text);
      }
      return;
    }
    if (!this.state.homeReady && this.state.phase === "loading") {
      // Read-only preview: stage text in boot-preview until Home settles.
      const ownerId = this.previewInputRouterId();
      if (this.bootPreviewOwnerId && this.bootPreviewOwnerId !== ownerId) {
        this.bootPreviewDraft.clear();
      }
      this.bootPreviewOwnerId = ownerId;
      this.bootPreviewDraft.setText(text);
      this.state.text = text;
      return;
    }
    if (!this.pendingSend && !this.state.command) { this.draft.changeText(text); this.state.text = text; }
  }
  /** Stages files picked during the read-only preview; they are uploaded only after the handoff. */
  addPreviewFiles(files: File[]): void {
    if (this.state.homeReady || this.state.phase !== "loading" || this.lifetime.signal.aborted) return;
    const ownerId = this.previewInputRouterId();
    if (this.bootPreviewOwnerId && this.bootPreviewOwnerId !== ownerId) {
      this.bootPreviewDraft.clear();
    }
    this.bootPreviewOwnerId = ownerId;
    const { rejected } = this.bootPreviewDraft.addFiles(files, {
      preupload: false,
      enforceBudget: false,
    });
    for (const file of rejected) {
      toast.error(t("agent.errors.fileSizeLimitExceeded", { name: file.name, limit: file.limitMiB }));
    }
  }
  removePreviewAttachment(id: string): void {
    this.bootPreviewDraft.removeAttachment(id);
  }
  private previewInputRouterId(): string {
    return this.lastScreenPreview?.store.preview?.routerConversationId || this.tabs.store.activeTabId;
  }
  /** Promotes text and files from the read-only boot-preview slot to the confirmed conversation in O(1). */
  private carryBootstrapDraft(selectedId: string): void {
    const ownerId = this.bootPreviewOwnerId;
    this.bootPreviewOwnerId = "";
    if (!this.bootPreviewDraft.hasContent()) return;
    if (ownerId !== selectedId) {
      this.bootPreviewDraft.clear();
      return;
    }
    const thread = this.thread;
    if (thread) {
      if (thread.store.thread.readOnlyReason) {
        this.bootPreviewDraft.clear();
        return;
      }
      const hadText = Boolean(this.bootPreviewDraft.store.text);
      this.promoteDraftToThread(BOOT_PREVIEW_DRAFT_KEY, thread, {
        mergeMode: "append",
        separator: "\n\n",
        persist: true,
        composerEdit: true,
      });
      if (hadText) this.state.text = "";
    } else if (!selectedId) {
      this.draftRegistry.promote(BOOT_PREVIEW_DRAFT_KEY, ROUTER_SETUP_DRAFT_KEY, {
        mergeMode: "append",
        separator: "\n\n",
        persist: false,
      });
      this.state.text = this.setupDraft.store.text;
    } else {
      this.bootPreviewDraft.clear();
    }
  }
  async dismissQuestion(
    replyId: string,
    options?: { readonly routerConversationId?: string },
  ): Promise<void> {
    if (!this.state.homeReady || !replyId || this.lifetime.signal.aborted) return;
    const routerConversationId = options?.routerConversationId || this.routerId;
    if (!routerConversationId || !this.api.dismissQuestion) return;
    if (this.state.dismissingQuestionReplyIds[replyId] || this.state.answeringQuestionOptionIds[replyId]) return;
    this.state.dismissingQuestionReplyIds = {
      ...this.state.dismissingQuestionReplyIds,
      [replyId]: true,
    };
    try {
      const dismissed = await this.api.dismissQuestion(
        routerConversationId,
        replyId,
        this.lifetime.signal,
      );
      if (this.lifetime.signal.aborted) return;
      const view = this.state.routerViews[routerConversationId];
      this.pendingItemsAppliedSeq = ++this.pendingItemsReadSeq;
      this.state.pendingQuestions = this.state.pendingQuestions.filter(item => item.id !== replyId);
      if (view || routerConversationId === this.routerId) {
        const baseReplies = view?.replies ?? this.state.replies;
        const nextReplies = baseReplies.some(item => item.id === replyId)
          ? baseReplies.map(item => (item.id === replyId ? dismissed : item))
          : baseReplies;
        this.recordRepliesRefresh(routerConversationId, this.nextRepliesReadSeq(routerConversationId));
        this.writeRouterView(routerConversationId, {
          replies: nextReplies,
        });
      }
      this.unmarkQuestionAnsweredLocally(routerConversationId, replyId);
      this.syncTabPendingIndicators();
    } catch (error) {
      if (!this.lifetime.signal.aborted) {
        toast.error(message(error));
      }
    } finally {
      if (!this.lifetime.signal.aborted && replyId in this.state.dismissingQuestionReplyIds) {
        const next = { ...this.state.dismissingQuestionReplyIds };
        delete next[replyId];
        this.state.dismissingQuestionReplyIds = next;
      }
    }
  }
  markPendingSetupRequestSettled(kind: PendingSetupRequestKind, requestId: string): void {
    if (!requestId || this.lifetime.signal.aborted) return;
    this.pendingItemsAppliedSeq = ++this.pendingItemsReadSeq;
    const prev = this.state.pendingSetupRequests;
    const next = prev.filter((item) => !(item.kind === kind && item.requestId === requestId));
    if (next.length !== prev.length) {
      this.state.pendingSetupRequests = next;
      this.syncTabPendingIndicators();
    }
  }
  async answerQuestion(replyId: string, optionId: string): Promise<void> {
    if (!this.state.homeReady) return;
    const routerId = this.routerId;
    const reply = this.allQuestionRepliesFor(routerId).find(item => item.id === replyId), question = reply?.question;
    const thread = this.thread;
    if (!thread || !reply || !question?.pending || thread.store.switchingExecution || thread.store.sendUnconfirmed) return;
    if (this.locallyAnsweredSet(routerId).has(replyId) || this.state.answeringQuestionOptionIds[replyId]) return;
    const option = question.options.find(option => option.id === optionId);
    if (!option) return;
    await this.deliverAuxiliaryText(option.label, "queue", {
      questionAnswer: { replyId, optionId: option.id },
      onAccepted: () => {
        this.markQuestionAnsweredLocally(routerId, replyId, option.label, option.id);
      },
      onRejected: () => {
        this.unmarkQuestionAnsweredLocally(routerId, replyId);
      },
    });
  }
  async answerPendingQuestion(routerConversationId: string, replyId: string, optionId: string): Promise<void> {
    await this.deliverPendingAnswer(routerConversationId, replyId, { optionId });
  }
  async answerPendingQuestionText(routerConversationId: string, replyId: string, text: string): Promise<void> {
    const trimmed = text.trim();
    if (trimmed) await this.deliverPendingAnswer(routerConversationId, replyId, { text: trimmed });
  }
  private async deliverPendingAnswer(
    routerConversationId: string,
    replyId: string,
    answer: { readonly optionId: string } | { readonly text: string },
  ): Promise<void> {
    if (!this.state.homeReady || this.lifetime.signal.aborted) return;
    if (this.state.answeringQuestionOptionIds[replyId] || this.state.dismissingQuestionReplyIds[replyId]) return;
    if (this.locallyAnsweredSet(routerConversationId).has(replyId)) return;
    const question = this.allQuestionRepliesFor(routerConversationId).find(item => item.id === replyId)?.question;
    if (!question?.pending) return;
    const option: { readonly id?: string; readonly label: string } | undefined =
      "text" in answer ? { label: answer.text } : question.options.find(item => item.id === answer.optionId);
    if (!option) return;
    this.state.answeringQuestionOptionIds = {
      ...this.state.answeringQuestionOptionIds,
      [replyId]: option.id ?? TYPED_ANSWER_MARK,
    };
    const inputId = crypto.randomUUID();
    const signal = this.lifetime.signal;
    try {
      try {
        await this.api.answerQuestion(routerConversationId, replyId, option, inputId, signal);
      } catch (error) {
        // After a lost response, the input's own receipt tells an accepted answer from a failed one.
        const receipt = uncertain(error) && !signal.aborted
          ? await this.api.queuedInput(inputId, signal).catch(() => null)
          : null;
        if (receipt?.inputId !== inputId || receipt.threadId !== routerConversationId || receipt.state === "canceled") throw error;
      }
      if (signal.aborted) return;
      this.markQuestionAnsweredLocally(routerConversationId, replyId, option.label, option.id);
      if (this.routerId === routerConversationId) void this.thread?.refresh();
    } catch (error) {
      if (signal.aborted) return;
      toast.error(message(error));
      // The question may have been settled elsewhere, which is why it was refused.
      void this.refreshPendingItems();
    } finally {
      if (!signal.aborted) {
        const next = { ...this.state.answeringQuestionOptionIds };
        delete next[replyId];
        this.state.answeringQuestionOptionIds = next;
      }
    }
  }
  async answerQuestionText(replyId: string, text: string): Promise<void> {
    if (!this.state.homeReady) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    const routerId = this.routerId;
    const reply = this.allQuestionRepliesFor(routerId).find(item => item.id === replyId), question = reply?.question;
    const thread = this.thread;
    if (!thread || !reply || !question?.pending || thread.store.switchingExecution || thread.store.sendUnconfirmed) return;
    if (this.locallyAnsweredSet(routerId).has(replyId) || this.state.answeringQuestionOptionIds[replyId]) return;
    await this.deliverAuxiliaryText(trimmed, "queue", {
      questionAnswer: { replyId },
      onAccepted: () => {
        this.markQuestionAnsweredLocally(routerId, replyId, trimmed);
      },
      onRejected: () => {
        this.unmarkQuestionAnsweredLocally(routerId, replyId);
      },
    });
  }
  async selectQuickReply(
    text: string,
    mode: "auto" | "queue" = "auto",
    options?: {
      readonly onAccepted?: () => void;
      readonly onRejected?: () => void;
    } & QuickReplySendOptions,
  ): Promise<void> {
    if (!this.state.homeReady) return;
    const thread = this.thread;
    if (!thread || !text.trim() || thread.store.switchingExecution || thread.store.sendUnconfirmed) return;
    await this.deliverAuxiliaryText(text, mode, options);
  }
  async sendStarterPrompt(
    text: string,
    beforeSubmit?: () => Promise<void>,
    options?: { readonly useExplicitSelection?: boolean; readonly restoreText?: boolean },
  ): Promise<boolean> {
    const trimmed = text.trim();
    if (!trimmed || !this.state.homeReady || this.lifetime.signal.aborted) return false;
    if (this.localDraft) {
      let accepted = false;
      const sending = this.sendDraft(this.tabs.store.activeTabId, beforeSubmit, {
        textOverride: trimmed,
        skipSendPush: true,
        onAccepted: () => {
          accepted = true;
        },
      });
      if (!accepted) {
        await sending;
        return accepted;
      }
      void sending;
      return true;
    }
    if (this.state.selectedRouterConversationId && !this.thread) return false;
    if (this.state.command && this.state.command !== "initialize") return false;
    const thread = this.thread;
    if (!thread) {
      let accepted = false;
      const sending = this.sendInitialDraftWithOptions(beforeSubmit, {
        textOverride: trimmed,
        skipSendPush: true,
        useExplicitSelection: options?.useExplicitSelection,
        restoreText: options?.restoreText,
        onAccepted: () => {
          accepted = true;
        },
      });
      if (!accepted) {
        await sending;
        return accepted;
      }
      void sending;
      return true;
    }
    if (
      thread.store.switchingExecution ||
      thread.store.sendUnconfirmed ||
      this.state.command === "computer-memory-recovery"
    ) {
      return false;
    }
    let accepted = false;
    const sending = this.deliverAuxiliaryText(trimmed, "auto", {
      skipSendPush: true,
      onAccepted: () => {
        accepted = true;
      },
    });
    if (!accepted) {
      await sending;
      return accepted;
    }
    void sending;
    return true;
  }
  private async deliverAuxiliaryText(
    text: string,
    mode: "auto" | "queue",
    options?: {
      readonly questionAnswer?: { readonly replyId: string; readonly optionId?: string };
      readonly onAccepted?: () => void;
      readonly onRejected?: () => void;
    } & QuickReplySendOptions,
  ): Promise<void> {
    if (this.lifetime.signal.aborted || this.state.command === "computer-memory-recovery" || !text.trim()) return;
    const thread = this.thread;
    if (!thread) return;
    const sending = thread.sendTextPreservingDraft(text, mode, {
      replyTo: options?.replyTo,
      matterId: options?.matterId,
      skipSendPush: options?.skipSendPush,
      inputOrigin: options?.inputOrigin,
      onSettled: options?.onSettled,
      ...(options?.questionAnswer ? { questionAnswer: options.questionAnswer } : {}),
      onRejected: options?.onRejected,
      onQueueInvalidated: options?.onRejected,
    });
    if (!sending) return;
    options?.onAccepted?.();
    await sending;
  }
  async recoverComputerMemoryInput(runId: string, targetComputerId?: string, beforeSubmit?: () => Promise<void>): Promise<boolean> {
    const source = this.thread;
    if (!source || this.lifetime.signal.aborted || this.pendingSend ||
        !canStartComputerMemoryRecovery(this.state, source.store)) return false;
    const recovery = computerMemoryRecovery(source.store);
    if (!recovery || recovery.runId !== runId || (!targetComputerId && recovery.kind !== "retry")) return false;

    const routerId = this.routerId;
    const { id, agentKey, modelSourceId, model, reasoningEffort, compactThreshold } = source.store.thread;
    const signal = this.lifetime.signal;
    // A failed move can start and finish during time-zone preparation.
    const execution = this.settings?.executionSignal;
    const threadId = id;
    this.state.command = "computer-memory-recovery";
    try {
      if (recovery.kind === "retry") await beforeSubmit?.();
      if (execution?.aborted || this.thread !== source || this.routerId !== routerId ||
          !routerIdleForRecovery(source.store)) return false;
      if (targetComputerId) {
        if (source.store.replyTo || source.store.attachments.length ||
            source.store.websiteComments.length) {
          throw new Error(t("assistant.conversation.computerMemoryRecovery.finishDraft"));
        }
        const currentProfile =
          this.routerProfile?.store.phase === "ready"
            ? this.routerProfile.store.profile
            : (await this.api.routerProfile(signal)).profile;
        if (signal.aborted) return false;
        if (currentProfile?.computerId !== targetComputerId) {
          const samePrimary = currentProfile != null &&
            currentProfile.agentKey === agentKey &&
            currentProfile.modelSourceId === modelSourceId &&
            currentProfile.model === model;
          const currentBackup = currentProfile?.backup;
          const nextInput = {
            computerId: targetComputerId,
            agentKey,
            modelSourceId,
            model,
            reasoningEffort: reasoningEffort || (samePrimary ? currentProfile.reasoningEffort || "" : ""),
            speed: samePrimary ? (currentProfile.speed || "") : "",
            compactThreshold: samePrimary ? String(currentProfile.compactThreshold || "0") : String(compactThreshold || "0"),
            backup: currentBackup?.computerId && currentBackup.modelSourceId !== modelSourceId ? currentBackup : null,
          };
          if (this.routerProfile) {
            const result = await this.routerProfile.save(nextInput);
            if (signal.aborted) return false;
            const savedProfile = result.state?.profile ?? null;
            if (
              !result.ok ||
              !savedProfile ||
              savedProfile.computerId !== targetComputerId ||
              savedProfile.agentKey !== agentKey
            ) {
              throw new Error(result.error || t("assistant.settings.modelConfig.saveFailed"));
            }
            this.syncRouterProfile(savedProfile);
          } else {
            const saved = await this.api.saveRouterProfile(nextInput, signal);
            if (signal.aborted) return false;
            this.syncRouterProfile(saved.profile);
          }
        }
      }
      if (recovery.kind !== "retry") {
        if (targetComputerId) void this.requestRead("current");
        return true;
      }
      if (execution?.aborted) return false;
    } catch (error) {
      if (!signal.aborted) toast.error(message(error));
      return false;
    } finally {
      this.state.command = "";
    }
    const { failedRunId, text } = recovery;
    const submit = async (attempt: number): Promise<boolean> => {
      if (signal.aborted || this.state.command) return false;
      const retry = (next: number) => ({
        label: t("assistant.conversation.retry"),
        onClick: async () => {
          if (this.thread?.store.switchingExecution) return;
          const retryExecution = this.settings?.executionSignal;
          if (this.state.selectedRouterConversationId === routerId && this.workbench?.location.surface === "home" &&
              (this.thread?.store.thread.id !== threadId || this.thread.store.error)) await this.requestRead("current");
          if (!retryExecution?.aborted) await submit(next);
        },
      });
      const inputId = `computer-memory-retry-${failedRunId}${attempt ? `-${attempt}` : ""}`;
      this.state.command = "computer-memory-recovery";
      try {
        const destination = this.thread;
        if (this.state.selectedRouterConversationId !== routerId || this.workbench?.location.surface !== "home" ||
            destination?.store.thread.id !== threadId || !routerIdleForRecovery(destination.store)) {
          toast.info(t("assistant.conversation.computerMemoryRecovery.unsent"),
            { action: retry(attempt) });
          return false;
        }
        let state: QueuedInput["state"] | undefined;
        let sendError: unknown;
        try {
          state = (await this.api.sendRecovery(routerId, failedRunId, inputId, text, signal)).queuedInput.state;
        } catch (error) {
          if (signal.aborted) return false;
          sendError = error;
          if (!uncertain(error)) {
            toast.error(message(error), { action: retry(attempt + 1) });
            return false;
          }
          const receipt = await this.api.queuedInput(inputId, signal).catch(() => null);
          if (signal.aborted) return false;
          if (receipt?.threadId === threadId && receipt.inputId === inputId) state = receipt.state;
        }
        if (state === "canceled") {
          toast.info(t("assistant.conversation.computerMemoryRecovery.unsent"), { action: retry(attempt + 1) });
          return false;
        }
        if (state === "queued" || state === "admitted" || state === "steered") {
          void destination.refresh();
          return true;
        }
        toast.error(sendError ? message(sendError) : t("assistant.conversation.computerMemoryRecovery.unsent"), { action: retry(attempt) });
        return false;
      } finally {
        this.state.command = "";
      }
    };
    return submit(0);
  }
  private firstInstallDraft: FirstInstallContinuation | undefined;

  cancelFirstInstallDraft(): void {
    this.firstInstallDraft?.cancel();
  }

  captureFirstInstallDraft(
    beforeSubmit: () => Promise<void>,
    routerConversationId?: string,
    options?: { readonly starterText?: string },
  ): FirstInstallContinuation | undefined {
    if (!this.state.homeReady) return;
    const mainId = this.state.agent?.mainRouterConversationId ?? "";
    if (routerConversationId !== undefined && routerConversationId !== mainId) return;
    this.cancelFirstInstallDraft();
    const thread = mainId ? this.routerResources(mainId)?.thread : null;
    if (mainId && !thread) return;
    const threadId = thread?.store.thread.id;
    const input = thread?.store ?? this.draft.store;
    const starterText = options?.starterText?.trim() || "";
    const isStarterIntent = Boolean(starterText);
    if (!isStarterIntent && !input.text.trim() && !input.attachments.length) return;
    const revision = thread?.composerDraftRevision ?? this.draft.draftRevision;
    const text = isStarterIntent ? starterText : input.text;
    const attachments =
      isStarterIntent || thread
        ? []
        : input.attachments.map(item => this.draft.localAttachmentFile?.(item.id));
    const valid = () =>
      this.firstInstallDraft === intent && !this.lifetime.signal.aborted &&
      (this.state.agent?.mainRouterConversationId ?? "") === mainId &&
      (thread
        ? this.routerResources(mainId)?.thread === thread &&
          thread.store.thread.id === threadId &&
          (isStarterIntent || thread.composerDraftRevision === revision)
        : isStarterIntent || this.draft.draftRevision === revision);
    const cancelIfChanged = () => { if (!valid()) intent.cancel(); };
    let started = false;
    const controller = new AbortController();
    const intent: FirstInstallContinuation = {
      signal: controller.signal,
      sendWithoutLogin: routerConversationId !== undefined,
      cancel: () => {
        stopDraft();
        stopAssistant();
        stopTabs();
        if (this.firstInstallDraft === intent) {
          this.firstInstallDraft = undefined;
          this.state.firstInstallSendPending = false;
        }
        controller.abort();
      },
      ready: async (managed, targetAvailable, onSending) => {
        const target = managed.ref;
        if (started || !valid()) return;
        started = true;
        let follow: AgentRef | null = null;
        try {
          await beforeSubmit();
          if (!valid() || !targetAvailable() || this.pendingSend) return;
          await this.refresh();
          if (!valid()) return;
          if (thread) {
            const saved = await this.api.activeRouter(mainId, this.lifetime.signal);
            if (!valid()) return;
            const matchesExecution = (current: typeof saved) =>
              current?.routerConversationId === mainId && current.status === "active" &&
              current.computerId === target.computerId && current.agentKey === target.agentKey &&
              current.modelSourceId === saved?.modelSourceId && current.model === saved.model &&
              !thread.store.thread.readOnlyReason && !thread.store.switchingExecution &&
              thread.store.thread.agentComputerId === current.computerId && thread.store.thread.agentKey === current.agentKey &&
              thread.store.thread.modelSourceId === current.modelSourceId && thread.store.thread.model === current.model;
            if (!saved?.modelSourceId || !saved.model || !matchesExecution(saved)) {
              throw new InitialSettingsChanged(t("assistant.errors.initialSettingsChanged"));
            }
            const signal = controller.signal;
            const sources = await managed.sources.readSources({ signal });
            if (!valid()) return;
            if (!sources?.some(source => source.modelSourceId === saved.modelSourceId)) {
              throw new InitialSettingsChanged(t("assistant.errors.initialSettingsChanged"));
            }
            const models = () => managed.sources.readModels(saved.modelSourceId, { signal });
            const catalog = await models().catch(async error => {
              if (!(error instanceof DokodServerError) || error.reason !== "MODEL_CATALOG_UNOBSERVED") throw error;
              return await managed.sources.waitForModelObservation(saved.modelSourceId, signal) ? models() : null;
            });
            if (!valid()) return;
            const current = await this.api.activeRouter(mainId, signal);
            if (!valid()) return;
            if (!matchesExecution(current) ||
                !managed.sources.store.sources.some(source => source.modelSourceId === saved.modelSourceId) ||
                !catalog?.models.some(model => model.id === saved.model)) {
              throw new InitialSettingsChanged(t("assistant.errors.initialSettingsChanged"));
            }
          } else {
            await this.draft.refresh({ preferredTarget: target, preserveDraft: true });
            if (!valid()) return;
            const modelReady = await this.draft.waitForFirstInstallModel(controller.signal);
            if (!valid()) return;
            const { computerId, agentKey } = this.draft.store.selection;
            // The account's primary runs the request, whichever Agent the conversation is set up on.
            const primary = this.routerProfile?.store.profile ?? this.state.agent?.routerProfile;
            if (primary && !sameAgentRef(primary, target)) {
              follow = primary;
              throw new InitialSettingsChanged(t("assistant.errors.initialSettingsChanged"));
            }
            const matchesDraftPayload = isStarterIntent
              ? true
              : !this.draft.hasUnboundAttachments &&
                this.draft.store.text === text &&
                this.draft.store.attachments.length === attachments.length &&
                this.draft.store.attachments.every(
                  (item, index) =>
                    attachments[index] && this.draft.localAttachmentFile?.(item.id) === attachments[index],
                );
            if (computerId !== target.computerId || agentKey !== target.agentKey || !modelReady || !this.draft.canSubmit ||
                !this.state.agent?.setupAvailable || setupBlocker(this.state.agent) ||
                !matchesDraftPayload) {
              throw new InitialSettingsChanged(t("assistant.errors.initialSettingsChanged"));
            }
          }
          if (!valid() || !targetAvailable() || this.state.command || this.pendingSend) return;
          intent.cancel();
          this.selectTab(mainId || setupTabId);
          onSending();
          if (isStarterIntent) {
            await this.sendStarterPrompt(starterText, beforeSubmit, { useExplicitSelection: true, restoreText: true });
          } else if (thread) {
            await this.sendRouterThread(mainId, thread, "auto");
          } else {
            await this.sendInitialDraftWithOptions(undefined, { useExplicitSelection: true });
          }
        } catch (error) {
          if (valid()) toast.error(message(error));
        } finally {
          intent.cancel();
          // The composer follows the primary to its computer; what was typed goes along.
          if (follow) await this.draft.moveTo(follow);
        }
      },
    };
    // Keep the intent across surfaces, but invalidate composer-draft intents on draft edits.
    const stopDraft = isStarterIntent ? () => {} : subscribe(input, cancelIfChanged);
    const stopAssistant = subscribe(this.state, cancelIfChanged);
    const stopTabs = subscribe(this.tabs.store, cancelIfChanged);
    this.firstInstallDraft = intent;
    this.state.firstInstallSendPending = true;
    return intent;
  }

  /**
   * Only the absent-Thread path initializes a Router: the first one, or the
   * replacement after a reset; ordinary ThreadService owns submission.
   */
  async send(
    mode: "auto" | "queue" = "auto",
    beforeSubmit?: () => Promise<void>,
    onConfirmed?: () => void,
  ): Promise<void> {
    if (!this.state.homeReady) return;
    // Keep non-stop sends synchronous up to draft clearing and optimistic
    // enqueue so PromptEditor sees `accepted === true` on the same tick and
    // triggers immediate clear + bubble send-enter motion.
    const stopCommand = this.startStopCommandIfMatched();
    if (stopCommand) return stopCommand;
    const clearCommand = this.startClearCommandIfMatched();
    if (clearCommand) return clearCommand;
    if (this.localDraft) {
      return this.sendDraft(this.tabs.store.activeTabId, beforeSubmit);
    }
    if (this.lifetime.signal.aborted || (this.state.selectedRouterConversationId && !this.thread)) return;
    if (this.state.command && this.state.command !== "initialize") return;
    const thread = this.thread;
    if (!thread) return this.sendInitialDraftWithOptions(beforeSubmit, { onConfirmed });
    if (this.pendingSend && this.routerId === (this.state.initialTargetRouterConversationId || this.state.agent?.mainRouterConversationId)) return;
    return this.sendRouterThread(this.routerId, thread, mode, beforeSubmit, onConfirmed);
  }

  private startStopCommandIfMatched(): Promise<void> | null {
    if (this.lifetime.signal.aborted) return null;
    if (this.localDraft) {
      const tabId = this.tabs.store.activeTabId;
      const slot = this.localDraftSlot(tabId);
      if (
        !isRouterStopCommand({
          text: slot.store.text,
          hasAttachments: slot.hasAttachments(),
        })
      ) return null;
      slot.setText("", { persist: true });
      this.state.text = "";
      this.tabs.notifyDraftChanged(tabId);
      toast.info(t("assistant.stop.nothingToStop"));
      return Promise.resolve();
    }
    const thread = this.thread;
    if (!thread) {
      if (!isRouterStopCommand({
        text: this.draft.store.text,
        hasAttachments: this.draft.store.attachments.length > 0,
      })) return null;
      this.draft.changeText("");
      const mainId = this.state.agent?.mainRouterConversationId;
      if (mainId && this.state.selectedRouterConversationId === mainId) return this.stopRouterConversation(mainId, null);
      toast.info(t("assistant.stop.nothingToStop"));
      return Promise.resolve();
    }
    if (!isRouterStopCommand({
      text: thread.store.text,
      hasAttachments: thread.store.attachments.length > 0,
      hasReplyTo: Boolean(thread.store.replyTo),
      hasWebsiteComments: thread.store.websiteComments.length > 0,
    })) return null;
    thread.changeText("");
    return this.stopRouterConversation(this.routerId, thread);
  }

  private startClearCommandIfMatched(): Promise<void> | null {
    if (this.lifetime.signal.aborted || this.localDraft || !this.state.homeReady) return null;
    const thread = this.thread;
    const mainId = this.state.agent?.mainRouterConversationId;
    if (!thread || !mainId || this.routerId !== mainId) return null;
    if (!isRouterClearCommand({
      text: thread.store.text,
      hasAttachments: thread.store.attachments.length > 0,
      hasReplyTo: Boolean(thread.store.replyTo),
      hasWebsiteComments: thread.store.websiteComments.length > 0,
    })) return null;
    thread.changeText("");
    this.requestResetMain(mainId);
    return Promise.resolve();
  }

  private async stopRouterConversation(routerId: string, thread: ThreadService | null): Promise<void> {
    const hadActiveRun = Boolean(thread?.store.hasActiveRun);
    try {
      const result = await this.api.stopRouter(routerId, this.lifetime.signal);
      if (this.lifetime.signal.aborted) return;
      if (result.routerRunStopped && thread) {
        thread.noteExternalStopRequested?.();
        void thread.refresh();
      }
      if (result.stoppedWorkerThreadIds.length > 0) {
        for (const workerId of result.stoppedWorkerThreadIds) this.workbench?.taskProgress.refreshPreview(workerId);
        void this.workbench?.refreshThreads?.();
      }
      if (!result.routerRunStopped && result.stoppedWorkerThreadIds.length === 0) {
        toast.info(t("assistant.stop.nothingToStop"));
      } else {
        toast.success(t("assistant.stop.stopped"));
      }
    } catch (error) {
      if (this.lifetime.signal.aborted) return;
      const uncertain =
        (error instanceof DokodClientError && error.uncertain) ||
        (error instanceof DokodRequestError && error.uncertain) ||
        (error instanceof DokodServerError && (error.reason === "INTERNAL" || error.reason === "UNKNOWN"));
      if (uncertain) {
        await Promise.allSettled([thread?.refresh(), this.workbench?.refreshThreads?.()]);
        if (!this.lifetime.signal.aborted && hadActiveRun && thread && (!thread.store.hasActiveRun || thread.store.thread.currentRunState === "cancel_requested")) {
          toast.success(t("assistant.stop.stopped"));
          return;
        }
      }
      if (this.lifetime.signal.aborted) return;
      toast.error(message(error));
      if (error instanceof DokodServerError && error.reason === "ROUTER_ARCHIVED") void this.refresh();
    }
  }

  private async sendRouterThread(
    routerId: string,
    thread: ThreadService,
    mode: "auto" | "queue",
    beforeSubmit?: () => Promise<void>,
    onConfirmed?: () => void,
  ): Promise<void> {
    // Capture the input in the Thread's queue synchronously. Preparation
    // and delivery belong to that input, not to the selected tab.
    const sending = thread.send(mode, {
      beforeSubmit,
      onConfirmed,
    });
    await sending;
    if (this.lifetime.signal.aborted || !this.tabs.store.openTabOrder.includes(routerId)) return;
    if (routerId !== this.routerId && (thread.store.commandError || thread.store.planRefusal || thread.store.sendUnconfirmedError)) {
      this.tabs.markUnread(routerId, { failure: "send" });
    }
  }

  private canAutoSelectInitialRouter(options?: { readonly useExplicitSelection?: boolean }): boolean {
    if (options?.useExplicitSelection) return false;
    const agent = this.state.agent;
    if (!agent?.setupAvailable) return false;
    const { profile, profileState } = this.effectiveAccountProfile(agent);
    if (profileState === "cleared") return false;
    if (profile) return false;
    if (agent.setupState === retainedTargetUnavailable) return false;
    return true;
  }

  private async sendInitialDraftWithOptions(
    beforeSubmit?: () => Promise<void>,
    options?: {
      readonly textOverride?: string;
      readonly skipSendPush?: boolean;
      readonly useExplicitSelection?: boolean;
      /** Puts `textOverride` back in the composer when the conversation could not be set up. */
      readonly restoreText?: boolean;
      readonly onAccepted?: () => void;
      readonly onConfirmed?: () => void;
    },
  ): Promise<void> {
    if (!this.state.homeReady || this.state.command || this.lifetime.signal.aborted) return;
    const isStarterOverride = Boolean(options?.textOverride);
    const autoSelect = this.canAutoSelectInitialRouter(options);
    let input = isStarterOverride ? null : this.pendingSend;
    if (isStarterOverride && this.pendingSend) return;
    if (!input) {
      if (this.thread || this.localDraft) return;
      if (!!this.state.agent?.setupAvailable && this.draft.computerless) return;
      const blocked = setupBlocker(this.state.agent);
      if (blocked) { toast.error(blocked); return; }
      if (!this.state.agent?.setupAvailable || (!autoSelect && !this.draft.canSubmit)) {
        toast.error(this.draft.store.error || t("assistant.errors.selectTargetPrompt"));
        return;
      }
      if (isStarterOverride) {
        const selection = this.draft.store.selection;
        input = {
          text: options!.textOverride!,
          files: [],
          selection: autoSelect
            ? { computerId: "", agentKey: "", modelSourceId: "", model: "" }
            : {
                computerId: selection.computerId,
                agentKey: selection.agentKey,
                modelSourceId: selection.modelSourceId,
                model: selection.model,
              },
        };
      } else {
        input = this.draft.beginSubmission(this.draft.store.text);
        if (!input) {
          if (this.draft.store.error) {
            toast.error(this.draft.store.error);
          }
          return;
        }
        this.stagedPrompts.delete("");
      }
    }
    const optimisticAttachments = isStarterOverride
      ? []
      : input.captured
        ? toPendingDraftAttachments(input.captured.attachments, input.captured.files)
        : toPendingDraftAttachments(
            this.draft.store.attachments,
            (id) => this.draft.localAttachmentFile?.(id),
          );
    const inputId = crypto.randomUUID();
    if (options?.skipSendPush) {
      markRecentUserSend("assistant-initial-draft", { kind: "settle", inputId });
    }
    this.state.pendingInitialDraft = {
      inputId,
      text: input.text,
      agentKey: autoSelect ? "" : input.selection.agentKey,
      attachments: optimisticAttachments,
    };
    options?.onAccepted?.();
    if (isStarterOverride) {
      const preservedText = this.state.text || this.draft.store.text;
      if (preservedText && !this.setupDraft.store.text) {
        this.setupDraft.setText(preservedText);
      }
      if (!this.state.text && preservedText) {
        this.state.text = preservedText;
      }
    } else {
      this.state.text = this.setupDraft.store.text;
    }
    this.state.command = "initialize";
    this.state.returnedDraft = false;
    let settingUp = true;
    let handedOff = false;
    let promoted = false;
    let command: ThreadResources | undefined;
    let target = this.state.initialTargetRouterConversationId;
    let prepared: {
      routerConversationId: string;
      threadId: string;
      assistant: Assistant;
      router: Assistant["routers"][number] | undefined;
      profileVersion: number | undefined;
    } | null = null;
    try {
      await beforeSubmit?.();
      if (this.lifetime.signal.aborted) return;
      if (!target) {
        prepared = await this.prepareRouter(input, autoSelect);
        target = prepared.routerConversationId;
        this.state.initialTargetRouterConversationId = target;
        this.initialTargetThreadId = prepared.threadId;
      }
      const targetThreadId = this.initialTargetThreadId;
      const selection = input.selection;
      // The primary may have been chosen after the last check here; the setup's reply names the one that would run this.
      const primary = options?.useExplicitSelection ? prepared?.assistant.routerProfile : null;
      if (primary && !sameAgentRef(primary, selection)) {
        throw new InitialSettingsChanged(t("assistant.errors.initialSettingsChanged"));
      }
      if (!autoSelect && prepared?.router) {
        const saved = prepared.router;
        if (
          saved.computerId !== selection.computerId ||
          saved.agentKey !== selection.agentKey ||
          saved.modelSourceId !== selection.modelSourceId ||
          saved.model !== selection.model
        ) {
          throw new InitialSettingsChanged(t("assistant.errors.initialSettingsChanged"));
        }
      }
      command = await this.threads.observe(
        targetThreadId,
        target,
        this.lifetime.signal,
        undefined,
        undefined,
        this.routerConversationReader(target),
      );
      if (!autoSelect && !prepared?.router) {
        await command.initialRead();
        await command.settings.load();
        const saved = command.settings.store.thread;
        if (saved && (saved.agentComputerId !== selection.computerId || saved.agentKey !== selection.agentKey || saved.modelSourceId !== selection.modelSourceId || saved.model !== selection.model))
          throw new InitialSettingsChanged(t("assistant.errors.initialSettingsChanged"));
      }
      settingUp = false;
      if (this.lifetime.signal.aborted) return;
      const sending = command.thread.sendCapturedDraft(input, {
        onConfirmed: options?.onConfirmed,
        onArchived: async () => {
          if (!isStarterOverride) {
            this.restoreInitialSubmission(input, null);
          }
          await this.refresh();
        },
      });
      handedOff = true;
      if (!isStarterOverride) {
        this.draft.confirmSubmission();
      }
      const stillOnInitialSlot = !this.localDraft && (!this.routerId || this.routerId === target);
      if (prepared?.assistant) {
        this.state.agent = prepared.assistant;
        this.reconcileRouters(prepared.assistant);
      }
      if (stillOnInitialSlot) {
        this.deactivateCurrentRouter();
        this.resources = command;
        this.routerId = target;
        this.state.selectedRouterConversationId = target;
        this.state.currentRouterThreadId = targetThreadId;
        const entry = this.touchRouterContext(
          target,
          command.thread,
          command.settings,
          command,
        );
        entry.dirtyResources.clear();
        this.writeRouterView(target, {
          replies: [],
          toolSettledRunIds: [],
          suppressedNativeReplyRunIds: [],
          dispatchReceiptRunIds: [],
          handoffs: [],
          guestConversations: [],
        });
        this.handoffs.select(target);
        this.observeThreadRuns(command, target, entry.observedRunIds);
        this.promoteDraftToThread(ROUTER_SETUP_DRAFT_KEY, command.thread, {
          mergeMode: "append",
          separator: "\n",
          persist: true,
        });
        if (isStarterOverride) {
          this.draft.confirmSubmission();
        }
        this.state.text = "";
        this.state.routerThreadRevision++;
        promoted = true;
      } else {
        this.draftRegistry.promote(ROUTER_SETUP_DRAFT_KEY, threadDraftKey(target), {
          mergeMode: "append",
          separator: "\n",
          persist: true,
        });
        if (isStarterOverride) {
          this.draft.confirmSubmission();
        }
      }
      this.state.pendingInitialDraft = null;
      this.state.initialTargetRouterConversationId = "";
      this.initialTargetThreadId = "";
      this.state.command = "";
      void this.requestRead(promoted ? "summaries" : "current");
      await sending;
      if (!this.lifetime.signal.aborted && this.tabs.store.openTabOrder.includes(target)) {
        if (target !== this.routerId && (command.thread.store.commandError || command.thread.store.planRefusal || command.thread.store.sendUnconfirmedError)) {
          this.tabs.markUnread(target, { failure: "send" });
        }
      }
    } catch (error) {
      if (this.lifetime.signal.aborted) return;
      if (handedOff) { toast.error(message(error)); return; }
      if (isStarterOverride && options?.restoreText && input.text) {
        const merged = [input.text, this.setupDraft.store.text].filter(Boolean).join("\n");
        if (merged !== this.setupDraft.store.text) {
          this.setupDraft.setText(merged);
        }
      }
      this.state.pendingInitialDraft = null;
      // Setup refused as a conflict: the snapshot this draft was locked to is
      // stale (another tab reset again or created the Router). Reread it once
      // so the draft follows the current Router or retained profile.
      const stale = settingUp && error instanceof DokodServerError &&
        ["ABORTED", "ALREADY_EXISTS", "FAILED_PRECONDITION"].includes(error.reason);
      // A setup whose reply was lost may still have opened the conversation, whose composer is then the one shown.
      if (stale || options?.restoreText || options?.useExplicitSelection) await this.refresh();
      if (this.lifetime.signal.aborted) return;
      if (isStarterOverride) {
        this.state.initialTargetRouterConversationId = "";
        this.initialTargetThreadId = "";
        if (stale && !this.thread && this.state.agent?.setupAvailable) await this.draft.refresh();
        if (this.lifetime.signal.aborted) return;
        if (!this.thread && this.setupDraft.store.text !== this.draft.store.text) {
          this.draft.changeText(this.setupDraft.store.text);
        }
        if (this.thread && options?.restoreText) {
          if (this.setupDraft.hasContent()) {
            this.promoteDraftToThread(ROUTER_SETUP_DRAFT_KEY, this.thread, {
              mergeMode: "prepend",
              separator: "\n",
              persist: true,
            });
          }
          this.draft.confirmSubmission();
        }
        this.restoreDraft();
        toast.error(message(error));
      } else {
        if (command && !command.thread.store.thread.readOnlyReason && !(error instanceof InitialSettingsChanged)) {
          this.restoreInitialSubmission(input, command.thread);
          this.promoteDraftToThread(ROUTER_SETUP_DRAFT_KEY, command.thread, {
            mergeMode: "append",
            separator: "\n",
            persist: true,
          });
        } else {
          this.draft.rejectSubmission(message(error));
          this.state.returnedDraft = true;
        }
        toast.error(message(error));
        this.state.initialTargetRouterConversationId = "";
        this.initialTargetThreadId = "";
        // The reread could not change the draft selection while the refused input was pending.
        if (stale && !this.thread && this.state.agent?.setupAvailable) await this.draft.refresh();
      }
    } finally {
      if (!promoted) command?.dispose();
      if (!handedOff && !this.lifetime.signal.aborted) {
        if (this.state.pendingInitialDraft) {
          this.state.pendingInitialDraft = null;
        }
        if (this.state.command === "initialize") this.state.command = "";
      }
    }
  }
  /** Explicitly recover an unsent setup draft into the Thread the user chose. */
  restoreInitialDraft(): void {
    const thread = this.thread;
    if (!this.state.returnedDraft || this.pendingSend || !thread || thread.store.thread.readOnlyReason) return;
    const draft = this.draft.beginSubmission(this.draft.store.text);
    if (draft) this.restoreInitialSubmission(draft, thread);
  }
  private restoreInitialSubmission(input: DraftSubmission, thread: ThreadService | null): void {
    if (this.lifetime.signal.aborted) return;
    if (thread && !thread.store.thread.readOnlyReason) {
      this.state.returnedDraft = false;
      if (input.captured && !this.ownsDraftRegistry) {
        this.draftRegistry.get(threadDraftKey(thread.store.thread.id)).prependRestored({
          text: input.captured.text,
          textPosition: "prepend",
          textSeparator: "\n\n",
          attachments: input.captured.attachments,
          files: input.captured.files,
          uploads: input.captured.uploads,
          quotes: input.captured.draftMessageQuotes,
          deferPendingOnFailure: false,
          persist: true,
        });
      } else {
        thread.changeText([input.text, thread.store.text].filter(Boolean).join("\n\n"), true);
        if (input.captured) {
          this.deliverBatchToIsolatedThread(thread, input.captured);
        } else {
          thread.addFiles(input.files);
        }
      }
      if (this.pendingSend === input) this.draft.confirmSubmission();
      if (!this.localDraft && this.state.currentRouterThreadId === thread.store.thread.id) this.state.text = "";
    } else {
      this.state.returnedDraft = true;
      if (this.pendingSend === input) this.draft.rejectSubmission(routerChangedMessage());
      else if (input.captured) {
        this.setupDraft.prependRestored({
          text: input.captured.text,
          textPosition: "prepend",
          textSeparator: "\n\n",
          attachments: input.captured.attachments,
          files: input.captured.files,
          uploads: input.captured.uploads,
          quotes: input.captured.draftMessageQuotes,
          deferPendingOnFailure: false,
          persist: false,
        });
      } else {
        this.draft.changeText([input.text, this.draft.store.text].filter(Boolean).join("\n\n"));
        this.draft.addFiles(input.files);
      }
      toast.error(routerChangedMessage());
    }
  }
  private async prepareRouter(
    pending: DraftSubmission,
    autoSelect = false,
  ): Promise<{
    routerConversationId: string;
    threadId: string;
    assistant: Assistant;
    router: Assistant["routers"][number] | undefined;
    profileVersion: number | undefined;
  }> {
    // The setup endpoint is the authority for the selected profile, including
    // retries; never take a later selected tab as a substitute returned target.
    const profileVersion = this.routerProfile?.captureVersion();
    const rawCurrent = await this.api.initialize(
      autoSelect ? null : pending.selection,
      this.lifetime.signal,
    );
    const current = this.syncRouterProfileStore(rawCurrent, profileVersion);
    const routerConversationId = current.mainRouterConversationId;
    const router = current.routers.find(item => item.routerConversationId === routerConversationId);
    if (!routerConversationId || !router) throw new InitialSettingsChanged(t("assistant.errors.threadHistoryChanged"));
    this.routerListRevision++;
    return { routerConversationId, threadId: routerConversationId, assistant: current, router, profileVersion };
  }
  observeMainRouter(): () => void {
    this.observingMainRouter = true;
    if (this.loaded) void this.requestRead("summaries");
    else void this.refreshBindings();
    return () => { this.observingMainRouter = false; };
  }
  preloadBindings(): Promise<void> {
    if (this.lifetime.signal.aborted || this.state.agent) return Promise.resolve();
    if (this.bindingsRead) return this.bindingsRead;
    return this.refreshBindings();
  }
  refreshBindings(): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    if (this.bindingsRead) {
      this.bindingsReadQueued = true;
      return this.bindingsRead;
    }
    this.bindingsRead = (async () => {
      try {
        do {
          this.bindingsReadQueued = false;
          try {
            const profileVersion = this.routerProfile?.captureVersion();
            const rawAgent = await this.api.get(this.lifetime.signal);
            if (this.lifetime.signal.aborted) return;
            const agent = this.syncRouterProfileStore(rawAgent, profileVersion);
            // Home owns its paged Router list.
            // Before Home opens, Computers reads the main binding here.
            this.state.agent = this.state.agent
              ? {
                  ...this.state.agent, bindings: agent.bindings,
                  ...(!this.loaded && this.observingMainRouter ? {
                    routers: agent.routers, routersNextAfter: agent.routersNextAfter,
                    mainRouterConversationId: agent.mainRouterConversationId,
                  } : {}),
                }
              : agent;
            // Never prematurely flip Home out of "loading" while initial Home bootstrap is in flight.
            if (!this.loaded || this.state.homeReady) {
              this.state.phase = "ready";
              this.state.error = "";
            }
            this.reconcileConnectingBindings(agent.bindings);
            this.pruneChannelPermissions(agent.bindings);
          } catch (error) {
            if (!this.lifetime.signal.aborted) {
              const authOrAccessError =
                error instanceof DokodServerError &&
                (error.reason === "UNAUTHENTICATED" || error.reason === "PERMISSION_DENIED");
              if (authOrAccessError) {
                this.writeAuthorizationRevoked = true;
                this.bootPreviewOwnerId = "";
                this.draftRegistry.clearSlot(BOOT_PREVIEW_DRAFT_KEY);
                this.draftRegistry.setPreuploadEnabled(ROUTER_SETUP_DRAFT_KEY, false);
                this.confirmedPreviewLeases.clear();
                this.lastScreenPreview?.markAuthoritativeFailed({ authOrAccessError: true });
              }
              if (error instanceof DokodServerError && error.reason === "UNAUTHENTICATED") {
                this.state.error = message(error);
                this.state.phase = "signed_out";
              } else if (!this.state.agent && (!this.loaded || this.state.homeReady)) {
                this.state.error = message(error);
                this.state.phase = "failed";
                this.bootPreviewOwnerId = "";
                this.draftRegistry.clearSlot(BOOT_PREVIEW_DRAFT_KEY);
              }
            }
          }
        } while (this.bindingsReadQueued && !this.lifetime.signal.aborted);
      } finally {
        this.bindingsRead = null;
      }
    })();
    return this.bindingsRead;
  }
  syncChannelPermissions(): void {
    if (this.lifetime.signal.aborted || !this.api.channelPermissions) return;
    const bindings = this.state.agent?.bindings ?? [];
    for (const binding of bindings) {
      this.syncBindingPermissions(binding);
    }
  }
  private syncBindingPermissions(binding: Binding): void {
    if (this.lifetime.signal.aborted || !this.api.channelPermissions) return;
    if (!["feishu", "lark", "slack", "telegram", "discord"].includes(binding.brand)) return;
    if (binding.bindingStatus === "pending" || binding.bindingStatus === "expired") return;
    if (this.permissionChecks.has(binding.connectionId)) return;
    void this.checkChannelPermissions(binding.connectionId, false);
  }
  async checkChannelPermissions(
    connectionId: string,
    refresh = false,
  ): Promise<ChannelConnectionPermissions | null> {
    if (!connectionId || this.lifetime.signal.aborted || !this.api.channelPermissions) return null;
    if (refresh) {
      this.permissionChecks.get(connectionId)?.abort();
    } else if (
      this.permissionChecks.has(connectionId) ||
      this.state.channelPermissions[connectionId]?.applying
    ) {
      return null;
    }
    const controller = new AbortController();
    const onLifetimeAbort = () => controller.abort();
    this.lifetime.signal.addEventListener("abort", onLifetimeAbort, { once: true });
    this.permissionChecks.set(connectionId, controller);
    const previous = this.state.channelPermissions[connectionId];
    const setPerm = (next: NonNullable<typeof previous>) => {
      const applying = this.state.channelPermissions[connectionId]?.applying;
      this.state.channelPermissions = {
        ...this.state.channelPermissions,
        [connectionId]: applying ? { ...next, applying } : next,
      };
    };
    setPerm({
      missingScopes: previous?.missingScopes ?? [],
      ...(previous?.missingEvents ? { missingEvents: previous.missingEvents } : {}),
      updateUrl: previous?.updateUrl ?? "",
      ...(previous?.slackHomeTabDisabled ? { slackHomeTabDisabled: true } : {}),
      ...(previous?.telegram ? { telegram: previous.telegram } : {}),
      ...(previous?.discord ? { discord: previous.discord } : {}),
      ...(previous?.checkErrorCode ? { checkErrorCode: previous.checkErrorCode } : {}),
      checking: true,
    });
    const binding = this.state.agent?.bindings.find(b => b.connectionId === connectionId);
    try {
      const result = await this.api.channelPermissions(connectionId, controller.signal, { refresh });
      if (controller.signal.aborted || this.lifetime.signal.aborted) return null;
      setPerm({
        missingScopes: result.missingScopes,
        ...(result.missingEvents ? { missingEvents: result.missingEvents } : {}),
        updateUrl: result.updateUrl,
        ...(result.slackHomeTabDisabled ? { slackHomeTabDisabled: true } : {}),
        ...(result.telegram ? { telegram: result.telegram } : {}),
        ...(result.discord ? { discord: result.discord } : {}),
        checking: false,
      });
      if (result.channel === "slack" && (refresh || !binding?.displayName)) {
        void this.refreshBindings();
      }
      return result;
    } catch (error) {
      if (controller.signal.aborted || this.lifetime.signal.aborted) return null;
      const latest = this.state.channelPermissions[connectionId];
      const checkErrorCode = error instanceof DokodServerError ? error.reason : "UNAVAILABLE";
      if (latest) setPerm({ ...latest, checkErrorCode, checking: false });
      if (refresh) throw error;
      return null;
    } finally {
      this.lifetime.signal.removeEventListener("abort", onLifetimeAbort);
      if (this.permissionChecks.get(connectionId) === controller) {
        this.permissionChecks.delete(connectionId);
      }
    }
  }
  private hasChannelBinding(connectionId: string): boolean {
    return Boolean(this.state.agent?.bindings.some(b => b.connectionId === connectionId));
  }
  async enableTelegramSetting(
    connectionId: string,
    setting: keyof TelegramBotSettings,
  ): Promise<boolean | null> {
    const current = this.state.channelPermissions[connectionId];
    if (!current || current.applying || this.lifetime.signal.aborted || !this.api.updateTelegramSettings) return null;
    const patch = (next: Partial<typeof current>) => this.patchChannelPermissions(connectionId, next);
    // Cancel any older read without registering this write in permissionChecks,
    // so a concurrent refresh or prune never aborts the in-flight mutation.
    this.permissionChecks.get(connectionId)?.abort();
    this.permissionChecks.delete(connectionId);
    patch({ applying: setting, checking: false });
    try {
      const result = await this.api.updateTelegramSettings(
        connectionId,
        { [setting]: true },
        new AbortController().signal,
      );
      if (this.lifetime.signal.aborted || !this.hasChannelBinding(connectionId)) return null;
      this.permissionChecks.get(connectionId)?.abort();
      this.permissionChecks.delete(connectionId);
      patch({ telegram: result.telegram, updateUrl: result.updateUrl, checkErrorCode: undefined, checking: false });
      return Boolean(result.telegram?.[setting]);
    } catch {
      if (this.lifetime.signal.aborted || !this.hasChannelBinding(connectionId)) return null;
      // The change may still have reached Telegram: what it reports now decides.
      const checked = await this.checkChannelPermissions(connectionId, true).catch(() => null);
      return this.lifetime.signal.aborted || !this.hasChannelBinding(connectionId)
        ? null
        : Boolean(checked?.telegram?.[setting]);
    } finally {
      if (!this.lifetime.signal.aborted && this.hasChannelBinding(connectionId)) {
        this.patchChannelPermissions(connectionId, { applying: undefined });
      }
    }
  }
  async repairTelegramWebhook(
    connectionId: string,
    options?: { readonly takeOver?: boolean },
  ): Promise<"repaired" | "token_invalid" | "conflict" | "failed" | null> {
    const current = this.state.channelPermissions[connectionId];
    if (!current || current.applying || this.lifetime.signal.aborted || !this.api.repairTelegramWebhook) return null;
    this.permissionChecks.get(connectionId)?.abort();
    this.permissionChecks.delete(connectionId);
    this.patchChannelPermissions(connectionId, { applying: "webhook", checking: false });
    try {
      const outcome: "repaired" | "token_invalid" | "conflict" | "failed" = await this.api
        .repairTelegramWebhook(connectionId, new AbortController().signal, options)
        .then(
          () => "repaired" as const,
          (error: unknown) => {
            if (error instanceof DokodServerError) {
              if (error.reason === "PERMISSION_DENIED") return "token_invalid" as const;
              if (error.reason === "TELEGRAM_RECEIVER_CONFLICT") return "conflict" as const;
            }
            return "failed" as const;
          },
        );
      if (this.lifetime.signal.aborted || !this.hasChannelBinding(connectionId)) return null;
      await this.checkChannelPermissions(connectionId, true).catch(() => null);
      return this.lifetime.signal.aborted || !this.hasChannelBinding(connectionId) ? null : outcome;
    } finally {
      if (!this.lifetime.signal.aborted && this.hasChannelBinding(connectionId)) {
        this.patchChannelPermissions(connectionId, { applying: undefined });
      }
    }
  }
  private patchChannelPermissions(connectionId: string, next: Partial<ChannelPermissionSnapshot>): void {
    const latest = this.state.channelPermissions[connectionId];
    if (latest) {
      this.state.channelPermissions = { ...this.state.channelPermissions, [connectionId]: { ...latest, ...next } };
    }
  }
  private slackOAuthConfigLoaded = false;
  async loadSlackOAuthConfig(): Promise<void> {
    if (this.slackOAuthConfigLoaded || this.lifetime.signal.aborted || !this.api.slackOAuthConfig) return;
    this.slackOAuthConfigLoaded = true;
    try {
      const result = await this.api.slackOAuthConfig(this.lifetime.signal);
      if (this.lifetime.signal.aborted) return;
      this.state.slackSharedAppEnabled = result.enabled;
    } catch {
      this.slackOAuthConfigLoaded = false;
    }
  }
  async startSlackOAuth(options?: {
    readonly returnPath?: string;
    readonly connectionId?: string;
  }): Promise<string | null> {
    if (this.lifetime.signal.aborted || !this.api.startSlackOAuth || this.state.slackOAuthStarting) {
      return null;
    }
    this.state.slackOAuthStarting = true;
    try {
      const result = await this.api.startSlackOAuth(options, this.lifetime.signal);
      if (this.lifetime.signal.aborted) return null;
      return result.authorizeUrl;
    } catch {
      if (!this.lifetime.signal.aborted) {
        toast.error(t("assistant.settings.channels.slackOAuthFailed"));
      }
      return null;
    } finally {
      if (!this.lifetime.signal.aborted) {
        this.state.slackOAuthStarting = false;
      }
    }
  }
  private slackOAuthReturn: AbortController | null = null;
  async authorizeSlackExternally(
    options: { readonly returnPath?: string; readonly connectionId?: string },
    open: (authorizeUrl: string) => void,
  ): Promise<boolean> {
    const known = new Set(this.state.agent?.bindings.map(binding => binding.connectionId));
    const url = await this.startSlackOAuth(options);
    if (!url) return false;
    this.slackOAuthReturn?.abort();
    const watched = new AbortController();
    this.slackOAuthReturn = watched;
    const signal = AbortSignal.any([
      this.lifetime.signal,
      watched.signal,
      AbortSignal.timeout(SLACK_OAUTH_LIFETIME_MS),
    ]);
    return new Promise(resolve => {
      let checking = false;
      const check = async () => {
        if (checking) return;
        checking = true;
        try {
          const connected = await this.slackOAuthConnected(known, options.connectionId);
          if (connected && !signal.aborted) {
            resolve(true);
            watched.abort();
          }
        } catch {
          // Slack still refuses the connection; ask again on the next return.
        } finally {
          checking = false;
        }
      };
      signal.addEventListener("abort", () => resolve(false), { once: true });
      window.addEventListener("focus", () => void check(), { signal });
      open(url);
    });
  }
  private async slackOAuthConnected(known: ReadonlySet<string>, connectionId?: string): Promise<boolean> {
    if (connectionId) {
      const permissions = await this.checkChannelPermissions(connectionId, true);
      return permissions?.missingScopes.length === 0;
    }
    await this.refreshBindings();
    const added = this.state.agent?.bindings.find(
      binding => binding.brand === "slack" && binding.sharedApp && !known.has(binding.connectionId),
    );
    if (added) this.followBinding(added.connectionId);
    return Boolean(added);
  }
  private pruneChannelPermissions(bindings: readonly Binding[]): void {
    const activeIds = new Set(bindings.map(binding => binding.connectionId));
    const current = this.state.channelPermissions;
    let changed = false;
    const next: Record<string, (typeof current)[string]> = {};
    for (const [id, value] of Object.entries(current)) {
      if (activeIds.has(id)) {
        next[id] = value;
      } else {
        changed = true;
        this.permissionChecks.get(id)?.abort();
        this.permissionChecks.delete(id);
      }
    }
    if (changed) {
      this.state.channelPermissions = next;
    }
  }
  followBinding(connectionId: string): void {
    if (!connectionId || this.lifetime.signal.aborted) return;
    const binding = this.state.agent?.bindings.find(item => item.connectionId === connectionId);
    if (binding && (binding.listenerConnected || !!binding.lastError || binding.bindingStatus === "pending" || binding.bindingStatus === "expired")) {
      this.syncBindingPermissions(binding);
      return;
    }
    this.bindingDeadlines.set(connectionId, Date.now() + 15_000);
    this.syncConnectingBindings();
    this.scheduleBindingFollow();
  }
  private syncConnectingBindings(): void {
    const ids = [...this.bindingDeadlines.keys()];
    if (ids.length === this.state.connectingBindings.length && ids.every((id, i) => this.state.connectingBindings[i] === id)) return;
    this.state.connectingBindings = ids;
  }
  private reconcileConnectingBindings(bindings: readonly Binding[]): void {
    if (this.bindingDeadlines.size === 0) return;
    const now = Date.now();
    const byId = new Map(bindings.map(binding => [binding.connectionId, binding]));
    for (const [id, deadline] of this.bindingDeadlines) {
      const binding = byId.get(id);
      const settled = !binding
        || binding.listenerConnected
        || !!binding.lastError
        || binding.bindingStatus === "pending"
        || binding.bindingStatus === "expired"
        || now >= deadline;
      if (settled) {
        this.bindingDeadlines.delete(id);
        if (binding) this.syncBindingPermissions(binding);
      }
    }
    this.syncConnectingBindings();
    this.scheduleBindingFollow();
  }
  private scheduleBindingFollow(): void {
    clearTimeout(this.bindingTimer);
    this.bindingTimer = undefined;
    if (this.bindingDeadlines.size === 0 || this.lifetime.signal.aborted) return;
    const now = Date.now();
    let nextDeadline = Infinity;
    for (const [id, deadline] of this.bindingDeadlines) {
      if (now >= deadline) this.bindingDeadlines.delete(id);
      else if (deadline < nextDeadline) nextDeadline = deadline;
    }
    this.syncConnectingBindings();
    if (this.bindingDeadlines.size === 0) return;
    const delay = Math.min(1_500, Math.max(50, nextDeadline - now));
    this.bindingTimer = setTimeout(() => {
      this.bindingTimer = undefined;
      if (this.lifetime.signal.aborted) return;
      void this.refreshBindings().finally(() => {
        if (!this.lifetime.signal.aborted) this.reconcileConnectingBindings(this.state.agent?.bindings ?? []);
      });
    }, delay);
  }
  async unbind(connectionId: string): Promise<boolean> {
    if (this.state.command || this.lifetime.signal.aborted) return false;
    this.state.command = `unbind:${connectionId}`;
    try {
      await this.api.unbind(connectionId, this.lifetime.signal);
      if (!this.lifetime.signal.aborted) await this.refreshBindings();
      return true;
    } catch (error) {
      if (this.lifetime.signal.aborted) return false;
      if (uncertain(error)) {
        await this.refreshBindings();
        if (this.lifetime.signal.aborted) return false;
        if (!(this.state.agent?.bindings ?? []).some(binding => binding.connectionId === connectionId)) return true;
      }
      toast.error(message(error));
      return false;
    } finally {
      if (!this.lifetime.signal.aborted) this.state.command = "";
    }
  }
  dispose(): void {
    this.cancelFirstInstallDraft();
    this.closeGuestHistory();
    this.bootPreviewOwnerId = "";
    if (this.ownsDraftRegistry) {
      this.draftRegistry.dispose();
    } else {
      this.draftRegistry.disposeSlot(BOOT_PREVIEW_DRAFT_KEY);
      this.draftRegistry.disposeSlot(ROUTER_SETUP_DRAFT_KEY);
      this.draftRegistry.disposeSlotsByPrefix("router-draft:");
    }
    this.stopThreadHints?.();
    this.stopMatterHints?.();
    this.matterAttributionTrackers.clear();
    clearTimeout(this.matterAttributionDebounceTimer);
    this.matterAttributionDebounceTimer = undefined;
    clearTimeout(this.matterAttributionRetryTimer);
    this.matterAttributionRetryTimer = undefined;
    this.stopPreviewInvalidation();
    this.confirmedPreviewLeases.clear();
    this.taskOriginalPrompts.dispose();
    this.fetchedTaskHandoffs.clear();
    this.lifetime.abort();
    this.stopVisibilityObservation();
    clearTimeout(this.backgroundReadTimer);
    clearTimeout(this.adjacentTabWarmupTimer);
    this.adjacentTabWarmupTimer = undefined;
    clearTimeout(this.pendingItemsExpiryTimer);
    this.pendingItemsExpiryTimer = undefined;
    this.pendingItemsExpiryBackoff = null;
    clearTimeout(this.pendingItemsRetryTimer);
    this.pendingItemsRetryTimer = undefined;
    clearTimeout(this.bindingTimer);
    this.bindingDeadlines.clear();
    for (const controller of this.permissionChecks.values()) {
      controller.abort();
    }
    this.permissionChecks.clear();
    this.guestQueuedSave.clear();
    this.guestConfirmed.clear();
    this.guestActiveFlush.clear();
    this.guestLoading.clear();
    this.stopDraftObservation?.();
    this.stopDraftObservation = null;
    this.stopRouterObservation?.();
    this.stopRouterObservation = null;
    this.stopRunObservation?.();
    this.stopRunObservation = null;
    this.stopTaskListObservation?.();
    this.handoffs.dispose();
    this.resources?.dispose();
    this.resources = null;
    for (const entry of this.routerContexts.values()) {
      entry.activeResources?.dispose();
      entry.releaseRetain();
    }
    this.routerContexts.clear();
    this.state.routerViews = {};
    this.threads.dispose();
    this.state.routerThreadRevision++;
  }
}
