import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("./asset-cache.js", import.meta.url), "utf8");
const origin = "https://dokod.example";
const IMMUTABLE = "public, max-age=31536000, immutable";
const MiB = 1024 * 1024;

/** The Cache Storage of one origin, keeping entries in insertion order like the real one. */
class FakeCache {
  entries = new Map();
  async match(key) {
    const entry = this.entries.get(typeof key === "string" ? key : key.url);
    return entry ? new Response(entry.bytes, { status: entry.status, headers: entry.headers }) : undefined;
  }
  async put(key, response) {
    const url = typeof key === "string" ? key : key.url;
    const bytes = new Uint8Array(await response.arrayBuffer());
    this.entries.delete(url);
    this.entries.set(url, { bytes, status: response.status, headers: [...response.headers] });
  }
  async keys() {
    return [...this.entries.keys()];
  }
  async delete(key) {
    return this.entries.delete(typeof key === "string" ? key : key.url);
  }
  urls() {
    return [...this.entries.keys()].map((url) => url.slice(origin.length));
  }
}

function asset(body, { type = "text/javascript; charset=utf-8", cache = IMMUTABLE, status = 200 } = {}) {
  return new Response(body, { status, headers: { "Content-Type": type, "Cache-Control": cache } });
}

/** Marks a response as the end of a redirect chain, as a browser does, through every clone. */
function redirected(response) {
  const clone = response.clone.bind(response);
  Object.defineProperty(response, "redirected", { value: true });
  response.clone = () => redirected(clone());
  return response;
}

/** Runs the service worker script against a fake origin, its cache and its network. */
function install({ base = "/workbench/", precache = [], network = () => asset("export {}") } = {}) {
  const listeners = {};
  const cache = new FakeCache();
  const requests = [];
  const self = {
    location: new URL(`${origin}${base}asset-cache.js`),
    addEventListener: (type, listener) => (listeners[type] = listener),
    skipWaiting: async () => (self.skippedWaiting = true),
    clients: { claim: async () => (self.claimed = true) },
    registration: { navigationPreload: { enable: async () => (self.navigationPreload = true) } },
  };
  const caches = { open: async (name) => (assert.equal(name, "dokod-workbench-assets"), cache) };
  const fetch = async (request, init) => {
    const url = typeof request === "string" ? request : request.url;
    requests.push({ url: url.slice(origin.length), init });
    return network(url.slice(origin.length), init);
  };
  new Function("self", "caches", "fetch", source.replace("__DOKOD_ASSET_PRECACHE__", JSON.stringify(precache)))(
    self,
    caches,
    fetch,
  );

  const routes = [];

  async function dispatch(type, fields = {}) {
    const pending = [];
    const event = {
      ...fields,
      waitUntil: (promise) => pending.push(promise),
      addRoutes: async (rules) => routes.push(rules),
    };
    listeners[type](event);
    await Promise.all(pending);
    return event;
  }

  return {
    cache,
    self,
    requests,
    routes,
    activate: async () => {
      await dispatch("install");
      await dispatch("activate");
    },
    /** A page request; resolves to the response the page gets, or null when the worker stays out of it. */
    async load(path, { method = "GET", mode = "cors", destination = "script", headers = {}, preloadResponse } = {}) {
      let response = null;
      const pending = [];
      listeners.fetch({
        request: { url: new URL(path, origin).href, method, mode, destination, headers: new Headers(headers) },
        preloadResponse,
        respondWith: (promise) => (response = promise),
        waitUntil: (promise) => pending.push(promise),
      });
      const result = await response;
      const body = result ? await result.text() : null;
      await Promise.all(pending);
      return result && { status: result.status, url: result.url, headers: result.headers, body };
    },
    /** A top-level navigation, with the page the network answers through navigation preload. */
    navigate(path, network) {
      return this.load(path, { mode: "navigate", destination: "document", preloadResponse: Promise.resolve(network) });
    },
  };
}

test("a hashed asset comes from the network once and from the cache afterwards", async () => {
  const worker = install({ network: () => asset("export const a = 1;") });
  const first = await worker.load("/workbench/assets/index-AbCd1234.js");
  const second = await worker.load("/workbench/assets/index-AbCd1234.js");
  assert.equal(first.body, "export const a = 1;");
  assert.equal(second.body, "export const a = 1;");
  assert.equal(second.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.deepEqual(worker.requests.map((request) => request.url), ["/workbench/assets/index-AbCd1234.js"]);
});

test("pages, APIs, unhashed files, queries, ranges and writes go straight to the network", async () => {
  const worker = install();
  for (const [path, init] of [
    ["/workbench/settings", {}],
    ["/v1/session", {}],
    ["/web-config.json", {}],
    ["/workbench/asset-cache.js", {}],
    ["/workbench/voice-input/recognizer-AbCd1234.js", {}],
    ["/workbench/assets/index.js", {}],
    ["/workbench/assets/nested/index-AbCd1234.js", {}],
    ["/workbench/assets/index-AbCd1234.js?v=1", {}],
    ["/workbench/assets/data-AbCd1234.json", {}],
    ["/workbench/assets/index-AbCd1234.js", { method: "POST" }],
    ["/workbench/assets/video-AbCd1234.webp", { headers: { Range: "bytes=0-1" } }],
    ["https://cdn.example/workbench/assets/index-AbCd1234.js", {}],
  ]) {
    assert.equal(await worker.load(path, init), null, path);
  }
  assert.deepEqual(worker.cache.urls(), []);
});

test("only a 200 the server promised never changes, of the type its name says, is kept", async () => {
  const responses = {
    "/workbench/assets/a-AbCd1234.js": () => asset("x", { cache: "public, max-age=31536000" }),
    "/workbench/assets/b-AbCd1234.js": () => asset("x", { cache: "private, max-age=31536000, immutable" }),
    "/workbench/assets/c-AbCd1234.js": () => asset("x", { cache: "no-store" }),
    "/workbench/assets/d-AbCd1234.js": () => asset("<html>", { type: "text/html" }),
    "/workbench/assets/e-AbCd1234.css": () => asset("x", { type: "text/plain" }),
    "/workbench/assets/f-AbCd1234.js": () => asset("missing", { status: 404, cache: "no-store" }),
    "/workbench/assets/g-AbCd1234.js": () => redirected(asset("x")),
    "/workbench/assets/h-AbCd1234.js": () => asset(new Uint8Array(8 * MiB + 1)),
    "/workbench/assets/i-AbCd1234.css": () => asset("body{}", { type: "text/css" }),
    "/workbench/assets/j-AbCd1234.woff2": () => asset("font", { type: "font/woff2" }),
  };
  const worker = install({ network: (path) => responses[path]() });
  for (const path of Object.keys(responses)) await worker.load(path);
  assert.deepEqual(worker.cache.urls(), ["/workbench/assets/i-AbCd1234.css", "/workbench/assets/j-AbCd1234.woff2"]);
});

test("the page still gets its asset when the copy cannot be written", async () => {
  const worker = install({ network: () => asset("export {}") });
  worker.cache.put = async () => {
    throw new DOMException("Quota exceeded", "QuotaExceededError");
  };
  assert.equal((await worker.load("/workbench/assets/index-AbCd1234.js")).body, "export {}");
});

test("installing fetches the page's assets without cookies, four at a time, then takes over", async () => {
  const precache = Array.from({ length: 10 }, (_, index) => `chunk${index}-AbCd1234.js`);
  let active = 0;
  let peak = 0;
  const worker = install({
    precache: [...precache, "missing-AbCd1234.js"],
    network: async (path) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return path.includes("missing") ? asset("", { status: 404, cache: "no-store" }) : asset(path);
    },
  });
  await worker.load("/workbench/assets/chunk0-AbCd1234.js");
  worker.requests.length = 0;
  peak = 0;
  await worker.activate();
  assert.equal(peak, 4);
  assert.deepEqual(
    worker.requests.map((request) => request.url),
    [...precache.slice(1), "missing-AbCd1234.js"].map((file) => `/workbench/assets/${file}`),
  );
  for (const request of worker.requests) {
    assert.equal(request.init.credentials, "omit");
    assert.equal(request.init.redirect, "error");
  }
  assert.deepEqual(worker.cache.urls().sort(), precache.map((file) => `/workbench/assets/${file}`).sort());
  assert.equal(worker.self.skippedWaiting, true);
  assert.equal(worker.self.claimed, true);
  // Everything but the build assets and page navigations is routed past the worker before it starts.
  assert.deepEqual(worker.routes, [
    {
      condition: { not: { or: [{ urlPattern: "/workbench/assets/*" }, { requestMode: "navigate", requestDestination: "document" }] } },
      source: "network",
    },
  ]);
  assert.equal(worker.self.navigationPreload, true);
});

test("a precache that cannot reach the network still activates", async () => {
  const worker = install({
    precache: ["index-AbCd1234.js"],
    network: async () => {
      throw new TypeError("Failed to fetch");
    },
  });
  await worker.activate();
  assert.deepEqual(worker.cache.urls(), []);
  assert.equal(worker.self.skippedWaiting, true);
});

test("the oldest copies go first once the cache passes 512 entries or 128 MiB", async () => {
  const worker = install({ network: () => asset("x") });
  for (let index = 0; index < 512; index += 1) await worker.load(`/workbench/assets/old${index}-AbCd1234.js`);
  assert.equal(worker.cache.urls().length, 512);
  await worker.load("/workbench/assets/new-AbCd1234.js");
  const urls = worker.cache.urls();
  assert.equal(urls.length, 512);
  assert.equal(urls[0], "/workbench/assets/old1-AbCd1234.js");
  assert.equal(urls.at(-1), "/workbench/assets/new-AbCd1234.js");

  const big = install({ network: () => asset(new Uint8Array(8 * MiB)) });
  for (let index = 0; index < 16; index += 1) await big.load(`/workbench/assets/big${index}-AbCd1234.js`);
  assert.equal(big.cache.urls().length, 16);
  await big.load("/workbench/assets/big16-AbCd1234.js");
  assert.equal(big.cache.urls().length, 16);
  assert.equal(big.cache.urls()[0], "/workbench/assets/big1-AbCd1234.js");
});

function workbenchPage(build, { status = 200, type = "text/html; charset=utf-8" } = {}) {
  return new Response(`<!doctype html><meta name="build" content="${build}">`, {
    status,
    headers: {
      "Content-Type": type,
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'none'; build ${build}`,
    },
  });
}

test("workbench navigations prefer fresh HTML and fall back only on network or server failure", async () => {
  const worker = install();
  const first = await worker.navigate("/workbench/", workbenchPage("one"));
  assert.match(first.body, /content="one"/);

  const second = await worker.navigate("/workbench/tasks/42?thread=t1", workbenchPage("two"));
  assert.match(second.body, /content="two"/);
  assert.equal(second.url, "");
  assert.equal(second.headers.get("content-security-policy"), "default-src 'none'; build two");
  assert.equal(second.headers.get("x-dokod-page-fetched-at"), null);

  const third = await worker.navigate("/workbench/drive/reports/q4.pdf", workbenchPage("three"));
  assert.match(third.body, /content="three"/);
  const offline = await worker.navigate("/workbench/tasks/42", Promise.reject(new Error("offline")));
  assert.match(offline.body, /content="three"/);
  assert.equal(offline.url, "");
  assert.equal(offline.headers.get("x-dokod-page-fetched-at"), null);
  assert.match((await worker.navigate("/workbench/", new Response(null, { status: 503 }))).body, /content="three"/);
  assert.equal((await worker.navigate("/workbench/", new Response(null, { status: 403 }))).status, 403);
  assert.deepEqual(worker.requests, [], "navigation preload carries every page fetch");
});

test("a stored page older than 7 days is not used", async () => {
  const worker = install();
  const realNow = Date.now;
  try {
    Date.now = () => realNow() - 7 * 24 * 60 * 60 * 1000 - 1;
    await worker.navigate("/workbench/", workbenchPage("old"));
  } finally {
    Date.now = realNow;
  }
  await assert.rejects(worker.navigate("/workbench/", Promise.reject(new Error("offline"))), /offline/);
  assert.match((await worker.navigate("/workbench/", workbenchPage("new"))).body, /content="new"/);
  assert.match((await worker.navigate("/workbench/", workbenchPage("newer"))).body, /content="newer"/);
});

test("only a 200 HTML page is kept, and without navigation preload the worker fetches the page itself", async () => {
  const worker = install({ network: () => workbenchPage("fetched") });
  await worker.navigate("/workbench/", workbenchPage("down", { status: 503 }));
  await worker.navigate("/workbench/", workbenchPage("json", { type: "application/json" }));
  await worker.navigate("/workbench/", new Response(null, { status: 302, headers: { Location: "/elsewhere" } }));
  assert.deepEqual(worker.cache.urls(), []);

  const fetched = await worker.load("/workbench/", { mode: "navigate", destination: "document" });
  assert.match(fetched.body, /content="fetched"/);
  assert.deepEqual(worker.requests.map((request) => request.url), ["/workbench/"]);
  assert.deepEqual(worker.cache.urls(), ["/workbench/"]);
});

test("frames, files under the workbench and other pages are never answered with the workbench page", async () => {
  const worker = install();
  await worker.navigate("/workbench/", workbenchPage("one"));
  for (const [path, destination] of [
    ["/workbench/file-preview.html", "iframe"],
    ["/workbench/file-preview.html", "document"],
    ["/workbench/asset-cache.js", "document"],
    ["/workbench/annotation-assets/capture.html", "document"],
    ["/workbench/voice-input/recognizer.js", "document"],
    ["/home", "document"],
    ["/", "document"],
    ["/?foo=bar", "document"],
    ["https://elsewhere.example/workbench/", "document"],
  ]) {
    assert.equal(await worker.load(path, { mode: "navigate", destination }), null, `${destination} ${path}`);
  }
  assert.match((await worker.navigate("/workbench/index.html", workbenchPage("two"))).body, /content="two"/);
  assert.match((await worker.navigate("/computers", workbenchPage("three"))).body, /content="three"/);
});

test("the app worker precaches root assets and keeps non-Workbench documents out of the offline copy", async () => {
  const worker = install({ base: "/", precache: ["entry-AbCd1234.js"] });
  await worker.activate();
  assert.deepEqual(worker.cache.urls(), ["/assets/entry-AbCd1234.js"]);
  await worker.navigate("/", workbenchPage("app"));
  for (const path of ["/auth/login", "/v1/account", "/browser/live", "/browser/live/", "/file-preview.html", "/annotation-assets/capture.html", "/workbench/"]) {
    assert.equal(await worker.navigate(path, workbenchPage("foreign")), null, path);
  }
  const offline = await worker.navigate("/drive?item=1", Promise.reject(new Error("offline")));
  assert.match(offline.body, /content="app"/);
});
