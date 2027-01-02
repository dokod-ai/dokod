import { createPortal } from "react-dom";
import { dokoAppearance, dokoIcon, HERO_MAX_DPR } from "../domain/assistant-avatar/flowAppearance";
import type { FlowActor } from "../domain/assistant-avatar/flowActor.js";
import type { FlowSignal } from "../domain/assistant-avatar/flowSignal";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { useSnapshot } from "valtio";
import { useDocumentDarkTheme } from "../../../shared/useDocumentDarkTheme";
import {
  isSplitTransitionActive,
  subscribeSplitTransitionEnd,
} from "../../../shared/splitTransition";
import { isWindowFocused, subscribeWindowFocus } from "../../../shared/windowFocus";
import { assistantIdentityProfileStore, resolveAssistantAvatar } from "../domain/assistantIdentity";
import { personaCatIcon, type PersonaCat } from "../domain/personaCats";
import { PendingPersonaAvatar } from "./CompactPersonaAvatar";
import { useConfirmedPersonaCat } from "./useCurrentPersonaCat";
import {
  AVATAR_COLOR_BY_ID,
  AVATAR_VIEWBOX_FULL,
  AVATAR_VIEWBOX_TIGHT,
  DEFAULT_AVATAR_COLOR,
  normalizePointerDelta,
  sampleStaticAssistantFrame,
  type AssistantAvatarAmbientCycleMode,
  type AssistantAvatarColorId,
  type AssistantAvatarStateId,
  type AssistantWorkActivity,
} from "../domain/assistant-avatar";
import { CAT_HEAD_PATH } from "../domain/assistant-avatar/catGeometry";
import {
  CatAvatarDirector,
  sampleStaticCatPose,
  type CatAvatarPose,
} from "../domain/assistant-avatar/catChoreography";
import {
  AVATAR_INTERACTION_BOOST_MS,
  AVATAR_MAX_DT_SECONDS,
  AVATAR_POINTER_BOOST_MS,
  AVATAR_TICK_MIN_INTERVAL_MS,
  AVATAR_TRANSITION_BOOST_MS,
  createAvatarCadenceController,
  createAvatarFrameScheduler,
  createIdleDormancyController,
  resolveAvatarCanvasDpr,
  stepAvatarDirector,
  type AvatarBaseFrameTier,
  type AvatarCadenceController,
  type AvatarFrameSubscriber,
  type IdleDormancyController,
} from "../domain/assistant-avatar/avatarTicker";
import { renderCatAvatarCanvas } from "../domain/assistant-avatar/catRenderer";
import type { CatHeadset } from "../domain/assistant-avatar/catHeadset";
import type { CatNameCard } from "../domain/assistant-avatar/catNameCard";

export type { AssistantAvatarAmbientCycleMode, AssistantWorkActivity };

export interface AssistantAvatarProps {
  readonly flowSignal?: FlowSignal;
  readonly colorId?: AssistantAvatarColorId;
  /** The cat of the persona in use. The black doko when left out. */
  readonly cat?: PersonaCat;
  readonly size?: number;
  readonly state?: AssistantAvatarStateId;
  /** Semantic live work activity (overrides idle state with work-matched curated motion rotation). */
  readonly activity?: AssistantWorkActivity;
  /** Put on when given, taken off when no longer given. */
  readonly callActive?: boolean;
  readonly headset?: CatHeadset;
  /** Held out when given, put away when no longer given. */
  readonly nameCard?: CatNameCard;
  readonly pointedControl?: "call" | "settings";
  /** Ambient curated rotation while resting in idle (empty state, right rail & chat avatars). */
  readonly ambientCycle?: AssistantAvatarAmbientCycleMode | false;
  /** Optional deterministic stagger seed (e.g. runId/messageId) so sibling avatars don't lockstep. */
  readonly cycleSeed?: string;
  readonly animated?: boolean;
  readonly animateOnHover?: boolean;
  readonly followPointer?: boolean;
  readonly interactive?: boolean;
  readonly idleMischief?: boolean;
  readonly viewBoxMode?: "tight" | "full";
  /**
   * Render resting/stopped frames in the centered front-facing initial pose.
   * Defaults to true for animated, hover-animated, ambient-cycling, or activity-driven avatars.
   */
  readonly frontFacing?: boolean;
  readonly ariaLabel?: string;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly onClick?: () => void;
}

/* ---------------- Shared rAF ticker, IntersectionObserver, and Pointer tracker ---------------- */

const SHARED_TYPING_IDLE_MS = 500;
/** Threshold below which avatars render as ultra-crisp head-only compact SVG icons. */
const CAT_CANVAS_MIN_SIZE = 40;
/**
 * Oversized bleed multipliers for the Canvas 2D drawing surface relative to the logical `size` slot.
 * Ensures the short tail's full outward reach (-180 scene units), bounce, and ultrabook never clip
 * against canvas bounds while keeping the cat head large and prominent.
 */
const CAT_CANVAS_BLEED_X = 1.62;
const CAT_CANVAS_BLEED_Y = 1.38;

let sharedLayoutEpoch = 0;
let sharedScrolling = false;
let sharedScrollEpochTimer: ReturnType<typeof setTimeout> | null = null;
let sharedTyping = false;
let sharedTypingTimer: ReturnType<typeof setTimeout> | null = null;
let sharedGlobalListenersAttached = false;

function bumpSharedLayoutEpoch() {
  sharedLayoutEpoch += 1;
}

function isEditableTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA";
}

function isPageInBackground(): boolean {
  return (
    !isWindowFocused() ||
    (typeof document !== "undefined" && document.visibilityState !== "visible")
  );
}

function isSharedTickerPaused(): boolean {
  return sharedScrolling || isPageInBackground();
}

function isSharedTickerSuspended(): boolean {
  return sharedTyping || isSharedTickerPaused();
}

const sharedSuspendListeners = new Set<(suspended: boolean) => void>();
const pendingResumeFlushers = new Set<() => void>();

function notifySharedSuspendState() {
  const suspended = isSharedTickerSuspended();
  for (const listener of [...sharedSuspendListeners]) {
    listener(suspended);
  }
  if (!suspended && pendingResumeFlushers.size > 0) {
    const flushers = [...pendingResumeFlushers];
    pendingResumeFlushers.clear();
    for (const flush of flushers) {
      flush();
    }
    syncSharedGlobalListeners();
  }
}

const sharedFrameScheduler = createAvatarFrameScheduler({
  isSuspended: isSharedTickerSuspended,
  onSubscribersChange: () => syncSharedGlobalListeners(),
});

/**
 * The hero's own frames. A streaming reply scrolls the page for as long as the job
 * runs, so scrolling and typing elsewhere must not hold up the cat that acts it out.
 * Only a page in the background does.
 */
const heroFrameScheduler = createAvatarFrameScheduler({
  isSuspended: isPageInBackground,
  onSubscribersChange: () => syncSharedGlobalListeners(),
});

const HERO_FRAME_INTERVAL_MS = 1000 / 60;
const HERO_TYPING_INTERVAL_MS = 1000 / 10;
/** Two frames. A shorter pause of the resting hero is not worth taking. */
const HERO_MIN_REST_MS = 2 * HERO_FRAME_INTERVAL_MS;
/** The longest time the hero goes without looking whether something is due. */
const HERO_MAX_REST_MS = 10_000;

function syncFrameSuspension(notifyPause: boolean) {
  sharedFrameScheduler.setSuspended(isSharedTickerSuspended(), notifyPause);
  heroFrameScheduler.setSuspended(isPageInBackground(), notifyPause);
}

function handleSharedScroll() {
  if (!sharedScrolling) {
    sharedScrolling = true;
    sharedFrameScheduler.setSuspended(true, true);
    notifySharedSuspendState();
  }
  if (sharedScrollEpochTimer !== null) clearTimeout(sharedScrollEpochTimer);
  sharedScrollEpochTimer = setTimeout(() => {
    sharedScrollEpochTimer = null;
    sharedScrolling = false;
    sharedLayoutEpoch += 1;
    sharedFrameScheduler.setSuspended(isSharedTickerSuspended(), false);
    notifySharedSuspendState();
  }, 150);
}

function pauseSharedTickerForTyping() {
  if (!sharedTyping) {
    sharedTyping = true;
    sharedFrameScheduler.setSuspended(true, false);
    notifySharedSuspendState();
  }
  if (sharedTypingTimer !== null) clearTimeout(sharedTypingTimer);
  sharedTypingTimer = setTimeout(() => {
    sharedTypingTimer = null;
    sharedTyping = false;
    sharedFrameScheduler.setSuspended(isSharedTickerSuspended(), false);
    notifySharedSuspendState();
  }, SHARED_TYPING_IDLE_MS);
}

function handleSharedTypingKeyDown(event: KeyboardEvent) {
  if (
    event.key === "Shift" ||
    event.key === "Control" ||
    event.key === "Alt" ||
    event.key === "Meta" ||
    event.key === "CapsLock" ||
    event.key === "Escape" ||
    event.key === "Tab"
  ) {
    return;
  }
  if (!isEditableTypingTarget(event.target)) return;
  // Typing is an input to the selected ear and listening gestures. Keep normal
  // typing suspension for every other surface and for the classic character.
  if (event.target instanceof Element && event.target.closest(".chat-input-shell") &&
      document.querySelector(".dokod-muse-profile [data-flow-scene]")) return;
  pauseSharedTickerForTyping();
}

function handleSharedTypingInput(event: Event) {
  if (!isEditableTypingTarget(event.target)) return;
  // Typing is an input to the selected ear and listening gestures. Keep normal
  // typing suspension for every other surface and for the classic character.
  if (event.target instanceof Element && event.target.closest(".chat-input-shell") &&
      document.querySelector(".dokod-muse-profile [data-flow-scene]")) return;
  pauseSharedTickerForTyping();
}

function handleDocumentVisibilityChange() {
  if (typeof document === "undefined") return;
  syncFrameSuspension(document.visibilityState !== "visible");
  notifySharedSuspendState();
}

let unsubscribeSharedWindowFocus: (() => void) | null = null;

function handleSharedWindowFocusChange() {
  syncFrameSuspension(!isWindowFocused());
  notifySharedSuspendState();
}

function syncSharedGlobalListeners() {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const needsListeners =
    sharedFrameScheduler.subscriberCount > 0 ||
    heroFrameScheduler.subscriberCount > 0 ||
    pendingResumeFlushers.size > 0;
  if (needsListeners && !sharedGlobalListenersAttached) {
    sharedGlobalListenersAttached = true;
    window.addEventListener("resize", bumpSharedLayoutEpoch, { passive: true });
    window.addEventListener("scroll", handleSharedScroll, { passive: true, capture: true });
    window.addEventListener("keydown", handleSharedTypingKeyDown, { passive: true, capture: true });
    window.addEventListener("input", handleSharedTypingInput, { passive: true, capture: true });
    document.addEventListener("visibilitychange", handleDocumentVisibilityChange);
    unsubscribeSharedWindowFocus = subscribeWindowFocus(handleSharedWindowFocusChange);
    syncFrameSuspension(false);
    notifySharedSuspendState();
  } else if (!needsListeners && sharedGlobalListenersAttached) {
    sharedGlobalListenersAttached = false;
    window.removeEventListener("resize", bumpSharedLayoutEpoch);
    window.removeEventListener("scroll", handleSharedScroll, { capture: true });
    window.removeEventListener("keydown", handleSharedTypingKeyDown, { capture: true });
    window.removeEventListener("input", handleSharedTypingInput, { capture: true });
    document.removeEventListener("visibilitychange", handleDocumentVisibilityChange);
    unsubscribeSharedWindowFocus?.();
    unsubscribeSharedWindowFocus = null;
    if (sharedScrollEpochTimer !== null) {
      clearTimeout(sharedScrollEpochTimer);
      sharedScrollEpochTimer = null;
    }
    if (sharedTypingTimer !== null) {
      clearTimeout(sharedTypingTimer);
      sharedTypingTimer = null;
    }
    sharedScrolling = false;
    sharedTyping = false;
    for (const scheduler of [sharedFrameScheduler, heroFrameScheduler]) {
      scheduler.setSuspended(false, false);
      scheduler.stop();
    }
    notifySharedSuspendState();
  }
}

interface AvatarLeaseCandidate {
  readonly id: number;
  priority: number;
  /** Animates next to the winner. Only for the hero, at work or finishing a move. */
  keepsFrames: boolean;
  readonly order: number;
  granted: boolean;
  readonly onLeaseChange: (granted: boolean) => void;
}

/**
 * The longest move the hero finishes next to an open dialog: 0.42s to put its switches away,
 * or a 0.56s blend into another form or from the landing back to its work.
 */
const AVATAR_FINISH_MS = 700;
/** The longest ending once the work is over: 3.05s for a failure and the 0.56s blend to rest. */
const AVATAR_WORK_ENDING_MS = 3_700;

let nextAvatarLeaseId = 1;
let nextAvatarLeaseOrder = 1;
const avatarLeaseCandidates = new Map<number, AvatarLeaseCandidate>();

/**
 * Enforces that ONE AssistantAvatar animates across the entire page. Higher
 * priority wins (hovered > dialog > active work > large hero > secondary idle),
 * with ties broken by most recently activated instance. Only the hero may move
 * next to it, while it acts out work or finishes a move, so that a dialog does
 * not freeze it halfway.
 */
function reconcileAvatarLease(): void {
  let winner: AvatarLeaseCandidate | null = null;
  for (const candidate of avatarLeaseCandidates.values()) {
    if (
      !winner ||
      candidate.priority > winner.priority ||
      (candidate.priority === winner.priority && candidate.order > winner.order)
    ) {
      winner = candidate;
    }
  }
  for (const candidate of avatarLeaseCandidates.values()) {
    const nextGranted = candidate === winner || candidate.keepsFrames;
    if (candidate.granted !== nextGranted) {
      candidate.granted = nextGranted;
      candidate.onLeaseChange(nextGranted);
    }
  }
}

function registerAvatarAnimationLease(
  priority: number,
  onLeaseChange: (granted: boolean) => void,
): {
  readonly id: number;
  readonly granted: boolean;
  readonly updatePriority: (nextPriority: number, keepsFrames: boolean) => void;
  readonly release: () => void;
} {
  const id = nextAvatarLeaseId++;
  const candidate: AvatarLeaseCandidate = {
    id,
    priority,
    keepsFrames: false,
    order: nextAvatarLeaseOrder++,
    granted: false,
    onLeaseChange,
  };
  avatarLeaseCandidates.set(id, candidate);
  reconcileAvatarLease();
  return {
    id,
    get granted() {
      return candidate.granted;
    },
    updatePriority: (nextPriority: number, keepsFrames: boolean) => {
      if (candidate.priority === nextPriority && candidate.keepsFrames === keepsFrames) return;
      candidate.priority = nextPriority;
      candidate.keepsFrames = keepsFrames;
      reconcileAvatarLease();
    },
    release: () => {
      if (!avatarLeaseCandidates.delete(id)) return;
      reconcileAvatarLease();
    },
  };
}

function subscribeFrame(subscriber: AvatarFrameSubscriber, liveHero: boolean): () => void {
  return (liveHero ? heroFrameScheduler : sharedFrameScheduler).subscribe(subscriber);
}

const HIDDEN_ANCESTOR_SELECTOR = "[inert]";
const CLASS_WATCHED_ANCESTOR_SELECTOR =
  ".dokod-workbench-base, .contents, .invisible";

function isElementEffectivelyVisible(el: Element, intersecting: boolean): boolean {
  if (!intersecting) return false;
  if (typeof document !== "undefined" && document.visibilityState !== "visible") return false;
  if (el.parentElement?.closest(HIDDEN_ANCESTOR_SELECTOR)) return false;
  if (
    typeof (el as Element & { checkVisibility?: (opts?: { checkVisibilityCSS?: boolean }) => boolean })
      .checkVisibility === "function"
  ) {
    return (
      el as Element & { checkVisibility: (opts?: { checkVisibilityCSS?: boolean }) => boolean }
    ).checkVisibility({ checkVisibilityCSS: true });
  }
  return true;
}

const visibilityCallbacks = new WeakMap<Element, (intersecting: boolean) => void>();
let sharedObserver: IntersectionObserver | null = null;
const visibilityRecheckListeners = new Set<() => void>();

function notifyVisibilityRecheck() {
  for (const listener of visibilityRecheckListeners) listener();
}

function subscribeDocumentVisibilityRecheck(listener: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  if (visibilityRecheckListeners.size === 0) {
    document.addEventListener("visibilitychange", notifyVisibilityRecheck);
  }
  visibilityRecheckListeners.add(listener);
  return () => {
    visibilityRecheckListeners.delete(listener);
    if (visibilityRecheckListeners.size === 0) {
      document.removeEventListener("visibilitychange", notifyVisibilityRecheck);
    }
  };
}

function observeVisibility(el: Element, cb: (visible: boolean) => void): () => void {
  let intersecting = true;
  let lastVisible: boolean | null = null;
  let pendingAfterSplit = false;

  const emit = () => {
    if (isSplitTransitionActive()) {
      pendingAfterSplit = true;
      return;
    }
    const next = isElementEffectivelyVisible(el, intersecting);
    if (next !== lastVisible) {
      lastVisible = next;
      cb(next);
    }
  };

  if (typeof IntersectionObserver !== "undefined") {
    if (!sharedObserver) {
      sharedObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          visibilityCallbacks.get(entry.target)?.(entry.isIntersecting);
        }
      });
    }
    visibilityCallbacks.set(el, (nextIntersecting) => {
      intersecting = nextIntersecting;
      emit();
    });
    sharedObserver.observe(el);
  }

  let mutationRafId: number | null = null;
  const scheduleEmit = () => {
    if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
      emit();
      return;
    }
    if (mutationRafId !== null) return;
    mutationRafId = window.requestAnimationFrame(() => {
      mutationRafId = null;
      emit();
    });
  };

  let mutationObserver: MutationObserver | null = null;
  if (typeof MutationObserver !== "undefined") {
    let node: Element | null = el.parentElement;
    while (node && node !== document.body && node !== document.documentElement) {
      if (!mutationObserver) {
        mutationObserver = new MutationObserver(scheduleEmit);
      }
      if (node.matches(CLASS_WATCHED_ANCESTOR_SELECTOR)) {
        mutationObserver.observe(node, {
          attributes: true,
          attributeFilter: ["inert", "hidden", "data-open", "class"],
        });
      } else {
        mutationObserver.observe(node, {
          attributes: true,
          attributeFilter: ["inert", "hidden"],
        });
      }
      node = node.parentElement;
    }
  }

  const unsubscribeDocVisibility = subscribeDocumentVisibilityRecheck(emit);
  const unsubscribeSplit = subscribeSplitTransitionEnd(() => {
    if (!pendingAfterSplit) return;
    pendingAfterSplit = false;
    scheduleEmit();
  });

  scheduleEmit();

  return () => {
    if (mutationRafId !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(mutationRafId);
      mutationRafId = null;
    }
    visibilityCallbacks.delete(el);
    sharedObserver?.unobserve(el);
    mutationObserver?.disconnect();
    unsubscribeDocVisibility();
    unsubscribeSplit();
  };
}

/** Single shared global pointer tracker so every live followPointer avatar reacts immediately. */
const sharedPointer = {
  x: 0,
  y: 0,
  active: false,
  lastMoveMs: 0,
  listeners: 0,
};
const pointerMoveListeners = new Set<() => void>();

function handleGlobalPointerMove(event: PointerEvent) {
  if (event.pointerType === "touch") return;
  sharedPointer.x = event.clientX;
  sharedPointer.y = event.clientY;
  sharedPointer.active = true;
  sharedPointer.lastMoveMs = performance.now();
  for (const listener of pointerMoveListeners) {
    listener();
  }
}

function handleGlobalPointerLeave() {
  sharedPointer.active = false;
}

function retainPointerTracker(onPointerMove?: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  if (sharedPointer.listeners === 0) {
    window.addEventListener("pointermove", handleGlobalPointerMove, { passive: true });
    document.addEventListener("pointerleave", handleGlobalPointerLeave);
    window.addEventListener("blur", handleGlobalPointerLeave);
  }
  sharedPointer.listeners += 1;
  if (onPointerMove) {
    pointerMoveListeners.add(onPointerMove);
  }
  return () => {
    if (onPointerMove) {
      pointerMoveListeners.delete(onPointerMove);
    }
    sharedPointer.listeners -= 1;
    if (sharedPointer.listeners <= 0) {
      sharedPointer.listeners = 0;
      window.removeEventListener("pointermove", handleGlobalPointerMove);
      document.removeEventListener("pointerleave", handleGlobalPointerLeave);
      window.removeEventListener("blur", handleGlobalPointerLeave);
    }
  };
}

const POINTER_IDLE_RELEASE_MS = 4500;

let sharedReducedMotionQuery: MediaQueryList | null = null;
const reducedMotionListeners = new Set<() => void>();

function notifyReducedMotion() {
  for (const listener of reducedMotionListeners) listener();
}

function subscribeReducedMotion(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  if (!sharedReducedMotionQuery) {
    sharedReducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  }
  if (reducedMotionListeners.size === 0) {
    sharedReducedMotionQuery.addEventListener("change", notifyReducedMotion);
  }
  reducedMotionListeners.add(listener);
  return () => {
    reducedMotionListeners.delete(listener);
    if (reducedMotionListeners.size === 0 && sharedReducedMotionQuery) {
      sharedReducedMotionQuery.removeEventListener("change", notifyReducedMotion);
    }
  };
}

function getReducedMotionSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  if (!sharedReducedMotionQuery) {
    sharedReducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  }
  return sharedReducedMotionQuery.matches;
}

function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    () => false,
  );
}

let sharedDprQuery: MediaQueryList | null = null;
const dprListeners = new Set<() => void>();

function attachDprQuery() {
  if (sharedDprQuery) {
    sharedDprQuery.removeEventListener("change", notifyDprChange);
    sharedDprQuery = null;
  }
  if (dprListeners.size === 0 || typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return;
  }
  const dpr = window.devicePixelRatio || 1;
  sharedDprQuery = window.matchMedia(`(resolution: ${dpr}dppx)`);
  sharedDprQuery.addEventListener("change", notifyDprChange);
}

function notifyDprChange() {
  attachDprQuery();
  for (const listener of dprListeners) listener();
}

function subscribeDevicePixelRatio(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const first = dprListeners.size === 0;
  dprListeners.add(listener);
  if (first) attachDprQuery();
  return () => {
    dprListeners.delete(listener);
    if (dprListeners.size === 0) attachDprQuery();
  };
}

function getDevicePixelRatioSnapshot(): number {
  return typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
}

function useDevicePixelRatio(): number {
  return useSyncExternalStore(
    subscribeDevicePixelRatio,
    getDevicePixelRatioSnapshot,
    () => 1,
  );
}

/* ---------------- Compact head-only SVG renderer (size < 40px) ---------------- */

const CompactCatSvgAvatar = memo(function CompactCatSvgAvatar({
  colorId = DEFAULT_AVATAR_COLOR,
  size = 24,
  state = "idle",
  activity,
  viewBoxMode = "tight",
  frontFacing = true,
  ariaLabel,
  className,
  style,
  onClick,
}: AssistantAvatarProps) {
  const rawUid = useId();
  const uid = useMemo(() => `assistant-avatar-${rawUid.replace(/[^a-zA-Z0-9_-]/g, "")}`, [rawUid]);
  const color = AVATAR_COLOR_BY_ID.get(colorId) ?? AVATAR_COLOR_BY_ID.get(DEFAULT_AVATAR_COLOR)!;

  const restFrame = useMemo(
    () =>
      sampleStaticAssistantFrame({
        frontFacing,
      }),
    [frontFacing],
  );

  const vb = viewBoxMode === "full" ? AVATAR_VIEWBOX_FULL : AVATAR_VIEWBOX_TIGHT;
  const bodyClipId = `${uid}-clip`;
  const bodyGradId = color.gradientStops ? `${uid}-body-grad` : null;
  const bodyFill = bodyGradId ? `url(#${bodyGradId})` : color.bodyFill;
  const bodyPath = restFrame.bodyPath || CAT_HEAD_PATH;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`${-vb} ${-vb} ${vb * 2} ${vb * 2}`}
      role={ariaLabel ? "img" : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
      data-avatar-state={state}
      data-avatar-activity={activity ?? "idle"}
      className={className}
      style={{
        display: "block",
        width: size,
        height: size,
        flexShrink: 0,
        overflow: "visible",
        contain: "size layout style",
        cursor: onClick ? "pointer" : undefined,
        ...style,
      }}
      onClick={onClick}
    >
      <defs>
        <clipPath id={bodyClipId}>
          <path d={bodyPath} />
        </clipPath>
        {bodyGradId && color.gradientStops ? (
          <radialGradient id={bodyGradId} cx="50%" cy="50%" r="52%" fx="50%" fy="50%">
            {color.gradientStops.map((stop, idx) => (
              <stop key={idx} offset={stop.offset} stopColor={stop.color} />
            ))}
          </radialGradient>
        ) : null}
      </defs>
      <g opacity={restFrame.bodyAlpha}>
        <path d={bodyPath} fill={bodyFill} />
        <g clipPath={`url(#${bodyClipId})`}>
          {restFrame.eyes.map((eye, idx) => (
            <path
              key={idx}
              d={eye.d}
              transform={eye.matrix}
              opacity={eye.alpha}
              fill={color.eyeFill}
            />
          ))}
        </g>
      </g>
    </svg>
  );
});

/* ---------------- Pure Canvas 2D Doko renderer (British Shorthair + Short Tail + Ultrabook) ---------------- */

const CatCanvasAvatar = memo(function CatCanvasAvatar({
  colorId = DEFAULT_AVATAR_COLOR,
  cat,
  size = 84,
  flowSignal,
  pointedControl,
  state = "idle",
  activity,
  callActive,
  headset: headsetToWear,
  nameCard: nameCardToShow,
  ambientCycle = false,
  cycleSeed,
  animated = false,
  animateOnHover = false,
  followPointer: requestedPointer = false,
  interactive = false,
  idleMischief = false,
  viewBoxMode = "tight",
  frontFacing,
  ariaLabel,
  className,
  style,
  onClick,
}: AssistantAvatarProps) {
  const darkTheme = useDocumentDarkTheme();
  const reducedMotion = usePrefersReducedMotion();
  const devicePixelRatio = useDevicePixelRatio();
  const [hovered, setHovered] = useState(false);
  const [isVisible, setIsVisible] = useState(true);
  const [hasAnimationLease, setHasAnimationLease] = useState(false);

  const wrapperRef = useRef<HTMLSpanElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const directorRef = useRef<CatAvatarDirector | null>(null);
  const { form, together } = useSnapshot(dokoAppearance);
  const hero = size === 96 && interactive;
  const custom = form !== "classic";
  const liveHero = hero && custom;
  const followPointer = !custom && requestedPointer;
  const full = form === "full" && interactive;
  const controller = useRef<FlowActor | null>(null);
  const [inDialogue, setInDialogue] = useState(false);
  const [onTrip, setOnTrip] = useState(false);
  const [escPressed, setEscPressed] = useState(false);
  useEffect(() => {
    if (!escPressed) return;
    const timer = setTimeout(() => setEscPressed(false), 105);
    return () => clearTimeout(timer);
  }, [escPressed]);
  // Play affects only this character. The work signal keeps following the
  // conversation while the cat is away, including any pending question.
  // Load the animated rig only at its first live surface. Keep the same
  // controller on changes of coat, appearance or work signal.
  const [play, setPlay] = useState<typeof import("./DokoBubble")>();
  useEffect(() => {
    if (!hero || !custom || play) return;
    let disposed = false;
    void import("./DokoBubble").then(
      loaded => { if (!disposed) setPlay(loaded); },
      () => { /* The avatar can still animate without the play invitation. */ },
    );
    return () => { disposed = true; };
  }, [custom, hero, play]);
  const [rig, setRig] = useState<typeof import("../domain/assistant-avatar/flowActor.js") | null>();
  // Without the animated rig there is no follower or Esc listener.
  const keepPlaying = hero && custom && !!play && !!rig && !reducedMotion;
  const canPlay = keepPlaying && animated && isVisible;
  const idle = (!activity || activity === "idle") && flowSignal?.ready !== false &&
    !flowSignal?.run && !flowSignal?.pending && !flowSignal?.waiting && !flowSignal?.runningCount &&
    !flowSignal?.stopping && !callActive && !headsetToWear;
  useEffect(() => {
    if (!hero) return;
    dokoAppearance.canPlay = canPlay;
    if (together && !keepPlaying) dokoAppearance.together = false;
  }, [canPlay, hero, keepPlaying, together]);
  useEffect(() => {
    if (!hero) return;
    return () => { dokoAppearance.together = false; dokoAppearance.canPlay = false; };
  }, [hero]);
  const leaseRef = useRef<{
    readonly id: number;
    readonly granted: boolean;
    readonly updatePriority: (nextPriority: number, keepsFrames: boolean) => void;
    readonly release: () => void;
  } | null>(null);
  const pausedByTickerRef = useRef(false);
  const pendingDormantPaintRef = useRef(false);
  const clearPendingDormantPaintRef = useRef<() => void>(() => {});
  const lastHoverBounceMsRef = useRef(0);
  const cachedBoxRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const cachedBoxEpochRef = useRef(-1);
  const lastMotionAttrRef = useRef<string | null>(null);
  const mountedColorRef = useRef(colorId);
  const hoverIntroActiveRef = useRef(false);
  hoverIntroActiveRef.current = animateOnHover && hovered && !animated;

  const effectiveActivity: Exclude<AssistantWorkActivity, "idle"> | null =
    activity && activity !== "idle" ? activity : null;
  const canTrackHover = !reducedMotion && (animated || animateOnHover);
  const shouldAnimate = !reducedMotion && (animated || (animateOnHover && hovered));
  const isDynamicAvatar =
    activity !== undefined ||
    Boolean(ambientCycle) ||
    Boolean(animated) ||
    Boolean(animateOnHover);
  const useFrontFacingRest = frontFacing ?? (state === "idle" && isDynamicAvatar);

  // Stays in the picture until it has been taken off.
  const [headset, setHeadset] = useState(headsetToWear);
  if (headsetToWear && headsetToWear !== headset) setHeadset(headsetToWear);
  const wearsHeadset = headsetToWear !== undefined;
  const [retainedCard, setNameCard] = useState(nameCardToShow);
  const interrupted = inDialogue || pointedControl === "call" || together || onTrip;
  const nameCard = interrupted ? undefined : nameCardToShow ?? retainedCard;
  if (nameCard !== retainedCard) setNameCard(nameCard);
  const showsNameCard = nameCardToShow !== undefined && !interrupted;
  // The settings dialog brings its own avatar. The hero still puts its switches
  // away, takes on a form chosen in there and settles down after playing. This is
  // held from the start of the trip, so that no frame is lost when it lands.
  const outPlaying = together || onTrip;
  const [finishing, setFinishing] = useState(false);
  useEffect(() => {
    if (!liveHero) return;
    setFinishing(true);
    if (nameCard || outPlaying) return;
    const timer = setTimeout(() => setFinishing(false), AVATAR_FINISH_MS);
    return () => clearTimeout(timer);
  }, [full, liveHero, nameCard, outPlaying]);
  // Work goes on behind that dialog, and so does the hero that acts it out, up to
  // and including the ending. A page out of sight or without focus still stops it.
  const atWork = liveHero && (effectiveActivity !== null ||
    Boolean(flowSignal?.run || flowSignal?.pending || flowSignal?.stopping));
  const [endingWork, setEndingWork] = useState(false);
  useEffect(() => {
    if (atWork) {
      setEndingWork(true);
      return;
    }
    const timer = setTimeout(() => setEndingWork(false), AVATAR_WORK_ENDING_MS);
    return () => clearTimeout(timer);
  }, [atWork]);
  const keepsFrames = liveHero && (atWork || endingWork || finishing);

  const browsing = effectiveActivity === "browsing";
  const restPose = useMemo(
    () =>
      headset && (effectiveActivity === "listening" || effectiveActivity === "speaking")
        ? headset.restPose(effectiveActivity)
        : sampleStaticCatPose({ frontFacing: useFrontFacingRest, browsing }),
    [useFrontFacingRest, browsing, headset, effectiveActivity],
  );
  const restPoseRef = useRef(restPose);
  restPoseRef.current = restPose;

  const [browserDesk, setBrowserDesk] = useState<typeof import("../domain/assistant-avatar/browserDesk")>();
  useEffect(() => {
    if (!browsing || browserDesk || (!isVisible && !reducedMotion)) return;
    let cancelled = false;
    void import("../domain/assistant-avatar/browserDesk").then(
      (desk) => {
        if (!cancelled) setBrowserDesk(desk);
      },
      // Keep the normal working pose if the optional scene is unavailable.
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [browsing, browserDesk, isVisible, reducedMotion]);

  const playingLive = outPlaying && keepPlaying;
  const still = playingLive ? false : !shouldAnimate || !isVisible;
  const renderOptsRef = useRef({ colorId, darkTheme, viewBoxMode, size, browserDesk, headset, nameCard, still });
  renderOptsRef.current = { colorId, darkTheme, viewBoxMode, size, browserDesk, headset, nameCard, still };

  const canvasCssWidth = Math.round(size * (custom ? 286 / 96 : CAT_CANVAS_BLEED_X));
  const canvasCssHeight = Math.round(size * (custom ? 172 / 96 : CAT_CANVAS_BLEED_Y));
  const frame = { custom, full, hero, pointedControl, inviting: inDialogue, activity: activity ?? "idle", signal: flowSignal,
    playing: together && keepPlaying, onHomePage: animated && isVisible, dark: darkTheme, card: nameCard, showing: showsNameCard,
    monitor: browserDesk?.drawBrowserMonitor, headset, wearing: callActive || wearsHeadset, still, reduced: reducedMotion, size,
    // Work starting next to a dialog is blended into from its first frame, before the lease follows.
    active: hasAnimationLease || playingLive || (atWork && !still), coat: cat };
  const frameRef = useRef(frame);
  frameRef.current = frame;
  // The hero can wait between key strokes or while its picture stays the same.
  const heroRestRef = useRef<{ readonly since: number; readonly ms: number } | null>(null);
  /**
   * Ends that rest, whether it is over or something new comes up. Both clocks go on from
   * where they would be by now, so that the move that follows starts at its first frame.
   */
  const endHeroRest = useCallback((): boolean => {
    const rest = heroRestRef.current;
    if (!rest) return false;
    heroRestRef.current = null;
    // The frame that ends it comes a little late. More than that is a computer that slept:
    // go on from the planned end, so that the move due there is not skipped.
    const passed = (performance.now() - rest.since) / 1000;
    const planned = rest.ms / 1000;
    const seconds = passed > planned + AVATAR_MAX_DT_SECONDS ? planned : passed;
    if (directorRef.current) stepAvatarDirector(directorRef.current, seconds);
    controller.current?.advance(seconds);
    heroFrameScheduler.wake();
    return true;
  }, []);
  // First of all effects, so that the ones below find the clocks up to date.
  useLayoutEffect(() => {
    endHeroRest();
  });
  useLayoutEffect(() => {
    if (!custom || rig !== undefined) return;
    let disposed = false;
    void import("../domain/assistant-avatar/flowActor.js").then(
      (loaded) => { if (!disposed) setRig(loaded); },
      // A failed animation download must leave the workbench usable.
      () => { if (!disposed) setRig(null); },
    );
    return () => { disposed = true; };
  }, [custom, rig]);
  useLayoutEffect(() => {
    if (!custom || !canvasRef.current || !rig) return;
    const actor = new rig.FlowActor(canvasRef.current, hero, (byEscape) => {
      if (byEscape && canvasRef.current?.hasAttribute("data-home-clear")) setEscPressed(true);
      dokoAppearance.together = false;
    }, setOnTrip, endHeroRest);
    controller.current = actor;
    return () => { controller.current = null; actor.dispose(); };
  }, [custom, endHeroRest, hero, rig]);

  const paintPose = useCallback((pose: CatAvatarPose, mayBlink = false) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { colorId: cid, darkTheme: dark, viewBoxMode: vbMode, size: px, headset: worn, nameCard: card, still: unmoving } = renderOptsRef.current;
    const screenDpr = resolveAvatarCanvasDpr(
      typeof window !== "undefined" ? window.devicePixelRatio : 1,
    );
    const actor = controller.current;
    if (frameRef.current.custom && !actor) return;
    const dpr = actor && frameRef.current.hero ? Math.min(screenDpr, HERO_MAX_DPR) : screenDpr;
    const cssW = Math.round(px * (actor ? 286 / 96 : CAT_CANVAS_BLEED_X));
    const cssH = Math.round(px * (actor ? 172 / 96 : CAT_CANVAS_BLEED_Y));
    const targetW = Math.max(1, Math.round(cssW * dpr));
    const targetH = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const current = card ? card.pose(pose, unmoving, mayBlink) : pose;
    if (actor) {
      actor.draw(current, frameRef.current);
    } else {
      delete canvas.dataset.flowScene;
      renderCatAvatarCanvas(canvas, current, {
      colorId: cid,
      browserDesk: renderOptsRef.current.browserDesk?.drawBrowserDesk,
      drawHeadset: worn && ((c) => worn.draw(c, dark, renderOptsRef.current.still)),
      drawNameCard: card?.draw,
      darkTheme: dark,
      viewBoxMode: vbMode,
      showTail: true,
      showShadow: px >= 56,
      referencePx: px * dpr,
    });
    }
    // Tells the page that the small browser is in the picture, for what lies on top of it.
    wrapperRef.current?.toggleAttribute(
      "data-avatar-browser",
      actor ? actor.browsing : Boolean(pose.browsing && renderOptsRef.current.browserDesk),
    );
    if (lastMotionAttrRef.current !== pose.motionId) {
      lastMotionAttrRef.current = pose.motionId;
      canvas.setAttribute("data-avatar-motion", pose.motionId);
      wrapperRef.current?.setAttribute("data-avatar-motion", pose.motionId);
    }
  }, []);

  // Observe visibility so off-screen and hidden-surface avatars unsubscribe from rAF completely.
  useEffect(() => {
    const target = wrapperRef.current ?? canvasRef.current;
    if (!shouldAnimate || !target) return;
    return observeVisibility(target, (visible) => {
      if (visible) cachedBoxEpochRef.current = -1;
      setIsVisible(visible);
    });
  }, [shouldAnimate]);

  useEffect(() => {
    if (!canTrackHover && hovered) {
      setHovered(false);
    }
  }, [canTrackHover, hovered]);

  const wantsAnimation = playingLive || (shouldAnimate && isVisible);
  const hasEffectiveActivity = effectiveActivity !== null;
  const computeLeasePriority = useCallback(() => {
    const inDialog = Boolean(canvasRef.current?.closest('[role="dialog"]'));
    if (playingLive) return 6;
    return hovered || inDialogue
      ? 5
      : inDialog || headset || nameCard
        ? 4
        : hasEffectiveActivity
          ? 3
          : size >= 100
            ? 2
            : 1;
  }, [hasEffectiveActivity, headset, hovered, inDialogue, nameCard, playingLive, size]);

  // Register a single stable lease for the entire lifetime of `wantsAnimation`; priority updates
  // happen in place without releasing/re-acquiring the lease (eliminates activity-change flashes).
  useEffect(() => {
    if (!wantsAnimation) {
      leaseRef.current = null;
      setHasAnimationLease(false);
      return;
    }
    const lease = registerAvatarAnimationLease(computeLeasePriority(), setHasAnimationLease);
    leaseRef.current = lease;
    return () => {
      if (leaseRef.current?.id === lease.id) leaseRef.current = null;
      lease.release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsAnimation]);

  useEffect(() => {
    leaseRef.current?.updatePriority(computeLeasePriority(), keepsFrames);
    // A lease registered anew, once visible again, has to be told as well.
  }, [computeLeasePriority, keepsFrames, wantsAnimation]);

  const activeAnimation = wantsAnimation && hasAnimationLease;
  const activeAnimationRef = useRef(activeAnimation);
  activeAnimationRef.current = activeAnimation;

  const configRef = useRef({
    activity,
    state,
    ambientCycle,
    idleMischief,
    cycleSeed,
    followPointer,
  });
  configRef.current = {
    activity,
    state,
    ambientCycle,
    idleMischief,
    cycleSeed,
    followPointer,
  };

  const dormancyMode = hovered || liveHero ? null
    : effectiveActivity === "waiting" ? "waiting"
    : effectiveActivity === null && state === "idle" ? "idle"
    : null;
  const ambientPulses = Boolean(ambientCycle || idleMischief);
  const baseFrameTier: AvatarBaseFrameTier =
    (effectiveActivity !== null && effectiveActivity !== "waiting") || state !== "idle"
      ? "steady"
      : "calm";
  const baseFrameTierRef = useRef<AvatarBaseFrameTier>(baseFrameTier);
  baseFrameTierRef.current = baseFrameTier;

  const [shouldRunFrames, setShouldRunFrames] = useState(false);
  const dormancyRef = useRef<IdleDormancyController | null>(null);
  const cadenceRef = useRef<AvatarCadenceController | null>(null);
  const prevActivityStateRef = useRef<{
    readonly activity: AssistantWorkActivity | undefined;
    readonly state: AssistantAvatarStateId;
  } | null>(null);

  const ensureDirector = useCallback(() => {
    let dir = directorRef.current;
    if (!dir) {
      const cfg = configRef.current;
      dir = new CatAvatarDirector({
        activity: cfg.activity ?? "idle",
        state: cfg.state,
        ambientCycle: cfg.ambientCycle,
        idleMischief: cfg.idleMischief,
        cycleSeed: cfg.cycleSeed,
      });
      directorRef.current = dir;
    }
    return dir;
  }, []);

  useEffect(() => {
    const cadence = createAvatarCadenceController({
      baseTier: baseFrameTierRef.current,
      onEscalate: () => {
        sharedFrameScheduler.notifyCadenceChange();
        heroFrameScheduler.notifyCadenceChange();
      },
    });
    cadenceRef.current = cadence;

    const flushPendingDormantPaint = () => {
      pausedByTickerRef.current = false;
      if (!pendingDormantPaintRef.current) return;
      pendingDormantPaintRef.current = false;
      if (activeAnimationRef.current && directorRef.current && dormancyRef.current?.isDormant) {
        paintPose(directorRef.current.sample({ forceEyesOpen: true }));
      }
    };

    const clearPendingDormantPaint = () => {
      pendingDormantPaintRef.current = false;
      if (pendingResumeFlushers.delete(flushPendingDormantPaint)) {
        syncSharedGlobalListeners();
      }
    };
    clearPendingDormantPaintRef.current = clearPendingDormantPaint;

    const queuePendingDormantPaint = () => {
      pendingDormantPaintRef.current = true;
      if (!pendingResumeFlushers.has(flushPendingDormantPaint)) {
        pendingResumeFlushers.add(flushPendingDormantPaint);
        syncSharedGlobalListeners();
      }
    };

    const controller = createIdleDormancyController({
      isSuspended: isSharedTickerSuspended,
      canStartPulse: () => !isSharedTickerSuspended(),
      onShouldRunFramesChange: setShouldRunFrames,
      onPulseStart: () => {
        clearPendingDormantPaint();
        cadence.setPulseActive(true);
        if (directorRef.current) {
          directorRef.current.triggerBlink();
        }
      },
      onPulseEnd: () => {
        cadence.setPulseActive(false);
        if (dormancyRef.current?.isDormant && (pausedByTickerRef.current || isSharedTickerSuspended())) {
          queuePendingDormantPaint();
        }
      },
      onEnterDormancy: () => {
        cadence.setPulseActive(false);
        if (!directorRef.current) return;
        if (pausedByTickerRef.current || isSharedTickerSuspended()) {
          queuePendingDormantPaint();
          return;
        }
        clearPendingDormantPaint();
        paintPose(directorRef.current.sample({ forceEyesOpen: true }));
      },
    });
    dormancyRef.current = controller;

    const handleSuspendChange = (suspended: boolean) => {
      endHeroRest();
      if (!suspended) {
        pausedByTickerRef.current = false;
      } else if (!isWindowFocused() && activeAnimationRef.current && directorRef.current) {
        // This frame stays up until the user returns, so do not hold it mid-blink.
        paintPose(directorRef.current.sample({ forceEyesOpen: true }));
      }
      controller.setSuspended(suspended);
    };
    sharedSuspendListeners.add(handleSuspendChange);
    controller.setSuspended(isSharedTickerSuspended());

    return () => {
      sharedSuspendListeners.delete(handleSuspendChange);
      clearPendingDormantPaint();
      clearPendingDormantPaintRef.current = () => {};
      controller.dispose();
      cadence.reset();
      if (dormancyRef.current === controller) {
        dormancyRef.current = null;
      }
      if (cadenceRef.current === cadence) {
        cadenceRef.current = null;
      }
      setShouldRunFrames(false);
    };
  }, [endHeroRest, paintPose]);

  useEffect(() => {
    const cadence = cadenceRef.current;
    if (!cadence) return;
    cadence.setBaseTier(baseFrameTier);
    if (!activeAnimation) {
      cadence.reset();
      prevActivityStateRef.current = null;
      return;
    }
    const prev = prevActivityStateRef.current;
    const changed = !prev || prev.activity !== activity || prev.state !== state;
    prevActivityStateRef.current = { activity, state };
    if (changed && (prev !== null || effectiveActivity !== null || state !== "idle")) {
      cadence.boostTransient(AVATAR_TRANSITION_BOOST_MS);
    }
  }, [activeAnimation, activity, baseFrameTier, effectiveActivity, state]);

  const sampleDirectorPose = useCallback((dir: CatAvatarDirector): CatAvatarPose => {
    return dormancyRef.current?.isDormant
      ? dir.sample({ forceEyesOpen: true })
      : dir.sample();
  }, []);

  useEffect(() => {
    dormancyRef.current?.setSuspended(isSharedTickerSuspended());
    dormancyRef.current?.sync({
      activeAnimation,
      mode: dormancyMode,
      ambientPulses,
    });
  }, [activeAnimation, ambientPulses, dormancyMode]);

  // Before the paint below, so that its frame is the first of the move.
  useLayoutEffect(() => {
    if (!headset) return;
    const moveMs = headset.wear(wearsHeadset);
    if (renderOptsRef.current.still) {
      if (!wearsHeadset) setHeadset(undefined);
      return;
    }
    dormancyRef.current?.noteInteraction();
    cadenceRef.current?.boostTransient(AVATAR_TRANSITION_BOOST_MS);
    const timer = setTimeout(() => {
      if (!wearsHeadset) {
        setHeadset(undefined);
        return;
      }
      // Frames may have been paused or gone to another avatar meanwhile, so show it fully on.
      const director = activeAnimationRef.current ? directorRef.current : null;
      paintPose(director ? sampleDirectorPose(director) : restPoseRef.current);
    }, moveMs);
    return () => clearTimeout(timer);
  }, [headset, paintPose, sampleDirectorPose, wearsHeadset]);

  useLayoutEffect(() => {
    if (!nameCard) return;
    const moveMs = nameCard.show(showsNameCard);
    if (renderOptsRef.current.still) {
      if (!showsNameCard) setNameCard(undefined);
      return;
    }
    dormancyRef.current?.noteInteraction();
    cadenceRef.current?.boostTransient(Math.max(AVATAR_TRANSITION_BOOST_MS, moveMs));
    const timer = setTimeout(() => {
      if (!showsNameCard) {
        setNameCard(undefined);
        return;
      }
      const director = activeAnimationRef.current ? directorRef.current : null;
      paintPose(director ? sampleDirectorPose(director) : restPoseRef.current);
    }, moveMs);
    return () => clearTimeout(timer);
  }, [nameCard, paintPose, sampleDirectorPose, showsNameCard]);

  // Synchronously paint initial static frame or theme/color/size update without ever stomping
  // an active working pose back to restPose during scroll/typing pauses.
  // If an idle avatar loses the single global animation lease (e.g., to the 128px empty-state hero
  // or Settings dialog), immediately return to `restPose` so a previous laptop-typing frame can never stay frozen.
  useLayoutEffect(() => {
    lastMotionAttrRef.current = null;
    if (directorRef.current && (activeAnimation || (wantsAnimation && (hasEffectiveActivity || controller.current)))) {
      paintPose(sampleDirectorPose(directorRef.current));
    } else {
      paintPose(restPose);
    }
  }, [
    activeAnimation,
    browserDesk,
    rig,
    flowSignal,
    form,
    together,
    pointedControl,
    inDialogue,
    cat,
    colorId,
    darkTheme,
    devicePixelRatio,
    hasEffectiveActivity,
    headset,
    nameCard,
    paintPose,
    restPose,
    sampleDirectorPose,
    size,
    viewBoxMode,
    wantsAnimation,
  ]);

  // Tactile micro-bounce + blink when switching color on a live avatar.
  useEffect(() => {
    if (mountedColorRef.current === colorId) return;
    mountedColorRef.current = colorId;
    if (activeAnimation && directorRef.current && !pausedByTickerRef.current) {
      dormancyRef.current?.noteInteraction();
      cadenceRef.current?.boostTransient(AVATAR_INTERACTION_BOOST_MS);
      directorRef.current.triggerColorSwitch();
      paintPose(directorRef.current.sample());
    }
  }, [activeAnimation, colorId, paintPose]);

  // Sync mode/activity changes smoothly into the running director without losing spring continuity.
  useEffect(() => {
    if (!activeAnimation) {
      clearPendingDormantPaintRef.current();
      if (!wantsAnimation || (!hasEffectiveActivity && !controller.current)) {
        directorRef.current = null;
        pausedByTickerRef.current = false;
        paintPose(restPoseRef.current);
      } else if (directorRef.current) {
        directorRef.current.configure(
          {
            activity: activity ?? "idle",
            state,
            ambientCycle,
            idleMischief,
            cycleSeed,
          },
          false,
        );
        paintPose(sampleDirectorPose(directorRef.current));
      }
      return;
    }
    const fresh = !directorRef.current;
    const dir = ensureDirector();
    dir.configure(
      {
        activity: activity ?? "idle",
        state,
        ambientCycle,
        idleMischief,
        cycleSeed,
      },
      fresh,
    );
    if (liveHero ? isPageInBackground() : isSharedTickerPaused()) {
      pausedByTickerRef.current = true;
      paintPose(sampleDirectorPose(dir));
      return;
    }
    pausedByTickerRef.current = false;
    if (fresh && hoverIntroActiveRef.current) {
      dir.triggerHoverIntro();
    }
    paintPose(sampleDirectorPose(dir));
  }, [
    activeAnimation,
    activity,
    ambientCycle,
    cycleSeed,
    ensureDirector,
    hasEffectiveActivity,
    idleMischief,
    liveHero,
    paintPose,
    sampleDirectorPose,
    state,
    wantsAnimation,
  ]);

  // Retain shared pointer tracker while animated, visible, and following pointer.
  useEffect(() => {
    if (!activeAnimation || !followPointer) return;
    return retainPointerTracker(() => {
      if (!isSharedTickerSuspended()) {
        dormancyRef.current?.noteInteraction();
        cadenceRef.current?.boostTransient(AVATAR_POINTER_BOOST_MS);
      }
    });
  }, [activeAnimation, followPointer]);

  // Subscribe to shared tiered-FPS loop only while frames are actively needed.
  // Keeping config in a ref avoids tearing down the subscription on `activity` transitions
  // (which previously cleared sharedTyping / sharedScrolling pause protection).
  useEffect(() => {
    if (!shouldRunFrames) return;
    // Invalidate cached bounding box on frame-loop resume (e.g. waking from dormancy)
    // because window resize/scroll listeners detach when no active frame subscribers remain.
    cachedBoxEpochRef.current = -1;

    const unsubscribe = subscribeFrame({
      // The hero blinks and flicks an ear within 0.15s, which the calm tier shows as two frames.
      // Between such moves it waits until something is due. While the page scrolls or the user
      // types elsewhere, an idle hero yields to that.
      getMinIntervalMs: () => {
        if (heroRestRef.current) return heroRestRef.current.ms;
        if (controller.current?.halfRate) return 1000 / 30;
        if (controller.current?.fast || (liveHero && !isSharedTickerSuspended())) return HERO_FRAME_INTERVAL_MS;
        return cadenceRef.current?.getMinIntervalMs() ?? AVATAR_TICK_MIN_INTERVAL_MS;
      },
      onPause: () => {
        // Freeze the already-painted canvas frame in place during scroll/visibility pause
        // so active desk work never flashes back to empty idle rest on every scroll tick.
        pausedByTickerRef.current = true;
      },
      onTick: (dt) => {
        if (!leaseRef.current?.granted) return;
        const cfg = configRef.current;
        let dir = directorRef.current;
        if (!dir) {
          dir = ensureDirector();
          dir.configure(
            {
              activity: cfg.activity ?? "idle",
              state: cfg.state,
              ambientCycle: cfg.ambientCycle,
              idleMischief: cfg.idleMischief,
              cycleSeed: cfg.cycleSeed,
            },
            true,
          );
          if (hoverIntroActiveRef.current) {
            dir.triggerHoverIntro();
          }
        }
        pausedByTickerRef.current = false;
        if (pendingDormantPaintRef.current) {
          clearPendingDormantPaintRef.current();
        }

        if (cfg.followPointer && !sharedScrolling) {
          const pointerFresh =
            sharedPointer.active &&
            performance.now() - sharedPointer.lastMoveMs < POINTER_IDLE_RELEASE_MS;
          if (pointerFresh && (wrapperRef.current || canvasRef.current)) {
            if (cachedBoxEpochRef.current !== sharedLayoutEpoch || !cachedBoxRef.current) {
              const rect = (wrapperRef.current ?? canvasRef.current)!.getBoundingClientRect();
              cachedBoxRef.current = {
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height,
              };
              cachedBoxEpochRef.current = sharedLayoutEpoch;
            }
            const box = cachedBoxRef.current;
            if (box.width > 0 && box.height > 0) {
              const dx = sharedPointer.x - (box.left + box.width / 2);
              const dy = sharedPointer.y - (box.top + box.height / 2);
              const { nx, ny } = normalizePointerDelta(dx, dy, box.width);
              dir.setPointerTarget(nx, ny, true);
            }
          } else {
            dir.setPointerTarget(0, 0, false);
          }
        } else {
          dir.setPointerTarget(0, 0, false);
        }

        const tickAt = performance.now();
        if (!endHeroRest()) stepAvatarDirector(dir, dt * (renderOptsRef.current.nameCard?.pace() ?? 1));
        paintPose(dir.sample(), true);
        const actor = controller.current;
        if (liveHero && actor && (actor.settled || actor.typing)) {
          // Back a frame early, so that a blink or a move is seen from its start.
          const ms = actor.typing ? HERO_TYPING_INTERVAL_MS : actor.waiting ? HERO_MAX_REST_MS : Math.min(
            dir.quietFor(actor.blinks) * 1000 - HERO_FRAME_INTERVAL_MS,
            actor.floatsFor() * 1000,
            HERO_MAX_REST_MS,
          );
          if (ms >= HERO_MIN_REST_MS) heroRestRef.current = { since: tickAt, ms };
        }
      },
    }, liveHero);
    return () => {
      heroRestRef.current = null;
      unsubscribe();
    };
  }, [endHeroRest, ensureDirector, liveHero, paintPose, shouldRunFrames]);

  const handleClick = useCallback(() => {
    endHeroRest();
    const paused = liveHero ? isPageInBackground() : isSharedTickerPaused();
    if (interactive && activeAnimationRef.current && !reducedMotion && !paused) {
      dormancyRef.current?.noteInteraction();
      cadenceRef.current?.boostTransient(AVATAR_INTERACTION_BOOST_MS);
      const dir = ensureDirector();
      dir.triggerClickReaction();
      controller.current?.clicked(dir.sample().motionId);
      paintPose(dir.sample());
    }
    onClick?.();
  }, [endHeroRest, ensureDirector, interactive, liveHero, onClick, paintPose, reducedMotion]);

  const handlePointerEnter = useCallback((event: ReactPointerEvent) => {
    // A pointer passing over a cat at work changes nothing about it. Nor does one that
    // reaches its bubble, which is a child in React but not on the page.
    if (atWork || !event.currentTarget.contains(event.target as Node)) return;
    endHeroRest();
    dormancyRef.current?.noteInteraction();
    cadenceRef.current?.boostTransient(AVATAR_INTERACTION_BOOST_MS);
    if (canTrackHover) setHovered(true);
    if (activeAnimationRef.current && directorRef.current && !pausedByTickerRef.current) {
      const now = performance.now();
      if (now - lastHoverBounceMsRef.current >= 450) {
        lastHoverBounceMsRef.current = now;
        directorRef.current.triggerBounce(0.28);
        controller.current?.enter();
      }
    }
  }, [atWork, canTrackHover, endHeroRest]);

  const handlePointerLeave = useCallback(() => {
    setHovered(false);
  }, []);

  // Not on a call, on a trip or while anything waits for the user, starts or stops.
  const mayOffer = canPlay && !callActive && !headsetToWear && !headset &&
    flowSignal?.ready !== false && !flowSignal?.pending && !flowSignal?.waiting && !flowSignal?.stopping &&
    !flowSignal?.delivered &&
    (idle || (isActiveAssistantWorkActivity(activity) && activity !== "waiting" &&
      activity !== "listening" && activity !== "speaking"));
  const mayInvite = mayOffer && !outPlaying;

  return (
    <span
      ref={wrapperRef}
      role={ariaLabel ? "img" : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
      data-avatar-state={state}
      data-avatar-activity={effectiveActivity ?? "idle"}
      data-avatar-motion={restPose.motionId}
      data-avatar-form={form}
      aria-busy={custom && rig === undefined ? true : undefined}
      className={className}
      style={{
        position: "relative",
        display: "block",
        width: size,
        height: size,
        flexShrink: 0,
        overflow: "visible",
        contain: "layout style",
        touchAction: hero && custom ? "none" : undefined,
        cursor: interactive || onClick ? "pointer" : undefined,
        ...style,
      }}
      onPointerEnter={canTrackHover ? handlePointerEnter : undefined}
      onPointerLeave={canTrackHover || hovered ? handlePointerLeave : undefined}
      onClick={interactive || onClick ? handleClick : undefined}
    >
      {pointedControl === "call" && !outPlaying && !callActive && (
        <span aria-hidden className="dokod-call-invitation">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor"><path d="M3 4Q6 1 7.5 3.6L10 8Q10.6 9.2 9.4 10.2L8 11.4Q9.6 14.5 13 16L14.2 14.5Q15 13.3 16.5 14L21 16.4Q23 17.6 20.5 20.5C16 25 0 12 2 5.6Q2.2 4.8 3 4"/><path d="M14 5l1-2.8M17.5 7.5l3-1.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"/></svg>
        </span>
      )}
      {custom && rig === null && (
        <img src={cat ? personaCatIcon(cat, darkTheme) : dokoIcon(darkTheme)} alt="" width={size} height={size} />
      )}
      {play && rig && canPlay && outPlaying && (
        <DokoEscapePortal
          play={play}
          visible={together}
          pressed={escPressed}
          onEscape={() => controller.current?.recallFromEscape()}
          anchor={wrapperRef}
        />
      )}
      {play && rig && hero && custom && (
        <play.DokoBubble
          key={flowSignal?.thread}
          cat={cat ?? "01"}
          anchor={wrapperRef}
          available={mayInvite}
          onOpenChange={setInDialogue}
          overHead={(x, y) => controller.current?.overHead(x, y) ?? false}
          onPlay={() => { if (mayInvite) dokoAppearance.together = true; }}
        />
      )}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        data-avatar-state={state}
        data-avatar-activity={effectiveActivity ?? "idle"}
        data-avatar-motion={restPose.motionId}
        style={{
          position: "absolute",
          left: "50%",
          top: "50%",
          transform: "translate(-50%, -50%)",
          display: "block",
          width: canvasCssWidth,
          height: canvasCssHeight,
          pointerEvents: "none",
        }}
      />
    </span>
  );
});

/**
 * Animated Assistant character (British Shorthair + Short Tail + Ultrabook):
 * - Sizes >= 40px render on fast pure Canvas 2D with state-driven rotation across the 26 curated motions.
 * - Compact sizes (< 40px) render as crisp head-only inline SVG matching the exact British Shorthair silhouette.
 */
export const AssistantAvatar = memo(function AssistantAvatar(props: AssistantAvatarProps) {
  const size = props.size ?? 48;
  const { form } = useSnapshot(dokoAppearance);
  const dark = useDocumentDarkTheme();
  if (form !== "classic" && size < CAT_CANVAS_MIN_SIZE) {
    return <img src={props.cat ? personaCatIcon(props.cat, dark) : dokoIcon(dark)} alt={props.ariaLabel ?? ""} width={size} height={size}
      className={props.className} style={props.style} draggable={false} onClick={props.onClick} />;
  }
  if (size < CAT_CANVAS_MIN_SIZE) {
    return <CompactCatSvgAvatar {...props} colorId="sky" size={size} />;
  }
  return <CatCanvasAvatar {...props} colorId={form === "classic" ? "sky" : props.colorId} size={size} />;
});

/**
 * Whether a conversation activity represents ongoing work or waiting for user input.
 * Settled states (`idle`, `done`, `attention`) are not ongoing execution.
 */
export function isActiveAssistantWorkActivity(
  activity?: AssistantWorkActivity,
): activity is Exclude<AssistantWorkActivity, "idle" | "done" | "attention"> {
  return (
    activity !== undefined &&
    activity !== "idle" &&
    activity !== "done" &&
    activity !== "attention"
  );
}

export { PendingPersonaAvatar };

function PersonaAvatar(props: AssistantAvatarProps) {
  const cat = useConfirmedPersonaCat();
  // Compact avatars are still icons already, and show the brand icon without a cat.
  if (!cat && (props.size ?? 48) >= CAT_CANVAS_MIN_SIZE) {
    const { size, ariaLabel, className, style, onClick } = props;
    return <PendingPersonaAvatar {...{ size, ariaLabel, className, style, onClick }} />;
  }
  return <AssistantAvatar {...props} cat={cat} />;
}

/**
 * Reactive Assistant avatar bound directly to the user's saved AssistantIdentityProfile.
 * Personal avatars wear the acknowledged persona's coat at every size.
 */
export const AssistantProfileAvatar = memo(function AssistantProfileAvatar({
  state = "idle",
  activity,
  ambientCycle = false,
  animated,
  animateOnHover = false,
  ...rest
}: Omit<AssistantAvatarProps, "colorId">) {
  const profile = useSnapshot(assistantIdentityProfileStore);
  const darkTheme = useDocumentDarkTheme();
  const resolved = resolveAssistantAvatar(profile, { darkTheme });
  const live =
    animated ??
    (state !== "idle" || (activity !== undefined && activity !== "idle") || Boolean(ambientCycle));
  return (
    <PersonaAvatar
      colorId={resolved.colorId}
      state={state}
      activity={activity}
      ambientCycle={ambientCycle}
      animated={live}
      animateOnHover={!live && animateOnHover}
      {...rest}
    />
  );
});

function DokoEscapePortal({ play, visible, pressed, onEscape, anchor }: {
  play: typeof import("./DokoBubble");
  visible: boolean;
  pressed: boolean;
  onEscape: () => void;
  anchor: RefObject<HTMLSpanElement | null>;
}) {
  const hint = play.useDokoPlayHint();
  const slot = anchor.current?.closest(".dokod-muse-avatar-wrap");
  if (!slot) return null;
  return createPortal(
    <play.DokoPlayHint hint={hint} visible={visible} pressed={pressed} onEscape={onEscape} />,
    slot,
  );
}
