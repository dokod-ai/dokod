import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent, type RefObject } from "react";
import { HOVER_OPEN_DELAY_MS } from "@dokod/ui-system/hover-timing";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";

/** Shows what clicking `trigger` would do and returns how to take it back; undefined when there is nothing to show. */
export type ShowActionPreview = (trigger: HTMLElement) => (() => void) | undefined;

/** Long enough to read what the click brought before the next preview covers it. */
const AFTER_CLICK_DELAY_MS = 1000;
/** Words are on their way into a composer: nothing may appear next to them. */
const COMPOSER_TAKING_WORDS = '.chat-draft[data-composing="true"], .chat-input-shell[data-voice-input]';
const MODIFIER_KEYS: ReadonlySet<string> = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);

/** The one preview of the page: waiting for the pointer to rest, or shown once `hide` is set. */
let current: { readonly trigger: HTMLElement; readonly inCard: boolean; timer: number; hide?: () => void } | null = null;

export function dismissActionPreview(trigger?: HTMLElement | null): void {
  if (!current || (trigger !== undefined && trigger !== current.trigger)) return;
  const { timer, hide } = current;
  current = null;
  window.clearTimeout(timer);
  for (const type of DISMISSING_EVENTS) window.removeEventListener(type, onDismissingEvent, true);
  window.removeEventListener("keydown", onKeyDown, true);
  hide?.();
}

const DISMISSING_EVENTS = ["pointerdown", "click", "input", "compositionstart", "blur", "resize"] as const;

function onDismissingEvent(event: Event): void {
  // Focus moving inside the page also reaches a capturing listener; only the window losing it counts.
  if (event.type === "blur" && event.target !== window) return;
  // The preview stays until the click lands, so what it announced turns real without a gap.
  if (
    event.type === "pointerdown" &&
    current?.hide &&
    (event as globalThis.PointerEvent).button === 0 &&
    event.target instanceof Node &&
    current.trigger.contains(event.target)
  ) {
    return;
  }
  dismissActionPreview();
}

function isTextField(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea, select"));
}

function onKeyDown(event: KeyboardEvent): void {
  if (isImeKeyboardEvent(event) || MODIFIER_KEYS.has(event.key)) return;
  // In a card, Escape closes the card, and the preview goes with it.
  const shown = Boolean(current?.hide) && !current?.inCard;
  dismissActionPreview();
  // Whoever is typing means their Escape for the field they are in, not for a preview under the pointer.
  if (event.key === "Escape" && shown && !isTextField(event.target)) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}

function start(
  trigger: HTMLElement,
  show: RefObject<ShowActionPreview | null>,
  delayMs: number,
  inCard = false,
): void {
  dismissActionPreview();
  const own: NonNullable<typeof current> = { trigger, inCard, timer: 0 };
  const open = () => {
    if (current !== own) return;
    if (trigger.isConnected && !document.querySelector(COMPOSER_TAKING_WORDS)) own.hide = show.current?.(trigger);
    if (!own.hide) dismissActionPreview();
  };
  current = own;
  for (const type of DISMISSING_EVENTS) window.addEventListener(type, onDismissingEvent, true);
  window.addEventListener("keydown", onKeyDown, true);
  if (delayMs) own.timer = window.setTimeout(open, delayMs);
  else open();
}

// Module-level so that the handlers hold only the ref, not the render they were made in.
function createTrigger(show: RefObject<ShowActionPreview | null>) {
  let element: HTMLElement | null = null;
  return {
    cancel() {
      if (element) dismissActionPreview(element);
    },
    /** The click took the preview back, and a pointer that stays never enters the button again. */
    showAgain(clicked: HTMLElement) {
      if (!clicked.matches(":hover, :focus-visible")) return;
      element = clicked;
      start(clicked, show, AFTER_CLICK_DELAY_MS);
    },
    /** For a button in a card that opened to offer it: shown for as long as the card, wherever in it the pointer is. */
    showInCard(button: HTMLElement) {
      if (!show.current || (current?.trigger === button && current.hide)) return;
      element = button;
      start(button, show, 0, true);
    },
    /** A button removed under the pointer never reports that the pointer left. */
    cancelIfRemoved() {
      if (element && !element.isConnected) dismissActionPreview(element);
    },
    handlers: {
      onPointerEnter(event: PointerEvent<HTMLElement>) {
        if (!show.current || event.pointerType !== "mouse" || event.buttons !== 0) return;
        element = event.currentTarget;
        start(element, show, HOVER_OPEN_DELAY_MS);
      },
      onPointerLeave(event: PointerEvent<HTMLElement>) {
        dismissActionPreview(event.currentTarget);
      },
      onFocus(event: FocusEvent<HTMLElement>) {
        if (!show.current || !event.currentTarget.matches(":focus-visible")) return;
        element = event.currentTarget;
        start(element, show, 0);
      },
      onBlur(event: FocusEvent<HTMLElement>) {
        dismissActionPreview(event.currentTarget);
      },
    },
  };
}

/**
 * Handlers for a button that announces its result where it will happen: after the pointer rests
 * on it, or at once on keyboard focus, until it leaves, Escape, or the click. Only one preview is
 * on the page at a time. Hovering renders nothing by itself; `show` decides what changes.
 */
export function useActionPreview(show: ShowActionPreview | null) {
  return useRepeatableActionPreview(show).handlers;
}

/** For a button that is clicked again and again: call `showAgain` from its click to announce the next result. */
export function useRepeatableActionPreview(show: ShowActionPreview | null) {
  const latest = useRef(show);
  const [trigger] = useState(() => createTrigger(latest));
  useLayoutEffect(() => {
    latest.current = show;
    trigger.cancelIfRemoved();
  });
  const enabled = show !== null;
  useEffect(() => (enabled ? trigger.cancel : undefined), [enabled, trigger]);
  return trigger;
}
