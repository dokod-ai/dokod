import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import {
  DEFAULT_CHAT_VIEWPORT_HEIGHT,
  resolveAdaptiveReplyCollapseMetrics,
  shouldCollapseReplyHeight,
  subscribeChatViewportHeight,
} from "../replyCollapseThreshold";
import { isElementInHiddenPane } from "../ChatLayout";
import { registerLayoutWidthSnapListener } from "../layoutScrollLock";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { ChatMessageScopeContext } from "../expansionState";
import {
  ChevronDownIcon,
  ChevronUpIcon,
} from "@dokod/ui-system/icons/system-icons";
import { onLocalReadCacheCleared } from "../../localReadCache";
import { useDokodI18n } from "../../../i18n";
import { setBoundedMapEntry } from "../imagePreloadCache";
import {
  ChatCollapsibleMotionContext,
  type ChatReplyCollapseControl,
} from "./context";

let lastMeasuredChatViewportHeight = 0;

function readInitialCollapseViewportHeight(): number {
  if (lastMeasuredChatViewportHeight > 0) return lastMeasuredChatViewportHeight;
  if (typeof window !== "undefined" && window.innerHeight > 0) {
    return window.innerHeight;
  }
  return DEFAULT_CHAT_VIEWPORT_HEIGHT;
}

const COLLAPSE_EASE_X1 = 0.22;
const COLLAPSE_EASE_Y1 = 1;
const COLLAPSE_EASE_X2 = 0.36;
const COLLAPSE_EASE_Y2 = 1;
const COLLAPSE_EASE_CX = 3 * COLLAPSE_EASE_X1;
const COLLAPSE_EASE_BX = 3 * (COLLAPSE_EASE_X2 - COLLAPSE_EASE_X1) - COLLAPSE_EASE_CX;
const COLLAPSE_EASE_AX = 1 - COLLAPSE_EASE_CX - COLLAPSE_EASE_BX;
const COLLAPSE_EASE_CY = 3 * COLLAPSE_EASE_Y1;
const COLLAPSE_EASE_BY = 3 * (COLLAPSE_EASE_Y2 - COLLAPSE_EASE_Y1) - COLLAPSE_EASE_CY;
const COLLAPSE_EASE_AY = 1 - COLLAPSE_EASE_CY - COLLAPSE_EASE_BY;

function sampleCollapseBezierX(u: number): number {
  return ((COLLAPSE_EASE_AX * u + COLLAPSE_EASE_BX) * u + COLLAPSE_EASE_CX) * u;
}

function sampleCollapseBezierXDerivative(u: number): number {
  return (3 * COLLAPSE_EASE_AX * u + 2 * COLLAPSE_EASE_BX) * u + COLLAPSE_EASE_CX;
}

function sampleCollapseBezierY(u: number): number {
  return ((COLLAPSE_EASE_AY * u + COLLAPSE_EASE_BY) * u + COLLAPSE_EASE_CY) * u;
}

function evaluateCollapseEase(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  let u = t;
  for (let i = 0; i < 6; i += 1) {
    const err = sampleCollapseBezierX(u) - t;
    if (Math.abs(err) < 1e-6) break;
    const deriv = sampleCollapseBezierXDerivative(u);
    if (Math.abs(deriv) < 1e-6) break;
    u = Math.max(0, Math.min(1, u - err / deriv));
  }
  if (Math.abs(sampleCollapseBezierX(u) - t) >= 1e-5) {
    let lo = 0;
    let hi = 1;
    u = t;
    for (let i = 0; i < 12; i += 1) {
      const x = sampleCollapseBezierX(u);
      if (Math.abs(x - t) < 1e-6) break;
      if (x < t) lo = u;
      else hi = u;
      u = (lo + hi) * 0.5;
    }
  }
  return Math.max(0, Math.min(1, sampleCollapseBezierY(u)));
}

function collapseMotionDurationMs(heightDelta: number): number {
  return Math.round(Math.min(280, Math.max(240, 220 + Math.sqrt(Math.abs(heightDelta)) * 2.2)));
}

function isScrollCancelKey(key: string): boolean {
  return (
    key === "ArrowUp" ||
    key === "ArrowDown" ||
    key === "PageUp" ||
    key === "PageDown" ||
    key === "Home" ||
    key === "End" ||
    key === " "
  );
}

function computeExpandScrollDelta(
  scrollViewport: HTMLElement,
  cardEl: HTMLElement,
): number {
  const vpRect = scrollViewport.getBoundingClientRect();
  if (vpRect.height <= 0) return 0;
  const cardRect = cardEl.getBoundingClientRect();
  if (cardRect.height <= 0) return 0;

  const computed = window.getComputedStyle(scrollViewport);
  const scrollPadTop = Number.parseFloat(computed.scrollPaddingTop) || 0;
  const scrollPadBottom = Number.parseFloat(computed.scrollPaddingBottom) || 0;
  const dockEl =
    scrollViewport.parentElement?.querySelector<HTMLElement>(":scope > .chat-dock") ?? null;
  const dockOverlap =
    dockEl && dockEl.offsetHeight > 0
      ? Math.max(0, vpRect.bottom - dockEl.getBoundingClientRect().top)
      : 0;

  const usableHeight = Math.max(0, vpRect.height - scrollPadTop - dockOverlap);
  const padTop = Math.max(
    scrollPadTop + 8,
    Math.min(20, Math.max(8, Math.round(usableHeight * 0.04))),
  );
  const padBottom = Math.max(
    scrollPadBottom,
    dockOverlap + Math.min(24, Math.max(12, Math.round(usableHeight * 0.05))),
  );

  const cardTop = cardRect.top - vpRect.top;
  const cardBottom = cardRect.bottom - vpRect.top;
  const overflowBottom = cardBottom - (vpRect.height - padBottom);
  if (overflowBottom <= 1) return 0;
  const maxDownScroll = Math.max(0, cardTop - padTop);
  return Math.min(overflowBottom, maxDownScroll);
}

const COLLAPSE_PRE_PAINT_MARGIN_PX = 32;

function readObservedBoxSize(
  entries: readonly ResizeObserverEntry[],
): { readonly width: number; readonly height: number } | null {
  const entry = entries[entries.length - 1];
  if (!entry) return null;
  const rawBorderBox = entry.borderBoxSize as
    | ResizeObserverSize
    | readonly ResizeObserverSize[]
    | undefined;
  const box = Array.isArray(rawBorderBox) ? rawBorderBox[0] : rawBorderBox;
  if (box && typeof box.inlineSize === "number" && typeof box.blockSize === "number") {
    return { width: box.inlineSize, height: box.blockSize };
  }
  if (entry.contentRect) {
    return { width: entry.contentRect.width, height: entry.contentRect.height };
  }
  return null;
}

const replyCollapseMetricsCache = new Map<string, boolean>();
onLocalReadCacheCleared(() => {
  replyCollapseMetricsCache.clear();
  lastMeasuredChatViewportHeight = 0;
});

export const CollapsibleMarkdownBody = memo(function CollapsibleMarkdownBody({
  control,
  contentSignature,
  streaming,
  contentContainerRef,
  children,
}: {
  control: ChatReplyCollapseControl;
  contentSignature: string;
  streaming: boolean;
  contentContainerRef?: (node: HTMLDivElement | null) => void;
  children: ReactNode;
}) {
  const { t } = useDokodI18n();
  const messageScope = useContext(ChatMessageScopeContext);
  const motionBridge = useContext(ChatCollapsibleMotionContext);
  const motionBridgeRef = useRef(motionBridge);
  motionBridgeRef.current = motionBridge;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const fadeButtonRef = useRef<HTMLButtonElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const pendingToggleRef = useRef<{
    readonly prevViewportHeight: number;
    readonly direction: "expand" | "collapse";
  } | null>(null);
  const activeMotionRef = useRef<{
    readonly stop: (restoreRestingStyles: boolean) => void;
  } | null>(null);
  const needsMeasureAfterMotionRef = useRef(false);
  const setMergedContentRef = useCallback(
    (node: HTMLDivElement | null) => {
      contentRef.current = node;
      contentContainerRef?.(node);
    },
    [contentContainerRef],
  );
  const [viewportHeight, setViewportHeight] = useState<number>(readInitialCollapseViewportHeight);
  const adaptiveMetrics = useMemo(
    () => resolveAdaptiveReplyCollapseMetrics(viewportHeight),
    [viewportHeight],
  );
  const maxHeight = control.maxCollapsedHeight ?? adaptiveMetrics.collapsedHeight;
  const threshold =
    control.maxCollapsedHeight !== undefined || control.minOverflowHeight !== undefined
      ? maxHeight + (control.minOverflowHeight ?? adaptiveMetrics.minHiddenSavings)
      : adaptiveMetrics.threshold;
  const cacheKey = messageScope
    ? `${messageScope}:${contentSignature}:${maxHeight}:${threshold}`
    : "";
  const [measured, setMeasured] = useState<boolean>(() =>
    Boolean(cacheKey && replyCollapseMetricsCache.has(cacheKey)),
  );
  const [overflowing, setOverflowing] = useState<boolean>(() =>
    cacheKey ? (replyCollapseMetricsCache.get(cacheKey) ?? false) : false,
  );

  // Values `measure` last set. React queues even a same-value update until the next render,
  // so an unchanged measurement must not set state.
  const lastSetRef = useRef({ viewportHeight, measured, overflowing });
  const collapseStateRef = useRef({ collapsed: control.collapsed, threshold });
  collapseStateRef.current = { collapsed: control.collapsed, threshold };

  const measure = useCallback(() => {
    const node = contentRef.current;
    if (!node || node.closest('[data-pane-hidden="true"][inert]')) return;
    const scrollViewport = rootRef.current?.closest<HTMLElement>(".chat-viewport");
    const liveVpHeight =
      scrollViewport && scrollViewport.clientHeight > 0
        ? Math.round(scrollViewport.clientHeight)
        : window.innerHeight > 0
          ? Math.round(window.innerHeight)
          : DEFAULT_CHAT_VIEWPORT_HEIGHT;
    if (scrollViewport && scrollViewport.clientHeight > 0) {
      lastMeasuredChatViewportHeight = liveVpHeight;
    }
    const effectiveMetrics = resolveAdaptiveReplyCollapseMetrics(liveVpHeight);
    const effectiveMaxHeight = control.maxCollapsedHeight ?? effectiveMetrics.collapsedHeight;
    const effectiveThreshold =
      control.maxCollapsedHeight !== undefined || control.minOverflowHeight !== undefined
        ? effectiveMaxHeight + (control.minOverflowHeight ?? effectiveMetrics.minHiddenSavings)
        : effectiveMetrics.threshold;
    const effectiveCacheKey = messageScope
      ? `${messageScope}:${contentSignature}:${effectiveMaxHeight}:${effectiveThreshold}`
      : "";
    const nextOverflowing = shouldCollapseReplyHeight(node.scrollHeight, {
      ...effectiveMetrics,
      collapsedHeight: effectiveMaxHeight,
      threshold: effectiveThreshold,
    });
    if (effectiveCacheKey) {
      setBoundedMapEntry(
        replyCollapseMetricsCache,
        effectiveCacheKey,
        nextOverflowing,
        500,
      );
    }
    const last = lastSetRef.current;
    if (Math.abs(last.viewportHeight - liveVpHeight) >= 4) {
      last.viewportHeight = liveVpHeight;
      setViewportHeight(liveVpHeight);
    }
    if (!last.measured) {
      last.measured = true;
      setMeasured(true);
    }
    if (last.overflowing !== nextOverflowing) {
      last.overflowing = nextOverflowing;
      setOverflowing(nextOverflowing);
    }
  }, [contentSignature, control.maxCollapsedHeight, control.minOverflowHeight, messageScope]);

  useLayoutEffect(() => {
    if (streaming) return;
    measure();
  }, [measure, contentSignature, streaming]);

  useEffect(() => {
    if (streaming) return;
    const node = contentRef.current;
    if (!node) return;
    const scrollViewport = rootRef.current?.closest<HTMLElement>(".chat-viewport") ?? null;
    let frameId: number | null = null;
    let resizeTimerId: number | null = null;
    let lastObservedWidth: number | null = null;
    const cancelScheduled = () => {
      if (resizeTimerId !== null) {
        window.clearTimeout(resizeTimerId);
        resizeTimerId = null;
      }
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
        frameId = null;
      }
    };
    const scheduleMeasure = () => {
      if (frameId !== null) return;
      frameId = window.requestAnimationFrame(() => {
        frameId = null;
        measure();
      });
    };
    const scheduleResizeMeasure = () => {
      if (resizeTimerId !== null) window.clearTimeout(resizeTimerId);
      resizeTimerId = window.setTimeout(() => {
        resizeTimerId = null;
        scheduleMeasure();
      }, 150);
    };
    const handleResizeEntries = (entries: ResizeObserverEntry[]) => {
      if (activeMotionRef.current) {
        needsMeasureAfterMotionRef.current = true;
        return;
      }
      if (isElementInHiddenPane(node)) return;
      const observed = readObservedBoxSize(entries);
      if (observed && observed.width <= 0 && observed.height <= 0) return;

      const widthChanged =
        observed !== null &&
        lastObservedWidth !== null &&
        Math.abs(observed.width - lastObservedWidth) >= 1;
      if (observed !== null) {
        lastObservedWidth = observed.width;
      }

      const { collapsed, threshold: currentThreshold } = collapseStateRef.current;
      // Flush synchronously inside ResizeObserver (before paint) whenever a
      // collapsed reply grows across the fold threshold from height-only content
      // changes (e.g. inline HTML or images reporting natural height). Continuous
      // width drags stay debounced per layoutScrollLock rules.
      if (
        !widthChanged &&
        collapsed &&
        !lastSetRef.current.overflowing &&
        observed !== null &&
        observed.height >= currentThreshold - COLLAPSE_PRE_PAINT_MARGIN_PX
      ) {
        cancelScheduled();
        flushSync(measure);
        return;
      }

      if (!widthChanged && observed !== null) {
        if (resizeTimerId !== null) {
          window.clearTimeout(resizeTimerId);
          resizeTimerId = null;
        }
        scheduleMeasure();
        return;
      }

      scheduleResizeMeasure();
    };

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(handleResizeEntries)
        : null;
    resizeObserver?.observe(node);
    const unregisterWidthSnap = registerLayoutWidthSnapListener(node, () => {
      if (activeMotionRef.current || isElementInHiddenPane(node)) return;
      measure();
    });

    const unsubscribeViewportHeight = subscribeChatViewportHeight(
      scrollViewport,
      () => {
        scheduleMeasure();
      },
    );

    node.addEventListener("load", scheduleMeasure, true);
    return () => {
      if (resizeTimerId !== null) window.clearTimeout(resizeTimerId);
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      resizeObserver?.disconnect();
      unregisterWidthSnap();
      unsubscribeViewportHeight();
      node.removeEventListener("load", scheduleMeasure, true);
    };
  }, [measure, streaming]);

  const activeOverflowing = !streaming && overflowing;
  const isCollapsed = activeOverflowing && control.collapsed;
  const clampBeforeMeasure = !streaming && control.collapsed && !measured;

  const stopActiveMotion = useCallback((restoreRestingStyles: boolean) => {
    const active = activeMotionRef.current;
    if (!active) return;
    activeMotionRef.current = null;
    active.stop(restoreRestingStyles);
  }, []);

  const viewportStyle = useMemo<CSSProperties | undefined>(
    () =>
      isCollapsed
        ? { maxHeight: `${maxHeight}px` }
        : clampBeforeMeasure
          ? { maxHeight: `${maxHeight}px`, overflow: "hidden" }
          : undefined,
    [clampBeforeMeasure, isCollapsed, maxHeight],
  );

  const handleToggle = useCallback(() => {
    const prevViewportHeight = viewportRef.current?.getBoundingClientRect().height ?? null;
    stopActiveMotion(false);
    if (prevViewportHeight !== null && prevViewportHeight > 0) {
      pendingToggleRef.current = {
        prevViewportHeight,
        direction: isCollapsed ? "expand" : "collapse",
      };
    }
    motionBridgeRef.current?.onUserToggleStart?.();
    control.onToggle();
  }, [control, isCollapsed, stopActiveMotion]);

  useLayoutEffect(() => {
    const pendingToggle = pendingToggleRef.current;
    pendingToggleRef.current = null;
    const root = rootRef.current;
    const viewport = viewportRef.current;
    if (!pendingToggle || !root || !viewport) return;

    stopActiveMotion(false);

    const restoreRestingViewportStyles = () => {
      viewport.style.height = "";
      viewport.style.overflow = "";
      viewport.style.maxHeight = isCollapsed || clampBeforeMeasure ? `${maxHeight}px` : "";
      if (clampBeforeMeasure && !isCollapsed) {
        viewport.style.overflow = "hidden";
      }
      root.removeAttribute("data-collapsible-animating");
    };

    restoreRestingViewportStyles();

    const nextViewportHeight = viewport.getBoundingClientRect().height;
    const startViewportHeight = pendingToggle.prevViewportHeight;
    const heightDelta = nextViewportHeight - startViewportHeight;
    const isExpanding = !isCollapsed && pendingToggle.direction === "expand";

    const scrollViewport = root.closest<HTMLElement>(".chat-viewport");
    const cardEl = root.closest<HTMLElement>(".chat-markdown") ?? root;
    const bridge = motionBridgeRef.current;

    const desiredScrollDelta =
      isExpanding && scrollViewport && scrollViewport.clientHeight > 0
        ? computeExpandScrollDelta(scrollViewport, cardEl)
        : 0;
    const reducedMotion = prefersReducedMotion();

    if (reducedMotion || Math.abs(heightDelta) <= 4) {
      if (isExpanding && desiredScrollDelta > 0.5 && scrollViewport) {
        const maxScrollTop = Math.max(
          0,
          scrollViewport.scrollHeight - scrollViewport.clientHeight,
        );
        const nextScrollTop = Math.max(
          0,
          Math.min(maxScrollTop, scrollViewport.scrollTop + desiredScrollDelta),
        );
        if (Math.abs(scrollViewport.scrollTop - nextScrollTop) > 0.5) {
          scrollViewport.scrollTop = nextScrollTop;
        }
      }
      if (scrollViewport) bridge?.syncProgrammaticScroll?.(scrollViewport);
      return;
    }

    const duration = collapseMotionDurationMs(heightDelta);
    const startScrollTop = scrollViewport?.scrollTop ?? 0;
    let lastAppliedScrollTop = startScrollTop;
    let lastViewportHeight = startViewportHeight;
    let targetViewportHeight = nextViewportHeight;
    let scrollCancelled = desiredScrollDelta <= 0.5;
    let stopped = false;
    let rafId: number | null = null;
    let fadeAnim: Animation | null = null;

    root.setAttribute("data-collapsible-animating", isExpanding ? "expand" : "collapse");
    viewport.style.height = `${startViewportHeight}px`;
    viewport.style.maxHeight = "none";
    viewport.style.overflow = "hidden";

    if (isCollapsed && fadeButtonRef.current) {
      fadeAnim = fadeButtonRef.current.animate(
        [{ opacity: 0 }, { opacity: 1 }],
        {
          duration: Math.min(180, duration),
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        },
      );
    }

    const cancelScrollTracking = () => {
      scrollCancelled = true;
    };
    const onViewportKeyDown = (event: KeyboardEvent) => {
      if (isScrollCancelKey(event.key)) {
        scrollCancelled = true;
      }
    };

    const detachScrollCancelListeners = () => {
      if (!scrollViewport) return;
      scrollViewport.removeEventListener("wheel", cancelScrollTracking);
      scrollViewport.removeEventListener("touchstart", cancelScrollTracking);
      scrollViewport.removeEventListener("pointerdown", cancelScrollTracking);
      scrollViewport.removeEventListener("keydown", onViewportKeyDown);
    };

    if (scrollViewport && !scrollCancelled) {
      scrollViewport.addEventListener("wheel", cancelScrollTracking, { passive: true });
      scrollViewport.addEventListener("touchstart", cancelScrollTracking, { passive: true });
      scrollViewport.addEventListener("pointerdown", cancelScrollTracking, { passive: true });
      scrollViewport.addEventListener("keydown", onViewportKeyDown);
    }

    const finish = (restoreStyles: boolean) => {
      if (stopped) return;
      stopped = true;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      detachScrollCancelListeners();
      fadeAnim?.cancel();
      fadeAnim = null;
      if (restoreStyles) {
        restoreRestingViewportStyles();
      } else {
        root.removeAttribute("data-collapsible-animating");
      }
      if (scrollViewport) {
        motionBridgeRef.current?.syncProgrammaticScroll?.(scrollViewport);
      }
      if (activeMotionRef.current === controller) {
        activeMotionRef.current = null;
      }
      if (needsMeasureAfterMotionRef.current) {
        needsMeasureAfterMotionRef.current = false;
        measure();
      }
    };

    const controller = { stop: finish };
    activeMotionRef.current = controller;

    const startTime = performance.now();

    const step = (now: number) => {
      if (stopped) return;
      const rawProgress = Math.min(1, Math.max(0, (now - startTime) / duration));
      const eased = evaluateCollapseEase(rawProgress);

      if (isExpanding) {
        const measuredNatural = Math.round(viewport.scrollHeight);
        if (measuredNatural > targetViewportHeight + 2) {
          targetViewportHeight = measuredNatural;
        }
      }
      let currentScrollTop = 0;
      let prevMaxScrollTop = 0;
      if (scrollViewport && isExpanding && !scrollCancelled) {
        currentScrollTop = scrollViewport.scrollTop;
        if (Math.abs(currentScrollTop - lastAppliedScrollTop) > 2) {
          scrollCancelled = true;
        } else {
          prevMaxScrollTop = Math.max(
            0,
            scrollViewport.scrollHeight - scrollViewport.clientHeight,
          );
        }
      }

      const currentHeight =
        rawProgress < 1
          ? startViewportHeight + (targetViewportHeight - startViewportHeight) * eased
          : targetViewportHeight;

      if (rawProgress < 1) {
        viewport.style.height = `${currentHeight}px`;
      } else {
        restoreRestingViewportStyles();
      }

      if (scrollViewport && isExpanding && !scrollCancelled) {
        const desiredTop = startScrollTop + desiredScrollDelta * eased;
        const estimatedMaxScrollTop = Math.max(
          0,
          prevMaxScrollTop + (currentHeight - lastViewportHeight),
        );
        const nextScrollTop = Math.max(0, Math.min(estimatedMaxScrollTop, desiredTop));
        if (Math.abs(currentScrollTop - nextScrollTop) > 0.25) {
          scrollViewport.scrollTop = nextScrollTop;
          lastAppliedScrollTop = nextScrollTop;
        } else {
          lastAppliedScrollTop = currentScrollTop;
        }
      }
      lastViewportHeight = currentHeight;

      if (rawProgress < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        finish(false);
      }
    };

    rafId = window.requestAnimationFrame(step);
  }, [clampBeforeMeasure, isCollapsed, maxHeight, stopActiveMotion]);

  useEffect(() => {
    return () => {
      stopActiveMotion(true);
    };
  }, [stopActiveMotion]);

  const hasCollapsedClues = Boolean(isCollapsed && control.collapsedClues);
  return (
    <div
      ref={rootRef}
      className="chat-markdown-collapsible"
      data-collapsible-overflow={activeOverflowing ? "true" : undefined}
      data-collapsed={isCollapsed ? "true" : undefined}
      data-has-clues={hasCollapsedClues ? "true" : undefined}
      data-reply-collapsed={control.collapsed ? "true" : undefined}
    >
      <div className="chat-markdown-collapsible__stage">
        <div
          ref={viewportRef}
          className="chat-markdown-collapsible__viewport"
          style={viewportStyle}
        >
          <div ref={setMergedContentRef} className="chat-markdown-collapsible__content">
            {children}
          </div>
          {activeOverflowing && !isCollapsed ? (
            <div
              className="chat-markdown-collapsible__toggle-row"
              data-agent-annotation-exclude="true"
            >
              <button
                type="button"
                className="chat-markdown-collapsible__toggle"
                data-agent-transcript-scroll-away-intent
                aria-expanded={true}
                onClick={handleToggle}
              >
                <span>{t("common.chat.markdown.collapseReply")}</span>
                <ChevronUpIcon
                  size={12}
                  className="chat-markdown-collapsible__chevron"
                  aria-hidden="true"
                />
              </button>
            </div>
          ) : null}
        </div>
        {isCollapsed ? (
          <button
            ref={fadeButtonRef}
            type="button"
            className="chat-markdown-collapsible__fade-button"
            data-agent-annotation-exclude="true"
            data-agent-transcript-scroll-away-intent
            aria-expanded={false}
            onClick={handleToggle}
          >
            <span className="chat-markdown-collapsible__label">
              <span>{t("common.chat.markdown.expandReply")}</span>
              <ChevronDownIcon
                size={12}
                className="chat-markdown-collapsible__chevron"
                aria-hidden="true"
              />
            </span>
          </button>
        ) : null}
      </div>
      {hasCollapsedClues ? (
        <div className="chat-markdown-collapsible__clues" data-agent-annotation-exclude="true">
          {control.collapsedClues}
        </div>
      ) : null}
    </div>
  );
});
