import * as React from "react";
import { prefersReducedMotion } from "#motion";
import { bindMobileMenuOutsideSwipe } from "./mobile-menu-outside-swipe";

/**
 * Phone viewports present menus and popovers as bottom sheets: anchored
 * floating surfaces sit under the thumb's reach and collide with the on-screen
 * keyboard. The query matches the renderer's mobile breakpoint, which
 * `@dokod/ui-react-hooks` owns for private packages; this published package
 * cannot depend on it, so the query stays duplicated here on purpose.
 */
const mobileSheetQuery = "(max-width: 640px)";

let sharedMobileSheetMql: MediaQueryList | null = null;
let sharedMobileSheetMatches = false;
const mobileSheetListeners = new Set<() => void>();

function ensureMobileSheetMql(): MediaQueryList | null {
  if (sharedMobileSheetMql || typeof globalThis.matchMedia !== "function") {
    return sharedMobileSheetMql;
  }
  const mql = globalThis.matchMedia(mobileSheetQuery);
  sharedMobileSheetMql = mql;
  sharedMobileSheetMatches = mql.matches;
  const handleChange = (event: MediaQueryListEvent) => {
    sharedMobileSheetMatches = event.matches;
    for (const listener of mobileSheetListeners) listener();
  };
  mql.addEventListener("change", handleChange);
  return mql;
}

function subscribeMobileSheetViewport(onChange: () => void) {
  ensureMobileSheetMql();
  mobileSheetListeners.add(onChange);
  return () => {
    mobileSheetListeners.delete(onChange);
  };
}

function readMobileSheetViewport() {
  const mql = ensureMobileSheetMql();
  return mql ? sharedMobileSheetMatches : false;
}

function useMobileSheetViewport(): boolean {
  return React.useSyncExternalStore(
    subscribeMobileSheetViewport,
    readMobileSheetViewport,
    () => false
  );
}

/** Radix layers close on an Escape raised inside them; this is their dismiss seam. */
function dismissTopmostLayer(element: HTMLElement) {
  element.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true
    })
  );
}

/** A submenu closes on its own close key, leaving the parent sheet open. */
function dismissSubmenuLayer(element: HTMLElement) {
  element.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: element.ownerDocument.dir === "rtl" ? "ArrowRight" : "ArrowLeft",
      bubbles: true,
      cancelable: true
    })
  );
}

const dragStartSlopPx = 6;
const dismissDistanceRatio = 0.25;
const dismissDistanceMaxPx = 120;
const dismissVelocityPxPerMs = 0.5;

/**
 * Content keeps a gesture that starts below its scroll boundary. A new
 * downward swipe at the top belongs to the sheet; editing and pinch do not.
 */
function useMobileSheetDismissGesture(
  enabled: boolean,
  dismiss: (element: HTMLElement) => void,
  { draggable = true }: { draggable?: boolean } = {}
): React.RefCallback<HTMLElement> {
  const dismissRef = React.useRef(dismiss);
  dismissRef.current = dismiss;
  // A state setter, not a callback ref: composed refs are recreated on every
  // render, which would rebind the listeners in the middle of a drag.
  const [element, setElement] = React.useState<HTMLElement | null>(null);
  React.useEffect(() => {
    if (!enabled || !element) return;
    let startX = 0;
    let startY = 0;
    let lastY = 0;
    let lastTime = 0;
    let velocity = 0;
    let tracking = false;
    let dragging = false;
    let consumedDrag = false;
    let touchOrigin: { x: number; y: number } | null = null;
    const onSnapBackEnd = (event: TransitionEvent) => {
      if (event.target !== element) return;
      element.removeEventListener("transitionend", onSnapBackEnd);
      element.style.transition = "";
      element.style.transform = "";
    };
    const onTouchStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      onTouchCancel();
      consumedDrag = false;
      if (!touch || event.touches.length !== 1) return;
      touchOrigin = { x: touch.clientX, y: touch.clientY };
      if (!draggable) return;
      const target = event.target instanceof Element ? event.target : null;
      if (
        !target ||
        target.closest(
          'input, textarea, select, [contenteditable="true"], [role="slider"], [data-vaul-no-drag]'
        )
      )
        return;
      if (
        target.closest(
          '[data-slot="popover-content"], [data-slot="dropdown-menu-content"], [data-slot="context-menu-content"]'
        ) !== element
      )
        return;
      if (!target.closest('[data-slot="mobile-sheet-handle"]')) {
        for (
          let node: Element | null = target;
          node;
          node = node.parentElement
        ) {
          if (node instanceof HTMLElement && node.scrollTop > 0) return;
          if (node === element) break;
        }
      }
      tracking = true;
      startX = touch.clientX;
      startY = touch.clientY;
      lastY = startY;
      lastTime = event.timeStamp;
      velocity = 0;
    };
    const onTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (event.touches.length !== 1) {
        onTouchCancel();
        return;
      }
      if (
        touchOrigin &&
        touch &&
        Math.hypot(
          touch.clientX - touchOrigin.x,
          touch.clientY - touchOrigin.y
        ) > 10
      )
        consumedDrag = true;
      if (!tracking || !touch) return;
      const dy = touch.clientY - startY;
      const dx = touch.clientX - startX;
      if (!dragging) {
        if (dy < -dragStartSlopPx || Math.abs(dx) > Math.abs(dy)) {
          tracking = false;
          return;
        }
        if (dy < dragStartSlopPx) return;
        if (!event.cancelable) {
          tracking = false;
          return;
        }
        dragging = true;
        consumedDrag = true;
        element.style.transition = "none";
      }
      event.preventDefault();
      const elapsed = event.timeStamp - lastTime;
      if (elapsed > 0) velocity = (touch.clientY - lastY) / elapsed;
      lastY = touch.clientY;
      lastTime = event.timeStamp;
      element.style.transform = `translateY(${Math.max(0, dy)}px)`;
    };
    const onTouchEnd = () => {
      if (!dragging) {
        tracking = false;
        return;
      }
      const dy = lastY - startY;
      const threshold = Math.min(
        dismissDistanceMaxPx,
        element.getBoundingClientRect().height * dismissDistanceRatio
      );
      tracking = false;
      dragging = false;
      if (dy > threshold || (dy > 24 && velocity > dismissVelocityPxPerMs)) {
        dismissRef.current(element);
        return;
      }
      if (prefersReducedMotion()) {
        element.style.transition = "";
        element.style.transform = "";
        return;
      }
      element.style.transition = "transform var(--duration-surface) var(--dropdown-ease)";
      element.style.transform = "translateY(0)";
      element.addEventListener("transitionend", onSnapBackEnd);
    };
    const onTouchCancel = () => {
      touchOrigin = null;
      tracking = false;
      dragging = false;
      element.removeEventListener("transitionend", onSnapBackEnd);
      element.style.transition = "";
      element.style.transform = "";
    };
    // A long-press opens the sheet under the finger, and Radix selects an
    // item on a release it never saw pressed. The release and the click of
    // that opening gesture are swallowed; keyboard and assistive activation
    // carry no preceding release and pass through.
    const doc = element.ownerDocument;
    const releaseOutsideSwipe = bindMobileMenuOutsideSwipe(element, () =>
      dismissRef.current(element)
    );
    let guard: "release" | "click" | "off" = "release";
    const inside = (event: Event) =>
      event.target instanceof Node && element.contains(event.target);
    const onPointerDown = (event: PointerEvent) => {
      if (inside(event)) {
        guard = "off";
        consumedDrag = false;
      }
    };
    const onRelease = (event: Event) => {
      if (consumedDrag && inside(event)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (guard !== "release") return;
      guard = "click";
      if (!inside(event)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const onClick = (event: MouseEvent) => {
      if (consumedDrag && inside(event)) {
        consumedDrag = false;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (guard !== "click") return;
      guard = "off";
      if (!inside(event)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    doc.addEventListener("pointerdown", onPointerDown, true);
    doc.addEventListener("pointerup", onRelease, true);
    doc.addEventListener("click", onClick, true);
    element.addEventListener("touchstart", onTouchStart, { passive: true });
    element.addEventListener("touchmove", onTouchMove, { passive: false });
    element.addEventListener("touchend", onTouchEnd);
    element.addEventListener("touchcancel", onTouchCancel);
    return () => {
      releaseOutsideSwipe();
      doc.removeEventListener("pointerdown", onPointerDown, true);
      doc.removeEventListener("pointerup", onRelease, true);
      doc.removeEventListener("click", onClick, true);
      element.removeEventListener("touchstart", onTouchStart);
      element.removeEventListener("touchmove", onTouchMove);
      element.removeEventListener("touchend", onTouchEnd);
      element.removeEventListener("touchcancel", onTouchCancel);
      element.removeEventListener("transitionend", onSnapBackEnd);
    };
  }, [element, enabled, draggable]);
  return setElement;
}

function MobileSheetHandle() {
  return React.createElement("div", {
    "aria-hidden": true,
    "data-slot": "mobile-sheet-handle"
  });
}

/**
 * Radix portals take exactly one child and run their exit Presence on it, so
 * the backdrop and the sheet share this element. Its exit animation (keyed on
 * the sheet's closed state in CSS) is what keeps the layer mounted while the
 * sheet slides away. The backdrop takes the outside tap, so a non-modal
 * popover never clicks through to the page beneath.
 */
function MobileSheetLayer({
  children,
  zIndex
}: {
  readonly children: React.ReactNode;
  readonly zIndex: string;
}) {
  return React.createElement(
    "div",
    { "data-slot": "mobile-sheet-layer" },
    React.createElement("div", {
      "aria-hidden": true,
      "data-slot": "mobile-sheet-backdrop",
      style: { zIndex }
    }),
    children
  );
}

export {
  MobileSheetHandle,
  MobileSheetLayer,
  dismissSubmenuLayer,
  dismissTopmostLayer,
  useMobileSheetDismissGesture,
  useMobileSheetViewport
};
