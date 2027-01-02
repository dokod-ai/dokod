import { useDriveSave } from "../../modules/drive/presentation";
import "./chat.css";
import { precedingItemIds } from "./replySpacing";
import "../inlineCard.css";
import "../../modules/agent/presentation/taskTrace.css";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { resolveProcessingBusy, selectActiveRun } from "./activeRunActivity";
import { Button } from "@dokod/ui-system/components/button";
import { ContentLoadingSkeleton } from "@dokod/ui-system/components/content-loading-skeleton";
import { useDelayedLoading } from "../useDelayedLoading";
import { usePaneVisibility } from "../useVisibleSnapshot";
import {
  ChevronDownIcon,
  CopyIcon,
  ArrowRightIcon,
  InboxLinedIcon,
  ReplyIcon,
} from "@dokod/ui-system/icons/system-icons";
import { menuItemClassName } from "@dokod/ui-system/components/menu-surface";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { ViewportMenuSurface } from "@dokod/ui-system/components/viewport-menu-surface";
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
} from "@dokod/ui-system/components/context-menu";
import {
  ChatCollapsibleMotionContext,
  StreamingSyncContext,
} from "./ChatMarkdown";
import { ChatExpansionContext, useCreateChatExpansionStore } from "./expansionState";
import {
  ConversationMessagesInsertFlipBoundary,
  TranscriptScrollAnchorBoundary,
} from "./ConversationMessagesInsertFlipBoundary";
import {
  conversationMessageText,
  isAssistantCommentary,
  isCompactionMessage,
  isRunningActivityStatus,
  type DokodTranscriptMessage,
  type Transcript,
  type TranscriptRun,
} from "./conversation";
import {
  describeRunningActivity,
  type ChatAvatarActivity,
} from "./ToolResult";
import { useDokodI18n } from "../../i18n";
import { ChatParticipant } from "./ChatParticipant";
import { MemoVirtualMessageBody } from "./ConversationMessageItem";
import {
  AssistantContextMenuIdContext,
  ConversationMessagesConfigContext,
  RunFooter,
  RunFooterContext,
  backupReplayInputId,
  dispatchLink,
  formatChatTimeSeparator,
  hasVisibleRunFooter,
  isResendableFailedRun,
  isStoppedRunWithoutError,
  messageUnixMs,
  retryableRunText,
  type AssistantBubbleContextMenuState,
  type Attachment,
  type ConversationMessagesConfig,
  type ConversationMessagesProps,
  type QuickReplyChoiceSource,
  type ReferenceRowAttributes,
} from "./ConversationMessagesContext";
import {
  ACTIVE_RUN_STATES,
  collectCompactCommandRunIds,
  displayAttachment,
  durationLabel,
  isHiddenChildCompaction,
  isMemorySync,
  isMinimalFoldableWork,
  isSystemNoticeMessage,
  isWork,
  LiveWorkRow,
  MemorySyncRow,
  ProcessingStatus,
  SETTLED_RUN_STATES,
  StreamingToolGroup,
  useProcessingLabelContinuity,
  WorkingRunHeader,
} from "./ConversationRunViews";
import { formatCompactMessageTimestamp } from "./messageTimestamp";
import { useOffscreenRowSkipping } from "./useOffscreenRowSkipping";
import { useTranscriptEnterMotion, useTranscriptSendEnterMotion } from "./useTranscriptEnterMotion";
import { useTranscriptNavigationHandles } from "./useTranscriptNavigationHandles";
import { useTranscriptRevealCoordination, useTranscriptRevealMotion } from "./useTranscriptRevealMotion";
import { useTranscriptRows, type ConversationMessageRow } from "./useTranscriptRows";
import { useTranscriptSlidingWindow } from "./useTranscriptSlidingWindow";

export { AgentToolDetailsContext, isActiveChatAvatarActivity } from "./ToolResult";
export type { ChatAvatarActivity } from "./ToolResult";
export type { UnreadAssistantDigest } from "./unreadAssistantReplyState";
export {
  LocalComputerRemedyContext,
  composeConversationFooter,
  shouldPassThroughNativeContextMenu,
  useChatAssistantContextMenu,
  useReferenceRowAttributes,
  type AssistantBubbleContextMenuState,
  type AttachmentNavigation,
  type ConversationScrollRestoreHandle,
  type ExecutionBoundaryChange,
  type QuickReplyChoiceSource,
  type ReferenceRowAttributes,
} from "./ConversationMessagesContext";
import type { InlineHtmlSend } from "./markdown/context";

export const AgentConversationFlow = memo(function AgentConversationFlow(props: ConversationMessagesProps) {
  const showSkeleton = useDelayedLoading(props.isLoading, 120);
  if (props.isLoading) {
    return showSkeleton ? (
      <AgentTranscriptSkeleton label={props.loadingLabel} />
    ) : null;
  }
  return <Thread key={props.conversation.thread.id} {...props} />;
});

const ROW_STYLE: CSSProperties = {
  minWidth: 0,
  maxWidth: "100%",
};

/** The line above the first unread reply. It stays after they are read while it holds the recap's toggle. */
function UnreadDivider({ label, dismissing, recapToggle }: {
  readonly label: string | undefined;
  readonly dismissing: boolean | undefined;
  readonly recapToggle: ReactNode;
}) {
  if (!label && !recapToggle) return null;
  const fading = Boolean(label && dismissing);
  return (
    <div
      className="chat-unread-divider"
      role={recapToggle ? "group" : "separator"}
      aria-label={label}
      data-recap={recapToggle ? "true" : undefined}
      data-dismissing={fading && !recapToggle ? "true" : undefined}
      data-agent-annotation-exclude="true"
    >
      <span className="chat-unread-divider__line" aria-hidden="true" />
      {label && !(fading && recapToggle) ? <span className="chat-unread-divider__label">{label}</span> : null}
      {recapToggle}
      <span className="chat-unread-divider__line" aria-hidden="true" />
    </div>
  );
}

/**
 * Runs with a notice whose messages are all hidden, by the row it goes before: a
 * failed Run keeps its place when later Runs follow it. Runs with no visible
 * message after them are left to the trailing footers.
 */
function placeRowlessRunFooters(
  conversation: Transcript,
  messages: readonly DokodTranscriptMessage[],
  rows: readonly ConversationMessageRow[],
  lastRenderedIndexByRun: ReadonlyMap<string, number>,
): ReadonlyMap<number, TranscriptRun[]> {
  const placed = new Map<number, TranscriptRun[]>();
  const pending = new Map<string, TranscriptRun>();
  for (const { run } of conversation.runs) {
    if (hasVisibleRunFooter(run) && !lastRenderedIndexByRun.has(run.id)) pending.set(run.id, run);
  }
  if (pending.size === 0) return placed;
  const rowByMessageId = new Map<string, number>();
  // A folded Run's row stands for the messages it hides.
  const foldRowByRun = new Map<string, number>();
  rows.forEach((row, rowIndex) => {
    if (row.kind === "run-fold" || row.kind === "working-header") {
      foldRowByRun.set(row.runId, rowIndex);
      return;
    }
    const rowMessages = row.kind === "message" ? [messages[row.index]!] : row.messages;
    for (const message of rowMessages) rowByMessageId.set(message.id, rowIndex);
  });
  let nextRow: number | undefined;
  for (let i = conversation.messages.length - 1; i >= 0 && pending.size > 0; i--) {
    const message = conversation.messages[i]!;
    const run = pending.get(message.runId);
    if (!run) {
      nextRow = rowByMessageId.get(message.id) ?? foldRowByRun.get(message.runId) ?? nextRow;
      continue;
    }
    pending.delete(message.runId);
    if (nextRow !== undefined) placed.set(nextRow, [run, ...(placed.get(nextRow) ?? [])]);
  }
  return placed;
}

function hasTrailingRunFooter(
  entry: Transcript["runs"][number],
  conversation: Transcript,
  lastRenderedIndexByRun: ReadonlyMap<string, number>,
): boolean {
  if (lastRenderedIndexByRun.has(entry.run.id)) return false;
  return (
    (!conversation.preparingInputId && !conversation.startingRun && entry === conversation.runs.at(-1)) ||
    conversation.messages.some((message) => message.runId === entry.run.id)
  );
}

function Thread(p: ConversationMessagesProps) {
  const { t, locale } = useDokodI18n();
  const c = p.conversation;
  const separatorId = useId();
  const compactCommandRunIds = useMemo(
    () => collectCompactCommandRunIds(c.messages),
    [c.messages],
  );
  const messages = useMemo(() => {
    const hasChildCompaction = c.messages.some(isHiddenChildCompaction);
    let settledRunIds: Set<string> | null = null;
    if (p.hideSettledRunWork) {
      const nextSettled = new Set<string>();
      for (const entry of c.runs) {
        if (SETTLED_RUN_STATES.has(entry.run.state)) {
          nextSettled.add(entry.run.id);
        }
      }
      if (nextSettled.size > 0) settledRunIds = nextSettled;
    }
    if (!hasChildCompaction && !settledRunIds) return c.messages;
    return c.messages.filter((m) => {
      if (isHiddenChildCompaction(m)) return false;
      if (
        !m.revealed &&
        settledRunIds &&
        (isWork(m) ||
          isMemorySync(m) ||
          (isCompactionMessage(m) && !compactCommandRunIds.has(m.runId))) &&
        settledRunIds.has(m.runId)
      ) {
        return false;
      }
      return true;
    });
  }, [c.messages, c.runs, p.hideSettledRunWork, compactCommandRunIds]);
  const messagesRootRef = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const host = useCallback(
    () =>
      list.current?.closest<HTMLElement>("[data-agent-conversation-host]") ??
      null,
    [],
  );
  const paneVisible = usePaneVisibility();
  const activeRun = useMemo(() => {
    const candidate = selectActiveRun(c.runs);
    if (!candidate) return undefined;
    if (p.historyFocused && !messages.some((m) => m.runId === candidate.id)) {
      return undefined;
    }
    return candidate;
  }, [c.runs, messages, p.historyFocused]);
  const liveSeedScopeKey = c.thread.id;
  const liveSeedRef = useRef<{
    scopeKey: string;
    baselineSettled: boolean;
    lastBaselineRevision: number | undefined;
    maxOrdinal: number;
    seenIds: Set<string>;
    liveAtById: Map<string, number>;
  }>({
    scopeKey: "",
    baselineSettled: false,
    lastBaselineRevision: undefined,
    maxOrdinal: -1,
    seenIds: new Set(),
    liveAtById: new Map(),
  });
  if (liveSeedRef.current.scopeKey !== liveSeedScopeKey) {
    liveSeedRef.current = {
      scopeKey: liveSeedScopeKey,
      baselineSettled: false,
      lastBaselineRevision: p.tailEnterBaselineRevision,
      maxOrdinal: -1,
      seenIds: new Set(),
      liveAtById: new Map(),
    };
  }
  const isLiveArrival = useCallback((messageId: string): boolean => {
    const recordedAt = liveSeedRef.current.liveAtById.get(messageId);
    if (recordedAt === undefined) return false;
    if (Date.now() - recordedAt > 2_500) {
      liveSeedRef.current.liveAtById.delete(messageId);
      return false;
    }
    return true;
  }, []);
  const consumeLiveArrival = useCallback((messageId: string) => {
    liveSeedRef.current.liveAtById.delete(messageId);
  }, []);
  const isBaselineReady = p.liveReady ?? !p.isLoading;
  const isTailEnterBaselineReady =
    p.tailEnterBaselineReady ?? p.unreadBaselineReady ?? isBaselineReady;
  {
    const tracker = liveSeedRef.current;
    const nowWallMs = Date.now();
    const baselineRevisionChanged =
      p.tailEnterBaselineRevision !== undefined &&
      tracker.lastBaselineRevision !== p.tailEnterBaselineRevision;
    if (
      !isTailEnterBaselineReady ||
      !paneVisible ||
      Boolean(p.historyFocused)
    ) {
      tracker.baselineSettled = false;
      tracker.lastBaselineRevision = p.tailEnterBaselineRevision;
      tracker.liveAtById.clear();
      for (const msg of messages) {
        tracker.seenIds.add(msg.id);
        const ord = Number(msg.ordinal) || 0;
        if (ord > tracker.maxOrdinal) tracker.maxOrdinal = ord;
      }
    } else if (!tracker.baselineSettled || baselineRevisionChanged) {
      tracker.lastBaselineRevision = p.tailEnterBaselineRevision;
      tracker.liveAtById.clear();
      for (const msg of messages) {
        tracker.seenIds.add(msg.id);
        const ord = Number(msg.ordinal) || 0;
        if (ord > tracker.maxOrdinal) tracker.maxOrdinal = ord;
      }
      tracker.baselineSettled = true;
    } else {
      for (const msg of messages) {
        const ord = Number(msg.ordinal) || 0;
        if (!tracker.seenIds.has(msg.id)) {
          tracker.seenIds.add(msg.id);
          const msgMs = messageUnixMs(msg);
          const freshByTime = msgMs <= 0 || nowWallMs - msgMs < 15_000;
          const inActiveRun = Boolean(activeRun && msg.runId === activeRun.id);
          if (
            msg.role === "assistant" &&
            msg.kind === "text" &&
            !msg.bodyTruncated &&
            (tracker.maxOrdinal <= 0 || ord > tracker.maxOrdinal) &&
            (inActiveRun || freshByTime)
          ) {
            tracker.liveAtById.set(msg.id, nowWallMs);
            if (tracker.liveAtById.size > 32) {
              tracker.liveAtById.delete(tracker.liveAtById.keys().next().value!);
            }
          }
        }
        if (ord > tracker.maxOrdinal) tracker.maxOrdinal = ord;
      }
    }
  }
  const effectiveStartingRun = p.historyFocused ? null : c.startingRun ?? null;
  const effectiveActiveRun = activeRun ?? effectiveStartingRun ?? undefined;
  const activityMessages = c.activityMessages ?? messages;
  const activeRunToolSettled = Boolean(effectiveActiveRun && p.toolSettledRunIds?.includes(effectiveActiveRun.id));
  const runningActivity = useMemo(
    () =>
      describeRunningActivity(activityMessages, effectiveActiveRun?.id, t, {
        reasoningLabel: p.labels.reasoningProcessing,
        assistantVoice: p.assistantVoice,
        runSettled: activeRunToolSettled,
      }),
    [activityMessages, effectiveActiveRun?.id, activeRunToolSettled, p.assistantVoice, p.labels.reasoningProcessing, t],
  );
  const activeRunHasVisibleReply = effectiveActiveRun
    ? messages.some(
        (m) =>
          m.runId === effectiveActiveRun.id &&
          ((m.role === "assistant" &&
            !m.child &&
            !m.notice &&
            !isMemorySync(m) &&
            !isAssistantCommentary(m) &&
            m.kind === "text" &&
            Boolean((conversationMessageText(m) ?? "").trim())) ||
            (m.kind === "reference" && m.reference?.refKind === "router_reply")),
      )
    : false;
  const effectivePreparingInputId = p.historyFocused ? null : c.preparingInputId;
  const isTaskSummaryTransition = Boolean(
    !p.historyFocused &&
      p.pendingTransitionStatus?.kind === "task-summary" &&
      !effectivePreparingInputId &&
      !activeRunHasVisibleReply,
  );
  const taskReviewFallbackLabel =
    !p.historyFocused &&
    p.pendingTransitionStatus?.kind === "task-review" &&
    !effectivePreparingInputId &&
    !activeRunHasVisibleReply
      ? p.pendingTransitionStatus.label
      : undefined;
  const hasVisibleToolActivity =
    (runningActivity.hasActiveTool && !runningActivity.skippingReply) ||
    runningActivity.hasFinishedTool;
  const showTaskSummaryLabel = isTaskSummaryTransition && !hasVisibleToolActivity;
  const liveCommentary = useMemo(() => {
    if (!effectiveActiveRun || showTaskSummaryLabel || runningActivity.hasActiveTool) return;
    const latest = activityMessages.findLast(
      (message) =>
        message.runId === effectiveActiveRun.id &&
        (message.kind === "tool_call" ||
          (message.kind === "reasoning" && isRunningActivityStatus(message.status)) ||
          isAssistantCommentary(message)),
    );
    return latest?.kind === "text" && latest.preview ? latest : undefined;
  }, [effectiveActiveRun, activityMessages, runningActivity.hasActiveTool, showTaskSummaryLabel]);
  const suppressBareProcessing = Boolean(
    p.suppressEmptyProcessingIndicator &&
      !isTaskSummaryTransition &&
      !hasVisibleToolActivity,
  );
  const busy = resolveProcessingBusy({
    preparingInputId: effectivePreparingInputId,
    startingRun: effectiveStartingRun,
    isTaskSummaryTransition,
    suppressBareProcessing,
    activeRun,
    keepProcessingIndicator: c.keepProcessingIndicator,
    hiddenWork: c.hiddenWork,
    runWaits: c.runWaits,
    hasActiveTool: runningActivity.hasActiveTool,
    activeRunToolSettled,
    messages,
    activityMessages,
    runAttachments: p.runAttachments,
  });
  const effectiveMinimalPreparingId =
    effectivePreparingInputId ??
    (busy && effectiveStartingRun && effectiveStartingRun.exposure !== "reply_only"
      ? effectiveStartingRun.id
      : null);
  const pendingBeforeReplyRunId =
    busy && effectiveActiveRun && !activeRunHasVisibleReply ? effectiveActiveRun.id : undefined;
  const expansionStore = useCreateChatExpansionStore(c.thread.id);
  const minimal = Boolean(p.minimalTimeline);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const toggleExpandedRun = useCallback((runId: string) => {
    setExpanded((old) => {
      const next = new Set(old);
      if (next.has(runId)) next.delete(runId);
      else next.add(runId);
      return next;
    });
  }, []);
  const [expandedLiveRuns, setExpandedLiveRuns] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [expandedMemorySync, setExpandedMemorySync] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const visibleMinimalActiveRun =
    activeRun?.exposure === "reply_only" ? undefined : activeRun;
  const {
    layout,
    work,
    rows,
    lastRowIndexByRun,
    executionBoundaryByIndex,
    attributionByIndex,
    committedRowsRef,
    findRowIndex,
    timeSeparatorByIndex,
    compactReplies,
    firstVisibleAssistantRow,
  } = useTranscriptRows({
    runEntries: c.runs,
    messages,
    activeRun: visibleMinimalActiveRun,
    activeRunHasVisibleReply,
    pendingBeforeReplyRunId,
    effectivePreparingInputId: effectiveMinimalPreparingId,
    minimal,
    compactCommandRunIds,
    expanded,
    runAttachments: p.runAttachments,
    historyFocused: p.historyFocused,
    hideSettledRunWork: p.hideSettledRunWork,
    hideSettledRunDuration: p.hideSettledRunDuration,
    renderExecutionBoundary: p.renderExecutionBoundary,
    renderRunAttribution: p.renderRunAttribution,
    timeSeparators: p.timeSeparators,
    replyGroupById: p.replyGroupById,
  });
  const lastRenderedIndexByRun = minimal ? lastRowIndexByRun : layout.last;
  const rowlessRunFooters = useMemo(
    () => placeRowlessRunFooters(c, messages, rows, lastRenderedIndexByRun),
    [c, messages, rows, lastRenderedIndexByRun],
  );
  const placedRunIds = useMemo(
    () => new Set([...rowlessRunFooters.values()].flat().map((run) => run.id)),
    [rowlessRunFooters],
  );
  const showEmpty =
    !messages.length &&
    !busy &&
    !p.hasMoreHistory &&
    !p.runAttachments?.some(item => !item.preserveEmpty) &&
    !p.footer &&
    Boolean(p.empty);
  const revealCoordination = useTranscriptRevealCoordination();
  const { isRevealScrollActive, notifyRevealGlideLayoutShift, revealingScrollRef } =
    revealCoordination;
  const convergeFollowingScrollRef = useRef(p.convergeFollowingScroll);
  convergeFollowingScrollRef.current = p.convergeFollowingScroll;
  const slidingWindow = useTranscriptSlidingWindow({
    threadId: c.thread.id,
    messages,
    rawMessages: p.rawMessages ?? c.messages,
    rows,
    committedRowsRef,
    list,
    host,
    paneVisible,
    baselineReady: p.unreadBaselineReady ?? isBaselineReady,
    followEndMode: p.followEndMode,
    historyFocused: p.historyFocused,
    silentUnreadRunIds: p.silentUnreadRunIds,
    focusedMatterByInputId: p.focusedMatterByInputId,
    readAboveOnly: p.readAboveOnly,
    fillGradually: p.fillGradually,
    fewRowsFirst: p.fewRowsFirst,
    isAtLiveBottom: p.isAtLiveBottom,
    isChasingLiveBottom: p.isChasingLiveBottom,
    getLiveScrollState: p.getLiveScrollState,
    hasMoreHistory: p.hasMoreHistory,
    onUnreadDigestChange: p.onUnreadDigestChange,
    onUserCollapseToggleStart: p.onUserCollapseToggleStart,
    onProgrammaticScroll: p.onProgrammaticScroll,
    isRevealScrollActive,
    notifyRevealGlideLayoutShift,
  });
  const {
    windowJumpRevision,
    filling,
    windowBounds,
    collapsibleMotionBridge,
    anchorHandleRef,
    syncProgrammaticScrollForInsert,
  } = slidingWindow;
  useOffscreenRowSkipping(list, rows, windowBounds.start, windowBounds.end);
  const revealMotion = useTranscriptRevealMotion({
    list,
    coordination: revealCoordination,
    anchorHandleRef,
    ensureRowMounted: slidingWindow.ensureRowMounted,
    onProgrammaticScrollRef: slidingWindow.onProgrammaticScrollRef,
    recheckUnreadVisibilityRef: slidingWindow.recheckUnreadVisibilityRef,
  });
  const lastSendAnimatedIdsRef = useTranscriptSendEnterMotion({
    threadId: c.thread.id,
    list,
    messages,
    historyFocused: p.historyFocused,
  });
  useTranscriptNavigationHandles({
    threadId: c.thread.id,
    list,
    host,
    messages,
    activeRunId: activeRun?.id ?? null,
    expanded,
    expandedLiveRuns,
    minimal,
    work,
    compactCommandRunIds,
    findRowIndex,
    layout,
    committedRowsRef,
    setExpanded,
    setExpandedLiveRuns,
    scrollRestoreRef: p.scrollRestoreRef,
    attachmentNavigationRef: p.attachmentNavigationRef,
    revealingScrollRef,
    revealMotion,
    slidingWindow,
  });
  const activeRunHasAssistantRow = activeRun
    ? messages.some(
        (m) => m.runId === activeRun.id && m.role === "assistant",
      )
    : false;
  const processingAgent =
    busy && p.participantPresentation?.enabled && !activeRunHasAssistantRow
      ? p.resolveAgentParticipant?.(c.thread.agentKey, activeRun?.id) ||
        p.participantPresentation.agent
      : undefined;
  const effectiveRunningLabel = hasVisibleToolActivity
    ? runningActivity.label
    : showTaskSummaryLabel
      ? p.pendingTransitionStatus!.label
      : runningActivity.label;
  const fallbackActivityLabel = hasVisibleToolActivity
    ? (!runningActivity.hasActiveTool && taskReviewFallbackLabel) ||
      runningActivity.fallbackLabel ||
      (runningActivity.hasFinishedTool
        ? t(p.assistantVoice
            ? "common.chat.tool.assistantProgress.synthesizing"
            : "common.chat.tool.progress.synthesizing")
        : p.labels.processing)
    : showTaskSummaryLabel
      ? p.pendingTransitionStatus!.label
      : runningActivity.fallbackLabel ?? p.labels.processing;
  const activityLabel = useProcessingLabelContinuity(
    busy,
    effectiveRunningLabel,
    fallbackActivityLabel,
  );
  const latestAssistantRunId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const msg = messages[i]!;
      if (msg.role === "assistant" && !isSystemNoticeMessage(msg)) {
        return msg.runId || msg.id;
      }
    }
    return activeRun?.id ?? null;
  }, [activeRun?.id, messages]);
  const [assistantContextMenu, setAssistantContextMenu] =
    useState<AssistantBubbleContextMenuState | null>(null);
  const lastAssistantContextMenuRef =
    useRef<AssistantBubbleContextMenuState | null>(null);
  if (assistantContextMenu) {
    lastAssistantContextMenuRef.current = assistantContextMenu;
  }
  const renderedAssistantContextMenu =
    assistantContextMenu ?? lastAssistantContextMenuRef.current;
  const assistantContextMenuRef = useRef<HTMLDivElement | null>(null);
  const assistantContextMenuOpenRef = useRef(false);
  const previousMenuFocusRef = useRef<HTMLElement | null>(null);
  const restoreMenuFocusRafRef = useRef<number | null>(null);
  const cancelPendingMenuFocusRestore = useCallback(() => {
    if (restoreMenuFocusRafRef.current !== null) {
      window.cancelAnimationFrame(restoreMenuFocusRafRef.current);
      restoreMenuFocusRafRef.current = null;
    }
  }, []);
  useEffect(() => cancelPendingMenuFocusRestore, [cancelPendingMenuFocusRestore]);
  const openAssistantContextMenu = useCallback(
    (menu: AssistantBubbleContextMenuState) => {
      cancelPendingMenuFocusRestore();
      assistantContextMenuOpenRef.current = true;
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        !assistantContextMenuRef.current?.contains(active)
      ) {
        previousMenuFocusRef.current = active;
      }
      setAssistantContextMenu(menu);
    },
    [cancelPendingMenuFocusRestore],
  );
  const closeAssistantContextMenu = useCallback(
    (options?: { restoreFocus?: boolean }) => {
      cancelPendingMenuFocusRestore();
      assistantContextMenuOpenRef.current = false;
      setAssistantContextMenu(null);
      const restoreTarget = previousMenuFocusRef.current;
      previousMenuFocusRef.current = null;
      if (options?.restoreFocus && restoreTarget?.isConnected) {
        restoreMenuFocusRafRef.current = window.requestAnimationFrame(() => {
          restoreMenuFocusRafRef.current = null;
          if (assistantContextMenuOpenRef.current || !restoreTarget.isConnected) {
            return;
          }
          const active = document.activeElement;
          const focusStillIdleOrInMenu =
            !active ||
            active === document.body ||
            active === document.documentElement ||
            Boolean(assistantContextMenuRef.current?.contains(active));
          if (focusStillIdleOrInMenu) {
            restoreTarget.focus({ preventScroll: true });
          }
        });
      }
    },
    [cancelPendingMenuFocusRestore],
  );
  useEffect(() => {
    if (!assistantContextMenu) return;
    const close = () => closeAssistantContextMenu({ restoreFocus: false });
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [assistantContextMenu, closeAssistantContextMenu]);
  useEffect(() => {
    if (!assistantContextMenu) return;
    assistantContextMenuRef.current?.focus({ preventScroll: true });
  }, [assistantContextMenu]);
  // Plain functions, not useCallback: they are only called while this list renders. Two
  // memoized ones with different deps would keep each other's old render alive.
  const resolveRunAvatarActivity = (
    runId: string,
    run?: TranscriptRun,
    message?: DokodTranscriptMessage,
  ): ChatAvatarActivity => {
    const hasMessageActivity = Boolean(
      message?.id &&
        p.messageActivities &&
        Object.prototype.hasOwnProperty.call(p.messageActivities, message.id),
    );
    const messageActivity = hasMessageActivity
      ? p.messageActivities![message!.id]
      : undefined;
    const isMessageStreaming = message?.status === "running";
    if (run && ACTIVE_RUN_STATES.has(run.state)) {
      if (hasMessageActivity && !isMessageStreaming && messageActivity === "idle") {
        return "idle";
      }
      if (run.id === activeRun?.id && runningActivity.activity) {
        return runningActivity.activity;
      }
      if (run.id === activeRun?.id && runningActivity.replySkipped) {
        return "idle";
      }
      if (
        activeRunHasVisibleReply ||
        (message && message.kind === "text")
      ) {
        return "responding";
      }
      return "working";
    }
    if (hasMessageActivity) {
      return messageActivity ?? "idle";
    }
    const external = runId ? p.runActivities?.[runId] : undefined;
    if (external) return external;
    const isRunSettled = run && SETTLED_RUN_STATES.has(run.state);
    if (!isRunSettled && isMessageStreaming) {
      return "responding";
    }
    return "idle";
  };
  const redundantAttachments = useMemo(() => {
    const byReply = p.redundantAttachmentByReplyId;
    if (!byReply) return undefined;
    return precedingItemIds(
      rows, messages, layout, timeSeparatorByIndex,
      (previous, current) => byReply.get(current) === previous,
      windowBounds.start, windowBounds.end,
    );
  }, [p.redundantAttachmentByReplyId, rows, messages, layout, timeSeparatorByIndex, windowBounds.start, windowBounds.end]);
  const renderTimelineAttachment = (a: Attachment) =>
    redundantAttachments?.has(a.id) ? null : displayAttachment(a, compactReplies);
  const callbackRef = useRef({
    onLinkAction: p.onLinkAction,
    loadMessageBody: p.loadMessageBody,
    onSelectChoice: p.onSelectChoice,
    onEditChoice: p.onEditChoice,
    onRetryStoppedRun: p.onRetryStoppedRun,
    onOpenAgentThread: p.onOpenAgentThread,
    renderAssistantHeader: p.renderAssistantHeader,
    renderAssistantFooter: p.renderAssistantFooter,
    renderReferenceRow: p.renderReferenceRow,
    renderReferenceMessage: p.renderReferenceMessage,
    resolveAssistantCollapse: p.resolveAssistantCollapse,
  });
  callbackRef.current = {
    onLinkAction: p.onLinkAction,
    loadMessageBody: p.loadMessageBody,
    onSelectChoice: p.onSelectChoice,
    onEditChoice: p.onEditChoice,
    onRetryStoppedRun: p.onRetryStoppedRun,
    onOpenAgentThread: p.onOpenAgentThread,
    renderAssistantHeader: p.renderAssistantHeader,
    renderAssistantFooter: p.renderAssistantFooter,
    renderReferenceRow: p.renderReferenceRow,
    renderReferenceMessage: p.renderReferenceMessage,
    resolveAssistantCollapse: p.resolveAssistantCollapse,
  };
  const stableOnLinkClick = useCallback(
    (href: string) => dispatchLink(href, callbackRef.current.onLinkAction),
    [],
  );
  const stableLoadMessageBody = useCallback(
    (id: string, version: string) =>
      callbackRef.current.loadMessageBody?.(id, version) ?? Promise.resolve(null),
    [],
  );
  const stableOnSelectChoice = useCallback(
    (choice: string, source?: QuickReplyChoiceSource, page?: InlineHtmlSend) =>
      callbackRef.current.onSelectChoice?.(choice, source, page),
    [],
  );
  const stableOnEditChoice = useCallback(
    (choice: string, source?: QuickReplyChoiceSource) =>
      callbackRef.current.onEditChoice?.(choice, source),
    [],
  );
  const stableOnRetryStoppedRun = useCallback(
    (run: TranscriptRun, text: string) => {
      callbackRef.current.onRetryStoppedRun?.(run, text);
    },
    [],
  );
  const stableRenderAssistantHeader = useCallback(
    (m: DokodTranscriptMessage, avatarActivity?: ChatAvatarActivity) =>
      callbackRef.current.renderAssistantHeader?.(m, avatarActivity),
    [],
  );
  const stableRenderAssistantFooter = useCallback(
    (m: DokodTranscriptMessage, avatarActivity?: ChatAvatarActivity) =>
      callbackRef.current.renderAssistantFooter?.(m, avatarActivity),
    [],
  );
  const stableRenderReferenceRow = useCallback(
    (m: DokodTranscriptMessage, rowAttrs: ReferenceRowAttributes) =>
      callbackRef.current.renderReferenceRow?.(m, rowAttrs),
    [],
  );
  const stableRenderReferenceMessage = useCallback(
    (m: DokodTranscriptMessage) =>
      callbackRef.current.renderReferenceMessage?.(m),
    [],
  );
  const stableToggleAssistantCollapse = useCallback(
    (m: DokodTranscriptMessage, meta: { final: boolean; isLatest: boolean }) => {
      callbackRef.current.resolveAssistantCollapse?.(m, meta)?.onToggle();
    },
    [],
  );
  const hasOnOpenAgentThread = Boolean(p.onOpenAgentThread);
  const stableOnOpenAgentThread = useCallback((threadId: string) => {
    callbackRef.current.onOpenAgentThread?.(threadId);
  }, []);
  const toggleMemorySync = useCallback((rowKey: string) => {
    setExpandedMemorySync((old) => {
      const next = new Set(old);
      if (next.has(rowKey)) next.delete(rowKey);
      else next.add(rowKey);
      return next;
    });
  }, []);
  const toggleLiveRun = useCallback((runId: string) => {
    setExpandedLiveRuns((old) => {
      const next = new Set(old);
      if (next.has(runId)) next.delete(runId);
      else next.add(runId);
      return next;
    });
  }, []);
  const { omittedSteps, onLoadRunSteps } = p;
  useEffect(() => {
    if (!omittedSteps || !onLoadRunSteps) return;
    const unfolded = new Set([...expanded, ...expandedLiveRuns]);
    for (const row of rows) {
      if (row.kind === "memory-sync" && expandedMemorySync.has(row.key)) unfolded.add(row.runId);
    }
    for (const runId of unfolded) {
      if (omittedSteps[runId] === "unloaded") onLoadRunSteps(runId);
    }
  }, [omittedSteps, onLoadRunSteps, expanded, expandedLiveRuns, expandedMemorySync, rows]);
  const renderStepsStatus = (runId: string) => {
    const status = omittedSteps?.[runId];
    if (!status) return null;
    return (
      <div className="chat-run-steps-status" role="status">
        {status === "failed" ? (
          <>
            <span>{t("common.chat.messages.runStepsLoadFailed")}</span>
            <Button variant="ghost" size="xs" onClick={() => onLoadRunSteps?.(runId)}>
              {t("common.actions.retry")}
            </Button>
          </>
        ) : (
          <>
            <Spinner size={12} />
            <span>{t("common.chat.messages.runStepsLoading")}</span>
          </>
        )}
      </div>
    );
  };
  const hasLoadMessageBody = Boolean(p.loadMessageBody);
  const hasOnSelectChoice = Boolean(p.onSelectChoice);
  const hasOnEditChoice = Boolean(p.onEditChoice);
  const hasOnRetryStoppedRun = Boolean(p.onRetryStoppedRun);
  const hasRenderReferenceRow = Boolean(p.renderReferenceRow);
  const hasRenderReferenceMessage = Boolean(p.renderReferenceMessage);
  const hasRenderAssistantHeader = Boolean(p.renderAssistantHeader);
  const hasRenderAssistantFooter = Boolean(p.renderAssistantFooter);
  const retryableStoppedRun = useMemo(() => {
    if (!hasOnRetryStoppedRun || busy || p.hasPendingUserInput) return null;
    const latestRun = c.runs.at(-1)?.run;
    if (!latestRun || latestRun.threadId !== c.thread.id) return null;
    if (!isStoppedRunWithoutError(latestRun) && !isResendableFailedRun(latestRun)) return null;
    const text = retryableRunText(latestRun, c.messages);
    return text ? { runId: latestRun.id, text } : null;
  }, [
    busy,
    c.messages,
    c.thread.id,
    c.runs,
    hasOnRetryStoppedRun,
    p.hasPendingUserInput,
  ]);
  const retryStoppedRunDisabled = Boolean(p.retryStoppedRunDisabled);
  const runFooterContextValue = useMemo(() => {
    const switchedRunIds = new Set<string>();
    const switchingRunTargets = new Map<string, string>();
    if (p.routerBackup) {
      for (const [index, { previousRun, resumedOnBackup }] of executionBoundaryByIndex) {
        if (resumedOnBackup && lastRowIndexByRun.get(previousRun.id) === index - 1) {
          switchedRunIds.add(previousRun.id);
        }
      }
      const failedRun = c.runs.at(-1)?.run;
      if (failedRun && !p.historyFocused) {
        // Only a replay the server already accepted counts; a configured backup alone does not.
        const replayId = backupReplayInputId(failedRun.id);
        const startsReplay = effectiveStartingRun?.switchReason?.endsWith("_backup") &&
          messages.some((message) => message.runId === effectiveStartingRun.id &&
            message.role === "user" && message.input?.inputId === replayId);
        if (effectiveStartingRun && startsReplay) {
          switchingRunTargets.set(failedRun.id, p.resolveRunTargetName?.(effectiveStartingRun) ?? "");
        } else if (effectivePreparingInputId === replayId || p.queuedInputIds?.includes(replayId)) {
          switchingRunTargets.set(failedRun.id, "");
        }
      }
    }
    return {
      routerBackup: p.routerBackup,
      renderRunFailureActions: p.renderRunFailureActions,
      switchedRunIds,
      switchingRunTargets,
      retryableStoppedRun,
      retryStoppedRunDisabled,
    };
  }, [c.runs, effectivePreparingInputId, effectiveStartingRun, executionBoundaryByIndex, lastRowIndexByRun, messages, p.historyFocused, p.queuedInputIds, p.resolveRunTargetName, p.routerBackup, p.renderRunFailureActions, retryStoppedRunDisabled, retryableStoppedRun]);
  const messagesConfig = useMemo<ConversationMessagesConfig>(
    () => ({
      threadId: c.thread.id,
      agentKey: c.thread.agentKey,
      thinkingLabel: p.labels.thinkingLabel,
      participantPresentation: p.participantPresentation,
      resolveAgentParticipant: p.resolveAgentParticipant,
      resolveWorkspaceName: p.resolveWorkspaceName,
      resolveAgentComputerName: p.resolveAgentComputerName,
      avatarPerAssistantBubble: Boolean(p.avatarPerAssistantBubble),
      showAssistantAgentIcon: Boolean(p.showAssistantAgentIcon),
      minimalTimeline: minimal,
      hasLoadMessageBody,
      loadMessageBody: stableLoadMessageBody,
      renderMessageAction: p.renderMessageAction,
      canReplyToMessage: p.canReplyToMessage,
      onReplyToMessage: p.onReplyToMessage,
      canSaveToInbox: p.canSaveToInbox,
      onSaveToInbox: p.onSaveToInbox,
      openAssistantContextMenu,
      onOpenAgentThread: hasOnOpenAgentThread ? stableOnOpenAgentThread : undefined,
      onRetryStoppedRun: stableOnRetryStoppedRun,
      renderUserMessage: p.renderUserMessage,
      userMessageSeatsFooter: Boolean(p.userMessageSeatsFooter),
      renderUserMessageAfter: p.renderUserMessageAfter,
      renderReferenceRow: hasRenderReferenceRow
        ? stableRenderReferenceRow
        : undefined,
      renderReferenceMessage: hasRenderReferenceMessage
        ? stableRenderReferenceMessage
        : undefined,
      renderAssistantHeader: hasRenderAssistantHeader
        ? stableRenderAssistantHeader
        : undefined,
      renderAssistantFooter: hasRenderAssistantFooter
        ? stableRenderAssistantFooter
        : undefined,
      toggleAssistantCollapse: stableToggleAssistantCollapse,
      onLinkClick: stableOnLinkClick,
      hasOnSelectChoice,
      onSelectChoice: stableOnSelectChoice,
      hasOnEditChoice,
      onEditChoice: stableOnEditChoice,
      pendingChoiceBadgeLabel: p.pendingChoiceBadgeLabel,
      isLiveArrival,
      consumeLiveArrival,
    }),
    [
      c.thread.agentKey,
      c.thread.id,
      consumeLiveArrival,
      isLiveArrival,
      hasLoadMessageBody,
      hasOnEditChoice,
      hasOnOpenAgentThread,
      hasOnSelectChoice,
      hasRenderAssistantFooter,
      hasRenderAssistantHeader,
      hasRenderReferenceMessage,
      hasRenderReferenceRow,
      minimal,
      p.avatarPerAssistantBubble,
      p.showAssistantAgentIcon,
      p.labels.thinkingLabel,
      p.participantPresentation,
      p.pendingChoiceBadgeLabel,
      p.renderMessageAction,
      p.canReplyToMessage,
      p.onReplyToMessage,
      p.canSaveToInbox,
      p.onSaveToInbox,
      openAssistantContextMenu,
      p.renderUserMessage,
      p.renderUserMessageAfter,
      p.userMessageSeatsFooter,
      p.resolveAgentParticipant,
      p.resolveWorkspaceName,
      p.resolveAgentComputerName,
      stableLoadMessageBody,
      stableOnEditChoice,
      stableOnLinkClick,
      stableOnOpenAgentThread,
      stableOnRetryStoppedRun,
      stableOnSelectChoice,
      stableRenderAssistantFooter,
      stableRenderAssistantHeader,
      stableRenderReferenceMessage,
      stableToggleAssistantCollapse,
    ],
  );
  const participantPresentationEnabled = Boolean(
    p.participantPresentation?.enabled,
  );
  const areAdjacentUserRows = (upperVIndex: number, lowerVIndex: number): boolean => {
    if (upperVIndex < 0 || lowerVIndex >= rows.length) return false;
    const upperRow = rows[upperVIndex];
    const lowerRow = rows[lowerVIndex];
    if (upperRow?.kind !== "message" || lowerRow?.kind !== "message") {
      return false;
    }
    const upperMsg = messages[upperRow.index];
    const lowerMsg = messages[lowerRow.index];
    if (!upperMsg || !lowerMsg) return false;
    if (upperMsg.role !== "user" || lowerMsg.role !== "user") {
      return false;
    }
    if (
      participantPresentationEnabled &&
      upperMsg.actorUserId &&
      lowerMsg.actorUserId &&
      upperMsg.actorUserId !== lowerMsg.actorUserId
    ) {
      return false;
    }
    if (timeSeparatorByIndex?.has(lowerVIndex) || executionBoundaryByIndex.has(lowerVIndex)) return false;
    if (rowlessRunFooters.has(lowerVIndex)) return false;
    if (layout.at.get(upperRow.index)?.length) return false;
    if (layout.before.get(lowerRow.index)?.length) return false;
    const upperRun = layout.runs.get(upperMsg.runId);
    const upperEnd = minimal
      ? lastRowIndexByRun.get(upperMsg.runId) === upperVIndex
      : layout.last.get(upperMsg.runId) === upperRow.index;
    if (
      upperRun &&
      upperEnd &&
      hasVisibleRunFooter(upperRun)
    ) {
      return false;
    }
    return true;
  };
  const { insertExpansionKey, mountedInsertRowMetas } = useTranscriptEnterMotion({
    threadId: c.thread.id,
    list,
    messagesRootRef,
    messages,
    historyFocused: p.historyFocused,
    enteringMessageIds: p.enteringMessageIds,
    tailEnterBaselineRevision: p.tailEnterBaselineRevision,
    layout,
    rows,
    windowBounds,
    windowJumpRevision,
    paneVisible,
    isTailEnterBaselineReady,
    expanded,
    expandedLiveRuns,
    expandedMemorySync,
    lastSendAnimatedIdsRef,
  });
  const hasConvergeFollowingScroll = Boolean(p.convergeFollowingScroll);
  const convergeFollowingScrollForInsert = useCallback(
    (latestUserRowEl?: HTMLElement | null) =>
      Boolean(convergeFollowingScrollRef.current?.(latestUserRowEl)),
    [],
  );
  const isDetachedAnchorSuppressed = useCallback(
    () => isRevealScrollActive(host()),
    [isRevealScrollActive],
  );
  const firstMountedKey = rows[windowBounds.start]?.key ?? null;
  const streamSyncRevision = p.tailEnterBaselineRevision ?? 0;
  const streamingSyncContextValue = useMemo(
    () => ({
      revision: streamSyncRevision,
      silent: !isTailEnterBaselineReady,
    }),
    [isTailEnterBaselineReady, streamSyncRevision],
  );
  const closesMinimalRun = (runId: string, rowIndex: number) =>
    minimal && lastRowIndexByRun.get(runId) === rowIndex;
  return (
    <StreamingSyncContext.Provider value={streamingSyncContextValue}>
    <ChatCollapsibleMotionContext.Provider value={collapsibleMotionBridge}>
    <ConversationMessagesConfigContext.Provider value={messagesConfig}>
    <RunFooterContext.Provider value={runFooterContextValue}>
    <AssistantContextMenuIdContext.Provider value={assistantContextMenu?.messageId ?? null}>
    <ChatExpansionContext.Provider value={expansionStore}>
    <div
      ref={messagesRootRef}
      data-aui-messages-root=""
      data-window-has-earlier={windowBounds.earlierCount > 0 ? "true" : undefined}
      data-window-has-later={windowBounds.laterCount > 0 ? "true" : undefined}
      data-time-separators={p.timeSeparators && !minimal ? "true" : undefined}
      data-timeline-style={minimal ? "minimal" : undefined}
    >
      {showEmpty && p.empty}
      <ConversationMessagesInsertFlipBoundary
        threadId={c.thread.id}
        baselineReady={isTailEnterBaselineReady}
        visible={paneVisible}
        followEndMode={p.followEndMode}
        expansionKey={insertExpansionKey}
        rows={mountedInsertRowMetas}
        listRef={list}
        getViewport={host}
        convergeFollowingScroll={
          hasConvergeFollowingScroll ? convergeFollowingScrollForInsert : undefined
        }
        syncProgrammaticScroll={syncProgrammaticScrollForInsert}
      >
      <TranscriptScrollAnchorBoundary
        threadId={c.thread.id}
        visible={paneVisible}
        followEndMode={p.followEndMode}
        expansionKey={insertExpansionKey}
        firstMountedKey={firstMountedKey}
        filling={filling}
        windowJumpRevision={windowJumpRevision}
        listRef={list}
        getViewport={host}
        isScrollSuppressed={isDetachedAnchorSuppressed}
        onAnchorCompensated={syncProgrammaticScrollForInsert}
        anchorHandleRef={anchorHandleRef}
      >
        <div
          ref={list}
          style={{
            position: "relative",
            minWidth: 0,
            maxWidth: "100%",
          }}
        >
          {rows.slice(windowBounds.start, windowBounds.end).map((row, sliceIdx) => {
            const vIndex = windowBounds.start + sliceIdx;
            const separatorTime = timeSeparatorByIndex?.get(vIndex);
            const change = executionBoundaryByIndex.get(vIndex);
            const boundaryId = `${separatorId}-${vIndex}`;
            const separators = (
              <>
                {rowlessRunFooters.get(vIndex)?.map((run) => <RunFooter key={run.id} run={run} />)}
                {separatorTime !== undefined && (
                  <time className="chat-separator">
                    {formatChatTimeSeparator(separatorTime, locale)}
                  </time>
                )}
                {change && (
                  <div className="chat-separator chat-separator--execution" role="separator" aria-labelledby={boundaryId}>
                    <span id={boundaryId} className="chat-execution-change">{p.renderExecutionBoundary?.(change)}</span>
                  </div>
                )}
              </>
            );
            if (row.kind === "run-fold") {
              const run = layout.runs.get(row.runId);
              const elapsed = Math.floor(Number(run?.totalElapsedMs || 0) / 1000);
              const isStopped =
                run?.state === "interrupted" || run?.state === "canceled";
              const isExpanded = expanded.has(row.runId);
              const label = isStopped
                ? durationLabel(elapsed, t, "stopped")
                : elapsed > 0 && !p.hideSettledRunDuration
                  ? durationLabel(elapsed, t)
                  : t("common.chat.messages.runDetails");
              const stamp = formatCompactMessageTimestamp(row.timestampMs, locale);
              const renderRunFooter = closesMinimalRun(row.runId, vIndex);
              return (
                <div
                  key={row.key}
                  data-index={vIndex}
                  data-row-key={row.key}
                  style={ROW_STYLE}
                >
                  {separators}
                  <div
                    className="chat-run-fold"
                    data-expanded={isExpanded ? "true" : undefined}
                  >
                    {row.collapsible ? (
                      <button
                        type="button"
                        className="chat-run-fold__toggle"
                        data-agent-transcript-scroll-away-intent
                        aria-label={
                          isExpanded
                            ? t("common.chat.messages.collapseRunDetailsAria")
                            : t("common.chat.messages.expandRunDetailsAria")
                        }
                        aria-expanded={isExpanded}
                        onClick={() => toggleExpandedRun(row.runId)}
                      >
                        <span>{label}</span>
                        {isExpanded ? (
                          <ChevronDownIcon size={14} aria-hidden />
                        ) : (
                          <ArrowRightIcon size={14} aria-hidden />
                        )}
                      </button>
                    ) : (
                      <span className="chat-run-fold__static">{label}</span>
                    )}
                    {stamp ? (
                      <time className="chat-run-fold__time">{stamp}</time>
                    ) : null}
                  </div>
                  {isExpanded && renderStepsStatus(row.runId)}
                  {renderRunFooter && run && (
                    <RunFooter
                      run={run}
                      suppressStoppedLabel={isStopped}
                    />
                  )}
                </div>
              );
            }
            if (row.kind === "working-header") {
              const run = layout.runs.get(row.runId);
              const renderRunFooter = closesMinimalRun(row.runId, vIndex);
              return (
                <div
                  key={row.key}
                  data-index={vIndex}
                  data-row-key={row.key}
                  style={ROW_STYLE}
                >
                  {separators}
                  <WorkingRunHeader
                    runId={row.runId}
                    startedAtMs={row.startedAtMs}
                    workMessages={row.workMessages}
                    workExpanded={expandedLiveRuns.has(row.runId)}
                    onToggleRun={toggleLiveRun}
                  />
                  {renderRunFooter && run && (
                    <RunFooter run={run} />
                  )}
                </div>
              );
            }
            if (row.kind === "memory-sync") {
              const run = layout.runs.get(row.runId);
              const renderRunFooter = closesMinimalRun(row.runId, vIndex);
              return (
                <div
                  key={row.key}
                  data-index={vIndex}
                  data-row-key={row.key}
                  style={ROW_STYLE}
                >
                  {separators}
                  <div className="chat-row chat-row--worklog" data-message-role="assistant">
                    {expandedMemorySync.has(row.key) && !expanded.has(row.runId) && renderStepsStatus(row.runId)}
                    <MemorySyncRow
                      rowKey={row.key}
                      messages={row.messages}
                      label={t("common.chat.messages.memorySync")}
                      thinkingLabel={p.labels.thinkingLabel}
                      expanded={expandedMemorySync.has(row.key)}
                      onToggle={toggleMemorySync}
                      onLinkClick={stableOnLinkClick}
                      loadMessageBody={
                        hasLoadMessageBody ? stableLoadMessageBody : undefined
                      }
                    />
                  </div>
                  {renderRunFooter && run && (
                    <RunFooter run={run} />
                  )}
                </div>
              );
            }
            if (row.kind === "live-work") {
              const isLiveExpanded = expandedLiveRuns.has(row.runId);
              const run = layout.runs.get(row.runId);
              const renderRunFooter = closesMinimalRun(row.runId, vIndex);
              return (
                <div
                  key={row.key}
                  data-index={vIndex}
                  data-row-key={row.key}
                  style={ROW_STYLE}
                >
                  {separators}
                  <div className="chat-row chat-row--worklog" data-message-role="assistant">
                    {isLiveExpanded && renderStepsStatus(row.runId)}
                    <LiveWorkRow
                      runId={row.runId}
                      messages={row.messages}
                      commentary={liveCommentary}
                      activityLabel={activityLabel}
                      fallbackActivityLabel={p.labels.processing}
                      confirmingLabel={p.labels.confirmingStatus}
                      activityKind={runningActivity.activity}
                      thinkingLabel={p.labels.thinkingLabel}
                      expanded={isLiveExpanded}
                      onToggleRun={toggleLiveRun}
                      onLinkClick={stableOnLinkClick}
                      loadMessageBody={
                        hasLoadMessageBody ? stableLoadMessageBody : undefined
                      }
                    />
                  </div>
                  {renderRunFooter && run && (
                    <RunFooter run={run} />
                  )}
                </div>
              );
            }
            if (row.kind === "tool-group") {
              const firstIndex = row.indices[0]!;
              const firstMsg = messages[firstIndex]!;
              const groupRun = layout.runs.get(firstMsg.runId);
              const groupCanToggle = work.collapsible.has(firstMsg.runId);
              const groupFirstAssistant =
                work.firstAssistant.get(firstMsg.runId) === firstIndex;
              const groupElapsed =
                groupRun?.state === "completed"
                  ? Math.floor(Number(groupRun.totalElapsedMs || 0) / 1000)
                  : 0;
              const groupShowDuration =
                groupElapsed > 0 && !p.hideSettledRunDuration;
              const groupShowHeader =
                !minimal &&
                groupFirstAssistant &&
                !p.hideSettledRunWork &&
                (groupCanToggle || groupShowDuration);
              const groupPerson =
                groupShowHeader && p.participantPresentation?.enabled
                  ? p.resolveAgentParticipant?.(
                      c.thread.agentKey,
                      firstMsg.runId,
                    ) || p.participantPresentation.agent
                  : undefined;
              const inlineGroupPerson =
                !minimal &&
                !groupShowHeader &&
                groupFirstAssistant &&
                p.participantPresentation?.enabled
                  ? p.resolveAgentParticipant?.(c.thread.agentKey, firstMsg.runId) ||
                    p.participantPresentation.agent
                  : undefined;
              const renderRunFooter = closesMinimalRun(firstMsg.runId, vIndex);
              return (
                <div
                  key={row.key}
                  data-index={vIndex}
                  data-row-key={row.key}
                  style={ROW_STYLE}
                >
                  {separators}
                  {groupShowHeader && (
                    <div className="chat-run-header">
                      {groupPerson && (
                        <ChatParticipant
                          person={groupPerson}
                          role="assistant"
                        />
                      )}
                      {groupCanToggle ? (
                        <button
                          data-agent-transcript-scroll-away-intent
                          aria-label={
                            expanded.has(firstMsg.runId)
                              ? t("common.chat.messages.collapseRunDetailsAria")
                              : t("common.chat.messages.expandRunDetailsAria")
                          }
                          aria-expanded={expanded.has(firstMsg.runId)}
                          onClick={() => toggleExpandedRun(firstMsg.runId)}
                        >
                          {groupShowDuration
                            ? durationLabel(groupElapsed, t)
                            : t("common.chat.messages.runDetails")}
                          <ArrowRightIcon size={14} aria-hidden />
                        </button>
                      ) : (
                        <small>{durationLabel(groupElapsed, t)}</small>
                      )}
                    </div>
                  )}
                  <div
                    className={
                      minimal ? "chat-row chat-row--worklog" : "chat-row"
                    }
                    data-message-role="assistant"
                  >
                    {inlineGroupPerson && (
                      <ChatParticipant person={inlineGroupPerson} role="assistant" />
                    )}
                    <StreamingToolGroup
                      groupKey={row.key}
                      messages={row.messages}
                      toolCallsLabel={p.labels.toolCallsLabel}
                      thinkingLabel={p.labels.thinkingLabel}
                      minimal={minimal}
                      onLinkClick={stableOnLinkClick}
                    />
                  </div>
                  {renderRunFooter && groupRun && (
                    <RunFooter run={groupRun} />
                  )}
                </div>
              );
            }
            const index = row.index;
            const prevRow = rows[vIndex - 1];
            const prevIndex =
              prevRow?.kind === "message"
                ? prevRow.index
                : prevRow?.kind === "tool-group" ||
                    prevRow?.kind === "live-work" ||
                    prevRow?.kind === "memory-sync"
                  ? prevRow.indices[prevRow.indices.length - 1]
                  : undefined;
            const m = messages[index]!,
              run = layout.runs.get(m.runId),
              prev = prevIndex !== undefined ? messages[prevIndex] : undefined,
              end = minimal
                ? lastRowIndexByRun.get(m.runId) === vIndex
                : layout.last.get(m.runId) === index;
            const canToggle = work.collapsible.has(m.runId);
            const firstAssistant = work.firstAssistant.get(m.runId) === index;
            const hidden =
              canToggle &&
              !m.revealed &&
              (minimal
                ? isMinimalFoldableWork(m, compactCommandRunIds)
                : isWork(m)) &&
              !expanded.has(m.runId);
            const elapsed =
              run?.state === "completed"
                ? Math.floor(Number(run.totalElapsedMs || 0) / 1000)
                : 0;
            const showHeader =
              !minimal &&
              firstAssistant &&
              !p.hideSettledRunWork &&
              (canToggle || (elapsed > 0 && !p.hideSettledRunDuration));
            const person =
              showHeader && p.participantPresentation?.enabled
                ? p.resolveAgentParticipant?.(c.thread.agentKey, m.runId) ||
                  p.participantPresentation.agent
                : undefined;
            const showDuration = elapsed > 0 && !p.hideSettledRunDuration;
            const runHeaderShown =
              !minimal && !p.hideSettledRunWork && (canToggle || showDuration);
            const continuesPrevUser =
              m.role === "user" && areAdjacentUserRows(vIndex - 1, vIndex);
            const continuesNextUser =
              m.role === "user" && areAdjacentUserRows(vIndex, vIndex + 1);
            const trailingAttachments =
              hidden || m.role !== "assistant"
                ? layout.at.get(index)
                : layout.nonInReplyAt.get(index);
            const attribution = attributionByIndex.get(vIndex);
            const renderRunFooterInRow =
              !hidden &&
              m.role === "assistant" &&
              Boolean(run) &&
              end &&
              !trailingAttachments?.length;
            return (
              <div
                key={row.key}
                data-index={vIndex}
                data-row-key={row.key}
                data-continues-task={compactReplies?.has(m.id) || undefined}
                data-settled={
                  !isRunningActivityStatus(m.status) &&
                  !(run && ACTIVE_RUN_STATES.has(run.state))
                    ? ""
                    : undefined
                }
                data-hydrated-tail-enter={p.enteringMessageIds?.has(m.id) ? "true" : undefined}
                style={ROW_STYLE}
              >
                {separators}
                <UnreadDivider
                  label={m.id === p.unreadDividerMessageId ? p.unreadDividerLabel : undefined}
                  dismissing={p.unreadDividerDismissing}
                  recapToggle={m.id === p.unreadRecapMessageId ? p.unreadRecapToggle : undefined}
                />
                {p.unreadRecap && m.id === p.unreadRecapMessageId ? (
                  <div className="chat-unread-recap">{p.unreadRecap}</div>
                ) : null}
                {layout.before.get(index)?.map(renderTimelineAttachment)}
                {showHeader && (
                  <div className="chat-run-header">
                    {person && (
                      <ChatParticipant
                        person={person}
                        role="assistant"
                      />
                    )}
                    {canToggle ? (
                      <button
                        data-agent-transcript-scroll-away-intent
                        aria-label={
                          expanded.has(m.runId)
                            ? t("common.chat.messages.collapseRunDetailsAria")
                            : t("common.chat.messages.expandRunDetailsAria")
                        }
                        aria-expanded={expanded.has(m.runId)}
                        onClick={() => toggleExpandedRun(m.runId)}
                      >
                        {showDuration
                          ? durationLabel(elapsed, t)
                          : t("common.chat.messages.runDetails")}
                        <ArrowRightIcon size={14} aria-hidden />
                      </button>
                    ) : (
                      <small>{durationLabel(elapsed, t)}</small>
                    )}
                  </div>
                )}
                {attribution && p.renderRunAttribution?.(attribution)}
                {!hidden && (() => {
                  const rowFinal = layout.lastReply.get(m.runId) === m.id;
                  const rowSystemNotice = m.role !== "user" && isSystemNoticeMessage(m);
                  const rowIsLatest = rowSystemNotice
                    ? vIndex === rows.length - 1 &&
                      windowBounds.laterCount === 0 &&
                      !p.historyFocused
                    : m.role === "assistant" &&
                      (m.runId || m.id) === latestAssistantRunId;
                  const rowVisibleAssistantReply =
                    m.role !== "user" &&
                    !rowSystemNotice &&
                    !m.child &&
                    m.kind === "text" &&
                    !isWork(m) &&
                    !isMemorySync(m) &&
                    !m.revealed;
                  const rowStandaloneAssistantReply =
                    Boolean(p.avatarPerAssistantBubble) && rowVisibleAssistantReply;
                  const rowCollapse =
                    m.role !== "user" &&
                    (rowFinal || rowStandaloneAssistantReply) &&
                    !m.bodyTruncated &&
                    m.kind === "text"
                      ? p.resolveAssistantCollapse?.(m, {
                          final: rowFinal,
                          isLatest: rowIsLatest,
                        })
                      : undefined;
                  const rowChoicesDismissed =
                    m.role === "assistant" &&
                    Boolean(p.dismissedChoiceMessageIds?.has(m.id));
                  const rowRawMessageText =
                    m.role === "assistant" &&
                    m.kind === "text" &&
                    !m.bodyTruncated &&
                    hasOnSelectChoice
                      ? conversationMessageText(m) ?? ""
                      : "";
                  const rowMayHaveChoices =
                    !rowChoicesDismissed &&
                    Boolean(rowRawMessageText) &&
                    (rowRawMessageText.includes("```") || rowRawMessageText.includes("~~~")) &&
                    /choices/i.test(rowRawMessageText);
                  const rowMayHaveInlineHtml =
                    Boolean(rowRawMessageText) && /render=inline/i.test(rowRawMessageText);
                  const rowReadonlyChoices =
                    m.role === "assistant" && m.kind === "text" && !m.bodyTruncated
                      ? p.readonlyChoicesByMessageId?.get(m.id)
                      : undefined;
                  const rowChoicesAnimateEnter =
                    p.choicesAnimateEnter !== false &&
                    !p.suppressChoiceEnterMessageIds?.has(m.id);
                  return (
                  <MemoVirtualMessageBody
                    message={m}
                    projectPreview={m.preview ? p.projectPreview : undefined}
                    run={run}
                    final={rowFinal}
                    header={
                      !minimal &&
                      !showHeader &&
                      (m.role === "user"
                        ? !prev ||
                          prev.role !== m.role ||
                          prev.runId !== m.runId ||
                          prev.actorUserId !== m.actorUserId
                        : !runHeaderShown &&
                          (p.avatarPerAssistantBubble
                            ? !isWork(m) && !isSystemNoticeMessage(m) && !m.revealed
                            : firstVisibleAssistantRow.get(m.runId) === index))
                    }
                    avatarActivity={
                      m.role === "assistant"
                        ? resolveRunAvatarActivity(m.runId, run, m)
                        : "idle"
                    }
                    assistantChromeKey={
                      m.kind === "reference"
                        ? (p.referenceMessageSignature?.(m) ?? "")
                        : m.role !== "user"
                          ? (p.assistantChromeKeyByMessageId?.get(m.id) ?? "")
                          : ""
                    }
                    isLatest={rowIsLatest}
                    inReplyAttachments={
                      m.role === "assistant"
                        ? layout.inReplyAt.get(index)
                        : undefined
                    }
                    showInRowRunFooter={renderRunFooterInRow}
                    continuesPrevUser={continuesPrevUser}
                    continuesNextUser={continuesNextUser}
                    choicesDismissed={rowChoicesDismissed}
                    choicesDisabled={
                      rowMayHaveChoices ||
                      rowMayHaveInlineHtml ||
                      Boolean(rowReadonlyChoices?.length) ||
                      m.preview
                        ? Boolean(p.choicesDisabled)
                        : false
                    }
                    readonlyChoices={rowReadonlyChoices}
                    choicesAnimateEnter={rowChoicesAnimateEnter}
                    isPendingConfirmation={
                      m.role === "assistant" &&
                      Boolean(p.pendingChoiceMessageIds?.has(m.id))
                    }
                    savedInboxItemId={p.savedInboxMessageIds?.[m.id]}
                    isSavingToInbox={Boolean(p.savingInboxMessageIds?.has(m.id))}
                    contextMenuOpen={assistantContextMenu?.messageId === m.id}
                    collapseEnabled={rowCollapse !== undefined}
                    collapsed={rowCollapse?.collapsed ?? false}
                    voiceMinutesCandidate={Boolean(p.voiceMinutesCandidateIds?.has(m.id))}
                    collapseMaxHeight={rowCollapse?.maxCollapsedHeight}
                    collapseMinOverflow={rowCollapse?.minOverflowHeight}
                  />
                  );
                })()}
                {trailingAttachments?.map(renderTimelineAttachment)}
                {run && end && !renderRunFooterInRow && (
                  <RunFooter run={run} />
                )}
              </div>
            );
          })}
        </div>
        {windowBounds.laterCount === 0 && layout.at.get(messages.length)?.map(renderTimelineAttachment)}
        {windowBounds.laterCount === 0 &&
          !p.historyFocused &&
          c.runs
            .filter((entry) => !placedRunIds.has(entry.run.id) && hasTrailingRunFooter(entry, c, lastRenderedIndexByRun))
            .map((t) => (
              <RunFooter
                key={t.run.id}
                run={t.run}
              />
            ))}
        {windowBounds.laterCount === 0 && layout.beforeActivity.map(renderTimelineAttachment)}
        {windowBounds.laterCount === 0 && !minimal && (messages.length > 0 || busy) && (
          <div
            className="chat-activity-slot"
            data-busy={busy ? "true" : undefined}
            data-transition={isTaskSummaryTransition ? p.pendingTransitionStatus!.kind : undefined}
            data-key-active-run={busy && activeRun ? activeRun.id : undefined}
            data-has-participant-header={processingAgent ? "true" : undefined}
          >
            {busy && (
              <ProcessingStatus
                commentary={liveCommentary}
                label={activityLabel}
                confirmingLabel={p.labels.confirmingStatus}
                transition={isTaskSummaryTransition ? p.pendingTransitionStatus : undefined}
              >
                {processingAgent ? <ChatParticipant person={processingAgent} role="assistant" /> : null}
              </ProcessingStatus>
            )}
          </div>
        )}
        {windowBounds.laterCount === 0 && p.footer}
      </TranscriptScrollAnchorBoundary>
      </ConversationMessagesInsertFlipBoundary>
    </div>
    {renderedAssistantContextMenu ? (
      <ViewportMenuSurface
        ref={assistantContextMenuRef}
        open={Boolean(assistantContextMenu)}
        role="menu"
        tabIndex={-1}
        aria-label={t("common.chat.messages.quoteReply")}
        className="min-w-44"
        placement={{
          type: "point",
          point: {
            x: renderedAssistantContextMenu.x,
            y: renderedAssistantContextMenu.y,
          },
          alignX: "auto",
          alignY: "auto",
          padding: 12,
          estimatedSize: { width: 184, height: 84 },
        }}
        dismissOnPointerDownOutside
        dismissOnEscape
        dismissOnScroll
        onDismiss={(reason) =>
          closeAssistantContextMenu({ restoreFocus: reason === "escape" })
        }
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          const items = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>(
              '[role="menuitem"]:not(:disabled)',
            ),
          );
          if (items.length === 0) return;
          const activeIndex = items.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          if (event.key === "ArrowDown") {
            event.preventDefault();
            items[(activeIndex + 1 + items.length) % items.length]?.focus();
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            items[(activeIndex - 1 + items.length) % items.length]?.focus();
          } else if (event.key === "Home") {
            event.preventDefault();
            items[0]?.focus();
          } else if (event.key === "End") {
            event.preventDefault();
            items[items.length - 1]?.focus();
          }
        }}
      >
        {renderedAssistantContextMenu.canReply ? (
          <button
            type="button"
            role="menuitem"
            className={`${menuItemClassName} w-full border-0 bg-transparent text-left`}
            onClick={() => {
              const run = renderedAssistantContextMenu.onReply;
              closeAssistantContextMenu();
              run?.();
            }}
          >
            <ReplyIcon size={14} aria-hidden />
            <span>{t("common.chat.messages.quoteReply")}</span>
          </button>
        ) : null}
        {renderedAssistantContextMenu.canCopy ? (
          <button
            type="button"
            role="menuitem"
            className={`${menuItemClassName} w-full border-0 bg-transparent text-left`}
            onClick={() => {
              const run = renderedAssistantContextMenu.onCopy;
              closeAssistantContextMenu({ restoreFocus: true });
              run?.();
            }}
          >
            <CopyIcon size={14} aria-hidden />
            <span>{t("common.chat.messages.copyMessage")}</span>
          </button>
        ) : null}
        {renderedAssistantContextMenu.canSaveToInbox ? (
          <button
            type="button"
            role="menuitem"
            className={`${menuItemClassName} w-full border-0 bg-transparent text-left`}
            onClick={() => {
              const run = renderedAssistantContextMenu.onSaveToInbox;
              closeAssistantContextMenu({ restoreFocus: true });
              run?.();
            }}
          >
            <InboxLinedIcon
              size={14}
              aria-hidden
              className={renderedAssistantContextMenu.isSavedToInbox ? "text-[var(--dokod-brand)]" : undefined}
            />
            <span>
              {t(
                renderedAssistantContextMenu.isSavedToInbox
                  ? "common.chat.messages.savedInInbox"
                  : "common.chat.messages.saveToInbox",
              )}
            </span>
          </button>
        ) : null}
      </ViewportMenuSurface>
    ) : null}
    </ChatExpansionContext.Provider>
    </AssistantContextMenuIdContext.Provider>
    </RunFooterContext.Provider>
    </ConversationMessagesConfigContext.Provider>
    </ChatCollapsibleMotionContext.Provider>
    </StreamingSyncContext.Provider>
  );
}

export function AgentTranscriptSkeleton({ label }: { label: string }) {
  return <ContentLoadingSkeleton label={label} />;
}
function ImageSaveMenuItem({ attachmentId }: { attachmentId: string }) {
  const save = useDriveSave({ kind: "attachment", id: attachmentId });
  return save.visible ? <ContextMenuItem disabled={save.saving} onSelect={save.activate}>{save.label}</ContextMenuItem> : null;
}

export function ConversationImageContextMenu(p: {
  attachmentId?: string;
  onCopy?: () => void;
  onDownload?: () => void;
  downloadLabel?: string;
  disabled?: boolean;
  asChild?: boolean;
  children: ReactNode;
}) {
  const { t } = useDokodI18n();
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild={p.asChild} disabled={p.disabled}>{p.children}</ContextMenuTrigger>
      <ContextMenuContent>
        {p.onCopy ? <ContextMenuItem onSelect={p.onCopy}>
          {t("drive.preview.copyImage")}
        </ContextMenuItem> : null}
        {p.onDownload ? <ContextMenuItem onSelect={p.onDownload}>
          {p.downloadLabel ?? t("common.chat.messages.downloadImage")}
        </ContextMenuItem> : null}
        {p.attachmentId ? <ImageSaveMenuItem attachmentId={p.attachmentId} /> : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}
