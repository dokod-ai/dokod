import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio/vanilla";
import type {
  AssistantPendingItems,
  AssistantReply,
  PendingSetupRequest,
  RouterStateChange,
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
const { DokodClientError, DokodServerError } = await import("@dokod/sdk");
const { HandoffListService } = await import("../../handoffs/application/handoffs-service.ts");

function makeRouter(id: string, title = id): RouterSummary {
  return {
    routerConversationId: id,
    title,
    userTitleSet: false,
    computerId: "computer-1",
    agentKey: "codex",
    modelSourceId: "src-1",
    model: "gpt-5",
    status: "active",
    setupState: "ready",
    runningRunId: "",
    queuedInputs: 0,
    createdAt: "2026-12-13T08:00:00.000Z",
    updatedAt: "2026-12-13T08:00:00.000Z",
  };
}

function makeQuestion(id: string, routerConversationId: string, prompt = "Proceed?"): AssistantReply {
  return {
    id,
    routerConversationId,
    runId: `run-${id}`,
    inputId: `in-${id}`,
    kind: "question",
    origin: "question",
    text: prompt,
    channel: "web",
    connectionId: "",
    createdAt: "2026-12-13T09:00:00.000Z",
    referenceMessageId: `ref:router_reply:${id}`,
    question: {
      id: `q-${id}`,
      interactionId: "",
      prompt,
      pending: true,
      kind: "owner_decision",
      decisionState: "pending",
      options: [{ id: "yes", label: "Yes" }],
    },
  };
}

function makeSetup(requestId: string, routerConversationId: string, expiresAt?: string): PendingSetupRequest {
  return {
    requestId,
    kind: "environment_variable",
    routerConversationId,
    runId: `run-${requestId}`,
    referenceMessageId: `card:${requestId}`,
    sourceThreadId: "task-1",
    createdAt: "2026-12-13T08:30:00.000Z",
    ...(expiresAt ? { expiresAt } : {}),
    variableNames: ["OPENAI_API_KEY"],
  };
}

function createHarness(options: {
  readonly routers: readonly RouterSummary[];
  readonly initialTabId?: string;
  readonly homeRepliesByRouter?: Readonly<Record<string, readonly AssistantReply[]>>;
  readonly onReplies?: (routerConversationId: string) => Promise<readonly AssistantReply[]>;
  readonly onPendingItems: () => Promise<AssistantPendingItems>;
  readonly api?: Partial<AssistantApiPort>;
}) {
  const mainId = options.routers[0]!.routerConversationId;
  const activeTabId = options.initialTabId ?? mainId;
  const hintHandlers: { apply: (c: RouterStateChange) => void; reread: () => void }[] = [];
  const pendingIndicators: Record<string, boolean> = {};

  const tabsStore = proxy({
    activeTabId,
    openTabOrder: options.routers.map((r) => r.routerConversationId),
    records: {},
    drafts: {},
    text: {} as Record<string, string>,
    pendingQuestions: pendingIndicators,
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
    select(id: string) {
      tabsStore.activeTabId = id;
    },
    markUnread() {},
    syncReceipts() {},
    setPendingQuestion(id: string, pending: boolean) {
      if (pending) tabsStore.pendingQuestions[id] = true;
      else delete tabsStore.pendingQuestions[id];
    },
    setRunActivity() {},
    setReplyUnreadCount() {},
    isLikelyMain: (id: string) => id === mainId,
    lastSelectedAt: () => undefined,
    flush() {},
  } as unknown as RouterConversationsService;

  const makeAgent = () => ({
    mainRouterConversationId: mainId,
    routers: [...options.routers],
    routersNextAfter: "",
    setupState: "ready",
    setupAvailable: false,
    routerProfile: null,
    routerProfileState: "uninitialized",
    bindings: [],
    pendingReports: [],
  });

  const api: Partial<AssistantApiPort> = {
    get: async () => makeAgent(),
    home: async (_signal, requestedId): Promise<AssistantHomePayload> => {
      const id = requestedId || mainId;
      return {
        assistant: makeAgent(),
        routerConversation: { id, status: "active", thread: null },
        conversation: null,
        handoffs: [],
        runLinks: [],
        replies: [...(options.homeRepliesByRouter?.[id] ?? [])],
        guestConversations: [],
      };
    },
    pendingItems: () => options.onPendingItems(),
    replies: async (routerConversationId) => ({
      replies: [...(await options.onReplies?.(routerConversationId) ?? [])],
      nextCursor: "",
    }),
    listActiveRouters: async () => ({ routers: [...options.routers], nextAfter: "" }),
    dismissQuestion: async (convId, replyId) => ({
      ...makeQuestion(replyId, convId || mainId),
      question: {
        id: `q-${replyId}`,
        interactionId: "",
        prompt: "Proceed?",
        pending: false,
        kind: "owner_decision",
        decisionState: "dismissed",
        options: [{ id: "yes", label: "Yes" }],
      },
    }),
    ...options.api,
  };

  const execution = new AbortController();
  const threads: ThreadFactory = {
    observe: (id) => {
      const threadStore = proxy({
        thread: {
          id,
          status: "open",
          agentComputerId: "computer-1",
          agentKey: "codex",
          modelSourceId: "src-1",
          model: "gpt-5",
          reasoningEffort: "medium",
          readOnlyReason: "",
        },
        phase: "ready",
        text: "",
        messages: [],
        runs: [],
        conversationRuns: [],
        sendUnconfirmed: false,
        switchingExecution: false,
      });
      const thread = {
        store: threadStore,
        changeText() {},
        clearReply() {},
        focusComposer() {},
        sendTextPreservingDraft: () => Promise.resolve(),
        refresh: async () => {},
      } as unknown as ThreadService;
      return {
        thread,
        settings: { store: proxy({}), get executionSignal() { return execution.signal; } } as never,
        initialRead: () => Promise.resolve(),
        dispose() {},
      } as ThreadResources;
    },
    reconcileRouters() {},
    dispose() {},
  };

  const draft = {
    store: proxy({
      text: "",
      loading: false,
      attachments: [],
      error: "",
      computers: [],
      computerless: false,
      agents: [],
      modelGroups: [],
      selection: { computerId: "", agentKey: "", modelSourceId: "", model: "" },
    }),
    canSubmit: false,
    computerless: false,
    draftRevision: 0,
    hasUnboundAttachments: false,
    pendingSubmission: null,
    retain: async () => {},
    changeText() {},
    load: async () => {},
    refresh: async () => {},
    selectTarget: async () => {},
    selectModel() {},
    openModels: async () => {},
    refreshModels: async () => {},
    openComputers() {},
    addFiles() {},
    removeAttachment() {},
    beginSubmission: () => null,
    confirmSubmission() {},
    rejectSubmission() {},
    waitForFirstInstallModel: async () => false,
  } as unknown as AssistantDraftController;

  const workbench = {
    location: { path: "/" },
    store: proxy({ threadsById: {} }),
    onRealtimeHint(name: string, sub: { apply: (v: never) => void; reread: () => void }) {
      if (name === "dokod.router.state.changed") {
        hintHandlers.push(sub as unknown as { apply: (c: RouterStateChange) => void; reread: () => void });
      }
      return () => {};
    },
    peekLoadedThread: () => undefined,
    peekPrefetchedSnapshot: () => undefined,
  };

  const handoffs = new HandoffListService({
    list: async () => ({ handoffs: [], runLinks: [] }),
    chain: async () => ({ handoffs: [], runLinks: [] }),
  });

  const service = new AssistantService(
    api as AssistantApiPort,
    threads,
    handoffs,
    { id: "acc-1", displayName: "Owner", avatarUrl: "" },
    draft,
    tabs,
    workbench as never,
    undefined,
    undefined,
    activeTabId,
  );

  return {
    service,
    tabsStore,
    emitHint(change: RouterStateChange) {
      for (const h of hintHandlers) h.apply(change);
    },
    emitReread() {
      for (const h of hintHandlers) h.reread();
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 15));

describe("AssistantService account-wide pending items", () => {
  it("loads pending items for all active Routers on boot even when opened on a side tab, and updates via pending_items hint", async () => {
    let calls = 0;
    let payload: AssistantPendingItems = {
      pendingQuestions: [makeQuestion("rep-main", "router-main", "Main question?")],
      pendingSetupRequests: [makeSetup("env-unloaded", "router-unloaded")],
    };
    const h = createHarness({
      routers: [makeRouter("router-main"), makeRouter("router-side"), makeRouter("router-unloaded")],
      initialTabId: "router-side",
      onPendingItems: async () => {
        calls += 1;
        return payload;
      },
    });
    try {
      await h.service.load();
      await flush();

      assert.equal(calls, 1);
      assert.equal(h.service.store.pendingQuestions.length, 1);
      assert.equal(h.service.store.pendingQuestions[0]?.routerConversationId, "router-main");
      assert.equal(h.service.store.pendingSetupRequests.length, 1);
      assert.equal(h.service.store.pendingSetupRequests[0]?.routerConversationId, "router-unloaded");
      // Tab waiting indicators reflect unloaded Routers directly from pendingItems.
      assert.equal(h.tabsStore.pendingQuestions["router-main"], true);
      assert.equal(h.tabsStore.pendingQuestions["router-unloaded"], true);
      assert.equal(h.tabsStore.pendingQuestions["router-side"], undefined);

      // Background pending_items hint refreshes unloaded Routers without touching routerViews.
      payload = {
        pendingQuestions: [
          makeQuestion("rep-main", "router-main", "Main question?"),
          makeQuestion("rep-side", "router-side", "Side question?"),
        ],
        pendingSetupRequests: [],
      };
      h.emitHint({ resource: "pending_items" });
      await flush();

      assert.equal(calls, 2);
      assert.equal(h.service.store.pendingQuestions.length, 2);
      assert.equal(h.service.store.pendingSetupRequests.length, 0);
      assert.equal(h.tabsStore.pendingQuestions["router-side"], true);
      assert.equal(h.tabsStore.pendingQuestions["router-unloaded"], undefined);
    } finally {
      h.service.dispose();
    }
  });

  it("does not light a tab for a quick reply, which the Needs you list leaves out", async () => {
    const quickReply = makeQuestion("rep-quick", "router-side", "Next step?");
    const h = createHarness({
      routers: [makeRouter("router-main"), makeRouter("router-side")],
      onPendingItems: async () => ({
        pendingQuestions: [{ ...quickReply, question: { ...quickReply.question!, kind: "quick_reply" } }],
        pendingSetupRequests: [],
      }),
    });
    try {
      await h.service.load();
      await flush();
      assert.equal(h.service.store.pendingQuestions.length, 1);
      assert.equal(h.tabsStore.pendingQuestions["router-side"], undefined);
    } finally {
      h.service.dispose();
    }
  });

  it("preserves account-wide pending items and locallyAnsweredQuestions across >8 tab LRU eviction", async () => {
    const routers = Array.from({ length: 10 }, (_, i) => makeRouter(`router-${i}`));
    const payload: AssistantPendingItems = {
      pendingQuestions: [makeQuestion("rep-1", "router-1", "Still pending on tab 1?")],
      pendingSetupRequests: [makeSetup("env-1", "router-1")],
    };
    const h = createHarness({
      routers,
      initialTabId: "router-1",
      onPendingItems: async () => payload,
    });
    try {
      await h.service.load();
      await flush();

      // Answer question on router-1 (sets locallyAnsweredQuestions["router-1"]["rep-1"]).
      await h.service.answerQuestion("rep-1", "yes");
      assert.equal(h.service.store.locallyAnsweredQuestions["router-1"]?.["rep-1"], "Yes");

      // Visit tabs 2..9 to force LRU eviction of router-1 (>8 kept contexts).
      for (let i = 2; i < 10; i += 1) {
        h.service.selectTab(`router-${i}`);
        await flush();
      }
      assert.equal(h.service.store.routerViews["router-1"], undefined, "router-1 view should be LRU evicted");
      // Account-wide pending items and locallyAnsweredQuestions must survive LRU eviction!
      assert.equal(h.service.store.pendingQuestions.length, 1);
      assert.equal(h.service.store.pendingSetupRequests.length, 1);
      assert.equal(h.service.store.locallyAnsweredQuestions["router-1"]?.["rep-1"], "Yes");
    } finally {
      h.service.dispose();
    }
  });

  it("re-reads after discarding a stale response on dismiss so concurrent new items are not dropped, and preserves last snapshot on failure", async () => {
    let resolveInflight!: (value: AssistantPendingItems) => void;
    let call = 0;
    const initial = {
      pendingQuestions: [makeQuestion("rep-1", "router-main")],
      pendingSetupRequests: [makeSetup("env-1", "router-main")],
    };
    const afterDismissWithNewItem = {
      pendingQuestions: [makeQuestion("rep-2", "router-main", "New concurrent question?")],
      pendingSetupRequests: [makeSetup("env-1", "router-main")],
    };
    const h = createHarness({
      routers: [makeRouter("router-main")],
      onPendingItems: () => {
        call += 1;
        if (call === 1) return Promise.resolve(initial);
        if (call === 2) {
          return new Promise<AssistantPendingItems>((resolve) => {
            resolveInflight = resolve;
          });
        }
        if (call === 3) return Promise.resolve(afterDismissWithNewItem);
        return Promise.reject(new Error("network down"));
      },
    });
    try {
      await h.service.load();
      await flush();
      assert.equal(h.service.store.pendingQuestions.length, 1);

      // Start an in-flight refresh (call 2), then dismiss rep-1 before call 2 resolves.
      const inflight = h.service.refreshPendingItems();
      await h.service.dismissQuestion("rep-1");
      assert.equal(h.service.store.pendingQuestions.length, 0);

      // Stale call 2 resolves with rep-1 still present: must discard and trigger follow-up call 3
      // so rep-1 is not resurrected while concurrent rep-2 IS picked up.
      resolveInflight(initial);
      await inflight;
      assert.equal(call, 3);
      assert.deepEqual(
        h.service.store.pendingQuestions.map((q) => q.id),
        ["rep-2"],
      );

      // Failed call 4 preserves last known good snapshot (fail closed).
      await h.service.refreshPendingItems();
      assert.equal(h.service.store.pendingSetupRequests.length, 1);
      assert.deepEqual(
        h.service.store.pendingQuestions.map((q) => q.id),
        ["rep-2"],
      );
    } finally {
      h.service.dispose();
    }
  });

  it("keeps locallyAnsweredQuestions until the loaded conversation view settles the reply", async () => {
    const q1 = makeQuestion("rep-1", "router-main", "Approve?");
    const q1Settled: AssistantReply = {
      ...q1,
      question: { ...q1.question!, pending: false, decisionState: "answered" },
    };
    let pendingPayload: AssistantPendingItems = {
      pendingQuestions: [q1],
      pendingSetupRequests: [],
    };
    const h = createHarness({
      routers: [makeRouter("router-main")],
      homeRepliesByRouter: { "router-main": [q1] },
      onReplies: async () => [q1Settled],
      onPendingItems: async () => pendingPayload,
    });
    try {
      await h.service.load();
      await flush();

      await h.service.answerQuestion("rep-1", "yes");
      assert.equal(h.service.store.locallyAnsweredQuestions["router-main"]?.["rep-1"], "Yes");

      // pending_items settles BEFORE replies refresh finishes: local answered badge must remain
      // while routerViews["router-main"].replies still holds rep-1 as pending.
      pendingPayload = { pendingQuestions: [], pendingSetupRequests: [] };
      await h.service.refreshPendingItems();
      assert.equal(h.service.store.pendingQuestions.length, 0);
      assert.equal(h.service.store.locallyAnsweredQuestions["router-main"]?.["rep-1"], "Yes");
      assert.equal(h.tabsStore.pendingQuestions["router-main"], undefined);

      // Once replies refresh brings the settled reply, locallyAnsweredQuestions is pruned.
      h.emitHint({ resource: "replies", routerConversationId: "router-main" });
      await flush();
      assert.equal(h.service.store.locallyAnsweredQuestions["router-main"], undefined);
    } finally {
      h.service.dispose();
    }
  });

  it("backs off expiry re-reads when client clock is ahead of server clock", async () => {
    let calls = 0;
    const alreadyPast = new Date(Date.now() - 60_000).toISOString();
    const h = createHarness({
      routers: [makeRouter("router-main")],
      onPendingItems: async () => {
        calls += 1;
        return {
          pendingQuestions: [],
          pendingSetupRequests: [makeSetup("env-skew", "router-main", alreadyPast)],
        };
      },
    });
    try {
      await h.service.load();
      await flush();
      assert.equal(calls, 1);

      // First check fires after ~250ms, sees same past expiresAt, then backs off to >= 30s
      // instead of looping at 4 req/sec.
      await new Promise((resolve) => setTimeout(resolve, 650));
      assert.equal(calls, 2);
    } finally {
      h.service.dispose();
    }
  });

  it("does not create an orphan routerViews entry when dismissing a question on an unloaded Router", async () => {
    const h = createHarness({
      routers: [makeRouter("router-main"), makeRouter("router-unloaded")],
      initialTabId: "router-main",
      onPendingItems: async () => ({
        pendingQuestions: [makeQuestion("rep-unloaded", "router-unloaded", "Unloaded?")],
        pendingSetupRequests: [],
      }),
    });
    try {
      await h.service.load();
      await flush();
      assert.equal(h.service.store.routerViews["router-unloaded"], undefined);
      assert.equal(h.service.store.pendingQuestions.length, 1);

      await h.service.dismissQuestion("rep-unloaded", { routerConversationId: "router-unloaded" });
      assert.equal(h.service.store.pendingQuestions.length, 0);
      assert.equal(h.service.store.routerViews["router-unloaded"], undefined);
      assert.equal(h.tabsStore.pendingQuestions["router-unloaded"], undefined);
    } finally {
      h.service.dispose();
    }
  });

  describe("answering from a Needs you card", () => {
    type Answer = AssistantApiPort["answerQuestion"];
    const accepted = (routerConversationId: string, inputId: string, state = "queued") =>
      ({ routerConversationId, queuedInput: { inputId, threadId: routerConversationId, state } }) as Awaited<ReturnType<Answer>>;
    const answered = (service: ReturnType<typeof createHarness>["service"]) =>
      service.store.locallyAnsweredQuestions["router-other"]?.["rep-1"];
    const lost = () => new DokodClientError("lost", 0, "NETWORK", true);

    async function withQuestion(
      api: Partial<AssistantApiPort>,
      run: (h: ReturnType<typeof createHarness>, pendingReads: () => number) => Promise<void>,
    ) {
      let reads = 0;
      const h = createHarness({
        routers: [makeRouter("router-main"), makeRouter("router-other")],
        initialTabId: "router-main",
        onPendingItems: async () => {
          reads += 1;
          return { pendingQuestions: [makeQuestion("rep-1", "router-other")], pendingSetupRequests: [] };
        },
        api,
      });
      try {
        await h.service.load();
        await flush();
        await run(h, () => reads);
      } finally {
        h.service.dispose();
      }
    }

    it("sends the option to the Router that asked, keeps the item until accepted, and ignores a second pick", async () => {
      const calls: unknown[][] = [];
      let accept = () => {};
      await withQuestion({
        answerQuestion: (routerId, replyId, option, inputId) => {
          calls.push([routerId, replyId, option.id, option.label]);
          return new Promise((resolve) => { accept = () => resolve(accepted(routerId, inputId)); });
        },
      }, async ({ service, tabsStore }) => {
        const first = service.answerPendingQuestion("router-other", "rep-1", "yes");
        assert.deepEqual({ ...service.store.answeringQuestionOptionIds }, { "rep-1": "yes" });
        assert.equal(answered(service), undefined);
        await service.answerPendingQuestion("router-other", "rep-1", "yes");
        await service.dismissQuestion("rep-1", { routerConversationId: "router-other" });
        assert.equal(service.store.pendingQuestions.length, 1);
        accept();
        await first;
        assert.deepEqual(calls, [["router-other", "rep-1", "yes", "Yes"]]);
        assert.equal(answered(service), "Yes");
        assert.equal(tabsStore.pendingQuestions["router-other"], undefined);
        assert.deepEqual({ ...service.store.answeringQuestionOptionIds }, {});
        assert.equal(tabsStore.activeTabId, "router-main");
      });
    });

    it("reopens the options and re-reads the list when Server refuses the answer", async () => {
      let receipts = 0;
      await withQuestion({
        answerQuestion: async () => { throw new DokodServerError("settled", 200, "FAILED_PRECONDITION"); },
        queuedInput: async () => { receipts += 1; throw new Error("unexpected"); },
      }, async ({ service }, pendingReads) => {
        const before = pendingReads();
        await service.answerPendingQuestion("router-other", "rep-1", "yes");
        await flush();
        assert.equal(answered(service), undefined);
        assert.deepEqual({ ...service.store.answeringQuestionOptionIds }, {});
        assert.equal(receipts, 0);
        assert.equal(pendingReads(), before + 1);
      });
    });

    it("settles a lost response by the input's own receipt", async () => {
      for (const [state, answer] of [["queued", "Yes"], ["canceled", undefined], ["", undefined]] as const) {
        let sent = "";
        await withQuestion({
          answerQuestion: async (_routerId, _replyId, _option, inputId) => { sent = inputId; throw lost(); },
          queuedInput: async (inputId) => {
            assert.equal(inputId, sent);
            if (!state) throw lost();
            return accepted("router-other", inputId, state).queuedInput;
          },
        }, async ({ service }) => {
          await service.answerPendingQuestion("router-other", "rep-1", "yes");
          await flush();
          assert.equal(answered(service), answer, state || "no receipt");
          assert.deepEqual({ ...service.store.answeringQuestionOptionIds }, {});
        });
      }
    });
  });

});
