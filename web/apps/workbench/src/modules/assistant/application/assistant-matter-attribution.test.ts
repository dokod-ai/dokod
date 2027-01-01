import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio/vanilla";
import { DokodServerError } from "@dokod/sdk";
import type {
  AssistantWorkSnapshot,
  MatterAttribution,
  MatterAttributionScope,
  RouterSummary,
} from "@dokod/sdk";
import type { ThreadService } from "../../agent/contract.ts";
import type { AssistantDraftController } from "../contract.ts";
import type { AssistantApiPort, AssistantHomePayload, ThreadFactory, ThreadResources } from "../ports/assistant.ts";
import type { RouterConversationsService } from "./router-conversations-service.ts";

const I18N_STUB_URL =
  "data:text/javascript,export function formatLocaleNumber(n){return String(n);} export function t(key){return key;} export function formatLocaleDateTime(v){return String(v);} export function getDokodLocale(){return 'en';}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast={error(){},info(){},warning(){},success(){}};";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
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

const { AssistantService } = await import("./assistant-service.ts");
const { HandoffListService } = await import("../../handoffs/application/handoffs-service.ts");

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function makeRouter(id: string): RouterSummary {
  return {
    routerConversationId: id,
    title: id,
    userTitleSet: false,
    computerId: "computer-1",
    agentKey: "codex",
    modelSourceId: "src-1",
    model: "gpt-5",
    status: "active",
    setupState: "ready",
    runningRunId: "",
    queuedInputs: 0,
    createdAt: "2026-12-30T08:00:00.000Z",
    updatedAt: "2026-12-30T08:00:00.000Z",
  };
}

function makeHarness(options: {
  readonly listSnapshot: (routerId: string, scope: { readonly runIds?: readonly string[]; readonly taskThreadIds?: readonly string[] }) => Promise<AssistantWorkSnapshot>;
  readonly resolveAttribution: (scope: MatterAttributionScope) => Promise<MatterAttribution>;
  readonly initialMessages?: readonly unknown[];
  readonly initialRuns?: readonly unknown[];
  readonly homeDelay?: () => Promise<void>;
  readonly resetMainRouter?: () => Promise<RouterSummary>;
}) {
  const hintHandlers = new Map<string, Set<{ apply: (p: unknown) => void; reread?: () => void }>>();
  const execution = new AbortController();
  const threadStore = proxy({
    thread: {
      id: "rc_main",
      origin: "router",
      status: "open",
      agentComputerId: "computer-1",
      agentKey: "codex",
      modelSourceId: "src-1",
      model: "gpt-5",
      reasoningEffort: "medium",
      readOnlyReason: "",
    },
    text: "",
    messages: [...(options.initialMessages ?? [])] as never[],
    conversationRuns: [...(options.initialRuns ?? [])] as never[],
    runs: [...(options.initialRuns ?? [])] as never[],
    interactions: [] as never[],
    pendingInputs: [] as never[],
    sendUnconfirmed: false,
    switchingExecution: false,
    phase: "ready",
  });
  const thread = {
    store: threadStore,
    changeText() {},
    clearReply() {},
    focusComposer() {},
    refresh: async () => {},
    focusMatter: () => {},
    moveMatterDraft: () => {},
    configureConversationReader: () => {},
  } as unknown as ThreadService;

  const threads: ThreadFactory = {
    observe: () => ({
      thread,
      settings: { store: proxy({}), get executionSignal() { return execution.signal; }, dispose() {} } as never,
      initialRead: async () => {},
      dispose() {},
    } as ThreadResources),
    reconcileRouters() {},
    dispose() {},
  } as unknown as ThreadFactory;

  const tabsStore = proxy({
    activeTabId: "rc_main",
    openTabOrder: ["rc_main"],
    records: {},
    drafts: {},
    text: {} as Record<string, string>,
    pendingQuestions: {} as Record<string, boolean>,
    runActivity: {} as Record<string, string>,
    unreadCounts: {} as Record<string, number>,
    replyUnreadCounts: {} as Record<string, number>,
    unreadFailures: {},
    receipts: {},
  });
  const tabs = {
    store: tabsStore,
    activeTabRevision: 0,
    setOpenTabOrder() {},
    reconcile(routers: readonly RouterSummary[]) {
      tabsStore.openTabOrder = routers.map((r) => r.routerConversationId);
    },
    select(id: string) { tabsStore.activeTabId = id; },
    markUnread() {},
    syncReceipts() {},
    setPendingQuestion() {},
    setRunActivity() {},
    setReplyUnreadCount() {},
    isLikelyMain: (id: string) => id === "rc_main",
    lastSelectedAt: () => undefined,
    flush() {},
  } as unknown as RouterConversationsService;

  const draft = {
    store: proxy({ selectedComputerId: "", selectedAgentKey: "", selectedModelSourceId: "", selectedModel: "" }),
    refresh: async () => {},
    select: () => {},
    dispose: () => {},
  } as unknown as AssistantDraftController;

  const makeAgent = () => ({
    mainRouterConversationId: "rc_main",
    routers: [makeRouter("rc_main")],
    routersNextAfter: "",
    setupState: "ready",
    setupAvailable: false,
    routerProfile: null,
    routerProfileState: "uninitialized",
    bindings: [],
    pendingReports: [],
  });

  const homePayload: AssistantHomePayload = {
    assistant: makeAgent() as never,
    routerConversation: { id: "rc_main", status: "active", thread: null } as never,
    conversation: null,
    handoffs: [],
    runLinks: [],
    replies: [],
    guestConversations: [],
  };

  const api = {
    home: async () => {
      if (options.homeDelay) await options.homeDelay();
      return homePayload;
    },
    get: async () => homePayload.assistant,
    pendingItems: async () => ({ pendingQuestions: [], pendingSetupRequests: [] }),
    listActiveRouters: async () => ({ routers: [makeRouter("rc_main")], nextAfter: "" }),
    replies: async () => ({ replies: [], nextCursor: "" }),
    matterAttribution: (scope: MatterAttributionScope) => options.resolveAttribution(scope),
    resetMainRouter: options.resetMainRouter,
  } as unknown as AssistantApiPort;

  const handoffs = new HandoffListService({
    listSnapshot: (routerId, scope) => options.listSnapshot(routerId, scope),
    locate: async () => null,
  });

  const workbench = {
    location: () => ({ pathname: "/" }),
    onRealtimeHint: (name: string, handlers: { apply: (p: unknown) => void; reread?: () => void }) => {
      let set = hintHandlers.get(name);
      if (!set) {
        set = new Set();
        hintHandlers.set(name, set);
      }
      set.add(handlers);
      return () => set?.delete(handlers);
    },
    peekLoadedThread: () => null,
    peekPrefetchedSnapshot: () => null,
    store: proxy({ threadsById: {} }),
    taskProgress: { store: proxy({ sections: {} }) },
    management: { store: proxy({ directory: { catalog: [] } }) },
    computers: { store: proxy({ directory: { computers: [] } }) },
  } as never;

  const service = new AssistantService(
    api,
    threads,
    handoffs,
    { id: "owner-1", name: "Owner" } as never,
    draft,
    tabs,
    workbench,
    undefined,
  );

  const pushHint = (name: string, payload: unknown) => {
    for (const h of hintHandlers.get(name) ?? []) h.apply(payload);
  };
  const rereadHint = (name: string) => {
    for (const h of hintHandlers.get(name) ?? []) h.reread?.();
  };

  return { service, threadStore, pushHint, rereadHint };
}

describe("AssistantService realtime Matter attribution", () => {
  it("applies Matter attribution immediately from ListHandoffs without page refresh", async () => {
    const h = makeHarness({
      initialMessages: [
        { id: "it_u1", role: "user", kind: "text", runId: "r_1", input: { inputId: "in_1", content: [] } },
      ],
      initialRuns: [{ run: { id: "r_1", state: "completed" } }],
      listSnapshot: async () => ({
        handoffs: [
          {
            handoffId: "ho_1",
            routerConversationId: "rc_main",
            sourceRunId: "r_1",
            taskThreadId: "task_live_1",
            title: "Fix header",
            status: "running",
          } as never,
        ],
        runLinks: [{ routerRunId: "r_1", taskThreadId: "task_live_1", relation: "dispatch" } as never],
        matters: [{ id: "mat_live", title: "Header Polish" }],
        taskMatterByThreadId: { task_live_1: "mat_live" },
        mattersResolved: true,
      }),
      resolveAttribution: async () => ({
        matters: [],
        inputMattersByInputId: {},
        runMattersByRunId: {},
        taskMatterByThreadId: {},
      }),
    });

    h.service.configureMattersEnabled(true, true);
    await h.service.load();

    // Realtime handoffs hint arrives for a newly dispatched Task (right panel never opened).
    h.pushHint("dokod.router.state.changed", {
      resource: "handoffs",
      routerConversationId: "rc_main",
      runId: "r_1",
      taskThreadId: "task_live_1",
    });
    await wait(30);

    assert.equal(h.service.store.matterAttribution?.byTaskThreadId.task_live_1, "mat_live");
    assert.equal(h.service.store.matterAttribution?.refsById.mat_live?.title, "Header Polish");
    h.service.dispose();
  });

  it("refreshes attribution on dokod.assistant.matter.changed for async Matter creation, merge, deletion, multi-Matter inputs, and local Matter sends", async () => {
    let phase: "async_created" | "merged" | "deleted" = "async_created";
    const queriedScopes: MatterAttributionScope[] = [];

    const h = makeHarness({
      initialMessages: [
        { id: "it_u1", role: "user", kind: "text", runId: "r_1", input: { inputId: "in_1", content: [] } },
        { id: "it_u2", role: "user", kind: "text", runId: "r_2", input: { inputId: "in_local", content: [] } },
      ],
      initialRuns: [
        { run: { id: "r_1", state: "completed" } },
        { run: { id: "r_2", state: "completed" } },
      ],
      listSnapshot: async () => ({
        handoffs: [
          {
            handoffId: "ho_1",
            routerConversationId: "rc_main",
            sourceRunId: "r_1",
            taskThreadId: "task_1",
            title: "Task One",
            status: "completed",
          } as never,
        ],
        runLinks: [{ routerRunId: "r_1", taskThreadId: "task_1", relation: "dispatch" } as never],
      }),
      resolveAttribution: async (scope) => {
        queriedScopes.push(scope);
        if (phase === "async_created") {
          return {
            matters: [
              { id: "mat_a", title: "Matter A" },
              { id: "mat_b", title: "Matter B" },
            ],
            inputMattersByInputId: {
              in_1: ["mat_a", "mat_b"],
              in_local: ["mat_a"],
            },
            runMattersByRunId: { r_1: ["mat_a", "mat_b"] },
            taskMatterByThreadId: { task_1: "mat_a" },
          };
        }
        if (phase === "merged") {
          return {
            matters: [{ id: "mat_b", title: "Matter B Renamed" }],
            inputMattersByInputId: { in_1: ["mat_b"], in_local: ["mat_b"] },
            runMattersByRunId: { r_1: ["mat_b"] },
            taskMatterByThreadId: { task_1: "mat_b" },
          };
        }
        return {
          matters: [],
          inputMattersByInputId: {},
          runMattersByRunId: {},
          taskMatterByThreadId: {},
        };
      },
    });

    // Disabled / hidden initially: hints must NOT trigger requests.
    h.service.configureMattersEnabled(false, false);
    await h.service.load();
    h.pushHint("dokod.router.state.changed", {
      resource: "handoffs",
      routerConversationId: "rc_main",
      runId: "r_1",
      taskThreadId: "task_1",
    });
    await wait(20);
    // Local send from Matter view records focusedMatterByInputId for unread tracking.
    h.service.recordLocalInputMatter("rc_main", "in_local", "mat_a");
    h.pushHint("dokod.assistant.matter.changed", { matterId: "mat_a" });
    await wait(220);
    assert.equal(queriedScopes.length, 0, "must not query while matters disabled/hidden");

    // Enable and show main conversation -> flushes dirty attribution, including in_local without touching focusedMatterByInputId.
    h.service.configureMattersEnabled(true, true);
    await wait(220);
    assert.equal(queriedScopes.length, 1);
    assert.ok(queriedScopes[0]?.inputIds?.includes("in_local"));
    assert.deepEqual(h.service.store.matterAttribution?.byInputId.in_1, ["mat_a", "mat_b"]);
    assert.deepEqual(h.service.store.matterAttribution?.byInputId.in_local, ["mat_a"]);
    assert.equal(h.service.store.matterAttribution?.byTaskThreadId.task_1, "mat_a");
    assert.equal(h.service.store.focusedMatterByInputId?.in_local, "mat_a", "focusedMatterByInputId must remain untouched");

    // Merge + rename -> updates target Matter and title.
    phase = "merged";
    h.pushHint("dokod.assistant.matter.changed", { matterId: "mat_b" });
    await wait(220);
    assert.equal(h.service.store.matterAttribution?.byTaskThreadId.task_1, "mat_b");
    assert.equal(h.service.store.matterAttribution?.refsById.mat_b?.title, "Matter B Renamed");

    // Delete -> clears stale entries completely.
    phase = "deleted";
    h.pushHint("dokod.assistant.matter.changed", { matterId: "mat_b" });
    await wait(220);
    assert.equal(h.service.store.matterAttribution?.byTaskThreadId.task_1, undefined);
    assert.equal(h.service.store.matterAttribution?.byInputId.in_1, undefined);
    assert.equal(h.service.store.matterAttribution?.byRunId.r_1, undefined);

    // WebSocket reconnect (reread) re-queries.
    const beforeReread = queriedScopes.length;
    h.rereadHint("dokod.assistant.matter.changed");
    await wait(220);
    assert.equal(queriedScopes.length, beforeReread + 1);
    h.service.dispose();
  });

  it("ignores slow earlier ListHandoffs that finishes after a newer ResolveMatterAttribution", async () => {
    let resolveSlowHandoffs!: (v: AssistantWorkSnapshot) => void;
    const h = makeHarness({
      initialMessages: [
        { id: "it_u1", role: "user", kind: "text", runId: "r_1", input: { inputId: "in_1", content: [] } },
      ],
      initialRuns: [{ run: { id: "r_1", state: "completed" } }],
      listSnapshot: () =>
        new Promise<AssistantWorkSnapshot>((resolve) => {
          resolveSlowHandoffs = resolve;
        }),
      resolveAttribution: async () => ({
        matters: [{ id: "mat_new", title: "New Matter" }],
        inputMattersByInputId: { in_1: ["mat_new"] },
        runMattersByRunId: {},
        taskMatterByThreadId: { task_race: "mat_new" },
      }),
    });

    h.service.configureMattersEnabled(true, true);
    await h.service.load();

    // 1. Slow ListHandoffs starts FIRST (captures earlier seq).
    h.pushHint("dokod.router.state.changed", {
      resource: "handoffs",
      routerConversationId: "rc_main",
      runId: "r_1",
      taskThreadId: "task_race",
    });
    await wait(20);

    // 2. Newer matter.changed triggers ResolveMatterAttribution and finishes FIRST.
    h.pushHint("dokod.assistant.matter.changed", { matterId: "mat_new" });
    await wait(220);
    assert.equal(h.service.store.matterAttribution?.byTaskThreadId.task_race, "mat_new");

    // 3. Slow ListHandoffs finally settles with EMPTY attribution -> must NOT clear mat_new!
    resolveSlowHandoffs({
      handoffs: [
        {
          handoffId: "ho_race",
          routerConversationId: "rc_main",
          sourceRunId: "r_1",
          taskThreadId: "task_race",
          title: "Race Task",
          status: "running",
        } as never,
      ],
      runLinks: [],
    });
    await wait(30);
    assert.equal(
      h.service.store.matterAttribution?.byTaskThreadId.task_race,
      "mat_new",
      "stale earlier ListHandoffs must never overwrite newer attribution",
    );
    h.service.dispose();
  });

  it("preserves existing attribution when ListHandoffs returns mattersResolved=false (degraded or older server)", async () => {
    let call = 0;
    const h = makeHarness({
      initialMessages: [
        { id: "it_u1", role: "user", kind: "text", runId: "r_1", input: { inputId: "in_1", content: [] } },
      ],
      initialRuns: [{ run: { id: "r_1", state: "completed" } }],
      listSnapshot: async () => {
        call += 1;
        if (call === 1) {
          return {
            handoffs: [{ handoffId: "ho_1", routerConversationId: "rc_main", sourceRunId: "r_1", taskThreadId: "task_1", title: "T1", status: "running" } as never],
            runLinks: [{ routerRunId: "r_1", taskThreadId: "task_1", relation: "dispatch" } as never],
            matters: [{ id: "mat_1", title: "Matter 1" }],
            taskMatterByThreadId: { task_1: "mat_1" },
            mattersResolved: true,
          };
        }
        // Degraded backend or older server omits mattersResolved (and attribution fields).
        return {
          handoffs: [{ handoffId: "ho_1", routerConversationId: "rc_main", sourceRunId: "r_1", taskThreadId: "task_1", title: "T1", status: "completed" } as never],
          runLinks: [{ routerRunId: "r_1", taskThreadId: "task_1", relation: "dispatch" } as never],
        };
      },
      resolveAttribution: async () => ({
        matters: [],
        inputMattersByInputId: {},
        runMattersByRunId: {},
        taskMatterByThreadId: {},
      }),
    });

    h.service.configureMattersEnabled(true, true);
    await h.service.load();
    h.pushHint("dokod.router.state.changed", { resource: "handoffs", routerConversationId: "rc_main", runId: "r_1", taskThreadId: "task_1" });
    await wait(30);
    assert.equal(h.service.store.matterAttribution?.byTaskThreadId.task_1, "mat_1");

    // Second handoffs read has mattersResolved absent/false -> MUST keep mat_1!
    h.pushHint("dokod.router.state.changed", { resource: "handoffs", routerConversationId: "rc_main", runId: "r_1", taskThreadId: "task_1" });
    await wait(30);
    assert.equal(
      h.service.store.matterAttribution?.byTaskThreadId.task_1,
      "mat_1",
      "degraded ListHandoffs without mattersResolved must not clear existing attribution",
    );
    h.service.dispose();
  });

  it("flushes dokod.assistant.matter.changed received while initial Home is still in flight", async () => {
    const homeGate = Promise.withResolvers<void>();
    const queriedScopes: MatterAttributionScope[] = [];
    const h = makeHarness({
      initialMessages: [
        { id: "it_u1", role: "user", kind: "text", runId: "r_1", input: { inputId: "in_1", content: [] } },
      ],
      initialRuns: [{ run: { id: "r_1", state: "completed" } }],
      homeDelay: () => homeGate.promise,
      listSnapshot: async () => ({ handoffs: [], runLinks: [], mattersResolved: true }),
      resolveAttribution: async (scope) => {
        queriedScopes.push(scope);
        return {
          matters: [{ id: "mat_boot", title: "Boot Matter" }],
          inputMattersByInputId: { in_1: ["mat_boot"] },
          runMattersByRunId: { r_1: ["mat_boot"] },
          taskMatterByThreadId: {},
        };
      },
    });

    h.service.configureMattersEnabled(true, true);
    const loadPromise = h.service.load();
    await wait(10);
    // Hint arrives BEFORE Home returns (state.agent is still null).
    h.pushHint("dokod.assistant.matter.changed", { matterId: "mat_boot" });
    homeGate.resolve();
    await loadPromise;
    await wait(220);

    assert.equal(queriedScopes.length, 1, "must refresh Matter attribution once Home assigns state.agent");
    assert.deepEqual(h.service.store.matterAttribution?.byInputId.in_1, ["mat_boot"]);
    h.service.dispose();
  });

  it("re-refreshes attribution when an in-flight ListHandoffs returns a new Task after matter.changed", async () => {
    const handoffGate = Promise.withResolvers<AssistantWorkSnapshot>();
    const queriedTaskScopes: (readonly string[] | undefined)[] = [];
    const h = makeHarness({
      initialMessages: [
        { id: "it_u1", role: "user", kind: "text", runId: "r_1", input: { inputId: "in_1", content: [] } },
      ],
      initialRuns: [{ run: { id: "r_1", state: "completed" } }],
      listSnapshot: () => handoffGate.promise,
      resolveAttribution: async (scope) => {
        queriedTaskScopes.push(scope.taskThreadIds);
        if (scope.taskThreadIds?.includes("task_new")) {
          return {
            matters: [{ id: "mat_late", title: "Late Matter" }],
            inputMattersByInputId: { in_1: ["mat_late"] },
            runMattersByRunId: {},
            taskMatterByThreadId: { task_new: "mat_late" },
          };
        }
        return { matters: [], inputMattersByInputId: {}, runMattersByRunId: {}, taskMatterByThreadId: {} };
      },
    });

    h.service.configureMattersEnabled(true, true);
    await h.service.load();

    // 1. ListHandoffs starts before matter.changed.
    h.pushHint("dokod.router.state.changed", { resource: "handoffs", routerConversationId: "rc_main", runId: "r_1" });
    await wait(10);

    // 2. matter.changed arrives and runs while task_new is not yet in routerViews.
    h.pushHint("dokod.assistant.matter.changed", { matterId: "mat_late" });
    await wait(220);
    assert.equal(queriedTaskScopes.length, 1);
    assert.deepEqual(queriedTaskScopes[0], []);

    // 3. Earlier ListHandoffs settles and introduces task_new without attribution -> must trigger follow-up refresh.
    handoffGate.resolve({
      handoffs: [{ handoffId: "ho_new", routerConversationId: "rc_main", sourceRunId: "r_1", taskThreadId: "task_new", title: "New Task", status: "running" } as never],
      runLinks: [{ routerRunId: "r_1", taskThreadId: "task_new", relation: "dispatch" } as never],
      mattersResolved: true,
    });
    await wait(220);

    assert.equal(queriedTaskScopes.length, 2, "must re-query after stale in-flight handoffs introduces a new Task");
    assert.ok(queriedTaskScopes[1]?.includes("task_new"));
    assert.equal(h.service.store.matterAttribution?.byTaskThreadId.task_new, "mat_late");
    h.service.dispose();
  });

  it("stops retrying on permanent server errors and batches more than 200 IDs", async () => {
    let calls = 0;
    const hPermanent = makeHarness({
      initialMessages: [
        { id: "it_u1", role: "user", kind: "text", runId: "r_1", input: { inputId: "in_1", content: [] } },
      ],
      initialRuns: [{ run: { id: "r_1", state: "completed" } }],
      listSnapshot: async () => ({ handoffs: [], runLinks: [], mattersResolved: true }),
      resolveAttribution: async () => {
        calls += 1;
        throw new DokodServerError("Unimplemented", 200, "UNIMPLEMENTED");
      },
    });

    hPermanent.service.configureMattersEnabled(true, true);
    await hPermanent.service.load();
    hPermanent.pushHint("dokod.assistant.matter.changed", { matterId: "mat_1" });
    await wait(220);
    assert.equal(calls, 1);
    // Re-triggering visibility should not keep retrying when dirty was cleared on permanent error.
    hPermanent.service.configureMattersEnabled(true, false);
    hPermanent.service.configureMattersEnabled(true, true);
    await wait(220);
    assert.equal(calls, 1, "permanent server error must not leave dirty retry loop");
    hPermanent.service.dispose();

    // >200 loaded inputs are chunked into batches of 200.
    const manyMessages = Array.from({ length: 205 }, (_, i) => ({
      id: `it_u_${i}`,
      role: "user",
      kind: "text",
      runId: `r_${i}`,
      input: { inputId: `in_${i}`, content: [] },
    }));
    const batchSizes: number[] = [];
    const hBatch = makeHarness({
      initialMessages: manyMessages,
      initialRuns: [],
      listSnapshot: async () => ({ handoffs: [], runLinks: [], mattersResolved: true }),
      resolveAttribution: async (scope) => {
        batchSizes.push(scope.inputIds?.length ?? 0);
        return {
          matters: [{ id: "mat_b", title: "Batch Matter" }],
          inputMattersByInputId: Object.fromEntries((scope.inputIds ?? []).map((id) => [id, ["mat_b"]])),
          runMattersByRunId: {},
          taskMatterByThreadId: {},
        };
      },
    });
    hBatch.service.configureMattersEnabled(true, true);
    await hBatch.service.load();
    hBatch.pushHint("dokod.assistant.matter.changed", { matterId: "mat_b" });
    await wait(220);
    assert.deepEqual(batchSizes, [200, 5]);
    assert.deepEqual(hBatch.service.store.matterAttribution?.byInputId.in_204, ["mat_b"]);
    hBatch.service.dispose();
  });

  it("drops late ResolveMatterAttribution responses for an evicted router view", async () => {
    const attrGate = Promise.withResolvers<MatterAttribution>();
    const h = makeHarness({
      initialMessages: [
        { id: "it_u1", role: "user", kind: "text", runId: "r_1", input: { inputId: "in_1", content: [] } },
      ],
      initialRuns: [{ run: { id: "r_1", state: "completed" } }],
      listSnapshot: async () => ({ handoffs: [], runLinks: [], mattersResolved: true }),
      resolveAttribution: () => attrGate.promise,
    });

    h.service.configureMattersEnabled(true, true);
    await h.service.load();
    h.pushHint("dokod.assistant.matter.changed", { matterId: "mat_old" });
    await wait(200);

    // Evict rc_main before the in-flight matterAttribution response arrives.
    (h.service as unknown as { evictRouterContext(id: string, retired: boolean): void }).evictRouterContext("rc_main", true);
    (h.service as unknown as { routerId: string }).routerId = "rc_new";
    assert.equal(h.service.store.routerViews.rc_main, undefined);

    attrGate.resolve({
      matters: [{ id: "mat_old", title: "Old Matter" }],
      inputMattersByInputId: { in_1: ["mat_old"] },
      runMattersByRunId: {},
      taskMatterByThreadId: {},
    });
    await wait(30);

    assert.equal(
      h.service.store.routerViews.rc_main,
      undefined,
      "late response for evicted router must not recreate stale routerViews entry",
    );
    h.service.dispose();
  });
});
