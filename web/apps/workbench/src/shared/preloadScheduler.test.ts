import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const LOCAL_CACHE_STUB_URL =
  "data:text/javascript,export function onLocalReadCacheCleared(){return () => {};}";

type DownloadHandler = (
  url: string,
  options?: { signal?: AbortSignal },
) => Promise<Response>;

let currentDownloadHandler: DownloadHandler = async () =>
  new Response("ok", { status: 200 });

(globalThis as Record<string, unknown>).__testDownloadFileContent = (
  url: string,
  options?: { signal?: AbortSignal },
) => currentDownloadHandler(url, options);

const TRANSFERS_STUB_URL =
  "data:text/javascript,export function downloadFileContent(url, options){return globalThis.__testDownloadFileContent(url, options);}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@dokod/sdk/transfers") {
      return { url: TRANSFERS_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/localReadCache")) {
      return { url: LOCAL_CACHE_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return {
            url: pathToFileURL(fileURLToPath(candidate)).href,
            shortCircuit: true,
          };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  PreloadScheduler,
  preemptAllIdlePreloads,
  registerIdlePreemptor,
} = await import("./preloadScheduler.ts");
const {
  awaitInFlightFileContent,
  clearFileContentPreloadCache,
  hasInFlightFileContent,
  peekCachedFileContent,
  prefetchFileContent,
} = await import("./fileContentPreloadCache.ts");
const {
  clearImagePreloadCache,
  isImageDecoded,
  preloadChatImageUrl,
} = await import("./chat/imagePreloadCache.ts");

function withTimeout<T>(promise: Promise<T>, label: string, ms = 500): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timed out waiting for ${label}`)),
      ms,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

describe("PreloadScheduler microtask settlement ordering", () => {
  it("removes active task before invoking onSettled so immediate retry enqueues cleanly", async () => {
    const scheduler = new PreloadScheduler({ maxConcurrent: 1 });
    const runs: number[] = [];
    let resolveFirst!: () => void;
    let resolveSecondDone!: () => void;
    const secondDone = new Promise<void>((r) => {
      resolveSecondDone = r;
    });

    const firstEnqueued = scheduler.enqueue({
      key: "doc-1",
      priority: "intent",
      run: () =>
        new Promise<void>((resolve) => {
          runs.push(1);
          resolveFirst = resolve;
        }),
      onSettled: () => {
        assert.equal(scheduler.getStats().active, 0);
        const retryEnqueued = scheduler.enqueue({
          key: "doc-1",
          priority: "high",
          run: async () => {
            runs.push(2);
          },
          onSettled: () => {
            resolveSecondDone();
          },
        });
        assert.equal(retryEnqueued, true);
      },
    });

    assert.equal(firstEnqueued, true);
    assert.deepEqual(runs, [1]);
    resolveFirst();
    await withTimeout(secondDone, "immediate retry after onSettled");
    assert.deepEqual(runs, [1, 2]);
    assert.equal(scheduler.getStats().active, 0);
  });

  it("supports synchronous finishTask release so same-tick retry after abort succeeds", async () => {
    const scheduler = new PreloadScheduler({ maxConcurrent: 1 });
    const runs: number[] = [];
    let triggerFinish!: () => void;

    assert.equal(
      scheduler.enqueue({
        key: "img-1",
        priority: "intent",
        run: (_signal, finishTask) =>
          new Promise<void>((resolve) => {
            runs.push(1);
            triggerFinish = () => {
              finishTask();
              resolve();
            };
          }),
      }),
      true,
    );

    triggerFinish();
    assert.equal(scheduler.getStats().active, 0);

    let doneSecond!: () => void;
    const secondPromise = new Promise<void>((r) => {
      doneSecond = r;
    });
    assert.equal(
      scheduler.enqueue({
        key: "img-1",
        priority: "high",
        run: async () => {
          runs.push(2);
          doneSecond();
        },
      }),
      true,
    );
    await withTimeout(secondPromise, "same-tick retry after finishTask");
    assert.deepEqual(runs, [1, 2]);
  });

  it("does not double-preempt queued idle tasks during high-priority work and resumes them once high completes", async () => {
    const scheduler = new PreloadScheduler({ maxConcurrent: 2 });
    const started: string[] = [];
    const aborted: string[] = [];
    const resolvers = new Map<string, () => void>();

    const enqueueIdle = (key: string) =>
      scheduler.enqueue({
        key,
        priority: "idle",
        run: (preemptSignal, finishTask) =>
          new Promise<void>((resolve) => {
            started.push(key);
            const onAbort = () => {
              aborted.push(key);
              finishTask();
              resolve();
            };
            preemptSignal.addEventListener("abort", onAbort, { once: true });
            resolvers.set(key, () => {
              preemptSignal.removeEventListener("abort", onAbort);
              resolve();
            });
          }),
      });

    enqueueIdle("i1");
    enqueueIdle("i2");
    enqueueIdle("i3");
    enqueueIdle("i4");
    assert.deepEqual(started, ["i1", "i2"]);
    assert.deepEqual(scheduler.getStats().queuedKeys, ["i3", "i4"]);

    let finishHigh!: () => void;
    scheduler.enqueue({
      key: "high-1",
      priority: "high",
      run: () =>
        new Promise<void>((resolve) => {
          started.push("high-1");
          finishHigh = resolve;
        }),
    });

    // Active idle tasks i1/i2 were preempted, and queued i3/i4 MUST NOT start while high-1 is active.
    assert.deepEqual(aborted, ["i1", "i2"]);
    assert.deepEqual(started, ["i1", "i2", "high-1"]);
    assert.deepEqual(scheduler.getStats().queuedKeys, ["i3", "i4"]);

    // Once high-1 finishes, queued idle tasks i3/i4 automatically resume.
    finishHigh();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(started, ["i1", "i2", "high-1", "i3", "i4"]);
    resolvers.get("i3")?.();
    resolvers.get("i4")?.();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(scheduler.getStats().active, 0);
  });

  it("never hangs peer scheduler idle queue when preemptAllIdlePreloads runs after synchronous high completion", async () => {
    const imageLike = new PreloadScheduler({ maxIdle: 1 });
    const fileLike = new PreloadScheduler({ maxConcurrent: 1 });
    const unregisterImage = registerIdlePreemptor(() => imageLike.preemptIdle());
    const unregisterFile = registerIdlePreemptor(() => fileLike.preemptIdle());
    try {
      const started: string[] = [];
      let resolveFile2!: () => void;
      const file2Done = new Promise<void>((r) => {
        resolveFile2 = r;
      });

      fileLike.enqueue({
        key: "file-1",
        priority: "idle",
        run: (preemptSignal, finishTask) =>
          new Promise<void>((resolve) => {
            started.push("file-1");
            preemptSignal.addEventListener(
              "abort",
              () => {
                finishTask();
                resolve();
              },
              { once: true },
            );
          }),
      });
      fileLike.enqueue({
        key: "file-2",
        priority: "idle",
        run: async () => {
          started.push("file-2");
          resolveFile2();
        },
      });
      assert.deepEqual(started, ["file-1"]);
      assert.deepEqual(fileLike.getStats().queuedKeys, ["file-2"]);

      // High task finishes synchronously (globalActiveHighTasks returns to 0) BEFORE preemptAllIdlePreloads().
      imageLike.enqueue({
        key: "img-high",
        priority: "high",
        run: (_signal, finishTask) => {
          started.push("img-high");
          finishTask();
          return Promise.resolve();
        },
      });
      preemptAllIdlePreloads();

      await withTimeout(file2Done, "peer queued idle task after synchronous high completion");
      assert.deepEqual(started, ["file-1", "img-high", "file-2"]);
      assert.equal(fileLike.getStats().active, 0);
      assert.equal(fileLike.getStats().queued, 0);
    } finally {
      imageLike.clear();
      fileLike.clear();
      unregisterImage();
      unregisterFile();
    }
  });

  it("defers ordinary idle enqueue/drain on peer scheduler while another scheduler runs a high task", async () => {
    const schedulerA = new PreloadScheduler({ maxConcurrent: 1 });
    const schedulerB = new PreloadScheduler({ maxConcurrent: 1 });
    try {
      const started: string[] = [];
      let finishHigh!: () => void;
      let finishPeerIdle!: () => void;
      const peerIdleStarted = new Promise<void>((r) => {
        finishPeerIdle = r;
      });

      schedulerA.enqueue({
        key: "high-a",
        priority: "high",
        run: () =>
          new Promise<void>((resolve) => {
            started.push("high-a");
            finishHigh = resolve;
          }),
      });

      // Ordinary idle enqueue on schedulerB must NOT start while schedulerA has active high work.
      schedulerB.enqueue({
        key: "idle-b",
        priority: "idle",
        run: async () => {
          started.push("idle-b");
          finishPeerIdle();
        },
      });
      assert.deepEqual(started, ["high-a"]);
      assert.deepEqual(schedulerB.getStats().queuedKeys, ["idle-b"]);

      finishHigh();
      await withTimeout(peerIdleStarted, "peer idle drain after high task completes");
      assert.deepEqual(started, ["high-a", "idle-b"]);
    } finally {
      schedulerA.clear();
      schedulerB.clear();
    }
  });
});

describe("fileContentPreloadCache retry and enqueue rollback", () => {
  it("does not hang when retrying the same key immediately in a microtask after download failure", async () => {
    clearFileContentPreloadCache();
    let calls = 0;
    currentDownloadHandler = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("upstream error", { status: 500 });
      }
      return new Response("hello world", { status: 200 });
    };

    const url = "https://cdn.example.com/report.md";
    const firstOk = await withTimeout(
      prefetchFileContent({
        url,
        cacheKey: "resource:r1",
        fileName: "report.md",
        mimeType: "text/markdown",
        priority: "intent",
      }),
      "first failed prefetch",
    );
    assert.equal(firstOk, false);

    // Retry immediately in the microtask continuation of the failed promise.
    const secondOk = await withTimeout(
      prefetchFileContent({
        url,
        cacheKey: "resource:r1",
        fileName: "report.md",
        mimeType: "text/markdown",
        priority: "high",
      }),
      "immediate microtask retry after failure",
    );
    assert.equal(secondOk, true);
    assert.equal(calls, 2);

    const cached = peekCachedFileContent(url, "resource:r1");
    assert.ok(cached);
    assert.equal(new TextDecoder().decode(cached), "hello world");
  });

  it("does not hang when retrying synchronously right after callerSignal.abort()", async () => {
    clearFileContentPreloadCache();
    let calls = 0;
    currentDownloadHandler = async (_url, options) => {
      calls += 1;
      if (calls === 1) {
        return await new Promise<Response>((_resolve, reject) => {
          options?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
      }
      return new Response("recovered", { status: 200 });
    };

    const url = "https://cdn.example.com/spec.txt";
    const ac = new AbortController();
    const first = prefetchFileContent({
      url,
      cacheKey: "resource:r2",
      fileName: "spec.txt",
      mimeType: "text/plain",
      priority: "intent",
      signal: ac.signal,
    });

    ac.abort();
    const second = prefetchFileContent({
      url,
      cacheKey: "resource:r2",
      fileName: "spec.txt",
      mimeType: "text/plain",
      priority: "high",
    });

    const [firstOk, secondOk] = await withTimeout(
      Promise.all([first, second]),
      "abort + immediate retry",
    );
    assert.equal(firstOk, false);
    assert.equal(secondOk, true);
    assert.equal(calls, 2);
    const cached = peekCachedFileContent(url, "resource:r2");
    assert.ok(cached);
    assert.equal(new TextDecoder().decode(cached), "recovered");
  });

  it("rolls back in-flight state and leaves direct viewer path unblocked if scheduler.enqueue returns false", async () => {
    clearFileContentPreloadCache();
    const originalEnqueue = PreloadScheduler.prototype.enqueue;
    PreloadScheduler.prototype.enqueue = () => false;
    try {
      const url = "https://cdn.example.com/blocked.md";
      const ok = await withTimeout(
        prefetchFileContent({
          url,
          cacheKey: "resource:blocked",
          fileName: "blocked.md",
          mimeType: "text/markdown",
          priority: "high",
        }),
        "enqueue() === false rollback",
      );
      assert.equal(ok, false);
      assert.equal(hasInFlightFileContent(url, "resource:blocked"), false);
      const joined = await withTimeout(
        awaitInFlightFileContent(url, undefined, "resource:blocked"),
        "awaitInFlightFileContent after rollback",
      );
      assert.equal(joined, null);
    } finally {
      PreloadScheduler.prototype.enqueue = originalEnqueue;
    }
  });

  it("immediately withdraws a queued file prefetch on abort so same-key retry starts a real download", async () => {
    clearFileContentPreloadCache();
    const pendingResolvers = new Map<string, (response: Response) => void>();
    const requestedUrls: string[] = [];
    currentDownloadHandler = async (url, options) => {
      requestedUrls.push(url);
      if (url.endsWith("/queued.md")) {
        return new Response("fresh queued content", { status: 200 });
      }
      return await new Promise<Response>((resolve, reject) => {
        pendingResolvers.set(url, resolve);
        options?.signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      });
    };

    // Fill both concurrency slots with active idle prefetches.
    const f1 = prefetchFileContent({
      url: "https://cdn.example.com/slot-1.md",
      cacheKey: "resource:slot-1",
      fileName: "slot-1.md",
      mimeType: "text/markdown",
      priority: "idle",
    });
    const f2 = prefetchFileContent({
      url: "https://cdn.example.com/slot-2.md",
      cacheKey: "resource:slot-2",
      fileName: "slot-2.md",
      mimeType: "text/markdown",
      priority: "idle",
    });

    // 3rd file is queued (not started yet).
    const ac = new AbortController();
    const queuedUrl = "https://cdn.example.com/queued.md";
    const queuedFirst = prefetchFileContent({
      url: queuedUrl,
      cacheKey: "resource:queued",
      fileName: "queued.md",
      mimeType: "text/markdown",
      priority: "idle",
      signal: ac.signal,
    });
    assert.equal(requestedUrls.includes(queuedUrl), false);
    assert.equal(hasInFlightFileContent(queuedUrl, "resource:queued"), true);

    // Abort while still queued: must immediately withdraw and clear in-flight occupancy.
    ac.abort();
    assert.equal(hasInFlightFileContent(queuedUrl, "resource:queued"), false);
    assert.equal(await withTimeout(queuedFirst, "aborted queued file prefetch"), false);

    // Immediate same-key high retry initiates a real download and succeeds.
    const retryOk = await withTimeout(
      prefetchFileContent({
        url: queuedUrl,
        cacheKey: "resource:queued",
        fileName: "queued.md",
        mimeType: "text/markdown",
        priority: "high",
      }),
      "retry after queued file abort",
    );
    assert.equal(retryOk, true);
    assert.equal(requestedUrls.includes(queuedUrl), true);
    const cached = peekCachedFileContent(queuedUrl, "resource:queued");
    assert.ok(cached);
    assert.equal(new TextDecoder().decode(cached), "fresh queued content");

    await withTimeout(Promise.all([f1, f2]), "preempted slot downloads settle");
  });
});

describe("imagePreloadCache cancel/error immediate retry and enqueue rollback", () => {
  it("does not hang when retrying immediately after abort or error", async () => {
    clearImagePreloadCache();
    const created: Array<{
      src: string;
      naturalWidth: number;
      naturalHeight: number;
      onload: (() => void) | null;
      onerror: (() => void) | null;
    }> = [];

    class FakeImage {
      referrerPolicy = "";
      decoding = "";
      naturalWidth = 640;
      naturalHeight = 480;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      #src = "";
      constructor() {
        created.push(this);
      }
      get src() {
        return this.#src;
      }
      set src(value: string) {
        this.#src = value;
      }
    }

    const originalImage = (globalThis as Record<string, unknown>).Image;
    (globalThis as Record<string, unknown>).Image = FakeImage;
    try {
      const url = "https://cdn.example.com/photo.png";
      const ac = new AbortController();
      const first = preloadChatImageUrl(url, {
        priority: "intent",
        signal: ac.signal,
      });
      assert.equal(created.length, 1);

      // Cancel first request, then immediately retry in the continuation microtask.
      ac.abort();
      await withTimeout(first, "aborted image preload");

      const second = preloadChatImageUrl(url, { priority: "high" });
      assert.equal(created.length, 2);
      // Fail the second attempt, then immediately retry in the microtask continuation.
      created[1]!.onerror?.();
      await withTimeout(second, "failed image preload");

      const third = preloadChatImageUrl(url, { priority: "high" });
      assert.equal(created.length, 3);
      created[2]!.onload?.();
      await withTimeout(third, "succeeded third image preload");
      assert.equal(isImageDecoded(url), true);
    } finally {
      if (originalImage === undefined) {
        delete (globalThis as Record<string, unknown>).Image;
      } else {
        (globalThis as Record<string, unknown>).Image = originalImage;
      }
    }
  });

  it("cleans up in-flight map and resolves immediately when enqueue returns false", async () => {
    clearImagePreloadCache();
    const originalImage = (globalThis as Record<string, unknown>).Image;
    const originalEnqueue = PreloadScheduler.prototype.enqueue;
    class DummyImage {}
    (globalThis as Record<string, unknown>).Image = DummyImage;
    PreloadScheduler.prototype.enqueue = () => false;
    try {
      const url = "https://cdn.example.com/stuck.png";
      await withTimeout(
        preloadChatImageUrl(url, { priority: "high" }),
        "image enqueue() === false rollback",
      );
      assert.equal(isImageDecoded(url), false);
    } finally {
      PreloadScheduler.prototype.enqueue = originalEnqueue;
      if (originalImage === undefined) {
        delete (globalThis as Record<string, unknown>).Image;
      } else {
        (globalThis as Record<string, unknown>).Image = originalImage;
      }
    }
  });

  it("cancelling a queued image and retrying at high priority never deadlocks peer file preload queue", async () => {
    clearFileContentPreloadCache();
    clearImagePreloadCache();

    const createdImages: Array<{
      src: string;
      naturalWidth: number;
      naturalHeight: number;
      onload: (() => void) | null;
      onerror: (() => void) | null;
    }> = [];

    class FakeImage {
      referrerPolicy = "";
      decoding = "";
      naturalWidth = 800;
      naturalHeight = 600;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      #src = "";
      constructor() {
        createdImages.push(this);
      }
      get src() {
        return this.#src;
      }
      set src(value: string) {
        this.#src = value;
      }
    }

    const originalImage = (globalThis as Record<string, unknown>).Image;
    (globalThis as Record<string, unknown>).Image = FakeImage;
    try {
      const requestedFiles: string[] = [];
      currentDownloadHandler = async (url, options) => {
        requestedFiles.push(url);
        if (url.endsWith("/queued-file.md")) {
          return new Response("peer file ok", { status: 200 });
        }
        return await new Promise<Response>((_resolve, reject) => {
          options?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
      };

      // Fill file cache concurrency (2 active idle + 1 queued idle).
      const f1 = prefetchFileContent({
        url: "https://cdn.example.com/active-1.md",
        cacheKey: "resource:active-1",
        fileName: "active-1.md",
        mimeType: "text/markdown",
        priority: "idle",
      });
      const f2 = prefetchFileContent({
        url: "https://cdn.example.com/active-2.md",
        cacheKey: "resource:active-2",
        fileName: "active-2.md",
        mimeType: "text/markdown",
        priority: "idle",
      });
      const queuedFileUrl = "https://cdn.example.com/queued-file.md";
      const fQueued = prefetchFileContent({
        url: queuedFileUrl,
        cacheKey: "resource:queued-file",
        fileName: "queued-file.md",
        mimeType: "text/markdown",
        priority: "idle",
      });
      assert.equal(requestedFiles.includes(queuedFileUrl), false);

      // Fill image cache idle concurrency (3 active idle + 1 queued idle with AbortSignal).
      const img1 = preloadChatImageUrl("https://cdn.example.com/i1.png", { priority: "idle" });
      const img2 = preloadChatImageUrl("https://cdn.example.com/i2.png", { priority: "idle" });
      const img3 = preloadChatImageUrl("https://cdn.example.com/i3.png", { priority: "idle" });
      assert.equal(createdImages.length, 3);

      const acQueuedImg = new AbortController();
      const targetImgUrl = "https://cdn.example.com/i4-target.png";
      const imgQueued = preloadChatImageUrl(targetImgUrl, {
        priority: "idle",
        signal: acQueuedImg.signal,
      });
      assert.equal(createdImages.length, 3);

      // Abort the queued image BEFORE run(), then immediately retry same URL with priority: "high".
      acQueuedImg.abort();
      await withTimeout(imgQueued, "aborted queued image settles immediately");

      const imgHigh = preloadChatImageUrl(targetImgUrl, { priority: "high" });
      // Retry must start a real Image load (4th created Image) and preempt peer active idle files,
      // while keeping the peer queued idle file deferred until the high image finishes.
      assert.equal(createdImages.length, 4);
      assert.equal(createdImages[3]!.src, targetImgUrl);
      assert.equal(requestedFiles.includes(queuedFileUrl), false);

      // Complete the high-priority image load -> peer queued idle file must automatically drain and finish!
      createdImages[3]!.onload?.();
      await withTimeout(imgHigh, "high-priority image retry completes");
      assert.equal(isImageDecoded(targetImgUrl), true);

      const queuedFileOk = await withTimeout(
        fQueued,
        "peer queued file drains and completes after high image finishes",
      );
      assert.equal(queuedFileOk, true);
      const cached = peekCachedFileContent(queuedFileUrl, "resource:queued-file");
      assert.ok(cached);
      assert.equal(new TextDecoder().decode(cached), "peer file ok");

      await withTimeout(
        Promise.all([f1, f2, img1, img2, img3]),
        "preempted idle tasks settle cleanly",
      );
    } finally {
      clearFileContentPreloadCache();
      clearImagePreloadCache();
      if (originalImage === undefined) {
        delete (globalThis as Record<string, unknown>).Image;
      } else {
        (globalThis as Record<string, unknown>).Image = originalImage;
      }
    }
  });

  it("releases globalActiveHighTasks via bounded timeout when a high-priority image never settles or hangs in decode(), unblocking both file and image idle queues", async () => {
    clearFileContentPreloadCache();
    clearImagePreloadCache();

    const createdImages: Array<{
      src: string;
      naturalWidth: number;
      naturalHeight: number;
      onload: (() => void) | null;
      onerror: (() => void) | null;
      decode?: () => Promise<void>;
    }> = [];

    let nextDecodeHangs = false;
    class FakeImage {
      referrerPolicy = "";
      decoding = "";
      naturalWidth = 640;
      naturalHeight = 480;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      #src = "";
      decode?: () => Promise<void>;
      constructor() {
        if (nextDecodeHangs) {
          nextDecodeHangs = false;
          this.decode = () => new Promise<void>(() => {});
        }
        createdImages.push(this);
      }
      get src() {
        return this.#src;
      }
      set src(value: string) {
        this.#src = value;
      }
    }

    const originalImage = (globalThis as Record<string, unknown>).Image;
    (globalThis as Record<string, unknown>).Image = FakeImage;
    try {
      const requestedFiles: string[] = [];
      currentDownloadHandler = async (url) => {
        requestedFiles.push(url);
        return new Response("recovered-after-image-timeout", { status: 200 });
      };

      // Case 1: High-priority image without AbortSignal never fires onload/onerror.
      const hungUrl = "https://cdn.example.com/hung-high.png";
      const hungHigh = preloadChatImageUrl(hungUrl, {
        priority: "high",
        timeoutMs: 30,
      });
      assert.equal(createdImages.length, 1);

      // While hungHigh is active, both file and image idle tasks are deferred.
      const idleFileUrl = "https://cdn.example.com/after-hung-high.md";
      const idleFile = prefetchFileContent({
        url: idleFileUrl,
        cacheKey: "resource:after-hung-high",
        fileName: "after-hung-high.md",
        mimeType: "text/markdown",
        priority: "idle",
      });
      const idleImgUrl = "https://cdn.example.com/after-hung-high.png";
      const idleImg = preloadChatImageUrl(idleImgUrl, { priority: "idle" });
      assert.equal(requestedFiles.includes(idleFileUrl), false);
      assert.equal(createdImages.length, 1);

      // Once hungHigh times out, img.src is cleared and both idle queues automatically resume!
      await withTimeout(hungHigh, "hung high image times out cleanly");
      assert.equal(createdImages[0]!.src, "");
      assert.equal(isImageDecoded(hungUrl), false);

      assert.equal(
        await withTimeout(idleFile, "deferred idle file resumes after high image timeout"),
        true,
      );
      assert.equal(createdImages.length, 2);
      assert.equal(createdImages[1]!.src, idleImgUrl);
      createdImages[1]!.onload?.();
      await withTimeout(idleImg, "deferred idle image resumes after high image timeout");
      assert.equal(isImageDecoded(idleImgUrl), true);

      // Case 2: onload fires, but img.decode() hangs forever -> timeout still releases globalActiveHighTasks.
      nextDecodeHangs = true;
      const hungDecodeUrl = "https://cdn.example.com/hung-decode.png";
      const hungDecodeHigh = preloadChatImageUrl(hungDecodeUrl, {
        priority: "high",
        timeoutMs: 30,
      });
      assert.equal(createdImages.length, 3);
      createdImages[2]!.onload?.();

      const idleFile2Url = "https://cdn.example.com/after-hung-decode.md";
      const idleFile2 = prefetchFileContent({
        url: idleFile2Url,
        cacheKey: "resource:after-hung-decode",
        fileName: "after-hung-decode.md",
        mimeType: "text/markdown",
        priority: "idle",
      });
      assert.equal(requestedFiles.includes(idleFile2Url), false);

      await withTimeout(hungDecodeHigh, "hung decode high image times out cleanly");
      assert.equal(isImageDecoded(hungDecodeUrl), false);
      assert.equal(
        await withTimeout(idleFile2, "deferred idle file resumes after decode timeout"),
        true,
      );
    } finally {
      clearFileContentPreloadCache();
      clearImagePreloadCache();
      if (originalImage === undefined) {
        delete (globalThis as Record<string, unknown>).Image;
      } else {
        (globalThis as Record<string, unknown>).Image = originalImage;
      }
    }
  });
});
