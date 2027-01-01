import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { prefersReducedMotion } from "@dokod/ui-system/motion";

/**
 * Zero-re-render magnetic hover glider for vertical lists (tasks, inbox, etc.).
 * Positions a `.dokod-hover-glider` element behind the currently hovered
 * `[data-glider-item="true"]` descendant using GPU transforms.
 */
export function useHoverGlider<T extends HTMLElement = HTMLDivElement>() {
  const containerRef = useRef<T | null>(null);
  const gliderRef = useRef<HTMLSpanElement | null>(null);
  const activeRef = useRef(false);
  const lastItemRef = useRef<HTMLElement | null>(null);
  const lastPointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const radiusCacheRef = useRef<{ className: string; value: string } | null>(null);

  const hide = useCallback(() => {
    const container = containerRef.current;
    const glider = gliderRef.current;
    activeRef.current = false;
    lastItemRef.current = null;
    if (container) {
      delete container.dataset.gliderActive;
    }
    if (glider) {
      glider.style.opacity = "0";
    }
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const handleScroll = () => {
      if (activeRef.current) {
        hide();
      }
    };
    container.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      container.removeEventListener("scroll", handleScroll);
    };
  }, [hide]);

  const syncToItem = useCallback((item: HTMLElement | null) => {
    const container = containerRef.current;
    const glider = gliderRef.current;
    if (!container || !glider) return;

    if (
      !item ||
      item.getAttribute("data-exiting") === "true" ||
      item.dataset.selected === "true" ||
      item.closest('[data-exiting="true"]')
    ) {
      hide();
      return;
    }

    const width = item.offsetWidth;
    const height = item.offsetHeight;
    if (height <= 0 || width <= 0) {
      hide();
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    const scaleX = container.offsetWidth > 0 ? containerRect.width / container.offsetWidth : 1;
    const scaleY = container.offsetHeight > 0 ? containerRect.height / container.offsetHeight : 1;

    const y =
      (itemRect.top - containerRect.top) / (scaleY || 1) +
      container.scrollTop -
      container.clientTop;
    const x =
      (itemRect.left - containerRect.left) / (scaleX || 1) +
      container.scrollLeft -
      container.clientLeft;

    const className = item.className;
    let radius = radiusCacheRef.current?.className === className ? radiusCacheRef.current.value : "";
    if (!radius && radiusCacheRef.current?.className !== className) {
      radius = window.getComputedStyle(item).borderRadius;
      radiusCacheRef.current = { className, value: radius };
    }

    const reducedMotion = prefersReducedMotion();
    if (!activeRef.current) {
      // Snap geometry immediately while letting opacity fade in, avoiding a synchronous forced reflow.
      glider.style.transition = reducedMotion ? "none" : "opacity 120ms var(--ease-out)";
      glider.style.width = `${width}px`;
      glider.style.height = `${height}px`;
      if (radius) glider.style.borderRadius = radius;
      glider.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      glider.style.opacity = "1";
      container.dataset.gliderActive = "true";
      activeRef.current = true;
    } else {
      glider.style.transition = reducedMotion ? "none" : "";
      glider.style.width = `${width}px`;
      glider.style.height = `${height}px`;
      if (radius) glider.style.borderRadius = radius;
      glider.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      glider.style.opacity = "1";
    }
    lastItemRef.current = item;
  }, [hide]);

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<T>) => {
      if (event.pointerType !== "mouse") return;
      const prev = lastPointerPosRef.current;
      const next = { x: event.clientX, y: event.clientY };
      if (prev && Math.hypot(next.x - prev.x, next.y - prev.y) < 1.5) {
        return;
      }
      lastPointerPosRef.current = next;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const item = target?.closest<HTMLElement>('[data-glider-item="true"]') ?? null;
      if (item === lastItemRef.current && activeRef.current) return;
      if (!item || !containerRef.current?.contains(item)) {
        if (activeRef.current) hide();
        return;
      }
      syncToItem(item);
    },
    [hide, syncToItem],
  );

  const onPointerLeave = useCallback(() => {
    lastPointerPosRef.current = null;
    hide();
  }, [hide]);

  return {
    containerRef,
    gliderRef,
    onPointerMove,
    onPointerLeave,
    hide,
  };
}
