import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { after, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { proxy } from "valtio/vanilla";

import type { Computer, AgentRef } from "../../agent-management/contract.ts";
import type { WorkbenchLocation } from "../../agent/contract.ts";
import type { UnifiedComputerAgentsController } from "./ComputersPage.tsx";
import { deComputers } from "../../../i18n/locales/de.computers.ts";
import { enComputers } from "../../../i18n/locales/en.computers.ts";
import { esComputers } from "../../../i18n/locales/es.computers.ts";
import { frComputers } from "../../../i18n/locales/fr.computers.ts";
import { itComputers } from "../../../i18n/locales/it.computers.ts";
import { jaComputers } from "../../../i18n/locales/ja.computers.ts";
import { koComputers } from "../../../i18n/locales/ko.computers.ts";
import { ptBRComputers } from "../../../i18n/locales/pt-BR.computers.ts";
import { ruComputers } from "../../../i18n/locales/ru.computers.ts";
import { trComputers } from "../../../i18n/locales/tr.computers.ts";
import { zhCNComputers } from "../../../i18n/locales/zh-CN.computers.ts";
import { zhTWComputers } from "../../../i18n/locales/zh-TW.computers.ts";

function makeComputer(overrides: Partial<Computer> & { computerId: string }): Computer {
  return {
    kind: "cloud",
    status: "ready",
    ...overrides,
  } as Computer;
}

function makeAgentEntry(
  state: "installed" | "not_installed" | "installing",
  options?: {
    availabilityStatus?: "available" | "unavailable";
    account?: "signed_in" | "signed_out" | "unknown";
    sourceSummary?: readonly { kind: string; modelSourceId?: string }[];
    operation?: { phase: "idle" | "submitting"; kind: "" | "install" | "uninstall" };
  },
) {
  const availabilityStatus =
    options?.availabilityStatus ??
    (state === "installed" ? "available" : "unavailable");
  return {
    sourceSummary: options?.sourceSummary ?? [],
    management: {
      state,
      installedVersion: state === "installed" ? "1.0.0" : "",
      availableVersion: "1.0.0",
      account:
        options?.account ??
        (state === "installed" && availabilityStatus === "available"
          ? ("signed_in" as const)
          : ("signed_out" as const)),
    },
    availability: {
      status: availabilityStatus,
    },
    operation: options?.operation ?? { phase: "idle" as const, kind: "" as const },
    action: null,
    account: {
      status: "unknown" as const,
      accountLabel: "",
      plan: "",
      loginMethods: [],
      refreshing: false,
      error: "",
      mutationError: null,
      errorCode: "",
      unsupported: false,
      busy: "" as const,
      login: null,
      agentBusy: null,
      usageLimits: null,
      usageRefreshing: false,
      usageError: "",
    },
    sources: {
      sources: [],
      modelCatalogs: {},
      phase: "ready" as const,
      refreshing: false,
      busy: false,
      error: "",
    },
  };
}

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
  "HTMLFormElement",
  "HTMLInputElement",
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
window.matchMedia = (query: string) =>
  ({
    matches: query.includes("prefers-reduced-motion"),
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
window.HTMLElement.prototype.hasPointerCapture = () => false;
window.HTMLElement.prototype.setPointerCapture = () => {};
window.HTMLElement.prototype.releasePointerCapture = () => {};
window.open = () => null;
if (typeof globalThis.PointerEvent === "undefined") {
  Object.defineProperty(globalThis, "PointerEvent", {
    configurable: true,
    value: window.MouseEvent,
  });
}
(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement: h, Fragment } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter, useLocation, useNavigate } = await import("react-router");
const { useSnapshot } = await import("valtio");

const esbuild = createRequire(new URL("../../../../../package.json", import.meta.url))(
  "esbuild",
);

const createCalls: Array<{ agentKeys: string[]; name: string; openLoginAfterInstall?: boolean }> = [];
let activeManagement: ReturnType<typeof makeManagement>;
const loginCalls: AgentRef[] = [];
let finishCreate: ((created: boolean) => void) | undefined;
let holdCreate = false;
const installCalls: Array<{ computerId: string; agentKey: string }> = [];
let openedPrimaryRouterCalls = 0;
let preloadedPrimaryRouterCalls = 0;
let openedAssistantSettingsCalls = 0;
const navigatedSurfaces: string[] = [];
const toastSuccessCalls: string[] = [];

type PreferenceInput = {
  agentKey: string;
  modelSourceId: string;
  model: string;
  reasoningEffort: string;
  speed: string;
  note: string;
};

let prefRefreshCalls = 0;
let prefFailRefresh = false;
let prefRefreshHandler:
  | ((
      store: {
        preference: PreferenceInput & { resolved: null };
        loaded: boolean;
        loading: boolean;
        saving: boolean;
        error: string;
      },
      options?: { readonly silent?: boolean },
    ) => Promise<void>)
  | null = null;
let prefSaveCalls: PreferenceInput[] = [];
let prefSaveHandler: ((input: PreferenceInput) => Promise<boolean>) | null = null;
function createAgentPreferenceStub() {
  const store = proxy({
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
  });

  return {
    store,
    refresh: async (options?: { readonly silent?: boolean }) => {
      prefRefreshCalls += 1;
      if (prefRefreshHandler) {
        await prefRefreshHandler(store, options);
        return;
      }
      store.loading = true;
      if (!prefFailRefresh) {
        store.loaded = true;
      }
      store.loading = false;
    },
    save: async (input: PreferenceInput) => {
      prefSaveCalls.push({ ...input });
      if (prefSaveHandler) {
        return prefSaveHandler(input);
      }
      store.saving = true;
      store.error = "";
      store.preference = { ...store.preference, ...input };
      store.loaded = true;
      store.saving = false;
      return true;
    },
  };
}

const DEFAULT_WORKSPACES = [
  {
    computerId: "h-1",
    name: "云电脑 1",
    kind: "cloud",
    workRegion: "us",
    cpuCount: 4,
    memoryMib: 8192,
    diskMib: 20480,
  },
  {
    computerId: "h-2",
    name: "云电脑 2",
    kind: "cloud",
    workRegion: "eu",
    cpuCount: 4,
    memoryMib: 8192,
    diskMib: 20480,
  },
  {
    computerId: "h-local",
    name: "我的 Mac",
    kind: "local",
    workRegion: "",
    cpuCount: 0,
    memoryMib: 0,
    diskMib: 0,
  },
];

const stubServices = {
  accountCredits: {
    store: proxy({ result: { availableCredits: 420 }, error: "" }),
    observe: () => () => {},
    openCenter: () => {},
  },
  computers: {
    store: proxy({
      pendingComputer: null,
      createError: "",
      firstInstallLogin: null as AgentRef | null,
      firstInstallSignedIn: null as AgentRef | null,
      firstInstallResumeHome: 0,
    }),
    prepareCreate: () => {},
    select: () => {},
    installAgent: (ref: AgentRef) => {
      const firstInstall = accountAgentInstallation(
        stubServices.computerDirectory.store.directory.computers,
        activeManagement.store,
      ) === "empty";
      void activeManagement.agent(ref).install();
      return firstInstall;
    },
    clearPendingComputer: () => {},
    consumeFirstInstallLogin: () => {
      const target = stubServices.computers.store.firstInstallLogin;
      stubServices.computers.store.firstInstallLogin = null;
      return target;
    },
    cancelFirstInstallLogin: () => {},
    consumeFirstInstallSignedIn: () => {
      const target = stubServices.computers.store.firstInstallSignedIn;
      stubServices.computers.store.firstInstallSignedIn = null;
      return target;
    },
    createComputerWithAgents: (agentKeys: readonly string[], name: string, options?: { openLoginAfterInstall?: boolean }) => {
      createCalls.push({ agentKeys: [...agentKeys], name, openLoginAfterInstall: options?.openLoginAfterInstall });
      if (holdCreate) {
        return new Promise<boolean>((resolve) => { finishCreate = resolve; });
      }
      return Promise.resolve(true);
    },
  },
  agentPreference: createAgentPreferenceStub(),
  workbench: {
    account: { id: "acct-1" },
    store: proxy({}),
    view: {
      store: proxy({ agentOrder: [] as string[] }),
      setAgentOrder: () => {},
    },
    navigate: (surface: string) => {
      navigatedSurfaces.push(surface);
    },
  },
  computerDirectory: {
    store: proxy({
      directory: { phase: "ready", synced: true, refreshing: false, error: "", computers: [] as Computer[] },
      listed: { revision: 0, metrics: {} },
      activity: { creating: false, createError: "", deletingId: "", deleteError: "", renameTargetId: "", renameError: "" },
    }),
    find: (id: string) =>
      stubServices.computerDirectory.store.directory.computers.find((computer) => computer.computerId === id),
  },
  workspaceCatalog: {
    store: proxy({ cardMetrics: {} }),
    open: () => {},
    select: () => {},
  },
  settings: { setOpen: () => {} },
  workRegion: {
    store: proxy({ status: "ready", workRegion: "us", workRegions: ["us"] }),
    load: () => Promise.resolve(),
  },
  toastSuccessCalls,
};

(globalThis as unknown as Record<string, unknown>).__computersPageTestServices =
  stubServices;

const fixtures: Record<string, string> = {
  "@dokod/ui-system/components/sonner": `
    export const toast = {
      success: (msg) => {
        globalThis.__computersPageTestServices.toastSuccessCalls.push(String(msg));
      },
      message: () => {},
      error: () => {},
    };
  `,
  "../../../i18n": `
    export const getDokodLocale = () => "zh-CN";
    export const isI18nNamespaceLoaded = () => true;
    export const ensureI18nNamespaces = async () => {};
    export const t = (key, vars) => {
      if (key === "computers.computer.presence.starting") return "启动中";
      if (key === "computers.computer.newComputerDialog.agentSeparator") return "、";
      if (key === "computers.computer.installMenu.trigger") return "安装 Agent";
      if (key === "computers.computer.installMenu.continueTrigger") return "继续安装 Agent";
      if (key === "computers.computer.installDialog.title") return "安装 Agent";
      if (key === "computers.computer.installDialog.description") {
        return ${JSON.stringify(zhCNComputers.computer.installDialog.description)};
      }
      if (key === "computers.management.installation.status.installed") {
        return ${JSON.stringify(zhCNComputers.management.installation.status.installed)};
      }
      if (key === "computers.computer.installDialog.cloudTitle") return "云端 Agent";
      if (key === "computers.computer.installDialog.installAction") return "安装";
      if (key === "computers.computer.installDialog.installAnotherAction") return "安装第" + String(vars?.count ?? "") + "个";
      if (key === "computers.computer.installDialog.installing") return "安装中";
      if (key === "computers.computer.installDialog.allFullTitle") return "新建云电脑安装 " + String(vars?.agent ?? "");
      if (key === "computers.computer.installDialog.allFullDescription") return "现有云电脑均已安装 " + String(vars?.agent ?? "") + "，新建一台云电脑即可独立接入新账号。";
      if (key === "computers.computer.installDialog.allFullRegionHint") return "将托管于 {{region}}（账号登录与网络出口所在地域）";
      if (key === "computers.computer.installDialog.allFullConfirm") return "新建云电脑";
      if (key === "computers.computer.installDialog.crossMachineTip") {
        return (vars.count === 1 ? ${JSON.stringify(zhCNComputers.computer.installDialog.crossMachineTip_one)} : ${JSON.stringify(zhCNComputers.computer.installDialog.crossMachineTip_other)})
          .replace("{{agent}}", vars.agent).replace("{{count}}", String(vars.count));
      }
      if (key === "computers.computer.installDialog.crossMachineTipSkip") {
        return ${JSON.stringify(zhCNComputers.computer.installDialog.crossMachineTipSkip)};
      }
      if (key === "common.actions.cancel") return "取消";
      if (key === "common.actions.close") return "关闭";
      if (key === "common.workRegion.noCapacity") return "该区域暂时资源不足";
      if (vars && Object.keys(vars).length) {
        return key + ":" + JSON.stringify(vars);
      }
      return key;
    };
    export const useDokodI18n = () => ({ t, locale: "zh-CN" });
  `,
  "@dokod/infra/di": `
    export const createDecorator = (id) => id;
    export const useService = (id) => {
      const s = globalThis.__computersPageTestServices;
      if (id === "account-credits") return s.accountCredits;
      if (id === "computers") return s.computers;
      if (id === "agent-preference") return s.agentPreference;
      if (id === "agent-workbench") return s.workbench;
      if (id === "workspace-catalog") return s.workspaceCatalog;
      if (id === "dokod-computer-directory") return s.computerDirectory;
      if (id === "settings") return s.settings;
      if (id === "work-region") return s.workRegion;
      throw new Error("Unexpected service: " + String(id));
    };
  `,
  "../../account-credits/contract": `export const IAccountCredits = "account-credits";`,
  "../../settings/contract": `export const ISettings = "settings";`,
  "../../work-region/contract": `export const IWorkRegion = "work-region";`,
  "../../work-region/presentation": `
    export const WorkRegionLabel = ({ region }) => <span data-testid="region-label">{region}</span>;
    export const WorkRegionPill = ({ region }) => region ? <span data-testid="region-pill">{region}</span> : null;
  `,
  "../../agent/contract": `export const IAgentWorkbench = "agent-workbench";`,
  "../../assistant/contract": `
    export const IAssistantAgentPreference = "agent-preference";
  `,
  "../../workspaces/contract": `
    export const IWorkspaceCatalog = "workspace-catalog";
    export const isLocalComputer = (kind) => kind === "local";
  `,
  "../contract": `
    export const IComputers = "computers";
    export const IAccountCredits = "account-credits";
  `,
  "../../agent-management/presentation": `
    export const AgentCard = ({
      computer,
      managed,
      assistantRole,
      onSwitchPrimaryAgent,
      onPreloadPrimaryAgent,
      onOpenConfig,
    }) => (
      <article
        data-testid="agent-card"
        data-computer-id={computer.computerId}
        data-agent-key={managed.agentKey}
        data-assistant-role={assistantRole || ""}
      >
        <span>{managed.label}</span>
        <button type="button" data-testid={"open-config-" + computer.computerId} onClick={() => onOpenConfig()}>
          Configure
        </button>
        <button
          type="button"
          data-testid={"open-official-login-" + computer.computerId}
          onClick={() => onOpenConfig({ startOfficialLogin: true, focusOfficial: true })}
        >
          Sign in
        </button>
        <button
          type="button"
          data-testid={"open-official-pending-" + computer.computerId}
          onClick={() => onOpenConfig({ focusOfficial: true })}
        >
          Signing in
        </button>
        {assistantRole === "primary" ? (
          onSwitchPrimaryAgent ? (
            <button
              type="button"
              data-testid="doko-primary-badge"
              onMouseEnter={() => onPreloadPrimaryAgent?.()}
              onClick={() => onSwitchPrimaryAgent()}
            >
              当前主控
            </button>
          ) : (
            <span data-testid="doko-primary-badge">当前主控</span>
          )
        ) : null}
      </article>
    );
    export const AgentConfigDrawer = ({
      open,
      computerWorkRegion,
      managed,
      onOpenChange,
      officialTabRequestToken,
      offlineLoginRequestToken,
    }) =>
      open ? (
        <div
          data-testid="agent-config-drawer"
          data-region={computerWorkRegion}
          data-agent-key={managed.ref.agentKey}
          data-official-tab-token={officialTabRequestToken ?? ""}
          data-offline-login-token={offlineLoginRequestToken ?? ""}
        >
          <button data-testid="close-agent-config" onClick={() => onOpenChange(false)}>Close</button>
        </div>
      ) : null;
  `,
  "../../agent-management/presentation/InstallationStatus": `
    export const InstallationStatusIndicator = () => null;
  `,
  "../../../shared/useSurfaceBootReady": `export const useSurfaceBootReady = () => {};`,
  "../../../shared/SortableRail": `
    export const preferenceOrder = (items) => items;
    export const SortableGrid = ({ items, renderItem, className, label, footer }) => (
      <div role="list" aria-label={label} className={className}>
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
  "./NewComputerDialog": `
    await globalThis.newComputerDialogLoad;
    export const NewComputerDialog = ({ open }) =>
      open ? (
        <div
          role="dialog"
          data-testid="new-computer-dialog"
        >
          NewComputerDialog
        </div>
      ) : null;
  `,
};

const result = await esbuild.build({
  stdin: {
    contents: `
      export { ComputersPage } from "./ComputersPage";
      export { accountAgentInstallation } from "../domain/agentInstallation";
      export { FirstInstallLoginNavigation } from "../../../host/FirstInstallLoginNavigation";
      export { workbenchPath } from "../../../host/workbench-location";
      export { sharedAgents } from "../domain/sharedAgents";
      export { countReadyAgents } from "../domain/computer";
      export {
        resetUxGuidanceAccount,
      } from "../../../shared/uxDiscoveryGuidance";
      export {
        availableCloudComputersForAgent,
        resolveCloudInstallRoute,
      } from "../domain/serverlessLayout";
      export { AssistantRoutingPreferenceDialogProvider } from "../../../shared/AssistantRoutingInlineLink";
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

// The page loads the dialog once per process, so the first test holds it back and lets it go.
let finishDialogLoad: (() => void) | undefined;
Object.assign(globalThis, {
  newComputerDialogLoad: new Promise<void>((resolve) => { finishDialogLoad = resolve; }),
});

const entry = new URL("./test-computers-page.mjs", import.meta.url).href;
const hooks = registerHooks({
  resolve: (id, ctx, next) =>
    id === entry ? { url: entry, shortCircuit: true } : next(id, ctx),
  load: (url, ctx, next) =>
    url === entry
      ? { format: "module", source: result.outputFiles[0].text, shortCircuit: true }
      : next(url, ctx),
});
const {
  ComputersPage,
  accountAgentInstallation,
  FirstInstallLoginNavigation,
  workbenchPath,
  sharedAgents,
  countReadyAgents,
  resetUxGuidanceAccount,
  availableCloudComputersForAgent,
  resolveCloudInstallRoute,
  AssistantRoutingPreferenceDialogProvider,
} = await import(entry);
hooks.deregister();

function makeManagement(
  computers: Computer[],
  agentsByComputer: Record<string, Record<string, ReturnType<typeof makeAgentEntry>>>,
) {
  stubServices.computerDirectory.store.directory.computers = computers;
  const store = proxy({
    directory: {
      phase: "ready",
      catalog: [
        { agentKey: "claude-code", displayName: "Claude Code" },
        { agentKey: "codex", displayName: "Codex" },
        { agentKey: "antigravity", displayName: "Antigravity" },
      ],
      defaultAgentKey: "claude-code",
      refreshing: false,
      error: "",
    },
    agentsByComputer,
    focusedAgentKey: "",
  });

  const labelMap: Record<string, string> = {
    "claude-code": "Claude Code",
    codex: "Codex",
    antigravity: "Antigravity",
  };

  let pendingIntent: { key: string; options: { tab?: string; startOfficialLogin?: boolean } } | null = null;
  return {
    store,
    refreshSourceCatalog: () => Promise.resolve(),
    refresh: () => Promise.resolve(),
    focus: (ref?: AgentRef, options?: { tab?: string; startOfficialLogin?: boolean }) => {
      const key = ref ? JSON.stringify([ref.computerId, ref.agentKey]) : "";
      store.focusedAgentKey = key;
      if (key && options && (options.tab || options.startOfficialLogin)) {
        pendingIntent = { key, options };
        store.focusRevision = (store.focusRevision ?? 0) + 1;
      } else {
        pendingIntent = null;
      }
    },
    consumeFocusIntent: (ref: AgentRef) => {
      const key = JSON.stringify([ref.computerId, ref.agentKey]);
      if (!pendingIntent || pendingIntent.key !== key) return null;
      const intent = pendingIntent.options;
      pendingIntent = null;
      return intent;
    },
    prepareDelete: () => {},
    agents: (computerId: string) =>
      Object.keys(agentsByComputer[computerId] ?? {}).map((agentKey) => ({
        computerId,
        agentKey,
        label: labelMap[agentKey] ?? agentKey,
        watch: () => () => {},
        install: () => {
          installCalls.push({ computerId, agentKey });
          return Promise.resolve();
        },
      })),
    agent: ({ computerId, agentKey }: { computerId: string; agentKey: string }) => ({
      computerId,
      agentKey,
      ref: { computerId, agentKey },
      label: labelMap[agentKey] ?? agentKey,
      account: {
        store: store.agentsByComputer[computerId]?.[agentKey]?.account,
        startDefaultLogin: async () => { loginCalls.push({ computerId, agentKey }); },
        startLogin: async (_methodId: string) => { loginCalls.push({ computerId, agentKey }); },
      },
      watch: () => () => {},
      install: () => {
        installCalls.push({ computerId, agentKey });
        store.agentsByComputer[computerId]![agentKey]!.operation = { phase: "submitting", kind: "install" };
        return Promise.resolve();
      },
    }),
  };
}

function resetStubs() {
  window.localStorage.clear();
  window.sessionStorage.clear();
  resetUxGuidanceAccount(true);
  installCalls.length = 0;
  createCalls.length = 0;
  loginCalls.length = 0;
  stubServices.computers.store.firstInstallLogin = null;
  stubServices.computers.store.firstInstallSignedIn = null;
  stubServices.computers.store.firstInstallResumeHome = 0;
  stubServices.computerDirectory.store.directory.synced = true;
  finishCreate = undefined;
  holdCreate = false;
  openedPrimaryRouterCalls = 0;
  preloadedPrimaryRouterCalls = 0;
  openedAssistantSettingsCalls = 0;
  navigatedSurfaces.length = 0;
  toastSuccessCalls.length = 0;
  prefRefreshCalls = 0;
  prefFailRefresh = false;
  prefRefreshHandler = null;
  prefSaveCalls = [];
  prefSaveHandler = null;
  stubServices.workbench.account = { id: "acct-1" };
  stubServices.agentPreference.store.preference = {
    agentKey: "",
    modelSourceId: "",
    model: "",
    reasoningEffort: "",
    speed: "",
    note: "",
    resolved: null,
  };
  stubServices.agentPreference.store.loaded = false;
  stubServices.agentPreference.store.loading = false;
  stubServices.agentPreference.store.saving = false;
  stubServices.agentPreference.store.error = "";
}

function getInstallButton(id: string): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
  assert.ok(button, `Expected install button ${id}`);
  return button;
}

let goTo: ReturnType<typeof useNavigate>;

function CurrentPath() {
  goTo = useNavigate();
  return h("output", { "data-testid": "current-path" }, useLocation().pathname);
}

function FirstInstallNavigationFixture() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { firstInstallLogin, firstInstallResumeHome } = useSnapshot(stubServices.computers.store);
  return h(FirstInstallLoginNavigation, {
    surface: pathname === "/workbench/computers" ? "computers" : "home",
    target: firstInstallLogin,
    resumeHome: firstInstallResumeHome,
    onNavigate: (location: WorkbenchLocation) => void navigate(workbenchPath(location)),
  });
}

/** Lays out what the page hands the Workspaces module, one unit per listed computer. */
function renderPageSections(controller: UnifiedComputerAgentsController) {
  const listed = stubServices.computerDirectory.store.directory.computers;
  return h(
    Fragment,
    null,
    controller.topAlerts,
    // A computer the Agent directory does not manage carries the card that opens the whole-account dialog.
    controller.renderWorkspaceAgents({ computerId: "any", kind: "cloud" } as Computer, ""),
    ...listed.map((computer) =>
      h(
        Fragment,
        { key: computer.computerId },
        controller.renderInstallAction(computer),
        controller.renderComputerAgents(computer),
      ),
    ),
    controller.renderUnlistedComputerUnits(new Set(listed.map((computer) => computer.computerId))),
  );
}

async function mountPage(
  management: ReturnType<typeof makeManagement>,
  options?: {
    initialPath?: string;
    assistantRouterAgents?: {
      primary: { computerId: string; agentKey: string };
      backup: { computerId: string; agentKey: string } | null;
    } | null;
  },
) {
  activeManagement = management;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  const renderWith = async (
    routerAgents: typeof options extends undefined
      ? null
      : NonNullable<typeof options>["assistantRouterAgents"],
  ) => {
    await act(async () => {
      root.render(
        h(
          MemoryRouter,
          { initialEntries: [options?.initialPath ?? "/workbench/computers"] },
          h(CurrentPath),
          h(FirstInstallNavigationFixture),
          h(
            AssistantRoutingPreferenceDialogProvider,
            {
              onOpenPrimaryRouter: () => {
                openedPrimaryRouterCalls += 1;
              },
              onPreloadPrimaryRouter: () => {
                preloadedPrimaryRouterCalls += 1;
              },
            },
            h(
              ComputersPage,
              {
                management,
                assistantRouterAgents: routerAgents ?? null,
                onOpenAssistantSettings: () => {
                  openedAssistantSettingsCalls += 1;
                },
              },
              renderPageSections,
            ),
          ),
        ),
      );
    });
  };

  await renderWith(options?.assistantRouterAgents ?? null);

  return {
    container,
    rerenderRouterAgents: renderWith,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe("ComputersPage install flow and in-place router switch", () => {
  beforeEach(() => {
    resetStubs();
  });

  after(() => {
    dom.window.close();
  });

  it("does not open a new computer dialog that was still loading when the user left the page", async () => {
    const view = await mountPage(makeManagement([], {}), { initialPath: "/workbench/computers?action=create" });
    const dialog = () => document.body.querySelector('[data-testid="new-computer-dialog"]');
    const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    try {
      assert.ok(!dialog());
      await act(async () => { await goTo("/workbench/usage"); });
      finishDialogLoad?.();
      await settle();
      assert.ok(!dialog());

      await act(async () => { await goTo("/workbench/computers?action=create"); });
      await settle();
      assert.ok(dialog());
    } finally {
      await view.unmount();
    }
  });

  it("keeps the capacity fault notice on the affected computer's unit", async () => {
    const management = makeManagement(
      [
        makeComputer({ computerId: "h-1" }),
        makeComputer({ computerId: "h-2", status: "paused", startupErrorCode: "START_REGION_NO_CAPACITY" }),
      ],
      {
        "h-1": { codex: makeAgentEntry("installed") },
        "h-2": { codex: makeAgentEntry("installed") },
      },
    );

    const view = await mountPage(management);
    try {
      const faultNotice = view.container.querySelector('[data-testid="computer-fault-notice-h-2"]');
      assert.ok(faultNotice?.textContent?.includes("该区域暂时资源不足"));
      assert.equal(view.container.querySelector('[data-testid="computer-fault-notice-h-1"]'), null);
    } finally {
      await view.unmount();
    }
  });

  it("uses a centered global Dialog: keeps open for continuous installs, installs directly on an available computer, expands inline confirmation with 2-stage Escape, and starts direct creation without extra modal", async () => {
    // With no Cloud Computers, the Install button creates and installs in the account region.
    const emptyMgmt = makeManagement([], {});
    const emptyView = await mountPage(emptyMgmt);
    try {
      const card = getInstallButton("unified-workspace-install-agent-any");
      assert.equal(card.textContent?.trim(), "安装 Agent");
      await act(async () => card.click());
      const popover = document.body.querySelector('[data-slot="dialog-content"][data-testid="install-agent-dialog"]');
      assert.ok(popover, "Expected centered install dialog");
      assert.ok(document.body.querySelector('[data-slot="dialog-overlay"]'), "Must render the modal scrim");
      const installCodex = getInstallButton("install-cloud-action-codex");
      assert.equal(installCodex.textContent?.trim(), "安装");
      assert.equal(installCodex.dataset.variant, "default");
      assert.ok(installCodex.classList.contains("dokod-agent-install-action"));
      const region = popover.querySelector('[data-testid="region-pill"]');
      assert.equal(region?.textContent, "us");
      holdCreate = true;
      await act(async () => installCodex.click());
      assert.equal(installCodex.getAttribute("aria-busy"), "true");
      const otherAgent = getInstallButton("install-cloud-action-claude-code");
      assert.equal(otherAgent.disabled, true);
      await act(async () => otherAgent.click());
      assert.deepEqual(createCalls.map(({ agentKeys }) => agentKeys), [["codex"]]);
      await act(async () => {
        stubServices.computers.store.createError = "Create failed";
        finishCreate?.(false);
      });
      assert.equal(popover.querySelector('[role="alert"]')?.textContent, "Create failed");
      assert.equal(installCodex.disabled, false);
      holdCreate = false;
      await act(async () => installCodex.click());
      assert.deepEqual(createCalls.map(({ agentKeys }) => agentKeys), [["codex"], ["codex"]]);
      assert.ok(createCalls.every(({ openLoginAfterInstall }) => openLoginAfterInstall));
      assert.equal(emptyView.container.querySelector('[data-testid="new-computer-dialog"]'), null);
      assert.equal(document.body.querySelector('[data-testid="install-agent-dialog"]'), null);
    } finally {
      await emptyView.unmount();
    }

    // Case B: 2 Cloud Computers where h-1 has claude-code + codex, h-2 (sleeping) has claude-code only:
    // - codex: 1 eligible sleeping computer (h-2) -> direct install, dialog STAYS OPEN, button becomes disabled "安装中"
    // - antigravity: 2 eligible computers (h-1, h-2) -> installs directly on running h-1 (no picker) & keeps dialog open
    // - claude-code: all Cloud Computers full -> inline confirmation expands beneath row (one row at a time; 1st Esc collapses inline confirm, 2nd Esc closes popover; confirm calls createComputerWithAgents directly with no Dialog)
    createCalls.length = 0;
    stubServices.computers.store.createError = "";
    holdCreate = true;
    const multiMgmt = makeManagement(
      [
        makeComputer({ computerId: "h-1" }),
        makeComputer({ computerId: "h-2", status: "paused" }),
      ],
      {
        "h-1": {
          "claude-code": makeAgentEntry("installed"),
          codex: makeAgentEntry("installed"),
          antigravity: makeAgentEntry("not_installed"),
        },
        "h-2": {
          "claude-code": makeAgentEntry("installed"),
          codex: makeAgentEntry("not_installed"),
          antigravity: makeAgentEntry("not_installed"),
        },
      },
    );

    const multiView = await mountPage(multiMgmt);
    try {
      const trigger = getInstallButton("unified-workspace-install-agent-any");
      await act(async () => trigger.click());
      const popover = document.body.querySelector('[data-slot="dialog-content"][data-testid="install-agent-dialog"]');
      assert.ok(popover);
      const cloudHeading = popover.querySelector('[data-testid="install-cloud-panel"] h3');
      assert.equal(cloudHeading?.querySelector('[data-testid="region-pill"]')?.textContent, "us");

      const pressEscape = async () => {
        await act(async () => {
          document.activeElement?.dispatchEvent(
            new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
          );
        });
      };

      // 1) codex (1 installed Cloud Computer, 1 eligible sleeping Cloud Computer): shows "安装第2个", direct install, dialog STAYS OPEN, button shows "安装中" & disabled, no wake confirm
      const codexBtn = getInstallButton("install-cloud-action-codex");
      assert.equal(codexBtn.textContent?.trim(), "安装第2个");
      assert.equal(codexBtn.dataset.variant, "default");
      assert.ok(codexBtn.classList.contains("dokod-agent-install-action"));
      await act(async () => codexBtn.click());
      assert.deepEqual(installCalls, [{ computerId: "h-2", agentKey: "codex" }]);
      assert.equal(codexBtn.disabled, true);
      assert.equal(codexBtn.textContent?.trim(), "安装中");
      assert.ok(document.body.querySelector('[data-testid="install-agent-dialog"]') === popover, "Popover must stay open for continuous installs");
      assert.ok(!document.body.textContent?.includes("需要唤醒云电脑"));

      // 2) antigravity (2 eligible Cloud Computers): installs directly on the running computer h-1, no picker step
      const antigravityBtn = getInstallButton("install-cloud-action-antigravity");
      assert.equal(antigravityBtn.textContent?.trim(), "安装");
      await act(async () => antigravityBtn.click());
      assert.deepEqual(installCalls, [
        { computerId: "h-2", agentKey: "codex" },
        { computerId: "h-1", agentKey: "antigravity" },
      ]);
      assert.equal(antigravityBtn.getAttribute("aria-expanded"), null);
      assert.equal(document.body.querySelector('[data-testid^="install-choose-computer-list"]'), null);

      // claude-code (2 installed Cloud Computers, all full): shows "安装第3个" and expands the inline confirmation
      const claudeBtn = getInstallButton("install-cloud-action-claude-code");
      assert.equal(claudeBtn.textContent?.trim(), "安装第3个");
      await act(async () => claudeBtn.click());
      assert.equal(claudeBtn.getAttribute("aria-expanded"), "true");
      const inlineConfirm = document.body.querySelector('[data-testid="install-inline-confirm-claude-code"]');
      assert.ok(inlineConfirm && !inlineConfirm.hasAttribute("inert"));
      assert.ok(inlineConfirm.textContent?.includes("现有云电脑均已安装 Claude Code"));
      assert.equal(inlineConfirm.querySelector('[data-testid="region-label"]')?.textContent, "us");
      assert.match(inlineConfirm.textContent ?? "", /将托管于 us（账号登录与网络出口所在地域）/);
      await act(async () => { stubServices.workRegion.store.workRegion = ""; });
      assert.equal(cloudHeading?.querySelector('[data-testid="region-pill"]'), null);
      assert.equal(inlineConfirm.querySelector('[data-testid="region-label"]'), null);
      assert.doesNotMatch(inlineConfirm.textContent ?? "", /将托管于/);
      await act(async () => { stubServices.workRegion.store.workRegion = "us"; });

      // 1st Escape collapses inline confirmation and restores focus to trigger; popover stays open
      await pressEscape();
      assert.equal(claudeBtn.getAttribute("aria-expanded"), "false");
      assert.equal(document.activeElement?.getAttribute("data-testid"), "install-cloud-action-claude-code");
      assert.ok(document.body.querySelector('[data-testid="install-agent-dialog"]') === popover);

      // 2nd Escape closes the popover
      await pressEscape();
      assert.equal(document.body.querySelector('[data-testid="install-agent-dialog"]'), null);

      // Reopen, confirm inline creation for claude-code -> direct createComputerWithAgents (no Dialog), keeps popover open, other installs still work
      await act(async () => trigger.click());
      await act(async () => getInstallButton("install-cloud-action-claude-code").click());
      await act(async () => getInstallButton("install-all-full-confirm-claude-code").click());
      assert.deepEqual(createCalls.map(({ agentKeys }) => agentKeys), [["claude-code"]]);
      assert.equal(createCalls[0]?.openLoginAfterInstall, false);
      assert.equal(multiView.container.querySelector('[data-testid="new-computer-dialog"]'), null, "Must create directly without opening NewComputerDialog");
      const claudeAfter = getInstallButton("install-cloud-action-claude-code");
      assert.equal(claudeAfter.disabled, true);
      assert.equal(claudeAfter.textContent?.trim(), "安装中");
      assert.ok(document.body.querySelector('[data-testid="install-agent-dialog"]'));

      assert.equal(installCalls.length, 2, "Creation must not trigger extra installs");
      await act(async () => finishCreate?.(true));
    } finally {
      await multiView.unmount();
    }
  });

  it("allows installing other Agents on a ready Cloud Computer while the first Agent is installing, and closes the dialog when first-install login opens", async () => {
    const claudeTarget = { computerId: "h-1", agentKey: "claude-code" };
    const management = makeManagement([makeComputer({ computerId: "h-1" })], {
      "h-1": {
        "claude-code": makeAgentEntry("not_installed", { operation: { phase: "submitting", kind: "install" } }),
        codex: makeAgentEntry("not_installed"),
        antigravity: makeAgentEntry("not_installed"),
      },
    });
    const view = await mountPage(management);
    try {
      await act(async () => getInstallButton("unified-workspace-install-agent-any").click());
      const claudeBtn = getInstallButton("install-cloud-action-claude-code");
      const codexBtn = getInstallButton("install-cloud-action-codex");
      const antigravityBtn = getInstallButton("install-cloud-action-antigravity");

      assert.equal(claudeBtn.disabled, true);
      assert.equal(claudeBtn.textContent?.trim(), "安装中");
      assert.equal(codexBtn.disabled, false);
      assert.equal(antigravityBtn.disabled, false);

      await act(async () => codexBtn.click());
      assert.deepEqual(installCalls, [{ computerId: "h-1", agentKey: "codex" }]);
      assert.equal(codexBtn.disabled, true);
      assert.equal(codexBtn.textContent?.trim(), "安装中");
      assert.ok(document.querySelector('[data-testid="install-agent-dialog"]'), "Dialog stays open for additional installs");

      await act(async () => antigravityBtn.click());
      assert.deepEqual(installCalls, [
        { computerId: "h-1", agentKey: "codex" },
        { computerId: "h-1", agentKey: "antigravity" },
      ]);
      assert.ok(document.querySelector('[data-testid="install-agent-dialog"]'));

      await act(async () => {
        management.store.agentsByComputer["h-1"]["claude-code"] = makeAgentEntry("installed", {
          availabilityStatus: "unavailable",
        });
        stubServices.computers.store.firstInstallLogin = claudeTarget;
      });
      assert.equal(document.querySelector('[data-testid="install-agent-dialog"]'), null);
      assert.equal(
        view.container.querySelector('[data-testid="agent-config-drawer"]')?.getAttribute("data-agent-key"),
        "claude-code",
      );
      assert.deepEqual(loginCalls, [claudeTarget]);
    } finally {
      await view.unmount();
    }
  });

  it("follows first-install login when the only empty cloud computer is still booting", async () => {
    const management = makeManagement([makeComputer({ computerId: "booting", status: "starting" })], {
      booting: { codex: makeAgentEntry("not_installed") },
    });
    const view = await mountPage(management);
    try {
      await act(async () => getInstallButton("unified-workspace-install-agent-any").click());
      await act(async () => getInstallButton("install-cloud-action-codex").click());
      await act(async () => getInstallButton("install-all-full-confirm-codex").click());
      assert.deepEqual(createCalls.map(({ agentKeys, openLoginAfterInstall }) => ({ agentKeys, openLoginAfterInstall })), [
        { agentKeys: ["codex"], openLoginAfterInstall: true },
      ]);
    } finally { await view.unmount(); }
  });

  for (const initialPath of ["/", "/computers"]) {
    it(`opens the newly installed Agent's login once when starting from ${initialPath}`, async () => {
      const target = { computerId: "h-2", agentKey: "codex" };
      const management = makeManagement([makeComputer({ computerId: target.computerId })], {
        "h-2": { codex: makeAgentEntry("not_installed") },
      });
      const view = await mountPage(management, { initialPath });
      const path = () => view.container.querySelector('[data-testid="current-path"]')?.textContent;
      const drawer = () => view.container.querySelector('[data-testid="agent-config-drawer"]');
      try {
        assert.equal(path(), initialPath);
        assert.equal(drawer(), null);
        assert.deepEqual(loginCalls, []);
        if (initialPath === "/computers") {
          await act(async () => getInstallButton("unified-workspace-install-agent-any").click());
          await act(async () => getInstallButton("install-cloud-action-codex").click());
          assert.deepEqual(installCalls, [target]);
          assert.deepEqual(createCalls, []);
          assert.equal(document.querySelector('[data-testid="install-agent-dialog"]'), null);
          assert.equal(drawer(), null);
        }
        await act(async () => {
          management.store.agentsByComputer["h-2"].codex = makeAgentEntry("installed", { availabilityStatus: "unavailable" });
          stubServices.computers.store.firstInstallLogin = target;
        });
        assert.equal(path(), "/computers");
        assert.equal(drawer()?.getAttribute("data-agent-key"), "codex");
        assert.deepEqual(loginCalls, [target]);
        assert.equal(stubServices.computers.store.firstInstallLogin, null);
        await act(async () => getInstallButton("close-agent-config").click());
        await act(async () => { management.store.directory.refreshing = true; });
        assert.equal(drawer(), null);
        assert.deepEqual(loginCalls, [target]);
      } finally {
        await view.unmount();
      }
    });
  }

  for (const resumeHome of [false, true]) {
    it(`closes the first-install login and ${resumeHome ? "returns to Home for the authorized draft" : "stays on Agents"}`, async () => {
      const target = { computerId: "h-2", agentKey: "codex" };
      const management = makeManagement([makeComputer({ computerId: target.computerId })], {
        "h-2": { codex: makeAgentEntry("installed", { availabilityStatus: "unavailable" }) },
      });
      const view = await mountPage(management);
      try {
        await act(async () => { stubServices.computers.store.firstInstallLogin = target; });
        assert.ok(view.container.querySelector('[data-testid="agent-config-drawer"]'));
        await act(async () => { stubServices.computers.store.firstInstallSignedIn = target; });
        assert.equal(view.container.querySelector('[data-testid="agent-config-drawer"]'), null);
        assert.equal(view.container.querySelector('[data-testid="current-path"]')?.textContent, "/workbench/computers");
        if (resumeHome) {
          await act(async () => { stubServices.computers.store.firstInstallResumeHome++; });
          assert.equal(view.container.querySelector('[data-testid="current-path"]')?.textContent, "/");
        }
      } finally {
        await view.unmount();
      }
    });
  }

  it("passes the Cloud Computer's own region to Agent details instead of the account default", async () => {
    const management = makeManagement(
      [makeComputer({ computerId: "h-2", workRegion: "eu" })],
      { "h-2": { codex: makeAgentEntry("installed") } },
    );
    const view = await mountPage(management);
    try {
      await act(async () => getInstallButton("open-config-h-2").click());
      assert.equal(view.container.querySelector('[data-testid="agent-config-drawer"]')?.getAttribute("data-region"), "eu");
    } finally {
      await view.unmount();
    }
  });

  it("shows the card of an Agent whose install was refused, and none for one never installed", async () => {
    const management = makeManagement([makeComputer({ computerId: "h-1" })], {
      "h-1": {
        codex: { ...makeAgentEntry("not_installed"), error: "本月的云电脑时长已用完。" } as ReturnType<typeof makeAgentEntry>,
        "claude-code": makeAgentEntry("not_installed"),
      },
    });
    const view = await mountPage(management);
    try {
      assert.ok(view.container.querySelector('[data-testid="open-config-h-1"]'));
      assert.equal(view.container.querySelectorAll('[data-testid^="open-config-"]').length, 1);
    } finally {
      await view.unmount();
    }
  });

  it("shows cloud installs by default without the local-agent advanced section", async () => {
    const cloudOnly = makeManagement([makeComputer({ computerId: "h-1" })], {
      "h-1": { "claude-code": makeAgentEntry("installed") },
    });
    const viewEmptyLocal = await mountPage(cloudOnly);
    try {
      await act(async () => getInstallButton("unified-workspace-install-agent-any").click());
      const cloudPanel = document.body.querySelector('[data-testid="install-cloud-panel"]');
      assert.ok(cloudPanel?.querySelector('[data-testid^="install-cloud-action-"]'));
      assert.equal(document.body.querySelector('[role="tablist"]'), null);
      assert.equal(document.body.querySelector('[data-testid="install-local-toggle"]'), null);
      assert.equal(document.body.querySelector('[data-testid="install-local-panel"]'), null);
    } finally {
      await viewEmptyLocal.unmount();
    }
  });

  it("opens in-place primary router switcher when clicking the doko primary badge without navigating to Assistant page, and updates primary badge immediately", async () => {
    const management = makeManagement(
      [makeComputer({ computerId: "h-1" })],
      {
        "h-1": {
          "claude-code": makeAgentEntry("installed"),
          codex: makeAgentEntry("installed"),
        },
      },
    );

    const view = await mountPage(management, {
      assistantRouterAgents: {
        primary: { computerId: "h-1", agentKey: "claude-code" },
        backup: null,
      },
    });
    try {
      const claudeCard = view.container.querySelector(
        '[data-testid="agent-card"][data-agent-key="claude-code"]',
      ) as HTMLElement;
      const codexCard = view.container.querySelector(
        '[data-testid="agent-card"][data-agent-key="codex"]',
      ) as HTMLElement;
      assert.equal(claudeCard.dataset.assistantRole, "primary");
      assert.equal(codexCard.dataset.assistantRole, "");

      const primaryBadgeBtn = claudeCard.querySelector(
        'button[data-testid="doko-primary-badge"]',
      ) as HTMLButtonElement | null;
      assert.ok(primaryBadgeBtn, "Expected clickable doko primary badge button");

      await act(async () => {
        primaryBadgeBtn.click();
      });

      assert.equal(openedPrimaryRouterCalls, 1, "Should open in-place PrimaryRouterDialog");
      assert.equal(
        openedAssistantSettingsCalls,
        0,
        "Must NOT navigate away to Assistant settings page",
      );

      // After switching primary router to Codex, the badge and first-card position immediately move to Codex
      await view.rerenderRouterAgents({
        primary: { computerId: "h-1", agentKey: "codex" },
        backup: null,
      });
      assert.deepEqual(
        Array.from(view.container.querySelectorAll('[data-testid="agent-card"]')).map(
          (card) => card.getAttribute("data-agent-key"),
        ),
        ["codex", "claude-code"],
        "Primary doko Agent card should always be placed first",
      );
      assert.equal(
        view.container.querySelector('[data-testid="agent-card"][data-agent-key="claude-code"]')
          ?.getAttribute("data-assistant-role"),
        "",
      );
      assert.equal(
        view.container.querySelector('[data-testid="agent-card"][data-agent-key="codex"]')
          ?.getAttribute("data-assistant-role"),
        "primary",
      );
      assert.ok(
        view.container.querySelector(
          '[data-testid="agent-card"][data-agent-key="codex"] button[data-testid="doko-primary-badge"]',
        ),
      );
    } finally {
      await view.unmount();
    }
  });

  it("verifies serverlessLayout and countReadyAgents pure domain helpers", () => {
    const h1 = makeComputer({ computerId: "h-1" });
    const h2 = makeComputer({ computerId: "h-2", status: "paused" });

    // Cloud install routing
    assert.deepEqual(resolveCloudInstallRoute("codex", [], {}), { kind: "create_new" });
    assert.deepEqual(
      resolveCloudInstallRoute("codex", [h2], { "h-2": { codex: makeAgentEntry("not_installed") } }),
      { kind: "install_direct", computer: h2 },
    );
    const twoAvailable = availableCloudComputersForAgent("codex", [h2, h1], {
      "h-1": { codex: makeAgentEntry("not_installed") },
      "h-2": { codex: makeAgentEntry("not_installed") },
    });
    assert.deepEqual(
      twoAvailable.map((h) => h.computerId),
      ["h-1", "h-2"],
      "Running Cloud Computers sort ahead of sleeping Cloud Computers",
    );
    assert.deepEqual(
      resolveCloudInstallRoute("codex", [h1, h2], {
        "h-1": { codex: makeAgentEntry("installed") },
        "h-2": { codex: makeAgentEntry("installed") },
      }),
      { kind: "all_full" },
    );

    assert.equal(
      countReadyAgents([makeComputer({ computerId: "h-1" })], {
        "h-1": {
          "claude-code": makeAgentEntry("installed", { availabilityStatus: "available" }),
          codex: makeAgentEntry("installed", {
            availabilityStatus: "available",
            operation: { phase: "submitting", kind: "uninstall" },
          }),
          antigravity: makeAgentEntry("installed", {
            availabilityStatus: "available",
            account: "signed_out",
            sourceSummary: [{ kind: "official_subscription" }],
          }),
          grok: makeAgentEntry("installed", {
            availabilityStatus: "available",
            account: "unknown",
            sourceSummary: [{ kind: "api", modelSourceId: "src-1" }],
          }),
        },
      }),
      2,
    );
  });

  it("keeps the install copy complete in all 12 Agent locales", () => {
    const locales = [
      ["de", deComputers],
      ["en", enComputers],
      ["es", esComputers],
      ["fr", frComputers],
      ["it", itComputers],
      ["ja", jaComputers],
      ["ko", koComputers],
      ["pt-BR", ptBRComputers],
      ["ru", ruComputers],
      ["tr", trComputers],
      ["zh-CN", zhCNComputers],
      ["zh-TW", zhTWComputers],
    ] as const;

    for (const [code, bundle] of locales) {
      assert.equal("pageMoreActionsAria" in bundle.computer.page, false, `${code}: obsolete pageMoreActionsAria must be removed`);
      assert.equal("manageComputers" in bundle.computer.page, false, `${code}: obsolete manageComputers must be removed`);
      assert.equal("newComputer" in bundle.computer.page, false, `${code}: obsolete newComputer must be removed`);
      assert.equal("manageComputersDialog" in bundle.computer, false, `${code}: obsolete manageComputersDialog must be removed`);
      assert.equal("crossModelReview" in bundle.computer, false, `${code}: retired crossModelReview must be removed`);
      assert.ok(bundle.computer.installMenu.continueTrigger.trim().length > 0, `${code}: continueTrigger required`);
      assert.ok(
        bundle.computer.installDialog.installAnotherAction.includes("{{count}}"),
        `${code}: installAnotherAction must include {{count}}`,
      );
      assert.equal("wakeTitle" in bundle.computer.installMenu, false, `${code}: obsolete wakeTitle must be removed`);
      assert.equal("addAnotherAccount" in bundle.computer.installDialog, false, `${code}: obsolete addAnotherAccount must be removed`);
      for (const [k, val] of Object.entries({
        ...bundle.computer.installMenu,
        ...bundle.computer.installDialog,
      })) {
        assert.equal(typeof val, "string", `${code}: ${k} must be a string`);
        assert.ok(val.trim().length > 0, `${code}: ${k} must be non-empty`);
        assert.equal(val.includes("\u00B7"), false, `${code}: ${k} must not contain middle dot`);
      }
    }
  });

  it("forwards officialTabRequestToken and directly starts login for online and offline sign-in clicks without waking on plain card opens", async () => {
    loginCalls.length = 0;
    const onlineComputer: Computer = {
      computerId: "computer-online",
      name: "Online",
      status: "ready",
      kind: "cloud",
      startupErrorCode: "",
    };
    const offlineComputer: Computer = {
      computerId: "computer-offline",
      name: "Offline",
      status: "paused",
      kind: "cloud",
      startupErrorCode: "",
    };
    const makeSignInEntry = () => {
      const entry = makeAgentEntry("installed");
      entry.account.loginMethods = [{ id: "oauth", kind: "browser" }];
      return entry;
    };
    const management = makeManagement([onlineComputer, offlineComputer], {
      "computer-online": {
        codex: makeSignInEntry(),
      },
      "computer-offline": {
        codex: makeSignInEntry(),
      },
    });
    const view = await mountPage(management);
    try {
      // 1. Online sign-in click: sets officialTabRequestToken, leaves offlineLoginRequestToken empty, calls startDefaultLogin
      const onlineLoginBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="open-official-login-computer-online"]',
      );
      assert.ok(onlineLoginBtn);
      await act(async () => {
        onlineLoginBtn.click();
      });
      let drawer = view.container.querySelector<HTMLElement>('[data-testid="agent-config-drawer"]');
      assert.ok(drawer);
      assert.ok(Number(drawer.dataset.officialTabToken) > 0);
      assert.equal(drawer.dataset.offlineLoginToken, "");
      assert.equal(loginCalls.length, 1);

      // 2. Pending sign-in click: sets officialTabRequestToken, leaves offlineLoginRequestToken empty, does NOT call startDefaultLogin
      const onlinePendingBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="open-official-pending-computer-online"]',
      );
      assert.ok(onlinePendingBtn);
      const prevToken = Number(drawer.dataset.officialTabToken);
      await act(async () => {
        onlinePendingBtn.click();
      });
      drawer = view.container.querySelector<HTMLElement>('[data-testid="agent-config-drawer"]');
      assert.ok(Number(drawer?.dataset.officialTabToken) > prevToken);
      assert.equal(drawer?.dataset.offlineLoginToken, "");
      assert.equal(loginCalls.length, 1);

      // 3. Offline sign-in click: directly starts login (waking computer on server) without wake confirmation token
      const offlineLoginBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="open-official-login-computer-offline"]',
      );
      assert.ok(offlineLoginBtn);
      await act(async () => {
        offlineLoginBtn.click();
      });
      drawer = view.container.querySelector<HTMLElement>('[data-testid="agent-config-drawer"]');
      assert.ok(Number(drawer?.dataset.officialTabToken) > 0);
      assert.equal(drawer?.dataset.offlineLoginToken, "");
      assert.equal(loginCalls.length, 2);
      assert.deepEqual(loginCalls[1], { computerId: "computer-offline", agentKey: "codex" });

      // 4. Plain card click (online or offline) clears tokens and never starts login or wakes computer
      const plainOfflineBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="open-config-computer-offline"]',
      );
      assert.ok(plainOfflineBtn);
      await act(async () => {
        plainOfflineBtn.click();
      });
      drawer = view.container.querySelector<HTMLElement>('[data-testid="agent-config-drawer"]');
      assert.equal(drawer?.dataset.officialTabToken, "");
      assert.equal(drawer?.dataset.offlineLoginToken, "");
      assert.equal(loginCalls.length, 2);

      // 5. Cross-surface one-shot focus intent opens drawer directly on official tab and starts login without wake prompt.
      await act(async () => {
        management.focus(
          { computerId: "computer-offline", agentKey: "codex" },
          { tab: "official", startOfficialLogin: true },
        );
      });
      drawer = view.container.querySelector<HTMLElement>('[data-testid="agent-config-drawer"]');
      assert.ok(drawer);
      assert.equal(drawer.dataset.agentKey, "codex");
      assert.ok(Number(drawer.dataset.officialTabToken) > 0);
      assert.equal(drawer.dataset.offlineLoginToken, "");
      assert.equal(loginCalls.length, 3);
      assert.deepEqual(loginCalls[2], { computerId: "computer-offline", agentKey: "codex" });
      assert.equal(management.consumeFocusIntent({ computerId: "computer-offline", agentKey: "codex" }), null);

      // Online cross-surface intent also sets officialTabToken and starts default login.
      const prevLogins = loginCalls.length;
      await act(async () => {
        management.focus(
          { computerId: "computer-online", agentKey: "codex" },
          { tab: "official", startOfficialLogin: true },
        );
      });
      drawer = view.container.querySelector<HTMLElement>('[data-testid="agent-config-drawer"]');
      assert.ok(Number(drawer?.dataset.officialTabToken) > 0);
      assert.equal(drawer?.dataset.offlineLoginToken, "");
      assert.equal(loginCalls.length, prevLogins + 1);
    } finally {
      await view.unmount();
    }
  });

  for (const kind of ["local", "cloud"] as const) it(`installs on the selected ${kind} computer and hides the card when all Agents are installed`, async () => {
    const computer = makeComputer({ computerId: "h-single", kind });
    const management = makeManagement([computer], {
      "h-single": {
        "claude-code": makeAgentEntry("not_installed"),
        codex: makeAgentEntry("installed"),
        antigravity: makeAgentEntry("installed"),
      },
    });
    activeManagement = management;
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
              ComputersPage,
              {
                management,
                onOpenAssistantSettings: () => {},
              },
              ({ renderComputerAgents }: { renderComputerAgents: (target: unknown) => unknown }) =>
                renderComputerAgents(computer),
            ),
          ),
        );
      });

      const trigger = container.querySelector<HTMLButtonElement>(
        '[data-testid="unified-computer-install-agent-h-single"]',
      );
      assert.ok(trigger, "Expected trailing dashed install card inside hosted Agents grid");
      assert.ok(trigger.classList.contains("dokod-agent-install-card"));
      assert.equal(trigger.textContent?.trim(), "继续安装 Agent");
      await act(async () => {
        trigger.click();
      });

      const dialogs = document.body.querySelectorAll<HTMLElement>('[data-testid="install-agent-dialog"]');
      assert.equal(dialogs.length, 1, "Must mount only a single InstallAgentDialog in unified children mode");
      const dialog = dialogs[0];
      assert.ok(dialog, "Expected InstallAgentDialog to open");
      assert.ok(dialog.querySelector('[data-testid="install-computer-panel"]'));
      assert.equal(dialog.querySelector('[data-testid="install-cloud-panel"]'), null);
      assert.equal(dialog.querySelector('[data-testid="install-local-toggle"]'), null);
      assert.equal(dialog.textContent?.includes("Agent 可运行在任意工作区"), false);
      assert.equal(dialog.textContent?.includes("安装第 2 个"), false);

      // Installed agents show muted "已安装" status instead of a button
      assert.equal(
        dialog.querySelector('[data-testid="install-computer-installed-codex"]')?.textContent?.trim(),
        "已安装",
      );
      assert.equal(dialog.querySelector('[data-testid="install-computer-action-codex"]'), null);

      // Uninstalled agent shows "安装" and installs directly onto the target computer
      const installClaude = dialog.querySelector<HTMLButtonElement>(
        '[data-testid="install-computer-action-claude-code"]',
      );
      assert.ok(installClaude);
      assert.equal(installClaude.textContent?.trim(), "安装");
      await act(async () => {
        installClaude.click();
      });
      assert.deepEqual(installCalls, [{ computerId: "h-single", agentKey: "claude-code" }]);

      // Once all catalog Agents are installed on this computer, the dashed install card disappears
      await act(async () => {
        management.store.agentsByComputer["h-single"] = {
          "claude-code": makeAgentEntry("installed"),
          codex: makeAgentEntry("installed"),
          antigravity: makeAgentEntry("installed"),
        };
      });
      assert.equal(
        container.querySelector('[data-testid="unified-computer-install-agent-h-single"]'),
        null,
        "Dashed install card must hide once every catalog Agent is installed on the computer",
      );
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("shows just-in-time cross-machine tip and isolates per-computer Agent state when installing on a computer without Agents", async () => {
    const computer = makeComputer({ computerId: "h-existing", name: "云电脑 1" });
    const management = makeManagement([computer], {
      "h-existing": {
        codex: makeAgentEntry("installed"),
        "claude-code": makeAgentEntry("installing"),
      },
    });

    activeManagement = management;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const workspace2 = {
      computerId: "ws-cloud-2",
      name: "云电脑 2",
      kind: "cloud",
      status: "ready",
    };

    try {
      await act(async () => {
        root.render(
          h(
            MemoryRouter,
            { initialEntries: ["/workbench/computers"] },
            h(
              ComputersPage,
              {
                management,
                onOpenAssistantSettings: () => {},
              },
              ({
                renderWorkspaceAgents,
              }: {
                renderWorkspaceAgents: (ws: unknown, name: string) => unknown;
              }) => renderWorkspaceAgents(workspace2, "云电脑 2"),
            ),
          ),
        );
      });

      const trigger = container.querySelector<HTMLButtonElement>(
        '[data-testid="unified-workspace-install-agent-ws-cloud-2"]',
      );
      assert.ok(trigger, "Expected dashed + Install Agent card inside unhosted cloud computer's Agent bay");
      assert.ok(trigger.classList.contains("dokod-agent-install-card"));
      assert.equal(trigger.textContent?.trim(), "安装 Agent");
      await act(async () => {
        trigger.click();
      });

      const dialogs = document.body.querySelectorAll<HTMLElement>('[data-testid="install-agent-dialog"]');
      assert.equal(dialogs.length, 1, "Must mount only a single InstallAgentDialog in unified children mode");
      const dialog = dialogs[0];
      assert.ok(dialog, "Expected InstallAgentDialog to open");
      assert.equal(
        dialog.querySelector('[data-testid="install-agent-target-computer"]')?.textContent,
        "云电脑 2",
        "Expected inline target computer pill in dialog title",
      );
      assert.equal(dialog.querySelector('[data-slot="dialog-description"]'), null);
      assert.equal(dialog.textContent?.includes("云端 Agent"), false);

      // Per-computer isolation: codex installed and claude-code installing on 云电脑 1 must NOT leak into 云电脑 2's dialog
      const codexAction = dialog.querySelector<HTMLButtonElement>('[data-testid="install-cloud-action-codex"]');
      const claudeAction = dialog.querySelector<HTMLButtonElement>('[data-testid="install-cloud-action-claude-code"]');
      assert.equal(codexAction?.textContent?.trim(), "安装");
      assert.equal(codexAction?.disabled, false);
      assert.equal(codexAction?.getAttribute("aria-expanded"), null);
      assert.equal(claudeAction?.textContent?.trim(), "安装");
      assert.equal(claudeAction?.disabled, false);
      assert.equal(
        dialog.querySelector('[data-testid^="install-inline-confirm-"]'),
        null,
        "Targeted computer install dialog must never show the create-new-computer inline confirm",
      );

      const tip = dialog.querySelector<HTMLElement>('[data-testid="install-cross-machine-tip"]');
      assert.ok(tip, "Expected just-in-time cross-machine tip when account already has installed Agents");
      assert.ok(tip.textContent?.includes("Codex 在这台电脑上已经能用"));
      assert.equal(
        dialog.querySelector<HTMLButtonElement>('[data-testid="install-cloud-action-codex"]')?.textContent?.trim(),
        "安装",
        "Computer-scoped install dialog must never show 安装第 N 个",
      );

      // Clicking "安装" on a computer without Agents never spawns a separate new cloud computer
      createCalls.length = 0;
      await act(async () => {
        codexAction?.click();
      });
      assert.deepEqual(createCalls, []);
      assert.ok(dialog.querySelector('[role="alert"]'));

      // Clicking "知道了，先不装" closes the dialog cleanly
      const skipBtn = tip.querySelector<HTMLButtonElement>('[data-testid="install-cross-machine-tip-skip"]');
      assert.ok(skipBtn);
      await act(async () => {
        skipBtn.click();
      });
      assert.equal(document.body.querySelector('[data-testid="install-agent-dialog"]'), null);

      // When the account has 0 installed Agents, the cross-machine tip must not appear
      await act(async () => {
        management.store.agentsByComputer = {};
      });
      await act(async () => {
        trigger.click();
      });
      const dialogWhenEmpty = document.body.querySelector<HTMLElement>('[data-testid="install-agent-dialog"]');
      assert.ok(dialogWhenEmpty);
      assert.equal(dialogWhenEmpty.querySelector('[data-testid="install-cross-machine-tip"]'), null);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("shows Agent skeleton instead of Install Agent card while Agents are still loading on existing computers", async () => {
    const computer = makeComputer({ computerId: "h-loading", name: "云电脑 1" });
    const management = makeManagement([computer], {});
    (management.store.directory as { phase: string }).phase = "loading";
    activeManagement = management;

    const cloudWorkspace = {
      computerId: "ws-loading",
      name: "云电脑 2",
      kind: "cloud",
      status: "ready",
    };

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
              ComputersPage,
              {
                management,
                onOpenAssistantSettings: () => {},
              },
              ({
                renderComputerAgents,
                renderWorkspaceAgents,
              }: {
                renderComputerAgents: (target: unknown) => unknown;
                renderWorkspaceAgents: (ws: unknown, name: string) => unknown;
              }) =>
                h(
                  "div",
                  null,
                  renderComputerAgents(computer),
                  renderWorkspaceAgents(cloudWorkspace, "云电脑 2"),
                ),
            ),
          ),
        );
      });

      const computerPanel = container.querySelector<HTMLElement>(
        '[data-testid="unified-computer-agents-h-loading"]',
      );
      assert.ok(computerPanel);
      assert.ok(
        computerPanel.querySelector('[role="status"][aria-busy="true"]'),
        "Expected Agent skeleton while Agent directory is loading even when computer already exists",
      );
      assert.equal(
        computerPanel.querySelector('[data-testid="unified-computer-install-agent-h-loading"]'),
        null,
        "Must not flash Install Agent card before Agents finish loading",
      );

      const workspacePanel = container.querySelector<HTMLElement>(
        '[data-testid="unified-workspace-agents-ws-loading"]',
      );
      assert.ok(workspacePanel);
      assert.ok(
        workspacePanel.querySelector('[role="status"][aria-busy="true"]'),
        "Expected Agent skeleton for cloud workspace while Agent directory is loading",
      );
      assert.equal(
        workspacePanel.querySelector('[data-testid="unified-workspace-install-agent-ws-loading"]'),
        null,
        "Must not flash Install Agent card on cloud workspace before Agents finish loading",
      );

      // Once directory settles as ready with 0 Agents, the dashed Install Agent card appears
      await act(async () => {
        (management.store.directory as { phase: string }).phase = "ready";
      });
      assert.equal(computerPanel.querySelector('[role="status"][aria-busy="true"]'), null);
      assert.ok(
        computerPanel.querySelector('[data-testid="unified-computer-install-agent-h-loading"]'),
      );
      assert.equal(workspacePanel.querySelector('[role="status"][aria-busy="true"]'), null);
      assert.ok(
        workspacePanel.querySelector('[data-testid="unified-workspace-install-agent-ws-loading"]'),
      );
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("holds Agent skeleton while primary router profile is loading so the primary Agent lands first without jumping", async () => {
    const computer = makeComputer({ computerId: "h-order", name: "云电脑 1" });
    const management = makeManagement([computer], {
      "h-order": {
        "claude-code": makeAgentEntry("installed"),
        codex: makeAgentEntry("installed"),
        antigravity: makeAgentEntry("installed"),
      },
    });
    activeManagement = management;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    const renderPage = async (assistantRouterAgents: {
      primary: { computerId: string; agentKey: string } | null;
      backup: { computerId: string; agentKey: string } | null;
      loading?: boolean;
    }) => {
      await act(async () => {
        root.render(
          h(
            MemoryRouter,
            { initialEntries: ["/workbench/computers"] },
            h(
              ComputersPage,
              {
                management,
                assistantRouterAgents,
                onOpenAssistantSettings: () => {},
              },
              ({ renderComputerAgents }: { renderComputerAgents: (target: unknown) => unknown }) =>
                renderComputerAgents(computer),
            ),
          ),
        );
      });
    };

    try {
      await renderPage({ primary: null, backup: null, loading: true });
      const panel = container.querySelector<HTMLElement>(
        '[data-testid="unified-computer-agents-h-order"]',
      );
      assert.ok(panel);
      assert.ok(
        panel.querySelector('[role="status"][aria-busy="true"]'),
        "Expected Agent skeleton while primary router profile is loading",
      );
      assert.equal(
        panel.querySelectorAll('[data-testid="agent-card"]').length,
        0,
        "Must not paint unordered Agent cards before primary router profile settles",
      );

      await renderPage({
        primary: { computerId: "h-order", agentKey: "antigravity" },
        backup: null,
      });
      assert.equal(panel.querySelector('[role="status"][aria-busy="true"]'), null);
      const cards = Array.from(panel.querySelectorAll<HTMLElement>('[data-testid="agent-card"]'));
      assert.equal(cards.length, 3);
      assert.equal(cards[0]?.getAttribute("data-agent-key"), "antigravity");
      assert.equal(cards[0]?.getAttribute("data-assistant-role"), "primary");
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("counts shared Agents by instance while deduplicating kinds, keeps sleeping Cloud Computers, and leaves out an offline Mac and signed-out Agents", () => {
    const byKey = (left: string, right: string) => left.localeCompare(right);
    const agents = {
      "cloud-1": { codex: makeAgentEntry("installed"), "claude-code": makeAgentEntry("installed") },
      "cloud-2": {
        codex: makeAgentEntry("installed"),
        grok: makeAgentEntry("installed", { account: "signed_out" }),
      },
      mac: { antigravity: makeAgentEntry("installed") },
    };
    const computers = (macStatus: string) => [
      { computerId: "cloud-1", kind: "cloud", status: "paused" },
      { computerId: "cloud-2", kind: "cloud", status: "ready" },
      { computerId: "mac", kind: "local", status: macStatus },
    ];

    const online = sharedAgents(computers("ready"), agents, byKey);
    assert.deepEqual(online.agentKeys, ["antigravity", "claude-code", "codex"]);
    assert.equal(online.count, 4);
    assert.equal(online.someOffline, false);

    const offline = sharedAgents(computers("offline"), agents, byKey);
    assert.deepEqual(offline.agentKeys, ["claude-code", "codex"]);
    assert.equal(offline.count, 3);
    assert.deepEqual(offline.hosts, [
      { computerId: "cloud-1", agentKeys: ["claude-code", "codex"] },
      { computerId: "cloud-2", agentKeys: ["codex"] },
    ]);
    assert.equal(offline.someOffline, true);
    assert.deepEqual(sharedAgents(computers("ready"), {}, byKey).agentKeys, []);
    assert.equal(sharedAgents(computers("ready"), {}, byKey).count, 0);
  });

  it("counts a sleeping computer's unobserved official account, and leaves out Agents on a lost or failed computer", () => {
    const byKey = (left: string, right: string) => left.localeCompare(right);
    const unobserved = {
      ...makeAgentEntry("installed", { account: "unknown" }),
      sourceSummary: [{ modelSourceId: "official", name: "Codex", kind: "official_subscription" as const }],
    };
    const agents = { asleep: { codex: unobserved }, broken: { grok: makeAgentEntry("installed") } };

    for (const status of ["lost", "failed"]) {
      const shared = sharedAgents(
        [
          { computerId: "asleep", kind: "cloud", status: "paused" },
          { computerId: "broken", kind: "cloud", status },
        ],
        agents,
        byKey,
      );
      assert.deepEqual(shared.hosts, [{ computerId: "asleep", agentKeys: ["codex"] }]);
      assert.equal(shared.someOffline, true);
    }
  });

  it("renders onboarding progress steps without a top-strip sign-in button while installed Agents await authentication", async () => {
    const management = makeManagement(
      [makeComputer({ computerId: "h-1" })],
      {
        "h-1": {
          "claude-code": makeAgentEntry("installed", {
            availabilityStatus: "unavailable",
            account: "signed_out",
          }),
          codex: makeAgentEntry("installed", {
            availabilityStatus: "unavailable",
            account: "signed_out",
          }),
        },
      },
    );

    activeManagement = management;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const renderUnified = async () => {
      await act(async () => {
        root.render(
          h(
            MemoryRouter,
            { initialEntries: ["/workbench/computers"] },
            h(
              AssistantRoutingPreferenceDialogProvider,
              {},
              h(
                ComputersPage,
                {
                  management,
                  onOpenAssistantSettings: () => {},
                },
                ({ topAlerts }: { topAlerts: unknown }) =>
                  h("div", { "data-testid": "top-alerts-slot" }, topAlerts as never),
              ),
            ),
          ),
        );
      });
    };

    await renderUnified();
    try {
      const strip = container.querySelector('[data-testid="computers-onboarding-progress"]');
      assert.ok(strip);
      assert.equal(
        strip.querySelector('[data-testid="computers-onboarding-step-create-computer"]')?.getAttribute("data-state"),
        "done",
      );
      assert.equal(
        strip.querySelector('[data-testid="computers-onboarding-step-install-agent"]')?.getAttribute("data-state"),
        "done",
      );
      assert.equal(
        strip.querySelector('[data-testid="computers-onboarding-step-login-agent"]')?.getAttribute("data-state"),
        "active",
      );
      assert.equal(
        container.querySelector('[data-testid="computers-onboarding-login-btn"]'),
        null,
        "Top onboarding strip must not render a redundant 去登录 button above individual Agent cards",
      );

      // Once an Agent signs in and becomes ready, the return-to-doko strip still appears cleanly.
      await act(async () => {
        management.store.agentsByComputer["h-1"]!["claude-code"]!.management.account = "signed_in";
        management.store.agentsByComputer["h-1"]!["claude-code"]!.availability.status = "available";
      });
      await renderUnified();
      assert.equal(container.querySelector('[data-testid="computers-onboarding-progress"]'), null);
      assert.ok(container.querySelector('[data-testid="computers-onboarding-return-doko"]'));
      assert.ok(container.querySelector('[data-testid="computers-onboarding-return-btn"]'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});
