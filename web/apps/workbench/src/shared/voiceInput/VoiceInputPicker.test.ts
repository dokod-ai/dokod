import "../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const requireFromWeb = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const packages = [
  { id: "pkg-multi", kind: "streaming", languages: ["zh", "en", "ja", "ko", "fr", "de", "es"], sizeBytes: 60_142_871 },
];
/** Covers Chinese too, and comes from another tab. */
const other = { id: "pkg-yue", kind: "offline", languages: ["zh", "yue"], sizeBytes: 134_783_861 };
const ENGINE_STUB = `
  export const getVoiceInputPackageState = () => undefined;
  export const picked = { current: null };
  export const getVoiceInputPick = () => picked.current;
  export const pickVoiceInputLanguage = async () => true;
  const listeners = new Set();
  export const notify = () => listeners.forEach((listener) => listener());
  export const subscribeVoiceInputPackageStates = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
  export const installed = { current: true };
  export const voiceInputPackageInstalled = (pkg) => installed.only ? installed.only.includes(pkg.id) : installed.current;
  export const voiceInputPackageRemovable = () => true;
  export const voiceInputDownloadBytes = (pkg) => pkg.sizeBytes;
  export const offered = { current: null, added: [], arrives: true };
  export const voiceInputPunctuationOffer = () => offered.current;
  export const addVoiceInputPunctuation = async (language, pkg) => { offered.added.push(pkg.id); return offered.arrives; };
  export const removals = [];
  // What a question is about, by package and by how many downloads there have been.
  export const downloads = { current: null };
  export const voiceInputRemoval = (pkg) =>
    ({ packageId: pkg.id, download: picked.current?.packageId === pkg.id ? downloads.current : null });
  export const voiceInputRemovalSuperseded = ({ download }) => download !== null && download !== downloads.current;
  export const removeVoiceInputPackage = (removal) =>
    new Promise((resolve) => removals.push({ id: removal.packageId, resolve }));
`;
const HOOKS_STUB = `
  const packages = ${JSON.stringify(packages)};
  export const catalog = { current: packages, selected: packages[0] };
  export const useVoiceInputCatalog = () => catalog.current;
  export const useVoiceInputLanguage = () => ({ label: (code) => code, language: "zh", selected: catalog.selected });
`;
const I18N_STUB = `
  export const useDokodI18n = () => ({ locale: "en", t: (key, values) => [key, ...Object.values(values ?? {})].join(" ") });
  export const t = (key) => key;
`;

// The dialog frame is not under test; render its content inline.
const DIALOG_STUB = `
  import { createElement as h } from "react";
  const pass = ({ children }) => children;
  export const Dialog = pass;
  export const DialogHeader = pass;
  export const DialogTitle = ({ children }) => h("h2", null, children);
  export const DialogDescription = ({ children }) => h("p", null, children);
  export const DialogContent = ({ children }) => h("div", { role: "dialog" }, children);
`;
const CONFIRMATION_STUB = `
  import { createElement as h } from "react";
  export const ConfirmationDialog = (p) => h("div", { role: "alertdialog" },
    h("h3", null, p.title), h("p", null, p.description), p.children,
    h("button", { "data-action": "cancel", disabled: p.confirmBusy, onClick: () => p.onOpenChange(false) }),
    h("button", { "data-action": "confirm", disabled: p.confirmBusy, onClick: p.onConfirm }));
`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith(".css")) return { url: "data:text/javascript,export {};", shortCircuit: true };
    if (specifier === "@dokod/ui-system/components/dialog") {
      return { url: `data:text/javascript,${encodeURIComponent(DIALOG_STUB)}`, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/confirmation-dialog") {
      return { url: `data:text/javascript,${encodeURIComponent(CONFIRMATION_STUB)}`, shortCircuit: true };
    }
    if (specifier === "./voiceInputEngine") {
      return { url: `data:text/javascript,${encodeURIComponent(ENGINE_STUB)}`, shortCircuit: true };
    }
    if (specifier === "./useVoiceInputLanguage") {
      return { url: `data:text/javascript,${encodeURIComponent(HOOKS_STUB)}`, shortCircuit: true };
    }
    if (specifier === "../../i18n") {
      return { url: `data:text/javascript,${encodeURIComponent(I18N_STUB)}`, shortCircuit: true };
    }
    if (context.parentURL?.startsWith("data:")) {
      return nextResolve(specifier, { ...context, parentURL: import.meta.url });
    }
    if (/^\.{1,2}\//.test(specifier) && context.parentURL?.startsWith("file:")) {
      for (const suffix of [".ts", ".tsx", "/index.tsx", "/index.ts"]) {
        const url = new URL(specifier + suffix, context.parentURL);
        if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".tsx") && !url.includes("/node_modules/")) {
      const { code } = esbuild.transformSync(readFileSync(new URL(url), "utf8"), {
        loader: "tsx",
        jsx: "automatic",
        format: "esm",
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { window } = new JSDOM("<!doctype html><body></body>", { url: "https://example.test/workbench/", pretendToBeVisual: true });
for (const key of [
  "window", "document", "navigator", "Node", "Element", "HTMLElement", "HTMLButtonElement", "SVGElement",
  "CustomEvent", "MutationObserver", "NodeFilter", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: Reflect.get(window, key) });
}
class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: NoopResizeObserver });
window.ResizeObserver = NoopResizeObserver as unknown as typeof ResizeObserver;
// The context menu opens at the pointer, which it measures as a rectangle.
Object.defineProperty(globalThis, "DOMRect", {
  configurable: true,
  value: { fromRect: ({ x = 0, y = 0, width = 0, height = 0 } = {}) =>
    ({ x, y, width, height, top: y, left: x, right: x + width, bottom: y + height }) },
});
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { VoiceInputPicker } = await import("./VoiceInputPicker.tsx");

describe("VoiceInputPicker", () => {

  it("deletes a package only once confirmed, names all its languages and keeps the question open on a failure", async () => {
    const { removals } = await import(`data:text/javascript,${encodeURIComponent(ENGINE_STUB)}`) as {
      removals: { id: string; resolve(result: string): void }[];
    };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const click = (selector: string) => act(async () => document.querySelector<HTMLElement>(selector)!.click());
    const question = () => document.querySelector('[role="alertdialog"]');
    try {
      await act(async () => {
        root.render(h(VoiceInputPicker, { open: true, onOpenChange() {} }));
      });
      await click('[data-testid="voice-delete-zh"]');
      for (const language of packages[0].languages) assert.match(question()!.textContent!, new RegExp(`\\b${language}\\b`, "u"));
      await click('[data-action="cancel"]');
      assert.equal(question(), null);
      assert.equal(removals.length, 0);

      await click('[data-testid="voice-delete-zh"]');
      for (const problem of ["in-use", "failed"]) {
        await click('[data-action="confirm"]');
        assert.equal(document.querySelector<HTMLButtonElement>('[data-action="confirm"]')!.disabled, true);
        await act(async () => removals.at(-1)!.resolve(problem));
        assert.ok(question()!.querySelector('[role="alert"]'), problem);
      }
      await click('[data-action="confirm"]');
      await act(async () => removals.at(-1)!.resolve("removed"));
      assert.equal(question(), null);
      assert.deepEqual(removals.map(({ id }) => id), ["pkg-multi", "pkg-multi", "pkg-multi"]);
      assert.equal((document.activeElement as HTMLElement).dataset.language, "zh");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it("keeps a row, its menu and the question on the package it shows while another tab finishes another one", async () => {
    type Pkg = typeof other;
    const { picked, installed, removals, downloads, notify } = await import(`data:text/javascript,${encodeURIComponent(ENGINE_STUB)}`) as {
      installed: { current: boolean; only?: string[] };
      picked: { current: { language: string; packageId: string; status: string } | null };
      removals: { id: string; resolve(result: string): void }[];
      downloads: { current: object | null };
      notify(): void;
    };
    const { catalog } = await import(`data:text/javascript,${encodeURIComponent(HOOKS_STUB)}`) as {
      catalog: { current: Pkg[]; selected: Pkg | undefined };
    };
    const streaming = catalog.current[0];
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const show = (key: string) => act(async () => root.render(h(VoiceInputPicker, { key, open: true, onOpenChange() {} })));
    const click = (selector: string) => act(async () => document.querySelector<HTMLElement>(selector)!.click());
    const row = () => document.querySelector<HTMLElement>('[data-testid="voice-language-zh"]')!;
    const openMenu = () => act(async () => {
      row().dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
    });
    const otherArrives = () => act(async () => {
      installed.only = [other.id];
      notify();
    });
    const question = () => document.querySelector('[role="alertdialog"]')?.textContent;
    const feedback = () => document.querySelector(".voice-feedback")!.textContent!;
    const before = removals.length;
    try {
      for (const when of ["before the menu opens", "while the menu is open", "while the question is open"]) {
        installed.only = [];
        catalog.current = [streaming, other];
        catalog.selected = undefined;
        picked.current = { language: "zh", packageId: streaming.id, status: "downloading" };
        downloads.current = {};
        await show(when);
        if (when === "before the menu opens") await otherArrives();
        assert.equal(row().querySelector<HTMLElement>(".voice-tag")!.dataset.status, "busy");
        assert.equal(Boolean(document.querySelector('[data-testid="voice-delete-zh"]')), false);
        await openMenu();
        if (when === "while the menu is open") await otherArrives();
        // It asks to stop the download, not to delete a package.
        assert.match(document.querySelector('[role="menuitem"]')!.textContent!, /picker\.stop zh/u);
        await click('[role="menuitem"]');
        if (when === "while the question is open") await otherArrives();
        assert.match(question()!, /stopHint/u);
        assert.doesNotMatch(question()!, /delete/iu);
        await click('[data-action="confirm"]');
        assert.equal(removals.at(-1)!.id, streaming.id, when);
        picked.current = null;
        await act(async () => removals.at(-1)!.resolve("stopped"));
        assert.equal(question(), undefined);
        assert.match(feedback(), /picker\.stopped zh/u);
      }

      // The download ends or gives way to another one: neither the menu nor the question outlives it.
      const answered = removals.length;
      installed.only = [];
      picked.current = { language: "zh", packageId: streaming.id, status: "downloading" };
      await show("superseded in the menu");
      await openMenu();
      downloads.current = {};
      await click('[role="menuitem"]');
      assert.equal(question(), undefined);
      await openMenu();
      await click('[role="menuitem"]');
      assert.ok(question());
      downloads.current = {};
      await act(async () => notify());
      assert.equal(question(), undefined);
      assert.equal((document.activeElement as HTMLElement).dataset.language, "zh");
      assert.equal(removals.length, answered);
      // Seen only by the engine: the question closes without claiming a deletion.
      await openMenu();
      await click('[role="menuitem"]');
      await click('[data-action="confirm"]');
      await act(async () => removals.at(-1)!.resolve("superseded"));
      assert.equal(question(), undefined);
      assert.doesNotMatch(feedback(), /deleted|stopped/u);

      // The row in use stays with the package in use, too.
      picked.current = null;
      catalog.selected = other;
      installed.only = [other.id, streaming.id];
      await show("in use");
      await click('[data-testid="voice-delete-zh"]');
      assert.match(question()!, /deleteHint/u);
      await click('[data-action="confirm"]');
      assert.equal(removals.at(-1)!.id, other.id);
      await act(async () => removals.at(-1)!.resolve("removed"));
      assert.match(feedback(), /picker\.deleted zh/u);
    } finally {
      removals.length = before;
      picked.current = null;
      downloads.current = null;
      delete installed.only;
      catalog.current = [streaming];
      catalog.selected = streaming;
      await act(async () => root.unmount());
      host.remove();
    }
  });

});
