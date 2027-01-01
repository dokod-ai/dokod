export type FloatingHoverSide = "top" | "right" | "bottom" | "left";
export type FloatingHoverAlign = "start" | "center" | "end";

export interface StableFloatingPlacement {
  readonly x: number;
  readonly y: number;
  readonly side: FloatingHoverSide;
}

export type FloatingRectLike = Pick<
  DOMRect,
  "left" | "right" | "top" | "bottom" | "width" | "height"
>;

export function resolveFloatingPosition(params: {
  readonly anchorRect: FloatingRectLike;
  readonly contentWidth: number;
  readonly contentHeight: number;
  readonly preferredSide: FloatingHoverSide;
  readonly align: FloatingHoverAlign;
  readonly sideOffset: number;
  readonly alignOffset: number;
  readonly collisionPadding: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly allowFlip?: boolean;
}): {
  readonly x: number;
  readonly y: number;
  readonly side: FloatingHoverSide;
  readonly availableWidth: number;
  readonly availableHeight: number;
} {
  const {
    anchorRect,
    contentWidth,
    contentHeight,
    preferredSide,
    align,
    sideOffset,
    alignOffset,
    collisionPadding: pad,
    viewportWidth: vw,
    viewportHeight: vh,
    allowFlip = true,
  } = params;

  const availLeft = Math.max(0, anchorRect.left - sideOffset - pad);
  const availRight = Math.max(0, vw - anchorRect.right - sideOffset - pad);
  const availTop = Math.max(0, anchorRect.top - sideOffset - pad);
  const availBottom = Math.max(0, vh - anchorRect.bottom - sideOffset - pad);

  let side = preferredSide;
  if (allowFlip) {
    if (side === "left" && availLeft < contentWidth && availRight > availLeft) {
      side = "right";
    } else if (side === "right" && availRight < contentWidth && availLeft > availRight) {
      side = "left";
    } else if (side === "top" && availTop < contentHeight && availBottom > availTop) {
      side = "bottom";
    } else if (side === "bottom" && availBottom < contentHeight && availTop > availBottom) {
      side = "top";
    }
  }

  const availableWidth =
    side === "left"
      ? availLeft
      : side === "right"
        ? availRight
        : Math.max(0, vw - pad * 2);
  const availableHeight =
    side === "top"
      ? availTop
      : side === "bottom"
        ? availBottom
        : Math.max(0, vh - pad * 2);

  let x = pad;
  let y = pad;

  if (side === "left") {
    x = anchorRect.left - sideOffset - contentWidth;
  } else if (side === "right") {
    x = anchorRect.right + sideOffset;
  } else if (side === "top") {
    y = anchorRect.top - sideOffset - contentHeight;
  } else {
    y = anchorRect.bottom + sideOffset;
  }

  if (side === "top" || side === "bottom") {
    if (align === "start") {
      x = anchorRect.left + alignOffset;
    } else if (align === "end") {
      x = anchorRect.right - contentWidth - alignOffset;
    } else {
      x = anchorRect.left + (anchorRect.width - contentWidth) / 2 + alignOffset;
    }
  } else {
    if (align === "start") {
      y = anchorRect.top + alignOffset;
    } else if (align === "end") {
      y = anchorRect.bottom - contentHeight - alignOffset;
    } else {
      y = anchorRect.top + (anchorRect.height - contentHeight) / 2 + alignOffset;
    }
  }

  const maxX = Math.max(pad, vw - pad - contentWidth);
  const maxY = Math.max(pad, vh - pad - contentHeight);
  x = Math.min(Math.max(pad, x), maxX);
  y = Math.min(Math.max(pad, y), maxY);

  return { x, y, side, availableWidth, availableHeight };
}

/**
 * Resolves floating popover placement while keeping open popovers visually
 * stable across async content height updates:
 * - On `initial` open (or anchor switch), resolves the optimal side and coordinates.
 * - On `content-resize`, locks the resolved `side` (no mid-open side flips) and
 *   keeps `left`/`right` vertical coordinates monotonically clamped (only nudging
 *   upward when growing past the viewport bottom, never bouncing back down on shrink).
 * - On `viewport-resize`, re-clamps against the new viewport/anchor bounds.
 */
export function resolveStableFloatingPosition(params: {
  readonly anchorRect: FloatingRectLike;
  readonly contentWidth: number;
  readonly contentHeight: number;
  readonly preferredSide: FloatingHoverSide;
  readonly align: FloatingHoverAlign;
  readonly sideOffset: number;
  readonly alignOffset: number;
  readonly collisionPadding: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly previous: StableFloatingPlacement | null;
  readonly reason: "initial" | "content-resize" | "viewport-resize";
}): {
  readonly x: number;
  readonly y: number;
  readonly side: FloatingHoverSide;
  readonly availableWidth: number;
  readonly availableHeight: number;
} {
  const {
    anchorRect,
    contentWidth,
    contentHeight,
    preferredSide,
    align,
    sideOffset,
    alignOffset,
    collisionPadding: pad,
    viewportWidth: vw,
    viewportHeight: vh,
    previous,
    reason,
  } = params;

  if (reason === "initial" || !previous) {
    const pos = resolveFloatingPosition({
      anchorRect,
      contentWidth,
      contentHeight,
      preferredSide,
      align,
      sideOffset,
      alignOffset,
      collisionPadding: pad,
      viewportWidth: vw,
      viewportHeight: vh,
      allowFlip: true,
    });
    return {
      ...pos,
      x: Math.round(pos.x),
      y: Math.round(pos.y),
    };
  }

  if (reason === "viewport-resize") {
    const pos = resolveFloatingPosition({
      anchorRect,
      contentWidth,
      contentHeight,
      preferredSide: previous.side,
      align,
      sideOffset,
      alignOffset,
      collisionPadding: pad,
      viewportWidth: vw,
      viewportHeight: vh,
      allowFlip: true,
    });
    return {
      ...pos,
      x: Math.round(pos.x),
      y: Math.round(pos.y),
    };
  }

  // `content-resize`: keep the current side locked and avoid jumping/bouncing.
  const side = previous.side;
  const availLeft = Math.max(0, anchorRect.left - sideOffset - pad);
  const availRight = Math.max(0, vw - anchorRect.right - sideOffset - pad);
  const availTop = Math.max(0, anchorRect.top - sideOffset - pad);
  const availBottom = Math.max(0, vh - anchorRect.bottom - sideOffset - pad);
  const availableWidth =
    side === "left"
      ? availLeft
      : side === "right"
        ? availRight
        : Math.max(0, vw - pad * 2);
  const availableHeight =
    side === "top"
      ? availTop
      : side === "bottom"
        ? availBottom
        : Math.max(0, vh - pad * 2);

  const maxX = Math.max(pad, Math.round(vw - pad - contentWidth));
  const maxY = Math.max(pad, Math.round(vh - pad - contentHeight));

  if (side === "left" || side === "right") {
    const rawX =
      side === "left"
        ? Math.round(anchorRect.left - sideOffset - contentWidth)
        : Math.round(anchorRect.right + sideOffset);
    const x = Math.min(Math.max(pad, rawX), maxX);
    const y = previous.y > maxY ? maxY : previous.y;
    return { x, y, side, availableWidth, availableHeight };
  }

  const x = Math.min(Math.max(pad, previous.x), maxX);
  if (side === "bottom") {
    return { x, y: previous.y, side, availableWidth, availableHeight };
  }

  const rawTopY = Math.round(anchorRect.top - sideOffset - contentHeight);
  const y = Math.min(Math.max(pad, rawTopY), maxY);
  return { x, y, side, availableWidth, availableHeight };
}
