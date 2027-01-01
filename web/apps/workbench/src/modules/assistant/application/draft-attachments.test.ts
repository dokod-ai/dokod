import "../../../../scripts/transformTestTypes.mjs";
import { stubLocalStorage } from "../../../../scripts/stubLocalStorage.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it, type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio/vanilla";
import { DokodClientError, DokodServerError, type InputBlock, type InputMentions, type RouterSummary } from "@dokod/sdk";
import type { DraftKey } from "../../../shared/chat/composerDraftPersistence.ts";
import type { DraftAttachmentBatch, ThreadService } from "../../agent/contract.ts";
import type { AssistantDraftController } from "../contract.ts";
import type { AssistantApiPort, ThreadFactory, ThreadResources } from "../ports/assistant.ts";
import type { RouterConversationsService } from "./router-conversations-service.ts";

const I18N_STUB = "data:text/javascript,export const formatLocaleNumber=String,t=k=>k,formatLocaleDateTime=String,getDokodLocale=()=>'zh-CN';";
const SONNER_STUB = "data:text/javascript,export const toast={error(m){globalThis.__errorToasts?.push(m)},info(){},warning(){},success(){}};";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") return { url: I18N_STUB, shortCircuit: true };
    if (specifier === "@dokod/ui-system/components/sonner") return { url: SONNER_STUB, shortCircuit: true };
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const { AssistantService } = await import("./assistant-service.ts");
const { RouterConversationsService: RealRouterConversationsService } = await import("./router-conversations-service.ts");
const { HandoffListService } = await import("../../handoffs/application/handoffs-service.ts");
const { setupTabId } = await import("../domain/routerConversations.ts");
const { HistoricalAttachmentService } = await import("../../agent/application/historicalAttachmentService.ts");
const { ThreadService: RealThreadService } = await import("../../agent/application/threadService.ts");
const {
  ComposerDraftRegistry,
  DraftAttachmentStore,
  ROUTER_SETUP_DRAFT_KEY,
  ensureDraftAttachmentsUploaded,
  MAX_CONCURRENT_DRAFT_UPLOADS,
  checkAccountDraftBudget,
  routerDraftKey,
  sharedDraftFileUploader,
  threadDraftKey,
} = await import("../../../shared/chat/draftAttachments.ts");
const { workbenchDraftSlotConfig } = await import("../../../shared/chat/workbenchDraftSlotConfig.ts");
const { flushAllPendingDrafts, readStoredDraft } = await import("../../../shared/chat/composerDraftPersistence.ts");

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const makeRouter = (id: string, title = "Main"): RouterSummary => ({
  routerConversationId: id, title, userTitleSet: false, computerId: "comp-1", agentKey: "codex",
  modelSourceId: "src-1", model: "gpt-5", status: "active", setupState: "ready",
  runningRunId: "", queuedInputs: 0, createdAt: "2026-12-20T00:00:00Z", updatedAt: "2026-12-20T00:00:00Z",
});

function createHarness(options?: {
  readonly mode?: "local-draft" | "initial-setup";
  readonly failCreateAndSend?: boolean;
  readonly reverseReceipt?: boolean;
  readonly refuseCreateAndSend?: boolean;
  readonly failObserveSide?: boolean;
  readonly failInitialize?: Error;
  readonly failUnbind?: Error;
  readonly extraRouters?: readonly RouterSummary[];
}) {
  const mode = options?.mode ?? "local-draft";
  const routerId = "rc-main";
  const draftTabId = "draft-1";
  const mainRouter = makeRouter(routerId);
  const extraRouters = [...(options?.extraRouters ?? [])];
  const uploads: string[] = [];
  const createAndSendCalls: Array<{ inputId: string; content: readonly InputBlock[]; mentions?: InputMentions }> = [];
  const adopted: Array<{ threadId: string; name: string; resourceId?: string }> = [];
  const historicalAttachments = new HistoricalAttachmentService({} as ConstructorParameters<typeof HistoricalAttachmentService>[0]);
  const rejected: string[] = [];
  const unread: Array<[string, unknown]> = [];

  let gate = Promise.withResolvers<void>();
  let hasMain = mode === "local-draft";

  const tabsStore = proxy({
    openTabOrder: mode === "local-draft"
      ? [routerId, draftTabId, ...extraRouters.map((r) => r.routerConversationId)]
      : extraRouters.map((r) => r.routerConversationId),
    activeTabId: mode === "local-draft" ? draftTabId : "",
    drafts: mode === "local-draft"
      ? { [draftTabId]: { profile: { computerId: "comp-1", agentKey: "codex", modelSourceId: "src-1", model: "gpt-5" }, text: "" } }
      : {} as Record<string, { profile: { computerId: string; agentKey: string; modelSourceId: string; model: string }; text: string; pending?: { inputId: string; text: string; attachments?: readonly { name: string }[] } }>,
    text: {} as Record<string, string>,
    unreadCounts: {}, replyUnreadCounts: {}, pendingQuestions: {}, runActivity: {},
  });

  const noop = () => {};
  const tabs = {
    store: tabsStore, selectionRevision: 0,
    reconcile(_ids: readonly string[], mainId: string) {
      if (mainId && !tabsStore.openTabOrder.includes(mainId)) tabsStore.openTabOrder = [mainId, ...tabsStore.openTabOrder];
      if (!tabsStore.activeTabId && mainId) tabsStore.activeTabId = mainId;
    },
    select(id: string) { tabsStore.activeTabId = id; },
    updateDraft(id: string, patch: Record<string, unknown>) {
      if (tabsStore.drafts[id]) tabsStore.drafts[id] = { ...tabsStore.drafts[id]!, ...patch };
    },
    replaceDraft(oldId: string, newId: string) {
      tabsStore.openTabOrder = tabsStore.openTabOrder.map((t) => (t === oldId ? newId : t));
      delete tabsStore.drafts[oldId];
      if (tabsStore.activeTabId === oldId) tabsStore.activeTabId = newId;
    },
    remove(id: string) { tabsStore.openTabOrder = tabsStore.openTabOrder.filter((t) => t !== id); delete tabsStore.drafts[id]; },
    notifyDraftChanged: noop,
    isLikelyMain: () => mode !== "local-draft",
    lastSelectedAt: () => undefined,
    flush: noop, markUnread(id: string, options: unknown) { unread.push([id, options]); }, setReplyUnreadCount: noop, setRunActivity: noop, setPendingQuestion: noop, syncReceipts: noop, syncPendingQuestions: noop,
  } as unknown as RouterConversationsService;

  const threads: ThreadFactory = {
    async observe(id) {
      if (options?.failObserveSide && id === "rc-side-1") throw new Error("observe failed");
      const store = proxy({
        thread: { id, origin: "router", status: "open", agentComputerId: "comp-1", workspaceComputerId: "comp-1", agentKey: "codex", modelSourceId: "src-1", model: "gpt-5", readOnlyReason: "" },
        phase: "ready" as const, text: "", attachments: [], draftMessageQuotes: {}, websiteComments: [], replyTo: null, messages: [], runs: [], conversationRuns: [],
        pendingInputs: [], queuedInputs: [], switchingExecution: false, sendUnconfirmed: false, commandError: "", sendUnconfirmedError: "",
      });
      const thread = {
        store, historicalAttachments: id === "rc-side-1" ? historicalAttachments : undefined, composerDraftRevision: 0,
        changeText(text: string) { store.text = text; },
        clearReply() { store.replyTo = null; },
        addFiles: noop,
        adoptDraftAttachments(batch: DraftAttachmentBatch) {
          for (const item of batch.attachments) adopted.push({ threadId: id, name: item.name, resourceId: item.reference?.resourceId });
        },
        sendCapturedDraft: async () => {},
        rejectCreatingInput(input: { inputId: string }) { rejected.push(input.inputId); },
        dispose: noop,
      } as unknown as ThreadService;
      return { thread, settings: { store: proxy({ thread: store.thread }), load: async () => {}, dispose: noop }, initialRead: async () => {}, dispose: () => thread.historicalAttachments?.dispose() } as unknown as ThreadResources;
    },
    reconcileRouters: noop, dispose: noop,
  };

  const localDraftFiles = new Map<string, File>();
  const draftStore = proxy({
    text: "", loading: false, error: "", computers: [], computerless: false, agents: [], modelGroups: [],
    selection: { computerId: "comp-1", agentKey: "codex", modelSourceId: "src-1", model: "gpt-5" },
    attachments: [] as Array<{ id: string; name: string; type: "image" | "file"; status: "pending" }>,
  });
  const draft = {
    store: draftStore, canSubmit: mode === "initial-setup", computerless: false, draftRevision: 0, hasUnboundAttachments: false, pendingSubmission: null,
    load: async () => {}, refresh: async () => {},
    confirmSubmission() {
      draftStore.text = "";
      draftStore.attachments = [];
      localDraftFiles.clear();
    },
    rejectSubmission: noop, dispose: noop,
    changeText(text: string) { draftStore.text = text; },
    addFiles(files: File[]) {
      for (const file of files) {
        const id = `draft-f-${localDraftFiles.size + 1}`;
        localDraftFiles.set(id, file);
        draftStore.attachments.push({ id, name: file.name, type: file.type.startsWith("image/") ? "image" : "file", status: "pending" });
      }
    },
    removeAttachment(id: string) { localDraftFiles.delete(id); draftStore.attachments = draftStore.attachments.filter((i) => i.id !== id); },
    localAttachmentFile: (id: string) => localDraftFiles.get(id),
    beginSubmission(text: string) {
      const files = [...localDraftFiles.values()];
      draftStore.text = ""; draftStore.attachments = []; localDraftFiles.clear();
      return { text, files, selection: { ...draftStore.selection } };
    },
  } as unknown as AssistantDraftController;

  const snapshot = () => ({
    routers: [...(hasMain ? [mainRouter] : []), ...extraRouters],
    mainRouterConversationId: hasMain ? routerId : "",
    setupState: "ready", setupAvailable: !hasMain, routerProfile: null, routerProfileState: "uninitialized", bindings: [], routersNextAfter: "",
    pendingReports: [],
  });

  const api = {
    async home(requestedRouterId?: string) {
      const assistant = snapshot();
      const targetId = requestedRouterId && assistant.routers.some((r) => r.routerConversationId === requestedRouterId)
        ? requestedRouterId : assistant.mainRouterConversationId;
      return {
        assistant, routerConversation: targetId ? { id: targetId, status: "active" as const, thread: null } : null,
        conversation: null, handoffs: [], runLinks: [], replies: [], guestConversations: [],
      };
    },
    get: async () => snapshot(),
    replies: async () => ({ replies: [], nextCursor: "" }),
    listActiveRouters: async () => ({ routers: snapshot().routers, nextAfter: "" }),
    async uploadFile(file: File) { uploads.push(file.name); return `res-${uploads.length}`; },
    async createAndSend(_profile: unknown, inputId: string, content: readonly InputBlock[], _signal: AbortSignal, mentions?: InputMentions) {
      createAndSendCalls.push({ inputId, content, mentions });
      await gate.promise;
      if (options?.failCreateAndSend) throw new Error("create failed");
      if (!extraRouters.some((r) => r.routerConversationId === "rc-side-1")) extraRouters.push(makeRouter("rc-side-1", "Side"));
      return {
        routerConversationId: "rc-side-1",
        queuedInput: {
          inputId, threadId: "rc-side-1", state: "queued", version: "2", runId: "run-1",
          content: (options?.reverseReceipt ? content.toReversed() : content).map((block, i) => block.type === "text" ? block : {
            type: block.type, name: block.name, attachmentId: `saved-${i}`,
          }),
          ...(options?.refuseCreateAndSend ? { errorClass: "FAILURE_CLASS_COMPUTER_QUOTA" } : {}),
        },
      };
    },
    async initialize() {
      await gate.promise;
      if (options?.failInitialize) throw options.failInitialize;
      hasMain = true;
      return snapshot();
    },
    async unbind() { if (options?.failUnbind) throw options.failUnbind; },
  } as unknown as AssistantApiPort;

  const handoffs = new HandoffListService({
    listSnapshot: async () => ({ handoffs: [], runLinks: [] }),
    chain: async () => ({ handoffs: [], runLinks: [] }),
    get: async () => null,
    locate: async () => null,
  });
  const service = new AssistantService(api, threads, handoffs, { id: "acc-1", displayName: "Alice" }, draft, tabs, undefined, undefined);

  return {
    service, draft, tabsStore, draftTabId, uploads, historicalAttachments, createAndSendCalls, adopted, rejected, unread,
    resolveGate: () => gate.resolve(),
  };
}

describe("Unified draft attachments across new tab and transition progress", () => {
  it("allows attachment-only send on a new tab draft, renders optimistic preview, and forwards InputBlock[] to createAndSend", async () => {
    const h = createHarness({ mode: "local-draft" });
    try {
      await h.service.load();
      const draftSlot = h.service.composerDraft(routerDraftKey(h.draftTabId));
      draftSlot.addFiles([new File(["img"], "wireframe.png", { type: "image/png" })]);
      await tick(10);
      assert.deepEqual(h.uploads, ["wireframe.png"]);
      assert.equal(draftSlot.store.attachments[0]?.status, "ready");

      const sending = h.service.send();
      assert.equal(h.tabsStore.drafts[h.draftTabId]?.pending?.attachments?.[0]?.name, "wireframe.png");
      h.resolveGate();
      await sending;

      assert.deepEqual(h.createAndSendCalls[0]!.content, [{ type: "image", resourceId: "res-1", name: "wireframe.png" }]);
      assert.equal(h.tabsStore.activeTabId, "rc-side-1");
    } finally { h.service.dispose(); }
  });

  it("hands only image previews to the new conversation until load or expiry", async (t) => {
    await withTrackedObjectUrls(async ({ revoked }) => {
      const h = createHarness();
      try {
        await h.service.load();
        const slot = h.service.composerDraft(routerDraftKey(h.draftTabId));
        slot.addFiles([
          new File(["a"], "a.png", { type: "image/png" }),
          new File(["b"], "b.pdf", { type: "application/pdf" }),
          new File(["c"], "c.png", { type: "image/png" }),
        ]);
        const first = slot.store.attachments[0]?.previewUrl;
        const last = slot.store.attachments[2]?.previewUrl;
        assert.ok(first && last && first !== last);
        t.mock.timers.enable({ apis: ["setTimeout"] });
        h.resolveGate();
        await h.service.send();
        const history = h.historicalAttachments;
        assert.deepEqual(history.store.localPreviews, { "saved-0": first, "saved-2": last });
        assert.ok(!revoked.includes(first) && !revoked.includes(last));
        history.releaseLocalPreview("saved-0");
        t.mock.timers.tick(599_999);
        assert.equal(history.store.localPreviews["saved-2"], last);
        assert.ok(!revoked.includes(last));
        t.mock.timers.tick(1);
        assert.deepEqual(history.store.localPreviews, {});
        history.releaseLocalPreview("saved-2");
        history.dispose();
        assert.deepEqual(revoked.filter(url => url === first || url === last), [first, last]);
      } finally { h.service.dispose(); }
    });
  });

  it("does not attach the wrong local image when receipt order changes", async () => {
    await withTrackedObjectUrls(async ({ created, revoked }) => {
      const h = createHarness({ reverseReceipt: true });
      try {
        await h.service.load();
        const slot = h.service.composerDraft(routerDraftKey(h.draftTabId));
        slot.addFiles(["a.png", "b.png"].map(name => new File([name], name, { type: "image/png" })));
        h.resolveGate();
        await h.service.send();
        assert.equal(h.tabsStore.activeTabId, "rc-side-1");
        assert.deepEqual(h.historicalAttachments.store.localPreviews, {});
        assert.equal(created.length, 2);
        assert.deepEqual(revoked, created);
      } finally { h.service.dispose(); }
    });
  });

  it("restores draft attachments (keeping uploaded resourceId) when new-tab createAndSend fails", async () => {
    const h = createHarness({ mode: "local-draft", failCreateAndSend: true });
    try {
      await h.service.load();
      const draftSlot = h.service.composerDraft(routerDraftKey(h.draftTabId));
      draftSlot.setText("看看这个报告", { persist: true });
      draftSlot.addFiles([new File(["pdf"], "report.pdf", { type: "application/pdf" })]);
      await tick(10);

      h.resolveGate();
      await h.service.send();

      assert.equal(draftSlot.store.text, "看看这个报告");
      assert.equal(h.tabsStore.drafts[h.draftTabId]?.pending, undefined);
      assert.deepEqual(draftSlot.store.attachments[0]?.reference, { resourceId: "res-1" });
    } finally { h.service.dispose(); }
  });

  it("returns a refused first message and its attachments to the new conversation's composer", async () => {
    for (const leave of [false, true]) {
      const h = createHarness({ mode: "local-draft", refuseCreateAndSend: true });
      try {
        await h.service.load();
        const draftSlot = h.service.composerDraft(routerDraftKey(h.draftTabId));
        draftSlot.setText("看看这个报告", { persist: true });
        draftSlot.addFiles([new File(["pdf"], "report.pdf", { type: "application/pdf" })]);
        await tick(10);

        const sending = h.service.send();
        if (leave) h.service.selectTab("rc-main");
        h.resolveGate();
        await sending;
        await tick();

        assert.deepEqual(h.rejected, [h.createAndSendCalls[0]!.inputId]);
        assert.deepEqual(h.unread, leave ? [["rc-side-1", { failure: "send" }]] : []);
        if (leave) {
          assert.equal(h.service.composerDraft(threadDraftKey("rc-side-1")).store.text, "看看这个报告");
          h.service.selectTab("rc-side-1");
          await tick(30);
        }
        assert.equal(h.service.thread?.store.text, "看看这个报告");
        assert.deepEqual(h.adopted, [{ threadId: "rc-side-1", name: "report.pdf", resourceId: "res-1" }]);
      } finally { h.service.dispose(); }
    }
  });

  it("does not also return a refused first message that could not be withdrawn", async () => {
    const h = createHarness({ mode: "local-draft", refuseCreateAndSend: true, failObserveSide: true });
    try {
      await h.service.load();
      h.service.composerDraft(routerDraftKey(h.draftTabId)).setText("看看这个报告", { persist: true });
      const sending = h.service.send();
      h.service.selectTab("rc-main");
      h.resolveGate();
      await sending;
      assert.deepEqual(h.rejected, []);
      assert.equal(h.service.composerDraft(threadDraftKey("rc-side-1")).store.text, "");
      assert.equal(h.tabsStore.drafts[h.draftTabId], undefined);
    } finally { h.service.dispose(); }
  });

  it("preserves new-tab draft attachments on starter prompt, both when staying and when switching tabs before response", async () => {
    const h = createHarness({ mode: "local-draft" });
    try {
      await h.service.load();
      h.service.composerDraft(routerDraftKey(h.draftTabId)).addFiles([new File(["pdf"], "stay.pdf", { type: "application/pdf" })]);
      await tick(10);

      const sending = h.service.sendStarterPrompt("先帮我总结今日待办");
      h.service.selectTab("rc-main");
      h.resolveGate();
      await sending;
      await tick();

      assert.equal(h.adopted.length, 0);
      assert.deepEqual(h.createAndSendCalls[0]!.content, [{ type: "text", text: "先帮我总结今日待办" }]);

      h.service.selectTab("rc-side-1");
      await tick(30);
      assert.deepEqual(h.adopted.map(({ threadId, name, resourceId }) => ({ threadId, name, resourceId })), [
        { threadId: "rc-side-1", name: "stay.pdf", resourceId: "res-1" },
      ]);
    } finally { h.service.dispose(); }
  });

  it("hands off setup follow-up attachments staged during InitialDraftProgress into the initialized Thread", async () => {
    const h = createHarness({ mode: "initial-setup" });
    try {
      await h.service.load();
      h.draft.changeText("首条消息");
      const sending = h.service.send();
      const setupSlot = h.service.composerDraft(ROUTER_SETUP_DRAFT_KEY);
      h.service.changeText("补充这张图");
      setupSlot.addFiles([new File(["png"], "follow.png", { type: "image/png" })]);
      await tick(10);
      h.resolveGate();
      await sending;

      assert.equal(h.service.thread?.store.text, "补充这张图");
      assert.equal(setupSlot.hasContent(), false);
      assert.deepEqual(h.adopted.map(({ threadId, name, resourceId }) => ({ threadId, name, resourceId })), [
        { threadId: "rc-main", name: "follow.png", resourceId: "res-1" },
      ]);
    } finally { h.service.dispose(); }
  });

  it("omits whitespace-only text blocks and reserves one slot for Router webEnvelope in budget checks", async () => {
    const h = createHarness({ mode: "local-draft" });
    try {
      await h.service.load();
      const draftSlot = h.service.composerDraft(routerDraftKey(h.draftTabId));
      draftSlot.setText("   \n\t  ", { persist: true });
      draftSlot.addFiles([new File(["img"], "blank-text.png", { type: "image/png" })]);
      await tick(10);

      h.resolveGate();
      await h.service.send();
      assert.deepEqual(h.createAndSendCalls[0]!.content, [{ type: "image", resourceId: "res-1", name: "blank-text.png" }]);

      const makeAtts = (n: number) => Array.from({ length: n }, () => ({ type: "file" as const, sizeBytes: 10 }));
      assert.equal(checkAccountDraftBudget("", makeAtts(63)), null);
      assert.equal(checkAccountDraftBudget("", makeAtts(64)), "agent.errors.inputTooManyBlocks");
      assert.equal(checkAccountDraftBudget("hello", makeAtts(63)), "agent.errors.inputTooManyBlocks");
      assert.equal(checkAccountDraftBudget("hello", makeAtts(62)), null);
    } finally { h.service.dispose(); }
  });

  it("refuses a text-only new-tab message over the text limit before sending it, and sends one exactly at the limit", async () => {
    const h = createHarness({ mode: "local-draft" });
    try {
      await h.service.load();
      h.resolveGate();
      h.service.changeText("x".repeat(1024 * 1024 + 1));
      await h.service.send();
      assert.equal(h.createAndSendCalls.length, 0);
      assert.equal(h.service.composerDraft(routerDraftKey(h.draftTabId)).store.text.length, 1024 * 1024 + 1, "the draft keeps its text");

      h.service.changeText("x".repeat(1024 * 1024));
      await h.service.send();
      assert.equal(h.createAndSendCalls.length, 1);
    } finally { h.service.dispose(); }
  });

  it("promotes setup follow-up attachments to main Thread even when initial setup completes while viewing another tab", async () => {
    const h = createHarness({ mode: "initial-setup", extraRouters: [makeRouter("rc-side-existing", "Side")] });
    try {
      await h.service.load();
      h.draft.changeText("首条消息");
      const sending = h.service.send();

      const setupSlot = h.service.composerDraft(ROUTER_SETUP_DRAFT_KEY);
      setupSlot.addFiles([new File(["pdf"], "later.pdf", { type: "application/pdf" })]);
      await tick(10);
      h.service.selectTab("rc-side-existing");
      await tick();

      h.resolveGate();
      await sending;
      await h.service.refresh();
      assert.equal(setupSlot.hasContent(), false, "router-setup promoted directly into thread:rc-main");
      assert.equal(h.service.composerDraft(threadDraftKey("rc-main")).hasAttachments(), true);
      assert.equal(h.adopted.length, 0);

      h.service.selectTab("rc-main");
      await tick(30);
      assert.equal(h.service.composerDraft(threadDraftKey("rc-main")).hasContent(), false);
      assert.deepEqual(h.adopted.map(({ threadId, name, resourceId }) => ({ threadId, name, resourceId })), [
        { threadId: "rc-main", name: "later.pdf", resourceId: "res-1" },
      ]);
    } finally { h.service.dispose(); }
  });
});

async function withTrackedObjectUrls(
  fn: (tracker: { readonly created: string[]; readonly revoked: string[] }) => Promise<void> | void,
): Promise<void> {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const created: string[] = [];
  const revoked: string[] = [];
  let seq = 0;
  URL.createObjectURL = (() => {
    const url = `blob:test-${++seq}`;
    created.push(url);
    return url;
  }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = ((url: string) => {
    revoked.push(url);
  }) as typeof URL.revokeObjectURL;
  try {
    await fn({ created, revoked });
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  }
}

function makeFakeSizedFile(name: string, sizeBytes: number, type = "application/octet-stream"): File {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: sizeBytes, configurable: true });
  return file;
}

function createRealThreadHarness(options?: {
  readonly id?: string;
  readonly uploadFile?: (file: File, signal: AbortSignal) => Promise<string>;
  readonly acceptInput?: (target: string, inputId: string, content: readonly InputBlock[]) => Promise<unknown>;
  readonly draftRegistry?: InstanceType<typeof ComposerDraftRegistry>;
}) {
  const id = options?.id ?? "rc-main";
  const threadModel = {
    id,
    title: "Main",
    status: "open",
    origin: "router",
    agentKey: "codex",
    agentComputerId: "comp-1",
    workspaceComputerId: "comp-1",
    modelSourceId: "src-1",
    model: "gpt-5",
    cwd: "/workspace",
    createdAt: "2026-12-20T00:00:00Z",
  };
  const uploadCalls: Array<{ name: string; signal: AbortSignal }> = [];
  const acceptCalls: Array<{ target: string; inputId: string; content: readonly InputBlock[] }> = [];
  const acceptImpl = async (target: string, inputId: string, content: readonly InputBlock[]) => {
    acceptCalls.push({ target, inputId, content });
    if (options?.acceptInput) return options.acceptInput(target, inputId, content);
    return {
      id: `qi-${acceptCalls.length}`,
      threadId: id,
      inputId,
      state: "admitted",
      version: "1",
      prompt: "",
      content: [],
      acceptedOrder: String(acceptCalls.length),
      acceptedAtUnixMs: String(Date.now()),
    };
  };
  const port = {
    thread: async () => threadModel,
    snapshot: async () => ({
      thread: threadModel,
      changeCursor: "1",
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
    uploadFile: async (file: File, signal: AbortSignal) => {
      uploadCalls.push({ name: file.name, signal });
      if (options?.uploadFile) return options.uploadFile(file, signal);
      return `thread-res-${uploadCalls.length}`;
    },
    acceptInput: acceptImpl,
    routerInputs: {
      acceptInput: acceptImpl,
      steer: async () => ({ id: "cmd-1", runId: "run-1" }),
    },
  };
  const thread = new RealThreadService(
    port as never,
    threadModel as never,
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
    undefined,
    undefined,
    options?.draftRegistry,
  );
  thread.configureRouterConversation(id);
  return { thread, threadModel, uploadCalls, acceptCalls };
}

function createRealThreadAssistantHarness(options?: {
  readonly uploadFile?: (file: File, signal: AbortSignal) => Promise<string>;
  readonly acceptInput?: (target: string, inputId: string, content: readonly InputBlock[]) => Promise<unknown>;
  readonly extraRouters?: readonly RouterSummary[];
  readonly computers?: Array<{ computerId: string; name: string; kind: "cloud" | "local"; status: string }>;
  readonly hasMain?: boolean;
  readonly archive?: (id: string) => Promise<void>;
  readonly tabs?: RouterConversationsService;
}) {
  const routerId = "rc-main";
  const mainRouter = makeRouter(routerId);
  let extraRouters = [...(options?.extraRouters ?? [])];
  const uploadCalls: Array<{ name: string; signal: AbortSignal }> = [];
  const acceptCalls: Array<{ target: string; inputId: string; content: readonly InputBlock[] }> = [];
  const observedThreads = new Map<string, InstanceType<typeof RealThreadService>>();

  let gate = Promise.withResolvers<void>();
  let hasMain = options?.hasMain ?? false;

  const sharedUploadFile = async (file: File, signal: AbortSignal) => {
    uploadCalls.push({ name: file.name, signal });
    if (options?.uploadFile) return options.uploadFile(file, signal);
    return `res-${uploadCalls.length}`;
  };

  const registryLifetime = new AbortController();
  const draftRegistry = new ComposerDraftRegistry({
    accountId: "acc-1",
    uploadFile: sharedUploadFile,
    lifetimeSignal: registryLifetime.signal,
    resolveSlotConfig: workbenchDraftSlotConfig,
  });

  const tabsStore = options?.tabs?.store ?? proxy({
    openTabOrder: extraRouters.map((r) => r.routerConversationId),
    activeTabId: "",
    drafts: {} as Record<string, { profile: { computerId: string; agentKey: string; modelSourceId: string; model: string } }>,
    unreadCounts: {}, replyUnreadCounts: {}, pendingQuestions: {}, runActivity: {},
  });
  const noop = () => {};
  const tabs = options?.tabs ?? {
    store: tabsStore, selectionRevision: 0,
    reconcile(_ids: readonly string[], mainId: string) {
      if (mainId && !tabsStore.openTabOrder.includes(mainId)) tabsStore.openTabOrder = [mainId, ...tabsStore.openTabOrder];
      if (!tabsStore.activeTabId && mainId) tabsStore.activeTabId = mainId;
    },
    select(id: string) { tabsStore.activeTabId = id; },
    updateDraft: noop, replaceDraft: noop, remove: noop, notifyDraftChanged: noop,
    isLikelyMain: () => true,
    lastSelectedAt: () => undefined,
    markUnread: noop, setReplyUnreadCount: noop, setRunActivity: noop, setPendingQuestion: noop, syncReceipts: noop, syncPendingQuestions: noop,
  } as unknown as RouterConversationsService;

  const threads: ThreadFactory = {
    async observe(id) {
      const existing = observedThreads.get(id);
      if (existing && !(existing as unknown as { disposed?: boolean }).disposed) {
        return {
          thread: existing as unknown as ThreadService,
          settings: { store: proxy({ thread: existing.store.thread }), load: async () => {}, dispose: noop },
          initialRead: async () => {},
          dispose: noop,
        } as unknown as ThreadResources;
      }
      const created = createRealThreadHarness({
        id,
        uploadFile: sharedUploadFile,
        draftRegistry,
        acceptInput: async (target, inputId, content) => {
          acceptCalls.push({ target, inputId, content });
          if (options?.acceptInput) return options.acceptInput(target, inputId, content);
          return {
            id: `qi-${acceptCalls.length}`,
            threadId: id,
            inputId,
            state: "admitted",
            version: "1",
            prompt: "",
            content: [],
            acceptedOrder: String(acceptCalls.length),
            acceptedAtUnixMs: String(Date.now()),
          };
        },
      });
      await created.thread.open(created.threadModel as never);
      observedThreads.set(id, created.thread);
      return {
        thread: created.thread as unknown as ThreadService,
        settings: { store: proxy({ thread: created.thread.store.thread }), load: async () => {}, dispose: noop },
        initialRead: async () => {},
        dispose: noop,
      } as unknown as ThreadResources;
    },
    reconcileRouters: noop,
    dispose() {
      for (const th of observedThreads.values()) th.dispose();
      observedThreads.clear();
    },
  };

  const setupSlot = draftRegistry.get(ROUTER_SETUP_DRAFT_KEY);
  const draftStore = proxy({
    get text() { return setupSlot.store.text; },
    set text(v: string) { setupSlot.setText(v); },
    get attachments() { return setupSlot.store.attachments; },
    loading: false, error: "", computers: [], computerless: false, agents: [], modelGroups: [],
    selection: { computerId: "comp-1", agentKey: "codex", modelSourceId: "src-1", model: "gpt-5" },
  });
  const draft = {
    store: draftStore, canSubmit: true, computerless: false, draftRevision: 0, hasUnboundAttachments: false, pendingSubmission: null,
    load: async () => {}, refresh: async () => {},
    confirmSubmission: noop,
    rejectSubmission: noop, dispose: noop,
    changeText(text: string) { setupSlot.setText(text); },
    addFiles(files: File[]) { setupSlot.addFiles(files); },
    removeAttachment(id: string) { setupSlot.removeAttachment(id); },
    localAttachmentFile: (id: string) => setupSlot.localFile(id),
    beginSubmission(text: string) {
      setupSlot.setText(text);
      const captured = setupSlot.capture({ clearPersisted: false });
      return { text: captured.text, files: [...captured.files.values()], captured, selection: { ...draftStore.selection } };
    },
  } as unknown as AssistantDraftController;

  const snapshot = () => ({
    routers: [...(hasMain ? [mainRouter] : []), ...extraRouters],
    mainRouterConversationId: hasMain ? routerId : "",
    setupState: "ready", setupAvailable: !hasMain, routerProfile: null, routerProfileState: "uninitialized", bindings: [], routersNextAfter: "",
    pendingReports: [],
  });

  const api = {
    async home(requestedRouterId?: string) {
      const assistant = snapshot();
      const targetId = requestedRouterId && assistant.routers.some((r) => r.routerConversationId === requestedRouterId)
        ? requestedRouterId : assistant.mainRouterConversationId;
      return {
        assistant, routerConversation: targetId ? { id: targetId, status: "active" as const, thread: null } : null,
        conversation: null, handoffs: [], runLinks: [], replies: [], guestConversations: [],
      };
    },
    get: async () => snapshot(),
    replies: async () => ({ replies: [], nextCursor: "" }),
    listActiveRouters: async () => ({ routers: snapshot().routers, nextAfter: "" }),
    uploadFile: sharedUploadFile,
    async archive(id: string) {
      await options?.archive?.(id);
      extraRouters = extraRouters.filter((r) => r.routerConversationId !== id);
    },
    async initialize() { await gate.promise; hasMain = true; return snapshot(); },
  } as unknown as AssistantApiPort;

  const computersDir = proxy({
    directory: {
      synced: true,
      error: "",
      staleIds: {} as Record<string, boolean>,
      computers: options?.computers ?? [
        { computerId: "comp-1", name: "Computer 1", kind: "cloud", status: "ready" },
        { computerId: "comp-2", name: "Computer 2", kind: "local", status: "ready" },
      ],
    },
    listed: { metrics: {} },
  });
  const workbench = {
    computers: { store: computersDir, async load() {}, async refreshComputer() { return null; } },
    draftRegistry,
    location: { surface: "home" },
    onRealtimeHint: () => () => {},
    peekLoadedThread: () => undefined,
    peekPrefetchedSnapshot: () => undefined,
  };

  const handoffs = new HandoffListService({
    listSnapshot: async () => ({ handoffs: [], runLinks: [] }),
    chain: async () => ({ handoffs: [], runLinks: [] }),
    get: async () => null,
    locate: async () => null,
  });
  const service = new AssistantService(
    api, threads, handoffs, { id: "acc-1", displayName: "Alice" }, draft, tabs,
    workbench as never, undefined,
  );

  return {
    service, api, draft, tabsStore, computersDir, uploadCalls, acceptCalls, observedThreads,
    resolveGate: () => gate.resolve(),
    dispose: () => { service.dispose(); threads.dispose(); registryLifetime.abort(); draftRegistry.dispose(); },
  };
}

describe("Issue #3038 and #3141: pre-upload handoff, budget guards, and offline Blob URL lifecycle", () => {
  it("#3038-B: uploads a file staged during initial setup only once, whether it settles before or after the handoff", async () => {
    for (const timing of ["before-handoff", "after-handoff"] as const) {
      const uploadGate = Promise.withResolvers<string>();
      const h = createRealThreadAssistantHarness({ uploadFile: async () => uploadGate.promise });
      try {
        await h.service.load();
        h.draft.changeText("首条消息");
        const sending = h.service.send();

        const setupSlot = h.service.composerDraft(ROUTER_SETUP_DRAFT_KEY);
        setupSlot.addFiles([new File(["pdf"], "followup.pdf", { type: "application/pdf" })]);
        h.service.changeText(`追问 (${timing})`);
        assert.equal(h.uploadCalls.length, 1, `[${timing}] pre-upload started once`);

        if (timing === "before-handoff") {
          uploadGate.resolve("res-followup-1");
          await tick(10);
          assert.equal(setupSlot.store.attachments[0]?.reference?.resourceId, "res-followup-1");
        }

        h.resolveGate();
        await sending;
        const mainThread = h.observedThreads.get("rc-main")!;
        await mainThread.settled();
        assert.equal(h.acceptCalls.length, 1, `[${timing}] initial message delivered`);

        const followUp = mainThread.send("auto");
        if (timing === "after-handoff") {
          assert.equal(h.uploadCalls[0]!.signal.aborted, false, "in-flight pre-upload must not be aborted on handoff");
          uploadGate.resolve("res-followup-1");
        }
        await followUp;
        await mainThread.settled();

        assert.equal(h.uploadCalls.length, 1, `[${timing}] uploadFile must be called exactly once`);
        assert.equal(h.acceptCalls.length, 2, `[${timing}] follow-up delivered`);
        assert.deepEqual(h.acceptCalls[1]!.content, [
          { type: "file", resourceId: "res-followup-1", name: "followup.pdf" },
          { type: "text", text: `追问 (${timing})` },
        ]);
      } finally {
        h.dispose();
      }
    }
  });

  it("#3038-A: adoptDraftAttachments reuses in-flight uploads, writes store before startDraftUpload, and revokes skipped duplicate URLs", async () => {
    await withTrackedObjectUrls(async ({ created, revoked }) => {
      const uploadGate = Promise.withResolvers<string>();
      const h = createRealThreadHarness({
        uploadFile: async () => uploadGate.promise,
      });
      const lifetime = new AbortController();
      const transition = new DraftAttachmentStore(
        async () => uploadGate.promise,
        lifetime.signal,
      );
      try {
        await h.thread.open(h.threadModel as never);

        // 1. In-flight upload handed from transition store into ThreadService is reused, not aborted
        transition.addFiles([new File(["png"], "inflight.png", { type: "image/png" })]);
        assert.equal(transition.store.attachments[0]?.status, "uploading");
        const batch = transition.take();
        const originalTask = batch.uploads.get(batch.attachments[0]!.id)!;
        assert.ok(originalTask);

        h.thread.adoptDraftAttachments(batch);
        assert.equal(originalTask.controller.signal.aborted, false, "adopted in-flight upload must not be aborted");
        assert.equal(h.uploadCalls.length, 0, "ThreadService must reuse adopted upload without calling port.uploadFile");
        assert.equal(h.thread.store.attachments.length, 1);
        assert.equal(h.thread.store.attachments[0]?.status, "uploading");

        // Duplicate adopt with same ID must skip without revoking live existing URL, and MUST revoke duplicate's URL + abort duplicate upload
        const dupController = new AbortController();
        const dupPreview = URL.createObjectURL(new File(["dup"], "inflight.png", { type: "image/png" }));
        const existingId = h.thread.store.attachments[0]!.id;
        h.thread.adoptDraftAttachments({
          attachments: [{ id: existingId, name: "inflight.png", type: "image", status: "uploading", previewUrl: dupPreview }],
          files: new Map(),
          uploads: new Map([[existingId, { controller: dupController, promise: new Promise<string>(() => {}) }]]),
        });
        assert.equal(dupController.signal.aborted, true, "duplicate upload must be aborted");
        assert.deepEqual(revoked, [dupPreview], "skipped duplicate preview URL must be revoked without touching live preview");

        // Resolve original upload -> transitions cleanly to ready
        uploadGate.resolve("res-inflight");
        await tick(10);
        assert.equal(h.thread.store.attachments[0]?.status, "ready");
        assert.deepEqual(h.thread.store.attachments[0]?.reference, { resourceId: "res-inflight" });

        // 2. Adopting a pending attachment without an upload task must immediately start pre-upload (store written before startDraftUpload)
        const pendingGate = Promise.withResolvers<string>();
        const h2 = createRealThreadHarness({
          uploadFile: async () => pendingGate.promise,
        });
        try {
          await h2.thread.open(h2.threadModel as never);
          const pendingStore = new DraftAttachmentStore(undefined, lifetime.signal);
          pendingStore.addFiles([new File(["doc"], "pending.pdf", { type: "application/pdf" })], { preupload: false });
          h2.thread.adoptDraftAttachments(pendingStore.take());

          assert.equal(h2.uploadCalls.length, 1, "startDraftUpload must find newly adopted attachment in store and start pre-upload");
          assert.equal(h2.thread.store.attachments[0]?.status, "uploading");

          // Removing adopted uploading attachment aborts upload and does not leave dangling state
          const adoptedId = h2.thread.store.attachments[0]!.id;
          h2.thread.removeAttachment(adoptedId);
          assert.equal(h2.uploadCalls[0]!.signal.aborted, true);
          assert.equal(h2.thread.store.attachments.length, 0);
          pendingStore.dispose();
        } finally {
          h2.thread.dispose();
        }

        h.thread.dispose();
        assert.deepEqual([...revoked].sort(), [...created].sort(), "every created blob URL is revoked");
      } finally {
        lifetime.abort();
        transition.dispose();
        h.thread.dispose();
      }
    });
  });

  it("#3038-A: failed adopted in-flight upload settles to failed (not stuck) and retries cleanly on send", async () => {
    const uploadGate = Promise.withResolvers<string>();
    let portUploads = 0;
    const h = createRealThreadHarness({
      uploadFile: async () => {
        portUploads += 1;
        return `res-retry-${portUploads}`;
      },
    });
    const lifetime = new AbortController();
    const transition = new DraftAttachmentStore(async () => uploadGate.promise, lifetime.signal);
    try {
      await h.thread.open(h.threadModel as never);
      transition.addFiles([new File(["pdf"], "flaky.pdf", { type: "application/pdf" })]);
      h.thread.adoptDraftAttachments(transition.take());
      assert.equal(h.thread.store.attachments[0]?.status, "uploading");

      uploadGate.reject(new Error("network drop"));
      await tick(10);
      assert.equal(h.thread.store.attachments[0]?.status, "failed");
      assert.equal(portUploads, 0, "failed pre-upload must not auto-retry");

      await h.thread.send("auto");
      await h.thread.settled();
      assert.equal(portUploads, 1, "explicit send retries failed attachment once");
      assert.equal(h.acceptCalls.length, 1);
      assert.deepEqual(h.acceptCalls[0]!.content, [{ type: "file", resourceId: "res-retry-1", name: "flaky.pdf" }]);
    } finally {
      lifetime.abort();
      transition.dispose();
      h.thread.dispose();
    }
  });

  it("#3038-budget: blocks > 200 MiB single file, > 16 MiB single image, > 512 MiB combined files, > 100 MiB combined images, and > 63 blocks before pre-upload", async () => {
    await withTrackedObjectUrls(async ({ created, revoked }) => {
      const uploads: string[] = [];
      const lifetime = new AbortController();
      const store = new DraftAttachmentStore(
        async (file) => {
          uploads.push(file.name);
          return `res-${uploads.length}`;
        },
        lifetime.signal,
      );
      try {
        // 1. Single file > 200 MiB and single image > 16 MiB must be rejected before pre-upload
        store.addFiles([
          makeFakeSizedFile("too-large.bin", 200 * 1024 * 1024 + 1),
          makeFakeSizedFile("too-large.png", 16 * 1024 * 1024 + 1, "image/png"),
        ]);
        assert.equal(store.store.attachments.length, 0);
        assert.deepEqual(uploads, []);

        // 2. Cumulative files > 512 MiB: first two 200 MiB files upload, third 150 MiB blocked before pre-upload
        store.addFiles([
          makeFakeSizedFile("part1.bin", 200 * 1024 * 1024),
          makeFakeSizedFile("part2.bin", 200 * 1024 * 1024),
          makeFakeSizedFile("part3.bin", 150 * 1024 * 1024),
        ]);
        assert.deepEqual(store.store.attachments.map((a) => a.name), ["part1.bin", "part2.bin"]);
        assert.deepEqual(uploads, ["part1.bin", "part2.bin"]);

        // 3. Cumulative images > 100 MiB: six 16 MiB PNGs (96 MiB) upload, seventh 8 MiB PNG (104 MiB) blocked without creating a Blob URL
        store.clear();
        uploads.length = 0;
        const images = [
          makeFakeSizedFile("img1.png", 16 * 1024 * 1024, "image/png"),
          makeFakeSizedFile("img2.png", 16 * 1024 * 1024, "image/png"),
          makeFakeSizedFile("img3.png", 16 * 1024 * 1024, "image/png"),
          makeFakeSizedFile("img4.png", 16 * 1024 * 1024, "image/png"),
          makeFakeSizedFile("img5.png", 16 * 1024 * 1024, "image/png"),
          makeFakeSizedFile("img6.png", 16 * 1024 * 1024, "image/png"),
          makeFakeSizedFile("img7.png", 8 * 1024 * 1024, "image/png"),
        ];
        store.addFiles(images);
        await tick(10);
        assert.deepEqual(
          store.store.attachments.map((a) => a.name),
          ["img1.png", "img2.png", "img3.png", "img4.png", "img5.png", "img6.png"],
        );
        assert.deepEqual(uploads, ["img1.png", "img2.png", "img3.png", "img4.png", "img5.png", "img6.png"]);
        assert.equal(created.length, 6, "rejected seventh image must not allocate a Blob URL");

        // 4. Over 63 attachments (Router webEnvelope takes 1 of 64 slots) blocked before pre-upload
        store.clear();
        uploads.length = 0;
        const smallFiles = Array.from({ length: 65 }, (_, i) => makeFakeSizedFile(`f-${i}.txt`, 10, "text/plain"));
        store.addFiles(smallFiles);
        await tick(20);
        assert.equal(store.store.attachments.length, 63);
        assert.equal(uploads.length, 63);

        store.dispose();
        assert.deepEqual(revoked, created);
      } finally {
        lifetime.abort();
        store.dispose();
      }
    });
  });

  it("caps concurrent pre-uploads across DraftAttachmentStore and ThreadService, preserves overflow until trimmed, and evicts removed queued items", async () => {
    const createGatedUploader = () => {
      let active = 0;
      let peak = 0;
      const started: string[] = [];
      const gates = new Map<string, ReturnType<typeof Promise.withResolvers<string>>>();
      const file = async (blob: Blob, signal: AbortSignal) => {
        const name = (blob as File).name;
        active += 1;
        peak = Math.max(peak, active);
        started.push(name);
        const gate = Promise.withResolvers<string>();
        gates.set(name, gate);
        const onAbort = () => gate.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
        signal.addEventListener("abort", onAbort, { once: true });
        try {
          return await gate.promise;
        } finally {
          signal.removeEventListener("abort", onAbort);
          active -= 1;
        }
      };
      const drain = async () => {
        while (gates.size > 0) {
          const next = [...gates.entries()];
          gates.clear();
          for (const [name, gate] of next) gate.resolve(`res-${name}`);
          await tick(10);
        }
      };
      return { file, started, drain, get peak() { return peak; } };
    };

    // 1. Account-level shared scheduler bounds DraftAttachmentStore + ThreadService together,
    //    and ThreadService stages >63 Router files as pending until trimmed back within budget.
    const raw = createGatedUploader();
    const shared = sharedDraftFileUploader({ file: raw.file });
    const lifetime = new AbortController();
    const store = new DraftAttachmentStore(shared, lifetime.signal);
    const h = createRealThreadHarness({ uploadFile: shared });
    try {
      await h.thread.open(h.threadModel as never);

      // Adding 66 files to a Router Thread stages all 66 as pending (never drops), pausing pre-upload.
      const batch = Array.from({ length: 66 }, (_, i) => makeFakeSizedFile(`t-${i}.txt`, 10, "text/plain"));
      h.thread.addFiles(batch);
      assert.equal(h.thread.store.attachments.length, 66);
      assert.equal(raw.started.length, 0);

      // Removing 2 files leaves 64 (still over Router 63-attachment budget) -> stays paused.
      h.thread.removeAttachment(h.thread.store.attachments[65]!.id);
      h.thread.removeAttachment(h.thread.store.attachments[64]!.id);
      assert.equal(raw.started.length, 0);

      // Adding 2 files in DraftAttachmentStore + removing 1 more in ThreadService (down to 63)
      // must share the single 4-upload concurrency cap across both surfaces.
      store.addFiles([
        makeFakeSizedFile("draft-0.txt", 10, "text/plain"),
        makeFakeSizedFile("draft-1.txt", 10, "text/plain"),
      ]);
      h.thread.removeAttachment(h.thread.store.attachments[63]!.id);
      await tick(10);

      assert.equal(raw.peak, MAX_CONCURRENT_DRAFT_UPLOADS);
      assert.equal(raw.started.length, MAX_CONCURRENT_DRAFT_UPLOADS);

      // Removing a still-queued attachment prevents it from ever starting an upload.
      const queuedId = h.thread.store.attachments[60]!.id;
      h.thread.removeAttachment(queuedId);

      await raw.drain();

      assert.equal(raw.peak, MAX_CONCURRENT_DRAFT_UPLOADS);
      assert.equal(raw.started.includes("t-60.txt"), false);
      assert.equal(raw.started.length, 64);
      assert.equal(store.store.attachments.every((a) => a.status === "ready"), true);
      assert.equal(h.thread.store.attachments.every((a) => a.status === "ready"), true);
    } finally {
      lifetime.abort();
      store.dispose();
      h.thread.dispose();
    }
  });

  it("#3038-review-1: switching tabs during starter-prompt initialization preserves over-budget initial draft files without dropping or pre-uploading them", async () => {
    const h = createRealThreadAssistantHarness({
      extraRouters: [makeRouter("rc-other")],
    });
    try {
      await h.service.load();
      h.draft.changeText("unsent draft text");
      h.draft.addFiles([
        makeFakeSizedFile("part-1.bin", 200 * 1024 * 1024),
        makeFakeSizedFile("part-2.bin", 200 * 1024 * 1024),
        makeFakeSizedFile("part-3.bin", 150 * 1024 * 1024),
      ]);
      assert.equal(h.draft.store.attachments.length, 3);

      // Click starter prompt while initial draft has 200 + 200 + 150 = 550 MiB (> 512 MiB).
      const starterSending = h.service.sendStarterPrompt("随便聊聊，你能帮我做什么");
      await tick(10);
      assert.ok(h.service.store.pendingInitialDraft);

      // Switch to another tab before initialization completes -> stillOnInitialSlot becomes false.
      h.service.selectTab("rc-other");
      await tick(10);

      // Complete initialization: initial draft is cleared via confirmSubmission, and ALL files must be preserved in routerDraftAttachments("rc-main").
      h.resolveGate();
      await starterSending;
      await tick(20);

      assert.equal(h.draft.store.attachments.length, 0, "initial draft cleared after starter handoff");
      assert.equal(h.uploadCalls.length, 0, "over-budget preserved draft must not trigger wasted pre-upload");
      const stagedForMain = h.service.composerDraft(threadDraftKey("rc-main")).store.attachments;
      assert.deepEqual(
        stagedForMain.map((a) => a.name),
        ["part-1.bin", "part-2.bin", "part-3.bin"],
        "all over-budget files must survive starter tab-switch handoff",
      );

      // Return to rc-main: all attachments are adopted into mainThread as pending (no wasted pre-upload).
      h.service.selectTab("rc-main");
      await tick(20);
      const mainThread = h.observedThreads.get("rc-main")!;
      assert.ok(mainThread);
      assert.deepEqual(
        mainThread.store.attachments.map((a) => ({ name: a.name, status: a.status })),
        [
          { name: "part-1.bin", status: "pending" },
          { name: "part-2.bin", status: "pending" },
          { name: "part-3.bin", status: "pending" },
        ],
      );
      assert.equal(h.uploadCalls.length, 0, "adopting over-budget draft into thread must keep pre-upload paused");

      // Sending while still over 512 MiB fails with budget error; removing one file resumes pre-upload for the remaining two.
      const acceptCountBefore = h.acceptCalls.length;
      await mainThread.send("auto");
      assert.equal(h.acceptCalls.length, acceptCountBefore);
      assert.ok(mainThread.store.commandError);

      mainThread.removeAttachment(mainThread.store.attachments[2]!.id);
      await tick(10);
      assert.equal(h.uploadCalls.length, 2, "removing excess file resumes pre-upload for remaining files");
      assert.deepEqual(h.uploadCalls.map((item) => item.name), ["part-1.bin", "part-2.bin"]);
      assert.equal(mainThread.store.attachments[0]?.status, "ready");
      assert.equal(mainThread.store.attachments[1]?.status, "ready");
    } finally {
      h.dispose();
    }
  });

  it("#3038-review-3: switching away and back before starter initialization finishes preserves draft text (text-only and with attachments) as well as edits during init", async () => {
    for (const variant of ["text-only", "with-attachments", "edited-after-return"] as const) {
      const h = createRealThreadAssistantHarness({
        extraRouters: [makeRouter("rc-other")],
      });
      try {
        await h.service.load();
        h.service.changeText("保留这段未发送正文");
        if (variant === "with-attachments") {
          h.draft.addFiles([
            makeFakeSizedFile("keep-a.bin", 200 * 1024 * 1024),
            makeFakeSizedFile("keep-b.bin", 200 * 1024 * 1024),
            makeFakeSizedFile("keep-c.bin", 150 * 1024 * 1024),
          ]);
        }

        // Click starter prompt -> initialization starts while unsent draft stays preserved.
        const starterSending = h.service.sendStarterPrompt("随便聊聊，你能帮我做什么");
        await tick(10);
        assert.ok(h.service.store.pendingInitialDraft);
        assert.equal(h.service.store.text, "保留这段未发送正文");

        // Switch away to another tab before initialization completes.
        h.service.selectTab("rc-other");
        await tick(20);
        assert.equal(h.service.store.selectedRouterConversationId, "rc-other");

        // Switch back to the setup slot BEFORE initialization completes.
        h.service.selectTab(setupTabId);
        assert.equal(
          h.service.store.text,
          "保留这段未发送正文",
          `${variant}: returning to setup slot immediately restores preserved draft text`,
        );
        // Wait for the async requestRead("current") -> restoreDraft() triggered by selectTab(setupTabId).
        await tick(20);
        assert.equal(
          h.service.store.text,
          "保留这段未发送正文",
          `${variant}: restoreDraft after returning must keep preserved draft text`,
        );

        const expectedText =
          variant === "edited-after-return" ? "保留这段未发送正文 + 补充" : "保留这段未发送正文";
        if (variant === "edited-after-return") {
          h.service.changeText(expectedText);
        }

        // Complete initialization -> promoted main Thread must receive the preserved/edited text (and attachments).
        h.resolveGate();
        await starterSending;
        await tick(20);

        const mainThread = h.observedThreads.get("rc-main")!;
        assert.ok(mainThread);
        assert.equal(
          mainThread.store.text,
          expectedText,
          `${variant}: promoted thread must keep draft text after switching away and back`,
        );
        if (variant === "with-attachments") {
          assert.deepEqual(
            mainThread.store.attachments.map((a) => ({ name: a.name, status: a.status })),
            [
              { name: "keep-a.bin", status: "pending" },
              { name: "keep-b.bin", status: "pending" },
              { name: "keep-c.bin", status: "pending" },
            ],
          );
          assert.equal(h.uploadCalls.length, 0);
        }
      } finally {
        h.dispose();
      }
    }
  });

  it("#3038-review-3b: staying on another tab until starter initialization finishes preserves unsent draft text into main tab on return", async () => {
    const h = createRealThreadAssistantHarness({
      extraRouters: [makeRouter("rc-other")],
    });
    try {
      await h.service.load();
      h.service.changeText("切走后也要记住的正文");
      h.draft.addFiles([new File(["a"], "note.txt", { type: "text/plain" })]);

      const starterSending = h.service.sendStarterPrompt("随便聊聊，你能帮我做什么");
      await tick(10);
      h.service.selectTab("rc-other");
      await tick(20);

      h.resolveGate();
      await starterSending;
      await tick(20);

      assert.equal(h.service.composerDraft(threadDraftKey("rc-main")).store.text, "切走后也要记住的正文");

      h.service.selectTab("rc-main");
      await tick(20);
      const mainThread = h.observedThreads.get("rc-main")!;
      assert.ok(mainThread);
      assert.equal(mainThread.store.text, "切走后也要记住的正文");
      assert.deepEqual(mainThread.store.attachments.map((a) => a.name), ["note.txt"]);
    } finally {
      h.dispose();
    }
  });
});

describe("Main conversation failures are reported once", () => {
  const recordToasts = () => {
    const toasts: string[] = [];
    (globalThis as { __errorToasts?: string[] }).__errorToasts = toasts;
    return toasts;
  };
  const invalid = () => new DokodServerError("refused", 200, "INVALID_ARGUMENT");
  const uncertainFailure = () => new DokodClientError("timeout", 0, "REQUEST_TIMEOUT", true);

});

describe("Draft of an archived conversation", () => {
  const side = makeRouter("rc-side", "Side");
  const refusal = () => new DokodServerError("refused", 200, "FAILED_PRECONDITION");

  async function openSide(t: TestContext, archive: () => Promise<void>) {
    stubLocalStorage(t);
    const tabs = new RealRouterConversationsService("acc-1");
    const h = createRealThreadAssistantHarness({ extraRouters: [side], hasMain: true, archive, tabs });
    t.after(() => {
      h.dispose();
      flushAllPendingDrafts();
    });
    await h.service.load();
    h.service.selectTab("rc-side");
    await tick();
    h.service.thread!.changeText("unsent", true);
    return { ...h, tabs };
  }
  const savedText = (key: DraftKey = threadDraftKey("rc-side")) => readStoredDraft(key, "acc-1").text;

  it("stays, and takes typing again, when the archive is refused", async (t) => {
    const answer = Promise.withResolvers<void>();
    const h = await openSide(t, () => answer.promise);
    const archiving = h.service.archiveTab("rc-side");
    assert.equal(h.tabs.store.openTabOrder.includes("rc-side"), false);
    assert.equal(savedText(), "unsent", "a reload before the answer still has it");
    answer.reject(refusal());
    await archiving;
    assert.equal(savedText(), "unsent");

    h.service.selectTab("rc-side");
    await tick();
    const thread = h.service.thread!;
    assert.equal(thread.store.text, "unsent");
    thread.changeText("unsent, and more", true);
    assert.equal(thread.store.text, "unsent, and more");
    assert.equal(savedText(), "unsent, and more");
  });

  it("stays when the archive is refused and the conversations cannot be read again", async (t) => {
    const h = await openSide(t, async () => { throw refusal(); });
    h.api.get = h.api.home = async () => { throw new DokodClientError("offline", 0, "REQUEST_TIMEOUT", true); };
    await h.service.archiveTab("rc-side");
    assert.equal(savedText(), "unsent");
  });

  it("goes once the archive is accepted", async (t) => {
    const h = await openSide(t, async () => {});
    await h.service.archiveTab("rc-side");
    assert.equal(savedText(), "");
  });

  it("goes at once for a conversation that never reached the server", async (t) => {
    const archived: string[] = [];
    const h = await openSide(t, async () => void archived.push("called"));
    const { computerId, agentKey, modelSourceId, model } = side;
    const id = h.tabs.createDraft({ computerId, agentKey, modelSourceId, model });
    h.service.changeText("never sent");
    assert.equal(savedText(routerDraftKey(id)), "never sent");
    const closing = h.service.archiveTab(id);
    assert.equal(savedText(routerDraftKey(id)), "");
    await closing;
    assert.deepEqual(archived, []);
  });
});

describe("Quotes from outside the conversation", () => {
  const quote = {
    text: "return footer;",
    scope: "excerpt",
    origin: { title: "owner/repo#12", location: "src/a.ts, L10", url: "https://github.com/owner/repo/pull/12/files" },
  } as const;

  it("sends a quote put into a new tab as data beside the text, focusing the composer without dismissing the right pane", async () => {
    const h = createHarness({ mode: "local-draft" });
    try {
      await h.service.load();
      assert.equal(h.service.canInsertMessageQuote(), true);
      const focusBefore = h.service.store.composerFocusRevision;
      const dismissBefore = h.service.store.rightPaneDismissRevision;
      assert.equal(h.service.insertMessageQuote(quote, { label: "“return footer;”" }), true);
      assert.equal(
        h.service.store.composerFocusRevision,
        focusBefore + 1,
        "quoting into a draft tab must focus the composer so the user can immediately type",
      );
      assert.equal(
        h.service.store.rightPaneDismissRevision,
        dismissBefore,
        "quoting into a draft tab must not bump rightPaneDismissRevision (which collapses the right-side PR drawer)",
      );
      const sending = h.service.send();
      assert.equal(h.service.canInsertMessageQuote(), false, "not while the tab is sending");
      h.resolveGate();
      await sending;

      const { content, mentions } = h.createAndSendCalls[0]!;
      const id = mentions?.messageQuotes?.[0]?.id;
      assert.ok(id);
      assert.deepEqual(mentions.messageQuotes, [{ id, ...quote }]);
      const text = content[0]?.type === "text" ? content[0].text : "";
      assert.ok(text.includes(`(mention://message-quote/${id})`), text);
      assert.ok(!text.includes("owner/repo"), "the text carries no quote data");
    } finally { h.service.dispose(); }
  });

  it("takes at most 32 quotes in one input", async () => {
    const h = createHarness({ mode: "local-draft" });
    try {
      await h.service.load();
      for (let count = 0; count < 32; count += 1) assert.equal(h.service.insertMessageQuote(quote), true);
      const full = h.service.composerDraft(routerDraftKey(h.draftTabId)).store.text;
      assert.equal(h.service.insertMessageQuote(quote), false);
      assert.equal(h.service.composerDraft(routerDraftKey(h.draftTabId)).store.text, full);
    } finally { h.service.dispose(); }
  });
});

describe("DraftAttachmentStore failed uploads", () => {
  const transferFailed = () => new DokodClientError("Transfer failed", 0, "UPLOAD_TRANSFER_FAILED");
  const setup = (results: Array<string | Error>) => {
    const uploaded: string[] = [];
    const store = new DraftAttachmentStore(async (file) => {
      uploaded.push(file.name);
      const result = results.shift()!;
      if (typeof result !== "string") throw result;
      return result;
    }, new AbortController().signal);
    return { store, uploaded };
  };
  const text = (name: string) => new File(["x"], name, { type: "text/plain" });

  it("uploads only the failed file again and keeps the others", async () => {
    const { store, uploaded } = setup(["res-a", transferFailed(), "res-b"]);
    store.addFiles([text("a.txt"), text("b.txt")]);
    await tick();
    const failed = store.store.attachments[1]!;
    assert.deepEqual([failed.status, failed.recovery], ["failed", "reupload"]);
    store.reupload(failed.id);
    await tick();
    assert.deepEqual(uploaded, ["a.txt", "b.txt", "b.txt"]);
    assert.deepEqual(store.store.attachments.map((item) => [item.name, item.status, item.reference?.resourceId]),
      [["a.txt", "ready", "res-a"], ["b.txt", "ready", "res-b"]]);
  });

  it("asks for the file again once it can no longer be read, and puts the new one in its place", async () => {
    const { store } = setup([transferFailed(), "res-b", "res-c"]);
    const gone = text("a.txt");
    Object.defineProperty(gone, "slice", { value: () => ({ arrayBuffer: async () => { throw new Error("gone"); } }) });
    store.addFiles([gone, text("b.txt")]);
    await tick();
    assert.equal(store.store.attachments[0]!.recovery, "reselect");
    store.replace(store.store.attachments[0]!.id, text("c.txt"));
    await tick();
    assert.deepEqual(store.store.attachments.map((item) => [item.name, item.status]), [["c.txt", "ready"], ["b.txt", "ready"]]);
  });

  it("offers the failed file again after a send that could not upload it", async () => {
    const { store } = setup([transferFailed(), transferFailed(), "res-a"]);
    store.addFiles([text("a.txt")]);
    const batch = store.take();
    await assert.rejects(ensureDraftAttachmentsUploaded(batch, async () => { throw transferFailed(); }, new AbortController().signal));
    store.restore(batch);
    const restored = store.store.attachments[0]!;
    assert.deepEqual([restored.status, restored.recovery, Boolean(restored.error)], ["failed", "reupload", true]);
  });

  it("asks for the file again when a send failed and the file can no longer be read", async () => {
    const { store } = setup([transferFailed()]);
    const gone = text("a.txt");
    Object.defineProperty(gone, "slice", { value: () => ({ arrayBuffer: async () => { throw new Error("gone"); } }) });
    store.addFiles([gone]);
    const batch = store.take();
    await assert.rejects(ensureDraftAttachmentsUploaded(batch, async () => { throw transferFailed(); }, new AbortController().signal));
    store.restore(batch);
    await tick();
    assert.equal(store.store.attachments[0]!.recovery, "reselect");
  });

  it("offers no retry for a refused file", async () => {
    const { store } = setup([new DokodServerError("too big", 200, "UPLOAD_SIZE_EXCEEDED", false)]);
    store.addFiles([text("a.txt")]);
    await tick();
    assert.deepEqual([store.store.attachments[0]!.status, store.store.attachments[0]!.recovery], ["failed", undefined]);
  });
});
