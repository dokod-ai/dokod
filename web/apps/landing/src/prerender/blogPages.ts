import { Marked } from "marked";
import { CHAPTERS, FEATURED, TOPIC_IDS, topicOf } from "../blog/topics.ts";
import { BLOG } from "../landing/i18n/blog.ts";
import { DICTS } from "../landing/i18n/dicts.ts";
import { BLOG_LOCALE, DEFAULT, LOCALES, blogRoute, route, type Locale } from "../landing/i18n/registry.ts";
import { render } from "../landing/render.ts";

const origin = "https://dokod.ai";
const image = origin + "/landing/og-image.png";
const zh = `lang="${BLOG_LOCALE}"`;

function escape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

/** Escapes a Chinese heading and keeps two-word product names on one line. */
function heading(value: string) {
  return escape(value).replace(/Claude Code|Grok Build/g, name => `<span class="nb">${name}</span>`);
}

function fill(text: string, n: number) {
  return text.replace("{n}", String(n));
}

interface ArticleFile {
  slug: string;
  markdown: string;
}

function parseArticle({ slug, markdown }: ArticleFile) {
  const match = /^\*\*SEO 标题\*\*：(.+?)\s+\*\*核心关键词\*\*：(.+?)\s+\*\*Meta 描述\*\*：(.+?)\s+# (.+)\s+([\s\S]+)$/.exec(markdown);
  if (!match || !/^[a-z0-9-]+$/.test(slug)) throw new Error(`Invalid blog article: ${slug}`);
  const [, title, keywords, description, name, body] = match;
  const sections: string[] = [];
  const parser = new Marked({
    renderer: {
      heading({ depth, text }) {
        if (depth === 3) return `<h3>${heading(text)}</h3>`;
        if (depth !== 2) throw new Error(`Expected a section heading in ${slug}`);
        const id = "section-" + (sections.length + 1);
        sections.push(`<a href="#${id}">${escape(text)}</a>`);
        return `<h2 id="${id}">${heading(text)}</h2>`;
      },
    },
  });
  const content = parser.parse(body, { async: false });
  const minutes = Math.ceil(body.replace(/<svg\b[\s\S]*?<\/svg>/g, "").replace(/\s/g, "").length / 400);
  return { slug, topic: topicOf(slug), title, keywords, description, name, content, sections, minutes };
}

type Article = ReturnType<typeof parseArticle>;

const icon = (id: "go" | "back") => id === "go"
  ? '<svg class="i" aria-hidden="true"><use href="#go"/></svg>'
  : '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>';
const tile = `<span class="b-tile" aria-hidden="true">${icon("go")}</span>`;
const keyword = (article: Article) => `<span class="b-kw" ${zh}>${escape(article.keywords.split("、")[0])}</span>`;

/* 首页的中英文已改口叫「电脑」，博客文章还在讲 Mac，插画跟文章一致；文章改了就删掉这行 */
const BLOG_MAC: Record<string, string> = { "zh-CN": "你的 Mac", en: "Your Mac" };

/** The Mac and the cloud computer one Agent works on, with the black cat between them. */
function illustration({ code }: Locale) {
  const { cloudPC } = DICTS[code].art;
  const mac = BLOG_MAC[code] ?? DICTS[code].art.mac;
  const words = BLOG[code];
  const width = (text: string, size: number) =>
    [...text].reduce((sum, c) => sum + (c > "\u2e80" ? 1 : c > "\u0400" ? 0.68 : 0.6), 0) * size;
  const name = (text: string) => {
    const size = Math.min(13, (13 * 126) / width(text, 13));
    return `<text class="name" fill="#101217" x="73" y="105" text-anchor="middle" font-size="${size.toFixed(1)}">${text}</text>`;
  };
  const tag = (text: string, fill: string, stroke: string, ink: string, dot: string) =>
    `<rect x="11" y="10" width="${Math.round(30 + width(text, 11))}" height="19" rx="9.5" fill="${fill}"${stroke}/>` +
    `<circle cx="21" cy="19.5" r="3.2" fill="${dot}"/><text class="tag" x="29" y="23.5" font-size="11" fill="${ink}">${text}</text>`;
  return `<svg viewBox="0 0 384 236" aria-hidden="true" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <g transform="translate(6 4)">
      <rect width="146" height="114" rx="14" fill="#fff" stroke="#101217" stroke-width="1.8"/>
      ${tag(words.local, "#eaf8f0", "", "#147a46", "#1fa35f")}
      <rect x="33" y="37" width="80" height="45" rx="6" fill="#f6f8fc" stroke="#101217" stroke-width="1.6"/>
      <path d="M43 49h34" stroke="#101217" stroke-width="1.8"/><path d="M43 59h57" stroke="#3f70cf" stroke-width="1.8"/><path d="M43 69h27" stroke="#c3cad8" stroke-width="1.8"/>
      <path d="M24 82H122L128 89H18Z" fill="#fff" stroke="#101217" stroke-width="1.6"/>
      ${name(mac)}
    </g>
    <g transform="translate(232 4)">
      <rect width="146" height="114" rx="14" fill="#edf3ff" stroke="#101217" stroke-width="1.8"/>
      ${tag(words.cloud, "#fff", ' stroke="#3f70cf" stroke-width="1.2"', "#2459d6", "#3f70cf")}
      <rect x="27" y="37" width="92" height="48" rx="7" fill="#fff" stroke="#101217" stroke-width="1.6"/>
      <path d="M27 50H119" stroke="#101217" stroke-width="1.4"/>
      <circle cx="37" cy="43.5" r="2.1" fill="#ff5b56"/><circle cx="44" cy="43.5" r="2.1" fill="#ffc83d"/><circle cx="51" cy="43.5" r="2.1" fill="#3fd07a"/>
      <rect x="37" y="58" width="38" height="6.5" rx="3.2" fill="#3f70cf"/><rect x="37" y="69" width="64" height="5.5" rx="2.7" fill="#d9e5fb"/>
      ${name(cloudPC)}
    </g>
    <g stroke="#101217" stroke-width="1.8"><path d="M160 61H224" stroke-dasharray="4 4"/><path d="M218 56l7 5-7 5M166 56l-7 5 7 5M14 220H370"/></g>
    <!-- 和常见问题那只同一只猫，坐着 -->
    <svg x="148" y="131" width="88" height="92" viewBox="-130 -202 216 226"><path d="M39,-193.4 35.5,-192.6 33.4,-189.5 25.4,-162.7 23.2,-160.1 19.1,-158.4 6.6,-157.1 -8.4,-153.7 -13.3,-154 -18.3,-156.7 -36.3,-171.2 -40.8,-171.9 -42.7,-170.9 -44,-169.4 -44.7,-166.4 -43,-131.6 -44.2,-124.4 -49.1,-106.7 -50,-99.1 -49.7,-89.9 -47.1,-78.1 -47.5,-75.8 -49.7,-73.1 -51.2,-72.4 -68.2,-68.6 -83,-63.4 -92.9,-58.6 -100.6,-53.7 -108.6,-46.8 -114.2,-40 -118.5,-31.6 -120.3,-24.1 -120.4,-16.6 -118.6,-9 -115.1,-2.4 -110.1,2.7 -102.3,7.3 -90.9,11.3 -78.4,13.7 -71.1,13.2 -66.6,10.2 -63.9,5.7 -63.4,0.9 -65.3,-4.5 -67.8,-7.2 -71,-9 -85.6,-12.2 -92.7,-14.9 -95.1,-17.2 -95.6,-21.5 -94.2,-25 -90.9,-29.1 -82.3,-35.5 -73.7,-39.7 -64.8,-42.9 -60.9,-43.8 -56.1,-43.7 -54.4,-42.9 -52.4,-39.9 -50.7,-26.8 -43.5,-14 -36.5,-6.1 -34.7,2.4 -30.8,8.3 -24.8,12.3 -18.6,12.7 -15.5,11.4 -8.3,6.3 -6.6,6.6 -1.5,11.5 1.8,13.5 5.3,14.7 8.8,14.8 12,14 19.5,9 24.1,8.5 29.1,9 33.8,8 38,4.8 41,0.4 45.3,-7.9 46.2,-14.1 44.6,-19.3 39.5,-24.5 37,-29.3 36.3,-36.6 37.8,-43 41.3,-49.4 56.6,-61.7 66,-72.3 72.9,-85.3 75.9,-96.7 76.4,-109.1 75.2,-117.3 73.4,-123.6 70.4,-130.3 58.6,-151.3 44.1,-189 42.2,-192.1 39,-193.4Z" fill="#0b0b0e" stroke="#fff" stroke-width="10" paint-order="stroke"/><rect x="13" y="-116" width="19" height="28" rx="9" fill="#2e8eff"/><rect x="49" y="-124" width="14" height="28" rx="7" fill="#2e8eff"/></svg>
  </svg>`;
}

function listing(guides: Article[], chapters: { name: string; articles: Article[] }[], locale: Locale) {
  const articles = [...guides, ...chapters.flatMap(chapter => chapter.articles)];
  const words = BLOG[locale.code];
  const list = blogRoute(locale);
  const lead = articles.find(article => article.slug === FEATURED);
  if (!lead) throw new Error(`Missing featured blog article: ${FEATURED}`);
  const topic = (href: string, name: string, count: number, note: string, current = false) =>
    `<a href="${href}" data-note="${fill(note, count)}"${current ? ' aria-current="true"' : ""}>${name}<b aria-hidden="true">${count}</b></a>`;
  const row = (article: Article) => `
      <li data-topic="${article.topic}"${article === lead ? " data-lead hidden" : ""}><a href="${blogRoute(locale, article.slug)}">
        <div><div class="b-meta"><span class="b-tag">${words[article.topic]}</span>${keyword(article)}<span>${fill(words.minutes, article.minutes)}</span></div>
          <h2 ${zh}>${heading(article.name)}</h2>
          <p ${zh}>${escape(article.description)}</p></div>
        ${tile}
      </a></li>`;
  /* 主推那篇在头版里，全部文章的列表不再重复，选了分类才在列表里露面 */
  return `<div class="b-head"><h1>${DICTS[locale.code].page["nav.blog"]}</h1><p>${words.note}</p></div>
    <div class="b-bar">
      <nav aria-label="${words.topics}">${topic(list, words.all, articles.length, words.total, true)}${TOPIC_IDS.map(id =>
        topic(`${list}?topic=${id}`, words[id], articles.filter(article => article.topic === id).length, words.within)).join("")}</nav>
      <p role="status">${fill(words.total, articles.length)}</p>
    </div>
    <a class="b-lead" href="${blogRoute(locale, lead.slug)}">
      <div class="b-win"><i></i><i></i><i></i><span>${words.featured}</span></div>
      <div class="b-in">
        <div>
          <div class="b-meta"><span class="b-tag"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11.3 10.2H22.2v4.4h-2.6v-1.6h-2.2v1.6h-6.1Z" fill="#ffc93c"/><circle cx="7.2" cy="12.3" r="5.3" fill="#ffc93c"/><circle cx="6.5" cy="12.3" r="1.8" fill="#fff" stroke="none"/></svg>${words[lead.topic]}</span>${keyword(lead)}<span>${fill(words.minutes, lead.minutes)}</span></div>
          <h2 ${zh}>${heading(lead.name)}</h2>
          <p ${zh}>${escape(lead.description)}</p>
          <span class="b-go">${words.read}${icon("go")}</span>
        </div>
        <div class="b-art">${illustration(locale)}</div>
      </div>
    </a>
    <ol class="b-list">${guides.map(row).join("")}</ol>
    <div class="b-series" data-topic="series">
      <nav aria-label="${words.series}" ${zh}>${chapters.map(({ name }, i) =>
        `<a href="#chapter-${i + 1}">${name}</a>`).join("")}</nav>
      ${chapters.map(({ name, articles }, i) => `
        <section id="chapter-${i + 1}" aria-labelledby="chapter-name-${i + 1}">
          <strong id="chapter-name-${i + 1}" ${zh}><span>${String(i + 1).padStart(2, "0")}</span>${name}</strong>
          <ol class="b-list">${articles.map(row).join("")}</ol>
        </section>`).join("")}
    </div>`;
}

function detail(article: Article, next: Article, locale: Locale, workbench: string) {
  const words = BLOG[locale.code];
  const list = blogRoute(locale);
  const back = `<a class="b-back" href="${list}">${icon("back")}${words.all}</a>`;
  return `<article class="b-post">
    <div class="b-title">
      <div class="b-meta">${back}<a class="b-tag" href="${list}?topic=${article.topic}">${words[article.topic]}</a>${keyword(article)}<span>${fill(words.minutes, article.minutes)}</span></div>
      <h1 ${zh}>${heading(article.name)}</h1>
    </div>
    <div class="b-cols">
      <nav class="b-toc" aria-labelledby="t-toc"><strong id="t-toc">${words.toc}</strong><div ${zh}>${article.sections.join("")}</div></nav>
      <div>
        <div class="b-text" ${zh}>${article.content}</div>
        <div class="b-try"><p>${words.try}</p><a class="btn ink" href="${workbench}" target="_blank" rel="noopener noreferrer" data-enter><span>${DICTS[locale.code].page["nav.online"]}</span><i class="tick go" aria-hidden="true">${icon("go")}${icon("go")}</i></a></div>
        <div class="b-end">${back}
          <a class="b-next" href="${blogRoute(locale, next.slug)}"><span><small>${words.next}</small><strong ${zh}>${heading(next.name)}</strong></span>${tile}</a></div>
      </div>
    </div>
  </article>`;
}

function part(html: string, pattern: RegExp) {
  const found = html.match(pattern)?.[0];
  if (!found) throw new Error(`The landing template no longer has ${pattern}`);
  return found;
}

function swap(html: string, from: string, to: string) {
  if (!html.includes(from)) throw new Error(`The landing template no longer has ${from}`);
  return html.replaceAll(from, () => to);
}

/** Icon, header, footer and download dialog of the homepage, with links that work from a blog page. */
function chrome(template: string, locale: Locale, slug: string | undefined, workbench: string, home: string) {
  const list = blogRoute(locale);
  /* 先在整页上换链接再截取：首页顶栏和页脚各放哪些入口，博客跟着走 */
  let page = render(template, locale);
  page = swap(page, '<a href="#top" class="logo">', `<a href="${home}" class="logo">`);
  page = swap(page, 'href="#work"', `href="${home}#work"`);
  page = swap(page, 'href="#faq"', `href="${home}#faq"`);
  page = swap(page, `href="${list}" target="_blank" rel="noopener noreferrer"`, `href="${list}" aria-current="${slug ? "true" : "page"}"`);
  page = swap(page, 'href="/workbench/"', `href="${workbench}"`);
  for (const other of LOCALES) page = swap(page, `href="${route(other)}" hreflang`, `href="${blogRoute(other, slug)}" hreflang`);
  const header = part(page, /<header id="bar">[\s\S]*?<\/header>/);
  const logo = part(header, /<svg[^>]*viewBox="8 8 336 76"[\s\S]*?<\/svg>/);
  return {
    icon: part(page, /<link rel="icon"[^>]*>/),
    symbols: part(page, /<svg class="defs"[\s\S]*?<\/svg>/),
    header,
    /* 首页的字标上坐着四个 Agent，这里只放字标 */
    footer: swap(
      part(page, /<footer class="foot">[\s\S]*?<\/footer>/),
      'id="sign" aria-hidden="true"></div>',
      `aria-hidden="true">${swap(logo, "8 8 336 76", "10 10 331.5 72")}</div>`,
    ),
    dialog: part(page, /<div id="desktop"[\s\S]*<\/div>(?=\s*<script)/),
  };
}

export interface BlogAssets {
  readonly stylesheet?: string;
  readonly script?: string;
  /** Fonts to preload. */
  readonly fonts?: readonly string[];
  readonly appOrigin?: string;
}

/** Every blog page by file path, one per article and locale, plus the sitemap. `template` is the homepage's index.html. */
export function renderBlog(
  files: ArticleFile[],
  template: string,
  { stylesheet = "/landing/blog.css", script = "/landing/blog.mjs", fonts = [], appOrigin }: BlogAssets = {},
) {
  const articles = files.map(parseArticle);
  if (!articles.length || new Set(articles.map(a => a.slug)).size !== articles.length) {
    throw new Error("Missing or duplicate blog articles");
  }
  const bySlug = new Map(articles.map(article => [article.slug, article]));
  const chapters = CHAPTERS.map(({ name, slugs }) => ({
    name,
    articles: slugs.map(slug => {
      const article = bySlug.get(slug);
      if (!article) throw new Error(`Missing series article: ${slug}`);
      return article;
    }),
  }));
  const series = chapters.flatMap(chapter => chapter.articles);
  const guides = articles.filter(article => article.topic !== "series");
  const original = LOCALES.find(locale => locale.code === BLOG_LOCALE)!;
  const workbench = appOrigin ? `${appOrigin}/` : "/workbench/";
  /* 读完文章多半是去工作台，先把连接建好 */
  const connect = appOrigin ? `<link rel="dns-prefetch" href="${appOrigin}"><link rel="preconnect" href="${appOrigin}">` : "";

  function page(content: string, locale: Locale, article?: Article) {
    const own = locale === original;
    const title = article?.title ?? (own ? "dokod 博客 | AI 编程与多机协作" : `dokod ${DICTS[locale.code].page["nav.blog"]}`);
    const description = article?.description ?? (own
      ? "从第一次用 Claude Code 派活，到多台电脑并行开发、代码互审与前端验收，了解如何用 dokod 管理原生 Agent。"
      : BLOG[locale.code].note);
    /* 正文都是同一份中文，搜索引擎只收中文那一页 */
    const url = origin + blogRoute(original, article?.slug);
    const structured = {
      "@context": "https://schema.org",
      "@type": article ? "BlogPosting" : "Blog",
      name: title, headline: title, description, keywords: article?.keywords,
      url, image, inLanguage: BLOG_LOCALE, author: { "@type": "Organization", name: "dokod" },
    };
    /* 本地和工作台同一个域名时，根目录是工作台，英文首页在 /home */
    const home = locale.code === DEFAULT && !appOrigin ? "/home" : route(locale);
    const site = chrome(template, locale, article?.slug, workbench, home);
    return `<!doctype html><html lang="${locale.code}" data-routed="true"><head>
      <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
      <meta name="color-scheme" content="light"><meta name="theme-color" content="#ffffff">
      <title>${escape(title)}</title>
      <link rel="canonical" href="${url}">
      <meta name="description" content="${escape(description)}">
      ${article ? `<meta name="keywords" content="${escape(article.keywords)}">` : ""}
      <meta property="og:type" content="${article ? "article" : "website"}">
      <meta property="og:site_name" content="dokod"><meta property="og:locale" content="${original.og}">
      <meta property="og:url" content="${url}"><meta property="og:image" content="${image}">
      <meta property="og:title" content="${escape(title)}">
      <meta property="og:description" content="${escape(description)}">
      <meta name="twitter:card" content="summary_large_image">
      <script type="application/ld+json">${JSON.stringify(structured).replaceAll("<", "\\u003c")}</script>
      ${site.icon}${connect}<link rel="stylesheet" href="${stylesheet}">
      ${fonts.map(font => `<link rel="preload" href="${font}" as="font" type="font/woff2" crossorigin>`).join("")}
    </head><body id="top">
      ${site.symbols}${site.header}
      <main class="blog wrap">${content}</main>
      ${site.footer}${site.dialog}
      <script type="module" src="${script}"></script>
    </body></html>`;
  }

  const output = new Map<string, string>();
  for (const locale of LOCALES) {
    output.set(blogRoute(locale) + "/index.html", page(listing(guides, chapters, locale), locale));
    for (const group of [guides, series]) {
      group.forEach((article, index) => {
        const next = group[(index + 1) % group.length];
        output.set(blogRoute(locale, article.slug) + "/index.html", page(detail(article, next, locale, workbench), locale, article));
      });
    }
  }
  const alternateLinks = [
    `<xhtml:link rel="alternate" hreflang="x-default" href="${origin}/"/>`,
    ...LOCALES.map(locale => `<xhtml:link rel="alternate" hreflang="${locale.code}" href="${origin}${route(locale)}"/>`),
  ].join("");
  const localeUrls = LOCALES.map(locale => `<url><loc>${origin}${route(locale)}</loc>${alternateLinks}</url>`);
  const blogUrls = [undefined, ...articles.map(article => article.slug)].map(slug => `<url><loc>${origin}${blogRoute(original, slug)}</loc></url>`);
  output.set("/sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
    ${[...localeUrls, ...blogUrls].join("\n")}
    </urlset>`);
  return output;
}
