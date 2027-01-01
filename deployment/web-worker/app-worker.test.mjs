import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { extractInlineExecutableScripts } from "../../web/apps/workbench/boot/inlineBootPrefetch.mjs";
import app from "./app-worker.mjs";
import { deployment } from "./test-assets.mjs";
import { WORKBENCH_BOOT_REPORT_SCRIPT_HASH, WORKBENCH_BOOT_SCRIPT_HASH, WORKBENCH_BOOT_THEME_SCRIPT_HASH } from "./worker.mjs";

const { get, directory } = deployment("app", app, "https://app.dokod.ai");

test("the root, callbacks and arbitrary deep links get the same uncached private app shell", async () => {
  const config = await get("/web-config.json");
  assert.equal(config.headers.get("cache-control"), "no-store");
  const local = {
    publicOrigin: "https://app.dokod.ai", accountLoginUrl: "https://app.dokod.ai/auth/login",
    accountAppId: "dokod", websiteUrl: "https://dokod.ai/", assetCache: true,
  };
  // Default wrangler vars leave DATAFINDER_APP_ID empty so forks/local builds do not report to production analytics.
  assert.deepEqual(await config.json(), local);
  assert.deepEqual(JSON.parse(readFileSync(new URL("web-config.json", directory))), local);
  const withAnalytics = await get("/web-config.json", {}, { DATAFINDER_APP_ID: "1234" });
  assert.deepEqual(await withAnalytics.json(), {
    ...local,
    dataFinder: {
      appId: 1234, channelDomain: "https://gator.uba.ap-southeast-1.volces.com", environment: "production",
    },
  });
  for (const path of ["/", "/index.html", "/drive?item=3", "/auth-popup/start", "/github/callback", "/future/nested/route"]) {
    const page = await get(path);
    assert.equal(page.status, 200, path);
    assert.equal(page.headers.get("cache-control"), "no-store");
    assert.equal(page.headers.get("x-robots-tag"), "noindex, nofollow");
    assert.equal(page.headers.get("etag"), null);
    const html = await page.text();
    assert.deepEqual(JSON.parse(html.match(/id="dokod-web-config">([^<]+)</)[1]), local);
    const policy = page.headers.get("content-security-policy");
    const script = policy.split("; ").find(s => s.startsWith("script-src "));
    assert.ok(!script.includes("'unsafe-inline'"));
    assert.ok(policy.includes("wss://ws.dokod.ai"));
    assert.ok(policy.includes("https://storage.googleapis.com"));
    assert.ok(policy.includes("https://static.dokod.ai"));
    assert.doesNotMatch(policy, /volces\.com/);
    const hashes = extractInlineExecutableScripts(html).map(s => s.hash);
    assert.deepEqual(hashes, [WORKBENCH_BOOT_THEME_SCRIPT_HASH, WORKBENCH_BOOT_REPORT_SCRIPT_HASH, WORKBENCH_BOOT_SCRIPT_HASH]);
    for (const hash of hashes) assert.ok(script.includes(hash));
  }
  const trackedPage = await get("/", {}, { DATAFINDER_APP_ID: "1234" });
  assert.match(trackedPage.headers.get("content-security-policy"), /connect-src [^;]*https:\/\/gator\.uba\.ap-southeast-1\.volces\.com/);
  assert.equal((await get("/drive", { method: "HEAD" })).body, null);
});

test("the root build emits a complete, root-relative boot manifest and immutable entry assets", async () => {
  const html = await (await get("/")).text();
  const manifest = JSON.parse(html.match(/id="dokod-boot-manifest"[^>]*>([^<]+)</)[1]);
  const assets = [...Object.keys(manifest.assetGzipBytes), ...Object.values(manifest.locales)];
  assert.ok(assets.length > 0);
  for (const href of assets) {
    assert.match(href, /^\/(assets|ooxml-convert|file-viewer)\//);
    assert.ok(existsSync(new URL("." + href, directory)), href);
  }
  assert.equal(existsSync(new URL("workbench", directory)), false);
  assert.equal(existsSync(new URL("landing", directory)), false);
  const entry = html.match(/<script[^>]*src="(\/assets\/[^"]+)"/)[1];
  assert.equal((await get(entry)).headers.get("cache-control"), "public, max-age=31536000, immutable");
});

test("the browser, preview and capture retain their own documents and policies", async () => {
  for (const path of ["/browser/live", "/browser/live/", "/browser/live/index.html"]) {
    const page = await get(path);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<title>dokod Browser - Live View<\/title>/);
  }
  assert.equal((await get("/browser/live/client.js")).headers.get("content-type"), "text/javascript");
  const preview = await get("/file-preview.html");
  assert.match(preview.headers.get("content-security-policy"), /sandbox allow-scripts;.*frame-ancestors https:\/\/app\.dokod\.ai;/);
  const capture = await get("/annotation-assets/capture.html");
  assert.match(capture.headers.get("content-security-policy"), /connect-src 'none';.*frame-ancestors 'self'; object-src 'none'/);
  for (const page of [preview, capture]) assert.equal(page.headers.get("cache-control"), "no-store");
});

test("root service worker, history and renderer assets keep their MIME and cache classes", async () => {
  const script = await get("/asset-cache.js");
  assert.equal(script.headers.get("service-worker-allowed"), null);
  assert.equal(script.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.equal(script.headers.get("cache-control"), "no-store");
  const history = await get("/asset-history.json", {}, { ASSETS: { fetch: () => new Response('{"builds":[]}') } });
  assert.equal(history.headers.get("cache-control"), "no-store");
  assert.equal(history.headers.get("content-type"), "application/json; charset=utf-8");
  for (const [path, type] of [
    ["/file-viewer/pdf/pdf.worker.mjs", "application/javascript; charset=utf-8"],
    ["/file-viewer/styles/office-navigation.css", "text/css"],
    ["/ooxml-convert/dokod_ooxml_import.wasm", "application/wasm"],
    ["/voice-input/recognizer.js", "application/javascript; charset=utf-8"],
    ["/annotation-assets/bridge.js", "text/javascript"],
  ]) {
    const response = await get(path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get("content-type"), type);
    assert.equal(response.headers.get("cache-control"), "public, no-cache");
  }
});

test("missing assets, even extensionless files, never receive the SPA", async () => {
  for (const path of ["/browser/live/missing", "/browser/live/not.html", "/assets", "/assets/missing", "/file-viewer/foo",
    "/annotation-assets/missing", "/ooxml-convert/missing", "/voice-input/missing", "/missing.js", "/nested/missing.css"]) {
    const missing = await get(path);
    assert.equal(missing.status, 404, path);
    assert.equal(missing.headers.get("cache-control"), "no-store");
    assert.equal(await missing.text(), "not found\n");
  }
});

test("temporary app redirects preserve query bytes and cannot redirect offsite", async () => {
  for (const [path, target] of [["/workbench", "/"], ["/workbench/", "/"], ["/workbench/tasks", "/tasks"], ["/workbench//evil.example", "/evil.example"]]) {
    const response = await get(path + "?thread=a%2Bb&x=1&x=2");
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), target + "?thread=a%2Bb&x=1&x=2");
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});

test("the app excludes crawlers and accepts only reads", async () => {
  const robots = await get("/robots.txt");
  assert.equal(robots.status, 200);
  assert.equal(robots.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(await robots.text(), "User-agent: *\nDisallow: /\n");
  for (const path of ["/healthz", "/readyz"]) assert.equal(await (await get(path)).text(), "ok\n");
  assert.equal((await get("/workbench", { method: "POST" })).status, 405);
});

test("voice input CDN files stream from RELEASE_FEED_ORIGIN and reject invalid paths", async t => {
  const manifest = JSON.parse(readFileSync(new URL("voice-input/voice-input.json", directory)));
  assert.equal(manifest.origin, undefined);
  let fetched = "";
  t.mock.method(globalThis, "fetch", async (url) => {
    fetched = String(url);
    return new Response("wasm-bytes", { status: 200 });
  });
  assert.equal((await get("/voice-input/cdn/runtime/sherpa-onnx-wasm-web.wasm")).status, 503);
  assert.equal(fetched, "");
  const ok = await get("/voice-input/cdn/runtime/sherpa-onnx-wasm-web.wasm", {}, { RELEASE_FEED_ORIGIN: "https://feeds.dokod.example" });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "application/wasm");
  assert.equal(ok.headers.get("cache-control"), "no-store");
  assert.equal(fetched, `https://feeds.dokod.example/desktop/voice-input/${manifest.version}/runtime/sherpa-onnx-wasm-web.wasm`);
  assert.equal((await get("/voice-input/cdn/runtime/%2e%2e%2fsecret", {}, { RELEASE_FEED_ORIGIN: "https://feeds.dokod.example" })).status, 404);
});

test("the release serves the punctuation model its manifest names, byte for byte, with its license", async () => {
  const { punctuation } = JSON.parse(readFileSync(new URL("voice-input/voice-input.json", directory)));
  const [{ name, sizeBytes, sha256 }] = punctuation.files;
  const response = await get(`/voice-input/cdn/packages/${punctuation.id}/${name}`);
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.length, sizeBytes);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), sha256);
  const license = await get(`/voice-input/packages/${punctuation.id}/LICENSE.txt`);
  assert.equal(license.status, 200);
  assert.match(await license.text(), /FunASR project, Alibaba Group/);
});

test("the website can warm the app's entry, home and locale assets without exposing private routes", async () => {
  const response = await get("/workbench-prefetch.json");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^application\/json/);
  assert.equal(response.headers.get("cache-control"), "public, no-cache");
  assert.equal(response.headers.get("access-control-allow-origin"), "https://dokod.ai");
  const { boot, home, locales } = await response.json();
  const html = await (await get("/")).text();
  const manifest = JSON.parse(html.match(/id="dokod-boot-manifest"[^>]*>([^<]+)/)[1]);
  assert.deepEqual(boot.map(asset => asset.href), [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(match => match[1]));
  assert.deepEqual(locales, manifest.locales);
  const { js, css } = manifest.surfaceAssets.home;
  assert.deepEqual(new Set([...boot, ...home].map(asset => asset.href)), new Set([...boot.map(asset => asset.href), ...js, ...css]));
  for (const path of [...boot, ...home].map(asset => asset.href).concat(Object.values(locales))) {
    const asset = await get(path);
    assert.equal(asset.status, 200, path);
    assert.equal(asset.headers.get("access-control-allow-origin"), "https://dokod.ai", path);
    assert.match(asset.headers.get("cache-control"), /immutable/);
  }
  for (const path of ["/", "/web-config.json"]) assert.equal((await get(path)).headers.get("access-control-allow-origin"), null);
});
