import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { DokodServerError } from "@dokod/sdk";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it, type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleNumber(n){return String(n);} export function formatLocaleDateTime(v){return String(v ?? '');} export function getDokodLocale(){return 'en';}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toastErrors = []; export const toast = { error(m){toastErrors.push(m);}, success(){} };";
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

const { ThreadService, INPUT_RECONCILE_WAIT_MS, SYNC_CHANGES_TIMEOUT_MS } = await import("./threadService.ts");
const { LocalRunFilesService } = await import("./localRunFilesService.ts");
const { DRAFT_FILE_LIMIT_MIB } = await import("../../../shared/chat/attachmentLimits.ts");

function makeThread(id = "thread-1", title = "Initial") {
  return {
    id,
    title,
    status: "open",
    origin: "task",
    agentKey: "codex",
    agentComputerId: "computer-1",
    workspaceComputerId: "computer-1",
    modelSourceId: "src-1",
    model: "model-1",
    cwd: "/workspace",
    createdAt: "2026-12-14T00:00:00Z",
  };
}

function makeMessage(threadId: string, id: string, ordinal: string, text: string, role = "user") {
  return {
    id,
    threadId,
    runId: "run-1",
    ordinal,
    version: "1",
    role,
    kind: "text",
    status: "completed",
    textBody: { text },
    ...(role === "user" ? { input: { inputId: `in-${id}`, text } } : {}),
  };
}

function makeRun(threadId: string, id: string, state: string) {
  return {
    run: {
      id,
      threadId,
      commandId: `cmd-${id}`,
      prompt: "hi",
      state,
      createdAt: "2026-12-14T00:00:00Z",
      order: "1",
      content: [],
    },
    interactions: [],
    guidance: [],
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

describe("ThreadService files on this Mac", () => {
  for (const origin of ["guest", "task"]) {
    it(`${origin === "guest" ? "never reads" : "reads"} a file a Task card linked, in a ${origin} conversation`, async () => {
      const bytes = new TextEncoder().encode("a,b");
      const reads: string[] = [];
      const localFiles = new LocalRunFilesService(() => ({
        computerId: async () => "mac-1",
        stat: async () => (reads.push("stat"), { code: "OK", data: { size: bytes.byteLength } }),
        read: async () => (reads.push("read"), { code: "OK", data: { bytes, modifiedAtMs: 1 } }),
      }));
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const file = { name: "data.csv", mimeType: "text/csv", sizeBytes: String(bytes.byteLength), sha256 };
      localFiles.link(
        { attachmentId: "att-1", ...file },
        { computerId: "mac-1", threadId: "task-1", messageId: "msg-1", path: "/Users/alice/data.csv" },
      );
      const service = new ThreadService(
        {
          attachment: async (id: string) => ({ id, threadId: "task-1", ...file, downloadUrl: "https://objects.example/att-1" }),
        } as never,
        { ...makeThread(`t-${origin}`), origin } as never,
        "client-1",
        () => undefined,
        () => undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        localFiles,
      );
      try {
        const { url } = await service.historicalAttachments.resolveContent("att-1", new AbortController().signal);
        assert.equal(url.startsWith("blob:"), origin !== "guest");
        assert.deepEqual(reads, origin === "guest" ? [] : ["stat", "read"]);
      } finally {
        service.dispose();
        localFiles.dispose();
      }
    });
  }
});

it("takes in where the owner has read before showing the messages", async (t) => {
  const { threadReadHighWaterStore } = await import("../../../shared/chat/threadReadPosition.ts");
  const thread = makeThread("t-read");
  const service = new ThreadService(
    {
      thread: async () => thread,
      snapshot: async () => ({
        thread, changeCursor: "5", runs: [], interactions: [], messages: [makeMessage(thread.id, "m1", "1", "hi")],
        hasMore: false, nextHistoryCursor: "", readOrdinal: "1",
      }),
      queuedInputs: async () => ({ queuedInputs: [] }),
      changes: async (_id: string, after: string) => after === "5"
        ? {
          changes: [{ threadId: thread.id, cursor: "6", kind: "message", message: makeMessage(thread.id, "m2", "2", "more") }],
          afterCursor: after, throughCursor: "6", hasMore: false, readOrdinal: "2",
        }
        : { changes: [], afterCursor: after, throughCursor: after, hasMore: false },
    } as never,
    thread as never,
    "client-1",
    () => undefined,
    () => undefined,
  );
  const taken: unknown[] = [];
  t.mock.method(threadReadHighWaterStore, "mergeServerOrdinal", (id: string, ordinal: string | undefined) => {
    taken.push([id, ordinal, service.store.messages.length]);
  });
  try {
    await service.refresh();
    // The changes read is all a conversation kept in memory makes when the owner returns to it.
    assert.deepEqual(taken, [[thread.id, "1", 0], [thread.id, "2", 1]]);
    assert.equal(service.store.messages.length, 2);
  } finally {
    service.dispose();
  }
});

describe("ThreadService page-cursor conversation changes protocol", () => {
  for (const during of ["between reads", "during a read"]) {
    it(`shows a queued input the server could not start, announced ${during}`, async () => {
      const thread = makeThread("t-blocked");
      let queued: object[] = [];
      let held: ReturnType<typeof deferred<{ queuedInputs: object[] }>> | undefined;
      const service = new ThreadService(
        {
          thread: async () => thread,
          snapshot: async () => ({
            thread, changeCursor: "5", runs: [], interactions: [], messages: [], hasMore: false, nextHistoryCursor: "",
          }),
          queuedInputs: async () => held ? held.promise : { queuedInputs: queued },
          changes: async (_id: string, after: string) => ({ changes: [], afterCursor: after, throughCursor: after, hasMore: false }),
        } as never,
        thread as never,
        "client-1",
        () => undefined,
        () => undefined,
      );
      try {
        await service.refresh();
        assert.equal(service.store.pendingInputs.length, 0);
        const reading = during === "during a read" ? (held = deferred(), service.refresh()) : undefined;
        queued = [{
          inputId: "input-1", version: "1", state: "queued", errorClass: "FAILURE_CLASS_COMPUTER_QUOTA",
          prompt: "Summarize the plan", content: [], acceptedOrder: "1", acceptedAtUnixMs: "1",
        }];
        service.receive([{ threadId: thread.id, afterCursor: "5", throughCursor: "6", hasMore: false, changes: [] }]);
        const early = held;
        held = undefined;
        early?.resolve({ queuedInputs: [] });
        await reading;
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.deepEqual(service.store.pendingInputs.map(input => [input.id, input.status]), [["input-1", "failed"]]);
        assert.equal(service.store.planRefusal, "time");
      } finally {
        service.dispose();
      }
    });
  }

  it("drops overlapping/duplicate pages (throughCursor <= local) without re-applying and applies only > local on partial overlap", async () => {
    const thread = makeThread("t-overlap");
    const changesAfter: string[] = [];
    const m1 = makeMessage(thread.id, "m1", "1", "original-1");
    const m2 = makeMessage(thread.id, "m2", "2", "fresh-2");
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "5",
          runs: [],
          interactions: [],
          messages: [m1],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        changes: async (_id: string, after: string) => {
          changesAfter.push(after);
          return { changes: [], afterCursor: after, throughCursor: after, hasMore: false };
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
    );

    try {
      await service.refresh();
      assert.deepEqual(changesAfter, ["5"]);

      // Duplicate / older pages (throughCursor <= "5") must be dropped without touching messages or triggering HTTP recovery.
      service.receive([
        {
          threadId: thread.id,
          afterCursor: "0",
          throughCursor: "4",
          hasMore: false,
          changes: [
            {
              threadId: thread.id,
              cursor: "4",
              kind: "message",
              message: makeMessage(thread.id, "m1", "1", "stale-overwrite"),
            },
          ],
        },
        {
          threadId: thread.id,
          afterCursor: "4",
          throughCursor: "5",
          hasMore: false,
          changes: [
            {
              threadId: thread.id,
              cursor: "5",
              kind: "message",
              message: makeMessage(thread.id, "m1", "1", "stale-at-equal"),
            },
          ],
        },
      ]);
      assert.equal(service.store.messages.length, 1);
      assert.equal(service.store.messages[0]?.textBody?.text, "original-1");
      assert.deepEqual(changesAfter, ["5"]);

      // Partial overlap (afterCursor "3" < local "5" < throughCursor "7"): skips <= "5" and applies > "5".
      service.receive([
        {
          threadId: thread.id,
          afterCursor: "3",
          throughCursor: "7",
          hasMore: false,
          changes: [
            {
              threadId: thread.id,
              cursor: "5",
              kind: "message",
              message: makeMessage(thread.id, "m1", "1", "should-be-skipped"),
            },
            {
              threadId: thread.id,
              cursor: "6",
              kind: "message",
              message: m2,
            },
          ],
        },
      ]);
      assert.deepEqual(service.store.messages.map((m) => [m.id, m.textBody?.text]), [
        ["m1", "original-1"],
        ["m2", "fresh-2"],
      ]);
      assert.deepEqual(changesAfter, ["5"]);
    } finally {
      service.dispose();
    }
  });

  it("triggers HTTP recovery on gap pages (afterCursor > local) after advancing any prior contiguous page", async () => {
    const thread = makeThread("t-gap");
    const changesCalls: string[] = [];
    const recovered = deferred<void>();
    const m2 = makeMessage(thread.id, "m2", "2", "from-push");
    const m3 = makeMessage(thread.id, "m3", "3", "from-http-gap");
    const m4 = makeMessage(thread.id, "m4", "4", "from-http-after-gap");

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "1",
          runs: [],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        changes: async (_id: string, after: string) => {
          changesCalls.push(after);
          if (after === "2") {
            queueMicrotask(() => recovered.resolve());
            return {
              afterCursor: "2",
              throughCursor: "4",
              hasMore: false,
              changes: [
                { threadId: thread.id, cursor: "3", kind: "message", message: m3 },
                { threadId: thread.id, cursor: "4", kind: "message", message: m4 },
              ],
            };
          }
          return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
    );

    try {
      await service.refresh();
      assert.deepEqual(changesCalls, ["1"]);

      // Batch contains one contiguous page (1 -> 2) followed by a gap page (3 -> 4).
      service.receive([
        {
          threadId: thread.id,
          afterCursor: "1",
          throughCursor: "2",
          hasMore: false,
          changes: [{ threadId: thread.id, cursor: "2", kind: "message", message: m2 }],
        },
        {
          threadId: thread.id,
          afterCursor: "3",
          throughCursor: "4",
          hasMore: false,
          changes: [{ threadId: thread.id, cursor: "4", kind: "message", message: m4 }],
        },
      ]);

      // Contiguous page applied immediately before HTTP recovery finishes.
      assert.deepEqual(service.store.messages.map((m) => m.id), ["m2"]);

      await recovered.promise;
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(changesCalls, ["1", "2"]);
      assert.deepEqual(service.store.messages.map((m) => m.id), ["m2", "m3", "m4"]);
    } finally {
      service.dispose();
    }
  });

  it("advances local cursor on an empty pushed page (changes: []) without HTTP recovery", async () => {
    const thread = makeThread("t-empty");
    const changesCalls: string[] = [];
    const m3 = makeMessage(thread.id, "m3", "3", "after-empty-page");

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "1",
          runs: [],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        changes: async (_id: string, after: string) => {
          changesCalls.push(after);
          return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
    );

    try {
      await service.refresh();
      assert.deepEqual(changesCalls, ["1"]);

      // Empty pushed page advances cursor 1 -> 2 (e.g. hot entity moved past throughCursor).
      service.receive([
        {
          threadId: thread.id,
          afterCursor: "1",
          throughCursor: "2",
          hasMore: false,
          changes: [],
        },
      ]);
      // Next page starts at afterCursor: "2" -> contiguous with the advanced cursor, no HTTP recovery!
      service.receive([
        {
          threadId: thread.id,
          afterCursor: "2",
          throughCursor: "3",
          hasMore: false,
          changes: [{ threadId: thread.id, cursor: "3", kind: "message", message: m3 }],
        },
      ]);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(changesCalls, ["1"]);
      assert.deepEqual(service.store.messages.map((m) => m.id), ["m3"]);
    } finally {
      service.dispose();
    }
  });

  it("applies ALL entities sharing the same cursor within one pushed or HTTP page", async () => {
    const thread = makeThread("t-same-cursor", "Before");
    const changesCalls: string[] = [];
    const threadEntityTitles: string[] = [];
    const pushMsg = makeMessage(thread.id, "m-push", "1", "same-tx-push");
    const pushRun = makeRun(thread.id, "run-push", "completed");
    const pushInteraction = {
      id: "int-push",
      threadId: thread.id,
      runId: "run-push",
      requestId: "req-push",
      status: "pending",
      form: { kind: "INTERACTION_KIND_APPROVAL", title: "Approve push?", options: [], questions: [], plan: "" },
    };
    const httpMsg = makeMessage(thread.id, "m-http", "2", "same-tx-http");
    const httpRun = makeRun(thread.id, "run-http", "completed");
    const httpInteraction = {
      id: "int-http",
      threadId: thread.id,
      runId: "run-http",
      requestId: "req-http",
      status: "pending",
      form: { kind: "INTERACTION_KIND_APPROVAL", title: "Approve http?", options: [], questions: [], plan: "" },
    };

    let currentThreadTitle = "Before";
    let serveHttpSameTx = false;
    const service = new ThreadService(
      {
        thread: async () => makeThread(thread.id, currentThreadTitle),
        snapshot: async () => ({
          thread: makeThread(thread.id, currentThreadTitle),
          changeCursor: "0",
          runs: [],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        changes: async (_id: string, after: string) => {
          changesCalls.push(after);
          if (serveHttpSameTx && after === "5") {
            serveHttpSameTx = false;
            return {
              afterCursor: "5",
              throughCursor: "9",
              hasMore: false,
              changes: [
                { threadId: thread.id, cursor: "9", kind: "message", message: httpMsg },
                { threadId: thread.id, cursor: "9", kind: "run", run: httpRun },
                { threadId: thread.id, cursor: "9", kind: "interaction", interaction: httpInteraction },
                { threadId: thread.id, cursor: "9", kind: "thread", thread: makeThread(thread.id, "After HTTP") },
              ],
            };
          }
          return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
        },
      } as never,
      thread as never,
      "client-1",
      (updated) => threadEntityTitles.push(updated.title ?? ""),
      () => undefined,
    );

    try {
      await service.refresh();
      assert.deepEqual(changesCalls, ["0"]);

      // Pushed page: 4 entities stamped with identical cursor "5" must ALL be applied.
      service.receive([
        {
          threadId: thread.id,
          afterCursor: "0",
          throughCursor: "5",
          hasMore: false,
          changes: [
            { threadId: thread.id, cursor: "5", kind: "message", message: pushMsg },
            { threadId: thread.id, cursor: "5", kind: "run", run: pushRun },
            { threadId: thread.id, cursor: "5", kind: "interaction", interaction: pushInteraction },
            { threadId: thread.id, cursor: "5", kind: "thread", thread: makeThread(thread.id, "After Push") },
          ],
        },
      ]);
      assert.deepEqual(service.store.messages.map((m) => m.id), ["m-push"]);
      assert.deepEqual(service.store.runs.map((r) => r.run.id), ["run-push"]);
      assert.deepEqual(service.store.interactions.map((i) => i.id), ["int-push"]);
      assert.equal(service.store.thread.title, "After Push");
      assert.equal(threadEntityTitles.at(-1), "After Push");

      // HTTP page: 4 entities stamped with identical cursor "9" must ALL be applied.
      currentThreadTitle = "After HTTP";
      serveHttpSameTx = true;
      await service.refresh();
      assert.deepEqual(changesCalls, ["0", "5"]);
      assert.deepEqual(service.store.messages.map((m) => m.id), ["m-push", "m-http"]);
      assert.deepEqual(service.store.runs.map((r) => r.run.id), ["run-push", "run-http"]);
      assert.deepEqual(service.store.interactions.map((i) => i.id), ["int-push", "int-http"]);
      assert.equal(service.store.thread.title, "After HTTP");
      assert.equal(threadEntityTitles.at(-1), "After HTTP");
    } finally {
      service.dispose();
    }
  });

  it("resumes multi-page HTTP changes advancing afterCursor = throughCursor until hasMore is false", async () => {
    const thread = makeThread("t-multipage");
    const requestedAfter: string[] = [];
    const m2 = makeMessage(thread.id, "m2", "2", "page-1-a");
    const m3 = makeMessage(thread.id, "m3", "3", "page-1-b");
    const m4 = makeMessage(thread.id, "m4", "4", "page-2");
    const m5 = makeMessage(thread.id, "m5", "5", "page-3");

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "1",
          runs: [],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        changes: async (_id: string, after: string) => {
          requestedAfter.push(after);
          if (after === "1") {
            return {
              afterCursor: "1",
              throughCursor: "3",
              hasMore: true,
              changes: [
                { threadId: thread.id, cursor: "2", kind: "message", message: m2 },
                { threadId: thread.id, cursor: "3", kind: "message", message: m3 },
              ],
            };
          }
          if (after === "3") {
            return {
              afterCursor: "3",
              throughCursor: "10",
              hasMore: true,
              changes: [{ threadId: thread.id, cursor: "10", kind: "message", message: m4 }],
            };
          }
          if (after === "10") {
            return {
              afterCursor: "10",
              throughCursor: "12",
              hasMore: false,
              changes: [{ threadId: thread.id, cursor: "12", kind: "message", message: m5 }],
            };
          }
          return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
    );

    try {
      await service.refresh();
      assert.deepEqual(requestedAfter, ["1", "3", "10"]);
      assert.deepEqual(service.store.messages.map((m) => m.id), ["m2", "m3", "m4", "m5"]);
    } finally {
      service.dispose();
    }
  });

  it("retains contiguous buffered pages during live snapshot and falls back to HTTP when buffered pages have a gap", async () => {
    const thread = makeThread("t-buffer");
    const changesAfter: string[] = [];
    const snap2Entered = deferred<void>();
    const snap2Gate = deferred<void>();
    const snap3Entered = deferred<void>();
    const snap3Gate = deferred<void>();
    let snapCount = 0;
    const m3 = makeMessage(thread.id, "m3", "3", "buffered-contiguous");
    const m4 = makeMessage(thread.id, "m4", "4", "http-filled-gap");

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => {
          snapCount += 1;
          if (snapCount === 1) {
            return {
              thread,
              changeCursor: "1",
              runs: [],
              interactions: [],
              messages: [],
              hasMore: false,
              nextHistoryCursor: "",
            };
          }
          if (snapCount === 2) {
            snap2Entered.resolve();
            await snap2Gate.promise;
            return {
              thread,
              changeCursor: "2",
              runs: [],
              interactions: [],
              messages: [],
              hasMore: false,
              nextHistoryCursor: "",
            };
          }
          snap3Entered.resolve();
          await snap3Gate.promise;
          return {
            thread,
            changeCursor: "3",
            runs: [],
            interactions: [],
            messages: [m3],
            hasMore: false,
            nextHistoryCursor: "",
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        demand: async () => ({ expiresAt: new Date(Date.now() + 60_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => {
          changesAfter.push(after);
          if (after === "3") {
            return {
              afterCursor: "3",
              throughCursor: "5",
              hasMore: false,
              changes: [{ threadId: thread.id, cursor: "4", kind: "message", message: m4 }],
            };
          }
          return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );

    try {
      // Initial open establishes active live demand.
      await service.open();
      const callsBeforeLiveReload = changesAfter.length;

      // Force a fresh snapshot while live demand is already active.
      const reloadContiguous = service.returnToLatest();
      await snap2Entered.promise;
      // Buffer one older/covered page (0 -> 2) and one contiguous page (2 -> 3).
      service.receive([
        {
          threadId: thread.id,
          afterCursor: "0",
          throughCursor: "2",
          hasMore: false,
          changes: [],
        },
        {
          threadId: thread.id,
          afterCursor: "2",
          throughCursor: "3",
          hasMore: false,
          changes: [{ threadId: thread.id, cursor: "3", kind: "message", message: m3 }],
        },
      ]);
      snap2Gate.resolve();
      assert.equal(await reloadContiguous, true);
      // Buffered pages cleanly bridged snapshotCursor "2" -> "3": NO HTTP changes call needed.
      assert.equal(changesAfter.length, callsBeforeLiveReload);
      assert.deepEqual(service.store.messages.map((m) => m.id), ["m3"]);

      // Force another snapshot while buffering a GAP page (afterCursor "5" > snapshotCursor "3").
      const reloadGap = service.returnToLatest();
      await snap3Entered.promise;
      service.receive([
        {
          threadId: thread.id,
          afterCursor: "5",
          throughCursor: "6",
          hasMore: false,
          changes: [],
        },
      ]);
      snap3Gate.resolve();
      assert.equal(await reloadGap, true);
      // Non-contiguous buffer must fall back to HTTP changes from snapshotCursor "3".
      assert.equal(changesAfter.length, callsBeforeLiveReload + 1);
      assert.equal(changesAfter.at(-1), "3");
      assert.deepEqual(service.store.messages.map((m) => m.id), ["m3", "m4"]);
    } finally {
      service.dispose();
    }
  });

  it("falls back to full snapshot on HTTP afterCursor discontinuity and surfaces stalled pagination errors", async () => {
    const thread = makeThread("t-discontinuity");
    let snapCount = 0;
    let mode: "gap" | "stalled" = "gap";
    const recoveredMsg = makeMessage(thread.id, "m-snap", "10", "recovered-from-snapshot");

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => {
          snapCount += 1;
          return {
            thread,
            changeCursor: snapCount === 1 ? "1" : "10",
            runs: [],
            interactions: [],
            messages: snapCount === 1 ? [] : [recoveredMsg],
            hasMore: false,
            nextHistoryCursor: "",
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        changes: async (_id: string, after: string) => {
          if (mode === "gap" && after === "1") {
            // afterCursor ("5") > local cursor ("1") triggers discontinuity fallback to fresh snapshot.
            return { afterCursor: "5", throughCursor: "6", hasMore: false, changes: [] };
          }
          if (mode === "stalled") {
            return { afterCursor: after, throughCursor: after, hasMore: true, changes: [] };
          }
          return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
    );

    try {
      await service.refresh();
      assert.equal(snapCount, 2);
      assert.deepEqual(service.store.messages.map((m) => m.id), ["m-snap"]);
      assert.equal(service.store.error, "");

      mode = "stalled";
      await service.refresh();
      assert.equal(service.store.error, "agent.errors.changesPaginationStalled");
    } finally {
      service.dispose();
    }
  });

  it("publishes version-guarded store.thread to threadConfirmation and preserves newly-linked PRs on stale replies", async () => {
    const initial = {
      ...makeThread("t-guard", "Newer v12"),
      version: "12",
      model: "gpt-5.4",
      pullRequests: [
        {
          repository: "acme/repo",
          number: 1,
          state: "TASK_PULL_REQUEST_STATE_OPEN" as const,
          title: "PR #1",
          url: "https://github.com/acme/repo/pull/1",
        },
        {
          repository: "acme/repo",
          number: 2,
          state: "TASK_PULL_REQUEST_STATE_OPEN" as const,
          title: "PR #2",
          url: "https://github.com/acme/repo/pull/2",
        },
      ],
    };
    const staleReply = {
      ...makeThread("t-guard", "Stale v10"),
      version: "10",
      model: "gpt-5-old",
      pullRequests: [
        {
          repository: "acme/repo",
          number: 1,
          state: "TASK_PULL_REQUEST_STATE_MERGED" as const,
          title: "PR #1",
          url: "https://github.com/acme/repo/pull/1",
        },
      ],
    };
    const service = new ThreadService(
      {
        thread: async () => staleReply,
        snapshot: async () => ({
          thread: initial,
          changeCursor: "12",
          runs: [],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        changes: async () => ({
          afterCursor: "12",
          throughCursor: "12",
          hasMore: false,
          changes: [],
        }),
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
      } as never,
      initial as never,
      "client-1",
      () => undefined,
      () => undefined,
    );
    try {
      await service.open(initial as never, {
        thread: initial,
        changeCursor: "12",
        runs: [],
        interactions: [],
        messages: [],
        hasMore: false,
        nextHistoryCursor: "",
      } as never);
      await service.refresh();
      // Version-guarded store.thread keeps v12 model/title, preserves PR #2, and upgrades PR #1 -> MERGED.
      assert.equal(service.store.thread.version, "12");
      assert.equal(service.store.thread.title, "Newer v12");
      assert.equal(service.store.thread.model, "gpt-5.4");
      assert.deepEqual(
        service.store.thread.pullRequests?.map((pr) => [pr.number, pr.state]),
        [
          [1, "TASK_PULL_REQUEST_STATE_MERGED"],
          [2, "TASK_PULL_REQUEST_STATE_OPEN"],
        ],
      );
      // threadConfirmation must publish the same version-guarded store.thread, not raw staleReply.
      assert.equal(service.store.threadConfirmation?.thread.version, "12");
      assert.equal(service.store.threadConfirmation?.thread.model, "gpt-5.4");
      assert.equal(service.store.threadConfirmation?.thread.pullRequests?.length, 2);
    } finally {
      service.dispose();
    }
  });

  it("re-sorts canonical messages and rebuilds index when a requeued guidance item moves to a later ordinal", async () => {
    const thread = makeThread("t-move-end");
    const u1 = makeMessage(thread.id, "u1", "1", "start");
    const g1 = { ...makeMessage(thread.id, "g1", "2", "steer"), runId: "r-1", status: "pending" };
    const a1 = { ...makeMessage(thread.id, "a1", "3", "reply-1"), runId: "r-1", role: "assistant" };
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "3",
          runs: [],
          interactions: [],
          messages: [u1, g1, a1],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        changes: async () => ({
          afterCursor: "3",
          throughCursor: "3",
          hasMore: false,
          changes: [],
        }),
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
    );
    try {
      await service.refresh();
      assert.deepEqual(service.store.messages.map((m) => [m.id, m.ordinal]), [
        ["u1", "1"],
        ["g1", "2"],
        ["a1", "3"],
      ]);

      // moveToEnd: g1 opens r-2 at ordinal "4", moving past a1 ("3").
      service.receive([
        {
          threadId: thread.id,
          afterCursor: "3",
          throughCursor: "4",
          hasMore: false,
          changes: [
            {
              threadId: thread.id,
              cursor: "4",
              kind: "message",
              message: { ...g1, ordinal: "4", runId: "r-2", status: "running" },
            },
          ],
        },
      ]);
      assert.deepEqual(service.store.messages.map((m) => [m.id, m.ordinal, m.runId]), [
        ["u1", "1", "run-1"],
        ["a1", "3", "r-1"],
        ["g1", "4", "r-2"],
      ]);

      // Follow-up update to a1 and g1 proves canonicalMessageIndex was rebuilt accurately.
      service.receive([
        {
          threadId: thread.id,
          afterCursor: "4",
          throughCursor: "6",
          hasMore: false,
          changes: [
            {
              threadId: thread.id,
              cursor: "5",
              kind: "message",
              message: { ...a1, textBody: { text: "reply-1-final" } },
            },
            {
              threadId: thread.id,
              cursor: "6",
              kind: "message",
              message: { ...g1, ordinal: "4", runId: "r-2", status: "completed" },
            },
          ],
        },
      ]);
      assert.deepEqual(service.store.messages.map((m) => [m.id, m.ordinal, m.status, m.textBody?.text]), [
        ["u1", "1", "completed", "start"],
        ["a1", "3", "completed", "reply-1-final"],
        ["g1", "4", "completed", "steer"],
      ]);
    } finally {
      service.dispose();
    }
  });
});

describe("ThreadService streaming rows", () => {
  it("isolates coalesced previews from 2000 history rows and retires them on durable replacement", async (t) => {
    const { snapshot, subscribe } = await import("valtio/vanilla");
    const thread = makeThread("stream");
    const history = Array.from({ length: 2000 }, (_, i) =>
      makeMessage(thread.id, "old-" + i, String(i + 1), "history", "assistant"));
    const tail = { ...makeMessage(thread.id, "answer", "2001", "", "assistant"), status: "running" };
    const thought = { ...tail, id: "thought", ordinal: "2002", kind: "reasoning", agentItem: { text: "" } };
    const tool = {
      ...tail, id: "tool", ordinal: "2003", kind: "tool_call",
      agentItem: { item: { commandExecution: { output: "" } } },
    };
    const service = new ThreadService({
      thread: async () => thread,
      snapshot: async () => ({
        thread, changeCursor: "1", runs: [makeRun(thread.id, tail.runId, "running")],
        interactions: [], messages: [...history, tail, thought, tool], hasMore: false,
      }),
      queuedInputs: async () => ({ queuedInputs: [] }),
      changes: async () => ({ changes: [], afterCursor: "1", throughCursor: "1", hasMore: false }),
    } as never, thread as never, "client", () => undefined, () => undefined);
    t.after(() => service.dispose());
    await service.refresh();
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const flush = () => t.mock.timers.tick(50);
    const preview = (text: string, offset: number, messageId = tail.id, kind = "KIND_ASSISTANT_TEXT") =>
      service.receivePreview({ threadId: thread.id, runId: tail.runId, messageId, kind, text, offset } as never);
    const before = snapshot(service.store).messages;
    preview("你", 0);
    flush();
    const rows = snapshot(service.store).messages;
    assert.notEqual(rows, before);
    assert.equal(rows[0], before[0]);
    assert.equal(rows.at(-3)?.textBody?.text, "你");
    const answerStore = rows.at(-3)!.preview!.store;
    const thoughtStore = rows.at(-2)!.preview!.store;
    const toolStore = rows.at(-1)!.preview!.store;
    let historyWrites = 0, answers = 0, thoughts = 0;
    t.after(subscribe(service.store, () => historyWrites++, true));
    t.after(subscribe(answerStore, () => answers++, true));
    t.after(subscribe(thoughtStore, () => thoughts++, true));
    preview("!", 6);
    preview("好", 3);
    preview("!", 6);
    flush();
    assert.equal(answers, 1);
    assert.equal(thoughts, 0);
    assert.equal(snapshot(answerStore).current?.textBody?.text, "你好!");
    preview("notes", 0, thought.id, "KIND_REASONING");
    preview("output", 0, tool.id, "KIND_TOOL_OUTPUT");
    flush();
    assert.equal(snapshot(thoughtStore).current?.textBody?.text, "notes");
    assert.equal(snapshot(thoughtStore).current?.agentItem?.text, "notes");
    assert.equal(snapshot(toolStore).current?.agentItem?.item?.commandExecution?.output, "output");
    assert.equal(answers, 1);
    assert.equal(thoughts, 1);
    assert.equal(snapshot(service.store).messages, rows);
    assert.equal(historyWrites, 0);

    const checkpoint = (cursor: number, status: string, text: string) => {
      service.receive([{
        threadId: thread.id, afterCursor: String(cursor - 1), throughCursor: String(cursor), hasMore: false,
        changes: [{
          threadId: thread.id, cursor: String(cursor), kind: "message",
          message: { ...tail, version: String(cursor), status, textBody: { text } },
        }],
      }]);
      flush();
    };
    checkpoint(2, "running", "你");
    assert.equal(service.store.messages.at(-3)?.textBody?.text, "你好!");
    preview("?", 7);
    checkpoint(3, "completed", "corrected answer");
    preview("stale", 8);
    flush();
    assert.equal(service.store.messages.at(-3)?.preview, undefined);
    assert.equal(service.store.messages.at(-3)?.textBody?.text, "corrected answer");
    assert.equal(snapshot(service.store).messages[0], before[0]);
  });
});

it("projects the first visible token without a body and quotes pending deltas before the next frame", async (t) => {
  const thread = makeThread("empty-placeholder");
  const message = {
    ...makeMessage(thread.id, "answer", "1", "", "assistant"),
    textBody: undefined, status: "running", semantics: { userVisibleAssistantResponse: true },
  };
  const service = new ThreadService({
    thread: async () => thread,
    snapshot: async () => ({
      thread, changeCursor: "1", runs: [makeRun(thread.id, message.runId, "running")],
      interactions: [], messages: [message], hasMore: false,
    }),
    queuedInputs: async () => ({ queuedInputs: [] }),
    changes: async () => ({ changes: [], afterCursor: "1", throughCursor: "1", hasMore: false }),
  } as never, thread as never, "client", () => undefined, () => undefined);
  t.after(() => service.dispose());
  await service.refresh();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const preview = (text: string, offset: number) => service.receivePreview({
    threadId: thread.id, runId: message.runId, messageId: message.id, kind: "KIND_ASSISTANT_TEXT", text, offset,
  } as never);
  preview("first", 0);
  t.mock.timers.tick(50);
  const row = service.store.messages[0]!;
  assert.equal(row.textBody?.text, "first");
  preview(" second", 5);
  t.mock.timers.tick(50);
  assert.equal(service.store.messages[0], row);
  assert.equal(row.preview?.store.current?.textBody?.text, "first second");
  preview(" third", 12);
  service.selectReply(message.id);
  assert.equal(service.store.replyTo, undefined);
  service.store.runs[0]!.run.state = "completed";
  service.selectReply(message.id);
  assert.equal(service.store.replyTo?.excerpt, "first second third");
});

for (const scenario of ["tail", "failed read", "silent socket"]) it(`recovers a lost terminal page: ${scenario}`, async (t) => {
  const thread = {
    id: "thread-version-heal",
    agentComputerId: "computer-1",
    agentKey: "codex",
    status: "open",
    version: "10",
  };
  let changesCalls = 0;
  let failNext = false;
  let deliverTail = false;
  const service = new ThreadService({
    thread: async () => thread,
    snapshot: async () => ({
      thread,
      changeCursor: "10",
      runs: [makeRun(thread.id, "run-1", "running")],
      interactions: [],
      messages: [],
      hasMore: false,
      nextHistoryCursor: "",
    }),
    queuedInputs: async () => ({ queuedInputs: [] }),
    demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
    releaseDemand: async () => undefined,
    changes: async (_id: string, after: string) => {
      changesCalls += 1;
      if (failNext) {
        failNext = false;
        throw new Error("offline");
      }
      if (!deliverTail) {
        return {
          afterCursor: after,
          throughCursor: after,
          hasMore: false,
          changes: [],
        };
      }
      return {
        afterCursor: after,
        throughCursor: "12",
        hasMore: false,
        changes: [
          {
            threadId: thread.id,
            cursor: "12",
            kind: "run",
            run: makeRun(thread.id, "run-1", "completed"),
          },
        ],
      };
    },
  } as never, thread as never, "client-1", () => undefined, () => undefined, () => true);
  t.after(() => service.dispose());

  t.mock.timers.enable({ apis: ["setTimeout"] });
  await service.open();
  const baselineCalls = changesCalls;

  // Case 1: summary version advances to 11, then conversation.changed catches up before grace timer fires -> 0 HTTP reads.
  service.observeServerVersion("11");
  service.receive([
    {
      threadId: thread.id,
      afterCursor: "10",
      throughCursor: "11",
      hasMore: false,
      changes: [],
    },
  ]);
  t.mock.timers.tick(2_500);
  assert.equal(changesCalls, baselineCalls);

  deliverTail = true;
  failNext = scenario === "failed read";
  if (scenario !== "silent socket") service.observeServerVersion("12");
  t.mock.timers.tick(scenario === "silent socket" ? 30_000 : 2_000);
  await service.settled();
  if (scenario === "failed read") {
    assert.equal(changesCalls, baselineCalls + 1);
    t.mock.timers.tick(5_000);
    await service.settled();
  }
  assert.equal(service.store.runs[0]?.run.state, "completed");
  t.mock.timers.tick(30_000);
  assert.equal(changesCalls, baselineCalls + (scenario === "failed read" ? 2 : 1));
});

it("backs off exponentially without giving up on an unreached announced version, and resets backoff for a newer one", async (t) => {
  const thread = {
    id: "thread-version-unreached",
    agentComputerId: "computer-1",
    agentKey: "codex",
    status: "open",
    version: "10",
  };
  let changesCalls = 0;
  const service = new ThreadService({
    thread: async () => thread,
    snapshot: async () => ({
      thread,
      changeCursor: "10",
      runs: [],
      interactions: [],
      messages: [],
      hasMore: false,
      nextHistoryCursor: "",
    }),
    queuedInputs: async () => ({ queuedInputs: [] }),
    demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
    releaseDemand: async () => undefined,
    changes: async (_id: string, after: string) => {
      changesCalls += 1;
      return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
    },
  } as never, thread as never, "client-1", () => undefined, () => undefined, () => true);
  t.after(() => service.dispose());

  t.mock.timers.enable({ apis: ["setTimeout"] });
  await service.open();
  const baselineCalls = changesCalls;
  const runFor = async (ms: number) => {
    for (let elapsed = 0; elapsed < ms; elapsed += 1_000) {
      t.mock.timers.tick(1_000);
      await service.settled();
    }
  };

  service.observeServerVersion("12");
  await runFor(10 * 60_000);
  const readsFirst10m = changesCalls - baselineCalls;
  // Backoff 1.8s -> 3.6s -> ... -> 300s cap (+ routine lease-renewal checks): bounded, no 1.8s read storm.
  assert.ok(readsFirst10m >= 8 && readsFirst10m <= 16, `expected bounded backoff reads in 10m, got ${readsFirst10m}`);

  // Continues polling at the 5-minute cap rather than giving up permanently.
  const beforeSecond10m = changesCalls;
  await runFor(10 * 60_000);
  assert.ok(changesCalls > beforeSecond10m, "must keep converging instead of giving up");

  // A strictly newer announced version immediately resets backoff back to 1.8s.
  const beforeNewer = changesCalls;
  service.observeServerVersion("13");
  t.mock.timers.tick(2_000);
  await service.settled();
  assert.equal(changesCalls, beforeNewer + 1);
});

it("ThreadService live-demand recovery uses monotonic elapsed time even when client wall clock lags behind server", async (t) => {
  const origDateNow = Date.now;
  let fakeWall = 1_000_000_000;
  Date.now = () => fakeWall;
  t.after(() => {
    Date.now = origDateNow;
  });

  const thread = {
    id: "thread-clock-skew",
    agentComputerId: "computer-1",
    agentKey: "codex",
    status: "open",
  };
  let changesCalls = 0;
  let demandCalls = 0;
  const service = new ThreadService({
    thread: async () => thread,
    snapshot: async () => ({
      thread,
      changeCursor: "5",
      runs: [],
      interactions: [],
      messages: [],
      hasMore: false,
      nextHistoryCursor: "",
    }),
    queuedInputs: async () => ({ queuedInputs: [] }),
    // Simulate client wall clock 10 minutes behind server: raw expiresAt - Date.now() = 20 minutes!
    demand: async () => {
      demandCalls += 1;
      return { expiresAt: new Date(fakeWall + 20 * 60_000).toISOString() };
    },
    releaseDemand: async () => undefined,
    changes: async (_id: string, after: string) => {
      changesCalls += 1;
      return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
    },
  } as never, thread as never, "client-1", () => undefined, () => undefined, () => true);
  t.after(() => service.dispose());

  t.mock.timers.enable({ apis: ["setTimeout"] });
  await service.open();
  const baselineChanges = changesCalls;
  assert.equal(demandCalls, 1);

  // Simulate Chrome background throttling delaying renewal past the 180s assumed for a skewed clock.
  fakeWall += 190_000;
  t.mock.timers.tick(90_000);
  await Promise.resolve();
  await service.settled();

  assert.equal(demandCalls, 2);
  // Despite skewed server expiresAt appearing far in the future, monotonic/clamped TTL detects lapse and recovers.
  assert.equal(changesCalls, baselineChanges + 1);
});

it("ThreadService stops renewing live demand once the sign-in is refused and resumes when the page returns", async (t) => {
  const listeners = new Set<() => void>();
  const page = {
    hidden: false,
    addEventListener: (type: string, listener: () => void) => { if (type === "visibilitychange") listeners.add(listener); },
    removeEventListener: (_type: string, listener: () => void) => { listeners.delete(listener); },
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: page });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  });
  const thread = { id: "thread-signed-out", agentComputerId: "computer-1", agentKey: "codex", status: "open" };
  let refusal: Error | null = null;
  let demandCalls = 0;
  const signedOut: boolean[] = [];
  const service = new ThreadService({
    thread: async () => thread,
    snapshot: async () => ({
      thread, changeCursor: "5", runs: [], interactions: [], messages: [], hasMore: false, nextHistoryCursor: "",
    }),
    queuedInputs: async () => ({ queuedInputs: [] }),
    demand: async () => {
      demandCalls += 1;
      if (refusal) throw refusal;
      return { expiresAt: new Date(Date.now() + 180_000).toISOString() };
    },
    releaseDemand: async () => undefined,
    changes: async (_id: string, after: string) =>
      ({ afterCursor: after, throughCursor: after, hasMore: false, changes: [] }),
  } as never, thread as never, "client-1", () => undefined, () => undefined, () => true,
  "", undefined, undefined, undefined, undefined, undefined, undefined, (value) => signedOut.push(value));
  t.after(() => service.dispose());
  const pass = async (ms: number) => {
    t.mock.timers.tick(ms);
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    await service.settled();
  };

  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000_000 });
  await service.open();
  assert.equal(demandCalls, 1);

  // An outage is temporary: the renewal keeps trying.
  refusal = new DokodServerError("unavailable", 503, "UNAVAILABLE");
  await pass(90_000);
  await pass(10_000);
  assert.equal(demandCalls, 3);

  // A refused sign-in is not: nothing changes until the user signs in again.
  refusal = new DokodServerError("signed out", 401, "UNAUTHENTICATED");
  await pass(10_000);
  for (let i = 0; i < 12; i += 1) await pass(10_000);
  assert.equal(demandCalls, 4);
  assert.equal(signedOut.at(-1), true);

  // Coming back to the page asks once more, here after signing in from another tab.
  refusal = null;
  for (const listener of listeners) listener();
  await pass(0);
  assert.equal(demandCalls, 5);
  assert.equal(signedOut.at(-1), false);
  await pass(90_000);
  assert.equal(demandCalls, 6);
});

it("ThreadService renews a ten-minute live demand every four minutes", async (t) => {
  const thread = { id: "thread-renewal", agentComputerId: "computer-1", agentKey: "codex", status: "open" };
  let demandCalls = 0;
  const service = new ThreadService({
    thread: async () => thread,
    snapshot: async () => ({
      thread, changeCursor: "5", runs: [], interactions: [], messages: [], hasMore: false, nextHistoryCursor: "",
    }),
    queuedInputs: async () => ({ queuedInputs: [] }),
    demand: async () => {
      demandCalls += 1;
      // The Server stamps the expiry after the request left the page.
      return { expiresAt: new Date(Date.now() + 600_000 + 50).toISOString() };
    },
    releaseDemand: async () => undefined,
    changes: async (_id: string, after: string) =>
      ({ afterCursor: after, throughCursor: after, hasMore: false, changes: [] }),
  } as never, thread as never, "client-1", () => undefined, () => undefined, () => true);
  t.after(() => service.dispose());
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await service.open();
  assert.equal(demandCalls, 1);
  for (let minute = 1; minute <= 12; minute += 1) {
    t.mock.timers.tick(60_000);
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    await service.settled();
  }
  assert.equal(demandCalls, 4);
});

describe("ThreadService unconfirmed input reconciliation", () => {
  it("stays in reconciling state without flashing unconfirmed error when WS confirms during an in-flight recovery sync and POST response is lost", async (t) => {
    const { subscribe } = await import("valtio/vanilla");
    const thread = makeThread("t-reconcile-ws-during-sync");
    const recoveryChangesGate = deferred<{
      afterCursor: string;
      throughCursor: string;
      hasMore: boolean;
      changes: unknown[];
    }>();
    const acceptDispatched = deferred<string>();
    const acceptGate = deferred<never>();
    const receiptLookupCalled = deferred<void>();
    let changesCallCount = 0;
    let capturedInputId = "";

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "10",
          runs: [],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        queuedInput: async () => {
          receiptLookupCalled.resolve();
          throw new TypeError("receipt lookup failed transiently");
        },
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => {
          changesCallCount += 1;
          if (changesCallCount === 1) {
            // In-flight #2535 recovery sync stays open while user sends & WS delivers confirmation.
            return recoveryChangesGate.promise;
          }
          return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
        },
        acceptInput: async (_target: string, inputId: string, _content: unknown[], signal: AbortSignal) => {
          capturedInputId = inputId;
          acceptDispatched.resolve(inputId);
          signal.addEventListener("abort", () => acceptGate.reject(signal.reason), { once: true });
          return acceptGate.promise;
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    await service.open();
    assert.equal(changesCallCount, 0);

    let sawEscalatedBubbleUnconfirmed = false;
    let sawEscalatedComposerDanger = false;
    const recordSnapshot = () => {
      if (service.store.pendingInputs.some((item) => item.status === "unconfirmed" && !item.reconciling)) {
        sawEscalatedBubbleUnconfirmed = true;
      }
      if (service.store.sendUnconfirmed && !service.store.sendReconciling) {
        sawEscalatedComposerDanger = true;
      }
    };
    t.after(subscribe(service.store, recordSnapshot, true));

    // 1. Trigger a #2535 foreground/gap recovery sync so `this.syncing` is active.
    const recoveryPromise = service.refresh();
    await Promise.resolve();
    assert.equal(changesCallCount, 1);

    // 2. Send a user message while recovery sync is in flight.
    service.changeText("你好，补查测试");
    const sending = service.send("auto");
    capturedInputId = await acceptDispatched.promise;
    assert.ok(capturedInputId, "acceptInput should have been dispatched");

    // 3. Server admits the message and pushes canonical user message over WS,
    // which is buffered because the #2535 recovery sync is still active.
    const canonicalUserMessage = {
      id: "msg-ws-confirmed",
      threadId: thread.id,
      runId: "run-2",
      ordinal: "1",
      version: "1",
      role: "user",
      kind: "text",
      status: "completed",
      textBody: { text: "你好，补查测试" },
      input: { inputId: capturedInputId, text: "你好，补查测试" },
    };
    service.receive([
      {
        threadId: thread.id,
        afterCursor: "10",
        throughCursor: "11",
        hasMore: false,
        changes: [
          {
            threadId: thread.id,
            cursor: "11",
            kind: "message",
            message: canonicalUserMessage as never,
          },
        ],
      },
    ]);

    // 4. POST response is lost (uncertain network error).
    acceptGate.reject(new TypeError("network connection lost"));
    await receiptLookupCalled.promise;
    await Promise.resolve();

    // While recovery sync is still open, state must stay in neutral reconciling mode (never red danger).
    assert.equal(service.store.sendUnconfirmed, true);
    assert.equal(service.store.sendReconciling, true);
    assert.equal(service.store.sendUnconfirmedError, "");
    assert.equal(service.store.pendingInputs[0]?.status, "unconfirmed");
    assert.equal(service.store.pendingInputs[0]?.reconciling, true);
    assert.equal(service.store.commandError, "");
    assert.equal(sawEscalatedBubbleUnconfirmed, false);
    assert.equal(sawEscalatedComposerDanger, false);

    // 5. Recovery sync finishes and flushes buffered WS page -> smooth convergence.
    recoveryChangesGate.resolve({
      afterCursor: "10",
      throughCursor: "10",
      hasMore: false,
      changes: [],
    });
    await recoveryPromise;
    await sending;
    await service.settled();

    assert.equal(sawEscalatedBubbleUnconfirmed, false);
    assert.equal(sawEscalatedComposerDanger, false);
    assert.equal(service.store.pendingInputs.length, 0);
    assert.equal(service.store.sendUnconfirmed, false);
    assert.equal(service.store.sendReconciling, false);
    assert.equal(service.store.sendUnconfirmedError, "");
    assert.equal(service.store.commandError, "");
    assert.equal(
      service.store.messages.some((m) => m.id === "msg-ws-confirmed" && m.input?.inputId === capturedInputId),
      true,
    );
  });

  it("escalates to unconfirmed danger state after automatic reconciliation fails, and preserves retry recovery", async (t) => {
    const thread = makeThread("t-reconcile-fails");
    const receiptCalled = deferred<void>();
    const receiptGate = deferred<never>();
    let failSync = true;
    let acceptCalls = 0;
    const submittedIds: string[] = [];

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "1",
          runs: [],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => {
          if (failSync) throw new TypeError("offline during recovery");
          return { queuedInputs: [] };
        },
        queuedInput: async () => {
          receiptCalled.resolve();
          return receiptGate.promise;
        },
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => ({
          afterCursor: after,
          throughCursor: after,
          hasMore: false,
          changes: [],
        }),
        acceptInput: async (_target: string, inputId: string, content: unknown[]) => {
          acceptCalls += 1;
          submittedIds.push(inputId);
          if (acceptCalls === 1) {
            throw new DOMException("timed out", "TimeoutError");
          }
          return {
            id: "qi-retry-1",
            threadId: thread.id,
            inputId,
            state: "admitted",
            version: "1",
            prompt: "重发恢复测试",
            content,
            acceptedOrder: "1",
            acceptedAtUnixMs: String(Date.now()),
            runId: "run-2",
          };
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    failSync = false;
    await service.open();
    failSync = true;

    service.changeText("重发恢复测试");
    const sending = service.send("auto");
    await receiptCalled.promise;
    await Promise.resolve();

    // Mid-reconciliation: bubble & composer stay in neutral reconciling mode, manual retry is gated.
    assert.equal(service.store.sendUnconfirmed, true);
    assert.equal(service.store.sendReconciling, true);
    assert.equal(service.store.sendUnconfirmedError, "");
    assert.equal(service.store.pendingInputs[0]?.status, "unconfirmed");
    assert.equal(service.store.pendingInputs[0]?.reconciling, true);
    assert.equal(service.store.commandError, "");
    await service.retrySend();
    assert.equal(acceptCalls, 1, "retrySend must not re-dispatch while reconciliation is still in flight");

    // Automatic reconciliation fails (receipt lookup fails + canonical refresh fails offline).
    receiptGate.reject(new TypeError("receipt lookup offline"));
    await sending;

    // Now escalated to real unconfirmed state so bubble shows red badge and composer enables recovery actions.
    assert.equal(service.store.sendUnconfirmed, true);
    assert.equal(service.store.sendReconciling, false);
    assert.equal(service.store.sendUnconfirmedError, "agent.errors.submitTimedOutUnconfirmed");
    assert.equal(service.store.pendingInputs[0]?.status, "unconfirmed");
    assert.equal(service.store.pendingInputs[0]?.reconciling, false);
    assert.equal(service.store.commandError, "");

    // Recovery path 1: retrySend resends with the same inputId and clears unconfirmed + error cleanly.
    failSync = false;
    await service.retrySend();
    await service.settled();
    assert.equal(acceptCalls, 2);
    assert.equal(submittedIds[1], submittedIds[0]);
    assert.equal(service.store.sendUnconfirmed, false);
    assert.equal(service.store.sendReconciling, false);
    assert.equal(service.store.sendUnconfirmedError, "");
    assert.equal(service.store.commandError, "");
  });

  it("restores draft with inputNotAcceptedResend when manual refresh proves unconfirmed input was never admitted", async (t) => {
    const thread = makeThread("t-reconcile-draft-restore");
    let failSync = false;

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "1",
          runs: [],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => {
          if (failSync) throw new TypeError("offline");
          return { queuedInputs: [] };
        },
        queuedInput: async () => {
          throw new TypeError("offline");
        },
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => ({
          afterCursor: after,
          throughCursor: after,
          hasMore: false,
          changes: [],
        }),
        acceptInput: async () => {
          throw new TypeError("network drop");
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    await service.open();
    failSync = true;
    service.changeText("需要恢复的草稿");
    await service.send("auto");

    assert.equal(service.store.sendUnconfirmed, true);
    assert.equal(service.store.sendReconciling, false);
    assert.equal(service.store.text, "");

    // Network recovers and user checks status -> server proves input was never admitted -> draft restored.
    failSync = false;
    await service.refresh();
    assert.equal(service.store.sendUnconfirmed, false);
    assert.equal(service.store.sendReconciling, false);
    assert.equal(service.store.pendingInputs.length, 0);
    assert.equal(service.store.text, "需要恢复的草稿");
    assert.equal(service.store.commandError, "agent.errors.inputNotAcceptedResend");
  });

  it("flushes buffered WS confirmation before settling recoveryInputIds during a reconciliation refresh", async (t) => {
    const thread = makeThread("t-reconcile-ws-buffered-self-sync");
    const syncQueuedGate = deferred<{ queuedInputs: unknown[] }>();
    const syncQueuedEntered = deferred<void>();
    let capturedInputId = "";
    let queuedInputsCalls = 0;

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "10",
          runs: [],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => {
          queuedInputsCalls += 1;
          if (queuedInputsCalls === 2) {
            syncQueuedEntered.resolve();
            return syncQueuedGate.promise;
          }
          return { queuedInputs: [] };
        },
        queuedInput: async () => {
          throw new TypeError("receipt lookup missed");
        },
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => ({
          afterCursor: after,
          throughCursor: after,
          hasMore: false,
          changes: [],
        }),
        acceptInput: async (_target: string, inputId: string) => {
          capturedInputId = inputId;
          throw new TypeError("network drop");
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    await service.open();
    service.changeText("补查期间 WS 到达");
    const sending = service.send("auto");
    await syncQueuedEntered.promise;

    // WS confirmation arrives while the reconciliation refresh (whose recoveryInputIds
    // already includes capturedInputId) is still running and gets buffered.
    service.receive([
      {
        threadId: thread.id,
        afterCursor: "10",
        throughCursor: "11",
        hasMore: false,
        changes: [
          {
            threadId: thread.id,
            cursor: "11",
            kind: "message",
            message: {
              id: "msg-buffered-confirm",
              threadId: thread.id,
              runId: "run-2",
              ordinal: "1",
              version: "1",
              role: "user",
              kind: "text",
              status: "completed",
              textBody: { text: "补查期间 WS 到达" },
              input: { inputId: capturedInputId, text: "补查期间 WS 到达" },
            } as never,
          },
        ],
      },
    ]);

    syncQueuedGate.resolve({ queuedInputs: [] });
    await sending;
    await service.settled();

    // Must settle from buffered WS confirmation — never restore draft or emit inputNotAcceptedResend.
    assert.equal(service.store.sendUnconfirmed, false);
    assert.equal(service.store.sendReconciling, false);
    assert.equal(service.store.text, "");
    assert.equal(service.store.commandError, "");
    assert.equal(
      service.store.messages.some((m) => m.id === "msg-buffered-confirm" && m.input?.inputId === capturedInputId),
      true,
    );
  });

  it("keeps reconciling across a gap-triggered follow-up sync when initial wasSyncing is false and preserves non-delivery errors", async (t) => {
    const { subscribe } = await import("valtio/vanilla");
    const thread = makeThread("t-reconcile-gap-followup");
    const syncAGate = deferred<{ afterCursor: string; throughCursor: string; hasMore: boolean; changes: unknown[] }>();
    const syncAEntered = deferred<void>();
    const syncBGate = deferred<{ afterCursor: string; throughCursor: string; hasMore: boolean; changes: unknown[] }>();
    const syncBEntered = deferred<void>();
    let changesCalls = 0;
    let acceptCalls = 0;
    let capturedInputId = "";

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "10",
          runs: [],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        queuedInput: async () => {
          throw new TypeError("receipt lookup missed");
        },
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => {
          changesCalls += 1;
          if (changesCalls === 1) {
            syncAEntered.resolve();
            return syncAGate.promise;
          }
          if (changesCalls === 2) {
            syncBEntered.resolve();
            return syncBGate.promise;
          }
          return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
        },
        acceptInput: async (_target: string, inputId: string) => {
          acceptCalls += 1;
          capturedInputId = inputId;
          throw new TypeError("network drop");
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    await service.open();
    assert.equal(changesCalls, 0);

    let sawEscalatedBubbleUnconfirmed = false;
    let sawEscalatedComposerDanger = false;
    t.after(
      subscribe(
        service.store,
        () => {
          if (service.store.pendingInputs.some((item) => item.status === "unconfirmed" && !item.reconciling)) {
            sawEscalatedBubbleUnconfirmed = true;
          }
          if (service.store.sendUnconfirmed && !service.store.sendReconciling) {
            sawEscalatedComposerDanger = true;
          }
        },
        true,
      ),
    );

    // Initial wasSyncing === false: send fails uncertainly and starts Sync A itself.
    service.changeText("游标缺口接续补查");
    const sending = service.send("auto");
    await syncAEntered.promise;

    // A WS page with a cursor gap (local 10, page 11 -> 12) arrives while Sync A runs.
    service.receive([
      {
        threadId: thread.id,
        afterCursor: "11",
        throughCursor: "12",
        hasMore: false,
        changes: [
          {
            threadId: thread.id,
            cursor: "12",
            kind: "message",
            message: {
              id: "msg-gap-ws",
              threadId: thread.id,
              runId: "run-2",
              ordinal: "1",
              version: "1",
              role: "user",
              kind: "text",
              status: "completed",
              textBody: { text: "游标缺口接续补查" },
              input: { inputId: capturedInputId, text: "游标缺口接续补查" },
            } as never,
          },
        ],
      },
    ]);

    // Sync A finishes with cursor 10; receiveObserved sees gap 11 > 10 and starts follow-up Sync B.
    syncAGate.resolve({ afterCursor: "10", throughCursor: "10", hasMore: false, changes: [] });
    await syncBEntered.promise;
    await Promise.resolve();

    // While follow-up Sync B is still pending, reconciling must stay active with zero red flash.
    assert.equal(service.store.sendUnconfirmed, true);
    assert.equal(service.store.sendReconciling, true);
    assert.equal(service.store.sendUnconfirmedError, "");
    assert.equal(service.store.pendingInputs[0]?.status, "unconfirmed");
    assert.equal(service.store.pendingInputs[0]?.reconciling, true);
    assert.equal(sawEscalatedBubbleUnconfirmed, false);
    assert.equal(sawEscalatedComposerDanger, false);
    await service.retrySend();
    assert.equal(acceptCalls, 1, "retrySend must stay gated while follow-up Sync B is running");

    const oversized = { name: "huge.bin", type: "application/octet-stream", size: (DRAFT_FILE_LIMIT_MIB + 1) * 1024 * 1024 } as File;
    service.addFiles([oversized]);
    assert.equal(service.store.commandError, "agent.errors.fileSizeLimitExceeded");
    assert.equal(service.store.sendReconciling, true);
    assert.equal(service.store.sendUnconfirmedError, "");

    // Follow-up Sync B delivers the canonical confirmation -> smooth convergence, never flashed red.
    syncBGate.resolve({
      afterCursor: "10",
      throughCursor: "12",
      hasMore: false,
      changes: [
        {
          threadId: thread.id,
          cursor: "12",
          kind: "message",
          message: {
            id: "msg-gap-confirmed",
            threadId: thread.id,
            runId: "run-2",
            ordinal: "1",
            version: "1",
            role: "user",
            kind: "text",
            status: "completed",
            textBody: { text: "游标缺口接续补查" },
            input: { inputId: capturedInputId, text: "游标缺口接续补查" },
          } as never,
        },
      ],
    });
    await sending;
    await service.settled();

    assert.equal(sawEscalatedBubbleUnconfirmed, false);
    assert.equal(sawEscalatedComposerDanger, false);
    assert.equal(service.store.pendingInputs.length, 0);
    assert.equal(service.store.sendUnconfirmed, false);
    assert.equal(service.store.sendReconciling, false);
    assert.equal(service.store.sendUnconfirmedError, "");
    assert.equal(service.store.commandError, "agent.errors.fileSizeLimitExceeded");
    assert.equal(
      service.store.messages.some((m) => m.id === "msg-gap-confirmed" && m.input?.inputId === capturedInputId),
      true,
    );
  });

  it("exits reconciling after INPUT_RECONCILE_WAIT_MS when a follow-up sync hangs and allows manual retry", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const thread = makeThread("t-reconcile-wait-cap");
    const syncAGate = deferred<{ afterCursor: string; throughCursor: string; hasMore: boolean; changes: unknown[] }>();
    const syncAEntered = deferred<void>();
    const syncBGate = deferred<{ afterCursor: string; throughCursor: string; hasMore: boolean; changes: unknown[] }>();
    const syncBEntered = deferred<void>();
    let changesCalls = 0;
    let acceptCalls = 0;
    const submittedIds: string[] = [];

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "10",
          runs: [],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        queuedInput: async () => {
          throw new TypeError("receipt lookup missed");
        },
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => {
          changesCalls += 1;
          if (changesCalls === 1) {
            syncAEntered.resolve();
            return syncAGate.promise;
          }
          if (changesCalls === 2) {
            syncBEntered.resolve();
            return syncBGate.promise;
          }
          return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
        },
        acceptInput: async (_target: string, inputId: string, content: unknown[]) => {
          acceptCalls += 1;
          submittedIds.push(inputId);
          if (acceptCalls === 1) {
            throw new DOMException("timed out", "TimeoutError");
          }
          return {
            id: "qi-retry-after-cap",
            threadId: thread.id,
            inputId,
            state: "admitted",
            version: "1",
            prompt: "超时放开重发",
            content,
            acceptedOrder: "1",
            acceptedAtUnixMs: String(Date.now()),
            runId: "run-2",
          };
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    await service.open();
    service.changeText("超时放开重发");
    const sending = service.send("auto");
    await syncAEntered.promise;

    // Trigger follow-up Sync B via gap WS page, then leave Sync B hung.
    service.receive([
      {
        threadId: thread.id,
        afterCursor: "11",
        throughCursor: "12",
        hasMore: false,
        changes: [],
      },
    ]);
    syncAGate.resolve({ afterCursor: "10", throughCursor: "10", hasMore: false, changes: [] });
    await syncBEntered.promise;

    // Just before the wait cap, reconciling is still active.
    t.mock.timers.tick(INPUT_RECONCILE_WAIT_MS - 1);
    await Promise.resolve();
    assert.equal(service.store.sendUnconfirmed, true);
    assert.equal(service.store.sendReconciling, true);

    // Crossing INPUT_RECONCILE_WAIT_MS exits reconciling even while Sync B is still hung.
    t.mock.timers.tick(1);
    await sending;
    assert.equal(service.store.sendUnconfirmed, true);
    assert.equal(service.store.sendReconciling, false);
    assert.equal(service.store.pendingInputs[0]?.reconciling, false);
    assert.equal(service.store.sendUnconfirmedError, "agent.errors.submitTimedOutUnconfirmed");

    // Manual retry succeeds immediately with the same inputId.
    await service.retrySend();
    assert.equal(acceptCalls, 2);
    assert.equal(submittedIds[1], submittedIds[0]);
    assert.equal(service.store.sendUnconfirmed, false);
    assert.equal(service.store.sendReconciling, false);
    assert.equal(service.store.sendUnconfirmedError, "");

    // Late completion of hung Sync B must not regress the confirmed input.
    syncBGate.resolve({ afterCursor: "10", throughCursor: "10", hasMore: false, changes: [] });
    await service.settled();
    assert.equal(service.store.sendUnconfirmed, false);
  });

  it("ignores stale pre-retry sync empty results so a timed-out reconcile never rejects a newer retry of the same inputId", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const thread = makeThread("t-reconcile-stale-attempt");
    const staleSyncGate = deferred<{ afterCursor: string; throughCursor: string; hasMore: boolean; changes: unknown[] }>();
    const staleSyncEntered = deferred<void>();
    const staleSyncQueuedCalled = deferred<void>();
    const retryReceiptEntered = deferred<void>();
    const retryReceiptGate = deferred<Record<string, unknown>>();
    let changesCalls = 0;
    let queuedInputCalls = 0;
    let acceptCalls = 0;
    const submittedIds: string[] = [];

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "10",
          runs: [],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async (_id: string, _after?: string, _signal?: AbortSignal, recoveryIds?: readonly string[]) => {
          if (recoveryIds?.length) staleSyncQueuedCalled.resolve();
          return { queuedInputs: [] };
        },
        queuedInput: async () => {
          queuedInputCalls += 1;
          if (queuedInputCalls === 1) {
            throw new TypeError("first receipt lookup missed");
          }
          retryReceiptEntered.resolve();
          return retryReceiptGate.promise as never;
        },
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => {
          changesCalls += 1;
          if (changesCalls === 1) {
            staleSyncEntered.resolve();
            return staleSyncGate.promise;
          }
          return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
        },
        acceptInput: async (_target: string, inputId: string) => {
          acceptCalls += 1;
          submittedIds.push(inputId);
          // Both initial POST and retry POST lose response after server admission.
          throw new TypeError("network drop");
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    await service.open();
    service.changeText("重发不被旧补查误杀");
    const firstSend = service.send("auto");
    await staleSyncEntered.promise;

    // 1. First reconcile Sync A hangs past INPUT_RECONCILE_WAIT_MS -> exits checking so user can retry.
    t.mock.timers.tick(INPUT_RECONCILE_WAIT_MS);
    await firstSend;
    assert.equal(service.store.sendUnconfirmed, true);
    assert.equal(service.store.sendReconciling, false);

    // 2. User retries with the SAME inputId; retry POST also loses response and waits on retry receipt lookup.
    const retrySend = service.retrySend();
    await retryReceiptEntered.promise;
    assert.equal(acceptCalls, 2);
    assert.equal(submittedIds[1], submittedIds[0]);
    assert.equal(service.store.sendUnconfirmed, true);
    assert.equal(service.store.sendReconciling, true);

    // 3. Stale Sync A (from attempt 0) finally returns empty while attempt 1 is still reconciling.
    // Must NOT reject attempt 1, restore draft, or emit inputNotAcceptedResend.
    staleSyncGate.resolve({ afterCursor: "10", throughCursor: "10", hasMore: false, changes: [] });
    await staleSyncQueuedCalled.promise;
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(service.store.pendingInputs.length, 1);
    assert.equal(service.store.pendingInputs[0]?.status, "unconfirmed");
    assert.equal(service.store.pendingInputs[0]?.reconciling, true);
    assert.equal(service.store.text, "");
    assert.equal(service.store.commandError, "");

    // 4. Retry's authoritative receipt lookup confirms admission -> settles cleanly.
    retryReceiptGate.resolve({
      id: "qi-retry-admitted",
      threadId: thread.id,
      inputId: submittedIds[0],
      state: "admitted",
      version: "1",
      prompt: "重发不被旧补查误杀",
      content: [{ type: "text", text: "重发不被旧补查误杀" }],
      acceptedOrder: "1",
      acceptedAtUnixMs: String(Date.now()),
      runId: "run-2",
    });
    await retrySend;
    await service.settled();

    assert.equal(service.store.sendUnconfirmed, false);
    assert.equal(service.store.sendReconciling, false);
    assert.equal(service.store.sendUnconfirmedError, "");
    assert.equal(service.store.text, "");
    assert.equal(service.store.commandError, "");
  });
});

describe("ThreadService catch-up when the realtime socket becomes ready", () => {
  type Changes = { afterCursor: string; throughCursor: string; hasMore: boolean; changes: unknown[] };
  const nothingNew = (after: string): Changes => ({
    afterCursor: after,
    throughCursor: after,
    hasMore: false,
    changes: [],
  });

  function openedAfterHomeRead(overrides: {
    changes?: (after: string, call: number) => Promise<Changes> | Changes;
    queuedInputs?: (call: number, recoveryIds: readonly string[]) => Promise<{ queuedInputs: unknown[] }>;
  } = {}) {
    const thread = { ...makeThread("t-ready"), origin: "router" };
    const calls = {
      thread: 0,
      snapshot: 0,
      queuedInputs: 0,
      changes: [] as string[],
      recoveryIds: [] as string[][],
    };
    let ready = false;
    const service = new ThreadService(
      {
        thread: async () => {
          calls.thread += 1;
          return thread;
        },
        snapshot: async () => {
          calls.snapshot += 1;
          throw new Error("a catch-up never needs a snapshot");
        },
        queuedInputs: async (_id: string, _after?: string, _signal?: AbortSignal, recoveryIds: readonly string[] = []) => {
          calls.queuedInputs += 1;
          calls.recoveryIds.push([...recoveryIds]);
          return overrides.queuedInputs?.(calls.queuedInputs, recoveryIds) ?? { queuedInputs: [] };
        },
        demand: async () => ({ expiresAt: new Date(Date.now() + 60_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => {
          calls.changes.push(after);
          return overrides.changes?.(after, calls.changes.length) ?? nothingNew(after);
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => ready,
    );
    const homeRead = {
      thread,
      changeCursor: "5",
      runs: [],
      interactions: [],
      messages: [makeMessage(thread.id, "m1", "1", "hello")],
      hasMore: false,
      nextHistoryCursor: "",
    };
    return {
      thread,
      calls,
      service,
      open: () => service.open(thread as never, homeRead as never),
      becomeReady: async () => {
        ready = true;
        service.recoverInitialConnection();
        await service.settled();
      },
    };
  }

  it("reads only the changes after its cursor when the socket becomes ready after the first read", async (t) => {
    const { calls, service, open, becomeReady } = openedAfterHomeRead();
    t.after(() => service.dispose());
    await open();
    assert.deepEqual(calls.changes, ["5"]);
    assert.equal(calls.queuedInputs, 1);
    assert.equal(calls.thread, 0);

    await becomeReady();

    assert.deepEqual(calls.changes, ["5", "5"]);
    assert.equal(calls.queuedInputs, 1);
    assert.equal(calls.thread, 0);
    assert.equal(calls.snapshot, 0);
    assert.equal(service.store.phase, "ready");
    assert.equal(service.store.error, "");
  });

  it("applies a change committed between the first read and the socket becoming ready", async (t) => {
    const { calls, service, open, becomeReady } = openedAfterHomeRead({
      changes: (after, call) =>
        call === 1
          ? nothingNew(after)
          : {
              afterCursor: after,
              throughCursor: "6",
              hasMore: false,
              changes: [
                {
                  threadId: "t-ready",
                  cursor: "6",
                  kind: "message",
                  message: makeMessage("t-ready", "m2", "2", "committed in the gap", "assistant"),
                },
              ],
            },
    });
    t.after(() => service.dispose());
    await open();
    assert.deepEqual(service.store.messages.map((m) => m.id), ["m1"]);

    await becomeReady();

    assert.deepEqual(service.store.messages.map((m) => m.id), ["m1", "m2"]);
    await service.refresh();
    assert.equal(calls.changes.at(-1), "6");
  });

  it("still reads the Thread and queued inputs when an input is waiting in the queue", async (t) => {
    const waiting = {
      id: "queue-item",
      inputId: "in-waiting",
      threadId: "t-ready",
      state: "queued",
      version: "1",
      prompt: "send this next",
      content: [{ type: "text", text: "send this next" }],
      acceptedAtUnixMs: "1",
    };
    const { calls, service, open, becomeReady } = openedAfterHomeRead({
      queuedInputs: async () => ({ queuedInputs: [waiting] }),
    });
    t.after(() => service.dispose());
    await open();
    assert.equal(service.store.pendingInputs[0]?.id, "in-waiting");
    assert.equal(calls.thread, 0);

    await becomeReady();

    assert.equal(calls.thread, 1);
    assert.equal(calls.queuedInputs, 2);
    assert.deepEqual(calls.recoveryIds.at(-1), ["in-waiting"]);
    assert.deepEqual(calls.changes, ["5", "5"]);
  });

  it("still reads the Thread and queued inputs when the first read failed", async (t) => {
    const { calls, service, open, becomeReady } = openedAfterHomeRead({
      queuedInputs: async (call) => {
        if (call === 1) throw new TypeError("network connection lost");
        return { queuedInputs: [] };
      },
    });
    t.after(() => service.dispose());
    await open();
    assert.notEqual(service.store.error, "");

    await becomeReady();

    assert.equal(calls.thread, 1);
    assert.equal(calls.queuedInputs, 2);
    assert.equal(service.store.error, "");
  });

  it("follows a first read that is still in flight when the socket becomes ready with a full read", async (t) => {
    const changesEntered = deferred<void>();
    const changesGate = deferred<void>();
    const { calls, service, open, becomeReady } = openedAfterHomeRead({
      changes: async (after, call) => {
        if (call === 1) {
          changesEntered.resolve();
          await changesGate.promise;
        }
        return nothingNew(after);
      },
    });
    t.after(() => service.dispose());
    const opening = open();
    await changesEntered.promise;

    const becoming = becomeReady();
    changesGate.resolve();
    await opening;
    await becoming;
    await service.settled();

    assert.equal(calls.thread, 1);
    assert.equal(calls.queuedInputs, 2);
    assert.deepEqual(calls.changes, ["5", "5"]);
  });

  it("skips duplicate GetThread and trailing changes on fresh settled open, and runs at most one changes after live-demand on active open", async (t) => {
    const settledThread = makeThread("t-open-settled");
    const settledCounts = { thread: 0, snapshot: 0, changes: 0 };
    const settledService = new ThreadService(
      {
        thread: async () => { settledCounts.thread += 1; return settledThread; },
        snapshot: async () => {
          settledCounts.snapshot += 1;
          return { thread: settledThread, changeCursor: "10", runs: [], interactions: [], messages: [], hasMore: false, nextHistoryCursor: "" };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        changes: async (_id: string, after: string) => {
          settledCounts.changes += 1;
          return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
        },
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
      } as never,
      settledThread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => settledService.dispose());
    await settledService.open();
    assert.deepEqual(settledCounts, { thread: 0, snapshot: 1, changes: 0 });
    assert.equal(settledService.store.threadConfirmation?.thread.id, settledThread.id);

    const activeWireThread = makeThread("t-open-active");
    const activeThread = { ...activeWireThread, currentRunState: "running" };
    const leaseGate = deferred<{ expiresAt: string }>();
    const activeCounts = { thread: 0, snapshot: 0, changes: 0 };
    const activeService = new ThreadService(
      {
        thread: async () => { activeCounts.thread += 1; return activeThread; },
        snapshot: async () => {
          activeCounts.snapshot += 1;
          return {
            // GetConversation omits currentRunState/preview/gitSummary/pullRequests on the wire.
            thread: activeWireThread,
            changeCursor: "10",
            runs: [{ run: { id: "run-1", state: "running", order: "1", createdAt: "2026-01-01T00:00:00Z" } }],
            interactions: [],
            messages: [],
            hasMore: false,
            nextHistoryCursor: "",
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        changes: async (_id: string, after: string) => {
          activeCounts.changes += 1;
          return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
        },
        demand: () => leaseGate.promise,
        releaseDemand: async () => undefined,
      } as never,
      activeThread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => activeService.dispose());
    const opening = activeService.open();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(activeCounts.changes, 0, "must wait for in-flight live-demand instead of running two serial changes() calls");
    leaseGate.resolve({ expiresAt: new Date(Date.now() + 180_000).toISOString() });
    await opening;
    assert.deepEqual(activeCounts, { thread: 0, snapshot: 1, changes: 1 });
    assert.equal(activeService.store.thread.currentRunState, "running");
  });

  it("preserves currentRunState, preview, and progress when GetConversation omits directory fields, and publishes confirmation on initialConversation", async (t) => {
    for (const runState of ["canceled", "failed", "interrupted"] as const) {
      const wireThread = makeThread(`t-preserve-${runState}`);
      const knownThread = {
        ...wireThread,
        version: "5",
        currentRunState: runState,
        progress: { section: "done", state: "finished", runId: "run-1", lastActivityAt: "2026-01-01T00:00:00Z" },
        preview: {
          userRunCount: 1,
          firstRunInput: "fix bug",
          currentRun: { runId: "run-1", state: runState, ...(runState === "failed" ? { failure: { class: "unknown", message: "boom" } } : {}) },
        },
      };
      let threadReadCalls = 0;
      const entityUpdates: Array<{ currentRunState?: string }> = [];
      const service = new ThreadService(
        {
          thread: async () => { throw new Error("unexpected GetThread"); },
          snapshot: async () => ({
            thread: { ...wireThread, version: "5" },
            changeCursor: "5",
            runs: [{ run: { id: "run-1", state: runState, order: "1", createdAt: "2026-01-01T00:00:00Z" } }],
            interactions: [],
            messages: [],
            hasMore: false,
            nextHistoryCursor: "",
          }),
          queuedInputs: async () => ({ queuedInputs: [] }),
          changes: async (_id: string, after: string) => ({ afterCursor: after, throughCursor: after, hasMore: false, changes: [] }),
          demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
          releaseDemand: async () => undefined,
        } as never,
        knownThread as never,
        "client-1",
        (entity) => { entityUpdates.push({ currentRunState: entity.currentRunState }); },
        () => { threadReadCalls += 1; },
        () => true,
      );
      t.after(() => service.dispose());
      await service.open();
      assert.equal(threadReadCalls, 0, "snapshot baseline must not invoke full-GetThread onThreadRead");
      assert.equal(service.store.thread.currentRunState, runState);
      assert.equal(service.store.thread.preview?.currentRun?.state, runState);
      assert.equal(service.store.thread.progress?.runId, "run-1");
      assert.equal(entityUpdates.at(-1)?.currentRunState, runState);
    }

    const seededWire = makeThread("t-initial-confirm");
    const seededService = new ThreadService(
      {
        thread: async () => { throw new Error("unexpected GetThread"); },
        snapshot: async () => { throw new Error("unexpected snapshot"); },
        queuedInputs: async () => ({ queuedInputs: [] }),
        changes: async (_id: string, after: string) => ({ afterCursor: after, throughCursor: after, hasMore: false, changes: [] }),
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
      } as never,
      seededWire as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => seededService.dispose());
    await seededService.open(undefined, {
      thread: { ...seededWire, version: "7" },
      changeCursor: "7",
      runs: [{ run: { id: "run-7", state: "failed", order: "1", createdAt: "2026-01-01T00:00:00Z" } }],
      interactions: [],
      messages: [],
      hasMore: false,
      nextHistoryCursor: "",
    } as never);
    assert.equal(seededService.store.threadConfirmation?.thread.id, seededWire.id);
    assert.equal(seededService.store.runs[0]?.run.state, "failed");
  });

  it("skips unconditional post-send refresh() when live delivery is active, and falls back to refresh() when WS is disconnected", async (t) => {
    let wsReady = true;
    const counts = { thread: 0, changes: 0, queuedInputs: 0 };
    const thread = makeThread("t-send-no-refresh");
    let mode: "admitted" | "blocked" = "admitted";
    const service = new ThreadService(
      {
        thread: async () => { counts.thread += 1; return thread; },
        snapshot: async () => ({
          thread,
          changeCursor: "10",
          runs: [{ run: { id: "run-live", state: "running", order: "1", createdAt: "2026-01-01T00:00:00Z" } }],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => { counts.queuedInputs += 1; return { queuedInputs: [] }; },
        changes: async (_id: string, after: string) => {
          counts.changes += 1;
          return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
        },
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
        cancelQueuedInput: async () => undefined,
        acceptInput: async (_target: string, inputId: string, content: unknown[]) => ({
          id: `qi-${inputId}`,
          threadId: thread.id,
          inputId,
          state: "queued",
          ...(mode === "blocked" ? { errorClass: "FAILURE_CLASS_UNKNOWN", errorMessage: "blocked" } : {}),
          version: "1",
          prompt: "hello",
          content,
          acceptedOrder: "1",
          acceptedAtUnixMs: String(Date.now()),
        }),
        steer: async (runId: string, inputId: string) => ({ id: `cmd-${inputId}`, runId }),
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => wsReady,
    );
    t.after(() => service.dispose());
    await service.open();
    counts.thread = 0;
    counts.changes = 0;
    counts.queuedInputs = 0;

    // 1. Queued send while WS + live-demand active: zero post-send refresh().
    service.changeText("queued msg");
    await service.send("queue");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(counts, { thread: 0, changes: 0, queuedInputs: 0 });

    // 2. Steer while WS + live-demand active: zero post-send refresh().
    service.changeText("steer msg");
    await service.send("auto");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(counts, { thread: 0, changes: 0, queuedInputs: 0 });

    // 3. Blocked send: zero post-send refresh() even when WS is down.
    wsReady = false;
    mode = "blocked";
    service.changeText("blocked msg");
    await service.send("queue");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(counts, { thread: 0, changes: 0, queuedInputs: 0 });

    // 4. Accepted send while WS is disconnected: falls back to HTTP refresh().
    mode = "admitted";
    service.changeText("offline fallback msg");
    await service.send("queue");
    await service.settled();
    assert.ok(counts.changes >= 1, "degraded send without live WS must still refresh over HTTP");
  });
});

describe("ThreadService attachment budget resend recovery", () => {
  it("clears commandError on removeAttachment, bumps commandErrorRevision if still over limit, and sends once under limit", async (t) => {
    const thread = makeThread("t-attachment-budget");
    let acceptCalls = 0;
    let uploadCalls = 0;
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "10",
          runs: [],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        demand: async () => ({ expiresAt: new Date(Date.now() + 60_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => ({
          afterCursor: after,
          throughCursor: after,
          hasMore: false,
          changes: [],
        }),
        uploadFile: async () => {
          uploadCalls += 1;
          return `res-${uploadCalls}`;
        },
        acceptInput: async (_target: string, inputId: string) => {
          acceptCalls += 1;
          return {
            id: `qi-${acceptCalls}`,
            threadId: thread.id,
            inputId,
            state: "admitted",
            version: "1",
            prompt: "",
            content: [],
            acceptedOrder: String(acceptCalls),
            acceptedAtUnixMs: String(Date.now()),
          };
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());
    await service.open(thread as never);

    const makeFile = (name: string, sizeMiB: number) =>
      ({ name, type: "application/octet-stream", size: sizeMiB * 1024 * 1024 }) as File;
    service.addFiles([
      makeFile("a.bin", 180),
      makeFile("b.bin", 180),
      makeFile("c.bin", 180),
      makeFile("d.bin", 180),
    ]);
    assert.equal(service.store.attachments.length, 4);
    assert.equal(uploadCalls, 0, "batch pushing cumulative size over 512 MiB does not trigger wasted pre-upload");

    // 1. 720 MiB exceeds 512 MiB budget -> commandError set, revision bumped to 1, nothing submitted.
    await service.send("auto");
    assert.ok(service.store.commandError);
    assert.equal(service.store.commandErrorRevision, 1);
    assert.equal(acceptCalls, 0);

    // 2. Remove one file -> 540 MiB still over limit: error cleared on removal, re-send bumps revision to 2.
    service.removeAttachment(service.store.attachments[0]!.id);
    assert.equal(service.store.commandError, "");
    assert.equal(uploadCalls, 0, "still over 512 MiB after removing one file -> pre-upload remains paused");
    await service.send("auto");
    assert.ok(service.store.commandError);
    assert.equal(service.store.commandErrorRevision, 2);
    assert.equal(acceptCalls, 0);

    // 3. Remove one more file -> 360 MiB under limit: pre-upload resumes for remaining 2 files and send submits normally.
    service.removeAttachment(service.store.attachments[0]!.id);
    assert.equal(service.store.commandError, "");
    assert.equal(uploadCalls, 2, "dropping back within 512 MiB resumes pre-upload for remaining files");
    await service.send("auto");
    await service.settled();
    assert.equal(service.store.commandError, "");
    assert.equal(service.store.attachments.length, 0);
    assert.equal(acceptCalls, 1);

    // 4. A single file > 200 MiB is rejected before staging or pre-upload.
    const uploadsBeforeOversized = uploadCalls;
    service.addFiles([makeFile("over-200.bin", 201)]);
    assert.equal(service.store.attachments.length, 0);
    assert.equal(uploadCalls, uploadsBeforeOversized);
    assert.equal(service.store.commandError, "agent.errors.fileSizeLimitExceeded");

    // 5. Cited resource attachments retain sizeBytes so combined budget (> 512 MiB) is enforced locally.
    service.addResourceAttachment({ name: "c1.bin", resourceId: "res-c1", sizeBytes: 180 * 1024 * 1024 });
    service.addResourceAttachment({ name: "c2.bin", resourceId: "res-c2", sizeBytes: 180 * 1024 * 1024 });
    service.addResourceAttachment({ name: "c3.bin", resourceId: "res-c3", sizeBytes: 180 * 1024 * 1024 });
    const acceptsBeforeCited = acceptCalls;
    await service.send("auto");
    assert.equal(acceptCalls, acceptsBeforeCited);
    assert.equal(service.store.commandError, "agent.errors.inputAttachmentsTooLarge");
  });

});

describe("ThreadService website comments", () => {
  const makePngBlob = (sizeBytes: number) =>
    ({ type: "image/png", size: sizeBytes }) as Blob;
  const makePngFile = (name: string, sizeBytes: number) =>
    ({ name, type: "image/png", size: sizeBytes }) as File;
  const makeComment = (id: string, assetId: string) => ({
    id,
    comment: "check this area",
    content: { type: "image" as const, assetId },
    source: {
      threadId: "t-web-comment-budget",
      frameId: "frame-1",
      layoutToken: `tok-${id}`,
      logicalUrl: "https://example.org",
      selection: { rect: { x: 0, y: 0, width: 10, height: 10 } },
    },
  });

  const createService = async (t: TestContext) => {
    const thread = makeThread("t-web-comment-budget");
    const uploadedNames: string[] = [];
    const accepted: string[] = [];
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "10",
          runs: [],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        demand: async () => ({ expiresAt: new Date(Date.now() + 60_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => ({
          afterCursor: after,
          throughCursor: after,
          hasMore: false,
          changes: [],
        }),
        acceptInput: async (_target: string, inputId: string) => {
          accepted.push(inputId);
          return { id: "q1", inputId, threadId: thread.id, state: "admitted", version: "1", content: [], acceptedOrder: "1" };
        },
        uploadFile: async (file: File) => {
          uploadedNames.push(file.name);
          return `res-${uploadedNames.length}`;
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());
    await service.open(thread as never);
    return { service, uploadedNames, accepted };
  };

  it("sends the saved screenshot when the page changes after send, but blocks stale drafts", async (t) => {
    const { service, uploadedNames, accepted } = await createService(t);
    const snapshot = new Blob(["screenshot"], { type: "image/png" });
    service.configureWebsiteComments({
      annotate: async (_comment, image) => {
        assert.equal(image, snapshot);
        return image;
      },
      release: () => {},
    });
    assert.equal(service.saveWebsiteComment(makeComment("c1", "a1") as never, snapshot), true);
    await service.send("auto", {
      beforeSubmit: async () => service.invalidateWebsiteComments("frame-1", "viewport changed", ["tok-c1"]),
    });
    assert.deepEqual(uploadedNames, ["website-comment-1.png"]);
    assert.equal(accepted.length, 1);

    assert.equal(service.saveWebsiteComment(makeComment("c2", "a2") as never, snapshot), true);
    service.invalidateWebsiteComments("frame-1", "viewport changed", ["tok-c2"]);
    await service.send("auto");
    assert.equal(service.store.websiteComments[0]?.validity, "stale");
    assert.equal(uploadedNames.length, 1);
    assert.equal(accepted.length, 1);
  });

  it("resumes paused PNG pre-upload when a website comment screenshot is removed, deleted from text, or replaced with a smaller screenshot", async (t) => {
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    let urlSeq = 0;
    URL.createObjectURL = () => `blob:test-web-comment-${++urlSeq}`;
    URL.revokeObjectURL = () => undefined;
    t.after(() => {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    });

    // Case A: removeWebsiteComment restores image budget -> pending PNG starts pre-uploading.
    {
      const { service, uploadedNames } = await createService(t);
      assert.equal(service.saveWebsiteComment(makeComment("c1", "a1") as never, makePngBlob(92 * 1024 * 1024)), true);
      service.addFiles([makePngFile("over.png", 12 * 1024 * 1024)]);
      assert.equal(service.store.attachments[0]?.status, "pending");
      assert.deepEqual(uploadedNames, []);

      service.removeWebsiteComment("c1");
      await new Promise((r) => setTimeout(r, 10));
      assert.deepEqual(uploadedNames, ["over.png"]);
      assert.equal(service.store.attachments[0]?.status, "ready");
    }

    // Case B: deleting comment mention from composer text (syncWebsiteCommentsWithText) restores budget -> PNG resumes pre-upload.
    {
      const { service, uploadedNames } = await createService(t);
      assert.equal(service.saveWebsiteComment(makeComment("c2", "a2") as never, makePngBlob(92 * 1024 * 1024)), true);
      const anchor = service.store.websiteComments[0]!.anchor;
      service.changeText(`${anchor} keep text`);
      service.addFiles([makePngFile("text-del.png", 12 * 1024 * 1024)]);
      assert.equal(service.store.attachments[0]?.status, "pending");
      assert.deepEqual(uploadedNames, []);

      service.changeText("keep text");
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(service.store.websiteComments.length, 0);
      assert.deepEqual(uploadedNames, ["text-del.png"]);
      assert.equal(service.store.attachments[0]?.status, "ready");
    }

    // Case C: replacing screenshot with a smaller screenshot via saveWebsiteComment restores budget -> PNG resumes pre-upload.
    {
      const { service, uploadedNames } = await createService(t);
      assert.equal(service.saveWebsiteComment(makeComment("c3", "a3-big") as never, makePngBlob(92 * 1024 * 1024)), true);
      service.addFiles([makePngFile("replace-shot.png", 12 * 1024 * 1024)]);
      assert.equal(service.store.attachments[0]?.status, "pending");
      assert.deepEqual(uploadedNames, []);

      assert.equal(service.saveWebsiteComment(makeComment("c3", "a3-small") as never, makePngBlob(2 * 1024 * 1024)), true);
      await new Promise((r) => setTimeout(r, 10));
      assert.deepEqual(uploadedNames, ["replace-shot.png"]);
      assert.equal(service.store.attachments[0]?.status, "ready");
    }
  });
});

describe("ThreadService projection consistency on partial sync failures and hung catch-up", () => {
  it("flushes message-only canonical changes in finally even when queuedInputs fails afterwards", async (t) => {
    const thread = makeThread("t-partial-queue");
    let failQueued = false;
    let phase = 0;
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "5",
          runs: [makeRun(thread.id, "run-1", "pending")],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => {
          if (failQueued) throw new Error("queued inputs unavailable");
          return { queuedInputs: [] };
        },
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => {
          if (phase === 0) {
            return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
          }
          // Message-only page (no change.run) -> specifically tests synchronizeOnce finally flush.
          return {
            afterCursor: "5",
            throughCursor: "6",
            hasMore: false,
            changes: [
              {
                threadId: thread.id,
                cursor: "6",
                kind: "message",
                message: makeMessage(thread.id, "m-reply", "2", "通话纪要正文", "assistant"),
              },
            ],
          };
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    await service.open();
    assert.equal(service.store.messages.length, 0);

    phase = 1;
    failQueued = true;
    await service.refresh();

    assert.equal(service.store.messages.length, 1);
    assert.equal(service.store.messages[0]?.id, "m-reply");
  });

  it("projects page 1 terminal Run immediately while page 2 is still in flight, and auto-recovers page 2 after transient failure", async (t) => {
    const thread = makeThread("t-partial-page2");
    let phase = 0;
    let failPage2Once = true;
    const page2Entered = deferred<void>();
    const page2Gate = deferred<{
      afterCursor: string;
      throughCursor: string;
      hasMore: boolean;
      changes: object[];
    }>();
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "5",
          runs: [makeRun(thread.id, "run-1", "pending")],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => {
          if (phase === 0) {
            return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
          }
          if (after === "5") {
            return {
              afterCursor: "5",
              throughCursor: "7",
              hasMore: true,
              changes: [
                {
                  threadId: thread.id,
                  cursor: "7",
                  kind: "run",
                  run: makeRun(thread.id, "run-1", "completed"),
                },
              ],
            };
          }
          if (failPage2Once) {
            failPage2Once = false;
            page2Entered.resolve();
            return page2Gate.promise;
          }
          return {
            afterCursor: "7",
            throughCursor: "8",
            hasMore: false,
            changes: [
              {
                threadId: thread.id,
                cursor: "8",
                kind: "message",
                message: makeMessage(thread.id, "m-tail-reply", "2", "补回的纪要正文", "assistant"),
              },
            ],
          };
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    t.mock.timers.enable({ apis: ["setTimeout"] });
    await service.open();
    assert.equal(service.store.startingRun?.id, "run-1");

    phase = 1;
    const refreshing = service.refresh();
    await page2Entered.promise;

    // Specifically proves per-page immediate projection before page 2 even finishes.
    assert.equal(service.store.runs[0]?.run.state, "completed");
    assert.equal(service.store.hasActiveRun, false);
    assert.equal(service.store.startingRun, null);
    assert.equal(service.store.conversationRuns[0]?.run.state, "completed");

    // Page 2 fails transiently -> hasMore recorded recoveryTargetCursor (8), so bounded catch-up recovers it.
    page2Gate.reject(new Error("page 2 transient failure"));
    await refreshing;
    assert.notEqual(service.store.error, "");
    assert.equal(service.store.messages.length, 0);

    t.mock.timers.tick(2_000);
    await service.settled();

    assert.equal(service.store.messages.length, 1);
    assert.equal(service.store.messages[0]?.id, "m-tail-reply");
    assert.equal(service.store.error, "");
  });

  it("recovers an unreached version hint received while cursor === null when initial changes fails on an idle snapshot", async (t) => {
    const thread = makeThread("t-hint-before-snapshot");
    const snapGate = deferred<object>();
    let failChangesOnce = true;
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => snapGate.promise,
        queuedInputs: async () => ({ queuedInputs: [] }),
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => {
          if (failChangesOnce) {
            failChangesOnce = false;
            throw new Error("initial changes failed");
          }
          return {
            afterCursor: after,
            throughCursor: "7",
            hasMore: false,
            changes: [
              {
                threadId: thread.id,
                cursor: "7",
                kind: "message",
                message: makeMessage(thread.id, "m-summary-7", "2", "离线补回的语音纪要", "assistant"),
              },
            ],
          };
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    t.mock.timers.enable({ apis: ["setTimeout"] });
    const opening = service.open();
    // Version 7 hint arrives before initial snapshot establishes cursor (cursor === null).
    service.observeServerVersion("7");
    // Snapshot returns cursor 5 with NO active Run (so 30s watchRunProgress will NOT run).
    snapGate.resolve({
      thread,
      changeCursor: "5",
      runs: [],
      interactions: [],
      messages: [],
      hasMore: false,
      nextHistoryCursor: "",
    });
    await opening;
    assert.equal(service.store.messages.length, 0);

    // Bounded version catch-up armed in finally recovers cursor 7 automatically.
    t.mock.timers.tick(2_000);
    await service.settled();

    assert.equal(service.store.messages.length, 1);
    assert.equal(service.store.messages[0]?.id, "m-summary-7");
    assert.equal(service.store.error, "");
  });

  it("lets healthy parallel changes land when GetThread rejects, while bounding hung GetThread/queuedInputs and clearing stale error on contiguous push", async (t) => {
    const thread = makeThread("t-parallel-thread-fail");
    let failThread = false;
    let hangQueued = false;
    let changesGate: ReturnType<typeof deferred<{
      afterCursor: string;
      throughCursor: string;
      hasMore: boolean;
      changes: object[];
    }>> | null = null;

    const service = new ThreadService(
      {
        thread: async () => {
          if (failThread) throw new Error("get thread failed");
          return thread;
        },
        snapshot: async () => ({
          thread,
          changeCursor: "5",
          runs: [makeRun(thread.id, "run-1", "pending")],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => {
          if (hangQueued) return await new Promise(() => {});
          return { queuedInputs: [] };
        },
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => {
          if (changesGate) return changesGate.promise;
          return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    t.mock.timers.enable({ apis: ["setTimeout"] });
    await service.open();
    assert.equal(service.store.startingRun?.id, "run-1");

    // 1. GetThread fails first while healthy parallel changes is in flight -> changes still lands & projects.
    failThread = true;
    changesGate = deferred();
    const refreshing = service.refresh();
    changesGate.resolve({
      afterCursor: "5",
      throughCursor: "7",
      hasMore: false,
      changes: [
        {
          threadId: thread.id,
          cursor: "7",
          kind: "run",
          run: makeRun(thread.id, "run-1", "completed"),
        },
      ],
    });
    await refreshing;
    assert.equal(service.store.runs[0]?.run.state, "completed");
    assert.equal(service.store.startingRun, null);
    assert.equal(service.store.hasActiveRun, false);

    // 2. Hung queuedInputs aborts at SYNC_CHANGES_TIMEOUT_MS, releases syncing, drains buffered push, and clears stale error.
    failThread = false;
    changesGate = null;
    hangQueued = true;
    const refreshing2 = service.refresh();
    service.receive([
      {
        threadId: thread.id,
        afterCursor: "7",
        throughCursor: "8",
        hasMore: false,
        changes: [
          {
            threadId: thread.id,
            cursor: "8",
            kind: "message",
            message: makeMessage(thread.id, "m-after-timeout", "3", "推送到达", "assistant"),
          },
        ],
      },
    ]);
    t.mock.timers.tick(SYNC_CHANGES_TIMEOUT_MS);
    await refreshing2;
    t.mock.timers.tick(50);

    assert.equal(service.store.messages.at(-1)?.id, "m-after-timeout");
    assert.equal(service.store.error, "");
  });

  it("aborts a hung changes catch-up read after SYNC_CHANGES_TIMEOUT_MS, isolates late responses, and clears error on buffered terminal push", async (t) => {
    const thread = makeThread("t-hung-changes");
    let hungGate: ReturnType<typeof deferred<{
      afterCursor: string;
      throughCursor: string;
      hasMore: boolean;
      changes: object[];
    }>> | null = null;
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "5",
          runs: [makeRun(thread.id, "run-1", "pending")],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => {
          if (hungGate) return hungGate.promise;
          return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    t.mock.timers.enable({ apis: ["setTimeout"] });
    await service.open();
    assert.equal(service.store.startingRun?.id, "run-1");

    hungGate = deferred();
    const refreshing = service.refresh();
    service.receive([
      {
        threadId: thread.id,
        afterCursor: "5",
        throughCursor: "7",
        hasMore: false,
        changes: [
          {
            threadId: thread.id,
            cursor: "7",
            kind: "run",
            run: makeRun(thread.id, "run-1", "completed"),
          },
        ],
      },
    ]);
    assert.equal(service.store.runs[0]?.run.state, "pending");

    t.mock.timers.tick(SYNC_CHANGES_TIMEOUT_MS);
    await refreshing;

    assert.equal(service.store.runs[0]?.run.state, "completed");
    assert.equal(service.store.startingRun, null);
    assert.equal(service.store.hasActiveRun, false);
    assert.equal(service.store.error, "");

    // Late resolution of the timed-out changes call cannot regress state.
    hungGate.resolve({
      afterCursor: "5",
      throughCursor: "6",
      hasMore: false,
      changes: [
        {
          threadId: thread.id,
          cursor: "6",
          kind: "run",
          run: makeRun(thread.id, "run-1", "pending"),
        },
      ],
    });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(service.store.runs[0]?.run.state, "completed");
  });

  it("converges a preparingInputId stuck after UNKNOWN send + admitted receipt + failed follow-up refresh without an active Run", async (t) => {
    const thread = makeThread("t-preparing-converge");
    let sendInputId = "";
    let failChanges = true;
    let changesCalls = 0;

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "10",
          runs: [],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        queuedInput: async (inputId: string) => ({
          id: "qi-admitted-1",
          inputId,
          threadId: thread.id,
          state: "admitted",
          prompt: "hello",
          content: [{ type: "text", text: "hello" }],
          acceptedOrder: "1",
          acceptedAtUnixMs: String(Date.now()),
          version: "1",
        }),
        acceptInput: async (_threadId: string, inputId: string) => {
          sendInputId = inputId;
          throw new DokodServerError("unknown", 200, "UNKNOWN", true);
        },
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => {
          changesCalls += 1;
          if (failChanges) throw new Error("transient network drop");
          return {
            afterCursor: after,
            throughCursor: "12",
            hasMore: false,
            changes: [
              {
                threadId: thread.id,
                cursor: "11",
                kind: "message",
                message: {
                  ...makeMessage(thread.id, "m-user-11", "1", "hello", "user"),
                  input: { inputId: sendInputId, content: [{ type: "text", text: "hello" }] },
                },
              },
              {
                threadId: thread.id,
                cursor: "12",
                kind: "message",
                message: makeMessage(thread.id, "m-reply-12", "2", "done!", "assistant"),
              },
            ],
          };
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    t.mock.timers.enable({ apis: ["setTimeout"] });
    await service.open();

    service.changeText("hello");
    await service.send("auto");
    await service.settled();

    // The failure shape: UNKNOWN -> queuedInput(admitted) -> initial refresh failed ->
    // preparingInputId is non-null while hasActiveRun is false.
    assert.ok(sendInputId.length > 0);
    assert.equal(service.store.preparingInputId, sendInputId);
    assert.equal(service.store.hasActiveRun, false);

    failChanges = false;
    const callsBefore = changesCalls;
    t.mock.timers.tick(5_500);
    await service.settled();

    assert.ok(changesCalls > callsBefore, "convergence loop must poll preparingInputId");
    assert.equal(service.store.preparingInputId, null);
    assert.equal(service.store.messages.at(-1)?.id, "m-reply-12");
  });

  it("does not wedge synchronizeOnce when live demand hangs and drains buffered terminal WS events", async (t) => {
    const thread = makeThread("t-hung-demand");
    let demandAborted = false;
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "5",
          runs: [makeRun(thread.id, "run-1", "running")],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        demand: (_id: string, _clientId: string, _leaseId: string, signal: AbortSignal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener(
              "abort",
              () => {
                demandAborted = true;
                reject(signal.reason ?? new Error("aborted"));
              },
              { once: true },
            );
          }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => ({
          afterCursor: after,
          throughCursor: after,
          hasMore: false,
          changes: [],
        }),
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    t.mock.timers.enable({ apis: ["setTimeout"] });
    const opening = service.open();
    await Promise.resolve();
    await Promise.resolve();

    // After the 5s lease-join budget, synchronizeOnce releases syncing instead of
    // hanging behind the stalled demand, so incoming terminal WS events apply immediately.
    t.mock.timers.tick(5_500);
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
    service.receive([
      {
        threadId: thread.id,
        afterCursor: "5",
        throughCursor: "6",
        hasMore: false,
        changes: [
          {
            threadId: thread.id,
            cursor: "6",
            kind: "run",
            run: makeRun(thread.id, "run-1", "completed"),
          },
        ],
      },
    ]);
    assert.equal(service.store.runs[0]?.run.state, "completed");
    assert.equal(service.store.hasActiveRun, false);

    // At 15s (SYNC_CHANGES_TIMEOUT_MS), the hung demand itself aborts cleanly instead of hanging 170s.
    t.mock.timers.tick(SYNC_CHANGES_TIMEOUT_MS);
    await opening;
    assert.equal(demandAborted, true);
  });

  it("escalates to a full authoritative snapshot when server reports idle with empty queue while local state still shows an active Run", async (t) => {
    const thread = makeThread("t-contradiction");
    let snapshotCalls = 0;
    let serverIdle = false;

    const service = new ThreadService(
      {
        thread: async () => ({
          ...thread,
          version: serverIdle ? "12" : "10",
          currentRunState: serverIdle ? "completed" : "running",
        }),
        snapshot: async () => {
          snapshotCalls += 1;
          return {
            thread: { ...thread, currentRunState: serverIdle ? "completed" : "running" },
            changeCursor: serverIdle ? "12" : "10",
            runs: [makeRun(thread.id, "run-1", serverIdle ? "completed" : "running")],
            interactions: [],
            messages: serverIdle
              ? [makeMessage(thread.id, "m-final", "1", "Recovered by snapshot", "assistant")]
              : [],
            hasMore: false,
            nextHistoryCursor: "",
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => ({
          afterCursor: after,
          throughCursor: after,
          hasMore: false,
          changes: [],
        }),
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    await service.open();
    assert.equal(snapshotCalls, 1);
    assert.equal(service.store.hasActiveRun, true);

    // Server finished the Run, but incremental /changes returned empty (e.g. missed/compacted tail).
    serverIdle = true;
    await service.refresh();
    await service.settled();

    assert.equal(snapshotCalls, 2, "contradiction must force one authoritative full snapshot");
    assert.equal(service.store.hasActiveRun, false);
    assert.equal(service.store.messages[0]?.id, "m-final");
  });

  it("slows convergence to 60s when document.hidden instead of stalling indefinitely", async (t) => {
    const page = {
      hidden: true,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    const original = Object.getOwnPropertyDescriptor(globalThis, "document");
    Object.defineProperty(globalThis, "document", { configurable: true, value: page });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, "document", original);
      else Reflect.deleteProperty(globalThis, "document");
    });

    const thread = makeThread("t-hidden-convergence");
    let changesCalls = 0;
    let deliverComplete = false;
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "5",
          runs: [makeRun(thread.id, "run-1", "running")],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        demand: async () => ({ expiresAt: new Date(Date.now() + 600_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => {
          changesCalls += 1;
          if (!deliverComplete) {
            return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
          }
          return {
            afterCursor: after,
            throughCursor: "6",
            hasMore: false,
            changes: [
              {
                threadId: thread.id,
                cursor: "6",
                kind: "run",
                run: makeRun(thread.id, "run-1", "completed"),
              },
            ],
          };
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    t.mock.timers.enable({ apis: ["setTimeout"] });
    await service.open();
    deliverComplete = true;
    const baseline = changesCalls;

    // Does not poll aggressively at 30s while hidden.
    t.mock.timers.tick(35_000);
    await service.settled();
    assert.equal(changesCalls, baseline);

    // Converges cleanly at 60s even while still hidden.
    t.mock.timers.tick(30_000);
    await service.settled();
    assert.equal(changesCalls, baseline + 1);
    assert.equal(service.store.hasActiveRun, false);
  });

  it("surfaces catchUp=failed only on sustained sync failures while busy, and retryCatchUp reconnects WS + forces full snapshot", async (t) => {
    const thread = makeThread("t-retry-catchup");
    let snapshotCalls = 0;
    let reconnectCalls = 0;
    let failReads = false;

    const service = new ThreadService(
      {
        thread: async () => {
          if (failReads) throw new Error("network down");
          return thread;
        },
        snapshot: async () => {
          snapshotCalls += 1;
          return {
            thread,
            changeCursor: failReads ? "5" : "8",
            runs: [makeRun(thread.id, "run-1", snapshotCalls === 1 ? "running" : "completed")],
            interactions: [],
            messages: [],
            hasMore: false,
            nextHistoryCursor: "",
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        demand: async () => ({ expiresAt: new Date(Date.now() + 600_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => {
          if (failReads) throw new Error("network down");
          return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
        },
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
      "",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => { reconnectCalls += 1; },
    );
    t.after(() => service.dispose());

    t.mock.timers.enable({ apis: ["setTimeout"] });
    await service.open();
    assert.equal(snapshotCalls, 1);
    assert.equal(service.store.catchUp, undefined);

    // Healthy polling during normal thinking NEVER triggers catchUp=failed.
    t.mock.timers.tick(30_000);
    await service.settled();
    assert.equal(service.store.catchUp, undefined);

    // Sustained consecutive failures while busy surface the existing catchUp=failed pill.
    failReads = true;
    await service.refresh();
    await service.refresh();
    assert.equal(service.store.catchUp, undefined);
    await service.refresh();
    assert.equal(service.store.catchUp, "failed");

    // Clicking retryCatchUp reconnects WS, forces a full authoritative snapshot, and clears failure.
    failReads = false;
    service.retryCatchUp();
    await service.settled();
    assert.equal(reconnectCalls, 1);
    assert.equal(snapshotCalls, 2);
    assert.equal(service.store.catchUp, undefined);
    assert.equal(service.store.hasActiveRun, false);
  });

  it("retains cursor and retries automatically when a contradiction-triggered forced snapshot fails once", async (t) => {
    const thread = makeThread("t-forced-snapshot-retry");
    let snapshotCalls = 0;
    let serverIdle = false;
    let failNextSnapshot = false;

    const service = new ThreadService(
      {
        thread: async () => ({
          ...thread,
          version: serverIdle ? "12" : "10",
          currentRunState: serverIdle ? "completed" : "running",
        }),
        snapshot: async () => {
          snapshotCalls += 1;
          if (failNextSnapshot) {
            failNextSnapshot = false;
            throw new Error("snapshot transient 503");
          }
          return {
            thread: { ...thread, currentRunState: serverIdle ? "completed" : "running" },
            changeCursor: serverIdle ? "12" : "10",
            runs: [makeRun(thread.id, "run-1", serverIdle ? "completed" : "running")],
            interactions: [],
            messages: serverIdle
              ? [makeMessage(thread.id, "m-recovered", "1", "Recovered after retry", "assistant")]
              : [],
            hasMore: false,
            nextHistoryCursor: "",
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        demand: async () => ({ expiresAt: new Date(Date.now() + 600_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => ({
          afterCursor: after,
          throughCursor: after,
          hasMore: false,
          changes: [],
        }),
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    t.mock.timers.enable({ apis: ["setTimeout"] });
    await service.open();
    assert.equal(snapshotCalls, 1);

    // Trigger contradiction -> forced snapshot fails transiently.
    serverIdle = true;
    failNextSnapshot = true;
    await service.refresh();
    await service.settled();

    assert.equal(snapshotCalls, 2);
    // Loaded view must NOT collapse into phase="error" and must stay armed for retry.
    assert.equal(service.store.phase, "ready");
    assert.equal(service.store.hasActiveRun, true);

    // Convergence loop automatically retries the forced snapshot and recovers.
    t.mock.timers.tick(5_500);
    await service.settled();
    assert.equal(snapshotCalls, 3);
    assert.equal(service.store.hasActiveRun, false);
    assert.equal(service.store.messages[0]?.id, "m-recovered");
  });

  it("releases an accepted input that left the server's queue and is not in the snapshot read next, whatever the clocks say", async (t) => {
    const thread = makeThread("t-stale-queued-ghost");
    let snapshotCalls = 0;
    let serverIdle = false;
    let sentInputId = "";

    const service = new ThreadService(
      {
        thread: async () => ({
          ...thread,
          version: serverIdle ? "12" : "10",
          currentRunState: serverIdle ? "completed" : "running",
        }),
        snapshot: async () => {
          snapshotCalls += 1;
          return {
            thread: { ...thread, currentRunState: serverIdle ? "completed" : "running" },
            changeCursor: serverIdle ? "12" : "10",
            runs: serverIdle ? [] : [makeRun(thread.id, "run-1", "running")],
            interactions: [],
            messages: [],
            hasMore: false,
            nextHistoryCursor: "",
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        acceptInput: async (_id: string, inputId: string) => {
          sentInputId = inputId;
          return {
            id: "qi-1",
            inputId,
            threadId: thread.id,
            state: "queued",
            prompt: "queued follow-up",
            content: [{ type: "text", text: "queued follow-up" }],
            acceptedOrder: "1",
            acceptedAtUnixMs: String(Date.now() + 600_000),
            version: "1",
          };
        },
        demand: async () => ({ expiresAt: new Date(Date.now() + 600_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => ({
          afterCursor: after,
          throughCursor: after,
          hasMore: false,
          changes: [],
        }),
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());

    await service.open();
    service.changeText("queued follow-up");
    await service.send("queue");
    await service.settled();
    assert.ok(sentInputId.length > 0);
    assert.equal(service.store.pendingInputs[0]?.queuedInput?.state, "queued");

    // Server consumed/finished everything without local client seeing an "admitted" transition.
    serverIdle = true;
    await service.refresh();
    await service.settled();

    assert.equal(snapshotCalls, 2);
    assert.equal(service.store.pendingInputs.length, 0);
    assert.equal(service.store.preparingInputId, null);
    assert.equal(service.store.hasActiveRun, false);
  });

  for (const [name, leftover] of [
    ["the snapshot itself still shows the Run", false],
    ["a queued message from another device is left over and this clock is slow", true],
  ] as const) {
    it(`reads a bounded number of snapshots when ${name}`, async (t) => {
      const start = 1_000_000_000;
      t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: start });
      const thread = makeThread(leftover ? "t-leftover" : "t-persistent");
      const reads = { snapshot: 0, thread: 0 };
      let idle = false;
      const state = () => (idle ? "completed" : "running");
      const queued = {
        id: "q", inputId: "other-device", threadId: thread.id, state: "queued", prompt: "x",
        content: [{ type: "text", text: "x" }], acceptedOrder: "1",
        acceptedAtUnixMs: String(start + 600_000), version: "1",
      };
      const service = new ThreadService(
        {
          thread: async () => {
            reads.thread += 1;
            return { ...thread, version: idle ? "12" : "10", currentRunState: state() };
          },
          snapshot: async () => {
            reads.snapshot += 1;
            return {
              thread: { ...thread, currentRunState: state() },
              changeCursor: idle ? "12" : "10",
              runs: leftover ? [] : [makeRun(thread.id, "run-1", "running")],
              interactions: [], messages: [], hasMore: false, nextHistoryCursor: "",
            };
          },
          queuedInputs: async () => ({ queuedInputs: leftover && !idle ? [queued] : [] }),
          demand: async () => ({ expiresAt: new Date(Date.now() + 600_000).toISOString() }),
          releaseDemand: async () => undefined,
          changes: async (_id: string, after: string) => ({
            afterCursor: after, throughCursor: after, hasMore: false, changes: [],
          }),
        } as never,
        thread as never,
        "client-1",
        () => undefined,
        () => undefined,
        () => true,
      );
      t.after(() => service.dispose());
      const flush = () => new Promise((resolve) => setImmediate(resolve));
      void service.open();
      await flush();
      await service.settled();
      assert.equal(service.store.queuedInputs.length, leftover ? 1 : 0);

      idle = true;
      reads.snapshot = 0;
      reads.thread = 0;
      void service.refresh();
      for (let second = 0; second < 300; second += 1) {
        await flush();
        t.mock.timers.tick(1_000);
      }
      await flush();
      assert.ok(reads.snapshot <= 2, `snapshots in five minutes: ${reads.snapshot}`);
      assert.ok(reads.thread <= 15, `thread reads in five minutes: ${reads.thread}`);
      if (leftover) assert.equal(service.store.queuedInputs.length, 0);
    });
  }

  it("keeps loaded history when it re-reads on its own, and starts over when the user retries", async (t) => {
    const thread = makeThread("t-keeps-history");
    let idle = false;
    let snapshots = 0;
    const state = () => (idle ? "completed" : "running");
    const messages = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) =>
        makeMessage(thread.id, `m${from + i}`, String(from + i), `text ${from + i}`));
    const service = new ThreadService(
      {
        thread: async () => ({ ...thread, version: idle ? "12" : "10", currentRunState: state() }),
        snapshot: async (_id: string, before?: string) => {
          if (before) {
            return {
              thread, changeCursor: "10", runs: [], interactions: [], messages: messages(1, 30),
              windowStartOrdinal: "1", hasMore: false, nextHistoryCursor: "",
            };
          }
          snapshots += 1;
          return {
            thread: { ...thread, currentRunState: state() },
            changeCursor: idle ? "12" : "10",
            runs: [makeRun(thread.id, "run-1", state())],
            interactions: [], messages: messages(31, 60),
            windowStartOrdinal: "31", hasMore: true, nextHistoryCursor: "h1",
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        demand: async () => ({ expiresAt: new Date(Date.now() + 600_000).toISOString() }),
        releaseDemand: async () => undefined,
        changes: async (_id: string, after: string) => ({
          afterCursor: after, throughCursor: after, hasMore: false, changes: [],
        }),
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
    );
    t.after(() => service.dispose());
    await service.open();
    await service.older();
    assert.equal(service.store.messages[0]?.id, "m1");

    idle = true;
    await service.refresh();
    await service.settled();
    assert.equal(snapshots, 2);
    assert.equal(service.store.hasActiveRun, false);
    assert.equal(service.store.messages[0]?.id, "m1");
    assert.equal(service.store.messages.length, 60);

    service.retryCatchUp();
    await service.settled();
    assert.equal(snapshots, 3);
    assert.equal(service.store.messages[0]?.id, "m31");
  });

  it("triggers catch-up refresh when the thread's computer changes while recovering", async (t) => {
    const thread = { ...makeThread("t-mac-reconnect"), agentComputerId: "mac-1", workspaceComputerId: "mac-1" };
    let snapshots = 0;
    let changesCalls = 0;
    let recovered = false;
    const handlers = new Map<string, { apply: (payload: Record<string, unknown>) => void; reread: () => void }>();
    const onRealtimeHint = (
      kind: string,
      handler: { apply: (payload: Record<string, unknown>) => void; reread: () => void },
    ) => {
      handlers.set(kind, handler);
      return () => {
        handlers.delete(kind);
      };
    };
    const waitingRun = {
      ...makeRun(thread.id, "run-1", "running"),
      run: {
        ...makeRun(thread.id, "run-1", "running").run,
        recoveryState: "waiting_reconnect",
      },
    };
    const resumedRun = {
      ...makeRun(thread.id, "run-1", "running"),
      run: {
        ...makeRun(thread.id, "run-1", "running").run,
        recoveryState: "",
      },
    };
    const service = new ThreadService(
      {
        thread: async () => ({
          ...thread,
          version: recovered ? "12" : "11",
          currentRunState: "running",
          currentRunRecoveryState: recovered ? "" : "waiting_reconnect",
        }),
        snapshot: async () => {
          snapshots += 1;
          return {
            thread: {
              ...thread,
              currentRunState: "running",
              currentRunRecoveryState: recovered ? "" : "waiting_reconnect",
            },
            changeCursor: "11",
            runs: [recovered ? resumedRun : waitingRun],
            interactions: [],
            messages: [makeMessage(thread.id, "m1", "1", "hi")],
            hasMore: false,
            nextHistoryCursor: "",
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        demand: async () => ({ expiresAt: new Date(Date.now() + 600_000).toISOString() }),
        releaseDemand: async () => undefined,
        pinnedMessages: async () => [],
        changes: async (_id: string, after: string) => {
          changesCalls += 1;
          if (!recovered) {
            return { afterCursor: after, throughCursor: after, hasMore: false, changes: [] };
          }
          return {
            afterCursor: after,
            throughCursor: "12",
            hasMore: false,
            changes: [{ threadId: thread.id, cursor: "12", kind: "run", run: resumedRun }],
          };
        },
      } as never,
      thread as never,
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
    t.after(() => service.dispose());
    await service.open();
    assert.equal(snapshots, 1);
    const baselineChanges = changesCalls;

    const computerHandler = handlers.get("dokod.computer.changed");
    assert.ok(computerHandler, "expected ThreadService to subscribe to dokod.computer.changed");

    // Unrelated computer change does not trigger a refresh.
    computerHandler.apply({ computerId: "other-computer" });
    await service.settled();
    assert.equal(changesCalls, baselineChanges);

    // Matching computer reconnect while waiting_reconnect triggers incremental catch-up and clears waiting state.
    recovered = true;
    computerHandler.apply({ computerId: "mac-1" });
    await service.settled();
    assert.ok(changesCalls > baselineChanges, "expected incremental changes catch-up on computer reconnect");
    assert.equal(service.store.runs[0]?.run.recoveryState, "");
  });
});

describe("ThreadService stop recorded by Server", () => {
  async function openStoppable(
    t: { after(fn: () => void): void; mock: { method(target: object, name: string, fn: () => unknown): unknown } },
    options: { readonly stopRequested: boolean; readonly cancel?: () => Promise<unknown> },
  ) {
    const thread = { ...makeThread("t-stop"), agentComputerId: "mac-1", workspaceComputerId: "mac-1", currentRunState: "running" };
    const server = { stopRequested: options.stopRequested };
    const clock = { now: 1_000_000 };
    t.mock.method(performance, "now", () => clock.now);
    let onComputerChanged: (payload: { computerId: string }) => void = () => assert.fail("no computer subscription");
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => {
          const running = makeRun(thread.id, "run-1", "running");
          return {
            thread,
            changeCursor: "11",
            runs: [{ ...running, run: { ...running.run, stopRequested: server.stopRequested } }],
            interactions: [],
            messages: [makeMessage(thread.id, "m1", "1", "hi")],
            hasMore: false,
            nextHistoryCursor: "",
          };
        },
        queuedInputs: async () => ({ queuedInputs: [] }),
        demand: async () => ({ expiresAt: new Date(Date.now() + 600_000).toISOString() }),
        releaseDemand: async () => undefined,
        pinnedMessages: async () => [],
        changes: async (_id: string, after: string) => {
          const running = makeRun(thread.id, "run-1", "running");
          const run = { ...running, run: { ...running.run, stopRequested: server.stopRequested } };
          return {
            afterCursor: after,
            throughCursor: String(Number(after) + 1),
            hasMore: false,
            changes: [{ threadId: thread.id, cursor: String(Number(after) + 1), kind: "run", run }],
          };
        },
        cancel: options.cancel,
      } as never,
      thread as never,
      "client-1",
      () => undefined,
      () => undefined,
      () => true,
      "",
      undefined,
      undefined,
      undefined,
      ((kind: string, handler: { apply: typeof onComputerChanged }) => {
        if (kind === "dokod.computer.changed") onComputerChanged = handler.apply;
        return () => undefined;
      }) as never,
    );
    t.after(() => service.dispose());
    await service.open();
    return { service, server, clock, computerChanged: (computerId: string) => onComputerChanged({ computerId }) };
  }

  it("shows a stop asked for before a reload, and waits for it anew once the Mac returns", async (t) => {
    const { service, clock, computerChanged } = await openStoppable(t, { stopRequested: true });
    assert.equal(service.store.stopOutcome, "stopping");

    clock.now += 3_600_000;
    await service.refresh();
    await service.settled();
    assert.equal(service.store.stopOutcome, "unknown");

    computerChanged("mac-1");
    await service.settled();
    assert.equal(service.store.stopOutcome, "stopping");
  });

  for (const recorded of [true, false]) {
    it(`lets a failed stop be repeated at once (recorded before it failed: ${recorded})`, async (t) => {
      let calls = 0;
      const { service, server } = await openStoppable(t, {
        stopRequested: false,
        cancel: async () => {
          calls += 1;
          server.stopRequested = recorded;
          throw new DokodServerError("unavailable", 200, "COMPUTER_UNAVAILABLE");
        },
      });
      await service.cancel();
      assert.ok(service.store.commandError);
      assert.equal(service.store.stopOutcome, recorded ? "unknown" : "");
      await (recorded ? service.retryStop() : service.cancel());
      assert.equal(calls, 2);
    });
  }
});
