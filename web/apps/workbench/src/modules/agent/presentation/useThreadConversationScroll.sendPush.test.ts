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
  resolveInFlightInputKey,
  shouldTriggerSendGpuPush,
  useThreadConversationScroll,
} = await import("./useThreadConversationScroll.ts");
const { compensateTranscriptLayoutInScope } = await import("../../../shared/chat/layoutScrollLock.ts");

interface RecordedAnimateCall {
  readonly keyframes: Keyframe[] | PropertyIndexedKeyframes | null;
  readonly options?: number | KeyframeAnimationOptions;
  readonly cancelCount: { value: number };
}

function createFakeFlowElement(domWindow: Window): {
  content: HTMLElement;
  flow: HTMLElement;
  calls: RecordedAnimateCall[];
} {
  const content = domWindow.document.createElement("div");
  content.className = "chat-column";
  const flow = domWindow.document.createElement("div");
  flow.className = "chat-column__flow";
  content.appendChild(flow);

  const calls: RecordedAnimateCall[] = [];
  (flow as unknown as { animate: HTMLElement["animate"] }).animate = ((
    keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
    options?: number | KeyframeAnimationOptions,
  ) => {
    const cancelCount = { value: 0 };
    calls.push({ keyframes, options, cancelCount });
    return {
      onfinish: null,
      oncancel: null,
      cancel() {
        cancelCount.value += 1;
      },
    } as unknown as Animation;
  }) as HTMLElement["animate"];

  return { content, flow, calls };
}

async function withDomEnv<T>(run: (dom: InstanceType<typeof JSDOM>) => Promise<T> | T): Promise<T> {
  const dom = new JSDOM("<!doctype html><html><body><main></main></body></html>", {
    url: "https://dokod.local/",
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
  ] as const;
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const key of keys) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }

  const activeTimers = new Set<ReturnType<typeof setTimeout>>();
  const win = dom.window as unknown as Window & Record<string, unknown>;
  win.matchMedia = () => ({ matches: false }) as MediaQueryList;
  win.requestAnimationFrame = () => 1;
  win.cancelAnimationFrame = () => {};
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

  Object.defineProperty(globalThis, "window", { value: win, configurable: true, writable: true });
  Object.defineProperty(globalThis, "document", { value: dom.window.document, configurable: true, writable: true });
  Object.defineProperty(globalThis, "HTMLElement", { value: dom.window.HTMLElement, configurable: true, writable: true });
  Object.defineProperty(globalThis, "Element", { value: dom.window.Element, configurable: true, writable: true });
  Object.defineProperty(globalThis, "Node", { value: dom.window.Node, configurable: true, writable: true });
  Object.defineProperty(globalThis, "MutationObserver", { value: dom.window.MutationObserver, configurable: true, writable: true });
  Object.defineProperty(globalThis, "ResizeObserver", { value: undefined, configurable: true, writable: true });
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

  try {
    return await run(dom);
  } finally {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    for (const id of activeTimers) clearTimeout(id);
    activeTimers.clear();
    for (const key of keys) {
      const desc = saved.get(key);
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  }
}

describe("choice-pill send-push animation suppression", () => {

  it("snaps to live bottom without GPU push when normal send, delayed queue send, or retry exits historyFocus", async () => {
    await withDomEnv((dom) => {
      const rafQueue = new Map<number, FrameRequestCallback>();
      let nextRafId = 1;
      const win = dom.window as unknown as Window;
      win.requestAnimationFrame = (cb: FrameRequestCallback) => {
        const id = nextRafId++;
        rafQueue.set(id, cb);
        return id;
      };
      win.cancelAnimationFrame = (id: number) => {
        rafQueue.delete(id);
      };
      globalThis.requestAnimationFrame = win.requestAnimationFrame;
      globalThis.cancelAnimationFrame = win.cancelAnimationFrame;
      const flushFrames = (maxFrames = 60) => {
        let now = 0;
        for (let i = 0; i < maxFrames && rafQueue.size > 0; i += 1) {
          const pending = [...rafQueue.entries()];
          rafQueue.clear();
          now += 16.67;
          for (const [, cb] of pending) cb(now);
        }
      };

      const container = dom.window.document.querySelector("main")!;
      const root = createRoot(container);
      const service = { store: { thread: { id: "thread-exit-history-focus-send" } } } as never;

      let viewportScrollHeight = 2000;
      let capturedViewport: HTMLDivElement | null = null;
      let capturedContent: HTMLDivElement | null = null;
      let latestMode: "following" | "detached" = "detached";
      const animateCalls: number[] = [];

      function Harness(props: {
        detachedOverride: boolean;
        pendingNormalInputKey: string;
        pendingQueueInputKey: string;
        liveTailSnapRevision: number;
        contentRevision: string;
        followTarget?: "bottom" | "newest-run";
      }) {
        const scroll = useThreadConversationScroll(
          service,
          true,
          0,
          props.pendingNormalInputKey,
          true,
          props.detachedOverride,
          {
            followTarget: props.followTarget ?? "newest-run",
            pendingQueueInputKey: props.pendingQueueInputKey,
            liveTailSnapRevision: props.liveTailSnapRevision,
            contentRevision: props.contentRevision,
          },
        );
        latestMode = scroll.followEndMode;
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
                  get: () => viewportScrollHeight,
                  configurable: true,
                });
                el.scrollTop = 200;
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
            React.createElement("div", {
              className: "chat-column__flow",
              ref: (el: HTMLDivElement | null) => {
                if (!el) return;
                el.animate = (() => {
                  animateCalls.push(1);
                  return { cancel() {}, onfinish: null, oncancel: null } as unknown as Animation;
                }) as unknown as Element["animate"];
              },
            }),
          ),
        );
      }

      try {
        // 1. Normal send exiting historyFocus in the same commit: snaps immediately without GPU push.
        flushSync(() => {
          root.render(
            React.createElement(Harness, {
              detachedOverride: true,
              pendingNormalInputKey: "",
              pendingQueueInputKey: "",
              liveTailSnapRevision: 0,
              contentRevision: "0",
            }),
          );
        });
        assert.equal(latestMode, "detached");
        assert.equal((capturedViewport as HTMLDivElement | null)?.scrollTop, 200);

        viewportScrollHeight = 2400;
        flushSync(() => {
          root.render(
            React.createElement(Harness, {
              detachedOverride: false,
              pendingNormalInputKey: "normal-from-history",
              pendingQueueInputKey: "",
              liveTailSnapRevision: 1,
              contentRevision: "1",
            }),
          );
        });
        assert.equal(latestMode, "following");
        assert.equal((capturedViewport as HTMLDivElement | null)?.scrollTop, 1800);
        assert.equal((capturedContent as HTMLDivElement | null)?.dataset.sendPush, undefined);
        assert.equal(animateCalls.length, 0);

        // 2. Re-enter historyFocus far from bottom, then submit a queue-mode send whose
        //    queuedInputs confirmation arrives on a LATER commit (or retrySend reusing an ID).
        flushSync(() => {
          root.render(
            React.createElement(Harness, {
              detachedOverride: true,
              pendingNormalInputKey: "",
              pendingQueueInputKey: "",
              liveTailSnapRevision: 1,
              contentRevision: "2",
              followTarget: "bottom",
            }),
          );
        });
        if (capturedViewport) (capturedViewport as HTMLDivElement).scrollTop = 180;
        assert.equal(latestMode, "detached");

        // Commit A: historyFocus exits and liveTailSnapRevision increments BEFORE queuedInputs updates.
        viewportScrollHeight = 2500;
        flushSync(() => {
          root.render(
            React.createElement(Harness, {
              detachedOverride: false,
              pendingNormalInputKey: "",
              pendingQueueInputKey: "",
              liveTailSnapRevision: 2,
              contentRevision: "3",
              followTarget: "bottom",
            }),
          );
        });
        assert.equal(latestMode, "following");
        assert.equal((capturedViewport as HTMLDivElement | null)?.scrollTop, 1900);

        // Commit B: server confirms the queued input on a later commit -> stays following and chases to tail.
        viewportScrollHeight = 2640;
        flushSync(() => {
          root.render(
            React.createElement(Harness, {
              detachedOverride: false,
              pendingNormalInputKey: "",
              pendingQueueInputKey: "queued-from-history",
              liveTailSnapRevision: 2,
              contentRevision: "4",
              followTarget: "bottom",
            }),
          );
        });
        flushFrames();
        assert.equal(latestMode, "following");
        assert.equal((capturedViewport as HTMLDivElement | null)?.scrollTop, 2040);
      } finally {
        flushSync(() => {
          root.unmount();
        });
      }
    });
  });
});

describe("useThreadConversationScroll after a failed send", () => {
  // A Router reply taller than the viewport: its prompt sits at 900px and the
  // conversation ends at 2000px, so anchoring to that prompt would scroll up to 876.
  interface TestInput {
    readonly id: string;
    readonly status: "sending" | "accepted" | "failed";
    readonly deliveryMode: "auto";
  }
  const input = (id: string, status: TestInput["status"]): TestInput => ({ id, status, deliveryMode: "auto" });

  async function withRouterConversation(
    run: (view: {
      readonly viewport: () => HTMLElement;
      readonly render: (input: {
        readonly inputs: readonly TestInput[];
        readonly acceptedInputRevision?: number;
        readonly scrollHeight: number;
        readonly latestUserTop: number;
      }) => void;
      /** The composer growing back with the draft re-aligns the conversation. */
      readonly resize: () => void;
    }) => void,
  ) {
    await withDomEnv((dom) => {
      const root = createRoot(dom.window.document.querySelector("main")!);
      const service = { store: { thread: { id: "thread-failed-send" } } } as never;
      let scrollHeight = 2000;
      let latestUserTop = 900;
      let viewport: HTMLElement | null = null;
      const rect = (top: number, height: number) =>
        ({ top, bottom: top + height, height, left: 0, right: 700, width: 700 }) as DOMRect;
      const latestUser = dom.window.document.createElement("div");
      dom.window.document.body.appendChild(latestUser);
      latestUser.getBoundingClientRect = () => rect(latestUserTop - viewport!.scrollTop, 60);
      const restoreHandleRef = {
        current: {
          getLatestUserMessageElement: () => latestUser,
          hasLaterRows: () => false,
          snapToLiveTail: () => {},
        },
      } as never;

      function Harness(props: {
        inputs: readonly TestInput[];
        acceptedInputRevision: number;
      }) {
        const pending = props.inputs.map((item) => item.id).join("\u0000");
        const scroll = useThreadConversationScroll(
          service,
          true,
          props.acceptedInputRevision,
          pending,
          true,
          false,
          {
            followTarget: "newest-run",
            restoreHandleRef,
            pendingNoPushInputKey: pending,
            inFlightInputKey: resolveInFlightInputKey(props.inputs),
          },
        );
        return React.createElement(
          "div",
          {
            ref: (el: HTMLDivElement | null) => {
              scroll.viewportRef.current = el;
              if (!el || el === viewport) return;
              viewport = el;
              Object.defineProperty(el, "clientHeight", { value: 600, configurable: true });
              Object.defineProperty(el, "scrollHeight", { get: () => scrollHeight, configurable: true });
              el.getBoundingClientRect = () => rect(0, 600);
              el.scrollTop = 1400;
            },
          },
          React.createElement("div", { ref: scroll.contentRef }),
        );
      }

      try {
        run({
          viewport: () => viewport!,
          render: (next) => {
            scrollHeight = next.scrollHeight;
            latestUserTop = next.latestUserTop;
            flushSync(() => {
              root.render(
                React.createElement(Harness, {
                  inputs: next.inputs,
                  acceptedInputRevision: next.acceptedInputRevision ?? 0,
                }),
              );
            });
            // Browsers clamp scrollTop when the content gets shorter.
            viewport!.scrollTop = Math.min(viewport!.scrollTop, scrollHeight - 600);
          },
          resize: () => compensateTranscriptLayoutInScope(window.document.body),
        });
      } finally {
        flushSync(() => root.unmount());
      }
    });
  }

  const settled = { inputs: [], scrollHeight: 2000, latestUserTop: 900 };
  const sending = { inputs: [input("in-1", "sending")], scrollHeight: 2090, latestUserTop: 2010 };

  it("keeps a reader at the end there when the sent bubble is withdrawn", async () => {
    await withRouterConversation(({ viewport, render, resize }) => {
      render(settled);
      render(sending);
      assert.equal(viewport().scrollTop, 1490);

      render(settled);
      resize();
      assert.equal(viewport().scrollTop, 1400);
    });
  });

  it("leaves a reader who scrolled up while sending where they are", async () => {
    await withRouterConversation(({ viewport, render, resize }) => {
      render(settled);
      render(sending);
      viewport().dispatchEvent(new window.WheelEvent("wheel", { deltaY: -300 }));
      viewport().scrollTop = 1100;

      render(settled);
      resize();
      assert.equal(viewport().scrollTop, 1100);
    });
  });

  it("still anchors a long reply to its prompt once the send was accepted", async () => {
    await withRouterConversation(({ viewport, render, resize }) => {
      render(settled);
      render(sending);
      render({ ...sending, inputs: [input("in-1", "accepted")], acceptedInputRevision: 1 });
      // The accepted input leaves the pending list when its message arrives.
      render({ ...sending, inputs: [], acceptedInputRevision: 1 });

      render({ inputs: [], acceptedInputRevision: 1, scrollHeight: 3200, latestUserTop: 2010 });
      resize();
      assert.equal(viewport().scrollTop, 1986);
    });
  });

  // An input whose upload failed stays pending so the user can edit or remove it.
  const kept = input("in-kept", "failed");

  it("keeps the reader at the end while an earlier failed upload waits in the queue", async () => {
    await withRouterConversation(({ viewport, render, resize }) => {
      render({ ...settled, inputs: [kept] });
      render({ ...sending, inputs: [kept, input("in-1", "sending")] });

      render({ ...settled, inputs: [kept] });
      resize();
      assert.equal(viewport().scrollTop, 1400);
    });
  });

  it("does not take removing a failed upload for a withdrawn send", async () => {
    await withRouterConversation(({ viewport, render, resize }) => {
      render({ ...settled, inputs: [kept] });
      render({ ...sending, inputs: [kept, input("in-1", "sending")] });
      render({ ...sending, inputs: [kept], acceptedInputRevision: 1 });
      render({ ...sending, inputs: [], acceptedInputRevision: 1 });

      render({ inputs: [], acceptedInputRevision: 1, scrollHeight: 3200, latestUserTop: 2010 });
      resize();
      assert.equal(viewport().scrollTop, 1986);
    });
  });
});

describe("createConversationScrollHost user downward scroll progression", () => {
  it("reports genuine user downward scroll and live-bottom arrival while ignoring auto-follow growth, overscroll, smooth jump, and stale intents", async () => {
    await withDomEnv(() => {
      let nowMs = 1_000;
      let scrollHeight = 3000;
      let detachedOverride = false;
      let hasLaterRows = false;
      const events: Array<{ readonly reachedLiveBottom: boolean }> = [];
      const host = createConversationScrollHost({
        getViewport: () => null,
        getContent: () => null,
        isVisible: () => true,
        isDetachedOverride: () => detachedOverride,
        getFollowTarget: () => "bottom",
        hasLaterRows: () => hasLaterRows,
        getLatestUserMessageElement: () => null,
        modeChanged: () => {},
        onUserDownwardScroll: (event) => events.push(event),
        now: () => nowMs,
        initialMode: "detached",
      });
      const step = (dt: number, scrollTop: number, nextHeight = scrollHeight) => {
        nowMs += dt;
        scrollHeight = nextHeight;
        host.scrollObserved({ scrollTop, scrollHeight, clientHeight: 600 });
      };
      const syncAt = (scrollTop: number, nextHeight = scrollHeight) => {
        scrollHeight = nextHeight;
        host.syncObservedGeometry({ scrollTop, scrollHeight, clientHeight: 600 });
      };

      syncAt(1000, 3000);

      // 1. No user intent (e.g. scroll anchoring) -> ignored.
      step(50, 1120, 3120);
      assert.deepEqual(events, []);

      // 2. Wheel downward + inertial coasting refreshes TTL.
      host.scrollIntent("toward-end");
      step(200, 1400);
      step(400, 1800);
      assert.deepEqual(events, [{ reachedLiveBottom: false }, { reachedLiveBottom: false }]);

      // 3. Stale intent expires after TTL; scrollend clears immediately.
      step(700, 1900, 3220);
      host.scrollIntent("toward-end");
      host.clearScrollIntent();
      step(20, 1950, 3270);
      assert.equal(events.length, 2);

      // 4. Touch drag keeps inertial momentum; upward scroll disarms it immediately.
      host.touchIntent(true);
      step(30, 2100);
      host.touchIntent(false);
      step(100, 2250);
      assert.equal(events.length, 4);
      step(30, 2150);
      step(30, 2220);
      assert.equal(events.length, 4);

      // 5. Reaching live bottom reports reachedLiveBottom: true unless in historyFocus.
      detachedOverride = true;
      host.scrollIntent("toward-end");
      step(30, 2670);
      assert.deepEqual(events.at(-1), { reachedLiveBottom: false });

      detachedOverride = false;
      syncAt(2400);
      host.scrollIntent("toward-end");
      step(30, 2670);
      assert.deepEqual(events.at(-1), { reachedLiveBottom: true });

      // 6. Elastic overscroll and streaming growth while parked at bottom -> ignored.
      host.scrollIntent("toward-end");
      step(20, 2710);
      step(20, 2730, 3330);
      assert.equal(events.length, 6);

      // 7. Pointer scrollbar drag ends on pointerup (no inertial tail); smooth jump ignored.
      syncAt(1500);
      host.pointerIntent(true);
      step(20, 1700);
      assert.equal(events.length, 7);
      host.pointerIntent(false);
      step(20, 1850, 3480);
      host.beginSmoothJumpToEnd();
      step(20, 2730);
      assert.equal(events.length, 7);

      // 8. Virtualized later rows block reachedLiveBottom until tail window is mounted.
      hasLaterRows = true;
      syncAt(2200);
      host.scrollIntent("toward-end");
      step(20, 2880);
      assert.deepEqual(events.at(-1), { reachedLiveBottom: false });
      host.dispose();
    });
  });

  it("resumes following live bottom after pointerup following a simple click", async () => {
    await withDomEnv(async (dom) => {
      const rafQueue = new Map<number, FrameRequestCallback>();
      let nextRafId = 1;
      let frameNow = 0;
      const win = dom.window as unknown as Window;
      win.requestAnimationFrame = (cb: FrameRequestCallback) => {
        const id = nextRafId++;
        rafQueue.set(id, cb);
        return id;
      };
      win.cancelAnimationFrame = (id: number) => {
        rafQueue.delete(id);
      };
      globalThis.requestAnimationFrame = win.requestAnimationFrame;
      globalThis.cancelAnimationFrame = win.cancelAnimationFrame;

      const flushFrames = (maxFrames = 60) => {
        for (let i = 0; i < maxFrames && rafQueue.size > 0; i += 1) {
          const pending = [...rafQueue.entries()];
          rafQueue.clear();
          frameNow += 16.67;
          for (const [, cb] of pending) cb(frameNow);
        }
      };

      let scrollTop = 400;
      const viewport = {
        get scrollTop() { return scrollTop; },
        set scrollTop(value: number) { scrollTop = value; },
        scrollHeight: 1000,
        clientHeight: 500,
        dataset: {} as Record<string, string>,
      } as unknown as HTMLElement;

      const host = createConversationScrollHost({
        getViewport: () => viewport,
        getContent: () => null,
        getFollowTarget: () => "bottom",
        isVisible: () => true,
        isDetachedOverride: () => false,
        hasLaterRows: () => false,
        getLatestUserMessageElement: () => null,
        modeChanged: () => {},
        initialMode: "following",
      });
      host.setReady(true);
      assert.equal(scrollTop, 500);
      // Simulate a click (pointerdown -> pointerup) while in following mode with
      // content growth that occurred before pointerup.
      host.pointerIntent(true);
      (viewport as { scrollHeight: number }).scrollHeight = 1200;
      host.layoutChanged();
      assert.equal(scrollTop, 500);
      host.pointerIntent(false);
      assert.equal(host.isChasing(), true);
      flushFrames();
      assert.equal(scrollTop, 700);
      assert.equal(host.isChasing(), false);
      host.dispose();
    });
  });
});
