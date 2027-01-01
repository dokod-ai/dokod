import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { proxy } from "valtio/vanilla";
import type { DokodApplication } from "../../app/runtime";

const requireFromWeb = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.{1,2}\//.test(specifier) && context.parentURL?.startsWith("file:")) {
      const base = new URL(specifier, context.parentURL).href;
      for (const candidate of [`${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) return { url: candidate, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.startsWith("file:")) return nextLoad(url, context);
    const path = fileURLToPath(url);
    if (/\.(?:css|svg|webp)$/.test(path)) return { format: "module", source: "export default '';", shortCircuit: true };
    if (!/\.tsx?$/.test(path) || path.includes("/node_modules/")) return nextLoad(url, context);
    const { code } = esbuild.transformSync(readFileSync(path, "utf8"), {
      loader: path.endsWith(".tsx") ? "tsx" : "ts",
      jsx: "automatic",
      format: "esm",
      define: { "import.meta.env.DEV": "false", "import.meta.env.BASE_URL": '"/workbench/"' },
      sourcefile: path,
    });
    return { format: "module", source: code, shortCircuit: true };
  },
});

const { window } = new JSDOM("<!doctype html><body><main></main></body>", {
  url: "https://example.test/workbench/",
  pretendToBeVisual: true,
});
for (const key of [
  "window", "document", "navigator", "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement",
  "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "MutationObserver", "NodeFilter", "DocumentFragment",
  "getComputedStyle", "localStorage", "sessionStorage", "requestAnimationFrame", "cancelAnimationFrame",
] as const) {
  Object.defineProperty(globalThis, key, { configurable: true, value: Reflect.get(window, key) });
}
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

const config = document.createElement("script");
config.id = "dokod-web-config";
config.textContent = JSON.stringify({ accountAppId: "test-app" });
document.body.append(config);
(await import("../../shared/webConfig.ts")).readInlinedWebConfig();
const { SignInModal } = await import("./SignInModal.tsx");
const { AUTH_POPUP_STORAGE_KEY } = await import("./oauthPopupBridge.ts");

const root = createRoot(document.querySelector("main")!);
after(() => act(async () => root.unmount()));

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

test("closing the sign-in popup while the focus check is still in flight ends the waiting state", async (t) => {
  const accountChecks: Array<() => void> = [];
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL) => String(input).includes("login-methods")
    ? new Promise<Response>(() => {})
    : new Promise<Response>((_, reject) => accountChecks.push(() => reject(new TypeError("signed out")))));
  const popup = { closed: false, focus() {}, close() {} };
  let popupUrl = "";
  t.mock.method(window, "open", (url: string) => {
    popupUrl = url;
    return popup;
  });
  const application = {
    store: proxy({ loginUrl: "https://example.test/auth/login", signingIn: false, signingOut: false }),
  } as unknown as DokodApplication;

  await act(async () => root.render(h(SignInModal, { application, open: true, onOpenChange() {} })));
  const google = [...document.querySelectorAll<HTMLButtonElement>(".dokod-signin-oauth-btn")]
    .find((button) => button.textContent?.includes("Google"))!;
  await act(async () => google.click());
  const sessionId = new URL(popupUrl).searchParams.get("session");
  await act(async () => {
    window.dispatchEvent(new window.StorageEvent("storage", {
      key: AUTH_POPUP_STORAGE_KEY,
      newValue: JSON.stringify({ type: "opened", sessionId }),
    }));
    window.dispatchEvent(new window.Event("focus"));
  });
  assert.ok(document.querySelector(".dokod-signin-popup-hint"));

  popup.closed = true;
  await wait(700);
  await act(async () => accountChecks.shift()!());
  await wait(700);
  await act(async () => accountChecks.shift()?.());

  assert.equal(document.querySelector(".dokod-signin-popup-hint")?.textContent ?? null, null);
  assert.equal(google.disabled, false);
});
