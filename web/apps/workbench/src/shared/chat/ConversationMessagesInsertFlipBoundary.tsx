import { Component, type ReactNode, type RefObject } from "react";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { isElementInHiddenPane } from "./ChatLayout";
import {
  isProgrammaticLayoutScroll,
  markProgrammaticLayoutScroll,
  registerLayoutScrollParticipant,
  yieldProgrammaticLayoutScroll,
} from "./layoutScrollLock";
import { isProgrammaticRevealActive } from "./revealScrollMotion";
import {
  detectMidThreadInsert,
  type ConversationMessageInsertRowMeta,
  type DetectedMidThreadInsert,
} from "./threadInsertDetect";
import {
  captureEndAnchor,
  captureScrollAnchorSnapshot,
  compensateFromSnapshot,
  keepEndAfterPrepend,
  recaptureScrollAnchorSnapshot,
  type ScrollAnchorSnapshot,
} from "./transcriptScrollAnchor";

export type { ConversationMessageInsertRowMeta };
export { detectMidThreadInsert };

export interface ConversationMessagesInsertFlipBoundaryProps {
  readonly threadId: string;
  readonly baselineReady: boolean;
  readonly visible: boolean;
  readonly followEndMode?: "following" | "detached";
  /** Changes on manual expand/collapse toggles so work-log folds never trigger reply insert motion. */
  readonly expansionKey: string;
  readonly rows: readonly ConversationMessageInsertRowMeta[];
  readonly listRef: RefObject<HTMLDivElement | null>;
  readonly getViewport: () => HTMLElement | null;
  /**
   * Delegates following-mode target convergence to the scroll controller so
   * newest-run top-anchoring, bottom-pinning, and active user gestures are
   * respected before measuring FLIP deltas.
   */
  readonly convergeFollowingScroll?: (latestUserRowEl?: HTMLElement | null) => boolean;
  readonly syncProgrammaticScroll?: (viewport: HTMLElement) => void;
  readonly children: ReactNode;
}

export interface TranscriptScrollAnchorHandle {
  /** Refreshes the detached reading anchor after an intentional programmatic scroll. */
  refreshAnchor(): void;
  /** Marks that a manual reply collapse/expand toggle is about to commit. */
  notifyManualToggleStart(): void;
}

export interface TranscriptScrollAnchorBoundaryProps {
  readonly threadId: string;
  readonly visible: boolean;
  readonly followEndMode?: "following" | "detached";
  /** Changes on manual work-log / run-fold toggles so anchor compensation yields cleanly. */
  readonly expansionKey?: string;
  readonly firstMountedKey: string | null;
  /** Older rows are still being added in steps after opening. */
  readonly filling?: boolean;
  readonly windowJumpRevision: number;
  readonly listRef: RefObject<HTMLDivElement | null>;
  readonly getViewport: () => HTMLElement | null;
  /** Returns true while an explicit reveal/restore/glide owns scrollTop. */
  readonly isScrollSuppressed?: () => boolean;
  readonly onAnchorCompensated?: (viewport: HTMLElement) => void;
  readonly anchorHandleRef?: RefObject<TranscriptScrollAnchorHandle | null>;
  readonly children: ReactNode;
}

const USER_GESTURE_SHRINK_GRACE_MS = 120;
const TOUCH_MOMENTUM_GRACE_MS = 1200;
const MANUAL_TOGGLE_FALLBACK_MS = 120;

function isDocumentInFullscreen(): boolean {
  if (typeof document === "undefined") return false;
  const doc = document as Document & { webkitFullscreenElement?: Element | null };
  return Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement);
}

/**
 * Preserves the exact visual Y position of the reading row before paint:
 * - Whenever the sliding window's leading edge changes (upward local expansion,
 *   server history prepend, or top trimming of oversized live tails).
 * - Whenever the user is detached reading history, across both React commits
 *   and async size changes (iframes, images, expanded tool cards, folds), while
 *   yielding cleanly to explicit locate jumps and manual collapse/expand toggles.
 */
export class TranscriptScrollAnchorBoundary extends Component<TranscriptScrollAnchorBoundaryProps> {
  private detachedAnchor: ScrollAnchorSnapshot | null = null;
  private detachedAnchorDirty = false;
  private observedViewport: HTMLElement | null = null;
  private observedList: HTMLElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private unregisterLayoutLock: (() => void) | null = null;
  private pointerActive = false;
  private touchActive = false;
  private touchMomentumActive = false;
  private touchMomentumTimer: number | null = null;
  private lastUserInputAt = Number.NEGATIVE_INFINITY;
  private manualTogglePending = false;
  private manualToggleTimer: number | null = null;
  private lastWrittenScrollTop: number | null = null;
  private scrollAnchorRafId: number | null = null;
  private fullscreenActive = false;
  private preFullscreenAnchor: ScrollAnchorSnapshot | null = null;
  private fullscreenRestoreRafId: number | null = null;

  private readonly handle: TranscriptScrollAnchorHandle = {
    refreshAnchor: () => {
      this.preFullscreenAnchor = null;
      this.cancelFullscreenRestore();
      this.lastWrittenScrollTop = null;
      this.refreshDetachedAnchor();
    },
    notifyManualToggleStart: () => {
      this.preFullscreenAnchor = null;
      this.cancelFullscreenRestore();
      this.manualTogglePending = true;
      this.detachedAnchor = null;
      if (this.manualToggleTimer !== null) {
        window.clearTimeout(this.manualToggleTimer);
      }
      this.manualToggleTimer = window.setTimeout(() => {
        this.manualToggleTimer = null;
        this.manualTogglePending = false;
        this.refreshDetachedAnchor();
      }, MANUAL_TOGGLE_FALLBACK_MS);
    },
  };

  private bindHandle(prevRef?: RefObject<TranscriptScrollAnchorHandle | null>): void {
    if (prevRef && prevRef !== this.props.anchorHandleRef) {
      prevRef.current = null;
    }
    if (this.props.anchorHandleRef) {
      this.props.anchorHandleRef.current = this.handle;
    }
  }

  private clearManualTogglePending(): void {
    this.manualTogglePending = false;
    if (this.manualToggleTimer !== null) {
      window.clearTimeout(this.manualToggleTimer);
      this.manualToggleTimer = null;
    }
  }

  private isProgrammaticLocateSuppressed(viewport: HTMLElement): boolean {
    return (
      Boolean(this.props.isScrollSuppressed?.()) ||
      isProgrammaticRevealActive(viewport)
    );
  }

  private isDetachedCompensationSuppressedNoLayout(
    listEl: HTMLElement,
    viewport: HTMLElement,
  ): boolean {
    if (!this.props.visible || isElementInHiddenPane(viewport)) return true;
    if (this.props.followEndMode !== "detached") return true;
    if (this.isProgrammaticLocateSuppressed(viewport)) return true;
    if (viewport.dataset.chatScrollStabilizing === "true") return true;
    if (this.manualTogglePending) return true;
    if (listEl.querySelector("[data-collapsible-animating]") !== null) return true;
    return false;
  }

  private isDetachedCompensationSuppressed(
    listEl: HTMLElement,
    viewport: HTMLElement,
  ): boolean {
    if (this.isDetachedCompensationSuppressedNoLayout(listEl, viewport)) return true;
    return viewport.clientHeight <= 0;
  }

  private clearTouchMomentum(): void {
    this.touchMomentumActive = false;
    if (this.touchMomentumTimer !== null) {
      window.clearTimeout(this.touchMomentumTimer);
      this.touchMomentumTimer = null;
    }
  }

  private isClampedByShrink(
    viewport: HTMLElement,
    stored: ScrollAnchorSnapshot,
  ): boolean {
    if (this.pointerActive || this.touchActive || this.touchMomentumActive) {
      return false;
    }
    if (performance.now() - this.lastUserInputAt <= USER_GESTURE_SHRINK_GRACE_MS) {
      return false;
    }
    const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
    return (
      maxScrollTop < stored.maxScrollTop - 1 &&
      stored.scrollTop > maxScrollTop + 0.5 &&
      viewport.scrollTop >= maxScrollTop - 4 &&
      viewport.scrollTop < stored.scrollTop - 0.5
    );
  }

  private canReuseStoredAnchor(
    viewport: HTMLElement,
    stored: ScrollAnchorSnapshot,
  ): boolean {
    if (Math.abs(viewport.scrollTop - stored.scrollTop) <= 0.5) {
      return true;
    }
    return this.isClampedByShrink(viewport, stored);
  }

  private refreshDetachedAnchor(): void {
    this.cancelScheduledScrollAnchor();
    if (this.fullscreenActive || isDocumentInFullscreen()) return;
    const listEl = this.props.listRef.current;
    const viewport = this.props.getViewport();
    if (!listEl || !viewport || this.isDetachedCompensationSuppressed(listEl, viewport)) {
      this.detachedAnchor = null;
      this.detachedAnchorDirty = false;
      return;
    }
    this.detachedAnchor = captureScrollAnchorSnapshot(listEl, viewport);
    this.detachedAnchorDirty = false;
  }

  private cancelFullscreenRestore(): void {
    if (this.fullscreenRestoreRafId !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(this.fullscreenRestoreRafId);
      this.fullscreenRestoreRafId = null;
    }
  }

  private readonly handleFullscreenChange = (): void => {
    const active = isDocumentInFullscreen();
    if (active) {
      if (!this.fullscreenActive) {
        this.fullscreenActive = true;
        this.cancelScheduledScrollAnchor();
        this.cancelFullscreenRestore();
        this.preFullscreenAnchor = this.detachedAnchor;
      }
      return;
    }
    if (!this.fullscreenActive) return;
    this.fullscreenActive = false;
    const anchor = this.preFullscreenAnchor;
    this.preFullscreenAnchor = null;
    if (!anchor) {
      this.refreshDetachedAnchor();
      return;
    }
    const restore = () => {
      if (this.fullscreenActive || isDocumentInFullscreen()) return;
      if (this.pointerActive || this.touchActive || this.touchMomentumActive || this.detachedAnchorDirty) {
        return;
      }
      const listEl = this.props.listRef.current;
      const viewport = this.props.getViewport();
      if (!listEl || !viewport) return;
      if (this.isDetachedCompensationSuppressed(listEl, viewport)) return;
      const result = compensateFromSnapshot(listEl, viewport, anchor);
      if (result.compensated) {
        this.lastWrittenScrollTop = viewport.scrollTop;
        markProgrammaticLayoutScroll(viewport, viewport.scrollTop);
        this.props.onAnchorCompensated?.(viewport);
      }
      this.detachedAnchor = captureScrollAnchorSnapshot(listEl, viewport);
      this.detachedAnchorDirty = false;
    };
    restore();
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      this.cancelFullscreenRestore();
      this.fullscreenRestoreRafId = window.requestAnimationFrame(() => {
        this.fullscreenRestoreRafId = null;
        restore();
      });
    }
  };

  private readonly handleUserScrollInput = (event?: Event): void => {
    this.lastUserInputAt = performance.now();
    this.cancelFullscreenRestore();
    yieldProgrammaticLayoutScroll(this.observedViewport);
    if (event?.type === "wheel") {
      this.detachedAnchorDirty = true;
    } else if (event && "key" in event) {
      const key = (event as KeyboardEvent).key;
      if (
        key === "ArrowUp" ||
        key === "ArrowDown" ||
        key === "PageUp" ||
        key === "PageDown" ||
        key === "Home" ||
        key === "End" ||
        key === " "
      ) {
        this.detachedAnchorDirty = true;
      }
    }
  };

  private readonly handlePointerDown = (): void => {
    // Flush any coalesced scroll anchor before a click (such as entering fullscreen)
    // can trigger layout/top-layer transitions in the same frame.
    if (this.scrollAnchorRafId !== null) {
      this.refreshDetachedAnchor();
    }
    this.cancelFullscreenRestore();
    this.pointerActive = true;
    this.lastUserInputAt = performance.now();
    yieldProgrammaticLayoutScroll(this.observedViewport);
  };

  private readonly handlePointerUp = (): void => {
    if (!this.pointerActive) return;
    this.pointerActive = false;
    this.detachedAnchorDirty = true;
    this.lastUserInputAt = performance.now();
  };

  private readonly handleTouchStart = (): void => {
    if (this.scrollAnchorRafId !== null) {
      this.refreshDetachedAnchor();
    }
    this.cancelFullscreenRestore();
    this.clearTouchMomentum();
    this.touchActive = true;
    this.lastUserInputAt = performance.now();
    yieldProgrammaticLayoutScroll(this.observedViewport);
  };

  private readonly handleTouchEnd = (): void => {
    if (!this.touchActive) return;
    this.touchActive = false;
    this.detachedAnchorDirty = true;
    this.lastUserInputAt = performance.now();
    this.touchMomentumActive = true;
    if (this.touchMomentumTimer !== null) {
      window.clearTimeout(this.touchMomentumTimer);
    }
    this.touchMomentumTimer = window.setTimeout(() => {
      this.touchMomentumTimer = null;
      this.touchMomentumActive = false;
    }, TOUCH_MOMENTUM_GRACE_MS);
  };

  private cancelScheduledScrollAnchor(): void {
    if (this.scrollAnchorRafId !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(this.scrollAnchorRafId);
      this.scrollAnchorRafId = null;
    }
  }

  private scheduleDetachedAnchorCapture(): void {
    if (this.scrollAnchorRafId !== null) return;
    if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
      this.refreshDetachedAnchor();
      return;
    }
    this.scrollAnchorRafId = window.requestAnimationFrame(() => {
      this.scrollAnchorRafId = null;
      this.refreshDetachedAnchor();
    });
  }

  private readonly handleViewportScrollEnd = (): void => {
    this.clearTouchMomentum();
    if (this.fullscreenActive || isDocumentInFullscreen()) return;
    const viewport = this.props.getViewport();
    // Our own compensation ends with a `scrollend` too. Content may already have changed
    // height by then, so capturing again would take the shifted place as the reader's.
    if (
      viewport &&
      this.detachedAnchor &&
      !this.detachedAnchorDirty &&
      this.scrollAnchorRafId === null &&
      Math.abs(viewport.scrollTop - this.detachedAnchor.scrollTop) <= 0.5
    ) {
      return;
    }
    this.cancelScheduledScrollAnchor();
    this.refreshDetachedAnchor();
  };

  private readonly handleViewportScroll = (event: Event): void => {
    const listEl = this.props.listRef.current;
    const viewport = this.props.getViewport();
    if (!listEl || !viewport || event.target !== viewport) return;
    if (this.fullscreenActive || isDocumentInFullscreen()) return;
    if (this.isDetachedCompensationSuppressed(listEl, viewport)) {
      this.cancelScheduledScrollAnchor();
      this.detachedAnchor = null;
      this.detachedAnchorDirty = false;
      return;
    }
    if (isProgrammaticLayoutScroll(viewport, viewport.scrollTop)) {
      this.lastWrittenScrollTop = null;
      return;
    }
    if (
      this.lastWrittenScrollTop !== null &&
      Math.abs(viewport.scrollTop - this.lastWrittenScrollTop) <= 0.5
    ) {
      this.lastWrittenScrollTop = null;
      return;
    }
    this.lastWrittenScrollTop = null;

    const stored = this.detachedAnchor;
    if (stored && this.isClampedByShrink(viewport, stored)) {
      this.cancelScheduledScrollAnchor();
      const result = compensateFromSnapshot(listEl, viewport, stored);
      if (result.compensated) {
        this.lastWrittenScrollTop = viewport.scrollTop;
        markProgrammaticLayoutScroll(viewport, viewport.scrollTop);
        this.props.onAnchorCompensated?.(viewport);
      }
      this.detachedAnchor = captureScrollAnchorSnapshot(listEl, viewport);
      this.detachedAnchorDirty = false;
      return;
    }
    // Coalesce routine anchor refreshes to at most once per frame so high-frequency
    // scroll events never run layout reads synchronously on every event tick.
    this.scheduleDetachedAnchorCapture();
  };

  private readonly handleAsyncLayout = (): void => {
    this.cancelScheduledScrollAnchor();
    if (this.fullscreenActive || isDocumentInFullscreen()) return;
    const listEl = this.props.listRef.current;
    const viewport = this.props.getViewport();
    if (!listEl || !viewport) return;
    if (this.isDetachedCompensationSuppressed(listEl, viewport)) {
      this.detachedAnchor = null;
      this.detachedAnchorDirty = false;
      return;
    }
    const stored = this.detachedAnchor;
    if (
      stored &&
      isProgrammaticLayoutScroll(viewport, viewport.scrollTop) &&
      Math.abs(viewport.scrollTop - stored.scrollTop) <= 0.5 &&
      Math.abs(viewport.scrollHeight - stored.scrollHeight) <= 0.5 &&
      Math.abs(viewport.clientHeight - stored.clientHeight) <= 0.5
    ) {
      return;
    }
    if (!stored || !this.canReuseStoredAnchor(viewport, stored)) {
      this.detachedAnchor = captureScrollAnchorSnapshot(listEl, viewport);
      this.detachedAnchorDirty = false;
      return;
    }
    const result = compensateFromSnapshot(listEl, viewport, stored);
    if (result.compensated) {
      this.lastWrittenScrollTop = viewport.scrollTop;
      markProgrammaticLayoutScroll(viewport, viewport.scrollTop);
      this.props.onAnchorCompensated?.(viewport);
      this.detachedAnchor = recaptureScrollAnchorSnapshot(listEl, viewport, result);
    } else if (!result.matched || result.clampedAtBound) {
      this.detachedAnchor = captureScrollAnchorSnapshot(listEl, viewport);
    } else {
      const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
      this.detachedAnchor = {
        candidates: stored.candidates,
        scrollTop: viewport.scrollTop,
        maxScrollTop,
        scrollHeight: viewport.scrollHeight,
        clientHeight: viewport.clientHeight,
      };
    }
    this.detachedAnchorDirty = false;
  };

  private detachObservers(): void {
    this.cancelScheduledScrollAnchor();
    this.unregisterLayoutLock?.();
    this.unregisterLayoutLock = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.observedViewport) {
      this.observedViewport.removeEventListener("scroll", this.handleViewportScroll);
      this.observedViewport.removeEventListener("scrollend", this.handleViewportScrollEnd);
      this.observedViewport.removeEventListener("load", this.handleAsyncLayout, true);
      this.observedViewport.removeEventListener("wheel", this.handleUserScrollInput);
      this.observedViewport.removeEventListener("keydown", this.handleUserScrollInput);
      this.observedViewport.removeEventListener("selectstart", this.handleUserScrollInput);
      this.observedViewport.removeEventListener("pointerdown", this.handlePointerDown);
      this.observedViewport.removeEventListener("mousedown", this.handlePointerDown);
      this.observedViewport.removeEventListener("touchstart", this.handleTouchStart);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("pointerup", this.handlePointerUp);
      window.removeEventListener("mouseup", this.handlePointerUp);
      window.removeEventListener("pointercancel", this.handlePointerUp);
      window.removeEventListener("touchend", this.handleTouchEnd);
      window.removeEventListener("touchcancel", this.handleTouchEnd);
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("fullscreenchange", this.handleFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", this.handleFullscreenChange);
    }
    this.cancelFullscreenRestore();
    this.fullscreenActive = false;
    this.preFullscreenAnchor = null;
    this.observedViewport = null;
    this.observedList = null;
    this.pointerActive = false;
    this.touchActive = false;
    this.clearTouchMomentum();
    this.lastWrittenScrollTop = null;
    this.detachedAnchorDirty = false;
  }

  private syncDetachedObservers(): void {
    const shouldObserve =
      this.props.visible && this.props.followEndMode === "detached";
    const viewport = shouldObserve ? this.props.getViewport() : null;
    const listEl = shouldObserve ? this.props.listRef.current : null;

    if (!shouldObserve || !viewport || !listEl) {
      if (this.observedViewport || this.observedList) {
        this.detachObservers();
      }
      this.detachedAnchor = null;
      return;
    }

    if (this.observedViewport === viewport && this.observedList === listEl) {
      if (
        !this.fullscreenActive &&
        !isDocumentInFullscreen() &&
        !this.detachedAnchor &&
        !this.isDetachedCompensationSuppressed(listEl, viewport)
      ) {
        this.detachedAnchor = captureScrollAnchorSnapshot(listEl, viewport);
      }
      return;
    }

    this.detachObservers();
    this.observedViewport = viewport;
    this.observedList = listEl;

    viewport.addEventListener("scroll", this.handleViewportScroll, { passive: true });
    viewport.addEventListener("scrollend", this.handleViewportScrollEnd);
    viewport.addEventListener("load", this.handleAsyncLayout, true);
    viewport.addEventListener("wheel", this.handleUserScrollInput, { passive: true });
    viewport.addEventListener("keydown", this.handleUserScrollInput);
    viewport.addEventListener("selectstart", this.handleUserScrollInput);
    viewport.addEventListener("pointerdown", this.handlePointerDown, { passive: true });
    viewport.addEventListener("mousedown", this.handlePointerDown, { passive: true });
    viewport.addEventListener("touchstart", this.handleTouchStart, { passive: true });
    window.addEventListener("pointerup", this.handlePointerUp, { passive: true });
    window.addEventListener("mouseup", this.handlePointerUp, { passive: true });
    window.addEventListener("pointercancel", this.handlePointerUp, { passive: true });
    window.addEventListener("touchend", this.handleTouchEnd, { passive: true });
    window.addEventListener("touchcancel", this.handleTouchEnd, { passive: true });
    if (typeof document !== "undefined") {
      document.addEventListener("fullscreenchange", this.handleFullscreenChange);
      document.addEventListener("webkitfullscreenchange", this.handleFullscreenChange);
    }

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(this.handleAsyncLayout);
      this.resizeObserver.observe(listEl);
      this.resizeObserver.observe(viewport);
    }
    this.unregisterLayoutLock = registerLayoutScrollParticipant({
      viewport,
      isActive: () => {
        const currentList = this.props.listRef.current;
        if (!currentList) return false;
        if (this.fullscreenActive || isDocumentInFullscreen()) {
          return false;
        }
        if (this.pointerActive || this.touchActive || this.touchMomentumActive) {
          return false;
        }
        if (this.isDetachedCompensationSuppressedNoLayout(currentList, viewport)) {
          return false;
        }
        if (this.detachedAnchor && this.detachedAnchor.clientHeight <= 0) {
          return false;
        }
        return true;
      },
      captureBeforeLayout: () => {
        const currentList = this.props.listRef.current;
        if (
          !currentList ||
          this.isDetachedCompensationSuppressedNoLayout(currentList, viewport)
        ) {
          return null;
        }
        // Reuse the cached detached reading anchor whenever no scroll capture is
        // pending and no user scroll input happened since the last capture,
        // avoiding a forced pre-write layout pass before width commits.
        if (
          this.detachedAnchor &&
          this.scrollAnchorRafId === null &&
          !this.detachedAnchorDirty
        ) {
          return this.detachedAnchor;
        }
        this.cancelScheduledScrollAnchor();
        const fresh = captureScrollAnchorSnapshot(currentList, viewport);
        if (fresh) {
          this.detachedAnchor = fresh;
          this.detachedAnchorDirty = false;
          return fresh;
        }
        return this.detachedAnchor;
      },
      compensateAfterLayout: (captured) => {
        this.cancelScheduledScrollAnchor();
        const currentList = this.props.listRef.current;
        if (!currentList || this.isDetachedCompensationSuppressed(currentList, viewport)) {
          this.detachedAnchor = null;
          this.detachedAnchorDirty = false;
          return;
        }
        const snapshot =
          (captured as ScrollAnchorSnapshot | undefined) ?? this.detachedAnchor;
        if (!snapshot) {
          this.detachedAnchor = captureScrollAnchorSnapshot(currentList, viewport);
          this.detachedAnchorDirty = false;
          this.props.onAnchorCompensated?.(viewport);
          return;
        }
        const result = compensateFromSnapshot(currentList, viewport, snapshot);
        if (result.compensated) {
          this.lastWrittenScrollTop = viewport.scrollTop;
        } else {
          this.lastWrittenScrollTop = null;
        }
        this.props.onAnchorCompensated?.(viewport);
        if (result.compensated || !result.matched || result.clampedAtBound) {
          this.detachedAnchor = recaptureScrollAnchorSnapshot(currentList, viewport, result);
        } else {
          const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
          this.detachedAnchor = {
            candidates: snapshot.candidates,
            scrollTop: viewport.scrollTop,
            maxScrollTop,
            scrollHeight: viewport.scrollHeight,
            clientHeight: viewport.clientHeight,
          };
        }
        this.detachedAnchorDirty = false;
      },
    });

    if (!this.fullscreenActive && !isDocumentInFullscreen()) {
      if (!this.isDetachedCompensationSuppressed(listEl, viewport)) {
        this.detachedAnchor = captureScrollAnchorSnapshot(listEl, viewport);
        this.detachedAnchorDirty = false;
      } else {
        this.detachedAnchor = null;
        this.detachedAnchorDirty = false;
      }
    }
  }

  override componentDidMount(): void {
    this.bindHandle();
    this.syncDetachedObservers();
  }

  override componentWillUnmount(): void {
    this.clearManualTogglePending();
    this.detachObservers();
    this.detachedAnchor = null;
    if (this.props.anchorHandleRef?.current === this.handle) {
      this.props.anchorHandleRef.current = null;
    }
  }

  override getSnapshotBeforeUpdate(
    prevProps: TranscriptScrollAnchorBoundaryProps,
  ): ScrollAnchorSnapshot | null {
    if (this.fullscreenActive || isDocumentInFullscreen()) {
      return null;
    }
    if (
      prevProps.threadId !== this.props.threadId ||
      !prevProps.visible ||
      !this.props.visible ||
      prevProps.windowJumpRevision !== this.props.windowJumpRevision ||
      prevProps.expansionKey !== this.props.expansionKey
    ) {
      return null;
    }

    const listEl = this.props.listRef.current;
    const viewport = this.props.getViewport();
    if (!listEl || !viewport || viewport.clientHeight <= 0) return null;

    const firstMountedKeyChanged =
      prevProps.firstMountedKey !== this.props.firstMountedKey &&
      prevProps.firstMountedKey !== null &&
      this.props.firstMountedKey !== null;

    // Head prepend / sliding-window expansion changes `firstMountedKey` without
    // bumping `windowJumpRevision`. Always preserve anchor compensation here
    // even during locate glide/pin: when a head prepend is paired with an
    // equal-height tail trim, ResizeObserver does not fire because list height
    // is unchanged, so commit-phase anchor compensation is the only thing that
    // prevents a visible jump.
    if (firstMountedKeyChanged) {
      const snapshot = captureScrollAnchorSnapshot(listEl, viewport);
      const fillsAboveEnd =
        prevProps.filling &&
        prevProps.followEndMode === "following" &&
        this.props.followEndMode === "following" &&
        !this.isProgrammaticLocateSuppressed(viewport);
      return snapshot && fillsAboveEnd
        ? { ...snapshot, end: captureEndAnchor(listEl, viewport) }
        : snapshot;
    }

    if (this.isProgrammaticLocateSuppressed(viewport)) {
      return null;
    }

    if (
      prevProps.followEndMode === "detached" &&
      this.props.followEndMode === "detached" &&
      !this.isDetachedCompensationSuppressed(listEl, viewport)
    ) {
      const stored = this.detachedAnchor;
      if (stored && this.canReuseStoredAnchor(viewport, stored)) {
        return stored;
      }
      const fresh = captureScrollAnchorSnapshot(listEl, viewport);
      this.detachedAnchor = fresh;
      this.detachedAnchorDirty = false;
      return fresh;
    }

    return null;
  }

  override componentDidUpdate(
    prevProps: TranscriptScrollAnchorBoundaryProps,
    _prevState: Readonly<Record<string, never>>,
    snapshot: ScrollAnchorSnapshot | null,
  ): void {
    this.bindHandle(prevProps.anchorHandleRef);

    const resetRequested =
      prevProps.threadId !== this.props.threadId ||
      !this.props.visible ||
      prevProps.windowJumpRevision !== this.props.windowJumpRevision;
    if (resetRequested) {
      this.detachedAnchor = null;
      this.detachedAnchorDirty = false;
      this.lastWrittenScrollTop = null;
      this.preFullscreenAnchor = null;
      this.cancelFullscreenRestore();
    }

    const wasManualToggle =
      this.manualTogglePending || prevProps.expansionKey !== this.props.expansionKey;
    if (this.manualTogglePending) {
      this.clearManualTogglePending();
    }

    const listEl = this.props.listRef.current;
    const viewport = this.props.getViewport();
    // The padding belongs to the rows it was measured with.
    if (
      listEl?.style?.paddingTop &&
      (prevProps.threadId !== this.props.threadId ||
        prevProps.windowJumpRevision !== this.props.windowJumpRevision)
    ) {
      listEl.style.paddingTop = "";
    }
    const firstMountedKeyChanged =
      prevProps.firstMountedKey !== this.props.firstMountedKey &&
      prevProps.firstMountedKey !== null &&
      this.props.firstMountedKey !== null;
    const suppressedByLocate = Boolean(
      viewport && this.isProgrammaticLocateSuppressed(viewport),
    );
    if (suppressedByLocate) {
      this.detachedAnchor = null;
      this.lastWrittenScrollTop = null;
      this.preFullscreenAnchor = null;
      this.cancelFullscreenRestore();
    }

    if (
      !this.fullscreenActive &&
      !isDocumentInFullscreen() &&
      snapshot &&
      listEl &&
      viewport &&
      viewport.clientHeight > 0 &&
      !resetRequested &&
      (!suppressedByLocate || firstMountedKeyChanged)
    ) {
      const result =
        snapshot.end && !suppressedByLocate && keepEndAfterPrepend(listEl, viewport, snapshot.end)
          ? { compensated: true, matched: true, clampedAtBound: false }
          : compensateFromSnapshot(listEl, viewport, snapshot);
      if (result.compensated) {
        if (!suppressedByLocate) {
          this.lastWrittenScrollTop = viewport.scrollTop;
        }
        markProgrammaticLayoutScroll(viewport, viewport.scrollTop);
        this.props.onAnchorCompensated?.(viewport);
      }
      if (
        this.props.followEndMode === "detached" &&
        !this.isDetachedCompensationSuppressed(listEl, viewport)
      ) {
        if (result.compensated || !result.matched || result.clampedAtBound) {
          this.detachedAnchor = recaptureScrollAnchorSnapshot(listEl, viewport, result);
        } else {
          const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
          this.detachedAnchor = {
            candidates: snapshot.candidates,
            scrollTop: viewport.scrollTop,
            maxScrollTop,
            scrollHeight: viewport.scrollHeight,
            clientHeight: viewport.clientHeight,
          };
        }
        this.detachedAnchorDirty = false;
      }
    } else if (wasManualToggle) {
      this.refreshDetachedAnchor();
    }

    this.syncDetachedObservers();
  }

  override render(): ReactNode {
    return this.props.children;
  }
}

interface RowRectSnapshot {
  readonly visualTop: number;
  readonly height: number;
}

interface ConversationMessagesInsertSnapshot {
  readonly detected: DetectedMidThreadInsert;
  readonly rowSnapshots: Map<string, RowRectSnapshot>;
  readonly activitySlotTop: number | null;
  readonly activitySlotHeight: number;
}

const INSERT_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";
const VIEWPORT_BUFFER_PX = 240;
const MIN_DELTA_PX = 0.75;

/**
 * Resolves the stable visual top element inside a virtual row wrapper so
 * removing the consecutive-user top margin does
 * not introduce a frame-0 offset mismatch on the shifted user bubble.
 */
function visualAnchorElement(rowEl: HTMLElement): HTMLElement {
  return rowEl.querySelector<HTMLElement>(":scope > .chat-row") ?? rowEl;
}

function insertDurationMs(maxDisplacementPx: number): number {
  const clamped = Math.min(240, Math.max(0, maxDisplacementPx));
  return Math.round(Math.min(250, Math.max(210, 195 + clamped * 0.22)));
}

function resolveLatestUserRowElement(
  listEl: HTMLElement,
  rows: readonly ConversationMessageInsertRowMeta[],
): HTMLElement | null {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i]!;
    if (row.kind !== "message" || row.role !== "user") continue;
    const el = listEl.querySelector<HTMLElement>(
      `:scope > [data-row-key="${CSS.escape(row.key)}"]`,
    );
    if (el) return el;
  }
  return null;
}

/**
 * Geometry-driven FLIP boundary for mid-list assistant reply insertions.
 *
 * Captures live pre-commit visual geometry via `getSnapshotBeforeUpdate` only
 * when a new assistant reply inserts strictly before an already-rendered row
 * (e.g., consecutive user prompts Q1/Q2 where Q1's reply arrives between them).
 * Animates via composited WAAPI `translate`, `clip-path`, and `opacity` with
 * zero DOM height thrashing and zero interference with virtualizer/scroll state.
 */
export class ConversationMessagesInsertFlipBoundary extends Component<ConversationMessagesInsertFlipBoundaryProps> {
  private activeAnimations: Animation[] = [];
  private activeNodes: HTMLElement[] = [];
  private activeMotionRoot: HTMLElement | null = null;
  private batchId = 0;

  private cleanupActive(): void {
    for (const anim of this.activeAnimations) {
      try {
        anim.cancel();
      } catch {
        // Ignore already-finished animations.
      }
    }
    this.activeAnimations = [];

    for (const node of this.activeNodes) {
      delete node.dataset.chatInsertMotion;
    }
    this.activeNodes = [];

    if (this.activeMotionRoot) {
      delete this.activeMotionRoot.dataset.chatInsertMotionActive;
      this.activeMotionRoot = null;
    }
  }

  override componentWillUnmount(): void {
    this.batchId += 1;
    this.cleanupActive();
  }

  override getSnapshotBeforeUpdate(
    prevProps: ConversationMessagesInsertFlipBoundaryProps,
  ): ConversationMessagesInsertSnapshot | null {
    if (!this.props.visible || !prevProps.visible) return null;
    if (!this.props.baselineReady || !prevProps.baselineReady) return null;
    if (prevProps.threadId !== this.props.threadId) return null;
    if (prevProps.expansionKey !== this.props.expansionKey) return null;
    if (prevProps.rows === this.props.rows) return null;
    if (prefersReducedMotion()) return null;

    // Pure tail appends (including normal user sends handled by sendPush)
    // short-circuit inside detectMidThreadInsert before any DOM measurement.
    const detected = detectMidThreadInsert(prevProps.rows, this.props.rows);
    if (!detected) return null;

    const listEl = this.props.listRef.current;
    const viewport = this.props.getViewport();
    if (
      !listEl ||
      !viewport ||
      viewport.clientHeight <= 0 ||
      isProgrammaticRevealActive(viewport)
    ) {
      return null;
    }

    const viewportRect = viewport.getBoundingClientRect();
    const rowSnapshots = new Map<string, RowRectSnapshot>();

    const rowNodes = listEl.querySelectorAll<HTMLElement>(":scope > [data-row-key]");
    for (const rowEl of rowNodes) {
      const key = rowEl.dataset.rowKey;
      if (!key) continue;
      const rowRect = rowEl.getBoundingClientRect();
      if (rowRect.height <= 0 && rowRect.width <= 0) continue;
      const anchorRect = visualAnchorElement(rowEl).getBoundingClientRect();
      rowSnapshots.set(key, {
        visualTop: anchorRect.top - viewportRect.top,
        height: rowRect.height,
      });
    }

    if (rowSnapshots.size === 0) return null;

    const messagesRoot = listEl.parentElement;
    const activitySlot = messagesRoot?.querySelector<HTMLElement>(":scope > .chat-activity-slot");
    let activitySlotTop: number | null = null;
    let activitySlotHeight = 0;
    if (activitySlot) {
      const slotRect = activitySlot.getBoundingClientRect();
      if (slotRect.height > 0) {
        activitySlotTop = slotRect.top - viewportRect.top;
        activitySlotHeight = slotRect.height;
      }
    }

    return {
      detected,
      rowSnapshots,
      activitySlotTop,
      activitySlotHeight,
    };
  }

  override componentDidUpdate(
    prevProps: ConversationMessagesInsertFlipBoundaryProps,
    _prevState: Readonly<Record<string, never>>,
    snapshot: ConversationMessagesInsertSnapshot | null,
  ): void {
    if (
      prevProps.threadId !== this.props.threadId ||
      !this.props.visible ||
      prefersReducedMotion()
    ) {
      this.batchId += 1;
      this.cleanupActive();
      return;
    }

    if (!snapshot) return;

    const listEl = this.props.listRef.current;
    const viewport = this.props.getViewport();
    if (
      !listEl ||
      !viewport ||
      viewport.clientHeight <= 0 ||
      isProgrammaticRevealActive(viewport)
    ) {
      this.batchId += 1;
      this.cleanupActive();
      return;
    }

    // Cancel any prior mid-flight animations before reading settled geometry;
    // `snapshot` already captured their live pre-commit visual coordinates.
    this.batchId += 1;
    const currentBatch = this.batchId;
    this.cleanupActive();

    // Delegate following-mode target convergence to the scroll controller so
    // newest-run top-anchoring, bottom-pinning, and user gestures are respected
    // before measuring FLIP deltas. Resolve the latest user row directly from
    // the committed list DOM so convergence never sees a detached parent handle.
    if (this.props.followEndMode === "following") {
      if (this.props.convergeFollowingScroll) {
        const latestUserRowEl = resolveLatestUserRowElement(listEl, this.props.rows);
        this.props.convergeFollowingScroll(latestUserRowEl);
      } else {
        const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
        if (Math.abs(viewport.scrollTop - maxScrollTop) > 0.5) {
          viewport.scrollTop = maxScrollTop;
          this.props.syncProgrammaticScroll?.(viewport);
        }
      }
    }

    const { detected, rowSnapshots, activitySlotTop, activitySlotHeight } =
      snapshot;
    const viewportRect = viewport.getBoundingClientRect();
    const viewHeight = viewport.clientHeight;
    const isNearViewport = (vpTop: number, height: number) =>
      vpTop + height >= -VIEWPORT_BUFFER_PX && vpTop <= viewHeight + VIEWPORT_BUFFER_PX;

    const currentRowEls = new Map<string, HTMLElement>();
    for (const rowEl of listEl.querySelectorAll<HTMLElement>(":scope > [data-row-key]")) {
      const key = rowEl.dataset.rowKey;
      if (key) currentRowEls.set(key, rowEl);
    }

    const rowIndexByKey = new Map<string, number>();
    this.props.rows.forEach((row, index) => {
      rowIndexByKey.set(row.key, index);
    });

    interface PendingRowMove {
      readonly el: HTMLElement;
      readonly deltaY: number;
    }

    const pendingRowMoves: PendingRowMove[] = [];
    const shiftByIndex = new Map<number, number>();
    let maxDisplacement = 0;

    for (const [key, rowEl] of currentRowEls) {
      if (detected.insertedRowKeys.has(key)) continue;
      const prev = rowSnapshots.get(key);
      if (!prev) continue;
      const rowRect = rowEl.getBoundingClientRect();
      if (rowRect.height <= 0 && rowRect.width <= 0) continue;
      const nextVisualTop = visualAnchorElement(rowEl).getBoundingClientRect().top - viewportRect.top;
      const deltaY = prev.visualTop - nextVisualTop;
      const idx = rowIndexByKey.get(key);
      if (idx !== undefined) {
        shiftByIndex.set(idx, Math.abs(deltaY) >= MIN_DELTA_PX ? deltaY : 0);
      }
      if (Math.abs(deltaY) < MIN_DELTA_PX) continue;
      if (!isNearViewport(nextVisualTop, rowRect.height) && !isNearViewport(prev.visualTop, prev.height)) {
        continue;
      }
      pendingRowMoves.push({ el: rowEl, deltaY });
      if (Math.abs(deltaY) > maxDisplacement) {
        maxDisplacement = Math.abs(deltaY);
      }
    }

    const resolveAboveShift = (insertIndex: number): number => {
      for (let j = insertIndex - 1; j >= 0; j -= 1) {
        const shift = shiftByIndex.get(j);
        if (shift !== undefined) return shift;
      }
      return 0;
    };

    const messagesRoot = listEl.parentElement;
    const activitySlot = messagesRoot?.querySelector<HTMLElement>(":scope > .chat-activity-slot");
    let activitySlotMove: PendingRowMove | null = null;
    if (activitySlot && activitySlotTop !== null) {
      const slotRect = activitySlot.getBoundingClientRect();
      const nextTop = slotRect.top - viewportRect.top;
      const deltaY = activitySlotTop - nextTop;
      if (
        Math.abs(deltaY) >= MIN_DELTA_PX &&
        (isNearViewport(nextTop, slotRect.height) ||
          isNearViewport(activitySlotTop, activitySlotHeight))
      ) {
        activitySlotMove = { el: activitySlot, deltaY };
        if (Math.abs(deltaY) > maxDisplacement) {
          maxDisplacement = Math.abs(deltaY);
        }
      }
    }

    // Also include inserted row heights when sizing duration (even if all
    // movement was absorbed upward in bottom-following mode).
    for (const key of detected.insertedRowKeys) {
      const rowEl = currentRowEls.get(key);
      if (!rowEl) continue;
      const rect = rowEl.getBoundingClientRect();
      if (rect.height > maxDisplacement) maxDisplacement = rect.height;
    }
    for (const attId of detected.insertedAttachmentIds) {
      const attEl = listEl.querySelector<HTMLElement>(
        `[data-chat-attachment="${CSS.escape(attId)}"]`,
      );
      if (!attEl) continue;
      const rect = attEl.getBoundingClientRect();
      if (rect.height > maxDisplacement) maxDisplacement = rect.height;
    }

    const duration = insertDurationMs(maxDisplacement);
    const fadeDuration = Math.max(180, duration - 10);
    const launched: Animation[] = [];
    const trackedNodes: HTMLElement[] = [];

    const markMotionNode = (el: HTMLElement, mode: "move" | "reveal") => {
      el.dataset.chatInsertMotion = mode;
      trackedNodes.push(el);
    };

    for (const move of pendingRowMoves) {
      if (typeof move.el.animate !== "function") continue;
      markMotionNode(move.el, "move");
      launched.push(
        move.el.animate(
          [{ translate: `0 ${move.deltaY}px` }, { translate: "0 0px" }],
          { duration, easing: INSERT_EASING, fill: "none" },
        ),
      );
    }

    if (activitySlotMove && typeof activitySlotMove.el.animate === "function") {
      markMotionNode(activitySlotMove.el, "move");
      launched.push(
        activitySlotMove.el.animate(
          [
            { translate: `0 ${activitySlotMove.deltaY}px` },
            { translate: "0 0px" },
          ],
          { duration, easing: INSERT_EASING, fill: "none" },
        ),
      );
    }

    for (const key of detected.insertedRowKeys) {
      const rowEl = currentRowEls.get(key);
      if (!rowEl || typeof rowEl.animate !== "function") continue;
      const rect = rowEl.getBoundingClientRect();
      const vpTop = rect.top - viewportRect.top;
      if (rect.height <= 0 || !isNearViewport(vpTop, rect.height)) continue;

      const idx = rowIndexByKey.get(key) ?? detected.firstInsertIndex;
      const aboveShift = resolveAboveShift(idx);
      markMotionNode(rowEl, "reveal");
      launched.push(
        rowEl.animate(
          [
            {
              translate: `0 ${aboveShift}px`,
              clipPath: "inset(0px -32px 100% -32px)",
            },
            {
              translate: "0 0px",
              clipPath: "inset(0px -32px 0% -32px)",
            },
          ],
          { duration, easing: INSERT_EASING, fill: "none" },
        ),
      );

      const innerEl =
        rowEl.querySelector<HTMLElement>(":scope > .chat-row") ??
        (rowEl.firstElementChild instanceof HTMLElement ? rowEl.firstElementChild : null);
      if (innerEl && typeof innerEl.animate === "function") {
        launched.push(
          innerEl.animate(
            [
              { opacity: 0, transform: "translate3d(0, -6px, 0)" },
              { opacity: 1, transform: "translate3d(0, 0, 0)" },
            ],
            {
              duration: fadeDuration,
              delay: 15,
              easing: INSERT_EASING,
              fill: "backwards",
            },
          ),
        );
      }
    }

    for (const attId of detected.insertedAttachmentIds) {
      const attEl = listEl.querySelector<HTMLElement>(
        `[data-chat-attachment="${CSS.escape(attId)}"]`,
      );
      if (!attEl || typeof attEl.animate !== "function") continue;
      const rect = attEl.getBoundingClientRect();
      const vpTop = rect.top - viewportRect.top;
      if (rect.height <= 0 || !isNearViewport(vpTop, rect.height)) continue;

      markMotionNode(attEl, "reveal");
      launched.push(
        attEl.animate(
          [
            { clipPath: "inset(0px -32px 100% -32px)" },
            { clipPath: "inset(0px -32px 0% -32px)" },
          ],
          { duration, easing: INSERT_EASING, fill: "none" },
        ),
      );

      const innerEl =
        attEl.firstElementChild instanceof HTMLElement ? attEl.firstElementChild : attEl;
      if (typeof innerEl.animate === "function") {
        launched.push(
          innerEl.animate(
            [
              { opacity: 0, transform: "translate3d(0, -6px, 0)" },
              { opacity: 1, transform: "translate3d(0, 0, 0)" },
            ],
            {
              duration: fadeDuration,
              delay: 15,
              easing: INSERT_EASING,
              fill: "backwards",
            },
          ),
        );
      }
    }

    if (launched.length === 0) {
      for (const node of trackedNodes) delete node.dataset.chatInsertMotion;
      return;
    }

    this.activeAnimations = launched;
    this.activeNodes = trackedNodes;
    const motionRoot = listEl.parentElement;
    if (motionRoot) {
      motionRoot.dataset.chatInsertMotionActive = "true";
      this.activeMotionRoot = motionRoot;
    }

    void Promise.allSettled(launched.map((anim) => anim.finished)).then(() => {
      if (this.batchId !== currentBatch) return;
      this.cleanupActive();
    });
  }

  override render(): ReactNode {
    return this.props.children;
  }
}
