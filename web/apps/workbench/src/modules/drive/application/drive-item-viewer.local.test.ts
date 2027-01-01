import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');}";
const IMAGE_PRELOAD_STUB_URL =
  "data:text/javascript,export async function preloadChatImageUrl(){}";
const FILE_VIEWER_STUB_URL =
  "data:text/javascript,export function warmFileViewerForResource(){}";
const DOCUMENT_THEME_STUB_URL =
  "data:text/javascript,export function isDocumentDarkTheme(){return false;}";
const FILE_VIEWER_CORE_STUB_URL =
  "data:text/javascript,export function isWorkspaceHtmlFile(name, mime){return /\\.(?:html?|xhtml)$/i.test(String(name||'')) || String(mime||'').toLowerCase().startsWith('text/html');}";

const DRIVE_PRESENTATION_STUB_URL =
  "data:text/javascript,export function preloadDriveItemViewerDialog(){}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/imagePreloadCache")) {
      return { url: IMAGE_PRELOAD_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/fileViewerCatalog")) {
      return { url: FILE_VIEWER_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/drive/presentation")) {
      return { url: DRIVE_PRESENTATION_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/document-theme") {
      return { url: DOCUMENT_THEME_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/file-viewer/core") {
      return { url: FILE_VIEWER_CORE_STUB_URL, shortCircuit: true };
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
});

const { DriveItemViewerService } = await import("./drive-item-viewer.ts");
const { createLocalAttachmentResolver } = await import(
  "../../../shared/chat/userAttachmentPresentation.ts"
);
const { workbenchBase } = await import("../../../shared/workbenchBase.ts");
const localBootstrapEndpoint = `https://app.dokod.ai${workbenchBase}file-preview.html`;

const originalWindow = globalThis.window;

function stubWindowOrigin(href: string): void {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: {
      location: new URL(href),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    },
  });
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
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

describe("DriveItemViewerService local attachment preview", () => {
  it("loads local HTML File bytes directly and accepts same-origin blob: URL with /file-preview.html", async () => {
    stubWindowOrigin("https://app.dokod.ai/tasks/t-1");
    const htmlBody = "<!doctype html><title>Test</title><h1>Hello local HTML</h1>";
    const file = new File([htmlBody], "report.html", { type: "text/html" });
    const blobUrl = "blob:https://app.dokod.ai/11111111-1111-4111-8111-111111111111";

    const viewer = new DriveItemViewerService(
      {} as never,
      {
        supports: async () => true,
        open: async () => {
          throw new Error("unexpected drive open");
        },
        resource: async () => {
          throw new Error("unexpected resource");
        },
        htmlEndpoint: async () => localBootstrapEndpoint,
        readText: async () => {
          throw new Error("unexpected readText");
        },
      },
      { download: async () => undefined },
    );

    try {
      viewer.openAttachment({
        attachmentId: "local:draft-html",
        name: "report.html",
        mimeType: "text/html",
        initialUrl: blobUrl,
        canSaveToDrive: false,
        resolver: createLocalAttachmentResolver({
          id: "draft-html",
          name: "report.html",
          url: blobUrl,
          file,
          mimeType: "text/html",
          sizeBytes: file.size,
        }),
      });
      await flushMicrotasks();

      const att = viewer.store.attachment;
      assert.ok(att);
      assert.equal(att.loading, false);
      assert.equal(att.error, "");
      assert.equal(att.htmlEndpoint, localBootstrapEndpoint);
      assert.ok(att.buffer instanceof ArrayBuffer, "buffer must be a raw ArrayBuffer (via valtio ref)");
      assert.equal(new TextDecoder().decode(att.buffer), htmlBody);

      // Reload re-reads the local buffer cleanly without hitting fetch(blob:).
      viewer.retry();
      await flushMicrotasks();
      assert.equal(viewer.store.attachment?.loading, false);
      assert.equal(viewer.store.attachment?.error, "");
      assert.ok(viewer.store.attachment?.buffer instanceof ArrayBuffer);
      assert.equal(new TextDecoder().decode(viewer.store.attachment.buffer), htmlBody);
    } finally {
      viewer.dispose();
    }
  });

  it("loads local Markdown/PDF/DOCX/ZIP File bytes directly without fetching blob: URLs", async () => {
    stubWindowOrigin("https://app.dokod.ai/");
    const cases = [
      { id: "md", name: "notes.md", mimeType: "text/markdown", body: "# Notes" },
      { id: "pdf", name: "doc.pdf", mimeType: "application/pdf", body: "%PDF-1.4\n" },
      {
        id: "docx",
        name: "spec.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        body: "PK\x03\x04docx",
      },
      { id: "zip", name: "bundle.zip", mimeType: "application/zip", body: "PK\x03\x04zip" },
    ];

    const viewer = new DriveItemViewerService(
      {} as never,
      {
        supports: async () => true,
        open: async () => {
          throw new Error("unexpected");
        },
        resource: async () => {
          throw new Error("unexpected");
        },
        htmlEndpoint: async () => localBootstrapEndpoint,
        readText: async () => {
          throw new Error("unexpected");
        },
      },
      { download: async () => undefined },
    );

    try {
      for (const tc of cases) {
        const file = new File([tc.body], tc.name, { type: tc.mimeType });
        const blobUrl = `blob:https://app.dokod.ai/${tc.id}`;
        viewer.openAttachment({
          attachmentId: `local:${tc.id}`,
          name: tc.name,
          mimeType: tc.mimeType,
          initialUrl: blobUrl,
          canSaveToDrive: false,
          resolver: createLocalAttachmentResolver({
            id: tc.id,
            name: tc.name,
            url: blobUrl,
            file,
            mimeType: tc.mimeType,
            sizeBytes: file.size,
          }),
        });
        await flushMicrotasks();

        const att = viewer.store.attachment;
        assert.ok(att, tc.id);
        assert.equal(att.loading, false, tc.id);
        assert.equal(att.error, "", tc.id);
        assert.ok(att.buffer instanceof ArrayBuffer, tc.id);
        assert.equal(new TextDecoder().decode(att.buffer), tc.body, tc.id);
      }
    } finally {
      viewer.dispose();
    }
  });

  it("skips readBuffer for playable media, unsupported binaries, and oversized files", async () => {
    stubWindowOrigin("https://app.dokod.ai/");
    let readBufferCalls = 0;

    const viewer = new DriveItemViewerService(
      {} as never,
      {
        supports: async (name) => !name.endsWith(".bin"),
        open: async () => {
          throw new Error("unexpected");
        },
        resource: async () => {
          throw new Error("unexpected");
        },
        htmlEndpoint: async () => localBootstrapEndpoint,
        readText: async () => {
          throw new Error("unexpected");
        },
      },
      { download: async () => undefined },
    );

    const makeCountingResolver = (id: string, name: string, mimeType: string, sizeBytes: number) => ({
      store: { items: { [id]: { name, mimeType, sizeBytes } } },
      peekContent: () => ({ url: `blob:https://app.dokod.ai/${id}`, fileName: name, mimeType }),
      resolveContent: async () => ({ url: `blob:https://app.dokod.ai/${id}`, fileName: name, mimeType }),
      resolveDownload: async () => ({ url: `blob:https://app.dokod.ai/${id}`, fileName: name }),
      readBuffer: async () => {
        readBufferCalls += 1;
        return new ArrayBuffer(4);
      },
    });

    try {
      // Playable video streams via blob: URL and must not allocate an ArrayBuffer.
      viewer.openAttachment({
        attachmentId: "local:vid",
        name: "clip.mp4",
        mimeType: "video/mp4",
        canSaveToDrive: false,
        resolver: makeCountingResolver("local:vid", "clip.mp4", "video/mp4", 1024),
      });
      await flushMicrotasks();
      assert.equal(readBufferCalls, 0);
      assert.equal(viewer.store.attachment?.loading, false);
      assert.equal(viewer.store.attachment?.buffer, undefined);

      // Unsupported binary must not allocate an ArrayBuffer.
      viewer.openAttachment({
        attachmentId: "local:bin",
        name: "firmware.bin",
        mimeType: "application/octet-stream",
        canSaveToDrive: false,
        resolver: makeCountingResolver("local:bin", "firmware.bin", "application/octet-stream", 1024),
      });
      await flushMicrotasks();
      assert.equal(readBufferCalls, 0);
      assert.equal(viewer.store.attachment?.loading, false);
      assert.equal(viewer.store.attachment?.buffer, undefined);

      // Oversized HTML (> 64 MiB) is rejected by validateHtmlPreviewTarget before readBuffer.
      viewer.openAttachment({
        attachmentId: "local:huge-html",
        name: "huge.html",
        mimeType: "text/html",
        canSaveToDrive: false,
        resolver: makeCountingResolver("local:huge-html", "huge.html", "text/html", 65 * 1024 * 1024),
      });
      await flushMicrotasks();
      assert.equal(readBufferCalls, 0);
      assert.equal(viewer.store.attachment?.error, "common.htmlPreviewErrors.sizeExceeded");

      // Oversized local archive (> 20 MiB) is rejected before readBuffer.
      viewer.openAttachment({
        attachmentId: "local:huge-zip",
        name: "huge.zip",
        mimeType: "application/zip",
        canSaveToDrive: false,
        resolver: makeCountingResolver("local:huge-zip", "huge.zip", "application/zip", 21 * 1024 * 1024),
      });
      await flushMicrotasks();
      assert.equal(readBufferCalls, 0);
      assert.equal(viewer.store.attachment?.error, "drive.errors.codes.DRIVE_PREVIEW_BUDGET_EXCEEDED");

      // Oversized local document (> 100 MiB) is rejected before readBuffer.
      viewer.openAttachment({
        attachmentId: "local:huge-pdf",
        name: "huge.pdf",
        mimeType: "application/pdf",
        canSaveToDrive: false,
        resolver: makeCountingResolver("local:huge-pdf", "huge.pdf", "application/pdf", 101 * 1024 * 1024),
      });
      await flushMicrotasks();
      assert.equal(readBufferCalls, 0);
      assert.equal(viewer.store.attachment?.error, "drive.errors.codes.DRIVE_PREVIEW_BUDGET_EXCEEDED");
    } finally {
      viewer.dispose();
    }
  });

  it("enforces post-read HTML 64 MiB limit when sizeBytes is omitted and releases buffer on preview errors", async () => {
    stubWindowOrigin("https://app.dokod.ai/");

    const viewer = new DriveItemViewerService(
      {} as never,
      {
        supports: async () => true,
        open: async () => {
          throw new Error("unexpected");
        },
        resource: async () => {
          throw new Error("unexpected");
        },
        htmlEndpoint: async () => localBootstrapEndpoint,
        readText: async () => {
          throw new Error("unexpected");
        },
      },
      { download: async () => undefined },
    );

    try {
      // Custom resolver without sizeBytes returning a > 64 MiB HTML ArrayBuffer must be rejected before committing to state.
      viewer.openAttachment({
        attachmentId: "local:undeclared-huge-html",
        name: "huge.html",
        mimeType: "text/html",
        canSaveToDrive: false,
        resolver: {
          store: { items: { "local:undeclared-huge-html": { name: "huge.html", mimeType: "text/html" } } },
          peekContent: () => ({
            url: "blob:https://app.dokod.ai/undeclared-huge-html",
            fileName: "huge.html",
            mimeType: "text/html",
          }),
          resolveContent: async () => ({
            url: "blob:https://app.dokod.ai/undeclared-huge-html",
            fileName: "huge.html",
            mimeType: "text/html",
          }),
          resolveDownload: async () => ({
            url: "blob:https://app.dokod.ai/undeclared-huge-html",
            fileName: "huge.html",
          }),
          readBuffer: async () => new ArrayBuffer(65 * 1024 * 1024),
        },
      });
      await flushMicrotasks();
      assert.equal(viewer.store.attachment?.error, "common.htmlPreviewErrors.sizeExceeded");
      assert.equal(viewer.store.attachment?.buffer, undefined);

      // Load a valid local document, then report a permanent renderer error -> buffer must be released immediately.
      const file = new File(["# Valid"], "doc.md", { type: "text/markdown" });
      viewer.openAttachment({
        attachmentId: "local:release-on-error",
        name: "doc.md",
        mimeType: "text/markdown",
        canSaveToDrive: false,
        resolver: createLocalAttachmentResolver({
          id: "release-on-error",
          name: "doc.md",
          url: "blob:https://app.dokod.ai/release-on-error",
          file,
          mimeType: "text/markdown",
        }),
      });
      await flushMicrotasks();
      const loaded = viewer.store.attachment;
      assert.ok(loaded?.buffer instanceof ArrayBuffer);

      viewer.reportAttachmentPreview(loaded.key, {
        error: new Error("render boom"),
      });
      // First non-permanent error triggers one refresh; report a permanent error on the refreshed key.
      await flushMicrotasks();
      const refreshed = viewer.store.attachment;
      assert.ok(refreshed?.buffer instanceof ArrayBuffer);
      viewer.reportAttachmentPreview(refreshed.key, {
        error: new Error("second boom"),
      });
      assert.equal(viewer.store.attachment?.buffer, undefined);
      assert.equal(viewer.store.attachment?.error, "second boom");
    } finally {
      viewer.dispose();
    }
  });
});
