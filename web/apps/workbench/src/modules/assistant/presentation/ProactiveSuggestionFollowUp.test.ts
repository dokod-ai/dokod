import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><body><main></main></body>", {
  url: "https://example.test/workbench/",
  pretendToBeVisual: true,
});
const { window } = dom;
for (const key of [
  "window",
  "document",
  "navigator",
  "localStorage",
  "Node",
  "NodeFilter",
  "HTMLElement",
  "HTMLTextAreaElement",
  "HTMLButtonElement",
  "SVGElement",
  "Element",
  "Event",
  "MouseEvent",
  "DocumentFragment",
  "requestAnimationFrame",
  "cancelAnimationFrame",
] as const) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: (window as unknown as Record<string, unknown>)[key],
  });
}
(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { proxy } = await import("valtio");
const esbuild = createRequire(new URL("../../../../../package.json", import.meta.url))(
  "esbuild",
);

const host = {
  services: new Map<unknown, unknown>(),
};
(globalThis as unknown as Record<string, unknown>).__proactiveFollowUpTestHost = host;

const fixtures: Record<string, string> = {
  "@dokod/infra/di": `
    export const createDecorator = (id) => Symbol.for(id);
    export const useService = (token) => globalThis.__proactiveFollowUpTestHost.services.get(token);
  `,
  "react-router": `
    export const Link = ({ children, ...rest }) => <a {...rest}>{children}</a>;
    export const useLocation = () => ({ pathname: "/assistant", search: "" });
  `,
  "@dokod/ui-rich-text/core": `
    export const parseRichTextMentionHref = () => null;
    export const findRichTextMarkdownLinks = () => [];
    export const createRichTextMarkdownLink = (label, href) => \`[\${label}](\${href})\`;
    export const createRichTextMentionHref = () => "";
    export const createRichTextMentionMarkdown = (label) => label;
  `,
  "@dokod/ui-system/components/button": `
    export const Button = ({ children, ...rest }) => <button {...rest}>{children}</button>;
  `,
  "@dokod/ui-system/components/rolling-number": `
    export const RollingNumber = ({ value }) => <span>{value}</span>;
    export const RollingText = ({ children, text }) => <span>{children ?? text}</span>;
  `,
  "@dokod/ui-system/components/spinner": `
    export const Spinner = () => null;
  `,
  "@dokod/ui-system/sound": `
    export const playUiSound = () => {};
    export const parseUiSoundAttribute = () => null;
  `,
  "../../../i18n": `
    import { zhCNCommon as common } from "../../../i18n/locales/zh-CN.common";
    import { zhCNAssistant as assistant } from "../../../i18n/locales/zh-CN.assistant";
    import { zhCNAgent as agent } from "../../../i18n/locales/zh-CN.agent";
    const dict = { common, assistant, agent };
    const lookup = (key) => {
      let cur = dict;
      for (const part of key.split(".")) {
        if (cur == null || typeof cur !== "object") return key;
        cur = cur[part];
      }
      return typeof cur === "string" ? cur : key;
    };
    export const t = (key) => lookup(key);
    export const formatLocaleDateTime = (v) => String(v ?? "");
    export const compareLocaleStrings = (a, b) => a.localeCompare(b, "zh-CN");
    export const formatLocaleNumber = (v) => String(v ?? "");
    export const ensureI18nNamespaces = async () => {};
    export const useDokodI18n = () => ({ t, locale: "zh-CN" });
  `,
  "../../../shared/useVisibleSnapshot": `
    import { createContext, useContext } from "react";
    import { useSnapshot } from "valtio";
    const VisCtx = createContext(true);
    export const PaneVisibilityProvider = ({ visible, children }) => (
      <VisCtx.Provider value={visible}>{children}</VisCtx.Provider>
    );
    export const usePaneVisibility = () => useContext(VisCtx);
    export const usePaneSnapshot = (store) => useSnapshot(store);
    export const useVisibleSnapshot = (store) => useSnapshot(store);
    export const useRetainedStoreFields = (store, _fields, _visible, derive) => {
      useSnapshot(store);
      return derive();
    };
    export const useVisibleDerivedStoreFields = (store, _fields, _visible, selector) => {
      const fn = typeof _visible === "function" ? _visible : selector;
      const snap = store ? useSnapshot(store) : null;
      return typeof fn === "function" ? fn(snap) : snap;
    };
  `,
  "../../../shared/chat/PromptEditor": `
    export const AgentPromptComposer = () => null;
  `,
  "../../../shared/chat/ChatLayout": `
    export const AgentTimelineViewport = ({ children }) => <div>{children}</div>;
    export const syncChatComposerDockHeight = () => {};
    export const HistoryFocusBanner = () => null;
    export const AgentComposerDock = ({ children }) => <div>{children}</div>;
    export const AgentThreadCreatorPresentationProvider = ({ children }) => children;
  `,
  "../../../shared/chat/ConversationMessages": `
    export const AgentConversationFlow = () => null;
    export const AgentTranscriptSkeleton = () => null;
  `,
  "../../../shared/chat/taskReportFooters": `
    export const createTaskReportFooters = () => ({});
    import { createContext } from "react";
    export const TaskReportFootersContext = createContext({});
  `,
  "../../../shared/chat/useTaskPromptRounds": `
    import { createContext } from "react";
    export const TaskReportHistoryContext = createContext(null);
  `,
  "../../../shared/chat/taskPromptHistory": `
    export const createTaskReportHistoryLookup = () => ({ lookup: () => null, update: () => {}, notify: () => {}, subscribe: () => () => {} });
    export const taskPromptQuery = () => "";
  `,
  "../../../shared/chat/useComposerImagePreview": `
    export const useComposerImagePreview = () => ({
      canPreviewAttachment: () => false,
      onPreviewAttachment: () => {},
      onPreloadAttachmentPreview: () => {},
    });
  `,
  "../../../shared/chat/previewImages": `
    import { createContext } from "react";
    export const PreviewImagesContext = createContext(null);
  `,
  "../../../shared/SurfaceErrorBoundary": `
    export const SurfaceErrorBoundary = ({ children }) => children;
    export const FallbackErrorBoundary = ({ children }) => children;
    export const OverlayErrorBoundary = ({ children }) => children;
  `,
  "../../../shared/useSurfaceBootReady": `
    export const useSurfaceBootReady = () => true;
  `,
  "../../../shared/deferredForegroundTask": `
    export const scheduleDeferredWhenVisible = () => () => {};
  `,
  "../../../host/documentTitle": `
    export const formatDocumentTitle = (title) => title;
    export const formatEntityDocumentTitle = (title) => title;
    export const useSurfaceDocumentTitle = () => {};
  `,
  "../../agent/presentation": `
    import { useSnapshot } from "valtio";
    export const ThreadConversation = ({
      service,
      renderReferenceMessage,
      referenceMessageSignature,
      onSelectChoice,
      choicesDisabled,
    }) => {
      const snap = useSnapshot(service.store);
      return (
        <div data-testid="thread-conversation">
          {snap.messages.map((message) => (
            <div
              key={message.id}
              data-ref-sig={referenceMessageSignature ? referenceMessageSignature(message) : ""}
            >
              {renderReferenceMessage ? renderReferenceMessage(message) : null}
            </div>
          ))}
          {onSelectChoice ? (
            <button
              type="button"
              disabled={choicesDisabled}
              data-testid="inline-choice-btn"
              onClick={() => onSelectChoice("普通快捷回复")}
            >
              普通快捷回复
            </button>
          ) : null}
        </div>
      );
    };
    export const ThreadComposer = ({ service, focusRevision }) => {
      const snap = useSnapshot(service.store);
      return (
        <textarea
          readOnly
          data-testid="main-composer"
          data-focus-revision={String((snap.composerFocusRevision ?? 0) + (focusRevision ?? 0))}
          value={snap.text}
        />
      );
    };
    export const PendingInitialDraftUserMessage = () => null;
    export const ThreadArtifactPresentationProvider = ({ children }) => children;
    export const ThreadUserInput = () => null;
    export const useTurnProcessingLabel = () => "";
    export const composerThreadCatalog = () => ({ loading: false, error: null, onOpen: () => {}, onSearch: () => {}, onRefresh: () => {} });
    export const useComposerExtensionMentions = () => ({ catalog: [] });
    export const useComposerSlashCommands = () => [];
    export { useListedThreads } from "../../agent/presentation/useListedThreads";
  `,
  "../../handoffs/presentation": `
    export const HandoffQuestionView = () => null;
  `,
  "../../browser/application/openPanel": `
    export const openDesktopBrowserPanel = () => {};
  `,
  "../../browser/presentation": `
    export const BrowserDesk = () => null;
  `,
  "../../workspaces/presentation/createWorkspaceDialogContext": `
    export const useCreateWorkspaceDialog = () => ({ openCreateWorkspaceDialog: () => {} });
  `,
  "../../workbench-shell/presentation": `
    export const useWorkbenchShell = () => ({ setRightPanelOpen: () => {}, rightPanelOpen: false });
    export const useWorkbenchDetailTrack = () => ({ companionSplitOpen: false });
    export const useWorkbenchTopbarPinHubSlot = () => null;
  `,
  "../../computer-directory/presentation": `
    export const useComputers = () => [];
  `,
  "./AssistantHomeLayout": `
    export const ASSISTANT_RAIL_DOCK_MIN_COLUMN_WIDTH = 280;
    export const AssistantHomeLayout = ({ children }) => <div data-testid="assistant-home-layout">{children}</div>;
    export const formatTabBadgeCount = (n) => String(n);
    export const readAssistantPanelTab = () => "tasks";
    export const useAssistantPanelActiveTab = () => "tasks";
    export const useAssistantPanelHeaderContext = () => ({});
    export const useAssistantPanelVisible = () => false;
    export const writeAssistantPanelTab = () => {};
  `,
  "./InboxPanel": `
    export const HomeInboxBackgroundDriver = () => null;
    export const InboxPanel = () => null;
  `,
  "./HomeTasksBackgroundDriver": `
    export const HomeTasksBackgroundDriver = () => null;
  `,
  "./WorkbenchTaskDetailDrawersGate": `export const preloadTaskDetailDrawers = () => {};`,
  "./HomeTasksPanel": `
    export const HomeTasksPanel = () => null;
  `,
  "./HomeOutputsPanel": `
    export const HomeOutputsPanel = () => null;
  `,
  "./HomeMattersPanel": `
    export const HomeMattersPanel = () => null;
  `,
  "./MatterFocusBar": `
    export const MatterFocusOverlay = ({ children }) => children ?? null;
  `,
  "./AssistantLazySlots": `
    export const assistantDraftComposer = { preload: async () => {} };
    export const AssistantDraftComposerSlot = () => null;
    export const assistantEmptyOpening = { preload: async () => {} };
    export const AssistantEmptyOpeningSlot = () => null;
    export const AssistantEmptyState = ({ children }) => <div>{children}</div>;
    export const assistantPrimarySetupGuide = { preload: async () => {} };
    export const AssistantPrimarySetupGuideSlot = () => null;
    export const initialDraftProgressView = { preload: async () => {} };
    export const InitialDraftProgressSlot = () => null;
    export const routerDraftConversation = { preload: async () => {} };
    export const RouterDraftConversationSlot = () => null;
    export const AssistantChatSetupSummarySlot = () => null;
    export const useAssistantLightTrial = () => ({
      activeTrial: null,
      handedOffTrial: null,
      recordTurn: () => {},
      restoreTurns: () => {},
      clear: () => {},
      handoffToMain: () => null,
      rollbackHandoff: () => {},
      resolveOpenOptions: () => null,
      configureFromTrial: () => {},
    });
  `,
  "./useAssistantChatSetup": `
    export const useAssistantChatSetup = () => ({ answers: false, running: false, shown: false, setup: null, agentLabel: "", freePlan: null });
  `,
  "./AssistantAgentInstall": `
    export const AssistantAgentInstallHint = () => null;
    export const useAssistantComposerSetup = () => undefined;
    export const useAssistantAgentInstall = () => ({
      install: {
        installation: "installed",
        creatingComputer: false,
        computerSetupStage: "idle",
        interceptSend: () => false,
        cancelAutoContinuation: () => {},
        installGuideRevealed: false,
        invalidateRetryOptions: () => {},
        openAgentAuthSetup: () => {},
      },
      dialog: null,
    });
  `,
  "./AssistantComposerControls": `
    export const AssistantSetupBlocker = () => null;
  `,
  "./RunFailureAction": `
    export const useRunFailureActions = () => ({ invalidateRetryOptions: () => {} });
  `,
  "./usePrimaryRouterSendBlock": `
    export const usePrimaryGuidanceThreadAutoClear = () => {};
    export const usePrimaryRouterSendBlock = () => null;
    export const usePrimarySetupGuidanceController = () => ({
      primarySetupGuidance: null,
      clear: () => {},
      recordPrimarySetupGuidance: () => {},
    });
  `,
  "./AssistantEmptyCapabilitiesTrigger": `
    export const clearPendingOpenPromptTemplatesRequest = () => {};
    export const consumePendingOpenPromptTemplatesRequest = () => false;
    export const hasPendingOpenPromptTemplatesRequest = () => false;
    export const subscribeOpenPromptTemplatesRequest = () => () => {};
    export const useEmptyCapabilitiesPromptLibrary = () => ({
      capabilitiesModal: null,
      openCapabilitiesModal: () => {},
      preloadCapabilitiesModal: () => {},
      capabilitiesContextReady: false,
    });
  `,
  "./AssistantLastScreenPreview": `
    export const AssistantLastScreenPreviewView = () => null;
  `,
  "./AssistantSyncPill": `
    export const AssistantSyncPill = () => null;
  `,
  "./AssistantAvatar": `
    export const AssistantProfileAvatar = () => null;
    export const isActiveAssistantWorkActivity = () => false;
  `,
  "./useTaskArchive": `
    export const useTaskArchive = () => ({ actions: { archive: async () => {}, unarchive: async () => {} } });
  `,
  "./useTaskConversationLocate": `
    export const useTaskConversationLocate = () => ({ locate: () => {} });
    export const useTaskLocateFeedback = () => ({});
  `,
  "./AssistantHostedIntegrations": `
    export const AssistantFeishuDialogs = () => null;
    export const AssistantFeishuIntegrationsProvider = ({ children }) => children;
    export const AssistantHostedConnectorsProvider = ({ children }) => children;
    export const preloadFeishuResourcesDialog = () => {};
    export const preloadRegistrationDialog = () => {};
  `,
  "./AssistantPageSkeleton": `
    export const AssistantPageSkeleton = () => null;
  `,
  "./AssistantGitHubConnectHint": `
    export const authorizeGitHubWithFeedback = async () => {};
  `,
  "./AssistantRailHandle": `
    export const AssistantTasksCountBadge = () => null;
  `,
};

const result = await esbuild.build({
  stdin: {
    contents: `
      export { toast } from "@dokod/ui-system/components/sonner";
      export { AssistantPage } from "./AssistantPage";
      export { appendStagedPrompt } from "../domain/stagedPrompt";
      export {
        IAssistantRouterProfile,
        IAssistantInbox,
        IAssistantLastScreenPreview,
        IAssistantLocale,
        IAssistantMatters,
        IAssistantPromptDebug,
        IAssistantService,
        IRouterConversations,
        IAssistantTimeZone,
        ILocalGitDiffDrawer,
        IPullRequestViewerService,
      } from "../contract";
      export { IAgentWorkbench } from "../../agent/contract";
      export { IVoiceCall } from "../../voice-call/contract";
      export { IUnreadRecaps } from "../../unread-recap/contract";
      export { IHandoffsApi } from "../../handoffs/contract";
      export { ICompanionSidebar } from "../../companion-sidebar/contract";
      export { IWorkspaceLiveThreads } from "../../workspaces/contract";
      export { IComputers } from "../../computers/contract";
      export { IComputerDirectory } from "../../computer-directory/contract";
      export { IAccountCredits } from "../../account-credits/contract";
      export { ISettings } from "../../settings/contract";
    `,
    resolveDir: fileURLToPath(new URL(".", import.meta.url)),
  },
  write: false,
  bundle: true,
  platform: "node",
  format: "esm",
  jsx: "automatic",
  external: ["react", "react-dom", "valtio", "valtio/vanilla"],
  banner: {
    js: 'import { createRequire as __dokodTestRequire } from "node:module"; const require = __dokodTestRequire(import.meta.url);',
  },
  loader: { ".css": "empty", ".gif": "empty", ".svg": "empty" },
  plugins: [
    {
      name: "fixtures",
      setup(build) {
        build.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(fixtures, path) ? { path, namespace: "fixture" } : null,
        );
        build.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
          contents: fixtures[path],
          loader: "jsx",
          resolveDir: fileURLToPath(new URL(".", import.meta.url)),
        }));
      },
    },
  ],
});

const entry = new URL("./test-proactive-follow-up.mjs", import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === entry) return { url: entry, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === entry) {
      return { format: "module", source: result.outputFiles[0].text, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const mod = await import(entry);
const {
  AssistantPage,
  appendStagedPrompt,
  IAssistantRouterProfile,
  IAssistantInbox,
  IAssistantLastScreenPreview,
  IAssistantLocale,
  IAssistantMatters,
  IAssistantPromptDebug,
  IAssistantService,
  IRouterConversations,
  IAssistantTimeZone,
  ILocalGitDiffDrawer,
  IPullRequestViewerService,
  IAgentWorkbench,
  IVoiceCall,
  IUnreadRecaps,
  IHandoffsApi,
  ICompanionSidebar,
  IWorkspaceLiveThreads,
  IComputers,
  IComputerDirectory,
  IAccountCredits,
  ISettings,
} = mod;

after(() => hooks.deregister());

function makeProactiveReply() {
  return {
    id: "reply-proactive-1",
    kind: "proactive_suggestion",
    origin: "proactive_suggestion",
    channel: "web",
    text: "1. 验收后归档两条测试笔记\n2. 检查定时任务",
    createdAt: "2026-12-23T15:28:00Z",
    proactiveSuggestion: {
      summary: "两条标注「可归档」的 QA 对照笔记仍在收件箱。",
      items: [
        {
          category: "next_step",
          title: "验收后归档 QA-V5-R3-001 的两条测试笔记",
          detail: "如果新旧笔记对照已验收，这两条就可以归档。",
          suggestedAction: "帮我归档 QA-V5-R3-001 的两条测试笔记",
        },
        {
          category: "pending_task",
          title: "核对明日发版清单",
          detail: "确认所有 PR 已合并。",
          suggestedAction: "",
        },
      ],
    },
  };
}

function setupHarness(opts?: {
  initialDraft?: string;
  readOnlyReason?: string;
  switchingExecution?: boolean;
  sendUnconfirmed?: boolean;
  command?: string;
  hasActiveRun?: boolean;
}) {
  const stagedPrompts: string[] = [];
  const quickReplies: Array<{ text: string; mode: string }> = [];
  const routerId = "router-main-1";
  const reply = makeProactiveReply();

  const thread = {
    activeRun: opts?.hasActiveRun ? { id: "run-active-1", state: "running" } : undefined,
    store: proxy({
      text: opts?.initialDraft ?? "",
      attachments: [],
      draftMessageQuotes: {},
      websiteComments: [],
      composerFocusRevision: 0,
      phase: "ready",
      thread: {
        id: routerId,
        status: "open",
        origin: "router",
        readOnlyReason: opts?.readOnlyReason ?? "",
        agentComputerId: "comp-1",
        agentKey: "codex",
        modelSourceId: "src-1",
        model: "gpt-5",
      },
      messages: [
        {
          id: "msg-ref-1",
          role: "assistant",
          kind: "reference",
          reference: { refKind: "router_reply", refId: reply.id },
        },
      ],
      runs: opts?.hasActiveRun ? [{ run: { id: "run-active-1", state: "running" } }] : [],
      conversationRuns: [],
      queuedInputs: [],
      pendingInputs: [],
      interactions: [],
      preparingInputId: "",
      stopOutcome: null,
      hasMore: false,
      hasActiveRun: opts?.hasActiveRun ?? false,
      switchingExecution: opts?.switchingExecution ?? false,
      sendUnconfirmed: opts?.sendUnconfirmed ?? false,
      command: null,
      commandError: "",
      replyQuote: null,
    }),
    changeText(value: string) {
      thread.store.text = value;
    },
    focusComposer() {
      thread.store.composerFocusRevision += 1;
    },
    addFiles: async () => {},
    removeAttachment: () => {},
    localAttachmentFile: () => undefined,
  };

  const routerTabsMap: Record<string, unknown> = {
    [routerId]: {
      id: routerId,
      thread,
      settings: { store: proxy({}) },
    },
  };

  const assistantService = {
    account: { id: "acct-1", displayName: "Tester", avatarUrl: "" },
    draft: {
      store: proxy({
        text: "",
        attachments: [],
        selection: { computerId: "comp-1", agentKey: "codex" },
        composerFocusRevision: 0,
      }),
      localAttachmentFile: () => undefined,
      refresh: async () => {},
    },
    composerDraft: () => ({
      store: proxy({ text: "", attachments: [], draftMessageQuotes: {}, error: "" }),
      hasContent: () => false,
      hasAttachments: () => false,
      localFile: () => undefined,
      addFiles: () => ({ added: 0, error: "", rejected: [] }),
      removeAttachment: () => false,
      reupload: () => ({ ok: false, error: "" }),
      replace: () => ({ added: 0, error: "", rejected: [] }),
    }),
    previewImages: () => null,
    handoffs: { store: proxy({ handoffs: [], runLinks: [], dispatches: [] }) },
    thread,
    routerThread: (id: string) => (routerTabsMap[id] as { thread?: unknown } | undefined)?.thread ?? null,
    routerResources: (id: string) => routerTabsMap[id] ?? null,
    refresh: async () => {},
    store: proxy({
      phase: "ready",
      homeReady: true,
      text: "",
      replies: [reply],
      guestConversations: [],
      composerFocusRevision: 0,
      rightPaneDismissRevision: 0,
      selectedRouterConversationId: routerId,
      currentRouterThreadId: routerId,
      pendingInitialDraft: null,
      unconfirmed: false,
      command: opts?.command ?? "",
      routerThreadRevision: 0,
      routerViews: {
        [routerId]: {
          replies: [reply],
          toolSettledRunIds: [],
          dispatchReceiptRunIds: [],
          handoffs: [],
          runLinks: [],
          guestConversations: [],
          missingReferences: [],
          referenceHydrationErrors: {},
        },
      },
      locallyAnsweredQuestions: {},
      pendingQuestions: [],
      pendingSetupRequests: [],
      dismissingQuestionReplyIds: {},
      answeringQuestionOptionIds: {},
      agent: {
        setupAvailable: false,
        mainRouterConversationId: routerId,
        routers: [{ routerConversationId: routerId, threadId: routerId }],
        routersNextAfter: "",
        pendingReports: [],
      },
    }),
    stagePrompt(prompt: string) {
      stagedPrompts.push(prompt);
      const next = appendStagedPrompt(thread.store.text, { kind: "prompt", text: prompt });
      if (next !== thread.store.text) {
        thread.changeText(next);
      }
      thread.focusComposer();
      assistantService.store.composerFocusRevision += 1;
      assistantService.store.rightPaneDismissRevision += 1;
    },
    async selectQuickReply(text: string, mode = "auto") {
      quickReplies.push({ text, mode });
    },
    changeText: () => {},
    send: async () => {},
    addPreviewFiles: async () => {},
    removePreviewAttachment: () => {},
    setSelectedRouterConversationId: () => {},
    ensureRouterLoaded: async () => {},
  };

  const services = host.services;
  services.clear();
  services.set(IAssistantService, assistantService);
  services.set(IVoiceCall, { store: proxy({ active: false, connectedAt: null, speaking: false, muted: false }) });
  services.set(IAgentWorkbench, {
    store: proxy({
      surface: "home",
      assistantThreadId: "",
      taskDrawerThreadId: "",
      loading: false,
      threadsFromNetwork: true,
      threadsById: {},
      driveItems: [],
      lastMessageById: {},
      unreadById: {},
    }),
    view: { store: proxy({ showRouterThreads: false }) },
    taskProgress: {
      store: proxy({
        sections: { active: { ids: [] }, completed: { ids: [] } },
        counts: { working: 0, needs_me: 0, done: 0 },
      }),
    },
    computers: { store: proxy({ directory: { computers: [], synced: true }, listed: { metrics: {} } }) },
    management: { store: proxy({ directory: { phase: "ready" }, agentsByComputer: {} }) },
    navigate: () => {},
    closeTaskDrawer: () => {},
    retainThread: () => () => {},
    refreshDriveItems: async () => {},
    loadThreads: async () => {},
  });
  services.set(IRouterConversations, {
    store: proxy({
      activeTabId: routerId,
      drafts: {},
      tabs: routerTabsMap,
      orderedIds: [routerId],
      openTabOrder: [routerId],
    }),
  });
  services.set(IAssistantLastScreenPreview, { store: proxy({ preview: null, checking: false }) });
  services.set(IAssistantMatters, {
    store: proxy({ active: [], recent: [], archived: [], selectedMatterId: "", sliceById: {}, sliceLoading: false, sliceError: "" }),
    controller: null,
    exitMatter: () => {},
    deactivate: () => {},
  });
  services.set(ISettings, {
    store: proxy({ preferences: { mattersEnabled: false, showHomeOutputsTab: false } }),
  });
  services.set(IAssistantRouterProfile, { store: proxy({ profile: null }) });
  services.set(IAssistantInbox, {
    store: proxy({ items: [], unreadCount: 0, preview: null, selectedId: null }),
    closePreview: () => {},
    select: () => {},
    reloadSilent: async () => {},
  });
  services.set(IPullRequestViewerService, {
    store: proxy({ active: null }),
    close: () => {},
  });
  services.set(IAssistantLocale, { store: proxy({ locale: "zh-CN" }) });
  services.set(IAssistantPromptDebug, { store: proxy({ enabled: false }) });
  services.set(IUnreadRecaps, { store: proxy({ recaps: {} }), refresh: async () => {} });
  services.set(IAssistantTimeZone, { ready: () => "Asia/Shanghai" });
  services.set(ILocalGitDiffDrawer, { store: proxy({ open: false }), close: () => {} });
  services.set(IHandoffsApi, { store: proxy({ handoffs: [] }) });
  services.set(ICompanionSidebar, { store: proxy({ open: false }), clearSuspend: () => {} });
  services.set(IWorkspaceLiveThreads, { store: proxy({ threads: {} }) });
  services.set(IComputers, { store: proxy({ computers: [] }) });
  services.set(IComputerDirectory, {
    store: proxy({
      directory: { phase: "ready", synced: true, refreshing: false, error: "", computers: [], removed: [] },
      listed: { revision: 0, metrics: {} },
      activity: { creating: false, createError: "", deletingId: "", deleteError: "", renameTargetId: "", renameError: "" },
    }),
    load: async () => {},
    refresh: async () => {},
    find: () => undefined,
  });
  services.set(IAccountCredits, { store: proxy({ balance: 0 }) });

  return { assistantService, thread, stagedPrompts, quickReplies };
}

function mountPage() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(h(AssistantPage));
  });
  return {
    container,
    unmount() {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe("ProactiveSuggestionBubble follow-up interaction in AssistantPage", () => {
  it("shows only one warning when the reminder cannot be copied", async () => {
    setupHarness();
    const view = mountPage();
    try {
      const copy = view.container.querySelector<HTMLButtonElement>('[data-testid="proactive-suggestion-bubble"] + footer button[aria-label="common.chat.messages.copyMessage"]');
      assert.ok(copy);
      const before = mod.toast.getHistory().length;
      await act(async () => { copy.click(); });
      const feedback = mod.toast.getHistory().slice(before);
      assert.deepEqual(feedback.map((item: { type: string }) => item.type), ["warning"]);
    } finally {
      view.unmount();
    }
  });

  it("stages the follow-up prompt into the main composer without sending and keeps ordinary inline choices sending", async () => {
    const { thread, stagedPrompts, quickReplies } = setupHarness({ initialDraft: "先确认一下：" });
    const view = mountPage();
    try {
      const btn1 = view.container.querySelector<HTMLButtonElement>('[data-testid="proactive-follow-up-1"]');
      const btn2 = view.container.querySelector<HTMLButtonElement>('[data-testid="proactive-follow-up-2"]');
      const composer = view.container.querySelector<HTMLTextAreaElement>('[data-testid="main-composer"]');
      assert.ok(btn1 && btn2 && composer, "Expected proactive buttons and main composer to render");
      assert.equal(btn1.textContent?.trim(), "跟进");
      assert.equal(btn1.disabled, false);

      await act(async () => {
        btn1.click();
      });
      assert.deepEqual(stagedPrompts, ["帮我归档 QA-V5-R3-001 的两条测试笔记"]);
      assert.equal(quickReplies.length, 0);
      assert.equal(composer.value, "先确认一下：\n\n帮我归档 QA-V5-R3-001 的两条测试笔记");
      const focusAfterFirst = Number(composer.getAttribute("data-focus-revision"));
      assert.ok(focusAfterFirst > 0);

      // Clicking the same item again deduplicates text while still focusing the composer.
      await act(async () => {
        btn1.click();
      });
      assert.equal(composer.value, "先确认一下：\n\n帮我归档 QA-V5-R3-001 的两条测试笔记");
      assert.ok(Number(composer.getAttribute("data-focus-revision")) > focusAfterFirst);

      // Clicking a second item without suggestedAction falls back to item.title and appends.
      await act(async () => {
        btn2.click();
      });
      assert.equal(
        composer.value,
        "先确认一下：\n\n帮我归档 QA-V5-R3-001 的两条测试笔记\n\n核对明日发版清单",
      );
      assert.equal(quickReplies.length, 0);

      // Ordinary inline quick-reply choice still sends immediately via selectQuickReply.
      const inlineChoice = view.container.querySelector<HTMLButtonElement>('[data-testid="inline-choice-btn"]');
      assert.ok(inlineChoice);
      await act(async () => {
        inlineChoice.click();
      });
      assert.deepEqual(quickReplies, [{ text: "普通快捷回复", mode: "auto" }]);
      assert.equal(thread.store.text, composer.value);
    } finally {
      view.unmount();
    }
  });

  it("keeps proactive follow-up enabled while a run is active or send is unconfirmed", () => {
    for (const flags of [
      { hasActiveRun: true },
      { sendUnconfirmed: true },
    ]) {
      const { stagedPrompts, quickReplies } = setupHarness(flags);
      const view = mountPage();
      try {
        const btn1 = view.container.querySelector<HTMLButtonElement>('[data-testid="proactive-follow-up-1"]');
        assert.ok(btn1);
        assert.equal(btn1.disabled, false);
        act(() => {
          btn1.click();
        });
        assert.deepEqual(stagedPrompts, ["帮我归档 QA-V5-R3-001 的两条测试笔记"]);
        assert.equal(quickReplies.length, 0);
      } finally {
        view.unmount();
      }
    }
  });

  it("disables proactive follow-up when the composer cannot be edited", () => {
    for (const flags of [
      { readOnlyReason: "archived" },
      { switchingExecution: true },
      { command: "computer-memory-recovery" },
    ]) {
      const { stagedPrompts, quickReplies } = setupHarness(flags);
      const view = mountPage();
      try {
        const btn1 = view.container.querySelector<HTMLButtonElement>('[data-testid="proactive-follow-up-1"]');
        assert.ok(btn1);
        assert.equal(btn1.disabled, true);
        act(() => {
          btn1.click();
        });
        assert.equal(stagedPrompts.length, 0);
        assert.equal(quickReplies.length, 0);
      } finally {
        view.unmount();
      }
    }
  });
});
