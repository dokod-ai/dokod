import { HOVER_OPEN_STYLE } from "@dokod/ui-system/hover-timing";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cn, isImeKeyboardEvent } from "@dokod/ui-system/utils";
import {
  resolveFloatingPosition,
  resolveStableFloatingPosition,
  type FloatingHoverAlign,
  type FloatingHoverSide,
  type StableFloatingPlacement,
} from "./floatingHoverPosition";

export type { FloatingHoverAlign, FloatingHoverSide, StableFloatingPlacement };
export { resolveStableFloatingPosition };

export interface FloatingHoverPopoverProps
  extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  readonly open: boolean;
  readonly anchorElement: HTMLElement | null;
  readonly side?: FloatingHoverSide;
  readonly align?: FloatingHoverAlign;
  readonly sideOffset?: number;
  readonly alignOffset?: number;
  readonly collisionPadding?: number;
  readonly zIndex?: string | number;
  readonly holdOpen?: boolean;
  readonly ignoreOutsideSelector?: string;
  readonly onEscapeKeyDown?: (event: KeyboardEvent) => void;
  readonly onDismiss?: () => void;
  readonly children: ReactNode;
}

const FloatingHoverZIndexContext = createContext<string | number | undefined>(undefined);

/** Returns the active FloatingHoverPopover z-index so nested portaled menus stay above it. */
export function useFloatingHoverZIndex(): string | number | undefined {
  return useContext(FloatingHoverZIndexContext);
}

const FLOATING_HOVER_BASE_CLASS =
  "nodrag [-webkit-app-region:no-drag] t-dropdown type-small z-50 flex max-h-[calc(100vh-var(--space-4)*2)] w-72 flex-col gap-[var(--space-3)] overflow-x-clip overflow-y-auto rounded-[var(--radius-card)] bg-[var(--popover)] p-[var(--space-4)] text-[var(--text-primary)] shadow-[var(--shadow-panel)] ring-1 ring-[var(--floating-edge)] outline-hidden max-[640px]:max-w-[calc(100vw-24px)]";

export function resolveFloatingHoverZIndex(anchorElement: HTMLElement | null): string {
  if (!anchorElement) return "var(--z-popover, 100200)";
  if (anchorElement.closest('[data-slot="dialog-content"], [data-slot="alert-dialog-content"]')) {
    return "var(--z-dialog-popover, 100620)";
  }
  if (anchorElement.closest('[data-slot="drawer-content"]')) {
    return "var(--z-panel-popover, 100550)";
  }
  const parentLayer = anchorElement.closest<HTMLElement>("[data-floating-hover-z]");
  const parentZ = parentLayer?.dataset.floatingHoverZ;
  if (parentZ) {
    return parentZ;
  }
  return "var(--z-popover, 100200)";
}

/**
 * Lightweight non-modal floating hover surface that portals to the end of
 * `document.body` without mounting Radix FocusGuards (which prepend to
 * `document.body` and trigger full-document style recalculations on every
 * hover enter/switch/leave).
 */
export function FloatingHoverPopover({
  open,
  anchorElement,
  side = "left",
  align = "start",
  sideOffset = 8,
  alignOffset = 0,
  collisionPadding = 12,
  zIndex,
  holdOpen = false,
  ignoreOutsideSelector,
  onEscapeKeyDown,
  onDismiss,
  className,
  style,
  children,
  ...rest
}: FloatingHoverPopoverProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const anchorElementRef = useRef<HTMLElement | null>(anchorElement);
  anchorElementRef.current = anchorElement;
  const holdOpenRef = useRef(holdOpen);
  holdOpenRef.current = holdOpen;
  const ignoreOutsideRef = useRef(ignoreOutsideSelector);
  ignoreOutsideRef.current = ignoreOutsideSelector;
  const onEscapeRef = useRef(onEscapeKeyDown);
  onEscapeRef.current = onEscapeKeyDown;
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useLayoutEffect(() => {
    if (!open || !anchorElement || typeof window === "undefined") return;
    const wrapper = wrapperRef.current;
    const content = contentRef.current;
    if (!wrapper || !content) return;

    let placed: StableFloatingPlacement | null = null;

    const updatePosition = (reason: "initial" | "content-resize" | "viewport-resize") => {
      if (!anchorElement.isConnected) return;
      const anchorRect = anchorElement.getBoundingClientRect();
      if (anchorRect.width === 0 && anchorRect.height === 0) return;

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const pad = collisionPadding;

      const initialWidth = content.offsetWidth;
      const initialHeight = content.offsetHeight;
      const pass1 = resolveStableFloatingPosition({
        anchorRect,
        contentWidth: initialWidth,
        contentHeight: initialHeight,
        preferredSide: side,
        align,
        sideOffset,
        alignOffset,
        collisionPadding: pad,
        viewportWidth: vw,
        viewportHeight: vh,
        previous: placed,
        reason,
      });

      const nextAvailW = `${Math.floor(pass1.availableWidth)}px`;
      const nextAvailH = `${Math.floor(pass1.availableHeight)}px`;
      const availWChanged =
        content.style.getPropertyValue("--radix-popover-content-available-width") !== nextAvailW;
      const availHChanged =
        content.style.getPropertyValue("--radix-popover-content-available-height") !== nextAvailH;
      if (availWChanged) {
        content.style.setProperty("--radix-popover-content-available-width", nextAvailW);
      }
      if (availHChanged) {
        content.style.setProperty("--radix-popover-content-available-height", nextAvailH);
      }
      if (content.dataset.side !== pass1.side) {
        content.dataset.side = pass1.side;
      }

      // Only trigger a second layout measurement when flipping sides or when the
      // new available bounds actually constrain the measured size.
      const needsRemeasure =
        reason !== "content-resize" &&
        (pass1.side !== side ||
          (availWChanged && initialWidth > pass1.availableWidth) ||
          (availHChanged && initialHeight > pass1.availableHeight));
      const finalPos = needsRemeasure
        ? resolveFloatingPosition({
            anchorRect,
            contentWidth: content.offsetWidth,
            contentHeight: content.offsetHeight,
            preferredSide: pass1.side,
            align,
            sideOffset,
            alignOffset,
            collisionPadding: pad,
            viewportWidth: vw,
            viewportHeight: vh,
            allowFlip: false,
          })
        : pass1;

      const nextX = Math.round(finalPos.x);
      const nextY = Math.round(finalPos.y);
      placed = { x: nextX, y: nextY, side: finalPos.side };

      const transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
      if (wrapper.style.transform !== transform) {
        wrapper.style.transform = transform;
      }
      if (wrapper.style.visibility !== "visible") {
        wrapper.style.visibility = "visible";
      }
    };

    updatePosition("initial");

    const resizeObserver =
      typeof ResizeObserver === "function"
        ? new ResizeObserver((entries) => {
            const anchorChanged = entries.some((entry) => entry.target === anchorElement);
            updatePosition(anchorChanged ? "viewport-resize" : "content-resize");
          })
        : null;
    resizeObserver?.observe(content);
    resizeObserver?.observe(anchorElement);
    const handleWindowResize = () => updatePosition("viewport-resize");
    window.addEventListener("resize", handleWindowResize, { passive: true });
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", handleWindowResize);
    };
  }, [align, alignOffset, anchorElement, collisionPadding, open, side, sideOffset]);

  useEffect(() => {
    if (!open || typeof window === "undefined" || typeof document === "undefined") return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || isImeKeyboardEvent(event)) {
        return;
      }
      if (holdOpenRef.current) return;
      onEscapeRef.current?.(event);
      if (event.defaultPrevented) return;
      event.preventDefault();
      onDismissRef.current?.();
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (holdOpenRef.current) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (wrapperRef.current?.contains(target)) return;
      if (anchorElementRef.current?.contains(target)) return;
      const ignoreSel = ignoreOutsideRef.current;
      if (ignoreSel && target.closest(ignoreSel)) return;
      onDismissRef.current?.();
    };

    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown, true);
    };
  }, [open]);

  if (!open || !anchorElement || typeof document === "undefined") {
    return null;
  }

  const resolvedZIndex = zIndex ?? resolveFloatingHoverZIndex(anchorElement);

  return createPortal(
    <div
      ref={wrapperRef}
      data-floating-hover-z={String(resolvedZIndex)}
      style={{
        position: "fixed",
        left: 0,
        top: 0,
        zIndex: resolvedZIndex,
        visibility: "hidden",
        willChange: "transform",
      }}
    >
      <div
        ref={contentRef}
        data-slot="popover-content"
        data-modal="false"
        data-state="open"
        data-side={side}
        className={cn(FLOATING_HOVER_BASE_CLASS, className)}
        style={{ ...HOVER_OPEN_STYLE, ...(style as CSSProperties) }}
        {...rest}
      >
        <FloatingHoverZIndexContext.Provider value={resolvedZIndex}>
          {children}
        </FloatingHoverZIndexContext.Provider>
      </div>
    </div>,
    document.body,
  );
}
