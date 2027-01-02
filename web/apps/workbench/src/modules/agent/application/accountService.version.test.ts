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
const { proxy, subscribe } = await import("valtio/vanilla");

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
    modelSourceId: "src-1",
    model: "gpt-5",
    pinned: false,
    createdAt: "2026-12-12T10:00:00Z",
    ...overrides,
  };
}

function makePullRequest(number: number, state: "TASK_PULL_REQUEST_STATE_OPEN" | "TASK_PULL_REQUEST_STATE_MERGED" = "TASK_PULL_REQUEST_STATE_OPEN") {
  return {
    repository: "acme/repo",
    number,
    state,
    title: `PR #${number}`,
    url: `https://github.com/acme/repo/pull/${number}`,
  };
}

function createHarness(options?: {
  initialThreads?: Array<ReturnType<typeof makeThread>>;
  threads?: () => Promise<Array<ReturnType<typeof makeThread>>>;
  thread?: (id: string) => Promise<ReturnType<typeof makeThread>>;
  snapshot?: (id: string) => Promise<Record<string, unknown>>;
  changes?: (id: string, after: string) => Promise<Record<string, unknown>>;
  setThreadPinned?: (id: string, pinned: boolean) => Promise<ReturnType<typeof makeThread>>;
  closeThread?: (id: string) => Promise<ReturnType<typeof makeThread>>;
  reopenThread?: (id: string) => Promise<ReturnType<typeof makeThread>>;
}) {
  const hints = new Map<string, Set<{ apply: (payload: unknown) => void; reread: () => void }>>();
  let startCallbacks: {
    onChanges: (pages: unknown[]) => void;
    onRecovery: (threadId?: string) => void;
    onState: (state: string) => void;
  } | null = null;
  let listThreads = options?.initialThreads ? [...options.initialThreads] : [];

  const port = {
    directory: async () => {
      const threads = options?.threads ? await options.threads() : listThreads;
      return {
        threads,
        olderActiveCursor: "",
        olderCompletedCursor: "",
        olderPinnedCursor: "",
        counts: { needsMe: 0, working: 0, done: 0,pinned: 0 },
      };
    },
    thread: async (id: string) => {
      if (options?.thread) return options.thread(id);
      return listThreads.find((item) => item.id === id) ?? makeThread(id);
    },
    snapshot: async (id: string) => {
      if (options?.snapshot) return options.snapshot(id);
      const found = listThreads.find((item) => item.id === id) ?? makeThread(id);
      return {
        thread: found,
        messages: [],
        runs: [],
        interactions: [],
        changeCursor: "1",
        hasMore: false,
      };
    },
    changes: async (id: string, after: string) => {
      if (options?.changes) return options.changes(id, after);
      return { changes: [], afterCursor: after || "1", throughCursor: after || "1", hasMore: false };
    },
    queuedInputs: async () => ({ queuedInputs: [] }),
    demand: async () => ({ expiresAt: new Date(Date.now() + 60_000).toISOString() }),
    releaseDemand: async () => undefined,
    runOutputs: async () => ({ files: [], delivered: false }),
    threadsByProgress: async () => ({ threads: [], nextCursor: "" }),
    progressCounts: async () => ({ needsMe: 0, working: 0, done: 0,pinned: 0 }),
    setThreadPinned: async (id: string, pinned: boolean) => {
      if (options?.setThreadPinned) return options.setThreadPinned(id, pinned);
      return makeThread(id, { pinned });
    },
    closeThread: async (id: string) => {
      if (options?.closeThread) return options.closeThread(id);
      return makeThread(id, { status: "closed" });
    },
    reopenThread: async (id: string) => {
      if (options?.reopenThread) return options.reopenThread(id);
      return makeThread(id, { status: "open" });
    },
    composerOptions: async () => ({}),
  };

  const realtime = {
    clientId: "web-tab:version-test",
    isReady: true,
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
      onChanges: (pages: unknown[]) => void,
      onRecovery: (threadId?: string) => void,
      onState: (state: string) => void,
    ) {
      startCallbacks = { onChanges, onRecovery, onState };
    },
    reconnect() {},
    dispose() {
      hints.clear();
    },
  };

  const management = {
    store: proxy({ directory: { computers: [{ computerId: "computer-1" }], refreshing: false } }),
    agents: () => [],
    refresh: async () => undefined,
    refreshComputer: async () => undefined,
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
  if (options?.initialThreads) {
    for (const thread of options.initialThreads) {
      service.store.threadsById[thread.id] = thread as never;
    }
  }

  return {
    service,
    port,
    setListThreads(next: Array<ReturnType<typeof makeThread>>) {
      listThreads = next;
    },
    emitHint(name: string, payload: unknown) {
      for (const sub of [...(hints.get(name) ?? [])]) {
        sub.apply(payload);
      }
    },
    emitPages(pages: unknown[]) {
      startCallbacks?.onChanges(pages);
    },
  };
}

describe("AccountService Thread cursor version freshness (S10)", () => {
  it("never lets a stale directory snapshot row revert newer rename, pin, markDone, or progress/runState", async () => {
    const base = makeThread("t-1", {
      version: "10",
      title: "Original title",
      pinned: false,
      currentRunState: "running",
      progress: {
        section: "working",
        state: "working",
        runId: "run-1",
        lastActivityAt: "2026-12-12T10:00:00Z",
      },
    });
    const h = createHarness({ initialThreads: [base] });
    try {
      await h.service.start();
      h.service.taskProgress.store.sections.active.loaded = true;
      h.service.taskProgress.store.sections.completed.loaded = true;
      h.service.taskProgress.store.sections.pinned.loaded = true;
      h.service.taskProgress.projectThread(base as never);

      // Push newer state via dokod.thread.changed (version 15: renamed, pinned, marked done, completed).
      h.emitHint("dokod.thread.changed", {
        threadId: "t-1",
        version: "15",
        currentRunState: "completed",
        progress: {
          section: "done",
          state: "finished",
          runId: "run-1",
          lastActivityAt: "2026-12-12T10:00:00Z",
        },
        threadState: {
          id: "t-1",
          title: "Renamed title",
          pinned: true,
        },
      });

      assert.equal(h.service.store.threadsById["t-1"]?.version, "15");
      assert.equal(h.service.store.threadsById["t-1"]?.title, "Renamed title");
      assert.equal(h.service.store.threadsById["t-1"]?.pinned, true);
      assert.equal(h.service.store.threadsById["t-1"]?.progress?.section, "done");
      assert.equal(h.service.store.threadsById["t-1"]?.currentRunState, "completed");

      // Now a stale directory refresh returns version 12 — even with a NEWER lastActivityAt!
      // It also carries fresh independent gitSummary and pullRequests which MUST still merge cleanly.
      const staleDirectoryRow = makeThread("t-1", {
        version: "12",
        title: "Stale title",
        pinned: false,
        currentRunState: "running",
        progress: {
          section: "working",
          state: "working",
          runId: "run-1",
          lastActivityAt: "2026-12-12T10:05:00Z",
        },
        gitSummary: {
          branch: "feat/version",
          observedAt: "2026-12-12T10:06:00Z",
        },
        pullRequests: [makePullRequest(42, "TASK_PULL_REQUEST_STATE_OPEN")],
      });
      h.setListThreads([staleDirectoryRow]);
      await h.service.refreshThreads({ silent: true });

      const after = h.service.store.threadsById["t-1"]!;
      assert.equal(after.version, "15");
      assert.equal(after.title, "Renamed title");
      assert.equal(after.pinned, true);
      assert.equal(after.progress?.section, "done");
      assert.equal(after.currentRunState, "completed");
      // Independent non-Thread fields merged cleanly despite older Thread.version.
      assert.equal(after.gitSummary?.branch, "feat/version");
      assert.equal(after.pullRequests?.[0]?.number, 42);
      assert.equal(h.service.taskProgress.peekThreadMetadata("t-1")?.title, "Renamed title");
      assert.equal(h.service.taskProgress.peekThreadMetadata("t-1")?.progress?.section, "done");
      assert.equal(h.service.taskProgress.peekThreadMetadata("t-1")?.pullRequests?.[0]?.number, 42);
    } finally {
      h.service.dispose();
    }
  });

  it("lets a strictly higher-version directory snapshot row win even when lastActivityAt is unchanged", async () => {
    const initial = makeThread("t-2", {
      version: "9007199254740992",
      title: "Before rename",
      pinned: false,
      progress: {
        section: "needs_me",
        state: "finished",
        runId: "run-1",
        lastActivityAt: "2026-12-12T10:00:00Z",
      },
      preview: {
        userRunCount: 1,
        currentRun: { runId: "run-1" },
      },
    });
    const listGate = deferred<Array<ReturnType<typeof makeThread>>>();
    const h = createHarness({
      initialThreads: [initial],
      threads: () => listGate.promise,
    });
    try {
      await h.service.start();
      const refreshing = h.service.refreshThreads({ silent: true });

      // A hint with version 9007199254740993 arrives while refreshThreads is in flight.
      h.emitHint("dokod.thread.changed", {
        threadId: "t-2",
        version: "9007199254740993",
        threadState: { id: "t-2", title: "Mid-flight title" },
      });
      assert.equal(h.service.store.threadsById["t-2"]?.version, "9007199254740993");

      // The directory response completes with strictly higher 64-bit version 9007199254740994
      // and identical lastActivityAt (e.g. DoneMark + Rename + Pin from another tab).
      listGate.resolve([
        makeThread("t-2", {
          version: "9007199254740994",
          title: "Server final title",
          pinned: true,
          progress: {
            section: "done",
            state: "finished",
            runId: "run-1",
            lastActivityAt: "2026-12-12T10:00:00Z",
          },
        }),
      ]);
      await refreshing;

      const after = h.service.store.threadsById["t-2"]!;
      assert.equal(after.version, "9007199254740994");
      assert.equal(after.title, "Server final title");
      assert.equal(after.pinned, true);
      assert.equal(after.progress?.section, "done");
      // HTTP-only preview is preserved when ListThreads omits preview.
      assert.equal(after.preview?.userRunCount, 1);
    } finally {
      h.service.dispose();
    }
  });

  it("ignores stale dokod.thread.changed hints with lower version while still honoring deletion", async () => {
    const initial = makeThread("t-hint", {
      version: "20",
      title: "Latest title",
      pinned: true,
      currentRunState: "completed",
      progress: {
        section: "done",
        state: "finished",
        runId: "run-2",
        lastActivityAt: "2026-12-12T10:10:00Z",
      },
    });
    const h = createHarness({ initialThreads: [initial] });
    try {
      await h.service.start();

      // Out-of-order hint with lower version (19 < 20) MUST be dropped completely.
      h.emitHint("dokod.thread.changed", {
        threadId: "t-hint",
        version: "19",
        currentRunState: "running",
        progress: {
          section: "working",
          state: "working",
          runId: "run-1",
          lastActivityAt: "2026-12-12T10:20:00Z",
        },
        threadState: {
          id: "t-hint",
          title: "Stale title",
          pinned: false,
        },
      });

      const afterStale = h.service.store.threadsById["t-hint"]!;
      assert.equal(afterStale.version, "20");
      assert.equal(afterStale.title, "Latest title");
      assert.equal(afterStale.pinned, true);
      assert.equal(afterStale.currentRunState, "completed");
      assert.equal(afterStale.progress?.section, "done");

      // Deletion hint always applies regardless of version.
      h.emitHint("dokod.thread.changed", {
        threadId: "t-hint",
        version: "19",
        threadState: { id: "t-hint", status: "deleted" },
      });
      assert.equal(Object.keys(h.service.store.threadsById).length, 0);
    } finally {
      h.service.dispose();
    }
  });

  it("updates directory on newer acceptThreadEntity (even with same lastActivityAt) and ignores older acceptThreadEntity", async () => {
    const initial = makeThread("t-ent", {
      version: "10",
      title: "Initial",
      pinned: false,
      currentRunState: "completed",
      progress: {
        section: "needs_me",
        state: "finished",
        runId: "run-1",
        lastActivityAt: "2026-12-12T10:00:00Z",
        todoProgress: { completedSteps: 2, totalSteps: 3 },
      },
      gitSummary: {
        branch: "main",
        observedAt: "2026-12-12T10:00:00Z",
      },
      pullRequests: [makePullRequest(7, "TASK_PULL_REQUEST_STATE_OPEN")],
    });
    const h = createHarness({
      initialThreads: [initial],
      snapshot: async () => ({
        thread: initial,
        messages: [],
        runs: [],
        interactions: [],
        changeCursor: "10",
        hasMore: false,
      }),
    });
    try {
      await h.service.start();
      const ac = new AbortController();
      const obs = await h.service.observeThread("t-ent", ac.signal);
      await obs.opened;

      // 1. Newer thread entity via conversation change (version 12, same lastActivityAt: renamed, pinned, marked done).
      h.emitPages([
        {
          threadId: "t-ent",
          afterCursor: "10",
          throughCursor: "12",
          hasMore: false,
          changes: [
            {
              threadId: "t-ent",
              cursor: "12",
              kind: "thread",
              thread: makeThread("t-ent", {
                version: "12",
                title: "Renamed via change",
                pinned: true,
                progress: {
                  section: "done",
                  state: "finished",
                  runId: "run-1",
                  lastActivityAt: "2026-12-12T10:00:00Z",
                },
              }),
            },
          ],
        },
      ]);

      const afterNewer = h.service.store.threadsById["t-ent"]!;
      assert.equal(afterNewer.version, "12");
      assert.equal(afterNewer.title, "Renamed via change");
      assert.equal(afterNewer.pinned, true);
      assert.equal(afterNewer.progress?.section, "done");
      // Same runId without todoProgress preserves directory todoProgress.
      assert.deepEqual(afterNewer.progress?.todoProgress, { completedSteps: 2, totalSteps: 3 });
      // currentRunState omitted on entity preserves known.currentRunState.
      assert.equal(afterNewer.currentRunState, "completed");
      // Independent gitSummary & pullRequests remain intact.
      assert.equal(afterNewer.gitSummary?.branch, "main");
      assert.equal(afterNewer.pullRequests?.[0]?.number, 7);

      // 2. Older entity pushed directly into acceptThreadEntity (version 11 < 12) MUST NOT revert,
      // while still merging newer independent gitSummary and merged pullRequest state.
      (h.service as unknown as { acceptThreadEntity(t: ReturnType<typeof makeThread>): void }).acceptThreadEntity(
        makeThread("t-ent", {
          version: "11",
          title: "Older entity title",
          pinned: false,
          currentRunState: "running",
          progress: {
            section: "working",
            state: "working",
            runId: "run-1",
            lastActivityAt: "2026-12-12T10:05:00Z",
          },
          gitSummary: {
            branch: "feat/newer-git",
            observedAt: "2026-12-12T10:09:00Z",
          },
          pullRequests: [makePullRequest(7, "TASK_PULL_REQUEST_STATE_MERGED")],
        }),
      );

      const afterOlder = h.service.store.threadsById["t-ent"]!;
      assert.equal(afterOlder.version, "12");
      assert.equal(afterOlder.title, "Renamed via change");
      assert.equal(afterOlder.pinned, true);
      assert.equal(afterOlder.progress?.section, "done");
      assert.equal(afterOlder.currentRunState, "completed");
      assert.equal(afterOlder.gitSummary?.branch, "feat/newer-git");
      assert.equal(afterOlder.pullRequests?.[0]?.state, "TASK_PULL_REQUEST_STATE_MERGED");

      ac.abort();
    } finally {
      h.service.dispose();
    }
  });

  it("keeps optimistic pin guards active during in-flight writes and lets strictly newer server responses win", async () => {
    const initial = makeThread("t-opt", {
      version: "5",
      title: "Initial",
      pinned: false,
    });
    const pinGate = deferred<ReturnType<typeof makeThread>>();
    const listGate = deferred<Array<ReturnType<typeof makeThread>>>();
    const h = createHarness({
      initialThreads: [initial],
      threads: () => listGate.promise,
      setThreadPinned: () => pinGate.promise,
    });
    try {
      await h.service.start();
      const pinPromise = h.service.toggleThreadPinned("t-opt");
      assert.equal(h.service.store.threadsById["t-opt"]?.pinned, true);
      assert.equal(h.service.store.threadsById["t-opt"]?.version, "5");

      // While setThreadPinned is in flight, a higher-version directory refresh (version 6: renamed, still pinned: false)
      // arrives -> MUST update title to version 6 while keeping optimistic pinned: true!
      const refreshPromise = h.service.refreshThreads({ silent: true });
      listGate.resolve([
        makeThread("t-opt", {
          version: "6",
          title: "Renamed while pinning",
          pinned: false,
        }),
      ]);
      await refreshPromise;
      assert.equal(h.service.store.threadsById["t-opt"]?.version, "6");
      assert.equal(h.service.store.threadsById["t-opt"]?.title, "Renamed while pinning");
      assert.equal(h.service.store.threadsById["t-opt"]?.pinned, true);

      // Server pin response arrives with version 7 -> wins cleanly over everything.
      pinGate.resolve(
        makeThread("t-opt", {
          version: "7",
          title: "Renamed while pinning",
          pinned: true,
        }),
      );
      await pinPromise;
      h.emitHint("dokod.thread.changed", { threadId: "t-opt", version: "6", threadState: { id: "t-opt", pinned: false } });
      assert.equal(h.service.store.threadsById["t-opt"]?.pinned, true);
      assert.equal(h.service.store.threadsById["t-opt"]?.title, "Renamed while pinning");
    } finally {
      h.service.dispose();
    }
  });

  it("does not let stale lower-version replies overwrite an existing newer Thread.preview for the same runId", async () => {
    const existing = makeThread("t-stale-preview", {
      version: "30",
      progress: {
        section: "needs_me",
        state: "finished",
        runId: "run-1",
        lastActivityAt: "2026-12-12T10:10:00Z",
      },
      preview: {
        userRunCount: 2,
        currentRun: { runId: "run-1", replyExcerpt: "newer reply excerpt" },
      },
    });
    const h = createHarness({
      initialThreads: [existing],
      threads: async () => [
        makeThread("t-stale-preview", {
          version: "25",
          progress: {
            section: "working",
            state: "working",
            runId: "run-1",
            lastActivityAt: "2026-12-12T10:05:00Z",
          },
          preview: {
            userRunCount: 1,
            currentRun: { runId: "run-1", replyExcerpt: "older reply excerpt" },
          },
        }),
      ],
    });
    try {
      await h.service.refreshThreads({ silent: true });
      const afterList = h.service.store.threadsById["t-stale-preview"]!;
      assert.equal(afterList.version, "30");
      assert.equal(afterList.preview?.userRunCount, 2);
      assert.equal(afterList.preview?.currentRun?.replyExcerpt, "newer reply excerpt");

      const acceptThread = (
        h.service as unknown as {
          acceptThread(thread: ReturnType<typeof makeThread>): void;
        }
      );
      acceptThread.acceptThread(
        makeThread("t-stale-preview", {
          version: "24",
          preview: {
            userRunCount: 1,
            currentRun: { runId: "run-1", replyExcerpt: "even older reply" },
          },
        }),
      );
      const afterAccept = h.service.store.threadsById["t-stale-preview"]!;
      assert.equal(afterAccept.preview?.userRunCount, 2);
      assert.equal(afterAccept.preview?.currentRun?.replyExcerpt, "newer reply excerpt");
    } finally {
      h.service.dispose();
    }
  });

  it("guards acceptLifecycle against out-of-order close (v10) resolving after reopen (v11)", async () => {
    const initial = makeThread("t-lifecycle", {
      version: "9",
      status: "open",
      currentRunState: "completed",
      progress: {
        section: "needs_me",
        state: "finished",
        runId: "run-1",
        lastActivityAt: "2026-12-12T10:00:00Z",
      },
    });
    const closeGate = deferred<ReturnType<typeof makeThread>>();
    const h = createHarness({
      initialThreads: [initial],
      closeThread: () => closeGate.promise,
    });
    try {
      await h.service.start();
      const obs = await h.service.observeThread("t-lifecycle", new AbortController().signal);
      await obs.opened;
      const threadSvc = obs.thread;
      // Release observation so a stale close would trigger pauseOrReclaimColdThread if unguarded.
      obs.release();
      assert.equal(h.service.peekLoadedThread("t-lifecycle"), threadSvc);
      assert.equal(threadSvc.store.thread.status, "open");

      // Start close (optimistically marks closed while HTTP closeThread is in flight).
      const closing = h.service.closeThread("t-lifecycle");

      // Before close HTTP resolves, a newer reopen (v11, open) arrives via realtime hint.
      h.emitHint("dokod.thread.changed", {
        threadId: "t-lifecycle",
        version: "11",
        currentRunState: "completed",
        threadState: { id: "t-lifecycle", status: "open" },
      });
      assert.equal(h.service.store.threadsById["t-lifecycle"]?.version, "11");
      assert.equal(h.service.store.threadsById["t-lifecycle"]?.status, "open");

      // Out-of-order close response (v10, closed) now resolves.
      closeGate.resolve(
        makeThread("t-lifecycle", {
          version: "10",
          status: "closed",
          currentRunState: "completed",
        }),
      );
      await closing;

      // Directory thread stays v11 open, ThreadService is repaired back to open and NOT reclaimed.
      assert.equal(h.service.store.threadsById["t-lifecycle"]?.version, "11");
      assert.equal(h.service.store.threadsById["t-lifecycle"]?.status, "open");
      assert.equal(h.service.peekLoadedThread("t-lifecycle"), threadSvc);
      assert.equal(threadSvc.store.thread.status, "open");
    } finally {
      h.service.dispose();
    }
  });

});

describe("AccountService follows a Thread to another Workspace", () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const cloudThread = () =>
    makeThread("t-moved", {
      version: "5",
      workspaceComputerId: "ws-cloud",
      cwd: "/workspace/app",
      gitSummary: { repoRoot: "/workspace/app", branch: "feat/move", observedAt: "2026-12-12T10:00:00Z" },
    });

  it("reads a Thread no page has open when a hint reports its new Workspace, so its directory and Git summary key agree", async () => {
    const reads: string[] = [];
    const h = createHarness({
      initialThreads: [cloudThread()],
      thread: async (id) => {
        reads.push(id);
        return makeThread(id, { version: "6", workspaceComputerId: "ws-mac", cwd: "/Users/alice/dokod/app" });
      },
    });
    try {
      await h.service.start();
      reads.length = 0;
      h.emitHint("dokod.thread.changed", {
        threadId: "t-moved",
        version: "6",
        threadState: { id: "t-moved", workspaceComputerId: "ws-mac" },
      });
      await settle();

      const after = h.service.store.threadsById["t-moved"]!;
      assert.deepEqual(reads, ["t-moved"]);
      assert.equal(after.workspaceComputerId, "ws-mac");
      assert.equal(after.cwd, "/Users/alice/dokod/app");
      assert.equal(after.gitSummary, undefined);
    } finally {
      h.service.dispose();
    }
  });

  const movedThread = (id: string) => makeThread(id, { version: "6", workspaceComputerId: "ws-mac", cwd: "/Users/alice/dokod/app" });

  it("reads a Thread a page showed and left when a hint reports its new Workspace", async () => {
    let moved = false;
    const h = createHarness({
      initialThreads: [cloudThread()],
      thread: async (id) => (moved ? movedThread(id) : cloudThread()),
    });
    const shown = new AbortController();
    try {
      await h.service.start();
      const { opened, release } = await h.service.observeThread("t-moved", shown.signal);
      await opened;
      release();
      assert.ok(h.service.peekLoadedThread("t-moved"));

      moved = true;
      h.emitHint("dokod.thread.changed", {
        threadId: "t-moved",
        version: "6",
        threadState: { id: "t-moved", workspaceComputerId: "ws-mac" },
      });
      await settle();

      assert.equal(h.service.store.threadsById["t-moved"]?.cwd, "/Users/alice/dokod/app");
    } finally {
      shown.abort();
      h.service.dispose();
    }
  });

  it("drops the Git summary of the old Workspace whether the hint or the Thread change of a shown Thread comes first", async () => {
    for (const order of ["hint first", "change first"] as const) {
      let moved = false;
      const h = createHarness({
        initialThreads: [cloudThread()],
        thread: async (id) => (moved ? movedThread(id) : cloudThread()),
        snapshot: async () => ({
          thread: cloudThread(), messages: [], runs: [], interactions: [], changeCursor: "5", hasMore: false,
        }),
      });
      const shown = new AbortController();
      try {
        await h.service.start();
        const { opened, release } = await h.service.observeThread("t-moved", shown.signal);
        await opened;
        moved = true;
        const hint = () => h.emitHint("dokod.thread.changed", {
          threadId: "t-moved",
          version: "6",
          threadState: { id: "t-moved", workspaceComputerId: "ws-mac" },
        });
        const change = () => h.emitPages([{
          threadId: "t-moved",
          afterCursor: "5",
          throughCursor: "6",
          hasMore: false,
          changes: [{ threadId: "t-moved", cursor: "6", kind: "thread", thread: movedThread("t-moved") }],
        }]);
        if (order === "hint first") hint();
        await settle();
        change();
        await settle();
        if (order === "change first") hint();
        await settle();

        const after = h.service.store.threadsById["t-moved"]!;
        assert.equal(after.workspaceComputerId, "ws-mac", order);
        assert.equal(after.cwd, "/Users/alice/dokod/app", order);
        assert.equal(after.gitSummary, undefined, order);
        release();
      } finally {
        shown.abort();
        h.service.dispose();
      }
    }
  });

  it("does not read the Thread for a hint that leaves its Workspace unchanged", async () => {
    const reads: string[] = [];
    const h = createHarness({
      initialThreads: [cloudThread()],
      thread: async (id) => {
        reads.push(id);
        return makeThread(id);
      },
    });
    try {
      await h.service.start();
      reads.length = 0;
      h.emitHint("dokod.thread.changed", {
        threadId: "t-moved",
        version: "6",
        threadState: { id: "t-moved", workspaceComputerId: "ws-cloud", title: "Renamed" },
      });
      await settle();

      assert.deepEqual(reads, []);
      assert.equal(h.service.store.threadsById["t-moved"]?.title, "Renamed");
      assert.equal(h.service.store.threadsById["t-moved"]?.cwd, "/workspace/app");
    } finally {
      h.service.dispose();
    }
  });

  it("observes summary.version immediately for an observed Thread missing from threadsById even when detail GetThread fails", async (t) => {
    const initial = makeThread("t-unknown-dir-hint", { version: "5", currentRunState: "pending" });
    let deliverTerminal = false;
    let failDetail = false;
    let changesCalls = 0;
    const h = createHarness({
      initialThreads: [],
      thread: async () => {
        if (failDetail) throw new Error("transient get thread failure");
        return initial;
      },
      snapshot: async () => ({
        thread: initial,
        messages: [],
        runs: [{
          run: {
            id: "run-1",
            threadId: initial.id,
            commandId: "cmd-1",
            prompt: "",
            state: "pending",
            createdAt: "2026-12-12T10:00:00Z",
            order: "1",
            content: [],
          },
          interactions: [],
          guidance: [],
        }],
        interactions: [],
        changeCursor: "5",
        hasMore: false,
      }),
      changes: async (_id, after) => {
        changesCalls += 1;
        if (deliverTerminal && after === "5") {
          return {
            afterCursor: "5",
            throughCursor: "7",
            hasMore: false,
            changes: [{
              threadId: initial.id,
              cursor: "7",
              kind: "run",
              run: {
                run: {
                  id: "run-1",
                  threadId: initial.id,
                  commandId: "cmd-1",
                  prompt: "",
                  state: "completed",
                  createdAt: "2026-12-12T10:00:00Z",
                  order: "1",
                  content: [],
                },
                interactions: [],
                guidance: [],
              },
            }],
          };
        }
        return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
      },
    });
    const shown = new AbortController();
    t.after(() => {
      shown.abort();
      h.service.dispose();
    });

    t.mock.timers.enable({ apis: ["setTimeout"] });
    await h.service.start();
    const { thread: observed, opened, release } = await h.service.observeThread(initial.id, shown.signal);
    t.after(() => release());
    await opened;
    const baselineChanges = changesCalls;
    // Confirm no version catch-up was pre-armed by open().
    t.mock.timers.tick(3_000);
    await observed.settled();
    assert.equal(changesCalls, baselineChanges);

    delete h.service.store.threadsById[initial.id];
    deliverTerminal = true;
    failDetail = true;

    h.emitHint("dokod.thread.changed", {
      threadId: initial.id,
      version: "7",
      currentRunState: "completed",
    });
    await Promise.resolve();
    await Promise.resolve();

    t.mock.timers.tick(2_000);
    await observed.settled();

    assert.equal(observed.store.runs[0]?.run.state, "completed");
    assert.equal(observed.store.startingRun, null);
  });

  it("observes thread.version after detail GetThread resolves for an observed Thread missing from threadsById when hint omits version", async (t) => {
    const initial = makeThread("t-unknown-dir-detail", { version: "5", currentRunState: "pending" });
    let deliverTerminal = false;
    let changesCalls = 0;
    const h = createHarness({
      initialThreads: [],
      thread: async (id) =>
        deliverTerminal
          ? makeThread(id, { version: "7", currentRunState: "completed" })
          : initial,
      snapshot: async () => ({
        thread: initial,
        messages: [],
        runs: [{
          run: {
            id: "run-1",
            threadId: initial.id,
            commandId: "cmd-1",
            prompt: "",
            state: "pending",
            createdAt: "2026-12-12T10:00:00Z",
            order: "1",
            content: [],
          },
          interactions: [],
          guidance: [],
        }],
        interactions: [],
        changeCursor: "5",
        hasMore: false,
      }),
      changes: async (_id, after) => {
        changesCalls += 1;
        if (deliverTerminal && after === "5") {
          return {
            afterCursor: "5",
            throughCursor: "7",
            hasMore: false,
            changes: [{
              threadId: initial.id,
              cursor: "7",
              kind: "run",
              run: {
                run: {
                  id: "run-1",
                  threadId: initial.id,
                  commandId: "cmd-1",
                  prompt: "",
                  state: "completed",
                  createdAt: "2026-12-12T10:00:00Z",
                  order: "1",
                  content: [],
                },
                interactions: [],
                guidance: [],
              },
            }],
          };
        }
        return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
      },
    });
    const shown = new AbortController();
    t.after(() => {
      shown.abort();
      h.service.dispose();
    });

    t.mock.timers.enable({ apis: ["setTimeout"] });
    await h.service.start();
    const { thread: observed, opened, release } = await h.service.observeThread(initial.id, shown.signal);
    t.after(() => release());
    await opened;
    const baselineChanges = changesCalls;
    t.mock.timers.tick(3_000);
    await observed.settled();
    assert.equal(changesCalls, baselineChanges);

    delete h.service.store.threadsById[initial.id];
    deliverTerminal = true;

    // Hint carries no version -> only detail GetThread supplies version "7".
    h.emitHint("dokod.thread.changed", {
      threadId: initial.id,
      currentRunState: "completed",
    });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    t.mock.timers.tick(2_000);
    await observed.settled();

    assert.equal(observed.store.runs[0]?.run.state, "completed");
    assert.equal(observed.store.startingRun, null);
  });
});

describe("AccountService pushes and reads that change only the version", () => {
  const working = (id: string, overrides: Record<string, unknown> = {}) =>
    makeThread(id, {
      version: "10",
      currentRunState: "running",
      readOnlyReason: "",
      progress: { section: "working", state: "working", runId: `run-${id}`, lastActivityAt: "2026-12-12T10:00:00Z", runStartedAt: "", todoProgress: null },
      contextUsage: { usedTokens: "1000", windowTokens: "200000" },
      ...overrides,
    });
  const push = (thread: ReturnType<typeof makeThread> & Record<string, unknown>, version: string, state: Record<string, unknown> = {}) => ({
    threadId: thread.id,
    version,
    currentRunState: thread.currentRunState,
    progress: Object.fromEntries(Object.entries(thread.progress as object).filter(([, value]) => value)),
    threadState: { id: thread.id, title: thread.title, status: "open", pinned: false, ...state },
  });
  function countDraws(service: InstanceType<typeof AccountService>) {
    let draws = 0;
    const note = () => { draws += 1; };
    const releases = [subscribe(service.store, note, true), subscribe(service.taskProgress.store, note, true)];
    return { take: () => { const seen = draws; draws = 0; return seen; }, release: () => releases.forEach((release) => release()) };
  }
  async function started(threads: Array<ReturnType<typeof makeThread>>, options: Parameters<typeof createHarness>[0] = {}) {
    let reads = 0;
    let listed = threads;
    const h = createHarness({ threads: async () => { reads += 1; return structuredClone(listed); }, ...options });
    await h.service.start();
    h.service.taskProgress.activate();
    await h.service.refreshThreads({ silent: true });
    return { ...h, reads: () => reads, list: (next: typeof threads) => { listed = next; } };
  }

  it("draws nothing for a push that carries only a new version, and still draws a real change", async () => {
    const thread = working("t-quiet");
    const h = await started([thread]);
    const draws = countDraws(h.service);
    try {
      h.emitHint("dokod.thread.changed", push(thread, "11"));
      h.emitHint("dokod.thread.changed", push(thread, "12"));
      assert.equal(draws.take(), 0);

      h.emitHint("dokod.thread.changed", push(thread, "13", { title: "Renamed" }));
      assert.ok(draws.take() > 0);
      assert.equal(h.service.store.threadsById["t-quiet"]?.title, "Renamed");
    } finally {
      draws.release();
      h.service.dispose();
    }
  });

  it("still drops a late push and a late read that are older than an undrawn version", async () => {
    const thread = working("t-late");
    const h = await started([thread], { thread: async () => working("t-late", { version: "11", title: "Late read" }) });
    try {
      h.emitHint("dokod.thread.changed", push(thread, "12"));
      h.emitHint("dokod.thread.changed", push(thread, "11", { title: "Late push" }));
      assert.equal(h.service.store.threadsById["t-late"]?.title, "Task t-late");
      await h.service.taskProgress.readThreadMetadata("t-late");
      assert.equal(h.service.store.threadsById["t-late"]?.title, "Task t-late");
      h.list([working("t-late", { version: "11", title: "Late directory" })]);
      await h.service.refreshThreads({ silent: true });
      assert.equal(h.service.store.threadsById["t-late"]?.title, "Task t-late");
    } finally {
      h.service.dispose();
    }
  });

  it("draws nothing when the directory is read again unchanged, and only what changed otherwise", async () => {
    const h = await started([working("t-a"), working("t-b"), makeThread("t-c", { version: "3" })]);
    const draws = countDraws(h.service);
    try {
      const before = { ...h.service.store.threadsById };
      h.list([working("t-a", { version: "14" }), working("t-b"), makeThread("t-c", { version: "3" })]);
      await h.service.refreshThreads({ silent: true });
      assert.equal(draws.take(), 0);

      h.list([working("t-a", { version: "15", contextUsage: { usedTokens: "2000", windowTokens: "200000" } }), working("t-b"), makeThread("t-c", { version: "3" })]);
      await h.service.refreshThreads({ silent: true });
      assert.ok(draws.take() > 0);
      assert.equal(h.service.store.threadsById["t-a"]?.contextUsage?.usedTokens, "2000");
      assert.equal(h.service.store.threadsById["t-b"], before["t-b"]);
    } finally {
      draws.release();
      h.service.dispose();
    }
  });

  it("applies a local edit made on the drawn copy after an undrawn version", async () => {
    const finished = working("t-done", {
      currentRunState: "completed",
      progress: { section: "needs_me", state: "finished", runId: "run-1", canMarkDone: true, lastActivityAt: "2026-12-12T10:00:00Z" },
    });
    const h = await started([finished]);
    const reply = deferred<Record<string, unknown>>();
    (h.port as Record<string, unknown>).markThreadDone = () => reply.promise;
    try {
      h.emitHint("dokod.thread.changed", push(finished, "12"));
      const marking = h.service.taskProgress.markDone(h.service.store.threadsById["t-done"]!, true);
      assert.equal(h.service.store.threadsById["t-done"]?.progress?.section, "done");
      reply.resolve({ section: "done", state: "finished", runId: "run-1", canUnmarkDone: true, lastActivityAt: "2026-12-12T10:00:00Z" });
      await marking;
      assert.equal(h.service.store.threadsById["t-done"]?.progress?.section, "done");
    } finally {
      h.service.dispose();
    }
  });

  describe("a wait the owner sets aside", () => {
    const at = "2026-12-12T10:00:00Z";
    const waiting = { section: "needs_me", state: "waiting", runId: "run-1", canMarkWaitDone: true, waitingSummary: "Pick a day", lastActivityAt: at };
    const done = { section: "done", state: "finished", runId: "run-1", canUnmarkDone: true, lastActivityAt: at };
    const next = { section: "working", state: "working", runId: "run-2", lastActivityAt: "2026-12-12T10:05:00Z" };
    const offline = async () => { throw new Error("offline"); };
    /** A waiting Task, counted once; `press` marks the row as the list shows it. */
    const startWaiting = async () => {
      const thread = working("t-wait", { currentRunState: "completed", progress: waiting });
      const h = await started([thread]);
      const port = h.port as Record<string, unknown>;
      port.thread = offline;
      port.progressCounts = offline;
      Object.assign(h.service.taskProgress.store.counts, { needs_me: 1, working: 0, done: 0, active: 1, completed: 0 });
      const held = () => h.service.store.threadsById["t-wait"];
      return {
        h, port, thread, held,
        press: (row = held()!) => h.service.taskProgress.markWaitDone(row as never),
        pushed: (progress: Record<string, unknown>, version: string) =>
          h.emitHint("dokod.thread.changed", push(working("t-wait", { currentRunState: progress.state === "working" ? "running" : "completed", progress }), version)),
        listed: async (version: string) => {
          h.list([{ ...thread, version }]);
          await h.service.refreshThreads({ silent: true });
        },
        counts: () => {
          const { needs_me, working: running, done: marked, active, completed } = h.service.taskProgress.store.counts;
          return [needs_me, running, marked, active, completed];
        },
      };
    };

    it("moves at once and stays there when older reads and pushes arrive late", async () => {
      const t = await startWaiting();
      const seen: unknown[] = [];
      // Something else of the Thread changed unseen, so the mark is version 12.
      t.port.markThreadDone = async () => {
        await t.listed("10");
        seen.push(t.held()?.progress?.state);
        t.pushed(waiting, "10");
        seen.push(t.held()?.progress?.state);
        return { ...done, threadVersion: "12" };
      };
      try {
        assert.equal(await t.press(), true);
        t.pushed(waiting, "11");
        assert.deepEqual(seen, ["finished", "finished"]);
        assert.deepEqual([t.held()?.version, t.held()?.progress?.state, t.counts()], ["12", "finished", [0, 0, 1, 0, 1]]);
        await t.listed("11");
        assert.equal(t.held()?.progress?.state, "finished");
        t.pushed(next, "13");
        assert.equal(t.held()?.progress?.state, "working");
      } finally {
        t.h.service.dispose();
      }
    });

    it("goes back when the press never arrived", async () => {
      const t = await startWaiting();
      t.port.markThreadDone = offline;
      try {
        assert.equal(await t.press(), false);
        assert.deepEqual([t.held()?.progress?.state, t.held()?.progress?.waitingSummary, t.counts()], ["waiting", "Pick a day", [1, 0, 0, 1, 0]]);
      } finally {
        t.h.service.dispose();
      }
    });

    it("shows the new Run, counted once, when the Task went on before the press arrived", async () => {
      for (const first of ["push", "read"]) {
        const t = await startWaiting();
        t.port.markThreadDone = async () => {
          if (first === "push") t.pushed(next, "11");
          t.port.thread = async () => working("t-wait", { version: "11", progress: next });
          throw new Error("changed");
        };
        try {
          assert.equal(await t.press(), false);
          assert.deepEqual([t.held()?.version, t.held()?.currentRunState, t.held()?.progress?.runId, t.counts()], ["11", "running", "run-2", [0, 1, 0, 1, 0]], first);
        } finally {
          t.h.service.dispose();
        }
      }
    });

    it("counts as done when only the reply was lost", async () => {
      for (const told of ["push", "read"]) {
        const t = await startWaiting();
        t.port.markThreadDone = async () => {
          if (told === "push") t.pushed(done, "11");
          else t.port.thread = async () => working("t-wait", { version: "11", currentRunState: "completed", progress: done });
          throw new Error("connection lost");
        };
        try {
          assert.equal(await t.press(), true);
          assert.deepEqual([t.held()?.version, t.held()?.progress?.state, t.counts()], ["11", "finished", [0, 0, 1, 0, 1]], told);
        } finally {
          t.h.service.dispose();
        }
      }
    });

    it("goes by what Server says when something else of the Task changed before the press failed", async () => {
      for (const told of ["directory", "push", "push without progress"]) {
        for (const readable of [true, false]) {
          const t = await startWaiting();
          t.port.markThreadDone = async () => {
            if (told === "directory") await t.listed("11");
            else t.h.emitHint("dokod.thread.changed", { ...push(t.thread, "11", { title: "Renamed" }), ...(told === "push" ? {} : { progress: undefined }) });
            if (readable) t.port.thread = async () => ({ ...t.thread, version: "11" });
            throw new Error("connection lost");
          };
          try {
            assert.equal(await t.press(), false);
            assert.deepEqual([t.held()?.version, t.held()?.progress?.state, t.held()?.progress?.waitingSummary], ["11", "waiting", "Pick a day"], `${told}, ${readable}`);
            // The directory brings no change to the counts; they are read again.
            if (told !== "directory") assert.deepEqual(t.counts(), [1, 0, 0, 1, 0], told);
          } finally {
            t.h.service.dispose();
          }
        }
      }
    });

    it("shows a Task that goes on with its own SubTask as working, whatever arrives first", async () => {
      const goesOn = { section: "working", state: "working", runId: "run-1", lastActivityAt: at };
      for (const first of ["reply", "directory", "title push", "lost reply"]) {
        const t = await startWaiting();
        t.port.markThreadDone = async () => {
          const thread = { ...t.thread, version: "11", progress: goesOn };
          if (first === "directory") {
            t.h.list([thread]);
            await t.h.service.refreshThreads({ silent: true });
            t.pushed(goesOn, "11");
          }
          if (first === "title push") t.h.emitHint("dokod.thread.changed", { ...push(t.thread, "12", { title: "Renamed" }), progress: undefined });
          if (first === "lost reply") {
            t.port.thread = async () => thread;
            throw new Error("connection lost");
          }
          return { ...goesOn, threadVersion: "11" };
        };
        try {
          assert.equal(await t.press(), true, first);
          assert.equal(t.held()?.progress?.state, "working", first);
        } finally {
          t.h.service.dispose();
        }
      }
    });

    it("stays gone when it is deleted while it is read after a failed press", async () => {
      const t = await startWaiting();
      t.port.markThreadDone = offline;
      t.port.thread = async () => {
        t.h.emitHint("dokod.thread.changed", { threadId: "t-wait", version: "12", threadState: { id: "t-wait", status: "deleted" } });
        return t.thread;
      };
      try {
        assert.equal(await t.press(), false);
        assert.equal(t.held(), undefined);
      } finally {
        t.h.service.dispose();
      }
    });

    it("sends one press, and goes by the directory when the row is an older copy", async () => {
      const t = await startWaiting();
      let writes = 0;
      t.port.markThreadDone = async () => { writes += 1; return { ...done, threadVersion: "11" }; };
      try {
        assert.deepEqual(await Promise.all([t.press(), t.press()]), [true, true]);
        assert.equal(await t.press(t.thread as never), true);
        t.pushed(next, "12");
        assert.equal(await t.press(t.thread as never), false);
        assert.equal(writes, 1);
      } finally {
        t.h.service.dispose();
      }
    });
  });

  it("leaves a Task that runs again alone when an older copy of it is marked done", async () => {
    const finished = working("t-again", {
      currentRunState: "completed",
      progress: { section: "needs_me", state: "finished", runId: "run-1", canMarkDone: true, lastActivityAt: "2026-12-12T10:00:00Z" },
    });
    const h = await started([finished]);
    (h.port as Record<string, unknown>).markThreadDone = () => new Promise(() => {});
    try {
      const running = working("t-again", { progress: { section: "working", state: "working", runId: "run-2", lastActivityAt: "2026-12-12T10:05:00Z" } });
      h.emitHint("dokod.thread.changed", push(running, "11"));
      h.emitHint("dokod.thread.changed", push(running, "12"));
      void h.service.taskProgress.markDone(finished as never, true);
      assert.equal(h.service.store.threadsById["t-again"]?.progress?.section, "working");
    } finally {
      h.service.dispose();
    }
  });

  it("keeps a Task being stopped newer than the conversation's copy after each push", async () => {
    const thread = working("t-stop");
    const h = await started([thread]);
    (h.port as Record<string, unknown>).stopThread = () => new Promise(() => {});
    try {
      h.emitHint("dokod.thread.changed", push(thread, "11"));
      void h.service.stopThread("t-stop");
      for (const version of ["12", "13"]) {
        h.emitHint("dokod.thread.changed", push(thread, version));
        const listed = h.service.store.threadsById["t-stop"];
        assert.equal(listed?.currentRunState, "cancel_requested");
        assert.equal(listed?.version, version);
      }
    } finally {
      h.service.dispose();
    }
  });

  it("reads the directory again for a silent running Task, not for one whose version still moves", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const thread = working("t-beat");
    const h = await started([thread]);
    try {
      const reads = h.reads();
      h.emitHint("dokod.thread.changed", push(thread, "11"));
      t.mock.timers.tick(60_000);
      h.emitHint("dokod.thread.changed", push(thread, "12"));
      t.mock.timers.tick(60_000);
      assert.equal(h.reads(), reads);

      t.mock.timers.tick(60_000);
      await Promise.resolve();
      assert.equal(h.reads(), reads + 1);
    } finally {
      h.service.dispose();
    }
  });
});
