import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const requireFromWeb = createRequire(
  new URL("../../../../../package.json", import.meta.url),
);
const esbuild = requireFromWeb("esbuild") as {
  transformSync(
    input: string,
    options: { loader: "tsx"; format: "esm"; jsx: "automatic" },
  ): { code: string };
};

const MOTION_STUB_URL =
  "data:text/javascript,export function prefersReducedMotion(){return false;}";
const CHAT_LAYOUT_STUB_URL =
  "data:text/javascript,export function isElementInHiddenPane(){return false;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@dokod/ui-system/motion") {
      return { url: MOTION_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/ChatLayout") || specifier === "./ChatLayout") {
      return { url: CHAT_LAYOUT_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/i18n")) {
      return { url: new URL("../../i18n/runtime.ts", import.meta.url).href, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [
        `${base.href}.ts`,
        `${base.href}.tsx`,
        `${base.href}/index.ts`,
      ]) {
        if (existsSync(fileURLToPath(candidate))) {
          return {
            url: pathToFileURL(fileURLToPath(candidate)).href,
            shortCircuit: true,
          };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".tsx")) {
      const source = readFileSync(fileURLToPath(url), "utf8");
      const transformed = esbuild.transformSync(source, {
        loader: "tsx",
        format: "esm",
        jsx: "automatic",
      });
      return { format: "module", source: transformed.code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const {
  computeRevealPinAdjustment,
  evaluateRevealGlideRetarget,
  isProgrammaticRevealActive,
  isProgrammaticRevealGlideActive,
  isProgrammaticRevealPinActive,
  planRevealScrollMotion,
  runRevealScrollGlide,
  shouldRunPostHydrateReveal,
  startRevealElementPin,
  stepRevealGlideFrame,
} = await import("./revealScrollMotion.ts");

const {
  STALLED_LOCAL_WINDOW_EDGE_PX,
  hasScrollableDescendantInDirection,
  isInteractiveKeyTargetForEdgeExpand,
  resolveLocalWindowEdgeExpandDirection,
} = await import("./transcriptWindow.ts");

const { createConversationScrollHost } = await import(
  "../../modules/agent/presentation/useThreadConversationScroll.ts"
);

const { TranscriptScrollAnchorBoundary } = await import(
  "./ConversationMessagesInsertFlipBoundary.tsx"
);

interface MockRow {
  readonly dataset: Record<string, string | undefined>;
  readonly offsetParent: unknown;
  offsetTop: number;
  offsetHeight: number;
  width: number;
  isConnected: boolean;
  querySelectorAll(): [];
  getBoundingClientRect(): DOMRect;
}

function createAnchorDomFixture() {
  const viewport = {
    clientHeight: 600,
    scrollTop: 1000,
    scrollHeight: 4000,
    dataset: {} as Record<string, string | undefined>,
    isConnected: true,
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect(): DOMRect {
      return {
        top: 0,
        bottom: this.clientHeight,
        left: 0,
        right: 800,
        width: 800,
        height: this.clientHeight,
        x: 0,
        y: 0,
        toJSON() {
          return {};
        },
      };
    },
  };

  let rows: MockRow[] = [];
  const list = {
    getBoundingClientRect(): DOMRect {
      const top = -viewport.scrollTop;
      return {
        top,
        bottom: top + viewport.scrollHeight,
        left: 0,
        right: 800,
        width: 800,
        height: viewport.scrollHeight,
        x: 0,
        y: top,
        toJSON() {
          return {};
        },
      };
    },
    querySelectorAll(): MockRow[] {
      return rows;
    },
    querySelector(selector: string): MockRow | null {
      const match = selector.match(/data-row-key="([^"]+)"/);
      if (!match) return null;
      return rows.find((r) => r.dataset.rowKey === match[1]) ?? null;
    },
    setRows(specs: ReadonlyArray<{ key: string; top: number; height: number }>) {
      rows = specs.map((spec) => ({
        dataset: { rowKey: spec.key },
        offsetParent: list,
        offsetTop: spec.top,
        offsetHeight: spec.height,
        width: 720,
        isConnected: true,
        querySelectorAll: () => [],
        getBoundingClientRect(): DOMRect {
          const top = list.getBoundingClientRect().top + this.offsetTop;
          return {
            top,
            bottom: top + this.offsetHeight,
            left: 0,
            right: this.width,
            width: this.width,
            height: this.offsetHeight,
            x: 0,
            y: top,
            toJSON() {
              return {};
            },
          };
        },
      }));
    },
  };

  return { viewport, list };
}

describe("revealScrollMotion & locate regression suite", () => {
  it("lands cross-window locates cleanly in one pass without subtracting old-window coordinates or staging reverse glides", () => {
    // Cross-window jump already aligned by jumpToRowBeforePaint: zero extra write,
    // no reverse glide even if the previous window had a completely different scrollTop.
    const alreadyAlignedPlan = planRevealScrollMotion({
      currentScrollTop: 1200,
      destTop: 1200,
      maxScrollTop: 6000,
      visibleSpanHeight: 700,
      animate: true,
      reducedMotion: false,
      windowChanged: true,
      canAnimateFrame: true,
    });
    assert.deepEqual(alreadyAlignedPlan, {
      mode: "instant",
      destTop: 1200,
      needsWrite: false,
    });

    // If the target shifted after expand/hydration in the new window, perform a single
    // direct adjustment without any rollback to stageTop.
    const shiftedCrossWindowPlan = planRevealScrollMotion({
      currentScrollTop: 1200,
      destTop: 1320,
      maxScrollTop: 6000,
      visibleSpanHeight: 700,
      animate: true,
      reducedMotion: false,
      windowChanged: true,
      canAnimateFrame: true,
    });
    assert.deepEqual(shiftedCrossWindowPlan, {
      mode: "instant",
      destTop: 1320,
      needsWrite: true,
    });

    // Same-window near jump starts directly from live currentScrollTop with no rollback stageTop.
    const sameWindowNearPlan = planRevealScrollMotion({
      currentScrollTop: 1050,
      destTop: 1650,
      maxScrollTop: 6000,
      visibleSpanHeight: 700,
      animate: true,
      reducedMotion: false,
      windowChanged: false,
      canAnimateFrame: true,
    });
    assert.equal(sameWindowNearPlan.mode, "glide");
    assert.equal(sameWindowNearPlan.stageTop, null);
    assert.equal(sameWindowNearPlan.startTop, 1050);
    assert.equal(sameWindowNearPlan.destTop, 1650);

    // Same-window far jump still plans a forward directional stage + smooth glide.
    const sameWindowFarPlan = planRevealScrollMotion({
      currentScrollTop: 400,
      destTop: 4200,
      maxScrollTop: 6000,
      visibleSpanHeight: 700,
      animate: true,
      reducedMotion: false,
      windowChanged: false,
      canAnimateFrame: true,
    });
    assert.equal(sameWindowFarPlan.mode, "glide");
    assert.ok(sameWindowFarPlan.stageTop !== null);
    assert.ok(sameWindowFarPlan.stageTop < sameWindowFarPlan.destTop);
    assert.equal(sameWindowFarPlan.destTop, 4200);
  });

  it("keeps detached mode intact across both glide and pin when scrollObserved sweeps past live bottom", () => {
    const viewport = {
      scrollTop: 200,
      scrollHeight: 3000,
      clientHeight: 600,
      dataset: {} as Record<string, string | undefined>,
      removeAttribute: () => {},
    };
    const modeTransitions: Array<"following" | "detached"> = [];
    const host = createConversationScrollHost({
      getViewport: () => viewport as unknown as HTMLElement,
      getContent: () => null,
      isVisible: () => true,
      isStreaming: () => false,
      getFollowTarget: () => "newest-run",
      hasLaterRows: () => false,
      getLatestUserMessageElement: () => null,
      modeChanged: (next) => {
        modeTransitions.push(next);
      },
      initialMode: "detached",
    });
    host.setReady(true);

    // 1. During programmatic glide sweeping all the way to live bottom (scrollTop=2400):
    //    must NEVER flip detached -> following!
    viewport.dataset.chatProgrammaticGlide = "true";
    assert.equal(isProgrammaticRevealGlideActive(viewport), true);
    assert.equal(isProgrammaticRevealActive(viewport), true);

    host.scrollObserved({ scrollTop: 1200, scrollHeight: 3000, clientHeight: 600 });
    host.scrollObserved({ scrollTop: 2400, scrollHeight: 3000, clientHeight: 600 });
    assert.equal(host.getSnapshot(), "detached");
    assert.deepEqual(modeTransitions, []);

    // 2. Transition to 280ms reveal pin at live bottom:
    //    pin ResizeObserver scrollTop adjustments must STILL NOT flip detached -> following!
    delete viewport.dataset.chatProgrammaticGlide;
    viewport.dataset.chatRevealPin = "true";
    assert.equal(isProgrammaticRevealPinActive(viewport), true);
    assert.equal(isProgrammaticRevealActive(viewport), true);

    host.scrollObserved({ scrollTop: 2398, scrollHeight: 3000, clientHeight: 600 });
    host.scrollObserved({ scrollTop: 2400, scrollHeight: 3000, clientHeight: 600 });
    assert.equal(host.getSnapshot(), "detached");
    assert.deepEqual(modeTransitions, []);

    // 3. Once BOTH glide and pin finish, genuine user downward scroll reaching live bottom
    //    cleanly re-attaches to following.
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      setTimeout: () => 1,
      clearTimeout: () => {},
      matchMedia: () => ({ matches: false }),
    };
    try {
      delete viewport.dataset.chatRevealPin;
      assert.equal(isProgrammaticRevealActive(viewport), false);
      host.scrollObserved({ scrollTop: 2350, scrollHeight: 3000, clientHeight: 600 });
      host.scrollIntent("toward-end");
      host.scrollObserved({ scrollTop: 2400, scrollHeight: 3000, clientHeight: 600 });
      assert.equal(host.getSnapshot(), "following");
      assert.deepEqual(modeTransitions, ["following"]);
    } finally {
      host.dispose();
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  });

  it("yields detached anchor compensation during glide and pin while preserving head-prepend firstMountedKeyChanged compensation", () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      setTimeout: () => 1,
      clearTimeout: () => {},
      addEventListener() {},
      removeEventListener() {},
    };
    try {
      const { viewport, list } = createAnchorDomFixture();
      list.setRows([
        { key: "r1", top: 0, height: 1000 },
        { key: "r2", top: 1000, height: 400 },
        { key: "r3", top: 1400, height: 600 },
      ]);

      const baseProps = {
        threadId: "t1",
        visible: true,
        followEndMode: "detached" as const,
        expansionKey: "e0",
        firstMountedKey: "r1",
        windowJumpRevision: 0,
        listRef: { current: list as unknown as HTMLDivElement },
        getViewport: () => viewport as unknown as HTMLElement,
        children: null,
      };

      const boundary = new TranscriptScrollAnchorBoundary(baseProps);

      // 1. During active glide with SAME firstMountedKey: routine detached compensation
      //    must yield (return null) and never mutate viewport.scrollTop.
      viewport.dataset.chatProgrammaticGlide = "true";
      const glideDetachedSnap = boundary.getSnapshotBeforeUpdate(baseProps);
      assert.equal(glideDetachedSnap, null);

      // 2. During active pin with SAME firstMountedKey: routine detached compensation
      //    must ALSO yield on both getSnapshotBeforeUpdate AND componentDidUpdate.
      delete viewport.dataset.chatProgrammaticGlide;
      viewport.dataset.chatRevealPin = "true";
      const pinDetachedSnap = boundary.getSnapshotBeforeUpdate(baseProps);
      assert.equal(pinDetachedSnap, null);

      list.setRows([
        { key: "r1", top: 0, height: 1300 },
        { key: "r2", top: 1300, height: 400 },
        { key: "r3", top: 1700, height: 600 },
      ]);
      const scrollTopBeforePinUpdate = viewport.scrollTop;
      boundary.componentDidUpdate(
        baseProps,
        {},
        {
          candidates: [{ key: "r2", offsetFromViewportTop: 0 }],
          scrollTop: 1000,
          maxScrollTop: 3400,
          scrollHeight: 4000,
          clientHeight: 600,
        },
      );
      assert.equal(viewport.scrollTop, scrollTopBeforePinUpdate);

      // 3. During active pin when an older page arrives and changes firstMountedKey
      //    (head prepend + equal-height tail trim -> total list height unchanged so
      //    ResizeObserver does not fire): commit-phase anchor compensation MUST still
      //    capture and compensate synchronously so the pinned row does not jump!
      viewport.scrollTop = 1000;
      list.setRows([
        { key: "r1", top: 0, height: 1000 },
        { key: "r2", top: 1000, height: 400 },
        { key: "r3", top: 1400, height: 600 },
      ]);
      let anchorCompensatedCount = 0;
      const headPrependProps = {
        ...baseProps,
        firstMountedKey: "r0",
        onAnchorCompensated: () => {
          anchorCompensatedCount += 1;
        },
      };
      (boundary as unknown as { props: typeof headPrependProps }).props =
        headPrependProps;
      const headPrependSnap = boundary.getSnapshotBeforeUpdate(baseProps);
      assert.ok(headPrependSnap !== null);
      // Equal-height tail trim keeps scrollHeight identical while shifting r2 down +300px.
      list.setRows([
        { key: "r0", top: 0, height: 300 },
        { key: "r1", top: 300, height: 1000 },
        { key: "r2", top: 1300, height: 400 },
        { key: "r3", top: 1700, height: 300 },
      ]);
      boundary.componentDidUpdate(baseProps, {}, headPrependSnap);
      assert.equal(viewport.scrollTop, 1300);
      assert.equal(anchorCompensatedCount, 1);

      boundary.componentWillUnmount();
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  });

  it("re-resolves hydrated search/quote subtargets mid-glide and on the final frame instead of stopping at the fallback row top", async () => {
    const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
    const viewport = {
      scrollTop: 0,
      scrollHeight: 4000,
      clientHeight: 600,
      dataset: {} as Record<string, string | undefined>,
      getBoundingClientRect: () => ({ top: 0, width: 800, height: 600 }),
      addEventListener(type: string, fn: EventListenerOrEventListenerObject) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: EventListenerOrEventListenerObject) {
        listeners.get(type)?.delete(fn);
      },
    };

    const rowTarget = { kind: "row", top: 1000, connected: true };
    const hydratedSubtarget = { kind: "match", top: 1520, connected: true };
    let hydrated = false;

    let nowMs = 0;
    let nextRafId = 1;
    const rafQueue = new Map<number, (now: number) => void>();
    const flushFrame = (dtMs: number) => {
      nowMs += dtMs;
      const entries = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, cb] of entries) cb(nowMs);
    };

    const finishes: Array<{ outcome: string; reason: string }> = [];
    const controller = new AbortController();

    const runner = runRevealScrollGlide({
      viewport,
      container: {},
      initialTarget: rowTarget,
      initialDestTop: rowTarget.top,
      initialDurationMs: 160,
      signal: controller.signal,
      isTargetConnected: (t): t is typeof rowTarget => Boolean(t?.connected),
      // Even though `rowTarget` stays connected after hydration, `resolveTarget`
      // now returns the deeper search hit / quote fragment inside the full body.
      resolveTarget: () => (hydrated ? hydratedSubtarget : rowTarget),
      computeDestTop: (t) => t.top,
      onWriteScrollTop: (nextTop) => {
        viewport.scrollTop = nextTop;
      },
      onFinish: (outcome, reason) => {
        finishes.push({ outcome, reason });
      },
      requestAnimationFrame: (cb) => {
        const id = nextRafId++;
        rafQueue.set(id, cb);
        return id;
      },
      cancelAnimationFrame: (id) => {
        rafQueue.delete(id);
      },
      now: () => nowMs,
      createResizeObserver: () => ({
        observe() {},
        disconnect() {},
      }),
    });

    assert.equal(viewport.dataset.chatProgrammaticGlide, "true");

    // Advance halfway toward the truncated row top (1000).
    flushFrame(80);
    assert.ok(viewport.scrollTop > 700 && viewport.scrollTop < 1000);

    // Body hydrates mid-glide without disconnecting `rowTarget` (and even if no
    // ResizeObserver event fires, the final frame MUST still re-resolve!).
    hydrated = true;

    // Hit original end (160ms): final frame re-resolves hydratedSubtarget (1520)
    // and smoothly re-curves instead of stopping at rowTarget (1000).
    flushFrame(80);
    assert.equal(finishes.length, 0);
    assert.equal(viewport.dataset.chatProgrammaticGlide, "true");

    // Step smoothly through the retargeted curve to completion.
    let guard = 0;
    while (rafQueue.size > 0 && guard < 30) {
      guard += 1;
      flushFrame(16);
    }

    const outcome = await runner.promise;
    assert.equal(outcome, "smooth");
    assert.deepEqual(finishes, [{ outcome: "smooth", reason: "smooth" }]);
    assert.equal(viewport.dataset.chatProgrammaticGlide, undefined);
    assert.ok(
      Math.abs(viewport.scrollTop - hydratedSubtarget.top) <= 1.5,
      `expected landing near ${hydratedSubtarget.top}, got ${viewport.scrollTop}`,
    );
  });

  it("cleans up chatProgrammaticGlide and observers via try/finally if a glide frame callback throws", async () => {
    const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
    const viewport = {
      scrollTop: 0,
      scrollHeight: 4000,
      clientHeight: 600,
      dataset: {} as Record<string, string | undefined>,
      getBoundingClientRect: () => ({ top: 0, width: 800, height: 600 }),
      addEventListener(type: string, fn: EventListenerOrEventListenerObject) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: EventListenerOrEventListenerObject) {
        listeners.get(type)?.delete(fn);
      },
    };
    const target = { top: 800, connected: true };
    let observerDisconnected = false;
    let pendingStep: ((now: number) => void) | null = null;
    const finishes: Array<{ outcome: string; reason: string }> = [];

    const runner = runRevealScrollGlide({
      viewport,
      container: {},
      initialTarget: target,
      initialDestTop: 800,
      initialDurationMs: 160,
      signal: new AbortController().signal,
      isTargetConnected: (t): t is typeof target => Boolean(t?.connected),
      resolveTarget: () => {
        throw new Error("simulated DOM read failure");
      },
      computeDestTop: (t) => t.top,
      onWriteScrollTop: (nextTop) => {
        viewport.scrollTop = nextTop;
      },
      onFinish: (outcome, reason) => {
        finishes.push({ outcome, reason });
      },
      requestAnimationFrame: (cb) => {
        pendingStep = cb;
        return 1;
      },
      cancelAnimationFrame: () => {},
      now: () => 0,
      createResizeObserver: () => ({
        observe() {},
        disconnect() {
          observerDisconnected = true;
        },
      }),
    });

    assert.equal(viewport.dataset.chatProgrammaticGlide, "true");
    // Trigger final frame where resolveTarget() throws.
    assert.throws(() => pendingStep!(160), /simulated DOM read failure/);

    // try/finally MUST clean up the dataset flag, observer, listeners, and promise.
    assert.equal(viewport.dataset.chatProgrammaticGlide, undefined);
    assert.equal(observerDisconnected, true);
    assert.equal(listeners.get("wheel")?.size ?? 0, 0);
    assert.deepEqual(finishes, [{ outcome: "cancelled", reason: "abort" }]);
    assert.equal(await runner.promise, "cancelled");
  });

  it("triggers local sliding-window expansion on explicit upward/downward wheel or key intent when clamped at scrollTop === 0 or bottom, while ignoring scrollable descendants and interactive key controls", () => {
    // Clamped at scrollTop === 0 after prefers-reduced-motion instant locate with earlier loaded rows:
    assert.equal(
      resolveLocalWindowEdgeExpandDirection({
        scrollTop: 0,
        scrollHeight: 2400,
        clientHeight: 600,
        earlierCount: 45,
        laterCount: 20,
        edgeThresholdPx: STALLED_LOCAL_WINDOW_EDGE_PX,
        intent: "up",
      }),
      "earlier",
    );
    // Away from the clamped boundary (e.g. scrollTop=120), explicit wheel does NOT
    // eagerly expand (native `scroll` handles it once without double-queueing).
    assert.equal(
      resolveLocalWindowEdgeExpandDirection({
        scrollTop: 120,
        scrollHeight: 2400,
        clientHeight: 600,
        earlierCount: 45,
        laterCount: 20,
        edgeThresholdPx: STALLED_LOCAL_WINDOW_EDGE_PX,
        intent: "up",
      }),
      null,
    );
    // Downward wheel while at scrollTop === 0 should not expand earlier rows.
    assert.equal(
      resolveLocalWindowEdgeExpandDirection({
        scrollTop: 0,
        scrollHeight: 2400,
        clientHeight: 600,
        earlierCount: 45,
        laterCount: 20,
        edgeThresholdPx: STALLED_LOCAL_WINDOW_EDGE_PX,
        intent: "down",
      }),
      null,
    );
    // No earlier loaded rows left: yields to server pagination.
    assert.equal(
      resolveLocalWindowEdgeExpandDirection({
        scrollTop: 0,
        scrollHeight: 2400,
        clientHeight: 600,
        earlierCount: 0,
        laterCount: 20,
        edgeThresholdPx: STALLED_LOCAL_WINDOW_EDGE_PX,
        intent: "up",
      }),
      null,
    );
    // Clamped at bottom edge with later loaded rows: downward intent expands later rows.
    assert.equal(
      resolveLocalWindowEdgeExpandDirection({
        scrollTop: 1800,
        scrollHeight: 2400,
        clientHeight: 600,
        earlierCount: 45,
        laterCount: 20,
        edgeThresholdPx: STALLED_LOCAL_WINDOW_EDGE_PX,
        intent: "down",
      }),
      "later",
    );

    // Scrollable descendant (e.g. tool output code block) that still has room to scroll
    // in the wheel direction MUST suppress outer transcript window expansion.
    const viewport = {
      scrollTop: 0,
      scrollHeight: 2400,
      clientHeight: 600,
      parentElement: null,
    };
    const codeBlock = {
      scrollTop: 80,
      scrollHeight: 600,
      clientHeight: 200,
      parentElement: viewport,
    };
    const textNodeInsideCode = { nodeType: 3, parentElement: codeBlock };
    const getOverflowY = (el: unknown) => (el === codeBlock ? "auto" : "visible");

    assert.equal(
      hasScrollableDescendantInDirection(textNodeInsideCode, viewport, "up", getOverflowY),
      true,
    );
    assert.equal(
      hasScrollableDescendantInDirection(codeBlock, viewport, "down", getOverflowY),
      true,
    );
    // Once the inner code block reaches its own top edge, upward wheel passes through.
    codeBlock.scrollTop = 0;
    assert.equal(
      hasScrollableDescendantInDirection(textNodeInsideCode, viewport, "up", getOverflowY),
      false,
    );
    // Once at its bottom edge, downward wheel passes through.
    codeBlock.scrollTop = 400;
    assert.equal(
      hasScrollableDescendantInDirection(codeBlock, viewport, "down", getOverflowY),
      false,
    );

    // Interactive key targets (buttons, links, inputs, ARIA buttons, contenteditable)
    // must NOT trigger outer transcript window expansion on Space / Arrow keys.
    assert.equal(isInteractiveKeyTargetForEdgeExpand({ tagName: "BUTTON" }), true);
    assert.equal(isInteractiveKeyTargetForEdgeExpand({ tagName: "A" }), true);
    assert.equal(isInteractiveKeyTargetForEdgeExpand({ tagName: "INPUT" }), true);
    assert.equal(isInteractiveKeyTargetForEdgeExpand({ tagName: "TEXTAREA" }), true);
    assert.equal(isInteractiveKeyTargetForEdgeExpand({ tagName: "SELECT" }), true);
    assert.equal(isInteractiveKeyTargetForEdgeExpand({ isContentEditable: true }), true);
    assert.equal(
      isInteractiveKeyTargetForEdgeExpand({
        tagName: "SPAN",
        closest: (sel: string) => (sel.includes('[role="button"]') ? {} : null),
      }),
      true,
    );
    assert.equal(
      isInteractiveKeyTargetForEdgeExpand({
        tagName: "DIV",
        closest: () => null,
      }),
      false,
    );
  });

  it("cleans up chatRevealPin and listeners if startRevealElementPin throws during initialization or resize reconciliation", () => {
    const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
    const viewport = {
      scrollTop: 500,
      scrollHeight: 3000,
      clientHeight: 600,
      dataset: {} as Record<string, string | undefined>,
      getBoundingClientRect: () => ({ top: 0, width: 800, height: 600 }),
      addEventListener(type: string, fn: EventListenerOrEventListenerObject) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: EventListenerOrEventListenerObject) {
        listeners.get(type)?.delete(fn);
      },
    };
    const target = {
      connected: true,
      getBoundingClientRect: () => ({ top: 100, width: 700, height: 120 }),
    };

    // Case 1: Throw during initialization after dataset.chatRevealPin is set.
    let initDisconnected = false;
    const initStops: string[] = [];
    assert.throws(
      () =>
        startRevealElementPin({
          viewport,
          container: {},
          target,
          isTargetConnected: (t) => t.connected,
          createResizeObserver: () => ({
            observe() {
              throw new Error("observe failed");
            },
            disconnect() {
              initDisconnected = true;
            },
          }),
          onWriteScrollTop: () => {},
          onStop: (reason) => initStops.push(reason),
        }),
      /observe failed/,
    );
    assert.equal(viewport.dataset.chatRevealPin, undefined);
    assert.equal(initDisconnected, true);
    assert.deepEqual(initStops, ["release"]);
    assert.equal(listeners.get("wheel")?.size ?? 0, 0);

    // Case 2: Throw inside ResizeObserver reconcile callback cleans up pin state.
    let resizeCb: (() => void) | null = null;
    let runtimeDisconnected = false;
    const runtimeStops: string[] = [];
    const handle = startRevealElementPin({
      viewport,
      container: {},
      target: {
        connected: true,
        getBoundingClientRect: () => ({ top: 260, width: 700, height: 120 }),
      },
      isTargetConnected: (t) => t.connected,
      createResizeObserver: (cb) => {
        resizeCb = cb;
        return {
          observe() {},
          disconnect() {
            runtimeDisconnected = true;
          },
        };
      },
      setTimeout: () => 1,
      clearTimeout: () => {},
      onWriteScrollTop: () => {},
      onStop: (reason) => runtimeStops.push(reason),
    });
    assert.ok(handle !== null);
    assert.equal(viewport.dataset.chatRevealPin, "true");
    // Simulate DOM throwing on subsequent resize observation.
    viewport.getBoundingClientRect = () => {
      throw new Error("layout read failed");
    };
    assert.throws(() => resizeCb!(), /layout read failed/);
    assert.equal(viewport.dataset.chatRevealPin, undefined);
    assert.equal(runtimeDisconnected, true);
    assert.deepEqual(runtimeStops, ["release"]);
  });
});
