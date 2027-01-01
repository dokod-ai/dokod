import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { JSDOM } from "jsdom";
import { createTaskReportFooters } from "../../../shared/chat/taskReportFooters.ts";

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith("/i18n")) {
      return { url: "data:text/javascript,export const t=k=>k", shortCircuit: true };
    }
    if (specifier.startsWith(".") && context.parentURL) {
      const url = new URL(specifier + ".ts", context.parentURL);
      if (existsSync(url)) return { url: url.href, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const { observeConversationTaskReports } = await import("./conversationTaskVisibility.ts");
hooks.deregister();

const target = { threadId: "t", runId: "r", token: "v" };
function fixture() {
  const { window } = new JSDOM(`
    <section><main><div class="chat-row"><div class="chat-markdown"></div>
      <footer></footer></div></main><div class="chat-dock"></div></section>
    <footer id="inactive"></footer>`);
  const find = (selector: string) => window.document.querySelector<HTMLElement>(selector)!;
  const registry = createTaskReportFooters();
  const footer = find("footer");
  registry.register(find("#inactive"), "t:r");
  return {
    window, registry, footer, root: find("main"), dock: find(".chat-dock"),
    row: find(".chat-row"), body: find(".chat-markdown"),
  };
}

it("tracks mounted unread runs and dock changes without measuring DOM layout", async t => {
  const { window, registry, root, dock, row, footer, body } = fixture();
  window.HTMLElement.prototype.getBoundingClientRect = () => assert.fail("forced layout");
  Object.defineProperty(window.HTMLElement.prototype, "offsetHeight", {
    get: () => assert.fail("forced layout"),
  });
  let resize: Resize;
  let intersection: Intersection;
  class Observer {
    observed = new Set<Element>();
    observe(node: Element) { this.observed.add(node); }
    unobserve(node: Element) { this.observed.delete(node); }
    disconnect() { this.observed.clear(); }
  }
  class Resize extends Observer {
    callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) { super(); this.callback = callback; resize = this; }
    emit(...sizes: [Element, number][]) {
      const entries = sizes.map(([target, blockSize]) => ({ target, borderBoxSize: [{ blockSize }] }));
      this.callback(entries as ResizeObserverEntry[], this as ResizeObserver);
    }
  }
  class Intersection extends Observer {
    callback: IntersectionObserverCallback;
    options: IntersectionObserverInit;
    constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
      super();
      this.callback = callback;
      this.options = options;
      intersection = this;
    }
    report(target: Element, height: number, shown: number) {
      this.callback([{
        target, isIntersecting: shown > 0, boundingClientRect: { height },
        intersectionRect: { width: 100, height: shown },
      } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
  }
  globalThis.MutationObserver = window.MutationObserver;
  globalThis.ResizeObserver = Resize as typeof ResizeObserver;
  globalThis.IntersectionObserver = Intersection as unknown as typeof IntersectionObserver;
  t.after(() => {
    for (const key of ["ResizeObserver", "IntersectionObserver", "MutationObserver"]) {
      Reflect.deleteProperty(globalThis, key);
    }
    window.close();
  });
  const visibility = observeConversationTaskReports(registry, () => {});
  const other = { ...target, threadId: "other" };
  visibility.sync(root, []);
  visibility.sync(root, [target]);
  assert.equal(resize, undefined);
  const unmount = registry.register(footer, "t:r other:r");
  visibility.sync(root, [target, other]);
  const sizing = resize;
  sizing.emit([root, 800], [dock, 120], [row, 600], [footer, 30]);
  assert.equal(intersection.options.root, root);
  assert.equal(intersection.options.rootMargin, "0px 0px -120px 0px");
  assert.deepEqual(intersection.observed, new Set([row, footer]));
  assert.ok(intersection.options.threshold.includes(120 / 600));
  assert.ok(intersection.options.threshold.includes(12 / 30));
  intersection.report(row, 600, 119);
  assert.equal(visibility.isVisible(target), false);
  intersection.report(row, 600, 120);
  assert.equal(visibility.isVisible(target), true);
  assert.equal(visibility.isVisible(other), true);
  assert.equal(visibility.isVisible({ ...target, runId: "old" }), false);
  const previous = intersection;
  sizing.emit([dock, 640]);
  assert.equal(previous.observed.size, 0);
  assert.ok(intersection.options.threshold.includes(80 / 600));
  intersection.report(row, 600, 0);
  previous.report(row, 600, 180);
  intersection.report(footer, 30, 11);
  assert.equal(visibility.isVisible(target), false);
  intersection.report(footer, 30, 12);
  assert.equal(visibility.isVisible(target), true);
  row.dataset.bodyTruncated = "true";
  await Promise.resolve();
  assert.equal(visibility.isVisible(target), false);
  sizing.emit([body, 20]);
  assert.equal(visibility.isVisible(target), true);
  unmount();
  visibility.sync(root, [target]);
  assert.equal(visibility.isVisible(target), false);
  assert.equal(intersection.observed.size, 0);
  assert.equal(sizing.observed.size, 0);
  registry.register(footer, "t:r");
  visibility.sync(root, [target]);
  resize.emit([root, 800], [row, 600], [footer, 30]);
  visibility.sync(root, []);
  assert.equal(intersection.observed.size, 0);
  visibility.dispose();
});

it("falls back to geometry on scroll without IntersectionObserver and stops on disposal", () => {
  const { window, registry, root, dock, row, footer } = fixture();
  registry.register(footer, "t:r");
  const rect = (y: number, h: number) => new window.DOMRect(0, y, 100, h);
  root.getBoundingClientRect = () => rect(0, 800);
  dock.getBoundingClientRect = () => rect(680, 120);
  row.getBoundingClientRect = () => rect(700, 80);
  footer.getBoundingClientRect = () => rect(740, 30);
  let changes = 0;
  const visibility = observeConversationTaskReports(registry, () => changes++);
  visibility.sync(root, [target]);
  assert.equal(visibility.isVisible(target), false);
  row.getBoundingClientRect = () => rect(500, 80);
  root.dispatchEvent(new window.Event("scroll"));
  assert.equal(visibility.isVisible(target), true);
  visibility.dispose();
  root.dispatchEvent(new window.Event("scroll"));
  assert.equal(changes, 1);
  assert.equal(visibility.isVisible(target), false);
  window.close();
});
