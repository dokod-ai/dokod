import "../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL = "data:text/javascript,export function t(key){return key;}";
const DOCUMENT_THEME_STUB_URL =
  "data:text/javascript,export function isDocumentDarkTheme(){return false;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "../i18n" || specifier.endsWith("/i18n")) {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/document-theme") {
      return { url: DOCUMENT_THEME_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    // Node cannot strip the parameter properties in this package.
    if (!url.includes("/html-preview/src/")) return loaded;
    return { format: "module", source: stripTypeScriptTypes(String(loaded.source), { mode: "transform" }) };
  },
});

const {
  holdLocalFileContent,
  releaseLocalFileContent,
} = await import("./fileContentPreloadCache.ts");
const {
  HtmlPreviewError,
  MAX_HTML_PREVIEW_BYTES,
  prepareStandaloneHtmlPreview,
  resolveHtmlPreviewEndpoint,
  validateHtmlPreviewTarget,
} = await import("./htmlPreview.ts");
const { workbenchBase } = await import("./workbenchBase.ts");
const localBootstrapEndpoint = (origin: string) => `${origin}${workbenchBase}file-preview.html`;

const originalWindow = globalThis.window;

function stubWindowOrigin(href: string): void {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: { location: new URL(href) },
  });
}

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      writable: true,
      value: originalWindow,
    });
  }
});

describe("validateHtmlPreviewTarget", () => {
  it("allows local blob: URLs when using the sandboxed file-preview.html bootstrap", async () => {
    stubWindowOrigin("https://app.dokod.ai/tasks/123");
    const endpoint = await resolveHtmlPreviewEndpoint(
      new AbortController().signal,
      async () => new Response(JSON.stringify({ publicOrigin: "https://app.dokod.ai" })),
    );
    assert.equal(endpoint, localBootstrapEndpoint("https://app.dokod.ai"));
    assert.doesNotThrow(() =>
      validateHtmlPreviewTarget(
        endpoint,
        "blob:https://app.dokod.ai/11111111-1111-4111-8111-111111111111",
        228_329,
      ),
    );
  });

  it("still enforces the 64 MiB size budget on local blob: URLs", () => {
    stubWindowOrigin("https://app.dokod.ai/");
    assert.throws(
      () =>
        validateHtmlPreviewTarget(
          localBootstrapEndpoint("https://app.dokod.ai"),
          "blob:https://app.dokod.ai/11111111-1111-4111-8111-111111111111",
          MAX_HTML_PREVIEW_BYTES + 1,
        ),
      (error: unknown) =>
        error instanceof HtmlPreviewError &&
        error.code === "HTML_PREVIEW_BUDGET_EXCEEDED" &&
        error.message === "common.htmlPreviewErrors.sizeExceeded",
    );
  });

  it("still rejects same-origin https: and http: sources with file-preview.html", () => {
    stubWindowOrigin("https://app.dokod.ai/");
    assert.throws(
      () =>
        validateHtmlPreviewTarget(
          localBootstrapEndpoint("https://app.dokod.ai"),
          "https://app.dokod.ai/v1/attachments/raw.html",
        ),
      (error: unknown) =>
        error instanceof HtmlPreviewError &&
        error.code === "HTML_PREVIEW_UNAVAILABLE" &&
        error.message === "common.htmlPreviewErrors.sameOrigin",
    );

    stubWindowOrigin("http://localhost:5173/");
    assert.throws(
      () =>
        validateHtmlPreviewTarget(
          localBootstrapEndpoint("http://localhost:5173"),
          "http://localhost:5173/api/doc.html",
        ),
      (error: unknown) =>
        error instanceof HtmlPreviewError &&
        error.code === "HTML_PREVIEW_UNAVAILABLE" &&
        error.message === "common.htmlPreviewErrors.sameOrigin",
    );
  });

  it("rejects same-origin blob: URLs when the endpoint is not the exact file-preview.html bootstrap", () => {
    stubWindowOrigin("https://app.dokod.ai/");
    const bootstrap = localBootstrapEndpoint("https://app.dokod.ai");
    for (const endpoint of [
      "https://app.dokod.ai/other.html",
      `${bootstrap}?x=1`,
      `${bootstrap}#frag`,
    ]) {
      assert.throws(
        () =>
          validateHtmlPreviewTarget(
            endpoint,
            "blob:https://app.dokod.ai/11111111-1111-4111-8111-111111111111",
          ),
        (error: unknown) =>
          error instanceof HtmlPreviewError &&
          error.code === "HTML_PREVIEW_UNAVAILABLE" &&
          error.message === "common.htmlPreviewErrors.sameOrigin",
        endpoint,
      );
    }
  });

  it("still rejects same-origin storage when using an independent filePreviewOrigin", () => {
    stubWindowOrigin("https://app.dokod.ai/");
    assert.throws(
      () =>
        validateHtmlPreviewTarget(
          "https://preview.example.com/file-previews/html",
          "https://preview.example.com/objects/report.html",
        ),
      (error: unknown) =>
        error instanceof HtmlPreviewError &&
        error.code === "HTML_PREVIEW_UNAVAILABLE" &&
        error.message === "common.htmlPreviewErrors.sameOrigin",
    );
  });

  it("allows held Mac local file content regardless of endpoint origin while still enforcing the 64 MiB budget", () => {
    stubWindowOrigin("https://app.dokod.ai/");
    const localUrl = "blob:https://app.dokod.ai/22222222-2222-4222-8222-222222222222";
    holdLocalFileContent(localUrl, new Uint8Array([60, 104, 49, 62]));
    try {
      assert.doesNotThrow(() =>
        validateHtmlPreviewTarget("https://app.dokod.ai/other-endpoint", localUrl, 128),
      );
      assert.throws(
        () =>
          validateHtmlPreviewTarget(
            "https://app.dokod.ai/other-endpoint",
            localUrl,
            MAX_HTML_PREVIEW_BYTES + 1,
          ),
        (error: unknown) =>
          error instanceof HtmlPreviewError &&
          error.code === "HTML_PREVIEW_BUDGET_EXCEEDED" &&
          error.message === "common.htmlPreviewErrors.sizeExceeded",
      );
    } finally {
      releaseLocalFileContent(localUrl);
    }
  });

  it("allows cross-origin storage URLs for both local bootstrap and independent preview origins", () => {
    stubWindowOrigin("https://app.dokod.ai/");
    assert.doesNotThrow(() =>
      validateHtmlPreviewTarget(
        localBootstrapEndpoint("https://app.dokod.ai"),
        "https://storage.googleapis.com/example-bucket/report.html?X-Goog-Signature=abc",
      ),
    );
    assert.doesNotThrow(() =>
      validateHtmlPreviewTarget(
        "https://preview.example.com/file-previews/html",
        "https://storage.googleapis.com/example-bucket/report.html",
      ),
    );
  });
});

describe("prepareStandaloneHtmlPreview", () => {
  it("says in the user's language that a page loads too many files", async () => {
    const imports = Array.from({ length: 300 }, (_, index) => `@import "./${index}.css";`).join("\n");
    await assert.rejects(
      prepareStandaloneHtmlPreview(`<style>${imports}</style>`, "preview", new AbortController().signal),
      { code: "HTML_PREVIEW_BUDGET_EXCEEDED", message: "common.htmlPreviewErrors.budgetExceeded" },
    );
  });
});
