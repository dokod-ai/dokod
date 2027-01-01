import { HOVER_OPEN_DELAY_MS, HOVER_OPEN_STYLE } from "@dokod/ui-system/hover-timing";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@dokod/ui-system/components/popover";
import { InfoLinedIcon } from "@dokod/ui-system/icons";
import { useRestingPointer } from "../../../shared/restingPointer";

/** Long enough to cross from the line to its details at an angle; straight across, the line itself reaches them. */
const CLOSE_MS = 300;
/** The widest details, their gap and the page margin. */
const BESIDE_PX = 360;

/** How far right of the line its menu ends, when the details fit beside the menu instead of over its other lines. */
function besideMenu(line: HTMLElement | null) {
  const menu = line?.closest('[role="menu"]')?.getBoundingClientRect();
  return line && menu && window.innerWidth - menu.right >= BESIDE_PX ? menu.right - line.getBoundingClientRect().right : null;
}

/**
 * Pointing at the underlined line shows its details. Touch has no hover, so a tap
 * opens them too, as Enter does on the focused line.
 */
export function DetailHover({ label, highlight, onClick, compact, planDetails, className = "", children }: { label: string; highlight?: string; onClick?: () => void; compact?: boolean; planDetails?: boolean; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [beside, setBeside] = useState<number | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pointer = useRestingPointer();
  useEffect(() => () => clearTimeout(timer.current), []);
  const settle = (next: boolean) => (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => change(next), next ? HOVER_OPEN_DELAY_MS : CLOSE_MS);
  };
  const change = (next: boolean) => {
    clearTimeout(timer.current);
    if (next) setBeside(besideMenu(trigger.current));
    setOpen(next);
  };
  // The icon stays with the last word when the line wraps.
  const numberAt = highlight ? label.indexOf(highlight) : -1;
  const end = highlight && numberAt >= 0 ? numberAt + highlight.length : 0;
  const lastWordAt = label.lastIndexOf(" ") + 1;
  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger asChild>
        <Button
          ref={trigger}
          variant="ghost"
          size="xs"
          className={"ac-detail-trigger " + className}
          style={beside === null ? undefined : { "--ac-detail-reach": `${beside + 6}px` } as CSSProperties}
          onPointerEnter={event => {
            if (pointer.entered()) settle(true)(event);
          }}
          onPointerMove={event => {
            if (pointer.movedAfterEnter()) settle(true)(event);
          }}
          onPointerLeave={settle(false)}
          onClick={event => {
            event.preventDefault();
            if (onClick) {
              change(false);
              onClick();
              return;
            }
            // A click never closes what pointing at the line has just opened.
            change(true);
          }}
        >
          {compact ? label : end ? (
            <span>{label.slice(0, numberAt)}<strong>{highlight}</strong>{label.slice(end)}</span>
          ) : (
            <span>
              <u>{label.slice(0, lastWordAt)}</u>
              <span className="ac-detail-end">
                <u>{label.slice(lastWordAt)}</u>
                <InfoLinedIcon aria-hidden size={13} />
              </span>
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align={compact ? "center" : "start"}
        side={beside === null ? "top" : "right"}
        sideOffset={6 + (beside ?? 0)}
        mobilePresentation="anchored"
        mobileNesting="floating"
        collisionPadding={12}
        className={compact ? "ac-credit-tooltip" : "dokod-center-pop ac-size-pop" + (planDetails ? " ac-plan-details" : "")}
        style={HOVER_OPEN_STYLE}
        onPointerEnter={settle(true)}
        onPointerLeave={settle(false)}
        onOpenAutoFocus={event => event.preventDefault()}
        onCloseAutoFocus={event => event.preventDefault()}
        onInteractOutside={event => {
          if (trigger.current?.contains(event.target as Node)) event.preventDefault();
        }}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
