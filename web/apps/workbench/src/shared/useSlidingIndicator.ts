import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { prefersReducedMotion } from "@dokod/ui-system/motion";

interface IndicatorRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const LAYOUT_TRANSITION_PROPERTIES = new Set([
  "width",
  "height",
  "max-width",
  "max-height",
  "min-width",
  "min-height",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "gap",
  "row-gap",
  "column-gap",
  "flex-basis",
  "font-size",
]);

function isSameRect(a: IndicatorRect | null, b: IndicatorRect): boolean {
  return (
    a !== null &&
    a.left === b.left &&
    a.top === b.top &&
    a.width === b.width &&
    a.height === b.height
  );
}

function readAllIndicatorRects(container: HTMLElement): Map<string, IndicatorRect> {
  const rects = new Map<string, IndicatorRect>();
  const nodes = container.querySelectorAll<HTMLElement>("[data-indicator-key]");
  for (const node of nodes) {
    const key = node.dataset.indicatorKey;
    if (key === undefined) continue;
    const width = node.offsetWidth;
    const height = node.offsetHeight;
    if (width === 0 && height === 0) continue;
    rects.set(key, {
      left: node.offsetLeft,
      top: node.offsetTop,
      width,
      height,
    });
  }
  return rects;
}

function queryIndicatorTarget(
  container: HTMLElement,
  activeKey: string,
): HTMLElement | null {
  const escaped =
    typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(activeKey)
      : activeKey.replace(/["\\]/g, "\\$&");
  return container.querySelector<HTMLElement>(
    `[data-indicator-key="${escaped}"]`,
  );
}

function applyIndicatorDom(
  container: HTMLElement,
  indicator: HTMLElement,
  rect: IndicatorRect | null,
  shouldAnimate: boolean,
): void {
  if (!rect) {
    indicator.style.visibility = "hidden";
    delete indicator.dataset.animated;
    delete container.dataset.hasIndicator;
    return;
  }
  if (shouldAnimate) {
    indicator.dataset.animated = "true";
  } else {
    delete indicator.dataset.animated;
  }
  indicator.style.transform = `translate3d(${rect.left}px, ${rect.top}px, 0)`;
  indicator.style.width = `${rect.width}px`;
  indicator.style.height = `${rect.height}px`;
  indicator.style.visibility = "";
  container.dataset.hasIndicator = "true";
}

/**
 * Tracks the active `[data-indicator-key]` child inside a `position: relative`
 * container so a floating highlight can glide smoothly across variable-width
 * tabs or multi-column option cards. Uses callback refs so conditionally
 * mounted containers (such as Dialog contents or switched step panes) measure
 * cleanly on every mount without animating on first paint.
 *
 * Passing `indicatorRef` to an always-rendered indicator element updates DOM
 * styles and `data-has-indicator` / `data-animated` imperatively with zero
 * follow-up React renders, and batches cold-mount writes into a microtask so
 * sibling indicators share a single layout pass before first paint.
 */
export function useSlidingIndicator(
  activeKey: string,
  layoutKey?: string | number,
): {
  containerRef: (node: HTMLElement | null) => void;
  indicatorRef: (node: HTMLElement | null) => void;
  style: CSSProperties | undefined;
  animated: boolean;
} {
  const containerNodeRef = useRef<HTMLElement | null>(null);
  const indicatorNodeRef = useRef<HTMLElement | null>(null);
  const boundContainerRef = useRef<HTMLElement | null>(null);
  const mountedRef = useRef(false);
  const hasMeasuredRef = useRef(false);
  const lastRectRef = useRef<IndicatorRect | null>(null);
  const rectCacheRef = useRef<Map<string, IndicatorRect>>(new Map());
  const prevActiveKeyRef = useRef(activeKey);
  const prevLayoutKeyRef = useRef(layoutKey);
  const activeKeyRef = useRef(activeKey);
  activeKeyRef.current = activeKey;
  const writeGenerationRef = useRef(0);
  const cleanupContainerRef = useRef<(() => void) | null>(null);
  const measureNowRef = useRef<((allowAnimate: boolean, deferWrite: boolean) => void) | null>(null);

  // State path for callers that read `style` / `animated` instead of attaching `indicatorRef`.
  const [rect, setRect] = useState<IndicatorRect | null>(null);
  const [animated, setAnimated] = useState(false);

  const scheduleIndicatorWrite = useCallback(
    (write: () => void, defer: boolean) => {
      const generation = ++writeGenerationRef.current;
      if (!defer || typeof queueMicrotask !== "function") {
        write();
        return;
      }
      queueMicrotask(() => {
        if (writeGenerationRef.current !== generation) return;
        write();
      });
    },
    [],
  );

  const applyMeasuredRect = useCallback(
    (
      container: HTMLElement,
      next: IndicatorRect | null,
      allowAnimate: boolean,
      deferWrite: boolean,
    ) => {
      const indicator = indicatorNodeRef.current;
      if (!next) {
        lastRectRef.current = null;
        if (indicator) {
          scheduleIndicatorWrite(() => {
            if (!container.isConnected || indicatorNodeRef.current !== indicator) return;
            applyIndicatorDom(container, indicator, null, false);
          }, deferWrite);
        } else {
          setRect((prev) => (prev === null ? prev : null));
          setAnimated((prev) => (prev ? false : prev));
        }
        return;
      }

      if (isSameRect(lastRectRef.current, next)) {
        hasMeasuredRef.current = true;
        if (indicator && container.dataset.hasIndicator !== "true") {
          scheduleIndicatorWrite(() => {
            if (!container.isConnected || indicatorNodeRef.current !== indicator) return;
            applyIndicatorDom(container, indicator, next, false);
          }, deferWrite);
        }
        return;
      }

      const shouldAnimate =
        allowAnimate && hasMeasuredRef.current && !prefersReducedMotion();
      hasMeasuredRef.current = true;
      lastRectRef.current = next;

      if (indicator) {
        scheduleIndicatorWrite(() => {
          if (!container.isConnected || indicatorNodeRef.current !== indicator) return;
          applyIndicatorDom(container, indicator, next, shouldAnimate);
        }, deferWrite);
      } else {
        setAnimated(shouldAnimate);
        setRect(next);
      }
    },
    [scheduleIndicatorWrite],
  );

  const bindContainer = useCallback(
    (container: HTMLElement | null, activeChanged: boolean) => {
      cleanupContainerRef.current?.();
      cleanupContainerRef.current = null;
      measureNowRef.current = null;
      boundContainerRef.current = container;

      if (!container) {
        writeGenerationRef.current += 1;
        hasMeasuredRef.current = false;
        lastRectRef.current = null;
        rectCacheRef.current = new Map();
        if (!indicatorNodeRef.current) {
          setRect((prev) => (prev === null ? prev : null));
          setAnimated((prev) => (prev ? false : prev));
        }
        return;
      }

      const measure = (allowAnimate: boolean, deferWrite: boolean) => {
        const key = activeKeyRef.current;
        const rects = readAllIndicatorRects(container);
        rectCacheRef.current = rects;
        const next = rects.get(key) ?? null;
        if (!next) {
          const target = queryIndicatorTarget(container, key);
          if (!target) {
            applyMeasuredRect(container, null, allowAnimate, deferWrite);
          }
          return;
        }
        applyMeasuredRect(container, next, allowAnimate, deferWrite);
      };
      measureNowRef.current = measure;

      const isColdMeasure = !hasMeasuredRef.current;
      measure(activeChanged, isColdMeasure);

      let measureFrame: number | null = null;
      const scheduleMeasure = () => {
        if (measureFrame !== null) return;
        measureFrame = window.requestAnimationFrame(() => {
          measureFrame = null;
          measure(false, false);
        });
      };

      const observer = new ResizeObserver(scheduleMeasure);
      observer.observe(container);
      const target = queryIndicatorTarget(container, activeKeyRef.current);
      if (target) observer.observe(target);
      for (const child of Array.from(container.children)) {
        if (
          child instanceof HTMLElement &&
          child !== target &&
          !child.classList.contains("dokod-sliding-indicator")
        ) {
          observer.observe(child);
        }
      }

      const handleTransitionSettled = (event: TransitionEvent) => {
        if (
          event.target instanceof HTMLElement &&
          event.target.classList.contains("dokod-sliding-indicator")
        ) {
          return;
        }
        if (!LAYOUT_TRANSITION_PROPERTIES.has(event.propertyName)) return;
        scheduleMeasure();
      };
      container.addEventListener("transitionend", handleTransitionSettled);
      container.addEventListener("transitioncancel", handleTransitionSettled);

      let cancelled = false;
      void document.fonts?.ready.then(() => {
        if (!cancelled) scheduleMeasure();
      });

      cleanupContainerRef.current = () => {
        cancelled = true;
        writeGenerationRef.current += 1;
        if (measureFrame !== null) window.cancelAnimationFrame(measureFrame);
        observer.disconnect();
        container.removeEventListener("transitionend", handleTransitionSettled);
        container.removeEventListener("transitioncancel", handleTransitionSettled);
      };
    },
    [applyMeasuredRect],
  );

  useLayoutEffect(() => {
    mountedRef.current = true;
    const container = containerNodeRef.current;
    const activeChanged = prevActiveKeyRef.current !== activeKey;
    const layoutChanged = prevLayoutKeyRef.current !== layoutKey;
    prevActiveKeyRef.current = activeKey;
    prevLayoutKeyRef.current = layoutKey;

    // Fast path: when only activeKey changed on an already-bound container with cached
    // item geometry, glide the indicator immediately without triggering a synchronous
    // forced layout across newly revealed sibling surfaces (e.g. primary nav switching).
    if (
      container &&
      boundContainerRef.current === container &&
      !layoutChanged &&
      hasMeasuredRef.current
    ) {
      const cached = rectCacheRef.current.get(activeKey);
      if (cached) {
        applyMeasuredRect(container, cached, activeChanged, false);
        return;
      }
      measureNowRef.current?.(activeChanged, false);
      return;
    }

    bindContainer(container, activeChanged);
  }, [activeKey, layoutKey, applyMeasuredRect, bindContainer]);

  useLayoutEffect(
    () => () => {
      mountedRef.current = false;
      cleanupContainerRef.current?.();
      cleanupContainerRef.current = null;
      boundContainerRef.current = null;
      measureNowRef.current = null;
    },
    [],
  );

  const containerRef = useCallback(
    (node: HTMLElement | null) => {
      if (containerNodeRef.current === node) return;
      containerNodeRef.current = node;
      if (mountedRef.current) {
        bindContainer(node, false);
      }
    },
    [bindContainer],
  );

  const indicatorRef = useCallback((node: HTMLElement | null) => {
    indicatorNodeRef.current = node;
    if (!node) return;
    const container = containerNodeRef.current;
    if (lastRectRef.current && container) {
      applyIndicatorDom(container, node, lastRectRef.current, false);
    } else {
      node.style.visibility = "hidden";
    }
  }, []);

  const style: CSSProperties | undefined = rect
    ? {
        transform: `translate3d(${rect.left}px, ${rect.top}px, 0)`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      }
    : undefined;

  return { containerRef, indicatorRef, style, animated };
}
