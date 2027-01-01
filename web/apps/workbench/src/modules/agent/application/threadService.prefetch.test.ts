import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleNumber(n){return String(n);} export function formatLocaleDateTime(v){return String(v ?? '');} export function getDokodLocale(){return 'en';}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast = { error(){}, success(){} };";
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

const {
  ThreadService,
  DEFAULT_DIALOGUE_OLDER_PAGE_SIZE,
  DEFAULT_OUTLINE_OLDER_PAGE_SIZE,
} = await import("./threadService.ts");

function flushAsync(turns = 10): Promise<void> {
  return new Promise((resolve) => {
    let remaining = turns;
    const step = () => {
      if (remaining <= 0) {
        resolve();
        return;
      }
      remaining -= 1;
      setTimeout(step, 5);
    };
    step();
  });
}

function makeToolCallMessages(
  threadId: string,
  runId: string,
  prefix: string,
  count: number,
  startOrdinal: number,
) {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index}`,
    threadId,
    runId,
    role: "assistant",
    kind: "tool_call",
    status: "completed",
    ordinal: String(startOrdinal + index),
  }));
}

function makeTextMessages(
  threadId: string,
  prefix: string,
  count: number,
  startOrdinal: number,
) {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index}`,
    threadId,
    role: index % 2 === 0 ? "user" : "assistant",
    kind: "text",
    status: "completed",
    ordinal: String(startOrdinal + index),
    textBody: { text: `${prefix}-${index}` },
  }));
}

describe("ThreadService older-history prefetch budget & loop prevention (P0-1)", () => {
  it("prefetches one outline page per call up to three, and never reads a cursor twice", async () => {
    const thread = { id: "thread-full-tools", title: "Task", status: "open", origin: "task" };
    const completedRun = { run: { id: "run-1", state: "completed" } };
    const finalReply = {
      id: "final-reply",
      threadId: thread.id,
      runId: "run-1",
      role: "assistant",
      kind: "text",
      status: "completed",
      ordinal: "1000",
      textBody: { text: "Done." },
    };

    const pages: Record<string, { messages: unknown[]; nextHistoryCursor: string; hasMore: boolean }> = {
      c1: { messages: makeToolCallMessages(thread.id, "run-1", "p1", DEFAULT_OUTLINE_OLDER_PAGE_SIZE, 500), nextHistoryCursor: "c2", hasMore: true },
      c2: { messages: makeToolCallMessages(thread.id, "run-1", "p2", DEFAULT_OUTLINE_OLDER_PAGE_SIZE, 400), nextHistoryCursor: "c3", hasMore: true },
      c3: { messages: makeToolCallMessages(thread.id, "run-1", "p3", DEFAULT_OUTLINE_OLDER_PAGE_SIZE, 300), nextHistoryCursor: "c4", hasMore: true },
      c4: { messages: makeToolCallMessages(thread.id, "run-1", "p4", DEFAULT_OUTLINE_OLDER_PAGE_SIZE, 200), nextHistoryCursor: "c5", hasMore: true },
      c5: { messages: makeToolCallMessages(thread.id, "run-1", "p5", DEFAULT_OUTLINE_OLDER_PAGE_SIZE, 100), nextHistoryCursor: "", hasMore: false },
    };

    const requests: Array<{ cursor: string | undefined; pageSize: number | undefined }> = [];
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async (
          _id: string,
          cursor?: string,
          _signal?: AbortSignal,
          options?: { pageSize?: number; viewMode?: string },
        ) => {
          requests.push({ cursor, pageSize: options?.pageSize });
          if (!cursor) {
            return {
              thread,
              changeCursor: "10",
              runs: [completedRun],
              interactions: [],
              messages: [finalReply],
              hasMore: true,
              nextHistoryCursor: "c1",
            };
          }
          const page = pages[cursor];
          assert.ok(page, `unexpected cursor ${cursor}`);
          return {
            thread,
            changeCursor: "10",
            runs: [completedRun],
            interactions: [],
            messages: page.messages,
            hasMore: page.hasMore,
            nextHistoryCursor: page.nextHistoryCursor,
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        acquireDemand: async () => undefined,
        releaseDemand: async () => undefined,
        changes: async () => ({
          changes: [],
          afterCursor: "10",
          throughCursor: "10",
          hasMore: false,
        }),
      } as never,
      thread as never,
      "client",
      () => undefined,
      () => undefined,
    );

    try {
      await service.open(thread as never, undefined, "outline");
      requests.length = 0;

      const cursors = () => requests.map((r) => r.cursor);
      service.prefetchOlder();
      await flushAsync();
      assert.deepEqual(cursors(), ["c1"]);

      for (let call = 0; call < 4; call += 1) {
        service.prefetchOlder();
        await flushAsync();
      }
      assert.deepEqual(cursors(), ["c1", "c2", "c3"], "three buffered pages are the cap");
      assert.ok(
        requests.every((r) => r.pageSize === DEFAULT_OUTLINE_OLDER_PAGE_SIZE),
        `expected every outline prefetch to use the default page size, got ${JSON.stringify(requests)}`,
      );

      while (service.store.hasMore) {
        await service.older();
        await flushAsync();
      }
      assert.deepEqual(cursors(), ["c1", "c2", "c3", "c4", "c5"]);
    } finally {
      service.dispose();
    }
  });

  describe("steps of a finished Run", () => {
    const thread = { id: "thread-many-tools", title: "Task", status: "open", origin: "task" };
    const completedRun = { run: { id: "run-many", state: "completed" } };
    const text = (id: string, role: string, ordinal: number) => ({
      id, threadId: thread.id, runId: "run-many", role, kind: "text", status: "completed",
      ordinal: String(ordinal), textBody: { text: id },
    });
    const steps = makeToolCallMessages(thread.id, "run-many", "tool", 150, 2);

    function openTask(runSteps: (after: string | undefined) => Promise<{ messages: unknown[]; nextAfter?: string }>) {
      const reads: Array<{ viewMode?: string }> = [];
      const service = new ThreadService(
        {
          thread: async () => thread,
          snapshot: async (_id: string, _cursor?: string, _signal?: AbortSignal, options?: { viewMode?: string }) => {
            reads.push({ viewMode: options?.viewMode });
            return {
              thread,
              changeCursor: "10",
              runs: [completedRun],
              interactions: [],
              messages: [text("request", "user", 1), steps[0], text("reply", "assistant", 152)],
              omittedStepRunIds: ["run-many"],
              hasMore: false,
              nextHistoryCursor: "",
            };
          },
          runSteps: async (_id: string, runId: string, after: string | undefined) => {
            assert.equal(runId, "run-many");
            return runSteps(after);
          },
          queuedInputs: async () => ({ queuedInputs: [] }),
          acquireDemand: async () => undefined,
          releaseDemand: async () => undefined,
          changes: async () => ({ changes: [], afterCursor: "10", throughCursor: "10", hasMore: false }),
        } as never,
        thread as never,
        "client",
        () => undefined,
        () => undefined,
      );
      return { service, reads };
    }
    const ids = (service: InstanceType<typeof ThreadService>) => service.store.messages.map((m) => m.id);

    it("opens on one read and leaves the steps until the Run is unfolded", async () => {
      const asked: Array<string | undefined> = [];
      const { service, reads } = openTask(async (after) => {
        asked.push(after);
        return after ? { messages: steps.slice(100) } : { messages: steps.slice(0, 100), nextAfter: "101" };
      });
      try {
        await service.open(thread as never);
        await flushAsync();
        assert.deepEqual(reads, [{ viewMode: "outline" }]);
        assert.deepEqual(ids(service), ["request", "tool-0", "reply"]);
        assert.deepEqual(service.store.omittedSteps, { "run-many": "unloaded" });
        assert.deepEqual(asked, []);

        const load = service.loadRunSteps("run-many");
        void service.loadRunSteps("run-many");
        assert.deepEqual(service.store.omittedSteps, { "run-many": "loading" });
        await load;
        assert.deepEqual(asked, [undefined, "101"], "a second unfold joins the read under way");
        assert.deepEqual(ids(service), ["request", ...steps.map((m) => m.id), "reply"]);
        assert.deepEqual(service.store.omittedSteps, {});

        // Re-reading the conversation brings the outline back; the steps already read stay.
        await service.refresh();
        assert.equal(service.store.messages.length, 152);
        assert.deepEqual(service.store.omittedSteps, {});
        await service.loadRunSteps("run-many");
        assert.equal(asked.length, 2);
      } finally {
        service.dispose();
      }
    });

    it("keeps a failed read for the owner to retry", async () => {
      let fail = true;
      const { service } = openTask(async () => {
        if (fail) throw new Error("offline");
        return { messages: steps };
      });
      try {
        await service.open(thread as never);
        await service.loadRunSteps("run-many");
        assert.deepEqual(service.store.omittedSteps, { "run-many": "failed" });
        assert.deepEqual(ids(service), ["request", "tool-0", "reply"]);
        fail = false;
        await service.loadRunSteps("run-many");
        assert.deepEqual(service.store.omittedSteps, {});
        assert.equal(service.store.messages.length, 152);
      } finally {
        service.dispose();
      }
    });
  });

  it("stops prefetching with zero retries when an incoming page exceeds message budget and is discarded", async () => {
    const thread = { id: "thread-over-budget", title: "Task", status: "open", origin: "task" };
    const completedRun = { run: { id: "run-2", state: "completed" } };
    const finalReply = {
      id: "final-reply-2",
      threadId: thread.id,
      runId: "run-2",
      role: "assistant",
      kind: "text",
      status: "completed",
      ordinal: "1000",
      textBody: { text: "Done." },
    };

    // c1 (85) + c2 (85) = 170; 170 + 30 <= 200 so c3 is requested, but server returns 35 msgs
    // (170 + 35 = 205 > 200) -> capPrefetchedPages discards c3. Must NOT loop re-fetching c3!
    const pages: Record<string, { messages: unknown[]; nextHistoryCursor: string; hasMore: boolean }> = {
      c1: { messages: makeToolCallMessages(thread.id, "run-2", "p1", 85, 500), nextHistoryCursor: "c2", hasMore: true },
      c2: { messages: makeToolCallMessages(thread.id, "run-2", "p2", 85, 400), nextHistoryCursor: "c3", hasMore: true },
      c3: { messages: makeToolCallMessages(thread.id, "run-2", "p3", 35, 300), nextHistoryCursor: "c4", hasMore: true },
      c4: { messages: makeToolCallMessages(thread.id, "run-2", "p4", 20, 200), nextHistoryCursor: "", hasMore: false },
    };

    const requestedCursors: string[] = [];
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async (_id: string, cursor?: string) => {
          if (!cursor) {
            return {
              thread,
              changeCursor: "10",
              runs: [completedRun],
              interactions: [],
              messages: [finalReply],
              hasMore: true,
              nextHistoryCursor: "c1",
            };
          }
          requestedCursors.push(cursor);
          const page = pages[cursor]!;
          return {
            thread,
            changeCursor: "10",
            runs: [completedRun],
            interactions: [],
            messages: page.messages,
            hasMore: page.hasMore,
            nextHistoryCursor: page.nextHistoryCursor,
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        acquireDemand: async () => undefined,
        releaseDemand: async () => undefined,
        changes: async () => ({
          changes: [],
          afterCursor: "10",
          throughCursor: "10",
          hasMore: false,
        }),
      } as never,
      thread as never,
      "client",
      () => undefined,
      () => undefined,
    );

    try {
      await service.open(thread as never, undefined, "outline");
      requestedCursors.length = 0;

      for (let call = 0; call < 3; call += 1) {
        service.prefetchOlder(30);
        await flushAsync();
      }

      assert.deepEqual(
        requestedCursors,
        ["c1", "c2", "c3"],
        "must stop immediately after over-budget page c3 is discarded instead of re-fetching c3",
      );

      // Even subsequent external prefetchOlder calls must not re-request c3 while buffer tail is unchanged.
      service.prefetchOlder(30);
      await flushAsync();
      assert.deepEqual(requestedCursors, ["c1", "c2", "c3"]);
    } finally {
      service.dispose();
    }
  });

  it("enforces dialogue-mode 20-message page size and 50-message prefetch cap, and clamps post-older prefetch", async () => {
    const thread = { id: "thread-dialogue", title: "Assistant", status: "open", origin: "router" };
    const latest = [
      {
        id: "final-reply-rec",
        threadId: thread.id,
        runId: "run-rec",
        role: "assistant",
        kind: "text",
        status: "completed",
        ordinal: "1000",
        textBody: { text: "Done." },
      },
    ];
    const pages: Record<string, { messages: unknown[]; nextHistoryCursor: string; hasMore: boolean }> = {
      d1: { messages: makeTextMessages(thread.id, "d1", 20, 800), nextHistoryCursor: "d2", hasMore: true },
      d2: { messages: makeTextMessages(thread.id, "d2", 20, 700), nextHistoryCursor: "d3", hasMore: true },
      d3: { messages: makeTextMessages(thread.id, "d3", 20, 600), nextHistoryCursor: "d4", hasMore: true },
      d4: { messages: makeTextMessages(thread.id, "d4", 20, 500), nextHistoryCursor: "", hasMore: false },
    };

    const requests: Array<{ cursor: string; pageSize: number | undefined }> = [];
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async (
          _id: string,
          cursor?: string,
          _signal?: AbortSignal,
          options?: { pageSize?: number },
        ) => {
          if (!cursor) {
            return {
              thread,
              changeCursor: "10",
              runs: [],
              interactions: [],
              messages: latest,
              hasMore: true,
              nextHistoryCursor: "d1",
            };
          }
          requests.push({ cursor, pageSize: options?.pageSize });
          const page = pages[cursor]!;
          return {
            thread,
            changeCursor: "10",
            runs: [],
            interactions: [],
            messages: page.messages,
            hasMore: page.hasMore,
            nextHistoryCursor: page.nextHistoryCursor,
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        acquireDemand: async () => undefined,
        releaseDemand: async () => undefined,
        changes: async () => ({
          changes: [],
          afterCursor: "10",
          throughCursor: "10",
          hasMore: false,
        }),
      } as never,
      thread as never,
      "client",
      () => undefined,
      () => undefined,
    );

    try {
      assert.equal(DEFAULT_DIALOGUE_OLDER_PAGE_SIZE, 20);
      await service.open(thread as never, undefined, "dialogue");
      requests.length = 0;

      // 1st prefetch -> d1 (20 msgs), no auto-chaining in dialogue mode.
      service.prefetchOlder();
      await flushAsync();
      assert.deepEqual(requests, [{ cursor: "d1", pageSize: 20 }]);

      // 2nd prefetch -> d2 (total 40 <= 50).
      service.prefetchOlder();
      await flushAsync();
      assert.deepEqual(requests, [
        { cursor: "d1", pageSize: 20 },
        { cursor: "d2", pageSize: 20 },
      ]);

      // 3rd prefetch -> 40 + 20 = 60 > 50, must NOT request d3.
      service.prefetchOlder();
      await flushAsync();
      assert.deepEqual(requests, [
        { cursor: "d1", pageSize: 20 },
        { cursor: "d2", pageSize: 20 },
      ]);

      // Even if a caller asks older({ pageSize: 200 }), it consumes buffered d1+d2 (40),
      // tops up d3 for the remaining 160 messages, and clamps follow-up background
      // prefetch d4 back to dialogue's 20-message page size.
      await service.older({ pageSize: 200 });
      await flushAsync();
      assert.deepEqual(requests, [
        { cursor: "d1", pageSize: 20 },
        { cursor: "d2", pageSize: 20 },
        { cursor: "d3", pageSize: 160 },
        { cursor: "d4", pageSize: 20 },
      ]);
    } finally {
      service.dispose();
    }
  });

  it("B1: consecutive explicit older({ pageSize: 200 }) calls deliver full requested pages across smaller background prefetches", async () => {
    const thread = { id: "thread-b1-large-pages", title: "Long Task", status: "open", origin: "task" };
    const completedRun = { run: { id: "run-b1", state: "completed" } };
    const totalHistory = 900;
    const allOlder = makeTextMessages(thread.id, "hist", totalHistory, 1).reverse();
    const latest = makeTextMessages(thread.id, "latest", 5, 2000);

    const requests: Array<{ cursor: string; pageSize: number }> = [];
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async (
          _id: string,
          cursor?: string,
          _signal?: AbortSignal,
          options?: { pageSize?: number },
        ) => {
          if (!cursor) {
            return {
              thread,
              changeCursor: "10",
              runs: [completedRun],
              interactions: [],
              messages: latest,
              hasMore: true,
              nextHistoryCursor: "offset:0",
            };
          }
          const pageSize = options?.pageSize ?? 30;
          requests.push({ cursor, pageSize });
          const offset = Number(cursor.replace("offset:", ""));
          const slice = allOlder.slice(offset, offset + pageSize).reverse();
          const nextOffset = offset + slice.length;
          const hasMore = nextOffset < allOlder.length;
          return {
            thread,
            changeCursor: "10",
            runs: [completedRun],
            interactions: [],
            messages: slice,
            hasMore,
            nextHistoryCursor: hasMore ? `offset:${nextOffset}` : "",
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        acquireDemand: async () => undefined,
        releaseDemand: async () => undefined,
        changes: async () => ({
          changes: [],
          afterCursor: "10",
          throughCursor: "10",
          hasMore: false,
        }),
      } as never,
      thread as never,
      "client",
      () => undefined,
      () => undefined,
    );

    try {
      await service.open(thread as never, undefined, "outline");
      requests.length = 0;

      // Call older({ pageSize: 200 }) 4 times in a row while
      // default-size background prefetch runs between calls.
      for (let call = 1; call <= 4; call += 1) {
        const before = service.store.messages.length;
        await service.older({ pageSize: 200 });
        const added = service.store.messages.length - before;
        assert.equal(
          added,
          200,
          `call #${call}: expected explicit older({ pageSize: 200 }) to deliver 200 messages, got ${added}`,
        );
        // Allow background prefetch to populate default-size page(s) before next explicit large call.
        await flushAsync(4);
      }

      assert.equal(service.store.messages.length, 5 + 800);
      // Zero duplicate cursor requests across the entire 800-message walk.
      const cursors = requests.map((r) => r.cursor);
      assert.equal(
        new Set(cursors).size,
        cursors.length,
        `expected zero duplicate cursor requests, got ${JSON.stringify(cursors)}`,
      );
      // Background prefetch after the 4th call (offset:800) must still use the default page size.
      const postCall4Prefetches = requests.filter((r) => r.cursor === "offset:800");
      assert.equal(postCall4Prefetches.length, 1);
      assert.equal(postCall4Prefetches[0]!.pageSize, DEFAULT_OUTLINE_OLDER_PAGE_SIZE);
    } finally {
      service.dispose();
    }
  });

  it("I1: pauseLive(true) / trimHeldMessages strictly enforces the 200-message prefetch cap without truncating a 210-message page", async () => {
    const thread = { id: "thread-i1-trim", title: "Task Trim", status: "open", origin: "task" };
    const completedRun = { run: { id: "run-i1", state: "completed" } };
    // Start with 150 recent messages so adding a 210-message page
    // pushes canonicalMessages to 360 (> HELD_MESSAGES_TRIM_THRESHOLD = 200).
    const initialRecent = [
      {
        id: "final-reply-i1",
        threadId: thread.id,
        runId: "run-i1",
        role: "assistant",
        kind: "text",
        status: "completed",
        ordinal: "999",
        textBody: { text: "Done." },
      },
      ...makeTextMessages(thread.id, "recent", 149, 1000),
    ];
    const pages: Record<string, { messages: unknown[]; nextHistoryCursor: string; hasMore: boolean }> = {
      t1: { messages: makeToolCallMessages(thread.id, "run-i1", "t1", 210, 300), nextHistoryCursor: "t4", hasMore: true },
      t4: { messages: makeTextMessages(thread.id, "t4", 20, 200), nextHistoryCursor: "", hasMore: false },
    };

    const requests: string[] = [];
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async (_id: string, cursor?: string) => {
          if (!cursor) {
            return {
              thread,
              changeCursor: "10",
              runs: [completedRun],
              interactions: [],
              messages: initialRecent,
              hasMore: true,
              nextHistoryCursor: "t1",
            };
          }
          requests.push(cursor);
          const page = pages[cursor]!;
          return {
            thread,
            changeCursor: "10",
            runs: [completedRun],
            interactions: [],
            messages: page.messages,
            hasMore: page.hasMore,
            nextHistoryCursor: page.nextHistoryCursor,
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        acquireDemand: async () => undefined,
        releaseDemand: async () => undefined,
        changes: async () => ({
          changes: [],
          afterCursor: "10",
          throughCursor: "10",
          hasMore: false,
        }),
      } as never,
      thread as never,
      "client",
      () => undefined,
      () => undefined,
    );

    try {
      await service.open(thread as never, undefined, "outline");
      requests.length = 0;

      await service.older();
      await flushAsync();
      assert.equal(service.store.messages.length, 360);

      // Leave the preserved Thread view -> trimHeldMessages() trims back to initialRecent (150 msgs)
      // and attempts to recycle the 210-message page. Because 210 > 200 budget, it MUST drop
      // the oversized page instead of letting kept.length === 0 bypass the 200-message cap.
      service.pauseLive(true);
      assert.equal(service.store.messages.length, 150);
      assert.equal(service.store.hasMore, true);
      assert.equal(
        service.hasPrefetchedOlder(),
        false,
        "a 210-message page must not be retained in prefetch cache above 200-message budget",
      );
      const bufferedCount = (
        service as unknown as { prefetchedPages: Array<{ messages: unknown[] }> }
      ).prefetchedPages.reduce((sum, page) => sum + page.messages.length, 0);
      assert.ok(bufferedCount <= 200, `expected buffered prefetch <= 200, got ${bufferedCount}`);

      // Returning to the thread and scrolling up must cleanly reload from cursor t1 with zero loss.
      requests.length = 0;
      await service.open(thread as never, undefined, "outline");
      await service.older();
      assert.equal(requests[0], "t1");
      assert.equal(service.store.messages.length, 360);
    } finally {
      service.dispose();
    }
  });

  it("S3: reuses in-flight prefetch cursor in older() with zero duplicate request, and recovers prefetch after over-budget drop once consumed", async () => {
    const thread = { id: "thread-s3-inflight", title: "Task S3", status: "open", origin: "task" };
    const completedRun = { run: { id: "run-s3", state: "completed" } };
    const finalReply = [
      {
        id: "final-reply-s3",
        threadId: thread.id,
        runId: "run-s3",
        role: "assistant",
        kind: "text",
        status: "completed",
        ordinal: "1000",
        textBody: { text: "Done." },
      },
    ];

    let resolveC1: (() => void) | null = null;
    const requestedCursors: string[] = [];
    const pages: Record<string, { messages: unknown[]; nextHistoryCursor: string; hasMore: boolean }> = {
      c1: { messages: makeToolCallMessages(thread.id, "run-s3", "p1", 25, 500), nextHistoryCursor: "c2", hasMore: true },
      c2: { messages: makeToolCallMessages(thread.id, "run-s3", "p2", 25, 400), nextHistoryCursor: "c3", hasMore: true },
      c3: { messages: makeToolCallMessages(thread.id, "run-s3", "p3", 35, 300), nextHistoryCursor: "c4", hasMore: true },
      c4: { messages: makeTextMessages(thread.id, "p4", 10, 200), nextHistoryCursor: "", hasMore: false },
    };

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async (_id: string, cursor?: string) => {
          if (!cursor) {
            return {
              thread,
              changeCursor: "10",
              runs: [completedRun],
              interactions: [],
              messages: finalReply,
              hasMore: true,
              nextHistoryCursor: "c1",
            };
          }
          requestedCursors.push(cursor);
          if (cursor === "c1" && !resolveC1) {
            await new Promise<void>((resolve) => {
              resolveC1 = resolve;
            });
          }
          const page = pages[cursor]!;
          return {
            thread,
            changeCursor: "10",
            runs: [completedRun],
            interactions: [],
            messages: page.messages,
            hasMore: page.hasMore,
            nextHistoryCursor: page.nextHistoryCursor,
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        acquireDemand: async () => undefined,
        releaseDemand: async () => undefined,
        changes: async () => ({
          changes: [],
          afterCursor: "10",
          throughCursor: "10",
          hasMore: false,
        }),
      } as never,
      thread as never,
      "client",
      () => undefined,
      () => undefined,
    );

    try {
      await service.open(thread as never, undefined, "outline");
      requestedCursors.length = 0;

      // Start prefetch for c1 (stays in-flight), then immediately invoke older().
      service.prefetchOlder(30);
      assert.deepEqual(requestedCursors, ["c1"]);
      const olderPromise = service.older();
      assert.deepEqual(
        requestedCursors,
        ["c1"],
        "older() must join in-flight prefetch for c1 without issuing a duplicate request",
      );

      // Release c1 -> older() consumes c1 and prefetches the next page.
      resolveC1!();
      await olderPromise;
      await flushAsync();
      assert.deepEqual(requestedCursors, ["c1", "c2"]);
      assert.equal(new Set(requestedCursors).size, requestedCursors.length);
    } finally {
      service.dispose();
    }
  });

  it("S3: after over-budget prefetch page is dropped, consuming buffered pages clears exhaustion latch and resumes loading", async () => {
    const thread = { id: "thread-s3-recover", title: "Recover", status: "open", origin: "task" };
    const completedRun = { run: { id: "run-rec", state: "completed" } };
    const latest = [
      {
        id: "final-reply-rec",
        threadId: thread.id,
        runId: "run-rec",
        role: "assistant",
        kind: "text",
        status: "completed",
        ordinal: "1000",
        textBody: { text: "Done." },
      },
    ];
    const pages: Record<string, { messages: unknown[]; nextHistoryCursor: string; hasMore: boolean }> = {
      c1: { messages: makeToolCallMessages(thread.id, "run-rec", "c1", 85, 600), nextHistoryCursor: "c2", hasMore: true },
      c2: { messages: makeToolCallMessages(thread.id, "run-rec", "c2", 85, 500), nextHistoryCursor: "c3", hasMore: true },
      c3: { messages: makeTextMessages(thread.id, "c3", 35, 400), nextHistoryCursor: "c4", hasMore: true },
      c4: { messages: makeTextMessages(thread.id, "c4", 15, 300), nextHistoryCursor: "", hasMore: false },
    };

    const requestedCursors: string[] = [];
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async (_id: string, cursor?: string) => {
          if (!cursor) {
            return {
              thread,
              changeCursor: "10",
              runs: [completedRun],
              interactions: [],
              messages: latest,
              hasMore: true,
              nextHistoryCursor: "c1",
            };
          }
          requestedCursors.push(cursor);
          const page = pages[cursor]!;
          return {
            thread,
            changeCursor: "10",
            runs: [completedRun],
            interactions: [],
            messages: page.messages,
            hasMore: page.hasMore,
            nextHistoryCursor: page.nextHistoryCursor,
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        acquireDemand: async () => undefined,
        releaseDemand: async () => undefined,
        changes: async () => ({
          changes: [],
          afterCursor: "10",
          throughCursor: "10",
          hasMore: false,
        }),
      } as never,
      thread as never,
      "client",
      () => undefined,
      () => undefined,
    );

    try {
      await service.open(thread as never, undefined, "outline");
      requestedCursors.length = 0;

      // c1 (85) + c2 (85) = 170, then c3 (35) pushes to 205 > 200 -> c3 is discarded and latched.
      for (let call = 0; call < 3; call += 1) {
        service.prefetchOlder(30);
        await flushAsync();
      }
      assert.deepEqual(requestedCursors, ["c1", "c2", "c3"]);

      // Repeated prefetch calls stay latched on c3 (zero extra requests).
      service.prefetchOlder(30);
      await flushAsync();
      assert.deepEqual(requestedCursors, ["c1", "c2", "c3"]);

      // Consuming the buffer clears the latch: c3 is read again, then c4.
      while (service.store.hasMore) {
        await service.older();
        await flushAsync();
      }
      assert.deepEqual(requestedCursors, ["c1", "c2", "c3", "c3", "c4"]);
      assert.equal(service.store.messages.length, 1 + 85 + 85 + 35 + 15);
    } finally {
      service.dispose();
    }
  });

  it("S3: in-flight prefetch is discarded without polluting current window when historyFocus switches or viewMode upgrades", async () => {
    const thread = { id: "thread-s3-switch", title: "Switch", status: "open", origin: "router" };
    const latest = [
      {
        id: "final-reply-rec",
        threadId: thread.id,
        runId: "run-rec",
        role: "assistant",
        kind: "text",
        status: "completed",
        ordinal: "1000",
        textBody: { text: "Done." },
      },
    ];
    const focused = makeTextMessages(thread.id, "focused", 3, 500);
    const fullLatest = makeTextMessages(thread.id, "full-latest", 4, 2000);
    const staleDialoguePage = makeTextMessages(thread.id, "stale-dialogue", 20, 800);

    let resolveStaleFocusPrefetch: (() => void) | null = null;
    let resolveStaleModePrefetch: (() => void) | null = null;
    let staleStage: "focus" | "mode" = "focus";

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async (
          _id: string,
          cursor?: string,
          _signal?: AbortSignal,
          options?: { viewMode?: string },
        ) => {
          if (!cursor) {
            if (options?.viewMode === "outline") {
              return {
                thread,
                changeCursor: "20",
                runs: [],
                interactions: [],
                messages: fullLatest,
                hasMore: true,
                nextHistoryCursor: "full-c1",
              };
            }
            return {
              thread,
              changeCursor: "10",
              runs: [],
              interactions: [],
              messages: latest,
              hasMore: true,
              nextHistoryCursor: "dlg-c1",
            };
          }
          if (cursor === "dlg-c1") {
            await new Promise<void>((resolve) => {
              if (staleStage === "focus") {
                resolveStaleFocusPrefetch = resolve;
              } else {
                resolveStaleModePrefetch = resolve;
              }
            });
            return {
              thread,
              changeCursor: "10",
              runs: [],
              interactions: [],
              messages: staleDialoguePage,
              hasMore: true,
              nextHistoryCursor: "dlg-c2",
            };
          }
          return {
            thread,
            changeCursor: "20",
            runs: [],
            interactions: [],
            messages: makeTextMessages(thread.id, "full-older", 10, 1500),
            hasMore: false,
            nextHistoryCursor: "",
          };
        },
        messageContext: async () => ({
          thread,
          runs: [],
          interactions: [],
          messages: focused,
          hasMore: true,
          nextHistoryCursor: "focus-c1",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        acquireDemand: async () => undefined,
        releaseDemand: async () => undefined,
        changes: async () => ({
          changes: [],
          afterCursor: "10",
          throughCursor: "10",
          hasMore: false,
        }),
      } as never,
      thread as never,
      "client",
      () => undefined,
      () => undefined,
    );

    try {
      await service.open(thread as never, undefined, "dialogue");

      // 1. Start in-flight prefetch on live window, then switch into historyFocus via locateMessage().
      staleStage = "focus";
      service.prefetchOlder(20);
      assert.ok(resolveStaleFocusPrefetch, "expected in-flight prefetch before locateMessage");
      const located = await service.locateMessage("focused-1");
      assert.equal(located, true);
      assert.equal(service.store.historyFocus, "focused-1");

      // Resolve stale prefetch -> must NOT pollute focused window or prefetchedPages.
      resolveStaleFocusPrefetch!();
      await flushAsync();
      assert.equal(service.hasPrefetchedOlder(), false);
      assert.deepEqual(
        service.store.messages.map((m) => m.id),
        focused.map((m) => m.id),
      );

      // 2. Return to live dialogue window, start another in-flight prefetch, then upgrade viewMode to "outline".
      service.returnToConversation();
      staleStage = "mode";
      service.prefetchOlder(20);
      assert.ok(resolveStaleModePrefetch, "expected in-flight dialogue prefetch before viewMode upgrade");
      await service.open(thread as never, undefined, "outline");

      // Resolve stale dialogue prefetch -> must NOT pollute full window or prefetchedPages.
      resolveStaleModePrefetch!();
      await flushAsync();
      const staleInBuffer = (
        service as unknown as { prefetchedPages: Array<{ cursor: string; viewMode: string }> }
      ).prefetchedPages.some((p) => p.cursor === "dlg-c1" || p.viewMode === "dialogue");
      assert.equal(staleInBuffer, false, "stale dialogue prefetch must never enter outline-mode buffer");
      assert.deepEqual(
        service.store.messages.map((m) => m.id),
        fullLatest.map((m) => m.id),
      );
    } finally {
      service.dispose();
    }
  });

  it("singlePage older fetch strictly loads one bounded page without outline-mode coalescing or follow-up prefetch", async () => {
    const thread = { id: "thread-single-page-opening", title: "Task", status: "open", origin: "task" };
    const completedRun = { run: { id: "run-1", state: "completed" } };
    const makeToolCalls = (prefix: string, count: number, startOrd: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: `${prefix}-${i + 1}`,
        threadId: thread.id,
        runId: "run-1",
        role: "assistant" as const,
        kind: "tool_call" as const,
        status: "completed" as const,
        ordinal: String(startOrd + i),
      }));
    const latest = makeTextMessages(thread.id, "latest", 2, 1000);
    const olderPool = makeToolCalls("tool", 500, 100).reverse();
    const requests: Array<{ cursor: string; pageSize: number }> = [];

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async (
          _id: string,
          cursor?: string,
          _signal?: AbortSignal,
          options?: { pageSize?: number },
        ) => {
          if (!cursor) {
            return {
              thread,
              changeCursor: "10",
              runs: [completedRun],
              interactions: [],
              messages: latest,
              hasMore: true,
              nextHistoryCursor: "offset:0",
            };
          }
          const pageSize = options?.pageSize ?? 30;
          requests.push({ cursor, pageSize });
          const offset = Number(cursor.replace("offset:", ""));
          const slice = olderPool.slice(offset, offset + pageSize).reverse();
          const nextOffset = offset + slice.length;
          const hasMore = nextOffset < olderPool.length;
          return {
            thread,
            changeCursor: "10",
            runs: [completedRun],
            interactions: [],
            messages: slice,
            hasMore,
            nextHistoryCursor: hasMore ? `offset:${nextOffset}` : "",
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        acquireDemand: async () => undefined,
        releaseDemand: async () => undefined,
        changes: async () => ({
          changes: [],
          afterCursor: "10",
          throughCursor: "10",
          hasMore: false,
        }),
      } as never,
      thread as never,
      "client",
      () => undefined,
      () => undefined,
    );

    try {
      await service.open(thread as never, undefined, "outline");
      requests.length = 0;

      await service.older({ pageSize: 100, singlePage: true });
      await flushAsync(4);
      assert.deepEqual(requests, [{ cursor: "offset:0", pageSize: 100 }]);
      assert.equal(service.store.messages.length, 102);

      await service.older({ pageSize: 100, singlePage: true });
      await flushAsync(4);
      assert.deepEqual(requests, [
        { cursor: "offset:0", pageSize: 100 },
        { cursor: "offset:100", pageSize: 100 },
      ]);
      assert.equal(service.store.messages.length, 202);
      assert.equal(service.hasPrefetchedOlder(), false);
    } finally {
      service.dispose();
    }
  });
});
