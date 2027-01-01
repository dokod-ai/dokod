// Shared Cloudflare Worker primitives for dokod-web-app (`app-worker.mjs`) and
// dokod-web-landing (`landing-worker.mjs`): CSP, caching classes, asset routing,
// voice input CDN proxy, and desktop/mobile download feeds.

const IMAGE_SOURCES = [
  // Migrated Account rows from AWS store public CloudFront avatar URLs with an empty avatarObjectKey.
  "https://d3h9x2vk0yfrp5.cloudfront.net",
  "https://logos.composio.dev",
  "https://assets.composio.dev",
  "https://cdn.jsdelivr.net",
  "https://raw.githubusercontent.com",
  "https://avatars.githubusercontent.com",
  // Google sign-in profile pictures; the Account service returns the URL unchanged.
  "https://lh3.googleusercontent.com",
  "https://*.feishucdn.com",
  "https://*.larksuitecdn.com",
  "https://fonts.gstatic.com",
];
const ANALYTICS_SCRIPT_ORIGIN = "https://static.cloudflareinsights.com";
const ANALYTICS_CONNECT_ORIGIN = "https://cloudflareinsights.com";
const DATAFINDER_DEFAULT_ORIGIN = "https://gator.uba.ap-southeast-1.volces.com";
const TENCENT_CAPTCHA_ORIGINS = ["https://turing.captcha.qcloud.com", "https://turing.captcha.gtimg.com"];
// Human verification on sign-in. Tencent Captcha injects its own stylesheet and loads
// images/scripts from both hosts, so a script-src entry alone leaves the popup unstyled.
const AUTH_CAPTCHA_ORIGINS = {
  script: ["https://challenges.cloudflare.com", ...TENCENT_CAPTCHA_ORIGINS],
  style: TENCENT_CAPTCHA_ORIGINS,
  img: TENCENT_CAPTCHA_ORIGINS,
  // getsig / verify are XHR calls made from the page itself (the SDK is not sandboxed in an iframe).
  connect: TENCENT_CAPTCHA_ORIGINS,
};
/** Exact SHA-256 CSP hashes of the inline theme, startup report and prefetch scripts in `index.html`. */
export const WORKBENCH_BOOT_THEME_SCRIPT_HASH = "'sha256-dQ5AqW5w660WEqDTc4fkDLuXjvJnFjM3rrom5uPFCJk='";
export const WORKBENCH_BOOT_REPORT_SCRIPT_HASH = "'sha256-ZCHRH8QQ9bn2BXWKoor1BNU3k1rlBU3Phb2OzXyHj20='";
export const WORKBENCH_BOOT_SCRIPT_HASH = "'sha256-rUmuZmXpVsnp6S3z3h9AQZAOeN9MECHCTfJRA3X/ZAw='";
const CAPTURE_POLICY =
  "default-src 'none'; script-src 'self'; connect-src 'none'; img-src blob: data:; font-src blob: data:; style-src 'unsafe-inline'; frame-src about:; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";
const CONFIG_INCLUDE = '<!--# include virtual="/web-config.json" -->';

const NO_STORE = "no-store";
const REVALIDATE = "public, no-cache";
const IMMUTABLE = "public, max-age=31536000, immutable";
const FONT = "public, max-age=604800";
/** Written by the landing build: canonical public paths and prerendered pages per locale. */
const LANDING_LOCALE_PAGES = "/landing/locales/index.json";

function origins(...values) {
  return [...new Set(values.filter(Boolean))].map((value) => ` ${value}`).join("");
}

function required(env, name) {
  const value = env[name];
  if (typeof value !== "string" || !value) throw new Error(`${name} is required`);
  return value;
}

export function securityPolicy(env, options = {}) {
  const resource = env.RESOURCE_STORAGE_ORIGIN;
  const inlineResource = env.INLINE_RESOURCE_ORIGIN;
  const image = env.IMAGE_DELIVERY_ORIGIN;
  const inlineHashes = Array.isArray(options.inlineScriptHashes)
    ? options.inlineScriptHashes.filter(Boolean)
    : [];
  const extra = (name) => (Array.isArray(options[name]) ? options[name].filter(Boolean) : []);
  const extraScriptOrigins = extra("extraScriptOrigins");
  const extraStyleOrigins = extra("extraStyleOrigins");
  const extraImageOrigins = extra("extraImageOrigins");
  const extraConnectOrigins = extra("extraConnectOrigins");
  const scriptSrc = [
    "'self'",
    "'wasm-unsafe-eval'",
    ...inlineHashes,
    ANALYTICS_SCRIPT_ORIGIN,
    ...extraScriptOrigins,
  ].join(" ");
  const frameAncestors = options.frameAncestors ?? "'none'";
  return [
    "default-src 'none'",
    `script-src ${scriptSrc}`,
    `style-src 'self' 'unsafe-inline'${origins(...extraStyleOrigins)}`,
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    `media-src 'self' blob: data:${origins(resource, inlineResource)}`,
    `img-src 'self' data: blob: ${IMAGE_SOURCES.join(" ")}${origins(resource, inlineResource, image, ...extraImageOrigins)}`,
    `connect-src 'self'${origins(env.REALTIME_CONNECT_ORIGIN, ANALYTICS_CONNECT_ORIGIN, resource, inlineResource, ...extraConnectOrigins)}`,
    "frame-src 'self' blob: https:",
    `frame-ancestors ${frameAncestors}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

export function dataFinderOrigin(env) {
  const raw = (env.DATAFINDER_CHANNEL_DOMAIN ?? "").trim();
  if (raw) {
    let parsed = null;
    try {
      parsed = new URL(raw);
    } catch {
      // Reported below.
    }
    if (parsed?.protocol !== "https:" || parsed.origin !== raw || parsed.username || parsed.password) {
      throw new Error("DATAFINDER_CHANNEL_DOMAIN must be an https origin");
    }
    return raw;
  }
  return (env.DATAFINDER_APP_ID ?? "").trim() ? DATAFINDER_DEFAULT_ORIGIN : "";
}

export function dataFinderConfig(env) {
  const channelDomain = dataFinderOrigin(env);
  const appId = (env.DATAFINDER_APP_ID ?? "").trim();
  if (!appId) return null;
  if (!/^[1-9]\d{0,14}$/.test(appId)) throw new Error("DATAFINDER_APP_ID must be a number");
  const environment = (env.DATAFINDER_ENVIRONMENT ?? "").trim();
  return {
    appId: Number(appId),
    channelDomain,
    ...(environment ? { environment } : {}),
  };
}

export function workbenchSecurityPolicy(env) {
  required(env, "REALTIME_CONNECT_ORIGIN");
  return securityPolicy(env, {
    inlineScriptHashes: [WORKBENCH_BOOT_THEME_SCRIPT_HASH, WORKBENCH_BOOT_REPORT_SCRIPT_HASH, WORKBENCH_BOOT_SCRIPT_HASH],
    extraScriptOrigins: AUTH_CAPTCHA_ORIGINS.script,
    extraStyleOrigins: AUTH_CAPTCHA_ORIGINS.style,
    extraImageOrigins: AUTH_CAPTCHA_ORIGINS.img,
    extraConnectOrigins: [...AUTH_CAPTCHA_ORIGINS.connect, dataFinderOrigin(env)],
  });
}

export function filePreviewPolicy(env) {
  return `default-src 'none'; sandbox allow-scripts; base-uri 'none'; object-src 'none'; form-action 'none'; frame-src 'none'; frame-ancestors ${required(env, "PUBLIC_ORIGIN")}; script-src 'unsafe-inline' https: data: blob:; style-src 'unsafe-inline' https: data: blob:; img-src https: data: blob:; media-src https: data: blob:; font-src https: data: blob:; connect-src https:`;
}

export function webConfig(env) {
  const dataFinder = dataFinderConfig(env);
  return {
    accountLoginUrl: required(env, "ACCOUNT_LOGIN_URL"),
    // The Account application this deployment signs users into; Account configures one per deployment.
    accountAppId: required(env, "ACCOUNT_APP_ID"),
    publicOrigin: required(env, "PUBLIC_ORIGIN"),
    ...(env.WEBSITE_URL ? { websiteUrl: env.WEBSITE_URL } : {}),
    assetCache: assetCache(env),
    ...(dataFinder ? { dataFinder } : {}),
  };
}

/** Whether a desktop shell may keep the workbench's hashed assets on disk (`/asset-cache.js`). */
function assetCache(env) {
  const value = required(env, "WORKBENCH_ASSET_CACHE");
  if (value !== "on" && value !== "off") throw new Error("WORKBENCH_ASSET_CACHE must be on or off");
  return value === "on";
}

// Canonical root-level client-side routes for the workbench SPA (used by landing-worker redirects).
const WORKBENCH_ROOT_PREFIXES = [
  "/tasks",
  "/activity",
  "/drive",
  "/usage",
  "/computers",
  "/workspaces",
  "/channels",
  "/extensions",
  "/automations",
  "/ui-showcase",
];

function isWorkbenchRootRoute(path) {
  return WORKBENCH_ROOT_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

function cacheFor(kind, status) {
  if (status !== 200 && status !== 206 && status !== 304) return NO_STORE;
  return kind;
}

function headers(source, cacheControl, policy, contentType) {
  const result = new Headers(source);
  result.delete("content-length");
  result.set("Cache-Control", cacheControl);
  result.set("X-Content-Type-Options", "nosniff");
  result.set("Referrer-Policy", "no-referrer");
  if (policy) result.set("Content-Security-Policy", policy);
  if (contentType) result.set("Content-Type", contentType);
  return result;
}

function text(status, body, request, env, contentType = "text/plain; charset=utf-8") {
  return new Response(request.method === "HEAD" ? null : body, {
    status,
    headers: headers({}, NO_STORE, securityPolicy(env), contentType),
  });
}

function lookup(env, request, path) {
  const url = new URL(request.url);
  url.pathname = path;
  url.search = "";
  return env.ASSETS.fetch(new Request(url, request));
}

async function found(env, request, ...paths) {
  for (const path of paths) {
    const response = await lookup(env, request, path);
    if (response.status !== 404) return response;
  }
  return null;
}

/** Wraps an asset response with a cache class, the policy and an optional content type. */
function decorate(response, kind, policy, contentType) {
  return new Response(response.body, {
    status: response.status,
    headers: headers(response.headers, cacheFor(kind, response.status), policy, contentType),
  });
}

/** Inlines the public config into the page, so the page needs no extra request. */
async function withInlinedConfig(response, request, env, policy) {
  const out = headers(response.headers, NO_STORE, policy);
  out.delete("etag");
  if (request.method === "HEAD" || response.status !== 200)
    return new Response(request.method === "HEAD" ? null : response.body, { status: response.status, headers: out });
  const inline = JSON.stringify(webConfig(env)).replaceAll("<", "\\u003c");
  const html = (await response.text()).replace(CONFIG_INCLUDE, () => inline);
  return new Response(html, { status: response.status, headers: out });
}

function notFound(request, env) {
  return text(404, "not found\n", request, env);
}

// Assets ship with the Worker version, so one isolate reads the manifest once per binding.
const localePagesByAssets = new WeakMap();

function landingLocalePages(env, request) {
  let pending = localePagesByAssets.get(env.ASSETS);
  if (!pending) {
    const url = new URL(LANDING_LOCALE_PAGES, request.url);
    pending = env.ASSETS.fetch(new Request(url)).then((response) => {
      if (!response.ok) throw new Error(`landing locale pages unavailable: ${response.status}`);
      return response.json();
    });
    pending.catch(() => localePagesByAssets.delete(env.ASSETS));
    localePagesByAssets.set(env.ASSETS, pending);
  }
  return pending;
}

export function workerFor(handler) {
  return {
    async fetch(request, env) {
      try {
        if (request.method !== "GET" && request.method !== "HEAD") return text(405, "", request, env);
        const url = new URL(request.url);
        if (url.pathname === "/healthz" || url.pathname === "/readyz") return text(200, "ok\n", request, env);
        return await handler(request, env, url);
      } catch (error) {
        console.error(JSON.stringify({ event: "web_worker_failed", message: String(error?.message ?? error) }));
        return new Response(request.method === "HEAD" ? null : "unavailable\n", {
          status: 500,
          headers: headers({}, NO_STORE, null, "text/plain; charset=utf-8"),
        });
      }
    },
  };
}

export function releaseFeedOrigin(env) {
  const raw = (env.RELEASE_FEED_ORIGIN ?? "").trim().replace(/\/+$/, "");
  if (!raw) return "";
  let parsed = null;
  try {
    parsed = new URL(raw);
  } catch {
    // Reported below.
  }
  if (parsed?.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("RELEASE_FEED_ORIGIN must be an https URL without query or fragment");
  }
  return raw;
}

export async function downloadMac(request, env, security) {
  const feedOrigin = releaseFeedOrigin(env);
  if (!feedOrigin) return text(503, "Download unavailable. Please try again later.", request, env);
  // Read the manifest directly from the release bucket (same-zone Worker subrequests bypass sibling Workers),
  // then redirect browsers to the Cloudflare-fronted dokod.ai/desktop/stable/ download URL.
  const manifestUrl = `${feedOrigin}/desktop/stable/latest-mac.yml`;
  const downloadBase = "https://dokod.ai/desktop/stable/";
  const feed = await fetch(manifestUrl, { signal: AbortSignal.timeout(10000) }).catch(() => null);
  const manifest = feed?.ok ? await feed.text().catch(() => "") : "";
  const dmg = /^\s*- url: (dokod-\d+\.\d+\.\d+-mac-arm64\.dmg)\s*$/m.exec(manifest)?.[1];
  if (!dmg) return text(503, "Download unavailable. Please try again later.", request, env);
  return new Response(null, { status: 302, headers: headers({ Location: downloadBase + dmg }, NO_STORE, security) });
}

const ANDROID_DOWNLOAD_BASE = "https://dokod.ai/mobile/android/stable/";
const ANDROID_MAX_BYTES = 500 * 1024 * 1024;
// The version becomes part of a CDN file name, so it is plain x.y.z: no "+" build metadata or pre-release tail.
const RELEASE_VERSION = /^\d+\.\d+\.\d+$/;
const NOTES_LIMIT = 500;

const isCount = (value) => Number.isSafeInteger(value) && value > 0;
const validNotes = (notes) => notes === undefined || (typeof notes === "string" && notes.length <= NOTES_LIMIT);

/**
 * The newest self-distributed Android build, read from the release feed the mobile pipeline overwrites on every
 * release (`stable/latest.json`). Anything that does not look exactly like a release is treated as no release,
 * so a half-written feed never sends a phone to a wrong file. The APK name is derived from the version fields and
 * must equal the feed's `apk`: a feed that announces one version but names another version's file is refused.
 */
async function androidRelease(env) {
  const feedOrigin = releaseFeedOrigin(env);
  if (!feedOrigin) return null;
  const feed = await fetch(`${feedOrigin}/mobile/android/stable/latest.json`, { signal: AbortSignal.timeout(10000) }).catch(() => null);
  const body = feed?.ok ? await feed.json().catch(() => null) : null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { versionCode, versionName, apk, sha256, size, minSupportedVersionCode, notes } = body;
  if (!isCount(versionCode) || !isCount(size) || size > ANDROID_MAX_BYTES) return null;
  if (typeof versionName !== "string" || !RELEASE_VERSION.test(versionName)) return null;
  if (apk !== `dokod-${versionName}-${versionCode}.apk`) return null;
  if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) return null;
  if (minSupportedVersionCode !== undefined && (!isCount(minSupportedVersionCode) || minSupportedVersionCode > versionCode)) return null;
  if (!validNotes(notes)) return null;
  return {
    versionCode, versionName, apkUrl: ANDROID_DOWNLOAD_BASE + apk, sha256, size,
    ...(minSupportedVersionCode === undefined ? {} : { minSupportedVersionCode }),
    ...(notes === undefined ? {} : { notes }),
  };
}

/** `/download/android/latest.json`: what the Android app reads to learn there is a newer build. */
export async function androidLatest(request, env) {
  const release = await androidRelease(env);
  if (!release) return text(503, "Update feed unavailable. Please try again later.", request, env);
  return text(200, JSON.stringify(release), request, env, "application/json; charset=utf-8");
}

/** `/download/android`: the APK itself, for someone installing by hand. */
export async function downloadAndroid(request, env, security) {
  const release = await androidRelease(env);
  if (!release) return text(503, "Download unavailable. Please try again later.", request, env);
  return new Response(null, { status: 302, headers: headers({ Location: release.apkUrl }, NO_STORE, security) });
}

/**
 * iOS has two channels with their own newest build: TestFlight testers and the App Store can be on different
 * versions, so each has its own feed and an app only ever hears about the channel it was installed from.
 */
const IOS_CHANNELS = {
  testflight: { feed: "ios/testflight/latest.json", host: "testflight.apple.com", path: /^\/join\/[A-Za-z0-9]+$/ },
  appstore: { feed: "ios/appstore/latest.json", host: "apps.apple.com", path: /^\/(?:[a-z]{2}\/)?app\/(?:[^/]+\/)?id\d+$/ },
};

/** An https Apple link in the shape that channel uses, rebuilt from its parts (no port, credentials, query or fragment). */
function appleLink(value, { host, path }) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.hostname !== host || url.port !== "" || url.username || url.password) return null;
    return path.test(url.pathname) ? url.origin + url.pathname : null;
  } catch {
    return null;
  }
}

async function iosRelease(env, channel) {
  const definition = IOS_CHANNELS[channel];
  if (!definition) return null;
  const feedOrigin = releaseFeedOrigin(env);
  if (!feedOrigin) return null;
  const feed = await fetch(`${feedOrigin}/mobile/${definition.feed}`, { signal: AbortSignal.timeout(10000) }).catch(() => null);
  const body = feed?.ok ? await feed.json().catch(() => null) : null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { version, build, minSupportedBuild, url, notes } = body;
  if (typeof version !== "string" || !RELEASE_VERSION.test(version) || !isCount(build)) return null;
  if (minSupportedBuild !== undefined && (!isCount(minSupportedBuild) || minSupportedBuild > build)) return null;
  const link = appleLink(url, definition);
  if (!link || !validNotes(notes)) return null;
  return {
    channel, version, build, url: link,
    ...(minSupportedBuild === undefined ? {} : { minSupportedBuild }),
    ...(notes === undefined ? {} : { notes }),
  };
}

/** `/download/ios/latest.json?channel=testflight|appstore`: the newest build of the channel the app came from. */
export async function iosLatest(request, env) {
  const channel = new URL(request.url).searchParams.get("channel") ?? "";
  if (!Object.hasOwn(IOS_CHANNELS, channel)) return text(400, "Unknown channel.", request, env);
  const release = await iosRelease(env, channel);
  if (!release) return text(503, "Update feed unavailable. Please try again later.", request, env);
  return text(200, JSON.stringify(release), request, env, "application/json; charset=utf-8");
}

/** `/download/ios`: for a person, not an app. The App Store when the app is listed there, otherwise TestFlight. */
export async function downloadIos(request, env, security) {
  const release = (await iosRelease(env, "appstore")) ?? (await iosRelease(env, "testflight"));
  if (!release) return text(503, "Download unavailable. Please try again later.", request, env);
  return new Response(null, { status: 302, headers: headers({ Location: release.url }, NO_STORE, security) });
}

/** The mobile release routes, or undefined when the path is not one of them. */
export function mobileDownload(request, env, path, security) {
  if (path === "/download/android/latest.json") return androidLatest(request, env);
  if (path === "/download/android") return downloadAndroid(request, env, security);
  if (path === "/download/ios/latest.json") return iosLatest(request, env);
  if (path === "/download/ios") return downloadIos(request, env, security);
  return undefined;
}

/** The published voice input files the page may fetch: `runtime/<name>` and `packages/<id>/<name>`. */
const VOICE_INPUT_CDN_FILE =
  /^(?:runtime\/[A-Za-z0-9][A-Za-z0-9._-]*|packages\/[a-z0-9][a-z0-9-]{0,39}\/[A-Za-z0-9][A-Za-z0-9._-]*)$/;

// The manifest ships with the Worker version, so one isolate reads it once per binding.
const voiceInputManifestByAssets = new WeakMap();

/** The manifest published with the Web build; pins the voice input version and file digests. */
function voiceInputManifest(env, request, manifestPath = "/voice-input/voice-input.json") {
  let pending = voiceInputManifestByAssets.get(env.ASSETS);
  if (!pending) {
    const url = new URL(manifestPath, request.url);
    pending = env.ASSETS.fetch(new Request(url)).then(async (response) => {
      if (!response.ok) throw new Error(`voice input manifest unavailable: ${response.status}`);
      const manifest = await response.json();
      if (typeof manifest?.version !== "string" || !RELEASE_VERSION.test(manifest.version)) {
        throw new Error("voice input manifest has no version");
      }
      return manifest;
    });
    pending.catch(() => voiceInputManifestByAssets.delete(env.ASSETS));
    voiceInputManifestByAssets.set(env.ASSETS, pending);
  }
  return pending;
}

function voiceInputContentType(file) {
  if (file.endsWith(".wasm")) return "application/wasm";
  if (file.endsWith(".js")) return "application/javascript; charset=utf-8";
  if (file.endsWith(".json")) return "application/json; charset=utf-8";
  return "application/octet-stream";
}

/** Passes on what follows the first `count` bytes. */
function skipBytes(count) {
  let left = count;
  return new TransformStream({
    transform(chunk, controller) {
      if (chunk.byteLength > left) controller.enqueue(left ? chunk.subarray(left) : chunk);
      left = Math.max(0, left - chunk.byteLength);
    },
  });
}

/**
 * Serves the punctuation model, which the Web build ships itself, in parts a Workers asset can
 * hold. A phone that lost its connection asks for the rest with `Range: bytes=<start>-`.
 */
async function punctuationModel(request, env, url, { sizeBytes }, partBytes, responseHeaders) {
  const range = /^bytes=(\d{1,12})-$/.exec(request.headers.get("Range") ?? "");
  const start = range ? Number(range[1]) : 0;
  responseHeaders.set("Accept-Ranges", "bytes");
  if (start >= sizeBytes) {
    responseHeaders.set("Content-Range", `bytes */${sizeBytes}`);
    return new Response(null, { status: 416, headers: responseHeaders });
  }
  const readPart = async (index) => {
    const part = await env.ASSETS.fetch(new Request(new URL(`${url}.${index}`, request.url)));
    if (part.ok && part.body) return part.body;
    await part.body?.cancel();
    throw new Error(`punctuation model part ${index} unavailable: ${part.status}`);
  };
  const first = Math.floor(start / partBytes);
  let body = await readPart(first);
  const { readable, writable } = new TransformStream();
  const join = async () => {
    if (start % partBytes) body = body.pipeThrough(skipBytes(start % partBytes));
    for (let index = first; ; ) {
      await body.pipeTo(writable, { preventClose: true });
      index += 1;
      if (index * partBytes >= sizeBytes) return writable.close();
      body = await readPart(index);
    }
  };
  if (request.method === "HEAD") await body.cancel();
  // The reader sees the broken stream and checks the bytes it got against the manifest.
  else void join().catch((error) => writable.abort(error).catch(() => {}));
  if (range) responseHeaders.set("Content-Range", `bytes ${start}-${sizeBytes - 1}/${sizeBytes}`);
  return new Response(request.method === "HEAD" ? null : readable, { status: range ? 206 : 200, headers: responseHeaders });
}

/**
 * Streams one voice input runtime or package file from the release CDN the manifest names. The
 * CDN sends no CORS headers, so the page cannot fetch it cross-origin; it asks its own origin
 * instead and keeps the verified bytes in the browser's Cache Storage. That cache is the copy a
 * browser needs, so the response is not stored a second time in the HTTP cache.
 */
async function voiceInputFile(request, env, path, policy, base = "/voice-input/") {
  const file = path.slice(`${base}cdn/`.length);
  if (!VOICE_INPUT_CDN_FILE.test(file)) return notFound(request, env);
  let manifest;
  try {
    manifest = await voiceInputManifest(env, request, `${base}voice-input.json`);
  } catch {
    return text(503, "unavailable\n", request, env);
  }
  const responseHeaders = headers({}, NO_STORE, policy, voiceInputContentType(file));
  const { punctuation } = manifest;
  if (punctuation && file === `packages/${punctuation.id}/${punctuation.files[0].name}`) {
    try {
      return await punctuationModel(request, env, base + file, punctuation.files[0], punctuation.partBytes, responseHeaders);
    } catch {
      return text(502, "unavailable\n", request, env);
    }
  }
  const feedOrigin = releaseFeedOrigin(env);
  if (!feedOrigin) return text(503, "unavailable\n", request, env);
  let upstream;
  try {
    upstream = await fetch(`${feedOrigin}/desktop/voice-input/${manifest.version}/${file}`, { signal: AbortSignal.timeout(60000) });
  } catch {
    return text(502, "unavailable\n", request, env);
  }
  if (!upstream.ok || !upstream.body) {
    await upstream.body?.cancel();
    return text(upstream.status === 404 ? 404 : 502, "unavailable\n", request, env);
  }
  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: 200,
    headers: responseHeaders,
  });
}

/** The landing build's page files: `/landing/index.html` and `/landing/locales/<locale>/index.html`. */
function isLandingDocument(path) {
  return /^\/landing(?:\/(?:index\.html)?)?$/.test(path) || /^\/landing\/locales\/[^/.]+(?:\/(?:index\.html)?)?$/.test(path);
}

export function workbenchAsset(path) {
  // The desktop asset cache's service worker: the browser checks it for a new build on every launch.
  if (path === "/asset-cache.js") {
    return { cache: NO_STORE, type: "text/javascript; charset=utf-8" };
  }
  // Which builds' assets each release keeps (written by retain-assets.mjs, read by the next release).
  if (path === "/asset-history.json") return { cache: NO_STORE, type: "application/json; charset=utf-8" };
  if (path.startsWith("/annotation-assets/")) return { cache: REVALIDATE };
  if (path.startsWith("/assets/")) return { cache: IMMUTABLE };
  if (/^\/(?:file-viewer|ooxml-convert)\//.test(path)) {
    if (path.endsWith(".mjs")) return { cache: REVALIDATE, type: "application/javascript; charset=utf-8" };
    if (path.endsWith(".wasm")) return { cache: REVALIDATE, type: "application/wasm" };
    return { cache: REVALIDATE };
  }
  // The voice input recognizer worker and its capture worklet; the desktop shell serves the runtime
  // and models. Anything else under this prefix is a 404 rather than a Workbench route.
  if (path.startsWith("/voice-input/")) {
    return {
      cache: REVALIDATE,
      type: path.endsWith(".js")
        ? "application/javascript; charset=utf-8"
        : path.endsWith(".json")
          ? "application/json; charset=utf-8"
          : "application/octet-stream",
    };
  }
  return null;
}

export function landingAsset(path) {
  if (path.startsWith("/landing/assets/")) return { cache: IMMUTABLE };
  if (path.startsWith("/landing/fonts/")) return { cache: FONT };
  if (/^\/landing\/.*\.(?:js|css|svg|png|jpg|jpeg|webp|ico)$/.test(path)) return { cache: REVALIDATE };
  return null;
}

export {
  CAPTURE_POLICY, NO_STORE, REVALIDATE, decorate, found, headers, isLandingDocument,
  isWorkbenchRootRoute, landingLocalePages, notFound, text, voiceInputFile, withInlinedConfig,
};
