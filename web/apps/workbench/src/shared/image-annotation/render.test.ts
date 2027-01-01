import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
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

const {
  exportAnnotatedImagePng,
  exportAnnotatedOriginalPng,
  isCrossOriginImageUrl,
  prewarmAnnotatedImageSource,
} = await import("./render.ts");

interface MockBitmap {
  readonly kind: "bitmap";
  readonly width: number;
  readonly height: number;
  closedCount: number;
  close(): void;
}

interface MockImageElement {
  readonly kind: "img";
  readonly complete: boolean;
  readonly naturalWidth: number;
  readonly naturalHeight: number;
  readonly tainted?: boolean;
}

function createMockBitmap(width = 1200, height = 800): MockBitmap {
  const bitmap: MockBitmap = {
    kind: "bitmap",
    width,
    height,
    closedCount: 0,
    close() {
      bitmap.closedCount += 1;
    },
  };
  return bitmap;
}

function createMockImageElement(options?: {
  complete?: boolean;
  naturalWidth?: number;
  naturalHeight?: number;
  tainted?: boolean;
}): MockImageElement {
  return {
    kind: "img",
    complete: options?.complete ?? true,
    naturalWidth: options?.naturalWidth ?? 1024,
    naturalHeight: options?.naturalHeight ?? 768,
    tainted: options?.tainted ?? false,
  };
}

interface CanvasHarness {
  readonly drawnSources: unknown[];
  readonly restore: () => void;
}

function installCanvasHarness(options?: {
  readonly onToBlob?: (source: unknown, canvas: { width: number; height: number }) => Promise<Blob | null> | Blob | null;
}): CanvasHarness {
  const previousDocument = globalThis.document;
  const drawnSources: unknown[] = [];

  const mockDocument = {
    createElement(tag: string) {
      assert.equal(tag, "canvas");
      let lastDrawn: unknown = null;
      const canvas = {
        width: 0,
        height: 0,
        getContext(type: string) {
          assert.equal(type, "2d");
          return {
            lineCap: "",
            lineJoin: "",
            strokeStyle: "",
            fillStyle: "",
            lineWidth: 1,
            font: "",
            textBaseline: "",
            textAlign: "",
            miterLimit: 10,
            save() {},
            restore() {},
            beginPath() {},
            closePath() {},
            moveTo() {},
            lineTo() {},
            quadraticCurveTo() {},
            arc() {},
            rect() {},
            roundRect() {},
            fill() {},
            stroke() {},
            strokeText() {},
            fillText() {},
            drawImage(source: unknown) {
              lastDrawn = source;
              drawnSources.push(source);
            },
          };
        },
        toBlob(callback: (blob: Blob | null) => void, mimeType?: string) {
          assert.equal(mimeType, "image/png");
          if (
            lastDrawn &&
            typeof lastDrawn === "object" &&
            "tainted" in lastDrawn &&
            (lastDrawn as MockImageElement).tainted
          ) {
            throw new DOMException(
              "The canvas has been tainted by cross-origin data.",
              "SecurityError",
            );
          }
          if (options?.onToBlob) {
            const result = options.onToBlob(lastDrawn, canvas);
            if (result && typeof (result as Promise<Blob | null>).then === "function") {
              void (result as Promise<Blob | null>).then((blob) => callback(blob));
              return;
            }
            callback(result as Blob | null);
            return;
          }
          callback(new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }));
        },
      };
      return canvas;
    },
  };

  Object.defineProperty(globalThis, "document", {
    value: mockDocument,
    configurable: true,
    writable: true,
  });

  return {
    drawnSources,
    restore() {
      if (previousDocument === undefined) {
        delete (globalThis as { document?: unknown }).document;
      } else {
        Object.defineProperty(globalThis, "document", {
          value: previousDocument,
          configurable: true,
          writable: true,
        });
      }
    },
  };
}

const SAMPLE_ITEMS = [
  {
    id: "rect-1",
    kind: "rect" as const,
    color: "#C24D4F",
    start: { x: 0.1, y: 0.1 },
    end: { x: 0.5, y: 0.5 },
  },
];

const originalFetch = globalThis.fetch;
const originalCreateImageBitmap = globalThis.createImageBitmap;
let activeCleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of activeCleanups.splice(0).reverse()) {
    fn();
  }
  globalThis.fetch = originalFetch;
  if (originalCreateImageBitmap === undefined) {
    delete (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
  } else {
    globalThis.createImageBitmap = originalCreateImageBitmap;
  }
});

describe("isCrossOriginImageUrl", () => {
  it("classifies same-origin, blob, data, and cross-origin URLs accurately", () => {
    const origin = "https://app.dokod.ai";
    assert.equal(isCrossOriginImageUrl("", origin), false);
    assert.equal(isCrossOriginImageUrl("/v1/drive/files/123", origin), false);
    assert.equal(isCrossOriginImageUrl("https://app.dokod.ai/v1/drive/files/123", origin), false);
    assert.equal(isCrossOriginImageUrl("blob:https://app.dokod.ai/abc-123", origin), false);
    assert.equal(isCrossOriginImageUrl("data:image/png;base64,AAAA", origin), false);
    assert.equal(isCrossOriginImageUrl("//app.dokod.ai/img.png", origin), false);

    assert.equal(isCrossOriginImageUrl("https://cdn.example.com/photo.png", origin), true);
    assert.equal(isCrossOriginImageUrl("http://app.dokod.ai/photo.png", origin), true);
    assert.equal(isCrossOriginImageUrl("//cdn.example.com/photo.png", origin), true);
  });
});

describe("exportAnnotatedImagePng", () => {
  it("reuses a loaded, untainted imageElement directly with zero network fetches", async () => {
    const canvasHarness = installCanvasHarness();
    activeCleanups.push(canvasHarness.restore);

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("fetch must not be called when imageElement is reusable");
    }) as typeof fetch;

    const imgEl = createMockImageElement({ complete: true, naturalWidth: 1600, naturalHeight: 900 });
    const file = await exportAnnotatedImagePng({
      imageUrl: "https://app.dokod.ai/v1/resources/img-1",
      baseOrigin: "https://app.dokod.ai",
      imageElement: imgEl as unknown as HTMLImageElement,
      fileName: "screenshot.png",
      items: SAMPLE_ITEMS,
    });

    assert.equal(fetchCalls, 0);
    assert.equal(canvasHarness.drawnSources.length, 1);
    assert.equal(canvasHarness.drawnSources[0], imgEl);
    assert.equal(file.name, "screenshot-annotated.png");
    assert.equal(file.type, "image/png");
    assert.ok(file.size > 0);
  });

  it("falls back to CORS fetch when imageElement taints the canvas with SecurityError", async () => {
    const canvasHarness = installCanvasHarness();
    activeCleanups.push(canvasHarness.restore);

    const fetchedCalls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const bitmap = createMockBitmap(2000, 1200);
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchedCalls.push({ url: String(input), init });
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    }) as typeof fetch;
    globalThis.createImageBitmap = (async () => bitmap as unknown as ImageBitmap) as typeof createImageBitmap;

    const taintedImg = createMockImageElement({
      complete: true,
      naturalWidth: 2000,
      naturalHeight: 1200,
      tainted: true,
    });

    const file = await exportAnnotatedImagePng({
      imageUrl: "https://cdn.example.com/captures/shot.png",
      baseOrigin: "https://app.dokod.ai",
      imageElement: taintedImg as unknown as HTMLImageElement,
      fileName: "shot.jpg",
      items: SAMPLE_ITEMS,
    });

    assert.equal(fetchedCalls.length, 1);
    assert.equal(fetchedCalls[0]!.url, "https://cdn.example.com/captures/shot.png");
    assert.equal(fetchedCalls[0]!.init?.mode, "cors");
    assert.equal(fetchedCalls[0]!.init?.credentials, "omit");
    assert.equal(canvasHarness.drawnSources.length, 2);
    assert.equal(canvasHarness.drawnSources[0], taintedImg);
    assert.equal(canvasHarness.drawnSources[1], bitmap);
    assert.equal(bitmap.closedCount, 1);
    assert.equal(file.name, "shot-annotated.png");
  });

  it("falls back to fallbackImageUrl when primary CORS fetch fails and imageElement is unavailable", async () => {
    const canvasHarness = installCanvasHarness();
    activeCleanups.push(canvasHarness.restore);

    const attemptedUrls: string[] = [];
    const bitmap = createMockBitmap(1600, 1000);
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      attemptedUrls.push(url);
      if (url.includes("primary")) {
        return new Response(null, { status: 403 });
      }
      return new Response(new Uint8Array([9, 8, 7]), { status: 200 });
    }) as typeof fetch;
    globalThis.createImageBitmap = (async () => bitmap as unknown as ImageBitmap) as typeof createImageBitmap;

    const incompleteImg = createMockImageElement({ complete: false, naturalWidth: 0, naturalHeight: 0 });
    const file = await exportAnnotatedImagePng({
      imageUrl: "https://s3.example.com/primary.png",
      fallbackImageUrl: "https://cdn.example.com/preview.png",
      baseOrigin: "https://app.dokod.ai",
      imageElement: incompleteImg as unknown as HTMLImageElement,
      fileName: "preview.webp",
      items: SAMPLE_ITEMS,
    });

    assert.deepEqual(attemptedUrls, [
      "https://s3.example.com/primary.png",
      "https://cdn.example.com/preview.png",
    ]);
    assert.equal(canvasHarness.drawnSources.length, 1);
    assert.equal(canvasHarness.drawnSources[0], bitmap);
    assert.equal(bitmap.closedCount, 1);
    assert.equal(file.name, "preview-annotated.png");
  });
});

describe("prewarmAnnotatedImageSource", () => {
  it("skips prewarming for same-origin, blob, and data URLs", () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(new Uint8Array([1]), { status: 200 });
    }) as typeof fetch;

    const sameOrigin = prewarmAnnotatedImageSource({
      imageUrl: "https://app.dokod.ai/v1/resources/1",
      fallbackImageUrl: "/v1/resources/1-thumb",
      baseOrigin: "https://app.dokod.ai",
    });
    const blobHandle = prewarmAnnotatedImageSource({
      imageUrl: "blob:https://app.dokod.ai/uuid-1",
      baseOrigin: "https://app.dokod.ai",
    });
    const dataHandle = prewarmAnnotatedImageSource({
      imageUrl: "data:image/png;base64,AAAA",
      baseOrigin: "https://app.dokod.ai",
    });

    assert.equal(sameOrigin, null);
    assert.equal(blobHandle, null);
    assert.equal(dataHandle, null);
    assert.equal(fetchCalls, 0);
  });

  it("prewarms cross-origin images for zero-wait export and closes bitmap on dispose", async () => {
    const canvasHarness = installCanvasHarness();
    activeCleanups.push(canvasHarness.restore);

    let fetchCalls = 0;
    const bitmap = createMockBitmap(2400, 1600);
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls += 1;
      assert.equal(init?.mode, "cors");
      assert.equal(init?.credentials, "omit");
      assert.ok(init?.signal instanceof AbortSignal);
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    }) as typeof fetch;
    globalThis.createImageBitmap = (async () => bitmap as unknown as ImageBitmap) as typeof createImageBitmap;

    const prewarmer = prewarmAnnotatedImageSource({
      imageUrl: "https://cdn.example.com/diagram.png",
      baseOrigin: "https://app.dokod.ai",
    });
    assert.ok(prewarmer);
    activeCleanups.push(() => prewarmer.dispose());

    // Wait for background prewarm to finish before user clicks "Add to chat".
    const readyCheck = await prewarmer.acquire();
    assert.ok(readyCheck);
    readyCheck.release();
    assert.equal(fetchCalls, 1);

    const taintedImg = createMockImageElement({ tainted: true });
    const file = await exportAnnotatedImagePng({
      imageUrl: "https://cdn.example.com/diagram.png",
      baseOrigin: "https://app.dokod.ai",
      imageElement: taintedImg as unknown as HTMLImageElement,
      prewarmedSource: prewarmer,
      fileName: "diagram.png",
      items: SAMPLE_ITEMS,
    });

    // Zero extra network requests and zero wasted tainted canvas draws.
    assert.equal(fetchCalls, 1);
    assert.equal(canvasHarness.drawnSources.length, 1);
    assert.equal(canvasHarness.drawnSources[0], bitmap);
    assert.equal(bitmap.closedCount, 0);
    assert.equal(file.name, "diagram-annotated.png");

    // Unmount cleanup closes bitmap exactly once.
    prewarmer.dispose();
    prewarmer.dispose();
    assert.equal(bitmap.closedCount, 1);
    assert.equal(prewarmer.acquireReady(), null);
  });

  it("reuses an in-flight prewarm without duplicate fetches when export starts early", async () => {
    const canvasHarness = installCanvasHarness();
    activeCleanups.push(canvasHarness.restore);

    let fetchCalls = 0;
    let resolveFetch!: (response: Response) => void;
    const bitmap = createMockBitmap(1800, 1200);
    globalThis.fetch = (() => {
      fetchCalls += 1;
      return new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      });
    }) as typeof fetch;
    globalThis.createImageBitmap = (async () => bitmap as unknown as ImageBitmap) as typeof createImageBitmap;

    const prewarmer = prewarmAnnotatedImageSource({
      imageUrl: "https://cdn.example.com/early-click.png",
      baseOrigin: "https://app.dokod.ai",
    });
    assert.ok(prewarmer);
    activeCleanups.push(() => prewarmer.dispose());

    const taintedImg = createMockImageElement({ tainted: true });
    const exportPromise = exportAnnotatedImagePng({
      imageUrl: "https://cdn.example.com/early-click.png",
      baseOrigin: "https://app.dokod.ai",
      imageElement: taintedImg as unknown as HTMLImageElement,
      prewarmedSource: prewarmer,
      fileName: "early-click.png",
      items: SAMPLE_ITEMS,
    });

    // Finish the single in-flight prewarm fetch.
    resolveFetch(new Response(new Uint8Array([4, 5, 6]), { status: 200 }));
    const file = await exportPromise;

    assert.equal(fetchCalls, 1);
    assert.equal(file.name, "early-click-annotated.png");
    assert.equal(bitmap.closedCount, 0);

    prewarmer.dispose();
    assert.equal(bitmap.closedCount, 1);
  });

  it("aborts in-flight fetch on dispose and closes bitmap immediately if decode finishes late", async () => {
    let observedSignal: AbortSignal | undefined;
    let resolveBitmap!: (bitmap: ImageBitmap) => void;
    const lateBitmap = createMockBitmap(1200, 900);

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      observedSignal = init?.signal ?? undefined;
      return new Response(new Uint8Array([7, 8, 9]), { status: 200 });
    }) as typeof fetch;
    globalThis.createImageBitmap = (() =>
      new Promise<ImageBitmap>((resolve) => {
        resolveBitmap = resolve;
      })) as typeof createImageBitmap;

    const prewarmer = prewarmAnnotatedImageSource({
      imageUrl: "https://cdn.example.com/cancelled.png",
      baseOrigin: "https://app.dokod.ai",
    });
    assert.ok(prewarmer);

    // Wait a microtask turn so fetch resolves and createImageBitmap is pending.
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(observedSignal);
    assert.equal(observedSignal.aborted, false);

    // Dispose before createImageBitmap resolves.
    prewarmer.dispose();
    assert.equal(observedSignal.aborted, true);

    // Resolving decode after dispose must immediately close the bitmap to prevent leaks.
    resolveBitmap(lateBitmap as unknown as ImageBitmap);
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(lateBitmap.closedCount, 1);
    assert.equal(await prewarmer.acquire(), null);
  });

  it("defers bitmap.close() until an in-progress export finishes using the prewarmed source", async () => {
    let resolveBlob!: (blob: Blob | null) => void;
    const canvasHarness = installCanvasHarness({
      onToBlob: () =>
        new Promise<Blob | null>((resolve) => {
          resolveBlob = resolve;
        }),
    });
    activeCleanups.push(canvasHarness.restore);

    const bitmap = createMockBitmap(1400, 900);
    globalThis.fetch = (async () =>
      new Response(new Uint8Array([1, 2, 3]), { status: 200 })) as typeof fetch;
    globalThis.createImageBitmap = (async () => bitmap as unknown as ImageBitmap) as typeof createImageBitmap;

    const prewarmer = prewarmAnnotatedImageSource({
      imageUrl: "https://cdn.example.com/in-use.png",
      baseOrigin: "https://app.dokod.ai",
    });
    assert.ok(prewarmer);

    const ready = await prewarmer.acquire();
    assert.ok(ready);
    ready.release();

    const exportPromise = exportAnnotatedImagePng({
      imageUrl: "https://cdn.example.com/in-use.png",
      baseOrigin: "https://app.dokod.ai",
      prewarmedSource: prewarmer,
      fileName: "in-use.png",
      items: SAMPLE_ITEMS,
    });

    // Dispose while canvas.toBlob is still pending.
    prewarmer.dispose();
    assert.equal(bitmap.closedCount, 0);

    resolveBlob(new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }));
    const file = await exportPromise;
    assert.equal(file.name, "in-use-annotated.png");
    assert.equal(bitmap.closedCount, 1);
  });
});

describe("exportAnnotatedOriginalPng", () => {
  it("loads a blob: image as the page may, in its own size, and leaves its URL alone", async () => {
    const sizes: Array<[number, number]> = [];
    const harness = installCanvasHarness({
      onToBlob: (_source, canvas) => {
        sizes.push([canvas.width, canvas.height]);
        return new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
      },
    });
    activeCleanups.push(() => harness.restore());
    const previousImage = globalThis.Image;
    activeCleanups.push(() => { globalThis.Image = previousImage; });
    const loaded: string[] = [];
    globalThis.Image = class {
      src = "";
      naturalWidth = 4000;
      naturalHeight = 3000;
      async decode() { loaded.push(this.src); }
    } as unknown as typeof Image;
    // The page CSP refuses this.
    globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };

    const url = URL.createObjectURL(new Blob(["picture"]));
    activeCleanups.push(() => URL.revokeObjectURL(url));
    const file = await exportAnnotatedOriginalPng({ imageUrl: url, fileName: "photo.jpg", items: SAMPLE_ITEMS });

    assert.equal(file.name, "photo-annotated.png");
    assert.deepEqual(loaded, [url]);
    assert.deepEqual(sizes, [[4000, 3000]]);
    assert.equal(await (await originalFetch(url)).text(), "picture");
  });
});
