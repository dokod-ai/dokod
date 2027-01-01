import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleNumber(n){return String(n);} export function formatLocaleDateTime(v){return String(v ?? '');} export function getDokodLocale(){return 'en';}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toastErrors = []; export const toastSuccesses = []; export const toast = { error(m){toastErrors.push(m);}, success(m){toastSuccesses.push(m);} };";
const SOUND_STUB_URL =
  "data:text/javascript,export function playTaskCompletionSound(){}";
const LOCAL_CACHE_STUB_URL =
  "data:text/javascript,export async function readLocalReadCache(){return null;} export function writeLocalReadCache(){} export function getLocalReadCacheAccount(){return '';} export function getLocalReadCacheClearGeneration(){return 0;} export function isLocalReadCacheAccountCurrentForPersist(){return true;} export function onLocalReadCacheCleared(){return () => {};}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/sound") {
      return { url: SOUND_STUB_URL, shortCircuit: true };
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

const { AccountService } = await import("./accountService.ts");
const { proxy } = await import("valtio/vanilla");

/** The account's computer directory, synced with one Cloud Computer. */
function computerDirectory(computers: readonly { computerId: string; kind?: string }[] = [{ computerId: "computer-1" }]) {
  const store = proxy({
    directory: {
      phase: "ready",
      synced: true,
      refreshing: false,
      error: "",
      computers: computers.map((computer) => ({ kind: "cloud", name: "", status: "ready", ...computer })),
    },
    listed: { revision: 0, metrics: {} },
    activity: { creating: false, createError: "", deletingId: "", deleteError: "", renameTargetId: "", renameError: "" },
  });
  return {
    store,
    find: (id: string) => store.directory.computers.find((computer) => computer.computerId === id),
    load: async () => {},
    refresh: async () => {},
  };
}
const sonnerStub = (await import("@dokod/ui-system/components/sonner" as string)) as {
  toastErrors: string[];
  toastSuccesses: string[];
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeThread(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    title: `Task ${id}`,
    status: "active",
    agentKey: "codex",
    agentComputerId: "computer-1",
    workspaceComputerId: "computer-1",
    pinned: false,
    createdAt: "2026-12-12T10:00:00Z",
    updatedAt: "2026-12-12T10:00:00Z",
    ...overrides,
  };
}

describe("AccountService optimistic pin", () => {
  it("optimistically toggles pin and rolls back on failure", async () => {
    sonnerStub.toastErrors.length = 0;
    sonnerStub.toastSuccesses.length = 0;
    const thread = makeThread("t-1");
    let pinGate = deferred<typeof thread>();

    const port = {
      setThreadPinned: () => pinGate.promise,
      thread: async () => thread,
      directory: async () => ({ threads: [thread], olderActiveCursor: "", olderCompletedCursor: "", olderPinnedCursor: "", counts: { needsMe: 0, working: 0, done: 0, pinned: 0 } }),
      threadsByProgress: async () => ({ threads: [], nextCursor: "" }),
      progressCounts: async () => ({ needsMe: 0, working: 0, done: 0, pinned: 0 }),
    };
    const realtime = {
      isReady: false,
      on: () => () => undefined,
      start: () => undefined,
      dispose: () => undefined,
    };
    const management = {
      store: proxy({ directory: { computers: [{ computerId: "computer-1" }] } }),
    };
    const view = {
      store: proxy({ showRouterThreads: false }),
      dispose: () => undefined,
    };

    const service = new AccountService(
      { id: "", displayName: "Alice", avatarUrl: "" },
      port as never,
      realtime as never,
      computerDirectory() as never,
      management as never,
      view as never,
    );
    service.store.threadsById[thread.id] = thread as never;

    // Optimistic pin -> succeeds
    const pinPromise = service.toggleThreadPinned("t-1");
    assert.equal(service.store.threadsById["t-1"]?.pinned, true);
    pinGate.resolve({ ...thread, pinned: true });
    await pinPromise;
    assert.equal(service.store.threadsById["t-1"]?.pinned, true);
    assert.equal(sonnerStub.toastSuccesses.length, 1);

    // Optimistic unpin -> fails -> rolls back to true
    pinGate = deferred();
    const unpinPromise = service.toggleThreadPinned("t-1");
    assert.equal(service.store.threadsById["t-1"]?.pinned, false);
    pinGate.reject(new Error("failed"));
    await unpinPromise;
    assert.equal(service.store.threadsById["t-1"]?.pinned, true);
    assert.equal(sonnerStub.toastErrors.length, 1);

    service.dispose();
  });

  it("toggles pin for threads loaded only via taskProgress metadata cache", async () => {
    sonnerStub.toastErrors.length = 0;
    sonnerStub.toastSuccesses.length = 0;
    const remoteThread = makeThread("t-peek-only", { pinned: false });
    const pinCalls: Array<{ id: string; pinned: boolean }> = [];

    const port = {
      setThreadPinned: async (id: string, pinned: boolean) => {
        pinCalls.push({ id, pinned });
        return { ...remoteThread, pinned };
      },
      thread: async () => remoteThread,
      threadsByProgress: async () => ({ threads: [], nextCursor: "" }),
      threadProgressCounts: async () => ({}),
    };
    const realtime = {
      isReady: false,
      on: () => () => undefined,
      start: () => undefined,
      dispose: () => undefined,
    };
    const management = {
      store: proxy({ directory: { computers: [{ computerId: "computer-1" }] } }),
    };
    const view = {
      store: proxy({ showRouterThreads: false }),
      dispose: () => undefined,
    };

    const service = new AccountService(
      { id: "", displayName: "Alice", avatarUrl: "" },
      port as never,
      realtime as never,
      computerDirectory() as never,
      management as never,
      view as never,
    );

    const fetched = await service.taskProgress.readThreadMetadata("t-peek-only");
    assert.equal(fetched?.id, "t-peek-only");

    await service.toggleThreadPinned("t-peek-only");
    assert.deepEqual(pinCalls, [{ id: "t-peek-only", pinned: true }]);
    assert.equal(service.taskProgress.peekThreadMetadata("t-peek-only")?.pinned, true);

    service.dispose();
  });

  it("reads missing threads on demand when metadata cache expired and never reinserts forgotten threads", async () => {
    sonnerStub.toastErrors.length = 0;
    sonnerStub.toastSuccesses.length = 0;
    const remoteThread = makeThread("t-expired", { pinned: false });
    const inflightMeta = deferred<ReturnType<typeof makeThread>>();
    let threadReadCalls = 0;
    const pinCalls: Array<{ id: string; pinned: boolean }> = [];

    const port = {
      setThreadPinned: async (id: string, pinned: boolean) => {
        pinCalls.push({ id, pinned });
        return { ...remoteThread, id, pinned };
      },
      thread: async (id: string) => {
        threadReadCalls += 1;
        if (id === "t-deleted") return inflightMeta.promise;
        return { ...remoteThread, id };
      },
      threadsByProgress: async () => ({ threads: [], nextCursor: "" }),
      threadProgressCounts: async () => ({}),
    };
    const realtime = {
      isReady: false,
      on: () => () => undefined,
      start: () => undefined,
      dispose: () => undefined,
    };
    const management = {
      store: proxy({ directory: { computers: [{ computerId: "computer-1" }] } }),
    };
    const view = {
      store: proxy({ showRouterThreads: false }),
      dispose: () => undefined,
    };

    const service = new AccountService(
      { id: "", displayName: "Alice", avatarUrl: "" },
      port as never,
      realtime as never,
      computerDirectory() as never,
      management as never,
      view as never,
    );

    // Not in store.threads or metadataCache (simulates expired 30s cache): falls back to port.thread().
    await service.toggleThreadPinned("t-expired");
    assert.equal(threadReadCalls, 1);
    assert.deepEqual(pinCalls, [{ id: "t-expired", pinned: true }]);
    assert.equal(service.store.threadsById["t-expired"]?.pinned, true);

    // Forgetting a deleted thread clears metadata cache AND invalidates in-flight metadata reads.
    const metaReadPromise = service.taskProgress.readThreadMetadata("t-deleted");
    service.taskProgress.forget("t-deleted");
    inflightMeta.resolve(makeThread("t-deleted", { status: "active" }));
    const metaResult = await metaReadPromise;
    assert.equal(metaResult, null);
    assert.equal(service.taskProgress.peekThreadMetadata("t-deleted"), null);

    // A deleted thread returned from server during toggle must not be reinserted locally.
    const deletedPort = {
      ...port,
      thread: async () => makeThread("t-gone", { status: "deleted" }),
    };
    const service2 = new AccountService(
      { id: "", displayName: "Alice", avatarUrl: "" },
      deletedPort as never,
      realtime as never,
      computerDirectory() as never,
      management as never,
      view as never,
    );
    await service2.toggleThreadPinned("t-gone");
    assert.equal(Boolean(service2.store.threadsById["t-gone"]), false);
    assert.equal(service2.taskProgress.peekThreadMetadata("t-gone"), null);

    service.dispose();
    service2.dispose();
  });
});

it("keeps the first optimistic pin across a stale count and reads once after concurrent writes settle", async () => {
  const first = makeThread("first"), second = makeThread("second");
  const writes = [deferred<typeof first>(), deferred<typeof second>()];
  const stale = deferred<{ pinned: number }>();
  let reads = 0;
  const service = new AccountService(
    { id: "", displayName: "Alice", avatarUrl: "" },
    {
      directory: async () => ({
        threads: [first, second],
        olderActiveCursor: "",
        olderCompletedCursor: "",
        olderPinnedCursor: "",
        counts: { needsMe: 0, working: 0, done: 0, pinned: 0 },
      }),
      progressCounts: async () => ++reads === 1 ? { needsMe: 0, working: 0, done: 0, pinned: 0 } : reads === 2 ? stale.promise : { needsMe: 0, working: 0, done: 0, pinned: 1 },
      threadsByProgress: async () => ({ threads: [], nextCursor: "" }),
      setThreadPinned: (id: string) => writes[id === first.id ? 0 : 1]!.promise,
    } as never,
    { on: () => () => {}, dispose() {} } as never,
    computerDirectory() as never,
    { store: proxy({ directory: { computers: [{ computerId: "computer-1" }] } }) } as never,
    { store: proxy({ showRouterThreads: false }), dispose() {} } as never,
  );
  try {
    const progress = service.taskProgress;
    service.store.threadsById[first.id] = first as never;
    service.store.threadsById[second.id] = second as never;
    progress.projectThread(first as never);
    progress.projectThread(second as never);
    progress.activateCounts();
    await progress.loadMore("pinned");
    const oldRead = progress.refreshCounts();
    const pin = service.toggleThreadPinned(first.id);
    assert.equal(progress.store.counts.pinned, 1);
    stale.resolve({ pinned: 0 });
    await oldRead;
    assert.equal(progress.store.counts.pinned, 1);
    const other = service.toggleThreadPinned(second.id);
    writes[0]!.resolve({ ...first, pinned: true });
    await pin;
    assert.equal(reads, 2);
    writes[1]!.reject(new Error("rejected"));
    await other;
    assert.equal(reads, 3);
    assert.equal(progress.store.counts.pinned, 1);
    assert.deepEqual(progress.store.sections.pinned.ids, ["first"]);
  } finally { service.dispose(); }
});

describe("AccountService optimistic stopping state", () => {
  it("transitions immediately to cancel_requested on stopThread, stays stopping across running reloads, and converges on terminal states", async () => {
    const runningThread = makeThread("t-stop-1", {
      status: "open",
      currentRunState: "running",
      progress: {
        section: "working",
        state: "working",
        runId: "run-1",
        lastActivityAt: "2026-12-12T10:00:00Z",
      },
    });
    const stopGate = deferred<{ receipt?: { id: string; state: string }; delivery: string }>();
    let stopCalls = 0;
    let workingRows = [runningThread];
    let doneRows: ReturnType<typeof makeThread>[] = [];
    let summaryHandler: ((summary: Record<string, unknown>) => void) | null = null;

    const port = {
      stopThread: () => {
        stopCalls += 1;
        return stopGate.promise;
      },
      thread: async () => runningThread,
      directory: async () => ({
        threads: [...workingRows, ...doneRows],
        olderActiveCursor: "",
        olderCompletedCursor: "",
        olderPinnedCursor: "",
        counts: { needsMe: 0, working: workingRows.length, done: doneRows.length, pinned: 0 },
      }),
      threadsByProgress: async ({ section }: { section: string }) => ({
        threads: section === "active" ? workingRows : section === "completed" ? doneRows : [],
        nextCursor: "",
      }),
      progressCounts: async () => ({
        working: workingRows.length,
        done: doneRows.length,
        needsMe: 0,
      }),
    };
    const realtime = {
      clientId: "client-1",
      isReady: true,
      on: (name: string, sub: { apply: (payload: Record<string, unknown>) => void }) => {
        if (name === "dokod.thread.changed") summaryHandler = sub.apply;
        return () => undefined;
      },
      start: () => undefined,
      dispose: () => undefined,
    };
    const management = {
      refresh: async () => undefined,
      store: proxy({ directory: { computers: [{ computerId: "computer-1" }] } }),
    };
    const view = {
      store: proxy({ showRouterThreads: false }),
      dispose: () => undefined,
    };

    const service = new AccountService(
      { id: "", displayName: "Alice", avatarUrl: "" },
      port as never,
      realtime as never,
      computerDirectory() as never,
      management as never,
      view as never,
    );
    await service.start();
    service.taskProgress.activate();
    await service.taskProgress.loadMore("completed");
    service.store.threadsById[runningThread.id] = runningThread as never;
    service.taskProgress.projectThread(runningThread as never);

    // 1. 0-latency optimistic transition BEFORE HTTP resolves
    const stopPromise = service.stopThread("t-stop-1");
    assert.equal(service.store.stoppingThreadIds.includes("t-stop-1"), true);
    assert.equal(service.store.threadsById["t-stop-1"]?.currentRunState, "cancel_requested");
    assert.deepEqual(service.taskProgress.store.sections.active.ids, ["t-stop-1"]);
    assert.equal(service.taskProgress.store.sections.completed.ids.length, 0);

    // Duplicate click while stopping does not fire a second HTTP request
    const duplicate = await service.stopThread("t-stop-1");
    assert.equal(duplicate, "stopped");
    assert.equal(stopCalls, 1);

    // 2. Server confirms stop while run is still winding down -> stays stopping even across running reload
    stopGate.resolve({ receipt: { id: "run-1", state: "running" } });
    const outcome = await stopPromise;
    assert.equal(outcome, "stopped");
    // Flush microtasks/reloads where server still reports running for run-1
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(service.store.stoppingThreadIds.includes("t-stop-1"), true);
    assert.equal(service.store.threadsById["t-stop-1"]?.currentRunState, "cancel_requested");
    assert.deepEqual(service.taskProgress.store.sections.active.ids, ["t-stop-1"]);
    assert.equal(service.taskProgress.store.sections.completed.ids.length, 0);

    // Running heartbeat on the same run must not clobber optimistic cancel_requested
    summaryHandler?.({
      threadId: "t-stop-1",
      currentRunState: "running",
      progress: {
        section: "working",
        state: "working",
        runId: "run-1",
        lastActivityAt: "2026-12-12T10:00:05Z",
      },
    });
    assert.equal(service.store.stoppingThreadIds.includes("t-stop-1"), true);
    assert.equal(service.store.threadsById["t-stop-1"]?.currentRunState, "cancel_requested");

    // 3. Realtime terminal event (`canceled`) automatically clears optimistic stop and moves to done
    const canceledThread = makeThread("t-stop-1", {
      status: "open",
      currentRunState: "canceled",
      progress: {
        section: "done",
        state: "finished",
        runId: "run-1",
        lastActivityAt: "2026-12-12T10:00:10Z",
      },
    });
    workingRows = [];
    doneRows = [canceledThread];
    summaryHandler?.({
      threadId: "t-stop-1",
      currentRunState: "canceled",
      progress: canceledThread.progress,
    });
    assert.equal(service.store.stoppingThreadIds.includes("t-stop-1"), false);
    assert.equal(service.store.threadsById["t-stop-1"]?.currentRunState, "canceled");
    assert.equal(service.taskProgress.store.sections.active.ids.length, 0);
    assert.equal(service.taskProgress.store.sections.completed.ids[0], "t-stop-1");

    service.dispose();
  });

  it("rolls back optimistic stopping state on HTTP error", async () => {
    const runningThread = makeThread("t-fail", {
      status: "open",
      currentRunState: "running",
      progress: {
        section: "working",
        state: "working",
        runId: "run-fail",
        lastActivityAt: "2026-12-12T10:00:00Z",
      },
    });
    const stopGate = deferred<{ receipt?: { id: string; state: string } }>();

    const port = {
      stopThread: () => stopGate.promise,
      thread: async () => runningThread,
      directory: async () => ({
        threads: [runningThread],
        olderActiveCursor: "",
        olderCompletedCursor: "",
        olderPinnedCursor: "",
        counts: { needsMe: 0, working: 1, done: 0, pinned: 0 },
      }),
      threadsByProgress: async ({ section }: { section: string }) => ({
        threads: section === "active" ? [runningThread] : [],
        nextCursor: "",
      }),
      progressCounts: async () => ({ working: 1, done: 0, needsMe: 0 }),
    };
    const realtime = {
      isReady: false,
      on: () => () => undefined,
      start: () => undefined,
      dispose: () => undefined,
    };
    const management = {
      store: proxy({ directory: { computers: [{ computerId: "computer-1" }] } }),
    };
    const view = {
      store: proxy({ showRouterThreads: false }),
      dispose: () => undefined,
    };

    const service = new AccountService(
      { id: "", displayName: "Alice", avatarUrl: "" },
      port as never,
      realtime as never,
      computerDirectory() as never,
      management as never,
      view as never,
    );
    service.store.threadsById[runningThread.id] = runningThread as never;
    service.taskProgress.store.sections.active.loaded = true;
    service.taskProgress.projectThread(runningThread as never);

    // Network/server error -> rollback to running
    const p1 = service.stopThread("t-fail");
    assert.equal(service.store.threadsById["t-fail"]?.currentRunState, "cancel_requested");
    assert.equal(service.store.stoppingThreadIds.includes("t-fail"), true);
    stopGate.reject(new Error("network down"));
    await assert.rejects(p1, /network down/);
    assert.equal(service.store.threadsById["t-fail"]?.currentRunState, "running");
    assert.equal(service.store.stoppingThreadIds.includes("t-fail"), false);

    service.dispose();
  });

  it("converges cleanly on already_ended without rolling back to running", async () => {
    const runningThread = makeThread("t-ended", {
      status: "open",
      currentRunState: "running",
      progress: {
        section: "working",
        state: "working",
        runId: "run-ended",
        lastActivityAt: "2026-12-12T10:00:00Z",
      },
    });
    const completedThread = makeThread("t-ended", {
      status: "open",
      currentRunState: "completed",
      progress: {
        section: "done",
        state: "finished",
        runId: "run-ended",
        lastActivityAt: "2026-12-12T10:00:05Z",
      },
    });
    const rereadGate = deferred<typeof completedThread>();

    const port = {
      stopThread: async () => ({}),
      thread: () => rereadGate.promise,
      directory: async () => ({
        threads: [completedThread],
        olderActiveCursor: "",
        olderCompletedCursor: "",
        olderPinnedCursor: "",
        counts: { needsMe: 0, working: 0, done: 1, pinned: 0 },
      }),
      threadsByProgress: async ({ section }: { section: string }) => ({
        threads: section === "completed" ? [completedThread] : [],
        nextCursor: "",
      }),
      progressCounts: async () => ({ working: 0, done: 1, needsMe: 0 }),
    };
    const realtime = {
      isReady: false,
      on: () => () => undefined,
      start: () => undefined,
      dispose: () => undefined,
    };
    const management = {
      store: proxy({ directory: { computers: [{ computerId: "computer-1" }] } }),
    };
    const view = {
      store: proxy({ showRouterThreads: false }),
      dispose: () => undefined,
    };

    const service = new AccountService(
      { id: "", displayName: "Alice", avatarUrl: "" },
      port as never,
      realtime as never,
      computerDirectory() as never,
      management as never,
      view as never,
    );
    service.store.threadsById[runningThread.id] = runningThread as never;
    service.taskProgress.store.sections.active.loaded = true;
    service.taskProgress.store.sections.completed.loaded = true;
    service.taskProgress.projectThread(runningThread as never);

    const outcome = await service.stopThread("t-ended");
    assert.equal(outcome, "already_ended");
    assert.equal(service.store.stoppingThreadIds.includes("t-ended"), false);
    // Must not flash back to "running" before reread completes
    assert.equal(service.store.threadsById["t-ended"]?.currentRunState, "cancel_requested");

    rereadGate.resolve(completedThread);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(service.store.threadsById["t-ended"]?.currentRunState, "completed");
    assert.equal(service.taskProgress.store.sections.completed.ids[0], "t-ended");

    service.dispose();
  });

  it("returns stopped when non-Run work (e.g. background task or held result) was stopped without a receipt", async () => {
    const heldWorkingThread = makeThread("t-held-stop", {
      status: "open",
      currentRunState: "completed",
      progress: {
        section: "working",
        state: "working",
        runId: "run-held",
        lastActivityAt: "2026-12-12T10:00:00Z",
      },
    });
    const settledThread = makeThread("t-held-stop", {
      status: "open",
      currentRunState: "completed",
      progress: {
        section: "done",
        state: "finished",
        runId: "run-held",
        lastActivityAt: "2026-12-12T10:00:05Z",
      },
    });

    const port = {
      stopThread: async () => ({ stopped: true }),
      thread: async () => settledThread,
      directory: async () => ({
        threads: [settledThread],
        olderActiveCursor: "",
        olderCompletedCursor: "",
        olderPinnedCursor: "",
        counts: { needsMe: 0, working: 0, done: 1, pinned: 0 },
      }),
      threadsByProgress: async ({ section }: { section: string }) => ({
        threads: section === "completed" ? [settledThread] : [],
        nextCursor: "",
      }),
      progressCounts: async () => ({ working: 0, done: 1, needsMe: 0 }),
    };
    const realtime = {
      isReady: false,
      on: () => () => undefined,
      start: () => undefined,
      dispose: () => undefined,
    };
    const management = {
      store: proxy({ directory: { computers: [{ computerId: "computer-1" }] } }),
    };
    const view = {
      store: proxy({ showRouterThreads: false }),
      dispose: () => undefined,
    };

    const service = new AccountService(
      { id: "", displayName: "Alice", avatarUrl: "" },
      port as never,
      realtime as never,
      computerDirectory() as never,
      management as never,
      view as never,
    );
    service.store.threadsById[heldWorkingThread.id] = heldWorkingThread as never;
    service.taskProgress.store.sections.active.loaded = true;
    service.taskProgress.store.sections.completed.loaded = true;
    service.taskProgress.projectThread(heldWorkingThread as never);

    const outcome = await service.stopThread("t-held-stop");
    assert.equal(outcome, "stopped");

    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(service.store.stoppingThreadIds.includes("t-held-stop"), false);
    assert.equal(service.store.threadsById["t-held-stop"]?.progress?.state, "finished");
    assert.equal(service.taskProgress.store.sections.completed.ids[0], "t-held-stop");

    service.dispose();
  });

  it("keeps optimistic stopping across working reloads when an online background task stop is still in flight", async () => {
    const bgWorkingThread = makeThread("t-bg-online", {
      status: "open",
      currentRunState: "completed",
      progress: {
        section: "working",
        state: "working",
        runId: "run-bg",
        lastActivityAt: "2026-12-12T10:00:00Z",
      },
    });
    const settledThread = makeThread("t-bg-online", {
      status: "open",
      currentRunState: "completed",
      progress: {
        section: "done",
        state: "finished",
        runId: "run-bg",
        lastActivityAt: "2026-12-12T10:00:05Z",
      },
    });
    let currentThread = bgWorkingThread;

    const port = {
      stopThread: async () => ({ stopped: true }),
      thread: async () => currentThread,
      directory: async () => ({
        threads: [currentThread],
        olderActiveCursor: "",
        olderCompletedCursor: "",
        olderPinnedCursor: "",
        counts: { needsMe: 0, working: currentThread === bgWorkingThread ? 1 : 0, done: currentThread === settledThread ? 1 : 0, pinned: 0 },
      }),
      threadsByProgress: async ({ section }: { section: string }) => ({
        threads:
          section === "active" && currentThread === bgWorkingThread
            ? [currentThread]
            : section === "completed" && currentThread === settledThread
              ? [currentThread]
              : [],
        nextCursor: "",
      }),
      progressCounts: async () => ({
        working: currentThread === bgWorkingThread ? 1 : 0,
        done: currentThread === settledThread ? 1 : 0,
        needsMe: 0,
      }),
    };
    const realtime = {
      isReady: false,
      on: () => () => undefined,
      start: () => undefined,
      dispose: () => undefined,
    };
    const management = {
      store: proxy({ directory: { computers: [{ computerId: "computer-1" }] } }),
    };
    const view = {
      store: proxy({ showRouterThreads: false }),
      dispose: () => undefined,
    };

    const service = new AccountService(
      { id: "", displayName: "Alice", avatarUrl: "" },
      port as never,
      realtime as never,
      computerDirectory() as never,
      management as never,
      view as never,
    );
    service.store.threadsById[bgWorkingThread.id] = bgWorkingThread as never;
    service.taskProgress.store.sections.active.loaded = true;
    service.taskProgress.store.sections.completed.loaded = true;
    service.taskProgress.projectThread(bgWorkingThread as never);

    const outcome = await service.stopThread("t-bg-online");
    assert.equal(outcome, "stopped");
    await new Promise((resolve) => setTimeout(resolve, 10));
    // Sandbox has not reported bg task stopped yet; must stay stopping instead
    // of flashing back to "working" even though currentRunState is "completed".
    assert.equal(service.store.stoppingThreadIds.includes("t-bg-online"), true);
    assert.equal(service.store.threadsById["t-bg-online"]?.currentRunState, "cancel_requested");

    // Once the sandbox reports completion and progress leaves "working", converge.
    currentThread = settledThread;
    service.acceptThread(settledThread as never);
    assert.equal(service.store.stoppingThreadIds.includes("t-bg-online"), false);
    assert.equal(service.store.threadsById["t-bg-online"]?.progress?.state, "finished");
    assert.equal(service.store.threadsById["t-bg-online"]?.currentRunState, "completed");

    service.dispose();
  });

  it("restores previousRunState if reread fails after already_ended so the card never sticks on cancel_requested", async () => {
    const runningThread = makeThread("t-reread-fail", {
      status: "open",
      currentRunState: "running",
      progress: {
        section: "working",
        state: "working",
        runId: "run-1",
        lastActivityAt: "2026-12-12T10:00:00Z",
      },
    });
    const port = {
      stopThread: async () => ({}),
      thread: async () => {
        throw new Error("network down");
      },
      directory: async () => ({
        threads: [],
        olderActiveCursor: "",
        olderCompletedCursor: "",
        olderPinnedCursor: "",
        counts: { needsMe: 0, working: 0, done: 0, pinned: 0 },
      }),
      threadsByProgress: async () => ({ threads: [], nextCursor: "" }),
      progressCounts: async () => ({ working: 0, done: 0, needsMe: 0 }),
    };
    const realtime = {
      isReady: false,
      on: () => () => undefined,
      start: () => undefined,
      dispose: () => undefined,
    };
    const management = {
      store: proxy({ directory: { computers: [{ computerId: "computer-1" }] } }),
    };
    const view = {
      store: proxy({ showRouterThreads: false }),
      dispose: () => undefined,
    };

    const service = new AccountService(
      { id: "", displayName: "Alice", avatarUrl: "" },
      port as never,
      realtime as never,
      computerDirectory() as never,
      management as never,
      view as never,
    );
    service.store.threadsById[runningThread.id] = runningThread as never;

    const outcome = await service.stopThread("t-reread-fail");
    assert.equal(outcome, "already_ended");
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(service.store.stoppingThreadIds.includes("t-reread-fail"), false);
    assert.equal(service.store.threadsById["t-reread-fail"]?.currentRunState, "running");

    service.dispose();
  });
});
