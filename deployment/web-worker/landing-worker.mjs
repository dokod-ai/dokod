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

const MISSING_PAGE_COPY = {
  en: {
    article: "We can't find this article. The link may no longer work.", page: "We can't find this page.",
    articles: "View all articles", home: "Back to home",
  },
  "zh-CN": {
    article: "找不到这篇文章，链接可能已失效。", page: "找不到这个页面。",
    articles: "查看全部文章", home: "返回首页",
  },
};

/** A person following a link gets a way on; anything else that asks gets the plain 404. */
async function missingPage(request, env, path) {
  const extension = /\.([^/.]+)$/.exec(path)?.[1].toLowerCase();
  if (!(request.headers.get("accept") ?? "").includes("text/html") || (extension && extension !== "html"))
    return notFound(request, env);
  const { byToken, defaultEntry } = localeIndex(await landingLocalePages(env, request));
  const [first, second] = path.split("/").filter(Boolean);
  const blog = first === "blog";
  // Articles are in Chinese at /blog; the other languages have a folder each.
  const named = byToken.get((blog ? second : first)?.toLowerCase());
  const entry = named ?? (blog || /^zh\b/i.test(request.headers.get("accept-language") ?? "") ? byToken.get("zh-cn") : undefined) ?? defaultEntry;
  const lang = entry.code.startsWith("zh") ? "zh-CN" : "en";
  const copy = MISSING_PAGE_COPY[lang];
  const message = blog ? copy.article : copy.page;
  const list = blog && named && named.code !== "zh-CN" ? `/blog${named.path.replace(/\/$/, "") || "/en"}` : "/blog";
  return text(404, `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>404 - dokod</title>
<style>
body { margin: 0; min-height: 100vh; display: grid; place-content: center; justify-items: center; gap: 28px; padding: 24px; box-sizing: border-box; background: #fff; color: #101217; font: 16px/1.5 system-ui, sans-serif; text-align: center; }
strong { font-size: 20px; }
h1 { margin: 0; font-size: 28px; line-height: 1.35; font-weight: 600; text-wrap: balance; }
nav { display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; }
a { padding: 10px 20px; border: 1.5px solid #101217; border-radius: 12px; color: inherit; font-weight: 500; text-decoration: none; }
a:first-child { background: #101217; color: #fff; }
</style>
</head>
<body>
<strong>dokod</strong>
<h1>${message}</h1>
<nav>${blog ? `<a href="${list}">${copy.articles}</a>` : ""}<a href="${entry.path}">${copy.home}</a></nav>
</body>
</html>
`, request, env, "text/html; charset=utf-8");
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
    return file ? decorate(file, REVALIDATE, policy) : missingPage(request, env, path);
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
  return missingPage(request, env, path);
});
