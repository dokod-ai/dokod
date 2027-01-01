import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type {
  ConversationReference,
  ConversationSnapshot,
  RouterConversationContext,
  RouterConversationPage,
} from "@dokod/sdk";
import type { ConversationReadPort } from "../../agent/contract.ts";
import type { AssistantApiPort, AssistantHomePayload, ThreadFactory, ThreadResources } from "../ports/assistant.ts";
import type { Assistant, AssistantAccount, AssistantDraftController, RouterReply, GuestConversation } from "../contract.ts";
import type { HandoffListController } from "../../handoffs/contract.ts";
import type { ThreadSettingsService } from "../../threads/contract.ts";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function useDokodI18n(){return {t};} export function formatLocaleDateTime(v){return String(v ?? '');}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast = Object.assign(() => '1', { error(){}, success(){}, info(){}, warning(){}, dismiss(){} });";
const LAST_SCREEN_STUB_URL =
  "data:text/javascript,export function captureAssistantPreviewWriteLease(){return null;} export function clearAccountAssistantLastScreenPreview(){} export function invalidateAssistantLastScreenCache(){} export function onAssistantLastScreenCacheInvalidated(){return () => {};} export function scheduleAssistantPreviewCommit(){} export function amendAssistantPreview(){} export function latestAssistantPreview(){return null;} export function peekPrefetchedAssistantLastScreenPreview(){return { settled: true, value: null };} export function prefetchAssistantLastScreenPreview(){return Promise.resolve(null);}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/assistantLastScreenCache")) {
      return { url: LAST_SCREEN_STUB_URL, shortCircuit: true };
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
const { AssistantService } = await import("./assistant-service.ts");
const { RouterConversationsService } = await import("./router-conversations-service.ts");
const { projectPublishedReplies } = await import("../../agent/domain/publishedReplies.ts");

function makeAccount(): AssistantAccount {
  return {
    id: "acc-1",
    store: proxy({ phase: "signed_in" as const }),
    signOut() {},
  } as unknown as AssistantAccount;
}

function makeDraft(): AssistantDraftController {
  return {
    store: proxy({
      phase: "ready" as const,
      computerId: "comp-1",
      agentKey: "codex",
      modelSourceId: "src-1",
      model: "gpt-5",
      attachments: [],
      sending: false,
      error: "",
    }),
    retain: async () => {},
    refresh: async () => {},
    confirmSubmission() {},
    dispose() {},
  } as unknown as AssistantDraftController;
}

function makeHandoffs(): HandoffListController & {
  merged: Array<{ id: string; handoffIds: string[] }>;
  invalidated: Array<{ id: string; scope: unknown }>;
  refreshed: string[];
} {
  const merged: Array<{ id: string; handoffIds: string[] }> = [];
  const invalidated: Array<{ id: string; scope: unknown }> = [];
  const refreshed: string[] = [];
  const staleSet = new Set<string>();
  const byRouter = new Map<string, { handoffs: any[]; runLinks: any[] }>();
  return {
    merged,
    invalidated,
    refreshed,
    store: proxy({ handoffs: [], runLinks: [], loading: false, error: "" }),
    select() {},
    snapshot(id: string) {
      return byRouter.get(id) ?? { handoffs: [], runLinks: [] };
    },
    merge(id: string, _scope: unknown, data: { handoffs: any[]; runLinks: any[] }) {
      merged.push({ id, handoffIds: data.handoffs.map((h) => h.handoffId) });
      byRouter.set(id, { handoffs: [...data.handoffs], runLinks: [...data.runLinks] });
    },
    invalidate(id: string, scope: unknown) {
      staleSet.add(id);
      invalidated.push({ id, scope });
    },
    request() {
      return false;
    },
    stale(id: string) {
      return staleSet.has(id);
    },
    refresh: async (id: string) => {
      staleSet.delete(id);
      refreshed.push(id);
    },
    forget() {},
    dispose() {},
  } as unknown as HandoffListController & {
    merged: Array<{ id: string; handoffIds: string[] }>;
    invalidated: Array<{ id: string; scope: unknown }>;
    refreshed: string[];
  };
}

function makeAssistantState(routerId: string): Assistant {
  const now = "2026-12-23T00:00:00Z";
  return {
    routers: [
      {
        routerConversationId: routerId,
        title: "Main",
        userTitleSet: false,
        computerId: "comp-1",
        agentKey: "codex",
        modelSourceId: "src-1",
        model: "gpt-5",
        runningRunId: "",
        queuedInputs: 0,
        setupState: "ready",
        status: "active",
        createdAt: now,
        updatedAt: now,
      },
    ],
    routersNextAfter: "",
    mainRouterConversationId: routerId,
    setupState: "ready",
    setupAvailable: false,
    routerProfile: null,
    routerProfileState: "uninitialized",
    bindings: [],
    pendingReports: [],
  };
}

function makeReply(overrides: Partial<RouterReply> & { id: string }): RouterReply {
  return {
    routerConversationId: "router-1",
    runId: "",
    inputId: "",
    kind: "proactive_suggestion",
    origin: "proactive_suggestion",
    text: "Suggestion",
    channel: "web",
    connectionId: "",
    createdAt: "2026-12-23T00:00:00Z",
    ...overrides,
  };
}

function makeGuest(overrides: Partial<GuestConversation> & { threadId: string }): GuestConversation {
  return {
    channel: "feishu",
    senderId: "u-1",
    displayName: "Visitor",
    runCount: 1,
    createdAt: "2026-12-23T00:00:00Z",
    ...overrides,
  };
}

function createHarness(options?: {
  homeMessages?: ConversationSnapshot["messages"];
  extraCanonicalReferences?: ConversationSnapshot["messages"];
  homeReplies?: RouterReply[];
  homePendingQuestions?: RouterReply[];
  homeGuests?: GuestConversation[];
  onObserveColdSnapshot?: boolean;
  onRouterConversation?: (
    routerId: string,
    cursor: string | undefined,
  ) => Promise<RouterConversationPage>;
  onRouterMessageContext?: (
    routerId: string,
    messageId: string,
  ) => Promise<RouterConversationPage>;
  onRouterContext?: (
    routerId: string,
    scope: { readonly references?: readonly ConversationReference[]; readonly runIds?: readonly string[] },
  ) => Promise<RouterConversationContext>;
  onReplies?: (runIds: readonly string[]) => Awaited<ReturnType<AssistantApiPort["replies"]>>;
}) {
  const routerId = "router-1";
  const agent = makeAssistantState(routerId);
  const hintHandlers = new Map<string, Set<{ apply(value: any): void; reread(): void }>>();
  const apiCalls = {
    replies: 0,
    routerConversation: [] as Array<{ id: string; cursor?: string }>,
    routerMessageContext: [] as Array<{ id: string; messageId: string }>,
    routerContext: [] as Array<{
      id: string;
      references?: readonly ConversationReference[];
      runIds?: readonly string[];
    }>,
  };

  let capturedReader: ConversationReadPort | undefined;
  const threadStore = proxy({
    thread: {
      id: routerId,
      agentComputerId: "comp-1",
      workspaceComputerId: "comp-1",
      agentKey: "codex",
      status: "open",
      createdAt: "2026-12-23T00:00:00Z",
      origin: "router",
    },
    phase: "ready" as const,
    messages: [...(options?.homeMessages ?? [])],
    runs: [] as any[],
    conversationRuns: [] as any[],
    focusedRuns: [] as any[],
    queuedInputs: [] as any[],
    pendingInputs: [] as any[],
    hasMore: false,
    text: "",
    inputBusy: false,
    switchingExecution: false,
    sendUnconfirmed: false,
    choiceAnswerEvidence: {},
    guidanceMessageQuotes: {},
    snapshotAuthoritative: true,
  });

  const threads: ThreadFactory = {
    async observe(id, _routerConversationId, signal, _opening, _viewMode, conversationReader) {
      capturedReader = conversationReader;
      if (options?.onObserveColdSnapshot && conversationReader) {
        await conversationReader.snapshot(id, undefined, signal, { viewMode: "dialogue" });
      }
      const resources: ThreadResources = {
        thread: {
          store: threadStore,
          changeText() {},
          refresh: async () => {},
          locateMessage: async () => true,
          revealMessage() {},
          configureConversationReader(reader: ConversationReadPort | null) {
            capturedReader = reader ?? undefined;
          },
          loadedReferenceMessages() {
            const out: any[] = [];
            const seen = new Set<string>();
            for (const list of [threadStore.messages, options?.extraCanonicalReferences ?? []]) {
              for (const m of list) {
                if (m.kind === "reference" && m.reference?.refKind && m.reference.refId && !seen.has(m.id)) {
                  seen.add(m.id);
                  out.push(m);
                }
              }
            }
            return out;
          },
          historicalAttachments: { peekContent: () => undefined },
          runOutputs: { file: () => null },
        } as any,
        settings: {
          store: proxy({ thread: null }),
          dispose() {},
        } as unknown as ThreadSettingsService,
        initialRead: async () => {},
        dispose() {},
      };
      return resources;
    },
    reconcileRouters() {},
    dispose() {},
  };

  const api: AssistantApiPort = {
    activeRouter: async () => agent.routers[0]!,
    listActiveRouters: async () => ({ routers: [...agent.routers], nextAfter: "" }),
    taskHandoff: async () => undefined,
    taskDialogue: async () => {
      throw new Error("unexpected taskDialogue");
    },
    originalPrompts: async () => ({}),
    guestSettings: async () => ({ enabled: false, permission: "none", requireGroupMention: true }),
    saveGuestSettings: async (_id, value) => value,
    guestParticipants: async () => ({ participants: [] }),
    get: async () => agent,
    home: async (): Promise<AssistantHomePayload> => ({
      assistant: agent,
      routerConversation: {
        id: routerId,
        status: "active",
        thread: threadStore.thread as any,
      },
      conversation: {
        thread: threadStore.thread as any,
        changeCursor: "10",
        nextHistoryCursor: "",
        hasMore: false,
        messages: [...(options?.homeMessages ?? [])],
        runs: [],
        interactions: [],
      },
      handoffs: [],
      runLinks: [],
      replies: options?.homeReplies ?? [],
      toolSettledRunIds: [],
      dispatchReceiptRunIds: [],
      guestConversations: options?.homeGuests ?? [],
      missingReferences: [],
    }),
    pendingItems: async () => ({
      pendingQuestions: options?.homePendingQuestions ?? [],
      pendingSetupRequests: [],
    }),
    initialize: async () => agent,
    replies: async (_id, _cursor, _signal, runIds) => {
      apiCalls.replies += 1;
      if (options?.onReplies) return options.onReplies(runIds ?? []);
      return { replies: [], nextCursor: "" };
    },
    routerConversation: async (id, cursor) => {
      apiCalls.routerConversation.push({ id, cursor });
      if (options?.onRouterConversation) return options.onRouterConversation(id, cursor);
      return {
        conversation: {
          thread: threadStore.thread as any,
          changeCursor: "11",
          nextHistoryCursor: "",
          hasMore: false,
          messages: [],
          runs: [],
          interactions: [],
        },
        context: {
          replies: [],
          guestConversations: [],
          handoffs: [],
          runLinks: [],
          toolSettledRunIds: [],
          dispatchReceiptRunIds: [],
          missingReferences: [],
          handoffsUnavailable: false,
        },
      };
    },
    routerMessageContext: async (id, messageId) => {
      apiCalls.routerMessageContext.push({ id, messageId });
      if (options?.onRouterMessageContext) return options.onRouterMessageContext(id, messageId);
      return {
        conversation: {
          thread: threadStore.thread as any,
          changeCursor: "11",
          nextHistoryCursor: "",
          hasMore: false,
          messages: [],
          runs: [],
          interactions: [],
        },
        context: {
          replies: [],
          guestConversations: [],
          handoffs: [],
          runLinks: [],
          toolSettledRunIds: [],
          dispatchReceiptRunIds: [],
          missingReferences: [],
          handoffsUnavailable: false,
        },
      };
    },
    routerConversationContext: async (id, scope) => {
      apiCalls.routerContext.push({ id, references: scope.references, runIds: scope.runIds });
      if (options?.onRouterContext) return options.onRouterContext(id, scope);
      return {
        replies: [],
        guestConversations: [],
        handoffs: [],
        runLinks: [],
        toolSettledRunIds: [],
        dispatchReceiptRunIds: [],
        missingReferences: [],
        handoffsUnavailable: false,
      };
    },
    archive: async () => {},
    resetMain: async () => ({
      mainRouterConversationId: "",
      setupState: "ready",
      setupAvailable: true,
      routerProfile: null,
      routerProfileState: "uninitialized",
      routers: [],
      bindings: [],
      routersNextAfter: "",
    }),
    stopRouter: async () => ({ routerRunStopped: false, routerRunId: "", stoppedWorkerThreadIds: [] }),
    rename: async () => {},
    routerProfile: async () => ({
      profile: {
        computerId: "comp-1",
        agentKey: "codex",
        modelSourceId: "src-1",
        model: "gpt-5",
        reasoningEffort: "",
        speed: "",
        compactThreshold: 0,
      },
      activeRouterCount: 1,
      runningRouterCount: 0,
      primaryUsageLimitedUntil: "",
      backupUsageLimitedUntil: "",
    }),
    saveRouterProfile: async (input) => ({
      profile: {
        computerId: input.computerId,
        agentKey: input.agentKey,
        modelSourceId: input.modelSourceId,
        model: input.model,
        reasoningEffort: input.reasoningEffort ?? "",
        speed: input.speed ?? "",
        compactThreshold: Number(input.compactThreshold ?? 0),
        backup: input.backup ?? null,
      },
      activeRouterCount: 1,
      runningRouterCount: 0,
      primaryUsageLimitedUntil: "",
      backupUsageLimitedUntil: "",
    }),
    sendRecovery: async () => {
      throw new Error("unexpected sendRecovery");
    },
    queuedInput: async () => {
      throw new Error("unexpected queuedInput");
    },
    createAndSend: async () => {
      throw new Error("unexpected createAndSend");
    },
    unbind: async () => {},
  };

  const handoffs = makeHandoffs();
  const workbench = {
    onRealtimeHint(name: string, sub: { apply(value: any): void; reread(): void }) {
      let set = hintHandlers.get(name);
      if (!set) {
        set = new Set();
        hintHandlers.set(name, set);
      }
      set.add(sub);
      return () => set.delete(sub);
    },
    retainThread: () => () => {},
    setAssistantThread() {},
    setDeferredCompletionThreadIds() {},
    discardDeferredCompletionThreadIds() {},
    setCompletionReportSyncing() {},
  } as any;

  const tabs = new RouterConversationsService();
  const service = new AssistantService(
    api,
    threads,
    handoffs,
    makeAccount(),
    makeDraft(),
    tabs,
    workbench,
    undefined,
  );

  return {
    routerId,
    service,
    threadStore,
    apiCalls,
    handoffs,
    getReader: () => capturedReader,
    emitHint: (name: string, payload: any) => {
      for (const sub of hintHandlers.get(name) ?? []) sub.apply(payload);
    },
    emitReread: (name: string) => {
      for (const sub of hintHandlers.get(name) ?? []) sub.reread();
    },
    cleanup: () => service.dispose(),
  };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 10));

describe("Unified Router timeline hydration", () => {
  it("hydrates paginated snapshot and messageContext in one round trip via injected ConversationReadPort", async () => {
    const olderReply = makeReply({ id: "rep-old", text: "Older suggestion" });
    const olderGuest = makeGuest({ threadId: "guest-old", displayName: "Alice", runCount: 4 });
    const h = createHarness({
      onRouterConversation: async () => ({
        conversation: {
          thread: { id: "router-1" } as any,
          changeCursor: "20",
          nextHistoryCursor: "",
          hasMore: false,
          messages: [
            { id: "m-ref-1", threadId: "router-1", runId: "", ordinal: "5", version: "1", role: "assistant", kind: "reference", status: "completed", reference: { refKind: "router_reply", refId: "rep-old" } } as any,
            { id: "m-ref-2", threadId: "router-1", runId: "", ordinal: "6", version: "1", role: "assistant", kind: "reference", status: "completed", reference: { refKind: "guest_conversation", refId: "guest-old" } } as any,
          ],
          runs: [],
          interactions: [],
        },
        context: {
          replies: [olderReply],
          guestConversations: [olderGuest],
          handoffs: [],
          runLinks: [],
          toolSettledRunIds: ["run-settled"],
          dispatchReceiptRunIds: [],
          missingReferences: [{ refKind: "router_reply", refId: "rep-gone" }],
          handoffsUnavailable: false,
        },
      }),
    });
    try {
      await h.service.load();
      const reader = h.getReader();
      assert.ok(reader, "Router Thread must receive a ConversationReadPort");
      await reader.snapshot("router-1", "cursor-1", new AbortController().signal, { viewMode: "dialogue" });

      const view = h.service.store.routerViews["router-1"];
      assert.equal(view?.replies.find((r) => r.id === "rep-old")?.text, "Older suggestion");
      assert.equal(view?.guestConversations.find((g) => g.threadId === "guest-old")?.runCount, 4);
      assert.deepEqual(view?.missingReferences, [{ refKind: "router_reply", refId: "rep-gone" }]);
      assert.deepEqual(view?.toolSettledRunIds, ["run-settled"]);
      assert.equal(h.apiCalls.replies, 0);
    } finally {
      h.cleanup();
    }
  });

  it("batch-hydrates newly arriving live reference items and supports retry after hydration failure", async () => {
    let failFirst = true;
    const h = createHarness({
      onRouterContext: async (_id, scope) => {
        if (failFirst) {
          failFirst = false;
          throw new Error("temporary network outage");
        }
        assert.deepEqual(scope.references, [
          { refKind: "router_reply", refId: "rep-live" },
          { refKind: "guest_conversation", refId: "guest-live" },
        ]);
        return {
          replies: [makeReply({ id: "rep-live", text: "Live suggestion" })],
          guestConversations: [makeGuest({ threadId: "guest-live", displayName: "Bob", runCount: 2 })],
          handoffs: [],
          runLinks: [],
          toolSettledRunIds: [],
          dispatchReceiptRunIds: [],
          missingReferences: [],
          handoffsUnavailable: false,
        };
      },
    });
    try {
      await h.service.load();
      h.threadStore.messages = [
        { id: "m-1", threadId: "router-1", runId: "", ordinal: "10", version: "1", role: "assistant", kind: "reference", status: "completed", reference: { refKind: "router_reply", refId: "rep-live" } } as any,
        { id: "m-2", threadId: "router-1", runId: "", ordinal: "11", version: "1", role: "assistant", kind: "reference", status: "completed", reference: { refKind: "guest_conversation", refId: "guest-live" } } as any,
      ];
      await flush();

      assert.ok(h.service.store.routerViews["router-1"]?.referenceHydrationErrors?.["router_reply\u0000rep-live"]);
      assert.ok(h.service.store.routerViews["router-1"]?.referenceHydrationErrors?.["guest_conversation\u0000guest-live"]);
      assert.equal(h.service.store.routerViews["router-1"]?.replies.length, 0);

      h.service.retryHydrateReferences("router-1");
      await flush();

      const view = h.service.store.routerViews["router-1"];
      assert.deepEqual(view?.referenceHydrationErrors, {});
      assert.equal(view?.replies.find((r) => r.id === "rep-live")?.text, "Live suggestion");
      assert.equal(view?.guestConversations.find((g) => g.threadId === "guest-live")?.displayName, "Bob");
      assert.equal(h.apiCalls.routerContext.length, 2);
    } finally {
      h.cleanup();
    }
  });

  for (const order of ["reference item first", "push first"] as const) {
    it(`shows an IM reply once when the Run repeats it as its closing text (${order})`, async () => {
      const text = "The connection works; the Inbox status is out of date.";
      const reply = makeReply({ id: "rep-im", runId: "run-im", kind: "reply", origin: "im", channel: "feishu", text });
      let replied = false;
      // Like the Server: Runs whose closing text is hidden are returned only for the Run IDs asked.
      const suppressed = (runIds: readonly string[] = []) => runIds.filter((id) => replied && id === "run-im");
      const h = createHarness({
        onReplies: (runIds) => ({
          replies: replied ? [reply] : [],
          suppressedNativeReplyRunIds: suppressed(runIds),
          nextCursor: "",
        }),
        onRouterContext: async (_id, scope) => ({
          replies: [reply],
          guestConversations: [],
          handoffs: [],
          runLinks: [],
          toolSettledRunIds: [],
          suppressedNativeReplyRunIds: suppressed(scope.runIds),
          dispatchReceiptRunIds: [],
          missingReferences: [],
          handoffsUnavailable: false,
        }),
      });
      const deliverReferenceItem = () => {
        h.threadStore.messages = [
          ...h.threadStore.messages,
          { id: "m-ref", threadId: "router-1", runId: "run-im", ordinal: "2", version: "1", role: "system", kind: "reference", status: "completed", reference: { refKind: "router_reply", refId: "rep-im" } } as any,
        ];
      };
      const deliverPush = () => h.emitHint("dokod.router.state.changed", {
        resource: "replies",
        routerConversationId: "router-1",
        replyId: "rep-im",
      });
      try {
        await h.service.load();
        // The new Run is read once as it starts, before it has replied.
        h.threadStore.conversationRuns = [{ run: { id: "run-im", state: "running" } }];
        await flush();
        assert.equal(h.apiCalls.replies, 1);
        replied = true;
        for (const deliver of order === "push first"
          ? [deliverPush, deliverReferenceItem]
          : [deliverReferenceItem, deliverPush]) {
          deliver();
          await flush();
        }
        h.threadStore.messages = [
          ...h.threadStore.messages,
          { id: "m-native", threadId: "router-1", runId: "run-im", ordinal: "3", version: "1", role: "assistant", kind: "text", status: "completed", textBody: { text } } as any,
        ];
        await flush();

        const view = h.service.store.routerViews["router-1"]!;
        const shown = projectPublishedReplies(
          h.threadStore.messages,
          h.threadStore.conversationRuns,
          view.replies,
          view.suppressedNativeReplyRunIds,
        );
        assert.deepEqual(shown.channelReplies.map((item: any) => item.id), ["rep-im"]);
        assert.deepEqual(shown.messages.filter((item) => item.kind === "text").map((item) => item.id), []);
      } finally {
        h.cleanup();
      }
    });
  }

  it("handles targeted replyId and guestThreadId RouterStateChanged hints without full refreshes", async () => {
    const pendingQuestion = makeReply({
      id: "q-1",
      kind: "question",
      origin: "question",
      text: "Approve deploy?",
      question: {
        id: "qid-1",
        interactionId: "",
        prompt: "Approve deploy?",
        options: [],
        pending: true,
        kind: "owner_decision",
        decisionState: "pending",
      },
    });
    const guest = makeGuest({ threadId: "guest-1", runCount: 1 });
    const h = createHarness({
      homeReplies: [pendingQuestion],
      homePendingQuestions: [pendingQuestion],
      homeGuests: [guest],
      onRouterContext: async (_id, scope) => {
        if (scope.references?.some((r) => r.refKind === "router_reply" && r.refId === "q-1")) {
          return {
            replies: [
              {
                ...pendingQuestion,
                question: { ...pendingQuestion.question!, pending: false, decisionState: "replied", answerText: "Yes" },
              },
            ],
            guestConversations: [],
            handoffs: [],
            runLinks: [],
            toolSettledRunIds: [],
            dispatchReceiptRunIds: [],
            missingReferences: [],
            handoffsUnavailable: false,
          };
        }
        return {
          replies: [],
          guestConversations: [{ ...guest, runCount: 5 }],
          handoffs: [],
          runLinks: [],
          toolSettledRunIds: [],
          dispatchReceiptRunIds: [],
          missingReferences: [],
          handoffsUnavailable: false,
        };
      },
    });
    try {
      await h.service.load();
      assert.equal(h.service.store.pendingQuestions?.length, 1);

      // 1. Targeted reply hint settles question in place and removes it from pendingQuestions.
      h.emitHint("dokod.router.state.changed", {
        resource: "replies",
        routerConversationId: "router-1",
        replyId: "q-1",
      });
      await flush();

      assert.equal(h.apiCalls.replies, 0, "must not fall back to full api.replies");
      assert.equal(h.service.store.routerViews["router-1"]?.replies[0]?.question?.pending, false);
      assert.equal(h.service.store.routerViews["router-1"]?.replies[0]?.question?.answerText, "Yes");
      assert.equal(h.service.store.pendingQuestions?.length, 0);

      // 2. Targeted guest hint refreshes only the loaded guest entry.
      h.emitHint("dokod.router.state.changed", {
        resource: "replies",
        routerConversationId: "router-1",
        guestThreadId: "guest-1",
      });
      await flush();

      assert.equal(h.service.store.routerViews["router-1"]?.guestConversations[0]?.runCount, 5);

      // 3. Unloaded guest hint performs zero network requests.
      const beforeCalls = h.apiCalls.routerContext.length;
      h.emitHint("dokod.router.state.changed", {
        resource: "replies",
        routerConversationId: "router-1",
        guestThreadId: "guest-unloaded",
      });
      await flush();

      assert.equal(h.apiCalls.routerContext.length, beforeCalls);
    } finally {
      h.cleanup();
    }
  });

  it("never regresses a settled question on out-of-order response and preserves referenceMessageId", async () => {
    const pendingQuestion = makeReply({
      id: "q-race",
      kind: "question",
      origin: "question",
      text: "Approve?",
      referenceMessageId: "ref-msg-q-race",
      question: {
        id: "qid-race",
        interactionId: "",
        prompt: "Approve?",
        options: [],
        pending: true,
        kind: "owner_decision",
        decisionState: "pending",
      },
    });
    let releaseSlowPage!: () => void;
    const slowPage = new Promise<void>((resolve) => {
      releaseSlowPage = resolve;
    });
    const h = createHarness({
      homeReplies: [pendingQuestion],
      homePendingQuestions: [pendingQuestion],
      onRouterConversation: async () => {
        await slowPage;
        return {
          conversation: {
            thread: { id: "router-1" } as any,
            changeCursor: "21",
            nextHistoryCursor: "",
            hasMore: false,
            messages: [],
            runs: [{ run: { id: "run-q" } as any, guidance: [], interactions: [] }],
            interactions: [],
          },
          context: {
            replies: [{ ...pendingQuestion, referenceMessageId: undefined }],
            guestConversations: [],
            handoffs: [],
            runLinks: [],
            toolSettledRunIds: [],
            dispatchReceiptRunIds: [],
            missingReferences: [],
            handoffsUnavailable: true,
          },
        };
      },
      onRouterContext: async () => ({
        replies: [
          {
            ...pendingQuestion,
            referenceMessageId: undefined,
            question: { ...pendingQuestion.question!, pending: false, decisionState: "replied", answerText: "Ship it" },
          },
        ],
        guestConversations: [],
        handoffs: [],
        runLinks: [],
        toolSettledRunIds: [],
        dispatchReceiptRunIds: [],
        missingReferences: [],
        handoffsUnavailable: false,
      }),
    });
    try {
      await h.service.load();
      const reader = h.getReader()!;
      const olderPagePromise = reader.snapshot("router-1", "cursor-old", new AbortController().signal, { viewMode: "dialogue" });

      // Newer targeted refresh settles the question while the older page read is still in flight.
      h.emitHint("dokod.router.state.changed", {
        resource: "replies",
        routerConversationId: "router-1",
        replyId: "q-race",
      });
      await flush();

      assert.equal(h.service.store.routerViews["router-1"]?.replies[0]?.question?.pending, false);
      assert.equal(h.service.store.routerViews["router-1"]?.replies[0]?.referenceMessageId, "ref-msg-q-race");
      assert.equal(h.service.store.pendingQuestions?.length, 0);

      // Slow stale snapshot arrives with pending=true — must NOT regress the settled question,
      // and handoffsUnavailable=true must actively trigger handoff recovery.
      releaseSlowPage();
      await olderPagePromise;
      await flush();

      const view = h.service.store.routerViews["router-1"];
      assert.equal(view?.replies[0]?.question?.pending, false);
      assert.equal(view?.replies[0]?.question?.answerText, "Ship it");
      assert.equal(view?.replies[0]?.referenceMessageId, "ref-msg-q-race");
      assert.equal(h.service.store.pendingQuestions?.length, 0);
      assert.equal(h.handoffs.refreshed.includes("router-1"), true, "handoffsUnavailable triggers active handoff recovery");
    } finally {
      h.cleanup();
    }
  });

  it("preserves per-reference errors across partial batch failures and re-hydrates cached live tail on reconnect", async () => {
    const h = createHarness({
      extraCanonicalReferences: [
        { id: "m-live-tail", threadId: "router-1", runId: "", ordinal: "99", version: "1", role: "system", kind: "reference", status: "completed", reference: { refKind: "router_reply", refId: "rep-tail" } } as any,
      ],
      onRouterContext: async (_id, scope) => {
        if (scope.references?.some((r) => r.refId === "rep-fail")) {
          throw new Error("batch-1 failed");
        }
        return {
          replies: (scope.references ?? [])
            .filter((r) => r.refKind === "router_reply")
            .map((r) => makeReply({ id: r.refId, text: `ok:${r.refId}` })),
          guestConversations: [],
          handoffs: [],
          runLinks: [],
          toolSettledRunIds: [],
          dispatchReceiptRunIds: [],
          missingReferences: [],
          handoffsUnavailable: false,
        };
      },
    });
    try {
      await h.service.load();
      // Batch 1 fails for rep-fail.
      h.threadStore.messages = [
        { id: "m-fail", threadId: "router-1", runId: "", ordinal: "1", version: "1", role: "system", kind: "reference", status: "completed", reference: { refKind: "router_reply", refId: "rep-fail" } } as any,
      ];
      await flush();
      assert.ok(h.service.store.routerViews["router-1"]?.referenceHydrationErrors?.["router_reply\u0000rep-fail"]);

      // Batch 2 succeeds for rep-ok; rep-fail's retry error MUST remain intact.
      h.threadStore.messages = [
        ...h.threadStore.messages,
        { id: "m-ok", threadId: "router-1", runId: "", ordinal: "2", version: "1", role: "system", kind: "reference", status: "completed", reference: { refKind: "router_reply", refId: "rep-ok" } } as any,
      ];
      await flush();
      const errors = h.service.store.routerViews["router-1"]?.referenceHydrationErrors ?? {};
      assert.ok(errors["router_reply\u0000rep-fail"], "Batch 2 success must not clear Batch 1 retry UI");
      assert.equal(errors["router_reply\u0000rep-ok"], undefined);

      // Reconnect reread must also re-hydrate cached live-tail references not in threadStore.messages.
      h.emitReread("dokod.router.state.changed");
      await flush();
      assert.equal(
        h.apiCalls.routerContext.some((c) => c.references?.some((r) => r.refId === "rep-tail")),
        true,
        "reconnect reread must cover cached live-tail references via loadedReferenceMessages()",
      );
    } finally {
      h.cleanup();
    }
  });
});
