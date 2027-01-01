import { startTransition, useEffect, useRef, useState, type RefObject } from "react";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import type { ConversationScrollRestoreHandle } from "../../../shared/chat/ConversationMessages";
import { isProgrammaticLayoutScroll } from "../../../shared/chat/layoutScrollLock";
import { isProgrammaticRevealActive } from "../../../shared/chat/revealScrollMotion";
import type { ThreadService } from "../contract";
import type { ThreadConversationFollowEndMode } from "./useThreadConversationScroll";

interface ThreadHistoryPaginationInput {
  readonly effectiveFollowEndMode: ThreadConversationFollowEndMode;
  readonly flowMessageCount: number;
  readonly hasActiveRunOrQueued: boolean;
  readonly runAttachmentCount: number;
  readonly scrollRestoreRef: RefObject<ConversationScrollRestoreHandle | null>;
  readonly scrollVisible: boolean;
  readonly service: ThreadService;
  readonly state: Pick<
    ThreadService["store"],
    "thread" | "messages" | "phase" | "historyFocus" | "pendingInputs" | "hasMore" |
    "loadingOlder" | "locatingMessage" | "olderError"
  >;
  readonly viewportRef: RefObject<HTMLElement | null>;
}

export function useThreadHistoryPagination({
  effectiveFollowEndMode,
  flowMessageCount,
  hasActiveRunOrQueued,
  runAttachmentCount,
  scrollRestoreRef,
  scrollVisible,
  service,
  state,
  viewportRef,
}: ThreadHistoryPaginationInput) {
  const effectiveFollowEndModeRef = useRef(effectiveFollowEndMode);
  effectiveFollowEndModeRef.current = effectiveFollowEndMode;
  const hasMessages = state.messages.length > 0;
  const loadingSuppressedEmptyWindow =
    state.phase === "ready" &&
    !state.historyFocus &&
    !hasActiveRunOrQueued &&
    state.pendingInputs.length === 0 &&
    state.hasMore &&
    !state.olderError &&
    hasMessages &&
    flowMessageCount === 0 &&
    runAttachmentCount === 0;
  const [atTop, setAtTop] = useState(false);
  const [showTopLoader, setShowTopLoader] = useState(false);

  const emptyWindowAutoLoadKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!loadingSuppressedEmptyWindow) {
      emptyWindowAutoLoadKeyRef.current = null;
      return;
    }
    if (!scrollVisible || state.loadingOlder || state.locatingMessage) return;
    const oldestId = state.messages[0]?.id ?? "";
    const pageKey = `${state.thread.id}:${state.messages.length}:${oldestId}`;
    if (emptyWindowAutoLoadKeyRef.current === pageKey) return;
    emptyWindowAutoLoadKeyRef.current = pageKey;
    void service.older();
  }, [
    loadingSuppressedEmptyWindow,
    scrollVisible,
    service,
    state.loadingOlder,
    state.locatingMessage,
    state.messages,
    state.thread.id,
  ]);

  useEffect(() => {
    if (
      !scrollVisible ||
      state.phase !== "ready" ||
      !state.hasMore ||
      state.loadingOlder ||
      state.locatingMessage ||
      state.olderError ||
      !hasMessages
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      const viewport = viewportRef.current;
      if (
        viewport &&
        viewport.clientHeight > 0 &&
        viewport.scrollHeight <= viewport.clientHeight + 24
      ) {
        void service.older();
      } else {
        service.prefetchOlder();
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [
    hasMessages,
    viewportRef,
    scrollVisible,
    service,
    state.hasMore,
    state.loadingOlder,
    state.locatingMessage,
    state.olderError,
    state.phase,
    state.thread.id,
  ]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!scrollVisible || !viewport) return;

    const FAST_VELOCITY_PX_PER_MS = 1.6;
    const FAST_JUMP_VIEWPORTS = 0.5;
    const SLOW_MERGE_VIEWPORTS = 1.6;
    const FAST_MERGE_VIEWPORTS = 3.0;
    const TOP_STALL_PX = 48;
    const ACTIVE_INTENT_MS = 400;
    const INERTIA_INTENT_MS = 1200;

    let lastTop = viewport.scrollTop;
    let lastHeight = viewport.scrollHeight;
    let lastTime = performance.now();
    let emaVelocity = 0;
    let pointerActive = false;
    let lastUpwardIntentAt = 0;
    let lastAtTop = lastTop <= TOP_STALL_PX;
    let pendingOlderTimer: number | null = null;

    setAtTop(lastAtTop);

    const scheduleOlder = () => {
      // Never run service.older() synchronously inside native scroll handlers:
      // consuming a prefetched page mutates Valtio synchronously and forces
      // React to mount older Markdown rows inside DIV.onscroll (100ms+ violation).
      if (pendingOlderTimer !== null) return;
      pendingOlderTimer = window.setTimeout(() => {
        pendingOlderTimer = null;
        startTransition(() => {
          void service.older();
        });
      }, 0);
    };

    const triggerPagination = (
      top: number,
      height: number,
      clientHeight: number,
      isFast: boolean,
      explicitUpwardIntent = false,
    ) => {
      if (scrollRestoreRef.current?.hasEarlierRows()) {
        return;
      }
      const snapshot = service.store;
      if (
        snapshot.phase !== "ready" ||
        !snapshot.hasMore ||
        snapshot.locatingMessage ||
        !!snapshot.olderError ||
        snapshot.messages.length === 0
      ) {
        return;
      }
      const shortTranscript = height <= clientHeight + 24;
      if (
        effectiveFollowEndModeRef.current !== "detached" &&
        !shortTranscript &&
        !explicitUpwardIntent
      ) {
        return;
      }
      const mergeThreshold =
        clientHeight * (isFast ? FAST_MERGE_VIEWPORTS : SLOW_MERGE_VIEWPORTS);

      if (top <= mergeThreshold) {
        if (!snapshot.loadingOlder) {
          scheduleOlder();
        }
      } else if (top <= mergeThreshold + clientHeight * 1.5) {
        service.prefetchOlder();
      }
    };

    const onWheel = (event: WheelEvent) => {
      if (event.deltaY >= 0) return;
      lastUpwardIntentAt = performance.now();
      const clientHeight = viewport.clientHeight;
      if (clientHeight <= 0) return;
      const top = viewport.scrollTop;
      const height = viewport.scrollHeight;
      // When already at top (or transcript does not overflow), upward wheel
      // emits no `scroll` event; trigger pagination directly.
      if (top <= TOP_STALL_PX || height <= clientHeight + 24) {
        triggerPagination(top, height, clientHeight, false, true);
      } else if (top <= clientHeight * (SLOW_MERGE_VIEWPORTS + 1.5)) {
        service.prefetchOlder();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isImeKeyboardEvent(event)) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          Boolean(target.closest('[contenteditable="true"], [contenteditable=""], [role="textbox"]')))
      ) {
        return;
      }
      if (
        ["ArrowUp", "Home", "PageUp"].includes(event.key) ||
        (event.key === " " && event.shiftKey)
      ) {
        lastUpwardIntentAt = performance.now();
        const clientHeight = viewport.clientHeight;
        if (clientHeight <= 0) return;
        const top = viewport.scrollTop;
        const height = viewport.scrollHeight;
        if (top <= TOP_STALL_PX || height <= clientHeight + 24) {
          triggerPagination(top, height, clientHeight, event.key === "Home", true);
        }
      }
    };
    const onPointerDown = () => {
      pointerActive = true;
    };
    const onPointerUp = () => {
      if (pointerActive) {
        pointerActive = false;
        lastUpwardIntentAt = performance.now();
      }
    };

    const onScroll = () => {
      const top = viewport.scrollTop;
      const height = viewport.scrollHeight;
      const clientHeight = viewport.clientHeight;
      const now = performance.now();

      const nextAtTop = top <= TOP_STALL_PX;
      if (nextAtTop !== lastAtTop) {
        lastAtTop = nextAtTop;
        startTransition(() => setAtTop(nextAtTop));
      }

      if (
        isProgrammaticRevealActive(viewport) ||
        isProgrammaticLayoutScroll(viewport, top)
      ) {
        lastTop = top;
        lastHeight = height;
        lastTime = now;
        emaVelocity = 0;
        return;
      }

      const heightDelta = height - lastHeight;
      if (Math.abs(heightDelta) > 2) {
        const userGesturingUp =
          pointerActive || now - lastUpwardIntentAt <= ACTIVE_INTENT_MS;
        const topDelta = top - lastTop;
        lastTop = top;
        lastHeight = height;
        lastTime = now;
        const isPureShrinkAdjustment =
          heightDelta < -2 && Math.abs(topDelta - heightDelta) <= 2;
        if (
          userGesturingUp &&
          clientHeight > 0 &&
          topDelta < -1 &&
          !isPureShrinkAdjustment
        ) {
          triggerPagination(
            top,
            height,
            clientHeight,
            emaVelocity >= FAST_VELOCITY_PX_PER_MS,
            true,
          );
        }
        return;
      }

      const dt = Math.max(1, now - lastTime);
      if (dt > 240) emaVelocity = 0;
      const upwardDelta = lastTop - top;
      lastTop = top;
      lastHeight = height;
      lastTime = now;

      if (upwardDelta < -2) {
        emaVelocity = 0;
        return;
      }
      if (upwardDelta <= 0 || clientHeight <= 0) return;

      const hasUpwardIntent =
        pointerActive || now - lastUpwardIntentAt <= INERTIA_INTENT_MS;
      const instantVelocity = upwardDelta / dt;
      emaVelocity =
        emaVelocity === 0 ? instantVelocity : emaVelocity * 0.65 + instantVelocity * 0.35;
      const isFast =
        emaVelocity >= FAST_VELOCITY_PX_PER_MS ||
        upwardDelta >= clientHeight * FAST_JUMP_VIEWPORTS;
      triggerPagination(top, height, clientHeight, isFast, hasUpwardIntent);
    };

    viewport.addEventListener("scroll", onScroll, { passive: true });
    viewport.addEventListener("wheel", onWheel, { passive: true });
    viewport.addEventListener("keydown", onKeyDown);
    viewport.addEventListener("pointerdown", onPointerDown, { passive: true });
    viewport.addEventListener("touchstart", onPointerDown, { passive: true });
    window.addEventListener("pointerup", onPointerUp, { passive: true });
    window.addEventListener("pointercancel", onPointerUp, { passive: true });
    window.addEventListener("touchend", onPointerUp, { passive: true });
    window.addEventListener("touchcancel", onPointerUp, { passive: true });
    return () => {
      if (pendingOlderTimer !== null) window.clearTimeout(pendingOlderTimer);
      viewport.removeEventListener("scroll", onScroll);
      viewport.removeEventListener("wheel", onWheel);
      viewport.removeEventListener("keydown", onKeyDown);
      viewport.removeEventListener("pointerdown", onPointerDown);
      viewport.removeEventListener("touchstart", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("touchend", onPointerUp);
      window.removeEventListener("touchcancel", onPointerUp);
    };
  }, [viewportRef, scrollVisible, service, state.thread.id]);

  const prevLoadingOlderRef = useRef(state.loadingOlder);
  useEffect(() => {
    const justFinishedLoading = prevLoadingOlderRef.current && !state.loadingOlder;
    prevLoadingOlderRef.current = state.loadingOlder;
    const viewport = viewportRef.current;
    if (
      !justFinishedLoading ||
      !scrollVisible ||
      !viewport ||
      state.phase !== "ready" ||
      !state.hasMore ||
      state.locatingMessage ||
      state.olderError ||
      !hasMessages
    ) {
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      const currentViewport = viewportRef.current;
      if (!currentViewport) return;
      const clientHeight = currentViewport.clientHeight;
      if (clientHeight <= 0) return;
      if (scrollRestoreRef.current?.hasEarlierRows()) return;
      const shortTranscript = currentViewport.scrollHeight <= clientHeight + 24;
      if (effectiveFollowEndModeRef.current !== "detached" && !shortTranscript) return;
      if (shortTranscript || currentViewport.scrollTop <= Math.max(64, clientHeight * 0.4)) {
        void service.older();
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [
    hasMessages,
    viewportRef,
    scrollVisible,
    service,
    state.hasMore,
    state.loadingOlder,
    state.locatingMessage,
    state.olderError,
    state.phase,
  ]);

  useEffect(() => {
    if (!state.hasMore || !state.loadingOlder || state.olderError || !atTop) {
      setShowTopLoader(false);
      return;
    }
    const timer = window.setTimeout(() => setShowTopLoader(true), 180);
    return () => window.clearTimeout(timer);
  }, [atTop, state.hasMore, state.loadingOlder, state.olderError]);
  const topLoaderVisible = state.hasMore && showTopLoader && !state.olderError;

  return { topLoaderVisible, loadingSuppressedEmptyWindow };
}
