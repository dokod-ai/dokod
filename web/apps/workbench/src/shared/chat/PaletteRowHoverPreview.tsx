import { useCallback, useRef, useState, type ReactElement, type Ref } from "react";
import {
  isElementOverflowing,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@dokod/ui-system/components/tooltip";

export interface PaletteRowHoverPreviewProps {
  title: string;
  badge?: string;
  badgeTone?: "brand" | "neutral";
  meta?: string;
  body?: string;
  preserveBodyWhitespace?: boolean;
  /** Distance from the row's right edge; larger when the row ends with buttons the card must not cover. */
  sideOffset?: number;
  disabled?: boolean;
  children: ReactElement;
}

const EDGE_GAP = 12;
const ROW_GAP = 10;
const CARD_MAX_WIDTH = 360;
const CARD_MIN_SIDE_WIDTH = 220;

interface CardPlacement {
  side: "right" | "left" | "top";
  sideOffset: number;
  maxWidth: number;
}

/** Picks the side that shows the whole card, narrowing it to the room there; above the row when neither side has room. */
function placeCard(row: DOMRect, rightOffset: number): CardPlacement {
  const rightRoom = window.innerWidth - row.right - rightOffset - EDGE_GAP;
  const leftRoom = row.left - ROW_GAP - EDGE_GAP;
  const room = Math.max(rightRoom, leftRoom);
  if (room < CARD_MIN_SIDE_WIDTH) {
    return {
      side: "top",
      sideOffset: ROW_GAP,
      maxWidth: Math.min(CARD_MAX_WIDTH, window.innerWidth - EDGE_GAP * 2),
    };
  }
  const maxWidth = Math.min(CARD_MAX_WIDTH, room);
  return rightRoom >= maxWidth
    ? { side: "right", sideOffset: rightOffset, maxWidth }
    : { side: "left", sideOffset: ROW_GAP, maxWidth };
}

/**
 * Portal-mounted hover preview card for `/`, `@` and `$` palette rows.
 * Renders beside the hovered row, where it fits inside the window, so full
 * titles, paths, descriptions, and multi-line prompt content remain legible
 * without being clipped by the palette's scroll container or blocking clicks.
 */
export function PaletteRowHoverPreview({
  title,
  badge,
  badgeTone = "neutral",
  meta,
  body,
  preserveBodyWhitespace = false,
  sideOffset = ROW_GAP,
  disabled = false,
  children,
}: PaletteRowHoverPreviewProps) {
  const cleanTitle = title.trim();
  const cleanBadge = badge?.trim() ?? "";
  const cleanMeta = meta?.trim() ?? "";
  const cleanBody = body?.trim() ?? "";
  const hasExtraInfo = Boolean(cleanBadge || cleanMeta || cleanBody);
  const triggerRef = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState<CardPlacement>({
    side: "right",
    sideOffset,
    maxWidth: CARD_MAX_WIDTH,
  });

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        setOpen(false);
        return;
      }
      if (!hasExtraInfo) {
        const trigger = triggerRef.current;
        const targets = trigger
          ? [trigger, ...Array.from(trigger.querySelectorAll<HTMLElement>(".chat-mention-thread-row__title, .chat-palette-row-name, .truncate"))]
          : [];
        if (!targets.some(isElementOverflowing)) {
          setOpen(false);
          return;
        }
      }
      if (triggerRef.current) {
        setPlacement(placeCard(triggerRef.current.getBoundingClientRect(), sideOffset));
      }
      setOpen(true);
    },
    [hasExtraInfo, sideOffset],
  );

  if (disabled || !cleanTitle) {
    return children;
  }

  // Above the row the card overlaps other rows, so the pointer must pass through it.
  const overlapsRows = placement.side === "top";

  return (
    <Tooltip
      delayDuration={220}
      disableHoverableContent={overlapsRows}
      open={open}
      onOpenChange={handleOpenChange}
    >
      <TooltipTrigger asChild ref={triggerRef as Ref<HTMLButtonElement>}>
        {children}
      </TooltipTrigger>
      <TooltipContent
        variant="card"
        side={placement.side}
        align="start"
        sideOffset={placement.sideOffset}
        collisionPadding={EDGE_GAP}
        style={{
          maxWidth: placement.maxWidth,
          pointerEvents: overlapsRows ? "none" : undefined,
        }}
        data-composer-palette-portal="true"
        data-testid="palette-row-hover-preview"
        className="chat-palette-hover-card"
        onMouseDown={(event) => event.preventDefault()}
      >
        <div className="chat-palette-hover-card__inner">
          <div className="chat-palette-hover-card__header">
            <span className="chat-palette-hover-card__title">{cleanTitle}</span>
            {cleanBadge ? (
              <span
                className={
                  badgeTone === "brand"
                    ? "chat-palette-group-pill"
                    : "chat-palette-hover-card__badge"
                }
              >
                {cleanBadge}
              </span>
            ) : null}
          </div>
          {cleanMeta ? (
            <div className="chat-palette-hover-card__meta">{cleanMeta}</div>
          ) : null}
          {cleanBody ? (
            <div
              className={
                preserveBodyWhitespace
                  ? "chat-palette-hover-card__body chat-palette-hover-card__body--prewrap"
                  : "chat-palette-hover-card__body"
              }
            >
              {cleanBody}
            </div>
          ) : null}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
