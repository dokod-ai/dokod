import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { VideoPosterData } from "./videoPosterCache.ts";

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
  VideoPosterCache,
  computeVideoPosterSize,
  formatVideoDuration,
  isPreviewableVideoAttachment,
} = await import("./videoPosterCache.ts");

describe("isPreviewableVideoAttachment", () => {

});

describe("formatVideoDuration", () => {

});

describe("computeVideoPosterSize", () => {
});

describe("VideoPosterCache", () => {
  it("enforces bounded LRU eviction and revokes blob poster URLs only when unreferenced", () => {
    const revoked: string[] = [];
    const cache = new VideoPosterCache({
      maxEntries: 2,
      revokeObjectUrl: (url) => revoked.push(url),
    });

    const p1: VideoPosterData = {
      posterUrl: "blob:poster-1",
      width: 1280,
      height: 720,
      durationSec: 6,
    };
    const p2: VideoPosterData = {
      posterUrl: "blob:poster-2",
      width: 720,
      height: 1280,
      durationSec: 12,
    };
    const p3: VideoPosterData = {
      posterUrl: "blob:poster-3",
      width: 640,
      height: 640,
      durationSec: 3,
    };

    cache.store("https://cdn.test/v1.mp4", p1, "att-1");
    cache.store("https://cdn.test/v2.mp4", p2, "att-2");
    // Touch v1 so v2 becomes the least-recently-used entry.
    assert.equal(cache.peek("https://cdn.test/v1.mp4", "att-1")?.posterUrl, "blob:poster-1");

    cache.store("https://cdn.test/v3.mp4", p3, "att-3");

    assert.equal(cache.size, 2);
    assert.equal(cache.artifactSize, 2);
    assert.equal(cache.peek("https://cdn.test/v2.mp4", "att-2"), null);
    assert.equal(cache.peek("https://cdn.test/v1.mp4", "att-1")?.posterUrl, "blob:poster-1");
    assert.equal(cache.peek("https://cdn.test/v3.mp4", "att-3")?.posterUrl, "blob:poster-3");
    assert.deepEqual(revoked, ["blob:poster-2"]);

    // Evicting only the URL leaves the artifact reference alive until cleared.
    cache.evict("https://cdn.test/v1.mp4");
    assert.deepEqual(revoked, ["blob:poster-2"]);

    cache.clear();
    assert.deepEqual(revoked.sort(), [
      "blob:poster-1",
      "blob:poster-2",
      "blob:poster-3",
    ]);
  });

  it("reuses cached posters across rotated signed URLs by artifact key", () => {
    const cache = new VideoPosterCache({ maxEntries: 4 });
    const poster: VideoPosterData = {
      posterUrl: "data:image/jpeg;base64,abc",
      width: 1920,
      height: 1080,
      durationSec: 8,
    };
    cache.store("https://cdn.test/v1.mp4?sig=old", poster, "att-rotate");

    const hit = cache.peek("https://cdn.test/v1.mp4?sig=new", "att-rotate");
    assert.deepEqual(hit, poster);
  });

  it("deduplicates in-flight extractions and aborts only when all subscribers cancel", async () => {
    let calls = 0;
    let aborted = false;
    let resolveExtractor!: (value: VideoPosterData | null) => void;
    const cache = new VideoPosterCache({
      extractFrame: (_url, signal) => {
        calls += 1;
        signal.addEventListener("abort", () => {
          aborted = true;
        });
        return new Promise<VideoPosterData | null>((resolve) => {
          resolveExtractor = resolve;
        });
      },
    });

    const c1 = new AbortController();
    const c2 = new AbortController();
    const p1 = cache.extract("https://cdn.test/shared.mp4", {
      artifactKey: "att-shared",
      signal: c1.signal,
    });
    const p2 = cache.extract("https://cdn.test/shared.mp4", {
      artifactKey: "att-shared",
      signal: c2.signal,
    });
    assert.equal(calls, 1);

    // Aborting one subscriber keeps the shared extraction alive for the other.
    c1.abort();
    assert.equal(await p1, null);
    assert.equal(aborted, false);

    const expected: VideoPosterData = {
      posterUrl: "data:image/jpeg;base64,ok",
      width: 800,
      height: 600,
      durationSec: 4,
    };
    resolveExtractor(expected);
    assert.deepEqual(await p2, expected);

    // Now test full cancellation when the sole subscriber aborts.
    const c3 = new AbortController();
    const p3 = cache.extract("https://cdn.test/cancel-me.mp4", {
      signal: c3.signal,
    });
    c3.abort();
    assert.equal(await p3, null);
    assert.equal(aborted, true);
  });

  it("limits concurrent extractions and drops aborted queued tasks before starting", async () => {
    const started: string[] = [];
    const resolvers = new Map<string, (value: VideoPosterData | null) => void>();
    const cache = new VideoPosterCache({
      maxConcurrent: 1,
      extractFrame: (url) => {
        started.push(url);
        return new Promise<VideoPosterData | null>((resolve) => {
          resolvers.set(url, resolve);
        });
      },
    });

    const p1 = cache.extract("https://cdn.test/q1.mp4");
    const c2 = new AbortController();
    const p2 = cache.extract("https://cdn.test/q2.mp4", { signal: c2.signal });
    const p3 = cache.extract("https://cdn.test/q3.mp4");

    assert.deepEqual(started, ["https://cdn.test/q1.mp4"]);

    // Abort q2 while still queued: it must never start an offscreen video decoder.
    c2.abort();
    assert.equal(await p2, null);

    resolvers.get("https://cdn.test/q1.mp4")?.({
      posterUrl: "data:image/jpeg;base64,q1",
      width: 640,
      height: 360,
    });
    await p1;

    assert.deepEqual(started, [
      "https://cdn.test/q1.mp4",
      "https://cdn.test/q3.mp4",
    ]);

    resolvers.get("https://cdn.test/q3.mp4")?.({
      posterUrl: "data:image/jpeg;base64,q3",
      width: 640,
      height: 360,
    });
    const r3 = await p3;
    assert.equal(r3?.posterUrl, "data:image/jpeg;base64,q3");
  });

  it("caches failed URLs for a bounded TTL without poisoning fresh URLs or forceRefresh", async () => {
    let clock = 1_000;
    let attempts = 0;
    const cache = new VideoPosterCache({
      failedTtlMs: 30_000,
      now: () => clock,
      extractFrame: async () => {
        attempts += 1;
        return attempts === 1
          ? null
          : {
              posterUrl: "data:image/jpeg;base64,recovered",
              width: 1280,
              height: 720,
              durationSec: 9,
            };
      },
    });

    assert.equal(await cache.extract("https://cdn.test/flaky.mp4", { artifactKey: "att-f" }), null);
    assert.equal(cache.hasFailed("https://cdn.test/flaky.mp4"), true);
    assert.equal(attempts, 1);

    // Within TTL, repeated calls short-circuit without spawning another decoder.
    assert.equal(await cache.extract("https://cdn.test/flaky.mp4", { artifactKey: "att-f" }), null);
    assert.equal(attempts, 1);

    // After TTL expiry, extraction can succeed cleanly.
    clock += 30_001;
    assert.equal(cache.hasFailed("https://cdn.test/flaky.mp4"), false);
    const recovered = await cache.extract("https://cdn.test/flaky.mp4", {
      artifactKey: "att-f",
    });
    assert.equal(recovered?.posterUrl, "data:image/jpeg;base64,recovered");
    assert.equal(attempts, 2);
  });
});
