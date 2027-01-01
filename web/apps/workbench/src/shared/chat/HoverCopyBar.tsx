import {
  cloneElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { HOVER_OPEN_DELAY_MS, HOVER_OPEN_STYLE } from "@dokod/ui-system/hover-timing";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import { Popover, PopoverAnchor, PopoverContent } from "@dokod/ui-system/components/popover";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { CopyIcon, OpenLinkLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { cn } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../i18n";
import { useCopyFeedback } from "../useCopyFeedback";
import { SlashWrapText } from "./SlashWrapText";

const CLOSE_DELAY_MS = 300;
const BAR_MAX_WIDTH = 360;
const VIEWPORT_GAP = 8;
const TRIGGER_GAP = 2;
/** From the bar's edge to the middle of its copy button: 4px of padding and half of the 24px button. */
const COPY_BUTTON_CENTER = 16;

interface Point {
  readonly x: number;
  readonly y: number;
}

interface HoverState {
  open: boolean;
  /** Set by a click or Escape: the bar stays away until the trigger is entered or focused again. */
  dismissed: boolean;
  timer?: number;
  point?: Point;
  /** Lives from the first sign of interest until the bar closes. */
  watch?: AbortController;
  close?: () => void;
}

/** Closes the one bar that is open. */
let closeOpenBar: (() => void) | undefined;

interface BarPlacement {
  readonly anchor: {
    readonly contextElement: HTMLElement;
    getBoundingClientRect(): DOMRect;
  };
  /** The text extends to the left of the copy button instead of to its right. */
  readonly leftward: boolean;
  readonly maxWidth: number;
}

/**
 * Puts the copy button in line with the pointer, or with the start of the trigger without one, and
 * the text on the side with room. A wrapped link has one box per line; the bar belongs to the
 * line pointed at.
 */
function placeBar(trigger: HTMLElement, point: Point | undefined): BarPlacement {
  const line = point
    ? Array.from(trigger.getClientRects()).findIndex(
        (rect) =>
          point.x >= rect.left &&
          point.x <= rect.right &&
          point.y >= rect.top &&
          point.y <= rect.bottom,
      )
    : 0;
  const lineRect = () => trigger.getClientRects()[line] ?? trigger.getBoundingClientRect();
  const x = point?.x ?? lineRect().left;
  const offset = x - lineRect().left;
  const rightRoom = window.innerWidth - x + COPY_BUTTON_CENTER - VIEWPORT_GAP;
  const leftRoom = x + COPY_BUTTON_CENTER - VIEWPORT_GAP;
  const leftward = rightRoom < BAR_MAX_WIDTH && leftRoom > rightRoom;
  return {
    anchor: {
      contextElement: trigger,
      getBoundingClientRect: () => {
        const rect = lineRect();
        return new DOMRect(rect.left + offset, rect.top, 0, rect.height);
      },
    },
    leftward,
    maxWidth: Math.min(BAR_MAX_WIDTH, leftward ? leftRoom : rightRoom),
  };
}

/**
 * The bar goes below when above it would lie over another link or button, which someone moving up
 * to that one would then miss, and below it would not.
 */
function clearSide(bar: HTMLElement, placement: BarPlacement): "top" | "bottom" {
  const trigger = placement.anchor.contextElement;
  const line = placement.anchor.getBoundingClientRect();
  // The layout size, as the bar opens scaled down.
  const { offsetWidth: width, offsetHeight: height } = bar;
  const left = placement.leftward
    ? line.left + COPY_BUTTON_CENTER - width
    : line.left - COPY_BUTTON_CENTER;
  const neighbors = Array.from(document.querySelectorAll<HTMLElement>("a[href], button")).filter(
    (element) =>
      !trigger.contains(element) &&
      !element.contains(trigger) &&
      !bar.contains(element) &&
      // Measuring inside a skipped off-screen message would lay it out.
      element.checkVisibility({ contentVisibilityAuto: true }),
  );
  const covers = (top: number) =>
    neighbors.some((element) =>
      Array.from(element.getClientRects()).some((rect) => {
        const x1 = Math.max(rect.left, left);
        const x2 = Math.min(rect.right, left + width);
        const y1 = Math.max(rect.top, top);
        const y2 = Math.min(rect.bottom, top + height);
        if (x1 >= x2 || y1 >= y2) return false;
        // Only what shows counts: the folded part of a reply keeps its place under the messages
        // that follow, and the edge of the conversation can cut a link in part.
        return [x1 + 1, (x1 + x2) / 2, x2 - 1].some((x) =>
          [y1 + 1, (y1 + y2) / 2, y2 - 1].some((y) => {
            const hit = document.elementsFromPoint(x, y).find((node) => !bar.contains(node));
            return hit !== undefined && element.contains(hit);
          }),
        );
      }),
    );
  return covers(line.top - TRIGGER_GAP - height) && !covers(line.bottom + TRIGGER_GAP)
    ? "bottom"
    : "top";
}

type CopyKind = "link" | "path";

function CopyBarContent({
  value,
  kind,
  side,
  buttonRef,
  openButtonRef,
  onOpen,
  onCopyKeyDown,
  onOpenKeyDown,
  children,
}: {
  value: string;
  kind: CopyKind;
  side: "top" | "bottom";
  buttonRef: Ref<HTMLButtonElement>;
  openButtonRef: Ref<HTMLButtonElement>;
  onOpen?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  onCopyKeyDown: (event: ReactKeyboardEvent) => void;
  onOpenKeyDown: (event: ReactKeyboardEvent) => void;
  children: ReactNode;
}) {
  const { t } = useDokodI18n();
  const { copied, copy } = useCopyFeedback({ failedLabel: t("agent.conversation.copyFailed") });
  const label =
    kind === "link"
      ? t(
          copied
            ? "workspaces.preview.embedBlocked.copiedTitle"
            : "workspaces.preview.embedBlocked.copyLinkTitle",
        )
      : t(copied ? "common.actions.copied" : "common.actions.copy");
  const openLabel = t("assistant.tasksRail.peek.openLink");
  return (
    <>
      <span className="flex shrink-0 items-center gap-1">
        <BareIconButton
          ref={buttonRef}
          className="min-h-0!"
          aria-label={label}
          onClick={() => void copy(value, { inlineSuccess: true })}
          onKeyDown={onCopyKeyDown}
        >
          <CopyStateIcon copied={copied} idleIcon={<CopyIcon size={16} />} />
        </BareIconButton>
        {onOpen ? (
          <QuickTooltip label={openLabel} side={side}>
            <BareIconButton
              ref={openButtonRef}
              className="min-h-0!"
              aria-label={openLabel}
              onClick={onOpen}
              onKeyDown={onOpenKeyDown}
            >
              <OpenLinkLinedIcon size={16} aria-hidden />
            </BareIconButton>
          </QuickTooltip>
        ) : null}
      </span>
      {children ? (
        <span className="flex min-w-0 flex-col type-meta text-[var(--text-secondary)] [overflow-wrap:anywhere]">
          {typeof children === "string" ? <SlashWrapText text={children} /> : children}
        </span>
      ) : (
        <span className="min-w-0 truncate type-meta text-[var(--text-secondary)]">{value}</span>
      )}
    </>
  );
}

/** Runs the trigger's own handler, then the bar's. */
function chain<E>(own: ((event: E) => void) | undefined, added: (event: E) => void) {
  return (event: E) => {
    own?.(event);
    added(event);
  };
}

/**
 * Shows a copy button and what it copies above its trigger, or below it to keep a neighboring link
 * clear, while that is pointed at or focused.
 * The trigger is one element, which keeps its own handlers.
 */
export function HoverCopyBar({
  value,
  kind = "link",
  content,
  onOpen,
  children,
}: {
  value: string;
  kind?: CopyKind;
  /** Replaces the value, cut to one line, as the text of the bar. A string is a path or URL. */
  content?: ReactNode;
  /** Opens the target link using the trigger's own navigation logic. */
  onOpen?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  children: ReactElement<HTMLAttributes<HTMLElement>>;
}) {
  const triggerRef = useRef<HTMLElement | null>(null);
  const focusedRef = useRef<HTMLElement | null>(null);
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  const copyButtonRef = useRef<HTMLButtonElement>(null);
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const hoverRef = useRef<HoverState>({ open: false, dismissed: false });
  const [placement, setPlacement] = useState<BarPlacement | null>(null);
  const [side, setSide] = useState<"top" | "bottom">("top");
  const [open, setOpen] = useState(false);
  const showOpenButton = kind === "link";

  const stop = () => {
    const hover = hoverRef.current;
    window.clearTimeout(hover.timer);
    hover.watch?.abort();
    hover.watch = undefined;
    hover.open = false;
    if (hover.close && closeOpenBar === hover.close) closeOpenBar = undefined;
    hover.close = undefined;
  };
  const close = () => {
    stop();
    setOpen(false);
  };
  const dismiss = () => {
    close();
    hoverRef.current.dismissed = true;
  };
  const show = () => {
    const trigger = triggerRef.current;
    const hover = hoverRef.current;
    if (!trigger) return;
    closeOpenBar?.();
    closeOpenBar = close;
    hover.close = close;
    hover.open = true;
    setPlacement(placeBar(trigger, hover.point));
    setOpen(true);
  };
  const showSoon = (trigger: HTMLElement, point?: Point) => {
    const hover = hoverRef.current;
    triggerRef.current = trigger;
    hover.point = point;
    if (hover.watch) return;
    hover.watch = new AbortController();
    window.addEventListener(
      "scroll",
      (event) => {
        if (event.target instanceof Node && event.target.contains(triggerRef.current)) close();
      },
      { capture: true, passive: true, signal: hover.watch.signal },
    );
    hover.timer = window.setTimeout(show, HOVER_OPEN_DELAY_MS);
  };
  const keepOpen = () => {
    if (hoverRef.current.open) window.clearTimeout(hoverRef.current.timer);
  };
  const closeSoon = () => {
    const hover = hoverRef.current;
    if (!hover.open) {
      stop();
      return;
    }
    window.clearTimeout(hover.timer);
    hover.timer = window.setTimeout(close, CLOSE_DELAY_MS);
  };

  useEffect(() => stop, []);
  // Its size, which decides the side, is known once it is in the page and before it is painted.
  useLayoutEffect(() => {
    if (bar && placement) setSide(clearSide(bar, placement));
  }, [bar, placement]);

  const own = children.props;
  return (
    <>
      {cloneElement(children, {
        onClickCapture: chain(own.onClickCapture, dismiss),
        onPointerDown: chain(own.onPointerDown, dismiss),
        onPointerEnter: chain(own.onPointerEnter, () => {
          hoverRef.current.dismissed = false;
        }),
        // Text moving under a resting pointer enters the trigger without a move, so streaming and
        // scrolling never open the bar by themselves.
        onPointerMove: chain(own.onPointerMove, (event) => {
          if (event.pointerType !== "mouse" || event.buttons !== 0) return;
          if (hoverRef.current.open) keepOpen();
          else if (!hoverRef.current.dismissed) {
            showSoon(event.currentTarget, { x: event.clientX, y: event.clientY });
          }
        }),
        onPointerLeave: chain(own.onPointerLeave, closeSoon),
        onFocus: chain(own.onFocus, (event) => {
          if (!event.target.matches(":focus-visible")) return;
          hoverRef.current.dismissed = false;
          if (!hoverRef.current.open) showSoon(event.currentTarget);
        }),
        onBlur: chain(own.onBlur, (event) => {
          if (!bar?.contains(event.relatedTarget)) close();
        }),
        onKeyDown: chain(own.onKeyDown, (event) => {
          if (event.key !== "Tab" || event.shiftKey || !hoverRef.current.open) return;
          if (!copyButtonRef.current) return;
          event.preventDefault();
          focusedRef.current = event.target as HTMLElement;
          copyButtonRef.current.focus({ preventScroll: true });
        }),
      })}
      {placement ? (
        <Popover
          open={open}
          onOpenChange={(next) => {
            if (!next) dismiss();
          }}
        >
          <PopoverAnchor virtualRef={{ current: placement.anchor }} />
          <PopoverContent
            ref={setBar}
            role="group"
            aria-label={value}
            side={side}
            sideOffset={TRIGGER_GAP}
            align={placement.leftward ? "end" : "start"}
            alignOffset={-COPY_BUTTON_CENTER}
            collisionPadding={VIEWPORT_GAP}
            mobilePresentation="anchored"
            // The pseudo-elements fill the gap to the trigger, so the pointer never leaves both.
            className={cn(
              "relative w-auto items-center gap-1 overflow-visible bg-[var(--popover-raised)] py-1 ring-[var(--popover-raised-edge)] before:absolute before:inset-x-0 before:bottom-full before:h-0.5 after:absolute after:inset-x-0 after:top-full after:h-0.5",
              placement.leftward ? "flex-row-reverse pr-1 pl-2.5" : "flex-row pr-2.5 pl-1",
            )}
            style={{
              maxWidth: placement.maxWidth,
              ...HOVER_OPEN_STYLE,
            }}
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
            onFocusOutside={(event) => event.preventDefault()}
            onEscapeKeyDown={() => {
              if (bar?.contains(document.activeElement)) {
                focusedRef.current?.focus({ preventScroll: true });
              }
            }}
            onPointerEnter={keepOpen}
            onPointerLeave={closeSoon}
            // Copying keeps the focus and the text selection where they were.
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => event.stopPropagation()}
          >
            <CopyBarContent
              value={value}
              kind={kind}
              side={side}
              buttonRef={copyButtonRef}
              openButtonRef={openButtonRef}
              onOpen={
                showOpenButton
                  ? (event) => {
                      dismiss();
                      if (onOpen) onOpen(event);
                      else window.open(value, "_blank", "noopener,noreferrer");
                    }
                  : undefined
              }
              onCopyKeyDown={(event) => {
                if (event.key !== "Tab") return;
                event.stopPropagation();
                if (!event.shiftKey && openButtonRef.current) {
                  event.preventDefault();
                  openButtonRef.current.focus({ preventScroll: true });
                  return;
                }
                // The bar sits at the end of the page; go back to the trigger so that Tab goes on from there.
                if (event.shiftKey) event.preventDefault();
                focusedRef.current?.focus({ preventScroll: true });
                dismiss();
              }}
              onOpenKeyDown={(event) => {
                if (event.key !== "Tab") return;
                event.stopPropagation();
                if (event.shiftKey && copyButtonRef.current) {
                  event.preventDefault();
                  copyButtonRef.current.focus({ preventScroll: true });
                  return;
                }
                // The bar sits at the end of the page; go back to the trigger so that Tab goes on from there.
                focusedRef.current?.focus({ preventScroll: true });
                dismiss();
              }}
            >
              {content}
            </CopyBarContent>
          </PopoverContent>
        </Popover>
      ) : null}
    </>
  );
}
