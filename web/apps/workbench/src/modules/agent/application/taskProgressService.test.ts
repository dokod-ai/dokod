import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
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

const { proxy } = await import("valtio/vanilla");
const { TaskProgressService } = await import("./taskProgressService.ts");
const { compareActiveTaskOrder, compareProgress } = await import("../domain/threadProgress.ts");
const { compareThreadVersion } = await import("../domain/threadVersion.ts");

type Thread = Parameters<InstanceType<typeof TaskProgressService>["projectThread"]>[0];

function makeThread(overrides: Partial<Thread> & { id: string }): Thread {
  return {
    title: "Task",
    status: "open",
    agentKey: "codex",
    agentComputerId: "computer-1",
    workspaceComputerId: "computer-1",
    createdAt: "2026-12-12T10:00:00Z",
    ...overrides,
  } as Thread;
}

function createService(options?: {
  readonly preloaded?: boolean;
  readonly threadsByProgress?: (
    req: { readonly section: string; readonly cursor?: string; readonly limit: number },
  ) => Promise<{ readonly threads: Thread[]; readonly nextCursor?: string }>;
  readonly progressCounts?: () => Promise<{
    readonly needsMe: number;
    readonly working: number;
    readonly done: number;
    readonly pinned: number;
  }>;
  readonly thread?: (id: string) => Promise<Thread>;
  readonly markThreadDone?: (
    id: string,
    runId: string,
    done: boolean,
  ) => Promise<NonNullable<Thread["progress"]>>;
  readonly onDirectoryRefresh?: () => Promise<void>;
  readonly inUse?: ReadonlySet<string>;
}) {
  const controller = new AbortController();
  const threadsById = new Map<string, Thread>();
  let directoryRefreshCalls = 0;
  const port = {
    progressCounts:
      options?.progressCounts ??
      (async () => ({ needsMe: 0, working: 0, done: 0, pinned: 0 })),
    threadsByProgress:
      options?.threadsByProgress ?? (async () => ({ threads: [], nextCursor: "" })),
    thread: options?.thread ?? (async () => makeThread({ id: "unused" })),
    markThreadDone: options?.markThreadDone ?? (async () => ({})),
  } as unknown as ConstructorParameters<typeof TaskProgressService>[0];
  const view = {
    store: proxy({ showRouterThreads: false }),
  } as unknown as ConstructorParameters<typeof TaskProgressService>[1];
  const service = new TaskProgressService(
    port,
    view,
    {
      getThread: (id) => threadsById.get(id),
      getThreads: () => [...threadsById.values()],
      atNewestVersion: (thread) => thread,
      requestDirectoryRefresh: async () => {
        directoryRefreshCalls += 1;
        await options?.onDirectoryRefresh?.();
      },
      acceptThread: (thread, opts) => {
        const previous = threadsById.get(thread.id);
        threadsById.set(thread.id, thread);
        service.projectThread(thread, previous, opts);
      },
      acceptListedThread: (thread) => {
        const held = threadsById.get(thread.id);
        const newest = held && compareThreadVersion(thread.version, held.version) === -1 ? held : thread;
        threadsById.set(thread.id, newest);
        return newest;
      },
      isInUse: (id) => options?.inUse?.has(id) === true,
      removeThread: (id) => {
        threadsById.delete(id);
      },
    },
    controller.signal,
  );
  if (options?.preloaded !== false) {
    service.store.sections.active.loaded = true;
    service.store.sections.completed.loaded = true;
    service.store.sections.pinned.loaded = true;
  }
  return {
    service,
    threadsById,
    directoryRefreshCalls: () => directoryRefreshCalls,
    accept(thread: Thread) {
      const previous = threadsById.get(thread.id);
      threadsById.set(thread.id, thread);
      service.projectThread(thread, previous);
    },
    forget(id: string) {
      const removed = threadsById.get(id);
      threadsById.delete(id);
      service.forget(id, removed);
    },
    /** What AccountService does with a new first page: merge its rows, then lay out the lists. */
    firstPage(threads: Thread[], meta: Parameters<typeof service.applyDirectorySnapshot>[1]) {
      for (const thread of threads) threadsById.set(thread.id, thread);
      service.applyDirectorySnapshot(threads, meta);
    },
    rows(section: "active" | "completed" | "pinned") {
      return service.store.sections[section].ids.map((id) => threadsById.get(id)!);
    },
    dispose() {
      service.dispose();
      controller.abort();
    },
  };
}

describe("compareProgress", () => {
});

describe("TaskProgressService lists over the one directory", () => {
  it("projects all sections, cursors, and counts atomically from applyDirectorySnapshot", () => {
    const h = createService({ preloaded: false });
    try {
      const working = makeThread({
        id: "w-1",
        pinned: true,
        progress: { section: "working", state: "working", runId: "r-1", lastActivityAt: "2026-12-12T10:10:00Z" },
      });
      const needsMe = makeThread({
        id: "n-1",
        progress: { section: "needs_me", state: "waiting", runId: "r-2", lastActivityAt: "2026-12-12T10:09:00Z" },
      });
      const doneRecent = makeThread({
        id: "d-2",
        progress: { section: "done", state: "finished", runId: "r-3", lastActivityAt: "2026-12-12T10:08:00Z" },
      });
      h.firstPage([working, needsMe, doneRecent], {
        cursors: { completed: "cursor-done-2" },
        counts: { needsMe: 1, working: 1, done: 5, pinned: 1 },
      });

      assert.deepEqual(h.service.store.sections.active.ids, ["w-1", "n-1"]);
      assert.deepEqual(h.service.store.sections.completed.ids, ["d-2"]);
      assert.deepEqual(h.service.store.sections.pinned.ids, ["w-1"]);
      assert.equal(h.service.store.sections.completed.cursor, "cursor-done-2");
      assert.equal(h.service.store.counts.done, 5);
    } finally {
      h.dispose();
    }
  });

  it("stores a later page in the one directory, keeps the newer copy, and drops its rows once a first page holds the whole list", async () => {
    const recent = makeThread({
      id: "recent",
      version: "20",
      title: "Latest title",
      progress: { section: "done", state: "finished", runId: "r-recent", lastActivityAt: "2026-12-12T10:10:00Z" },
    });
    const staleCopy = makeThread({
      id: "recent",
      version: "10",
      title: "Stale title",
      progress: { section: "done", state: "finished", runId: "r-recent", lastActivityAt: "2026-12-12T10:10:00Z" },
    });
    const older = makeThread({
      id: "older",
      version: "5",
      title: "Older task",
      progress: { section: "done", state: "finished", runId: "r-older", lastActivityAt: "2026-12-12T09:00:00Z" },
    });

    const h = createService({
      preloaded: false,
      threadsByProgress: async ({ section, cursor }) => {
        if (section === "completed" && cursor === "cursor-done-2") {
          return { threads: [staleCopy, older], nextCursor: "" };
        }
        return { threads: [], nextCursor: "" };
      },
    });
    try {
      h.firstPage([recent], {
        cursors: { completed: "cursor-done-2" },
        counts: { needsMe: 0, working: 0, done: 2, pinned: 0 },
      });

      await h.service.loadMore("completed");
      assert.deepEqual(h.service.store.sections.completed.ids, ["recent", "older"]);
      assert.equal(h.rows("completed")[0]?.title, "Latest title");
      assert.equal(h.threadsById.get("older")?.title, "Older task");

      h.firstPage([recent], {
        cursors: {},
        counts: { needsMe: 0, working: 0, done: 2, pinned: 0 },
      });
      assert.deepEqual(h.service.store.sections.completed.ids, ["recent"]);
      assert.equal(h.threadsById.has("older"), false);
    } finally {
      h.dispose();
    }
  });

  it("refreshes published files for a paged task without changing its position or cursor", async () => {
    const recent = makeThread({
      id: "recent",
      progress: { section: "done", state: "finished", runId: "r-recent", lastActivityAt: "2026-12-12T10:00:00Z" },
    });
    const paged = makeThread({
      id: "paged",
      progress: { section: "done", state: "finished", runId: "r-paged", lastActivityAt: "2026-12-12T09:00:00Z" },
      version: "10",
    });
    const older = makeThread({
      id: "older",
      progress: { section: "done", state: "finished", runId: "r-older", lastActivityAt: "2026-12-12T08:00:00Z" },
    });
    const image = { attachmentId: "att-paged", name: "preview.png", mimeType: "image/png" };
    const h = createService({
      threadsByProgress: async () => ({ threads: [paged, older], nextCursor: "older-page" }),
      thread: async () => ({
        ...paged,
        preview: { userRunCount: 1, currentRun: { runId: "r-paged" }, files: [image] },
      }),
    });
    try {
      h.firstPage([recent], { cursors: { completed: "first-page" } });
      await h.service.loadMore("completed");

      h.service.refreshPreview(paged.id);
      await setImmediate();

      const done = h.service.store.sections.completed;
      assert.deepEqual(h.rows("completed")[1]?.preview?.files, [image]);
      assert.deepEqual(done.ids, ["recent", "paged", "older"]);
      assert.equal(done.cursor, "older-page");
    } finally {
      h.dispose();
    }
  });

  it("applies a queued refresh to the first-page row when a paged task enters the directory", async () => {
    const paged = makeThread({
      id: "paged",
      progress: { section: "done", state: "finished", runId: "r-paged", lastActivityAt: "2026-12-12T09:00:00Z" },
    });
    const firstRead = Promise.withResolvers<Thread>();
    const image = { attachmentId: "att-latest", name: "latest.png" };
    const latest = { ...paged, preview: { currentRun: { runId: "r-paged" }, files: [image] } };
    let reads = 0;
    const h = createService({
      threadsByProgress: async () => ({ threads: [paged], nextCursor: "older-page" }),
      thread: async () => (++reads === 1 ? firstRead.promise : latest),
    });
    try {
      h.firstPage([], { cursors: { completed: "first-page" } });
      await h.service.loadMore("completed");
      h.service.refreshPreview(paged.id);
      h.service.refreshPreview(paged.id);
      assert.equal(reads, 1);

      h.firstPage([paged], { cursors: { completed: "older-page" } });
      firstRead.resolve({ ...paged, preview: { currentRun: { runId: "r-paged" } } });
      await setImmediate();

      const done = h.service.store.sections.completed;
      assert.equal(reads, 2);
      assert.deepEqual(done.ids, [paged.id]);
      assert.deepEqual(h.rows("completed")[0]?.preview?.files, [image]);
      assert.equal(done.cursor, "older-page");
    } finally {
      h.dispose();
    }
  });

  it("discards the hover response after a paged task is removed", async () => {
    const paged = makeThread({
      id: "paged",
      progress: { section: "done", state: "finished", runId: "r-paged", lastActivityAt: "2026-12-12T09:00:00Z" },
    });
    const hover = Promise.withResolvers<Thread>();
    const h = createService({
      threadsByProgress: async () => ({ threads: [paged], nextCursor: "older-page" }),
      thread: () => hover.promise,
    });
    try {
      h.firstPage([], { cursors: { completed: "first-page" } });
      await h.service.loadMore("completed");
      h.service.refreshPreview(paged.id);
      h.forget(paged.id);
      hover.resolve({ ...paged, preview: { currentRun: { runId: "r-paged" } } });
      await setImmediate();

      assert.deepEqual(h.service.store.sections.completed.ids, []);
      assert.equal(h.service.store.sections.completed.cursor, "older-page");
      assert.equal(h.service.peekThreadMetadata(paged.id), null);
    } finally {
      h.dispose();
    }
  });

  it("merges metadata read for a listed Task into the directory, and only caches it for any other", async () => {
    const known = makeThread({
      id: "t-v",
      version: "20",
      title: "Fresh title",
      progress: { section: "needs_me", state: "finished", runId: "run-1", lastActivityAt: "2026-12-12T10:10:00Z" },
    });
    const fetched = makeThread({
      id: "t-v",
      version: "21",
      title: "Fetched title",
      progress: { section: "needs_me", state: "finished", runId: "run-1", lastActivityAt: "2026-12-12T10:11:00Z" },
      preview: { userRunCount: 2, currentRun: { runId: "run-1", reply: { messageId: "m2", excerpt: "fresh excerpt", updatedAt: "2026-12-12T10:11:00Z" } } },
    });
    const unlisted = makeThread({
      id: "t-unlisted",
      title: "Unlisted thread",
      progress: { section: "done", state: "finished", runId: "run-c", lastActivityAt: "2026-12-10T10:00:00Z" },
    });

    const h = createService({
      thread: async (id) => (id === "t-v" ? fetched : unlisted),
    });
    try {
      h.accept(known);
      const readListed = await h.service.readThreadMetadata("t-v");
      assert.equal(readListed?.title, "Fetched title");
      assert.equal(readListed?.preview?.currentRun?.reply?.excerpt, "fresh excerpt");
      assert.equal(h.threadsById.get("t-v")?.title, "Fetched title");

      const readUnlisted = await h.service.readThreadMetadata("t-unlisted");
      assert.equal(readUnlisted?.title, "Unlisted thread");
      assert.equal(h.threadsById.has("t-unlisted"), false);
      assert.equal(h.service.peekThreadMetadata("t-unlisted")?.title, "Unlisted thread");
    } finally {
      h.dispose();
    }
  });

  it("optimistically updates section counts when archiving or forgetting a done thread", () => {
    const done1 = makeThread({
      id: "done-1",
      status: "open",
      progress: { section: "done", state: "finished", runId: "r1", lastActivityAt: "2026-12-14T10:10:00Z" },
    });
    const done2 = makeThread({
      id: "done-2",
      status: "open",
      progress: { section: "done", state: "finished", runId: "r2", lastActivityAt: "2026-12-14T10:09:00Z" },
    });
    const h = createService({ preloaded: false });
    try {
      h.firstPage([done1, done2], {
        cursors: { completed: "cursor-p1" },
        counts: { needsMe: 0, working: 0, done: 120, pinned: 0 },
      });
      assert.equal(h.service.store.counts.done, 120);

      // Archiving done-1 removes it from sections.completed and decrements counts.done immediately.
      const archived1: Thread = { ...done1, status: "closed" };
      h.threadsById.set(done1.id, archived1);
      h.service.projectThread(archived1, done1);
      assert.equal(h.service.store.sections.completed.ids.length, 1);
      assert.equal(h.service.store.counts.done, 119);

      // Forgetting done-2 decrements counts.done immediately as well.
      h.forget(done2.id);
      assert.equal(h.service.store.sections.completed.ids.length, 0);
      assert.equal(h.service.store.counts.done, 118);
    } finally {
      h.dispose();
    }
  });

  it("refreshes preview when a realtime push starts a new Run and strips stale preview.currentRun", async () => {
    let previewReads = 0;
    const h = createService({
      thread: async (id) => {
        previewReads += 1;
        return makeThread({
          id,
          version: "22",
          currentRunState: "running",
          progress: {
            section: "working",
            state: "working",
            runId: "run-2",
            runStartedAt: "2026-12-22T18:02:04Z",
            lastActivityAt: "2026-12-22T18:02:05Z",
          },
          preview: {
            userRunCount: 2,
            currentRun: {
              runId: "run-2",
              input: {
                runId: "run-2",
                inputId: "in-2",
                excerpt: "second run",
                createdAt: "2026-12-22T18:02:04Z",
              },
            },
          },
        });
      },
    });
    try {
      h.service.activate();
      const run1Done = makeThread({
        id: "task-1",
        version: "10",
        currentRunState: "completed",
        progress: {
          section: "needs_me",
          state: "finished",
          runId: "run-1",
          runStartedAt: "2026-12-22T16:49:21Z",
          lastActivityAt: "2026-12-22T17:42:00Z",
        },
        preview: {
          userRunCount: 1,
          currentRun: {
            runId: "run-1",
            input: {
              runId: "run-1",
              inputId: "in-1",
              excerpt: "first run",
              createdAt: "2026-12-22T16:49:21Z",
            },
          },
        },
      });
      h.accept(run1Done);

      // Realtime push transitions to run-2 and mergeThreadChange strips preview.currentRun
      // (leaving preview.userRunCount=1 unchanged, currentRun=undefined).
      const run2Push = makeThread({
        id: "task-1",
        version: "20",
        currentRunState: "running",
        progress: {
          section: "working",
          state: "working",
          runId: "run-2",
          runStartedAt: "2026-12-22T18:02:04Z",
          lastActivityAt: "2026-12-22T18:02:05Z",
        },
        preview: {
          userRunCount: 1,
        },
      });
      h.threadsById.set(run2Push.id, run2Push);
      h.service.projectThread(run2Push, run1Done);

      await setImmediate();
      assert.equal(previewReads, 1);
      assert.equal(h.threadsById.get("task-1")?.preview?.currentRun?.runId, "run-2");

      // Immediately starting Run 3 within the 3s cooldown must still refresh preview
      // because the cached preview only covers Run 2.
      const run2Now = h.threadsById.get("task-1")!;
      const run3Push = makeThread({
        id: "task-1",
        version: "30",
        currentRunState: "running",
        progress: {
          section: "working",
          state: "working",
          runId: "run-3",
          runStartedAt: "2026-12-22T18:02:06Z",
          lastActivityAt: "2026-12-22T18:02:06Z",
        },
        preview: {
          userRunCount: 2,
        },
      });
      h.threadsById.set(run3Push.id, run3Push);
      h.service.projectThread(run3Push, run2Now);
      await setImmediate();
      assert.equal(previewReads, 2);
    } finally {
      h.dispose();
    }
  });
});

describe("TaskProgressService task list pages", () => {
  const task = (id: string, state: "working" | "waiting" | "finished", hour: number, version = "1") =>
    makeThread({
      id,
      version,
      createdAt: `2026-12-12T${String(hour).padStart(2, "0")}:00:00Z`,
      progress: {
        section: state === "working" ? "working" : "needs_me",
        state,
        runId: `run-${id}`,
        lastActivityAt: `2026-12-12T${String(hour).padStart(2, "0")}:00:00Z`,
      },
    });
  const ids = (rows: readonly { readonly id: string }[]) => rows.map((row) => row.id);
  /** The order "进行中" shows its rows in. */
  const shownOrder = (h: ReturnType<typeof createService>) =>
    ids(h.rows("active").sort((left, right) =>
      compareActiveTaskOrder(left, right, { anchors: h.service.store.activeOrderAnchors })));

  /** A service whose reads are answered by cursor, with the first page already applied. */
  function paged(
    pages: Record<string, () => Promise<{ threads: Thread[]; nextCursor?: string }> | { threads: Thread[]; nextCursor?: string }>,
    first: Thread[],
    cursors: { active?: string; completed?: string },
  ) {
    const requests: { section: string; cursor?: string; limit: number }[] = [];
    const h = createService({
      preloaded: false,
      threadsByProgress: async ({ section, cursor, limit }) => {
        requests.push({ section, cursor, limit });
        const page = pages[cursor ?? ""];
        assert.ok(page, `unexpected cursor ${cursor}`);
        return page();
      },
    });
    h.firstPage(first, { cursors });
    const refresh = (next: Thread[], nextCursors: { active?: string; completed?: string }) =>
      h.firstPage(next, { cursors: nextCursors });
    return { h, requests, refresh };
  }

  it("keeps reconnect totals when an older badge read finishes after the directory", async () => {
    const counts = { needsMe: 0, working: 2, active: 2, done: 63, completed: 63, pinned: 0 };
    const stale = Promise.withResolvers<typeof counts>();
    const completed = Array.from({ length: 63 }, (_, i) => task(`c${i}`, "finished", 10));
    const head = [...completed.slice(0, 20), task("a1", "working", 11), task("a2", "working", 12)];
    const h = createService({
      preloaded: false,
      progressCounts: () => stale.promise,
      threadsByProgress: async ({ cursor, limit }) => {
        const start = Number(cursor);
        const end = start + limit;
        return { threads: completed.slice(start, end), nextCursor: end < 63 ? String(end) : "" };
      },
    });
    try {
      h.service.activateCounts();
      const snapshot = { counts, cursors: { completed: "20" } };
      h.firstPage(head, snapshot);
      stale.resolve({ ...counts, done: 20, completed: 20 });
      await setImmediate();
      assert.equal(h.service.store.counts.completed, 63);
      await h.service.loadMore("completed");
      h.firstPage(head, snapshot);
      await setImmediate();
      assert.equal(h.rows("completed").length, 40);
      await h.service.loadAll("completed");
      assert.equal(new Set(ids(h.rows("completed"))).size, 63);
      assert.equal(h.service.store.sections.completed.cursor, "");
      assert.equal(h.service.store.counts.active, 2);
    } finally {
      h.dispose();
    }
  });

  it("keeps loaded rows through a refresh and reads them again, so an ended Task leaves in-progress", async () => {
    const fresh = Promise.withResolvers<{ threads: Thread[]; nextCursor?: string }>();
    const { h, requests, refresh } = paged(
      {
        "a-2": () => ({ threads: [task("a-2", "working", 9), task("a-3", "working", 8)], nextCursor: "" }),
        "a-fresh": () => fresh.promise,
      },
      [task("a-1", "working", 10)],
      { active: "a-2" },
    );
    try {
      await h.service.loadMore("active");
      refresh([task("a-1", "working", 10)], { active: "a-fresh" });

      assert.deepEqual(shownOrder(h), ["a-1", "a-2", "a-3"]);
      // "a-2" ended while the connection was down, so the Server no longer lists it.
      fresh.resolve({ threads: [task("a-3", "working", 8, "2")], nextCursor: "" });
      await setImmediate();

      assert.deepEqual(requests.at(-1), { section: "active", cursor: "a-fresh", limit: 2 });
      assert.deepEqual(shownOrder(h), ["a-1", "a-3"]);
      assert.equal(h.service.store.sections.active.cursor, "");
      assert.equal(h.service.store.activeOrderAnchors["a-2"], undefined);
    } finally {
      h.dispose();
    }
  });

  it("keeps rows and cursor when reading them again fails", async () => {
    const { h, refresh } = paged(
      {
        "c-2": () => ({ threads: [task("c-2", "finished", 9)], nextCursor: "c-3" }),
        "c-fresh": () => Promise.reject(new Error("offline")),
      },
      [task("c-1", "finished", 10)],
      { completed: "c-2" },
    );
    try {
      await h.service.loadMore("completed");
      refresh([task("c-1", "finished", 10)], { completed: "c-fresh" });
      await setImmediate();

      const completed = h.service.store.sections.completed;
      assert.deepEqual(completed.ids, ["c-1", "c-2"]);
      assert.equal(completed.cursor, "c-3");
      assert.equal(completed.loading, false);
    } finally {
      h.dispose();
    }
  });

  it("serves a click made during a refresh after it, from the refreshed cursor and only once", async () => {
    const fresh = Promise.withResolvers<{ threads: Thread[]; nextCursor?: string }>();
    const { h, requests, refresh } = paged(
      {
        "c-2": () => ({ threads: [task("c-2", "finished", 9)], nextCursor: "c-3" }),
        "c-fresh": () => fresh.promise,
        "c-after": () => ({ threads: [task("c-3", "finished", 8)], nextCursor: "" }),
      },
      [task("c-1", "finished", 10)],
      { completed: "c-2" },
    );
    try {
      await h.service.loadMore("completed");
      refresh([task("c-1", "finished", 10)], { completed: "c-fresh" });
      await setImmediate();
      const clicks = [h.service.loadMore("completed"), h.service.loadMore("completed")];
      assert.equal(h.service.store.sections.completed.loading, true);
      fresh.resolve({ threads: [task("c-2", "finished", 9)], nextCursor: "c-after" });
      await Promise.all(clicks);

      assert.deepEqual(requests.map((request) => request.cursor), ["c-2", "c-fresh", "c-after"]);
      assert.deepEqual(h.service.store.sections.completed.ids, ["c-1", "c-2", "c-3"]);
      assert.equal(h.service.store.sections.completed.cursor, "");
      assert.equal(h.service.store.sections.completed.loading, false);
    } finally {
      h.dispose();
    }
  });

  it("stops loading a whole list at a failed page, reports it, and resumes from there", async () => {
    let failures = 1;
    const { h, requests } = paged(
      {
        "c-2": () => ({ threads: [task("c-2", "finished", 9)], nextCursor: "c-3" }),
        "c-3": () => {
          if (failures-- > 0) return Promise.reject(new Error("offline"));
          return { threads: [task("c-3", "finished", 8)], nextCursor: "" };
        },
      },
      [task("c-1", "finished", 10)],
      { completed: "c-2" },
    );
    try {
      await h.service.loadAll("completed");
      const completed = () => h.service.store.sections.completed;
      assert.equal(completed().error, "offline");
      assert.equal(completed().loading, false);
      assert.equal(completed().cursor, "c-3");
      assert.deepEqual(completed().ids, ["c-1", "c-2"]);

      await h.service.loadAll("completed");
      assert.equal(completed().error, "");
      assert.equal(completed().cursor, "");
      assert.deepEqual(completed().ids, ["c-1", "c-2", "c-3"]);
      assert.deepEqual(requests.map((request) => request.limit), [100, 100, 100]);
    } finally {
      h.dispose();
    }
  });

  it("reads all of in-progress for a surface that shows every running Task", async () => {
    const { h, requests } = paged(
      { "a-2": () => ({ threads: [task("a-2", "working", 9)], nextCursor: "" }) },
      [task("a-1", "waiting", 10)],
      { active: "a-2" },
    );
    try {
      const release = h.service.retainWorkingSectionConsumer();
      await setImmediate();

      assert.deepEqual(requests, [{ section: "active", cursor: "a-2", limit: 100 }]);
      assert.deepEqual(shownOrder(h), ["a-1", "a-2"]);
      release();
    } finally {
      h.dispose();
    }
  });

  it("reads the shown rows again in one request, however many of them other lists also hold", async () => {
    const all = [10, 9, 8, 7, 6, 5].map((hour) => task(`c-${hour}`, "finished", hour));
    const pinned = all.slice(1, 4).map((thread) => ({ ...thread, pinned: true }));
    const rows = [all[0]!, ...pinned, ...all.slice(4)];
    const limits: number[] = [];
    const h = createService({
      preloaded: false,
      threadsByProgress: async ({ cursor, limit }) => {
        limits.push(limit);
        const from = Number(cursor);
        return { threads: rows.slice(from, from + limit), nextCursor: from + limit < rows.length ? String(from + limit) : "" };
      },
    });
    const refresh = () => h.firstPage([rows[0]!, ...pinned], { cursors: { completed: "1" } });
    try {
      refresh();
      await h.service.loadMore("completed");
      const shown = [...h.service.store.sections.completed.ids];
      assert.equal(shown.length, rows.length);

      for (let round = 0; round < 2; round += 1) {
        limits.length = 0;
        refresh();
        await setImmediate();
        assert.deepEqual(limits, [5]);
        assert.deepEqual(h.service.store.sections.completed.ids, shown);
      }
    } finally {
      h.dispose();
    }
  });

  it("keeps every shown row when an open Task lies between the rows it reads again", async () => {
    const h = createService({
      preloaded: false,
      inUse: new Set(["c-2"]),
      threadsByProgress: async ({ cursor, limit }) => {
        const older = [task("c-2", "finished", 9), task("c-3", "finished", 8)];
        const from = cursor === "after-c-2" ? 1 : 0;
        const threads = older.slice(from, from + limit);
        return { threads, nextCursor: from + limit < older.length ? "after-c-2" : "" };
      },
    });
    try {
      h.firstPage([task("c-1", "finished", 10)], { cursors: { completed: "after-c-1" } });
      await h.service.loadMore("completed");
      // A push makes the open Task known on its own, not through the later page.
      h.accept(task("c-2", "finished", 9, "2"));
      h.firstPage([task("c-1", "finished", 10)], { cursors: { completed: "after-c-1" } });
      await setImmediate();

      assert.deepEqual(h.service.store.sections.completed.ids, ["c-1", "c-2", "c-3"]);
    } finally {
      h.dispose();
    }
  });

  it("puts a Task on top when it runs again after a page showed that it had ended", async () => {
    const { h } = paged(
      { "c-2": () => ({ threads: [task("a-2", "finished", 9, "2")], nextCursor: "" }) },
      [task("a-1", "working", 11), task("a-2", "working", 8), task("c-1", "finished", 10)],
      { completed: "c-2" },
    );
    try {
      await h.service.loadMore("completed");
      assert.deepEqual(shownOrder(h), ["a-1"]);
      h.accept(task("a-2", "working", 12, "3"));
      assert.deepEqual(shownOrder(h), ["a-2", "a-1"]);
    } finally {
      h.dispose();
    }
  });

  it("keeps a row that changed while its page was read again", async () => {
    const fresh = Promise.withResolvers<{ threads: Thread[]; nextCursor?: string }>();
    const { h, refresh } = paged(
      {
        "a-2": () => ({ threads: [task("a-2", "working", 9)], nextCursor: "" }),
        "a-fresh": () => fresh.promise,
      },
      [task("a-1", "working", 10)],
      { active: "a-2" },
    );
    try {
      await h.service.loadMore("active");
      refresh([task("a-1", "working", 10)], { active: "a-fresh" });
      h.accept(task("a-2", "working", 11, "2"));
      fresh.resolve({ threads: [], nextCursor: "" });
      await setImmediate();

      assert.deepEqual(h.service.store.sections.active.ids, ["a-2", "a-1"]);
    } finally {
      h.dispose();
    }
  });

  it("does not bring a deleted Task back from a page read before the deletion", async () => {
    const page = Promise.withResolvers<{ threads: Thread[]; nextCursor?: string }>();
    const { h } = paged(
      { "c-2": () => page.promise },
      [task("c-1", "finished", 10)],
      { completed: "c-2" },
    );
    try {
      const loading = h.service.loadMore("completed");
      await setImmediate();
      h.forget("c-2");
      page.resolve({ threads: [task("c-2", "finished", 9), task("c-3", "finished", 8)], nextCursor: "" });
      await loading;

      assert.deepEqual(h.service.store.sections.completed.ids, ["c-1", "c-3"]);
    } finally {
      h.dispose();
    }
  });

  it("re-reads an open conversation's Task that the refresh no longer lists as in-progress", async () => {
    const stale = task("opened", "working", 9);
    const h = createService({
      preloaded: false,
      inUse: new Set(["opened"]),
      thread: async () => task("opened", "finished", 12, "2"),
    });
    try {
      h.firstPage([stale], { cursors: {} });
      h.firstPage([], { cursors: {} });
      await setImmediate();

      assert.deepEqual(h.service.store.sections.active.ids, []);
      assert.deepEqual(h.service.store.sections.completed.ids, ["opened"]);
    } finally {
      h.dispose();
    }
  });

  it("re-reads an open conversation's Task that its later page no longer lists as in-progress", async () => {
    let page = { threads: [task("opened", "working", 9)], nextCursor: "" };
    const h = createService({
      preloaded: false,
      inUse: new Set(["opened"]),
      threadsByProgress: async () => page,
      thread: async () => ({ ...task("opened", "working", 9, "2"), status: "closed" }),
    });
    try {
      h.firstPage([task("a-1", "working", 10)], { cursors: { active: "a-2" } });
      await h.service.loadMore("active");
      assert.deepEqual(h.service.store.sections.active.ids, ["a-1", "opened"]);

      page = { threads: [], nextCursor: "" };
      h.firstPage([task("a-1", "working", 10)], { cursors: { active: "a-2" } });
      await setImmediate();
      assert.deepEqual(h.service.store.sections.active.ids, ["a-1"]);
    } finally {
      h.dispose();
    }
  });

  it("updates active and completed counts during applyDirectorySnapshot while pinning only protects pinned, then reconciles pinned on endPinChange", async () => {
    let countsReads = 0;
    const h = createService({
      preloaded: false,
      progressCounts: async () => {
        countsReads += 1;
        return {
          needsMe: 1,
          working: 1,
          done: 120,
          active: 2,
          completed: 120,
          pinned: 3,
        } as never;
      },
    });
    try {
      const d1 = makeThread({
        id: "d-1",
        progress: { section: "done", state: "finished", runId: "r-1", lastActivityAt: "2026-12-12T10:00:00Z" },
      });
      h.firstPage([d1], {
        cursors: {},
        counts: { needsMe: 0, working: 0, done: 20, active: 0, completed: 20, pinned: 2 },
      });
      h.service.beginPinChange("d-1");
      h.service.store.counts.pinned = 3;

      h.firstPage([d1], {
        cursors: { completed: "c-2" },
        counts: { needsMe: 1, working: 1, done: 120, active: 2, completed: 120, pinned: 2 },
      });
      assert.equal(h.service.store.counts.active, 2);
      assert.equal(h.service.store.counts.completed, 120);
      assert.equal(h.service.store.counts.working, 1);
      assert.equal(h.service.store.counts.needs_me, 1);
      assert.equal(h.service.store.counts.done, 120);
      assert.equal(h.service.store.counts.pinned, 3);

      h.service.endPinChange("d-1");
      await setImmediate();
      assert.equal(countsReads, 1);
      assert.equal(h.service.store.counts.pinned, 3);
    } finally {
      h.dispose();
    }
  });

  it("updates active, completed, and pinned counts during applyDirectorySnapshot while markDone only protects needs_me and done, then reconciles after markDone settles", async () => {
    const markGate = Promise.withResolvers<NonNullable<Thread["progress"]>>();
    let countsReads = 0;
    const h = createService({
      preloaded: false,
      markThreadDone: () => markGate.promise,
      progressCounts: async () => {
        countsReads += 1;
        return {
          needsMe: 4,
          working: 2,
          done: 116,
          active: 3,
          completed: 120,
          pinned: 2,
        } as never;
      },
    });
    try {
      const target = makeThread({
        id: "done-unread",
        progress: {
          section: "needs_me",
          state: "finished",
          runId: "r-unread",
          canMarkDone: true,
          canUnmarkDone: false,
          lastActivityAt: "2026-12-12T10:00:00Z",
        },
      });
      h.firstPage([target], {
        cursors: {},
        counts: { needsMe: 5, working: 0, done: 15, active: 0, completed: 20, pinned: 1 },
      });

      const marking = h.service.markDone(target, true);
      assert.equal(h.service.store.counts.needs_me, 4);
      assert.equal(h.service.store.counts.done, 16);

      h.firstPage([target], {
        cursors: { completed: "c-2" },
        counts: { needsMe: 5, working: 2, done: 115, active: 3, completed: 120, pinned: 2 },
      });
      assert.equal(h.service.store.counts.active, 3);
      assert.equal(h.service.store.counts.completed, 120);
      assert.equal(h.service.store.counts.working, 2);
      assert.equal(h.service.store.counts.pinned, 2);
      // Optimistic needs_me / done stay protected until markDone finishes.
      assert.equal(h.service.store.counts.needs_me, 4);
      assert.equal(h.service.store.counts.done, 16);

      markGate.resolve({
        section: "done",
        state: "finished",
        runId: "r-unread",
        canMarkDone: false,
        canUnmarkDone: true,
        lastActivityAt: "2026-12-12T10:00:00Z",
      });
      await marking;
      await setImmediate();
      assert.equal(countsReads, 1);
      assert.equal(h.service.store.counts.needs_me, 4);
      assert.equal(h.service.store.counts.done, 116);
    } finally {
      h.dispose();
    }
  });

  it("hydrates cached counts without a cursor on fromCache: true, ignores invalid/absent cached keys, and updates counts symmetrically on live arrivals", () => {
    const h = createService({ preloaded: false });
    try {
      const a1 = makeThread({
        id: "a-1",
        progress: { section: "working", state: "working", runId: "r-a1", lastActivityAt: "2026-12-12T10:01:00Z" },
      });
      const c1 = makeThread({
        id: "c-1",
        progress: { section: "done", state: "finished", runId: "r-c1", lastActivityAt: "2026-12-12T10:00:00Z" },
      });
      h.firstPage([a1, c1], {
        cursors: {},
        counts: { active: 5, completed: 120, working: 5, needs_me: 0, done: 120, pinned: 1 },
        fromCache: true,
      });
      assert.equal(h.service.store.counts.active, 5);
      assert.equal(h.service.store.counts.completed, 120);
      assert.equal(h.service.store.sections.completed.cursor, "");
      assert.equal(h.service.store.sections.completed.loaded, false);

      // A new live task arrives as active -> increments active/working symmetrically before completion.
      const liveActive = makeThread({
        id: "live-1",
        progress: { section: "working", state: "working", runId: "r-live", lastActivityAt: "2026-12-12T10:05:00Z" },
      });
      h.accept(liveActive);
      assert.equal(h.service.store.counts.active, 6);
      assert.equal(h.service.store.counts.working, 6);

      // When it finishes, active/working return cleanly to 5 (never drifting to 4) and completed reaches 121.
      const liveDone = makeThread({
        id: "live-1",
        progress: { section: "done", state: "finished", runId: "r-live", lastActivityAt: "2026-12-12T10:06:00Z" },
      });
      h.accept(liveDone);
      assert.equal(h.service.store.counts.active, 5);
      assert.equal(h.service.store.counts.working, 5);
      assert.equal(h.service.store.counts.completed, 121);
      assert.equal(h.service.store.counts.done, 121);

      // A fast task arriving already finished increments completed/done directly.
      const fastDone = makeThread({
        id: "live-fast",
        progress: { section: "done", state: "finished", runId: "r-fast", lastActivityAt: "2026-12-12T10:07:00Z" },
      });
      h.accept(fastDone);
      assert.equal(h.service.store.counts.completed, 122);
      assert.equal(h.service.store.counts.done, 122);
    } finally {
      h.dispose();
    }

    const legacy = createService({ preloaded: false });
    try {
      const c1 = makeThread({
        id: "c-1",
        progress: { section: "done", state: "finished", runId: "r-c1", lastActivityAt: "2026-12-12T10:00:00Z" },
      });
      legacy.firstPage([c1], {
        cursors: {},
        counts: { completed: Number.NaN, active: Number.POSITIVE_INFINITY, working: -3 },
        fromCache: true,
      });
      assert.equal(legacy.service.store.counts.completed, undefined);
      assert.equal(legacy.service.store.counts.active, undefined);
      assert.equal(legacy.service.store.counts.working, 0);
    } finally {
      legacy.dispose();
    }
  });

  it("allows refreshCounts during pinning to update active and completed while protecting optimistic pinned even across endPinChange", async () => {
    const midPinRead = Promise.withResolvers<never>();
    let reads = 0;
    const h = createService({
      preloaded: false,
      progressCounts: async () => {
        reads += 1;
        if (reads === 1) return midPinRead.promise;
        return {
          needsMe: 1,
          working: 2,
          done: 120,
          active: 3,
          completed: 120,
          pinned: 4,
        } as never;
      },
    });
    try {
      h.service.activateCounts();
      // Wait for initial activateCounts read to begin (reads === 1).
      assert.equal(reads, 1);
      h.service.store.counts = {
        needs_me: 2,
        working: 0,
        done: 10,
        active: 0,
        completed: 10,
        pinned: 3,
      };
      // Start pin while initial read is in flight, then resolve stale read during pinning.
      h.service.beginPinChange("t-1");
      h.service.store.counts.pinned = 4;

      midPinRead.resolve({
        needsMe: 1,
        working: 2,
        done: 120,
        active: 3,
        completed: 120,
        pinned: 3,
      } as never);
      await setImmediate();

      assert.equal(h.service.store.counts.active, 3);
      assert.equal(h.service.store.counts.completed, 120);
      assert.equal(h.service.store.counts.pinned, 4);

      // Now trigger a new refreshCounts() WHILE pinning is STILL active: it must NOT be blocked!
      const secondMidPin = Promise.withResolvers<never>();
      let secondReadCalls = 0;
      const h2 = createService({
        preloaded: false,
        progressCounts: async () => {
          secondReadCalls += 1;
          if (secondReadCalls === 1) {
            return { needsMe: 0, working: 0, done: 20, active: 0, completed: 20, pinned: 2 } as never;
          }
          if (secondReadCalls === 2) return secondMidPin.promise;
          return { needsMe: 0, working: 3, done: 125, active: 3, completed: 125, pinned: 3 } as never;
        },
      });
      try {
        h2.service.activateCounts();
        await setImmediate();
        assert.equal(secondReadCalls, 1);

        h2.service.beginPinChange("t-pin");
        h2.service.store.counts.pinned = 3;

        // Refresh triggered during pinning fires immediately rather than short-circuiting.
        const midRefresh = h2.service.refreshCounts();
        assert.equal(secondReadCalls, 2);

        // Even if endPinChange completes BEFORE the mid-pin read resolves, the stale mid-pin read
        // must NOT clobber optimistic pinned, and endPinChange's queued refresh reconciles pinned.
        h2.service.endPinChange("t-pin");
        secondMidPin.resolve({
          needsMe: 0,
          working: 3,
          done: 125,
          active: 3,
          completed: 125,
          pinned: 2,
        } as never);
        await midRefresh;
        await setImmediate();

        assert.equal(secondReadCalls, 3);
        assert.equal(h2.service.store.counts.active, 3);
        assert.equal(h2.service.store.counts.completed, 125);
        assert.equal(h2.service.store.counts.pinned, 3);
      } finally {
        h2.dispose();
      }

      h.service.endPinChange("t-1");
      await setImmediate();
      assert.equal(reads, 2);
      assert.equal(h.service.store.counts.pinned, 4);
    } finally {
      h.dispose();
    }
  });

  it("reverts optimistic markDone counts on failure and reconciles even without concurrent snapshot or activation", async () => {
    let countsReads = 0;
    const h = createService({
      preloaded: false,
      markThreadDone: async () => {
        throw new Error("network down");
      },
      progressCounts: async () => {
        countsReads += 1;
        return {
          needsMe: 5,
          working: 0,
          done: 15,
          active: 0,
          completed: 20,
          pinned: 0,
        } as never;
      },
    });
    try {
      const target = makeThread({
        id: "unread-fail",
        progress: {
          section: "needs_me",
          state: "finished",
          runId: "r-fail",
          canMarkDone: true,
          canUnmarkDone: false,
          lastActivityAt: "2026-12-12T10:00:00Z",
        },
      });
      h.firstPage([target], {
        cursors: {},
        counts: { needsMe: 5, working: 0, done: 15, active: 0, completed: 20, pinned: 0 },
      });

      await h.service.markDone(target, true);
      await setImmediate();
      assert.equal(h.service.store.counts.needs_me, 5);
      assert.equal(h.service.store.counts.done, 15);
      assert.equal(countsReads, 1);
    } finally {
      h.dispose();
    }
  });

  it("reconciles dirty counts on activate() when updates arrived after deferred directory loaded", async () => {
    let countsReads = 0;
    const h = createService({
      preloaded: false,
      progressCounts: async () => {
        countsReads += 1;
        return {
          needsMe: 0,
          working: 1,
          done: 21,
          active: 1,
          completed: 21,
          pinned: 0,
        } as never;
      },
    });
    try {
      const c1 = makeThread({
        id: "c-1",
        progress: { section: "done", state: "finished", runId: "r-c1", lastActivityAt: "2026-12-12T10:00:00Z" },
      });
      // Simulates deferred network directory load while right rail is still collapsed (not activated).
      h.firstPage([c1], {
        cursors: { completed: "c-2" },
        counts: { needsMe: 0, working: 0, done: 20, active: 0, completed: 20, pinned: 0 },
      });
      assert.equal(countsReads, 0);

      // Realtime change arrives before activate(): updates counts optimistically without eager network call.
      h.accept(
        makeThread({
          id: "live-2",
          progress: { section: "working", state: "working", runId: "r-2", lastActivityAt: "2026-12-12T10:05:00Z" },
        }),
      );
      assert.equal(countsReads, 0);
      assert.equal(h.service.store.counts.active, 1);

      // Opening the rail activates the service and reconciles the dirty counts.
      h.service.activate();
      await setImmediate();
      assert.equal(countsReads, 1);
      assert.equal(h.service.store.counts.completed, 21);
    } finally {
      h.dispose();
    }
  });
});
