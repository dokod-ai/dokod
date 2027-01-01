import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";
import { JSDOM } from "jsdom";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.{1,2}\//.test(specifier) && context.parentURL?.startsWith("file:")) {
      for (const extension of [".tsx", ".ts"]) {
        const url = new URL(specifier + extension, context.parentURL);
        if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.endsWith(".tsx")) return nextLoad(url, context);
    const source = readFileSync(fileURLToPath(url), "utf8");
    return {
      format: "module",
      shortCircuit: true,
      source: transformSync(source, { loader: "tsx", jsx: "automatic" }).code,
    };
  },
});

const { window } = new JSDOM("");
Object.assign(globalThis, {
  window,
  document: window.document,
  /** Answers after React suspends on the highlight and before it retries. */
  Worker: class {
    private answer: (event: { data: unknown }) => void = () => {};
    addEventListener(type: string, listener: (event: { data: unknown }) => void) {
      if (type === "message") this.answer = listener;
    }
    postMessage({ id, code }: { id: number; code: string }) {
      const lines = code
        .split("\n")
        .map((content) => [{ content, light: "#111111", dark: "#eeeeee" }]);
      queueMicrotask(() => this.answer({ data: { id, lines } }));
    }
  },
});

const { createElement, startTransition } = await import("react");
const { flushSync } = await import("react-dom");
const { createRoot } = await import("react-dom/client");
const { HighlightedCode } = await import("@dokod/ui-system/components/highlighted-code");

test("a highlight that lands while its first render is suspended does not break the replay", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const recovered: unknown[] = [];
  const container = window.document.createElement("div");
  const root = createRoot(container, {
    onRecoverableError: (error) => recovered.push((error as Error).cause ?? error),
  });
  t.after(() => root.unmount());
  const code = "const answer = 42;";
  startTransition(() =>
    root.render(createElement(HighlightedCode, { className: "language-ts" }, code)),
  );
  await t.waitFor(
    () => assert.equal(container.querySelector(".dokod-code__line")?.textContent, code),
    { timeout: 5_000 },
  );
  assert.deepEqual(recovered, []);
  assert.deepEqual(logged.mock.calls.map((call) => call.arguments), []);

  // Already cached: coloured in the very first commit.
  const cached = window.document.createElement("div");
  const cachedRoot = createRoot(cached);
  t.after(() => cachedRoot.unmount());
  flushSync(() =>
    cachedRoot.render(createElement(HighlightedCode, { className: "language-ts" }, code)),
  );
  assert.equal(cached.querySelector(".dokod-code__line")?.textContent, code);
});
