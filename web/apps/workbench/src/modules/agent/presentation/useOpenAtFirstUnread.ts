import { useCallback, useEffect, useLayoutEffect, useReducer, useRef } from "react";
import type { DokodTranscriptMessage } from "../../../shared/chat/conversation";
import { mayHaveEarlierUnreadReply, resolveFirstUnreadReplyId } from "../../../shared/chat/unreadAssistantReplyState";
import { threadReadHighWaterStore } from "../../../shared/chat/threadReadPosition";

/** How many older pages opening a conversation may fetch to find where the unread replies begin. */
export const MAX_OPENING_OLDER_PAGES = 2;

interface OpenAtFirstUnreadInput {
  readonly threadId: string;
  readonly visible: boolean;
  readonly ready: boolean;
  /** The loaded transcript is caught up with the server. */
  readonly caughtUp: boolean;
  /** The reader is being taken to a message they asked for. */
  readonly locating: boolean;
  readonly historyFocused: boolean;
  readonly messages: readonly DokodTranscriptMessage[];
  readonly rawMessages?: readonly DokodTranscriptMessage[];
  readonly silentRunIds?: readonly string[];
  readonly focusedMatterByInputId?: Readonly<Record<string, string>>;
  readonly hasMoreOlder: boolean;
  readonly loadingOlder: boolean;
  /** Resolves to `false` (or rejects) when no further older pages should be attempted. */
  readonly loadOlder: () => Promise<boolean | void>;
  readonly isAtBottom: () => boolean;
  /** `move` is false when the reader already chose where to be: mark the reply without going there. */
  readonly onOpen: (messageId: string, move: boolean) => void;
}

interface Opening {
  move: boolean;
  olderPages: number;
  loadingOlder: boolean;
}

/**
 * Opens a conversation at its first unread reply, before the first paint when the transcript is already loaded.
 * Opening means the conversation comes on screen, or the browser tab does while it was at the live bottom. Anything
 * the reader does first wins.
 */
export function useOpenAtFirstUnread(input: OpenAtFirstUnreadInput) {
  const {
    threadId,
    visible,
    ready,
    caughtUp,
    locating,
    historyFocused,
    messages,
    rawMessages,
    silentRunIds,
    focusedMatterByInputId,
    hasMoreOlder,
    loadingOlder,
  } = input;
  const latest = useRef(input);
  latest.current = input;
  const opening = useRef<Opening | null>(null);
  const [attempt, retry] = useReducer((count: number) => count + 1, 0);

  const begin = useCallback((move: boolean) => {
    opening.current = { move, olderPages: 0, loadingOlder: false };
  }, []);

  useLayoutEffect(() => {
    if (visible && threadId) begin(true);
    return () => {
      opening.current = null;
    };
  }, [begin, threadId, visible]);

  useLayoutEffect(() => {
    const current = opening.current;
    if (!current || current.loadingOlder || !visible || !ready) return;
    if (typeof document !== "undefined" && document.hidden) return;
    if (locating || historyFocused) current.move = false;
    if (historyFocused || loadingOlder) return;

    const { loadOlder, onOpen } = latest.current;
    const read = threadReadHighWaterStore.readState?.(threadId);
    const firstUnreadId = resolveFirstUnreadReplyId({
      messages,
      threadId,
      read,
      silentRunIds: silentRunIds?.length ? new Set(silentRunIds) : undefined,
      focusedMatterByInputId,
    });
    const mayHaveEarlier = mayHaveEarlierUnreadReply({
      messages,
      rawMessages,
      threadId,
      read,
      hasMoreOlder,
      focusedMatterByInputId,
    });
    const canLoadOlder = current.move && current.olderPages < MAX_OPENING_OLDER_PAGES;
    if (mayHaveEarlier && canLoadOlder) {
      if (!caughtUp) return;
      current.olderPages += 1;
      current.loadingOlder = true;
      void Promise.resolve(loadOlder())
        .then((loaded) => {
          if (loaded === false) current.olderPages = MAX_OPENING_OLDER_PAGES;
        })
        .catch(() => {
          current.olderPages = MAX_OPENING_OLDER_PAGES;
        })
        .finally(() => {
          current.loadingOlder = false;
          if (opening.current === current) retry();
        });
      return;
    }
    if (!firstUnreadId && !caughtUp) return;
    opening.current = null;
    if (firstUnreadId) onOpen(firstUnreadId, current.move);
  }, [
    attempt,
    caughtUp,
    hasMoreOlder,
    historyFocused,
    loadingOlder,
    locating,
    messages,
    rawMessages,
    ready,
    silentRunIds,
    focusedMatterByInputId,
    threadId,
    visible,
  ]);

  /** The reader has chosen where to be. */
  const keepPlace = useCallback(() => {
    if (opening.current) opening.current.move = false;
  }, []);
  /** Nothing is unread any more. */
  const cancel = useCallback(() => {
    opening.current = null;
  }, []);

  useEffect(() => {
    if (!visible) return;
    let wasHidden = document.hidden;
    let wasAtBottomWhenHidden = true;
    const onVisibilityChange = () => {
      const hidden = document.hidden;
      if (!wasHidden && hidden) {
        wasAtBottomWhenHidden = latest.current.isAtBottom();
        wasHidden = true;
        return;
      }
      const returned = wasHidden && !hidden;
      wasHidden = hidden;
      if (!returned || !latest.current.threadId || latest.current.historyFocused) return;
      // Decided on the next commit, once the transcript has taken in what arrived meanwhile.
      if (!opening.current) begin(wasAtBottomWhenHidden);
      retry();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [begin, visible]);

  return { keepPlace, cancel };
}
