import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { it } from "node:test";
import { blogFiles } from "../../scripts/blog.mjs";
import { TOPICS } from "../blog/topics.ts";
import { BLOG } from "../landing/i18n/blog.ts";
import { LOCALES, blogRoute, route } from "../landing/i18n/registry.ts";

/** Drops the no-wrap spans and attributes of headings. */
const text = (html: string) => html.replace(/<\/?span[^>]*>/g, "").replace(/<(h[12]) [^>]*>/g, "<$1>");

it("publishes every Chinese article with its own metadata, links and section anchors", async () => {
  const pages = await blogFiles();
  const list = pages.get("/blog/index.html")!;
  const sitemap = pages.get("/sitemap.xml")!;
  const main = list.match(/<main[\s\S]*<\/main>/)![0];
  const links = [...main.matchAll(/href="(\/blog\/[^"]+)"/g)].map(match => match[1]);
  const directory = new URL("../blog/", import.meta.url);
  const files = (await readdir(directory)).filter(name => name.endsWith(".md"));
  assert.equal(new Set(links).size, files.length);
  for (const link of links) {
    const file = files.find(name => name.endsWith(`-${link.split("/").at(-1)}.md`))!;
    const markdown = await readFile(new URL(file, directory), "utf8");
    const [title, keywords, description, heading] = markdown.split(/\r?\n\r?\n/).map(line => line.replace(/^(?:\*\*.+?\*\*：|# )/, ""));
    const html = pages.get(link + "/index.html")!;
    const url = "https://dokod.ai" + link;
    assert.ok(sitemap.includes(`<loc>${url}</loc>`));
    assert.ok(html.includes(`rel="canonical" href="${url}"`));
    const schema = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1]);
    assert.equal(schema["@type"], "BlogPosting");
    assert.equal(schema.url, url);
    assert.ok(html.includes(`<title>${schema.headline}</title>`));
    assert.ok(html.includes(`property="og:title" content="${schema.headline}"`));
    assert.ok(html.includes(`property="og:description" content="${schema.description}"`));
    for (const field of ["description", "keywords"]) {
      assert.ok(schema[field]);
      assert.ok(html.includes(`name="${field}" content="${schema[field]}"`));
    }
    const anchors = [...html.matchAll(/href="#(section-\d+)"/g)];
    assert.ok(anchors.length > 0);
    for (const [, id] of anchors) assert.ok(html.includes(`<h2 id="${id}">`));
    assert.deepEqual([schema.headline, schema.keywords, schema.description], [title, keywords, description]);
    assert.ok(text(html).includes(`<h1>${heading}</h1>`));
    assert.ok(text(list).includes(`<h2>${heading}</h2>`));
  }
});

it("has every page in every locale, with its own chrome and one canonical Chinese address", async () => {
  const pages = await blogFiles({ appOrigin: "https://app.dokod.ai" });
  const slugs = Object.values(TOPICS).flat();
  assert.deepEqual(Object.keys(BLOG).sort(), LOCALES.map(locale => locale.code).sort());
  assert.equal(pages.size, LOCALES.length * (slugs.length + 1) + 1);
  for (const locale of LOCALES) {
    for (const [key, words] of Object.entries(BLOG[locale.code])) {
      assert.ok(words && (key === "note" || !/["<>&]/.test(words)), `${locale.code} ${key}`);
      assert.equal(words.includes("{n}"), ["minutes", "total", "within"].includes(key), `${locale.code} ${key}`);
    }
    for (const slug of [undefined, ...slugs]) {
      const path = blogRoute(locale, slug);
      const html = pages.get(path + "/index.html")!;
      assert.ok(html.includes(`<html lang="${locale.code}"`), path);
      assert.ok(html.includes(`rel="canonical" href="https://dokod.ai${["/blog", slug].filter(Boolean).join("/")}"`), path);
      assert.ok(html.includes(`<a href="${route(locale)}" class="logo">`), path);
      for (const other of LOCALES) assert.ok(html.includes(`href="${blogRoute(other, slug)}" hreflang="${other.code}"`), path);
      assert.doesNotMatch(html, /href="(?:\/workbench\/|\/home|#work|#faq)"|\{\{/, path);
      /* 链接打开的是工作台，连接也提前建到那个域名 */
      for (const [link] of html.matchAll(/<a [^>]*data-enter[^>]*>/g)) assert.ok(link.includes('href="https://app.dokod.ai/"'), path);
      assert.ok(html.includes('<link rel="preconnect" href="https://app.dokod.ai">'), path);
      /* 每篇文章读完都有去工作台的入口，列表页没有 */
      const invite = html.match(/<div class="b-try"><p>(.*?)<\/p><a [^>]*data-enter[^>]*>/);
      assert.equal(invite?.[1], slug && BLOG[locale.code].try, path);
    }
  }
  const combined = await blogFiles();
  assert.ok(combined.get("/blog/en/index.html")!.includes('<a href="/home" class="logo">'));
  assert.ok(combined.get("/blog/index.html")!.includes('href="/workbench/"'));
  assert.doesNotMatch(combined.get("/blog/index.html")!, /rel="preconnect"/);
});

