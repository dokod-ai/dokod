import { useEffect, useRef, type RefObject } from "react";
import { runWithTranscriptLayoutLock } from "./layoutScrollLock";

/** The outer row only: a reply may nest another `.chat-row`. */
const SETTLED_ROW = "[data-settled] > .chat-row";
const MEASURED_ROW = "[data-settled] > [data-measured]";
/** Long enough for replies to fold or unfold for the new width first (ChatMarkdownCollapsible). */
const RESIZE_SETTLE_MS = 300;

const imagesLoaded = (row: HTMLElement) =>
  Array.from(row.querySelectorAll("img")).every((image) => image.complete);

/**
 * Marks finished messages with the size they were last drawn at, so the browser can skip
 * them while they are far off screen (`.chat-row[data-measured]` in chat.css). A message is
 * never skipped before it has been drawn once with all its images loaded.
 */
export function useOffscreenRowSkipping(
  list: RefObject<HTMLDivElement | null>,
  rows: readonly unknown[],
  windowStart: number,
  windowEnd: number,
): void {
  const observeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const root = list.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const seen = new WeakSet<Element>();
    let width: number | undefined;
    let resizing: ReturnType<typeof setTimeout> | undefined;

    const observer = new ResizeObserver((entries) => {
      for (const { target, contentRect } of entries) {
        if (contentRect.height <= 0) continue;
        const row = target as HTMLElement;
        if (row === root) {
          if (width !== undefined && width !== contentRect.width) drawAllUntilSettled();
          width = contentRect.width;
        } else if (!resizing && (row.hasAttribute("data-measured") || imagesLoaded(row))) {
          row.style.setProperty("contain-intrinsic-size", `${contentRect.width}px ${contentRect.height}px`);
          row.setAttribute("data-measured", "");
        }
      }
    });
    /** Draws the row in full; the observer then records its size in the same frame. */
    const measure = (row: HTMLElement) => {
      row.removeAttribute("data-measured");
      observer.unobserve(row);
      observer.observe(row);
    };
    /** A skipped row cannot rewrap, so every row is drawn in full while the width changes. */
    const drawAllUntilSettled = () => {
      if (!resizing) {
        // Holds the end or the reading position while the skipped rows take their new heights.
        runWithTranscriptLayoutLock(root.closest(".chat-viewport"), () => {
          for (const row of root.querySelectorAll(MEASURED_ROW)) row.removeAttribute("data-measured");
        });
      }
      clearTimeout(resizing);
      resizing = setTimeout(() => {
        resizing = undefined;
        for (const row of root.querySelectorAll<HTMLElement>(SETTLED_ROW)) measure(row);
      }, RESIZE_SETTLE_MS);
    };
    const onResource = (event: Event) => {
      const row = (event.target as Element).closest<HTMLElement>(SETTLED_ROW);
      if (row && root.contains(row)) measure(row);
    };
    // A skipped row does not lay out, so its own changes (a reply folding itself) never reach the
    // observer. Rows on screen do report theirs. A row's own attributes include the marks above.
    const changes = new MutationObserver((records) => {
      const changed = new Set<HTMLElement>();
      for (const { target, type } of records) {
        const element = target instanceof Element ? target : target.parentElement;
        const row = element?.closest<HTMLElement>(MEASURED_ROW);
        if (!row || (row === element && type === "attributes")) continue;
        // Only what is inside a row counts as skipped, not the row.
        const inside = row === element ? row.firstElementChild : element;
        if (inside && !inside.checkVisibility({ contentVisibilityAuto: true })) changed.add(row);
      }
      for (const row of changed) measure(row);
    });
    changes.observe(root, { subtree: true, childList: true, characterData: true, attributes: true });
    observer.observe(root);
    root.addEventListener("load", onResource, true);
    root.addEventListener("error", onResource, true);
    observeRef.current = () => {
      for (const row of root.querySelectorAll<HTMLElement>(`:scope > ${SETTLED_ROW}`)) {
        if (seen.has(row)) continue;
        seen.add(row);
        observer.observe(row);
      }
    };
    return () => {
      observeRef.current = null;
      observer.disconnect();
      changes.disconnect();
      clearTimeout(resizing);
      root.removeEventListener("load", onResource, true);
      root.removeEventListener("error", onResource, true);
    };
  }, [list]);

  useEffect(() => {
    observeRef.current?.();
  }, [rows, windowStart, windowEnd]);
}
