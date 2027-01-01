import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const url = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { useLoadNewerHistory } = await import("./useLoadNewerHistory.ts");

type Input = Parameters<typeof useLoadNewerHistory>[0];

/** An earlier page 4000px tall in an 800px view. */
function mountPage(t: TestContext) {
  const { window } = new JSDOM("<div id='viewport'></div><div id='root'></div>", { pretendToBeVisual: true });
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const viewport = window.document.getElementById("viewport")!;
  Object.defineProperties(viewport, { clientHeight: { value: 800 }, scrollHeight: { value: 4000 } });
  const root = createRoot(window.document.getElementById("root")!);
  t.after(async () => {
    flushSync(() => root.unmount());
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    window.close();
    Object.assign(globalThis, previous);
  });
  const calls = { loads: 0, laterRows: false };
  let input: Input = {
    historyFocus: "m1",
    locating: false,
    paused: false,
    viewportRef: { current: viewport },
    hasLaterRows: () => calls.laterRows,
    loadNewer: async () => {
      calls.loads += 1;
    },
  };
  const Page = (props: Input) => {
    useLoadNewerHistory(props);
    return null;
  };
  const render = (next: Partial<Input> = {}) => {
    input = { ...input, ...next };
    flushSync(() => root.render(createElement(Page, input)));
  };
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 40));
  const wheel = async (deltaY: number, scrollTop: number, target: HTMLElement = viewport) => {
    target.dispatchEvent(new window.WheelEvent("wheel", { deltaY, bubbles: true }));
    viewport.scrollTop = scrollTop;
    viewport.dispatchEvent(new window.Event("scroll"));
    await settle();
  };
  const land = async (scrollTop: number) => {
    viewport.scrollTop = scrollTop;
    viewport.dispatchEvent(new window.Event("scroll"));
    await settle();
  };
  const touchDrag = async (startY: number, endY: number, scrollTop: number) => {
    const start = new window.Event("touchstart", { bubbles: true });
    Object.defineProperty(start, "touches", { value: [{ clientX: 100, clientY: startY }] });
    viewport.dispatchEvent(start);
    const move = new window.Event("touchmove", { bubbles: true });
    Object.defineProperty(move, "touches", { value: [{ clientX: 100, clientY: endY }] });
    viewport.dispatchEvent(move);
    const end = new window.Event("touchend", { bubbles: true });
    Object.defineProperty(end, "touches", { value: [] });
    viewport.dispatchEvent(end);
    viewport.scrollTop = scrollTop;
    viewport.dispatchEvent(new window.Event("scroll"));
    await settle();
  };
  return { window, viewport, calls, render, settle, wheel, land, touchDrag };
}

it("loads what follows only once the reader scrolls near the end", async (t) => {
  const page = mountPage(t);
  page.render();
  await page.land(3200);
  assert.equal(page.calls.loads, 0, "landing near the end is not scrolling");

  await page.wheel(-100, 1000);
  await page.wheel(100, 1100);
  assert.equal(page.calls.loads, 0, "far from the end");
  await page.wheel(100, 2400);
  assert.equal(page.calls.loads, 1);
});

it("goes on loading while the end stays within reach, and waits after a failure", async (t) => {
  const page = mountPage(t);
  page.render();
  await page.wheel(100, 3200);
  assert.equal(page.calls.loads, 1);

  page.render({ paused: true });
  await page.wheel(100, 3200);
  assert.equal(page.calls.loads, 1, "already loading, or failed");
  page.render({ paused: false });
  await page.settle();
  assert.equal(page.calls.loads, 2, "the loaded page still ends within reach");
});

it("draws the loaded rows before loading more, and stops in the live conversation", async (t) => {
  const page = mountPage(t);
  page.calls.laterRows = true;
  page.render();
  await page.wheel(100, 3200);
  assert.equal(page.calls.loads, 0);

  page.calls.laterRows = false;
  page.render({ historyFocus: undefined });
  await page.wheel(100, 3200);
  assert.equal(page.calls.loads, 0);
});

it("ignores unrelated gestures (clicks, upward touch, editable/interactive keys, nested scrollables)", async (t) => {
  const page = mountPage(t);
  const button = page.window.document.createElement("button");
  const textarea = page.window.document.createElement("textarea");
  const nested = page.window.document.createElement("div");
  nested.style.overflowY = "auto";
  Object.defineProperties(nested, { clientHeight: { value: 100 }, scrollHeight: { value: 400 }, scrollTop: { value: 0, writable: true } });
  page.viewport.append(button, textarea, nested);
  page.viewport.scrollTop = 3200;
  page.render();

  // Clicking a button + layout scroll must not trigger downward pagination.
  button.dispatchEvent(new page.window.MouseEvent("pointerdown", { bubbles: true }));
  await page.land(3200);
  assert.equal(page.calls.loads, 0, "pointerdown on content is not a scroll gesture");

  // Swiping finger downward (scrolling up toward older history) must not load newer.
  await page.touchDrag(200, 280, 3200);
  assert.equal(page.calls.loads, 0, "upward touch scroll must not load newer");

  // Keys in editable or interactive targets, Shift+Space, and IME composing must not trigger load.
  textarea.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: " ", bubbles: true }));
  button.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: " ", bubbles: true }));
  page.viewport.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: " ", shiftKey: true, bubbles: true }));
  page.viewport.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "PageDown", isComposing: true, bubbles: true }));
  await page.settle();
  assert.equal(page.calls.loads, 0, "editable/button/shift-space/IME keys must not load newer");

  // Wheel inside a nested scrollable container that can still scroll down must not trigger outer load.
  await page.wheel(100, 3200, nested);
  assert.equal(page.calls.loads, 0, "nested scrollable consumes wheel");

  // Pinch-to-zoom / modifier wheel events must not trigger loadNewer.
  page.viewport.dispatchEvent(new page.window.WheelEvent("wheel", { deltaY: 100, ctrlKey: true, bubbles: true }));
  page.viewport.dispatchEvent(new page.window.WheelEvent("wheel", { deltaY: 100, metaKey: true, bubbles: true }));
  await page.settle();
  assert.equal(page.calls.loads, 0, "zoom wheel gestures must not load newer");

  // Swiping finger upward (scrolling down toward newer history) triggers load.
  await page.touchDrag(280, 200, 3200);
  assert.equal(page.calls.loads, 1);
});

it("resets scroll intent when leaving and re-locating the same message", async (t) => {
  const page = mountPage(t);
  page.render();
  await page.wheel(100, 3200);
  assert.equal(page.calls.loads, 1);

  // Exit to live and jump back to the same message near the end.
  page.render({ historyFocus: undefined });
  page.render({ historyFocus: "m1" });
  await page.land(3200);
  assert.equal(page.calls.loads, 1, "re-locating the same message must not inherit old scroll intent");

  // Re-locating while still on the same message also resets scroll intent via locating=true -> false.
  await page.wheel(100, 3200);
  assert.equal(page.calls.loads, 2);
  page.render({ locating: true });
  page.render({ locating: false });
  await page.land(3200);
  assert.equal(page.calls.loads, 2, "re-locate on same focus must wait for a fresh scroll");
});
