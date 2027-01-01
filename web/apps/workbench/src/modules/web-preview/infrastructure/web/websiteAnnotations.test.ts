import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const { transformSync } = createRequire(
  new URL("../../../../../../package.json", import.meta.url),
)("esbuild") as typeof import("esbuild");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [
        `${base.href}.ts`,
        `${base.href}.tsx`,
        `${base.href}/index.ts`,
        `${base.href}/index.tsx`,
      ]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && (url.endsWith(".ts") || url.endsWith(".tsx"))) {
      const filePath = fileURLToPath(url);
      const { code } = transformSync(readFileSync(filePath, "utf8"), {
        loader: url.endsWith(".tsx") ? "tsx" : "ts",
        format: "esm",
        target: "es2022",
        sourcefile: filePath,
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { createWebsiteAnnotationsPort } = await import("./websiteAnnotations.ts");
const { WebsiteAnnotationError } = await import("../../domain/annotations.ts");

const WORKBENCH_ORIGIN = "https://app.dokod.example";
const VIEWPORT = { width: 800, height: 600, scrollX: 0, scrollY: 0, devicePixelRatio: 1 };
const RECT_SELECTION = { type: "rectangle" as const, rect: { x: 10, y: 20, width: 100, height: 80 } };

type SnapshotResource = { id: string; kind: "image" | "font"; url: string };

function createFakeSourceWindow(resources: SnapshotResource[], released: string[][]): Window {
  return {
    postMessage(data: unknown, _origin: string, transfer?: Transferable[]) {
      const msg = data as { kind?: string; role?: string };
      if (msg?.kind !== "connect" || msg.role !== "source" || !transfer?.[0]) return;
      const port = transfer[0] as MessagePort;
      port.onmessage = (event: MessageEvent) => {
        const req = event.data as { kind?: string; requestId?: string; layoutTokens?: string[] };
        if (req.kind === "snapshot") {
          port.postMessage({
            kind: "result",
            requestId: req.requestId,
            data: {
              documentId: "doc-1",
              layoutToken: "tok-1",
              pagePath: "/demo.html",
              selection: RECT_SELECTION,
              viewport: VIEWPORT,
              snapshot: {
                root: {
                  type: "element", tag: "html", svg: false, attributes: {}, style: {},
                  before: null, after: null, scrollLeft: 0, scrollTop: 0, children: [],
                },
                resources,
                fontFaces: [],
                viewport: VIEWPORT,
              },
            },
          });
        } else if (req.kind === "release" && Array.isArray(req.layoutTokens)) {
          released.push(req.layoutTokens);
        } else if (req.kind === "disconnect") {
          port.close();
        }
      };
      port.start();
      port.postMessage({ kind: "ready", role: "source", documentId: "doc-1", viewport: VIEWPORT });
    },
  } as unknown as Window;
}

function installHostEnv() {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const mountedSrcs: string[] = [];
  const renderCalls: Array<Record<string, unknown>> = [];

  (globalThis as { window?: unknown }).window = { location: { origin: WORKBENCH_ORIGIN } };
  (globalThis as { document?: unknown }).document = {
    createElement(tag: string) {
      assert.equal(tag, "iframe");
      const loadListeners: Array<() => void> = [];
      return {
        src: "",
        style: { cssText: "" },
        referrerPolicy: "",
        setAttribute() {},
        addEventListener(type: string, listener: () => void) {
          if (type === "load") loadListeners.push(listener);
        },
        removeEventListener(type: string, listener: () => void) {
          if (type !== "load") return;
          const idx = loadListeners.indexOf(listener);
          if (idx >= 0) loadListeners.splice(idx, 1);
        },
        remove() {},
        _fireLoad() {
          for (const listener of [...loadListeners]) listener();
        },
        contentWindow: {
          postMessage(data: unknown, _origin: string, transfer?: Transferable[]) {
            const msg = data as { kind?: string; role?: string };
            if (msg?.kind !== "connect" || msg.role !== "renderer" || !transfer?.[0]) return;
            const port = transfer[0] as MessagePort;
            port.onmessage = (event: MessageEvent) => {
              const req = event.data as Record<string, unknown>;
              if (req.kind === "render") {
                renderCalls.push(req);
                const bytes = new Uint8Array([137, 80, 78, 71]).buffer;
                port.postMessage(
                  { kind: "result", requestId: req.requestId, data: { bytes, width: 100, height: 80, mimeType: "image/png" } },
                  [bytes],
                );
              } else if (req.kind === "disconnect") {
                port.close();
              }
            };
            port.start();
            port.postMessage({ kind: "ready", role: "renderer" });
          },
        } as unknown as Window,
      };
    },
    body: {
      append(frame: { src: string; _fireLoad(): void }) {
        mountedSrcs.push(frame.src);
        queueMicrotask(() => frame._fireLoad());
      },
    },
  };

  return {
    mountedSrcs,
    renderCalls,
    restore() {
      (globalThis as { window?: unknown }).window = originalWindow;
      (globalThis as { document?: unknown }).document = originalDocument;
    },
  };
}

describe("createWebsiteAnnotationsPort capture boundary", () => {
  let restoreEnv: (() => void) | null = null;

  afterEach(() => {
    restoreEnv?.();
    restoreEnv = null;
  });

  async function runCapture(options: {
    frameSrc: string;
    opaqueOrigin?: boolean;
    rendererUrl?: string;
    resources: SnapshotResource[];
  }) {
    const released: string[][] = [];
    const env = installHostEnv();
    restoreEnv = env.restore;
    const connection = await createWebsiteAnnotationsPort().connect({
      frame: {
        src: options.frameSrc,
        contentWindow: createFakeSourceWindow(options.resources, released),
      } as unknown as HTMLIFrameElement,
      opaqueOrigin: options.opaqueOrigin,
      rendererUrl: options.rendererUrl,
      signal: new AbortController().signal,
      onInvalidate: () => {},
    });
    return { connection, env, released };
  }

  it("rejects snapshot resources from opaque-origin HTML previews without mounting capture.html", async () => {
    const { connection, env, released } = await runCapture({
      frameSrc: `${WORKBENCH_ORIGIN}/file-preview.html#id=1`,
      opaqueOrigin: true,
      rendererUrl: "/annotation-assets/capture.html",
      resources: [{ id: "r1", kind: "image", url: `${WORKBENCH_ORIGIN}/v1/account/avatar` }],
    });
    try {
      await assert.rejects(
        () => connection.capture(RECT_SELECTION, new AbortController().signal),
        (error: unknown) => error instanceof WebsiteAnnotationError && error.code === "INVALID_RESPONSE",
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(env.mountedSrcs, []);
      assert.equal(env.renderCalls.length, 0);
      assert.deepEqual(released, [["tok-1"]]);
    } finally {
      connection.dispose();
    }
  });

  it("rejects snapshot resources when rendererUrl shares the workbench origin", async () => {
    const { connection, env, released } = await runCapture({
      frameSrc: "https://preview.example/page",
      rendererUrl: "/annotation-assets/capture.html",
      resources: [{ id: "r1", kind: "image", url: `${WORKBENCH_ORIGIN}/v1/account/avatar` }],
    });
    try {
      await assert.rejects(
        () => connection.capture(RECT_SELECTION, new AbortController().signal),
        (error: unknown) => error instanceof WebsiteAnnotationError && error.code === "INVALID_RESPONSE",
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(env.mountedSrcs, []);
      assert.deepEqual(released, [["tok-1"]]);
    } finally {
      connection.dispose();
    }
  });

  it("allows opaque-origin HTML captures when snapshot.resources is empty", async () => {
    const { connection, env, released } = await runCapture({
      frameSrc: `${WORKBENCH_ORIGIN}/file-preview.html#id=1`,
      opaqueOrigin: true,
      rendererUrl: "/annotation-assets/capture.html",
      resources: [],
    });
    try {
      const result = await connection.capture(RECT_SELECTION, new AbortController().signal);
      assert.equal(result.type, "image");
      assert.equal(env.mountedSrcs.length, 1);
      assert.equal(env.renderCalls.length, 1);
      assert.deepEqual(released, []);
    } finally {
      connection.dispose();
    }
  });

  it("allows cross-origin website preview captures with preview-origin resources", async () => {
    const { connection, env } = await runCapture({
      frameSrc: "https://preview.example/page",
      resources: [{ id: "r1", kind: "image", url: "https://preview.example/logo.png" }],
    });
    try {
      const result = await connection.capture(RECT_SELECTION, new AbortController().signal);
      assert.equal(result.type, "image");
      assert.deepEqual(env.mountedSrcs, [
        `https://preview.example/__cloud_annotations/capture.html?parent=${encodeURIComponent(WORKBENCH_ORIGIN)}`,
      ]);
      assert.equal(env.renderCalls.length, 1);
    } finally {
      connection.dispose();
    }
  });
});
