/* 把整站合成一个能离线打开的文件，发给别人看稿用：node scripts/standalone.mjs → output/dokod-landing.html。
   12 种语言都带着，在页面里切换 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import faq from '../src/landing/i18n/faq.json' with { type: 'json' };
import { LOCALES, blogRoute, route } from '../src/landing/i18n/registry.ts';
import { render } from '../src/landing/render.ts';

const source = new URL('../src/landing/', import.meta.url);
const read = name => readFileSync(new URL(name, source), 'utf8');
const bundle = async name => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL(name, source))],
    loader: { '.woff2': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl' },
    bundle: true,
    write: false,
    format: 'esm',
    target: 'es2022',
    charset: 'utf8',
    minify: true,
    legalComments: 'none',
  });
  return outputFiles[0].text;
};
const [css, script] = await Promise.all([bundle('styles/index.css'), bundle('main.mjs')]);
if (/<\/script/i.test(script) || /<\/style/i.test(css)) throw Error('Unsafe inline asset');

/* 没有各语言的网址：记得上次选的语言，先藏住页面，换好字再露面 */
const paths = JSON.stringify(LOCALES.slice(1).map(locale => locale.path));
const boot = `(function(h){try{var c=/(?:^|; )zk\\.locale=([^;]+)/.exec(document.cookie),v=new URLSearchParams(location.search).get("lang")||(c?c[1]:localStorage.getItem("zk.locale"));if(${paths}.indexOf(v)>=0){h.classList.add("swap");setTimeout(function(){h.classList.remove("swap")},3000)}}catch(e){}})(document.documentElement)`;
const swap = (html, from, to) => {
  if (!html.includes(from)) throw Error(`The template no longer has ${from}`);
  return html.replaceAll(from, () => to);
};

let page = render(read('index.html'), LOCALES[0]);
page = swap(page, 'data-routed="true"', 'data-routed="false"');
page = swap(page, 'href="/workbench/"', 'href="https://app.dokod.ai/"');
for (const path of ['/pricing', blogRoute(LOCALES[0])]) page = swap(page, `href="${path}"`, `href="https://dokod.ai${path}"`);
page = swap(page, '<link rel="stylesheet" href="/landing/styles/index.css">', `<script>${boot}</script>\n<style>\n${css}</style>`);
page = swap(page, '<script type="module" src="/landing/main.mjs"></script>', '');
page = swap(
  page,
  '</body>',
  LOCALES.map(locale => `<template data-faq="${locale.code}">${faq[locale.code]}</template>\n`).join('') +
    `<script type="module">\n${script}</script>\n<!--\n${read('fonts/LICENSE.txt')}\n-->\n</body>`,
);
for (const locale of LOCALES) page = swap(page, `<a href="${route(locale)}" hreflang`, `<a href="?lang=${locale.path}" hreflang`);
const out = new URL('../output/', import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL('dokod-landing.html', out), page);
