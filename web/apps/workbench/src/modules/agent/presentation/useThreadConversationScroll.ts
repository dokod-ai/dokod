import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { ConversationScrollRestoreHandle } from "../../../shared/chat/ConversationMessages";
import { isElementInHiddenPane } from "../../../shared/chat/ChatLayout";
import { usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import {
  isProgrammaticLayoutScroll,
  registerLayoutScrollParticipant,
  yieldProgrammaticLayoutScroll,
} from "../../../shared/chat/layoutScrollLock";
import { isProgrammaticRevealActive } from "../../../shared/chat/revealScrollMotion";
import {
  canNestedScrollableConsume,
  isEditableTarget,
  isInteractiveSpaceTarget,
  scrollDirectionFromEvent,
} from "../../../shared/chat/scrollGestureIntent";
import type { ThreadService } from "../contract";
import type { PendingInput } from "../domain/models";
import {
  SEND_PUSH_EASING,
  computeSendPushDurationMs,
} from "../../../shared/chat/sendMotion";
import {
  captureViewportScrollAnchor,
  computeAnchorAlignedScrollTop,
  threadScrollStore,
  type PersistedThreadScrollState,
  type ThreadScrollStateInput,
} from "../../../shared/chat/threadScrollStorage";
import { computeEffectiveViewportRect } from "../../../shared/chat/unreadAssistantReplyState";
import { noteReaderScroll, readChatDockRect } from "../../../shared/chat/useUnreadAssistantReplyShimmer";
import {
  BOTTOM_AT_END_TOLERANCE_PX,
  createFrameCoalescer,
  normalizeWheelDeltaPx,
  resolveIsAtLiveBottom,
  resolveScrolledPastScreen,
  shouldTrackFollowingUserAnchor,
} from "../domain/scrollHotPath";

// Enter history beyond small wheel jitter. Re-enter the live tail at the usual bottom tolerance.

export type ThreadConversationFollowEndMode = "following" | "detached";
export type ThreadConversationFollowTarget = "newest-run" | "bottom";

export interface ThreadConversationLiveScrollState {
  readonly mode: ThreadConversationFollowEndMode;
  readonly isAtLiveBottom: boolean;
  readonly isChasing: boolean;
  readonly isSmoothJumping: boolean;
  readonly isTopAnchored: boolean;
  readonly isUserInteracting: boolean;
  readonly hasLaterRows: boolean;
  readonly scrolledPastScreen: boolean;
}

type FollowEndEvent =
  | "user-scrolled-away"
  | "user-reached-end"
  | "prompt-submitted";

export interface UseThreadConversationScrollOptions {
  /**
   * Names a part of the Thread shown in place of the whole conversation, such as one Matter.
   * It opens at its newest message each time, and the conversation keeps its own position meanwhile.
   */
  readonly partKey?: string;
  readonly restoreHandleRef?: RefObject<ConversationScrollRestoreHandle | null>;
  /** Changes when rendered messages/replies change so a pending unaligned restore can retry. */
  readonly contentRevision?: string;
  /** Suppresses restoring a previously saved position (e.g. explicit locate-in-chat or URL hash jump). */
  readonly suppressScrollRestore?: boolean;
  /** Keep the live scroll handlers while the covering pane fades out. */
  readonly deferScrollRestore?: boolean;
  /**
   * "newest-run" (Router): follows bottom while the active run fits in the viewport,
   * then locks cleanly at the top of the latest user message when a long reply exceeds
   * one screen so the beginning of the reply is never pulled out of view.
   * "bottom" (Task detail): always follows the live bottom of the transcript.
   */
  readonly followTarget?: ThreadConversationFollowTarget;
  /**
   * True once the transcript has settled on an authoritative, caught-up server
   * baseline (false while displaying disk cache or awaiting keep-alive resume
   * catch-up). While false, alignments stay instantaneous and do not consume
   * the initial-sync gate so the authoritative handover also snaps cleanly.
   * Defaults to true when omitted.
   */
  readonly baselineAuthoritative?: boolean;
  /**
   * Monotonic counter incremented whenever a server baseline or reconnect/resume
   * catch-up settles (`liveSynced: false -> true`). Ensures fast catch-up handovers
   * still trigger an instant snap even if React coalesces the intermediate `false` state.
   */
  readonly baselineRevision?: number;
  /** IDs of explicitly queued inputs (stay stationary when user is detached reading history). */
  readonly pendingQueueInputKey?: string;
  /** IDs of normal pending inputs that should settle without the upward send-push animation (e.g. inline choice pills). */
  readonly pendingNoPushInputKey?: string;
  /** IDs of normal inputs whose bubble is still being sent (`resolveInFlightInputKey`). */
  readonly inFlightInputKey?: string;
  /** Monotonic counter bumped when a user write exits `historyFocus` so scroll snaps back to the live tail. */
  readonly liveTailSnapRevision?: number;
  /** Called when the reader initiates a real conversation scroll gesture (wheel, scroll key, touch drag, scrollbar drag). */
  readonly onUserScrollIntent?: () => void;
}

export function shouldTriggerSendGpuPush(
  addedIds: readonly string[],
  pendingNoPushInputKey = "",
): boolean {
  if (addedIds.length === 0) return false;
  if (!pendingNoPushInputKey) return true;
  const noPushIds = new Set(pendingNoPushInputKey.split("\u0000"));
  return addedIds.some((id) => !noPushIds.has(id));
}

/** An accepted input is delivered; a failed one is kept in the queue to edit, not as a bubble. */
export function resolveInFlightInputKey(
  inputs: readonly Pick<PendingInput, "id" | "status" | "deliveryMode" | "steerRunId">[],
): string {
  return inputs
    .filter(
      (input) =>
        input.status !== "accepted" &&
        input.status !== "failed" &&
        (input.deliveryMode === "auto" || Boolean(input.steerRunId)),
    )
    .map((input) => input.id)
    .join("\u0000");
}

const SENT_FEEDBACK_MS = 2600;
const PERSIST_THROTTLE_MS = 150;
const RESTORE_QUIET_MS = 900;
const RESTORE_MAX_STABILIZE_MS = 2500;
const MAX_RESTORE_PASSES = 4;
const NEWEST_RUN_TOP_INSET_PX = 24;
const USER_DOWNWARD_SCROLL_INTENT_TTL_MS = 600;
const CHASE_RATE_PER_SECOND = 22;
const CHASE_SNAP_SHARE = 3;
const CHASE_MAX_FRAMES = 180;

function messageFitsAtLiveBottom(
  viewport: HTMLElement,
  row: HTMLElement,
  hasLaterRows: boolean,
): boolean {
  if (hasLaterRows || viewport.clientHeight <= 0) return false;
  const viewportRect = viewport.getBoundingClientRect();
  if (!Number.isFinite(viewportRect.height) || viewportRect.height <= 0) return false;
  const rowRect = row.getBoundingClientRect();
  if (!Number.isFinite(rowRect.height) || rowRect.height <= 0) return false;
  const effective = computeEffectiveViewportRect(viewportRect, readChatDockRect(viewport));
  if (effective.height <= 0) return false;
  const divider = row.parentElement?.querySelector<HTMLElement>(":scope > .chat-unread-divider");
  const dividerRect = divider?.getBoundingClientRect();
  const startTop =
    dividerRect && Number.isFinite(dividerRect.height) && dividerRect.height > 0
      ? Math.min(dividerRect.top, rowRect.top)
      : rowRect.top;
  const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
  const deltaToBottom = maxScrollTop - viewport.scrollTop;
  const startTopAtBottom = startTop - deltaToBottom;
  const rowBottomAtBottom = rowRect.bottom - deltaToBottom;
  return (
    startTopAtBottom >= effective.top - 1 &&
    rowBottomAtBottom <= effective.bottom + 1
  );
}

function reduceFollowEndMode(
  current: ThreadConversationFollowEndMode,
  event: FollowEndEvent,
): ThreadConversationFollowEndMode {
  switch (event) {
    case "user-scrolled-away":
      return "detached";
    case "user-reached-end":
    case "prompt-submitted":
      return "following";
    default:
      return current;
  }
}

function prefersReducedScrollMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches)
  );
}

function alignAnchorDirectlyInViewport(
  viewport: HTMLElement,
  anchorMessageId: string,
  anchorOffset: number,
): boolean {
  if (viewport.clientHeight <= 0) return false;
  const selector = `[data-chat-message="${CSS.escape(anchorMessageId)}"]`;
  const mounted = viewport.querySelector<HTMLElement>(selector);
  if (!mounted) return false;
  const { target, drift } = computeAnchorAlignedScrollTop({
    viewportTop: viewport.getBoundingClientRect().top,
    anchorTop: mounted.getBoundingClientRect().top,
    desiredOffset: anchorOffset,
    currentScrollTop: viewport.scrollTop,
    maxScrollTop: viewport.scrollHeight - viewport.clientHeight,
  });
  if (Math.abs(drift) > 0.5 && Math.abs(target - viewport.scrollTop) > 0.5) {
    viewport.scrollTop = target;
  }
  return true;
}

interface BottomChaseState {
  pos: number;
  seen: number;
  frames: number;
  lastTime: number | null;
  rafId: number;
}

export function createConversationScrollHost(port: {
  getViewport(): HTMLElement | null;
  getContent(): HTMLElement | null;
  isVisible(): boolean;
  isBaselineAuthoritative?(): boolean;
  isDetachedOverride?(): boolean;
  isProgrammaticRevealActive?(): boolean;
  getFollowTarget(): ThreadConversationFollowTarget;
  hasLaterRows(): boolean;
  getLatestUserMessageElement(): HTMLElement | null;
  modeChanged(mode: ThreadConversationFollowEndMode): void;
  onGeometryUpdated?(viewport: HTMLElement): void;
  onUserDownwardScroll?(event: { readonly reachedLiveBottom: boolean }): void;
  now?(): number;
  initialMode?: ThreadConversationFollowEndMode;
}) {
  const readNow = port.now ?? Date.now;
  const isRevealActive = (): boolean =>
    port.isProgrammaticRevealActive
      ? port.isProgrammaticRevealActive()
      : isProgrammaticRevealActive(port.getViewport());
  let mode: ThreadConversationFollowEndMode = port.initialMode ?? "following";
  // When opening a settled thread in "newest-run" mode, land at the real live
  // bottom; sending a new prompt unpins bottomPinned so the new run uses
  // progressive top-anchoring.
  let bottomPinned = true;
  let ready = false;
  let baselineAuthoritative = port.isBaselineAuthoritative?.() ?? true;
  // First visible alignment after mount, thread switch, loading->ready,
  // disk-cache->authoritative handover, or hidden->visible tab return must
  // always position instantaneously; live arrivals after settling reuse the
  // gentle rAF chase controller.
  let needsInstantSync = true;
  let frame: number | null = null;
  let dirtyAfterFrame = false;
  let pointerActive = false;
  let touchActive = false;
  let touchStartScrollTop: number | null = null;
  let touchStartMaxScrollTop: number | null = null;
  let smoothJumping = false;
  let smoothJumpTimer: number | null = null;
  let chase: BottomChaseState | null = null;
  let previousOffset: number | null = null;
  let previousMaxScrollTop: number | null = null;
  let lastLayoutAlignedGeometry: {
    readonly scrollTop: number;
    readonly maxScrollTop: number;
  } | null = null;
  let direction: "away" | "toward-end" | null = null;
  let downwardIntentUntilMs = Number.NEGATIVE_INFINITY;
  let previousFollowingUserEl: HTMLElement | null = null;
  let previousFollowingUserDocTop: number | null = null;
  let previousFollowingUserVisualTop: number | null = null;
  let sendPushAnimation: Animation | null = null;
  let sendPushContent: HTMLElement | null = null;
  let sendPushFlow: HTMLElement | null = null;

  const readActiveSendPushOffsetY = (): number => {
    if (
      !sendPushAnimation ||
      !sendPushFlow ||
      typeof DOMMatrixReadOnly === "undefined"
    ) {
      return 0;
    }
    const raw = window.getComputedStyle(sendPushFlow).transform;
    if (!raw || raw === "none") return 0;
    const parsed = new DOMMatrixReadOnly(raw).m42;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  };

  const cancelSendPush = () => {
    const anim = sendPushAnimation;
    const content = sendPushContent;
    sendPushAnimation = null;
    sendPushContent = null;
    sendPushFlow = null;
    if (anim) {
      anim.onfinish = null;
      anim.oncancel = null;
      try {
        anim.cancel();
      } catch {
        // Ignore if the element was detached before cancel.
      }
    }
    if (content) {
      delete content.dataset.sendPush;
    }
  };

  const clearFollowingUserAnchor = () => {
    previousFollowingUserEl = null;
    previousFollowingUserDocTop = null;
    previousFollowingUserVisualTop = null;
  };

  const resolveLatestUserEl = (
    overrideEl?: HTMLElement | null,
  ): HTMLElement | null => {
    if (overrideEl && overrideEl.isConnected) return overrideEl;
    const el = port.getLatestUserMessageElement();
    return el && el.isConnected ? el : null;
  };

  const readActiveRowEnterOffsetY = (el: HTMLElement): number => {
    if (
      (!el.dataset?.chatTailEnter && !el.dataset?.hydratedTailEnter) ||
      typeof DOMMatrixReadOnly === "undefined" ||
      typeof window === "undefined"
    ) {
      return 0;
    }
    const raw = window.getComputedStyle(el).transform;
    if (!raw || raw === "none") return 0;
    const parsed = new DOMMatrixReadOnly(raw).m42;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  };

  const measureUserAnchor = (
    viewport: HTMLElement,
    userEl: HTMLElement | null,
  ): { readonly visualTop: number; readonly docTop: number } | null => {
    if (!userEl || !userEl.isConnected) return null;
    const vpRect = viewport.getBoundingClientRect();
    const userRect = userEl.getBoundingClientRect();
    if (vpRect.height <= 0 || userRect.height <= 0) return null;
    const visualTop =
      userRect.top -
      readActiveSendPushOffsetY() -
      readActiveRowEnterOffsetY(userEl) -
      vpRect.top;
    return { visualTop, docTop: visualTop + viewport.scrollTop };
  };

  const recordFollowingUserAnchor = (
    viewport: HTMLElement,
    overrideEl?: HTMLElement | null,
    premeasured?: {
      readonly userEl: HTMLElement | null;
      readonly docTop: number | null;
    },
  ) => {
    if (
      !shouldTrackFollowingUserAnchor({
        mode,
        bottomPinned,
        followTarget: port.getFollowTarget(),
      })
    ) {
      clearFollowingUserAnchor();
      return;
    }
    if (premeasured) {
      if (!premeasured.userEl || premeasured.docTop === null) {
        clearFollowingUserAnchor();
        return;
      }
      previousFollowingUserEl = premeasured.userEl;
      previousFollowingUserDocTop = premeasured.docTop;
      previousFollowingUserVisualTop = premeasured.docTop - viewport.scrollTop;
      return;
    }
    const userEl = resolveLatestUserEl(overrideEl);
    const measured = measureUserAnchor(viewport, userEl);
    if (!userEl || !measured) {
      clearFollowingUserAnchor();
      return;
    }
    previousFollowingUserEl = userEl;
    previousFollowingUserDocTop = measured.docTop;
    previousFollowingUserVisualTop = measured.visualTop;
  };

  // Keep anchor capture synchronous when tracking newest-run follow mode:
  // deferring into rAF races with above-fold auto-collapse before ResizeObserver
  // runs, overwriting the pre-collapse baseline and breaking shrink compensation.
  const syncFollowingUserAnchor = (clampedByShrink = false) => {
    if (
      !shouldTrackFollowingUserAnchor({
        mode,
        bottomPinned,
        followTarget: port.getFollowTarget(),
        clampedByShrink,
      })
    ) {
      if (!clampedByShrink) clearFollowingUserAnchor();
      return;
    }
    const viewport = port.getViewport();
    if (viewport) recordFollowingUserAnchor(viewport);
  };

  const compensateNewestRunAboveShrink = (
    viewport: HTMLElement,
    overrideEl?: HTMLElement | null,
    premeasured?: {
      readonly userEl: HTMLElement | null;
      readonly docTop: number | null;
      readonly visualTop: number | null;
    },
  ): boolean => {
    if (
      mode !== "following" ||
      bottomPinned ||
      port.getFollowTarget() !== "newest-run" ||
      !previousFollowingUserEl ||
      previousFollowingUserDocTop === null ||
      previousFollowingUserVisualTop === null
    ) {
      return false;
    }
    const userEl = premeasured ? premeasured.userEl : resolveLatestUserEl(overrideEl);
    if (!userEl || userEl !== previousFollowingUserEl) {
      return false;
    }
    const measured = premeasured
      ? premeasured.docTop !== null && premeasured.visualTop !== null
        ? { docTop: premeasured.docTop, visualTop: premeasured.visualTop }
        : null
      : measureUserAnchor(viewport, userEl);
    if (!measured) return false;
    const docTopDelta = measured.docTop - previousFollowingUserDocTop;
    const visualDrift = measured.visualTop - previousFollowingUserVisualTop;
    if (docTopDelta >= -0.5 || visualDrift >= -0.5) {
      return false;
    }
    const maxScrollTop = Math.max(
      0,
      viewport.scrollHeight - viewport.clientHeight,
    );
    const nextTop = Math.max(
      0,
      Math.min(maxScrollTop, viewport.scrollTop + visualDrift),
    );
    if (Math.abs(nextTop - viewport.scrollTop) <= 0.5) {
      return false;
    }
    haltChase();
    viewport.scrollTop = nextTop;
    return true;
  };

  const haltChase = () => {
    if (!chase) return;
    window.cancelAnimationFrame(chase.rafId);
    chase = null;
  };

  const clearSmoothJump = () => {
    cancelSendPush();
    haltChase();
    smoothJumping = false;
    if (smoothJumpTimer !== null) {
      window.clearTimeout(smoothJumpTimer);
      smoothJumpTimer = null;
    }
  };

  const cancelFrame = () => {
    if (frame !== null) window.cancelAnimationFrame(frame);
    frame = null;
    dirtyAfterFrame = false;
  };

  const resolveFollowingTargetWithAnchor = (
    viewport: HTMLElement,
    latestUserElOverride?: HTMLElement | null,
  ): {
    readonly target: number;
    readonly maxScrollTop: number;
    readonly userEl: HTMLElement | null;
    readonly docTop: number | null;
    readonly visualTop: number | null;
  } => {
    const maxScrollTop = Math.max(
      0,
      viewport.scrollHeight - viewport.clientHeight,
    );
    if (port.getFollowTarget() === "bottom" || bottomPinned) {
      return { target: maxScrollTop, maxScrollTop, userEl: null, docTop: null, visualTop: null };
    }
    const userEl = resolveLatestUserEl(latestUserElOverride);
    if (!userEl) {
      return { target: maxScrollTop, maxScrollTop, userEl: null, docTop: null, visualTop: null };
    }
    const measured = measureUserAnchor(viewport, userEl);
    if (!measured) {
      return { target: maxScrollTop, maxScrollTop, userEl, docTop: null, visualTop: null };
    }
    const topTarget = Math.max(
      0,
      Math.round(measured.docTop - NEWEST_RUN_TOP_INSET_PX),
    );
    return {
      target: Math.min(topTarget, maxScrollTop),
      maxScrollTop,
      userEl,
      docTop: measured.docTop,
      visualTop: measured.visualTop,
    };
  };

  const resolveFollowingTarget = (
    viewport: HTMLElement,
    latestUserElOverride?: HTMLElement | null,
  ): number => resolveFollowingTargetWithAnchor(viewport, latestUserElOverride).target;

  const isTopAnchoredInNewestRun = (viewport: HTMLElement): boolean => {
    if (mode !== "following" || bottomPinned || port.getFollowTarget() !== "newest-run") {
      return false;
    }
    const maxScrollTop = Math.max(
      0,
      viewport.scrollHeight - viewport.clientHeight,
    );
    const target = resolveFollowingTarget(viewport);
    return target < maxScrollTop - 2;
  };

  const startChase = (viewport: HTMLElement) => {
    if (chase) {
      chase.frames = 0;
      port.onGeometryUpdated?.(viewport);
      return;
    }
    const state: BottomChaseState = {
      pos: viewport.scrollTop,
      seen: viewport.scrollTop,
      frames: 0,
      lastTime: null,
      rafId: 0,
    };
    const step = (ts: number) => {
      if (chase !== state) return;
      const activeViewport = port.getViewport();
      if (
        !activeViewport ||
        activeViewport.clientHeight <= 0 ||
        !ready ||
        !port.isVisible() ||
        mode !== "following" ||
        pointerActive ||
        touchActive ||
        smoothJumping ||
        isRevealActive()
      ) {
        chase = null;
        if (activeViewport) port.onGeometryUpdated?.(activeViewport);
        return;
      }
      const maxScrollTop = Math.max(
        0,
        activeViewport.scrollHeight - activeViewport.clientHeight,
      );
      const clampedByShrink =
        previousMaxScrollTop !== null &&
        maxScrollTop < previousMaxScrollTop - 1 &&
        activeViewport.scrollTop >= maxScrollTop - BOTTOM_AT_END_TOLERANCE_PX &&
        activeViewport.scrollTop <= state.seen + 0.5;
      // Abort immediately if anything outside the chase moved scrollTop
      // (even a tiny upward scroll, trackpad inertia, scrollbar drag, or jump).
      if (
        (!clampedByShrink && activeViewport.scrollTop < state.seen - 0.5) ||
        Math.abs(activeViewport.scrollTop - state.seen) > 1.5
      ) {
        chase = null;
        port.onGeometryUpdated?.(activeViewport);
        return;
      }
      const target = resolveFollowingTarget(activeViewport);
      const remaining = target - state.pos;
      if (
        remaining <= 0.5 ||
        state.frames >= CHASE_MAX_FRAMES ||
        prefersReducedScrollMotion()
      ) {
        if (
          Math.abs(activeViewport.scrollTop - target) > 0.5 &&
          (remaining > 0 || activeViewport.scrollTop > target + 0.5)
        ) {
          activeViewport.scrollTop = target;
        }
        previousOffset = activeViewport.scrollTop;
        previousMaxScrollTop = maxScrollTop;
        chase = null;
        recordFollowingUserAnchor(activeViewport);
        port.onGeometryUpdated?.(activeViewport);
        return;
      }
      const hasValidTs = typeof ts === "number" && Number.isFinite(ts);
      const dt =
        !hasValidTs || state.lastTime === null
          ? 1 / 60
          : Math.min(0.05, Math.max(0.001, (ts - state.lastTime) / 1000));
      state.lastTime = hasValidTs ? ts : null;
      state.frames += 1;
      const dpr =
        typeof window !== "undefined" && window.devicePixelRatio > 0
          ? window.devicePixelRatio
          : 1;
      const minStep = 1 / dpr;
      const stepPx = Math.max(
        minStep,
        remaining * (1 - Math.exp(-CHASE_RATE_PER_SECOND * dt)),
      );
      const nextPos = Math.min(target, state.pos + stepPx);
      const landed = target - nextPos <= 0.5;
      state.pos = landed ? target : nextPos;
      activeViewport.scrollTop = state.pos;
      state.seen = activeViewport.scrollTop;
      previousOffset = activeViewport.scrollTop;
      previousMaxScrollTop = maxScrollTop;
      if (landed) {
        chase = null;
        recordFollowingUserAnchor(activeViewport);
        port.onGeometryUpdated?.(activeViewport);
        return;
      }
      port.onGeometryUpdated?.(activeViewport);
      state.rafId = window.requestAnimationFrame(step);
    };
    chase = state;
    port.onGeometryUpdated?.(viewport);
    state.rafId = window.requestAnimationFrame(step);
  };

  const syncEndNow = (options?: {
    readonly smooth?: boolean;
    readonly maxSnapRatio?: number;
    readonly skipGeometryCallback?: boolean;
  }) => {
    const viewport = port.getViewport();
    if (
      !viewport ||
      viewport.clientHeight <= 0 ||
      !ready ||
      !port.isVisible() ||
      mode !== "following" ||
      pointerActive ||
      touchActive ||
      smoothJumping ||
      isRevealActive()
    ) {
      return;
    }
    const resolved = resolveFollowingTargetWithAnchor(viewport);
    const { target, maxScrollTop } = resolved;
    const gap = target - viewport.scrollTop;

    if (gap <= 0.5) {
      if (baselineAuthoritative) needsInstantSync = false;
      lastLayoutAlignedGeometry = null;
      haltChase();
      // Never pull the viewport upward on manual scroll when top-anchored in
      // newest-run mode; only land when bottom-pinned or compensate when
      // above-fold content shrinks (e.g. deferred reply auto-collapse).
      if (gap < -0.5 && (port.getFollowTarget() === "bottom" || bottomPinned)) {
        viewport.scrollTop = target;
      } else {
        compensateNewestRunAboveShrink(viewport, undefined, resolved);
      }
      previousOffset = viewport.scrollTop;
      previousMaxScrollTop = maxScrollTop;
      recordFollowingUserAnchor(viewport, undefined, resolved);
      if (!options?.skipGeometryCallback) {
        port.onGeometryUpdated?.(viewport);
      }
      return;
    }

    const forceInstant =
      options?.smooth === false || needsInstantSync || !baselineAuthoritative;
    const allowSmooth =
      !forceInstant &&
      !prefersReducedScrollMotion() &&
      typeof window !== "undefined" &&
      typeof window.requestAnimationFrame === "function";
    const snapRatio = options?.maxSnapRatio ?? CHASE_SNAP_SHARE;
    const canContinueActiveChase = allowSmooth && chase !== null;

    if (
      canContinueActiveChase ||
      (allowSmooth && gap <= viewport.clientHeight * snapRatio)
    ) {
      needsInstantSync = false;
      startChase(viewport);
      return;
    }

    if (baselineAuthoritative) needsInstantSync = false;
    haltChase();
    lastLayoutAlignedGeometry = null;
    viewport.scrollTop = target;
    previousOffset = viewport.scrollTop;
    previousMaxScrollTop = maxScrollTop;
    recordFollowingUserAnchor(viewport, undefined, resolved);
    if (!options?.skipGeometryCallback) {
      port.onGeometryUpdated?.(viewport);
    }
  };

  const layoutChanged = (options?: { readonly smooth?: boolean }) => {
    if (
      !ready ||
      !port.isVisible() ||
      mode !== "following" ||
      pointerActive ||
      touchActive ||
      smoothJumping ||
      isRevealActive()
    ) {
      if (
        (pointerActive || touchActive) &&
        ready &&
        port.isVisible() &&
        mode === "following"
      ) {
        const vp = port.getViewport();
        if (vp) port.onGeometryUpdated?.(vp);
      }
      return;
    }
    const forceInstant = options?.smooth === false;
    if (forceInstant) {
      cancelFrame();
      syncEndNow({ smooth: false });
      return;
    }
    if (frame !== null) {
      dirtyAfterFrame = true;
      return;
    }
    syncEndNow();
    frame = window.requestAnimationFrame(() => {
      frame = null;
      if (dirtyAfterFrame) {
        dirtyAfterFrame = false;
        syncEndNow();
      }
    });
  };

  const syncFollowModeAttr = (nextMode: ThreadConversationFollowEndMode) => {
    const vp = port.getViewport();
    if (!vp) return;
    vp.dataset.followMode = nextMode;
  };

  const dispatch = (event: FollowEndEvent) => {
    const next = reduceFollowEndMode(mode, event);
    if (event === "user-reached-end") {
      bottomPinned = true;
      if (baselineAuthoritative) needsInstantSync = false;
    } else if (event === "user-scrolled-away") {
      bottomPinned = false;
    }
    if (next !== mode) {
      mode = next;
      syncFollowModeAttr(mode);
      port.modeChanged(mode);
    }
    if (mode === "detached") {
      clearSmoothJump();
      cancelFrame();
      clearFollowingUserAnchor();
      const vp = port.getViewport();
      if (vp) port.onGeometryUpdated?.(vp);
    } else {
      layoutChanged();
    }
  };

  const finishSmoothJump = () => {
    if (!smoothJumping) return;
    clearSmoothJump();
    if (mode === "following") layoutChanged();
  };

  return {
    getSnapshot: () => mode,
    isBottomPinned: () => bottomPinned,
    isUserInteracting: () => pointerActive || touchActive,
    isSmoothJumping: () => smoothJumping,
    isSendPushActive: () => sendPushAnimation !== null,
    isChasing: () => chase !== null,
    getPreviousDistanceFromBottom: () => {
      if (previousMaxScrollTop === null || previousOffset === null) return null;
      return Math.max(0, previousMaxScrollTop - previousOffset);
    },
    isTopAnchored: () => {
      const vp = port.getViewport();
      return vp ? isTopAnchoredInNewestRun(vp) : false;
    },
    layoutChanged,
    markHidden() {
      needsInstantSync = true;
      lastLayoutAlignedGeometry = null;
      cancelSendPush();
      haltChase();
      cancelFrame();
    },
    requestInstantSync() {
      if (mode !== "following") return;
      needsInstantSync = true;
      lastLayoutAlignedGeometry = null;
      haltChase();
      cancelFrame();
    },
    alignFollowingForLayoutResize(latestUserElOverride?: HTMLElement | null): boolean {
      const viewport = port.getViewport();
      if (
        !viewport ||
        viewport.clientHeight <= 0 ||
        !ready ||
        !port.isVisible() ||
        mode !== "following" ||
        pointerActive ||
        touchActive ||
        smoothJumping ||
        isRevealActive()
      ) {
        return false;
      }
      if (baselineAuthoritative) needsInstantSync = false;
      const resolved = resolveFollowingTargetWithAnchor(viewport, latestUserElOverride);
      const { target, maxScrollTop } = resolved;
      const moved = Math.abs(target - viewport.scrollTop) > 0.5;
      cancelFrame();
      if (moved) {
        cancelSendPush();
        haltChase();
        viewport.scrollTop = target;
      }
      previousOffset = viewport.scrollTop;
      previousMaxScrollTop = maxScrollTop;
      lastLayoutAlignedGeometry = {
        scrollTop: viewport.scrollTop,
        maxScrollTop,
      };
      recordFollowingUserAnchor(viewport, latestUserElOverride, resolved);
      port.onGeometryUpdated?.(viewport);
      return moved;
    },
    convergeFollowingForLayout(latestUserElOverride?: HTMLElement | null): boolean {
      const viewport = port.getViewport();
      if (
        !viewport ||
        viewport.clientHeight <= 0 ||
        !ready ||
        !port.isVisible() ||
        mode !== "following" ||
        pointerActive ||
        touchActive ||
        smoothJumping ||
        isRevealActive()
      ) {
        return false;
      }
      if (baselineAuthoritative) needsInstantSync = false;
      cancelFrame();
      const resolved = resolveFollowingTargetWithAnchor(viewport, latestUserElOverride);
      const { target, maxScrollTop } = resolved;
      const gap = target - viewport.scrollTop;
      const shouldAdjust =
        gap > 0.5 ||
        (gap < -0.5 && (port.getFollowTarget() === "bottom" || bottomPinned));
      if (!shouldAdjust) {
        haltChase();
        const compensatedShrink = compensateNewestRunAboveShrink(
          viewport,
          latestUserElOverride,
          resolved,
        );
        previousOffset = viewport.scrollTop;
        previousMaxScrollTop = maxScrollTop;
        recordFollowingUserAnchor(viewport, latestUserElOverride, resolved);
        port.onGeometryUpdated?.(viewport);
        return compensatedShrink;
      }
      haltChase();
      viewport.scrollTop = target;
      previousOffset = viewport.scrollTop;
      previousMaxScrollTop = maxScrollTop;
      recordFollowingUserAnchor(viewport, latestUserElOverride, resolved);
      port.onGeometryUpdated?.(viewport);
      return true;
    },
    setReady(next: boolean) {
      if (next === ready) return;
      ready = next;
      if (ready) {
        syncEndNow({ smooth: false });
      } else {
        needsInstantSync = true;
        lastLayoutAlignedGeometry = null;
        cancelSendPush();
        haltChase();
        cancelFrame();
      }
    },
    setBaselineAuthoritative(next: boolean) {
      if (next === baselineAuthoritative) return;
      baselineAuthoritative = next;
      if (!next) {
        needsInstantSync = true;
        lastLayoutAlignedGeometry = null;
        haltChase();
        cancelFrame();
        const vp = port.getViewport();
        if (vp) port.onGeometryUpdated?.(vp);
      }
    },
    promptSubmitted(options?: {
      readonly smooth?: boolean;
      readonly pinToBottom?: boolean;
      readonly gpuPush?: boolean;
      readonly skipGeometryCallback?: boolean;
    }) {
      lastLayoutAlignedGeometry = null;
      const residualY = options?.gpuPush ? readActiveSendPushOffsetY() : 0;
      clearSmoothJump();
      cancelFrame();
      clearFollowingUserAnchor();
      direction = null;
      bottomPinned = options?.pinToBottom ?? port.getFollowTarget() === "bottom";
      if (mode !== "following") {
        mode = "following";
        syncFollowModeAttr(mode);
        port.modeChanged(mode);
      }
      const viewport = port.getViewport();
      const beforeScrollTop = viewport ? viewport.scrollTop : 0;
      syncEndNow({
        smooth: options?.smooth ?? false,
        maxSnapRatio: 2.5,
        skipGeometryCallback: options?.skipGeometryCallback,
      });
      if (
        !options?.gpuPush ||
        !viewport ||
        !ready ||
        !port.isVisible() ||
        pointerActive ||
        touchActive ||
        prefersReducedScrollMotion()
      ) {
        return;
      }
      const scrollDelta = Math.max(0, viewport.scrollTop - beforeScrollTop);
      const totalDelta = scrollDelta + residualY;
      if (totalDelta <= 1) return;
      const content = port.getContent();
      const flow =
        content?.querySelector<HTMLElement>(":scope > .chat-column__flow") ?? null;
      if (!content || !flow || typeof flow.animate !== "function") return;
      const maxPushPx =
        viewport.clientHeight > 0
          ? Math.max(240, Math.round(viewport.clientHeight * 0.55))
          : 320;
      const pushPx = Math.min(totalDelta, maxPushPx);
      const durationMs = computeSendPushDurationMs(pushPx);
      content.dataset.sendPush = "true";
      const anim = flow.animate(
        [
          { transform: `translate3d(0, ${pushPx}px, 0)` },
          { transform: "translate3d(0, 0, 0)" },
        ],
        {
          duration: durationMs,
          easing: SEND_PUSH_EASING,
          fill: "none",
        },
      );
      sendPushAnimation = anim;
      sendPushContent = content;
      sendPushFlow = flow;
      const cleanup = () => {
        if (sendPushAnimation !== anim) return;
        sendPushAnimation = null;
        sendPushContent = null;
        sendPushFlow = null;
        delete content.dataset.sendPush;
      };
      anim.onfinish = cleanup;
      anim.oncancel = cleanup;
    },
    // The sent bubble is gone, so the newest user message is an earlier one:
    // anchoring to it would lift a reader at the end away from what they just
    // pressed. A reader who scrolled up is detached and stays where they are.
    promptWithdrawn() {
      if (mode !== "following" || bottomPinned) return;
      bottomPinned = true;
      clearFollowingUserAnchor();
      syncEndNow({ smooth: false });
    },
    beginSmoothJumpToEnd() {
      if (baselineAuthoritative) needsInstantSync = false;
      lastLayoutAlignedGeometry = null;
      clearSmoothJump();
      cancelFrame();
      direction = "toward-end";
      smoothJumping = true;
      bottomPinned = true;
      if (mode !== "following") {
        mode = "following";
        syncFollowModeAttr(mode);
        port.modeChanged(mode);
      }
      const vp = port.getViewport();
      if (vp) port.onGeometryUpdated?.(vp);
      smoothJumpTimer = window.setTimeout(finishSmoothJump, 700);
    },
    scrollIntent(next: "away" | "toward-end" | null) {
      if (!next) return;
      direction = next;
      if (next === "away") {
        downwardIntentUntilMs = Number.NEGATIVE_INFINITY;
        clearSmoothJump();
        dispatch("user-scrolled-away");
        return;
      }
      downwardIntentUntilMs = readNow() + USER_DOWNWARD_SCROLL_INTENT_TTL_MS;
      // When top-anchored in newest-run mode (reply grew past the viewport bottom),
      // scrolling downward to read detaches cleanly so ResizeObserver never pulls
      // the user back up to the prompt; reaching the real bottom re-pins bottomPinned.
      const viewport = port.getViewport();
      if (viewport && mode === "detached" && !port.isDetachedOverride?.()) {
        const atLiveEnd =
          !port.hasLaterRows() &&
          viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <=
            BOTTOM_AT_END_TOLERANCE_PX;
        if (atLiveEnd) {
          dispatch("user-reached-end");
          return;
        }
      }
      if (viewport && isTopAnchoredInNewestRun(viewport)) {
        const atLiveEnd =
          !port.hasLaterRows() &&
          viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <=
            BOTTOM_AT_END_TOLERANCE_PX;
        if (atLiveEnd) {
          bottomPinned = true;
        } else {
          clearSmoothJump();
          dispatch("user-scrolled-away");
        }
      }
    },
    pointerIntent(active: boolean) {
      const wasActive = pointerActive;
      const wasMoving = chase !== null || smoothJumping;
      pointerActive = active;
      if (active) {
        clearSmoothJump();
        if (wasMoving) {
          const vp = port.getViewport();
          if (vp) port.onGeometryUpdated?.(vp);
        }
      } else {
        if (!touchActive) {
          downwardIntentUntilMs = Number.NEGATIVE_INFINITY;
        }
        if (wasActive && mode === "following") {
          syncEndNow();
        }
      }
    },
    touchIntent(active: boolean) {
      const wasActive = touchActive;
      const wasMoving = chase !== null || smoothJumping;
      touchActive = active;
      if (active) {
        const vp = port.getViewport();
        touchStartScrollTop = vp ? vp.scrollTop : null;
        touchStartMaxScrollTop = vp
          ? Math.max(0, vp.scrollHeight - vp.clientHeight)
          : null;
        clearSmoothJump();
        if (wasMoving && vp) {
          port.onGeometryUpdated?.(vp);
        }
      } else {
        const startScrollTop = touchStartScrollTop;
        const startMaxScrollTop = touchStartMaxScrollTop;
        touchStartScrollTop = null;
        touchStartMaxScrollTop = null;
        if (wasActive && mode === "following") {
          const vp = port.getViewport();
          if (vp && startScrollTop !== null && startMaxScrollTop !== null) {
            const currMax = Math.max(0, vp.scrollHeight - vp.clientHeight);
            const clampedByShrink =
              currMax < startMaxScrollTop - 1 &&
              vp.scrollTop >= currMax - BOTTOM_AT_END_TOLERANCE_PX &&
              vp.scrollTop <= startScrollTop + 0.5;
            if (!clampedByShrink && vp.scrollTop < startScrollTop - 0.5) {
              direction = "away";
              dispatch("user-scrolled-away");
              return;
            }
          }
          syncEndNow();
        }
      }
    },
    clearScrollIntent() {
      direction = null;
      downwardIntentUntilMs = Number.NEGATIVE_INFINITY;
      finishSmoothJump();
    },
    syncObservedGeometry(geometry: {
      scrollTop: number;
      scrollHeight: number;
      clientHeight: number;
    }) {
      previousOffset = geometry.scrollTop;
      previousMaxScrollTop = Math.max(
        0,
        geometry.scrollHeight - geometry.clientHeight,
      );
      syncFollowingUserAnchor(false);
    },
    matchesLayoutAlignedGeometry(geometry: {
      scrollTop: number;
      scrollHeight: number;
      clientHeight: number;
    }): boolean {
      const aligned = lastLayoutAlignedGeometry;
      if (!aligned) return false;
      const maxScrollTop = Math.max(
        0,
        geometry.scrollHeight - geometry.clientHeight,
      );
      const matched =
        Math.abs(maxScrollTop - aligned.maxScrollTop) <= 1 &&
        Math.abs(geometry.scrollTop - aligned.scrollTop) <= 1;
      if (!matched) {
        lastLayoutAlignedGeometry = null;
      }
      return matched;
    },
    scrollObserved(geometry: {
      scrollTop: number;
      scrollHeight: number;
      clientHeight: number;
    }) {
      lastLayoutAlignedGeometry = null;
      const maxScrollTop = Math.max(
        0,
        geometry.scrollHeight - geometry.clientHeight,
      );
      if (isRevealActive()) {
        previousOffset = geometry.scrollTop;
        previousMaxScrollTop = maxScrollTop;
        return;
      }
      const clampedByShrink =
        previousMaxScrollTop !== null &&
        maxScrollTop < previousMaxScrollTop - 1 &&
        geometry.scrollTop >= maxScrollTop - BOTTOM_AT_END_TOLERANCE_PX &&
        (previousOffset === null || geometry.scrollTop <= previousOffset + 0.5);
      const movedTowardEnd =
        previousOffset !== null && geometry.scrollTop > previousOffset + 0.5;
      const nowMs = readNow();
      let userScrolledDown = false;
      if (previousOffset !== null && previousMaxScrollTop !== null) {
        const clampedPrev = Math.max(
          0,
          Math.min(previousMaxScrollTop, previousOffset),
        );
        const clampedCurr = Math.max(0, Math.min(maxScrollTop, geometry.scrollTop));
        const downwardDelta = clampedCurr - clampedPrev;
        if (downwardDelta > 1 && !smoothJumping) {
          const wasParkedAtBottom =
            previousMaxScrollTop - clampedPrev <= BOTTOM_AT_END_TOLERANCE_PX;
          const maxGrowth = Math.max(0, maxScrollTop - previousMaxScrollTop);
          const isBottomAutoFollowGrowth =
            wasParkedAtBottom && maxGrowth > 0 && downwardDelta <= maxGrowth + 1;
          const hasDownwardIntent =
            pointerActive ||
            touchActive ||
            (direction === "toward-end" && nowMs <= downwardIntentUntilMs);
          if (!isBottomAutoFollowGrowth && hasDownwardIntent) {
            userScrolledDown = true;
            downwardIntentUntilMs = nowMs + USER_DOWNWARD_SCROLL_INTENT_TTL_MS;
          }
        }
      }
      if (previousOffset !== null) {
        const upwardThreshold =
          pointerActive || touchActive || direction === "away" ? 0.5 : 2;
        if (geometry.scrollTop < previousOffset - upwardThreshold) {
          downwardIntentUntilMs = Number.NEGATIVE_INFINITY;
          const hasUserScrollIntent =
            pointerActive || touchActive || direction === "away";
          if (!clampedByShrink && hasUserScrollIntent) {
            direction = "away";
            dispatch("user-scrolled-away");
          } else if (
            mode === "following" &&
            !hasUserScrollIntent &&
            !smoothJumping &&
            !chase
          ) {
            layoutChanged();
          }
        } else if (geometry.scrollTop > previousOffset + 1) {
          if (pointerActive || touchActive || mode === "detached") {
            direction = "toward-end";
          }
        }
      }
      previousOffset = geometry.scrollTop;
      previousMaxScrollTop = maxScrollTop;
      syncFollowingUserAnchor(clampedByShrink);
      const atLiveEnd =
        !port.hasLaterRows() &&
        geometry.scrollHeight - geometry.clientHeight - geometry.scrollTop <=
          BOTTOM_AT_END_TOLERANCE_PX;
      if (smoothJumping && atLiveEnd) {
        finishSmoothJump();
        return;
      }
      if (
        !clampedByShrink &&
        !port.isDetachedOverride?.() &&
        direction === "toward-end" &&
        atLiveEnd &&
        (movedTowardEnd || pointerActive || touchActive)
      ) {
        dispatch("user-reached-end");
      }
      if (userScrolledDown) {
        port.onUserDownwardScroll?.({
          reachedLiveBottom:
            atLiveEnd && !clampedByShrink && !port.isDetachedOverride?.(),
        });
      }
    },
    dispose() {
      lastLayoutAlignedGeometry = null;
      downwardIntentUntilMs = Number.NEGATIVE_INFINITY;
      clearSmoothJump();
      cancelFrame();
    },
  };
}

/**
 * Intent-driven conversation scroll host:
 * - Explicit upward reading intent detaches auto-follow immediately with zero
 *   scroll writes on incoming chunks.
 * - Normal sends return to the live tail when already following near the bottom
 *   (or scrolled up within half a screen); when the user is actively reading
 *   more than half a screen above the bottom (or in an earlier history slice),
 *   preserve the viewport:
 *   - Router ("newest-run"): follows bottom while the run fits in view, then
 *     locks at the top of the latest user message when a long reply exceeds one
 *     viewport so the start of the reply stays visible.
 *   - Task detail ("bottom"): smoothly chases the live bottom during streaming
 *     and tool activity.
 * - Explicit queue sends preserve the viewport when detached and show feedback on acceptance.
 */
export function useThreadConversationScroll(
  service: ThreadService,
  ready: boolean,
  acceptedInputRevision: number,
  pendingNormalInputKey = "",
  visible = true,
  detachedOverride = false,
  options?: UseThreadConversationScrollOptions,
) {
  const partKey = options?.partKey ?? "";
  // Every position, restore and send below belongs to what the viewport shows.
  const threadId = partKey
    ? `${service.store.thread.id}#${partKey}`
    : service.store.thread.id;
  const suppressScrollRestore = Boolean(options?.suppressScrollRestore);
  const deferScrollRestore = Boolean(options?.deferScrollRestore);
  const contentRevision = options?.contentRevision ?? "";
  const restoreHandleRef = options?.restoreHandleRef;
  const followTarget: ThreadConversationFollowTarget = options?.followTarget ?? "bottom";
  const baselineAuthoritative = options?.baselineAuthoritative ?? true;
  const baselineRevision = options?.baselineRevision ?? 0;
  const pendingQueueInputKey = options?.pendingQueueInputKey ?? "";
  const pendingNoPushInputKey = options?.pendingNoPushInputKey ?? "";
  const inFlightInputKey = options?.inFlightInputKey ?? "";
  const liveTailSnapRevision = options?.liveTailSnapRevision ?? 0;

  const paneVisible = usePaneVisibility();
  const effectiveVisible = visible && paneVisible;
  const visibleRef = useRef(effectiveVisible);
  visibleRef.current = effectiveVisible;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const threadIdRef = useRef(threadId);
  threadIdRef.current = threadId;
  const detachedOverrideRef = useRef(detachedOverride);
  detachedOverrideRef.current = detachedOverride;
  const suppressRestoreRef = useRef(suppressScrollRestore);
  suppressRestoreRef.current = suppressScrollRestore;
  const followTargetRef = useRef(followTarget);
  followTargetRef.current = followTarget;
  const baselineAuthoritativeRef = useRef(baselineAuthoritative);
  baselineAuthoritativeRef.current = baselineAuthoritative;
  const scrolledDuringExitRef = useRef<string | null>(null);
  const onUserScrollIntentRef = useRef(options?.onUserScrollIntent);
  onUserScrollIntentRef.current = deferScrollRestore
    ? () => {
        scrolledDuringExitRef.current = threadId;
        options?.onUserScrollIntent?.();
      }
    : options?.onUserScrollIntent;
  const pendingOpenRef = useRef<{
    readonly threadId: string;
    readonly messageId: string;
    readonly offset: number;
  } | null>(null);
  const pendingOpenFitCheckRef = useRef<{
    readonly threadId: string;
    readonly messageId: string;
  } | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [followEndMode, setFollowEndMode] =
    useState<ThreadConversationFollowEndMode>(() => {
      if (detachedOverride) return "detached";
      if (suppressScrollRestore || partKey || !threadId) return "following";
      return threadScrollStore.read(threadId)?.mode === "detached"
        ? "detached"
        : "following";
    });
  const [scrolledPastScreen, setScrolledPastScreen] = useState(false);
  const scrolledPastScreenRef = useRef(false);
  const updateScrolledPastScreen = useCallback((next: boolean) => {
    if (scrolledPastScreenRef.current === next) return;
    scrolledPastScreenRef.current = next;
    setScrolledPastScreen(next);
  }, []);
  const [isTopAnchored, setIsTopAnchored] = useState(false);
  const isTopAnchoredRef = useRef(false);
  const updateIsTopAnchored = useCallback((next: boolean) => {
    if (isTopAnchoredRef.current === next) return;
    isTopAnchoredRef.current = next;
    setIsTopAnchored(next);
  }, []);
  const [isAtLiveBottom, setIsAtLiveBottom] = useState(false);
  const isAtLiveBottomRef = useRef(false);
  const updateIsAtLiveBottom = useCallback((next: boolean) => {
    if (isAtLiveBottomRef.current === next) return;
    isAtLiveBottomRef.current = next;
    setIsAtLiveBottom(next);
  }, []);
  const [isChasing, setIsChasing] = useState(false);
  const isChasingRef = useRef(false);
  const updateIsChasing = useCallback((next: boolean) => {
    if (isChasingRef.current === next) return;
    isChasingRef.current = next;
    setIsChasing(next);
  }, []);
  const [restorePass, setRestorePass] = useState(0);

  const syncJumpButtonRef = useRef<(viewport: HTMLElement | null) => void>(() => {});

  const host = useMemo(() => {
    const initialPersisted =
      !detachedOverrideRef.current &&
      !suppressRestoreRef.current &&
      !partKey &&
      threadId
        ? threadScrollStore.read(threadId)
        : null;
    const initialMode: ThreadConversationFollowEndMode =
      detachedOverrideRef.current || initialPersisted?.mode === "detached"
        ? "detached"
        : "following";
    return createConversationScrollHost({
      getViewport: () => viewportRef.current,
      getContent: () => contentRef.current,
      isVisible: () => visibleRef.current,
      isBaselineAuthoritative: () => baselineAuthoritativeRef.current,
      isDetachedOverride: () => detachedOverrideRef.current,
      isProgrammaticRevealActive: () =>
        isProgrammaticRevealActive(viewportRef.current),
      getFollowTarget: () => followTargetRef.current,
      hasLaterRows: () => Boolean(restoreHandleRef?.current?.hasLaterRows()),
      getLatestUserMessageElement: () =>
        restoreHandleRef?.current?.getLatestUserMessageElement() ?? null,
      modeChanged: (nextMode) => {
        setFollowEndMode(nextMode);
      },
      onGeometryUpdated: (vp) => {
        syncJumpButtonRef.current(vp);
      },
      onUserDownwardScroll: (event) => {
        restoreHandleRef?.current?.onUserDownwardScroll?.(event);
      },
      initialMode,
    });
  }, [partKey, restoreHandleRef, threadId]);

  const latestSnapshotRef = useRef<{
    threadId: string;
    state: ThreadScrollStateInput;
  } | null>(null);
  const persistTimerRef = useRef<number | null>(null);
  const stabilizationRef = useRef<{
    threadId: string;
    target: PersistedThreadScrollState;
    lastScrollTop: number;
    lastScrollHeight: number;
    anchorAligned: boolean;
    scheduleRealign: () => void;
    cleanup: () => void;
  } | null>(null);
  const restoredTarget = useRef<{
    viewport: HTMLElement;
    threadId: string;
    completed: boolean;
    anchorAligned: boolean;
    passes: number;
  } | null>(null);

  const computeLiveScrollState = useCallback(
    (viewport: HTMLElement | null): ThreadConversationLiveScrollState => {
      const mode: ThreadConversationFollowEndMode = detachedOverrideRef.current
        ? "detached"
        : host.getSnapshot();
      const chasing = host.isChasing();
      const smoothJumping = host.isSmoothJumping();
      const userInteracting = host.isUserInteracting();
      const hasLaterRows = Boolean(restoreHandleRef?.current?.hasLaterRows());
      if (!viewport) {
        return {
          mode,
          isAtLiveBottom: false,
          isChasing: chasing,
          isSmoothJumping: smoothJumping,
          isTopAnchored: false,
          isUserInteracting: userInteracting,
          hasLaterRows,
          scrolledPastScreen: false,
        };
      }
      let topAnchored = false;
      const pastScreen = resolveScrolledPastScreen({
        isSmoothJumping: smoothJumping,
        hasLaterRows,
        mode,
        bottomPinned: host.isBottomPinned(),
        followTarget: followTargetRef.current,
        scrollTop: viewport.scrollTop,
        scrollHeight: viewport.scrollHeight,
        clientHeight: viewport.clientHeight,
        isTopAnchored: () => {
          topAnchored = host.isTopAnchored();
          return topAnchored;
        },
      });
      if (
        !topAnchored &&
        mode === "following" &&
        !host.isBottomPinned() &&
        followTargetRef.current === "newest-run" &&
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight >
          BOTTOM_AT_END_TOLERANCE_PX
      ) {
        topAnchored = host.isTopAnchored();
      }
      const atLiveBottom = resolveIsAtLiveBottom({
        mode,
        isChasing: chasing,
        isSmoothJumping: smoothJumping,
        hasLaterRows,
        isTopAnchored: topAnchored,
        scrollTop: viewport.scrollTop,
        scrollHeight: viewport.scrollHeight,
        clientHeight: viewport.clientHeight,
      });
      return {
        mode,
        isAtLiveBottom: atLiveBottom,
        isChasing: chasing,
        isSmoothJumping: smoothJumping,
        isTopAnchored: topAnchored,
        isUserInteracting: userInteracting,
        hasLaterRows,
        scrolledPastScreen: pastScreen,
      };
    },
    [host, restoreHandleRef],
  );

  const getLiveScrollState = useCallback(
    (): ThreadConversationLiveScrollState =>
      computeLiveScrollState(viewportRef.current),
    [computeLiveScrollState],
  );

  const syncScrolledPastScreen = useCallback(
    (viewport: HTMLElement | null) => {
      if (!viewport) return;
      const live = computeLiveScrollState(viewport);
      updateIsTopAnchored(live.isTopAnchored);
      updateScrolledPastScreen(live.scrolledPastScreen);
      updateIsChasing(live.isChasing);
      updateIsAtLiveBottom(live.isAtLiveBottom);
    },
    [
      computeLiveScrollState,
      updateIsAtLiveBottom,
      updateIsChasing,
      updateIsTopAnchored,
      updateScrolledPastScreen,
    ],
  );
  syncJumpButtonRef.current = syncScrolledPastScreen;

  const stopStabilization = useCallback(() => {
    const active = stabilizationRef.current;
    if (!active) return;
    stabilizationRef.current = null;
    active.cleanup();
  }, []);

  const captureLiveState = useCallback(
    (viewport: HTMLElement | null): ThreadScrollStateInput | null => {
      const currentThreadId = threadIdRef.current;
      if (
        !currentThreadId ||
        !viewport ||
        !visibleRef.current ||
        !readyRef.current ||
        viewport.clientHeight <= 0
      ) {
        return null;
      }
      const mode = host.getSnapshot();
      const scrollTop = Math.max(0, Math.round(viewport.scrollTop));
      const anchor =
        mode === "detached" ? captureViewportScrollAnchor(viewport) : undefined;
      return {
        mode,
        scrollTop,
        ...(anchor ? { anchor } : {}),
      };
    },
    [host],
  );

  const writeSnapshotNow = useCallback(
    (targetThreadId: string, state: ThreadScrollStateInput) => {
      if (!targetThreadId) return;
      latestSnapshotRef.current = { threadId: targetThreadId, state };
      threadScrollStore.write(targetThreadId, state);
    },
    [],
  );

  const scheduleSnapshotWrite = useCallback(
    (targetThreadId: string, state: ThreadScrollStateInput) => {
      if (!targetThreadId) return;
      latestSnapshotRef.current = { threadId: targetThreadId, state };
      if (persistTimerRef.current !== null) return;
      persistTimerRef.current = window.setTimeout(() => {
        persistTimerRef.current = null;
        const cached = latestSnapshotRef.current;
        if (cached && cached.threadId) {
          threadScrollStore.write(cached.threadId, cached.state);
        }
      }, PERSIST_THROTTLE_MS);
    },
    [],
  );

  const flushPersist = useCallback(
    (captureLive: boolean) => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      if (
        captureLive &&
        !stabilizationRef.current &&
        visibleRef.current &&
        readyRef.current
      ) {
        const live = captureLiveState(viewportRef.current);
        if (live && threadIdRef.current) {
          latestSnapshotRef.current = {
            threadId: threadIdRef.current,
            state: live,
          };
        }
      }
      const cached = latestSnapshotRef.current;
      if (cached && cached.threadId) {
        threadScrollStore.write(cached.threadId, cached.state);
      }
    },
    [captureLiveState],
  );

  const schedulePersist = useCallback(
    (_viewport: HTMLElement) => {
      if (persistTimerRef.current !== null) return;
      persistTimerRef.current = window.setTimeout(() => {
        persistTimerRef.current = null;
        const live = captureLiveState(viewportRef.current);
        const currentThreadId = threadIdRef.current;
        if (!live || !currentThreadId) return;
        latestSnapshotRef.current = { threadId: currentThreadId, state: live };
        threadScrollStore.write(currentThreadId, live);
      }, PERSIST_THROTTLE_MS);
    },
    [captureLiveState],
  );

  const applyRestoredTarget = useCallback(
    (viewport: HTMLElement, saved: PersistedThreadScrollState) => {
      const handle = restoreHandleRef?.current;
      if (handle) {
        return handle.restorePosition({
          scrollTop: saved.scrollTop,
          anchorMessageId: saved.anchor?.messageId,
          anchorOffset: saved.anchor?.offset,
        });
      }
      const maxScrollTop = Math.max(
        0,
        viewport.scrollHeight - viewport.clientHeight,
      );
      if (saved.anchor) {
        const aligned = alignAnchorDirectlyInViewport(
          viewport,
          saved.anchor.messageId,
          saved.anchor.offset,
        );
        if (aligned) {
          return {
            anchorAligned: true,
            hasAnchorInRows: true,
            needsRenderPass: false,
          };
        }
      }
      viewport.scrollTop = Math.max(0, Math.min(maxScrollTop, saved.scrollTop));
      return {
        anchorAligned: false,
        hasAnchorInRows: false,
        needsRenderPass: false,
      };
    },
    [restoreHandleRef],
  );

  const startStabilization = useCallback(
    (
      viewport: HTMLElement,
      content: HTMLElement,
      targetThreadId: string,
      saved: PersistedThreadScrollState,
      initialAnchorAligned: boolean,
    ) => {
      stopStabilization();
      let disposed = false;
      let quietTimer: number | null = null;
      let maxTimer: number | null = null;
      let rafId: number | null = null;

      viewport.dataset.chatScrollStabilizing = "true";
      const state = {
        threadId: targetThreadId,
        target: saved,
        lastScrollTop: viewport.scrollTop,
        lastScrollHeight: viewport.scrollHeight,
        anchorAligned: initialAnchorAligned,
        scheduleRealign: () => {},
        cleanup: () => {
          if (disposed) return;
          disposed = true;
          delete viewport.dataset.chatScrollStabilizing;
          if (quietTimer !== null) window.clearTimeout(quietTimer);
          if (maxTimer !== null) window.clearTimeout(maxTimer);
          if (rafId !== null) window.cancelAnimationFrame(rafId);
          resizeObserver?.disconnect();
          viewport.removeEventListener("load", onResourceLoad, true);
          restoreHandleRef?.current?.refreshScrollAnchor?.();
        },
      };

      const finish = () => {
        if (disposed) return;
        if (stabilizationRef.current === state) {
          stabilizationRef.current = null;
        }
        state.cleanup();
        const live = captureLiveState(viewport);
        if (live && threadIdRef.current === targetThreadId) {
          latestSnapshotRef.current = { threadId: targetThreadId, state: live };
        }
      };

      const resetQuietTimer = () => {
        if (quietTimer !== null) window.clearTimeout(quietTimer);
        quietTimer = window.setTimeout(finish, RESTORE_QUIET_MS);
      };

      const realignNow = () => {
        if (
          disposed ||
          !visibleRef.current ||
          !readyRef.current ||
          detachedOverrideRef.current ||
          suppressRestoreRef.current ||
          viewport.clientHeight <= 0
        ) {
          finish();
          return;
        }
        if (saved.anchor) {
          const handle = restoreHandleRef?.current;
          const aligned = handle
            ? handle.alignMountedAnchor(saved.anchor.messageId, saved.anchor.offset)
            : alignAnchorDirectlyInViewport(
                viewport,
                saved.anchor.messageId,
                saved.anchor.offset,
              );
          if (aligned) {
            state.anchorAligned = true;
            if (restoredTarget.current?.threadId === targetThreadId) {
              restoredTarget.current.anchorAligned = true;
            }
          } else {
            const res = applyRestoredTarget(viewport, saved);
            if (res.anchorAligned) {
              state.anchorAligned = true;
              if (restoredTarget.current?.threadId === targetThreadId) {
                restoredTarget.current.anchorAligned = true;
              }
            }
          }
        } else {
          const maxScrollTop = Math.max(
            0,
            viewport.scrollHeight - viewport.clientHeight,
          );
          const desired = Math.max(0, Math.min(maxScrollTop, saved.scrollTop));
          if (Math.abs(viewport.scrollTop - desired) > 1) {
            viewport.scrollTop = desired;
          }
        }
        state.lastScrollTop = viewport.scrollTop;
        state.lastScrollHeight = viewport.scrollHeight;
        host.syncObservedGeometry(viewport);
        syncScrolledPastScreen(viewport);
        resetQuietTimer();
      };

      const scheduleRealign = () => {
        if (disposed) return;
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          realignNow();
        });
      };
      state.scheduleRealign = scheduleRealign;

      const onResourceLoad = () => {
        scheduleRealign();
      };

      const resizeObserver =
        typeof ResizeObserver === "undefined"
          ? null
          : new ResizeObserver(() => {
              if (disposed) return;
              scheduleRealign();
            });
      resizeObserver?.observe(viewport);
      resizeObserver?.observe(content);
      viewport.addEventListener("load", onResourceLoad, true);
      if (typeof document !== "undefined" && document.fonts?.ready) {
        void document.fonts.ready.then(() => {
          if (!disposed) scheduleRealign();
        });
      }

      stabilizationRef.current = state;
      resetQuietTimer();
      maxTimer = window.setTimeout(finish, RESTORE_MAX_STABILIZE_MS);
    },
    [
      applyRestoredTarget,
      captureLiveState,
      host,
      restoreHandleRef,
      stopStabilization,
      syncScrolledPastScreen,
    ],
  );

  // Back from a part of the Thread, the conversation takes its own place again, also one far up its history.
  const shownPartRef = useRef("");
  const returningFromPartRef = useRef(false);
  useLayoutEffect(() => {
    returningFromPartRef.current = shownPartRef.current !== "" && !partKey;
    shownPartRef.current = partKey;
    setFollowEndMode(host.getSnapshot());
    updateScrolledPastScreen(false);
    updateIsTopAnchored(false);
    updateIsAtLiveBottom(false);
    updateIsChasing(false);
    latestSnapshotRef.current = null;
    restoredTarget.current = null;
    pendingOpenRef.current = null;
    pendingOpenFitCheckRef.current = null;
    setRestorePass(0);
    if (partKey) threadScrollStore.delete(threadId);
    return () => {
      flushPersist(false);
      if (partKey) threadScrollStore.delete(threadId);
      stopStabilization();
      host.dispose();
    };
  }, [
    flushPersist,
    host,
    partKey,
    stopStabilization,
    threadId,
    updateIsAtLiveBottom,
    updateIsChasing,
    updateIsTopAnchored,
    updateScrolledPastScreen,
  ]);

  useLayoutEffect(() => {
    host.setReady(ready);
  }, [host, ready]);

  useLayoutEffect(() => {
    host.setBaselineAuthoritative(baselineAuthoritative);
  }, [baselineAuthoritative, host]);

  useLayoutEffect(() => {
    if (detachedOverride) {
      pendingOpenRef.current = null;
      pendingOpenFitCheckRef.current = null;
      stopStabilization();
      const viewport = viewportRef.current;
      if (viewport && threadId) {
        restoredTarget.current = {
          viewport,
          threadId,
          completed: true,
          anchorAligned: true,
          passes: MAX_RESTORE_PASSES,
        };
      }
      host.scrollIntent("away");
    }
  }, [detachedOverride, host, threadId, stopStabilization]);

  useLayoutEffect(() => {
    if (suppressScrollRestore) {
      pendingOpenRef.current = null;
      pendingOpenFitCheckRef.current = null;
      stopStabilization();
      const viewport = viewportRef.current;
      if (viewport && threadId) {
        restoredTarget.current = {
          viewport,
          threadId,
          completed: true,
          anchorAligned: true,
          passes: MAX_RESTORE_PASSES,
        };
      }
    }
  }, [threadId, stopStabilization, suppressScrollRestore]);

  // Normal send & steer: when reading more than half a screen above the bottom
  // (or in an earlier history slice), keep the viewport anchored so sending
  // never interrupts reading, and flash the jump-to-bottom "Sent" pill instead.
  // When near the live bottom (<= 0.5 screen), or when a write action explicitly
  // exits `historyFocus` (`liveTailSnapRevision` incremented), align scrollTop
  // synchronously before Frame 0 paint and resume following.
  const previousNormalThreadId = useRef(threadId);
  const previousNormalIds = useRef<Set<string>>(
    new Set(pendingNormalInputKey ? pendingNormalInputKey.split("\u0000") : []),
  );
  const previousLiveTailSnapRevisionRef = useRef(liveTailSnapRevision);
  const sendAlignedRevisionRef = useRef<string | null>(null);
  const contentRevisionRef = useRef(contentRevision);
  contentRevisionRef.current = contentRevision;
  useLayoutEffect(() => {
    const currentIds = new Set(
      pendingNormalInputKey ? pendingNormalInputKey.split("\u0000") : [],
    );
    if (previousNormalThreadId.current !== threadId) {
      previousNormalThreadId.current = threadId;
      previousNormalIds.current = currentIds;
      previousLiveTailSnapRevisionRef.current = liveTailSnapRevision;
      sendAlignedRevisionRef.current = null;
      return;
    }
    const snapRequested = liveTailSnapRevision !== previousLiveTailSnapRevisionRef.current;
    previousLiveTailSnapRevisionRef.current = liveTailSnapRevision;
    const addedIds: string[] = [];
    for (const id of currentIds) {
      if (!previousNormalIds.current.has(id)) {
        addedIds.push(id);
      }
    }
    previousNormalIds.current = currentIds;
    if (!snapRequested && addedIds.length === 0) return;

    const viewport = viewportRef.current;
    const clientHeight = viewport?.clientHeight ?? 0;
    const maxScrollTop = viewport
      ? Math.max(0, viewport.scrollHeight - viewport.clientHeight)
      : 0;
    const fallbackDistance = viewport
      ? Math.max(0, maxScrollTop - viewport.scrollTop)
      : 0;
    const readingDistance =
      host.getPreviousDistanceFromBottom() ?? fallbackDistance;
    const isReadingBeyondHalfScreen =
      !snapRequested &&
      (detachedOverrideRef.current ||
        Boolean(restoreHandleRef?.current?.hasLaterRows()) ||
        (clientHeight > 0 &&
          readingDistance > clientHeight * 0.5 &&
          (host.getSnapshot() === "detached" || host.isTopAnchored())));

    if (isReadingBeyondHalfScreen) {
      if (host.getSnapshot() === "following") {
        host.scrollIntent("away");
      }
      if (viewport) {
        host.syncObservedGeometry(viewport);
        syncScrolledPastScreen(viewport);
      }
      return;
    }

    const shouldGpuPush =
      !snapRequested &&
      shouldTriggerSendGpuPush(addedIds, pendingNoPushInputKey);
    const pinToBottom =
      addedIds.length > 0 ? followTargetRef.current === "bottom" : true;
    stopStabilization();
    yieldProgrammaticLayoutScroll(viewport);
    restoreHandleRef?.current?.snapToLiveTail();
    if (viewport && threadId) {
      restoredTarget.current = {
        viewport,
        threadId,
        completed: true,
        anchorAligned: true,
        passes: MAX_RESTORE_PASSES,
      };
    }
    host.promptSubmitted({
      smooth: false,
      gpuPush: shouldGpuPush,
      pinToBottom,
      skipGeometryCallback: true,
    });
    sendAlignedRevisionRef.current = `${threadId}:${contentRevisionRef.current}`;
    updateScrolledPastScreen(false);
    updateIsChasing(host.isChasing());
    if (viewport && viewport.clientHeight > 0) {
      updateIsAtLiveBottom(
        resolveIsAtLiveBottom({
          mode: host.getSnapshot(),
          isChasing: host.isChasing(),
          isSmoothJumping: host.isSmoothJumping(),
          hasLaterRows: Boolean(restoreHandleRef?.current?.hasLaterRows()),
          isTopAnchored: false,
          scrollTop: viewport.scrollTop,
          scrollHeight: viewport.scrollHeight,
          clientHeight: viewport.clientHeight,
        }),
      );
    }
    if (threadId) {
      scheduleSnapshotWrite(threadId, {
        mode: "following",
        scrollTop: viewport ? Math.round(viewport.scrollTop) : maxScrollTop,
      });
    }
  }, [
    host,
    liveTailSnapRevision,
    pendingNoPushInputKey,
    pendingNormalInputKey,
    restoreHandleRef,
    scheduleSnapshotWrite,
    threadId,
    stopStabilization,
    syncScrolledPastScreen,
    updateIsAtLiveBottom,
    updateIsChasing,
    updateScrolledPastScreen,
  ]);

  // A failed send withdraws its bubble: the input stops being in flight without being accepted.
  const previousInFlight = useRef({ threadId, key: inFlightInputKey, acceptedInputRevision });
  useLayoutEffect(() => {
    const previous = previousInFlight.current;
    previousInFlight.current = { threadId, key: inFlightInputKey, acceptedInputRevision };
    if (
      previous.threadId === threadId &&
      previous.acceptedInputRevision === acceptedInputRevision &&
      previous.key &&
      !inFlightInputKey
    ) {
      host.promptWithdrawn();
    }
  }, [acceptedInputRevision, host, inFlightInputKey, threadId]);

  // Queued follow-up inputs: never yank the viewport when detached;
  // only flash subtle feedback on the jump button. When already following at
  // the bottom, keep following so the queued card stays visible.
  const previousQueueThreadId = useRef(threadId);
  const previousQueueIds = useRef<Set<string>>(
    new Set(pendingQueueInputKey ? pendingQueueInputKey.split("\u0000") : []),
  );
  useLayoutEffect(() => {
    const currentIds = new Set(
      pendingQueueInputKey ? pendingQueueInputKey.split("\u0000") : [],
    );
    if (previousQueueThreadId.current !== threadId) {
      previousQueueThreadId.current = threadId;
      previousQueueIds.current = currentIds;
      return;
    }
    let added = false;
    for (const id of currentIds) {
      if (!previousQueueIds.current.has(id)) {
        added = true;
        break;
      }
    }
    previousQueueIds.current = currentIds;
    if (!added) return;

    const viewport = viewportRef.current;
    const isAwayFromBottom =
      detachedOverrideRef.current ||
      host.getSnapshot() === "detached" ||
      host.isTopAnchored() ||
      Boolean(restoreHandleRef?.current?.hasLaterRows());
    if (isAwayFromBottom) {
      if (viewport) {
        host.syncObservedGeometry(viewport);
        syncScrolledPastScreen(viewport);
      }
      return;
    }
    host.layoutChanged();
  }, [
    host,
    pendingQueueInputKey,
    restoreHandleRef,
    threadId,
    syncScrolledPastScreen,
  ]);

  // Pending IDs determine scroll intent above. Only a local receipt confirms
  // delivery, including when it arrives in the same render as the new input.
  const accepted = useRef({ threadId, revision: acceptedInputRevision });
  const [sentRevision, setSentRevision] = useState<number | null>(null);
  useLayoutEffect(() => {
    const previous = accepted.current;
    accepted.current = { threadId, revision: acceptedInputRevision };
    if (previous.threadId !== threadId) {
      setSentRevision(null);
      return;
    }
    if (previous.revision === acceptedInputRevision) return;
    if (host.getSnapshot() === "following") {
      stopStabilization();
      host.layoutChanged();
      syncScrolledPastScreen(viewportRef.current);
    } else if (visibleRef.current) {
      setSentRevision(acceptedInputRevision);
    }
  }, [host, threadId, acceptedInputRevision, stopStabilization, syncScrolledPastScreen]);

  const justSentWhileDetached = sentRevision !== null && followEndMode === "detached" && effectiveVisible;
  useEffect(() => {
    if (sentRevision === null) return;
    if (!justSentWhileDetached) {
      setSentRevision(null);
      return;
    }
    const timer = window.setTimeout(() => setSentRevision(null), SENT_FEEDBACK_MS);
    return () => window.clearTimeout(timer);
  }, [justSentWhileDetached, sentRevision]);

  useEffect(() => {
    if (!effectiveVisible) return;
    const onPageHide = () => flushPersist(true);
    const onBeforeUnload = () => flushPersist(true);
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushPersist(true);
      }
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [effectiveVisible, flushPersist]);

  useLayoutEffect(() => {
    if (!effectiveVisible) return;
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return;

    const scrollJumpCoalescer = createFrameCoalescer(() => {
      if (!visibleRef.current) return;
      syncScrolledPastScreen(viewportRef.current);
    });

    const unregisterLayoutLock = registerLayoutScrollParticipant({
      viewport,
      isActive: () =>
        visibleRef.current &&
        readyRef.current &&
        !isElementInHiddenPane(viewport) &&
        !detachedOverrideRef.current &&
        !stabilizationRef.current &&
        host.getSnapshot() === "following" &&
        !host.isUserInteracting() &&
        !host.isSmoothJumping() &&
        !host.isSendPushActive() &&
        !isProgrammaticRevealActive(viewport) &&
        viewport.dataset.chatProgrammaticReveal !== "true",
      captureBeforeLayout: () => ({ mode: "following" as const }),
      compensateAfterLayout: () => {
        host.alignFollowingForLayoutResize();
      },
    });

    const onScroll = (event: Event) => {
      if (
        event.target !== viewport ||
        !visibleRef.current ||
        isElementInHiddenPane(viewport)
      ) {
        return;
      }
      const geometry = {
        scrollTop: viewport.scrollTop,
        scrollHeight: viewport.scrollHeight,
        clientHeight: viewport.clientHeight,
      };
      if (isProgrammaticLayoutScroll(viewport, geometry.scrollTop)) {
        host.syncObservedGeometry(geometry);
        scrollJumpCoalescer.schedule();
        return;
      }
      const stab = stabilizationRef.current;
      if (stab) {
        if (Math.abs(geometry.scrollTop - stab.lastScrollTop) > 1) {
          stab.scheduleRealign();
        }
        host.syncObservedGeometry(geometry);
        scrollJumpCoalescer.schedule();
        return;
      }
      if (
        isProgrammaticRevealActive(viewport) ||
        viewport.dataset.chatProgrammaticReveal === "true"
      ) {
        host.syncObservedGeometry(geometry);
        return;
      }
      if (host.isUserInteracting()) {
        pendingOpenRef.current = null;
        pendingOpenFitCheckRef.current = null;
        onUserScrollIntentRef.current?.();
      }
      host.scrollObserved(geometry);
      scrollJumpCoalescer.schedule();
      if (readyRef.current) {
        schedulePersist(viewport);
      }
    };
    const onScrollEnd = () => {
      host.clearScrollIntent();
      if (!stabilizationRef.current && readyRef.current && visibleRef.current) {
        flushPersist(true);
      }
    };
    const onWheel = (event: WheelEvent) => {
      const deltaX = normalizeWheelDeltaPx(
        event.deltaX,
        event.deltaMode,
        viewport.clientHeight,
      );
      const deltaY = normalizeWheelDeltaPx(
        event.deltaY,
        event.deltaMode,
        viewport.clientHeight,
      );
      if (Math.abs(deltaX) > Math.abs(deltaY)) return;
      const direction =
        deltaY < 0 ? "away" : deltaY > 0 ? "toward-end" : null;
      if (!direction) return;
      noteReaderScroll(viewport);
      const activelyFollowingMotion =
        host.isChasing() || host.isSmoothJumping() || host.isSendPushActive();
      if (
        !(direction === "away" && activelyFollowingMotion) &&
        Math.abs(deltaY) < 2
      ) {
        return;
      }
      if (canNestedScrollableConsume(event.target, viewport, direction)) return;
      pendingOpenRef.current = null;
      pendingOpenFitCheckRef.current = null;
      onUserScrollIntentRef.current?.();
      yieldProgrammaticLayoutScroll(viewport);
      stopStabilization();
      host.scrollIntent(direction);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (isEditableTarget(event.target)) return;
      if (event.key === " " && isInteractiveSpaceTarget(event.target)) return;
      const direction = scrollDirectionFromEvent(event);
      if (!direction) return;
      if (canNestedScrollableConsume(event.target, viewport, direction)) return;
      pendingOpenRef.current = null;
      pendingOpenFitCheckRef.current = null;
      onUserScrollIntentRef.current?.();
      yieldProgrammaticLayoutScroll(viewport);
      stopStabilization();
      host.scrollIntent(direction);
    };
    const onSemanticIntent = (event: MouseEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest("[data-agent-transcript-scroll-away-intent]")
      ) {
        pendingOpenRef.current = null;
        pendingOpenFitCheckRef.current = null;
        onUserScrollIntentRef.current?.();
        yieldProgrammaticLayoutScroll(viewport);
        stopStabilization();
        host.scrollIntent("away");
      }
    };
    const onSelectStart = () => {
      yieldProgrammaticLayoutScroll(viewport);
    };
    const onPointerDown = (event: PointerEvent | MouseEvent) => {
      if ("pointerType" in event && event.pointerType === "touch") return;
      if (event.button !== 0) return;
      yieldProgrammaticLayoutScroll(viewport);
      stopStabilization();
      host.pointerIntent(true);
    };
    const onPointerUp = () => {
      host.pointerIntent(false);
    };
    const onPointerCancel = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      host.pointerIntent(false);
    };
    let touchStartY: number | null = null;
    let touchStartX: number | null = null;
    const onTouchStart = (event: TouchEvent) => {
      const firstTouch = event.touches?.[0];
      touchStartY = firstTouch ? firstTouch.clientY : null;
      touchStartX = firstTouch ? firstTouch.clientX : null;
      yieldProgrammaticLayoutScroll(viewport);
      stopStabilization();
      host.touchIntent(true);
    };
    const onTouchMove = (event: TouchEvent) => {
      if (touchStartY === null) return;
      const firstTouch = event.touches?.[0];
      if (!firstTouch) return;
      const dy = firstTouch.clientY - touchStartY;
      const dx = touchStartX !== null ? firstTouch.clientX - touchStartX : 0;
      if (Math.abs(dy) < 6 || Math.abs(dx) > Math.abs(dy)) return;
      const direction = dy > 0 ? "away" : "toward-end";
      if (canNestedScrollableConsume(event.target, viewport, direction)) return;
      if (direction === "away") {
        touchStartY = null;
        touchStartX = null;
        pendingOpenRef.current = null;
        pendingOpenFitCheckRef.current = null;
        onUserScrollIntentRef.current?.();
        yieldProgrammaticLayoutScroll(viewport);
        stopStabilization();
        host.scrollIntent("away");
      } else if (host.isTopAnchored()) {
        touchStartY = null;
        touchStartX = null;
        pendingOpenRef.current = null;
        pendingOpenFitCheckRef.current = null;
        onUserScrollIntentRef.current?.();
        yieldProgrammaticLayoutScroll(viewport);
        stopStabilization();
        host.scrollIntent("toward-end");
      }
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches && event.touches.length > 0) return;
      touchStartY = null;
      touchStartX = null;
      host.touchIntent(false);
    };

    viewport.addEventListener("scroll", onScroll, {
      capture: true,
      passive: true,
    });
    viewport.addEventListener("scrollend", onScrollEnd);
    viewport.addEventListener("wheel", onWheel, { passive: true });
    viewport.addEventListener("keydown", onKeyDown);
    viewport.addEventListener("click", onSemanticIntent, true);
    viewport.addEventListener("selectstart", onSelectStart);
    viewport.addEventListener("pointerdown", onPointerDown, { passive: true });
    viewport.addEventListener("mousedown", onPointerDown, { passive: true });
    viewport.addEventListener("touchstart", onTouchStart, { passive: true });
    viewport.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("pointerup", onPointerUp, { passive: true });
    window.addEventListener("mouseup", onPointerUp, { passive: true });
    window.addEventListener("pointercancel", onPointerCancel, { passive: true });
    window.addEventListener("blur", onPointerUp);
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchEnd, { passive: true });

    // Single ResizeObserver on viewport + content flow (no competing virtualizer RO).
    let lastObservedViewportWidth = -1;
    let lastObservedViewportHeight = -1;
    let lastObservedContentWidth = -1;
    let lastObservedContentHeight = -1;
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver((entries) => {
            if (!visibleRef.current) return;
            let viewportSizeChanged = false;
            let contentWidthChanged = false;
            let contentHeightChanged = false;
            for (const entry of entries) {
              if (entry.target === viewport) {
                const rawWidth =
                  entry.contentBoxSize?.[0]?.inlineSize ??
                  entry.contentRect?.width;
                const rawHeight =
                  entry.contentBoxSize?.[0]?.blockSize ??
                  entry.contentRect?.height;
                if (typeof rawWidth === "number" && Number.isFinite(rawWidth)) {
                  const nextWidth = Math.round(rawWidth * 2);
                  if (nextWidth !== lastObservedViewportWidth) {
                    lastObservedViewportWidth = nextWidth;
                    viewportSizeChanged = true;
                  }
                }
                if (
                  typeof rawHeight === "number" &&
                  Number.isFinite(rawHeight)
                ) {
                  const nextHeight = Math.round(rawHeight * 2);
                  if (nextHeight !== lastObservedViewportHeight) {
                    lastObservedViewportHeight = nextHeight;
                    viewportSizeChanged = true;
                  }
                }
              } else if (entry.target === content) {
                // Floating actions reserve space in the column's padding without resizing its content box.
                const rawWidth =
                  entry.borderBoxSize?.[0]?.inlineSize ??
                  entry.contentRect?.width;
                const rawHeight =
                  entry.borderBoxSize?.[0]?.blockSize ??
                  entry.contentRect?.height;
                if (typeof rawWidth === "number" && Number.isFinite(rawWidth)) {
                  const nextWidth = Math.round(rawWidth * 2);
                  const hadWidth = lastObservedContentWidth >= 0;
                  if (nextWidth !== lastObservedContentWidth) {
                    lastObservedContentWidth = nextWidth;
                    if (hadWidth) contentWidthChanged = true;
                  }
                }
                if (
                  typeof rawHeight === "number" &&
                  Number.isFinite(rawHeight)
                ) {
                  const nextHeight = Math.round(rawHeight * 2);
                  if (nextHeight !== lastObservedContentHeight) {
                    lastObservedContentHeight = nextHeight;
                    contentHeightChanged = true;
                  }
                }
              } else {
                contentHeightChanged = true;
              }
            }
            if (
              !viewportSizeChanged &&
              !contentWidthChanged &&
              !contentHeightChanged
            ) {
              return;
            }
            if (
              isProgrammaticLayoutScroll(viewport, viewport.scrollTop) &&
              host.matchesLayoutAlignedGeometry(viewport)
            ) {
              scrollJumpCoalescer.schedule();
              return;
            }
            if (viewportSizeChanged || contentWidthChanged) {
              host.requestInstantSync();
              host.layoutChanged({ smooth: false });
            } else {
              host.layoutChanged();
            }
            scrollJumpCoalescer.schedule();
          });
    observer?.observe(viewport);
    observer?.observe(content, { box: "border-box" });

    let prefSyncRaf1: number | null = null;
    let prefSyncRaf2: number | null = null;
    const cancelPrefSync = () => {
      if (prefSyncRaf1 !== null) window.cancelAnimationFrame(prefSyncRaf1);
      if (prefSyncRaf2 !== null) window.cancelAnimationFrame(prefSyncRaf2);
      prefSyncRaf1 = null;
      prefSyncRaf2 = null;
    };
    const rootAttrObserver =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => {
            if (!visibleRef.current || host.getSnapshot() !== "following")
              return;
            cancelPrefSync();
            host.layoutChanged({ smooth: false });
            prefSyncRaf1 = window.requestAnimationFrame(() => {
              prefSyncRaf1 = null;
              host.layoutChanged({ smooth: false });
              prefSyncRaf2 = window.requestAnimationFrame(() => {
                prefSyncRaf2 = null;
                host.layoutChanged({ smooth: false });
              });
            });
          });
    rootAttrObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [
        "data-assistant-message-style",
        "data-transcript-width",
        "data-transcript-size",
      ],
    });

    viewport.dataset.followMode = host.getSnapshot();

    return () => {
      host.pointerIntent(false);
      host.touchIntent(false);
      unregisterLayoutLock();
      scrollJumpCoalescer.cancel();
      cancelPrefSync();
      rootAttrObserver?.disconnect();
      observer?.disconnect();
      viewport.removeEventListener("scroll", onScroll, true);
      viewport.removeEventListener("scrollend", onScrollEnd);
      viewport.removeEventListener("wheel", onWheel);
      viewport.removeEventListener("keydown", onKeyDown);
      viewport.removeEventListener("click", onSemanticIntent, true);
      viewport.removeEventListener("selectstart", onSelectStart);
      viewport.removeEventListener("pointerdown", onPointerDown);
      viewport.removeEventListener("mousedown", onPointerDown);
      viewport.removeEventListener("touchstart", onTouchStart);
      viewport.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("mouseup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("blur", onPointerUp);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [
    effectiveVisible,
    flushPersist,
    host,
    schedulePersist,
    service,
    stopStabilization,
    syncScrolledPastScreen,
  ]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!effectiveVisible || !readyRef.current || !viewport || deferScrollRestore) return;
    host.syncObservedGeometry(viewport);
    syncScrolledPastScreen(viewport);
  }, [effectiveVisible, deferScrollRestore, host, syncScrolledPastScreen]);

  const wasHiddenBeforeLayoutRef = useRef(!effectiveVisible);
  const wasBaselineAuthoritativeRef = useRef(baselineAuthoritative);
  const wasBaselineRevisionRef = useRef(baselineRevision);

  useLayoutEffect(() => {
    if (!effectiveVisible) {
      scrolledDuringExitRef.current = null;
      wasHiddenBeforeLayoutRef.current = true;
      wasBaselineAuthoritativeRef.current = baselineAuthoritative;
      wasBaselineRevisionRef.current = baselineRevision;
      sendAlignedRevisionRef.current = null;
      pendingOpenRef.current = null;
      pendingOpenFitCheckRef.current = null;
      host.markHidden();
      flushPersist(false);
      stopStabilization();
      return;
    }
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content || !ready || !threadId) {
      wasBaselineAuthoritativeRef.current = baselineAuthoritative;
      wasBaselineRevisionRef.current = baselineRevision;
      return;
    }
    // Leave an already mounted viewport in place. Input and resize observers
    // are live, so scrolling during the exit still updates the follow mode.
    if (
      deferScrollRestore &&
      restoredTarget.current?.completed &&
      restoredTarget.current.viewport === viewport &&
      restoredTarget.current.threadId === threadId
    ) return;
    const returningFromHidden = wasHiddenBeforeLayoutRef.current;
    wasHiddenBeforeLayoutRef.current = false;
    const authoritativeJustSettled =
      (!wasBaselineAuthoritativeRef.current && baselineAuthoritative) ||
      (baselineAuthoritative &&
        wasBaselineRevisionRef.current !== baselineRevision);
    wasBaselineAuthoritativeRef.current = baselineAuthoritative;
    wasBaselineRevisionRef.current = baselineRevision;
    const readerMoved = scrolledDuringExitRef.current === threadId;
    scrolledDuringExitRef.current = null;
    if (readerMoved) {
      // A new position, even zero, wins over the saved anchor before scrollend.
      flushPersist(true);
      return;
    }
    const returningFromPart = returningFromPartRef.current;
    if (detachedOverride || suppressScrollRestore) {
      if (!returningFromPart || threadScrollStore.read(threadId)?.mode !== "detached") return;
    }
    if (returningFromPart && restoredTarget.current?.completed) restoredTarget.current = null;

    const pendingOpen =
      pendingOpenRef.current?.threadId === threadId ? pendingOpenRef.current : null;
    if (pendingOpen) {
      pendingOpenRef.current = null;
      const row = viewport.querySelector<HTMLElement>(
        `[data-chat-message="${CSS.escape(pendingOpen.messageId)}"]`,
      );
      const hasLaterRows = Boolean(restoreHandleRef?.current?.hasLaterRows());
      const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
      const fitsAtBottom =
        !hasLaterRows &&
        (maxScrollTop <= 0 ||
          (row !== null && messageFitsAtLiveBottom(viewport, row, false)));
      if (fitsAtBottom) {
        pendingOpenFitCheckRef.current = null;
        stopStabilization();
        yieldProgrammaticLayoutScroll(viewport);
        writeSnapshotNow(threadId, { mode: "following", scrollTop: maxScrollTop });
        restoredTarget.current = {
          viewport,
          threadId,
          completed: true,
          anchorAligned: true,
          passes: MAX_RESTORE_PASSES,
        };
        if (
          host.getSnapshot() !== "following" ||
          !computeLiveScrollState(viewport).isAtLiveBottom
        ) {
          host.promptSubmitted({ smooth: false, pinToBottom: true });
          viewport.scrollTop = maxScrollTop;
          host.syncObservedGeometry(viewport);
          syncScrolledPastScreen(viewport);
        }
        return;
      }
      pendingOpenFitCheckRef.current =
        row === null ? { threadId, messageId: pendingOpen.messageId } : null;
      stopStabilization();
      yieldProgrammaticLayoutScroll(viewport);
      writeSnapshotNow(threadId, {
        mode: "detached",
        scrollTop: viewport.scrollTop,
        anchor: { messageId: pendingOpen.messageId, offset: pendingOpen.offset },
      });
      restoredTarget.current = null;
    }

    const current = restoredTarget.current;
    const sameTarget =
      current?.viewport === viewport && current.threadId === threadId;

    const saved = threadScrollStore.read(threadId);
    if (saved && saved.mode === "detached") {
      const scrollPreserved =
        saved.scrollTop <= 2 ||
        Math.abs(viewport.scrollTop - saved.scrollTop) <= 8 ||
        viewport.scrollTop > 0;
      if (sameTarget && current.completed && scrollPreserved) {
        // Kept-alive pane returned to view with scrollTop already intact:
        // sync observed geometry without writing scrollTop.
        const stab = stabilizationRef.current;
        if (
          stab &&
          stab.threadId === threadId &&
          !current.anchorAligned &&
          saved.anchor
        ) {
          const retry = applyRestoredTarget(viewport, saved);
          stab.lastScrollTop = viewport.scrollTop;
          stab.lastScrollHeight = viewport.scrollHeight;
          host.syncObservedGeometry(viewport);
          syncScrolledPastScreen(viewport);
          if (retry.anchorAligned) {
            current.anchorAligned = true;
            stab.anchorAligned = true;
          }
        } else {
          host.syncObservedGeometry(viewport);
          syncScrolledPastScreen(viewport);
        }
        return;
      }

      const prevPasses = sameTarget ? current.passes : 0;
      host.scrollIntent("away");
      const result = applyRestoredTarget(viewport, saved);
      const pendingFit =
        pendingOpenFitCheckRef.current?.threadId === threadId
          ? pendingOpenFitCheckRef.current
          : null;
      if (pendingFit && result.anchorAligned) {
        pendingOpenFitCheckRef.current = null;
        const mountedRow = viewport.querySelector<HTMLElement>(
          `[data-chat-message="${CSS.escape(pendingFit.messageId)}"]`,
        );
        const hasLaterRows = Boolean(restoreHandleRef?.current?.hasLaterRows());
        const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
        if (
          !hasLaterRows &&
          (maxScrollTop <= 0 ||
            (mountedRow !== null && messageFitsAtLiveBottom(viewport, mountedRow, false)))
        ) {
          stopStabilization();
          writeSnapshotNow(threadId, { mode: "following", scrollTop: maxScrollTop });
          restoredTarget.current = {
            viewport,
            threadId,
            completed: true,
            anchorAligned: true,
            passes: MAX_RESTORE_PASSES,
          };
          host.promptSubmitted({ smooth: false, pinToBottom: true });
          viewport.scrollTop = maxScrollTop;
          host.syncObservedGeometry(viewport);
          syncScrolledPastScreen(viewport);
          return;
        }
      }
      host.syncObservedGeometry(viewport);
      syncScrolledPastScreen(viewport);
      latestSnapshotRef.current = {
        threadId,
        state: {
          mode: "detached",
          scrollTop: saved.scrollTop,
          ...(saved.anchor ? { anchor: saved.anchor } : {}),
        },
      };

      const nextPasses = prevPasses + 1;
      const needsMorePasses =
        result.needsRenderPass && nextPasses < MAX_RESTORE_PASSES;
      restoredTarget.current = {
        viewport,
        threadId,
        completed: !needsMorePasses,
        anchorAligned: result.anchorAligned,
        passes: nextPasses,
      };

      if (needsMorePasses) {
        setRestorePass((count) => count + 1);
      } else {
        returningFromPartRef.current = false;
        startStabilization(
          viewport,
          content,
          threadId,
          saved,
          result.anchorAligned,
        );
      }
      return;
    }

    returningFromPartRef.current = false;
    restoredTarget.current = {
      viewport,
      threadId,
      completed: true,
      anchorAligned: true,
      passes: MAX_RESTORE_PASSES,
    };
    if (returningFromHidden || !sameTarget || authoritativeJustSettled) {
      host.requestInstantSync();
      sendAlignedRevisionRef.current = null;
      if (!host.convergeFollowingForLayout()) {
        host.layoutChanged({ smooth: false });
      }
      syncScrolledPastScreen(viewport);
    } else if (sendAlignedRevisionRef.current === `${threadId}:${contentRevision}`) {
      sendAlignedRevisionRef.current = null;
    } else {
      sendAlignedRevisionRef.current = null;
      host.layoutChanged();
    }
    if (!saved) {
      const maxScrollTop = Math.max(
        0,
        viewport.scrollHeight - viewport.clientHeight,
      );
      latestSnapshotRef.current = {
        threadId,
        state: { mode: "following", scrollTop: maxScrollTop },
      };
    }
  }, [
    applyRestoredTarget,
    baselineAuthoritative,
    baselineRevision,
    computeLiveScrollState,
    contentRevision,
    detachedOverride,
    flushPersist,
    host,
    ready,
    restoreHandleRef,
    restorePass,
    threadId,
    startStabilization,
    stopStabilization,
    suppressScrollRestore,
    deferScrollRestore,
    syncScrolledPastScreen,
    writeSnapshotNow,
    effectiveVisible,
  ]);

  const detach = useCallback(() => {
    pendingOpenRef.current = null;
    pendingOpenFitCheckRef.current = null;
    stopStabilization();
    const viewport = viewportRef.current;
    yieldProgrammaticLayoutScroll(viewport);
    if (viewport && threadIdRef.current) {
      restoredTarget.current = {
        viewport,
        threadId: threadIdRef.current,
        completed: true,
        anchorAligned: true,
        passes: MAX_RESTORE_PASSES,
      };
    }
    host.scrollIntent("away");
  }, [host, stopStabilization]);

  /**
   * Opens the conversation at a message instead of where it was left. Deferred to the next layout pass so the unread
   * divider and expanded reply are in the DOM before measuring whether the unread range fits from the live bottom;
   * stays following at the end when it fits, otherwise restores onto the message before paint.
   */
  const openAtMessage = useCallback(
    (messageId: string, offset: number) => {
      const currentThreadId = threadIdRef.current;
      if (!viewportRef.current || !currentThreadId) return;
      pendingOpenRef.current = { threadId: currentThreadId, messageId, offset };
      setRestorePass((count) => count + 1);
    },
    [],
  );

  const scrollToBottom = useCallback(() => {
    pendingOpenRef.current = null;
    pendingOpenFitCheckRef.current = null;
    stopStabilization();
    const snappedWindow = Boolean(restoreHandleRef?.current?.snapToLiveTail());
    const viewport = viewportRef.current;
    yieldProgrammaticLayoutScroll(viewport);
    const currentThreadId = threadIdRef.current;
    if (viewport && currentThreadId) {
      restoredTarget.current = {
        viewport,
        threadId: currentThreadId,
        completed: true,
        anchorAligned: true,
        passes: MAX_RESTORE_PASSES,
      };
    }
    if (!viewport) {
      host.promptSubmitted({ smooth: false, pinToBottom: true });
      if (currentThreadId) {
        writeSnapshotNow(currentThreadId, { mode: "following", scrollTop: 0 });
      }
      return;
    }
    const maxScrollTop = Math.max(
      0,
      viewport.scrollHeight - viewport.clientHeight,
    );
    const distance = Math.max(0, maxScrollTop - viewport.scrollTop);
    const useSmooth =
      !snappedWindow &&
      !prefersReducedScrollMotion() &&
      viewport.clientHeight > 0 &&
      distance > 1 &&
      distance <= viewport.clientHeight * 3 &&
      typeof viewport.scrollTo === "function";

    updateScrolledPastScreen(false);
    if (useSmooth) {
      host.beginSmoothJumpToEnd();
      viewport.scrollTo({ top: maxScrollTop, behavior: "smooth" });
      if (currentThreadId) {
        writeSnapshotNow(currentThreadId, {
          mode: "following",
          scrollTop: maxScrollTop,
        });
      }
      return;
    }

    host.promptSubmitted({ smooth: false, pinToBottom: true });
    viewport.scrollTop = maxScrollTop;
    host.syncObservedGeometry(viewport);
    syncScrolledPastScreen(viewport);
    if (currentThreadId) {
      writeSnapshotNow(currentThreadId, {
        mode: "following",
        scrollTop: viewport.scrollTop,
      });
    }
  }, [
    host,
    restoreHandleRef,
    stopStabilization,
    syncScrolledPastScreen,
    updateScrolledPastScreen,
    writeSnapshotNow,
  ]);

  const syncProgrammaticScroll = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport || !visibleRef.current) return;
    // Older messages mount at a provisional height, so what they add next must not start a glide.
    host.requestInstantSync();
    host.syncObservedGeometry(viewport);
    syncScrolledPastScreen(viewport);
  }, [host, syncScrolledPastScreen]);

  const convergeFollowingScroll = useCallback(
    (latestUserRowEl?: HTMLElement | null) => {
      if (detachedOverrideRef.current || stabilizationRef.current) return false;
      return host.convergeFollowingForLayout(latestUserRowEl);
    },
    [host],
  );

  return useMemo(
    () => ({
      viewportRef,
      contentRef,
      followEndMode,
      isTopAnchored,
      isAtLiveBottom,
      isChasing,
      getLiveScrollState,
      justSentWhileDetached,
      detach,
      openAtMessage,
      syncProgrammaticScroll,
      convergeFollowingScroll,
      scrolledPastScreen,
      scrollToBottom,
    }),
    [
      convergeFollowingScroll,
      detach,
      followEndMode,
      getLiveScrollState,
      isAtLiveBottom,
      isChasing,
      isTopAnchored,
      justSentWhileDetached,
      openAtMessage,
      scrollToBottom,
      scrolledPastScreen,
      syncProgrammaticScroll,
    ],
  );
}
