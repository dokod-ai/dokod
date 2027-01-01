import "../../../../scripts/transformTestTypes.mjs";
import { stubLocalStorage } from "../../../../scripts/stubLocalStorage.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it, type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio/vanilla";
import type { RouterSummary } from "@dokod/sdk";
import type { ThreadService } from "../../agent/contract.ts";
import type { AssistantDraftController } from "../contract.ts";
import type { AssistantApiPort, ThreadFactory, ThreadResources } from "../ports/assistant.ts";
import type { RouterConversationsService } from "./router-conversations-service.ts";

const I18N_STUB_URL =
  "data:text/javascript,export function formatLocaleNumber(n){return String(n);} export function t(key, args){return key;} export function formatLocaleDateTime(v){return String(v);} export function getDokodLocale(){return 'zh-CN';}";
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
const { RouterConversationsService: RealRouterConversationsService } = await import("./router-conversations-service.ts");
const { ComposerDraftRegistry, ROUTER_SETUP_DRAFT_KEY, routerDraftKey } = await import("../../../shared/chat/composerDraftStore.ts");
const { workbenchDraftSlotConfig } = await import("../../../shared/chat/workbenchDraftSlotConfig.ts");
const { flushAllPendingDrafts } = await import("../../../shared/chat/composerDraftPersistence.ts");
const { HandoffListService } = await import("../../handoffs/application/handoffs-service.ts");
const { DokodServerError } = await import("@dokod/sdk");
const { consumeRecentUserSend, resetRecentUserSendsForTest } = await import(
  "../../../shared/chat/sendMotion.ts"
);

function createStarterHarness(
  mode: "existing-router" | "initial-setup" | "local-draft",
  options?: {
    readonly failInitialSetup?: boolean;
    readonly failLocalDraftCreate?: boolean;
    readonly tabs?: RouterConversationsService;
  },
) {
  const routerId = "rc-main";
  const draftTabId = "draft-1";
  const routerSummary: RouterSummary = {
    routerConversationId: routerId,
    title: "Main",
    userTitleSet: false,
    computerId: "host-1",
    agentKey: "codex",
    modelSourceId: "src-1",
    model: "gpt-5",
    status: "active",
    runningRunId: "",
    queuedInputs: 0,
    setupState: "ready",
    createdAt: "2026-12-18T00:00:00.000Z",
    updatedAt: "2026-12-18T00:00:00.000Z",
  };

  const sentAuxiliary: Array<{
    readonly text: string;
    readonly mode: string;
    readonly skipSendPush?: boolean;
  }> = [];
  const createAndSendCalls: Array<{ readonly inputId: string; readonly text: string }> = [];
  const submittedDraftTexts: string[] = [];
  const capturedDraftSubmissions: Array<{ readonly text: string; readonly files: File[] }> = [];
  const threadAddedFiles: File[][] = [];
  const initializeCalls: Array<unknown> = [];

  const threadStore = proxy({
    thread: {
      id: routerId,
      computerId: "host-1",
      agentKey: "codex",
      modelSourceId: "src-1",
      model: "gpt-5",
      status: "open" as const,
      readOnlyReason: "",
    },
    text: "",
    attachments: [] as unknown[],
    draftMessageQuotes: {},
    websiteComments: [] as unknown[],
    messages: [] as unknown[],
    runs: [] as unknown[],
    conversationRuns: [] as unknown[],
    queuedInputs: [] as unknown[],
    pendingInputs: [] as unknown[],
    interactions: [] as unknown[],
    phase: "ready" as const,
    hasMore: false,
    switchingExecution: false,
    sendUnconfirmed: false,
    inputBusy: false,
    commandError: "",
    sendUnconfirmedError: "",
    replyTo: undefined,
    preparingInputId: null as string | null,
    stopOutcome: "",
  });

  const fakeThread = {
    store: threadStore,
    composerDraftRevision: 0,
    activeRun: undefined,
    changeText(value: string) {
      threadStore.text = value;
    },
    addFiles(files: File[]) {
      threadAddedFiles.push(files);
      threadStore.attachments = [
        ...threadStore.attachments,
        ...files.map((file, idx) => ({ id: `carried-${idx}`, name: file.name })),
      ];
    },
    focusComposer() {},
    clearReply() {},
    send() {
      threadStore.text = "";
      return Promise.resolve();
    },
    sendTextPreservingDraft(
      text: string,
      sendMode: "auto" | "queue",
      sendOptions?: { readonly skipSendPush?: boolean },
    ) {
      sentAuxiliary.push({ text, mode: sendMode, skipSendPush: sendOptions?.skipSendPush });
      return Promise.resolve();
    },
    sendCapturedDraft(input: { readonly text: string; readonly files: File[] }) {
      capturedDraftSubmissions.push({ text: input.text, files: [...input.files] });
      return Promise.resolve();
    },
    dispose() {},
  } as unknown as ThreadService;

  const createGate = Promise.withResolvers<void>();

  const api = {
    async home() {
      if (mode === "initial-setup") {
        return {
          assistant: {
            routers: [],
            mainRouterConversationId: "",
            setupState: "ready",
            bindings: [],
            setupAvailable: true,
            routersNextAfter: "",
            pendingReports: [],
          },
          routerConversation: null,
          conversation: null,
          handoffs: [],
          runLinks: [],
          replies: [],
          guestConversations: [],
        };
      }
      return {
        assistant: {
          routers: [routerSummary],
          mainRouterConversationId: routerId,
          setupState: "ready",
          bindings: [],
          setupAvailable: false,
          routersNextAfter: "",
          pendingReports: [],
        },
        routerConversation: { id: routerId, status: "active", thread: null },
        conversation: null,
        handoffs: [],
        runLinks: [],
        replies: [],
        guestConversations: [],
      };
    },
    async replies() {
      return { replies: [], nextCursor: "" };
    },
    async listActiveRouters() {
      return { routers: mode === "initial-setup" ? [] : [routerSummary], nextAfter: "" };
    },
    async createAndSend(_profile: unknown, inputId: string, content: ReadonlyArray<{ readonly type: string; readonly text?: string }>) {
      const text = content.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n");
      createAndSendCalls.push({ inputId, text });
      await createGate.promise;
      if (options?.failLocalDraftCreate) {
        throw new Error("create failed");
      }
      return {
        routerConversationId: "rc-side-1",
        queuedInput: { threadId: "th-side-1", state: "queued", runId: "run-1" },
      };
    },
    async initialize(selection: unknown) {
      initializeCalls.push(selection);
      await createGate.promise;
      if (options?.failInitialSetup) {
        throw new DokodServerError("FAILED_PRECONDITION", "setup failed", 400);
      }
      return {
        routers: [routerSummary],
        mainRouterConversationId: routerId,
        setupState: "ready",
        bindings: [],
        setupAvailable: false,
        routersNextAfter: "",
        pendingReports: [],
      };
    },
    async setupRouter() {
      await createGate.promise;
      throw new Error("aborted in test");
    },
  } as unknown as AssistantApiPort;

  const threads: ThreadFactory = {
    observe() {
      return {
        thread: fakeThread,
        settings: {
          store: proxy({ thread: threadStore.thread }),
          get executionSignal() {
            return new AbortController().signal;
          },
          load: () => Promise.resolve(),
        } as never,
        initialRead: () => Promise.resolve(),
        dispose() {},
      } as ThreadResources;
    },
    reconcileRouters() {},
    dispose() {},
  };

  const handoffs = new HandoffListService({
    listSnapshot: async () => ({ handoffs: [], runLinks: [] }),
    chain: async () => ({ handoffs: [], runLinks: [] }),
    get: async () => null,
    locate: async () => null,
  });

  const draftFiles = new Map<string, File>();
  const draftStore = proxy({
    text: "",
    loading: false,
    attachments: [] as Array<{ readonly id: string; readonly name: string; readonly type?: "file" | "image" }>,
    error: "",
    computers: [],
    agents: [],
    modelGroups: [],
    selection: {
      computerId: "host-1",
      agentKey: "codex",
      modelSourceId: "src-1",
      model: "gpt-5",
    },
  });
  let draftConfirmedCount = 0;
  let draftRejectedCount = 0;
  let service!: InstanceType<typeof AssistantService>;
  const draft = {
    store: draftStore,
    canSubmit: true,
    hostless: false,
    pendingSubmission: null,
    addFiles(files: File[]) {
      service.composerDraft(ROUTER_SETUP_DRAFT_KEY).addFiles(files, { preupload: false, enforceBudget: false });
      for (const file of files) {
        const id = `att-${draftFiles.size + 1}`;
        draftFiles.set(id, file);
        draftStore.attachments = [...draftStore.attachments, { id, name: file.name, type: "file" }];
      }
    },
    localAttachmentFile(id: string) {
      return draftFiles.get(id);
    },
    beginSubmission(text: string) {
      submittedDraftTexts.push(text);
      return {
        text,
        files: [...draftFiles.values()],
        selection: { ...draftStore.selection },
      };
    },
    confirmSubmission() {
      draftConfirmedCount += 1;
      draftStore.text = "";
      draftStore.attachments = [];
      draftFiles.clear();
    },
    rejectSubmission() {
      draftRejectedCount += 1;
    },
    changeText(value: string) {
      draftStore.text = value;
    },
    async waitForFirstInstallModel() {
      return true;
    },
    async load() {},
    async refresh() {},
  } as unknown as AssistantDraftController;

  const draftsRecord: Record<string, {
    readonly profile: {
      readonly computerId: string;
      readonly agentKey: string;
      readonly modelSourceId: string;
      readonly model: string;
      readonly title: string;
    };
    text: string;
    pending?: { readonly text: string; readonly inputId: string };
  }> =
    mode === "local-draft"
      ? {
          [draftTabId]: {
            profile: {
              computerId: "host-1",
              agentKey: "codex",
              modelSourceId: "src-1",
              model: "gpt-5",
              title: "",
            },
            text: "",
          },
        }
      : {};

  const tabsStore = options?.tabs?.store ?? proxy({
    activeTabId: mode === "initial-setup" ? "" : routerId,
    openTabOrder: mode === "local-draft" ? [routerId, draftTabId] : mode === "existing-router" ? [routerId] : [],
    drafts: draftsRecord,
    text: {} as Record<string, string>,
    unreadCounts: {},
    replyUnreadCounts: {},
    runActivity: {},
    pendingQuestions: {},
  });
  const tabs = options?.tabs ?? {
    store: tabsStore,
    reconcile() {},
    notifyDraftChanged() {},
    updateDraft(id: string, patch: { pending?: { text: string; inputId: string } }) {
      const entry = tabsStore.drafts[id];
      if (!entry) return;
      if ("pending" in patch) entry.pending = patch.pending;
    },
    replaceDraft(oldId: string, newId: string) {
      delete tabsStore.drafts[oldId];
      tabsStore.openTabOrder = tabsStore.openTabOrder.map((tab) => (tab === oldId ? newId : tab));
      if (tabsStore.activeTabId === oldId) tabsStore.activeTabId = newId;
    },
    markUnread() {},
    setReplyUnreadCount() {},
    setRunActivity() {},
    setPendingQuestion() {},
    select(id: string) {
      tabsStore.activeTabId = id;
    },
    isLikelyMain() {
      return mode !== "local-draft";
    },
  } as unknown as RouterConversationsService;

  const workbench = {
    computers: { store: proxy({ directory: { synced: true, computers: [{ computerId: "mac", status: "ready" }, { computerId: "cloud", status: "ready" }] } }) },
    location: { surface: "home" as const },
    onRealtimeHint() {
      return () => {};
    },
    peekLoadedThread() {
      return undefined;
    },
    peekPrefetchedSnapshot() {
      return undefined;
    },
  };

  service = new AssistantService(
    api,
    threads,
    handoffs,
    { id: "acct-1", displayName: "User", avatarUrl: "" },
    draft,
    tabs,
    workbench,
    undefined,
  );

  return {
    service,
    threadStore,
    draftStore,
    draft,
    tabsStore,
    sentAuxiliary,
    submittedDraftTexts,
    capturedDraftSubmissions,
    threadAddedFiles,
    createAndSendCalls,
    initializeCalls,
    get draftConfirmedCount() {
      return draftConfirmedCount;
    },
    get draftRejectedCount() {
      return draftRejectedCount;
    },
    releaseCreate: () => createGate.resolve(),
  };
}

describe("AssistantService.sendStarterPrompt click-to-send settle flow", () => {
  it("M2 path 1: dispatches with skipSendPush (settle motion) on an existing empty Router thread while preserving composer draft & attachments", async () => {
    resetRecentUserSendsForTest();
    const h = createStarterHarness("existing-router");
    try {
      await h.service.load();
      h.service.changeText("unfinished draft");
      h.threadStore.attachments = [{ id: "existing-att", name: "spec.pdf" }];

      const accepted = await h.service.sendStarterPrompt("随便聊聊，你能帮我做什么");
      assert.equal(accepted, true);
      assert.equal(h.sentAuxiliary.length, 1);
      assert.equal(h.sentAuxiliary[0]!.text, "随便聊聊，你能帮我做什么");
      assert.equal(h.sentAuxiliary[0]!.mode, "auto");
      assert.equal(h.sentAuxiliary[0]!.skipSendPush, true);
      assert.equal(h.threadStore.text, "unfinished draft");
      assert.equal(h.threadStore.attachments.length, 1);

      assert.equal(await h.service.sendStarterPrompt("   "), false);
      assert.equal(h.sentAuxiliary.length, 1);
    } finally {
      h.service.dispose();
    }
  });

  it("M2 path 2: initial Router creation sends pure-text starter without consuming or uploading unsent draft text/attachments, and carries them after promotion", async () => {
    resetRecentUserSendsForTest();
    const h = createStarterHarness("initial-setup");
    const unsentFile = new File(["secret draft"], "notes.pdf", { type: "application/pdf" });
    try {
      await h.service.load();
      h.service.changeText("my unfinished prompt");
      (h.draft as unknown as { addFiles(files: File[]): void }).addFiles([unsentFile]);

      const accepted = await h.service.sendStarterPrompt("帮我连上 GitHub 看个仓库");
      assert.equal(accepted, true);
      // Never called draft.beginSubmission -> draft attachments & text are NOT consumed with the starter!
      assert.deepEqual(h.submittedDraftTexts, []);
      assert.equal(h.draftStore.text, "my unfinished prompt");
      assert.equal(h.draftStore.attachments.length, 1);

      const pending = h.service.store.pendingInitialDraft;
      assert.ok(pending);
      assert.equal(pending.text, "帮我连上 GitHub 看个仓库");
      assert.deepEqual(pending.attachments, []);
      assert.equal(consumeRecentUserSend(pending.inputId, true, pending.inputId), "settle");

      // Release initialization and verify starter was handed to thread with files: [] while unsent draft & file carried into new thread.
      h.releaseCreate();
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(h.capturedDraftSubmissions.length, 1);
      assert.equal(h.capturedDraftSubmissions[0]!.text, "帮我连上 GitHub 看个仓库");
      assert.deepEqual(h.capturedDraftSubmissions[0]!.files, []);
      assert.equal(h.threadStore.text, "my unfinished prompt");
      assert.equal(h.threadAddedFiles.length, 1);
      assert.equal(h.threadAddedFiles[0]![0]!.name, "notes.pdf");
    } finally {
      h.service.dispose();
      h.releaseCreate();
    }
  });

  it("M2 path 2 (failure): initial Router setup failure leaves original unsent draft text & attachments completely intact", async () => {
    resetRecentUserSendsForTest();
    const h = createStarterHarness("initial-setup", { failInitialSetup: true });
    const unsentFile = new File(["keep me"], "keep.txt", { type: "text/plain" });
    try {
      await h.service.load();
      h.service.changeText("do not lose this");
      (h.draft as unknown as { addFiles(files: File[]): void }).addFiles([unsentFile]);

      const accepted = await h.service.sendStarterPrompt("帮我连上 GitHub 看个仓库");
      assert.equal(accepted, true);
      h.releaseCreate();
      await new Promise((r) => setTimeout(r, 20));

      assert.equal(h.draftRejectedCount, 0);
      assert.equal(h.draftStore.text, "do not lose this");
      assert.equal(h.draftStore.attachments.length, 1);
      assert.equal(h.service.store.pendingInitialDraft, null);
    } finally {
      h.service.dispose();
      h.releaseCreate();
    }
  });

  it("M2 path 3: local side-tab draft sends starter independently and preserves existing draft text on promotion and failure", async () => {
    resetRecentUserSendsForTest();
    const h = createStarterHarness("local-draft");
    try {
      await h.service.load();
      h.service.selectTab("draft-1");
      h.service.changeText("side tab unsent notes");

      const accepted = await h.service.sendStarterPrompt("定个每天早上的简报");
      assert.equal(accepted, true);
      const pending = h.tabsStore.drafts["draft-1"]?.pending;
      assert.ok(pending);
      assert.equal(pending.text, "定个每天早上的简报");
      assert.equal(h.service.composerDraft("router-draft:draft-1").store.text, "side tab unsent notes");
      assert.equal(consumeRecentUserSend(pending.inputId, true, pending.inputId), "settle");

      h.releaseCreate();
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(h.createAndSendCalls[0]!.text, "定个每天早上的简报");
      assert.equal(h.threadStore.text, "side tab unsent notes");
    } finally {
      h.service.dispose();
      h.releaseCreate();
    }
  });

  it("M2 path 4: captureFirstInstallDraft binds starterText independently without overwriting composer draft or attachments", async () => {
    resetRecentUserSendsForTest();
    const h = createStarterHarness("initial-setup");
    const unsentFile = new File(["stay local"], "stay.png", { type: "image/png" });
    try {
      await h.service.load();
      h.service.changeText("user draft before install");
      (h.draft as unknown as { addFiles(files: File[]): void }).addFiles([unsentFile]);

      const continuation = h.service.captureFirstInstallDraft(
        async () => {},
        "",
        { starterText: "随便聊聊，你能帮我做什么" },
      );
      assert.ok(continuation);
      // Capture never touches user's existing draft text or attachments.
      assert.equal(h.draftStore.text, "user draft before install");
      assert.equal(h.draftStore.attachments.length, 1);

      // Once install finishes, ready() sends the captured starter text with zero attachments.
      let onSendingCalls = 0;
      await continuation.ready(
        { ref: { computerId: "host-1", agentKey: "codex" } } as never,
        () => true,
        () => {
          onSendingCalls += 1;
        },
      );
      assert.equal(onSendingCalls, 1);
      assert.equal(h.service.store.pendingInitialDraft?.text, "随便聊聊，你能帮我做什么");
      assert.deepEqual(h.service.store.pendingInitialDraft?.attachments, []);
      assert.equal(h.draftStore.text, "user draft before install");
      assert.equal(h.draftStore.attachments.length, 1);
    } finally {
      h.service.dispose();
      h.releaseCreate();
    }
  });

  it("clears draft and records optimistic state synchronously inside send() before any microtask across router, initial-setup, and local-draft modes", async () => {
    resetRecentUserSendsForTest();
    const routerHarness = createStarterHarness("existing-router");
    const initialHarness = createStarterHarness("initial-setup");
    const draftHarness = createStarterHarness("local-draft");
    try {
      await routerHarness.service.load();
      routerHarness.service.changeText("hello router");
      const routerPromise = routerHarness.service.send("auto");
      // Must be cleared synchronously (before awaiting) so PromptEditor gets accepted=true immediately.
      assert.equal(routerHarness.threadStore.text, "");
      await routerPromise;

      await initialHarness.service.load();
      initialHarness.service.changeText("hello initial");
      const initialPromise = initialHarness.service.send("auto");
      assert.equal(initialHarness.service.store.pendingInitialDraft?.text, "hello initial");
      initialHarness.releaseCreate();
      await initialPromise;

      await draftHarness.service.load();
      draftHarness.service.selectTab("draft-1");
      draftHarness.service.changeText("hello side draft");
      const draftPromise = draftHarness.service.send("auto");
      assert.equal(draftHarness.service.composerDraft("router-draft:draft-1").store.text, "");
      assert.equal(draftHarness.tabsStore.drafts["draft-1"]?.pending?.text, "hello side draft");
      draftHarness.releaseCreate();
      await draftPromise;
    } finally {
      routerHarness.service.dispose();
      initialHarness.service.dispose();
      initialHarness.releaseCreate();
      draftHarness.service.dispose();
      draftHarness.releaseCreate();
    }
  });

  it("delegates first-session selection to the server (null initialize payload) when no retained profile exists, even if draft model is empty", async () => {
    resetRecentUserSendsForTest();
    const h = createStarterHarness("initial-setup");
    try {
      await h.service.load();
      (h.draft as unknown as { canSubmit: boolean }).canSubmit = false;
      h.draftStore.selection = { computerId: "", agentKey: "", modelSourceId: "", model: "" };
      h.service.changeText("first question without manual config");

      const sendPromise = h.service.send("auto");
      assert.equal(h.service.store.pendingInitialDraft?.text, "first question without manual config");
      assert.equal(h.service.store.pendingInitialDraft?.agentKey, "");
      h.releaseCreate();
      await sendPromise;

      assert.deepEqual(h.initializeCalls, [null]);
      assert.equal(h.capturedDraftSubmissions.length, 1);
      assert.equal(h.capturedDraftSubmissions[0]?.text, "first question without manual config");
    } finally {
      h.service.dispose();
      h.releaseCreate();
    }
  });
});

describe("Reload while the first message of a side conversation is being sent", () => {
  const profile = { computerId: "host-1", agentKey: "codex", modelSourceId: "src-1", model: "gpt-5" };

  async function openSideDraft(t: TestContext, options?: { readonly failLocalDraftCreate?: boolean }) {
    stubLocalStorage(t);
    const tabs = new RealRouterConversationsService("acct-1");
    const h = createStarterHarness("local-draft", { ...options, tabs });
    t.after(() => {
      h.service.dispose();
      h.releaseCreate();
      flushAllPendingDrafts();
    });
    await h.service.load();
    const id = tabs.createDraft(profile);
    /** The composer a page opened now would show for this tab, or null when it does not bring the tab back. */
    const reload = () => {
      if (!new RealRouterConversationsService("acct-1").store.drafts[id]) return null;
      const drafts = new ComposerDraftRegistry({
        accountId: "acct-1",
        lifetimeSignal: new AbortController().signal,
        resolveSlotConfig: workbenchDraftSlotConfig,
      });
      const { text, draftMessageQuotes } = drafts.get(routerDraftKey(id)).store;
      return { text, quotes: Object.values(draftMessageQuotes).map((quote) => quote.text) };
    };
    return { ...h, tabs, id, reload };
  }

  it("brings back the text with the content of its quotes", async (t) => {
    const h = await openSideDraft(t);
    assert.equal(h.service.insertMessageQuote({
      text: "the quoted passage",
      scope: "excerpt",
      origin: { title: "Review", url: "https://example.com/review" },
    }), true);
    const typed = `${h.service.composerDraft(routerDraftKey(h.id)).store.text}please check`;
    h.service.changeText(typed);
    void h.service.send();
    assert.ok(h.tabs.store.drafts[h.id]?.pending);
    assert.deepEqual(h.reload(), { text: typed, quotes: ["the quoted passage"] });
  });

  it("brings back the typed text, not the starter prompt that was sent beside it", async (t) => {
    const h = await openSideDraft(t, { failLocalDraftCreate: true });
    h.service.changeText("unsent notes");
    assert.equal(await h.service.sendStarterPrompt("daily briefing"), true);
    assert.ok(h.tabs.store.drafts[h.id]?.pending);
    assert.deepEqual(h.reload(), { text: "unsent notes", quotes: [] });

    h.releaseCreate();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(h.tabs.store.drafts[h.id]?.pending, undefined);
    h.service.dispose();
    assert.deepEqual(h.reload(), { text: "unsent notes", quotes: [] });
  });

  it("does not bring back a tab whose only content was the starter prompt", async (t) => {
    const h = await openSideDraft(t);
    assert.equal(await h.service.sendStarterPrompt("daily briefing"), true);
    assert.equal(h.reload(), null);
  });
});
