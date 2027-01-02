import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio";
import {
  assistantRouterAgentsFromProfile,
  resolveActiveRouterTarget,
  resolveAssistantAgentRole,
  type AssistantAgentRole,
} from "../domain/assistantRole.ts";
import type { Computer, ManagedAgent, ManagedAgentState } from "../contract.ts";
import type { AgentAccountState, AgentSourcesState } from "../domain/models.ts";

describe("assistantRole helpers", () => {
  it("extracts primary and backup agents on the same computer and avoids duplicating backup when same agent", () => {
    assert.equal(assistantRouterAgentsFromProfile(null), null);
    assert.equal(assistantRouterAgentsFromProfile({ computerId: "", agentKey: "codex" }), null);

    const distinct = assistantRouterAgentsFromProfile({
      computerId: "computer-1",
      agentKey: "codex",
      backup: { agentKey: "antigravity" },
    });
    assert.deepEqual(distinct, {
      primary: { computerId: "computer-1", agentKey: "codex" },
      backup: { computerId: "computer-1", agentKey: "antigravity" },
    });

    assert.deepEqual(
      assistantRouterAgentsFromProfile({
        computerId: "computer-1",
        agentKey: "codex",
        backup: { computerId: "computer-2", agentKey: "codex" },
      }),
      {
        primary: { computerId: "computer-1", agentKey: "codex" },
        backup: { computerId: "computer-2", agentKey: "codex" },
      },
      "the same Agent on another computer is a separate backup",
    );

    const sameAgentBackup = assistantRouterAgentsFromProfile({
      computerId: "computer-1",
      agentKey: "codex",
      backup: { agentKey: "codex" },
    });
    assert.deepEqual(sameAgentBackup, {
      primary: { computerId: "computer-1", agentKey: "codex" },
      backup: null,
    });
  });

  it("resolves primary, backup, and null roles with primary taking precedence", () => {
    const routerAgents = {
      primary: { computerId: "computer-1", agentKey: "codex" },
      backup: { computerId: "computer-1", agentKey: "antigravity" },
    };
    assert.equal(
      resolveAssistantAgentRole({ computerId: "computer-1", agentKey: "codex" }, routerAgents),
      "primary",
    );
    assert.equal(
      resolveAssistantAgentRole({ computerId: "computer-1", agentKey: "antigravity" }, routerAgents),
      "backup",
    );
    assert.equal(
      resolveAssistantAgentRole({ computerId: "computer-1", agentKey: "claude-code" }, routerAgents),
      null,
    );
    assert.equal(
      resolveAssistantAgentRole({ computerId: "computer-2", agentKey: "codex" }, routerAgents),
      null,
    );
    assert.equal(
      resolveAssistantAgentRole(
        { computerId: "computer-1", agentKey: "codex" },
        {
          primary: { computerId: "computer-1", agentKey: "codex" },
          backup: { computerId: "computer-1", agentKey: "codex" },
        },
      ),
      "primary",
    );
  });

  it("follows the main conversation across agents and computers without changing the saved target", () => {
    const primary = { computerId: "cloud", agentKey: "claude-code" };
    const backup = { computerId: "cloud", agentKey: "codex" };
    const local = { computerId: "mac", agentKey: "codex" };
    for (const currentMain of [backup, local, primary, null]) {
      const agents = { primary, backup, currentMain };
      const marked = [primary, backup, local].filter(ref => resolveAssistantAgentRole(ref, agents) === "primary");
      if (!currentMain) assert.equal(resolveAssistantAgentRole(primary, agents), "configured");
      assert.deepEqual(marked, currentMain ? [currentMain] : []);
      assert.equal(resolveActiveRouterTarget(primary, agents)?.kind, "primary");
      assert.equal(resolveActiveRouterTarget(backup, agents), null);
    }
  });

  it("resolves the active router target with saved primary taking precedence over draft", () => {
    const primary = { computerId: "computer-1", agentKey: "codex" };
    const draft = { computerId: "computer-1", agentKey: "antigravity", modelSourceId: "src-draft" };
    assert.deepEqual(
      resolveActiveRouterTarget(primary, {
        primary,
        backup: null,
        primaryModelSourceId: "src-1",
        draft,
      }),
      { kind: "primary", modelSourceId: "src-1" },
    );
    assert.equal(
      resolveActiveRouterTarget(draft, { primary, backup: null, primaryModelSourceId: "src-1", draft }),
      null,
    );
    assert.deepEqual(
      resolveActiveRouterTarget(draft, { primary: null, backup: null, draft }),
      { kind: "draft", modelSourceId: "src-draft" },
    );
    assert.equal(resolveActiveRouterTarget(primary, { primary: null, backup: null, draft }), null);
  });
});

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
  "getComputedStyle",
  "requestAnimationFrame",
  "cancelAnimationFrame",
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
(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function getDokodLocale(){return 'zh-CN';} export function subscribeDokodLocale(){return ()=>{};} export function useDokodI18n(){return {t, locale:'zh-CN'};} export function ensureI18nNamespaces(){return Promise.resolve();} export function formatLocaleDateTime(v){return String(v ?? '');} export function formatLocaleTime(v){return String(v ?? '');} export function formatLocaleNumber(v){return String(v ?? '');} export function compareLocaleStrings(a,b){return String(a).localeCompare(String(b));}";
const SOUND_STUB_URL = "data:text/javascript,export function playUiSound(){}";
const QUICK_TOOLTIP_STUB_URL =
  "data:text/javascript,export function QuickTooltip({ label, children }){ return globalThis.__TEST_REACT__.cloneElement(children, { 'data-tooltip': typeof label === 'string' ? label : '' }); }";
const CHAT_LAYOUT_STUB_URL =
  "data:text/javascript,export function AgentTileAvatar({ label }){ return globalThis.__TEST_REACT__.createElement('span', { 'data-avatar': label }); }";

const stubWorkbenchStore = proxy({
});
const stubManagementStore = proxy({
  sources: [],
  directory: {},
  agentsByComputer: {},
});
const stubComputerDirectoryStore = proxy({
  directory: { phase: "ready", synced: true, refreshing: false, error: "", computers: [] },
});

const ASSISTANT_PRES_STUB_URL =
  "data:text/javascript,export function RouterMigrationSection(){return null;} export function routerMigrationCandidateKey(c){return String(c);}";

const DI_STUB_URL = `data:text/javascript,${encodeURIComponent(`
  export function createDecorator(id) {
    return { toString: () => String(id) };
  }
  export function InstantiationContext({ children }) { return children; }
  const routerMigrationStub = {
    candidatesForAgentUninstall: () => [],
    inspectAgentOwnership: async () => ({ status: "unaffected" }),
    notifyRouterEnvironmentChanged: () => {},
  };
  const workbenchStub = {
    get store() { return globalThis.__TEST_WORKBENCH_STORE__; },
    management: {
      get store() { return globalThis.__TEST_MANAGEMENT_STORE__; },
    },
  };
  const computerDirectoryStub = {
    get store() { return globalThis.__TEST_COMPUTER_DIRECTORY_STORE__; },
  };
  export function useService(token) {
    const id = String(token?.toString?.() ?? token);
    if (id.includes("computer-directory")) {
      return computerDirectoryStub;
    }
    if (id.includes("router-migration")) {
      return routerMigrationStub;
    }
    return workbenchStub;
  }
`)}`;

(globalThis as Record<string, unknown>).__TEST_WORKBENCH_STORE__ = stubWorkbenchStore;
(globalThis as Record<string, unknown>).__TEST_MANAGEMENT_STORE__ = stubManagementStore;
(globalThis as Record<string, unknown>).__TEST_COMPUTER_DIRECTORY_STORE__ = stubComputerDirectoryStore;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@dokod/infra/di") {
      return { url: DI_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/sound") {
      return { url: SOUND_STUB_URL, shortCircuit: true };
    }
    if (specifier === "../../../shared/QuickTooltip") {
      return { url: QUICK_TOOLTIP_STUB_URL, shortCircuit: true };
    }
    if (specifier === "../../../shared/chat/ChatLayout") {
      return { url: CHAT_LAYOUT_STUB_URL, shortCircuit: true };
    }
    if (specifier === "../../assistant/presentation/RouterMigrationSection") {
      return { url: ASSISTANT_PRES_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [
        `${base.href}.tsx`,
        `${base.href}.ts`,
        `${base.href}/index.tsx`,
        `${base.href}/index.ts`,
      ]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const parsed = new URL(url);
      if (
        parsed.pathname.endsWith(".css") ||
        parsed.pathname.endsWith(".svg") ||
        parsed.pathname.endsWith(".png") ||
        parsed.pathname.endsWith(".webp") ||
        parsed.pathname.endsWith(".gif")
      ) {
        return { format: "module", source: "export default '';", shortCircuit: true };
      }
      if (
        (parsed.pathname.endsWith(".tsx") || parsed.pathname.endsWith(".ts")) &&
        !parsed.pathname.includes("/node_modules/")
      ) {
        const filePath = fileURLToPath(parsed);
        const source = readFileSync(filePath, "utf8");
        const transformed = esbuild.transformSync(source, {
          loader: parsed.pathname.endsWith(".tsx") ? "tsx" : "ts",
          jsx: "automatic",
          format: "esm",
          sourcefile: filePath,
          target: "es2022",
        });
        return { format: "module", source: transformed.code, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});

const ReactMod = await import("react");
(globalThis as Record<string, unknown>).__TEST_REACT__ = ReactMod;
const { act, createElement: h } = ReactMod;
const { createRoot } = await import("react-dom/client");
const { AgentCard, AgentConfigDrawer } = await import("./AgentCard.tsx");

function createStubComputer(overrides: Partial<Computer> = {}): Computer {
  return {
    computerId: "computer-1",
    name: "Cloud 1",
    kind: "cloud",
    status: "ready",
    startupErrorCode: "",
    ...overrides,
  } as Computer;
}

function createStubManagedAgent(overrides?: {
  agentKey?: string;
  label?: string;
  state?: ManagedAgentState["management"]["state"];
  availability?: ManagedAgentState["availability"];
  accountStatus?: AgentAccountState["status"];
  loginMethods?: AgentAccountState["loginMethods"];
  loginState?: "pending" | null;
}): ManagedAgent {
  const store = proxy<ManagedAgentState>({
    sourceSummary: [
      { modelSourceId: "src-1", kind: "official_subscription", name: "Official" },
    ],
    management: {
      state: overrides?.state ?? "installed",
      errorCode: "",
      adapterDigest: "sha256:abc",
      version: "1.0.0",
      agentVersion: "1.0.0",
      upgradeAvailable: false,
      availableVersion: "",
      availableAgentVersion: "",
      account: overrides?.accountStatus ?? "signed_in",
    },
    availability: overrides?.availability ?? { status: "available", reason: "" },
    operation: { phase: "idle", kind: "" },
    action: null,
    agentBusy: null,
    error: "",
  });

  const accountStore = proxy<AgentAccountState>({
    status: overrides?.accountStatus ?? "signed_in",
    accountLabel: "alice@example.com",
    plan: "pro",
    loginMethods: overrides?.loginMethods ?? [],
    refreshing: false,
    error: "",
    mutationError: null,
    errorCode: "",
    unsupported: false,
    busy: "",
    login:
      overrides?.loginState === "pending"
        ? {
            id: "login-1",
            state: "pending",
            phase: "waiting_browser",
            methodKind: "browser",
            verificationUri: "https://example.test/auth",
            userCode: "",
          }
        : null,
    agentBusy: null,
    usageLimits: null,
    usageRefreshing: false,
    usageError: "",
  });

  const sourcesStore = proxy<AgentSourcesState>({
    phase: "ready",
    refreshing: false,
    sources: [],
    modelCatalogs: {},
    error: "",
    errorCode: "",
    busy: false,
  });

  return {
    ref: { computerId: "computer-1", agentKey: overrides?.agentKey ?? "codex" },
    label: overrides?.label ?? "Codex",
    store,
    account: {
      store: accountStore,
      terminal: {} as ManagedAgent["account"]["terminal"],
      refresh: async () => {},
      startDefaultLogin: async () => {},
      startLogin: async () => {},
      refreshLogin: async () => {},
      submitCode: async () => false,
      cancelLogin: async () => {},
      logout: async () => {},
      interrupt: async () => {},
      dismissAgentBusy: () => {},
      refreshUsageLimits: async () => {},
      suspend: () => {},
    },
    sources: {
      store: sourcesStore,
      canMutate: () => true,
      refreshConfiguration: async () => {},
      refresh: async () => {},
      refreshModels: async () => {},
      readSources: async () => [],
      readModels: async () => null,
      seedSources: () => {},
      seedModelCatalog: () => {},
      bind: async () => true,
      unbind: async () => true,
      save: async () => true,
      clearError: () => {},
    },
    observe: () => () => {},
    watch: () => () => {},
    install: async () => {},
    uninstall: async () => {},
    upgrade: async () => {},
    retry: async () => {},
    interrupt: async () => {},
    dismissAgentBusy: () => {},
  };
}

async function renderCard(options: {
  managed?: ManagedAgent;
  assistantRole?: AssistantAgentRole | null;
  computer?: Partial<Computer>;
  agentKey?: string;
  label?: string;
  state?: ManagedAgentState["management"]["state"];
  availability?: ManagedAgentState["availability"];
  accountStatus?: AgentAccountState["status"];
  loginMethods?: AgentAccountState["loginMethods"];
  loginState?: "pending" | null;
  onOpenConfig?: (options?: { startOfficialLogin?: boolean; focusOfficial?: boolean }) => void;
  onOpenAssistantSettings?: () => void;
  onSwitchPrimaryAgent?: (() => void) | null;
  onPreloadPrimaryAgent?: () => void;
}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      h(AgentCard, {
        computer: createStubComputer(options.computer),
        computerName: "Cloud 1",
        managed:
          options.managed ??
          createStubManagedAgent({
            agentKey: options.agentKey,
            label: options.label,
            state: options.state,
            availability: options.availability,
            accountStatus: options.accountStatus,
            loginMethods: options.loginMethods,
            loginState: options.loginState,
          }),
        directoryReady: true,
        focused: false,
        assistantRole: options.assistantRole ?? null,
        onOpenConfig: options.onOpenConfig ?? (() => {}),
        onOpenAssistantSettings: options.onOpenAssistantSettings,
        onSwitchPrimaryAgent: options.onSwitchPrimaryAgent,
        onPreloadPrimaryAgent: options.onPreloadPrimaryAgent,
      }),
    );
  });
  return {
    container,
    cleanup: async () => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

it("closes the upgrade confirmation when the native offer disappears", async (t) => {
  const managed = createStubManagedAgent();
  const management = managed.store.management;
  Object.assign(management, {
    upgradeAvailable: true,
    availableAgentVersion: "1.1.0",
    availableVersion: "2.0.0",
  });
  const { container, cleanup } = await renderCard({ managed });
  t.after(cleanup);
  const trigger = container.querySelector('[aria-label="computers.management.card.moreActionsAria"]');
  assert.ok(trigger);
  await act(async () => {
    trigger.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  const item = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
    .find((node) => node.textContent?.includes("computers.management.card.upgradeToVersion"));
  assert.ok(item);
  await act(async () => {
    item.click();
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  assert.match(document.body.textContent ?? "", /upgradeConfirmTitleWithVersion/);
  await act(async () => {
    Object.assign(management, { agentVersion: "1.1.0", upgradeAvailable: false });
  });
  assert.doesNotMatch(document.body.textContent ?? "", /upgradeConfirm/);
});

describe("AgentCard status and doko role badge", () => {
  it("keeps top-right status silent when available and aligns doko primary badge to the right end of the header", async () => {
    const { container, cleanup } = await renderCard({
      agentKey: "codex",
      label: "Codex",
      assistantRole: "primary",
    });
    try {
      assert.equal(container.querySelector(".dokod-agent-head-status"), null);

      const titleGroup = container.querySelector<HTMLElement>(".dokod-agent-title-group");
      assert.ok(titleGroup);
      const title = titleGroup.querySelector<HTMLElement>("h3.dokod-agent-title");
      assert.ok(title);
      assert.equal(title.textContent?.trim(), "Codex");
      assert.equal(titleGroup.querySelector(".dokod-agent-doko-badge"), null);

      const headEnd = container.querySelector<HTMLElement>(".dokod-agent-head .dokod-agent-head-end");
      assert.ok(headEnd);
      const badge = headEnd.querySelector<HTMLElement>(".dokod-agent-doko-badge");
      assert.ok(badge);
      assert.equal(badge.dataset.dokoRole, "primary");
      assert.equal(badge.textContent?.trim(), "computers.management.card.dokoPrimaryBadge");
      assert.equal(badge.dataset.tooltip, "computers.management.card.dokoPrimaryTooltip");
    } finally {
      await cleanup();
    }
  });

  it("keeps top-right status silent when available and aligns doko backup badge to the right end of the header", async () => {
    const { container, cleanup } = await renderCard({
      agentKey: "antigravity",
      label: "Antigravity",
      assistantRole: "backup",
    });
    try {
      assert.equal(container.querySelector(".dokod-agent-head-status"), null);
      const headEnd = container.querySelector<HTMLElement>(".dokod-agent-head .dokod-agent-head-end");
      assert.ok(headEnd);
      const badge = headEnd.querySelector<HTMLElement>(".dokod-agent-doko-badge");
      assert.ok(badge);
      assert.equal(badge.dataset.dokoRole, "backup");
      assert.equal(badge.textContent?.trim(), "computers.management.card.dokoBackupBadge");
      assert.equal(badge.dataset.tooltip, "computers.management.card.dokoBackupTooltip");
    } finally {
      await cleanup();
    }
  });

  it("keeps top-right status silent with no doko role badge for regular available agents", async () => {
    const { container, cleanup } = await renderCard({
      agentKey: "claude-code",
      label: "Claude Code",
      assistantRole: null,
    });
    try {
      assert.equal(container.querySelector(".dokod-agent-head-status"), null);
      assert.equal(container.querySelector(".dokod-agent-doko-badge"), null);
    } finally {
      await cleanup();
    }
  });

  it("retains the doko role badge at the right end and keeps top-right status silent when computer is sleeping", async () => {
    const { container, cleanup } = await renderCard({
      agentKey: "codex",
      label: "Codex",
      assistantRole: "primary",
      computer: { status: "paused" },
    });
    try {
      assert.equal(container.querySelector(".dokod-agent-head-status"), null);

      const badge = container.querySelector<HTMLElement>(".dokod-agent-head-end .dokod-agent-doko-badge");
      assert.ok(badge);
      assert.equal(badge.dataset.dokoRole, "primary");
    } finally {
      await cleanup();
    }
  });

  it("surfaces unavailable reason as a compact amber dot with aria-label and detail tooltip in top-right status", async () => {
    const { container, cleanup } = await renderCard({
      agentKey: "codex",
      label: "Codex",
      availability: { status: "unavailable", reason: "credential_missing" },
    });
    try {
      const statusEl = container.querySelector<HTMLElement>(".dokod-agent-head-status [role='status']");
      assert.ok(statusEl);
      assert.equal(statusEl.dataset.tone, "warn");
      assert.equal(statusEl.textContent?.trim(), "");
      assert.ok(statusEl.querySelector(".dokod-agent-status-dot--warn"));
      assert.equal(
        statusEl.getAttribute("aria-label"),
        "computers.management.card.unavailableWithReason",
      );
      assert.equal(
        statusEl.dataset.tooltip,
        "computers.management.card.unavailableReasons.credentialMissingDetail",
      );
    } finally {
      await cleanup();
    }
  });

  it("omits top-right status during installation and failed states because the card body carries them", async () => {
    const installing = await renderCard({
      agentKey: "codex",
      label: "Codex",
      state: "installing",
    });
    try {
      assert.equal(installing.container.querySelector(".dokod-agent-head-status"), null);
    } finally {
      await installing.cleanup();
    }

    const failed = await renderCard({
      agentKey: "codex",
      label: "Codex",
      state: "failed",
    });
    try {
      assert.equal(failed.container.querySelector(".dokod-agent-head-status"), null);
    } finally {
      await failed.cleanup();
    }
  });

  it("says a refused install left the Agent uninstalled, why, and installs it again", async () => {
    let retries = 0;
    const managed = { ...createStubManagedAgent({ state: "not_installed" }), retry: async () => { retries += 1; } };
    (managed.store as { error: string }).error = "time is used up";
    const { container, cleanup } = await renderCard({ managed });
    try {
      const alerts = container.querySelectorAll('[role="alert"]');
      assert.equal(alerts.length, 1);
      assert.equal(alerts[0].textContent, "time is used up");
      assert.match(container.textContent ?? "", /installation\.status\.notInstalled/);
      const button = Array.from(container.querySelectorAll("button")).find((node) => node.textContent === "common.actions.retry");
      assert.ok(button);
      await act(async () => button.click());
      assert.equal(retries, 1);
    } finally {
      await cleanup();
    }
  });

  it("omits the doko role badge when the agent is not installed", async () => {
    const { container, cleanup } = await renderCard({
      agentKey: "codex",
      label: "Codex",
      assistantRole: "primary",
      state: "not_installed",
    });
    try {
      assert.equal(container.querySelector(".dokod-agent-doko-badge"), null);
    } finally {
      await cleanup();
    }
  });

  it("renders interactive primary badge that swaps to switch-primary on hover and opens assistant settings without opening config", async () => {
    let openedConfig = 0;
    let openedAssistantSettings = 0;
    const { container, cleanup } = await renderCard({
      agentKey: "antigravity",
      label: "Antigravity",
      assistantRole: "primary",
      onOpenConfig: () => {
        openedConfig += 1;
      },
      onOpenAssistantSettings: () => {
        openedAssistantSettings += 1;
      },
    });
    try {
      const badge = container.querySelector<HTMLButtonElement>("button.dokod-agent-doko-badge");
      assert.ok(badge);
      assert.equal(badge.dataset.dokoRole, "primary");
      assert.equal(
        badge.querySelector(".dokod-agent-doko-badge__resting")?.textContent?.trim(),
        "computers.management.card.dokoPrimaryBadge",
      );
      assert.equal(
        badge.querySelector(".dokod-agent-doko-badge__hover")?.textContent?.trim(),
        "computers.management.card.dokoSwitchPrimaryBadge",
      );
      await act(async () => {
        badge.click();
      });
      assert.equal(openedAssistantSettings, 1);
      assert.equal(openedConfig, 0);
    } finally {
      await cleanup();
    }
  });

  it("prefers in-place onSwitchPrimaryAgent over onOpenAssistantSettings when clicking the primary badge and preloads on focus", async () => {
    let openedSettings = 0;
    let openedPrimaryDialog = 0;
    let preloaded = 0;
    const { container, cleanup } = await renderCard({
      agentKey: "codex",
      label: "Codex",
      assistantRole: "primary",
      onOpenAssistantSettings: () => {
        openedSettings += 1;
      },
      onSwitchPrimaryAgent: () => {
        openedPrimaryDialog += 1;
      },
      onPreloadPrimaryAgent: () => {
        preloaded += 1;
      },
    });
    try {
      const badge = container.querySelector<HTMLButtonElement>("button.dokod-agent-doko-badge");
      assert.ok(badge);
      await act(async () => {
        badge.focus();
        badge.click();
      });
      assert.equal(preloaded >= 1, true);
      assert.equal(openedPrimaryDialog, 1);
      assert.equal(openedSettings, 0);
    } finally {
      await cleanup();
    }

    const disabled = await renderCard({
      agentKey: "codex",
      label: "Codex",
      assistantRole: "primary",
      onOpenAssistantSettings: () => {
        openedSettings += 1;
      },
      onSwitchPrimaryAgent: null,
    });
    try {
      assert.equal(disabled.container.querySelector("button.dokod-agent-doko-badge"), null);
      assert.ok(disabled.container.querySelector('[data-doko-role="primary"]'));
    } finally {
      await disabled.cleanup();
    }
  });

  it("renders interactive backup badge keeping backup label and triggers onSwitchPrimaryAgent without opening config", async () => {
    let openedConfig = 0;
    let openedPrimaryDialog = 0;
    let preloaded = 0;
    const { container, cleanup } = await renderCard({
      agentKey: "codex",
      label: "Codex",
      assistantRole: "backup",
      onOpenConfig: () => {
        openedConfig += 1;
      },
      onSwitchPrimaryAgent: () => {
        openedPrimaryDialog += 1;
      },
      onPreloadPrimaryAgent: () => {
        preloaded += 1;
      },
    });
    try {
      const badge = container.querySelector<HTMLButtonElement>("button.dokod-agent-doko-badge");
      assert.ok(badge);
      assert.equal(badge.dataset.dokoRole, "backup");
      assert.equal(badge.textContent?.trim(), "computers.management.card.dokoBackupBadge");
      assert.equal(badge.querySelector(".dokod-agent-doko-badge__hover"), null);
      await act(async () => {
        badge.focus();
        badge.click();
      });
      assert.equal(preloaded >= 1, true);
      assert.equal(openedPrimaryDialog, 1);
      assert.equal(openedConfig, 0);
    } finally {
      await cleanup();
    }
  });
});

it("leaves no-source to the sign-in chip while the only official source is signed out", async () => {
  for (const accountStatus of ["signed_out", "signed_in"] as const) {
    const { container, cleanup } = await renderCard({
      accountStatus,
      loginMethods: [{ id: "google_authorization_code", kind: "authorization_code" }],
    });
    try {
      assert.equal(Boolean(container.querySelector(".dokod-agent-signin-pill")), accountStatus === "signed_out");
      assert.equal(container.querySelectorAll(".dokod-agent-status-dot--warn").length, 0);
    } finally {
      await cleanup();
    }
  }
});

describe("AgentConfigDrawer Direction B header", () => {
  it("renders quiet single-dot status, plain computer and region metadata, and version without capsules or dividers", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const managed = createStubManagedAgent({
      agentKey: "antigravity",
      label: "Antigravity",
      accountStatus: "signed_in",
    });
    const management = {
      store: proxy({
        directory: { phase: "ready", computers: [] },
        sources: [],
        agentsByComputer: {},
      }),
    } as never;

    try {
      await act(async () => {
        root.render(
          h(AgentConfigDrawer, {
            open: true,
            onOpenChange: () => {},
            computer: createStubComputer(),
            computerName: "云电脑 1",
            computerWorkRegion: "us",
            managed,
            management,
          }),
        );
      });

      const dialog = document.body.querySelector<HTMLElement>(".dokod-agent-config-dialog");
      assert.ok(dialog);
      const header = dialog.querySelector<HTMLElement>(".dokod-agent-config-dialog__header");
      assert.ok(header);
      assert.equal(header.querySelector('[data-slot="status-badge"]'), null);
      const status = header.querySelector<HTMLElement>(".dokod-agent-config-dialog__status");
      assert.ok(status);
      assert.equal(status.dataset.tone, "ok");
      assert.ok(status.querySelector('[data-slot="status-dot"]'));
      assert.equal(header.textContent?.includes("computers.management.drawer.installedOn"), false);
      assert.equal(header.textContent?.includes("云电脑 1"), true);
      assert.equal(header.textContent?.includes("common.workRegion.regions.us"), false);
      assert.equal(header.textContent?.includes("v1.0.0"), true);
      assert.equal(header.querySelector('[data-slot="badge"]'), null);
      assert.equal(
        header.querySelector('button[aria-label="computers.management.drawer.headerMoreAria"]'),
        null,
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("does not describe an unknown account as signed out in the login tooltip", async () => {
    const { container, cleanup } = await renderCard({
      accountStatus: "unknown",
      loginMethods: [{ id: "google_authorization_code", kind: "authorization_code" }],
    });
    try {
      const pill = container.querySelector("button.dokod-agent-signin-pill");
      assert.equal(pill?.getAttribute("data-tooltip"), "computers.management.officialAccount.statusUnknown");
    } finally {
      await cleanup();
    }
  });

  it("passes focusOfficial intent when clicking the card sign-in or signing-in pill", async () => {
    const calls: Array<{ startOfficialLogin?: boolean; focusOfficial?: boolean } | undefined> = [];
    const signedOut = await renderCard({
      agentKey: "codex",
      label: "Codex",
      accountStatus: "signed_out",
      loginMethods: [
        { id: "internal", kind: "browser" },
        { id: "external", kind: "browser" },
      ],
      onOpenConfig: (opts) => calls.push(opts),
    });
    try {
      const pill = signedOut.container.querySelector<HTMLButtonElement>("button.dokod-agent-signin-pill");
      assert.ok(pill);
      await act(async () => {
        pill.click();
      });
      assert.deepEqual(calls, [{ startOfficialLogin: true, focusOfficial: true }]);
    } finally {
      await signedOut.cleanup();
    }

    calls.length = 0;
    const pending = await renderCard({
      agentKey: "codex",
      label: "Codex",
      accountStatus: "signed_out",
      loginMethods: [{ id: "external", kind: "browser" }],
      loginState: "pending",
      onOpenConfig: (opts) => calls.push(opts),
    });
    try {
      const pill = pending.container.querySelector<HTMLButtonElement>("button.dokod-agent-signin-pill");
      assert.ok(pill);
      await act(async () => {
        pill.click();
      });
      assert.deepEqual(calls, [{ focusOfficial: true }]);
    } finally {
      await pending.cleanup();
    }
  });

  for (const withUsage of [false, true]) {
    it(`reveals only the truncated official account name ${withUsage ? "with" : "without"} usage`, async (t) => {
      const managed = createStubManagedAgent({ agentKey: "grok", label: "Grok Build" });
      const accountLabel = "averylong.account.for.layout.checks@example.test";
      managed.account.store.accountLabel = accountLabel;
      managed.account.store.plan = "SuperGrok";
      managed.account.store.usageLimits = withUsage
        ? { checkedAt: "", windows: [{ id: "weekly", kind: "weekly", usedPercent: 100, resetsAt: "" }] }
        : null;
      const { container, cleanup } = await renderCard({ managed });
      t.after(cleanup);
      const name = container.querySelector<HTMLElement>('[data-testid="agent-card-official-account-name"]');
      assert.ok(name);
      const usage = container.querySelector('[data-testid="agent-card-usage-pill"]');
      assert.equal(usage !== null, withUsage);
      assert.ok(!name.closest("[title], [data-tooltip]"));

      let width = 300;
      Object.defineProperty(name, "scrollWidth", { value: 290 });
      Object.defineProperty(name, "clientWidth", { get: () => width });
      const focusName = () => act(async () => {
        name.dispatchEvent(new window.FocusEvent("focusin", { bubbles: true }));
      });
      await focusName();
      assert.equal(document.querySelectorAll('[role="tooltip"]').length, 0);
      await act(async () => {
        name.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }));
      });

      width = 150;
      await focusName();
      assert.deepEqual(
        Array.from(document.querySelectorAll('[role="tooltip"]'), (tooltip) => tooltip.textContent),
        [accountLabel],
      );
    });
  }

  it("shows official account name, plan and compact usage when snapshots are available", async () => {
    const withQuota = createStubManagedAgent({ accountStatus: "signed_in" });
    withQuota.store.sourceSummary = [
      { modelSourceId: "official", kind: "official_subscription", name: "Official" },
    ];
    withQuota.account.store.accountLabel = "zhangsan@example.com";
    withQuota.account.store.plan = "max";
    withQuota.account.store.usageLimits = {
      checkedAt: "2026-12-18T05:00:00Z",
      windows: [
        { id: "session-5h", kind: "session", windowMinutes: 300, usedPercent: 82.4, resetsAt: "2026-12-18T10:00:00Z" },
        { id: "weekly-all", kind: "weekly", usedPercent: 61.2, resetsAt: "2026-12-24T00:00:00Z" },
      ],
    };

    const renderedQuota = await renderCard({ managed: withQuota });
    try {
      assert.equal(
        renderedQuota.container.querySelector('[data-testid="agent-card-official-account-name"]')?.textContent,
        "zhangsan@example.com",
      );
      const planPill = renderedQuota.container.querySelector<HTMLElement>('[data-testid="agent-card-official-plan"]');
      assert.equal(planPill?.textContent, "Max");
      assert.equal(planPill?.dataset.tier, "accent");

      const usagePill = renderedQuota.container.querySelector<HTMLElement>('[data-testid="agent-card-usage-pill"]');
      assert.ok(usagePill);
      assert.equal(renderedQuota.container.querySelectorAll('.dokod-agent-source-row [role="status"]').length, 1);
      const items = [...usagePill.querySelectorAll<HTMLElement>(".dokod-agent-usage-item")];
      assert.equal(items.length, 2);
      assert.equal(items[0]?.dataset.level, "warn");
      assert.ok(items[0]?.textContent?.includes("computers.management.officialAccount.usageWindowHoursShort"));
      assert.ok(items[0]?.textContent?.includes("18%"));
      assert.equal(items[0]?.querySelector<HTMLElement>(".dokod-agent-usage-item__track > i")?.style.width, "18%");
      assert.equal(items[1]?.dataset.level, "normal");
      assert.ok(items[1]?.textContent?.includes("39%"));
      assert.equal(items[1]?.querySelector<HTMLElement>(".dokod-agent-usage-item__track > i")?.style.width, "39%");
    } finally {
      await renderedQuota.cleanup();
    }

    const antigravity = createStubManagedAgent({
      agentKey: "antigravity",
      label: "Antigravity",
      accountStatus: "signed_in",
    });
    antigravity.store.sourceSummary = [
      { modelSourceId: "official", kind: "official_subscription", name: "Official" },
    ];
    antigravity.account.store.usageLimits = {
      checkedAt: "2026-12-18T15:49:00Z",
      windows: [
        { id: "3p-5h", kind: "session", scope: "Claude and GPT models", windowMinutes: 300, usedPercent: 0 },
        { id: "3p-weekly", kind: "weekly", scope: "Claude and GPT models", windowMinutes: 10080, usedPercent: 100 },
        { id: "gemini-5h", kind: "session", scope: "Gemini Models", windowMinutes: 300, usedPercent: 9 },
        { id: "gemini-weekly", kind: "weekly", scope: "Gemini Models", windowMinutes: 10080, usedPercent: 45 },
      ],
    };

    const renderedAntigravity = await renderCard({ managed: antigravity });
    try {
      const officialRow = renderedAntigravity.container.querySelector<HTMLElement>(".dokod-agent-source-row--official-stacked");
      assert.ok(officialRow, "Expected official account row with usage meters to use stacked two-line layout");
      const usagePill = renderedAntigravity.container.querySelector<HTMLElement>('[data-testid="agent-card-usage-pill"]');
      assert.ok(usagePill);
      const items = [...usagePill.querySelectorAll<HTMLElement>(".dokod-agent-usage-item")];
      assert.equal(items.length, 2);
      // Reflects main Gemini subscription (91% and 55% left), not exhausted bonus Claude/GPT weekly quota.
      assert.equal(items[0]?.dataset.level, "normal");
      assert.ok(items[0]?.textContent?.includes("computers.management.officialAccount.usageWindowHoursShort"));
      assert.ok(items[0]?.textContent?.includes("91%"));
      assert.equal(items[0]?.querySelector<HTMLElement>(".dokod-agent-usage-item__track > i")?.style.width, "91%");
      assert.equal(items[1]?.dataset.level, "normal");
      assert.ok(items[1]?.textContent?.includes("55%"));
      assert.equal(items[1]?.querySelector<HTMLElement>(".dokod-agent-usage-item__track > i")?.style.width, "55%");
    } finally {
      await renderedAntigravity.cleanup();
    }

    const depleted = createStubManagedAgent({
      agentKey: "antigravity",
      label: "Antigravity",
      accountStatus: "signed_in",
    });
    depleted.store.sourceSummary = [
      { modelSourceId: "official", kind: "official_subscription", name: "Official" },
    ];
    depleted.account.store.usageLimits = {
      checkedAt: "2026-12-18T15:49:00Z",
      windows: [
        { id: "gemini-5h", kind: "session", scope: "Gemini Models", windowMinutes: 300, usedPercent: 100 },
      ],
    };

    const renderedDepleted = await renderCard({ managed: depleted });
    try {
      const item = renderedDepleted.container.querySelector<HTMLElement>(".dokod-agent-usage-item");
      assert.equal(item?.dataset.level, "low");
      assert.ok(item?.textContent?.includes("0%"));
      assert.equal(item?.querySelector<HTMLElement>(".dokod-agent-usage-item__track > i")?.style.width, "0%");
    } finally {
      await renderedDepleted.cleanup();
    }
  });

  for (const [agentKey, label, plan, planLabel] of [
    ["codex", "Codex", "pro", "Pro"],
    ["grok", "Grok Build", "supergrok", "Supergrok"],
  ] as const) {
    it(`shows only the signed-in ${label} account and plan without usage snapshots`, async () => {
      const managed = createStubManagedAgent({ agentKey, label, accountStatus: "signed_in" });
      managed.store.sourceSummary = [
        { modelSourceId: "official", kind: "official_subscription", name: "Official" },
      ];
      managed.account.store.plan = plan;
      managed.account.store.usageLimits = null;

      const { container, cleanup } = await renderCard({ managed });
      try {
        const account = container.querySelector('[data-testid="agent-card-official-account-name"]');
        assert.equal(account?.textContent, "alice@example.com");
        const planPill = container.querySelector<HTMLElement>('[data-testid="agent-card-official-plan"]');
        assert.equal(planPill?.textContent, planLabel);
        assert.equal(planPill?.dataset.tier, undefined);
        assert.equal(container.querySelector('[data-testid="agent-card-usage-pill"]'), null);
        assert.equal(account?.closest(".dokod-agent-source-row")?.textContent, `alice@example.com${planLabel}`);
      } finally {
        await cleanup();
      }
    });
  }

  it("confirms a sign-in once, and not at all while the primary Agent notice covers it", async () => {
    const { toast } = await import("@dokod/ui-system/components/sonner");
    const { primaryConfiguredToastId } = await import("../../../shared/agentSignInToast");
    for (const noticeFor of ["", "claude-code", "codex"]) {
      const covered = noticeFor === "codex";
      const managed = createStubManagedAgent({ agentKey: "codex", label: "Codex", accountStatus: "signed_out" });
      const { cleanup } = await renderCard({ managed });
      try {
        if (noticeFor) {
          toast.success("primary configured", {
            id: primaryConfiguredToastId({ computerId: "computer-1", agentKey: noticeFor }),
          });
        }
        await act(async () => {
          (managed.account.store as { status: string }).status = "signed_in";
          (managed.store.management as { account: string }).account = "signed_in";
        });
        const titles = toast.getToasts().map((item) => "title" in item ? item.title : "");
        assert.equal(titles.includes("computers.management.card.loginSuccessForDoko"), !covered, noticeFor);
        assert.equal(titles.length, noticeFor && !covered ? 2 : 1);
      } finally {
        toast.dismiss();
        await cleanup();
      }
    }
  });

  it("refreshes sources once on official sign-in and adds nothing to the signed-in panel", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const managed = createStubManagedAgent({
      agentKey: "antigravity",
      label: "Antigravity",
      accountStatus: "signed_out",
      loginState: "pending",
    });
    let sourcesRefreshCount = 0;
    managed.sources.refresh = async () => {
      sourcesRefreshCount += 1;
    };
    const management = {
      store: proxy({
        directory: { phase: "ready", computers: [] },
        sources: [],
        agentsByComputer: {},
      }),
    } as never;
    const renderDrawer = (open: boolean) =>
      root.render(
        h(AgentConfigDrawer, {
          open,
          onOpenChange: () => {},
          computer: createStubComputer(),
          computerName: "云电脑 1",
          computerWorkRegion: "us",
          managed,
          management,
          officialTabRequestToken: 1,
          onSwitchToOfficial: async () => ({ ok: true, model: "4 Hydrogen" }),
        }),
      );
    try {
      await act(async () => renderDrawer(true));
      sourcesRefreshCount = 0;

      // Complete official sign-in while drawer is open.
      await act(async () => {
        (managed.account.store as { login: unknown; status: string }).login = null;
        (managed.account.store as { status: string }).status = "signed_in";
        (managed.store.management as { account: string }).account = "signed_in";
      });
      assert.equal(sourcesRefreshCount, 1);
      const panel = document.body.querySelector("section.dokod-official-panel");
      assert.ok(panel?.querySelector(".dokod-official-panel__account"));
      assert.equal(
        panel.querySelector('button[data-variant="default"], button[data-variant="outline"]'),
        null,
        "signing in asks for no further step",
      );
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("omits header unavailable status when sign-in is required or official sign-in is in progress, while keeping real error statuses", async () => {
    const management = {
      store: proxy({
        directory: { phase: "ready", computers: [] },
        sources: [],
        agentsByComputer: {},
      }),
    } as never;

    const renderConfigDialog = async (managed: ManagedAgent) => {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      await act(async () => {
        root.render(
          h(AgentConfigDrawer, {
            open: true,
            onOpenChange: () => {},
            computer: createStubComputer(),
            computerName: "云电脑 1",
            managed,
            management,
          }),
        );
      });
      const header = document.body.querySelector<HTMLElement>(".dokod-agent-config-dialog__header");
      assert.ok(header);
      const status = header.querySelector<HTMLElement>(".dokod-agent-config-dialog__status");
      return {
        header,
        status,
        cleanup: async () => {
          await act(async () => {
            root.unmount();
          });
          container.remove();
        },
      };
    };

    // 1. Signed-out Antigravity waiting for sign-in confirmation (screenshot scenario)
    const verifying = createStubManagedAgent({
      agentKey: "antigravity",
      label: "Antigravity",
      accountStatus: "signed_out",
      availability: { status: "unavailable", reason: "authentication_required" },
      loginState: "pending",
    });
    if (verifying.account.store.login) {
      verifying.account.store.login.phase = "verifying";
    }
    const verifyingView = await renderConfigDialog(verifying);
    try {
      assert.equal(verifyingView.status?.textContent ?? null, null);
    } finally {
      await verifyingView.cleanup();
    }

    // 2. Signed-out idle (not yet started sign-in) for another Agent sharing the same dialog
    const authRequiredIdle = createStubManagedAgent({
      agentKey: "codex",
      label: "Codex",
      accountStatus: "signed_out",
      availability: { status: "unavailable", reason: "authentication_required" },
    });
    const authRequiredIdleView = await renderConfigDialog(authRequiredIdle);
    try {
      assert.equal(authRequiredIdleView.status?.textContent ?? null, null);
    } finally {
      await authRequiredIdleView.cleanup();
    }

    // 3. Official sign-in in progress while availability reports no_source
    const noSourceSigningIn = createStubManagedAgent({
      agentKey: "antigravity",
      label: "Antigravity",
      accountStatus: "signed_out",
      availability: { status: "unavailable", reason: "no_source" },
      loginState: "pending",
    });
    const noSourceSigningInView = await renderConfigDialog(noSourceSigningIn);
    try {
      assert.equal(noSourceSigningInView.status?.textContent ?? null, null);
    } finally {
      await noSourceSigningInView.cleanup();
    }

    // 4. Official sign-in request starting (busy="login") while availability reports no_source
    const noSourceStartingLogin = createStubManagedAgent({
      agentKey: "antigravity",
      label: "Antigravity",
      accountStatus: "signed_out",
      availability: { status: "unavailable", reason: "no_source" },
    });
    noSourceStartingLogin.account.store.busy = "login";
    const noSourceStartingLoginView = await renderConfigDialog(noSourceStartingLogin);
    try {
      assert.equal(noSourceStartingLoginView.status?.textContent ?? null, null);
    } finally {
      await noSourceStartingLoginView.cleanup();
    }

    // 5. Real configuration errors and install failures stay visible in the dialog header
    for (const [reason, expectedDetail] of [
      ["credential_missing", "computers.management.card.unavailableReasons.credentialMissingDetail"],
      ["source_incompatible", "computers.management.card.unavailableReasons.sourceIncompatibleDetail"],
      ["no_source", "computers.management.card.unavailableReasons.noSourceDetail"],
    ] as const) {
      const errored = createStubManagedAgent({
        agentKey: "antigravity",
        label: "Antigravity",
        accountStatus: "signed_out",
        availability: { status: "unavailable", reason },
      });
      const erroredView = await renderConfigDialog(errored);
      try {
        assert.ok(erroredView.status, `Expected header status for ${reason}`);
        assert.equal(erroredView.status.dataset.tone, "warn");
        assert.equal(
          erroredView.status.textContent?.trim(),
          "computers.management.card.unavailableWithReason",
        );
        assert.equal(erroredView.status.dataset.tooltip, expectedDetail);
      } finally {
        await erroredView.cleanup();
      }
    }

    const failedInstall = createStubManagedAgent({
      agentKey: "antigravity",
      label: "Antigravity",
      state: "failed",
      accountStatus: "signed_out",
      availability: { status: "unavailable", reason: "installation_failed" },
    });
    const failedView = await renderConfigDialog(failedInstall);
    try {
      assert.ok(failedView.status);
      assert.equal(failedView.status.dataset.tone, "err");
      assert.equal(
        failedView.status.textContent?.trim(),
        "computers.management.card.installFailed",
      );
    } finally {
      await failedView.cleanup();
    }
  });

  it("preserves an active official login when closing the config dialog and lets the card reopen it", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let cancelCalls = 0;
    let observeCalls = 0;
    let unobserveCalls = 0;
    const openCalls: boolean[] = [];
    const cardOpenCalls: Array<Record<string, unknown> | undefined> = [];
    const managed = createStubManagedAgent({
      accountStatus: "signed_out",
      loginState: "pending",
    });
    managed.account.cancelLogin = async () => {
      cancelCalls += 1;
    };
    managed.observe = () => {
      observeCalls += 1;
      return () => {
        unobserveCalls += 1;
      };
    };
    const management = {
      store: proxy({
        directory: { phase: "ready", computers: [] },
        sources: [],
        agentsByComputer: {},
      }),
    } as never;
    const computer = createStubComputer();
    try {
      await act(async () => {
        root.render(
          h(AgentConfigDrawer, {
            open: true,
            onOpenChange: (nextOpen: boolean) => {
              openCalls.push(nextOpen);
            },
            computer,
            computerName: "云电脑 1",
            managed,
            management,
          }),
        );
      });
      const closeBtn = document.body.querySelector<HTMLButtonElement>(
        'button[aria-label="computers.management.drawer.closeAria"]',
      );
      assert.ok(closeBtn);
      await act(async () => {
        closeBtn.click();
      });
      assert.equal(cancelCalls, 0);
      assert.deepEqual(openCalls, [false]);
      assert.equal(managed.account.store.login?.state, "pending");

      // Card continues showing signing-in chip, keeps observing while pending, and reopens official tab without restarting login.
      await act(async () => {
        root.render(
          h(AgentCard, {
            computer,
            computerName: "云电脑 1",
            managed,
            directoryReady: true,
            onOpenConfig: (opts?: Record<string, unknown>) => {
              cardOpenCalls.push(opts);
            },
          }),
        );
      });
      assert.ok(observeCalls >= 2);
      const pendingChip = container.querySelector<HTMLButtonElement>('button[data-pending="true"]');
      assert.ok(pendingChip);
      await act(async () => {
        pendingChip.click();
      });
      assert.deepEqual(cardOpenCalls, [{ focusOfficial: true }]);

      // Card also treats in-flight busy==="login" as signing-in before the pending attempt arrives.
      const startingManaged = createStubManagedAgent({
        accountStatus: "signed_out",
      });
      startingManaged.account.store.busy = "login";
      await act(async () => {
        root.render(
          h(AgentCard, {
            computer,
            computerName: "云电脑 1",
            managed: startingManaged,
            directoryReady: true,
            onOpenConfig: () => {},
          }),
        );
      });
      assert.ok(container.querySelector('button[data-pending="true"]'));
      assert.ok(unobserveCalls >= 1);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("shows an error toast when a background official login fails or expires while the dialog is closed, but stays silent on explicit cancel", async () => {
    const { toast } = await import("@dokod/ui-system/components/sonner");
    toast.dismiss();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const computer = createStubComputer();
    const failedManaged = createStubManagedAgent({
      accountStatus: "signed_out",
      loginState: "pending",
    });
    const cancelledManaged = createStubManagedAgent({
      accountStatus: "signed_out",
      loginState: "pending",
    });
    try {
      await act(async () => {
        root.render(
          h(AgentCard, {
            computer,
            computerName: "云电脑 1",
            managed: failedManaged,
            directoryReady: true,
            focused: false,
            onOpenConfig: () => {},
          }),
        );
      });
      await act(async () => {
        failedManaged.account.store.login = {
          id: "login-1",
          methodId: "oauth",
          methodKind: "authorization_url",
          state: "expired",
          phase: "",
          verificationUri: "",
          userCode: "",
          expiresAt: "",
        };
      });
      const errorTitles = toast
        .getToasts()
        .map((item) => ("title" in item ? String(item.title) : ""));
      assert.ok(
        errorTitles.includes("computers.management.officialAccount.finishedExpired"),
        `expected expired error toast, got ${JSON.stringify(errorTitles)}`,
      );

      toast.dismiss();
      await act(async () => {
        root.render(
          h(AgentCard, {
            computer,
            computerName: "云电脑 1",
            managed: cancelledManaged,
            directoryReady: true,
            focused: false,
            onOpenConfig: () => {},
          }),
        );
      });
      await act(async () => {
        cancelledManaged.account.store.loginCancellationRevision = 1;
        cancelledManaged.account.store.login = {
          id: "login-1",
          methodId: "oauth",
          methodKind: "authorization_url",
          state: "cancelled",
          phase: "",
          verificationUri: "",
          userCode: "",
          expiresAt: "",
        };
      });
      assert.equal(toast.getToasts().length, 0);
    } finally {
      toast.dismiss();
      await act(async () => root.unmount());
      container.remove();
    }
  });
});

describe("12-locale Agent card copy parity", () => {
  it("defines matching doko role copy without middle dots across all 12 locales", async () => {
    const localesDir = fileURLToPath(new URL("../../../i18n/locales", import.meta.url));
    const files = readdirSync(localesDir).filter((file) => file.endsWith(".computers.ts")).sort();
    assert.equal(files.length, 12);

    for (const file of files) {
      const mod = (await import(pathToFileURL(`${localesDir}/${file}`).href)) as Record<
        string,
        { management: { card: Record<string, unknown> } }
      >;
      const exported = Object.values(mod)[0];
      assert.ok(exported, `${file} should export computers translations`);
      const card = exported.management.card;
      assert.equal("dokoInUseBadge" in card, false, `${file} should not keep obsolete dokoInUseBadge`);
      for (const key of [
        "dokoPrimaryBadge",
        "dokoSwitchPrimaryBadge",
        "dokoPrimaryTooltip",
      ] as const) {
        const value = card[key];
        assert.equal(typeof value, "string", `${file}: ${key} must be a string`);
        assert.ok((value as string).trim().length > 0, `${file}: ${key} must be non-empty`);
        assert.equal((value as string).includes("\u00B7"), false, `${file}: ${key} must not contain middle dot`);
      }
    }
  });
});
