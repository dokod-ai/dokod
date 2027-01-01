/**
 * Same-frame layout-width scroll anchor coordinator & programmatic scroll isolation.
 *
 * When a desktop split panel (right rail, pinned detail drawer, companion panel)
 * snaps to a new width in a single frame:
 * 1. Active visible conversation participants capture their pre-width reading anchor
 *    (or following-mode intent) BEFORE the new column width is committed.
 * 2. Layout width commits synchronously without multi-frame CSS track interpolation.
 * 3. Participants compensate `viewport.scrollTop` ONCE before paint in the same tick.
 * 4. Resulting browser `scroll` / shrink-clamping events are explicitly marked as
 *    programmatic so neither `useThreadConversationScroll` nor sliding-window edge
 *    listeners misclassify them as user scrolls. Any active user scroll, text
 *    selection, or explicit jump immediately yields control.
 */

export interface LayoutScrollParticipant {
  readonly viewport: HTMLElement;
  isActive(): boolean;
  /**
   * Captures the pre-layout state before width changes commit.
   * Return `null` / `undefined` to opt out (e.g. user actively interacting).
   */
  captureBeforeLayout(): unknown;
  /**
   * Compensates `viewport.scrollTop` synchronously after width commits, before paint.
   * `captured` is the token from `captureBeforeLayout()`, or `undefined` when
   * compensating after an external layout commit using the participant's stored anchor.
   */
  compensateAfterLayout(captured: unknown): void;
}

interface ProgrammaticScrollGuardState {
  token: number;
  active: boolean;
  yielded: boolean;
  expectedScrollTop: number | null;
  expiresAt: number;
  cleanupFrame1: number | null;
  cleanupFrame2: number | null;
}

export interface ProgrammaticScrollGuardOptions {
  readonly now?: () => number;
  readonly windowMs?: number;
}

const DEFAULT_PROGRAMMATIC_SCROLL_WINDOW_MS = 180;
const SCROLL_TOP_MATCH_TOLERANCE_PX = 2;

const participants = new Set<LayoutScrollParticipant>();
const widthSnapListeners = new Map<HTMLElement, () => void>();
const programmaticGuards = new WeakMap<HTMLElement, ProgrammaticScrollGuardState>();
let nextGuardToken = 1;
let lockDepth = 0;
/** The scope whose width change was last settled, until the running task ends. */
let snappedScope: HTMLElement | null = null;

function readNow(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function cancelGuardFrames(state: ProgrammaticScrollGuardState): void {
  if (typeof window === "undefined" || typeof window.cancelAnimationFrame !== "function") {
    state.cleanupFrame1 = null;
    state.cleanupFrame2 = null;
    return;
  }
  if (state.cleanupFrame1 !== null) {
    window.cancelAnimationFrame(state.cleanupFrame1);
    state.cleanupFrame1 = null;
  }
  if (state.cleanupFrame2 !== null) {
    window.cancelAnimationFrame(state.cleanupFrame2);
    state.cleanupFrame2 = null;
  }
}

function clearGuard(viewport: HTMLElement): void {
  const existing = programmaticGuards.get(viewport);
  if (existing) {
    cancelGuardFrames(existing);
    programmaticGuards.delete(viewport);
  }
}

function scheduleGuardExpiry(viewport: HTMLElement, state: ProgrammaticScrollGuardState): void {
  cancelGuardFrames(state);
  if (
    typeof window === "undefined" ||
    typeof window.requestAnimationFrame !== "function"
  ) {
    return;
  }
  const token = state.token;
  state.cleanupFrame1 = window.requestAnimationFrame(() => {
    state.cleanupFrame1 = null;
    const current = programmaticGuards.get(viewport);
    if (!current || current.token !== token || current.active) return;
    current.cleanupFrame2 = window.requestAnimationFrame(() => {
      current.cleanupFrame2 = null;
      const latest = programmaticGuards.get(viewport);
      if (latest && latest.token === token && !latest.active) {
        programmaticGuards.delete(viewport);
      }
    });
  });
}

function isViewportConnectedInScope(
  viewport: HTMLElement,
  scopeRoot: ParentNode | null | undefined,
): boolean {
  if (viewport.isConnected === false) return false;
  if (!scopeRoot) return true;
  if (scopeRoot === viewport) return true;
  if (typeof (scopeRoot as Node).contains === "function") {
    return (scopeRoot as Node).contains(viewport);
  }
  return true;
}

function isViewportVisibleInScope(
  viewport: HTMLElement,
  scopeRoot: ParentNode | null | undefined,
): boolean {
  if (!isViewportConnectedInScope(viewport, scopeRoot)) return false;
  return viewport.clientHeight > 0;
}

export function registerLayoutScrollParticipant(
  participant: LayoutScrollParticipant,
): () => void {
  participants.add(participant);
  return () => {
    participants.delete(participant);
  };
}

/** Registers content whose height depends on a width measurement (collapsed replies). */
export function registerLayoutWidthSnapListener(
  element: HTMLElement,
  listener: () => void,
): () => void {
  widthSnapListeners.set(element, listener);
  return () => {
    widthSnapListeners.delete(element);
  };
}

/**
 * Re-measures width-dependent content right after a one-shot column width change (a
 * side panel opening or closing). Call it from the layout effect that commits the
 * width, so the resulting heights land in the same frame. Continuous resizes (pane
 * drags, window resizes) must not call it: they rely on the listeners' own debounce.
 */
export function notifyLayoutWidthSnap(scopeRoot: HTMLElement): void {
  snappedScope = scopeRoot;
  queueMicrotask(() => {
    if (snappedScope === scopeRoot) snappedScope = null;
  });
  for (const [element, listener] of widthSnapListeners) {
    if (scopeRoot.contains(element)) listener();
  }
}

/**
 * Marks the start of a synchronous layout geometry change on `viewport`.
 * Any synchronous clamping or scroll events while active are treated as programmatic.
 */
export function beginProgrammaticLayoutScroll(
  viewport: HTMLElement,
  options?: ProgrammaticScrollGuardOptions,
): void {
  const existing = programmaticGuards.get(viewport);
  if (existing) cancelGuardFrames(existing);
  const now = (options?.now ?? readNow)();
  const windowMs = options?.windowMs ?? DEFAULT_PROGRAMMATIC_SCROLL_WINDOW_MS;
  programmaticGuards.set(viewport, {
    token: nextGuardToken++,
    active: true,
    yielded: false,
    expectedScrollTop: null,
    expiresAt: now + windowMs,
    cleanupFrame1: null,
    cleanupFrame2: null,
  });
}

/**
 * Completes a layout geometry change on `viewport`, recording the settled `scrollTop`
 * so the browser's asynchronous `scroll` event (and any rAF edge checks scheduled on
 * that tick) are recognized as programmatic while still yielding immediately if the
 * user scrolls, selects text, or jumps.
 */
export function completeProgrammaticLayoutScroll(
  viewport: HTMLElement,
  expectedScrollTop: number,
  options?: ProgrammaticScrollGuardOptions,
): void {
  const existing = programmaticGuards.get(viewport);
  if (existing?.yielded) {
    clearGuard(viewport);
    return;
  }
  const now = (options?.now ?? readNow)();
  const windowMs = options?.windowMs ?? DEFAULT_PROGRAMMATIC_SCROLL_WINDOW_MS;
  const state: ProgrammaticScrollGuardState = existing ?? {
    token: nextGuardToken++,
    active: false,
    yielded: false,
    expectedScrollTop,
    expiresAt: now + windowMs,
    cleanupFrame1: null,
    cleanupFrame2: null,
  };
  state.token = nextGuardToken++;
  state.active = false;
  state.yielded = false;
  state.expectedScrollTop = expectedScrollTop;
  state.expiresAt = now + windowMs;
  programmaticGuards.set(viewport, state);
  scheduleGuardExpiry(viewport, state);
}

/**
 * Convenience helper for single-step programmatic scroll compensation (such as
 * async ResizeObserver height rebounds) that did not bracket a pre-layout commit.
 */
export function markProgrammaticLayoutScroll(
  viewport: HTMLElement,
  expectedScrollTop: number,
  options?: ProgrammaticScrollGuardOptions,
): void {
  const existing = programmaticGuards.get(viewport);
  if (existing) cancelGuardFrames(existing);
  const now = (options?.now ?? readNow)();
  const windowMs = options?.windowMs ?? DEFAULT_PROGRAMMATIC_SCROLL_WINDOW_MS;
  const state: ProgrammaticScrollGuardState = {
    token: nextGuardToken++,
    active: false,
    yielded: false,
    expectedScrollTop,
    expiresAt: now + windowMs,
    cleanupFrame1: null,
    cleanupFrame2: null,
  };
  programmaticGuards.set(viewport, state);
  scheduleGuardExpiry(viewport, state);
}

/**
 * Immediately yields programmatic layout scroll control for `viewport` when the
 * user initiates scrolling, text selection, or an explicit jump.
 */
export function yieldProgrammaticLayoutScroll(viewport: HTMLElement | null | undefined): void {
  if (!viewport) return;
  const existing = programmaticGuards.get(viewport);
  if (!existing) return;
  cancelGuardFrames(existing);
  if (existing.active) {
    existing.active = false;
    existing.yielded = true;
    existing.expectedScrollTop = null;
    existing.expiresAt = Number.NEGATIVE_INFINITY;
    return;
  }
  programmaticGuards.delete(viewport);
}

/**
 * Returns true if the current scroll / clamping event on `viewport` belongs to an
 * in-flight or just-completed programmatic layout geometry change.
 */
export function isProgrammaticLayoutScroll(
  viewport: HTMLElement,
  currentScrollTop?: number,
  nowMs?: number,
): boolean {
  const state = programmaticGuards.get(viewport);
  if (!state || state.yielded) return false;
  if (state.active) return true;
  const now = nowMs ?? readNow();
  if (now > state.expiresAt) {
    clearGuard(viewport);
    return false;
  }
  if (
    currentScrollTop !== undefined &&
    state.expectedScrollTop !== null &&
    Math.abs(currentScrollTop - state.expectedScrollTop) > SCROLL_TOP_MATCH_TOLERANCE_PX
  ) {
    clearGuard(viewport);
    return false;
  }
  return true;
}

/**
 * Captures active conversation scroll anchors inside `scopeRoot`, runs `commitLayout`
 * synchronously, and compensates `scrollTop` in the same frame before paint.
 */
export function runWithTranscriptLayoutLock(
  scopeRoot: ParentNode | null | undefined,
  commitLayout: () => void,
  options?: ProgrammaticScrollGuardOptions,
): void {
  if (lockDepth > 0) {
    commitLayout();
    return;
  }

  const capturedEntries: Array<{
    readonly participant: LayoutScrollParticipant;
    readonly captured: unknown;
  }> = [];
  const claimedViewports = new Set<HTMLElement>();

  // Pre-write pass: filter strictly via DOM scope, cached participant visibility,
  // and cached anchors without reading `viewport.clientHeight` (which would force
  // an extra synchronous layout before `commitLayout()` writes the new width).
  for (const participant of Array.from(participants)) {
    if (claimedViewports.has(participant.viewport)) continue;
    if (!isViewportConnectedInScope(participant.viewport, scopeRoot)) continue;
    let active = false;
    try {
      active = participant.isActive();
    } catch {
      active = false;
    }
    if (!active) continue;
    let captured: unknown = null;
    try {
      captured = participant.captureBeforeLayout();
    } catch {
      captured = null;
    }
    if (captured === null || captured === undefined) continue;
    claimedViewports.add(participant.viewport);
    beginProgrammaticLayoutScroll(participant.viewport, options);
    capturedEntries.push({ participant, captured });
  }

  lockDepth += 1;
  try {
    commitLayout();
  } catch (error) {
    for (const { participant } of capturedEntries) {
      clearGuard(participant.viewport);
    }
    throw error;
  } finally {
    lockDepth -= 1;
  }

  // Post-write pass: perform the single post-width visibility/geometry read and
  // synchronous `scrollTop` compensation before paint.
  for (const { participant, captured } of capturedEntries) {
    const guard = programmaticGuards.get(participant.viewport);
    if (guard?.yielded) {
      clearGuard(participant.viewport);
      continue;
    }
    let stillActive = false;
    try {
      stillActive =
        participant.isActive() &&
        isViewportVisibleInScope(participant.viewport, scopeRoot);
    } catch {
      stillActive = false;
    }
    if (!stillActive) {
      clearGuard(participant.viewport);
      continue;
    }
    try {
      participant.compensateAfterLayout(captured);
    } catch {
      // Keep remaining viewports stable if one participant throws.
    }
    completeProgrammaticLayoutScroll(
      participant.viewport,
      participant.viewport.scrollTop,
      options,
    );
  }
}

/**
 * Compensates active conversation viewports inside `scopeRoot` immediately after an
 * external React layout commit (using each participant's stored anchor or following target).
 */
export function compensateTranscriptLayoutInScope(
  scopeRoot: ParentNode | null | undefined,
  options?: ProgrammaticScrollGuardOptions,
): void {
  if (lockDepth > 0) return;
  const compensatedViewports = new Set<HTMLElement>();
  for (const participant of Array.from(participants)) {
    if (compensatedViewports.has(participant.viewport)) continue;
    if (!isViewportConnectedInScope(participant.viewport, scopeRoot)) continue;
    let active = false;
    try {
      active = participant.isActive();
    } catch {
      active = false;
    }
    // `clientHeight` forces a layout, so only an active participant pays for it.
    if (!active || participant.viewport.clientHeight <= 0) continue;
    compensatedViewports.add(participant.viewport);
    beginProgrammaticLayoutScroll(participant.viewport, options);
    try {
      participant.compensateAfterLayout(undefined);
    } catch {
      // Keep remaining viewports stable.
    }
    completeProgrammaticLayoutScroll(
      participant.viewport,
      participant.viewport.scrollTop,
      options,
    );
  }
}

/**
 * Settles scroll and reply heights inside `scopeRoot` once its side panel has closed.
 * Layout effects run inside out: when a layout within the scope already settled the same
 * commit (the Home rail coming back as the panel leaves), there is nothing left to do.
 * It leaves no mark of its own, because the left rail may return in a follow-up commit
 * of the same task and that width still has to be settled.
 */
export function settleClosedPanelLayout(scopeRoot: HTMLElement): void {
  const settled = snappedScope;
  snappedScope = null;
  if (settled && scopeRoot.contains(settled)) return;
  compensateTranscriptLayoutInScope(scopeRoot);
  notifyLayoutWidthSnap(scopeRoot);
  snappedScope = null;
}
