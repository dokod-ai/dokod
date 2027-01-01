/* Desktop workbench cache.
 *
 * Assets: every build asset name carries its content hash and the Worker serves
 * it `immutable`, so a stored copy never goes stale and pages read it before the network. The
 * build replaces the precache list with the assets the workbench page references; installing
 * fetches them, so a new build's first screen is on disk before the page that needs it.
 *
 * Page: prefer network HTML. A recent copy covers offline launches and server outages
 * within the 14-day asset retention window. APIs and sign-in pass through untouched. */
(() => {
  const page = new URL(".", self.location.href).pathname;
  const base = `${page}assets/`;
  const rootRoutes = [
    "/tasks",
    "/activity",
    "/drive",
    "/computers",
    "/workspaces",
    "/channels",
    "/extensions",
    "/automations",
    "/ui-showcase",
  ];
  const pageMaxAgeMs = 7 * 24 * 60 * 60 * 1000;
  const pageMaxBytes = 1024 * 1024;
  const fetchedAtHeader = "x-dokod-page-fetched-at";
  // Directories under the page whose paths are files, never workbench routes.
  const fileDirectories = ["assets/", "annotation-assets/", "file-viewer/", "ooxml-convert/", "voice-input/"];
  const cacheName = "dokod-workbench-assets";
  const maxEntries = 512;
  const maxBytes = 128 * 1024 * 1024;
  const maxAssetBytes = 8 * 1024 * 1024;
  const sizeHeader = "x-dokod-asset-cache-bytes";
  const precache = __DOKOD_ASSET_PRECACHE__;
  const javascript = /^(?:text|application)\/(?:javascript|ecmascript)\b/iu;
  const font = /^(?:font\/|application\/font)/iu;
  const image = /^image\//iu;
  const expectedTypes = {
    js: javascript,
    mjs: javascript,
    css: /^text\/css\b/iu,
    woff: font,
    woff2: font,
    ttf: font,
    otf: font,
    wasm: /^application\/wasm\b/iu,
    png: image,
    jpg: image,
    jpeg: image,
    gif: image,
    svg: image,
    webp: image,
    avif: image,
  };
  let writes = Promise.resolve();

  /** The asset a request names, or null when it is not a content-hashed build asset. */
  function assetURL(value) {
    const url = new URL(value, self.location.origin);
    if (url.origin !== self.location.origin || url.search || url.hash || !url.pathname.startsWith(base)) return null;
    const file = url.pathname.slice(base.length);
    if (file.includes("/") || file.includes("%")) return null;
    const match = /-[A-Za-z0-9_-]{8,}\.([a-z0-9]+)$/u.exec(file);
    return match && expectedTypes[match[1]] ? url : null;
  }

  function cacheControl(response, directive) {
    return new RegExp(`(?:^|,)\\s*${directive}\\s*(?:,|$)`, "iu").test(response.headers.get("cache-control") ?? "");
  }

  // Only cache Workbench documents. Browser Live, callbacks, APIs and embedded files
  // must never replace the offline copy, even when this script lives at the root.
  function isPageNavigation(request) {
    if (request.method !== "GET" || request.mode !== "navigate" || request.destination !== "document") return false;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return false;
    if (url.pathname === page || url.pathname === `${page}index.html`) return true;
    if (rootRoutes.some((prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`))) {
      return true;
    }
    if (page === "/" || !url.pathname.startsWith(page)) return false;
    const route = url.pathname.slice(page.length);
    if (fileDirectories.some((directory) => route.startsWith(directory))) return false;
    return route === "index.html" || !/^[^/]+\.[A-Za-z0-9]+$/u.test(route);
  }

  /** Stores a copy only when the server promised the bytes never change and they are what the name says. */
  function storable(url, response) {
    if (response.status !== 200 || response.redirected) return false;
    if (!cacheControl(response, "public") || !cacheControl(response, "immutable")) return false;
    if (cacheControl(response, "private") || cacheControl(response, "no-store")) return false;
    const extension = url.pathname.slice(url.pathname.lastIndexOf(".") + 1);
    return expectedTypes[extension].test(response.headers.get("content-type") ?? "");
  }

  /** Reads the body up to `limit` bytes; null when it is larger. */
  async function readBounded(response, limit) {
    const reader = response.body?.getReader();
    if (!reader) return null;
    const chunks = [];
    let size = 0;
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(item.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  }

  /** Drops the oldest entries until the cache fits both limits. */
  async function trim(cache) {
    const keys = await cache.keys();
    const sizes = await Promise.all(
      keys.map(async (key) => Number((await cache.match(key))?.headers.get(sizeHeader)) || maxAssetBytes),
    );
    let total = sizes.reduce((sum, size) => sum + size, 0);
    for (let index = 0; index < keys.length && (keys.length - index > maxEntries || total > maxBytes); index += 1) {
      await cache.delete(keys[index]);
      total -= sizes[index];
    }
  }

  async function store(cache, url, response) {
    if (!storable(url, response)) {
      await response.body?.cancel();
      return;
    }
    const bytes = await readBounded(response, maxAssetBytes);
    if (!bytes) return;
    const headers = new Headers(response.headers);
    // The bytes are already decoded; the stored copy is served as-is.
    headers.delete("content-encoding");
    headers.set("content-length", String(bytes.byteLength));
    headers.set(sizeHeader, String(bytes.byteLength));
    // One write at a time, so concurrent loads never evict from a stale view of the cache.
    writes = writes
      .catch(() => {})
      .then(async () => {
        await cache.put(url.href, new Response(bytes, { status: 200, headers }));
        await trim(cache);
      });
    await writes;
  }

  /** Keeps the network page for the next launch: a 200 HTML document the Worker served for a route. */
  async function storePage(cache, response) {
    if (response.status !== 200 || response.redirected || !/^text\/html\b/iu.test(response.headers.get("content-type") ?? "")) {
      await response.body?.cancel();
      return;
    }
    const bytes = await readBounded(response, pageMaxBytes);
    if (!bytes) return;
    const headers = new Headers(response.headers);
    headers.delete("content-encoding");
    headers.set("content-length", String(bytes.byteLength));
    headers.set(sizeHeader, String(bytes.byteLength));
    headers.set(fetchedAtHeader, String(Date.now()));
    writes = writes
      .catch(() => {})
      .then(() => cache.put(new URL(page, self.location.origin).href, new Response(bytes, { status: 200, headers })));
    await writes;
  }

  /**
   * The stored page if it is recent enough, as a new response: one without the stored URL, so
   * the document keeps the address it was opened at (a deep link stays a deep link).
   */
  async function storedPage(cache) {
    let stored;
    try {
      stored = await cache?.match(new URL(page, self.location.origin).href, { ignoreVary: true });
    } catch {
      return null;
    }
    const fetchedAt = Number(stored?.headers.get(fetchedAtHeader));
    if (!stored || !(Date.now() - fetchedAt <= pageMaxAgeMs)) return null;
    const headers = new Headers(stored.headers);
    headers.delete(fetchedAtHeader);
    headers.delete(sizeHeader);
    return new Response(stored.body, { status: stored.status, statusText: stored.statusText, headers });
  }

  async function respondPage(event) {
    const cache = openCache();
    let response;
    try {
      response = (await event.preloadResponse) ?? (await fetch(event.request));
    } catch (error) {
      const stored = await storedPage(await cache);
      if (stored) return stored;
      throw error;
    }
    if (response.status >= 500) {
      const stored = await storedPage(await cache);
      if (stored) {
        event.waitUntil(response.body?.cancel().catch(() => {}) ?? Promise.resolve());
        return stored;
      }
    }
    if (response.status === 200) {
      const copy = response.clone();
      event.waitUntil(cache.then((target) => target ? storePage(target, copy) : copy.body?.cancel()).catch(() => {}));
    }
    return response;
  }

  async function openCache() {
    try {
      return await caches.open(cacheName);
    } catch {
      // A broken or full disk cache must never block loading from the network.
      return null;
    }
  }

  async function cached(cache, url) {
    try {
      return (await cache?.match(url.href, { ignoreVary: true })) ?? null;
    } catch {
      return null;
    }
  }

  /** The page's own request: the stored copy, else the network as the page asked for it. */
  async function respond(event, url) {
    const cache = await openCache();
    const hit = await cached(cache, url);
    if (hit) return hit;
    const response = await fetch(event.request);
    if (cache) event.waitUntil(store(cache, url, response.clone()).catch(() => {}));
    return response;
  }

  /** Fetches the assets the workbench page references, four at a time, for at most 30 seconds. */
  async function fillPrecache() {
    const cache = await openCache();
    if (!cache) return;
    const deadline = AbortSignal.timeout(30_000);
    let next = 0;
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        while (next < precache.length && !deadline.aborted) {
          const url = assetURL(`${base}${precache[next++]}`);
          if (!url || (await cached(cache, url))) continue;
          try {
            const signal = AbortSignal.any([deadline, AbortSignal.timeout(15_000)]);
            const response = await fetch(url.href, { credentials: "omit", redirect: "error", signal });
            await store(cache, url, response);
          } catch {
            // A missing asset or a full disk leaves that one entry to the page's own load.
          }
        }
      }),
    );
  }

  self.addEventListener("install", (event) => {
    // Every other request (APIs, frames, other origins) goes to the network without starting
    // this worker. Where the browser lacks static routing the fetch listener below skips them.
    event
      .addRoutes?.({
        condition: { not: { or: [{ urlPattern: `${base}*` }, { requestMode: "navigate", requestDestination: "document" }] } },
        source: "network",
      })
      ?.catch(() => {});
    // A precache that falls short still activates: the page loads whatever is missing itself.
    event.waitUntil(
      fillPrecache()
        .catch(() => {})
        .then(() => self.skipWaiting()),
    );
  });

  self.addEventListener("activate", (event) => {
    // Navigation preload fetches the page while this worker starts, so it never waits on the worker.
    event.waitUntil(Promise.all([self.registration.navigationPreload?.enable(), self.clients.claim()]));
  });

  self.addEventListener("fetch", (event) => {
    const request = event.request;
    if (isPageNavigation(request)) {
      event.respondWith(respondPage(event));
      return;
    }
    if (request.method !== "GET" || request.mode === "navigate" || request.headers.has("range")) return;
    const url = assetURL(request.url);
    if (url) event.respondWith(respond(event, url));
  });
})();
