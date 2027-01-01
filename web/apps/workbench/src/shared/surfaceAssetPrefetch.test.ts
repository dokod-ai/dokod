import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  beginSurfaceTransition,
  onCurrentSurfaceReady,
  resetSurfaceReadinessForTest,
  signalBootReady,
} from "../host/bootLoader.ts";
import {
  DEFAULT_IDLE_PREFETCH_BATCH_GZIP_BYTES,
  buildTieredIdlePrefetchPlan,
  fetchOptionsForStaticPrefetch,
  groupIdlePrefetchBatches,
  isStaticAssetAlreadyLoaded,
  prefetchSingleStaticAsset,
  prefetchStaticAssetBatch,
  resetSurfaceAssetPrefetchForTest,
  type SurfaceAssetManifest,
} from "./surfaceAssetPrefetch.ts";
import { startIdlePreloadQueue } from "./idlePreloadQueue.ts";

interface RecordedPrefetchCall {
  readonly url: string;
  readonly init?: RequestInit & { priority?: string };
  readonly signal?: AbortSignal;
  readonly resolve: (response: Response) => void;
  readonly reject: (error: unknown) => void;
}

function installFakePrefetchFetch() {
  const calls: RecordedPrefetchCall[] = [];
  const prevFetch = globalThis.fetch;
  (globalThis as unknown as { fetch: typeof fetch }).fetch = ((
    input: RequestInfo | URL,
    init?: RequestInit,
  ) =>
    new Promise<Response>((resolve, reject) => {
      const signal = init?.signal ?? undefined;
      const call: RecordedPrefetchCall = {
        url: String(input),
        init: init as RequestInit & { priority?: string } | undefined,
        signal,
        resolve,
        reject,
      };
      calls.push(call);
      if (signal) {
        if (signal.aborted) {
          reject(new DOMException("Aborted", "AbortError"));
          return;
        }
        signal.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      }
    })) as typeof fetch;
  return {
    calls,
    restore() {
      (globalThis as unknown as { fetch: typeof fetch }).fetch = prevFetch;
    },
  };
}

describe("buildTieredIdlePrefetchPlan", () => {
  afterEach(() => {
    resetSurfaceAssetPrefetchForTest();
    resetSurfaceReadinessForTest();
  });

  it("orders Tier 1 (L2) -> Tier 2 (current surface L3 drawers) -> Tier 3 (heavy engines) and deduplicates URLs", () => {
    const manifest: SurfaceAssetManifest = {
      home: { css: ["/workbench/assets/home.css"], js: ["/workbench/assets/home.js"] },
      workspaces: { css: ["/workbench/assets/ws.css"], js: ["/workbench/assets/shared.js", "/workbench/assets/ws.js"] },
      assets: { css: ["/workbench/assets/drive.css"], js: ["/workbench/assets/shared.js", "/workbench/assets/drive.js"] },
      commandPalette: { css: ["/workbench/assets/cp.css"], js: ["/workbench/assets/cp.js"] },
      taskDetailDrawer: { css: ["/workbench/assets/task.css"], js: ["/workbench/assets/task.js"] },
      inboxDetailDrawer: { css: ["/workbench/assets/inbox.css"], js: ["/workbench/assets/inbox.js"] },
      localGitDiffDrawer: { css: [], js: ["/workbench/assets/diff.js"] },
      drivePreview: { css: ["/workbench/assets/viewer.css"], js: ["/workbench/assets/preview.js"] },
      officeEngine: {
        css: ["/workbench/assets/portal.css"],
        js: ["/workbench/assets/office.js"],
        other: ["/workbench/ooxml-convert/dokod_ooxml_import.wasm"],
      },
      terminalEngine: { css: [], js: ["/workbench/assets/term.js"] },
      mermaidEngine: { css: [], js: ["/workbench/assets/mermaid.js"] },
    };

    const homePlan = buildTieredIdlePrefetchPlan("home", manifest);
    const tiers = homePlan.map((item) => item.tier);
    assert.deepEqual(tiers, [...tiers].sort((a, b) => a - b));

    // Shared JS only appears once (in Tier 1)
    assert.equal(
      homePlan.filter((item) => item.href === "/workbench/assets/shared.js").length,
      1,
    );

    // Home Tier 2 includes task/inbox/git diff drawers, NOT drivePreview
    const tier2Keys = new Set(homePlan.filter((item) => item.tier === 2).map((item) => item.key));
    assert.deepEqual([...tier2Keys].sort(), [
      "inboxDetailDrawer",
      "localGitDiffDrawer",
      "taskDetailDrawer",
    ]);

    // Tier 3 heavy engines always come strictly last, with WASM as fetch
    const tier3Items = homePlan.filter((item) => item.tier === 3);
    assert.deepEqual(
      tier3Items.map((item) => item.key),
      ["officeEngine", "officeEngine", "officeEngine", "terminalEngine", "mermaidEngine"],
    );
    assert.equal(
      tier3Items.find((item) => item.href.endsWith(".wasm"))?.as,
      "fetch",
    );

    // On Home, Tier 1 excludes `home` itself
    assert.equal(
      homePlan.some((item) => item.key === "home"),
      false,
    );

    // On Drive (`assets`), Tier 1 prioritizes `home` first, excludes `assets` itself, and Tier 2 targets `drivePreview`
    const drivePlan = buildTieredIdlePrefetchPlan("assets", manifest);
    assert.equal(drivePlan[0]?.key, "home");
    assert.equal(
      drivePlan.some((item) => item.key === "assets"),
      false,
    );
    assert.deepEqual(
      [...new Set(drivePlan.filter((item) => item.tier === 2).map((item) => item.key))],
      ["drivePreview"],
    );
  });

  it("aborts pending low-priority fetch on navigation and allows later retry; skips marking non-2xx complete", async () => {
    const net = installFakePrefetchFetch();
    try {
      const scriptOpts = fetchOptionsForStaticPrefetch("script") as RequestInit & { priority?: string };
      assert.equal(scriptOpts.mode, "cors");
      assert.equal(scriptOpts.credentials, "same-origin");
      assert.equal(scriptOpts.priority, "low");

      const styleOpts = fetchOptionsForStaticPrefetch("style") as RequestInit & { priority?: string };
      assert.equal(styleOpts.mode, "same-origin");
      assert.equal(styleOpts.credentials, "same-origin");
      assert.equal(styleOpts.priority, "low");

      const controller = new AbortController();
      const pending = prefetchSingleStaticAsset(
        { href: "/workbench/assets/WorkspacesPage-1.js", as: "script" },
        controller.signal,
        5000,
      );
      assert.equal(net.calls.length, 1);
      assert.equal(net.calls[0]?.url, "/workbench/assets/WorkspacesPage-1.js");
      assert.equal(net.calls[0]?.init?.priority, "low");
      assert.equal(net.calls[0]?.signal?.aborted, false);

      controller.abort();
      await pending;
      assert.equal(net.calls[0]?.signal?.aborted, true);
      assert.equal(isStaticAssetAlreadyLoaded("/workbench/assets/WorkspacesPage-1.js"), false);

      // Non-2xx response (e.g. transient 503) is not marked completed so later attempts retry.
      const failing = prefetchSingleStaticAsset(
        { href: "/workbench/assets/WorkspacesPage-1.js", as: "script" },
        undefined,
        5000,
      );
      assert.equal(net.calls.length, 2);
      net.calls[1]?.resolve(new Response("", { status: 503 }));
      await failing;
      assert.equal(isStaticAssetAlreadyLoaded("/workbench/assets/WorkspacesPage-1.js"), false);

      // SPA HTML fallback with 200 text/html is also ignored rather than cached as a static asset.
      const htmlFallback = prefetchSingleStaticAsset(
        { href: "/workbench/assets/WorkspacesPage-1.js", as: "script" },
        undefined,
        5000,
      );
      assert.equal(net.calls.length, 3);
      net.calls[2]?.resolve(
        new Response("<!doctype html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        }),
      );
      await htmlFallback;
      assert.equal(isStaticAssetAlreadyLoaded("/workbench/assets/WorkspacesPage-1.js"), false);

      // Successful 2xx response drains body and marks the asset completed.
      const succeeding = prefetchSingleStaticAsset(
        { href: "/workbench/assets/WorkspacesPage-1.js", as: "script" },
        undefined,
        5000,
      );
      assert.equal(net.calls.length, 4);
      net.calls[3]?.resolve(
        new Response("console.log('ok')", {
          status: 200,
          headers: { "Content-Type": "text/javascript; charset=utf-8" },
        }),
      );
      await succeeding;
      assert.equal(isStaticAssetAlreadyLoaded("/workbench/assets/WorkspacesPage-1.js"), true);

      // Subsequent attempt is a no-op once completed.
      await prefetchSingleStaticAsset(
        { href: "/workbench/assets/WorkspacesPage-1.js", as: "script" },
        undefined,
        5000,
      );
      assert.equal(net.calls.length, 4);
    } finally {
      net.restore();
    }
  });

  it("excludes static assets already loaded in the current session (both relative and full origin URLs)", () => {
    const manifest: SurfaceAssetManifest = {
      workspaces: {
        css: ["/workbench/assets/environment.css", "/workbench/assets/WorkspacesPage.css"],
        js: ["/workbench/assets/shared.js", "/workbench/assets/WorkspacesPage.js"],
      },
      computers: {
        css: ["/workbench/assets/environment.css", "/workbench/assets/ComputersPage.css"],
        js: ["/workbench/assets/shared.js", "/workbench/assets/ComputersPage.js"],
      },
    };

    const plan = buildTieredIdlePrefetchPlan("home", manifest, [
      "https://app.dokod.ai/workbench/assets/environment.css",
      "/workbench/assets/shared.js",
    ]);

    assert.deepEqual(
      plan.map((item) => item.href),
      [
        "/workbench/assets/WorkspacesPage.css",
        "/workbench/assets/WorkspacesPage.js",
        "/workbench/assets/ComputersPage.css",
        "/workbench/assets/ComputersPage.js",
      ],
    );
  });

  it("omits Tier 1 static prefetches when includeTier1 is false while preserving Tier 2 -> Tier 3 order", () => {
    const manifest: SurfaceAssetManifest = {
      computers: { css: ["/workbench/assets/agent.css"], js: ["/workbench/assets/agent.js"] },
      workspaces: { css: [], js: ["/workbench/assets/ws.js"] },
      taskDetailDrawer: { css: ["/workbench/assets/task.css"], js: ["/workbench/assets/task.js"] },
      mermaidEngine: { css: [], js: ["/workbench/assets/mermaid.js"] },
    };

    const plan = buildTieredIdlePrefetchPlan("home", manifest, undefined, {
      includeTier1: false,
    });

    assert.deepEqual(
      plan.map((item) => ({ key: item.key, tier: item.tier, href: item.href })),
      [
        { key: "taskDetailDrawer", tier: 2, href: "/workbench/assets/task.css" },
        { key: "taskDetailDrawer", tier: 2, href: "/workbench/assets/task.js" },
        { key: "mermaidEngine", tier: 3, href: "/workbench/assets/mermaid.js" },
      ],
    );
  });

  it("skips the palette and sidebar assets when Tier 1 executes directly", () => {
    const manifest: SurfaceAssetManifest = {
      workspaces: { css: [], js: ["/workbench/assets/ws.js"] },
      commandPalette: {
        css: ["/workbench/assets/cp.css"],
        js: ["/workbench/assets/cp.js"],
        gzipBytes: {
          "/workbench/assets/cp.css": 3000,
          "/workbench/assets/cp.js": 14000,
        },
      },
      taskDetailDrawer: {
        css: [],
        js: ["/workbench/assets/task.js"],
        idle: { css: [], js: ["/workbench/assets/QuickPromptLibraryModal.js"] },
        gzipBytes: {
          "/workbench/assets/task.js": 20000,
          "/workbench/assets/QuickPromptLibraryModal.js": 6000,
        },
      },
      automationEditor: { css: [], js: ["/workbench/assets/AutomationEditor.js"] },
      automationDetail: { css: [], js: ["/workbench/assets/AutomationDetail.js"] },
      channelDialogs: { css: [], js: ["/workbench/assets/RegistrationDialog.js"] },
      inlineHtmlEngine: { css: [], js: ["/workbench/assets/InlineHtmlEmbed.js"] },
    };

    const homePlan = buildTieredIdlePrefetchPlan("home", manifest, undefined, {
      includeTier1: false,
    });
    assert.deepEqual(
      homePlan.map((item) => ({ key: item.key, tier: item.tier, gzipBytes: item.gzipBytes })),
      [
        { key: "taskDetailDrawer", tier: 2, gzipBytes: 20000 },
        { key: "taskDetailDrawer", tier: 2, gzipBytes: 6000 },
        { key: "inlineHtmlEngine", tier: 3, gzipBytes: undefined },
      ],
    );

    const automationsPlan = buildTieredIdlePrefetchPlan("automations", manifest, undefined, {
      includeTier1: false,
    });
    assert.deepEqual(
      automationsPlan.filter((item) => item.tier === 2).map((item) => item.key),
      ["automationEditor", "automationDetail"],
    );

    const channelsPlan = buildTieredIdlePrefetchPlan("channels", manifest, undefined, {
      includeTier1: false,
    });
    assert.deepEqual(
      channelsPlan.filter((item) => item.tier === 2).map((item) => item.key),
      ["channelDialogs"],
    );
  });

  it("packs assets into 500 KiB gzip batches without file-count cap and isolates UI from Tier 3 engines", () => {
    const uiAssets = Array.from({ length: 20 }, (_, idx) => ({
      href: `/workbench/assets/ui-${idx}.js`,
      as: "script" as const,
      tier: (idx < 2 ? 1 : 2) as 1 | 2,
      key: (idx < 2 ? "commandPalette" : "taskDetailDrawer") as "commandPalette" | "taskDetailDrawer",
      gzipBytes: 12 * 1024,
    }));
    const engineAssets = [
      {
        href: "/workbench/assets/inline-html.js",
        as: "script" as const,
        tier: 3 as const,
        key: "inlineHtmlEngine" as const,
        gzipBytes: 80 * 1024,
      },
      {
        href: "/workbench/ooxml-convert/dokod_ooxml_import.wasm",
        as: "fetch" as const,
        tier: 3 as const,
        key: "officeEngine" as const,
        gzipBytes: 576 * 1024,
      },
      {
        href: "/workbench/assets/mermaid.js",
        as: "script" as const,
        tier: 3 as const,
        key: "mermaidEngine" as const,
        gzipBytes: 120 * 1024,
      },
    ];

    const batches = groupIdlePrefetchBatches([...uiAssets, ...engineAssets], {
      batchGzipBytes: DEFAULT_IDLE_PREFETCH_BATCH_GZIP_BYTES,
    });

    assert.equal(batches.length, 4);
    // All 20 UI assets (240 KiB gzip total) pack into 1 batch with no file count cap
    assert.equal(batches[0]?.phase, "ui");
    assert.equal(batches[0]?.assets.length, 20);
    assert.equal(batches[0]?.totalGzipBytes, 240 * 1024);

    // Tier 3 engines start in a separate batch even though batch 0 had headroom
    assert.equal(batches[1]?.phase, "engine");
    assert.equal(batches[1]?.assets.length, 1);
    assert.equal(batches[1]?.totalGzipBytes, 80 * 1024);

    // Oversized WASM (> 500 KiB gzip) runs solo in its own batch
    assert.equal(batches[2]?.phase, "engine");
    assert.equal(batches[2]?.assets.length, 1);
    assert.equal(batches[2]?.totalGzipBytes, 576 * 1024);

    assert.equal(batches[3]?.phase, "engine");
    assert.equal(batches[3]?.assets.length, 1);
    assert.equal(batches[3]?.totalGzipBytes, 120 * 1024);
  });

  it("prefetches a batch concurrently via low-priority fetch and respects per-transition step gaps in startIdlePreloadQueue", async () => {
    const net = installFakePrefetchFetch();
    try {
      const batch = [
        { href: "/workbench/assets/a.js", as: "script" as const },
        { href: "/workbench/assets/b.css", as: "style" as const },
        { href: "/workbench/assets/c.js", as: "script" as const },
      ];
      const controller = new AbortController();
      const pending = prefetchStaticAssetBatch(batch, controller.signal, 5000);
      assert.equal(net.calls.length, 3);
      assert.ok(net.calls.every((call) => call.init?.priority === "low"));
      for (const call of [...net.calls]) {
        call.resolve(new Response("ok", { status: 200 }));
      }
      await pending;
      assert.equal(isStaticAssetAlreadyLoaded("/workbench/assets/a.js"), true);
      assert.equal(isStaticAssetAlreadyLoaded("/workbench/assets/b.css"), true);
      assert.equal(isStaticAssetAlreadyLoaded("/workbench/assets/c.js"), true);

      const recordedGaps: number[] = [];
      const queueItems = [
        { id: "ui-1", phase: "ui" as const },
        { id: "engine-1", phase: "engine" as const },
        { id: "engine-2", phase: "engine" as const },
      ];
      const started: string[] = [];
      await new Promise<void>((resolve) => {
        startIdlePreloadQueue({
          items: queueItems,
          maxConcurrent: 1,
          initialDelayMs: 0,
          stepGapMs: 120,
          getStepGapMs: (next, prev) =>
            next.phase === "engine" && prev.phase !== "engine" ? 4500 : 120,
          shouldSkip: () => false,
          scheduleIdle: (cb) => {
            cb();
            return () => {};
          },
          setTimeoutFn: ((cb: () => void, ms?: number) => {
            recordedGaps.push(ms ?? 0);
            cb();
            return 0 as unknown as ReturnType<typeof setTimeout>;
          }) as typeof setTimeout,
          clearTimeoutFn: (() => {}) as typeof clearTimeout,
          run: (item) => {
            started.push(item.id);
            if (started.length === queueItems.length) resolve();
          },
        });
      });
      assert.deepEqual(started, ["ui-1", "engine-1", "engine-2"]);
      assert.deepEqual(recordedGaps, [4500, 120]);
    } finally {
      net.restore();
    }
  });
});

describe("per-surface readiness tracking", () => {
  afterEach(() => {
    resetSurfaceReadinessForTest();
  });

  it("resets readiness when transitioning to a new slow L2 surface instead of reusing initial boot ready", () => {
    let homeReadyCount = 0;
    beginSurfaceTransition("home");
    onCurrentSurfaceReady(() => {
      homeReadyCount += 1;
    });
    assert.equal(homeReadyCount, 0);
    signalBootReady();
    assert.equal(homeReadyCount, 1);

    // Navigate to slow L2 surface: must NOT fire immediately even though boot already signaled once.
    let driveReadyCount = 0;
    beginSurfaceTransition("assets");
    onCurrentSurfaceReady(() => {
      driveReadyCount += 1;
    });
    assert.equal(driveReadyCount, 0);

    // Fires only once the target L2 surface actually signals readiness.
    signalBootReady();
    assert.equal(driveReadyCount, 1);
  });
});
