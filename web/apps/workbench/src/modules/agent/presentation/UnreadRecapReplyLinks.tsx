import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { buildChoiceConnectorGeometry } from "../../../shared/chat/choiceConnectorArrow";
import { measureScrollViewportBounds } from "../../../shared/chat/choiceQuoteHighlight";
import {
  CHOICE_ARROW_REVEAL_DELAY_MS,
  createChoiceHoverIntentController,
} from "../../../shared/chat/markdown/choiceHoverIntent";
import { HandDrawnArrow } from "../../../shared/chat/markdown/HandDrawnArrow";
import { readRecapReplyExcerpt } from "../domain/recapReplyExcerpt";

const LINE = "[data-recap-message-id]";
const LINE_TEXT = "[data-recap-text]";
const BUBBLES = ".chat-markdown, .chat-input-bubble";
/** Less of a reply than this does not count as seeing it. */
const MIN_VISIBLE_PX = 34;
/** The arrow points at the top of a reply, however long it is. */
const TARGET_HEIGHT_PX = 48;
const MARGIN_START_PX = 48;
const CARD_WIDTH_PX = 346;
const CARD_GAP_PX = 10;
/** Kept free on the right for the arrow to come around the card. */
const CARD_ARROW_ROOM_PX = 38;
/** The pointer is on its way from a line to the card. */
const CARD_LEAVE_MS = 145;

type Arrow = NonNullable<ReturnType<typeof buildChoiceConnectorGeometry>>;

interface RecapLine {
  readonly messageId: string;
  readonly element: HTMLElement;
}

/** The lines the text of `element` is drawn in. */
function textLines(element: Element): DOMRect[] {
  const range = document.createRange();
  range.selectNodeContents(element);
  return Array.from(range.getClientRects());
}

/** The bubbles from the recap's row down to `reply`; rows further away are not laid out for this. */
function bubblesBetween(root: HTMLElement, reply: HTMLElement): Element[] {
  const bubbles: Element[] = [];
  for (let row = root.closest("[data-index]"); row; row = row.nextElementSibling) {
    bubbles.push(...Array.from(row.querySelectorAll(BUBBLES)).filter((bubble) => bubble !== reply));
    if (row.contains(reply)) return bubbles;
  }
  return bubbles;
}

/** The arrow from the end of a recap line to the reply or the card below it, relative to the recap. */
function routeArrow(root: HTMLElement, line: HTMLElement, target: DOMRect, reply: HTMLElement | null, paneRight: number): Arrow | null {
  const origin = root.getBoundingClientRect();
  const toBox = (rect: Pick<DOMRect, "left" | "top" | "right" | "bottom">) => ({
    left: rect.left - origin.left,
    top: rect.top - origin.top,
    right: rect.right - origin.left,
    bottom: rect.bottom - origin.top,
  });
  const text = line.querySelector(LINE_TEXT);
  const end = text && textLines(text).at(-1);
  if (!end || target.top < end.bottom) return null;
  const head = Math.min(target.bottom, target.top + TARGET_HEIGHT_PX);
  const between = reply ? bubblesBetween(root, reply).map((bubble) => bubble.getBoundingClientRect()) : [];
  // A reply as wide as the recap leaves no way past it but the margin beside the conversation.
  const start = between.some((rect) => rect.right > origin.right - MARGIN_START_PX)
    ? { x: origin.width - 6, y: toBox(end).top, width: 0, height: end.height }
    : { x: toBox(end).left, y: toBox(end).top, width: end.width, height: end.height };
  const otherText = Array.from(root.querySelectorAll(`${LINE_TEXT}, p`))
    .filter((element) => element !== text)
    .flatMap(textLines);
  return buildChoiceConnectorGeometry(
    {
      quoteEnd: start,
      textFollowsQuote: false,
      reply: { left: 0, top: 0, right: 0, bottom: 0 },
      target: toBox({ left: target.left, top: target.top, right: target.right, bottom: head }),
      otherChoices: [],
      otherLabels: [...between, ...otherText].map(toBox),
      otherIcons: head < target.bottom
        ? [toBox({ left: target.left, top: head, right: target.right, bottom: target.bottom })]
        : [],
      bounds: { left: 4, top: 0, right: paneRight - origin.left - 4, bottom: head - origin.top + 8 },
    },
    line.dataset.recapMessageId ?? "",
  );
}

/**
 * Shows which reply a line of the recap is about while the pointer rests on it: the reply turns
 * light blue with an arrow to it, or its text comes up under the recap while it is out of sight.
 * Nothing scrolls. The pointer is followed on the recap alone, and a hover renders only this.
 */
export function UnreadRecapReplyLinks({ readReply, openMessage, children }: {
  /** The Markdown of a loaded reply. */
  readReply(messageId: string): string | undefined;
  openMessage(messageId: string): void;
  readonly children: ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLButtonElement>(null);
  const arrowRef = useRef<HTMLSpanElement>(null);
  const [line, setLine] = useState<RecapLine | null>(null);
  const [offScreen, setOffScreen] = useState(false);
  const [arrow, setArrow] = useState<Arrow | null>(null);
  const [arrowReadyFor, setArrowReadyFor] = useState<RecapLine | null>(null);
  const excerpt = useMemo(
    () =>
      line && offScreen
        ? readRecapReplyExcerpt(
            readReply(line.messageId) ?? "",
            line.element.querySelector(LINE_TEXT)?.textContent ?? "",
            Array.from(rootRef.current?.querySelectorAll<HTMLElement>(LINE) ?? []).filter(
              (other) => other.dataset.recapMessageId === line.messageId,
            ).length > 1,
          )
        : null,
    [line, offScreen, readReply],
  );

  const [controls] = useState(() => {
    let timer = 0;
    let onCard = false;
    const stay = () => {
      window.clearTimeout(timer);
      timer = 0;
    };
    const linger = () => {
      stay();
      timer = window.setTimeout(() => {
        timer = 0;
        setLine(null);
      }, CARD_LEAVE_MS);
    };
    const intent = createChoiceHoverIntentController<RecapLine, null>({
      // Two lines can be about one reply.
      getKey: (item) => `${item.messageId}\0${item.element.textContent}`,
      onActiveChange: (item) => {
        // Reported a moment after the pointer left the lines, when it may be on the card already.
        if (!item && onCard) return;
        stay();
        if (item) setLine(item);
        else if (cardRef.current) linger();
        else setLine(null);
      },
    });
    return {
      intent,
      stay,
      linger,
      enterCard: () => {
        onCard = true;
        stay();
      },
      /** Also when the card goes away under the pointer. */
      leaveCard: () => {
        if (onCard) linger();
        onCard = false;
      },
      isLingering: () => timer !== 0,
      close: () => {
        onCard = false;
        intent.clearImmediately();
        stay();
        setLine(null);
      },
    };
  });
  const { intent } = controls;

  useEffect(
    () => () => {
      intent.dispose();
      controls.stay();
    },
    [controls, intent],
  );

  useEffect(() => {
    if (!line) return;
    const timer = window.setTimeout(() => setArrowReadyFor(line), CHOICE_ARROW_REVEAL_DELAY_MS);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") controls.close();
    };
    const onPointerDown = (event: Event) => {
      if (!(event.target instanceof Node && cardRef.current?.contains(event.target))) controls.close();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", controls.close);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", controls.close);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [controls, line]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const viewport = root?.closest<HTMLElement>(".chat-viewport");
    if (!line || !root || !viewport) return;
    let marked: HTMLElement | null = null;
    let frame = 0;
    let routedKey = "";
    const mark = (reply: HTMLElement | null) => {
      if (marked === reply) return;
      if (marked) delete marked.dataset.linkedHighlight;
      if (reply) reply.dataset.linkedHighlight = "true";
      marked = reply;
    };
    const place = () => {
      frame = 0;
      const bounds = measureScrollViewportBounds(root);
      const lineRect = line.element.getBoundingClientRect();
      if (!bounds || !line.element.isConnected || lineRect.bottom < bounds.top || lineRect.top > bounds.bottom) {
        controls.close();
        return;
      }
      const reply = viewport.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(line.messageId)}"] .chat-markdown`);
      const replyRect = reply?.getBoundingClientRect();
      const visible =
        replyRect !== undefined &&
        Math.min(replyRect.bottom, bounds.bottom) - Math.max(replyRect.top, bounds.top) >=
          Math.min(MIN_VISIBLE_PX, replyRect.height);
      mark(visible ? reply : null);
      setOffScreen(!visible);
      if (visible) controls.leaveCard();

      const rootRect = root.getBoundingClientRect();
      const card = cardRef.current;
      if (card && !visible) {
        // The recap itself, without the space below it.
        const recap = (root.firstElementChild ?? root).getBoundingClientRect();
        card.style.width = `${Math.min(CARD_WIDTH_PX, bounds.right - recap.left - CARD_ARROW_ROOM_PX)}px`;
        const height = card.offsetHeight;
        const below = recap.bottom + CARD_GAP_PX + height <= bounds.bottom || recap.top - bounds.top < height + CARD_GAP_PX;
        card.dataset.side = below ? "below" : "above";
        card.style.left = `${recap.left}px`;
        card.style.top = `${below ? recap.bottom + CARD_GAP_PX : recap.top - CARD_GAP_PX - height}px`;
      }
      const target = visible ? replyRect : card?.getBoundingClientRect();
      if (!target || !arrowRef.current) {
        setArrow(null);
        return;
      }
      arrowRef.current.style.left = `${rootRect.left}px`;
      arrowRef.current.style.top = `${rootRect.top}px`;
      // Relative to the recap, so scrolling moves the arrow without routing it again.
      const key = [
        line.messageId,
        visible,
        ...[lineRect.top, lineRect.bottom, target.top, target.bottom].map((y) => Math.round(y - rootRect.top)),
        ...[target.left, target.right, bounds.right].map((x) => Math.round(x - rootRect.left)),
      ].join();
      if (routedKey === key) return;
      routedKey = key;
      setArrow(routeArrow(root, line.element, target, visible ? reply : null, bounds.right));
    };
    const schedule = () => {
      frame ||= window.requestAnimationFrame(place);
    };
    line.element.dataset.replyOpen = "true";
    place();
    viewport.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.cancelAnimationFrame(frame);
      viewport.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      delete line.element.dataset.replyOpen;
      mark(null);
    };
  }, [controls, excerpt, line]);

  const lineAt = (target: EventTarget): RecapLine | null => {
    const element = target instanceof Element ? target.closest<HTMLElement>(LINE) : null;
    return element?.dataset.recapMessageId ? { messageId: element.dataset.recapMessageId, element } : null;
  };
  const onPointerOver = (event: PointerEvent) => {
    const over = event.pointerType === "mouse" && event.buttons === 0 ? lineAt(event.target) : null;
    if (over) intent.pointerEnter(over, null);
    else intent.pointerLeave();
  };
  const onPointerMove = () => {
    intent.pointerMove();
    // Crossing other lines on the way to the card, as slowly as it likes.
    if (controls.isLingering()) controls.linger();
  };
  const onFocus = (event: FocusEvent) => {
    const focused = event.target.matches(":focus-visible") ? lineAt(event.target) : null;
    if (focused) intent.focus(focused, null);
  };
  const animate = !prefersReducedMotion();

  return (
    <>
      <div
        ref={rootRef}
        onPointerOver={onPointerOver}
        onPointerMove={onPointerMove}
        onPointerLeave={intent.pointerLeave}
        onFocus={onFocus}
        onBlur={intent.blur}
      >
        {children}
      </div>
      {line
        ? createPortal(
            // The line itself opens the reply, so the card is only for the pointer.
            <span className="chat-choice-quote-layer" aria-hidden="true" data-agent-annotation-exclude="true" data-search-match-exclude="true">
              {excerpt ? (
                <button
                  ref={cardRef}
                  type="button"
                  tabIndex={-1}
                  className="chat-choice-quote-card"
                  data-agent-transcript-scroll-away-intent
                  onPointerEnter={controls.enterCard}
                  onPointerLeave={controls.leaveCard}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    controls.close();
                    openMessage(line.messageId);
                  }}
                >
                  <span key={line.messageId} className="chat-choice-quote-card__text" data-animate={animate ? "true" : undefined}>
                    <span className="chat-choice-quote-card__quote whitespace-pre-line px-0.5 text-[var(--text-primary)]">{excerpt}</span>
                  </span>
                </button>
              ) : null}
              <span ref={arrowRef} className="chat-choice-quote-arrow">
                {arrow && arrowReadyFor === line ? (
                  <span className="chat-choice-highlight-connector" data-long={arrow.long ? "true" : undefined}>
                    <HandDrawnArrow key={line.messageId} geometry={arrow.geometry} animate={animate} />
                  </span>
                ) : null}
              </span>
            </span>,
            document.body,
          )
        : null}
    </>
  );
}
