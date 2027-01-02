import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DokodServerError } from "@dokod/sdk";
import type {
  ListMattersReply,
  MatterConversationReply,
  MatterDetail,
  MatterSummary,
  RealtimeHintSubscription,
} from "@dokod/sdk";
import type { AssistantMattersClient, MattersRealtimeSource } from "./matters-service.ts";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');} export function getDokodLocale(){return 'en';}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) return { url: I18N_STUB_URL, shortCircuit: true };
    if (/^\.{1,2}\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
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

const createClient = (() => assert.fail("connect creates it")) as never;
const { AssistantMattersController } = await import("./matters-controller.ts");
const { AssistantMattersService, createMattersState } = await import("./matters-service.ts");
const { HoverPrefetcher } = await import("../../../shared/hoverPrefetch.ts");

function makeSummary(overrides: Partial<MatterSummary> = {}): MatterSummary {
  return {
    id: overrides.id ?? "mat_1",
    title: overrides.title ?? "Test matter",
    pinned: overrides.pinned ?? false,
    archivedAt: overrides.archivedAt ?? "",
    lastActivityAt: overrides.lastActivityAt ?? "2026-12-30T10:00:00Z",
    createdAt: overrides.createdAt ?? "2026-12-30T09:00:00Z",
    section: overrides.section ?? "recent",
    hasRunningTask: overrides.hasRunningTask ?? false,
    hasWaitingInput: overrides.hasWaitingInput ?? false,
    hasUnreadDone: overrides.hasUnreadDone ?? false,
    taskCount: overrides.taskCount ?? 0,
    runningTaskCount: overrides.runningTaskCount ?? 0,
    latestPreview: overrides.latestPreview ?? "Latest preview",
    latestPreviewFromAssistant: overrides.latestPreviewFromAssistant ?? false,
    latestAssistantReply: overrides.latestAssistantReply ?? "",
    ...(overrides.latestMessageLocation !== undefined
      ? { latestMessageLocation: overrides.latestMessageLocation }
      : {}),
    taskThreadIds: overrides.taskThreadIds ?? [],
    previewTasks: overrides.previewTasks ?? [],
    taskTakeovers: overrides.taskTakeovers ?? [],
    pullRequests: overrides.pullRequests ?? [],
  };
}

type HintName = Parameters<MattersRealtimeSource["onRealtimeHint"]>[0];

function makeRealtime() {
  const handlers = new Map<string, RealtimeHintSubscription<never>>();
  const realtime: MattersRealtimeSource = {
    onRealtimeHint(name, subscription) {
      handlers.set(name, subscription as unknown as RealtimeHintSubscription<never>);
      return () => handlers.delete(name);
    },
  };
  const push = (name: HintName, payload: object) => handlers.get(name)?.apply(payload as never);
  return { realtime, push, handlers };
}

function makeRun(id: string, body: string, runs = [id]): MatterConversationReply["segments"][number] {
  return {
    routerConversationId: "rc_main",
    isCurrentMain: true,
    messages: runs.map((runId) => ({ id: `m-${runId}`, runId, role: "assistant", kind: "text", body }) as never),
    runs: runs.map((runId) => ({ run: { id: runId } }) as never),
    interactions: [],
    context: { replies: [], handoffs: [], runLinks: [], handoffsUnavailable: false, guestConversations: [] },
  };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("AssistantMattersService", () => {
  it("has no controller until the panel opens it, then keeps one on the shared state", () => {
    const { realtime, handlers } = makeRealtime();
    const api = {
      get: () => new Promise(() => {}),
      conversation: () => new Promise(() => {}),
    } as unknown as AssistantMattersClient;
    const service = new AssistantMattersService(() => api, realtime);
    service.exitMatter();
    service.deactivate();
    assert.equal(service.controller, null);
    assert.equal(handlers.size, 0);

    const controller = service.open(AssistantMattersController, createClient);
    assert.equal(service.open(AssistantMattersController, createClient), controller);
    controller.selectMatter("mat_1");
    assert.equal(service.store.selectedMatterId, "mat_1");
    service.exitMatter();
    assert.equal(service.store.selectedMatterId, "");

    service.dispose();
    assert.equal(handlers.size, 0);
  });
});

describe("AssistantMattersController", () => {
  it("loads active and recent lists, selects a matter, and coalesces realtime hints", async () => {
    let listCalls = 0;
    let releaseFirstRefresh: (() => void) | null = null;
    const firstRefreshGate = new Promise<void>((resolve) => {
      releaseFirstRefresh = resolve;
    });

    const summary = makeSummary({ id: "mat_a", title: "Alpha", section: "active", hasRunningTask: true });
    const detail: MatterDetail = {
      matter: summary,
      milestones: [],
      tasks: [],
    };
    const slice: MatterConversationReply = {
      matterId: "mat_a",
      currentRouterConversationId: "rc_main",
      segments: [],
      nextCursor: "",
    };

    const api: AssistantMattersClient = {
      async list(options): Promise<ListMattersReply> {
        listCalls += 1;
        if (listCalls <= 2) {
          await firstRefreshGate;
        }
        if (options.section === "active") {
          return { matters: [summary], nextCursor: "", activeCount: 1, recentCount: 0 };
        }
        return { matters: [], nextCursor: "", activeCount: 1, recentCount: 0 };
      },
      async get() {
        return detail;
      },
      async conversation() {
        return slice;
      },
      async update(_id, input) {
        return makeSummary({ ...summary, title: input.title ?? summary.title, pinned: input.pinned ?? summary.pinned });
      },
      async merge() {
        return summary;
      },
      async remove() {},
    };

    const { realtime, push } = makeRealtime();

    const svc = new AssistantMattersController(createMattersState(), api, realtime, undefined, 0);
    svc.activate();
    // Hint arrives while initial refresh is in flight; should coalesce into one follow-up refresh.
    push("dokod.assistant.matter.changed", { matterId: "mat_a" });
    releaseFirstRefresh!();

    // Let initial refresh + coalesced follow-up settle.
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(svc.store.loaded, true);
    assert.equal(svc.store.active.length, 1);
    assert.equal(listCalls, 4, "initial active+recent plus one coalesced follow-up");


    // Select and rename.
    svc.selectMatter("mat_a");
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(svc.store.selectedMatterId, "mat_a");
    assert.equal(svc.store.detailById["mat_a"]?.matter.title, "Alpha");

    const renamed = await svc.rename("mat_a", "Alpha Renamed");
    assert.equal(renamed, true);
    assert.equal(svc.store.detailById["mat_a"]?.matter.title, "Alpha Renamed");

    svc.exitMatter();
    assert.equal(svc.store.selectedMatterId, "");
    svc.dispose();
  });

  it("debounces rapid realtime hints, preserves loaded recent page count, and paginates older slice segments", async () => {
    const requestedPageSizes: number[] = [];
    const conversationCursors: (string | undefined)[] = [];
    const recentItems = Array.from({ length: 40 }, (_, i) =>
      makeSummary({ id: `mat_r_${i}`, title: `Recent ${i}`, section: "recent" }),
    );
    const emptyCtx = {
      replies: [],
      handoffs: [],
      runLinks: [],
      handoffsUnavailable: false,
      guestConversations: [],
    };

    const api: AssistantMattersClient = {
      async list(options): Promise<ListMattersReply> {
        if (options.section === "active") {
          return { matters: [], nextCursor: "", activeCount: 0, recentCount: recentItems.length };
        }
        requestedPageSizes.push(options.pageSize ?? 0);
        if (options.cursor === "page-2") {
          return {
            matters: recentItems.slice(30),
            nextCursor: "",
            activeCount: 0,
            recentCount: recentItems.length,
          };
        }
        const limit = options.pageSize ?? 30;
        return {
          matters: recentItems.slice(0, limit),
          nextCursor: limit < recentItems.length ? "page-2" : "",
          activeCount: 0,
          recentCount: recentItems.length,
        };
      },
      async get(id) {
        return { matter: makeSummary({ id }), milestones: [], tasks: [] };
      },
      async conversation(id, options) {
        conversationCursors.push(options?.cursor);
        if (options?.cursor === "cur-older") {
          return {
            matterId: id,
            currentRouterConversationId: "rc_main",
            segments: [
              {
                routerConversationId: "rc_old",
                isCurrentMain: false,
                messages: [{ id: "m-old", role: "user", kind: "text", ordinal: "1" } as never],
                runs: [],
                interactions: [],
                context: emptyCtx,
              },
            ],
            nextCursor: "",
          };
        }
        return {
          matterId: id,
          currentRouterConversationId: "rc_main",
          segments: [
            {
              routerConversationId: "rc_main",
              isCurrentMain: true,
              messages: [{ id: "m-new", role: "user", kind: "text", ordinal: "10" } as never],
              runs: [],
              interactions: [],
              context: emptyCtx,
            },
          ],
          nextCursor: "cur-older",
        };
      },
      async update() {
        return makeSummary();
      },
      async merge() {
        return makeSummary();
      },
      async remove() {},
    };

    const { realtime, push } = makeRealtime();

    const svc = new AssistantMattersController(createMattersState(), api, realtime, undefined, 25);
    svc.activate();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(svc.store.recent.length, 30);

    // Load page 2 so 40 items are loaded.
    await svc.loadMoreRecent();
    assert.equal(svc.store.recent.length, 40);

    // Burst 5 realtime hints within the debounce window -> triggers only 1 refresh, preserving 40 items.
    const callsBeforeBurst = requestedPageSizes.length;
    for (let i = 0; i < 5; i += 1) {
      push("dokod.assistant.matter.changed", { matterId: "mat_a" });
    }
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(requestedPageSizes.length - callsBeforeBurst, 1);
    assert.equal(requestedPageSizes.at(-1), 40);
    assert.equal(svc.store.recent.length, 40);

    // Load older slice page and verify historical segment prepends cleanly.
    svc.selectMatter("mat_r_0");
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(svc.store.sliceById["mat_r_0"]?.nextCursor, "cur-older");
    await svc.loadMoreSlice("mat_r_0");
    assert.deepEqual(conversationCursors, [undefined, "cur-older"]);
    const mergedSlice = svc.store.sliceById["mat_r_0"];
    assert.equal(mergedSlice?.nextCursor, "");
    assert.equal(mergedSlice?.segments.length, 2);
    assert.equal(mergedSlice?.segments[0]?.routerConversationId, "rc_old");
    assert.equal(mergedSlice?.segments[1]?.routerConversationId, "rc_main");

    svc.dispose();
  });

  it("keeps a list that was paged past one full page when it is read again", async () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 30) - minute * 60_000).toISOString();
    let rows = Array.from({ length: 200 }, (_, i) => makeSummary({ id: `m${i}`, lastActivityAt: at(i) }));
    const api = {
      async list(options): Promise<ListMattersReply> {
        const counts = { activeCount: 0, recentCount: rows.length };
        if (options.section === "active") return { matters: [], nextCursor: "", ...counts };
        const from = options.cursor ? rows.findIndex((m) => m.id === options.cursor) + 1 : 0;
        const matters = rows.slice(from, from + (options.pageSize ?? 30));
        const more = from + matters.length < rows.length;
        return { matters, nextCursor: more ? (matters.at(-1)?.id ?? "") : "", ...counts };
      },
      async remove(id: string) {
        rows = rows.filter((m) => m.id !== id);
      },
    } as AssistantMattersClient;
    const svc = new AssistantMattersController(createMattersState(), api);
    const ids = () => svc.store.recent.map((m) => m.id);
    await svc.refresh();
    for (let i = 0; i < 4; i += 1) await svc.loadMoreRecent();
    assert.equal(svc.store.recent.length, 150);

    // One new Matter arrives, and another device archives m5.
    rows = [makeSummary({ id: "new", lastActivityAt: at(-1) }), ...rows.filter((m) => m.id !== "m5")];
    await svc.refresh();
    assert.deepEqual(ids(), rows.slice(0, 150).map((m) => m.id));

    await svc.deleteMatter("m140");
    assert.ok(!ids().includes("m140"));

    while (svc.store.nextRecentCursor) await svc.loadMoreRecent();
    assert.deepEqual(ids(), rows.map((m) => m.id));
    svc.dispose();
  });

  it("refreshes for its own Tasks and for questions, once per visible change", async () => {
    let refreshes = 0;
    const summary = makeSummary({ id: "mat_a", section: "active", taskThreadIds: ["task_a"] });
    const unexpected = async (): Promise<never> => assert.fail("unexpected request");
    const api: AssistantMattersClient = {
      async list(options) {
        if (options.section === "active") refreshes += 1;
        return {
          matters: options.section === "active" ? [summary] : [],
          nextCursor: "", activeCount: 1, recentCount: 0,
        };
      },
      get: unexpected, conversation: unexpected, update: unexpected, merge: unexpected, remove: unexpected,
    };
    const { realtime, push, handlers } = makeRealtime();
    const svc = new AssistantMattersController(createMattersState(), api, realtime, undefined, 0);
    svc.activate();
    await wait(5);
    const count = async (name: HintName, payload: object) => {
      const before = refreshes;
      push(name, payload);
      await wait(5);
      return refreshes - before;
    };
    const working = { threadId: "task_a", progress: { state: "working" } };
    assert.equal(await count("dokod.thread.changed", { ...working, threadId: "task_other" }), 0);
    assert.equal(await count("dokod.thread.changed", { ...working, version: "1" }), 1);
    assert.equal(await count("dokod.thread.changed", { ...working, version: "2" }), 0);
    assert.equal(await count("dokod.thread.changed", { threadId: "task_a", progress: { state: "finished" } }), 1);
    assert.equal(await count("dokod.task.pull_requests.changed", { threadId: "task_other" }), 0);
    assert.equal(await count("dokod.task.pull_requests.changed", { threadId: "task_a" }), 1);
    assert.equal(await count("dokod.router.state.changed", { resource: "pending_items" }), 1);
    assert.equal(await count("dokod.router.state.changed", { resource: "bindings" }), 0);
    svc.dispose();
    assert.equal(handlers.size, 0);
  });

  it("reads the open Matter again only for its own Tasks", async () => {
    const reads: string[] = [];
    const list = [
      makeSummary({ id: "mat_a", taskThreadIds: ["task_a"] }),
      makeSummary({ id: "mat_b", taskThreadIds: ["task_b"] }),
    ];
    const api = {
      async list(options) {
        reads.push(`list ${options.section}`);
        return { matters: options.section === "recent" ? list : [], nextCursor: "", activeCount: 0, recentCount: 2 };
      },
      async get(id) {
        reads.push(`get ${id}`);
        return { matter: list[0]!, milestones: [], tasks: [{ id: "task_a" } as never] };
      },
      async conversation(id) {
        return { matterId: id, currentRouterConversationId: "rc_main", segments: [], nextCursor: "" };
      },
    } as AssistantMattersClient;
    const { realtime, push } = makeRealtime();
    const svc = new AssistantMattersController(createMattersState(), api, realtime, undefined, 0);
    svc.activate();
    await wait(5);
    svc.selectMatter("mat_a");
    await wait(5);
    const after = async (threadId: string, progress: object) => {
      reads.length = 0;
      push("dokod.thread.changed", { threadId, progress });
      await wait(5);
      return [...reads];
    };
    const step = (completedSteps: number) => ({ state: "working", todoProgress: { completedSteps, totalSteps: 3 } });
    const lists = ["list active", "list recent"];
    assert.deepEqual(await after("task_b", step(1)), lists);
    assert.deepEqual(await after("task_b", step(2)), [], "its row does not show to-do steps");
    assert.deepEqual(await after("task_b", { ...step(2), runId: "run_2" }), lists, "a later Run");
    assert.deepEqual(await after("task_a", step(1)), [...lists, "get mat_a"]);
    assert.deepEqual(await after("task_a", step(2)), [...lists, "get mat_a"]);
    svc.dispose();
  });

  it("keeps the draft of a Matter that is left, merged, or gone", async () => {
    const calls: string[] = [];
    const drafts = {
      leave: () => void calls.push("leave"),
      move: (from: string, to: string) => void calls.push(`${from} -> ${to || "main"}`),
    };
    const api = {
      list: async () => ({ matters: [], nextCursor: "", activeCount: 0, recentCount: 0 }),
      async get(id) {
        if (id === "mat_gone") throw new DokodServerError("no such matter", 200, "NOT_FOUND");
        if (id === "mat_merged") return { matter: makeSummary({ id: "mat_c" }), milestones: [], tasks: [] };
        return { matter: makeSummary({ id }), milestones: [], tasks: [] };
      },
      async conversation(id) {
        return { matterId: id, currentRouterConversationId: "rc_main", segments: [], nextCursor: "" };
      },
      merge: async (id) => makeSummary({ id }),
      async remove() {},
    } as AssistantMattersClient;
    const svc = new AssistantMattersController(createMattersState(), api, undefined, drafts);
    const during = async (act: () => unknown) => {
      calls.length = 0;
      await act();
      await wait(5);
      return [...calls];
    };
    svc.selectMatter("mat_a");
    assert.deepEqual(await during(() => svc.exitMatter()), ["leave"]);

    svc.selectMatter("mat_a");
    assert.deepEqual(await during(() => svc.merge("mat_b", "mat_a")), ["mat_a -> mat_b"]);
    assert.equal(svc.store.selectedMatterId, "mat_b");
    assert.deepEqual(await during(() => svc.deleteMatter("mat_b")), ["mat_b -> main", "leave"]);

    // Merged on another device.
    assert.deepEqual(await during(() => svc.selectMatter("mat_merged")), ["mat_merged -> mat_c"]);
    assert.equal(svc.store.selectedMatterId, "mat_c");
    assert.equal(svc.store.detailById.mat_c?.matter.id, "mat_c");

    assert.deepEqual(await during(() => svc.selectMatter("mat_gone")), ["mat_gone -> main", "leave"]);
    assert.equal(svc.store.selectedMatterId, "");
    svc.dispose();
  });

  it("stops a Matter's Tasks before it archives, and archives nothing when they do not stop", async () => {
    const matter = makeSummary({ id: "mat_1", section: "active", hasRunningTask: true });
    const calls: string[] = [];
    const api = {
      list: async () => ({ matters: [], nextCursor: "", activeCount: 0, recentCount: 0 }),
      get: async () => ({ matter, milestones: [], tasks: [{ id: "task_1" }] }),
      update: async () => {
        calls.push("archive");
        return { ...matter, archivedAt: "2026-12-30T10:00:00Z" };
      },
    } as unknown as AssistantMattersClient;
    const controller = new AssistantMattersController(createMattersState(), api);
    const stop = (stopped: boolean) => async (tasks: MatterDetail["tasks"]) => {
      calls.push(`stop ${tasks.map((task) => task.id).join()}`);
      return stopped;
    };

    assert.equal(await controller.setArchived("mat_1", true, stop(false)), false);
    assert.deepEqual(calls, ["stop task_1"]);
    assert.equal(await controller.setArchived("mat_1", true, stop(true)), true);
    assert.deepEqual(calls, ["stop task_1", "stop task_1", "archive"]);
    assert.deepEqual((await controller.readAllTasks("mat_1"))?.map((task) => task.id), ["task_1"]);
    controller.dispose();
  });

  it("stops nothing when the Matter was merged into another one meanwhile", async () => {
    const calls: string[] = [];
    const api = {
      list: async () => ({ matters: [], nextCursor: "", activeCount: 0, recentCount: 0 }),
      get: async () => ({ matter: makeSummary({ id: "mat_target" }), milestones: [], tasks: [{ id: "task_target" }] }),
      update: async () => {
        calls.push("archive");
        return makeSummary({ id: "mat_target" });
      },
    } as unknown as AssistantMattersClient;
    const controller = new AssistantMattersController(createMattersState(), api);
    const archived = await controller.setArchived("mat_1", true, async () => {
      calls.push("stop");
      return true;
    });
    assert.equal(archived, false);
    assert.equal(await controller.readAllTasks("mat_1"), null);
    assert.deepEqual(calls, []);
    controller.dispose();
  });

  it("keeps loaded older messages when the newest page is read again", async () => {
    const newestPages = [
      { segments: [makeRun("run_3", "typing")], nextCursor: "before-3" },
      { segments: [makeRun("", "done", ["run_3", "run_4"])], nextCursor: "before-3" },
      { segments: [makeRun("run_9", "much later")], nextCursor: "before-9" },
    ];
    let page = 0;
    const api: AssistantMattersClient = {
      async list() {
        return { matters: [], nextCursor: "", activeCount: 0, recentCount: 0 };
      },
      async get(id) {
        return { matter: makeSummary({ id }), milestones: [], tasks: [] };
      },
      async conversation(id, options) {
        const reply = options?.cursor
          ? { segments: [makeRun("run_2", "older")], nextCursor: "before-2" }
          : newestPages[page++]!;
        return { matterId: id, currentRouterConversationId: "rc_main", ...reply };
      },
      update: async () => makeSummary(),
      merge: async () => makeSummary(),
      async remove() {},
    };
    const svc = new AssistantMattersController(createMattersState(), api, undefined, undefined, 0);
    const shown = () => {
      const slice = svc.store.sliceById["mat_a"];
      const messages = slice?.segments.flatMap((seg) => seg.messages as readonly { runId: string; body: unknown }[]);
      return { lines: messages?.map((m) => `${m.runId} ${String(m.body)}`), nextCursor: slice?.nextCursor };
    };
    svc.selectMatter("mat_a");
    await wait(5);
    await svc.loadMoreSlice("mat_a");
    assert.deepEqual(shown(), { lines: ["run_2 older", "run_3 typing"], nextCursor: "before-2" });

    await svc.refresh();
    assert.deepEqual(shown(), { lines: ["run_2 older", "run_3 done", "run_4 done"], nextCursor: "before-2" });

    // Nothing in the new page was loaded before, so messages may be missing in between.
    await svc.refresh();
    assert.deepEqual(shown(), { lines: ["run_9 much later"], nextCursor: "before-9" });
    svc.dispose();
  });

  it("resolves latest message target synchronously from loaded summary or cached slice", () => {
    const state = createMattersState();
    state.recent = [
      makeSummary({
        id: "mat_loc",
        latestMessageLocation: {
          routerConversationId: "rc_main",
          replyId: "rep_1",
          replyKind: "question",
          routerRunId: "run_1",
        },
      }),
      makeSummary({ id: "mat_slice" }),
      makeSummary({ id: "mat_empty" }),
    ];
    state.sliceById = {
      mat_slice: {
        matterId: "mat_slice",
        segments: [
          {
            routerConversationId: "rc_main",
            isCurrentMain: true,
            messages: [
              {
                id: "msg_user",
                runId: "run_2",
                role: "user",
                kind: "text",
                textBody: { text: "check" },
              } as never,
            ],
            runs: [],
            interactions: [],
            context: { replies: [], handoffs: [], runLinks: [], handoffsUnavailable: false, guestConversations: [] },
          },
        ],
        nextCursor: "",
      },
    };
    const api = {} as AssistantMattersClient;
    const svc = new AssistantMattersController(state, api);
    assert.deepEqual(svc.resolveLoadedLatestMessageTarget("mat_loc"), {
      routerConversationId: "rc_main",
      replyId: "rep_1",
      attachmentId: "question:rep_1",
      runId: "run_1",
    });
    assert.deepEqual(svc.resolveLoadedLatestMessageTarget("mat_slice"), {
      routerConversationId: "rc_main",
      runId: "run_2",
      messageId: "msg_user",
    });
    assert.equal(svc.resolveLoadedLatestMessageTarget("mat_empty"), null);
    svc.dispose();
  });

  it("reuses in-flight prefetch on selectMatter, adopts fresh cache, and guards merged/failed prefetch", async () => {
    let getCalls = 0;
    let convCalls = 0;
    let lastConvQuery: Record<string, unknown> | undefined;
    let releasePrefetch!: () => void;
    const prefetchGate = new Promise<void>((resolve) => {
      releasePrefetch = resolve;
    });

    const api: AssistantMattersClient = {
      list: async () => ({ matters: [], nextCursor: "", activeCount: 0, recentCount: 0 }),
      get: async (id) => {
        getCalls++;
        if (id === "mat_merged") {
          return { matter: makeSummary({ id: "mat_target" }), milestones: [], tasks: [] };
        }
        if (id === "mat_fail") {
          throw new Error("boom");
        }
        await prefetchGate;
        return { matter: makeSummary({ id }), milestones: [], tasks: [] };
      },
      conversation: async (id, query) => {
        convCalls++;
        lastConvQuery = query as Record<string, unknown>;
        if (id === "mat_fail") throw new Error("boom");
        await prefetchGate;
        return { matterId: id, segments: [makeRun("run_1", "hello")], nextCursor: "" };
      },
      update: async () => makeSummary(),
      merge: async () => makeSummary(),
      remove: async () => {},
    };

    const state = createMattersState();
    const svc = new AssistantMattersController(state, api);

    // Prefetch mat_1 and click while still in-flight -> must reuse exact same promises (1 get, 1 conv).
    svc.prefetchMatter("mat_1");
    assert.equal(getCalls, 1);
    assert.equal(convCalls, 1);
    assert.deepEqual(lastConvQuery, { pageSize: 20, maxBodyBytes: 2048 });

    svc.selectMatter("mat_1");
    assert.equal(getCalls, 1);
    assert.equal(convCalls, 1);

    releasePrefetch();
    await wait(15);
    assert.equal(state.detailById.mat_1?.matter.id, "mat_1");
    assert.equal(state.sliceById.mat_1?.segments.length, 1);

    // Re-selecting within ADOPT_FRESH_MS adopts immediately with 0 extra network calls.
    svc.exitMatter();
    svc.selectMatter("mat_1");
    assert.equal(getCalls, 1);
    assert.equal(convCalls, 1);

    // Prefetching a merged matter must not cache under the stale source ID.
    svc.prefetchMatter("mat_merged");
    await wait(15);
    assert.equal(state.detailById.mat_merged, undefined);

    // Prefetching a failing matter must swallow errors without touching open Matter state.
    svc.prefetchMatter("mat_fail");
    await wait(15);
    assert.equal(state.detailError, "");
    assert.equal(state.sliceError, "");
    assert.equal(state.selectedMatterId, "mat_1");

    svc.dispose();
  });

  it("reads a Matter again when it changed while the prefetch it opened with was on its way", async () => {
    let gets = 0;
    let version = "old";
    let releaseFirst!: () => void;
    const first = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const row = makeSummary({ id: "mat_a", taskThreadIds: ["task_a"] });
    const api = {
      list: async ({ section }: { section: string }) => ({
        matters: section === "recent" ? [row] : [],
        nextCursor: "",
        activeCount: 0,
        recentCount: 1,
      }),
      get: async () => {
        gets++;
        const read = version;
        if (gets === 1) await first;
        return { matter: { ...row, latestPreview: read }, milestones: [], tasks: [] };
      },
      conversation: async (id: string) => ({ matterId: id, segments: [makeRun("run_1", "x")], nextCursor: "" }),
    } as unknown as AssistantMattersClient;
    const { realtime, push } = makeRealtime();
    const state = createMattersState();
    const svc = new AssistantMattersController(state, api, realtime, undefined, 0);
    svc.activate();
    await wait(5);

    svc.prefetchMatter("mat_a");
    version = "new";
    // Known only from its row: the Matter has no detail yet.
    push("dokod.thread.changed", { threadId: "task_a", progress: { state: "working" } });
    await wait(5);
    svc.selectMatter("mat_a");
    releaseFirst();
    await wait(15);
    assert.equal(gets, 2);
    assert.equal(state.detailById.mat_a?.matter.latestPreview, "new");
    svc.dispose();
  });

  it("keeps the newer read when an older prefetch comes back after it", async () => {
    let gets = 0;
    let releaseFirst!: () => void;
    const first = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const api = {
      list: async () => ({ matters: [], nextCursor: "", activeCount: 0, recentCount: 0 }),
      get: async (id: string) => {
        const read = ++gets;
        if (read === 1) await first;
        return { matter: makeSummary({ id, latestPreview: `read ${read}` }), milestones: [], tasks: [] };
      },
      conversation: async (id: string) => ({ matterId: id, segments: [], nextCursor: "" }),
    } as unknown as AssistantMattersClient;
    const state = createMattersState();
    const svc = new AssistantMattersController(state, api, undefined, undefined, 0);
    svc.prefetchMatter("mat_a");
    svc.selectMatter("mat_a");
    await svc.refresh();
    assert.equal(state.detailById.mat_a?.matter.latestPreview, "read 2");
    releaseFirst();
    await wait(5);
    assert.equal(state.detailById.mat_a?.matter.latestPreview, "read 2");
    svc.dispose();
  });

  it("shows a Matter as loading while only its conversation is cached", async () => {
    const api = {
      list: async () => ({ matters: [], nextCursor: "", activeCount: 0, recentCount: 0 }),
      get: () => new Promise(() => {}),
      conversation: async (id: string) => ({ matterId: id, segments: [], nextCursor: "" }),
    } as unknown as AssistantMattersClient;
    const state = createMattersState();
    const svc = new AssistantMattersController(state, api);
    svc.prefetchMatter("mat_a");
    await wait(5);
    svc.selectMatter("mat_a");
    assert.equal(state.detailLoading, true);
    assert.equal(state.sliceLoading, false);
    svc.dispose();
  });

  it("does not keep a late prefetch of a Matter that turned out to be gone or merged", async () => {
    for (const outcome of ["gone", "merged"]) {
      let arriveSlice!: () => void;
      const api = {
        list: async () => ({ matters: [], nextCursor: "", activeCount: 0, recentCount: 0 }),
        get: async (id: string) => {
          if (id === "mat_a" && outcome === "gone") {
            throw new DokodServerError("gone", 200, "NOT_FOUND");
          }
          return { matter: makeSummary({ id: "mat_b" }), milestones: [], tasks: [] };
        },
        conversation: (id: string) =>
          new Promise((resolve) => {
            const arrive = () => resolve({ matterId: id, segments: [], nextCursor: "" });
            if (id === "mat_a") arriveSlice = arrive;
            else arrive();
          }),
      } as unknown as AssistantMattersClient;
      const state = createMattersState();
      const svc = new AssistantMattersController(state, api);
      svc.prefetchMatter("mat_a");
      svc.selectMatter("mat_a");
      await wait(5);
      assert.equal(state.selectedMatterId, outcome === "gone" ? "" : "mat_b");
      arriveSlice();
      await wait(5);
      assert.equal(state.sliceById.mat_a, undefined);
      svc.dispose();
    }
  });

  it("waits for an older page already loading before it gives up on a milestone", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let olderReads = 0;
    const page = (run: string) => ({
      ...makeRun(run, ""),
      messages: [{ id: `u_${run}`, role: "user", kind: "text", runId: run } as never],
    });
    const api = {
      list: async () => ({ matters: [], nextCursor: "", activeCount: 0, recentCount: 0 }),
      get: async (id: string) => ({ matter: makeSummary({ id }), milestones: [], tasks: [] }),
      conversation: async (id: string, query?: { cursor?: string }) => {
        if (!query?.cursor) return { matterId: id, segments: [page("run_new")], nextCursor: "older" };
        olderReads++;
        await gate;
        return { matterId: id, segments: [page("run_old")], nextCursor: "" };
      },
    } as unknown as AssistantMattersClient;
    const state = createMattersState();
    const svc = new AssistantMattersController(state, api);
    svc.selectMatter("mat_a");
    await wait(5);
    const scrolling = svc.loadMoreSlice("mat_a");
    const located = svc.locateMilestoneInSlice("mat_a", {
      id: "step",
      kind: "task_step",
      status: "complete",
      sourceRunId: "run_old",
    });
    assert.equal(state.loadingMoreSlice, true);
    release();
    await scrolling;
    assert.equal(await located, "located");
    assert.equal(olderReads, 1);
    assert.equal(state.loadingMoreSlice, false);
    svc.dispose();
  });

  it("reloads only open Matter detail and invalidates task files cache on dokod.thread.run.outputs.changed", async () => {
    let listCalls = 0;
    let getCalls = 0;
    let convCalls = 0;
    let fileReadCalls = 0;
    const { realtime, push } = makeRealtime();

    const api: AssistantMattersClient = {
      list: async () => {
        listCalls++;
        return { matters: [makeSummary({ id: "mat_1", taskThreadIds: ["task_1"] })], nextCursor: "", activeCount: 1, recentCount: 0 };
      },
      get: async (id) => {
        getCalls++;
        return {
          matter: makeSummary({ id, taskThreadIds: ["task_1"] }),
          milestones: [],
          tasks: [{ id: "task_1" } as never],
        };
      },
      conversation: async (id) => {
        convCalls++;
        return { matterId: id, segments: [makeRun("run_1", "hi")], nextCursor: "" };
      },
      update: async () => makeSummary(),
      merge: async () => makeSummary(),
      remove: async () => {},
    };

    const state = createMattersState();
    const svc = new AssistantMattersController(state, api, realtime, undefined, 0, async () => {
      fileReadCalls++;
      return [{ attachmentId: `att_${fileReadCalls}`, name: "report.pdf", mimeType: "application/pdf", sizeBytes: "100" }];
    });
    svc.activate();
    await wait(15);
    svc.selectMatter("mat_1");
    await wait(15);

    const listBefore = listCalls;
    const getBefore = getCalls;
    const convBefore = convCalls;

    const files1 = await svc.readTaskPublishedFiles("task_1");
    const files1Cached = await svc.readTaskPublishedFiles("task_1");
    assert.equal(fileReadCalls, 1);
    assert.equal(files1[0]?.attachmentId, files1Cached[0]?.attachmentId);

    push("dokod.thread.run.outputs.changed", { threadId: "task_1", runId: "r_1" });
    await wait(15);

    assert.equal(listCalls, listBefore, "outputs.changed must not refresh active/recent lists");
    assert.equal(convCalls, convBefore, "outputs.changed must not reload conversation slice");
    assert.equal(getCalls, getBefore + 1, "outputs.changed must reload open Matter detail");

    const files2 = await svc.readTaskPublishedFiles("task_1");
    assert.equal(fileReadCalls, 2);
    assert.equal(files2[0]?.attachmentId, "att_2");
    svc.dispose();
  });

  it("evicts unselected prefetched Matters past the LRU cap of 10", async () => {
    const api: AssistantMattersClient = {
      list: async () => ({ matters: [], nextCursor: "", activeCount: 0, recentCount: 0 }),
      get: async (id) => ({ matter: makeSummary({ id }), milestones: [], tasks: [] }),
      conversation: async (id) => ({ matterId: id, segments: [makeRun("r_" + id, "ok")], nextCursor: "" }),
      update: async () => makeSummary(),
      merge: async () => makeSummary(),
      remove: async () => {},
    };
    const state = createMattersState();
    const svc = new AssistantMattersController(state, api);
    svc.selectMatter("mat_open");
    await wait(10);

    for (let i = 1; i <= 12; i++) {
      svc.prefetchMatter(`mat_${i}`);
      await wait(5);
    }

    assert.ok(state.detailById.mat_open, "currently open Matter must never be evicted");
    assert.equal(state.detailById.mat_1, undefined, "oldest unselected Matter should be evicted");
    assert.equal(state.detailById.mat_2, undefined, "second oldest unselected Matter should be evicted");
    assert.ok(state.detailById.mat_12, "newest prefetched Matter should be retained");
    assert.ok(Object.keys(state.detailById).length <= 11);
    assert.ok(Object.keys(state.sliceById).length <= 11);
    svc.dispose();
  });

  it("locates a milestone inside the open Matter slice and pages older history when needed", async () => {
    let pageCalls = 0;
    const api: AssistantMattersClient = {
      list: async () => ({ matters: [], nextCursor: "", activeCount: 0, recentCount: 0 }),
      get: async (id) => ({ matter: makeSummary({ id }), milestones: [], tasks: [] }),
      conversation: async (id, opts) => {
        pageCalls += 1;
        if (!opts?.cursor) {
          return {
            matterId: id,
            nextCursor: "cur_older",
            segments: [
              {
                routerConversationId: "rc_main",
                isCurrentMain: true,
                messages: [
                  {
                    id: "msg_new_u",
                    role: "user",
                    kind: "text",
                    runId: "rr_new",
                    input: { inputId: "inp_new", content: [{ text: "new" }] },
                    text: "new",
                  },
                ] as never,
                runs: [{ run: { id: "rr_new", state: "completed" } }] as never,
                interactions: [],
                context: {
                  replies: [],
                  handoffs: [],
                  runLinks: [],
                  guestConversations: [],
                  missingReferences: [],
                  handoffsUnavailable: false,
                  toolSettledRunIds: [],
                  dispatchReceiptRunIds: [],
                  suppressedNativeReplyRunIds: [],
                  focusedMatterByInputId: {},
                },
              },
            ],
          };
        }
        return {
          matterId: id,
          nextCursor: "",
          segments: [
            {
              routerConversationId: "rc_main",
              isCurrentMain: true,
              messages: [
                {
                  id: "msg_old_u",
                  role: "user",
                  kind: "text",
                  runId: "rr_old",
                  input: { inputId: "inp_old", content: [{ text: "old" }] },
                  text: "old",
                },
              ] as never,
              runs: [{ run: { id: "rr_old", state: "completed" } }] as never,
              interactions: [],
              context: {
                replies: [],
                handoffs: [],
                runLinks: [],
                guestConversations: [],
                missingReferences: [],
                handoffsUnavailable: false,
                toolSettledRunIds: [],
                dispatchReceiptRunIds: [],
                suppressedNativeReplyRunIds: [],
                focusedMatterByInputId: {},
              },
            },
          ],
        };
      },
      update: async () => makeSummary(),
      merge: async () => makeSummary(),
      remove: async () => {},
    };
    const state = createMattersState();
    const svc = new AssistantMattersController(state, api);
    svc.selectMatter("mat_loc");
    await wait(15);
    assert.equal(pageCalls, 1);

    // 1. Already loaded -> 0 extra requests.
    const r1 = await svc.locateMilestoneInSlice("mat_loc", {
      id: "step_new",
      kind: "task_step",
      status: "complete",
      sourceRunId: "rr_new",
    });
    assert.equal(r1, "located");
    assert.equal(pageCalls, 1);
    assert.equal(state.sliceLocateTarget?.matterId, "mat_loc");
    assert.equal(state.sliceLocateTarget?.messageId, "msg_new_u");

    // 2. On older page -> automatically loads older page and targets it.
    const r2 = await svc.locateMilestoneInSlice("mat_loc", {
      id: "step_old",
      kind: "task_step",
      status: "complete",
      sourceInputId: "inp_old",
    });
    assert.equal(r2, "located");
    assert.equal(pageCalls, 2);
    assert.equal(state.sliceLocateTarget?.messageId, "msg_old_u");

    // 3. Missing even after exhausting pages -> returns "missing".
    const r3 = await svc.locateMilestoneInSlice("mat_loc", {
      id: "step_none",
      kind: "task_step",
      status: "complete",
      sourceRunId: "rr_nonexistent",
    });
    assert.equal(r3, "missing");

    // 4. Exiting Matter clears sliceLocateTarget.
    svc.exitMatter();
    assert.equal(state.sliceLocateTarget, undefined);
    svc.dispose();
  });

  const sentMessage = (name: string) => ({
    id: `msg_${name}`,
    role: "user",
    kind: "text",
    runId: `rr_${name}`,
    input: { inputId: `inp_${name}`, content: [{ text: name }] },
    text: name,
  });
  const slicePage = (names: string[], nextCursor = "", matterId = "mat_1") =>
    ({
      matterId,
      nextCursor,
      segments: [
        {
          routerConversationId: "rc_1",
          isCurrentMain: true,
          messages: names.map(sentMessage),
          runs: names.map((name) => ({ run: { id: `rr_${name}`, state: "completed" } })),
          interactions: [],
          context: { replies: [], runLinks: names.map((name) => ({ routerRunId: `rr_${name}`, taskThreadId: "task_1" })) },
        },
      ],
    }) as unknown as MatterConversationReply;
  const step = (name: string) => ({
    id: `step_${name}`,
    kind: "task_step",
    taskThreadId: "task_1",
    sourceInputId: `inp_${name}`,
    sourceRunId: `rr_${name}`,
    taskRunIds: [`tr_${name}`],
  });
  const detailOf = (names: string[], matterId = "mat_1") =>
    ({ matter: makeSummary({ id: matterId }), milestones: names.map(step), tasks: [] }) as unknown as MatterDetail;
  /** A report of `name` by Task task_1, which other messages mention too. */
  const reportRow = (name: string) => ({
    messageId: `msg_${name}`,
    runId: `rr_${name}`,
    taskThreadId: "task_1",
    taskRunId: `tr_${name}`,
  });

  function openLocating(server: {
    detail: () => MatterDetail;
    page: (cursor?: string) => MatterConversationReply;
  }) {
    const cursors: string[] = [];
    const push = makeRealtime();
    const service = new AssistantMattersService(createClient, push.realtime);
    const ctrl = new AssistantMattersController(
      service.store as ReturnType<typeof createMattersState>,
      {
        list: async () => ({ matters: [], nextCursor: "", activeCount: 0, recentCount: 0 }),
        get: async () => server.detail(),
        conversation: async (_id: string, opts?: { cursor?: string }) => {
          cursors.push(opts?.cursor ?? "");
          return server.page(opts?.cursor);
        },
      } as unknown as AssistantMattersClient,
      push.realtime,
    );
    return { ctrl, state: service.store, cursors, push: push.push };
  }

  it("lands on a message and its step that arrived after the Matter was last read", async () => {
    let names = ["old"];
    const { ctrl, state, push } = openLocating({ detail: () => detailOf(names), page: () => slicePage(names) });
    ctrl.selectMatter("mat_1");
    await wait(10);
    ctrl.exitMatter();
    names = ["old", "new"];
    push("dokod.assistant.matter.changed", { matterId: "mat_1" });

    ctrl.selectMatter("mat_1", reportRow("new"));
    // The message to land on is known from the click; the cached step of the same Task is not it.
    assert.equal(state.sliceLocateTarget?.messageId, "msg_new");
    assert.equal(state.milestoneLocateTarget, undefined);
    await wait(10);
    assert.equal(state.sliceLocateTarget?.messageId, "msg_new");
    assert.equal(state.sliceLocateTarget?.missing, undefined);
    assert.equal(state.milestoneLocateTarget?.milestoneId, "step_new");
    ctrl.dispose();
  });

  it("reads older pages for the clicked message although the first page mentions its Task", async () => {
    const { ctrl, state, cursors } = openLocating({
      detail: () => detailOf(["old", "new"]),
      page: (cursor) => (cursor ? slicePage(["old"]) : slicePage(["new"], "older")),
    });
    ctrl.selectMatter("mat_1", reportRow("old"));
    await wait(10);
    assert.deepEqual(cursors, ["", "older"]);
    assert.equal(state.sliceLocateTarget?.messageId, "msg_old");
    assert.equal(state.sliceLocateTarget?.missing, undefined);
    assert.equal(state.milestoneLocateTarget?.milestoneId, "step_old");

    // Another click in the open Matter needs no read and lands again.
    const { revision } = state.sliceLocateTarget!;
    ctrl.selectMatter("mat_1", reportRow("new"));
    await wait(10);
    assert.equal(cursors.length, 2);
    assert.equal(state.sliceLocateTarget?.messageId, "msg_new");
    assert.ok(state.sliceLocateTarget!.revision > revision);
    ctrl.dispose();
  });

  it("reports a message that no page holds, once", async () => {
    const { ctrl, state } = openLocating({ detail: () => detailOf([]), page: () => slicePage(["old"]) });
    ctrl.selectMatter("mat_1", reportRow("gone"));
    await wait(10);
    assert.equal(state.sliceLocateTarget?.missing, true);
    assert.equal(state.milestoneLocateTarget, undefined);
    ctrl.missingMessageReported();
    assert.equal(state.sliceLocateTarget, undefined);
    ctrl.dispose();
  });

  it("follows a merged Matter with the clicked message, and forgets it on leaving", async () => {
    const { ctrl, state } = openLocating({
      detail: () => detailOf(["new"], "mat_2"),
      page: () => slicePage(["new"], "", "mat_2"),
    });
    ctrl.selectMatter("mat_1", reportRow("new"));
    await wait(10);
    assert.equal(state.selectedMatterId, "mat_2");
    assert.equal(state.sliceLocateTarget?.matterId, "mat_2");
    assert.equal(state.sliceLocateTarget?.messageId, "msg_new");
    assert.deepEqual({ ...state.milestoneLocateTarget }, { matterId: "mat_2", milestoneId: "step_new" });
    ctrl.exitMatter();
    assert.equal(state.sliceLocateTarget, undefined);
    assert.equal(state.milestoneLocateTarget, undefined);
    ctrl.dispose();
  });

  it("keeps the clicked message of a Matter asked for before the panel opened", () => {
    const service = new AssistantMattersService(() => ({}) as never);
    service.requestOpenMatter("mat_1", reportRow("new"));
    const opened: unknown[] = [];
    service.open(
      class {
        selectMatter(...args: unknown[]) {
          opened.push(args);
        }
      } as never,
      createClient,
    );
    assert.deepEqual(opened, [["mat_1", reportRow("new")]]);
  });

  it("commits detail and slice independently as each resolves instead of waiting for both", async () => {
    let releaseSlice!: () => void;
    const sliceGate = new Promise<void>((resolve) => {
      releaseSlice = resolve;
    });
    const api: AssistantMattersClient = {
      list: async () => ({ matters: [], nextCursor: "", activeCount: 0, recentCount: 0 }),
      get: async (id) => ({ matter: makeSummary({ id, title: "Fast Detail" }), milestones: [], tasks: [] }),
      conversation: async (id) => {
        await sliceGate;
        return { matterId: id, segments: [makeRun("r_slow", "slow")], nextCursor: "" };
      },
      update: async () => makeSummary(),
      merge: async () => makeSummary(),
      remove: async () => {},
    };
    const state = createMattersState();
    const svc = new AssistantMattersController(state, api);
    svc.selectMatter("mat_indep");
    await wait(10);

    // Detail must commit and stop loading even while slice is still in flight.
    assert.equal(state.detailById.mat_indep?.matter.title, "Fast Detail");
    assert.equal(state.detailLoading, false);
    assert.equal(state.sliceLoading, true);
    assert.equal(state.sliceById.mat_indep, undefined);

    releaseSlice();
    await wait(10);
    assert.equal(state.sliceLoading, false);
    assert.equal(state.sliceById.mat_indep?.segments.length, 1);
    svc.dispose();
  });

  it("says in the user's language why Matters could not be read", async () => {
    const refuse = async () => {
      throw new DokodServerError("matter store is down", 200, "UNAVAILABLE");
    };
    const api = { list: refuse, get: refuse, conversation: refuse } as unknown as AssistantMattersClient;
    const state = createMattersState();
    const svc = new AssistantMattersController(state, api);
    svc.activate();
    svc.selectMatter("mat_a");
    await wait(10);
    const unavailable = "common.requestErrors.unavailable";
    assert.deepEqual([state.error, state.detailError, state.sliceError], [unavailable, unavailable, unavailable]);
    svc.dispose();
  });

  it("scopes dokod.router.state.changed replies dirtying to Matters touching that Router", async () => {
    let getCallsA = 0;
    let getCallsB = 0;
    let convCallsA = 0;
    let convCallsB = 0;
    const api: AssistantMattersClient = {
      list: async () => ({ matters: [], nextCursor: "", activeCount: 0, recentCount: 0 }),
      get: async (id) => {
        if (id === "mat_a") getCallsA++;
        if (id === "mat_b") getCallsB++;
        return { matter: makeSummary({ id }), milestones: [], tasks: [] };
      },
      conversation: async (id) => {
        if (id === "mat_a") {
          convCallsA++;
          return {
            matterId: id,
            segments: [{ ...makeRun("r_a", "a"), routerConversationId: "rc_1" }],
            nextCursor: "",
          };
        }
        convCallsB++;
        return {
          matterId: id,
          segments: [{ ...makeRun("r_b", "b"), routerConversationId: "rc_2" }],
          nextCursor: "",
        };
      },
      update: async () => makeSummary(),
      merge: async () => makeSummary(),
      remove: async () => {},
    };
    const { realtime, push } = makeRealtime();
    const state = createMattersState();
    const svc = new AssistantMattersController(state, api, realtime, undefined, 0);
    svc.prefetchMatter("mat_a");
    svc.prefetchMatter("mat_b");
    await wait(15);
    assert.equal(getCallsA, 1);
    assert.equal(getCallsB, 1);

    // Reply on rc_1 should dirty mat_a only, leaving mat_b fresh.
    push("dokod.router.state.changed", { resource: "replies", routerConversationId: "rc_1" });
    await wait(5);

    svc.selectMatter("mat_b");
    assert.equal(getCallsB, 1, "unrelated Matter mat_b must stay fresh");
    assert.equal(convCallsB, 1);

    svc.selectMatter("mat_a");
    await wait(10);
    assert.equal(getCallsA, 2, "affected Matter mat_a must reload");
    assert.equal(convCallsA, 2);
    svc.dispose();
  });

  it("real prefetchMatter holds HoverPrefetcher concurrency slots until both requests settle", async () => {
    const started: string[] = [];
    const resolvers = new Map<string, Array<() => void>>();
    const hold = (id: string) =>
      new Promise<void>((resolve) => {
        const list = resolvers.get(id) ?? [];
        list.push(resolve);
        resolvers.set(id, list);
      });
    const api: AssistantMattersClient = {
      list: async () => ({ matters: [], nextCursor: "", activeCount: 0, recentCount: 0 }),
      get: async (id) => {
        started.push(`get:${id}`);
        await hold(id);
        return { matter: makeSummary({ id }), milestones: [], tasks: [] };
      },
      conversation: async (id) => {
        await hold(id);
        return { matterId: id, segments: [], nextCursor: "" };
      },
      update: async () => makeSummary(),
      merge: async () => makeSummary(),
      remove: async () => {},
    };
    const { realtime } = makeRealtime();
    const svc = new AssistantMattersController(createMattersState(), api, realtime, undefined, 0);
    const prefetcher = new HoverPrefetcher({
      delayMs: 10,
      maxConcurrent: 2,
      budgetMaxIntents: 10,
      shouldSkip: () => false,
    });

    prefetcher.schedule("matter:m1", () => svc.prefetchMatter("m1"));
    await wait(20);
    prefetcher.schedule("matter:m2", () => svc.prefetchMatter("m2"));
    await wait(20);
    // m1 and m2 are both still in flight -> concurrency cap 2 must drop m3.
    prefetcher.schedule("matter:m3", () => svc.prefetchMatter("m3"));
    await wait(20);
    assert.deepEqual(started, ["get:m1", "get:m2"]);

    // Settling m1 frees one slot so m3 can now fire.
    for (const r of resolvers.get("m1") ?? []) r();
    await wait(10);
    prefetcher.schedule("matter:m3", () => svc.prefetchMatter("m3"));
    await wait(20);
    assert.deepEqual(started, ["get:m1", "get:m2", "get:m3"]);

    for (const list of resolvers.values()) for (const r of list) r();
    prefetcher.dispose();
    svc.dispose();
  });

  it("readSelected adopts fresh prefetched detail without re-requesting while slice is still in flight", async () => {
    let getCalls = 0;
    let convCalls = 0;
    let releaseSlice!: () => void;
    const sliceGate = new Promise<void>((resolve) => {
      releaseSlice = resolve;
    });
    const api: AssistantMattersClient = {
      list: async () => ({ matters: [], nextCursor: "", activeCount: 0, recentCount: 0 }),
      get: async (id) => {
        getCalls += 1;
        return { matter: makeSummary({ id }), milestones: [], tasks: [] };
      },
      conversation: async (id) => {
        convCalls += 1;
        await sliceGate;
        return { matterId: id, segments: [makeRun("r_1", "hi")], nextCursor: "" };
      },
      update: async () => makeSummary(),
      merge: async () => makeSummary(),
      remove: async () => {},
    };
    const { realtime } = makeRealtime();
    const state = createMattersState();
    const svc = new AssistantMattersController(state, api, realtime, undefined, 0);

    // Prefetch starts both; detail settles fast while slice stays in flight.
    void svc.prefetchMatter("mat_half");
    await wait(10);
    assert.equal(getCalls, 1);
    assert.equal(convCalls, 1);
    assert.ok(state.detailById["mat_half"]);
    assert.equal(state.sliceById["mat_half"], undefined);

    // Clicking now must adopt the fresh detail and join the in-flight slice with 0 extra requests.
    svc.selectMatter("mat_half");
    assert.equal(getCalls, 1, "fresh detail must not be re-fetched");
    assert.equal(convCalls, 1, "in-flight slice must be reused");
    assert.equal(state.detailLoading, false);
    assert.equal(state.sliceLoading, true);

    releaseSlice();
    await wait(15);
    assert.equal(getCalls, 1);
    assert.equal(convCalls, 1);
    assert.equal(state.sliceLoading, false);
    assert.ok(state.sliceById["mat_half"]);
    svc.dispose();
  });

  it("holds back list refreshes while the page is hidden, and catches up once on return", async () => {
    let listCalls = 0;
    let release: (() => void) | undefined;
    let hold: Promise<void> | undefined;
    const api: AssistantMattersClient = {
      list: async () => {
        listCalls += 1;
        await hold;
        return { matters: [makeSummary({ id: "mat_1" })], nextCursor: "", activeCount: 1, recentCount: 0 };
      },
      get: async (id) => ({ matter: makeSummary({ id }), milestones: [], tasks: [] }),
      conversation: async (id) => ({ matterId: id, segments: [makeRun("r_1", "hi")], nextCursor: "" }),
      update: async () => makeSummary(),
      merge: async () => makeSummary(),
      remove: async () => {},
    };
    const { realtime, push } = makeRealtime();
    const state = createMattersState();
    const svc = new AssistantMattersController(state, api, realtime, undefined, 0);
    const reply = () => push("dokod.router.state.changed", { resource: "replies", routerConversationId: "rc_main" });

    svc.activate();
    await wait(10);
    assert.equal(listCalls, 2);
    svc.selectMatter("mat_1");
    await wait(10);

    svc.setPageVisible(false);
    reply();
    reply();
    await wait(10);
    assert.equal(listCalls, 2, "a hidden page must not refresh the lists");
    assert.equal(state.selectedMatterId, "mat_1");

    svc.setPageVisible(true);
    await wait(10);
    assert.equal(listCalls, 4);

    // A push during a refresh asks for another one, which waits when the page hides meanwhile.
    hold = new Promise((resolve) => { release = resolve; });
    reply();
    reply();
    assert.equal(listCalls, 6);
    svc.setPageVisible(false);
    release?.();
    await wait(10);
    assert.equal(listCalls, 6);
    svc.setPageVisible(true);
    await wait(10);
    assert.equal(listCalls, 8);
    svc.dispose();
  });

  it("reloads the open Matter on return when the page hides before a pending detail reload fires", async () => {
    let getCalls = 0;
    const api: AssistantMattersClient = {
      list: async () => ({
        matters: [makeSummary({ id: "mat_1", taskThreadIds: ["task_1"] })], nextCursor: "", activeCount: 1, recentCount: 0,
      }),
      get: async (id) => {
        getCalls += 1;
        return {
          matter: makeSummary({ id, taskThreadIds: ["task_1"] }), milestones: [], tasks: [{ id: "task_1" } as never],
        };
      },
      conversation: async (id) => ({ matterId: id, segments: [makeRun("r_1", "hi")], nextCursor: "" }),
      update: async () => makeSummary(),
      merge: async () => makeSummary(),
      remove: async () => {},
    };
    const { realtime, push } = makeRealtime();
    const svc = new AssistantMattersController(createMattersState(), api, realtime, undefined, 20);
    const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
    const page = { hidden: false };
    Object.defineProperty(globalThis, "document", { configurable: true, value: page });
    try {
      svc.activate();
      await wait(10);
      svc.selectMatter("mat_1");
      await wait(10);
      const before = getCalls;

      push("dokod.thread.run.outputs.changed", { threadId: "task_1", runId: "r_1" });
      page.hidden = true;
      svc.setPageVisible(false);
      await wait(40);
      assert.equal(getCalls, before, "a hidden page must not reload the detail");

      page.hidden = false;
      svc.setPageVisible(true);
      await wait(20);
      assert.equal(getCalls, before + 1, "the missed reload must run on return");
    } finally {
      svc.dispose();
      if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
      else Reflect.deleteProperty(globalThis, "document");
    }
  });
});
