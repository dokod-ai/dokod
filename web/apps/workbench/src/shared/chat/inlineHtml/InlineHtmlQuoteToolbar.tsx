import { useLayoutEffect, type RefObject } from "react";
import type { InlineHtmlPoint, InlineHtmlSelectionRect } from "@dokod/html-preview";
import {
  SelectionToolbar,
  computeToolbarPosition,
  resolveContainerBounds,
  type AgentTranscriptSelectionAction,
  type QuoteCommand,
  type ViewportBounds,
} from "../quoteSelection";

export interface InlineHtmlQuoteSelection {
  readonly command: QuoteCommand;
  readonly rect: InlineHtmlSelectionRect;
  /** Where the pointer let go of the text. */
  readonly pointer?: InlineHtmlPoint;
}

/** Between the pointer and the toolbar, so the toolbar is at hand without lying under the pointer. */
const POINTER_GAP = 6;

function intersectBounds(a: ViewportBounds, b: ViewportBounds): ViewportBounds {
  return {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
}

/** The part of the frame on screen: its box, cut by the conversation pane and clipping ancestors. */
function visibleFrameBounds(frame: HTMLIFrameElement): ViewportBounds {
  let bounds = intersectBounds(frame.getBoundingClientRect(), resolveContainerBounds(frame));
  for (let node = frame.parentElement; node && node !== document.body; node = node.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(node);
    if (overflowX === "visible" && overflowY === "visible") continue;
    bounds = intersectBounds(bounds, node.getBoundingClientRect());
  }
  return bounds;
}

/**
 * Where the toolbar goes, in the frame's own unzoomed pixels: at the pointer that made the selection,
 * or next to the part of it on screen for the keyboard, and inside the visible part of the frame. Null when none of the selection is on screen.
 */
export function placeQuoteToolbar({
  box,
  layoutWidth,
  bounds,
  rect,
  pointer,
  size,
}: {
  box: { left: number; top: number; width: number };
  /** The frame's width before zoom. The page reports its selection in the same pixels. */
  layoutWidth: number;
  bounds: ViewportBounds;
  rect: InlineHtmlSelectionRect;
  pointer?: InlineHtmlPoint;
  size: { width: number; height: number };
}): { left: number; top: number } | null {
  const zoom = box.width / layoutWidth || 1;
  const top = Math.max(bounds.top, box.top + rect.top * zoom);
  const bottom = Math.min(bounds.bottom, box.top + (rect.top + rect.height) * zoom);
  if (bottom <= top) return null;
  const center = box.left + (pointer ? pointer.x : rect.left + rect.width / 2) * zoom;
  const pointerY = pointer && Math.max(top, Math.min(bottom, box.top + pointer.y * zoom));
  const position = pointerY === undefined
    ? computeToolbarPosition({ x: center, top, bottom }, bounds, size.height)
    : computeToolbarPosition({ x: center, top: pointerY - 1, bottom: pointerY + 1 }, bounds, size.height, false, POINTER_GAP);
  if (!position) return null;
  const left = Math.max(
    position.minLeft,
    Math.min(position.maxRight - size.width, center - size.width / 2),
  );
  return { left: (left - box.left) / zoom, top: (position.top - box.top) / zoom };
}

/**
 * The quote toolbar for text selected in an inline HTML page. It is the iframe's sibling, so it
 * scrolls and unmounts with the card and is placed once per selection.
 */
export function InlineHtmlQuoteToolbar({
  ref,
  frame,
  action,
  selection,
  onDismiss,
  onQuoted,
}: {
  ref: RefObject<HTMLSpanElement | null>;
  frame: RefObject<HTMLIFrameElement | null>;
  action: AgentTranscriptSelectionAction;
  selection: InlineHtmlQuoteSelection;
  onDismiss(): void;
  onQuoted?(): void;
}) {
  const { command, rect, pointer } = selection;
  useLayoutEffect(() => {
    const toolbar = ref.current;
    const iframe = frame.current;
    if (!toolbar || !iframe) return;
    const place = placeQuoteToolbar({
      box: iframe.getBoundingClientRect(),
      layoutWidth: iframe.offsetWidth,
      bounds: visibleFrameBounds(iframe),
      rect,
      pointer,
      size: toolbar.getBoundingClientRect(),
    });
    toolbar.style.visibility = place ? "" : "hidden";
    if (!place) return;
    toolbar.style.left = `${iframe.offsetLeft + place.left}px`;
    toolbar.style.top = `${iframe.offsetTop + place.top}px`;
  }, [command, frame, pointer, rect, ref]);

  return (
    <SelectionToolbar
      ref={ref}
      action={action}
      command={command}
      tooltipSide="top"
      // Focusable, so the focus stays here where a pressed button does not take it (Safari).
      tabIndex={-1}
      className="absolute z-[4] w-max outline-none select-none"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onDismiss();
      }}
      onBlur={({ currentTarget, relatedTarget }) => {
        if (relatedTarget !== frame.current && !currentTarget.contains(relatedTarget)) onDismiss();
      }}
      onActivate={() => {
        if (command.hidePrimary || command.disabled || !command.isValid()) {
          onDismiss();
          return;
        }
        if (command.execute?.() === false) return;
        onDismiss();
        onQuoted?.();
      }}
      onActivateSecondary={(secondary) => {
        if (secondary.disabled || !command.isValid()) {
          onDismiss();
          return;
        }
        if (secondary.execute?.() === false) return;
        onDismiss();
        onQuoted?.();
      }}
    />
  );
}
