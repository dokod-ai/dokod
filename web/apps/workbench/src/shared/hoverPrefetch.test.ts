import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.{1,2}\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const { HoverPrefetcher, isMouseHoverPointer } = await import("./hoverPrefetch.ts");

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("HoverPrefetcher", () => {
  it("fires after dwell delay and cancels pending timers without aborting in-flight work", async () => {
    const fired: string[] = [];
    const prefetcher = new HoverPrefetcher({
      delayMs: 25,
      shouldSkip: () => false,
    });

    prefetcher.schedule("matter:1", async () => {
      fired.push("matter:1");
    });
    prefetcher.cancel("matter:1");
    await wait(40);
    assert.deepEqual(fired, []);

    prefetcher.schedule("matter:2", async () => {
      fired.push("matter:2");
    });
    await wait(40);
    assert.deepEqual(fired, ["matter:2"]);

    prefetcher.dispose();
  });

  it("suppresses hover schedules during scroll but allows immediate pointerdown/focus intents", async () => {
    let now = 1000;
    const fired: string[] = [];
    const prefetcher = new HoverPrefetcher({
      delayMs: 15,
      scrollSuppressMs: 200,
      now: () => now,
      shouldSkip: () => false,
    });

    prefetcher.noteScroll();
    now += 50;
    prefetcher.schedule("matter:scroll", async () => {
      fired.push("hover");
    });
    await wait(30);
    assert.deepEqual(fired, []);

    prefetcher.now("matter:click", async () => {
      fired.push("click");
    });
    assert.deepEqual(fired, ["click"]);

    now += 200;
    prefetcher.schedule("matter:after", async () => {
      fired.push("after");
    });
    await wait(30);
    assert.deepEqual(fired, ["click", "after"]);
    prefetcher.dispose();
  });

  it("enforces global concurrency cap and sliding window budget for hover intents", async () => {
    let now = 10_000;
    const fired: string[] = [];
    const resolvers: Array<() => void> = [];
    const prefetcher = new HoverPrefetcher({
      delayMs: 10,
      maxConcurrent: 2,
      budgetWindowMs: 10_000,
      budgetMaxIntents: 3,
      now: () => now,
      shouldSkip: () => false,
    });

    const startSlow = (label: string) =>
      new Promise<void>((resolve) => {
        fired.push(label);
        resolvers.push(resolve);
      });

    prefetcher.schedule("a", () => startSlow("a"));
    await wait(20);
    prefetcher.schedule("b", () => startSlow("b"));
    await wait(20);
    // Concurrency cap 2: third hover is dropped while a and b are in flight.
    prefetcher.schedule("c", () => startSlow("c"));
    await wait(20);
    assert.deepEqual(fired, ["a", "b"]);

    // Release one slot -> c now fits within budget (3rd intent).
    resolvers.shift()?.();
    await wait(5);
    prefetcher.schedule("c", async () => {
      fired.push("c");
    });
    await wait(20);
    assert.deepEqual(fired, ["a", "b", "c"]);

    // Budget exhausted (3/3 in 10s window) -> hover dropped, immediate now() still allowed.
    prefetcher.schedule("d", async () => {
      fired.push("d");
    });
    await wait(20);
    assert.deepEqual(fired, ["a", "b", "c"]);

    prefetcher.now("d", async () => {
      fired.push("d:now");
    });
    assert.deepEqual(fired, ["a", "b", "c", "d:now"]);

    // After budget window expires, hover resumes.
    now += 10_001;
    prefetcher.schedule("e", async () => {
      fired.push("e");
    });
    await wait(20);
    assert.deepEqual(fired, ["a", "b", "c", "d:now", "e"]);

    resolvers.forEach((r) => r());
    prefetcher.dispose();
  });

  it("identifies mouse-only hover pointers with no buttons pressed", () => {
    assert.equal(isMouseHoverPointer({ pointerType: "mouse", buttons: 0 }), true);
    assert.equal(isMouseHoverPointer({ pointerType: "mouse", buttons: 1 }), false);
    assert.equal(isMouseHoverPointer({ pointerType: "touch", buttons: 0 }), false);
  });
});
