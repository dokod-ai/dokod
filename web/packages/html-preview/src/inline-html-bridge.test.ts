import assert from "node:assert/strict";
import { describe, it } from "node:test";
import vm from "node:vm";
import {
  INLINE_HTML_MAX_REPLY_TEXT,
  INLINE_HTML_MAX_SELECTION_TEXT,
  injectInlineHtmlBridge,
  inlineHtmlHostContextMessage,
  inlineHtmlMeasureMessage,
  inlineHtmlPointerUpMessage,
  inlineHtmlReplyResultMessage,
  inlineHtmlShortcutsMessage,
  parseInlineHtmlBridgeMessage,
} from "./inline-html-bridge.ts";

function extractBridgeScript(): string {
  const html = injectInlineHtmlBridge("<!doctype html><html><head></head><body></body></html>", {
    themeCss: "",
    theme: "light",
  });
  const match = html.match(/<script data-dokod-inline-html-bridge="">([\s\S]*?)<\/script>/u);
  assert.ok(match && match[1], "expected injected bridge script");
  return match[1];
}

interface BridgeHarness {
  readonly window: Record<string, unknown>;
  readonly parent: object;
  readonly posted: Array<Record<string, unknown>>;
  readonly root: MockElement;
  readonly body: MockElement;
  readonly windowListeners: Map<string, Array<(event: unknown) => void>>;
  readonly documentListeners: Map<string, Array<(event: unknown) => void>>;
  readonly resizeCallbacks: Array<(entries: unknown[]) => void>;
  readonly rafQueue: Array<() => void>;
  getNow(): number;
  setNow(value: number): void;
  setViewportHeight(value: number): void;
  getComputedStyleCalls(): number;
  resetComputedStyleCalls(): void;
  getRootHeightWrites(): string[];
  resetRootHeightWrites(): void;
  flushRaf(): void;
  dispatchWindow(type: string, event: unknown): void;
  dispatchDocument(type: string, event: unknown): void;
  triggerResize(entry: Record<string, unknown>): void;
  /** Selects text and lets the page see it; an empty string collapses the selection. */
  select(text: string, active?: MockElement): void;
  /** Updates selection and fires selectionchange without flushing pending rAFs. */
  changeSelection(text: string, active?: MockElement): void;
  MockElement: typeof MockElement;
  MockSVGElement: typeof MockSVGElement;
}

class MockNode {
  isConnected = true;
}

class MockElement extends MockNode {
  overflowY = "visible";
  overscrollBehaviorY = "auto";
  clientHeight = 0;
  scrollHeight = 0;
  scrollTop = 0;
  shadowRoot: object | null = null;
  assignedSlot: object | null = null;
  isContentEditable = false;
  isTextField = false;
  rectWidth = 720;
  rectHeight = 500;
  maxContentHeight = 500;
  private _heightStyle = "";
  readonly heightWrites: string[] = [];
  readonly attributes = new Map<string, string>();
  readonly style: { height: string };
  disabled = false;
  closestMatch: Record<string, MockElement | null> = {};

  constructor() {
    super();
    const self = this;
    this.style = {
      get height() {
        return self._heightStyle;
      },
      set height(value: string) {
        self._heightStyle = value;
        self.heightWrites.push(value);
      },
    };
  }

  getBoundingClientRect(): { width: number; height: number } {
    return {
      width: this.rectWidth,
      height: this._heightStyle === "max-content" ? this.maxContentHeight : this.rectHeight,
    };
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  closest(selector: string): MockElement | null {
    return this.closestMatch[selector] ?? null;
  }

  matches(): boolean {
    return this.isTextField;
  }
}

class MockSVGElement extends MockElement {}

const SELECTION_RECT = { left: 12, top: 40, width: 140, height: 20 };

function createBridgeHarness(): BridgeHarness {
  const scriptText = extractBridgeScript();
  const posted: Array<Record<string, unknown>> = [];
  const windowListeners = new Map<string, Array<(event: unknown) => void>>();
  const documentListeners = new Map<string, Array<(event: unknown) => void>>();
  const resizeCallbacks: Array<(entries: unknown[]) => void> = [];
  const rafQueue: Array<() => void> = [];
  const rafById = new Map<number, () => void>();
  let nextRafId = 1;
  let now = 1000;
  let computedStyleCalls = 0;
  let selection: object | null = null;

  const root = new MockElement();
  const body = new MockElement();

  const parentObj = {
    postMessage(msg: Record<string, unknown>) {
      posted.push(msg);
    },
  };

  const mockDocument = {
    readyState: "complete",
    documentElement: root,
    body,
    scrollingElement: root,
    baseURI: "https://preview.local/",
    images: [],
    activeElement: body,
    getSelection: () => selection,
    addEventListener(type: string, fn: (event: unknown) => void) {
      const list = documentListeners.get(type) ?? [];
      list.push(fn);
      documentListeners.set(type, list);
    },
  };

  const mockWindow: Record<string, unknown> = {
    parent: parentObj,
    innerHeight: 120,
    addEventListener(type: string, fn: (event: unknown) => void) {
      const list = windowListeners.get(type) ?? [];
      list.push(fn);
      windowListeners.set(type, list);
    },
  };

  class MockResizeObserver {
    constructor(cb: (entries: unknown[]) => void) {
      resizeCallbacks.push(cb);
    }
    observe(): void {}
  }

  const sandbox: Record<string, unknown> = {
    window: mockWindow,
    document: mockDocument,
    Node: MockNode,
    Element: MockElement,
    HTMLElement: MockElement,
    SVGElement: MockSVGElement,
    HTMLImageElement: class MockHTMLImageElement extends MockElement {},
    ResizeObserver: MockResizeObserver,
    WeakMap,
    Array,
    Math,
    Boolean,
    URL,
    Date: { now: () => now },
    setTimeout,
    performance: { now: () => now },
    requestAnimationFrame(cb: () => void) {
      const id = nextRafId++;
      rafQueue.push(cb);
      rafById.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id: number) {
      const cb = rafById.get(id);
      if (!cb) return;
      rafById.delete(id);
      const index = rafQueue.indexOf(cb);
      if (index >= 0) rafQueue.splice(index, 1);
    },
    getComputedStyle(el: MockElement) {
      computedStyleCalls += 1;
      return {
        overflowY: el.overflowY,
        overscrollBehaviorY: el.overscrollBehaviorY,
      };
    },
  };

  vm.runInNewContext(scriptText, sandbox);

  return {
    window: mockWindow,
    parent: parentObj,
    posted,
    root,
    body,
    windowListeners,
    documentListeners,
    resizeCallbacks,
    rafQueue,
    getNow: () => now,
    setNow: (value) => {
      now = value;
    },
    setViewportHeight: (value) => {
      mockWindow.innerHeight = value;
    },
    getComputedStyleCalls: () => computedStyleCalls,
    resetComputedStyleCalls: () => {
      computedStyleCalls = 0;
    },
    getRootHeightWrites: () => [...root.heightWrites],
    resetRootHeightWrites: () => {
      root.heightWrites.length = 0;
    },
    flushRaf: () => {
      while (rafQueue.length > 0) {
        const next = rafQueue.shift();
        if (next) {
          for (const [id, cb] of rafById) {
            if (cb === next) {
              rafById.delete(id);
              break;
            }
          }
          next();
        }
      }
    },
    dispatchWindow: (type, event) => {
      for (const fn of windowListeners.get(type) ?? []) fn(event);
    },
    dispatchDocument: (type, event) => {
      for (const fn of documentListeners.get(type) ?? []) fn(event);
    },
    triggerResize: (entry) => {
      for (const cb of resizeCallbacks) cb([entry]);
    },
    changeSelection(text, active = body) {
      mockDocument.activeElement = active;
      selection = {
        rangeCount: 1,
        isCollapsed: text === "",
        toString: () => text,
        getRangeAt: () => ({ getBoundingClientRect: () => SELECTION_RECT }),
      };
      this.dispatchDocument("selectionchange", {});
    },
    select(text, active = body) {
      this.changeSelection(text, active);
      this.flushRaf();
    },
    MockElement,
    MockSVGElement,
  };
}

function makeWheelEvent(
  target: MockElement,
  path: unknown[],
  deltaY: number,
  extra: Record<string, unknown> = {},
) {
  let prevented = false;
  let composedPathCalls = 0;
  return {
    target,
    deltaX: 0,
    deltaY,
    deltaMode: 0,
    defaultPrevented: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    composedPath() {
      composedPathCalls += 1;
      return path;
    },
    preventDefault() {
      prevented = true;
    },
    get wasPrevented() {
      return prevented;
    },
    get composedPathCalls() {
      return composedPathCalls;
    },
    ...extra,
  };
}

describe("inline-html-bridge wheel optimization", () => {
  it("caches ancestor style inspection across wheel frames and skips SVGElement ancestors", () => {
    const h = createBridgeHarness();
    const card = new h.MockElement();
    const svg = new h.MockSVGElement();
    const group = new h.MockSVGElement();
    const text = new h.MockSVGElement();
    const path = [text, group, svg, card, h.body, h.root];

    // First wheel frame inspects HTML ancestors once and skips all 3 SVG elements.
    const ev1 = makeWheelEvent(text, path, 30);
    h.dispatchWindow("wheel", ev1);
    assert.equal(ev1.wasPrevented, true);
    assert.equal(h.posted.length, 1);
    assert.equal(h.posted[0]!.method, "dokod/notifications/wheel");
    assert.equal(h.getComputedStyleCalls(), 1); // only `card`, not svg/group/text
    assert.equal(ev1.composedPathCalls, 1);

    // Next 10 wheel frames on the same target make ZERO getComputedStyle and ZERO composedPath calls.
    for (let i = 0; i < 10; i += 1) {
      h.setNow(h.getNow() + 16);
      const ev = makeWheelEvent(text, path, 24);
      h.dispatchWindow("wheel", ev);
      assert.equal(ev.wasPrevented, true);
      assert.equal(ev.composedPathCalls, 0);
    }
    assert.equal(h.getComputedStyleCalls(), 1);
    assert.equal(h.posted.length, 11);

    // Moving to a sibling element inside the same `card` reuses cached `card` style.
    const sibling = new h.MockElement();
    const siblingEv = makeWheelEvent(sibling, [sibling, card, h.body], 20);
    h.dispatchWindow("wheel", siblingEv);
    assert.equal(siblingEv.wasPrevented, true);
    assert.equal(h.getComputedStyleCalls(), 2); // only `sibling`; `card` hit styleCache
  });

  it("preserves internal scrollable containers, boundary chaining, direction reversal, and click invalidation", () => {
    const h = createBridgeHarness();
    const scroller = new h.MockElement();
    scroller.overflowY = "auto";
    scroller.clientHeight = 200;
    scroller.scrollHeight = 500;
    scroller.scrollTop = 100;
    const cell = new h.MockElement();
    const path = [cell, scroller, h.body];

    // Inner scroller can scroll down -> do NOT preventDefault, do NOT post to host.
    const evDown = makeWheelEvent(cell, path, 40);
    h.dispatchWindow("wheel", evDown);
    assert.equal(evDown.wasPrevented, false);
    assert.equal(h.posted.length, 0);
    assert.equal(h.getComputedStyleCalls(), 2); // cell + scroller

    // Inner scroller reaches bottom -> cached fast path chains to host without getComputedStyle.
    scroller.scrollTop = 300;
    h.setNow(h.getNow() + 16);
    const evAtBottom = makeWheelEvent(cell, path, 40);
    h.dispatchWindow("wheel", evAtBottom);
    assert.equal(evAtBottom.wasPrevented, true);
    assert.equal(h.posted.length, 1);
    assert.equal(h.getComputedStyleCalls(), 2);

    // Reversing direction scrolls the inner scroller up immediately on cached fast path.
    h.setNow(h.getNow() + 16);
    const evReverse = makeWheelEvent(cell, path, -40);
    h.dispatchWindow("wheel", evReverse);
    assert.equal(evReverse.wasPrevented, false);
    assert.equal(h.posted.length, 1);
    assert.equal(h.getComputedStyleCalls(), 2);

    // Click invalidates style cache so dynamically toggled overscroll-behavior: contain applies immediately.
    scroller.overscrollBehaviorY = "contain";
    h.dispatchDocument("click", { defaultPrevented: true, button: 0, composedPath: () => [] });
    const evContained = makeWheelEvent(cell, path, 40);
    h.dispatchWindow("wheel", evContained);
    assert.equal(evContained.wasPrevented, false);
    assert.equal(h.posted.length, 1);
    assert.equal(h.getComputedStyleCalls(), 4);

    // Shadow DOM host targets bypass lastWheelTarget fast-path and inspect composedPath accurately.
    const shadowHost = new h.MockElement();
    shadowHost.shadowRoot = {};
    const shadowInnerA = new h.MockElement();
    const shadowInnerScroller = new h.MockElement();
    shadowInnerScroller.overflowY = "auto";
    shadowInnerScroller.clientHeight = 100;
    shadowInnerScroller.scrollHeight = 300;
    shadowInnerScroller.scrollTop = 0;

    const shadowEv1 = makeWheelEvent(shadowHost, [shadowInnerA, shadowHost, h.body], 20);
    h.dispatchWindow("wheel", shadowEv1);
    assert.equal(shadowEv1.wasPrevented, true);
    assert.equal(h.posted.length, 2);

    const shadowEv2 = makeWheelEvent(
      shadowHost,
      [shadowInnerScroller, shadowHost, h.body],
      20,
    );
    h.dispatchWindow("wheel", shadowEv2);
    assert.equal(shadowEv2.wasPrevented, false);
    assert.equal(h.posted.length, 2);

    // Slotted light DOM targets bypass lastWheelTarget fast-path cleanly.
    const slotted = new h.MockElement();
    slotted.assignedSlot = {};
    const slotEv1 = makeWheelEvent(slotted, [slotted, h.body], 20);
    h.dispatchWindow("wheel", slotEv1);
    assert.equal(slotEv1.wasPrevented, true);
    const slotEv2 = makeWheelEvent(slotted, [slotted, scroller, h.body], 20);
    scroller.scrollTop = 100;
    h.dispatchWindow("wheel", slotEv2);
    assert.equal(slotEv2.wasPrevented, false);
  });

  it("bounds two-layer wheel cache staleness to STYLE_CACHE_TTL_MS by inheriting oldest ancestor timestamp", () => {
    const h = createBridgeHarness();
    const wrapper = new h.MockElement();
    const childA = new h.MockElement();
    const childB = new h.MockElement();

    // t = 1000: inspect childA -> wrapper cached at checkedAt = 1000.
    h.setNow(1000);
    h.dispatchWindow("wheel", makeWheelEvent(childA, [childA, wrapper, h.body], 20));
    assert.equal(h.posted.length, 1);

    // t = 1240: inspect childB -> reuses wrapper (checkedAt = 1000), so path cache inherits 1000.
    h.setNow(1240);
    wrapper.overflowY = "auto";
    wrapper.clientHeight = 100;
    wrapper.scrollHeight = 400;
    wrapper.scrollTop = 50;
    h.dispatchWindow("wheel", makeWheelEvent(childB, [childB, wrapper, h.body], 20));
    assert.equal(h.posted.length, 2); // still within 250ms of t=1000

    // t = 1260 (> 250ms after t=1000, only 20ms after t=1240): cache expires and sees updated wrapper!
    h.setNow(1260);
    const evFresh = makeWheelEvent(childB, [childB, wrapper, h.body], 20);
    h.dispatchWindow("wheel", evFresh);
    assert.equal(evFresh.wasPrevented, false);
    assert.equal(h.posted.length, 2);
  });

  it("forwards vertical wheel past non-overflowing containers that declare overscroll-behavior: contain", () => {
    const h = createBridgeHarness();
    const horizontalBox = new h.MockElement();
    horizontalBox.overflowY = "auto";
    horizontalBox.overscrollBehaviorY = "contain";
    horizontalBox.clientHeight = 240;
    horizontalBox.scrollHeight = 240; // no vertical overflow
    const card = new h.MockElement();

    const ev = makeWheelEvent(card, [card, horizontalBox, h.body], 36);
    h.dispatchWindow("wheel", ev);
    assert.equal(ev.wasPrevented, true);
    assert.equal(h.posted.length, 1);
    assert.equal(h.posted[0]!.method, "dokod/notifications/wheel");
  });
});

describe("inline-html-bridge ResizeObserver & report optimization", () => {
  it("measures height:100% pages on initial load and skips redundant reflows on matching resize/hover", () => {
    const h = createBridgeHarness();
    // Simulate a `html { height: 100% }` page: initially matches 120px iframe viewport, natural height is 640px.
    h.setViewportHeight(120);
    h.root.rectWidth = 720;
    h.root.rectHeight = 120;
    h.root.maxContentHeight = 640;

    h.triggerResize({ borderBoxSize: [{ inlineSize: 720, blockSize: 120 }] });
    h.flushRaf();
    assert.equal(h.posted.length, 1);
    assert.equal((h.posted[0]!.params as { height: number }).height, 640);
    assert.deepEqual(h.getRootHeightWrites(), ["max-content", ""]);

    // Host applies iframe height = 640 -> ResizeObserver fires with 720x640 (matches lastHeight).
    h.resetRootHeightWrites();
    h.setViewportHeight(640);
    h.root.rectHeight = 640;
    h.triggerResize({ borderBoxSize: [{ inlineSize: 720, blockSize: 640 }] });
    assert.equal(h.rafQueue.length, 0);
    assert.equal(h.getRootHeightWrites().length, 0);

    // Hover overlay triggers ResizeObserver with unchanged 720x640 -> zero rAF, zero reflow.
    h.triggerResize({ borderBoxSize: [{ inlineSize: 720, blockSize: 640 }] });
    assert.equal(h.rafQueue.length, 0);
    assert.equal(h.getRootHeightWrites().length, 0);

    // Panel width changes (720 -> 480) on height:100% page -> re-probes max-content and reports new height.
    h.root.rectWidth = 480;
    h.root.rectHeight = 640;
    h.root.maxContentHeight = 820;
    h.triggerResize({ borderBoxSize: [{ inlineSize: 480, blockSize: 640 }] });
    h.flushRaf();
    assert.equal(h.posted.length, 2);
    assert.equal((h.posted[1]!.params as { height: number }).height, 820);
    assert.deepEqual(h.getRootHeightWrites(), ["max-content", ""]);
  });

  it("avoids max-content style mutation when normal height:auto content resizes", () => {
    const h = createBridgeHarness();
    h.setViewportHeight(120);
    h.root.rectWidth = 720;
    h.root.rectHeight = 500;
    h.root.maxContentHeight = 500;

    // Initial report probes once (lastHeight === 0).
    h.triggerResize({ borderBoxSize: [{ inlineSize: 720, blockSize: 500 }] });
    h.flushRaf();
    assert.equal(h.posted.length, 1);
    assert.equal((h.posted[0]!.params as { height: number }).height, 500);

    // Host resizes iframe to 500px; normal content then expands to 760px while viewport is still 500px.
    h.resetRootHeightWrites();
    h.setViewportHeight(500);
    h.root.rectHeight = 760;
    h.root.scrollHeight = 760;
    h.root.maxContentHeight = 760;
    h.triggerResize({ borderBoxSize: [{ inlineSize: 720, blockSize: 760 }] });
    h.flushRaf();
    assert.equal(h.posted.length, 2);
    assert.equal((h.posted[1]!.params as { height: number }).height, 760);
    // Zero `root.style.height = "max-content"` mutation needed!
    assert.equal(h.getRootHeightWrites().length, 0);

    // Hidden container (0x0) never schedules report or mutates root.style.height.
    h.triggerResize({ borderBoxSize: [{ inlineSize: 0, blockSize: 0 }] });
    assert.equal(h.rafQueue.length, 0);
    assert.equal(h.getRootHeightWrites().length, 0);

    // Explicit host measure message forces re-measure and posts sizeChanged even when height is unchanged.
    h.root.rectHeight = 760;
    h.dispatchWindow("message", {
      source: h.parent,
      data: inlineHtmlMeasureMessage(),
    });
    h.flushRaf();
    assert.equal(h.posted.length, 3);
    assert.equal((h.posted[2]!.params as { height: number }).height, 760);
    assert.deepEqual(h.getRootHeightWrites(), ["max-content", ""]);
  });

  it("probes max-content when an explicit CSS root height clips taller content (scrollHeight > rect.height)", () => {
    const h = createBridgeHarness();
    h.setViewportHeight(120);
    h.root.rectWidth = 720;
    h.root.rectHeight = 600;
    h.root.scrollHeight = 600;
    h.root.maxContentHeight = 600;

    h.triggerResize({ borderBoxSize: [{ inlineSize: 720, blockSize: 600 }] });
    h.flushRaf();
    assert.equal(h.posted.length, 1);
    assert.equal((h.posted[0]!.params as { height: number }).height, 600);

    // Narrow pane triggers `@media (max-width: 500px) { html { height: 400px } }` while `main` is 600px tall.
    h.resetRootHeightWrites();
    h.setViewportHeight(600);
    h.root.rectWidth = 480;
    h.root.rectHeight = 400;
    h.root.scrollHeight = 600;
    h.root.maxContentHeight = 600;
    h.triggerResize({ borderBoxSize: [{ inlineSize: 480, blockSize: 400 }] });
    h.flushRaf();
    // Because scrollHeight (600) > rectHeight (400), max-content probe ran and avoided clipping to 400px!
    assert.deepEqual(h.getRootHeightWrites(), ["max-content", ""]);
    assert.equal(h.posted.length, 1);
  });

  it("keeps ResizeObserver dedup in untransformed box coordinates so root transform:scaleY resizes are not skipped", () => {
    const h = createBridgeHarness();
    h.setViewportHeight(120);
    // Root has `transform: scaleY(0.5)`: borderBoxSize.blockSize = 1000, getBoundingClientRect().height = 500.
    h.root.rectWidth = 720;
    h.root.rectHeight = 500;
    h.root.scrollHeight = 500;
    h.root.maxContentHeight = 500;

    h.triggerResize({ borderBoxSize: [{ inlineSize: 720, blockSize: 1000 }] });
    h.flushRaf();
    assert.equal(h.posted.length, 1);
    assert.equal((h.posted[0]!.params as { height: number }).height, 500);

    // Content shrinks by half: blockSize drops from 1000 -> 500, visual rect drops from 500 -> 250.
    h.setViewportHeight(500);
    h.root.rectHeight = 250;
    h.root.scrollHeight = 250;
    h.root.maxContentHeight = 250;
    h.triggerResize({ borderBoxSize: [{ inlineSize: 720, blockSize: 500 }] });
    h.flushRaf();
    assert.equal(h.posted.length, 2);
    assert.equal((h.posted[1]!.params as { height: number }).height, 250);
  });
});

describe("inline-html-bridge forwarded shortcuts", () => {
  it("cancels the browser action of a forwarded shortcut, including repeats, and leaves other keys alone", () => {
    const harness = createBridgeHarness();
    harness.dispatchWindow("message", {
      source: harness.parent,
      data: inlineHtmlShortcutsMessage([
        { key: "K", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
      ]),
    });
    const press = (
      key: string,
      init: { ctrlKey?: boolean; repeat?: boolean; isComposing?: boolean; keyCode?: number } = {},
    ) => {
      harness.posted.length = 0;
      let prevented = false;
      harness.dispatchWindow("keydown", {
        key,
        code: "",
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        repeat: false,
        defaultPrevented: false,
        ...init,
        preventDefault() {
          prevented = true;
        },
      });
      return { prevented, forwarded: harness.posted.length === 1 };
    };

    assert.deepEqual(press("k", { ctrlKey: true }), { prevented: true, forwarded: true });
    assert.deepEqual(press("k", { ctrlKey: true, repeat: true }), { prevented: true, forwarded: true });
    assert.deepEqual(press("Escape"), { prevented: false, forwarded: true });
    assert.deepEqual(press("k"), { prevented: false, forwarded: false });
    // Escape that closes an input method's candidates must not close the page.
    assert.deepEqual(press("Escape", { isComposing: true }), { prevented: false, forwarded: false });
    assert.deepEqual(press("Escape", { keyCode: 229 }), { prevented: false, forwarded: false });
  });
});

describe("inline-html-bridge selection", () => {
  const read = (h: BridgeHarness) => h.posted.splice(0).map(parseInlineHtmlBridgeMessage);
  const none = { kind: "selection", selection: null };

  it("reports selected text with its place, and once that it is gone", () => {
    const h = createBridgeHarness();
    h.flushRaf();
    h.posted.length = 0;

    h.select("  Revenue grew 24%  ");
    assert.deepEqual(read(h), [
      { kind: "selection", selection: { text: "Revenue grew 24%", rect: SELECTION_RECT } },
    ]);
    h.select("");
    assert.deepEqual(read(h), [none]);
    h.select("");
    assert.deepEqual(read(h), []);

    for (const leave of [
      () => h.dispatchDocument("scroll", {}),
      () => h.dispatchWindow("blur", {}),
    ]) {
      h.select("Revenue");
      read(h);
      leave();
      assert.deepEqual(read(h), [none]);
      leave();
      assert.deepEqual(read(h), []);
    }
  });

  it("keeps text the viewer is editing to the page", () => {
    const h = createBridgeHarness();
    h.flushRaf();
    h.posted.length = 0;
    const field = new h.MockElement();
    field.isTextField = true;
    const editor = new h.MockElement();
    editor.isContentEditable = true;
    h.select("draft", field);
    h.select("draft", editor);
    assert.deepEqual(read(h), []);
  });

  it("cuts a selection over the limit to one character more", () => {
    const h = createBridgeHarness();
    h.flushRaf();
    h.posted.length = 0;
    h.select("x".repeat(INLINE_HTML_MAX_SELECTION_TEXT * 2));
    const [message] = read(h);
    assert.equal(
      message?.kind === "selection" && message.selection?.text.length,
      INLINE_HTML_MAX_SELECTION_TEXT + 1,
    );
  });

  it("ignores malformed selection messages", () => {
    const rect = SELECTION_RECT;
    for (const params of [
      { rect },
      { text: "x".repeat(INLINE_HTML_MAX_SELECTION_TEXT + 2), rect },
      { text: "ok" },
      { text: "ok", rect: { ...rect, left: Number.NaN } },
      { text: "ok", rect: { ...rect, height: "20" } },
    ]) {
      assert.equal(
        parseInlineHtmlBridgeMessage({
          jsonrpc: "2.0",
          method: "dokod/notifications/selection",
          params,
        }),
        undefined,
      );
    }
  });

  const primaryMouse = (extra: Record<string, unknown> = {}) => ({
    pointerId: 1,
    isPrimary: true,
    pointerType: "mouse",
    button: 0,
    buttons: 1,
    ctrlKey: false,
    ...extra,
  });

  it("dismisses an active selection on primary pointerdown, suppresses drag updates, and reports one frame after pointerup", () => {
    const h = createBridgeHarness();
    h.flushRaf();
    h.posted.length = 0;

    // Show an initial selection (e.g. from keyboard or previous drag).
    h.select("Old quote");
    assert.deepEqual(read(h), [
      { kind: "selection", selection: { text: "Old quote", rect: SELECTION_RECT } },
    ]);

    // Primary left pointerdown immediately dismisses the old toolbar.
    h.dispatchWindow("pointerdown", primaryMouse());
    assert.deepEqual(read(h), [none]);

    // Dragging triggers multiple selectionchange events and animation frames: nothing is reported.
    h.select("Rev");
    h.select("Revenue grew");
    assert.deepEqual(read(h), []);

    // Pointerup waits one animation frame before reporting the settled selection.
    h.dispatchWindow("pointerup", primaryMouse({ buttons: 0 }));
    assert.deepEqual(read(h), []);
    h.flushRaf();
    assert.deepEqual(read(h), [
      { kind: "selection", selection: { text: "Revenue grew", rect: SELECTION_RECT } },
    ]);
  });

  it("ignores secondary/non-primary/ctrl+click pointerdown and cancels pending pointerup on rapid next pointerdown", () => {
    const h = createBridgeHarness();
    h.flushRaf();
    h.posted.length = 0;

    h.select("Revenue");
    read(h);

    // Right-click, ctrl+click, and non-primary pointerdown must not dismiss or block selection.
    h.dispatchWindow("pointerdown", primaryMouse({ button: 2, buttons: 2 }));
    h.dispatchWindow("pointerdown", primaryMouse({ ctrlKey: true }));
    h.dispatchWindow("pointerdown", primaryMouse({ isPrimary: false }));
    assert.deepEqual(read(h), []);
    h.select("Revenue 24%");
    assert.deepEqual(read(h), [
      { kind: "selection", selection: { text: "Revenue 24%", rect: SELECTION_RECT } },
    ]);

    // Pending selectionchange rAF queued before pointerdown must not leak during drag.
    h.changeSelection("Stale frame");
    h.dispatchWindow("pointerdown", primaryMouse());
    assert.deepEqual(read(h), [none]);
    h.flushRaf();
    assert.deepEqual(read(h), []);

    // Rapid second pointerdown before pointerup rAF cancels the intermediate report (double/triple-click).
    h.changeSelection("Word");
    h.dispatchWindow("pointerup", primaryMouse({ buttons: 0 }));
    h.dispatchWindow("pointerdown", primaryMouse());
    h.flushRaf();
    assert.deepEqual(read(h), []);

    h.changeSelection("Whole paragraph");
    h.dispatchWindow("pointerup", primaryMouse({ buttons: 0 }));
    h.flushRaf();
    assert.deepEqual(read(h), [
      { kind: "selection", selection: { text: "Whole paragraph", rect: SELECTION_RECT } },
    ]);
  });

  it("resets pointer selection on pointercancel, contextmenu, and blur without getting stuck", () => {
    const h = createBridgeHarness();
    h.flushRaf();
    h.posted.length = 0;

    // pointercancel resets pointerSelecting and syncs the current selection; non-primary pointercancel is ignored.
    h.dispatchWindow("pointerdown", primaryMouse());
    h.select("Dragged");
    assert.deepEqual(read(h), []);
    h.dispatchWindow("pointercancel", primaryMouse({ isPrimary: false, buttons: 0 }));
    assert.deepEqual(read(h), []);
    h.dispatchWindow("pointercancel", primaryMouse({ buttons: 0 }));
    assert.deepEqual(read(h), [
      { kind: "selection", selection: { text: "Dragged", rect: SELECTION_RECT } },
    ]);

    // contextmenu while dragging resets pointerSelecting and syncs selection.
    h.dispatchWindow("pointerdown", primaryMouse());
    assert.deepEqual(read(h), [none]);
    h.select("Context");
    assert.deepEqual(read(h), []);
    h.dispatchWindow("contextmenu", {});
    assert.deepEqual(read(h), [
      { kind: "selection", selection: { text: "Context", rect: SELECTION_RECT } },
    ]);

    // blur while dragging or with pending pointerup cancels timers, does not report selection, and unblocks later selections.
    h.dispatchWindow("pointerdown", primaryMouse());
    assert.deepEqual(read(h), [none]);
    h.changeSelection("Blurred");
    h.dispatchWindow("pointerup", primaryMouse({ buttons: 0 }));
    h.dispatchWindow("blur", {});
    h.flushRaf();
    assert.deepEqual(read(h), []);

    // Keyboard/programmatic selection after blur works normally (not stuck in pointerSelecting).
    h.select("After blur");
    assert.deepEqual(read(h), [
      { kind: "selection", selection: { text: "After blur", rect: SELECTION_RECT } },
    ]);
  });

  it("recovers when mouse is released outside the iframe without delivering pointerup", () => {
    const h = createBridgeHarness();
    h.flushRaf();
    h.posted.length = 0;

    // Leaving iframe while left button is still held (buttons === 1) must NOT prematurely report.
    h.dispatchWindow("pointerdown", primaryMouse());
    h.select("Still dragging");
    h.dispatchDocument("pointerleave", primaryMouse({ buttons: 1 }));
    h.dispatchWindow("pointermove", primaryMouse({ buttons: 1 }));
    h.flushRaf();
    assert.deepEqual(read(h), []);

    // Pointerleave with buttons === 0 recovers and syncs the selection.
    h.dispatchDocument("pointerleave", primaryMouse({ buttons: 0 }));
    assert.deepEqual(read(h), [
      { kind: "selection", selection: { text: "Still dragging", rect: SELECTION_RECT } },
    ]);

    // Moving mouse back into iframe with buttons === 0 also recovers if pointerleave happened while still held.
    h.dispatchWindow("pointerdown", primaryMouse());
    assert.deepEqual(read(h), [none]);
    h.select("Released outside");
    h.dispatchDocument("pointerleave", primaryMouse({ buttons: 1 }));
    assert.deepEqual(read(h), []);
    h.dispatchWindow("pointermove", primaryMouse({ buttons: 0 }));
    assert.deepEqual(read(h), [
      { kind: "selection", selection: { text: "Released outside", rect: SELECTION_RECT } },
    ]);

    // Host fallback pointer-up notification also ends pointerSelecting after one frame.
    h.dispatchWindow("pointerdown", primaryMouse());
    assert.deepEqual(read(h), [none]);
    h.select("Host pointerup");
    assert.deepEqual(read(h), []);
    h.dispatchWindow("message", {
      source: h.parent,
      data: inlineHtmlPointerUpMessage(),
    });
    assert.deepEqual(read(h), []);
    h.flushRaf();
    assert.deepEqual(read(h), [
      { kind: "selection", selection: { text: "Host pointerup", rect: SELECTION_RECT } },
    ]);
  });

  it("cancels pending pointerup reporting when scroll occurs before the next frame, without breaking active drag", () => {
    const h = createBridgeHarness();
    h.flushRaf();
    h.posted.length = 0;

    // Scrolling while still holding the button keeps drag suppression active until release.
    h.dispatchWindow("pointerdown", primaryMouse());
    h.select("Auto-scroll drag");
    h.dispatchDocument("scroll", {});
    h.select("Auto-scroll drag more");
    assert.deepEqual(read(h), []);

    // Scrolling AFTER pointerup but BEFORE pointerUpRaf cancels the pending report and clears pointerSelecting.
    h.dispatchWindow("pointerup", primaryMouse({ buttons: 0 }));
    h.dispatchDocument("scroll", {});
    h.flushRaf();
    assert.deepEqual(read(h), []);

    // Subsequent keyboard/programmatic selection works normally (not stuck in pointerSelecting).
    h.select("After post-release scroll");
    assert.deepEqual(read(h), [
      { kind: "selection", selection: { text: "After post-release scroll", rect: SELECTION_RECT } },
    ]);
  });

  it("ignores end events from a different pointer or stale host pointer-up from an earlier gesture", () => {
    const h = createBridgeHarness();
    h.flushRaf();
    h.posted.length = 0;

    // Active mouse drag (pointerId 1) must ignore a primary touch pointerup/pointercancel (pointerId 2).
    h.setNow(2000);
    h.dispatchWindow("pointerdown", primaryMouse({ pointerId: 1 }));
    h.select("Mouse drag");
    h.dispatchWindow("pointerup", { pointerId: 2, isPrimary: true, pointerType: "touch", button: 0, buttons: 0 });
    h.dispatchWindow("pointercancel", { pointerId: 2, isPrimary: true, pointerType: "touch", button: 0, buttons: 0 });
    h.dispatchWindow("pointermove", primaryMouse({ pointerId: 2, buttons: 0 }));
    h.flushRaf();
    assert.deepEqual(read(h), []);

    // Stale host pointer-up from before the current pointerdown (or mismatched pointerType) is ignored.
    h.dispatchWindow("message", {
      source: h.parent,
      data: inlineHtmlPointerUpMessage({ at: 1990, pointerType: "mouse" }),
    });
    h.dispatchWindow("message", {
      source: h.parent,
      data: inlineHtmlPointerUpMessage({ at: 2010, pointerType: "touch" }),
    });
    h.flushRaf();
    assert.deepEqual(read(h), []);

    // Matching host pointer-up at/after pointerdown finishes the drag cleanly.
    h.dispatchWindow("message", {
      source: h.parent,
      data: inlineHtmlPointerUpMessage({ at: 2010, pointerType: "mouse" }),
    });
    h.flushRaf();
    assert.deepEqual(read(h), [
      { kind: "selection", selection: { text: "Mouse drag", rect: SELECTION_RECT } },
    ]);
  });
});

describe("inline-html-bridge host context", () => {
  it("marks the page with the theme and backdrop the host sends and ignores unknown values", () => {
    const harness = createBridgeHarness();
    const send = (params: Record<string, unknown>) =>
      harness.dispatchWindow("message", {
        source: harness.parent,
        data: { jsonrpc: "2.0", method: "ui/notifications/host-context-changed", params },
      });

    send(inlineHtmlHostContextMessage({ theme: "dark", backdrop: "bubble" }).params);
    assert.equal(harness.root.getAttribute("data-theme"), "dark");
    assert.equal(harness.root.getAttribute("data-dokod-backdrop"), "bubble");

    send({ theme: "sepia", backdrop: "glass" });
    assert.equal(harness.root.getAttribute("data-theme"), "dark");
    assert.equal(harness.root.getAttribute("data-dokod-backdrop"), "bubble");

    send(inlineHtmlHostContextMessage({ theme: "light", backdrop: "card" }).params);
    assert.equal(harness.root.getAttribute("data-theme"), "light");
    assert.equal(harness.root.getAttribute("data-dokod-backdrop"), "card");
  });
});

describe("inline-html-bridge reply", () => {
  const read = (h: BridgeHarness) => h.posted.splice(0).map(parseInlineHtmlBridgeMessage);
  const ready = () => {
    const h = createBridgeHarness();
    h.flushRaf();
    h.posted.length = 0;
    const dokod = h.window.dokod as { reply(payload?: unknown): Promise<unknown> };
    return { h, dokod };
  };

  it("resolves each window.dokod.reply() with the host's result for that request", async () => {
    const { h, dokod } = ready();
    assert.equal(Object.isFrozen(dokod), true);

    const prefilled = dokod.reply({ text: "  采用方案 B  " });
    const sent = dokod.reply({ mode: "send", text: "会议安排：周四下午" });
    const [first, second] = read(h);
    assert.ok(first?.kind === "reply" && second?.kind === "reply");
    assert.deepEqual(first.reply, { mode: "prefill", text: "采用方案 B" });
    assert.deepEqual(second.reply, { mode: "send", text: "会议安排：周四下午" });

    const failure = { ok: false, reason: "failed", message: "没有发出去" } as const;
    const deliver = (data: unknown, source: unknown = h.parent) =>
      h.dispatchWindow("message", { source, data });
    // Only the host may settle a request.
    deliver(inlineHtmlReplyResultMessage(second.id, { ok: true }), {});
    deliver(inlineHtmlReplyResultMessage(second.id, failure));
    deliver(inlineHtmlReplyResultMessage(first.id, { ok: true }));
    assert.deepEqual(await sent, failure);
    assert.deepEqual(await prefilled, { ok: true });
  });

  it("tells the host why a request cannot be a reply", () => {
    const { h, dokod } = ready();
    const refusal = (payload: unknown) => {
      void dokod.reply(payload);
      const [message] = read(h);
      return message?.kind === "reply-refused" ? message.reason : message?.kind;
    };
    for (const payload of [
      undefined,
      null,
      [],
      {},
      { text: "   " },
      { text: 42 },
      { text: "ok\u0000bad" },
      { text: "ok", mode: "delete" },
    ]) {
      assert.equal(refusal(payload), "invalid");
    }
    assert.equal(refusal({ text: "x".repeat(INLINE_HTML_MAX_REPLY_TEXT) }), "reply");
    assert.equal(refusal({ text: "x".repeat(INLINE_HTML_MAX_REPLY_TEXT + 1) }), "too_long");
    assert.equal(refusal({ mode: "send", text: " /clear" }), "command");
    assert.equal(refusal({ text: "/clear" }), "command");
  });

  it("handles [data-dokod-reply] clicks and ignores untrusted, modified, or disabled ones", () => {
    const { h } = ready();
    const btn = new h.MockElement();
    btn.setAttribute("data-dokod-reply", "采用方案 A");
    btn.setAttribute("data-dokod-reply-mode", "send");
    btn.closestMatch["[data-dokod-reply]"] = btn;

    const click = (extra: Record<string, unknown> = {}) =>
      h.dispatchDocument("click", {
        defaultPrevented: false,
        button: 0,
        isTrusted: true,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        composedPath: () => [btn],
        ...extra,
      });
    const replies = () =>
      read(h).map((message) => (message?.kind === "reply" ? message.reply : message));

    click({ isTrusted: false });
    click({ metaKey: true });
    click({ ctrlKey: true });
    btn.disabled = true;
    click();
    btn.disabled = false;
    btn.setAttribute("aria-disabled", "true");
    click();
    btn.attributes.delete("aria-disabled");
    assert.deepEqual(replies(), []);

    click();
    assert.deepEqual(replies(), [{ mode: "send", text: "采用方案 A" }]);

    // Without a mode the text goes to the composer.
    btn.attributes.delete("data-dokod-reply-mode");
    click();
    assert.deepEqual(replies(), [{ mode: "prefill", text: "采用方案 A" }]);
  });
});
