import assert from "node:assert/strict";
import { describe, it } from "node:test";

type Listener = (event: unknown) => void;

class MockElement {
  parentElement: MockElement | null = null;
  isConnected = true;
  clientHeight = 0;
  scrollHeight = 0;
  scrollTop = 0;
  dataset: Record<string, string | undefined> = {};
  scrollByCalls: Array<{ top: number; behavior?: string }> = [];
  dispatchedEvents: unknown[] = [];
  listeners = new Map<string, Set<Listener>>();
  overflowY = "visible";
  overscrollBehaviorY = "auto";

  addEventListener(type: string, fn: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn);
  }

  dispatchEvent(event: unknown): boolean {
    this.dispatchedEvents.push(event);
    const type = (event as { type?: string }).type;
    if (type) {
      for (const fn of this.listeners.get(type) ?? []) {
        fn(event);
      }
    }
    return true;
  }

  scrollBy(options: { top: number; behavior?: string }): void {
    this.scrollByCalls.push(options);
    this.scrollTop = Math.max(
      0,
      Math.min(this.scrollHeight - this.clientHeight, this.scrollTop + options.top),
    );
  }
}

class MockWheelEvent {
  readonly type: string;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly deltaMode: number;
  readonly bubbles: boolean;
  readonly cancelable: boolean;

  constructor(
    type: string,
    init: {
      deltaX?: number;
      deltaY?: number;
      deltaMode?: number;
      bubbles?: boolean;
      cancelable?: boolean;
    } = {},
  ) {
    this.type = type;
    this.deltaX = init.deltaX ?? 0;
    this.deltaY = init.deltaY ?? 0;
    this.deltaMode = init.deltaMode ?? 0;
    this.bubbles = init.bubbles ?? false;
    this.cancelable = init.cancelable ?? false;
  }
}

const rootEl = new MockElement();
const bodyEl = new MockElement();
bodyEl.parentElement = rootEl;

let computedStyleCalls = 0;
const windowScrollByCalls: Array<{ top: number; behavior?: string }> = [];

Object.defineProperty(globalThis, "document", {
  configurable: true,
  value: {
    documentElement: rootEl,
    body: bodyEl,
    scrollingElement: rootEl,
  },
});

Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: {
    innerWidth: 1200,
    innerHeight: 800,
    scrollBy(options: { top: number; behavior?: string }) {
      windowScrollByCalls.push(options);
    },
  },
});

Object.defineProperty(globalThis, "WheelEvent", {
  configurable: true,
  value: MockWheelEvent,
});

Object.defineProperty(globalThis, "getComputedStyle", {
  configurable: true,
  value: (node: MockElement) => {
    computedStyleCalls += 1;
    return {
      overflowY: node.overflowY,
      overscrollBehaviorY: node.overscrollBehaviorY,
    };
  },
});

const {
  canAcceptInlineHtmlWheel,
  collectInlineHtmlScrollContainers,
  createInlineHtmlScrollContainerCache,
  findInlineHtmlScrollParent,
  forwardInlineHtmlWheel,
  observeHostPointerPosition,
  observeHostScrollPassthrough,
} = await import("./inlineHtmlScroll.ts");

function linkChain(...nodes: MockElement[]): void {
  for (let i = 0; i < nodes.length - 1; i += 1) {
    nodes[i]!.parentElement = nodes[i + 1]!;
  }
  nodes[nodes.length - 1]!.parentElement = bodyEl;
}

describe("inlineHtmlScroll", () => {
  it("finds and caches scrollable ancestors without calling getComputedStyle per wheel frame", () => {
    const iframe = new MockElement();
    const surface = new MockElement();
    const row = new MockElement();
    const viewport = new MockElement();
    viewport.overflowY = "auto";
    viewport.overscrollBehaviorY = "contain";
    viewport.clientHeight = 600;
    viewport.scrollHeight = 2000;
    viewport.scrollTop = 100;
    linkChain(iframe, surface, row, viewport);

    assert.equal(findInlineHtmlScrollParent(iframe as unknown as Element), viewport);

    computedStyleCalls = 0;
    const cache = createInlineHtmlScrollContainerCache(() => iframe as unknown as Element);

    const first = cache.getContainers();
    assert.equal(first.length, 1);
    assert.equal(first[0]!.element, viewport as unknown as HTMLElement);
    assert.equal(first[0]!.overscrollContain, true);
    assert.equal(computedStyleCalls, 3); // surface, row, viewport

    // Repeated wheel frames reuse cached containers with zero getComputedStyle calls.
    for (let i = 0; i < 10; i += 1) {
      const containers = cache.getContainers();
      forwardInlineHtmlWheel(iframe as unknown as Element, containers, 0, 20, 0);
    }
    assert.equal(computedStyleCalls, 3);
    assert.equal(viewport.scrollByCalls.length, 10);
    assert.equal(viewport.scrollTop, 300);
    assert.equal(iframe.dispatchedEvents.length, 10);
    assert.equal((iframe.dispatchedEvents[0] as MockWheelEvent).bubbles, true);
    assert.equal((iframe.dispatchedEvents[0] as MockWheelEvent).deltaY, 20);

    // Explicit invalidation (e.g. resize) triggers a fresh lookup on next read.
    cache.invalidate();
    cache.getContainers();
    assert.equal(computedStyleCalls, 6);

    // Disconnecting a cached container invalidates automatically.
    viewport.isConnected = false;
    const afterDisconnect = cache.getContainers();
    assert.equal(computedStyleCalls, 9);
    assert.equal(afterDisconnect.length, 1);
    viewport.isConnected = true;
  });

  it("respects overscrollContain and chains to outer/root scroller when not contained", () => {
    const iframe = new MockElement();
    const inner = new MockElement();
    const outer = new MockElement();
    inner.overflowY = "auto";
    inner.overscrollBehaviorY = "contain";
    inner.clientHeight = 300;
    inner.scrollHeight = 600;
    inner.scrollTop = 300; // at bottom

    outer.overflowY = "scroll";
    outer.overscrollBehaviorY = "auto";
    outer.clientHeight = 600;
    outer.scrollHeight = 1500;
    outer.scrollTop = 100;
    linkChain(iframe, inner, outer);

    windowScrollByCalls.length = 0;
    const contained = collectInlineHtmlScrollContainers(iframe as unknown as Element);
    forwardInlineHtmlWheel(iframe as unknown as Element, contained, 0, 40, 0);
    assert.equal(inner.scrollByCalls.length, 0);
    assert.equal(outer.scrollByCalls.length, 0);

    // Without overscroll-behavior: contain, boundary wheel chains to outer scroller.
    inner.overscrollBehaviorY = "auto";
    const chained = collectInlineHtmlScrollContainers(iframe as unknown as Element);
    forwardInlineHtmlWheel(iframe as unknown as Element, chained, 0, 2, 1); // 2 lines = 64px
    assert.equal(outer.scrollByCalls.length, 1);
    assert.deepEqual(outer.scrollByCalls[0], { top: 64, behavior: "instant" });

    // When outer is also at bottom, chains to document.scrollingElement.
    outer.scrollTop = 900;
    rootEl.clientHeight = 800;
    rootEl.scrollHeight = 2000;
    rootEl.scrollTop = 50;
    forwardInlineHtmlWheel(iframe as unknown as Element, chained, 0, 1, 2); // 1 page = 800px
    assert.equal(windowScrollByCalls.length, 1);
    assert.deepEqual(windowScrollByCalls[0], { top: 800, behavior: "instant" });
  });

  it("gates host scroll pass-through on user scroll intent, clears on pointerdown/idleMs, and ref-counts cleanup", async () => {
    const viewport = new MockElement();
    const disposeA = observeHostScrollPassthrough(
      viewport as unknown as HTMLElement,
      viewport as unknown as HTMLElement,
      40,
    );
    const disposeB = observeHostScrollPassthrough(
      viewport as unknown as HTMLElement,
      viewport as unknown as HTMLElement,
      40,
    );

    // Two inline embeds share one set of passive listeners.
    assert.equal(viewport.listeners.get("scroll")?.size, 1);
    assert.equal(viewport.listeners.get("wheel")?.size, 1);
    assert.equal(viewport.listeners.get("touchmove")?.size, 1);
    assert.equal(viewport.listeners.get("pointerdown")?.size, 1);
    assert.equal(viewport.dataset.scrolling, undefined);

    // Programmatic scroll (e.g. streaming auto-follow writing scrollTop) does NOT disable iframe pointer-events.
    viewport.dispatchEvent({ type: "scroll" });
    assert.equal(viewport.dataset.scrolling, undefined);

    // User wheel + scroll activates pass-through.
    viewport.dispatchEvent({ type: "wheel" });
    viewport.dispatchEvent({ type: "scroll" });
    assert.equal(viewport.dataset.scrolling, "true");

    // Subsequent momentum scroll events before idleMs extend the active window.
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(viewport.dataset.scrolling, "true");
    viewport.dispatchEvent({ type: "scroll" });

    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(viewport.dataset.scrolling, "true");

    // After idleMs without scroll, data-scrolling is cleared automatically.
    await new Promise((resolve) => setTimeout(resolve, 35));
    assert.equal(viewport.dataset.scrolling, undefined);

    // Clicking (pointerdown) immediately clears data-scrolling without waiting for idleMs.
    viewport.dispatchEvent({ type: "touchmove" });
    viewport.dispatchEvent({ type: "scroll" });
    assert.equal(viewport.dataset.scrolling, "true");
    viewport.dispatchEvent({ type: "pointerdown" });
    assert.equal(viewport.dataset.scrolling, undefined);

    // Disposing one subscriber (even twice) keeps shared listeners active.
    disposeA();
    disposeA();
    assert.equal(viewport.listeners.get("scroll")?.size, 1);

    // Disposing the last subscriber while scrolling clears data-scrolling and removes all listeners.
    viewport.dispatchEvent({ type: "wheel" });
    viewport.dispatchEvent({ type: "scroll" });
    assert.equal(viewport.dataset.scrolling, "true");
    disposeB();
    assert.equal(viewport.dataset.scrolling, undefined);
    assert.equal(viewport.listeners.get("scroll")?.size, 0);
    assert.equal(viewport.listeners.get("wheel")?.size, 0);
    assert.equal(viewport.listeners.get("touchmove")?.size, 0);
    assert.equal(viewport.listeners.get("pointerdown")?.size, 0);
  });

  it("accepts iframe wheel when surface is hovered or host pointer sits over visible iframe after pointer-events passthrough", () => {
    const surface = new MockElement() as MockElement & {
      hovered: boolean;
      matches(selector: string): boolean;
    };
    surface.hovered = false;
    surface.matches = (selector: string) => selector === ":hover" && surface.hovered;

    const iframe = new MockElement() as MockElement & {
      hovered: boolean;
      rect: { left: number; right: number; top: number; bottom: number; width: number; height: number };
      matches(selector: string): boolean;
      closest(selector: string): Element | null;
      getBoundingClientRect(): {
        left: number;
        right: number;
        top: number;
        bottom: number;
        width: number;
        height: number;
      };
    };
    iframe.hovered = false;
    iframe.rect = { left: 100, right: 700, top: 150, bottom: 550, width: 600, height: 400 };
    iframe.matches = (selector: string) => selector === ":hover" && iframe.hovered;
    iframe.closest = (selector: string) =>
      selector === "[data-inline-html-surface]" ? (surface as unknown as Element) : null;
    iframe.getBoundingClientRect = () => iframe.rect;

    // Neither hovered, no pointer, not focused, outside continuation window -> rejected.
    assert.equal(
      canAcceptInlineHtmlWheel(iframe as unknown as Element, 1000, -Infinity, 250, {
        x: 0,
        y: 0,
        active: false,
      }),
      false,
    );

    // After [data-scrolling="true"] toggles iframe pointer-events: none -> auto,
    // iframe loses :hover while [data-inline-html-surface] keeps :hover -> accepted.
    surface.hovered = true;
    assert.equal(
      canAcceptInlineHtmlWheel(iframe as unknown as Element, 1000, -Infinity, 250, {
        x: 0,
        y: 0,
        active: false,
      }),
      true,
    );
    surface.hovered = false;

    // Stationary cursor after compositor scroll: neither iframe nor surface has :hover,
    // but the last trusted host pointer/wheel point sits inside the visible iframe rect -> accepted.
    assert.equal(
      canAcceptInlineHtmlWheel(iframe as unknown as Element, 1000, -Infinity, 250, {
        x: 350,
        y: 300,
        active: true,
      }),
      true,
    );

    // Host pointer outside iframe rect -> rejected.
    assert.equal(
      canAcceptInlineHtmlWheel(iframe as unknown as Element, 1000, -Infinity, 250, {
        x: 50,
        y: 300,
        active: true,
      }),
      false,
    );

    // Offscreen iframe -> rejected even if pointer coordinates match stale rect or focused.
    iframe.rect = { left: 100, right: 700, top: -500, bottom: -100, width: 600, height: 400 };
    assert.equal(
      canAcceptInlineHtmlWheel(iframe as unknown as Element, 1000, -Infinity, 250, {
        x: 350,
        y: -200,
        active: true,
      }),
      false,
    );

    // Focused visible iframe -> accepted; unfocused or offscreen -> rejected.
    iframe.rect = { left: 100, right: 700, top: 150, bottom: 550, width: 600, height: 400 };
    (document as unknown as { activeElement?: unknown }).activeElement = iframe;
    assert.equal(
      canAcceptInlineHtmlWheel(iframe as unknown as Element, 1000, -Infinity, 250, {
        x: 0,
        y: 0,
        active: false,
      }),
      true,
    );
    (document as unknown as { activeElement?: unknown }).activeElement = null;

    // Ref-counted host pointer tracker captures trusted pointermove/wheel and clears on mouseleave.
    const mockDoc = new MockElement() as unknown as Document & MockElement & {
      documentElement: MockElement;
    };
    mockDoc.documentElement = new MockElement();
    const obsA = observeHostPointerPosition(mockDoc);
    const obsB = observeHostPointerPosition(mockDoc);
    assert.equal(mockDoc.listeners.get("pointermove")?.size, 1);
    assert.equal(mockDoc.listeners.get("wheel")?.size, 1);
    assert.equal(mockDoc.listeners.get("pointerdown")?.size, 1);
    assert.equal(mockDoc.documentElement.listeners.get("mouseleave")?.size, 1);

    // Untrusted synthetic wheel events (e.g. forwarded wheel) are ignored.
    mockDoc.dispatchEvent({ type: "wheel", isTrusted: false, clientX: 222, clientY: 333 });
    assert.equal(obsA.getPosition().active, false);

    mockDoc.dispatchEvent({ type: "wheel", isTrusted: true, clientX: 320, clientY: 280 });
    assert.deepEqual(obsA.getPosition(), { x: 320, y: 280, active: true });

    mockDoc.documentElement.dispatchEvent({ type: "mouseleave" });
    assert.equal(obsB.getPosition().active, false);

    obsA.dispose();
    assert.equal(mockDoc.listeners.get("pointermove")?.size, 1);
    obsB.dispose();
    assert.equal(mockDoc.listeners.get("pointermove")?.size, 0);
    assert.equal(mockDoc.listeners.get("wheel")?.size, 0);
    assert.equal(mockDoc.listeners.get("pointerdown")?.size, 0);
    assert.equal(mockDoc.documentElement.listeners.get("mouseleave")?.size, 0);
  });
});
