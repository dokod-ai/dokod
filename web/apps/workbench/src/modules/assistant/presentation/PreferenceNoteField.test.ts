import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");

const STUBS: Record<string, string> = {
  "@dokod/ui-system/components/textarea":
    "data:text/javascript,import React from 'react'; export const Textarea = React.forwardRef((props, ref) => React.createElement('textarea', { ...props, ref }));",
  "../../../shared/actionPreview":
    "data:text/javascript,export function useActionPreview(){ return {}; }",
};

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith("data:")) {
      return nextResolve(specifier, { ...context, parentURL: import.meta.url });
    }
    if (STUBS[specifier]) {
      return { url: STUBS[specifier], shortCircuit: true };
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
      if (parsed.pathname.endsWith(".css")) {
        return { format: "module", source: "export default '';", shortCircuit: true };
      }
      if (
        (parsed.pathname.endsWith(".tsx") || parsed.pathname.endsWith(".ts")) &&
        !parsed.pathname.includes("/node_modules/")
      ) {
        const filePath = fileURLToPath(parsed);
        const transformed = esbuild.transformSync(readFileSync(filePath, "utf8"), {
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
const DOM_KEYS = [
  "window",
  "document",
  "Node",
  "Element",
  "HTMLElement",
  "HTMLTextAreaElement",
  "CustomEvent",
] as const;
const savedDescriptors = new Map<string, PropertyDescriptor | undefined>();
for (const key of [
  ...DOM_KEYS,
  "ResizeObserver",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "getComputedStyle",
  "IS_REACT_ACT_ENVIRONMENT",
]) {
  savedDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
}
for (const key of DOM_KEYS) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: (dom.window as unknown as Record<string, unknown>)[key],
  });
}

let resizeObserverCallback: (() => void) | null = null;
const observedElements: Element[] = [];
let disconnectCount = 0;
class RecordingResizeObserver {
  constructor(cb: () => void) {
    resizeObserverCallback = cb;
  }
  observe(el: Element) {
    observedElements.push(el);
  }
  disconnect() {
    disconnectCount += 1;
  }
}

let nextFrameId = 1;
const scheduledFrames = new Map<number, () => void>();
const canceledFrameIds: number[] = [];

Object.defineProperty(globalThis, "ResizeObserver", {
  configurable: true,
  value: RecordingResizeObserver,
});
Object.defineProperty(globalThis, "requestAnimationFrame", {
  configurable: true,
  value: (cb: () => void) => {
    const id = nextFrameId;
    nextFrameId += 1;
    scheduledFrames.set(id, cb);
    return id;
  },
});
Object.defineProperty(globalThis, "cancelAnimationFrame", {
  configurable: true,
  value: (id: number) => {
    canceledFrameIds.push(id);
    scheduledFrames.delete(id);
  },
});
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { PREFERENCE_NOTE_RESIZE_EVENT, usePreferenceNoteAutosize } = await import("./PreferenceNoteField.tsx");

after(() => {
  hooks.deregister();
  dom.window.close();
  for (const [key, desc] of savedDescriptors) {
    if (desc) Object.defineProperty(globalThis, key, desc);
    else delete (globalThis as Record<string, unknown>)[key];
  }
});

describe("usePreferenceNoteAutosize", () => {
  it("batches DOM writes and reads, restores scroll positions after shrinkage, and cleans up ResizeObserver/rAF", () => {
    const ops: string[] = [];
    const origGetComputedStyle = dom.window.getComputedStyle.bind(dom.window);
    Object.defineProperty(globalThis, "getComputedStyle", {
      configurable: true,
      value: (el: Element, pseudo?: string | null) => {
        if (pseudo === "::after") {
          return { height: "24px" } as CSSStyleDeclaration;
        }
        if (el.tagName === "TEXTAREA") {
          ops.push(`getComputedStyle:${el.id}`);
          return {
            borderTopWidth: "1px",
            borderBottomWidth: "1px",
            paddingTop: "10px",
            paddingBottom: "10px",
            lineHeight: "20px",
          } as CSSStyleDeclaration;
        }
        return origGetComputedStyle(el, pseudo ?? undefined);
      },
    });

    function Harness() {
      const containerRef = React.useRef<HTMLDivElement | null>(null);
      const scrollerRef = React.useRef<HTMLDivElement | null>(null);
      usePreferenceNoteAutosize(containerRef, scrollerRef);
      return React.createElement(
        "div",
        { ref: scrollerRef, className: "dokod-settings-pane-body", id: "scroller" },
        React.createElement(
          "div",
          { ref: containerRef, id: "container" },
          React.createElement("textarea", { id: "b1", "data-preference-note": "true" }),
          React.createElement("textarea", { id: "b2", "data-preference-note": "true" }),
        ),
      );
    }

    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);

    observedElements.length = 0;
    disconnectCount = 0;
    scheduledFrames.clear();
    canceledFrameIds.length = 0;

    React.act(() => {
      root.render(React.createElement(Harness));
    });

    const scroller = host.querySelector("#scroller") as HTMLDivElement;
    const container = host.querySelector("#container") as HTMLDivElement;
    const b1 = host.querySelector("#b1") as HTMLTextAreaElement;
    const b2 = host.querySelector("#b2") as HTMLTextAreaElement;

    assert.deepEqual(observedElements, [scroller, container]);

    let scrollerScrollTop = 12;
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 460 });
    Object.defineProperty(scroller, "scrollTop", {
      configurable: true,
      get: () => scrollerScrollTop,
      set: (v: number) => {
        scrollerScrollTop = v;
        ops.push(`setScrollerScrollTop:${v}`);
      },
    });
    scroller.getBoundingClientRect = () => {
      ops.push("rect:scroller");
      return { top: 0, height: 460 } as DOMRect;
    };
    container.getBoundingClientRect = () => {
      ops.push("rect:container");
      return { top: 60, height: 220 } as DOMRect;
    };

    const scrollHeights: Record<string, number> = { b1: 420, b2: 420 };
    const scrollTopValues: Record<string, number> = { b1: 20, b2: 40 };
    for (const box of [b1, b2]) {
      const id = box.id;
      const origStyle = box.style;
      let currentHeight = "";
      Object.defineProperty(origStyle, "height", {
        configurable: true,
        get: () => currentHeight,
        set: (v: string) => {
          currentHeight = v;
          ops.push(`setHeight:${id}:${v}`);
          // Realistic browser behavior: shrinking height to 0px collapses inner & outer scrollTop.
          if (v === "0px") {
            scrollTopValues[id] = 0;
            scrollerScrollTop = 0;
          }
        },
      });
      Object.defineProperty(box, "scrollHeight", {
        configurable: true,
        get: () => {
          ops.push(`readScrollHeight:${id}`);
          return scrollHeights[id]!;
        },
      });
      Object.defineProperty(box, "scrollTop", {
        configurable: true,
        get: () => scrollTopValues[id]!,
        set: (v: number) => {
          scrollTopValues[id] = v;
          ops.push(`setScrollTop:${id}:${v}`);
        },
      });
    }

    ops.length = 0;
    container.dispatchEvent(new dom.window.CustomEvent(PREFERENCE_NOTE_RESIZE_EVENT, { bubbles: true }));

    // Assert every expected op actually occurred (avoid -1 false positives).
    const idx = (op: string) => {
      const pos = ops.indexOf(op);
      assert.ok(pos >= 0, `Expected operation "${op}" in trace: ${ops.join(", ")}`);
      return pos;
    };

    // 1. All getComputedStyle calls before any height write.
    const firstWriteIdx = ops.findIndex((op) => op.startsWith("setHeight:"));
    assert.ok(firstWriteIdx >= 2, "Expected computed styles read before writes");
    assert.ok(idx("getComputedStyle:b1") < firstWriteIdx);
    assert.ok(idx("getComputedStyle:b2") < firstWriteIdx);
    assert.equal(
      ops.slice(firstWriteIdx).filter((op) => op.startsWith("getComputedStyle:")).length,
      0,
      "Should not call getComputedStyle after writing height",
    );

    // 2. Both height=0px writes occur before both scrollHeight reads.
    const zeroWriteLast = Math.max(idx("setHeight:b1:0px"), idx("setHeight:b2:0px"));
    const scrollReadFirst = Math.min(idx("readScrollHeight:b1"), idx("readScrollHeight:b2"));
    assert.ok(zeroWriteLast < scrollReadFirst, `Expected all 0px writes before scrollHeight reads: ${ops.join(", ")}`);

    // 3. Both min-height writes occur before rect reads, and container rect is read once.
    const minWriteLast = Math.max(idx("setHeight:b1:102px"), idx("setHeight:b2:102px"));
    const rectFirst = Math.min(idx("rect:scroller"), idx("rect:container"));
    assert.ok(minWriteLast < rectFirst, `Expected all min-height writes before rect reads: ${ops.join(", ")}`);
    assert.equal(ops.filter((op) => op === "rect:container").length, 1, "Container rect should only be read once");

    // 4. Both final height writes occur before any scrollTop restoration.
    const finalHeightWrites = ops
      .map((op, i) => ({ op, i }))
      .filter(({ op }) => op.startsWith("setHeight:") && !op.endsWith(":0px") && !op.endsWith(":102px"));
    const firstScrollTopSet = ops.findIndex((op) => op.startsWith("setScrollTop:"));
    assert.equal(finalHeightWrites.length, 2);
    assert.ok(firstScrollTopSet >= 0, "Expected scrollTop restoration writes");
    assert.ok(
      finalHeightWrites[1]!.i < firstScrollTopSet,
      `Expected all final height writes before scrollTop restore: ${ops.join(", ")}`,
    );

    // 5. Exact capped whole-line height & scroll restoration after 0px shrinkage cleared scrollTop.
    // free = 460 - (60 + 12) - 24 - 220 = 144 -> share = 72 -> raw height = 102 + 72 = 174
    // chrome = 22, line = 20 -> floor((174 - 22) / 20) * 20 + 22 = 7 * 20 + 22 = 162px
    assert.equal(b1.style.height, "162px");
    assert.equal(b2.style.height, "162px");
    assert.equal(scrollTopValues.b1, 20);
    assert.equal(scrollTopValues.b2, 40);
    assert.equal(scrollerScrollTop, 12);

    // 6. ResizeObserver schedules a coalesced rAF relayout, and unmount cancels pending rAF & disconnects observer.
    assert.ok(resizeObserverCallback, "Expected ResizeObserver callback");
    scrollHeights.b1 = 100;
    scrollHeights.b2 = 100;
    ops.length = 0;
    resizeObserverCallback();
    assert.equal(scheduledFrames.size, 1);
    const [frameId1, cb1] = [...scheduledFrames.entries()][0]!;
    scheduledFrames.delete(frameId1);
    cb1();
    assert.equal(b1.style.height, "102px");
    assert.equal(b2.style.height, "102px");

    // Schedule another frame and unmount before it fires to verify cleanup.
    resizeObserverCallback();
    assert.equal(scheduledFrames.size, 1);
    const pendingFrameId = [...scheduledFrames.keys()][0]!;
    React.act(() => {
      root.unmount();
    });
    assert.equal(disconnectCount, 1);
    assert.ok(canceledFrameIds.includes(pendingFrameId), "Unmount must cancel pending animation frame");
    host.remove();
  });
});
