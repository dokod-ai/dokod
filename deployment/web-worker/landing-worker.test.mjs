import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import landing from "./landing-worker.mjs";
import { deployment } from "./test-assets.mjs";

const { get, directory } = deployment("landing", landing, "https://dokod.ai");

test("every locale is served publicly at its own canonical URL with hreflang and never depends on cookies or Accept-Language", async () => {
  const { locales } = JSON.parse(readFileSync(new URL("landing/locales/index.json", directory)));
  const guest = await get("/");
  assert.equal(guest.status, 200);
  const guestHtml = await guest.text();
  const withSessionAndLocale = await get("/", {
    headers: { cookie: "session_id=test; zk.locale=zh", "accept-language": "zh-CN,ja;q=0.9" },
  });
  assert.equal(withSessionAndLocale.status, 200);
  assert.equal(withSessionAndLocale.headers.get("content-language"), "en");
  assert.equal(guestHtml, await withSessionAndLocale.text());

  for (const { code, path } of locales) {
    const page = await get(path, {
      headers: { cookie: "session_id=test; zk.locale=fr", "accept-language": "de-DE,de;q=0.9" },
    });
    assert.equal(page.status, 200, path);
    assert.equal(page.headers.get("content-language"), code);
    assert.equal(page.headers.get("cache-control"), "public, no-cache");
    const vary = (page.headers.get("vary") ?? "").toLowerCase();
    assert.doesNotMatch(vary, /\bcookie\b|\baccept-language\b/);
    assert.doesNotMatch(page.headers.get("content-security-policy"), /wss:\/\/ws\.dokod\.ai/);
    assert.match(page.headers.get("content-security-policy"), /connect-src [^;]*https:\/\/api\.github\.com/);
    assert.match(page.headers.get("content-security-policy"), /connect-src [^;]*https:\/\/app\.dokod\.ai/);
    const html = await page.text();
    const canonical = `https://dokod.ai${path}`;
    assert.ok(html.includes(`<link rel="canonical" href="${canonical}" />`), path);
    assert.ok(html.includes(`<meta property="og:url" content="${canonical}" />`), path);
    assert.ok(html.includes('<link rel="alternate" hreflang="x-default" href="https://dokod.ai/" />'), path);
    for (const alt of locales) {
      assert.ok(
        html.includes(`<link rel="alternate" hreflang="${alt.code}" href="https://dokod.ai${alt.path}" />`),
        `${path} missing hreflang ${alt.code}`,
      );
      assert.ok(html.includes(`href="${alt.path}" hreflang="${alt.code}"`), `${path} missing switcher link ${alt.code}`);
    }
    assert.ok(html.includes('<link rel="dns-prefetch" href="https://app.dokod.ai" />'));
    assert.ok(html.includes('<link rel="preconnect" href="https://app.dokod.ai" />'));
    const links = html.match(/<a [^>]*data-enter[^>]*>/g);
    assert.ok(links.length > 0);
    for (const link of links) assert.ok(link.includes('href="https://app.dokod.ai/"'), link);
    assert.doesNotMatch(html, /dokod-web-config|\/workbench\//);
  }
  for (const file of ["landing/sign-in.html", "landing/workbench-prefetch.json", "workbench", "browser", "web-config.json"]) {
    assert.equal(existsSync(new URL(file, directory)), false, file);
  }
});

test("canonical aliases and locale variants redirect permanently preserving the query", async () => {
  const cases = [
    ["/home", "/"],
    ["/home/", "/"],
    ["/landing/index.html", "/"],
    ["/en", "/"],
    ["/en/", "/"],
    ["/EN/", "/"],
    ["/zh", "/zh/"],
    ["/zh-CN", "/zh/"],
    ["/zh-CN/", "/zh/"],
    ["/zh-cn/", "/zh/"],
    ["/ZH/", "/zh/"],
    ["/landing/locales/zh-CN/", "/zh/"],
    ["/zh-tw", "/zh-tw/"],
    ["/zh-TW", "/zh-tw/"],
    ["/zh-TW/", "/zh-tw/"],
    ["/pt-br", "/pt-br/"],
    ["/pt-BR", "/pt-br/"],
    ["/pt-BR/", "/pt-br/"],
    ["/ja", "/ja/"],
    ["/JA/", "/ja/"],
  ];
  for (const [path, expected] of cases) {
    const response = await get(path + "?ref=a%2Bb", { headers: { cookie: "session_id=test" } });
    assert.equal(response.status, 301, path);
    assert.equal(response.headers.get("location"), `${expected}?ref=a%2Bb`, path);
  }
});

test("beta redirects strip only a whole workbench segment and preserve nested paths and query bytes", async () => {
  const paths = ["/tasks", "/activity", "/drive", "/usage", "/computers", "/workspaces", "/channels", "/extensions", "/automations", "/ui-showcase"];
  const callbacks = ["/github/callback", "/custom-mcp/callback", "/connectors/mcp-callback"];
  const query = "?thread=a%2Bb&x=1&x=2";
  for (const path of ["/workbench", "/workbench/", "/workbench//evil.test", "/workbench/future", ...callbacks, ...paths, ...paths.map(p => p + "/nested")]) {
    const response = await get(path + query);
    assert.equal(response.status, 302, path);
    const target = new URL(response.headers.get("location"));
    assert.equal(target.origin, "https://app.dokod.ai");
    assert.equal(target.pathname, path.replace(/^\/workbench/, "") || "/");
    assert.equal(target.search, query);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  for (const path of ["/workbenches", "/drive-by", "/task", "/future", "/web-config.json", "/browser/live/", "/landing/missing.js", "/blog/missing", "/zh/missing", "/ja/unknown"]) {
    assert.equal((await get(path)).status, 404, path);
  }
});

test("a missing page opened by a person offers a way on, and stays a 404", async () => {
  const open = (path, language = "en") => get(path, { headers: { accept: "text/html,*/*;q=0.8", "accept-language": language } });
  for (const [path, language, links] of [
    ["/blog/missing", "en", ["/blog", "/zh/"]],
    ["/blog/ja/missing", "en", ["/blog/ja", "/ja/"]],
    ["/blog/en/missing", "zh-CN", ["/blog/en", "/"]],
    ["/future", "en", ["/"]],
    ["/future", "zh-CN,en;q=0.9", ["/zh/"]],
    ["/zh/missing", "en", ["/zh/"]],
  ]) {
    const response = await open(path, language);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
    assert.deepEqual([...(await response.text()).matchAll(/href="([^"]+)"/g)].map(([, href]) => href), links, path);
  }
  for (const path of ["/landing/missing.js", "/missing.png"]) assert.equal(await (await open(path)).text(), "not found\n", path);
});

test("visits are reported only where DataFinder is configured", async () => {
  const off = await get("/landing/telemetry.json");
  assert.deepEqual([off.status, off.headers.get("cache-control"), await off.json()], [200, "no-store", {}]);
  assert.doesNotMatch((await get("/")).headers.get("content-security-policy"), /volces\.com/);
  const vars = { DATAFINDER_APP_ID: "1234", DATAFINDER_ENVIRONMENT: "ppe" };
  const channelDomain = "https://gator.uba.ap-southeast-1.volces.com";
  assert.deepEqual(await (await get("/landing/telemetry.json", {}, vars)).json(), { appId: 1234, channelDomain, environment: "ppe" });
  assert.match((await get("/", {}, vars)).headers.get("content-security-policy"), new RegExp(`connect-src [^;]*${channelDomain}`));
});

test("blog pages, crawler directives and sitemap revalidate, while hashed landing assets are immutable", async () => {
  const { locales } = JSON.parse(readFileSync(new URL("landing/locales/index.json", directory)));
  const robots = await get("/robots.txt");
  assert.equal(robots.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(robots.headers.get("cache-control"), "public, no-cache");
  assert.match(await robots.text(), /Sitemap: https:\/\/dokod\.ai\/sitemap\.xml/);
  const sitemap = await get("/sitemap.xml");
  assert.equal(sitemap.headers.get("content-type"), "application/xml; charset=utf-8");
  assert.equal(sitemap.headers.get("cache-control"), "public, no-cache");
  const sitemapXml = await sitemap.text();
  assert.ok(sitemapXml.includes('xmlns:xhtml="http://www.w3.org/1999/xhtml"'));
  for (const { code, path } of locales) {
    assert.ok(sitemapXml.includes(`<loc>https://dokod.ai${path}</loc>`), path);
    assert.ok(sitemapXml.includes(`<xhtml:link rel="alternate" hreflang="${code}" href="https://dokod.ai${path}"/>`), code);
  }
  const articles = [...sitemapXml.matchAll(/<loc>https:\/\/dokod\.ai(\/blog\/[^<]+)<\/loc>/g)];
  assert.ok(articles.length);
  for (const path of ["/blog", "/blog/", ...articles.map(match => match[1])]) {
    const page = await get(path);
    assert.equal(page.status, 200, path);
    assert.equal(page.headers.get("cache-control"), "public, no-cache");
    const html = await page.text();
    assert.ok(html.includes('href="https://app.dokod.ai/"'));
    assert.ok(html.includes('href="/zh/" class="logo"'));
    assert.doesNotMatch(html, /href="\/home"/);
  }
  for (const path of ["/blog/en", articles[0][1].replace("/blog/", "/blog/ja/")]) {
    const html = await (await get(path)).text();
    assert.ok(html.includes(`<html lang="${path.split("/")[2]}"`), path);
    assert.doesNotMatch(html, /href="\/home"/);
  }
  const script = (await (await get("/")).text()).match(/src="(\/landing\/assets\/[^"]+\.js)"/)[1];
  assert.equal((await get(script)).headers.get("cache-control"), "public, max-age=31536000, immutable");
});

test("probes and reads stay available, writes never redirect and download failures are explicit", async t => {
  for (const path of ["/healthz", "/readyz"]) assert.equal(await (await get(path)).text(), "ok\n");
  assert.equal((await get("/", { method: "HEAD" })).body, null);
  assert.equal((await get("/drive", { method: "POST" })).status, 405);
  // Default wrangler vars leave RELEASE_FEED_ORIGIN empty so downloads fail closed without hitting upstream.
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response("files:\n  - url: dokod-1.2.3-mac-arm64.dmg\n"));
  assert.equal((await get("/download/mac")).status, 503);
  assert.equal((await get("/download/android/latest.json")).status, 503);
  assert.equal((await get("/download/ios/latest.json?channel=testflight")).status, 503);
  assert.equal(fetchMock.mock.callCount(), 0);

  const feedVars = { RELEASE_FEED_ORIGIN: "https://feeds.dokod.example" };
  const download = await get("/download/mac", {}, feedVars);
  assert.equal(download.status, 302);
  assert.match(download.headers.get("location"), /\/stable\/dokod-1\.2\.3-mac-arm64\.dmg$/);
  globalThis.fetch.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  assert.equal((await get("/download/mac", {}, feedVars)).status, 503);
  globalThis.fetch.mock.mockImplementation(async () => new Response(JSON.stringify({
    versionCode: 3, versionName: "0.1.0", apk: "dokod-0.1.0-3.apk", size: 10, sha256: "b".repeat(64),
  })));
  assert.equal((await get("/download/android/latest.json", {}, feedVars)).status, 200);
  assert.match((await get("/download/android", {}, feedVars)).headers.get("location"), /\/mobile\/android\/stable\/dokod-0\.1\.0-3\.apk$/);
  globalThis.fetch.mock.mockImplementation(async () => new Response(JSON.stringify({
    version: "0.1.0", build: 3, url: "https://testflight.apple.com/join/abc",
  })));
  assert.equal((await get("/download/ios/latest.json?channel=testflight", {}, feedVars)).status, 200);
  assert.equal((await get("/download/ios", {}, feedVars)).headers.get("location"), "https://testflight.apple.com/join/abc");
});
