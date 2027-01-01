import { useEffect, type RefObject } from "react";

const RAIL_TASK = "[data-home-task-id]";
const DISPATCHED_TASK = "[data-dispatch-thread-id]";
const MENTIONED_TASK = ".chat-thread-mention[data-agent-thread-id]";
/** These show what their click does: archiving fades its own row, handing over previews in the composer. */
const PREVIEWING_ACTION = "[data-archive-action], [data-handoff-action]";

/** The other side's elements of the Task that `target` belongs to; empty when it belongs to none. */
function counterpartSelector(target: EventTarget | null): string {
  if (!(target instanceof Element) || target.closest(PREVIEWING_ACTION)) return "";
  const card = target.closest<HTMLElement>(`${RAIL_TASK}, ${DISPATCHED_TASK}, ${MENTIONED_TASK}`);
  if (!card) return "";
  const { homeTaskId, dispatchThreadId, agentThreadId } = card.dataset;
  if (homeTaskId) {
    const id = CSS.escape(homeTaskId);
    return `${DISPATCHED_TASK}[data-dispatch-thread-id="${id}"], ${MENTIONED_TASK}[data-agent-thread-id="${id}"]`;
  }
  const id = dispatchThreadId || agentThreadId;
  return id ? `[data-home-task-id="${CSS.escape(id)}"]` : "";
}

function isShown(element: Element): boolean {
  return element.checkVisibility({ visibilityProperty: true }) && !element.closest("[inert]");
}

/**
 * While a Task is pointed at or has keyboard focus in the task list, marks its cards in the
 * conversation, and the other way round. The element under the pointer keeps its own hover
 * look: only the other side is marked, so a Task without a counterpart looks no different.
 * Nothing scrolls. It writes to the elements directly: a hover in a long conversation must
 * not render the messages again.
 */
export function useLinkedTaskHighlight(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let pointed = "";
    let current = "";
    let marked: HTMLElement[] = [];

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

    const onPointerOver = (event: PointerEvent) => {
      pointed = event.pointerType === "mouse" && event.buttons === 0 ? counterpartSelector(event.target) : "";
      update();
    };
    const onPointerLeave = () => {
      pointed = "";
      update();
    };
    root.addEventListener("pointerover", onPointerOver);
    root.addEventListener("pointerleave", onPointerLeave);
    root.addEventListener("focusin", update);
    root.addEventListener("focusout", update);
    return () => {
      root.removeEventListener("pointerover", onPointerOver);
      root.removeEventListener("pointerleave", onPointerLeave);
      root.removeEventListener("focusin", update);
      root.removeEventListener("focusout", update);
      clear();
    };
  }, [rootRef]);
}
