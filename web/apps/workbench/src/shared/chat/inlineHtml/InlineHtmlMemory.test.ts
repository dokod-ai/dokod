import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const requireFromWeb = createRequire(new URL("../../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function useDokodI18n(){return {t, locale:'zh-CN'};} export function formatLocaleDateTime(v){return String(v ?? '');} export function formatLocaleDate(v){return String(v ?? '');} export async function ensureI18nNamespaces(){}";
const DARK_THEME_STUB_URL =
  "data:text/javascript,export function useDocumentDarkTheme(){ return false; }";
const THEME_PREF_STUB_URL =
  "data:text/javascript,import { useState } from 'react'; export function useInlineHtmlThemePreference(){ return useState('auto'); }";
const LOAD_PAGE_STUB_URL =
  "data:text/javascript,export function loadInlineHtmlPage(req){ if (Array.isArray(globalThis.__inlineHtmlLoadCalls)) { globalThis.__inlineHtmlLoadCalls.push(req.artifactId); } if (typeof globalThis.__inlineHtmlLoadFactory === 'function') { return globalThis.__inlineHtmlLoadFactory(req); } return Promise.resolve({ html: '<html><body>ok</body></html>', colorScheme: 'light', endpoint: 'https://preview.example.test/render', previewId: 'preview-' + req.artifactId }); }";
const UI_BARE_BTN_STUB_URL =
  "data:text/javascript,import { createElement } from 'react'; export function BareIconButton({ children, ...p }){ return createElement('button', { type: 'button', ...p }, children); }";
const UI_ROLLING_STUB_URL =
  "data:text/javascript,export function RollingNumber({ value }){ return String(value); } export function RollingText({ text }){ return String(text ?? ''); }";
const UI_DIALOG_STUB_URL =
  "data:text/javascript,export function Dialog({ children }){ return children; } export function DialogContent({ children }){ return children; } export function DialogTitle({ children }){ return children; }";
const UI_DROPDOWN_STUB_URL =
  "data:text/javascript,export function DropdownMenu({ children }){ return children; } export function DropdownMenuContent({ children }){ return children; } export function DropdownMenuItem({ children }){ return children; } export function DropdownMenuRadioGroup({ children }){ return children; } export function DropdownMenuRadioItem({ children }){ return children; } export function DropdownMenuTrigger({ children }){ return children; }";
const UI_SPINNER_STUB_URL =
  "data:text/javascript,import { createElement } from 'react'; export function Spinner(){ return createElement('span'); }";
const UI_SOUND_STUB_URL =
  "data:text/javascript,export function playUiSound(){} export function parseUiSoundAttribute(){return null;}";
const UI_TOOLTIP_STUB_URL =
  "data:text/javascript,export function Tooltip({ children }){ return children; } export function TooltipTrigger({ children }){ return children; } export function TooltipContent({ children }){ return children; } export function TooltipProvider({ children }){ return children; } export function OverflowTooltip({ children }){ return children; } export function QuickTooltip({ children }){ return children; }";
const WEB_CONFIG_STUB_URL =
  "data:text/javascript,export function websitePath(){ return '/'; } export function workbenchPath(p){ return '/workbench/' + (p || ''); } export function defaultPublicOrigin(){ return 'https://app.dokod.test'; } export function peekWebConfig(){ return null; } export function loadWebConfig(){ return Promise.resolve({}); }";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith("data:")) {
      return nextResolve(specifier, { ...context, parentURL: import.meta.url });
    }
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n" || specifier === "../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/sound") {
      return { url: UI_SOUND_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/tooltip") {
      return { url: UI_TOOLTIP_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/webConfig")) {
      return { url: WEB_CONFIG_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/useDocumentDarkTheme")) {
      return { url: DARK_THEME_STUB_URL, shortCircuit: true };
    }
    if (specifier === "./themePreference") {
      return { url: THEME_PREF_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/inlineHtmlPages")) {
      return { url: LOAD_PAGE_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/bare-icon-button") {
      return { url: UI_BARE_BTN_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/rolling-number") {
      return { url: UI_ROLLING_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/dialog") {
      return { url: UI_DIALOG_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/dropdown-menu") {
      return { url: UI_DROPDOWN_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/spinner") {
      return { url: UI_SPINNER_STUB_URL, shortCircuit: true };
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
      if (parsed.pathname.endsWith(".css") || parsed.pathname.endsWith(".svg")) {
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
const g = globalThis as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
g.HTMLElement = dom.window.HTMLElement;
g.HTMLIFrameElement = dom.window.HTMLIFrameElement;
g.HTMLFormElement = dom.window.HTMLFormElement;
g.Element = dom.window.Element;
g.Node = dom.window.Node;
g.Event = dom.window.Event;
g.MessageEvent = dom.window.MessageEvent;
g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
g.MutationObserver = dom.window.MutationObserver;
g.IS_REACT_ACT_ENVIRONMENT = true;

const React = requireFromWorkbench("react") as typeof import("react");
const { createRoot } = requireFromWorkbench("react-dom/client") as typeof import("react-dom/client");

const { submitHtmlPreviewPost } = await import(
  "@dokod/file-viewer/html-preview-transport"
);
const { PaneVisibilityProvider } = await import("../../useVisibleSnapshot.ts");
const { default: InlineHtmlEmbed } = await import("./InlineHtmlEmbed.tsx");
const { default: HtmlCoverFallback } = await import("./HtmlCoverFallback.tsx");
const { InlineHtmlMention } = await import("../ChatMarkdown.tsx");

interface MockObserverRecord {
  readonly callback: IntersectionObserverCallback;
  readonly options: IntersectionObserverInit | undefined;
  readonly observed: Set<Element>;
  disconnected: boolean;
}

function installMockIntersectionObserver() {
  const records: MockObserverRecord[] = [];
  const origGlobal = globalThis.IntersectionObserver;
  const origWindow = dom.window.IntersectionObserver;

  class MockIntersectionObserver implements IntersectionObserver {
    readonly root: Element | Document | null;
    readonly rootMargin: string;
    readonly thresholds: ReadonlyArray<number> = [0];
    private readonly record: MockObserverRecord;

    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      this.root = options?.root ?? null;
      this.rootMargin = options?.rootMargin ?? "0px";
      this.record = { callback, options, observed: new Set(), disconnected: false };
      records.push(this.record);
    }
    observe(target: Element): void {
      this.record.observed.add(target);
    }
    unobserve(target: Element): void {
      this.record.observed.delete(target);
    }
    disconnect(): void {
      this.record.disconnected = true;
      this.record.observed.clear();
    }
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }

  globalThis.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver;
  dom.window.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver;

  return {
    records,
    emit(isIntersecting: boolean) {
      for (const rec of records) {
        if (rec.disconnected) continue;
        for (const target of rec.observed) {
          rec.callback([{ isIntersecting, target } as IntersectionObserverEntry], {} as IntersectionObserver);
        }
      }
    },
    restore() {
      globalThis.IntersectionObserver = origGlobal;
      dom.window.IntersectionObserver = origWindow;
    },
  };
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("InlineHtmlFrame imperative form POST", () => {
  it("submits via a temporary form targeting the iframe and removes it immediately (including on throw)", () => {
    const iframe = dom.window.document.createElement("iframe");
    iframe.name = "inline-html-frame-1";
    dom.window.document.body.appendChild(iframe);

    const submitted: Array<{
      action: string;
      method: string;
      enctype: string;
      target: string;
      html: string;
      inBodyDuringSubmit: boolean;
    }> = [];

    const origSubmit = dom.window.HTMLFormElement.prototype.submit;
    dom.window.HTMLFormElement.prototype.submit = function submit() {
      const textarea = this.querySelector("textarea[name='html']") as HTMLTextAreaElement | null;
      submitted.push({
        action: this.action,
        method: this.method,
        enctype: this.enctype,
        target: this.target,
        html: textarea?.value ?? "",
        inBodyDuringSubmit: dom.window.document.body.contains(this),
      });
    };

    try {
      const largeHtml = "<div>" + "x".repeat(65_536) + "</div>";
      submitHtmlPreviewPost(iframe, "https://preview.example.test/render", largeHtml);

      assert.equal(submitted.length, 1);
      assert.equal(submitted[0]!.action, "https://preview.example.test/render");
      assert.equal(submitted[0]!.method, "post");
      assert.equal(submitted[0]!.enctype, "multipart/form-data");
      assert.equal(submitted[0]!.target, "inline-html-frame-1");
      assert.equal(submitted[0]!.html, largeHtml);
      assert.equal(submitted[0]!.inBodyDuringSubmit, true);
      assert.equal(
        dom.window.document.body.querySelectorAll("form, textarea").length,
        0,
        "document.body must not retain any <form> or <textarea> after POST",
      );

      // Even if form.submit throws, the temporary form is still removed.
      dom.window.HTMLFormElement.prototype.submit = function throwingSubmit() {
        throw new Error("boom");
      };
      assert.throws(() =>
        submitHtmlPreviewPost(iframe, "https://preview.example.test/render", largeHtml),
      );
      assert.equal(dom.window.document.body.querySelectorAll("form, textarea").length, 0);
    } finally {
      dom.window.HTMLFormElement.prototype.submit = origSubmit;
      iframe.remove();
    }
  });
});

describe("InlineHtmlEmbed hidden grace-period iframe unload & restore", () => {
  it("unloads sandboxed iframe after hidden grace period, preserves height, and restores seamlessly", async () => {
    const submittedTargets: string[] = [];
    const origSubmit = dom.window.HTMLFormElement.prototype.submit;
    dom.window.HTMLFormElement.prototype.submit = function submit() {
      submittedTargets.push(this.target);
    };

    const host = dom.window.document.createElement("span");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    const containerRef = { current: host };

    const renderEmbed = async (visible: boolean, paneVisible = true) => {
      await React.act(async () => {
        root.render(
          React.createElement(
            PaneVisibilityProvider,
            { visible: paneVisible },
            React.createElement(InlineHtmlEmbed, {
              artifactId: "art-mem-1",
              fileName: "chart.html",
              title: "Architecture",
              containerRef,
              near: true,
              visible,
              initialHeight: 420,
              hiddenUnloadGraceMs: 40,
              resolveUrl: async () => ({ url: "https://example.test/chart.html" }),
              openImage: () => {},
              openInSidePanel: () => {},
              onPhaseChange: () => {},
            }),
          ),
        );
      });
    };

    try {
      await renderEmbed(true, true);
      // Let loadInlineHtmlPage promise resolve.
      await React.act(async () => {
        await waitMs(10);
      });

      const initialIframe = host.querySelector("iframe");
      assert.ok(initialIframe, "expected iframe mounted while visible");
      assert.equal(submittedTargets.length, 1);
      assert.equal(
        dom.window.document.body.querySelectorAll("form, textarea").length,
        0,
        "InlineHtmlFrame must not leave any <form> or <textarea> in document.body",
      );

      // Hide briefly (less than grace period) then return visible -> iframe stays mounted (no reload).
      await renderEmbed(false, true);
      await React.act(async () => {
        await waitMs(15);
      });
      await renderEmbed(true, true);
      assert.equal(host.querySelector("iframe"), initialIframe);
      assert.equal(submittedTargets.length, 1);

      // Hide longer than grace period -> iframe unmounts and placeholder preserves 420px height.
      await renderEmbed(false, true);
      await React.act(async () => {
        await waitMs(70);
      });

      assert.equal(host.querySelector("iframe"), null, "hidden iframe should unload after grace period");
      const placeholder = host.querySelector<HTMLElement>("[data-inline-html-suspended]");
      assert.ok(placeholder, "expected suspended height placeholder");
      assert.equal(placeholder.style.height, "420px");

      // Switch back to visible -> iframe seamlessly remounts with preserved 420px height.
      await renderEmbed(true, true);
      const restoredIframe = host.querySelector<HTMLIFrameElement>("iframe");
      assert.ok(restoredIframe, "expected iframe to remount on return to visible");
      assert.equal(restoredIframe.style.height, "420px");
      assert.equal(submittedTargets.length, 2);

      // Also responds to PaneVisibilityProvider(visible=false) when switching workbench surfaces/tabs.
      await renderEmbed(true, false);
      await React.act(async () => {
        await waitMs(70);
      });
      assert.equal(
        host.querySelector("iframe"),
        null,
        "iframe should also unload when PaneVisibilityProvider becomes hidden",
      );
      assert.equal(
        host.querySelector<HTMLElement>("[data-inline-html-suspended]")?.style.height,
        "420px",
      );
    } finally {
      dom.window.HTMLFormElement.prototype.submit = origSubmit;
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("B3 & S4: InlineHtmlMention avoids loading-skeleton flash on restore and falls back to HtmlArtifactCard without Hook order crash on restore timeout", async () => {
    // Capture timers >= 100ms deterministically so 15s grace & 15s ready timeout run instantly.
    const realSetTimeout = globalThis.setTimeout;
    const realClearTimeout = globalThis.clearTimeout;
    let fakeNow = 0;
    let nextTimerId = 100_000;
    const scheduled = new Map<number, { due: number; fn: () => void }>();

    const wrappedSetTimeout = ((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
      const ms = typeof delay === "number" ? delay : 0;
      if (
        typeof fn !== "function" ||
        (ms !== 150 && ms !== 180 && ms !== 15_000)
      ) {
        return realSetTimeout(fn, delay, ...args);
      }
      const id = nextTimerId++;
      scheduled.set(id, {
        due: fakeNow + ms,
        fn: () => (fn as (...a: unknown[]) => void)(...args),
      });
      return id as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout;

    const wrappedClearTimeout = ((id: ReturnType<typeof setTimeout> | number | undefined) => {
      if (typeof id === "number" && scheduled.has(id)) {
        scheduled.delete(id);
        return;
      }
      realClearTimeout(id as ReturnType<typeof setTimeout>);
    }) as typeof clearTimeout;

    const advanceFakeTimers = async (deltaMs: number) => {
      const target = fakeNow + deltaMs;
      while (true) {
        let nextId: number | null = null;
        let nextDue = Infinity;
        for (const [id, entry] of scheduled) {
          if (entry.due <= target && entry.due < nextDue) {
            nextDue = entry.due;
            nextId = id;
          }
        }
        if (nextId === null) break;
        const entry = scheduled.get(nextId)!;
        scheduled.delete(nextId);
        fakeNow = entry.due;
        await React.act(async () => {
          entry.fn();
        });
      }
      fakeNow = target;
    };

    const origSubmit = dom.window.HTMLFormElement.prototype.submit;
    dom.window.HTMLFormElement.prototype.submit = function submit() {};
    globalThis.setTimeout = wrappedSetTimeout;
    globalThis.clearTimeout = wrappedClearTimeout;
    dom.window.setTimeout = wrappedSetTimeout as unknown as typeof dom.window.setTimeout;
    dom.window.clearTimeout = wrappedClearTimeout as unknown as typeof dom.window.clearTimeout;

    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    const errors: unknown[] = [];

    class ErrorBoundary extends React.Component<
      { children?: React.ReactNode },
      { hasError: boolean }
    > {
      constructor(props: { children?: React.ReactNode }) {
        super(props);
        this.state = { hasError: false };
      }
      static getDerivedStateFromError() {
        return { hasError: true };
      }
      componentDidCatch(error: unknown) {
        errors.push(error);
      }
      render() {
        return this.state.hasError ? null : this.props.children;
      }
    }

    const file = {
      attachmentId: "art-b3-restore",
      name: "diagram.html",
      mimeType: "text/html",
      sizeBytes: "2048",
    };
    const files = {
      scopeId: "thread-1",
      open: async () => {},
      resolveContent: async () => ({
        url: "https://example.test/diagram.html",
        resourceId: "res-b3",
        fileName: "diagram.html",
        mimeType: "text/html",
        sizeBytes: "2048",
      }),
      peekContent: () => undefined,
    };

    const renderMention = async (paneVisible: boolean) => {
      await React.act(async () => {
        root.render(
          React.createElement(
            ErrorBoundary,
            null,
            React.createElement(
              PaneVisibilityProvider,
              { visible: paneVisible },
              React.createElement(InlineHtmlMention, {
                file,
                files: files as never,
                title: "Diagram",
              }),
            ),
          ),
        );
      });
    };

    try {
      await renderMention(true);
      await React.act(async () => {
        await new Promise((resolve) => realSetTimeout(resolve, 20));
      });

      const initialIframe = host.querySelector("iframe");
      assert.ok(initialIframe, "expected initial iframe mounted inside InlineHtmlMention");

      // Simulate iframe transport ready + measured height (520px).
      await React.act(async () => {
        dom.window.dispatchEvent(
          new dom.window.MessageEvent("message", {
            source: initialIframe.contentWindow,
            origin: "https://preview.example.test",
            data: {
              channel: "dokod:file-preview",
              version: 1,
              preview_id: "preview-art-b3-restore",
              kind: "ready",
            },
          }),
        );
        dom.window.dispatchEvent(
          new dom.window.MessageEvent("message", {
            source: initialIframe.contentWindow,
            origin: "https://preview.example.test",
            data: {
              jsonrpc: "2.0",
              method: "ui/notifications/size-changed",
              params: { height: 520 },
            },
          }),
        );
      });

      // Let initial loading placeholder fade out (180ms).
      await advanceFakeTimers(250);
      assert.equal(
        host.querySelector("[data-inline-html-placeholder]"),
        null,
        "initial loading placeholder should hide once ready",
      );

      // Hide pane past 15s grace period -> iframe unmounts, suspended spacer keeps 520px height.
      await renderMention(false);
      await advanceFakeTimers(16_000);
      assert.equal(host.querySelector("iframe"), null);
      assert.equal(
        host.querySelector<HTMLElement>("[data-inline-html-suspended]")?.style.height,
        "520px",
      );

      // Switch back to visible -> S4: iframe remounts at 520px without flashing loading placeholder!
      await renderMention(true);
      const restoredIframe = host.querySelector<HTMLIFrameElement>("iframe");
      assert.ok(restoredIframe, "expected iframe to remount on restore");
      assert.equal(restoredIframe.style.height, "520px");
      assert.equal(
        host.querySelector("[data-inline-html-placeholder]"),
        null,
        "S4: restoring after hidden suspension must not flash the full loading placeholder skeleton",
      );

      // B3: Do NOT send transport ready; advance past 15s READY_TIMEOUT_MS ->
      // InlineHtmlFrame fires onError -> InlineHtmlEmbed emits phase='failed' ->
      // InlineHtmlMention must NOT throw Hook order error and must render HtmlArtifactCard!
      await advanceFakeTimers(16_000);
      assert.deepEqual(
        errors,
        [],
        `B3: expected zero React Hook order errors on restore timeout, got: ${String(errors[0])}`,
      );
      assert.ok(
        host.querySelector(".chat-html-card"),
        "B3: expected InlineHtmlMention to fall back to HtmlArtifactCard after restore timeout",
      );
    } finally {
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
      dom.window.setTimeout = realSetTimeout as unknown as typeof dom.window.setTimeout;
      dom.window.clearTimeout = realClearTimeout as unknown as typeof dom.window.clearTimeout;
      dom.window.HTMLFormElement.prototype.submit = origSubmit;
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("P0-2: unloads offscreen InlineHtmlEmbed in the same session, releases page.html state, and restores without skeleton flash", async () => {
    const io = installMockIntersectionObserver();
    const loadCalls: string[] = [];
    let pendingRestoreResolve: ((page: unknown) => void) | null = null;
    let loadCount = 0;

    g.__inlineHtmlLoadCalls = loadCalls;
    g.__inlineHtmlLoadFactory = (req: { artifactId: string }) => {
      loadCount += 1;
      const page = {
        html: `<html><body>render-${loadCount}</body></html>`,
        colorScheme: "light",
        endpoint: "https://preview.example.test/render",
        previewId: `preview-${req.artifactId}-${loadCount}`,
      };
      if (loadCount === 3) {
        return new Promise((resolve) => {
          pendingRestoreResolve = () => resolve(page);
        });
      }
      return Promise.resolve(page);
    };

    const realSetTimeout = globalThis.setTimeout;
    const realClearTimeout = globalThis.clearTimeout;
    let fakeNow = 0;
    let nextTimerId = 200_000;
    const scheduled = new Map<number, { due: number; fn: () => void }>();

    const wrappedSetTimeout = ((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
      const ms = typeof delay === "number" ? delay : 0;
      if (typeof fn !== "function" || (ms !== 180 && ms !== 15_000)) {
        return realSetTimeout(fn, delay, ...args);
      }
      const id = nextTimerId++;
      scheduled.set(id, {
        due: fakeNow + ms,
        fn: () => (fn as (...a: unknown[]) => void)(...args),
      });
      return id as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout;

    const wrappedClearTimeout = ((id: ReturnType<typeof setTimeout> | number | undefined) => {
      if (typeof id === "number" && scheduled.has(id)) {
        scheduled.delete(id);
        return;
      }
      realClearTimeout(id as ReturnType<typeof setTimeout>);
    }) as typeof clearTimeout;

    const advanceFakeTimers = async (deltaMs: number) => {
      const target = fakeNow + deltaMs;
      while (true) {
        let nextId: number | null = null;
        let nextDue = Infinity;
        for (const [id, entry] of scheduled) {
          if (entry.due <= target && entry.due < nextDue) {
            nextDue = entry.due;
            nextId = id;
          }
        }
        if (nextId === null) break;
        const entry = scheduled.get(nextId)!;
        scheduled.delete(nextId);
        fakeNow = entry.due;
        await React.act(async () => {
          entry.fn();
        });
      }
      fakeNow = target;
    };

    const origSubmit = dom.window.HTMLFormElement.prototype.submit;
    dom.window.HTMLFormElement.prototype.submit = function submit() {};
    globalThis.setTimeout = wrappedSetTimeout;
    globalThis.clearTimeout = wrappedClearTimeout;
    dom.window.setTimeout = wrappedSetTimeout as unknown as typeof dom.window.setTimeout;
    dom.window.clearTimeout = wrappedClearTimeout as unknown as typeof dom.window.clearTimeout;

    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);

    const file = {
      attachmentId: "art-p0-2-viewport",
      name: "report.html",
      mimeType: "text/html",
      sizeBytes: "4096",
    };
    const files = {
      scopeId: "thread-p0-2",
      open: async () => {},
      resolveContent: async () => ({
        url: "https://example.test/report.html",
        resourceId: "res-p0-2",
        fileName: "report.html",
        mimeType: "text/html",
        sizeBytes: "4096",
      }),
      peekContent: () => undefined,
    };

    const renderMention = async (paneVisible: boolean) => {
      await React.act(async () => {
        root.render(
          React.createElement(
            PaneVisibilityProvider,
            { visible: paneVisible },
            React.createElement(InlineHtmlMention, {
              file,
              files: files as never,
              title: "Report",
            }),
          ),
        );
      });
    };

    try {
      await renderMention(true);
      assert.equal(io.records.length, 1);
      assert.equal(io.records[0]!.options?.rootMargin, "150% 0px");
      assert.equal(loadCalls.length, 0, "must not load before entering viewport range");

      // Enter viewport range -> loads and mounts iframe.
      await React.act(async () => {
        io.emit(true);
      });
      await React.act(async () => {
        await new Promise((resolve) => realSetTimeout(resolve, 20));
      });
      assert.deepEqual(loadCalls, ["art-p0-2-viewport"]);
      const iframe1 = host.querySelector("iframe");
      assert.ok(iframe1, "expected iframe mounted once inside viewport range");

      // Mark ready with 480px natural height.
      await React.act(async () => {
        dom.window.dispatchEvent(
          new dom.window.MessageEvent("message", {
            source: iframe1.contentWindow,
            origin: "https://preview.example.test",
            data: {
              channel: "dokod:file-preview",
              version: 1,
              preview_id: "preview-art-p0-2-viewport-1",
              kind: "ready",
            },
          }),
        );
        dom.window.dispatchEvent(
          new dom.window.MessageEvent("message", {
            source: iframe1.contentWindow,
            origin: "https://preview.example.test",
            data: {
              jsonrpc: "2.0",
              method: "ui/notifications/size-changed",
              params: { height: 480 },
            },
          }),
        );
      });
      await advanceFakeTimers(250);
      assert.equal(host.querySelector("[data-inline-html-placeholder]"), null);

      // Scroll out of viewport range within the SAME session -> grace period -> unmounts iframe & releases page state.
      await React.act(async () => {
        io.emit(false);
      });
      await advanceFakeTimers(16_000);
      assert.equal(host.querySelector("iframe"), null, "offscreen iframe in same session must unload");
      assert.equal(
        host.querySelector<HTMLElement>("[data-inline-html-suspended]")?.style.height,
        "480px",
        "must preserve measured height while suspended to avoid scroll jump",
      );

      // Scroll back into viewport range -> re-calls loadInlineHtmlPage (proving page.html state was released) & remounts iframe without skeleton flash.
      await React.act(async () => {
        io.emit(true);
      });
      await React.act(async () => {
        await new Promise((resolve) => realSetTimeout(resolve, 10));
      });
      assert.equal(
        loadCalls.length,
        2,
        "restoring from suspension must re-fetch page via loadInlineHtmlPage instead of holding strong page.html in React state",
      );
      const iframe2 = host.querySelector<HTMLIFrameElement>("iframe");
      assert.ok(iframe2, "expected iframe remounted when scrolling back into view");
      assert.equal(iframe2.style.height, "480px");
      assert.equal(host.querySelector("[data-inline-html-placeholder]"), null);

      // Suspend a second time, then start restoring (loadCount === 3 returns a deferred promise),
      // and scroll away again before the restore resolves -> stale promise must NOT remount iframe.
      await React.act(async () => {
        io.emit(false);
      });
      await advanceFakeTimers(16_000);
      assert.equal(host.querySelector("iframe"), null);

      await React.act(async () => {
        io.emit(true);
      });
      assert.equal(loadCalls.length, 3);
      assert.ok(pendingRestoreResolve, "expected deferred restore load");
      assert.equal(host.querySelector("iframe"), null, "suspended placeholder remains until restore resolves");

      await React.act(async () => {
        io.emit(false);
      });
      await React.act(async () => {
        pendingRestoreResolve?.(undefined);
        await new Promise((resolve) => realSetTimeout(resolve, 10));
      });
      assert.equal(
        host.querySelector("iframe"),
        null,
        "stale restore response after scrolling away again must be ignored",
      );

      // Returning to pane while still offscreen must not trigger an unnecessary reload.
      await renderMention(false);
      await renderMention(true);
      await React.act(async () => {
        io.emit(false);
      });
      assert.equal(loadCalls.length, 3);
    } finally {
      delete g.__inlineHtmlLoadCalls;
      delete g.__inlineHtmlLoadFactory;
      io.restore();
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
      dom.window.setTimeout = realSetTimeout as unknown as typeof dom.window.setTimeout;
      dom.window.clearTimeout = realClearTimeout as unknown as typeof dom.window.clearTimeout;
      dom.window.HTMLFormElement.prototype.submit = origSubmit;
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("P0-2: releases eager-preloaded page.html even when never mounted (canMountFrame=false) and reloads on first reveal", async () => {
    const loadCalls: string[] = [];
    g.__inlineHtmlLoadCalls = loadCalls;
    const origSubmit = dom.window.HTMLFormElement.prototype.submit;
    dom.window.HTMLFormElement.prototype.submit = function submit() {};

    const host = dom.window.document.createElement("span");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    const containerRef = { current: host };

    const renderHiddenEager = async (visible: boolean) => {
      await React.act(async () => {
        root.render(
          React.createElement(
            PaneVisibilityProvider,
            { visible: true },
            React.createElement(InlineHtmlEmbed, {
              artifactId: "art-hidden-preload",
              fileName: "tab.html",
              title: "Hidden Tab",
              containerRef,
              near: true,
              visible,
              hiddenUnloadGraceMs: 40,
              resolveUrl: async () => ({ url: "https://example.test/tab.html" }),
              openImage: () => {},
              openInSidePanel: () => {},
              onPhaseChange: () => {},
            }),
          ),
        );
      });
    };

    try {
      // Mount hidden (e.g. offscreen embed with eager preload).
      await renderHiddenEager(false);
      await React.act(async () => {
        await waitMs(10);
      });
      assert.equal(loadCalls.length, 1);
      assert.equal(host.querySelector("iframe"), null);

      // Stay hidden past grace period -> releases preloaded page.html state.
      await React.act(async () => {
        await waitMs(70);
      });
      assert.equal(host.querySelector("[data-inline-html-suspended]"), null);

      // First reveal -> re-loads via loadInlineHtmlPage and mounts iframe.
      await renderHiddenEager(true);
      await React.act(async () => {
        await waitMs(10);
      });
      assert.equal(
        loadCalls.length,
        2,
        "hidden eager-preloaded page.html must be released after grace and reloaded on first reveal",
      );
      assert.ok(host.querySelector("iframe"));
    } finally {
      delete g.__inlineHtmlLoadCalls;
      dom.window.HTMLFormElement.prototype.submit = origSubmit;
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});

describe("HtmlCoverFallback visibility-driven unload & restore (P0-3)", () => {
  it("unloads 1280x720 iframe and releases page state on viewport scroll-out and background pane", async () => {
    const io = installMockIntersectionObserver();
    const loadCalls: string[] = [];
    g.__inlineHtmlLoadCalls = loadCalls;

    const origSubmit = dom.window.HTMLFormElement.prototype.submit;
    dom.window.HTMLFormElement.prototype.submit = function submit() {};

    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);

    const renderCover = async (paneVisible: boolean) => {
      await React.act(async () => {
        root.render(
          React.createElement(
            PaneVisibilityProvider,
            { visible: paneVisible },
            React.createElement(HtmlCoverFallback, {
              artifactId: "art-cover-p0-3",
              fileName: "landing.html",
              hiddenUnloadGraceMs: 40,
              resolveUrl: async () => ({ url: "https://example.test/landing.html" }),
              placeholder: React.createElement("span", { "data-cover-placeholder": "true" }, "placeholder"),
            }),
          ),
        );
      });
    };

    try {
      await renderCover(true);
      assert.equal(loadCalls.length, 0);
      assert.equal(host.querySelector("iframe"), null);
      assert.ok(host.querySelector("[data-cover-placeholder]"));

      // 1. Enter viewport -> loads page and mounts 1280x720 cover iframe.
      await React.act(async () => {
        io.emit(true);
      });
      await React.act(async () => {
        await waitMs(10);
      });
      assert.equal(loadCalls.length, 1);
      const iframe1 = host.querySelector<HTMLIFrameElement>("iframe");
      assert.ok(iframe1, "expected cover iframe mounted when visible");

      // Scroll out of viewport briefly (< grace) and return -> stays mounted without reload.
      await React.act(async () => {
        io.emit(false);
      });
      await React.act(async () => {
        await waitMs(15);
      });
      await React.act(async () => {
        io.emit(true);
      });
      assert.equal(host.querySelector("iframe"), iframe1);
      assert.equal(loadCalls.length, 1);

      // Scroll out of viewport past grace -> unloads iframe, releases page state, restores lightweight placeholder.
      await React.act(async () => {
        io.emit(false);
      });
      await React.act(async () => {
        await waitMs(70);
      });
      assert.equal(host.querySelector("iframe"), null, "offscreen cover iframe must unload after grace");
      assert.ok(host.querySelector("[data-cover-placeholder]"), "lightweight placeholder must return");

      // Scroll back into viewport -> reloads page and remounts iframe.
      await React.act(async () => {
        io.emit(true);
      });
      await React.act(async () => {
        await waitMs(10);
      });
      assert.equal(loadCalls.length, 2, "restoring cover must reload released page state");
      assert.ok(host.querySelector("iframe"));

      // 2. Switch PaneVisibilityProvider to false (Keep-Alive background session) -> unloads after grace.
      await renderCover(false);
      await React.act(async () => {
        await waitMs(70);
      });
      assert.equal(host.querySelector("iframe"), null, "background pane cover iframe must unload after grace");
      assert.ok(host.querySelector("[data-cover-placeholder]"));

      // Return to pane while still offscreen -> stays unloaded (zero wasted reloads).
      await renderCover(true);
      await React.act(async () => {
        io.emit(false);
      });
      await React.act(async () => {
        await waitMs(10);
      });
      assert.equal(loadCalls.length, 2);
      assert.equal(host.querySelector("iframe"), null);

      // Scroll into view -> restores cleanly.
      const loadsBeforeRestore = loadCalls.length;
      await React.act(async () => {
        io.emit(true);
      });
      await React.act(async () => {
        await waitMs(10);
      });
      assert.equal(loadCalls.length, loadsBeforeRestore + 1, "re-entry loads the cover once");
      assert.ok(host.querySelector("iframe"));
    } finally {
      delete g.__inlineHtmlLoadCalls;
      io.restore();
      dom.window.HTMLFormElement.prototype.submit = origSubmit;
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});

describe("I2: React 19 alternate Fiber HTML string GC release on grace suspension", () => {
  it("unmounts InlineHtmlEmbed and HtmlCoverFallback page-holding children so page objects are eligible for GC (0 alive under --expose-gc)", async () => {
    const io = installMockIntersectionObserver();
    const origSubmit = dom.window.HTMLFormElement.prototype.submit;
    dom.window.HTMLFormElement.prototype.submit = function submit() {};

    const weakPageRefs: WeakRef<object>[] = [];
    const loadCounts = new Map<string, number>();

    g.__inlineHtmlLoadFactory = (req: { artifactId: string }) => {
      const count = (loadCounts.get(req.artifactId) ?? 0) + 1;
      loadCounts.set(req.artifactId, count);
      const page = {
        html: `<html><body>${req.artifactId}-${count}-${"z".repeat(65_536)}</body></html>`,
        colorScheme: "light",
        endpoint: "https://preview.example.test/render",
        previewId: `preview-${req.artifactId}-${count}`,
      };
      if (count === 1) {
        weakPageRefs.push(new WeakRef(page));
      }
      return Promise.resolve(page);
    };

    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    const embedRefs = Array.from({ length: 4 }, () => ({ current: host as HTMLSpanElement | null }));

    const renderBatch = async (paneVisible: boolean) => {
      await React.act(async () => {
        root.render(
          React.createElement(
            PaneVisibilityProvider,
            { visible: paneVisible },
            React.createElement(
              "div",
              null,
              ...embedRefs.map((containerRef, i) =>
                React.createElement(InlineHtmlEmbed, {
                  key: `embed-${i}`,
                  artifactId: `gc-embed-${i}`,
                  fileName: `embed-${i}.html`,
                  title: `Embed ${i}`,
                  containerRef,
                  near: true,
                  visible: true,
                  initialHeight: 360,
                  hiddenUnloadGraceMs: 30,
                  resolveUrl: async () => ({ url: `https://example.test/embed-${i}.html` }),
                  openImage: () => {},
                  openInSidePanel: () => {},
                  onPhaseChange: () => {},
                }),
              ),
              ...Array.from({ length: 4 }, (_, i) =>
                React.createElement(HtmlCoverFallback, {
                  key: `cover-${i}`,
                  artifactId: `gc-cover-${i}`,
                  fileName: `cover-${i}.html`,
                  hiddenUnloadGraceMs: 30,
                  resolveUrl: async () => ({ url: `https://example.test/cover-${i}.html` }),
                  placeholder: React.createElement("span", { "data-gc-placeholder": String(i) }),
                }),
              ),
            ),
          ),
        );
      });
    };

    try {
      await renderBatch(true);
      await React.act(async () => {
        io.emit(true);
      });
      await React.act(async () => {
        await waitMs(15);
      });

      assert.equal(host.querySelectorAll("iframe").length, 8, "all 4 embeds + 4 covers should mount");
      assert.equal(weakPageRefs.length, 8);

      // Hide pane past grace period -> all 8 page-holding child sessions must unmount.
      await renderBatch(false);
      await React.act(async () => {
        await waitMs(60);
      });

      assert.equal(host.querySelectorAll("iframe").length, 0, "all 8 iframes must unmount after grace");
      assert.equal(
        host.querySelectorAll("[data-inline-html-suspended]").length,
        4,
        "embeds must keep height placeholders after child session unmounts",
      );
      assert.equal(
        host.querySelectorAll("[data-gc-placeholder]").length,
        4,
        "covers must restore lightweight placeholders after child session unmounts",
      );

      // When run with `node --expose-gc`, verify zero page objects remain strongly retained
      // by React 19 current or alternate Fibers!
      const triggerGc = (globalThis as { gc?: () => void }).gc;
      if (typeof triggerGc === "function") {
        for (let cycle = 0; cycle < 6; cycle += 1) {
          triggerGc();
          await waitMs(10);
        }
        const surviving = weakPageRefs.filter((ref) => ref.deref() !== undefined).length;
        assert.equal(
          surviving,
          0,
          `expected 0/8 InlineHtmlPage objects retained in React Fibers after grace unmount, got ${surviving}`,
        );
      }

      // Reveal again -> all 8 restore cleanly via fresh loadInlineHtmlPage calls.
      await renderBatch(true);
      await React.act(async () => {
        io.emit(true);
      });
      await React.act(async () => {
        await waitMs(15);
      });
      assert.equal(host.querySelectorAll("iframe").length, 8, "all 8 iframes must restore smoothly");
      for (const [id, count] of loadCounts) {
        assert.equal(count, 2, `expected ${id} to reload once on restore, got ${count}`);
      }
    } finally {
      delete g.__inlineHtmlLoadFactory;
      io.restore();
      dom.window.HTMLFormElement.prototype.submit = origSubmit;
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});

describe("B2: same-batch unload timer and viewport re-entry remount cleanly without blank stuck frame", () => {
  it("InlineHtmlEmbed: remounts fresh session when unload grace callback and io.emit(true) commit in the same act()", async () => {
    const io = installMockIntersectionObserver();
    const realSetTimeout = globalThis.setTimeout;
    const realClearTimeout = globalThis.clearTimeout;
    let nextTimerId = 300_000;
    const graceTimers = new Map<number, () => void>();

    const wrappedSetTimeout = ((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
      const ms = typeof delay === "number" ? delay : 0;
      if (typeof fn === "function" && ms === 15_000) {
        const id = nextTimerId++;
        graceTimers.set(id, () => (fn as (...a: unknown[]) => void)(...args));
        return id as unknown as ReturnType<typeof setTimeout>;
      }
      return realSetTimeout(fn, delay, ...args);
    }) as typeof setTimeout;

    const wrappedClearTimeout = ((id: ReturnType<typeof setTimeout> | number | undefined) => {
      if (typeof id === "number" && graceTimers.has(id)) {
        graceTimers.delete(id);
        return;
      }
      realClearTimeout(id as ReturnType<typeof setTimeout>);
    }) as typeof clearTimeout;

    let loadCount = 0;
    g.__inlineHtmlLoadFactory = (req: { artifactId: string }) => {
      loadCount += 1;
      return Promise.resolve({
        html: `<html><body>b2-inline-${loadCount}</body></html>`,
        colorScheme: "light",
        endpoint: "https://preview.example.test/render",
        previewId: `preview-${req.artifactId}-${loadCount}`,
      });
    };

    const origSubmit = dom.window.HTMLFormElement.prototype.submit;
    dom.window.HTMLFormElement.prototype.submit = function submit() {};
    globalThis.setTimeout = wrappedSetTimeout;
    globalThis.clearTimeout = wrappedClearTimeout;
    dom.window.setTimeout = wrappedSetTimeout as unknown as typeof dom.window.setTimeout;
    dom.window.clearTimeout = wrappedClearTimeout as unknown as typeof dom.window.clearTimeout;

    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);

    const file = {
      attachmentId: "art-b2-inline",
      name: "diagram.html",
      mimeType: "text/html",
      sizeBytes: "2048",
    };
    const files = {
      scopeId: "thread-b2-inline",
      open: async () => {},
      resolveContent: async () => ({
        url: "https://example.test/diagram.html",
        resourceId: "res-b2-inline",
        fileName: "diagram.html",
        mimeType: "text/html",
        sizeBytes: "2048",
      }),
      peekContent: () => undefined,
    };

    try {
      await React.act(async () => {
        root.render(
          React.createElement(
            PaneVisibilityProvider,
            { visible: true },
            React.createElement(InlineHtmlMention, {
              file,
              files: files as never,
              title: "B2 Diagram",
            }),
          ),
        );
      });

      await React.act(async () => {
        io.emit(true);
      });
      await React.act(async () => {
        await new Promise((resolve) => realSetTimeout(resolve, 20));
      });

      const iframe1 = host.querySelector<HTMLIFrameElement>("iframe");
      assert.ok(iframe1, "expected initial iframe mounted");
      assert.equal(loadCount, 1);

      // Complete initial handshake + natural height measurement (460px).
      await React.act(async () => {
        dom.window.dispatchEvent(
          new dom.window.MessageEvent("message", {
            source: iframe1.contentWindow,
            origin: "https://preview.example.test",
            data: {
              channel: "dokod:file-preview",
              version: 1,
              preview_id: "preview-art-b2-inline-1",
              kind: "ready",
            },
          }),
        );
        dom.window.dispatchEvent(
          new dom.window.MessageEvent("message", {
            source: iframe1.contentWindow,
            origin: "https://preview.example.test",
            data: {
              jsonrpc: "2.0",
              method: "ui/notifications/size-changed",
              params: { height: 460 },
            },
          }),
        );
      });
      assert.match(iframe1.className, /opacity-100/);

      // Scroll offscreen -> schedules hidden unload grace timer.
      graceTimers.clear();
      await React.act(async () => {
        io.emit(false);
      });
      assert.equal(graceTimers.size, 1, "expected exactly 1 hidden unload grace timer");
      const [graceId, runUnload] = [...graceTimers.entries()][0]!;

      // B2 race: fire the unload timer callback AND io.emit(true) in the EXACT SAME React act() batch!
      await React.act(async () => {
        graceTimers.delete(graceId);
        runUnload();
        io.emit(true);
      });
      await React.act(async () => {
        await new Promise((resolve) => realSetTimeout(resolve, 15));
      });

      const iframe2 = host.querySelector<HTMLIFrameElement>("iframe");
      assert.ok(iframe2, "expected fresh iframe after same-batch unload + re-entry");
      assert.notEqual(
        iframe2,
        iframe1,
        "sessionGeneration key must force unmount/remount instead of reusing the already-handshaked old iframe",
      );
      assert.equal(loadCount, 2, "expected exactly one fresh reload with zero reload loop");
      assert.equal(iframe2.style.height, "460px", "height must remain stable across same-batch remount");

      // Send transport ready + size-changed on the new iframe -> must become visible (opacity-100) and interactive (expand enabled).
      await React.act(async () => {
        dom.window.dispatchEvent(
          new dom.window.MessageEvent("message", {
            source: iframe2.contentWindow,
            origin: "https://preview.example.test",
            data: {
              channel: "dokod:file-preview",
              version: 1,
              preview_id: "preview-art-b2-inline-2",
              kind: "ready",
            },
          }),
        );
        dom.window.dispatchEvent(
          new dom.window.MessageEvent("message", {
            source: iframe2.contentWindow,
            origin: "https://preview.example.test",
            data: {
              jsonrpc: "2.0",
              method: "ui/notifications/size-changed",
              params: { height: 460 },
            },
          }),
        );
      });
      assert.match(iframe2.className, /opacity-100/, "recovered iframe must not stay stuck at opacity-0");
      assert.doesNotMatch(iframe2.className, /pointer-events-none/, "recovered iframe must be interactive");
      const expandButton = host.querySelector<HTMLButtonElement>(
        'button[aria-label="common.chat.markdown.inlineHtmlExpand"]',
      );
      assert.ok(expandButton, "expected expand action button");
      assert.equal(expandButton.disabled, false, "expand button must be enabled after same-batch recovery");
      assert.equal(iframe2.style.height, "460px");
      assert.equal(loadCount, 2, "must not trigger any extra reload loop");
    } finally {
      delete g.__inlineHtmlLoadFactory;
      io.restore();
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
      dom.window.setTimeout = realSetTimeout as unknown as typeof dom.window.setTimeout;
      dom.window.clearTimeout = realClearTimeout as unknown as typeof dom.window.clearTimeout;
      dom.window.HTMLFormElement.prototype.submit = origSubmit;
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("HtmlCoverFallback: remounts fresh cover session when unload grace callback and io.emit(true) commit in the same act()", async () => {
    const io = installMockIntersectionObserver();
    const realSetTimeout = globalThis.setTimeout;
    const realClearTimeout = globalThis.clearTimeout;
    let nextTimerId = 400_000;
    const graceTimers = new Map<number, () => void>();
    const fadeTimers = new Map<number, () => void>();

    const wrappedSetTimeout = ((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
      const ms = typeof delay === "number" ? delay : 0;
      if (typeof fn === "function" && ms === 15_000) {
        const id = nextTimerId++;
        graceTimers.set(id, () => (fn as (...a: unknown[]) => void)(...args));
        return id as unknown as ReturnType<typeof setTimeout>;
      }
      if (typeof fn === "function" && ms === 160) {
        const id = nextTimerId++;
        fadeTimers.set(id, () => (fn as (...a: unknown[]) => void)(...args));
        return id as unknown as ReturnType<typeof setTimeout>;
      }
      return realSetTimeout(fn, delay, ...args);
    }) as typeof setTimeout;

    const wrappedClearTimeout = ((id: ReturnType<typeof setTimeout> | number | undefined) => {
      if (typeof id === "number" && graceTimers.has(id)) {
        graceTimers.delete(id);
        return;
      }
      if (typeof id === "number" && fadeTimers.has(id)) {
        fadeTimers.delete(id);
        return;
      }
      realClearTimeout(id as ReturnType<typeof setTimeout>);
    }) as typeof clearTimeout;

    let loadCount = 0;
    g.__inlineHtmlLoadFactory = (req: { artifactId: string }) => {
      loadCount += 1;
      return Promise.resolve({
        html: `<html><body>b2-cover-${loadCount}</body></html>`,
        colorScheme: "light",
        endpoint: "https://preview.example.test/render",
        previewId: `preview-${req.artifactId}-${loadCount}`,
      });
    };

    const origSubmit = dom.window.HTMLFormElement.prototype.submit;
    dom.window.HTMLFormElement.prototype.submit = function submit() {};
    globalThis.setTimeout = wrappedSetTimeout;
    globalThis.clearTimeout = wrappedClearTimeout;
    dom.window.setTimeout = wrappedSetTimeout as unknown as typeof dom.window.setTimeout;
    dom.window.clearTimeout = wrappedClearTimeout as unknown as typeof dom.window.clearTimeout;

    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await React.act(async () => {
        root.render(
          React.createElement(
            PaneVisibilityProvider,
            { visible: true },
            React.createElement(HtmlCoverFallback, {
              artifactId: "art-b2-cover",
              fileName: "cover.html",
              resolveUrl: async () => ({ url: "https://example.test/cover.html" }),
              placeholder: React.createElement("span", { "data-b2-cover-placeholder": "true" }, "placeholder"),
            }),
          ),
        );
      });

      await React.act(async () => {
        io.emit(true);
      });
      await React.act(async () => {
        await new Promise((resolve) => realSetTimeout(resolve, 15));
      });

      const iframe1 = host.querySelector<HTMLIFrameElement>("iframe");
      assert.ok(iframe1, "expected initial cover iframe mounted");
      assert.equal(loadCount, 1);

      // Complete initial handshake + placeholder fade out (160ms).
      await React.act(async () => {
        dom.window.dispatchEvent(
          new dom.window.MessageEvent("message", {
            source: iframe1.contentWindow,
            origin: "https://preview.example.test",
            data: {
              channel: "dokod:file-preview",
              version: 1,
              preview_id: "preview-art-b2-cover-1",
              kind: "ready",
            },
          }),
        );
      });
      for (const [id, runFade] of [...fadeTimers.entries()]) {
        fadeTimers.delete(id);
        await React.act(async () => {
          runFade();
        });
      }
      assert.equal(iframe1.style.opacity, "1");
      assert.equal(host.querySelector("[data-b2-cover-placeholder]"), null);

      // Scroll offscreen -> schedules hidden unload grace timer.
      graceTimers.clear();
      await React.act(async () => {
        io.emit(false);
      });
      assert.equal(graceTimers.size, 1, "expected 1 cover unload grace timer");
      const [graceId, runUnload] = [...graceTimers.entries()][0]!;

      // B2 race: fire unload timer callback AND io.emit(true) in the EXACT SAME React act() batch!
      await React.act(async () => {
        graceTimers.delete(graceId);
        runUnload();
        io.emit(true);
      });
      await React.act(async () => {
        await new Promise((resolve) => realSetTimeout(resolve, 15));
      });

      const iframe2 = host.querySelector<HTMLIFrameElement>("iframe");
      assert.ok(iframe2, "expected fresh cover iframe after same-batch unload + re-entry");
      assert.notEqual(
        iframe2,
        iframe1,
        "sessionGeneration key must force unmount/remount of HtmlCoverLoadedSession",
      );
      assert.equal(loadCount, 2, "expected exactly one fresh reload with zero reload loop");

      // Send transport ready on the new cover iframe -> opacity becomes 1 and placeholder hides cleanly.
      await React.act(async () => {
        dom.window.dispatchEvent(
          new dom.window.MessageEvent("message", {
            source: iframe2.contentWindow,
            origin: "https://preview.example.test",
            data: {
              channel: "dokod:file-preview",
              version: 1,
              preview_id: "preview-art-b2-cover-2",
              kind: "ready",
            },
          }),
        );
      });
      assert.equal(iframe2.style.opacity, "1", "recovered cover iframe must become visible");
      for (const [id, runFade] of [...fadeTimers.entries()]) {
        fadeTimers.delete(id);
        await React.act(async () => {
          runFade();
        });
      }
      assert.equal(
        host.querySelector("[data-b2-cover-placeholder]"),
        null,
        "cover placeholder must disappear after same-batch recovery",
      );
      assert.equal(loadCount, 2, "must not trigger any extra reload loop");
    } finally {
      delete g.__inlineHtmlLoadFactory;
      io.restore();
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
      dom.window.setTimeout = realSetTimeout as unknown as typeof dom.window.setTimeout;
      dom.window.clearTimeout = realClearTimeout as unknown as typeof dom.window.clearTimeout;
      dom.window.HTMLFormElement.prototype.submit = origSubmit;
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});

it("forwards default openSearch and recorded Mac Option characters only for the configured physical key", async () => {
  const { assignShortcut, parseShortcuts, recordShortcut } = await import("../../shortcuts.ts");
  const { ShortcutProvider } = await import("../../useShortcuts.ts");
  const { proxy } = await import("valtio");
  const event = new dom.window.KeyboardEvent("keydown", { key: "®", code: "KeyR", altKey: true });
  const chord = recordShortcut(event, true);
  const saved = assignShortcut({}, "openSearch", chord, event.key);
  const store = proxy({ preferences: { shortcuts: {} as Record<string, string | null | undefined> } });
  const host = dom.window.document.body.appendChild(dom.window.document.createElement("span"));
  const root = createRoot(host);
  const originalSubmit = dom.window.HTMLFormElement.prototype.submit;
  const originalPlatform = Object.getOwnPropertyDescriptor(navigator, "platform");
  const originalKeyboardEvent = g.KeyboardEvent;
  try {
    Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
    g.KeyboardEvent = dom.window.KeyboardEvent;
    dom.window.HTMLFormElement.prototype.submit = () => {};
    await React.act(async () => {
      root.render(React.createElement(ShortcutProvider, { store }, React.createElement(InlineHtmlEmbed, {
        artifactId: "shortcut", fileName: "demo.html", title: "Demo", containerRef: { current: host },
        near: true, visible: true, resolveUrl: async () => "https://example.test/demo.html",
        openImage() {}, openInSidePanel() {}, onPhaseChange() {},
      })));
    });
    const frame = host.querySelector("iframe")!;
    const messages: Array<{
      method?: string;
      params?: { shortcuts?: { key: string; metaKey?: boolean; altKey?: boolean }[] };
    }> = [];
    frame.contentWindow!.postMessage = data => { messages.push(data); };
    const receive = (data: unknown) => dom.window.dispatchEvent(new dom.window.MessageEvent("message", {
      source: frame.contentWindow, origin: "https://preview.example.test", data,
    }));
    await React.act(async () => {
      receive({ channel: "dokod:file-preview", version: 1, preview_id: "preview-shortcut", kind: "ready" });
    });
    const defaultSent = messages.find(m => m.method === "dokod/notifications/shortcuts");
    assert.ok(defaultSent?.params?.shortcuts?.some(binding => binding.key === "K" && binding.metaKey));

    messages.length = 0;
    await React.act(async () => {
      store.preferences.shortcuts = parseShortcuts(saved);
    });
    const sent = messages.find(m => m.method === "dokod/notifications/shortcuts");
    assert.ok(sent?.params?.shortcuts?.some(binding => binding.key === "®" && binding.altKey));
    frame.focus();
    const codes: string[] = [];
    frame.addEventListener("keydown", e => codes.push(e.code));
    for (const code of ["KeyT", "KeyR"]) {
      receive({ jsonrpc: "2.0", method: "dokod/notifications/keydown", params: { key: "®", code, altKey: true } });
    }
    assert.deepEqual(codes, ["KeyR"]);
  } finally {
    await React.act(async () => root.unmount());
    host.remove();
    dom.window.HTMLFormElement.prototype.submit = originalSubmit;
    if (originalPlatform) Object.defineProperty(navigator, "platform", originalPlatform);
    else Reflect.deleteProperty(navigator, "platform");
    g.KeyboardEvent = originalKeyboardEvent;
  }
});

describe("InlineHtmlMention initial size & ready synchronization", () => {
  it("defers growing the hidden iframe until transport ready and keeps the fading placeholder at its initial height", async () => {
    const io = installMockIntersectionObserver();
    const origSubmit = dom.window.HTMLFormElement.prototype.submit;
    dom.window.HTMLFormElement.prototype.submit = () => {};

    const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
    const root = createRoot(host);
    const files = {
      scopeId: "dokod",
      open: async () => {},
      resolveContent: async () => ({ url: "https://example.test/early-size.html" }),
    };

    try {
      await React.act(async () => {
        root.render(
          React.createElement(
            PaneVisibilityProvider,
            { visible: true },
            React.createElement(InlineHtmlMention, {
              file: {
                attachmentId: "art-early-size",
                name: "early-size.html",
                mimeType: "text/html",
              },
              files: files as never,
              title: "early-size.html",
            }),
          ),
        );
      });
      await React.act(async () => {
        io.emit(true);
      });
      await React.act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      const iframe = host.querySelector<HTMLIFrameElement>("iframe");
      assert.ok(iframe, "expected iframe mounted");
      assert.equal(iframe.style.height, "120px");

      // Size message arrives before transport ready: iframe must NOT stretch the
      // loading placeholder before the page is ready to reveal.
      await React.act(async () => {
        dom.window.dispatchEvent(
          new dom.window.MessageEvent("message", {
            source: iframe.contentWindow,
            origin: "https://preview.example.test",
            data: {
              jsonrpc: "2.0",
              method: "ui/notifications/size-changed",
              params: { height: 520 },
            },
          }),
        );
      });
      assert.equal(
        iframe.style.height,
        "120px",
        "hidden iframe must hold initial height until transport ready arrives",
      );
      const loadingPlaceholder = host.querySelector<HTMLElement>("[data-inline-html-placeholder]");
      assert.ok(loadingPlaceholder, "placeholder must still be visible while waiting for ready");
      assert.equal(loadingPlaceholder.getAttribute("aria-busy"), "true");

      // Transport ready arrives: height and ready commit together, and the fading
      // overlay placeholder stays capped at its initial 120px instead of stretching to 520px.
      await React.act(async () => {
        dom.window.dispatchEvent(
          new dom.window.MessageEvent("message", {
            source: iframe.contentWindow,
            origin: "https://preview.example.test",
            data: {
              channel: "dokod:file-preview",
              version: 1,
              preview_id: "preview-art-early-size",
              kind: "ready",
            },
          }),
        );
      });
      assert.equal(iframe.style.height, "520px", "iframe should grow once ready commits");
      assert.equal(iframe.getAttribute("aria-hidden"), null, "iframe should become interactive in the same commit");
      const fadingPlaceholder = host.querySelector<HTMLElement>("[data-inline-html-placeholder]");
      assert.ok(fadingPlaceholder, "placeholder stays mounted briefly while fading out");
      assert.equal(fadingPlaceholder.getAttribute("aria-busy"), null);
      assert.equal(fadingPlaceholder.style.height, "120px");
      assert.equal(fadingPlaceholder.style.maxHeight, "100%");
    } finally {
      io.restore();
      dom.window.HTMLFormElement.prototype.submit = origSubmit;
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("commits height and ready in the same render when size arrives after transport ready", async () => {
    const io = installMockIntersectionObserver();
    const origSubmit = dom.window.HTMLFormElement.prototype.submit;
    dom.window.HTMLFormElement.prototype.submit = () => {};

    const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
    const root = createRoot(host);
    const observedSnapshots: Array<{ height: string; interactive: boolean; phase: string }> = [];
    const phases: string[] = [];

    try {
      await React.act(async () => {
        root.render(
          React.createElement(
            PaneVisibilityProvider,
            { visible: true },
            React.createElement(InlineHtmlEmbed, {
              artifactId: "art-atomic-ready",
              fileName: "atomic.html",
              title: "atomic.html",
              containerRef: { current: host },
              near: true,
              visible: true,
              resolveUrl: async () => ({ url: "https://example.test/atomic.html" }),
              openImage() {},
              openInSidePanel() {},
              onPhaseChange(phase) {
                phases.push(phase);
              },
            }),
          ),
        );
      });

      const iframe = host.querySelector<HTMLIFrameElement>("iframe");
      assert.ok(iframe, "expected iframe mounted");

      const observer = new dom.window.MutationObserver(() => {
        observedSnapshots.push({
          height: iframe.style.height,
          interactive: iframe.getAttribute("aria-hidden") === null,
          phase: phases.at(-1) ?? "",
        });
      });
      observer.observe(iframe, { attributes: true, attributeFilter: ["style", "aria-hidden"] });

      await React.act(async () => {
        dom.window.dispatchEvent(
          new dom.window.MessageEvent("message", {
            source: iframe.contentWindow,
            origin: "https://preview.example.test",
            data: {
              channel: "dokod:file-preview",
              version: 1,
              preview_id: "preview-art-atomic-ready",
              kind: "ready",
            },
          }),
        );
      });
      assert.equal(iframe.style.height, "120px");
      assert.equal(iframe.getAttribute("aria-hidden"), "true");

      await React.act(async () => {
        dom.window.dispatchEvent(
          new dom.window.MessageEvent("message", {
            source: iframe.contentWindow,
            origin: "https://preview.example.test",
            data: {
              jsonrpc: "2.0",
              method: "ui/notifications/size-changed",
              params: { height: 480 },
            },
          }),
        );
      });
      observer.disconnect();

      assert.equal(iframe.style.height, "480px");
      assert.equal(iframe.getAttribute("aria-hidden"), null);
      assert.equal(phases.at(-1), "ready");
      assert.equal(
        observedSnapshots.some((snap) => snap.height === "480px" && !snap.interactive),
        false,
        "must never commit a grown 480px iframe while still non-interactive/not-ready",
      );
    } finally {
      io.restore();
      dom.window.HTMLFormElement.prototype.submit = origSubmit;
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("reserves pre-measured documentHeights matched to container width from the first frame", async () => {
    const {
      rememberInlineHtmlHeight,
      rememberedInlineHtmlHeight,
      resolveInlineHtmlMeasuredHeight,
    } = await import("./inlineHtmlLayout.ts");
    const breakpoints = [
      { width: 320, height: 700 },
      { width: 520, height: 560 },
      { width: 728, height: 480 },
      { width: 1000, height: 420 },
    ] as const;

    assert.equal(resolveInlineHtmlMeasuredHeight(breakpoints, 728), 480);
    // Linear interpolation halfway between 320 (700px) and 520 (560px) -> 630px.
    assert.equal(resolveInlineHtmlMeasuredHeight(breakpoints, 420), 630);
    assert.equal(resolveInlineHtmlMeasuredHeight(breakpoints, 200), 700);
    assert.equal(resolveInlineHtmlMeasuredHeight(breakpoints, 1400), 420);
    assert.equal(resolveInlineHtmlMeasuredHeight(undefined, 728), undefined);

    // Width-aware remembered height: reused near the same width, ignored when width shifted.
    rememberInlineHtmlHeight("art-width-remember", 440, 1000);
    assert.equal(rememberedInlineHtmlHeight("art-width-remember", 990), 440);
    assert.equal(rememberedInlineHtmlHeight("art-width-remember", 640), undefined);
    assert.equal(rememberedInlineHtmlHeight("art-width-remember"), 440);

    const io = installMockIntersectionObserver();
    const origSubmit = dom.window.HTMLFormElement.prototype.submit;
    dom.window.HTMLFormElement.prototype.submit = () => {};
    const origClientWidth = Object.getOwnPropertyDescriptor(
      dom.window.HTMLElement.prototype,
      "clientWidth",
    );
    Object.defineProperty(dom.window.HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get() {
        return 420;
      },
    });

    const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
    const root = createRoot(host);
    const files = {
      scopeId: "dokod",
      open: async () => {},
      resolveContent: async () => ({ url: "https://example.test/premeasured.html" }),
    };

    try {
      await React.act(async () => {
        root.render(
          React.createElement(
            PaneVisibilityProvider,
            { visible: true },
            React.createElement(InlineHtmlMention, {
              file: {
                attachmentId: "art-premeasured",
                name: "premeasured.html",
                mimeType: "text/html",
                documentHeights: breakpoints,
              },
              files: files as never,
              title: "premeasured.html",
            }),
          ),
        );
      });

      const placeholder = host.querySelector<HTMLElement>("[data-inline-html-placeholder]");
      assert.ok(placeholder, "expected placeholder before entering viewport");
      assert.equal(
        placeholder.style.height,
        "630px",
        "placeholder must reserve width-interpolated pre-measured height before iframe loads",
      );

      await React.act(async () => {
        io.emit(true);
      });
      await React.act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      const iframe = host.querySelector<HTMLIFrameElement>("iframe");
      assert.ok(iframe, "expected iframe mounted");
      assert.equal(
        iframe.style.height,
        "630px",
        "mounted iframe must start at width-interpolated pre-measured height",
      );
    } finally {
      if (origClientWidth) {
        Object.defineProperty(dom.window.HTMLElement.prototype, "clientWidth", origClientWidth);
      } else {
        Reflect.deleteProperty(dom.window.HTMLElement.prototype, "clientWidth");
      }
      io.restore();
      dom.window.HTMLFormElement.prototype.submit = origSubmit;
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});
