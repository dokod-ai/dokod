import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import appWorker from "./app-worker.mjs";
import {
  WORKBENCH_BOOT_REPORT_SCRIPT_HASH,
  WORKBENCH_BOOT_SCRIPT_HASH,
  WORKBENCH_BOOT_THEME_SCRIPT_HASH,
  downloadMac,
  filePreviewPolicy,
  mobileDownload,
  releaseFeedOrigin,
  securityPolicy,
  voiceInputFile,
  webConfig,
  workbenchSecurityPolicy,
  workerFor,
} from "./worker.mjs";

const baseEnv = (assets = {}, overrides = {}) => ({
  ACCOUNT_LOGIN_URL: "https://app.dokod.example/auth/login",
  ACCOUNT_APP_ID: "example-app",
  PUBLIC_ORIGIN: "https://app.dokod.example",
  WEBSITE_URL: "https://dokod.example/",
  REALTIME_CONNECT_ORIGIN: "wss://ws.example",
  RESOURCE_STORAGE_ORIGIN: "",
  INLINE_RESOURCE_ORIGIN: "",
  IMAGE_DELIVERY_ORIGIN: "",
  WORKBENCH_ASSET_CACHE: "on",
  RELEASE_FEED_ORIGIN: "https://feeds.dokod.example",
  ASSETS: {
    fetch: async (request) => {
      const entry = assets[new URL(request.url).pathname];
      return entry === undefined
        ? new Response("missing", { status: 404 })
        : new Response(entry, { headers: { "Content-Type": "text/html" } });
    },
  },
  ...overrides,
});

const appFiles = {
  "/index.html": '<script id="dokod-web-config"><!--# include virtual="/web-config.json" --></script>',
  "/file-preview.html": "<p>preview</p>",
  "/annotation-assets/capture.html": "<!doctype html><title>capture</title>",
  "/voice-input/recognizer.js": "self.onmessage = null",
  "/voice-input/capture-worklet.js": "registerProcessor('capture', class extends AudioWorkletProcessor {})",
  "/voice-input/voice-input.json": JSON.stringify({
    version: "2.0.0",
    runtime: { files: [] },
    packages: [],
  }),
};

const getApp = (path, init, overrides) =>
  appWorker.fetch(new Request(`https://app.dokod.example${path}`, init), baseEnv(appFiles, overrides));

test("workerFor serves probes without assets, rejects writes, and catches handler errors", async () => {
  const w = workerFor(() => {
    throw new Error("boom");
  });
  assert.equal((await w.fetch(new Request("https://dokod.example/healthz"), baseEnv())).status, 200);
  assert.equal(await (await w.fetch(new Request("https://dokod.example/readyz"), baseEnv())).text(), "ok\n");
  assert.equal((await w.fetch(new Request("https://dokod.example/", { method: "POST" }), baseEnv())).status, 405);
  assert.equal((await w.fetch(new Request("https://dokod.example/"), baseEnv())).status, 500);
});

test("webConfig validates required settings and DataFinder configuration", () => {
  const cfg = webConfig(baseEnv());
  assert.equal("dataFinder" in cfg, false);
  assert.equal(cfg.assetCache, true);
  assert.equal(webConfig(baseEnv({}, { WORKBENCH_ASSET_CACHE: "off" })).assetCache, false);
  assert.throws(() => webConfig(baseEnv({}, { WORKBENCH_ASSET_CACHE: "maybe" })), /on or off/);
  assert.throws(() => webConfig(baseEnv({}, { WORKBENCH_ASSET_CACHE: undefined })), /required/);

  const withDataFinder = webConfig(baseEnv({}, {
    DATAFINDER_APP_ID: "1234",
    DATAFINDER_CHANNEL_DOMAIN: "https://analytics.example",
    DATAFINDER_ENVIRONMENT: "ppe",
  }));
  assert.deepEqual(withDataFinder.dataFinder, {
    appId: 1234,
    channelDomain: "https://analytics.example",
    environment: "ppe",
  });
  assert.throws(() => webConfig(baseEnv({}, {
    DATAFINDER_APP_ID: "1234",
    DATAFINDER_CHANNEL_DOMAIN: "http://insecure.example",
  })), /https origin/);
  assert.throws(() => webConfig(baseEnv({}, { DATAFINDER_APP_ID: "app-key" })), /must be a number/);
});

test("security CSP allows Cloudflare Web Analytics, exact workbench boot script hashes, and avatar CDNs without unsafe-inline", () => {
  const directive = (policy, name) => policy.split("; ").find((part) => part.startsWith(`${name} `));
  const basePolicy = securityPolicy(baseEnv());
  assert.equal(directive(basePolicy, "script-src"), "script-src 'self' 'wasm-unsafe-eval' https://static.cloudflareinsights.com");
  assert.equal(directive(basePolicy, "connect-src"), "connect-src 'self' wss://ws.example https://cloudflareinsights.com");

  assert.match(WORKBENCH_BOOT_THEME_SCRIPT_HASH, /^'sha256-[A-Za-z0-9+/]+='$/);
  assert.match(WORKBENCH_BOOT_REPORT_SCRIPT_HASH, /^'sha256-[A-Za-z0-9+/]+='$/);
  assert.match(WORKBENCH_BOOT_SCRIPT_HASH, /^'sha256-[A-Za-z0-9+/]+='?$/);
  const wbPolicy = workbenchSecurityPolicy(baseEnv());
  assert.equal(
    directive(wbPolicy, "script-src"),
    `script-src 'self' 'wasm-unsafe-eval' ${WORKBENCH_BOOT_THEME_SCRIPT_HASH} ${WORKBENCH_BOOT_REPORT_SCRIPT_HASH} ${WORKBENCH_BOOT_SCRIPT_HASH} https://static.cloudflareinsights.com https://challenges.cloudflare.com https://turing.captcha.qcloud.com https://turing.captcha.gtimg.com`,
  );
  assert.doesNotMatch(directive(wbPolicy, "script-src"), /unsafe-inline/);
  assert.equal(
    directive(wbPolicy, "connect-src"),
    "connect-src 'self' wss://ws.example https://cloudflareinsights.com https://turing.captcha.qcloud.com https://turing.captcha.gtimg.com",
  );
  assert.equal(
    directive(wbPolicy, "style-src"),
    "style-src 'self' 'unsafe-inline' https://turing.captcha.qcloud.com https://turing.captcha.gtimg.com",
  );

  // Feishu, Lark, and OAuth avatar hosts are allowed in img-src only.
  const directives = wbPolicy.split("; ");
  const imageSources = directives.find((part) => part.startsWith("img-src ")).split(" ").slice(1);
  for (const host of [
    "https://*.feishucdn.com",
    "https://*.larksuitecdn.com",
    "https://lh3.googleusercontent.com",
    "https://avatars.githubusercontent.com",
  ]) {
    assert.ok(imageSources.includes(host), host);
    assert.ok(directives.filter((part) => !part.startsWith("img-src ")).every((part) => !part.split(" ").includes(host)), host);
  }

  // Optional DataFinder widens connect-src only and fails closed on missing REALTIME_CONNECT_ORIGIN.
  const dfPolicy = workbenchSecurityPolicy(baseEnv({}, { DATAFINDER_APP_ID: "1234" }));
  assert.ok(directive(dfPolicy, "connect-src").includes("https://gator.uba.ap-southeast-1.volces.com"));
  assert.doesNotMatch(directive(dfPolicy, "script-src"), /volces\.com/);
  assert.doesNotMatch(directive(dfPolicy, "img-src"), /volces\.com/);
  assert.throws(() => workbenchSecurityPolicy(baseEnv({}, { REALTIME_CONNECT_ORIGIN: undefined })), /REALTIME_CONNECT_ORIGIN/);
});

test("filePreviewPolicy is sandboxed and only the public origin may frame it", () => {
  const policy = filePreviewPolicy(baseEnv());
  assert.match(policy, /sandbox allow-scripts/);
  assert.match(policy, /frame-ancestors https:\/\/app\.dokod\.example;/);
});

const appWrangler = JSON.parse(readFileSync(new URL("./wrangler.app.jsonc", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, ""));

test("releaseFeedOrigin trims trailing slashes and rejects non-https or query URLs", () => {
  assert.equal(releaseFeedOrigin({}), "");
  assert.equal(releaseFeedOrigin({ RELEASE_FEED_ORIGIN: "  " }), "");
  assert.equal(releaseFeedOrigin({ RELEASE_FEED_ORIGIN: "https://feeds.dokod.example/" }), "https://feeds.dokod.example");
  assert.equal(
    releaseFeedOrigin({ RELEASE_FEED_ORIGIN: "https://feeds.dokod.example/releases///" }),
    "https://feeds.dokod.example/releases",
  );
  for (const invalid of [
    "http://feeds.dokod.example",
    "https://user:pass@feeds.dokod.example",
    "https://feeds.dokod.example?x=1",
    "https://feeds.dokod.example#frag",
    "not-a-url",
  ]) {
    assert.throws(() => releaseFeedOrigin({ RELEASE_FEED_ORIGIN: invalid }), /https URL/, invalid);
  }
});

test("app.dokod.ai allows Cloud Storage transfers and the shared CDN for originals and previews", () => {
  const vars = appWrangler.vars;
  assert.equal(vars.DATAFINDER_APP_ID, "");
  assert.equal(vars.RELEASE_FEED_ORIGIN, "");
  const policy = workbenchSecurityPolicy(vars);
  const storage = "https://storage.googleapis.com";
  const cdn = "https://static.dokod.ai";
  assert.equal(vars.PUBLIC_ORIGIN, "https://app.dokod.ai");
  assert.equal(vars.RESOURCE_STORAGE_ORIGIN, storage);
  const directives = policy.split("; ").map((part) => part.split(" "));
  for (const origin of [storage, cdn]) {
    const allowed = directives.flatMap(([name, ...sources]) => sources.filter((source) => source === origin).map(() => name));
    assert.deepEqual(allowed.sort(), ["connect-src", "img-src", "media-src"], origin);
  }
  assert.deepEqual(directives.find(([name]) => name === "connect-src"), [
    "connect-src", "'self'", "wss://ws.dokod.ai", "https://cloudflareinsights.com", storage, cdn,
    "https://turing.captcha.qcloud.com", "https://turing.captcha.gtimg.com",
  ]);
  const withDataFinder = workbenchSecurityPolicy({ ...vars, DATAFINDER_APP_ID: "1234" })
    .split("; ")
    .map((part) => part.split(" "))
    .find(([name]) => name === "connect-src");
  assert.ok(withDataFinder.includes("https://gator.uba.ap-southeast-1.volces.com"));
});

test("annotation capture page on app origin blocks all network fetches", async () => {
  const capture = await getApp("/annotation-assets/capture.html");
  assert.equal(capture.status, 200);
  const policy = capture.headers.get("content-security-policy");
  const directive = (name) => policy.split("; ").find((part) => part.startsWith(`${name} `));
  assert.equal(directive("connect-src"), "connect-src 'none'");
  assert.equal(directive("frame-ancestors"), "frame-ancestors 'self'");
});

test("voice input runtime and package files are streamed from RELEASE_FEED_ORIGIN", async (t) => {
  const requested = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    requested.push(String(url));
    if (String(url).endsWith("ort-wasm-simd-threaded.wasm")) return new Response("wasm-bytes", { status: 200 });
    if (String(url).endsWith("model.int8.onnx")) return new Response("model-bytes", { status: 200 });
    return new Response("missing", { status: 404 });
  });

  const wasm = await getApp("/voice-input/cdn/runtime/ort-wasm-simd-threaded.wasm");
  assert.equal(wasm.status, 200);
  assert.equal(wasm.headers.get("content-type"), "application/wasm");
  assert.equal(wasm.headers.get("cache-control"), "no-store");
  assert.equal(await wasm.text(), "wasm-bytes");

  const model = await getApp("/voice-input/cdn/packages/sensevoice-zh-en-ja-ko-yue/model.int8.onnx");
  assert.equal(model.status, 200);
  assert.equal(model.headers.get("content-type"), "application/octet-stream");
  assert.equal(await model.text(), "model-bytes");

  assert.deepEqual(requested, [
    "https://feeds.dokod.example/desktop/voice-input/2.0.0/runtime/ort-wasm-simd-threaded.wasm",
    "https://feeds.dokod.example/desktop/voice-input/2.0.0/packages/sensevoice-zh-en-ja-ko-yue/model.int8.onnx",
  ]);

  for (const invalid of [
    "/voice-input/cdn/runtime/../secret",
    "/voice-input/cdn/packages/bad/sub/file.onnx",
    "/voice-input/cdn/other/file.bin",
  ]) {
    assert.equal((await getApp(invalid)).status, 404, invalid);
  }
  assert.equal((await getApp("/voice-input/cdn/runtime/missing.wasm")).status, 404);
});

test("the punctuation model is joined from the parts the build ships, whole or from where a phone stopped", async (t) => {
  t.mock.method(globalThis, "fetch", async () => assert.fail("the release CDN has no punctuation model"));
  const path = "/voice-input/cdn/packages/punctuation-xx/model.onnx";
  const files = {
    "/voice-input/voice-input.json": JSON.stringify({
      version: "2.0.0",
      punctuation: { id: "punctuation-xx", files: [{ name: "model.onnx", sizeBytes: 10 }], partBytes: 4 },
    }),
    [`${path}.0`]: "0123",
    [`${path}.1`]: "4567",
    [`${path}.2`]: "89",
  };
  // The parts are assets next to the CDN path's own prefix.
  const assets = Object.fromEntries(Object.entries(files).map(([name, body]) => [name.replace("/cdn/", "/"), body]));
  const get = (init, from = assets) =>
    appWorker.fetch(new Request(`https://app.dokod.example${path}`, init), baseEnv(from));

  const whole = await get();
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get("cache-control"), "no-store");
  assert.equal(whole.headers.get("accept-ranges"), "bytes");
  assert.equal(await whole.text(), "0123456789");

  for (const start of [0, 3, 4, 6, 9]) {
    const rest = await get({ headers: { Range: `bytes=${start}-` } });
    assert.equal(rest.status, 206);
    assert.equal(rest.headers.get("content-range"), `bytes ${start}-9/10`);
    assert.equal(await rest.text(), "0123456789".slice(start));
  }
  const beyond = await get({ headers: { Range: "bytes=10-" } });
  assert.deepEqual([beyond.status, beyond.headers.get("content-range")], [416, "bytes */10"]);
  const head = await get({ method: "HEAD" });
  assert.deepEqual([head.status, await head.text()], [200, ""]);

  const { [`${path.replace("/cdn/", "/")}.0`]: _first, ...withoutFirst } = assets;
  assert.equal((await get({}, withoutFirst)).status, 502);
  const { [`${path.replace("/cdn/", "/")}.2`]: _last, ...withoutLast } = assets;
  await assert.rejects((await get({}, withoutLast)).text());
});

test("voice input files fail cleanly when RELEASE_FEED_ORIGIN, upstream, or manifest is unavailable", async (t) => {
  assert.equal((await getApp("/voice-input/cdn/runtime/ort.wasm", {}, { RELEASE_FEED_ORIGIN: "" })).status, 503);

  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("network down");
  });
  assert.equal((await getApp("/voice-input/cdn/runtime/ort.wasm")).status, 502);

  const missingManifest = await voiceInputFile(
    new Request("https://app.dokod.example/voice-input/cdn/runtime/ort.wasm"),
    baseEnv({}),
    "/voice-input/cdn/runtime/ort.wasm",
    securityPolicy(baseEnv()),
  );
  assert.equal(missingManifest.status, 503);
});

test("Mac download follows the stable DMG without caching or forwarding the user's request", async (t) => {
  const manifestUrl = "https://feeds.dokod.example/desktop/stable/latest-mac.yml";
  const downloadBase = "https://dokod.ai/desktop/stable/";
  let manifest = "version: 0.0.2\nfiles:\n  - url: dokod-0.0.2-mac-arm64.zip\n  - url: dokod-0.0.2-mac-arm64.dmg\n";
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, manifestUrl);
    assert.equal(options.headers, undefined);
    return new Response(manifest);
  });
  const run = (overrides) => downloadMac(
    new Request("https://dokod.example/download/mac", { headers: { cookie: "example=value" } }),
    baseEnv({}, overrides),
    securityPolicy(baseEnv()),
  );
  const result = await run();
  assert.equal(result.status, 302);
  assert.equal(result.headers.get("location"), downloadBase + "dokod-0.0.2-mac-arm64.dmg");
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.equal((await run({ RELEASE_FEED_ORIGIN: "" })).status, 503);
  manifest = "files:\n  - url: https://other.example/dokod-0.0.2-mac-arm64.dmg\n";
  assert.equal((await run()).status, 503);
});

const MOBILE_CDN = "https://feeds.dokod.example/mobile/";
const ANDROID_CDN = MOBILE_CDN + "android/stable/";
const ANDROID_DOWNLOAD = "https://dokod.ai/mobile/android/stable/";
const androidFeed = {
  versionCode: 12, versionName: "0.2.0", apk: "dokod-0.2.0-12.apk", size: 102901618,
  sha256: "a".repeat(64), minSupportedVersionCode: 10, notes: "修复登录",
};
const mobileWorker = workerFor((request, env, { pathname }) =>
  mobileDownload(request, env, pathname, securityPolicy(env)),
);

test("Android update feed publishes the newest APK with an absolute, checked URL", async (t) => {
  let feed = androidFeed;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, ANDROID_CDN + "latest.json");
    assert.equal(options.headers, undefined);
    return new Response(JSON.stringify(feed));
  });
  const get = (path) => mobileWorker.fetch(new Request("https://dokod.example" + path, { headers: { cookie: "example=value" } }), baseEnv());
  const latest = await get("/download/android/latest.json");
  assert.equal(latest.status, 200);
  assert.equal(latest.headers.get("cache-control"), "no-store");
  assert.match(latest.headers.get("content-type"), /^application\/json/);
  assert.deepEqual(await latest.json(), {
    versionCode: 12, versionName: "0.2.0", apkUrl: ANDROID_DOWNLOAD + "dokod-0.2.0-12.apk", size: 102901618,
    sha256: "a".repeat(64), minSupportedVersionCode: 10, notes: "修复登录",
  });
  const download = await get("/download/android");
  assert.equal(download.status, 302);
  assert.equal(download.headers.get("location"), ANDROID_DOWNLOAD + "dokod-0.2.0-12.apk");

  for (const broken of [
    { ...androidFeed, apk: "../other.apk" },
    { ...androidFeed, apk: "https://other.example/dokod-0.2.0-12.apk" },
    { ...androidFeed, apk: "dokod-0.1.0-4.apk" },
    { ...androidFeed, apk: "dokod-0.2.0-13.apk" },
    { ...androidFeed, sha256: "xyz" },
    { ...androidFeed, versionCode: 0 },
    { ...androidFeed, size: 600 * 1024 * 1024 },
    { ...androidFeed, versionName: "latest" },
    { ...androidFeed, versionName: "0.1.0+build.12", versionCode: 12, apk: "dokod-0.1.0+build.12-12.apk" },
    { ...androidFeed, versionName: "0.2.0-beta.1", apk: "dokod-0.2.0-beta.1-12.apk" },
    { ...androidFeed, minSupportedVersionCode: 99 },
    { ...androidFeed, notes: ["x"] },
    [androidFeed],
    "not an object",
  ]) {
    feed = broken;
    assert.equal((await get("/download/android/latest.json")).status, 503, JSON.stringify(broken));
    assert.equal((await get("/download/android")).status, 503);
  }
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  assert.equal((await get("/download/android/latest.json")).status, 503);
});

test("iOS update feeds are per channel and only link to Apple in that channel's shape", async (t) => {
  const feeds = {
    [MOBILE_CDN + "ios/testflight/latest.json"]: { version: "0.2.0", build: 31, minSupportedBuild: 20, url: "https://testflight.apple.com/join/AbC123", notes: "新版" },
    [MOBILE_CDN + "ios/appstore/latest.json"]: { version: "0.1.0", build: 12, url: "https://apps.apple.com/us/app/dokod/id6845924456" },
  };
  const requested = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    requested.push(url);
    return feeds[url] === undefined ? new Response(null, { status: 404 }) : new Response(JSON.stringify(feeds[url]));
  });
  const get = (path) => mobileWorker.fetch(new Request("https://dokod.example" + path), baseEnv());

  const testflight = await get("/download/ios/latest.json?channel=testflight");
  assert.deepEqual(await testflight.json(), { channel: "testflight", ...feeds[MOBILE_CDN + "ios/testflight/latest.json"] });
  assert.deepEqual(requested, [MOBILE_CDN + "ios/testflight/latest.json"]);
  assert.deepEqual(await (await get("/download/ios/latest.json?channel=appstore")).json(), { channel: "appstore", ...feeds[MOBILE_CDN + "ios/appstore/latest.json"] });
  assert.equal((await get("/download/ios/latest.json")).status, 400);
  assert.equal((await get("/download/ios/latest.json?channel=constructor")).status, 400);
  assert.equal((await get("/download/ios/latest.json?channel=beta")).status, 400);

  const both = await get("/download/ios");
  assert.equal(both.status, 302);
  assert.equal(both.headers.get("location"), "https://apps.apple.com/us/app/dokod/id6845924456");
  assert.equal(both.headers.get("cache-control"), "no-store");
  delete feeds[MOBILE_CDN + "ios/appstore/latest.json"];
  assert.equal((await get("/download/ios")).headers.get("location"), "https://testflight.apple.com/join/AbC123");
  assert.equal((await get("/download/ios/latest.json?channel=appstore")).status, 503);
});

test("iOS feeds refuse links that are not plain Apple pages of the channel", async (t) => {
  const base = { version: "0.2.0", build: 31 };
  let feed;
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(feed)));
  const get = (path) => mobileWorker.fetch(new Request("https://dokod.example" + path), baseEnv());
  const bad = [
    ["testflight", { ...base, url: "https://evil.example/join/abc" }],
    ["testflight", { ...base, url: "http://testflight.apple.com/join/abc" }],
    ["testflight", { ...base, url: "https://user:pw@testflight.apple.com/join/abc" }],
    ["testflight", { ...base, url: "https://testflight.apple.com:8443/join/abc" }],
    ["testflight", { ...base, url: "https://testflight.apple.com/" }],
    ["testflight", { ...base, url: "https://testflight.apple.com/elsewhere/abc" }],
    ["testflight", { ...base, url: ["https://testflight.apple.com/join/abc"] }],
    ["testflight", { ...base }],
    ["testflight", { ...base, url: "https://apps.apple.com/app/id1" }],
    ["appstore", { ...base, url: "https://testflight.apple.com/join/abc" }],
    ["appstore", { ...base, url: "https://apps.apple.com:8888/" }],
    ["appstore", { ...base, url: "https://apps.apple.com/" }],
    ["appstore", { ...base, url: ["https://apps.apple.com/app/id123"] }],
    ["appstore", { ...base, url: "https://apps.apple.com/app/not-an-id" }],
    ["testflight", { ...base, url: "https://testflight.apple.com/join/abc", build: 0 }],
    ["testflight", { ...base, url: "https://testflight.apple.com/join/abc", minSupportedBuild: 99 }],
    ["testflight", { ...base, url: "https://testflight.apple.com/join/abc", version: "v2" }],
    ["testflight", { ...base, url: "https://testflight.apple.com/join/abc", version: "0.2.0+7" }],
  ];
  for (const [channel, candidate] of bad) {
    feed = candidate;
    assert.equal((await get(`/download/ios/latest.json?channel=${channel}`)).status, 503, JSON.stringify([channel, candidate]));
  }
  feed = { ...base, url: "https://apps.apple.com/app/id123?uo=4#top" };
  assert.equal((await (await get("/download/ios/latest.json?channel=appstore")).json()).url, "https://apps.apple.com/app/id123");
  feed = { ...base, url: "https://apps.apple.com/app/dokod/id123" };
  assert.equal((await get("/download/ios/latest.json?channel=appstore")).status, 200);
});
