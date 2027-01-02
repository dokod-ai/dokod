import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { after, beforeEach, describe, it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { ReactElement } from "react";
import type { RouterRunTaskLink } from "@dokod/sdk";
import type { Thread } from "../../agent/contract";
import { ArchiveUndoHistory } from "../domain/archiveUndo.ts";
import type { HomeTasksTabSummary } from "./AssistantHomeLayout";
import type { HomeTaskRailLocator } from "./HomeTasksPanel";

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><body></body>", {
  url: "https://example.test/workbench/",
  pretendToBeVisual: true,
});
const { window } = dom;

const host = {
  services: new Map<unknown, unknown>(),
  activeTab: "tasks",
  undo: undefined as (() => void) | undefined,
  errors: [] as string[],
  visibleInConversation: new Set<string>(),
};
const globals = {
  window,
  document: window.document,
  CSS: { escape: (value: string) => value },
  navigator: window.navigator,
  localStorage: window.localStorage,
  Node: window.Node,
  HTMLElement: window.HTMLElement,
  HTMLButtonElement: window.HTMLButtonElement,
  SVGElement: window.SVGElement,
  Element: window.Element,
  Event: window.Event,
  MutationObserver: window.MutationObserver,
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  IS_REACT_ACT_ENVIRONMENT: true,
  __homeTasksTestHost: host,
};
const savedGlobals = Object.getOwnPropertyDescriptors(globalThis);
for (const [key, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
Object.defineProperty(window, "matchMedia", {
  value: (query: string) => ({
    matches: query === "(prefers-reduced-motion: reduce)",
    addEventListener() {},
    removeEventListener() {},
  }),
});
Object.defineProperty(window.HTMLElement.prototype, "scrollIntoView", { value() {} });

after(() => {
  window.close();
  for (const key of Object.keys(globals)) {
    if (savedGlobals[key]) Object.defineProperty(globalThis, key, savedGlobals[key]);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const { act, createElement: h, createRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { proxy } = await import("valtio");
const esbuild = createRequire(new URL("../../../../../package.json", import.meta.url))(
  "esbuild",
) as typeof import("esbuild");
const resolveDir = fileURLToPath(new URL(".", import.meta.url));

const fixtures: Record<string, string> = {
  "@dokod/infra/di": `
    export const createDecorator = (id) => Symbol.for(id);
    export function useService(token) {
      const services = globalThis.__homeTasksTestHost.services;
      if (!services.has(token)) throw new Error("Missing test service " + String(token));
      return services.get(token);
    }
  `,
  "../../../i18n": `
    import { enCommon as common } from "../../../i18n/locales/en.common";
    import { enAssistant as assistant } from "../../../i18n/locales/en.assistant";
    import { enAgent as agent } from "../../../i18n/locales/en.agent";
    const messages = { common, assistant, agent };
    export function t(key, values = {}) {
      const text = key.split(".").reduce((value, part) => value?.[part], messages);
      return typeof text === "string"
        ? text.replace(/{{([^}]+)}}/g, (placeholder, name) => values[name] ?? placeholder)
        : key;
    }
    export const useDokodI18n = () => ({ t, locale: "en" });
    export const formatLocaleDateTime = (value) => String(value ?? "");
    export const formatLocaleNumber = String;
    export const ensureI18nNamespaces = async () => {};
  `,
  "./AssistantHomeLayout": `
    const host = globalThis.__homeTasksTestHost;
    const header = {
      getPanelVisible: () => true,
      getActiveTab: () => host.activeTab,
      isTaskVisibleInConversation: (id) => host.visibleInConversation.has(id),
      getActiveConversationViewport: () => null,
      isConversationInteractive: () => true,
    };
    export const useAssistantPanelHeaderContext = () => header;
    export const useAssistantPanelVisible = () => true;
    export const useAssistantPanelActiveTab = () => host.activeTab;
    export const useAssistantConversationInteractive = () => true;
    export const AssistantPanelHeaderActions = () => null;
    export const formatTabBadgeCount = String;
  `,
  "@dokod/ui-system/components/sonner": `
    export const toast = Object.assign(() => {}, {
      success(_message, options) { globalThis.__homeTasksTestHost.undo = options?.action?.onClick; },
      error(message) { globalThis.__homeTasksTestHost.errors.push(message); },
    });
  `,
  "@dokod/ui-system/sound": `
    export const playUiSound = () => {};
    export const parseUiSoundAttribute = () => null;
  `,
  "../../agent/presentation": `
    export const ThreadComposer = () => null;
    export const ThreadConversation = () => null;
    export const useListedThreads = (select) => select({ byId: new Map() });
  `,
  "./WorkbenchTaskDetailDrawersGate": `export const preloadTaskDetailDrawers = () => {};`,
  "../../../shared/chat/ConversationMessages": `
    export const AgentTranscriptSkeleton = () => null;
  `,
  "./TaskDetailConfiguration": `export const TaskDetailConfiguration = ({ onSwitchComputer }) => onSwitchComputer ? <button type="button" data-testid="mock-switch-computer" onClick={onSwitchComputer}>Switch computer</button> : null;`,
  "../../workspaces/presentation/TaskLiveWallPanel": `export const TaskLiveWallPanel = () => null;`,
};

const result = await esbuild.build({
  stdin: {
    contents: `
      export { NeedsYouTasksContext } from "../../../shared/needsYouTasks";
      export { HomeTasksBackgroundDriver } from "./HomeTasksBackgroundDriver";
      export { useTaskArchive } from "./useTaskArchive";
      export { HomeTasksPanel } from "./HomeTasksPanel";
      export { WorkbenchTaskDetailDrawers } from "./WorkbenchTaskDetailDrawers";
      export { consumeLocateAssistantConversationRequest } from "./locateAssistantConversationIntent";
      export { homeTasksUnreadStore } from "../domain/homeTasksUnread";
      export { ASSISTANT_HOME_LAYOUT_STORAGE_KEY } from "../domain/rightRailTabOrder";
      export { IAssistantInbox, IAssistantMatters, IAssistantService, IAssistantTaskThreads, ILocalGitDiffDrawer, IPullRequestViewerService } from "../contract";
      export { IHandoffsApi } from "../../handoffs/contract";
      export { IAgentWorkbench } from "../../agent/contract";
      export { IWorkspaceLiveThreads } from "../../workspaces/contract";
      export { ICompanionSidebar } from "../../companion-sidebar/contract";
      export { IComputerDirectory } from "../../computer-directory/contract";
      export { ICustomMCP } from "../../custom-mcp/contract";
      export { IEnvironmentVariable } from "../../environment-variables/contract";
      export { IBrowserSignIns } from "../../browser/contract";
      export { IConnectorGuidance } from "../../computers/contract";
      export { IDriveItemSummaryCatalog, IDriveItemViewer } from "../../drive/contract";
      export { IWebPreview } from "../../web-preview/contract";
      export { TooltipProvider } from "@dokod/ui-system/components/tooltip";
    `,
    resolveDir,
  },
  write: false,
  bundle: true,
  platform: "node",
  format: "esm",
  jsx: "automatic",
  external: ["react", "react-dom", "valtio", "valtio/vanilla"],
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
  loader: { ".css": "empty", ".svg": "empty", ".gif": "empty" },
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
          resolveDir,
        }));
      },
    },
  ],
});

const entry = new URL("./test-home-tasks.mjs", import.meta.url).href;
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
after(() => hooks.deregister());

const {
  HomeTasksBackgroundDriver,
  NeedsYouTasksContext,
  useTaskArchive,
  HomeTasksPanel,
  WorkbenchTaskDetailDrawers,
  consumeLocateAssistantConversationRequest,
  homeTasksUnreadStore,
  ASSISTANT_HOME_LAYOUT_STORAGE_KEY,
  IAssistantInbox,
  IAssistantMatters,
  IAssistantService,
  IAssistantTaskThreads,
  ILocalGitDiffDrawer,
  IPullRequestViewerService,
  IHandoffsApi,
  IAgentWorkbench,
  IWorkspaceLiveThreads,
  ICompanionSidebar,
  IComputerDirectory,
  ICustomMCP,
  IEnvironmentVariable,
  IBrowserSignIns,
  IConnectorGuidance,
  IDriveItemSummaryCatalog,
  IDriveItemViewer,
  IWebPreview,
  TooltipProvider,
} = await import(entry);

beforeEach(() => {
  host.activeTab = "tasks";
  host.undo = undefined;
  host.errors = [];
  host.visibleInConversation.clear();
  host.services.clear();
  localStorage.clear();
  homeTasksUnreadStore.tabUnreadDoneIds = [];
  homeTasksUnreadStore.highlightToneById = {};
  homeTasksUnreadStore.peekReadById = {};
});

const taskTime = "2026-01-01T10:00:00.000Z";
const taskProgress = {
  running: { section: "working", state: "working", currentRunState: "running" },
  waiting: { section: "needs_me", state: "waiting", currentRunState: "waiting" },
  done: { section: "done", state: "finished", currentRunState: "completed" },
  failed: { section: "done", state: "finished", currentRunState: "failed" },
} as const;

function task(id: string, title: string, state: keyof typeof taskProgress): Thread {
  const { section, state: progressState, currentRunState } = taskProgress[state];
  return {
    id,
    title,
    origin: "task",
    status: "open",
    agentComputerId: "",
    agentKey: "",
    workspaceComputerId: "",
    modelSourceId: "",
    model: "",
    cwd: "",
    createdAt: taskTime,
    currentRunState,
    progress: { section, state: progressState, runId: `run-${id}`, lastActivityAt: taskTime },
  };
}

function setup(threads: Thread[] = [], options?: {
  readonly surface?: string;
  readonly phase?: "loading" | "ready" | "failed" | "signed_out";
  readonly homeReady?: boolean;
  readonly routers?: ReadonlyArray<{ readonly routerConversationId: string; readonly status: "active" | "archived" }>;
  readonly selectedRouterConversationId?: string;
  readonly runLinks?: readonly RouterRunTaskLink[];
  readonly mainRouterConversationId?: string;
  readonly handoffs?: ReadonlyArray<{ readonly taskThreadId: string; readonly routerConversationId: string; readonly updatedAt?: string }>;
  readonly locateHandoff?: (
    taskThreadId: string,
    signal: AbortSignal,
  ) => Promise<{ readonly routerConversationId: string; readonly messageId: string } | null>;
  readonly openRouterThread?: (
    routerId: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<"opened" | "archived" | "cancelled">;
  readonly preloadBindings?: () => Promise<void>;
}) {
  const closeTaskDrawerCalls: string[] = [];
  const closeWallCalls: boolean[] = [];
  const closed: string[] = [];
  const reopened: string[] = [];
  const pinned: string[] = [];
  const stagedMentions: Array<{ readonly routerId: string; readonly text: string }> = [];
  const selectedTabs: string[] = [];
  const locateCalls: string[] = [];
  const openRouterCalls: string[] = [];
  const navigatedSurfaces: string[] = [];
  const store = proxy({
    surface: options?.surface ?? "home",
    assistantThreadId: "",
    taskDrawerThreadId: "",
    threadsById: Object.fromEntries(threads.map((thread) => [thread.id, thread])),
    threadsFromNetwork: true,
    stoppingThreadIds: [],
  });
  const section = () => ({ ids: [] as string[], loaded: true, cursor: "", loading: false, error: "" });
  const workbench = {
    store,
    get location() {
      return { surface: store.surface };
    },
    navigate(surface: string) {
      navigatedSurfaces.push(surface);
      store.surface = surface;
    },
    view: { store: proxy({ showRouterThreads: false }) },
    taskProgress: {
      store: proxy({
        sections: { active: section(), completed: section(), pinned: section() },
        counts: {},
        activeOrderAnchors: {},
      }),
      setListVisible() {},
      activate() {},
      activateCounts() {},
      async loadMore() {},
      async loadAll() {},
      refreshPreview() {},
    },
    management: { agents: () => [] },
    previewAttachments: {},
    peekThread: (id: string) => store.threadsById[id],
    peekLoadedThread: () => null,
    peekPrefetchedSnapshot: () => null,
    prefetchThread() { return Promise.resolve(); },
    async closeThread(id: string) { closed.push(id); },
    async reopenThread(id: string) { reopened.push(id); },
    async toggleThreadPinned(id: string) { pinned.push(id); },
    closeTaskDrawer() {
      closeTaskDrawerCalls.push(store.taskDrawerThreadId);
      store.taskDrawerThreadId = "";
    },
  };
  const liveThreads = {
    store: proxy({ open: false }),
    closeWall() {
      closeWallCalls.push(liveThreads.store.open);
      liveThreads.store.open = false;
    },
  };
  const assistantStore = proxy({
    phase: options?.phase ?? "ready",
    homeReady: options?.homeReady ?? true,
    selectedRouterConversationId: options?.selectedRouterConversationId ?? "",
    agent: options?.routers
      ? {
          mainRouterConversationId: options.mainRouterConversationId ?? options.routers[0]?.routerConversationId ?? "",
          routersNextAfter: "",
          routers: options.routers,
        }
      : null,
    routerViews: {} as Record<string, { handoffs: never[]; runLinks: readonly RouterRunTaskLink[] }>,
    pendingQuestions: [],
    pendingSetupRequests: [],
    dismissingQuestionReplyIds: {},
    answeringQuestionOptionIds: {},
  });
  const handoffStore = proxy({
    handoffs: options?.handoffs ?? [],
    runLinks: options?.runLinks ?? [],
  });
  host.services = new Map<unknown, unknown>([
    [IAgentWorkbench, workbench],
    [IWorkspaceLiveThreads, liveThreads],
    [IAssistantService, {
      store: assistantStore,
      handoffs: {
        store: handoffStore,
      },
      taskOriginalPrompts: { peek: () => null },
      resolveLoadedHandoffMessageLocation: () => null,
      preloadBindings: async () => {
        if (options?.preloadBindings) await options.preloadBindings();
      },
      selectTab: (id: string) => {
        if (!assistantStore.homeReady) return;
        selectedTabs.push(id);
        assistantStore.selectedRouterConversationId = id;
      },
      openRouterThread: async (id: string, callOptions?: { readonly signal?: AbortSignal }) => {
        openRouterCalls.push(id);
        if (options?.openRouterThread) return options.openRouterThread(id, callOptions);
        return "archived";
      },
      stageMention: (mention: string) =>
        stagedMentions.push({ routerId: assistantStore.selectedRouterConversationId, text: mention }),
    }],
    [IHandoffsApi, {
      locate: async (taskThreadId: string, signal: AbortSignal) => {
        locateCalls.push(taskThreadId);
        if (options?.locateHandoff) return options.locateHandoff(taskThreadId, signal);
        return null;
      },
    }],
    [IAssistantTaskThreads, {
      observe: (_id: string, signal: AbortSignal) => new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
    }],
    [IAssistantMatters, { exitMatter() {} }],
    [IAssistantInbox, {
      archiveUndo: new ArchiveUndoHistory(),
      store: proxy({ items: [], selectedId: null, preview: null }),
    }],
    [IPullRequestViewerService, {
      store: proxy({ active: null, collection: [], detail: null, files: {}, writingRefs: [], createdReverts: {} }),
      open() {},
      close() {},
    }],
    [ILocalGitDiffDrawer, { store: proxy({ open: false }) }],
    [ICompanionSidebar, { store: proxy({ open: false, scopeKey: null }) }],
    [IComputerDirectory, { store: { directory: proxy({ computers: [] }) } }],
    [ICustomMCP, { store: proxy({ dismissingRequestIds: {} }) }],
    [IEnvironmentVariable, { store: proxy({ dismissingIds: {} }) }],
    [IBrowserSignIns, { store: proxy({ requests: {}, answeringIds: {} }) }],
    [IConnectorGuidance, { store: proxy({ dismissingRequestIds: {} }) }],
    [IDriveItemSummaryCatalog, {}],
    [IDriveItemViewer, { store: proxy({ open: false }) }],
    [IWebPreview, {}],
  ]);
  return {
    store,
    closed,
    reopened,
    viewStore: workbench.view.store,
    progressStore: workbench.taskProgress.store,
    assistantStore,
    handoffStore,
    liveThreads,
    closeTaskDrawerCalls,
    closeWallCalls,
    pinned,
    stagedMentions,
    selectedTabs,
    locateCalls,
    openRouterCalls,
    navigatedSurfaces,
  };
}

async function mount(t: TestContext, element: ReactElement) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    try {
      await act(async () => root.unmount());
    } finally {
      container.remove();
    }
  });
  await act(async () => root.render(h(TooltipProvider, null, element)));
  return container;
}

function findElement(scope: ParentNode, selector: string, text?: string): HTMLElement {
  const element = [...scope.querySelectorAll<HTMLElement>(selector)].find(
    (candidate) => text === undefined || candidate.textContent?.includes(text),
  );
  assert.ok(element, `Expected ${selector}${text ? ` with text "${text}"` : ""}`);
  return element;
}

async function click(element: HTMLElement) {
  await act(async () => element.click());
}

function panelProps() {
  return {
    locateTaskRef: createRef<HomeTaskRailLocator | null>(),
    onSelectThread: (_threadId: string) => {},
    onLocateNeedsYouItem() {},
    onCloseDetail() {},
  };
}

describe("HomeTasksBackgroundDriver", () => {
  it("uses counts while the rail has only cached rows or awaits a hidden reconnect reread", async (t) => {
    host.activeTab = "inbox";
    const { progressStore } = setup([task("one", "Cached", "running")]);
    const active = progressStore.sections.active;
    active.loaded = false;
    active.ids = ["one"];
    progressStore.counts = { active: 6, working: 4, needs_me: 12 };
    const summaries: HomeTasksTabSummary[] = [];
    await mount(t, h(HomeTasksBackgroundDriver, {
      onTasksSummaryChange: (summary: HomeTasksTabSummary) => summaries.push(summary),
    }));
    assert.deepEqual(summaries.at(-1), {
      runningCount: 4, waitingCount: 2, waitingThreadId: null, unreadDoneCount: 0,
    });
    await act(async () => {
      active.loaded = true;
      progressStore.counts = { active: 8, working: 7, needs_me: 11 };
    });
    assert.equal(summaries.at(-1)?.runningCount, 7);
    assert.equal(summaries.at(-1)?.waitingCount, 1);
    // The cached running row is now waiting. It cannot be counted in both states.
    await act(async () => {
      progressStore.counts = { active: 1, working: 0, needs_me: 11 };
    });
    assert.equal(summaries.at(-1)?.runningCount, 0);
    assert.equal(summaries.at(-1)?.waitingCount, 1);
  });

  it("reports running, waiting, and newly completed counts as tasks change", async (t) => {
    host.activeTab = "inbox";
    const { store } = setup([
      task("running", "Write the report", "running"),
      task("waiting", "Choose a reviewer", "waiting"),
      task("historical", "Send yesterday's report", "done"),
    ]);
    const summaries: HomeTasksTabSummary[] = [];
    await mount(t, h(HomeTasksBackgroundDriver, {
      onTasksSummaryChange: (summary: HomeTasksTabSummary) => summaries.push(summary),
    }));
    assert.deepEqual(summaries.at(-1), {
      runningCount: 1,
      waitingCount: 1,
      waitingThreadId: "waiting",
      unreadDoneCount: 0,
    });

    await act(async () => {
      store.threadsById.running = task("running", "Write the report", "done");
      store.threadsById.waiting = task("waiting", "Choose a reviewer", "running");
    });
    assert.deepEqual(summaries.at(-1), {
      runningCount: 1,
      waitingCount: 0,
      waitingThreadId: null,
      unreadDoneCount: 1,
    });
    assert.deepEqual([...homeTasksUnreadStore.tabUnreadDoneIds], ["running"]);
  });

  it("marks unseen completions and clears them when archived or running again", async (t) => {
    host.activeTab = "inbox";
    const { store } = setup([
      task("success", "Prepare the release", "running"),
      task("failure", "Check the build", "running"),
    ]);
    await mount(t, h(HomeTasksBackgroundDriver));
    assert.deepEqual([...homeTasksUnreadStore.tabUnreadDoneIds], []);

    await act(async () => {
      store.threadsById.success = task("success", "Prepare the release", "done");
      store.threadsById.failure = task("failure", "Check the build", "failed");
    });
    assert.deepEqual(new Set(homeTasksUnreadStore.tabUnreadDoneIds), new Set(["success", "failure"]));
    assert.deepEqual({ ...homeTasksUnreadStore.highlightToneById }, {
      success: "info",
      failure: "danger",
    });

    await act(async () => { store.threadsById.success.status = "closed"; });
    assert.deepEqual([...homeTasksUnreadStore.tabUnreadDoneIds], ["failure"]);
    assert.deepEqual({ ...homeTasksUnreadStore.highlightToneById }, { failure: "danger" });

    await act(async () => {
      store.threadsById.failure = task("failure", "Check the build", "running");
    });
    assert.deepEqual([...homeTasksUnreadStore.tabUnreadDoneIds], []);
    assert.deepEqual({ ...homeTasksUnreadStore.highlightToneById }, {});
  });

  it("skips completion highlights for the selected task and a visible conversation report", async (t) => {
    const { store } = setup([
      task("selected", "Review release notes", "running"),
      task("visible", "Write a changelog", "running"),
      task("unseen", "Run the checks", "running"),
    ]);
    store.taskDrawerThreadId = "selected";
    host.visibleInConversation.add("visible");
    await mount(t, h(HomeTasksBackgroundDriver));

    await act(async () => {
      store.threadsById.selected = task("selected", "Review release notes", "done");
      store.threadsById.visible = task("visible", "Write a changelog", "done");
      store.threadsById.unseen = task("unseen", "Run the checks", "done");
    });
    assert.deepEqual({ ...homeTasksUnreadStore.highlightToneById }, { unseen: "info" });
    assert.deepEqual([...homeTasksUnreadStore.tabUnreadDoneIds], []);
  });

  it("highlights a task newly waiting for input without adding a completion badge", async (t) => {
    host.activeTab = "inbox";
    const { store } = setup([task("review", "Review the draft", "running")]);
    await mount(t, h(
      NeedsYouTasksContext.Provider,
      { value: { count: 1, taskIds: new Set(["review"]) } },
      h(HomeTasksBackgroundDriver),
    ));
    assert.deepEqual({ ...homeTasksUnreadStore.highlightToneById }, {});

    await act(async () => {
      store.threadsById.review = task("review", "Review the draft", "waiting");
    });
    assert.deepEqual({ ...homeTasksUnreadStore.highlightToneById }, { review: "warning" });
    assert.deepEqual([...homeTasksUnreadStore.tabUnreadDoneIds], []);
  });
});

describe("HomeTasksPanel", () => {
  it("persists section toggles and reveals a located card without saving the reveal", async (t) => {
    setup([task("completed", "Summarize feedback", "done")]);
    const props = panelProps();
    const container = await mount(t, h(HomeTasksPanel, props));
    const header = findElement(container, "button[aria-expanded]", "Recently completed");
    const card = findElement(container, '[role="button"]', "Summarize feedback");
    const savedLayout = () => localStorage.getItem(ASSISTANT_HOME_LAYOUT_STORAGE_KEY);
    const persistedCollapsed = () => JSON.parse(savedLayout() ?? "{}").completedTasksCollapsed;

    assert.equal(header.getAttribute("aria-expanded"), "true");
    await click(header);
    assert.equal(header.getAttribute("aria-expanded"), "false");
    assert.ok(card.closest("[inert]"));
    assert.equal(persistedCollapsed(), true);

    await click(header);
    assert.equal(header.getAttribute("aria-expanded"), "true");
    assert.equal(persistedCollapsed(), false);

    await click(header);
    const savedCollapsedLayout = savedLayout();
    assert.equal(persistedCollapsed(), true);
    await act(async () => {
      assert.ok(props.locateTaskRef.current);
      assert.equal(props.locateTaskRef.current("completed"), true);
    });
    assert.equal(header.getAttribute("aria-expanded"), "true");
    assert.equal(findElement(container, '[role="button"]', "Summarize feedback").closest("[inert]"), null);
    assert.equal(savedLayout(), savedCollapsedLayout);
  });

  it("includes doko conversations only when enabled and keeps them out of archive all", async (t) => {
    const { viewStore, progressStore } = setup([
      task("one", "Ordinary task", "done"),
      { ...task("r", "Personal conversation", "done"), origin: "router" },
    ]);
    const container = await mount(t, h(HomeTasksPanel, panelProps()));
    const count = () => findElement(container, ".dokod-home-tasks__group-count").textContent?.trim();
    assert.equal(count(), "1");
    assert.ok(!container.textContent?.includes("Personal conversation"));
    await act(async () => { viewStore.showRouterThreads = true; });
    assert.equal(count(), "2");
    assert.ok(container.textContent?.includes("Personal conversation"));
    assert.equal(container.querySelectorAll('[data-archive-target="true"]').length, 1);
    await act(async () => {
      progressStore.sections.completed.loaded = false;
      progressStore.counts = { completed: 36 };
    });
    assert.equal(count(), "36");
  });

  it("ignores archive shortcuts on doko while ordinary tasks still archive and undo", async (t) => {
    const { viewStore, closed, reopened } = setup([
      task("one", "Ordinary task", "done"),
      { ...task("main", "Main conversation", "done"), origin: "router" },
    ]);
    viewStore.showRouterThreads = true;
    const container = await mount(t, h(HomeTasksPanel, panelProps()));
    for (const id of ["main", "one"]) {
      const card = findElement(container, `[data-home-task-id="${id}"]`);
      await act(async () => {
        card.dispatchEvent(new window.KeyboardEvent("keydown", { key: "e", code: "KeyE", bubbles: true, cancelable: true }));
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      });
      assert.deepEqual(closed, id === "main" ? [] : ["one"]);
    }
    assert.ok(host.undo);
    await act(async () => host.undo?.());
    assert.deepEqual(reopened, ["one"]);
  });

  it("filters doko IDs before a mixed task archive and its undo", async (t) => {
    const { closed, reopened } = setup([
      task("one", "Ordinary task", "done"),
      { ...task("main", "Main conversation", "done"), origin: "router" },
    ]);
    function Archive() {
      const { actions } = useTaskArchive(host.services.get(IAgentWorkbench));
      return h("button", { onClick: () => actions.archive(["main", "one"]) }, "Archive");
    }
    const container = await mount(t, h(Archive));
    await click(findElement(container, "button"));
    assert.deepEqual(closed, ["one"]);
    assert.ok(host.undo);
    await act(async () => host.undo?.());
    assert.deepEqual(reopened, ["one"]);
  });

  it("keeps paging reachable when all loaded tasks have left the group", async (t) => {
    const { store, progressStore } = setup([task("one", "Last visible", "done")]);
    const completed = progressStore.sections.completed;
    completed.ids = ["one"];
    completed.cursor = "next";
    progressStore.counts = { completed: 44 };
    const container = await mount(t, h(HomeTasksPanel, panelProps()));
    await act(async () => {
      delete store.threadsById.one;
      completed.ids = [];
      progressStore.counts.completed = 43;
    });
    assert.ok(findElement(container, "button", "Load more"));
    assert.equal(findElement(container, ".dokod-home-tasks__group-count").textContent?.trim(), "43");
  });

  it("keeps In progress in view while its running tasks are on a later page than the waiting ones", async (t) => {
    const { progressStore } = setup([task("w-1", "Waiting task 1", "waiting")]);
    progressStore.sections.active = { ids: ["w-1"], loaded: true, cursor: "cursor-a2", loading: false, error: "" };
    progressStore.counts = { active: 3, completed: 0, working: 2, done: 0, needs_me: 1, pinned: 0 };

    const container = await mount(t, h(HomeTasksPanel, panelProps()));
    const activeSection = findElement(container, "section", "In progress");
    assert.equal(findElement(activeSection, ".dokod-home-tasks__group-count").textContent?.trim(), "2");
    assert.ok(findElement(activeSection, "button", "Load more (2 left)"));
  });

  it("displays cached/server section totals without a pagination cursor while keeping Load More gated on cursor", async (t) => {
    const { store, progressStore } = setup([
      task("a-1", "Active task 1", "running"),
      task("c-1", "Completed task 1", "done"),
      task("c-2", "Completed task 2", "done"),
    ]);
    progressStore.sections.active = { ids: ["a-1"], loaded: false, cursor: "", loading: false, error: "" };
    progressStore.sections.completed = { ids: ["c-1", "c-2"], loaded: false, cursor: "", loading: false, error: "" };
    progressStore.counts = { active: 5, completed: 120, working: 5, done: 120, needs_me: 0, pinned: 0 };

    const container = await mount(t, h(HomeTasksPanel, panelProps()));
    const activeSection = findElement(container, "section", "In progress");
    const completedSection = findElement(container, "section", "Recently completed");

    assert.equal(
      findElement(activeSection, ".dokod-home-tasks__group-count").textContent?.trim(),
      "5",
    );
    assert.equal(
      findElement(completedSection, ".dokod-home-tasks__group-count").textContent?.trim(),
      "120",
    );
    // Without cursor (e.g. local cache hydration), Load More must stay hidden.
    assert.equal(completedSection.textContent?.includes("Show 118 more"), false);

    // A local realtime addition exceeding a stale total raises the displayed count immediately.
    await act(async () => {
      progressStore.counts.active = 1;
      progressStore.counts.working = 1;
      store.threadsById["a-2"] = task("a-2", "Active task 2", "running");
    });
    assert.equal(
      findElement(activeSection, ".dokod-home-tasks__group-count").textContent?.trim(),
      "2",
    );

    // Once network directory provides a cursor, Load More appears with remaining count while header stays on total.
    await act(async () => {
      progressStore.sections.completed.loaded = true;
      progressStore.sections.completed.cursor = "cursor-c2";
    });
    assert.equal(
      findElement(completedSection, ".dokod-home-tasks__group-count").textContent?.trim(),
      "120",
    );
    assert.match(completedSection.textContent ?? "", /118/);

    // Optimistic archive updates counts.completed immediately and reflects in the header.
    await act(async () => {
      store.threadsById["c-1"] = { ...store.threadsById["c-1"], status: "closed" };
      progressStore.sections.completed.ids = ["c-2"];
      progressStore.counts.completed = 119;
    });
    assert.equal(
      findElement(completedSection, ".dokod-home-tasks__group-count").textContent?.trim(),
      "119",
    );

    // Once the list is completely loaded (loaded: true && !cursor), visible rows are authoritative
    // even if a stale count lags higher.
    await act(async () => {
      progressStore.sections.completed.loaded = true;
      progressStore.sections.completed.cursor = "";
      progressStore.counts.completed = 2;
    });
    assert.equal(
      findElement(completedSection, ".dokod-home-tasks__group-count").textContent?.trim(),
      "1",
    );
  });

});

describe("WorkbenchTaskDetailDrawers", () => {

  it("switches to the task's owning Router and prefills a switch-computer draft when clicking the Computer capsule", async (t) => {
    const { store, closeTaskDrawerCalls, stagedMentions, selectedTabs, locateCalls } = setup(
      [task("release", "Prepare release", "done")],
      {
        selectedRouterConversationId: "rc-main",
        mainRouterConversationId: "rc-main",
        routers: [
          { routerConversationId: "rc-main", status: "active" },
          { routerConversationId: "rc-project", status: "active" },
        ],
        handoffs: [
          { taskThreadId: "release", routerConversationId: "rc-project", updatedAt: "2026-04-01T00:00:00Z" },
        ],
      },
    );
    await mount(t, h(WorkbenchTaskDetailDrawers));
    await act(async () => { store.taskDrawerThreadId = "release"; });

    const detail = findElement(document, '[data-testid="home-task-detail"]');
    await click(findElement(detail, '[data-testid="mock-switch-computer"]'));

    assert.deepEqual(locateCalls, []);
    assert.deepEqual(selectedTabs, ["rc-project"]);
    assert.deepEqual(closeTaskDrawerCalls, ["release"]);
    assert.equal(stagedMentions.length, 1);
    assert.equal(stagedMentions[0].routerId, "rc-project");
    assert.match(
      stagedMentions[0].text,
      /^\[@Prepare release\]\(mention:\/\/agent-session\/release\?scopeId=dokod\) Move this task to another computer:$/,
    );
  });

  it("locates an unloaded side Router after reload before switching and prefilling the draft", async (t) => {
    const { store, closeTaskDrawerCalls, stagedMentions, selectedTabs, locateCalls } = setup(
      [task("side-task", "Ship side project", "done")],
      {
        selectedRouterConversationId: "rc-main",
        mainRouterConversationId: "rc-main",
        routers: [
          { routerConversationId: "rc-main", status: "active" },
          { routerConversationId: "rc-side", status: "active" },
        ],
        handoffs: [],
        locateHandoff: async () => ({ routerConversationId: "rc-side", messageId: "msg-1" }),
      },
    );
    await mount(t, h(WorkbenchTaskDetailDrawers));
    await act(async () => { store.taskDrawerThreadId = "side-task"; });

    const detail = findElement(document, '[data-testid="home-task-detail"]');
    await click(findElement(detail, '[data-testid="mock-switch-computer"]'));

    assert.deepEqual(locateCalls, ["side-task"]);
    assert.deepEqual(selectedTabs, ["rc-side"]);
    assert.deepEqual(closeTaskDrawerCalls, ["side-task"]);
    assert.equal(stagedMentions.length, 1);
    assert.equal(stagedMentions[0].routerId, "rc-side");
    assert.match(
      stagedMentions[0].text,
      /^\[@Ship side project\]\(mention:\/\/agent-session\/side-task\?scopeId=dokod\) Move this task to another computer:$/,
    );
  });

  it("opens an active owning Router not on the first page before prefilling the draft", async (t) => {
    let assistantStoreRef: { selectedRouterConversationId: string } | null = null;
    const { store, assistantStore, stagedMentions, selectedTabs, openRouterCalls } = setup(
      [task("paged-task", "Paged task", "done")],
      {
        selectedRouterConversationId: "rc-main",
        mainRouterConversationId: "rc-main",
        routers: [{ routerConversationId: "rc-main", status: "active" }],
        locateHandoff: async () => ({ routerConversationId: "rc-page-2", messageId: "msg-2" }),
        openRouterThread: async (id) => {
          if (assistantStoreRef) assistantStoreRef.selectedRouterConversationId = id;
          return "opened";
        },
      },
    );
    assistantStoreRef = assistantStore;
    await mount(t, h(WorkbenchTaskDetailDrawers));
    await act(async () => { store.taskDrawerThreadId = "paged-task"; });

    const detail = findElement(document, '[data-testid="home-task-detail"]');
    await click(findElement(detail, '[data-testid="mock-switch-computer"]'));

    assert.deepEqual(openRouterCalls, ["rc-page-2"]);
    assert.deepEqual(selectedTabs, []);
    assert.equal(stagedMentions.length, 1);
    assert.equal(stagedMentions[0].routerId, "rc-page-2");
  });

  it("falls back to the active Router when the located owning Router is archived", async (t) => {
    const { store, stagedMentions, selectedTabs, openRouterCalls } = setup(
      [task("old-task", "Old task", "done")],
      {
        selectedRouterConversationId: "rc-main",
        mainRouterConversationId: "rc-main",
        routers: [{ routerConversationId: "rc-main", status: "active" }],
        locateHandoff: async () => ({ routerConversationId: "rc-archived", messageId: "msg-old" }),
        openRouterThread: async () => "archived",
      },
    );
    await mount(t, h(WorkbenchTaskDetailDrawers));
    await act(async () => { store.taskDrawerThreadId = "old-task"; });

    const detail = findElement(document, '[data-testid="home-task-detail"]');
    await click(findElement(detail, '[data-testid="mock-switch-computer"]'));

    assert.deepEqual(openRouterCalls, ["rc-archived"]);
    assert.deepEqual(selectedTabs, []);
    assert.equal(stagedMentions.length, 1);
    assert.equal(stagedMentions[0].routerId, "rc-main");
  });

  it("cancels an earlier in-flight locate when clicking again before it resolves", async (t) => {
    const pending: Array<{
      readonly signal: AbortSignal;
      readonly resolve: (value: { readonly routerConversationId: string; readonly messageId: string } | null) => void;
    }> = [];
    const { store, stagedMentions, selectedTabs } = setup(
      [
        task("task-1", "First task", "done"),
        task("task-2", "Second task", "done"),
      ],
      {
        selectedRouterConversationId: "rc-main",
        mainRouterConversationId: "rc-main",
        routers: [
          { routerConversationId: "rc-main", status: "active" },
          { routerConversationId: "rc-first", status: "active" },
          { routerConversationId: "rc-second", status: "active" },
        ],
        locateHandoff: (_taskThreadId, signal) =>
          new Promise((resolve) => {
            pending.push({ signal, resolve });
          }),
      },
    );
    await mount(t, h(WorkbenchTaskDetailDrawers));
    await act(async () => { store.taskDrawerThreadId = "task-1"; });
    await click(findElement(document, '[data-testid="mock-switch-computer"]'));

    await act(async () => { store.taskDrawerThreadId = "task-2"; });
    const buttons = [...document.querySelectorAll<HTMLElement>('[data-testid="mock-switch-computer"]')];
    await click(buttons.at(-1)!);

    assert.equal(pending.length, 2);
    assert.equal(pending[0].signal.aborted, true);
    assert.equal(pending[1].signal.aborted, false);

    await act(async () => {
      pending[0].resolve({ routerConversationId: "rc-first", messageId: "msg-1" });
      pending[1].resolve({ routerConversationId: "rc-second", messageId: "msg-2" });
    });

    assert.deepEqual(selectedTabs, ["rc-second"]);
    assert.equal(stagedMentions.length, 1);
    assert.equal(stagedMentions[0].routerId, "rc-second");
    assert.match(stagedMentions[0].text, /^\[@Second task\]/);
  });

  for (const { name, closeFirst } of [
    { name: "opens another Task", closeFirst: false },
    { name: "closes the detail and then opens another Task", closeFirst: true },
  ]) {
    it(`drops a computer switch when the owner ${name} while its conversation is being located`, async (t) => {
      let answer: ((value: { readonly routerConversationId: string; readonly messageId: string }) => void) | undefined;
      const { store, closeTaskDrawerCalls, stagedMentions, selectedTabs, openRouterCalls } = setup(
        [task("task-1", "First task", "done"), task("task-2", "Second task", "done")],
        {
          selectedRouterConversationId: "rc-main",
          routers: [
            { routerConversationId: "rc-main", status: "active" },
            { routerConversationId: "rc-first", status: "active" },
          ],
          locateHandoff: () => new Promise((resolve) => { answer = resolve; }),
        },
      );
      await mount(t, h(WorkbenchTaskDetailDrawers));
      await act(async () => { store.taskDrawerThreadId = "task-1"; });
      await click(findElement(document, '[data-testid="mock-switch-computer"]'));

      if (closeFirst) await act(async () => { store.taskDrawerThreadId = ""; });
      // The answer lands before React has rendered the other Task.
      await act(async () => {
        store.taskDrawerThreadId = "task-2";
        answer!({ routerConversationId: "rc-first", messageId: "msg-1" });
      });

      assert.equal(store.taskDrawerThreadId, "task-2");
      assert.deepEqual(closeTaskDrawerCalls, []);
      assert.deepEqual(selectedTabs, []);
      assert.deepEqual(openRouterCalls, []);
      assert.deepEqual(stagedMentions, []);
    });
  }

  it("drops a computer switch when another Task opens while its conversation is being opened", async (t) => {
    let finishOpening: (() => void) | undefined;
    const { store, assistantStore, closeTaskDrawerCalls, stagedMentions, openRouterCalls } = setup(
      [task("task-1", "First task", "done"), task("task-2", "Second task", "done")],
      {
        selectedRouterConversationId: "rc-main",
        routers: [{ routerConversationId: "rc-main", status: "active" }],
        handoffs: [{ taskThreadId: "task-1", routerConversationId: "rc-page-2" }],
        openRouterThread: async (id, callOptions) => {
          await new Promise<void>((resolve) => { finishOpening = resolve; });
          if (callOptions?.signal?.aborted) return "cancelled";
          assistantStore.selectedRouterConversationId = id;
          return "opened";
        },
      },
    );
    await mount(t, h(WorkbenchTaskDetailDrawers));
    await act(async () => { store.taskDrawerThreadId = "task-1"; });
    await click(findElement(document, '[data-testid="mock-switch-computer"]'));
    assert.deepEqual(openRouterCalls, ["rc-page-2"]);

    await act(async () => { store.taskDrawerThreadId = "task-2"; });
    await act(async () => finishOpening!());

    assert.equal(store.taskDrawerThreadId, "task-2");
    assert.equal(assistantStore.selectedRouterConversationId, "rc-main");
    assert.deepEqual(closeTaskDrawerCalls, []);
    assert.deepEqual(stagedMentions, []);
  });

  it("still prefills the switch-computer draft when the detail is only closed during the wait", async (t) => {
    let answer: ((value: { readonly routerConversationId: string; readonly messageId: string }) => void) | undefined;
    const { store, stagedMentions, selectedTabs } = setup(
      [task("task-1", "First task", "done")],
      {
        selectedRouterConversationId: "rc-main",
        routers: [
          { routerConversationId: "rc-main", status: "active" },
          { routerConversationId: "rc-first", status: "active" },
        ],
        locateHandoff: () => new Promise((resolve) => { answer = resolve; }),
      },
    );
    await mount(t, h(WorkbenchTaskDetailDrawers));
    await act(async () => { store.taskDrawerThreadId = "task-1"; });
    await click(findElement(document, '[data-testid="mock-switch-computer"]'));
    await act(async () => { store.taskDrawerThreadId = ""; });
    await act(async () => answer!({ routerConversationId: "rc-first", messageId: "msg-1" }));

    assert.deepEqual(selectedTabs, ["rc-first"]);
    assert.equal(stagedMentions.length, 1);
    assert.match(stagedMentions[0].text, /^\[@First task\]/);
  });

  it("uses openRouterThread instead of selectTab when homeReady is false after refreshing on Computers", async (t) => {
    let assistantStoreRef: { selectedRouterConversationId: string } | null = null;
    const { store, assistantStore, closeTaskDrawerCalls, stagedMentions, selectedTabs, openRouterCalls, navigatedSurfaces } = setup(
      [task("side-task", "Ship side project", "done")],
      {
        surface: "computers",
        phase: "ready",
        homeReady: false,
        selectedRouterConversationId: "",
        mainRouterConversationId: "rc-main",
        routers: [
          { routerConversationId: "rc-main", status: "active" },
          { routerConversationId: "rc-side", status: "active" },
        ],
        locateHandoff: async () => ({ routerConversationId: "rc-side", messageId: "msg-side" }),
        openRouterThread: async (id) => {
          if (assistantStoreRef) assistantStoreRef.selectedRouterConversationId = id;
          return "opened";
        },
      },
    );
    assistantStoreRef = assistantStore;
    await mount(t, h(WorkbenchTaskDetailDrawers));
    await act(async () => { store.taskDrawerThreadId = "side-task"; });

    const detail = findElement(document, '[data-testid="home-task-detail"]');
    await click(findElement(detail, '[data-testid="mock-switch-computer"]'));

    assert.deepEqual(selectedTabs, []);
    assert.deepEqual(openRouterCalls, ["rc-side"]);
    assert.deepEqual(navigatedSurfaces, ["home"]);
    assert.deepEqual(closeTaskDrawerCalls, ["side-task"]);
    assert.equal(stagedMentions.length, 1);
    assert.equal(stagedMentions[0].routerId, "rc-side");
    assert.match(stagedMentions[0].text, /^\[@Ship side project\]\(mention:\/\/agent-session\/side-task\?scopeId=dokod\)/);
  });

  it("opens the located owning Router even when homeReady is false and agent is still loading on another surface", async (t) => {
    let assistantStoreRef: { selectedRouterConversationId: string } | null = null;
    const { store, assistantStore, stagedMentions, openRouterCalls, navigatedSurfaces } = setup(
      [task("cold-task", "Cold task", "done")],
      {
        surface: "workspaces",
        phase: "loading",
        homeReady: false,
        selectedRouterConversationId: "",
        locateHandoff: async () => ({ routerConversationId: "rc-side", messageId: "msg-cold" }),
        openRouterThread: async (id) => {
          if (assistantStoreRef) assistantStoreRef.selectedRouterConversationId = id;
          return "opened";
        },
      },
    );
    assistantStoreRef = assistantStore;
    await mount(t, h(WorkbenchTaskDetailDrawers));
    await act(async () => { store.taskDrawerThreadId = "cold-task"; });

    const detail = findElement(document, '[data-testid="home-task-detail"]');
    await click(findElement(detail, '[data-testid="mock-switch-computer"]'));

    assert.deepEqual(openRouterCalls, ["rc-side"]);
    assert.deepEqual(navigatedSurfaces, ["home"]);
    assert.equal(stagedMentions.length, 1);
    assert.equal(stagedMentions[0].routerId, "rc-side");
  });

  it("keeps the detail open until its message is found, then reveals that message", async (t) => {
    const answers: Array<(value: { readonly routerConversationId: string; readonly messageId: string } | null) => void> = [];
    const { store, closeTaskDrawerCalls, locateCalls } = setup(
      [task("release", "Prepare release", "done")],
      { locateHandoff: () => new Promise((resolve) => { answers.push(resolve); }) },
    );
    consumeLocateAssistantConversationRequest();
    await mount(t, h(WorkbenchTaskDetailDrawers));
    await act(async () => { store.taskDrawerThreadId = "release"; });
    // No handoff chain: the button does not depend on one.
    const button = findElement(document, '[data-testid="task-detail-locate"]');

    await click(button);
    assert.equal(button.getAttribute("aria-busy"), "true");
    assert.deepEqual(closeTaskDrawerCalls, []);
    await act(async () => answers.shift()!(null));
    assert.deepEqual(closeTaskDrawerCalls, [], "a missing message leaves the detail as it was");
    assert.equal(host.errors.length, 1);
    assert.equal(consumeLocateAssistantConversationRequest(), null);
    assert.equal(button.getAttribute("aria-busy"), "false");

    await click(button);
    await act(async () => answers.shift()!({ routerConversationId: "rc-main", messageId: "msg-1" }));
    assert.deepEqual(locateCalls, ["release", "release"]);
    assert.deepEqual(closeTaskDrawerCalls, ["release"]);
    assert.deepEqual(consumeLocateAssistantConversationRequest(), {
      taskThreadId: "release", routerConversationId: "rc-main", messageId: "msg-1",
    });
  });

  it("drops a locate whose Task was closed before the message was found", async (t) => {
    let answer: ((value: { readonly routerConversationId: string; readonly messageId: string }) => void) | undefined;
    const { store } = setup(
      [task("release", "Prepare release", "done")],
      { locateHandoff: () => new Promise((resolve) => { answer = resolve; }) },
    );
    consumeLocateAssistantConversationRequest();
    await mount(t, h(WorkbenchTaskDetailDrawers));
    await act(async () => { store.taskDrawerThreadId = "release"; });
    await click(findElement(document, '[data-testid="task-detail-locate"]'));
    await act(async () => { store.taskDrawerThreadId = ""; });
    await act(async () => answer!({ routerConversationId: "rc-main", messageId: "msg-1" }));
    assert.equal(consumeLocateAssistantConversationRequest(), null);
  });

});

describe("assistant right-rail gutter alignment", () => {
});
