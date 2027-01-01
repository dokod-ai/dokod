import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import type { DesktopUpdate } from "./contract";

const esbuild = createRequire(new URL("../../../../../package.json", import.meta.url))("esbuild") as typeof import("esbuild");
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.{1,2}\//.test(specifier) && context.parentURL?.startsWith("file:")) {
      const base = new URL(specifier, context.parentURL).href;
      const url = [`${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`].find(file => existsSync(fileURLToPath(file)));
      if (url) return { url, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.startsWith("file:") || url.includes("/node_modules/") || !/\.(tsx?|css|svg)$/.test(url)) return nextLoad(url, context);
    if (/\.(css|svg)$/.test(url)) return { format: "module", source: "export default '';", shortCircuit: true };
    const { code } = esbuild.transformSync(readFileSync(fileURLToPath(url), "utf8"), {
      loader: url.endsWith(".tsx") ? "tsx" : "ts", jsx: "automatic", format: "esm",
      define: { "import.meta.env.DEV": "false", "import.meta.env.BASE_URL": '"/"' },
    });
    return { format: "module", source: code, shortCircuit: true };
  },
});

const { window } = new JSDOM("<!doctype html><body><main></main></body>", { url: "https://example.test/", pretendToBeVisual: true });
for (const key of ["window", "document", "navigator", "Node", "Element", "HTMLElement", "SVGElement", "Event", "CustomEvent",
  "HTMLInputElement", "HTMLTextAreaElement", "HTMLCanvasElement", "MutationObserver", "getComputedStyle", "localStorage", "sessionStorage", "requestAnimationFrame", "cancelAnimationFrame"])
  Object.defineProperty(globalThis, key, { configurable: true, value: Reflect.get(window, key) });
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { InstantiationContext, InstantiationService, ServiceRegistry } = await import("@dokod/infra/di");
const { setDokodLocale } = await import("../../i18n/index.tsx");
const { registerDesktopUpdate } = await import("./composition.ts");
const { DesktopUpgradeDialog } = await import("./upgradeDialog.tsx");
const { DesktopUpgradeBoundary } = await import("../../host/DesktopUpgradeBoundary.tsx");
await setDokodLocale("en");
after(() => { hooks.deregister(); window.close(); });

async function open(t: import("node:test").TestContext, updater?: object, page?: import("react").ReactElement) {
  Reflect.set(window, "dokodDesktop", { updater });
  const registry = new ServiceRegistry();
  registerDesktopUpdate(registry);
  const services = new InstantiationService(registry.makeCollection());
  const element = document.body.appendChild(Object.assign(document.createElement("div"), { id: "root" }));
  const root = createRoot(element);
  await act(async () => root.render(h(InstantiationContext, { instantiationService: services, children: page ?? h(DesktopUpgradeDialog) })));
  t.after(async () => { await act(async () => root.unmount()); services.dispose(); element.remove(); });
  const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
  return {
    element,
    dialog,
    button: () => dialog()!.querySelector("button"),
    installer: () => dialog()!.querySelector("a")?.href,
    status: () => dialog()!.querySelector("[role=status]")?.textContent ?? "",
    controls: () => dialog()!.querySelectorAll("button, a").length,
  };
}

const installer = "https://dokod.ai/download/mac";

test("a shell whose updater does not run still leads to the installer, and to nothing else", async t => {
  const page = await open(t);
  assert.equal(page.installer(), installer);
  assert.equal(page.controls(), 1);
});

test("the update dialog drives the shell's own updater from looking for a release to restarting", async t => {
  const calls: string[] = [];
  let publish: (state: DesktopUpdate) => void = () => {};
  const page = await open(t, {
    getState: async () => ({ status: "idle" }),
    onStateChange(listener: typeof publish) { publish = listener; return () => {}; },
    async check() { calls.push("check"); },
    async download() { calls.push("download"); },
    async restart() { calls.push("restart"); },
  });
  const show = (state: DesktopUpdate) => act(async () => publish(state));
  const press = () => act(async () => page.button()!.click());
  assert.deepEqual(calls, ["check"]);
  assert.equal(page.installer(), installer);

  await show({ status: "available", version: "2.0.0" });
  assert.equal(page.controls(), 1);
  await press();
  await show({ status: "downloading", version: "2.0.0", percent: 41.6 });
  assert.match(page.status(), /2\.0\.0.*41%/);
  assert.equal(page.controls(), 0);
  // A failed update offers both another try and the installer.
  await show({ status: "error", version: "2.0.0" });
  assert.equal(page.installer(), installer);
  await press();
  await show({ status: "ready", version: "2.0.0" });
  await press();
  assert.deepEqual(calls, ["check", "download", "download", "restart"]);
});

test("the dialog offers the installer only after the shell has answered that it has no release", async t => {
  const asked = Promise.withResolvers<void>();
  let publish: (state: DesktopUpdate) => void = () => {};
  const page = await open(t, {
    getState: async () => ({ status: "idle" }),
    onStateChange(listener: typeof publish) { publish = listener; return () => {}; },
    check: () => asked.promise,
    async download() {},
    async restart() {},
  });
  assert.ok(page.status());
  assert.equal(page.controls(), 0);
  await act(async () => asked.resolve());
  assert.equal(page.installer(), installer);
  // A release the shell finds later still replaces the installer.
  await act(async () => publish({ status: "available", version: "2.0.0" }));
  assert.equal(page.installer(), undefined);
  assert.equal(page.controls(), 1);
});

test("neither Escape, the scrim nor Tab gets past the update dialog", async t => {
  const page = await open(t);
  const key = (init: KeyboardEventInit) => act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  });
  const scrim = document.querySelector("[data-slot=dialog-overlay]")!;
  assert.ok(page.dialog()!.contains(document.activeElement));
  await key({ key: "Escape" });
  await act(async () => {
    scrim.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
    scrim.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  for (const shiftKey of [false, true]) {
    await key({ key: "Tab", shiftKey });
    assert.ok(page.dialog()!.contains(document.activeElement));
  }
  assert.equal(page.dialog()!.dataset.state, "open");
});

test("an outdated window keeps its page on screen as an inert copy, and gets the live one back", async t => {
  const { proxy } = await import("valtio/vanilla");
  const { useEffect } = await import("react");
  const { createMemoryRouter, RouterProvider } = await import("react-router");
  const store = proxy({ phase: "ready" });
  let running = 0, worked = 0;
  function Page() {
    useEffect(() => {
      const work = () => { worked++; };
      running++;
      window.addEventListener("keydown", work);
      return () => { running--; window.removeEventListener("keydown", work); };
    }, []);
    return h("section", { id: "page" },
      h("button", { onClick: () => { worked++; } }, "Send"),
      h("textarea", { defaultValue: "" }),
      h("iframe", { src: "about:blank#preview" }));
  }
  const router = createMemoryRouter([{
    element: h(DesktopUpgradeBoundary, { application: { store } as never }),
    children: [{ path: "*", element: h(Page) }],
  }]);
  const page = await open(t, undefined, h(RouterProvider, { router }));
  const section = () => page.element.querySelector<HTMLElement>("#page")!;
  const live = section();
  live.querySelector("textarea")!.value = "a draft";
  live.scrollTop = 40;
  assert.equal(page.dialog(), null);

  await act(async () => { store.phase = "upgrade-required"; });
  for (let i = 0; i < 50 && !page.dialog(); i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  assert.ok(page.dialog());
  assert.equal(running, 0);
  assert.notEqual(section(), live);
  assert.ok(section().closest("[inert]"));
  assert.equal(section().querySelector("textarea")!.value, "a draft");
  assert.equal(section().scrollTop, 40);
  assert.equal(section().querySelector("iframe")!.hasAttribute("src"), false);
  await act(async () => {
    section().querySelector("button")!.click();
    window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter" }));
  });
  assert.equal(worked, 0);

  await act(async () => { store.phase = "ready"; });
  assert.equal(page.dialog(), null);
  assert.equal(running, 1);
  await act(async () => section().querySelector("button")!.click());
  assert.equal(worked, 1);
});
