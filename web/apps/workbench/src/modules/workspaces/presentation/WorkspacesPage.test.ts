import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { proxy } from "valtio/vanilla";
import { zhCNWorkspaces } from "../../../i18n/locales/zh-CN.workspaces.ts";

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><body><main></main></body>", {
  url: "https://example.test/workbench/workspaces",
  pretendToBeVisual: true,
});
const { window } = dom;
for (const key of [
  "window",
  "document",
  "navigator",
  "Node",
  "HTMLElement",
  "HTMLButtonElement",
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

const stubServices = {
  accountCredits: { store: proxy({ machineMinutes: null as { plan: string; exhausted: boolean; limits?: { maxRetained: number } } | null }) },
  computerDirectory: {
    store: proxy({
      directory: {
        phase: "ready",
        computers: [
          {
            computerId: "ws-1",
            name: "默认工作区",
            kind: "cloud",
            status: "ready",
            createdAt: "2026-01-01T00:00:00Z",
          },
        ] as Record<string, unknown>[],
        error: "",
        refreshing: false,
        synced: true,
        pendingSuspension: undefined as { computerIds: string[]; suspendAt: string; earliestDeleteAt: string } | undefined,
        removed: [] as Record<string, unknown>[],
      },
      listed: { revision: 1, metrics: {} },
      activity: {
        creating: false,
        createError: "",
        deletingId: "",
        deleteError: "",
        renameTargetId: "",
        renameError: "",
      },
    }),
    load: () => Promise.resolve(),
    refresh: () => Promise.resolve(),
    find: () => undefined,
    prepareRename: () => {},
    rename: () => Promise.resolve(true),
    prepareRemove: () => {},
    remove: () => Promise.resolve(true),
  },
  workspaceCatalog: {
    store: proxy({
      view: { computerId: "", tab: "tasks" },
      detail: {
        computerId: "",
        tasks: { phase: "ready", error: "", olderError: "", refreshing: false, cursor: "", items: [] },
        metrics: { phase: "ready", refreshing: false },
        usage: { phase: "ready", refreshing: false },
      },
      files: { computerId: "", path: "", phase: "idle", waking: false },
      terminal: { computerId: "", phase: "idle" },
      activity: {
        diskResize: { computerId: "", pendingMib: 0 },
      },
      cardMetrics: {},
      cardMetricsRefreshing: {} as Record<string, true | undefined>,
      cardMetricsHistory: {},
      diskResizes: {},
    }),
    select: () => {},
    inspect: () => {},
    showTab: () => {},
    wakeFiles: async (_id: string) => {},
    refreshCardMetrics: async (_id: string): Promise<"updated" | undefined> => undefined,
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
      store: proxy({ sections: { active: { loaded: true, ids: [] as string[] } } }),
      activate: () => {},
    },
    view: {
      store: proxy({ showRouterThreads: false, workspaceOrder: [] }),
      setWorkspaceOrder: (_ids: string[]) => {},
    },
    management: {
      store: proxy({
        directory: { catalog: [] },
        agentsByComputer: {},
      }),
    },
    closeTaskDrawer: () => {},
    navigate: () => {},
  },
  computers: {
    store: proxy({
      pendingComputer: null as null | {
        name: string;
        agentKeys: string[];
        existingComputerIds: string[];
        cardKey: string;
      },
      createError: "",
    }),
  },
  routerMigration: {
    candidatesForComputerDeletion: () => [],
    inspectComputerOwnership: () => Promise.resolve({ status: "unaffected" }),
  },
  workRegion: {
    store: proxy({ status: "ready", workRegion: "us", workRegions: ["us"] }),
    load: () => Promise.resolve(),
  },
};

(globalThis as unknown as Record<string, unknown>).__workspacesPageTestServices =
  stubServices;

const i18nFixture = `
  export const getDokodLocale = () => "zh-CN";
  export const formatLocaleDateTime = (v) => String(v ?? "");
  export const formatLocaleNumber = (v) => String(v);
  export const t = (key, values) => {
    if (key === "common.actions.cancel") {
      return "取消";
    }
    if (key.startsWith("workspaces.metrics.")) {
      const metrics = ${JSON.stringify(zhCNWorkspaces.metrics)};
      return (metrics[key.split(".").at(-1)] ?? key)
        .replace("{{size}}", values?.size ?? "")
        .replace("{{count}}", String(values?.count ?? ""));
    }
    if (key.startsWith("workspaces.card.")) {
      const cardDict = ${JSON.stringify(zhCNWorkspaces.card)};
      const subKey = key.slice("workspaces.card.".length);
      const translation =
        cardDict[subKey] ??
        (typeof values?.count === "number"
          ? cardDict[values.count === 1 ? subKey + "_one" : subKey + "_other"]
          : undefined);
      if (translation) {
        return translation
          .replace("{{name}}", values?.name ?? "")
          .replace("{{count}}", String(values?.count ?? ""));
      }
    }
    return key;
  };
  export const useDokodI18n = () => ({ t, locale: "zh-CN" });
`;

const fixtures: Record<string, string> = {
  "../../../i18n": i18nFixture,
  "../i18n": i18nFixture,
  "@dokod/infra/di": `
    export const createDecorator = (id) => id;
    export const useService = (id) => {
      const s = globalThis.__workspacesPageTestServices;
      if (id === "workspace-catalog") return s.workspaceCatalog;
      if (id === "dokod-computer-directory") return s.computerDirectory;
      if (id === "dokod-account-credits") return s.accountCredits;
      if (id === "workspace-live-threads") return s.liveThreads;
      if (id === "companion-sidebar") return s.sidebar;
      if (id === "agent-workbench") return s.workbench;
      if (id === "router-migration") return s.routerMigration;
      if (id === "work-region") return s.workRegion;
      if (id === "dokod-computers") return s.computers;
      throw new Error("Unexpected service: " + String(id));
    };
  `,
  "../contract": `
    export const IWorkspaceCatalog = "workspace-catalog";
    export const IWorkspaceLiveThreads = "workspace-live-threads";
    export const isThreadWorking = (thread) => Boolean(thread?.working);
    export const selectWorkingThreads = (threadsById, active) =>
      (active.loaded ? active.ids.flatMap((id) => threadsById[id] ?? []) : Object.values(threadsById))
        .filter(isThreadWorking);
  `,
  "../../agent/contract": `
    export const IAgentWorkbench = "agent-workbench";
    export const isWorkThreadVisible = () => true;
    export const threadLabel = (thread) => thread?.title || thread?.agentKey || "";
  `,
  "../../companion-sidebar/contract": `export const ICompanionSidebar = "companion-sidebar";`,
  "../../computers/contract": `
    export const IComputers = "dokod-computers";
    export const computerTitle = (computer) => computer.name || "Computer 1";
  `,
  "../../assistant/contract": `export const IRouterMigrationService = "router-migration";`,
  "../../assistant/presentation": `
    export const RouterMigrationSection = () => null;
    export const routerMigrationCandidateKey = (c) => c.computerId + ":" + c.agentKey;
  `,
  "../../work-region/contract": `export const IWorkRegion = "work-region";`,
  "../../work-region/presentation": `export const WorkRegionLabel = () => null;`,
  "../../../shared/useSurfaceBootReady": `export const useSurfaceBootReady = () => {};`,
  "../../../shared/QuickTooltip": `
    export const QuickTooltip = ({ label, children }) =>
      label ? <span data-tooltip={label}>{children}</span> : children;
  `,
  "../../../shared/LoadingSkeleton": `export const PanelLoadingSkeleton = () => null;`,
  "../../../shared/ResizableDrawerHandle": `
    export const ResizableDrawerHandle = () => null;
    export const useResizableDrawerWidth = () => ({ width: 640, dragging: false, handleProps: {} });
  `,
  "../../../shared/useSlidingIndicator": `
    export const useSlidingIndicator = () => ({ containerRef: { current: null }, style: null, animated: false });
  `,
  "../../../shared/workspaceSpotlight": `
    import { proxy } from "valtio/vanilla";
    export const workspaceSpotlightStore = proxy({ computerId: "", nonce: 0, openDrawer: false });
    export const clearWorkspaceSpotlight = () => {};
  `,
  "../../../shared/SortableRail": `
    export const preferenceOrder = (items) => items;
    export const SortableGrid = ({ items, renderItem, className, label, footer, gridRef, onChange }) => (
      <div ref={gridRef} role="list" aria-label={label} className={className}>
        {items.map((item, idx) => (
          <div key={idx} role="listitem">{renderItem(item, (c) => c)}</div>
        ))}
        <button data-reorder onClick={() => onChange([...items].reverse())}>Reverse</button>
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
  "@dokod/ui-system/components/sonner": `
    const record = (type, message) => {
      (globalThis.__workspacesToasts ??= []).push({ type, message });
    };
    export const toast = {
      success: (message) => record("success", message),
      info: (message) => record("info", message),
      error: (message) => record("error", message),
    };
  `,
  "./WorkspaceUsage": `export const WorkspaceUsage = () => null;`,
  "./DetailHeader": `
    export const DetailHeader = () => null;
    export const workspaceStatusDot = () => "neutral";
  `,
  "./WorkspaceExecution": `
    export const WorkspaceFileBrowser = () => null;
    export const WorkspaceTerminalPanel = () => null;
  `,
  "./WorkspaceStatus": `export const WorkspaceStatus = () => null;`,
  "./useCloudComputerCreate": `
    export const useCloudComputerCreate = () => ({
      createDisabled: false,
      prepare: () => {},
      create: () => true,
    });
  `,
};

const result = await esbuild.build({
  stdin: {
    contents: `
      export { WorkspacesPage } from "./WorkspacesPage";
      export { CreateWorkspaceDialogProvider } from "./createWorkspaceDialogContext";
    `,
    resolveDir: fileURLToPath(new URL(".", import.meta.url)),
  },
  write: false,
  bundle: true,
  platform: "node",
  format: "esm",
  jsx: "automatic",
  external: ["react", "react-dom", "react-router", "valtio", "valtio/vanilla", "@dokod/sdk"],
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
        }));
      },
    },
  ],
});

const entry = new URL("./test-workspaces-page.mjs", import.meta.url).href;
const hooks = registerHooks({
  resolve: (id, ctx, next) =>
    id === entry ? { url: entry, shortCircuit: true } : next(id, ctx),
  load: (url, ctx, next) =>
    url === entry
      ? { format: "module", source: result.outputFiles[0].text, shortCircuit: true }
      : next(url, ctx),
});
const { WorkspacesPage, CreateWorkspaceDialogProvider } = await import(entry);
hooks.deregister();

// The page draws the computers. The Agent panels come from the Agent page's controller.
const unifiedAgents = {
  topAlerts: null,
  hasAnyComputerOrPending: false,
  hasSharedAgents: false,
  renderComputerAgents: () => null,
  renderInstallAction: () => null,
  renderWorkspaceAgents: () => null,
  renderUnlistedComputerUnits: () => null,
};

describe("WorkspacesPage iPhone-style simplification & 12-locale copy", () => {
  after(() => {
    dom.window.close();
  });

  it("dismisses only the selected notice and shows a changed deletion deadline again", async () => {
    const directory = stubServices.computerDirectory.store.directory;
    const original = directory.computers;
    const container = document.createElement("div");
    const root = createRoot(container);
    const catalog = stubServices.workspaceCatalog;
    const wake = catalog.wakeFiles;
    const woken: string[] = [];
    catalog.wakeFiles = async id => { woken.push(id); };
    const show = async (hours: number) => {
      await act(async () => {
        directory.computers = [{
          ...original[0],
          scheduledDeletion: { reason: "idle", deleteAt: new Date(Date.now() + hours * 3600000).toISOString() },
        }];
        root.render(h(MemoryRouter, {}, h(WorkspacesPage, { unifiedAgents })));
      });
    };
    const idle = () => container.querySelector('[data-testid="computer-idle-notice-ws-1"]');
    const removed = () => container.querySelector('[data-testid="computer-removed-notice"]');
    try {
      directory.removed = [{ name: "Old", reason: "plan_limit", deletedAt: new Date().toISOString() }];
      await show(3);
      assert.ok(idle());
      const next = async (position: string) => {
        const button = [...container.querySelectorAll("button")].find(item => item.textContent === position);
        assert.ok(button);
        await act(async () => button.click());
      };
      assert.equal(removed(), null);
      await next("1/2");
      assert.ok(removed());
      assert.equal(idle(), null);
      await next("2/2");
      await act(async () => idle()!.querySelector<HTMLButtonElement>('button[aria-label="common.actions.close"]')!.click());
      assert.equal(idle(), null);
      assert.ok(removed());
      directory.pendingSuspension = {
        computerIds: ["ws-1"],
        suspendAt: new Date(Date.now() + 3600000).toISOString(),
        earliestDeleteAt: new Date(Date.now() + 15 * 86400000).toISOString(),
      };
      await show(6);
      assert.ok(idle());
      await next("1/3");
      const pending = container.querySelector('[data-testid="computer-pending-suspension"]');
      assert.ok(pending);
      await act(async () => pending.querySelector<HTMLButtonElement>('button[aria-label="common.actions.close"]')!.click());
      assert.equal(container.querySelector('[data-testid="computer-pending-suspension"]'), null);
      assert.deepEqual(woken, []);
      assert.ok(removed());
      await next("2/2");
      await act(async () => idle()!.querySelector<HTMLButtonElement>(".dokod-computer-notice__actions button")!.click());
      const credits = stubServices.accountCredits.store;
      credits.machineMinutes = { plan: "free", exhausted: true };
      await show(48);
      assert.match(idle()!.textContent!, /common.credits.freeExhausted/);
      assert.equal(idle()!.querySelectorAll(".dokod-computer-notice__actions button").length, 1);
      credits.machineMinutes = { plan: "lite", exhausted: false };
      await show(3);
      assert.doesNotMatch(idle()!.textContent!, /common.credits.freeExhausted/);

      assert.deepEqual(woken, ["ws-1"]);
    } finally {
      stubServices.accountCredits.store.machineMinutes = null;
      catalog.wakeFiles = wake;
      directory.pendingSuspension = undefined;
      await act(async () => root.unmount());
      directory.computers = original;
      directory.removed = [];
    }
  });

  it("offers the choice of kept computers only once every suspension is applied", async () => {
    const directory = stubServices.computerDirectory.store.directory;
    const original = directory.computers;
    const container = document.createElement("div");
    const root = createRoot(container);
    const deleteAt = new Date(Date.now() + 10 * 86400000).toISOString();
    const kept = (computerId: string) => ({ ...original[0], computerId, status: "paused" });
    const held = (computerId: string) => ({ ...kept(computerId), scheduledDeletion: { reason: "plan_limit", keepable: true, deleteAt } });
    const show = async (computers: Record<string, unknown>[]) => {
      await act(async () => {
        directory.computers = computers;
        root.render(h(MemoryRouter, {}, h(WorkspacesPage, { unifiedAgents })));
      });
      const notice = container.querySelector('[data-testid="computer-suspended-notice"]');
      assert.ok(notice);
      return notice.textContent!.includes("workspaces.retention.keepAction");
    };
    try {
      stubServices.accountCredits.store.machineMinutes = { plan: "free", exhausted: false, limits: { maxRetained: 1 } };
      assert.equal(await show([kept("a"), kept("b"), held("c")]), false);
      assert.equal(await show([kept("a"), held("b"), held("c")]), true);
    } finally {
      stubServices.accountCredits.store.machineMinutes = null;
      await act(async () => root.unmount());
      directory.computers = original;
    }
  });

  it("saves the new computer order after a reorder", async () => {
    const directory = stubServices.computerDirectory.store.directory;
    const original = directory.computers;
    const view = stubServices.workbench.view;
    const save = view.setWorkspaceOrder;
    const container = document.createElement("div");
    const root = createRoot(container);
    let saved: string[] = [];
    try {
      directory.computers = ["ws-a", "ws-b"].map((computerId) => ({
        ...original[0]!, computerId, name: computerId,
      }));
      view.setWorkspaceOrder = (order) => { saved = order; };
      await act(async () => {
        root.render(h(MemoryRouter, {}, h(WorkspacesPage, { unifiedAgents })));
      });
      await act(async () => { container.querySelector<HTMLButtonElement>("[data-reorder]")!.click(); });
      assert.deepEqual(saved, ["ws-b", "ws-a"]);
    } finally {
      await act(async () => root.unmount());
      directory.computers = original;
      view.setWorkspaceOrder = save;
    }
  });

  it("refreshes resource usage from the card menu and disables the item while it loads", async () => {
    const catalog = stubServices.workspaceCatalog;
    const originalRefresh = catalog.refreshCardMetrics;
    const requested: string[] = [];
    const { promise, resolve } = Promise.withResolvers<void>();
    const toasts = ((globalThis as unknown as { __workspacesToasts?: { type: string; message: string }[] })
      .__workspacesToasts = []);
    catalog.refreshCardMetrics = async (id) => {
      requested.push(id);
      catalog.store.cardMetricsRefreshing[id] = true;
      await promise;
      delete catalog.store.cardMetricsRefreshing[id];
      return "unchanged" as const;
    };

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(h(MemoryRouter, {}, h(WorkspacesPage, { unifiedAgents })));
      });
      const label = zhCNWorkspaces.card.moreActionsAria.replace("{{name}}", "默认工作区");
      const trigger = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
      assert.ok(trigger);
      const openMenu = () => act(async () => {
        trigger.focus();
        trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      await openMenu();
      const item = Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'))
        .find((entry) => entry.textContent === zhCNWorkspaces.card.refreshMetrics);
      assert.ok(item);
      assert.deepEqual(requested, []);
      await act(async () => { item.click(); });
      assert.deepEqual(requested, ["ws-1"]);
      assert.equal(trigger.getAttribute("aria-busy"), "true");
      assert.equal(trigger.getAttribute("aria-expanded"), "false");
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

      await openMenu();
      const pending = document.body.querySelector<HTMLElement>('[role="menuitem"][aria-disabled="true"]');
      assert.ok(pending, document.body.querySelector('[role="menu"]')?.outerHTML ?? "Expected an open menu");
      await act(async () => { pending.click(); });
      assert.deepEqual(requested, ["ws-1"]);
      await act(async () => { resolve(); });
      assert.equal(trigger.getAttribute("aria-busy"), null);
      assert.deepEqual(toasts, [
        { type: "success", message: zhCNWorkspaces.card.metricsRefreshed },
      ]);
    } finally {
      resolve();
      await act(async () => { root.unmount(); });
      catalog.refreshCardMetrics = originalRefresh;
      container.remove();
      delete (globalThis as unknown as { __workspacesToasts?: unknown }).__workspacesToasts;
    }
  });

  it("shows the resource reading time instead of the status tab name", async () => {
    const directory = stubServices.computerDirectory.store.directory;
    const original = directory.computers;
    const { cardMetrics } = stubServices.workspaceCatalog.store;
    const sampledAt = Date.parse("2026-06-01T03:04:05Z");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      directory.computers = [{
        ...original[0]!,
        cpuCount: 4,
        memoryMib: 8192,
        diskMib: 51200,
      }];
      cardMetrics["ws-1"] = {
        available: true,
        observation: {
          sampledAt,
          cpuUsedPct: 12,
          cpuCount: 4,
          memUsed: 1,
          memTotal: 2,
          diskUsed: 1,
          diskTotal: 2,
        },
      };
      await act(async () => {
        root.render(h(MemoryRouter, {}, h(WorkspacesPage, { unifiedAgents })));
      });
      const pill = container.querySelector(".dokod-ws-inline-metrics");
      assert.ok(pill);
      const tooltip = pill.closest("[data-tooltip]")?.getAttribute("data-tooltip");
      assert.equal(tooltip, `${zhCNWorkspaces.metrics.sampledAt} ${sampledAt}`);
      assert.equal(tooltip?.toLowerCase().includes("status"), false);

      await act(async () => {
        Reflect.deleteProperty(cardMetrics, "ws-1");
      });
      const bare = container.querySelector(".dokod-ws-inline-metrics");
      assert.ok(bare);
      assert.equal(bare.closest("[data-tooltip]"), null);
    } finally {
      await act(async () => { root.unmount(); });
      directory.computers = original;
      Reflect.deleteProperty(cardMetrics, "ws-1");
      container.remove();
    }
  });

  it("shows one disk dialog and distinguishes unknown, zero and active task counts", async () => {
    const { activity, cardMetrics } = stubServices.workspaceCatalog.store;
    const active = stubServices.workbench.taskProgress.store.sections.active;
    const initial = activity.diskResize;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      active.loaded = false;
      Object.assign(cardMetrics, { "ws-1": {
        available: true, observation: { diskUsed: 44 * 1024 ** 3, diskTotal: 50 * 1024 ** 3, sampledAt: Date.now() },
      } });
      activity.diskResize = {
        computerId: "ws-1", pendingMib: 0,
        terms: { diskMib: 51200, nextDiskMib: 61440, stepMib: 10240, maxDiskMib: 102400, resizable: true },
      };
      await act(async () => {
        root.render(h(MemoryRouter, {}, h(WorkspacesPage, { unifiedAgents })));
      });
      const dialog = document.body.querySelector('[role="dialog"]');
      assert.ok(dialog);
      assert.ok(dialog.textContent?.includes(zhCNWorkspaces.metrics.expandDiskUnknown));
      assert.ok(dialog.textContent?.includes("扩容至 80 GB"));
      const options = Array.from(dialog.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"));
      assert.deepEqual(options.map((item) => item.textContent), ["60 GB", "70 GB", "80 GB", "90 GB", "100 GB"]);
      await act(async () => { options[3]!.click(); active.loaded = true; });
      assert.ok(dialog.textContent?.includes("扩容至 90 GB"));
      assert.ok(dialog.textContent?.includes(zhCNWorkspaces.metrics.expandDiskDescription));
      await act(async () => {
        Object.assign(stubServices.workbench.store.threadsById, {
          "task-1": { workspaceComputerId: "ws-1", working: true },
          "task-2": { workspaceComputerId: "ws-1", working: false },
          "task-3": { workspaceComputerId: "ws-2", working: true },
        });
        active.ids = ["task-1", "task-2", "task-3"];
      });
      assert.ok(dialog.textContent?.includes("会重启并中断 1 个任务，扩容后不能缩小"));
      await act(async () => { activity.diskResize.pendingMib = 92160; });
      assert.equal(document.body.querySelector('[role="dialog"]'), null);
      assert.ok(container.textContent?.includes("正在扩容至 90 GB"));
    } finally {
      await act(async () => root.unmount());
      active.loaded = true;
      active.ids = [];
      stubServices.workbench.store.threadsById = {};
      activity.diskResize = initial;
      Reflect.deleteProperty(cardMetrics, "ws-1");
      container.remove();
    }
  });

  it("keeps the computer card menu actions in order", async () => {
    const directory = stubServices.computerDirectory.store.directory;
    const originalWorkspaces = directory.computers;
    const computers = [
      {
        computerId: "ws-computer",
        name: "Cloud Box",
        diskResizable: true,
        diskMib: 51200,
        kind: "cloud",
        status: "ready",
        expectedMenu: [
          zhCNWorkspaces.card.rename,
          zhCNWorkspaces.card.refreshMetrics,
          zhCNWorkspaces.card.expandDiskAction,
          zhCNWorkspaces.card.delete,
        ],
      },
      {
        computerId: "ws-sleeping",
        name: "Sleeping Cloud",
        diskResizable: true,
        diskMib: 102400,
        kind: "cloud",
        status: "paused",
        expectedMenu: [
          zhCNWorkspaces.card.rename,
          zhCNWorkspaces.card.refreshMetrics,
          zhCNWorkspaces.card.delete,
        ],
      },
      {
        computerId: "ws-local",
        name: "My Mac",
        kind: "local",
        status: "ready",
        expectedMenu: [
          zhCNWorkspaces.card.rename,
          zhCNWorkspaces.card.refreshMetrics,
          zhCNWorkspaces.card.delete,
        ],
      },
    ];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      directory.computers = computers.map(({ expectedMenu: _expected, ...computer }) => ({
        ...computer,
        createdAt: "2026-01-01T00:00:00Z",
      }));
      await act(async () => {
        root.render(h(MemoryRouter, {}, h(WorkspacesPage, { unifiedAgents })));
      });

      for (const { name, expectedMenu } of computers) {
        const label = zhCNWorkspaces.card.moreActionsAria.replace("{{name}}", name);
        const trigger = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
        assert.ok(trigger, `Expected a menu trigger for ${name}`);
        await act(async () => {
          trigger.focus();
          trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        });

        const menu = document.body.querySelector('[role="menu"]');
        assert.ok(menu, `Expected an open menu for ${name}`);
        const items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
        assert.deepEqual(items.map((item) => item.textContent?.trim()), expectedMenu, name);
        assert.equal(menu.querySelector('[role="separator"]')?.nextElementSibling, items.at(-1), name);
        assert.ok(items.every((item) => item.getAttribute("aria-disabled") !== "true"), name);

        await act(async () => {
          menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        assert.equal(trigger.getAttribute("aria-expanded"), "false");
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }
    } finally {
      await act(async () => root.unmount());
      container.remove();
      directory.computers = originalWorkspaces;
    }
  });

  it("keeps all 12 locales synchronized with computer card and empty-state labels", () => {
    const localesDir = fileURLToPath(new URL("../../../i18n/locales", import.meta.url));
    const files = readdirSync(localesDir);
    const agentFiles = files.filter((f) => f.endsWith(".agent.ts")).sort();
    const workspaceFiles = files.filter((f) => f.endsWith(".workspaces.ts")).sort();
    assert.equal(agentFiles.length, 12);
    assert.equal(workspaceFiles.length, 12);

    for (const file of workspaceFiles) {
      const content = readFileSync(`${localesDir}/${file}`, "utf8");
      for (const key of [
        "groupLocalEmptyHint",
        "refreshMetrics",
        "metricsRefreshed",
        "metricsRefreshFailed",
      ]) {
        assert.ok(content.includes(`${key}: "`), `Missing ${key} in ${file}`);
      }
      assert.equal(content.includes("·"), false, `Unexpected middle dot in ${file}`);
    }
  });

  it("delegates /workbench/workspaces?action=add-local to the global CreateWorkspaceDialogProvider", async () => {
    const openedModes: string[] = [];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          h(
            MemoryRouter,
            { initialEntries: ["/workbench/workspaces?action=add-local"] },
            h(
              CreateWorkspaceDialogProvider,
              {
                controller: {
                  open: (mode: string) => {
                    openedModes.push(mode);
                  },
                  preload: () => {},
                },
              },
              h(WorkspacesPage, { unifiedAgents }),
            ),
          ),
        );
      });

      assert.deepEqual(openedModes, ["local"]);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("suspends the workspace drawer while a task drawer is open and restores it when the task closes", async () => {
    const catalog = stubServices.workspaceCatalog;
    const workbench = stubServices.workbench;
    const liveThreads = stubServices.liveThreads;
    const originalSelect = catalog.select;
    const originalCloseTask = workbench.closeTaskDrawer;
    const selectedIds: string[] = [];
    let closedTaskCalls = 0;

    catalog.select = (id: string) => {
      selectedIds.push(id);
      catalog.store.view.computerId = id;
    };
    workbench.closeTaskDrawer = () => {
      closedTaskCalls += 1;
      workbench.store.taskDrawerThreadId = "";
    };

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    const drawerContent = () =>
      document.body.querySelector<HTMLElement>('[data-slot="drawer-content"].dokod-detail-drawer');

    try {
      await act(async () => {
        root.render(
          h(
            MemoryRouter,
            { initialEntries: ["/workbench/workspaces?computer=ws-1"] },
            h(WorkspacesPage, { unifiedAgents }),
          ),
        );
      });

      assert.equal(drawerContent()?.dataset.state, "open");
      selectedIds.length = 0;

      // Opening a Task from the workspace drawer suspends it visually without clearing selection.
      await act(async () => {
        workbench.store.taskDrawerThreadId = "task-1";
      });
      assert.equal(drawerContent()?.dataset.state, "closed");
      assert.equal(selectedIds.includes(""), false, "suspending must not clear service.select");
      assert.equal(catalog.store.view.computerId, "ws-1");

      // Opening a CompanionSidebar (e.g. subtask/preview) over the Task drawer keeps the workspace
      // drawer suspended through layered close until both overlays are dismissed.
      await act(async () => {
        stubServices.sidebar.store.open = true;
      });
      assert.equal(drawerContent()?.dataset.state, "closed");
      await act(async () => {
        stubServices.sidebar.store.open = false;
      });
      assert.equal(drawerContent()?.dataset.state, "closed");

      // Closing the Task drawer restores the workspace drawer automatically.
      await act(async () => {
        workbench.store.taskDrawerThreadId = "";
      });
      assert.equal(drawerContent()?.dataset.state, "open");

      // Clicking the same computer card while a Task drawer covers a suspended sidebar calls
      // sidebar.close() unconditionally before closeTaskDrawer() so the suspended sidebar cannot pop back.
      const order: string[] = [];
      const originalSidebarClose = stubServices.sidebar.close;
      stubServices.sidebar.close = () => {
        order.push("sidebar.close");
        stubServices.sidebar.store.open = false;
      };
      workbench.closeTaskDrawer = () => {
        order.push("workbench.closeTaskDrawer");
        closedTaskCalls += 1;
        workbench.store.taskDrawerThreadId = "";
      };
      try {
        await act(async () => {
          workbench.store.taskDrawerThreadId = "task-2";
          // Sidebar is suspended (store.open === false), simulating Task T2 covering a suspended sidebar.
          stubServices.sidebar.store.open = false;
        });
        assert.equal(drawerContent()?.dataset.state, "closed");
        const openCard = container.querySelector<HTMLElement>('[data-testid="unified-computer-unit"] article');
        assert.ok(openCard);
        await act(async () => {
          openCard.click();
        });
        assert.equal(closedTaskCalls, 1);
        assert.deepEqual(order.slice(0, 2), ["sidebar.close", "workbench.closeTaskDrawer"]);
        assert.equal(drawerContent()?.dataset.state, "open");
      } finally {
        stubServices.sidebar.close = originalSidebarClose;
      }

      // Deleting the computer while its drawer is suspended leaves no stale open drawer when the task closes.
      const originalComputers = stubServices.computerDirectory.store.directory.computers;
      await act(async () => {
        workbench.store.taskDrawerThreadId = "task-3";
      });
      assert.equal(drawerContent()?.dataset.state, "closed");
      await act(async () => {
        stubServices.computerDirectory.store.directory.computers = [];
        workbench.store.taskDrawerThreadId = "";
      });
      assert.notEqual(drawerContent()?.dataset.state, "open");
      stubServices.computerDirectory.store.directory.computers = originalComputers;

      // Re-open ws-1, then opening the Live Overview wall replaces (closes) the workspace drawer rather than suspending it.
      await act(async () => {
        catalog.store.view.computerId = "ws-1";
      });
      assert.equal(drawerContent()?.dataset.state, "open");
      await act(async () => {
        liveThreads.store.open = true;
      });
      await act(async () => {
        liveThreads.store.open = false;
      });
      assert.equal(catalog.store.view.computerId, "");
      assert.notEqual(drawerContent()?.dataset.state, "open");
    } finally {
      workbench.store.taskDrawerThreadId = "";
      liveThreads.store.open = false;
      catalog.store.view.computerId = "";
      catalog.select = originalSelect;
      workbench.closeTaskDrawer = originalCloseTask;
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});
