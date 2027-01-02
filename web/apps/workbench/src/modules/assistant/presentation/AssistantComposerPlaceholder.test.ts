import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { after, beforeEach, describe, it } from "node:test";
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
(globalThis as unknown as Record<string, unknown>).__composerPlaceholderTestHost = host;

const fixtures: Record<string, string> = {
  "@dokod/infra/di": `
    export const createDecorator = (id) => Symbol.for(id);
    export const useService = (token) => globalThis.__composerPlaceholderTestHost.services.get(token);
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
    export const AgentPromptComposer = ({ labels }) => (
      <div data-testid="composer-placeholder" data-placeholder={labels?.placeholder ?? ""}>
        {labels?.placeholder ?? ""}
      </div>
    );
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
    export const ThreadConversation = () => null;
    export const ThreadComposer = ({ placeholder, onSend }) => (
      <button type="button" onClick={() => onSend("auto")} data-testid="composer-placeholder" data-placeholder={placeholder ?? ""}>
        {placeholder ?? ""}
      </button>
    );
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
    import { AssistantDraftComposer } from "./AssistantDraftComposer";
    export const assistantDraftComposer = { preload: async () => {} };
    export const AssistantDraftComposerSlot = ({ resetKey, ...props }) => (
      <AssistantDraftComposer key={resetKey} {...props} />
    );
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
      export { AssistantPage } from "./AssistantPage";
      export { AssistantDraftComposer } from "./AssistantDraftComposer";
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
      export { t as zhCNTranslate } from "../../../i18n";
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

const entry = new URL("./test-assistant-composer-placeholder.mjs", import.meta.url).href;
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
  AssistantDraftComposer,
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
  zhCNTranslate,
} = mod;

after(() => hooks.deregister());

function createThreadService(opts: {
  id: string;
  phase?: string;
  messages?: unknown[];
  runs?: unknown[];
  queuedInputs?: unknown[];
  hasMore?: boolean;
}) {
  return {
    store: proxy({
      text: "",
      attachments: [],
      draftMessageQuotes: {},
      websiteComments: [],
      composerFocusRevision: 0,
      phase: opts.phase ?? "ready",
      thread: {
        id: opts.id,
        agentComputerId: "comp-1",
        agentKey: "codex",
        modelSourceId: "src-1",
        model: "gpt-5",
      },
      messages: opts.messages ?? [],
      runs: opts.runs ?? [],
      conversationRuns: [],
      queuedInputs: opts.queuedInputs ?? [],
      pendingInputs: [],
      interactions: [],
      preparingInputId: "",
      stopOutcome: null,
      hasMore: opts.hasMore ?? false,
      sendUnconfirmed: false,
      command: null,
      commandError: "",
      replyQuote: null,
    }),
    changeText: () => {},
    addFiles: async () => {},
    removeAttachment: () => {},
    localAttachmentFile: () => undefined,
  };
}

function setupServices(opts: {
  accountId?: string;
  workbenchLoading?: boolean;
  workbenchThreadsFromNetwork?: boolean;
  progressCounts?: Record<string, number>;
  workbenchThreads?: Array<{ id: string; isRouter?: boolean; title?: string }>;
  routers?: Array<{
    routerConversationId: string;
    threadId: string;
    computerId?: string;
    agentKey?: string;
    modelSourceId?: string;
    model?: string;
    title?: string;
  }>;
  mainRouterConversationId?: string;
  selectedRouterConversationId?: string;
  activeTabId?: string;
  thread?: ReturnType<typeof createThreadService> | null;
}) {
  const accountId = opts.accountId ?? "acct-test-1";
  const threadsById: Record<string, unknown> = {};
  for (const t of opts.workbenchThreads ?? []) {
    threadsById[t.id] = {
      id: t.id,
      title: t.title ?? "Task",
      isRouter: t.isRouter ?? false,
    };
  }
  const routers = opts.routers ?? [];
  const mainThread = opts.thread ?? null;
  const routerTabsMap: Record<string, unknown> = {};
  if (mainThread && routers.length > 0) {
    const r = routers[0];
    routerTabsMap[r.routerConversationId] = {
      id: r.routerConversationId,
      thread: mainThread,
      settings: { store: proxy({}) },
    };
  }

  const assistantService = {
    account: { id: accountId, displayName: "Tester", avatarUrl: "" },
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
    thread: mainThread,
    routerThread: (id: string) => (routerTabsMap[id] as { thread?: unknown } | undefined)?.thread ?? null,
    routerResources: (id: string) => routerTabsMap[id] ?? null,
    refresh: async () => {},
    store: proxy({
      phase: "ready",
      homeReady: true,
      text: "",
      replies: [],
      guestConversations: [],
      composerFocusRevision: 0,
      rightPaneDismissRevision: 0,
      selectedRouterConversationId: opts.selectedRouterConversationId ?? "",
      currentRouterThreadId: mainThread?.store.thread.id ?? "",
      pendingInitialDraft: null,
      unconfirmed: false,
      command: null,
      routerThreadRevision: 0,
      routerViews: {},
      pendingQuestions: [],
      pendingSetupRequests: [],
      locallyAnsweredQuestions: {},
      dismissingQuestionReplyIds: {},
      answeringQuestionOptionIds: {},
      agent: {
        setupAvailable: false,
        mainRouterConversationId: opts.mainRouterConversationId ?? (routers[0]?.routerConversationId ?? ""),
        routers,
        routersNextAfter: "",
        pendingReports: [],
      },
    }),
    changeText: () => {},
    send: async () => {},
    addPreviewFiles: async () => {},
    removePreviewAttachment: () => {},
    setSelectedRouterConversationId: () => {},
    ensureRouterLoaded: async () => {},
  };

  const workbenchService = {
    store: proxy({
      surface: "home",
      assistantThreadId: "",
      taskDrawerThreadId: "",
      loading: opts.workbenchLoading ?? false,
      threadsFromNetwork: opts.workbenchThreadsFromNetwork ?? true,
      threadsById,
      driveItems: [],
      lastMessageById: {},
      unreadById: {},
    }),
    view: { store: proxy({ showRouterThreads: false }) },
    taskProgress: {
      store: proxy({
        sections: {
          active: { ids: [] },
          completed: { ids: [] },
        },
        counts: opts.progressCounts ?? { working: 0, needs_me: 0, done: 0 },
      }),
    },
    computers: { store: proxy({ directory: { computers: [], synced: true }, listed: { metrics: {} } }) },
    management: { store: proxy({ directory: { phase: "ready" }, agentsByComputer: {} }) },
    navigate: () => {},
    retainThread: () => () => {},
    refreshDriveItems: async () => {},
    loadThreads: async () => {},
  };

  const routerTabsService = {
    store: proxy({
      activeTabId: opts.activeTabId ?? "",
      drafts: {},
      tabs: routerTabsMap,
      orderedIds: Object.keys(routerTabsMap),
      openTabOrder: Object.keys(routerTabsMap),
    }),
  };

  const services = host.services;
  services.clear();
  services.set(IAssistantService, assistantService);
  services.set(IVoiceCall, { store: proxy({ active: false, connectedAt: null, speaking: false, muted: false }) });
  services.set(IAgentWorkbench, workbenchService);
  services.set(IRouterConversations, routerTabsService);
  services.set(IAssistantLastScreenPreview, {
    store: proxy({ preview: null, checking: false }),
  });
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
  services.set(IAssistantInbox, { store: proxy({ items: [], unreadCount: 0 }) });
  services.set(IPullRequestViewerService, { store: proxy({ active: null }), close: () => {} });
  services.set(IAssistantLocale, { store: proxy({ locale: "zh-CN" }) });
  services.set(IAssistantPromptDebug, { store: proxy({ enabled: false }) });
  services.set(IUnreadRecaps, { store: proxy({ recaps: {} }), refresh: async () => {} });
  services.set(IAssistantTimeZone, { ready: () => "Asia/Singapore" });
  services.set(ILocalGitDiffDrawer, { store: proxy({ open: false }) });
  services.set(IHandoffsApi, { store: proxy({ handoffs: [] }) });
  services.set(ICompanionSidebar, { store: proxy({ open: false }) });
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

  return { assistantService };
}

function mount(element: ReturnType<typeof h>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(element);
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

describe("Assistant composer placeholders", () => {
  function readPlaceholder(container: HTMLElement) {
    const el = container.querySelector('[data-testid="composer-placeholder"]');
    assert.ok(el, "Expected the composer to render");
    return el.getAttribute("data-placeholder");
  }
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("offers the same tips on the new conversation homepage for new and returning accounts", (ctx) => {
    const random = ctx.mock.method(Math, "random", () => 0);
    for (const workbenchThreads of [[], [{ id: "task-1", title: "Old task" }]]) {
      random.mock.mockImplementation(() => 0);
      setupServices({ workbenchThreads });
      const first = mount(h(AssistantPage));
      try {
        assert.equal(
          readPlaceholder(first.container),
          zhCNTranslate("assistant.composer.placeholderWithoutWorkspace"),
        );
      } finally {
        first.unmount();
      }

      random.mock.mockImplementation(() => 0.25);
      const next = mount(h(AssistantPage));
      try {
        assert.equal(
          readPlaceholder(next.container),
          "可以直接说「找个便宜快的模型」或「改完让 Codex 帮我评审」",
        );
      } finally {
        next.unmount();
      }
    }
  });

  it("rotates the main conversation hint after confirmation only when the draft is empty", (ctx) => {
    ctx.mock.method(Math, "random", () => 0.25);
    const expected = "可以直接说「找个便宜快的模型」或「改完让 Codex 帮我评审」";
    const thread = createThreadService({
      id: "thread-main-1",
      phase: "ready",
      messages: [{ id: "msg-1", role: "user", text: "hi" }],
    });
    const { assistantService } = setupServices({
      accountId: "returning-conv-1",
      mainRouterConversationId: "router-main-1",
      selectedRouterConversationId: "router-main-1",
      activeTabId: "router-main-1",
      routers: [{ routerConversationId: "router-main-1", threadId: "thread-main-1" }],
      thread,
    });
    let confirm: (() => void) | undefined;
    assistantService.send = async (_mode?: string, _beforeSubmit?: () => Promise<void>, confirmed?: () => void) => {
      thread.store.text = "";
      confirm = confirmed;
    };
    const convMount = mount(h(AssistantPage));
    try {
      const composer = convMount.container.querySelector<HTMLButtonElement>('[data-testid="composer-placeholder"]');
      assert.ok(composer);
      assert.equal(readPlaceholder(convMount.container), expected);
      act(() => {
        thread.store.text = "第一条消息";
        composer.click();
      });
      assert.equal(readPlaceholder(convMount.container), expected);
      assert.ok(confirm);
      act(confirm);
      const next = readPlaceholder(convMount.container);
      assert.notEqual(next, expected);

      act(() => {
        thread.store.text = "第二条消息";
        composer.click();
        thread.store.text = "正在编辑的草稿";
        confirm?.();
      });
      assert.equal(readPlaceholder(convMount.container), next);
    } finally {
      convMount.unmount();
    }
  });

  it("AssistantDraftComposer falls back to the fixed assistant placeholder when labels.placeholder is blank", () => {
    const expected = zhCNTranslate("assistant.composer.placeholderWithoutWorkspace");
    const { assistantService } = setupServices({ accountId: "direct-prop-1" });

    const mounted = mount(
      h(AssistantDraftComposer, {
        service: assistantService,
        agentInstall: {
          installation: "installed",
          creatingComputer: false,
          computerSetupStage: "idle",
          interceptSend: () => false,
          cancelAutoContinuation: () => {},
          installGuideRevealed: false,
        },
        chatSetup: { answers: false, running: false },
        labels: {
          input: "send",
          placeholder: "",
          attach: "attach",
          send: "send",
          sending: "sending",
          cancel: "cancel",
          removeAttachment: () => "",
          attachmentStatus: () => "",
        },
        onClearLightTrial: () => {},
        onSend: async () => {},
      }),
    );
    try {
      const el = mounted.container.querySelector('[data-testid="composer-placeholder"]');
      assert.ok(el);
      assert.equal(el.getAttribute("data-placeholder"), expected);
    } finally {
      mounted.unmount();
    }
  });
});
