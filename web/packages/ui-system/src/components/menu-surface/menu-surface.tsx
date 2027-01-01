import * as React from "react";
import { Slot } from "radix-ui";

import { cn } from "#lib/utils";
import { prefersReducedMotion } from "#motion";

const menuSurfaceClassName =
  "nodrag [-webkit-app-region:no-drag] t-dropdown type-small flex flex-col gap-[var(--space-1)] rounded-[var(--radius-card)] bg-[var(--popover)] p-[var(--space-1)] text-[var(--text-primary)] shadow-[var(--shadow-panel)] ring-1 ring-[var(--floating-edge)] outline-none";
const menuItemClassName =
  "type-small relative flex min-h-[var(--control-md)] cursor-pointer items-center gap-[var(--space-2)] rounded-[var(--radius-control)] px-[var(--space-3)] py-[var(--space-1)] text-[var(--text-primary)] outline-hidden focus-visible:inset-ring-2 focus-visible:inset-ring-[var(--border-focus)] transition-colors duration-[var(--duration-tactile)] ease-[var(--ease-out)] select-none hover:bg-[var(--transparency-hover)] data-[highlighted]:bg-[var(--transparency-hover)] data-disabled:pointer-events-none data-disabled:text-[var(--text-disabled)] max-[640px]:min-h-11 max-[640px]:px-3 max-[640px]:py-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";
const menuItemWithIndicatorClassName = `${menuItemClassName} pr-9 max-[640px]:pr-9`;
const menuItemIndicatorClassName =
  "pointer-events-none absolute right-[var(--space-3)] flex size-4 items-center justify-center text-[var(--accent)]";

type MenuSurfaceVariant = "default" | "floating";

type MenuSurfaceProps = React.HTMLAttributes<HTMLDivElement> & {
  "data-state"?: "open" | "closed";
  asChild?: boolean;
  state?: "open" | "closed";
  variant?: MenuSurfaceVariant;
};

const MENU_GLIDER_ITEM_SELECTOR =
  '[role="menuitem"]:not([data-disabled]), [role="menuitemcheckbox"]:not([data-disabled]), [role="menuitemradio"]:not([data-disabled])';

const MENU_HIGHLIGHTED_ITEM_SELECTOR =
  '[role="menuitem"][data-highlighted]:not([data-disabled]), [role="menuitemcheckbox"][data-highlighted]:not([data-disabled]), [role="menuitemradio"][data-highlighted]:not([data-disabled]), [role="menuitem"][aria-selected="true"]:not([data-disabled])';

const MenuSurface = React.forwardRef<HTMLDivElement, MenuSurfaceProps>(
  (
    {
      asChild = false,
      className,
      children,
      "data-state": dataState,
      state = "open",
      variant = "default",
      onPointerMove,
      onPointerLeave,
      onFocus,
      onScroll,
      ...props
    },
    ref
  ) => {
    const Comp = asChild ? Slot.Root : "div";
    const containerRef = React.useRef<HTMLDivElement | null>(null);
    const gliderRef = React.useRef<HTMLSpanElement | null>(null);
    const activeItemRef = React.useRef<HTMLElement | null>(null);
    const lastPointerPosRef = React.useRef<{ x: number; y: number } | null>(null);

    const setMergedRef = React.useCallback(
      (node: HTMLDivElement | null) => {
        containerRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      },
      [ref]
    );

    const syncGliderTo = React.useCallback((item: HTMLElement | null) => {
      const container = containerRef.current;
      const glider = gliderRef.current;
      if (!container || !glider) return;
      if (!item || !container.contains(item)) {
        activeItemRef.current = null;
        glider.style.opacity = "0";
        delete glider.dataset.tone;
        container.removeAttribute("data-glider-active");
        return;
      }
      const width = item.offsetWidth;
      const height = item.offsetHeight;
      if (width <= 0 || height <= 0) {
        activeItemRef.current = null;
        glider.style.opacity = "0";
        delete glider.dataset.tone;
        container.removeAttribute("data-glider-active");
        return;
      }
      const cRect = container.getBoundingClientRect();
      const iRect = item.getBoundingClientRect();
      const scaleX = container.offsetWidth > 0 ? cRect.width / container.offsetWidth : 1;
      const scaleY = container.offsetHeight > 0 ? cRect.height / container.offsetHeight : 1;
      const top =
        (iRect.top - cRect.top) / (scaleY || 1) + container.scrollTop - container.clientTop;
      const left =
        (iRect.left - cRect.left) / (scaleX || 1) + container.scrollLeft - container.clientLeft;
      const wasHidden = activeItemRef.current === null;
      activeItemRef.current = item;
      if (item.getAttribute("data-variant") === "destructive") {
        glider.dataset.tone = "destructive";
      } else {
        delete glider.dataset.tone;
      }
      const reduced = prefersReducedMotion();
      if (reduced) {
        glider.style.transition = "none";
      } else if (wasHidden) {
        glider.style.transition = "opacity var(--duration-tactile) var(--ease-out)";
      }
      glider.style.width = `${Math.round(width)}px`;
      glider.style.height = `${Math.round(height)}px`;
      glider.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
      glider.style.opacity = "1";
      container.setAttribute("data-glider-active", "true");
      if (wasHidden && !reduced) {
        // Re-enable smooth glide on subsequent moves after snapping to the first hovered item.
        void glider.offsetHeight;
        glider.style.transition = "";
      }
    }, []);

    React.useEffect(() => {
      if (asChild || typeof MutationObserver === "undefined") return;
      const container = containerRef.current;
      if (!container) return;
      const observer = new MutationObserver(() => {
        const highlighted = container.querySelector<HTMLElement>(MENU_HIGHLIGHTED_ITEM_SELECTOR);
        if (highlighted && highlighted !== activeItemRef.current) {
          syncGliderTo(highlighted);
        }
      });
      observer.observe(container, {
        subtree: true,
        attributes: true,
        attributeFilter: ["data-highlighted", "aria-selected"]
      });
      return () => observer.disconnect();
    }, [asChild, syncGliderTo]);

    if (asChild) {
      return (
        <Comp
          {...props}
          data-menu-surface=""
          ref={ref}
          className={cn(
            menuSurfaceClassName,
            variant === "floating" && "shadow-[var(--shadow-floating)]",
            className
          )}
          data-state={dataState ?? state}
          data-variant={variant}
          onPointerMove={onPointerMove}
          onPointerLeave={onPointerLeave}
          onFocus={onFocus}
          onScroll={onScroll}
        >
          {children}
        </Comp>
      );
    }

    return (
      <div
        {...props}
        data-menu-surface=""
        ref={setMergedRef}
        className={cn(
          menuSurfaceClassName,
          "dokod-menu-surface--glider",
          variant === "floating" && "shadow-[var(--shadow-floating)]",
          className
        )}
        data-state={dataState ?? state}
        data-variant={variant}
        onPointerMove={(event) => {
          onPointerMove?.(event);
          if (event.pointerType !== "mouse") return;
          const prev = lastPointerPosRef.current;
          const next = { x: event.clientX, y: event.clientY };
          if (prev && Math.hypot(next.x - prev.x, next.y - prev.y) < 2) {
            return;
          }
          lastPointerPosRef.current = next;
          const target =
            event.target instanceof Element
              ? event.target.closest<HTMLElement>(MENU_GLIDER_ITEM_SELECTOR)
              : null;
          if (target !== activeItemRef.current) {
            syncGliderTo(target);
          }
        }}
        onPointerLeave={(event) => {
          onPointerLeave?.(event);
          lastPointerPosRef.current = null;
          syncGliderTo(null);
        }}
        onFocus={(event) => {
          onFocus?.(event);
          const target =
            event.target instanceof Element
              ? event.target.closest<HTMLElement>(MENU_GLIDER_ITEM_SELECTOR)
              : null;
          if (target) syncGliderTo(target);
        }}
        onScroll={(event) => {
          onScroll?.(event);
          if (activeItemRef.current) {
            syncGliderTo(activeItemRef.current);
          }
        }}
      >
        <span ref={gliderRef} className="dokod-hover-glider" aria-hidden="true" />
        {children}
      </div>
    );
  }
);
MenuSurface.displayName = "MenuSurface";

export {
  MenuSurface,
  menuItemClassName,
  menuItemIndicatorClassName,
  menuItemWithIndicatorClassName
};
export type { MenuSurfaceVariant };
