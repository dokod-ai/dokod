import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio";
import type {
  AgentManagementService,
  AgentSourcesService,
  ModelSource,
  ModelSourceWrite,
} from "../contract";
import type { AgentSourcesState } from "../domain/models";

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
  "HTMLInputElement",
  "HTMLFormElement",
  "SVGElement",
  "Element",
  "MutationObserver",
  "Event",
  "CustomEvent",
  "MouseEvent",
  "KeyboardEvent",
  "PointerEvent",
  "DOMRect",
  "getComputedStyle",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "DocumentFragment",
] as const) {
  if (key in window) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value: (window as unknown as Record<string, unknown>)[key],
    });
  }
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
  "data:text/javascript,export function t(key){return key;} export function useDokodI18n(){return {t, locale:'zh-CN'};} export function ensureI18nNamespaces(){return Promise.resolve();}";
const SOUND_STUB_URL =
  "data:text/javascript,export function parseUiSoundAttribute(){return null;} export function playUiSound(){}";
const QUICK_TOOLTIP_STUB_URL =
  "data:text/javascript,export function QuickTooltip({ children }){ return children; }";
const computerDirectory = proxy({ directory: { computers: [] as Array<Record<string, string>> } });
(globalThis as unknown as Record<string, unknown>).__computerDirectory = { store: computerDirectory };
const DI_STUB_URL =
  "data:text/javascript,export function createDecorator(id){ return { toString: () => String(id) }; } export function useService(id){ if (String(id) === 'dokod-computer-directory') return globalThis.__computerDirectory; throw new Error('Unexpected useService call'); }";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@dokod/infra/di") {
      return { url: DI_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "#sound" || specifier === "@dokod/ui-system/sound") {
      return { url: SOUND_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/QuickTooltip")) {
      return { url: QUICK_TOOLTIP_STUB_URL, shortCircuit: true };
    }
    if (
      specifier.endsWith(".css") ||
      specifier.endsWith(".svg") ||
      specifier.endsWith(".png") ||
      specifier.endsWith(".webp") ||
      specifier.endsWith(".gif")
    ) {
      return { url: "data:text/javascript,export default '';", shortCircuit: true };
    }
    if (specifier.startsWith("#")) {
      const uiRoot = new URL("../../../../../../packages/ui-system/src/", import.meta.url);
      const basePath = fileURLToPath(new URL(specifier.slice(1), uiRoot));
      for (const candidate of [
        `${basePath}.ts`,
        `${basePath}.tsx`,
        `${basePath}/index.ts`,
        `${basePath}/index.tsx`,
      ]) {
        if (existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    if (specifier.startsWith("@dokod/ui-system/")) {
      const sub = specifier.slice("@dokod/ui-system/".length);
      const uiRoot = new URL("../../../../../../packages/ui-system/src/", import.meta.url);
      const basePath = fileURLToPath(new URL(sub, uiRoot));
      for (const candidate of [
        `${basePath}.ts`,
        `${basePath}.tsx`,
        `${basePath}/index.ts`,
        `${basePath}/index.tsx`,
      ]) {
        if (existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL) {
      const basePath = fileURLToPath(new URL(specifier, context.parentURL));
      for (const candidate of [
        basePath,
        `${basePath}.ts`,
        `${basePath}.tsx`,
        `${basePath}/index.ts`,
        `${basePath}/index.tsx`,
      ]) {
        if (existsSync(candidate) && statSync(candidate).isFile()) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file://") && (url.endsWith(".tsx") || url.endsWith(".ts"))) {
      const filename = fileURLToPath(url);
      const source = readFileSync(filename, "utf8");
      const transformed = esbuild.transformSync(source, {
        loader: filename.endsWith(".tsx") ? "tsx" : "ts",
        jsx: "automatic",
        format: "esm",
        target: "es2022",
        sourcefile: filename,
      });
      return {
        format: "module",
        shortCircuit: true,
        source: transformed.code,
      };
    }
    return nextLoad(url, context);
  },
});

const React = await import("react");
const { act, createElement: h } = React;
const { createRoot } = await import("react-dom/client");
const { TooltipProvider } = (await import(
  "@dokod/ui-system/components/tooltip"
)) as typeof import("@dokod/ui-system/components/tooltip");
const {
  AgentModelSources,
  resolveAvailableModelSourceTabs,
  resolveDefaultModelSourceTab,
} = await import("./AgentModelSources.tsx");

function createStubServices(options?: {
  computerId?: string;
  agentKey?: string;
  phase?: AgentSourcesState["phase"];
  catalog?: Array<{ agentKey: string; displayName: string; modelApis?: string[] }>;
  catalogSources?: ModelSource[];
  boundSources?: ModelSource[];
  agentsByComputer?: Record<
    string,
    Record<string, { sourceSummary: Array<{ modelSourceId: string; kind: "api" | "official_subscription" }> }>
  >;
  onSave?: (
    input: ModelSourceWrite,
    store: AgentSourcesState,
    saveOptions?: { readonly bind?: boolean },
  ) => Promise<boolean>;
  onDeleteSource?: (id: string) => Promise<{ ok: true } | { ok: false; error: string; errorCode: string }>;
}) {
  const savedPayloads: ModelSourceWrite[] = [];
  const saveOptionsList: Array<{ readonly bind?: boolean } | undefined> = [];
  const unboundIds: string[] = [];
  const deletedIds: string[] = [];
  const boundSources = options?.boundSources ?? [];
  const catalogSources = options?.catalogSources ?? [];

  const sourcesStore = proxy<AgentSourcesState>({
    phase: options?.phase ?? "ready",
    refreshing: false,
    busy: false,
    error: "",
    errorCode: "",
    sources: [...boundSources],
    modelCatalogs: {},
  });

  const managementStore = proxy({
    sources: [...catalogSources],
    directory: { catalog: options?.catalog ?? [] },
    agentsByComputer: options?.agentsByComputer ?? {},
  });

  const service: AgentSourcesService = {
    computerId: options?.computerId,
    agentKey: options?.agentKey,
    store: sourcesStore,
    canMutate: () => true,
    refreshConfiguration: async () => {},
    refresh: async () => {},
    refreshModels: async () => {},
    waitForModelObservation: async () => false,
    readSources: async () => sourcesStore.sources,
    readModels: async () => null,
    seedSources: () => {},
    seedModelCatalog: () => {},
    bind: async () => true,
    unbind: async (id) => {
      unboundIds.push(id);
      return true;
    },
    save: async (input, saveOptions) => {
      savedPayloads.push(input);
      saveOptionsList.push(saveOptions);
      if (options?.onSave) return options.onSave(input, sourcesStore, saveOptions);
      return true;
    },
    clearError: () => {
      sourcesStore.error = "";
      sourcesStore.errorCode = "";
    },
  };

  const account = {
    store: managementStore,
    deleteSource: async (id: string) => {
      deletedIds.push(id);
      if (options?.onDeleteSource) return options.onDeleteSource(id);
      managementStore.sources = managementStore.sources.filter((item) => item.modelSourceId !== id);
      sourcesStore.sources = sourcesStore.sources.filter((item) => item.modelSourceId !== id);
      return { ok: true as const };
    },
  } as unknown as AgentManagementService;

  return { service, account, savedPayloads, saveOptionsList, unboundIds, deletedIds };
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
}

describe("resolveAvailableModelSourceTabs & resolveDefaultModelSourceTab", () => {
});

describe("AgentModelSources Direction B segmented flow", () => {
  it("switches across Official and API Key via SegmentBar and enforces Anthropic protocol behavior", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const { service, account, savedPayloads } = createStubServices();

    try {
      await act(async () => {
        root.render(
          h(
            TooltipProvider,
            null,
            h(AgentModelSources, {
              service,
              account,
              officialSegment: {
                visible: true,
                signedIn: true,
                pending: false,
                content: h("div", { "data-testid": "official-panel-stub" }, "official-stub"),
              },
              sourceSummary: [{ modelSourceId: "official-1", kind: "official_subscription", name: "Official" }],
              resetKey: 1,
            }),
          ),
        );
      });

      const tablist = container.querySelector<HTMLElement>(
        '[data-slot="segment-bar"][role="tablist"]',
      );
      assert.ok(tablist);
      const tabs = [...tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      assert.equal(tabs.length, 2);
      assert.equal(tabs[0]?.getAttribute("aria-selected"), "true");
      assert.ok(container.querySelector('[data-testid="official-panel-stub"]'));

      // Switch to API Key tab -> opens Add form directly with no empty gate box
      await act(async () => {
        tabs[1]?.click();
      });
      assert.equal(container.querySelector(".dokod-source-empty-box"), null);
      assert.ok(container.querySelector("form.dokod-source-form"));

      assert.ok(!container.querySelector('form [role="radiogroup"]'));
      const advanced = container.querySelector<HTMLButtonElement>('form button[aria-expanded="false"]');
      assert.ok(advanced);
      await act(async () => advanced.click());
      const radioGroups = [
        ...container.querySelectorAll<HTMLElement>('[data-slot="segment-bar"][role="radiogroup"]'),
      ];
      assert.equal(radioGroups.length, 2);

      // Switch protocol to Anthropic -> API Format SegmentBar hides & Base URL placeholder updates
      const anthropicRadio = radioGroups[0]?.querySelector<HTMLButtonElement>(
        'button[data-value="anthropic"]',
      );
      assert.ok(anthropicRadio);
      await act(async () => {
        anthropicRadio.click();
      });
      assert.equal(
        container.querySelectorAll('[data-slot="segment-bar"][role="radiogroup"]').length,
        1,
      );
      const baseUrlInput = container.querySelector<HTMLInputElement>('input[type="url"]');
      assert.equal(baseUrlInput?.placeholder, "https://api.anthropic.com");

      // Fill required fields and submit -> saves with protocol="anthropic" & wireApi="responses"
      const nameInput = container.querySelector<HTMLInputElement>('input:not([type="url"]):not([type="password"])');
      const keyInput = container.querySelector<HTMLInputElement>('input[type="password"]');
      const form = container.querySelector<HTMLFormElement>("form.dokod-source-form");
      assert.ok(nameInput && baseUrlInput && keyInput && form);
      await act(async () => {
        setInputValue(nameInput, "Claude Proxy");
        setInputValue(baseUrlInput, "https://proxy.example.test");
        setInputValue(keyInput, "sk-ant-test");
      });
      await act(async () => {
        form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      });
      assert.equal(savedPayloads.length, 1);
      assert.equal(savedPayloads[0]?.protocol, "anthropic");
      assert.equal(savedPayloads[0]?.wireApi, "responses");
      assert.equal(savedPayloads[0]?.name, "Claude Proxy");
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("preserves API Key draft across tab switches, keeps official panel alive, and resets on agent change", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const first = createStubServices();
    const second = createStubServices();
    let officialMounts = 0;
    let officialUnmounts = 0;

    function OfficialProbe({ active }: { active: boolean }) {
      const [code, setCode] = React.useState("");
      React.useEffect(() => {
        officialMounts += 1;
        return () => {
          officialUnmounts += 1;
        };
      }, []);
      return h(
        "div",
        { "data-testid": "official-probe", "data-active": active ? "true" : "false" },
        h("input", {
          "data-testid": "official-code-input",
          value: code,
          onChange: (e: React.ChangeEvent<HTMLInputElement>) => setCode(e.target.value),
        }),
      );
    }

    try {
      await act(async () => {
        root.render(
          h(
            TooltipProvider,
            null,
            h(AgentModelSources, {
              service: first.service,
              account: first.account,
              officialSegment: {
                visible: true,
                signedIn: true,
                pending: false,
                content: ({ active }) => h(OfficialProbe, { active }),
              },
              sourceSummary: [{ modelSourceId: "official-1", kind: "official_subscription", name: "Official" }],
              resetKey: 1,
            }),
          ),
        );
      });

      assert.equal(officialMounts, 1);
      assert.equal(officialUnmounts, 0);

      // Verify tab <-> tabpanel ARIA linkage
      const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      const officialPanel = container.querySelector<HTMLElement>('[role="tabpanel"][data-source-tab="official"]');
      assert.ok(officialPanel);
      assert.equal(tabs[0]?.getAttribute("aria-controls"), officialPanel.id);
      assert.equal(officialPanel.getAttribute("aria-labelledby"), tabs[0]?.id);

      // Type into official panel input
      const officialInput = container.querySelector<HTMLInputElement>('[data-testid="official-code-input"]');
      assert.ok(officialInput);
      await act(async () => {
        setInputValue(officialInput, "secret-auth-code");
      });

      // Switch to API Key tab and start filling an unsaved draft
      await act(async () => {
        tabs[1]?.click();
      });
      const apiKeyPanel = container.querySelector<HTMLElement>('[role="tabpanel"][data-source-tab="apikey"]');
      assert.ok(apiKeyPanel);
      assert.equal(tabs[1]?.getAttribute("aria-controls"), apiKeyPanel.id);
      assert.equal(apiKeyPanel.getAttribute("aria-labelledby"), tabs[1]?.id);
      assert.equal(officialPanel.hidden, true);
      assert.equal(officialUnmounts, 0);

      assert.equal(container.querySelector(".dokod-source-empty-box"), null);
      const nameInput = container.querySelector<HTMLInputElement>(
        'form.dokod-source-form input:not([type="url"]):not([type="password"])',
      );
      assert.ok(nameInput);
      await act(async () => {
        setInputValue(nameInput, "Unsaved Gateway");
      });

      // Switch back to Official -> official panel never unmounted and keeps code
      await act(async () => {
        tabs[0]?.click();
      });
      assert.equal(officialMounts, 1);
      assert.equal(officialUnmounts, 0);
      assert.equal(officialPanel.hidden, false);
      assert.equal(
        container.querySelector<HTMLInputElement>('[data-testid="official-code-input"]')?.value,
        "secret-auth-code",
      );

      // Switch back to API Key -> unsaved form draft is still open and intact!
      await act(async () => {
        tabs[1]?.click();
      });
      assert.equal(
        container.querySelector<HTMLInputElement>(
          'form.dokod-source-form input:not([type="url"]):not([type="password"])',
        )?.value,
        "Unsaved Gateway",
      );

      // Clicking Cancel clears the draft cleanly while keeping the Add form open (no empty gate box)
      const cancelBtn = container.querySelector<HTMLButtonElement>(
        '.dokod-source-form__footer-actions button[type="button"]',
      );
      assert.ok(cancelBtn);
      await act(async () => {
        cancelBtn.click();
      });
      assert.equal(container.querySelector(".dokod-source-empty-box"), null);
      const draftInput = container.querySelector<HTMLInputElement>(
        'form.dokod-source-form input:not([type="url"]):not([type="password"])',
      );
      assert.ok(draftInput);
      assert.equal(draftInput.value, "");

      // Switching Agent service resets unsaved draft cleanly
      await act(async () => {
        setInputValue(draftInput, "Draft Before Agent Switch");
      });
      await act(async () => {
        root.render(
          h(
            TooltipProvider,
            null,
            h(AgentModelSources, {
              service: second.service,
              account: second.account,
              officialSegment: {
                visible: true,
                signedIn: false,
                pending: false,
                content: ({ active }) => h(OfficialProbe, { active }),
              },
              sourceSummary: [{ modelSourceId: "official-1", kind: "official_subscription", name: "Official" }],
              resetKey: 2,
            }),
          ),
        );
      });
      assert.equal(container.querySelector("form.dokod-source-form"), null);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("forces official tab once on forceOfficialToken even with bound API keys, and converges tab fallback cleanly", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const boundKey: ModelSource = {
      modelSourceId: "key-1",
      kind: "api",
      name: "Gateway",
      baseUrl: "https://api.openai.com/v1",
      protocol: "openai",
      wireApi: "responses",
      agentKey: "",
    };
    const { service, account } = createStubServices({
      catalogSources: [boundKey],
      boundSources: [boundKey],
    });

    try {
      // Opening with forceOfficialToken=1 lands on Official even though API Key is bound
      await act(async () => {
        root.render(
          h(
            TooltipProvider,
            null,
            h(AgentModelSources, {
              service,
              account,
              officialSegment: {
                visible: true,
                signedIn: false,
                pending: false,
                content: h("div", { "data-testid": "official-forced" }, "official"),
              },
              forceOfficialToken: 1,
              resetKey: 1,
            }),
          ),
        );
      });

      const getTabs = () => [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      assert.equal(getTabs().length, 2);
      assert.equal(getTabs()[0]?.getAttribute("aria-selected"), "true");

      // User switches to API Key -> stays on API Key (token 1 is already consumed)
      await act(async () => {
        getTabs()[1]?.click();
      });
      assert.equal(getTabs()[1]?.getAttribute("aria-selected"), "true");

      // Clicking edit on an API key and cancelling restores focus to that edit button
      const editBtn = container.querySelector<HTMLButtonElement>(".dokod-source-key-item__info");
      assert.ok(editBtn);
      await act(async () => {
        editBtn.click();
      });
      const cancelBtn = container.querySelector<HTMLButtonElement>(
        '.dokod-source-form__footer-actions button[type="button"]',
      );
      assert.ok(cancelBtn);
      await act(async () => {
        cancelBtn.click();
      });
      assert.equal(
        document.activeElement,
        container.querySelector<HTMLButtonElement>(".dokod-source-key-item__info"),
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("restores user-selected or forced official tab after a transient disappearance during refresh", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const boundKey: ModelSource = {
      modelSourceId: "key-1",
      kind: "api",
      name: "Gateway",
      baseUrl: "https://api.openai.com/v1",
      protocol: "openai",
      wireApi: "responses",
      agentKey: "",
    };
    const { service, account } = createStubServices({
      catalogSources: [boundKey],
      boundSources: [boundKey],
    });
    const render = (officialVisible: boolean) =>
      root.render(
        h(
          TooltipProvider,
          null,
          h(AgentModelSources, {
            service,
            account,
            officialSegment: {
              visible: officialVisible,
              signedIn: false,
              pending: false,
              content: h("div", { "data-testid": "official-panel" }, "official"),
            },
            resetKey: 1,
          }),
        ),
      );
    try {
      await act(async () => render(true));
      const getTabs = () => [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      // Default starts on API Key because an API key is bound and official is signed out.
      assert.equal(getTabs().length, 2);
      assert.equal(getTabs()[1]?.getAttribute("aria-selected"), "true");

      // User explicitly clicks Official.
      await act(async () => getTabs()[0]?.click());
      assert.equal(getTabs()[0]?.getAttribute("aria-selected"), "true");

      // Official tab momentarily vanishes during a directory refresh -> falls back to single API Key view.
      await act(async () => render(false));
      assert.equal(getTabs().length, 0);
      assert.equal(container.querySelector('[data-testid="official-panel"]'), null);
      assert.ok(container.querySelector('[data-source-tab="apikey"]'));

      // Official tab reappears -> automatically restored without snapping user onto API Key.
      await act(async () => render(true));
      assert.equal(getTabs().length, 2);
      assert.equal(getTabs()[0]?.getAttribute("aria-selected"), "true");
      assert.ok(container.querySelector('[data-testid="official-panel"]'));
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("exposes unbound and protocol-incompatible account keys with atomic delete, double-click guard, and in-dialog error", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const incompatibleKey: ModelSource = {
      modelSourceId: "key-anthropic",
      kind: "api",
      name: "Broken Anthropic Key",
      baseUrl: "https://broken.example.test",
      protocol: "anthropic",
      wireApi: "responses",
      agentKey: "",
    };
    let resolveDelete!: (
      value: { ok: true } | { ok: false; error: string; errorCode: string },
    ) => void;
    const { service, account, unboundIds, deletedIds } = createStubServices({
      agentKey: "codex",
      catalog: [
        { agentKey: "codex", displayName: "Codex", modelApis: ["openai.responses"] },
      ],
      catalogSources: [incompatibleKey],
      boundSources: [],
      onDeleteSource: () =>
        new Promise((resolve) => {
          resolveDelete = resolve;
        }),
    });

    try {
      await act(async () => {
        root.render(
          h(
            TooltipProvider,
            null,
            h(AgentModelSources, {
              service,
              account,
              officialSegment: { visible: false, signedIn: false, pending: false, content: null },
              resetKey: 1,
            }),
          ),
        );
      });

      // Unbound incompatible key is visible in the list (not hidden behind empty add form).
      const row = container.querySelector<HTMLElement>('.dokod-source-key-item[aria-label="Broken Anthropic Key"]');
      assert.ok(row);
      const bindSwitch = row.querySelector<HTMLButtonElement>('[role="switch"]');
      assert.ok(bindSwitch);
      assert.equal(bindSwitch.disabled, true, "incompatible key switch must remain disabled");

      // Clicking row enters edit view where Delete is enabled.
      const infoBtn = row.querySelector<HTMLButtonElement>(".dokod-source-key-item__info");
      assert.ok(infoBtn);
      await act(async () => infoBtn.click());
      const deleteBtn = container.querySelector<HTMLButtonElement>(
        '.dokod-source-form__footer button[data-variant="destructive"]',
      );
      assert.ok(deleteBtn);
      assert.equal(deleteBtn.disabled, false);

      await act(async () => deleteBtn.click());
      const dialog = document.body.querySelector<HTMLElement>('[role="dialog"][data-state="open"]');
      assert.ok(dialog);
      const confirmBtn = dialog.querySelector<HTMLButtonElement>('button[data-variant="destructive"]');
      assert.ok(confirmBtn);

      // Click confirm -> immediately becomes busy, blocking a second click; does not call unbind.
      await act(async () => confirmBtn.click());
      assert.equal(deletedIds.length, 1);
      assert.equal(unboundIds.length, 0);
      assert.equal(confirmBtn.disabled, true);
      await act(async () => confirmBtn.click());
      assert.equal(deletedIds.length, 1, "double click while deleting must not fire a second request");

      // Failure renders inline inside the confirmation dialog and keeps it open.
      await act(async () => {
        resolveDelete({ ok: false, error: "delete failed reason", errorCode: "UNAVAILABLE" });
      });
      const dialogAlert = dialog.querySelector<HTMLElement>('.dokod-source-delete-body [role="alert"]');
      assert.ok(dialogAlert);
      assert.equal(dialogAlert.textContent, "delete failed reason");
      assert.equal(confirmBtn.disabled, false);

      // Retry succeeds -> dialog closes automatically and clears error.
      await act(async () => confirmBtn.click());
      assert.equal(deletedIds.length, 2);
      await act(async () => {
        resolveDelete({ ok: true });
      });
      assert.equal(
        document.body.querySelector('[role="dialog"][data-state="open"]'),
        null,
      );
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("shows inline field errors for invalid URL and over-256-byte name, and places submit errors above the footer", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const { service, account, savedPayloads } = createStubServices({
      onSave: async (_input, store) => {
        store.error = "server unavailable";
        store.errorCode = "UNAVAILABLE";
        return false;
      },
    });

    try {
      await act(async () => {
        root.render(
          h(
            TooltipProvider,
            null,
            h(AgentModelSources, {
              service,
              account,
              apiKeyOnly: true,
              defaultAdding: true,
            }),
          ),
        );
      });

      const form = container.querySelector<HTMLFormElement>("form.dokod-source-form");
      const nameInput = container.querySelector<HTMLInputElement>('input:not([type="url"]):not([type="password"])');
      const baseUrlInput = container.querySelector<HTMLInputElement>('input[type="url"]');
      const keyInput = container.querySelector<HTMLInputElement>('input[type="password"]');
      assert.ok(form && nameInput && baseUrlInput && keyInput);
      assert.equal(form.noValidate, true);

      // Submit invalid URL and >256-byte Chinese name -> blocked client-side with inline field errors.
      await act(async () => {
        setInputValue(nameInput, "名".repeat(86));
        setInputValue(baseUrlInput, "not-a-valid-url");
        setInputValue(keyInput, "sk-valid");
      });
      await act(async () => {
        form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      });
      assert.equal(savedPayloads.length, 0);
      assert.equal(nameInput.getAttribute("aria-invalid"), "true");
      assert.equal(baseUrlInput.getAttribute("aria-invalid"), "true");
      assert.equal(document.activeElement, nameInput);
      const fieldErrors = [...container.querySelectorAll<HTMLElement>(".dokod-source-form__field-error")];
      assert.equal(fieldErrors.length, 2);

      // Editing clears field errors; valid input with surrounding spaces gets trimmed before save.
      await act(async () => {
        setInputValue(nameInput, "  Valid Name  ");
        setInputValue(baseUrlInput, "  https://api.openai.com/v1  ");
        setInputValue(keyInput, "  sk-trimmed  ");
      });
      assert.equal(nameInput.getAttribute("aria-invalid"), null);
      assert.equal(baseUrlInput.getAttribute("aria-invalid"), null);

      await act(async () => {
        form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      });
      assert.equal(savedPayloads.length, 1);
      assert.equal(savedPayloads[0]?.name, "Valid Name");
      assert.equal(savedPayloads[0]?.baseUrl, "https://api.openai.com/v1");
      assert.equal(savedPayloads[0]?.apiKey, "sk-trimmed");

      // Non-field server error renders right above the footer, NOT in a top banner.
      assert.equal(container.querySelector(".dokod-source-error-banner"), null);
      const submitError = container.querySelector<HTMLElement>('.dokod-source-form__submit-error [role="alert"]');
      assert.ok(submitError);
      assert.equal(submitError.textContent, "server unavailable");
      const footer = container.querySelector<HTMLElement>(".dokod-source-form__footer");
      assert.equal(submitError.closest(".dokod-source-form__submit-error")?.nextElementSibling, footer);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("edits unbound/incompatible keys with bind:false, prompts inline when Base URL changes without API key, and focuses server field errors", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const incompatibleKey: ModelSource = {
      modelSourceId: "key-other",
      kind: "api",
      name: "Anthropic Key",
      baseUrl: "https://api.anthropic.com",
      protocol: "anthropic",
      wireApi: "responses",
      agentKey: "",
    };
    let rejectNextSave = true;
    const { service, account, savedPayloads, saveOptionsList } = createStubServices({
      agentKey: "codex",
      catalog: [{ agentKey: "codex", displayName: "Codex", modelApis: ["openai.responses"] }],
      catalogSources: [incompatibleKey],
      boundSources: [],
      onSave: async (_input, store) => {
        if (rejectNextSave) {
          rejectNextSave = false;
          store.error = "server bad base url";
          store.errorCode = "MODEL_SOURCE_BASE_URL_INVALID";
          return false;
        }
        return true;
      },
    });

    try {
      await act(async () => {
        root.render(
          h(
            TooltipProvider,
            null,
            h(AgentModelSources, {
              service,
              account,
              officialSegment: { visible: false, signedIn: false, pending: false, content: null },
              resetKey: 1,
            }),
          ),
        );
      });

      const infoBtn = container.querySelector<HTMLButtonElement>(".dokod-source-key-item__info");
      assert.ok(infoBtn);
      await act(async () => infoBtn.click());

      const form = container.querySelector<HTMLFormElement>("form.dokod-source-form");
      const nameInput = container.querySelector<HTMLInputElement>('input:not([type="url"]):not([type="password"])');
      const baseUrlInput = container.querySelector<HTMLInputElement>('input[type="url"]');
      const keyInput = container.querySelector<HTMLInputElement>('input[type="password"]');
      const saveBtn = container.querySelector<HTMLButtonElement>('button[type="submit"]');
      assert.ok(form && nameInput && baseUrlInput && keyInput && saveBtn);

      // Clean edit form keeps Save disabled even for an unbound key (H2).
      assert.equal(saveBtn.disabled, true);

      // Changing Base URL leaves Save clickable and shows inline API key error + focuses API key input (M3).
      await act(async () => {
        setInputValue(baseUrlInput, "https://proxy.anthropic.example/v1");
      });
      assert.equal(saveBtn.disabled, false);
      await act(async () => {
        form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      });
      assert.equal(savedPayloads.length, 0);
      assert.equal(keyInput.getAttribute("aria-invalid"), "true");
      assert.equal(document.activeElement, keyInput);

      // Supplying replacement key submits with { bind: false }; server MODEL_SOURCE_BASE_URL_INVALID focuses Base URL (L4).
      await act(async () => {
        setInputValue(keyInput, "sk-new-key");
      });
      await act(async () => {
        form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      });
      assert.equal(savedPayloads.length, 1);
      assert.deepEqual(saveOptionsList[0], { bind: false });
      assert.equal(baseUrlInput.getAttribute("aria-invalid"), "true");
      assert.equal(document.activeElement, baseUrlInput);

      // Retry succeeds with { bind: false } and returns to list.
      await act(async () => {
        form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      });
      assert.equal(savedPayloads.length, 2);
      assert.deepEqual(saveOptionsList[1], { bind: false });
      assert.equal(container.querySelector("form.dokod-source-form"), null);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("closes defaultAdding dialog on cancel even with existing account keys, keeps summary bound placement while loading, and shows impact on delete", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const sharedKey: ModelSource = {
      modelSourceId: "key-shared",
      kind: "api",
      name: "Shared Key",
      baseUrl: "https://api.openai.com/v1",
      protocol: "openai",
      wireApi: "responses",
      agentKey: "",
    };

    // 1. defaultAdding cancel invokes onCancelAdding even when account already has keys (L5).
    let cancelled = 0;
    const addHarness = createStubServices({
      catalogSources: [sharedKey],
      boundSources: [],
    });
    try {
      await act(async () => {
        root.render(
          h(
            TooltipProvider,
            null,
            h(AgentModelSources, {
              service: addHarness.service,
              account: addHarness.account,
              apiKeyOnly: true,
              defaultAdding: true,
              onCancelAdding: () => {
                cancelled += 1;
              },
            }),
          ),
        );
      });
      const cancelBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
        (btn) => btn.textContent === "common.actions.cancel",
      );
      assert.ok(cancelBtn);
      await act(async () => cancelBtn.click());
      assert.equal(cancelled, 1);

      // 2. Loading phase with sourceSummary keeps bound key in top section (not Other account keys) (M5),
      //    and delete confirmation uses deleteConfirmImpact when Agents bind the key (M6).
      const listHarness = createStubServices({
        agentKey: "codex",
        phase: "loading",
        catalog: [
          { agentKey: "codex", displayName: "Codex" },
          { agentKey: "claude-code", displayName: "Claude Code" },
        ],
        catalogSources: [sharedKey],
        boundSources: [],
        agentsByComputer: {
          "comp-1": {
            codex: { sourceSummary: [{ modelSourceId: "key-shared", kind: "api" }] },
            "claude-code": { sourceSummary: [{ modelSourceId: "key-shared", kind: "api" }] },
          },
        },
      });
      await act(async () => {
        root.render(
          h(
            TooltipProvider,
            null,
            h(AgentModelSources, {
              service: listHarness.service,
              account: listHarness.account,
              sourceSummary: [{ modelSourceId: "key-shared", kind: "api", name: "Shared Key" }],
              officialSegment: { visible: false, signedIn: false, pending: false, content: null },
              resetKey: 2,
            }),
          ),
        );
      });
      assert.equal(container.querySelector(".dokod-source-section"), null);
      const row = container.querySelector<HTMLElement>('.dokod-source-key-item[aria-label="Shared Key"]');
      assert.equal(row?.getAttribute("data-bound"), "true");

      // Switch to ready to open delete confirm and verify impact copy key is used.
      listHarness.service.store.phase = "ready" as never;
      listHarness.service.store.sources = [sharedKey] as never;
      await act(async () => {
        await Promise.resolve();
      });
      const infoBtn = row?.querySelector<HTMLButtonElement>(".dokod-source-key-item__info");
      assert.ok(infoBtn);
      await act(async () => infoBtn.click());
      const deleteBtn = container.querySelector<HTMLButtonElement>(
        '.dokod-source-form__footer button[data-variant="destructive"]',
      );
      assert.ok(deleteBtn);
      await act(async () => deleteBtn.click());
      const dialog = document.body.querySelector<HTMLElement>('[role="dialog"][data-state="open"]');
      assert.ok(dialog);
      assert.ok(dialog.textContent?.includes("computers.management.sources.deleteConfirmImpact"));
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("lists every computer each affected Agent uses the source on when confirming a delete", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const sharedKey: ModelSource = {
      modelSourceId: "key-shared",
      kind: "api",
      name: "Shared Key",
      baseUrl: "https://api.openai.com/v1",
      protocol: "openai",
      wireApi: "responses",
      agentKey: "",
    };
    const uses = { sourceSummary: [{ modelSourceId: "key-shared", kind: "api" as const }] };
    const { service, account, deletedIds } = createStubServices({
      computerId: "comp-2",
      agentKey: "codex",
      catalog: [
        { agentKey: "codex", displayName: "Codex" },
        { agentKey: "claude-code", displayName: "Claude Code" },
      ],
      catalogSources: [sharedKey],
      boundSources: [sharedKey],
      agentsByComputer: {
        "comp-1": { "claude-code": uses, codex: uses },
        // The Agent being configured just bound the key; its projection has not caught up.
        "comp-2": { "claude-code": uses, codex: { sourceSummary: [] } },
        "comp-3": { codex: { sourceSummary: [{ modelSourceId: "key-other", kind: "api" }] } },
      },
    });
    computerDirectory.directory.computers = [
      { computerId: "comp-1", kind: "cloud", name: "Cloud One" },
      { computerId: "comp-2", kind: "local", name: "Office Mac" },
      { computerId: "comp-3", kind: "cloud", name: "Cloud Three" },
    ];
    try {
      await act(async () => {
        root.render(
          h(TooltipProvider, null, h(AgentModelSources, { service, account, apiKeyOnly: true })),
        );
      });
      const infoBtn = container.querySelector<HTMLButtonElement>(".dokod-source-key-item__info");
      assert.ok(infoBtn);
      await act(async () => infoBtn.click());
      const deleteBtn = container.querySelector<HTMLButtonElement>(
        '.dokod-source-form__footer button[data-variant="destructive"]',
      );
      assert.ok(deleteBtn);
      await act(async () => deleteBtn.click());

      const dialog = document.body.querySelector<HTMLElement>('[role="dialog"][data-state="open"]');
      assert.ok(dialog);
      const rows = [...dialog.querySelectorAll("li")].map((row) => ({
        agent: row.firstElementChild?.textContent,
        computers: [...row.querySelectorAll('.dokod-source-delete-impact__computers > *')].map((badge) => badge.textContent),
      }));
      assert.deepEqual(rows, [
        { agent: "Claude Code", computers: ["Cloud One", "Office Mac"] },
        { agent: "Codex", computers: ["Cloud One", "Office Mac"] },
      ]);
      assert.deepEqual(deletedIds, []);
    } finally {
      computerDirectory.directory.computers = [];
      await act(async () => root.unmount());
      container.remove();
    }
  });
});

function extractPlaceholders(value: string): string[] {
  return [...value.matchAll(/\{\{\s*([^}\s]+)\s*\}\}/g)].map((m) => m[1]!).sort();
}

describe("12-locale Direction B Agent config modal copy parity", () => {
});
