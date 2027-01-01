import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { after, beforeEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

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
  "HTMLElement",
  "HTMLButtonElement",
  "HTMLInputElement",
  "SVGElement",
  "Element",
  "MutationObserver",
  "Event",
  "CustomEvent",
  "MouseEvent",
  "PointerEvent",
  "KeyboardEvent",
  "DOMRect",
  "getComputedStyle",
  "DocumentFragment",
] as const) {
  if (key in window) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value: (window as unknown as Record<string, unknown>)[key],
    });
  }
}

let reducedMotion = true;
window.matchMedia = (query) =>
  ({
    matches: reducedMotion && query === "(prefers-reduced-motion: reduce)",
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }) as unknown as MediaQueryList;

const rafQueue = new Map<number, FrameRequestCallback>();
let nextRafId = 1;
const scheduleRaf: typeof window.requestAnimationFrame = (cb) => {
  const id = nextRafId++;
  rafQueue.set(id, cb);
  return id;
};
const cancelRaf: typeof window.cancelAnimationFrame = (id) => {
  rafQueue.delete(id);
};
window.requestAnimationFrame = scheduleRaf;
window.cancelAnimationFrame = cancelRaf;
globalThis.requestAnimationFrame = scheduleRaf;
globalThis.cancelAnimationFrame = cancelRaf;
window.HTMLElement.prototype.scrollIntoView = () => {};
(globalThis as unknown as Record<string, unknown>).ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
after(() => window.close());

async function flushFrames(act: (fn: () => Promise<void> | void) => Promise<void>, count = 4) {
  for (let i = 0; i < count; i += 1) {
    await act(async () => {
      const pending = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, cb] of pending) cb(performance.now());
    });
  }
}

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const I18N_STUB_URL = `data:text/javascript,${encodeURIComponent(`
  const labels = {
    "common.chat.modelSource.officialLabel": "官方账号",
    "common.chat.modelPicker.sourceTabsAria": "模型来源",
    "assistant.settings.modelConfig.selectModelAria": "选择模型",
    "assistant.settings.modelConfig.searchModelsAria": "搜索模型",
    "assistant.settings.modelConfig.searchModelsPlaceholder": "搜索模型...",
    "assistant.settings.modelConfig.refreshModelsAria": "刷新模型",
    "assistant.settings.modelConfig.searchOrEnterModelIdPlaceholder": "搜索或输入模型 ID",
    "assistant.settings.modelConfig.useModelId": "使用 {{modelId}}",
    "assistant.settings.modelConfig.noModelsAvailable": "暂无可用模型",
    "assistant.settings.modelConfig.noMatchingModels": "无匹配模型",
    "common.actions.clear": "清除",
  };
  export function t(key, params = {}) {
    return (labels[key] ?? key).replace(/\\{\\{(\\w+)\\}\\}/g, (_, name) => params[name]);
  }
  export function useDokodI18n() { return { t, locale: "zh-CN" }; }
`)}`;

const DROPDOWN_STUB_URL = `data:text/javascript,${encodeURIComponent(`
  const { cloneElement, createContext, createElement: h, isValidElement, useContext } = globalThis.__TEST_REACT__;
  const MenuCtx = createContext({ open: false, onOpenChange: () => {} });
  const RadioCtx = createContext({ value: "", onValueChange: () => {} });
  export function DropdownMenu({ open, onOpenChange, children }) {
    return h(MenuCtx.Provider, { value: { open: Boolean(open), onOpenChange } }, children);
  }
  export function DropdownMenuTrigger({ asChild, disabled, children }) {
    const { open, onOpenChange } = useContext(MenuCtx);
    const onClick = () => { if (!disabled) onOpenChange(!open); };
    if (asChild && isValidElement(children)) {
      return cloneElement(children, { "data-testid": "picker-trigger", disabled, onClick });
    }
    return h("button", { type: "button", disabled, onClick }, children);
  }
  export function DropdownMenuContent({ className, children }) {
    const { open } = useContext(MenuCtx);
    if (!open) return null;
    return h("div", { "data-testid": "picker-content", className }, children);
  }
  export function DropdownMenuLabel({ className, children }) {
    return h("div", { "data-slot": "dropdown-menu-label", className }, children);
  }
  export function DropdownMenuSeparator() {
    return h("hr");
  }
  export function DropdownMenuRadioGroup({ value, onValueChange, children }) {
    return h(RadioCtx.Provider, { value: { value, onValueChange } }, children);
  }
  export function DropdownMenuRadioItem({ value, disabled, children }) {
    const { value: selected, onValueChange } = useContext(RadioCtx);
    const checked = selected === value;
    return h(
      "button",
      {
        type: "button",
        role: "menuitemradio",
        "aria-checked": checked,
        "data-state": checked ? "checked" : "unchecked",
        "data-model-value": value,
        disabled,
        onClick: () => onValueChange(value),
      },
      children,
    );
  }
  export function DropdownMenuItem({ disabled, onSelect, children }) {
    return h(
      "button",
      {
        type: "button",
        role: "menuitem",
        disabled,
        onClick: () => onSelect?.({ preventDefault() {} }),
      },
      children,
    );
  }
`)}`;

const TOOLTIP_STUB_URL = `data:text/javascript,${encodeURIComponent(`
  const React = globalThis.__TEST_REACT__;
  function attach(label, children) {
    return typeof label === "string" && React.isValidElement(children)
      ? React.cloneElement(children, { "data-tooltip": label })
      : children;
  }
  export function OverflowTooltip({ label, children }) { return attach(label, children); }
  export function QuickTooltip({ label, children }) { return attach(label, children); }
`)}`;
const SONNER_STUB_URL =
  "data:text/javascript,const push = kind => message => globalThis.__TEST_TOASTS__.push([kind, message]); export const toast = { success: push('success'), info: push('info'), error: push('error') };";
const toasts: [string, string][] = [];
(globalThis as unknown as Record<string, unknown>).__TEST_TOASTS__ = toasts;
const CONFIRM_STUB_URL = `data:text/javascript,${encodeURIComponent(`
  const { createElement: h } = globalThis.__TEST_REACT__;
  export function ConfirmPopover({ open, title, onConfirm, onOpenChange }) {
    if (!open) return null;
    return h("div", { "data-testid": "confirm" }, title,
      h("button", { "data-testid": "confirm-yes", onClick: onConfirm }),
      h("button", { "data-testid": "confirm-no", onClick: () => onOpenChange(false) }));
  }
`)}`;
const CHAT_LAYOUT_STUB_URL =
  "data:text/javascript,export function resolveAgentArtwork(){ return { url: 'data:image/svg+xml,<svg/>' }; }";
const BRAND_ICON_STUB_URL =
  "data:text/javascript,export function ComposerModelBrandIcon(){ return null; }";
const SOUND_STUB_URL =
  "data:text/javascript,export function parseUiSoundAttribute(){ return null; } export function playUiSound(){}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n" || specifier === "../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/dropdown-menu") {
      return { url: DROPDOWN_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/ConfirmPopover")) {
      return { url: CONFIRM_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/tooltip" || specifier.endsWith("/QuickTooltip")) {
      return { url: TOOLTIP_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/sound" || specifier === "#sound") {
      return { url: SOUND_STUB_URL, shortCircuit: true };
    }
    if (specifier === "./ChatLayout") {
      return { url: CHAT_LAYOUT_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/ModelBrandIcon")) {
      return { url: BRAND_ICON_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith(".css")) {
      return { url: "data:text/javascript,export default {};", shortCircuit: true };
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
        if (existsSync(candidate) && statSync(candidate).isFile()) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    if (specifier.startsWith("@dokod/ui-system/")) {
      const uiRoot = new URL("../../../../../../packages/ui-system/src/", import.meta.url);
      const rel = specifier.slice("@dokod/ui-system/".length);
      const basePath = fileURLToPath(new URL(rel, uiRoot));
      for (const candidate of [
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
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = fileURLToPath(new URL(specifier, context.parentURL));
      for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
        if (existsSync(candidate) && statSync(candidate).isFile()) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file://") && !url.includes("/node_modules/") && (url.endsWith(".tsx") || url.endsWith(".ts"))) {
      const filename = fileURLToPath(url);
      const source = readFileSync(filename, "utf8");
      const transformed = esbuild.transformSync(source, {
        loader: filename.endsWith(".tsx") ? "tsx" : "ts",
        jsx: "automatic",
        format: "esm",
        target: "es2022",
        sourcefile: filename,
      });
      return { format: "module", source: transformed.code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const React = await import("react");
(globalThis as unknown as Record<string, unknown>).__TEST_REACT__ = React;
const { act, createElement: h } = React;
const { createRoot } = await import("react-dom/client");
const { AssistantModelPicker } = await import("./AssistantModelPicker.tsx");
const {
  resolveActiveModelSourceTab,
  resolveModelSourceLabel,
} = await import("../../../shared/chat/ModelSourceTabs.tsx");

const tStub = (key: string) =>
  ({
    "common.chat.modelSource.officialLabel": "官方账号",
  })[key] ?? key;

beforeEach(() => {
  rafQueue.clear();
  reducedMotion = true;
  document.body.innerHTML = "<main></main>";
});

describe("ModelSourceTabs helpers and track layout", () => {

  it("prioritizes user selection > requestedTab (preferring configured source) > currentSourceId > first configured", () => {
    const groups = [
      { value: "__official_account_prompt__", kind: "official_subscription", prompt: { title: "Sign in" } },
      { value: "src-relay", kind: "api" },
      { value: "src-api", kind: "api" },
    ];
    assert.equal(resolveActiveModelSourceTab(groups, null, "src-api"), "src-api");
    assert.equal(resolveActiveModelSourceTab(groups, null, "src-api", "official_subscription"), "__official_account_prompt__");
    assert.equal(resolveActiveModelSourceTab(groups, "src-relay", "src-api", "official_subscription"), "src-relay");

    const configured = [
      { value: "src-official-real", kind: "official_subscription" },
      ...groups,
    ];
    assert.equal(
      resolveActiveModelSourceTab(configured, null, "src-relay", "official_subscription"),
      "src-official-real",
    );
    assert.equal(resolveActiveModelSourceTab(groups, null, ""), "src-relay");
  });

});

describe("AssistantModelPicker source tabs, tab resets, requestedTab, and auto-scroll", () => {
  const manyModels = Array.from({ length: 20 }, (_, i) => ({
    value: `model-${i}`,
    label: `Model ${i}`,
  }));
  const baseGroups = [
    {
      value: "src-official",
      label: "官方账号",
      kind: "official_subscription",
      models: manyModels,
      loading: false,
    },
    {
      value: "src-custom",
      label: "OpenRouter",
      kind: "api",
      models: [{ value: "or-1", label: "Custom Model" }],
      loading: false,
    },
  ];

  it("shows one tab per source with only its models, and filters across sources during search", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          h(AssistantModelPicker, {
            agentKey: "antigravity",
            groups: baseGroups,
            modelSourceId: "src-official",
            modelId: "model-12",
            modelLabel: "Model 12",
            sourceLabel: "官方账号",
            loading: false,
            disabled: false,
            onOpen: () => {},
            onRefresh: () => {},
            onSelect: () => {},
          }),
        );
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="picker-trigger"]')?.click();
      });
      const content = container.querySelector<HTMLElement>('[data-testid="picker-content"]');
      assert.ok(content);
      const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      assert.deepEqual(
        tabs.map((tab) => tab.textContent?.trim()),
        ["官方账号", "OpenRouter"],
      );
      assert.equal(content.textContent?.includes("Custom Model"), false);
      assert.equal(content.textContent?.includes("Model 12"), true);

      // Switching to the API Key tab shows custom models.
      await act(async () => tabs[1]?.click());
      assert.equal(content.textContent?.includes("Custom Model"), true);

      // Search filters across configured sources.
      const searchInput = container.querySelector<HTMLInputElement>("input");
      assert.ok(searchInput);
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
      await act(async () => {
        setter?.call(searchInput, "Model 12");
        searchInput.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
      assert.equal(content.textContent?.includes("Model 12"), true);
      assert.equal(content.textContent?.includes("Custom Model"), false);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  describe("model IDs the catalog does not list", () => {
    const listed = [{ value: "deepseek-chat", label: "DeepSeek Chat" }];
    const official = { value: "src-official", label: "官方账号", kind: "official_subscription", models: listed, loading: false };
    const api = { value: "src-api", label: "Relay", kind: "api", models: listed, loading: false };

    async function openPicker(
      groups: Parameters<typeof AssistantModelPicker>[0]["groups"],
      run: (picker: {
        input: () => HTMLInputElement;
        type: (text: string) => Promise<void>;
        press: (init: KeyboardEventInit) => Promise<void>;
        models: () => Element[];
        offers: () => HTMLButtonElement[];
        text: () => string;
        selected: [string, string][];
      }) => Promise<void>,
    ) {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      const selected: [string, string][] = [];
      const input = () => container.querySelector<HTMLInputElement>("input")!;
      try {
        await act(async () => {
          root.render(h(AssistantModelPicker, {
            groups, modelSourceId: groups[0]!.value, modelId: "deepseek-chat", modelLabel: "DeepSeek Chat",
            loading: false, disabled: false, onOpen: () => {}, onRefresh: () => {},
            onSelect: (source: string, model: string) => { selected.push([source, model]); },
          }));
        });
        await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="picker-trigger"]')?.click());
        await run({
          input,
          type: (text) => act(async () => {
            Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(input(), text);
            input().dispatchEvent(new window.Event("input", { bubbles: true }));
          }),
          press: (init) => act(async () => {
            input().dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, ...init }));
          }),
          models: () => [...container.querySelectorAll('[role="menuitemradio"]')],
          offers: () => [...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')],
          text: () => container.querySelector('[data-testid="picker-content"]')?.textContent ?? "",
          selected,
        });
      } finally {
        await act(async () => root.unmount());
        container.remove();
      }
    }

    it("offers no way to enter one on an official account", async () => {
      await openPicker([official], async ({ input, type, press, offers, text, selected }) => {
        assert.equal(input().placeholder, "搜索模型...");
        assert.equal(offers().length, 0);
        await type("deepseek-next");
        assert.equal(offers().length, 0);
        assert.equal(text().includes("无匹配模型"), true);
        await press({ key: "Enter" });
        assert.deepEqual(selected, []);
      });
    });

    it("offers the typed ID on an API key only while no listed model has that exact ID or name", async () => {
      await openPicker([api], async ({ input, type, models, offers, text, selected }) => {
        assert.equal(input().placeholder, "搜索或输入模型 ID");
        assert.equal(offers().length, 0);
        for (const exact of ["deepseek-chat", "DeepSeek Chat"]) {
          await type(exact);
          assert.equal(offers().length, 0, exact);
        }
        await type("deepseek");
        assert.equal(models().length, 1);
        assert.deepEqual(offers().map(item => item.textContent), ["使用 deepseek"]);

        await type("  Vendor/DeepSeek-Next  ");
        assert.equal(text().includes("暂无可用模型"), false);
        await act(async () => offers()[0]?.click());
        assert.deepEqual(selected, [["src-api", "Vendor/DeepSeek-Next"]]);
      });
    });

    it("lets a key whose model list failed or is empty take a typed ID", async () => {
      await openPicker([{ ...api, models: [], error: "读取失败" }], async ({ type, offers }) => {
        await type("local-model");
        assert.deepEqual(offers().map(item => item.textContent), ["使用 local-model"]);
      });
    });

    it("offers the typed ID under the API key alone when both sources are searched", async () => {
      await openPicker([official, api], async ({ input, type, offers, text, selected }) => {
        assert.equal(input().placeholder, "搜索模型...");
        await type("deepseek-next");
        assert.equal(text().includes("官方账号"), false);
        assert.equal(offers().length, 1);
        await act(async () => offers()[0]?.click());
        assert.deepEqual(selected, [["src-api", "deepseek-next"]]);
      });
    });

    it("focuses search on open and selects the highlighted catalog match before a custom ID", async () => {
      await openPicker([api], async ({ input, type, press, selected }) => {
        await flushFrames(act);
        assert.equal(document.activeElement, input());
        await type("deepseek");
        await press({ key: "Enter" });
        assert.deepEqual(selected, [["src-api", "deepseek-chat"]]);
      });
    });

    it("requires a source choice for ambiguous custom IDs and ignores IME confirmation", async () => {
      await openPicker([api], async ({ type, press, selected }) => {
        await type("deepseek-next");
        await press({ key: "Enter", isComposing: true });
        assert.deepEqual(selected, []);
        await press({ key: "Enter" });
        assert.deepEqual(selected, [["src-api", "deepseek-next"]]);
      });
      await openPicker([api, { ...api, value: "src-api-2", label: "Relay 2" }], async ({ type, press, offers, selected }) => {
        await type("deepseek-next");
        assert.equal(offers().length, 2);
        await press({ key: "Enter" });
        assert.deepEqual(selected, []);
        await press({ key: "ArrowDown" });
        await press({ key: "ArrowUp" });
        await press({ key: "Enter" });
        assert.deepEqual(selected, [["src-api-2", "deepseek-next"]]);
      });
    });
  });

  describe("models the plan does not include", () => {
    type Refresh = Parameters<typeof AssistantModelPicker>[0]["onRefreshExtraUsage"];

    async function openPicker(
      extraUsage: "off" | "on",
      run: (picker: {
        find: (selector: string) => HTMLElement | null;
        click: (selector: string) => Promise<void>;
        press: (key: string) => Promise<void>;
        selected: string[];
      }) => Promise<void>,
      { modelId = "opus", refresh = async () => undefined }: { modelId?: string; refresh?: Refresh } = {},
    ) {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      const selected: string[] = [];
      const find = (selector: string) => container.querySelector<HTMLElement>(selector);
      const click = (selector: string) => act(async () => { find(selector)!.click(); });
      toasts.length = 0;
      try {
        await act(async () => root.render(h(AssistantModelPicker, {
          groups: [{
            value: "official", label: "Official", kind: "official_subscription", loading: false,
            models: [{ value: "opus", label: "Opus" }, { value: "fable", label: "Fable", extraUsage }],
          }],
          modelSourceId: "official", modelId, modelLabel: modelId, loading: false, disabled: false,
          onOpen: () => {}, onRefresh: () => {}, onRefreshExtraUsage: refresh,
          onSelect: (_source: string, model: string) => { selected.push(model); },
        })));
        await click('[data-testid="picker-trigger"]');
        await run({
          find, click, selected,
          press: (key) => act(async () => {
            find("input")!.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, key }));
          }),
        });
      } finally {
        await act(async () => root.unmount());
        container.remove();
      }
    }

    it("cannot select a locked model by pointer or keyboard", async () => {
      await openPicker("off", async ({ find, click, press, selected }) => {
        assert.equal(find('[data-model-value="fable"]')!.hasAttribute("disabled"), true);
        await click('[data-model-value="fable"]');
        await press("ArrowDown");
        await press("Enter");
        assert.deepEqual(selected, ["opus"]);
      });
    });

    it("selects a model billed on top of the plan only after the user confirms", async () => {
      await openPicker("on", async ({ find, click, selected }) => {
        await click('[data-model-value="fable"]');
        await click('[data-testid="confirm-no"]');
        assert.equal(find('[data-testid="confirm"]'), null);
        assert.deepEqual(selected, []);
        await click('[data-testid="picker-trigger"]');
        await click('[data-model-value="fable"]');
        await click('[data-testid="confirm-yes"]');
        assert.deepEqual(selected, ["fable"]);
      });
    });

    it("wakes a sleeping computer to read the usage only after the user confirms", async () => {
      const calls: [string, boolean][] = [];
      const refresh: Refresh = async (source, wakeConfirmed) => {
        calls.push([source, wakeConfirmed]);
        return wakeConfirmed ? "locked" : "needs-wake";
      };
      await openPicker("off", async ({ click }) => {
        await click('[role="note"] button');
        assert.deepEqual(calls, [["official", false]]);
        assert.deepEqual(toasts, []);
        await click('[data-testid="confirm-yes"]');
        assert.deepEqual(calls, [["official", false], ["official", true]]);
        assert.deepEqual(toasts, [["info", "assistant.settings.modelConfig.extraUsageStillOff"]]);
      }, { refresh });
    });
  });

  it("names the version an alias follows, finds it by full ID, and leaves unknown aliases alone", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const selected: string[] = [];
    const render = (resolvedModel?: string) => root.render(h(AssistantModelPicker, {
      agentKey: "claude-code",
      groups: [{
        value: "src-official", label: "Official", kind: "official_subscription", loading: false,
        models: [
          { value: "opus", label: "Opus", resolvedModel },
          { value: "claude-opus-4-8", label: "Claude Opus 4.8", resolvedModel: "claude-opus-4-8" },
        ],
      }],
      modelSourceId: "src-official", modelId: "opus", modelLabel: "Opus", loading: false, disabled: false,
      onOpen: () => {}, onRefresh: () => {}, onSelect: (_source: string, model: string) => { selected.push(model); },
    }));
    const trigger = () => container.querySelector<HTMLButtonElement>('[data-testid="picker-trigger"]');
    const content = () => container.querySelector<HTMLElement>('[data-testid="picker-content"]');
    try {
      await act(async () => render());
      assert.match(trigger()?.textContent ?? "", /Opus$/);
      await act(async () => render("claude-opus-5-6"));
      assert.match(trigger()?.textContent ?? "", /Opus 5\.6$/);

      await act(async () => trigger()?.click());
      const alias = content()?.querySelector('[data-tooltip="Claude Opus 5.6 — claude-opus-5-6"]');
      assert.ok(alias);
      assert.equal(alias.querySelector('[aria-hidden="true"]')?.textContent, "Opus 5.6");
      assert.equal(content()?.textContent?.split("assistant.settings.modelConfig.followsLatestVersion").length, 2);

      const searchInput = container.querySelector<HTMLInputElement>("input");
      assert.ok(searchInput);
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(searchInput, "claude-opus-5-6");
        searchInput.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
      assert.equal(content()?.textContent?.includes("Opus 5.6"), true);
      assert.equal(content()?.textContent?.includes("Opus 4.8"), false);
      assert.deepEqual(selected, []);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("resets selectedTab on close, openRequested, and source change, and honors requestedTab while keeping API Key prompt tab", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let consumedOpen = 0;
    let consumedRequested = 0;
    const groupsWithPrompt = [
      baseGroups[0]!,
      {
        value: "__custom_api_key_prompt__",
        label: "API Key",
        kind: "custom",
        models: [],
        loading: false,
        prompt: {
          title: "添加 API Key",
          actionLabel: "去配置",
          onAction: () => {},
        },
      },
    ];
    const renderPicker = (props: Partial<Parameters<typeof AssistantModelPicker>[0]> = {}) =>
      root.render(
        h(AssistantModelPicker, {
          agentKey: "antigravity",
          groups: groupsWithPrompt,
          modelSourceId: "src-official",
          modelId: "model-1",
          modelLabel: "Model 1",
          sourceLabel: "官方账号",
          loading: false,
          disabled: false,
          onOpen: () => {},
          onRefresh: () => {},
          onSelect: () => {},
          onConsumeOpenRequest: () => { consumedOpen += 1; },
          onConsumeRequestedTab: () => { consumedRequested += 1; },
          ...props,
        }),
      );
    try {
      await act(async () => renderPicker());
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="picker-trigger"]')?.click();
      });
      const getTabs = () => [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      assert.deepEqual(
        getTabs().map((tab) => tab.textContent?.trim()),
        ["官方账号", "API Key"],
      );
      assert.equal(getTabs()[0]?.getAttribute("aria-selected"), "true");

      // Switch to API Key tab -> shows API Key prompt; close & reopen -> returns to 官方账号.
      await act(async () => getTabs()[1]?.click());
      assert.equal(getTabs()[1]?.getAttribute("aria-selected"), "true");
      assert.equal(container.textContent?.includes("添加 API Key"), true);
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="picker-trigger"]')?.click();
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="picker-trigger"]')?.click();
      });
      assert.equal(getTabs()[0]?.getAttribute("aria-selected"), "true");

      // Programmatic openRequested + requestedTab="custom" selects API Key tab until switched.
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="picker-trigger"]')?.click();
      });
      const prevConsumed = consumedRequested;
      await act(async () => {
        renderPicker({
          openRequested: true,
          requestedTab: "custom",
        });
      });
      await flushFrames(act, 3);
      assert.equal(consumedOpen, 1);
      assert.equal(getTabs()[1]?.getAttribute("aria-selected"), "true");
      await act(async () => getTabs()[0]?.click());
      assert.ok(consumedRequested > prevConsumed);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

});
