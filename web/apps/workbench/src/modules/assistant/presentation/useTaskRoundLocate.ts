import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { threadScrollStore } from "../../../shared/chat/threadScrollStorage";
import { subscribeStoreFields } from "../../../shared/valtioFieldSubscribe";
import type { ThreadService } from "../../agent/contract";
import { resolveTaskRoundStartMessageId } from "../domain/taskConversationTarget";

const MAX_ROUND_LOCATE_PAGES = 12;
const ROUND_LOCATE_TIMEOUT_MS = 15_000;

export interface TaskRoundLocateRequest {
  readonly nonce: number;
  readonly threadId: string;
  readonly taskRunIds?: readonly string[];
  readonly followLive?: boolean;
}

interface ActiveRoundLocate {
  readonly nonce: number;
  readonly abort: AbortController;
  readonly timer: ReturnType<typeof setTimeout>;
  done: boolean;
  busy: boolean;
  pages: number;
  returnedFromHistoryFocus: boolean;
  previousCount?: number;
}

/**
 * Locates a Matter progress card's Task round (its opening user message) inside
 * an embedded Task Detail view, loading older history pages on demand when needed.
 *
 * - Suppresses persisted scroll restoration on Frame 0 and across the 2 frames
 *   after `revealMessage` so `useThreadConversationScroll` never fights the jump.
 * - Yields immediately on manual user scroll so the reader is never pulled back.
 * - Clears any `scrollTarget` it issued on unmount or user scroll so reopening
 *   the same Task never replays an earlier card's jump.
 */
export function useTaskRoundLocate(input: {
  readonly threadId: string;
  readonly thread: ThreadService | null;
  readonly bodyReady: boolean;
  readonly paneVisible: boolean;
  readonly threadReady: boolean;
  readonly error: string;
  readonly locate?: TaskRoundLocateRequest;
  readonly returnToLatestRef: RefObject<(() => void) | null>;
  readonly onConsume?: (nonce: number) => void;
}) {
  const {
    threadId,
    thread,
    bodyReady,
    paneVisible,
    threadReady,
    error,
    locate,
    returnToLatestRef,
    onConsume,
  } = input;

  const matchingLocate = locate?.threadId === threadId ? locate : undefined;
  const locateNonce = matchingLocate?.nonce;
  const taskRunIds = matchingLocate?.taskRunIds;
  const followLive = Boolean(matchingLocate?.followLive);
  const hasRoundLocate = Boolean(locateNonce !== undefined && taskRunIds && taskRunIds.length > 0);

  const [retainedSuppressRestore, setRetainedSuppressRestore] = useState(false);
  const [, refresh] = useState(0);

  const threadRef = useRef<ThreadService | null>(thread);
  threadRef.current = thread;
  const onConsumeRef = useRef(onConsume);
  onConsumeRef.current = onConsume;
  const activeRef = useRef<ActiveRoundLocate | null>(null);
  const issuedScrollRevisionRef = useRef<number | undefined>(undefined);
  const retainFramesRef = useRef<{ first: number; second: number }>({ first: 0, second: 0 });

  const clearRetainedSuppress = useCallback(() => {
    const frames = retainFramesRef.current;
    if (frames.first) cancelAnimationFrame(frames.first);
    if (frames.second) cancelAnimationFrame(frames.second);
    frames.first = 0;
    frames.second = 0;
    setRetainedSuppressRestore(false);
  }, []);

  const retainSuppressScrollRestore = useCallback(() => {
    const frames = retainFramesRef.current;
    if (frames.first) cancelAnimationFrame(frames.first);
    if (frames.second) cancelAnimationFrame(frames.second);
    frames.first = 0;
    frames.second = 0;
    setRetainedSuppressRestore(true);
    frames.first = requestAnimationFrame(() => {
      frames.first = 0;
      frames.second = requestAnimationFrame(() => {
        frames.second = 0;
        setRetainedSuppressRestore(false);
      });
    });
  }, []);

  const clearIssuedScrollTarget = useCallback(() => {
    const rev = issuedScrollRevisionRef.current;
    if (rev === undefined) return;
    issuedScrollRevisionRef.current = undefined;
    threadRef.current?.clearScrollTarget?.(rev);
  }, []);

  useEffect(
    () => () => {
      clearRetainedSuppress();
      clearIssuedScrollTarget();
    },
    [clearIssuedScrollTarget, clearRetainedSuppress, threadId],
  );

  // Drop any persisted detached scroll before ThreadConversation restores on Frame 0.
  useLayoutEffect(() => {
    if (locateNonce === undefined || !threadId) return;
    threadScrollStore.delete(threadId);
  }, [locateNonce, threadId]);

  // Running latest round: clear stale round jumps and keep following live tail.
  useEffect(() => {
    if (locateNonce === undefined || !followLive || !bodyReady || !paneVisible || !thread) return;
    clearRetainedSuppress();
    threadScrollStore.delete(threadId);
    issuedScrollRevisionRef.current = undefined;
    thread.clearScrollTarget?.();
    if (returnToLatestRef.current) {
      returnToLatestRef.current();
    } else if (thread.store.historyFocus) {
      void thread.returnToLatest();
    }
    onConsumeRef.current?.(locateNonce);
  }, [bodyReady, clearRetainedSuppress, followLive, locateNonce, paneVisible, returnToLatestRef, thread, threadId]);

  // Set up lifecycle for a non-running round locate request.
  useEffect(() => {
    if (!hasRoundLocate || locateNonce === undefined) {
      activeRef.current = null;
      return;
    }
    const abort = new AbortController();
    const state: ActiveRoundLocate = {
      nonce: locateNonce,
      abort,
      timer: setTimeout(() => {
        if (state.done || abort.signal.aborted) return;
        state.done = true;
        abort.abort();
        onConsumeRef.current?.(locateNonce);
      }, ROUND_LOCATE_TIMEOUT_MS),
      done: false,
      busy: false,
      pages: 0,
      returnedFromHistoryFocus: false,
    };
    activeRef.current = state;
    return () => {
      clearTimeout(state.timer);
      state.done = true;
      abort.abort();
      if (activeRef.current === state) activeRef.current = null;
    };
  }, [hasRoundLocate, locateNonce, threadId]);

  // Subscribe to ThreadStore updates while a round locate is active.
  useEffect(() => {
    if (!hasRoundLocate || !thread) return;
    return subscribeStoreFields(
      thread.store,
      [
        "phase",
        "snapshotAuthoritative",
        "error",
        "messages",
        "conversationRuns",
        "loadingOlder",
        "olderError",
        "hasMore",
        "historyFocus",
      ],
      () => refresh((v) => v + 1),
    );
  }, [hasRoundLocate, thread]);

  // Drive fast-path reveal or bounded older() pagination until the round's start is found.
  useEffect(() => {
    const state = activeRef.current;
    if (!hasRoundLocate || !taskRunIds || !state || state.done || state.busy) return;
    if (locateNonce !== state.nonce) return;

    const finish = () => {
      if (state.done) return;
      state.done = true;
      clearTimeout(state.timer);
      state.abort.abort();
      onConsumeRef.current?.(state.nonce);
    };

    if (
      error ||
      thread?.store.phase === "error" ||
      (thread?.store.error && !thread.store.snapshotAuthoritative)
    ) {
      finish();
      return;
    }

    if (!thread || !bodyReady || !paneVisible || thread.store.phase !== "ready") return;

    const revealAndFinish = (messageId: string) => {
      retainSuppressScrollRestore();
      thread.revealMessage(messageId, undefined, undefined, {
        align: "top",
        instant: true,
        oneWay: true,
      });
      issuedScrollRevisionRef.current = thread.store.scrollTarget?.revision;
      finish();
    };

    // Fast path: reveal immediately if the opening user message is already loaded.
    if (!state.returnedFromHistoryFocus) {
      const immediate = resolveTaskRoundStartMessageId(thread.store, taskRunIds, {
        allowFallback: false,
      });
      if (immediate) {
        revealAndFinish(immediate);
        return;
      }
    }

    // Wait for initialRead() / authoritative snapshot before paginating or giving up.
    if (!threadReady || !thread.store.snapshotAuthoritative) return;

    state.busy = true;
    void (async () => {
      try {
        if (thread.store.historyFocus && !state.returnedFromHistoryFocus) {
          state.returnedFromHistoryFocus = true;
          await thread.returnToLatest();
          if (!state.abort.signal.aborted && !state.done) {
            refresh((v) => v + 1);
          }
          return;
        }

        const exact = resolveTaskRoundStartMessageId(thread.store, taskRunIds, {
          allowFallback: false,
        });
        if (exact) {
          revealAndFinish(exact);
          return;
        }

        if (thread.store.loadingOlder) {
          return;
        }

        const stalled =
          state.previousCount !== undefined &&
          thread.store.messages.length <= state.previousCount;
        const readFailed =
          state.previousCount !== undefined && Boolean(thread.store.olderError);
        const exhausted =
          !thread.store.hasMore ||
          state.pages >= MAX_ROUND_LOCATE_PAGES ||
          stalled ||
          readFailed;

        if (exhausted) {
          const fallback = resolveTaskRoundStartMessageId(thread.store, taskRunIds, {
            allowFallback: true,
          });
          if (fallback) {
            revealAndFinish(fallback);
          } else {
            finish();
          }
          return;
        }

        state.previousCount = thread.store.messages.length;
        state.pages += 1;
        await thread.older();
        if (!state.abort.signal.aborted && !state.done) {
          refresh((v) => v + 1);
        }
      } catch {
        if (!state.abort.signal.aborted && !state.done) {
          finish();
        }
      } finally {
        state.busy = false;
      }
    })();
  });

  // Manual user scroll cancels any in-flight locate and clears the issued scrollTarget
  // so subsequent renders or reopens never pull the user back.
  const onUserScrollIntent = useCallback(() => {
    const state = activeRef.current;
    if (state && !state.done) {
      state.done = true;
      clearTimeout(state.timer);
      state.abort.abort();
      clearRetainedSuppress();
      onConsumeRef.current?.(state.nonce);
    }
    clearIssuedScrollTarget();
  }, [clearIssuedScrollTarget, clearRetainedSuppress]);

  return {
    suppressScrollRestore: hasRoundLocate || retainedSuppressRestore,
    onUserScrollIntent,
  };
}
