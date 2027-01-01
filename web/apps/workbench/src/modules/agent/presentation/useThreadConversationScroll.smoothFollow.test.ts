import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [
        `${base.href}.tsx`,
        `${base.href}.ts`,
        `${base.href}/index.tsx`,
        `${base.href}/index.ts`,
      ]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const parsed = new URL(url);
      if (
        parsed.pathname.endsWith(".css") ||
        parsed.pathname.endsWith(".svg") ||
        parsed.pathname.endsWith(".png") ||
        parsed.pathname.endsWith(".webp")
      ) {
        return {
          format: "module",
          source: "export default '';",
          shortCircuit: true,
        };
      }
      if (
        (parsed.pathname.endsWith(".tsx") || parsed.pathname.endsWith(".ts")) &&
        !parsed.pathname.includes("/node_modules/")
      ) {
        const filePath = fileURLToPath(parsed);
        const source = readFileSync(filePath, "utf8");
        const transformed = esbuild.transformSync(source, {
          loader: parsed.pathname.endsWith(".tsx") ? "tsx" : "ts",
          jsx: "automatic",
          format: "esm",
          sourcefile: filePath,
          target: "es2022",
          define: { "import.meta.glob": "Object" },
        });
        return {
          format: "module",
          source: transformed.code,
          shortCircuit: true,
        };
      }
    }
    return nextLoad(url, context);
  },
});

const React = (await import("react")).default;
const { createRoot } = await import("react-dom/client");
const { flushSync } = await import("react-dom");
const {
  createConversationScrollHost,
  useThreadConversationScroll,
} = await import("./useThreadConversationScroll.ts");
const { threadScrollStore } = await import("../../../shared/chat/threadScrollStorage.ts");
const { threadReadHighWaterStore } = await import("../../../shared/chat/threadReadPosition.ts");
const { createThreadUnreadAssistantReplyTracker } = await import("../../../shared/chat/unreadAssistantReplyState.ts");
const { isReaderAtConversation, useUnreadAssistantReplyShimmer } = await import(
  "../../../shared/chat/useUnreadAssistantReplyShimmer.ts"
);
const {
  clearLocalReadCache,
  setLocalReadCacheAccount,
} = await import("../../../shared/localReadCache.ts");

interface FakeResizeObserverRecord {
  readonly callback: ResizeObserverCallback;
  readonly targets: Set<Element>;
}

interface SmoothDomHarness {
  readonly dom: InstanceType<typeof JSDOM>;
  readonly rafQueue: Map<number, FrameRequestCallback>;
  readonly resizeObservers: FakeResizeObserverRecord[];
  setReducedMotion(reduced: boolean): void;
  stepFrame(dtMs?: number): number;
  flushAllFrames(maxFrames?: number, dtMs?: number): number;
  fireResize(
    entries: Array<{
      target: Element;
      height: number;
      width?: number;
      borderBoxHeight?: number;
      borderBoxWidth?: number;
    }>,
  ): void;
}

async function withSmoothDomEnv<T>(
  run: (env: SmoothDomHarness) => Promise<T> | T,
): Promise<T> {
  const dom = new JSDOM("<!doctype html><html><body><main></main></body></html>", {
    url: "https://dokod.local/",
    pretendToBeVisual: true,
  });
  const keys = [
    "window",
    "document",
    "HTMLElement",
    "Element",
    "Node",
    "MutationObserver",
    "ResizeObserver",
    "CSS",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "sessionStorage",
    "IS_REACT_ACT_ENVIRONMENT",
  ] as const;
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const key of keys) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }

  let reducedMotion = false;
  let nextRafId = 1;
  let frameTimeMs = 1000;
  const rafQueue = new Map<number, FrameRequestCallback>();
  const activeTimers = new Set<ReturnType<typeof setTimeout>>();
  const resizeObservers: FakeResizeObserverRecord[] = [];

  class FakeResizeObserver {
    private readonly record: FakeResizeObserverRecord;
    constructor(callback: ResizeObserverCallback) {
      this.record = { callback, targets: new Set() };
      resizeObservers.push(this.record);
    }
    observe(target: Element) {
      this.record.targets.add(target);
    }
    unobserve(target: Element) {
      this.record.targets.delete(target);
    }
    disconnect() {
      this.record.targets.clear();
    }
  }

  const win = dom.window as unknown as Window & Record<string, unknown>;
  win.matchMedia = ((query: string) => ({
    matches: query.includes("prefers-reduced-motion") ? reducedMotion : false,
  })) as typeof window.matchMedia;
  win.requestAnimationFrame = (cb: FrameRequestCallback) => {
    const id = nextRafId++;
    rafQueue.set(id, cb);
    return id;
  };
  win.cancelAnimationFrame = (id: number) => {
    rafQueue.delete(id);
  };
  win.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    const id = setTimeout(() => {
      activeTimers.delete(id);
      fn(...args);
    }, ms);
    activeTimers.add(id);
    return id as unknown as number;
  }) as unknown as typeof window.setTimeout;
  win.clearTimeout = ((id?: number) => {
    if (id !== undefined) {
      activeTimers.delete(id as unknown as ReturnType<typeof setTimeout>);
      clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
    }
  }) as unknown as typeof window.clearTimeout;
  Object.defineProperty(win, "devicePixelRatio", { value: 1, configurable: true });

  Object.defineProperty(globalThis, "window", { value: win, configurable: true, writable: true });
  Object.defineProperty(globalThis, "document", { value: dom.window.document, configurable: true, writable: true });
  Object.defineProperty(globalThis, "HTMLElement", { value: dom.window.HTMLElement, configurable: true, writable: true });
  Object.defineProperty(globalThis, "Element", { value: dom.window.Element, configurable: true, writable: true });
  Object.defineProperty(globalThis, "Node", { value: dom.window.Node, configurable: true, writable: true });
  Object.defineProperty(globalThis, "MutationObserver", { value: dom.window.MutationObserver, configurable: true, writable: true });
  Object.defineProperty(globalThis, "ResizeObserver", { value: FakeResizeObserver, configurable: true, writable: true });
  Object.defineProperty(globalThis, "CSS", {
    value: { escape: (v: string) => v },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "getComputedStyle", {
    value: dom.window.getComputedStyle.bind(dom.window),
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "requestAnimationFrame", {
    value: win.requestAnimationFrame,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "cancelAnimationFrame", {
    value: win.cancelAnimationFrame,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "sessionStorage", {
    value: dom.window.sessionStorage,
    configurable: true,
    writable: true,
  });
  dom.window.document.hasFocus = () => true;

  const stepFrame = (dtMs = 16.67): number => {
    const pending = [...rafQueue.entries()];
    if (pending.length === 0) return 0;
    rafQueue.clear();
    frameTimeMs += dtMs;
    flushSync(() => {
      for (const [, cb] of pending) {
        cb(frameTimeMs);
      }
    });
    return pending.length;
  };

  const flushAllFrames = (maxFrames = 120, dtMs = 16.67): number => {
    let frames = 0;
    while (frames < maxFrames && rafQueue.size > 0) {
      stepFrame(dtMs);
      frames += 1;
    }
    return frames;
  };

  const fireResize = (
    entries: Array<{
      target: Element;
      height: number;
      width?: number;
      borderBoxHeight?: number;
      borderBoxWidth?: number;
    }>,
  ) => {
    for (const record of resizeObservers) {
      const matching = entries
        .filter((entry) => record.targets.has(entry.target))
        .map((entry) => {
          const width = entry.width ?? entry.borderBoxWidth;
          const borderWidth = entry.borderBoxWidth ?? entry.width ?? 600;
          const borderHeight = entry.borderBoxHeight ?? entry.height;
          return {
            target: entry.target,
            contentRect: {
              height: entry.height,
              ...(width !== undefined ? { width } : {}),
            } as DOMRectReadOnly,
            ...(width !== undefined
              ? {
                  contentBoxSize: [{ blockSize: entry.height, inlineSize: width }],
                }
              : {}),
            borderBoxSize: [{ blockSize: borderHeight, inlineSize: borderWidth }],
          } as unknown as ResizeObserverEntry;
        });
      if (matching.length > 0) {
        flushSync(() => {
          record.callback(matching, {} as ResizeObserver);
        });
      }
    }
  };

  try {
    return await run({
      dom,
      rafQueue,
      resizeObservers,
      setReducedMotion: (next) => {
        reducedMotion = next;
      },
      stepFrame,
      flushAllFrames,
      fireResize,
    });
  } finally {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    for (const id of activeTimers) clearTimeout(id);
    activeTimers.clear();
    rafQueue.clear();
    for (const key of keys) {
      const desc = saved.get(key);
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  }
}

function makeMockViewport(
  doc: Document,
  initial: { clientHeight: number; scrollHeight: number; scrollTop?: number },
) {
  const el = doc.createElement("div");
  let clientHeight = initial.clientHeight;
  let scrollHeight = initial.scrollHeight;
  let scrollTop = initial.scrollTop ?? 0;
  const writes: number[] = [];

  Object.defineProperty(el, "clientHeight", {
    get: () => clientHeight,
    configurable: true,
  });
  Object.defineProperty(el, "scrollHeight", {
    get: () => scrollHeight,
    configurable: true,
  });
  Object.defineProperty(el, "scrollTop", {
    get: () => scrollTop,
    set: (v: number) => {
      const clamped = Math.max(0, Math.min(Math.max(0, scrollHeight - clientHeight), v));
      scrollTop = clamped;
      writes.push(clamped);
    },
    configurable: true,
  });
  el.getBoundingClientRect = () =>
    ({
      top: 0,
      bottom: clientHeight,
      left: 0,
      right: 600,
      width: 600,
      height: clientHeight,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  doc.body.appendChild(el);

  return {
    el,
    writes,
    setClientHeight(next: number) {
      clientHeight = next;
    },
    setScrollHeight(next: number) {
      scrollHeight = next;
    },
    setScrollTopRaw(next: number) {
      scrollTop = next;
    },
  };
}

describe("useThreadConversationScroll smooth follow decoupling & guardrails", () => {

  it("snaps instantaneously on initial open (even for short streaming threads), tab switch hidden->visible, and thread switch", async () => {
    await withSmoothDomEnv((env) => {
      const container = env.dom.window.document.querySelector("main")!;
      const root = createRoot(container);

      let viewportHeight = 600;
      let contentHeight = 900; // gap = 300px (< 0.75 * 600!)
      let capturedViewport: HTMLDivElement | null = null;
      let capturedContent: HTMLDivElement | null = null;

      function Harness(props: {
        threadId: string;
        visible: boolean;
        ready: boolean;
        contentRevision: string;
      }) {
        const service = React.useMemo(
          () => ({ store: { thread: { id: props.threadId } } }) as never,
          [props.threadId],
        );
        const scroll = useThreadConversationScroll(
          service,
          props.ready,
          0,
          "",
          props.visible,
          false,
          {
            followTarget: "bottom",
            contentRevision: props.contentRevision,
          },
        );
        return React.createElement(
          "div",
          {
            className: "chat-viewport",
            ref: (el: HTMLDivElement | null) => {
              scroll.viewportRef.current = el;
              if (el && el !== capturedViewport) {
                capturedViewport = el;
                Object.defineProperty(el, "clientHeight", {
                  get: () => viewportHeight,
                  configurable: true,
                });
                Object.defineProperty(el, "scrollHeight", {
                  get: () => contentHeight,
                  configurable: true,
                });
              }
            },
          },
          React.createElement("div", {
            className: "chat-column",
            ref: (el: HTMLDivElement | null) => {
              scroll.contentRef.current = el;
              capturedContent = el;
            },
          }),
        );
      }

      try {
        // 1. First open of a short streaming thread (gap = 300px): MUST be instant!
        flushSync(() => {
          root.render(
            React.createElement(Harness, {
              threadId: "thread-a",
              visible: true,
              ready: true,
              contentRevision: "1",
            }),
          );
        });
        assert.ok(capturedViewport);
        assert.equal((capturedViewport as HTMLDivElement).scrollTop, 300);

        // 2. Live message arrives while visible: MUST smooth chase!
        contentHeight = 1260;
        flushSync(() => {
          root.render(
            React.createElement(Harness, {
              threadId: "thread-a",
              visible: true,
              ready: true,
              contentRevision: "2",
            }),
          );
        });
        assert.equal(
          (capturedViewport as HTMLDivElement).scrollTop,
          300,
          "live arrival while visible should start smooth chase rather than snapping immediately",
        );
        env.stepFrame();
        assert.ok(
          (capturedViewport as HTMLDivElement).scrollTop > 300 &&
            (capturedViewport as HTMLDivElement).scrollTop < 660,
        );
        env.flushAllFrames();
        assert.equal((capturedViewport as HTMLDivElement).scrollTop, 660);

        // 3. Switch away to another tab (hidden) while new messages arrive, then switch back:
        //    even if clientHeight was temporarily 0 on return before ResizeObserver restores height,
        //    re-landing MUST be instant (zero slow scroll-down!).
        flushSync(() => {
          root.render(
            React.createElement(Harness, {
              threadId: "thread-a",
              visible: false,
              ready: true,
              contentRevision: "2",
            }),
          );
        });
        viewportHeight = 0;
        contentHeight = 1660; // +400px arrived while hidden
        (capturedViewport as HTMLDivElement).scrollTop = 0;
        flushSync(() => {
          root.render(
            React.createElement(Harness, {
              threadId: "thread-a",
              visible: true,
              ready: true,
              contentRevision: "3",
            }),
          );
        });
        // Now pane layout commits clientHeight=600 and ResizeObserver fires.
        viewportHeight = 600;
        env.fireResize([
          { target: capturedViewport!, height: 600 },
          { target: capturedContent!, height: 1660, borderBoxHeight: 1660 },
        ]);
        assert.equal(
          (capturedViewport as HTMLDivElement).scrollTop,
          1060,
          "returning from hidden tab must snap instantaneously once viewport has height",
        );

        // 4. Switching to another threadId MUST also snap instantaneously!
        contentHeight = 1100;
        (capturedViewport as HTMLDivElement).scrollTop = 0;
        flushSync(() => {
          root.render(
            React.createElement(Harness, {
              threadId: "thread-b",
              visible: true,
              ready: true,
              contentRevision: "1",
            }),
          );
        });
        assert.equal((capturedViewport as HTMLDivElement).scrollTop, 500);

        // 5. After thread-b settles, a subsequent live attachment/card mount chases smoothly!
        contentHeight = 1400;
        env.fireResize([{ target: capturedContent!, height: 1400, borderBoxHeight: 1400 }]);
        assert.equal((capturedViewport as HTMLDivElement).scrollTop, 500);
        env.stepFrame();
        assert.ok(
          (capturedViewport as HTMLDivElement).scrollTop > 500 &&
            (capturedViewport as HTMLDivElement).scrollTop < 800,
        );
        env.flushAllFrames();
        assert.equal((capturedViewport as HTMLDivElement).scrollTop, 800);
      } finally {
        flushSync(() => {
          root.unmount();
        });
      }
    });
  });

  it("never pulls back a detached user reading history, and aborts active chase immediately on upward intent", async () => {
    await withSmoothDomEnv((env) => {
      const vp = makeMockViewport(env.dom.window.document, {
        clientHeight: 600,
        scrollHeight: 2000,
        scrollTop: 0,
      });
      const modes: Array<"following" | "detached"> = [];

      const host = createConversationScrollHost({
        getViewport: () => vp.el,
        getContent: () => null,
        isVisible: () => true,
        getFollowTarget: () => "bottom",
        hasLaterRows: () => false,
        getLatestUserMessageElement: () => null,
        modeChanged: (m) => modes.push(m),
        initialMode: "following",
      });

      host.setReady(true);
      assert.equal(vp.el.scrollTop, 1400);

      // Start a smooth chase on a live arrival.
      vp.setScrollHeight(1800 + 600);
      host.layoutChanged();
      assert.equal(host.isChasing(), true);
      env.stepFrame();
      const midPos = vp.el.scrollTop;
      assert.ok(midPos > 1400 && midPos < 1800);

      // User scrolls up mid-chase -> MUST abort chase immediately and detach.
      host.scrollIntent("away");
      assert.equal(host.getSnapshot(), "detached");
      assert.equal(host.isChasing(), false);
      assert.deepEqual(modes, ["detached"]);

      // User settles at scrollTop=600 reading history.
      vp.setScrollTopRaw(600);
      host.scrollObserved({ scrollTop: 600, scrollHeight: 2400, clientHeight: 600 });
      vp.writes.length = 0;

      // Multiple new messages arrive while detached -> ZERO scrollTop writes!
      vp.setScrollHeight(3200);
      host.layoutChanged();
      env.flushAllFrames();
      assert.equal(vp.el.scrollTop, 600);
      assert.deepEqual(vp.writes, []);
      assert.equal(host.isChasing(), false);

      host.dispose();
    });
  });

  it("preserves detached history restore position instantaneously without chasing", async () => {
    await withSmoothDomEnv((env) => {
      const container = env.dom.window.document.querySelector("main")!;
      const root = createRoot(container);
      const threadId = "thread-restore-detached";
      threadScrollStore.write(threadId, { mode: "detached", scrollTop: 420 });

      let capturedViewport: HTMLDivElement | null = null;
      const service = { store: { thread: { id: threadId } } } as never;

      function Harness({ contentRevision }: { contentRevision: string }) {
        const scroll = useThreadConversationScroll(service, true, 0, "", true, false, {
          followTarget: "bottom",
          contentRevision,
        });
        return React.createElement(
          "div",
          {
            className: "chat-viewport",
            ref: (el: HTMLDivElement | null) => {
              scroll.viewportRef.current = el;
              if (el && el !== capturedViewport) {
                capturedViewport = el;
                Object.defineProperty(el, "clientHeight", { value: 600, configurable: true });
                Object.defineProperty(el, "scrollHeight", { value: 2400, configurable: true });
              }
            },
          },
          React.createElement("div", {
            className: "chat-column",
            ref: (el: HTMLDivElement | null) => {
              scroll.contentRef.current = el;
            },
          }),
        );
      }

      try {
        flushSync(() => {
          root.render(React.createElement(Harness, { contentRevision: "1" }));
        });
        assert.ok(capturedViewport);
        assert.equal((capturedViewport as HTMLDivElement).scrollTop, 420);

        // Further content updates do not pull away from restored position.
        flushSync(() => {
          root.render(React.createElement(Harness, { contentRevision: "2" }));
        });
        env.flushAllFrames();
        assert.equal((capturedViewport as HTMLDivElement).scrollTop, 420);
      } finally {
        flushSync(() => {
          root.unmount();
        });
      }
    });
  });

  it("opens a part of the Thread at its newest message and gives the conversation its own place back", async () => {
    await withSmoothDomEnv((env) => {
      const container = env.dom.window.document.querySelector("main")!;
      const root = createRoot(container);
      const threadId = "thread-with-part";
      threadScrollStore.write(threadId, { mode: "detached", scrollTop: 420 });
      let contentHeight = 2400;
      let viewport: HTMLDivElement | null = null;
      const service = { store: { thread: { id: threadId } } } as never;

      function Harness({ partKey, historyFocus }: { partKey: string; historyFocus: boolean }) {
        const scroll = useThreadConversationScroll(service, true, 0, "", true, historyFocus && !partKey, {
          partKey,
          followTarget: "bottom",
          contentRevision: partKey,
        });
        return React.createElement(
          "div",
          {
            className: "chat-viewport",
            ref: (el: HTMLDivElement | null) => {
              scroll.viewportRef.current = el;
              if (el && el !== viewport) {
                viewport = el;
                Object.defineProperty(el, "clientHeight", { value: 600, configurable: true });
                Object.defineProperty(el, "scrollHeight", { get: () => contentHeight, configurable: true });
              }
            },
          },
          React.createElement("div", {
            className: "chat-column",
            ref: (el: HTMLDivElement | null) => {
              scroll.contentRef.current = el;
            },
          }),
        );
      }
      const show = (partKey: string, height: number, historyFocus = false) => {
        contentHeight = height;
        flushSync(() => root.render(React.createElement(Harness, { partKey, historyFocus })));
        return (viewport as unknown as HTMLDivElement).scrollTop;
      };

      try {
        assert.equal(show("", 2400), 420);
        assert.equal(show("matter-a", 1800), 1200);

        // Reading further up in the part is not where the conversation was left.
        (viewport as unknown as HTMLDivElement).scrollTop = 100;
        viewport!.dispatchEvent(new env.dom.window.Event("scroll"));
        env.flushAllFrames();
        assert.equal(show("", 2400), 420);
        assert.equal(threadScrollStore.read(threadId)?.scrollTop, 420);

        assert.equal(show("matter-a", 1800), 1200, "it opens at the newest message every time");
        assert.equal(show("matter-b", 3000), 2400);
        assert.equal(show("", 2400, true), 420, "also with the conversation open far up its history");
      } finally {
        flushSync(() => root.unmount());
      }
    });
  });

  it("enforces Router newest-run top-anchoring during smooth chase so latest user prompt never scrolls out of viewport", async () => {
    await withSmoothDomEnv((env) => {
      const vp = makeMockViewport(env.dom.window.document, {
        clientHeight: 600,
        scrollHeight: 1600,
        scrollTop: 0,
      });

      const userRow = env.dom.window.document.createElement("div");
      const userDocTop = 1424; // topTarget = 1424 - 24 = 1400
      userRow.getBoundingClientRect = () =>
        ({
          top: userDocTop - vp.el.scrollTop,
          bottom: userDocTop - vp.el.scrollTop + 48,
          left: 0,
          right: 600,
          width: 600,
          height: 48,
          x: 0,
          y: userDocTop - vp.el.scrollTop,
          toJSON: () => ({}),
        }) as DOMRect;
      vp.el.appendChild(userRow);

      const host = createConversationScrollHost({
        getViewport: () => vp.el,
        getContent: () => null,
        isVisible: () => true,
        getFollowTarget: () => "newest-run",
        hasLaterRows: () => false,
        getLatestUserMessageElement: () => userRow,
        modeChanged: () => {},
        initialMode: "following",
      });

      host.setReady(true);
      assert.equal(vp.el.scrollTop, 1000);

      // User submits prompt -> unpins bottomPinned to activate newest-run top-anchoring.
      host.promptSubmitted({ smooth: false, gpuPush: false, pinToBottom: false });
      assert.equal(host.isBottomPinned(), false);
      assert.equal(vp.el.scrollTop, 1000);

      // Assistant reply 1 (+250px): fits within viewport -> target = min(1400, 1250) = 1250 -> smooth chase!
      vp.setScrollHeight(1850);
      host.layoutChanged();
      assert.equal(host.isChasing(), true);
      env.stepFrame();
      assert.ok(vp.el.scrollTop > 1000 && vp.el.scrollTop < 1250);

      // Assistant reply 2 + card (+950px -> maxScrollTop = 2200 > topTarget 1400!) arrives mid-chase:
      // target MUST clamp at 1400 (latest user prompt top - 24px inset)!
      vp.setScrollHeight(2800);
      host.layoutChanged();
      assert.equal(host.isChasing(), true);

      env.flushAllFrames();
      assert.equal(vp.el.scrollTop, 1400);
      assert.equal(host.isChasing(), false);
      assert.equal(host.isTopAnchored(), true);

      // More replies arrive (+600px -> maxScrollTop = 2800): MUST stay locked at 1400!
      vp.writes.length = 0;
      vp.setScrollHeight(3400);
      host.layoutChanged();
      env.flushAllFrames();
      assert.equal(vp.el.scrollTop, 1400);
      assert.deepEqual(vp.writes, []);

      host.dispose();
    });
  });

  it("keeps disk-cache->authoritative handover and keep-alive tab async catch-up instantaneous before enabling live smooth chase (P1-1)", async () => {
    await withSmoothDomEnv((env) => {
      const container = env.dom.window.document.querySelector("main")!;
      const root = createRoot(container);

      let viewportHeight = 600;
      let contentHeight = 1000;
      let capturedViewport: HTMLDivElement | null = null;
      let capturedContent: HTMLDivElement | null = null;
      let latestScroll: ReturnType<typeof useThreadConversationScroll> | null = null;

      function Harness(props: {
        visible: boolean;
        ready: boolean;
        baselineAuthoritative: boolean;
        contentRevision: string;
      }) {
        const service = React.useMemo(
          () => ({ store: { thread: { id: "thread-authoritative-handover" } } }) as never,
          [],
        );
        const scroll = useThreadConversationScroll(
          service,
          props.ready,
          0,
          "",
          props.visible,
          false,
          {
            followTarget: "bottom",
            baselineAuthoritative: props.baselineAuthoritative,
            contentRevision: props.contentRevision,
          },
        );
        latestScroll = scroll;
        return React.createElement(
          "div",
          {
            className: "chat-viewport",
            ref: (el: HTMLDivElement | null) => {
              scroll.viewportRef.current = el;
              if (el && el !== capturedViewport) {
                capturedViewport = el;
                Object.defineProperty(el, "clientHeight", {
                  get: () => viewportHeight,
                  configurable: true,
                });
                Object.defineProperty(el, "scrollHeight", {
                  get: () => contentHeight,
                  configurable: true,
                });
              }
            },
          },
          React.createElement("div", {
            className: "chat-column",
            ref: (el: HTMLDivElement | null) => {
              scroll.contentRef.current = el;
              capturedContent = el;
            },
          }),
        );
      }

      try {
        // 1. Disk cache hydrates first (`ready=true`, `baselineAuthoritative=false`) -> snaps instantly to cached bottom.
        flushSync(() => {
          root.render(
            React.createElement(Harness, {
              visible: true,
              ready: true,
              baselineAuthoritative: false,
              contentRevision: "cache-2",
            }),
          );
        });
        assert.equal(capturedViewport!.scrollTop, 400);
        assert.equal(latestScroll!.isChasing, false);

        // 2. First authoritative server snapshot returns newer historical replies -> MUST snap instantaneously (NO slow chase).
        contentHeight = 1520;
        flushSync(() => {
          root.render(
            React.createElement(Harness, {
              visible: true,
              ready: true,
              baselineAuthoritative: true,
              contentRevision: "server-5",
            }),
          );
        });
        assert.equal(capturedViewport!.scrollTop, 920);
        assert.equal(latestScroll!.isChasing, false);
        assert.equal(latestScroll!.isAtLiveBottom, true);

        // 3. Genuine live arrival after authoritative baseline settles -> smooth rAF chase!
        contentHeight = 1880;
        flushSync(() => {
          root.render(
            React.createElement(Harness, {
              visible: true,
              ready: true,
              baselineAuthoritative: true,
              contentRevision: "live-6",
            }),
          );
        });
        assert.equal(capturedViewport!.scrollTop, 920);
        assert.equal(latestScroll!.isChasing, true);
        assert.equal(latestScroll!.isAtLiveBottom, false);
        env.flushAllFrames();
        assert.equal(capturedViewport!.scrollTop, 1280);
        assert.equal(latestScroll!.isChasing, false);
        assert.equal(latestScroll!.isAtLiveBottom, true);

        // 4. Keep-alive tab switches away (`visible=false`, `pauseLive(true)` -> `baselineAuthoritative=false`),
        //    then returns (`visible=true` with stale preserved messages first, then async catch-up delivers missed messages).
        flushSync(() => {
          root.render(
            React.createElement(Harness, {
              visible: false,
              ready: true,
              baselineAuthoritative: false,
              contentRevision: "live-6",
            }),
          );
        });
        flushSync(() => {
          root.render(
            React.createElement(Harness, {
              visible: true,
              ready: true,
              baselineAuthoritative: false,
              contentRevision: "live-6",
            }),
          );
        });
        assert.equal(capturedViewport!.scrollTop, 1280);

        // Async catch-up arrives while tab is already visible -> MUST snap instantaneously!
        contentHeight = 2360;
        flushSync(() => {
          root.render(
            React.createElement(Harness, {
              visible: true,
              ready: true,
              baselineAuthoritative: true,
              contentRevision: "catchup-9",
            }),
          );
        });
        assert.equal(capturedViewport!.scrollTop, 1760);
        assert.equal(latestScroll!.isChasing, false);
        assert.equal(latestScroll!.isAtLiveBottom, true);

        // 5. Next real-time message after catch-up settles -> smooth chase resumes!
        contentHeight = 2660;
        flushSync(() => {
          root.render(
            React.createElement(Harness, {
              visible: true,
              ready: true,
              baselineAuthoritative: true,
              contentRevision: "live-10",
            }),
          );
        });
        assert.equal(capturedViewport!.scrollTop, 1760);
        assert.equal(latestScroll!.isChasing, true);
        env.flushAllFrames();
        assert.equal(capturedViewport!.scrollTop, 2060);

        // 6. Older messages mount above and hold the reading position, then take their full height -> no glide.
        contentHeight = 3060;
        capturedViewport!.scrollTop = 2460;
        latestScroll!.syncProgrammaticScroll();
        contentHeight = 3340;
        env.fireResize([{ target: capturedContent!, height: 3340, borderBoxHeight: 3340 }]);
        assert.equal(capturedViewport!.scrollTop, 2740);
        assert.equal(latestScroll!.isChasing, false);
        env.flushAllFrames();

        // The next reply at the end glides again.
        contentHeight = 3440;
        env.fireResize([{ target: capturedContent!, height: 3440, borderBoxHeight: 3440 }]);
        assert.equal(capturedViewport!.scrollTop, 2740);
        env.flushAllFrames();
        assert.equal(capturedViewport!.scrollTop, 2840);
      } finally {
        flushSync(() => {
          root.unmount();
        });
      }
    });
  });

  it("snaps instantaneously and cancels active chase on viewport width, height, or combined resizes while keeping pure content growth smooth (P1-2)", async () => {
    await withSmoothDomEnv((env) => {
      const container = env.dom.window.document.querySelector("main")!;
      const root = createRoot(container);

      let viewportWidth = 800;
      let viewportHeight = 600;
      let contentHeight = 1200;
      let capturedViewport: HTMLDivElement | null = null;
      let capturedContent: HTMLDivElement | null = null;
      let latestScroll: ReturnType<typeof useThreadConversationScroll> | null = null;

      function Harness() {
        const service = React.useMemo(
          () => ({ store: { thread: { id: "thread-resize-geometry" } } }) as never,
          [],
        );
        const scroll = useThreadConversationScroll(service, true, 0, "", true, false, {
          followTarget: "bottom",
          contentRevision: "1",
        });
        latestScroll = scroll;
        return React.createElement(
          "div",
          {
            className: "chat-viewport",
            ref: (el: HTMLDivElement | null) => {
              scroll.viewportRef.current = el;
              if (el && el !== capturedViewport) {
                capturedViewport = el;
                Object.defineProperty(el, "clientWidth", {
                  get: () => viewportWidth,
                  configurable: true,
                });
                Object.defineProperty(el, "clientHeight", {
                  get: () => viewportHeight,
                  configurable: true,
                });
                Object.defineProperty(el, "scrollHeight", {
                  get: () => contentHeight,
                  configurable: true,
                });
              }
            },
          },
          React.createElement("div", {
            className: "chat-column",
            ref: (el: HTMLDivElement | null) => {
              scroll.contentRef.current = el;
              capturedContent = el;
            },
          }),
        );
      }

      try {
        flushSync(() => {
          root.render(React.createElement(Harness));
        });
        // Establish initial ResizeObserver baseline dimensions.
        env.fireResize([
          { target: capturedViewport!, width: 800, height: 600 },
          { target: capturedContent!, width: 760, height: 1200, borderBoxWidth: 760, borderBoxHeight: 1200 },
        ]);
        assert.equal(capturedViewport!.scrollTop, 600);

        // 1. Width-only viewport resize (sidebar opened -> text wraps, content grows 1200 -> 1500): MUST snap instantly!
        viewportWidth = 600;
        contentHeight = 1500;
        env.fireResize([
          { target: capturedViewport!, width: 600, height: 600 },
          { target: capturedContent!, width: 560, height: 1500, borderBoxWidth: 560, borderBoxHeight: 1500 },
        ]);
        assert.equal(capturedViewport!.scrollTop, 900);
        assert.equal(latestScroll!.isChasing, false);
        assert.equal(latestScroll!.isAtLiveBottom, true);

        // 2. Simultaneous width + height viewport resize + content reflow: MUST snap instantly!
        viewportWidth = 500;
        viewportHeight = 450;
        contentHeight = 1750;
        env.fireResize([
          { target: capturedViewport!, width: 500, height: 450 },
          { target: capturedContent!, width: 460, height: 1750, borderBoxWidth: 460, borderBoxHeight: 1750 },
        ]);
        assert.equal(capturedViewport!.scrollTop, 1300);
        assert.equal(latestScroll!.isChasing, false);
        assert.equal(latestScroll!.isAtLiveBottom, true);

        // 3. Pure content height growth (new message arrived, viewport untouched): MUST smooth chase!
        contentHeight = 2150;
        env.fireResize([
          { target: capturedContent!, width: 460, height: 2150, borderBoxWidth: 460, borderBoxHeight: 2150 },
        ]);
        assert.equal(capturedViewport!.scrollTop, 1300);
        assert.equal(latestScroll!.isChasing, true);
        env.stepFrame();
        assert.ok(capturedViewport!.scrollTop > 1300 && capturedViewport!.scrollTop < 1700);

        // 4. Viewport resizes mid-chase -> MUST halt active chase and snap instantaneously!
        viewportHeight = 520;
        env.fireResize([{ target: capturedViewport!, width: 500, height: 520 }]);
        assert.equal(capturedViewport!.scrollTop, 1630);
        assert.equal(latestScroll!.isChasing, false);
        assert.equal(latestScroll!.isAtLiveBottom, true);
      } finally {
        flushSync(() => {
          root.unmount();
        });
      }
    });
  });

  it("cancels active chase immediately on small upward wheel input (deltaY=-1 across pixel/line/page modes) while respecting nested scrollables (P1-4)", async () => {
    await withSmoothDomEnv((env) => {
      const container = env.dom.window.document.querySelector("main")!;
      const root = createRoot(container);

      let contentHeight = 1000;
      let capturedViewport: HTMLDivElement | null = null;
      let capturedContent: HTMLDivElement | null = null;
      let nestedScrollable: HTMLPreElement | null = null;
      let latestScroll: ReturnType<typeof useThreadConversationScroll> | null = null;

      function Harness() {
        const service = React.useMemo(
          () => ({ store: { thread: { id: "thread-small-wheel" } } }) as never,
          [],
        );
        const scroll = useThreadConversationScroll(service, true, 0, "", true, false, {
          followTarget: "bottom",
          contentRevision: "1",
        });
        latestScroll = scroll;
        return React.createElement(
          "div",
          {
            className: "chat-viewport",
            ref: (el: HTMLDivElement | null) => {
              scroll.viewportRef.current = el;
              if (el && el !== capturedViewport) {
                capturedViewport = el;
                Object.defineProperty(el, "clientHeight", { value: 600, configurable: true });
                Object.defineProperty(el, "scrollHeight", {
                  get: () => contentHeight,
                  configurable: true,
                });
              }
            },
          },
          React.createElement(
            "div",
            {
              className: "chat-column",
              ref: (el: HTMLDivElement | null) => {
                scroll.contentRef.current = el;
                capturedContent = el;
              },
            },
            React.createElement("pre", {
              style: { overflowY: "auto" },
              ref: (el: HTMLPreElement | null) => {
                if (el && el !== nestedScrollable) {
                  nestedScrollable = el;
                  Object.defineProperty(el, "clientHeight", { value: 100, configurable: true });
                  Object.defineProperty(el, "scrollHeight", { value: 400, configurable: true });
                  el.scrollTop = 40;
                }
              },
            }),
          ),
        );
      }

      const dispatchWheel = (
        target: Element,
        init: { deltaY: number; deltaX?: number; deltaMode?: number },
      ) => {
        const event = new env.dom.window.Event("wheel", { bubbles: true });
        Object.defineProperty(event, "deltaY", { value: init.deltaY });
        Object.defineProperty(event, "deltaX", { value: init.deltaX ?? 0 });
        Object.defineProperty(event, "deltaMode", { value: init.deltaMode ?? 0 });
        flushSync(() => {
          target.dispatchEvent(event);
        });
      };

      try {
        flushSync(() => {
          root.render(React.createElement(Harness));
        });
        assert.equal(capturedViewport!.scrollTop, 400);

        // Start chase (+600px).
        contentHeight = 1600;
        env.fireResize([{ target: capturedContent!, height: 1600, borderBoxHeight: 1600 }]);
        assert.equal(latestScroll!.isChasing, true);
        env.stepFrame();
        const posBeforeNested = capturedViewport!.scrollTop;
        assert.ok(posBeforeNested > 400 && posBeforeNested < 1000);

        // 1. Nested scrollable container with scrollTop=40 consumes upward deltaY=-1 -> outer chase MUST continue!
        dispatchWheel(nestedScrollable!, { deltaY: -1, deltaMode: 0 });
        assert.equal(latestScroll!.followEndMode, "following");
        assert.equal(latestScroll!.isChasing, true);

        // 2. Pixel-mode deltaY=-1 on viewport (or nested at scrollTop=0) -> MUST cancel chase & detach immediately!
        nestedScrollable!.scrollTop = 0;
        dispatchWheel(nestedScrollable!, { deltaY: -1, deltaMode: 0 });
        assert.equal(latestScroll!.followEndMode, "detached");
        assert.equal(latestScroll!.isChasing, false);
        const posAfterPixelDetach = capturedViewport!.scrollTop;
        env.flushAllFrames();
        assert.equal(capturedViewport!.scrollTop, posAfterPixelDetach);

        // 3. Re-follow via scrollToBottom, start new chase, verify line-mode (deltaMode=1, deltaY=-1) detaches!
        flushSync(() => {
          latestScroll!.scrollToBottom();
        });
        env.flushAllFrames();
        contentHeight = 2200;
        env.fireResize([{ target: capturedContent!, height: 2200, borderBoxHeight: 2200 }]);
        assert.equal(latestScroll!.isChasing, true);
        env.stepFrame();
        const posBeforeLine = capturedViewport!.scrollTop;
        dispatchWheel(capturedViewport!, { deltaY: -1, deltaMode: 1 });
        assert.equal(latestScroll!.followEndMode, "detached");
        assert.equal(latestScroll!.isChasing, false);
        env.flushAllFrames();
        assert.equal(capturedViewport!.scrollTop, posBeforeLine);

        // 4. Re-follow via scrollToBottom, start new chase, verify page-mode (deltaMode=2, deltaY=-1) detaches!
        flushSync(() => {
          latestScroll!.scrollToBottom();
        });
        env.flushAllFrames();
        contentHeight = 2800;
        env.fireResize([{ target: capturedContent!, height: 2800, borderBoxHeight: 2800 }]);
        assert.equal(latestScroll!.isChasing, true);
        env.stepFrame();
        const posBeforePage = capturedViewport!.scrollTop;
        dispatchWheel(capturedViewport!, { deltaY: -1, deltaMode: 2 });
        assert.equal(latestScroll!.followEndMode, "detached");
        assert.equal(latestScroll!.isChasing, false);
        env.flushAllFrames();
        assert.equal(capturedViewport!.scrollTop, posBeforePage);
      } finally {
        flushSync(() => {
          root.unmount();
        });
      }
    });
  });

  it("persists instant sync across 0ms reconnect during stationary touch hold and snaps on touchcancel while respecting upward touch detach (P1-C)", async () => {
    await withSmoothDomEnv((env) => {
      const container = env.dom.window.document.querySelector("main")!;
      const root = createRoot(container);

      let contentHeight = 1000;
      let capturedViewport: HTMLDivElement | null = null;
      let capturedContent: HTMLDivElement | null = null;
      let latestScroll: ReturnType<typeof useThreadConversationScroll> | null = null;

      function Harness({
        baselineRevision,
        contentRevision,
      }: {
        baselineRevision: number;
        contentRevision: string;
      }) {
        const service = React.useMemo(
          () => ({ store: { thread: { id: "thread-touch-0ms-reconnect" } } }) as never,
          [],
        );
        const scroll = useThreadConversationScroll(service, true, 0, "", true, false, {
          followTarget: "bottom",
          baselineAuthoritative: true,
          baselineRevision,
          contentRevision,
        });
        latestScroll = scroll;
        return React.createElement(
          "div",
          {
            className: "chat-viewport",
            ref: (el: HTMLDivElement | null) => {
              scroll.viewportRef.current = el;
              if (el && el !== capturedViewport) {
                capturedViewport = el;
                Object.defineProperty(el, "clientHeight", { value: 600, configurable: true });
                Object.defineProperty(el, "scrollHeight", {
                  get: () => contentHeight,
                  configurable: true,
                });
              }
            },
          },
          React.createElement("div", {
            className: "chat-column",
            ref: (el: HTMLDivElement | null) => {
              scroll.contentRef.current = el;
              capturedContent = el;
            },
          }),
        );
      }

      try {
        flushSync(() => {
          root.render(
            React.createElement(Harness, { baselineRevision: 1, contentRevision: "1" }),
          );
        });
        assert.equal(capturedViewport!.scrollTop, 400);
        assert.equal(latestScroll!.isAtLiveBottom, true);

        // 1. User holds finger stationary at bottom (no drag).
        const holdStart = new env.dom.window.Event("touchstart", { bubbles: true });
        Object.defineProperty(holdStart, "touches", { value: [{ clientX: 100, clientY: 300 }] });
        flushSync(() => {
          capturedViewport!.dispatchEvent(holdStart);
        });

        // 0ms reconnect (baselineRevision 1 -> 2, baselineAuthoritative stays true) brings +753px history while finger is held.
        contentHeight = 1753;
        flushSync(() => {
          root.render(
            React.createElement(Harness, { baselineRevision: 2, contentRevision: "2" }),
          );
        });
        env.fireResize([{ target: capturedContent!, height: 1753, borderBoxHeight: 1753 }]);
        assert.equal(capturedViewport!.scrollTop, 400);
        assert.equal(latestScroll!.isChasing, false);

        // Finger lifts via touchcancel (no upward scroll) -> MUST snap instantaneously to 1153 (NO 753px slow chase)!
        const holdCancel = new env.dom.window.Event("touchcancel", { bubbles: true });
        Object.defineProperty(holdCancel, "touches", { value: [] });
        flushSync(() => {
          env.dom.window.dispatchEvent(holdCancel);
        });
        assert.equal(capturedViewport!.scrollTop, 1153);
        assert.equal(latestScroll!.isChasing, false);
        assert.equal(latestScroll!.isAtLiveBottom, true);

        // Subsequent live arrival (baselineRevision stays 2) resumes normal smooth chase.
        contentHeight = 2153;
        flushSync(() => {
          root.render(
            React.createElement(Harness, { baselineRevision: 2, contentRevision: "3" }),
          );
        });
        assert.equal(latestScroll!.isChasing, true);
        assert.equal(capturedViewport!.scrollTop, 1153);
        env.flushAllFrames();
        assert.equal(capturedViewport!.scrollTop, 1553);

        // 2. If user actually drags upward during a 0ms reconnect while holding touch,
        //    true detached state MUST still be respected on touchend (zero pull-back!).
        const detachStart = new env.dom.window.Event("touchstart", { bubbles: true });
        Object.defineProperty(detachStart, "touches", { value: [{ clientX: 100, clientY: 300 }] });
        flushSync(() => {
          capturedViewport!.dispatchEvent(detachStart);
        });
        contentHeight = 2906;
        flushSync(() => {
          root.render(
            React.createElement(Harness, { baselineRevision: 3, contentRevision: "4" }),
          );
        });
        const detachMove = new env.dom.window.Event("touchmove", { bubbles: true });
        Object.defineProperty(detachMove, "touches", { value: [{ clientX: 100, clientY: 332 }] });
        flushSync(() => {
          capturedViewport!.dispatchEvent(detachMove);
        });
        assert.equal(latestScroll!.followEndMode, "detached");
        const detachEnd = new env.dom.window.Event("touchend", { bubbles: true });
        Object.defineProperty(detachEnd, "touches", { value: [] });
        flushSync(() => {
          env.dom.window.dispatchEvent(detachEnd);
        });
        env.flushAllFrames();
        assert.equal(latestScroll!.followEndMode, "detached");
        assert.equal(capturedViewport!.scrollTop, 1553);
      } finally {
        flushSync(() => {
          root.unmount();
        });
      }
    });
  });

  it("prevents premature unread consumption in the same React commit across mid-chase, touch-hold, and newest-run top-anchoring while suppressing false 'below' flash on stationary touch hold (P1-3)", async () => {
    await withSmoothDomEnv(async (env) => {
      Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
        value: true,
        configurable: true,
        writable: true,
      });
      assert.equal(env.dom.window.document.hidden, false);
      assert.equal(env.dom.window.document.hasFocus(), true);
      setLocalReadCacheAccount("acct-p1-3-joint");
      threadReadHighWaterStore.resetMemory();
      const container = env.dom.window.document.querySelector("main")!;
      const root = createRoot(container);

      type JointMsg = {
        readonly id: string;
        readonly threadId: string;
        readonly runId: string;
        readonly role: "user" | "assistant";
        readonly kind: "text";
        readonly status: "completed";
        readonly ordinal: string;
        readonly docTop: number;
        readonly height: number;
        readonly semantics?: { readonly userVisibleAssistantResponse: boolean };
        readonly textBody?: { readonly text: string };
        readonly input?: { readonly text: string };
      };

      const makeMsg = (
        threadId: string,
        id: string,
        role: "user" | "assistant",
        ordinal: number,
        docTop: number,
        height: number,
      ): JointMsg => ({
        id,
        threadId,
        runId: `run-${ordinal}`,
        role,
        kind: "text",
        status: "completed",
        ordinal: String(ordinal),
        docTop,
        height,
        ...(role === "user"
          ? { input: { text: `Prompt ${ordinal}` } }
          : {
              semantics: { userVisibleAssistantResponse: true },
              textBody: { text: `Reply ${ordinal}` },
            }),
      });

      let viewportHeight = 600;
      let contentHeight = 1000;
      let capturedViewport: HTMLDivElement | null = null;
      let latestScroll: ReturnType<typeof useThreadConversationScroll> | null = null;
      let latestDigest: {
        readonly count: number;
        readonly unreadIds: readonly string[];
        readonly below?: boolean;
      } = { count: 0, unreadIds: [], below: false };
      const belowHistory: boolean[] = [];

      function JointHarness({
        threadId,
        followTarget,
        messages,
        pendingNormalInputKey = "",
      }: {
        threadId: string;
        followTarget: "bottom" | "newest-run";
        messages: readonly JointMsg[];
        pendingNormalInputKey?: string;
      }) {
        const service = React.useMemo(
          () => ({ store: { thread: { id: threadId } } }) as never,
          [threadId],
        );
        const listRef = React.useRef<HTMLDivElement | null>(null);
        const latestUserElRef = React.useRef<HTMLElement | null>(null);
        const restoreHandleRef = React.useRef({
          restorePosition: () => ({
            anchorAligned: false,
            hasAnchorInRows: false,
            needsRenderPass: false,
          }),
          alignMountedAnchor: () => false,
          hasEarlierRows: () => false,
          hasLaterRows: () => false,
          snapToLiveTail: () => false,
          getLatestUserMessageElement: () => latestUserElRef.current,
        });

        const scroll = useThreadConversationScroll(
          service,
          true,
          0,
          pendingNormalInputKey,
          true,
          false,
          {
            followTarget,
            restoreHandleRef,
            contentRevision: `${threadId}:${messages.length}`,
          },
        );
        latestScroll = scroll;

        const rowIndexByMessageId = React.useMemo(() => {
          const map = new Map<string, number>();
          messages.forEach((msg, index) => map.set(msg.id, index));
          return map;
        }, [messages]);

        const isAtLiveBottomProp =
          scroll.followEndMode === "following" &&
          scroll.isAtLiveBottom &&
          !scroll.isTopAnchored &&
          !scroll.scrolledPastScreen;

        useUnreadAssistantReplyShimmer({
          enabled: true,
          threadId,
          messages: messages as never,
          rawMessages: messages as never,
          isAtLiveBottom: isAtLiveBottomProp,
          isChasingLiveBottom: scroll.isChasing,
          getLiveScrollState: scroll.getLiveScrollState,
          baselineReady: true,
          hasMoreOlder: false,
          historyFocused: false,
          followEndMode: scroll.followEndMode,
          paneVisible: true,
          listRef,
          rowIndexByMessageId,
          windowStart: 0,
          windowEnd: messages.length,
          onUnreadDigestChange: (digest) => {
            latestDigest = {
              count: digest.count,
              unreadIds: [...digest.unreadIds],
              below: Boolean(digest.belowUnreadIds?.length),
            };
            belowHistory.push(Boolean(digest.belowUnreadIds?.length));
          },
        });

        return React.createElement(
          "div",
          {
            className: "chat-viewport",
            ref: (el: HTMLDivElement | null) => {
              scroll.viewportRef.current = el;
              if (el && el !== capturedViewport) {
                capturedViewport = el;
                Object.defineProperty(el, "clientHeight", {
                  get: () => viewportHeight,
                  configurable: true,
                });
                Object.defineProperty(el, "scrollHeight", {
                  get: () => contentHeight,
                  configurable: true,
                });
                el.getBoundingClientRect = () =>
                  ({
                    top: 0,
                    bottom: viewportHeight,
                    left: 0,
                    right: 800,
                    width: 800,
                    height: viewportHeight,
                    x: 0,
                    y: 0,
                    toJSON: () => ({}),
                  }) as DOMRect;
              }
            },
          },
          React.createElement(
            "div",
            {
              className: "chat-column",
              ref: (el: HTMLDivElement | null) => {
                scroll.contentRef.current = el;
              },
            },
            React.createElement(
              "div",
              { ref: listRef },
              messages.map((msg) => {
                const isLatestUser =
                  msg.role === "user" &&
                  messages.findLast((item) => item.role === "user")?.id === msg.id;
                const attachRect = (el: HTMLDivElement | null) => {
                  if (!el) return;
                  if (isLatestUser) latestUserElRef.current = el;
                  el.getBoundingClientRect = () => {
                    const top = msg.docTop - (capturedViewport?.scrollTop ?? 0);
                    return {
                      top,
                      bottom: top + msg.height,
                      left: 0,
                      right: 800,
                      width: 800,
                      height: msg.height,
                      x: 0,
                      y: top,
                      toJSON: () => ({}),
                    } as DOMRect;
                  };
                  Object.defineProperty(el, "offsetHeight", {
                    value: msg.height,
                    configurable: true,
                  });
                };
                return React.createElement(
                  "div",
                  {
                    key: msg.id,
                    className: "chat-row",
                    "data-chat-message": msg.id,
                    "data-assistant-markdown": msg.role === "assistant" ? "true" : undefined,
                    ref: attachRect,
                  },
                  msg.role === "assistant"
                    ? React.createElement(
                        "div",
                        {
                          className: "chat-markdown",
                          ref: attachRect,
                        },
                        msg.textBody?.text ?? "",
                      )
                    : msg.input?.text ?? "",
                );
              }),
            ),
          ),
        );
      }

      try {
        // --- Scenario A: Same-commit arrival starts smooth chase -> upward wheel mid-chase ---
        const threadChase = "thread-joint-chase";
        contentHeight = 1000;
        const baseChaseMsgs = [
          makeMsg(threadChase, "u1", "user", 1, 500, 60),
          makeMsg(threadChase, "a1", "assistant", 2, 600, 380),
        ];
        await React.act(async () => {
          root.render(
            React.createElement(JointHarness, {
              threadId: threadChase,
              followTarget: "bottom",
              messages: baseChaseMsgs,
            }),
          );
        });
        assert.equal(capturedViewport!.scrollTop, 400);
        assert.equal(latestScroll!.isAtLiveBottom, true);
        assert.equal(threadReadHighWaterStore.read(threadChase), 2);

        // New reply a2 (+720px below viewport) lands in the SAME React commit while previous render had isAtLiveBottom=true.
        belowHistory.length = 0;
        contentHeight = 1720;
        const nextChaseMsgs = [
          ...baseChaseMsgs,
          makeMsg(threadChase, "a2", "assistant", 3, 1040, 660),
        ];
        await React.act(async () => {
          root.render(
            React.createElement(JointHarness, {
              threadId: threadChase,
              followTarget: "bottom",
              messages: nextChaseMsgs,
            }),
          );
        });
        assert.equal(latestScroll!.isChasing, true);
        assert.equal(capturedViewport!.scrollTop, 400);
        assert.deepEqual(
          latestDigest.unreadIds,
          ["a2"],
          "a2 arriving 720px below viewport in the same React commit must NOT be prematurely marked read",
        );
        assert.equal(threadReadHighWaterStore.read(threadChase), 2);
        assert.equal(
          latestDigest.below,
          false,
          "active smooth chase must suppress false 'below' unread pill",
        );
        assert.equal(belowHistory.includes(true), false);

        // User scrolls upward with tiny deltaY=-1 mid-chase -> detaches, a2 stays unread, and shows as below.
        const wheelUp = new env.dom.window.Event("wheel", { bubbles: true });
        Object.defineProperty(wheelUp, "deltaX", { value: 0 });
        Object.defineProperty(wheelUp, "deltaY", { value: -1 });
        Object.defineProperty(wheelUp, "deltaMode", { value: 0 });
        await React.act(async () => {
          capturedViewport!.dispatchEvent(wheelUp);
        });
        assert.equal(latestScroll!.followEndMode, "detached");
        assert.equal(latestScroll!.isChasing, false);
        assert.deepEqual(latestDigest.unreadIds, ["a2"]);
        assert.equal(threadReadHighWaterStore.read(threadChase), 2);
        assert.equal(latestDigest.below, true);

        // --- Scenario B: Same-commit arrival during stationary touch hold -> no premature read & no null->below->null flash ---
        const threadTouch = "thread-joint-touch";
        contentHeight = 1000;
        const baseTouchMsgs = [
          makeMsg(threadTouch, "tu1", "user", 1, 500, 60),
          makeMsg(threadTouch, "ta1", "assistant", 2, 600, 380),
        ];
        await React.act(async () => {
          root.render(
            React.createElement(JointHarness, {
              threadId: threadTouch,
              followTarget: "bottom",
              messages: baseTouchMsgs,
            }),
          );
        });
        assert.equal(capturedViewport!.scrollTop, 400);
        assert.equal(threadReadHighWaterStore.read(threadTouch), 2);

        const touchStart = new env.dom.window.Event("touchstart", { bubbles: true });
        Object.defineProperty(touchStart, "touches", { value: [{ clientX: 100, clientY: 300 }] });
        await React.act(async () => {
          capturedViewport!.dispatchEvent(touchStart);
        });
        belowHistory.length = 0;

        contentHeight = 1680;
        const nextTouchMsgs = [
          ...baseTouchMsgs,
          makeMsg(threadTouch, "ta2", "assistant", 3, 1040, 620),
        ];
        await React.act(async () => {
          root.render(
            React.createElement(JointHarness, {
              threadId: threadTouch,
              followTarget: "bottom",
              messages: nextTouchMsgs,
            }),
          );
        });
        assert.equal(latestScroll!.isChasing, false);
        assert.deepEqual(
          latestDigest.unreadIds,
          ["ta2"],
          "ta2 arriving while finger holds screen above bottom must NOT be prematurely marked read",
        );
        assert.equal(threadReadHighWaterStore.read(threadTouch), 2);
        assert.equal(
          belowHistory.includes(true),
          false,
          "stationary touch hold must never flash a transient 'below' unread pill",
        );

        // Release via touchcancel without dragging -> resumes chase with zero 'below' flash.
        const touchCancel = new env.dom.window.Event("touchcancel", { bubbles: true });
        Object.defineProperty(touchCancel, "touches", { value: [] });
        await React.act(async () => {
          env.dom.window.dispatchEvent(touchCancel);
        });
        assert.equal(latestScroll!.isChasing, true);
        assert.equal(belowHistory.includes(true), false);

        // Pressing touchstart again mid-chase (stationary hold) must STILL suppress 'below' flash.
        const midHoldStart = new env.dom.window.Event("touchstart", { bubbles: true });
        Object.defineProperty(midHoldStart, "touches", { value: [{ clientX: 100, clientY: 300 }] });
        await React.act(async () => {
          capturedViewport!.dispatchEvent(midHoldStart);
        });
        assert.equal(latestScroll!.isChasing, false);
        assert.equal(
          belowHistory.includes(true),
          false,
          "touchstart pausing an active chase must not flash null -> below -> null",
        );

        // Actual upward drag detaches immediately and surfaces 'below' pill.
        const dragUp = new env.dom.window.Event("touchmove", { bubbles: true });
        Object.defineProperty(dragUp, "touches", { value: [{ clientX: 100, clientY: 332 }] });
        await React.act(async () => {
          capturedViewport!.dispatchEvent(dragUp);
        });
        assert.equal(latestScroll!.followEndMode, "detached");
        assert.equal(latestDigest.below, true);
        assert.deepEqual(latestDigest.unreadIds, ["ta2"]);

        // --- Scenario C: Same-commit arrival under Router newest-run top-anchoring (720px below viewport) ---
        const threadNewestRun = "thread-joint-newest-run";
        viewportHeight = 600;
        contentHeight = 600;
        const initialNewestRunMsgs = [
          makeMsg(threadNewestRun, "na0", "assistant", 1, 24, 180),
        ];
        await React.act(async () => {
          root.render(
            React.createElement(JointHarness, {
              threadId: threadNewestRun,
              followTarget: "newest-run",
              messages: initialNewestRunMsgs,
              pendingNormalInputKey: "",
            }),
          );
        });
        // User sends an optimistic prompt (unpins bottomPinned for progressive newest-run top-anchoring),
        // with short initial reply na1 fitting inside viewport -> still at live bottom, read high-water advances 1 -> 2.
        const baseNewestRunMsgs = [
          ...initialNewestRunMsgs,
          { ...makeMsg(threadNewestRun, "nu1", "user", 0, 224, 56), ordinal: "" },
          makeMsg(threadNewestRun, "na1", "assistant", 2, 300, 220),
        ];
        await React.act(async () => {
          root.render(
            React.createElement(JointHarness, {
              threadId: threadNewestRun,
              followTarget: "newest-run",
              messages: baseNewestRunMsgs,
              pendingNormalInputKey: "send-nu1",
            }),
          );
        });
        assert.equal(capturedViewport!.scrollTop, 0);
        assert.equal(latestScroll!.isTopAnchored, false);
        assert.equal(latestScroll!.isAtLiveBottom, true);
        assert.deepEqual(latestDigest.unreadIds, []);
        assert.equal(threadReadHighWaterStore.read(threadNewestRun), 2);

        // Long follow-up reply na2 arrives in the SAME React commit, pushing scrollHeight 720px past viewport
        // while newest-run pins target=200 at nu1 (docTop=224 -> topTarget=200), leaving na2 520px below viewport!
        contentHeight = 1320;
        const nextNewestRunMsgs = [
          ...baseNewestRunMsgs,
          makeMsg(threadNewestRun, "na2", "assistant", 3, 840, 460),
        ];
        await React.act(async () => {
          root.render(
            React.createElement(JointHarness, {
              threadId: threadNewestRun,
              followTarget: "newest-run",
              messages: nextNewestRunMsgs,
              pendingNormalInputKey: "send-nu1",
            }),
          );
        });
        assert.equal(latestScroll!.isTopAnchored, true);
        assert.deepEqual(
          latestDigest.unreadIds,
          ["na2"],
          "reply sitting below viewport under newest-run top-anchoring must NOT be marked read on commit",
        );
        assert.equal(threadReadHighWaterStore.read(threadNewestRun), 2);
        assert.equal(latestDigest.below, true);

        // After smooth chase settles onto topTarget=200 (pinned at nu1, NOT maxScrollTop=720),
        // na2 is still 520px below the viewport and remains unread.
        await React.act(async () => {
          env.flushAllFrames();
        });
        assert.equal(capturedViewport!.scrollTop, 200);
        assert.equal(latestScroll!.isChasing, false);
        assert.equal(latestScroll!.isTopAnchored, true);
        assert.deepEqual(latestDigest.unreadIds, ["na2"]);
        assert.equal(threadReadHighWaterStore.read(threadNewestRun), 2);
        assert.equal(latestDigest.below, true);

        // And when already sitting at topTarget=200 (no chase at all), another reply na3 arriving
        // further below viewport in the same React commit must ALSO never be marked read.
        contentHeight = 1800;
        const furtherNewestRunMsgs = [
          ...nextNewestRunMsgs,
          makeMsg(threadNewestRun, "na3", "assistant", 4, 1340, 440),
        ];
        await React.act(async () => {
          root.render(
            React.createElement(JointHarness, {
              threadId: threadNewestRun,
              followTarget: "newest-run",
              messages: furtherNewestRunMsgs,
              pendingNormalInputKey: "send-nu1",
            }),
          );
        });
        assert.equal(capturedViewport!.scrollTop, 200);
        assert.equal(latestScroll!.isChasing, false);
        assert.equal(latestScroll!.isTopAnchored, true);
        assert.deepEqual(latestDigest.unreadIds, ["na2", "na3"]);
        assert.equal(threadReadHighWaterStore.read(threadNewestRun), 2);
        assert.equal(latestDigest.below, true);
      } finally {
        await React.act(async () => {
          root.unmount();
        });
        clearLocalReadCache();
        threadReadHighWaterStore.resetMemory();
      }
    });
  });

  it("openAtMessage keeps following at bottom when unread reply fits in one screen (< 56px from top), detaches when offscreen/tall, and filters non-scroll gestures from onUserScrollIntent", async () => {
    await withSmoothDomEnv(async (env) => {
      Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
        value: true,
        configurable: true,
        writable: true,
      });
      const container = env.dom.window.document.querySelector("main")!;
      const root = createRoot(container);

      const viewportHeight = 600;
      let contentHeight = 1100;
      let capturedViewport: HTMLDivElement | null = null;
      let latestScroll: ReturnType<typeof useThreadConversationScroll> | null = null;
      let scrollIntentCount = 0;

      type RowBox = { readonly id: string; readonly docTop: number; readonly height: number };
      let rows: readonly RowBox[] = [{ id: "m-fit", docTop: 535, height: 180 }];

      const mockService = {
        store: { thread: { id: "thread-open-at-fit" } },
      } as unknown as ThreadService;

      function Harness({ revision }: { readonly revision: number }) {
        const scroll = useThreadConversationScroll(
          mockService,
          true,
          0,
          "",
          true,
          false,
          {
            contentRevision: String(revision),
            onUserScrollIntent: () => {
              scrollIntentCount += 1;
            },
          },
        );
        latestScroll = scroll;
        return React.createElement(
          "div",
          {
            className: "chat-viewport",
            ref: (el: HTMLDivElement | null) => {
              scroll.viewportRef.current = el;
              if (el && el !== capturedViewport) {
                capturedViewport = el;
                Object.defineProperty(el, "clientHeight", {
                  configurable: true,
                  get: () => viewportHeight,
                });
                Object.defineProperty(el, "scrollHeight", {
                  configurable: true,
                  get: () => contentHeight,
                });
                el.getBoundingClientRect = () =>
                  ({
                    top: 0,
                    bottom: viewportHeight,
                    left: 0,
                    right: 800,
                    width: 800,
                    height: viewportHeight,
                    x: 0,
                    y: 0,
                    toJSON: () => ({}),
                  }) as DOMRect;
              }
            },
          },
          React.createElement(
            "div",
            {
              ref: (el: HTMLDivElement | null) => {
                scroll.contentRef.current = el;
              },
            },
            rows.map((row) =>
              React.createElement("div", {
                key: row.id,
                "data-chat-message": row.id,
                ref: (el: HTMLDivElement | null) => {
                  if (!el) return;
                  el.getBoundingClientRect = () => {
                    const top = row.docTop - (capturedViewport?.scrollTop ?? 0);
                    return {
                      top,
                      bottom: top + row.height,
                      left: 0,
                      right: 800,
                      width: 800,
                      height: row.height,
                      x: 0,
                      y: top,
                      toJSON: () => ({}),
                    } as DOMRect;
                  };
                },
              }),
            ),
          ),
        );
      }

      try {
        await React.act(async () => {
          root.render(React.createElement(Harness, { revision: 1 }));
        });
        assert.equal(capturedViewport!.scrollTop, 500);
        assert.equal(latestScroll!.followEndMode, "following");

        // 1. Reply fits in one screen at bottom even though its top is 35px (< 56px offset).
        await React.act(async () => {
          latestScroll!.openAtMessage("m-fit", 56);
        });
        assert.equal(latestScroll!.followEndMode, "following");
        assert.equal(capturedViewport!.scrollTop, 500);

        // 2. Tall reply overflowing above viewport detaches and anchors at offset 56.
        contentHeight = 1600;
        rows = [{ id: "m-tall", docTop: 700, height: 850 }];
        await React.act(async () => {
          root.render(React.createElement(Harness, { revision: 2 }));
        });
        env.flushAllFrames();
        await React.act(async () => {
          latestScroll!.openAtMessage("m-tall", 56);
        });
        assert.equal(latestScroll!.followEndMode, "detached");
        assert.equal(capturedViewport!.scrollTop, 644);

        // 3. Clicking message text, pressing Tab, or horizontal wheel must NOT fire onUserScrollIntent;
        //    vertical wheel MUST fire onUserScrollIntent.
        //    Only the vertical wheel shows the reader is here while the window has no focus.
        env.dom.window.document.hasFocus = () => false;
        const beforeIntent = scrollIntentCount;
        await React.act(async () => {
          capturedViewport!.dispatchEvent(new env.dom.window.MouseEvent("pointerdown", { bubbles: true, button: 0 }));
          capturedViewport!.dispatchEvent(new env.dom.window.KeyboardEvent("keydown", { bubbles: true, key: "Tab" }));
          capturedViewport!.dispatchEvent(new env.dom.window.WheelEvent("wheel", { bubbles: true, deltaX: 80, deltaY: 0 }));
        });
        assert.equal(scrollIntentCount, beforeIntent);
        assert.equal(isReaderAtConversation(capturedViewport), false);
        await React.act(async () => {
          capturedViewport!.dispatchEvent(new env.dom.window.WheelEvent("wheel", { bubbles: true, deltaX: 0, deltaY: -40 }));
        });
        assert.equal(scrollIntentCount, beforeIntent + 1);
        assert.equal(isReaderAtConversation(capturedViewport), true);
      } finally {
        await React.act(async () => {
          root.unmount();
        });
      }
    });
  });
});
