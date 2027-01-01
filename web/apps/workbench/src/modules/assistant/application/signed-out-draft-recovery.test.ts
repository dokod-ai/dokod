import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function useDokodI18n(){return {t};} export function formatLocaleDateTime(v){return String(v ?? '');}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast = Object.assign(() => '1', { error(key){globalThis.__signedOutRecoveryToasts?.push(['error',key]);}, success(key){globalThis.__signedOutRecoveryToasts?.push(['success',key]);}, info(key){globalThis.__signedOutRecoveryToasts?.push(['info',key]);}, warning(){}, dismiss(){} });";
const LAST_SCREEN_STUB_URL =
  "data:text/javascript,export function captureAssistantPreviewWriteLease(){return null;} export function clearAccountAssistantLastScreenPreview(){} export function invalidateAssistantLastScreenCache(){} export function onAssistantLastScreenCacheInvalidated(){return () => {};} export function scheduleWriteAssistantLastScreenPreview(){} export function livePreviewImages(){return {read:()=>null};} export function peekPrefetchedAssistantLastScreenPreview(){return { settled: true, value: null };} export function prefetchAssistantLastScreenPreview(){return Promise.resolve(null);}";

let signedOutRecoveryImportSeq = 0;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/assistantLastScreenCache") || specifier.endsWith("/assistantLastScreenWriter")) {
      return { url: LAST_SCREEN_STUB_URL, shortCircuit: true };
    }
    if (
      specifier === "./signedOutDraftRecovery" &&
      context.parentURL?.startsWith("file:")
    ) {
      const hook = (
        globalThis as {
          __signedOutRecoveryImportMode?:
            | { readonly kind: "fail" }
            | {
                readonly kind: "delay";
                readonly onImportStart: () => void;
                readonly gate: Promise<void>;
              };
        }
      ).__signedOutRecoveryImportMode;
      const realUrl = pathToFileURL(
        fileURLToPath(new URL("./signedOutDraftRecovery.ts", context.parentURL)),
      ).href;
      if (hook?.kind === "fail") {
        signedOutRecoveryImportSeq += 1;
        return {
          url: `data:text/javascript,throw new Error("chunk load failed"); /* fail-${signedOutRecoveryImportSeq} */`,
          shortCircuit: true,
        };
      }
      if (hook?.kind === "delay") {
        signedOutRecoveryImportSeq += 1;
        return {
          url: `data:text/javascript,globalThis.__signedOutRecoveryImportMode?.onImportStart?.(); await globalThis.__signedOutRecoveryImportMode?.gate; export { applySignedOutDraftRecovery } from ${JSON.stringify(realUrl)}; /* delay-${signedOutRecoveryImportSeq} */`,
          shortCircuit: true,
        };
      }
      return { url: realUrl, shortCircuit: true };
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
const { HandoffListService } = await import("../../handoffs/application/handoffs-service.ts");
const { RouterConversationsService } = await import("./router-conversations-service.ts");
const {
  SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY,
  SIGNED_OUT_ASSISTANT_DRAFT_TTL_MS,
  bindSignedOutAssistantDraftAccount,
  clearBoundSignedOutAssistantDraft,
  clearSignedOutAssistantDraft,
  peekSignedOutAssistantDraft,
  writeSignedOutAssistantDraft,
} = await import("../../../shared/signedOutAssistantDraft.ts");
const { ASSISTANT_TABS_STORAGE_KEY_PREFIX } = await import("../../../shared/assistantBootPrefs.ts");
const { readStoredDraft, threadDraftKey } = await import("../../../shared/chat/composerDraftPersistence.ts");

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
  };
}

function makeHarness(options: {
  readonly accountId: string;
  readonly hasMainRouter: boolean;
  readonly extraRouters?: ReadonlyArray<string>;
  readonly existingDraftText?: string;
  readonly existingThreadSavedText?: string;
  readonly homeError?: Error;
  readonly sessionStorage: ReturnType<typeof createMemoryStorage>;
}) {
  const localStorage = createMemoryStorage(
    options.existingThreadSavedText
      ? {
          [ASSISTANT_TABS_STORAGE_KEY_PREFIX + options.accountId]: JSON.stringify({
            openTabOrder: ["rc-main"],
            activeTabId: "rc-main",
            mainId: "rc-main",
            text: { "rc-main": options.existingThreadSavedText },
          }),
        }
      : {},
  );
  const prevLocal = (globalThis as { localStorage?: unknown }).localStorage;
  const prevSession = (globalThis as { sessionStorage?: unknown }).sessionStorage;
  const toasts: Array<[string, string]> = [];
  (globalThis as { __signedOutRecoveryToasts?: Array<[string, string]> }).__signedOutRecoveryToasts = toasts;
  (globalThis as { localStorage?: unknown }).localStorage = localStorage;
  (globalThis as { sessionStorage?: unknown }).sessionStorage = options.sessionStorage;

  const tabs = new RouterConversationsService(options.accountId);
  const handoffs = new HandoffListService({
    listSnapshot: async () => ({ handoffs: [], runLinks: [] }),
    chain: async () => ({ handoffs: [], runLinks: [] }),
    get: async () => null,
    locate: async () => null,
  });
  let sendCount = 0;
  let draftRevision = 0;
  const localFiles = new Map<string, File>();
  const draft = {
    store: proxy({
      text: options.existingDraftText ?? "",
      loading: false,
      error: "",
      computers: [],
      computerless: true,
      agents: [],
      modelGroups: [],
      selection: { computerId: "", agentKey: "", modelSourceId: "", model: "" },
      attachments: [] as { id: string; name: string; type: "image" | "file"; status: "pending" | "uploading" | "ready" | "failed" }[],
    }),
    get draftRevision() {
      return draftRevision;
    },
    hasUnboundAttachments: false,
    pendingSubmission: null,
    computerless: true,
    canSubmit: false,
    retain: async () => {},
    load: async () => {},
    refresh: async () => {},
    changeText(text: string) {
      draftRevision += 1;
      draft.store.text = text;
    },
    addFiles(files: File[]) {
      draftRevision += 1;
      for (const file of files) {
        const id = `file-${localFiles.size + 1}`;
        localFiles.set(id, file);
        draft.store.attachments.push({
          id,
          name: file.name,
          type: file.type.startsWith("image/") ? "image" : "file",
          status: "pending",
        });
      }
    },
    removeAttachment(id: string) {
      draftRevision += 1;
      localFiles.delete(id);
      draft.store.attachments = draft.store.attachments.filter((item) => item.id !== id);
    },
    localAttachmentFile(id: string) {
      return localFiles.get(id);
    },
    beginSubmission: () => null,
    confirmSubmission() {},
    rejectSubmission() {},
    selectAgent: async () => {},
    selectTarget: async () => {},
    selectModel() {},
    openModels: async () => {},
    refreshModels: async () => {},
    openComputers() {},
    dispose() {},
  };

  let observedThreadStore: { text: string } | null = null;
  const observedThreadStores = new Map<string, { text: string }>();
  const threads = {
    async observe(threadId: string) {
      const existing = observedThreadStores.get(threadId);
      const threadStore = existing
        ? (existing as never)
        : proxy({
            thread: { id: threadId, origin: "router", readOnlyReason: "" },
            messages: [],
            runs: [],
            conversationRuns: [],
            attachments: [],
            phase: "ready",
            text: readStoredDraft(threadDraftKey(threadId), options.accountId).text,
            inputBusy: false,
            historyFocus: null,
          });
      observedThreadStores.set(threadId, threadStore);
      observedThreadStore = threadStore;
      return {
        thread: {
          store: threadStore,
          changeText(v: string) {
            threadStore.text = v;
          },
          addFiles() {},
          focusComposer() {},
          refresh: async () => {},
          send: async () => {
            sendCount += 1;
          },
          sendTextPreservingDraft: () => {
            sendCount += 1;
            return true;
          },
        },
        settings: { store: proxy({ thread: null }), load: async () => {} },
        initialRead: async () => {},
        dispose() {},
      };
    },
    reconcileRouters() {},
    dispose() {},
  };

  const extraRouterEntries = (options.extraRouters ?? []).map((id) => ({
    routerConversationId: id,
    title: id,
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
  }));
  const assistantState = options.hasMainRouter
    ? {
        mainRouterConversationId: "rc-main",
        routers: [
          {
            routerConversationId: "rc-main",
            title: "Main",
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
          },
          ...extraRouterEntries,
        ],
        routersNextAfter: "",
        bindings: [],
        setupAvailable: false,
        setupState: "ready",
        routerProfile: null,
        routerProfileState: "uninitialized",
        pendingReports: [],
      }
    : {
        mainRouterConversationId: "",
        routers: [],
        routersNextAfter: "",
        bindings: [],
        setupAvailable: true,
        setupState: "ready",
        routerProfile: null,
        routerProfileState: "uninitialized",
        pendingReports: [],
      };

  const api = {
    home: async () => {
      if (options.homeError) throw options.homeError;
      return {
        assistant: assistantState,
        routerConversation: options.hasMainRouter
          ? { id: "rc-main", status: "active", thread: null }
          : null,
        conversation: options.hasMainRouter
          ? {
              thread: { id: "rc-main", origin: "router", title: "Main" },
              messages: [],
              runs: [],
              hasMore: false,
            }
          : null,
        handoffs: [],
        runLinks: [],
        replies: [],
        guestConversations: [],
      };
    },
    routerProfile: async () => ({ profile: null }),
    get: async () => assistantState,
    listActiveRouters: async () => ({ routers: assistantState.routers, nextAfter: "" }),
    activeRouter: async () => null,
    replies: async () => ({ replies: [], toolSettledRunIds: [] }),
    initialize: async () => {
      sendCount += 1;
      throw new Error("initialize must never be called automatically");
    },
  };

  const service = new AssistantService(
    api as never,
    threads as never,
    handoffs as never,
    { id: options.accountId, displayName: "Test", avatarUrl: "" },
    draft as never,
    tabs,
    undefined,
    undefined,
  );

  return {
    service,
    draft,
    tabs,
    getThreadText: (id?: string) => (id ? (observedThreadStores.get(id)?.text ?? "") : (observedThreadStore?.text ?? "")),
    getSendCount: () => sendCount,
    toasts,
    cleanup() {
      service.dispose();
      (globalThis as { localStorage?: unknown }).localStorage = prevLocal;
      (globalThis as { sessionStorage?: unknown }).sessionStorage = prevSession;
      delete (globalThis as { __signedOutRecoveryToasts?: unknown }).__signedOutRecoveryToasts;
      delete (globalThis as { __signedOutRecoveryImportMode?: unknown }).__signedOutRecoveryImportMode;
    },
  };
}

describe("AssistantService signed-out draft recovery", () => {

  it("restores staged draft into an existing account's empty main conversation without auto-sending", async () => {
    const session = createMemoryStorage();
    writeSignedOutAssistantDraft("检查最近的 PR 状态", { storage: session });
    bindSignedOutAssistantDraftAccount("acc-existing", { storage: session });

    const harness = makeHarness({
      accountId: "acc-existing",
      hasMainRouter: true,
      sessionStorage: session,
    });
    try {
      await harness.service.load();
      assert.equal(harness.getThreadText(), "检查最近的 PR 状态");
      assert.equal(harness.getSendCount(), 0);
      assert.equal(session.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);
    } finally {
      harness.cleanup();
    }
  });

  it("never overwrites an account's existing non-empty draft and still clears sessionStorage to prevent cross-account leaks", async () => {
    const session = createMemoryStorage();
    writeSignedOutAssistantDraft("未登录时输入的新内容", { storage: session });
    bindSignedOutAssistantDraftAccount("acc-has-draft", { storage: session });

    const harness = makeHarness({
      accountId: "acc-has-draft",
      hasMainRouter: true,
      existingThreadSavedText: "账号里原本未发完的草稿",
      sessionStorage: session,
    });
    try {
      await harness.service.load();
      assert.equal(harness.getThreadText(), "账号里原本未发完的草稿");
      assert.equal(harness.getSendCount(), 0);
      assert.equal(session.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);
      assert.equal(harness.toasts.length, 0);
    } finally {
      harness.cleanup();
    }
  });

  it("never leaks an unconsumed draft when account A signs in, Home fails to load, and the tab logs out or switches to account B", async () => {
    // Subcase 1: Account A signs in, Home bootstrap fails (draft unconsumed), then explicit logout -> signed-out / account B sees nothing.
    const session1 = createMemoryStorage();
    writeSignedOutAssistantDraft("用户 A 的私密草稿", { storage: session1 });
    assert.equal(bindSignedOutAssistantDraftAccount("acc-A", { storage: session1 }), true);

    const failedHomeA = makeHarness({
      accountId: "acc-A",
      hasMainRouter: false,
      homeError: new Error("503 home unavailable"),
      sessionStorage: session1,
    });
    try {
      await failedHomeA.service.load();
      assert.equal(failedHomeA.service.store.phase, "failed");
      // Draft was not consumed by failed Home load, still bound strictly to acc-A.
      assert.ok(session1.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY));
    } finally {
      failedHomeA.cleanup();
    }

    // Account A logs out -> DokodApplication.logout() clears storage.
    clearSignedOutAssistantDraft({ storage: session1 });
    assert.equal(peekSignedOutAssistantDraft({ storage: session1 }), null);

    // Account B signs in within 15 minutes -> Home loads cleanly with empty composer.
    bindSignedOutAssistantDraftAccount("acc-B", { storage: session1 });
    const harnessB1 = makeHarness({
      accountId: "acc-B",
      hasMainRouter: false,
      sessionStorage: session1,
    });
    try {
      await harnessB1.service.load();
      assert.equal(harnessB1.draft.store.text, "");
      assert.equal(harnessB1.service.store.text, "");
      assert.equal(harnessB1.toasts.length, 0);
    } finally {
      harnessB1.cleanup();
    }

    // Subcase 2: Account A signs in, Home fails to load, session switches directly to Account B without logout.
    const session2 = createMemoryStorage();
    writeSignedOutAssistantDraft("用户 A 未消费草稿 2", { storage: session2 });
    assert.equal(bindSignedOutAssistantDraftAccount("acc-A", { storage: session2 }), true);

    const failedHomeA2 = makeHarness({
      accountId: "acc-A",
      hasMainRouter: false,
      homeError: new Error("network timeout"),
      sessionStorage: session2,
    });
    try {
      await failedHomeA2.service.load();
      assert.equal(failedHomeA2.service.store.phase, "failed");
    } finally {
      failedHomeA2.cleanup();
    }

    // Even if signed-out page or Account B runs before bind(), bound draft is rejected & cleared.
    assert.equal(peekSignedOutAssistantDraft({ storage: session2 }), null);
    assert.equal(session2.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);

    // Also test direct AssistantService consume by Account B when still bound to Account A.
    writeSignedOutAssistantDraft("用户 A 未消费草稿 3", { storage: session2 });
    assert.equal(bindSignedOutAssistantDraftAccount("acc-A", { storage: session2 }), true);
    const harnessB2 = makeHarness({
      accountId: "acc-B",
      hasMainRouter: false,
      sessionStorage: session2,
    });
    try {
      await harnessB2.service.load();
      assert.equal(harnessB2.draft.store.text, "");
      assert.equal(harnessB2.service.store.text, "");
      assert.equal(session2.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);
    } finally {
      harnessB2.cleanup();
    }

    // Subcase 3: Account A session expires (UNAUTHENTICATED) -> clearBoundSignedOutAssistantDraft wipes it.
    writeSignedOutAssistantDraft("用户 A 过期会话草稿", { storage: session2 });
    assert.equal(bindSignedOutAssistantDraftAccount("acc-A", { storage: session2 }), true);
    clearBoundSignedOutAssistantDraft({ storage: session2 });
    assert.equal(session2.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);

    // Subcase 4: An unbound draft (never confirmed to belong to acc-B) is rejected & cleared on authenticated consume.
    writeSignedOutAssistantDraft("未绑定账号的草稿", { storage: session2 });
    const harnessUnbound = makeHarness({
      accountId: "acc-B",
      hasMainRouter: false,
      sessionStorage: session2,
    });
    try {
      await harnessUnbound.service.load();
      assert.equal(harnessUnbound.draft.store.text, "");
      assert.equal(harnessUnbound.service.store.text, "");
      assert.equal(session2.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);
    } finally {
      harnessUnbound.cleanup();
    }
  });

  it("I4: revalidates selected thread and signal after dynamic import so switching conversations never writes into a stale tab", async () => {
    const session = createMemoryStorage();
    writeSignedOutAssistantDraft("跨会话竞态恢复草稿", { storage: session });
    bindSignedOutAssistantDraftAccount("acc-race", { storage: session });

    const importStarted = Promise.withResolvers<void>();
    const releaseImport = Promise.withResolvers<void>();
    (globalThis as { __signedOutRecoveryImportMode?: unknown }).__signedOutRecoveryImportMode = {
      kind: "delay",
      onImportStart: () => importStarted.resolve(),
      gate: releaseImport.promise,
    };

    const harness = makeHarness({
      accountId: "acc-race",
      hasMainRouter: true,
      extraRouters: ["rc-second"],
      sessionStorage: session,
    });
    try {
      const initialLoad = harness.service.load();
      await importStarted.promise;

      // User switches from rc-main to rc-second while signedOutDraftRecovery chunk is still loading.
      delete (globalThis as { __signedOutRecoveryImportMode?: unknown }).__signedOutRecoveryImportMode;
      harness.service.selectTab("rc-second");
      releaseImport.resolve();
      await initialLoad;
      await harness.service.refresh();

      // Stale rc-main must NOT receive the draft; active rc-second receives it once and clears storage.
      assert.equal(harness.getThreadText("rc-main"), "");
      assert.equal(harness.getThreadText("rc-second"), "跨会话竞态恢复草稿");
      assert.equal(session.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);
      assert.equal(harness.getSendCount(), 0);
    } finally {
      releaseImport.resolve();
      harness.cleanup();
    }
  });

  it("I4: does not permanently lock signed-out draft recovery if dynamic import fails transiently", async () => {
    const session = createMemoryStorage();
    writeSignedOutAssistantDraft("分包失败后重试恢复草稿", { storage: session });
    bindSignedOutAssistantDraftAccount("acc-retry", { storage: session });

    (globalThis as { __signedOutRecoveryImportMode?: unknown }).__signedOutRecoveryImportMode = {
      kind: "fail",
    };

    const harness = makeHarness({
      accountId: "acc-retry",
      hasMainRouter: false,
      sessionStorage: session,
    });
    try {
      await harness.service.load();
      // Failed dynamic import leaves storage intact and does not lock future recovery.
      assert.equal(harness.draft.store.text, "");
      assert.ok(session.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY));

      // Next refresh succeeds and restores the draft cleanly.
      delete (globalThis as { __signedOutRecoveryImportMode?: unknown }).__signedOutRecoveryImportMode;
      await harness.service.refresh();
      assert.equal(harness.draft.store.text, "分包失败后重试恢复草稿");
      assert.equal(harness.service.store.text, "分包失败后重试恢复草稿");
      assert.equal(session.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);
      assert.equal(harness.getSendCount(), 0);
    } finally {
      harness.cleanup();
    }
  });
});
