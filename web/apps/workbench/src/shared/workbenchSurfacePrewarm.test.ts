import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { DokodClient } from "@dokod/sdk";
import type { WorkbenchSurface } from "../modules/agent/contract.ts";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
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
});

const { ASSISTANT_TABS_STORAGE_KEY_PREFIX } = await import("./assistantBootPrefs.ts");
const {
  AUTOMATION_PAGE_SIZE,
  LAST_SELECTED_AUTOMATION_STORAGE_KEY,
} = await import("../modules/automations/domain/models.ts");
const { NavigationPreloadController } = await import(
  "../modules/agent/domain/navigationPreload.ts"
);
const {
  SUBPAGE_PREWARM_TTL_MS,
  hasValidSubpageAssistantHomePrefetch,
  hasValidSubpageAutomationsListPrefetch,
  hasValidSubpageDriveRootPrefetch,
  invalidateSubpagePrewarm,
  prefetchSubpageAssistantHome,
  prefetchSubpageAutomationsList,
  prefetchSubpageDriveRoot,
} = await import("./bootPrefetch.ts");
const {
  clearBootApiPrefetchPool,
  confirmBootPrefetchAccount,
} = await import("./dokodClient.ts");
const {
  ALL_WORKBENCH_SURFACES,
  WorkbenchSurfacePrewarmer,
  buildIdleSurfacePrewarmOrder,
} = await import("./workbenchSurfacePrewarm.ts");

function createFakeScheduler() {
  const timers: Array<{ id: number; delayMs: number; cb: () => void; cleared: boolean }> = [];
  const idles: Array<{ cb: () => void; cancelled: boolean }> = [];
  let nextId = 1;

  const setTimeoutFn = ((cb: () => void, delayMs = 0) => {
    const entry = { id: nextId++, delayMs, cb, cleared: false };
    timers.push(entry);
    return entry.id as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;

  const clearTimeoutFn = ((id: ReturnType<typeof setTimeout>) => {
    const entry = timers.find((item) => item.id === (id as unknown as number));
    if (entry) entry.cleared = true;
  }) as typeof clearTimeout;

  const scheduleIdle = (cb: () => void) => {
    const entry = { cb, cancelled: false };
    idles.push(entry);
    return () => {
      entry.cancelled = true;
    };
  };

  const flushStep = async () => {
    const pendingTimer = timers.find((t) => !t.cleared);
    if (pendingTimer) {
      pendingTimer.cleared = true;
      pendingTimer.cb();
    }
    const pendingIdle = idles.find((i) => !i.cancelled);
    if (pendingIdle) {
      pendingIdle.cancelled = true;
      pendingIdle.cb();
    }
    await Promise.resolve();
    await Promise.resolve();
  };

  const flushAll = async (maxSteps = 40) => {
    for (let step = 0; step < maxSteps; step += 1) {
      const hasTimer = timers.some((t) => !t.cleared);
      const hasIdle = idles.some((i) => !i.cancelled);
      if (!hasTimer && !hasIdle) break;
      await flushStep();
    }
  };

  return { setTimeoutFn, clearTimeoutFn, scheduleIdle, flushStep, flushAll, timers, idles };
}

function createFakeDokodClient() {
  const calls = {
    home: [] as Array<{
      routerConversationId: string | undefined;
      signal: AbortSignal;
    }>,
    driveChildren: [] as Array<{
      folderId: string;
      cursor: string;
      sort: unknown;
      signal: AbortSignal;
    }>,
    automationList: [] as Array<{
      pageSize: number;
      pageToken: string;
      filter: unknown;
      signal: AbortSignal;
    }>,
  };

  let homeImpl: (
    signal: AbortSignal,
    pageSize?: number,
    maxBodyBytes?: number,
    routerConversationId?: string,
  ) => Promise<unknown> = async (_signal, _pageSize, _maxBodyBytes, routerConversationId) => ({
    marker: `home:${routerConversationId ?? "main"}:${calls.home.length}`,
  });

  let driveImpl: (
    folderId: string,
    cursor: string,
    signal: AbortSignal,
    sort?: unknown,
  ) => Promise<unknown> = async (folderId) => ({
    items: [{ id: `item:${folderId}:${calls.driveChildren.length}` }],
    nextCursor: "",
  });

  let automationImpl: (
    pageSize: number,
    pageToken: string,
    signal: AbortSignal,
    filter?: unknown,
  ) => Promise<unknown> = async () => ({
    automations: [{ id: `auto:${calls.automationList.length}` }],
    nextPageToken: "",
  });

  const dokod = {
    assistant: {
      home: (
        signal: AbortSignal,
        pageSize?: number,
        maxBodyBytes?: number,
        routerConversationId?: string,
      ) => {
        calls.home.push({ routerConversationId, signal });
        return homeImpl(signal, pageSize, maxBodyBytes, routerConversationId);
      },
    },
    drive: {
      children: (folderId: string, cursor: string, signal: AbortSignal, sort?: unknown) => {
        calls.driveChildren.push({ folderId, cursor, sort, signal });
        return driveImpl(folderId, cursor, signal, sort);
      },
    },
    automation: {
      list: (pageSize: number, pageToken: string, signal: AbortSignal, filter?: unknown) => {
        calls.automationList.push({ pageSize, pageToken, filter, signal });
        return automationImpl(pageSize, pageToken, signal, filter);
      },
    },
  } as unknown as DokodClient;

  return {
    dokod,
    calls,
    setHomeImpl(fn: typeof homeImpl) {
      homeImpl = fn;
    },
    setDriveImpl(fn: typeof driveImpl) {
      driveImpl = fn;
    },
    setAutomationImpl(fn: typeof automationImpl) {
      automationImpl = fn;
    },
  };
}

function createMemoryStorage(entries: Record<string, string> = {}): Pick<Storage, "getItem"> {
  const map = new Map(Object.entries(entries));
  return {
    getItem: (key: string) => map.get(key) ?? null,
  };
}

describe("buildIdleSurfacePrewarmOrder", () => {

});

describe("WorkbenchSurfacePrewarmer", () => {
  afterEach(() => {
    clearBootApiPrefetchPool();
  });

  it("prewarms home first then remaining surfaces sequentially on idle from a non-home subpage", async () => {
    confirmBootPrefetchAccount("acc-1");
    const scheduler = createFakeScheduler();
    const controller = new AbortController();
    const started: Array<{ surface: WorkbenchSurface; intent: string }> = [];

    const prewarmer = new WorkbenchSurfacePrewarmer({
      accountId: "acc-1",
      initialSurface: "workspaces",
      signal: controller.signal,
      isVisible: () => true,
      shouldSkipBackground: () => false,
      scheduleIdle: scheduler.scheduleIdle,
      setTimeoutFn: scheduler.setTimeoutFn,
      clearTimeoutFn: scheduler.clearTimeoutFn,
      prewarmSurface: async (surface, intent) => {
        started.push({ surface, intent });
      },
    });

    assert.equal(prewarmer.scheduleIdlePrewarm(), true);
    assert.equal(started.length, 0, "must wait for initial delay + idle before starting");

    await scheduler.flushStep();
    assert.deepEqual(started, [{ surface: "home", intent: "idle" }]);

    await scheduler.flushAll();
    assert.deepEqual(
      started.map((item) => item.surface),
      ["home", "computers", "connectors", "assets", "usage", "automations", "channels"],
    );
    prewarmer.dispose();
  });

  it("preloads overlays on idle, retries a failed load and skips it after success", async () => {
    confirmBootPrefetchAccount("acc-1");
    const scheduler = createFakeScheduler();
    let attempts = 0;
    const prewarmer = new WorkbenchSurfacePrewarmer({
      accountId: "acc-1",
      initialSurface: "home",
      signal: new AbortController().signal,
      isVisible: () => true,
      shouldSkipBackground: () => false,
      scheduleIdle: scheduler.scheduleIdle,
      setTimeoutFn: scheduler.setTimeoutFn,
      clearTimeoutFn: scheduler.clearTimeoutFn,
      prewarmSurface: () => {},
      preloadOverlays: async () => {
        if (++attempts === 1) throw new Error("chunk unavailable");
      },
    });
    prewarmer.scheduleIdlePrewarm();
    assert.equal(attempts, 0);
    await scheduler.flushAll();
    assert.equal(attempts, 1);
    prewarmer.scheduleIdlePrewarm();
    await scheduler.flushAll();
    assert.equal(attempts, 2);
    prewarmer.scheduleIdlePrewarm();
    await scheduler.flushAll();
    assert.equal(attempts, 2);
    prewarmer.dispose();
  });

  it("triggers immediate hover/focus prewarm on sidebar Home and deduplicates against subsequent idle", async () => {
    confirmBootPrefetchAccount("acc-1");
    const scheduler = createFakeScheduler();
    const controller = new AbortController();
    const calls: Array<{ surface: WorkbenchSurface; intent: string }> = [];

    const prewarmer = new WorkbenchSurfacePrewarmer({
      accountId: "acc-1",
      initialSurface: "assets",
      signal: controller.signal,
      isVisible: () => true,
      shouldSkipBackground: () => false,
      scheduleIdle: scheduler.scheduleIdle,
      setTimeoutFn: scheduler.setTimeoutFn,
      clearTimeoutFn: scheduler.clearTimeoutFn,
      prewarmSurface: async (surface, intent) => {
        calls.push({ surface, intent });
      },
    });

    // User hovers sidebar Home before idle fires.
    await prewarmer.prewarmIntent("home", "hover");
    assert.deepEqual(calls, [{ surface: "home", intent: "hover" }]);

    // Subsequent pointerdown and idle queue must NOT re-prewarm Home.
    await prewarmer.prewarmIntent("home", "pointerdown");
    assert.equal(calls.length, 1);

    prewarmer.scheduleIdlePrewarm();
    await scheduler.flushAll();
    assert.equal(
      calls.filter((item) => item.surface === "home").length,
      1,
      "home must only be prewarmed once",
    );
    assert.equal(
      calls.filter((item) => item.surface === "assets").length,
      0,
      "current surface must never be prewarmed",
    );
    prewarmer.dispose();
  });

  it("is a strict no-op when unauthenticated, hidden, or target surface is already mounted", async () => {
    const scheduler = createFakeScheduler();
    const controller = new AbortController();
    let visible = false;
    const calls: WorkbenchSurface[] = [];

    // 1. Unauthenticated (no confirmed account)
    const unauthPrewarmer = new WorkbenchSurfacePrewarmer({
      accountId: "acc-1",
      initialSurface: "workspaces",
      signal: controller.signal,
      isVisible: () => true,
      shouldSkipBackground: () => false,
      scheduleIdle: scheduler.scheduleIdle,
      setTimeoutFn: scheduler.setTimeoutFn,
      clearTimeoutFn: scheduler.clearTimeoutFn,
      prewarmSurface: async (surface) => {
        calls.push(surface);
      },
    });
    assert.equal(unauthPrewarmer.scheduleIdlePrewarm(), false);
    await unauthPrewarmer.prewarmIntent("home", "hover");
    await scheduler.flushAll();
    assert.equal(calls.length, 0);
    unauthPrewarmer.dispose();

    // 2. Hidden page
    confirmBootPrefetchAccount("acc-1");
    const hiddenPrewarmer = new WorkbenchSurfacePrewarmer({
      accountId: "acc-1",
      initialSurface: "workspaces",
      signal: controller.signal,
      isVisible: () => visible,
      shouldSkipBackground: () => false,
      scheduleIdle: scheduler.scheduleIdle,
      setTimeoutFn: scheduler.setTimeoutFn,
      clearTimeoutFn: scheduler.clearTimeoutFn,
      prewarmSurface: async (surface) => {
        calls.push(surface);
      },
    });
    assert.equal(hiddenPrewarmer.scheduleIdlePrewarm(), false);
    await hiddenPrewarmer.prewarmIntent("home", "hover");
    await scheduler.flushAll();
    assert.equal(calls.length, 0);

    // 3. Once visible, Home mounted -> never prewarms Home again even after leaving Home
    visible = true;
    hiddenPrewarmer.markActiveSurface("home");
    hiddenPrewarmer.markActiveSurface("assets");
    await hiddenPrewarmer.prewarmIntent("home", "hover");
    assert.equal(calls.includes("home"), false);
    hiddenPrewarmer.dispose();
  });

  it("disposes and cancels pending idle queue immediately on logout or account switch", async () => {
    confirmBootPrefetchAccount("acc-A");
    const scheduler = createFakeScheduler();
    const controller = new AbortController();
    const calls: WorkbenchSurface[] = [];
    let disposedCallbackCount = 0;

    const prewarmer = new WorkbenchSurfacePrewarmer({
      accountId: "acc-A",
      initialSurface: "workspaces",
      signal: controller.signal,
      isVisible: () => true,
      shouldSkipBackground: () => false,
      scheduleIdle: scheduler.scheduleIdle,
      setTimeoutFn: scheduler.setTimeoutFn,
      clearTimeoutFn: scheduler.clearTimeoutFn,
      prewarmSurface: async (surface) => {
        calls.push(surface);
      },
      onDispose: () => {
        disposedCallbackCount += 1;
      },
    });

    prewarmer.scheduleIdlePrewarm();
    // Account switch triggers clearBootApiPrefetchPool()
    confirmBootPrefetchAccount("acc-B");
    assert.equal(prewarmer.isDisposed, true);
    assert.equal(disposedCallbackCount, 1);

    await scheduler.flushAll();
    await prewarmer.prewarmIntent("home", "hover");
    assert.equal(calls.length, 0);
  });
});

describe("subpage API prewarm slots (Home / Drive / Automations)", () => {
  afterEach(() => {
    clearBootApiPrefetchPool();
  });

  it("prewarms /v1/assistant/home from a subpage and consumes it with 1 total request even after 25s", async () => {
    let clock = 1_000;
    const now = () => clock;
    confirmBootPrefetchAccount("acc-1");
    const fake = createFakeDokodClient();
    const storage = createMemoryStorage();

    const first = prefetchSubpageAssistantHome(fake.dokod, "acc-1", { now, storage });
    assert.equal(first.started, true);
    assert.equal(fake.calls.home.length, 1);
    await first.promise;

    // Repeated call within TTL is a 100% idempotent no-op.
    const dup = prefetchSubpageAssistantHome(fake.dokod, "acc-1", { now, storage });
    assert.equal(dup.started, false);
    assert.equal(dup.alreadyWarm, true);
    assert.equal(fake.calls.home.length, 1);

    // 25 seconds later (well past 2s, within 60s SUBPAGE_PREWARM_TTL_MS): still valid!
    clock += 25_000;
    assert.equal(hasValidSubpageAssistantHomePrefetch(fake.dokod, "acc-1", now), true);

    const consumed = await fake.dokod.assistant.home(new AbortController().signal);
    assert.deepEqual(consumed, { marker: "home:main:1" });
    assert.equal(fake.calls.home.length, 1, "must reuse prewarmed response with zero duplicate requests");

    // Subsequent call after single-use claim hits network fresh.
    const second = await fake.dokod.assistant.home(new AbortController().signal);
    assert.deepEqual(second, { marker: "home:main:2" });
    assert.equal(fake.calls.home.length, 2);
  });

  it("matches saved side-router tab on subpage Home prewarm and skips local drafts", async () => {
    confirmBootPrefetchAccount("acc-1");
    const fake = createFakeDokodClient();
    const sideStorage = createMemoryStorage({
      [ASSISTANT_TABS_STORAGE_KEY_PREFIX + "acc-1"]: JSON.stringify({
        openTabOrder: ["rc-main", "rc-side"],
        activeTabId: "rc-side",
        mainId: "rc-main",
      }),
    });

    const prewarm = prefetchSubpageAssistantHome(fake.dokod, "acc-1", { storage: sideStorage });
    assert.equal(prewarm.started, true);
    assert.equal(prewarm.targetKey, "rc-side");
    assert.equal(fake.calls.home.length, 1);
    assert.equal(fake.calls.home[0]?.routerConversationId, "rc-side");

    const consumed = await fake.dokod.assistant.home(
      new AbortController().signal,
      undefined,
      undefined,
      "rc-side",
    );
    assert.deepEqual(consumed, { marker: "home:rc-side:1" });
    assert.equal(fake.calls.home.length, 1);

    // Local draft tab must not speculatively fetch /v1/assistant/home.
    const draftStorage = createMemoryStorage({
      [ASSISTANT_TABS_STORAGE_KEY_PREFIX + "acc-1"]: JSON.stringify({
        openTabOrder: ["rc-main", "draft-1"],
        activeTabId: "draft-1",
        mainId: "rc-main",
        drafts: { "draft-1": { id: "draft-1" } },
      }),
    });
    const draftPrewarm = prefetchSubpageAssistantHome(fake.dokod, "acc-1", {
      storage: draftStorage,
    });
    assert.equal(draftPrewarm.started, false);
    assert.equal(fake.calls.home.length, 1);
  });

  it("immediately invalidates and aborts unclaimed prewarms on logout or account switch (no cross-account leak)", async () => {
    confirmBootPrefetchAccount("acc-A");
    const fake = createFakeDokodClient();
    let resolveInFlight: ((v: unknown) => void) | null = null;
    fake.setHomeImpl(
      () =>
        new Promise((resolve) => {
          resolveInFlight = resolve;
        }),
    );

    const prewarm = prefetchSubpageAssistantHome(fake.dokod, "acc-A", {
      storage: createMemoryStorage(),
    });
    assert.equal(prewarm.started, true);
    assert.equal(fake.calls.home.length, 1);
    const firstSignal = fake.calls.home[0]!.signal;
    assert.equal(firstSignal.aborted, false);

    // Switch to account B -> immediately aborts acc-A's in-flight request & clears slot.
    confirmBootPrefetchAccount("acc-B");
    assert.equal(firstSignal.aborted, true);
    assert.equal(hasValidSubpageAssistantHomePrefetch(fake.dokod, "acc-A"), false);
    assert.equal(hasValidSubpageAssistantHomePrefetch(fake.dokod, "acc-B"), false);

    resolveInFlight?.({ marker: "LEAKED_FROM_ACC_A" });
    await prewarm.promise;

    // Account B calling home must NEVER receive Account A's payload.
    fake.setHomeImpl(async () => ({ marker: "FRESH_FOR_ACC_B" }));
    const accBResult = await fake.dokod.assistant.home(new AbortController().signal);
    assert.deepEqual(accBResult, { marker: "FRESH_FOR_ACC_B" });
    assert.equal(fake.calls.home.length, 2);
  });

  it("expires unclaimed prewarm after TTL and supports explicit realtime invalidation", async () => {
    let clock = 10_000;
    const now = () => clock;
    confirmBootPrefetchAccount("acc-1");
    const fake = createFakeDokodClient();
    const storage = createMemoryStorage();

    prefetchSubpageAssistantHome(fake.dokod, "acc-1", { now, storage });
    assert.equal(fake.calls.home.length, 1);
    clock += SUBPAGE_PREWARM_TTL_MS + 1;
    assert.equal(hasValidSubpageAssistantHomePrefetch(fake.dokod, "acc-1", now), false);

    const freshAfterExpiry = await fake.dokod.assistant.home(new AbortController().signal);
    assert.deepEqual(freshAfterExpiry, { marker: "home:main:2" });
    assert.equal(fake.calls.home.length, 2);

    // Realtime invalidation discards unclaimed prewarm.
    prefetchSubpageAssistantHome(fake.dokod, "acc-1", { now, storage });
    assert.equal(fake.calls.home.length, 3);
    invalidateSubpagePrewarm(fake.dokod, "home");
    assert.equal(hasValidSubpageAssistantHomePrefetch(fake.dokod, "acc-1", now), false);
    const freshAfterInvalidation = await fake.dokod.assistant.home(new AbortController().signal);
    assert.deepEqual(freshAfterInvalidation, { marker: "home:main:4" });
    assert.equal(fake.calls.home.length, 4);
  });

  it("returns false on skipped or partially failed prewarm so NavigationPreloadController retries on subsequent hover", async () => {
    confirmBootPrefetchAccount("acc-1");
    let visible = false;
    let chunkLoaded = false;
    let sourcesLoaded = false;
    let directoryReady = true; // e.g. already hydrated by startup refresh
    let attempt = 0;

    const prewarmer = new WorkbenchSurfacePrewarmer({
      accountId: "acc-1",
      initialSurface: "home",
      signal: new AbortController().signal,
      isVisible: () => visible,
      isSurfaceWarm: (surface) =>
        surface === "computers" && chunkLoaded && sourcesLoaded && directoryReady,
      prewarmSurface: async (surface) => {
        if (surface !== "computers") return true;
        attempt += 1;
        if (attempt === 1) {
          // Chunk loads, directory is already ready, but source catalog fails!
          chunkLoaded = true;
          sourcesLoaded = false;
          return false;
        }
        // Second real attempt succeeds for both chunk and sources.
        chunkLoaded = true;
        sourcesLoaded = true;
        return true;
      },
    });
    const navController = new NavigationPreloadController("home", 200);
    const handler = (surface: WorkbenchSurface, intent: "hover" | "pointerdown") =>
      prewarmer.prewarmIntent(surface, intent);

    // 1. Hover while tab is hidden -> skipped -> returns false -> NOT marked warmed.
    await navController.trigger("computers", "hover", handler);
    assert.equal(attempt, 0);
    assert.equal(navController.isWarmed("computers", "hover"), false);

    // 2. Tab becomes visible; first hover suffers partial failure (sources failed) -> NOT marked warmed.
    visible = true;
    await navController.trigger("computers", "hover", handler);
    assert.equal(attempt, 1);
    assert.equal(navController.isWarmed("computers", "hover"), false);

    // 3. Subsequent hover retries cleanly, succeeds -> marked warmed!
    await navController.trigger("computers", "hover", handler);
    assert.equal(attempt, 2);
    assert.equal(navController.isWarmed("computers", "hover"), true);

    // 4. Repeated hover is now deduplicated.
    await navController.trigger("computers", "hover", handler);
    assert.equal(attempt, 2);

    prewarmer.dispose();
    navController.dispose();
  });

  it("checks live isSurfaceWarm after prewarmSurface resolves so swallowed errors never lock out retries", async () => {
    confirmBootPrefetchAccount("acc-1");
    let actuallyWarm = false;
    let attempts = 0;
    const prewarmer = new WorkbenchSurfacePrewarmer({
      accountId: "acc-1",
      initialSurface: "home",
      signal: new AbortController().signal,
      isVisible: () => true,
      isSurfaceWarm: () => actuallyWarm,
      prewarmSurface: async () => {
        attempts += 1;
        if (attempts === 2) {
          actuallyWarm = true;
        }
        // Deliberately resolves void without returning false to verify isSurfaceWarm guard.
      },
    });

    assert.equal(await prewarmer.prewarmIntent("computers", "hover"), false);
    assert.equal(attempts, 1);
    assert.equal(await prewarmer.prewarmIntent("computers", "hover"), true);
    assert.equal(attempts, 2);
    // Once warm, subsequent intent is a fast no-op returning true.
    assert.equal(await prewarmer.prewarmIntent("computers", "hover"), true);
    assert.equal(attempts, 2);
    prewarmer.dispose();
  });

  it("chains read-only automations run-history and GitHub catalog/repos prewarm and invalidates them together", async () => {
    confirmBootPrefetchAccount("acc-1");
    const listPageSizes: number[] = [];
    let runsCalls: Array<{ id: string; size: number }> = [];
    let catalogCalls = 0;
    let reposCalls = 0;
    const fakeDokod = {
      automation: {
        list: async (pageSize: number) => {
          listPageSizes.push(pageSize);
          return {
            automations: [
              { id: "auto-1", triggers: [{ type: "cron" }] },
              { id: "auto-2", triggers: [{ type: "interval" }] },
            ],
            nextPageToken: "",
          };
        },
        runs: async (id: string, size: number) => {
          runsCalls.push({ id, size });
          return { runs: [{ id: "run-1" }], nextPageToken: "" };
        },
        github: {
          catalog: async () => {
            catalogCalls += 1;
            return { available: true };
          },
          repositories: async () => {
            reposCalls += 1;
            return { repositories: [{ fullName: "acme/repo" }] };
          },
        },
      },
    } as unknown as Parameters<typeof prefetchSubpageAutomationsList>[0];

    const storage = {
      getItem: (key: string) =>
        key === LAST_SELECTED_AUTOMATION_STORAGE_KEY ? "auto-2" : null,
    };

    const res = prefetchSubpageAutomationsList(fakeDokod, "acc-1", { storage });
    await res.promise;
    await Promise.resolve();
    await Promise.resolve();

    assert.deepEqual(listPageSizes, [AUTOMATION_PAGE_SIZE]);
    assert.deepEqual(runsCalls, [{ id: "auto-2", size: 6 }]);
    assert.equal(catalogCalls, 1);
    assert.equal(reposCalls, 1);

    // Foreground claims consume every prefetched slot with zero extra network calls.
    const claimedList = await fakeDokod.automation.list(AUTOMATION_PAGE_SIZE, "", new AbortController().signal, undefined);
    const claimedRuns = await fakeDokod.automation.runs("auto-2", 6, "", new AbortController().signal);
    const claimedCatalog = await fakeDokod.automation.github.catalog(new AbortController().signal);
    const claimedRepos = await fakeDokod.automation.github.repositories(new AbortController().signal);
    assert.equal(claimedList.automations.length, 2);
    assert.equal(claimedRuns.runs.length, 1);
    assert.equal(claimedCatalog.available, true);
    assert.equal(claimedRepos.repositories.length, 1);
    assert.equal(listPageSizes.length, 1);
    assert.equal(runsCalls.length, 1);
    assert.equal(catalogCalls, 1);
    assert.equal(reposCalls, 1);

    // Second prewarm + invalidate cancels companion slots cleanly.
    const second = prefetchSubpageAutomationsList(fakeDokod, "acc-1", { storage });
    await second.promise;
    invalidateSubpagePrewarm(fakeDokod, "automations");
    await fakeDokod.automation.runs("auto-2", 6, "", new AbortController().signal);
    assert.equal(runsCalls.length, 3);
  });

  it("prefetches runs for the page's default scheduled selection and skips runs when only GitHub rules exist", async () => {
    confirmBootPrefetchAccount("acc-1");
    let runsCalls: Array<{ id: string; size: number }> = [];
    const mixedDokod = {
      automation: {
        list: async () => ({
          automations: [
            { id: "gh-1", triggers: [{ type: "github" }] },
            { id: "time-1", triggers: [{ type: "cron" }] },
            { id: "time-2", triggers: [{ type: "once" }] },
          ],
          nextPageToken: "",
        }),
        runs: async (id: string, size: number) => {
          runsCalls.push({ id, size });
          return { runs: [{ id: "run-time-1" }], nextPageToken: "" };
        },
      },
    } as unknown as Parameters<typeof prefetchSubpageAutomationsList>[0];

    const rememberedGitHub = createMemoryStorage({
      [LAST_SELECTED_AUTOMATION_STORAGE_KEY]: "gh-1",
    });
    const res = prefetchSubpageAutomationsList(mixedDokod, "acc-1", {
      storage: rememberedGitHub,
    });
    await res.promise;
    await Promise.resolve();
    await Promise.resolve();

    assert.deepEqual(runsCalls, [{ id: "time-1", size: 6 }]);

    runsCalls = [];
    const githubOnlyDokod = {
      automation: {
        list: async () => ({
          automations: [{ id: "gh-1", triggers: [{ type: "github" }] }],
          nextPageToken: "",
        }),
        runs: async (id: string, size: number) => {
          runsCalls.push({ id, size });
          return { runs: [], nextPageToken: "" };
        },
      },
    } as unknown as Parameters<typeof prefetchSubpageAutomationsList>[0];

    const githubOnly = prefetchSubpageAutomationsList(githubOnlyDokod, "acc-1", {
      storage: rememberedGitHub,
    });
    await githubOnly.promise;
    await Promise.resolve();
    await Promise.resolve();

    assert.deepEqual(runsCalls, []);
  });
});
