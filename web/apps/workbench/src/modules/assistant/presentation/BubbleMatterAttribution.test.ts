import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { after, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key, vars){ return vars?.title ?? (vars?.count != null ? `${key}:${vars.count}` : key); } export function useDokodI18n(){ return { t, locale: 'zh-CN' }; }";
const UI_SOUND_STUB_URL = "data:text/javascript,export function playUiSound(){}";
const UI_TOOLTIP_STUB_URL =
  "data:text/javascript,export function Tooltip({ children }){ return children; } export function TooltipTrigger({ children }){ return children; } export function TooltipContent(){ return null; } export function QuickTooltip({ children }){ return children; }";
const UI_DROPDOWN_STUB_URL =
  "data:text/javascript,export function DropdownMenu({ children }){ return children; } export function DropdownMenuTrigger({ children }){ return children; } export function DropdownMenuContent({ children }){ return children; } export function DropdownMenuItem({ children, onSelect }){ return null; }";
const UI_ICONS_STUB_URL =
  "data:text/javascript,export function Layers2LinedIcon(){ return null; }";

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith("data:")) {
      return nextResolve(specifier, { ...context, parentURL: import.meta.url });
    }
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/sound") {
      return { url: UI_SOUND_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/tooltip") {
      return { url: UI_TOOLTIP_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/dropdown-menu") {
      return { url: UI_DROPDOWN_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/icons") {
      return { url: UI_ICONS_STUB_URL, shortCircuit: true };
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
      if (parsed.pathname.endsWith(".css")) {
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

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://app.dokod.test/workbench/",
});
for (const key of [
  "window",
  "document",
  "Node",
  "Element",
  "HTMLElement",
  "HTMLButtonElement",
  "Event",
  "MouseEvent",
] as const) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: (dom.window as unknown as Record<string, unknown>)[key],
  });
}
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createBubbleMatterAttribution } = await import("./BubbleMatterAttribution.tsx");

after(() => {
  hooks.deregister();
  dom.window.close();
});

function renderNode(node: ReturnType<ReturnType<typeof createBubbleMatterAttribution>["renderInputMatters"]>) {
  const host = dom.window.document.createElement("div");
  dom.window.document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(node);
  });
  return {
    host,
    cleanup() {
      act(() => root.unmount());
      host.remove();
    },
  };
}

const sampleAttribution = {
  refsById: {
    mat_1: { id: "mat_1", title: "对齐进展时间轴左轨" },
    mat_2: { id: "mat_2", title: "优化会话操作栏宽度" },
    mat_3: { id: "mat_3", title: "补齐回归验证" },
  },
  byInputId: {
    in_2: ["mat_1", "mat_2"],
    in_3: ["mat_1", "mat_2", "mat_3"],
  },
  byRunId: {
    run_3: ["mat_1", "mat_2", "mat_3"],
  },
  byTaskThreadId: {},
};

const emptyMattersState = { active: [], recent: [], archived: [] };

it("limits user message inline matter chips to 1 and folds extra matters into +N", () => {
  const opened: Array<{ matterId: string; inputId?: string }> = [];
  const attribution = createBubbleMatterAttribution(
    sampleAttribution,
    emptyMattersState,
    (matterId, locate) => opened.push({ matterId, inputId: locate?.inputId }),
    "",
  );

  const twoMatters = renderNode(
    attribution.renderInputMatters({ id: "msg_1", inputId: "in_2", runId: "run_3" }),
  );
  try {
    const chips = twoMatters.host.querySelectorAll<HTMLButtonElement>(
      "button.dokod-bubble-matter-chip:not(.dokod-bubble-matter-chip--more)",
    );
    const more = twoMatters.host.querySelector<HTMLButtonElement>("button.dokod-bubble-matter-chip--more");
    assert.equal(chips.length, 1);
    assert.equal(chips[0]?.textContent?.trim(), "对齐进展时间轴左轨");
    assert.equal(more?.textContent?.trim(), "+1");

    chips[0]?.click();
    assert.deepEqual(opened, [{ matterId: "mat_1", inputId: "in_2" }]);
  } finally {
    twoMatters.cleanup();
  }

  const threeMatters = renderNode(
    attribution.renderInputMatters({ id: "msg_2", inputId: "in_3" }),
  );
  try {
    const chips = threeMatters.host.querySelectorAll<HTMLButtonElement>(
      "button.dokod-bubble-matter-chip:not(.dokod-bubble-matter-chip--more)",
    );
    const more = threeMatters.host.querySelector<HTMLButtonElement>("button.dokod-bubble-matter-chip--more");
    assert.equal(chips.length, 1);
    assert.equal(more?.textContent?.trim(), "+2");
  } finally {
    threeMatters.cleanup();
  }
});

it("keeps up to 2 inline matter chips on assistant run footers", () => {
  const attribution = createBubbleMatterAttribution(
    sampleAttribution,
    emptyMattersState,
    () => {},
    "",
  );

  const view = renderNode(attribution.renderRunMatters("run_3", { messageId: "msg_a1" }));
  try {
    const chips = view.host.querySelectorAll<HTMLButtonElement>(
      "button.dokod-bubble-matter-chip:not(.dokod-bubble-matter-chip--more)",
    );
    const more = view.host.querySelector<HTMLButtonElement>("button.dokod-bubble-matter-chip--more");
    assert.equal(chips.length, 2);
    assert.equal(chips[0]?.textContent?.trim(), "对齐进展时间轴左轨");
    assert.equal(chips[1]?.textContent?.trim(), "优化会话操作栏宽度");
    assert.equal(more?.textContent?.trim(), "+1");
  } finally {
    view.cleanup();
  }
});

it("accepts a pre-built live title map without scanning summary lists", () => {
  const attribution = createBubbleMatterAttribution(
    sampleAttribution,
    new Map([["mat_1", "Renamed matter"]]),
    () => {},
    "",
  );
  const view = renderNode(attribution.renderInputMatters({ id: "msg_1", inputId: "in_2" }));
  try {
    const chip = view.host.querySelector<HTMLButtonElement>("button.dokod-bubble-matter-chip");
    assert.equal(chip?.textContent?.trim(), "Renamed matter");
  } finally {
    view.cleanup();
  }
});
