import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { proxy } from "valtio";

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><body><main></main></body>", {
  url: "https://example.test/workbench/channels",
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
  "Event",
  "MouseEvent",
  "KeyboardEvent",
  "CustomEvent",
  "MutationObserver",
  "getComputedStyle",
] as const) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: (window as unknown as Record<string, unknown>)[key],
  });
}
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
  configurable: true,
  value: true,
});
Object.defineProperty(window, "matchMedia", {
  configurable: true,
  value: () => ({
    matches: false,
    media: "",
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
});

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const React = requireFromWorkbench("react") as typeof import("react");
const { createRoot } = requireFromWorkbench("react-dom/client") as typeof import("react-dom/client");
const { act, createElement: h } = React;

const assistantStore = proxy({
  phase: "ready",
  agent: {
    id: "agent-1",
    mainRouterConversationId: "conv-1",
    setupState: "ready",
    routers: [{ routerConversationId: "conv-1", setupState: "ready" }],
  },
  bindings: [],
  replies: [],
  channelPermissions: {},
  connectingBindings: [],
  slackSharedAppEnabled: false,
  slackOAuthStarting: false,
  error: "",
});
const managementStore = proxy({
  directory: {
    phase: "ready",
    catalog: [],
  },
});
const computerDirectoryStore = proxy({
  directory: { phase: "ready", synced: true, computers: [{ computerId: "computer-1", kind: "cloud" }] },
  activity: { creating: false, deletingId: "" },
});
const computersStore = proxy({
  createError: "",
});

const stubServices = {
  assistant: {
    store: assistantStore,
    account: { displayName: "Tester" },
    slackApi: {},
    telegram: { store: proxy({ open: false }), open: () => {} },
    registration: { open: () => {} },
    refreshBindings: () => Promise.resolve(),
    syncChannelPermissions: () => {},
    disconnectBinding: () => Promise.resolve(true),
    startSlackOAuth: () => Promise.resolve(""),
    authorizeSlackExternally: () => Promise.reject(new Error("unexpected external authorization")),
    loadSlackOAuthConfig: () => Promise.resolve(),
    checkChannelPermissions: () => Promise.resolve(null),
    discordApi: {},
    preloadDiscordRegistration: () => {},
  },
  locale: {
    sync: () => Promise.resolve(),
  },
  workbench: {
    management: {
      store: managementStore,
      start: () => Promise.resolve(),
      refresh: () => Promise.resolve(),
    },
    computers: { store: computerDirectoryStore },
    navigate: () => {},
  },
  computers: {
    store: computersStore,
    prepareCreate: () => {},
    createComputerWithAgents: () => Promise.resolve(true),
  },
};

(globalThis as unknown as Record<string, unknown>).__testAssistantChannelServices = stubServices;

const fixtures: Record<string, string> = {
  "@dokod/infra/di": `
    export const createDecorator = (id) => id;
    export const useService = (id) => globalThis.__testAssistantChannelServices[id];
  `,
  "@dokod/ui-system/sound": `
    export const playUiSound = () => {};
    export const parseUiSoundAttribute = () => null;
  `,
  "../../../i18n": `
    export const t = (key) => key;
    export const compareLocaleStrings = (a, b) => a.localeCompare(b);
    export const ensureI18nNamespaces = () => Promise.resolve();
    export const useDokodI18n = () => ({ locale: "zh-CN", t: (key) => key });
  `,
  "../../../shared/useSurfaceBootReady": `export const useSurfaceBootReady = () => {};`,
  "../../../shared/LoadingSkeleton": `
    export const PanelLoadingSkeleton = () => null;
    export const InlineLoadingSkeleton = () => null;
  `,
  "../../../shared/QuickTooltip": `export const QuickTooltip = ({ children }) => children;`,
  "../../../shared/useVisibleSnapshot": `
    import { useSnapshot } from "valtio";
    export const usePaneSnapshot = (s) => useSnapshot(s);
    export const usePaneVisibility = () => true;
  `,
  "../../computer-directory/contract": `
    export const nextComputerName = () => "Computer 1";
    export const cloudComputers = (state) => state.directory.computers.filter((computer) => computer.kind === "cloud");
  `,
  "../../computer-directory/presentation": `
    export const useCloudComputers = () =>
      globalThis.__testAssistantChannelServices.workbench.computers.store.directory.computers;
  `,
  "../../../shared/imConnectionState": `export const syncImConnectionState = () => {};`,
  "../../../shared/WorkbenchSurfaceIcons": `export const ChannelsNavigationIcon = () => null;`,
  "../../../shared/preloadableLazy": `
    export const preloadableLazy = () => ({ Component: () => null, preload: () => Promise.resolve() });
  `,
  "../../agent/contract": `export const IAgentWorkbench = "workbench";`,
  "../../computers/contract": `
    export const IComputers = "computers";
  `,
  "../../computers/presentation": `
    export const NewComputerDialogGate = () => null;
    export const preloadNewComputerDialog = () => Promise.resolve();
  `,
  "../../agent-management/contract": `export const agentDisplayName = (k) => k;`,
  "../contract": `
    export const IAssistantLocale = "locale";
    export const IAssistantService = "assistant";
    export const IAgentWorkbench = "workbench";
  `,
  "./AssistantHostedIntegrations": `
    export const AssistantFeishuDialogs = () => null;
    export const preloadFeishuResourcesDialog = () => Promise.resolve();
    export const preloadRegistrationDialog = () => Promise.resolve();
  `,
  "./TelegramDialog": `
    export const TelegramDialog = () => null;
    export const preloadTelegramDialog = () => Promise.resolve();
  `,
  "./SlackDialog": `export const SlackDialogHost = () => null;`,
  "./DiscordDialog": `export const DiscordDialogHost = () => null;`,
  "./SlackChannelManageDialogs": `
    export const SlackSharedManageDialog = () => null;
    export const SlackPermissionsUpdateDialog = () => null;
  `,
  "./ChannelReadinessNotice": `export const ChannelReadinessBanner = () => null;`,
};

const result = await esbuild.build({
  stdin: {
    contents: `export { AssistantChannelsPage } from "./AssistantChannelsPage";`,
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
        }));
      },
    },
  ],
});

const entry = new URL("./test-assistant-channels-page.mjs", import.meta.url).href;
const hooks = registerHooks({
  resolve: (id, ctx, next) =>
    id === entry ? { url: entry, shortCircuit: true } : next(id, ctx),
  load: (url, ctx, next) =>
    url === entry
      ? { format: "module", source: result.outputFiles[0].text, shortCircuit: true }
      : next(url, ctx),
});
const { AssistantChannelsPage } = await import(entry);
hooks.deregister();

after(() => {
  dom.window.close();
});

describe("AssistantChannelsPage Discord card", () => {
  async function render() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(h(AssistantChannelsPage, {}));
    });
    return {
      container,
      async dispose() {
        await act(async () => {
          root.unmount();
        });
        container.remove();
      },
    };
  }

});

describe("AssistantChannelsPage Slack authorization in the desktop shell", () => {
  it("opens Slack through window.open, which the shell hands to the system browser", async () => {
    const authorizeUrl = "https://slack.com/oauth/v2/authorize?state=s1";
    const opened: unknown[][] = [];
    const started: unknown[] = [];
    const { authorizeSlackExternally, startSlackOAuth } = stubServices.assistant;
    const previousOpen = window.open;
    Reflect.set(window, "dokodDesktop", {});
    window.open = ((...args: unknown[]) => { opened.push(args); return null; }) as typeof window.open;
    Object.assign(stubServices.assistant, {
      startSlackOAuth: () => Promise.reject(new Error("must not navigate the shell window")),
      authorizeSlackExternally: async (options: unknown, open: (url: string) => void) => {
        started.push(options);
        open(authorizeUrl);
        return false;
      },
    });
    Object.assign(assistantStore.agent, {
      bindings: [
        {
          brand: "slack",
          connectionId: "sl-1",
          displayName: "dokod",
          teamName: "Acme",
          sharedApp: true,
          installationStatus: "revoked",
          bindingStatus: "active",
          listenerConnected: true,
          lastError: "",
        },
      ],
    });
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(h(AssistantChannelsPage, {}));
      });
      const reconnect = [...container.querySelectorAll("button")].find((button) =>
        button.textContent?.includes("assistant.settings.channels.slackReconnect"),
      );
      assert.ok(reconnect, "expected the reconnect action");
      await act(async () => {
        reconnect.click();
      });
      assert.deepEqual(started, [{ returnPath: "/workbench/channels", connectionId: "sl-1" }]);
      assert.deepEqual(opened, [[authorizeUrl, "_blank", "noopener,noreferrer"]]);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      Object.assign(assistantStore.agent, { bindings: [] });
      Object.assign(stubServices.assistant, { authorizeSlackExternally, startSlackOAuth });
      window.open = previousOpen;
      Reflect.deleteProperty(window, "dokodDesktop");
    }
  });
});

describe("AssistantChannelsPage Feishu monthly quota", () => {
  async function cardText(brand: string, checkErrorCode: string | undefined, lastError = "") {
    Object.assign(assistantStore.agent, {
      bindings: [
        { brand, connectionId: "c-1", displayName: "doko", bindingStatus: "active", listenerConnected: true, lastError },
      ],
    });
    Object.assign(assistantStore, {
      channelPermissions: {
        "c-1": { missingScopes: [], updateUrl: "", checking: false, ...(checkErrorCode ? { checkErrorCode } : {}) },
      },
    });
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(h(AssistantChannelsPage, {}));
      });
      return container.textContent ?? "";
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  }
  const status = /assistant\.settings\.channels\.status\.quotaExceeded/;
  const notice = /assistant\.settings\.channels\.listenerErrors\.quotaExceeded/;
  const connected = /assistant\.settings\.channels\.status\.connected/;

  for (const brand of ["feishu", "lark"]) {
    it(`says why doko cannot reply on ${brand}, and clears once a check passes`, async () => {
      const used = await cardText(brand, "RESOURCE_EXHAUSTED");
      assert.match(used, status);
      assert.match(used, notice);
      assert.doesNotMatch(used, connected);

      const recovered = await cardText(brand, undefined);
      assert.match(recovered, connected);
      assert.doesNotMatch(recovered, notice);
    });
  }

  it("puts invalid credentials first, since the owner has to reconnect", async () => {
    const text = await cardText("feishu", "RESOURCE_EXHAUSTED", "credentials_invalid");
    assert.match(text, /listenerErrors\.feishuCredentialsInvalid/);
    assert.doesNotMatch(text, notice);
  });
});

describe("AssistantChannelsPage Feishu and Lark identities", () => {
  const authorize = "assistant.channels.feishuResources.authorize";
  const reauthorize = "assistant.channels.feishuResources.reauthorize";
  const messagesOnly = "assistant.settings.channels.identity.botMessagesOnly";
  const messages = "assistant.settings.channels.identity.botMessages";
  const personal = "assistant.settings.channels.identity.personalResources";

  async function withCard(
    binding: Record<string, unknown>,
    check: (container: HTMLElement) => Promise<void> | void,
  ) {
    Object.assign(assistantStore.agent, {
      bindings: [
        { connectionId: "c-1", displayName: "doko", bindingStatus: "active", listenerConnected: true, lastError: "", ...binding },
      ],
    });
    Object.assign(assistantStore, { channelPermissions: {} });
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(h(AssistantChannelsPage, {}));
      });
      await check(container);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      Object.assign(assistantStore.agent, { bindings: [] });
    }
  }
  const texts = (container: HTMLElement, selector: string) =>
    [...container.querySelectorAll(selector)].map((element) => element.textContent);

  for (const brand of ["feishu", "lark"]) {
    for (const { resourceStatus, button, bot } of [
      { resourceStatus: "unauthorized", button: authorize, bot: messagesOnly },
      { resourceStatus: "unconfigured", button: authorize, bot: messagesOnly },
      { resourceStatus: "expired", button: reauthorize, bot: messagesOnly },
      { resourceStatus: "connected", button: null, bot: messages },
    ]) {
      it(`shows what each ${brand} identity can do when personal access is ${resourceStatus}`, async () => {
        await withCard({ brand, resourceStatus }, (container) => {
          const buttons = texts(container, "button");
          for (const key of [authorize, reauthorize]) assert.equal(buttons.includes(key), key === button, key);
          const spans = texts(container, "span");
          for (const key of [messagesOnly, messages]) assert.equal(spans.includes(key), key === bot, key);
          const text = container.textContent ?? "";
          assert.ok(text.includes("assistant.settings.channels.status.connected"));
          assert.ok(text.includes(`assistant.settings.channels.resourceStatus.${resourceStatus}`));
          assert.equal(text.includes(personal), resourceStatus === "connected");
        });
      });
    }

    it(`does not say what a disconnected ${brand} bot can do`, async () => {
      await withCard({ brand, resourceStatus: "unauthorized", listenerConnected: false }, (container) => {
        const text = container.textContent ?? "";
        assert.ok(text.includes("assistant.settings.channels.status.disconnected"));
        assert.ok(!text.includes(messages));
      });
    });
  }

  for (const { resourceStatus, button, expected } of [
    { resourceStatus: "unauthorized", button: authorize, expected: "authorize" },
    { resourceStatus: "expired", button: reauthorize, expected: "reauthorize" },
  ]) {
    it(`opens the resource panel, then runs its ${expected} action once the panel has loaded`, async () => {
      const calls: string[] = [];
      const store = proxy({ busy: false, authorization: null as { status: string; flowStatus: string } | null });
      Object.assign(stubServices.assistant, {
        feishuResources: {
          store,
          preload: () => {},
          open: (id: string, brand: string) => {
            calls.push(`open:${id}:${brand}`);
            store.busy = true;
          },
          authorize: () => calls.push("authorize"),
          reauthorize: () => calls.push("reauthorize"),
        },
      });
      try {
        await withCard({ brand: "lark", resourceStatus }, async (container) => {
          const action = [...container.querySelectorAll("button")].find((item) => item.textContent === button);
          assert.ok(action);
          await act(async () => {
            action.click();
          });
          assert.deepEqual(calls, ["open:c-1:lark"]);
          await act(async () => {
            Object.assign(store, { authorization: { status: resourceStatus, flowStatus: "" }, busy: false });
          });
          assert.deepEqual(calls, ["open:c-1:lark", expected]);
        });
      } finally {
        Reflect.deleteProperty(stubServices.assistant, "feishuResources");
      }
    });
  }
});
