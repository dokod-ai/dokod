import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEventHandler,
  type MouseEventHandler,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { resolveFloatingHoverZIndex } from "../../FloatingHoverPopover";
import { buildQuoteCardArrow, type QuoteCardArrow } from "../choiceConnectorArrow";
import {
  measureHighlightLines,
  type ChoiceHighlightLine,
  type ChoiceQuoteExcerpt,
  type ScrollViewportBounds,
} from "../choiceQuoteHighlight";
import { ChoiceQuoteContext } from "./ChoiceQuoteContext";
import { HandDrawnArrow } from "./HandDrawnArrow";
import { HighlighterStroke } from "./HighlighterStroke";

const CARD_WIDTH_PX = 346;
const CARD_GAP_PX = 10;
const CARD_EDGE_PAD_PX = 8;
/** Kept free on the right for the arrow to swing around the card. */
const CARD_ARROW_ROOM_PX = 38;

/** The lines of the quote that the card has room for, relative to its text. */
function measureQuoteLines(text: HTMLElement, mark: HTMLElement, quote: string) {
  const range = document.createRange();
  range.selectNodeContents(mark);
  const clipBottom =
    mark.parentElement!.getBoundingClientRect().bottom - text.getBoundingClientRect().top;
  return measureHighlightLines(text, [range], quote).filter(
    (line) => line.y + line.height / 2 < clipBottom,
  );
}

const lineKey = (lines: readonly ChoiceHighlightLine[]) =>
  lines
    .flatMap((line) => [line.x, line.y, line.width, line.height])
    .map((value) => value.toFixed(1))
    .join();

/** The quote of a choice while it is folded away or scrolled out of sight. */
export function ChoiceQuoteCard({
  id,
  anchor,
  bounds,
  excerpt,
  arrowKey,
  arrowReady,
  animate,
  title,
  buttonRef,
  onClick,
  onKeyDown,
  onEnter,
  onLeave,
}: {
  id: string;
  anchor: HTMLElement;
  bounds: ScrollViewportBounds;
  excerpt: ChoiceQuoteExcerpt;
  arrowKey: string;
  arrowReady: boolean;
  animate: boolean;
  title: string;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onClick: MouseEventHandler;
  onKeyDown: KeyboardEventHandler;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const strokeId = useId();
  const textRef = useRef<HTMLSpanElement>(null);
  const quoteRef = useRef<HTMLElement>(null);
  const arrowLayerRef = useRef<HTMLSpanElement>(null);
  const [arrow, setArrow] = useState<{ key: string; drawn: QuoteCardArrow | null } | null>(
    null,
  );
  const [lines, setLines] = useState<readonly ChoiceHighlightLine[]>([]);

  // The owner renders again whenever the reply or the pane moves, so the card is placed on
  // every commit.
  useLayoutEffect(() => {
    const card = buttonRef.current;
    const arrowLayer = arrowLayerRef.current;
    const group = anchor.closest<HTMLElement>(".chat-inline-choices");
    if (!card || !arrowLayer || !group) return;

    const groupRect = group.getBoundingClientRect();
    const left = Math.max(bounds.left + CARD_EDGE_PAD_PX, groupRect.left);
    card.style.width = `${Math.min(CARD_WIDTH_PX, bounds.right - left - CARD_ARROW_ROOM_PX)}px`;
    const height = card.offsetHeight;
    const roomAbove = groupRect.top - bounds.top;
    const isBelow =
      roomAbove < height + CARD_GAP_PX && bounds.bottom - groupRect.bottom > roomAbove;
    const top = isBelow
      ? groupRect.bottom + CARD_GAP_PX
      : groupRect.top - CARD_GAP_PX - height;
    card.dataset.side = isBelow ? "below" : "above";
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
    arrowLayer.style.left = `${groupRect.left}px`;
    arrowLayer.style.top = `${groupRect.top}px`;

    if (textRef.current && quoteRef.current) {
      const measured = measureQuoteLines(textRef.current, quoteRef.current, excerpt.quote);
      if (lineKey(measured) !== lineKey(lines)) setLines(measured);
    }

    // Measured only once the text has settled, and relative to the choices, so scrolling
    // moves the arrow without routing it again.
    if (!arrowReady || !quoteRef.current) return;
    const toBox = (rect: DOMRect) => ({
      left: rect.left - groupRect.left,
      top: rect.top - groupRect.top,
      right: rect.right - groupRect.left,
      bottom: rect.bottom - groupRect.top,
    });
    const cardRect = card.getBoundingClientRect();
    const quoteEnd = Array.from(quoteRef.current.getClientRects())
      .filter((rect) => rect.bottom <= cardRect.bottom)
      .at(-1);
    if (!quoteEnd) return;
    const others = Array.from(group.children).filter((element) => element !== anchor);
    const layout = {
      quoteEnd: toBox(quoteEnd),
      card: toBox(cardRect),
      target: toBox(anchor.getBoundingClientRect()),
      otherChoices: others.map((element) => toBox(element.getBoundingClientRect())),
      otherLabels: others.flatMap((element) =>
        Array.from(element.children, (child) => toBox(child.getBoundingClientRect())),
      ),
      otherIcons: others.flatMap((element) =>
        Array.from(element.querySelectorAll("svg"), (icon) => toBox(icon.getBoundingClientRect())),
      ),
      bounds: {
        left: bounds.left - groupRect.left,
        top: 0,
        right: bounds.right - groupRect.left,
        bottom: 0,
      },
    };
    const key = [
      arrowKey,
      ...[layout.quoteEnd, layout.card, layout.target, ...layout.otherChoices, layout.bounds].flatMap(
        (box) => [box.left, box.top, box.right, box.bottom].map(Math.round),
      ),
    ].join();
    if (arrow?.key !== key) setArrow({ key, drawn: buildQuoteCardArrow(layout, arrowKey) });
  });

  return createPortal(
    <span
      className="chat-choice-quote-layer"
      style={{ zIndex: resolveFloatingHoverZIndex(anchor) }}
      data-agent-annotation-exclude="true"
      data-search-match-exclude="true"
    >
      <button
        ref={buttonRef}
        id={id}
        type="button"
        className="chat-choice-quote-card"
        aria-describedby={title ? `${strokeId}-hint` : undefined}
        data-agent-transcript-scroll-away-intent
        onClick={onClick}
        onKeyDown={onKeyDown}
        onPointerEnter={onEnter}
        onPointerLeave={onLeave}
        onFocus={onEnter}
        onBlur={onLeave}
      >
        <span
          ref={textRef}
          className="chat-choice-quote-card__text"
          data-animate={animate ? "true" : undefined}
        >
          <span className="chat-choice-highlight-overlay" aria-hidden="true">
            {lines.map((line) => (
              <HighlighterStroke
                key={line.key}
                line={line}
                idPrefix={`${strokeId}-${line.key}`}
                animate={false}
              />
            ))}
          </span>
          <ChoiceQuoteContext context={excerpt.before} />
          <span className="chat-choice-quote-card__quote">
            <mark ref={quoteRef}>{excerpt.quote}</mark>
          </span>
          <ChoiceQuoteContext context={excerpt.after} />
        </span>
      </button>
      {title ? (
        <span id={`${strokeId}-hint`} className="sr-only">
          {title}
        </span>
      ) : null}
      <span ref={arrowLayerRef} className="chat-choice-quote-arrow" aria-hidden="true">
        {arrowReady && arrow?.drawn && arrow.key.startsWith(arrowKey) ? (
          <span data-flipped={arrow.drawn.flipped ? "true" : undefined}>
            <HandDrawnArrow key={arrowKey} geometry={arrow.drawn.geometry} animate={animate} />
          </span>
        ) : null}
      </span>
    </span>,
    document.body,
  );
}
