import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { ConversationScrollRestoreHandle, UnreadAssistantDigest } from "../../../shared/chat/ConversationMessages";
import type { DokodTranscriptMessage } from "../../../shared/chat/conversation";
import type { RevealMessageOptions } from "../../../shared/chat/transcriptNavigation";
import {
  UNREAD_JUMP_TOP_OFFSET_PX,
  resolveFirstUnreadReplyId,
  selectThreadScopedUnreadDigest,
  type ThreadScopedUnreadDigestState,
} from "../../../shared/chat/unreadAssistantReplyState";
import { threadReadHighWaterStore } from "../../../shared/chat/threadReadPosition";
import { resolveUnreadReplyBodyElement } from "../../../shared/chat/useUnreadAssistantReplyShimmer";
import { useDetachedCallback } from "../../../shared/useDetachedCallback";
import type { ThreadService } from "../contract";
import {
  nextBlockingConfirmationTargetId,
  resolveActiveBlockingConfirmationItem,
  type BlockingConfirmationItem,
} from "../domain/blockingConfirmationState";
import { resolveDownControl, resolveNewRepliesBelow } from "../domain/conversationNavigation";
import type { useConversationJump } from "./useConversationJump";
import { useOpenAtFirstUnread } from "./useOpenAtFirstUnread";
import type { useThreadConversationScroll } from "./useThreadConversationScroll";
import { useTrimOldMessages } from "./useTrimOldMessages";
import { useUnreadDivider } from "./useUnreadDivider";
import { useUnreadRecapPlacement } from "./useUnreadRecapPlacement";
import type { useUnseenChoices } from "./useUnseenChoices";

const EMPTY_STRING_SET: ReadonlySet<string> = new Set();
const OPENING_OLDER_PAGE_SIZE = 100;
const EMPTY_UNREAD_DIGEST: UnreadAssistantDigest = {
  count: 0,
  overflowed: false,
  maxCount: 32,
  firstUnreadId: null,
  unreadIds: [],
  belowUnreadIds: [],
};
const UNREAD_REVEAL_ALIGNMENT: Pick<RevealMessageOptions, "align" | "topOffset"> = {
  align: "top",
  topOffset: UNREAD_JUMP_TOP_OFFSET_PX,
};

type TrimOldMessagesInput = Parameters<typeof useTrimOldMessages>[0];

interface ThreadUnreadAndConfirmationCuesInput {
  readonly authoritativeBaselineReady: boolean;
  readonly blockingConfirmationItems: readonly BlockingConfirmationItem[];
  readonly combinedRunAttachments: TrimOldMessagesInput["attachments"];
  readonly dispatchReceiptRunIds?: readonly string[];
  readonly focusedMatterByInputId?: Readonly<Record<string, string>>;
  readonly suspendUnreadTracking?: boolean;
  readonly expandAssistantReply: (replyId: string) => void;
  readonly externalPendingConfirmations?: {
    readonly onLocate: (item: BlockingConfirmationItem) => void;
  };
  readonly handleReturnToLatest: () => void;
  readonly hasExplicitLocateIntent: boolean;
  readonly hidePendingConfirmationCue: boolean;
  readonly isAtLiveBottom: boolean;
  readonly jump: Pick<ReturnType<typeof useConversationJump>, "cancel" | "isArrivalPending" | "to">;
  readonly keepOpeningPlaceRef: RefObject<(() => void) | null>;
  readonly renderedMessages: readonly DokodTranscriptMessage[];
  readonly renderedMessagesRef: RefObject<readonly DokodTranscriptMessage[]>;
  readonly runReplies: TrimOldMessagesInput["channelReplies"];
  readonly scroll: Pick<
    ReturnType<typeof useThreadConversationScroll>,
    "getLiveScrollState" | "isChasing" | "justSentWhileDetached" | "openAtMessage" |
    "scrolledPastScreen" | "scrollToBottom" | "viewportRef"
  >;
  readonly scrollRestoreRef: RefObject<ConversationScrollRestoreHandle | null>;
  readonly scrollVisible: boolean;
  readonly service: ThreadService;
  readonly state: Pick<
    ThreadService["store"],
    "thread" | "phase" | "historyFocus" | "messages" | "hasMore" |
    "loadingOlder" | "lastEnqueuedInput" | "hasActiveRun" | "locatingMessage"
  >;
  readonly unreadRecapOpen: boolean;
  readonly unreadRecapThroughOrdinal: number | undefined;
  readonly unseenChoices: Pick<ReturnType<typeof useUnseenChoices>, "offScreen" | "unseen">;
  readonly workDispatches: TrimOldMessagesInput["workDispatches"];
}

export function useThreadUnreadAndConfirmationCues({
  authoritativeBaselineReady,
  blockingConfirmationItems,
  combinedRunAttachments,
  dispatchReceiptRunIds,
  focusedMatterByInputId,
  suspendUnreadTracking = false,
  expandAssistantReply,
  externalPendingConfirmations,
  handleReturnToLatest,
  hasExplicitLocateIntent,
  hidePendingConfirmationCue,
  isAtLiveBottom,
  jump,
  keepOpeningPlaceRef,
  renderedMessages,
  renderedMessagesRef,
  runReplies,
  scroll,
  scrollRestoreRef,
  scrollVisible,
  service,
  state,
  unreadRecapOpen,
  unreadRecapThroughOrdinal,
  unseenChoices,
  workDispatches,
}: ThreadUnreadAndConfirmationCuesInput) {
  // Scope digest and divider state by `threadId` instead of resetting in a
  // parent `useEffect`, because child `useEffect` (useUnreadAssistantReplyShimmer)
  // runs BEFORE parent `useEffect` and immediately publishes a valid digest when
  // remounting onto a warm cached `ThreadService`.
  const activeUnreadThreadIdRef = useRef(state.thread.id);
  activeUnreadThreadIdRef.current = state.thread.id;
  const [unreadDigestState, setUnreadDigestState] =
    useState<ThreadScopedUnreadDigestState & { baselineReady: boolean }>({
      threadId: "",
      digest: EMPTY_UNREAD_DIGEST,
      baselineReady: false,
    });
  const unreadDigest = selectThreadScopedUnreadDigest(
    unreadDigestState,
    state.thread.id,
    EMPTY_UNREAD_DIGEST,
  );
  const unreadDivider = useUnreadDivider({
    threadId: state.thread.id,
    visible: scrollVisible && !suspendUnreadTracking,
    messages: renderedMessages,
    silentRunIds: dispatchReceiptRunIds,
    focusedMatterByInputId,
    unreadCount:
      unreadDigestState.threadId === state.thread.id && unreadDigestState.baselineReady
        ? unreadDigest.count
        : null,
    isAtLiveBottom,
    isChasing: scroll.isChasing,
    getLiveScrollState: scroll.getLiveScrollState,
  });
  const unreadRecapMessageId = useUnreadRecapPlacement({
    threadId: state.thread.id,
    visible: scrollVisible && !suspendUnreadTracking,
    messages: renderedMessages,
    focusedMatterByInputId,
    dividerMessageId: unreadDivider.messageId,
    throughOrdinal: unreadRecapThroughOrdinal,
    unreadCount: unreadDigest.count,
  });
  /** The reply the conversation opened at, until the reader moves. */
  const openedAtRef = useRef<string | null>(null);
  const opening = useOpenAtFirstUnread({
    threadId: state.thread.id,
    visible: scrollVisible && !suspendUnreadTracking,
    ready: state.phase === "ready",
    caughtUp: authoritativeBaselineReady,
    locating: hasExplicitLocateIntent || jump.isArrivalPending,
    historyFocused: Boolean(state.historyFocus),
    messages: renderedMessages,
    rawMessages: state.messages,
    silentRunIds: dispatchReceiptRunIds,
    focusedMatterByInputId,
    hasMoreOlder: state.hasMore,
    loadingOlder: state.loadingOlder,
    loadOlder: () =>
      service
        .older({ pageSize: OPENING_OLDER_PAGE_SIZE, singlePage: true })
        .then(() => !service.store.olderError),
    isAtBottom: () => scroll.getLiveScrollState().isAtLiveBottom,
    onOpen: (messageId, move) => {
      unreadDivider.place(messageId);
      openedAtRef.current = move ? messageId : null;
      if (!move) return;
      expandAssistantReply(messageId);
      scroll.openAtMessage(messageId, UNREAD_JUMP_TOP_OFFSET_PX);
    },
  });
  keepOpeningPlaceRef.current = () => {
    openedAtRef.current = null;
    opening.keepPlace();
  };
  const { openAtMessage, viewportRef } = scroll;
  useLayoutEffect(() => {
    // The recap is drawn above the reply the view opened at, out of sight unless the view makes room for it.
    if (!unreadRecapMessageId || openedAtRef.current !== unreadRecapMessageId) return;
    const recap = viewportRef.current?.querySelector<HTMLElement>(".chat-unread-recap");
    if (recap) openAtMessage(unreadRecapMessageId, UNREAD_JUMP_TOP_OFFSET_PX + recap.offsetHeight);
  }, [openAtMessage, unreadRecapMessageId, unreadRecapOpen, viewportRef]);

  const markAllUnreadRepliesRead = useCallback((through?: number) => {
    jump.cancel();
    scrollRestoreRef.current?.markAllRepliesRead?.(through);
    opening.cancel();
    unreadDivider.clear();
  }, [jump.cancel, opening.cancel, unreadDivider.clear]);

  const lastEnqueuedInput = state.lastEnqueuedInput;
  const clearedUnreadForInputRef = useRef(lastEnqueuedInput?.id);
  useEffect(() => {
    if (!lastEnqueuedInput || clearedUnreadForInputRef.current === lastEnqueuedInput.id) return;
    clearedUnreadForInputRef.current = lastEnqueuedInput.id;
    // Focused Matter slice sends must not clear full-stream unread replies for other Matters.
    if (lastEnqueuedInput.matterId || focusedMatterByInputId?.[lastEnqueuedInput.id]) return;
    markAllUnreadRepliesRead(lastEnqueuedInput.transcriptAnchorOrdinal);
  }, [focusedMatterByInputId, lastEnqueuedInput, markAllUnreadRepliesRead]);

  const handleUnreadDigestChange = useCallback(
    (digest: UnreadAssistantDigest, threadId: string, baselineReady: boolean) => {
      if (!threadId || threadId !== activeUnreadThreadIdRef.current) return;
      setUnreadDigestState({ threadId, digest, baselineReady });
    },
    [],
  );

  const jumpToUnread = useDetachedCallback(
    (targetId: string, onLanded: () => void) => {
      if (!unreadDivider.messageId) {
        unreadDivider.place(
          resolveFirstUnreadReplyId({
            messages: renderedMessagesRef.current,
            threadId: state.thread.id,
            read: threadReadHighWaterStore.readState?.(state.thread.id),
            silentRunIds: dispatchReceiptRunIds?.length ? new Set(dispatchReceiptRunIds) : undefined,
            focusedMatterByInputId,
          }) ??
            unreadDigest.firstUnreadId ??
            targetId,
        );
      }
      jump.to({
        targetId,
        locate: resolveUnreadReplyBodyElement,
        alignment: UNREAD_REVEAL_ALIGNMENT,
        offPage: "live-then-load",
        oneWay: true,
        onLanded,
      });
    },
    [
      dispatchReceiptRunIds,
      focusedMatterByInputId,
      jump.to,
      state.thread.id,
      unreadDigest.firstUnreadId,
      unreadDivider.messageId,
      unreadDivider.place,
    ],
  );

  const [preferredPendingConfirmationId, setPreferredPendingConfirmationId] = useState<string | null>(
    null,
  );
  useEffect(() => {
    setPreferredPendingConfirmationId(null);
  }, [state.thread.id]);
  const activeBlockingConfirmation = useMemo(
    () =>
      resolveActiveBlockingConfirmationItem(
        blockingConfirmationItems,
        preferredPendingConfirmationId,
      ),
    [blockingConfirmationItems, preferredPendingConfirmationId],
  );
  const advancePendingConfirmationTarget = useCallback(
    (targetThreadId: string, targetId: string) => {
      if (service.store.thread.id !== targetThreadId) return;
      if (blockingConfirmationItems.length > 1) {
        setPreferredPendingConfirmationId(
          nextBlockingConfirmationTargetId(blockingConfirmationItems, targetId),
        );
      }
    },
    [blockingConfirmationItems, service],
  );

  const handleJumpToBlockingConfirmation = useDetachedCallback(() => {
    const target = activeBlockingConfirmation;
    if (!target) return;
    const advance = () => advancePendingConfirmationTarget(state.thread.id, target.id);
    if (target.kind !== "interaction") {
      jump.cancel();
      externalPendingConfirmations?.onLocate(target);
      advance();
      return;
    }
    jump.to({ targetId: target.id, offPage: "live", onLanded: advance, onMissing: scroll.scrollToBottom });
  }, [
    activeBlockingConfirmation,
    advancePendingConfirmationTarget,
    externalPendingConfirmations,
    jump.cancel,
    jump.to,
    scroll.scrollToBottom,
    state.thread.id,
  ]);

  useTrimOldMessages({
    service,
    visible: scrollVisible,
    settled:
      isAtLiveBottom &&
      !state.hasActiveRun &&
      !state.locatingMessage &&
      !jump.isArrivalPending &&
      blockingConfirmationItems.length === 0 &&
      unreadDigestState.threadId === state.thread.id &&
      unreadDigestState.baselineReady &&
      unreadDigest.count === 0,
    drawnMessages: state.messages,
    renderedMessages,
    attachments: combinedRunAttachments,
    workDispatches,
    channelReplies: runReplies,
    unseenChoices: unseenChoices.unseen,
    viewportRef: scroll.viewportRef,
    getLiveScrollState: scroll.getLiveScrollState,
  });
  const showPendingConfirmationCue = Boolean(
    !hidePendingConfirmationCue && activeBlockingConfirmation,
  );
  const [announcedReplies, setAnnouncedReplies] = useState<{
    readonly threadId: string;
    readonly ids: ReadonlySet<string>;
  }>({ threadId: "", ids: EMPTY_STRING_SET });
  const newRepliesBelow = resolveNewRepliesBelow(
    unreadDigest,
    announcedReplies.threadId === state.thread.id ? announcedReplies.ids : EMPTY_STRING_SET,
  );
  // Choices further down are reached by reading on; only those already passed can be missed.
  const choicesToPointAt = unseenChoices.offScreen.filter(
    ({ id, side }) => side === "above" && !newRepliesBelow?.ids.includes(id),
  );
  const nearestChoices = choicesToPointAt.at(-1);
  const down = resolveDownControl({
    awayFromEnd:
      scroll.scrolledPastScreen ||
      Boolean(state.historyFocus || state.locatingMessage) ||
      (unreadDigest.belowUnreadIds?.length ?? 0) > 0,
    justSent: scroll.justSentWhileDetached,
    newReplies: newRepliesBelow,
  });
  const handleGoDown = useDetachedCallback(() => {
    if (down?.kind !== "new-replies") {
      handleReturnToLatest();
      return;
    }
    const threadId = state.thread.id;
    const offeredIds = down.ids;
    jumpToUnread(down.targetId, () => {
      setAnnouncedReplies((prev) => {
        const next = new Set(prev.threadId === threadId ? prev.ids : EMPTY_STRING_SET);
        for (const id of offeredIds) next.add(id);
        return { threadId, ids: next };
      });
    });
  }, [down, handleReturnToLatest, jumpToUnread, state.thread.id]);
  const unreadMessageIdSet = useMemo(
    () => (unreadDigest.unreadIds.length > 0 ? new Set(unreadDigest.unreadIds) : undefined),
    [unreadDigest.unreadIds],
  );

  return {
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
  };
}
