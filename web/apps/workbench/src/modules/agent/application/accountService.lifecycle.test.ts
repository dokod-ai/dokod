import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { DokodServerError } from "@dokod/sdk";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it, type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');} export function formatLocaleNumber(v){return String(v ?? '');} export function getDokodLocale(){return 'en';}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toastErrors = []; export const toastSuccesses = []; export const toast = { error(m){toastErrors.push(m);}, success(m){toastSuccesses.push(m);} };";
const SOUND_STUB_URL =
  "data:text/javascript,export function playTaskCompletionSound(){}";
const LOCAL_CACHE_STUB_URL =
  "data:text/javascript,export const cacheWrites = []; export const cacheReads = new Map(); export async function readLocalReadCache(accountId, scope, key){return cacheReads.get(`${accountId}:${scope}:${key}`) ?? null;} export function writeLocalReadCache(accountId, scope, key, value, debounceMs){cacheWrites.push({ accountId, scope, key, value, debounceMs });} export function deleteLocalReadCacheNamespace(){} export const cacheAccount = { id: '' }; export function getLocalReadCacheAccount(){return cacheAccount.id;} export function getLocalReadCacheClearGeneration(){return 0;} export function isLocalReadCacheAccountCurrentForPersist(){return true;} export function onLocalReadCacheCleared(){return () => {};}";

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
const { ThreadService } = await import("./threadService.ts");
const {
  flushAllPendingDrafts,
  readStoredDraft,
  threadDraftKey,
} = await import("../../../shared/chat/composerDraftPersistence.ts");
const { WebsiteAnnotationsService } = await import("../../web-preview/application/annotationsService.ts");
const { ThreadSettingsServiceImpl } = await import("../../threads/application/thread-settings-service.ts");
const { createAssistantThreadFactory } = await import("../../assistant/application/assistant-thread-factory.ts");
const { receiveTelemetrySignals } = await import("../../../shared/telemetry/signals.ts");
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
const localCacheStub = (await import("../../../shared/localReadCache" as string)) as {
  cacheWrites: Array<{
    accountId: string;
    scope: string;
    key: string;
    value: unknown;
    debounceMs?: number;
  }>;
  cacheReads: Map<string, unknown>;
  cacheAccount: { id: string };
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
    status: "open",
    agentKey: "codex",
    agentComputerId: "computer-1",
    workspaceComputerId: "computer-1",
    cwd: ".",
    pinned: false,
    createdAt: "2026-12-12T10:00:00Z",
    updatedAt: "2026-12-12T10:00:00Z",
    ...overrides,
  };
}

function installMockDocument() {
  const previous = (globalThis as { document?: unknown }).document;
  const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  const mockDoc = {
    hidden: false,
    addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      listeners.get(type)?.delete(listener);
    },
  };
  (globalThis as { document?: unknown }).document = mockDoc;
  return {
    count: (type: string) => listeners.get(type)?.size ?? 0,
    restore() {
      if (previous === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = previous;
    },
  };
}

function createHarness(options?: {
  accountId?: string;
  initialThreads?: Array<ReturnType<typeof makeThread>>;
  initialSurface?: "home" | "computers" | "workspaces" | "assets" | "automations" | "connectors" | "channels" | "usage";
  submitGate?: ReturnType<typeof deferred<unknown>>;
  closeThread?: (id: string) => Promise<ReturnType<typeof makeThread>>;
  runsByThread?: Map<
    string,
    Array<{ run: { id: string; state: string; createdAt?: string } }>
  >;
  realtimeInitialReady?: boolean;
  computers?: readonly { computerId: string; kind?: string }[];
}) {
  const hints = new Map<string, Set<{ apply: (payload: unknown) => void; reread: () => void }>>();
  const threadMap = new Map<string, ReturnType<typeof makeThread>>();
  for (const item of options?.initialThreads ?? []) {
    threadMap.set(item.id, item);
  }
  const websiteReleased = new Map<string, number>();
  const websiteBound = new Map<string, number>();
  let snapshotCalls = 0;
  let demandCalls = 0;
  const changes: Array<{ id: string; afterCursor: string }> = [];
  let threadsCalls = 0;
  let threadsByProgressCalls = 0;
  let progressCountsCalls = 0;
  let reconnectCalls = 0;
  const visibilityListeners = {
    foreground: null as ((visible: boolean) => void) | null,
    online: null as (() => void) | null,
    pageHide: null as (() => void) | null,
  };
  const readPositions: Array<{ id: string; ordinal: string }> = [];
  const visibility = {
    onForeground(changed: (visible: boolean) => void) {
      visibilityListeners.foreground = changed;
      changed(true);
      return () => {
        if (visibilityListeners.foreground === changed) visibilityListeners.foreground = null;
      };
    },
    onPageHide(hide: () => void) {
      visibilityListeners.pageHide = hide;
      return () => {
        if (visibilityListeners.pageHide === hide) visibilityListeners.pageHide = null;
      };
    },
    onOnline(online: () => void) {
      visibilityListeners.online = online;
      return () => {
        if (visibilityListeners.online === online) visibilityListeners.online = null;
      };
    },
  };
  const assistantInputs: Array<{ routerConversationId: string; text: string }> = [];
  const threadInputs: Array<{ threadId: string; text: string }> = [];
  let startCallbacks: {
    onChanges: (changes: unknown[]) => void;
    onRecovery: (threadId?: string) => void;
    onState: (state: string) => void;
  } | null = null;

  const port = {
    directory: async () => {
      threadsCalls += 1;
      return {
        threads: [...threadMap.values()],
        olderActiveCursor: "",
        olderCompletedCursor: "",
        olderPinnedCursor: "",
        counts: { needsMe: 0, working: 0, done: 0, pinned: 0 },
      };
    },
    thread: async (id: string) => {
      const found = threadMap.get(id) ?? makeThread(id);
      threadMap.set(id, found);
      return found;
    },
    snapshot: async (id: string) => {
      snapshotCalls += 1;
      const found = threadMap.get(id) ?? makeThread(id);
      threadMap.set(id, found);
      return {
        thread: found,
        messages: [],
        runs: options?.runsByThread?.get(id) ?? [],
        interactions: [],
        changeCursor: "1",
        hasMore: false,
      };
    },
    changes: async (id: string, afterCursor: string) => {
      changes.push({ id, afterCursor });
      return { changes: [], afterCursor, throughCursor: afterCursor, hasMore: false };
    },
    reportReadPosition: async (id: string, ordinal: string) => {
      readPositions.push({ id, ordinal });
    },
    queuedInputs: async () => ({ queuedInputs: [] }),
    demand: async () => {
      demandCalls += 1;
      return { expiresAt: new Date(Date.now() + 60_000).toISOString() };
    },
    releaseDemand: async () => undefined,
    runOutputs: async () => ({ files: [], delivered: false }),
    threadsByProgress: async () => {
      threadsByProgressCalls += 1;
      return { threads: [], nextCursor: "" };
    },
    progressCounts: async () => {
      progressCountsCalls += 1;
      return { needsMe: 0, working: 0, done: 0, pinned: 0 };
    },
    closeThread: async (id: string) => {
      if (options?.closeThread) {
        const updated = await options.closeThread(id);
        threadMap.set(id, updated);
        return updated;
      }
      const updated = { ...(threadMap.get(id) ?? makeThread(id)), status: "closed" };
      threadMap.set(id, updated);
      return updated;
    },
    reopenThread: async (id: string) => {
      const updated = { ...(threadMap.get(id) ?? makeThread(id)), status: "open" };
      threadMap.set(id, updated);
      return updated;
    },
    submit: async () => {
      if (options?.submitGate) {
        return options.submitGate.promise;
      }
      return { id: "q-1", state: "queued" };
    },
    acceptInput: async (
      threadId: string,
      inputId: string,
      content: Array<{ type: string; text?: string }>,
    ) => {
      if (options?.submitGate) {
        return options.submitGate.promise;
      }
      const text = content.find((block) => block.type === "text")?.text ?? "";
      threadInputs.push({ threadId, text });
      return { id: "q-1", inputId, threadId, state: "queued" };
    },
    routerInputs: {
      acceptInput: async (
        routerConversationId: string,
        _inputId: string,
        content: Array<{ type: string; text?: string }>,
      ) => {
        const text = content.find((block) => block.type === "text")?.text ?? "";
        assistantInputs.push({ routerConversationId, text });
        return { id: "q-router-1", state: "queued" };
      },
      steer: async () => ({ id: "q-router-steer", state: "queued" }),
    },
    uploadFile: async () => ({
      attachmentId: "att-1",
      name: "note.txt",
      mimeType: "text/plain",
      sizeBytes: "3",
    }),
    composerOptions: async () => ({}),
  };

  const deliveryGapListeners = new Set<() => void>();
  const realtime = {
    clientId: "web-tab:test",
    isReady: options?.realtimeInitialReady ?? true,
    isConnecting: false,
    healthy: true,
    deliveryGap: false,
    deliveryGapAcks: 0,
    isHealthy() {
      return this.isReady && this.healthy;
    },
    hasDeliveryGap() {
      return this.deliveryGap;
    },
    acknowledgeDeliveryGap() {
      this.deliveryGap = false;
      this.deliveryGapAcks += 1;
    },
    onDeliveryGap(listener: () => void) {
      deliveryGapListeners.add(listener);
      return () => {
        deliveryGapListeners.delete(listener);
      };
    },
    on(name: string, sub: { apply: (payload: unknown) => void; reread: () => void }) {
      let set = hints.get(name);
      if (!set) {
        set = new Set();
        hints.set(name, set);
      }
      set.add(sub);
      return () => {
        set.delete(sub);
      };
    },
    start(
      onChanges: (changes: unknown[]) => void,
      onRecovery: (threadId?: string) => void,
      onState: (state: string) => void,
    ) {
      startCallbacks = { onChanges, onRecovery, onState };
    },
    reconnect() {
      reconnectCalls += 1;
    },
    dispose: () => {
      hints.clear();
      deliveryGapListeners.clear();
    },
  };

  const refreshedComputers: string[] = [];
  let managementRefreshCalls = 0;
  let computersRefreshCalls = 0;
  const management = {
    store: proxy({ directory: { computers: [{ computerId: "computer-1" }], refreshing: false } }),
    agents: () => [],
    refresh: async () => {
      managementRefreshCalls += 1;
    },
    refreshComputer: async (id: string) => {
      refreshedComputers.push(id);
    },
    refreshComputers: async () => {
      computersRefreshCalls += 1;
    },
  };
  const view = {
    store: proxy({ showRouterThreads: false }),
    dispose: () => undefined,
  };

  const service = new AccountService(
    { id: options?.accountId ?? "", displayName: "Alice", avatarUrl: "" },
    port as never,
    realtime as never,
    computerDirectory(options?.computers) as never,
    management as never,
    view as never,
    options?.initialSurface ?? "home",
    visibility,
    (thread) => {
      const id = thread.store.thread.id;
      websiteBound.set(id, (websiteBound.get(id) ?? 0) + 1);
      return () => {
        websiteReleased.set(id, (websiteReleased.get(id) ?? 0) + 1);
      };
    },
  );
  if (options?.initialThreads) {
    for (const thread of options.initialThreads) {
      service.store.threadsById[thread.id] = thread as never;
    }
  }

  return {
    service,
    port,
    realtime,
    view,
    threadMap,
    websiteBound,
    websiteReleased,
    assistantInputs,
    threadInputs,
    changes,
    snapshotCalls: () => snapshotCalls,
    demandCalls: () => demandCalls,
    threadsCalls: () => threadsCalls,
    threadsByProgressCalls: () => threadsByProgressCalls,
    progressCountsCalls: () => progressCountsCalls,
    reconnectCalls: () => reconnectCalls,
    refreshedComputers: () => [...refreshedComputers],
    managementRefreshCalls: () => managementRefreshCalls,
    computersRefreshCalls: () => computersRefreshCalls,
    readPositions,
    emitOnline: () => visibilityListeners.online?.(),
    emitPageHide: () => visibilityListeners.pageHide?.(),
    emitForeground: (visible: boolean) => visibilityListeners.foreground?.(visible),
    emitDeliveryGap: () => {
      realtime.deliveryGap = true;
      for (const listener of [...deliveryGapListeners]) listener();
    },
    applyHint(name: string, payload: unknown) {
      for (const sub of [...(hints.get(name) ?? [])]) {
        sub.apply(payload);
      }
    },
    rereadHint(name: string) {
      for (const sub of [...(hints.get(name) ?? [])]) {
        sub.reread();
      }
    },
    emitReady: (withWideRecovery: boolean) => {
      realtime.isReady = true;
      startCallbacks?.onState("ready");
      if (withWideRecovery) {
        startCallbacks?.onRecovery(undefined);
      }
    },
    emitState: (state: string) => startCallbacks?.onState(state),
    emitPages: (pages: unknown[]) => {
      startCallbacks?.onChanges(pages);
    },
    emitRecovery: (threadId?: string) => {
      startCallbacks?.onRecovery(threadId);
    },
    hintCount: (name: string) => hints.get(name)?.size ?? 0,
    emitHint(name: string, payload: unknown) {
      for (const sub of [...(hints.get(name) ?? [])]) {
        sub.apply(payload);
      }
    },
  };
}

describe("AccountService & ThreadService cold lifecycle reclamation", () => {
  it("joins only the matching in-flight dialogue and catches up from that page exactly once", async () => {
    const h = createHarness();
    const id = "router-prefetch";
    h.threadMap.set(id, makeThread(id, { origin: "router" }));
    try {
      h.service.prefetchThread(id, { viewMode: "dialogue" });
      const pending = h.service.pendingThreadPrefetch(id, "dialogue");
      assert.ok(pending);
      assert.equal(h.service.pendingThreadPrefetch(id, "outline"), undefined);
      assert.equal(h.service.hasPrefetchedSnapshot(id, "dialogue"), false);
      h.service.prefetchThread(id, { viewMode: "dialogue" });
      const opening = await pending;
      assert.ok(opening);
      const obs = await h.service.observeThread(id, new AbortController().signal, opening, { viewMode: "dialogue" });
      assert.equal(obs.thread.store.phase, "ready");
      await obs.opened;
      assert.equal(h.snapshotCalls(), 1);
      assert.equal(h.demandCalls(), 1);
      assert.deepEqual(h.changes, [{ id, afterCursor: "1" }]);
      assert.equal(h.service.hasPrefetchedSnapshot(id, "dialogue"), false);
      obs.release();
    } finally { h.service.dispose(); }
  });

  it("discards late speculative results after Home opens the same project", async () => {
    const h = createHarness();
    const id = "home-first";
    const thread = makeThread(id, { origin: "router" });
    try {
      h.service.prefetchThread(id, { viewMode: "dialogue" });
      const pending = h.service.pendingThreadPrefetch(id, "dialogue");
      assert.ok(pending);
      const obs = await h.service.observeThread(id, new AbortController().signal, {
        thread, changeCursor: "2", hasMore: false, runs: [], interactions: [], messages: [],
      } as never, { viewMode: "dialogue" });
      assert.equal(await pending, null);
      await obs.opened;
      assert.deepEqual(h.changes, [{ id, afterCursor: "2" }]);
      assert.equal(h.service.hasPrefetchedSnapshot(id, "dialogue"), false);
      obs.release();
    } finally { h.service.dispose(); }
  });

  it("keeps eight Router transcripts through drawer churn and resumes live from each cursor", async () => {
    const routers = Array.from({ length: 9 }, (_, i) => makeThread(`project-${i}`, { origin: "router" }));
    const h = createHarness({ initialThreads: routers });
    const observe = (id: string) => h.service.observeThread(id, new AbortController().signal);
    const releasePins: Array<() => void> = [];
    try {
      for (const [index, thread] of routers.slice(0, 8).entries()) {
        const id = thread.id;
        const cursor = String(10 + index);
        const obs = await h.service.observeThread(id, new AbortController().signal, {
          thread, changeCursor: cursor, hasMore: false, runs: [], interactions: [],
          messages: [{
            id: `msg-${id}`, threadId: id, role: "assistant", kind: "text", status: "completed",
            ordinal: "1", textBody: { text: id }, createdAtUnixMs: "1700000000000",
          }],
        } as never);
        await obs.opened;
        releasePins.push(h.service.retainThread(id));
        obs.release();
      }
      for (let i = 0; i < 12; i++) {
        const task = await observe(`task-${i}`);
        await task.opened;
        task.release();
      }
      const snapshots = h.snapshotCalls();
      const demands = h.demandCalls();
      h.changes.length = 0;
      for (const [index, { id }] of routers.slice(0, 8).entries()) {
        const cursor = String(10 + index);
        const held = h.service.peekLoadedThread(id)!;
        assert.equal(held.store.phase, "ready");
        assert.equal(held.store.snapshotAuthoritative, true);
        assert.deepEqual(held.store.messages.map(m => m.id), [`msg-${id}`]);
        const obs = await observe(id);
        assert.equal(obs.thread, held);
        assert.equal(obs.thread.store.phase, "ready");
        await obs.opened;
        assert.ok(h.changes.some(change => change.id === id && change.afterCursor === cursor));
        obs.release();
      }
      assert.equal(h.service.peekLoadedThread("task-7"), null);
      assert.equal(h.snapshotCalls(), snapshots);
      assert.equal(h.demandCalls(), demands + 8);

      // Retouch the oldest project, then only the second oldest should go cold.
      for (const id of ["project-0", "project-8"]) {
        const obs = await observe(id);
        await obs.opened;
        obs.release();
      }
      assert.equal(h.service.peekLoadedThread("project-0")?.store.phase, "ready");
      assert.equal(h.service.peekLoadedThread("project-1")?.store.phase, "loading");
      assert.equal(h.service.peekLoadedThread("task-8")?.store.phase, "ready");
    } finally {
      for (const release of releasePins) release();
      h.service.dispose();
    }
  });

  it("reclaims evicted draft-free cold Threads, releases websiteBindings, and leaves zero paused listeners", async () => {
    const doc = installMockDocument();
    const h = createHarness();
    try {
      const instances = new Map<string, InstanceType<typeof ThreadService>>();
      for (let i = 1; i <= 8; i += 1) {
        const id = `t-${i}`;
        const controller = new AbortController();
        const obs = await h.service.observeThread(id, controller.signal);
        await obs.opened;
        instances.set(id, obs.thread);
        assert.equal(doc.count("visibilitychange"), 1);
        obs.release();
        assert.equal(doc.count("visibilitychange"), 0);
        assert.equal(h.hintCount("dokod.thread.run.outputs.changed"), 0);
      }

      // Only the four most recently paused tasks keep a view.
      for (const evictedId of ["t-1", "t-2", "t-3", "t-4"]) {
        assert.equal(h.service.peekLoadedThread(evictedId), null);
        assert.equal(h.websiteReleased.get(evictedId), 1);
        // Opening a disposed instance directly must be a no-op without re-attaching listeners.
        await instances.get(evictedId)!.open();
        assert.equal(doc.count("visibilitychange"), 0);
      }

      // Preserved views have no live listeners.
      for (let i = 5; i <= 8; i += 1) {
        const id = `t-${i}`;
        assert.equal(h.service.peekLoadedThread(id), instances.get(id));
        assert.equal(h.websiteReleased.get(id) ?? 0, 0);
      }
      assert.equal(doc.count("visibilitychange"), 0);
      assert.equal(h.hintCount("dokod.thread.run.outputs.changed"), 0);

      // Re-opening an evicted thread creates a fresh ThreadService cleanly.
      const reopenController = new AbortController();
      const reopened = await h.service.observeThread("t-1", reopenController.signal);
      await reopened.opened;
      assert.notEqual(reopened.thread, instances.get("t-1"));
      assert.equal(h.websiteBound.get("t-1"), 2);
      assert.equal(doc.count("visibilitychange"), 1);
      reopened.release();
      assert.equal(doc.count("visibilitychange"), 0);
    } finally {
      h.service.dispose();
      doc.restore();
    }
  });

  it("protects evicted Threads with unsent draft text, attachments, website comments, pending inputs, or active Runs", async () => {
    const doc = installMockDocument();
    const submitGate = deferred<unknown>();
    const runsByThread = new Map([
      ["t-running", [{ run: { id: "run-1", state: "running" } }]],
    ]);
    const initialThreads = [
      makeThread("t-draft"),
      makeThread("t-attach"),
      makeThread("t-webcomment"),
      makeThread("t-sending"),
      makeThread("t-running", { currentRunState: "running" }),
    ];
    const h = createHarness({ initialThreads, submitGate, runsByThread });
    await h.service.start();
    try {
      // 1. Unsent text draft
      const c1 = new AbortController();
      const o1 = await h.service.observeThread("t-draft", c1.signal);
      await o1.opened;
      o1.thread.changeText("unsent user draft");
      o1.release();

      // 2. Unsent file attachment
      const c2 = new AbortController();
      const o2 = await h.service.observeThread("t-attach", c2.signal);
      await o2.opened;
      o2.thread.addFiles([new File(["abc"], "note.txt", { type: "text/plain" })]);
      o2.release();

      // 3. Website comment draft (including screenshot Blob capture)
      const c3 = new AbortController();
      const o3 = await h.service.observeThread("t-webcomment", c3.signal);
      await o3.opened;
      const saved = o3.thread.saveWebsiteComment(
        {
          id: "wc-1",
          comment: "fix button padding",
          validity: "valid",
          source: {
            threadId: "t-webcomment",
            frameId: "frame-1",
            documentId: "doc-1",
            logicalUrl: "https://example.com",
            layoutToken: "tok-1",
            viewport: { width: 1280, height: 720, devicePixelRatio: 1 },
            selection: {
              kind: "rectangle",
              rect: { x: 10, y: 10, width: 100, height: 40 },
            },
          },
          content: {
            type: "image",
            assetId: "asset-1",
            name: "region.png",
            mimeType: "image/png",
          },
        } as never,
        new Blob(["png-bytes"], { type: "image/png" }),
      );
      assert.equal(saved, true);
      o3.release();

      // 4. Pending / delivering input
      const c4 = new AbortController();
      const o4 = await h.service.observeThread("t-sending", c4.signal);
      await o4.opened;
      o4.thread.changeText("in-flight message");
      const sendingPromise = o4.thread.send();
      assert.equal(o4.thread.store.pendingInputs.length, 1);
      o4.release();

      // 5. Active Run
      const c5 = new AbortController();
      const o5 = await h.service.observeThread("t-running", c5.signal);
      await o5.opened;
      assert.equal(o5.thread.store.hasActiveRun, true);
      o5.release();

      // Open & release 7 clean filler threads to evict all 5 protected threads from the task pool.
      for (let i = 1; i <= 7; i += 1) {
        const cf = new AbortController();
        const of = await h.service.observeThread(`t-filler-${i}`, cf.signal);
        await of.opened;
        of.release();
      }

      // All 5 protected threads must remain loaded with intact user state and bindings.
      assert.equal(h.service.peekLoadedThread("t-draft"), o1.thread);
      assert.equal(o1.thread.store.text, "unsent user draft");
      assert.equal(h.websiteReleased.get("t-draft") ?? 0, 0);

      assert.equal(h.service.peekLoadedThread("t-attach"), o2.thread);
      assert.equal(o2.thread.store.attachments.length, 1);
      assert.equal(h.websiteReleased.get("t-attach") ?? 0, 0);

      assert.equal(h.service.peekLoadedThread("t-webcomment"), o3.thread);
      assert.equal(o3.thread.store.websiteComments.length, 1);
      assert.equal(h.websiteReleased.get("t-webcomment") ?? 0, 0);

      assert.equal(h.service.peekLoadedThread("t-sending"), o4.thread);
      assert.equal(o4.thread.store.pendingInputs.length, 1);
      assert.equal(h.websiteReleased.get("t-sending") ?? 0, 0);

      assert.equal(h.service.peekLoadedThread("t-running"), o5.thread);
      assert.equal(h.websiteReleased.get("t-running") ?? 0, 0);

      // Even the retained cold threads must not hold document or per-thread realtime listeners.
      assert.equal(doc.count("visibilitychange"), 0);
      assert.equal(h.hintCount("dokod.thread.run.outputs.changed"), 0);

      // Once t-running finishes via same-source realtime summary (matching progress.runId), it becomes reclaimable immediately.
      h.emitHint("dokod.thread.changed", {
        threadId: "t-running",
        currentRunState: "completed",
        progress: {
          section: "done",
          state: "finished",
          runId: "run-1",
          lastActivityAt: "2026-12-13T10:01:00Z",
        },
      });
      assert.equal(h.service.peekLoadedThread("t-running"), null);
      assert.equal(h.websiteReleased.get("t-running"), 1);

      // Once t-draft's text is cleared, the next eviction sweep reclaims it cleanly.
      o1.thread.changeText("");
      const cSweep = new AbortController();
      const oSweep = await h.service.observeThread("t-filler-8", cSweep.signal);
      await oSweep.opened;
      oSweep.release();
      assert.equal(h.service.peekLoadedThread("t-draft"), null);
      assert.equal(h.websiteReleased.get("t-draft"), 1);

      // Unblock sendingPromise cleanly before disposing.
      submitGate.resolve({ id: "q-1", state: "queued" });
      await sendingPromise;
    } finally {
      h.service.dispose();
      doc.restore();
    }
  });

  it("reclaims unobserved archived Threads when clean and preserves them when holding drafts", async () => {
    const doc = installMockDocument();
    const h = createHarness({
      initialThreads: [
        makeThread("t-closed-clean", { status: "closed" }),
        makeThread("t-closed-draft", { status: "closed" }),
        makeThread("t-close-later", { status: "open" }),
      ],
    });
    try {
      // Already-closed clean thread is reclaimed immediately upon losing its observer.
      const c1 = new AbortController();
      const o1 = await h.service.observeThread("t-closed-clean", c1.signal);
      await o1.opened;
      o1.release();
      assert.equal(h.service.peekLoadedThread("t-closed-clean"), null);
      assert.equal(h.websiteReleased.get("t-closed-clean"), 1);

      // Closed thread with unsent draft is protected (closed threads still accept input to reopen).
      const c2 = new AbortController();
      const o2 = await h.service.observeThread("t-closed-draft", c2.signal);
      await o2.opened;
      o2.thread.changeText("reopen with this");
      o2.release();
      assert.equal(h.service.peekLoadedThread("t-closed-draft"), o2.thread);
      assert.equal(o2.thread.store.text, "reopen with this");
      assert.equal(h.websiteReleased.get("t-closed-draft") ?? 0, 0);
      assert.equal(doc.count("visibilitychange"), 0);

      // An unobserved preserved thread archived via closeThread() is reclaimed immediately.
      const c3 = new AbortController();
      const o3 = await h.service.observeThread("t-close-later", c3.signal);
      await o3.opened;
      o3.release();
      assert.equal(h.service.peekLoadedThread("t-close-later"), o3.thread);
      await h.service.closeThread("t-close-later");
      assert.equal(h.service.peekLoadedThread("t-close-later"), null);
      assert.equal(h.websiteReleased.get("t-close-later"), 1);
    } finally {
      h.service.dispose();
      doc.restore();
    }
  });

  it("preserves evicted active-run Threads even when directory currentRunState is unset, and immediately reclaims archived Threads once directory reports terminal run state", async () => {
    const doc = installMockDocument();
    const runsByThread = new Map([
      ["t-local-run", [{ run: { id: "run-local", state: "running" } }]],
      ["t-freeze-then-archive", [{ run: { id: "run-freeze", state: "running" } }]],
    ]);
    const h = createHarness({
      initialThreads: [
        // Intentionally omit currentRunState so only ThreadService.store.runs knows about the active run.
        makeThread("t-local-run"),
        makeThread("t-freeze-then-archive"),
      ],
      runsByThread,
    });
    await h.service.start();
    try {
      // 1. Thread with active run only in local store.runs must survive eviction + immediate sweep.
      const cLocal = new AbortController();
      const oLocal = await h.service.observeThread("t-local-run", cLocal.signal);
      await oLocal.opened;
      assert.equal(oLocal.thread.store.hasActiveRun, true);
      oLocal.release();

      for (let i = 1; i <= 7; i += 1) {
        const cf = new AbortController();
        const of = await h.service.observeThread(`t-evict-${i}`, cf.signal);
        await of.opened;
        of.release();
      }

      // Eviction cleared store.runs via pauseLive(false), yet the thread must remain protected.
      assert.equal(h.service.peekLoadedThread("t-local-run"), oLocal.thread);
      assert.equal(h.websiteReleased.get("t-local-run") ?? 0, 0);

      // A summary omitting `progress` cannot prove same-source completion for `run-local`
      // and must conservatively keep the thread protected.
      h.emitHint("dokod.thread.changed", {
        threadId: "t-local-run",
        currentRunState: "completed",
      });
      assert.equal(h.service.peekLoadedThread("t-local-run"), oLocal.thread);
      assert.equal(h.websiteReleased.get("t-local-run") ?? 0, 0);

      // Once directory receives a same-source terminal summary with matching progress.runId, it reclaims immediately.
      h.emitHint("dokod.thread.changed", {
        threadId: "t-local-run",
        currentRunState: "completed",
        progress: {
          section: "done",
          state: "finished",
          runId: "run-local",
          lastActivityAt: "2026-12-13T10:01:00Z",
        },
      });
      assert.equal(h.service.peekLoadedThread("t-local-run"), null);
      assert.equal(h.websiteReleased.get("t-local-run"), 1);

      // 2. Thread left while running (pauseLive(true) freezes store.hasActiveRun=true),
      // then completes in directory (same-source progress) and is archived via closeThread() -> must reclaim immediately.
      const cFreeze = new AbortController();
      const oFreeze = await h.service.observeThread("t-freeze-then-archive", cFreeze.signal);
      await oFreeze.opened;
      assert.equal(oFreeze.thread.store.hasActiveRun, true);
      oFreeze.release();
      assert.equal(oFreeze.thread.store.hasActiveRun, true);

      h.emitHint("dokod.thread.changed", {
        threadId: "t-freeze-then-archive",
        currentRunState: "completed",
        progress: {
          section: "done",
          state: "finished",
          runId: "run-freeze",
          lastActivityAt: "2026-12-13T10:02:00Z",
        },
      });
      await h.service.closeThread("t-freeze-then-archive");
      assert.equal(h.service.peekLoadedThread("t-freeze-then-archive"), null);
      assert.equal(h.websiteReleased.get("t-freeze-then-archive"), 1);
    } finally {
      h.service.dispose();
      doc.restore();
    }
  });

  it("detaches document visibilitychange and run.outputs.changed on pauseLive and reattaches on open", async () => {
    const doc = installMockDocument();
    const hints = new Map<string, Set<{ apply: (payload: unknown) => void; reread: () => void }>>();
    const port = {
      thread: async () => makeThread("t-obs"),
      snapshot: async () => ({
        thread: makeThread("t-obs"),
        messages: [],
        runs: [],
        interactions: [],
        changeCursor: "1",
        hasMore: false,
      }),
      changes: async () => ({ changes: [], afterCursor: "1", throughCursor: "1", hasMore: false }),
      queuedInputs: async () => ({ queuedInputs: [] }),
      demand: async () => ({ expiresAt: new Date(Date.now() + 60_000).toISOString() }),
      releaseDemand: async () => undefined,
      runOutputs: async () => ({ files: [], delivered: false }),
      composerOptions: async () => ({}),
    };
    const onRealtimeHint = (name: string, sub: { apply: (payload: unknown) => void; reread: () => void }) => {
      let set = hints.get(name);
      if (!set) {
        set = new Set();
        hints.set(name, set);
      }
      set.add(sub);
      return () => {
        set.delete(sub);
      };
    };

    const thread = new ThreadService(
      port as never,
      makeThread("t-obs") as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
      "",
      undefined,
      undefined,
      undefined,
      onRealtimeHint as never,
    );
    try {
      // Constructor must not register global listeners or realtime fan-out subscriptions.
      assert.equal(doc.count("visibilitychange"), 0);
      assert.equal(hints.get("dokod.thread.run.outputs.changed")?.size ?? 0, 0);

      await thread.open();
      assert.equal(doc.count("visibilitychange"), 1);
      assert.equal(hints.get("dokod.thread.run.outputs.changed")?.size ?? 0, 0);

      const unwatch = thread.runOutputs.watch("t-obs", "run-1");
      assert.equal(hints.get("dokod.thread.run.outputs.changed")?.size ?? 0, 1);

      // Pausing must release all global & realtime subscriptions.
      thread.pauseLive(true);
      assert.equal(doc.count("visibilitychange"), 0);
      assert.equal(hints.get("dokod.thread.run.outputs.changed")?.size ?? 0, 0);

      // Re-opening re-attaches visibilitychange and active runOutputs watch hint.
      await thread.open();
      assert.equal(doc.count("visibilitychange"), 1);
      assert.equal(hints.get("dokod.thread.run.outputs.changed")?.size ?? 0, 1);

      unwatch();
      assert.equal(hints.get("dokod.thread.run.outputs.changed")?.size ?? 0, 0);
    } finally {
      thread.dispose();
      assert.equal(doc.count("visibilitychange"), 0);
      assert.equal(hints.get("dokod.thread.run.outputs.changed")?.size ?? 0, 0);
      doc.restore();
    }
  });

  it("retires Router ThreadSettingsService on eviction, protects in-flight model saves, and rebinds prepareSend() when returning to Router", async () => {
    const doc = installMockDocument();
    const routerThread = makeThread("router-1", {
      origin: "router",
      modelSourceId: "src-1",
      model: "model-old",
      reasoningEffort: "medium",
    });
    const sideRouterThread = makeThread("router-side", {
      origin: "router",
      modelSourceId: "src-1",
      model: "model-old",
      reasoningEffort: "medium",
    });
    const fillers = Array.from({ length: 8 }, (_, i) => makeThread(`other-router-${i}`, { origin: "router" }));
    const h = createHarness({ initialThreads: [routerThread, sideRouterThread, ...fillers] });
    async function fillRouterPool() {
      for (const { id } of fillers) {
        const obs = await h.service.observeThread(id, new AbortController().signal);
        await obs.opened;
        obs.release();
      }
    }

    let firstSaveGate = deferred<Record<string, unknown>>();
    let secondSaveGate = deferred<Record<string, unknown>>();
    let updateCalls = 0;
    let createdSettingsCount = 0;
    let disposedSettingsCount = 0;

    const makeSettingsApi = () => ({
      getThread: async () => ({
        id: "router-1",
        status: "open",
        agentComputerId: "computer-1",
        workspaceComputerId: "computer-1",
        agentKey: "codex",
        modelSourceId: "src-1",
        model: "model-old",
        reasoningEffort: "medium",
      }),
      save: async (_id: string, change: { modelSourceId?: string; model?: string; reasoningEffort?: string }) => {
        updateCalls += 1;
        const gate = updateCalls === 1 ? firstSaveGate : secondSaveGate;
        const saved = await gate.promise;
        return {
          id: "router-1",
          status: "open",
          agentComputerId: "computer-1",
          workspaceComputerId: "computer-1",
          agentKey: "codex",
          modelSourceId: change.modelSourceId ?? "src-1",
          model: change.model ?? "model-new",
          reasoningEffort: change.reasoningEffort ?? "high",
          ...saved,
        };
      },
      moveExecution: async () => {
        throw new Error("unused");
      },
      listSources: async () => [],
      listModels: async () => [],
    });

    const factory = createAssistantThreadFactory({
      dokod: {} as never,
      workbench: h.service as never,
      onConfirmedRouterSettings: () => undefined,
      createSettings: (threadId, opts) => {
        createdSettingsCount += 1;
        const impl = new ThreadSettingsServiceImpl(
          threadId,
          makeSettingsApi() as never,
          opts.thread,
          opts.onConfirmed,
        );
        const rawDispose = impl.dispose.bind(impl);
        impl.dispose = () => {
          disposedSettingsCount += 1;
          rawDispose();
        };
        return impl;
      },
    });

    try {
      // 1. Open Router thread and pin it (as AssistantService.routerContexts / AssistantPage keptRouterPanes does).
      const c1 = new AbortController();
      const firstObs = await factory.observe("router-1", "rc-1", c1.signal);
      await firstObs.initialRead();
      await firstObs.settings.load();
      assert.equal(createdSettingsCount, 1);
      const releaseRouterPin = h.service.retainThread("router-1");
      firstObs.dispose();

      // Eviction within the Router pool clears the view but respects the pin.
      await fillRouterPool();
      assert.equal(h.service.peekLoadedThread("router-1"), firstObs.thread);
      assert.equal(disposedSettingsCount, 0);

      // Simulate switching back to the kept Router pane BEFORE re-observing completes:
      // adding files, changing model, typing, and clicking send immediately must all work (not dropped on a disposed instance)
      // and send() must strictly await settings.prepareSend().
      firstObs.thread.addFiles([new File(["hello"], "note.txt", { type: "text/plain" })]);
      assert.equal(firstObs.thread.store.attachments.length, 1);
      firstObs.thread.removeAttachment(firstObs.thread.store.attachments[0]!.id);
      const firstSave = firstObs.settings.applyOptimistic({
        modelSourceId: "src-1",
        model: "model-mid",
        reasoningEffort: "high",
      });
      assert.equal(firstObs.settings.hasPendingSave?.(), true);

      // Even if the retain pin is released while the model save is still in flight,
      // pending save protection keeps ThreadService & ThreadSettingsService alive until save settles.
      releaseRouterPin();
      assert.equal(h.service.peekLoadedThread("router-1"), firstObs.thread);
      assert.equal(disposedSettingsCount, 0);

      // 2. Finish the model save; next eviction sweep must reclaim BOTH ThreadService and old settings.
      firstSaveGate.resolve({ model: "model-mid" });
      await firstSave;
      await firstObs.settings.prepareSend();
      assert.equal(firstObs.settings.hasPendingSave?.(), false);

      const cEvict = new AbortController();
      const oEvict = await h.service.observeThread("t-fill-router-8", cEvict.signal);
      await oEvict.opened;
      oEvict.release();
      assert.equal(h.service.peekLoadedThread("router-1"), null);
      assert.equal(disposedSettingsCount, 1);

      // 3. Releasing the last retain pin on an already-evicted idle Router reclaims it immediately.
      const c2 = new AbortController();
      const secondObs = await factory.observe("router-1", "rc-1", c2.signal);
      await secondObs.initialRead();
      await secondObs.settings.load();
      assert.notEqual(secondObs.thread, firstObs.thread);
      assert.notEqual(secondObs.settings, firstObs.settings);
      assert.equal(createdSettingsCount, 2);

      // 4. Pick a new model and IMMEDIATELY send -> send() must wait for settings.prepareSend()!
      const secondSave = secondObs.settings.applyOptimistic({
        modelSourceId: "src-1",
        model: "model-final",
        reasoningEffort: "high",
      });
      secondObs.thread.changeText("run on updated model");
      const sending = secondObs.thread.send();
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      assert.equal(h.assistantInputs.length, 0);

      secondSaveGate.resolve({ model: "model-final" });
      await secondSave;
      await sending;
      assert.deepEqual(h.assistantInputs, [
        { routerConversationId: "rc-1", text: "run on updated model" },
      ]);

      secondObs.dispose();

      // 5. Pin a clean side Router, release observer, evict past LRU, then release pin -> immediate reclamation.
      const cSide = new AbortController();
      const sideObs = await factory.observe("router-side", "rc-side", cSide.signal);
      await sideObs.initialRead();
      const releaseSidePin = h.service.retainThread("router-side");
      sideObs.dispose();
      await fillRouterPool();
      assert.equal(h.service.peekLoadedThread("router-side"), sideObs.thread);
      assert.equal(disposedSettingsCount, 1);
      releaseSidePin();
      assert.equal(h.service.peekLoadedThread("router-side"), null);
      assert.equal(disposedSettingsCount, 2);
    } finally {
      factory.dispose();
      h.service.dispose();
      doc.restore();
    }
  });

  it("never lets a stale previous-run terminal currentRunState in the directory override a newer local active Run", async () => {
    const doc = installMockDocument();
    const initialThreads = [
      makeThread("t-run2", {
        currentRunState: "completed",
        progress: {
          section: "done",
          state: "finished",
          runId: "run-1",
          lastActivityAt: "2026-12-13T10:00:00Z",
        },
      }),
    ];
    const runsByThread = new Map([
      [
        "t-run2",
        [
          { run: { id: "run-1", state: "completed", createdAt: "2026-12-13T09:59:00Z" } },
          { run: { id: "run-2", state: "running", createdAt: "2026-12-13T10:05:00Z" } },
        ],
      ],
    ]);
    const h = createHarness({ initialThreads, runsByThread });
    await h.service.start();
    try {
      const c = new AbortController();
      const obs = await h.service.observeThread("t-run2", c.signal);
      await obs.opened;
      assert.equal(obs.thread.store.hasActiveRun, true);
      obs.release();

      // Evict past the task pool limit: directory still shows run-1 "completed",
      // which MUST NOT override local active run-2!
      for (let i = 1; i <= 7; i += 1) {
        const cf = new AbortController();
        const of = await h.service.observeThread(`t-run2-fill-${i}`, cf.signal);
        await of.opened;
        of.release();
      }
      assert.equal(h.service.peekLoadedThread("t-run2"), obs.thread);
      assert.equal(h.websiteReleased.get("t-run2") ?? 0, 0);

      // Even a late out-of-order directory summary for run-1 must NOT unlock reclamation.
      h.emitHint("dokod.thread.changed", {
        threadId: "t-run2",
        currentRunState: "completed",
        progress: {
          section: "done",
          state: "finished",
          runId: "run-1",
          lastActivityAt: "2026-12-13T10:00:00Z",
        },
      });
      assert.equal(h.service.peekLoadedThread("t-run2"), obs.thread);
      assert.equal(h.websiteReleased.get("t-run2") ?? 0, 0);

      // Even if directory progress already mentions run-2 (e.g. needs_me), a summary omitting
      // `progress` with `currentRunState: "completed"` MUST NOT splice run-2's ID with a late completed!
      h.emitHint("dokod.thread.changed", {
        threadId: "t-run2",
        progress: {
          section: "needs_me",
          state: "waiting_for_input",
          runId: "run-2",
          lastActivityAt: "2026-12-13T10:05:30Z",
        },
      });
      h.emitHint("dokod.thread.changed", {
        threadId: "t-run2",
        currentRunState: "completed",
      });
      assert.equal(h.service.peekLoadedThread("t-run2"), obs.thread);
      assert.equal(h.websiteReleased.get("t-run2") ?? 0, 0);

      // Once directory reports same-source terminal state with progress.runId for run-2, it reclaims immediately.
      h.emitHint("dokod.thread.changed", {
        threadId: "t-run2",
        currentRunState: "completed",
        progress: {
          section: "done",
          state: "finished",
          runId: "run-2",
          lastActivityAt: "2026-12-13T10:06:00Z",
        },
      });
      assert.equal(h.service.peekLoadedThread("t-run2"), null);
      assert.equal(h.websiteReleased.get("t-run2"), 1);

      // Verify threadRunStateRevisions is bounded strictly to loaded threads and cleaned up on reclaim/delete.
      const revisions = (h.service as unknown as { threadRunStateRevisions: Map<string, unknown> })
        .threadRunStateRevisions;
      assert.equal(revisions.has("t-run2"), false);
      // Hints for unloaded directory threads must never accumulate entries in threadRunStateRevisions.
      h.emitHint("dokod.thread.changed", {
        threadId: "t-run2-fill-1",
        currentRunState: "completed",
        progress: {
          section: "done",
          state: "finished",
          runId: "run-unloaded",
          lastActivityAt: "2026-12-13T10:07:00Z",
        },
      });
      assert.equal(revisions.has("t-run2-fill-1"), false);
      // Deleting a loaded thread must also clear its threadRunStateRevisions entry.
      h.emitHint("dokod.thread.changed", {
        threadId: "t-run2-fill-7",
        currentRunState: "completed",
        progress: {
          section: "done",
          state: "finished",
          runId: "run-7",
          lastActivityAt: "2026-12-13T10:08:00Z",
        },
      });
      assert.equal(revisions.has("t-run2-fill-7"), true);
      h.emitHint("dokod.thread.changed", {
        threadId: "t-run2-fill-7",
        threadState: { status: "deleted" },
      });
      assert.equal(revisions.has("t-run2-fill-7"), false);
    } finally {
      h.service.dispose();
      doc.restore();
    }
  });

  it("stops renewing a live tile once the sign-in is refused and resumes it when the page returns", async (t) => {
    const h = createHarness({ initialThreads: [makeThread("t-tile-expired")] });
    const settle = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
    let demands = 0;
    let signedIn = true;
    h.port.demand = async () => {
      demands += 1;
      if (!signedIn) throw new DokodServerError("signed out", 401, "UNAUTHENTICATED");
      return { expiresAt: new Date(Date.now() + 60_000).toISOString() };
    };
    const observation = new AbortController();
    t.mock.timers.enable({ apis: ["setTimeout"] });
    try {
      await h.service.start();
      h.service.subscribeThreadLive(
        "t-tile-expired", { onSnapshot() {}, onChanges() {}, onError() {} }, observation.signal);
      await settle();
      assert.equal(demands, 1);

      signedIn = false;
      t.mock.timers.tick(45_000);
      await settle();
      for (let i = 0; i < 6; i += 1) {
        t.mock.timers.tick(40_000);
        await settle();
      }
      assert.equal(demands, 2);
      assert.equal(h.service.store.signedOut, true);

      signedIn = true;
      h.emitForeground(false);
      h.emitForeground(true);
      t.mock.timers.tick(60_000);
      await settle();
      assert.ok(demands >= 3);
      assert.equal(h.service.store.signedOut, false);
    } finally {
      observation.abort();
      h.service.dispose();
    }
  });

  it("renews a ten-minute live tile every four minutes and releases it when the app closes", async (t) => {
    const h = createHarness({ initialThreads: [makeThread("t-tile-renewal")] });
    const settle = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
    let demands = 0;
    const released: string[] = [];
    h.port.releaseDemand = async (id: string) => { released.push(id); };
    h.port.demand = async () => {
      demands += 1;
      return { expiresAt: new Date(Date.now() + 600_000).toISOString() };
    };
    const observation = new AbortController();
    t.mock.timers.enable({ apis: ["setTimeout"] });
    try {
      await h.service.start();
      h.service.subscribeThreadLive(
        "t-tile-renewal", { onSnapshot() {}, onChanges() {}, onError() {} }, observation.signal);
      await settle();
      for (let minute = 1; minute <= 12; minute += 1) {
        t.mock.timers.tick(60_000);
        await settle();
      }
      assert.equal(demands, 4);
      h.service.dispose();
      assert.deepEqual(released, ["t-tile-renewal"]);
    } finally {
      observation.abort();
      h.service.dispose();
    }
  });

  it("avoids double-recovering liveTileSubscribers when initial ready also triggers SDK-wide recovery", async () => {
    // Case 1: Retried/slow initial ready emits onState("ready") followed by onRecovery(undefined).
    const retried = createHarness({
      initialThreads: [makeThread("t-tile-1")],
      realtimeInitialReady: false,
    });
    await retried.service.start();
    const ac1 = new AbortController();
    const unsub1 = retried.service.subscribeThreadLive(
      "t-tile-1",
      {
        onSnapshot() {},
        onChanges() {},
        onError() {},
      },
      ac1.signal,
    );
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    const demandsBefore = retried.demandCalls();
    const snapshotsBefore = retried.snapshotCalls();

    retried.emitReady(true);
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
    assert.equal(retried.demandCalls(), demandsBefore + 1);
    assert.equal(retried.snapshotCalls(), snapshotsBefore + 1);
    unsub1();
    retried.service.dispose();

    // Case 2: Clean fast initial ready (no SDK-wide onRecovery) still recovers live tiles once via microtask.
    const clean = createHarness({
      initialThreads: [makeThread("t-tile-2")],
      realtimeInitialReady: false,
    });
    await clean.service.start();
    const ac2 = new AbortController();
    const unsub2 = clean.service.subscribeThreadLive(
      "t-tile-2",
      {
        onSnapshot() {},
        onChanges() {},
        onError() {},
      },
      ac2.signal,
    );
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    const cleanDemandsBefore = clean.demandCalls();
    const cleanSnapshotsBefore = clean.snapshotCalls();

    clean.emitReady(false);
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
    assert.equal(clean.demandCalls(), cleanDemandsBefore + 1);
    assert.equal(clean.snapshotCalls(), cleanSnapshotsBefore + 1);
    unsub2();
    clean.service.dispose();
  });

  it("keeps hasProgress:false and defers reclamation during in-flight optimistic archive", async () => {
    const doc = installMockDocument();
    let closeGate = deferred<ReturnType<typeof makeThread>>();
    const initial = makeThread("t-opt-arch", {
      currentRunState: "running",
      progress: {
        section: "needs_me",
        state: "waiting",
        runId: "run-2",
        lastActivityAt: "2026-12-13T10:05:00Z",
      },
    });
    const fillers = Array.from({ length: 7 }, (_, i) => makeThread(`t-opt-fill-${i + 1}`));
    const h = createHarness({
      initialThreads: [initial, ...fillers],
      runsByThread: new Map([
        [
          "t-opt-arch",
          [
            { run: { id: "run-1", state: "completed", createdAt: "2026-12-13T09:50:00Z" } },
            { run: { id: "run-2", state: "running", createdAt: "2026-12-13T10:04:00Z" } },
          ],
        ],
      ]),
      closeThread: () => closeGate.promise,
    });
    await h.service.start();

    try {
      const obs = await h.service.observeThread("t-opt-arch", new AbortController().signal);
      await obs.opened;
      obs.release();

      // Directory sends a terminal currentRunState without progress: must record hasProgress:false
      // while the thread record still carries stale progress from earlier.
      h.emitHint("dokod.thread.changed", {
        threadId: "t-opt-arch",
        currentRunState: "completed",
      });

      // Evict t-opt-arch via LRU: must remain protected because progress was omitted.
      for (let i = 1; i <= 7; i += 1) {
        const f = await h.service.observeThread(`t-opt-fill-${i}`, new AbortController().signal);
        await f.opened;
        f.release();
      }
      const revisions = (
        h.service as unknown as {
          threadRunStateRevisions: Map<string, { revision: number; hasProgress: boolean }>;
        }
      ).threadRunStateRevisions;
      assert.equal(h.service.peekLoadedThread("t-opt-arch"), obs.thread);
      assert.equal(revisions.get("t-opt-arch")?.hasProgress, false);

      // Start optimistic archive: while in flight, must NOT re-label hasProgress:true
      // from stale known.progress and must NOT prematurely reclaim the active-run thread.
      const failingClose = h.service.closeThread("t-opt-arch");
      assert.equal(revisions.get("t-opt-arch")?.hasProgress, false);
      assert.equal(h.service.peekLoadedThread("t-opt-arch"), obs.thread);
      assert.equal(h.websiteReleased.get("t-opt-arch") ?? 0, 0);

      // Even an unrelated sweep while optimistic archive is in flight must not reclaim it.
      h.emitHint("dokod.thread.changed", {
        threadId: "t-opt-fill-1",
        currentRunState: "completed",
      });
      assert.equal(h.service.peekLoadedThread("t-opt-arch"), obs.thread);

      // Rollback on archive failure must also keep hasProgress:false and preserve the instance.
      closeGate.reject(new Error("archive failed"));
      await assert.rejects(failingClose, /archive failed/);
      assert.equal(revisions.get("t-opt-arch")?.hasProgress, false);
      assert.equal(h.service.peekLoadedThread("t-opt-arch"), obs.thread);
      assert.equal(h.websiteReleased.get("t-opt-arch") ?? 0, 0);

      // Second archive confirms with authoritative same-source progress for run-2 -> reclaims immediately.
      closeGate = deferred<ReturnType<typeof makeThread>>();
      const confirmedClose = h.service.closeThread("t-opt-arch");
      assert.equal(h.service.peekLoadedThread("t-opt-arch"), obs.thread);
      closeGate.resolve(
        makeThread("t-opt-arch", {
          status: "closed",
          currentRunState: "completed",
          progress: {
            section: "done",
            state: "finished",
            runId: "run-2",
            lastActivityAt: "2026-12-13T10:06:00Z",
          },
        }),
      );
      await confirmedClose;
      assert.equal(h.service.peekLoadedThread("t-opt-arch"), null);
      assert.equal(h.websiteReleased.get("t-opt-arch"), 1);
      assert.equal(revisions.has("t-opt-arch"), false);
    } finally {
      h.service.dispose();
      doc.restore();
    }
  });

  it("ignores pending directory and cache reads from a different doko filter", async () => {
    const doc = installMockDocument();
    const cacheKey = "acc-filter:taskProgress:default";
    const snapshot = {
      threads: [makeThread("old")],
      counts: { active: 3, working: 3, needsMe: 0, completed: 4, done: 4, pinned: 0 },
    };
    localCacheStub.cacheReads.set(cacheKey, snapshot);
    const h = createHarness({ accountId: "acc-filter" });
    try {
      const directory = deferred<Awaited<ReturnType<typeof h.port.directory>>>();
      h.port.directory = () => directory.promise;
      const pending = h.service.refreshThreads();
      h.view.store.showRouterThreads = true;
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(h.service.taskProgress.store.counts.active, undefined);
      directory.resolve({ ...snapshot, olderActiveCursor: "", olderCompletedCursor: "", olderPinnedCursor: "" });
      await pending;
      assert.equal(h.service.taskProgress.store.counts.active, undefined);
      assert.equal(h.service.store.threadsById.old, undefined);
    } finally {
      localCacheStub.cacheReads.delete(cacheKey);
      h.service.dispose();
      doc.restore();
    }
  });

  for (const first of ["directory", "counts"]) {
    it(`keeps the hidden reconnect read and reloads on reveal when an older directory overlaps (${first} first)`, async () => {
      const doc = installMockDocument();
      const h = createHarness();
      try {
        await h.service.start();
        await h.service.refreshThreads();
        h.service.taskProgress.activate();
        const older = deferred<Awaited<ReturnType<typeof h.port.directory>>>();
        const newer = deferred<Awaited<ReturnType<typeof h.port.progressCounts>>>();
        const directory = h.port.directory;
        const totals = { working: 4, active: 5, completed: 36, needsMe: 1, done: 36, pinned: 0 };
        const oldSnapshot = { ...await directory(), counts: { ...totals, working: 1, active: 1, completed: 1, needsMe: 0, done: 1 } };
        h.port.directory = () => older.promise;
        const pending = h.service.refreshThreads();
        h.service.taskProgress.setListVisible(false);
        h.port.progressCounts = () => newer.promise;
        h.rereadHint("dokod.thread.changed");
        if (first === "counts") {
          newer.resolve(totals);
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
        older.resolve(oldSnapshot);
        await pending;
        if (first === "directory") newer.resolve(totals);
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(h.service.taskProgress.store.counts.active, 5);
        assert.equal(h.service.taskProgress.store.counts.completed, 36);
        const before = h.threadsCalls();
        h.port.directory = directory;
        h.service.taskProgress.setListVisible(true);
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(h.threadsCalls(), before + 1);
      } finally {
        h.service.dispose();
        doc.restore();
      }
    });
  }

  it("defers background taskProgress list reloads on dokod.thread.changed reread, refreshes counts only off-home, flushes on return, and deduplicates concurrent refreshThreads", async () => {
    const doc = installMockDocument();
    const h = createHarness({ initialThreads: [makeThread("t-1")] });
    try {
      await h.service.start();
      h.service.taskProgress.activate();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));

      h.service.navigate("computers");
      const dirBefore = h.threadsCalls();
      const countsBefore = h.progressCountsCalls();
      h.rereadHint("dokod.thread.changed");
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      assert.equal(
        h.threadsCalls(),
        dirBefore,
        "off-home reread must not reload full directory in the background",
      );
      assert.ok(
        h.progressCountsCalls() > countsBefore,
        "off-home reread refreshes lightweight Tasks counts",
      );

      // Returning to Home flushes the deferred directory recovery cleanly.
      h.service.navigate("home");
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      assert.ok(
        h.threadsCalls() > dirBefore,
        "returning to Home flushes deferred directory recovery",
      );

      const gate = deferred<{
        threads: ReturnType<typeof makeThread>[];
        olderActiveCursor: string;
        olderCompletedCursor: string;
        olderPinnedCursor: string;
        counts: { needsMe: number; working: number; done: number; pinned: number };
      }>();
      let calls = 0;
      h.port.directory = async () => {
        calls += 1;
        return await gate.promise;
      };
      h.rereadHint("dokod.thread.changed");
      h.rereadHint("dokod.workspace.git_summary.changed");
      h.rereadHint("dokod.task.pull_requests.changed");
      await Promise.resolve();
      assert.equal(calls, 1, "concurrent reconnect rereads share one directory() request");
      gate.resolve({
        threads: [...h.threadMap.values()],
        olderActiveCursor: "",
        olderCompletedCursor: "",
        olderPinnedCursor: "",
        counts: { needsMe: 0, working: 0, done: 0, pinned: 0 },
      });
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    } finally {
      h.service.dispose();
      doc.restore();
    }
  });

  describe("Home deferred directory flush", () => {
    const afterFlushWindow = () => new Promise<void>((resolve) => setTimeout(resolve, 320));

    it("does not read the Tasks directory again when the Tasks panel loaded it while the flush waited", async () => {
      const doc = installMockDocument();
      const h = createHarness({ initialThreads: [makeThread("t-1")] });
      try {
        await h.service.start();
        h.service.taskProgress.activate();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        assert.equal(h.threadsCalls(), 1, "the Tasks panel reads the directory first");

        await afterFlushWindow();

        assert.equal(h.threadsCalls(), 1, "the flush must not read the directory a second time");
        assert.deepEqual(Object.keys(h.service.store.threadsById), ["t-1"]);
      } finally {
        h.service.dispose();
        doc.restore();
      }
    });

    it("retries the directory read when the Tasks panel's first read failed", async () => {
      const doc = installMockDocument();
      const h = createHarness({ initialThreads: [makeThread("t-1")] });
      const directory = h.port.directory;
      let attempts = 0;
      h.port.directory = async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("directory unavailable");
        return directory();
      };
      try {
        await h.service.start();
        h.service.taskProgress.activate();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        assert.equal(attempts, 1, "the Tasks panel's read failed");

        await afterFlushWindow();

        assert.equal(attempts, 2, "the flush retries because no read has succeeded");
      } finally {
        h.service.dispose();
        doc.restore();
      }
    });

    it("skips /v1/threads/directory on non-Home surfaces, cancels deferred flush when leaving Home, and loads on return to Home", async () => {
      const doc = installMockDocument();
      const offHome = createHarness({ initialThreads: [makeThread("t-1")], initialSurface: "assets" });
      const leavingHome = createHarness({ initialThreads: [makeThread("t-2")], initialSurface: "home" });
      try {
        await offHome.service.start();
        await afterFlushWindow();
        assert.equal(offHome.threadsCalls(), 0, "non-Home boot must not pull /v1/threads/directory");

        offHome.service.navigate("home");
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        assert.equal(offHome.threadsCalls(), 0, "entering Home defers /v1/threads/directory past first paint");
        await afterFlushWindow();
        assert.equal(offHome.threadsCalls(), 1, "entering Home hydrates /v1/threads/directory after defer window");

        // Cancelling a pending reread when leaving Home preserves staleOnReconnect.directory so returning reloads.
        await offHome.service.refresh();
        offHome.service.navigate("assets");
        await afterFlushWindow();
        assert.equal(offHome.threadsCalls(), 1, "leaving Home before flush window cancels deferred reread");
        offHome.service.navigate("home");
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        assert.equal(offHome.threadsCalls(), 2, "returning to Home replays cancelled directory reread");

        await leavingHome.service.start();
        leavingHome.service.navigate("assets");
        await afterFlushWindow();
        assert.equal(leavingHome.threadsCalls(), 0, "leaving Home before flush window cancels deferred directory load");
      } finally {
        offHome.service.dispose();
        leavingHome.service.dispose();
        doc.restore();
      }
    });
  });

  it("reconnects on browser online and unhealthy/stale foreground return, never on healthy ready sockets after long hidden periods", async () => {
    const doc = installMockDocument();
    const h = createHarness({ initialThreads: [makeThread("t-live")] });
    const origDateNow = Date.now;
    let fakeNow = origDateNow();
    Date.now = () => fakeNow;
    try {
      await h.service.start();
      const reconnectsBefore = h.reconnectCalls();

      h.emitOnline();
      assert.equal(h.reconnectCalls(), reconnectsBefore + 1);

      // Returning after >10s hidden while the socket is ready & healthy must NOT force a reconnect.
      h.realtime.isReady = true;
      h.realtime.healthy = true;
      h.emitForeground(true);
      h.emitForeground(false);
      fakeNow += 30_000;
      h.emitForeground(true);
      assert.equal(h.reconnectCalls(), reconnectsBefore + 1);

      // Returning from background while socket is ready but stale (no heartbeats/frames) triggers one reconnect.
      h.realtime.isReady = true;
      h.realtime.healthy = false;
      h.emitForeground(false);
      fakeNow += 120_000;
      h.emitForeground(true);
      assert.equal(h.reconnectCalls(), reconnectsBefore + 2);

      // Returning from background while socket is not ready triggers one reconnect; follow-up focus does not duplicate it.
      h.realtime.isReady = false;
      h.realtime.healthy = false;
      h.emitForeground(false);
      h.emitForeground(true);
      h.emitForeground(true);
      assert.equal(h.reconnectCalls(), reconnectsBefore + 3);
    } finally {
      Date.now = origDateNow;
      h.service.dispose();
      doc.restore();
    }
  });

  it("calibrates directory threads on healthy-WS foreground recovery for visible Tasks and defers calibration until hidden Tasks returns", async () => {
    const doc = installMockDocument();
    const keepThread = makeThread("t-keep");
    const deletedVisibleThread = makeThread("t-del-visible");
    const deletedHiddenThread = makeThread("t-del-hidden");
    const h = createHarness({
      initialThreads: [keepThread, deletedVisibleThread, deletedHiddenThread],
    });
    let serverDirectory = [keepThread, deletedVisibleThread, deletedHiddenThread];
    let directoryReads = 0;
    h.port.directory = async () => {
      directoryReads += 1;
      return {
        threads: serverDirectory.map((item) => ({
          ...item,
          progress: {
            section: "working" as const,
            state: "working" as const,
            runId: "r-1",
            lastActivityAt: "2026-12-14T10:00:00Z",
          },
        })),
        olderActiveCursor: "",
        olderCompletedCursor: "",
        olderPinnedCursor: "",
        counts: { needsMe: 0, working: serverDirectory.length, done: 0, pinned: 0 },
      };
    };
    const origDateNow = Date.now;
    let fakeNow = 3_000_000;
    Date.now = () => fakeNow;
    try {
      await h.service.start();
      await new Promise((resolve) => setTimeout(resolve, 280));
      h.service.taskProgress.activate();
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(Boolean(h.service.store.threadsById["t-del-visible"]), true);

      h.realtime.isReady = true;
      h.realtime.healthy = true;
      h.emitForeground(true);

      // 1. Visible Tasks list: 30s healthy return calibrates directory & prunes deleted thread from threadsById.
      serverDirectory = [keepThread, deletedHiddenThread];
      const readsBeforeVisible = directoryReads;
      h.emitForeground(false);
      fakeNow += 30_000;
      h.emitForeground(true);
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(directoryReads, readsBeforeVisible + 1);
      assert.equal(
        Boolean(h.service.store.threadsById["t-del-visible"]),
        false,
        "deleted thread must be pruned from workbench.store.threadsById on healthy foreground recovery",
      );

      // 2. Hidden Tasks list (e.g. Inbox tab): 30s healthy return does NOT fetch directory immediately,
      // but marks directory stale and calibrates once when switching back to Tasks.
      h.service.taskProgress.setListVisible(false);
      serverDirectory = [keepThread];
      const readsBeforeHidden = directoryReads;
      h.emitForeground(false);
      fakeNow += 30_000;
      h.emitForeground(true);
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(directoryReads, readsBeforeHidden);
      assert.equal(Boolean(h.service.store.threadsById["t-del-hidden"]), true);

      h.service.taskProgress.setListVisible(true);
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(directoryReads, readsBeforeHidden + 1);
      assert.equal(
        Boolean(h.service.store.threadsById["t-del-hidden"]),
        false,
        "deferred directory calibration runs when Tasks list returns to view",
      );
    } finally {
      Date.now = origDateNow;
      h.service.dispose();
      doc.restore();
    }
  });

  it("queues a follow-up directory refresh when healthy-WS foreground recovery or reconnect reread encounters an in-flight directory() request", async () => {
    const doc = installMockDocument();
    const keepThread = makeThread("t-inflight-keep", {
      progress: {
        section: "working",
        state: "working",
        runId: "r-keep",
        lastActivityAt: "2026-12-14T10:00:00Z",
      },
    });
    const deletedThread = makeThread("t-inflight-del", {
      progress: {
        section: "working",
        state: "working",
        runId: "r-del",
        lastActivityAt: "2026-12-14T10:01:00Z",
      },
    });
    const newlyAddedThread = makeThread("t-inflight-new", {
      progress: {
        section: "working",
        state: "working",
        runId: "r-new",
        lastActivityAt: "2026-12-14T10:05:00Z",
      },
    });
    const makeDirectorySnap = (threads: ReturnType<typeof makeThread>[]) => ({
      threads,
      olderActiveCursor: "",
      olderCompletedCursor: "",
      olderPinnedCursor: "",
      counts: { needsMe: 0, working: threads.length, done: 0, pinned: 0 },
    });
    const h = createHarness({
      initialThreads: [keepThread, deletedThread],
    });
    let serverDirectory = [keepThread, deletedThread];
    let preHideGate: ReturnType<typeof deferred<ReturnType<typeof makeDirectorySnap>>> | null = null;
    let directoryCalls = 0;
    h.port.directory = async () => {
      directoryCalls += 1;
      if (preHideGate) {
        const gate = preHideGate;
        preHideGate = null;
        return await gate.promise;
      }
      return makeDirectorySnap([...serverDirectory]);
    };
    const origDateNow = Date.now;
    let fakeNow = 4_000_000;
    Date.now = () => fakeNow;
    try {
      await h.service.start();
      await new Promise((resolve) => setTimeout(resolve, 280));
      h.service.taskProgress.activate();
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(Boolean(h.service.store.threadsById["t-inflight-del"]), true);

      h.realtime.isReady = true;
      h.realtime.healthy = true;
      h.emitForeground(true);

      // Start an in-flight refreshThreads() BEFORE hiding.
      const savedPreHideGate = deferred<ReturnType<typeof makeDirectorySnap>>();
      preHideGate = savedPreHideGate;
      const callsBefore = directoryCalls;
      const staleRefresh = h.service.refreshThreads({ silent: true });
      assert.equal(directoryCalls, callsBefore + 1);

      // Hide for 30s; server deletes `t-inflight-del` and adds `t-inflight-new`; return on healthy WS.
      h.emitForeground(false);
      serverDirectory = [newlyAddedThread, keepThread];
      fakeNow += 30_000;
      h.emitForeground(true);
      await new Promise((resolve) => setTimeout(resolve, 10));

      // Pre-hide request resolves with stale snapshot; queued follow-up refresh runs once and converges state.
      savedPreHideGate.resolve(makeDirectorySnap([keepThread, deletedThread]));
      await staleRefresh;
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(
        directoryCalls,
        callsBefore + 2,
        "foreground recovery must queue a follow-up directory refresh after pre-hide in-flight completes",
      );
      assert.equal(Boolean(h.service.store.threadsById["t-inflight-del"]), false);
      assert.equal(Boolean(h.service.store.threadsById["t-inflight-new"]), true);
      assert.equal(
        h.service.taskProgress.store.sections.active.ids.includes("t-inflight-del"),
        false,
      );
      assert.equal(
        h.service.taskProgress.store.sections.active.ids.includes("t-inflight-new"),
        true,
      );

      // Explicit deletion via hint during an in-flight directory() must never be resurrected when the older request resolves.
      const raceGate = deferred<ReturnType<typeof makeDirectorySnap>>();
      preHideGate = raceGate;
      const inFlightDelete = h.service.refreshThreads({ silent: true });
      h.emitHint("dokod.thread.changed", {
        threadId: "t-inflight-new",
        version: "99",
        threadState: { id: "t-inflight-new", status: "deleted" },
      });
      assert.equal(Boolean(h.service.store.threadsById["t-inflight-new"]), false);
      raceGate.resolve(makeDirectorySnap([newlyAddedThread, keepThread]));
      await inFlightDelete;
      assert.equal(
        Boolean(h.service.store.threadsById["t-inflight-new"]),
        false,
        "in-flight directory snapshot must not resurrect a Thread deleted while it was in flight",
      );
    } finally {
      Date.now = origDateNow;
      h.service.dispose();
      doc.restore();
    }
  });

  for (const olderCompletedCursor of ["", "older"]) {
    it(`keeps Tasks that finished or arrived while an older directory read was in flight (${olderCompletedCursor ? "more pages" : "one page"})`, async () => {
      const doc = installMockDocument();
      const progress = (section: string, runId: string) => ({
        section,
        state: section === "working" ? "working" : "finished",
        runId,
        lastActivityAt: "2026-12-14T10:00:00Z",
      });
      const running = makeThread("t-finishing", { version: "1", progress: progress("working", "r-1") });
      const old = makeThread("t-old", { version: "1", progress: progress("done", "r-old") });
      const snap = (threads: ReturnType<typeof makeThread>[]) => ({
        threads,
        olderActiveCursor: "",
        olderCompletedCursor,
        olderPinnedCursor: "",
        counts: { needsMe: 0, working: 0, done: threads.length, pinned: 0 },
      });
      const h = createHarness({ initialThreads: [running, old] });
      try {
        await h.service.start();
        await new Promise((resolve) => setTimeout(resolve, 280));
        h.service.taskProgress.activate();
        await new Promise((resolve) => setTimeout(resolve, 10));
        const gate = deferred<ReturnType<typeof snap>>();
        h.port.directory = async () => gate.promise;
        h.port.thread = async (id: string) =>
          makeThread(id, { version: "2", progress: progress("done", "r-1") });
        const read = h.service.refreshThreads({ silent: true });
        h.emitHint("dokod.thread.changed", {
          threadId: "t-finishing",
          version: "2",
          currentRunState: "completed",
          progress: progress("done", "r-1"),
        });
        h.emitHint("dokod.thread.changed", { threadId: "t-arrived", version: "2" });
        await new Promise((resolve) => setTimeout(resolve, 10));
        // The groups were read before and after the Task moved, so neither lists it.
        gate.resolve(snap([old]));
        await read;
        await new Promise((resolve) => setTimeout(resolve, 10));
        for (const id of ["t-finishing", "t-arrived"]) {
          assert.equal(h.service.store.threadsById[id]?.agentKey, "codex", id);
          assert.equal(h.service.taskProgress.store.sections.completed.ids.includes(id), true, id);
        }

        h.port.directory = async () => ({ ...snap([old]), olderCompletedCursor: "" });
        await h.service.refreshThreads({ silent: true });
        await new Promise((resolve) => setTimeout(resolve, 10));
        assert.deepEqual(Object.keys(h.service.store.threadsById), ["t-old"], "a later read decides again");
      } finally {
        h.service.dispose();
        doc.restore();
      }
    });
  }

  it("reads an unknown pushed Task once more after a transient failure and applies what was pushed meanwhile", async () => {
    const h = createHarness();
    try {
      await h.service.start();
      let reads = 0;
      h.port.thread = async (id: string) => {
        reads += 1;
        if (reads === 1) throw new DokodServerError("busy", 200, "UNAVAILABLE");
        return makeThread(id, { version: "2" });
      };
      h.emitHint("dokod.thread.changed", { threadId: "t-new", version: "1" });
      h.emitHint("dokod.thread.changed", {
        threadId: "t-new",
        version: "3",
        threadState: { id: "t-new", title: "Renamed" },
      });
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      assert.equal(reads, 2);
      assert.equal(h.service.store.threadsById["t-new"]?.title, "Renamed");
    } finally {
      h.service.dispose();
    }
  });

  it("does not bring back a Task deleted while its first read was in flight", async () => {
    const thread = makeThread("t-deleted", { version: "1" });
    const h = createHarness();
    try {
      await h.service.start();
      const gate = deferred<ReturnType<typeof makeThread>>();
      h.port.thread = async () => gate.promise;
      h.emitHint("dokod.thread.changed", { threadId: "t-deleted", version: "1" });
      // The directory lists the Task before its deletion is pushed.
      h.port.directory = async () => ({
        threads: [thread],
        olderActiveCursor: "",
        olderCompletedCursor: "",
        olderPinnedCursor: "",
        counts: { needsMe: 0, working: 0, done: 0, pinned: 0 },
      });
      await h.service.refreshThreads({ silent: true });
      assert.equal(Boolean(h.service.store.threadsById["t-deleted"]), true);
      h.emitHint("dokod.thread.changed", {
        threadId: "t-deleted",
        version: "2",
        threadState: { id: "t-deleted", status: "deleted" },
      });
      gate.resolve(thread);
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(h.service.store.threadsById["t-deleted"], undefined);
    } finally {
      h.service.dispose();
    }
  });

  describe("coming back to the page", () => {
    async function openPage(
      t: TestContext,
      options: { surface?: "home" | "computers"; computers?: { computerId: string }[] } = {},
    ) {
      const doc = installMockDocument();
      const h = createHarness({
        initialSurface: options.surface,
        computers: options.computers,
      });
      let directoryReads = 0;
      h.port.directory = async () => {
        directoryReads += 1;
        return {
          threads: [],
          olderActiveCursor: "",
          olderCompletedCursor: "",
          olderPinnedCursor: "",
          counts: { needsMe: 0, working: 0, done: 0, pinned: 0 },
        };
      };
      const settle = async () => {
        for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
      };
      t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 10_000_000 });
      t.after(() => {
        h.service.dispose();
        doc.restore();
      });
      await h.service.start();
      h.service.taskProgress.activate();
      h.emitReady(false);
      const pass = async (ms: number) => {
        t.mock.timers.tick(ms);
        await settle();
      };
      await settle();
      await pass(60_000);
      const base = directoryReads;
      return { h, pass, settle, reads: () => directoryReads - base };
    }

    it("rereads on focus at most once in 30 seconds, and always once after the last focus", async (t) => {
      const page = await openPage(t);
      page.h.emitForeground(true);
      await page.settle();
      assert.equal(page.reads(), 1, "the first focus catches up at once");

      for (let focus = 0; focus < 3; focus += 1) {
        await page.pass(5_000);
        page.h.emitForeground(true);
      }
      await page.settle();
      assert.equal(page.reads(), 1);

      await page.pass(14_999);
      assert.equal(page.reads(), 1);
      await page.pass(1);
      assert.equal(page.reads(), 2, "a push lost before the last focus is caught up when the interval ends");
      await page.pass(60_000);
      assert.equal(page.reads(), 2);
    });

    it("rereads for a return from hidden without waiting for the focus interval", async (t) => {
      const page = await openPage(t);
      page.h.emitForeground(true);
      await page.settle();
      await page.pass(2_000);
      page.h.emitForeground(true);
      await page.pass(4_000);
      page.h.emitForeground(false);
      page.h.emitForeground(true);
      await page.settle();
      assert.equal(page.reads(), 2);
    });

    async function wakeToReconnect(page: Awaited<ReturnType<typeof openPage>>) {
      page.h.emitForeground(false);
      await page.pass(600_000);
      page.h.realtime.isReady = false;
      page.h.realtime.isConnecting = true;
      page.h.emitForeground(true);
      page.h.emitForeground(true);
      await page.pass(500);
      page.h.realtime.isConnecting = false;
      page.h.emitReady(true);
    }

    /** The SDK's staggered reread after a reconnect. */
    async function rereadHints(page: Awaited<ReturnType<typeof openPage>>) {
      await page.pass(150);
      for (const hint of ["dokod.thread.changed", "dokod.workspace.git_summary.changed", "dokod.task.pull_requests.changed"])
        page.h.rereadHint(hint);
      await page.pass(250);
      page.h.rereadHint("dokod.computer.changed");
    }

    it("leaves the reread to a reconnect in progress", async (t) => {
      const page = await openPage(t);
      await wakeToReconnect(page);
      await rereadHints(page);
      await page.pass(60_000);
      assert.equal(page.reads(), 1);
    });

    for (const pending of [false, true]) {
      it(`keeps a focus that comes while a reconnect is being reread${pending ? ", with a recovery pending" : ""}`, async (t) => {
        const page = await openPage(t);
        if (pending) await wakeToReconnect(page);
        else page.h.emitReady(true);
        await page.pass(150);
        page.h.rereadHint("dokod.thread.changed");
        await page.pass(100);
        assert.equal(page.reads(), 1);
        page.h.emitForeground(true);
        await page.pass(150);
        page.h.rereadHint("dokod.computer.changed");
        await page.pass(30_000);
        assert.equal(page.reads(), 2, "a push lost after the directory was reread is caught up");
      });
    }

    it("rereads within seconds while the connection keeps flapping", async (t) => {
      const page = await openPage(t);
      await wakeToReconnect(page);
      for (let flap = 0; flap < 6; flap += 1) {
        await page.pass(300);
        page.h.realtime.isReady = false;
        page.h.emitState("disconnected");
        await page.pass(300);
        page.h.emitReady(false);
      }
      assert.equal(page.reads(), 1);
    });

    it("rereads on its own when the connection stays down", async (t) => {
      const page = await openPage(t);
      page.h.emitForeground(false);
      await page.pass(600_000);
      page.h.realtime.isReady = false;
      page.h.realtime.isConnecting = true;
      page.h.emitForeground(true);
      await page.pass(1_999);
      assert.equal(page.reads(), 0);
      await page.pass(1);
      assert.equal(page.reads(), 1);
    });

  });

  it("routes pushed PushedChangesPages to ThreadService (including empty pages) and flattens changes to subscribeThreadLive", async () => {
    const doc = installMockDocument();
    const h = createHarness({ initialThreads: [makeThread("t-route")] });
    let changesCalls = 0;
    h.port.changes = async (_id: string, after: string) => {
      changesCalls += 1;
      return { changes: [], afterCursor: after, throughCursor: after, hasMore: false };
    };
    try {
      await h.service.start();
      const ac = new AbortController();
      const obs = await h.service.observeThread("t-route", ac.signal);
      await obs.opened;
      const callsBefore = changesCalls;

      const liveReceived: unknown[][] = [];
      const stopLive = h.service.subscribeThreadLive(
        "t-route",
        {
          onSnapshot() {},
          onChanges(changes) {
            liveReceived.push([...changes]);
          },
          onError() {},
        },
        ac.signal,
      );

      // Empty pushed page advances ThreadService cursor (1 -> 2) without waking subscribeThreadLive.
      h.emitPages([
        {
          threadId: "t-route",
          afterCursor: "1",
          throughCursor: "2",
          hasMore: false,
          changes: [],
        },
      ]);
      assert.equal(liveReceived.length, 0);

      // Follow-up page (2 -> 3) applies cleanly to ThreadService (proving cursor advanced to 2)
      // and delivers flattened changes to subscribeThreadLive.
      const msg = {
        id: "m-routed",
        threadId: "t-route",
        runId: "r-1",
        ordinal: "1",
        version: "1",
        role: "user",
        kind: "text",
        status: "completed",
        input: { inputId: "in-1", text: "routed" },
        textBody: { text: "routed" },
      };
      h.emitPages([
        {
          threadId: "t-route",
          afterCursor: "2",
          throughCursor: "3",
          hasMore: false,
          changes: [{ threadId: "t-route", cursor: "3", kind: "message", message: msg }],
        },
      ]);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      assert.equal(changesCalls, callsBefore);
      assert.deepEqual(obs.thread.store.messages.map((m) => m.id), ["m-routed"]);
      assert.equal(liveReceived.length, 1);
      assert.equal((liveReceived[0]?.[0] as { message?: { id?: string } })?.message?.id, "m-routed");

      stopLive();
      ac.abort();
    } finally {
      h.service.dispose();
      doc.restore();
    }
  });

  it("symmetrically recovers observedThreads on healthy-WS foreground return and on latched delivery gaps", async () => {
    const doc = installMockDocument();
    const origDateNow = Date.now;
    let fakeNow = 5_000_000;
    Date.now = () => fakeNow;
    const h = createHarness({
      initialThreads: [{ ...makeThread("t-router", "open", "router"), version: "1" }],
    });
    try {
      await h.service.start();
      const ac = new AbortController();
      const obs = await h.service.observeThread("t-router", ac.signal);
      await obs.opened;

      const changesBefore = h.changes.length;
      // 1. Background > 15s on a healthy WS must recover BOTH taskProgress and observedThreads without reconnecting.
      h.emitForeground(false);
      fakeNow += 20_000;
      h.emitForeground(true);
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
      await obs.thread.settled();
      assert.equal(h.reconnectCalls(), 0);
      assert.ok(h.changes.length > changesBefore, "observedThread should recover over HTTP on foreground return");

      // 2. Late pong while hidden latches a delivery gap; returning even after a short hidden window (< 15s) still recovers and clears the latch.
      const changesBeforeHiddenGap = h.changes.length;
      h.emitForeground(false);
      h.emitDeliveryGap();
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
      // While hidden, recovery waits until foreground return.
      assert.equal(h.changes.length, changesBeforeHiddenGap);
      assert.equal(h.realtime.deliveryGap, true);
      fakeNow += 2_000;
      h.emitForeground(true);
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
      await obs.thread.settled();
      assert.equal(h.reconnectCalls(), 0);
      assert.equal(h.realtime.deliveryGap, false);
      assert.ok(h.changes.length > changesBeforeHiddenGap, "latched delivery gap must trigger observedThread recovery on foreground");

      // 3. Delivery gap detected while already foregrounded (e.g. waking from sleep on focused tab) recovers immediately.
      const changesBeforeFgGap = h.changes.length;
      h.emitDeliveryGap();
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
      await obs.thread.settled();
      assert.equal(h.realtime.deliveryGap, false);
      assert.ok(h.changes.length > changesBeforeFgGap, "foreground delivery gap must recover observedThread immediately");

      ac.abort();
    } finally {
      Date.now = origDateNow;
      h.service.dispose();
      doc.restore();
    }
  });

  it("self-heals an observed thread when dokod.thread.changed advances version without a matching conversation.changed push", async (t) => {
    const doc = installMockDocument();
    const h = createHarness({
      initialThreads: [{ ...makeThread("t-tail-drop", "open", "router"), version: "1" }],
    });
    try {
      t.mock.timers.enable({ apis: ["setTimeout"] });
      await h.service.start();
      const ac = new AbortController();
      const obs = await h.service.observeThread("t-tail-drop", ac.signal);
      await obs.opened;
      const changesBefore = h.changes.length;

      h.applyHint("dokod.thread.changed", {
        threadId: "t-tail-drop",
        currentRunState: "completed",
        version: "5",
      });
      // Before grace window expires, no extra HTTP read fires yet.
      t.mock.timers.tick(500);
      assert.equal(h.changes.length, changesBefore);

      // After grace window expires with no conversation.changed push, incremental changes heals the gap.
      t.mock.timers.tick(1_500);
      await Promise.resolve();
      await obs.thread.settled();
      assert.equal(h.changes.length, changesBefore + 1);

      ac.abort();
    } finally {
      h.service.dispose();
      doc.restore();
    }
  });

});

for (const field of ["pinned"] as const) {
  it(`shows success and updates resident ${field} on consecutive toggles`, async t => {
    const { toastSuccesses } = await import("@dokod/ui-system/components/sonner" as string);
    const before = toastSuccesses.length;
    const doc = installMockDocument();
    const thread = makeThread("open", { version: "1" });
    const h = createHarness({ initialThreads: [thread] });
    t.after(() => { h.service.dispose(); doc.restore(); });
    let version = 1;
    const save = async (id: string, value: boolean) =>
      makeThread(id, { version: String(++version), [field]: value });
    Object.assign(h.port, { setThreadPinned: save });
    await h.service.start();
    const obs = await h.service.observeThread(thread.id, new AbortController().signal);
    await obs.opened;
    for (const expected of [true, false]) {
      await h.service.toggleThreadPinned(thread.id);
      assert.equal(toastSuccesses.length, before + version - 1);
      assert.equal(obs.thread.store.thread[field], expected);
      assert.equal(h.service.store.threadsById.open[field], expected);
    }
  });

  it(`keeps foreground GetThread v3 ${field} when the local v2 write completes late`, async t => {
    const doc = installMockDocument();
    const thread = makeThread("dual", { version: "1" });
    const h = createHarness({ initialThreads: [thread] });
    t.after(() => { h.service.dispose(); doc.restore(); });
    await h.service.start();
    const obs = await h.service.observeThread(thread.id, new AbortController().signal);
    await obs.opened;
    const write = deferred<typeof thread>();
    let reads = 0;
    Object.assign(h.port, {
      setThreadPinned: () => write.promise,
      thread: async () => {
        reads++;
        return makeThread(thread.id, { version: "3", [field]: false });
      },
    });
    const saving = h.service.toggleThreadPinned(thread.id);
    assert.equal(h.service.store.threadsById.dual[field], true);
    h.emitForeground(true);
    await Promise.resolve();
    await obs.thread.settled();
    assert.equal(reads, 1);
    assert.equal(h.service.store.threadsById.dual.version, "3");
    write.resolve(makeThread(thread.id, { version: "2", [field]: true }));
    await saving;
    assert.equal(h.service.store.threadsById.dual.version, "3");
    assert.equal(h.service.store.threadsById.dual[field], false);
    assert.equal(obs.thread.store.thread[field], false);
  });

  for (const scenario of ["directory", "open", "resident", "same version", "later progress"]) {
    it(`keeps a newer remote ${field} change when a delayed local response arrives (${scenario})`, async (t) => {
      const doc = installMockDocument();
      const thread = makeThread("dual", { version: "1" });
      const h = createHarness({ initialThreads: [thread] });
      t.after(() => { h.service.dispose(); doc.restore(); });
      const write = deferred<typeof thread>();
      Object.assign(h.port, { setThreadPinned: () => write.promise });
      await h.service.start();
      const obs = scenario === "open" || scenario === "resident"
        ? await h.service.observeThread(thread.id, new AbortController().signal)
        : undefined;
      await obs?.opened;
      if (scenario === "resident") {
        obs!.release();
        assert.equal(h.service.peekLoadedThread(thread.id), obs!.thread);
      }
      const saving = h.service.toggleThreadPinned(thread.id);
      assert.equal(h.service.store.threadsById.dual[field], true);
      const version = scenario === "later progress" ? "4" : "3";
      if (scenario === "same version" || scenario === "later progress") h.applyHint("dokod.thread.changed", {
        threadId: thread.id, version, currentRunState: "running",
      });
      h.applyHint("dokod.thread.changed", {
        threadId: thread.id, version: "3", threadState: { [field]: false },
      });
      assert.equal(h.service.store.threadsById.dual[field], true);
      write.resolve(makeThread("dual", { version: "2", [field]: true }));
      await saving;
      assert.equal(h.service.store.threadsById.dual.version, version);
      assert.equal(h.service.store.threadsById.dual[field], false);
      if (obs) assert.equal(obs.thread.store.thread[field], false);
    });
  }
}

it("distinguishes disk-cache ready from authoritative baseline and keeps liveSynced false across keep-alive pauseLive(true) resume catch-up (P1-1)", async (t) => {
  const doc = installMockDocument();
  const thread = makeThread("task-cache-catchup", { origin: "direct" });
  const h = createHarness({ accountId: "acc-p1", initialThreads: [thread] });
  t.after(() => {
    localCacheStub.cacheReads.clear();
    h.service.dispose();
    doc.restore();
  });

  const cachedMessage = {
    id: "m-cached",
    threadId: thread.id,
    role: "assistant",
    kind: "text",
    status: "completed",
    ordinal: "1",
    textBody: { text: "Cached reply" },
    createdAtUnixMs: "1700000000000",
  };
  const serverMessage = {
    id: "m-server",
    threadId: thread.id,
    role: "assistant",
    kind: "text",
    status: "completed",
    ordinal: "2",
    textBody: { text: "Historical server reply" },
    createdAtUnixMs: "1700000001000",
  };
  const awayMessage = {
    id: "m-away",
    threadId: thread.id,
    role: "assistant",
    kind: "text",
    status: "completed",
    ordinal: "3",
    textBody: { text: "Missed while paused in another tab" },
    createdAtUnixMs: "1700000002000",
  };

  localCacheStub.cacheReads.set(`acc-p1:thread:${thread.id}`, {
    thread,
    messages: [cachedMessage],
    runs: [],
    interactions: [],
    changeCursor: "1",
    hasMore: false,
  });

  const snapshotGate = deferred<{
    thread: ReturnType<typeof makeThread>;
    messages: unknown[];
    runs: unknown[];
    interactions: unknown[];
    changeCursor: string;
    hasMore: boolean;
  }>();
  const catchupGate = deferred<{
    changes: unknown[];
    afterCursor: string;
    throughCursor: string;
    hasMore: boolean;
  }>();
  let changesCallCount = 0;

  h.port.snapshot = async () => snapshotGate.promise as never;
  h.port.changes = async () => {
    changesCallCount += 1;
    return catchupGate.promise as never;
  };

  await h.service.start();

  // 1. Open thread: disk cache sets phase="ready" while snapshotAuthoritative & liveSynced remain false!
  const obs1 = await h.service.observeThread(thread.id, new AbortController().signal);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(obs1.thread.store.phase, "ready");
  assert.equal(obs1.thread.store.snapshotAuthoritative, false);
  assert.equal(obs1.thread.store.liveSynced, false);
  assert.deepEqual(obs1.thread.store.messages.map((m) => m.id), ["m-cached"]);

  // 2. Authoritative server snapshot resolves -> flips both snapshotAuthoritative and liveSynced to true.
  snapshotGate.resolve({
    thread,
    messages: [cachedMessage, serverMessage],
    runs: [],
    interactions: [],
    changeCursor: "2",
    hasMore: false,
  });
  await obs1.opened;
  assert.equal(changesCallCount, 0, "settled fresh snapshot skips redundant trailing changes() RTT");
  assert.equal(obs1.thread.store.phase, "ready");
  assert.equal(obs1.thread.store.snapshotAuthoritative, true);
  assert.equal(obs1.thread.store.liveSynced, true);
  assert.deepEqual(obs1.thread.store.messages.map((m) => m.id), ["m-cached", "m-server"]);

  // 3. Switch away (keep-alive pauseLive(true)): preserves phase="ready" & snapshotAuthoritative=true,
  //    but marks liveSynced=false so returning tab awaits async catch-up before re-enabling live motion!
  obs1.release();
  assert.equal(obs1.thread.store.phase, "ready");
  assert.equal(obs1.thread.store.snapshotAuthoritative, true);
  assert.equal(obs1.thread.store.liveSynced, false);

  // 4. Switch back: while async changes() catch-up is in flight, liveSynced remains false.
  const obs2 = await h.service.observeThread(thread.id, new AbortController().signal);
  assert.equal(obs2.thread, obs1.thread);
  assert.equal(obs2.thread.store.liveSynced, false);

  // 5. Async catch-up delivers missed away message and settles liveSynced=true in the same sync.
  catchupGate.resolve({
    changes: [{ cursor: "3", threadId: thread.id, message: awayMessage }],
    afterCursor: "2",
    throughCursor: "3",
    hasMore: false,
  });
  await obs2.opened;
  assert.equal(obs2.thread.store.liveSynced, true);
  assert.deepEqual(
    obs2.thread.store.messages.map((m) => m.id),
    ["m-cached", "m-server", "m-away"],
  );
  obs2.release();
});

it("recovers liveSynced via provably contiguous cursor advance after failed catch-up and resets liveSynced across normal WS reconnect thread.open() (P1-1)", async (t) => {
  const doc = installMockDocument();
  const thread = makeThread("task-live-sync-recovery", { origin: "direct" });
  const h = createHarness({ accountId: "acc-p1-recover", initialThreads: [thread] });
  t.after(() => {
    h.service.dispose();
    doc.restore();
  });

  const makeMsg = (id: string, ordinal: number, text: string) => ({
    id,
    threadId: thread.id,
    role: "assistant",
    kind: "text",
    status: "completed",
    ordinal: String(ordinal),
    textBody: { text },
    createdAtUnixMs: String(1_700_000_000_000 + ordinal * 1000),
  });

  const m1 = makeMsg("m-1", 1, "Initial reply");
  const mLive = makeMsg("m-2", 2, "Contiguous live reply");
  const mGapMissed = makeMsg("m-3", 3, "Missed during gap");
  const mGapLatest = makeMsg("m-4", 4, "Latest after gap");
  const mReconnectOffline = makeMsg("m-5", 5, "Offline during WS drop");
  const mFastReconnectOffline = makeMsg("m-6", 6, "Offline during 0ms WS drop");

  let mode: "initial" | "fail" | "gap-recover" | "ws-reconnect-gated" | "ws-reconnect-fast" =
    "initial";
  const wsReconnectGate = deferred<{
    changes: unknown[];
    afterCursor: string;
    throughCursor: string;
    hasMore: boolean;
  }>();
  const gapRecoverGate = deferred<{
    changes: unknown[];
    afterCursor: string;
    throughCursor: string;
    hasMore: boolean;
  }>();

  h.port.snapshot = async () => ({
    thread,
    messages: [m1],
    runs: [],
    interactions: [],
    changeCursor: "1",
    hasMore: false,
  }) as never;

  h.port.changes = async (_id: string, afterCursor: string) => {
    if (mode === "initial") {
      return { changes: [], afterCursor, throughCursor: afterCursor, hasMore: false };
    }
    if (mode === "fail") {
      throw new Error("transient changes failure");
    }
    if (mode === "gap-recover") {
      return gapRecoverGate.promise as never;
    }
    if (mode === "ws-reconnect-gated") {
      return wsReconnectGate.promise as never;
    }
    return {
      changes: [{ cursor: "6", threadId: thread.id, message: mFastReconnectOffline }],
      afterCursor,
      throughCursor: "6",
      hasMore: false,
    };
  };

  await h.service.start();

  // 1. Initial open settles liveSynced=true and liveSyncRevision=1.
  const obs1 = await h.service.observeThread(thread.id, new AbortController().signal);
  await obs1.opened;
  assert.equal(obs1.thread.store.liveSynced, true);
  assert.equal(obs1.thread.store.liveSyncRevision, 1);

  // 2. Keep-alive pauseLive(true) -> resume while changes() FAILS:
  //    liveSynced MUST stay false (never unconditionally unlocked in finally).
  obs1.release();
  assert.equal(obs1.thread.store.liveSynced, false);

  mode = "fail";
  const obs2 = await h.service.observeThread(thread.id, new AbortController().signal);
  await obs2.opened;
  assert.equal(obs2.thread.store.snapshotAuthoritative, true);
  assert.equal(obs2.thread.store.hasActiveRun, false);
  assert.equal(obs2.thread.store.liveSynced, false);
  assert.equal(obs2.thread.store.liveSyncRevision, 1);

  // Stale/duplicate WS page (throughCursor <= local cursor "1") MUST NOT unlock liveSynced.
  h.emitPages([
    {
      threadId: thread.id,
      afterCursor: "0",
      throughCursor: "1",
      changes: [],
    },
  ]);
  assert.equal(obs2.thread.store.liveSynced, false);

  // Provably contiguous WS cursor advance (afterCursor "1" <= local "1" < throughCursor "2")
  // proves zero gap and restores liveSynced=true so live smooth chase & entrance recover!
  h.emitPages([
    {
      threadId: thread.id,
      afterCursor: "1",
      throughCursor: "2",
      changes: [{ cursor: "2", threadId: thread.id, message: mLive }],
    },
  ]);
  assert.equal(obs2.thread.store.liveSynced, true);

  // 3. Failed foreground recovery followed by a DISCONTINUOUS WS page (gap at cursor "3"):
  //    MUST keep liveSynced=false while fetching the gap, then silently settle with liveSyncRevision=2.
  mode = "fail";
  obs2.thread.recoverAfterForegroundOrGap();
  await obs2.thread.settled();
  assert.equal(obs2.thread.store.liveSynced, false);

  mode = "gap-recover";
  h.emitPages([
    {
      threadId: thread.id,
      afterCursor: "3",
      throughCursor: "4",
      changes: [{ cursor: "4", threadId: thread.id, message: mGapLatest }],
    },
  ]);
  assert.equal(obs2.thread.store.liveSynced, false);

  gapRecoverGate.resolve({
    changes: [
      { cursor: "3", threadId: thread.id, message: mGapMissed },
      { cursor: "4", threadId: thread.id, message: mGapLatest },
    ],
    afterCursor: "2",
    throughCursor: "4",
    hasMore: false,
  });
  await obs2.thread.settled();
  assert.equal(obs2.thread.store.liveSynced, true);
  assert.equal(obs2.thread.store.liveSyncRevision, 2);
  assert.deepEqual(
    obs2.thread.store.messages.map((m) => m.id),
    ["m-1", "m-2", "m-3", "m-4"],
  );

  // 4. Normal WebSocket reconnect recovery via accountService -> thread.open():
  //    MUST reset liveSynced=false while catching up offline history and increment liveSyncRevision on settle.
  mode = "ws-reconnect-gated";
  h.emitRecovery(undefined);
  assert.equal(obs2.thread.store.liveSynced, false);
  assert.equal(obs2.thread.store.liveSyncRevision, 2);

  wsReconnectGate.resolve({
    changes: [{ cursor: "5", threadId: thread.id, message: mReconnectOffline }],
    afterCursor: "4",
    throughCursor: "5",
    hasMore: false,
  });
  await obs2.thread.settled();
  assert.equal(obs2.thread.store.liveSynced, true);
  assert.equal(obs2.thread.store.liveSyncRevision, 3);
  assert.deepEqual(
    obs2.thread.store.messages.map((m) => m.id),
    ["m-1", "m-2", "m-3", "m-4", "m-5"],
  );

  // 5. Fast 0ms WS reconnect (microtask resolution): liveSyncRevision still advances 3 -> 4
  //    so batched React renders still hand over offline messages silently.
  mode = "ws-reconnect-fast";
  h.emitRecovery(thread.id);
  await obs2.thread.settled();
  assert.equal(obs2.thread.store.liveSynced, true);
  assert.equal(obs2.thread.store.liveSyncRevision, 4);
  assert.deepEqual(
    obs2.thread.store.messages.map((m) => m.id),
    ["m-1", "m-2", "m-3", "m-4", "m-5", "m-6"],
  );
  obs2.release();
});

it("keeps liveSynced false and schedules catch-up when HTTP changes returns an earlier cursor while a version hint or parallel GetThread reports a higher version (P1-A.1)", async (t) => {
  const doc = installMockDocument();
  const thread = makeThread("task-http-lag-p1a1", { origin: "direct", version: "1" });
  const h = createHarness({ accountId: "acc-p1a1", initialThreads: [thread] });
  t.after(() => {
    h.service.dispose();
    doc.restore();
  });

  const makeMsg = (id: string, ordinal: number, text: string) => ({
    id,
    threadId: thread.id,
    role: "assistant",
    kind: "text",
    status: "completed",
    ordinal: String(ordinal),
    textBody: { text },
    createdAtUnixMs: String(1_700_000_000_000 + ordinal * 1000),
  });

  const m1 = makeMsg("m-1", 1, "Baseline 1");
  const m2 = makeMsg("m-2", 2, "Stale HTTP 2");
  const m3 = makeMsg("m-3", 3, "Missed historical 3");
  const m4 = makeMsg("m-4", 4, "Missed historical 4");
  const m5 = makeMsg("m-5", 5, "Parallel stale HTTP 5");
  const m6 = makeMsg("m-6", 6, "Parallel GetThread target 6");

  type ChangesReply = {
    changes: unknown[];
    afterCursor: string;
    throughCursor: string;
    hasMore: boolean;
  };
  let changesMode: "empty" | "gated-stale-2" | "catchup-4" | "stale-5" | "catchup-6" = "empty";
  let threadVersionResponse = "1";
  let changesCalls = 0;
  const staleChangesGate = deferred<ChangesReply>();

  h.port.thread = async () => makeThread(thread.id, { origin: "direct", version: threadVersionResponse });
  h.port.snapshot = async () => ({
    thread,
    messages: [m1],
    runs: [],
    interactions: [],
    changeCursor: "1",
    hasMore: false,
  }) as never;
  h.port.changes = async (_id: string, afterCursor: string) => {
    changesCalls += 1;
    if (changesMode === "empty") {
      return { changes: [], afterCursor, throughCursor: afterCursor, hasMore: false };
    }
    if (changesMode === "gated-stale-2") {
      return staleChangesGate.promise as never;
    }
    if (changesMode === "catchup-4") {
      return {
        changes: [
          { cursor: "3", threadId: thread.id, message: m3 },
          { cursor: "4", threadId: thread.id, message: m4 },
        ],
        afterCursor,
        throughCursor: "4",
        hasMore: false,
      };
    }
    if (changesMode === "stale-5") {
      return {
        changes: [{ cursor: "5", threadId: thread.id, message: m5 }],
        afterCursor,
        throughCursor: "5",
        hasMore: false,
      };
    }
    return {
      changes: [{ cursor: "6", threadId: thread.id, message: m6 }],
      afterCursor,
      throughCursor: "6",
      hasMore: false,
    };
  };

  t.mock.timers.enable({ apis: ["setTimeout"] });
  await h.service.start();

  // 1. Initial open settles cleanly at cursor 1 (liveSynced=true, liveSyncRevision=1).
  const obs1 = await h.service.observeThread(thread.id, new AbortController().signal);
  await obs1.opened;
  assert.equal(obs1.thread.store.liveSynced, true);
  assert.equal(obs1.thread.store.liveSyncRevision, 1);

  // 2. Keep-alive resume where HTTP changes() returns stale cursor 2, while a version hint
  //    for version 4 arrives in flight: MUST keep liveSynced=false and NOT bump liveSyncRevision yet.
  obs1.release();
  changesMode = "gated-stale-2";
  threadVersionResponse = "2";
  const obs2 = await h.service.observeThread(thread.id, new AbortController().signal);
  await Promise.resolve();
  h.applyHint("dokod.thread.changed", {
    threadId: thread.id,
    version: "4",
  });
  staleChangesGate.resolve({
    changes: [{ cursor: "2", threadId: thread.id, message: m2 }],
    afterCursor: "1",
    throughCursor: "2",
    hasMore: false,
  });
  await obs2.opened;
  assert.equal(obs2.thread.store.liveSynced, false);
  assert.equal(obs2.thread.store.liveSyncRevision, 1);
  assert.deepEqual(
    obs2.thread.store.messages.map((m) => m.id),
    ["m-1", "m-2"],
  );

  // Scheduled version catch-up automatically finishes 2 -> 4, bumps liveSyncRevision 1 -> 2, and flips liveSynced=true.
  const callsAfterStaleHint = changesCalls;
  changesMode = "catchup-4";
  threadVersionResponse = "4";
  t.mock.timers.tick(2_000);
  await Promise.resolve();
  await obs2.thread.settled();
  assert.equal(changesCalls, callsAfterStaleHint + 1);
  assert.equal(obs2.thread.store.liveSynced, true);
  assert.equal(obs2.thread.store.liveSyncRevision, 2);
  assert.deepEqual(
    obs2.thread.store.messages.map((m) => m.id),
    ["m-1", "m-2", "m-3", "m-4"],
  );
  // Catch-up timer is cancelled once caught up.
  t.mock.timers.tick(30_000);
  await Promise.resolve();
  assert.equal(changesCalls, callsAfterStaleHint + 1);

  // 3. Keep-alive resume where parallel GetThread reports version 6 while parallel changes()
  //    only reaches cursor 5 (with no dokod.thread.changed hint): MUST keep liveSynced=false
  //    AND schedule catch-up via the existing version catch-up timer until cursor 6 is reached.
  obs2.release();
  changesMode = "stale-5";
  threadVersionResponse = "6";
  const obs3 = await h.service.observeThread(thread.id, new AbortController().signal);
  await obs3.opened;
  assert.equal(obs3.thread.store.liveSynced, false);
  assert.equal(obs3.thread.store.liveSyncRevision, 2);
  assert.deepEqual(
    obs3.thread.store.messages.map((m) => m.id),
    ["m-1", "m-2", "m-3", "m-4", "m-5"],
  );

  const callsAfterParallelGetThread = changesCalls;
  changesMode = "catchup-6";
  t.mock.timers.tick(500);
  assert.equal(changesCalls, callsAfterParallelGetThread);
  t.mock.timers.tick(1_500);
  await Promise.resolve();
  await obs3.thread.settled();
  assert.equal(changesCalls, callsAfterParallelGetThread + 1);
  assert.equal(obs3.thread.store.liveSynced, true);
  assert.equal(obs3.thread.store.liveSyncRevision, 3);
  assert.deepEqual(
    obs3.thread.store.messages.map((m) => m.id),
    ["m-1", "m-2", "m-3", "m-4", "m-5", "m-6"],
  );
  t.mock.timers.tick(30_000);
  await Promise.resolve();
  assert.equal(changesCalls, callsAfterParallelGetThread + 1);
  obs3.release();
});

it("keeps directoryFromNetwork false across single-thread realtime summary pushes until the full network directory snapshot lands", async () => {
  const cachedRunning = makeThread("t-cached-a", {
    origin: "task",
    currentRunState: "running",
    version: "1",
    progress: { section: "working", state: "running", runId: "r-a", lastActivityAt: "2026-12-12T10:00:00Z" },
  });
  const cachedOther = makeThread("t-cached-b", {
    origin: "task",
    version: "1",
    progress: { section: "done", state: "finished", runId: "r-b", lastActivityAt: "2026-12-12T09:50:00Z" },
  });
  const directoryGate = deferred<void>();
  const h = createHarness({
    accountId: "acct-dir-net",
    initialThreads: [cachedRunning, cachedOther],
  });
  const origDirectory = h.port.directory;
  h.port.directory = async () => {
    await directoryGate.promise;
    return origDirectory();
  };
  try {
    // Start registers realtime listeners while initial network directory fetch is still in flight.
    const startPromise = h.service.start();
    await Promise.resolve();
    assert.equal(h.service.store.threadsFromNetwork, false);
    assert.equal(h.service.store.directoryFromNetwork, false);

    // Single-thread realtime summary push updates unrelated Task B via acceptThread (accountService.ts:374-378).
    h.applyHint("dokod.thread.changed", {
      threadId: "t-cached-b",
      version: "2",
      threadState: { title: "Updated Task B" },
    });

    assert.equal(h.service.store.threadsFromNetwork, true);
    assert.equal(
      h.service.store.directoryFromNetwork,
      false,
      "Single-thread realtime push must NOT mark the full directory as synced from network",
    );

    // Full network directory snapshot arrives -> now directoryFromNetwork flips to true.
    h.threadMap.set(
      "t-cached-a",
      makeThread("t-cached-a", {
        origin: "task",
        currentRunState: "waiting",
        version: "2",
        progress: { section: "needs_me", state: "waiting", runId: "r-a", lastActivityAt: "2026-12-12T10:01:00Z" },
      }),
    );
    directoryGate.resolve();
    await startPromise;
    await h.service.refreshThreads({ silent: true, forceReread: true });

    assert.equal(h.service.store.directoryFromNetwork, true);
    assert.equal(h.service.store.threadsById["t-cached-a"]?.progress?.state, "waiting");
  } finally {
    directoryGate.resolve();
    h.service.dispose();
  }
});

it("defers non-Router Task ThreadSettingsService disposal while save or moveExecution is in flight", async () => {
  const doc = installMockDocument();
  const base = { id: "task-settings-1", status: "open", agentComputerId: "computer-1", workspaceComputerId: "computer-1", agentKey: "codex", modelSourceId: "src-1", model: "model-old", reasoningEffort: "medium" };
  const h = createHarness([makeThread("task-settings-1", { ...base, origin: "task" })]);
  const saveGate = deferred<Record<string, unknown>>();
  const moveGate = deferred<Record<string, unknown>>();
  const signals: AbortSignal[] = [];
  let disposed = 0;

  const factory = createAssistantThreadFactory({
    dokod: {} as never,
    workbench: h.service as never,
    onConfirmedRouterSettings: () => undefined,
    createSettings: (threadId, opts) => {
      const impl = new ThreadSettingsServiceImpl(threadId, {
        getThread: async () => base,
        save: async (_id: string, change: Record<string, unknown>, signal: AbortSignal) => { signals.push(signal); return { ...base, ...change, ...(await saveGate.promise) }; },
        moveExecution: async (_id: string, target: Record<string, unknown>, signal: AbortSignal) => { signals.push(signal); return { ...base, ...target, ...(await moveGate.promise) }; },
        listSources: async () => [],
        listModels: async () => [],
      } as never, opts.thread, opts.onConfirmed);
      const raw = impl.dispose.bind(impl);
      impl.dispose = () => { disposed += 1; raw(); };
      return impl;
    },
  });

  try {
    const obs1 = await factory.observe("task-settings-1", "", new AbortController().signal, undefined, "outline");
    await obs1.initialRead();
    await obs1.settings.load();
    const saving = obs1.settings.applyOptimistic({ modelSourceId: "src-1", model: "model-new", reasoningEffort: "high" });
    obs1.dispose();
    assert.equal(disposed, 0);
    assert.equal(signals[0]?.aborted, false);
    saveGate.resolve({ model: "model-new" });
    assert.equal((await saving).ok, true);
    await new Promise<void>(r => setImmediate(r));
    assert.equal(disposed, 1);

    const obs2 = await factory.observe("task-settings-1", "", new AbortController().signal, undefined, "outline");
    await obs2.initialRead();
    await obs2.settings.load();
    const execSignal = obs2.settings.executionSignal;
    const moving = obs2.settings.moveExecution({ agentComputerId: "computer-1", workspaceComputerId: "computer-2", agentKey: "codex" });
    obs2.thread.changeText("deliver after closing task drawer");
    const sending = obs2.thread.send();
    await new Promise<void>(r => setImmediate(r));
    obs2.dispose();
    assert.equal(disposed, 1);
    assert.equal(signals[1]?.aborted, false);
    assert.equal(execSignal.aborted, false);
    moveGate.resolve({ workspaceComputerId: "computer-2" });
    assert.equal((await moving).ok, true);
    await sending;
    assert.deepEqual(h.threadInputs, [{ threadId: "task-settings-1", text: "deliver after closing task drawer" }]);
    await new Promise<void>(r => setImmediate(r));
    assert.equal(disposed, 2);
  } finally {
    factory.dispose();
    h.service.dispose();
    doc.restore();
  }
});

describe("AccountService keeps one copy of a Task from a later page", () => {
  const finished = (id: string, hour: number, overrides: Record<string, unknown> = {}) =>
    makeThread(id, {
      version: "10",
      currentRunState: "completed",
      progress: { section: "done", state: "finished", runId: `run-${id}`, lastActivityAt: `2026-12-12T${hour}:00:00Z` },
      ...overrides,
    });

  /** A signed-in page showing "recent" from the first page and "paged" from the next one. */
  async function withPagedTask() {
    const h = createHarness({ accountId: "acc-1", initialThreads: [finished("recent", 12)] });
    const port = h.port as unknown as Record<string, unknown>;
    port.directory = async () => ({
      threads: [finished("recent", 12)],
      olderActiveCursor: "",
      olderCompletedCursor: "older",
      olderPinnedCursor: "",
      counts: { needsMe: 0, working: 0, done: 2, active: 0, completed: 2, pinned: 0 },
    });
    port.threadsByProgress = async () => ({ threads: [finished("paged", 11)], nextCursor: "" });
    port.progressCounts = () => new Promise(() => {});
    await h.service.start();
    await h.service.refreshThreads({ silent: true });
    await h.service.taskProgress.loadMore("completed");
    const completed = () => h.service.taskProgress.store.sections.completed.ids;
    assert.deepEqual(completed(), ["recent", "paged"]);
    return { h, completed };
  }
  const push = (state: Record<string, unknown>) => ({
    threadId: "paged",
    version: "11",
    threadState: { id: "paged", ...state },
  });

  it("applies a push to it without reading it again", async () => {
    const { h } = await withPagedTask();
    let reads = 0;
    (h.port as unknown as Record<string, unknown>).thread = async () => { reads += 1; return finished("paged", 11); };
    try {
      h.emitHint("dokod.thread.changed", push({ title: "Renamed" }));
      assert.equal(h.service.store.threadsById.paged?.title, "Renamed");
      assert.equal(reads, 0);
    } finally {
      h.service.dispose();
    }
  });

  for (const status of ["closed", "deleted"]) {
    it(`takes it off the list and out of the counts as soon as it is ${status}`, async () => {
      const { h, completed } = await withPagedTask();
      try {
        h.emitHint("dokod.thread.changed", push({ status }));
        assert.deepEqual(completed(), ["recent"]);
        assert.equal(h.service.taskProgress.store.counts.completed, 1);
      } finally {
        h.service.dispose();
      }
    });
  }

  it("reconnects realtime and reads the whole conversation again on thread.retryCatchUp", async () => {
    const doc = installMockDocument();
    const h = createHarness({ initialThreads: [makeThread("t-retry")] });
    try {
      await h.service.start();
      const observed = await h.service.observeThread("t-retry", new AbortController().signal);
      await observed.opened;

      const reconnectsBefore = h.reconnectCalls();
      const snapshotsBefore = h.snapshotCalls();
      observed.thread.retryCatchUp();
      await observed.thread.settled();
      assert.equal(h.reconnectCalls(), reconnectsBefore + 1);
      assert.equal(h.snapshotCalls(), snapshotsBefore + 1);

      observed.release();
    } finally {
      h.service.dispose();
      doc.restore();
    }
  });

  it("hydrates cached counts on startup without a cursor, keeps live additions symmetric, and ignores read-only historical thread opens", async (t) => {
    const a1 = makeThread("cached-active-1", {
      version: "1",
      status: "open",
      currentRunState: "running",
      progress: {
        section: "working",
        state: "working",
        runId: "run-cached-a1",
        lastActivityAt: "2026-12-12T12:30:00Z",
      },
    });
    const c1 = finished("cached-1", 12);
    const c2 = finished("cached-2", 11);
    const historical = finished("historical-page-3", 5);
    localCacheStub.cacheReads.set("acc-cache-counts:taskProgress:default", {
      threads: [a1, c1, c2],
      counts: { active: 5, completed: 120, working: 5, needs_me: 0, done: 120, pinned: 1 },
    });
    const liveActive = makeThread("live-1", {
      version: "1",
      status: "open",
      currentRunState: "running",
      progress: {
        section: "working",
        state: "working",
        runId: "run-live-1",
        lastActivityAt: "2026-12-12T13:00:00Z",
      },
    });
    const fastDone = finished("live-fast", 14);
    const h = createHarness({
      accountId: "acc-cache-counts",
    });
    const port = h.port as unknown as Record<string, unknown>;
    port.thread = async (id: string) => {
      if (id === "live-1") return liveActive;
      if (id === "live-fast") return fastDone;
      if (id === "historical-page-3") return historical;
      return c1;
    };
    t.after(() => {
      localCacheStub.cacheReads.clear();
      h.service.dispose();
    });

    // Wait for async local cache hydration in constructor.
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(h.service.taskProgress.store.counts.active, 5);
    assert.equal(h.service.taskProgress.store.counts.completed, 120);
    assert.equal(h.service.taskProgress.store.sections.completed.cursor, "");
    assert.deepEqual(h.service.taskProgress.store.sections.completed.ids, ["cached-1", "cached-2"]);

    // Live task arrives as active -> increments active/working symmetrically before finishing.
    await h.service.start();
    h.emitHint("dokod.thread.changed", {
      threadId: "live-1",
      version: "1",
      currentRunState: "running",
      progress: liveActive.progress,
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(h.service.store.threadsById["live-1"]);
    assert.equal(h.service.taskProgress.store.counts.active, 6);
    assert.equal(h.service.taskProgress.store.counts.working, 6);

    // Live task completes -> active/working return cleanly to 5 and completed reaches 121.
    h.emitHint("dokod.thread.changed", {
      threadId: "live-1",
      version: "2",
      currentRunState: "completed",
      progress: {
        section: "done",
        state: "finished",
        runId: "run-live-1",
        lastActivityAt: "2026-12-12T13:01:00Z",
      },
    });
    assert.equal(h.service.taskProgress.store.counts.active, 5);
    assert.equal(h.service.taskProgress.store.counts.working, 5);
    assert.equal(h.service.taskProgress.store.counts.completed, 121);

    // Fast new task arriving already finished increments completed to 122.
    h.emitHint("dokod.thread.changed", {
      threadId: "live-fast",
      version: "1",
      currentRunState: "completed",
      progress: fastDone.progress,
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(h.service.taskProgress.store.counts.completed, 122);

    // Opening an existing historical thread via observeThread must not double-count completed.
    const obsController = new AbortController();
    const observed = await h.service.observeThread("historical-page-3", obsController.signal);
    observed.release();
    assert.equal(h.service.taskProgress.store.counts.completed, 122);

    // Pre-reading a historical pinned thread into metadataCache before opening via observeThread
    // must also avoid inflating completed, done, or pinned counts.
    const historicalPinned = { ...finished("historical-peeked", 4), pinned: true };
    const origThread = port.thread as (id: string) => Promise<unknown>;
    port.thread = async (id: string) => (id === "historical-peeked" ? historicalPinned : origThread(id));
    port.snapshot = async (id: string) => ({
      thread: id === "historical-peeked" ? historicalPinned : historical,
      messages: [],
      runs: [],
      interactions: [],
      changeCursor: "1",
      hasMore: false,
    });
    const peeked = await h.service.taskProgress.readThreadMetadata("historical-peeked");
    assert.equal(peeked?.id, "historical-peeked");
    assert.equal(h.service.store.threadsById["historical-peeked"], undefined);
    const peekObsController = new AbortController();
    const peekObserved = await h.service.observeThread("historical-peeked", peekObsController.signal);
    await peekObserved.opened;
    peekObserved.release();
    assert.equal(h.service.taskProgress.store.counts.completed, 122);
    assert.equal(h.service.taskProgress.store.counts.done, 122);
    assert.equal(h.service.taskProgress.store.counts.pinned, 1);
  });

  it("protects optimistic archive counts from stale progressCounts reads until closeThread settles", async (t) => {
    const c1 = finished("c-1", 12);
    const c2 = finished("c-2", 11);
    const closeGate = deferred<ReturnType<typeof makeThread>>();
    let serverCompleted = 120;
    let countReads = 0;

    const h = createHarness({
      accountId: "acc-archive-counts",
      closeThread: async () => {
        const updated = await closeGate.promise;
        return updated;
      },
    });
    const port = h.port as unknown as Record<string, unknown>;
    port.directory = async () => ({
      threads: [c1, c2],
      olderActiveCursor: "",
      olderCompletedCursor: "cursor-c2",
      olderPinnedCursor: "",
      counts: { needsMe: 0, working: 0, done: serverCompleted, active: 0, completed: serverCompleted, pinned: 0 },
    });
    port.progressCounts = async () => {
      countReads += 1;
      return {
        needsMe: 0,
        working: 0,
        done: serverCompleted,
        active: 0,
        completed: serverCompleted,
        pinned: 0,
      };
    };
    t.after(() => {
      h.service.dispose();
    });

    await h.service.refreshThreads({ silent: true });
    h.service.taskProgress.activate();
    assert.equal(h.service.taskProgress.store.counts.completed, 120);
    assert.equal(countReads, 0);

    // Start archiving c-1: optimistic count drops to 119 without firing a premature progressCounts read.
    const closing = h.service.closeThread("c-1");
    assert.equal(h.service.taskProgress.store.counts.completed, 119);
    assert.equal(countReads, 0);

    // Even if a concurrent progressCounts read fires while closeThread is still in flight on the server,
    // stale serverCompleted (120) must NOT revert optimistic 119 back to 120.
    await h.service.taskProgress.refreshCounts();
    assert.equal(countReads, 1);
    assert.equal(h.service.taskProgress.store.counts.completed, 119);

    // Server commits closeThread -> endLifecycleChange triggers reconciliation read returning 119.
    serverCompleted = 119;
    closeGate.resolve({ ...c1, status: "closed", version: "2" });
    await closing;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(countReads, 2);
    assert.equal(h.service.taskProgress.store.counts.completed, 119);
  });

  it("uses the latest directory snapshot when archiving a preserved LRU thread and does not let invisible Router closes block reconciliation", async (t) => {
    const workingV1 = makeThread("lru-task", {
      version: "1",
      status: "open",
      currentRunState: "running",
      progress: {
        section: "working",
        state: "working",
        runId: "run-lru",
        lastActivityAt: "2026-12-12T10:00:00Z",
      },
    });
    const doneV2 = makeThread("lru-task", {
      version: "2",
      status: "open",
      currentRunState: "completed",
      progress: {
        section: "done",
        state: "finished",
        runId: "run-lru",
        lastActivityAt: "2026-12-12T10:05:00Z",
      },
    });
    const routerThread = makeThread("router-1", {
      origin: "router",
      version: "1",
      status: "open",
    });
    const taskCloseGate = deferred<ReturnType<typeof makeThread>>();
    const routerCloseGate = deferred<ReturnType<typeof makeThread>>();
    let serverCompleted = 120;
    let countReads = 0;

    const h = createHarness({
      accountId: "acc-lru-archive",
      initialThreads: [workingV1, routerThread],
      closeThread: async (id) => (id === "lru-task" ? taskCloseGate.promise : routerCloseGate.promise),
    });
    const port = h.port as unknown as Record<string, unknown>;
    port.directory = async () => ({
      threads: [doneV2, routerThread],
      olderActiveCursor: "",
      olderCompletedCursor: "cursor-c2",
      olderPinnedCursor: "",
      counts: { needsMe: 0, working: 0, done: serverCompleted, active: 0, completed: serverCompleted, pinned: 0 },
    });
    port.progressCounts = async () => {
      countReads += 1;
      return {
        needsMe: 0,
        working: 0,
        done: serverCompleted,
        active: 0,
        completed: serverCompleted,
        pinned: 0,
      };
    };
    t.after(() => {
      h.service.dispose();
    });

    // Open and close lru-task while it was still working (v1), keeping a paused ThreadService in LRU.
    const obsCtrl = new AbortController();
    const obs = await h.service.observeThread("lru-task", obsCtrl.signal);
    await obs.opened;
    obs.release();

    // Directory advances lru-task to v2 / done.
    await h.service.refreshThreads({ silent: true });
    h.service.taskProgress.activate();
    assert.equal(h.service.store.threadsById["lru-task"]?.progress?.section, "done");
    assert.equal(h.service.taskProgress.store.counts.completed, 120);

    // Concurrently close an invisible Router thread and archive lru-task.
    const closingRouter = h.service.closeThread("router-1");
    const closingTask = h.service.closeThread("lru-task");
    assert.equal(h.service.store.threadsById["lru-task"]?.status, "closed");
    assert.equal(h.service.taskProgress.store.counts.completed, 119);
    assert.equal(countReads, 0);

    // Even while closingRouter is still in flight, finishing closingTask reconciles counts immediately.
    serverCompleted = 119;
    taskCloseGate.resolve({ ...doneV2, status: "closed", version: "3" });
    await closingTask;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(countReads, 1);
    assert.equal(h.service.taskProgress.store.counts.completed, 119);

    routerCloseGate.resolve({ ...routerThread, status: "closed", version: "2" });
    await closingRouter;
  });

  it("disposes draft slot, revokes blob URLs, aborts uploads, and clears persisted draft when deleting a Thread", async (t) => {
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const data = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => { data.set(k, v); },
        removeItem: (k: string) => { data.delete(k); },
      },
    });
    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    let urlSeq = 0;
    URL.createObjectURL = () => {
      const url = `blob:forget-test-${++urlSeq}`;
      createdUrls.push(url);
      return url;
    };
    URL.revokeObjectURL = (url: string) => { revokedUrls.push(url); };
    t.after(() => {
      flushAllPendingDrafts();
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
      if (prevStorage) Object.defineProperty(globalThis, "localStorage", prevStorage);
      else Reflect.deleteProperty(globalThis, "localStorage");
    });

    const thread = makeThread("task-delete-draft");
    const h = createHarness({
      accountId: "acc-delete-draft",
      initialThreads: [thread],
    });
    let uploadAborted = false;
    const port = h.port as unknown as Record<string, unknown>;
    port.uploadFile = (_file: File, signal: AbortSignal) =>
      new Promise<string>((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          uploadAborted = true;
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    t.after(() => h.service.dispose());
    await h.service.start();

    // Open thread, stage persisted text and an image attachment (with in-flight upload), then close drawer.
    const obs = await h.service.observeThread(thread.id, new AbortController().signal);
    await obs.opened;
    obs.thread.changeText("draft on deleted task", true);
    obs.thread.addFiles([new File(["png"], "shot.png", { type: "image/png" })]);
    const attachmentId = obs.thread.store.attachments[0]!.id;
    obs.release();
    flushAllPendingDrafts();

    const slot = h.service.draftRegistry.peek(threadDraftKey(thread.id));
    assert.ok(slot, "draft slot stays live while task exists");
    assert.ok(slot.localFile(attachmentId));
    assert.equal(readStoredDraft(threadDraftKey(thread.id), "acc-delete-draft").text, "draft on deleted task");
    assert.equal(createdUrls.length, 1);
    assert.equal(revokedUrls.length, 0);

    // Receiving a deleted thread summary triggers forgetThread(id) and must release the draft slot and storage entry.
    h.emitHint("dokod.thread.changed", {
      threadId: thread.id,
      version: "2",
      threadState: { status: "deleted" },
    });
    flushAllPendingDrafts();

    assert.equal(h.service.draftRegistry.peek(threadDraftKey(thread.id)), undefined);
    assert.equal(slot.localFile(attachmentId), undefined);
    assert.deepEqual(revokedUrls, createdUrls);
    assert.equal(uploadAborted, true);
    assert.equal(readStoredDraft(threadDraftKey(thread.id), "acc-delete-draft").text, "");
  });
});
