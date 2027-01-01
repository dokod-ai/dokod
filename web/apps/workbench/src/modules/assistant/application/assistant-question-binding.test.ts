import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio/vanilla";
import type { AssistantReply, RouterSummary } from "@dokod/sdk";
import type { ThreadSendOptions, ThreadService } from "../../agent/contract.ts";
import type { AgentHandoff } from "../../handoffs/contract.ts";
import type { AssistantDraftController } from "../contract.ts";
import type { AssistantApiPort, ThreadFactory, ThreadResources } from "../ports/assistant.ts";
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

function makeReply(overrides: Partial<AssistantReply> & { id: string }): AssistantReply {
  return {
    routerConversationId: "rc-main",
    runId: "run-1",
    inputId: "in-1",
    kind: "question",
    text: "",
    channel: "web",
    connectionId: "",
    createdAt: "2026-12-13T08:00:00.000Z",
    cursor: "",
    origin: "question",
    content: [],
    taskThreadId: "",
    handoffId: "",
    question: null,
    ...overrides,
  };
}

interface CapturedSend {
  readonly kind: "send" | "auxiliary";
  readonly mode: string;
  readonly text: string;
  readonly questionAnswer?: { readonly replyId: string; readonly optionId?: string };
  readonly triggerReject: () => void;
}

function createHarness(initialReplies: AssistantReply[], initialHandoffs: AgentHandoff[] = []) {
  const routerId = "rc-main";
  let currentReplies = initialReplies;
  const sent: CapturedSend[] = [];
  const dismissedIds: string[] = [];

  const threadStore = proxy({
    thread: {
      id: routerId,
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
    replyTo: undefined as unknown,
    attachments: [],
    draftMessageQuotes: {},
    websiteComments: [],
    pendingInputs: [],
    queuedInputs: [],
    messages: [],
    runs: [],
    conversationRuns: [],
    sendUnconfirmed: false,
    sendReconciling: false,
    sendUnconfirmedError: "",
    switchingExecution: false,
    command: "",
    commandError: "",
    inputBusy: false,
    composerFocusRevision: 0,
  });

  const fakeThread = {
    store: threadStore,
    changeText(text: string) {
      threadStore.text = text;
    },
    clearReply() {
      threadStore.replyTo = undefined;
    },
    focusComposer() {
      threadStore.composerFocusRevision += 1;
    },
    send(mode: "queue" | "steer" | "auto" = "queue", options?: ThreadSendOptions) {
      const body = threadStore.text;
      if (!body.trim()) return Promise.resolve();
      threadStore.text = "";
      options?.onAccepted?.();
      sent.push({
        kind: "send",
        mode,
        text: body,
        questionAnswer: options?.questionAnswer,
        triggerReject: () => {
          threadStore.text = body;
          options?.onRejected?.(true);
        },
      });
      return Promise.resolve();
    },
    sendTextPreservingDraft(
      text: string,
      mode: "queue" | "auto" = "queue",
      options?: {
        readonly questionAnswer?: { readonly replyId: string; readonly optionId?: string };
        readonly onRejected?: () => void;
      },
    ) {
      if (threadStore.sendUnconfirmed || !text.trim()) return undefined;
      sent.push({
        kind: "auxiliary",
        mode,
        text,
        questionAnswer: options?.questionAnswer,
        triggerReject: () => {
          options?.onRejected?.();
        },
      });
      return Promise.resolve();
    },
    refresh: async () => {},
  } as unknown as ThreadService;

  const routerSummary: RouterSummary = {
    routerConversationId: routerId,
    title: "Main",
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

  const api: Partial<AssistantApiPort> = {
    home: async () => ({
      assistant: {
        mainRouterConversationId: routerId,
        routers: [routerSummary],
        routersNextAfter: "",
        setupState: "ready",
        setupAvailable: false,
        bindings: [],
        pendingReports: [],
      },
      routerConversation: { id: routerId, status: "active", thread: null },
      conversation: null,
      replies: currentReplies,
      handoffs: initialHandoffs,
      runLinks: [],
      guestConversations: [],
    }),
    pendingItems: async () => ({
      pendingQuestions: currentReplies.filter((r) => Boolean(r.question?.pending)),
      pendingSetupRequests: [],
    }),
    replies: async () => ({
      replies: currentReplies,
      nextCursor: "",
    }),
    listActiveRouters: async () => ({ routers: [routerSummary], nextAfter: "" }),
    dismissQuestion: async (_convId, replyId) => {
      dismissedIds.push(replyId);
      const found = currentReplies.find((r) => r.id === replyId)!;
      const updated: AssistantReply = {
        ...found,
        question: found.question
          ? { ...found.question, pending: false, decisionState: "dismissed" }
          : null,
      };
      currentReplies = currentReplies.map((r) => (r.id === replyId ? updated : r));
      return updated;
    },
  };

  const execution = new AbortController();
  const threads: ThreadFactory = {
    observe: () =>
      ({
        thread: fakeThread,
        settings: { store: proxy({}), get executionSignal() { return execution.signal; } } as never,
        initialRead: () => Promise.resolve(),
        dispose() {},
      }) as ThreadResources,
    reconcileRouters() {},
    dispose() {},
  };

  const tabsStore = proxy({
    activeTabId: routerId,
    openTabOrder: [routerId],
    records: {},
    drafts: {},
    text: {} as Record<string, string>,
  });
  const tabs = {
    store: tabsStore,
    activeTabRevision: 0,
    setOpenTabOrder() {},
    reconcile() {},
    select(id: string) {
      tabsStore.activeTabId = id;
    },
    markUnread() {},
    syncReceipts() {},
    syncPendingQuestions() {},
    setPendingQuestion() {},
    setRunActivity() {},
    setReplyUnreadCount() {},
    isLikelyMain: () => true,
    lastSelectedAt: () => undefined,
    flush() {},
  } as unknown as RouterConversationsService;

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
    selectAgent: async () => {},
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

  const handoffs = new HandoffListService({
    list: async () => ({ handoffs: initialHandoffs, runLinks: [] }),
    chain: async () => ({ handoffs: [], runLinks: [] }),
  });

  const service = new AssistantService(
    api as AssistantApiPort,
    threads,
    handoffs,
    { id: "acc-1", displayName: "Owner", avatarUrl: "" },
    draft,
    tabs,
    undefined,
  );

  return {
    routerId,
    service,
    threadStore,
    sent,
    dismissedIds,
    setReplies(next: AssistantReply[]) {
      currentReplies = next;
    },
  };
}

describe("AssistantService in-card Needs you answering", () => {
  it("answers an option directly with plain text and explicit questionAnswer without fake quote mentions", async () => {
    const reply = makeReply({
      id: "rep-pay",
      question: {
        id: "q-pay",
        kind: "owner_decision",
        prompt: "Proceed with production rollout?",
        pending: true,
        options: [
          { id: "opt-yes", label: "Yes, deploy now" },
          { id: "opt-no", label: "Hold off" },
        ],
      },
    });
    const h = createHarness([reply]);
    try {
      await h.service.load();
      h.threadStore.text = "unrelated main composer draft";

      await h.service.answerQuestion("rep-pay", "opt-yes");

      assert.equal(h.sent.length, 1);
      assert.equal(h.sent[0]?.kind, "auxiliary");
      assert.equal(h.sent[0]?.text, "Yes, deploy now");
      assert.ok(!h.sent[0]!.text.includes("mention://message-quote/"));
      assert.deepEqual(h.sent[0]?.questionAnswer, { replyId: "rep-pay", optionId: "opt-yes" });
      assert.equal(h.service.store.locallyAnsweredQuestions[h.routerId]?.["rep-pay"], "Yes, deploy now");
      assert.equal(h.service.store.locallyAnsweredQuestionOptions?.[h.routerId]?.["rep-pay"], "opt-yes");
      // Main composer draft stays completely untouched.
      assert.equal(h.threadStore.text, "unrelated main composer draft");

      // Rollback clears optimistic local answer and option ID if delivery fails.
      h.sent[0]!.triggerReject();
      assert.equal(h.service.store.locallyAnsweredQuestions[h.routerId], undefined);
      assert.equal(h.service.store.locallyAnsweredQuestionOptions?.[h.routerId], undefined);
    } finally {
      h.service.dispose();
    }
  });

});
