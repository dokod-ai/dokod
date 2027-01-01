import type {
  JSX,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode
} from "react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react";

import {
  ArrowLeftIcon,
  ArrowRightIcon,
  GripVerticalIcon
} from "#icons/system-icons";
import { RollingNumber } from "#components/rolling-number";
import { QuickTooltip } from "#components/tooltip";
import { cn } from "#lib/utils";
import { playUiSound } from "#sound";
import {
  beginHorizontalTabDrag,
  isHorizontalDragPointerPressed,
  reorderHorizontalTabs,
  stepHorizontalTabDrag,
  type HorizontalTabDragSession,
  type HorizontalTabMetric
} from "./horizontalTabDrag";

export interface UnderlineTabItem<TValue extends string> {
  value: TValue;
  label: ReactNode;
  icon?: ReactNode;
  count?: ReactNode;
  disabled?: boolean;
  disabledReason?: string;
  testId?: string;
}

export type UnderlineTabsVariant = "underline" | "pill";

export interface UnderlineTabsProps<TValue extends string> {
  tabs: ReadonlyArray<UnderlineTabItem<TValue>>;
  value: TValue;
  onValueChange: (value: TValue) => void;
  onReorder?: (nextOrder: TValue[]) => void;
  reorderHintLabel?: string;
  ariaLabel?: string;
  className?: string;
  variant?: UnderlineTabsVariant;
  testId?: string;
  viewportTestId?: string;
  scrollLeftLabel?: string;
  scrollRightLabel?: string;
  scrollLeftTestId?: string;
  scrollRightTestId?: string;
  preventMouseDownDefault?: boolean;
  /** Optional identity key forwarded to tab count `RollingNumber`s to prevent rolling across context switches. */
  countIdentityKey?: unknown;
}

const FLIP_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";
const SIBLING_FLIP_DURATION_MS = 160;
const SETTLE_DURATION_MS = 140;

const settleCleanupTimers = new WeakMap<HTMLElement, number>();

function clearElementMotionStyles(element: HTMLElement): void {
  const existingTimer = settleCleanupTimers.get(element);
  if (existingTimer !== undefined && typeof window !== "undefined") {
    window.clearTimeout(existingTimer);
    settleCleanupTimers.delete(element);
  }
  element.style.transition = "";
  element.style.transform = "";
}

function animateTranslateToZero(
  element: HTMLElement,
  fromX: number,
  durationMs: number
): void {
  clearElementMotionStyles(element);
  element.style.transition = "none";
  element.style.transform = `translate3d(${fromX}px, 0, 0)`;
  void element.offsetWidth;
  element.style.transition = `transform ${durationMs}ms ${FLIP_EASING}`;
  element.style.transform = "translate3d(0, 0, 0)";

  const finish = () => {
    element.removeEventListener("transitionend", onEnd);
    clearElementMotionStyles(element);
  };
  const onEnd = (event: TransitionEvent) => {
    if (event.target === element && event.propertyName === "transform") {
      finish();
    }
  };
  element.addEventListener("transitionend", onEnd);
  if (typeof window !== "undefined") {
    const timer = window.setTimeout(finish, durationMs + 50);
    settleCleanupTimers.set(element, timer);
  }
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function UnderlineTabs<TValue extends string>({
  tabs,
  value,
  onValueChange,
  onReorder,
  reorderHintLabel,
  ariaLabel,
  className,
  variant = "underline",
  testId,
  viewportTestId,
  scrollLeftLabel,
  scrollRightLabel,
  scrollLeftTestId,
  scrollRightTestId,
  preventMouseDownDefault = false,
  countIdentityKey
}: UnderlineTabsProps<TValue>): JSX.Element {
  const isPill = variant === "pill";
  const viewportRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<Partial<Record<TValue, HTMLButtonElement>>>({});
  const contentRefs = useRef<Partial<Record<TValue, HTMLSpanElement>>>({});

  const dragSessionRef = useRef<HorizontalTabDragSession<TValue> | null>(null);
  const suppressClickRef = useRef(false);
  const clearSuppressClickTimerRef = useRef<number | null>(null);
  const cleanupDragListenersRef = useRef<(() => void) | null>(null);
  const prevDocumentCursorRef = useRef<string | null>(null);
  const pendingFlipRef = useRef<Partial<Record<TValue, number>>>({});
  const pendingSettleRef = useRef<{ value: TValue; offsetX: number } | null>(
    null
  );
  const indicatorBaseLeftRef = useRef(0);
  const lastMeasuredIndicatorRef = useRef<{ left: number; width: number } | null>(
    null
  );
  const hasMeasuredIndicatorRef = useRef(false);
  const lastMeasuredValueRef = useRef<TValue | null>(null);
  const wasHiddenRef = useRef(false);
  const hiddenObserverRef = useRef<MutationObserver | null>(null);
  const observedHiddenAncestorRef = useRef<Element | null>(null);
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;
  const activeValueRef = useRef(value);
  activeValueRef.current = value;

  const [draggingValue, setDraggingValue] = useState<TValue | null>(null);
  const [previewOrder, setPreviewOrder] = useState<readonly TValue[] | null>(
    null
  );
  const [indicatorStyle, setIndicatorStyle] = useState({ left: 0, width: 0 });
  const [indicatorAnimated, setIndicatorAnimated] = useState(false);
  const [overflow, setOverflow] = useState({
    canScrollLeft: false,
    canScrollRight: false
  });

  const canReorder = Boolean(onReorder) && tabs.length > 1;
  const canReorderRef = useRef(canReorder);
  canReorderRef.current = canReorder;

  const renderedTabs = useMemo(() => {
    if (!previewOrder || !canReorder) return tabs;
    const byValue = new Map<TValue, UnderlineTabItem<TValue>>(
      tabs.map((tab) => [tab.value, tab])
    );
    const ordered: UnderlineTabItem<TValue>[] = [];
    const seen = new Set<TValue>();
    for (const key of previewOrder) {
      const found = byValue.get(key);
      if (found && !seen.has(key)) {
        seen.add(key);
        ordered.push(found);
      }
    }
    for (const tab of tabs) {
      if (!seen.has(tab.value)) {
        seen.add(tab.value);
        ordered.push(tab);
      }
    }
    return ordered;
  }, [canReorder, previewOrder, tabs]);

  const activeTabStopValue = useMemo(() => {
    const activeTab = renderedTabs.find(
      (tab) => tab.value === value && !tab.disabled
    );
    if (activeTab) return activeTab.value;
    return renderedTabs.find((tab) => !tab.disabled)?.value;
  }, [renderedTabs, value]);

  const restoreDocumentCursor = useCallback(() => {
    if (
      prevDocumentCursorRef.current !== null &&
      typeof document !== "undefined"
    ) {
      document.documentElement.style.cursor = prevDocumentCursorRef.current;
      prevDocumentCursorRef.current = null;
    }
  }, []);

  const detachDragListeners = useCallback(() => {
    cleanupDragListenersRef.current?.();
    cleanupDragListenersRef.current = null;
  }, []);

  const disconnectHiddenObserver = useCallback(() => {
    hiddenObserverRef.current?.disconnect();
    hiddenObserverRef.current = null;
    observedHiddenAncestorRef.current = null;
  }, []);

  const paintActiveDrag = useCallback(
    (session: HorizontalTabDragSession<TValue>) => {
      const draggedButton = buttonRefs.current[session.draggedValue];
      if (draggedButton) {
        draggedButton.style.transition = "none";
        draggedButton.style.transform = `translate3d(${session.offsetX}px, 0, 0)`;
      }
      if (
        session.draggedValue === activeValueRef.current &&
        indicatorRef.current
      ) {
        indicatorRef.current.style.transition = "none";
        indicatorRef.current.style.transform = `translate3d(${indicatorBaseLeftRef.current + session.offsetX}px, 0, 0)`;
      }
    },
    []
  );

  const scheduleClearSuppressClick = useCallback(() => {
    if (typeof window === "undefined") {
      suppressClickRef.current = false;
      return;
    }
    if (clearSuppressClickTimerRef.current !== null) {
      window.clearTimeout(clearSuppressClickTimerRef.current);
    }
    clearSuppressClickTimerRef.current = window.setTimeout(() => {
      clearSuppressClickTimerRef.current = null;
      suppressClickRef.current = false;
    }, 0);
  }, []);

  const finishTabDrag = useCallback(
    (options: { pointerId?: number; cancel?: boolean } = {}) => {
      const session = dragSessionRef.current;
      if (!session) return;
      if (
        options.pointerId !== undefined &&
        session.pointerId !== options.pointerId
      ) {
        return;
      }

      dragSessionRef.current = null;
      detachDragListeners();
      restoreDocumentCursor();

      const row = rowRef.current;
      if (row) {
        try {
          if (row.hasPointerCapture(session.pointerId)) {
            row.releasePointerCapture(session.pointerId);
          }
        } catch {
          // Ignore if pointer capture was already released.
        }
      }

      const draggedButton = buttonRefs.current[session.draggedValue];
      if (draggedButton) {
        draggedButton.style.transform = "";
        draggedButton.style.transition = "";
      }
      if (indicatorRef.current) {
        indicatorRef.current.style.transition = "";
      }

      if (!session.active) {
        return;
      }

      suppressClickRef.current = true;
      scheduleClearSuppressClick();

      const cancelled = Boolean(options.cancel);
      if (cancelled) {
        if (session.changed) {
          const snapshot: Partial<Record<TValue, number>> = {};
          for (const itemValue of session.order) {
            const btn = buttonRefs.current[itemValue];
            if (btn) snapshot[itemValue] = btn.getBoundingClientRect().left;
          }
          pendingFlipRef.current = snapshot;
        }
        setDraggingValue(null);
        setPreviewOrder(null);
        return;
      }

      if (Math.abs(session.offsetX) > 0.5) {
        pendingSettleRef.current = {
          value: session.draggedValue,
          offsetX: session.offsetX
        };
      }

      if (session.changed) {
        onReorderRef.current?.([...session.order]);
      }
      setDraggingValue(null);
      setPreviewOrder(null);
    },
    [detachDragListeners, restoreDocumentCursor, scheduleClearSuppressClick]
  );

  useEffect(() => {
    return () => {
      detachDragListeners();
      disconnectHiddenObserver();
      restoreDocumentCursor();
      if (
        clearSuppressClickTimerRef.current !== null &&
        typeof window !== "undefined"
      ) {
        window.clearTimeout(clearSuppressClickTimerRef.current);
        clearSuppressClickTimerRef.current = null;
      }
    };
  }, [detachDragListeners, disconnectHiddenObserver, restoreDocumentCursor]);

  const handleTabPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>, tab: UnderlineTabItem<TValue>) => {
      if (!canReorder || tab.disabled) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;

      detachDragListeners();
      if (
        clearSuppressClickTimerRef.current !== null &&
        typeof window !== "undefined"
      ) {
        window.clearTimeout(clearSuppressClickTimerRef.current);
        clearSuppressClickTimerRef.current = null;
      }
      suppressClickRef.current = false;

      const metrics: HorizontalTabMetric<TValue>[] = [];
      for (const item of renderedTabs) {
        const btn = buttonRefs.current[item.value];
        if (!btn) return;
        metrics.push({
          value: item.value,
          left: btn.offsetLeft,
          width: btn.offsetWidth
        });
      }

      const session = beginHorizontalTabDrag({
        draggedValue: tab.value,
        pointerId: event.pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
        metrics
      });
      if (!session) return;
      dragSessionRef.current = session;

      if (typeof window === "undefined") return;

      const handleWindowPointerMove = (moveEvent: PointerEvent) => {
        const current = dragSessionRef.current;
        if (!current || current.pointerId !== moveEvent.pointerId) return;

        if (!isHorizontalDragPointerPressed(moveEvent)) {
          finishTabDrag({ pointerId: moveEvent.pointerId });
          return;
        }

        const step = stepHorizontalTabDrag(current, {
          clientX: moveEvent.clientX,
          clientY: moveEvent.clientY
        });
        dragSessionRef.current = step.session;

        if (!step.session.active) return;

        if (step.activated) {
          suppressClickRef.current = true;
          try {
            rowRef.current?.setPointerCapture(moveEvent.pointerId);
          } catch {
            // Ignore when pointer capture is unavailable.
          }
          if (typeof document !== "undefined") {
            if (prevDocumentCursorRef.current === null) {
              prevDocumentCursorRef.current =
                document.documentElement.style.cursor;
            }
            document.documentElement.style.cursor = "grabbing";
          }
          setDraggingValue(step.session.draggedValue);
        }

        if (step.swapped) {
          const snapshot: Partial<Record<TValue, number>> = {};
          for (const itemValue of current.order) {
            if (itemValue === step.session.draggedValue) continue;
            const siblingBtn = buttonRefs.current[itemValue];
            if (siblingBtn) {
              snapshot[itemValue] = siblingBtn.getBoundingClientRect().left;
            }
          }
          pendingFlipRef.current = snapshot;
          playUiSound("tick");
          setPreviewOrder(step.session.order);
          return;
        }

        paintActiveDrag(step.session);
      };

      const handleWindowPointerUp = (upEvent: PointerEvent) => {
        finishTabDrag({ pointerId: upEvent.pointerId });
      };

      const handleWindowPointerCancel = (cancelEvent: PointerEvent) => {
        finishTabDrag({ pointerId: cancelEvent.pointerId, cancel: true });
      };

      const handleWindowBlur = () => {
        finishTabDrag({ cancel: true });
      };

      const handleWindowKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === "Escape" && dragSessionRef.current?.active) {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
          finishTabDrag({ cancel: true });
        }
      };

      window.addEventListener("pointermove", handleWindowPointerMove);
      window.addEventListener("pointerup", handleWindowPointerUp);
      window.addEventListener("pointercancel", handleWindowPointerCancel);
      window.addEventListener("blur", handleWindowBlur);
      window.addEventListener("keydown", handleWindowKeyDown, true);

      cleanupDragListenersRef.current = () => {
        window.removeEventListener("pointermove", handleWindowPointerMove);
        window.removeEventListener("pointerup", handleWindowPointerUp);
        window.removeEventListener("pointercancel", handleWindowPointerCancel);
        window.removeEventListener("blur", handleWindowBlur);
        window.removeEventListener("keydown", handleWindowKeyDown, true);
      };
    },
    [canReorder, detachDragListeners, finishTabDrag, paintActiveDrag, renderedTabs]
  );

  const handleTabKeyDown = useCallback(
    (
      event: ReactKeyboardEvent<HTMLButtonElement>,
      index: number,
      tab: UnderlineTabItem<TValue>
    ) => {
      if (tab.disabled) return;
      if (
        event.key !== "ArrowLeft" &&
        event.key !== "ArrowRight" &&
        event.key !== "Home" &&
        event.key !== "End"
      ) {
        return;
      }

      if (event.altKey && canReorder) {
        const delta =
          event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
        if (delta === 0) return;
        const targetIndex = index + delta;
        if (targetIndex < 0 || targetIndex >= renderedTabs.length) return;
        event.preventDefault();
        const currentOrder = renderedTabs.map((item) => item.value);
        const nextOrder = reorderHorizontalTabs(
          currentOrder,
          index,
          targetIndex
        );
        playUiSound("tick");
        onReorderRef.current?.(nextOrder);
        return;
      }

      const enabledTabs = renderedTabs.filter((item) => !item.disabled);
      if (enabledTabs.length <= 1) return;
      const enabledIndex = enabledTabs.findIndex(
        (item) => item.value === tab.value
      );
      if (enabledIndex < 0) return;

      let nextTab: UnderlineTabItem<TValue> | undefined;
      if (event.key === "Home") {
        nextTab = enabledTabs[0];
      } else if (event.key === "End") {
        nextTab = enabledTabs[enabledTabs.length - 1];
      } else {
        const delta = event.key === "ArrowRight" ? 1 : -1;
        nextTab =
          enabledTabs[
            (enabledIndex + delta + enabledTabs.length) % enabledTabs.length
          ];
      }

      if (!nextTab || nextTab.value === tab.value) return;
      event.preventDefault();
      playUiSound("tick");
      onValueChange(nextTab.value);
      buttonRefs.current[nextTab.value]?.focus();
    },
    [canReorder, onValueChange, renderedTabs]
  );

  const syncOverflow = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport || viewport.closest("[inert], [hidden]")) {
      return;
    }
    const scrollLeft = viewport.scrollLeft;
    const maxScrollLeft = viewport.scrollWidth - viewport.clientWidth;
    const canScrollLeft = scrollLeft > 1;
    const canScrollRight = scrollLeft < maxScrollLeft - 1;
    setOverflow((current) =>
      current.canScrollLeft === canScrollLeft &&
      current.canScrollRight === canScrollRight
        ? current
        : { canScrollLeft, canScrollRight }
    );
  }, []);

  const syncIndicator = useCallback(
    (options?: {
      settle?: { value: TValue; offsetX: number } | null;
      reduced?: boolean;
      onlyWhenChanged?: boolean;
    }): Element | null => {
      const row = rowRef.current;
      const activeValue = activeValueRef.current;
      const button = buttonRefs.current[activeValue];
      if (!row || !button) {
        indicatorBaseLeftRef.current = 0;
        lastMeasuredIndicatorRef.current = null;
        hasMeasuredIndicatorRef.current = false;
        lastMeasuredValueRef.current = null;
        setIndicatorAnimated(false);
        setIndicatorStyle((current) =>
          current.left === 0 && current.width === 0
            ? current
            : { left: 0, width: 0 }
        );
        return null;
      }
      // Skip layout reads when hidden inside a keep-alive / inert container so
      // background tab re-renders never force a synchronous full-document reflow.
      const hiddenAncestor = row.closest("[inert], [hidden]");
      if (hiddenAncestor) {
        wasHiddenRef.current = true;
        return hiddenAncestor;
      }

      const content =
        !isPill && canReorderRef.current
          ? contentRefs.current[activeValue]
          : undefined;
      const nextStyle = content
        ? {
            left: button.offsetLeft + content.offsetLeft,
            width: content.offsetWidth
          }
        : {
            left: button.offsetLeft,
            width: button.offsetWidth
          };

      const prevMeasured = lastMeasuredIndicatorRef.current;
      const unchanged =
        prevMeasured !== null &&
        prevMeasured.left === nextStyle.left &&
        prevMeasured.width === nextStyle.width;
      const activeChanged =
        lastMeasuredValueRef.current !== null &&
        lastMeasuredValueRef.current !== activeValue;
      const reduced = options?.reduced ?? prefersReducedMotion();
      const hasValidWidth = nextStyle.width > 0;
      const shouldAnimate =
        hasValidWidth &&
        activeChanged &&
        hasMeasuredIndicatorRef.current &&
        !wasHiddenRef.current &&
        !reduced;

      const settle = options?.settle ?? null;
      if (hasValidWidth) {
        hasMeasuredIndicatorRef.current = true;
        lastMeasuredValueRef.current = activeValue;
        wasHiddenRef.current = false;
      }

      if (
        unchanged &&
        !activeChanged &&
        !settle &&
        (options?.onlyWhenChanged ||
          !indicatorRef.current ||
          indicatorRef.current.getAttribute("data-ready") ===
            (hasValidWidth ? "true" : "false"))
      ) {
        return null;
      }

      lastMeasuredIndicatorRef.current = nextStyle;
      indicatorBaseLeftRef.current = nextStyle.left;
      setIndicatorAnimated((current) =>
        current === shouldAnimate ? current : shouldAnimate
      );
      setIndicatorStyle((current) =>
        current.left === nextStyle.left && current.width === nextStyle.width
          ? current
          : nextStyle
      );

      const activeDrag = dragSessionRef.current;
      if (activeDrag?.active) {
        paintActiveDrag(activeDrag);
      } else if (indicatorRef.current) {
        const indicator = indicatorRef.current;
        if (hasValidWidth) {
          indicator.setAttribute("data-ready", "true");
        } else {
          indicator.setAttribute("data-ready", "false");
        }
        if (settle && settle.value === activeValue && !reduced) {
          indicator.removeAttribute("data-animated");
          indicator.style.transition = "none";
          indicator.style.transform = `translate3d(${nextStyle.left + settle.offsetX}px, 0, 0)`;
          indicator.style.width = `${nextStyle.width}px`;
          void indicator.offsetWidth;
          indicator.style.transition = `transform ${SETTLE_DURATION_MS}ms ${FLIP_EASING}`;
          indicator.style.transform = `translate3d(${nextStyle.left}px, 0, 0)`;
          const restoreTransition = () => {
            indicator.removeEventListener("transitionend", onEnd);
            indicator.style.transition = "";
          };
          const onEnd = (event: TransitionEvent) => {
            if (
              event.target === indicator &&
              event.propertyName === "transform"
            ) {
              restoreTransition();
            }
          };
          indicator.addEventListener("transitionend", onEnd);
          if (typeof window !== "undefined") {
            window.setTimeout(restoreTransition, SETTLE_DURATION_MS + 50);
          }
        } else {
          if (shouldAnimate) {
            indicator.setAttribute("data-animated", "true");
          } else {
            indicator.removeAttribute("data-animated");
          }
          indicator.style.transition = "";
          indicator.style.transform = `translate3d(${nextStyle.left}px, 0, 0)`;
          indicator.style.width = `${nextStyle.width}px`;
        }
      }

      return null;
    },
    [isPill, paintActiveDrag]
  );

  const watchHiddenAncestor = useCallback(
    (ancestor: Element) => {
      if (typeof MutationObserver === "undefined") {
        return;
      }
      if (
        hiddenObserverRef.current &&
        observedHiddenAncestorRef.current === ancestor
      ) {
        return;
      }
      disconnectHiddenObserver();
      const observer = new MutationObserver(() => {
        const stillHidden = syncIndicator({ onlyWhenChanged: true });
        if (stillHidden) {
          if (stillHidden !== ancestor) {
            watchHiddenAncestor(stillHidden);
          }
          return;
        }
        disconnectHiddenObserver();
        syncOverflow();
      });
      observer.observe(ancestor, {
        attributes: true,
        attributeFilter: ["hidden", "inert"]
      });
      hiddenObserverRef.current = observer;
      observedHiddenAncestorRef.current = ancestor;
    },
    [disconnectHiddenObserver, syncIndicator, syncOverflow]
  );

  useLayoutEffect(() => {
    const reduced = prefersReducedMotion();

    // Animate displaced siblings cleanly via FLIP.
    const flipEntries = Object.entries(pendingFlipRef.current) as Array<
      [TValue, number | undefined]
    >;
    pendingFlipRef.current = {};
    if (flipEntries.length > 0 && !reduced) {
      const animatedNodes: Array<{ btn: HTMLButtonElement; deltaX: number }> = [];
      for (const [tabValue, prevLeft] of flipEntries) {
        if (prevLeft === undefined) continue;
        const btn = buttonRefs.current[tabValue];
        if (!btn) continue;
        clearElementMotionStyles(btn);
        const nextLeft = btn.getBoundingClientRect().left;
        const deltaX = prevLeft - nextLeft;
        if (Math.abs(deltaX) < 0.5) continue;
        animatedNodes.push({ btn, deltaX });
      }
      for (const { btn, deltaX } of animatedNodes) {
        animateTranslateToZero(btn, deltaX, SIBLING_FLIP_DURATION_MS);
      }
    }

    // Settle the just-dropped tab cleanly from its release offset to 0.
    const settle = pendingSettleRef.current;
    pendingSettleRef.current = null;
    if (settle && !reduced) {
      const btn = buttonRefs.current[settle.value];
      if (btn) {
        animateTranslateToZero(btn, settle.offsetX, SETTLE_DURATION_MS);
      }
    }

    const hiddenAncestor = syncIndicator({ settle, reduced });
    if (hiddenAncestor) {
      watchHiddenAncestor(hiddenAncestor);
    } else {
      disconnectHiddenObserver();
    }
  }, [
    canReorder,
    disconnectHiddenObserver,
    draggingValue,
    renderedTabs,
    syncIndicator,
    value,
    watchHiddenAncestor
  ]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }

    const handleLayoutChange = () => {
      syncOverflow();
      const hiddenAncestor = syncIndicator({ onlyWhenChanged: true });
      if (hiddenAncestor) {
        watchHiddenAncestor(hiddenAncestor);
      } else {
        disconnectHiddenObserver();
      }
    };

    viewport.addEventListener("scroll", syncOverflow, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(handleLayoutChange);
      resizeObserver.observe(viewport);
      if (rowRef.current) {
        resizeObserver.observe(rowRef.current);
      }
      for (const tab of renderedTabs) {
        const button = buttonRefs.current[tab.value];
        if (button) {
          resizeObserver.observe(button);
        }
      }
    } else {
      syncOverflow();
    }

    window.addEventListener("resize", handleLayoutChange);

    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) {
        handleLayoutChange();
      }
    });

    return () => {
      cancelled = true;
      viewport.removeEventListener("scroll", syncOverflow);
      window.removeEventListener("resize", handleLayoutChange);
      resizeObserver?.disconnect();
    };
  }, [
    disconnectHiddenObserver,
    renderedTabs,
    syncIndicator,
    syncOverflow,
    watchHiddenAncestor
  ]);

  useEffect(() => {
    const viewport = viewportRef.current;
    const button = buttonRefs.current[value];
    if (!viewport || !button || viewport.closest("[inert], [hidden]")) {
      return;
    }
    if (viewport.scrollWidth <= viewport.clientWidth + 1) {
      return;
    }
    button.scrollIntoView?.({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      inline: "nearest",
      block: "nearest"
    });
  }, [value]);

  const scrollTabs = (direction: "left" | "right") => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }

    const delta = Math.max(120, viewport.clientWidth * 0.72);
    viewport.scrollBy({
      left: direction === "left" ? -delta : delta,
      behavior: prefersReducedMotion() ? "auto" : "smooth"
    });
  };

  const indicatorReady = indicatorStyle.width > 0;

  return (
    <div
      aria-label={ariaLabel}
      className={cn(
        isPill
          ? "group relative box-border min-w-0 border-b border-[var(--border-1)] px-[13px] py-[5px]"
          : "group relative box-border h-[33px] min-w-0 border-b border-[var(--border-1)] px-4",
        className
      )}
      data-dragging-tabs={draggingValue ? "true" : undefined}
      data-reorderable={canReorder ? "true" : undefined}
      data-slot="underline-tabs"
      data-testid={testId}
      data-variant={variant}
      role="tablist"
    >
      <div
        ref={viewportRef}
        className={cn(
          isPill
            ? "overflow-x-auto overflow-y-hidden p-[3px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            : "-mx-1 h-8 overflow-x-auto overflow-y-hidden px-1 [scrollbar-gutter:stable] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          overflow.canScrollLeft &&
            !overflow.canScrollRight &&
            "[mask-image:linear-gradient(90deg,transparent_0,black_28px,black_100%)] [-webkit-mask-image:linear-gradient(90deg,transparent_0,black_28px,black_100%)]",
          !overflow.canScrollLeft &&
            overflow.canScrollRight &&
            "[mask-image:linear-gradient(90deg,black_0,black_calc(100%_-_28px),transparent_100%)] [-webkit-mask-image:linear-gradient(90deg,black_0,black_calc(100%_-_28px),transparent_100%)]",
          overflow.canScrollLeft &&
            overflow.canScrollRight &&
            "[mask-image:linear-gradient(90deg,transparent_0,black_28px,black_calc(100%_-_28px),transparent_100%)] [-webkit-mask-image:linear-gradient(90deg,transparent_0,black_28px,black_calc(100%_-_28px),transparent_100%)]"
        )}
        data-can-scroll-left={overflow.canScrollLeft ? "true" : "false"}
        data-can-scroll-right={overflow.canScrollRight ? "true" : "false"}
        data-slot="underline-tabs-viewport"
        data-testid={viewportTestId}
      >
        <div
          ref={rowRef}
          className={cn(
            isPill
              ? "relative flex w-max min-w-full items-center gap-1.5"
              : cn(
                  "relative flex h-8 w-max min-w-full items-center pb-2",
                  canReorder ? "gap-1.5" : "gap-5"
                )
          )}
          data-has-indicator={indicatorReady ? "true" : "false"}
          data-slot="underline-tabs-row"
        >
          {isPill ? (
            <div
              ref={indicatorRef}
              aria-hidden
              className="pointer-events-none absolute top-0 bottom-0 left-0 z-0 rounded-[var(--radius-pill)] border border-[var(--border-1)] bg-[var(--nav-active-bg)] shadow-[var(--nav-active-shadow,none)] opacity-0 data-[ready=true]:opacity-100 data-[animated=true]:transition-[transform,width] data-[animated=true]:duration-[180ms] data-[animated=true]:ease-[var(--ease-detent,cubic-bezier(0.23,1,0.32,1))] motion-reduce:transition-none"
              data-animated={indicatorAnimated ? "true" : undefined}
              data-ready={indicatorReady ? "true" : "false"}
              data-slot="underline-tabs-indicator"
              style={{
                transform: `translate3d(${indicatorStyle.left}px, 0, 0)`,
                width: indicatorStyle.width
              }}
            />
          ) : null}
          {renderedTabs.map((tab, index) => {
            const isActive = value === tab.value;
            const isTabReorderable = canReorder && !tab.disabled;
            const isDragging = draggingValue === tab.value;
            const stringLabel = typeof tab.label === "string" ? tab.label : undefined;
            const buttonNode = (
              <button
                key={tab.disabledReason ? undefined : tab.value}
                ref={(element) => {
                  if (element) {
                    buttonRefs.current[tab.value] = element;
                  } else {
                    delete buttonRefs.current[tab.value];
                  }
                }}
                aria-selected={isActive}
                aria-description={
                  tab.disabledReason ??
                  (isTabReorderable ? reorderHintLabel : undefined)
                }
                className={
                  isPill
                    ? cn(
                        "group/tab type-small relative z-[1] inline-flex h-[30px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap select-none rounded-[var(--radius-pill)] border border-transparent bg-transparent text-[var(--text-tertiary)] transition-[color,background-color,border-color,transform] duration-[var(--duration-tactile,120ms)] ease-[var(--ease-mechanical,cubic-bezier(0.2,0,0,1))] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:border-[var(--border-focus)] focus-visible:shadow-[var(--focus-halo)]",
                        tab.icon ? "pl-[9px] pr-[11px]" : "px-3",
                        stringLabel === undefined && "font-medium",
                        !isActive &&
                          !tab.disabled &&
                          "[@media(hover:hover)_and_(pointer:fine)]:hover:bg-[var(--ink-wash-4)] [@media(hover:hover)_and_(pointer:fine)]:hover:text-[var(--text-primary)]",
                        isActive &&
                          "font-medium text-[var(--text-primary-strong,var(--text-primary))]",
                        isActive &&
                          !indicatorReady &&
                          "border-[var(--border-1)] bg-[var(--nav-active-bg)]",
                        tab.disabled &&
                          "cursor-not-allowed text-[var(--text-disabled)] active:scale-100"
                      )
                    : cn(
                        "group/tab type-small relative inline-flex h-6 shrink-0 items-center gap-2 whitespace-nowrap border-0 bg-transparent p-0 text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:after:pointer-events-none focus-visible:after:absolute focus-visible:after:inset-y-0 focus-visible:after:-inset-x-1 focus-visible:after:rounded-[var(--radius-badge)] focus-visible:after:border focus-visible:after:border-[var(--border-focus)] focus-visible:after:shadow-[var(--focus-halo)]",
                        isTabReorderable &&
                          "select-none rounded-[6px] pl-[15px] pr-2 cursor-grab touch-pan-y transition-[color,background-color] duration-150 ease-out hover:bg-[var(--background-hover)]",
                        isDragging &&
                          "z-[2] cursor-grabbing bg-[var(--nav-active-bg)] text-[var(--text-primary)] ring-1 ring-[var(--border-1)]",
                        isActive && "font-medium text-[var(--text-primary)]",
                        tab.disabled &&
                          "cursor-not-allowed text-[var(--text-disabled)] hover:text-[var(--text-disabled)]"
                      )
                }
                data-active={isActive ? "true" : "false"}
                data-dragging={isDragging ? "true" : undefined}
                data-reorderable={isTabReorderable ? "true" : undefined}
                data-slot="underline-tabs-tab"
                data-tab-value={tab.value}
                data-testid={tab.testId}
                disabled={tab.disabled}
                role="tab"
                tabIndex={
                  tab.disabled
                    ? undefined
                    : tab.value === activeTabStopValue
                      ? 0
                      : -1
                }
                type="button"
                onClick={(event) => {
                  if (suppressClickRef.current) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                  }
                  if (!isActive) playUiSound("tick");
                  onValueChange(tab.value);
                }}
                onKeyDown={(event) => handleTabKeyDown(event, index, tab)}
                onMouseDown={
                  preventMouseDownDefault
                    ? (event) => event.preventDefault()
                    : undefined
                }
                onPointerDown={
                  isTabReorderable
                    ? (event) => handleTabPointerDown(event, tab)
                    : undefined
                }
              >
                {!isPill && isTabReorderable ? (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "pointer-events-none absolute inset-y-0 left-[2px] inline-flex w-3 items-center justify-center text-[var(--text-tertiary)] opacity-0 -translate-x-0.5 transition-[opacity,translate,color] duration-150 ease-out motion-reduce:transition-none",
                      "group-hover/tab:translate-x-0 group-hover/tab:opacity-65 group-focus-visible/tab:translate-x-0 group-focus-visible/tab:opacity-65",
                      isDragging &&
                        "translate-x-0 opacity-90 text-[var(--text-secondary)]"
                    )}
                    data-slot="underline-tabs-grip"
                  >
                    <GripVerticalIcon size={12} />
                  </span>
                ) : null}
                <span
                  ref={(element) => {
                    if (element) {
                      contentRefs.current[tab.value] = element;
                    } else {
                      delete contentRefs.current[tab.value];
                    }
                  }}
                  className={cn(
                    "inline-flex items-center",
                    isPill ? "gap-1.5" : "gap-2"
                  )}
                  data-slot="underline-tabs-label"
                >
                  {tab.icon ? (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "inline-flex shrink-0 items-center justify-center transition-[color,opacity] duration-[var(--duration-tactile,120ms)] ease-[var(--ease-mechanical,cubic-bezier(0.2,0,0,1))] motion-reduce:transition-none",
                        isActive
                          ? "opacity-100"
                          : "opacity-85 [@media(hover:hover)_and_(pointer:fine)]:group-hover/tab:opacity-100"
                      )}
                      data-slot="underline-tabs-icon"
                    >
                      {tab.icon}
                    </span>
                  ) : null}
                  {isPill && stringLabel !== undefined ? (
                    <span
                      className="inline-flex flex-col items-center after:pointer-events-none after:invisible after:block after:h-0 after:overflow-hidden after:font-medium after:select-none after:content-[attr(data-label)]"
                      data-label={stringLabel}
                      data-slot="underline-tabs-label-text"
                    >
                      {stringLabel}
                    </span>
                  ) : (
                    <span>{tab.label}</span>
                  )}
                  {tab.count !== undefined ? (
                    isPill ? (
                      typeof tab.count === "number" ||
                      typeof tab.count === "string" ? (
                        <span
                          className={cn(
                            "type-meta-strong inline-flex h-[17px] min-w-[18px] shrink-0 items-center justify-center rounded-[var(--radius-pill)] px-[5px] tabular-nums transition-colors duration-[var(--duration-tactile,120ms)] ease-[var(--ease-mechanical,cubic-bezier(0.2,0,0,1))] motion-reduce:transition-none",
                            isActive
                              ? "bg-[var(--ink-wash-16)] text-[var(--text-primary-strong,var(--text-primary))]"
                              : "bg-[var(--ink-wash-6)] text-[var(--text-tertiary)] [@media(hover:hover)_and_(pointer:fine)]:group-hover/tab:bg-[var(--ink-wash-10)] [@media(hover:hover)_and_(pointer:fine)]:group-hover/tab:text-[var(--text-secondary)]"
                          )}
                          data-slot="underline-tabs-count"
                        >
                          <RollingNumber
                            value={tab.count}
                            identityKey={countIdentityKey}
                          />
                        </span>
                      ) : (
                        <span
                          className="inline-flex shrink-0 items-center"
                          data-slot="underline-tabs-count"
                        >
                          {tab.count}
                        </span>
                      )
                    ) : (
                      <span className="type-meta-strong tabular-nums text-[var(--text-tertiary)]">
                        {typeof tab.count === "number" ||
                        typeof tab.count === "string" ? (
                          <RollingNumber
                            value={tab.count}
                            identityKey={countIdentityKey}
                          />
                        ) : (
                          tab.count
                        )}
                      </span>
                    )
                  ) : null}
                </span>
              </button>
            );
            return tab.disabledReason ? (
              <QuickTooltip key={tab.value} label={tab.disabledReason}>
                <span className="inline-flex shrink-0">{buttonNode}</span>
              </QuickTooltip>
            ) : (
              buttonNode
            );
          })}
          {!isPill ? (
            <div
              ref={indicatorRef}
              aria-hidden
              className="pointer-events-none absolute bottom-0 left-0 z-[1] h-0.5 rounded-full bg-[var(--text-primary)] opacity-0 data-[ready=true]:opacity-100 data-[animated=true]:transition-[transform,width] data-[animated=true]:duration-[220ms] data-[animated=true]:ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none"
              data-animated={indicatorAnimated ? "true" : undefined}
              data-ready={indicatorReady ? "true" : "false"}
              data-slot="underline-tabs-indicator"
              style={{
                transform: `translate3d(${indicatorStyle.left}px, 0, 0)`,
                width: indicatorStyle.width
              }}
            />
          ) : null}
        </div>
      </div>
      <button
        aria-label={scrollLeftLabel}
        className={cn(
          "pointer-events-none absolute z-[3] inline-flex size-6 translate-y-[-50%] scale-[0.94] items-center justify-center rounded-full border-0 bg-[var(--background-fronted)] p-0 text-[var(--text-secondary)] opacity-0 shadow-[var(--shadow-panel)] transition-[opacity,transform,scale,translate,background-color,color] duration-[160ms] ease-in-out hover:bg-[var(--control-soft-hover)] hover:text-[var(--text-primary)] focus-visible:bg-[var(--control-soft-hover)] focus-visible:text-[var(--text-primary)] group-hover:data-[visible=true]:pointer-events-auto group-hover:data-[visible=true]:scale-100 group-hover:data-[visible=true]:opacity-100 group-focus-within:data-[visible=true]:pointer-events-auto group-focus-within:data-[visible=true]:scale-100 group-focus-within:data-[visible=true]:opacity-100 disabled:pointer-events-none motion-reduce:transition-none",
          isPill ? "left-3 top-1/2" : "left-4 top-3"
        )}
        data-slot="underline-tabs-scroll-left"
        data-testid={scrollLeftTestId}
        data-visible={overflow.canScrollLeft ? "true" : "false"}
        disabled={!overflow.canScrollLeft}
        type="button"
        onClick={() => scrollTabs("left")}
        onMouseDown={
          preventMouseDownDefault
            ? (event) => event.preventDefault()
            : undefined
        }
      >
        <ArrowLeftIcon size={16} />
      </button>
      <button
        aria-label={scrollRightLabel}
        className={cn(
          "pointer-events-none absolute z-[3] inline-flex size-6 translate-y-[-50%] scale-[0.94] items-center justify-center rounded-full border-0 bg-[var(--background-fronted)] p-0 text-[var(--text-secondary)] opacity-0 shadow-[var(--shadow-panel)] transition-[opacity,transform,scale,translate,background-color,color] duration-[160ms] ease-in-out hover:bg-[var(--control-soft-hover)] hover:text-[var(--text-primary)] focus-visible:bg-[var(--control-soft-hover)] focus-visible:text-[var(--text-primary)] group-hover:data-[visible=true]:pointer-events-auto group-hover:data-[visible=true]:scale-100 group-hover:data-[visible=true]:opacity-100 group-focus-within:data-[visible=true]:pointer-events-auto group-focus-within:data-[visible=true]:scale-100 group-focus-within:data-[visible=true]:opacity-100 disabled:pointer-events-none motion-reduce:transition-none",
          isPill ? "right-3 top-1/2" : "right-4 top-3"
        )}
        data-slot="underline-tabs-scroll-right"
        data-testid={scrollRightTestId}
        data-visible={overflow.canScrollRight ? "true" : "false"}
        disabled={!overflow.canScrollRight}
        type="button"
        onClick={() => scrollTabs("right")}
        onMouseDown={
          preventMouseDownDefault
            ? (event) => event.preventDefault()
            : undefined
        }
      >
        <ArrowRightIcon size={16} />
      </button>
    </div>
  );
}

export { UnderlineTabs };
