import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type RefObject,
} from "react";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { useDokodI18n } from "../../../i18n";
import {
  measureChoiceHighlight,
  measureScrollViewportBounds,
  readChoiceQuoteExcerpt,
  resolveChoiceQuoteRanges,
  type ChoiceHighlightLine,
  type ChoiceHighlightPlacement,
  type ChoiceQuoteExcerpt,
  type ScrollViewportBounds,
} from "../choiceQuoteHighlight";
import { measureChoiceConnector, type ChoiceConnectorArrow } from "../choiceConnectorArrow";
import { CHOICE_ARROW_REVEAL_DELAY_MS } from "./choiceHoverIntent";
import { ChoiceQuoteCard } from "./ChoiceQuoteCard";
import { ChatCollapsibleMotionContext } from "./context";
import { HandDrawnArrow } from "./HandDrawnArrow";
import { HighlighterStroke } from "./HighlighterStroke";

/** On top of the delay the choices wait before they report that the pointer left. */
const CARD_LEAVE_CHOICE_MS = 105;
const CARD_LEAVE_MS = 145;
const REVEAL_PIN_DURATION_MS = 2200;
const JUMP_SCROLL_TOP_OFFSET_PX = 36;
const JUMP_SCROLL_DURATION_MS = 220;
const SCROLL_DISMISS_THRESHOLD_PX = 8;

interface QuoteCardState {
  readonly anchor: HTMLElement;
  readonly bounds: ScrollViewportBounds;
  readonly excerpt: ChoiceQuoteExcerpt;
}

interface OverlayMeasurementState {
  readonly lines: readonly ChoiceHighlightLine[];
  readonly placement: ChoiceHighlightPlacement;
  readonly card: QuoteCardState | null;
  readonly connector: ChoiceConnectorArrow | null;
}

const EMPTY_STATE: OverlayMeasurementState = {
  lines: [],
  placement: "visible",
  card: null,
  connector: null,
};

/** The last button of a choice, where Tab leaves it. */
function lastButtonOf(choice: HTMLElement | null): HTMLElement | null {
  if (!choice || choice.matches("button")) return choice;
  return Array.from(choice.querySelectorAll<HTMLElement>("button")).at(-1) ?? null;
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

function animateViewportScrollTop(
  vp: HTMLElement,
  targetTop: number,
  onComplete?: () => void,
): () => void {
  const startTop = vp.scrollTop;
  const delta = targetTop - startTop;
  if (Math.abs(delta) <= 1 || prefersReducedMotion()) {
    vp.scrollTop = targetTop;
    onComplete?.();
    return () => {};
  }

  let rafId = 0;
  let cancelled = false;
  let startTime: number | null = null;
  let baseTop = startTop;
  let lastTop = startTop;

  const stop = () => {
    if (cancelled) return;
    cancelled = true;
    if (rafId !== 0) window.cancelAnimationFrame(rafId);
    vp.removeEventListener("wheel", stop);
    vp.removeEventListener("touchstart", stop);
    vp.removeEventListener("pointerdown", stop);
    window.removeEventListener("keydown", stop);
  };

  vp.addEventListener("wheel", stop, { passive: true });
  vp.addEventListener("touchstart", stop, { passive: true });
  vp.addEventListener("pointerdown", stop, { passive: true });
  window.addEventListener("keydown", stop, { passive: true });

  const step = (now: number) => {
    if (cancelled) return;
    if (startTime === null) startTime = now;
    const progress = Math.min(1, Math.max(0, (now - startTime) / JUMP_SCROLL_DURATION_MS));
    // Earlier messages may load above meanwhile, moving the target along with the viewport.
    baseTop += vp.scrollTop - lastTop;
    vp.scrollTop = baseTop + delta * easeOutCubic(progress);
    lastTop = vp.scrollTop;
    if (progress < 1) {
      rafId = window.requestAnimationFrame(step);
    } else {
      stop();
      onComplete?.();
    }
  };

  rafId = window.requestAnimationFrame(step);
  return stop;
}

function scrollQuoteIntoView(
  host: HTMLElement,
  quote: string,
  onComplete?: () => void,
): (() => void) | null {
  const ranges = resolveChoiceQuoteRanges(host, quote);
  if (ranges.length === 0) return null;
  const targetRect = ranges[0]!.getBoundingClientRect();
  if (targetRect.width <= 0 && targetRect.height <= 0) return null;

  const bounds = measureScrollViewportBounds(host);
  if (!bounds) return null;

  if (bounds.viewport) {
    const vp = bounds.viewport;
    const maxScrollTop = Math.max(0, vp.scrollHeight - vp.clientHeight);
    const delta = targetRect.top - (bounds.top + JUMP_SCROLL_TOP_OFFSET_PX);
    const nextScrollTop = Math.max(0, Math.min(maxScrollTop, vp.scrollTop + delta));
    if (Math.abs(nextScrollTop - vp.scrollTop) > 1) {
      return animateViewportScrollTop(vp, nextScrollTop, onComplete);
    }
    onComplete?.();
    return null;
  }

  if (typeof window !== "undefined") {
    const delta = targetRect.top - (bounds.top + JUMP_SCROLL_TOP_OFFSET_PX);
    if (Math.abs(delta) > 1) {
      window.scrollTo({
        top: Math.max(0, window.scrollY + delta),
        behavior: prefersReducedMotion() ? "instant" : "smooth",
      });
    }
    onComplete?.();
  }
  return null;
}

export const ChatChoiceHighlightOverlay = memo(function ChatChoiceHighlightOverlay({
  hostRef,
  anchorRef,
  activeQuote,
  activeChoice,
  syncKey,
  resetKey = 0,
}: {
  hostRef: RefObject<HTMLDivElement | null>;
  anchorRef?: RefObject<HTMLElement | null>;
  activeQuote: string | null;
  /** Tells apart choices that quote the same sentence. */
  activeChoice?: string | null;
  syncKey?: number;
  resetKey?: number;
}) {
  const { t } = useDokodI18n();
  const motionBridge = useContext(ChatCollapsibleMotionContext);
  const instanceId = useId();
  const cardId = `${instanceId}-card`;
  const [measurement, setMeasurement] = useState<OverlayMeasurementState>(EMPTY_STATE);
  const [retainedGuideQuote, setRetainedGuideQuote] = useState<string | null>(null);
  const [pinnedRevealQuote, setPinnedRevealQuote] = useState<string | null>(null);
  const [consumedGuideQuote, setConsumedGuideQuote] = useState<string | null>(null);
  const [readyConnectorKey, setReadyConnectorKey] = useState<string | null>(null);
  const [readyGuideArrowKey, setReadyGuideArrowKey] = useState<string | null>(null);

  const prevActiveQuoteRef = useRef<string | null>(null);
  const prevResetKeyRef = useRef(resetKey);
  const lastPlacementRef = useRef<ChoiceHighlightPlacement>("visible");
  const lastAnchorElRef = useRef<HTMLElement | null>(null);
  const retainedScrollTopRef = useRef<number | null>(null);
  const lingerTimerRef = useRef<number | null>(null);
  const revealPinTimerRef = useRef<number | null>(null);
  const guideHoveredRef = useRef(false);
  const cardRef = useRef<HTMLButtonElement | null>(null);
  const pendingScrollAfterExpandRef = useRef<string | null>(null);
  const programmaticScrollUntilRef = useRef(0);
  const cancelScrollAnimRef = useRef<(() => void) | null>(null);
  const recomputeRef = useRef<(() => void) | null>(null);

  // Handed over while rendering: a commit without any quote would unmount the guide
  // that the pointer or the focus is moving to.
  const [renderedActiveQuote, setRenderedActiveQuote] = useState(activeQuote);
  const [lastChoice, setLastChoice] = useState(activeChoice);
  if (activeChoice && lastChoice !== activeChoice) setLastChoice(activeChoice);
  if (renderedActiveQuote !== activeQuote) {
    setRenderedActiveQuote(activeQuote);
    if (
      !activeQuote &&
      renderedActiveQuote !== consumedGuideQuote &&
      measurement.placement !== "visible" &&
      prevResetKeyRef.current === resetKey
    ) {
      setRetainedGuideQuote(renderedActiveQuote);
    }
  }

  const clearLingerTimer = useCallback(() => {
    if (lingerTimerRef.current !== null) {
      window.clearTimeout(lingerTimerRef.current);
      lingerTimerRef.current = null;
    }
  }, []);

  const clearRevealPinTimer = useCallback(() => {
    if (revealPinTimerRef.current !== null) {
      window.clearTimeout(revealPinTimerRef.current);
      revealPinTimerRef.current = null;
    }
  }, []);

  const dismissAllGuides = useCallback(() => {
    clearLingerTimer();
    clearRevealPinTimer();
    guideHoveredRef.current = false;
    pendingScrollAfterExpandRef.current = null;
    retainedScrollTopRef.current = null;
    setRetainedGuideQuote(null);
    setPinnedRevealQuote(null);
  }, [clearLingerTimer, clearRevealPinTimer]);

  const startLingerClear = useCallback(
    (delayMs: number) => {
      clearLingerTimer();
      lingerTimerRef.current = window.setTimeout(() => {
        lingerTimerRef.current = null;
        if (!guideHoveredRef.current) {
          retainedScrollTopRef.current = null;
          setRetainedGuideQuote(null);
        }
      }, delayMs);
    },
    [clearLingerTimer],
  );

  const pinRevealQuote = useCallback(
    (quote: string) => {
      clearLingerTimer();
      clearRevealPinTimer();
      guideHoveredRef.current = false;
      retainedScrollTopRef.current = null;
      setRetainedGuideQuote(null);
      setPinnedRevealQuote(quote);
      revealPinTimerRef.current = window.setTimeout(() => {
        revealPinTimerRef.current = null;
        pendingScrollAfterExpandRef.current = null;
        setPinnedRevealQuote(null);
      }, REVEAL_PIN_DURATION_MS);
    },
    [clearLingerTimer, clearRevealPinTimer],
  );

  // Bridge pointer travel from a choice to the card, which shows only while the hovered
  // quote is folded or offscreen.
  useEffect(() => {
    const prev = prevActiveQuoteRef.current;
    prevActiveQuoteRef.current = activeQuote;

    if (prevResetKeyRef.current !== resetKey) {
      prevResetKeyRef.current = resetKey;
      lastPlacementRef.current = "visible";
      lastAnchorElRef.current = null;
      setConsumedGuideQuote(null);
      dismissAllGuides();
      return;
    }

    if (activeQuote) {
      clearLingerTimer();
      retainedScrollTopRef.current = null;
      lastAnchorElRef.current = anchorRef?.current ?? null;
      setRetainedGuideQuote(null);
      if (consumedGuideQuote && consumedGuideQuote !== activeQuote) {
        setConsumedGuideQuote(null);
      }
      if (pinnedRevealQuote && pinnedRevealQuote !== activeQuote) {
        clearRevealPinTimer();
        pendingScrollAfterExpandRef.current = null;
        setPinnedRevealQuote(null);
      }
      return;
    }

    if (consumedGuideQuote) {
      setConsumedGuideQuote(null);
    }

    if (
      prev &&
      prev !== consumedGuideQuote &&
      lastPlacementRef.current !== "visible"
    ) {
      const scrollViewport = hostRef.current?.closest<HTMLElement>(".chat-viewport");
      retainedScrollTopRef.current = scrollViewport
        ? scrollViewport.scrollTop
        : typeof window !== "undefined"
          ? window.scrollY
          : 0;
      setRetainedGuideQuote(prev);
      if (!guideHoveredRef.current) {
        startLingerClear(CARD_LEAVE_CHOICE_MS);
      }
    } else if (!prev) {
      clearLingerTimer();
      retainedScrollTopRef.current = null;
      setRetainedGuideQuote(null);
    }
  }, [
    activeChoice,
    activeQuote,
    anchorRef,
    clearLingerTimer,
    clearRevealPinTimer,
    consumedGuideQuote,
    dismissAllGuides,
    hostRef,
    pinnedRevealQuote,
    resetKey,
    startLingerClear,
  ]);

  useEffect(
    () => () => {
      clearLingerTimer();
      clearRevealPinTimer();
      cancelScrollAnimRef.current?.();
      cancelScrollAnimRef.current = null;
    },
    [clearLingerTimer, clearRevealPinTimer],
  );

  const effectiveQuote = activeQuote ?? pinnedRevealQuote ?? retainedGuideQuote;

  const connectorArrowKey =
    activeQuote && activeQuote !== consumedGuideQuote
      ? `${resetKey}\0${activeChoice ?? ""}\0${activeQuote}`
      : null;
  const guideArrowKey =
    effectiveQuote && effectiveQuote !== consumedGuideQuote
      ? `${resetKey}\0${lastChoice ?? ""}\0${effectiveQuote}`
      : null;

  useEffect(() => {
    if (!connectorArrowKey) {
      setReadyConnectorKey(null);
      return;
    }
    const timerId = window.setTimeout(() => {
      setReadyConnectorKey(connectorArrowKey);
    }, CHOICE_ARROW_REVEAL_DELAY_MS);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [connectorArrowKey]);

  useEffect(() => {
    // The choices can hand over directly, so coming back to one has to wait again too.
    setReadyGuideArrowKey(null);
    if (!guideArrowKey) return;
    const timerId = window.setTimeout(() => {
      setReadyGuideArrowKey(guideArrowKey);
    }, CHOICE_ARROW_REVEAL_DELAY_MS);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [guideArrowKey]);

  const isConnectorArrowReady =
    connectorArrowKey !== null && readyConnectorKey === connectorArrowKey;
  const isGuideArrowReady =
    guideArrowKey !== null && readyGuideArrowKey === guideArrowKey;

  // Clean up retained/pinned guides on Escape, window blur, tab hide, or clicking
  // elsewhere so a guide can never linger stuck on screen after focus/window switches.
  useEffect(() => {
    if (!effectiveQuote) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setConsumedGuideQuote(effectiveQuote);
      if (document.activeElement === cardRef.current) {
        lastButtonOf(lastAnchorElRef.current)?.focus({ preventScroll: true });
      }
      dismissAllGuides();
    };
    const handleWindowBlur = () => {
      if (activeQuote) {
        setConsumedGuideQuote(activeQuote);
      }
      dismissAllGuides();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        if (activeQuote) {
          setConsumedGuideQuote(activeQuote);
        }
        dismissAllGuides();
      }
    };
    const handleDocumentPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(".chat-choice-quote-card, .chat-inline-choices-wrap")) return;
      if (activeQuote) {
        setConsumedGuideQuote(activeQuote);
      }
      dismissAllGuides();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("blur", handleWindowBlur);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    document.addEventListener("pointerdown", handleDocumentPointerDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("blur", handleWindowBlur);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      document.removeEventListener("pointerdown", handleDocumentPointerDown, true);
    };
  }, [activeQuote, dismissAllGuides, effectiveQuote]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!effectiveQuote || !host) {
      lastPlacementRef.current = "visible";
      setMeasurement((prev) => (prev === EMPTY_STATE ? prev : EMPTY_STATE));
      return;
    }

    let rafId = 0;
    let connector: ChoiceConnectorArrow | null = null;
    // Read again only after the reply changed, not while it scrolls.
    let excerpt: ChoiceQuoteExcerpt | null = null;
    const recompute = () => {
      const currentHost = hostRef.current;
      if (!currentHost || !currentHost.isConnected) {
        lastPlacementRef.current = "visible";
        setMeasurement(EMPTY_STATE);
        return;
      }
      const ranges = resolveChoiceQuoteRanges(currentHost, effectiveQuote);
      if (ranges.length === 0) {
        lastPlacementRef.current = "visible";
        setMeasurement((prev) => (prev === EMPTY_STATE ? prev : EMPTY_STATE));
        return;
      }

      const measured = measureChoiceHighlight(currentHost, ranges, effectiveQuote);

      // Wait until ChatMarkdownCollapsible finishes its own expand animation
      // before running any follow-up scroll so two rAF loops never fight over scrollTop.
      const isAnimatingExpand = Boolean(
        currentHost.querySelector(".chat-markdown-collapsible[data-collapsible-animating]"),
      );
      if (
        pendingScrollAfterExpandRef.current === effectiveQuote &&
        measured.placement !== "folded" &&
        !isAnimatingExpand
      ) {
        pendingScrollAfterExpandRef.current = null;
        if (measured.placement === "above" || measured.placement === "below") {
          programmaticScrollUntilRef.current = Date.now() + 700;
          cancelScrollAnimRef.current?.();
          cancelScrollAnimRef.current = scrollQuoteIntoView(
            currentHost,
            effectiveQuote,
            () => recomputeRef.current?.(),
          );
        }
      }

      lastPlacementRef.current = measured.placement;

      const cardAnchor = anchorRef?.current ?? lastAnchorElRef.current;
      if (measured.placement !== "visible") {
        excerpt ??= readChoiceQuoteExcerpt(currentHost, ranges[0]!);
      }
      const card =
        measured.placement !== "visible" &&
        excerpt && cardAnchor?.isConnected && measured.viewportBounds
          ? { anchor: cardAnchor, bounds: measured.viewportBounds, excerpt }
          : null;

      const connectorAnchor = activeQuote ? anchorRef?.current : null;
      connector =
        connectorAnchor && measured.placement === "visible"
          ? measureChoiceConnector({
              host: currentHost,
              anchor: connectorAnchor,
              ranges,
              lines: measured.lines,
              viewportBounds: measured.viewportBounds,
              seedKey: `quote:${effectiveQuote}`,
              previous: connector,
            })
          : null;

      setMeasurement({
        lines: measured.lines,
        placement: measured.placement,
        card,
        connector,
      });
    };

    const scheduleRecompute = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        recompute();
      });
    };

    const scrollViewport = host.closest<HTMLElement>(".chat-viewport");
    const handleViewportScroll = () => {
      if (
        !activeQuote &&
        !pinnedRevealQuote &&
        retainedGuideQuote &&
        Date.now() > programmaticScrollUntilRef.current
      ) {
        const currentScrollTop = scrollViewport
          ? scrollViewport.scrollTop
          : window.scrollY;
        const startScrollTop = retainedScrollTopRef.current ?? currentScrollTop;
        if (Math.abs(currentScrollTop - startScrollTop) > SCROLL_DISMISS_THRESHOLD_PX) {
          clearLingerTimer();
          guideHoveredRef.current = false;
          retainedScrollTopRef.current = null;
          setRetainedGuideQuote(null);
          return;
        }
      }
      scheduleRecompute();
    };

    recomputeRef.current = recompute;
    recompute();

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(scheduleRecompute)
        : null;
    resizeObserver?.observe(host);
    if (scrollViewport) resizeObserver?.observe(scrollViewport);

    const mutationObserver =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver((records) => {
            let sawCollapseLifecycleChange = false;
            let sawOtherMutation = false;
            for (const record of records) {
              const target =
                record.target instanceof Element
                  ? record.target
                  : record.target.parentElement;
              if (
                target?.closest(
                  ".chat-choice-highlight-overlay, .chat-choice-highlight-guide",
                )
              ) {
                continue;
              }
              if (
                record.type === "childList" &&
                [...record.addedNodes, ...record.removedNodes].every(
                  (node) =>
                    node instanceof Element &&
                    node.hasAttribute("data-chat-markdown-overlay"),
                )
              ) {
                continue;
              }
              if (
                record.attributeName === "data-collapsed" ||
                record.attributeName === "data-collapsible-animating"
              ) {
                sawCollapseLifecycleChange = true;
              } else {
                sawOtherMutation = true;
              }
            }
            if (sawOtherMutation) excerpt = null;
            if (sawCollapseLifecycleChange) {
              if (rafId !== 0) {
                window.cancelAnimationFrame(rafId);
                rafId = 0;
              }
              recompute();
            } else if (sawOtherMutation) {
              scheduleRecompute();
            }
          })
        : null;
    mutationObserver?.observe(host, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["data-collapsed", "data-collapsible-animating", "style", "class"],
    });

    scrollViewport?.addEventListener("scroll", handleViewportScroll, {
      passive: true,
    });
    window.addEventListener("scroll", handleViewportScroll, { passive: true });
    // A wide table scrolls inside the reply, and its scroll events do not bubble.
    host.addEventListener("scroll", scheduleRecompute, { capture: true, passive: true });
    window.addEventListener("resize", scheduleRecompute, { passive: true });

    return () => {
      if (recomputeRef.current === recompute) recomputeRef.current = null;
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      scrollViewport?.removeEventListener("scroll", handleViewportScroll);
      window.removeEventListener("scroll", handleViewportScroll);
      host.removeEventListener("scroll", scheduleRecompute, { capture: true });
      window.removeEventListener("resize", scheduleRecompute);
    };
  }, [
    activeChoice,
    activeQuote,
    anchorRef,
    clearLingerTimer,
    effectiveQuote,
    hostRef,
    pinnedRevealQuote,
    retainedGuideQuote,
    syncKey,
  ]);

  const handleCardClick = useCallback((event: MouseEvent) => {
    const host = hostRef.current;
    if (!host || !effectiveQuote) return;
    setConsumedGuideQuote(effectiveQuote);
    programmaticScrollUntilRef.current = Date.now() + 800;
    pinRevealQuote(effectiveQuote);
    const expandButton =
      measurement.placement === "folded"
        ? host.querySelector<HTMLButtonElement>(".chat-markdown-collapsible__fade-button")
        : null;
    if (expandButton) {
      pendingScrollAfterExpandRef.current = effectiveQuote;
      expandButton.click();
    } else {
      // The card sits outside the conversation, which would otherwise keep following its end.
      motionBridge?.onUserToggleStart?.();
      cancelScrollAnimRef.current?.();
      const viewport = host.closest<HTMLElement>(".chat-viewport");
      cancelScrollAnimRef.current = scrollQuoteIntoView(host, effectiveQuote, () => {
        if (viewport) motionBridge?.syncProgrammaticScroll?.(viewport);
        recomputeRef.current?.();
      });
    }
    // The card goes away; a keyboard user continues from the choice it belongs to.
    if (event.detail === 0) {
      lastButtonOf(lastAnchorElRef.current)?.focus({ preventScroll: true });
    }
  }, [effectiveQuote, hostRef, measurement.placement, motionBridge, pinRevealQuote]);

  const handleCardEnter = useCallback(() => {
    guideHoveredRef.current = true;
    clearLingerTimer();
  }, [clearLingerTimer]);

  const handleCardLeave = useCallback(() => {
    guideHoveredRef.current = false;
    if (!activeQuote) {
      startLingerClear(CARD_LEAVE_MS);
    }
  }, [activeQuote, startLingerClear]);

  const animate = !prefersReducedMotion();
  const showStrokes =
    measurement.placement === "visible" && measurement.lines.length > 0;
  const connectorGeometry =
    showStrokes &&
    isConnectorArrowReady &&
    activeQuote &&
    activeQuote !== consumedGuideQuote
      ? (measurement.connector?.geometry ?? null)
      : null;
  const card =
    !pinnedRevealQuote && effectiveQuote !== consumedGuideQuote ? measurement.card : null;
  const cardAnchor = card?.anchor;

  // The choice keeps its hover look while the pointer is on the card.
  useEffect(() => {
    if (!cardAnchor) return;
    cardAnchor.setAttribute("data-quote-card-open", cardId);
    return () => cardAnchor.removeAttribute("data-quote-card-open");
  }, [cardAnchor, cardId]);

  // The pointer may cross other choices on its way to the card, as slowly as it likes.
  useEffect(() => {
    const group = activeQuote ? null : cardAnchor?.closest<HTMLElement>(".chat-inline-choices");
    if (!group) return;
    const handleCrossing = () => startLingerClear(CARD_LEAVE_MS);
    group.addEventListener("pointermove", handleCrossing, { passive: true });
    return () => group.removeEventListener("pointermove", handleCrossing);
  }, [activeQuote, cardAnchor, startLingerClear]);

  // The card is rendered at the end of the document, so Tab is routed to it from the last
  // button of the focused choice and back.
  useEffect(() => {
    const lastButton = activeQuote && cardAnchor ? lastButtonOf(cardAnchor) : null;
    if (!lastButton) return;
    const handleChoiceTab = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.shiftKey || !cardRef.current) return;
      event.preventDefault();
      cardRef.current.focus({ preventScroll: true });
    };
    lastButton.addEventListener("keydown", handleChoiceTab);
    return () => lastButton.removeEventListener("keydown", handleChoiceTab);
  }, [activeQuote, cardAnchor]);

  const handleCardKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key !== "Tab") return;
    // Without preventDefault, a forward Tab goes on from the choice to what follows it.
    if (event.shiftKey) event.preventDefault();
    lastButtonOf(lastAnchorElRef.current)?.focus({ preventScroll: true });
  };

  if (!effectiveQuote) return null;
  if (!showStrokes && !card) return null;

  return (
    <>
      {showStrokes ? (
        <span
          className="chat-choice-highlight-overlay"
          aria-hidden="true"
          data-chat-markdown-overlay="true"
          data-agent-annotation-exclude="true"
          data-search-match-exclude="true"
        >
          {measurement.lines.map((line) => (
            <HighlighterStroke
              key={`${effectiveQuote}:${line.key}`}
              line={line}
              idPrefix={`${instanceId}-${line.key}`}
              animate={animate}
            />
          ))}
        </span>
      ) : null}
      {connectorGeometry ? (
        <span
          className="chat-choice-highlight-guide chat-choice-highlight-connector"
          data-long={measurement.connector?.long ? "true" : undefined}
          aria-hidden="true"
          data-chat-markdown-overlay="true"
          data-agent-annotation-exclude="true"
          data-search-match-exclude="true"
        >
          <HandDrawnArrow
            key={`connector:${activeChoice}:${effectiveQuote}`}
            geometry={connectorGeometry}
            animate={animate}
          />
        </span>
      ) : null}
      {card && guideArrowKey ? (
        <ChoiceQuoteCard
          id={cardId}
          anchor={card.anchor}
          bounds={card.bounds}
          excerpt={card.excerpt}
          arrowKey={guideArrowKey}
          arrowReady={isGuideArrowReady}
          animate={animate}
          title={t(
            measurement.placement === "above"
              ? "common.chat.markdown.choiceHighlightAboveAria"
              : measurement.placement === "below"
                ? "common.chat.markdown.choiceHighlightBelowAria"
                : "common.chat.markdown.choiceHighlightJump",
          )}
          buttonRef={cardRef}
          onClick={handleCardClick}
          onKeyDown={handleCardKeyDown}
          onEnter={handleCardEnter}
          onLeave={handleCardLeave}
        />
      ) : null}
    </>
  );
});
