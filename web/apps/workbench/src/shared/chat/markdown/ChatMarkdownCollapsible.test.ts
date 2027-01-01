import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";

const requireFromWeb = createRequire(
  new URL("../../../../../../package.json", import.meta.url),
);
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const STUBS: Record<string, string> = {
  "@dokod/ui-system/motion": "export function prefersReducedMotion(){return false;}",
  "@dokod/ui-system/icons/system-icons":
    "export function ChevronDownIcon(){return null;} export function ChevronUpIcon(){return null;} export function FolderIcon(){return null;}",
  "../ChatLayout":
    "export function isElementInHiddenPane(node){return Boolean(node?.closest('[data-pane-hidden=\"true\"]'));}",
  "../../../i18n":
    "export function useDokodI18n(){return {t:(k)=>k, locale:'zh-CN'};}",
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub) return { url: `data:text/javascript,${stub}`, shortCircuit: true };
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [
        `${base.href}.tsx`,
        `${base.href}.ts`,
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
    if (url.startsWith("file:") && url.endsWith(".svg")) {
      return { format: "module", source: 'export default "";', shortCircuit: true };
    }
    if (
      url.startsWith("file:") &&
      (url.endsWith(".tsx") || (url.endsWith(".ts") && !url.includes("/node_modules/")))
    ) {
      const { code } = esbuild.transformSync(readFileSync(fileURLToPath(url), "utf8"), {
        loader: url.endsWith(".tsx") ? "tsx" : "ts",
        jsx: "automatic",
        format: "esm",
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { CollapsibleMarkdownBody } = await import("./ChatMarkdownCollapsible.tsx");

const GLOBALS = [
  "window",
  "document",
  "Node",
  "Element",
  "HTMLElement",
  "ResizeObserver",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "getComputedStyle",
] as const;

interface ResizeObserverHarness {
  emit(target: Element, size: { width: number; height: number }): void;
}

async function withCollapsibleDom(
  run: (ctx: {
    win: Window & typeof globalThis;
    viewport: HTMLElement;
    host: HTMLElement;
    resizeObserver: ResizeObserverHarness;
    pendingTimers: Map<number, { fn: () => void; delay: number }>;
    pendingFrames: Map<number, FrameRequestCallback>;
    flushAllFrames(): void;
    flushAllTimers(): void;
  }) => Promise<void>,
) {
  const dom = new JSDOM(
    "<!doctype html><div class='chat-viewport'><div id='host'></div></div>",
    { url: "https://workbench.local/" },
  );
  const win = dom.window as unknown as Window & typeof globalThis;
  const globals = globalThis as unknown as Record<string, unknown>;
  const saved = Object.fromEntries(GLOBALS.map((name) => [name, globals[name]]));

  const observers: Array<{
    callback: ResizeObserverCallback;
    targets: Set<Element>;
  }> = [];

  class FakeResizeObserver implements ResizeObserver {
    readonly #record: { callback: ResizeObserverCallback; targets: Set<Element> };
    constructor(callback: ResizeObserverCallback) {
      this.#record = { callback, targets: new Set() };
      observers.push(this.#record);
    }
    observe(target: Element): void {
      this.#record.targets.add(target);
    }
    unobserve(target: Element): void {
      this.#record.targets.delete(target);
    }
    disconnect(): void {
      this.#record.targets.clear();
    }
  }

  const pendingTimers = new Map<number, { fn: () => void; delay: number }>();
  const pendingFrames = new Map<number, FrameRequestCallback>();
  let nextTimerId = 1;
  let nextFrameId = 1;

  const origSetTimeout = win.setTimeout.bind(win);
  const origClearTimeout = win.clearTimeout.bind(win);
  const fakeSetTimeout = ((fn: () => void, delay = 0) => {
    const id = nextTimerId++;
    pendingTimers.set(id, { fn, delay });
    return id;
  }) as unknown as typeof window.setTimeout;
  const fakeClearTimeout = ((id: number) => {
    pendingTimers.delete(id);
  }) as unknown as typeof window.clearTimeout;
  const fakeRaf = ((cb: FrameRequestCallback) => {
    const id = nextFrameId++;
    pendingFrames.set(id, cb);
    return id;
  }) as unknown as typeof window.requestAnimationFrame;
  const fakeCancelRaf = ((id: number) => {
    pendingFrames.delete(id);
  }) as unknown as typeof window.cancelAnimationFrame;

  win.ResizeObserver = FakeResizeObserver;
  win.setTimeout = fakeSetTimeout;
  win.clearTimeout = fakeClearTimeout;
  win.requestAnimationFrame = fakeRaf;
  win.cancelAnimationFrame = fakeCancelRaf;

  for (const name of GLOBALS) {
    globals[name] = name === "window" ? win : win[name];
  }
  globals.IS_REACT_ACT_ENVIRONMENT = true;

  const viewport = win.document.querySelector<HTMLElement>(".chat-viewport")!;
  Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 800 });
  const host = win.document.getElementById("host")!;

  const resizeObserver: ResizeObserverHarness = {
    emit(target, size) {
      const entry = {
        target,
        borderBoxSize: [{ inlineSize: size.width, blockSize: size.height }],
        contentRect: { width: size.width, height: size.height },
      } as unknown as ResizeObserverEntry;
      for (const record of observers) {
        if (record.targets.has(target)) {
          record.callback([entry], {} as ResizeObserver);
        }
      }
    },
  };

  try {
    await run({
      win,
      viewport,
      host,
      resizeObserver,
      pendingTimers,
      pendingFrames,
      flushAllFrames() {
        const list = [...pendingFrames.entries()];
        pendingFrames.clear();
        for (const [, cb] of list) cb(16);
      },
      flushAllTimers() {
        const list = [...pendingTimers.entries()];
        pendingTimers.clear();
        for (const [, entry] of list) entry.fn();
      },
    });
  } finally {
    win.setTimeout = origSetTimeout;
    win.clearTimeout = origClearTimeout;
    for (const name of GLOBALS) {
      if (saved[name] === undefined) delete globals[name];
      else globals[name] = saved[name];
    }
    delete globals.IS_REACT_ACT_ENVIRONMENT;
    dom.window.close();
  }
}

describe("CollapsibleMarkdownBody pre-paint collapse", () => {
  it("synchronously clamps a collapsed reply inside ResizeObserver when content grows past the fold threshold", async () => {
    await withCollapsibleDom(async ({ host, resizeObserver, pendingTimers, pendingFrames }) => {
      const root = createRoot(host);
      try {
        let contentScrollHeight = 360;
        let contentEl: HTMLDivElement | null = null;
        const bindContentRef = (node: HTMLDivElement | null) => {
          contentEl = node;
          if (node) {
            Object.defineProperty(node, "scrollHeight", {
              configurable: true,
              get: () => contentScrollHeight,
            });
          }
        };

        await act(async () => {
          root.render(
            React.createElement(
              CollapsibleMarkdownBody,
              {
                control: { collapsed: true, onToggle() {} },
                contentSignature: "sig-inline-html",
                streaming: false,
                contentContainerRef: bindContentRef,
              },
              React.createElement("div", null, "short loading placeholder"),
            ),
          );
        });

        const collapsible = host.querySelector<HTMLElement>(".chat-markdown-collapsible")!;
        const collapseViewport = host.querySelector<HTMLElement>(
          ".chat-markdown-collapsible__viewport",
        )!;
        assert.ok(contentEl);
        assert.equal(collapsible.getAttribute("data-collapsed"), null);
        assert.equal(collapseViewport.style.maxHeight, "");

        // Simulate inline HTML frame growing the reply from 360px to 740px (>= threshold 440px).
        // ResizeObserver fires before paint; clamping must flush synchronously without waiting
        // for the 150ms resize debounce timer or a later rAF frame.
        contentScrollHeight = 740;
        act(() => {
          resizeObserver.emit(contentEl!, { width: 640, height: 740 });
          assert.equal(
            collapsible.getAttribute("data-collapsed"),
            "true",
            "collapsed reply must clamp immediately inside ResizeObserver before paint",
          );
          assert.equal(collapseViewport.style.maxHeight, "272px");
          assert.ok(
            host.querySelector(".chat-markdown-collapsible__fade-button"),
            "expand fade button must mount in the same pre-paint flush",
          );
          assert.equal(pendingTimers.size, 0, "must not leave a pending 150ms debounce timer");
          assert.equal(pendingFrames.size, 0, "must not defer clamp to a future rAF");
        });
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it("keeps 150ms debounce for width-driven resizes that do not cross into collapse", async () => {
    await withCollapsibleDom(async ({ host, resizeObserver, pendingTimers }) => {
      const root = createRoot(host);
      try {
        let contentScrollHeight = 280;
        let contentEl: HTMLDivElement | null = null;
        const bindContentRef = (node: HTMLDivElement | null) => {
          contentEl = node;
          if (node) {
            Object.defineProperty(node, "scrollHeight", {
              configurable: true,
              get: () => contentScrollHeight,
            });
          }
        };

        await act(async () => {
          root.render(
            React.createElement(
              CollapsibleMarkdownBody,
              {
                control: { collapsed: true, onToggle() {} },
                contentSignature: "sig-width-drag",
                streaming: false,
                contentContainerRef: bindContentRef,
              },
              React.createElement("div", null, "short text"),
            ),
          );
        });

        assert.ok(contentEl);
        // Baseline width observation.
        resizeObserver.emit(contentEl, { width: 640, height: 280 });
        pendingTimers.clear();

        // Sidebar drag narrows width even past the collapse threshold: continuous width drags stay debounced.
        contentScrollHeight = 520;
        resizeObserver.emit(contentEl, { width: 520, height: 520 });

        assert.equal(pendingTimers.size, 1, "continuous width drag should stay debounced");
        const [timer] = [...pendingTimers.values()];
        assert.equal(timer?.delay, 150);
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });
});
