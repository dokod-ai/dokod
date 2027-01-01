import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it, type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key, args){return key;} export function useDokodI18n(){return {t};} export function formatLocaleDateTime(v){return String(v ?? '');}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast = Object.assign(() => '1', { error(key) {globalThis.__locateToasts?.push(['error',key]);}, success() {}, info(key) {globalThis.__locateToasts?.push(['info',key]);}, warning() {}, dismiss() {} });";
const LAST_SCREEN_STUB_URL =
  "data:text/javascript,export function captureAssistantPreviewWriteLease(accountId){return globalThis.__testPreviewStub?.commit ? {accountId,epoch:1} : null;} export function clearAccountAssistantLastScreenPreview(){} export function invalidateAssistantLastScreenCache(){} export function onAssistantLastScreenCacheInvalidated(){return () => {};} export function scheduleAssistantPreviewCommit(lease,build){globalThis.__testPreviewStub?.commit?.(build());} export function amendAssistantPreview(){} export function latestAssistantPreview(){return null;} export function peekPrefetchedAssistantLastScreenPreview(){return globalThis.__testPreviewStub?.peek?.() ?? { settled: true, value: null };} export function prefetchAssistantLastScreenPreview(){return globalThis.__testPreviewStub?.prefetch?.() ?? Promise.resolve(null);}";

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

const { DokodClientError, DokodServerError } = await import("@dokod/sdk");
const { proxy, subscribe } = await import("valtio/vanilla");
const { AssistantService } = await import("./assistant-service.ts");
const { HandoffListService } = await import("../../handoffs/application/handoffs-service.ts");
const { backgroundReadMinIntervalMs } = await import("./background-read-pacing.ts");
const { AssistantLastScreenPreviewService } = await import("./assistant-last-screen-preview-service.ts");
const { RouterConversationsService } = await import("./router-conversations-service.ts");
const { ComputerDirectoryService } = await import("../../computer-directory/application/computerDirectoryService.ts");
const {
  BOOT_PREVIEW_DRAFT_KEY,
  ComposerDraftStore,
  routerDraftKey,
  threadDraftKey,
} = await import("../../../shared/chat/composerDraftStore.ts");
const { readStoredDraft } = await import("../../../shared/chat/composerDraftPersistence.ts");
const { needsTaskConversationReply, revealTaskConversationTarget } = await import("../domain/taskConversationTarget.ts");
const { AssistantTimeZoneService } = await import("./time-zone-service.ts");
const { setLocalReadCacheAccount } = await import("../../../shared/localReadCache.ts");
const { threadReadHighWaterStore } = await import("../../../shared/chat/threadReadPosition.ts");
const { createThreadUnreadAssistantReplyTracker } = await import("../../../shared/chat/unreadAssistantReplyState.ts");
const { ASSISTANT_TABS_STORAGE_KEY_PREFIX } = await import("../../../shared/assistantBootPrefs.ts");

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => map.clear(),
    entries: () => Object.fromEntries(map),
  };
}

function makeRouterSummary(id: string, title = id) {
  return {
    routerConversationId: id,
    title,
    userTitleSet: false,
    computerId: "computer-1",
    agentKey: "codex",
    modelSourceId: "src-1",
    model: "gpt-5",
    status: "active" as const,
    runningRunId: "",
    queuedInputs: 0,
    setupState: "ready",
    createdAt: "2026-12-12T00:00:00Z",
    updatedAt: "2026-12-12T00:00:00Z",
    version: "1",
  };
}

function makeAssistantState(
  routers: ReturnType<typeof makeRouterSummary>[],
  mainId = "rc-main",
  routersNextAfter = "",
) {
  return {
    mainRouterConversationId: mainId,
    routers,
    routersNextAfter,
    bindings: [],
    setupAvailable: true,
    setupState: "ready",
    routerProfile: null as import("@dokod/sdk").AssistantRouterProfile | null,
    routerProfileState: "uninitialized" as import("@dokod/sdk").AssistantRouterProfileStatus,
    pendingReports: [],
  };
}

function makeHomePayload(
  assistantState: ReturnType<typeof makeAssistantState>,
  routerId: string,
  marker: string,
) {
  return {
    assistant: assistantState,
    routerConversation: { id: routerId, status: "active", thread: null },
    conversation: {
      thread: { id: routerId, origin: "router", title: marker },
      messages: [],
      runs: [],
      hasMore: false,
    },
    handoffs: [{ handoffId: `hf-${marker}`, routerConversationId: routerId, taskThreadId: `task-${marker}`, title: marker }],
    runLinks: [{ routerRunId: `run-${marker}`, taskThreadId: `task-${marker}` }],
    replies: [{ id: `rep-${marker}`, routerConversationId: routerId, kind: "reply", createdAt: "2026-12-12T01:00:00Z" }],
    guestConversations: [{ threadId: `guest-${marker}`, createdAt: "2026-12-12T01:00:00Z" }],
  };
}

function createTestHarness(options: {
  readonly tasks?: Record<string, unknown>;
  readonly accountId?: string;
  readonly savedTabs?: Record<string, unknown>;
  /** Other browser storage present when the page starts. */
  readonly initialStorage?: Record<string, string>;
  readonly explicitUrlRouterId?: string;
  readonly realPreview?: boolean;
  readonly onHome: (routerConversationId: string | undefined) => Promise<unknown>;
  readonly pendingDialogue?: (id: string) => Promise<unknown> | undefined;
  readonly onHandoffs?: (id: string) => Promise<readonly unknown[]>;
  readonly onGet?: () => Promise<unknown>;
  readonly onActiveRouter?: (id: string) => Promise<unknown>;
  readonly onListActiveRouters?: (after: string) => Promise<unknown>;
  readonly onChannelPermissions?: (connectionId: string, refresh?: boolean) => Promise<unknown>;
  readonly onStartSlackOAuth?: (options: unknown) => Promise<unknown>;
  readonly onUpdateTelegramSettings?: (connectionId: string, settings: unknown, signal: AbortSignal) => Promise<unknown>;
  readonly onRepairTelegramWebhook?: (connectionId: string, signal: AbortSignal, options?: { readonly takeOver?: boolean }) => Promise<unknown>;
  readonly onReplies?: (id: string, runIds?: readonly string[], signal?: AbortSignal) => Promise<unknown>;
  readonly cachedRunIds?: Record<string, string[]>;
  readonly onRouterDialogue?: (id: string, signal: AbortSignal, cursor?: string) => Promise<unknown>;
  readonly onStopRouter?: (id: string) => Promise<unknown>;
  readonly onResetMain?: (id: string) => Promise<Assistant | void>;
  readonly onRouterConversation?: (id: string, cursor?: string) => Promise<unknown>;
  /** A real computer directory in place of the default double. */
  readonly computers?: unknown;
}) {
  const accountId = options.accountId ?? "acc-1";
  const storage = createMemoryStorage({
    ...options.initialStorage,
    ...(options.savedTabs
      ? { [ASSISTANT_TABS_STORAGE_KEY_PREFIX + accountId]: JSON.stringify(options.savedTabs) }
      : {}),
  });
  const prevLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
  (globalThis as { localStorage?: unknown }).localStorage = storage;
  // This page's own session storage; every harness is a new page.
  const pageStorage = createMemoryStorage();
  const prevSessionStorage = (globalThis as { sessionStorage?: unknown }).sessionStorage;
  (globalThis as { sessionStorage?: unknown }).sessionStorage = pageStorage;

  const calls = {
    home: [] as Array<string | undefined>,
    get: 0,
    replies: [] as string[],
    handoffReads: [] as Array<{ id: string; runIds: readonly string[]; taskThreadIds: readonly string[] }>,
    initialReads: [] as string[],
    observed: [] as Array<{ threadId: string; routerId: string; hasOpening: boolean }>,
    activeRouters: [] as string[],
    listedRouterPages: [] as string[],
    addedFiles: [] as string[],
    composerEdits: [] as string[],
    dismissedPreview: 0,
    threadSends: 0,
    directoryLoads: 0,
    computerRefreshes: [] as string[],
    externalStops: 0,
    stopRouters: [] as string[],
    previewRefreshes: [] as string[],
    threadRefreshes: 0,
    threadFocuses: 0,
    insertedQuotes: [] as Array<{ payload: unknown; options?: { readonly label?: string } }>,
    revealed: [] as Array<{ id: string; terms?: readonly string[] }>,
  };

  const tabs = new RouterConversationsService(accountId);
  const handoffs = new HandoffListService({
    async listSnapshot(id, { runIds = [], taskThreadIds = [] }) {
      calls.handoffReads.push({ id, runIds: [...runIds], taskThreadIds: [...taskThreadIds] });
      return { handoffs: [...await options.onHandoffs?.(id) ?? []] as never[], runLinks: [] };
    },
    chain: async () => ({ handoffs: [], runLinks: [] }),
    get: async () => null,
    locate: async () => null,
  });

  const draft = {
    store: proxy({
      text: "",
      error: "",
      selection: { computerId: "computer-1", agentKey: "codex", modelSourceId: "src-1", model: "gpt-5" },
      attachments: [],
    }),
    pendingSubmission: null,
    computerless: false,
    canSubmit: true,
    retain: async () => {},
    refresh: async () => {},
    changeText(text: string) { draft.store.text = text; },
    addFiles() {},
    beginSubmission: () => null,
    confirmSubmission() {},
    rejectSubmission() {},
    dispose() {},
  };

  const threads = {
    pendingDialogue: options.pendingDialogue,
    async observe(threadId: string, routerConversationId: string, _signal: AbortSignal, opening?: unknown) {
      calls.observed.push({ threadId, routerId: routerConversationId, hasOpening: Boolean(opening) });
      const threadStore = proxy({
        thread: { id: threadId, origin: "router", status: "open", readOnlyReason: "" },
        messages: (opening as { messages?: unknown[] })?.messages ?? [],
        runs: (opening as { runs?: unknown[] })?.runs ?? [],
        conversationRuns: (options.cachedRunIds?.[threadId] ?? []).map(id => ({ run: { id } })),
        pendingInputs: [],
        queuedInputs: [],
        guidanceMessageQuotes: {},
        phase: "ready",
        text: readStoredDraft(threadDraftKey(threadId), accountId).text,
        attachments: [] as unknown[],
        replyTo: null as unknown,
        draftMessageQuotes: {},
        websiteComments: [] as unknown[],
        hasActiveRun: false,
        inputBusy: false,
        historyFocus: null,
      });
      return {
        thread: {
          store: threadStore,
          changeText(v: string, composerEdit = false) {
            threadStore.text = v;
            if (composerEdit) calls.composerEdits.push(v);
          },
          addFiles(files: File[]) { calls.addedFiles.push(...files.map((file) => file.name)); },
          clearReply() { threadStore.replyTo = null; },
          focusComposer() { calls.threadFocuses += 1; },
          insertComposerMention(markdown: string) {
            threadStore.text += markdown;
            return true;
          },
          insertMessageQuote(payload: unknown, options?: { readonly label?: string }) {
            calls.insertedQuotes.push({ payload, options });
            return true;
          },
          revealMessage(id: string, terms?: readonly string[]) { calls.revealed.push({ id, terms }); },
          refresh: async () => {},
          noteExternalStopRequested() { calls.externalStops += 1; },
          send: async (_mode: string, options: { onAccepted?: () => void; onRejected?: (draftRestored: boolean) => void }) => {
            calls.threadSends++;
            if (options.onAccepted) options.onAccepted();
          },
          sendTextPreservingDraft: () => true,
        },
        settings: { store: proxy({ thread: null }), load: async () => {} },
        initialRead: async () => { calls.initialReads.push(threadId); },
        dispose() {},
      };
    },
    reconcileRouters() {},
    dispose() {},
  };

  const api = {
    routerProfile: async () => ({ profile: null }),
    routerDialogue: options.onRouterDialogue,
    ...(options.onRouterConversation ? { routerConversation: options.onRouterConversation } : {}),
    home: async (_signal: AbortSignal, routerConversationId?: string) => {
      calls.home.push(routerConversationId);
      return options.onHome(routerConversationId);
    },
    get: async () => {
      calls.get += 1;
      if (options.onGet) return options.onGet();
      throw new Error("unexpected api.get fallback");
    },
    listActiveRouters: async (after: string) => {
      calls.listedRouterPages.push(after);
      if (options.onListActiveRouters) return options.onListActiveRouters(after);
      return { routers: [], nextAfter: "" };
    },
    activeRouter: async (id: string) => {
      calls.activeRouters.push(id);
      if (options.onActiveRouter) return options.onActiveRouter(id);
      throw new DokodServerError("not found", 200, "NOT_FOUND");
    },
    replies: async (id: string, _after: string, signal: AbortSignal, runIds?: readonly string[]) => {
      calls.replies.push(id);
      if (options.onReplies) return options.onReplies(id, runIds, signal);
      return { replies: [], nextCursor: "" };
    },
    channelPermissions: async (
      connectionId: string,
      _signal: AbortSignal,
      opts?: { readonly refresh?: boolean },
    ) => {
      if (options.onChannelPermissions) {
        return options.onChannelPermissions(connectionId, opts?.refresh);
      }
      return { connectionId, channel: "feishu", missingScopes: [], updateUrl: "" };
    },
    updateTelegramSettings: async (connectionId: string, settings: unknown, signal: AbortSignal) => {
      if (!options.onUpdateTelegramSettings) throw new Error("unexpected Telegram settings change");
      return options.onUpdateTelegramSettings(connectionId, settings, signal);
    },
    repairTelegramWebhook: async (connectionId: string, signal: AbortSignal, opts?: { readonly takeOver?: boolean }) => {
      if (!options.onRepairTelegramWebhook) throw new Error("unexpected Telegram webhook repair");
      return options.onRepairTelegramWebhook(connectionId, signal, opts);
    },
    startSlackOAuth: options.onStartSlackOAuth,
    createAndSend: async () => ({
      routerConversationId: "rc-side",
      queuedInput: { threadId: "rc-side", state: "queued", runId: "run-side" },
    }),
    stopRouter: async (id: string) => {
      calls.stopRouters.push(id);
      if (options.onStopRouter) return options.onStopRouter(id);
      return { routerRunStopped: false, routerRunId: "", stoppedWorkerThreadIds: [] };
    },
    resetMain: async (id: string) => {
      const custom = await options.onResetMain?.(id);
      if (custom) return custom;
      const base = options.onGet ? await options.onGet() : assistant;
      return {
        ...base,
        routers: base.routers.filter(r => r.routerConversationId !== id),
        mainRouterConversationId: base.mainRouterConversationId === id ? "" : base.mainRouterConversationId,
        setupAvailable: base.mainRouterConversationId === id ? true : base.setupAvailable,
      };
    },
  };

  const preview = options.realPreview ? new AssistantLastScreenPreviewService(accountId, tabs, options.explicitUrlRouterId) : {
    store: proxy({ preview: null }),
    markAuthoritativeReady() {},
    markAuthoritativeFailed() {},
    dismissForLostAccess() {
      calls.dismissedPreview += 1;
    },
  };

  const hintHandlers = new Map<string, Set<{ apply: (payload: unknown) => void; reread: () => void }>>();
  const taskList = proxy({ sections: {
    completed: { ids: [] as string[] }, active: { ids: [] as string[] },
  } });
  const workbench = {
    store: proxy({ threadsById: options.tasks ?? {} }),
    management: { store: { directory: { phase: "loading" } } },
    computers: (options.computers ?? {
      store: proxy({ directory: { synced: false, computers: [] as Array<{ computerId: string; status: string }> } }),
      async load() { calls.directoryLoads += 1; },
      async refreshComputer(id: string) { calls.computerRefreshes.push(id); return null; },
    }) as {
      store: { directory: { synced: boolean; computers: Array<{ computerId: string; status: string }> } };
    },
    taskProgress: {
      store: taskList,
      refreshPreview: (id: string) => { calls.previewRefreshes.push(id); },
    },
    refreshThreads: async () => { calls.threadRefreshes += 1; },
    location: { surface: "home" as const },
    onRealtimeHint(name: string, sub: { apply: (payload: unknown) => void; reread: () => void }) {
      let set = hintHandlers.get(name);
      if (!set) {
        set = new Set();
        hintHandlers.set(name, set);
      }
      set.add(sub);
      return () => {
        set?.delete(sub);
      };
    },
  };
  const emitHint = (name: string, payload: unknown) => {
    for (const sub of [...(hintHandlers.get(name) ?? [])]) {
      sub.apply(payload);
    }
  };
  const emitReread = (name: string) => {
    for (const sub of [...(hintHandlers.get(name) ?? [])]) {
      sub.reread();
    }
  };

  const service = new AssistantService(
    api as never,
    threads as never,
    handoffs as never,
    { id: accountId } as never,
    draft as never,
    tabs,
    workbench as never,
    undefined,
    preview as never,
    options.explicitUrlRouterId ?? "",
  );

  return {
    service,
    directory: workbench.computers.store.directory,
    draft,
    taskList,
    tabs,
    storage,
    pageStorage,
    calls,
    emitHint,
    emitReread,
    cleanup() {
      service.dispose();
      tabs.dispose();
      if (preview instanceof AssistantLastScreenPreviewService) preview.dispose();
      (globalThis as { localStorage?: unknown }).localStorage = prevLocalStorage;
      (globalThis as { sessionStorage?: unknown }).sessionStorage = prevSessionStorage;
    },
  };
}

describe("AssistantService boot Home recovery (main / valid side / invalid side / page-2 side)", () => {
  it("default main conversation claims default home(undefined) with zero duplicate reads", async () => {
    const main = makeRouterSummary("rc-main", "Main");
    const side = makeRouterSummary("rc-side", "Side");
    const state = makeAssistantState([main, side], "rc-main");

    const harness = createTestHarness({
      savedTabs: {
        mainId: "rc-main",
        openTabOrder: ["rc-main", "rc-side"],
        activeTabId: "rc-main",
      },
      onHome: async (id) => {
        assert.equal(id, undefined, "main boot must call home(undefined) to claim HTML early fetch");
        return makeHomePayload(state, "rc-main", "main");
      },
    });
    try {
      await harness.service.load();
      assert.deepEqual(harness.calls.home, [undefined]);
      assert.equal(harness.calls.get, 0);
      assert.equal(harness.calls.replies.length, 0);
      assert.equal(harness.calls.handoffReads.length, 0);
      assert.deepEqual(harness.calls.observed, [
        { threadId: "rc-main", routerId: "rc-main", hasOpening: true },
      ]);
      assert.equal(harness.service.store.selectedRouterConversationId, "rc-main");
      assert.equal(harness.service.store.replies.length, 1);
      assert.equal(harness.service.store.guestConversations.length, 1);
    } finally {
      harness.cleanup();
    }
  });

  it("still resolves saved side tab and claims api.home after refreshBindings() hydrated agent on a subpage", async () => {
    const main = makeRouterSummary("rc-main", "Main");
    const side = makeRouterSummary("rc-side", "Side");
    const state = makeAssistantState([main, side], "rc-main");

    const harness = createTestHarness({
      savedTabs: {
        mainId: "rc-main",
        openTabOrder: ["rc-main", "rc-side"],
        activeTabId: "rc-side",
      },
      onGet: async () => state,
      onHome: async (id) => {
        assert.equal(id, "rc-side", "must request saved side tab even after refreshBindings()");
        return makeHomePayload(state, "rc-side", "side");
      },
    });
    try {
      await harness.service.refreshBindings();
      assert.equal(harness.calls.get, 1);
      assert.equal(harness.service.store.homeReady, false);

      await harness.service.load();
      assert.deepEqual(harness.calls.home, ["rc-side"]);
      assert.equal(harness.service.store.homeReady, true);
      assert.equal(harness.service.store.selectedRouterConversationId, "rc-side");
      assert.deepEqual(harness.calls.observed, [
        { threadId: "rc-side", routerId: "rc-side", hasOpening: true },
      ]);
    } finally {
      harness.cleanup();
    }
  });

  it("stages a switch-computer mention on the opened side Router when homeReady is still false after refreshBindings()", async () => {
    const main = makeRouterSummary("rc-main", "Main");
    const side = makeRouterSummary("rc-side", "Side");
    const state = makeAssistantState([main, side], "rc-main");

    const harness = createTestHarness({
      savedTabs: {
        mainId: "rc-main",
        openTabOrder: ["rc-main"],
        activeTabId: "rc-main",
      },
      onGet: async () => state,
      onHome: async (id) => makeHomePayload(state, id || "rc-main", id || "rc-main"),
    });
    try {
      await harness.service.refreshBindings();
      assert.equal(harness.service.store.homeReady, false);

      assert.equal(
        await harness.service.openRouterThread("rc-side", { signal: new AbortController().signal }),
        "opened",
      );
      harness.service.stageMention("[@Task](mention://agent-session/t-1?scopeId=dokod) Move this task:");
      await harness.service.load();

      assert.equal(harness.service.store.homeReady, true);
      assert.equal(harness.service.store.selectedRouterConversationId, "rc-side");
      assert.equal(
        harness.service.routerResources("rc-side")?.thread.store.text,
        "[@Task](mention://agent-session/t-1?scopeId=dokod) Move this task: ",
      );
      assert.equal(harness.service.routerResources("rc-main"), null);
    } finally {
      harness.cleanup();
    }
  });

  it("archived or unauthorized side conversation falls back smoothly to default main Home without waterfall", async () => {
    const main = makeRouterSummary("rc-main", "Main");
    const state = makeAssistantState([main], "rc-main");

    for (const errorReason of ["NOT_FOUND", "PERMISSION_DENIED"] as const) {
      const harness = createTestHarness({
        savedTabs: {
          mainId: "rc-main",
          openTabOrder: ["rc-main", "rc-stale"],
          activeTabId: "rc-stale",
        },
        onHome: async (id) => {
          if (id === "rc-stale") {
            throw new DokodServerError("unavailable", 200, errorReason);
          }
          return makeHomePayload(state, "rc-main", "main");
        },
      });
      try {
        await harness.service.load();
        assert.deepEqual(harness.calls.home, ["rc-stale", undefined]);
        assert.equal(harness.calls.get, 0);
        assert.equal(harness.calls.dismissedPreview, 1);
        assert.equal(harness.calls.replies.length, 0);
        assert.equal(harness.calls.handoffReads.length, 0);
        assert.equal(harness.service.store.selectedRouterConversationId, "rc-main");
        assert.deepEqual(harness.calls.observed, [
          { threadId: "rc-main", routerId: "rc-main", hasOpening: true },
        ]);
      } finally {
        harness.cleanup();
      }
    }
  });

  it("beyond-page-1 side conversation resolves activeRouter and reuses direct Home payload", async () => {
    const main = makeRouterSummary("rc-main", "Main");
    const page2Side = makeRouterSummary("rc-page2", "Page 2 Side");
    const state = makeAssistantState([main], "rc-main", "cursor-page-2");

    const harness = createTestHarness({
      explicitUrlRouterId: "rc-page2",
      onHome: async (id) => {
        assert.equal(id, "rc-page2");
        return makeHomePayload(state, "rc-page2", "page2");
      },
      onActiveRouter: async (id) => {
        assert.equal(id, "rc-page2");
        return page2Side;
      },
    });
    try {
      await harness.service.load();
      assert.deepEqual(harness.calls.home, ["rc-page2"]);
      assert.deepEqual(harness.calls.activeRouters, ["rc-page2"]);
      assert.equal(harness.calls.replies.length, 0);
      assert.equal(harness.calls.handoffReads.length, 0);
      assert.equal(harness.service.store.selectedRouterConversationId, "rc-page2");
      assert.deepEqual(harness.calls.observed, [
        { threadId: "rc-page2", routerId: "rc-page2", hasOpening: true },
      ]);
    } finally {
      harness.cleanup();
    }
  });

  it("preserves explicit URL target across transient UNAVAILABLE failure so Retry still opens the targeted conversation", async () => {
    const main = makeRouterSummary("rc-main", "Main");
    const side = makeRouterSummary("rc-side-7", "Side 7");
    const state = makeAssistantState([main, side], "rc-main");
    let attempts = 0;

    const harness = createTestHarness({
      explicitUrlRouterId: "rc-side-7",
      savedTabs: {
        mainId: "rc-main",
        openTabOrder: ["rc-main", "rc-side-7"],
        activeTabId: "rc-main",
      },
      onHome: async (id) => {
        attempts += 1;
        if (attempts === 1) {
          throw new DokodServerError("temporarily unavailable", 200, "UNAVAILABLE");
        }
        assert.equal(id, "rc-side-7", "retry after UNAVAILABLE must still request explicit URL target");
        return makeHomePayload(state, "rc-side-7", "side7");
      },
    });
    try {
      await harness.service.load();
      assert.equal(harness.service.store.phase, "failed");
      assert.deepEqual(harness.calls.home, ["rc-side-7"]);

      // User clicks Retry (service.refresh()) -> must NOT fall back to main.
      await harness.service.refresh();
      assert.equal(harness.service.store.phase, "ready");
      assert.deepEqual(harness.calls.home, ["rc-side-7", "rc-side-7"]);
      assert.equal(harness.service.store.selectedRouterConversationId, "rc-side-7");
      assert.deepEqual(harness.calls.observed, [
        { threadId: "rc-side-7", routerId: "rc-side-7", hasOpening: true },
      ]);
    } finally {
      harness.cleanup();
    }
  });

});

describe("AssistantService preview choice cache", () => {
  function loadPreview(t: TestContext, home: unknown, tasks = {}) {
    const committed = Promise.withResolvers<import("../../../shared/assistantLastScreenCacheSchema").AssistantLastScreenPreview>();
    globalThis.__testPreviewStub = { commit: committed.resolve };
    const harness = createTestHarness({ onHome: async () => home, tasks });
    t.after(() => {
      harness.cleanup();
      delete globalThis.__testPreviewStub;
    });
    return harness.service.load().then(() => committed.promise);
  }

  function homeWithChoices() {
    const home = makeHomePayload(makeAssistantState([makeRouterSummary("rc-main")]), "rc-main", "preview");
    const messages = ["working", "waiting", "restarted", "direct"].map((id, index) => ({
      id, threadId: "rc-main", runId: id, ordinal: String(index + 1), version: "1",
      kind: "text", role: "assistant", status: "completed",
      semantics: { userVisibleAssistantResponse: true },
      textBody: { text: id + "\n```choices\nContinue\n```" },
    }));
    return {
      ...home, replies: [], handoffs: [],
      conversation: { ...home.conversation, messages },
      runLinks: [
        { routerRunId: "working", taskThreadId: "task-a", relation: "report" },
        { routerRunId: "waiting", taskThreadId: "task-b", relation: "question" },
        { routerRunId: "restarted", taskThreadId: "task-c", relation: "report" },
        { routerRunId: "direct", taskThreadId: "task-c", relation: "dispatch" },
      ],
    };
  }

  it("drops stale reports while keeping waiting and dispatch choices", { timeout: 5000 }, async t => {
    const cached = await loadPreview(t, homeWithChoices(), {
      "task-a": { id: "task-a", status: "open", currentRunState: "running" },
      "task-b": { id: "task-b", status: "open", progress: { state: "waiting" } },
    });
    assert.deepEqual(cached.messages.map(m => [m.text, m.choices]), [
      ["working", undefined], ["waiting", ["Continue"]],
      ["restarted", undefined], ["direct", ["Continue"]],
    ]);
  });

  it("uses reply links and keeps pending questions when the task directory still shows running", async t => {
    const home = homeWithChoices();
    const cached = await loadPreview(t, {
      ...home,
      runLinks: [],
      handoffs: [{
        handoffId: "h1", routerConversationId: "rc-main", taskThreadId: "task-a", phase: "submitted",
      }],
      replies: [
        { id: "report", routerConversationId: "rc-main", runId: "working", handoffId: "h1", kind: "reply" },
        { id: "question", routerConversationId: "rc-main", runId: "waiting", taskThreadId: "task-b",
          kind: "question", question: { pending: true } },
      ],
    }, { "task-b": { id: "task-b", status: "open", currentRunState: "running" } });
    assert.deepEqual(cached.messages.slice(0, 2).map(m => [m.text, m.choices]), [
      ["working", undefined], ["waiting", ["Continue"]],
    ]);
  });

});

describe("AssistantLastScreenPreviewService explicit URL target matching", () => {
  it("does not activate a cached preview for main when the URL explicitly targets a different side conversation", async () => {
    const prevStorage = (globalThis as { localStorage?: unknown }).localStorage;
    (globalThis as { localStorage?: unknown }).localStorage = createMemoryStorage({
      [`${ASSISTANT_TABS_STORAGE_KEY_PREFIX}acc-1`]: JSON.stringify({
        mainId: "rc-main",
        openTabOrder: ["rc-main", "rc-side-7"],
        activeTabId: "rc-main",
      }),
    });
    const mainPreview = {
      schemaVersion: 1,
      epoch: 1,
      accountId: "acc-1",
      routerConversationId: "rc-main",
      threadId: "rc-main",
      agentKey: "codex",
      title: "Main",
      isMain: true,
      savedAt: Date.now(),
      messages: [],
    };
    const sidePreview = {
      ...mainPreview,
      routerConversationId: "rc-side-7",
      threadId: "rc-side-7",
      title: "Side 7",
      isMain: false,
      messages: [
        { id: "with-pills", role: "assistant", ordinal: "1", text: "Pick", choices: ["Proceed"] },
        { id: "streaming", role: "assistant", status: "running", ordinal: "2", text: "Still working" },
        { id: "empty", role: "assistant", ordinal: "3", text: "No options", choices: [] },
      ],
    };

    try {
      const tabs = new RouterConversationsService("acc-1");
      assert.equal(tabs.store.activeTabId, "rc-main");

      // Cached preview is rc-main, but URL explicitly requests rc-side-7 -> MUST NOT activate preview!
      (globalThis as { __testPreviewStub?: unknown }).__testPreviewStub = {
        peek: () => ({ settled: true, value: mainPreview }),
      };
      const mismatched = new AssistantLastScreenPreviewService("acc-1", tabs, "rc-side-7");
      assert.equal(mismatched.store.status, "idle");
      assert.equal(mismatched.store.preview, null);
      mismatched.dispose();

      // Async IDB path with mismatched preview must also settle back to idle without activating.
      (globalThis as { __testPreviewStub?: unknown }).__testPreviewStub = {
        peek: () => ({ settled: false, value: null }),
        prefetch: async () => mainPreview,
      };
      const asyncMismatched = new AssistantLastScreenPreviewService("acc-1", tabs, "rc-side-7");
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(asyncMismatched.store.status, "idle");
      assert.equal(asyncMismatched.store.preview, null);
      asyncMismatched.dispose();

      // When cached preview DOES match explicit URL target rc-side-7, it activates cleanly.
      (globalThis as { __testPreviewStub?: unknown }).__testPreviewStub = {
        peek: () => ({ settled: true, value: sidePreview }),
      };
      const matched = new AssistantLastScreenPreviewService("acc-1", tabs, "rc-side-7");
      assert.equal(matched.store.status, "preview");
      assert.equal(matched.store.preview?.routerConversationId, "rc-side-7");
      matched.markAuthoritativeReady({ threadId: "rc-side-7", routerConversationId: "rc-side-7" });
      const baseline = matched.store.handedOffBaseline;
      assert.deepEqual(baseline?.messages.map(m => m.id), ["with-pills", "streaming", "empty"]);
      assert.deepEqual(baseline?.choiceMessageIds, ["with-pills"]);
      matched.dispose();
    } finally {
      delete (globalThis as { __testPreviewStub?: unknown }).__testPreviewStub;
      (globalThis as { localStorage?: unknown }).localStorage = prevStorage;
    }
  });
});

describe("AssistantTimeZoneService deferred sync pre-send guarantee", () => {
});

describe("AssistantService kept Router retainThread lifecycle", () => {
  it("retains cached Router threads across tab switches and releases pins on archive and dispose", async () => {
    const accountId = "acc-retain-router";
    const prevStorage = (globalThis as { localStorage?: unknown }).localStorage;
    (globalThis as { localStorage?: unknown }).localStorage = createMemoryStorage();
    const retainedCounts = new Map<string, number>();
    const retainThread = (id: string) => {
      retainedCounts.set(id, (retainedCounts.get(id) ?? 0) + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const next = (retainedCounts.get(id) ?? 0) - 1;
        if (next > 0) retainedCounts.set(id, next);
        else retainedCounts.delete(id);
      };
    };

    const mainRouter = makeRouterSummary("rc-main", "Main");
    const sideRouter = makeRouterSummary("rc-side", "Side");
    const assistantState = makeAssistantState([mainRouter, sideRouter], "rc-main");
    const tabs = new RouterConversationsService(accountId);
    const handoffs = new HandoffListService({
      listSnapshot: async () => ({ handoffs: [], runLinks: [] }),
      chain: async () => ({ handoffs: [], runLinks: [] }),
      get: async () => null,
      locate: async () => null,
    });
    const draft = {
      store: proxy({
        text: "",
        computerless: false,
        canSubmit: true,
        selection: { computerId: "computer-1", agentKey: "codex", modelSourceId: "src-1", model: "gpt-5" },
        attachments: [],
      }),
      pendingSubmission: null,
      computerless: false,
      canSubmit: true,
      retain: async () => {},
      refresh: async () => {},
      changeText() {},
      addFiles() {},
      beginSubmission: () => null,
      confirmSubmission() {},
      rejectSubmission() {},
        dispose() {},
    };
    const threads = {
      async observe(threadId: string) {
        const threadStore = proxy({
          thread: { id: threadId, origin: "router", readOnlyReason: "" },
          messages: [],
          runs: [],
          conversationRuns: [],
          phase: "ready",
          text: "",
          inputBusy: false,
          historyFocus: null,
        });
        return {
          thread: {
            store: threadStore,
            changeText(v: string) { threadStore.text = v; },
            focusComposer() {},
            refresh: async () => {},
            send: async () => {},
            sendTextPreservingDraft: () => true,
          },
          settings: { store: proxy({ thread: null }), load: async () => {} },
          initialRead: async () => {},
          dispose() {},
        };
      },
      reconcileRouters() {},
      dispose() {},
    };
    const api = {
      home: async (_signal: AbortSignal, routerConversationId?: string) => {
        const target = routerConversationId === "rc-side" ? sideRouter : mainRouter;
        return makeHomePayload(assistantState, target.routerConversationId, target.title);
      },
      get: async () => assistantState,
      activeRouter: async (id: string) => (id === "rc-side" ? sideRouter : mainRouter),
      replies: async () => ({ replies: [], nextCursor: "" }),
      archive: async () => {},
    };
    const workbenchStub = {
      location: { surface: "home" as const },
      onRealtimeHint: () => () => {},
      peekLoadedThread: () => null,
      peekPrefetchedSnapshot: () => null,
      retainThread,
    };

    const service = new AssistantService(
      api as never,
      threads as never,
      handoffs as never,
      { id: accountId } as never,
      draft as never,
      tabs,
      workbenchStub as never,
      undefined,
      undefined,
      "",
    );

    try {
      await service.load();
      assert.equal(retainedCounts.get("rc-main"), 1);

      // Switch to side tab: main router stays cached in routerContexts and pinned!
      service.selectTab("rc-side");
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
      assert.equal(retainedCounts.get("rc-main"), 1);
      assert.equal(retainedCounts.get("rc-side"), 1);

      // Archiving side tab immediately evicts its routerContext and releases its pin.
      await service.archiveTab("rc-side");
      assert.equal(retainedCounts.has("rc-side"), false);
      assert.equal(retainedCounts.get("rc-main"), 1);
    } finally {
      service.dispose();
      (globalThis as { localStorage?: unknown }).localStorage = prevStorage;
    }
    // Disposing AssistantService releases all remaining Router retain pins.
    assert.equal(retainedCounts.size, 0);
  });

  it("removes reset main router from state.agent and releases retainThread immediately even if refresh fails", async () => {
    const prevStorage = (globalThis as { localStorage?: unknown }).localStorage;
    const storage = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    };

    const accountId = "acc-reset-main-refresh-fail";
    const retainedCounts = new Map<string, number>();
    const retainThread = (id: string) => {
      retainedCounts.set(id, (retainedCounts.get(id) ?? 0) + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const next = (retainedCounts.get(id) ?? 0) - 1;
        if (next > 0) retainedCounts.set(id, next);
        else retainedCounts.delete(id);
      };
    };

    const mainRouter = makeRouterSummary("rc-main", "Main");
    const sideRouter = makeRouterSummary("rc-side", "Side");
    const assistantState = makeAssistantState([mainRouter, sideRouter], "rc-main");
    const tabs = new RouterConversationsService(accountId);
    const handoffs = new HandoffListService({
      listSnapshot: async () => ({ handoffs: [], runLinks: [] }),
      chain: async () => ({ handoffs: [], runLinks: [] }),
      get: async () => null,
      locate: async () => null,
    });
    const draft = {
      store: proxy({
        text: "",
        computerless: false,
        canSubmit: true,
        selection: { computerId: "computer-1", agentKey: "codex", modelSourceId: "src-1", model: "gpt-5" },
        attachments: [],
      }),
      pendingSubmission: null,
      computerless: false,
      canSubmit: true,
      retain: async () => {},
      refresh: async () => {},
      changeText() {},
      addFiles() {},
      beginSubmission: () => null,
      confirmSubmission() {},
      rejectSubmission() {},
        dispose() {},
    };
    const threads = {
      async observe(threadId: string) {
        const threadStore = proxy({
          thread: { id: threadId, origin: "router", readOnlyReason: "" },
          messages: [],
          runs: [],
          conversationRuns: [],
          phase: "ready",
          text: "",
          inputBusy: false,
          historyFocus: null,
        });
        return {
          thread: {
            store: threadStore,
            changeText(v: string) { threadStore.text = v; },
            focusComposer() {},
            refresh: async () => {},
            send: async () => {},
            sendTextPreservingDraft: () => true,
          },
          settings: { store: proxy({ thread: null }), load: async () => {} },
          initialRead: async () => {},
          dispose() {},
        };
      },
      reconcileRouters() {},
      dispose() {},
    };
    let failReads = false;
    const api = {
      home: async (_signal: AbortSignal, routerConversationId?: string) => {
        if (failReads) throw new Error("network down");
        const target = routerConversationId === "rc-side" ? sideRouter : mainRouter;
        return makeHomePayload(assistantState, target.routerConversationId, target.title);
      },
      get: async () => {
        if (failReads) throw new Error("network down");
        return assistantState;
      },
      activeRouter: async (id: string) => (id === "rc-side" ? sideRouter : mainRouter),
      replies: async () => ({ replies: [], nextCursor: "" }),
      resetMain: async (id: string) => ({
        ...assistantState,
        routers: assistantState.routers.filter(r => r.routerConversationId !== id),
        mainRouterConversationId: "",
        setupAvailable: true,
        setupState: "ready",
      }),
    };
    const workbenchStub = {
      location: { surface: "home" as const },
      onRealtimeHint: () => () => {},
      peekLoadedThread: () => null,
      peekPrefetchedSnapshot: () => null,
      retainThread,
    };

    const service = new AssistantService(
      api as never,
      threads as never,
      handoffs as never,
      { id: accountId } as never,
      draft as never,
      tabs,
      workbenchStub as never,
      undefined,
      undefined,
      "",
    );

    try {
      await service.load();
      service.selectTab("rc-side");
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
      assert.equal(retainedCounts.get("rc-main"), 1);
      assert.equal(retainedCounts.get("rc-side"), 1);

      const revisionBefore = service.store.routerThreadRevision;
      failReads = true;
      await service.resetMain();

      // Even though refresh() failed, rc-main is immediately removed from state.agent,
      // open tabs, routerResources, and its retainThread pin is released so AssistantPage
      // unmounts the hidden old main pane and releases its own pin without waiting for refresh.
      assert.equal(service.store.agent?.mainRouterConversationId, "");
      assert.deepEqual(
        service.store.agent?.routers.map((r) => r.routerConversationId),
        ["rc-side"],
      );
      assert.equal(tabs.store.openTabOrder.includes("rc-main"), false);
      assert.equal(service.routerResources("rc-main"), null);
      assert.ok(service.store.routerThreadRevision > revisionBefore);
      assert.equal(retainedCounts.has("rc-main"), false);
      assert.equal(retainedCounts.get("rc-side"), 1);
    } finally {
      service.dispose();
      (globalThis as { localStorage?: unknown }).localStorage = prevStorage;
    }
    assert.equal(retainedCounts.size, 0);
  });
});

it("appends a task mention to the unsent local draft once and leaves other tabs untouched", async () => {
  const state = makeAssistantState([makeRouterSummary("main")], "main");
  const { service, tabs, cleanup } = createTestHarness({
    onHome: async () => makeHomePayload(state, "main", "main"),
  });
  try {
    await service.load();
    assert.equal(await service.createDraftTab("new", new AbortController().signal), true);
    const id = tabs.store.activeTabId;
    service.changeText("原来的正文");
    const mention = "[@任务](mention://agent-session/task?scopeId=dokod)";
    service.stageMention(mention);
    service.stageMention(mention);
    assert.equal(service.composerDraft(routerDraftKey(id)).store.text, `原来的正文 ${mention} `);
    service.selectTab("main");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(service.thread?.store.text, "");
    service.selectTab(id);
    assert.equal(service.composerDraft(routerDraftKey(id)).store.text, `原来的正文 ${mention} `);
  } finally { cleanup(); }
});

it("merges staged entries individually into the restored tab without writing to setup", async () => {
  const state = makeAssistantState([makeRouterSummary("main"), makeRouterSummary("side")], "main");
  const first = "[@一](mention://agent-session/1)";
  const second = "[@二](mention://agent-session/2)";
  const { service, draft, cleanup } = createTestHarness({
    savedTabs: { mainId: "main", activeTabId: "main", openTabOrder: ["main", "side"],
      text: { side: "原文 " + first } },
    onHome: async id => makeHomePayload(state, id || "main", "ready"),
  });
  try {
    await service.load();
    service.selectTab("side");
    service.stageMention(first);
    service.stageMention(second);
    service.stagePrompt("执行检查");
    service.stagePrompt("执行检查");
    assert.equal(draft.store.text, "");
    assert.equal(service.store.text, "");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(service.thread?.store.text, "原文 " + first + " " + second + " \n\n执行检查");
  } finally { cleanup(); }
});

it("consumes pending entries on cold fallback from a missing URL or restored tab", async () => {
  const state = makeAssistantState([makeRouterSummary("main")], "main");
  for (const explicit of [true, false]) {
    const { service, draft, cleanup } = createTestHarness({
      explicitUrlRouterId: explicit ? "gone" : "",
      savedTabs: { mainId: "main", activeTabId: explicit ? "main" : "gone", openTabOrder: ["main", "gone"] },
      onHome: async id => {
        if (id) throw new DokodServerError("gone", 200, "NOT_FOUND");
        return makeHomePayload(state, "main", "ready");
      },
    });
    try {
      const load = service.load();
      service.stagePrompt("先检查");
      service.stageMention("[@任务](mention://agent-session/1)");
      await load;
      assert.equal(service.thread?.store.text, "先检查 [@任务](mention://agent-session/1) ");
      assert.equal(draft.store.text, "");
    } finally { cleanup(); }
  }
});

it("delivers cold-start entries to setup only once Home confirms there is no conversation", async () => {
  const state = makeAssistantState([], "");
  const { service, draft, cleanup } = createTestHarness({
    onHome: async () => ({ ...makeHomePayload(state, "", "setup"), routerConversation: null, conversation: null }),
  });
  try {
    const load = service.load();
    service.stagePrompt("检查");
    service.stageMention("[@任务](mention://agent-session/1)");
    assert.equal(draft.store.text, "");
    await load;
    assert.equal(draft.store.text, "检查 [@任务](mention://agent-session/1) ");
    assert.equal(service.store.text, draft.store.text);
  } finally { cleanup(); }
});

describe("AssistantService realtime activation across refresh() and refreshBindings()", () => {
  it("activates realtime handoff and run-completion hints even when first hydrated via refresh()", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const main = makeRouterSummary("rc-main", "Main");
    const state = makeAssistantState([main], "rc-main");
    const harness = createTestHarness({
      onHome: async () => makeHomePayload(state, "rc-main", "initial"),
      onGet: async () => state,
    });
    try {
      await harness.service.refresh();
      assert.equal(harness.service.store.homeReady, true);
      assert.equal(harness.calls.handoffReads.length, 0);

      harness.emitHint("dokod.router.state.changed", {
        resource: "handoffs",
        routerConversationId: "rc-main",
      });
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(harness.calls.handoffReads.map(read => read.id), ["rc-main"]);

      t.mock.timers.tick(backgroundReadMinIntervalMs);
      harness.emitHint("dokod.thread.changed", {
        threadId: "rc-main",
        currentRunState: "completed", progress: { runId: "run-done" },
      });
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(harness.calls.handoffReads.slice(1), [{ id: "rc-main", runIds: ["run-done"], taskThreadIds: [] }]);
      assert.equal(harness.calls.get, 1);
    } finally {
      harness.cleanup();
    }
  });

  it("updates the main Agent on Computers without opening Home, including after switching to backup", async () => {
    const main = makeRouterSummary("rc-main");
    let latest = makeAssistantState([main]);
    const harness = createTestHarness({ onGet: async () => latest, onHome: async () => { throw new Error("unexpected Home bootstrap"); } });
    const tick = () => new Promise(resolve => setImmediate(resolve));
    try {
      await harness.service.preloadBindings();
      latest = makeAssistantState([{ ...main, agentKey: "claude-code" }]);
      const stop = harness.service.observeMainRouter();
      await tick();
      assert.equal(harness.service.store.agent?.routers[0]?.agentKey, "claude-code");
      latest = makeAssistantState([{ ...main, computerId: "other" }]);
      harness.emitHint("dokod.thread.changed", { threadId: "rc-main", currentRunState: "completed" });
      await tick();
      assert.equal(harness.service.store.agent?.routers[0]?.computerId, "other");
      latest = makeAssistantState([makeRouterSummary("rc-new")], "rc-new");
      harness.emitHint("dokod.router.state.changed", { resource: "current", routerConversationId: "rc-new" });
      await tick();
      assert.equal(harness.service.store.agent?.mainRouterConversationId, "rc-new");
      stop();
      const reads = harness.calls.get;
      harness.emitHint("dokod.thread.changed", { threadId: "rc-new", currentRunState: "completed" });
      await tick();
      assert.equal(harness.calls.get, reads);
      assert.equal(harness.service.store.homeReady, false);
      assert.equal(harness.calls.home.length, 0);
    } finally {
      harness.cleanup();
    }
  });

  it("keeps full Home realtime reads gated during bindings-only preload until load() runs", async () => {
    const main = makeRouterSummary("rc-main", "Main");
    const state = makeAssistantState([main], "rc-main");
    const harness = createTestHarness({
      onHome: async () => makeHomePayload(state, "rc-main", "home"),
      onGet: async () => state,
    });
    try {
      await harness.service.refreshBindings();
      assert.equal(harness.service.store.homeReady, false);
      assert.equal(harness.calls.get, 1);
      assert.equal(harness.calls.home.length, 0);

      harness.emitHint("dokod.router.state.changed", {
        resource: "handoffs",
        routerConversationId: "rc-main",
      });
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(harness.calls.handoffReads.length, 0);
      assert.equal(harness.calls.home.length, 0);

      await harness.service.load();
      assert.equal(harness.service.store.homeReady, true);

      harness.emitHint("dokod.router.state.changed", {
        resource: "handoffs",
        routerConversationId: "rc-main",
      });
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(harness.calls.handoffReads.map(read => read.id), ["rc-main"]);
    } finally {
      harness.cleanup();
    }
  });

  it("coalesces same-turn background handoffs + summaries reads into a single pass", async () => {
    const main = makeRouterSummary("rc-main", "Main");
    const state = makeAssistantState([main], "rc-main");
    const harness = createTestHarness({
      onHome: async () => makeHomePayload(state, "rc-main", "home"),
      onGet: async () => state,
    });
    try {
      await harness.service.load();
      const getBefore = harness.calls.get;
      const handoffsBefore = harness.calls.handoffReads.length;
      const repliesBefore = harness.calls.replies.length;

      // Run completion triggers both handoffs and summaries in the same turn;
      // microtask coalescing merges them into one drainReads pass.
      harness.emitHint("dokod.thread.changed", {
        threadId: "rc-main",
        currentRunState: "completed", progress: { runId: "run-done" },
      });
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(harness.calls.handoffReads.length - handoffsBefore, 1);
      assert.equal(harness.calls.get - getBefore, 1);
      assert.equal(harness.calls.replies.length, repliesBefore);
    } finally {
      harness.cleanup();
    }
  });

  it("refreshes the task rail even when the same-turn Router summary read fails", async () => {
    const main = makeRouterSummary("rc-main", "Main");
    const state = makeAssistantState([main]);
    const summary = Promise.withResolvers<unknown>();
    const newHandoff = { handoffId: "new-handoff", routerConversationId: "rc-main", taskThreadId: "new-task" };
    const harness = createTestHarness({
      onHome: async () => makeHomePayload(state, "rc-main", "home"),
      onGet: () => summary.promise,
      onHandoffs: async () => [newHandoff],
    });
    try {
      await harness.service.load();
      harness.emitHint("dokod.thread.changed", { threadId: "rc-main", currentRunState: "completed", progress: { runId: "run-done" }, });
      await new Promise(resolve => setImmediate(resolve));
      assert.ok(harness.service.store.routerViews["rc-main"]?.handoffs.some(item => item.handoffId === "new-handoff"));
      summary.reject(new Error("summary unavailable"));
      await new Promise(resolve => setImmediate(resolve));
      assert.ok(harness.service.store.routerViews["rc-main"]?.handoffs.some(item => item.handoffId === "new-handoff"));
      assert.equal(harness.service.store.error, "");
    } finally {
      harness.cleanup();
    }
  });

  it("opens the conversation when home could not read its handoffs, and reads them separately", async () => {
    const main = makeRouterSummary("rc-main", "Main");
    const state = makeAssistantState([main], "rc-main");
    const home = makeHomePayload(state, "rc-main", "home");
    const work = { handoffId: "h-1", routerConversationId: "rc-main", taskThreadId: "task-1", updatedAt: "2026-12-12T01:00:00Z" };
    const harness = createTestHarness({
      onHome: async () => ({
        ...home, handoffs: [], runLinks: [], handoffsUnavailable: true,
        conversation: { ...home.conversation, runs: [{ run: { id: "run-1", state: "completed" } }] },
      }),
      onGet: async () => state,
      onHandoffs: async () => [work],
    });
    try {
      await harness.service.load();
      assert.equal(harness.service.store.phase, "ready");
      assert.equal(harness.service.store.replies.length, 1);
      assert.deepEqual(harness.calls.handoffReads, [{ id: "rc-main", runIds: ["run-1"], taskThreadIds: [] }]);
      assert.deepEqual(harness.service.store.routerViews["rc-main"]?.handoffs, [work]);
    } finally {
      harness.cleanup();
    }
  });

  it("keeps replies and tab changes live while a missing Home handoff is loading", async () => {
    const state = makeAssistantState([makeRouterSummary("main"), makeRouterSummary("other")], "main");
    const stalled = Promise.withResolvers<readonly unknown[]>();
    const tick = () => new Promise<void>(resolve => setImmediate(resolve));
    const h = createTestHarness({
      savedTabs: { mainId: "main", activeTabId: "main", openTabOrder: ["main", "other"] },
      onHome: async id => {
        const home = makeHomePayload(state, id || "main", "home");
        return id ? home : {
          ...home, handoffs: [], runLinks: [], handoffsUnavailable: true,
          conversation: { ...home.conversation, runs: [{ run: { id: "run-1", state: "completed" } }] },
        };
      },
      onGet: async () => state,
      onHandoffs: () => stalled.promise,
    });
    try {
      const loading = h.service.load();
      await tick();
      assert.equal(h.service.store.phase, "ready");
      h.emitHint("dokod.router.state.changed", { resource: "replies", routerConversationId: "main" });
      await tick();
      assert.deepEqual(h.calls.replies, ["main"]);
      h.service.selectTab("other");
      await tick();
      assert.equal(h.service.store.currentRouterThreadId, "other");
      const work = { handoffId: "h-1", routerConversationId: "main", taskThreadId: "t", updatedAt: "2026-12-12T01:00:00Z" };
      stalled.resolve([work]);
      await loading;
      await tick();
      assert.deepEqual(h.service.store.routerViews.main?.handoffs, [work]);
      assert.equal(h.service.store.currentRouterThreadId, "other");
    } finally {
      stalled.resolve([]);
      h.cleanup();
    }
  });

  it("reads every loaded Task and Run past the first 200, including after reconnect", async () => {
    const state = makeAssistantState([makeRouterSummary("rc-main")], "rc-main");
    const h = createTestHarness({
      onHome: async () => makeHomePayload(state, "rc-main", "home"),
      onGet: async () => state,
    });
    const tick = () => new Promise<void>(resolve => setImmediate(resolve));
    const tasks = Array.from({ length: 201 }, (_, i) => ({ id: `task-${i}` }));
    const runs = Array.from({ length: 201 }, (_, i) => ({ run: { id: `run-${i}`, state: "completed" } }));
    const reads = h.calls.handoffReads;
    const assertCoverage = () => {
      assert.ok(reads.every(read => read.runIds.length + read.taskThreadIds.length <= 100));
      assert.deepEqual(new Set(reads.flatMap(read => read.runIds)), new Set(runs.map(({ run }) => run.id)));
      const loaded = new Set(reads.flatMap(read => read.taskThreadIds));
      assert.ok(tasks.every(({ id }) => loaded.has(id)));
    };
    try {
      await h.service.load();
      h.taskList.sections.completed.ids = tasks.slice(0, 200).map(({ id }) => id);
      await tick();
      h.taskList.sections.completed.ids = tasks.map(({ id }) => id);
      await tick();
      const store = h.service.routerResources("rc-main")!.thread.store as unknown as { conversationRuns: unknown[] };
      store.conversationRuns = runs;
      await tick();
      assertCoverage();
      reads.length = 0;
      h.emitReread("dokod.router.state.changed");
      await h.service.load();
      await tick();
      assertCoverage();
    } finally {
      h.cleanup();
    }
  });

  it("reads handoffs of the older Runs scrolling back loads, not of a Run that is still going", async () => {
    const main = makeRouterSummary("rc-main", "Main");
    const state = makeAssistantState([main], "rc-main");
    const harness = createTestHarness({
      onHome: async () => makeHomePayload(state, "rc-main", "home"),
      onGet: async () => state,
    });
    try {
      await harness.service.load();
      const store = harness.service.routerResources("rc-main")!.thread.store as unknown as { conversationRuns: unknown[] };
      store.conversationRuns = [{ run: { id: "run-old", state: "completed" } }, { run: { id: "run-live", state: "running" } }];
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(harness.calls.handoffReads, [{ id: "rc-main", runIds: ["run-old"], taskThreadIds: [] }]);
    } finally {
      harness.cleanup();
    }
  });

});

describe("background conversation tab unread counts", () => {
  const main = makeRouterSummary("rc-main", "Main");
  const side = makeRouterSummary("rc-side", "Side");
  const state = makeAssistantState([main, side], main.routerConversationId);
  const settle = () => new Promise(resolve => setImmediate(resolve));

  function reply(runId: string, id = runId, ordinal = 1) {
    return {
      id, runId, ordinal: String(ordinal), role: "assistant", kind: "text", status: "running",
      createdAtUnixMs: String(Date.now()), textBody: { text: "New reply" },
    };
  }

  it("keeps dispatch receipt runs out of both background counters, including explicit published replies", async () => {
    const id = side.routerConversationId;
    let dispatchReceiptRunIds: string[] = ["run-dispatch", "run-explicit"];
    const harness = createTestHarness({
      onHome: async routerId => {
        const home = makeHomePayload(state, routerId || main.routerConversationId, "home");
        if (routerId !== id) return home;
        return {
          ...home,
          conversation: {
            ...home.conversation,
            messages: [{ ...reply("run-dispatch"), status: "completed", textBody: { text: "On it." } }],
          },
          replies: [{
            id: "published", routerConversationId: id, runId: "run-explicit", origin: "explicit_reply",
            kind: "reply", text: "Checking now.", createdAt: new Date().toISOString(),
          }],
          dispatchReceiptRunIds,
        };
      },
      onGet: async () => state,
    });
    setLocalReadCacheAccount("dispatch-account");
    try {
      await harness.service.load();
      harness.emitHint("dokod.thread.changed", { threadId: id, currentRunState: "completed" });
      await settle();
      assert.equal(harness.tabs.store.replyUnreadCounts[id], undefined);
      assert.equal(harness.tabs.store.unreadCounts[id], undefined);

      dispatchReceiptRunIds = [];
      harness.emitHint("dokod.thread.changed", { threadId: id, currentRunState: "completed" });
      await settle();
      assert.equal(harness.tabs.store.replyUnreadCounts[id], 1);
      assert.equal(harness.tabs.store.unreadCounts[id], 1);
    } finally {
      harness.cleanup();
      setLocalReadCacheAccount("");
    }
  });

  it("refreshes foreground replies once when a dispatched Router Run completes", async () => {
    const id = main.routerConversationId;
    const home = makeHomePayload(state, id, "home");
    const runLinks = [{
      routerConversationId: id, routerRunId: "run-dispatch", taskThreadId: "task-1",
      handoffId: "h-1", taskRunId: "tr-1", relation: "dispatch" as const, dispatchKind: "start" as const,
    }];
    let repliesCalls = 0;
    const harness = createTestHarness({
      onHome: async () => ({ ...home, runLinks }),
      onGet: async () => state,
      onReplies: async () => {
        repliesCalls += 1;
        return { replies: [], toolSettledRunIds: [], dispatchReceiptRunIds: ["run-dispatch"], nextCursor: "" };
      },
    });
    try {
      await harness.service.load();
      repliesCalls = 0;
      harness.emitHint("dokod.thread.changed", {
        threadId: id,
        currentRunState: "completed",
        progress: { runId: "run-dispatch", section: "idle", state: "finished", lastActivityAt: new Date().toISOString() },
      });
      await settle();
      assert.equal(repliesCalls, 1);
      assert.deepEqual(harness.service.store.dispatchReceiptRunIds, ["run-dispatch"]);
      // Repeated completion hint for the same settled dispatch Run does not re-read replies.
      harness.emitHint("dokod.thread.changed", {
        threadId: id,
        currentRunState: "completed",
        progress: { runId: "run-dispatch", section: "idle", state: "finished", lastActivityAt: new Date().toISOString() },
      });
      await settle();
      assert.equal(repliesCalls, 1);
    } finally {
      harness.cleanup();
    }
  });

  it("counts distinct replies in one Run and keeps them unread across tab selection", async () => {
    let messages: ReturnType<typeof reply>[] = [];
    const harness = createTestHarness({
      onHome: async id => {
        const home = makeHomePayload(state, id || main.routerConversationId, "home");
        return id === side.routerConversationId
          ? { ...home, conversation: { ...home.conversation, messages } }
          : home;
      },
      onGet: async () => state,
    });
    const id = side.routerConversationId;
    const progress = { runId: "run-a", section: "working", state: "running", lastActivityAt: new Date().toISOString() };
    const running = () => harness.emitHint("dokod.thread.changed", { threadId: id, currentRunState: "running", progress });
    setLocalReadCacheAccount("acc-1");
    try {
      await harness.service.load();
      messages = [reply("run-a")];
      running();
      await settle();
      assert.equal(harness.tabs.store.runActivity[id], "running");
      assert.equal(harness.tabs.store.replyUnreadCounts[id], 1);

      messages = [
        reply("run-a"),
        ...Array.from({ length: 10 }, (_, index) => reply("run-a", `reply-${index}`, index + 2)),
        { ...reply("run-a", "failed", 13), status: "failed" },
        { ...reply("run-a", "canceled", 14), status: "canceled" },
        { ...reply("run-a", "commentary", 12), agentItem: {
          item: { assistantText: { phase: "ASSISTANT_PHASE_COMMENTARY" } },
        } },
      ];
      for (let offset = 0; offset < 12; offset++) {
        harness.emitHint("dokod.thread.conversation.delta", {
          threadId: id, messageId: "run-a", runId: "run-a", kind: "KIND_ASSISTANT_TEXT", text: "chunk", offset,
        });
      }
      harness.emitHint("dokod.router.state.changed", { routerConversationId: id, resource: "replies" });
      await settle();
      assert.equal(harness.tabs.store.replyUnreadCounts[id], 11);

      harness.service.selectTab(id);
      assert.equal(harness.tabs.store.activeTabId, id);
      const tracker = createThreadUnreadAssistantReplyTracker({ threadId: id });
      tracker.sync({
        messages: messages.slice(5) as unknown as Parameters<typeof tracker.sync>[0]["messages"],
        baselineReady: true,
        isActivelyFollowing: true,
        hasMoreOlder: true,
      });
      assert.equal(tracker.getDigest().count, 11);

      harness.service.selectTab(main.routerConversationId);
      assert.equal(harness.tabs.store.replyUnreadCounts[id], 11);
      tracker.markAllRead();
      assert.equal(threadReadHighWaterStore.read(id), 11);
      assert.equal(harness.tabs.store.replyUnreadCounts[id], undefined);
      harness.emitHint("dokod.router.state.changed", { routerConversationId: id, resource: "replies" });
      await settle();
      assert.equal(harness.tabs.store.replyUnreadCounts[id], undefined);
    } finally {
      harness.cleanup();
      setLocalReadCacheAccount("");
    }
  });

  it("drops settled, channel-only and folded replies while preserving owner unread across a guest input", async () => {
    const id = side.routerConversationId;
    const visible = { userVisibleAssistantResponse: true };
    const messages = [
      reply("old", "owner-unread", 2),
      { ...reply("guest", "input", 3), role: "user", input: { guestSender: { userId: "visitor" } } },
      {
        ...reply("fold", "commentary", 4),
        agentItem: { item: { assistantText: { text: "Checking...", phase: "ASSISTANT_PHASE_COMMENTARY" } } },
        semantics: { userVisibleAssistantResponse: false },
      },
      { ...reply("fold", "answer", 5), semantics: visible },
      { ...reply("settled", "done", 6), textBody: { text: "Done." } },
      reply("im", "mirror", 7),
    ];
    const conversation = {
      ...makeHomePayload(state, id, "side").conversation, messages,
      runs: [{ run: { id: "fold", state: "completed" } }],
    };
    const harness = createTestHarness({
      onHome: async routerId => routerId === id ? {
        ...makeHomePayload(state, id, "side"), conversation,
        toolSettledRunIds: ["settled"],
        suppressedNativeReplyRunIds: ["settled", "im"],
        replies: [{ id: "reply", kind: "reply", runId: "im", origin: "explicit_reply",
          text: "sent", channel: "telegram", runInputChannels: ["telegram"] }],
      } : makeHomePayload(state, main.routerConversationId, "main"),
      onRouterDialogue: async () => conversation,
    });
    setLocalReadCacheAccount("acc-1");
    try {
      await harness.service.load();
      threadReadHighWaterStore.seedIfMissing(id, 1);
      threadReadHighWaterStore.updateUnreadReplies?.(id, [["done", 6], ["mirror", 7]]);
      harness.emitHint("dokod.router.state.changed", { routerConversationId: id, resource: "replies" });
      await settle();
      const expected = [["owner-unread", 2], ["answer", 5]];
      assert.deepEqual(threadReadHighWaterStore.readUnreadReplies?.(id), expected);
      assert.equal(threadReadHighWaterStore.read(id), 1);
      harness.emitReread("dokod.thread.conversation.delta");
      await settle();
      assert.deepEqual(threadReadHighWaterStore.readUnreadReplies?.(id), expected);
    } finally {
      harness.cleanup();
      setLocalReadCacheAccount("");
    }
  });

  it("does not count background replies already read on another device", async () => {
    const id = side.routerConversationId;
    const harness = createTestHarness({
      onHome: async routerId => makeHomePayload(state, routerId || main.routerConversationId, "home"),
      onRouterDialogue: async () => ({
        ...makeHomePayload(state, id, "home").conversation,
        messages: [reply("run", "seen", 5), reply("run", "new", 6)],
        readOrdinal: "5",
      }),
    });
    setLocalReadCacheAccount("acc-1");
    try {
      await harness.service.load();
      threadReadHighWaterStore.seedIfMissing(id, 1);
      harness.emitHint("dokod.thread.conversation.delta", {
        threadId: id, messageId: "new", kind: "KIND_ASSISTANT_TEXT", text: "chunk",
      });
      await settle();
      assert.deepEqual(threadReadHighWaterStore.readUnreadReplies?.(id), [["new", 6]]);
      assert.equal(harness.tabs.store.replyUnreadCounts[id], 1);
    } finally {
      harness.cleanup();
      setLocalReadCacheAccount("");
    }
  });

  it("keeps where a background conversation starts counting out of what was read", async () => {
    const id = side.routerConversationId;
    const harness = createTestHarness({
      onHome: async routerId => makeHomePayload(state, routerId || main.routerConversationId, "home"),
      onRouterDialogue: async () => ({
        ...makeHomePayload(state, id, "home").conversation,
        messages: [reply("run", "older", 5), reply("run", "new", 6)],
      }),
    });
    setLocalReadCacheAccount("acc-1");
    const positions: unknown[] = [];
    const release = threadReadHighWaterStore.subscribeReadPosition((...move) => positions.push(move));
    try {
      await harness.service.load();
      harness.emitHint("dokod.thread.conversation.delta", {
        threadId: id, messageId: "new", kind: "KIND_ASSISTANT_TEXT", text: "chunk",
      });
      await settle();
      assert.deepEqual(threadReadHighWaterStore.readUnreadReplies?.(id), [["older", 5], ["new", 6]]);
      assert.deepEqual(positions, []);
    } finally {
      release();
      harness.cleanup();
      setLocalReadCacheAccount("");
    }
  });

  it("shares a throttle between text and progress, bounds pagination and refreshes on completion", async () => {
    const id = side.routerConversationId;
    const cursors: Array<string | undefined> = [];
    let completed = 0;
    const harness = createTestHarness({
      onHome: async routerId => {
        if (routerId === id) completed++;
        return makeHomePayload(state, routerId || main.routerConversationId, "home");
      },
      onRouterDialogue: async (_routerId, _signal, cursor) => {
        cursors.push(cursor);
        return { ...makeHomePayload(state, id, "home").conversation,
          messages: [reply("burst", "r" + cursors.length, 20 - cursors.length)],
          hasMore: cursors.length < 6, nextHistoryCursor: String(cursors.length) };
      },
    });
    setLocalReadCacheAccount("acc-1");
    try {
      await harness.service.load();
      threadReadHighWaterStore.seedIfMissing(id, 1);
      for (const messageId of ["first", "second", "third"]) {
        harness.emitHint("dokod.thread.conversation.delta", {
          threadId: id, messageId, kind: "KIND_ASSISTANT_TEXT", text: "chunk",
        });
        harness.emitHint("dokod.thread.changed", {
          threadId: id, currentRunState: "running", progress: { runId: "burst", state: "running" },
        });
        await settle();
      }
      assert.deepEqual(cursors, [undefined, "1", "2", "3", "4", "5"]);
      assert.equal(harness.tabs.store.replyUnreadCounts[id], 6);
      harness.emitHint("dokod.thread.changed", { threadId: id, currentRunState: "completed" });
      await settle();
      assert.equal(completed, 1);
    } finally {
      harness.cleanup();
      setLocalReadCacheAccount("");
    }
  });

  it("resumes a background unread gap at its original cursor and boundary after a failed batch", async () => {
    const id = side.routerConversationId;
    const cursors: Array<string | undefined> = [];
    let failed = false;
    const harness = createTestHarness({
      onHome: async routerId => makeHomePayload(state, routerId || main.routerConversationId, "home"),
      onRouterDialogue: async (_routerId, _signal, cursor) => {
        cursors.push(cursor);
        if (cursor === "3" && !failed) {
          failed = true;
          throw new Error("offline");
        }
        const index = Number(cursor ?? 0);
        return {
          ...makeHomePayload(state, id, "home").conversation,
          messages: [reply("burst", "reply-" + (9 - index), 9 - index)],
          hasMore: true,
          nextHistoryCursor: String(index + 1),
        };
      },
    });
    setLocalReadCacheAccount("acc-1");
    try {
      await harness.service.load();
      threadReadHighWaterStore.seedIfMissing(id, 3);
      // Mark the background tab as actively running so delta recovery targets it.
      harness.tabs.setRunActivity(id, "running");
      harness.emitReread("dokod.thread.conversation.delta");
      await settle();
      assert.deepEqual(cursors, [undefined, "1", "2", "3"]);
      assert.equal(harness.tabs.store.replyUnreadCounts[id], 3);

      harness.emitReread("dokod.thread.conversation.delta");
      await settle();
      assert.deepEqual(cursors, [undefined, "1", "2", "3", "3", "4", "5", "6", undefined]);
      assert.equal(harness.tabs.store.replyUnreadCounts[id], 6);
      assert.deepEqual(
        (threadReadHighWaterStore.readUnreadReplies?.(id) ?? []).map(([, ordinal]) => ordinal).sort((a, b) => a - b),
        [4, 5, 6, 7, 8, 9],
      );
    } finally {
      harness.cleanup();
      setLocalReadCacheAccount("");
    }
  });

  it("rereads only the background tabs whose conversation moved since they were last read", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const tabIds = [side.routerConversationId, "rc-idle-1", "rc-idle-2"];
    let version = "5";
    const versionOf = (id: string) => id === "rc-idle-2" ? version : "5";
    const listed = () => makeAssistantState(
      [main.routerConversationId, ...tabIds].map(id => ({ ...makeRouterSummary(id), version: versionOf(id) })),
      main.routerConversationId,
    );
    const reads: string[] = [];
    const harness = createTestHarness({
      savedTabs: {
        mainId: main.routerConversationId,
        activeTabId: main.routerConversationId,
        openTabOrder: [main.routerConversationId, ...tabIds],
      },
      onHome: async routerId => makeHomePayload(listed(), routerId || main.routerConversationId, "home"),
      onGet: async () => listed(),
      onRouterDialogue: async routerId => {
        reads.push(routerId);
        return {
          ...makeHomePayload(listed(), routerId, "home").conversation,
          changeCursor: versionOf(routerId),
          messages: versionOf(routerId) === "5" ? [] : [reply("idle-2-run", "idle-2-reply", 5)],
        };
      },
    });
    const reconnect = async () => {
      reads.length = 0;
      t.mock.timers.tick(60_000);
      harness.emitReread("dokod.thread.conversation.delta");
      harness.emitReread("dokod.thread.changed");
      for (let i = 0; i < 12; i += 1) await settle();
      return [...reads].sort();
    };
    setLocalReadCacheAccount("acc-1");
    try {
      // The service loads the watcher on demand; a cold import would miss the first reconnect.
      await import("./router-tab-unread");
      await harness.service.load();
      for (const id of tabIds) threadReadHighWaterStore.seedIfMissing(id, 1);
      assert.deepEqual(await reconnect(), [...tabIds].sort(), "a tab never read may hold older replies");
      assert.deepEqual(await reconnect(), []);
      version = "9";
      assert.deepEqual(await reconnect(), ["rc-idle-2"]);
      assert.equal(harness.tabs.store.replyUnreadCounts["rc-idle-2"], 1);
      assert.deepEqual(await reconnect(), []);
      assert.deepEqual(harness.calls.listedRouterPages, [], "the reconnect's own list is enough");
    } finally {
      harness.cleanup();
      setLocalReadCacheAccount("");
    }
  });

  it("counts new reports, waits and failures, preserves the failed light after reading, and drops archived counts", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const id = side.routerConversationId;
    let latest = state;
    const harness = createTestHarness({
      savedTabs: { openTabOrder: [main.routerConversationId, id], activeTabId: main.routerConversationId, unread: { [id]: true } },
      onHome: async routerId => makeHomePayload(latest, routerId || main.routerConversationId, "home"),
      onGet: async () => latest,
    });
    try {
      await harness.service.load();
      assert.equal(harness.tabs.store.unreadCounts[id], 1);
      const waiting = { threadId: id, currentRunState: "running", progress: {
        runId: "run-a", section: "needs_me", state: "waiting", lastActivityAt: new Date().toISOString(),
      } };
      harness.emitHint("dokod.thread.changed", waiting);
      harness.emitHint("dokod.thread.changed", waiting);
      assert.equal(harness.tabs.store.runActivity[id], "waiting");
      assert.equal(harness.tabs.store.unreadCounts[id], 2);

      const failed = { ...waiting, currentRunState: "failed", progress: { ...waiting.progress, state: "finished" } };
      harness.emitHint("dokod.thread.changed", failed);
      harness.emitHint("dokod.thread.changed", failed);
      assert.equal(harness.tabs.store.runActivity[id], "failed");
      assert.equal(harness.tabs.store.unreadCounts[id], 3);
      await settle();

      latest = { ...state, pendingReports: [{
        routerConversationId: id, taskThreadId: "task-1", taskRunId: "task-run", reportState: "pending",
      }] } as typeof state;
      t.mock.timers.tick(backgroundReadMinIntervalMs);
      harness.emitHint("dokod.router.state.changed", { routerConversationId: id, resource: "handoffs" });
      await settle();
      assert.equal(harness.tabs.store.unreadCounts[id], 4);
      harness.service.selectTab(id);
      assert.equal(harness.tabs.store.unreadCounts[id], undefined);
      assert.equal(harness.tabs.store.runActivity[id], "failed");
      harness.service.selectTab(main.routerConversationId);
      harness.emitHint("dokod.thread.changed", { ...failed, progress: { ...failed.progress, runId: "run-b" } });
      assert.equal(harness.tabs.store.unreadCounts[id], 1);

      latest = makeAssistantState([main], main.routerConversationId);
      harness.emitHint("dokod.router.state.changed", { routerConversationId: id, resource: "current" });
      await settle();
      assert.equal(harness.tabs.store.unreadCounts[id], undefined);
      assert.equal(harness.tabs.store.runActivity[id], undefined);
      assert.equal(new RouterConversationsService("acc-1").store.unreadCounts[id], undefined);
    } finally {
      harness.cleanup();
    }
  });

  it("ignores history but keeps a reply received by an in-flight read across tab changes", async () => {
    const id = side.routerConversationId;
    let resolveBackground: ((value: unknown) => void) | undefined;
    const harness = createTestHarness({
      onHome: async routerId => routerId === id && !resolveBackground
        ? new Promise(resolve => { resolveBackground = resolve; })
        : makeHomePayload(state, routerId || main.routerConversationId, "home"),
      onGet: async () => state,
    });
    setLocalReadCacheAccount("acc-1");
    try {
      await harness.service.load();
      harness.emitHint("dokod.router.state.changed", { routerConversationId: id, resource: "replies" });
      harness.service.selectTab(id);
      harness.service.selectTab(main.routerConversationId);
      const home = makeHomePayload(state, id, "side");
      const messages = [
        { ...reply("historical"), createdAtUnixMs: "0" },
        reply("arrived-during-request", "arrived-during-request", 2),
      ];
      assert.ok(resolveBackground);
      resolveBackground({ ...home, conversation: { ...home.conversation, messages } });
      await settle();
      assert.equal(harness.tabs.store.replyUnreadCounts[id], 1);
    } finally {
      harness.cleanup();
      setLocalReadCacheAccount("");
    }
  });

  it("syncs active Telegram diagnostics, preserves snapshot while refreshing, and records check errors for retry", async () => {
    const checked: Array<{ id: string; refresh: boolean | undefined }> = [];
    let resolveRefresh: ((value: unknown) => void) | undefined;
    let failNext = false;
    const withTelegram = {
      ...state,
      bindings: [
        {
          connectionId: "tg-active",
          brand: "telegram",
          displayName: "@doko_bot",
          bindingStatus: "connected",
          listenerConnected: true,
          resourceStatus: "",
          lastError: "",
        },
        {
          connectionId: "tg-pending",
          brand: "telegram",
          displayName: "@pending_bot",
          bindingStatus: "pending",
          listenerConnected: false,
          resourceStatus: "",
          lastError: "",
        },
      ],
    };
    const harness = createTestHarness({
      onHome: async routerId => makeHomePayload(withTelegram, routerId || main.routerConversationId, "tg"),
      onGet: async () => withTelegram,
      onChannelPermissions: async (connectionId, refresh) => {
        checked.push({ id: connectionId, refresh });
        if (failNext) {
          throw new DokodServerError("bot token revoked", 200, "PERMISSION_DENIED");
        }
        if (refresh) {
          return new Promise(resolve => { resolveRefresh = resolve; });
        }
        return {
          connectionId,
          channel: "telegram",
          missingScopes: [],
          updateUrl: "https://t.me/BotFather",
          telegram: {
            canReadAllGroupMessages: false,
            canJoinGroups: true,
            hasTopicsEnabled: false,
            webhookStatus: "configured",
            pendingUpdateCount: 0,
            deliveryFailing: false,
          },
        };
      },
    });
    try {
      await harness.service.preloadBindings();
      harness.service.syncChannelPermissions();
      await settle();
      assert.deepEqual(checked, [{ id: "tg-active", refresh: false }]);
      assert.equal(harness.service.store.channelPermissions["tg-active"]?.telegram?.canReadAllGroupMessages, false);
      assert.equal(harness.service.store.channelPermissions["tg-active"]?.checkErrorCode, undefined);

      const pendingRefresh = harness.service.checkChannelPermissions("tg-active", true);
      assert.equal(harness.service.store.channelPermissions["tg-active"]?.checking, true);
      assert.equal(harness.service.store.channelPermissions["tg-active"]?.telegram?.canReadAllGroupMessages, false);
      assert.ok(resolveRefresh);
      resolveRefresh({
        connectionId: "tg-active",
        channel: "telegram",
        missingScopes: [],
        updateUrl: "https://t.me/BotFather",
        telegram: {
          canReadAllGroupMessages: true,
          canJoinGroups: true,
          hasTopicsEnabled: true,
          webhookStatus: "configured",
          pendingUpdateCount: 0,
          deliveryFailing: false,
        },
      });
      await pendingRefresh;
      assert.equal(harness.service.store.channelPermissions["tg-active"]?.checking, false);
      assert.equal(harness.service.store.channelPermissions["tg-active"]?.telegram?.canReadAllGroupMessages, true);

      failNext = true;
      const silentResult = await harness.service.checkChannelPermissions("tg-active", false);
      assert.equal(silentResult, null);
      assert.equal(harness.service.store.channelPermissions["tg-active"]?.checking, false);
      assert.equal(harness.service.store.channelPermissions["tg-active"]?.checkErrorCode, "PERMISSION_DENIED");
      await assert.rejects(() => harness.service.checkChannelPermissions("tg-active", true));
    } finally {
      harness.cleanup();
    }
  });

  it("turns a Telegram setting on and lets Telegram's current state decide a failed request", async () => {
    const main = makeRouterSummary("main");
    const state = makeAssistantState([main], "main");
    const withTelegram = {
      ...state,
      bindings: [{
        connectionId: "tg-active", brand: "telegram", displayName: "@tgbot", bindingStatus: "active",
        listenerConnected: true, resourceStatus: "", lastError: "",
      }],
    };
    const telegram = { canReadAllGroupMessages: false, canJoinGroups: false, hasTopicsEnabled: false, webhookStatus: "configured" as const, pendingUpdateCount: 0, deliveryFailing: false };
    const permissions = () => ({
      connectionId: "tg-active", channel: "telegram", missingScopes: [],
      updateUrl: "https://t.me/BotFather", telegram: { ...telegram },
    });
    const sent: unknown[] = [];
    let update: () => Promise<unknown> = async () => {
      telegram.canReadAllGroupMessages = true;
      return permissions();
    };
    const harness = createTestHarness({
      onHome: async routerId => makeHomePayload(withTelegram, routerId || main.routerConversationId, "tg"),
      onGet: async () => withTelegram,
      onChannelPermissions: async () => permissions(),
      onUpdateTelegramSettings: async (_id, settings) => {
        sent.push(settings);
        return update();
      },
    });
    const shown = () => harness.service.store.channelPermissions["tg-active"];
    try {
      await harness.service.preloadBindings();
      harness.service.syncChannelPermissions();
      await settle();
      assert.deepEqual(sent, [], "opening the page must not change the bot");

      const pending = harness.service.enableTelegramSetting("tg-active", "canReadAllGroupMessages");
      assert.equal(shown()?.applying, "canReadAllGroupMessages");
      assert.equal(await harness.service.enableTelegramSetting("tg-active", "canJoinGroups"), null);
      assert.equal(await pending, true);
      assert.deepEqual(sent, [{ canReadAllGroupMessages: true }]);
      assert.equal(shown()?.telegram?.canReadAllGroupMessages, true);
      assert.equal(shown()?.applying, undefined);

      update = async () => {
        telegram.canJoinGroups = true;
        throw new DokodServerError("unavailable", 200, "UNAVAILABLE");
      };
      assert.equal(await harness.service.enableTelegramSetting("tg-active", "canJoinGroups"), true);
      assert.equal(shown()?.telegram?.canJoinGroups, true);

      update = async () => { throw new DokodServerError("refused", 200, "INVALID_ARGUMENT"); };
      assert.equal(await harness.service.enableTelegramSetting("tg-active", "hasTopicsEnabled"), false);
      assert.equal(shown()?.telegram?.hasTopicsEnabled, false);
      assert.equal(shown()?.applying, undefined);
      assert.equal(shown()?.checking, false);
    } finally {
      harness.cleanup();
    }
  });

  it("does not abort in-flight updateTelegramSettings on concurrent permission refresh or binding prune, and never resurrects pruned bindings", async () => {
    const main = makeRouterSummary("main");
    const state = makeAssistantState([main], "main");
    let bindings = [{ connectionId: "tg-active", brand: "telegram", displayName: "@tgbot", bindingStatus: "active", listenerConnected: true, resourceStatus: "", lastError: "" }];
    const updateGate = Promise.withResolvers<unknown>();
    const updateSignals: AbortSignal[] = [];
    let checkCount = 0;
    const harness = createTestHarness({
      onHome: async routerId => makeHomePayload({ ...state, bindings }, routerId || main.routerConversationId, "tg"),
      onGet: async () => ({ ...state, bindings }),
      onChannelPermissions: async () => {
        checkCount += 1;
        return { connectionId: "tg-active", channel: "telegram", missingScopes: [], updateUrl: "https://t.me/BotFather", telegram: { canReadAllGroupMessages: false, canJoinGroups: false, hasTopicsEnabled: false, webhookStatus: "configured", pendingUpdateCount: 0, deliveryFailing: false } };
      },
      onUpdateTelegramSettings: (_id, _settings, signal) => { updateSignals.push(signal); return updateGate.promise; },
    });
    try {
      await harness.service.preloadBindings();
      await harness.service.checkChannelPermissions("tg-active", false);
      const pendingUpdate = harness.service.enableTelegramSetting("tg-active", "canReadAllGroupMessages");
      assert.equal(await harness.service.checkChannelPermissions("tg-active", false), null);
      assert.equal(checkCount, 1);
      await harness.service.checkChannelPermissions("tg-active", true);
      assert.equal(checkCount, 2);
      assert.equal(updateSignals[0]?.aborted, false);

      bindings = [];
      await harness.service.refreshBindings();
      assert.equal(updateSignals[0]?.aborted, false);
      assert.equal(harness.service.store.channelPermissions["tg-active"], undefined);

      // Even if the in-flight write fails after prune, it must not resurrect the unbound entry.
      updateGate.reject(new DokodServerError("unavailable", 200, "UNAVAILABLE"));
      assert.equal(await pendingUpdate, null);
      assert.equal(checkCount, 2);
      assert.equal(harness.service.store.channelPermissions["tg-active"], undefined);
    } finally {
      harness.cleanup();
    }
  });

  it("forwards takeOver and reports repaired, conflict, token_invalid, and failed outcomes when reconnecting a Telegram webhook", async () => {
    const main = makeRouterSummary("main");
    const state = makeAssistantState([main], "main");
    const withTelegram = {
      ...state,
      bindings: [
        {
          connectionId: "tg-active",
          brand: "telegram",
          displayName: "@tgbot",
          bindingStatus: "active",
          listenerConnected: true,
          resourceStatus: "",
          lastError: "",
        },
      ],
    };
    let webhookStatus: "external" | "configured" = "external";
    let repairImpl: (opts?: { readonly takeOver?: boolean }) => Promise<unknown> = async () => ({});
    const receivedOpts: Array<{ readonly takeOver?: boolean } | undefined> = [];
    let checkCalls = 0;
    const harness = createTestHarness({
      onHome: async routerId => makeHomePayload(withTelegram, routerId || main.routerConversationId, "tg"),
      onGet: async () => withTelegram,
      onChannelPermissions: async () => {
        checkCalls += 1;
        return {
          connectionId: "tg-active",
          channel: "telegram",
          missingScopes: [],
          updateUrl: "https://t.me/BotFather",
          telegram: {
            canReadAllGroupMessages: true,
            canJoinGroups: true,
            hasTopicsEnabled: true,
            webhookStatus,
            pendingUpdateCount: 0,
            deliveryFailing: false,
          },
        };
      },
      onRepairTelegramWebhook: async (_id, _signal, opts) => {
        receivedOpts.push(opts);
        return repairImpl(opts);
      },
    });
    try {
      await harness.service.preloadBindings();
      await harness.service.checkChannelPermissions("tg-active", false);
      assert.equal(harness.service.store.channelPermissions["tg-active"]?.telegram?.webhookStatus, "external");

      repairImpl = async () => {
        webhookStatus = "configured";
        return {};
      };
      assert.equal(await harness.service.repairTelegramWebhook("tg-active", { takeOver: true }), "repaired");
      assert.equal(harness.service.store.channelPermissions["tg-active"]?.telegram?.webhookStatus, "configured");
      assert.equal(harness.service.store.channelPermissions["tg-active"]?.applying, undefined);
      assert.equal(checkCalls, 2);

      repairImpl = async () => {
        throw new DokodServerError("conflict", 200, "TELEGRAM_RECEIVER_CONFLICT");
      };
      assert.equal(await harness.service.repairTelegramWebhook("tg-active"), "conflict");
      assert.equal(harness.service.store.channelPermissions["tg-active"]?.applying, undefined);
      assert.equal(checkCalls, 3);

      repairImpl = async () => {
        throw new DokodServerError("revoked", 200, "PERMISSION_DENIED");
      };
      assert.equal(await harness.service.repairTelegramWebhook("tg-active", { takeOver: true }), "token_invalid");
      assert.equal(harness.service.store.channelPermissions["tg-active"]?.applying, undefined);
      assert.equal(checkCalls, 4);

      repairImpl = async () => {
        throw new DokodServerError("temporary", 200, "UNAVAILABLE");
      };
      assert.equal(await harness.service.repairTelegramWebhook("tg-active"), "failed");
      assert.equal(harness.service.store.channelPermissions["tg-active"]?.applying, undefined);
      assert.equal(checkCalls, 5);
      assert.deepEqual(receivedOpts, [{ takeOver: true }, undefined, { takeOver: true }, undefined]);
    } finally {
      harness.cleanup();
    }
  });

  it("refreshes bindings once after Slack permission check backfills an empty bot displayName", async () => {
    const main = makeRouterSummary("main");
    const state = makeAssistantState([main], "main");
    let getCalls = 0;
    const unnamedSlack = {
      ...state,
      bindings: [
        {
          connectionId: "sl-unnamed",
          brand: "slack",
          displayName: "",
          teamName: "suntest",
          bindingStatus: "connected",
          listenerConnected: true,
          resourceStatus: "",
          lastError: "",
        },
        {
          connectionId: "sl-named",
          brand: "slack",
          displayName: "Dokod",
          teamName: "suntest",
          bindingStatus: "connected",
          listenerConnected: true,
          resourceStatus: "",
          lastError: "",
        },
      ],
    };
    const backfilledSlack = {
      ...state,
      bindings: [
        { ...unnamedSlack.bindings[0], displayName: "doko-sun" },
        unnamedSlack.bindings[1],
      ],
    };
    const harness = createTestHarness({
      onHome: async routerId => makeHomePayload(unnamedSlack, routerId || main.routerConversationId, "sl"),
      onGet: async () => {
        getCalls += 1;
        return getCalls === 1 ? unnamedSlack : backfilledSlack;
      },
      onChannelPermissions: async connectionId => ({
        connectionId,
        channel: "slack",
        missingScopes: [],
        updateUrl: "",
      }),
    });
    try {
      await harness.service.preloadBindings();
      harness.service.syncChannelPermissions();
      await settle();
      assert.equal(getCalls, 2);
      assert.equal(harness.service.store.agent?.bindings[0]?.displayName, "doko-sun");
      assert.equal(harness.service.store.agent?.bindings[0]?.teamName, "suntest");

      // Already-populated Slack binding does not trigger an extra bindings refresh on silent check.
      await harness.service.checkChannelPermissions("sl-named", false);
      await settle();
      assert.equal(getCalls, 2);
    } finally {
      harness.cleanup();
    }
  });
});

describe("Slack authorization in the system browser", () => {
  const authorizeUrl = "https://slack.com/oauth/v2/authorize?state=s1";
  const slackBinding = (connectionId: string) => ({
    connectionId, brand: "slack", displayName: "dokod", teamName: connectionId, sharedApp: true,
    bindingStatus: "connected", listenerConnected: true, resourceStatus: "", lastError: "",
  });
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));
  /** Node has no page window; its focus event is all this flow needs. */
  function withWindow() {
    const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
    const target = new EventTarget();
    Object.defineProperty(globalThis, "window", { configurable: true, value: target });
    return {
      focus: async () => { target.dispatchEvent(new Event("focus")); await flush(); await flush(); },
      restore: () => {
        if (previous) Object.defineProperty(globalThis, "window", previous);
        else Reflect.deleteProperty(globalThis, "window");
      },
    };
  }

  it("reports another workspace once the owner returns with it connected", async () => {
    const page = withWindow();
    const state = makeAssistantState([makeRouterSummary("main")], "main");
    let bindings = [slackBinding("sl-1")];
    const harness = createTestHarness({
      onHome: async () => { throw new Error("unexpected home read"); },
      onGet: async () => ({ ...state, bindings }),
      onStartSlackOAuth: async () => ({ authorizeUrl, expiresAt: "" }),
      onChannelPermissions: async connectionId => ({ connectionId, channel: "slack", missingScopes: [], updateUrl: "" }),
    });
    try {
      await harness.service.refreshBindings();
      const opened: string[] = [];
      let connected: boolean | undefined;
      void harness.service.authorizeSlackExternally({}, url => { opened.push(url); }).then(value => { connected = value; });
      await flush();
      assert.deepEqual(opened, [authorizeUrl]);

      // Returning before approving in Slack keeps waiting.
      await page.focus();
      assert.equal(connected, undefined);

      bindings = [slackBinding("sl-1"), slackBinding("sl-2")];
      await page.focus();
      assert.equal(connected, true);
    } finally {
      harness.cleanup();
      page.restore();
    }
  });

  it("reports a reauthorized connection once Slack accepts it with every permission", async () => {
    const page = withWindow();
    const state = makeAssistantState([makeRouterSummary("main")], "main");
    let answer: () => unknown = () => { throw new DokodServerError("revoked", 200, "SLACK_BOT_TOKEN_INVALID"); };
    const started: unknown[] = [];
    const harness = createTestHarness({
      onHome: async () => { throw new Error("unexpected home read"); },
      onGet: async () => ({ ...state, bindings: [slackBinding("sl-1")] }),
      onStartSlackOAuth: async options => { started.push(options); return { authorizeUrl, expiresAt: "" }; },
      onChannelPermissions: async () => answer(),
    });
    try {
      await harness.service.refreshBindings();
      let connected: boolean | undefined;
      void harness.service.authorizeSlackExternally({ connectionId: "sl-1" }, () => {}).then(value => { connected = value; });
      await flush();
      assert.deepEqual(started, [{ connectionId: "sl-1" }]);

      await page.focus();
      assert.equal(connected, undefined);
      answer = () => ({ connectionId: "sl-1", channel: "slack", missingScopes: ["im:write"], updateUrl: "" });
      await page.focus();
      assert.equal(connected, undefined);
      answer = () => ({ connectionId: "sl-1", channel: "slack", missingScopes: [], updateUrl: "" });
      await page.focus();
      assert.equal(connected, true);
    } finally {
      harness.cleanup();
      page.restore();
    }
  });

  it("stops waiting when another authorization replaces it or the page ends", async () => {
    const page = withWindow();
    const harness = createTestHarness({
      onHome: async () => { throw new Error("unexpected home read"); },
      onStartSlackOAuth: async () => ({ authorizeUrl, expiresAt: "" }),
    });
    try {
      const first = harness.service.authorizeSlackExternally({}, () => {});
      await flush();
      const second = harness.service.authorizeSlackExternally({}, () => {});
      assert.equal(await first, false);
      harness.service.dispose();
      assert.equal(await second, false);
      await page.focus();
      assert.equal(harness.calls.get, 0);
    } finally {
      harness.cleanup();
      page.restore();
    }
  });
});

it("checks channel permissions once a newly followed binding settles", async () => {
    const flush = () => new Promise(resolve => setTimeout(resolve, 0));
    const main = makeRouterSummary("main");
    const baseState = makeAssistantState([main], "main");
    const connectingDiscord = {
      connectionId: "dc-new",
      brand: "discord",
      displayName: "dokod-bot",
      teamName: "",
      bindingStatus: "connected",
      listenerConnected: false,
      resourceStatus: "",
      lastError: "",
    };
    const pendingSlack = {
      connectionId: "sl-pending",
      brand: "slack",
      displayName: "pending-app",
      teamName: "",
      bindingStatus: "pending",
      listenerConnected: false,
      resourceStatus: "",
      lastError: "",
    };
    let currentBindings = [connectingDiscord, pendingSlack];
    const permissionChecks: string[] = [];
    const harness = createTestHarness({
      onHome: async routerId => makeHomePayload({ ...baseState, bindings: currentBindings }, routerId || main.routerConversationId, "dc"),
      onGet: async () => ({ ...baseState, bindings: currentBindings }),
      onChannelPermissions: async connectionId => {
        permissionChecks.push(connectionId);
        return {
          connectionId,
          channel: "discord",
          missingScopes: [],
          updateUrl: "",
          discord: {
            messageContentIntent: true,
            gatewayConnected: true,
            guildCount: 0,
            inviteUrl: "https://discord.com/oauth2/authorize?client_id=1",
          },
        };
      },
    });
    try {
      await harness.service.refreshBindings();
      // Pending binding does not trigger a permission check.
      harness.service.followBinding("sl-pending");
      await flush();
      assert.deepEqual(permissionChecks, []);

      // Connecting Discord binding waits until the gateway connects before checking permissions.
      harness.service.followBinding("dc-new");
      await flush();
      assert.deepEqual(permissionChecks, []);

      currentBindings = [{ ...connectingDiscord, listenerConnected: true }, pendingSlack];
      await harness.service.refreshBindings();
      await flush();
      assert.deepEqual(permissionChecks, ["dc-new"]);
      assert.equal(harness.service.store.channelPermissions["dc-new"]?.discord?.guildCount, 0);

      // Following an already-connected binding refreshes its permissions immediately.
      harness.service.followBinding("dc-new");
      await flush();
      assert.deepEqual(permissionChecks, ["dc-new", "dc-new"]);
    } finally {
      harness.cleanup();
    }
  });

it("opens an active project outside the loaded tabs for task provenance", async () => {
  const main = makeRouterSummary("main");
  const side = makeRouterSummary("side");
  const state = makeAssistantState([main], "main");
  const harness = createTestHarness({
    onHome: async id => makeHomePayload(state, id || "main", "ready"),
    onActiveRouter: async id => {
      assert.equal(id, "side");
      return side;
    },
  });
  try {
    await harness.service.load();
    assert.equal(await harness.service.openRouterThread("side", { signal: new AbortController().signal }), "opened");
    assert.equal(harness.service.store.selectedRouterConversationId, "side");
    assert.deepEqual(harness.calls.activeRouters, ["side"]);
  } finally {
    harness.cleanup();
  }
});

it("skips commentary and non-visible messages when locating a completed Run", async () => {
  const main = makeRouterSummary("main");
  const state = makeAssistantState([main], "main");
  const payload = makeHomePayload(state, "main", "ready");
  payload.conversation = {
    thread: { id: "main", origin: "router", readOnlyReason: "" },
    runs: [{ run: { id: "run-1", threadId: "main", order: "1", state: "completed" } }],
    messages: [
      {
        id: "m-phase-commentary",
        threadId: "main",
        runId: "run-1",
        ordinal: "1",
        role: "assistant",
        kind: "text",
        status: "completed",
        agentItem: { item: { assistantText: { text: "Checking needle in logs...", phase: "ASSISTANT_PHASE_COMMENTARY" } } },
        semantics: { userVisibleAssistantResponse: false },
        textBody: { text: "Checking needle in logs..." },
      },
      {
        id: "m-commentary",
        threadId: "main",
        runId: "run-1",
        ordinal: "2",
        role: "assistant",
        kind: "text",
        status: "completed",
        semantics: { userVisibleAssistantResponse: false },
        textBody: { text: "Internal needle note" },
      },
      {
        id: "m-final",
        threadId: "main",
        runId: "run-1",
        ordinal: "3",
        role: "assistant",
        kind: "text",
        status: "completed",
        agentItem: { item: { assistantText: { text: "Resolved the issue and pushed the fix.", phase: "ASSISTANT_PHASE_FINAL", userVisibleResponse: true } } },
        semantics: { userVisibleAssistantResponse: true },
        textBody: { text: "Resolved the issue and pushed the fix." },
      },
    ],
  };
  const harness = createTestHarness({
    onHome: async () => payload,
  });
  try {
    await harness.service.load();
    assert.equal(
      await harness.service.openRouterThread("main", {
        runId: "run-1",
        authorRole: "assistant",
        terms: ["needle"],
        signal: new AbortController().signal,
      }),
      "opened",
    );
    assert.deepEqual(harness.calls.revealed, [{ id: "m-final", terms: ["needle"] }]);
  } finally {
    harness.cleanup();
  }
});

it("distinguishes an archived project from a failed metadata read for task provenance", async () => {
  const state = makeAssistantState([makeRouterSummary("main")], "main");
  const harness = createTestHarness({
    onHome: async id => makeHomePayload(state, id || "main", "ready"),
    onActiveRouter: async id => {
      if (id === "archived") throw new DokodServerError("not found", 200, "NOT_FOUND");
      throw new Error("read failed");
    },
  });
  try {
    await harness.service.load();
    const options = { signal: new AbortController().signal };
    assert.equal(await harness.service.openRouterThread("archived", options), "archived");
    await assert.rejects(harness.service.openRouterThread("unknown", options), /read failed/);
    assert.equal(harness.service.store.selectedRouterConversationId, "main");
  } finally {
    harness.cleanup();
  }
});

it("reads the exact published reply from an archived project's run", async () => {
  const reply = { id: "report", runId: "report-run", routerConversationId: "archived" };
  const harness = createTestHarness({
    onHome: async () => { throw new Error("unexpected Home read"); },
    onReplies: async (id, runIds) => {
      assert.equal(id, "archived");
      assert.deepEqual(runIds, ["report-run"]);
      return { replies: [{ ...reply, id: "another-reply" }, reply], nextCursor: "" };
    },
  });
  try {
    const signal = new AbortController().signal;
    assert.deepEqual(await harness.service.readHistoricalReply("archived", "report", "report-run", signal), {
      reply,
      toolSettledRunIds: undefined,
      suppressedNativeReplyRunIds: undefined,
    });
    assert.equal((await harness.service.readHistoricalReply("archived", "missing", "report-run", signal)).reply, undefined);
    assert.deepEqual(harness.calls.activeRouters, []);
  } finally {
    harness.cleanup();
  }
});

it("cancels stale project lookups instead of opening an archive after a tab switch or a newer click", async () => {
  const state = makeAssistantState([makeRouterSummary("main"), makeRouterSummary("side")], "main");
  const harness = createTestHarness({
    onHome: async id => makeHomePayload(state, id || "main", "ready"),
    onActiveRouter: async id => makeRouterSummary(id),
  });
  try {
    await harness.service.load();
    const first = harness.service.openRouterThread("late");
    harness.service.selectTab("side");
    harness.service.selectTab("main");
    assert.equal(await first, "cancelled");
    const second = harness.service.openRouterThread("late");
    const latest = harness.service.openRouterThread("side");
    assert.equal(await second, "cancelled");
    assert.equal(await latest, "opened");
    const controller = new AbortController();
    const aborted = harness.service.openRouterThread("other", { signal: controller.signal });
    controller.abort();
    assert.equal(await aborted, "cancelled");
    assert.equal(harness.service.store.selectedRouterConversationId, "side");
  } finally {
    harness.cleanup();
  }
});

describe("task provenance navigation", () => {
  it("drops a late handoff after a newer drawer opens, even if the drawer is then closed", async () => {
    const { startRailLocateRequest } = await import("./rail-locate-request.ts");
    const tabs = proxy({ activeTabId: "a" });
    const drawer = proxy({ taskDrawerOpenSeq: 1, taskDrawerThreadId: "first" });
    let cancelled = 0;
    const request = startRailLocateRequest("task", tabs, drawer, () => cancelled++, () => assert.fail("unexpected timeout"));
    const pending = Promise.resolve().then(() => {
      if (request.isCurrent()) drawer.taskDrawerThreadId = "archived";
    });
    drawer.taskDrawerThreadId = "new";
    drawer.taskDrawerOpenSeq++;
    await pending;
    assert.equal(drawer.taskDrawerThreadId, "new");
    drawer.taskDrawerThreadId = "";
    assert.equal(request.isCurrent(), false);
    assert.equal(request.signal.aborted, true);
    assert.equal(cancelled, 1);
  });

  it("allows its own tab switch and cancels a manual switch away and back", async () => {
    const { startRailLocateRequest } = await import("./rail-locate-request.ts");
    const tabs = proxy({ activeTabId: "main" });
    const drawer = proxy({ taskDrawerOpenSeq: 0 });
    const request = startRailLocateRequest("task", tabs, drawer, () => {}, () => assert.fail("unexpected timeout"));
    request.expectTab("side");
    tabs.activeTabId = "side";
    assert.ok(request.isCurrent());
    tabs.activeTabId = "main";
    tabs.activeTabId = "side";
    assert.equal(request.isCurrent(), false);
  });

});

it("loads run settlement and the missing exact report without losing newer pane data", async () => {
  const state = makeAssistantState([makeRouterSummary("main")], "main");
  const reply = {
    id: "report", routerConversationId: "main", runId: "old", kind: "reply", channel: "slack",
    text: "posted", origin: "explicit_reply", createdAt: "2026-12-12T02:00:00Z",
  };
  const harness = createTestHarness({
    onHome: async () => makeHomePayload(state, "main", "current"),
    onReplies: async (id, runIds) => {
      assert.equal(id, "main");
      assert.deepEqual(runIds, ["old"]);
      return { replies: [reply], toolSettledRunIds: ["old"], suppressedNativeReplyRunIds: ["old"], nextCursor: "" };
    },
  });
  try {
    await harness.service.load();
    const signal = new AbortController().signal;
    await harness.service.loadTaskReply("main", "old", signal);
    assert.deepEqual(harness.service.store.routerViews.main.replies.map(item => item.id), ["report", "rep-current"]);
    assert.deepEqual(harness.service.store.routerViews.main.toolSettledRunIds, ["old"]);
    assert.deepEqual(harness.service.store.routerViews.main.suppressedNativeReplyRunIds, ["old"]);
    assert.deepEqual(await harness.service.readHistoricalReply("main", "", "old", signal), {
      reply, toolSettledRunIds: ["old"], suppressedNativeReplyRunIds: ["old"],
    });
  } finally {
    harness.cleanup();
  }
});

it("merges out-of-order reply reads triggered by consecutive pagination batches", async () => {
  const state = makeAssistantState([makeRouterSummary("main")], "main");
  const page1 = Promise.withResolvers<{ replies: ReturnType<typeof makeHomePayload>["replies"] }>();
  const page2 = Promise.withResolvers<{ replies: ReturnType<typeof makeHomePayload>["replies"] }>();
  const seenBatches: string[][] = [];
  const harness = createTestHarness({
    onHome: async () => makeHomePayload(state, "main", "current"),
    onReplies: async (_id, runIds) => {
      const batch = [...(runIds ?? [])];
      seenBatches.push(batch);
      if (batch.includes("run-page-1")) return page1.promise;
      if (batch.includes("run-page-2")) return page2.promise;
      return { replies: [] };
    },
  });
  const tick = () => new Promise<void>(resolve => setImmediate(resolve));
  try {
    await harness.service.load();
    const store = harness.service.thread!.store as unknown as {
      conversationRuns: { run: { id: string } }[];
    };
    store.conversationRuns = [...store.conversationRuns, { run: { id: "run-page-1" } }];
    await tick();
    store.conversationRuns = [...store.conversationRuns, { run: { id: "run-page-2" } }];
    await tick();
    assert.deepEqual(seenBatches, [["run-page-1"], ["run-page-2"]]);

    page2.resolve({
      replies: [{
        id: "rep-page-2", routerConversationId: "main", runId: "run-page-2",
        kind: "reply", channel: "feishu", text: "second page", origin: "explicit_reply",
        createdAt: "2026-12-12T01:00:00Z",
      }],
    });
    await tick();
    assert.ok(harness.service.store.replies.some(r => r.id === "rep-page-2"));

    page1.resolve({
      replies: [{
        id: "rep-page-1", routerConversationId: "main", runId: "run-page-1",
        kind: "reply", channel: "feishu", text: "first page", origin: "explicit_reply",
        createdAt: "2026-12-12T01:30:00Z",
      }],
    });
    await tick();
    const ids = new Set(harness.service.store.replies.map(r => r.id));
    assert.ok(ids.has("rep-page-1"), "earlier page reply must not be dropped when later page resolves first");
    assert.ok(ids.has("rep-page-2"));
  } finally {
    harness.cleanup();
  }
});

describe("first selection during a dialogue prefetch", () => {
  function setup() {
    const ids = ["main", "side", "other"];
    const state = makeAssistantState(ids.map(id => makeRouterSummary(id)), "main");
    const payload = (id: string) => makeHomePayload(state, id, id);
    const home = Promise.withResolvers<ReturnType<typeof payload>>();
    const dialogue = Promise.withResolvers<ReturnType<typeof payload>["conversation"] | null>();
    const harness = createTestHarness({
      savedTabs: { mainId: "main", activeTabId: "main", openTabOrder: ids },
      onHome: async id => id === "side" ? home.promise : payload(id || "main"),
      pendingDialogue: id => id === "side" ? dialogue.promise : undefined,
      onReplies: async (id, runIds) => ({
        replies: runIds?.includes("live-run") ? payload(id).replies.map(r => ({ ...r, id: "live-reply" })) : [],
      }),
      onGet: async () => state,
    });
    return { ...harness, home, dialogue, payload, state };
  }
  const tick = () => new Promise<void>(resolve => setImmediate(resolve));

  it("shows the pending dialogue before Home, then seeds the view without reopening", async () => {
    const { service, calls, home, dialogue, payload, cleanup } = setup();
    try {
      await service.load();
      service.selectTab("side");
      assert.deepEqual(calls.home, [undefined, "side"]);
      dialogue.resolve(payload("side").conversation);
      await tick();
      assert.equal(service.store.currentRouterThreadId, "side");
      const thread = service.thread;
      assert.ok(thread);
      assert.equal(service.store.replies.length, 0);
      home.resolve(payload("side"));
      await service.load();
      assert.equal(service.thread, thread);
      assert.equal(service.store.replies[0]?.id, "rep-side");
      assert.equal(service.store.guestConversations[0]?.threadId, "guest-side");
      assert.equal(service.store.routerViews.side?.handoffs[0]?.handoffId, "hf-side");
      assert.deepEqual(calls.initialReads, ["main", "side"]);
      assert.deepEqual(calls.observed.map(o => o.threadId), ["main", "side"]);
    } finally { cleanup(); }
  });

  it("keeps a reply received through a new Run ahead of the slower Home view", async () => {
    const { service, home, dialogue, payload, cleanup } = setup();
    try {
      await service.load();
      service.selectTab("side");
      dialogue.resolve(payload("side").conversation);
      await tick();
      const store = service.thread!.store as unknown as { conversationRuns: { run: { id: string } }[] };
      store.conversationRuns = [{ run: { id: "live-run" } }];
      await tick();
      assert.deepEqual(service.store.replies.map(r => r.id), ["live-reply"]);
      home.resolve(payload("side"));
      await service.load();
      assert.deepEqual(service.store.replies.map(r => r.id), ["rep-side", "live-reply"]);
    } finally { cleanup(); }
  });

  for (const opened of [false, true]) {
    it(`ignores late results when switching away ${opened ? "after" : "before"} the dialogue opens`, async () => {
      const { service, calls, home, dialogue, payload, cleanup } = setup();
      try {
        await service.load();
        service.selectTab("side");
        if (opened) {
          dialogue.resolve(payload("side").conversation);
          await tick();
          assert.equal(service.store.currentRouterThreadId, "side");
        }
        service.selectTab("other");
        await tick();
        assert.equal(service.store.currentRouterThreadId, "other");
        dialogue.resolve(payload("side").conversation);
        home.resolve(payload("side"));
        await service.load();
        assert.equal(service.store.currentRouterThreadId, "other");
        assert.equal(service.store.replies[0]?.id, "rep-other");
        assert.equal(service.store.routerViews.side?.replies.length ?? 0, 0);
        assert.equal(calls.observed.filter(o => o.threadId === "side").length, Number(opened));
        if (opened) {
          service.selectTab("side");
          await service.load();
          assert.ok(calls.replies.includes("side"));
        }
      } finally { cleanup(); }
    });
  }

  for (const failed of [false, true]) {
    it(failed ? "falls back to Home after prefetch failure" : "does not wait for a slower dialogue", async () => {
      const { service, calls, home, dialogue, payload, cleanup } = setup();
      try {
        await service.load();
        service.selectTab("side");
        if (failed) dialogue.resolve(null);
        await tick();
        assert.equal(service.thread, null);
        home.resolve(payload("side"));
        await tick();
        assert.equal(service.store.currentRouterThreadId, "side");
        dialogue.resolve(payload("side").conversation);
        await service.load();
        assert.equal(service.store.replies[0]?.id, "rep-side");
        assert.deepEqual(calls.initialReads, ["main", "side"]);
      } finally { cleanup(); }
    });
  }

  it("leaves a retryable error when neither read can open the project", async () => {
    const { service, home, dialogue, cleanup } = setup();
    try {
      await service.load();
      service.selectTab("side");
      dialogue.resolve(null);
      home.reject(new DokodServerError("offline", 503, "UNAVAILABLE"));
      await service.load();
      assert.ok(service.store.error);
      assert.equal(service.thread, null);
      service.selectTab("main");
      await service.load();
      assert.equal(service.store.currentRouterThreadId, "main");
    } finally { cleanup(); }
  });

  it("retires an early dialogue when Home denies access", async () => {
    const { service, home, dialogue, payload, state, cleanup } = setup();
    try {
      await service.load();
      service.selectTab("side");
      dialogue.resolve(payload("side").conversation);
      await tick();
      assert.equal(service.store.currentRouterThreadId, "side");
      state.routers = state.routers.filter(r => r.routerConversationId !== "side");
      home.reject(new DokodServerError("denied", 200, "PERMISSION_DENIED"));
      await service.load();
      assert.equal(service.store.currentRouterThreadId, "main");
      assert.equal(service.routerResources("side"), null);
      assert.equal(service.store.replies[0]?.id, "rep-main");
    } finally { cleanup(); }
  });
});

describe("resuming cached project tabs", () => {
  function projects(count = 2) {
    const ids = Array.from({ length: count }, (_, i) => `project-${i}`);
    const state = makeAssistantState(ids.map(id => makeRouterSummary(id)), ids[0]);
    const harness = createTestHarness({
      savedTabs: { mainId: ids[0], activeTabId: ids[0], openTabOrder: ids },
      onHome: async id => makeHomePayload(state, id || ids[0], id || ids[0]),
      onGet: async () => state,
    });
    async function select(id: string) {
      harness.service.selectTab(id);
      await harness.service.load();
      assert.equal(harness.service.store.currentRouterThreadId, id);
    }
    return { ...harness, ids, select, state };
  }

  it("retains eight contexts beyond the mounted panes and reattaches each without a cold Home read", async () => {
    const { service, calls, ids, select, cleanup } = projects(9);
    try {
      await service.load();
      for (const id of ids.slice(1, 8)) await select(id);
      for (const id of ids.slice(0, 8)) {
        assert.ok(service.routerResources(id), id);
        assert.equal(service.store.routerViews[id]?.replies[0]?.id, `rep-${id}`);
      }
      const homes = calls.home.length;
      calls.initialReads.length = 0;
      for (const id of ids.slice(0, 8)) await select(id);
      assert.equal(calls.home.length, homes);
      assert.deepEqual(calls.initialReads, ids.slice(0, 8));
      await select(ids[1]);
      await select(ids[8]);
      assert.ok(service.routerResources(ids[0]));
      assert.ok(service.routerResources(ids[1]));
      assert.equal(service.routerResources(ids[2]), null);
    } finally { cleanup(); }
  });

  async function resume(events: Array<[string, Record<string, unknown> | null]>, pending = false) {
    const { service, tabs, calls, ids, select, emitHint, emitReread, cleanup, state } = projects();
    const id = ids[0];
    try {
      await service.load();
      await select(ids[1]);
      if (pending) tabs.setPendingQuestion(id, true);
      for (const [name, data] of events) {
        if (!data) emitReread(name);
        else emitHint(name, name === "dokod.thread.changed" ? { threadId: id, ...data } : { routerConversationId: id, ...data });
      }
      await service.load();
      const reads = calls.get;
      calls.initialReads.length = calls.replies.length = calls.handoffReads.length = 0;
      state.routers[0] = { ...state.routers[0], queuedInputs: 3 };
      await select(id);
      assert.deepEqual(calls.initialReads, [id]);
      return {
        summary: calls.get > reads, replies: calls.replies.includes(id),
        handoffs: calls.handoffReads.some(read => read.id === id),
        queued: service.store.agent?.routers.find(r => r.routerConversationId === id)?.queuedInputs,
      };
    } finally { cleanup(); }
  }

  const changed = "dokod.thread.changed";
  const router = "dokod.router.state.changed";
  const running = { currentRunState: "running", progress: { section: "working", state: "running", runId: "run" } };
  it("reads only the Run and Task a handoff hint names, for the open and for a kept conversation", async () => {
    const { service, calls, ids, select, emitHint, cleanup } = projects();
    try {
      await service.load();
      await select(ids[1]);
      // The unread observer is lazy. Exercise both subscribers to this hint.
      await import("./router-tab-unread.ts");
      await new Promise(resolve => setImmediate(resolve));
      const homeReads = calls.home.length;
      const summaries = calls.get;
      calls.handoffReads.length = 0;
      emitHint("dokod.router.state.changed", { resource: "handoffs", routerConversationId: ids[1], runId: "run-9", taskThreadId: "task-9" });
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(calls.handoffReads, [{ id: ids[1], runIds: ["run-9"], taskThreadIds: ["task-9"] }]);

      // The other conversation's change waits until it is opened again.
      emitHint("dokod.router.state.changed", { resource: "handoffs", routerConversationId: ids[0], runId: "run-3" });
      await new Promise(resolve => setImmediate(resolve));
      await service.load();
      assert.equal(calls.home.length, homeReads);
      assert.equal(calls.get, summaries);
      assert.equal(calls.handoffReads.filter((read) => read.id === ids[0]).length, 0);
      await select(ids[0]);
      assert.deepEqual(calls.handoffReads.filter((read) => read.id === ids[0]), [{ id: ids[0], runIds: ["run-3"], taskThreadIds: [] }]);
      await select(ids[1]);
      await select(ids[0]);
      assert.equal(calls.handoffReads.length, 2, "returning to an unchanged conversation reads nothing");
    } finally { cleanup(); }
  });

  it("resumes ordinary running checkpoints without reloading the whole project", async () => {
    for (const progress of [undefined, running.progress, { ...running.progress, state: "working" }]) {
      const result = await resume([[changed, { currentRunState: "running", progress }]]);
      assert.equal(result.summary, false);
      assert.equal(result.handoffs, false);
      assert.equal(result.replies, false);
    }
  });

  it("keeps terminal, waiting, pending question, entity, and reconnect invalidations across later progress", async () => {
    const full: Array<[string, Record<string, unknown> | null]> = [
      ...["completed", "failed", "canceled", "interrupted"].map(state => [changed, { currentRunState: state }] as [string, Record<string, unknown>]),
      [changed, { ...running, progress: { section: "needs_me", state: "waiting" } }],
      [changed, { ...running, threadState: { id: "project-0", title: "renamed" } }],
      [router, { resource: "current" }], [router, null], [changed, null],
    ];
    for (const event of full) {
      const result = await resume([event, [changed, running]]);
      assert.ok(result.summary && result.handoffs && result.replies, JSON.stringify(event));
    }
    assert.equal((await resume([[changed, { currentRunState: "running" }]], true)).replies, true);
  });

  it("honors targeted handoff, reply and queue changes alongside progress", async () => {
    for (const resource of ["handoffs", "replies"] as const) {
      const result = await resume([[router, { resource }], [changed, running]]);
      assert.equal(result[resource], true);
      assert.equal(result.summary, false);
    }
    const result = await resume([[router, { resource: "queue" }]]);
    assert.equal(result.queued, 3);
  });

  it("shows a background reply on tab return while the project list is still loading", async () => {
    const state = makeAssistantState([makeRouterSummary("main"), makeRouterSummary("side")], "main");
    const response = Promise.withResolvers<typeof state>();
    let returning = false;
    const h = createTestHarness({
      savedTabs: { mainId: "main", activeTabId: "main", openTabOrder: ["main", "side"] },
      onHome: async id => makeHomePayload(state, id || "main", "ready"),
      onGet: async () => returning ? response.promise : state,
      onReplies: async id => ({ replies: makeHomePayload(state, id, "new").replies, nextCursor: "" }),
    });
    try {
      await h.service.load();
      h.service.selectTab("side");
      await h.service.load();
      h.emitHint(router, { resource: "replies", routerConversationId: "main" });
      h.emitHint(changed, { threadId: "main", currentRunState: "completed" });
      await h.service.load();
      h.calls.initialReads.length = h.calls.replies.length = 0;
      returning = true;
      h.service.selectTab("main");
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(h.calls.get, 2);
      assert.equal(h.service.store.replies[0]?.id, "rep-new");
      response.resolve(state);
      await h.service.load();
      assert.deepEqual(h.calls.initialReads, ["main"]);
      assert.deepEqual(h.calls.replies, ["main"]);
    } finally {
      response.resolve(state);
      h.cleanup();
    }
  });

  it("keeps cached Run replies when a new Run arrives first during resume", async () => {
    const state = makeAssistantState([makeRouterSummary("main"), makeRouterSummary("side")], "main");
    const list = Promise.withResolvers<typeof state>();
    const old = Promise.withResolvers<void>();
    const h = createTestHarness({
      savedTabs: { mainId: "main", activeTabId: "main", openTabOrder: ["main", "side"] },
      cachedRunIds: { main: ["old"] },
      onHome: async id => makeHomePayload(state, id || "main", "ready"),
      onGet: () => list.promise,
      onReplies: async (id, runIds) => {
        if (runIds?.includes("old")) await old.promise;
        return { replies: (runIds ?? []).map(runId => ({
          ...makeHomePayload(state, id, runId).replies[0], runId,
        })), nextCursor: "" };
      },
    });
    try {
      await h.service.load();
      h.service.selectTab("side");
      await h.service.load();
      h.emitHint(router, { resource: "queue", routerConversationId: "main" });
      h.service.selectTab("main");
      await new Promise(resolve => setImmediate(resolve));
      const store = h.service.thread!.store as unknown as { conversationRuns: { run: { id: string } }[] };
      store.conversationRuns = [...store.conversationRuns, { run: { id: "new" } }];
      await new Promise(resolve => setImmediate(resolve));
      assert.ok(h.service.store.replies.some(reply => reply.id === "rep-new"));
      old.resolve();
      list.resolve(state);
      await h.service.load();
      assert.deepEqual(h.service.store.replies.map(reply => reply.id).sort(), ["rep-new", "rep-old", "rep-ready"]);
    } finally { h.cleanup(); }
  });

  it("cancels a retired tab's reads and ignores a failed reply after fallback", async () => {
    const state = makeAssistantState([makeRouterSummary("main"), makeRouterSummary("side")], "main");
    const replies = Promise.withResolvers<unknown>();
    let sideSignal: AbortSignal | undefined;
    const h = createTestHarness({
      savedTabs: { mainId: "main", activeTabId: "side", openTabOrder: ["main", "side"] },
      onHome: async id => {
        const home = makeHomePayload(state, id || "main", "ready");
        return { ...home, replies: [{ ...home.replies[0], question: { pending: true, prompt: "Continue?" } }] };
      },
      onGet: async () => makeAssistantState([state.routers[0]], "main"),
      onReplies: async (id, _runIds, signal) => {
        if (id !== "side") return { replies: [], nextCursor: "" };
        sideSignal = signal;
        return replies.promise;
      },
    });
    try {
      await h.service.load();
      h.service.selectTab("main");
      await h.service.load();
      h.emitHint(router, { resource: "queue", routerConversationId: "side" });
      h.service.selectTab("side");
      await h.service.load();
      assert.equal(h.service.store.currentRouterThreadId, "main");
      assert.equal(h.service.store.routerViews.side, undefined);
      replies.reject(new Error("retired"));
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(h.service.store.routerViews.side, undefined);
      assert.equal(h.service.store.locallyAnsweredQuestions.side, undefined);
      assert.equal(h.service.store.error, "");
      assert.equal(sideSignal?.aborted, true);
    } finally { h.cleanup(); }
  });

  it("reports a resumed reply failure and retries the dirty project on the next visit", async () => {
    const state = makeAssistantState([makeRouterSummary("main"), makeRouterSummary("side")], "main");
    let fail = true;
    const h = createTestHarness({
      savedTabs: { mainId: "main", activeTabId: "main", openTabOrder: ["main", "side"] },
      onHome: async id => makeHomePayload(state, id || "main", "ready"),
      onGet: async () => state,
      onReplies: async id => {
        if (id === "main" && fail) throw new Error("reply unavailable");
        return { replies: makeHomePayload(state, id, "recovered").replies, nextCursor: "" };
      },
    });
    try {
      await h.service.load();
      h.service.selectTab("side");
      await h.service.load();
      h.emitHint(router, { resource: "queue", routerConversationId: "main" });
      h.service.selectTab("main");
      await h.service.load();
      assert.ok(h.service.store.error);
      assert.equal(h.service.store.replies[0]?.id, "rep-ready");
      fail = false;
      h.service.selectTab("side");
      await h.service.load();
      assert.equal(h.service.store.error, "");
      const reads = h.calls.get;
      h.service.selectTab("main");
      await h.service.load();
      assert.equal(h.calls.get, reads + 1);
      assert.equal(h.service.store.replies[0]?.id, "rep-recovered");
      assert.equal(h.service.store.error, "");
    } finally { h.cleanup(); }
  });

  it("retries a queued-input update when switching away interrupted the resume read", async () => {
    const state = makeAssistantState([makeRouterSummary("main"), makeRouterSummary("side")], "main");
    const started = Promise.withResolvers<void>();
    const response = Promise.withResolvers<typeof state>();
    const h = createTestHarness({
      savedTabs: { mainId: "main", activeTabId: "main", openTabOrder: ["main", "side"] },
      onHome: async id => makeHomePayload(state, id || "main", "ready"),
      onGet: () => { started.resolve(); return response.promise; },
    });
    try {
      await h.service.load();
      h.service.selectTab("side");
      await h.service.load();
      h.emitHint(router, { resource: "queue", routerConversationId: "main" });
      h.service.selectTab("main");
      await started.promise;
      h.service.selectTab("side");
      response.resolve({ ...state, routers: [{ ...state.routers[0], queuedInputs: 3 }, state.routers[1]] });
      await h.service.load();
      h.service.selectTab("main");
      await h.service.load();
      assert.equal(h.service.store.agent?.routers[0].queuedInputs, 3);
      assert.equal(h.calls.get, 2);
      h.service.selectTab("side");
      await h.service.load();
      h.service.selectTab("main");
      await h.service.load();
      assert.equal(h.calls.get, 2, "successful resume consumed the queue update");
    } finally { h.cleanup(); }
  });
});

describe("cold boot unlocks the current tab before other tabs finish loading", () => {
  const sideIds = Array.from({ length: 120 }, (_, index) => `rc-side-${index}`);
  const savedTabs = { mainId: "rc-main", activeTabId: "rc-main", openTabOrder: ["rc-main", ...sideIds] };
  const firstPage = () => makeAssistantState([makeRouterSummary("rc-main"), makeRouterSummary("rc-side-0")], "rc-main", "cursor-2");
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  it("is ready and keeps unlisted tabs while the remaining Router pages are in flight", async () => {
    const pages = Promise.withResolvers<unknown>();
    const h = createTestHarness({
      savedTabs,
      onHome: async (id) => makeHomePayload(firstPage(), id || "rc-main", "main"),
      onGet: async () => firstPage(),
      onListActiveRouters: () => pages.promise,
    });
    try {
      const loading = h.service.load();
      while (h.calls.listedRouterPages.length === 0) await tick();
      assert.equal(h.service.store.homeReady, true);
      assert.equal(h.service.store.phase, "ready");
      assert.equal(h.service.thread?.store.thread.id, "rc-main");
      assert.equal(h.tabs.store.openTabOrder.length, 121, "unlisted tabs stay open until the full list arrives");
      pages.resolve({ routers: [makeRouterSummary("rc-side-1")], nextAfter: "" });
      await loading;
      assert.deepEqual(h.tabs.store.openTabOrder, ["rc-main", "rc-side-0", "rc-side-1"]);
      assert.equal(h.service.store.error, "");
    } finally { h.cleanup(); }
  });

  it("stays ready and silent when the background page read fails", async () => {
    const h = createTestHarness({
      savedTabs,
      onHome: async (id) => makeHomePayload(firstPage(), id || "rc-main", "main"),
      onGet: async () => firstPage(),
      onListActiveRouters: async () => { throw new Error("pages down"); },
    });
    try {
      await h.service.load();
      assert.equal(h.service.store.phase, "ready");
      assert.equal(h.service.store.error, "");
      assert.equal(h.tabs.store.openTabOrder.length, 121, "a failed page read never drops tabs");
    } finally { h.cleanup(); }
  });

  it("still waits for the pages when the selected tab is beyond the first page", async () => {
    const pages = Promise.withResolvers<unknown>();
    const target = makeRouterSummary("rc-side-50");
    const h = createTestHarness({
      savedTabs: { ...savedTabs, activeTabId: "rc-side-50" },
      onHome: async (id) => makeHomePayload(firstPage(), id || "rc-main", "side"),
      onGet: async () => firstPage(),
      onActiveRouter: async () => target,
      onListActiveRouters: () => pages.promise,
    });
    try {
      const loading = h.service.load();
      while (h.calls.listedRouterPages.length === 0) await tick();
      assert.equal(h.service.store.homeReady, false);
      pages.resolve({ routers: [target], nextAfter: "" });
      await loading;
      assert.equal(h.service.store.homeReady, true);
    } finally { h.cleanup(); }
  });
});

describe("task provenance after Router cache restore", () => {
  const controller = new AbortController();
  const runId = "source-run";
  const routerConversationId = "router";
  const assistantMessage = {
    id: "closing-message",
    threadId: routerConversationId,
    runId,
    role: "assistant",
    kind: "text",
    status: "completed",
    textBody: { text: "Done." },
  };
  const store = {
    thread: { id: routerConversationId },
    conversationRuns: [{ run: { id: runId, state: "completed" } }],
    messages: [assistantMessage],
  } as unknown as Parameters<typeof revealTaskConversationTarget>[0]["thread"]["store"];

});

describe("typing during the read-only preview", () => {
  const state = () => makeAssistantState([makeRouterSummary("rc-main")], "rc-main");
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  it("keeps text local until Home is ready, then hands it to the real composer without losing earlier text", async () => {
    const home = Promise.withResolvers<unknown>();
    const h = createTestHarness({
      savedTabs: { mainId: "rc-main", activeTabId: "rc-main", openTabOrder: ["rc-main"] },
      onHome: () => home.promise,
    });
    try {
      const loading = h.service.load();
      await tick();
      h.service.changeText("你");
      h.service.changeText("你好，世界");
      assert.equal(h.service.store.text, "你好，世界");
      assert.equal(h.draft.store.text, "", "setup draft is not written");
      home.resolve(makeHomePayload(state(), "rc-main", "main"));
      await loading;
      assert.equal(h.service.thread?.store.text, "你好，世界");
      assert.equal(h.service.store.text, "");
      assert.deepEqual(h.calls.composerEdits, ["你好，世界"], "typed text counts as the user's edit, so it is saved and prewarms");
    } finally { h.cleanup(); }
  });

  it("drops text typed for a tab the user has already left", async () => {
    const home = Promise.withResolvers<unknown>();
    const twoTabs = makeAssistantState([makeRouterSummary("rc-main"), makeRouterSummary("rc-side")], "rc-main");
    const h = createTestHarness({
      savedTabs: { mainId: "rc-main", activeTabId: "rc-main", openTabOrder: ["rc-main", "rc-side"] },
      onHome: () => home.promise,
    });
    try {
      const loading = h.service.load();
      await tick();
      h.service.changeText("draft for main");
      h.tabs.select("rc-side");
      home.resolve(makeHomePayload(twoTabs, "rc-side", "side"));
      await loading;
      assert.equal(h.service.thread?.store.text ?? "", "");
    } finally { h.cleanup(); }
  });
});

describe("files picked during the read-only preview", () => {
  const png = (name: string, size = 10) => new File([new Uint8Array(size)], name, { type: "image/png" });
  const doc = (name: string, size = 10) => new File([new Uint8Array(size)], name, { type: "application/pdf" });
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const urls = { created: [] as string[], revoked: [] as string[] };
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  let counter = 0;
  const trackUrls = () => {
    urls.created.length = 0;
    urls.revoked.length = 0;
    URL.createObjectURL = () => {
      const url = `blob:test/${++counter}`;
      urls.created.push(url);
      return url;
    };
    URL.revokeObjectURL = (url: string) => { urls.revoked.push(url); };
  };
  const restoreUrls = () => {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  };

  it("stages images with a thumbnail, rejects oversize files, and revokes on removal", () => {
    trackUrls();
    try {
      const staging = new ComposerDraftStore(BOOT_PREVIEW_DRAFT_KEY, {
        lifetimeSignal: new AbortController().signal,
      });
      const { rejected } = staging.addFiles([png("a.png"), png("mid.png", 12 * 1024 * 1024), doc("b.pdf"), png("big.png", 16 * 1024 * 1024 + 1), doc("big.pdf", 200 * 1024 * 1024 + 1)]);
      assert.deepEqual(rejected, [{ name: "big.png", limitMiB: 16 }, { name: "big.pdf", limitMiB: 200 }]);
      assert.deepEqual(staging.store.attachments.map((item) => item.name), ["a.png", "mid.png", "b.pdf"]);
      assert.equal(urls.created.length, 2, "only images get a thumbnail");
      staging.removeAttachment(staging.store.attachments[0]!.id);
      staging.removeAttachment(staging.store.attachments[0]!.id);
      assert.deepEqual(urls.revoked, urls.created);
      assert.deepEqual(staging.store.attachments.map((item) => item.name), ["b.pdf"]);
      staging.dispose();
    } finally { restoreUrls(); }
  });

  it("hands staged files to the real conversation and releases every thumbnail", async () => {
    trackUrls();
    const home = Promise.withResolvers<unknown>();
    const h = createTestHarness({
      savedTabs: { mainId: "rc-main", activeTabId: "rc-main", openTabOrder: ["rc-main"] },
      onHome: () => home.promise,
    });
    try {
      const loading = h.service.load();
      await tick();
      h.service.addPreviewFiles([png("a.png"), doc("b.pdf")]);
      assert.equal(h.service.composerDraft(BOOT_PREVIEW_DRAFT_KEY).store.attachments.length, 2);
      home.resolve(makeHomePayload(makeAssistantState([makeRouterSummary("rc-main")], "rc-main"), "rc-main", "main"));
      await loading;
      assert.deepEqual(h.calls.addedFiles, ["a.png", "b.pdf"]);
      assert.equal(h.service.composerDraft(BOOT_PREVIEW_DRAFT_KEY).store.attachments.length, 0);
      assert.deepEqual(urls.revoked, urls.created);
    } finally { h.cleanup(); restoreUrls(); }
  });

  it("hands staged files and text to the Router shown by a deep-link preview", async () => {
    trackUrls();
    const home = Promise.withResolvers<unknown>();
    const target = "rc-side-7";
    const state = makeAssistantState([makeRouterSummary("rc-main"), makeRouterSummary(target)]);
    (globalThis as { __testPreviewStub?: unknown }).__testPreviewStub = {
      peek: () => ({
        settled: true,
        value: { accountId: "acc-1", routerConversationId: target, threadId: target, messages: [] },
      }),
    };
    const h = createTestHarness({
      savedTabs: { mainId: "rc-main", activeTabId: "rc-main", openTabOrder: ["rc-main", target] },
      explicitUrlRouterId: target,
      realPreview: true,
      onHome: () => home.promise,
    });
    try {
      const loading = h.service.load();
      await tick();
      assert.equal(h.tabs.store.activeTabId, "rc-main");
      h.service.changeText("深链草稿");
      h.service.addPreviewFiles([png("preview.png"), doc("notes.pdf")]);
      assert.equal(h.service.composerDraft(BOOT_PREVIEW_DRAFT_KEY).store.attachments.length, 2);
      home.resolve(makeHomePayload(state, target, "side"));
      await loading;
      assert.equal(h.service.thread?.store.thread.id, target);
      assert.equal(h.service.thread?.store.text, "深链草稿");
      assert.deepEqual(h.calls.addedFiles, ["preview.png", "notes.pdf"]);
      assert.deepEqual(urls.revoked, urls.created);
    } finally {
      h.cleanup();
      delete (globalThis as { __testPreviewStub?: unknown }).__testPreviewStub;
      restoreUrls();
    }
  });

  it("discards files staged for a tab the user left, and when the read fails or the service is disposed", async () => {
    trackUrls();
    try {
      const home = Promise.withResolvers<unknown>();
      const twoTabs = makeAssistantState([makeRouterSummary("rc-main"), makeRouterSummary("rc-side")], "rc-main");
      const switched = createTestHarness({
        savedTabs: { mainId: "rc-main", activeTabId: "rc-main", openTabOrder: ["rc-main", "rc-side"] },
        onHome: () => home.promise,
      });
      try {
        const loading = switched.service.load();
        await tick();
        switched.service.addPreviewFiles([png("a.png")]);
        switched.tabs.select("rc-side");
        home.resolve(makeHomePayload(twoTabs, "rc-side", "side"));
        await loading;
        assert.deepEqual(switched.calls.addedFiles, []);
        assert.equal(switched.service.composerDraft(BOOT_PREVIEW_DRAFT_KEY).store.attachments.length, 0);
      } finally { switched.cleanup(); }
      assert.deepEqual(urls.revoked, urls.created);

      urls.created.length = urls.revoked.length = 0;
      const failing = createTestHarness({
        savedTabs: { mainId: "rc-main", activeTabId: "rc-main", openTabOrder: ["rc-main"] },
        onHome: async () => { await tick(); throw new DokodServerError("down", 200, "UNAVAILABLE"); },
      });
      try {
        const loading = failing.service.load();
        failing.service.addPreviewFiles([png("b.png")]);
        await loading;
        assert.equal(failing.service.store.phase, "failed");
        assert.equal(failing.service.composerDraft(BOOT_PREVIEW_DRAFT_KEY).store.attachments.length, 0);
      } finally { failing.cleanup(); }
      assert.deepEqual(urls.revoked, urls.created);

      urls.created.length = urls.revoked.length = 0;
      const pending = createTestHarness({
        savedTabs: { mainId: "rc-main", activeTabId: "rc-main", openTabOrder: ["rc-main"] },
        onHome: () => new Promise(() => {}),
      });
      void pending.service.load();
      await tick();
      pending.service.addPreviewFiles([png("c.png")]);
      pending.cleanup();
      assert.equal(urls.created.length, 1);
      assert.deepEqual(urls.revoked, urls.created);
    } finally { restoreUrls(); }
  });
});

it("drops a stale primary failure after saving a new profile until the next Home check without overwriting Thread summary", async () => {
  const main = { ...makeRouterSummary("rc-main"), setupState: "setup_unusable", agentKey: "codex", model: "gpt-6.2-sol" };
  const state = makeAssistantState([main]);
  const harness = createTestHarness({ onHome: async () => makeHomePayload(state, "rc-main", "main") });
  try {
    await harness.service.load();
    harness.service.syncRouterProfile({
      computerId: "computer-1", agentKey: "antigravity", modelSourceId: "replacement",
      model: "gemini-4-hydrogen", reasoningEffort: "", speed: "", compactThreshold: "0", backup: null,
    });
    assert.equal(harness.service.store.agent?.routers[0].setupState, "unchecked");
    assert.equal(harness.service.store.agent?.routers[0].agentKey, "codex");
    assert.equal(harness.service.store.agent?.routers[0].model, "gpt-6.2-sol");
    assert.equal(harness.service.store.agent?.routerProfile?.agentKey, "antigravity");
    assert.equal(harness.service.store.agent?.routerProfile?.model, "gemini-4-hydrogen");
    assert.equal(harness.service.store.agent?.routerProfileState, "configured");
  } finally {
    harness.cleanup();
  }
});

describe("AssistantService router slash /stop command", () => {
  it("intercepts /stop in Router conversation without sending text to the model", async () => {
    const main = makeRouterSummary("rc-main", "Main");
    const h = createTestHarness({
      onHome: async () => makeHomePayload(makeAssistantState([main], "rc-main"), "rc-main", "Main"),
      onStopRouter: async () => ({ routerRunStopped: true, routerRunId: "run-1", stoppedWorkerThreadIds: ["worker-1"] }),
    });
    try {
      await h.service.load();
      const thread = h.service.thread as unknown as { store: { text: string; attachments: unknown[]; hasActiveRun: boolean } };
      thread.store.hasActiveRun = true;
      thread.store.text = "  /STOP  ";
      await h.service.send("auto");

      assert.equal(thread.store.text, "");
      assert.equal(h.calls.threadSends, 0);
      assert.deepEqual(h.calls.stopRouters, ["rc-main"]);
      assert.equal(h.calls.externalStops, 1);
      assert.deepEqual(h.calls.previewRefreshes, ["worker-1"]);
      assert.equal(h.calls.threadRefreshes, 1);

      thread.store.text = "/stop";
      thread.store.attachments = [{ id: "att-1" }];
      await h.service.send("auto");
      assert.equal(h.calls.threadSends, 1);
      assert.deepEqual(h.calls.stopRouters, ["rc-main"]);
    } finally {
      h.cleanup();
    }
  });
});

describe("AssistantService router slash /clear command", () => {
  it("intercepts /clear only in the main Router conversation and pins the confirmation to the captured main ID", async () => {
    const main = makeRouterSummary("rc-main", "Main");
    const replacement = makeRouterSummary("rc-main-2", "Main 2");
    const side = makeRouterSummary("rc-side", "Side");
    let currentMain = main;
    const resetIds: string[] = [];
    const h = createTestHarness({
      onHome: async () =>
        makeHomePayload(
          makeAssistantState([currentMain, side], currentMain.routerConversationId),
          currentMain.routerConversationId,
          currentMain.title,
        ),
      onGet: async () => makeAssistantState([currentMain, side], currentMain.routerConversationId),
      onResetMain: async (id) => {
        resetIds.push(id);
      },
    });
    try {
      await h.service.load();
      const thread = h.service.thread as unknown as { store: { text: string; attachments: unknown[] } };
      thread.store.text = "  /CLEAR  ";
      await h.service.send("auto");

      assert.equal(thread.store.text, "");
      assert.equal(h.calls.threadSends, 0);
      assert.equal(h.service.store.resetMainConfirmId, "rc-main");

      // If the main conversation rotates while confirmation is open, confirming the captured
      // target ID must not archive the replacement main conversation.
      const capturedTargetId = h.service.store.resetMainConfirmId!;
      currentMain = replacement;
      await h.service.refresh();
      await h.service.resetMain(capturedTargetId);
      assert.deepEqual(resetIds, []);
      assert.equal(h.service.store.resetMainConfirmId, "");

      // Confirming while the captured main is still current archives that exact main.
      h.service.requestResetMain("rc-main-2");
      assert.equal(h.service.store.resetMainConfirmId, "rc-main-2");
      h.service.cancelResetMain();
      assert.equal(h.service.store.resetMainConfirmId, "");

      // With attachments, /clear sends as an ordinary message.
      const currentThread = h.service.thread as unknown as { store: { text: string; attachments: unknown[] } };
      currentThread.store.text = "/clear";
      currentThread.store.attachments = [{ id: "att-1" }];
      await h.service.send("auto");
      assert.equal(h.calls.threadSends, 1);
      assert.equal(h.service.store.resetMainConfirmId, "");

      // In a side Router conversation, /clear is not intercepted as a main reset.
      h.service.selectTab("rc-side");
      await new Promise(resolve => setImmediate(resolve));
      const sideThread = h.service.thread as unknown as { store: { text: string; attachments: unknown[] } };
      sideThread.store.text = "/clear";
      await h.service.send("auto");
      assert.equal(h.calls.threadSends, 2);
      assert.equal(h.service.store.resetMainConfirmId, "");
    } finally {
      h.cleanup();
    }
  });
});

describe("background Router read pacing", () => {
  const settle = () => new Promise(resolve => setImmediate(resolve));
  /** Router read passes: Home for a newly selected Router, the Router list otherwise. */
  const readPasses = (harness: ReturnType<typeof createTestHarness>) => harness.calls.home.length + harness.calls.get;
  const liveSettings = {
    id: "rc-main",
    agentComputerId: "computer-2",
    agentKey: "claude",
    modelSourceId: "src-2",
    model: "opus",
  };

  function stubDocument(t: TestContext, visibilityState: "visible" | "hidden") {
    const listeners = new Set<() => void>();
    const doc = {
      visibilityState,
      addEventListener: (name: string, listener: () => void) => {
        if (name === "visibilitychange") listeners.add(listener);
      },
      removeEventListener: (name: string, listener: () => void) => {
        if (name === "visibilitychange") listeners.delete(listener);
      },
    };
    const global = globalThis as { document?: unknown };
    const previous = global.document;
    global.document = doc;
    t.after(() => { global.document = previous; });
    return {
      set(next: "visible" | "hidden") {
        doc.visibilityState = next;
        for (const listener of [...listeners]) listener();
      },
    };
  }

  it("reads the Router list once for a settings mismatch the list keeps returning", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    // The Router list keeps the old computer while the Thread settings confirm the new one.
    const state = makeAssistantState([makeRouterSummary("rc-main", "Main")], "rc-main");
    const harness = createTestHarness({
      onHome: async () => makeHomePayload(state, "rc-main", "home"),
      onGet: async () => state,
    });
    try {
      await harness.service.load();
      const reads = readPasses(harness);
      // Every Router read re-reads the Thread, whose settings confirm the same values again.
      for (let attempt = 0; attempt < 6; attempt++) {
        harness.service.confirmRouterSettings(liveSettings as never);
        await settle();
        t.mock.timers.tick(60_000);
      }
      assert.equal(readPasses(harness), reads + 1);
      const row = harness.service.store.agent?.routers.find(router => router.routerConversationId === "rc-main");
      assert.equal(row?.computerId, "computer-2");
      assert.equal(row?.model, "opus");

      // A newly confirmed computer is a new mismatch and reads once more.
      harness.service.confirmRouterSettings({ ...liveSettings, agentComputerId: "computer-3" } as never);
      await settle();
      assert.equal(readPasses(harness), reads + 2);
    } finally {
      harness.cleanup();
    }
  });

  it("stops background reads while the tab is hidden and catches up when it returns", async (t) => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
    const visibility = stubDocument(t, "visible");
    const state = makeAssistantState([makeRouterSummary("rc-main", "Main")], "rc-main");
    const harness = createTestHarness({
      onHome: async () => makeHomePayload(state, "rc-main", "home"),
      onGet: async () => state,
    });
    const hint = async () => {
      harness.emitHint("dokod.router.state.changed", { resource: "current" });
      await settle();
    };
    const advance = async (ms: number) => {
      t.mock.timers.tick(ms);
      await settle();
    };
    try {
      await harness.service.load();
      const reads = readPasses(harness);
      await hint();
      assert.equal(readPasses(harness), reads + 1);

      visibility.set("hidden");
      await advance(60_000);
      await hint();
      await hint();
      await advance(60_000);
      assert.equal(readPasses(harness), reads + 1);

      // Returning reads what was asked for once.
      visibility.set("visible");
      await settle();
      assert.equal(readPasses(harness), reads + 2);
      await advance(60_000);
      assert.equal(readPasses(harness), reads + 2);
    } finally {
      harness.cleanup();
    }
  });

  it("counts a side reply missed during a connection loss while the tab is still hidden", async (t) => {
    const visibility = stubDocument(t, "visible");
    let version = "5";
    const listed = () => makeAssistantState(
      [{ ...makeRouterSummary("rc-main"), version: "5" }, { ...makeRouterSummary("rc-side"), version }], "rc-main");
    const harness = createTestHarness({
      savedTabs: { mainId: "rc-main", activeTabId: "rc-main", openTabOrder: ["rc-main", "rc-side"] },
      onHome: async routerId => makeHomePayload(listed(), routerId || "rc-main", "home"),
      onGet: async () => listed(),
      onRouterDialogue: async routerId => ({
        ...makeHomePayload(listed(), routerId, "home").conversation,
        changeCursor: version,
        messages: version === "5" ? [] : [{
          id: "side-reply", threadId: "rc-side", runId: "side-run", role: "assistant", kind: "text",
          ordinal: "2", status: "completed", createdAtUnixMs: String(Date.now()), textBody: { text: "Done" },
          semantics: { userVisibleAssistantResponse: true },
        }],
      }),
    });
    const reconnect = async () => {
      harness.emitReread("dokod.thread.conversation.delta");
      harness.emitReread("dokod.thread.changed");
      for (let i = 0; i < 12; i += 1) await settle();
    };
    setLocalReadCacheAccount("acc-1");
    try {
      await import("./router-tab-unread");
      await harness.service.load();
      threadReadHighWaterStore.seedIfMissing("rc-side", 1);
      await reconnect();
      visibility.set("hidden");
      const lists = harness.calls.get;
      version = "9";
      await reconnect();
      assert.equal(harness.tabs.store.replyUnreadCounts["rc-side"], 1);
      assert.equal(harness.calls.get, lists + 1);
    } finally {
      harness.cleanup();
      setLocalReadCacheAccount("");
    }
  });

  it("ensureRepliesForRuns fetches missing runs once and joins in-flight reply reads", async () => {
    const state = makeAssistantState([makeRouterSummary("rc-main", "Main")], "rc-main");
    let releaseReplies: (() => void) | null = null;
    const replyCalls: Array<readonly string[] | undefined> = [];
    const harness = createTestHarness({
      onHome: async () => makeHomePayload(state as never, "rc-main", "home"),
      onGet: async () => state,
      onReplies: async (_routerId, runIds) => {
        replyCalls.push(runIds);
        await new Promise<void>((resolve) => {
          releaseReplies = resolve;
        });
        return {
          replies: [
            {
              id: "rep-old-1",
              routerConversationId: "rc-main",
              runId: "run-old-1",
              kind: "reply",
              origin: "explicit_reply",
              channel: "feishu",
              text: "Earlier channel reply",
              createdAt: "2026-12-20T00:00:00Z",
            },
          ],
          toolSettledRunIds: [],
          dispatchReceiptRunIds: [],
        };
      },
    });
    try {
      await harness.service.load();
      const c1 = new AbortController();
      const c2 = new AbortController();
      const first = harness.service.ensureRepliesForRuns("rc-main", ["run-old-1"], c1.signal, {
        requireReplyId: "rep-old-1",
      });
      const second = harness.service.ensureRepliesForRuns("rc-main", ["run-old-1"], c2.signal, {
        requireReplyId: "rep-old-1",
      });
      assert.equal(replyCalls.length, 1, "concurrent callers share one inflight replies request");
      assert.deepEqual(replyCalls[0], ["run-old-1"]);
      releaseReplies!();
      await Promise.all([first, second]);
      assert.equal(
        harness.service.store.routerViews["rc-main"]?.replies.some((r) => r.id === "rep-old-1"),
        true,
      );

      // Once loaded, requiring the same replyId resolves with zero extra requests.
      await harness.service.ensureRepliesForRuns("rc-main", ["run-old-1"], c1.signal, {
        requireReplyId: "rep-old-1",
      });
      assert.equal(replyCalls.length, 1);
    } finally {
      harness.cleanup();
    }
  });

  it("ensureRepliesForRuns does not overwrite fresher refresh state and isolates caller aborts", async () => {
    const state = makeAssistantState([makeRouterSummary("rc-main", "Main")], "rc-main");
    let releaseFirst: (() => void) | null = null;
    let callIndex = 0;
    const harness = createTestHarness({
      onHome: async () => makeHomePayload(state as never, "rc-main", "home"),
      onGet: async () => state,
      onReplies: async (_routerId, runIds) => {
        callIndex += 1;
        if (callIndex === 1) {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
          return {
            replies: [
              {
                id: "q-1",
                routerConversationId: "rc-main",
                runId: "run-q-1",
                kind: "question",
                origin: "explicit_reply",
                channel: "web",
                text: "Proceed?",
                createdAt: "2026-12-20T00:00:00Z",
                question: { id: "q-1", kind: "owner_decision", decisionState: "pending", prompt: "Proceed?", pending: true, options: [] },
              },
              {
                id: "rep-old-2",
                routerConversationId: "rc-main",
                runId: "run-q-1",
                kind: "reply",
                origin: "explicit_reply",
                channel: "feishu",
                text: "Old reply",
                createdAt: "2026-12-20T00:00:01Z",
              },
            ],
            toolSettledRunIds: [],
            dispatchReceiptRunIds: [],
          };
        }
        // Newer refresh settles q-1 and marks run-q-1 settled before the first call returns.
        return {
          replies: [
            {
              id: "q-1",
              routerConversationId: "rc-main",
              runId: "run-q-1",
              kind: "question",
              origin: "explicit_reply",
              channel: "web",
              text: "Proceed?",
              createdAt: "2026-12-20T00:00:00Z",
              question: { id: "q-1", kind: "owner_decision", decisionState: "answered", prompt: "Proceed?", pending: false, answerText: "Yes", options: [] },
            },
          ],
          toolSettledRunIds: runIds ?? ["run-q-1"],
          dispatchReceiptRunIds: [],
        };
      },
    });
    try {
      await harness.service.load();
      const c1 = new AbortController();
      const c2 = new AbortController();
      const first = harness.service.ensureRepliesForRuns("rc-main", ["run-q-1"], c1.signal, {
        requireReplyId: "rep-old-2",
      });
      const second = harness.service.ensureRepliesForRuns("rc-main", ["run-q-1"], c2.signal, {
        requireReplyId: "rep-old-2",
      });

      // Aborting caller 1 only aborts its own wait; shared fetch continues for caller 2.
      c1.abort();
      await assert.rejects(first, /Abort/);

      // Newer refresh commits answered question and settled run first.
      await (harness.service as unknown as { readReplies(id: string, signal: AbortSignal): Promise<void> })
        .readReplies("rc-main", new AbortController().signal);
      assert.equal(
        harness.service.store.routerViews["rc-main"]?.replies.find((r) => r.id === "q-1")?.question?.pending,
        false,
      );

      // Now the older ensureRepliesForRuns finishes: must keep answered state and settled run, while backfilling rep-old-2.
      releaseFirst!();
      await second;
      const view = harness.service.store.routerViews["rc-main"];
      assert.equal(view?.replies.find((r) => r.id === "q-1")?.question?.pending, false);
      assert.equal(view?.toolSettledRunIds?.includes("run-q-1"), true);
      assert.equal(view?.replies.some((r) => r.id === "rep-old-2"), true);
    } finally {
      harness.cleanup();
    }
  });

  it("resetMain applies the server snapshot atomically without a torn setupAvailable=false window or duplicate home reads", async () => {
    const main = { routerConversationId: "rc-main", title: "Main", status: "active" };
    const side = { routerConversationId: "rc-side", title: "Side", status: "active" };
    const profile = {
      computerId: "comp-1",
      agentKey: "codex",
      modelSourceId: "official",
      model: "gpt-6.2-sol",
      reasoningEffort: "medium",
      speed: "",
      compactThreshold: "0",
      backup: null,
    };
    const beforeState = {
      mainRouterConversationId: "rc-main",
      routers: [main, side],
      setupState: "ready" as const,
      setupAvailable: false,
      routerProfile: profile,
      routerProfileState: "configured" as const,
      bindings: [],
      routersNextAfter: "",
    };
    const afterState = {
      mainRouterConversationId: "",
      routers: [side],
      setupState: "ready" as const,
      setupAvailable: true,
      routerProfile: profile,
      routerProfileState: "configured" as const,
      bindings: [],
      routersNextAfter: "",
    };
    const observedTornStates: Array<{ main: string; setupAvailable: boolean; setupState: string }> = [];
    const harness = createTestHarness({
      onHome: async () => makeHomePayload(beforeState, main.routerConversationId, main.title),
      onGet: async () => afterState,
      onResetMain: async () => afterState,
    });
    const unsubscribe = subscribe(harness.service.store, () => {
      const ag = harness.service.store.agent;
      if (ag && ag.mainRouterConversationId === "" && !ag.setupAvailable && ag.setupState === "ready") {
        observedTornStates.push({
          main: ag.mainRouterConversationId,
          setupAvailable: ag.setupAvailable,
          setupState: ag.setupState,
        });
      }
    });
    try {
      await harness.service.load();
      assert.equal(harness.service.store.agent?.mainRouterConversationId, "rc-main");
      assert.equal(harness.service.store.agent?.setupAvailable, false);
      const homesBeforeReset = harness.calls.home.length;
      const getsBeforeReset = harness.calls.get;

      await harness.service.resetMain("rc-main");

      assert.deepEqual(observedTornStates, []);
      assert.equal(harness.service.store.agent?.mainRouterConversationId, "");
      assert.equal(harness.service.store.agent?.setupAvailable, true);
      assert.equal(harness.service.store.agent?.setupState, "ready");
      assert.equal(harness.tabs.store.activeTabId, "");
      assert.equal(harness.calls.home.length, homesBeforeReset);
      assert.equal(harness.calls.get, getsBeforeReset);
    } finally {
      unsubscribe();
      harness.cleanup();
    }
  });

  it("resetMain recovers an in-flight uncached side tab load instead of leaving it blank", async () => {
    const main = { routerConversationId: "rc-main", title: "Main", status: "active" };
    const side = { routerConversationId: "rc-side", title: "Side", status: "active" };
    const beforeState = makeAssistantState([main, side], "rc-main");
    const afterState = {
      ...makeAssistantState([side], ""),
      setupAvailable: true,
      setupState: "ready" as const,
    };
    const sideLoadGate = Promise.withResolvers<ReturnType<typeof makeHomePayload>>();
    let sideReads = 0;
    const harness = createTestHarness({
      onHome: async (id) => {
        if (id === "rc-side") {
          sideReads += 1;
          if (sideReads === 1) return sideLoadGate.promise;
          return makeHomePayload(afterState, "rc-side", "Side");
        }
        return makeHomePayload(beforeState, "rc-main", "Main");
      },
      onGet: async () => afterState,
      onResetMain: async () => afterState,
    });
    try {
      await harness.service.load();
      // Switch to an uncached side tab while its load is still in flight.
      harness.service.selectTab("rc-side");
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(harness.service.store.selectedRouterConversationId, "rc-side");
      assert.equal(harness.service.store.currentRouterThreadId, "");

      // Reset main while the side tab's first read is still pending; its stale
      // response must be superseded by the post-reset recovery read.
      const resetting = harness.service.resetMain("rc-main");
      sideLoadGate.resolve(makeHomePayload(beforeState, "rc-side", "Side"));
      await resetting;

      assert.equal(harness.service.store.selectedRouterConversationId, "rc-side");
      assert.equal(harness.service.store.currentRouterThreadId, "rc-side");
      assert.ok(harness.service.thread, "side tab thread must be loaded after resetMain");
    } finally {
      sideLoadGate.resolve(makeHomePayload(afterState, "rc-side", "Side"));
      harness.cleanup();
    }
  });

  it("resetMain preserves tabs beyond page 1 when routersNextAfter is non-empty and requests summaries", async () => {
    const main = { routerConversationId: "rc-main", title: "Main", status: "active" };
    const sideA = { routerConversationId: "rc-side-a", title: "Side A", status: "active" };
    const sideFar = { routerConversationId: "rc-far", title: "Far Side", status: "active" };
    const beforeState = {
      ...makeAssistantState([main, sideA, sideFar], "rc-main"),
      routersNextAfter: "cursor-page-2",
    };
    // Post-reset snapshot returns only the first page (omitting rc-far) plus routersNextAfter.
    const afterPage1 = {
      ...makeAssistantState([sideA], ""),
      setupAvailable: true,
      setupState: "ready" as const,
      routersNextAfter: "cursor-page-2",
    };
    const afterFull = {
      ...makeAssistantState([sideA, sideFar], ""),
      setupAvailable: true,
      setupState: "ready" as const,
      routersNextAfter: "",
    };
    const harness = createTestHarness({
      savedTabs: { mainId: "rc-main", activeTabId: "rc-far", openTabOrder: ["rc-main", "rc-side-a", "rc-far"] },
      onHome: async (id) => makeHomePayload(beforeState, id || "rc-far", "Far Side"),
      onGet: async () => afterFull,
      onResetMain: async () => afterPage1,
    });
    try {
      await harness.service.load();
      assert.equal(harness.tabs.store.activeTabId, "rc-far");
      const getsBeforeReset = harness.calls.get;

      await harness.service.resetMain("rc-main");
      await new Promise((resolve) => setImmediate(resolve));

      assert.equal(harness.tabs.store.openTabOrder.includes("rc-far"), true);
      assert.equal(harness.tabs.store.activeTabId, "rc-far");
      assert.equal(harness.service.store.currentRouterThreadId, "rc-far");
      assert.ok(harness.calls.get > getsBeforeReset, "partial reset snapshot should schedule summaries read");
    } finally {
      harness.cleanup();
    }
  });

  it("resetMain treats a post-commit snapshot error as success when refresh confirms main changed", async () => {
    const main = { routerConversationId: "rc-main", title: "Main", status: "active" };
    const beforeState = makeAssistantState([main], "rc-main");
    const afterState = {
      ...makeAssistantState([], ""),
      setupAvailable: true,
      setupState: "ready" as const,
    };
    let currentState = beforeState;
    const harness = createTestHarness({
      onHome: async () => makeHomePayload(currentState, currentState.mainRouterConversationId, "Main"),
      onGet: async () => currentState,
      onResetMain: async () => {
        // Server committed the reset, then failed reading the follow-up snapshot.
        currentState = afterState;
        throw new Error("snapshot read timeout");
      },
    });
    try {
      await harness.service.load();
      harness.service.requestResetMain("rc-main");
      assert.equal(harness.service.store.resetMainConfirmId, "rc-main");

      await harness.service.resetMain("rc-main");

      assert.equal(harness.service.store.agent?.mainRouterConversationId, "");
      assert.equal(harness.service.store.agent?.setupAvailable, true);
      assert.equal(harness.service.store.resetMainConfirmId, "");
    } finally {
      harness.cleanup();
    }
  });
});
