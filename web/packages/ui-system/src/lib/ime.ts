// Narrow fallback window for macOS Safari / WebKit, where `compositionend`
// fires synchronously right before the confirming/canceling unmodified
// `Enter` or `Escape` `keydown` in the same native key event turn.
const IME_POST_COMPOSITION_GUARD_MS = 24;

interface ImeCompositionState {
  activeTarget: EventTarget | null;
  endedAt: number;
  endedTarget: EventTarget | null;
  endedKeydownEvent: object | null;
  endedKeydownConsumed: boolean;
  installed: boolean;
}

const compositionState: ImeCompositionState = {
  activeTarget: null,
  endedAt: 0,
  endedTarget: null,
  endedKeydownEvent: null,
  endedKeydownConsumed: false,
  installed: false
};

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function clearEndedGuard(): void {
  compositionState.endedAt = 0;
  compositionState.endedTarget = null;
  compositionState.endedKeydownEvent = null;
  compositionState.endedKeydownConsumed = false;
}

function isContentEditableElement(
  target: EventTarget | null | undefined
): target is HTMLElement {
  return (
    typeof HTMLElement !== "undefined" &&
    target instanceof HTMLElement &&
    target.isContentEditable
  );
}

function isLiveTrackedTarget(target: EventTarget | null): boolean {
  if (!target) {
    return false;
  }
  if (typeof Node !== "undefined" && target instanceof Node) {
    if ("isConnected" in target && target.isConnected === false) {
      return false;
    }
  }
  if (
    typeof HTMLInputElement !== "undefined" &&
    target instanceof HTMLInputElement &&
    target.disabled
  ) {
    return false;
  }
  if (
    typeof HTMLTextAreaElement !== "undefined" &&
    target instanceof HTMLTextAreaElement &&
    target.disabled
  ) {
    return false;
  }
  return true;
}

function targetsMatch(
  eventTarget: EventTarget | null | undefined,
  trackedTarget: EventTarget | null
): boolean {
  if (!eventTarget || !trackedTarget) {
    return false;
  }
  if (eventTarget === trackedTarget) {
    return true;
  }
  if (
    typeof Node !== "undefined" &&
    eventTarget instanceof Node &&
    trackedTarget instanceof Node
  ) {
    if (
      isContentEditableElement(eventTarget) &&
      eventTarget.contains(trackedTarget)
    ) {
      return true;
    }
    if (
      isContentEditableElement(trackedTarget) &&
      trackedTarget.contains(eventTarget)
    ) {
      return true;
    }
  }
  return false;
}

function isPostCompositionRaceKey(event: ImeKeyboardEventLike): boolean {
  const metaKey = event.metaKey ?? event.nativeEvent?.metaKey ?? false;
  const ctrlKey = event.ctrlKey ?? event.nativeEvent?.ctrlKey ?? false;
  const altKey = event.altKey ?? event.nativeEvent?.altKey ?? false;
  const shiftKey = event.shiftKey ?? event.nativeEvent?.shiftKey ?? false;
  if (metaKey || ctrlKey || altKey || shiftKey) {
    return false;
  }
  const key = event.key ?? event.nativeEvent?.key;
  if (key === "Enter" || key === "Escape") {
    return true;
  }
  if (key !== undefined) {
    return false;
  }
  const keyCode = event.keyCode ?? event.nativeEvent?.keyCode;
  return keyCode === 13 || keyCode === 27;
}

function ensureDocumentCompositionTracking(): void {
  if (compositionState.installed || typeof document === "undefined") {
    return;
  }
  compositionState.installed = true;

  document.addEventListener(
    "compositionstart",
    (event) => {
      compositionState.activeTarget = event.target;
      clearEndedGuard();
    },
    true
  );

  document.addEventListener(
    "compositionend",
    (event) => {
      const target = event.target ?? compositionState.activeTarget;
      compositionState.activeTarget = null;
      compositionState.endedAt = nowMs();
      compositionState.endedTarget = target;
      compositionState.endedKeydownEvent = null;
      compositionState.endedKeydownConsumed = false;
    },
    true
  );

  document.addEventListener(
    "keydown",
    (event) => {
      if (
        compositionState.activeTarget !== null ||
        compositionState.endedAt <= 0
      ) {
        return;
      }
      if (!isLiveTrackedTarget(compositionState.endedTarget)) {
        clearEndedGuard();
        return;
      }
      if (
        !compositionState.endedKeydownConsumed &&
        targetsMatch(event.target, compositionState.endedTarget) &&
        isPostCompositionRaceKey(event) &&
        nowMs() - compositionState.endedAt < IME_POST_COMPOSITION_GUARD_MS
      ) {
        // Latch to this single trailing keydown event so all capture/bubble
        // listeners for it agree, while any subsequent distinct keydown is free.
        compositionState.endedKeydownEvent = event;
        compositionState.endedKeydownConsumed = true;
        return;
      }
      if (compositionState.endedKeydownEvent !== event) {
        clearEndedGuard();
      }
    },
    true
  );

  document.addEventListener(
    "keyup",
    () => {
      if (compositionState.activeTarget === null) {
        clearEndedGuard();
      }
    },
    true
  );

  document.addEventListener(
    "pointerdown",
    () => {
      clearEndedGuard();
    },
    true
  );

  document.addEventListener(
    "focusin",
    (event) => {
      if (
        compositionState.activeTarget !== null &&
        !targetsMatch(event.target, compositionState.activeTarget)
      ) {
        compositionState.activeTarget = null;
      }
      if (
        compositionState.endedTarget !== null &&
        !targetsMatch(event.target, compositionState.endedTarget)
      ) {
        clearEndedGuard();
      }
    },
    true
  );

  document.addEventListener(
    "blur",
    (event) => {
      if (targetsMatch(event.target, compositionState.activeTarget)) {
        compositionState.activeTarget = null;
      }
      if (targetsMatch(event.target, compositionState.endedTarget)) {
        clearEndedGuard();
      }
    },
    true
  );
}

// Install proactively in browser environments so the very first composition
// session on a page is tracked before any keyboard handler invokes the helper.
ensureDocumentCompositionTracking();

export type ImeKeyboardEventLike = {
  isComposing?: boolean;
  key?: string;
  keyCode?: number;
  which?: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  target?: EventTarget | null;
  nativeEvent?: {
    isComposing?: boolean;
    key?: string;
    keyCode?: number;
    which?: number;
    metaKey?: boolean;
    ctrlKey?: boolean;
    altKey?: boolean;
    shiftKey?: boolean;
    target?: EventTarget | null;
  };
};

/**
 * Recognize native and React keyboard events that belong to an IME composition
 * session: primarily `isComposing` and `keyCode`/`which === 229`, plus a tight
 * single-event fallback for the macOS Safari / WebKit race where
 * `compositionend` fires immediately before the confirming/canceling unmodified
 * `Enter` or `Escape` `keydown`.
 */
export function isImeKeyboardEvent(event: ImeKeyboardEventLike): boolean {
  ensureDocumentCompositionTracking();
  if (
    event.isComposing === true ||
    event.nativeEvent?.isComposing === true ||
    event.keyCode === 229 ||
    event.which === 229 ||
    event.nativeEvent?.keyCode === 229 ||
    event.nativeEvent?.which === 229
  ) {
    return true;
  }

  const eventTarget = event.target ?? event.nativeEvent?.target;
  if (!eventTarget) {
    return false;
  }

  if (compositionState.activeTarget !== null) {
    if (!isLiveTrackedTarget(compositionState.activeTarget)) {
      compositionState.activeTarget = null;
    } else if (targetsMatch(eventTarget, compositionState.activeTarget)) {
      return true;
    }
  }

  if (compositionState.endedAt > 0) {
    if (!isLiveTrackedTarget(compositionState.endedTarget)) {
      clearEndedGuard();
      return false;
    }
    const rawEvent = (event.nativeEvent ?? event) as object;
    if (compositionState.endedKeydownEvent === rawEvent) {
      return true;
    }
    if (
      !compositionState.endedKeydownConsumed &&
      targetsMatch(eventTarget, compositionState.endedTarget) &&
      isPostCompositionRaceKey(event) &&
      nowMs() - compositionState.endedAt < IME_POST_COMPOSITION_GUARD_MS
    ) {
      compositionState.endedKeydownEvent = rawEvent;
      compositionState.endedKeydownConsumed = true;
      return true;
    }
    if (
      compositionState.endedKeydownConsumed ||
      nowMs() - compositionState.endedAt >= IME_POST_COMPOSITION_GUARD_MS
    ) {
      clearEndedGuard();
    }
  }

  return false;
}

/**
 * Attach to a native `<form>` containing single-line text inputs via
 * `onKeyDown={preventImeSubmit}` to cancel implicit `Enter` form submission
 * during or immediately after IME composition (including Safari's
 * `compositionend` -> unmodified `keydown(Enter)` sequence).
 */
export function preventImeSubmit(
  event: ImeKeyboardEventLike & {
    key: string;
    preventDefault(): void;
  }
): void {
  if (event.key === "Enter" && isImeKeyboardEvent(event)) {
    event.preventDefault();
  }
}
