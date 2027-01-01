import "../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import type { ReactNode } from "react";
import type { HistoricalAttachmentService } from "../../modules/agent/contract";
import type { MarkdownRunOutputs } from "./ChatMarkdown";
import type { DokodTranscriptMessage } from "./conversation";

const requireFromWeb = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const SVG_DATA_URL_STUB = 'export default "data:image/svg+xml,<svg/>";';
const CSS_STUB = "export {};";

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("?url") || specifier.endsWith(".svg")) {
      return { url: `data:text/javascript,${encodeURIComponent(SVG_DATA_URL_STUB)}`, shortCircuit: true };
    }
    if (specifier.endsWith(".css")) {
      return { url: `data:text/javascript,${encodeURIComponent(CSS_STUB)}`, shortCircuit: true };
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
    if (
      url.startsWith("file:") &&
      (url.endsWith(".tsx") || url.endsWith("/voiceInputEngine.ts")) &&
      !url.includes("/node_modules/")
    ) {
      const { code } = esbuild.transformSync(readFileSync(new URL(url), "utf8"), {
        loader: url.endsWith(".tsx") ? "tsx" : "ts",
        define: { "import.meta.glob": "Object", "import.meta.env.BASE_URL": '"/workbench/"' },
        jsx: "automatic",
        format: "esm",
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { window } = new JSDOM("<!doctype html><body><main></main></body>", {
  url: "https://example.test/workbench/",
  pretendToBeVisual: true,
});
for (const key of [
  "window",
  "document",
  "navigator",
  "Node",
  "Element",
  "HTMLElement",
  "HTMLButtonElement",
  "HTMLImageElement",
  "HTMLInputElement",
  "SVGElement",
  "CustomEvent",
  "MutationObserver",
  "NodeFilter",
  "getComputedStyle",
  "localStorage",
  "requestAnimationFrame",
  "cancelAnimationFrame",
]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: Reflect.get(window, key) });
}
// The last-screen cache opens its cross-tab BroadcastChannel on import. jsdom pages have
// none; Node's would stay referenced and keep this test process from exiting.
Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, value: undefined });
window.matchMedia = () =>
  ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }) as unknown as MediaQueryList;
class ImmediateIntersectionObserver {
  private readonly callback: IntersectionObserverCallback;
  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
  }
  observe(target: Element) {
    this.callback(
      [{ isIntersecting: true, target } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
  unobserve() {}
  disconnect() {}
}
Object.defineProperty(globalThis, "IntersectionObserver", {
  configurable: true,
  value: ImmediateIntersectionObserver,
});
Object.defineProperty(globalThis, "ResizeObserver", {
  configurable: true,
  value: class {
    observe() {}
    disconnect() {}
  },
});
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TooltipProvider } = await import("@dokod/ui-system/components/tooltip");
const { DokodServerError } = await import("@dokod/sdk");
const { InstantiationContext, InstantiationService, ServiceRegistry } = await import("@dokod/infra/di");
const { proxy } = await import("valtio");
const { IDriveItemViewer, IDriveSaves } = await import("../../modules/drive/contract");
const { ArtifactCardFooter } = await import("../../modules/agent/presentation/RunDeliverableCards");
const { ChatExpansionContext } = await import("./expansionState");
const { ToolResult } = await import("./ToolResult");
const { setDokodLocale } = await import("../../i18n/index.tsx");
const { isInlineVisualMediaKind, isKnownNonMediaMarkdownTarget, resolveMarkdownMediaKind } =
  await import("./markdownPlugins.ts");
const {
  AgentMarkdownArtifactCardContext,
  AgentMarkdownArtifactContext,
  AgentMarkdownArtifactFooterContext,
  AgentMarkdownMediaPreviewContext,
  AgentMarkdownStaticPreviewContext,
  AgentMarkdownWorkspaceFileContext,
  AgentMessageMarkdown,
} = await import("./ChatMarkdown.tsx");

await setDokodLocale("zh-CN");

describe("markdownPlugins media classification", () => {
  it("aligns image extensions with backend capture.ContentType and respects explicit non-media MIME", () => {
    assert.equal(resolveMarkdownMediaKind("shot.png"), "image");
    assert.equal(resolveMarkdownMediaKind("shot.webp"), "image");
    assert.equal(resolveMarkdownMediaKind("vector.svg"), "image");
    assert.equal(resolveMarkdownMediaKind("audit.md"), null);
    assert.equal(resolveMarkdownMediaKind("photo.avif"), null);
    assert.equal(resolveMarkdownMediaKind("photo.heic"), null);
    assert.equal(resolveMarkdownMediaKind("photo.heif"), null);

    // Explicit non-media MIME overrides filename extension.
    assert.equal(resolveMarkdownMediaKind("photo.png", "application/octet-stream"), null);
    assert.equal(resolveMarkdownMediaKind("photo.png", "text/markdown"), null);
    assert.equal(resolveMarkdownMediaKind("photo.avif", "image/avif"), "image");
  });

  it("identifies known non-media targets without misclassifying version numbers in alt text", () => {
    assert.equal(isKnownNonMediaMarkdownTarget("audit.md", "text/markdown"), true);
    assert.equal(isKnownNonMediaMarkdownTarget("audit.md", "application/octet-stream"), true);
    assert.equal(isKnownNonMediaMarkdownTarget("audit.md"), true);
    assert.equal(isKnownNonMediaMarkdownTarget("photo.avif"), true);
    assert.equal(isKnownNonMediaMarkdownTarget("photo.png", "application/octet-stream"), true);

    assert.equal(isKnownNonMediaMarkdownTarget("shot.png", "image/png"), false);
    assert.equal(isKnownNonMediaMarkdownTarget("shot.png"), false);
    assert.equal(isKnownNonMediaMarkdownTarget("架构截图"), false);
    assert.equal(isKnownNonMediaMarkdownTarget("Codex 6.3"), false);
    assert.equal(isKnownNonMediaMarkdownTarget("3. Codex 6.3 补充"), false);
    assert.equal(isKnownNonMediaMarkdownTarget("Screenshot of dokod.com"), false);
    assert.equal(isKnownNonMediaMarkdownTarget("Next.js"), false);
    assert.equal(isKnownNonMediaMarkdownTarget("Build v2.0rc1"), false);
    assert.equal(isKnownNonMediaMarkdownTarget("Fig 1.a"), false);
  });

});

describe("AgentMessageMarkdown artifact gallery, fallback, and error state", () => {
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    const main = document.querySelector("main")!;
    main.innerHTML = "";
    root = createRoot(main);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
  });

  after(() => {
    hooks.deregister();
    window.close();
  });

  async function flushMicrotasks(turns = 4) {
    for (let i = 0; i < turns; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  for (const src of ["https://example.test/direct.png", "mention://artifact/ref?scopeId=dokod", "file:///workspace/ref.png"]) {
    it(`keeps the same responsive image box through static, loading and decoded states for ${src}`, async () => {
      const { PreviewImagesContext } = await import("./previewImages.ts");
      const { ChatMessageScopeContext } = await import("./expansionState.ts");
      const { AgentMarkdownStaticPreviewContext } = await import("./ChatMarkdown.tsx");
      const image = { src, width: 1200, height: 600, sizeBytes: 3072 };
      const preview = { messages: [{ id: "m", runId: "r", images: [image] }] };
      const reports: unknown[][] = [];
      const files = {
        scopeId: "dokod",
        runOutputs: {
          file: () => published,
          status: () => "published",
          answered: () => true,
          subscribe: () => () => {},
        },
        async resolveContent() {
          return { url: "https://cdn.example/" + encodeURIComponent(src), fileName: "ref.png", mimeType: "image/png", sizeBytes: "3072" };
        },
      };
      const published = { attachmentId: "ref-file", name: "ref.png", mimeType: "image/png" };
      const render = async (isStatic: boolean) => {
        await act(async () => root.render(
          h(AgentMarkdownStaticPreviewContext.Provider, { value: isStatic },
            h(PreviewImagesContext.Provider, { value: { read: () => preview, record: (...args) => reports.push(args) } },
              h(ChatMessageScopeContext.Provider, { value: "m" },
                h(AgentMarkdownWorkspaceFileContext.Provider, { value: { threadId: "t", runId: "r" } },
                  h(AgentMarkdownArtifactContext.Provider, { value: files },
                    h(AgentMessageMarkdown, { content: `![ref.png](${src})` }))))))));
        await flushMicrotasks();
      };
      const box = () => document.querySelector<HTMLElement>(".chat-media-loading, .chat-image-thumb, .chat-image-card")!;
      await render(true);
      assert.equal(document.querySelector("img"), null);
      assert.equal(reports.length, 0);
      const style = box().style.cssText;
      assert.equal(box().style.aspectRatio, "1200 / 600");
      assert.equal(box().style.maxWidth, "100%");
      assert.doesNotMatch(box().textContent ?? "", /KB/);
      await render(false);
      assert.equal(box().style.cssText, style);
      const img = document.querySelector("img")!;
      Object.defineProperties(img, { naturalWidth: { value: 1200 }, naturalHeight: { value: 600 } });
      await act(async () => img.dispatchEvent(new window.Event("load")));
      assert.ok(document.querySelector('.chat-image-card, .chat-image-thumb[data-loaded="true"]'));
      assert.equal(box().style.cssText, style);
      assert.ok(reports.some(([snapshot, id, run, ref, metrics]) =>
        snapshot === preview && id === "m" && run === "r" && ref === src && metrics.width === 1200 && metrics.height === 600));
    });
  }

  it("reports natural dimensions for a cold direct image without cached measurements", async () => {
    const { PreviewImagesContext } = await import("./previewImages.ts");
    const { ChatMessageScopeContext } = await import("./expansionState.ts");
    const src = "https://example.test/uncached.png";
    const preview = { messages: [{ id: "m", runId: "" }] };
    const measurements: unknown[] = [];
    const value = { read: () => preview, record: (...args: unknown[]) => measurements.push(args) };
    await act(async () => root.render(
      h(PreviewImagesContext.Provider, { value },
        h(ChatMessageScopeContext.Provider, { value: "m" },
          h(AgentMessageMarkdown, { content: `![](${src})` })))));
    assert.equal(measurements.length, 0);
    const img = document.querySelector("img")!;
    Object.defineProperties(img, { naturalWidth: { value: 300 }, naturalHeight: { value: 1400 } });
    await act(async () => { img.dispatchEvent(new window.Event("load")); });
    assert.deepEqual(measurements, [[preview, "m", "", src, { width: 300, height: 1400, sizeBytes: undefined }]]);
  });

  it("excludes non-image mention://artifact items from the gallery and routes them straight to document chips", async () => {
    const resolvedIds: string[] = [];
    const opened: Array<{ artifactId: string; fileName: string; mimeType?: string }> = [];
    const files = {
      scopeId: "dokod",
      async open(a: { artifactId: string; fileName: string; mimeType?: string }) {
        opened.push({ artifactId: a.artifactId, fileName: a.fileName, mimeType: a.mimeType });
      },
      async resolveContent(a: { artifactId: string }) {
        resolvedIds.push(a.artifactId);
        return {
          url: `https://cdn.example/${a.artifactId}`,
          fileName: "shot.png",
          mimeType: "image/png",
        };
      },
    };

    const markdown = [
      "![shot.png](mention://artifact/img-1?scopeId=dokod&mimeType=image%2Fpng)",
      "![audit.md](mention://artifact/doc-md?scopeId=dokod&mimeType=application%2Foctet-stream)",
      "![notes.md](mention://artifact/doc-no-mime?scopeId=dokod)",
      "![](mention://artifact/doc-empty-alt?scopeId=dokod&mimeType=text%2Fmarkdown)",
    ].join("\n");

    await act(async () => {
      root.render(
        h(
          TooltipProvider,
          null,
          h(
            AgentMarkdownArtifactContext.Provider,
            { value: files },
            h(AgentMessageMarkdown, { content: markdown }),
          ),
        ),
      );
    });
    await flushMicrotasks();

    assert.equal(document.querySelector(".chat-image-gallery"), null);
    assert.equal(document.querySelector(".chat-media-error"), null);
    assert.deepEqual(resolvedIds, ["img-1"]);

    const chips = Array.from(document.querySelectorAll<HTMLButtonElement>(".chat-artifact-chip"));
    assert.deepEqual(
      chips.map((el) => el.textContent?.trim()),
      ["audit.md", "notes.md", "doc-empty-alt"],
    );

    await act(async () => chips[0]!.click());
    assert.deepEqual(opened, [
      { artifactId: "doc-md", fileName: "audit.md", mimeType: "application/octet-stream" },
    ]);
  });

  it("copies a whole table as tab-separated rows and reports a refused clipboard", async () => {
    const content = "| 页面 | 说明 |\n| --- | --- |\n| **首页** | [下载](https://a.example) `v  2` |\n| a \\| b |  |";
    const written: string[] = [];
    let refuse = false;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      async writeText(text: string) {
        if (refuse) throw new Error("denied");
        written.push(text);
      },
    } });
    await act(async () => root.render(h(AgentMessageMarkdown, { content })));
    const button = document.querySelector<HTMLButtonElement>('[data-testid="markdown-table-copy"]')!;
    assert.equal(button.textContent, "复制表格");
    await act(async () => button.click());
    assert.deepEqual(written, ["页面\t说明\n首页\t下载 v  2\na | b\t"]);
    assert.equal(button.textContent, "已复制 3 行 × 2 列");
    refuse = true;
    await act(async () => button.click());
    assert.equal(button.textContent, "复制表格");
    assert.equal(written.length, 1);
  });

  it("reports previously decoded dimensions when an artifact URL resolves after mount", async () => {
    const { PreviewImagesContext } = await import("./previewImages.ts");
    const { ChatMessageScopeContext } = await import("./expansionState.ts");
    const { markImageDecoded } = await import("./imagePreloadCache.ts");
    const url = "https://cdn.example/already-decoded.png";
    markImageDecoded(url, { width: 900, height: 300 });
    const src = "mention://artifact/decoded?scopeId=dokod";
    const preview = { messages: [{ id: "m", runId: "" }] };
    const reports: unknown[][] = [];
    const files = {
      scopeId: "dokod",
      async resolveContent() {
        return { url, fileName: "decoded.png", mimeType: "image/png", sizeBytes: "1024" };
      },
    };
    await act(async () => root.render(
      h(PreviewImagesContext.Provider, { value: { read: () => preview, record: (...args) => reports.push(args) } },
        h(ChatMessageScopeContext.Provider, { value: "m" },
          h(AgentMarkdownArtifactContext.Provider, { value: files },
            h(AgentMessageMarkdown, { content: `![decoded.png](${src})` }))))));
    await flushMicrotasks();
    assert.deepEqual(reports, [[preview, "m", "", src, { width: 900, height: 300, sizeBytes: 1024 }]]);
  });

  it("pre-routes ![audit.md](file:///workspace/audit.md) to a document chip instead of media error when published or unavailable", async () => {
    const resolvedIds: string[] = [];
    const publishedMdFile = {
      attachmentId: "att-pub-md",
      name: "published.md",
      mimeType: "application/octet-stream",
    };
    const runOutputs = {
      file(_threadId: string, _runId: string, path: string) {
        return path === "/workspace/published.md" ? publishedMdFile : null;
      },
      status(_threadId: string, _runId: string, path: string) {
        return path === "/workspace/published.md" ? ("published" as const) : ("unavailable" as const);
      },
      answered() {
        return true;
      },
      subscribe() {
        return () => {};
      },
      watch() {
        return () => {};
      },
      retry() {},
      async resolve() {
        return { status: "unavailable" as const };
      },
    };
    const files = {
      scopeId: "dokod",
      async open() {},
      async resolveContent(a: { artifactId: string }) {
        resolvedIds.push(a.artifactId);
        return { url: "https://cdn.example/x", fileName: "x", mimeType: "application/octet-stream" };
      },
      runOutputs,
    };

    const markdown = [
      "![/workspace/published.md](file:///workspace/published.md)",
      "",
      "![missing.md](file:///workspace/missing.md)",
    ].join("\n");

    await act(async () => {
      root.render(
        h(
          TooltipProvider,
          null,
          h(
            AgentMarkdownWorkspaceFileContext.Provider,
            { value: { threadId: "thread-1", runId: "run-1" } },
            h(
              AgentMarkdownArtifactContext.Provider,
              { value: files },
              h(AgentMessageMarkdown, { content: markdown }),
            ),
          ),
        ),
      );
    });
    await flushMicrotasks();

    assert.equal(document.querySelector(".chat-media-error"), null);
    assert.equal(document.querySelector(".chat-image-gallery"), null);
    assert.deepEqual(resolvedIds, []);
    const chipNames = Array.from(document.querySelectorAll(".chat-artifact-chip")).map((el) =>
      el.textContent?.trim(),
    );
    assert.ok(chipNames.includes("published.md"), `expected published.md chip, got ${JSON.stringify(chipNames)}`);
    assert.ok(
      document.body.textContent?.includes("missing.md"),
      "unpublished markdown cited with ![] should still render its filename as a file mention",
    );
  });

  it("downgrades opaque ArtifactMedia to a clickable document chip when backend resolves non-image MIME", async () => {
    const opened: Array<{ artifactId: string; fileName: string; mimeType?: string }> = [];
    const files = {
      scopeId: "dokod",
      async open(a: { artifactId: string; fileName: string; mimeType?: string }) {
        opened.push({ artifactId: a.artifactId, fileName: a.fileName, mimeType: a.mimeType });
      },
      async resolveContent() {
        return {
          url: "https://cdn.example/photo.avif",
          fileName: "photo.avif",
          mimeType: "application/octet-stream",
        };
      },
    };

    // No mimeType in URL and no extension in alt -> goes through ArtifactMedia first,
    // then must downgrade once backend returns application/octet-stream.
    const markdown = "![原始交付文件](mention://artifact/opaque-1?scopeId=dokod)";

    await act(async () => {
      root.render(
        h(
          TooltipProvider,
          null,
          h(
            AgentMarkdownArtifactContext.Provider,
            { value: files },
            h(AgentMessageMarkdown, { content: markdown }),
          ),
        ),
      );
    });
    await flushMicrotasks();

    assert.equal(document.querySelector("img.chat-markdown-img"), null);
    assert.equal(document.querySelector(".chat-image-card"), null);
    assert.equal(document.querySelector(".chat-media-error"), null);

    const chip = document.querySelector<HTMLButtonElement>(".chat-artifact-chip");
    assert.ok(chip, "expected downgraded ArtifactLinkCard chip");
    assert.equal(chip.textContent?.trim(), "photo.avif");

    await act(async () => chip.click());
    assert.deepEqual(opened, [
      { artifactId: "opaque-1", fileName: "photo.avif", mimeType: "application/octet-stream" },
    ]);
  });

  function footerHarness(preparedIds: string[] = []) {
    const registry = new ServiceRegistry();
    registry.registerInstance(IDriveSaves, { store: proxy({}) } as never);
    registry.registerInstance(IDriveItemViewer, {
      store: proxy({ attachmentSaves: {} }),
    } as never);
    const scope = new InstantiationService().createChild(registry.makeCollection());
    const attachments = {
      store: proxy({ items: {} }),
      prepare: async (id: string) => { preparedIds.push(id); },
    } as unknown as HistoricalAttachmentService;

    return {
      attachments,
      render: (children: ReactNode) => h(InstantiationContext, { instantiationService: scope },
        h(TooltipProvider, null,
          h(AgentMarkdownArtifactFooterContext.Provider, {
            value: ({ fileName, ...props }) => h(ArtifactCardFooter, {
              ...props, name: fileName, attachments, canCite: true, onCite: props.artifactId ? () => {} : undefined,
            }),
          }, children),
        ),
      ),
    };
  }

  for (const outcome of ["same URL", "original decodes", "original fails", "original cannot decode", "cached original fails", "preview is cold", "original fails before a cold preview", "original and preview fail"] as const) {
    it(`opens the lightbox without a gap when the ${outcome}`, async () => {
      const { DriveItemViewerDialog } = await import("../../modules/drive/presentation/DriveItemViewerDialog");
      const { markImageDecoded } = await import("./imagePreloadCache");
      const original = `https://objects.example/${encodeURIComponent(outcome)}-original.jpg`;
      const thumbnail = outcome === "same URL" ? original : `https://media.example/${encodeURIComponent(outcome)}.webp`;
      const cold = outcome === "preview is cold" || outcome === "original fails before a cold preview" || outcome === "original and preview fail";
      if (!cold) markImageDecoded(thumbnail, { width: 1040, height: 488 });
      if (outcome === "cached original fails") markImageDecoded(original, { width: 2080, height: 976 });

      const store = proxy({
        open: true, loading: false, galleryIndex: -1, galleryTotal: 0, attachmentSaves: {}, downloadingIds: {},
        attachment: {
          key: "modal", attachmentId: "modal", name: "modal.jpg", mimeType: "image/jpeg",
          url: original, thumbnailUrl: thumbnail, error: "",
        },
      });
      const registry = new ServiceRegistry();
      registry.registerInstance(IDriveSaves, { store: proxy({}) } as never);
      registry.registerInstance(IDriveItemViewer, {
        store,
        reportAttachmentPreview(_key: string, status: { error?: Error }) {
          if (status.error) store.attachment.error = status.error.message;
        },
      } as never);
      const scope = new InstantiationService().createChild(registry.makeCollection());
      const backdrop = () => document.querySelector<HTMLImageElement>(".drive-lightbox-image-host img[alt='']");
      try {
        await act(async () => root.render(
          h(InstantiationContext, { instantiationService: scope },
            h(TooltipProvider, null, h(DriveItemViewerDialog)),
          ),
        ));
        const img = document.querySelector<HTMLImageElement>(".drive-lightbox-image-host .file-image-preview img");
        assert.equal(img?.src, original);
        if (outcome === "same URL") {
          assert.equal(backdrop(), null);
          assert.equal(document.querySelectorAll(".drive-lightbox-image-host img").length, 1);
        } else {
          assert.equal(backdrop()?.src, outcome === "cached original fails" ? undefined : thumbnail);
          if (outcome === "original cannot decode") {
            img!.decode = () => Promise.reject(new Error("decode failed"));
            await act(async () => img!.dispatchEvent(new window.Event("load")));
            assert.equal(backdrop()?.src, thumbnail);
            assert.equal(store.attachment.error, "");
          } else if (outcome === "original and preview fail") {
            await act(async () => img!.dispatchEvent(new window.Event("error")));
            assert.equal(store.attachment.error, "");
            await act(async () => backdrop()!.dispatchEvent(new window.Event("error")));
            assert.notEqual(store.attachment.error, "");
          } else if (outcome === "original fails" || outcome === "cached original fails" || outcome === "original fails before a cold preview") {
            await act(async () => img!.dispatchEvent(new window.Event("error")));
            assert.equal(backdrop()?.src, thumbnail);
            assert.equal(store.attachment.error, "");
          } else {
            let finishDecode: () => void = () => {};
            img!.decode = () => new Promise<void>((resolve) => { finishDecode = resolve; });
            await act(async () => img!.dispatchEvent(new window.Event("load")));
            assert.equal(backdrop()?.src, thumbnail);
            await act(async () => finishDecode());
            assert.equal(backdrop(), null);
            assert.equal(img?.src, original);
          }
        }
      } finally {
        await act(async () => root.render(null));
        scope.dispose();
      }
    });
  }

  function withWorkspaceOutputs(
    content: string,
    runOutputs: MarkdownRunOutputs,
  ) {
    return h(AgentMarkdownArtifactContext.Provider, {
      value: { scopeId: "dokod", open: async () => {}, download: () => {}, runOutputs },
    }, h(AgentMarkdownWorkspaceFileContext.Provider, { value: { threadId: "t", runId: "r" } },
      h(AgentMessageMarkdown, { content }),
    ));
  }

  function pendingOutputs(
    status: Exclude<ReturnType<MarkdownRunOutputs["status"]>, "published">,
    resolve: MarkdownRunOutputs["resolve"],
  ): MarkdownRunOutputs {
    return {
      file: () => null,
      status: () => status,
      answered: () => true,
      subscribe: () => () => {},
      watch: () => () => {},
      retry: () => {},
      resolve,
    };
  }

  it("switches an inline file chip from retryable failure to publishing while retry is in flight", async () => {
    const resolution = Promise.withResolvers<{ status: "failed" }>();
    const refreshes: boolean[] = [];
    const outputs = pendingOutputs("failed", (_thread, _run, _path, _signal, options) => {
      refreshes.push(Boolean(options?.forceRefresh));
      return resolution.promise;
    });

    await act(async () => root.render(h(TooltipProvider, null,
      withWorkspaceOutputs("See [report.pdf](file:///report.pdf) for details.", outputs),
    )));
    const chip = document.querySelector<HTMLButtonElement>(".chat-artifact-chip");
    const status = () => chip?.parentElement?.querySelector('[role="status"]')?.textContent;
    assert.ok(chip && !chip.disabled);
    assert.match(status() ?? "", /获取产物发布状态失败/);
    await act(async () => chip.click());
    assert.equal(chip.disabled, true);
    assert.equal(status(), "发布中…");
    assert.deepEqual(refreshes, [true]);
    await act(async () => resolution.resolve({ status: "failed" }));
    assert.equal(chip.disabled, false);
    assert.match(status() ?? "", /获取产物发布状态失败/);
  });

  it("shows filename, open-in-side-panel action, and retry button when ArtifactMedia fails to load", async () => {
    let attempts = 0;
    const opened: Array<{ artifactId: string; fileName: string; mimeType?: string }> = [];
    const files = {
      scopeId: "dokod",
      async open(a: { artifactId: string; fileName: string; mimeType?: string }) {
        opened.push({ artifactId: a.artifactId, fileName: a.fileName, mimeType: a.mimeType });
      },
      async resolveContent() {
        attempts += 1;
        throw new DokodServerError("attachment not found", 200, "NOT_FOUND");
      },
    };

    const markdown = "![diagram.png](mention://artifact/broken-img-1?scopeId=dokod&mimeType=image%2Fpng)";

    await act(async () => {
      root.render(
        h(
          TooltipProvider,
          null,
          h(
            AgentMarkdownArtifactContext.Provider,
            { value: files },
            h(AgentMessageMarkdown, { content: markdown }),
          ),
        ),
      );
    });
    await flushMicrotasks();

    const errorBox = document.querySelector(".chat-media-error");
    assert.ok(errorBox, "expected .chat-media-error box");
    assert.ok(errorBox.textContent?.includes("diagram.png"), `missing filename: ${errorBox.textContent}`);
    assert.ok(errorBox.textContent?.includes("加载预览失败"), `missing error copy: ${errorBox.textContent}`);

    const openBtn = errorBox.querySelector<HTMLButtonElement>(".chat-media-error__open");
    assert.ok(openBtn, "expected open button for valid artifactId");
    await act(async () => openBtn.click());
    assert.deepEqual(opened, [
      { artifactId: "broken-img-1", fileName: "diagram.png", mimeType: "image/png" },
    ]);

    const retryBtn = Array.from(errorBox.querySelectorAll<HTMLButtonElement>("button")).find(
      (btn) => btn.textContent?.trim() === "重试",
    );
    assert.ok(retryBtn, "expected retry button");
    const attemptsBeforeRetry = attempts;
    await act(async () => retryBtn.click());
    await flushMicrotasks();
    assert.ok(attempts > attemptsBeforeRetry, "clicking retry should re-invoke resolveContent");
  });

  it("renders inline published file:// image and video links directly via ArtifactMedia inside paragraph divs", async () => {
    const publishedFiles: Record<string, {
      attachmentId: string;
      name: string;
      mimeType: string;
      sizeBytes: string;
      width?: number;
      height?: number;
    }> = {
      "/workspace/diagram.png": {
        attachmentId: "inline-file-img-1",
        name: "diagram.png",
        mimeType: "image/png",
        sizeBytes: "2048",
        width: 640,
        height: 360,
      },
      "/workspace/demo.mp4": {
        attachmentId: "inline-file-vid-1",
        name: "demo.mp4",
        mimeType: "video/mp4",
        sizeBytes: "8192",
      },
    };
    const runOutputs: MarkdownRunOutputs = {
      file: (_t, _r, path) => publishedFiles[path] ?? null,
      status: (_t, _r, path) => (publishedFiles[path] ? "published" : "unavailable"),
      answered: () => true,
      subscribe: () => () => {},
      watch: () => () => {},
      retry: () => {},
      resolve: async (_t, _r, path) =>
        publishedFiles[path]
          ? { status: "published" as const, file: publishedFiles[path]! }
          : { status: "unavailable" as const },
    };
    const files = {
      scopeId: "dokod",
      open: async () => {},
      download: () => {},
      runOutputs,
      async resolveContent({ artifactId }: { artifactId: string }) {
        if (artifactId === "inline-file-img-1") {
          return {
            url: "https://cdn.example/diagram.png",
            fileName: "diagram.png",
            mimeType: "image/png",
            sizeBytes: "2048",
          };
        }
        return {
          url: "https://cdn.example/demo.mp4",
          fileName: "demo.mp4",
          mimeType: "video/mp4",
          sizeBytes: "8192",
        };
      },
    };

    const markdown = [
      "请查看 [架构截图](file:///workspace/diagram.png) 获取详情。",
      "",
      "演示视频 [demo.mp4](file:///workspace/demo.mp4) 如下。",
      "",
      "- [列表截图](file:///workspace/diagram.png)",
    ].join("\n");

    await act(async () => {
      root.render(
        h(
          TooltipProvider,
          null,
          h(
            AgentMarkdownWorkspaceFileContext.Provider,
            { value: { threadId: "t1", runId: "r1" } },
            h(
              AgentMarkdownArtifactContext.Provider,
              { value: files },
              h(AgentMessageMarkdown, { content: markdown }),
            ),
          ),
        ),
      );
    });
    await flushMicrotasks();

    // Paragraph containers holding inline visual media must be div[role="paragraph"] (no div inside p).
    const paraDivs = document.querySelectorAll('div[role="paragraph"]');
    assert.equal(paraDivs.length, 2);

    // Decode preloaded images.
    for (const img of Array.from(document.querySelectorAll<HTMLImageElement>("img.chat-media-preload"))) {
      Object.defineProperty(img, "naturalWidth", { value: 640 });
      Object.defineProperty(img, "naturalHeight", { value: 360 });
      await act(async () => img.dispatchEvent(new window.Event("load")));
    }

    assert.equal(document.querySelectorAll(".chat-image-preview img").length, 2);
    assert.ok(document.querySelector('.chat-media-card[data-media-kind="video"]'));
    assert.equal(document.querySelector(".chat-artifact-chip"), null);
  });

  it("renders inline pending and failed file:// image and video links with media states and retry", async () => {
    const { render } = footerHarness();
    const retries: Array<{ threadId: string; runId: string }> = [];
    const pending = pendingOutputs("pending", () => new Promise(() => {}));
    const markdown =
      "正在上传 [shot.png](file:///workspace/shot.png) 和 [clip.mp4](file:///workspace/clip.mp4?session=worker-1&turn=turn-1)。";

    await act(async () => root.render(render(withWorkspaceOutputs(markdown, pending))));

    assert.equal(document.querySelectorAll('div[role="paragraph"]').length, 1);
    assert.ok(document.querySelector(".chat-image-card--loading"));
    assert.ok(document.querySelector('.chat-media-card[data-media-kind="video"] .chat-media-loading'));
    assert.equal(document.querySelector(".chat-artifact-chip"), null);

    const timedOut: MarkdownRunOutputs = {
      ...pendingOutputs("timed_out", async () => ({ status: "timed_out" })),
      retry: (threadId, runId) => {
        retries.push({ threadId, runId });
      },
    };
    await act(async () => root.render(render(withWorkspaceOutputs(markdown, timedOut))));

    const imgErrCard = document.querySelector('.chat-image-card[data-media-kind="image"]');
    const vidErrCard = document.querySelector('.chat-media-card[data-media-kind="video"]');
    assert.ok(imgErrCard && vidErrCard);
    const retryBtns = Array.from(document.querySelectorAll<HTMLButtonElement>(".chat-media-error button"));
    assert.equal(retryBtns.length, 2);
    await act(async () => {
      retryBtns[0]!.click();
      retryBtns[1]!.click();
    });
    assert.deepEqual(retries, [
      { threadId: "t", runId: "r" },
      { threadId: "worker-1", runId: "turn-1" },
    ]);
  });

  it("renders inline mention://artifact image and video links directly and downgrades non-media MIME", async () => {
    const files = {
      scopeId: "dokod",
      open: async () => {},
      download: () => {},
      async resolveContent({ artifactId }: { artifactId: string }) {
        if (artifactId === "art-img-1") {
          return {
            url: "https://cdn.example/art-img-1.png",
            fileName: "art-img-1.png",
            mimeType: "image/png",
          };
        }
        if (artifactId === "art-vid-1") {
          return {
            url: "https://cdn.example/art-vid-1.mp4",
            fileName: "art-vid-1.mp4",
            mimeType: "video/mp4",
          };
        }
        return {
          url: "https://cdn.example/fake.png",
          fileName: "fake.png",
          mimeType: "application/octet-stream",
        };
      },
    };

    const markdown =
      "见图 [查看截图](mention://artifact/art-img-1?scopeId=dokod&mimeType=image%2Fpng)、" +
      "[art-vid-1.mp4](mention://artifact/art-vid-1?scopeId=dokod) 以及 " +
      "[fake.png](mention://artifact/art-fake-1?scopeId=dokod)。";

    await act(async () => {
      root.render(
        h(
          TooltipProvider,
          null,
          h(
            AgentMarkdownArtifactContext.Provider,
            { value: files },
            h(AgentMessageMarkdown, { content: markdown }),
          ),
        ),
      );
    });
    await flushMicrotasks();

    const preload = document.querySelector<HTMLImageElement>("img.chat-media-preload");
    assert.ok(preload);
    Object.defineProperty(preload, "naturalWidth", { value: 320 });
    Object.defineProperty(preload, "naturalHeight", { value: 240 });
    await act(async () => preload.dispatchEvent(new window.Event("load")));

    assert.ok(document.querySelector(".chat-image-preview img"));
    assert.ok(document.querySelector('.chat-media-card[data-media-kind="video"]'));
    const chips = Array.from(document.querySelectorAll(".chat-artifact-chip"));
    assert.deepEqual(
      chips.map((el) => el.textContent?.trim()),
      ["fake.png"],
    );
  });

  it("keeps standalone links, non-media/audio links, code blocks, render=inline HTML, inline mode, and static preview unchanged", async () => {
    const resolvedIds: string[] = [];
    const renderedStandaloneCards: string[] = [];
    const publishedFiles: Record<string, { attachmentId: string; name: string; mimeType: string }> = {
      "/workspace/standalone.png": {
        attachmentId: "att-standalone-png",
        name: "standalone.png",
        mimeType: "image/png",
      },
      "/workspace/report.pdf": {
        attachmentId: "att-pdf",
        name: "report.pdf",
        mimeType: "application/pdf",
      },
      "/workspace/voice.mp3": {
        attachmentId: "att-mp3",
        name: "voice.mp3",
        mimeType: "audio/mpeg",
      },
      "/workspace/photo.avif": {
        attachmentId: "att-avif",
        name: "photo.avif",
        mimeType: "application/octet-stream",
      },
      "/workspace/chart.html": {
        attachmentId: "att-html",
        name: "chart.html",
        mimeType: "text/html",
      },
    };
    const runOutputs: MarkdownRunOutputs = {
      file: (_t, _r, path) => publishedFiles[path] ?? null,
      status: (_t, _r, path) => (publishedFiles[path] ? "published" : "unavailable"),
      answered: () => true,
      subscribe: () => () => {},
      watch: () => () => {},
      retry: () => {},
      resolve: async () => ({ status: "unavailable" as const }),
    };
    const files = {
      scopeId: "dokod",
      open: async () => {},
      download: () => {},
      runOutputs,
      async resolveContent({ artifactId }: { artifactId: string }) {
        resolvedIds.push(artifactId);
        if (artifactId === "att-html") {
          return new Promise<never>(() => {});
        }
        return { url: `https://cdn.example/${artifactId}`, fileName: artifactId, mimeType: "image/png" };
      },
    };

    const markdown = [
      "[standalone.png](file:///workspace/standalone.png)",
      "",
      "[standalone-vid.mp4](mention://artifact/att-standalone-vid?scopeId=dokod&mimeType=video%2Fmp4)",
      "",
      "非媒体与音频：[report.pdf](file:///workspace/report.pdf)、[voice.mp3](file:///workspace/voice.mp3)、[photo.avif](file:///workspace/photo.avif)、[audio](mention://artifact/att-aud?scopeId=dokod&mimeType=audio%2Fmpeg)。",
      "",
      "内联 HTML：[chart.html](file:///workspace/chart.html?render=inline) 保留原渲染。",
      "",
      "代码内 `[code.png](file:///workspace/standalone.png)` 保持代码文本。",
      "",
      "```markdown",
      "[fence.mp4](file:///workspace/demo.mp4)",
      "```",
    ].join("\n");

    await act(async () => {
      root.render(
        h(
          TooltipProvider,
          null,
          h(
            AgentMarkdownWorkspaceFileContext.Provider,
            { value: { threadId: "t1", runId: "r1" } },
            h(
              AgentMarkdownArtifactContext.Provider,
              { value: files },
              h(
                AgentMarkdownArtifactCardContext.Provider,
                {
                  value: (card) => {
                    if (!card.inlineTrigger) {
                      renderedStandaloneCards.push(card.artifactId);
                      return h("span", { "data-standalone-card": card.artifactId }, card.fileName);
                    }
                    return card.inlineTrigger;
                  },
                },
                h(AgentMessageMarkdown, { content: markdown }),
              ),
            ),
          ),
        ),
      );
    });
    await flushMicrotasks();

    assert.deepEqual(renderedStandaloneCards, ["att-standalone-png", "att-standalone-vid"]);
    assert.equal(document.querySelector(".chat-image-card"), null);
    assert.equal(document.querySelector('.chat-media-card[data-media-kind="video"]'), null);
    // render=inline HTML goes through InlineHtmlMention (either live [data-inline-html] or its HtmlArtifactCard fallback when the lazy chunk cannot load in jsdom), never an inline file chip.
    assert.ok(document.querySelector("[data-inline-html], .chat-html-card"));
    assert.deepEqual(
      Array.from(document.querySelectorAll(".chat-artifact-chip")).map((el) => el.textContent?.trim()),
      ["report.pdf", "voice.mp3", "photo.avif", "audio"],
    );
    assert.equal(resolvedIds.includes("att-standalone-png"), false);
    assert.equal(resolvedIds.includes("att-standalone-vid"), false);
    assert.equal(resolvedIds.includes("att-pdf"), false);
    assert.equal(resolvedIds.includes("att-mp3"), false);
    assert.equal(resolvedIds.includes("att-aud"), false);

    // Inline mode (collapsible=false) and staticPreview must not mount ArtifactMedia or fetch.
    const countBefore = resolvedIds.length;
    await act(async () => {
      root.render(
        h(
          TooltipProvider,
          null,
          h(
            AgentMarkdownWorkspaceFileContext.Provider,
            { value: { threadId: "t1", runId: "r1" } },
            h(
              AgentMarkdownArtifactContext.Provider,
              { value: files },
              h("div", null,
                h(AgentMessageMarkdown, {
                  inline: true,
                  content: "Anchor [shot.png](file:///workspace/standalone.png)",
                }),
                h(
                  AgentMarkdownStaticPreviewContext.Provider,
                  { value: true },
                  h(AgentMessageMarkdown, {
                    content: "Preview [shot.png](file:///workspace/standalone.png) [vid](mention://artifact/v-static?scopeId=dokod&mimeType=video%2Fmp4)",
                  }),
                ),
              ),
            ),
          ),
        ),
      );
    });
    await flushMicrotasks();
    assert.equal(resolvedIds.length, countBefore);
    assert.equal(document.querySelector(".chat-image-card"), null);
    assert.equal(document.querySelector('.chat-media-card[data-media-kind="video"]'), null);
  });

  it("renders a clickable retry button on inline file chips for timed_out/failed and omits it when settled", async () => {
    const retries: Array<{ threadId: string; runId: string }> = [];
    const timedOut: MarkdownRunOutputs = {
      ...pendingOutputs("timed_out", async () => ({ status: "timed_out" })),
      retry: (threadId, runId) => {
        retries.push({ threadId, runId });
      },
    };
    await act(async () =>
      root.render(
        h(
          TooltipProvider,
          null,
          withWorkspaceOutputs("See [report.pdf](file:///report.pdf) for details.", timedOut),
        ),
      ),
    );
    const retryBtn = document.querySelector<HTMLButtonElement>(".chat-artifact-link__retry");
    assert.ok(retryBtn, "expected inline chip retry button for timed_out");
    assert.equal(retryBtn.textContent?.trim(), "重试");
    await act(async () => {
      retryBtn.click();
    });
    assert.deepEqual(retries, [{ threadId: "t", runId: "r" }]);

    const settled = pendingOutputs("publish_timed_out", async () => ({ status: "publish_timed_out" }));
    await act(async () =>
      root.render(
        h(
          TooltipProvider,
          null,
          withWorkspaceOutputs("See [report.pdf](file:///report.pdf) for details.", settled),
        ),
      ),
    );
    assert.equal(
      document.querySelector(".chat-artifact-link__retry"),
      null,
      "settled publish_timed_out inline chip must not render retry button",
    );
  });

  it("opens HTML attachment cards in the sidebar when clicking the card footer while keeping secondary actions independent", async () => {
    const { InlineHtmlMention } = await import("./ChatMarkdown");
    const opened: Array<{ artifactId: string; fileName: string; mimeType?: string; hasOpener: boolean }> = [];
    const files = {
      scopeId: "dokod",
      open: async ({ artifactId, fileName, mimeType, opener }: { artifactId: string; fileName: string; mimeType?: string; opener?: HTMLElement | null }) => {
        opened.push({ artifactId, fileName, mimeType, hasOpener: Boolean(opener) });
      },
      download: () => {},
      resolveContent: async () => new Promise<never>(() => {}),
    };
    const registry = new ServiceRegistry();
    let downloads = 0;
    registry.registerInstance(IDriveSaves, { store: proxy({}) } as never);
    registry.registerInstance(IDriveItemViewer, {
      store: proxy({ attachmentSaves: {} }),
      downloadAttachmentInput: async () => {
        downloads += 1;
        return "started" as const;
      },
    } as never);
    const scope = new InstantiationService().createChild(registry.makeCollection());
    const attachments = {
      store: proxy({ items: {} }),
      prepare: async () => {},
    } as unknown as HistoricalAttachmentService;
    let citations = 0;
    const wrapWithFooter = (children: ReactNode) =>
      h(
        InstantiationContext,
        { instantiationService: scope },
        h(
          TooltipProvider,
          null,
          h(
            AgentMarkdownArtifactContext.Provider,
            { value: files },
            h(
              AgentMarkdownArtifactFooterContext.Provider,
              {
                value: ({ fileName, previewArtifactId: _previewId, ...props }) =>
                  h(ArtifactCardFooter, {
                    ...props,
                    name: fileName,
                    attachments,
                    canCite: true,
                    onCite: props.artifactId
                      ? () => {
                          citations += 1;
                        }
                      : undefined,
                  }),
              },
              children,
            ),
          ),
        ),
      );

    try {
      // 1. Standalone HTML card (.chat-html-card): both cover and footer open sidebar; cite/download stay independent.
      await act(async () =>
        root.render(
          wrapWithFooter(
            h(AgentMessageMarkdown, {
              content: "[report.html](mention://artifact/html-standalone?scopeId=dokod&mimeType=text%2Fhtml)",
            }),
          ),
        ),
      );
      const standaloneCard = document.querySelector(".chat-html-card");
      const standaloneFooterBtn = standaloneCard?.querySelector<HTMLButtonElement>(".dokod-artifact-card-footer__file--interactive");
      assert.ok(standaloneFooterBtn, "expected interactive footer button on standalone HTML card");
      await act(async () => standaloneFooterBtn.click());
      assert.deepEqual(opened, [
        { artifactId: "html-standalone", fileName: "report.html", mimeType: "text/html", hasOpener: true },
      ]);

      const standaloneActionBtns = Array.from(
        standaloneCard!.querySelectorAll<HTMLButtonElement>(".dokod-artifact-card-footer__actions button"),
      );
      await act(async () => standaloneActionBtns[0]!.click());
      await act(async () => standaloneActionBtns[1]!.click());
      assert.equal(citations, 1);
      assert.equal(downloads, 1);
      assert.equal(opened.length, 1, "secondary actions must not trigger sidebar preview");

      // Fallback title without footer context is also clickable.
      await act(async () =>
        root.render(
          h(
            TooltipProvider,
            null,
            h(
              AgentMarkdownArtifactContext.Provider,
              { value: files },
              h(AgentMessageMarkdown, {
                content: "[fallback.html](mention://artifact/html-fallback?scopeId=dokod&mimeType=text%2Fhtml)",
              }),
            ),
          ),
        ),
      );
      const fallbackTitleBtn = document.querySelector<HTMLButtonElement>(".chat-html-title--interactive");
      assert.ok(fallbackTitleBtn, "expected interactive fallback title button when no footer provider exists");
      await act(async () => fallbackTitleBtn.click());
      assert.deepEqual(opened.at(-1), {
        artifactId: "html-fallback",
        fileName: "fallback.html",
        mimeType: "text/html",
        hasOpener: true,
      });

      // 2. Inline HTML attachment footer card (.chat-inline-html-file-footer):
      // non-interactive while unpublished, opens sidebar once published, and still opens local Mac copies.
      await act(async () =>
        root.render(
          wrapWithFooter(
            h(InlineHtmlMention, {
              file: null,
              publishStatus: "pending",
              files,
              title: "dashboard.html",
            }),
          ),
        ),
      );
      assert.equal(
        document.querySelector(".chat-inline-html-file-footer .dokod-artifact-card-footer__file--interactive"),
        null,
        "unpublished inline HTML footer must not be interactive before the file exists",
      );

      await act(async () =>
        root.render(
          wrapWithFooter(
            h(InlineHtmlMention, {
              file: {
                attachmentId: "html-inline",
                name: "dashboard.html",
                mimeType: "text/html",
              },
              files,
              title: "dashboard.html",
            }),
          ),
        ),
      );
      const inlineFooterBtn = document.querySelector<HTMLButtonElement>(
        ".chat-inline-html-file-footer .dokod-artifact-card-footer__file--interactive",
      );
      assert.ok(inlineFooterBtn, "expected interactive footer button below inline HTML");
      const openCountBeforeInline = opened.length;
      await act(async () => inlineFooterBtn.click());
      assert.equal(opened.length, openCountBeforeInline + 1);
      assert.deepEqual(opened.at(-1), {
        artifactId: "html-inline",
        fileName: "dashboard.html",
        mimeType: "text/html",
        hasOpener: true,
      });

      const inlineActionBtns = Array.from(
        document.querySelectorAll<HTMLButtonElement>(".chat-inline-html-file-footer .dokod-artifact-card-footer__actions button"),
      );
      await act(async () => inlineActionBtns[0]!.click());
      assert.equal(citations, 2);
      assert.equal(opened.length, openCountBeforeInline + 1, "cite action must not trigger sidebar preview");

      // Local Mac copy (uploadedId: null): upload-only actions disabled, card click still previews local copy.
      await act(async () =>
        root.render(
          wrapWithFooter(
            h(InlineHtmlMention, {
              file: {
                attachmentId: "local-html-1",
                name: "local.html",
                mimeType: "text/html",
              },
              uploadedId: null,
              files,
              title: "local.html",
            }),
          ),
        ),
      );
      const localFooterBtn = document.querySelector<HTMLButtonElement>(
        ".chat-inline-html-file-footer .dokod-artifact-card-footer__file--interactive",
      );
      assert.ok(localFooterBtn, "expected local inline HTML footer to stay previewable");
      await act(async () => localFooterBtn.click());
      assert.deepEqual(opened.at(-1), {
        artifactId: "local-html-1",
        fileName: "local.html",
        mimeType: "text/html",
        hasOpener: true,
      });
    } finally {
      await act(async () => root.render(null));
      scope.dispose();
    }
  });
});
