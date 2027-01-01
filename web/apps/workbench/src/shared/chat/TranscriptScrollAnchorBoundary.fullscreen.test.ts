import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");

const CHAT_LAYOUT_STUB_URL =
  "data:text/javascript,export function isProgrammaticRevealActive(){ return false; } export function isElementInHiddenPane(){ return false; }";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "./ChatLayout") {
      return { url: CHAT_LAYOUT_STUB_URL, shortCircuit: true };
    }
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
      if (parsed.pathname.endsWith(".css") || parsed.pathname.endsWith(".svg")) {
        return { format: "module", source: "export default '';", shortCircuit: true };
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
        });
        return { format: "module", source: transformed.code, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://app.dokod.test/workbench/",
});
const g = globalThis as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
g.HTMLElement = dom.window.HTMLElement;
g.HTMLDivElement = dom.window.HTMLDivElement;
g.Element = dom.window.Element;
g.Node = dom.window.Node;
g.Event = dom.window.Event;
g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
g.IS_REACT_ACT_ENVIRONMENT = true;

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { TranscriptScrollAnchorBoundary } = await import("./ConversationMessagesInsertFlipBoundary.tsx");
const {
  captureScrollAnchorSnapshot,
  compensateFromSnapshot,
} = await import("./transcriptScrollAnchor.ts");

function installScrollGeometry(
  viewport: HTMLDivElement,
  listEl: HTMLDivElement,
  rows: Array<{ el: HTMLDivElement; height: number }>,
  state: { clientHeight: number; scrollTop: number },
) {
  const totalHeight = () => rows.reduce((sum, row) => sum + row.height, 0);
  const clamp = (value: number) => {
    const max = Math.max(0, totalHeight() - state.clientHeight);
    return Math.max(0, Math.min(max, value));
  };
  Object.defineProperty(viewport, "clientHeight", {
    configurable: true,
    get: () => state.clientHeight,
  });
  Object.defineProperty(viewport, "scrollHeight", {
    configurable: true,
    get: () => totalHeight(),
  });
  Object.defineProperty(viewport, "scrollTop", {
    configurable: true,
    get: () => state.scrollTop,
    set: (v: number) => {
      state.scrollTop = clamp(v);
    },
  });
  viewport.getBoundingClientRect = () =>
    ({
      top: 0,
      bottom: state.clientHeight,
      left: 0,
      right: 800,
      width: 800,
      height: state.clientHeight,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  listEl.getBoundingClientRect = () =>
    ({
      top: -state.scrollTop,
      bottom: totalHeight() - state.scrollTop,
      left: 0,
      right: 800,
      width: 800,
      height: totalHeight(),
      x: 0,
      y: -state.scrollTop,
      toJSON: () => ({}),
    }) as DOMRect;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    row.el.getBoundingClientRect = () => {
      let top = 0;
      for (let j = 0; j < i; j += 1) top += rows[j]!.height;
      const visualTop = top - state.scrollTop;
      return {
        top: visualTop,
        bottom: visualTop + row.height,
        left: 0,
        right: 800,
        width: 800,
        height: row.height,
        x: 0,
        y: visualTop,
        toJSON: () => ({}),
      } as DOMRect;
    };
  }
}

describe("TranscriptScrollAnchorBoundary fullscreen scroll stability", () => {
  it("freezes detached anchor during fullscreen (including React commits) and restores pre-fullscreen scrollTop on exit", async () => {
    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const viewport = dom.window.document.createElement("div");
    const listEl = dom.window.document.createElement("div");
    viewport.appendChild(listEl);
    host.appendChild(viewport);

    const rows = ["r1", "r2", "r3", "r4"].map((key) => {
      const el = dom.window.document.createElement("div");
      el.setAttribute("data-row-key", key);
      listEl.appendChild(el);
      return { el, height: 400 };
    });

    const state = { clientHeight: 600, scrollTop: 320 };
    installScrollGeometry(viewport, listEl, rows, state);

    let fullscreenEl: Element | null = null;
    Object.defineProperty(dom.window.document, "fullscreenElement", {
      configurable: true,
      get: () => fullscreenEl,
    });

    const pendingRafs: Array<FrameRequestCallback> = [];
    const origRaf = dom.window.requestAnimationFrame;
    const origCaf = dom.window.cancelAnimationFrame;
    dom.window.requestAnimationFrame = (cb: FrameRequestCallback) => {
      pendingRafs.push(cb);
      return pendingRafs.length;
    };
    dom.window.cancelAnimationFrame = () => {};

    const mountRoot = dom.window.document.createElement("div");
    host.appendChild(mountRoot);
    const root = createRoot(mountRoot);
    const listRef = { current: listEl };

    const renderBoundary = async (props: { threadId?: string; renderNonce?: number } = {}) => {
      await React.act(async () => {
        root.render(
          React.createElement(
            TranscriptScrollAnchorBoundary,
            {
              threadId: props.threadId ?? "th-1",
              visible: true,
              followEndMode: "detached",
              firstMountedKey: "r1",
              windowJumpRevision: 0,
              expansionKey: "exp-0",
              listRef,
              getViewport: () => viewport,
            },
            React.createElement("span", null, props.renderNonce ?? 0),
          ),
        );
      });
    };

    try {
      await renderBoundary();
      assert.equal(viewport.scrollTop, 320);

      // 1. Enter fullscreen: window expands and browser clamps scrollTop; React also commits during fullscreen.
      fullscreenEl = rows[1]!.el;
      dom.window.document.dispatchEvent(new dom.window.Event("fullscreenchange"));
      state.clientHeight = 900;
      state.scrollTop = 180;
      viewport.dispatchEvent(new dom.window.Event("scroll"));
      await renderBoundary({ renderNonce: 1 });
      assert.equal(viewport.scrollTop, 180, "must not fight scrollTop while fullscreen is active");

      // 2. Exit fullscreen: window returns to 600px, anchor restores scrollTop back to 320.
      state.clientHeight = 600;
      fullscreenEl = null;
      dom.window.document.dispatchEvent(new dom.window.Event("fullscreenchange"));
      assert.equal(viewport.scrollTop, 320, "exiting fullscreen must restore pre-fullscreen scrollTop");

      // 3. If user immediately scrolls after exiting fullscreen, queued post-exit rAF must yield and NOT snap back.
      viewport.dispatchEvent(new dom.window.Event("wheel"));
      state.scrollTop = 500;
      while (pendingRafs.length > 0) {
        const cb = pendingRafs.shift()!;
        cb(performance.now());
      }
      assert.equal(viewport.scrollTop, 500, "post-exit rAF restore must yield to immediate user scroll");
    } finally {
      fullscreenEl = null;
      dom.window.requestAnimationFrame = origRaf;
      dom.window.cancelAnimationFrame = origCaf;
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("isolates animating intra-row [data-chat-attachment][data-chat-tail-enter] cards and their descendants from detached reading anchors", () => {
    const viewport = dom.window.document.createElement("div");
    const listEl = dom.window.document.createElement("div");
    viewport.appendChild(listEl);
    dom.window.document.body.appendChild(viewport);

    try {
      const row1 = dom.window.document.createElement("div");
      row1.setAttribute("data-row-key", "r1");
      listEl.appendChild(row1);

      const animatingCard = dom.window.document.createElement("div");
      animatingCard.setAttribute("data-chat-attachment", "att-late");
      animatingCard.setAttribute("data-chat-tail-enter", "true");
      const innerParagraph = dom.window.document.createElement("p");
      innerParagraph.textContent = "Card summary";
      animatingCard.appendChild(innerParagraph);
      row1.appendChild(animatingCard);

      const stableParagraph = dom.window.document.createElement("p");
      stableParagraph.textContent = "Stable paragraph below card";
      row1.appendChild(stableParagraph);

      const state = {
        clientHeight: 600,
        scrollTop: 200,
        cardTransformOffsetY: 6, // translate3d(0, 6px, 0) during entrance
      };
      installScrollGeometry(viewport, listEl, [{ el: row1, height: 1200 }], state);

      const rectAt = (top: number, height: number) =>
        ({
          top,
          bottom: top + height,
          left: 0,
          right: 760,
          width: 760,
          height,
          x: 0,
          y: top,
          toJSON: () => ({}),
        }) as DOMRect;

      // Case A: Animating card at visual top 270 (layout 264 + 6px transform), stable sibling <p> at 340.
      animatingCard.getBoundingClientRect = () =>
        rectAt(264 + state.cardTransformOffsetY - (state.scrollTop - 200), 50);
      innerParagraph.getBoundingClientRect = () =>
        rectAt(264 + state.cardTransformOffsetY - (state.scrollTop - 200), 24);
      stableParagraph.getBoundingClientRect = () =>
        rectAt(340 - (state.scrollTop - 200), 40);

      const snapWithStable = captureScrollAnchorSnapshot(listEl, viewport);
      assert.ok(snapWithStable);
      assert.equal(snapWithStable.candidates[0]?.key, "r1");
      assert.equal(
        snapWithStable.candidates[0]?.intraRow?.element,
        stableParagraph,
        "must skip animating card and its inner <p> and anchor on the stable sibling block",
      );

      // Animation settles (270 -> 264): scrollTop MUST NOT drift by -6px!
      state.cardTransformOffsetY = 0;
      const compA = compensateFromSnapshot(listEl, viewport, snapWithStable);
      assert.equal(compA.compensated, false);
      assert.equal(viewport.scrollTop, 200);

      // Case B: Animating card is the ONLY visible block in the row -> falls back to untransformed rowLayoutTop!
      stableParagraph.remove();
      state.cardTransformOffsetY = 6;
      const snapCardOnly = captureScrollAnchorSnapshot(listEl, viewport);
      assert.ok(snapCardOnly);
      assert.equal(snapCardOnly.candidates[0]?.key, "r1");
      assert.equal(snapCardOnly.candidates[0]?.intraRow, undefined);

      state.cardTransformOffsetY = 0;
      const compB = compensateFromSnapshot(listEl, viewport, snapCardOnly);
      assert.equal(compB.compensated, false);
      assert.equal(viewport.scrollTop, 200);

      // Case C: Even if an anchor was captured before a block started animating, compensateFromSnapshot ignores it once animating.
      animatingCard.removeAttribute("data-chat-tail-enter");
      const snapBeforeAnimate = captureScrollAnchorSnapshot(listEl, viewport);
      assert.ok(snapBeforeAnimate);
      assert.equal(snapBeforeAnimate.candidates[0]?.intraRow?.element, animatingCard);
      animatingCard.setAttribute("data-chat-tail-enter", "true");
      state.cardTransformOffsetY = 6;
      const compC = compensateFromSnapshot(listEl, viewport, snapBeforeAnimate);
      assert.equal(compC.compensated, false);
      assert.equal(viewport.scrollTop, 200);
    } finally {
      viewport.remove();
    }
  });

  it("compensates scrollTop via data-chat-message fallback when a settled tool-group row changes key on downward append", () => {
    const viewport = document.createElement("div");
    const listEl = document.createElement("div");
    const groupRow = document.createElement("div");
    groupRow.dataset.rowKey = "t20";
    const t15 = document.createElement("div");
    t15.dataset.chatMessage = "t15";
    const t20 = document.createElement("div");
    t20.dataset.chatMessage = "t20";
    groupRow.append(t15, t20);
    listEl.appendChild(groupRow);
    viewport.appendChild(listEl);
    document.body.appendChild(viewport);

    try {
      const state = { scrollTop: 300, scrollHeight: 1600, groupTop: 0, t15OffsetInRow: 340 };
      Object.defineProperty(viewport, "clientHeight", { get: () => 500, configurable: true });
      Object.defineProperty(viewport, "scrollHeight", { get: () => state.scrollHeight, configurable: true });
      Object.defineProperty(viewport, "scrollTop", {
        get: () => state.scrollTop,
        set: (v: number) => {
          state.scrollTop = Math.max(0, Math.min(state.scrollHeight - 500, Number(v)));
        },
        configurable: true,
      });
      const rectAt = (top: number, height: number) =>
        ({
          top,
          bottom: top + height,
          left: 0,
          right: 600,
          width: 600,
          height,
          x: 0,
          y: top,
          toJSON: () => ({}),
        }) as DOMRect;

      viewport.getBoundingClientRect = () => rectAt(0, 500);
      listEl.getBoundingClientRect = () => rectAt(-state.scrollTop, state.scrollHeight);
      groupRow.getBoundingClientRect = () => rectAt(state.groupTop - state.scrollTop, 900);
      t15.getBoundingClientRect = () => rectAt(state.groupTop + state.t15OffsetInRow - state.scrollTop, 80);
      t20.getBoundingClientRect = () => rectAt(state.groupTop + 700 - state.scrollTop, 80);

      // Reader is reading t15 at +40px from viewport top (groupTop=0, t15Offset=340, scrollTop=300).
      const snap = captureScrollAnchorSnapshot(listEl, viewport);
      assert.ok(snap);
      assert.equal(snap.candidates[0]?.key, "t20");
      assert.equal(snap.candidates[0]?.messageAnchor?.messageId, "t15");
      assert.equal(snap.candidates[0]?.messageAnchor?.offsetFromViewportTop, 40);

      // Downward append extends the settled tool-group to t40 (row key changes t20 -> t40)
      // and shifts the group downward by 120px (e.g., virtual window shift).
      const replacementRow = document.createElement("div");
      replacementRow.dataset.rowKey = "t40";
      const nextT15 = document.createElement("div");
      nextT15.dataset.chatMessage = "t15";
      replacementRow.appendChild(nextT15);
      groupRow.replaceWith(replacementRow);
      state.groupTop = 120;
      state.scrollHeight = 2000;
      replacementRow.getBoundingClientRect = () => rectAt(state.groupTop - state.scrollTop, 1400);
      nextT15.getBoundingClientRect = () => rectAt(state.groupTop + state.t15OffsetInRow - state.scrollTop, 80);

      const res = compensateFromSnapshot(listEl, viewport, snap);
      assert.equal(res.matched, true);
      assert.equal(res.compensated, true);
      assert.equal(viewport.scrollTop, 420);
      assert.equal(nextT15.getBoundingClientRect().top, 40, "t15 must stay pinned at +40px");
    } finally {
      viewport.remove();
    }
  });

  it("prefers the topmost candidate's data-chat-message anchor over a lower stable row when candidate #0 changes key", () => {
    const viewport = document.createElement("div");
    const listEl = document.createElement("div");
    const groupRow = document.createElement("div");
    groupRow.dataset.rowKey = "t20";
    const t15 = document.createElement("div");
    t15.dataset.chatMessage = "t15";
    groupRow.append(t15);
    const stableBelow = document.createElement("div");
    stableBelow.dataset.rowKey = "m-next";
    stableBelow.dataset.chatMessage = "m-next";
    listEl.append(groupRow, stableBelow);
    viewport.appendChild(listEl);
    document.body.appendChild(viewport);

    try {
      const state = { scrollTop: 100, scrollHeight: 1600, groupTop: 100, t15OffsetInRow: 10, stableBelowTop: 300 };
      Object.defineProperty(viewport, "clientHeight", { get: () => 500, configurable: true });
      Object.defineProperty(viewport, "scrollHeight", { get: () => state.scrollHeight, configurable: true });
      Object.defineProperty(viewport, "scrollTop", {
        get: () => state.scrollTop,
        set: (v: number) => {
          state.scrollTop = Math.max(0, Math.min(state.scrollHeight - 500, Number(v)));
        },
        configurable: true,
      });
      const rectAt = (top: number, height: number) =>
        ({
          top,
          bottom: top + height,
          left: 0,
          right: 600,
          width: 600,
          height,
          x: 0,
          y: top,
          toJSON: () => ({}),
        }) as DOMRect;

      viewport.getBoundingClientRect = () => rectAt(0, 500);
      listEl.getBoundingClientRect = () => rectAt(-state.scrollTop, state.scrollHeight);
      groupRow.getBoundingClientRect = () => rectAt(state.groupTop - state.scrollTop, 200);
      t15.getBoundingClientRect = () => rectAt(state.groupTop + state.t15OffsetInRow - state.scrollTop, 80);
      stableBelow.getBoundingClientRect = () => rectAt(state.stableBelowTop - state.scrollTop, 100);

      // Candidate #0 is groupRow (t15 at +10px); candidate #1 is stableBelow (at +200px).
      const snap = captureScrollAnchorSnapshot(listEl, viewport);
      assert.ok(snap);
      assert.equal(snap.candidates[0]?.key, "t20");
      assert.equal(snap.candidates[0]?.messageAnchor?.messageId, "t15");
      assert.equal(snap.candidates[1]?.key, "m-next");

      // groupRow grows downward by 150px (pushing stableBelow down by +150px) and changes key t20 -> t40.
      // Candidate #0's messageAnchor (t15) MUST win so t15 stays at +10px instead of being shoved to -140px!
      const replacementRow = document.createElement("div");
      replacementRow.dataset.rowKey = "t40";
      const nextT15 = document.createElement("div");
      nextT15.dataset.chatMessage = "t15";
      replacementRow.appendChild(nextT15);
      groupRow.replaceWith(replacementRow);
      state.stableBelowTop = 450;
      state.scrollHeight = 1750;
      replacementRow.getBoundingClientRect = () => rectAt(state.groupTop - state.scrollTop, 350);
      nextT15.getBoundingClientRect = () => rectAt(state.groupTop + state.t15OffsetInRow - state.scrollTop, 80);
      stableBelow.getBoundingClientRect = () => rectAt(state.stableBelowTop - state.scrollTop, 100);

      const res = compensateFromSnapshot(listEl, viewport, snap);
      assert.equal(res.matched, true);
      assert.equal(viewport.scrollTop, 100);
      assert.equal(nextT15.getBoundingClientRect().top, 10, "t15 must stay pinned at +10px");
    } finally {
      viewport.remove();
    }
  });
});
