import "../../scripts/transformTestTypes.mjs";
import "../../scripts/resolveTestModules.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

// Minimal in-memory browser harness (localStorage, BroadcastChannel, IndexedDB) for cache invalidation tests.
const storageMap = new Map<string, string>();
const storageListeners = new Set<(event: { key: string | null; newValue: string | null }) => void>();
const channelsByName = new Map<string, Set<FakeBroadcastChannel>>();

class FakeBroadcastChannel {
  readonly name: string;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor(name: string) {
    this.name = name;
    let group = channelsByName.get(name);
    if (!group) {
      group = new Set();
      channelsByName.set(name, group);
    }
    group.add(this);
  }
  postMessage(data: unknown): void {
    const group = channelsByName.get(this.name);
    if (!group) return;
    for (const peer of group) {
      if (peer !== this) {
        peer.onmessage?.({ data });
      }
    }
  }
  close(): void {
    channelsByName.get(this.name)?.delete(this);
  }
}

interface FakeRecord {
  key: string;
  accountId: string;
  namespace: string;
  schemaVersion: number;
  savedAt: number;
  accessedAt: number;
  value: unknown;
}

const idbRecords = new Map<string, FakeRecord>();
let simulateNextPutQuotaError = false;
let simulateNextTxAbort = false;
let clearStoreCount = 0;

function makeAsyncReq<T>(produce: () => T) {
  const req: { result?: T; onsuccess?: () => void; onerror?: () => void } = {};
  queueMicrotask(() => {
    req.result = produce();
    req.onsuccess?.();
  });
  return req;
}

const fakeObjectStore = {
  get(key: string) {
    return makeAsyncReq(() => idbRecords.get(key));
  },
  put(record: FakeRecord) {
    if (simulateNextPutQuotaError) {
      simulateNextPutQuotaError = false;
      const err = new Error("Quota exceeded");
      err.name = "QuotaExceededError";
      throw err;
    }
    idbRecords.set(record.key, record);
    return makeAsyncReq(() => record.key);
  },
  delete(key: string) {
    idbRecords.delete(key);
    return makeAsyncReq(() => undefined);
  },
  clear() {
    clearStoreCount += 1;
    idbRecords.clear();
    return makeAsyncReq(() => undefined);
  },
  openCursor() {
    const keys = [...idbRecords.keys()];
    let idx = 0;
    const req: { result?: unknown; onsuccess?: () => void } = {};
    const step = () => {
      if (idx >= keys.length) {
        req.result = null;
        req.onsuccess?.();
        return;
      }
      const key = keys[idx++]!;
      const value = idbRecords.get(key);
      req.result = {
        value,
        delete: () => idbRecords.delete(key),
        continue: () => queueMicrotask(step),
      };
      req.onsuccess?.();
    };
    queueMicrotask(step);
    return req;
  },
  index(name: string) {
    return {
      getAllKeys(range: { lower: unknown[]; upper: unknown[] }) {
        return makeAsyncReq(() => {
          if (name === "by_namespace") {
            const [acc, ns] = range.lower as [string, string];
            return [...idbRecords.values()]
              .filter((r) => r.accountId === acc && r.namespace === ns)
              .map((r) => r.key);
          }
          return [];
        });
      },
      openCursor() {
        return makeAsyncReq(() => null);
      },
    };
  },
};

const fakeDb = {
  objectStoreNames: { contains: () => true },
  close() {},
  transaction() {
    const snapshot = new Map(idbRecords);
    let aborted = false;
    const tx: {
      error: Error | null;
      oncomplete?: () => void;
      onerror?: () => void;
      onabort?: () => void;
      abort(): void;
      objectStore: () => typeof fakeObjectStore;
    } = {
      error: null,
      abort() {
        aborted = true;
        idbRecords.clear();
        for (const [key, record] of snapshot) idbRecords.set(key, record);
      },
      objectStore: () => fakeObjectStore,
    };
    queueMicrotask(() => {
      queueMicrotask(() => {
        if (aborted || simulateNextTxAbort) {
          simulateNextTxAbort = false;
          tx.onabort?.();
          return;
        }
        if (tx.error) tx.onerror?.();
        else tx.oncomplete?.();
      });
    });
    return tx;
  },
};

const fakeLocalStorage = {
  get length() {
    return storageMap.size;
  },
  key(index: number) {
    return [...storageMap.keys()][index] ?? null;
  },
  getItem(key: string) {
    return storageMap.get(key) ?? null;
  },
  setItem(key: string, value: string) {
    storageMap.set(key, value);
  },
  removeItem(key: string) {
    storageMap.delete(key);
  },
};

Object.defineProperty(globalThis, "localStorage", { value: fakeLocalStorage, configurable: true });
Object.defineProperty(globalThis, "window", {
  value: {
    localStorage: fakeLocalStorage,
    addEventListener(type: string, listener: (event: { key: string | null; newValue: string | null }) => void) {
      if (type === "storage") storageListeners.add(listener);
    },
    removeEventListener(type: string, listener: (event: { key: string | null; newValue: string | null }) => void) {
      if (type === "storage") storageListeners.delete(listener);
    },
  },
  configurable: true,
});
Object.defineProperty(globalThis, "BroadcastChannel", { value: FakeBroadcastChannel, configurable: true });
Object.defineProperty(globalThis, "IDBKeyRange", {
  value: {
    bound: (lower: unknown[], upper: unknown[]) => ({ lower, upper }),
    upperBound: (upper: unknown) => ({ upper }),
  },
  configurable: true,
});
Object.defineProperty(globalThis, "indexedDB", {
  value: {
    open() {
      const req: { result?: typeof fakeDb; onsuccess?: () => void } = { result: fakeDb };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  },
  configurable: true,
});

const localReadCache = await import("./localReadCache.ts");
const previewCache = await import("./assistantLastScreenCache.ts");
const writer = await import("./assistantLastScreenWriter.ts");
const { ASSISTANT_LAST_SCREEN_CACHE_MAX_BYTES } = await import("./assistantLastScreenCacheSchema.ts");

describe("assistantLastScreenCache invalidation & quota safety", () => {
  it("silently skips oversized or quota-failing writes without clearing other IDB namespaces", async () => {
    idbRecords.clear();
    fakeLocalStorage.setItem("dokod.readCache.account.v1", "acc-1");
    clearStoreCount = 0;
    localReadCache.setLocalReadCacheAccount("acc-1");

    // Seed another namespace record to ensure it is NEVER wiped on quota pressure.
    idbRecords.set("acc-1:inbox:items", {
      key: "acc-1:inbox:items",
      accountId: "acc-1",
      namespace: "inbox",
      schemaVersion: 1,
      savedAt: Date.now(),
      accessedAt: Date.now(),
      value: { items: ["keep-me"] },
    });

    const bigPayload = { blob: "a".repeat(ASSISTANT_LAST_SCREEN_CACHE_MAX_BYTES + 1024) };
    const oversizedResult = await localReadCache.putLocalReadCacheEntryGuarded({
      accountId: "acc-1",
      namespace: "assistantPreview",
      id: "latest",
      value: bigPayload,
      maxBytes: ASSISTANT_LAST_SCREEN_CACHE_MAX_BYTES,
    });
    assert.equal(oversizedResult, "skipped");
    assert.equal(clearStoreCount, 0);
    assert.equal(idbRecords.has("acc-1:inbox:items"), true);

    simulateNextPutQuotaError = true;
    const quotaResult = await localReadCache.putLocalReadCacheEntryGuarded({
      accountId: "acc-1",
      namespace: "assistantPreview",
      id: "latest",
      value: { ok: true },
      maxBytes: ASSISTANT_LAST_SCREEN_CACHE_MAX_BYTES,
    });
    assert.equal(quotaResult, "quota");
    assert.equal(clearStoreCount, 0);
    assert.equal(idbRecords.has("acc-1:inbox:items"), true);
  });

  it("blocks in-flight writes and deletes preview when invalidated across tabs", async () => {
    idbRecords.clear();
    localReadCache.setLocalReadCacheAccount("acc-1");

    const invalidationEvents: string[] = [];
    const unsubscribe = previewCache.onAssistantLastScreenCacheInvalidated((reason) => {
      invalidationEvents.push(reason);
    });

    const peerChannel = new FakeBroadcastChannel("dokod.assistant.lastScreenCache.v1");
    const peerMessages: unknown[] = [];
    peerChannel.onmessage = (event) => peerMessages.push(event.data);

    const epochBefore = previewCache.getAssistantLastScreenCacheEpoch();
    const writeLease = previewCache.captureAssistantPreviewWriteLease("acc-1")!;
    assert.ok(writeLease);

    // Schedule a write, then immediately invalidate before the 450ms debounce fires.
    writer.scheduleWriteAssistantLastScreenPreview({
      accountId: "acc-1",
      writeLease,
      routerConversationId: "rc-1",
      threadId: "sess-1",
      agentKey: "codex",
      title: "Main",
      isMain: true,
      messages: [
        {
          id: "m-1",
          threadId: "sess-1",
          runId: "t-1",
          commandId: "",
          ordinal: "1",
          version: "1",
          role: "user",
          kind: "text",
          status: "completed",
          input: { text: "Should be cancelled" },
        },
      ],
    });

    const clearedOk = await previewCache.invalidateAssistantLastScreenCache("clear");
    assert.equal(clearedOk, true);
    assert.ok(previewCache.getAssistantLastScreenCacheEpoch() > epochBefore);
    assert.ok(invalidationEvents.includes("clear"));
    assert.equal(peerMessages.length, 1);

    // Wait past the debounce window to confirm the cancelled write never lands in IDB.
    await new Promise((resolve) => setTimeout(resolve, 520));
    assert.equal(idbRecords.has("acc-1:assistantPreview:latest"), false);

    // At the new epoch, reusing the pre-invalidation writeLease
    // from an old tab MUST be refused so stale in-memory data cannot be written back.
    writer.scheduleWriteAssistantLastScreenPreview({
      accountId: "acc-1",
      writeLease,
      routerConversationId: "rc-1",
      threadId: "sess-1",
      agentKey: "codex",
      title: "Main",
      isMain: true,
      messages: [
        {
          id: "m-stale",
          threadId: "sess-1",
          runId: "t-1",
          commandId: "",
          ordinal: "1",
          version: "1",
          role: "user",
          kind: "text",
          status: "completed",
          input: { text: "Stale in-memory message" },
        },
      ],
    });
    await new Promise((resolve) => setTimeout(resolve, 520));
    assert.equal(idbRecords.has("acc-1:assistantPreview:latest"), false);

    // Simulate a remote tab broadcasting invalidation with a higher epoch.
    const nextEpoch = previewCache.getAssistantLastScreenCacheEpoch() + 5;
    peerChannel.postMessage({ type: "invalidate", epoch: nextEpoch, reason: "cross-tab" });
    assert.equal(previewCache.getAssistantLastScreenCacheEpoch(), nextEpoch);
    assert.equal(invalidationEvents.at(-1), "cross-tab");

    peerChannel.close();
    unsubscribe();
  });

  it("reports false when IndexedDB delete transaction aborts so Settings does not falsely report success", async () => {
    localReadCache.setLocalReadCacheAccount("acc-1");
    simulateNextTxAbort = true;
    const ok = await previewCache.invalidateAssistantLastScreenCache("clear");
    assert.equal(ok, false);
  });

  it("merges latest disk settings on update so a stale tab changing theme never clobbers another tab's preference", async () => {
    const { parsePreferences, defaultPreferences } = await import(
      "../modules/settings/domain/preferences.ts"
    );
    const { SettingsService } = await import(
      "../modules/settings/application/settingsService.ts"
    );

    fakeLocalStorage.setItem(
      "dokod.settings.general.v1",
      JSON.stringify({ ...defaultPreferences, theme: "dark", uiSoundEnabled: false }),
    );
    const port = {
      read: () => parsePreferences(JSON.parse(fakeLocalStorage.getItem("dokod.settings.general.v1")!)),
      save: (prefs: unknown) =>
        fakeLocalStorage.setItem("dokod.settings.general.v1", JSON.stringify(prefs)),
      apply: () => {},
    };

    const tabA = new SettingsService(port, { dispose() {} } as never);
    assert.equal(tabA.store.preferences.uiSoundEnabled, false);

    // Tab B turns on uiSoundEnabled on disk.
    fakeLocalStorage.setItem(
      "dokod.settings.general.v1",
      JSON.stringify({ ...defaultPreferences, theme: "dark", uiSoundEnabled: true }),
    );

    // Tab A changes an unrelated preference (theme) without reloading.
    tabA.update("theme", "light");

    const saved = port.read();
    assert.equal(saved.theme, "light");
    assert.equal(saved.uiSoundEnabled, true);
    assert.equal(tabA.store.preferences.uiSoundEnabled, true);
    tabA.dispose();
  });

  it("clears preview and bumps epoch on clearLocalReadCache (logout / 401)", async () => {
    localReadCache.setLocalReadCacheAccount("acc-1");
    const epochBefore = previewCache.getAssistantLastScreenCacheEpoch();

    const reasons: string[] = [];
    const unsubscribe = previewCache.onAssistantLastScreenCacheInvalidated((r) => reasons.push(r));

    localReadCache.clearLocalReadCache();
    assert.ok(previewCache.getAssistantLastScreenCacheEpoch() > epochBefore);
    assert.equal(reasons.at(-1), "account-switch");

    unsubscribe();
  });
});

it("freezes pending writes and clears both preload caches before another tab's new account is confirmed", async ctx => {
  const files = await import("./fileContentPreloadCache.ts");
  const images = await import("./chat/imagePreloadCache.ts");
  localReadCache.setLocalReadCacheAccount("old");
  await new Promise<void>(resolve => setImmediate(resolve));
  ctx.mock.timers.enable({ apis: ["setTimeout"] });
  const url = "https://example.org/file";
  assert.ok(files.storeCachedFileContent({ url, bytes: new Uint8Array([123]) }));
  images.markImageDecoded(url, { width: 5, height: 6 }, "preview");
  assert.ok(files.peekCachedFileContent(url));
  assert.ok(images.peekImageMetrics(url));
  const writeLease = previewCache.captureAssistantPreviewWriteLease("old")!;
  writer.scheduleWriteAssistantLastScreenPreview({
    accountId: "old", writeLease, routerConversationId: "rc", threadId: "t",
    agentKey: "codex", title: "Private", isMain: true,
    messages: [{ id: "m", threadId: "t", runId: "run", commandId: "", ordinal: "1", version: "1",
      role: "user", kind: "text", status: "completed", input: { text: "private" } }],
  });
  localReadCache.writeLocalReadCache("old", "inbox", "items", ["secret"]);
  const writing = localReadCache.putLocalReadCacheEntryGuarded({
    accountId: "old", namespace: "threads", id: "list", value: ["private"], maxBytes: 100,
  });
  localReadCache.suspendLocalReadCache();
  assert.equal(localReadCache.getLocalReadCacheAccount(), "");
  assert.equal(files.peekCachedFileContent(url), null);
  assert.equal(images.peekImageMetrics(url, "preview"), null);
  assert.equal(previewCache.captureAssistantPreviewWriteLease("old"), null);
  assert.equal(await writing, "skipped");
  localReadCache.writeLocalReadCache("old", "inbox", "late", ["secret"]);
  ctx.mock.timers.tick(1000);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(idbRecords.size, 0);

  // A different tab has already changed the shared marker to the new ID.
  fakeLocalStorage.setItem("dokod.readCache.account.v1", "new");
  images.markImageDecoded(url, { width: 1, height: 2 });
  const previousClears = clearStoreCount;
  localReadCache.setLocalReadCacheAccount("new");
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(clearStoreCount, previousClears + 1);
  assert.equal(images.peekImageMetrics(url), null);
  localReadCache.suspendLocalReadCache();
  localReadCache.setLocalReadCacheAccount("new");
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(clearStoreCount, previousClears + 1);
});

it("aborts an open transaction and discards a debounced write even on same-account return", async ctx => {
  localReadCache.setLocalReadCacheAccount("same");
  await new Promise<void>(resolve => setImmediate(resolve));
  ctx.mock.timers.enable({ apis: ["setTimeout"] });
  localReadCache.writeLocalReadCache("same", "inbox", "pending", ["stale"]);
  const writing = localReadCache.putLocalReadCacheEntryGuarded({
    accountId: "same", namespace: "threads", id: "open", value: ["stale"], maxBytes: 100,
  });
  await Promise.resolve();
  assert.ok(idbRecords.has("same:threads:open"));
  localReadCache.suspendLocalReadCache();
  localReadCache.setLocalReadCacheAccount("same");
  assert.notEqual(await writing, "ok");
  localReadCache.writeLocalReadCache("same", "inbox", "fresh", ["fresh"]);
  ctx.mock.timers.tick(1000);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual([...idbRecords.keys()], ["same:inbox:fresh"]);
});

it("merges late measurements atomically and refuses stale accounts, leases, messages and disk snapshots", async ctx => {
  const accountId = "images";
  localReadCache.setLocalReadCacheAccount(accountId);
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  await flush();
  ctx.mock.timers.enable({ apis: ["setTimeout"] });
  const writeLease = previewCache.captureAssistantPreviewWriteLease(accountId)!;
  const src = "file:///workspace/picture.png";
  const url = "https://example.test/photo.png";
  const input = {
    accountId, writeLease, routerConversationId: "router", threadId: "t", agentKey: "codex", title: "", isMain: true,
    messages: [{ id: "m", threadId: "t", runId: "r", commandId: "", ordinal: "1", version: "1",
      role: "assistant", kind: "text", status: "completed", textBody: { text: `![pic](${src})\n![photo](${url})` } }],
  };
  writer.scheduleWriteAssistantLastScreenPreview({
    ...input, imageMetrics: (_, ref) => ref === src ? { sizeBytes: 2048 } : undefined,
  });
  ctx.mock.timers.tick(500);
  await flush();
  const key = "images:assistantPreview:latest";
  const live = writer.livePreviewImages(accountId, "router", "t");
  const read = () => idbRecords.get(key)!.value as NonNullable<ReturnType<typeof live.read>>;
  const first = live.read()!;
  assert.equal(writer.livePreviewImages(accountId, "other", "t").read(), null);
  assert.equal(writer.livePreviewImages(accountId, "router", "other").read(), null);
  const dimensions = { width: 1280, height: 720 };
  live.record(first, "m", "other", src, dimensions);
  live.record(first, "missing", "r", src, dimensions);
  live.record(first, "m", "r", "file:///old.png", dimensions);
  live.record(first, "m", "r", src, { width: 0, height: 42, sizeBytes: NaN });
  assert.equal(live.read(), first);
  live.record(first, "m", "r", src, dimensions);
  live.record(live.read()!, "m", "r", url, { width: 300, height: 400, sizeBytes: 1024 });
  await flush();
  assert.equal(read().savedAt, first.savedAt);
  const expected = [{ src, sizeBytes: 2048, ...dimensions }, { src: url, width: 300, height: 400, sizeBytes: 1024 }];
  assert.deepEqual(read().messages[0]!.images, expected);
  const superseded = live.read()!;
  writer.scheduleWriteAssistantLastScreenPreview(input);
  live.record(superseded, "m", "r", src, { sizeBytes: 33 });
  await flush();
  assert.deepEqual(read().messages[0]!.images, expected);
  ctx.mock.timers.tick(500);
  await flush();
  assert.deepEqual(read().messages[0]!.images, expected);
  live.record(first, "m", "r", src, { sizeBytes: 44 });
  await flush();
  assert.deepEqual(read().messages[0]!.images, expected);

  simulateNextPutQuotaError = true;
  live.record(live.read()!, "m", "r", src, { sizeBytes: 56 });
  await flush();
  assert.deepEqual(read().messages[0]!.images, expected);
  const replacement = { ...read(), savedAt: read().savedAt + 100, title: "another tab" };
  live.record(live.read()!, "m", "r", src, { sizeBytes: 66 });
  idbRecords.set(key, { ...idbRecords.get(key)!, value: replacement });
  await flush();
  assert.deepEqual(read(), replacement);
  const stale = live.read()!;
  await previewCache.invalidateAssistantLastScreenCache("clear", accountId);
  live.record(stale, "m", "r", src, dimensions);
  localReadCache.setLocalReadCacheAccount("other");
  live.record(stale, "m", "r", src, dimensions);
  await flush();
  assert.equal(idbRecords.has(key), false);
  assert.equal(idbRecords.has("other:assistantPreview:latest"), false);
});

it("keeps the same mounted conversation writable after a clear only for a newly confirmed snapshot", async ctx => {
  const accountId = "mounted";
  localReadCache.setLocalReadCacheAccount(accountId);
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  await flush();
  ctx.mock.timers.enable({ apis: ["setTimeout"] });
  const live = writer.livePreviewImages(accountId, "router", "t");
  const src = "https://example.test/plot.png";
  const key = accountId + ":assistantPreview:latest";
  const confirm = async () => {
    const writeLease = previewCache.captureAssistantPreviewWriteLease(accountId)!;
    writer.scheduleWriteAssistantLastScreenPreview({
      accountId, writeLease, routerConversationId: "router", threadId: "t", agentKey: "codex", title: "", isMain: true,
      messages: [{ id: "m", threadId: "t", runId: "r", commandId: "", ordinal: "1", version: "1",
        role: "assistant", kind: "text", status: "completed", textBody: { text: `![](${src})` } }],
    });
    ctx.mock.timers.tick(500);
    await flush();
    assert.equal(live.read()?.epoch, writeLease.epoch);
    return live.read()!;
  };
  const stale = await confirm();
  await previewCache.invalidateAssistantLastScreenCache("clear", accountId);
  assert.equal(live.read(), null);
  live.record(stale, "m", "r", src, { width: 1, height: 1 });
  await flush();
  assert.equal(idbRecords.has(key), false);
  const current = await confirm();
  assert.ok(current.epoch > stale.epoch);
  const metrics = { width: 800, height: 400, sizeBytes: 2048 };
  live.record(current, "m", "r", src, metrics);
  live.record(stale, "m", "r", src, { width: 1, height: 1 });
  await flush();
  const disk = idbRecords.get(key)!.value as typeof current;
  assert.deepEqual(disk.messages[0]!.images, [{ src, ...metrics }]);
});

it("blocks stale disk commits on delayed cross-tab clear, prevents epoch regression, (B1)", async (ctx) => {
  const accountId = "acc-b1-cross-tab";
  const key = `${accountId}:assistantPreview:latest`;
  idbRecords.clear();
  localReadCache.setLocalReadCacheAccount(accountId);
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  await flush();
  ctx.mock.timers.enable({ apis: ["setTimeout"] });

  const initialLease = previewCache.captureAssistantPreviewWriteLease(accountId)!;
  assert.ok(initialLease);

  // Schedule a debounced write with a valid lease.
  writer.scheduleWriteAssistantLastScreenPreview({
    accountId,
    writeLease: initialLease,
    routerConversationId: "rc-b1",
    threadId: "sess-b1",
    agentKey: "codex",
    title: "Stale before cross-tab clear",
    isMain: true,
    messages: [
      {
        id: "m-b1",
        threadId: "sess-b1",
        runId: "r-b1",
        commandId: "",
        ordinal: "1",
        version: "1",
        role: "assistant",
        kind: "text",
        status: "completed",
        textBody: { text: "Old conversation must not write back" },
      },
    ],
  });

  // 1. Delayed cross-tab clear: another tab bumps persisted epoch in localStorage,
  //    but its BroadcastChannel / storage event has NOT arrived yet.
  const remoteEpoch = initialLease.epoch + 3;
  fakeLocalStorage.setItem("dokod.assistant.lastScreenCache.epoch.v1", String(remoteEpoch));
  assert.equal(
    previewCache.getAssistantLastScreenCacheEpoch(),
    initialLease.epoch,
    "in-memory epoch is still lagging before cross-tab notification arrives",
  );

  // When the debounced write fires, canCommit must re-verify persisted epoch and refuse writing to IDB.
  ctx.mock.timers.tick(500);
  await flush();
  assert.equal(
    idbRecords.has(key),
    false,
    "pending write must be aborted when persisted epoch advanced in another tab",
  );
  assert.equal(previewCache.getAssistantLastScreenCacheEpoch(), remoteEpoch);

  // 2. Lagging tab bumps epoch: another tab jumps epoch to remoteEpoch + 10 without delivering events;
  //    this tab calling invalidate must advance to Math.max(inMemory, persisted) + 1 (never regressing).
  const jumpedEpoch = remoteEpoch + 10;
  fakeLocalStorage.setItem("dokod.assistant.lastScreenCache.epoch.v1", String(jumpedEpoch));
  await previewCache.invalidateAssistantLastScreenCache("clear", accountId);
  assert.equal(previewCache.getAssistantLastScreenCacheEpoch(), jumpedEpoch + 1);
  assert.equal(
    fakeLocalStorage.getItem("dokod.assistant.lastScreenCache.epoch.v1"),
    String(jumpedEpoch + 1),
    "lagging tab must never write a smaller epoch back to localStorage",
  );

  // 3. Delayed clear in another tab (without events) also blocks amendAssistantPreview.
  const freshLease = previewCache.captureAssistantPreviewWriteLease(accountId)!;
  const imgSrc = "https://example.test/b1.png";
  writer.scheduleWriteAssistantLastScreenPreview({
    accountId,
    writeLease: freshLease,
    routerConversationId: "rc-b1",
    threadId: "sess-b1",
    agentKey: "codex",
    title: "Fresh",
    isMain: true,
    messages: [
      {
        id: "m-b1-2",
        threadId: "sess-b1",
        runId: "r-b1-2",
        commandId: "",
        ordinal: "1",
        version: "1",
        role: "assistant",
        kind: "text",
        status: "completed",
        textBody: { text: `![](${imgSrc})` },
      },
    ],
  });
  ctx.mock.timers.tick(500);
  await flush();
  assert.equal(idbRecords.has(key), true);

  const live = writer.livePreviewImages(accountId, "rc-b1", "sess-b1");
  const committed = live.read()!;
  assert.ok(committed);

  // Another tab bumps epoch on disk without delivering events yet, and deletes IDB.
  fakeLocalStorage.setItem(
    "dokod.assistant.lastScreenCache.epoch.v1",
    String(freshLease.epoch + 1),
  );
  idbRecords.delete(key);
  live.record(committed, "m-b1-2", "r-b1-2", imgSrc, { width: 640, height: 480 });
  await flush();
  assert.equal(idbRecords.has(key), false, "amend must not re-write after cross-tab clear");
});

it("inherits prefetched image dimensions on first pending write via verified read-only fallback (N1)", async (ctx) => {
  const accountId = "acc-n1-prefetch";
  const key = `${accountId}:assistantPreview:latest`;
  idbRecords.clear();
  localReadCache.setLocalReadCacheAccount(accountId);
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  await flush();
  ctx.mock.timers.enable({ apis: ["setTimeout"] });

  const imgSrc = "https://example.test/inherited.png";
  const epoch = previewCache.getAssistantLastScreenCacheEpoch();

  // Seed IndexedDB as if a previous session already saved measured image dimensions.
  idbRecords.set(key, {
    key,
    accountId,
    namespace: "assistantPreview",
    schemaVersion: 1,
    savedAt: Date.now(),
    accessedAt: Date.now(),
    value: {
      schemaVersion: 1,
      epoch,
      accountId,
      routerConversationId: "rc-n1",
      threadId: "sess-n1",
      agentKey: "codex",
      title: "Cold Boot",
      isMain: true,
      savedAt: Date.now(),
      messages: [
        {
          id: "m-n1",
          threadId: "sess-n1",
          runId: "r-n1",
          ordinal: "1",
          role: "assistant",
          status: "completed",
          occurredAtUnixMs: "1700000001000",
          text: `![chart](${imgSrc})`,
          images: [{ src: imgSrc, width: 1024, height: 768, sizeBytes: 4096 }],
        },
      ],
    },
  });

  // Cold-boot prefetch settles the read-only snapshot (currentWrite is still null).
  const prefetched = await previewCache.prefetchAssistantLastScreenPreview(accountId);
  assert.ok(prefetched);
  assert.deepEqual(prefetched.messages[0]?.images, [
    { src: imgSrc, width: 1024, height: 768, sizeBytes: 4096 },
  ]);

  // First server-confirmed write schedules with currentWrite.preview === null;
  // build() reads latestAssistantPreview() and must inherit prefetched image dimensions.
  const writeLease = previewCache.captureAssistantPreviewWriteLease(accountId)!;
  writer.scheduleWriteAssistantLastScreenPreview({
    accountId,
    writeLease,
    routerConversationId: "rc-n1",
    threadId: "sess-n1",
    agentKey: "codex",
    title: "Cold Boot",
    isMain: true,
    messages: [
      {
        id: "m-n1",
        threadId: "sess-n1",
        runId: "r-n1",
        commandId: "",
        ordinal: "1",
        version: "1",
        role: "assistant",
        kind: "text",
        status: "completed",
        textBody: { text: `![chart](${imgSrc})` },
      },
    ],
  });

  ctx.mock.timers.tick(500);
  await flush();

  const saved = idbRecords.get(key)?.value as { messages: Array<{ images?: unknown[] }> };
  assert.deepEqual(
    saved.messages[0]?.images,
    [{ src: imgSrc, width: 1024, height: 768, sizeBytes: 4096 }],
    "first write after cold boot must inherit prefetched image dimensions",
  );
});
