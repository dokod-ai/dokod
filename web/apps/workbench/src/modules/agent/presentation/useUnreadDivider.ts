import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import type { DokodTranscriptMessage } from "../../../shared/chat/conversation";
import {
  UNREAD_DIVIDER_FADE_MS,
  UNREAD_DIVIDER_HOLD_MS,
  hasOwnUserMessageAfter,
  shouldDismissUnreadDivider,
} from "../../../shared/chat/unreadAssistantReplyState";
import type { ThreadConversationLiveScrollState } from "./useThreadConversationScroll";

interface UnreadDividerInput {
  readonly threadId: string;
  readonly visible: boolean;
  readonly messages: readonly DokodTranscriptMessage[];
  readonly silentRunIds?: readonly string[];
  readonly focusedMatterByInputId?: Readonly<Record<string, string>>;
  /** Null until the unread replies of this thread are known. */
  readonly unreadCount: number | null;
  readonly isAtLiveBottom: boolean;
  readonly isChasing: boolean;
  readonly getLiveScrollState: () => ThreadConversationLiveScrollState;
}

interface Placement {
  readonly threadId: string;
  readonly messageId: string;
  readonly dismissing: boolean;
}

/** The line above the first unread reply: one per conversation, gone once the replies below it have been read. */
export function useUnreadDivider(input: UnreadDividerInput) {
  const { threadId, visible, messages, silentRunIds, focusedMatterByInputId, unreadCount, isAtLiveBottom, isChasing, getLiveScrollState } = input;
  const latest = useRef(input);
  latest.current = input;
  const [placement, setPlacement] = useState<Placement | null>(null);
  const placed = placement?.threadId === threadId ? placement : null;
  const messageId = placed?.messageId ?? null;
  const wasAway = useRef(false);
  const timer = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const cancelDismiss = useCallback(() => {
    clearTimer();
    setPlacement((current) => (current?.dismissing ? { ...current, dismissing: false } : current));
  }, [clearTimer]);
  const clear = useCallback(() => {
    clearTimer();
    setPlacement(null);
  }, [clearTimer]);
  const place = useCallback((nextMessageId: string) => {
    clearTimer();
    wasAway.current = false;
    setPlacement({ threadId: latest.current.threadId, messageId: nextMessageId, dismissing: false });
  }, [clearTimer]);

  useLayoutEffect(() => clear, [clear, threadId]);

  useEffect(() => {
    if (!visible && latest.current.unreadCount === 0) clear();
  }, [clear, visible]);

  useEffect(() => {
    if (!messageId || !visible) return;
    const live = getLiveScrollState();
    const settlingAtEnd =
      live.isChasing || (live.mode === "following" && live.isUserInteracting && !live.isTopAnchored);
    if (!isAtLiveBottom && !live.isAtLiveBottom && !settlingAtEnd) wasAway.current = true;

    if (hasOwnUserMessageAfter(messages, threadId, messageId, focusedMatterByInputId)) {
      clear();
      return;
    }
    if (silentRunIds?.length) {
      const anchored = messages.find((message) => message.id === messageId);
      if (anchored?.runId && silentRunIds.includes(anchored.runId)) {
        clear();
        return;
      }
    }
    if (unreadCount === null) return;
    const dismiss = shouldDismissUnreadDivider({
      isAtLiveBottom,
      unreadCount,
      wasAwayFromBottom: wasAway.current,
    });
    if (!dismiss) {
      if (unreadCount > 0) cancelDismiss();
      return;
    }
    if (timer.current !== null) return;
    timer.current = window.setTimeout(() => {
      if (prefersReducedMotion()) {
        clear();
        return;
      }
      setPlacement((current) => current && { ...current, dismissing: true });
      timer.current = window.setTimeout(clear, UNREAD_DIVIDER_FADE_MS);
    }, UNREAD_DIVIDER_HOLD_MS);
  }, [
    cancelDismiss,
    clear,
    getLiveScrollState,
    isAtLiveBottom,
    isChasing,
    messageId,
    messages,
    silentRunIds,
    focusedMatterByInputId,
    threadId,
    unreadCount,
    visible,
  ]);

  return { messageId, dismissing: placed?.dismissing ?? false, place, clear };
}
