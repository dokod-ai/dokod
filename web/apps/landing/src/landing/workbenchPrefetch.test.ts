import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildOrderedPrefetchList,
  createWorkbenchPrefetcher,
  type WorkbenchPrefetchManifest,
} from "./workbenchPrefetch.ts";

const SAMPLE_MANIFEST: WorkbenchPrefetchManifest = {
  boot: [
    { href: "/workbench/assets/index-1.js", as: "script" },
    { href: "/workbench/assets/index-1.css", as: "style" },
    { href: "/workbench/assets/inter-1.woff2", as: "font" },
  ],
  home: [
    { href: "/workbench/assets/AssistantPage-1.js", as: "script" },
    { href: "/workbench/assets/AssistantPage-1.css", as: "style" },
  ],
  locales: {
    en: "/workbench/assets/en.core-1.js",
    "zh-CN": "/workbench/assets/zh-CN.core-1.js",
  },
};

describe("workbenchPrefetch", () => {
  it("orders boot -> active locale -> home and deduplicates", () => {
    const ordered = buildOrderedPrefetchList(SAMPLE_MANIFEST, "zh-CN");
    assert.deepEqual(
      ordered.map((e) => e.href),
      [
        "/workbench/assets/index-1.js",
        "/workbench/assets/index-1.css",
        "/workbench/assets/inter-1.woff2",
        "/workbench/assets/zh-CN.core-1.js",
        "/workbench/assets/AssistantPage-1.js",
        "/workbench/assets/AssistantPage-1.css",
      ],
    );
  });

  it("pauses idle prefetch before login iframe pops up, then boosts remaining assets at High priority", async () => {
    const fetchCalls: Array<{ url: string; priority?: string }> = [];

    const prefetcher = createWorkbenchPrefetcher({
      idleDelayMs: 50,
      getConnection: () => ({ saveData: false, effectiveType: "4g" }),
      scheduleIdle: (cb) => {
        cb();
        return () => {};
      },
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const priority = (init as RequestInit & { priority?: string } | undefined)?.priority;
        fetchCalls.push({ url, priority });
        if (url === "/landing/workbench-prefetch.json") {
          return new Response(JSON.stringify(SAMPLE_MANIFEST), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response("ok", { status: 200 });
      }) as typeof fetch,
    });

    prefetcher.scheduleIdle("zh-CN");
    // User immediately clicks Open Web App -> pause idle before timer fires!
    prefetcher.pauseIdle();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(fetchCalls.length, 0);

    // Login iframe fires load -> boost remaining assets at High priority.
    await prefetcher.boost("zh-CN");
    assert.equal(prefetcher.state.boosted, true);
    assert.equal(prefetcher.state.completedCount, 6);
    const assetFetches = fetchCalls.filter((c) => c.url.startsWith("/workbench/assets/"));
    assert.equal(assetFetches.length, 6);
    assert.ok(assetFetches.every((c) => c.priority === "high"));

    // Calling boost again does not re-fetch already-cached URLs.
    await prefetcher.boost("zh-CN");
    assert.equal(
      fetchCalls.filter((c) => c.url.startsWith("/workbench/assets/")).length,
      6,
    );
  });

  it("uses low-priority fetch for idle prefetch and lets boost retry any non-2xx failures", async () => {
    const fetchCalls: Array<{ url: string; priority?: string }> = [];
    let failFirstAsset = true;

    const prefetcher = createWorkbenchPrefetcher({
      idleDelayMs: 0,
      getConnection: () => ({ saveData: false, effectiveType: "4g" }),
      scheduleIdle: (cb) => {
        cb();
        return () => {};
      },
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const priority = (init as RequestInit & { priority?: string } | undefined)?.priority;
        fetchCalls.push({ url, priority });
        if (url === "/landing/workbench-prefetch.json") {
          return new Response(JSON.stringify(SAMPLE_MANIFEST), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (failFirstAsset && url === "/workbench/assets/index-1.js") {
          failFirstAsset = false;
          return new Response("", { status: 503 });
        }
        return new Response("ok", { status: 200 });
      }) as typeof fetch,
    });

    prefetcher.scheduleIdle("zh-CN");
    await new Promise((r) => setTimeout(r, 40));

    const idleAssets = fetchCalls.filter((c) => c.url.startsWith("/workbench/assets/"));
    assert.equal(idleAssets.length, 6);
    assert.ok(idleAssets.every((c) => c.priority === "low"));
    assert.equal(prefetcher.state.completedCount, 5);

    // Boost retries only the failed asset at high priority without re-fetching succeeded ones.
    await prefetcher.boost("zh-CN");
    assert.equal(prefetcher.state.completedCount, 6);
    const highAssets = fetchCalls.filter(
      (c) => c.url.startsWith("/workbench/assets/") && c.priority === "high",
    );
    assert.deepEqual(
      highAssets.map((c) => c.url),
      ["/workbench/assets/index-1.js"],
    );
  });

  it("ignores SPA fallback text/html responses instead of marking assets complete", async () => {
    const prefetcher = createWorkbenchPrefetcher({
      idleDelayMs: 0,
      getConnection: () => ({ saveData: false, effectiveType: "4g" }),
      scheduleIdle: (cb) => {
        cb();
        return () => {};
      },
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/landing/workbench-prefetch.json") {
          return new Response(JSON.stringify(SAMPLE_MANIFEST), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response("<!doctype html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }) as typeof fetch,
    });

    await prefetcher.boost("zh-CN");
    assert.equal(prefetcher.state.completedCount, 0);
  });

  it("skips idle prefetch on saveData or 2g, while still allowing explicit boost", async () => {
    const fetchCalls: string[] = [];
    const prefetcher = createWorkbenchPrefetcher({
      idleDelayMs: 0,
      getConnection: () => ({ saveData: true, effectiveType: "2g" }),
      scheduleIdle: (cb) => {
        cb();
        return () => {};
      },
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input);
        fetchCalls.push(url);
        if (url === "/landing/workbench-prefetch.json") {
          return new Response(JSON.stringify(SAMPLE_MANIFEST), { status: 200 });
        }
        return new Response("ok", { status: 200 });
      }) as typeof fetch,
    });

    prefetcher.scheduleIdle("en");
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(fetchCalls.length, 0);

    await prefetcher.boost("en");
    assert.equal(prefetcher.state.completedCount, 6);
  });
});

it("resolves split-site idle and intent requests on the app origin", async () => {
  for (const idle of [true, false]) {
    const urls: string[] = [];
    const requests: RequestInit[] = [];
    const done = Promise.withResolvers<void>();
    const prefetcher = createWorkbenchPrefetcher({
      appOrigin: "https://app.example.com",
      getConnection: () => undefined,
      idleDelayMs: 0,
      scheduleIdle: cb => { cb(); return () => {}; },
      fetchImpl: async (url, options) => {
        urls.push(String(url));
        requests.push(options!);
        if (urls.length === 1) return Response.json({
          boot: [{ href: "/assets/start.js", as: "script" }, { href: "/assets/inter.woff2", as: "font" }],
          locales: { en: "/assets/en.js" },
          home: [{ href: "/assets/home.css", as: "style" }],
        });
        if (urls.length === 5) done.resolve();
        return new Response("");
      },
    });
    if (idle) prefetcher.scheduleIdle("en");
    else await prefetcher.boost("en");
    await done.promise;
    for (const request of requests) {
      assert.equal(request.mode, "cors");
      assert.equal(request.credentials, "same-origin");
    }
    for (const request of requests.slice(1)) assert.equal(request.priority, idle ? "low" : "high");
    assert.deepEqual(urls, [
      "https://app.example.com/workbench-prefetch.json",
      "https://app.example.com/assets/start.js",
      "https://app.example.com/assets/inter.woff2",
      "https://app.example.com/assets/en.js",
      "https://app.example.com/assets/home.css",
    ]);
  }
});
