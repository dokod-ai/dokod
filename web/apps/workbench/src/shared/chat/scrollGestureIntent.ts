export type ScrollGestureDirection = "away" | "toward-end";

export function scrollDirectionFromEvent(
  event: Pick<KeyboardEvent, "key" | "shiftKey"> | Pick<WheelEvent, "deltaY" | "ctrlKey" | "metaKey">,
): ScrollGestureDirection | null {
  if ("deltaY" in event) {
    if (event.ctrlKey || event.metaKey) return null;
    return event.deltaY < 0 ? "away" : event.deltaY > 0 ? "toward-end" : null;
  }
  if (
    ["ArrowUp", "Home", "PageUp"].includes(event.key) ||
    (event.key === " " && event.shiftKey)
  ) {
    return "away";
  }
  if (
    ["ArrowDown", "End", "PageDown"].includes(event.key) ||
    (event.key === " " && !event.shiftKey)
  ) {
    return "toward-end";
  }
  return null;
}

const INTERACTIVE_SPACE_TARGET_SELECTOR = [
  "button",
  "a[href]",
  "summary",
  "input",
  "textarea",
  "select",
  '[contenteditable="true"]',
  '[contenteditable=""]',
  '[role="button"]',
  '[role="link"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="tab"]',
  '[role="option"]',
  '[role="combobox"]',
].join(", ");

function asElement(target: EventTarget | null): Element | null {
  if (!target || typeof window === "undefined") return null;
  if (target instanceof window.Element) return target;
  if (target instanceof window.Node) return target.parentElement;
  return null;
}

function asHTMLElement(target: EventTarget | null): HTMLElement | null {
  if (!target || typeof window === "undefined") return null;
  if (target instanceof window.HTMLElement) return target;
  if (target instanceof window.Node) return target.parentElement;
  return null;
}

export function isInteractiveSpaceTarget(target: EventTarget | null): boolean {
  const el = asElement(target);
  return Boolean(el?.closest(INTERACTIVE_SPACE_TARGET_SELECTOR));
}

export function isEditableTarget(target: EventTarget | null): boolean {
  const el = asHTMLElement(target);
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(
    el.closest(
      'input, textarea, select, [contenteditable="true"], [contenteditable=""]',
    ),
  );
}

export function canNestedScrollableConsume(
  target: EventTarget | null,
  boundary: HTMLElement,
  direction: ScrollGestureDirection,
): boolean {
  let node = asHTMLElement(target);
  while (node && node !== boundary) {
    if (node.scrollHeight > node.clientHeight + 1) {
      const overflowY = window.getComputedStyle(node).overflowY;
      if (
        overflowY === "auto" ||
        overflowY === "scroll" ||
        overflowY === "overlay"
      ) {
        const canScroll =
          direction === "away"
            ? node.scrollTop > 0.5
            : node.scrollTop + node.clientHeight < node.scrollHeight - 0.5;
        if (canScroll) return true;
      }
    }
    node = node.parentElement;
  }
  return false;
}
