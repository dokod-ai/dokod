import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { proxy } from "valtio/vanilla";

import {
  buildExtensionsPath,
  readExtensionsRoute,
  resolveExtensionsRouteState,
  type ExtensionsRouteState,
} from "./extensionsRoute.ts";

describe("extensionsRoute pure route helpers", () => {
  it("defaults initial connectors routes to discover and recognizes deep-link views", () => {
    assert.deepEqual(readExtensionsRoute("/workbench/extensions", ""), {
      tab: "connectors",
      segment: "discover",
    });
    assert.deepEqual(readExtensionsRoute("/workbench/extensions/connectors", ""), {
      tab: "connectors",
      segment: "discover",
    });
    assert.deepEqual(
      readExtensionsRoute("/workbench/extensions/connectors", "?view=connected"),
      { tab: "connectors", segment: "connected" },
    );
    assert.deepEqual(
      readExtensionsRoute("/workbench/extensions/connectors", "?view=custom-mcp"),
      { tab: "connectors", segment: "custom-mcp" },
    );
    assert.deepEqual(
      readExtensionsRoute("/workbench/extensions/connectors", "?view=unknown"),
      { tab: "connectors", segment: "discover" },
    );
  });

  it("reads skills routes without resetting connector segment", () => {
    assert.deepEqual(readExtensionsRoute("/workbench/extensions/skills", ""), {
      tab: "skills",
      segment: null,
    });
    assert.deepEqual(
      readExtensionsRoute("/workbench/extensions/skills/installed", ""),
      { tab: "skills", segment: null },
    );
    assert.deepEqual(readExtensionsRoute("/workbench/extensions", "?tab=skills"), {
      tab: "skills",
      segment: null,
    });

    const connected: ExtensionsRouteState = {
      tab: "connectors",
      segment: "connected",
    };
    const onSkills = resolveExtensionsRouteState(
      readExtensionsRoute("/workbench/extensions/skills", ""),
      connected,
    );
    assert.deepEqual(onSkills, { tab: "skills", segment: "connected" });
  });

  it("ignores non-extensions routes while kept alive in background", () => {
    assert.equal(readExtensionsRoute("/workbench/", ""), null);
    assert.equal(readExtensionsRoute("/workbench/workspaces", "?tab=files"), null);
    assert.equal(readExtensionsRoute("/workbench/extensions-extra", ""), null);

    const prev: ExtensionsRouteState = {
      tab: "connectors",
      segment: "custom-mcp",
    };
    assert.equal(
      resolveExtensionsRouteState(readExtensionsRoute("/workbench/", ""), prev),
      prev,
    );
  });

  it("builds clean paths for discover/skills and preserves ?view= for connected/custom-mcp", () => {
    assert.equal(
      buildExtensionsPath("connectors", "discover"),
      "/extensions/connectors",
    );
    assert.equal(
      buildExtensionsPath("connectors", "connected"),
      "/extensions/connectors?view=connected",
    );
    assert.equal(
      buildExtensionsPath("connectors", "custom-mcp"),
      "/extensions/connectors?view=custom-mcp",
    );
    assert.equal(
      buildExtensionsPath("skills", "connected"),
      "/extensions/skills",
    );
  });
});

// ---------------------------------------------------------------------------
// Component integration test with real ConnectorsPage + MemoryRouter + UnderlineTabs
// ---------------------------------------------------------------------------

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><body><main></main></body>", {
  url: "https://example.test/workbench/extensions",
  pretendToBeVisual: true,
});
const { window } = dom;
for (const key of [
  "window",
  "document",
  "navigator",
  "Node",
  "HTMLElement",
  "HTMLFormElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "HTMLSelectElement",
  "HTMLButtonElement",
  "SVGElement",
  "Element",
  "MutationObserver",
  "NodeFilter",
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
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }) as unknown as MediaQueryList;
const resizeCallbacks = new Set<() => void>();
globalThis.ResizeObserver = class {
  private cb: () => void;
  constructor(cb: () => void) {
    this.cb = cb;
    resizeCallbacks.add(cb);
  }
  observe() {}
  unobserve() {}
  disconnect() {
    resizeCallbacks.delete(this.cb);
  }
} as unknown as typeof ResizeObserver;
window.HTMLElement.prototype.scrollTo = () => {};
window.HTMLElement.prototype.scrollIntoView = () => {};
window.HTMLElement.prototype.hasPointerCapture = () => false;
window.HTMLElement.prototype.setPointerCapture = () => {};
window.HTMLElement.prototype.releasePointerCapture = () => {};
if (typeof globalThis.PointerEvent === "undefined") {
  Object.defineProperty(globalThis, "PointerEvent", {
    configurable: true,
    value: window.MouseEvent,
  });
}
(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter, useLocation, useNavigate } = await import("react-router");

const esbuild = createRequire(new URL("../../../../../package.json", import.meta.url))(
  "esbuild",
);

const updatedMCPPayloads: unknown[] = [];
const createdMCPPayloads: unknown[] = [];
const authorizeCalls: Array<{ key: string; options?: unknown }> = [];
const disconnectCalls: Array<{ key: string; authorizationId?: string }> = [];
const setDefaultCalls: Array<{ key: string; authorizationId: string }> = [];
let createMCPServerHandler: (payload: unknown) => Promise<boolean> = () =>
  Promise.resolve(true);

const stubServices = {
  computers: {
    store: proxy({
      directory: {
        phase: "ready",
        q: "",
        category: "",
        categories: [] as string[],
        items: [
          {
            key: "linear",
            displayName: "Linear",
            description: "Issue tracking",
            iconUrl: "",
            categories: ["Productivity"],
            implementation: "composio",
            authorizationKind: "composio",
            hasHostPackage: true,
            accounts: [],
          },
        ],
        refreshing: false,
        error: "",
      },
      guidanceDirectory: {
        phase: "ready",
        q: "",
        category: "",
        categories: [] as string[],
        items: [],
        refreshing: false,
        error: "",
      },
      accountConnectors: {
        phase: "ready",
        items: [
          {
            key: "linear",
            displayName: "Linear",
            description: "Issue tracking",
            iconUrl: "",
            enabled: true,
            implementation: "composio",
            authorizationKind: "composio",
            accounts: [
              {
                id: "auth-1",
                label: "Work",
                handle: "work@example.test",
                state: "connected",
                isDefault: true,
              },
            ],
          },
        ],
        error: "",
      },
      githubConnection: {
        phase: "ready",
        connection: null,
        busy: "",
      },
      connectorIntents: {} as Record<string, unknown>,
      authorizations: {} as Record<string, unknown>,
      oauthIntents: {},
      tokenErrors: {},
      busyKeys: {},
    }),
    accountSkills: {
      store: proxy({
        phase: "ready",
        skills: [] as Record<string, unknown>[],
        error: "",
        imports: [],
        deleting: [] as string[],
        detail: { skillId: "" },
        market: {
          phase: "ready",
          skills: [] as Record<string, unknown>[],
          error: "",
          installing: [] as string[],
          installErrors: {} as Record<string, string>,
        },
      }),
      forcedReads: 0,
      open(options?: { force?: boolean }) {
        if (options?.force) this.forcedReads++;
      },
      marketReads: 0,
      openMarket() {
        this.marketReads++;
      },
      installs: [] as string[],
      installFromMarket(id: string) {
        this.installs.push(id);
      },
      inspected: [] as string[],
      inspect(files: File[]) {
        this.inspected.push(...files.map((file) => file.name));
      },
      listActive: false,
      setListActive(active: boolean) {
        this.listActive = active;
      },
    },
    openConnectors() {
      return Promise.resolve();
    },
    openGuidanceConnectors() {
      return Promise.resolve();
    },
    setDirectoryQuery() {},
    disableConnector() {
      return Promise.resolve();
    },
    authorize(key: string, options?: unknown) {
      authorizeCalls.push({ key, options });
      return Promise.resolve({ id: "auth-new", key, label: "", handle: "", state: "pending", isDefault: false, redirectUrl: "", expiresAt: "", errorCode: "" });
    },
    refreshAuthorization() {
      return Promise.resolve();
    },
    disconnect(key: string, authorizationId?: string) {
      disconnectCalls.push({ key, authorizationId });
      return Promise.resolve();
    },
    setDefaultAuthorization(key: string, authorizationId: string) {
      setDefaultCalls.push({ key, authorizationId });
      return Promise.resolve();
    },
    updateAuthorizationLabel() {
      return Promise.resolve(true);
    },
  },
  customMCP: {
    store: proxy({
      phase: "ready",
      servers: [
        {
          id: "srv-1",
          slug: "local-mcp",
          displayName: "Local MCP",
          url: "https://mcp.example.test",
          transport: "streamable_http",
          enabled: true,
          status: "connected",
          toolCount: 4,
          errorCode: "",
          errorMessage: "",
        },
      ],
      busyIds: {} as Record<string, boolean>,
      probingIds: {} as Record<string, boolean>,
      creating: false,
      actionError: "",
      actionNote: "",
      loadError: "",
      error: "",
    }),
    loadServers() {
      return Promise.resolve();
    },
    clearActionError() {
      stubServices.customMCP.store.actionError = "";
    },
    async probeServer(url: string, transport: string) {
      if (url.includes("manual.example")) return { error: "anonymous probe rejected" };
      const oauthAvailable = url.includes("oauth.example");
      return {
        displayName: new URL(url).hostname, resolvedTransport: transport, toolCount: 8,
        authRequired: oauthAvailable || url.includes("protected.example"), oauthAvailable, requiresClientId: false,
      };
    },
    createServer(payload: unknown) {
      createdMCPPayloads.push(payload);
      return createMCPServerHandler(payload);
    },
    connectServer() {
      return Promise.resolve();
    },
    updateServer(id: string, input: unknown) {
      updatedMCPPayloads.push({ id, input });
      return Promise.resolve(true);
    },
    disconnectServer() {
      return Promise.resolve();
    },
    deleteServer() {
      return Promise.resolve();
    },
  },
};

(globalThis as unknown as Record<string, unknown>).__testServices = stubServices;

const fixtures: Record<string, string> = {
  "../../../i18n": `
    export const compareLocaleStrings = (a, b) => a.localeCompare(b);
    export const getDokodLocale = () => "en";
    export const t = (k) => k;
    export const useDokodI18n = () => ({ t, locale: "en" });
  `,
  "../../../../i18n": `
    export const compareLocaleStrings = (a, b) => a.localeCompare(b);
    export const getDokodLocale = () => "en";
    export const t = (k, args) => k === "computers.connectors.enabledRow.accountCount" ? args.count + " accounts" : k;
    export const useDokodI18n = () => ({ t, locale: "en" });
  `,
  "@dokod/infra/di": `
    export const createDecorator = (id) => id;
    export const useService = (id) =>
      id === "custom-mcp" ? globalThis.__testServices.customMCP : globalThis.__testServices.computers;
  `,
  "../../custom-mcp/contract": `
    export const ICustomMCP = "custom-mcp";
    export const customMCPServerErrorMessage = (code) => code || "";
  `,
  "../../contract": `export const IComputers = "computers";`,
  "../contract": `
    export const IComputers = "computers";
    export const ICustomMCP = "custom-mcp";
    export const customMCPServerErrorMessage = (code) => code || "";
  `,
  "./connectors/BuiltInConnectorCards": `
    export const GitHubConnectionConnectorCard = () => null;
    export const HostedBuiltInConnectorCard = () => null;
    export const HostedBuiltInConnectorList = () => null;
  `,
  "../../../shared/useSurfaceBootReady": `export const useSurfaceBootReady = () => {};`,
  "../../../shared/useDelayedLoading": `export const useDelayedLoading = () => false;`,
  "../../../shared/LoadingSkeleton": `export const PanelLoadingSkeleton = () => null;`,
  "../../../shared/QuickTooltip": `export const QuickTooltip = ({ children }) => children;`,
  "../../../../shared/QuickTooltip": `export const QuickTooltip = ({ children }) => children;`,
  "../../../shared/CircuitStatusTrack": `export const CircuitStatusTrack = () => null;`,
};

const result = await esbuild.build({
  stdin: {
    contents: `
      export { ConnectorGlyph } from "./connectors/ConnectorRowShell";
      export { CategoryFilterBar } from "./connectors/CategoryFilterBar";
      export { setImConnectionAccount, syncImConnectionState } from "../../../shared/imConnectionState";
      export { setUxGuidanceAccount, resetUxGuidanceAccount } from "../../../shared/uxDiscoveryGuidance";
      export { ConnectorsPage } from "./AccountConnectors";
      export { CustomMCPAddDialog } from "../../custom-mcp/presentation";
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

const entry = new URL("./test-account-connectors.mjs", import.meta.url).href;
const hooks = registerHooks({
  resolve: (id, ctx, next) =>
    id === entry ? { url: entry, shortCircuit: true } : next(id, ctx),
  load: (url, ctx, next) =>
    url === entry
      ? { format: "module", source: result.outputFiles[0].text, shortCircuit: true }
      : next(url, ctx),
});
const {
  CategoryFilterBar, ConnectorGlyph, ConnectorsPage, CustomMCPAddDialog,
  setImConnectionAccount, syncImConnectionState, setUxGuidanceAccount, resetUxGuidanceAccount,
} = await import(entry);
hooks.deregister();

const TAB_METRICS: Record<string, { left: number; width: number }> = {
  discover: { left: 0, width: 48 },
  connected: { left: 68, width: 72 },
  "custom-mcp": { left: 160, width: 96 },
};

function installSegmentTabMetrics(rootEl: Element): void {
  for (const [value, metric] of Object.entries(TAB_METRICS)) {
    const button = rootEl.querySelector<HTMLElement>(
      `[data-slot="underline-tabs-tab"][data-tab-value="${value}"]`,
    );
    if (!button) continue;
    Object.defineProperty(button, "offsetLeft", {
      configurable: true,
      get: () => metric.left,
    });
    Object.defineProperty(button, "offsetWidth", {
      configurable: true,
      get: () => metric.width,
    });
  }
}

function flushResizeObservers(): void {
  for (const cb of [...resizeCallbacks]) {
    cb();
  }
}

async function mountConnectorsPage(
  initialEntries: string[],
  pageProps: Record<string, unknown> = {},
) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  let currentLocation = { pathname: "", search: "" };
  let routerNavigate: ((to: string | number) => void) | null = null;

  function RouteProbe() {
    const loc = useLocation();
    const nav = useNavigate();
    currentLocation = { pathname: loc.pathname, search: loc.search };
    routerNavigate = (to) => {
      if (typeof to === "number") {
        void nav(to);
      } else {
        void nav(to);
      }
    };
    return null;
  }

  await act(async () => {
    root.render(
      h(
        MemoryRouter,
        { initialEntries },
        h(RouteProbe),
        h(ConnectorsPage, pageProps),
      ),
    );
  });

  installSegmentTabMetrics(container);
  await act(async () => {
    flushResizeObservers();
  });

  const getTabButton = (value: string) =>
    container.querySelector<HTMLButtonElement>(
      `[data-slot="underline-tabs-tab"][data-tab-value="${value}"]`,
    );

  const getTopTabButton = (labelKey: string) =>
    Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (btn) => btn.textContent?.includes(labelKey),
    ) ?? null;

  const getIndicator = () =>
    container.querySelector<HTMLElement>('[data-slot="underline-tabs-indicator"]');

  return {
    container,
    getLocation: () => `${currentLocation.pathname}${currentLocation.search}`,
    navigate: async (to: string | number) => {
      await act(async () => {
        routerNavigate?.(to);
      });
      installSegmentTabMetrics(container);
    },
    clickSegment: async (value: "discover" | "connected" | "custom-mcp") => {
      const btn = getTabButton(value);
      assert.ok(btn, `expected segment tab button ${value}`);
      await act(async () => {
        btn.click();
      });
      installSegmentTabMetrics(container);
    },
    clickTopTab: async (tab: "connectors" | "skills") => {
      const key =
        tab === "skills"
          ? "computers.connectors.extensions.skillsTab"
          : "computers.connectors.extensions.connectorsTab";
      const btn = getTopTabButton(key);
      assert.ok(btn, `expected top tab button ${tab}`);
      await act(async () => {
        btn.click();
      });
      installSegmentTabMetrics(container);
    },
    getTabButton,
    getIndicator,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe("ConnectorsPage navigation & underline preservation", () => {
  after(() => window.close());

  it("activates the account Skill list only on the Skills route", async () => {
    const page = await mountConnectorsPage(["/workbench/extensions"]);
    const skills = stubServices.computers.accountSkills;
    try {
      assert.equal(skills.listActive, false);
      await page.clickTopTab("skills");
      assert.equal(skills.listActive, true);
      await page.navigate("/workbench/");
      assert.equal(skills.listActive, false);
      await page.navigate(-1);
      assert.equal(skills.listActive, true);
      await page.clickTopTab("connectors");
      assert.equal(skills.listActive, false);
    } finally {
      await page.unmount();
    }
    assert.equal(skills.listActive, false);
  });

  it("opens on My Skills, and shows and installs market Skills only on the market tab", async () => {
    const skills = stubServices.computers.accountSkills;
    const { market } = skills.store;
    market.skills = [
      { id: "m-new", dir: "new", name: "New", description: "" },
      { id: "m-off", dir: "off", name: "Off", description: "" },
      { id: "m-same", dir: "same", name: "Same", description: "" },
      { id: "m-flow", dir: "workflow-release", name: "Flow", description: "" },
    ];
    const page = await mountConnectorsPage(["/workbench/extensions/skills"], { onAskAssistant() {} });
    const button = (key: string) =>
      Array.from(page.container.querySelectorAll<HTMLButtonElement>("button")).find((item) => item.textContent === key);
    const click = (target: HTMLButtonElement | null | undefined) => {
      assert.ok(target);
      return act(async () => target.click());
    };
    const actions = () =>
      Array.from(page.container.querySelectorAll<HTMLButtonElement>("li button")).map((item) => [
        item.parentElement?.querySelector("[id*=-name-]")?.textContent,
        item.textContent?.replace("computers.skills.market.", ""),
        item.disabled,
      ]);
    try {
      assert.equal(page.getTabButton("mine")?.getAttribute("aria-selected"), "true");
      assert.equal(skills.marketReads, 0);
      assert.ok(button("computers.skills.tab.importZip"));

      await click(button("computers.skills.market.goTo"));
      assert.equal(page.getTabButton("market")?.getAttribute("aria-selected"), "true");
      assert.equal(skills.marketReads, 1);
      assert.equal(page.container.querySelector("input:not([type=file])"), null);
      assert.equal(button("computers.skills.tab.importButton"), undefined);
      assert.equal(button("computers.ux.askAssistantToCreate"), undefined);

      await act(async () => {
        skills.store.skills = [
          { id: "s-off", dir: "off", name: "Off", description: "", enabled: false, marketSkillId: "m-off" },
          { id: "s-same", dir: "same", name: "Same", description: "", enabled: true, marketSkillId: "" },
        ];
      });
      assert.deepEqual(actions(), [
        ["New", "install", false],
        ["Off", "installed", true],
        ["Same", "install", false],
      ]);
      await click(page.container.querySelector<HTMLButtonElement>("li button"));
      assert.deepEqual(skills.installs, ["m-new"]);
      await act(async () => {
        market.installing = ["m-new"];
        market.installErrors = { "m-same": "already there" };
      });
      assert.deepEqual(actions()[0], ["New", "installing", true]);
      assert.equal(page.container.querySelector('li [role="alert"]')?.textContent, "already there");

      await click(page.getTabButton("mine"));
      const marked = Array.from(page.container.querySelectorAll("li")).filter((item) =>
        item.textContent?.includes("computers.skills.market.badge"),
      );
      assert.deepEqual(marked.map((item) => item.querySelector("[id^=account-skill-]")?.id), ["account-skill-s-off"]);

      await click(page.getTabButton("market"));
      await page.clickTopTab("connectors");
      await page.clickTopTab("skills");
      assert.equal(page.getTabButton("mine")?.getAttribute("aria-selected"), "true");
    } finally {
      await page.unmount();
      skills.store.skills = [];
      Object.assign(market, { skills: [], installing: [], installErrors: {} });
    }
  });

  it("offers no market install until the account list has loaded, and retries that list", async () => {
    const skills = stubServices.computers.accountSkills;
    const { market } = skills.store;
    market.skills = [{ id: "m-new", dir: "new", name: "New", description: "" }];
    Object.assign(skills.store, { phase: "error", error: "list failed" });
    const page = await mountConnectorsPage(["/workbench/extensions/skills"]);
    const install = () => page.container.querySelector<HTMLButtonElement>("li button");
    const alert = () => page.container.querySelector('[role="alert"]');
    try {
      const marketTab = page.getTabButton("market");
      assert.ok(marketTab);
      await act(async () => marketTab.click());
      assert.equal(install()?.textContent, "computers.skills.market.install");
      assert.equal(install()?.disabled, true);
      assert.equal(alert()?.querySelector("span")?.textContent, "list failed");

      // Another action can clear the message while the list is still missing.
      await act(async () => {
        skills.store.error = "";
      });
      assert.equal(install()?.disabled, true);
      assert.equal(alert()?.querySelector("span")?.textContent, "common.requestErrors.defaultFallback");
      const retry = alert()?.querySelector<HTMLButtonElement>("button");
      assert.ok(retry);
      await act(async () => retry.click());
      assert.equal(skills.forcedReads, 1);

      await act(async () => {
        skills.store.phase = "ready";
      });
      assert.equal(install()?.disabled, false);
      assert.equal(alert(), null);
    } finally {
      await page.unmount();
      Object.assign(skills.store, { phase: "ready", error: "" });
      market.skills = [];
    }
  });

  it("returns to My Skills to import a file dropped on the market tab", async () => {
    const skills = stubServices.computers.accountSkills;
    const page = await mountConnectorsPage(["/workbench/extensions/skills"]);
    try {
      const marketTab = page.getTabButton("market");
      assert.ok(marketTab);
      await act(async () => marketTab.click());
      const drop = new window.Event("drop", { bubbles: true, cancelable: true });
      Object.assign(drop, { dataTransfer: { types: ["Files"], files: [{ name: "review.zip" }], items: [] } });
      await act(async () => {
        marketTab.dispatchEvent(drop);
      });
      assert.equal(page.getTabButton("mine")?.getAttribute("aria-selected"), "true");
      assert.deepEqual(skills.inspected, ["review.zip"]);
    } finally {
      await page.unmount();
    }
  });

  it("supports deep-linking ?view=, direct Skills entry defaulting to discover, and browser Back/Forward", async () => {
    const deepLinked = await mountConnectorsPage([
      "/workbench/extensions/connectors?view=custom-mcp",
    ]);
    try {
      assert.equal(
        deepLinked.getTabButton("custom-mcp")?.getAttribute("data-active"),
        "true",
      );
      assert.equal(
        deepLinked.getIndicator()?.style.transform,
        "translate3d(160px, 0, 0)",
      );

      // Navigate: custom-mcp -> discover -> connected -> skills -> connectors
      await deepLinked.clickSegment("discover");
      assert.equal(deepLinked.getLocation(), "/extensions/connectors");
      assert.equal(
        deepLinked.getIndicator()?.style.transform,
        "translate3d(0px, 0, 0)",
      );

      await deepLinked.clickSegment("connected");
      assert.equal(
        deepLinked.getLocation(),
        "/extensions/connectors?view=connected",
      );

      await deepLinked.clickTopTab("skills");
      assert.equal(deepLinked.getLocation(), "/extensions/skills");

      // Browser Back -> connected
      await deepLinked.navigate(-1);
      assert.equal(
        deepLinked.getLocation(),
        "/extensions/connectors?view=connected",
      );
      assert.equal(
        deepLinked.getTabButton("connected")?.getAttribute("data-active"),
        "true",
      );
      assert.equal(
        deepLinked.getIndicator()?.style.transform,
        "translate3d(68px, 0, 0)",
      );

      // Browser Back -> discover
      await deepLinked.navigate(-1);
      assert.equal(deepLinked.getLocation(), "/extensions/connectors");
      assert.equal(
        deepLinked.getTabButton("discover")?.getAttribute("data-active"),
        "true",
      );
      assert.equal(
        deepLinked.getIndicator()?.style.transform,
        "translate3d(0px, 0, 0)",
      );

      // Browser Forward -> connected
      await deepLinked.navigate(1);
      assert.equal(
        deepLinked.getLocation(),
        "/extensions/connectors?view=connected",
      );
      assert.equal(
        deepLinked.getTabButton("connected")?.getAttribute("data-active"),
        "true",
      );
      assert.equal(
        deepLinked.getIndicator()?.style.transform,
        "translate3d(68px, 0, 0)",
      );
    } finally {
      await deepLinked.unmount();
    }

      // Direct entry on Skills defaults to Discover when switching to Connectors.
    const directSkills = await mountConnectorsPage(["/workbench/extensions/skills"]);
    try {
      assert.equal(directSkills.getLocation(), "/workbench/extensions/skills");
      await directSkills.clickTopTab("connectors");
      assert.equal(directSkills.getLocation(), "/extensions/connectors");
      assert.equal(
        directSkills.getTabButton("discover")?.getAttribute("data-active"),
        "true",
      );
      assert.equal(
        directSkills.getIndicator()?.style.transform,
        "translate3d(0px, 0, 0)",
      );
    } finally {
      await directSkills.unmount();
    }
  });

  it("dismisses real CustomMCP delete ConfirmationDialog Portal on browser Forward to Skills and does not resurrect it on return", async () => {
    const page = await mountConnectorsPage([
      "/extensions/connectors?view=custom-mcp",
    ]);
    try {
      // 1. Custom MCP -> Skills -> Browser Back to Custom MCP
      await page.clickTopTab("skills");
      assert.equal(page.getLocation(), "/extensions/skills");

      await page.navigate(-1);
      assert.equal(
        page.getLocation(),
        "/extensions/connectors?view=custom-mcp",
      );
      assert.ok(page.container.textContent?.includes("Local MCP"));

      // 2. Open the real Manage dropdown on Local MCP and click Delete
      const manageTrigger = page.container.querySelector<HTMLButtonElement>(
        'button[aria-haspopup="menu"][aria-label="computers.connectors.builtIn.manageAria"]',
      );
      assert.ok(manageTrigger, "expected real Custom MCP manage dropdown trigger");
      await act(async () => {
        manageTrigger.focus();
        manageTrigger.dispatchEvent(
          new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });

      const deleteMenuItem = Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'),
      ).find((item) => item.textContent?.includes("common.actions.delete"));
      assert.ok(deleteMenuItem, "expected real Delete menu item in dropdown portal");
      await act(async () => {
        deleteMenuItem.focus();
        deleteMenuItem.dispatchEvent(
          new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });

      // Verify the real ConfirmationDialog Portal is open on document.body
      const confirmDialog = document.body.querySelector(
        '[data-slot="dialog-content"]',
      );
      assert.ok(
        confirmDialog,
        "expected real ConfirmationDialog portal to be mounted on document.body",
      );
      assert.ok(confirmDialog.textContent?.includes("Local MCP"));

      // 3. Browser Forward -> Skills: Portal confirmation dialog must vanish!
      await page.navigate(1);
      assert.equal(page.getLocation(), "/extensions/skills");
      assert.equal(
        document.body.querySelector('[data-slot="dialog-content"]'),
        null,
        "delete confirmation portal must unmount when navigating to Skills",
      );

      // 4. Return to Connectors: segment stays custom-mcp and dialog stays closed.
      await page.clickTopTab("connectors");
      assert.equal(
        page.getLocation(),
        "/extensions/connectors?view=custom-mcp",
      );
      assert.equal(
        page.getTabButton("custom-mcp")?.getAttribute("data-active"),
        "true",
      );
      assert.equal(
        page.getIndicator()?.style.transform,
        "translate3d(160px, 0, 0)",
      );
      assert.equal(document.body.querySelector('[data-slot="dialog-content"]'), null);
    } finally {
      await page.unmount();
    }
  });

  it("dismisses CustomMCPAddDialog and Connected connector confirmation Portals when switching to Skills or leaving extensions", async () => {
    const page = await mountConnectorsPage([
      "/workbench/extensions/connectors?view=custom-mcp",
    ]);
    try {
      // Open real CustomMCPAddDialog via the Add button
      const addButton = Array.from(
        page.container.querySelectorAll<HTMLButtonElement>("button"),
      ).find((btn) =>
        btn.textContent?.includes("computers.customMcp.panel.addButton"),
      );
      assert.ok(addButton, "expected real Custom MCP Add button");
      await act(async () => {
        addButton.click();
      });
      assert.ok(
        document.body.querySelector('[data-slot="dialog-content"]'),
        "expected CustomMCPAddDialog portal to be open",
      );

      // Switching to Skills must close CustomMCPAddDialog
      await page.clickTopTab("skills");
      assert.equal(page.getLocation(), "/extensions/skills");
      assert.equal(
        document.body.querySelector('[data-slot="dialog-content"]'),
        null,
        "CustomMCPAddDialog portal must close when leaving Connectors tab",
      );

      // Return to Connectors -> switch to Connected -> open real Disable ConfirmationDialog
      await page.clickTopTab("connectors");
      await page.clickSegment("connected");
      assert.equal(
        page.getLocation(),
        "/extensions/connectors?view=connected",
      );

      const connectedManageTrigger = page.container.querySelector<HTMLButtonElement>(
        'button[aria-haspopup="menu"][aria-label="computers.connectors.builtIn.manageAria"]',
      );
      assert.ok(
        connectedManageTrigger,
        "expected real Connected connector manage dropdown trigger",
      );
      await act(async () => {
        connectedManageTrigger.focus();
        connectedManageTrigger.dispatchEvent(
          new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });

      const disableMenuItem = Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'),
      ).find((item) => item.textContent?.includes("common.actions.disable"));
      assert.ok(disableMenuItem, "expected real Disable menu item");
      await act(async () => {
        disableMenuItem.focus();
        disableMenuItem.dispatchEvent(
          new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });
      assert.ok(
        document.body.querySelector('[data-slot="dialog-content"]'),
        "expected Connected disable ConfirmationDialog portal to be open",
      );

      // Navigating away to another Workbench surface must unmount the portal
      await page.navigate("/workbench/");
      assert.equal(page.getLocation(), "/workbench/");
      assert.equal(
        document.body.querySelector('[data-slot="dialog-content"]'),
        null,
        "Connected confirmation portal must unmount when leaving extensions surface",
      );
    } finally {
      await page.unmount();
    }
  });

  const setInputValue = async (input: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )?.set;
    assert.ok(setter, "expected HTMLInputElement value setter");
    await act(async () => {
      setter.call(input, value);
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  };

  const submitStep = async (input: HTMLInputElement) => {
    await act(async () => {
      input.form!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    });
  };

  it("expands a saved transport, preserves it on rename and only sends the changed field", async () => {
    updatedMCPPayloads.length = 0;
    const page = await mountConnectorsPage(["/extensions/connectors?view=custom-mcp"]);
    try {
      const trigger = page.container.querySelector<HTMLButtonElement>(
        'button[aria-haspopup="menu"][aria-label="computers.connectors.builtIn.manageAria"]',
      );
      assert.ok(trigger);
      await act(async () => {
        trigger.focus();
        trigger.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      const edit = Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'))
        .find(item => item.textContent?.includes("common.actions.edit"));
      assert.ok(edit);
      await act(async () => edit.click());
      const form = document.body.querySelector<HTMLFormElement>('[data-slot="dialog-content"] form');
      assert.ok(form);
      assert.ok(form.querySelector('[aria-label="computers.customMcp.panel.transportLabel"]')?.textContent?.includes("Streamable HTTP"));
      const toggle = form.querySelector<HTMLButtonElement>('button[aria-expanded="true"]');
      assert.ok(toggle);
      await act(async () => toggle.click());
      const name = form.querySelector<HTMLInputElement>("input");
      assert.equal(name?.value, "Local MCP");
      await setInputValue(name!, "New name");
      await act(async () => {
        form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      });
      assert.deepEqual(updatedMCPPayloads, [{ id: "srv-1", input: { displayName: "New name" } }]);
    } finally {
      await page.unmount();
    }
  });

  it("probes before saving, clears API keys on back and sends only the confirmed bearer key", async () => {
    createdMCPPayloads.length = 0;
    const page = await mountConnectorsPage(["/extensions/connectors?view=custom-mcp"]);
    try {
      const add = Array.from(page.container.querySelectorAll("button"))
        .find(button => button.textContent?.includes("computers.customMcp.panel.addButton"));
      assert.ok(add);
      await act(async () => add.click());
      const form = document.body.querySelector<HTMLFormElement>('[data-slot="dialog-content"] form')!;
      const enterAddress = async (url: string) => {
        const input = form.querySelector<HTMLInputElement>("input")!;
        await setInputValue(input, url);
        await submitStep(input);
        assert.equal(createdMCPPayloads.length, 0);
        const key = form.querySelector<HTMLInputElement>('input[type="password"]')!;
        assert.equal(key.value, "");
        return key;
      };
      const first = await enterAddress("https://protected.example.test/a");
      await setInputValue(first, "first");
      const back = Array.from(form.querySelectorAll("button"))
        .find(button => button.textContent?.includes("computers.customMcp.panel.back"))!;
      await act(async () => back.click());
      const second = await enterAddress("https://protected.example.test/b");
      await setInputValue(second, "second");
      await submitStep(second);
      assert.deepEqual(createdMCPPayloads, [{
        url: "https://protected.example.test/b", transport: "auto", displayName: "protected.example.test",
        authMode: "api_key", headers: { Authorization: "Bearer second" }, oauthClient: undefined,
      }]);
    } finally {
      await page.unmount();
    }
  });

  it("preserves routing headers and detected OAuth when pasting an MCP config", async () => {
    createdMCPPayloads.length = 0;
    const page = await mountConnectorsPage(["/extensions/connectors?view=custom-mcp"]);
    try {
      const add = Array.from(page.container.querySelectorAll("button"))
        .find(button => button.textContent?.includes("computers.customMcp.panel.addButton"))!;
      await act(async () => add.click());
      const form = document.body.querySelector<HTMLFormElement>('[data-slot="dialog-content"] form')!;
      const url = form.querySelector<HTMLInputElement>("input")!;
      const spec = { url: "https://oauth.example.test/mcp", headers: { "X-Workspace": "demo" } };
      await setInputValue(url, JSON.stringify(spec));
      await submitStep(url);
      assert.equal(form.querySelector('[aria-label="computers.customMcp.panel.auth"]')?.textContent,
        "computers.customMcp.panel.detectedOAuth");
      await submitStep(form.querySelector<HTMLInputElement>("input")!);
      assert.deepEqual(createdMCPPayloads, [{
        ...spec, transport: "auto", displayName: "oauth.example.test", authMode: "oauth", oauthClient: undefined,
      }]);
    } finally {
      await page.unmount();
    }
  });

  it("keeps pasted credentials local until confirmation when anonymous discovery fails", async () => {
    createdMCPPayloads.length = 0;
    const page = await mountConnectorsPage(["/extensions/connectors?view=custom-mcp"]);
    try {
      const add = Array.from(page.container.querySelectorAll("button"))
        .find(button => button.textContent?.includes("computers.customMcp.panel.addButton"))!;
      await act(async () => add.click());
      const form = document.body.querySelector<HTMLFormElement>('[data-slot="dialog-content"] form')!;
      const url = form.querySelector<HTMLInputElement>("input")!;
      const spec = { url: "https://manual.example.test/mcp", headers: { "X-Tenant": "demo", "X-API-Key": "token" } };
      await setInputValue(url, JSON.stringify(spec));
      assert.equal(url.value, spec.url);
      await submitStep(url);
      assert.equal(createdMCPPayloads.length, 0);
      assert.equal(form.querySelector('[role="alert"]')?.textContent, "anonymous probe rejected");
      const key = form.querySelector<HTMLInputElement>('input[type="password"]')!;
      assert.equal(key.value, "token");
      await submitStep(key);
      assert.deepEqual(createdMCPPayloads, [{
        ...spec, transport: "auto", displayName: undefined, authMode: "api_key", oauthClient: undefined,
      }]);
    } finally {
      await page.unmount();
    }
  });

  it("reveals a pasted SSE transport without headers and submits it after collapsing", async () => {
    createdMCPPayloads.length = 0;
    const page = await mountConnectorsPage(["/extensions/connectors?view=custom-mcp"]);
    try {
      const add = Array.from(page.container.querySelectorAll("button"))
        .find(button => button.textContent?.includes("computers.customMcp.panel.addButton"));
      assert.ok(add);
      await act(async () => add.click());
      const form = document.body.querySelector<HTMLFormElement>('[data-slot="dialog-content"] form');
      const url = form?.querySelector<HTMLInputElement>("input");
      assert.ok(form && url);
      await setInputValue(url, JSON.stringify({ url: "https://example.test/mcp", type: "sse" }));
      await submitStep(url);
      assert.ok(form.querySelector('[aria-label="computers.customMcp.panel.transportLabel"]')?.textContent?.includes("SSE"));
      const toggle = form.querySelector<HTMLButtonElement>('button[aria-expanded="true"]');
      assert.ok(toggle);
      await act(async () => toggle.click());
      await act(async () => {
        form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      });
      assert.deepEqual(createdMCPPayloads, [{
        url: "https://example.test/mcp", transport: "sse", authMode: "none", displayName: "example.test", headers: undefined, oauthClient: undefined,
      }]);
    } finally {
      await page.unmount();
    }
  });

  it("resets CustomMCPAddDialog form and custom headers after leaving Connectors so stale credentials are not submitted", async () => {
    createdMCPPayloads.length = 0;

    const page = await mountConnectorsPage([
      "/extensions/connectors?view=custom-mcp",
    ]);
    try {
      const findAddButton = () =>
        Array.from(page.container.querySelectorAll<HTMLButtonElement>("button")).find(
          (btn) => btn.textContent?.includes("computers.customMcp.panel.addButton"),
        );

      const addButton = findAddButton();
      assert.ok(addButton, "expected real Custom MCP Add button");
      await act(async () => {
        addButton.click();
      });

      const dialogA = document.body.querySelector<HTMLElement>(
        '[data-slot="dialog-content"]',
      );
      assert.ok(dialogA, "expected CustomMCPAddDialog portal to be open");

      const urlInputA = dialogA.querySelector<HTMLInputElement>(
        'input[placeholder="https://mcp.example.com/mcp"]',
      );
      assert.ok(urlInputA, "expected URL input in CustomMCPAddDialog");
      await setInputValue(urlInputA, "https://service-a.example.test/mcp");
      await submitStep(urlInputA);

      const transportSelector = '[aria-label="computers.customMcp.panel.transportLabel"]';
      assert.ok(!dialogA.querySelector(transportSelector));
      const showAdvancedBtn = Array.from(
        dialogA.querySelectorAll<HTMLButtonElement>("button"),
      ).find((btn) =>
        btn.textContent?.includes("common.actions.showAdvanced"),
      );
      assert.ok(showAdvancedBtn, "expected show advanced button");
      await act(async () => {
        showAdvancedBtn.click();
      });

      assert.ok(dialogA.querySelector(transportSelector));
      const addHeaderBtn = Array.from(
        dialogA.querySelectorAll<HTMLButtonElement>("button"),
      ).find((btn) =>
        btn.textContent?.includes("computers.customMcp.panel.addHeaderButton"),
      );
      assert.ok(addHeaderBtn, "expected add header button");
      await act(async () => {
        addHeaderBtn.click();
      });

      const headerNameInput = dialogA.querySelector<HTMLInputElement>(
        'input[placeholder="computers.customMcp.panel.headerNamePlaceholder"]',
      );
      const headerValueInput = dialogA.querySelector<HTMLInputElement>(
        'input[placeholder="computers.customMcp.panel.headerValuePlaceholder"]',
      );
      assert.ok(headerNameInput && headerValueInput, "expected custom header inputs");
      await setInputValue(headerNameInput, "Authorization");
      await setInputValue(headerValueInput, "Bearer secret-service-a");

      // Switch to Skills -> dialog must unmount and discard unsaved form/header state.
      await page.clickTopTab("skills");
      assert.equal(page.getLocation(), "/extensions/skills");
      assert.equal(document.body.querySelector('[data-slot="dialog-content"]'), null);

      // Return to Connectors -> re-open Add MCP -> form & headers must be completely cleared.
      await page.clickTopTab("connectors");
      assert.equal(
        page.getLocation(),
        "/extensions/connectors?view=custom-mcp",
      );
      const addButtonAgain = findAddButton();
      assert.ok(addButtonAgain, "expected Custom MCP Add button after returning");
      await act(async () => {
        addButtonAgain.click();
      });

      const dialogB = document.body.querySelector<HTMLElement>(
        '[data-slot="dialog-content"]',
      );
      assert.ok(dialogB, "expected fresh CustomMCPAddDialog portal");

      const urlInputB = dialogB.querySelector<HTMLInputElement>(
        'input[placeholder="https://mcp.example.com/mcp"]',
      );
      assert.ok(urlInputB, "expected URL input in re-opened dialog");
      assert.equal(urlInputB.value, "", "URL input must be cleared on re-open");
      assert.equal(
        dialogB.querySelector(
          'input[placeholder="computers.customMcp.panel.headerNamePlaceholder"]',
        ),
        null,
        "stale custom header inputs must not remain mounted",
      );

      // Fill only Service B URL and submit -> Service A headers must NOT be sent.
      await setInputValue(urlInputB, "https://service-b.example.test/mcp");
      await submitStep(urlInputB);
      const formB = dialogB.querySelector<HTMLFormElement>("form");
      assert.ok(formB, "expected form inside CustomMCPAddDialog");
      await act(async () => {
        formB.dispatchEvent(
          new window.Event("submit", { bubbles: true, cancelable: true }),
        );
      });

      assert.equal(createdMCPPayloads.length, 1);
      assert.deepEqual(createdMCPPayloads[0], {
        url: "https://service-b.example.test/mcp",
        displayName: "service-b.example.test",
        authMode: "none",
        transport: "auto",
        headers: undefined,
        oauthClient: undefined,
      });
    } finally {
      await page.unmount();
    }
  });

  it("ignores stale async createServer resolution from an unmounted CustomMCPAddDialog and prevents credential leakage", async () => {
    createdMCPPayloads.length = 0;

    const findLabeledInput = (rootEl: Element, labelText: string): HTMLInputElement | null => {
      const label = Array.from(rootEl.querySelectorAll<HTMLLabelElement>("label")).find((el) =>
        el.textContent?.includes(labelText),
      );
      return label?.querySelector<HTMLInputElement>("input") ?? null;
    };

    let resolveCreateX: ((ok: boolean) => void) | null = null;
    createMCPServerHandler = () => {
      if (!resolveCreateX) {
        stubServices.customMCP.store.creating = true;
        return new Promise<boolean>((resolve) => {
          resolveCreateX = (ok) => {
            stubServices.customMCP.store.creating = false;
            resolve(ok);
          };
        });
      }
      return Promise.resolve(true);
    };

    const page = await mountConnectorsPage([
      "/extensions/connectors?view=custom-mcp",
    ]);
    try {
      const findAddButton = () =>
        Array.from(page.container.querySelectorAll<HTMLButtonElement>("button")).find(
          (btn) => btn.textContent?.includes("computers.customMcp.panel.addButton"),
        );

      // 1. Open Add MCP and submit Service X while its createServer promise remains pending.
      const addButtonX = findAddButton();
      assert.ok(addButtonX, "expected Custom MCP Add button");
      await act(async () => {
        addButtonX.click();
      });

      const dialogX = document.body.querySelector<HTMLElement>(
        '[data-slot="dialog-content"]',
      );
      assert.ok(dialogX, "expected CustomMCPAddDialog portal for Service X");

      const urlInputX = dialogX.querySelector<HTMLInputElement>(
        'input[placeholder="https://mcp.example.com/mcp"]',
      );
      assert.ok(urlInputX, "expected URL input for Service X");
      await setInputValue(urlInputX, "https://service-x.example.test/mcp");
      await submitStep(urlInputX);

      const formX = dialogX.querySelector<HTMLFormElement>("form");
      assert.ok(formX, "expected form for Service X");
      await act(async () => {
        formX.dispatchEvent(
          new window.Event("submit", { bubbles: true, cancelable: true }),
        );
      });
      assert.equal(createdMCPPayloads.length, 1);
      assert.ok(resolveCreateX, "expected Service X createServer promise to be pending");

      // 2. Navigate to Skills, then back to Custom MCP via browser history while Service X is still in-flight.
      await page.clickTopTab("skills");
      assert.equal(page.getLocation(), "/extensions/skills");
      assert.equal(
        document.body.querySelector('[data-slot="dialog-content"]'),
        null,
        "dialog must close when switching to Skills",
      );

      await page.navigate(-1);
      assert.equal(
        page.getLocation(),
        "/extensions/connectors?view=custom-mcp",
      );

      // 3. Re-open Add MCP and fill custom headers + OAuth client credentials.
      const addButtonDraft = findAddButton();
      assert.ok(addButtonDraft, "expected Custom MCP Add button after returning");
      await act(async () => {
        addButtonDraft.click();
      });

      const dialogDraft = document.body.querySelector<HTMLElement>(
        '[data-slot="dialog-content"]',
      );
      assert.ok(dialogDraft, "expected newly opened CustomMCPAddDialog portal");
      const draftURL = dialogDraft.querySelector<HTMLInputElement>("input")!;
      await setInputValue(draftURL, "https://oauth.example.test/mcp");
      await submitStep(draftURL);

      const showAdvancedBtn = Array.from(
        dialogDraft.querySelectorAll<HTMLButtonElement>("button"),
      ).find((btn) =>
        btn.textContent?.includes("common.actions.showAdvanced"),
      );
      assert.ok(showAdvancedBtn, "expected show advanced button");
      await act(async () => {
        showAdvancedBtn.click();
      });

      const addHeaderBtn = Array.from(
        dialogDraft.querySelectorAll<HTMLButtonElement>("button"),
      ).find((btn) =>
        btn.textContent?.includes("computers.customMcp.panel.addHeaderButton"),
      );
      assert.ok(addHeaderBtn, "expected add header button");
      await act(async () => {
        addHeaderBtn.click();
      });

      const headerNameInput = dialogDraft.querySelector<HTMLInputElement>(
        'input[placeholder="computers.customMcp.panel.headerNamePlaceholder"]',
      );
      const headerValueInput = dialogDraft.querySelector<HTMLInputElement>(
        'input[placeholder="computers.customMcp.panel.headerValuePlaceholder"]',
      );
      const oauthClientIdInput = findLabeledInput(
        dialogDraft,
        "computers.customMcp.panel.oauthClientIdLabel",
      );
      const oauthClientSecretInput = findLabeledInput(
        dialogDraft,
        "computers.customMcp.panel.oauthClientSecretLabel",
      );
      assert.ok(
        headerNameInput && headerValueInput && oauthClientIdInput && oauthClientSecretInput,
        "expected custom header and OAuth inputs",
      );
      await setInputValue(headerNameInput, "X-Secret-Token");
      await setInputValue(headerValueInput, "secret-token-value");
      await setInputValue(oauthClientIdInput, "oauth-client-x");
      await setInputValue(oauthClientSecretInput, "oauth-secret-x");

      // 4. Resolve stale request X -> must NOT close the newly opened dialog.
      await act(async () => {
        resolveCreateX?.(true);
        await Promise.resolve();
      });

      const dialogAfterStaleResolve = document.body.querySelector<HTMLElement>(
        '[data-slot="dialog-content"]',
      );
      assert.ok(
        dialogAfterStaleResolve,
        "stale createServer resolution from unmounted dialog must not close the new dialog",
      );

      // 5. Close and re-open Add MCP, fill only Service B URL, and submit.
      const cancelBtn = Array.from(
        dialogAfterStaleResolve.querySelectorAll<HTMLButtonElement>("button"),
      ).find((btn) => btn.textContent?.includes("common.actions.cancel"));
      assert.ok(cancelBtn, "expected cancel button in open dialog");
      await act(async () => {
        cancelBtn.click();
      });
      assert.equal(
        document.body.querySelector('[data-slot="dialog-content"]'),
        null,
        "dialog must close after clicking cancel",
      );

      const addButtonB = findAddButton();
      assert.ok(addButtonB, "expected Custom MCP Add button to reopen for Service B");
      await act(async () => {
        addButtonB.click();
      });

      const dialogB = document.body.querySelector<HTMLElement>(
        '[data-slot="dialog-content"]',
      );
      assert.ok(dialogB, "expected fresh CustomMCPAddDialog portal for Service B");

      const urlInputB = dialogB.querySelector<HTMLInputElement>(
        'input[placeholder="https://mcp.example.com/mcp"]',
      );
      assert.ok(urlInputB, "expected URL input for Service B");
      assert.equal(urlInputB.value, "", "URL input must be cleared on re-open");
      assert.equal(
        dialogB.querySelector(
          'input[placeholder="computers.customMcp.panel.headerNamePlaceholder"]',
        ),
        null,
        "stale custom header inputs must not remain mounted",
      );

      await setInputValue(urlInputB, "https://service-b.example.test/mcp");
      await submitStep(urlInputB);
      const formB = dialogB.querySelector<HTMLFormElement>("form");
      assert.ok(formB, "expected form for Service B");
      await act(async () => {
        formB.dispatchEvent(
          new window.Event("submit", { bubbles: true, cancelable: true }),
        );
      });

      assert.equal(createdMCPPayloads.length, 2);
      assert.deepEqual(createdMCPPayloads[1], {
        url: "https://service-b.example.test/mcp",
        displayName: "service-b.example.test",
        authMode: "none",
        transport: "auto",
        headers: undefined,
        oauthClient: undefined,
      });
    } finally {
      stubServices.customMCP.store.creating = false;
      createMCPServerHandler = () => Promise.resolve(true);
      await page.unmount();
    }
  });

  it("does not hijack navigation when an in-flight createServer resolves after leaving Custom MCP for Skills", async () => {
    createdMCPPayloads.length = 0;

    let resolveCreate: ((ok: boolean) => void) | null = null;
    createMCPServerHandler = () => {
      stubServices.customMCP.store.creating = true;
      return new Promise<boolean>((resolve) => {
        resolveCreate = (ok) => {
          stubServices.customMCP.store.creating = false;
          resolve(ok);
        };
      });
    };

    const page = await mountConnectorsPage([
      "/workbench/extensions/connectors?view=custom-mcp",
    ]);
    try {
      const addButton = Array.from(
        page.container.querySelectorAll<HTMLButtonElement>("button"),
      ).find((btn) =>
        btn.textContent?.includes("computers.customMcp.panel.addButton"),
      );
      assert.ok(addButton, "expected Custom MCP Add button");
      await act(async () => {
        addButton.click();
      });

      const dialog = document.body.querySelector<HTMLElement>(
        '[data-slot="dialog-content"]',
      );
      assert.ok(dialog, "expected CustomMCPAddDialog portal");
      const urlInput = dialog.querySelector<HTMLInputElement>(
        'input[placeholder="https://mcp.example.com/mcp"]',
      );
      assert.ok(urlInput, "expected URL input");
      await setInputValue(urlInput, "https://service-y.example.test/mcp");
      await submitStep(urlInput);

      const form = dialog.querySelector<HTMLFormElement>("form");
      assert.ok(form, "expected form");
      await act(async () => {
        form.dispatchEvent(
          new window.Event("submit", { bubbles: true, cancelable: true }),
        );
      });
      assert.ok(resolveCreate, "expected createServer to be pending");

      // Leave Custom MCP for Skills before request completes.
      await page.clickTopTab("skills");
      assert.equal(page.getLocation(), "/extensions/skills");

      // Resolve stale request while on Skills -> must NOT navigate back to custom-mcp.
      await act(async () => {
        resolveCreate?.(true);
        await Promise.resolve();
      });
      assert.equal(
        page.getLocation(),
        "/extensions/skills",
        "stale onCreated callback must not hijack route away from Skills",
      );
    } finally {
      stubServices.customMCP.store.creating = false;
      createMCPServerHandler = () => Promise.resolve(true);
      await page.unmount();
    }
  });

  it("resets kept-mounted CustomMCPAddDialog on programmatic close, ignores stale resolves, and preserves post-create probe actionError on close", async () => {
    createdMCPPayloads.length = 0;
    stubServices.customMCP.store.actionError = "";

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let openState = true;
    let onOpenChangeCalls: boolean[] = [];
    let onCreatedCount = 0;

    const renderDialog = async (open: boolean) => {
      openState = open;
      await act(async () => {
        root.render(
          h(CustomMCPAddDialog, {
            open: openState,
            onOpenChange: (next: boolean) => {
              onOpenChangeCalls.push(next);
              openState = next;
            },
            onCreated: () => {
              onCreatedCount += 1;
            },
          }),
        );
      });
    };

    let resolvePending: ((ok: boolean) => void) | null = null;
    createMCPServerHandler = () => {
      if (!resolvePending) {
        stubServices.customMCP.store.creating = true;
        return new Promise<boolean>((resolve) => {
          resolvePending = (ok) => {
            stubServices.customMCP.store.creating = false;
            resolve(ok);
          };
        });
      }
      stubServices.customMCP.store.actionError = "probe failed after create";
      return Promise.resolve(true);
    };

    try {
      await renderDialog(true);
      const dialog1 = document.body.querySelector<HTMLElement>('[data-slot="dialog-content"]');
      assert.ok(dialog1, "expected kept-mounted dialog to be open");
      const urlInput1 = dialog1.querySelector<HTMLInputElement>(
        'input[placeholder="https://mcp.example.com/mcp"]',
      );
      assert.ok(urlInput1, "expected URL input");
      await setInputValue(urlInput1, "https://kept-mounted-x.example.test/mcp");
      await submitStep(urlInput1);

      const form1 = dialog1.querySelector<HTMLFormElement>("form");
      assert.ok(form1, "expected form");
      await act(async () => {
        form1.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      });
      assert.ok(resolvePending, "expected first submission to be pending");

      // Programmatically close and re-open without unmounting.
      await renderDialog(false);
      await renderDialog(true);

      const dialog2 = document.body.querySelector<HTMLElement>('[data-slot="dialog-content"]');
      assert.ok(dialog2, "expected re-opened kept-mounted dialog");
      const urlInput2 = dialog2.querySelector<HTMLInputElement>(
        'input[placeholder="https://mcp.example.com/mcp"]',
      );
      assert.ok(urlInput2, "expected URL input in re-opened dialog");
      assert.equal(urlInput2.value, "", "programmatic close must reset form state");

      // Stale resolution from session 1 must NOT close session 2 or fire onCreated.
      onOpenChangeCalls = [];
      onCreatedCount = 0;
      await act(async () => {
        resolvePending?.(true);
        await Promise.resolve();
      });
      assert.deepEqual(onOpenChangeCalls, [], "stale resolution must not invoke onOpenChange");
      assert.equal(onCreatedCount, 0, "stale resolution must not invoke onCreated");

      // Normal submission that returns true with a post-create probe actionError:
      // closing the kept-mounted dialog must preserve store.actionError for the panel.
      await setInputValue(urlInput2, "https://kept-mounted-b.example.test/mcp");
      await submitStep(urlInput2);
      const form2 = dialog2.querySelector<HTMLFormElement>("form");
      assert.ok(form2, "expected form for second submission");
      await act(async () => {
        form2.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      });
      assert.deepEqual(onOpenChangeCalls, [false]);
      assert.equal(onCreatedCount, 1);

      // Parent reflects open=false on kept-mounted dialog; probe actionError must remain intact.
      await renderDialog(false);
      assert.equal(
        stubServices.customMCP.store.actionError,
        "probe failed after create",
        "closing dialog must not wipe post-create probe actionError",
      );

      // Re-opening dialog clears stale actionError for the next session.
      await renderDialog(true);
      assert.equal(
        stubServices.customMCP.store.actionError,
        "",
        "opening dialog must clear previous actionError",
      );
    } finally {
      stubServices.customMCP.store.creating = false;
      stubServices.customMCP.store.actionError = "";
      createMCPServerHandler = () => Promise.resolve(true);
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("keeps Connected accounts in order and targets the chosen account when changing the default", async () => {
    const connector = stubServices.computers.store.accountConnectors.items[0];
    const original = connector.accounts;
    connector.accounts = [
      { ...original[0], isDefault: false },
      { ...original[0], id: "auth-2", label: "Client", handle: "" },
    ];
    setDefaultCalls.length = 0;
    const page = await mountConnectorsPage(["/extensions/connectors?view=connected"]);
    try {
      const trigger = page.container.querySelector<HTMLButtonElement>(
        'li[aria-label="Linear"] button[aria-haspopup="dialog"]',
      );
      assert.ok(trigger);
      assert.equal(trigger.getAttribute("aria-expanded"), "false");
      assert.match(trigger.textContent, /Client/);
      assert.doesNotMatch(trigger.textContent, /Work/);
      assert.match(trigger.textContent, /2$/);
      assert.match(trigger.getAttribute("aria-label")!, /Client.*2 accounts/);
      await act(async () => trigger.click());
      assert.equal(trigger.getAttribute("aria-expanded"), "true");
      const rows = document.querySelectorAll('[role="dialog"] li');
      assert.equal(rows.length, 2);
      assert.match(rows[0].textContent, /Work \(work@example\.test\)/);
      assert.match(rows[1].textContent, /Client.*computers\.connectors\.enabledRow\.defaultBadge/);
      const setDefault = Array.from(rows[0].querySelectorAll("button")).find(
        (button) => button.textContent?.includes("computers.connectors.enabledRow.setDefault"),
      );
      assert.ok(setDefault);
      await act(async () => {
        setDefault.focus();
        setDefault.click();
      });
      assert.deepEqual(setDefaultCalls, [{ key: "linear", authorizationId: "auth-1" }]);
      await act(async () => {
        connector.accounts = connector.accounts.map((account) => ({
          ...account, isDefault: account.id === "auth-1",
        }));
      });
      assert.match(trigger.textContent, /Work/);
      assert.ok(rows[0].contains(document.activeElement), "focus stays on the updated account");
    } finally {
      connector.accounts = original;
      await page.unmount();
    }
  });

  it("renders inline multi-account management on discover and requires a non-empty label when adding an account", async () => {
    authorizeCalls.length = 0;
    disconnectCalls.length = 0;
    setDefaultCalls.length = 0;
    const prevAccounts = [...stubServices.computers.store.accountConnectors.items[0].accounts];
    stubServices.computers.store.accountConnectors.items[0].accounts = [
      {
        id: "auth-1",
        label: "Work",
        handle: "",
        state: "connected",
        isDefault: true,
      },
      {
        id: "auth-2",
        label: "Client",
        handle: "",
        state: "connected",
        isDefault: false,
      },
    ];

    const view = await mountConnectorsPage(["/workbench/extensions/connectors"]);
    try {
      const accountList = view.container.querySelector(
        'ul[aria-label="computers.connectors.enabledRow.connectedAccountsAria"]',
      );
      assert.ok(accountList, "multi-account connector must expand account rows on discover");
      assert.equal(accountList.querySelectorAll("li").length, 2);

      // Set second account as default directly from the row.
      const setDefaultBtn = Array.from(accountList.querySelectorAll<HTMLButtonElement>("button")).find(
        (btn) => btn.textContent?.includes("computers.connectors.enabledRow.setDefault"),
      );
      assert.ok(setDefaultBtn, "expected Set default button on non-default account row");
      await act(async () => {
        setDefaultBtn.click();
      });
      assert.deepEqual(setDefaultCalls, [{ key: "linear", authorizationId: "auth-2" }]);

      // Disconnect the second account individually from its overflow menu.
      const accountMenuTriggers = accountList.querySelectorAll<HTMLButtonElement>(
        'button[aria-haspopup="menu"]',
      );
      assert.equal(accountMenuTriggers.length, 2);
      await act(async () => {
        accountMenuTriggers[1].focus();
        accountMenuTriggers[1].dispatchEvent(
          new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });
      const disconnectItem = Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'),
      ).find((item) => item.textContent?.includes("computers.connectors.enabledRow.disconnectAccount"));
      assert.ok(disconnectItem, "expected per-account Disconnect menu item");
      await act(async () => {
        disconnectItem.focus();
        disconnectItem.dispatchEvent(
          new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });
      const confirmBtn = Array.from(
        document.body.querySelectorAll<HTMLButtonElement>('[data-slot="dialog-content"] button'),
      ).find((btn) => btn.textContent?.includes("computers.connectors.builtIn.disconnectAuth"));
      assert.ok(confirmBtn, "expected disconnect confirmation button");
      await act(async () => {
        confirmBtn.click();
      });
      assert.deepEqual(disconnectCalls, [{ key: "linear", authorizationId: "auth-2" }]);

      // Add account lives inside the unified Manage menu and requires a non-empty label.
      const linearCard = accountList.closest("li");
      assert.ok(linearCard, "expected parent connector card");
      assert.equal(
        Array.from(linearCard.querySelectorAll<HTMLButtonElement>("button")).some((btn) =>
          btn.textContent?.includes("computers.connectors.builtIn.addAccount"),
        ),
        false,
        "multi-account card header should not expose a standalone Add account button",
      );
      const manageTrigger = linearCard.querySelector<HTMLButtonElement>(
        'button[aria-haspopup="menu"][aria-label="computers.connectors.builtIn.manageAria"]',
      );
      assert.ok(manageTrigger, "expected unified Manage menu button on multi-account card");
      await act(async () => {
        manageTrigger.focus();
        manageTrigger.dispatchEvent(
          new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });
      const addAccountItem = Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'),
      ).find((item) => item.textContent?.includes("computers.connectors.builtIn.addAccount"));
      assert.ok(addAccountItem, "expected Add account item inside Manage menu");
      await act(async () => {
        addAccountItem.focus();
        addAccountItem.dispatchEvent(
          new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });
      const dialog = document.body.querySelector<HTMLElement>('[data-slot="dialog-content"]');
      assert.ok(dialog, "expected AddOAuthAccountDialog to open");
      const labelInput = dialog.querySelector<HTMLInputElement>("input");
      const submitBtn = dialog.querySelector<HTMLButtonElement>('button[type="submit"]');
      assert.ok(labelInput && submitBtn);
      assert.equal(submitBtn.disabled, true, "submit must stay disabled while label is blank");

      await setInputValue(labelInput, "  Sandbox  ");
      assert.equal(submitBtn.disabled, false, "submit must enable once label is non-empty");
      const form = dialog.querySelector<HTMLFormElement>("form");
      assert.ok(form);
      await act(async () => {
        form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      });
      assert.deepEqual(authorizeCalls, [
        { key: "linear", options: { label: "Sandbox", addNew: true } },
      ]);
    } finally {
      stubServices.computers.store.accountConnectors.items[0].accounts = prevAccounts;
      await view.unmount();
    }
  });
});
