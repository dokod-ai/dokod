import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast = Object.assign(() => '1', { error() {}, success() {}, dismiss() {}, getToasts() { return []; } });";
const LOCAL_CACHE_STUB_URL =
  "data:text/javascript,export async function readLocalReadCache(){return null;} export function writeLocalReadCache(){} export function onLocalReadCacheCleared(){return () => {};}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/localReadCache")) {
      return { url: LOCAL_CACHE_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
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

const { proxy, subscribe } = await import("valtio/vanilla");
const { InboxService: InboxServiceWithViewer } = await import("./inbox-service.ts");
const { PullRequestViewerService } = await import("./pull-request-viewer-service.ts");
const { bindRightPaneCoordination } = await import("./right-pane-coordinator.ts");
const { archiveUndoKey } = await import("../domain/archiveUndo.ts");
const { CompanionSidebarService } = await import("../../companion-sidebar/application/companionSidebarService.ts");

/** An Inbox for the tests that open no pull request. */
class InboxService extends InboxServiceWithViewer {
  constructor(client: never) {
    super(client, { store: { active: null }, close() {} } as never);
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeItem(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    state: "active",
    pinned: false,
    unread: false,
    originKind: "assistant",
    title: `Item ${id}`,
    summary: "",
    occurredAt: "2026-12-12T10:00:00Z",
    updatedAt: "2026-12-12T10:00:00Z",
    displayAt: "2026-12-12T10:00:00Z",
    facts: {},
    assets: [],
    ...overrides,
  };
}

it("loads each chat image once and keeps a failed image local to the timeline", async () => {
  const requests: string[] = [];
  const service = new InboxService({
    assetContentURL: async (itemId: string, assetId: string, mode: string) => {
      requests.push(`${itemId}/${assetId}/${mode}`);
      if (assetId === "missing") throw new Error("unavailable");
      return { url: "https://cdn.example/original" };
    },
  } as never);
  const stop = service.watchChatImages("inbox-item", [
    { parts: [{ imageAssetId: "image" }] },
    { parts: [{ text: "caption" }, { imageAssetId: "missing" }, { imageAssetId: "image" }] },
  ]);
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(requests, ["inbox-item/image/inline", "inbox-item/missing/inline"]);
    assert.deepEqual(service.store.chatImages, {
      itemId: "inbox-item",
      previews: {
        image: "https://cdn.example/original",
        missing: null,
      },
    });
    assert.equal(service.store.error, "");
  } finally {
    stop?.();
    service.dispose();
  }
});

it("leaves the current chat image projection intact when the previous detail's request finishes", async () => {
  const previous = deferred<{ url: string }>();
  let previousSignal: AbortSignal | undefined;
  const service = new InboxService({
    assetContentURL: async (itemId: string, _assetId: string, _mode: string, signal: AbortSignal) => {
      if (itemId === "previous") {
        previousSignal = signal;
        return previous.promise;
      }
      return { url: "https://cdn.example/current" };
    },
  } as never);
  const messages = [{ parts: [{ imageAssetId: "image" }] }];
  const stopPrevious = service.watchChatImages("previous", messages);
  stopPrevious?.();
  const stopCurrent = service.watchChatImages("current", messages);
  try {
    assert.equal(previousSignal?.aborted, true);
    previous.resolve({ url: "https://cdn.example/previous" });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(service.store.chatImages?.itemId, "current");
    assert.equal(service.store.chatImages?.previews.image, "https://cdn.example/current");
  } finally {
    stopCurrent?.();
    service.dispose();
  }
});

describe("InboxService SWR tab snapshots", () => {
  it("retains archivedSnapshot across tab switches without clearing to loading", async () => {
    const activeItem = makeItem("a-1", { state: "active" });
    const archivedItem = makeItem("r-1", { state: "archived" });

    let nextArchivedGate: ReturnType<typeof deferred<{ items: unknown[]; connectors: []; nextCursor: string }>> | null = null;

    const client = {
      list: async (query: { state?: string }) => {
        if (query.state === "archived") {
          if (nextArchivedGate) {
            const gate = nextArchivedGate;
            nextArchivedGate = null;
            return gate.promise;
          }
          return { items: [archivedItem], connectors: [], nextCursor: "" };
        }
        return { items: [activeItem], connectors: [], nextCursor: "" };
      },
    };

    const service = new InboxService(client as never);
    await service.load();
    assert.deepEqual(service.store.items.map((i) => i.id), ["a-1"]);

    // Visit archived once so archivedSnapshot is populated.
    service.selectItemState("archived");
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(service.store.phase, "ready");
    assert.deepEqual(service.store.items.map((i) => i.id), ["r-1"]);

    // Switch back to active, then back to archived while archived reload is still pending.
    service.selectItemState("active");
    assert.equal(service.store.phase, "ready");
    assert.deepEqual(service.store.items.map((i) => i.id), ["a-1"]);

    const archivedGate = deferred<{ items: unknown[]; connectors: []; nextCursor: string }>();
    nextArchivedGate = archivedGate;
    service.selectItemState("archived");
    assert.equal(service.store.phase, "ready", "archived tab must restore snapshot immediately");
    assert.deepEqual(service.store.items.map((i) => i.id), ["r-1"]);
    archivedGate.resolve({ items: [archivedItem], connectors: [], nextCursor: "" });
    await new Promise((r) => setTimeout(r, 10));

    service.dispose();
  });
});

describe("InboxService auto-refresh throttling and deferred visibility sync", () => {
  it("skips redundant follow-up list GET when auto refresh is throttled and defers external sync until settled", async () => {
    const prevDocument = (globalThis as { document?: unknown }).document;
    const listeners = new Set<() => void>();
    (globalThis as { document?: unknown }).document = {
      visibilityState: "visible",
      addEventListener: (_event: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_event: string, fn: () => void) => listeners.delete(fn),
    };

    try {
      let listCalls = 0;
      const refreshCalls: string[] = [];
      let nextThrottled = true;
      const item = makeItem("i-1");
      const client = {
        list: async () => {
          listCalls += 1;
          return { items: [item], connectors: [], nextCursor: "" };
        },
        refresh: async (mode: string) => {
          refreshCalls.push(mode);
          return { throttled: nextThrottled };
        },
      };

      const service = new InboxService(client as never);
      // With deferAutoRefreshMs > 0, initial load runs once while external refresh waits.
      const stop = service.watchVisible({ deferAutoRefreshMs: 40 });
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(listCalls, 1, "initial list read runs once immediately");
      assert.deepEqual(refreshCalls, [], "external auto refresh is deferred past first-screen window");

      // After defer delay fires and server returns { throttled: true }, do NOT fire a 2nd list GET.
      await new Promise((r) => setTimeout(r, 60));
      assert.deepEqual(refreshCalls, ["auto"]);
      assert.equal(listCalls, 1, "throttled auto refresh must skip redundant follow-up list GET");
      stop();

      // When server runs actual sync ({ throttled: false }) after reopening, silent snapshot + post-sync reload update items.
      nextThrottled = false;
      const stop2 = service.watchVisible({ deferAutoRefreshMs: 0 });
      await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual(refreshCalls, ["auto", "auto"]);
      assert.ok(listCalls >= 2, "reopening Inbox refreshes dokod snapshot and picks up non-throttled sync");
      stop2();

      // Manual refresh ALWAYS reloads list even when throttled.
      const beforeManual = listCalls;
      nextThrottled = true;
      await service.refresh();
      assert.deepEqual(refreshCalls, ["auto", "auto", "manual"]);
      assert.equal(listCalls, beforeManual + 1, "manual refresh must still read committed state");

      service.dispose();
    } finally {
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  });

  it("keeps an in-flight auto refresh alive across hide/reopen without aborting or duplicating it", async () => {
    const prevDocument = (globalThis as { document?: unknown }).document;
    const listeners = new Set<() => void>();
    const doc = {
      visibilityState: "visible",
      addEventListener: (_event: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_event: string, fn: () => void) => listeners.delete(fn),
    };
    (globalThis as { document?: unknown }).document = doc;

    try {
      let version = 1;
      let listCalls = 0;
      const refreshSignals: AbortSignal[] = [];
      let pendingRefresh = deferred<{ throttled: boolean }>();
      const client = {
        list: async () => {
          listCalls += 1;
          return { items: [makeItem(`v-${version}`)], connectors: [], nextCursor: "" };
        },
        refresh: async (_mode: string, signal?: AbortSignal) => {
          if (signal) refreshSignals.push(signal);
          return pendingRefresh.promise;
        },
      };

      const service = new InboxService(client as never);
      const stop1 = service.watchVisible({ deferAutoRefreshMs: 0 });
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(refreshSignals.length, 1);
      assert.equal(refreshSignals[0]?.aborted, false);

      // Hiding the tab or unmounting the Inbox pane stops scheduling future
      // polls but MUST NOT abort the in-flight refresh.
      doc.visibilityState = "hidden";
      for (const fn of listeners) fn();
      stop1();
      assert.equal(refreshSignals[0]?.aborted, false, "hiding/closing Inbox must not abort in-flight auto refresh");

      // Reopening while the first refresh is still in flight coalesces instead
      // of firing a duplicate POST /v1/inbox/refresh.
      doc.visibilityState = "visible";
      const stop2 = service.watchVisible({ deferAutoRefreshMs: 0 });
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(refreshSignals.length, 1, "reopening during in-flight auto refresh must coalesce");

      // Completing the first refresh while visible loads the newly synced item.
      version = 2;
      pendingRefresh.resolve({ throttled: false });
      await new Promise((r) => setTimeout(r, 15));
      assert.deepEqual(service.store.items.map((i) => i.id), ["v-2"]);

      // Completing an in-flight auto refresh while hidden skips a redundant
      // background list GET; disposing the service aborts any active refresh.
      const listBeforeSecond = listCalls;
      pendingRefresh = deferred<{ throttled: boolean }>();
      stop2();
      const stop3 = service.watchVisible({ deferAutoRefreshMs: 0 });
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(refreshSignals.length, 2);
      const listAfterOpen = listCalls;
      assert.ok(listAfterOpen >= listBeforeSecond);
      doc.visibilityState = "hidden";
      for (const fn of listeners) fn();
      pendingRefresh.resolve({ throttled: false });
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(listCalls, listAfterOpen, "hidden completion must skip redundant background list GET");

      // Disposing the service aborts an active auto refresh.
      pendingRefresh = deferred<{ throttled: boolean }>();
      doc.visibilityState = "visible";
      for (const fn of listeners) fn();
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(refreshSignals.length, 3);
      assert.equal(refreshSignals[2]?.aborted, false);
      stop3();
      service.dispose();
      assert.equal(refreshSignals[2]?.aborted, true, "service.dispose must abort in-flight auto refresh");
    } finally {
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  });
});

describe("InboxService Pin Hub store & archive-undo boundaries", () => {
  it("loads all pinned inbox items via pinnedOnly pagination independent of right-rail list", async () => {
    const railItem = makeItem("rail-1", { state: "active", pinned: false });
    const pinPage1 = makeItem("pin-1", {
      state: "active",
      pinned: true,
      displayAt: "2026-12-12T10:00:00Z",
    });
    const pinPage2 = makeItem("pin-2", {
      state: "active",
      pinned: true,
      displayAt: "2026-12-12T11:00:00Z",
    });

    const queries: Array<{ pinnedOnly?: boolean; cursor?: string; pageSize?: number }> = [];
    const client = {
      list: async (query: { pinnedOnly?: boolean; cursor?: string; pageSize?: number }) => {
        queries.push(query);
        if (query.pinnedOnly) {
          if (!query.cursor) {
            return { items: [pinPage1], connectors: [], nextCursor: "cursor-2" };
          }
          return { items: [pinPage2], connectors: [], nextCursor: "" };
        }
        return { items: [railItem], connectors: [], nextCursor: "" };
      },
    };

    const service = new InboxService(client as never);
    await service.load();
    assert.deepEqual(service.store.items.map((item) => item.id), ["rail-1"]);

    await service.ensurePinnedLoaded();
    assert.equal(service.store.pinnedLoaded, true);
    // Ordered newest displayAt first and independent of right-rail items.
    assert.deepEqual(service.store.pinnedItems.map((item) => item.id), ["pin-2", "pin-1"]);
    assert.equal(
      queries.filter((q) => q.pinnedOnly).length,
      2,
      "should paginate pinnedOnly until cursor is exhausted",
    );

    service.dispose();
  });

  it("reconciles cross-device pins without discarding pins beyond the active page", async () => {
    const pinned = (id: string) => makeItem(id, { pinned: true });
    let pinnedReads = 0;
    let items = [pinned("archived"), pinned("removed"), makeItem("new")];
    let nextCursor = "more";
    const service = new InboxService({
      list: async ({ pinnedOnly }: { pinnedOnly?: boolean }) => {
        if (pinnedOnly) {
          pinnedReads++;
          return { items: [pinned("archived"), pinned("removed"), pinned("outside")], connectors: [] };
        }
        return { items, nextCursor, connectors: [] };
      },
    } as never);
    const pins = () => service.store.pinnedItems.map(item => item.id);
    try {
      await service.ensurePinnedLoaded();
      await service.load();
      items = [pinned("archived"), makeItem("removed"), pinned("new")];
      await service.reloadFromRealtime();
      assert.deepEqual(pins(), ["outside", "new", "archived"]);
      items = [pinned("new")];
      await service.reloadSilent();
      assert.ok(pins().includes("archived"), "a cursor can displace a pin onto the next page");
      items = [pinned("new"), pinned("archived")];
      await service.reloadSilent();
      items = [pinned("new")];
      nextCursor = "";
      await service.reloadSilent();
      assert.deepEqual(pins(), ["outside", "new"]);
      assert.equal(pinnedReads, 1);
    } finally {
      service.dispose();
    }
  });

  it("keeps flat Hub rows and respects an optimistic unpin during a rail refresh", async () => {
    const head = makeItem("head", { pinned: true, group: { groupKey: "g", memberCount: 2 } });
    const update = deferred<unknown>();
    const service = new InboxService({
      list: async ({ pinnedOnly }: { pinnedOnly?: boolean }) => ({
        items: pinnedOnly ? [makeItem("member", { pinned: true })] : [head],
        connectors: [],
      }),
      update: () => update.promise,
    } as never);
    try {
      await service.ensurePinnedLoaded();
      await service.load();
      const hub = service.store.pinnedItems.find(item => item.id === head.id);
      assert.ok(hub);
      assert.equal(hub.group, undefined);
      assert.equal(service.store.items[0]?.group?.groupKey, "g");
      const unpin = service.setPinned(hub);
      await service.reloadSilent();
      assert.deepEqual(service.store.pinnedItems.map(item => item.id), ["member"]);
      assert.equal(service.store.items[0]?.pinned, false);
      assert.equal(service.store.byId.head?.item?.pinned, false);
      update.resolve(makeItem("head"));
      await unpin;
    } finally {
      service.dispose();
    }
  });

  it("deduplicates pages by item and group, resetting membership after a refresh", async () => {
    const grouped = (id: string) => makeItem(id, { group: { groupKey: "topic" } });
    const pages = [
      [grouped("a")],
      [grouped("b"), makeItem("c"), makeItem("c")],
      [makeItem("c"), grouped("d"), makeItem("e")],
      [makeItem("z")],
      [grouped("b"), makeItem("c")],
    ];
    const service = new InboxService({
      list: async () => ({ items: pages.shift(), connectors: [], nextCursor: String(pages.length) }),
      refresh: async () => ({ throttled: false }),
    } as never);
    try {
      await service.load();
      await service.loadMore();
      await service.loadMore();
      assert.deepEqual(service.store.items.map(item => item.id), ["a", "c", "e"]);
      await service.refresh();
      await service.loadMore();
      assert.deepEqual(service.store.items.map(item => item.id), ["z", "b", "c"]);
    } finally {
      service.dispose();
    }
  });

  it("removes archived pinned item immediately and restores pinned state on immediate undo", async () => {
    const pinnedItem = makeItem("pin-archive-1", {
      state: "active",
      pinned: true,
      displayAt: "2026-12-12T12:00:00Z",
    });
    let archivedOnServer = 0;
    const client = {
      list: async (query: { pinnedOnly?: boolean }) => {
        if (query.pinnedOnly) {
          return { items: [pinnedItem], connectors: [], nextCursor: "" };
        }
        return { items: [pinnedItem], connectors: [], nextCursor: "" };
      },
      archive: async () => {
        archivedOnServer += 1;
        return { ...pinnedItem, state: "archived", pinned: false };
      },
    };

    const service = new InboxService(client as never);
    await service.load();
    await service.ensurePinnedLoaded();
    assert.deepEqual(service.store.pinnedItems.map((item) => item.id), ["pin-archive-1"]);

    // Archiving removes the item from pinnedItems immediately (during the 4s undo window).
    service.archive("pin-archive-1");
    assert.deepEqual(service.store.pinnedItems.map((item) => item.id), []);

    // Immediate undo cancels server archive and restores pinned=true in pinnedItems and main list.
    assert.equal(service.archiveUndo.undoLast(), true);
    assert.equal(archivedOnServer, 0);
    assert.deepEqual(service.store.pinnedItems.map((item) => item.id), ["pin-archive-1"]);
    assert.equal(service.store.pinnedItems[0]?.pinned, true);
    assert.equal(service.store.items[0]?.pinned, true);

    service.dispose();
  });

  it("skips pinned items during archiveMany to match backend ArchiveBatch protection", async () => {
    const pinned = makeItem("pinned-1", { state: "active", pinned: true });
    const unpinned = makeItem("unpinned-1", { state: "active", pinned: false });
    const archivedBatches: Array<{ itemIds?: string[]; groupKeys?: string[] }> = [];
    const client = {
      list: async (query: { pinnedOnly?: boolean }) => {
        if (query.pinnedOnly) return { items: [pinned], connectors: [], nextCursor: "" };
        return { items: [pinned, unpinned], connectors: [], nextCursor: "" };
      },
      archiveBatch: async (body: { itemIds?: string[]; groupKeys?: string[] }) => {
        archivedBatches.push(body);
        return { archivedCount: 1 };
      },
    };

    const service = new InboxService(client as never);
    await service.load();
    await service.ensurePinnedLoaded();

    await service.archiveMany([pinned as never, unpinned as never]);
    assert.deepEqual(service.store.pinnedItems.map((i) => i.id), ["pinned-1"]);
    assert.deepEqual(service.store.items.map((i) => i.id), ["pinned-1"]);

    // Flush pending bulk archive immediately to verify payload excludes pinned-1.
    await (service as unknown as { flushPendingArchives(): Promise<void> }).flushPendingArchives();
    assert.equal(archivedBatches.length, 1);
    assert.deepEqual(archivedBatches[0]?.itemIds, ["unpinned-1"]);
    assert.deepEqual(service.store.pinnedItems.map((i) => i.id), ["pinned-1"]);

    service.dispose();
  });

  it("does not let stale reloadPinnedItems overwrite in-flight optimistic unpin/pin or settled unpin", async () => {
    const p1 = makeItem("p1", { state: "active", pinned: true, displayAt: "2026-12-12T10:00:00Z" });
    const p2 = makeItem("p2", { state: "active", pinned: false, displayAt: "2026-12-12T11:00:00Z" });

    let serverPinnedIds = new Set(["p1"]);
    const firstReloadGate = deferred<{ items: unknown[]; connectors: []; nextCursor: string }>();
    const unpinGate = deferred<unknown>();
    const pinGate = deferred<unknown>();
    let pinnedListCalls = 0;

    const client = {
      list: async (query: { pinnedOnly?: boolean }) => {
        if (query.pinnedOnly) {
          pinnedListCalls += 1;
          if (pinnedListCalls === 1) {
            return firstReloadGate.promise;
          }
          const items = [p1, p2]
            .filter((item) => serverPinnedIds.has(item.id))
            .map((item) => ({ ...item, pinned: true }));
          return { items, connectors: [], nextCursor: "" };
        }
        return {
          items: [
            { ...p1, pinned: serverPinnedIds.has("p1") },
            { ...p2, pinned: serverPinnedIds.has("p2") },
          ],
          connectors: [],
          nextCursor: "",
        };
      },
      update: async (id: string, patch: { pinned?: boolean }) => {
        if (id === "p1" && patch.pinned === false) {
          await unpinGate.promise;
          serverPinnedIds.delete("p1");
          return { ...p1, pinned: false };
        }
        if (id === "p2" && patch.pinned === true) {
          await pinGate.promise;
          serverPinnedIds.add("p2");
          return { ...p2, pinned: true };
        }
        return { ...p1, pinned: Boolean(patch.pinned) };
      },
    };

    const service = new InboxService(client as never);
    await service.load();

    // Start reloadPinnedItems() BEFORE local optimistic mutations begin.
    const reloadPromise = service.reloadPinnedItems();

    // While reloadPinnedItems() is in-flight, user optimistically unpins p1 AND pins p2.
    const unpinPromise = service.setPinned(p1 as never);
    const pinPromise = service.setPinned(p2 as never);
    assert.deepEqual(service.store.pinnedItems.map((i) => i.id), ["p2"]);

    // Stale reload response arrives (still thinks p1 is pinned and p2 is unpinned).
    firstReloadGate.resolve({ items: [p1], connectors: [], nextCursor: "" });
    await reloadPromise;

    // Optimistic state MUST win: p1 must stay removed and p2 must stay present.
    assert.deepEqual(service.store.pinnedItems.map((i) => i.id), ["p2"]);

    // Now start a second reload while p1 unpin settles mid-flight (stale snapshot returned AFTER settle).
    const staleSecondGate = deferred<{ items: unknown[]; connectors: []; nextCursor: string }>();
    const origList = client.list;
    let interceptNext = true;
    client.list = async (query: { pinnedOnly?: boolean }) => {
      if (query.pinnedOnly && interceptNext) {
        interceptNext = false;
        return staleSecondGate.promise;
      }
      return origList(query);
    };

    const secondReload = service.reloadPinnedItems();
    unpinGate.resolve(undefined);
    pinGate.resolve(undefined);
    await Promise.all([unpinPromise, pinPromise]);

    // Resolve stale reload from before unpin/pin committed -> must discard stale snapshot & re-fetch fresh truth.
    staleSecondGate.resolve({ items: [p1], connectors: [], nextCursor: "" });
    await secondReload;
    assert.deepEqual(service.store.pinnedItems.map((i) => i.id), ["p2"]);

    service.dispose();
  });

  it("probes 0->1 pinned inbox items via a single coalesced lightweight request without 20-page storms", async () => {
    const queries: Array<{ pinnedOnly?: boolean; pageSize?: number; cursor?: string }> = [];
    let serverPinned: unknown[] = [];
    const client = {
      list: async (query: { pinnedOnly?: boolean; pageSize?: number; cursor?: string }) => {
        queries.push(query);
        if (query.pinnedOnly) {
          return { items: serverPinned, connectors: [], nextCursor: "" };
        }
        return { items: [], connectors: [], nextCursor: "" };
      },
    };

    const service = new InboxService(client as never);
    await service.ensurePinnedLoaded();
    assert.equal(service.store.pinnedItems.length, 0);
    assert.equal(queries.length, 1);

    // Burst of 5 generic inbox hints coalesces into ONE single-page probe (pageSize=20).
    let fakeNow = 1_000;
    const burst = [
      service.probePinnedPresenceFromRealtime({ debounceMs: 10, cooldownMs: 50, now: () => fakeNow }),
      service.probePinnedPresenceFromRealtime({ debounceMs: 10, cooldownMs: 50, now: () => fakeNow }),
      service.probePinnedPresenceFromRealtime({ debounceMs: 10, cooldownMs: 50, now: () => fakeNow }),
      service.probePinnedPresenceFromRealtime({ debounceMs: 10, cooldownMs: 50, now: () => fakeNow }),
      service.probePinnedPresenceFromRealtime({ debounceMs: 10, cooldownMs: 50, now: () => fakeNow }),
    ];
    await Promise.all(burst);
    assert.equal(queries.length, 2, "burst of 5 hints must coalesce into 1 probe");
    assert.equal(queries[1]?.pinnedOnly, true);
    assert.equal(queries[1]?.pageSize, 20);
    assert.equal(service.store.pinnedItems.length, 0);

    // Another tab pins the first inbox item; next probe surfaces 0->1 immediately.
    const crossTabPinned = {
      id: "cross-tab-pin-1",
      state: "active",
      pinned: true,
      occurredAt: "2026-04-06T12:00:00Z",
      updatedAt: "2026-04-06T12:00:00Z",
      title: "Pinned from tab B",
    };
    serverPinned = [crossTabPinned];
    fakeNow += 60;
    await service.probePinnedPresenceFromRealtime({
      debounceMs: 5,
      cooldownMs: 50,
      now: () => fakeNow,
    });
    assert.equal(queries.length, 3);
    assert.deepEqual(
      service.store.pinnedItems.map((i) => i.id),
      ["cross-tab-pin-1"],
    );

    service.dispose();
  });

  it("invalidates a late lightweight probe when a newer full reloadPinnedItems completes first (pinnedRefreshEpoch)", async () => {
    const staleProbeGate = deferred<{ items: unknown[]; connectors: []; nextCursor: string }>();
    const freshPinned = {
      id: "fresh-full-pin-1",
      state: "active",
      pinned: true,
      occurredAt: "2026-04-06T12:00:00Z",
      updatedAt: "2026-04-06T12:00:00Z",
      title: "Fresh full reload item",
    };
    let probeIntercepted = false;
    const client = {
      list: async (query: { pinnedOnly?: boolean; pageSize?: number }) => {
        if (query.pinnedOnly && query.pageSize === 20 && !probeIntercepted) {
          probeIntercepted = true;
          return staleProbeGate.promise;
        }
        if (query.pinnedOnly && query.pageSize === 100) {
          return { items: [freshPinned], connectors: [], nextCursor: "" };
        }
        return { items: [], connectors: [], nextCursor: "" };
      },
    };

    const service = new InboxService(client as never);
    // Start lightweight probe and let its request go in-flight.
    const probePromise = service.probePinnedPresenceFromRealtime({
      debounceMs: 0,
      cooldownMs: 0,
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(probeIntercepted, true);

    // While probe is in-flight, full reloadPinnedItems() runs and finishes completely.
    await service.reloadPinnedItems();
    assert.deepEqual(
      service.store.pinnedItems.map((i) => i.id),
      ["fresh-full-pin-1"],
    );

    // Now the stale probe resolves with empty []: must NOT overwrite the newer full list.
    staleProbeGate.resolve({ items: [], connectors: [], nextCursor: "" });
    await probePromise;
    assert.deepEqual(
      service.store.pinnedItems.map((i) => i.id),
      ["fresh-full-pin-1"],
    );

    service.dispose();
  });

  it("retains a hint arriving during in-flight ensurePinnedLoaded and defers queued probes when document.hidden is true (P2-1)", async () => {
    // 1. Cross-tab hint arrives while initial ensurePinnedLoaded() is in-flight.
    const initialLoadGate = deferred<{ items: unknown[]; connectors: []; nextCursor: string }>();
    const latePin = {
      id: "during-initial-load-pin-1",
      state: "active",
      pinned: true,
      occurredAt: "2026-04-06T12:10:00Z",
      updatedAt: "2026-04-06T12:10:00Z",
      title: "Pinned during initial load",
    };
    let probeCalls = 0;
    const client = {
      list: async (query: { pinnedOnly?: boolean; pageSize?: number }) => {
        if (query.pinnedOnly && query.pageSize === 100) {
          return initialLoadGate.promise;
        }
        if (query.pinnedOnly && query.pageSize === 20) {
          probeCalls += 1;
          return { items: [latePin], connectors: [], nextCursor: "" };
        }
        return { items: [], connectors: [], nextCursor: "" };
      },
    };

    const service = new InboxService(client as never);
    const releaseWatcher = service.acquirePinnedProbeWatcher();
    const initPromise = service.ensurePinnedLoaded();
    // Hint arrives while initial full load is still in-flight.
    const hintPromise = service.probePinnedPresenceFromRealtime({
      debounceMs: 5,
      cooldownMs: 10,
    });
    // Initial full load resolves empty -> must trigger post-cooldown rerun probe.
    initialLoadGate.resolve({ items: [], connectors: [], nextCursor: "" });
    await initPromise;
    await hintPromise;
    assert.equal(probeCalls, 1);
    assert.deepEqual(
      service.store.pinnedItems.map((i) => i.id),
      ["during-initial-load-pin-1"],
    );
    releaseWatcher();
    service.dispose();

    // 2. Queued probe timer fires while document.hidden === true -> defers until visibilitychange.
    const prevDocument = (globalThis as Record<string, unknown>).document;
    const listeners = new Set<() => void>();
    const fakeDocument = {
      hidden: false,
      visibilityState: "visible",
      addEventListener(type: string, fn: () => void) {
        if (type === "visibilitychange") listeners.add(fn);
      },
      removeEventListener(type: string, fn: () => void) {
        if (type === "visibilitychange") listeners.delete(fn);
      },
    };
    (globalThis as Record<string, unknown>).document = fakeDocument;
    try {
      let deferredProbeCalls = 0;
      const deferredPin = {
        id: "deferred-visible-pin-1",
        state: "active",
        pinned: true,
        occurredAt: "2026-04-06T12:15:00Z",
        updatedAt: "2026-04-06T12:15:00Z",
        title: "Surfaced when tab became visible",
      };
      const hiddenService = new InboxService({
        list: async (query: { pinnedOnly?: boolean }) => {
          if (query.pinnedOnly) {
            deferredProbeCalls += 1;
            return { items: [deferredPin], connectors: [], nextCursor: "" };
          }
          return { items: [], connectors: [], nextCursor: "" };
        },
      } as never);

      // Schedule while visible, then hide tab before debounce timer fires.
      const scheduled = hiddenService.probePinnedPresenceFromRealtime({
        debounceMs: 20,
        cooldownMs: 0,
      });
      fakeDocument.hidden = true;
      fakeDocument.visibilityState = "hidden";
      await scheduled;
      assert.equal(
        deferredProbeCalls,
        0,
        "must not send probe network request while document.hidden is true",
      );

      // Tab returns visible -> visibilitychange triggers the deferred probe.
      fakeDocument.hidden = false;
      fakeDocument.visibilityState = "visible";
      for (const fn of [...listeners]) fn();
      await new Promise((r) => setTimeout(r, 45));
      assert.equal(deferredProbeCalls, 1);
      assert.deepEqual(
        hiddenService.store.pinnedItems.map((i) => i.id),
        ["deferred-visible-pin-1"],
      );
      hiddenService.dispose();
    } finally {
      (globalThis as Record<string, unknown>).document = prevDocument;
    }
  });
});

it("keeps grouped detail and archives the entire group after flat Pin Hub reads and updates", async () => {
  const flat = makeItem("head", { pinned: true });
  const group = { groupKey: "group-1", memberCount: 2, members: [flat, makeItem("other")] };
  const grouped = { ...flat, pinned: false, group };
  const patches: unknown[] = [];
  const archived: string[] = [];
  const service = new InboxService({
    list: async ({ pinnedOnly }: { pinnedOnly?: boolean }) => ({ items: [pinnedOnly ? flat : grouped], connectors: [], nextCursor: "" }),
    get: async () => grouped,
    update: async (_id: string, patch: unknown) => { patches.push(patch); return { ...flat, pinned: false }; },
    archive: async (_id: string, _signal: AbortSignal, key: string) => {
      archived.push(key);
      return { ...flat, state: "archived" };
    },
  } as never);
  try {
    await service.load();
    await service.ensurePinnedLoaded();
    assert.equal(service.store.byId.head?.item?.group?.groupKey, group.groupKey);
    const unpin = service.setPinned(service.store.pinnedItems[0]!);
    assert.equal(service.store.byId.head?.item?.group?.members?.length, 2);
    await unpin;
    assert.deepEqual(patches, [{ pinned: false }]);
    assert.equal(service.store.pinnedItems.length, 0);
    service.select("head");
    const detail = service.store.byId.head!.item!;
    await service.archive(detail.id, detail.group?.groupKey);
  } finally { service.dispose(); }
  assert.deepEqual(archived, [group.groupKey]);
});

it("loads group members through a pending pin, retaining the latest pin and error state", async () => {
  const head = makeItem("head", { group: { groupKey: "g", memberCount: 2 } });
  const read = deferred<unknown>();
  const write = deferred<unknown>();
  let reads = 0;
  const service = new InboxService({
    list: async () => ({ items: [head], connectors: [], nextCursor: "" }),
    get: async () => {
      if (++reads === 1) return read.promise;
      throw new Error("offline");
    },
    update: () => write.promise,
  } as never);
  try {
    await service.load();
    service.select("head");
    const pin = service.setPinned(service.store.items[0]!);
    const detail = () => service.store.byId.head!;
    assert.equal(detail().status, "loading");
    read.resolve({ ...head, group: { groupKey: "g", memberCount: 2, members: [head, makeItem("b")] } });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(detail().status, "ready");
    assert.equal(detail().item?.group?.members?.length, 2);
    assert.equal(detail().item?.pinned, true);
    service.select("head");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(detail().status, "error");
    write.reject(new Error("refused"));
    await pin;
    assert.equal(detail().status, "error");
    assert.equal(detail().item?.pinned, false);
    assert.equal(detail().item?.group?.members?.length, 2);
  } finally { service.dispose(); }
});

it("rereads a preloaded group after its list activity changes even with the same timestamp", async () => {
  const old = makeItem("head", { group: { groupKey: "g", memberCount: 2 } });
  const latest = { ...old, title: "new", group: { groupKey: "g", memberCount: 3 } };
  let refreshed = false;
  let reads = 0;
  const service = new InboxService({
    refresh: async () => ({ throttled: false }),
    list: async () => ({ items: [refreshed ? latest : old], connectors: [], nextCursor: "" }),
    get: async () => ++reads === 1 ? old : latest,
  } as never);
  try {
    await service.load();
    service.preloadItem("head");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads, 1);
    refreshed = true;
    await service.refresh();
    assert.equal(service.store.byId.head?.item?.title, "new");
    service.select("head");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads, 2);
    assert.equal(service.store.byId.head?.item?.group?.memberCount, 3);
  } finally { service.dispose(); }
});

it("keeps newer list fields when the group endpoint returns an older snapshot", async () => {
  const old = makeItem("head", { group: { groupKey: "g", memberCount: 2 } });
  const latest = { ...old, title: "new", updatedAt: "2026-12-12T11:00:00Z" };
  const service = new InboxService({
    list: async () => ({ items: [latest], connectors: [], nextCursor: "" }),
    get: async () => old,
  } as never);
  try {
    await service.load();
    service.select("head");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(service.store.byId.head?.item?.title, "new");
  } finally { service.dispose(); }
});

it("ignores a superseded group read and preserves a committed pin on the current read", async () => {
  const head = makeItem("head", { group: { groupKey: "g", memberCount: 2 } });
  const reads = [deferred<unknown>(), deferred<unknown>()];
  let count = 0;
  let pinned = false;
  const service = new InboxService({
    list: async () => ({ items: [{ ...head, pinned }], connectors: [], nextCursor: "" }),
    get: () => reads[count++]!.promise,
    update: async () => { pinned = true; return { ...head, pinned }; },
  } as never);
  try {
    await service.load();
    service.select("head");
    await service.setPinned(service.store.items[0]!);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(count, 2);
    reads[0]!.reject(new Error("obsolete"));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(service.store.byId.head?.status, "loading");
    reads[1]!.resolve({ ...head, group: { groupKey: "g", members: [head, makeItem("b")] } });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(service.store.byId.head?.item?.pinned, true);
    assert.equal(service.store.byId.head?.item?.group?.members?.length, 2);
  } finally { service.dispose(); }
});

for (const uncertain of [true, false]) {
  it(uncertain ? "keeps the server reread after an unconfirmed unpin missed its target"
    : "restores each projection's original pin after a rejected unpin", async () => {
    const { DokodServerError } = await import("@dokod/sdk");
    const flat = makeItem("head", { pinned: true });
    const rail = makeItem("head", { updatedAt: "2026-12-12T11:00:00Z" });
    const latest = { ...flat, updatedAt: "2026-12-12T12:00:00Z" };
    const service = new InboxService({
      list: async ({ pinnedOnly }: { pinnedOnly?: boolean }) =>
        ({ items: [pinnedOnly ? flat : rail], connectors: [], nextCursor: "" }),
      update: async () => { throw new DokodServerError("failed", 200, "INTERNAL", uncertain); },
      get: async () => latest,
    } as never);
    try {
      await service.load();
      await service.ensurePinnedLoaded();
      const action = service.setPinned(service.store.pinnedItems[0]!);
      assert.equal(service.store.byId.head?.item?.updatedAt, rail.updatedAt);
      await action;
      assert.equal(service.store.pinnedItems[0]?.pinned, true);
      assert.equal(service.store.pinnedItems[0]?.updatedAt, uncertain ? latest.updatedAt : flat.updatedAt);
      for (const row of [service.store.items[0], service.store.byId.head?.item]) {
        assert.equal(row?.pinned, uncertain);
        assert.equal(row?.updatedAt, uncertain ? latest.updatedAt : rail.updatedAt);
      }
    } finally { service.dispose(); }
  });
}

it("rolls back a rail snapshot saved while a Pin Hub unpin was pending", async () => {
  const write = deferred<unknown>();
  const service = new InboxService({
    list: async ({ pinnedOnly, state }: { pinnedOnly?: boolean; state?: string }) =>
      ({ items: state === "archived" ? [] : [makeItem("head", { pinned: !!pinnedOnly })], connectors: [], nextCursor: "" }),
    update: () => write.promise,
  } as never);
  try {
    await service.load();
    await service.ensurePinnedLoaded();
    const action = service.setPinned(service.store.pinnedItems[0]!);
    service.selectItemState("archived");
    write.reject(new Error("refused"));
    await action;
    service.selectItemState("active");
    assert.equal(service.store.items[0]?.pinned, false);
    assert.equal(service.store.byId.head?.item?.pinned, false);
    assert.equal(service.store.pinnedItems[0]?.pinned, true);
  } finally { service.dispose(); }
});

it("keeps a pin completed during the detail read even if the stale detail has a later timestamp", async () => {
  const head = makeItem("head", { group: { groupKey: "g", memberCount: 2 } });
  const read = deferred<unknown>();
  const reload = deferred<unknown>();
  let listed = false;
  const service = new InboxService({
    list: async () => {
      if (listed) return reload.promise;
      listed = true;
      return { items: [head], connectors: [], nextCursor: "" };
    },
    get: () => read.promise,
    update: async () => ({ ...head, pinned: true }),
  } as never);
  try {
    await service.load();
    service.select("head");
    await service.setPinned(service.store.items[0]!);
    read.resolve({ ...head, updatedAt: "2026-12-12T11:00:00Z",
      group: { groupKey: "g", memberCount: 2, members: [head, makeItem("b")] } });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(service.store.byId.head?.item?.pinned, true);
    assert.equal(service.store.byId.head?.item?.group?.members?.length, 2);
  } finally {
    service.dispose();
    reload.resolve({ items: [], connectors: [], nextCursor: "" });
  }
});

it("downloads each asset once however often it is asked for meanwhile", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  const saves: string[] = [];
  const answer = deferred<string>();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      dokodDesktop: {
        fileDownload: { queuesSaves: true, save: (_url: string, name: string) => { saves.push(name); return answer.promise; } },
      },
    },
  });
  const link = deferred<void>();
  const service = new InboxService({
    async assetContentURL(_itemId: string, assetId: string) {
      await link.promise;
      return { url: `https://cdn.example/${assetId}` };
    },
    async markRead() {},
  } as never);
  const open = (id: string) => service.openResourceAsset("item", { type: "resource", id, name: id } as never, "download");
  try {
    const all = [open("a.zip"), open("b.zip"), open("a.zip")];
    link.resolve();
    await new Promise(resolve => setImmediate(resolve));
    void open("a.zip");
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(saves, ["a.zip", "b.zip"]);
    answer.resolve("cancelled");
    await Promise.all(all);
    await open("a.zip");
    assert.deepEqual(saves, ["a.zip", "b.zip", "a.zip"]);
  } finally {
    service.dispose();
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

describe("InboxService saved conversation messages and remarks", () => {
  it("resolves saved messages, saves new messages, updates remarks, and clears saved state on archive", async () => {
    const savedItem = {
      id: "note-1",
      section: "primary",
      originKind: "user",
      originRef: "task",
      originThreadId: "th-1",
      facts: {
        ownerNote: {
          title: "",
          quote: {
            messageId: "m-1",
            role: "assistant",
            scope: "message",
            text: "Key finding",
          },
        },
      },
      pinned: false,
      unread: false,
      state: "active",
      occurredAt: "2026-12-28T10:00:00Z",
      displayAt: "2026-12-28T10:00:00Z",
      createdAt: "2026-12-28T10:00:00Z",
      updatedAt: "2026-12-28T10:00:00Z",
      level: "actionable",
      folded: false,
    } as const;

    const service = new InboxService({
      list: async () => ({ items: [savedItem], connectors: [], nextCursor: "" }),
      batchResolveNotes: async () => [{ messageId: "m-1", itemId: "note-1" }],
      saveMessage: async () => savedItem,
      update: async (_id: string, input: { body?: string }) => ({
        ...savedItem,
        facts: {
          ownerNote: {
            ...savedItem.facts.ownerNote,
            body: input.body ?? "",
          },
        },
      }),
      archive: async () => ({ ...savedItem, state: "archived" }),
    } as never);

    try {
      await service.resolveSavedMessages("th-1", ["m-1", "m-2"]);
      assert.equal(service.store.savedMessageItemIds["th-1"]?.["m-1"], "note-1");
      assert.equal(service.store.savedMessageItemIds["th-1"]?.["m-2"], undefined);

      const saved = await service.saveMessage({ threadId: "th-1", messageId: "m-1" });
      assert.equal(saved?.id, "note-1");

      const updated = await service.updateNoteBody("note-1", "Follow up tomorrow\nCheck rollout");
      assert.equal(updated.ok, true);
      assert.equal(service.store.byId["note-1"]?.item?.facts.ownerNote?.body, "Follow up tomorrow\nCheck rollout");

      await service.archive("note-1");
      assert.equal(service.store.savedMessageItemIds["th-1"]?.["m-1"], undefined);

      assert.equal(service.archiveUndo.undoLast(), true);
      assert.equal(service.store.savedMessageItemIds["th-1"]?.["m-1"], "note-1");
    } finally {
      service.dispose();
    }
  });

  it("clears and restores saved message markers on bulk archive, undo, and bulk archive failure", async () => {
    const savedItem = {
      id: "note-bulk-1",
      section: "primary",
      originKind: "user",
      originRef: "task",
      originThreadId: "th-bulk",
      facts: {
        ownerNote: {
          title: "",
          quote: {
            messageId: "m-bulk-1",
            role: "assistant",
            scope: "message",
            text: "Bulk note",
          },
        },
      },
      pinned: false,
      unread: false,
      state: "active",
      occurredAt: "2026-12-28T10:00:00Z",
      displayAt: "2026-12-28T10:00:00Z",
      createdAt: "2026-12-28T10:00:00Z",
      updatedAt: "2026-12-28T10:00:00Z",
      level: "actionable",
      folded: false,
    } as const;

    const savedItem2 = {
      ...savedItem,
      id: "note-bulk-2",
      facts: {
        ownerNote: {
          title: "",
          quote: {
            messageId: "m-bulk-2",
            role: "assistant",
            scope: "message",
            text: "Bulk note 2",
          },
        },
      },
    } as const;

    let archiveBatchCalls = 0;
    const service = new InboxService({
      list: async () => ({ items: [savedItem, savedItem2], connectors: [], nextCursor: "" }),
      saveMessage: async (input: { messageId: string }) =>
        input.messageId === "m-bulk-2" ? savedItem2 : savedItem,
      archiveBatch: async () => {
        archiveBatchCalls += 1;
        throw new Error("bulk failed");
      },
    } as never);

    try {
      await service.saveMessage({ threadId: "th-bulk", messageId: "m-bulk-1" });
      await service.saveMessage({ threadId: "th-bulk", messageId: "m-bulk-2" });
      assert.equal(service.store.savedMessageItemIds["th-bulk"]?.["m-bulk-1"], "note-bulk-1");
      assert.equal(service.store.savedMessageItemIds["th-bulk"]?.["m-bulk-2"], "note-bulk-2");

      // 1. Bulk archive clears immediately and undo restores.
      await service.archiveMany([savedItem]);
      assert.equal(service.store.savedMessageItemIds["th-bulk"]?.["m-bulk-1"], undefined);
      assert.equal(service.archiveUndo.undoLast(), true);
      assert.equal(service.store.savedMessageItemIds["th-bulk"]?.["m-bulk-1"], "note-bulk-1");

      // 2. Starting a second bulk archive flushes the first pending batch; when archiveBatch rejects, saved state is restored.
      await service.archiveMany([savedItem]);
      assert.equal(service.store.savedMessageItemIds["th-bulk"]?.["m-bulk-1"], undefined);
      await service.archiveMany([savedItem2]);
      assert.equal(archiveBatchCalls, 1);
      assert.equal(service.store.savedMessageItemIds["th-bulk"]?.["m-bulk-1"], "note-bulk-1");
      assert.equal(service.store.savedMessageItemIds["th-bulk"]?.["m-bulk-2"], undefined);
    } finally {
      service.dispose();
    }
  });

  it("guards saved state against stale concurrent batchResolveNotes responses and reports probe failure", async () => {
    const staleResolve = deferred<{ messageId: string; itemId: string }[]>();
    const savedItem = {
      id: "note-race-1",
      section: "primary",
      originKind: "user",
      originRef: "task",
      originThreadId: "th-race",
      facts: {
        ownerNote: {
          title: "",
          quote: {
            messageId: "m-race-1",
            role: "assistant",
            scope: "message",
            text: "Race note",
          },
        },
      },
      pinned: false,
      unread: false,
      state: "active",
      occurredAt: "2026-12-28T10:00:00Z",
      displayAt: "2026-12-28T10:00:00Z",
      createdAt: "2026-12-28T10:00:00Z",
      updatedAt: "2026-12-28T10:00:00Z",
      level: "actionable",
      folded: false,
    } as const;

    let failResolve = false;
    const service = new InboxService({
      list: async () => ({ items: [savedItem], connectors: [], nextCursor: "" }),
      batchResolveNotes: () => (failResolve ? Promise.reject(new Error("boom")) : staleResolve.promise),
      saveMessage: async () => savedItem,
    } as never);

    try {
      // Start a probe BEFORE saving; save finishes first, then the stale empty probe returns.
      const probing = service.resolveSavedMessages("th-race", ["m-race-1"]);
      await service.saveMessage({ threadId: "th-race", messageId: "m-race-1" });
      assert.equal(service.store.savedMessageItemIds["th-race"]?.["m-race-1"], "note-race-1");

      staleResolve.resolve([]);
      assert.equal(await probing, true);
      // Stale probe must NOT erase the newly saved item.
      assert.equal(service.store.savedMessageItemIds["th-race"]?.["m-race-1"], "note-race-1");

      // Failed probe returns false so callers can retry later.
      failResolve = true;
      assert.equal(await service.resolveSavedMessages("th-race", ["m-race-2"]), false);
    } finally {
      service.dispose();
    }
  });

  it("rechecks saved messages on Inbox changes and reconnects, not on list reads", async (test) => {
    test.mock.timers.enable({ apis: ["setTimeout"] });
    const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
    const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
    Object.defineProperty(globalThis, "document", { configurable: true, value: page });
    const show = (visible: boolean) => {
      page.visibilityState = visible ? "visible" : "hidden";
      page.dispatchEvent(new Event("visibilitychange"));
    };
    const subscriptions = new Set<{ apply(value: never): void; reread(): void }>();
    const realtime = {
      onRealtimeHint: (name: string, subscription: { apply(value: never): void; reread(): void }) => {
        assert.equal(name, "dokod.inbox.changed");
        subscriptions.add(subscription);
        return () => subscriptions.delete(subscription);
      },
    } as never;
    const change = () => { for (const subscription of subscriptions) subscription.apply({} as never); };
    const reconnect = () => { for (const subscription of subscriptions) subscription.reread(); };
    const service = new InboxService({
      list: async () => ({ items: [], connectors: [], nextCursor: "" }),
      refresh: async () => ({ throttled: false }),
    } as never);
    const revision = () => service.store.savedMessageRevision;

    try {
      const releaseMain = service.watchSavedMessages(realtime);
      const releaseTask = service.watchSavedMessages(realtime);
      assert.equal(subscriptions.size, 1);

      await service.load();
      await service.reloadSilent();
      await service.refresh();
      test.mock.timers.tick(5_000);
      assert.equal(revision(), 0);

      change();
      change();
      test.mock.timers.tick(5_000);
      assert.equal(revision(), 1);
      reconnect();
      test.mock.timers.tick(5_000);
      assert.equal(revision(), 2);

      show(false);
      change();
      test.mock.timers.tick(5_000);
      assert.equal(revision(), 2);
      show(true);
      assert.equal(revision(), 3);
      show(false);
      show(true);
      assert.equal(revision(), 3);

      releaseMain();
      assert.equal(subscriptions.size, 1);
      change();
      releaseTask();
      assert.equal(subscriptions.size, 0);
      test.mock.timers.tick(5_000);
      assert.equal(revision(), 3);
    } finally {
      service.dispose();
      if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
      else Reflect.deleteProperty(globalThis, "document");
    }
  });

  it("reconciles createNote on uncertain transport error when the server actually saved the note", async () => {
    const { DokodServerError } = await import("@dokod/sdk");
    const savedOnServer = makeItem("note-recovered", {
      createdAt: new Date().toISOString(),
      facts: {
        ownerNote: {
          title: "Saved excerpt",
          body: "Quoted paragraph from outputs-tab.html",
          assets: [
            {
              id: "asset-1",
              type: "resource",
              resourceId: "res-1",
              name: "outputs-tab.html",
            },
          ],
        },
      },
    });
    let listCalls = 0;
    const service = new InboxService({
      createNote: async () => {
        throw new DokodServerError("timeout", 504, "INTERNAL", true);
      },
      list: async () => {
        listCalls += 1;
        return { items: [savedOnServer], connectors: [], nextCursor: "" };
      },
    } as never);
    try {
      const result = await service.createNote({
        title: "Saved excerpt",
        body: "Quoted paragraph from outputs-tab.html",
        assets: [
          {
            type: "resource",
            resourceId: "res-1",
            name: "outputs-tab.html",
          },
        ],
      });
      assert.ok(result, "expected uncertain createNote to recover the created item");
      assert.equal(result.id, "note-recovered");
      assert.ok(listCalls >= 1);
      assert.equal(service.store.items[0]?.id, "note-recovered");
    } finally {
      service.dispose();
    }
  });

  it("does not misidentify a PR excerpt note from another file/line during uncertain createNote recovery", async () => {
    const { DokodServerError } = await import("@dokod/sdk");
    const otherLineNote = makeItem("note-other-line", {
      createdAt: new Date().toISOString(),
      facts: {
        ownerNote: {
          title: "return null;",
          body: "return null;",
          assets: [
            {
              id: "asset-other",
              type: "external_link",
              url: "https://github.com/a/b/pull/1/files",
              label: "a/b#1 — src/demo.ts at abc1234, L12",
            },
          ],
        },
      },
    });
    const service = new InboxService({
      createNote: async () => {
        throw new DokodServerError("timeout", 504, "INTERNAL", true);
      },
      list: async () => ({ items: [otherLineNote], connectors: [], nextCursor: "" }),
    } as never);
    try {
      const result = await service.createNote({
        title: "return null;",
        body: "return null;",
        assets: [
          {
            type: "external_link",
            url: "https://github.com/a/b/pull/1/files",
            label: "a/b#1 — src/demo.ts at abc1234, L2",
          },
        ],
      });
      assert.equal(result, null, "different PR line label must not be treated as the same note");
    } finally {
      service.dispose();
    }
  });
});

describe("Inbox drawer after archive and Undo", () => {
  /** The real Inbox, pull request viewer and right-pane rules. An ID "pr-<n>" is pull request acme/web#<n>. */
  async function openInbox(ids: readonly string[]) {
    const listed = (id: string) => makeItem(id, {
      folded: false,
      facts: id.startsWith("pr-")
        ? { pullRequest: { repository: "acme/web", number: Number(id.slice(3)), title: id, state: "open" } }
        : {},
    });
    let serverIds = ids;
    const client = {
      list: async () => ({ items: serverIds.map(listed), connectors: [], nextCursor: "" }),
      get: async (id: string) => listed(id),
      archive: async (id: string) => listed(id),
      getPullRequestByRef: () => new Promise(() => {}),
    } as never;
    const viewer = new PullRequestViewerService(client);
    const inbox = new InboxServiceWithViewer(client, viewer);
    const sidebar = new CompanionSidebarService();
    const release = bindRightPaneCoordination({
      workbench: { store: proxy({ surface: "home", taskDrawerThreadId: "", taskDrawerOpenSeq: 0 }) },
      localGitDiff: { store: proxy({ open: false }) },
      liveThreads: { store: proxy({ open: false }) },
      inbox, pullRequestViewer: viewer, sidebar,
    } as never);
    const shown = () => [
      inbox.store.selectedId,
      viewer.store.active?.sourceInboxItemId ?? viewer.store.active?.key,
    ].filter(Boolean);
    const list = () => inbox.store.items.map(item => item.id);
    const settled = (act: () => unknown) => {
      act();
      return new Promise<void>(resolve => setImmediate(resolve));
    };
    await settled(() => inbox.load());
    let closings = 0;
    const watch = () => { if (shown().length === 0) closings += 1; };
    const releases = [release, subscribe(inbox.store, watch), subscribe(viewer.store, watch)];
    return {
      inbox, viewer, shown,
      get closings() { return closings; },
      list,
      async refresh(...latest: string[]) {
        serverIds = latest;
        await inbox.reloadSilent();
        return list();
      },
      open: (id: string) => settled(() => inbox.select(id)),
      openFromChat: (number: number) => settled(() => viewer.open("acme/web", number, "summary", { fromLink: true })),
      close: () => settled(() => { inbox.select(null); viewer.close(); }),
      archive: (id: string) => settled(() => inbox.archive(id)),
      archiveMany: (targets: readonly string[]) => settled(() => inbox.archiveMany(targets.map(id => ({ id })))),
      undo: (id: string) => settled(() => assert.equal(inbox.archiveUndo.undo(archiveUndoKey(id)), true)),
      undoLast: () => settled(() => assert.equal(inbox.archiveUndo.undoLast(), true)),
      dispose() {
        for (const stop of releases) stop();
        sidebar.dispose();
        viewer.dispose();
        inbox.dispose();
      },
    };
  }

  type Drawer = Awaited<ReturnType<typeof openInbox>>;

  it("opens a pull request in its viewer once it is known to be one, and anything else in the detail drawer", async () => {
    const h = await openInbox(["mail-1", "pr-2"]);
    const places = () => {
      const active = h.viewer.store.active;
      return { detail: h.inbox.store.selectedId, viewer: active && [active.sourceInboxItemId, active.key] };
    };
    try {
      await h.open("mail-1");
      assert.deepEqual(places(), { detail: "mail-1", viewer: null });
      await h.open("pr-2");
      assert.deepEqual(places(), { detail: null, viewer: ["pr-2", "acme/web#2"] });
      // A mention of an item that is not in the list: its kind is known only after it has loaded.
      await h.open("pr-5");
      assert.deepEqual(places(), { detail: "pr-5", viewer: null });
      await h.open("pr-5");
      assert.deepEqual(places(), { detail: null, viewer: ["pr-5", "acme/web#5"] });
    } finally { h.dispose(); }
  });

  for (const [ids, opened, next] of [
    [["pr-1", "pr-2"], "pr-1", "pr-2"],
    [["pr-1", "mail-2"], "pr-1", "mail-2"],
    [["mail-1", "pr-2"], "mail-1", "pr-2"],
    [["pr-1", "pr-2"], "pr-2", "pr-1"],
    [["pr-1"], "pr-1", null],
    [["mail-1"], "mail-1", null],
  ] as const) {
    it(`moves from ${opened} to ${next ?? "nothing"} and back`, async () => {
      const h = await openInbox(ids);
      try {
        await h.open(opened);
        await h.archive(opened);
        assert.deepEqual(h.shown(), next ? [next] : []);
        assert.deepEqual(h.list(), ids.filter(id => id !== opened));
        await h.undoLast();
        assert.deepEqual(h.shown(), [opened]);
        assert.deepEqual(h.list(), ids);
        if (next) assert.equal(h.closings, 0, "the drawer stays open on the way");
      } finally { h.dispose(); }
    });
  }

  for (const opened of ["pr-1", "mail-1"]) {
    for (const [name, move, shown] of [
      ["opened another item", (h: Drawer) => h.open("mail-3"), ["mail-3"]],
      ["opened a pull request from a chat", (h: Drawer) => h.openFromChat(9), ["acme/web#9"]],
      ["closed the drawer", (h: Drawer) => h.close(), []],
    ] as const) {
      it(`only restores the list when the user ${name} after archiving ${opened}`, async () => {
        const ids = [opened, "pr-2", "mail-3"];
        const h = await openInbox(ids);
        try {
          await h.open(opened);
          await h.archive(opened);
          await move(h);
          await h.undo(opened);
          assert.deepEqual(h.shown(), shown);
          assert.equal(h.list()[0], opened);
        } finally { h.dispose(); }
      });
    }

    it(`returns to ${opened} after a bulk archive, unless a chat pull request is open by then`, async () => {
      const ids = [opened, "mail-2"];
      const h = await openInbox(ids);
      try {
        await h.open(opened);
        await h.archiveMany(ids);
        assert.deepEqual([h.shown(), h.list()], [[], []]);
        await h.undoLast();
        assert.deepEqual([h.shown(), h.list()], [[opened], ids]);

        await h.archiveMany(ids);
        await h.openFromChat(9);
        await h.undoLast();
        assert.deepEqual([h.shown(), h.list()], [["acme/web#9"], ids]);
      } finally { h.dispose(); }
    });
  }

  it("returns to each of several archived items in whichever order they are undone", async () => {
    const h = await openInbox(["pr-1", "mail-2", "pr-3"]);
    try {
      await h.open("pr-1");
      await h.archive("pr-1");
      await h.archive("mail-2");
      assert.deepEqual(h.shown(), ["pr-3"]);
      await h.undo("pr-1");
      assert.deepEqual(h.shown(), ["pr-1"]);
      await h.undo("mail-2");
      assert.deepEqual(h.shown(), ["mail-2"]);
    } finally { h.dispose(); }
  });

  it("leaves the drawer alone when it had not shown the archived item", async () => {
    const h = await openInbox(["pr-1", "pr-2", "mail-3"]);
    try {
      for (const open of [() => h.close(), () => h.open("pr-2"), () => h.openFromChat(1)]) {
        await open();
        const before = h.shown();
        await h.archive("pr-1");
        assert.deepEqual(h.shown(), before);
        await h.undoLast();
        assert.deepEqual(h.shown(), before);
      }
    } finally { h.dispose(); }
  });

  it("holds new arrivals back while the drawer is open, through archive and Undo", async () => {
    const h = await openInbox(["pr-1", "mail-2"]);
    try {
      await h.open("pr-1");
      assert.deepEqual(await h.refresh("new-1", "pr-1", "mail-2"), ["pr-1", "mail-2"]);
      await h.archive("pr-1");
      assert.deepEqual(await h.refresh("new-1", "pr-1", "mail-2"), ["mail-2"]);
      await h.undoLast();
      assert.deepEqual(await h.refresh("new-1", "pr-1", "mail-2"), ["pr-1", "mail-2"]);
      await h.close();
      assert.deepEqual(h.list(), ["new-1", "pr-1", "mail-2"]);

      await h.open("pr-1");
      await h.archiveMany(["new-1", "pr-1", "mail-2"]);
      await h.undoLast();
      assert.deepEqual(await h.refresh("new-2", "new-1", "pr-1", "mail-2"), ["new-1", "pr-1", "mail-2"]);
    } finally { h.dispose(); }
  });
});
