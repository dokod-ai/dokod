import type { InlineHtmlSend } from "../../../shared/chat/markdown/context";
import { AgentTranscriptNavigationProvider } from "../../../shared/chat/transcriptNavigation";
import { useMicrophoneHeld } from "../../../shared/voiceInput/microphoneHold";
import { AgentTranscriptSelectionActionProvider } from "../../../shared/chat/quoteSelection";
import { ExecutionBoundaryChangeView, runTargetName } from "./ExecutionBoundaryChangeView";
import { Button } from "@dokod/ui-system/components/button";
import { RefreshIcon } from "@dokod/ui-system/icons/system-icons";
import { toast } from "@dokod/ui-system/components/sonner";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDetachedCallback } from "../../../shared/useDetachedCallback";
import { StopTaskConfirmPopover } from "../../../shared/StopTaskConfirmPopover";
import { useDokodI18n } from "../../../i18n";
import { ErrorStateAction, WorkbenchError } from "../../../shared/WorkbenchError";
import { threadFloatingNavigation } from "./threadFloatingNavigation";
import { useAnswerHighlight } from "./useAnswerHighlight";
import { UnreadRecapReplyLinks } from "./UnreadRecapReplyLinks";
import { useJumpBack } from "./useJumpBack";
import { ConversationFindBar } from "./conversationFindLazy";
import { useConversationFindShortcut } from "./useConversationFindShortcut";
import {
  locateQuoteInRow,
  useConversationJump,
  type JumpTranscript,
} from "./useConversationJump";
import { useLoadNewerHistory } from "./useLoadNewerHistory";
import { isFirstTurnAwaitingStartup } from "../domain/turnProcessingStage";
import { isLocalRunFileId } from "../domain/localRunFile";
import { noticedPlanRefusal } from "../domain/conversationInputs";
import { useRunConfirmingShown } from "./useRunConfirmingShown";
import { useTurnProcessingLabel } from "./useTurnProcessingLabel";
import { useUnseenChoices } from "./useUnseenChoices";
import {
  SETTLED_REPLY_RUN_STATES,
  canCanonicalReplyTo,
  canReplyTo,
  draftReply,
  resolveQuickReply,
  resolveQuickReplyDraft,
} from "../domain/replies";
import { memo, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ContextType, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { useService } from "@dokod/infra/di";
import { AgentTimelineViewport, resolveAgentArtwork } from "../../../shared/chat/ChatLayout";
import {
  AgentConversationFlow,
  AgentToolDetailsContext,
  LocalComputerRemedyContext,
  composeConversationFooter,
  type ChatAvatarActivity,
  type ConversationScrollRestoreHandle,
  type ExecutionBoundaryChange,
  type QuickReplyChoiceSource,
  type AttachmentNavigation,
} from "../../../shared/chat/ConversationMessages";
import { failureResetsAt } from "../../../shared/chat/ConversationMessagesContext";
import { VoiceCallRecordRow } from "../../../shared/chat/VoiceCallRecordRow";
import { voiceCallRecordSignature } from "../../../shared/chat/voiceCallRecord";
import { voiceMinutesCandidateIds, voiceMinutesFoldDefaults } from "../../../shared/chat/voiceMinutes";
import { ChoicesVisibilityContext } from "../../../shared/chat/choicesVisibility";
import { conversationMessageText, isAssistantCommentary, isBlankAssistantText, projectDokodConversation, resolveRunWaitState, type CompletedRunCache, type DokodTranscriptMessage, type TranscriptRun } from "../../../shared/chat/conversation";
import { AgentThreadCreatorPresentationProvider } from "../../../shared/chat/ChatLayout";
import { AgentQueuedPromptPanel } from "../../../shared/chat/QueuedPromptPanel";
import { requestCardAttachmentId } from "../../../shared/chat/requestCardAttachmentId";
import { IAgentWorkbench, type ThreadService, type ConversationMessage, type QuickReplySendOptions, type ReplyQuote } from "../contract";
import { openDesktopBrowserPanel } from "../../browser/application/openPanel";
import { ThreadUserInput } from "./ThreadUserInput";
import { markedInputOrigin } from "../../../shared/channelPresentation";
import { usePromptThreadPeek } from "../../../shared/chat/promptThreadPeekContext";
import type { TaskWorkspaceEnvironment } from "../../../shared/taskWorkspaceLocation";
import type { AttachmentPreviewIntent } from "./HistoricalUserInput";
import { createMessageQuoteSelectionAction } from "./messageQuoteSelectionAction";
import {
  MESSAGE_QUOTE_MENTION_KIND,
  parseMessageQuoteMentionHref,
  parseMessageQuotePayload,
  type ConversationQuotePayload,
  type MessageQuotePayload,
} from "../domain/messageQuoteMentions";
import { CHANNEL_REPLY_PREFIX } from "../../../shared/chat/messageContextTarget";
import { MarkdownPullRequestContext, openQuoteOrigin } from "../../../shared/chat/MarkdownPullRequestContext";
import { silentAutomationInputIds } from "../domain/silentAutomationInputs";
import type { TaskExecutionStatus } from "../domain/taskContext";
import type { TaskSummaryDispatch, TaskSummaryPendingReport } from "../domain/taskSummaryTransition";
import { DispatchedTaskAgentsContext, orderTaskLinksForOrigin, type TaskHeaderUnreadTone } from "./TaskTraceBar";
import {
  JUMP_BACK_MIN_DISPLACEMENT_PX,
} from "../domain/jumpBackState";
import type { BlockingConfirmationItem } from "../domain/blockingConfirmationState";
import { interactionAttachmentId, voiceRequestWorks } from "../domain/interaction";
import { mentionPayloads } from "../domain/inputMentions";
import { parseRichTextMentionHref } from "@dokod/ui-rich-text/core";
import { InputMentionsContext } from "./inputMentionsContext";
import {
  projectPublishedReplies,
  type PublishedReply,
} from "../domain/publishedReplies";
import type { RunDeliverable } from "../domain/runDeliverables";
import { threadIdFromLink } from "../domain/threadLink";
import {
  createDisplayConversationCache,
  projectDisplayMessagesWithCache,
} from "../domain/displayConversationCache";
import type { RouterRunTaskLink } from "@dokod/sdk";
import { parseWebPreviewMention } from "../domain/webPreviewMentions";
import {
  collectReferencedTaskThreadIds,
  sameStringSet,
} from "../domain/conversationDirectoryProjection";
import { threadAcceptsInput, threadLabel, type Thread } from "../domain/models";
import { resolveInFlightInputKey, useThreadConversationScroll } from "./useThreadConversationScroll";
import { useAssistantReplyCollapse } from "./useAssistantReplyCollapse";
import { useThreadHistoryPagination } from "./useThreadHistoryPagination";
import { useThreadUnreadAndConfirmationCues } from "./useThreadUnreadAndConfirmationCues";
import { hasExplicitUrlLocateIntent } from "../../../shared/chat/threadScrollStorage";
import { shouldShowTimelineMinimap } from "../domain/timelineMinimapHover";
import {
  ThreadTimelineMinimap,
  TIMELINE_MINIMAP_TARGET_OFFSET,
} from "./TimelineMinimap";
import { lazyInlineCard } from "../../../shared/chat/lazyInlineCard";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { FallbackErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import {
  ACTIVE_DIALOGUE_RUN_STATES,
  type RunLinkedThread,
  type TaskAgentLabel,
} from "../domain/threadTaskTraceProjection";
import { AssistantTaskFooterLiveContext } from "./LiveAssistantTaskFooter";
import { useThreadTaskTrace } from "./useThreadTaskTrace";
import { useConversationDirectorySlice } from "./useConversationDirectorySlice";
import { citeToThreadComposer } from "./sidebarCite";
import { ReturnedInputActions } from "./ReturnedInputActions";
import { ThreadArtifactPresentationProvider } from "./ThreadArtifactPresentationProvider";
import { IAccountProfile } from "../../account-profile/contract";
import { getDesktopBrowserMonitorStore } from "../../browser/application/desktopBrowserMonitor";
import { activeVisibleDesktopBrowserTab, isBlankUserTab } from "../../browser/application/tabs";
import { DESKTOP_BROWSER_SIDEBAR_KIND, IBrowserSignIns } from "../../browser/contract";
import { IEnvironmentVariable } from "../../environment-variables/contract";
import { ICustomMCP, parseCustomMCPMention } from "../../custom-mcp/contract";
import { CompanionSidebarToggle } from "../../companion-sidebar/presentation";
import {
  ICompanionSidebar,
  type CompanionSidebarCatalogItem,
  type CompanionSidebarScopeKey,
} from "../../companion-sidebar/contract";
import { threadSidebarScopeKey } from "../domain/sidebarScope";
import { usePaneSnapshot, usePaneVisibility, useVisibleDerivedStoreFields } from "../../../shared/useVisibleSnapshot";
import { subscribeStoreFields } from "../../../shared/valtioFieldSubscribe";
import { signalBootReady } from "../../../host/bootLoader";
import {
  ATTACHMENT_SIDEBAR_KIND,
  DRIVE_ITEM_SIDEBAR_KIND,
  IMAGE_URL_SIDEBAR_KIND,
  NEW_TAB_SIDEBAR_KIND,
  IWebPreview,
  type AttachmentSidebarPayload,
  type DriveItemSidebarPayload,
  type ImageUrlSidebarPayload,
  type SidebarAttachmentResolver,
  type SidebarCiteTarget,
  type WebsitePreviewContext,
} from "../../web-preview/contract";
import { IConnectorGuidance, parseConnectorMention } from "../../computers/contract";
import { createSubTaskSidebarContent } from "./SubTaskSidebarConfig";
import {
  preloadAttachmentPreviewPanel,
  preloadWebsitePreviewPanel,
} from "../../web-preview/presentation";
import {
  IDriveItemSummaryCatalog,
  IDriveItemViewer,
  parseDriveItemMention,
} from "../../drive/contract";
import { preloadDriveItemViewerDialog } from "../../drive/presentation";
import { parseAutomationMention } from "../../automations/contract";
import {
  IAssistantInbox,
  parseInboxItemMention,
} from "../../assistant/contract";
import { IComputerDirectory, isLocalComputer } from "../../computer-directory/contract";
import { AssistantReplyButton, ShowAssistantReplyLabelContext, UserReplyButton } from "../../../shared/chat/ReplyButton";
import { InteractionCard } from "./ThreadInlineViews";
import { useSettledInteractionCards, useThreadDeliverableAttachments, useThreadRequestCards, useThreadRunAttachments } from "./useThreadRunAttachments";

const ConnectedThreadPinHub = lazyInlineCard<ComponentProps<typeof import("./ConnectedThreadPinHub").ConnectedThreadPinHub>>(
  () => import("./ConnectedThreadPinHub").then(({ ConnectedThreadPinHub }) => ({ default: ConnectedThreadPinHub })),
);


const EMPTY_WORK_DISPATCHES: readonly { handoffId?: string; sourceRunId: string; taskThreadId: string; title: string }[] = [];
const EMPTY_PENDING_REPORTS: readonly TaskSummaryPendingReport[] = [];
const EMPTY_RUN_LINKS: readonly RouterRunTaskLink[] = [];
const EMPTY_RUN_LINKED_THREADS: readonly RunLinkedThread[] = [];
const EMPTY_PUBLISHED_REPLIES: readonly PublishedReply[] = [];
const EMPTY_TASK_TITLES: Readonly<Record<string, string>> = {};
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();
const EMPTY_STRING_LIST: readonly string[] = [];
const ThreadPreviewCatalogSync = preloadableLazy(() => import("./ThreadPreviewCatalogSync")).Component;
const EMPTY_SAVED_INBOX_MAP: Readonly<Record<string, string>> = {};

function isSaveableInboxOrigin(origin: string | undefined): boolean {
  return origin === "router" || origin === "task";
}

function canSaveTranscriptMessageToInbox(m: DokodTranscriptMessage, final: boolean): boolean {
  if (m.preview) return false;
  if (m.role === "user") {
    if (m.kind !== "text" || m.status === "running" || m.notice || m.child) return false;
    const hasText = Boolean(conversationMessageText(m)?.trim());
    const hasAttachments = Boolean(
      m.input?.content?.some((block) => Boolean(block.attachmentId)),
    );
    return hasText || hasAttachments;
  }
  if (m.role === "assistant") {
    if (m.kind !== "text" || m.status === "running" || m.notice || m.child) return false;
    if (m.status !== "completed" && m.status !== "interrupted" && !final) return false;
    return Boolean(conversationMessageText(m)?.trim());
  }
  return false;
}

interface ThreadAgentIdentity {
  readonly name: string;
  readonly avatarUrl?: string | null;
  readonly avatarNode?: ReactNode;
}

export interface ThreadConversationSidebarTarget {
  readonly scopeKey: CompanionSidebarScopeKey;
  readonly attachmentResolver: SidebarAttachmentResolver;
  readonly allowCite: boolean;
  readonly annotationContext: WebsitePreviewContext | null;
  readonly registerCatalog: boolean;
}

const MONITOR_FIELDS = ["snapshot"] as const;

/** The shared dokod Thread timeline: native messages, tools, history, and timestamps. */
export const ThreadConversation = memo(function ThreadConversation(
  props: Omit<
    Parameters<typeof ThreadConversationContent>[0],
    | "sidebarScopeKey"
    | "annotationContext"
    | "registerPreviewCatalog"
    | "catalogVisible"
    | "onOpenAttachmentInSidebar"
    | "onOpenDriveItemInSidebar"
    | "onOpenImageUrlInSidebar"
    | "onCiteAttachment"
    | "activeAttachmentId"
    | "activeDriveItemId"
  > & {
    sidebarTarget?: ThreadConversationSidebarTarget;
  },
) {
  const { sidebarTarget, ...restProps } = props;
  const service = props.service;
  const attachments = service.historicalAttachments;
  const sidebar = useService(ICompanionSidebar);
  const sidebarState = usePaneSnapshot(sidebar.store);
  const websites = useService(IWebPreview);
  const driveViewer = useService(IDriveItemViewer);
  const summaryCatalog = useService(IDriveItemSummaryCatalog);
  const surface = usePaneSnapshot(useService(IAgentWorkbench).store).surface;
  const thread = usePaneSnapshot(service.store).thread;
  const threadId = thread.id;
  const allowCite = sidebarTarget ? sidebarTarget.allowCite : true;
  const registerPreviewCatalog = sidebarTarget ? sidebarTarget.registerCatalog : true;
  const sidebarResolver = sidebarTarget?.attachmentResolver ?? attachments;
  const canCite = allowCite && !thread.readOnlyReason && threadAcceptsInput(thread.status);
  const sidebarScopeKey = useMemo(
    () => sidebarTarget?.scopeKey ?? threadSidebarScopeKey(threadId, surface === "home" ? "home" : "thread"),
    [threadId, sidebarTarget?.scopeKey, surface],
  );
  const annotationContext = useMemo<WebsitePreviewContext | null>(
    () =>
      sidebarTarget
        ? sidebarTarget.annotationContext
        : { kind: surface === "home" ? "assistant" : "thread", threadId },
    [threadId, sidebarTarget, surface],
  );
  const sidebarOpen = Boolean(
    sidebarState.open && sidebarState.scopeKey === sidebarScopeKey,
  );
  const activeContent = sidebarOpen ? sidebarState.content : null;
  const monitor = getDesktopBrowserMonitorStore();
  const localBlank = useVisibleDerivedStoreFields(
    monitor, MONITOR_FIELDS, registerPreviewCatalog && activeContent?.kind === DESKTOP_BROWSER_SIDEBAR_KIND,
    () => isBlankUserTab(activeVisibleDesktopBrowserTab(monitor.snapshot)), false,
  );
  const catalogVisible = registerPreviewCatalog && sidebarOpen &&
    (activeContent?.kind === NEW_TAB_SIDEBAR_KIND || localBlank);
  const citeToComposer = useCallback(
    (target: SidebarCiteTarget) => citeToThreadComposer(service, target),
    [service],
  );
  const openAttachmentInSidebar = useCallback(
    (intent: AttachmentPreviewIntent) => {
      // Citing and annotating name an attachment of the Server; this Mac's copy has none yet.
      const local = isLocalRunFileId(intent.attachmentId);
      websites.openAttachment({
        scopeKey: sidebarScopeKey,
        attachmentId: intent.attachmentId,
        name: intent.name,
        mimeType: intent.mimeType,
        resolver: sidebarResolver,
        opener: intent.opener,
        onCite: canCite && !local ? citeToComposer : undefined,
        canSaveToDrive: !local,
        annotationContext: local ? null : annotationContext,
      });
    },
    [annotationContext, canCite, citeToComposer, sidebarResolver, sidebarScopeKey, websites],
  );
  const openDriveItemInSidebar = useCallback(
    (intent: { itemId: string; name?: string; mimeType?: string; opener?: HTMLElement | null }) => {
      const cached = summaryCatalog.store.entries[intent.itemId]?.item;
      if (cached && (cached.kind === "folder" || cached.contentSourceType === "link")) {
        driveViewer.openById(intent.itemId);
        return;
      }
      websites.openDriveItem({
        scopeKey: sidebarScopeKey,
        itemId: intent.itemId,
        name: intent.name || cached?.name || "",
        mimeType: intent.mimeType || (cached?.kind === "file" ? cached.contentType : ""),
        opener: intent.opener,
        annotationContext,
      });
    },
    [annotationContext, driveViewer, sidebarScopeKey, summaryCatalog, websites],
  );
  const openImageUrlInSidebar = useCallback(
    (intent: { url: string; name: string; opener?: HTMLElement | null }) => {
      websites.openImageUrl({
        scopeKey: sidebarScopeKey,
        url: intent.url,
        name: intent.name,
        opener: intent.opener,
        onCite: canCite ? citeToComposer : undefined,
        annotationContext,
      });
    },
    [annotationContext, canCite, citeToComposer, sidebarScopeKey, websites],
  );
  const preloadPreview = useCallback(
    (
      kind: "attachment" | "website" | "lightbox",
      options?: { readonly includeDocumentViewer?: boolean },
    ) => {
      if (kind === "attachment") {
        preloadAttachmentPreviewPanel();
      } else if (kind === "website") {
        preloadWebsitePreviewPanel();
      } else if (kind === "lightbox") {
        preloadDriveItemViewerDialog(options);
      }
    },
    [],
  );
  const openArtifactInSidebar = useCallback(
    ({
      artifactId,
      fileName,
      mimeType,
      opener,
    }: {
      artifactId: string;
      fileName: string;
      mimeType?: string;
      opener?: HTMLElement | null;
    }) => {
      openAttachmentInSidebar({ attachmentId: artifactId, name: fileName, mimeType, opener });
    },
    [openAttachmentInSidebar],
  );
  const activeAttachmentId =
    sidebarOpen && activeContent?.kind === ATTACHMENT_SIDEBAR_KIND
      ? (activeContent.payload as AttachmentSidebarPayload).attachmentId
      : undefined;
  const activeDriveItemId =
    sidebarOpen && activeContent?.kind === DRIVE_ITEM_SIDEBAR_KIND
      ? (activeContent.payload as DriveItemSidebarPayload).itemId
      : undefined;
  const citeAttachment = useCallback(
    (input: { attachmentId: string; name: string; mimeType?: string }) =>
      citeToComposer({
        kind: "attachment",
        attachmentId: input.attachmentId,
        name: input.name,
        mimeType: input.mimeType ?? "",
      }),
    [citeToComposer],
  );
  const isImageActive = useCallback(
    (request: { kind: "artifact" | "url"; artifactId?: string; url?: string }) => {
      if (!sidebarOpen || !activeContent) return false;
      if (request.kind === "artifact" && request.artifactId) {
        return (
          activeContent.kind === ATTACHMENT_SIDEBAR_KIND &&
          (activeContent.payload as AttachmentSidebarPayload).attachmentId === request.artifactId
        );
      }
      if (request.kind === "url" && request.url) {
        return (
          activeContent.kind === IMAGE_URL_SIDEBAR_KIND &&
          (activeContent.payload as ImageUrlSidebarPayload).url === request.url
        );
      }
      return false;
    },
    [activeContent, sidebarOpen],
  );
  const loadToolDetails = useCallback<NonNullable<ContextType<typeof AgentToolDetailsContext>>>(
    (refs, signal) => service.loadToolDetails(refs, signal), [service],
  );
  return (
    <AgentTranscriptNavigationProvider>
      <AgentToolDetailsContext.Provider value={loadToolDetails}>
        <ThreadArtifactPresentationProvider
          service={service}
          activeAttachmentId={activeAttachmentId}
          canCite={canCite}
          onCiteAttachment={citeAttachment}
          onOpenArtifact={openArtifactInSidebar}
          onPreloadPreview={preloadPreview}
          isImageActive={isImageActive}
        >
          <ThreadConversationContent
            {...restProps}
            registerPreviewCatalog={registerPreviewCatalog}
            catalogVisible={catalogVisible}
            annotationContext={annotationContext}
            sidebarScopeKey={sidebarScopeKey}
            onOpenAttachmentInSidebar={openAttachmentInSidebar}
            onOpenDriveItemInSidebar={openDriveItemInSidebar}
            onOpenImageUrlInSidebar={openImageUrlInSidebar}
            onCiteAttachment={canCite ? citeAttachment : undefined}
            activeAttachmentId={activeAttachmentId}
            activeDriveItemId={activeDriveItemId}
          />
        </ThreadArtifactPresentationProvider>
      </AgentToolDetailsContext.Provider>
    </AgentTranscriptNavigationProvider>
  );
});

/** Clears the floating pills above the composer. */
const CHOICES_REVEAL_ALIGNMENT = { bottomClearance: 48 } as const;

function findChoicesInRow(row: HTMLElement): HTMLElement | null {
  return row.querySelector<HTMLElement>(".chat-inline-choices-wrap");
}

// Module-level because each row keeps this element until the row renders again: a click
// handler written in ThreadConversationContent would keep that whole render alive.
function renderReplyAction(source: ConversationMessage, { canReply, extra, label, onReply }: {
  readonly canReply: boolean;
  readonly extra: ReactNode;
  readonly label: string;
  readonly onReply: (source: ConversationMessage) => void;
}): ReactNode {
  return (
    <span className="chat-message-action">
      {canReply && source.role === "assistant" ? (
        <AssistantReplyButton label={label} quote={() => draftReply(source)} onReply={() => onReply(source)} />
      ) : canReply ? (
        <UserReplyButton label={label} quote={() => draftReply(source)} onReply={() => onReply(source)} />
      ) : null}
      {extra}
    </span>
  );
}

export interface FocusedMatterSliceInput {
  readonly matterId: string;
  readonly segments: readonly {
    readonly routerConversationId: string;
    readonly isCurrentMain: boolean;
    readonly messages: readonly DokodTranscriptMessage[];
    readonly runs: ThreadService["store"]["conversationRuns"];
    readonly interactions?: ThreadService["store"]["interactions"];
  }[];
  readonly loading?: boolean;
  readonly error?: string;
  readonly hasMoreOlder?: boolean;
  readonly loadingMoreOlder?: boolean;
  readonly scrollTarget?: { readonly messageId: string; readonly revision: number };
  /** It opens together with its dialog, so the first frame draws only its last messages. */
  readonly fewRowsFirst?: boolean;
  readonly onLoadMoreOlder?: () => void;
  readonly onRetry?: () => void;
  readonly onHydrateMessageBody?: (sourceThreadId: string, messageId: string, version: string, text: string) => void;
}

export interface ThreadUnreadRecap {
  /** The last reply it covers. */
  readonly throughOrdinal: number;
  /** Folds and unfolds it; stays while it is folded. */
  readonly toggle: ReactNode;
  readonly open: boolean;
  render(view: {
    /** Unread replies after the ones it covers. */
    readonly laterReplies: number;
    readonly laterOverflowed: boolean;
    openMessage(messageId: string): void;
  }): ReactNode;
}

const ThreadConversationContent = memo(function ThreadConversationContent({ service, externalPendingConfirmations, hidePendingConfirmationCue = false, agentIdentity, empty, topBanner, trailingFooter, runAttachments, runAttachmentLocatorRef, quoteJumpRef, returnToLatestRef, onUserScrollIntent, ensureTargetReady, runActivities, taskStatuses, resumedTaskIds = EMPTY_STRING_SET, taskEnvironments, handoffAgents, unreadTaskTones, onAcknowledgeUnreadTask, renderMessageAction, routerBackup, renderRunFailureActions, renderReferenceMessage, referenceMessageSignature, canRenderReferenceMessage, cornerAction, webPreviewInCorner = true, pinHubSlot = null, registerPreviewCatalog = true, catalogVisible, annotationContext, scrollVisible: scrollVisibleOverride, covered = false, deferScrollRestore, suppressScrollRestore = false, workDispatches = EMPTY_WORK_DISPATCHES, pendingReports = EMPTY_PENDING_REPORTS, runLinks = EMPTY_RUN_LINKS, runLinkedThreads = EMPTY_RUN_LINKED_THREADS, runTaskTitles = EMPTY_TASK_TITLES, replyTaskTitles = EMPTY_TASK_TITLES, hideSettledRunDuration, hideSettledRunWork, timeSeparators, processingLabel, dialogueOnly = false, hideGuidanceWaitingStatus = false, keepProcessingIndicator = false, publishedReplies = EMPTY_PUBLISHED_REPLIES, ownerDecisionRunIds, toolSettledRunIds, suppressedNativeReplyRunIds, dispatchReceiptRunIds, focusedMatterByInputId, focusedMatterSlice, handoffReadRunIds, unreadRecap, onSelectChoice, choicesDisabled, suppressChoiceEnterMessageIds, onOpenAgentThread, locatingInputId, onLocateInputSource, enteringMessageIds, sidebarScopeKey, onOpenAttachmentInSidebar, onOpenDriveItemInSidebar, onOpenImageUrlInSidebar, onCiteAttachment, activeAttachmentId, activeDriveItemId }: {
  /** Authoritative pending confirmation items and unified locate handler supplied by the parent surface (e.g. unified Needs you selector). */
  externalPendingConfirmations?: {
    readonly items: readonly BlockingConfirmationItem[];
    readonly onLocate: (item: BlockingConfirmationItem) => void;
  };
  /** Hides the bottom needs-you pill when the right-rail Needs you section is already visible. */
  hidePendingConfirmationCue?: boolean;
  renderMessageAction?: (message: ConversationMessage) => ReactNode;
  routerBackup?: ComponentProps<typeof AgentConversationFlow>["routerBackup"];
  renderRunFailureActions?: ComponentProps<typeof AgentConversationFlow>["renderRunFailureActions"];
  /** Renders a `kind === "reference"` timeline item at its server ordinal. */
  renderReferenceMessage?: (message: DokodTranscriptMessage) => ReactNode;
  /** Stable change-detection signature for a rendered reference message row. */
  referenceMessageSignature?: (message: DokodTranscriptMessage) => string;
  /** Returns true when a reference message has renderable content or fallback UI. */
  canRenderReferenceMessage?: (message: DokodTranscriptMessage) => boolean;
  service: ThreadService;
  agentIdentity?: ThreadAgentIdentity;
  empty?: ReactNode;
  topBanner?: ReactNode;
  trailingFooter?: ReactNode;
  runAttachments?: ComponentProps<typeof AgentConversationFlow>["runAttachments"];
  /** Receives a way to jump to something drawn between the messages, by its ID; false when it is not drawn. */
  runAttachmentLocatorRef?: Ref<(targetId: string) => boolean>;
  /** Receives a handler to jump to a quoted message excerpt using this view's jump engine. */
  quoteJumpRef?: Ref<(payload: MessageQuotePayload) => void>;
  /** Receives a handler that exits history focus and snaps back to the live bottom. */
  returnToLatestRef?: Ref<(() => void) | null>;
  /** Notified whenever the user initiates a manual scroll gesture in this viewport. */
  onUserScrollIntent?: () => void;
  /** Optional hook to await auxiliary data (e.g. Router replies) for a newly loaded page before locating `targetId`. */
  ensureTargetReady?: (targetId: string, signal: AbortSignal) => Promise<void>;
  runActivities?: Readonly<Record<string, ChatAvatarActivity>>;
  taskStatuses?: Readonly<Record<string, TaskExecutionStatus>>;
  /** Tasks shown as running although a question they asked earlier is still unanswered. */
  resumedTaskIds?: ReadonlySet<string>;
  /** Optional per-task-thread local/cloud execution environment tags (populated only for mixed accounts). */
  taskEnvironments?: Readonly<Record<string, TaskWorkspaceEnvironment>>;
  /** Agents the handoffs name, for Tasks the directory does not hold. */
  handoffAgents?: Readonly<Record<string, TaskAgentLabel>>;
  unreadTaskTones?: Readonly<Record<string, TaskHeaderUnreadTone>>;
  onAcknowledgeUnreadTask?: (threadId: string) => void;
  cornerAction?: ReactNode;
  /** False when the page places its own web sidebar button outside the transcript. */
  webPreviewInCorner?: boolean;
  /** Topbar portal target for the unified Pin Hub (Router conversations only). */
  pinHubSlot?: HTMLDivElement | null;
  registerPreviewCatalog?: boolean;
  catalogVisible: boolean;
  annotationContext: WebsitePreviewContext | null;
  scrollVisible?: boolean;
  /** A dialog lies over the conversation: it pauses like a hidden one but stays drawn. */
  covered?: boolean;
  deferScrollRestore?: boolean;
  /** Suppresses restoring persisted scroll state when an explicit locate-in-chat jump is pending. */
  suppressScrollRestore?: boolean;
  workDispatches?: readonly TaskSummaryDispatch[];
  pendingReports?: readonly TaskSummaryPendingReport[];
  runLinks?: readonly RouterRunTaskLink[];
  runLinkedThreads?: readonly RunLinkedThread[];
  runTaskTitles?: Readonly<Record<string, string>>;
  replyTaskTitles?: Readonly<Record<string, string>>;
  /** A settled Run without folded work shows its duration beside the reply's timestamp. */
  hideSettledRunDuration?: boolean;
  /** Settled Runs show only their replies: no duration line and no folded work. */
  hideSettledRunWork?: boolean;
  timeSeparators?: boolean;
  processingLabel?: string;
  /** Dialogue-only surface (e.g. Router Home): hides process work while preserving live activity labels. */
  dialogueOnly?: boolean;
  /** Leaves out the "waiting to be read" line under the owner's messages. */
  hideGuidanceWaitingStatus?: boolean;
  keepProcessingIndicator?: boolean;
  publishedReplies?: readonly PublishedReply[];
  /** Run IDs carrying an owner_decision card whose inline choices should be suppressed. */
  ownerDecisionRunIds?: ReadonlySet<string>;
  toolSettledRunIds?: readonly string[];
  suppressedNativeReplyRunIds?: readonly string[];
  dispatchReceiptRunIds?: readonly string[];
  focusedMatterByInputId?: Readonly<Record<string, string>>;
  focusedMatterSlice?: FocusedMatterSliceInput | null;
  /** Runs whose dispatched Tasks are known; automation receipts wait for it. */
  handoffReadRunIds?: readonly string[];
  /** Drawn above the first unread reply while it covers that one. */
  unreadRecap?: ThreadUnreadRecap;
  onSelectChoice?: (
    choice: string,
    options?: QuickReplySendOptions,
  ) => boolean | void;
  choicesDisabled?: boolean;
  /** Optional message IDs already shown in preview handover whose inline choices should not replay enter animation. */
  suppressChoiceEnterMessageIds?: ReadonlySet<string>;
  onOpenAgentThread?: (threadId: string) => void;
  /** The input whose source message is being looked up. */
  locatingInputId?: string;
  /** Opens the Router message that sent an input of this Task. */
  onLocateInputSource?: (inputId: string) => void;
  enteringMessageIds?: ReadonlySet<string>;
  sidebarScopeKey: CompanionSidebarScopeKey;
  onOpenAttachmentInSidebar: (intent: AttachmentPreviewIntent) => void;
  onOpenDriveItemInSidebar: (intent: { itemId: string; name?: string; mimeType?: string; opener?: HTMLElement | null }) => void;
  onOpenImageUrlInSidebar: (intent: { url: string; name: string; opener?: HTMLElement | null }) => void;
  onCiteAttachment?: (input: { attachmentId: string; name: string; mimeType?: string }) => Promise<boolean> | boolean;
  activeAttachmentId?: string;
  activeDriveItemId?: string;
}) {
  const { t, locale } = useDokodI18n();
  const resolvedProcessingLabel = processingLabel ?? t("agent.conversation.processingDefault");
  const state = usePaneSnapshot(service.store);
  useEffect(() => {
    if (state.phase !== "loading") signalBootReady();
  }, [state.phase]);
  const account = useService(IAgentWorkbench);
  const accountProfile = useService(IAccountProfile);
  const profileAccount = usePaneSnapshot(accountProfile.store).account;
  const agentCatalog = usePaneSnapshot(account.management.store).directory.catalog;
  const { directory: computerList } = usePaneSnapshot(useService(IComputerDirectory).store);
  const workspaceDirectory = computerList.computers;
  const renderExecutionBoundary = useDetachedCallback(
    (change: ExecutionBoundaryChange) => (
      <ExecutionBoundaryChangeView
        change={change}
        agentCatalog={agentCatalog}
        workspaceDirectory={workspaceDirectory}
        t={t}
      />
    ),
    [agentCatalog, workspaceDirectory, t],
  );
  const resolveRunTargetName = useDetachedCallback(
    (run: ExecutionBoundaryChange["nextRun"]) => runTargetName(run, agentCatalog),
    [agentCatalog],
  );
  const queuedInputIds = useMemo(
    () => state.queuedInputs.flatMap((input) =>
      input.queuedInputId && !input.canRetry && !input.failureDetail ? [input.queuedInputId] : []),
    [state.queuedInputs],
  );
  const resolveWorkspaceName = useDetachedCallback(
    (computerId: string) => workspaceDirectory.find(item => item.computerId === computerId)?.name,
    [workspaceDirectory],
  );
  // Only the computer recorded on the run: the Thread may have moved to another one since.
  const resolveAgentComputerName = useDetachedCallback(
    (run: { readonly agentComputerId?: string }) =>
      workspaceDirectory.find(item => item.computerId === run.agentComputerId)?.name,
    [workspaceDirectory],
  );
  const referencedTaskThreadIdsRef = useRef<ReadonlySet<string>>(EMPTY_STRING_SET);
  const referencedTaskThreadIds = useMemo(() => {
    const next = collectReferencedTaskThreadIds({
      currentThreadId: state.thread.id,
      workDispatches,
      runLinks,
      runLinkedThreads,
      publishedReplies,
    });
    if (sameStringSet(referencedTaskThreadIdsRef.current, next)) {
      return referencedTaskThreadIdsRef.current;
    }
    const stable = next.size > 0 ? next : EMPTY_STRING_SET;
    referencedTaskThreadIdsRef.current = stable;
    return stable;
  }, [publishedReplies, state.thread.id, runLinkedThreads, runLinks, workDispatches]);
  const directorySlice = useConversationDirectorySlice({
    accountStore: account.store,
    taskProgressStore: account.taskProgress.store,
    currentThreadId: state.thread.id,
    referencedTaskThreadIds,
  });
  const paneVisible = usePaneVisibility();
  useEffect(() => {
    if (!dialogueOnly || !paneVisible) return;
    // Activation lasts for the service lifetime. Account-wide counts need no timeline render.
    const { taskProgress } = account;
    const hasOpenTasks = () => {
      const { working, needs_me } = taskProgress.store.counts;
      return (working ?? 0) > 0 || (needs_me ?? 0) > 0;
    };
    if (hasOpenTasks()) {
      taskProgress.activate();
      return;
    }
    const unsubscribe = subscribeStoreFields(taskProgress.store, ["counts"], () => {
      if (!hasOpenTasks()) return;
      unsubscribe();
      taskProgress.activate();
    });
    return unsubscribe;
  }, [account, dialogueOnly, paneVisible]);
  const sidebar = useService(ICompanionSidebar);
  const websites = useService(IWebPreview);
  const connectorGuidance = useService(IConnectorGuidance);
  const inbox = useService(IAssistantInbox);
  const environmentVariableService = useService(IEnvironmentVariable);
  const customMCPService = useService(ICustomMCP);
  const browserSignIns = useService(IBrowserSignIns);
  const threadPeek = usePromptThreadPeek();
  const openAgentThread = useDetachedCallback(
    (targetThreadId: string) => {
      threadPeek?.onDismiss();
      if (onOpenAgentThread) onOpenAgentThread(targetThreadId);
      else void account.openById(targetThreadId);
    },
    [account, onOpenAgentThread, threadPeek],
  );
  const prefetchAgentThread = useCallback(
    (targetThreadId: string) =>
      targetThreadId ? account.prefetchThread(targetThreadId) : Promise.resolve(),
    [account],
  );
  const minimalTimeline = !dialogueOnly && !agentIdentity;
  const lookupThreadCreator = useDetachedCallback(
    (userId: string) =>
      userId === account.account.id
        ? {
            status: "ready" as const,
            userId: account.account.id,
            memberPresent: true,
            online: true,
            avatarUrl: account.account.avatarUrl || null,
            avatarTransform: false,
            displayName: account.account.displayName || t("agent.conversation.currentUserFallback"),
          }
        : null,
    [account, t],
  );
  const readOnlyCards = !!state.thread.readOnlyReason || !threadAcceptsInput(state.thread.status);
  const parentTitle = threadLabel(state.thread as Thread);
  const openSubTask = useCallback(
    (childId: string, title?: string, agentKey?: string) => {
      sidebar.open(
        sidebarScopeKey,
        createSubTaskSidebarContent(state.thread.id, childId, title, agentKey, {
          title: parentTitle,
          readOnly: readOnlyCards,
        }),
      );
    },
    [parentTitle, readOnlyCards, sidebar, sidebarScopeKey, state.thread.id],
  );
  const scrollRestoreRef = useRef<ConversationScrollRestoreHandle | null>(null);
  const pendingNormalInputKey = state.pendingInputs
    .filter((input) => input.deliveryMode === "auto" || Boolean(input.steerRunId))
    .map((input) => input.id)
    .join("\u0000");
  const pendingNoPushInputKey = state.pendingInputs
    .filter(
      (input) =>
        Boolean(input.skipSendPush) &&
        (input.deliveryMode === "auto" || Boolean(input.steerRunId)),
    )
    .map((input) => input.id)
    .join("\u0000");
  const pendingQueueInputKey = state.queuedInputs
    .map((input) => input.id)
    .join("\u0000");
  const scrollVisible = scrollVisibleOverride ?? (agentIdentity ? directorySlice.surface === "home" : true);
  const hasExplicitLocateIntent =
    Boolean(suppressScrollRestore) ||
    Boolean(state.historyFocus) ||
    Boolean(state.locatingMessage) ||
    directorySlice.isTaskDrawerLocateTarget ||
    hasExplicitUrlLocateIntent(
      typeof window !== "undefined" ? window.location : null,
    );
  const focusedMatterId = focusedMatterSlice?.matterId ?? "";
  const sliceMessageCount =
    focusedMatterSlice?.segments.reduce((count, segment) => count + segment.messages.length, 0) ?? 0;
  const scrollContentRevision = `${state.messages.length}:${publishedReplies.length}:${state.queuedInputs.length}:${sliceMessageCount}`;
  const authoritativeBaselineReady =
    state.phase === "ready" &&
    state.snapshotAuthoritative &&
    state.liveSynced !== false;
  const authoritativeBaselineRevision = state.liveSyncRevision ?? 0;
  const keepOpeningPlaceRef = useRef<(() => void) | null>(null);
  const cancelJumpOnUserScrollRef = useRef<(() => void) | null>(null);
  const onUserScrollIntentRef = useRef(onUserScrollIntent);
  onUserScrollIntentRef.current = onUserScrollIntent;
  const scroll = useThreadConversationScroll(
    service,
    state.phase === "ready" && !(focusedMatterSlice?.loading && sliceMessageCount === 0),
    state.acceptedInputRevision,
    pendingNormalInputKey,
    scrollVisible,
    Boolean(state.historyFocus) && !focusedMatterId,
    {
      partKey: focusedMatterId,
      deferScrollRestore: deferScrollRestore && !hasExplicitLocateIntent,
      restoreHandleRef: scrollRestoreRef,
      contentRevision: scrollContentRevision,
      suppressScrollRestore: focusedMatterId
        ? Boolean(focusedMatterSlice?.scrollTarget)
        : hasExplicitLocateIntent,
      followTarget: dialogueOnly ? "newest-run" : "bottom",
      baselineAuthoritative: authoritativeBaselineReady,
      baselineRevision: authoritativeBaselineRevision,
      pendingQueueInputKey,
      pendingNoPushInputKey,
      inFlightInputKey: resolveInFlightInputKey(state.pendingInputs),
      liveTailSnapRevision: state.liveTailSnapRevision,
      onUserScrollIntent: () => {
        keepOpeningPlaceRef.current?.();
        cancelJumpOnUserScrollRef.current?.();
        onUserScrollIntentRef.current?.();
      },
    },
  );
  const { detach: detachScroll, viewportRef: scrollViewportRef } = scroll;
  const effectiveHistoryFocus = focusedMatterId ? undefined : state.historyFocus;
  const effectiveFollowEndMode = effectiveHistoryFocus ? "detached" : scroll.followEndMode;
  const isAtLiveBottom =
    effectiveFollowEndMode === "following" &&
    scroll.isAtLiveBottom &&
    !scroll.isTopAnchored &&
    !scroll.scrolledPastScreen &&
    !effectiveHistoryFocus;
  const isEndOnScreen = () => {
    const viewport = scrollViewportRef.current;
    const live = scroll.getLiveScrollState();
    if (!viewport || effectiveHistoryFocus || live.hasLaterRows) return false;
    if (live.mode === "following" && !live.scrolledPastScreen) return true;
    return (
      viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <=
      JUMP_BACK_MIN_DISPLACEMENT_PX
    );
  };
  const jumpBack = useJumpBack({
    threadId: focusedMatterId ? `${state.thread.id}#${focusedMatterId}` : state.thread.id,
    viewportRef: scrollViewportRef,
    acceptedInputRevision: state.acceptedInputRevision,
    atLiveBottom: isAtLiveBottom,
    historyFocus: effectiveHistoryFocus,
    isEndOnScreen,
  });
  const jumpTranscriptRef = useRef<JumpTranscript | null>(null);
  const attachmentNavigationRef = useRef<AttachmentNavigation | null>(null);
  const jump = useConversationJump({
    service,
    visible: scrollVisible,
    state: {
      threadId: focusedMatterId ? `${state.thread.id}#${focusedMatterId}` : state.thread.id,
      ready: focusedMatterSlice ? !focusedMatterSlice.loading : state.phase === "ready",
      locating: focusedMatterId ? false : Boolean(state.locatingMessage),
      historyFocus: effectiveHistoryFocus,
      matchTerms: focusedMatterId ? EMPTY_STRING_LIST : state.matchTerms,
      locateQuote: focusedMatterId ? undefined : state.locateQuote,
      scrollTarget: focusedMatterId ? focusedMatterSlice?.scrollTarget : state.scrollTarget,
    },
    jumpBack,
    transcriptRef: jumpTranscriptRef,
    attachmentsRef: attachmentNavigationRef,
    scrollRestoreRef,
    viewportRef: scrollViewportRef,
    detach: detachScroll,
    syncProgrammaticScroll: scroll.syncProgrammaticScroll,
    onDepart: () => keepOpeningPlaceRef.current?.(),
    ensureTargetReady,
  });
  cancelJumpOnUserScrollRef.current = jump.onUserScroll;
  const finding = useConversationFindShortcut({
    service,
    visible: scrollVisible,
    viewportRef: scrollViewportRef,
    liveContext: () => ({ publishedReplies, suppressedNativeReplyRunIds }),
  });
  const attachAttachmentNavigation = useCallback(
    (attachments: AttachmentNavigation | null) => {
      attachmentNavigationRef.current = attachments;
      const locator = attachments ? jump.toDrawn : null;
      if (typeof runAttachmentLocatorRef === "function") runAttachmentLocatorRef(locator);
      else if (runAttachmentLocatorRef) runAttachmentLocatorRef.current = locator;
    },
    [jump.toDrawn, runAttachmentLocatorRef],
  );
  const prevMentionsRef = useRef<Map<string, string>>(new Map());
  const mentions = useMemo(() => {
    const next = mentionPayloads([
      ...state.messages.map(message => message.input ?? message.notice?.input),
      ...state.pendingInputs.map(input => input.queuedInput),
    ]);
    const prev = prevMentionsRef.current;
    if (prev.size === next.size) {
      let same = true;
      for (const [k, v] of next) {
        if (prev.get(k) !== v) {
          same = false;
          break;
        }
      }
      if (same) return prev;
    }
    prevMentionsRef.current = next;
    return next;
  }, [state.messages, state.pendingInputs]);
  const displayRuns = state.historyFocus ? state.focusedRuns : state.conversationRuns;
  const { sourceMessages, sourceRuns, sourceInteractions, sliceSourceThreadByMessageId } = useMemo(() => {
    if (!focusedMatterSlice) {
      return {
        sourceMessages: state.messages,
        sourceRuns: displayRuns,
        sourceInteractions: undefined as ThreadService["store"]["interactions"] | undefined,
        sliceSourceThreadByMessageId: null as ReadonlyMap<string, string> | null,
      };
    }
    const matterId = focusedMatterSlice.matterId;
    const historicalMessages: DokodTranscriptMessage[] = [];
    const historicalRuns: ThreadService["store"]["conversationRuns"][number][] = [];
    const interactionById = new Map<string, ThreadService["store"]["interactions"][number]>();
    const sourceThreadByMsg = new Map<string, string>();
    let currentSeg: FocusedMatterSliceInput["segments"][number] | null = null;
    for (const seg of focusedMatterSlice.segments) {
      for (const ix of seg.interactions ?? []) {
        interactionById.set(ix.id, ix);
      }
      if (seg.routerConversationId === state.thread.id) {
        currentSeg = seg;
        for (const msg of seg.messages) {
          sourceThreadByMsg.set(msg.id, seg.routerConversationId);
        }
      } else {
        // Historical segments come from pre-/clear main or side Router Threads.
        // Re-scope to `state.thread.id` with ordinal "0" so `projectDokodConversation`
        // keeps them and sorts chronologically ahead of current-main messages without
        // colliding with current-main ordinals or triggering unread tracking.
        for (const msg of seg.messages) {
          if (seg.routerConversationId) {
            sourceThreadByMsg.set(msg.id, seg.routerConversationId);
          }
          historicalMessages.push({
            ...msg,
            threadId: state.thread.id,
            ordinal: "0",
          });
        }
        for (const run of seg.runs) historicalRuns.push(run);
      }
    }
    const liveInteractions = state.historyFocus ? state.focusedInteractions : state.interactions;
    for (const ix of liveInteractions) {
      interactionById.set(ix.id, ix);
    }

    const liveMessageById = new Map<string, DokodTranscriptMessage>();
    for (const msg of state.messages) liveMessageById.set(msg.id, msg);
    const liveRunById = new Map<string, (typeof displayRuns)[number]>();
    for (const run of displayRuns) liveRunById.set(run.run.id, run);

    const matterRunIds = new Set<string>();
    const matterInputIds = new Set<string>();
    if (currentSeg) {
      for (const run of currentSeg.runs) {
        if (run.run.id) matterRunIds.add(run.run.id);
      }
      for (const msg of currentSeg.messages) {
        if (msg.runId) matterRunIds.add(msg.runId);
        if (msg.input?.inputId) matterInputIds.add(msg.input.inputId);
      }
    }
    if (focusedMatterByInputId) {
      for (const [inpId, mId] of Object.entries(focusedMatterByInputId)) {
        if (mId === matterId) matterInputIds.add(inpId);
      }
    }
    if (state.lastEnqueuedInput?.matterId === matterId && state.lastEnqueuedInput.id) {
      matterInputIds.add(state.lastEnqueuedInput.id);
    }
    for (const msg of state.messages) {
      const inpId = msg.input?.inputId;
      if (inpId && matterInputIds.has(inpId) && msg.runId) {
        matterRunIds.add(msg.runId);
      }
    }

    const currentMsgById = new Map<string, DokodTranscriptMessage>();
    if (currentSeg) {
      for (const msg of currentSeg.messages) {
        // Live streaming messages always supersede older snapshot versions of the same ID.
        currentMsgById.set(msg.id, liveMessageById.get(msg.id) ?? msg);
      }
    }
    for (const msg of state.messages) {
      const inpId = msg.input?.inputId;
      if (
        (msg.runId && matterRunIds.has(msg.runId)) ||
        (inpId && matterInputIds.has(inpId))
      ) {
        currentMsgById.set(msg.id, msg);
      }
    }
    const currentMessages = [...currentMsgById.values()].sort((a, b) => {
      const ordA = Number(a.ordinal) || 0;
      const ordB = Number(b.ordinal) || 0;
      if (ordA > 0 && ordB > 0) return ordA - ordB;
      if (ordA > 0) return -1;
      if (ordB > 0) return 1;
      return 0;
    });

    const currentRunById = new Map<string, (typeof displayRuns)[number]>();
    if (currentSeg) {
      for (const run of currentSeg.runs) {
        currentRunById.set(run.run.id, liveRunById.get(run.run.id) ?? run);
      }
    }
    for (const run of displayRuns) {
      if (matterRunIds.has(run.run.id)) {
        currentRunById.set(run.run.id, run);
      }
    }

    return {
      sourceMessages: [...historicalMessages, ...currentMessages],
      sourceRuns: [...historicalRuns, ...currentRunById.values()],
      sourceInteractions: [...interactionById.values()],
      sliceSourceThreadByMessageId: sourceThreadByMsg,
    };
  }, [
    displayRuns,
    focusedMatterByInputId,
    focusedMatterSlice,
    state.focusedInteractions,
    state.historyFocus,
    state.interactions,
    state.lastEnqueuedInput,
    state.messages,
    state.thread.id,
  ]);
  const { requestCardAttachments, pendingRequestRunIds } = useThreadRequestCards({
    service,
    state,
    messages: focusedMatterSlice ? sourceMessages : undefined,
    readOnlyCards,
    externalPendingConfirmations,
    openSubTask,
    environmentVariableService,
    customMCPService,
    connectorGuidance,
    browserSignIns,
  });
  const { messages: publishedMessages, shownRuns, channelReplies: allChannelReplies, runReplies, voiceCalls } = useMemo(
    () =>
      projectPublishedReplies(
        sourceMessages,
        sourceRuns,
        publishedReplies,
        suppressedNativeReplyRunIds,
        state.revealedMessageId,
      ),
    [sourceMessages, sourceRuns, publishedReplies, suppressedNativeReplyRunIds, state.revealedMessageId],
  );
  const messages = useMemo(() => {
    const revealedId = state.revealedMessageId;
    if (!revealedId || (!dialogueOnly && !hideSettledRunWork)) return publishedMessages;
    const index = publishedMessages.findIndex(
      (message) =>
        message.id === revealedId &&
        !message.revealed &&
        !message.child &&
        !message.semantics?.memorySync &&
        isAssistantCommentary(message) &&
        !isBlankAssistantText(message),
    );
    if (index < 0) return publishedMessages;
    const next = [...publishedMessages];
    next[index] = { ...publishedMessages[index]!, revealed: true };
    return next;
  }, [dialogueOnly, hideSettledRunWork, publishedMessages, state.revealedMessageId]);
  const voiceCallByReplyId = useMemo(() => new Map(voiceCalls.map((item) => [item.id, item])), [voiceCalls]);
  // During a call the call itself shows that doko is at work.
  const inCall = useMicrophoneHeld();
  const hiddenWork = !state.historyFocus && !inCall && voiceRequestWorks(state);
  const currentWaitState = resolveRunWaitState(state.runs, state.thread, workspaceDirectory);
  const confirmingShown = useRunConfirmingShown(service.store, currentWaitState, state.runs);
  const runWaitState = currentWaitState === "confirming" && !confirmingShown ? undefined : currentWaitState;
  const runWaits = runWaitState !== undefined;
  const completedRuns = useMemo<CompletedRunCache>(() => new WeakMap(), [service]);
  const effectiveStartingRun = focusedMatterSlice
    ? state.lastEnqueuedInput?.matterId === focusedMatterSlice.matterId
      ? state.startingRun
      : null
    : state.historyFocus
      ? null
      : state.startingRun;
  const conversation = useMemo(
    () =>
      projectDokodConversation({
        thread: state.thread,
        messages,
        runs: shownRuns,
        preparingInputId: focusedMatterSlice
          ? state.lastEnqueuedInput?.matterId === focusedMatterSlice.matterId
            ? state.preparingInputId
            : ""
          : state.preparingInputId,
        startingRun: effectiveStartingRun,
        showToolCalls: !dialogueOnly,
        showReferences: Boolean(renderReferenceMessage),
        keepProcessingIndicator,
        hiddenWork: focusedMatterSlice ? false : hiddenWork,
        runWaits,
      }, completedRuns),
    [
      completedRuns,
      state.thread,
      messages,
      shownRuns,
      focusedMatterSlice,
      state.lastEnqueuedInput,
      state.preparingInputId,
      effectiveStartingRun,
      dialogueOnly,
      renderReferenceMessage,
      keepProcessingIndicator,
      hiddenWork,
      runWaits,
    ],
  );
  const taskTraceProjection = useThreadTaskTrace({
    service,
    currentThreadId: state.thread.id,
    readOnlyReason: state.thread.readOnlyReason,
    preparingInputId: state.preparingInputId,
    allMessages: sourceMessages,
    conversation,
    messages,
    allChannelReplies,
    runReplies,
    dialogueOnly,
    workDispatches,
    pendingReports,
    runLinks,
    runLinkedThreads,
    runActivities,
    taskStatuses,
    taskEnvironments,
    handoffAgents,
    unreadTaskTones,
    mentions,
    pendingRequestRunIds,
    referencedTaskThreadIds,
    directorySlice,
    workspaceDirectory,
    computersSynced: computerList.synced,
    account,
    jumpTo: jump.to,
    openAgentThread,
    prefetchAgentThread,
    onAcknowledgeUnreadTask,
    t,
    locale,
  });
  const {
    renderedConversation,
    taskTrace,
    channelReplies,
    dispatchThreadsByRun,
    dispatchedTaskAgents,
    taskAgentKeysById,
    threadTitlesById,
    relatedThreadsByRun,
    effectiveRunActivities,
    replyGroupById,
    effectiveMessageActivities,
    pendingTransitionStatus,
    filterVisibleTaskLinks,
    pendingStop,
    setPendingStop,
    handleConfirmStopTask,
    assistantTaskFooterContextValue,
    assistantChromeKeyByMessageId,
    renderAssistantHeader,
    renderAssistantFooter,
    jumpToMessage,
    suppressEmptyProcessingIndicator,
  } = taskTraceProjection;
  useAnswerHighlight(scrollViewportRef, dialogueOnly ? taskTrace : null);

  const displayConversationCacheRef = useRef(createDisplayConversationCache());
  const projectDisplay = useDetachedCallback((messages: DokodTranscriptMessage[]) => {
    if (!taskTrace) return messages;
    return projectDisplayMessagesWithCache({
      messages,
      origin: window.location.origin,
      cache: displayConversationCacheRef.current,
      resolveStrippedThreadIds: (message) => {
        const taskLinks = taskTrace.byMessageId.get(message.id)?.taskLinks;
        if (!taskLinks?.length) return null;
        const footerLinks = filterVisibleTaskLinks(taskLinks, `msg:${message.id}`);
        const threadIds = new Set(footerLinks.map((link) => link.threadId));
        for (const link of taskLinks) {
          if (link.dispatched) threadIds.add(link.threadId);
        }
        return threadIds.size > 0 ? threadIds : null;
      },
    });
  }, [filterVisibleTaskLinks, taskTrace]);
  const projectPreview = useDetachedCallback(
    (message: DokodTranscriptMessage) => projectDisplay([message])[0]!,
    [projectDisplay],
  );
  const displayConversation = useMemo(() => {
    const displayMessages = projectDisplay(renderedConversation.messages);
    return displayMessages === renderedConversation.messages
      ? renderedConversation
      : { ...renderedConversation, messages: displayMessages };
  }, [projectDisplay, renderedConversation]);
  const voiceMinutesCandidates = useMemo(
    () => voiceMinutesCandidateIds(
      dialogueOnly && state.thread.origin === "router" ? state.messages : [],
      state.hasMore,
    ),
    [dialogueOnly, state.hasMore, state.messages, state.thread.origin],
  );
  const minutesFoldDefaults = useMemo(
    () => voiceMinutesFoldDefaults(state.messages, voiceMinutesCandidates),
    [state.messages, voiceMinutesCandidates],
  );
  const collapsedReplyDeliverablesRef = useRef<ReadonlyMap<string, { readonly deliverables: readonly RunDeliverable[] }> | null>(null);
  const {
    buildAssistantCollapseControl,
    ensureReplyExpandedForLocate,
    expandAssistantReply,
    handleLoadMessageBodyRef,
    hydrateTruncatedReply,
    renderedMessagesRef,
    resolveAssistantCollapse,
  } = useAssistantReplyCollapse({
    channelReplies,
    deliverableRunCacheRef: collapsedReplyDeliverablesRef,
    dialogueOnly,
    effectiveFollowEndMode,
    foldDefaults: minutesFoldDefaults,
    renderedMessages: renderedConversation.messages,
    scrollViewportRef,
    scrollVisible,
    state,
    t,
  });
  const flowMessagesRef = useRef(renderedConversation.messages);
  jumpTranscriptRef.current = {
    loadedMessages: state.messages,
    hasMessage: (id) => flowMessagesRef.current.some((message) => message.id === id),
    expand: ensureReplyExpandedForLocate,
    hydrate: hydrateTruncatedReply,
  };
  const inboxState = usePaneSnapshot(inbox.store);
  const allowSaveToInbox = isSaveableInboxOrigin(state.thread.origin);
  const savedInboxMessageIds = allowSaveToInbox
    ? (inboxState.savedMessageItemIds[state.thread.id] ?? EMPTY_SAVED_INBOX_MAP)
    : EMPTY_SAVED_INBOX_MAP;
  const savingInboxMessageIds = useMemo(() => {
    if (!allowSaveToInbox || inboxState.savingMessageKeys.length === 0) return EMPTY_STRING_SET;
    const prefix = `${state.thread.id}:`;
    const next = new Set<string>();
    for (const key of inboxState.savingMessageKeys) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      if (rest && !rest.endsWith(":excerpt")) next.add(rest);
    }
    return next.size > 0 ? next : EMPTY_STRING_SET;
  }, [allowSaveToInbox, inboxState.savingMessageKeys, state.thread.id]);
  const referenceMessageIdByReplyId = useMemo(() => {
    const map = new Map<string, string>();
    for (const msg of state.messages) {
      if (msg.kind === "reference" && msg.reference?.refKind === "router_reply" && msg.reference.refId) {
        map.set(msg.reference.refId, msg.id);
      }
    }
    return map;
  }, [state.messages]);
  const publishedReplyIds = useMemo(() => {
    const set = new Set<string>();
    for (const reply of publishedReplies) {
      if (reply.id) set.add(reply.id);
    }
    return set;
  }, [publishedReplies]);
  const messagesRef = useRef(state.messages);
  messagesRef.current = state.messages;
  const referenceMessageIdByReplyIdRef = useRef(referenceMessageIdByReplyId);
  referenceMessageIdByReplyIdRef.current = referenceMessageIdByReplyId;
  const publishedReplyIdsRef = useRef(publishedReplyIds);
  publishedReplyIdsRef.current = publishedReplyIds;
  const resolveSaveableExcerptMessageId = useCallback((rawMessageId: string): string | null => {
    if (!rawMessageId) return null;
    if (rawMessageId.startsWith(CHANNEL_REPLY_PREFIX)) {
      const replyId = rawMessageId.slice(CHANNEL_REPLY_PREFIX.length);
      if (!replyId || !publishedReplyIdsRef.current.has(replyId)) return null;
      return referenceMessageIdByReplyIdRef.current.get(replyId) ?? null;
    }
    const target = messagesRef.current.find((msg) => msg.id === rawMessageId);
    if (!target || !canSaveTranscriptMessageToInbox(target, false)) return null;
    return target.id;
  }, []);
  useEffect(
    () => (allowSaveToInbox ? inbox.watchSavedMessages(account) : undefined),
    [account, allowSaveToInbox, inbox],
  );
  const resolvedInboxProbeRef = useRef<{
    threadId: string;
    revision: number;
    resolved: Set<string>;
    inFlight: Set<string>;
  }>({
    threadId: "",
    revision: -1,
    resolved: new Set(),
    inFlight: new Set(),
  });
  useEffect(() => {
    const threadId = state.thread.id;
    const revision = inboxState.savedMessageRevision;
    if (!allowSaveToInbox || !threadId || state.messages.length === 0) return;
    if (
      resolvedInboxProbeRef.current.threadId !== threadId ||
      resolvedInboxProbeRef.current.revision !== revision
    ) {
      resolvedInboxProbeRef.current = {
        threadId,
        revision,
        resolved: new Set(),
        inFlight: new Set(),
      };
    }
    const probe = resolvedInboxProbeRef.current;
    const pending: string[] = [];
    for (const msg of state.messages) {
      let id = "";
      if (msg.kind === "reference" && msg.reference?.refKind === "router_reply" && msg.reference.refId) {
        if (publishedReplyIds.has(msg.reference.refId)) id = msg.id;
      } else if (canSaveTranscriptMessageToInbox(msg, false)) {
        id = msg.id;
      }
      if (!id || probe.resolved.has(id) || probe.inFlight.has(id)) continue;
      probe.inFlight.add(id);
      pending.push(id);
    }
    if (pending.length > 0) {
      void inbox.resolveSavedMessages(threadId, pending).then((ok) => {
        const current = resolvedInboxProbeRef.current;
        if (current.threadId !== threadId || current.revision !== revision) return;
        for (const id of pending) {
          current.inFlight.delete(id);
          if (ok) current.resolved.add(id);
        }
      });
    }
  }, [allowSaveToInbox, inbox, inboxState.savedMessageRevision, publishedReplyIds, state.messages, state.thread.id]);
  const showSavedToInboxToast = useDetachedCallback(
    (itemId: string) => {
      toast.success(t("agent.conversation.savedToInboxToast"), {
        action: {
          label: t("common.actions.view"),
          onClick: () => inbox.select(itemId),
        },
      });
    },
    [inbox, t],
  );
  const handleSaveCanonicalMessageToInbox = useDetachedCallback(
    (messageId: string) => {
      if (!allowSaveToInbox || !state.thread.id || !messageId) return;
      const existingItemId = inbox.store.savedMessageItemIds[state.thread.id]?.[messageId];
      if (existingItemId) {
        inbox.select(existingItemId);
        return;
      }
      playUiSound("tick", { volume: 0.65 });
      void inbox.saveMessage({ threadId: state.thread.id, messageId }).then((saved) => {
        if (saved) showSavedToInboxToast(saved.id);
      });
    },
    [allowSaveToInbox, inbox, showSavedToInboxToast, state.thread.id],
  );
  const canSaveToInbox = useDetachedCallback(
    (m: DokodTranscriptMessage, final: boolean) =>
      allowSaveToInbox && canSaveTranscriptMessageToInbox(m, final),
    [allowSaveToInbox],
  );
  const handleSaveTranscriptMessageToInbox = useCallback(
    (m: DokodTranscriptMessage) => {
      handleSaveCanonicalMessageToInbox(m.id);
    },
    [handleSaveCanonicalMessageToInbox],
  );
  const handleSaveExcerptToInbox = useCallback(
    (payload: ConversationQuotePayload) => {
      if (!allowSaveToInbox || !state.thread.id) return false;
      const canonicalMessageId = resolveSaveableExcerptMessageId(payload.messageId);
      if (!canonicalMessageId) return false;
      playUiSound("tick", { volume: 0.65 });
      void inbox
        .saveMessage({
          threadId: state.thread.id,
          messageId: canonicalMessageId,
          excerpt: {
            text: payload.text,
            ...(payload.startOffset !== undefined && payload.endOffset !== undefined
              ? { startOffset: payload.startOffset, endOffset: payload.endOffset }
              : {}),
            ...(payload.prefix ? { prefix: payload.prefix } : {}),
            ...(payload.suffix ? { suffix: payload.suffix } : {}),
          },
        })
        .then((saved) => {
          if (saved) showSavedToInboxToast(saved.id);
        });
      return true;
    },
    [allowSaveToInbox, inbox, resolveSaveableExcerptMessageId, showSavedToInboxToast, state.thread.id],
  );
  const handleSaveExcerptToInboxRef = useRef(handleSaveExcerptToInbox);
  handleSaveExcerptToInboxRef.current = handleSaveExcerptToInbox;
  const canQuoteSelection = !state.thread.readOnlyReason && threadAcceptsInput(state.thread.status);
  const messageQuoteAction = useMemo(
    () =>
      !canQuoteSelection && !allowSaveToInbox
        ? null
        : createMessageQuoteSelectionAction({
            canInsertQuote: canQuoteSelection ? () => service.canInsertMessageQuote() : undefined,
            onInsertQuote: canQuoteSelection ? (quote) => service.insertMessageQuote(quote) : undefined,
            onSaveExcerpt: allowSaveToInbox ? (payload) => handleSaveExcerptToInboxRef.current(payload) : undefined,
            canSaveMessage: allowSaveToInbox
              ? (rawId) => Boolean(resolveSaveableExcerptMessageId(rawId))
              : undefined,
          }),
    [
      allowSaveToInbox,
      canQuoteSelection,
      locale,
      resolveSaveableExcerptMessageId,
      service,
    ],
  );
  const jumpToMinimapMessage = useCallback(
    (messageId: string) =>
      jump.to({
        targetId: messageId,
        oneWay: true,
        instant: true,
        alignment: { align: "top", topOffset: TIMELINE_MINIMAP_TARGET_OFFSET },
      }),
    [jump.to],
  );
  const quotePayload = useDetachedCallback((href: string): MessageQuotePayload | null => {
    const reference = parseMessageQuoteMentionHref(href);
    if (reference) return reference.payload;
    const mention = parseRichTextMentionHref(href);
    const stored = mention?.providerId === MESSAGE_QUOTE_MENTION_KIND ? mentions.get(`${MESSAGE_QUOTE_MENTION_KIND}/${mention.entityId}`) : undefined;
    return parseMessageQuotePayload(stored);
  }, [mentions]);
  const pullRequestBridge = useContext(MarkdownPullRequestContext);
  const conversationPullRequestBridge = useMemo(
    () => pullRequestBridge && { ...pullRequestBridge, inConversation: true },
    [pullRequestBridge],
  );
  const jumpToMessageQuote = useCallback(
    (payload: MessageQuotePayload) => {
      if (payload.origin) {
        openQuoteOrigin(payload.origin.url, pullRequestBridge, {
          title: payload.origin.title,
          locate: {
            text: payload.text,
            ...(payload.origin.location ? { location: payload.origin.location } : {}),
          },
        });
        return;
      }
      jump.to({ targetId: payload.messageId, locate: locateQuoteInRow(payload) });
    },
    [jump.to, pullRequestBridge],
  );
  useEffect(() => {
    if (typeof quoteJumpRef === "function") quoteJumpRef(jumpToMessageQuote);
    else if (quoteJumpRef) quoteJumpRef.current = jumpToMessageQuote;
    return () => {
      if (typeof quoteJumpRef === "function") quoteJumpRef(null);
      else if (quoteJumpRef) quoteJumpRef.current = null;
    };
  }, [jumpToMessageQuote, quoteJumpRef]);
  const minimapAssistantLabel =
    agentIdentity?.name ||
    (state.thread.agentKey
      ? resolveAgentArtwork(state.thread.agentKey, "providerRail").displayName
      : t("agent.conversation.assistantRole"));
  const minimapUserProfile = useMemo(
    () => ({
      name: profileAccount.displayName || account.account.displayName || null,
      avatarUrl: profileAccount.avatarUrl || account.account.avatarUrl || null,
    }),
    [
      account.account.avatarUrl,
      account.account.displayName,
      profileAccount.avatarUrl,
      profileAccount.displayName,
    ],
  );
  const openWebsiteInSidebar = useDetachedCallback((rawUrl: string) => {
    if (openDesktopBrowserPanel(sidebar, sidebarScopeKey, rawUrl)) return;
    if (websites.open(rawUrl, sidebarScopeKey, { annotationContext })) {
      window.open(rawUrl, "_blank", "noopener,noreferrer");
    }
  }, [annotationContext, sidebar, sidebarScopeKey, websites]);
  const openLink = useDetachedCallback((href: string) => {
    const quote = quotePayload(href);
    if (quote) {
      jumpToMessageQuote(quote);
      return;
    }
    const webPreviewRef = parseWebPreviewMention(href);
    if (webPreviewRef) {
      openWebsiteInSidebar(webPreviewRef.url);
      return;
    }
    const driveRef = parseDriveItemMention(href, window.location.origin);
    if (driveRef) {
      onOpenDriveItemInSidebar({ itemId: driveRef.id });
      return;
    }
    const automationRef = parseAutomationMention(href, window.location.origin);
    if (automationRef) {
      account.openAutomation(automationRef.id);
      return;
    }
    const inboxRef = parseInboxItemMention(href);
    if (inboxRef) {
      inbox.select(inboxRef.id);
      return;
    }
    const threadId = threadIdFromLink(href, window.location.origin);
    if (threadId) openAgentThread(threadId);
    else if (URL.canParse(href)) {
      const url = new URL(href);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return;
      try {
        if (openDesktopBrowserPanel(sidebar, sidebarScopeKey, url.href)) return;
        window.open(url.href, "_blank", "noopener,noreferrer");
      } catch {
        return;
      }
    }
  }, [account, inbox, jumpToMessageQuote, onOpenDriveItemInSidebar, openAgentThread, openWebsiteInSidebar, quotePayload, sidebar, sidebarScopeKey]);
  const prevSettledRunIdsRef = useRef<ReadonlySet<string>>(EMPTY_STRING_SET);
  useMemo(() => {
    const ids = new Set<string>();
    for (const entry of renderedConversation.runs) {
      if (SETTLED_REPLY_RUN_STATES.has(entry.run.state)) {
        ids.add(entry.run.id);
      }
    }
    const next: ReadonlySet<string> = ids.size ? ids : EMPTY_STRING_SET;
    if (!sameStringSet(prevSettledRunIdsRef.current, next)) {
      prevSettledRunIdsRef.current = next;
    }
  }, [renderedConversation.runs]);
  const canReplyToMessage = useDetachedCallback(
    (source: ConversationMessage, _final: boolean) =>
      !(source as DokodTranscriptMessage).revealed &&
      !state.thread.readOnlyReason &&
      threadAcceptsInput(state.thread.status) &&
      canReplyTo(source, {
        runSettled: Boolean(source.runId && prevSettledRunIdsRef.current.has(source.runId)),
      }),
    [state.thread.readOnlyReason, state.thread.status],
  );
  const handleReplyToMessage = useCallback(
    (source: ConversationMessage) => {
      if (
        messagesRef.current.some((item) => item.id === source.id) &&
        canCanonicalReplyTo(source)
      ) {
        service.selectReply(source.id);
        return;
      }
      service.selectReplyQuote(draftReply(source));
      if (source.bodyTruncated) {
        const loadBody = handleLoadMessageBodyRef.current;
        if (loadBody) {
          void loadBody(source.id, source.detailVersion || source.version)
            .then((fullText) => {
              if (!fullText || service.store.replyTo?.target.messageId !== source.id) return;
              service.selectReplyQuote(
                draftReply({
                  ...source,
                  bodyTruncated: false,
                  textBody: { text: fullText },
                }),
              );
            })
            .catch(() => {});
        }
      }
    },
    [service],
  );
  const handleRenderMessageAction = useDetachedCallback((source: ConversationMessage, final: boolean) => {
    const reply = canReplyToMessage(source, final);
    const extra = renderMessageAction?.(source);
    if (!reply && !extra) return;
    return renderReplyAction(source, {
      canReply: reply,
      extra,
      label: t("agent.conversation.replyAction"),
      onReply: handleReplyToMessage,
    });
  }, [canReplyToMessage, handleReplyToMessage, renderMessageAction, t]);
  const handleLinkAction = useDetachedCallback<NonNullable<ComponentProps<typeof AgentConversationFlow>["onLinkAction"]>>(action => {
    if (action.type === "open-custom-mention" && action.kind === "message-quote") {
      const quote = quotePayload(action.href);
      if (quote) jumpToMessageQuote(quote);
      return;
    }
    if (action.type === "open-custom-mention" && action.kind === "connector") {
      const reference = parseConnectorMention(action.href);
      if (reference) {
        const requestId = reference.requestId ?? "";
        const attachmentId = requestId ? requestCardAttachmentId("connector", requestId) : "";
        if (attachmentId && requestCardAttachments.some((card) => card.id === attachmentId)) {
          jump.toDrawn(attachmentId);
          void connectorGuidance.refreshRequest(requestId);
        } else {
          connectorGuidance.open(reference.threadId ? reference : { ...reference, threadId: state.thread.id });
        }
      }
      return;
    }
    if (action.type === "open-custom-mention" && action.kind === "custom-mcp") {
      const reference = parseCustomMCPMention(action.href);
      if (reference) {
        if (reference.serverId) {
          account.navigate("connectors");
        } else if (reference.threadId && reference.threadId !== state.thread.id) {
          openAgentThread(reference.threadId);
        } else {
          jump.toDrawn(requestCardAttachmentId("custom_mcp", reference.requestId));
          void customMCPService.refreshRequest(reference.requestId);
        }
      }
      return;
    }
    if (action.type === "open-custom-mention" && action.kind === "drive-item") {
      const reference = parseDriveItemMention(action.href, window.location.origin);
      if (reference) onOpenDriveItemInSidebar({ itemId: reference.id });
      return;
    }
    if (action.type === "open-custom-mention" && action.kind === "automation") {
      const reference = parseAutomationMention(action.href, window.location.origin);
      if (reference) account.openAutomation(reference.id);
      return;
    }
    if (action.type === "open-custom-mention" && action.kind === "inbox-item") {
      const reference = parseInboxItemMention(action.href);
      if (reference) inbox.select(reference.id);
      return;
    }
    if (action.type === "open-custom-mention" && action.kind === "web-preview") {
      const reference = parseWebPreviewMention(action.href);
      if (reference) openWebsiteInSidebar(reference.url);
      return;
    }
    if (action.type === "open-agent-thread") {
      if (action.scopeId === "dokod") openAgentThread(action.agentThreadId);
      return;
    }
    const href = action.type === "open-url" ? action.url : action.type === "open-workspace-file" ? action.path : null;
    if (!href) return;
    if (action.type === "open-url") openLink(href);
    else {
      const threadId = threadIdFromLink(href, window.location.origin);
      if (threadId) openAgentThread(threadId);
    }
  }, [account, connectorGuidance, customMCPService, inbox, jump.toDrawn, jumpToMessageQuote, onOpenDriveItemInSidebar, openAgentThread, openLink, openWebsiteInSidebar, quotePayload, requestCardAttachments, state.thread.id]);
  const { deliverableAttachments, deliverableRunCacheRef } = useThreadDeliverableAttachments({
    activeAttachmentId,
    activeDriveItemId,
    channelReplies,
    onCiteAttachment,
    onOpenAttachmentInSidebar,
    onOpenDriveItemInSidebar,
    openWebsiteInSidebar,
    renderedConversation,
    service,
  });
  collapsedReplyDeliverablesRef.current = deliverableRunCacheRef.current;
  const resolvedRunTaskTitles = useMemo(() => {
    const titles = new Map(Object.entries(runTaskTitles));
    for (const [runId, ids] of dispatchThreadsByRun) {
      for (const id of ids) {
        const title = threadTitlesById.get(id);
        if (title && !titles.has(runId)) titles.set(runId, title);
      }
    }
    for (const [runId, ids] of relatedThreadsByRun) {
      for (const id of ids) {
        const title = threadTitlesById.get(id);
        if (title && !titles.has(runId)) titles.set(runId, title);
      }
    }
    return titles;
  }, [dispatchThreadsByRun, relatedThreadsByRun, threadTitlesById, runTaskTitles]);
  const fallbackCatalogThreadTitle =
    directorySlice.surface !== "home" ? (state.thread.title?.trim() ?? "") : "";
  const releaseCatalogRef = useRef<(() => void) | null>(null);
  const lastCatalogSignatureRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!registerPreviewCatalog || !sidebarScopeKey) {
      releaseCatalogRef.current?.();
      releaseCatalogRef.current = null;
      lastCatalogSignatureRef.current = null;
    }
  }, [registerPreviewCatalog, sidebarScopeKey]);
  const syncPreviewCatalogItems = useCallback(
    (items: readonly CompanionSidebarCatalogItem[]) => {
      if (!registerPreviewCatalog || !sidebarScopeKey) return;
      const signature = `${sidebarScopeKey}\u0001${items.length}\u0001${items
        .map((item) => `${item.key}\u0000${item.kind}\u0000${item.title}\u0000${item.subtitle ?? ""}\u0000${item.fileName ?? ""}\u0000${item.mimeType ?? ""}\u0000${item.imageUrl ?? ""}\u0000${item.messageId ?? ""}\u0000${item.createdAtMs ?? ""}\u0000${item.canLocate ? "1" : "0"}`)
        .join("\u0002")}`;
      if (lastCatalogSignatureRef.current === signature) return;
      lastCatalogSignatureRef.current = signature;
      releaseCatalogRef.current = sidebar.setCatalog(sidebarScopeKey, [...items]);
    },
    [registerPreviewCatalog, sidebar, sidebarScopeKey],
  );
  useLayoutEffect(
    () => () => {
      releaseCatalogRef.current?.();
      releaseCatalogRef.current = null;
      lastCatalogSignatureRef.current = null;
    },
    [sidebar, sidebarScopeKey],
  );
  const hasActiveUnsentUserInput = useMemo(
    () =>
      state.pendingInputs.some((input) => input.status !== "failed") ||
      state.queuedInputs.some((input) => !input.failureDetail),
    [state.pendingInputs, state.queuedInputs],
  );
  const resolvedRunTaskTitlesRef = useRef(resolvedRunTaskTitles);
  resolvedRunTaskTitlesRef.current = resolvedRunTaskTitles;
  const markChoiceSeenRef = useRef<(messageId: string) => void>(() => {});
  const choicesDisabledRef = useRef(Boolean(choicesDisabled));
  choicesDisabledRef.current = Boolean(choicesDisabled);
  const handleSelectQuickReply = useMemo(() => {
    if (!onSelectChoice) return undefined;
    return (
      choice: string,
      source?: QuickReplyChoiceSource & { readonly taskTitle?: string },
      page?: InlineHtmlSend,
    ): boolean => {
      if (
        choicesDisabledRef.current ||
        service.store.switchingExecution ||
        service.store.command ||
        service.store.sendUnconfirmed ||
        service.store.thread.readOnlyReason ||
        !threadAcceptsInput(service.store.thread.status)
      ) {
        return false;
      }
      const trimmedChoice = choice.trim();
      if (!trimmedChoice) return false;
      if (source?.messageId) markChoiceSeenRef.current(source.messageId);
      const originalMessage = source?.messageId
        ? messagesRef.current.find((message) => message.id === source.messageId)
        : undefined;
      const taskTitle = source?.taskTitle ||
        (source?.runId ? resolvedRunTaskTitlesRef.current.get(source.runId) : undefined);
      const { text, replyTo } = resolveQuickReply(
        trimmedChoice, originalMessage, source && { ...source, taskTitle },
      );
      if (!text.trim()) return false;
      return onSelectChoice(text, {
        ...(replyTo ? { replyTo } : {}),
        skipSendPush: true,
        ...(page ? { inputOrigin: "inline_html", onSettled: page.onSettled } : {}),
      }) !== false;
    };
  }, [onSelectChoice, service]);
  const handleEditQuickReply = useMemo(() => {
    if (!onSelectChoice) return undefined;
    return (
      choice: string,
      source?: QuickReplyChoiceSource & {
        readonly taskTitle?: string;
        readonly replyQuote?: ReplyQuote;
      },
    ): boolean => {
      if (choicesDisabledRef.current) return false;
      const trimmedChoice = choice.trim();
      if (!trimmedChoice) return false;
      if (source?.messageId) markChoiceSeenRef.current(source.messageId);
      const originalMessage = source?.messageId
        ? messagesRef.current.find((message) => message.id === source.messageId)
        : undefined;
      const taskTitle = source?.taskTitle ||
        (source?.runId ? resolvedRunTaskTitlesRef.current.get(source.runId) : undefined);
      const { text, replyTo } = resolveQuickReplyDraft(
        trimmedChoice,
        originalMessage,
        source && { ...source, taskTitle },
      );
      if (!text) return false;
      return service.draftQuickReply(text, replyTo);
    };
  }, [onSelectChoice, service]);
  const canRetryStoppedRun =
    !state.thread.readOnlyReason && threadAcceptsInput(state.thread.status);
  const handleRetryStoppedRun = useDetachedCallback(
    (run: TranscriptRun, text: string) => {
      let matterId: string | undefined;
      if (!focusedMatterSlice && focusedMatterByInputId && run?.id) {
        const openingMsg = messagesRef.current.find(
          (m) => m.role === "user" && m.runId === run.id && m.input?.inputId,
        );
        const inpId = openingMsg?.input?.inputId;
        if (inpId && focusedMatterByInputId[inpId]) {
          matterId = focusedMatterByInputId[inpId];
        }
      }
      if (onSelectChoice) {
        onSelectChoice(text, matterId ? { matterId } : undefined);
        return;
      }
      void service.sendTextPreservingDraft(text, "auto", matterId ? { matterId } : undefined);
    },
    [focusedMatterByInputId, focusedMatterSlice, onSelectChoice, service],
  );
  const retryStoppedRunDisabled = Boolean(
    choicesDisabled || state.sendUnconfirmed || state.command,
  );
  const computerDirectory = usePaneSnapshot(account.computers.store.directory);
  // A Task stays with its files, so a local computer only helps when they are on one.
  const canGoLocal = state.thread.origin === "router" ||
    computerDirectory.computers.some(item => item.computerId === state.thread.workspaceComputerId && isLocalComputer(item.kind));
  const renderFailureActions = useCallback((run: TranscriptRun) => (
    <>
      {renderRunFailureActions?.(run)}
      <ReturnedInputActions service={service} runId={run.id} />
    </>
  ), [renderRunFailureActions, service]);
  const settledInteractionCards = useSettledInteractionCards({
    service,
    state,
    messages: focusedMatterSlice ? sourceMessages : undefined,
    interactions: sourceInteractions,
    onLinkClick: openLink,
  });
  const cardAttachments = useMemo(
    () =>
      settledInteractionCards.length > 0
        ? [...requestCardAttachments, ...settledInteractionCards]
        : requestCardAttachments,
    [requestCardAttachments, settledInteractionCards],
  );
  const pendingChoiceBadgeLabel = t("agent.conversation.pendingChoice.badge");
  const {
    preparedChannelReplies,
    dismissedChoiceMessageIds,
    openChoiceIds,
    blockingConfirmationItems,
    pendingConfirmationIds: pendingChoiceMessageIds,
    combinedRunAttachments,
    inlineChannelRepliesByReplyId,
  } = useThreadRunAttachments({
    trace: taskTraceProjection,
    buildAssistantCollapseControl,
    choicesDisabled,
    deliverableAttachments,
    dialogueOnly,
    externalPendingConfirmations,
    handleSelectQuickReply,
    handleEditQuickReply,
    locale,
    mentions,
    onAcknowledgeUnreadTask,
    onSaveMessageToInbox: allowSaveToInbox ? handleSaveCanonicalMessageToInbox : undefined,
    openAgentThread,
    openLink,
    ownerDecisionRunIds,
    pendingChoiceBadgeLabel,
    prefetchAgentThread,
    publishedReplies,
    readOnlyCards,
    referenceMessageIdByReplyId: allowSaveToInbox ? referenceMessageIdByReplyId : undefined,
    renderReferenceMessage,
    replyTaskTitles,
    requestCardAttachments: cardAttachments,
    resolvedRunTaskTitles,
    resumedTaskIds,
    runAttachments,
    savedInboxMessageIds: allowSaveToInbox ? savedInboxMessageIds : undefined,
    savingInboxMessageIds: allowSaveToInbox ? savingInboxMessageIds : undefined,
    selectReplyQuote: (quote) => service.selectReplyQuote(quote),
    state,
    stoppingTaskIds: directorySlice.stoppingTaskIds,
    t,
    taskEnvironments,
    threadPeek,
    unreadTaskTones,
    workDispatches,
  });
  const silentAutomationIdsRef = useRef<ReadonlySet<string>>(EMPTY_STRING_SET);
  const silentAutomationIds = useMemo(() => {
    if (!dialogueOnly || !handoffReadRunIds?.length) return EMPTY_STRING_SET;
    const answeredRunIds = new Set([
      ...dispatchThreadsByRun.keys(),
      ...pendingRequestRunIds,
      ...(ownerDecisionRunIds ?? []),
      ...runReplies.map((reply) => reply.runId),
      ...combinedRunAttachments.flatMap((item) => item.anchorRunId ?? []),
    ]);
    const next = silentAutomationInputIds({
      messages: renderedConversation.messages,
      runs: renderedConversation.runs,
      handoffReadRunIds,
      answeredRunIds,
      historyFocused: Boolean(state.historyFocus),
    });
    if (sameStringSet(silentAutomationIdsRef.current, next)) return silentAutomationIdsRef.current;
    return (silentAutomationIdsRef.current = next);
  }, [
    combinedRunAttachments,
    dialogueOnly,
    dispatchThreadsByRun,
    handoffReadRunIds,
    ownerDecisionRunIds,
    pendingRequestRunIds,
    renderedConversation.messages,
    renderedConversation.runs,
    runReplies,
    state.historyFocus,
  ]);
  const handleRenderUserMessage = useDetachedCallback((message: ConversationMessage, footer?: ReactNode) => {
    return (
      <ThreadUserInput
        message={message}
        service={service}
        inputOrigin={markedInputOrigin(message.input?.inputOrigin)}
        onLinkClick={openLink}
        onJumpToQuote={jumpToMessage}
        disableReplyQuoteJump={Boolean(focusedMatterSlice)}
        hideGuidanceWaitingStatus={hideGuidanceWaitingStatus}
        silentlyCompleted={silentAutomationIds.has(message.id)}
        locatingSource={Boolean(locatingInputId) && message.input?.inputId === locatingInputId}
        onLocateSource={onLocateInputSource}
        footer={footer}
      />
    );
  }, [focusedMatterSlice, hideGuidanceWaitingStatus, jumpToMessage, locatingInputId, onLocateInputSource, service, openLink, silentAutomationIds]);
  const navigableChoiceIds = useMemo(
    () =>
      onSelectChoice && !readOnlyCards
        ? openChoiceIds.filter((id) => !pendingChoiceMessageIds.has(id))
        : EMPTY_STRING_LIST,
    [onSelectChoice, openChoiceIds, pendingChoiceMessageIds, readOnlyCards],
  );
  const choiceChannelReplies = useMemo(
    () =>
      preparedChannelReplies.map((item) => ({
        id: item.replyAttachmentId,
        rawId: item.reply.id,
        runId: item.reply.runId || undefined,
        createdAtMs: item.replyAtMs,
      })),
    [preparedChannelReplies],
  );
  const unseenChoices = useUnseenChoices({
    threadId: state.thread.id,
    baselineReady: state.phase === "ready" && state.snapshotAuthoritative && !state.historyFocus,
    visible: scrollVisible,
    openChoiceIds: navigableChoiceIds,
    messages: renderedConversation.messages,
    rawMessages: state.messages,
    channelReplies: choiceChannelReplies,
    viewportRef: scrollViewportRef,
    isFollowingTail: () => {
      const live = scroll.getLiveScrollState();
      return live.mode === "following" && !live.isTopAnchored && !live.hasLaterRows && !state.historyFocus;
    },
  });
  markChoiceSeenRef.current = unseenChoices.markSeen;
  const conversationForFlow = useMemo(() => {
    if (!renderReferenceMessage) return displayConversation;
    const filtered = displayConversation.messages.filter((message) => {
      if (message.kind !== "reference") return true;
      const ref = message.reference;
      if (!ref?.refKind || !ref.refId) return false;
      if (
        ref.refKind === "router_reply" &&
        (inlineChannelRepliesByReplyId.has(ref.refId) || voiceCallByReplyId.has(ref.refId))
      ) {
        return true;
      }
      return canRenderReferenceMessage ? canRenderReferenceMessage(message) : true;
    });
    return filtered.length === displayConversation.messages.length
      ? displayConversation
      : { ...displayConversation, messages: filtered };
  }, [
    canRenderReferenceMessage,
    displayConversation,
    inlineChannelRepliesByReplyId,
    renderReferenceMessage,
    voiceCallByReplyId,
  ]);
  const redundantAttachmentByReplyId = useMemo(() => {
    if (!focusedMatterId || !dialogueOnly || !taskTrace) return undefined;
    const redundant = new Map<string, string>();
    // Use the filtered footer links, since a report can have its task footer suppressed.
    for (const { replyAttachmentId, replyFooterLinks, replyOriginPrompts } of preparedChannelReplies) {
      const primary = orderTaskLinksForOrigin(replyOriginPrompts, replyFooterLinks)[0];
      if (primary) redundant.set(replyAttachmentId, `dispatch:${primary.threadId}`);
    }
    for (const message of conversationForFlow.messages) {
      const ref = message.reference;
      if (message.kind === "reference" && ref?.refKind === "router_reply" && ref.refId) {
        const dispatch = redundant.get(`channel-reply:${ref.refId}`);
        if (dispatch && inlineChannelRepliesByReplyId.has(ref.refId) && !voiceCallByReplyId.has(ref.refId)) {
          redundant.set(message.id, dispatch);
        }
      } else if (message.role === "assistant" && message.kind === "text") {
        const trace = taskTrace.byMessageId.get(message.id);
        if (!trace?.taskLinks.length) continue;
        const visible = filterVisibleTaskLinks(trace.taskLinks, `msg:${message.id}`);
        const primary = orderTaskLinksForOrigin(trace.originPrompts, visible)[0];
        if (primary) redundant.set(message.id, `dispatch:${primary.threadId}`);
      }
    }
    return redundant.size ? redundant : undefined;
  }, [focusedMatterId, dialogueOnly, taskTrace, preparedChannelReplies, conversationForFlow.messages,
    filterVisibleTaskLinks, inlineChannelRepliesByReplyId, voiceCallByReplyId]);
  flowMessagesRef.current = conversationForFlow.messages;
  const handleRenderReferenceRow = useCallback(
    (message: DokodTranscriptMessage): ReactNode => {
      const ref = message.reference;
      if (ref?.refKind === "router_reply" && ref.refId) {
        const ended = voiceCallByReplyId.get(ref.refId);
        if (ended) return <VoiceCallRecordRow call={ended.call} createdAt={ended.createdAt} />;
        return inlineChannelRepliesByReplyId.get(ref.refId)?.content ?? null;
      }
      return null;
    },
    [inlineChannelRepliesByReplyId, voiceCallByReplyId],
  );
  const handleReferenceMessageSignature = useCallback(
    (message: DokodTranscriptMessage): string => {
      const ref = message.reference;
      if (!ref?.refKind || !ref.refId) return "";
      if (ref.refKind === "router_reply") {
        const ended = voiceCallByReplyId.get(ref.refId);
        if (ended) return voiceCallRecordSignature(ended.call);
        const inlineReply = inlineChannelRepliesByReplyId.get(ref.refId);
        if (inlineReply) return `ch:${inlineReply.signature}`;
      }
      return referenceMessageSignature?.(message) ?? "";
    },
    [inlineChannelRepliesByReplyId, referenceMessageSignature, voiceCallByReplyId],
  );
  const hasActiveRunOrQueued = Boolean(
    state.runs.some((item) => ACTIVE_DIALOGUE_RUN_STATES.has(item.run.state)) ||
      state.queuedInputs.length > 0 ||
      state.sendUnconfirmed,
  );
  const firstTurnStartup = isFirstTurnAwaitingStartup({
    runStates: state.runs.map((item) => item.run.state),
    messages: state.messages,
    hasMore: state.hasMore,
  });
  const liveProcessingLabel = useTurnProcessingLabel({
    active: hasActiveRunOrQueued || hiddenWork,
    computers: workspaceDirectory,
    agentComputerId: state.thread.agentComputerId,
    workspaceComputerId: state.thread.workspaceComputerId,
    isFirstTurn: firstTurnStartup,
    recoveryState: runWaitState,
    defaultLabel: resolvedProcessingLabel,
  });
  const transcriptLabels = useMemo<ComponentProps<typeof AgentConversationFlow>["labels"]>(
    () => ({
      toolCallsLabel: (count: number) => t("agent.conversation.toolCalls", { count }),
      thinkingLabel: t("agent.conversation.thinkingLabel"),
      processing: liveProcessingLabel,
      confirmingStatus: t("common.turnStatus.confirmingStatus"),
      reasoningProcessing: dialogueOnly ? resolvedProcessingLabel : undefined,
    }),
    [dialogueOnly, liveProcessingLabel, resolvedProcessingLabel, t],
  );
  const defaultEmptyConversationNode = useMemo(
    () => <p className="dokod-muted">{t("agent.conversation.empty")}</p>,
    [t],
  );
  const emptyConversationNode =
    state.queuedInputs.length > 0
      ? null
      : empty !== undefined
        ? empty
        : defaultEmptyConversationNode;
  const showAllQueued = useDetachedCallback(
    (count: number) => t("agent.composer.queue.showAll", { count }),
    [t],
  );
  const queuedPromptLabels = useMemo<ComponentProps<typeof AgentQueuedPromptPanel>["labels"]>(
    () => ({
      queuedLabel: t("agent.composer.queue.queuedLabel"),
      retryQueuedPrompt: t("agent.composer.retrySend"),
      editQueuedPrompt: t("agent.composer.queue.edit"),
      deleteQueuedPrompt: t("agent.composer.queue.remove"),
      removedQueuedPrompt: t("agent.composer.queue.removed"),
      queuedPromptMoreActions: t("agent.composer.queue.moreActions"),
      showAllQueued,
      showFewerQueued: t("agent.composer.queue.showFewer"),
    }),
    [showAllQueued, t],
  );
  const [hasQueuedRemovalNotice, setHasQueuedRemovalNotice] = useState(false);
  const handleRetryQueuedPrompt = useCallback(
    (id: string) => {
      void service.retrySend(id);
    },
    [service],
  );
  const handleRemoveQueuedPrompt = useCallback(
    (id: string) => {
      void service.removeQueuedInput(id);
    },
    [service],
  );
  const handleEditQueuedPrompt = useCallback(
    (id: string) => {
      void service.editQueuedInput(id);
    },
    [service],
  );
  const handleQueuedImagePreviewFailed = useCallback(
    (attachmentId: string) => {
      service.historicalAttachments.markPreviewFailed(attachmentId);
    },
    [service],
  );
  const handleQueuedImageError = useCallback(
    (attachmentId: string) => {
      void service.historicalAttachments.prepare(attachmentId, { forceRefresh: true });
    },
    [service],
  );
  const handlePreviewQueuedFile = useDetachedCallback<
    NonNullable<ComponentProps<typeof AgentQueuedPromptPanel>["onPreviewQueuedFile"]>
  >(
    (file, opener) => {
      if (!file.attachmentId) return;
      onOpenAttachmentInSidebar({
        attachmentId: file.attachmentId,
        name: file.name,
        mimeType: file.mimeType,
        opener,
      });
    },
    [onOpenAttachmentInSidebar],
  );
  const hasHistoryFocus = Boolean(state.historyFocus);
  const hasQueuedCommand = Boolean(state.command);
  const noticedRefusal = noticedPlanRefusal(state) || (state.computerQuotaExhausted ? "time" : "");
  const queuedPromptPanelNode = useMemo(() => {
    if (hasHistoryFocus || (state.queuedInputs.length === 0 && !hasQueuedRemovalNotice)) return null;
    return (
      <AgentQueuedPromptPanel
        identityKey={state.thread.id}
        queuedPrompts={state.queuedInputs.map((input) => ({
          ...input,
          actorUserId: state.thread.readOnlyReason === "guest_conversation" ? undefined : account.account.id,
          busy: input.busy || state.queueBusyIds.includes(input.id),
          canEdit: input.canEdit && !hasQueuedCommand,
          canCancel: input.canCancel && !hasQueuedCommand,
          canRetry: input.canRetry && !hasQueuedCommand,
          ...(input.failureDetail && input.failureResetsAtUnixMs
            ? { failureDetail: `${input.failureDetail} ${failureResetsAt(input.failureResetsAtUnixMs, t, locale)}` }
            : {}),
          ...(noticedRefusal && input.planRefusal === noticedRefusal ? { failureDetail: t("agent.composer.queue.notSent") } : {}),
        }))}
        drainingQueuedPromptId={null}
        sendQueuedPromptDisabled={state.switchingExecution || hasQueuedCommand}
        labels={queuedPromptLabels}
        onRetryQueuedPrompt={handleRetryQueuedPrompt}
        onRemoveQueuedPrompt={handleRemoveQueuedPrompt}
        onEditQueuedPrompt={handleEditQueuedPrompt}
        onRemovedNoticeChange={setHasQueuedRemovalNotice}
        onQueuedImagePreviewFailed={handleQueuedImagePreviewFailed}
        onQueuedImageError={handleQueuedImageError}
        onPreviewQueuedFile={handlePreviewQueuedFile}
        onLinkClick={openLink}
      />
    );
  }, [
    account.account.id,
    handleEditQueuedPrompt,
    handlePreviewQueuedFile,
    handleQueuedImageError,
    handleQueuedImagePreviewFailed,
    handleRemoveQueuedPrompt,
    handleRetryQueuedPrompt,
    hasHistoryFocus,
    hasQueuedCommand,
    hasQueuedRemovalNotice,
    locale,
    noticedRefusal,
    openLink,
    queuedPromptLabels,
    state.queueBusyIds,
    state.queuedInputs,
    state.switchingExecution,
    state.thread.id,
    t,
  ]);
  const conversationFooter = useMemo(() => {
    if (hasHistoryFocus) {
      if (state.newerError) {
        return (
          <WorkbenchError
            className="my-3"
            scene="chat"
            message={state.newerError}
            onRetry={() => void service.newer()}
          />
        );
      }
      return state.loadingNewer ? (
        <div role="status" aria-label={t("common.status.loading")} className="flex justify-center py-3">
          <Spinner size={12} />
        </div>
      ) : null;
    }
    const pendingInteractions = state.interactions.filter((interaction) => interaction.status === "pending");
    const trailing =
      trailingFooter || pendingInteractions.length > 0 ? (
        <>
          {trailingFooter}
          {pendingInteractions.map((interaction) => (
            <div
              key={interaction.id}
              className="dokod-inline-card-host--standalone"
              data-chat-attachment={interactionAttachmentId(interaction.id)}
              data-agent-interaction-id={interaction.id}
            >
              <InteractionCard interaction={interaction} service={service} onLinkClick={openLink} />
            </div>
          ))}
        </>
      ) : null;
    return composeConversationFooter({
      hidden: false,
      leading: queuedPromptPanelNode,
      trailing,
    });
  }, [
    hasHistoryFocus,
    openLink,
    queuedPromptPanelNode,
    service,
    state.interactions,
    state.loadingNewer,
    state.newerError,
    t,
    trailingFooter,
  ]);
  useLoadNewerHistory({
    historyFocus: scrollVisible ? state.historyFocus : undefined,
    locating: Boolean(state.locatingMessage),
    paused: state.loadingNewer || Boolean(state.newerError),
    viewportRef: scroll.viewportRef,
    hasLaterRows: () => Boolean(scrollRestoreRef.current?.hasLaterRows()),
    loadNewer: () => service.newer(),
  });
  const handleReturnToLatest = useCallback(() => {
    jump.cancel();
    jumpBack.clear();
    service.clearRevealedMessage();
    scrollRestoreRef.current?.acknowledgeLoadedUnreads?.();
    if (service.store.historyFocus) {
      void service.returnToLatest();
    }
    scroll.scrollToBottom();
  }, [jump.cancel, jumpBack.clear, scroll, service]);
  useEffect(() => {
    if (typeof returnToLatestRef === "function") returnToLatestRef(handleReturnToLatest);
    else if (returnToLatestRef) returnToLatestRef.current = handleReturnToLatest;
    return () => {
      if (typeof returnToLatestRef === "function") returnToLatestRef(null);
      else if (returnToLatestRef) returnToLatestRef.current = null;
    };
  }, [handleReturnToLatest, returnToLatestRef]);
  const handleLoadMessageBody = useCallback(
    async (id: string, version: string) => {
      const sourceThreadId = sliceSourceThreadByMessageId?.get(id);
      const text = await service.loadMessageBody(id, version, undefined, sourceThreadId);
      if (text !== null && focusedMatterSlice?.onHydrateMessageBody) {
        focusedMatterSlice.onHydrateMessageBody(sourceThreadId ?? state.thread.id, id, version, text);
      }
      return text;
    },
    [focusedMatterSlice, service, sliceSourceThreadByMessageId, state.thread.id],
  );
  handleLoadMessageBodyRef.current = handleLoadMessageBody;
  const handleLoadRunSteps = useCallback((runId: string) => void service.loadRunSteps(runId), [service]);
  const { topLoaderVisible, loadingSuppressedEmptyWindow } = useThreadHistoryPagination({
    effectiveFollowEndMode,
    flowMessageCount: conversationForFlow.messages.length,
    hasActiveRunOrQueued,
    runAttachmentCount: combinedRunAttachments.length,
    scrollRestoreRef,
    scrollVisible: scrollVisible && !focusedMatterSlice,
    service,
    state,
    viewportRef: scroll.viewportRef,
  });
  const {
    choicesToPointAt,
    down,
    handleGoDown,
    handleJumpToBlockingConfirmation,
    handleUnreadDigestChange,
    nearestChoices,
    showPendingConfirmationCue,
    unreadDigest,
    unreadDivider,
    unreadMessageIdSet,
    unreadRecapMessageId,
  } = useThreadUnreadAndConfirmationCues({
    authoritativeBaselineReady,
    blockingConfirmationItems,
    combinedRunAttachments,
    dispatchReceiptRunIds,
    focusedMatterByInputId,
    suspendUnreadTracking: Boolean(focusedMatterSlice),
    expandAssistantReply,
    externalPendingConfirmations,
    handleReturnToLatest,
    hasExplicitLocateIntent,
    hidePendingConfirmationCue,
    isAtLiveBottom,
    jump,
    keepOpeningPlaceRef,
    renderedMessages: renderedConversation.messages,
    renderedMessagesRef,
    runReplies,
    scroll,
    scrollRestoreRef,
    scrollVisible,
    service,
    state,
    unreadRecapOpen: unreadRecap?.open ?? false,
    unreadRecapThroughOrdinal: unreadRecap?.throughOrdinal,
    unseenChoices,
    workDispatches,
  });
  const unreadRecapNode = useMemo(() => {
    if (!unreadRecap?.open || !unreadRecapMessageId) return null;
    const unread = new Set(unreadDigest.unreadIds);
    const laterReplies = state.messages.filter(
      (message) => unread.has(message.id) && Number(message.ordinal) > unreadRecap.throughOrdinal,
    ).length;
    return (
      <UnreadRecapReplyLinks
        readReply={(messageId) => {
          const reply = state.messages.find((message) => message.id === messageId);
          return reply && conversationMessageText(reply);
        }}
        openMessage={jumpToMessage}
      >
        {unreadRecap.render({
          laterReplies,
          laterOverflowed: laterReplies > 0 && unreadDigest.overflowed,
          openMessage: jumpToMessage,
        })}
      </UnreadRecapReplyLinks>
    );
  }, [jumpToMessage, state.messages, unreadDigest.overflowed, unreadDigest.unreadIds, unreadRecap, unreadRecapMessageId]);
  const drawn = scrollVisible || covered;
  const showTimelineMinimap = drawn && shouldShowTimelineMinimap(state.thread.origin);

  const dockPinHubInTopbar = state.thread.origin === "router";
  const hasCornerControls = Boolean(webPreviewInCorner || cornerAction);
  const renderPinHub = () => (
    <ConnectedThreadPinHub
      identityKey={state.thread.id}
      readOnly={Boolean(state.thread.readOnlyReason)}
      onOpenTask={openAgentThread}
    />
  );

  return (<AgentThreadCreatorPresentationProvider lookup={lookupThreadCreator}>
    <InputMentionsContext.Provider value={mentions}>
    <MarkdownPullRequestContext.Provider value={conversationPullRequestBridge}>
    <ChoicesVisibilityContext.Provider value={unseenChoices.observe}>
      {registerPreviewCatalog && sidebarScopeKey && catalogVisible ? (
        <FallbackErrorBoundary fallback={null}>
          <Suspense fallback={null}>
            <ThreadPreviewCatalogSync
              historicalAttachments={service.historicalAttachments}
              messages={renderedConversation.messages}
              channelReplies={channelReplies}
              fallbackThreadTitle={fallbackCatalogThreadTitle}
              threadTitlesById={threadTitlesById}
              replyTaskTitles={replyTaskTitles}
              resolvedRunTaskTitles={resolvedRunTaskTitles}
              locateCatalogMessage={jumpToMessage}
              openWebsiteInSidebar={openWebsiteInSidebar}
              onOpenAttachmentInSidebar={onOpenAttachmentInSidebar}
              onOpenImageUrlInSidebar={onOpenImageUrlInSidebar}
              onOpenDriveItemInSidebar={onOpenDriveItemInSidebar}
              onSync={syncPreviewCatalogItems}
            />
          </Suspense>
        </FallbackErrorBoundary>
      ) : null}
      <>
        {dockPinHubInTopbar && drawn && pinHubSlot
          ? createPortal(renderPinHub(), pinHubSlot)
          : null}
        {hasCornerControls ? (
          <div className="chat-corner-bar">
            <div className="pointer-events-auto flex shrink-0 items-center gap-1">
              {webPreviewInCorner ? <CompanionSidebarToggle key={state.thread.id} scopeKey={sidebarScopeKey} /> : null}
              {cornerAction}
            </div>
          </div>
        ) : null}
        {finding.find ? (
          <ConversationFindBar
            find={finding.find}
            onClose={finding.close}
            inputRef={finding.inputRef}
            viewportRef={scrollViewportRef}
            transcriptRef={jumpTranscriptRef}
            jump={jump}
            jumpBack={jumpBack}
            isEndOnScreen={isEndOnScreen}
            liveRevision={`${scrollContentRevision}:${state.messages.at(-1)?.version ?? ""}:${state.messages.at(-1)?.status ?? ""}`}
            locating={state.locatingMessage}
            belowCorner={hasCornerControls}
          />
        ) : null}
      </>
      {!finding.find && (topLoaderVisible || state.locatingMessage) ? (
        <div
          role="status"
          className="chat-top-loader pointer-events-none absolute inset-x-0 z-10 flex justify-center"
        >
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-1)] bg-[color-mix(in_srgb,var(--background-fronted)_88%,transparent)] px-3 py-1 type-meta text-[var(--text-tertiary)] shadow-sm backdrop-blur-md">
            <Spinner size={12} />
            <span>
              {state.locatingMessage
                ? t("agent.conversation.locatingOriginal")
                : t("agent.conversation.loadingOlder")}
            </span>
          </div>
        </div>
      ) : null}
      {showTimelineMinimap ? (
        <ThreadTimelineMinimap
          key={state.thread.id}
          threadId={state.thread.id}
          messages={renderedConversation.messages}
          viewportRef={scrollViewportRef}
          onSelectMessage={jumpToMinimapMessage}
          onWheelAway={detachScroll}
          unreadMessageIds={unreadMessageIdSet}
          taskTrace={taskTrace ?? undefined}
          taskAgentKeysById={taskAgentKeysById}
          onOpenTask={openAgentThread}
          channelReplies={channelReplies}
          historicalAttachments={service.historicalAttachments}
          userProfile={minimapUserProfile}
          assistantLabel={minimapAssistantLabel}
          assistantAvatar={agentIdentity?.avatarNode}
          assistantAvatarUrl={agentIdentity?.avatarUrl}
          agentKey={state.thread.agentKey}
        />
      ) : null}
      <AgentTimelineViewport
        viewportRef={scroll.viewportRef}
        viewportContentRef={scroll.contentRef}
        floatingBottom={
          threadFloatingNavigation({
            down: down && {
              ...down,
              label:
                down.kind === "sent"
                  ? t("agent.conversation.jumpToSent")
                  : down.kind === "end"
                    ? t("agent.conversation.scrollToBottom")
                    : down.count > unreadDigest.maxCount
                      ? t("agent.conversation.jumpToUnreadOverflow", { count: unreadDigest.maxCount })
                      : t("agent.conversation.jumpToUnread", { count: down.count }),
              onPress: handleGoDown,
            },
            choices: nearestChoices
              ? {
                  label:
                    choicesToPointAt.length > 1
                      ? t("agent.conversation.jumpToChoicesMultiple", { count: choicesToPointAt.length })
                      : t("agent.conversation.jumpToChoices"),
                  onPress: () =>
                    jump.to({
                      targetId: nearestChoices.id,
                      locate: findChoicesInRow,
                      alignment: CHOICES_REVEAL_ALIGNMENT,
                      onLanded: () => unseenChoices.markSeen(nearestChoices.id),
                      offPage: "live-then-load",
                    }),
                  onDismiss: () => unseenChoices.dismiss(choicesToPointAt.map((item) => item.id)),
                  dismissLabel: t("common.actions.close"),
                }
              : null,
            needsYou: showPendingConfirmationCue
              ? {
                  label: t("agent.conversation.needsYou", { count: blockingConfirmationItems.length }),
                  onPress: handleJumpToBlockingConfirmation,
                }
              : null,
            back: jumpBack.available
              ? {
                  label: t("agent.conversation.jumpBack"),
                  onPress: jump.back,
                }
              : null,
          })
        }
      >
        {topBanner}
        {focusedMatterSlice?.hasMoreOlder && focusedMatterSlice.onLoadMoreOlder ? (
          <div className="flex justify-center py-2">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={focusedMatterSlice.loadingMoreOlder}
              onClick={focusedMatterSlice.onLoadMoreOlder}
            >
              {t("assistant.tasksRail.loadMore")}
            </Button>
          </div>
        ) : null}
        {state.thread.readOnlyReason === "guest_conversation" || state.thread.readOnlyReason === "archived_router" ? (
          <p role="status" className="dokod-muted">
            {t(
              state.thread.readOnlyReason === "guest_conversation"
                ? state.thread.origin === "task"
                  ? "agent.conversation.guestTaskReadOnlyBanner"
                  : "agent.conversation.guestReadOnlyBanner"
                : "agent.conversation.archivedReadOnlyBanner",
            )}
          </p>
        ) : null}
        {state.hasMore && state.olderError ? (
          <WorkbenchError className="my-3" scene="chat" message={state.olderError}>
            <ErrorStateAction
              data-agent-transcript-scroll-away-intent
              disabled={state.loadingOlder}
              onClick={() => void service.older()}
            >
              <RefreshIcon size={14} aria-hidden />
              {t("agent.conversation.retryLoadOlder")}
            </ErrorStateAction>
          </WorkbenchError>
        ) : null}
        {state.error ? (
          <WorkbenchError
            className="my-3"
            scene="chat"
            message={state.error}
            retryLabel={t("agent.conversation.reload")}
            onRetry={() => void service.refresh()}
          />
        ) : null}
        <DispatchedTaskAgentsContext.Provider value={dispatchedTaskAgents}>
        <AssistantTaskFooterLiveContext.Provider value={assistantTaskFooterContextValue}>
        <ShowAssistantReplyLabelContext.Provider value={Boolean(taskTrace)}>
        <AgentTranscriptSelectionActionProvider action={messageQuoteAction}>
        <LocalComputerRemedyContext.Provider value={canGoLocal}>
        <AgentConversationFlow
          conversation={conversationForFlow}
          projectPreview={taskTrace ? projectPreview : undefined}
          loadMessageBody={handleLoadMessageBody}
          omittedSteps={state.omittedSteps}
          onLoadRunSteps={handleLoadRunSteps}
          hideSettledRunDuration={hideSettledRunDuration}
          hideSettledRunWork={hideSettledRunWork || dialogueOnly}
          avatarPerAssistantBubble={dialogueOnly}
          showAssistantAgentIcon={!dialogueOnly && (!state.thread.origin || state.thread.origin === "task")}
          assistantVoice={dialogueOnly}
          replyGroupById={replyGroupById}
          redundantAttachmentByReplyId={redundantAttachmentByReplyId}
          timeSeparators={minimalTimeline ? false : timeSeparators}
          renderExecutionBoundary={renderExecutionBoundary}
          resolveWorkspaceName={resolveWorkspaceName}
          resolveAgentComputerName={resolveAgentComputerName}
          minimalTimeline={minimalTimeline}
          followEndMode={effectiveFollowEndMode}
          onUserCollapseToggleStart={detachScroll}
          onProgrammaticScroll={scroll.syncProgrammaticScroll}
          convergeFollowingScroll={scroll.convergeFollowingScroll}
          renderMessageAction={handleRenderMessageAction}
          canReplyToMessage={canReplyToMessage}
          onReplyToMessage={handleReplyToMessage}
          savedInboxMessageIds={allowSaveToInbox ? savedInboxMessageIds : undefined}
          savingInboxMessageIds={allowSaveToInbox ? savingInboxMessageIds : undefined}
          canSaveToInbox={allowSaveToInbox ? canSaveToInbox : undefined}
          onSaveToInbox={allowSaveToInbox ? handleSaveTranscriptMessageToInbox : undefined}
          routerBackup={routerBackup}
          queuedInputIds={queuedInputIds}
          resolveRunTargetName={resolveRunTargetName}
          renderRunFailureActions={renderFailureActions}
          onOpenAgentThread={openAgentThread}
          onRetryStoppedRun={canRetryStoppedRun && !state.returnedInput ? handleRetryStoppedRun : undefined}
          retryStoppedRunDisabled={retryStoppedRunDisabled}
          onLinkAction={handleLinkAction}
          renderUserMessage={handleRenderUserMessage}
          userMessageSeatsFooter
          renderReferenceRow={renderReferenceMessage ? handleRenderReferenceRow : undefined}
          renderReferenceMessage={renderReferenceMessage}
          referenceMessageSignature={renderReferenceMessage ? handleReferenceMessageSignature : undefined}
          renderAssistantHeader={dialogueOnly ? renderAssistantHeader : undefined}
          renderAssistantFooter={dialogueOnly ? renderAssistantFooter : undefined}
          assistantChromeKeyByMessageId={dialogueOnly ? assistantChromeKeyByMessageId : undefined}
          resolveAssistantCollapse={dialogueOnly ? resolveAssistantCollapse : undefined}
          voiceMinutesCandidateIds={voiceMinutesCandidates}
          isLoading={
            focusedMatterSlice
              ? Boolean(focusedMatterSlice.loading && !renderedConversation.messages.length)
              : (state.phase === "loading" && !renderedConversation.messages.length) || loadingSuppressedEmptyWindow
          }
          liveReady={authoritativeBaselineReady}
          tailEnterBaselineReady={authoritativeBaselineReady}
          tailEnterBaselineRevision={authoritativeBaselineRevision}
          rawMessages={sourceMessages}
          silentUnreadRunIds={dispatchReceiptRunIds}
          focusedMatterByInputId={focusedMatterByInputId}
          readAboveOnly={Boolean(focusedMatterSlice)}
          fillGradually={Boolean(focusedMatterSlice)}
          fewRowsFirst={focusedMatterSlice?.fewRowsFirst}
          isAtLiveBottom={isAtLiveBottom}
          isChasingLiveBottom={scroll.isChasing}
          getLiveScrollState={scroll.getLiveScrollState}
          unreadBaselineReady={state.phase === "ready" && state.snapshotAuthoritative}
          hasMoreHistory={focusedMatterSlice ? Boolean(focusedMatterSlice.hasMoreOlder) : state.hasMore}
          onUnreadDigestChange={handleUnreadDigestChange}
          unreadDividerMessageId={unreadDivider.messageId}
          unreadDividerLabel={t("agent.conversation.unreadDivider")}
          unreadDividerDismissing={unreadDivider.dismissing}
          unreadRecapMessageId={unreadRecapMessageId}
          unreadRecapToggle={unreadRecap?.toggle}
          unreadRecap={unreadRecapNode}
          historyFocused={Boolean(state.historyFocus)}
          enteringMessageIds={enteringMessageIds}
          loadingLabel={t("agent.conversation.loadingLabel")}
          empty={emptyConversationNode}
          runAttachments={combinedRunAttachments}
          attachmentNavigationRef={attachAttachmentNavigation}
          scrollRestoreRef={scrollRestoreRef}
          runActivities={effectiveRunActivities}
          messageActivities={effectiveMessageActivities}
          pendingTransitionStatus={pendingTransitionStatus}
          suppressEmptyProcessingIndicator={suppressEmptyProcessingIndicator}
          toolSettledRunIds={toolSettledRunIds}
          onSelectChoice={handleSelectQuickReply}
          onEditChoice={handleEditQuickReply}
          choicesDisabled={choicesDisabled}
          suppressChoiceEnterMessageIds={suppressChoiceEnterMessageIds}
          hasPendingUserInput={hasActiveUnsentUserInput}
          dismissedChoiceMessageIds={dismissedChoiceMessageIds}
          pendingChoiceMessageIds={pendingChoiceMessageIds}
          pendingChoiceBadgeLabel={pendingChoiceBadgeLabel}
          labels={transcriptLabels}
          footer={conversationFooter}
        />
        </LocalComputerRemedyContext.Provider>
        </AgentTranscriptSelectionActionProvider>
        </ShowAssistantReplyLabelContext.Provider>
        </AssistantTaskFooterLiveContext.Provider>
        </DispatchedTaskAgentsContext.Provider>
      </AgentTimelineViewport>
      <StopTaskConfirmPopover
        pending={pendingStop}
        onClose={() => setPendingStop(null)}
        onConfirm={(id) => {
          setPendingStop(null);
          handleConfirmStopTask(id);
        }}
      />
    </ChoicesVisibilityContext.Provider>
    </MarkdownPullRequestContext.Provider>
    </InputMentionsContext.Provider>
  </AgentThreadCreatorPresentationProvider>);
});
