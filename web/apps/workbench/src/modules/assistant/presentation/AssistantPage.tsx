import { NoticeBanner } from "../../../shared/NoticeBanner";
import {
  BOOT_PREVIEW_DRAFT_KEY,
  ROUTER_SETUP_DRAFT_KEY,
  routerDraftKey,
} from "../../../shared/chat/composerDraftStore";
import "./assistant.css";
import { UnreadRecapCard, UnreadRecapToggle } from "../../unread-recap/presentation/UnreadRecapCard";
import { useUnreadRecap } from "../../unread-recap/presentation/useUnreadRecap";
import "../../agent/presentation/taskTrace.css";
import { createTaskReportFooters, TaskReportFootersContext } from "../../../shared/chat/taskReportFooters";
import { TaskReportHistoryContext } from "../../../shared/chat/useTaskPromptRounds";
import {
  BubbleMatterAttributionContext,
  type MatterLocateSource,
} from "../../../shared/chat/bubbleMatterContext";
import { createTaskReportHistoryLookup, taskPromptQuery } from "../../../shared/chat/taskPromptHistory";
import { memo, Suspense, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode, type Ref } from "react";
import { ASSISTANT_DISPLAY_NAME } from "../domain/assistantIdentity";
import { dokoAppearance } from "../domain/assistant-avatar/flowAppearance";
import { flowToolKind, type FlowSignal } from "../domain/assistant-avatar/flowSignal";
import { dequal } from "dequal";
import { proxy, snapshot, subscribe, useSnapshot } from "valtio";
import {
  hasThreadMessageMetaChange,
  subscribeStoreFields,
} from "../../../shared/valtioFieldSubscribe";
import { scheduleDeferredWhenVisible } from "../../../shared/deferredForegroundTask";
import { shouldSkipBackgroundPreload } from "../../../shared/backgroundPreloadPolicy";
import { useService } from "@dokod/infra/di";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { readMatterComposerHeight, useMatterDialogStage } from "./useMatterDialogStage";
import { useAssistantComputerCatalog } from "./AssistantComputerCatalog";
import { AssistantSetupBlocker } from "./AssistantComposerControls";
import { useRunFailureActions } from "./RunFailureAction";
import {
  usePrimaryGuidanceThreadAutoClear,
  usePrimaryRouterSendBlock,
  usePrimarySetupGuidanceController,
} from "./usePrimaryRouterSendBlock";
import { primarySettingsAttention } from "../domain/primarySettingsAttention";
import {
  doesUnavailableTargetNeedLogin,
  resolveConfirmedRouterProfile,
  resolveEffectivePrimaryTarget,
  type PrimaryRouterFocusTarget,
  type PrimaryRouterGuidanceConversation,
} from "../domain/primaryRouterSendGate";
import { TimeLeftBanner } from "../../account-credits/presentation/TimeLeftBanner";
import { AssistantRetentionBanner, useAssistantRetention } from "./AssistantRetentionBanner";
import type { DiskPressureBannerProps } from "./DiskPressureBanner";
import { AssistantAgentInstallHint, useAssistantComposerSetup, useAssistantAgentInstall, type AssistantAgentInstall } from "./AssistantAgentInstall";
import {
  clearPendingOpenPromptTemplatesRequest,
  consumePendingOpenPromptTemplatesRequest,
  hasPendingOpenPromptTemplatesRequest,
  subscribeOpenPromptTemplatesRequest,
  useEmptyCapabilitiesPromptLibrary,
} from "./AssistantEmptyCapabilitiesTrigger";
import {
  recordComposerTurnSent,
} from "../../../shared/chat/composerPlaceholder";
import {
  consumeSignedOutLightTrialTurns,
  consumeSignedOutPostLoginIntent,
  markCasualChatOpeningSeen,
} from "../../../shared/signedOutAssistantDraft";
import { syncImConnectionState } from "../../../shared/imConnectionState";
import { computeHistoricalTaskDiscoveryState } from "../../../shared/uxDiscoveryGuidance";
import {
  retainedProfileUnavailable,
  retainedTargetUnavailable,
} from "../domain/setup";
import { ThreadConversation, ThreadComposer, useListedThreads, type ThreadUnreadRecap } from "../../agent/presentation";
import { AgentTimelineViewport } from "../../../shared/chat/ChatLayout";
import { AgentTranscriptSkeleton, type ChatAvatarActivity } from "../../../shared/chat/ConversationMessages";
import { resolveThreadWorkActivity } from "../../../shared/chat/activeRunActivity";
import { isRunningActivityStatus, isVisibleAssistantReplyMessage, type TranscriptRun } from "../../../shared/chat/conversation";
import { isStoppedRunWithoutError } from "../../../shared/chat/ConversationMessagesContext";
import { resolveMcpInvocation } from "../../../shared/chat/toolPresentation";
import { describeRunningActivity } from "../../../shared/chat/ToolResult";
import { Link, useLocation } from "react-router";
import { formatEntityDocumentTitle, useSurfaceDocumentTitle } from "../../../host/documentTitle";
import { AssistantProfileAvatar, type AssistantWorkActivity } from "./AssistantAvatar";
import { HandoffQuestionView } from "../../handoffs/presentation";
import { IHandoffsApi, type AgentHandoff } from "../../handoffs/contract";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { BrowserDesk } from "../../browser/presentation";
import { IAgentWorkbench, readListedThreads, resolveRouterReplyTarget, resolveThreadExecutionStatus, subscribeListedThreads, voiceRequestWorks, workbenchSidebarScopeKey, type ConversationMessage, type ConversationQuotePayload, type ListedThreads, type MessageQuotePayload, type QuickReplySendOptions, type Thread, type ThreadService, type TaskExecutionStatus } from "../../agent/contract";
import { IWorkspaceLiveThreads } from "../../workspaces/contract";
import { useCreateWorkspaceDialog } from "../../workspaces/presentation/createWorkspaceDialogContext";
import { useWorkbenchDetailTrack, useWorkbenchShell, useWorkbenchTopbarPinHubSlot } from "../../workbench-shell/presentation";
import {
  RIGHT_PANEL_MAIN_HARD_MIN_WIDTH,
  RIGHT_PANEL_TIERS,
} from "../../../shared/companionLayoutGeometry";
import type { ThreadSettingsService } from "../../threads/contract";
import { useAssistantChatSetup } from "./useAssistantChatSetup";
import {
  RIGHT_PANE_SUSPEND_INBOX_DETAIL,
  RIGHT_PANE_SUSPEND_LOCAL_GIT_DIFF,
  RIGHT_PANE_SUSPEND_PR_DRAWER,
  RIGHT_PANE_SUSPEND_TASK_DRAWER,
} from "../application/right-pane-coordinator";
import { clearPendingOpenWorkflowPalette, retryOpenWorkflowPalette } from "../../../shared/chat/workflowPaletteIntent";
import { IAssistantHomeOutputs, IAssistantRouterProfile, IAssistantInbox, IAssistantLastScreenPreview, IAssistantLocale, IAssistantMatters, IAssistantPromptDebug, IAssistantService, IRouterConversations, IAssistantTimeZone, ILocalGitDiffDrawer, IPullRequestViewerService, type AssistantSettingsSection, type GuestConversation, type IAssistantService as AssistantService, type RouterReply } from "../contract";
import { computeHydratedTailMessageIds } from "../../../shared/assistantLastScreenCacheSchema";
import { preloadableLazy, retryDynamicImport } from "../../../shared/preloadableLazy";
import { PreviewImagesContext } from "../../../shared/chat/previewImages";
import { AssistantLastScreenPreviewView } from "./AssistantLastScreenPreview";
import { AssistantFirstLoadFailure, AssistantLoadFailurePill } from "./AssistantLoadFailure";
import { AssistantSyncPill } from "./AssistantSyncPill";
import { useAssistantCatchUp } from "./useAssistantCatchUp";
import { assistantLoadFailure, useAssistantLoadRetry } from "./useAssistantLoadFailure";
import { VoiceCall, useVoiceCallAvatar } from "../../voice-call/presentation";
import { useAssistantDispatchPreferencesDialog } from "../../../shared/AssistantRoutingInlineLink";
import { useDetachedCallback } from "../../../shared/useDetachedCallback";
import { useNeedsYouTasks } from "../../../shared/needsYouTasks";
import { PaneVisibilityProvider, usePaneSnapshot, usePaneVisibility, useRetainedStoreFields, useVisibleDerivedStoreFields, useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { HomeInboxBackgroundDriver, InboxPanel } from "./InboxPanel";
import type { OpenRouterThread } from "./inboxQuoteSource";
import { preloadTaskDetailDrawers } from "./WorkbenchTaskDetailDrawersGate";
import { HomeTasksBackgroundDriver } from "./HomeTasksBackgroundDriver";
import { HomeTasksPanel, type HomeTaskRailLocator } from "./HomeTasksPanel";
import { readAssistantPanelTabOrder } from "../domain/rightRailTabOrder";
import { ISettings, isHomeOutputsTabVisible } from "../../settings/contract";
import { AssistantNeedsYouTabBadge } from "./AssistantNeedsYouSection";
import { useConversationPendingItems, useNeedsYouItems } from "./useNeedsYouItems";
import { HERO_ACTIVITY_SETTLE_MS, useHeldWorkActivity, useObservedBackground } from "./useHeldWorkActivity";
import { isCatAtRest, useSettingsNameCard } from "./useSettingsNameCard";
import { useVisibleTaskThreadId } from "./useVisibleTaskThreadId";
import type { NeedsYouItem } from "../domain/needsYouItems";
import type { BlockingConfirmationItem } from "../../agent/domain/blockingConfirmationState";
import { mergeRouterContexts } from "../domain/mergeRouterContexts";
import { isWorkingSinceQuestions, resolveHandoffExecutionStatus } from "../domain/handoffExecutionStatus";
import { handoffTaskAgents, latestTaskHandoffs } from "../domain/taskHandoffs";
import { isRouterControlCommand, isRouterStopCommand } from "../domain/stopCommand";
import { startRailLocateRequest } from "../application/rail-locate-request";
import { useTaskConversationLocate, useTaskLocateFeedback } from "./useTaskConversationLocate";
import {
  hasMixedWorkspaceEnvironments,
  resolveTaskWorkspaceEnvironment,
  type TaskWorkspaceEnvironment,
  type WorkspaceEnvironmentSource,
} from "../../../shared/taskWorkspaceLocation";
import {
  ASSISTANT_RAIL_DOCK_MIN_COLUMN_WIDTH,
  AssistantHomeLayout,
  formatTabBadgeCount,
  readAssistantPanelTab,
  useAssistantPanelActiveTab,
  useAssistantPanelHeaderContext,
  useAssistantPanelVisible,
  writeAssistantPanelTab,
  type AssistantHomeTabControl,
  type AssistantRail,
  type AssistantRailAvatarProps,
  type HomeTasksTabSummary,
} from "./AssistantHomeLayout";
import { AssistantTasksCountBadge } from "./AssistantRailHandle";
import {
  acknowledgeHomeTaskBubbleHighlight,
  acknowledgeHomeTaskUnread,
  homeTasksUnreadStore,
  markHomeTaskPeekRead,
  resolveHomeTaskPeekReadToken,
} from "../domain/homeTasksUnread";
export {
  AssistantFeishuDialogs,
  AssistantFeishuIntegrationsProvider,
  AssistantHostedConnectorsProvider,
  preloadFeishuResourcesDialog,
  preloadRegistrationDialog,
} from "./AssistantHostedIntegrations";
export { AssistantPageSkeleton } from "./AssistantPageSkeleton";
import { conversationDispatches, lastDispatchedComputerId, questionAttachmentId } from "../domain/handoff-anchor";
import { IComputers } from "../../computers/contract";
import {
  deriveInboxTaskBacklinks,
  type InboxTaskBacklink,
  type RouterInboxBacklinkSource,
} from "../domain/inboxTaskBacklinks";
import { isPublishedChannelReply } from "../../../shared/chat/publishedReplySuppression";
import { isProactiveSuggestionReply } from "../domain/proactiveSuggestions";
import { ProactiveSuggestionBubble } from "./ProactiveSuggestionBubble";
import { needsTaskConversationReply, type ConversationLocateTarget } from "../domain/taskConversationTarget";
import { ensureI18nNamespaces, useDokodI18n } from "../../../i18n";
import { ErrorStateAction, WorkbenchError } from "../../../shared/WorkbenchError";
import {
  assistantComposerPlaceholder,
  useAssistantComposerLabels,
  useAssistantComposerPlaceholder,
} from "./useAssistantComposerPlaceholder";
import { signalTelemetry } from "../../../shared/telemetry/signals";
import { useSurfaceBootReady } from "../../../shared/useSurfaceBootReady";
import { canStartComputerMemoryRecovery, computerMemoryRecovery } from "../domain/computerMemoryRecovery";
import {
  projectConversationTasks,
  questionCardQuote,
  questionCardQuoteLabels,
  resolveQuestionTaskBinding,
  unavailableTaskThreadIds,
} from "../domain/questionBinding";
import { threadAcceptsInput } from "../../agent/domain/models";
import { useQuestionLinkClick } from "./useQuestionLinkClick";
import {
  consumeLocateAssistantConversationRequest,
  LOCATE_ASSISTANT_CONVERSATION_EVENT,
} from "./locateAssistantConversationIntent";
import { ListLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { FallbackErrorBoundary, OverlayErrorBoundary, SurfaceErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import {
  canStartLightTrial,
  isLightTrialTopicId,
  type LightTrialConversation,
  type LightTrialDraftBinding,
  type LightTrialStarterId,
} from "../domain/lightTrialConversation";
import { authorizeGitHubWithFeedback } from "./AssistantGitHubConnectHint";
import {
  assistantDraftComposer,
  AssistantDraftComposerSlot,
  assistantEmptyOpening,
  AssistantEmptyOpeningSlot,
  AssistantEmptyState,
  assistantPrimarySetupGuide,
  AssistantPrimarySetupGuideSlot,
  initialDraftProgressView,
  InitialDraftProgressSlot,
  routerDraftConversation,
  RouterDraftConversationSlot,
  AssistantChatSetupSummarySlot,
  useAssistantLightTrial,
  type LightTrialHandoffSnapshot,
} from "./AssistantLazySlots";
import { computerName } from "../../computer-directory/contract";
import { useComputers } from "../../computer-directory/presentation";
const homeOutputsPanel = preloadableLazy(() =>
  import("./HomeOutputsPanel").then(mod => ({ default: mod.HomeOutputsPanel })),
);
const computerMemoryRecoveryActions = preloadableLazy(
  () =>
    import("./ComputerMemoryRecoveryActions").then(({ ComputerMemoryRecoveryActions }) => ({
      default: ComputerMemoryRecoveryActions,
    })),
);
const retryComputerMemoryRecoveryActions = () => {
  void computerMemoryRecoveryActions.preload().catch(() => undefined);
};

const AssistantOriginHistoryAvatar = memo(function AssistantOriginHistoryAvatar() {
  return (
    <span className="dokod-origin-header__history-avatar" aria-hidden="true">
      <AssistantProfileAvatar
        size={18}
        viewBoxMode="tight"
        animated={false}
        followPointer={false}
      />
    </span>
  );
});

const ASSISTANT_ORIGIN_HISTORY_AVATAR_NODE = <AssistantOriginHistoryAvatar />;

const AssistantPinnedSenderAvatar = memo(function AssistantPinnedSenderAvatar() {
  return (
    <AssistantProfileAvatar
      size={18}
      viewBoxMode="tight"
      animated={false}
      followPointer={false}
    />
  );
});

const ASSISTANT_PINNED_SENDER_AVATAR_NODE = <AssistantPinnedSenderAvatar />;

const diskPressureBanner = preloadableLazy(async () => ({
  default: (await import("./DiskPressureBanner")).DiskPressureBanner,
}));
// Loads beside the page, so the banner is in the first render and does not push the composer up later.
void diskPressureBanner.preload().catch(() => undefined);
const modelInputAction = preloadableLazy(async () => {
  const [{ ModelInputAction }] = await Promise.all([
    import("./PromptDebug"),
    ensureI18nNamespaces(["assistantSettings"]),
  ]);
  return { default: ModelInputAction };
});
const modelInputPanel = preloadableLazy(async () => {
  const [{ ModelInputPanel }] = await Promise.all([
    import("./PromptDebug"),
    ensureI18nNamespaces(["assistantSettings"]),
  ]);
  return { default: ModelInputPanel };
});
// Home downloads the Matters panel on its own, apart from the page.
const homeMattersPanel = preloadableLazy(async () => {
  const { HomeMattersPanel } = await import("./HomeMattersPanel");
  return { default: HomeMattersPanel };
});
const matterFocusOverlay = preloadableLazy(async () => {
  const { MatterFocusOverlay } = await import("./MatterFocusBar");
  return { default: MatterFocusOverlay };
});
const MATTERS_SELECTED_FIELDS = ["selectedMatterId"] as const;
const MATTERS_SLICE_FIELDS = ["selectedMatterId", "sliceById"] as const;
const MATTERS_DETAIL_TASK_FIELDS = ["detailTaskThreadId"] as const;
const MATTERS_TITLE_FIELDS = ["active", "recent", "archived"] as const;
const EMPTY_MATTER_TITLES: ReadonlyMap<string, string> = new Map();

function matterTitleMapsEqual(
  prev: ReadonlyMap<string, string>,
  next: ReadonlyMap<string, string>,
): boolean {
  if (prev.size !== next.size) return false;
  for (const [id, title] of next) {
    if (prev.get(id) !== title) return false;
  }
  return true;
}
const guestConversationDialog = preloadableLazy(async () => {
  const [{ GuestConversationDialog }] = await Promise.all([
    import("./GuestConversation"),
    ensureI18nNamespaces(["assistantSettings"]),
  ]);
  return { default: GuestConversationDialog };
});
const guestConversationEntry = preloadableLazy(async () => {
  const [{ GuestConversationEntry }] = await Promise.all([
    import("./GuestConversation"),
    ensureI18nNamespaces(["assistantSettings"]),
  ]);
  return { default: GuestConversationEntry };
});

export function preloadGuestConversationDialog(): void {
  void guestConversationEntry.preload().catch(() => undefined);
  void guestConversationDialog.preload().catch(() => undefined);
}

const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

type AttachmentLocator = NonNullable<ComponentProps<typeof ThreadConversation>["runAttachmentLocatorRef"]>;

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === "function") ref(value);
  else if (ref) ref.current = value;
}

const MAX_KEPT_ROUTER_PANES = 4;
const EMPTY_ROUTER_REPLIES: readonly RouterReply[] = [];
const EMPTY_ROUTER_HANDOFFS: readonly AgentHandoff[] = [];
const EMPTY_ROUTER_RUN_LINKS: readonly import("../../handoffs/contract").RouterRunTaskLink[] = [];
const EMPTY_GUEST_CONVERSATIONS: readonly GuestConversation[] = [];

interface KeptRouterPaneEntry {
  readonly id: string;
  readonly thread: ThreadService;
  readonly settings?: ThreadSettingsService;
}

/**
 * Keeps up to `MAX_KEPT_ROUTER_PANES` Router panes mounted while preserving
 * stable DOM insertion order across warm tab switches (never reordering
 * existing panes, which would force Blink `insertBefore` layout/scroll resets).
 * Eviction uses `lastUsedById` (LRU), always retaining the active and main panes.
 */
function upsertKeptRouterPane(
  list: readonly KeptRouterPaneEntry[],
  openRouterIds: ReadonlySet<string>,
  mainRouterId: string,
  activeEntry: KeptRouterPaneEntry | null,
  lastUsedById: ReadonlyMap<string, number>,
): readonly KeptRouterPaneEntry[] {
  let mutated = false;
  const filtered: KeptRouterPaneEntry[] = [];
  for (const item of list) {
    if (
      openRouterIds.has(item.id) &&
      (item.id === activeEntry?.id || item.thread.store.thread.id === item.id)
    ) {
      filtered.push(item);
    } else {
      mutated = true;
    }
  }
  let next: KeptRouterPaneEntry[] = filtered;
  if (activeEntry && openRouterIds.has(activeEntry.id)) {
    const existingIdx = next.findIndex((item) => item.id === activeEntry.id);
    if (existingIdx >= 0) {
      const existing = next[existingIdx]!;
      if (
        existing.thread !== activeEntry.thread ||
        existing.settings !== activeEntry.settings
      ) {
        next[existingIdx] = activeEntry;
        mutated = true;
      }
    } else {
      next.push(activeEntry);
      mutated = true;
    }
  }
  if (next.length > MAX_KEPT_ROUTER_PANES) {
    const activeId = activeEntry?.id ?? "";
    const removeCount = next.length - MAX_KEPT_ROUTER_PANES;
    const evictable = next
      .filter(
        (item) =>
          item.id !== activeId && (!mainRouterId || item.id !== mainRouterId),
      )
      .sort(
        (a, b) =>
          (lastUsedById.get(a.id) ?? 0) - (lastUsedById.get(b.id) ?? 0),
      );
    const evictIds = new Set(
      evictable.slice(0, removeCount).map((item) => item.id),
    );
    if (evictIds.size > 0) {
      next = next.filter((item) => !evictIds.has(item.id));
      mutated = true;
    }
  }
  return mutated ? next : list;
}

/** Home borrows the same Agent GUI renderer and rich composer used by ordinary Threads. */
const noopTranslate = (key: string) => key;

type HeroThreadSignal = Omit<FlowSignal, "runningCount" | "waitingCount" | "delivered"> & {
  readonly hasReply: boolean;
  readonly syncRevision: number;
  readonly sendingId: string;
  readonly rejectedId: string;
  /** The Run still works, also between two tools where the conversation shows no progress row. */
  readonly engaged: boolean;
};
const EMPTY_HERO_SIGNAL: HeroThreadSignal = {
  engaged: false,
  thread: "", run: "", latest: "", phase: "idle", ready: false, tool: "idle", toolKind: "",
  input: false, attachments: 0, draftAttachments: 0, retry: 0, pending: false, waiting: false,
  stopping: false, failed: false, canceled: false, hasReply: false, hasPlan: false,
  syncRevision: 0, sendingId: "", rejectedId: "",
};
const HERO_SIGNAL_KEYS = Object.keys(EMPTY_HERO_SIGNAL) as (keyof HeroThreadSignal)[];

function usableDraftCount(items: readonly { status: string; error?: string }[]) {
  return items.filter((item) => !item.error &&
    (item.status === "ready" || item.status === "uploading" || item.status === "pending")).length;
}

function deriveThreadWorkActivity(thread: ThreadService): HeroThreadSignal {
  const s = thread.store;
  // A restored snapshot, a search slice and a catch-up are baselines, never fresh events.
  if (s.phase !== "ready" || s.historyFocus || s.catchUp || s.liveSynced === false ||
      s.snapshotAuthoritative === false) {
    // A stop asked for here (/stop) is known without reading the conversation back.
    const stopping = s.phase === "ready" && s.snapshotAuthoritative !== false && s.stopOutcome === "stopping";
    return { ...EMPTY_HERO_SIGNAL, thread: s.thread.id, stopping };
  }
  const current = thread.activeRun ?? s.startingRun;
  const stopping = s.stopOutcome === "stopping" || current?.state === "cancel_requested";
  const activeRun = stopping ? undefined : current ?? undefined;
  const latest = current ?? s.runs.at(-1)?.run;
  const local = s.pendingInputs.find(
    (item) => item.status === "queued" || item.status === "uploading" || item.status === "sending",
  );
  const pending = !stopping && (activeRun?.state === "pending" ||
    (!activeRun && Boolean(s.preparingInputId || local)));
  const interaction = Boolean(activeRun) && s.interactions.some((item) =>
    item.status === "pending" && item.runId === activeRun?.id,
  );
  const runningActivity =
    activeRun && activeRun.exposure !== "reply_only"
      ? describeRunningActivity(s.messages, activeRun.id, noopTranslate)
      : undefined;
  const tool = resolveThreadWorkActivity({
    activeRun,
    runningActivity,
    messages: s.messages,
    preparingInputId: s.preparingInputId,
    hasDeliveringLocalInput: Boolean(local),
    hasPendingInteraction: interaction,
    hiddenWork: voiceRequestWorks(s),
  });
  const run = activeRun?.state === "running" ? activeRun.id : "";
  const input = run ? s.messages.findLast((message) =>
    message.runId === run && !message.child && message.role === "user" && message.kind === "input" &&
    message.status !== "failed" && message.status !== "canceled",
  ) : undefined;
  const item = run && runningActivity?.hasActiveTool && !runningActivity.skippingReply
    ? s.messages.findLast((message) => message.runId === run && message.kind === "tool_call" &&
        isRunningActivityStatus(message.status))?.agentItem?.item
    : undefined;
  const invocation = item?.mcpToolCall ? resolveMcpInvocation(item.mcpToolCall) : undefined;
  const toolName = invocation?.kind === "dokod-search" ? "tool_search" : invocation?.tool;
  const lastInput = s.pendingInputs.at(-1);
  const rejectedId = !current && !pending && lastInput?.status === "failed" ? lastInput.id : "";
  const canceled = Boolean(!pending && latest && isStoppedRunWithoutError(latest));
  const failed = !pending && !canceled &&
    (latest?.state === "failed" || latest?.state === "interrupted");
  const hasReply = !pending && !stopping && latest?.state === "completed" &&
    s.messages.findLastIndex((message) => message.runId === latest.id && message.status === "completed" &&
      isVisibleAssistantReplyMessage(message)) >= 0;
  return {
    thread: s.thread.id,
    ready: true,
    syncRevision: s.liveSyncRevision ?? 0,
    sendingId: local?.id ?? s.preparingInputId ?? "",
    rejectedId,
    run,
    latest: latest?.id ?? "",
    phase: latest?.state ?? "idle",
    tool: tool === "waiting" && !interaction ? "working" : tool,
    toolKind: item ? flowToolKind(item, toolName) : "",
    input: Boolean(input),
    attachments: input?.input?.content?.filter((block) => block.attachmentId).length ??
      (!run && local ? usableDraftCount(local.attachments) : 0),
    draftAttachments: s.thread.readOnlyReason ? 0 : usableDraftCount(s.attachments),
    retry: activeRun?.retryAttempt ?? 0,
    pending, stopping, canceled, failed, hasReply,
    waiting: !stopping && interaction,
    hasPlan: Boolean(item?.todoList),
    engaged: Boolean(run) && activeRun?.exposure !== "reply_only" &&
      !runningActivity?.replySkipped && !runningActivity?.skippingReply,
  };
}

const ACTIVE_THREAD_PHASE_FIELDS = ["phase"] as const;
const DRAFT_ATTACHMENT_FIELDS = ["attachments"] as const;
const THREAD_HERO_ACTIVITY_FIELDS = [
  "phase",
  "historyFocus",
  "catchUp",
  "liveSynced",
  "liveSyncRevision",
  "snapshotAuthoritative",
  "attachments",
  "thread",
  "stopOutcome",
  "runs",
  "conversationRuns",
  "messages",
  "preparingInputId",
  "startingRun",
  "pendingInputs",
  "interactions",
] as const;

const HERO_DONE_CELEBRATION_MS = 5500; // Give, close and put away finish at 5.32s.

function heroDocumentVisible() {
  return typeof document === "undefined" || document.visibilityState === "visible";
}

function subscribeHeroVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

function useAssistantHeroActivity({
  thread,
  submitting,
  question,
  suppressed,
  draftAttachments,
  draftKey,
  tasksSummary,
  otherRouterRunning,
  visible,
}: {
  thread: ThreadService | null;
  submitting: boolean;
  question: boolean;
  suppressed: readonly string[] | undefined;
  draftAttachments: number;
  draftKey: string;
  tasksSummary: HomeTasksTabSummary;
  otherRouterRunning: boolean;
  visible: boolean;
}) {
  const documentVisible = useSyncExternalStore(subscribeHeroVisibility, heroDocumentVisible, heroDocumentVisible);
  const watching = visible && documentVisible;
  // Keep the same snapshot while streamed text and partial tool output change.
  const readSignal = useMemo(() => {
    let previous = EMPTY_HERO_SIGNAL;
    return () => {
      if (!thread) return EMPTY_HERO_SIGNAL;
      const next = deriveThreadWorkActivity(thread);
      if (HERO_SIGNAL_KEYS.some((key) => previous[key] !== next[key])) previous = next;
      return previous;
    };
  }, [thread]);
  const signal = useVisibleDerivedStoreFields(
    thread ? thread.store : null,
    THREAD_HERO_ACTIVITY_FIELDS,
    watching,
    readSignal,
    EMPTY_HERO_SIGNAL,
  );
  const ready = watching && (!thread || signal.ready);
  // An unwatched signal is empty, but it is still the same conversation.
  const scope = thread ? signal.thread || thread.store.thread.id : draftKey;
  const revision = signal.syncRevision;
  const background = useObservedBackground({
    thread, scope, ready, running: tasksSummary.runningCount > 0 || otherRouterRunning,
  });
  // Other tabs and the task rail own their questions. Only the open conversation
  // can put the hero into a user-facing wait.
  const liveActivity: AssistantWorkActivity =
    !ready ? "idle"
    : !signal.stopping && (question || signal.waiting) ? "waiting"
    : !signal.stopping && signal.tool !== "idle" ? signal.tool
    : submitting ? "thinking"
    : background ? "orchestrating"
    : "idle";

  // Keep a receipt only for work actually observed in this foreground conversation.
  // A reconnect can replace the transcript in one React commit, with no loading frame.
  const [observed, setObserved] = useState<{
    thread: ThreadService; scope: string; revision: number; run: string; input: string;
  } | null>(null);
  const working = signal.run || (signal.phase === "pending" ? signal.latest : "");
  const sameThread = ready && observed !== null && observed.thread === thread &&
    observed.scope === scope && observed.revision === revision;
  const sameRun = sameThread && !!signal.latest && observed.run === signal.latest;
  const rejected = sameThread && !!signal.rejectedId && observed.input === signal.rejectedId;
  const failed = rejected || (sameRun && signal.failed);
  const canceled = sameRun && signal.canceled;
  const suppressedReply = Boolean(suppressed?.includes(signal.latest));
  const terminal = ready && signal.phase === "completed" && !signal.stopping && !signal.pending &&
    !submitting && !suppressedReply && liveActivity !== "waiting" && !rejected;
  const canDeliver = terminal && signal.hasReply;
  const [receipt, setReceipt] = useState<{
    thread: ThreadService; scope: string; revision: number; run: string; concurrent: boolean;
  } | null>(null);
  useEffect(() => {
    if (!ready || !thread || signal.stopping) {
      setObserved(null);
    } else if (working || signal.sendingId) {
      setObserved((previous) => previous && previous.thread === thread && previous.scope === scope &&
        previous.revision === revision && previous.run === working && previous.input === signal.sendingId
        ? previous : { thread, scope, revision, run: working, input: signal.sendingId });
    } else if ((!sameRun && !rejected) || (!terminal && !failed && !canceled)) {
      setObserved(null);
    }
  }, [ready, thread, scope, revision, working, signal.sendingId, signal.stopping, sameRun, rejected, terminal, failed, canceled]);

  const completed = sameRun && terminal ? signal.latest : "";
  useEffect(() => {
    if (!canDeliver) setReceipt(null);
    if (!thread || !completed) return;
    const settle = () => {
      // Ignore an incomplete transcript, a suppressed reply and a tab hidden just
      // before its visibilitychange event. A count dropping to zero never delivers.
      if (canDeliver && heroDocumentVisible()) {
        setReceipt({ thread, scope, revision, run: completed, concurrent: background });
      }
      setObserved(null);
    };
    if (background && canDeliver) {
      settle();
      return;
    }
    const timeout = window.setTimeout(settle, HERO_ACTIVITY_SETTLE_MS);
    return () => window.clearTimeout(timeout);
  }, [completed, thread, scope, revision, canDeliver, background]);

  useEffect(() => {
    if (!receipt) return;
    // A second background task starting within the celebration window must not
    // make a previously consumed delivery visible a second time.
    if (receipt.concurrent !== background) {
      setReceipt(null);
      return;
    }
    const timeout = window.setTimeout(() => setReceipt(null), HERO_DONE_CELEBRATION_MS);
    return () => window.clearTimeout(timeout);
  }, [receipt, background]);
  const delivered = canDeliver && receipt !== null && receipt.thread === thread && receipt.scope === scope &&
    receipt.revision === revision && receipt.run === signal.latest && receipt.concurrent === background ? receipt.run : "";

  const heldActivity = useHeldWorkActivity({
    thread, scope, revision, run: working, engaged: signal.engaged, live: liveActivity, ready, background,
    ended: signal.stopping || failed || canceled || !!delivered,
  });
  const activity: AssistantWorkActivity = liveActivity === "idle" && delivered ? "done" : heldActivity;

  const { runningCount, waitingCount } = tasksSummary;
  const flowSignal = useMemo<FlowSignal>(() => ({
    thread: scope,
    syncRevision: signal.syncRevision,
    run: signal.run,
    latest: signal.latest,
    phase: signal.phase,
    toolKind: signal.toolKind,
    input: signal.input,
    attachments: signal.attachments,
    retry: signal.retry,
    stopping: signal.stopping,
    hasPlan: signal.hasPlan,
    ready,
    // An unreadable conversation reports nothing. What is left is the work known apart from it.
    tool: !ready && background ? "orchestrating" : liveActivity,
    runningCount: ready || background ? runningCount : 0,
    waitingCount: ready ? waitingCount : 0,
    pending: ready && (submitting || signal.pending),
    submitting: ready && submitting,
    failed,
    canceled,
    waiting: liveActivity === "waiting",
    draftAttachments: !ready ? 0 : thread ? signal.draftAttachments : draftAttachments,
    delivered,
  }), [signal, scope, ready, background, liveActivity, runningCount, waitingCount, submitting, failed, canceled, thread, draftAttachments, delivered]);
  return { activity, flowSignal };
}

const AssistantInboxUnreadBadge = memo(function AssistantInboxUnreadBadge({
  variant,
}: {
  readonly variant: "pill" | "overlay";
}) {
  const inbox = useService(IAssistantInbox);
  const inboxState = usePaneSnapshot(inbox.store);
  const unreadCount =
    inboxState.itemState === "active"
      ? inboxState.items.reduce((count, item) => count + (item.unread ? 1 : 0), 0)
      : 0;
  if (unreadCount <= 0) return null;
  if (variant === "overlay") {
    return <AssistantTasksCountBadge count={unreadCount} tone="neutral" />;
  }
  return (
    <span className="dokod-muse-tab-badge is-unread" aria-hidden="true">
      <RollingNumber value={unreadCount} format={formatTabBadgeCount} />
    </span>
  );
});

function renderAssistantInboxUnreadBadge(variant: "pill" | "overlay"): ReactNode {
  return <AssistantInboxUnreadBadge variant={variant} />;
}

// Activity and completion effects update only the avatar, never the conversation panes.
function AssistantRailHero({ hero, renderButton, ...props }: AssistantRailAvatarProps & {
  hero: Parameters<typeof useAssistantHeroActivity>[0];
}) {
  const { activity, flowSignal } = useAssistantHeroActivity(hero);
  return renderButton(activity, <AssistantRailProfileAvatar {...props} activity={activity} flowSignal={flowSignal} />);
}

/**
 * Isolates right-drawer coverage subscriptions to the hero avatar leaf so opening
 * Task/Inbox/Live drawers pauses the 60fps avatar loop without re-rendering the rail layout.
 */
const AssistantRailProfileAvatar = memo(function AssistantRailProfileAvatar({
  flowSignal,
  activity,
  visible,
  ariaLabel,
  settingsPointed,
}: {
  readonly flowSignal: FlowSignal;
  readonly activity: AssistantWorkActivity;
  readonly visible: boolean;
  readonly ariaLabel: string;
  readonly settingsPointed: boolean;
}) {
  const workbench = useService(IAgentWorkbench);
  const inbox = useService(IAssistantInbox);
  const pullRequestViewer = useService(IPullRequestViewerService);
  const liveThreads = useService(IWorkspaceLiveThreads);
  const { taskDrawerThreadId } = useVisibleSnapshot(workbench.store, visible);
  const { selectedId, preview } = useVisibleSnapshot(inbox.store, visible);
  const prDrawerOpen = Boolean(useVisibleSnapshot(pullRequestViewer.store, visible).active);
  const { open: liveOverviewOpen } = useVisibleSnapshot(liveThreads.store, visible);
  const coveredByOverlayDrawer = Boolean(
    taskDrawerThreadId || liveOverviewOpen || selectedId || prDrawerOpen || preview,
  );
  const live = visible && !coveredByOverlayDrawer;
  const { entryPointed, call, calling } = useVoiceCallAvatar(visible);
  const { together } = useSnapshot(dokoAppearance);
  useEffect(() => {
    if (calling && dokoAppearance.together) {
      dokoAppearance.together = false;
    }
  }, [calling]);
  const pointedControl = !live || call ? undefined : settingsPointed ? "settings" : entryPointed ? "call" : undefined;
  const resting = live && !call && isCatAtRest(activity, flowSignal);
  const nameCard = useSettingsNameCard({
    pointed: pointedControl === "settings",
    resting,
    ending: flowSignal.stopping || flowSignal.failed || flowSignal.canceled,
    playing: together,
  });
  return (
    <AssistantProfileAvatar
      size={96}
      flowSignal={flowSignal}
      activity={activity}
      animated={live}
      animateOnHover
      followPointer={live}
      interactive
      ambientCycle="hero"
      viewBoxMode="tight"
      ariaLabel={ariaLabel}
      nameCard={nameCard}
      pointedControl={pointedControl}
      {...call}
    />
  );
});

const AssistantInboxPanelWithBacklinks = memo(function AssistantInboxPanelWithBacklinks({
  renderedKeptRouterPanes,
  onOpenTaskBacklink,
  onLocateTaskBacklinkInConversation,
  onOpenRouterThread,
  onOpenSettings,
}: {
  readonly renderedKeptRouterPanes: readonly {
    readonly id: string;
    readonly thread: ThreadService;
  }[];
  readonly onOpenTaskBacklink: (backlink: InboxTaskBacklink) => void;
  readonly onLocateTaskBacklinkInConversation: (backlink: InboxTaskBacklink) => void;
  readonly onOpenRouterThread?: OpenRouterThread;
  readonly onOpenSettings?: (section?: AssistantSettingsSection) => void;
}) {
  const service = useService(IAssistantService);
  const workbench = useService(IAgentWorkbench);
  const paneVisible = usePaneVisibility();
  const sharedHeader = useAssistantPanelHeaderContext();
  const panelVisible = useAssistantPanelVisible();
  const activePanelTab = useAssistantPanelActiveTab();
  const backlinksActive =
    paneVisible &&
    (!sharedHeader || (panelVisible && activePanelTab === "inbox"));
  const { routerViews, selectedRouterConversationId } = useVisibleSnapshot(
    service.store,
    backlinksActive,
  );
  const handoffState = useVisibleSnapshot(service.handoffs.store, backlinksActive);
  const directorySnapshot = useVisibleSnapshot(workbench.computers.store.directory, backlinksActive);
  const [paneMessageTick, setPaneMessageTick] = useState(0);

  useEffect(() => {
    if (!backlinksActive) return;
    const unsubs = renderedKeptRouterPanes.map((entry) =>
      subscribeStoreFields(
        entry.thread.store,
        ["messages", "runs", "conversationRuns", "inputBusy", "phase"],
        (changed, next, prev) => {
          const nonMessageChanged =
            changed.has("runs") ||
            changed.has("conversationRuns") ||
            changed.has("inputBusy") ||
            changed.has("phase");
          if (
            nonMessageChanged ||
            hasThreadMessageMetaChange(prev.messages, next.messages, {
              checkUserInput: true,
            })
          ) {
            setPaneMessageTick((v) => v + 1);
          }
        },
      ),
    );
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [backlinksActive, renderedKeptRouterPanes]);

  const needsYou = useNeedsYouTasks();
  const selectInboxTaskBacklinks = useCallback(({ byId, sections }: ListedThreads) => {
    void paneMessageTick;
    const knownComputerIds =
      directorySnapshot.synced
        ? new Set(directorySnapshot.computers.map((h) => h.computerId))
        : null;
    const activeExhaustive = sections.active.loaded && !sections.active.cursor;
    const routers: RouterInboxBacklinkSource[] = renderedKeptRouterPanes.map((entry) => {
      const routerView = routerViews[entry.id];
      const handoffs =
        routerView?.handoffs ??
        (entry.id === selectedRouterConversationId ? handoffState.handoffs : EMPTY_ROUTER_HANDOFFS);
      return {
        routerThreadId: entry.id,
        messages: entry.thread.store.messages,
        activeRunId: entry.thread.activeRun?.id,
        inputBusy: entry.thread.store.inputBusy,
        handoffs,
      };
    });
    return deriveInboxTaskBacklinks({
      routers,
      threadById: byId,
      needsYou,
      resolveHandoffStatus: (handoff, task) =>
        resolveHandoffExecutionStatus(
          handoff,
          task,
          knownComputerIds,
          resolveThreadExecutionStatus,
          activeExhaustive,
        ),
    });
  }, [
    handoffState.handoffs,
    directorySnapshot.computers,
    directorySnapshot.synced,
    needsYou,
    paneMessageTick,
    renderedKeptRouterPanes,
    routerViews,
    selectedRouterConversationId,
  ]);
  const inboxTaskBacklinks = useListedThreads(selectInboxTaskBacklinks, backlinksActive);

  return (
    <InboxPanel
      taskBacklinks={inboxTaskBacklinks}
      onOpenTaskBacklink={onOpenTaskBacklink}
      onLocateTaskBacklinkInConversation={onLocateTaskBacklinkInConversation}
      onOpenRouterThread={onOpenRouterThread}
      onOpenSettings={onOpenSettings}
    />
  );
});

export function AssistantPage({
  visibilityRef,
  initialMatterId,
  onConsumedInitialMatter,
  onOpenRouterThread,
  onOpenSettings,
  onPreloadSettings,
}: {
  visibilityRef?: Ref<import("../contract").AssistantPageVisibility>;
  initialMatterId?: string;
  onConsumedInitialMatter?: () => void;
  onOpenRouterThread?: OpenRouterThread;
  onOpenSettings?: (section?: AssistantSettingsSection) => void;
  onPreloadSettings?: () => void;
} = {}) {
  const { t } = useDokodI18n();
  const routeLocation = useLocation();
  const homeVisible = usePaneVisibility();
  const service = useService(IAssistantService);
  const state = useVisibleSnapshot(service.store, homeVisible);
  const lastScreenPreview = useService(IAssistantLastScreenPreview);
  const previewState = useVisibleSnapshot(lastScreenPreview.store, homeVisible);
  const bootPreviewDraft = useMemo(() => service.composerDraft(BOOT_PREVIEW_DRAFT_KEY), [service]);
  const setupComposerDraft = useMemo(() => service.composerDraft(ROUTER_SETUP_DRAFT_KEY), [service]);
  const previewAttachments = useVisibleSnapshot(bootPreviewDraft.store, homeVisible);
  const transitionAttachments = useVisibleSnapshot(setupComposerDraft.store, homeVisible);
  const standaloneComputerCatalog = useAssistantComputerCatalog();
  const starterFolders = standaloneComputerCatalog?.folders;
  const composerLabels = useAssistantComposerLabels(Boolean(standaloneComputerCatalog));
  void state.routerThreadRevision;
  const routerTabs = useService(IRouterConversations);
  const tabs = useVisibleSnapshot(routerTabs.store, homeVisible);
  const localDraft = tabs.drafts[tabs.activeTabId];
  const workbench = useService(IAgentWorkbench);
  const workbenchState = useVisibleSnapshot(workbench.store, homeVisible);
  const [reportFooters] = useState(createTaskReportFooters);
  const workbenchViewState = useVisibleSnapshot(workbench.view.store, homeVisible);
  const computersDirectoryState = useVisibleSnapshot(workbench.computers.store.directory, homeVisible);
  const agentManagementState = useVisibleSnapshot(workbench.management.store, homeVisible);
  const { surface, assistantThreadId } = workbenchState;
  const hasAssistantSettingsQuery = useMemo(
    () => new URLSearchParams(routeLocation.search).has("assistantSettings"),
    [routeLocation.search],
  );
  const { taskDrawerThreadId } = workbenchState;
  const activeTaskDrawerTitle = useListedThreads(
    useCallback(({ byId }) => byId.get(taskDrawerThreadId)?.title?.trim() ?? "", [taskDrawerThreadId]),
    homeVisible,
  );
  const activeRouterConversationTitle = useMemo(() => {
    if (localDraft) return localDraft.profile.title?.trim() ?? "";
    const activeId = tabs.activeTabId;
    if (!activeId) return "";
    return (
      state.agent?.routers
        .find((router) => router.routerConversationId === activeId)
        ?.title?.trim() ?? ""
    );
  }, [localDraft, state.agent?.routers, tabs.activeTabId]);
  useSurfaceDocumentTitle(
    hasAssistantSettingsQuery
      ? null
      : formatEntityDocumentTitle(
          activeTaskDrawerTitle || activeRouterConversationTitle,
        ),
  );
  const liveThreads = useService(IWorkspaceLiveThreads);
  const sidebar = useService(ICompanionSidebar);
  const { scopeKey: sidebarScopeKey, open: sidebarExpanded } = useVisibleSnapshot(sidebar.store, homeVisible);
  const { workbenchColumnWidth, getRightInspectorOpen, detailDrawerPinned, detailSplitSlot } =
    useWorkbenchShell();
  const { companionSplitOpen } = useWorkbenchDetailTrack();
  const homeTaskLocatorRef = useRef<HomeTaskRailLocator | null>(null);
  const taskDrawerOpenedFromConversationRef = useRef<string | null>(null);
  const prevTaskDrawerThreadIdRef = useRef<string>(workbench.store.taskDrawerThreadId);
  const [overlay, setOverlay] = useState<AssistantRail | null>(null);
  const rightTabControlRef = useRef<AssistantHomeTabControl | null>(null);
  const matters = useService(IAssistantMatters);
  const handleOpenMatter = useCallback((matterId: string, locate?: MatterLocateSource) => {
    rightTabControlRef.current?.setTab("tasks");
    matters.requestOpenMatter(matterId, locate);
  }, [matters]);
  const settingsSnapshot = useVisibleSnapshot(useService(ISettings).store, homeVisible);
  const { mattersEnabled, showHomeOutputsTab } = settingsSnapshot.preferences;
  useEffect(() => {
    if (!initialMatterId || !settingsSnapshot.ready) return;
    if (mattersEnabled) {
      handleOpenMatter(initialMatterId);
    }
    onConsumedInitialMatter?.();
  }, [handleOpenMatter, initialMatterId, mattersEnabled, onConsumedInitialMatter, settingsSnapshot.ready]);
  const showOutputsTab = isHomeOutputsTabVisible({ mattersEnabled, showHomeOutputsTab });
  const homeOutputs = useService(IAssistantHomeOutputs);
  const canPrewarmOutputs = useDetachedCallback(
    () => homeVisible && showOutputsTab && !document.hidden,
    [homeVisible, showOutputsTab],
  );
  const preloadOutputs = useCallback(() => {
    void homeOutputsPanel.preload().catch(() => undefined);
    return homeOutputs.prewarm(canPrewarmOutputs);
  }, [homeOutputs, canPrewarmOutputs]);
  const initialRightTab = useCallback(
    () => readAssistantPanelTab(undefined, { allowOutputs: showOutputsTab }),
    [showOutputsTab],
  );
  const closeRightOverlay = useCallback(() => setOverlay(null), []);
  useEffect(() => {
    if (showOutputsTab) return;
    if (rightTabControlRef.current?.getTab() === "outputs") {
      rightTabControlRef.current.setTab(readAssistantPanelTabOrder()[0]);
    }
    setOverlay((current) => (current === "outputs" ? null : current));
  }, [showOutputsTab]);
  const [tasksSummary, setTasksSummary] = useState<HomeTasksTabSummary>({
    runningCount: 0,
    waitingCount: 0,
    waitingThreadId: null,
    unreadDoneCount: 0,
  });
  const renderAssistantTasksTabBadge = useCallback(
    (fallback: ReactNode, variant: "pill" | "overlay") => (
      <AssistantNeedsYouTabBadge
        variant={variant}
        fallback={fallback}
        mattersEnabled={mattersEnabled}
        unreadDoneCount={tasksSummary.unreadDoneCount}
      />
    ),
    [mattersEnabled, tasksSummary.unreadDoneCount],
  );
  const [rightRailVisible, setRightRailVisible] = useState(true);
  const computerScopeKey = workbenchSidebarScopeKey({ surface, assistantThreadId });
  const sidebarOpen = Boolean(sidebarExpanded && computerScopeKey && sidebarScopeKey === computerScopeKey);
  const panelsAvailable = surface === "home" && !sidebarOpen;
  const inbox = useService(IAssistantInbox);
  const pullRequestViewer = useService(IPullRequestViewerService);
  const assistantMatters = useService(IAssistantMatters);
  const localGitDiff = useService(ILocalGitDiffDrawer);
  const mainRouterIdForReset = state.agent?.mainRouterConversationId ?? "";
  const prevMainRouterIdRef = useRef(mainRouterIdForReset);
  useEffect(() => {
    service.configureMattersEnabled?.(mattersEnabled, homeVisible);
    if (!mattersEnabled) {
      assistantMatters.deactivate();
    } else {
      void matterFocusOverlay.preload().catch(() => undefined);
    }
  }, [assistantMatters, homeVisible, mattersEnabled, service]);
  const [matterProgressHost, setMatterProgressHost] = useState<HTMLDivElement | null>(null);
  const [matterActionsHost, setMatterActionsHost] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const prev = prevMainRouterIdRef.current;
    prevMainRouterIdRef.current = mainRouterIdForReset;
    if (prev && mainRouterIdForReset && prev !== mainRouterIdForReset && assistantMatters.store.selectedMatterId) {
      assistantMatters.exitMatter();
    }
  }, [assistantMatters, mainRouterIdForReset]);
  const promptDebug = useService(IAssistantPromptDebug);
  const timeZone = useService(IAssistantTimeZone);
  const resolveCurrentDraft = useCallback(
    (routerId: string): LightTrialDraftBinding | null => {
      if (!routerId) {
        const draftStore = service.draft.store;
        return {
          routerId: "",
          revision: service.draft.draftRevision,
          text: draftStore.text,
          attachmentIds: draftStore.attachments.map((item) => item.id),
          attachmentFiles: draftStore.attachments.map((item) =>
            service.draft.localAttachmentFile?.(item.id),
          ),
        };
      }
      const targetThread = service.routerResources(routerId)?.thread;
      if (!targetThread) return null;
      const threadStore = targetThread.store;
      return {
        routerId,
        threadId: threadStore.thread.id,
        revision: targetThread.composerDraftRevision,
        text: threadStore.text,
        attachmentIds: [
          ...threadStore.attachments.map((item) => `att:${item.id}`),
          ...threadStore.websiteComments.map((item) => `comment:${item.id}`),
        ],
      };
    },
    [service],
  );
  const resolveLightTrialOpenOptionsRef = useRef<
    () => ReturnType<typeof lightTrialController.resolveOpenOptions>
  >(() => null);
  const computers = useService(IComputers);
  const { install: agentInstall, dialog: agentInstallDialog } = useAssistantAgentInstall(
    service,
    workbench,
    computers,
    timeZone,
    routerTabs,
    {
      resolveCurrentDraft,
      resolveLightTrialOpenOptions: () => resolveLightTrialOpenOptionsRef.current(),
    },
  );
  const localeSync = useService(IAssistantLocale);
  const initialDraftSelected = !localDraft && state.command === "initialize" &&
    (!state.selectedRouterConversationId || state.selectedRouterConversationId === (state.initialTargetRouterConversationId || state.agent?.mainRouterConversationId));
  const pendingInitialDraft = initialDraftSelected && state.command === "initialize" ? state.pendingInitialDraft : null;
  const thread = state.command === "initialize" && initialDraftSelected ? null : service.thread;
  const standaloneInitialDraft = !localDraft && Boolean(pendingInitialDraft) && !thread;
  const homeBootstrapPending =
    !state.homeReady && state.phase !== "failed" && state.phase !== "signed_out";
  const loadFailure = assistantLoadFailure({
    assistant: state,
    computers: computersDirectoryState,
    agents: agentManagementState.directory,
    tasks: workbenchState,
  });
  const firstLoadFailed =
    state.phase === "failed" && !state.homeReady &&
    !localDraft && !thread && !standaloneInitialDraft;
  const { retrying: loadRetrying, retry: retryLoad } = useAssistantLoadRetry(service, workbench);
  const transitionAttachmentRecovery = useMemo(() => ({
    reupload: (id: string) => { setupComposerDraft.reupload(id); },
    replace: (id: string, file: File) => { setupComposerDraft.replace(id, file); },
  }), [setupComposerDraft]);
  const catchUpThread = localDraft ? null : thread;
  const catchUp = useAssistantCatchUp(catchUpThread, homeVisible);
  const activeReadOnlyPreview =
    homeBootstrapPending &&
    !localDraft &&
    !thread &&
    !standaloneInitialDraft &&
    previewState.status === "preview"
      ? previewState.preview
      : null;
  const checkingLastScreenPreview =
    homeBootstrapPending &&
    !localDraft &&
    !thread &&
    !standaloneInitialDraft &&
    previewState.status === "checking";
  const showAssistantEmptyState = !standaloneInitialDraft && !activeReadOnlyPreview && state.replies.length === 0;
  const settings = service.settings ?? undefined;
  const mainRouterId = state.agent?.mainRouterConversationId ?? "";
  // Kept Router panes are keyed by Router conversation; a pane shows its current Thread.
  const openRouterIdSet = useMemo(() => {
    const ids = new Set<string>();
    for (const router of state.agent?.routers ?? []) ids.add(router.routerConversationId);
    for (const id of tabs.openTabOrder) {
      if (!tabs.drafts[id] && id) ids.add(id);
    }
    return ids;
  }, [state.agent?.routers, tabs.drafts, tabs.openTabOrder]);
  const activeRouterId = !localDraft && thread ? state.selectedRouterConversationId : "";
  const showMainDraft = state.homeReady && !localDraft &&
    !standaloneInitialDraft && !activeReadOnlyPreview && !checkingLastScreenPreview &&
    ((!thread && !state.selectedRouterConversationId) || initialDraftSelected);
  const mainComposerActive = homeVisible && surface === "home" && (
    showMainDraft || standaloneInitialDraft ||
    (activeRouterId !== "" && activeRouterId === mainRouterId)
  );
  const {
    placeholder: mainPlaceholder,
    onConfirmed: onMainInputConfirmed,
  } = useAssistantComposerPlaceholder(
    t,
    Boolean(standaloneComputerCatalog),
    mainComposerActive,
    () => Boolean(thread
      ? thread.store.text || thread.store.attachments.length || thread.store.websiteComments.length
      : standaloneInitialDraft
        ? service.store.text || setupComposerDraft.store.attachments.length
        : service.draft.store.text || service.draft.store.attachments.length),
  );
  const mainComposerLabels = useMemo(
    () => ({ ...composerLabels, placeholder: mainPlaceholder }),
    [composerLabels, mainPlaceholder],
  );
  const keptPaneUsageRef = useRef<{ seq: number; lastUsed: Map<string, number>; lastActiveId: string }>({
    seq: 0,
    lastUsed: new Map(),
    lastActiveId: "",
  });
  if (activeRouterId && keptPaneUsageRef.current.lastActiveId !== activeRouterId) {
    keptPaneUsageRef.current.lastActiveId = activeRouterId;
    keptPaneUsageRef.current.seq += 1;
    keptPaneUsageRef.current.lastUsed.set(activeRouterId, keptPaneUsageRef.current.seq);
  }
  const activeKeptEntry = useMemo<KeptRouterPaneEntry | null>(
    () => (activeRouterId && thread ? { id: activeRouterId, thread, settings } : null),
    [activeRouterId, thread, settings],
  );
  const [keptRouterPanes, setKeptRouterPanes] = useState<readonly KeptRouterPaneEntry[]>(() =>
    activeKeptEntry ? [activeKeptEntry] : [],
  );
  const serviceRef = useRef(service);
  useEffect(() => {
    if (serviceRef.current !== service) {
      serviceRef.current = service;
      keptPaneUsageRef.current.lastUsed.clear();
      keptPaneUsageRef.current.lastActiveId = activeRouterId;
      if (activeRouterId) {
        keptPaneUsageRef.current.seq += 1;
        keptPaneUsageRef.current.lastUsed.set(activeRouterId, keptPaneUsageRef.current.seq);
      }
      setKeptRouterPanes(activeKeptEntry ? [activeKeptEntry] : []);
      return;
    }
    setKeptRouterPanes((prev) => {
      const base = upsertKeptRouterPane(
        prev,
        openRouterIdSet,
        mainRouterId,
        activeKeptEntry,
        keptPaneUsageRef.current.lastUsed,
      );
      const filtered = base.filter(
        (entry) => entry.id === activeKeptEntry?.id || Boolean(service.routerResources(entry.id)),
      );
      return filtered.length === base.length ? base : filtered;
    });
  }, [activeKeptEntry, activeRouterId, mainRouterId, openRouterIdSet, service, state.routerThreadRevision]);
  const renderedKeptRouterPanes = useMemo(() => {
    const base = upsertKeptRouterPane(
      keptRouterPanes,
      openRouterIdSet,
      mainRouterId,
      activeKeptEntry,
      keptPaneUsageRef.current.lastUsed,
    );
    let changed = false;
    const mapped: KeptRouterPaneEntry[] = [];
    for (const entry of base) {
      const latest = service.routerResources(entry.id);
      if (!latest) {
        if (entry.id === activeKeptEntry?.id) {
          mapped.push(entry);
        } else {
          changed = true;
        }
        continue;
      }
      if (latest.thread !== entry.thread || latest.settings !== entry.settings) {
        changed = true;
        mapped.push({ id: entry.id, thread: latest.thread, settings: latest.settings });
        continue;
      }
      mapped.push(entry);
    }
    return changed ? mapped : base;
  }, [activeKeptEntry, keptRouterPanes, mainRouterId, openRouterIdSet, service, state.routerThreadRevision]);
  const retainedPaneThreadsRef = useRef<Map<string, () => void>>(new Map());
  const retainedPaneWorkbenchRef = useRef(workbench);
  useEffect(() => {
    if (retainedPaneWorkbenchRef.current !== workbench) {
      for (const release of retainedPaneThreadsRef.current.values()) release();
      retainedPaneThreadsRef.current.clear();
      retainedPaneWorkbenchRef.current = workbench;
    }
    const nextIds = new Set<string>();
    for (const entry of renderedKeptRouterPanes) {
      const threadId = entry.thread.store.thread.id;
      if (threadId) nextIds.add(threadId);
    }
    for (const [id, release] of [...retainedPaneThreadsRef.current]) {
      if (!nextIds.has(id)) {
        retainedPaneThreadsRef.current.delete(id);
        release();
      }
    }
    for (const id of nextIds) {
      if (!retainedPaneThreadsRef.current.has(id)) {
        retainedPaneThreadsRef.current.set(id, workbench.retainThread(id));
      }
    }
  }, [renderedKeptRouterPanes, workbench]);
  useEffect(() => () => {
    for (const release of retainedPaneThreadsRef.current.values()) release();
    retainedPaneThreadsRef.current.clear();
  }, []);
  const activeDraftId = localDraft ? tabs.activeTabId : "";
  const [visitedDraftIds, setVisitedDraftIds] = useState<readonly string[]>(() =>
    activeDraftId ? [activeDraftId] : [],
  );
  useEffect(() => {
    setVisitedDraftIds((prev) => {
      const valid = prev.filter((id) => Boolean(tabs.drafts[id]));
      if (activeDraftId && !valid.includes(activeDraftId)) {
        return [...valid, activeDraftId];
      }
      return valid.length === prev.length ? prev : valid;
    });
  }, [activeDraftId, tabs.drafts]);
  const renderedDraftIds = useMemo(() => {
    const valid = visitedDraftIds.filter((id) => Boolean(tabs.drafts[id]));
    return activeDraftId && !valid.includes(activeDraftId) ? [...valid, activeDraftId] : valid;
  }, [activeDraftId, tabs.drafts, visitedDraftIds]);
  useEffect(() => {
    if (service.store.homeReady) {
      void service.refresh();
    } else {
      void service.load();
    }
  }, [service]);
  // Loaded with Home, so a new side conversation opens without a gap. A reload that
  // restores one keeps the boot screen until it can render or its error can show.
  const [draftConversationSettled, setDraftConversationSettled] = useState(false);
  useEffect(() => {
    if (!homeVisible) return;
    const settle = () => setDraftConversationSettled(true);
    void routerDraftConversation.preload().then(settle, settle);
  }, [homeVisible]);
  useEffect(() => {
    if (state.homeReady) signalTelemetry("home_data_ms");
  }, [state.homeReady]);
  useSurfaceBootReady(
    ((state.homeReady || state.phase === "failed") &&
      (!localDraft || draftConversationSettled)) ||
      state.phase === "signed_out" ||
      Boolean(activeReadOnlyPreview),
    state.phase === "failed" && !state.homeReady,
  );
  useEffect(() => {
    if (!homeVisible || !state.homeReady) return;
    return scheduleDeferredWhenVisible(1500, () => {
      void timeZone.sync();
      void localeSync.sync();
    });
  }, [homeVisible, state.homeReady, timeZone, localeSync]);
  useEffect(() => {
    if (!panelsAvailable) {
      setOverlay(null);
      if (inbox.store.preview) inbox.closePreview();
      if (inbox.store.selectedId) inbox.select(null);
      if (pullRequestViewer.store.active) pullRequestViewer.close();
    }
  }, [inbox, panelsAvailable, pullRequestViewer]);
  const lastRightPaneDismissRevision = useRef(state.rightPaneDismissRevision);
  useEffect(() => {
    if (lastRightPaneDismissRevision.current === state.rightPaneDismissRevision) return;
    lastRightPaneDismissRevision.current = state.rightPaneDismissRevision;
    setOverlay(null);
    sidebar.clearSuspend(RIGHT_PANE_SUSPEND_TASK_DRAWER);
    sidebar.clearSuspend(RIGHT_PANE_SUSPEND_LOCAL_GIT_DIFF);
    sidebar.clearSuspend(RIGHT_PANE_SUSPEND_INBOX_DETAIL);
    sidebar.clearSuspend(RIGHT_PANE_SUSPEND_PR_DRAWER);
    workbench.closeTaskDrawer();
    if (localGitDiff.store.open) localGitDiff.close();
    if (inbox.store.preview) inbox.closePreview();
    if (inbox.store.selectedId) inbox.select(null);
    if (pullRequestViewer.store.active) pullRequestViewer.close();
  }, [inbox, localGitDiff, pullRequestViewer, sidebar, state.rightPaneDismissRevision, workbench]);
  const handleSelectRightTab = useCallback((nextTab: AssistantRail) => {
    writeAssistantPanelTab(nextTab);
    setOverlay((current) => (current !== null ? nextTab : current));
  }, []);
  const currentRouterThreadIdRef = useRef(state.currentRouterThreadId);
  currentRouterThreadIdRef.current = state.currentRouterThreadId;
  const selectedRouterConversationIdRef = useRef(state.selectedRouterConversationId);
  selectedRouterConversationIdRef.current = state.selectedRouterConversationId;
  const threadRef = useRef(thread);
  threadRef.current = thread;
  const railLocateRequest = useRef<ReturnType<typeof startRailLocateRequest> | null>(null);
  const [locatingTaskId, setLocatingTaskId] = useState("");
  const [locatingMatterId, setLocatingMatterId] = useState("");
  const cancelPendingTaskLocate = useCallback(() => railLocateRequest.current?.cancel(), []);
  useEffect(() => cancelPendingTaskLocate, [cancelPendingTaskLocate]);
  const openSideThread = useCallback((targetThreadId: string) => {
    if (!targetThreadId || targetThreadId === currentRouterThreadIdRef.current) return;
    cancelPendingTaskLocate();
    void workbench.openById(targetThreadId);
  }, [cancelPendingTaskLocate, workbench]);
  const handleOpenConversationTask = useCallback((targetThreadId: string) => {
    if (!targetThreadId || targetThreadId === currentRouterThreadIdRef.current) return;
    if (assistantMatters.store.selectedMatterId) assistantMatters.exitMatter();
    taskDrawerOpenedFromConversationRef.current = targetThreadId;
    acknowledgeHomeTaskUnread(targetThreadId);
    const taskThread = workbench.peekThread(targetThreadId);
    if (
      taskThread &&
      taskThread.status !== "closed" &&
      taskThread.currentRunState !== "failed" &&
      taskThread.progress?.state !== "failed" &&
      (taskThread.progress?.canMarkDone ||
        (taskThread.progress?.section === "needs_me" && taskThread.progress?.state === "finished"))
    ) {
      markHomeTaskPeekRead(targetThreadId, resolveHomeTaskPeekReadToken(taskThread));
      if (taskThread.progress?.canMarkDone) {
        void workbench.taskProgress.markDone(taskThread, true);
      }
    }
    openSideThread(targetThreadId);
  }, [assistantMatters, openSideThread, workbench]);
  const homeVisibleRef = useRef(homeVisible);
  homeVisibleRef.current = homeVisible;
  const surfaceRef = useRef(surface);
  surfaceRef.current = surface;
  const workbenchColumnWidthRef = useRef(workbenchColumnWidth);
  workbenchColumnWidthRef.current = workbenchColumnWidth;
  useEffect(() => {
    const handleDrawerChange = () => {
      const nextId = workbench.store.taskDrawerThreadId;
      const prevId = prevTaskDrawerThreadIdRef.current;
      if (prevId === nextId) return;
      prevTaskDrawerThreadIdRef.current = nextId;
      if (!prevId || nextId) return;
      const openedFromConversation = taskDrawerOpenedFromConversationRef.current === prevId;
      taskDrawerOpenedFromConversationRef.current = null;
      if (!homeVisibleRef.current || surfaceRef.current !== "home") return;
      if (
        liveThreads.store.open ||
        localGitDiff.store.open ||
        inbox.store.selectedId ||
        pullRequestViewer.store.active ||
        inbox.store.preview ||
        sidebar.store.open
      ) {
        return;
      }
      const currentRightTab = rightTabControlRef.current?.getTab() ?? readAssistantPanelTab();
      const colW = workbenchColumnWidthRef.current;
      const shouldRevealTasksTab =
        openedFromConversation &&
        currentRightTab !== "tasks" &&
        getRightInspectorOpen() &&
        (colW === 0 || colW >= ASSISTANT_RAIL_DOCK_MIN_COLUMN_WIDTH);
      if (shouldRevealTasksTab) {
        rightTabControlRef.current?.setTab("tasks");
      }
      if (currentRightTab === "tasks" || shouldRevealTasksTab) {
        homeTaskLocatorRef.current?.(prevId, { settleDelayMs: 220 });
      }
    };
    return subscribe(workbench.store, handleDrawerChange);
  }, [
    getRightInspectorOpen,
    inbox,
    liveThreads,
    localGitDiff,
    pullRequestViewer,
    sidebar,
    workbench,
  ]);
  const handleCloseTaskDetail = useCallback(() => {
    workbench.closeTaskDrawer();
  }, [workbench]);
  const waitTimeZone = useCallback(() => timeZone.ready(), [timeZone]);
  const send = useCallback(async () => {
    await service.send("auto", waitTimeZone);
  }, [service, waitTimeZone]);
  useEffect(() => {
    if (!homeVisible || !state.homeReady || !thread) return;
    return scheduleDeferredWhenVisible(1500, () => {
      void promptDebug.load();
    });
  }, [homeVisible, state.homeReady, thread, promptDebug]);
  // Read the Outputs list once the conversation has loaded and the browser is idle.
  useEffect(() => {
    if (!homeVisible || !state.homeReady || !showOutputsTab) return;
    const controller = new AbortController();
    const cancelDeferred = scheduleDeferredWhenVisible(
      1500,
      () => {
        void retryDynamicImport(() => import("../../../shared/idlePreloadQueue")).then(
          ({ startIdlePreloadQueue }) => {
            if (controller.signal.aborted) return;
            startIdlePreloadQueue({
              signal: controller.signal,
              items: ["outputs"],
              initialDelayMs: 0,
              shouldSkip: () => document.hidden || shouldSkipBackgroundPreload(),
              getDeferDelayMs: () => (thread?.store.phase === "loading" ? 500 : 0),
              run: (_, signal) => homeOutputs.prewarm(() => !signal.aborted && canPrewarmOutputs()),
            });
          },
          () => undefined,
        );
      },
      { shouldRun: () => !homeOutputs.loaded && !shouldSkipBackgroundPreload() },
    );
    return () => {
      cancelDeferred();
      controller.abort();
    };
  }, [canPrewarmOutputs, homeOutputs, homeVisible, showOutputsTab, state.homeReady, thread]);
  const isRouterVisibleNow = useDetachedCallback(() => {
    if (
      !homeVisible ||
      surface !== "home" ||
      state.guestHistory ||
      (panelsAvailable && overlay !== null)
    ) {
      return false;
    }
    const openTaskId = workbench.store.taskDrawerThreadId;
    if (!openTaskId) return true;
    const taskDrawerSplitDocked = Boolean(
      detailDrawerPinned &&
        detailSplitSlot &&
        workbenchColumnWidth > 0 &&
        workbenchColumnWidth - RIGHT_PANEL_MAIN_HARD_MIN_WIDTH >=
          RIGHT_PANEL_TIERS.conversation.minWidth,
    );
    return taskDrawerSplitDocked;
  }, [
    detailDrawerPinned,
    detailSplitSlot,
    homeVisible,
    overlay,
    panelsAvailable,
    state.guestHistory,
    surface,
    workbench,
    workbenchColumnWidth,
  ]);
  useImperativeHandle(visibilityRef, () => ({
    routerVisible: () => !!activeRouterId && isRouterVisibleNow(),
    overlayOpen: panelsAvailable && overlay !== null,
    closeOverlay: () => setOverlay(null),
  }), [activeRouterId, isRouterVisibleNow, overlay, panelsAvailable]);
  const agentDirectoryReady = agentManagementState.directory.phase === "ready";
  const submitting = initialDraftSelected || Boolean(localDraft?.pending);
  const locateNonce = useRef(0);
  const [pendingTaskLocate, setPendingTaskLocate] = useState<{
    nonce: number;
    request: ReturnType<typeof startRailLocateRequest>;
    switchedTab: boolean;
    anchor: ConversationLocateTarget;
    locatingMatterId?: string;
  } | null>(null);
  const pendingTaskLocateRef = useRef(pendingTaskLocate);
  pendingTaskLocateRef.current = pendingTaskLocate;
  const [retainedSuppressRestoreRouterId, setRetainedSuppressRestoreRouterId] = useState("");
  const retainedSuppressRestoreFramesRef = useRef<{ first: number; second: number }>({
    first: 0,
    second: 0,
  });
  const clearRetainedSuppressRestore = useCallback(() => {
    const frames = retainedSuppressRestoreFramesRef.current;
    if (frames.first) cancelAnimationFrame(frames.first);
    if (frames.second) cancelAnimationFrame(frames.second);
    frames.first = 0;
    frames.second = 0;
    setRetainedSuppressRestoreRouterId("");
  }, []);
  const retainSuppressScrollRestore = useCallback(
    (routerId: string) => {
      const frames = retainedSuppressRestoreFramesRef.current;
      if (frames.first) cancelAnimationFrame(frames.first);
      if (frames.second) cancelAnimationFrame(frames.second);
      frames.first = 0;
      frames.second = 0;
      if (!routerId) {
        setRetainedSuppressRestoreRouterId("");
        return;
      }
      setRetainedSuppressRestoreRouterId(routerId);
      // Keep suppressScrollRestore active across the commit & passive effect
      // that consumes `thread.store.scrollTarget` so `useThreadConversationScroll`
      // cannot restore an old scroll position before `detachScroll()` runs.
      frames.first = requestAnimationFrame(() => {
        frames.first = 0;
        frames.second = requestAnimationFrame(() => {
          frames.second = 0;
          setRetainedSuppressRestoreRouterId("");
        });
      });
    },
    [],
  );
  useEffect(() => clearRetainedSuppressRestore, [clearRetainedSuppressRestore]);
  const [, setAttachmentLocatorReadyTick] = useState(0);
  const routerAttachmentLocatorsRef = useRef(
    new Map<string, (attachmentId: string) => boolean>(),
  );
  const routerAttachmentLocatorRefCallbacksRef = useRef(
    new Map<string, (locator: ((attachmentId: string) => boolean) | null) => void>(),
  );
  useEffect(() => {
    const activeIds = new Set(renderedKeptRouterPanes.map((entry) => entry.id));
    for (const id of routerAttachmentLocatorRefCallbacksRef.current.keys()) {
      if (!activeIds.has(id)) {
        routerAttachmentLocatorRefCallbacksRef.current.delete(id);
      }
    }
  }, [renderedKeptRouterPanes]);
  useEffect(
    () => () => {
      routerAttachmentLocatorsRef.current.clear();
      routerAttachmentLocatorRefCallbacksRef.current.clear();
    },
    [],
  );
  const getRouterAttachmentLocatorRef = useCallback(
    (routerConversationId: string) => {
      let callback = routerAttachmentLocatorRefCallbacksRef.current.get(routerConversationId);
      if (!callback) {
        callback = (locator: ((attachmentId: string) => boolean) | null) => {
          if (locator) {
            const hadLocator = routerAttachmentLocatorsRef.current.has(routerConversationId);
            routerAttachmentLocatorsRef.current.set(routerConversationId, locator);
            if (
              !hadLocator &&
              pendingTaskLocateRef.current?.anchor.routerConversationId === routerConversationId
            ) {
              setAttachmentLocatorReadyTick((v) => v + 1);
            }
          } else {
            routerAttachmentLocatorsRef.current.delete(routerConversationId);
          }
        };
        routerAttachmentLocatorRefCallbacksRef.current.set(routerConversationId, callback);
      }
      return callback;
    },
    [],
  );
  const locateRouterId = pendingTaskLocate?.anchor.routerConversationId ?? "";
  const locateTarget = pendingTaskLocate && state.selectedRouterConversationId === locateRouterId
    ? service.routerResources(locateRouterId)?.thread : null;
  // A cached thread can be ready while its pane is hidden or still mounting.
  // Wait one frame after the visible pane commits before running a cross-tab jump,
  // without depending on locator ref churn or requiring unused locator refs.
  const visibleTarget = homeVisible && activeRouterId === locateRouterId &&
    state.currentRouterThreadId === locateRouterId && thread === locateTarget;
  const pendingLocateNonce = pendingTaskLocate?.nonce;
  const pendingLocateSwitchedTab = Boolean(pendingTaskLocate?.switchedTab);
  const [readyLocateNonce, setReadyLocateNonce] = useState<number>();
  useEffect(() => {
    if (pendingLocateNonce === undefined || !pendingLocateSwitchedTab || !visibleTarget || !locateTarget) return;
    const frame = requestAnimationFrame(() => {
      const current = pendingTaskLocateRef.current;
      if (current && current.nonce === pendingLocateNonce && current.request.isCurrent()) {
        setReadyLocateNonce(pendingLocateNonce);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingLocateNonce, pendingLocateSwitchedTab, visibleTarget, locateTarget]);
  const locateView = pendingTaskLocate ? state.routerViews[locateRouterId] : undefined;
  const locateAnchor = pendingTaskLocate?.anchor;
  const locateReplies = pendingTaskLocate
    ? (locateView?.replies ?? state.replies).filter(isPublishedChannelReply) : EMPTY_ROUTER_REPLIES;
  const settledRuns = locateView?.toolSettledRunIds ?? state.toolSettledRunIds;
  const suppressedNativeRuns = locateView?.suppressedNativeReplyRunIds ?? state.suppressedNativeReplyRunIds;
  const handleLocateAsyncStart = useCallback(() => {
    const taskId = pendingTaskLocateRef.current?.request.taskThreadId;
    if (taskId) setLocatingTaskId(taskId);
    const matterId = pendingTaskLocateRef.current?.locatingMatterId;
    if (matterId) setLocatingMatterId(matterId);
  }, []);
  const handleLocateComplete = useCallback(
    (result: "found" | "missing" | "failed") => {
      const routerId = pendingTaskLocateRef.current?.anchor.routerConversationId ?? "";
      if (result === "found" && routerId) {
        retainSuppressScrollRestore(routerId);
      }
      cancelPendingTaskLocate();
    },
    [cancelPendingTaskLocate, retainSuppressScrollRestore],
  );
  useTaskConversationLocate({
    nonce: pendingTaskLocate?.nonce,
    thread: locateTarget,
    ready: Boolean(locateTarget && state.currentRouterThreadId === locateRouterId &&
      (!pendingTaskLocate?.switchedTab || (visibleTarget && readyLocateNonce === pendingTaskLocate.nonce))),
    failed: state.phase === "failed" || state.phase === "signed_out" || Boolean(state.error && !locateTarget),
    anchor: locateAnchor ?? { routerConversationId: "", runId: "" },
    replies: locateReplies,
    prepareReply: locateAnchor && needsTaskConversationReply(locateAnchor, locateReplies, settledRuns)
      ? signal => service.loadTaskReply(locateRouterId, locateAnchor.runId ?? "", signal) : undefined,
    onAsyncStart: handleLocateAsyncStart,
    toolSettledRunIds: settledRuns,
    suppressedNativeReplyRunIds: suppressedNativeRuns,
    locateAttachment: id => routerAttachmentLocatorsRef.current.get(locateRouterId)?.(id) ?? false,
    cancelledBy: pendingTaskLocate?.request.signal,
    isCurrent: () => Boolean(pendingTaskLocate?.request.isCurrent()),
    complete: handleLocateComplete,
  });

  const handoffApi = useService(IHandoffsApi);
  const locateFeedback = useTaskLocateFeedback();
  const handleLocateTaskFromRail = useCallback(
    async (
      taskThreadId: string,
      directTarget: ConversationLocateTarget | null,
      options?: { readonly onArchived?: () => void; readonly locatingMatterId?: string },
    ) => {
      cancelPendingTaskLocate();
      clearRetainedSuppressRestore();
      if (assistantMatters.store.selectedMatterId) {
        assistantMatters.exitMatter();
      }
      const matterId = options?.locatingMatterId ?? "";
      const request = startRailLocateRequest(taskThreadId, routerTabs.store, workbench.store, () => {
        railLocateRequest.current = null;
        setLocatingTaskId("");
        setLocatingMatterId("");
        setPendingTaskLocate(null);
      }, () => locateFeedback("failed"));
      railLocateRequest.current = request;
      const { signal, isCurrent } = request;
      let locating = false;
      try {
        let anchor = directTarget;
        if (!anchor) {
          let located = taskThreadId ? service.resolveLoadedHandoffMessageLocation(taskThreadId) : null;
          if (!located) {
            if (taskThreadId) setLocatingTaskId(taskThreadId);
            located = await handoffApi.locate(taskThreadId, signal);
          }
          anchor = located
            ? {
                routerConversationId: located.routerConversationId,
                messageId: located.messageId,
                ...(located.replyId ? { replyId: located.replyId } : {}),
                ...(located.routerRunId ? { runId: located.routerRunId } : {}),
              }
            : null;
        }
        if (!isCurrent()) return;
        if (!anchor) return locateFeedback("missing");
        const routerId = anchor.routerConversationId;
        const switchedTab = routerTabs.store.activeTabId !== routerId;
        request.expectTab(routerId);
        let result: "opened" | "archived" | "cancelled" = "opened";
        if (routerTabs.store.openTabOrder.includes(routerId)) {
          if (routerTabs.store.activeTabId !== routerId) service.selectTab(routerId);
        } else {
          if (taskThreadId) setLocatingTaskId(taskThreadId);
          if (matterId) setLocatingMatterId(matterId);
          result = await service.openRouterThread(routerId, { signal });
        }
        if (!isCurrent() || result === "cancelled") return;
        if (result === "opened") {
          if (routerTabs.store.activeTabId !== routerId) return locateFeedback("failed");
          if (taskThreadId) acknowledgeHomeTaskUnread(taskThreadId);
          setOverlay(null);
          // Only show the spinner when the target conversation must still load over the network.
          const targetThread = service.routerResources(routerId)?.thread;
          if (!targetThread || targetThread.store.phase !== "ready") {
            if (taskThreadId) setLocatingTaskId(taskThreadId);
            if (matterId) setLocatingMatterId(matterId);
          }
          locating = true;
          setPendingTaskLocate({
            nonce: ++locateNonce.current,
            request,
            anchor,
            switchedTab,
            ...(matterId ? { locatingMatterId: matterId } : {}),
          });
          return;
        }
        if (result === "archived" && options?.onArchived) {
          request.expectTab(routerTabs.store.activeTabId);
          options.onArchived();
          return;
        }
        request.expectTab(routerTabs.store.activeTabId);
        if (taskThreadId) setLocatingTaskId(taskThreadId);
        if (matterId) setLocatingMatterId(matterId);
        const history = anchor.replyId
          ? await service.readHistoricalReply(routerId, anchor.replyId, anchor.runId ?? "", signal, taskThreadId)
          : !anchor.messageId && anchor.runId
            ? await service.readHistoricalReply(routerId, "", anchor.runId, signal, taskThreadId)
            : undefined;
        if (!isCurrent()) return;
        if (!anchor.runId && !anchor.messageId && !anchor.attachmentId && !history?.reply) return locateFeedback("missing");
        if (taskThreadId) acknowledgeHomeTaskUnread(taskThreadId);
        await workbench.openById(routerId, {
          forceDrawer: true,
          messageId: anchor.messageId,
          attachmentId: anchor.attachmentId,
          runId: anchor.runId,
          ...(history ?? {}),
        });
      } catch {
        if (isCurrent()) locateFeedback("failed");
      } finally {
        if (!locating) request.cancel();
      }
    },
    [assistantMatters, cancelPendingTaskLocate, clearRetainedSuppressRestore, handoffApi, locateFeedback, routerTabs, service, workbench],
  );
  const handleLocateTaskByIds = useCallback(
    (taskThreadId: string) => {
      void handleLocateTaskFromRail(taskThreadId, null);
    },
    [handleLocateTaskFromRail],
  );
  const handleLocateMessage = useCallback(
    (target: ConversationLocateTarget, matterId?: string) => {
      void handleLocateTaskFromRail("", target, matterId ? { locatingMatterId: matterId } : undefined);
    },
    [handleLocateTaskFromRail],
  );
  const [questionFocusRequest, setQuestionFocusRequest] = useState<{
    readonly routerConversationId: string;
    readonly replyId: string;
    readonly seq: number;
    readonly customAnswer: boolean;
  } | null>(null);
  const questionFocusSeqRef = useRef(0);
  const handleQuestionFocusHandled = useCallback(() => setQuestionFocusRequest(null), []);
  const handleLocateNeedsYouItem = useCallback(
    (item: NeedsYouItem, options?: { readonly customAnswer?: boolean }) => {
      if (item.kind === "setup-request" && !item.routerConversationId) {
        if (item.taskThreadId) {
          openSideThread(item.taskThreadId);
        }
        return;
      }
      if (item.kind === "question") {
        questionFocusSeqRef.current += 1;
        setQuestionFocusRequest({
          routerConversationId: item.routerConversationId,
          replyId: item.replyId,
          seq: questionFocusSeqRef.current,
          customAnswer: Boolean(options?.customAnswer),
        });
      }
      void handleLocateTaskFromRail(
        "",
        {
          routerConversationId: item.routerConversationId,
          ...(item.runId ? { runId: item.runId } : {}),
          ...(item.referenceMessageId ? { messageId: item.referenceMessageId } : {}),
          ...(item.kind === "question" ? { replyId: item.replyId } : {}),
          attachmentId: item.attachmentId,
          attachmentOnly: true,
        },
        {
          onArchived: () => {
            void service.refreshPendingItems?.();
          },
        },
      );
    },
    [handleLocateTaskFromRail, openSideThread, service],
  );
  useEffect(() => {
    if (!homeVisible || surface !== "home") return;
    const consume = () => {
      const req = consumeLocateAssistantConversationRequest();
      if (!req) return;
      const hasAnchor = Boolean(
        req.routerConversationId &&
          (req.messageId || req.replyId || req.attachmentId || req.runId),
      );
      if (hasAnchor && req.routerConversationId) {
        void handleLocateTaskFromRail(req.taskThreadId ?? "", {
          routerConversationId: req.routerConversationId,
          ...(req.runId ? { runId: req.runId } : {}),
          ...(req.messageId ? { messageId: req.messageId } : {}),
          ...(req.replyId ? { replyId: req.replyId } : {}),
          ...(req.attachmentId ? { attachmentId: req.attachmentId } : {}),
        });
        return;
      }
      if (req.taskThreadId) {
        void handleLocateTaskFromRail(req.taskThreadId, null);
      } else if (req.routerConversationId) {
        if (assistantMatters.store.selectedMatterId) {
          assistantMatters.exitMatter();
        }
        cancelPendingTaskLocate();
        if (req.routerConversationId !== selectedRouterConversationIdRef.current) {
          service.selectTab(req.routerConversationId);
        }
      }
    };
    consume();
    window.addEventListener(LOCATE_ASSISTANT_CONVERSATION_EVENT, consume);
    return () => window.removeEventListener(LOCATE_ASSISTANT_CONVERSATION_EVENT, consume);
  }, [assistantMatters, cancelPendingTaskLocate, handleLocateTaskFromRail, homeVisible, service, surface]);
  const handleLocateInboxBacklinkInConversation = useCallback(
    (backlink: InboxTaskBacklink) => {
      if (assistantMatters.store.selectedMatterId) {
        assistantMatters.exitMatter();
      }
      if (backlink.routerThreadId && (backlink.messageId || backlink.runId)) {
        void handleLocateTaskFromRail(backlink.taskThreadId ?? "", {
          routerConversationId: backlink.routerThreadId,
          runId: backlink.runId ?? "",
          ...(backlink.messageId ? { messageId: backlink.messageId } : {}),
        });
        return;
      }
      cancelPendingTaskLocate();
      if (backlink.routerThreadId && backlink.routerThreadId !== selectedRouterConversationIdRef.current) {
        service.selectTab(backlink.routerThreadId);
      }
    },
    [assistantMatters, cancelPendingTaskLocate, handleLocateTaskFromRail, service],
  );
  const handleOpenInboxBacklink = useCallback(
    (backlink: InboxTaskBacklink) => {
      if (backlink.taskThreadId) {
        openSideThread(backlink.taskThreadId);
        return;
      }
      handleLocateInboxBacklinkInConversation(backlink);
    },
    [handleLocateInboxBacklinkInConversation, openSideThread],
  );
  // Only consult live background tab activity for OTHER currently open tabs; the active tab's
  // real-time status comes directly from `thread.store` (never stale bootstrap `runningRunId`).
  const activeRouterTabId = tabs.activeTabId;
  const otherRouterRunning = tabs.openTabOrder.some(
    (id) => id !== activeRouterTabId && tabs.runActivity[id] === "running",
  );
  // Observe only the files belonging to the mounted editor. In particular, a sent
  // initial draft belongs to its transcript, not to the editable follow-up draft.
  const heroVisible = homeVisible && rightRailVisible && panelsAvailable && !state.guestHistory &&
    (!thread || !!localDraft || (activeRouterTabId === activeRouterId &&
      state.currentRouterThreadId === thread.store.thread.id));
  const routerDraftStore = useMemo(
    () => activeDraftId ? service.composerDraft(routerDraftKey(activeDraftId)).store : null,
    [activeDraftId, service],
  );
  const editorDraft = localDraft ? (localDraft.pending ? null : routerDraftStore)
    : showMainDraft && !submitting ? service.draft.store : null;
  const draftAttachments = useVisibleDerivedStoreFields(
    editorDraft,
    DRAFT_ATTACHMENT_FIELDS,
    heroVisible,
    () => editorDraft ? usableDraftCount(editorDraft.attachments) : 0,
    0,
  );
  const hero = {
    thread: localDraft ? null : thread,
    submitting,
    question: !!activeRouterId && Boolean(tabs.pendingQuestions?.[activeRouterId]),
    suppressed: state.routerViews[activeRouterId]?.suppressedNativeReplyRunIds ??
      state.suppressedNativeReplyRunIds,
    draftKey: localDraft ? `draft:${activeDraftId}` : standaloneInitialDraft ? "initial"
      : activeReadOnlyPreview ? "preview" : "main",
    draftAttachments: standaloneInitialDraft ? usableDraftCount(transitionAttachments.attachments)
      : activeReadOnlyPreview ? usableDraftCount(previewAttachments.attachments) : draftAttachments,
    tasksSummary,
    otherRouterRunning,
    visible: heroVisible,
  };
  const waitingForRouterTab = Boolean(
    !localDraft &&
    !thread &&
    !activeReadOnlyPreview &&
    !state.error &&
    (homeBootstrapPending || state.selectedRouterConversationId),
  );
  const [routerSkeletonReady, setRouterSkeletonReady] = useState(
    () => homeBootstrapPending && !checkingLastScreenPreview && !activeReadOnlyPreview,
  );
  useEffect(() => {
    if (!waitingForRouterTab || checkingLastScreenPreview) {
      setRouterSkeletonReady(false);
      return;
    }
    if (homeBootstrapPending) {
      setRouterSkeletonReady(true);
      return;
    }
    setRouterSkeletonReady(false);
    const timer = window.setTimeout(() => setRouterSkeletonReady(true), 140);
    return () => window.clearTimeout(timer);
  }, [checkingLastScreenPreview, homeBootstrapPending, state.selectedRouterConversationId, waitingForRouterTab]);

  const stableOpenSettings = onOpenSettings;
  const capabilitiesContextKey = activeDraftId
    ? `draft:${activeDraftId}`
    : state.selectedRouterConversationId
      ? `router:${state.selectedRouterConversationId}:${state.currentRouterThreadId}`
      : "initial";
  const activeLightTrialScopeKey = activeDraftId
    ? `draft:${activeDraftId}`
    : activeRouterId
      ? `router:${activeRouterId}:${thread?.store.thread.id ?? ""}`
      : "initial";
  const mainThreadId =
    renderedKeptRouterPanes.find((entry) => entry.id === mainRouterId)?.thread.store.thread.id ??
    mainRouterId;
  const lightTrialController = useAssistantLightTrial({
    accountId: service.account.id,
    scopeKey: activeLightTrialScopeKey,
    suspended: Boolean(
      !activeLightTrialScopeKey ||
        standaloneInitialDraft ||
        localDraft?.pending,
    ),
    handoffOnSuspend: standaloneInitialDraft,
    pendingMainLaunch: Boolean(
      state.pendingInitialDraft || state.command === "initialize",
    ),
    mainThreadId,
    pendingMainUserText: pendingInitialDraft?.text ?? "",
    resolveCurrentDraft,
    onTurnRecorded: agentInstall.invalidateRetryOptions,
  });
  resolveLightTrialOpenOptionsRef.current = lightTrialController.resolveOpenOptions;
  const activeLightTrial = lightTrialController.activeTrial;
  const handedOffLightTrial = lightTrialController.handedOffTrial;
  const clearLightTrial = lightTrialController.clear;
  const handoffLightTrialToMain = lightTrialController.handoffToMain;
  const rollbackLightTrialHandoff = lightTrialController.rollbackHandoff;
  const recordLightTrialTurn = lightTrialController.recordTurn;
  const primarySetupController = usePrimarySetupGuidanceController({
    accountId: service.account.id,
    computers,
    openAgentAuthSetup: agentInstall.openAgentAuthSetup,
  });
  const primarySetupGuidance = primarySetupController.guidance;
  const recordPrimarySetupGuidance = primarySetupController.record;
  const clearPrimarySetupGuidance = primarySetupController.clear;
  const handleOpenPrimaryAuth = primarySetupController.openAuth;
  const openSetupStarter = primarySetupController.openSetupStarter;
  const evaluatePrimarySetupSnapshot = primarySetupController.evaluateSnapshot;
  const profile = useVisibleSnapshot(useService(IAssistantRouterProfile).store, homeVisible);
  const draftSelection = useVisibleSnapshot(
    service.draft.store,
    homeVisible,
  ).selection;
  const initialPrimarySendBlock = usePrimaryRouterSendBlock({
    installation: agentInstall.installation,
    agentState: state.agent,
    target: draftSelection,
    isInitialDraft: !state.agent?.mainRouterConversationId,
    hasSavedRouterProfile: Boolean(profile.profile),
  });
  // Source catalogs live outside the Agent directory. Subscribe to the existing
  // stores as a group, without observing Agents or requesting catalogs.
  const sourceStores = useMemo(() => proxy(Object.fromEntries(
    Object.keys(agentManagementState.agentsByComputer).map(computerId => [
      computerId,
      Object.fromEntries(workbench.management.agents(computerId).map(agent => [
        agent.ref.agentKey, agent.sources.store,
      ])),
    ]),
  )), [agentManagementState.agentsByComputer, workbench.management]);
  const settingsNeedsAttention = primarySettingsAttention({
    ready: state.homeReady && state.phase === "ready" &&
      agentInstall.installation === "installed" && computersDirectoryState.synced &&
      !computersDirectoryState.refreshing && !computersDirectoryState.error &&
      agentDirectoryReady && !agentManagementState.directory.refreshing && !agentManagementState.directory.error &&
      profile.phase !== "loading" && profile.phase !== "error" && !profile.refreshing && !profile.saving,
    assistant: state.agent,
    routerProfile: profile.phase === "ready" ? profile.profile : undefined,
    routerProfileState: profile.phase === "ready" ? profile.profileState : undefined,
    computers: computersDirectoryState.computers,
    agentsByComputer: agentManagementState.agentsByComputer,
    sourcesByComputer: useVisibleSnapshot(sourceStores, homeVisible),
  });
  const sendWithLightTrialClear = useCallback(async () => {
    clearLightTrial();
    await send();
  }, [clearLightTrial, send]);
  const sendMainInput = useCallback(async () => {
    await service.send("auto", waitTimeZone, onMainInputConfirmed);
  }, [onMainInputConfirmed, service, waitTimeZone]);
  const handleHandoffConversationLightTrial = useCallback(
    (targetThreadId: string) => handoffLightTrialToMain({ threadId: targetThreadId }),
    [handoffLightTrialToMain],
  );
  const createWorkspaceDialog = useCreateWorkspaceDialog();
  const handleConfigureFromLightTrial = useCallback(() => {
    workbench.navigate("computers");
    if (createWorkspaceDialog) {
      createWorkspaceDialog.open("cloud");
      return;
    }
    lightTrialController.configureFromTrial(agentInstall);
  }, [agentInstall, createWorkspaceDialog, lightTrialController, workbench]);
  const handlePreloadConfigureFromLightTrial = useCallback(() => {
    createWorkspaceDialog?.preload();
  }, [createWorkspaceDialog]);
  const activeThreadPhase = useVisibleDerivedStoreFields(
    thread ? thread.store : null,
    ACTIVE_THREAD_PHASE_FIELDS,
    homeVisible,
    () => thread?.store.phase ?? "ready",
    "ready",
  );
  const restoredSignedOutTrialAccountRef = useRef<string>("");
  useEffect(() => {
    if (!homeVisible || !state.homeReady || waitingForRouterTab || activeDraftId) return;
    if (thread && activeThreadPhase !== "ready") return;
    if (restoredSignedOutTrialAccountRef.current === service.account.id) return;
    restoredSignedOutTrialAccountRef.current = service.account.id;
    const restoredTurns = consumeSignedOutLightTrialTurns({
      accountId: service.account.id,
    });
    if (!restoredTurns || restoredTurns.length === 0) return;
    if (restoredTurns.some((turn) => turn.starterId === "casual-chat")) {
      markCasualChatOpeningSeen();
    }
    if (thread && thread.store.messages.length > 0) return;
    if (!activeLightTrialScopeKey) return;
    lightTrialController.restoreTurns(restoredTurns, {
      scopeKey: activeLightTrialScopeKey,
      routerId: activeRouterId,
    });
  }, [
    activeDraftId,
    activeLightTrialScopeKey,
    activeRouterId,
    activeThreadPhase,
    homeVisible,
    lightTrialController,
    service.account.id,
    state.homeReady,
    thread,
    waitingForRouterTab,
  ]);
  useEffect(() => {
    if (!homeVisible || !state.homeReady || !agentDirectoryReady) return;
    if (agentInstall.installation === "unknown") return;
    const intent = consumeSignedOutPostLoginIntent();
    if (intent !== "setup-computer") return;
    if (agentInstall.installation !== "installed") {
      handleConfigureFromLightTrial();
    }
  }, [
    agentDirectoryReady,
    agentInstall.installation,
    handleConfigureFromLightTrial,
    homeVisible,
    state.homeReady,
  ]);
  const handleStageCapabilityPrompt = useCallback(
    (prompt: string) => {
      service.stagePrompt(prompt);
    },
    [service],
  );
  const handleSelectOpeningStarter = useCallback(
    async (
      prompt: string,
      targetRouterId: string,
      starterId?: LightTrialStarterId,
      scopeKey?: string,
      allowLightTrial = false,
    ): Promise<boolean> => {
      if (starterId === "setup-agent") {
        openSetupStarter({
          installation: agentInstall.installation,
          agentReady: agentInstall.agentReady,
          openAddComputer: createWorkspaceDialog
            ? handleConfigureFromLightTrial
            : undefined,
          openInstallAgent: () =>
            agentInstall.openInstallAgentDialog({ skipContinuation: true }),
        });
        return true;
      }
      if (
        starterId === "github-repo" &&
        computers.store.githubConnection.connection?.status !== "connected"
      ) {
        const needsComputerSetup = agentInstall.installation !== "installed";
        const trimmedPrompt = prompt.trim();
        return authorizeGitHubWithFeedback(computers, t, {
          nextStep: needsComputerSetup
            ? {
                description: t("assistant.composer.githubHint.connectedNextSetupDesc"),
                actionLabel: t("assistant.opening.trial.configureAction"),
                onAction: handleConfigureFromLightTrial,
              }
            : undefined,
          onConnected: () => {
            if (allowLightTrial && agentInstall.installation !== "installed") {
              recordLightTrialTurn({
                scopeKey: scopeKey ?? activeLightTrialScopeKey,
                routerId: targetRouterId,
                userText: trimmedPrompt,
                source: "starter",
                starterId: "github-repo",
                replyVariant: "github-connected",
              });
            }
          },
        });
      }
      const trimmed = prompt.trim();
      if (!trimmed) return false;
      if (starterId === "casual-chat") {
        // Built-in product introduction never depends on a primary model or sandbox.
        markCasualChatOpeningSeen();
        clearPrimarySetupGuidance(scopeKey ?? capabilitiesContextKey);
        recordLightTrialTurn({
          scopeKey: scopeKey ?? activeLightTrialScopeKey,
          routerId: targetRouterId,
          userText: trimmed,
          source: "starter",
          starterId: "casual-chat",
        });
        return true;
      }
      if (isLightTrialTopicId(starterId)) {
        recordLightTrialTurn({
          scopeKey: scopeKey ?? activeLightTrialScopeKey,
          routerId: targetRouterId,
          userText: trimmed,
          source: "starter",
          starterId,
        });
        return true;
      }
      const sendNow = async () => {
        clearPrimarySetupGuidance(scopeKey ?? capabilitiesContextKey);
        const isMainTarget =
          !targetRouterId ||
          targetRouterId === service.store.agent?.mainRouterConversationId;
        // Launching from the initial draft slot promotes via handoffOnSuspend
        // once pendingInitialDraft starts and rolls back automatically if
        // initialize fails; only an existing main thread hands off upfront.
        const handoffSnapshot =
          targetRouterId && isMainTarget
            ? handoffLightTrialToMain({
                threadId: targetRouterId,
                dedupeTrailingUserText: trimmed,
              })
            : !isMainTarget
              ? (clearLightTrial(), null)
              : null;
        if (starterFolders?.pinned) starterFolders.markUsed(starterFolders.pinned);
        const accepted = await service.sendStarterPrompt(trimmed, waitTimeZone);
        if (accepted) {
          recordComposerTurnSent(undefined, service.account.id);
        } else if (handoffSnapshot) {
          rollbackLightTrialHandoff(handoffSnapshot);
        }
        return accepted;
      };
      if (agentInstall.installation === "installed") {
        const starterBlock = evaluatePrimarySetupSnapshot({
          installation: agentInstall.installation,
          agentState: service.store.agent,
          thread,
          targetRouterId,
          draftSelection: service.draft.store.selection,
        });
        if (starterBlock) {
          recordPrimarySetupGuidance({
            scopeKey: scopeKey ?? capabilitiesContextKey,
            userText: trimmed,
            reason: starterBlock.reason,
          });
          return true;
        }
        return sendNow();
      }
      return new Promise<boolean>((resolve) => {
        let done = false;
        const finish = (v: boolean) => {
          if (!done) {
            done = true;
            resolve(v);
          }
        };
        const intercepted = agentInstall.interceptSend(
          true,
          targetRouterId,
          () => void sendNow().then(finish),
          {
            starterText: trimmed,
            ...(allowLightTrial
              ? {
                  onEmptyAgentLightTrial: () =>
                    recordLightTrialTurn({
                      scopeKey: scopeKey ?? activeLightTrialScopeKey,
                      routerId: targetRouterId,
                      userText: trimmed,
                      source: "starter",
                      starterId,
                    }),
                }
              : {}),
            onSettled: (outcome) => {
              if (outcome === "light-trial") finish(true);
              else if (outcome !== "sent") finish(false);
            },
          },
        );
        if (!intercepted) void sendNow().then(finish);
      });
    },
    [
      activeLightTrialScopeKey,
      capabilitiesContextKey,
      clearPrimarySetupGuidance,
      computers,
      createWorkspaceDialog,
      agentInstall,
      clearLightTrial,
      evaluatePrimarySetupSnapshot,
      handleConfigureFromLightTrial,
      handoffLightTrialToMain,
      openSetupStarter,
      recordLightTrialTurn,
      recordPrimarySetupGuidance,
      rollbackLightTrialHandoff,
      service,
      starterFolders,
      t,
      thread,
      waitTimeZone,
      workbench,
    ],
  );
  const handleFocusComposerAfterCapabilitySelect = useCallback(() => {
    service.focusComposer();
  }, [service]);
  const {
    openCapabilitiesModal,
    preloadCapabilitiesModal,
    capabilitiesModal,
  } = useEmptyCapabilitiesPromptLibrary({
    visible: homeVisible,
    contextKey: capabilitiesContextKey,
    onStagePrompt: handleStageCapabilityPrompt,
    onFocusComposerAfterSelect: handleFocusComposerAfterCapabilitySelect,
  });

  useEffect(() => {
    if (state.agent) {
      syncImConnectionState(state.agent.bindings, true, service.account.id);
    }
  }, [service.account.id, state.agent]);

  const capabilitiesContextReady =
    homeVisible && state.homeReady && !waitingForRouterTab;
  const wasHomeVisibleRef = useRef(homeVisible);
  useEffect(() => {
    if (wasHomeVisibleRef.current && !homeVisible) {
      clearPendingOpenPromptTemplatesRequest();
      clearPendingOpenWorkflowPalette();
    }
    wasHomeVisibleRef.current = homeVisible;
  }, [homeVisible]);
  useEffect(() => {
    if (capabilitiesContextReady) retryOpenWorkflowPalette();
  }, [capabilitiesContextReady]);

  useEffect(() => {
    if (!homeVisible) return;
    if (capabilitiesContextReady) {
      if (consumePendingOpenPromptTemplatesRequest()) {
        openCapabilitiesModal(null);
      }
    } else if (hasPendingOpenPromptTemplatesRequest()) {
      preloadCapabilitiesModal();
    }
    return subscribeOpenPromptTemplatesRequest(() => {
      if (capabilitiesContextReady) {
        consumePendingOpenPromptTemplatesRequest();
        openCapabilitiesModal(null);
      } else {
        preloadCapabilitiesModal();
      }
    });
  }, [
    capabilitiesContextReady,
    homeVisible,
    openCapabilitiesModal,
    preloadCapabilitiesModal,
  ]);

  const historicalTaskDiscovery = useListedThreads(
    useCallback(
      ({ byId, sections, counts }) =>
        computeHistoricalTaskDiscoveryState({
          workbenchThreads: [...byId.values()],
          workbenchLoading: workbenchState.loading,
          workbenchThreadsFromNetwork: workbenchState.threadsFromNetwork,
          showRouterThreads: workbenchViewState.showRouterThreads,
          progressSections: sections,
          progressCounts: counts,
        }, "placeholder"),
      [workbenchState.loading, workbenchState.threadsFromNetwork, workbenchViewState.showRouterThreads],
    ),
    homeVisible,
  );
  const mainDraftHasStartedConversation = Boolean(
    state.pendingInitialDraft ||
      (state.agent?.routers.length ?? 0) > 0 ||
      Boolean(state.agent?.routersNextAfter),
  );
  const allowInitialLightTrial = canStartLightTrial({
    isMainConversation: !localDraft && !state.selectedRouterConversationId,
    hasAgentState: Boolean(state.agent),
    hasStartedConversation: mainDraftHasStartedConversation,
    historyKnown: historicalTaskDiscovery.known,
    historicalTaskCount: historicalTaskDiscovery.count,
    hasRetainedSetupState:
      state.agent?.setupState === retainedProfileUnavailable ||
      state.agent?.setupState === retainedTargetUnavailable,
  });
  const chatSetup = useAssistantChatSetup({
    service,
    workbench,
    computers,
    install: agentInstall,
    available: allowInitialLightTrial,
    trial: activeLightTrial?.scopeKey === "initial" ? activeLightTrial : null,
    resolveCurrentDraft,
    recordTurn: recordLightTrialTurn,
  });
  const { agentLabel: setupAgentLabel, freePlan: setupFreePlan } = chatSetup;
  const setupPlace = chatSetup.setup?.phase === "ready" && !chatSetup.setup.requestReturned
    ? chatSetup.setup.place
    : null;
  // The summary heads the conversation the setup started, not later ones.
  const [setupThreadId, setSetupThreadId] = useState("");
  if (setupPlace && mainThreadId && !setupThreadId) setSetupThreadId(mainThreadId);
  const setupSummary = useMemo(
    () => setupPlace
      ? <AssistantChatSetupSummarySlot place={setupPlace} agentLabel={setupAgentLabel} freePlan={setupFreePlan} />
      : null,
    [setupAgentLabel, setupFreePlan, setupPlace],
  );
  const lightTrialPrelude = useMemo(
    () =>
      handedOffLightTrial ? (
        <AssistantEmptyOpeningSlot
          resetKey={`prelude:${handedOffLightTrial.accountId}:${handedOffLightTrial.threadId || "pending"}`}
          prelude
          lightTrial={{
            accountId: handedOffLightTrial.accountId,
            scopeKey: handedOffLightTrial.threadId
              ? `router:${handedOffLightTrial.threadId}:${handedOffLightTrial.threadId}`
              : "initial",
            routerId: handedOffLightTrial.threadId,
            turns: handedOffLightTrial.turns,
          }}
        />
      ) : null,
    [handedOffLightTrial],
  );
  const initialDraftTopBanner = useMemo(() => {
    const showPrelude = Boolean(handedOffLightTrial);
    if (showPrelude && setupSummary) {
      return (
        <>
          {lightTrialPrelude}
          {setupSummary}
        </>
      );
    }
    return showPrelude ? lightTrialPrelude : setupSummary;
  }, [handedOffLightTrial, lightTrialPrelude, setupSummary]);
  const handleSelectInitialStarter = useCallback(
    (prompt: string, starterId?: LightTrialStarterId) =>
      handleSelectOpeningStarter(
        prompt,
        "",
        starterId,
        "initial",
        allowInitialLightTrial,
      ),
    [allowInitialLightTrial, handleSelectOpeningStarter],
  );
  const shouldPreloadEmptyOpening = Boolean(
    homeVisible &&
      state.agent &&
      (showAssistantEmptyState ||
        Boolean(localDraft) ||
        Boolean(thread && thread.store.messages.length === 0)),
  );
  useEffect(() => {
    if (!shouldPreloadEmptyOpening) return;
    void assistantEmptyOpening.preload().catch(() => undefined);
    if (!thread && !state.selectedRouterConversationId) {
      void assistantDraftComposer.preload().catch(() => undefined);
      void initialDraftProgressView.preload().catch(() => undefined);
    }
  }, [
    shouldPreloadEmptyOpening,
    state.selectedRouterConversationId,
    thread,
  ]);
  const shouldPreloadInitialPrimaryGuide = Boolean(
    homeVisible && initialPrimarySendBlock,
  );
  useEffect(() => {
    if (!shouldPreloadInitialPrimaryGuide) return;
    void assistantPrimarySetupGuide.preload().catch(() => undefined);
  }, [shouldPreloadInitialPrimaryGuide]);

  const layout = <AssistantHomeLayout
    sidebarOpen={sidebarOpen && companionSplitOpen}
    sidebarCovers={sidebarOpen && !companionSplitOpen}
    overlay={panelsAvailable ? overlay : null}
    onOverlayChange={setOverlay}
    defaultActiveTab={initialRightTab}
    activeTabControlRef={rightTabControlRef}
    onActiveTabChange={handleSelectRightTab}
    profileAccessory={
      <>
        <VoiceCall placement="rail" />
        <BrowserDesk />
      </>
    }
    railDrivers={
      <>
        <HomeInboxBackgroundDriver />
        <HomeTasksBackgroundDriver onTasksSummaryChange={setTasksSummary} />
      </>
    }
    inbox={
      <AssistantInboxPanelWithBacklinks
        renderedKeptRouterPanes={renderedKeptRouterPanes}
        onOpenTaskBacklink={handleOpenInboxBacklink}
        onLocateTaskBacklinkInConversation={handleLocateInboxBacklinkInConversation}
        onOpenRouterThread={onOpenRouterThread}
        onOpenSettings={stableOpenSettings}
      />
    }
    tasks={
      mattersEnabled ? (
        <SurfaceErrorBoundary>
          <Suspense fallback={<ListLoadingSkeleton label={t("assistant.matters.loading")} className="px-1 pt-1" rows={4} />}>
            <homeMattersPanel.Component
              pageVisible={homeVisible}
              progressHost={matterProgressHost}
              actionsHost={matterActionsHost}
              locatingMatterId={locatingMatterId}
              onSelectThread={handleOpenConversationTask}
              onLocateNeedsYouItem={handleLocateNeedsYouItem}
              onLocateMessage={handleLocateMessage}
              onLocateFailed={locateFeedback}
              locateTaskRef={homeTaskLocatorRef}
            />
          </Suspense>
        </SurfaceErrorBoundary>
      ) : (
        <HomeTasksPanel
          locateTaskRef={homeTaskLocatorRef}
          onSelectThread={openSideThread}
          locatingTaskId={locatingTaskId}
          onLocateInConversation={handleLocateTaskByIds}
          onLocateNeedsYouItem={handleLocateNeedsYouItem}
          onCloseDetail={handleCloseTaskDetail}
        />
      )
    }
    outputs={
      showOutputsTab ? (
        <SurfaceErrorBoundary>
          <Suspense fallback={
            <div className="dokod-home-outputs">
              <div className="dokod-home-outputs__scroll">
                <ListLoadingSkeleton label={t("assistant.outputsRail.loading")} className="px-1 pt-1" rows={5} delayMs={0} />
              </div>
            </div>
          }>
            <homeOutputsPanel.Component onCloseOverlay={closeRightOverlay} />
          </Suspense>
        </SurfaceErrorBoundary>
      ) : undefined
    }
    mattersEnabled={mattersEnabled}
    tasksSummary={tasksSummary}
    onPanelVisibleChange={setRightRailVisible}
    renderInboxUnreadBadge={renderAssistantInboxUnreadBadge}
    renderTasksTabBadge={renderAssistantTasksTabBadge}
    renderProfileAvatar={props => <AssistantRailHero {...props} hero={hero} />}
    assistantName={ASSISTANT_DISPLAY_NAME}
    onOpenSettings={stableOpenSettings}
    onPreloadSettings={onPreloadSettings}
    onPreloadOutputs={showOutputsTab ? preloadOutputs : undefined}
    settingsAttention={settingsNeedsAttention}
  >
    {state.guestHistory ? (
      <OverlayErrorBoundary open onDismiss={() => service.closeGuestHistory()}>
        <Suspense fallback={null}>
          <guestConversationDialog.Component service={service} />
        </Suspense>
      </OverlayErrorBoundary>
    ) : null}
    {capabilitiesModal}
    <div className="dokod-assistant-status-pills">
      <div className="dokod-assistant-status-pills__stack">
        {loadFailure && !firstLoadFailed ? (
          <AssistantLoadFailurePill failure={loadFailure} retrying={loadRetrying} onRetry={retryLoad} />
        ) : catchUp.failed ? (
          <AssistantLoadFailurePill failure="conversationStale" retrying={false} onRetry={() => catchUpThread?.retryCatchUp()} />
        ) : null}
        <AssistantSyncPill visible={previewState.syncIndicatorVisible || (catchUp.syncing && !loadFailure)} />
      </div>
    </div>
    {state.returnedDraft && thread && !localDraft ? (
      <NoticeBanner className="chat-recovery" tone="danger" required icon={null}>
        <WorkbenchError layout="compact" className="flex-[1_1_180px]" scene="chat" live="status" message={t("assistant.errors.routerChanged")}>
          <ErrorStateAction onClick={() => service.restoreInitialDraft()}>{t("assistant.conversation.restoreDraft")}</ErrorStateAction>
        </WorkbenchError>
      </NoticeBanner>
    ) : null}
    {renderedDraftIds.map((draftId) => {
      const draftEntry = tabs.drafts[draftId];
      if (!draftEntry) return null;
      const isDraftActive = activeDraftId === draftId;
      return (
        <div
          key={draftId}
          className="chat-pane dokod-assistant-router-pane"
          data-pane-hidden={!isDraftActive ? "true" : undefined}
          aria-hidden={!isDraftActive || undefined}
          inert={!isDraftActive || undefined}
        >
          <PaneVisibilityProvider visible={homeVisible && isDraftActive}>
            <RouterDraftConversationSlot
              agentInstall={agentInstall}
              service={service}
              draftId={draftId}
              draft={draftEntry}
              visible={homeVisible && isDraftActive}
              primarySetupGuidance={
                primarySetupGuidance?.scopeKey === `draft:${draftId}`
                  ? primarySetupGuidance
                  : null
              }
              lightTrial={
                activeLightTrial?.scopeKey === `draft:${draftId}`
                  ? activeLightTrial
                  : null
              }
              onConfigureLightTrial={handleConfigureFromLightTrial}
              onPreloadConfigureLightTrial={handlePreloadConfigureFromLightTrial}
              onClearPrimarySetupGuidance={clearPrimarySetupGuidance}
              onOpenPrimaryAuth={handleOpenPrimaryAuth}
              onOpenSettings={onOpenSettings}
              onPreloadSettings={onPreloadSettings}
              onSend={sendWithLightTrialClear}
              onSelectOpeningStarter={handleSelectOpeningStarter}
            />
          </PaneVisibilityProvider>
        </div>
      );
    })}
    {renderedKeptRouterPanes.map((entry) => {
      const isPaneActive = Boolean(!localDraft && activeRouterId === entry.id);
      const paneVisible = homeVisible && isPaneActive;
      const isMainEntry = entry.id === mainRouterId;
      return (
        <div
          key={entry.id}
          className="chat-pane dokod-assistant-router-pane"
          data-pane-hidden={!isPaneActive ? "true" : undefined}
          aria-hidden={!isPaneActive || undefined}
          inert={!isPaneActive || undefined}
        >
          <PaneVisibilityProvider visible={paneVisible}>
            <AssistantConversation
              progressHostRef={isMainEntry ? setMatterProgressHost : undefined}
              actionsHostRef={isMainEntry ? setMatterActionsHost : undefined}
              agentInstall={agentInstall}
              needsYouVisibleInRail={rightRailVisible}
              onLocateNeedsYouItem={handleLocateNeedsYouItem}
              onOpenMatter={handleOpenMatter}
              key={entry.thread.store.thread.id}
              service={service}
              routerConversationId={entry.id}
              historyKnown={historicalTaskDiscovery.known}
              historicalTaskCount={historicalTaskDiscovery.count}
              thread={entry.thread}
              settings={entry.settings}
              isSelected={isPaneActive}
              visible={paneVisible}
              mainPlaceholder={entry.id === mainRouterId ? mainPlaceholder : undefined}
              preludeBanner={
                entry.id === mainRouterId &&
                handedOffLightTrial &&
                handedOffLightTrial.threadId === entry.thread.store.thread.id
                  ? lightTrialPrelude
                  : null
              }
              topBanner={entry.thread.store.thread.id === setupThreadId ? setupSummary : null}
              onInputConfirmed={entry.id === mainRouterId ? onMainInputConfirmed : undefined}
              lightTrial={
                activeLightTrial?.scopeKey === `router:${entry.id}:${entry.thread.store.thread.id}`
                  ? activeLightTrial
                  : null
              }
              onClearLightTrial={clearLightTrial}
              onHandoffLightTrial={handleHandoffConversationLightTrial}
              onRollbackLightTrialHandoff={rollbackLightTrialHandoff}
              onConfigureLightTrial={handleConfigureFromLightTrial}
              onPreloadConfigureLightTrial={handlePreloadConfigureFromLightTrial}
              primarySetupGuidance={
                primarySetupGuidance?.scopeKey === `router:${entry.id}:${entry.thread.store.thread.id}`
                  ? primarySetupGuidance
                  : null
              }
              onClearPrimarySetupGuidance={clearPrimarySetupGuidance}
              onOpenPrimaryAuth={handleOpenPrimaryAuth}
              suppressScrollRestore={Boolean(
                (pendingTaskLocate && pendingTaskLocate.anchor.routerConversationId === entry.id) ||
                retainedSuppressRestoreRouterId === entry.id,
              )}
              locatorRef={getRouterAttachmentLocatorRef(entry.id)}
              onQuestionFocusHandled={handleQuestionFocusHandled}
              questionFocusRequest={
                questionFocusRequest?.routerConversationId === entry.id
                  ? questionFocusRequest
                  : null
              }
              onOpenAgentThread={handleOpenConversationTask}
              onOpenSettings={onOpenSettings}
              onPreloadSettings={onPreloadSettings}
              onSelectOpeningStarter={handleSelectOpeningStarter}
            />
          </PaneVisibilityProvider>
        </div>
      );
    })}
    {standaloneInitialDraft && pendingInitialDraft ? (
      <InitialDraftProgressSlot
        resetKey={pendingInitialDraft.inputId}
        draft={pendingInitialDraft}
        topBanner={initialDraftTopBanner}
        computerId={draftSelection.computerId}
        followUpText={state.text}
        attachments={transitionAttachments.attachments}
        onFiles={files => { setupComposerDraft.addFiles(files); }}
        onRemoveAttachment={id => { setupComposerDraft.removeAttachment(id); }}
        attachmentRecovery={transitionAttachmentRecovery}
        resolveLocalFile={id => setupComposerDraft.localFile(id)}
        focusRevision={state.composerFocusRevision}
        labels={mainComposerLabels}
        onChangeText={text => service.changeText(text)}
      />
    ) : activeReadOnlyPreview ? (
      <AssistantLastScreenPreviewView
        preview={activeReadOnlyPreview}
        accountId={service.account.id}
        accountDisplayName={service.account.displayName}
        accountAvatarUrl={service.account.avatarUrl}
        composerLabels={composerLabels}
        draftText={state.text}
        onChangeDraftText={text => service.changeText(text)}
        attachments={previewAttachments.attachments}
        onFiles={files => service.addPreviewFiles(files)}
        onRemoveAttachment={id => service.removePreviewAttachment(id)}
      />
    ) : !localDraft && !thread ? (
      <AgentTimelineViewport>
        {waitingForRouterTab ? (
          routerSkeletonReady ? <AssistantLoadingSkeleton /> : null
        ) : firstLoadFailed ? (
          <AssistantEmptyState>
            <AssistantFirstLoadFailure retrying={loadRetrying} onRetry={retryLoad} />
          </AssistantEmptyState>
        ) : showAssistantEmptyState ? (
          state.agent ? (
            <>
              <AssistantEmptyOpeningSlot
                resetKey={`initial:${service.account.id}`}
                disabled={Boolean(state.command)}
                lightTrial={activeLightTrial?.scopeKey === "initial" ? activeLightTrial : null}
                agentInstall={agentInstall}
                chatSetup={chatSetup.shown ? chatSetup : null}
                onConfigureLightTrial={handleConfigureFromLightTrial}
                onPreloadConfigureLightTrial={handlePreloadConfigureFromLightTrial}
                configProps={
                  onOpenSettings
                    ? {
                        service,
                        onOpenSettings,
                        onPreloadSettings,
                      }
                    : undefined
                }
                onSelectStarter={handleSelectInitialStarter}
              />
              {primarySetupGuidance?.scopeKey === "initial" ? (
                <AssistantPrimarySetupGuideSlot
                  resetKey={`primary-setup:initial:${service.account.id}`}
                  guidance={primarySetupGuidance}
                  block={initialPrimarySendBlock}
                  showUnavailableLoginAction={doesUnavailableTargetNeedLogin({
                    focusTarget: initialPrimarySendBlock?.focusTarget ?? null,
                    computers: computersDirectoryState.computers,
                    agentsByComputer: agentManagementState.agentsByComputer,
                  })}
                  onOpenAuth={handleOpenPrimaryAuth}
                  onOpenSettings={
                    onOpenSettings ? () => onOpenSettings("general") : undefined
                  }
                  onPreloadSettings={onPreloadSettings}
                  onResendLatest={(text) => {
                    clearPrimarySetupGuidance("initial");
                    service.changeText(text);
                    void send();
                  }}
                />
              ) : null}
            </>
          ) : (
            <AssistantEmptyState>
              {state.phase === "signed_out" ? (
                <p>
                  {t("assistant.conversation.signedOutPrefix")}
                  <Link className="underline" to="/">
                    {t("assistant.conversation.signedOutLink")}
                  </Link>
                  {t("assistant.conversation.signedOutSuffix")}
                </p>
              ) : null}
            </AssistantEmptyState>
          )
        ) : null}
      </AgentTimelineViewport>
    ) : null}
    {showMainDraft ? <AssistantDraftComposerSlot resetKey={`draft-composer:${service.account.id}`} agentInstall={agentInstall} chatSetup={chatSetup} service={service} labels={mainComposerLabels} hasActiveLightTrial={Boolean(activeLightTrial && activeLightTrial.scopeKey === "initial")} primarySendBlock={initialPrimarySendBlock} onClearPrimarySetupGuidance={clearPrimarySetupGuidance} onSend={sendMainInput} onOpenSettings={onOpenSettings} /> : null}
    {agentInstallDialog}
  </AssistantHomeLayout>;
  return (
    <TaskReportFootersContext.Provider value={reportFooters}>
      {layout}
    </TaskReportFootersContext.Provider>
  );
}

/** The Thread transcript's own skeleton, so loading the Router and then its history reads as one state. */
function AssistantLoadingSkeleton() {
  const { t } = useDokodI18n();
  return <AgentTranscriptSkeleton label={t("assistant.conversation.loadingTranscript")} />;
}

function useConversationTaskTones(threadIds: ReadonlySet<string>, visible: boolean) {
  type Tones = typeof homeTasksUnreadStore.highlightToneById;
  const last = useRef<{
    ids: ReadonlySet<string>;
    highlights: Readonly<Tones>;
    tones: Tones | undefined;
  } | null>(null);
  const active = visible && threadIds.size > 0;
  const listen = useCallback(
    (onChange: () => void) => active
      ? subscribeStoreFields(homeTasksUnreadStore, ["highlightToneById"], onChange)
      : () => {},
    [active],
  );
  const read = () => {
    if (!threadIds.size) return undefined;
    const previous = last.current;
    if (!visible) return previous?.tones;
    const highlights = snapshot(homeTasksUnreadStore).highlightToneById;
    if (previous?.ids === threadIds && previous.highlights === highlights) return previous.tones;
    let tones: Tones | undefined;
    for (const id of threadIds) {
      const tone = highlights[id];
      if (tone) (tones ??= {})[id] = tone;
    }
    if (previous && dequal(previous.tones, tones)) tones = previous.tones;
    last.current = { ids: threadIds, highlights, tones };
    return tones;
  };
  return useSyncExternalStore(listen, read, read);
}

const AssistantConversation = memo(function AssistantConversation({
  progressHostRef,
  actionsHostRef,
  needsYouVisibleInRail,
  onLocateNeedsYouItem,
  onOpenMatter,
  historyKnown,
  historicalTaskCount,
  service,
  agentInstall,
  routerConversationId,
  thread,
  settings,
  isSelected = true,
  visible = true,
  mainPlaceholder,
  preludeBanner,
  topBanner,
  onInputConfirmed,
  lightTrial,
  onClearLightTrial,
  onHandoffLightTrial,
  onRollbackLightTrialHandoff,
  onConfigureLightTrial,
  onPreloadConfigureLightTrial,
  primarySetupGuidance,
  onClearPrimarySetupGuidance,
  onOpenPrimaryAuth,
  suppressScrollRestore = false,
  cornerAction,
  locatorRef: externalLocatorRef,
  questionFocusRequest,
  onQuestionFocusHandled,
  onOpenAgentThread,
  onOpenSettings,
  onPreloadSettings,
  onSelectOpeningStarter,
}: {
  progressHostRef?: Ref<HTMLDivElement>;
  actionsHostRef?: Ref<HTMLDivElement>;
  needsYouVisibleInRail: boolean;
  onLocateNeedsYouItem: (item: NeedsYouItem, options?: { readonly customAnswer?: boolean }) => void;
  onOpenMatter?: (matterId: string, locate?: MatterLocateSource) => void;
  service: AssistantService;
  agentInstall: AssistantAgentInstall;
  historyKnown: boolean;
  historicalTaskCount: number;
  /** The Router conversation this pane shows; `thread` is its current Thread. */
  routerConversationId: string;
  thread: ThreadService;
  settings?: ThreadSettingsService;
  /** Live selection state from the parent Router pane list (never frozen when hidden). */
  isSelected?: boolean;
  visible?: boolean;
  mainPlaceholder?: string;
  preludeBanner?: ReactNode;
  topBanner?: ReactNode;
  onInputConfirmed?: () => void;
  lightTrial: LightTrialConversation | null;
  onClearLightTrial: () => void;
  onHandoffLightTrial?: (threadId: string) => LightTrialHandoffSnapshot | null;
  onRollbackLightTrialHandoff?: (snapshot: LightTrialHandoffSnapshot | null) => void;
  onConfigureLightTrial?: () => void;
  onPreloadConfigureLightTrial?: () => void;
  primarySetupGuidance: PrimaryRouterGuidanceConversation | null;
  onClearPrimarySetupGuidance: (scopeKey?: string) => void;
  onOpenPrimaryAuth: (target: PrimaryRouterFocusTarget | null) => void;
  suppressScrollRestore?: boolean;
  cornerAction?: ReactNode;
  locatorRef?: AttachmentLocator;
  questionFocusRequest?: { readonly replyId: string; readonly seq: number; readonly customAnswer: boolean } | null;
  onQuestionFocusHandled: () => void;
  onOpenAgentThread?: (threadId: string) => void;
  onOpenSettings?: (section?: AssistantSettingsSection) => void;
  onPreloadSettings?: () => void;
  onSelectOpeningStarter: (
    prompt: string,
    targetRouterId: string,
    starterId?: LightTrialStarterId,
    scopeKey?: string,
    allowLightTrial?: boolean,
  ) => boolean | Promise<boolean>;
}) {
  const { t } = useDokodI18n();
  const topbarPinHubSlot = useWorkbenchTopbarPinHubSlot();
  const quoteJumpRef = useRef<((payload: MessageQuotePayload) => void) | null>(null);
  const state = useVisibleSnapshot(service.store, visible),
    threadState = useVisibleSnapshot(thread.store, visible);
  const lastScreenPreview = useService(IAssistantLastScreenPreview);
  const previewSnapshot = useVisibleSnapshot(lastScreenPreview.store, visible);
  const [previewChoiceMessageIds, setPreviewChoiceMessageIds] = useState<ReadonlySet<string>>(() => {
    const baseline = lastScreenPreview.store.handedOffBaseline;
    if (!baseline || baseline.threadId !== thread.store.thread.id || baseline.choiceMessageIds.length === 0) {
      return EMPTY_STRING_SET;
    }
    return new Set(baseline.choiceMessageIds);
  });
  const [enteringTailMessageIds, setEnteringTailMessageIds] = useState<ReadonlySet<string>>(() => {
    const baseline = lastScreenPreview.store.handedOffBaseline;
    if (
      !baseline ||
      baseline.threadId !== thread.store.thread.id ||
      thread.store.phase !== "ready"
    ) {
      return EMPTY_STRING_SET;
    }
    const tailIds = computeHydratedTailMessageIds(baseline.messages, thread.store.messages);
    return tailIds.size > 0 ? tailIds : EMPTY_STRING_SET;
  });
  const consumedTailThreadRef = useRef(
    enteringTailMessageIds.size > 0 ? thread.store.thread.id : "",
  );
  useLayoutEffect(() => {
    const baseline = previewSnapshot.handedOffBaseline;
    if (
      !baseline ||
      baseline.threadId !== threadState.thread.id ||
      threadState.phase !== "ready"
    ) {
      return;
    }
    if (baseline.choiceMessageIds.length > 0 && previewChoiceMessageIds.size === 0) {
      setPreviewChoiceMessageIds(new Set(baseline.choiceMessageIds));
    }
    if (consumedTailThreadRef.current !== threadState.thread.id) {
      consumedTailThreadRef.current = threadState.thread.id;
      const tailIds = computeHydratedTailMessageIds(baseline.messages, threadState.messages);
      if (tailIds.size > 0) {
        setEnteringTailMessageIds(tailIds);
      }
    }
    lastScreenPreview.consumeHandedOffBaseline(threadState.thread.id);
  }, [
    previewChoiceMessageIds.size,
    lastScreenPreview,
    previewSnapshot.handedOffBaseline,
    threadState.messages,
    threadState.phase,
    threadState.thread.id,
  ]);
  useEffect(() => {
    if (enteringTailMessageIds.size === 0) return;
    const timer = window.setTimeout(() => {
      setEnteringTailMessageIds(EMPTY_STRING_SET);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [enteringTailMessageIds]);
  const timeZone = useService(IAssistantTimeZone);
  const workbench = useService(IAgentWorkbench);
  const management = useVisibleSnapshot(workbench.management.store, visible);
  const managedSnapshot = management.agentsByComputer[threadState.thread.agentComputerId]?.[threadState.thread.agentKey];
  const currentAgentNotInstalled =
    !!managedSnapshot &&
    (managedSnapshot.management.state === "not_installed" ||
      (managedSnapshot.availability.status === "unavailable" &&
        managedSnapshot.availability.reason === "not_installed"));
  const autoInstallRefreshRef = useRef("");
  useEffect(() => {
    if (!visible) return;
    if (!currentAgentNotInstalled) {
      autoInstallRefreshRef.current = "";
      return;
    }
    const key = `${threadState.thread.id}:${threadState.thread.agentComputerId}:${threadState.thread.agentKey}`;
    if (autoInstallRefreshRef.current === key) return;
    autoInstallRefreshRef.current = key;
    void service.refresh();
  }, [
    currentAgentNotInstalled,
    service,
    threadState.thread.agentKey,
    threadState.thread.agentComputerId,
    threadState.thread.id,
    visible,
  ]);
  const { inputInspectionEnabled } = useVisibleSnapshot(useService(IAssistantPromptDebug).store, visible);
  const isMainConversation = state.agent?.mainRouterConversationId === routerConversationId;
  const matters = useService(IAssistantMatters);
  const mattersEnabledInPane = useVisibleSnapshot(useService(ISettings).store, visible).preferences.mattersEnabled;
  const showsMatters = isMainConversation && mattersEnabledInPane;
  const mattersActiveInPane = visible && showsMatters;
  const selectedMatterId = useRetainedStoreFields(
    matters.store,
    MATTERS_SELECTED_FIELDS,
    mattersActiveInPane,
    () => matters.store.selectedMatterId,
  );
  const focusedMatterId = showsMatters ? selectedMatterId : "";
  const isMatterOverlayOpen = visible && Boolean(focusedMatterId);
  const openMatterId = isMatterOverlayOpen ? focusedMatterId : "";
  const matterDialogRef = useRef<HTMLDivElement>(null);
  const matterStage = useMatterDialogStage(openMatterId, matterDialogRef, (matterId) => {
    if (isMainConversation) thread.focusMatter?.(matterId);
  });
  const matterShown = openMatterId === matterStage.shownId;
  useEffect(() => {
    if (isMainConversation && matterShown) thread.focusMatter?.(openMatterId);
  }, [isMainConversation, matterShown, openMatterId, thread]);
  useEffect(() => {
    if (!isMainConversation) return;
    return () => thread.focusMatter?.("");
  }, [isMainConversation, thread]);
  const retainedSlice = useRetainedStoreFields(
    matters.store,
    MATTERS_SLICE_FIELDS,
    mattersActiveInPane && Boolean(focusedMatterId),
    () => {
      const { selectedMatterId, sliceById } = snapshot(matters.store);
      return sliceById[selectedMatterId] ?? null;
    },
  );
  const storedSlice = focusedMatterId ? retainedSlice : null;
  const detailTaskThreadId = useRetainedStoreFields(
    matters.store,
    MATTERS_DETAIL_TASK_FIELDS,
    mattersActiveInPane && Boolean(focusedMatterId),
    () => matters.store.detailTaskThreadId,
  );
  const matterLiveTitlesRef = useRef<ReadonlyMap<string, string>>(EMPTY_MATTER_TITLES);
  const matterLiveTitles = useRetainedStoreFields(
    matters.store,
    MATTERS_TITLE_FIELDS,
    mattersActiveInPane,
    () => {
      const next = new Map<string, string>();
      for (const m of matters.store.active) next.set(m.id, m.title);
      for (const m of matters.store.recent) next.set(m.id, m.title);
      for (const m of matters.store.archived) next.set(m.id, m.title);
      if (!matterTitleMapsEqual(matterLiveTitlesRef.current, next)) {
        matterLiveTitlesRef.current = next;
      }
      return matterLiveTitlesRef.current;
    },
  );
  // A loaded conversation opens together with its dialog. It follows the frame when it goes to an older
  // message, takes the place of another Matter, or has a draft whose height is not known yet.
  const matterOpeningRef = useRef({ id: "", withContent: false });
  if (matterOpeningRef.current.id !== openMatterId) {
    matterOpeningRef.current = {
      id: openMatterId,
      withContent:
        Boolean(storedSlice) &&
        !matterStage.shownId &&
        matters.store.sliceLocateTarget?.matterId !== openMatterId &&
        (readMatterComposerHeight(openMatterId) !== undefined || !thread.hasMatterDraft?.(openMatterId)),
    };
  }
  const matterContentActive =
    isMatterOverlayOpen &&
    (storedSlice
      ? matterShown || matterOpeningRef.current.withContent
      : matterShown && matterStage.settledId === openMatterId);
  const focusedMatterSlice = matterContentActive ? storedSlice : null;
  // The dialog and the page behind it take turns as the attachment locator.
  const matterLocatorRef = useRef<((targetId: string) => boolean) | null>(null);
  const matterLocatesRef = useRef(false);
  const attachMatterLocator = useCallback((locator: ((targetId: string) => boolean) | null) => {
    matterLocatorRef.current = locator;
    if (matterLocatesRef.current) assignRef(externalLocatorRef, locator);
  }, [externalLocatorRef]);
  const pageShownRef = useRef(false);
  if (visible && !openMatterId) pageShownRef.current = true;
  // A page that mounts with its dialog already open starts out covered.
  const pageCovered = Boolean(matterStage.shownId) || (Boolean(openMatterId) && !pageShownRef.current);
  useLayoutEffect(() => {
    if (!pageCovered) return;
    matterLocatesRef.current = true;
    if (matterLocatorRef.current) assignRef(externalLocatorRef, matterLocatorRef.current);
    return () => {
      matterLocatesRef.current = false;
      assignRef(externalLocatorRef, null);
    };
  }, [externalLocatorRef, pageCovered]);
  const { recap, service: unreadRecaps } = useUnreadRecap(isMainConversation ? routerConversationId : "", visible);
  const unreadRecap = useMemo(
    () => recap && {
      throughOrdinal: recap.throughOrdinal,
      open: !recap.dismissed,
      toggle: (
        <UnreadRecapToggle
          open={!recap.dismissed}
          onToggle={() => recap.dismissed ? unreadRecaps.reopen(routerConversationId) : void unreadRecaps.dismiss(routerConversationId)}
        />
      ),
      render: ({ laterReplies, laterOverflowed, openMessage }: Parameters<ThreadUnreadRecap["render"]>[0]) => (
        <UnreadRecapCard
          recap={recap}
          laterReplies={laterReplies}
          laterOverflowed={laterOverflowed}
          onOpen={openMessage}
        />
      ),
    },
    [recap, routerConversationId, unreadRecaps],
  );
  const handoffsStoreSnapshot = useVisibleSnapshot(service.handoffs.store, visible);
  const fallbackHandoffs = handoffsStoreSnapshot.handoffs;
  const fallbackRunLinks = handoffsStoreSnapshot.runLinks;
  const routerView = state.routerViews[routerConversationId];
  const isCurrentSelected = isSelected && state.selectedRouterConversationId === routerConversationId;
  const previewImages = useMemo(
    () => isCurrentSelected ? service.previewImages(routerConversationId, threadState.thread.id) : null,
    [isCurrentSelected, service, routerConversationId, threadState.thread.id],
  );
  const basePaneReplies =
    routerView?.replies ?? (isCurrentSelected ? state.replies : EMPTY_ROUTER_REPLIES);
  const panePendingItems = useConversationPendingItems(routerConversationId, visible);
  const panePendingQuestions = panePendingItems.pendingQuestions;
  const baseToolSettledRunIds =
    routerView?.toolSettledRunIds ?? (isCurrentSelected ? state.toolSettledRunIds : undefined);
  const baseSuppressedNativeReplyRunIds =
    routerView?.suppressedNativeReplyRunIds ?? (isCurrentSelected ? state.suppressedNativeReplyRunIds : undefined);
  const baseDispatchReceiptRunIds =
    routerView?.dispatchReceiptRunIds ?? (isCurrentSelected ? state.dispatchReceiptRunIds : undefined);
  const baseFocusedMatterByInputId =
    routerView?.focusedMatterByInputId ?? (isCurrentSelected ? state.focusedMatterByInputId : undefined);
  const baseHandoffs =
    routerView?.handoffs ?? (isCurrentSelected ? fallbackHandoffs : EMPTY_ROUTER_HANDOFFS);
  const baseRunLinks =
    routerView?.runLinks ?? (isCurrentSelected ? fallbackRunLinks : EMPTY_ROUTER_RUN_LINKS);
  const baseGuestConversations =
    routerView?.guestConversations ??
    (isCurrentSelected ? state.guestConversations : EMPTY_GUEST_CONVERSATIONS);
  const sliceContext = useMemo(
    () =>
      focusedMatterSlice?.segments.length
        ? mergeRouterContexts([
            ...focusedMatterSlice.segments.map((segment) => segment.context),
            {
              replies: basePaneReplies,
              handoffs: baseHandoffs,
              runLinks: baseRunLinks,
              guestConversations: baseGuestConversations,
              toolSettledRunIds: baseToolSettledRunIds,
              suppressedNativeReplyRunIds: baseSuppressedNativeReplyRunIds,
              dispatchReceiptRunIds: baseDispatchReceiptRunIds,
              focusedMatterByInputId: baseFocusedMatterByInputId,
              missingReferences: routerView?.missingReferences,
            },
          ])
        : null,
    [
      baseDispatchReceiptRunIds,
      baseFocusedMatterByInputId,
      baseGuestConversations,
      baseHandoffs,
      basePaneReplies,
      baseRunLinks,
      baseSuppressedNativeReplyRunIds,
      baseToolSettledRunIds,
      focusedMatterSlice,
      routerView?.missingReferences,
    ],
  );
  const paneReplies = sliceContext?.replies ?? basePaneReplies;
  const paneToolSettledRunIds = sliceContext?.toolSettledRunIds ?? baseToolSettledRunIds;
  const paneSuppressedNativeReplyRunIds = sliceContext?.suppressedNativeReplyRunIds ?? baseSuppressedNativeReplyRunIds;
  const paneDispatchReceiptRunIds = sliceContext?.dispatchReceiptRunIds ?? baseDispatchReceiptRunIds;
  const paneFocusedMatterByInputId = sliceContext?.focusedMatterByInputId ?? baseFocusedMatterByInputId;
  const handoffs = sliceContext?.handoffs ?? baseHandoffs;
  const runLinks = sliceContext?.runLinks ?? baseRunLinks;
  const paneGuestConversations = sliceContext?.guestConversations ?? baseGuestConversations;
  const paneQuestionReplies = useMemo(() => {
    if (panePendingQuestions.length === 0) return paneReplies;
    const byId = new Map<string, RouterReply>();
    for (const item of panePendingQuestions) byId.set(item.id, item);
    for (const item of paneReplies) byId.set(item.id, item);
    return [...byId.values()];
  }, [panePendingQuestions, paneReplies]);

  const sliceRouterConversationIds = useMemo(() => {
    if (!focusedMatterId || !focusedMatterSlice?.segments.length) return undefined;
    const ids = new Set<string>([routerConversationId]);
    for (const seg of focusedMatterSlice.segments) {
      if (seg.routerConversationId) ids.add(seg.routerConversationId);
    }
    return ids;
  }, [focusedMatterId, focusedMatterSlice, routerConversationId]);

  const dispatches = useMemo(
    () => conversationDispatches(handoffs, routerConversationId, sliceRouterConversationIds),
    [handoffs, routerConversationId, sliceRouterConversationIds],
  );
  const computerDirectory = useVisibleSnapshot(workbench.computers.store.directory, visible);
  const lastComputerId = useListedThreads(
    useCallback(({ byId }) => lastDispatchedComputerId(runLinks, handoffs, byId), [handoffs, runLinks]),
    visible,
  );
  const computerCatalog = useAssistantComputerCatalog(lastComputerId);
  const folderSource = computerCatalog?.folders;
  const agentComputers = useComputers(visible);
  const reportHistoryLookupRef = useRef<ReturnType<
    typeof createTaskReportHistoryLookup<Thread, AgentHandoff>
  > | null>(null);
  if (!reportHistoryLookupRef.current) {
    reportHistoryLookupRef.current = createTaskReportHistoryLookup<Thread, AgentHandoff>(
      (id, thread, handoff) => taskPromptQuery(id, thread, handoff),
    );
  }
  reportHistoryLookupRef.current.update({ threads: readListedThreads(workbench).byId, handoffs });
  useEffect(() => {
    if (!visible) return;
    const sync = () => {
      reportHistoryLookupRef.current?.update({ threads: readListedThreads(workbench).byId, handoffs });
      reportHistoryLookupRef.current?.notify();
    };
    sync();
    return subscribeListedThreads(workbench, sync);
  }, [handoffs, visible, workbench]);
  const reportHistory = useMemo(
    () => ({
      reader: service.taskOriginalPrompts,
      queryFor: (id: string) => reportHistoryLookupRef.current!.queryFor(id),
      subscribe: (id: string, listener: () => void) =>
        reportHistoryLookupRef.current!.subscribe(id, listener),
      assistantAvatar: ASSISTANT_ORIGIN_HISTORY_AVATAR_NODE,
    }),
    [service],
  );
  const selectRunTaskTitles = useCallback(
    ({ byId }: ListedThreads) =>
      projectConversationTasks({
        threads: byId,
        handoffs,
        dispatches,
        runLinks,
        replies: paneReplies,
        currentThreadId: threadState.thread.id,
      }),
    [dispatches, handoffs, paneReplies, runLinks, threadState.thread.id],
  );
  const unavailableTaskIds = useMemo(() => unavailableTaskThreadIds(handoffs), [handoffs]);
  const { runTaskTitles, replyTaskTitles, replyTaskTargets, runTaskTargets, runLinkedThreads } = useListedThreads(selectRunTaskTitles, visible);

  const paneLocallyAnsweredQuestions =
    state.locallyAnsweredQuestions[routerConversationId];
  const paneLocallyAnsweredQuestionOptions =
    state.locallyAnsweredQuestionOptions?.[routerConversationId];
  const supersededQuestionReplyIdsRef = useRef<ReadonlySet<string>>(EMPTY_STRING_SET);
  const supersededQuestionReplyIds = useMemo(() => {
    const ids = new Set<string>();
    if (paneLocallyAnsweredQuestions) {
      for (const reply of paneQuestionReplies) {
        if (reply.question?.pending && reply.id in paneLocallyAnsweredQuestions) {
          ids.add(reply.id);
        }
      }
    }
    if (ids.size === 0) {
      supersededQuestionReplyIdsRef.current = EMPTY_STRING_SET;
      return EMPTY_STRING_SET;
    }
    const prev = supersededQuestionReplyIdsRef.current;
    if (prev.size === ids.size) {
      let same = true;
      for (const id of ids) {
        if (!prev.has(id)) {
          same = false;
          break;
        }
      }
      if (same) return prev;
    }
    supersededQuestionReplyIdsRef.current = ids;
    return ids;
  }, [paneLocallyAnsweredQuestions, paneQuestionReplies]);

  const questionActionDisabled =
    threadState.switchingExecution ||
    threadState.sendUnconfirmed ||
    state.command === "computer-memory-recovery" ||
    Boolean(threadState.thread.readOnlyReason);

  const replyById = useMemo(() => {
    const map = new Map<string, RouterReply>();
    for (const reply of paneQuestionReplies) map.set(reply.id, reply);
    return map;
  }, [paneQuestionReplies]);

  const guestByThreadId = useMemo(() => {
    const map = new Map<string, GuestConversation>();
    for (const entry of paneGuestConversations) map.set(entry.threadId, entry);
    return map;
  }, [paneGuestConversations]);

  const missingReferenceKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const ref of sliceContext?.missingReferences ?? routerView?.missingReferences ?? []) {
      if (ref.refKind && ref.refId) keys.add(`${ref.refKind}\u0000${ref.refId}`);
    }
    return keys;
  }, [routerView?.missingReferences, sliceContext]);

  const referenceHydrationErrors = routerView?.referenceHydrationErrors ?? {};

  useEffect(() => {
    if (paneGuestConversations.length > 0) {
      preloadGuestConversationDialog();
    }
  }, [paneGuestConversations.length]);

  const handleOpenTask = useDetachedCallback(
    (taskThreadId: string) => {
      if (!taskThreadId) return;
      if (isMatterOverlayOpen) {
        matters.controller?.selectTaskDetail(taskThreadId);
        return;
      }
      if (onOpenAgentThread) onOpenAgentThread(taskThreadId);
      else void workbench.openById(taskThreadId);
    },
    [isMatterOverlayOpen, matters, onOpenAgentThread, workbench],
  );
  const handleQuestionLinkClick = useQuestionLinkClick(handleOpenTask);

  // A Matter draft is interactive before its transcript mounts. Keep only the last
  // requested jump for this opening and discard it when the selection changes.
  const matterQuoteJump = useMemo(() => {
    if (!focusedMatterId) return null;
    let jump: ((payload: MessageQuotePayload) => void) | null = null;
    let pending: ConversationQuotePayload | null = null;
    return {
      attach(handler: typeof jump) {
        jump = handler;
        if (handler && pending) {
          const target = pending;
          pending = null;
          handler(target);
        }
      },
      request(payload: ConversationQuotePayload) {
        if (jump) jump(payload);
        else pending = payload;
      },
    };
  }, [focusedMatterId]);
  const handleComposerJumpToQuote = useDetachedCallback(
    (payload: ConversationQuotePayload) => {
      if (!payload.messageId) return;
      if (matterQuoteJump) return matterQuoteJump.request(payload);
      if (quoteJumpRef.current) {
        quoteJumpRef.current(payload);
        return;
      }
      void thread.locateMessage(payload.messageId, [], undefined, payload);
    },
    [matterQuoteJump, thread],
  );

  const renderQuestionCard = useDetachedCallback(
    (reply: RouterReply): ReactNode => {
      if (!reply.question) return null;
      const localAnswer = paneLocallyAnsweredQuestions?.[reply.id];
      const localOptionId = paneLocallyAnsweredQuestionOptions?.[reply.id];
      const question = supersededQuestionReplyIds.has(reply.id)
        ? { ...reply.question, pending: false }
        : reply.question;
      const fullAnswer = reply.question.answerText?.trim() || localAnswer?.trim() || "";
      const resolvedOptionId = reply.question.answerOptionId?.trim() || localOptionId?.trim() || "";
      const { taskTitle, taskThreadId } = resolveQuestionTaskBinding({
        replyId: reply.id,
        runId: reply.runId,
        replyTaskTargets,
        runTaskTargets,
        replyTaskTitles,
        runTaskTitles,
        unavailableTaskIds,
      });
      const canDismiss = reply.question.kind === "owner_decision" && question.pending;
      const canReplyCard = !questionActionDisabled && !threadState.thread.readOnlyReason;
      return (
        <HandoffQuestionView
          attachmentId={questionAttachmentId(reply.id)}
          question={question}
          source={reply.channel}
          createdAt={reply.createdAt}
          taskTitle={taskTitle || undefined}
          answer={fullAnswer || undefined}
          answerOptionId={resolvedOptionId || undefined}
          focusSignal={questionFocusRequest?.replyId === reply.id ? questionFocusRequest.seq : undefined}
          focusCustomAnswer={questionFocusRequest?.replyId === reply.id && questionFocusRequest.customAnswer}
          onFocusHandled={onQuestionFocusHandled}
          disabled={questionActionDisabled || Boolean(state.answeringQuestionOptionIds[reply.id])}
          dismissing={Boolean(state.dismissingQuestionReplyIds[reply.id])}
          onSelect={option => void service.answerQuestion(reply.id, option)}
          onSubmitAnswer={text => void service.answerQuestionText(reply.id, text)}
          onDismiss={canDismiss ? () => void service.dismissQuestion(reply.id, { routerConversationId }) : undefined}
          quote={questionCardQuote({
            question,
            taskTitle: taskTitle || undefined,
            answer: fullAnswer || undefined,
            answerOptionId: resolvedOptionId || undefined,
            labels: questionCardQuoteLabels(t),
          })}
          onReply={canReplyCard ? (quote) => thread.selectReplyQuote(quote) : undefined}
          onPrefetchTask={taskThreadId ? () => {
            preloadTaskDetailDrawers();
            return workbench.prefetchThread(taskThreadId);
          } : undefined}
          onOpenTask={taskThreadId ? () => handleOpenTask(taskThreadId) : undefined}
          onLinkClick={handleQuestionLinkClick}
        />
      );
    },
    [
      handleOpenTask,
      handleQuestionLinkClick,
      paneLocallyAnsweredQuestionOptions,
      paneLocallyAnsweredQuestions,
      questionActionDisabled,
      onQuestionFocusHandled,
      questionFocusRequest,
      replyTaskTargets,
      replyTaskTitles,
      routerConversationId,
      runTaskTargets,
      runTaskTitles,
      service,
      state.answeringQuestionOptionIds,
      state.dismissingQuestionReplyIds,
      supersededQuestionReplyIds,
      t,
      thread,
      threadState.thread.readOnlyReason,
      unavailableTaskIds,
      workbench,
    ],
  );

  const proactiveFollowUpDisabled =
    Boolean(threadState.thread.readOnlyReason) ||
    threadState.switchingExecution ||
    state.command === "computer-memory-recovery";
  const handleProactiveFollowUp = useCallback(
    (prompt: string) => {
      if (
        !thread.store.thread.readOnlyReason &&
        !thread.store.switchingExecution &&
        service.store.command !== "computer-memory-recovery"
      ) {
        service.stagePrompt(prompt);
      }
    },
    [service, thread],
  );

  const canRenderReferenceMessage = useCallback(
    (message: import("../../../shared/chat/conversation").DokodTranscriptMessage): boolean => {
      const ref = message.reference;
      if (!ref?.refKind || !ref.refId) return false;
      const key = `${ref.refKind}\u0000${ref.refId}`;
      if (ref.refKind === "router_reply") {
        const reply = replyById.get(ref.refId);
        if (reply) {
          return Boolean(reply.question || isProactiveSuggestionReply(reply));
        }
        return missingReferenceKeys.has(key) || Boolean(referenceHydrationErrors[key]);
      }
      if (ref.refKind === "guest_conversation") {
        if (guestByThreadId.has(ref.refId)) return true;
        return missingReferenceKeys.has(key) || Boolean(referenceHydrationErrors[key]);
      }
      return missingReferenceKeys.has(key);
    },
    [guestByThreadId, missingReferenceKeys, referenceHydrationErrors, replyById],
  );

  const referenceMessageSignature = useCallback(
    (message: import("../../../shared/chat/conversation").DokodTranscriptMessage): string => {
      const ref = message.reference;
      if (!ref?.refKind || !ref.refId) return "";
      const key = `${ref.refKind}\u0000${ref.refId}`;
      const keyError = referenceHydrationErrors[key];
      if (ref.refKind === "router_reply") {
        const reply = replyById.get(ref.refId);
        if (reply?.question) {
          const localAnswer = paneLocallyAnsweredQuestions?.[reply.id] ?? "";
          const localOptionId = paneLocallyAnsweredQuestionOptions?.[reply.id] ?? "";
          const superseded = supersededQuestionReplyIds.has(reply.id) ? "1" : "0";
          const dismissing = state.dismissingQuestionReplyIds[reply.id] ? "1" : "0";
          const focusSeq = questionFocusRequest?.replyId === reply.id ? questionFocusRequest.seq : 0;
          const { taskTitle, taskThreadId } = resolveQuestionTaskBinding({
            replyId: reply.id,
            runId: reply.runId,
            replyTaskTargets,
            runTaskTargets,
            replyTaskTitles,
            runTaskTitles,
            unavailableTaskIds,
          });
          return `q:${reply.id}:${reply.question.pending ? 1 : 0}:${reply.question.decisionState ?? ""}:${reply.question.answerOptionId ?? ""}:${reply.question.answerText ?? ""}:${localAnswer}:${localOptionId}:${superseded}:${dismissing}:${questionActionDisabled || state.answeringQuestionOptionIds[reply.id] ? 1 : 0}:${focusSeq}:${taskTitle}:${taskThreadId}`;
        }
        if (reply && isProactiveSuggestionReply(reply)) {
          return `p:${reply.id}:${proactiveFollowUpDisabled ? 1 : 0}:${questionActionDisabled ? 1 : 0}:${threadState.thread.status}`;
        }
        if (missingReferenceKeys.has(key)) return `missing:${key}`;
        if (keyError) return `err:${key}:${keyError}`;
        return "";
      }
      if (ref.refKind === "guest_conversation") {
        const entry = guestByThreadId.get(ref.refId);
        if (entry) {
          return `g:${entry.threadId}:${entry.runCount ?? ""}:${entry.displayName ?? ""}:${entry.chatName ?? ""}`;
        }
        if (missingReferenceKeys.has(key)) return `missing:${key}`;
        if (keyError) return `err:${key}:${keyError}`;
        return "";
      }
      return missingReferenceKeys.has(key) ? `missing:${key}` : "";
    },
    [
      guestByThreadId,
      missingReferenceKeys,
      paneLocallyAnsweredQuestionOptions,
      paneLocallyAnsweredQuestions,
      proactiveFollowUpDisabled,
      questionActionDisabled,
      questionFocusRequest,
      referenceHydrationErrors,
      replyById,
      replyTaskTargets,
      replyTaskTitles,
      runTaskTargets,
      runTaskTitles,
      state.answeringQuestionOptionIds,
      state.dismissingQuestionReplyIds,
      supersededQuestionReplyIds,
      threadState.thread.status,
      unavailableTaskIds,
    ],
  );

  const renderReferenceMessage = useCallback(
    (message: import("../../../shared/chat/conversation").DokodTranscriptMessage): ReactNode => {
      const ref = message.reference;
      if (!ref?.refKind || !ref.refId) return null;
      const key = `${ref.refKind}\u0000${ref.refId}`;
      if (ref.refKind === "router_reply") {
        const reply = replyById.get(ref.refId);
        if (reply?.question) return renderQuestionCard(reply);
        if (reply && isProactiveSuggestionReply(reply)) {
          return (
            <ProactiveSuggestionBubble
              reply={reply}
              disabled={proactiveFollowUpDisabled}
              onFollowUp={handleProactiveFollowUp}
              onReply={
                questionActionDisabled || !threadAcceptsInput(threadState.thread.status)
                  ? undefined
                  : (quote) => thread.selectReplyQuote(quote)
              }
            />
          );
        }
      } else if (ref.refKind === "guest_conversation") {
        const entry = guestByThreadId.get(ref.refId);
        if (entry) {
          return (
            <SurfaceErrorBoundary>
              <Suspense fallback={null}>
                <guestConversationEntry.Component service={service} entry={entry} />
              </Suspense>
            </SurfaceErrorBoundary>
          );
        }
      }
      if (missingReferenceKeys.has(key)) {
        return (
          <div className="dokod-alert" role="status">
            <span>{t("common.chat.messages.unrenderableMessage")}</span>
          </div>
        );
      }
      const keyError = referenceHydrationErrors[key];
      if (keyError) {
        return (
          <WorkbenchError
            scene="chat"
            className="px-4 py-2"
            message={keyError}
            onRetry={() => service.retryHydrateReferences?.(routerConversationId)}
          />
        );
      }
      return null;
    },
    [
      guestByThreadId,
      handleProactiveFollowUp,
      missingReferenceKeys,
      proactiveFollowUpDisabled,
      questionActionDisabled,
      referenceHydrationErrors,
      renderQuestionCard,
      replyById,
      routerConversationId,
      service,
      t,
      thread,
      threadState.thread.status,
    ],
  );
  const publishedReplies = useMemo(
    () => paneReplies.filter(isPublishedChannelReply),
    [paneReplies],
  );
  const ownerDecisionRunIds = useMemo<ReadonlySet<string>>(() => {
    const ids = new Set<string>();
    for (const reply of paneQuestionReplies) {
      if (reply.runId && reply.question?.kind === "owner_decision") {
        ids.add(reply.runId);
      }
    }
    return ids.size > 0 ? ids : EMPTY_STRING_SET;
  }, [paneQuestionReplies]);
  const renderMessageAction = useCallback(
    (message: ConversationMessage) => inputInspectionEnabled && message.role === "user" && message.runId
      ? (
        <FallbackErrorBoundary fallback={null}>
          <Suspense fallback={null}>
            <modelInputAction.Component threadId={threadState.thread.id} runId={message.runId} />
          </Suspense>
        </FallbackErrorBoundary>
      ) : null,
    [inputInspectionEnabled, threadState.thread.id],
  );
  const candidateThreadIds = useMemo(() => {
    const ids = new Set<string>();
    for (const h of dispatches) {
      if (h.taskThreadId && h.taskThreadStatus !== "deleted") {
        ids.add(h.taskThreadId);
      }
    }
    for (const h of handoffs) {
      if (h.taskThreadId && h.taskThreadStatus !== "deleted") {
        ids.add(h.taskThreadId);
      }
    }
    for (const link of runLinks) {
      if (link.taskThreadId) ids.add(link.taskThreadId);
    }
    for (const linked of runLinkedThreads) {
      if (linked.threadId) ids.add(linked.threadId);
    }
    for (const reply of paneReplies) {
      if (reply.taskThreadId) ids.add(reply.taskThreadId);
    }
    return ids;
  }, [dispatches, handoffs, paneReplies, runLinkedThreads, runLinks]);
  // Pending questions can arrive before the corresponding reply is loaded.
  const activityThreadIds = useMemo(() => {
    if (paneQuestionReplies === paneReplies) return candidateThreadIds;
    const ids = new Set(candidateThreadIds);
    for (const reply of paneQuestionReplies) {
      if (reply.taskThreadId) ids.add(reply.taskThreadId);
    }
    return ids;
  }, [candidateThreadIds, paneQuestionReplies, paneReplies]);
  const selectRunActivity = useCallback(({ byId, sections }: ListedThreads) => {
    const map: Record<string, ChatAvatarActivity> = {};
    const statusMap: Record<string, TaskExecutionStatus> = {};
    const knownComputerIds =
      computerDirectory.synced
        ? new Set(computerDirectory.computers.map((h) => h.computerId))
        : null;
    const runningThreadIds = new Set<string>();
    const waitingTaskThreadIds = new Set<string>();
    for (const id of activityThreadIds) {
      const s = byId.get(id);
      if (!s) continue;
      const sStatus = resolveThreadExecutionStatus(s, knownComputerIds);
      if (!sStatus) continue;
      statusMap[s.id] = sStatus;
      if (sStatus === "running") runningThreadIds.add(s.id);
      if (sStatus === "waiting") waitingTaskThreadIds.add(s.id);
    }
    const runOrderById = new Map<string, number>();
    threadState.runs.forEach(({ run }, index) => {
      runOrderById.set(run.id, index);
    });
    const latestLinkedRunByTask = new Map<string, string>();
    for (const linked of runLinkedThreads) {
      latestLinkedRunByTask.set(linked.threadId, linked.runId);
    }
    const activeExhaustive = sections.active.loaded && !sections.active.cursor;
    const runningTaskThreadIds = new Set<string>();
    const anchoredTaskThreadIds = new Set<string>();
    const questionTimesByTask = new Map<string, string[]>();
    const addQuestionTime = (taskId: string, at: string) =>
      questionTimesByTask.set(taskId, [...(questionTimesByTask.get(taskId) ?? []), at]);
    for (const handoff of handoffs) {
      if (handoff.taskThreadStatus === "deleted") continue;
      const taskId = handoff.taskThreadId;
      if (taskId && handoff.question?.pending) addQuestionTime(taskId, handoff.updatedAt);
      const resolved = resolveHandoffExecutionStatus(
        handoff,
        taskId ? byId.get(taskId) : undefined,
        knownComputerIds,
        resolveThreadExecutionStatus,
        activeExhaustive,
      );
      if (taskId && resolved) {
        statusMap[taskId] = resolved;
        if (resolved === "waiting") {
          waitingTaskThreadIds.add(taskId);
          runningThreadIds.delete(taskId);
          runningTaskThreadIds.delete(taskId);
        } else if (resolved === "running") {
          runningTaskThreadIds.add(taskId);
          waitingTaskThreadIds.delete(taskId);
        } else {
          runningThreadIds.delete(taskId);
          runningTaskThreadIds.delete(taskId);
          waitingTaskThreadIds.delete(taskId);
        }
      }
      const sourceRunId = handoff.lastRun?.sourceRunId || handoff.sourceRunId;
      const linkedRunId = taskId ? latestLinkedRunByTask.get(taskId) : undefined;
      let activeRunId = sourceRunId;
      if (linkedRunId && linkedRunId !== sourceRunId) {
        const sourceOrder = sourceRunId ? runOrderById.get(sourceRunId) : undefined;
        const linkedOrder = runOrderById.get(linkedRunId);
        if (
          !sourceRunId ||
          (linkedOrder !== undefined && (sourceOrder === undefined || linkedOrder > sourceOrder))
        ) {
          activeRunId = linkedRunId;
        }
      }
      const matchesRouter = sliceRouterConversationIds
        ? sliceRouterConversationIds.has(handoff.routerConversationId)
        : handoff.routerConversationId === routerConversationId;
      if (!matchesRouter || !activeRunId) continue;
      if (taskId) {
        anchoredTaskThreadIds.add(taskId);
      }
      if (resolved === "waiting") {
        map[activeRunId] = "waiting";
      } else if (resolved === "running" && map[activeRunId] !== "waiting") {
        map[activeRunId] = "orchestrating";
      }
    }
    for (const reply of paneQuestionReplies) {
      if (reply.runId && reply.question?.pending && !supersededQuestionReplyIds.has(reply.id)) {
        const isOwnerDecision = reply.question.kind === "owner_decision";
        if (!isOwnerDecision && reply.taskThreadId && statusMap[reply.taskThreadId] === "closed") {
          continue;
        }
        map[reply.runId] = "waiting";
        if (!isOwnerDecision && reply.taskThreadId) {
          statusMap[reply.taskThreadId] = "waiting";
          addQuestionTime(reply.taskThreadId, reply.createdAt);
        }
      }
    }
    for (const [threadId, runId] of latestLinkedRunByTask) {
      if (anchoredTaskThreadIds.has(threadId)) continue;
      if (waitingTaskThreadIds.has(threadId)) {
        map[runId] = "waiting";
      } else if (
        (runningThreadIds.has(threadId) || runningTaskThreadIds.has(threadId)) &&
        map[runId] !== "waiting"
      ) {
        map[runId] = "orchestrating";
      }
    }
    const resumed = new Set<string>();
    for (const [taskId, askedAt] of questionTimesByTask) {
      const task = byId.get(taskId);
      if (
        task &&
        statusMap[taskId] === "waiting" &&
        resolveThreadExecutionStatus(task, knownComputerIds) === "running" &&
        isWorkingSinceQuestions(task.progress, askedAt)
      ) {
        statusMap[taskId] = "running";
        resumed.add(taskId);
      }
    }
    return { runActivities: map, taskStatuses: statusMap, resumedTaskIds: resumed };
  }, [
    handoffs,
    computerDirectory.computers,
    computerDirectory.synced,
    paneQuestionReplies,
    activityThreadIds,
    sliceRouterConversationIds,
    threadState.runs,
    supersededQuestionReplyIds,
    routerConversationId,
    runLinkedThreads,
  ]);
  const { runActivities, taskStatuses, resumedTaskIds } = useListedThreads(selectRunActivity, visible);
  const selectTaskPlacements = useCallback(({ byId }: ListedThreads) => {
    if (candidateThreadIds.size === 0) {
      return { taskEnvironments: undefined, handoffAgents: undefined };
    }
    const latestHandoffByTask = latestTaskHandoffs(
      [...Object.values(state.routerViews).map((view) => view.handoffs), fallbackHandoffs, handoffs],
      candidateThreadIds,
    );
    const handoffAgents = handoffTaskAgents(latestHandoffByTask);

    const computerById = new Map<string, WorkspaceEnvironmentSource>();
    for (const computer of computerDirectory.computers) {
      computerById.set(computer.computerId, computer);
    }
    if (!hasMixedWorkspaceEnvironments(computerById.values())) {
      return { taskEnvironments: undefined, handoffAgents };
    }

    const environmentsMap: Record<string, TaskWorkspaceEnvironment> = {};
    for (const taskId of candidateThreadIds) {
      const taskThread = byId.get(taskId);
      const latestHandoff = latestHandoffByTask.get(taskId);
      const workspaceComputerId =
        taskThread?.workspaceComputerId ||
        latestHandoff?.target?.workspaceComputerId ||
        taskThread?.agentComputerId ||
        latestHandoff?.agentComputerId ||
        "";
      const env = resolveTaskWorkspaceEnvironment({
        workspaceComputerId,
        computerById,
        fallbackWorkspaceName: workspaceComputerId ? computerName(workspaceComputerId, agentComputers) : undefined,
      });
      if (env) {
        environmentsMap[taskId] = env;
      }
    }

    return { taskEnvironments: environmentsMap, handoffAgents };
  }, [
    agentComputers,
    candidateThreadIds,
    fallbackHandoffs,
    handoffs,
    computerDirectory.computers,
    state.routerViews,
  ]);
  const { taskEnvironments, handoffAgents } = useListedThreads(selectTaskPlacements, visible);
  const assistantIdentity = useMemo(() => ({
    name: ASSISTANT_DISPLAY_NAME,
    avatarNode: ASSISTANT_PINNED_SENDER_AVATAR_NODE,
  }), []);
  const conversationHasStarted = Boolean(
    threadState.messages.length > 0 ||
      threadState.runs.length > 0 ||
      threadState.queuedInputs.length > 0 ||
      threadState.hasMore ||
      threadState.sendUnconfirmed ||
      state.pendingInitialDraft ||
      (state.agent?.routers.length ?? 0) > 1 ||
      Boolean(state.agent?.routersNextAfter),
  );
  const conversationHistoryKnown = historyKnown && threadState.phase === "ready";
  const conversationPlaceholder = mainPlaceholder ?? assistantComposerPlaceholder(t, Boolean(computerCatalog));
  const conversationScopeKey = `router:${routerConversationId}:${threadState.thread.id}`;
  const routerPrimaryTarget = {
    computerId: threadState.thread.agentComputerId,
    agentKey: threadState.thread.agentKey,
    modelSourceId: threadState.thread.modelSourceId,
    model: threadState.thread.model,
  };
  const primarySendBlock = usePrimaryRouterSendBlock({
    installation: agentInstall.installation,
    agentState: state.agent,
    target: routerPrimaryTarget,
  });
  const setupAction = useAssistantComposerSetup(agentInstall, !!primarySendBlock, onOpenSettings);
  const shouldPreloadConversationPrimaryGuide = Boolean(
    visible && primarySendBlock,
  );
  useEffect(() => {
    if (!shouldPreloadConversationPrimaryGuide) return;
    void assistantPrimarySetupGuide.preload().catch(() => undefined);
  }, [shouldPreloadConversationPrimaryGuide]);
  usePrimaryGuidanceThreadAutoClear({
    active: Boolean(primarySetupGuidance),
    scopeKey: conversationScopeKey,
    messageCount: threadState.messages.length,
    runCount: threadState.runs.length,
    onClear: onClearPrimarySetupGuidance,
  });
  const handleResendPrimaryGuidedMessage = useDetachedCallback(
    (text: string) => {
      onClearPrimarySetupGuidance(conversationScopeKey);
      thread.changeText(text);
      void service.send("auto", () => timeZone.ready());
    },
    [conversationScopeKey, onClearPrimarySetupGuidance, service, thread, timeZone],
  );
  const primarySetupGuideNode = useMemo(
    () =>
      primarySetupGuidance ? (
        <AssistantPrimarySetupGuideSlot
          resetKey={`primary-setup:${conversationScopeKey}`}
          guidance={primarySetupGuidance}
          block={primarySendBlock}
          showUnavailableLoginAction={doesUnavailableTargetNeedLogin({
            focusTarget: primarySendBlock?.focusTarget ?? null,
            computers: workbench.computers.store.directory.computers,
            agentsByComputer: workbench.management.store.agentsByComputer,
          })}
          onOpenAuth={onOpenPrimaryAuth}
          onOpenSettings={
            onOpenSettings ? () => onOpenSettings("general") : undefined
          }
          onPreloadSettings={onPreloadSettings}
          onResendLatest={handleResendPrimaryGuidedMessage}
        />
      ) : null,
    [
      conversationScopeKey,
      handleResendPrimaryGuidedMessage,
      onOpenPrimaryAuth,
      onOpenSettings,
      onPreloadSettings,
      primarySendBlock,
      primarySetupGuidance,
      workbench,
    ],
  );
  const isThreadEmpty =
    threadState.messages.length === 0 &&
    threadState.runs.length === 0 &&
    threadState.queuedInputs.length === 0 &&
    !threadState.hasMore;
  useEffect(() => {
    if (lightTrial && !isThreadEmpty) {
      if (isMainConversation && onHandoffLightTrial) {
        onHandoffLightTrial(threadState.thread.id);
      } else {
        onClearLightTrial();
      }
    }
  }, [isMainConversation, isThreadEmpty, lightTrial, onClearLightTrial, onHandoffLightTrial, threadState.thread.id]);
  const allowConversationLightTrial = canStartLightTrial({
    isMainConversation,
    hasAgentState: Boolean(state.agent),
    hasStartedConversation: conversationHasStarted,
    historyKnown: conversationHistoryKnown,
    historicalTaskCount,
    threadPhase: threadState.phase,
  });
  const handleSelectConversationStarter = useDetachedCallback(
    (prompt: string, starterId?: LightTrialStarterId) =>
      onSelectOpeningStarter(
        prompt,
        routerConversationId,
        starterId,
        conversationScopeKey,
        allowConversationLightTrial,
      ),
    [
      allowConversationLightTrial,
      conversationScopeKey,
      onSelectOpeningStarter,
      routerConversationId,
    ],
  );
  const emptyAssistantNode = useMemo(
    () => (
      <>
        <AssistantEmptyOpeningSlot
          resetKey={conversationScopeKey}
          disabled={
            threadState.switchingExecution ||
            threadState.sendUnconfirmed ||
            state.command === "computer-memory-recovery"
          }
          lightTrial={isMainConversation ? lightTrial : null}
          agentInstall={agentInstall}
          onConfigureLightTrial={isMainConversation ? onConfigureLightTrial : undefined}
          onPreloadConfigureLightTrial={
            isMainConversation ? onPreloadConfigureLightTrial : undefined
          }
          configProps={
            isMainConversation && onOpenSettings
              ? {
                  service,
                  onOpenSettings,
                  onPreloadSettings,
                }
              : undefined
          }
          onSelectStarter={handleSelectConversationStarter}
        />
        {primarySetupGuideNode}
      </>
    ),
    [
      agentInstall,
      conversationScopeKey,
      isMainConversation,
      handleSelectConversationStarter,
      lightTrial,
      onConfigureLightTrial,
      onOpenSettings,
      onPreloadConfigureLightTrial,
      onPreloadSettings,
      primarySetupGuideNode,
      service,
      state.command,
      threadState.sendUnconfirmed,
      threadState.switchingExecution,
    ],
  );
  const handleSelectChoice = useCallback(
    (choice: string, options?: QuickReplySendOptions): boolean => {
      if (
        !choice.trim() ||
        !service.store.homeReady ||
        thread.store.switchingExecution ||
        thread.store.command ||
        thread.store.sendUnconfirmed ||
        service.store.command === "computer-memory-recovery"
      ) {
        return false;
      }
      void service.selectQuickReply(choice, "auto", options);
      if (folderSource?.pinned) folderSource.markUsed(folderSource.pinned);
      return true;
    },
    [folderSource, service, thread],
  );
  const handleCleanDisk = useCallback<NonNullable<DiskPressureBannerProps["onCleanDisk"]>>(
    (prompt, outcome) => {
      void service.selectQuickReply(prompt, "auto", outcome);
    },
    [service],
  );
  const handleConversationSend = useDetachedCallback((mode: "auto" | "queue" = "auto") => {
    if (thread.store.switchingExecution) return false;
    const rawText = thread.store.text;
    const sentText = rawText.trim();
    const hadContent = Boolean(sentText || thread.store.attachments.length || thread.store.websiteComments.length);
    const isControl = (isMainConversation ? isRouterControlCommand : isRouterStopCommand)({
      text: rawText,
      hasAttachments: thread.store.attachments.length > 0,
      hasReplyTo: Boolean(thread.store.replyTo),
      hasWebsiteComments: thread.store.websiteComments.length > 0,
    });
    if (!isControl && (agentInstall.installation !== "installed" ||
      agentInstall.interceptSend(hadContent, routerConversationId))) return false;
    onClearPrimarySetupGuidance(conversationScopeKey);
    const handoffSnapshot =
      !isControl && hadContent
        ? isMainConversation && onHandoffLightTrial
          ? onHandoffLightTrial(thread.store.thread.id)
          : (onClearLightTrial(), null)
        : null;
    void service.send(mode, () => timeZone.ready(), onInputConfirmed);
    const accepted =
      hadContent &&
      thread.store.text === "" &&
      thread.store.attachments.length === 0 &&
      thread.store.websiteComments.length === 0;
    if (!accepted && handoffSnapshot) {
      onRollbackLightTrialHandoff?.(handoffSnapshot);
    }
    return accepted;
  }, [
    agentInstall.installation,
    agentInstall.interceptSend,
    conversationScopeKey,
    isMainConversation,
    onClearLightTrial,
    onHandoffLightTrial,
    onRollbackLightTrialHandoff,
    onClearPrimarySetupGuidance,
    onInputConfirmed,
    routerConversationId,
    service,
    thread,
    timeZone,
  ]);
  const memoryRecovery = useMemo(() => visible && isCurrentSelected && threadState.thread.id === state.currentRouterThreadId
    ? computerMemoryRecovery(threadState)
    : null, [visible, isCurrentSelected, threadState, state.currentRouterThreadId]);
  const recoveryDisabled = !!memoryRecovery && !canStartComputerMemoryRecovery(state, threadState);
  const handleOpenAssistantGeneralSettingsForFailure = useDetachedCallback(
    () => onOpenSettings?.("general"),
    [onOpenSettings],
  );
  const routingDialog = useAssistantDispatchPreferencesDialog();
  const handleOpenModelPickerForFailure = useDetachedCallback(
    () => routingDialog?.openPrimaryRouter?.({ openModelPicker: true }),
    [routingDialog],
  );
  const renderRecovery = useRunFailureActions(threadState.thread, threadState.runs, {
    onOpenAssistantSettings: onOpenSettings
      ? handleOpenAssistantGeneralSettingsForFailure
      : undefined,
    onOpenModelPicker: routingDialog?.openPrimaryRouter ? handleOpenModelPickerForFailure : undefined,
  });
  const routerProfile = useVisibleSnapshot(useService(IAssistantRouterProfile).store, visible);
  const renderRunFailureActions = useCallback((run: TranscriptRun) => {
    if (!memoryRecovery || memoryRecovery.runId !== run.id) return renderRecovery(run);
    return (
      <SurfaceErrorBoundary onRetry={retryComputerMemoryRecoveryActions}>
        <Suspense fallback={null}>
          <computerMemoryRecoveryActions.Component
            currentComputerId={threadState.thread.agentComputerId}
            agentKey={threadState.thread.agentKey}
            modelSourceId={threadState.thread.modelSourceId}
            model={threadState.thread.model}
            inputKind={memoryRecovery.kind}
            disabled={recoveryDisabled}
            onRecover={computerId => service.recoverComputerMemoryInput(run.id, computerId, () => timeZone.ready())}
          />
        </Suspense>
      </SurfaceErrorBoundary>
    );
  }, [memoryRecovery, recoveryDisabled, renderRecovery, service, threadState.thread.agentKey, threadState.thread.agentComputerId, threadState.thread.modelSourceId, threadState.thread.model, timeZone]);
  const unreadTaskTones = useConversationTaskTones(candidateThreadIds, visible);
  const assistantToolbar = useMemo(
    () => agentInstall.installation === "installed" ? <AssistantSetupBlocker placement="top-start" service={service} onOpenSettings={onOpenSettings} /> : undefined,
    [agentInstall.installation, onOpenSettings, service],
  );
  const panePendingReports = useMemo(
    () =>
      (state.agent?.pendingReports ?? []).filter(
        (report) => !routerConversationId || report.routerConversationId === routerConversationId,
      ),
    [routerConversationId, state.agent?.pendingReports],
  );
  const handleOpenAssistantGeneralSettings = useDetachedCallback(
    () => onOpenSettings?.("general"),
    [onOpenSettings],
  );
  const stableOpenAssistantGeneralSettings = onOpenSettings
    ? handleOpenAssistantGeneralSettings
    : undefined;
  // The Thread keeps its previous binding until the next message, which runs on the effective Router profile.
  const routerProfileStore = usePaneSnapshot(useService(IAssistantRouterProfile).store);
  const { profileStatus, confirmedProfile } = resolveConfirmedRouterProfile(
    routerProfileStore,
    state.agent,
  );
  const effectivePrimaryTarget = resolveEffectivePrimaryTarget(
    routerPrimaryTarget,
    confirmedProfile,
    profileStatus,
  );
  const nextComputerId = effectivePrimaryTarget?.computerId ?? "";
  const nextExecutionTarget = useMemo(
    () =>
      effectivePrimaryTarget
        ? {
            computerId: effectivePrimaryTarget.computerId,
            agentKey: effectivePrimaryTarget.agentKey,
          }
        : null,
    [effectivePrimaryTarget?.agentKey, effectivePrimaryTarget?.computerId],
  );
  const retention = useAssistantRetention(nextComputerId);
  const composerExtraNote = useMemo(
    () => (
      <>
        <AssistantRetentionBanner {...retention} />
        <TimeLeftBanner />
        <FallbackErrorBoundary fallback={null}>
          <Suspense fallback={null}>
            <diskPressureBanner.Component
              agentComputerId={nextComputerId}
              workspaceComputerId={nextComputerId}
              onCleanDisk={threadState.thread.readOnlyReason ? undefined : handleCleanDisk}
              cleanDisabled={
                threadState.switchingExecution ||
                threadState.sendUnconfirmed ||
                state.command === "computer-memory-recovery"
              }
            />
          </Suspense>
        </FallbackErrorBoundary>
        <AssistantAgentInstallHint
          install={agentInstall}
          ready={state.phase === "ready"}
          suppressIdleGuide={
            !!setupAction || Boolean(lightTrial) || (isThreadEmpty && !agentInstall.installGuideRevealed)
          }
        />
      </>
    ),
    [
      agentInstall,
      handleCleanDisk,
      isThreadEmpty,
      setupAction,
      lightTrial,
      retention,
      state.command,
      state.phase,
      nextComputerId,
      threadState.sendUnconfirmed,
      threadState.switchingExecution,
      threadState.thread.readOnlyReason,
    ],
  );
  const paneNeedsYouItems = useNeedsYouItems({ visible, conversation: panePendingItems });
  const visibleTaskThreadId = useVisibleTaskThreadId();
  const paneNeedsYouByAttachmentId = useMemo(() => {
    const byId = new Map<string, NeedsYouItem>();
    for (const item of paneNeedsYouItems) {
      byId.set(item.attachmentId, item);
    }
    return byId;
  }, [paneNeedsYouItems]);
  const paneBlockingConfirmations = useMemo<readonly BlockingConfirmationItem[]>(() => {
    if (paneNeedsYouItems.length === 0) return [];
    const out: BlockingConfirmationItem[] = [];
    // Reverse newest-first list so `resolveActiveBlockingConfirmationItem` picks
    // the newest item first while preserving cycling order across multiple items.
    for (let i = paneNeedsYouItems.length - 1; i >= 0; i -= 1) {
      const item = paneNeedsYouItems[i]!;
      out.push({
        kind: item.kind === "question" ? "question-card" : "request-card",
        id: item.attachmentId,
        ...(item.runId ? { runId: item.runId } : {}),
      });
    }
    return out;
  }, [paneNeedsYouItems]);
  const handleLocateExternalConfirmation = useDetachedCallback(
    (target: BlockingConfirmationItem) => {
      const match = paneNeedsYouByAttachmentId.get(target.id);
      if (match) {
        onLocateNeedsYouItem(match);
      }
    },
    [onLocateNeedsYouItem, paneNeedsYouByAttachmentId],
  );
  const ensureJumpTargetReady = useCallback(
    async (targetId: string, signal: AbortSignal) => {
      const target = resolveRouterReplyTarget(thread.store.messages, targetId);
      if (!target) return;
      await service.ensureRepliesForRuns(
        routerConversationId,
        [target.runId],
        signal,
        { requireReplyId: target.replyId },
      );
    },
    [routerConversationId, service, thread],
  );
  const externalPendingConfirmations = useMemo(
    () => ({
      items: paneBlockingConfirmations,
      onLocate: handleLocateExternalConfirmation,
    }),
    [handleLocateExternalConfirmation, paneBlockingConfirmations],
  );
  const conversationTopBanner =
    !isThreadEmpty && !threadState.hasMore && preludeBanner
      ? topBanner
        ? (
            <>
              {preludeBanner}
              {topBanner}
            </>
          )
        : preludeBanner
      : topBanner;
  const groundVisible = visible && !pageCovered;
  const overlayMatterId = matterStage.displayId;
  const sharedConversationProps = {
    service: thread,
    externalPendingConfirmations,
    hidePendingConfirmationCue: needsYouVisibleInRail,
    agentIdentity: assistantIdentity,
    processingLabel: t("assistant.conversation.processing"),
    dialogueOnly: true,
    hideGuidanceWaitingStatus: isMainConversation,
    timeSeparators: true,
    suppressScrollRestore,
    cornerAction,
    webPreviewInCorner: false,
    ensureTargetReady: ensureJumpTargetReady,
    workDispatches: dispatches,
    pendingReports: panePendingReports,
    runLinks,
    handoffReadRunIds: routerView?.handoffReadRunIds,
    runLinkedThreads,
    runTaskTitles,
    replyTaskTitles,
    renderMessageAction,
    routerBackup: (routerProfile.phase !== "ready" ? "unknown" : routerProfile.profile?.backup ? "configured" : "none") as "unknown" | "configured" | "none",
    renderRunFailureActions,
    renderReferenceMessage,
    referenceMessageSignature,
    canRenderReferenceMessage,
    publishedReplies,
    ownerDecisionRunIds,
    toolSettledRunIds: paneToolSettledRunIds,
    suppressedNativeReplyRunIds: paneSuppressedNativeReplyRunIds,
    dispatchReceiptRunIds: paneDispatchReceiptRunIds,
    runActivities,
    taskStatuses,
    resumedTaskIds,
    taskEnvironments,
    handoffAgents,
    unreadTaskTones,
    onAcknowledgeUnreadTask: acknowledgeHomeTaskBubbleHighlight,
    onSelectChoice: handleSelectChoice,
    choicesDisabled: threadState.switchingExecution || threadState.sendUnconfirmed || state.command === "computer-memory-recovery",
    suppressChoiceEnterMessageIds: previewChoiceMessageIds.size > 0 ? previewChoiceMessageIds : undefined,
    enteringMessageIds: enteringTailMessageIds.size > 0 ? enteringTailMessageIds : undefined,
    onOpenAgentThread,
  };
  const currentGroundProps = {
    ...sharedConversationProps,
    empty: emptyAssistantNode,
    topBanner: conversationTopBanner,
    trailingFooter: !isThreadEmpty ? primarySetupGuideNode : null,
    focusedMatterByInputId: mattersEnabledInPane ? baseFocusedMatterByInputId : undefined,
    unreadRecap,
  };
  const groundPropsRef = useRef<typeof currentGroundProps | null>(null);
  const matterOnTop = Boolean(openMatterId) || pageCovered;
  if (!matterOnTop) groundPropsRef.current = currentGroundProps;
  // Much of this follows the open Matter, and nobody can use the page behind its dialog.
  const groundProps =
    matterOnTop && groundPropsRef.current?.service === thread ? groundPropsRef.current : currentGroundProps;
  const matterAttribution = routerView?.matterAttribution ?? state.matterAttribution;
  const [buildAttribution, setBuildAttribution] = useState<
    typeof import("./BubbleMatterAttribution").createBubbleMatterAttribution | null
  >(null);
  useEffect(() => {
    if (!mattersEnabledInPane || !isMainConversation || buildAttribution) return;
    let active = true;
    void import("./BubbleMatterAttribution").then((mod) => {
      if (active) setBuildAttribution(() => mod.createBubbleMatterAttribution);
    });
    return () => {
      active = false;
    };
  }, [buildAttribution, isMainConversation, mattersEnabledInPane]);
  // Selecting a Matter does not change the titles on the messages behind it.
  const fullBubbleMatterAttribution = useMemo(
    () =>
      buildAttribution && mattersEnabledInPane && isMainConversation && onOpenMatter
        ? buildAttribution(matterAttribution, matterLiveTitles, onOpenMatter, "")
        : null,
    [buildAttribution, isMainConversation, matterAttribution, mattersEnabledInPane, matterLiveTitles, onOpenMatter],
  );
  const focusedBubbleMatterAttribution = useMemo(
    () =>
      buildAttribution && overlayMatterId && mattersEnabledInPane && isMainConversation && onOpenMatter
        ? buildAttribution(matterAttribution, matterLiveTitles, onOpenMatter, overlayMatterId)
        : null,
    [buildAttribution, overlayMatterId, isMainConversation, matterAttribution, mattersEnabledInPane, matterLiveTitles, onOpenMatter],
  );
  const renderComposer = (matterId: string) => (state.command !== "initialize" ||
      routerConversationId !== (state.initialTargetRouterConversationId || state.agent?.mainRouterConversationId)) ? (
      <ThreadComposer
        // The conversation next to it in the dialog is keyed by the bare Matter ID.
        key={`composer:${matterId}`}
        draftMatterId={matterId}
        blocked={!matterId && Boolean(openMatterId)}
        visibleTaskThreadId={matterId ? detailTaskThreadId ?? null : visibleTaskThreadId}
        controlsPlacement="prompt-input"
        composerLayout="two-row"
        showPaletteTriggers
        computerCatalog={computerCatalog}
        toolbarPlacement="top-start"
        cancellable={false}
        disabled={state.command === "computer-memory-recovery"}
        allowInstallDraft={agentInstall.installation !== "installed"}
        service={thread}
        settings={settings}
        placeholder={matterId ? t("assistant.matters.composerPlaceholder") : conversationPlaceholder}
        setupAction={setupAction}
        isControlCommand={isMainConversation ? isRouterControlCommand : isRouterStopCommand}
        onSend={handleConversationSend}
        onJumpToQuote={handleComposerJumpToQuote}
        voiceInput
        toolbar={assistantToolbar}
        onOpenAssistantSettings={stableOpenAssistantGeneralSettings}
        focusRevision={state.composerFocusRevision}
        ignoreInitialFocusRevision={Boolean(overlayMatterId)}
        extraNote={composerExtraNote}
        nextExecutionTarget={nextExecutionTarget}
        notedRefusal={retention.notedRefusal}
      />
    ) : null;
  return <>{visible && inputInspectionEnabled ? <FallbackErrorBoundary fallback={null}><Suspense fallback={null}><modelInputPanel.Component /></Suspense></FallbackErrorBoundary> : null}<TaskReportHistoryContext.Provider value={reportHistory}><PreviewImagesContext.Provider value={previewImages}>
    <PaneVisibilityProvider visible={groundVisible}>
      <BubbleMatterAttributionContext.Provider value={fullBubbleMatterAttribution}>
        <ThreadConversation
          {...groundProps}
          scrollVisible={groundVisible}
          covered={visible && pageCovered}
          deferScrollRestore={Boolean(overlayMatterId) && !isMatterOverlayOpen && !questionFocusRequest}
          pinHubSlot={visible ? topbarPinHubSlot : null}
          runAttachmentLocatorRef={pageCovered ? undefined : externalLocatorRef}
          quoteJumpRef={quoteJumpRef}
          focusedMatterSlice={null}
        />
      </BubbleMatterAttributionContext.Provider>
    </PaneVisibilityProvider>
    {overlayMatterId ? (
      <OverlayErrorBoundary open={isMatterOverlayOpen} onDismiss={() => matters.exitMatter()}>
        <Suspense fallback={null}>
          <BubbleMatterAttributionContext.Provider value={focusedBubbleMatterAttribution}>
            <matterFocusOverlay.Component
              contentReady={matterContentActive}
              opensWithContent={matterOpeningRef.current.withContent}
              focusedMatterId={focusedMatterId}
              shownMatterId={matterStage.shownId}
              displayMatterId={overlayMatterId}
              dialogRef={matterDialogRef}
              progressHostRef={progressHostRef}
              actionsHostRef={actionsHostRef}
              composer={isMatterOverlayOpen && matterShown ? renderComposer(openMatterId) : null}
              visible={visible}
              routerConversationId={routerConversationId}
              mainContext={{
                replies: basePaneReplies,
                handoffs: baseHandoffs,
                runLinks: baseRunLinks,
                guestConversations: baseGuestConversations,
                toolSettledRunIds: baseToolSettledRunIds,
                suppressedNativeReplyRunIds: baseSuppressedNativeReplyRunIds,
                dispatchReceiptRunIds: baseDispatchReceiptRunIds,
                focusedMatterByInputId: baseFocusedMatterByInputId,
              }}
              matterAttribution={matterAttribution}
              conversationProps={{
                ...sharedConversationProps,
                onOpenAgentThread: handleOpenTask,
                runAttachmentLocatorRef: attachMatterLocator,
                quoteJumpRef: matterQuoteJump?.attach,
                focusedMatterByInputId: mattersEnabledInPane ? paneFocusedMatterByInputId : undefined,
              }}
            />
          </BubbleMatterAttributionContext.Provider>
        </Suspense>
      </OverlayErrorBoundary>
    ) : null}
  </PreviewImagesContext.Provider></TaskReportHistoryContext.Provider>
    {renderComposer("")}
  </>;
});
