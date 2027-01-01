/**
 * Scroll-container discovery, caching, wheel forwarding, and host-scroll
 * pointer-events pass-through for inline HTML (`?render=inline`) embeds.
 */

export const INLINE_HTML_SCROLL_IDLE_MS = 120;
export const INLINE_HTML_USER_SCROLL_INTENT_MS = 200;
export const INLINE_HTML_WHEEL_LINE_PX = 32;

export interface CachedInlineHtmlScrollContainer {
  readonly element: HTMLElement;
  readonly overscrollContain: boolean;
}

export interface InlineHtmlScrollContainerCache {
  getContainers(): readonly CachedInlineHtmlScrollContainer[];
  invalidate(): void;
}

export interface HostPointerPosition {
  readonly x: number;
  readonly y: number;
  readonly active: boolean;
}

export function isScrollableOverflow(value: string): boolean {
  return value === "auto" || value === "scroll" || value === "overlay";
}

export function canScrollVertically(node: Element, deltaY: number): boolean {
  if (node.scrollHeight <= node.clientHeight + 1) return false;
  return deltaY < 0
    ? node.scrollTop > 0
    : node.scrollTop + node.clientHeight < node.scrollHeight - 1;
}

/**
 * Finds the nearest scrollable ancestor (`overflow-y: auto | scroll | overlay`)
 * strictly inside `document.body` / `document.documentElement`.
 */
export function findInlineHtmlScrollParent(element: Element): HTMLElement | null {
  let node: HTMLElement | null = element.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    if (isScrollableOverflow(getComputedStyle(node).overflowY)) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

/**
 * Collects all scrollable ancestors strictly inside `document.body` /
 * `document.documentElement`, ordered from innermost to outermost.
 */
export function collectInlineHtmlScrollContainers(
  element: Element,
): CachedInlineHtmlScrollContainer[] {
  const containers: CachedInlineHtmlScrollContainer[] = [];
  let node: HTMLElement | null = element.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = getComputedStyle(node);
    if (isScrollableOverflow(style.overflowY)) {
      containers.push({
        element: node,
        overscrollContain:
          style.overscrollBehaviorY === "contain" || style.overscrollBehaviorY === "none",
      });
    }
    node = node.parentElement;
  }
  return containers;
}

/**
 * Caches scrollable ancestor references for an inline HTML iframe so per-frame
 * `wheel` forwarding avoids walking the DOM and calling `getComputedStyle`.
 * Rebuilds automatically if invalidated (e.g. on resize) or if the element or
 * any cached container is reparented/disconnected.
 */
export function createInlineHtmlScrollContainerCache(
  getElement: () => Element | null,
): InlineHtmlScrollContainerCache {
  let cached: CachedInlineHtmlScrollContainer[] | null = null;
  let cachedElement: Element | null = null;
  let cachedParent: HTMLElement | null = null;

  const isValid = (element: Element): boolean => {
    if (!cached || element !== cachedElement || element.parentElement !== cachedParent) {
      return false;
    }
    if (!element.isConnected) return false;
    for (let i = 0; i < cached.length; i += 1) {
      if (!cached[i]!.element.isConnected) return false;
    }
    return true;
  };

  return {
    getContainers(): readonly CachedInlineHtmlScrollContainer[] {
      const element = getElement();
      if (!element) {
        cached = null;
        cachedElement = null;
        cachedParent = null;
        return [];
      }
      if (!isValid(element)) {
        cached = collectInlineHtmlScrollContainers(element);
        cachedElement = element;
        cachedParent = element.parentElement;
      }
      return cached!;
    },
    invalidate(): void {
      cached = null;
      cachedElement = null;
      cachedParent = null;
    },
  };
}

/**
 * Forwards an iframe wheel gesture to the host conversation scroller using
 * pre-cached scroll containers. Dispatches a synthetic bubbling `wheel` event
 * first so host scroll-intent listeners (e.g. conversation auto-follow) detach
 * before the viewport moves.
 */
export function forwardInlineHtmlWheel(
  element: Element,
  containers: readonly CachedInlineHtmlScrollContainer[],
  deltaX: number,
  deltaY: number,
  deltaMode: 0 | 1 | 2,
): void {
  const unitY = (pageHeight: number) =>
    deltaMode === 1
      ? deltaY * INLINE_HTML_WHEEL_LINE_PX
      : deltaMode === 2
        ? deltaY * pageHeight
        : deltaY;
  const unitX = (pageWidth: number) =>
    deltaMode === 1
      ? deltaX * INLINE_HTML_WHEEL_LINE_PX
      : deltaMode === 2
        ? deltaX * pageWidth
        : deltaX;

  // Notify host scroll-intent listeners (e.g. conversation auto-follow / stabilization)
  // before scrolling the ancestor viewport. Synthetic WheelEvents do not trigger native scroll.
  if (typeof WheelEvent === "function") {
    element.dispatchEvent(
      new WheelEvent("wheel", {
        deltaX: unitX(window.innerWidth),
        deltaY: unitY(window.innerHeight),
        deltaMode: 0,
        bubbles: true,
        cancelable: false,
      }),
    );
  }

  for (let i = 0; i < containers.length; i += 1) {
    const entry = containers[i]!;
    const dy = unitY(entry.element.clientHeight);
    if (canScrollVertically(entry.element, dy)) {
      entry.element.scrollBy({ top: dy, behavior: "instant" });
      return;
    }
    if (entry.overscrollContain) {
      return;
    }
  }

  const rootScroller = document.scrollingElement;
  if (rootScroller) {
    const dy = unitY(window.innerHeight);
    if (canScrollVertically(rootScroller, dy)) {
      window.scrollBy({ top: dy, behavior: "instant" });
    }
  }
}

interface HostPointerTracker {
  count: number;
  x: number;
  y: number;
  active: boolean;
  readonly root: HTMLElement | null;
  readonly onPoint: (event: Event) => void;
  readonly onLeave: () => void;
}

const hostPointerTrackers = new WeakMap<Document, HostPointerTracker>();

/**
 * Ref-counted passive pointer/wheel coordinate tracker for the host document.
 * Survives compositor scrolls where Chromium/WebKit does not recompute `:hover`
 * on stationary pointers or on iframes whose `pointer-events` was toggled by
 * `[data-scrolling="true"]`.
 */
export function observeHostPointerPosition(
  doc: Document = document,
): {
  readonly getPosition: () => HostPointerPosition;
  readonly dispose: () => void;
} {
  let tracker = hostPointerTrackers.get(doc);
  if (!tracker) {
    const onPoint = (event: Event) => {
      if (!tracker) return;
      if ("isTrusted" in event && event.isTrusted === false) return;
      const point = event as { clientX?: unknown; clientY?: unknown };
      if (typeof point.clientX !== "number" || typeof point.clientY !== "number") return;
      if (!Number.isFinite(point.clientX) || !Number.isFinite(point.clientY)) return;
      tracker.x = point.clientX;
      tracker.y = point.clientY;
      tracker.active = true;
    };
    const onLeave = () => {
      if (!tracker) return;
      tracker.active = false;
    };
    const root = doc.documentElement ?? null;
    tracker = {
      count: 0,
      x: 0,
      y: 0,
      active: false,
      root,
      onPoint,
      onLeave,
    };
    hostPointerTrackers.set(doc, tracker);
    if (typeof doc.addEventListener === "function") {
      doc.addEventListener("pointermove", onPoint, { capture: true, passive: true });
      doc.addEventListener("wheel", onPoint, { capture: true, passive: true });
      doc.addEventListener("pointerdown", onPoint, { capture: true, passive: true });
    }
    if (root && typeof root.addEventListener === "function") {
      root.addEventListener("mouseleave", onLeave, { passive: true });
    }
  }
  tracker.count += 1;
  const activeTracker = tracker;

  let disposed = false;
  return {
    getPosition: () => ({
      x: activeTracker.x,
      y: activeTracker.y,
      active: activeTracker.active,
    }),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      const current = hostPointerTrackers.get(doc);
      if (!current) return;
      current.count -= 1;
      if (current.count <= 0) {
        if (typeof doc.removeEventListener === "function") {
          doc.removeEventListener("pointermove", current.onPoint, { capture: true });
          doc.removeEventListener("wheel", current.onPoint, { capture: true });
          doc.removeEventListener("pointerdown", current.onPoint, { capture: true });
        }
        if (current.root && typeof current.root.removeEventListener === "function") {
          current.root.removeEventListener("mouseleave", current.onLeave);
        }
        hostPointerTrackers.delete(doc);
      }
    },
  };
}

/**
 * Decides whether a `wheel` bridge message from an inline HTML iframe should
 * scroll the host viewport. Relies on `:hover` on either the iframe or its
 * `[data-inline-html-surface]` wrapper (which keeps `:hover` when
 * `[data-scrolling="true"]` temporarily toggles `pointer-events: none` on the
 * iframe), falls back to the last trusted host pointer coordinate inside the
 * iframe's visible rect (covering stationary-cursor compositor scrolls where
 * browsers skip `:hover` recomputation), and allows the focused visible iframe
 * or in-flight momentum continuation.
 */
export function canAcceptInlineHtmlWheel(
  element: Element,
  now: number,
  lastWheelAt: number,
  continuationMs: number,
  pointer?: HostPointerPosition | null,
): boolean {
  if (now - lastWheelAt <= continuationMs) return true;
  if (typeof element.matches === "function" && element.matches(":hover")) return true;
  const surface =
    typeof element.closest === "function" ? element.closest("[data-inline-html-surface]") : null;
  if (surface && typeof surface.matches === "function" && surface.matches(":hover")) {
    return true;
  }
  if (typeof element.getBoundingClientRect !== "function") return false;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const viewWidth = typeof window !== "undefined" ? window.innerWidth : 0;
  const viewHeight = typeof window !== "undefined" ? window.innerHeight : 0;
  const inViewport =
    rect.bottom > 0 && rect.top < viewHeight && rect.right > 0 && rect.left < viewWidth;
  if (!inViewport) return false;
  if (
    pointer?.active &&
    pointer.x >= rect.left &&
    pointer.x <= rect.right &&
    pointer.y >= rect.top &&
    pointer.y <= rect.bottom
  ) {
    return true;
  }
  if (typeof document !== "undefined" && document.activeElement === element) {
    return true;
  }
  return false;
}

interface HostScrollTracker {
  count: number;
  timer: ReturnType<typeof setTimeout> | null;
  lastUserIntentAt: number;
  readonly attrHost: HTMLElement;
  readonly onUserIntent: () => void;
  readonly onPointerDown: () => void;
  readonly onScroll: () => void;
}

const hostScrollTrackers = new WeakMap<EventTarget, HostScrollTracker>();

function monotonicNow(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

/**
 * Ref-counted pure-DOM scroll activity tracker: sets `data-scrolling="true"` on
 * `attrHost` while `target` is actively scrolling from a real user wheel/touch
 * gesture (ignoring programmatic auto-follow `scrollTop` writes, zero React
 * re-renders) and clears it after `idleMs` without scroll events or immediately
 * on `pointerdown`. Paired with CSS
 * `[data-scrolling="true"] [data-inline-html-surface] iframe { pointer-events: none }`,
 * this lets host compositor scrolling pass straight over inline HTML iframes
 * without blocking clicks during streaming or after scrolling stops.
 */
export function observeHostScrollPassthrough(
  target: HTMLElement | Window,
  attrHost: HTMLElement,
  idleMs = INLINE_HTML_SCROLL_IDLE_MS,
): () => void {
  let tracker = hostScrollTrackers.get(target);
  if (!tracker) {
    const clear = () => {
      if (!tracker) return;
      if (tracker.timer !== null) {
        clearTimeout(tracker.timer);
        tracker.timer = null;
      }
      if (tracker.attrHost.dataset.scrolling !== undefined) {
        delete tracker.attrHost.dataset.scrolling;
      }
    };
    const onUserIntent = () => {
      if (!tracker) return;
      tracker.lastUserIntentAt = monotonicNow();
    };
    const onPointerDown = () => {
      if (!tracker) return;
      tracker.lastUserIntentAt = -Infinity;
      clear();
    };
    const onScroll = () => {
      if (!tracker) return;
      const isActive = tracker.attrHost.dataset.scrolling === "true";
      if (!isActive && monotonicNow() - tracker.lastUserIntentAt > INLINE_HTML_USER_SCROLL_INTENT_MS) {
        return;
      }
      if (!isActive) {
        tracker.attrHost.dataset.scrolling = "true";
      }
      if (tracker.timer !== null) {
        clearTimeout(tracker.timer);
      }
      tracker.timer = setTimeout(clear, idleMs);
    };
    tracker = {
      count: 0,
      timer: null,
      lastUserIntentAt: -Infinity,
      attrHost,
      onUserIntent,
      onPointerDown,
      onScroll,
    };
    hostScrollTrackers.set(target, tracker);
    target.addEventListener("wheel", onUserIntent, { passive: true });
    target.addEventListener("touchmove", onUserIntent, { passive: true });
    target.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
    target.addEventListener("scroll", onScroll, { passive: true });
  }
  tracker.count += 1;

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    const current = hostScrollTrackers.get(target);
    if (!current) return;
    current.count -= 1;
    if (current.count <= 0) {
      target.removeEventListener("wheel", current.onUserIntent);
      target.removeEventListener("touchmove", current.onUserIntent);
      target.removeEventListener("pointerdown", current.onPointerDown, { capture: true });
      target.removeEventListener("scroll", current.onScroll);
      if (current.timer !== null) {
        clearTimeout(current.timer);
        current.timer = null;
      }
      if (current.attrHost.dataset.scrolling !== undefined) {
        delete current.attrHost.dataset.scrolling;
      }
      hostScrollTrackers.delete(target);
    }
  };
}
