import {
  NO_STORE, REVALIDATE, dataFinderConfig, dataFinderOrigin, decorate, downloadMac, found, headers, isLandingDocument,
  isWorkbenchRootRoute, landingAsset, landingLocalePages, mobileDownload, notFound, securityPolicy, text, workerFor,
} from "./worker.mjs";

const OAUTH_CALLBACK_PATHS = new Set([
  "/github/callback",
  "/custom-mcp/callback",
  "/connectors/mcp-callback",
]);

const LOCALE_INDEX = new WeakMap();

// Beta transition (1–2 days). Remove this helper and its call when old links expire.
function betaDestination(path, search, origin) {
  if (path === "/workbench" || path.startsWith("/workbench/")) {
    return `${origin}${path.slice("/workbench".length) || "/"}${search}`;
  }
  if (OAUTH_CALLBACK_PATHS.has(path) || isWorkbenchRootRoute(path)) {
    return `${origin}${path}${search}`;
  }
  return null;
}

function redirect(status, location, policy) {
  return new Response(null, { status, headers: headers({ Location: location }, NO_STORE, policy) });
}

function localeIndex(pages) {
  let index = LOCALE_INDEX.get(pages);
  if (!index) {
    const byToken = new Map();
    for (const entry of pages.locales) {
      byToken.set(entry.sharedCode.toLowerCase(), entry);
      byToken.set(entry.code.toLowerCase(), entry);
    }
    index = { defaultEntry: byToken.get(pages.defaultLocale.toLowerCase()), byToken };
    LOCALE_INDEX.set(pages, index);
  }
  return index;
}

async function serveLocalePage(request, env, policy, entry) {
  const page = await found(env, request, entry.page);
  if (!page) return notFound(request, env);
  const response = decorate(page, REVALIDATE, policy);
  response.headers.set("Content-Language", entry.code);
  return response;
}

export default workerFor(async (request, env, { pathname: path, search }) => {
  const policy = securityPolicy(env, { extraConnectOrigins: ["https://api.github.com", env.APP_ORIGIN, dataFinderOrigin(env)] });
  if (path === "/") {
    const { defaultEntry } = localeIndex(await landingLocalePages(env, request));
    return serveLocalePage(request, env, policy, defaultEntry);
  }
  if (path === "/download/mac") return downloadMac(request, env, policy);
  const mobile = mobileDownload(request, env, path, policy);
  if (mobile) return mobile;
  if (path === "/home" || path === "/home/") return redirect(301, `/${search}`, policy);
  if (isLandingDocument(path)) {
    const localeToken = /^\/landing\/locales\/([^/.]+)/.exec(path)?.[1];
    const target = localeToken
      ? localeIndex(await landingLocalePages(env, request)).byToken.get(localeToken.toLowerCase())?.path ?? "/"
      : "/";
    return redirect(301, `${target}${search}`, policy);
  }

  const destination = betaDestination(path, search, env.APP_ORIGIN);
  if (destination) return redirect(302, destination, policy);

  if (path === "/blog" || path.startsWith("/blog/")) {
    const file = await found(env, request, `${path.replace(/\/$/, "")}/index.html`, path);
    return file ? decorate(file, REVALIDATE, policy) : notFound(request, env);
  }
  // Where the website reports visits to; empty when this deployment reports nothing.
  if (path === "/landing/telemetry.json") {
    return text(200, JSON.stringify(dataFinderConfig(env) ?? {}), request, env, "application/json; charset=utf-8");
  }
  if (path === "/sitemap.xml" || path === "/robots.txt" || path.startsWith("/landing/")) {
    const file = await found(env, request, path);
    if (!file) return notFound(request, env);
    const asset = landingAsset(path);
    const type = path === "/sitemap.xml" ? "application/xml; charset=utf-8"
      : path === "/robots.txt" ? "text/plain; charset=utf-8" : asset?.type;
    return decorate(file, asset?.cache ?? REVALIDATE, policy, type);
  }

  const segment = /^\/([^/.]+)\/?$/.exec(path)?.[1];
  if (segment) {
    const entry = localeIndex(await landingLocalePages(env, request)).byToken.get(segment.toLowerCase());
    if (entry) {
      return path === entry.path
        ? serveLocalePage(request, env, policy, entry)
        : redirect(301, `${entry.path}${search}`, policy);
    }
  }
  return notFound(request, env);
});
