import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { DokodTranscriptMessage } from "../../../shared/chat/conversation.ts";
import type { UnseenChoiceChannelReply } from "../domain/unseenChoices.ts";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) {
      return { url: "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(){return '';}", shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/motion") {
      return { url: "data:text/javascript,export const prefersReducedMotion = () => true;", shortCircuit: true };
    }
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const url = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { useUnseenChoices } = await import("./useUnseenChoices.ts");
const { noteReaderScroll } = await import("../../../shared/chat/useUnreadAssistantReplyShimmer.ts");
const { setLocalReadCacheAccount } = await import("../../../shared/localReadCache.ts");
const { threadReadHighWaterStore } = await import("../../../shared/chat/threadReadPosition.ts");
const { UNREAD_SHIMMER_DWELL_MS } = await import("../../../shared/chat/unreadAssistantReplyState.ts");

const reply = (ordinal: number) =>
  ({
    id: `r${ordinal}`,
    runId: `run-${ordinal}`,
    role: "assistant",
    kind: "text",
    ordinal,
    createdAtUnixMs: String(ordinal * 1_000),
    displayText: `Reply ${ordinal}`,
  }) as unknown as DokodTranscriptMessage;

interface HarnessOptions {
  readonly top?: number;
  readonly choicesLeft?: number;
  readonly choicesWidth?: number;
  readonly dockHeight?: number;
  readonly seedRead?: number | null;
  readonly initialMessages?: readonly DokodTranscriptMessage[];
  readonly initialRawMessages?: readonly DokodTranscriptMessage[];
  readonly initialChannelReplies?: readonly UnseenChoiceChannelReply[];
  readonly initialOpenChoiceIds?: readonly string[];
  readonly initialBaselineReady?: boolean;
  readonly initialVisible?: boolean;
  readonly mountViewportInitially?: boolean;
}

/** Deterministic DOM + clock harness for useUnseenChoices (no real sleeps). */
function mountChoices(t: TestContext, options: HarnessOptions = {}) {
  const { window } = new JSDOM(
    "<div id='root'></div><div id='pane'><div id='viewport'><div id='choices'></div></div><div class='chat-floating-bottom'><div class='chat-floating-nav'></div></div><div class='chat-dock'></div></div>",
    { pretendToBeVisual: true },
  );
  const { document } = window;
  let choicesTop = options.top ?? 900;
  const choicesLeft = options.choicesLeft ?? 0;
  const choicesWidth = options.choicesWidth ?? 400;
  let dockHeight = options.dockHeight ?? 0;
  let focused = true;
  Object.defineProperty(document, "hidden", { get: () => false });
  document.hasFocus = () => focused;
  const box = (y: number, height: number, x = 0, width = 400) => ({
    top: y,
    bottom: y + height,
    left: x,
    right: x + width,
    width,
    height,
    x,
    y,
  });
  const pane = document.getElementById("pane")!;
  const viewport = document.getElementById("viewport")!;
  const choices = document.getElementById("choices")!;
  const floatingBottom = document.querySelector<HTMLElement>(".chat-floating-bottom")!;
  const floatingNav = document.querySelector<HTMLElement>(".chat-floating-nav")!;
  const dock = document.querySelector<HTMLElement>(".chat-dock")!;
  viewport.getBoundingClientRect = () => box(0, 600) as DOMRect;
  choices.getBoundingClientRect = () => box(choicesTop, 40, choicesLeft, choicesWidth) as DOMRect;
  Object.defineProperty(dock, "offsetHeight", { get: () => dockHeight });
  dock.getBoundingClientRect = () => box(600 - dockHeight, dockHeight) as DOMRect;

  let now = 0;
  let nextId = 1;
  const rafs = new Map<number, () => void>();
  const timers = new Map<number, { readonly at: number; readonly fn: () => void }>();
  const ioCallbacks = new Set<() => void>();
  const roCallbacks = new Map<Element, Set<() => void>>();

  const origRaf = window.requestAnimationFrame;
  const origCancelRaf = window.cancelAnimationFrame;
  const origSetTimeout = window.setTimeout;
  const origClearTimeout = window.clearTimeout;
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    const id = nextId++;
    rafs.set(id, () => cb(now));
    return id;
  }) as typeof window.requestAnimationFrame;
  window.cancelAnimationFrame = ((id: number) => {
    rafs.delete(id);
  }) as typeof window.cancelAnimationFrame;
  window.setTimeout = ((fn: () => void, ms = 0) => {
    const id = nextId++;
    timers.set(id, { at: now + ms, fn });
    return id;
  }) as unknown as typeof window.setTimeout;
  window.clearTimeout = ((id: number) => {
    timers.delete(id);
  }) as typeof window.clearTimeout;

  class MockIntersectionObserver {
    private readonly targets = new Set<Element>();
    private readonly fire: () => void;
    constructor(callback: (entries: unknown[]) => void) {
      this.fire = () => {
        const isIntersecting = choicesTop + 40 > 0 && choicesTop < 600;
        if (this.targets.size) callback([...this.targets].map((target) => ({ target, isIntersecting })));
      };
      ioCallbacks.add(this.fire);
    }
    observe(target: Element) {
      this.targets.add(target);
    }
    unobserve(target: Element) {
      this.targets.delete(target);
    }
    disconnect() {
      this.targets.clear();
      ioCallbacks.delete(this.fire);
    }
  }

  class MockResizeObserver {
    private readonly targets = new Set<Element>();
    private readonly cb: () => void;
    constructor(cb: () => void) {
      this.cb = cb;
    }
    observe(target: Element) {
      this.targets.add(target);
      let set = roCallbacks.get(target);
      if (!set) {
        set = new Set();
        roCallbacks.set(target, set);
      }
      set.add(this.cb);
    }
    unobserve(target: Element) {
      this.targets.delete(target);
      roCallbacks.get(target)?.delete(this.cb);
    }
    disconnect() {
      for (const target of this.targets) roCallbacks.get(target)?.delete(this.cb);
      this.targets.clear();
    }
  }

  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    IntersectionObserver: globalThis.IntersectionObserver,
    ResizeObserver: globalThis.ResizeObserver,
    MutationObserver: globalThis.MutationObserver,
  };
  Object.assign(globalThis, {
    window,
    document,
    IntersectionObserver: MockIntersectionObserver,
    ResizeObserver: MockResizeObserver,
    MutationObserver: window.MutationObserver,
  });

  setLocalReadCacheAccount("account");
  threadReadHighWaterStore.resetMemory();
  if (options.seedRead !== null) {
    threadReadHighWaterStore.seedIfMissing("thread", options.seedRead ?? 1);
  }

  let messages: readonly DokodTranscriptMessage[] = options.initialMessages ?? [reply(1), reply(2)];
  let rawMessages: readonly DokodTranscriptMessage[] | undefined = options.initialRawMessages;
  let channelReplies: readonly UnseenChoiceChannelReply[] = options.initialChannelReplies ?? [];
  let openChoiceIds: readonly string[] = options.initialOpenChoiceIds ?? ["r2"];
  let baselineReady = options.initialBaselineReady ?? true;
  let visible = options.initialVisible ?? true;
  let followingTail = false;
  const viewportRef: { current: HTMLElement | null } = {
    current: options.mountViewportInitially === false ? null : viewport,
  };

  let view!: ReturnType<typeof useUnseenChoices>;
  function Conversation() {
    view = useUnseenChoices({
      threadId: "thread",
      baselineReady,
      visible,
      openChoiceIds,
      messages,
      rawMessages,
      channelReplies,
      viewportRef,
      isFollowingTail: () => followingTail,
    });
    return null;
  }

  const root = createRoot(document.getElementById("root")!);
  const render = () => flushSync(() => root.render(createElement(Conversation)));
  const flushFrames = () => {
    for (let guard = 0; guard < 10 && rafs.size > 0; guard += 1) {
      const batch = [...rafs.entries()];
      rafs.clear();
      for (const [, fn] of batch) flushSync(fn);
    }
  };
  const advance = (ms: number) => {
    const targetTime = now + ms;
    while (true) {
      flushFrames();
      let earliestId: number | null = null;
      let earliestAt = Infinity;
      for (const [id, entry] of timers) {
        if (entry.at <= targetTime && entry.at < earliestAt) {
          earliestAt = entry.at;
          earliestId = id;
        }
      }
      if (earliestId === null) break;
      const entry = timers.get(earliestId)!;
      timers.delete(earliestId);
      now = entry.at;
      flushSync(entry.fn);
    }
    now = targetTime;
    flushFrames();
  };

  render();
  flushFrames();

  t.after(async () => {
    flushSync(() => root.unmount());
    window.requestAnimationFrame = origRaf;
    window.cancelAnimationFrame = origCancelRaf;
    window.setTimeout = origSetTimeout;
    window.clearTimeout = origClearTimeout;
    await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 10));
    window.close();
    setLocalReadCacheAccount("");
    Object.assign(globalThis, previous);
  });

  const scrollTo = (y: number, ms = UNREAD_SHIMMER_DWELL_MS + 10) => {
    choicesTop = y;
    viewport.dispatchEvent(new window.Event("scroll"));
    for (const fire of [...ioCallbacks]) fire();
    advance(ms);
  };
  return {
    pane,
    viewport,
    choices,
    floatingBottom,
    floatingNav,
    setAnchorRow: (messageId: string, y = 100) => {
      for (const existing of [...viewport.querySelectorAll("[data-chat-message]")]) existing.remove();
      const row = document.createElement("div");
      row.setAttribute("data-chat-message", messageId);
      row.getBoundingClientRect = () => box(y, 80) as DOMRect;
      viewport.appendChild(row);
    },
    setFloatingPill: (rect: { top: number; height: number; left: number; width: number } | null) => {
      floatingNav.innerHTML = "";
      if (rect) {
        const btn = document.createElement("button");
        btn.getBoundingClientRect = () => box(rect.top, rect.height, rect.left, rect.width) as DOMRect;
        floatingNav.appendChild(btn);
      }
      for (const cb of [...(roCallbacks.get(floatingBottom) ?? [])]) cb();
      flushFrames();
    },
    show: (id = "r2") => {
      const cleanup = view.observe(id, choices);
      flushFrames();
      return cleanup;
    },
    markSeen: (id: string) => {
      flushSync(() => view.markSeen(id));
      flushFrames();
    },
    offScreen: () => view.offScreen,
    offScreenIds: () => view.offScreen.map((item) => item.id),
    pointedTo: (id = "r2") => view.offScreen.some((item) => item.id === id),
    sideOf: (id = "r2") => view.offScreen.find((item) => item.id === id)?.side,
    followTail: (next = true) => {
      followingTail = next;
    },
    setProps: (patch: {
      messages?: readonly DokodTranscriptMessage[];
      channelReplies?: readonly UnseenChoiceChannelReply[];
      openChoiceIds?: readonly string[];
      baselineReady?: boolean;
      visible?: boolean;
    }) => {
      if (patch.messages !== undefined) messages = patch.messages;
      if (patch.channelReplies !== undefined) channelReplies = patch.channelReplies;
      if (patch.openChoiceIds !== undefined) openChoiceIds = patch.openChoiceIds;
      if (patch.baselineReady !== undefined) baselineReady = patch.baselineReady;
      if (patch.visible !== undefined) visible = patch.visible;
      render();
      flushFrames();
    },
    attachViewport: () => {
      viewportRef.current = viewport;
      render();
      flushFrames();
    },
    scrollTo,
    readerScrollTo: (y: number) => {
      noteReaderScroll(viewport);
      scrollTo(y);
    },
    resizeDock: (height: number) => {
      dockHeight = height;
      for (const cb of [...(roCallbacks.get(dock) ?? [])]) cb();
      flushFrames();
    },
    focus: (next: boolean, ms = UNREAD_SHIMMER_DWELL_MS + 10) => {
      focused = next;
      window.dispatchEvent(new window.Event(next ? "focus" : "blur"));
      advance(ms);
    },
    setFocusedSilently: (next: boolean) => {
      focused = next;
    },
    triggerFocusIn: (ms = UNREAD_SHIMMER_DWELL_MS + 10) => {
      document.dispatchEvent(new window.Event("focusin", { bubbles: true }));
      advance(ms);
    },
    advance,
    flushFrames,
  };
}

it("points to choices off screen until they have stayed on screen", (t) => {
  const view = mountChoices(t, { top: 900 });
  view.show();
  view.advance(UNREAD_SHIMMER_DWELL_MS + 10);
  assert.equal(view.sideOf(), "below", "below the fold");
  view.scrollTo(300);
  assert.equal(view.pointedTo(), false, "in front of the reader");
  view.scrollTo(-200);
  assert.equal(view.pointedTo(), false, "already seen");
});

it("points to choices that went by while the reader was in another window", (t) => {
  const view = mountChoices(t, { top: 300 });
  view.focus(false);
  view.show();
  view.advance(UNREAD_SHIMMER_DWELL_MS + 10);
  assert.equal(view.pointedTo(), false, "still on screen");
  view.scrollTo(-200);
  assert.equal(view.sideOf(), "above");
  view.focus(true);
  assert.equal(view.sideOf(), "above", "coming back does not count as seeing them");
});

it("counts choices as seen when the reader scrolls them into view without focusing the window", (t) => {
  const view = mountChoices(t, { top: 900 });
  view.focus(false);
  view.show();
  view.scrollTo(300);
  view.scrollTo(-200);
  assert.equal(view.sideOf(), "above", "the page scrolling by itself is not the reader looking");
  view.readerScrollTo(300);
  view.readerScrollTo(-200);
  assert.equal(view.pointedTo(), false, "already seen");
});

it("points to choices whose row is not rendered", (t) => {
  const view = mountChoices(t, { top: 300 });
  view.advance(UNREAD_SHIMMER_DWELL_MS + 10);
  assert.equal(view.pointedTo(), true);
});

it("does not point to choices about to scroll in while following the end", (t) => {
  const view = mountChoices(t, { top: 620 });
  view.followTail();
  view.show();
  view.advance(UNREAD_SHIMMER_DWELL_MS + 10);
  assert.equal(view.pointedTo(), false);
  view.scrollTo(-200);
  assert.equal(view.sideOf(), "above", "pushed past the top unseen");
});

it("updates count when the composer dock grows over choices without scrolling", (t) => {
  const view = mountChoices(t, { top: 520, dockHeight: 0 });
  view.show();
  view.advance(UNREAD_SHIMMER_DWELL_MS - 40);
  assert.equal(view.pointedTo(), false);
  view.resizeDock(120);
  assert.equal(view.sideOf(), "below", "occluded by composer without scroll");
  view.advance(UNREAD_SHIMMER_DWELL_MS + 20);
  assert.equal(view.sideOf(), "below", "dwell was cancelled on occlusion");
});

it("binds scroll listeners when the viewport mounts after the initial effect", (t) => {
  const view = mountChoices(t, { top: 900, mountViewportInitially: false });
  view.attachViewport();
  view.show();
  assert.equal(view.pointedTo(), true);
  view.scrollTo(300);
  assert.equal(view.pointedTo(), false, "scroll listener bound after late viewport mount");
  view.scrollTo(-200);
  assert.equal(view.pointedTo(), false, "marked seen after dwelling");
});

it("establishes baseline on empty threads once authoritative, and tracks first arriving choices", (t) => {
  const view = mountChoices(t, {
    top: 900,
    seedRead: null,
    initialMessages: [],
    initialOpenChoiceIds: [],
    initialBaselineReady: false,
  });
  view.setProps({ messages: [reply(1)], openChoiceIds: ["r1"], baselineReady: false });
  assert.deepEqual(view.offScreenIds(), []);
  view.setProps({ messages: [], openChoiceIds: [], baselineReady: true });
  view.setProps({
    messages: [reply(1)],
    channelReplies: [{ id: "channel-reply:c1", rawId: "c1", runId: "run-1", createdAtMs: 1_001 }],
    openChoiceIds: ["r1", "channel-reply:c1"],
  });
  assert.deepEqual(view.offScreenIds(), ["r1", "channel-reply:c1"]);
});

it("cancels an in-flight dwell when a short programmatic reveal runs mid-dwell and rechecks when it ends", async (t) => {
  const view = mountChoices(t, { top: 300 });
  view.show();
  view.advance(UNREAD_SHIMMER_DWELL_MS - 40);
  view.viewport.dataset.chatProgrammaticGlide = "true";
  await Promise.resolve();
  view.flushFrames();
  delete view.viewport.dataset.chatProgrammaticGlide;
  await Promise.resolve();
  view.flushFrames();
  view.advance(60);
  view.scrollTo(-200, 0);
  assert.equal(view.sideOf(), "above", "short jump mid-dwell reset dwell instead of committing old timer");
});

it("removes choices immediately when marked seen on click", (t) => {
  const view = mountChoices(t, { top: 900 });
  view.show();
  assert.equal(view.pointedTo(), true);
  view.markSeen("r2");
  assert.equal(view.pointedTo(), false);
});

it("reacts to ancestor inert attribute changes without requiring a scroll", async (t) => {
  const view = mountChoices(t, { top: 300 });
  view.pane.setAttribute("inert", "");
  view.show();
  view.advance(UNREAD_SHIMMER_DWELL_MS + 40);
  assert.equal(view.pointedTo(), false, "visible on screen while inert, not yet seen");

  view.pane.removeAttribute("inert");
  await Promise.resolve();
  view.advance(UNREAD_SHIMMER_DWELL_MS + 40);

  view.scrollTo(-200, 0);
  assert.equal(view.pointedTo(), false, "marked seen once inert cleared and dwell elapsed");
});

it("resumes dwell on focusin when returning from a same-page iframe without a window focus event", (t) => {
  const view = mountChoices(t, { top: 300 });
  view.focus(false);
  view.show();
  view.advance(UNREAD_SHIMMER_DWELL_MS + 40);
  view.setFocusedSilently(true);
  view.triggerFocusIn(UNREAD_SHIMMER_DWELL_MS + 40);
  view.scrollTo(-200, 0);
  assert.equal(view.pointedTo(), false, "focusin restarted dwell and marked choices seen");
});

it("does not freeze first-visit baseline while a kept-alive pane is hidden", (t) => {
  const view = mountChoices(t, {
    top: 900,
    seedRead: null,
    initialMessages: [reply(1)],
    initialOpenChoiceIds: ["r1"],
    initialBaselineReady: true,
    initialVisible: false,
  });
  // While hidden, new choices arrive; once revealed on a first visit, already-loaded items are the opening baseline.
  view.setProps({ messages: [reply(1), reply(2)], openChoiceIds: ["r1", "r2"], visible: true });
  assert.deepEqual(view.offScreenIds(), []);
  view.setProps({ messages: [reply(1), reply(2), reply(3)], openChoiceIds: ["r1", "r2", "r3"] });
  assert.deepEqual(view.offScreenIds(), ["r3"]);
});

it("treats choices covered by an overlapping floating nav pill as occluded, but ignores non-overlapping pills", (t) => {
  // Choices sit on left 0..200 at y 525..565; dock is at 560..600 (40px).
  // Without pills: 35px visible (87.5% >= 35%). With overlapping pill at 524..552: only 0px above pill -> occluded.
  const view = mountChoices(t, { top: 525, choicesLeft: 0, choicesWidth: 200, dockHeight: 40 });
  view.setFloatingPill({ top: 524, height: 28, left: 100, width: 140 });
  view.show();
  view.advance(UNREAD_SHIMMER_DWELL_MS + 40);
  assert.equal(view.sideOf(), "below", "overlapping pill prevents false dwell and flags choices as below");

  // Move pill to the right (220..360) so it no longer overlaps choices horizontally (0..200).
  view.setFloatingPill({ top: 524, height: 28, left: 220, width: 140 });
  view.advance(UNREAD_SHIMMER_DWELL_MS + 40);
  view.scrollTo(-200, 0);
  assert.equal(view.pointedTo(), false, "non-overlapping right-aligned pill does not block dwell");
});

it("suppresses unrendered tail choices while following the end, while still pointing above for unrendered earlier choices and channel-reply anchors", (t) => {
  const view = mountChoices(t, {
    top: 900,
    seedRead: 1,
    initialMessages: [reply(1), reply(2), reply(3), reply(4)],
    initialChannelReplies: [{ id: "channel-reply:c3", rawId: "c3", runId: "run-3", createdAtMs: 3_500 }],
    initialOpenChoiceIds: ["r2", "r4"],
  });
  view.setAnchorRow("r3");
  view.followTail(true);
  view.viewport.dispatchEvent(new globalThis.window.Event("scroll"));
  view.flushFrames();
  // r2 is above anchor r3 -> still points above; r4 is below anchor r3 while following tail -> suppressed (never flipped to above).
  assert.deepEqual(view.offScreen(), [{ id: "r2", side: "above" }]);

  // Detached with a channel-reply scroll anchor between r3 and r4: r2 is above, r4 is below.
  view.followTail(false);
  view.setAnchorRow("channel-reply:c3");
  view.viewport.dispatchEvent(new globalThis.window.Event("scroll"));
  view.flushFrames();
  assert.deepEqual(view.offScreen(), [
    { id: "r2", side: "above" },
    { id: "r4", side: "below" },
  ]);
});
