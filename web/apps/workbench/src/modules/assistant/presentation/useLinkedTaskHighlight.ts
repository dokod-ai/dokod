import { useEffect, type RefObject } from "react";

const DISPATCHED_TASK = "[data-dispatch-thread-id]";
const MENTIONED_TASK = ".chat-thread-mention[data-agent-thread-id]";
const CONVERSATION = ".dokod-assistant-conversation";
/** A scroll counts as over once this long has passed without another scroll event. */
const SCROLL_SETTLE_MS = 150;

/** The right-rail row of the Task or Matter that a conversation `target` belongs to; empty otherwise. */
function counterpartSelector(target: EventTarget | null): string {
  if (!(target instanceof Element)) return "";
  const card = target.closest<HTMLElement>(`${DISPATCHED_TASK}, ${MENTIONED_TASK}`);
  if (!card) return "";
  const { dispatchThreadId, dispatchMatterId, agentThreadId } = card.dataset;
  const selectors: string[] = [];
  if (dispatchMatterId) {
    selectors.push(`.dokod-home-task-card[data-matter-id="${CSS.escape(dispatchMatterId)}"]`);
  }
  const id = dispatchThreadId || agentThreadId;
  if (id) {
    const escaped = CSS.escape(id);
    selectors.push(
      `[data-home-task-id="${escaped}"]`,
      `.dokod-home-task-card[data-matter-task-ids~="${escaped}"]`,
    );
  }
  return selectors.join(", ");
}

function isShown(element: Element): boolean {
  return element.checkVisibility({ visibilityProperty: true }) && !element.closest("[inert]");
}

/**
 * While a Task card or mention in the conversation is pointed at or has keyboard focus, marks
 * its corresponding row in the right-rail list. Highlighting is one-way (conversation to right
 * rail only): the hovered conversation row keeps its own hover look, other conversation rows
 * stay unhighlighted, and hovering a right-rail row does not highlight the conversation.
 * Cards that scroll past a resting pointer are not pointed at: scrolling the conversation
 * clears the mark until the pointer itself moves again. Nothing scrolls. It writes to the
 * elements directly: a hover in a long conversation must not render the messages again.
 */
export function useLinkedTaskHighlight(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let pointed = "";
    let current = "";
    let marked: HTMLElement[] = [];
    let scrollHeld = false;
    let lastScrollAt = 0;

    const clear = () => {
      for (const element of marked) delete element.dataset.linkedHighlight;
      marked = [];
    };
    const update = () => {
      const focused = document.activeElement;
      const selector =
        pointed ||
        (focused && root.contains(focused) && focused.matches(":focus-visible") ? counterpartSelector(focused) : "");
      if (selector === current) return;
      current = selector;
      clear();
      if (!selector) return;
      marked = [...root.querySelectorAll<HTMLElement>(selector)].filter(isShown);
      for (const element of marked) element.dataset.linkedHighlight = "true";
    };

    const point = (event: PointerEvent) => {
      pointed = event.pointerType === "mouse" && event.buttons === 0 ? counterpartSelector(event.target) : "";
      update();
    };
    const onPointerOver = (event: PointerEvent) => {
      if (!scrollHeld) point(event);
    };
    // Listens only while held, so ordinary pointer movement costs nothing.
    const onPointerMove = (event: PointerEvent) => {
      // Browsers can report a move without movement when content scrolls under the pointer.
      if (event.movementX === 0 && event.movementY === 0) return;
      if (performance.now() - lastScrollAt < SCROLL_SETTLE_MS) return;
      releaseScrollHold();
      point(event);
    };
    const releaseScrollHold = () => {
      scrollHeld = false;
      root.removeEventListener("pointermove", onPointerMove);
    };
    const onScroll = (event: Event) => {
      const scroller = event.target;
      if (!(scroller instanceof Element) || !scroller.closest(CONVERSATION) || !scroller.matches(":hover")) return;
      lastScrollAt = performance.now();
      if (scrollHeld) return;
      scrollHeld = true;
      root.addEventListener("pointermove", onPointerMove, { passive: true });
      pointed = "";
      update();
    };
    const onPointerLeave = () => {
      pointed = "";
      update();
    };
    root.addEventListener("pointerover", onPointerOver);
    root.addEventListener("pointerleave", onPointerLeave);
    root.addEventListener("scroll", onScroll, { capture: true, passive: true });
    root.addEventListener("focusin", update);
    root.addEventListener("focusout", update);
    return () => {
      root.removeEventListener("pointerover", onPointerOver);
      root.removeEventListener("pointerleave", onPointerLeave);
      root.removeEventListener("scroll", onScroll, { capture: true });
      releaseScrollHold();
      root.removeEventListener("focusin", update);
      root.removeEventListener("focusout", update);
      clear();
    };
  }, [rootRef]);
}
