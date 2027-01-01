import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { proxy } from "valtio/vanilla";

import { zhCNAgent } from "../../../i18n/locales/zh-CN.agent.ts";
import { zhCNCommon } from "../../../i18n/locales/zh-CN.common.ts";
import { zhCNComputers } from "../../../i18n/locales/zh-CN.computers.ts";
import { zhCNSettings } from "../../../i18n/locales/zh-CN.settings.ts";
import { zhCNWorkspaces } from "../../../i18n/locales/zh-CN.workspaces.ts";

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><body><main></main></body>", {
  url: "https://example.test/workbench/computers",
  pretendToBeVisual: true,
});
const { window } = dom;
for (const key of [
  "window",
  "document",
  "navigator",
  "Node",
  "NodeFilter",
  "HTMLElement",
  "HTMLButtonElement",
  "HTMLFormElement",
  "HTMLInputElement",
  "SVGElement",
  "Element",
  "MutationObserver",
  "Event",
  "CustomEvent",
  "MouseEvent",
  "KeyboardEvent",
  "DOMRect",
  "ShadowRoot",
  "getComputedStyle",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "localStorage",
  "DocumentFragment",
] as const) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: (window as unknown as Record<string, unknown>)[key],
  });
}
window.matchMedia = () =>
  ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }) as unknown as MediaQueryList;
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
window.HTMLElement.prototype.scrollTo = () => {};
window.HTMLElement.prototype.scrollIntoView = () => {};
if (typeof globalThis.PointerEvent === "undefined") {
  Object.defineProperty(globalThis, "PointerEvent", {
    configurable: true,
    value: window.MouseEvent,
  });
}
(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter, Route, Routes } = await import("react-router");

const esbuild = createRequire(new URL("../../../../../package.json", import.meta.url))(
  "esbuild",
);

function lookupTranslation(dict: Record<string, unknown>, path: string): string | undefined {
  const parts = path.split(".");
  let cur: unknown = dict;
  for (const part of parts) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return typeof cur === "string" ? cur : undefined;
}

const fullZhDict = {
  agent: zhCNAgent,
  common: zhCNCommon,
  computers: zhCNComputers,
  settings: zhCNSettings,
  workspaces: zhCNWorkspaces,
};

const managementStore = proxy({
  directory: {
    phase: "ready" as const,
    catalog: [
      { agentKey: "codex", displayName: "Codex" },
      { agentKey: "claude-code", displayName: "Claude Code" },
    ],
    error: "",
    refreshing: false,
  },
  agentsByComputer: {
    "computer-1": {
      codex: {
        management: { state: "installed", installedVersion: "1.0.0", availableVersion: "1.0.0" },
        availability: { status: "available" },
        sourceSummary: [],
        operation: { phase: "idle", kind: "" },
        action: null,
        account: {
          status: "signed_in",
          accountLabel: "user@example.com",
          plan: "Pro",
          loginMethods: [],
          refreshing: false,
          error: "",
          mutationError: null,
          errorCode: "",
          unsupported: false,
          busy: "",
          login: null,
          agentBusy: null,
          usageLimits: null,
          usageRefreshing: false,
          usageError: "",
        },
        sources: {
          sources: [],
          modelCatalogs: {},
          phase: "ready",
          refreshing: false,
          busy: false,
          error: "",
        },
      },
    },
  },
  focusedAgentKey: "",
});

const workspaceCatalogStore = proxy({
  directory: {
    phase: "ready" as "idle" | "loading" | "ready",
    removed: [],
    computers: [
      {
        computerId: "computer-1",
        name: "云电脑 1",
        kind: "cloud",
        status: "ready",
        createdAt: "2026-01-01T00:00:00Z",
      },
    ],
    error: "",
    refreshing: false,
    synced: true,
  },
  view: { computerId: "", tab: "tasks" as "tasks" | "status" | "usage" | "files" | "terminal" },
  detail: {
    computerId: "",
    metrics: { phase: "idle", refreshing: false, items: null, error: "" },
    tasks: { phase: "idle", refreshing: false, items: [], error: "" },
    usage: { phase: "idle", refreshing: false, items: [], error: "" },
  },
  files: { computerId: "", path: "/", entries: [], phase: "ready", error: "" },
  terminal: { computerId: "", phase: "idle", error: "" },
  activity: {
    pendingCreations: [],
    deletingId: "",
    diskResize: { computerId: "", pending: false },
    createError: "",
    deleteError: "",
  },
  cardMetrics: {},
  cardMetricsRefreshing: {},
  cardMetricsHistory: {},
  diskResizes: {},
});

let directoryReadCalls = 0;

// The computer directory shares the Workspace page's directory slice, so the
// tests below change one list for every page.
const computerDirectoryStore = proxy({
  directory: workspaceCatalogStore.directory,
  listed: { revision: 0, metrics: {} },
  activity: { creating: false, createError: "", deletingId: "", deleteError: "", renameTargetId: "", renameError: "" },
});
const computerDirectory = {
  store: computerDirectoryStore,
  find: (id: string) => computerDirectoryStore.directory.computers.find((computer) => computer.computerId === id),
  load: () => {
    directoryReadCalls += 1;
    return Promise.resolve();
  },
  refresh: () => {
    directoryReadCalls += 1;
    return Promise.resolve();
  },
  refreshComputer: () => Promise.resolve(null),
  prepareRename: () => {},
  rename: () => Promise.resolve(true),
  prepareRemove: () => {},
  remove: () => Promise.resolve(true),
  createCloud: () => Promise.resolve(null),
};

const stubServices = {
  accountCredits: {
    store: proxy({ result: { availableCredits: "1,280" }, error: "" }),
    observe: () => () => {},
    openCenter: () => {},
  },
  computers: {
    store: proxy({
      pendingComputer: null,
      createError: "",
      firstInstallLogin: null,
      firstInstallSignedIn: null,
    }),
    select: () => {},
    prepareCreate: () => {},
    clearPendingComputer: () => {},
    cancelFirstInstallLogin: () => {},
    consumeFirstInstallLogin: () => null,
    consumeFirstInstallSignedIn: () => {},
    installAgent: () => true,
    createComputerWithAgents: () => Promise.resolve(true),
  },
  computerDirectory,
  workspaceCatalog: {
    accountId: "acct-1",
    store: workspaceCatalogStore,
    select: (computerId: string) => {
      workspaceCatalogStore.view.computerId = computerId;
    },
    inspect: () => {},
    showTab: (tab: "tasks" | "status" | "usage" | "files" | "terminal") => {
      workspaceCatalogStore.view.tab = tab;
    },
    prepareCreate: () => {},
    prepareRemove: () => {},
    openDiskResize: () => {},
    closeDiskResize: () => {},
    resizeDisk: () => Promise.resolve(),
  },
  liveThreads: {
    store: proxy({ open: false, totalWorkingCount: 0 }),
    ensureCounts: () => {},
    openWall: () => {},
    closeWall: () => {},
  },
  sidebar: {
    store: proxy({ scopeKey: "surface:workspaces" as string | null, open: false, content: null as unknown }),
    close: () => {},
  },
  workbench: {
    account: { id: "acct-1" },
    store: proxy({ threadsById: {}, taskDrawerThreadId: "" }),
    taskProgress: {
      store: proxy({ sections: { active: { loaded: true, ids: [] } } }),
      activate: () => {},
    },
    view: {
      store: proxy({ showRouterThreads: false, workspaceOrder: [], agentOrder: [] }),
      setWorkspaceOrder: () => {},
      setAgentOrder: () => {},
    },
    management: {
      store: managementStore,
      agent: ({ computerId, agentKey }: { computerId: string; agentKey: string }) => ({
        ref: { computerId, agentKey },
        agentKey,
        label: agentKey === "codex" ? "Codex" : agentKey,
        watch: () => () => {},
        account: { store: { login: null }, startDefaultLogin: () => Promise.resolve() },
      }),
      agents: () => [],
      focus: (ref?: { computerId: string; agentKey: string }) => {
        managementStore.focusedAgentKey = ref ? JSON.stringify([ref.computerId, ref.agentKey]) : "";
      },
      refresh: () => Promise.resolve(),
      refreshSourceCatalog: () => Promise.resolve(),
      prepareDelete: () => {},
    },
    computers: computerDirectory,
    closeTaskDrawer: () => {},
    navigate: () => {},
  },
  routerMigration: {
    candidatesForComputerDeletion: () => [],
    inspectComputerOwnership: () => Promise.resolve({ status: "unaffected" }),
  },
  workRegion: {
    store: proxy({ status: "ready", workRegion: "us", workRegions: ["us"], saving: false, error: "" }),
    load: () => Promise.resolve(),
  },
  agentPreference: {
    store: proxy({
      preference: {
        agentKey: "",
        modelSourceId: "",
        model: "",
        reasoningEffort: "",
        speed: "",
        note: "",
        resolved: null,
      },
      loaded: false,
      loading: false,
      saving: false,
      error: "",
    }),
    refresh: async () => {
      stubServices.agentPreference.store.loaded = true;
      stubServices.agentPreference.store.loading = false;
    },
    save: async () => true,
  },
};

(globalThis as unknown as Record<string, unknown>).__unifiedPageTestServices = stubServices;
(globalThis as unknown as Record<string, unknown>).__unifiedPageTestDict = fullZhDict;

const i18nFixture = `
  function lookup(dict, path) {
    const parts = path.split(".");
    let cur = dict;
    for (const part of parts) {
      if (!cur || typeof cur !== "object") return undefined;
      cur = cur[part];
    }
    return typeof cur === "string" ? cur : undefined;
  }
  export const getDokodLocale = () => "zh-CN";
  export const formatLocaleDateTime = (v) => String(v ?? "");
  export const formatLocaleNumber = (v) => String(v);
  export const dokodLocaleRegistry = [{ code: "zh-CN", nativeName: "简体中文" }];
  export const ensureI18nNamespaces = () => Promise.resolve();
  export const t = (key, values) => {
    const raw = lookup(globalThis.__unifiedPageTestDict, key) ?? key;
    if (!values) return raw;
    return raw.replace(/\\{\\{(\\w+)\\}\\}/g, (_, k) => String(values[k] ?? ""));
  };
  export const useDokodI18n = () => ({ t, locale: "zh-CN", setLocale: () => Promise.resolve() });
`;

const fixtures: Record<string, string> = {
  "../../../i18n": i18nFixture,
  "../i18n": i18nFixture,
  "@dokod/infra/di": `
    export const createDecorator = (id) => id;
    export const useService = (id) => {
      const s = globalThis.__unifiedPageTestServices;
      if (id === "dokod-account-credits") return s.accountCredits;
      if (id === "computers") return s.computers;
      if (id === "workspace-catalog") return s.workspaceCatalog;
      if (id === "dokod-computer-directory") return s.computerDirectory;
      if (id === "workspace-live-threads") return s.liveThreads;
      if (id === "companion-sidebar") return s.sidebar;
      if (id === "agent-workbench") return s.workbench;
      if (id === "router-migration") return s.routerMigration;
      if (id === "work-region") return s.workRegion;
      if (id === "agent-preference") return s.agentPreference;
      if (id === "dokod-settings") return { localWorkspace: undefined };
      throw new Error("Unexpected service: " + String(id));
    };
  `,
  "../contract": `
    export const IAccountCredits = "dokod-account-credits";
    export const IComputers = "computers";
    export const IWorkspaceCatalog = "workspace-catalog";
    export const IWorkspaceLiveThreads = "workspace-live-threads";
    export const isThreadWorking = () => false;
    export const selectWorkingThreads = () => [];
    export const isLocalComputer = (kind) => kind === "local";
    export const computerTitle = (computer) => computer.name || "云电脑 1";
    export const nextComputerName = (existingNames, format) => {
      for (let n = 1; n <= existingNames.size + 1; n += 1) {
        const candidate = format(n);
        if (!existingNames.has(candidate)) return candidate;
      }
      return format(existingNames.size + 1);
    };
  `,
  "../../agent/contract": `
    export const IAgentWorkbench = "agent-workbench";
    export const isWorkThreadVisible = () => true;
    export const threadLabel = (thread) => thread?.title || thread?.agentKey || "";
  `,
  "../../companion-sidebar/contract": `export const ICompanionSidebar = "companion-sidebar";`,
  "../../computers/contract": `
    export const IComputers = "computers";
    export const computerTitle = (computer) => computer.name || "云电脑 1";
    export const nextComputerName = (existingNames, format) => {
      for (let n = 1; n <= existingNames.size + 1; n += 1) {
        const candidate = format(n);
        if (!existingNames.has(candidate)) return candidate;
      }
      return format(existingNames.size + 1);
    };
  `,
  "../../workspaces/contract": `
    export const IWorkspaceCatalog = "workspace-catalog";
    export const IWorkspaceLiveThreads = "workspace-live-threads";
    export const isLocalComputer = (kind) => kind === "local";
    export const isThreadWorking = () => false;
  `,
  "../../assistant/contract": `
    export const IRouterMigrationService = "router-migration";
    export const IAssistantAgentPreference = "agent-preference";
  `,
  "../../assistant/presentation": `
    export const RouterMigrationSection = () => null;
    export const routerMigrationCandidateKey = (c) => c.computerId + ":" + c.agentKey;
  `,
  "../../work-region/contract": `export const IWorkRegion = "work-region";`,
  "../../work-region/presentation": `
    export const WorkRegionLabel = ({ region }) => <span>{region}</span>;
    export const WorkRegionPill = ({ region }) => region ? <span>{region}</span> : null;
    export const WorkRegionEntry = () => null;
  `,
  "../../agent-management/presentation": `
    export const AgentCard = ({ managed, computer, onOpenConfig }) => (
      <article
        data-testid="unified-agent-card"
        data-computer-id={computer.computerId}
        data-agent-key={managed.agentKey}
        onClick={() => onOpenConfig?.()}
      >
        {managed.label}
      </article>
    );
    export const AgentConfigDrawer = ({ open, managed }) =>
      open ? <div data-testid="agent-config-drawer-open" data-agent-key={managed.agentKey} /> : null;
  `,
  "../../agent-management/presentation/InstallationStatus": `
    export const InstallationStatusIndicator = () => null;
  `,
  "../../computers/presentation": `
    export { ComputersPage } from "../../computers/presentation/ComputersPage";
  `,
  "../../workspaces/presentation": `
    export { WorkspacesPage } from "../../workspaces/presentation/WorkspacesPage";
    export {
      CreateWorkspaceDialogProvider,
      useCreateWorkspaceDialog,
    } from "../../workspaces/presentation/createWorkspaceDialogContext";
    export const preloadCreateWorkspaceDialog = () => Promise.resolve();
  `,
  "../../../shared/useSurfaceBootReady": `export const useSurfaceBootReady = () => {};`,
  "../../../shared/QuickTooltip": `export const QuickTooltip = ({ children }) => children;`,
  "../../../shared/LoadingSkeleton": `export const PanelLoadingSkeleton = () => null;`,
  "../../../shared/ResizableDrawerHandle": `
    export const ResizableDrawerHandle = () => null;
    export const useResizableDrawerWidth = () => ({ width: 640, dragging: false, handleProps: {} });
  `,
  "../../../shared/useSlidingIndicator": `
    export const useSlidingIndicator = () => ({ containerRef: { current: null }, style: null, animated: false });
  `,
  "../../../shared/useSettingsNavigation": `
    export const useSettingsNavigation = () => ({ containerRef: { current: null }, indicatorRef: { current: null }, orientation: "vertical" });
  `,
  "../../../shared/KeyboardShortcutsDialog": `
    export const KeyboardShortcutsContent = () => null;
  `,
  "../../../shared/AutoHeightMorph": `
    export const AutoHeightMorph = ({ children, className, innerClassName }) => (
      <div className={className}><div className={innerClassName}>{children}</div></div>
    );
  `,
  "../../../shared/workspaceSpotlight": `
    import { proxy } from "valtio/vanilla";
    export const workspaceSpotlightStore = proxy({ computerId: "", nonce: 0, openDrawer: false });
    export const clearWorkspaceSpotlight = () => {};
    export const requestWorkspaceSpotlight = () => {};
  `,
  "../../../shared/agentSpotlight": `
    import { proxy } from "valtio/vanilla";
    export const agentSpotlightStore = proxy({ agentRefKey: "", nonce: 0 });
    export const clearAgentSpotlight = () => {};
    export const requestAgentSpotlight = () => {};
  `,
  "../../../shared/SortableRail": `
    export const preferenceOrder = (items) => items;
    export const SortableGrid = ({ items, renderItem, className, label, footer, gridRef }) => (
      <div ref={gridRef} role="list" aria-label={label} className={className}>
        {items.map((item, idx) => (
          <div key={idx} role="listitem">{renderItem(item, (c) => c)}</div>
        ))}
        {footer}
      </div>
    );
  `,
  "../../../shared/chat/ChatLayout": `
    export const AgentTileAvatar = ({ agentKey }) => <span data-avatar={agentKey} />;
  `,
  "../../../shared/chat/ModelSource": `
    export const ModelSourceKeyGlyph = () => null;
  `,
  "./NewComputerDialog": `export const NewComputerDialog = () => null;`,
  "./InstallAgentDialogGate": `
    export const preloadInstallAgentDialog = () => Promise.resolve();
    export const InstallAgentDialogGate = ({ open, initialLocalExpanded, preferredComputerId, targetComputerName }) =>
      open ? <div data-testid="install-agent-dialog-open" data-local-expanded={String(Boolean(initialLocalExpanded))} data-preferred-computer-id={preferredComputerId ?? ""} data-target-computer={targetComputerName ?? ""} /> : null;
  `,
  "./WorkspaceUsage": `export const WorkspaceUsage = () => null;`,
  "./DetailHeader": `
    export const DetailHeader = () => null;
    export const workspaceStatusDot = (status) => (status === "ready" ? "green" : "neutral");
  `,
  "./WorkspaceExecution": `
    export const WorkspaceFileBrowser = () => null;
    export const WorkspaceTerminalPanel = () => null;
  `,
  "./WorkspaceStatus": `export const WorkspaceStatus = () => null;`,
  "./unifiedAgentWorkspaceLazy": `
    export { UnifiedAgentWorkspacePage } from "./UnifiedAgentWorkspacePage";
  `,
  "./useWorkspaceRename": `
    export const useWorkspaceRename = () => ({
      prepare: () => {},
      errorFor: () => "",
      rename: () => Promise.resolve(),
    });
  `,
};

const result = await esbuild.build({
  stdin: {
    contents: `
      export { EnvironmentSurface } from "./EnvironmentSurface";
      export { UnifiedAgentWorkspacePage } from "./UnifiedAgentWorkspacePage";
      export { CreateWorkspaceDialog } from "../../workspaces/presentation/CreateWorkspaceDialog";
      export { CreateWorkspaceDialogProvider } from "../../workspaces/presentation/createWorkspaceDialogContext";
      export { WorkspaceCard } from "../../workspaces/presentation/WorkspaceCard";
      export { AssistantRoutingPreferenceDialogProvider } from "../../../shared/AssistantRoutingInlineLink";
      export { resolveSyncedWorkbenchLocation, workbenchPath } from "../../../host/workbench-location";
      export { resolveCloudInstallRoute } from "../../computers/domain/serverlessLayout";
    `,
    resolveDir: fileURLToPath(new URL(".", import.meta.url)),
  },
  write: false,
  bundle: true,
  platform: "node",
  format: "esm",
  jsx: "automatic",
  define: { "import.meta.env.DEV": "false", "import.meta.env.BASE_URL": '"/workbench/"' },
  external: ["react", "react-dom", "react-router", "valtio", "valtio/vanilla", "@dokod/sdk"],
  banner: {
    js: 'import { createRequire as __dokodTestRequire } from "node:module"; const require = __dokodTestRequire(import.meta.url);',
  },
  loader: { ".css": "empty", ".gif": "empty", ".svg": "empty" },
  plugins: [
    {
      name: "fixtures",
      setup(build) {
        build.onResolve({ filter: /.*/ }, ({ path, importer }) => {
          if (path === "../contract" && importer.includes("modules/settings")) {
            return null;
          }
          return Object.hasOwn(fixtures, path) ? { path, namespace: "fixture" } : null;
        });
        build.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
          contents: fixtures[path],
          loader: "jsx",
          resolveDir: fileURLToPath(new URL(".", import.meta.url)),
        }));
      },
    },
  ],
});

const entry = new URL("./test-unified-agent-workspace-page.mjs", import.meta.url).href;
const hooks = registerHooks({
  resolve: (id, ctx, next) =>
    id === entry ? { url: entry, shortCircuit: true } : next(id, ctx),
  load: (url, ctx, next) =>
    url === entry
      ? { format: "module", source: result.outputFiles[0].text, shortCircuit: true }
      : next(url, ctx),
});
const {
  EnvironmentSurface,
  UnifiedAgentWorkspacePage,
  CreateWorkspaceDialog,
  CreateWorkspaceDialogProvider,
  WorkspaceCard,
  AssistantRoutingPreferenceDialogProvider,
  resolveSyncedWorkbenchLocation,
  workbenchPath,
  resolveCloudInstallRoute,
} = await import(entry);
hooks.deregister();

describe("UnifiedAgentWorkspacePage, Settings toggle, progressive add-computer guidance & 12-locale completeness", () => {
  after(() => {
    dom.window.close();
  });

  it("replaces the initializing Mac by ID and limits the permission action to this Mac", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const directory = computerDirectoryStore.directory;
    const original = directory.computers;
    const mac = proxy({ name: "Mac".repeat(60), phase: "initializing", progress: 28, computerId: "", disk: "unknown" });
    let guides = 0;
    Object.assign(computerDirectoryStore, { localMac: mac });
    Object.assign(computerDirectory, { localMac: { watch: () => () => {}, openDiskSettings: () => guides++ } });
    const other = { ...original[0]!, kind: "local", name: mac.name, computerId: "other" };
    directory.computers = [other];
    try {
      await act(async () => root.render(h(MemoryRouter, {}, h(UnifiedAgentWorkspacePage, {
        management: stubServices.workbench.management,
      }))));
      const placeholder = () => container.querySelector('[data-location="local"][data-optimistic]');
      assert.match(placeholder()?.textContent ?? "", /初始化中/);
      assert.match(placeholder()?.textContent ?? "", /28%/);
      await act(async () => { mac.computerId = "here"; });
      assert.ok(placeholder());
      await act(async () => { directory.computers = [other, { ...other, computerId: "here" }]; });
      assert.equal(placeholder(), null);
      assert.equal(container.querySelectorAll('[data-location="local"]').length, 2);
      const badges = container.querySelectorAll('[data-testid="local-mac-initializing"]');
      assert.equal(badges.length, 1);
      assert.equal(badges[0]!.closest("[data-computer-id]")?.getAttribute("data-computer-id"), "here");
      assert.match(badges[0]!.textContent ?? "", /初始化中 28%/);
      await act(async () => { mac.phase = "started"; mac.disk = "denied"; });
      const guide = () => container.querySelector<HTMLButtonElement>('[data-testid="local-mac-disk-access"]');
      assert.equal(guide()?.closest("[data-computer-id]")?.getAttribute("data-computer-id"), "here");
      assert.ok(guide()?.closest(".dokod-ws-compact-bar__tail"));
      assert.equal(container.querySelectorAll('[data-testid="local-mac-disk-access"]').length, 1);
      await act(async () => guide()!.click());
      assert.equal(guides, 1);
      await act(async () => { mac.disk = "granted"; });
      assert.equal(guide(), null);
      await act(async () => { mac.phase = "failed"; });
      const fault = container.querySelector('[data-computer-id="here"] .dokod-ws-compact-bar__tail [role="alert"]');
      assert.match(fault?.textContent ?? "", /初始化失败/);
    } finally {
      await act(async () => root.unmount());
      container.remove();
      directory.computers = original;
      Reflect.deleteProperty(computerDirectoryStore, "localMac");
      Reflect.deleteProperty(computerDirectory, "localMac");
    }
  });

  it("renders calm header, section-header actions without trailing add placeholder cards, and passes cloud/local computer attribution to Agent cards", async () => {
    const openedModes: string[] = [];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          h(
            MemoryRouter,
            { initialEntries: ["/workbench/computers"] },
            h(
              CreateWorkspaceDialogProvider,
              {
                controller: {
                  open: (mode: string) => openedModes.push(mode),
                  preload: () => {},
                },
              },
              h(
                AssistantRoutingPreferenceDialogProvider,
                {},
                h(
                  Routes,
                  null,
                  h(Route, {
                    path: "/workbench/*",
                    element: h(UnifiedAgentWorkspacePage, {
                      management: stubServices.workbench.management,
                    }),
                  }),
                ),
              ),
            ),
          ),
        );
      });

      // Header: title + primary "+ 添加电脑" button (no header credits chip)
      const page = container.querySelector('[data-testid="unified-agent-workspace-page"]');
      assert.ok(page);
      assert.ok(page.textContent?.includes("电脑与 Agent"));
      assert.equal(page.querySelector(".dokod-header-credits-chip"), null);
      const headerAddBtn = page.querySelector<HTMLButtonElement>(
        '[data-slot="page-header-actions"] [data-testid="unified-add-computer-button"]',
      );
      assert.ok(headerAddBtn, "Expected primary '+ 添加电脑' button in the unified page header");

      // Single unified Computers section where each Computer nests its hosted Agents directly inside
      assert.equal(page.querySelector('[data-testid="unified-agents-section"]'), null);
      const computersSection = page.querySelector('[data-testid="unified-computers-section"]');
      assert.ok(computersSection);
      assert.equal(computersSection.querySelector(".dokod-unified-section-head"), null);
      assert.equal(computersSection.querySelectorAll('[data-testid="unified-computer-unit"]').length, 1);

      const hostComputerUnit = computersSection.querySelector<HTMLElement>(
        '[data-testid="unified-computer-unit"][data-computer-id="computer-1"]',
      );
      assert.ok(hostComputerUnit, "Expected 云电脑 1 compound unit linked to computer-1");
      assert.ok(hostComputerUnit.textContent?.includes("云电脑 1"));

      assert.ok(
        hostComputerUnit.querySelector('.dokod-ws-card[data-compact-bar="true"]'),
        "Expected compact single-row computer bar on 云电脑 1",
      );
      assert.ok(
        hostComputerUnit.querySelector('.dokod-ws-avatar [data-slot="workspace-status-badge"]'),
        "Expected compact bar status icon rendered as corner badge on the computer avatar",
      );
      assert.equal(
        hostComputerUnit.querySelector(".dokod-ws-compact-bar__identity .dokod-ws-status--icon"),
        null,
        "Standalone status icon should not trail behind metrics in compact bar",
      );

      const hostedAgentsPanel = hostComputerUnit.querySelector('[data-testid="unified-computer-agents-computer-1"]');
      assert.ok(hostedAgentsPanel, "Expected hosted Agents panel nested directly inside 云电脑 1");
      assert.equal(hostedAgentsPanel.getAttribute("data-agent-count"), "2");
      assert.ok(hostedAgentsPanel.querySelector('[data-testid="unified-agent-card"]')?.textContent?.includes("Codex"));
      const computerInstall = hostedAgentsPanel.querySelector<HTMLButtonElement>(
        '[data-testid="unified-computer-install-agent-computer-1"]',
      );
      assert.ok(computerInstall);
      assert.ok(computerInstall.classList.contains("dokod-agent-install-card"));
      assert.equal(computerInstall.textContent?.trim(), "继续安装 Agent");
      await act(async () => { computerInstall.click(); });
      assert.equal(hostComputerUnit.getAttribute("data-focused"), null);
      const openInstallDialog = container.querySelector('[data-testid="install-agent-dialog-open"]');
      assert.ok(openInstallDialog);
      assert.equal(openInstallDialog.getAttribute("data-preferred-computer-id"), "computer-1");

      // Section subtitle and redundant bottom "+ 添加第 2 台电脑" card are omitted once computers exist
      assert.equal(computersSection.querySelector(".dokod-unified-section-sub"), null);
      assert.equal(computersSection.querySelector('[data-testid="unified-add-computer-card"]'), null);

      // Clicking header "+ 添加电脑" opens CreateWorkspaceDialog
      await act(async () => { headerAddBtn.click(); });
      assert.deepEqual(openedModes, ["cloud"]);

      // Adding a 2nd local computer renders a 2nd compound unit with cross-machine Agent reuse strip
      await act(async () => {
        stubServices.workspaceCatalog.store.directory.computers = [
          ...stubServices.workspaceCatalog.store.directory.computers,
          {
            computerId: "ws-2",
            name: "MacBook Pro",
            kind: "local",
            status: "ready",
            createdAt: "2026-01-02T00:00:00Z",
          },
        ];
      });
      assert.equal(computersSection.querySelectorAll('[data-testid="unified-computer-unit"]').length, 2);
      assert.equal(computersSection.querySelector('[data-testid="unified-add-computer-card"]'), null);

      const localComputerUnit = computersSection.querySelector<HTMLElement>(
        '[data-testid="unified-computer-unit"][data-computer-id="ws-2"]',
      );
      assert.ok(localComputerUnit, "Expected MacBook Pro compound unit");
      assert.equal(
        localComputerUnit.querySelector('[data-testid="unified-shared-agents-ws-2"]'),
        null,
        "Unhosted computers should not render the old cross-machine text banner",
      );
      const localAgentsPanel = localComputerUnit.querySelector('[data-testid="unified-computer-agents-ws-2"]');
      assert.ok(localAgentsPanel, "Expected an Agent panel for the registered Mac");
      const localInstall = localAgentsPanel.querySelector<HTMLButtonElement>(
        '[data-testid="unified-computer-install-agent-ws-2"]',
      );
      assert.ok(localInstall);
      assert.ok(localInstall.classList.contains("dokod-agent-install-card"));
      assert.equal(localInstall.textContent?.trim(), "安装 Agent");
      await act(async () => { localInstall.click(); });
      assert.equal(localComputerUnit.getAttribute("data-focused"), null);
      const dialogMarker = container.querySelector('[data-testid="install-agent-dialog-open"]');
      assert.equal(dialogMarker?.getAttribute("data-preferred-computer-id"), "ws-2");
    } finally {
      stubServices.workspaceCatalog.store.directory.computers =
        stubServices.workspaceCatalog.store.directory.computers.slice(0, 1);
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("omits the multi-computer single-conversation hint banner in CreateWorkspaceDialog", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          h(CreateWorkspaceDialog, {
            open: true,
            initialMode: "cloud",
            onOpenChange: () => {},
            createDisabled: false,
            createError: "",
            workRegion: "us",
            localWorkspaces: [],
            onPrepareCreate: () => {},
            onCreateCloud: () => true,
          }),
        );
      });

      assert.equal(document.body.querySelector('[data-testid="add-computer-multi-computer-hint"]'), null);
      assert.equal(document.body.querySelector('[data-testid="add-computer-local-agent-toggle"]'), null);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("omits the cloud name input in CreateWorkspaceDialog and auto-generates the next unused default name", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const createdNames: string[] = [];

    try {
      await act(async () => {
        root.render(
          h(CreateWorkspaceDialog, {
            open: true,
            initialMode: "cloud",
            onOpenChange: () => {},
            createDisabled: false,
            createError: "",
            workRegion: "us",
            existingCloudNames: ["云电脑 1"],
            localWorkspaces: [],
            onPrepareCreate: () => {},
            onCreateCloud: async (submittedName: string) => {
              createdNames.push(submittedName);
              return null;
            },
          }),
        );
      });

      assert.equal(document.body.querySelector("#create-workspace-name-heading"), null);
      assert.equal(document.body.querySelector("#create-cloud-workspace-name"), null);

      const submitBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="create-cloud-workspace-submit"]');
      assert.ok(submitBtn, "Expected cloud workspace submit button");
      assert.equal(submitBtn.disabled, false);

      const switchMode = async (mode: string) => {
        const radio = document.querySelector<HTMLButtonElement>(`[role="radio"][data-indicator-key="${mode}"]`);
        assert.ok(radio);
        await act(async () => radio.click());
      };
      const download = () => document.querySelector('a[href="/download/mac"]');
      assert.equal(download(), null);
      await switchMode("local");
      assert.ok(download());
      assert.ok(submitBtn.closest("[inert]"));
      await switchMode("cloud");
      assert.equal(download(), null);
      assert.equal(submitBtn.closest("[inert]"), null);

      await act(async () => {
        submitBtn.click();
      });
      assert.deepEqual(createdNames, ["云电脑 2"]);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("keeps CreateWorkspaceDialog open under the plan view when the plan refuses it, and names a used-up count up front", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const upgrades: string[] = [];
    const closed: boolean[] = [];
    const render = (props: object) => act(async () => root.render(h(CreateWorkspaceDialog, {
      open: true, initialMode: "cloud", onOpenChange: (open: boolean) => closed.push(open), createDisabled: false, workRegion: "us",
      existingCloudNames: [], localWorkspaces: [], onPrepareCreate: () => {},
      onCreateCloud: async () => ({ created: false, message: "Plan limit", refusal: "limit" }),
      onUpgradePlan: (refusal: string) => upgrades.push(refusal), plan: "free", ...props,
    } as never)));
    const find = (id: string) => document.body.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
    try {
      await render({});
      assert.equal(find("create-cloud-notice"), null);
      await act(async () => find("create-cloud-workspace-submit")!.click());
      assert.equal(find("create-cloud-notice")?.textContent, "Plan limit");
      assert.deepEqual([upgrades, closed], [["limit"], []]);
      await render({ plan: "lite" });
      assert.equal(find("create-cloud-notice"), null, "a new plan answers the refusal");

      const countLimit = { kind: "retained", plan: "lite", limit: 2, requiredPlan: "plus", requiredLimit: 4 };
      await render({ plan: "lite", countLimit });
      assert.ok(find("create-cloud-notice"));
      assert.equal(find("create-cloud-workspace-submit"), null);
      await act(async () => find("create-cloud-count-upgrade")!.click());
      assert.deepEqual([upgrades, closed], [["limit", "limit"], []]);
      // No plan lifts the top one's limit: it is stated, and there is nothing to press.
      await render({ plan: "lite", countLimit: { ...countLimit, requiredPlan: "" } });
      assert.equal(find("create-cloud-count-upgrade"), null);
      assert.equal(find("create-cloud-workspace-submit")?.disabled, true);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("only connects a local computer in CreateWorkspaceDialog for an account that may not create Cloud Computers", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const created: string[] = [];
    const render = (cloudAllowed: boolean) => act(async () => root.render(h(CreateWorkspaceDialog, {
      open: true, initialMode: "cloud", onOpenChange: () => undefined, createDisabled: false, cloudAllowed, workRegion: "", localWorkspaces: [],
      onPrepareCreate: () => undefined, onCreateCloud: async (name: string) => { created.push(name); return { created: true }; },
    } as never)));
    const card = (kind: string) => document.querySelector<HTMLButtonElement>(`[role="radio"][data-indicator-key="${kind}"]`)!;
    const submit = () => document.querySelector<HTMLButtonElement>('[data-testid="create-cloud-workspace-submit"]')!;
    try {
      await render(false);
      assert.equal(card("cloud").disabled, true);
      assert.equal(card("local").getAttribute("aria-checked"), "true");
      assert.equal(document.querySelector('[role="status"]'), null, "nothing leads to a plan or a trial");
      assert.ok(submit().closest("[inert]"), "the cloud form stays out of reach");
      await act(async () => card("cloud").click());
      assert.equal(card("local").getAttribute("aria-checked"), "true");
      assert.deepEqual(created, []);
      await render(true);
      assert.equal(card("cloud").disabled, false);
      assert.equal(card("cloud").getAttribute("aria-checked"), "true");
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("keeps Agent cards compact and renders nothing below them in CreateWorkspaceDialog", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const dialogManagementStore = proxy({
      directory: {
        phase: "ready" as const,
        catalog: [
          { agentKey: "claude-code", displayName: "Claude Code" },
          { agentKey: "codex", displayName: "Codex" },
          { agentKey: "antigravity", displayName: "Antigravity" },
        ],
        defaultAgentKey: "claude-code",
        error: "",
        refreshing: false,
      },
      agentsByComputer: {
        "computer-1": {
          "claude-code": {
            management: { state: "installed", installedVersion: "1.0.0", availableVersion: "1.0.0" },
          },
          codex: {
            management: { state: "installed", installedVersion: "1.0.0", availableVersion: "1.0.0" },
          },
        },
      },
    });

    try {
      await act(async () => {
        root.render(
          h(CreateWorkspaceDialog, {
            open: true,
            initialMode: "cloud",
            onOpenChange: () => {},
            createDisabled: false,
            workRegion: "us",
            existingCloudNames: ["云电脑 1"],
            cloudComputers: [
              ...workspaceCatalogStore.directory.computers,
              { ...workspaceCatalogStore.directory.computers[0], computerId: "computer-2", name: "云电脑 2" },
            ],
            management: { store: dialogManagementStore },
            localWorkspaces: [],
            onPrepareCreate: () => {},
            onCreateCloud: () => false,
          }),
        );
      });

      const agentGroup = document.body.querySelector<HTMLElement>(
        '[role="group"][aria-labelledby="create-workspace-agents-label"]',
      );
      assert.ok(agentGroup, "Expected Agent selection grid");

      assert.equal(document.querySelector('a[href="/download/mac"]'), null);

      const checkboxes = Array.from(
        agentGroup.querySelectorAll<HTMLButtonElement>('[role="checkbox"]'),
      );
      const claudeCard = checkboxes.find((btn) => btn.textContent?.includes("Claude Code"));
      const codexCard = checkboxes.find((btn) => btn.textContent?.includes("Codex"));
      const antigravityCard = checkboxes.find((btn) => btn.textContent?.includes("Antigravity"));
      assert.ok(claudeCard && codexCard && antigravityCard, "Expected all 3 Agent cards");
      assert.equal(claudeCard.getAttribute("aria-checked"), "false");

      await act(async () => {
        claudeCard.click();
      });
      assert.equal(claudeCard.getAttribute("aria-checked"), "true");
      await act(async () => document.querySelector<HTMLButtonElement>('[data-indicator-key="local"]')!.click());
      assert.ok(agentGroup.closest("[inert]"));
      await act(async () => document.querySelector<HTMLButtonElement>('[data-indicator-key="cloud"]')!.click());
      assert.equal(agentGroup.closest("[inert]"), null);
      assert.equal(claudeCard.getAttribute("aria-checked"), "true");

      await act(async () => {
        codexCard.click();
        antigravityCard.click();
      });
      assert.equal(codexCard.getAttribute("aria-checked"), "true");
      assert.equal(antigravityCard.getAttribute("aria-checked"), "true");

      await act(async () => {
        claudeCard.click();
        codexCard.click();
      });
      assert.equal(claudeCard.getAttribute("aria-checked"), "false");
      assert.equal(codexCard.getAttribute("aria-checked"), "false");

      await act(async () => {
        antigravityCard.click();
      });
      assert.equal(antigravityCard.getAttribute("aria-checked"), "false");
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("consumes ?action=install-local on both /computers and /workspaces in unified mode without dropping the dialog (M1)", async () => {
    for (const initialEntry of [
      "/workbench/computers?action=install-local",
      "/workbench/workspaces?action=install-local",
    ]) {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            h(
              MemoryRouter,
              { initialEntries: [initialEntry] },
              h(
                CreateWorkspaceDialogProvider,
                { controller: { open: () => {}, preload: () => {} } },
                h(
                  AssistantRoutingPreferenceDialogProvider,
                  {},
                  h(
                    Routes,
                    null,
                    h(Route, {
                      path: "/workbench/*",
                      element: h(UnifiedAgentWorkspacePage, {
                        management: stubServices.workbench.management,
                      }),
                    }),
                  ),
                ),
              ),
            ),
          );
        });
        const dialog = container.querySelector('[data-testid="install-agent-dialog-open"]');
        assert.ok(dialog, `Expected InstallAgentDialog open for ${initialEntry}`);
        assert.equal(dialog.getAttribute("data-local-expanded"), "true");
      } finally {
        await act(async () => root.unmount());
        container.remove();
      }
    }
  });

  it("derives mutually exclusive cross-path URLs and enforces single-drawer mutual exclusion (M2)", async () => {
    assert.equal(
      workbenchPath(
        resolveSyncedWorkbenchLocation({
          current: { surface: "workspaces" },
          focusedAgentKey: JSON.stringify(["computer-1", "codex"]),
          computerId: "computer-1",
          workspaceComputerId: "",
          workspaceTab: "status",
        }),
      ),
      "/computers?computer=computer-1&agent=codex",
    );

    assert.equal(
      workbenchPath(
        resolveSyncedWorkbenchLocation({
          current: { surface: "computers" },
          focusedAgentKey: "",
          computerId: "computer-1",
          workspaceComputerId: "computer-1",
          workspaceTab: "status",
        }),
      ),
      "/workspaces?computer=computer-1&tab=status",
    );

    assert.equal(
      workbenchPath(
        resolveSyncedWorkbenchLocation({
          current: { surface: "workspaces" },
          focusedAgentKey: "",
          computerId: "computer-1",
          workspaceComputerId: "",
          workspaceTab: "status",
        }),
      ),
      "/workspaces",
    );

    managementStore.focusedAgentKey = "";
    workspaceCatalogStore.view.computerId = "computer-1";
    workspaceCatalogStore.view.tab = "status";

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          h(
            MemoryRouter,
            { initialEntries: ["/workbench/workspaces?computer=computer-1&tab=status"] },
            h(
              CreateWorkspaceDialogProvider,
              { controller: { open: () => {}, preload: () => {} } },
              h(
                AssistantRoutingPreferenceDialogProvider,
                {},
                h(
                  Routes,
                  null,
                  h(Route, {
                    path: "/workbench/*",
                    element: h(UnifiedAgentWorkspacePage, {
                      management: stubServices.workbench.management,
                    }),
                  }),
                ),
              ),
            ),
          ),
        );
      });

      const agentCard = container.querySelector<HTMLElement>('[data-testid="unified-agent-card"]');
      assert.ok(agentCard);
      await act(async () => {
        agentCard.click();
      });
      assert.equal(workspaceCatalogStore.view.computerId, "");
      assert.equal(managementStore.focusedAgentKey, JSON.stringify(["computer-1", "codex"]));
      assert.ok(container.querySelector('[data-testid="agent-config-drawer-open"]'));

      await act(async () => {
        managementStore.focusedAgentKey = "";
        workspaceCatalogStore.view.computerId = "computer-1";
      });
      assert.equal(container.querySelector('[data-testid="agent-config-drawer-open"]'), null);
    } finally {
      managementStore.focusedAgentKey = "";
      workspaceCatalogStore.view.computerId = "";
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("ignores ?computer= on /computers so switching from doko never auto-opens the computer detail drawer", async () => {
    managementStore.focusedAgentKey = "";
    workspaceCatalogStore.view.computerId = "";
    workspaceCatalogStore.view.tab = "tasks";

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          h(
            MemoryRouter,
            { initialEntries: ["/computers?computer=computer-1"] },
            h(
              CreateWorkspaceDialogProvider,
              { controller: { open: () => {}, preload: () => {} } },
              h(
                AssistantRoutingPreferenceDialogProvider,
                {},
                h(
                  Routes,
                  null,
                  h(Route, {
                    path: "/*",
                    element: h(UnifiedAgentWorkspacePage, {
                      management: stubServices.workbench.management,
                    }),
                  }),
                ),
              ),
            ),
          ),
        );
      });

      assert.equal(workspaceCatalogStore.view.computerId, "");
      const unit = container.querySelector<HTMLElement>(
        '[data-testid="unified-computer-unit"][data-computer-id="computer-1"]',
      );
      assert.ok(unit);
      assert.equal(unit.getAttribute("data-focused"), null);
    } finally {
      managementStore.focusedAgentKey = "";
      workspaceCatalogStore.view.computerId = "";
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("reads the computer directory only once when mounting EnvironmentSurface in unified mode (S6)", async () => {
    directoryReadCalls = 0;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          h(
            MemoryRouter,
            { initialEntries: ["/workbench/computers"] },
            h(
              CreateWorkspaceDialogProvider,
              { controller: { open: () => {}, preload: () => {} } },
              h(
                AssistantRoutingPreferenceDialogProvider,
                {},
                h(
                  Routes,
                  null,
                  h(Route, {
                    path: "/workbench/*",
                    element: h(EnvironmentSurface, {
                      surface: "unified",
                      management: stubServices.workbench.management,
                    }),
                  }),
                ),
              ),
            ),
          ),
        );
      });
      assert.equal(
        directoryReadCalls,
        1,
        "WorkspacesPage should be the single directory reader in unified mode",
      );
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("shows the bottom '+ Add computer' card only in the 0-computer empty starter state (S7)", async () => {
    const originalWorkspaces = [...workspaceCatalogStore.directory.computers];
    const renderAndReadAddCard = async () => {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            h(
              MemoryRouter,
              { initialEntries: ["/workbench/computers"] },
              h(
                CreateWorkspaceDialogProvider,
                { controller: { open: () => {}, preload: () => {} } },
                h(
                  AssistantRoutingPreferenceDialogProvider,
                  {},
                  h(
                    Routes,
                    null,
                    h(Route, {
                      path: "/workbench/*",
                      element: h(UnifiedAgentWorkspacePage, {
                        management: stubServices.workbench.management,
                      }),
                    }),
                  ),
                ),
              ),
            ),
          );
        });
        return {
          emptyText: container.querySelector('[data-testid="unified-computers-empty"]')?.textContent ?? null,
          hasHeaderAddButton: Boolean(container.querySelector('[data-testid="unified-add-computer-button"]')),
        };
      } finally {
        await act(async () => root.unmount());
        container.remove();
      }
    };

    try {
      workspaceCatalogStore.directory.phase = "ready";
      workspaceCatalogStore.directory.error = "";
      workspaceCatalogStore.directory.computers = [originalWorkspaces[0]!];
      const oneWorkspace = await renderAndReadAddCard();
      assert.equal(oneWorkspace.emptyText, null);
      assert.equal(oneWorkspace.hasHeaderAddButton, true);

      workspaceCatalogStore.directory.computers = [originalWorkspaces[0]!];
      workspaceCatalogStore.directory.error = "network error";
      const oneWorkspaceError = await renderAndReadAddCard();
      assert.equal(oneWorkspaceError.emptyText, null);
      assert.equal(oneWorkspaceError.hasHeaderAddButton, true);

      workspaceCatalogStore.directory.error = "";
      workspaceCatalogStore.directory.computers = [
        originalWorkspaces[0]!,
        { ...originalWorkspaces[0]!, computerId: "ws-2", name: "MacBook Pro", kind: "local" },
      ];
      const twoWorkspaces = await renderAndReadAddCard();
      assert.equal(twoWorkspaces.emptyText, null);
      assert.equal(twoWorkspaces.hasHeaderAddButton, true);

      // Brand-new account with 0 computers -> show single empty box without title and hide duplicate header add button
      workspaceCatalogStore.directory.computers = [];
      const emptyState = await renderAndReadAddCard();
      assert.equal(emptyState.hasHeaderAddButton, false);
      assert.ok(emptyState.emptyText?.includes(zhCNAgent.unifiedPage.emptyComputersDescription));
      assert.ok(!emptyState.emptyText?.includes(zhCNAgent.unifiedPage.emptyComputersTitle));
      assert.ok(emptyState.emptyText?.includes(zhCNAgent.unifiedPage.addComputerAction));

      // Directory error with 0 computers -> omit empty box so error alert stands alone, keep header add button
      workspaceCatalogStore.directory.error = "network error";
      const emptyError = await renderAndReadAddCard();
      assert.equal(emptyError.emptyText, null);
      assert.equal(emptyError.hasHeaderAddButton, true);
    } finally {
      workspaceCatalogStore.directory.phase = "ready";
      workspaceCatalogStore.directory.error = "";
      workspaceCatalogStore.directory.computers = originalWorkspaces;
    }
  });

  it("targets preferredComputerId when installing inside a specific computer, renders listed computer units, and renders a single empty box when empty", async () => {
    const computers = [
      { computerId: "computer-1", kind: "cloud", status: "ready" },
      { computerId: "computer-2", kind: "cloud", status: "paused" },
    ];
    const agentsByComputer = {
      "computer-1": {
        codex: { management: { state: "installed" }, operation: { phase: "idle" }, action: null },
      },
      "computer-2": {},
    };

    // Preferred computer-2 is selected ahead of online computer-1 when available
    const preferredRoute = resolveCloudInstallRoute("claude-code", computers as never, agentsByComputer as never, "computer-2");
    assert.equal(preferredRoute.kind, "install_direct");
    if (preferredRoute.kind === "install_direct") {
      assert.equal(preferredRoute.computer.computerId, "computer-2");
    }

    // Falls back to computer-2 when preferred computer-1 already has codex installed
    const fallbackRoute = resolveCloudInstallRoute("codex", computers as never, agentsByComputer as never, "computer-1");
    assert.equal(fallbackRoute.kind, "install_direct");
    if (fallbackRoute.kind === "install_direct") {
      assert.equal(fallbackRoute.computer.computerId, "computer-2");
    }

    const origWorkspaces = [...workspaceCatalogStore.directory.computers];
    const openedModes: string[] = [];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      // A listed Cloud Computer renders its nested Agents
      await act(async () => {
        root.render(
          h(
            MemoryRouter,
            { initialEntries: ["/workbench/computers"] },
            h(
              CreateWorkspaceDialogProvider,
              { controller: { open: (mode) => openedModes.push(mode), preload: () => {} } },
              h(
                AssistantRoutingPreferenceDialogProvider,
                {},
                h(
                  Routes,
                  null,
                  h(Route, {
                    path: "/workbench/*",
                    element: h(UnifiedAgentWorkspacePage, {
                      management: stubServices.workbench.management,
                    }),
                  }),
                ),
              ),
            ),
          ),
        );
      });
      assert.ok(container.querySelector('[data-testid="unified-computer-unit"][data-computer-id="computer-1"]'));
      assert.ok(container.querySelector('[data-testid="unified-computer-agents-computer-1"]'));
      await act(async () => {
        workspaceCatalogStore.directory.computers = [
          ...origWorkspaces,
          { ...origWorkspaces[0]!, computerId: "computer-2", name: "云电脑 2" },
        ];
      });
      const emptyComputer = container.querySelector('[data-testid="unified-computer-unit"][data-computer-id="computer-2"]');
      assert.ok(emptyComputer);
      assert.ok(emptyComputer.querySelector('[data-testid="unified-empty-agents-computer-2"]'));
      const emptyHostInstall = emptyComputer.querySelector<HTMLButtonElement>(
        '[data-testid="unified-computer-install-agent-computer-2"]',
      );
      assert.ok(emptyHostInstall?.classList.contains("dokod-agent-install-card"));
      assert.equal(emptyHostInstall?.textContent?.trim(), "安装 Agent");

      // Brand-new account (0 computers) renders a single dashed empty box with Add Computer button (no dual starter cards)
      await act(async () => {
        workspaceCatalogStore.directory.computers = [];
      });
      assert.equal(container.querySelector('[data-testid="install-agent-flat-card"]'), null);
      assert.equal(container.querySelector('[data-testid="unified-add-computer-card"]'), null);
      assert.equal(container.querySelector('[data-testid="unified-add-computer-button"]'), null);
      const emptyBox = container.querySelector('[data-testid="unified-computers-empty"]');
      assert.ok(emptyBox);
      assert.equal(emptyBox.querySelector('[data-slot="empty-media"]'), null);
      assert.ok(emptyBox.textContent?.includes(zhCNAgent.unifiedPage.emptyComputersDescription));
      assert.ok(!emptyBox.textContent?.includes(zhCNAgent.unifiedPage.emptyComputersTitle));
      const emptyAddBtn = emptyBox.querySelector<HTMLButtonElement>(
        '[data-testid="unified-empty-add-computer-button"]',
      );
      const emptyDesc = emptyBox.querySelector('[data-slot="empty-description"]');
      assert.ok(emptyAddBtn);
      assert.ok(emptyDesc);
      assert.ok(
        Boolean(emptyAddBtn.compareDocumentPosition(emptyDesc) & Node.DOCUMENT_POSITION_FOLLOWING),
        "Add computer button should appear above the empty description",
      );
      await act(async () => { emptyAddBtn.click(); });
      assert.deepEqual(openedModes, ["cloud"]);
    } finally {
      workspaceCatalogStore.directory.computers = origWorkspaces;
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("highlights disk pressure (warning/critical even on sleeping snapshots) and offline/failed status alerts on WorkspaceCard", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          h(
            "div",
            null,
            h(WorkspaceCard, {
              workspace: {
                computerId: "ws-high-disk",
                name: "云电脑 1",
                kind: "cloud",
                status: "paused",
                createdAt: "2026-01-01T00:00:00Z",
              },
              displayName: "云电脑 1",
              selected: false,
              deleteDisabled: false,
              onOpen: () => {},
              metrics: {
                available: true,
                stale: true,
                observationOrigin: "snapshot",
                observation: {
                  cpuUsedPct: 4,
                  memoryUsed: 2 * 1024 ** 3,
                  memoryTotal: 8 * 1024 ** 3,
                  diskUsed: 99 * 1024 ** 3,
                  diskAvail: 1 * 1024 ** 3,
                  diskTotal: 100 * 1024 ** 3,
                  sampledAt: 1000,
                },
              },
            }),
            h(WorkspaceCard, {
              workspace: {
                computerId: "ws-offline-mac",
                name: "我的 Mac",
                kind: "local",
                status: "offline",
                createdAt: "2026-01-02T00:00:00Z",
              },
              displayName: "我的 Mac",
              selected: false,
              deleteDisabled: false,
              onOpen: () => {},
            }),
            h(WorkspaceCard, {
              workspace: {
                computerId: "ws-failed-cloud",
                name: "云电脑 2",
                kind: "cloud",
                status: "failed",
                failureCode: "WORKSPACE_REGION_NO_CAPACITY",
                createdAt: "2026-01-03T00:00:00Z",
              },
              displayName: "云电脑 2",
              selected: false,
              deleteDisabled: false,
              onOpen: () => {},
            }),
          ),
        );
      });

      const cards = [...container.querySelectorAll<HTMLElement>("article.dokod-ws-card")];
      assert.equal(cards.length, 3);

      // 1. Paused cloud computer with critical snapshot disk (1 GiB avail <= 1.5 GiB) still raises danger alert
      const highDiskCard = cards[0]!;
      assert.equal(highDiskCard.getAttribute("data-alert"), "danger");
      const disk = highDiskCard.querySelector<HTMLElement>('.dokod-ws-inline-metric[data-metric="disk"]');
      assert.ok(disk);
      assert.equal(disk.getAttribute("data-alert"), "danger");
      assert.ok(disk.textContent?.includes("99%"));

      const badgeTone = (card: HTMLElement) =>
        card.querySelector('[data-slot="workspace-status-badge"]')?.getAttribute("data-tone");

      // 2. Offline local Mac shows warning alert border and an offline corner badge
      const offlineCard = cards[1]!;
      assert.equal(offlineCard.getAttribute("data-alert"), "warn");
      assert.equal(badgeTone(offlineCard), "offline");

      // 3. Failed cloud computer shows danger alert border and a red corner badge
      const failedCard = cards[2]!;
      assert.equal(failedCard.getAttribute("data-alert"), "danger");
      assert.equal(badgeTone(failedCard), "red");

      // 4. Compact bar omits duplicate running equalizer corner badge when active task pill is shown,
      // keeps corner badges for idle running and paused states, and follows unified diskPressure thresholds.
      await act(async () => {
        root.render(
          h(
            "div",
            null,
            h(WorkspaceCard, {
              workspace: {
                computerId: "ws-compact-busy",
                name: "我的云电脑1",
                kind: "cloud",
                status: "ready",
                createdAt: "2026-01-01T00:00:00Z",
              },
              displayName: "我的云电脑1",
              metrics: {
                available: true,
                stale: false,
                observation: {
                  diskUsed: 91.5 * 1024 ** 3,
                  diskTotal: 100 * 1024 ** 3,
                },
              },
              runningThreadCount: 4,
              selected: false,
              deleteDisabled: false,
              onOpen: () => {},
            }),
            h(WorkspaceCard, {
              workspace: {
                computerId: "ws-compact-paused",
                name: "我的云电脑2",
                kind: "cloud",
                status: "paused",
                createdAt: "2026-01-02T00:00:00Z",
              },
              displayName: "我的云电脑2",
              metrics: {
                available: true,
                stale: true,
                observation: {
                  cpuUsedPct: 99,
                  diskUsed: 97.5 * 1024 ** 3,
                  diskAvail: 2.5 * 1024 ** 3,
                  diskTotal: 100 * 1024 ** 3,
                },
              },
              runningThreadCount: 0,
              selected: false,
              deleteDisabled: false,
              onOpen: () => {},
            }),
          ),
        );
      });
      const compactCards = [...container.querySelectorAll<HTMLElement>('article.dokod-ws-card[data-compact-bar="true"]')];
      assert.equal(compactCards.length, 2);
      assert.ok(compactCards[0]!.querySelector(".dokod-ws-task-link"), "Expected active task pill on busy ready computer");
      assert.ok(
        compactCards[0]!.querySelector('.dokod-ws-avatar [data-slot="workspace-status-badge"] .dokod-ws-running-eq'),
        "Running bars sit on the corner of the computer avatar",
      );
      assert.equal(
        compactCards[0]!.querySelector(".dokod-ws-task-link .dokod-ws-running-eq"),
        null,
        "Active task pill keeps only its text",
      );
      // 91.5 GiB / 100 GiB (8.5 GiB free > 3 GiB warn threshold) stays normal under the unified contract
      assert.equal(compactCards[0]!.getAttribute("data-alert"), null);
      assert.equal(compactCards[0]!.querySelector('[data-metric="disk"]')?.getAttribute("data-alert"), null);
      assert.equal(compactCards[1]!.querySelector('[data-metric="disk"]')?.getAttribute("data-alert"), "warn");
      assert.equal(compactCards[1]!.querySelector('[data-metric="cpu"]')?.getAttribute("data-alert"), null);
      assert.ok(
        compactCards[1]!.querySelector('.dokod-ws-avatar [data-slot="workspace-status-badge"][data-tone="sleep"]'),
        "Paused computer keeps its sleep corner badge on the avatar",
      );
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("keeps all 12 real locale objects complete with exact placeholders and zero middle dots (S8)", async () => {
    const extractPlaceholders = (text: string): string[] =>
      [...new Set([...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!))].sort();

    const localeSpecs = [
      { code: "de", prefix: "de" },
      { code: "en", prefix: "en" },
      { code: "es", prefix: "es" },
      { code: "fr", prefix: "fr" },
      { code: "it", prefix: "it" },
      { code: "ja", prefix: "ja" },
      { code: "ko", prefix: "ko" },
      { code: "pt-BR", prefix: "ptBR" },
      { code: "ru", prefix: "ru" },
      { code: "tr", prefix: "tr" },
      { code: "zh-CN", prefix: "zhCN" },
      { code: "zh-TW", prefix: "zhTW" },
    ] as const;

    const assertStringValue = (
      dict: Record<string, unknown>,
      path: string,
      localeCode: string,
      expectedPlaceholders: readonly string[] = [],
    ) => {
      const value = lookupTranslation(dict, path);
      assert.equal(typeof value, "string", `${localeCode}: missing string at ${path}`);
      assert.ok(value!.trim().length > 0, `${localeCode}: empty string at ${path}`);
      assert.equal(
        value!.includes("\u00B7"),
        false,
        `${localeCode}: forbidden middle dot in ${path}`,
      );
      assert.deepEqual(
        extractPlaceholders(value!),
        [...expectedPlaceholders].sort(),
        `${localeCode}: placeholder mismatch at ${path}`,
      );
    };

    for (const { code, prefix } of localeSpecs) {
      const settingsMod = (await import(
        `../../../i18n/locales/${code}.settings.ts`
      )) as Record<string, Record<string, unknown>>;
      const agentMod = (await import(
        `../../../i18n/locales/${code}.agent.ts`
      )) as Record<string, Record<string, unknown>>;
      const workspacesMod = (await import(
        `../../../i18n/locales/${code}.workspaces.ts`
      )) as Record<string, Record<string, unknown>>;

      const agentDict = agentMod[`${prefix}Agent`];
      const workspacesDict = workspacesMod[`${prefix}Workspaces`];
      assert.ok(agentDict, `Missing export ${prefix}Agent`);
      assert.ok(workspacesDict, `Missing export ${prefix}Workspaces`);

      assertStringValue(agentDict, "navigation.labels.unifiedAgentComputers", code);
      assertStringValue(agentDict, "unifiedPage.addComputerAction", code);
      assertStringValue(agentDict, "unifiedPage.computersSectionTitle", code);
      assertStringValue(agentDict, "unifiedPage.hostedAgentsLabel", code);
      for (const key of ["sharedAgentsAll_one", "sharedAgentsAll_other", "sharedAgentsOnline_one", "sharedAgentsOnline_other"]) {
        assertStringValue(agentDict, `unifiedPage.${key}`, code, ["count"]);
      }
      assertStringValue(agentDict, "unifiedPage.sharedAgentsInstalledOn", code, ["computer"]);
      assertStringValue(agentDict, "unifiedPage.sharedAgentsNote", code);
      for (const key of [
        "connectMacTitle", "connectMacTitleWithAgents", "connectMacBody", "connectMacBodyWithAgents",
        "addCloudTitle", "addCloudTitleWithAgents", "addCloudBody", "addCloudBodyWithAgents",
        "installOnMacAction", "installHereAction",
      ]) {
        assertStringValue(agentDict, `unifiedPage.${key}`, code);
      }
      assertStringValue(agentDict, "unifiedPage.emptyComputersDescription", code);
    }
  });

  it("renders compactBar inline load metrics directly without rolling animation and shows empty tracks when no sample is available", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    const workspace = {
      computerId: "ws-direct-metrics",
      name: "云电脑 1",
      kind: "cloud",
      status: "ready",
      cpuCount: 4,
      memoryMib: 8192,
      diskMib: 51200,
      createdAt: "2026-01-01T00:00:00Z",
    };

    try {
      // Initial render: values and track widths appear immediately without RollingNumber
      await act(async () => {
        root.render(
          h(WorkspaceCard, {
            workspace,
            displayName: "云电脑 1",
            selected: false,
            deleteDisabled: false,
            onOpen: () => {},
            metrics: {
              available: true,
              stale: false,
              observation: {
                cpuUsedPct: 4,
                memoryUsed: 2 * 1024 ** 3,
                memoryTotal: 8 * 1024 ** 3,
                diskUsed: 19.5 * 1024 ** 3,
                diskTotal: 50 * 1024 ** 3,
                sampledAt: 1_000,
              },
            },
          }),
        );
      });

      const readInlineMetrics = () => {
        const metricsEl = container.querySelector(".dokod-ws-inline-metrics");
        assert.ok(metricsEl, "Expected compact bar inline metrics");
        assert.equal(
          metricsEl.querySelector('[data-slot="rolling-number"]'),
          null,
          "Compact bar load metrics must not wrap values in RollingNumber",
        );
        assert.equal(
          metricsEl.querySelector(".dokod-rolling-number-digit"),
          null,
          "Compact bar load metrics must not render rolling digit animation spans",
        );
        return (["cpu", "mem", "disk"] as const).map((id) => {
          const item = metricsEl.querySelector<HTMLElement>(`.dokod-ws-inline-metric[data-metric="${id}"]`);
          assert.ok(item, `Expected metric ${id}`);
          const value = item.querySelector(".dokod-ws-inline-metric__val")?.textContent?.trim();
          const bar = item.querySelector<HTMLElement>(".dokod-ws-inline-metric__track > i");
          return { id, value, width: bar?.style.width ?? "" };
        });
      };

      assert.deepEqual(readInlineMetrics(), [
        { id: "cpu", value: "4%", width: "4%" },
        { id: "mem", value: "25%", width: "25%" },
        { id: "disk", value: "39%", width: "39%" },
      ]);

      // Subsequent metrics refresh: values and bar widths switch directly with zero rolling nodes
      await act(async () => {
        root.render(
          h(WorkspaceCard, {
            workspace,
            displayName: "云电脑 1",
            selected: false,
            deleteDisabled: false,
            onOpen: () => {},
            metrics: {
              available: true,
              stale: false,
              observation: {
                cpuUsedPct: 26.6,
                memoryUsed: 6.6 * 1024 ** 3,
                memoryTotal: 8 * 1024 ** 3,
                diskUsed: 42.5 * 1024 ** 3,
                diskTotal: 50 * 1024 ** 3,
                sampledAt: 2_000,
              },
            },
          }),
        );
      });

      assert.deepEqual(readInlineMetrics(), [
        { id: "cpu", value: "26.6%", width: "27%" },
        { id: "mem", value: "82.5%", width: "83%" },
        { id: "disk", value: "85%", width: "85%" },
      ]);

      // Missing sample renders empty metric tracks without fake percentages
      await act(async () => {
        root.render(
          h(WorkspaceCard, {
            workspace,
            displayName: "云电脑 1",
            selected: false,
            deleteDisabled: false,
            onOpen: () => {},
            metrics: { available: false, reason: "no_sample" },
          }),
        );
      });
      assert.equal(container.querySelectorAll(".dokod-ws-inline-metric__val").length, 0);
      assert.equal(container.querySelectorAll('.dokod-ws-inline-metric__track[data-empty="true"]').length, 3);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});
