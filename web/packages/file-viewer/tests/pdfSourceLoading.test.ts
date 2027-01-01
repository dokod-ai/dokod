import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import * as React from "react";

interface FlyfishRenderCapture {
  propsHistory: Array<Record<string, unknown>>;
  detachBufferOnRender: boolean;
  emitError: Error | null;
}

const capture: FlyfishRenderCapture = {
  propsHistory: [],
  detachBufferOnRender: false,
  emitError: null,
};
(globalThis as Record<string, unknown>).__pdfWorkspaceViewerTestCapture = capture;

const FLYFISH_REACT_STUB_URL = `data:text/javascript;base64,${Buffer.from(
  `const React = globalThis.React;
const StubFlyfishViewer = React.forwardRef(function StubFlyfishViewer(props, ref) {
  const capture = globalThis.__pdfWorkspaceViewerTestCapture;
  React.useImperativeHandle(ref, () => ({
    applyViewState: () => Promise.resolve(null),
    zoomIn: () => Promise.resolve(null),
    zoomOut: () => Promise.resolve(null),
    resetZoom: () => Promise.resolve(null),
  }), []);
  React.useEffect(() => {
    // Mirror @file-viewer/react: only mount/update loads when viewerOptions deps change.
    const receivedBuffer = props.buffer;
    const snapshot = {
      url: props.url,
      buffer: receivedBuffer,
      bufferByteLength: receivedBuffer ? receivedBuffer.byteLength : null,
      name: props.name,
      type: props.type,
      options: props.options,
    };
    capture.propsHistory.push(snapshot);
    if (capture.detachBufferOnRender && receivedBuffer instanceof ArrayBuffer && receivedBuffer.byteLength > 0) {
      // Simulate PDF.js transferring the ArrayBuffer to a Worker (detaching it).
      structuredClone(receivedBuffer, { transfer: [receivedBuffer] });
    }
    if (capture.emitError) {
      props.onStateChange?.({
        loading: false,
        ready: false,
        error: capture.emitError,
        lastEvent: null,
        lifecycle: null,
        availability: null,
        search: null,
        location: null,
        zoom: null,
      });
      return;
    }
    props.onStateChange?.({
      loading: false,
      ready: true,
      error: null,
      lastEvent: null,
      lifecycle: null,
      availability: { zoom: true },
      search: null,
      location: null,
      zoom: {
        canZoomIn: true,
        canZoomOut: true,
        canReset: true,
        scale: 1,
        minScale: 0.25,
        maxScale: 4,
      },
    });
  }, [props.buffer, props.url, props.name, props.type, props.options, props.onStateChange]);
  return React.createElement("div", {
    "data-stub-flyfish": props.name ?? "",
    "data-has-url": String(Boolean(props.url)),
  });
});
export default StubFlyfishViewer;
`,
).toString("base64")}`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@file-viewer/react") {
      return { url: FLYFISH_REACT_STUB_URL, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const requireFromWorkbench = createRequire(
  new URL("../../../apps/workbench/package.json", import.meta.url),
);
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");
const { createRoot } = requireFromWorkbench(
  "react-dom/client",
) as typeof import("react-dom/client");

const { WorkspaceFileViewer } = await import(
  "../src/react/WorkspaceFileViewer.tsx"
);
const { createWorkspaceFileViewerRegistry } = await import(
  "../src/core/fileViewerRegistry.ts"
);
const { probePresetContent } = await import("../src/presets/extensions.ts");

function installDomEnv() {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "https://app.dokod.ai/drive",
  });
  const prevGlobals = {
    React: (globalThis as Record<string, unknown>).React,
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Element: globalThis.Element,
    Node: globalThis.Node,
    SVGElement: globalThis.SVGElement,
    Event: globalThis.Event,
    MouseEvent: globalThis.MouseEvent,
    MutationObserver: globalThis.MutationObserver,
    ResizeObserver: globalThis.ResizeObserver,
    IntersectionObserver: globalThis.IntersectionObserver,
    getComputedStyle: globalThis.getComputedStyle,
    fetch: globalThis.fetch,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>)
      .IS_REACT_ACT_ENVIRONMENT,
  };

  class StubResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  class StubIntersectionObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  const g = globalThis as Record<string, unknown>;
  g.React = React;
  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.SVGElement = dom.window.SVGElement;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = StubResizeObserver;
  g.IntersectionObserver = StubIntersectionObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};

  const host = dom.window.document.createElement("div");
  dom.window.document.body.appendChild(host);
  const root = createRoot(host);

  return {
    dom,
    host,
    root,
    async cleanup() {
      await React.act(async () => {
        root.unmount();
      });
      Object.assign(globalThis, prevGlobals);
      dom.window.close();
    },
  };
}

function createTestCatalog() {
  const registry = createWorkspaceFileViewerRegistry();
  registry.register({
    id: "test.flyfish-office",
    extensions: ["pdf", "docx", "txt"],
    mimeTypes: ["application/pdf", "text/plain"],
    priority: 200,
    probe: probePresetContent,
    capabilities: { readonly: true, search: true, zoom: true },
    renderer: {
      kind: "flyfish",
      rendererId: "preset-office",
      load: async () => ({ assetBaseUrl: "/file-viewer/" }),
    },
  });
  return registry.seal();
}

async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

describe("WorkspaceFileViewer patch-free PDF single-buffer loading", () => {
  it("clones cached PDF buffer, omits Flyfish url, survives worker detach across theme switches, and issues zero fetches", async () => {
    const env = installDomEnv();
    capture.propsHistory = [];
    capture.detachBufferOnRender = true;
    const fetchCalls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetchCalls.push(String(input));
      throw new Error("unexpected fetch when cached PDF buffer is provided");
    }) as typeof fetch;

    try {
      const catalog = createTestCatalog();
      const cachedPdf = new TextEncoder().encode("%PDF-1.7\ncached-content\n%%EOF\n").buffer;
      const expectedLength = cachedPdf.byteLength;
      const pdfUrl = "https://storage.googleapis.com/dokod-bucket/report.pdf?X-Goog-Signature=abc";

      await React.act(async () => {
        env.root.render(
          React.createElement(WorkspaceFileViewer, {
            buffer: cachedPdf,
            catalog,
            fileName: "report.pdf",
            mimeType: "application/pdf",
            url: pdfUrl,
            variant: "embedded",
            zoomControl: "slider",
          }),
        );
        await flushMicrotasks();
      });

      assert.equal(fetchCalls.length, 0);
      assert.ok(capture.propsHistory.length >= 1);
      const firstRender = capture.propsHistory[0]!;
      assert.equal(firstRender.url, undefined);
      assert.ok(firstRender.buffer instanceof ArrayBuffer);
      assert.notEqual(firstRender.buffer, cachedPdf);
      assert.equal(firstRender.bufferByteLength, expectedLength);
      // Caller's cached buffer must remain intact even though Flyfish stub detached the copy.
      assert.equal(cachedPdf.byteLength, expectedLength);
      assert.equal((firstRender.buffer as ArrayBuffer).byteLength, 0);

      // Toggle Light -> Dark theme: Flyfish reloads with a fresh non-detached clone, still 0 fetches.
      const countBeforeThemeSwitch = capture.propsHistory.length;
      await React.act(async () => {
        env.dom.window.document.documentElement.dataset.theme = "dark";
        await flushMicrotasks();
      });

      assert.equal(fetchCalls.length, 0);
      assert.ok(
        capture.propsHistory.length > countBeforeThemeSwitch,
        "expected Flyfish to re-render on theme switch",
      );
      const darkRender = capture.propsHistory[capture.propsHistory.length - 1]!;
      assert.equal(darkRender.url, undefined);
      assert.equal(darkRender.bufferByteLength, expectedLength);
      assert.equal((darkRender.options as { theme?: string })?.theme, "dark");
      assert.equal(cachedPdf.byteLength, expectedLength);
    } finally {
      capture.detachBufferOnRender = false;
      await env.cleanup();
    }
  });

  it("fetches URL-only PDF once with plain GET (no Range header), omits Flyfish url, and reuses buffer across theme switches", async () => {
    const env = installDomEnv();
    capture.propsHistory = [];
    capture.detachBufferOnRender = true;
    const pdfPayload = new TextEncoder().encode("%PDF-1.7\nlarge-uncached-pdf\n%%EOF\n");
    const fetchCalls: Array<{ url: string; init: RequestInit | undefined }> = [];
    let resolveFetch: ((response: Response) => void) | null = null;

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls.push({ url: String(input), init });
      return new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      });
    }) as typeof fetch;

    const states: Array<{ loading: boolean; ready: boolean; error: unknown }> = [];

    try {
      const catalog = createTestCatalog();
      const pdfUrl = "https://storage.googleapis.com/dokod-bucket/large.pdf?X-Goog-Signature=1";

      await React.act(async () => {
        env.root.render(
          React.createElement(WorkspaceFileViewer, {
            catalog,
            fileName: "large.pdf",
            mimeType: "application/pdf",
            url: pdfUrl,
            variant: "embedded",
            loadingFallback: React.createElement("div", { "data-testid": "pdf-loading" }, "Loading"),
            fallback: React.createElement("div", { "data-testid": "pdf-fallback" }, "Failed"),
            onStateChange: (next) => {
              states.push({
                loading: next.loading,
                ready: next.ready,
                error: next.error,
              });
            },
          }),
        );
        await flushMicrotasks();
      });

      assert.equal(fetchCalls.length, 1);
      assert.equal(fetchCalls[0]?.url, pdfUrl);
      assert.equal(fetchCalls[0]?.init?.credentials, "omit");
      assert.equal(fetchCalls[0]?.init?.referrerPolicy, "no-referrer");
      assert.equal(fetchCalls[0]?.init?.headers, undefined);
      assert.equal(capture.propsHistory.length, 0, "Flyfish must not mount before PDF bytes arrive");
      assert.ok(env.host.querySelector('[data-testid="pdf-loading"]'));
      assert.ok(states.some((entry) => entry.loading && !entry.ready && entry.error === null));

      await React.act(async () => {
        resolveFetch?.(
          new Response(pdfPayload, {
            status: 200,
            headers: { "content-type": "application/pdf" },
          }),
        );
        await flushMicrotasks(10);
      });

      assert.equal(fetchCalls.length, 1);
      assert.ok(capture.propsHistory.length >= 1);
      const rendered = capture.propsHistory[0]!;
      assert.equal(rendered.url, undefined);
      assert.equal(rendered.bufferByteLength, pdfPayload.byteLength);
      assert.ok(states.some((entry) => !entry.loading && entry.ready && entry.error === null));

      // Toggling theme must re-clone the fetched master buffer without re-fetching URL.
      const countBeforeThemeSwitch = capture.propsHistory.length;
      await React.act(async () => {
        env.dom.window.document.documentElement.dataset.theme = "dark";
        await flushMicrotasks();
      });

      assert.equal(fetchCalls.length, 1);
      assert.ok(capture.propsHistory.length > countBeforeThemeSwitch);
      const darkRender = capture.propsHistory[capture.propsHistory.length - 1]!;
      assert.equal(darkRender.url, undefined);
      assert.equal(darkRender.bufferByteLength, pdfPayload.byteLength);
    } finally {
      capture.detachBufferOnRender = false;
      await env.cleanup();
    }
  });

  it("handles extensionless application/pdf URLs by passing type='pdf' and url=undefined", async () => {
    const env = installDomEnv();
    capture.propsHistory = [];
    const pdfPayload = new TextEncoder().encode("%PDF-1.7\nno-ext\n%%EOF\n");
    let fetchCount = 0;

    globalThis.fetch = (async () => {
      fetchCount += 1;
      return new Response(pdfPayload, { status: 200 });
    }) as typeof fetch;

    try {
      const catalog = createTestCatalog();
      await React.act(async () => {
        env.root.render(
          React.createElement(WorkspaceFileViewer, {
            catalog,
            fileName: "quarterly-report",
            mimeType: "application/pdf",
            url: "https://storage.googleapis.com/dokod-bucket/blob-123",
            variant: "embedded",
          }),
        );
        await flushMicrotasks(10);
      });

      assert.equal(fetchCount, 1);
      assert.ok(capture.propsHistory.length >= 1);
      const rendered = capture.propsHistory[0]!;
      assert.equal(rendered.url, undefined);
      assert.equal(rendered.type, "pdf");
      assert.equal(rendered.bufferByteLength, pdfPayload.byteLength);
    } finally {
      await env.cleanup();
    }
  });

  it("reports fetch HTTP errors via onStateChange and renders fallback", async () => {
    const env = installDomEnv();
    capture.propsHistory = [];
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      return new Response("Forbidden", { status: 403 });
    }) as typeof fetch;

    const reportedErrors: unknown[] = [];

    try {
      const catalog = createTestCatalog();
      await React.act(async () => {
        env.root.render(
          React.createElement(WorkspaceFileViewer, {
            catalog,
            fileName: "expired.pdf",
            mimeType: "application/pdf",
            url: "https://storage.googleapis.com/dokod-bucket/expired.pdf",
            variant: "embedded",
            fallback: React.createElement("div", { "data-testid": "pdf-fallback" }, "Failed"),
            onStateChange: (next) => {
              if (next.error) reportedErrors.push(next.error);
            },
          }),
        );
        await flushMicrotasks(10);
      });

      assert.equal(fetchCount, 1);
      assert.equal(capture.propsHistory.length, 0);
      assert.ok(env.host.querySelector('[data-testid="pdf-fallback"]'));
      assert.equal(reportedErrors.length, 1);
      assert.match(String(reportedErrors[0]), /HTTP 403/);
    } finally {
      await env.cleanup();
    }
  });

  it("reports RangeError when URL-only PDF exceeds memory budget so callers can show budget-exceeded UI", async () => {
    const env = installDomEnv();
    capture.propsHistory = [];
    globalThis.fetch = (async () => {
      return new Response(new Uint8Array(0), {
        status: 200,
        headers: {
          "content-type": "application/pdf",
          "content-length": String(101 * 1024 * 1024),
        },
      });
    }) as typeof fetch;

    const reportedErrors: unknown[] = [];

    try {
      const catalog = createTestCatalog();
      await React.act(async () => {
        env.root.render(
          React.createElement(WorkspaceFileViewer, {
            catalog,
            fileName: "huge.pdf",
            mimeType: "application/pdf",
            url: "https://storage.googleapis.com/dokod-bucket/huge.pdf",
            variant: "embedded",
            fallback: React.createElement("div", { "data-testid": "pdf-fallback" }, "Failed"),
            onStateChange: (next) => {
              if (next.error) reportedErrors.push(next.error);
            },
          }),
        );
        await flushMicrotasks(10);
      });

      assert.equal(capture.propsHistory.length, 0);
      assert.ok(env.host.querySelector('[data-testid="pdf-fallback"]'));
      assert.equal(reportedErrors.length, 1);
      assert.ok(
        reportedErrors[0] instanceof RangeError,
        "oversized PDF must report RangeError for DRIVE_PREVIEW_BUDGET_EXCEEDED mapping",
      );
    } finally {
      await env.cleanup();
    }
  });

  it("aborts in-flight PDF URL fetch on unmount without emitting error state", async () => {
    const env = installDomEnv();
    capture.propsHistory = [];
    let capturedSignal: AbortSignal | null = null;
    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
      capturedSignal = init?.signal ?? null;
      return new Promise<Response>((_resolve, reject) => {
        capturedSignal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    }) as typeof fetch;

    const reportedErrors: unknown[] = [];

    try {
      const catalog = createTestCatalog();
      await React.act(async () => {
        env.root.render(
          React.createElement(WorkspaceFileViewer, {
            catalog,
            fileName: "slow.pdf",
            mimeType: "application/pdf",
            url: "https://storage.googleapis.com/dokod-bucket/slow.pdf",
            variant: "embedded",
            onStateChange: (next) => {
              if (next.error) reportedErrors.push(next.error);
            },
          }),
        );
        await flushMicrotasks();
      });

      assert.ok(capturedSignal);
      assert.equal((capturedSignal as AbortSignal).aborted, false);

      await React.act(async () => {
        env.root.unmount();
        await flushMicrotasks();
      });

      assert.equal((capturedSignal as AbortSignal).aborted, true);
      assert.equal(reportedErrors.length, 0);
    } finally {
      await env.cleanup();
    }
  });

  it("preserves probePresetContent rejection for encrypted cached PDFs without fetching or mounting Flyfish", async () => {
    const env = installDomEnv();
    capture.propsHistory = [];
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      throw new Error("unexpected fetch for encrypted PDF");
    }) as typeof fetch;

    try {
      const catalog = createTestCatalog();
      const encryptedPdf = new TextEncoder().encode(
        "%PDF-1.7\n1 0 obj << /Encrypt 2 0 R >> endobj\n%%EOF\n",
      ).buffer;

      await React.act(async () => {
        env.root.render(
          React.createElement(WorkspaceFileViewer, {
            buffer: encryptedPdf,
            catalog,
            fileName: "secret.pdf",
            mimeType: "application/pdf",
            url: "https://storage.googleapis.com/dokod-bucket/secret.pdf",
            variant: "embedded",
            fallback: React.createElement("div", { "data-testid": "encrypted-fallback" }, "Unsupported"),
          }),
        );
        await flushMicrotasks();
      });

      assert.equal(fetchCount, 0);
      assert.equal(capture.propsHistory.length, 0);
      assert.ok(env.host.querySelector('[data-testid="encrypted-fallback"]'));
    } finally {
      await env.cleanup();
    }
  });

  it("leaves non-PDF Flyfish URL sources untouched (does not pre-fetch or strip url)", async () => {
    const env = installDomEnv();
    capture.propsHistory = [];
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      throw new Error("WorkspaceFileViewer must not pre-fetch non-PDF Flyfish URLs");
    }) as typeof fetch;

    try {
      const catalog = createTestCatalog();
      const docxUrl = "https://storage.googleapis.com/dokod-bucket/spec.docx";
      await React.act(async () => {
        env.root.render(
          React.createElement(WorkspaceFileViewer, {
            catalog,
            fileName: "spec.docx",
            url: docxUrl,
            variant: "embedded",
          }),
        );
        await flushMicrotasks();
      });

      assert.equal(fetchCount, 0);
      assert.ok(capture.propsHistory.length >= 1);
      const rendered = capture.propsHistory[0]!;
      assert.equal(rendered.url, docxUrl);
      assert.equal(rendered.buffer, undefined);
      assert.equal(rendered.type, undefined);
    } finally {
      await env.cleanup();
    }
  });

  it("renders fallback instead of a blank frame when Flyfish reports an error, and recovers on source change", async () => {
    const env = installDomEnv();
    capture.propsHistory = [];
    capture.emitError = new Error("CSP blocked decoder");
    const reportedErrors: unknown[] = [];

    try {
      const catalog = createTestCatalog();
      await React.act(async () => {
        env.root.render(
          React.createElement(WorkspaceFileViewer, {
            catalog,
            fileName: "broken.docx",
            url: "https://storage.googleapis.com/dokod-bucket/broken.docx",
            variant: "embedded",
            fallback: React.createElement("div", { "data-testid": "render-fallback" }, "Cannot preview"),
            onStateChange: (next) => {
              if (next.error) reportedErrors.push(next.error);
            },
          }),
        );
        await flushMicrotasks();
      });

      assert.equal(reportedErrors.length, 1);
      assert.ok(env.host.querySelector('[data-testid="render-fallback"]'));
      assert.equal(env.host.querySelector("[data-stub-flyfish]"), null);

      // Switching to a healthy source clears the failed fallback immediately.
      capture.emitError = null;
      await React.act(async () => {
        env.root.render(
          React.createElement(WorkspaceFileViewer, {
            catalog,
            fileName: "healthy.docx",
            url: "https://storage.googleapis.com/dokod-bucket/healthy.docx",
            variant: "embedded",
            fallback: React.createElement("div", { "data-testid": "render-fallback" }, "Cannot preview"),
          }),
        );
        await flushMicrotasks();
      });

      assert.equal(env.host.querySelector('[data-testid="render-fallback"]'), null);
      assert.ok(env.host.querySelector('[data-stub-flyfish="healthy.docx"]'));
    } finally {
      capture.emitError = null;
      await env.cleanup();
    }
  });
});
