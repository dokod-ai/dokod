import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../i18n";
import { RIGHT_PANEL_MAX_VIEWPORT_RATIO } from "./companionLayoutGeometry";

function readStoredDrawerWidth(storageKey: string, minWidth: number): number | null {
  try {
    const raw = localStorage.getItem(storageKey);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed >= minWidth) {
      return Math.round(parsed);
    }
  } catch {
    // Ignore storage failures and fall back to default width.
  }
  return null;
}

type ResizeGesture = {
  pointerId: number;
  anchorX: number;
  anchorWidth: number;
  width?: number;
  moved: boolean;
  active: boolean;
  approaching: boolean;
};

export function useResizableDrawerWidth({
  storageKey,
  defaultWidth,
  minWidth,
  maxViewportRatio = RIGHT_PANEL_MAX_VIEWPORT_RATIO,
  responsiveDefaultWidth,
  maxWidthOverride,
  onLiveWidthChange,
}: {
  storageKey: string;
  defaultWidth: number;
  minWidth: number;
  maxViewportRatio?: number;
  /** Used when the user has not persisted a custom width via drag. */
  responsiveDefaultWidth?: number | ((viewportWidth: number) => number);
  /** Optional upper bound (e.g. split-mode max width so the main pane stays unobstructed). */
  maxWidthOverride?: number;
  /** Optional 60fps callback invoked during drag (and called with null on drag end / reset). */
  onLiveWidthChange?: (width: number | null) => void;
}) {
  const [storedEntry, setStoredEntry] = useState<{
    readonly key: string;
    readonly width: number | null;
  }>(() => ({
    key: storageKey,
    width: readStoredDrawerWidth(storageKey, minWidth),
  }));
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 1440,
  );
  const [resizing, setResizing] = useState(false);

  const drawerElRef = useRef<HTMLElement | null>(null);
  const liveWidthRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const draggingRef = useRef(false);
  const onLiveWidthChangeRef = useRef(onLiveWidthChange);
  onLiveWidthChangeRef.current = onLiveWidthChange;

  const storedWidth =
    storedEntry.key === storageKey
      ? storedEntry.width
      : readStoredDrawerWidth(storageKey, minWidth);

  useEffect(() => {
    setStoredEntry((prev) => {
      if (prev.key === storageKey) return prev;
      return { key: storageKey, width: readStoredDrawerWidth(storageKey, minWidth) };
    });
  }, [minWidth, storageKey]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize, { passive: true });
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const viewportMaxWidth = Math.max(minWidth, Math.floor(viewportWidth * maxViewportRatio));
  const maxWidth =
    maxWidthOverride !== undefined && Number.isFinite(maxWidthOverride) && maxWidthOverride >= minWidth
      ? Math.min(viewportMaxWidth, Math.floor(maxWidthOverride))
      : viewportMaxWidth;
  const resolvedResponsiveDefault =
    typeof responsiveDefaultWidth === "function"
      ? responsiveDefaultWidth(viewportWidth)
      : responsiveDefaultWidth;
  const effectiveDefault = resolvedResponsiveDefault ?? defaultWidth;
  const preferredWidth = storedWidth ?? effectiveDefault;
  const clampedWidth = Math.max(minWidth, Math.min(maxWidth, Math.round(preferredWidth)));

  useLayoutEffect(() => {
    if (draggingRef.current) return;
    if (drawerElRef.current) {
      drawerElRef.current.style.setProperty("--drawer-width", `${clampedWidth}px`);
    }
  }, [clampedWidth]);

  const clamp = useCallback(
    (value: number) => Math.max(minWidth, Math.min(maxWidth, Math.round(value))),
    [maxWidth, minWidth],
  );

  const cancelFrame = useCallback(() => {
    if (rafRef.current !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const clearResizingGuard = useCallback(() => {
    if (draggingRef.current && typeof document !== "undefined") {
      delete document.documentElement.dataset.resizingPane;
    }
    draggingRef.current = false;
  }, []);

  useEffect(
    () => () => {
      cancelFrame();
      clearResizingGuard();
      onLiveWidthChangeRef.current?.(null);
    },
    [cancelFrame, clearResizingGuard],
  );

  const drawerRef = useCallback((node: HTMLElement | null) => {
    drawerElRef.current = node;
  }, []);

  const onResizeStart = useCallback(() => {
    if (!draggingRef.current) {
      draggingRef.current = true;
      if (typeof document !== "undefined") {
        document.documentElement.dataset.resizingPane = "true";
      }
      setResizing(true);
    }
  }, []);

  const onResize = useCallback(
    (next: number) => {
      const bounded = clamp(next);
      if (!draggingRef.current) {
        draggingRef.current = true;
        if (typeof document !== "undefined") {
          document.documentElement.dataset.resizingPane = "true";
        }
        setResizing(true);
      }
      liveWidthRef.current = bounded;
      if (typeof window === "undefined") {
        setStoredEntry({ key: storageKey, width: bounded });
        onLiveWidthChangeRef.current?.(bounded);
        return;
      }
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        const target = liveWidthRef.current;
        if (target === null) return;
        const el = drawerElRef.current;
        if (el) {
          el.style.setProperty("--drawer-width", `${target}px`);
        } else {
          setStoredEntry({ key: storageKey, width: target });
        }
        onLiveWidthChangeRef.current?.(target);
      });
    },
    [clamp, storageKey],
  );

  const persistWidth = useCallback(
    (next?: number) => {
      cancelFrame();
      clearResizingGuard();
      setResizing(false);
      const target = next ?? liveWidthRef.current ?? undefined;
      liveWidthRef.current = null;
      onLiveWidthChangeRef.current?.(null);
      if (target === undefined) return;
      const bounded = clamp(target);
      if (drawerElRef.current) {
        drawerElRef.current.style.setProperty("--drawer-width", `${bounded}px`);
      }
      setStoredEntry({ key: storageKey, width: bounded });
      try {
        localStorage.setItem(storageKey, String(bounded));
      } catch {
        // Ignore storage failures.
      }
    },
    [cancelFrame, clamp, clearResizingGuard, storageKey],
  );

  const onResizeCancel = useCallback(() => {
    cancelFrame();
    clearResizingGuard();
    setResizing(false);
    liveWidthRef.current = null;
    onLiveWidthChangeRef.current?.(null);
    if (drawerElRef.current) {
      drawerElRef.current.style.setProperty("--drawer-width", `${clampedWidth}px`);
    }
  }, [cancelFrame, clampedWidth, clearResizingGuard]);

  const onResetWidth = useCallback(() => {
    cancelFrame();
    clearResizingGuard();
    setResizing(false);
    liveWidthRef.current = null;
    onLiveWidthChangeRef.current?.(null);
    const bounded = clamp(effectiveDefault);
    if (drawerElRef.current) {
      drawerElRef.current.style.setProperty("--drawer-width", `${bounded}px`);
    }
    setStoredEntry({ key: storageKey, width: null });
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // Ignore storage failures.
    }
  }, [cancelFrame, clamp, clearResizingGuard, effectiveDefault, storageKey]);

  return {
    width: clampedWidth,
    hasCustomWidth: storedWidth !== null,
    minWidth,
    maxWidth,
    resizing,
    drawerRef,
    onResizeStart,
    onResize,
    onResizeEnd: persistWidth,
    onResizeCancel,
    onResetWidth,
  };
}

const COLLAPSE_DRAG_OVERSHOOT_PX = 60;
/** Below this a press is still a click: trackpads drift a few pixels while tapping. */
const DRAG_START_THRESHOLD_PX = 6;

export function ResizableDrawerHandle({
  label,
  ariaLabel,
  controls,
  disabled = false,
  resizable = true,
  resizing = false,
  collapseApproaching = false,
  width,
  readWidth,
  minWidth,
  maxWidth,
  direction = -1,
  className = "dokod-drawer-resize-handle",
  onToggle,
  onDragCollapse,
  onResizeStart,
  onResize,
  onResizeEnd,
  onResetWidth,
}: {
  label: string;
  ariaLabel?: string;
  controls: string;
  disabled?: boolean;
  resizable?: boolean;
  resizing?: boolean;
  collapseApproaching?: boolean;
  width?: number;
  readWidth?(): number;
  minWidth: number;
  maxWidth: number;
  direction?: 1 | -1;
  className?: string;
  /** Omit for a plain divider: a click does nothing and a double-click resets the width. */
  onToggle?(): void;
  onDragCollapse?(): void;
  onResizeStart?(): void;
  onResize(width: number): void;
  onResizeEnd(width?: number): void;
  /** Alt+click on a handle that toggles, double-click on a plain divider. */
  onResetWidth?(): void;
}) {
  const { t } = useDokodI18n();
  const gesture = useRef<ResizeGesture | null>(null);
  const [dragging, setDragging] = useState(false);
  const [approachingCollapse, setApproachingCollapse] = useState(false);
  const action =
    ariaLabel ?? (onToggle ? t("assistant.layout.collapseRail", { label }) : label);
  const semantics = onToggle
    ? { "aria-expanded": true }
    : ({
        role: "separator",
        "aria-orientation": "vertical",
        "aria-valuemin": Math.round(minWidth),
        "aria-valuemax": Math.round(maxWidth),
        "aria-valuenow": Math.round(width ?? minWidth),
      } as const);
  const isResizing = resizing || dragging;
  const isCollapseApproaching = collapseApproaching || approachingCollapse;
  const resolveWidth = () => readWidth?.() ?? width ?? minWidth;

  useEffect(
    () => () => {
      if (gesture.current?.moved && typeof document !== "undefined") {
        delete document.documentElement.dataset.resizingPane;
      }
    },
    [],
  );

  return (
    <button
      type="button"
      className={className ? `dokod-assistant-rail-handle ${className}` : "dokod-assistant-rail-handle"}
      data-resizable={resizable ? undefined : "false"}
      data-resizing={isResizing ? "true" : undefined}
      data-collapse-approaching={isCollapseApproaching ? "true" : undefined}
      disabled={disabled}
      aria-label={action}
      aria-controls={controls}
      {...semantics}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={(event) => {
        if (event.detail > 0) event.currentTarget.blur();
        const moved = gesture.current?.moved ?? false;
        gesture.current = null;
        if (!onToggle) return;
        if (event.detail === 0) {
          playUiSound("off", { volume: 0.7 });
          onToggle();
          return;
        }
        if (moved) return;
        if (resizable && event.altKey && onResetWidth) {
          playUiSound("detent", { volume: 0.75 });
          onResetWidth();
          return;
        }
        playUiSound("off", { volume: 0.7 });
        onToggle();
      }}
      onDoubleClick={() => {
        if (onToggle || !resizable || !onResetWidth) return;
        playUiSound("detent", { volume: 0.75 });
        onResetWidth();
      }}
      onPointerDown={(event) => {
        if (!resizable || !event.isPrimary || event.button !== 0) return;
        event.stopPropagation();
        if (document.activeElement === event.currentTarget) event.currentTarget.blur();
        gesture.current = {
          pointerId: event.pointerId,
          anchorX: event.clientX,
          anchorWidth: resolveWidth(),
          moved: false,
          active: true,
          approaching: false,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const drag = gesture.current;
        if (!resizable || !drag?.active || drag.pointerId !== event.pointerId) return;
        const delta = (event.clientX - drag.anchorX) * direction;
        if (!drag.moved && Math.abs(delta) < DRAG_START_THRESHOLD_PX) return;
        if (!drag.moved) {
          drag.moved = true;
          setDragging(true);
          if (typeof document !== "undefined") {
            document.documentElement.dataset.resizingPane = "true";
          }
          onResizeStart?.();
        }
        const requested = Math.round(drag.anchorWidth + delta);
        const canCollapse = Boolean(onToggle || onDragCollapse);
        if (canCollapse) {
          if (requested < minWidth - COLLAPSE_DRAG_OVERSHOOT_PX) {
            const restoredWidth = drag.anchorWidth;
            drag.active = false;
            drag.width = restoredWidth;
            setDragging(false);
            setApproachingCollapse(false);
            if (typeof document !== "undefined") {
              delete document.documentElement.dataset.resizingPane;
            }
            playUiSound("off", { volume: 0.75 });
            if (onDragCollapse) {
              onDragCollapse();
            } else {
              if (restoredWidth >= minWidth) onResize(restoredWidth);
              onToggle?.();
            }
            return;
          }
          const nextApproaching = requested < minWidth;
          if (nextApproaching !== drag.approaching) {
            drag.approaching = nextApproaching;
            setApproachingCollapse(nextApproaching);
            if (nextApproaching) {
              playUiSound("detent", { volume: 0.65 });
            }
          }
        }
        const next = Math.max(minWidth, Math.min(maxWidth, requested));
        if (requested > maxWidth) {
          drag.anchorX = event.clientX;
          drag.anchorWidth = maxWidth;
        }
        if (next === (drag.width ?? drag.anchorWidth)) return;
        drag.width = next;
        onResize(next);
      }}
      onPointerUp={(event) => {
        const drag = gesture.current;
        if (!drag?.active || drag.pointerId !== event.pointerId) return;
        drag.active = false;
        if (drag.moved) {
          setDragging(false);
          setApproachingCollapse(false);
          if (typeof document !== "undefined") {
            delete document.documentElement.dataset.resizingPane;
          }
          onResizeEnd(drag.width);
        }
      }}
      onLostPointerCapture={(event) => {
        const drag = gesture.current;
        if (!drag?.active || drag.pointerId !== event.pointerId) return;
        drag.active = false;
        if (drag.moved) {
          setDragging(false);
          setApproachingCollapse(false);
          if (typeof document !== "undefined") {
            delete document.documentElement.dataset.resizingPane;
          }
          onResizeEnd(drag.width);
        }
      }}
      onKeyDown={(event) => {
        if (!resizable) return;
        const current = resolveWidth();
        const step = 16 * direction;
        const sizes: Record<string, number | undefined> = {
          ArrowLeft: current - step,
          ArrowRight: current + step,
          Home: minWidth,
          End: maxWidth,
        };
        const next = sizes[event.key];
        if (next === undefined) return;
        event.preventDefault();
        const bounded = Math.max(minWidth, Math.min(maxWidth, next));
        if (current !== bounded) onResizeEnd(bounded);
      }}
    />
  );
}
