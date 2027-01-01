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
  "Node",
  "NodeFilter",
  "HTMLElement",
  "HTMLButtonElement",
  "SVGElement",
  "Element",
  "Event",
  "MouseEvent",
  "DocumentFragment",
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

const modalState = {
  preloadCalls: 0,
  lastProps: null as null | {
    open?: boolean;
    initialMode?: string;
    templatesOnly?: boolean;
  },
};
const workbenchHolder: { current: unknown } = { current: null };
const routerProfileHolder: { current: unknown } = { current: null };
(globalThis as unknown as Record<string, unknown>).__emptyIdeasTestHost = {
  modalState,
  workbenchHolder,
  routerProfileHolder,
};

const fixtures: Record<string, string> = {
  "@dokod/infra/di": `
    export const createDecorator = (id) => id;
    export const useService = (token) =>
      token === "personal-assistant-router-profile"
        ? globalThis.__emptyIdeasTestHost.routerProfileHolder.current
        : globalThis.__emptyIdeasTestHost.workbenchHolder.current;
  `,
  "../../../i18n": `
    import { zhCNCommon as common } from "../../../i18n/locales/zh-CN.common";
    import { zhCNAssistant as assistant } from "../../../i18n/locales/zh-CN.assistant";
    const dict = { common, assistant };
    const lookup = (key) => {
      let cur = dict;
      for (const part of key.split(".")) {
        if (cur == null || typeof cur !== "object") return key;
        cur = cur[part];
      }
      return typeof cur === "string" ? cur : key;
    };
    export const t = (key) => lookup(key);
    export const useDokodI18n = () => ({ t, locale: "zh-CN" });
    export const formatLocaleDateTime = (v) => String(v ?? "");
    export const formatLocaleNumber = (v) => String(v ?? "");
  `,
  "../../i18n": `
    import { zhCNCommon as common } from "../../../i18n/locales/zh-CN.common";
    import { zhCNAssistant as assistant } from "../../../i18n/locales/zh-CN.assistant";
    const dict = { common, assistant };
    const lookup = (key) => {
      let cur = dict;
      for (const part of key.split(".")) {
        if (cur == null || typeof cur !== "object") return key;
        cur = cur[part];
      }
      return typeof cur === "string" ? cur : key;
    };
    export const t = (key) => lookup(key);
    export const useDokodI18n = () => ({ t, locale: "zh-CN" });
    export const formatLocaleDateTime = (v) => String(v ?? "");
    export const formatLocaleNumber = (v) => String(v ?? "");
  `,
  "../../../shared/chat/quickPromptLibraryLazy": `
    export const preloadQuickPromptLibraryModal = () => {
      globalThis.__emptyIdeasTestHost.modalState.preloadCalls += 1;
    };
    export const LazyQuickPromptLibraryModal = (props) => {
      globalThis.__emptyIdeasTestHost.modalState.lastProps = {
        open: props.open,
        initialMode: props.initialMode,
        templatesOnly: props.templatesOnly,
      };
      return props.open
        ? <div data-testid="mock-prompt-library-modal" data-initial-mode={props.initialMode} />
        : null;
    };
  `,
  "../../../shared/chat/ChatLayout": `
    export const AgentAvatar = ({ label }) => <span data-avatar={label} />;
    export const resolveAgentArtwork = () => null;
  `,
  "../../../shared/useVisibleSnapshot": `
    import { useSnapshot } from "valtio";
    export const usePaneSnapshot = (store) => useSnapshot(store);
  `,
  "../../computer-directory/presentation": `
    export const useCloudComputers = () => globalThis.__emptyIdeasTestHost.workbenchHolder.current.cloudComputers;
    export const useComputers = () => globalThis.__emptyIdeasTestHost.workbenchHolder.current.cloudComputers;
  `,
};

const result = await esbuild.build({
  stdin: {
    contents: `
      export { useEmptyCapabilitiesPromptLibrary } from "./AssistantEmptyCapabilitiesTrigger";
      export { AssistantEmptyConfigChip } from "./AssistantEmptyConfigChip";
      export { appendStagedPrompt } from "../domain/stagedPrompt";
    `,
    resolveDir: fileURLToPath(new URL(".", import.meta.url)),
  },
  write: false,
  bundle: true,
  platform: "node",
  format: "esm",
  jsx: "automatic",
  external: ["react", "react-dom", "valtio", "valtio/vanilla", "@dokod/sdk"],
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

const entry = new URL("./test-empty-capabilities-trigger.mjs", import.meta.url).href;
const hooks = registerHooks({
  resolve: (id, ctx, next) =>
    id === entry ? { url: entry, shortCircuit: true } : next(id, ctx),
  load: (url, ctx, next) =>
    url === entry
      ? { format: "module", source: result.outputFiles[0].text, shortCircuit: true }
      : next(url, ctx),
});
const {
  useEmptyCapabilitiesPromptLibrary,
  AssistantEmptyConfigChip,
  appendStagedPrompt,
} = await import(entry);
hooks.deregister();

async function mount(node: React.ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(node);
  });
  return {
    container,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe("Assistant prompt library hook and progressive settings chip", () => {
  after(() => {
    dom.window.close();
  });

  it("renders account RouterProfile instead of stale draft/thread, omits target when uninitialized, and flags cleared profile", async () => {
    const antigravity = proxy({
      ref: { computerId: "computer-1", agentKey: "antigravity" },
      label: "Antigravity",
      management: { state: "installed", account: "signed_in" },
      availability: { status: "available" },
      sourceSummary: [{ modelSourceId: "official-ag", kind: "official_subscription" }],
      sources: { store: proxy({ modelCatalogs: {} }) },
      operation: { phase: "idle", kind: "install" },
      action: null,
    });
    const codex = proxy({
      ref: { computerId: "computer-1", agentKey: "codex" },
      label: "Codex",
      management: { state: "installed", account: "signed_in" },
      availability: { status: "available" },
      sourceSummary: [{ modelSourceId: "official-codex", kind: "official_subscription" }],
      sources: { store: proxy({ modelCatalogs: {} }) },
      operation: { phase: "idle", kind: "install" },
      action: null,
    });
    const managementStore = proxy({
      directory: { phase: "ready" },
      agentsByComputer: {
        "computer-1": { antigravity, codex },
      },
    });
    workbenchHolder.current = {
      cloudComputers: [{ computerId: "computer-1", kind: "cloud" }],
      management: {
        store: managementStore,
        agents: (computerId: string) =>
          computerId === "computer-1" ? [antigravity, codex] : [],
      },
    };
    const routerProfileStore = proxy({
      profile: {
        computerId: "computer-1",
        agentKey: "antigravity",
        modelSourceId: "official-ag",
        model: "gemini-4-hydrogen",
        reasoningEffort: "",
        speed: "",
        compactThreshold: "0",
        backup: null,
      } as {
        computerId: string;
        agentKey: string;
        modelSourceId: string;
        model: string;
        reasoningEffort: string;
        speed: string;
        compactThreshold: string;
        backup: null;
      } | null,
      profileState: "configured" as "configured" | "inherited" | "uninitialized" | "cleared" | null,
      usageLimits: null,
      phase: "ready",
      refreshing: false,
      saving: false,
      error: "",
    });
    routerProfileHolder.current = { store: routerProfileStore };
    const service = {
      store: proxy({
        selectedRouterConversationId: "rc-main",
        agent: {
          setupState: "ready",
          routerProfile: routerProfileStore.profile,
          routerProfileState: "configured" as "configured" | "inherited" | "uninitialized" | "cleared",
        },
      }),
      // Stale local draft still points to Codex; chip must ignore it.
      draft: {
        store: proxy({
          selection: { computerId: "computer-1", agentKey: "codex", modelSourceId: "official-codex", model: "gpt-6.2-sol" },
          agents: [{ value: "codex", label: "Codex" }],
        }),
      },
    };

    const view = await mount(h(AssistantEmptyConfigChip, { service, onOpenSettings() {} }));
    try {
      const trigger = () => view.container.querySelector('[data-testid="assistant-empty-settings-trigger"]');
      assert.match(trigger()?.textContent ?? "", /Antigravity/);
      assert.doesNotMatch(trigger()?.textContent ?? "", /Codex/);
      assert.equal(trigger()?.getAttribute("data-attention"), null);

      // Uninitialized first-time account: show only doko settings, no guessed target or attention styling.
      await act(async () => {
        routerProfileStore.profile = null;
        routerProfileStore.profileState = "uninitialized";
        service.store.agent.routerProfile = null;
        service.store.agent.routerProfileState = "uninitialized";
      });
      assert.equal(view.container.querySelector(".dokod-assistant-empty-config-target"), null);
      assert.equal(trigger()?.getAttribute("data-attention"), null);

      // Explicitly cleared in routerProfileStore ALONE (while service.store.agent still
      // carries the older Antigravity snapshot): chip must NOT resurrect Antigravity.
      await act(async () => {
        routerProfileStore.profile = {
          computerId: "computer-1",
          agentKey: "antigravity",
          modelSourceId: "official-ag",
          model: "gemini-4-hydrogen",
          reasoningEffort: "",
          speed: "",
          compactThreshold: "0",
          backup: null,
        };
        routerProfileStore.profileState = "configured";
        service.store.agent.routerProfile = routerProfileStore.profile;
        service.store.agent.routerProfileState = "configured";
      });
      assert.match(trigger()?.textContent ?? "", /Antigravity/);
      await act(async () => {
        routerProfileStore.profile = null;
        routerProfileStore.profileState = "cleared";
      });
      assert.equal(view.container.querySelector(".dokod-assistant-empty-config-target"), null);
      assert.equal(trigger()?.getAttribute("data-attention"), "true");
    } finally {
      await view.unmount();
    }
  });
});
