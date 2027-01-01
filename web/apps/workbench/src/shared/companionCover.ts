import { useLayoutEffect, type RefObject } from "react";

/** The side panel while it floats over the page instead of sitting beside it. */
let cover: { readonly page: HTMLElement; readonly width: number } | null = null;
const listeners = new Set<() => void>();

/** `page` is what the panel floats over, `width` how far it reaches in from the right edge. */
export function setCompanionCover(page: HTMLElement | null, width: number): void {
  if (!page || width <= 0) {
    if (!cover) return;
    cover = null;
  } else {
    if (cover?.page === page && cover.width === width) return;
    cover = { page, width };
  }
  for (const listener of listeners) listener();
}

/**
 * Keeps one control at the edge of a conversation clear of the panel floating over it. Only that
 * control moves: the conversation keeps its width, so its messages are not laid out again.
 */
export function useClearOfCompanionCover(
  ref: RefObject<HTMLElement | null>,
  { property, gap, present = true }: {
    readonly property: "paddingRight" | "right";
    /** Room left between the control and the panel. */
    readonly gap: number;
    /** Whether the element is rendered. */
    readonly present?: boolean;
  },
): void {
  useLayoutEffect(() => {
    const element = ref.current;
    const pane = element?.parentElement;
    if (!element || !pane) return;
    let observer: ResizeObserver | null = null;
    const apply = () => {
      // A dialog or drawer is above the panel and no part of the page.
      if (!cover?.page.contains(element)) {
        observer?.disconnect();
        observer = null;
        if (element.style[property]) element.style[property] = "";
        if (property === "right") element.style.maxWidth = "";
        return;
      }
      const hidden = Math.round(
        cover.width - (cover.page.getBoundingClientRect().right - pane.getBoundingClientRect().right),
      );
      const next = hidden > 0 ? `${hidden + gap}px` : "";
      if (element.style[property] !== next) element.style[property] = next;
      if (property === "right") {
        // Moved in from the right at its full width, it would run out of the conversation on the left.
        const room = next ? `calc(100% - ${hidden + 2 * gap}px)` : "";
        if (element.style.maxWidth !== room) element.style.maxWidth = room;
      }
      if (!observer && typeof ResizeObserver === "function") {
        observer = new ResizeObserver(apply);
        observer.observe(pane);
      }
    };
    apply();
    listeners.add(apply);
    return () => {
      listeners.delete(apply);
      observer?.disconnect();
      element.style[property] = "";
      if (property === "right") element.style.maxWidth = "";
    };
  }, [gap, present, property, ref]);
}
