import { registerWorkbenchError } from "../../scripts/resolveWorkbenchError.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { afterEach, it, mock } from "node:test";
import { fileURLToPath } from "node:url";

const esbuild = createRequire(new URL("../../../../package.json", import.meta.url))("esbuild") as typeof import("esbuild");
const { JSDOM } = await import("jsdom");
const { window } = new JSDOM("<!doctype html><body></body>", { url: "https://example.test/", pretendToBeVisual: true });
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "Event"] as const) {
  Object.defineProperty(globalThis, key, { configurable: true, value: window[key as keyof typeof window] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) {
      return { url: "data:text/javascript,export const t = key => key; export const useDokodI18n = () => ({ t });", shortCircuit: true };
    }
    if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
      for (const extension of [".tsx", ".ts"]) {
        const url = new URL(specifier + extension, context.parentURL);
        if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!/^file:.*\.tsx?$/.test(url) || url.includes("/node_modules/")) return nextLoad(url, context);
    const { code } = esbuild.transformSync(readFileSync(fileURLToPath(url), "utf8"), {
      loader: url.endsWith("x") ? "tsx" : "ts", jsx: "automatic", format: "esm", target: "es2022",
    });
    return { format: "module", source: code, shortCircuit: true };
  },
});
registerWorkbenchError();

const { act, createElement: h, Suspense } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToString } = await import("react-dom/server");
const { preloadableLazy } = await import("./preloadableLazy.ts");
const { OverlayErrorBoundary, SurfaceErrorBoundary } = await import("./SurfaceErrorBoundary.tsx");
const { lazyInlineCard, preloadInlineCards } = await import("./chat/lazyInlineCard.tsx");

/** One load is the first request plus the two short retries. */
const REQUESTS_PER_LOAD = 3;
const LOAD_MS = 1_100;

function page() {
  const network = { up: false, requests: 0 };
  const entry = preloadableLazy(async () => {
    network.requests += 1;
    if (!network.up) throw new TypeError("Failed to fetch dynamically imported module: /page.js");
    return { default: () => h("p", null, "page") };
  });
  return { ...entry, network };
}

// The retry and reset delays run on a clock that `wait` moves, so no test sits them out.
mock.timers.enable({ apis: ["setTimeout", "Date"] });

/** `act` holds renders back until it ends, so wait in steps to render as a browser would. */
async function wait(ms: number) {
  const end = Date.now() + ms;
  do {
    await act(async () => {
      mock.timers.tick(20);
      await new Promise<void>((resolve) => setImmediate(resolve));
    });
  } while (Date.now() < end);
}
const logError = console.error;
let unmount = async () => {};
afterEach(async () => {
  await unmount();
  console.error = logError;
});

async function mount(node: Parameters<ReturnType<typeof createRoot>["render"]>[0]) {
  console.error = () => {};
  const container = document.body.appendChild(document.createElement("main"));
  const root = createRoot(container);
  await act(async () => root.render(node));
  unmount = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  return Object.assign(container, { rerender: (next: typeof node) => act(async () => root.render(next)) });
}

const inSuspense = (Component: ReturnType<typeof page>["Component"]) =>
  h(Suspense, { fallback: "loading" }, h(Component));

it("stops requesting code that keeps failing and shows the refresh notice", async () => {
  const { Component, network } = page();
  const view = await mount(h(SurfaceErrorBoundary, { wholePage: true, children: inSuspense(Component) }));
  assert.equal(view.textContent, "loading");
  await wait(LOAD_MS * 4);
  assert.equal(network.requests, REQUESTS_PER_LOAD);
  assert.match(view.querySelector('[role="alert"]')?.textContent ?? "", /chunkTitle/);
  assert.match(view.querySelector("button")?.textContent ?? "", /refreshNow/);
});

it("stops when several places wait for the same code", async () => {
  const { Component, network } = page();
  const view = await mount([1, 2, 3].map((key) => h(SurfaceErrorBoundary, { key, children: inSuspense(Component) })));
  await wait(LOAD_MS * 4);
  assert.equal(network.requests, REQUESTS_PER_LOAD);
  assert.equal(view.querySelectorAll('[role="alert"]').length, 3);
});

it("loads again when a dialog's own retry is clicked", async () => {
  const { Component, network } = page();
  const view = await mount(h(OverlayErrorBoundary, { open: true, onDismiss() {}, children: inSuspense(Component) }));
  await wait(LOAD_MS);
  assert.ok(view.querySelector('[role="alertdialog"]'));
  network.up = true;
  await act(async () => view.querySelector("button")!.click());
  await wait(0);
  assert.equal(view.textContent, "page");
});

it("loads again on retry when another component failed with the same error", async () => {
  // The browser hands one error object to simultaneous imports of the same file.
  const error = new TypeError("Failed to fetch dynamically imported module: /shared.js");
  let up = false;
  const entry = (name: string) => preloadableLazy(async () => {
    if (!up) throw error;
    return { default: () => h("p", null, name) };
  });
  const panel = entry("panel");
  const home = entry("home");
  const view = await mount(h(SurfaceErrorBoundary, { children: inSuspense(panel.Component) }));
  void home.preload().catch(() => undefined);
  await wait(LOAD_MS);
  up = true;
  await act(async () => view.querySelector("button")!.click());
  await wait(0);
  assert.equal(view.textContent, "panel");
});

it("loads again when a failed dialog is closed and reopened", async () => {
  const { Component, network } = page();
  const dialog = (open: boolean) => h(OverlayErrorBoundary, { open, onDismiss() {}, children: inSuspense(Component) });
  const view = await mount(dialog(true));
  await wait(LOAD_MS);
  await view.rerender(dialog(false));
  await wait(LOAD_MS);
  assert.equal(view.textContent, "");
  network.up = true;
  await view.rerender(dialog(true));
  await wait(0);
  assert.equal(view.textContent, "page");
});

it("loads again when the first opening closed before its load failed", async () => {
  const { Component, network } = page();
  const panel = (open: boolean) => h(SurfaceErrorBoundary, { children: open && inSuspense(Component) });
  const view = await mount(panel(true));
  await view.rerender(panel(false));
  await wait(LOAD_MS + 2_000);
  network.up = true;
  await view.rerender(panel(true));
  await wait(0);
  assert.equal(view.textContent, "page");
});

it("loads again when a panel that closed while loading is reopened right after the failure", async () => {
  const { Component, network } = page();
  const panel = (open: boolean) => open && h(SurfaceErrorBoundary, { children: inSuspense(Component) });
  const view = await mount(panel(true));
  await view.rerender(panel(false));
  await wait(LOAD_MS);
  assert.equal(network.requests, REQUESTS_PER_LOAD);
  network.up = true;
  await view.rerender(panel(true));
  await wait(0);
  assert.equal(view.textContent, "page");
});

it("stops when a panel reopened right after the failure keeps failing", async () => {
  const { Component, network } = page();
  const panel = (open: boolean) => open && h(SurfaceErrorBoundary, { children: inSuspense(Component) });
  const view = await mount(panel(true));
  await view.rerender(panel(false));
  await wait(LOAD_MS);
  await view.rerender(panel(true));
  await wait(LOAD_MS * 4);
  assert.equal(network.requests, REQUESTS_PER_LOAD * 2);
  assert.ok(view.querySelector('[role="alert"]'));
});

it("recovers from a short failure without showing an error", async () => {
  const { Component, network } = page();
  const view = await mount(h(SurfaceErrorBoundary, { children: inSuspense(Component) }));
  network.up = true;
  await wait(LOAD_MS);
  assert.equal(view.textContent, "page");
  assert.equal(network.requests, 2);
});

it("opens normally after an earlier preload failed", async () => {
  const { Component, preload, network } = page();
  const failed = assert.rejects(preload());
  await wait(LOAD_MS);
  await failed;
  network.up = true;
  const view = await mount(h(SurfaceErrorBoundary, { children: inSuspense(Component) }));
  await wait(0);
  assert.equal(view.textContent, "page");
});

it("shows a conversation card in its first render once cards were warmed up", async () => {
  const Card = lazyInlineCard(async () => ({ default: () => h("p", null, "card") }));
  assert.equal(renderToString(h(Card)).includes("card"), false);
  await preloadInlineCards();
  assert.match(renderToString(h(Card)), /card/);
});
