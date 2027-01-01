import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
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

const { DokodServerError } = await import("@dokod/sdk");
const { ThreadService } = await import("./threadService.ts");
describe("task report origin in an older history window", () => {
  it("releases an unaborted caller signal when a locate request settles on older browsers", async (t) => {
    const native = Object.getOwnPropertyDescriptor(AbortSignal, "any")!;
    Object.defineProperty(AbortSignal, "any", { value: undefined });
    t.after(() => Object.defineProperty(AbortSignal, "any", native));
    const intent = new AbortController();
    const thread = { id: "legacy-locate", title: "Assistant", status: "open", origin: "router" };
    let fail = false;
    const service = new ThreadService({
      messageContext: async (_threadId: string, id: string) => {
        assert.equal(getEventListeners(intent.signal, "abort").length, 1);
        if (fail) throw new Error("network down");
        return {
          messages: [{ id, threadId: thread.id, role: "user", kind: "text", status: "completed" }],
          runs: [], interactions: [], hasMore: false,
        };
      },
    } as never, thread as never, "client", () => undefined, () => undefined);
    try {
      assert.equal(await service.locateMessage("message", [], intent.signal), true);
      assert.deepEqual(getEventListeners(intent.signal, "abort"), []);

      fail = true;
      assert.equal(await service.locateMessage("message", [], intent.signal), false);
      assert.equal(service.store.commandError, "network down");
      assert.deepEqual(getEventListeners(intent.signal, "abort"), []);
      assert.equal(intent.signal.aborted, false);
    } finally {
      service.dispose();
    }
  });

  it("requests context around the exact message ID and restores the recent report", async () => {
    const thread = { id: "router", title: "Assistant", status: "open", origin: "router" };
    const original = {
      id: "original-user-message",
      threadId: thread.id,
      role: "user",
      kind: "text",
      status: "completed",
      input: {
        inputId: "prompt",
        text: "这个弹窗 codex来好好设计下",
        content: [{ type: "attachment", name: "dialog.png", mimeType: "image/png" }],
      },
    };
    const report = {
      id: "report",
      threadId: thread.id,
      role: "assistant",
      kind: "text",
      status: "completed",
      textBody: { text: "已完成" },
    };
    const latest = { ...report, id: "latest", ordinal: "2" };
    const contextReads: string[] = [];
    let respondToPending: (() => void) | undefined;
    const page = {
      thread, changeCursor: "10", runs: [], interactions: [],
      messages: [latest], hasMore: true, nextHistoryCursor: "older-page",
    };
    const service = new ThreadService({
      thread: async () => thread,
      snapshot: async (_id: string, cursor?: string) => cursor
        ? { ...page, messages: [report], nextHistoryCursor: "next-older-page" }
        : page,
      queuedInputs: async () => ({ queuedInputs: [] }),
      changes: async () => ({ changes: [], afterCursor: page.changeCursor, throughCursor: page.changeCursor, hasMore: false }),
      messageContext: async (id: string, messageId: string, signal: AbortSignal, options: object) => {
        assert.equal(id, thread.id);
        assert.equal(signal.aborted, false);
        assert.deepEqual(options, { viewMode: "dialogue", around: true });
        contextReads.push(messageId);
        if (messageId === "pending") {
          await new Promise<void>(resolve => { respondToPending = resolve; });
          assert.equal(signal.aborted, true);
          return { ...page, messages: [{ ...original, id: messageId }] };
        }
        return { ...page, messages: messageId === original.id ? [original] : [], hasMore: false };
      },
    } as never, thread as never, "client", () => undefined, () => undefined);
    try {
      await service.refresh();
      assert.deepEqual(service.store.messages.map(message => message.id), [latest.id]);
      await service.older();
      assert.deepEqual(service.store.messages.map(message => message.id), [report.id, latest.id]);
      assert.equal(await service.locateMessage("unknown"), false);
      assert.equal(service.store.historyFocus, undefined);
      assert.deepEqual(service.store.messages.map(message => message.id), [report.id, latest.id]);

      assert.equal(await service.locateMessage(original.id), true);
      assert.deepEqual(contextReads, ["unknown", original.id]);
      assert.equal(service.store.historyFocus, original.id);
      assert.deepEqual(service.store.messages.map(message => message.id), [original.id]);

      service.returnToConversation();
      assert.equal(service.store.historyFocus, undefined);
      assert.equal(service.store.hasMore, true);
      assert.deepEqual(service.store.messages.map(message => message.id), [report.id, latest.id]);

      const pending = new AbortController();
      const locate = service.locateMessage("pending", undefined, pending.signal);
      pending.abort();
      service.revealMessage(report.id);
      respondToPending?.();
      assert.equal(await locate, false);
      assert.equal(service.store.historyFocus, undefined);
      assert.equal(service.store.scrollTarget?.messageId, report.id);

      // Even without an external AbortController abort, clicking an already-loaded
      // Pin / message (`revealMessage`) must abort an in-flight off-page locate so
      // the late network response cannot overwrite `historyFocus`.
      respondToPending = undefined;
      const preemptedLocate = service.locateMessage("pending");
      service.revealMessage(report.id);
      respondToPending?.();
      assert.equal(await preemptedLocate, false);
      assert.equal(service.store.historyFocus, undefined);
      assert.equal(service.store.locatingMessage, false);
      assert.equal(service.store.scrollTarget?.messageId, report.id);
      const revBeforeHistory = service.store.scrollTarget?.revision ?? 0;
      assert.ok(revBeforeHistory > 0);

      // Entering historyFocus must clear stale scrollTarget so changing matchTerms
      // never replays the older in-page scrollTarget alongside the new history locate.
      assert.equal(await service.locateMessage(original.id, ["dialog"]), true);
      assert.equal(service.store.historyFocus, original.id);
      assert.deepEqual(service.store.matchTerms, ["dialog"]);
      assert.equal(service.store.scrollTarget, undefined);

      // Returning to live conversation clears historyFocus & scrollTarget, and a
      // subsequent revealMessage produces a strictly higher monotonic revision.
      service.returnToConversation();
      assert.equal(service.store.historyFocus, undefined);
      assert.equal(service.store.scrollTarget, undefined);
      service.revealMessage(report.id);
      assert.equal(service.store.scrollTarget?.messageId, report.id);
      assert.ok((service.store.scrollTarget?.revision ?? 0) > revBeforeHistory);
    } finally {
      service.dispose();
    }
  });

  it("awaits a fresh post-reset synchronization in returnToLatest() and reports failure cleanly", async () => {
    const thread = { id: "router-latest", title: "Assistant", status: "open", origin: "router" };
    const mkAssistant = (id: string, ordinal: string) => ({
      id,
      threadId: thread.id,
      role: "assistant",
      kind: "text",
      status: "completed",
      ordinal,
      textBody: { text: `reply-${id}` },
    });
    const m1 = mkAssistant("m1", "1");
    const m2 = mkAssistant("m2", "2");
    const m3 = mkAssistant("m3", "3");

    let snapshotCalls = 0;
    let changesCalls = 0;
    let markStaleChangesEntered: (() => void) | undefined;
    const staleChangesEntered = new Promise<void>((resolve) => {
      markStaleChangesEntered = resolve;
    });
    let releaseStaleChanges: (() => void) | undefined;
    let markFreshSnapshotEntered: (() => void) | undefined;
    const freshSnapshotEntered = new Promise<void>((resolve) => {
      markFreshSnapshotEntered = resolve;
    });
    let releaseFreshSnapshot: (() => void) | undefined;
    let failNextSnapshot = false;

    const service = new ThreadService({
      thread: async () => thread,
      snapshot: async () => {
        snapshotCalls += 1;
        if (failNextSnapshot) {
          failNextSnapshot = false;
          throw new Error("network down");
        }
        if (snapshotCalls === 1) {
          return {
            thread,
            changeCursor: "1",
            runs: [],
            interactions: [],
            messages: [m1],
            hasMore: false,
            nextHistoryCursor: "",
          };
        }
        // Fresh post-returnToLatest snapshot held open so we can assert
        // returnToLatest() does NOT resolve early on the stale refresh.
        markFreshSnapshotEntered?.();
        await new Promise<void>((resolve) => {
          releaseFreshSnapshot = resolve;
        });
        return {
          thread,
          changeCursor: "2",
          runs: [],
          interactions: [],
          messages: [m2, m3],
          hasMore: false,
          nextHistoryCursor: "",
        };
      },
      queuedInputs: async () => ({ queuedInputs: [] }),
      changes: async () => {
        changesCalls += 1;
        // Call #1 is the catch-up pass inside baseline snapshot #1; pause only on call #2 (staleRefresh).
        if (changesCalls === 2) {
          markStaleChangesEntered?.();
          await new Promise<void>((resolve) => {
            releaseStaleChanges = resolve;
          });
        }
        const c = snapshotCalls >= 2 ? "2" : "1";
        return { changes: [], afterCursor: c, throughCursor: c, hasMore: false };
      },
      messageContext: async (_id: string, messageId: string) => ({
        thread,
        changeCursor: "1",
        runs: [],
        interactions: [],
        messages: [mkAssistant(messageId, "1")],
        hasMore: false,
        nextHistoryCursor: "",
      }),
    } as never, thread as never, "client", () => undefined, () => undefined);

    try {
      // Baseline refresh (snapshot #1 -> [m1]).
      await service.refresh();
      assert.deepEqual(service.store.messages.map((m) => m.id), ["m1"]);

      // Enter historyFocus, then start a slow in-flight changes refresh.
      assert.equal(await service.locateMessage("m-old"), true);
      assert.equal(service.store.historyFocus, "m-old");
      const staleRefresh = service.refresh();
      await staleChangesEntered;

      // Call returnToLatest() while staleRefresh is still in flight.
      let returnResolved = false;
      const returnPromise = service.returnToLatest().then((ok) => {
        returnResolved = true;
        return ok;
      });

      // Release staleRefresh; returnToLatest() MUST still be pending until
      // its own post-reset fresh snapshot finishes!
      releaseStaleChanges?.();
      await staleRefresh;
      await freshSnapshotEntered;
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      assert.equal(returnResolved, false);
      assert.equal(snapshotCalls, 2);

      // Now release the fresh snapshot -> returnToLatest() resolves true with [m2, m3].
      releaseFreshSnapshot?.();
      const ok = await returnPromise;
      assert.equal(returnResolved, true);
      assert.equal(ok, true);
      assert.equal(service.store.historyFocus, undefined);
      assert.deepEqual(service.store.messages.map((m) => m.id), ["m2", "m3"]);

      // When returnToLatest() refresh fails with a network error, it MUST resolve `false`.
      failNextSnapshot = true;
      const failedOk = await service.returnToLatest();
      assert.equal(failedOk, false);
    } finally {
      service.dispose();
    }
  });

  it("returnToLatest preserves live window hasMore synchronously while replacement snapshot is in flight", async () => {
    const thread = {
      id: "thread-hasmore-return",
      origin: "router",
      status: "open",
      title: "Test",
    };
    const mkAssistant = (id: string, ordinal: string) => ({
      id,
      threadId: thread.id,
      role: "assistant",
      kind: "text",
      status: "completed",
      ordinal,
      textBody: { text: `reply-${id}` },
    });
    let snapshotCalls = 0;
    let releaseSecondSnapshot: (() => void) | null = null;
    let markStarted: (() => void) | null = null;
    const secondSnapshotStarted = new Promise<void>((resolve) => {
      markStarted = resolve;
    });

    const service = new ThreadService({
      thread: async () => thread,
      snapshot: async () => {
        snapshotCalls += 1;
        if (snapshotCalls === 1) {
          return {
            thread,
            changeCursor: "1",
            runs: [],
            interactions: [],
            messages: [mkAssistant("m30", "30")],
            hasMore: true,
            nextHistoryCursor: "h-30",
          };
        }
        markStarted?.();
        await new Promise<void>((resolve) => {
          releaseSecondSnapshot = resolve;
        });
        return {
          thread,
          changeCursor: "2",
          runs: [],
          interactions: [],
          messages: [mkAssistant("m30", "30"), mkAssistant("m31", "31")],
          hasMore: true,
          nextHistoryCursor: "h-30",
        };
      },
      queuedInputs: async () => ({ queuedInputs: [] }),
      changes: async () => {
        const c = snapshotCalls >= 2 ? "2" : "1";
        return { changes: [], afterCursor: c, throughCursor: c, hasMore: false };
      },
      messageContext: async (_id: string, messageId: string) => ({
        thread,
        changeCursor: "1",
        runs: [],
        interactions: [],
        messages: [mkAssistant(messageId, "1")],
        hasMore: false,
        nextHistoryCursor: "",
      }),
    } as never, thread as never, "client", () => undefined, () => undefined);

    try {
      await service.refresh();
      assert.equal(service.store.hasMore, true);

      assert.equal(await service.locateMessage("m-old"), true);
      assert.equal(service.store.historyFocus, "m-old");
      assert.equal(service.store.hasMore, false);

      const returnPromise = service.returnToLatest();
      // Immediately after returnToLatest() clears historyFocus, store.hasMore MUST
      // restore the live window's `true` instead of transiently flipping to `false`.
      assert.equal(service.store.historyFocus, undefined);
      assert.equal(service.store.hasMore, true);

      await secondSnapshotStarted;
      assert.equal(service.store.hasMore, true);

      releaseSecondSnapshot?.();
      assert.equal(await returnPromise, true);
      assert.equal(service.store.hasMore, true);
    } finally {
      service.dispose();
    }
  });

  /** A Router with messages 1..`total`; the live conversation holds the last `live` of them. */
  function longConversation(total: number, live: number) {
    const thread = { id: "router-long", title: "Assistant", status: "open", origin: "router" };
    const message = (ordinal: number) => ({
      id: `m${ordinal}`, threadId: thread.id, role: "assistant", kind: "text", status: "completed",
      ordinal: String(ordinal), runId: `run-${ordinal}`, version: "1", textBody: { text: `Message ${ordinal}` },
    });
    const page = (from: number, to: number, opts?: { includeNewer?: boolean; includeOlder?: boolean }) => {
      const ordinals = Array.from({ length: to - from + 1 }, (_, i) => from + i);
      const hasMore = (opts?.includeOlder ?? true) && from > 1;
      const hasNewer = (opts?.includeNewer ?? false) && to < total;
      return {
        thread, changeCursor: "1", messages: ordinals.map(message),
        runs: ordinals.map((n) => ({ run: { id: `run-${n}`, threadId: thread.id, state: "completed" }, artifacts: [] })),
        interactions: ordinals.map((n) => ({ id: `int-${n}`, runId: `run-${n}`, status: "completed" })),
        hasMore,
        nextHistoryCursor: hasMore ? `before-${from}` : "",
        hasNewer,
        nextNewerCursor: hasNewer ? `after-${to}` : "",
        windowStartOrdinal: String(from),
        windowEndOrdinal: String(to),
      };
    };
    const reads = { context: [] as string[], newer: [] as string[], fail: false };
    const service = new ThreadService({
      thread: async () => thread,
      snapshot: async (_id: string, cursor?: string, _signal?: AbortSignal, options?: { newerCursor?: string }) => {
        if (options?.newerCursor) {
          reads.newer.push(options.newerCursor);
          if (reads.fail) throw new Error("network down");
          const after = Number(options.newerCursor.replace("after-", ""));
          return page(after + 1, Math.min(total, after + 2), { includeOlder: false, includeNewer: true });
        }
        if (!cursor) return page(total - live + 1, total);
        const before = Number(cursor.replace("before-", ""));
        return page(Math.max(1, before - 5), before - 1);
      },
      queuedInputs: async () => ({ queuedInputs: [] }),
      changes: async () => ({ changes: [], afterCursor: "1", throughCursor: "1", hasMore: false }),
      messageContext: async (_id: string, messageId: string) => {
        reads.context.push(messageId);
        if (reads.fail) throw new Error("network down");
        const center = Number(messageId.slice(1));
        return page(Math.max(1, center - 2), Math.min(total, center + 2), { includeNewer: true });
      },
    } as never, thread as never, "client", () => undefined, () => undefined);
    const shown = () => service.store.messages.map((item) => Number(item.id.slice(1)));
    const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
    return { service, reads, shown, range };
  }

  it("goes on from an earlier page to the live conversation without gaps, then further back", async () => {
    const { service, reads, shown, range } = longConversation(30, 5);
    try {
      await service.refresh();
      assert.equal(await service.locateMessage("m20"), true);
      assert.deepEqual(shown(), range(18, 22));

      await service.newer();
      assert.deepEqual(shown(), range(18, 24));
      assert.equal(service.store.historyFocus, "m20");
      assert.equal(service.store.focusedRuns.length, 7);

      const snapRevision = service.store.liveTailSnapRevision;
      await service.newer();
      assert.deepEqual(reads.context, ["m20"]);
      assert.deepEqual(reads.newer, ["after-22", "after-24"]);
      assert.deepEqual(shown(), range(18, 30));
      assert.equal(service.store.historyFocus, undefined);
      assert.equal(service.store.scrollTarget, undefined);
      assert.equal(service.store.liveTailSnapRevision, snapRevision, "joining must not move the reader");
      assert.deepEqual(service.store.focusedRuns, []);
      assert.deepEqual(service.store.conversationRuns.map((item) => item.run.id), range(18, 30).map((n) => `run-${n}`));
      assert.deepEqual(service.store.interactions.map((item) => item.id), range(18, 30).map((n) => `int-${n}`));

      await service.newer();
      assert.equal(reads.newer.length, 2);
      await service.older({ singlePage: true, pageSize: 5 });
      assert.deepEqual(shown(), range(13, 30));
    } finally {
      service.dispose();
    }
  });

  it("joins an earlier page that already reaches the live conversation without a request", async () => {
    const { service, reads, shown, range } = longConversation(30, 5);
    try {
      await service.refresh();
      assert.equal(await service.locateMessage("m25"), true);
      assert.deepEqual(shown(), range(23, 27));
      await service.newer();
      assert.deepEqual(reads.context, ["m25"]);
      assert.deepEqual(reads.newer, []);
      assert.deepEqual(shown(), range(23, 30));
      assert.equal(service.store.historyFocus, undefined);
    } finally {
      service.dispose();
    }
  });

  it("keeps the earlier page when loading what follows fails, and drops a page the reader has left", async () => {
    const { service, reads, shown, range } = longConversation(30, 5);
    try {
      await service.refresh();
      assert.equal(await service.locateMessage("m10"), true);
      reads.fail = true;
      await service.newer();
      assert.equal(service.store.newerError, "network down");
      assert.equal(service.store.loadingNewer, false);
      assert.deepEqual(shown(), range(8, 12));

      reads.fail = false;
      await service.newer();
      assert.equal(service.store.newerError, "");
      assert.deepEqual(shown(), range(8, 14));

      const loading = service.newer();
      assert.equal(service.store.loadingNewer, true);
      service.returnToConversation();
      assert.equal(service.store.loadingNewer, false);
      await loading;
      assert.deepEqual(shown(), range(26, 30));
    } finally {
      service.dispose();
    }
  });

  it("does not prematurely merge at a dialogue tail overlay work item, skips empty suppressed pages, and preserves all messages", async () => {
    const thread = { id: "router-overlay-seam", title: "Assistant", status: "open", origin: "router" };
    const mkMsg = (ordinal: number, kind: "text" | "tool_call" = "text", runId = `run-${ordinal}`) => ({
      id: kind === "tool_call" ? `w${ordinal}` : `m${ordinal}`,
      threadId: thread.id,
      role: "assistant" as const,
      kind,
      status: kind === "tool_call" ? "running" : "completed",
      ordinal: String(ordinal),
      runId,
      version: "1",
      ...(kind === "text" ? { textBody: { text: `Message ${ordinal}` } } : {}),
    });
    const overlayWork = mkMsg(110, "tool_call", "run-live");
    const m108 = mkMsg(108);
    const m109 = mkMsg(109);
    const m114 = mkMsg(114);
    const m115 = mkMsg(115);
    const m116 = mkMsg(116);
    const m201 = mkMsg(201);
    const m202 = mkMsg(202);
    const m203 = mkMsg(203);
    const newerCursors: string[] = [];
    const readerSnapshotCalls: string[] = [];
    const service = new ThreadService({
      thread: async () => thread,
      snapshot: async () => {
        throw new Error("must use configured Router conversationReader for snapshot");
      },
      queuedInputs: async () => ({ queuedInputs: [] }),
      changes: async () => ({ changes: [], afterCursor: "10", throughCursor: "10", hasMore: false }),
      messageContext: async () => {
        throw new Error("must use configured Router conversationReader for messageContext");
      },
    } as never, thread as never, "client", () => undefined, () => undefined);
    service.configureConversationReader({
      snapshot: async (_id, cursor, _signal, options) => {
        if (options?.newerCursor) {
          newerCursors.push(options.newerCursor);
          readerSnapshotCalls.push(options.newerCursor);
          if (options.newerCursor === "after-116") {
            // Simulate a dialogue page whose raw items 117..190 were all suppressed:
            // messages is empty, but windowEndOrdinal advances to 190 with hasNewer=true.
            return {
              thread,
              changeCursor: "10",
              messages: [],
              runs: [],
              interactions: [],
              hasMore: false,
              nextHistoryCursor: "",
              hasNewer: true,
              nextNewerCursor: "after-190",
              windowStartOrdinal: "117",
              windowEndOrdinal: "190",
            };
          }
          assert.equal(options.newerCursor, "after-190");
          return {
            thread,
            changeCursor: "10",
            messages: [m201],
            runs: [{ run: { id: m201.runId, threadId: thread.id, state: "completed" }, artifacts: [] }],
            interactions: [],
            hasMore: false,
            nextHistoryCursor: "",
            hasNewer: true,
            nextNewerCursor: "after-201",
            windowStartOrdinal: "191",
            windowEndOrdinal: "201",
          };
        }
        if (!cursor) {
          // Live snapshot has open-Run overlay w110 (< 201), but continuous dialogue window starts at 201!
          return {
            thread,
            changeCursor: "10",
            messages: [overlayWork, m201, m202, m203],
            runs: [
              { run: { id: "run-live", threadId: thread.id, state: "running" }, artifacts: [] },
              ...[m201, m202, m203].map((m) => ({ run: { id: m.runId, threadId: thread.id, state: "completed" }, artifacts: [] })),
            ],
            interactions: [],
            hasMore: true,
            nextHistoryCursor: "before-110-unused",
            windowStartOrdinal: "201",
            windowEndOrdinal: "203",
          };
        }
        assert.equal(cursor, "before-114");
        return {
          thread,
          changeCursor: "10",
          messages: [m108, m109],
          runs: [m108, m109].map((m) => ({ run: { id: m.runId, threadId: thread.id, state: "completed" }, artifacts: [] })),
          interactions: [],
          hasMore: false,
          nextHistoryCursor: "",
          windowStartOrdinal: "108",
          windowEndOrdinal: "109",
        };
      },
      messageContext: async (_id, messageId) => {
        assert.equal(messageId, "m115");
        // Even if w110 were also present in the slice, windowEndOrdinal=116 < liveWindowStartOrdinal=201
        // proves there is STILL a gap [117..200], so newer() MUST NOT merge prematurely!
        return {
          thread,
          changeCursor: "10",
          messages: [overlayWork, m114, m115, m116],
          runs: [m114, m115, m116].map((m) => ({ run: { id: m.runId, threadId: thread.id, state: "completed" }, artifacts: [] })),
          interactions: [],
          hasMore: true,
          nextHistoryCursor: "before-114",
          hasNewer: true,
          nextNewerCursor: "after-116",
          windowStartOrdinal: "114",
          windowEndOrdinal: "116",
        };
      },
    } as never);
    try {
      await service.refresh();
      assert.equal(await service.locateMessage("m115"), true);
      assert.deepEqual(service.store.messages.map((m) => m.id), ["w110", "m114", "m115", "m116"]);

      // Single newer() advances through empty suppressed page (after-116 -> after-190) into 201 and joins live!
      await service.newer();
      assert.deepEqual(newerCursors, ["after-116", "after-190"]);
      assert.deepEqual(readerSnapshotCalls, ["after-116", "after-190"]);
      assert.equal(service.store.historyFocus, undefined);
      assert.deepEqual(
        service.store.messages.map((m) => m.id),
        ["w110", "m114", "m115", "m116", "m201", "m202", "m203"],
        "m114..m116 after w110 must all be preserved without dropping the gap",
      );

      await service.older({ singlePage: true });
      assert.deepEqual(
        service.store.messages.map((m) => m.id),
        ["m108", "m109", "w110", "m114", "m115", "m116", "m201", "m202", "m203"],
      );
    } finally {
      service.dispose();
    }
  });

  it("preserves uint64 ordinal ordering, keeps an in-flight older page across joinLive, and surfaces stalled cursor errors", async () => {
    const thread = { id: "router-uint64-concurrent", title: "Assistant", status: "open", origin: "router" };
    const base = 9007199254740993n;
    const mkMsg = (offset: number, runId = "run-shared") => ({
      id: `m${offset}`,
      threadId: thread.id,
      role: "assistant" as const,
      kind: "text" as const,
      status: "completed",
      ordinal: (base + BigInt(offset)).toString(),
      runId,
      version: "1",
      textBody: { text: `Message ${offset}` },
    });
    const all = Array.from({ length: 10 }, (_, i) => mkMsg(i + 1));
    let releaseOlder!: () => void;
    const olderGate = new Promise<void>((resolve) => {
      releaseOlder = resolve;
    });
    let stallNewer = false;
    const service = new ThreadService({
      thread: async () => thread,
      snapshot: async (_id: string, cursor?: string, _signal?: AbortSignal, options?: { newerCursor?: string }) => {
        if (options?.newerCursor) {
          if (stallNewer) {
            return {
              thread,
              changeCursor: "5",
              messages: [],
              runs: [],
              interactions: [],
              hasMore: false,
              nextHistoryCursor: "",
              hasNewer: true,
              nextNewerCursor: options.newerCursor, // stalled cursor
              windowStartOrdinal: all[6]!.ordinal,
              windowEndOrdinal: all[6]!.ordinal,
            };
          }
          return {
            thread,
            changeCursor: "5",
            messages: all.slice(7, 9), // m8, m9
            runs: [{ run: { id: "run-shared", threadId: thread.id, state: "running" }, artifacts: [] }],
            interactions: [],
            hasMore: false,
            nextHistoryCursor: "",
            hasNewer: true,
            nextNewerCursor: "after-9",
            windowStartOrdinal: all[7]!.ordinal,
            windowEndOrdinal: all[8]!.ordinal,
          };
        }
        if (!cursor) {
          return {
            thread,
            changeCursor: "5",
            messages: all.slice(7), // m8..m10
            runs: [{ run: { id: "run-shared", threadId: thread.id, state: "completed", errorMessage: "live-win" }, artifacts: [] }],
            interactions: [],
            hasMore: true,
            nextHistoryCursor: "before-8",
            windowStartOrdinal: all[7]!.ordinal,
            windowEndOrdinal: all[9]!.ordinal,
          };
        }
        await olderGate;
        return {
          thread,
          changeCursor: "5",
          messages: all.slice(0, 4), // m1..m4
          runs: [{ run: { id: "run-shared", threadId: thread.id, state: "running" }, artifacts: [] }],
          interactions: [],
          hasMore: false,
          nextHistoryCursor: "",
          windowStartOrdinal: all[0]!.ordinal,
          windowEndOrdinal: all[3]!.ordinal,
        };
      },
      queuedInputs: async () => ({ queuedInputs: [] }),
      changes: async () => ({ changes: [], afterCursor: "5", throughCursor: "5", hasMore: false }),
      messageContext: async (_id: string, messageId: string) => {
        assert.equal(messageId, "m6");
        return {
          thread,
          changeCursor: "5",
          messages: all.slice(4, 7), // m5..m7
          runs: [{ run: { id: "run-shared", threadId: thread.id, state: "running" }, artifacts: [] }],
          interactions: [],
          hasMore: true,
          nextHistoryCursor: "before-5",
          hasNewer: true,
          nextNewerCursor: "after-7",
          windowStartOrdinal: all[4]!.ordinal,
          windowEndOrdinal: all[6]!.ordinal,
        };
      },
    } as never, thread as never, "client", () => undefined, () => undefined);
    try {
      await service.refresh();
      assert.equal(await service.locateMessage("m6"), true);
      assert.deepEqual(service.store.messages.map((m) => m.id), ["m5", "m6", "m7"]);

      // A stalled forward cursor must surface an error rather than looping or stitching a gap.
      stallNewer = true;
      await service.newer();
      assert.ok(service.store.newerError, "stalled cursor must surface an error");
      assert.equal(service.store.historyFocus, "m6");
      stallNewer = false;

      // Start older() while in historyFocus, then let newer() join live before older() resolves.
      const olderPromise = service.older({ singlePage: true });
      assert.equal(service.store.loadingOlder, true);

      await service.newer();
      assert.equal(service.store.historyFocus, undefined);
      assert.deepEqual(service.store.messages.map((m) => m.id), ["m5", "m6", "m7", "m8", "m9", "m10"]);
      assert.equal(service.store.conversationRuns[0]?.run.errorMessage, "live-win", "live run state must win on overlap");

      releaseOlder();
      await olderPromise;
      assert.equal(service.store.loadingOlder, false);
      assert.equal(service.store.olderError, "");
      assert.deepEqual(
        service.store.messages.map((m) => m.id),
        ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9", "m10"],
      );
    } finally {
      service.dispose();
    }
  });

  it("preserves joined history across an in-flight cursor-discontinuity resync, orders newer runs by Run.order, and adopts overlapping older() when extendsEarlier is false", async () => {
    const thread = { id: "router-resync-and-order", title: "Assistant", status: "open", origin: "router" };
    const mkMsg = (n: number) => ({
      id: `m${n}`,
      threadId: thread.id,
      role: "assistant" as const,
      kind: "text" as const,
      status: "completed",
      ordinal: String(n),
      runId: `r${n}`,
      version: "1",
      textBody: { text: `Message ${n}` },
    });
    const mkRun = (n: number) => ({
      run: { id: `r${n}`, threadId: thread.id, order: String(n), state: "completed" },
      artifacts: [],
    });
    const sliceRange = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) => from + i);

    // 1. P1 + P2#1: in-flight recovery snapshot (m9..m11) resolves AFTER joinLive (m5..m10)
    //    AND newer() introduces a brand-new newer Run r11 ahead of r9..r10.
    let snapshotCall = 0;
    let releaseRecoverySnapshot!: () => void;
    let markRecoveryEntered!: () => void;
    const recoveryEntered = new Promise<void>((resolve) => {
      markRecoveryEntered = resolve;
    });
    const recoveryGate = new Promise<void>((resolve) => {
      releaseRecoverySnapshot = resolve;
    });
    let changesCall = 0;
    const service = new ThreadService({
      thread: async () => thread,
      snapshot: async (_id: string, cursor?: string, _signal?: AbortSignal, options?: { newerCursor?: string }) => {
        if (options?.newerCursor) {
          assert.equal(options.newerCursor, "after-7");
          const nums = [8, 9, 10, 11];
          return {
            thread,
            changeCursor: "20",
            messages: nums.map(mkMsg),
            runs: nums.map(mkRun),
            interactions: [],
            hasMore: false,
            nextHistoryCursor: "",
            hasNewer: false,
            nextNewerCursor: "",
            windowStartOrdinal: "8",
            windowEndOrdinal: "11",
          };
        }
        assert.equal(cursor, undefined);
        snapshotCall += 1;
        if (snapshotCall === 1) {
          const nums = [9, 10];
          return {
            thread,
            changeCursor: "10",
            messages: nums.map(mkMsg),
            runs: nums.map(mkRun),
            interactions: [],
            hasMore: true,
            nextHistoryCursor: "before-9",
            windowStartOrdinal: "9",
            windowEndOrdinal: "10",
          };
        }
        markRecoveryEntered();
        await recoveryGate;
        const nums = [9, 10, 11];
        return {
          thread,
          changeCursor: "25",
          messages: nums.map(mkMsg),
          runs: nums.map(mkRun),
          interactions: [],
          hasMore: true,
          nextHistoryCursor: "before-9",
          windowStartOrdinal: "9",
          windowEndOrdinal: "11",
        };
      },
      queuedInputs: async () => ({ queuedInputs: [] }),
      changes: async () => {
        changesCall += 1;
        if (changesCall === 1) {
          return { changes: [], afterCursor: "10", throughCursor: "10", hasMore: false };
        }
        if (changesCall === 2) {
          // Force ConversationCursorDiscontinuityError to trigger snapshot recovery.
          return { changes: [], afterCursor: "99", throughCursor: "99", hasMore: false };
        }
        return { changes: [], afterCursor: "25", throughCursor: "25", hasMore: false };
      },
      messageContext: async (_id: string, messageId: string) => {
        assert.equal(messageId, "m6");
        const nums = [5, 6, 7];
        return {
          thread,
          changeCursor: "10",
          messages: nums.map(mkMsg),
          runs: nums.map(mkRun),
          interactions: [],
          hasMore: true,
          nextHistoryCursor: "before-5",
          hasNewer: true,
          nextNewerCursor: "after-7",
          windowStartOrdinal: "5",
          windowEndOrdinal: "7",
        };
      },
    } as never, thread as never, "client", () => undefined, () => undefined);
    try {
      await service.refresh();
      assert.equal(await service.locateMessage("m6"), true);

      // Start cursor-discontinuity recovery snapshot and hold it open.
      const resync = service.refresh();
      await recoveryEntered;

      // Join live while recovery snapshot is in flight: m5..m11 with r11 sorted last by Run.order!
      await service.newer();
      assert.equal(service.store.historyFocus, undefined);
      assert.deepEqual(service.store.messages.map((m) => m.id), sliceRange(5, 11).map((n) => `m${n}`));
      assert.equal(service.store.runs.at(-1)?.run.id, "r11", "newer Run r11 must sort after r10 by Run.order");

      // Release recovery snapshot (m9..m11): must preserve earlier m5..m8 instead of wiping them!
      releaseRecoverySnapshot();
      await resync;
      assert.deepEqual(service.store.messages.map((m) => m.id), sliceRange(5, 11).map((n) => `m${n}`));
      assert.equal(service.store.hasMore, true);
      assert.equal(service.store.runs.at(-1)?.run.id, "r11");
    } finally {
      service.dispose();
    }

    // 2. P2#2: extendsEarlier=false (live=m5..m10, slice=m7..m11) still adopts in-flight older() (m1..m6).
    let releaseOlder2!: () => void;
    const olderGate2 = new Promise<void>((resolve) => {
      releaseOlder2 = resolve;
    });
    const service2 = new ThreadService({
      thread: async () => thread,
      snapshot: async (_id: string, cursor?: string) => {
        if (!cursor) {
          const nums = sliceRange(5, 10);
          return {
            thread,
            changeCursor: "10",
            messages: nums.map(mkMsg),
            runs: nums.map(mkRun),
            interactions: [],
            hasMore: true,
            nextHistoryCursor: "before-5",
            windowStartOrdinal: "5",
            windowEndOrdinal: "10",
          };
        }
        assert.equal(cursor, "before-7");
        await olderGate2;
        const nums = sliceRange(1, 6);
        return {
          thread,
          changeCursor: "10",
          messages: nums.map(mkMsg),
          runs: nums.map(mkRun),
          interactions: [],
          hasMore: false,
          nextHistoryCursor: "",
          windowStartOrdinal: "1",
          windowEndOrdinal: "6",
        };
      },
      queuedInputs: async () => ({ queuedInputs: [] }),
      changes: async () => ({ changes: [], afterCursor: "10", throughCursor: "10", hasMore: false }),
      messageContext: async (_id: string, messageId: string) => {
        assert.equal(messageId, "m11");
        const nums = sliceRange(7, 11);
        return {
          thread,
          changeCursor: "10",
          messages: nums.map(mkMsg),
          runs: nums.map(mkRun),
          interactions: [],
          hasMore: true,
          nextHistoryCursor: "before-7",
          hasNewer: false,
          nextNewerCursor: "",
          windowStartOrdinal: "7",
          windowEndOrdinal: "11",
        };
      },
    } as never, thread as never, "client", () => undefined, () => undefined);
    try {
      await service2.refresh();
      assert.equal(await service2.locateMessage("m11"), true);

      const olderPromise = service2.older({ singlePage: true });
      assert.equal(service2.store.loadingOlder, true);

      // Join live with extendsEarlier=false (7 >= 5).
      await service2.newer();
      assert.equal(service2.store.historyFocus, undefined);
      assert.deepEqual(service2.store.messages.map((m) => m.id), sliceRange(5, 11).map((n) => `m${n}`));

      // Now in-flight older() returns m1..m6 (overlaps 5..6 and extends strictly earlier): must be adopted!
      releaseOlder2();
      await olderPromise;
      assert.deepEqual(service2.store.messages.map((m) => m.id), sliceRange(1, 11).map((n) => `m${n}`));
      assert.equal(service2.store.hasMore, false);
    } finally {
      service2.dispose();
    }
  });

  it("exits historyFocus on send/answer, reveals cached live messages without network calls, and isolates focusedRuns", async () => {
    const thread = { id: "router-history-focus-isolation", title: "Assistant", status: "open", origin: "router" };
    const mkMsg = (id: string, ordinal: string, runId: string, version = "1") => ({
      id,
      threadId: thread.id,
      role: "assistant" as const,
      kind: "text" as const,
      status: "completed" as const,
      ordinal,
      runId,
      version,
      semantics: { userVisibleAssistantResponse: true },
      textBody: { text: `body-${id}` },
    });
    const mkRun = (id: string, state: string) => ({
      run: { id, threadId: thread.id, state },
      artifacts: [],
    });
    const live1 = mkMsg("live-1", "10", "run-live-1", "10");
    const live2 = mkMsg("live-2", "11", "run-live-2", "11");
    const old1 = mkMsg("old-1", "2", "run-old-1", "5");
    const older0 = mkMsg("older-0", "1", "run-older-0", "4");

    const acceptedPayloads: Array<{ content: unknown[]; replyTo?: unknown }> = [];
    let contextCalls = 0;
    let snapshotCalls = 0;
    let triggerChangesGap = false;
    let answeredCalls = 0;
    let releaseSlowLocate: (() => void) | undefined;

    const service = new ThreadService({
      thread: async () => thread,
      snapshot: async (_id: string, cursor?: string) => {
        if (cursor === "old-cursor") {
          return {
            thread,
            changeCursor: "10",
            // Include an out-of-slice run to prove focusedRuns filters by slice messages.
            runs: [mkRun("run-older-0", "completed"), mkRun("run-trimmed-older", "completed")],
            interactions: [{ id: "int-old", runId: "run-older-0", status: "completed" }],
            messages: [older0],
            hasMore: false,
            nextHistoryCursor: "",
          };
        }
        snapshotCalls += 1;
        return snapshotCalls === 1
          ? {
              thread,
              changeCursor: "10",
              runs: [mkRun("run-live-1", "completed")],
              interactions: [],
              messages: [live1],
              hasMore: true,
              nextHistoryCursor: "live-older",
            }
          : {
              thread,
              changeCursor: "11",
              runs: [mkRun("run-live-1", "completed"), mkRun("run-live-2", "running")],
              interactions: [],
              messages: [live1, live2],
              hasMore: true,
              nextHistoryCursor: "live-older-2",
            };
      },
      queuedInputs: async () => ({ queuedInputs: [] }),
      changes: async () => {
        if (triggerChangesGap) {
          triggerChangesGap = false;
          // Discontinuous afterCursor forces a public baseline snapshot refresh while in historyFocus.
          return { changes: [], afterCursor: "99", throughCursor: "99", hasMore: false };
        }
        const c = snapshotCalls >= 2 ? "11" : "10";
        return { changes: [], afterCursor: c, throughCursor: c, hasMore: false };
      },
      messageContext: async (_id: string, messageId: string, signal: AbortSignal) => {
        contextCalls += 1;
        if (messageId === "slow-old") {
          await new Promise<void>((resolve) => {
            releaseSlowLocate = resolve;
          });
          assert.equal(signal.aborted, true);
          return {
            thread,
            changeCursor: "10",
            runs: [],
            interactions: [],
            messages: [mkMsg("slow-old", "1", "run-slow")],
            hasMore: false,
            nextHistoryCursor: "",
          };
        }
        return {
          thread,
          changeCursor: "10",
          // Server may return a wider run set than trimmed slice messages.
          runs: [mkRun("run-old-1", "completed"), mkRun("run-trimmed-extra", "completed")],
          interactions: [],
          messages: [old1],
          hasMore: true,
          nextHistoryCursor: "old-cursor",
        };
      },
      routerInputs: {
        acceptInput: async (
          _target: string,
          inputId: string,
          content: unknown[],
          _signal: AbortSignal,
          replyTo?: unknown,
        ) => {
          acceptedPayloads.push({ content, replyTo });
          return {
            inputId,
            threadId: thread.id,
            state: "admitted",
            acceptedOrder: "1",
            version: "1",
            content,
          };
        },
      },
      answer: async (runId: string, id: string) => {
        answeredCalls += 1;
        return { id, runId, status: "answered" };
      },
    } as never, thread as never, "client", () => undefined, () => undefined);
    service.configureRouterConversation(thread.id);

    try {
      await service.refresh();
      assert.deepEqual(service.store.messages.map((m) => m.id), [live1.id]);
      assert.deepEqual(service.store.conversationRuns.map((r) => r.run.id), ["run-live-1"]);
      assert.deepEqual(service.store.focusedRuns, []);

      // 1. Aborted intent must return false even when target is already in canonicalMessages.
      const aborted = new AbortController();
      aborted.abort();
      assert.equal(await service.locateMessage(live1.id, ["term"], aborted.signal), false);
      assert.equal(service.store.scrollTarget, undefined);

      // 2. Cache hit reveals loaded live message directly without messageContext or historyFocus.
      assert.equal(await service.locateMessage(live1.id, ["term"]), true);
      assert.equal(contextCalls, 0);
      assert.equal(service.store.historyFocus, undefined);
      assert.equal(service.store.scrollTarget?.messageId, live1.id);
      assert.deepEqual(service.store.matchTerms, ["term"]);

      // 3. Off-page locate enters historyFocus, filters focusedRuns to slice messages, and leaves live runs untouched.
      assert.equal(await service.locateMessage(old1.id), true);
      assert.equal(contextCalls, 1);
      assert.equal(service.store.historyFocus, old1.id);
      assert.deepEqual(service.store.focusedRuns.map((r) => r.run.id), ["run-old-1"]);
      assert.deepEqual(service.store.runs.map((r) => r.run.id), ["run-live-1"]);

      // Older page inside historyFocus prepends filtered focusedRuns without mutating live runs/interactions.
      await service.older();
      assert.deepEqual(service.store.messages.map((m) => m.id), [older0.id, old1.id]);
      assert.deepEqual(service.store.focusedRuns.map((r) => r.run.id), ["run-older-0", "run-old-1"]);
      assert.deepEqual(service.store.runs.map((r) => r.run.id), ["run-live-1"]);
      assert.deepEqual(service.store.interactions, []);
      assert.deepEqual(service.store.focusedInteractions.map((item) => item.id), ["int-old"]);

      // Public gap-triggered baseline refresh during historyFocus updates live runs while preserving focusedRuns.
      triggerChangesGap = true;
      await service.refresh();
      assert.deepEqual(service.store.focusedRuns.map((r) => r.run.id), ["run-older-0", "run-old-1"]);
      assert.deepEqual(service.store.runs.map((r) => r.run.id), ["run-live-1", "run-live-2"]);
      assert.deepEqual(service.store.conversationRuns.map((r) => r.run.id), ["run-live-1", "run-live-2"]);

      // 4. Quoting a historical message and sending exits historyFocus, preserves replyTo, and bumps liveTailSnapRevision.
      service.selectReplyQuote({
        target: { messageId: old1.id, version: old1.version },
        role: "assistant",
        excerpt: "older historical reply",
      });
      service.changeText("follow up on this");
      const snapBeforeSend = service.store.liveTailSnapRevision;
      const sendPromise = service.send("auto");
      assert.equal(service.store.historyFocus, undefined);
      assert.equal(service.store.hasMore, true);
      assert.equal(service.store.liveTailSnapRevision, snapBeforeSend + 1);
      assert.equal(service.store.messages[0]?.id, live1.id);
      assert.equal(service.store.messages.at(-1)?.input?.text, "follow up on this");
      await sendPromise;
      assert.deepEqual(acceptedPayloads[0]?.replyTo, { messageId: old1.id, version: old1.version });

      // 5. Cache hit while inside historyFocus exits historyFocus and reveals the live message with zero network calls.
      assert.equal(await service.locateMessage(old1.id), true);
      const callsBeforeReveal = contextCalls;
      assert.equal(await service.locateMessage(live2.id), true);
      assert.equal(contextCalls, callsBeforeReveal);
      assert.equal(service.store.historyFocus, undefined);
      assert.deepEqual(service.store.focusedRuns, []);
      assert.equal(service.store.scrollTarget?.messageId, live2.id);

      // 6. Queue send or returnToConversation aborts an in-flight locateMessage before focusedSlice settles.
      const pendingLocate = service.locateMessage("slow-old");
      assert.equal(service.store.locatingMessage, true);
      const snapBeforeQueue = service.store.liveTailSnapRevision;
      const queuedSend = service.sendTextPreservingDraft("queued follow up", "queue");
      assert.equal(service.store.locatingMessage, false);
      assert.equal(service.store.liveTailSnapRevision, snapBeforeQueue + 1);
      releaseSlowLocate?.();
      assert.equal(await pendingLocate, false);
      await queuedSend;
      assert.equal(service.store.historyFocus, undefined);

      releaseSlowLocate = undefined;
      const slowLocate2 = service.locateMessage("slow-old");
      assert.equal(service.store.locatingMessage, true);
      service.returnToConversation();
      assert.equal(service.store.locatingMessage, false);
      releaseSlowLocate?.();
      assert.equal(await slowLocate2, false);

      // 6b. cancelLocate aborts an in-flight off-page locate without leaving the current slice.
      assert.equal(await service.locateMessage(old1.id), true);
      assert.equal(service.store.historyFocus, old1.id);
      releaseSlowLocate = undefined;
      const slowLocate3 = service.locateMessage("slow-old");
      assert.equal(service.store.locatingMessage, true);
      service.cancelLocate();
      assert.equal(service.store.locatingMessage, false);
      assert.equal(service.store.historyFocus, old1.id);
      releaseSlowLocate?.();
      assert.equal(await slowLocate3, false);
      assert.equal(service.store.historyFocus, old1.id);

      // 7. Answering an interaction exits historyFocus and bumps liveTailSnapRevision; pauseLive(false) clears focusedRuns.
      assert.equal(await service.locateMessage(old1.id), true);
      const snapBeforeAnswer = service.store.liveTailSnapRevision;
      await service.answer(
        { id: "int-live", runId: "run-live-2", status: "pending" } as never,
        { answers: [] } as never,
      );
      assert.equal(answeredCalls, 1);
      assert.equal(service.store.historyFocus, undefined);
      assert.equal(service.store.liveTailSnapRevision, snapBeforeAnswer + 1);
      assert.deepEqual(service.store.focusedRuns, []);
      assert.deepEqual(service.store.focusedInteractions, []);

      assert.equal(await service.locateMessage(old1.id), true);
      assert.equal(service.store.focusedRuns.length, 1);
      service.pauseLive(false);
      assert.equal(service.store.historyFocus, undefined);
      assert.deepEqual(service.store.focusedRuns, []);
    } finally {
      service.dispose();
    }
  });

  it("locates off-page and cached channel-reply, historical question, and request-card anchors", async () => {
    const thread = {
      id: "router-refs",
      origin: "router",
      status: "open",
      agentKey: "claude_code",
      createdAt: "2026-04-12T00:00:00Z",
      updatedAt: "2026-04-12T00:00:00Z",
    };
    const liveRef = {
      id: "ref-hash-live",
      threadId: thread.id,
      runId: "run-live",
      role: "system",
      kind: "reference",
      reference: { refKind: "router_reply", refId: "rep-live" },
      status: "completed",
      ordinal: "10",
    };
    const oldReplyRef = {
      id: "ref-hash-old",
      threadId: thread.id,
      runId: "run-old-reply",
      role: "system",
      kind: "reference",
      reference: { refKind: "router_reply", refId: "rep-old" },
      status: "completed",
      ordinal: "2",
    };
    const oldQuestionRef = {
      id: "ref-hash-q",
      threadId: thread.id,
      runId: "run-old-q",
      role: "system",
      kind: "reference",
      reference: { refKind: "router_reply", refId: "q-old" },
      status: "completed",
      ordinal: "3",
    };
    const oldCard = {
      id: "card-hash-old",
      threadId: thread.id,
      runId: "run-old-card",
      role: "system",
      kind: "request_card",
      requestCard: { cardKind: "connector", requestId: "req-old" },
      status: "completed",
      ordinal: "4",
    };
    const calls: Array<{ messageId: string; options: Record<string, unknown> }> = [];
    const service = new ThreadService({
      thread: async () => thread,
      snapshot: async () => ({
        thread,
        changeCursor: "10",
        runs: [{ run: { id: "run-live", state: "completed" } }],
        interactions: [],
        messages: [liveRef],
        hasMore: true,
        nextHistoryCursor: "older",
      }),
      queuedInputs: async () => ({ queuedInputs: [] }),
      changes: async () => ({ changes: [], afterCursor: "10", throughCursor: "10", hasMore: false }),
      messageContext: async (_id: string, messageId: string, _signal: AbortSignal, options: Record<string, unknown>) => {
        calls.push({ messageId, options });
        if (options.referenceKind === "router_reply" && messageId === "rep-old") {
          return {
            thread,
            changeCursor: "10",
            runs: [{ run: { id: "run-old-reply", state: "completed" } }],
            interactions: [],
            messages: [oldReplyRef],
            hasMore: false,
            nextHistoryCursor: "",
          };
        }
        if (options.referenceKind === "router_reply" && messageId === "q-old") {
          return {
            thread,
            changeCursor: "10",
            runs: [{ run: { id: "run-old-q", state: "completed" } }],
            interactions: [],
            messages: [oldQuestionRef],
            hasMore: false,
            nextHistoryCursor: "",
          };
        }
        if (options.requestCardKind === "connector" && messageId === "req-old") {
          return {
            thread,
            changeCursor: "10",
            runs: [{ run: { id: "run-old-card", state: "completed" } }],
            interactions: [],
            messages: [oldCard],
            hasMore: false,
            nextHistoryCursor: "",
          };
        }
        return { thread, changeCursor: "10", runs: [], interactions: [], messages: [], hasMore: false, nextHistoryCursor: "" };
      },
    } as never, thread as never, "client", () => undefined, () => undefined);
    try {
      await service.refresh();
      // In-window router_reply reference reveals without a network round-trip.
      assert.equal(await service.locateMessage("channel-reply:rep-live"), true);
      assert.equal(calls.length, 0);
      assert.equal(service.store.scrollTarget?.messageId, "channel-reply:rep-live");

      // Off-page channel-reply resolves via referenceKind=router_reply.
      assert.equal(await service.locateMessage("channel-reply:rep-old"), true);
      assert.deepEqual(calls[0], {
        messageId: "rep-old",
        options: { viewMode: "dialogue", around: true, referenceKind: "router_reply" },
      });
      assert.equal(service.store.historyFocus, "channel-reply:rep-old");

      // Off-page historical question resolves via referenceKind=router_reply.
      assert.equal(await service.locateMessage("question:q-old"), true);
      assert.deepEqual(calls[1], {
        messageId: "q-old",
        options: { viewMode: "dialogue", around: true, referenceKind: "router_reply" },
      });
      assert.equal(service.store.historyFocus, "question:q-old");

      // Off-page request card resolves via requestCardKind.
      assert.equal(await service.locateMessage("request-card:connector:req-old"), true);
      assert.deepEqual(calls[2], {
        messageId: "req-old",
        options: { viewMode: "dialogue", around: true, requestCardKind: "connector" },
      });
      assert.equal(service.store.historyFocus, "request-card:connector:req-old");
    } finally {
      service.dispose();
    }
  });

  it("maps NOT_FOUND without writing commandError in loadMessageContext and manages revealedMessageId lifecycle", async () => {
    const thread = {
      id: "t-reveal-lifecycle",
      title: "Reveal lifecycle",
      origin: "router",
      status: "open",
      agentKey: "claude-code",
      agentComputerId: "comp-1",
      workspaceComputerId: "comp-1",
      cwd: "/workspace",
      model: "",
      reasoningEffort: "",
      speed: "",
      modelSourceId: "",
      updatedAt: "2026-12-23T00:00:00Z",
    };
    const oldCommentary = {
      id: "m-commentary",
      threadId: thread.id,
      runId: "run-1",
      ordinal: "1",
      version: "1",
      role: "assistant",
      kind: "text",
      status: "completed",
      textBody: { text: "Checking files first." },
      semantics: { userVisibleAssistantResponse: false, memorySync: false },
      agentItem: { item: { assistantText: { text: "Checking files first.", phase: "ASSISTANT_PHASE_COMMENTARY", userVisibleResponse: false } } },
    };
    const liveReply = {
      id: "m-live",
      threadId: thread.id,
      runId: "run-2",
      ordinal: "2",
      version: "1",
      role: "assistant",
      kind: "text",
      status: "completed",
      textBody: { text: "Final answer." },
      semantics: { userVisibleAssistantResponse: true, memorySync: false },
    };
    const service = new ThreadService({
      thread: async () => thread,
      queuedInputs: async () => ({ queuedInputs: [] }),
      changes: async () => ({ changes: [], afterCursor: "2", throughCursor: "2", hasMore: false }),
      snapshot: async (_id: string, _cursor?: string, _signal?: AbortSignal, options?: { newerCursor?: string }) => ({
        thread,
        changeCursor: "2",
        runs: [{ run: { id: "run-2", state: "completed" } }],
        interactions: [],
        messages: [liveReply],
        hasMore: !options?.newerCursor,
        hasNewer: false,
        nextHistoryCursor: options?.newerCursor ? "" : "h-2",
        nextNewerCursor: "",
        windowStartOrdinal: "2",
        windowEndOrdinal: "2",
      }),
      messageContext: async (_id: string, messageId: string) => {
        if (messageId === "m-not-found") {
          throw new DokodServerError("not found", 200, "NOT_FOUND");
        }
        return {
          thread,
          changeCursor: "2",
          runs: [{ run: { id: "run-1", state: "completed" } }],
          interactions: [],
          messages: [oldCommentary],
          hasMore: false,
          hasNewer: true,
          nextHistoryCursor: "",
          nextNewerCursor: "n-1",
          windowStartOrdinal: "1",
          windowEndOrdinal: "1",
        };
      },
      submitInput: async () => ({ id: "in-1", runId: "run-3" }),
    } as never, thread as never, "client", () => undefined, () => undefined);
    try {
      await service.refresh();
      // loadMessageContext turns NOT_FOUND into "missing" without setting commandError.
      assert.equal(await service.loadMessageContext("m-not-found"), "missing");
      assert.equal(service.store.commandError, "");

      // locateMessage surfaces NOT_FOUND with the locate-specific message, not generic "Resource not found".
      assert.equal(await service.locateMessage("m-not-found"), false);
      assert.equal(service.store.commandError, "agent.conversation.locateMessageFailed");

      // Locating an off-page commentary item sets revealedMessageId and survives joinLive.
      assert.equal(await service.loadMessageContext("m-commentary"), "located");
      assert.equal(service.store.historyFocus, "m-commentary");
      assert.equal(service.store.revealedMessageId, "m-commentary");

      await service.newer();
      assert.equal(service.store.historyFocus, undefined, "joined live window");
      assert.equal(service.store.revealedMessageId, "m-commentary", "joinLive keeps the revealed message visible");

      // Explicit clear and returnToLatest clear revealedMessageId.
      service.clearRevealedMessage();
      assert.equal(service.store.revealedMessageId, undefined);

      service.revealMessage("m-commentary");
      assert.equal(service.store.revealedMessageId, "m-commentary");
      service.returnToConversation();
      assert.equal(service.store.revealedMessageId, undefined);
    } finally {
      service.dispose();
    }
  });
});
