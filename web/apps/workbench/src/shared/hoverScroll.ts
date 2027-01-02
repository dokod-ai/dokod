/**
 * For cards that open while the mouse rests on something: content that scrolls under a still mouse
 * reports an enter too, and nobody pointed at it.
 */

/** Whether the mouse itself moved. Browsers also report a move when content scrolls under it. */
export function isMouseTravel(event: {
  readonly pointerType: string;
  readonly movementX: number;
  readonly movementY: number;
}): boolean {
  return event.pointerType === "mouse" && (event.movementX !== 0 || event.movementY !== 0);
}

/** Calls `onScroll` whenever something that contains `element` scrolls. Returns what ends it. */
export function watchScrollAround(element: Element, onScroll: () => void): () => void {
  const handle = ({ target }: Event): void => {
    if (target instanceof Node && target.contains(element)) onScroll();
  };
  document.addEventListener("scroll", handle, { capture: true, passive: true });
  return () => document.removeEventListener("scroll", handle, { capture: true });
}
