import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { brotliDecompressSync } from 'node:zlib';
import { NEEDS } from './fonts/needs.ts';
import { DICTS } from './i18n/dicts.ts';
import faq from './i18n/faq.json' with { type: 'json' };
import { build } from './i18n/faq.mjs';
import { LOCALES, route } from './i18n/registry.ts';
import { localeAt, render } from './render.ts';

const file = name => readFileSync(new URL(name, import.meta.url));
const template = file('index.html').toString();
const { en } = DICTS;
const plain = html =>
  html
    .replace(/<!--.*?-->/gs, '')
    .replace(/>\s+</g, '><')
    .replace(/<[^>]*>/g, '');
const count = (text, part) => text.split(part).length - 1;
/* 词条按路径摊平，数组和对象都展开 */
const flat = (entry, path = '') =>
  entry && typeof entry === 'object' ? Object.entries(entry).flatMap(([key, value]) => flat(value, `${path}/${key}`)) : [[path, entry]];

test('every locale fills the whole template and leaves out sections that still hold sample data', () => {
  assert.deepEqual(Object.keys(DICTS).sort(), LOCALES.map(locale => locale.code).sort());
  for (const locale of LOCALES) {
    const html = render(template, locale);
    assert.ok(!html.includes('{{'), locale.code);
    assert.ok(html.includes(`<html lang="${locale.code}"`));
    /* 假的用户反馈不能上正式页面 */
    assert.ok(!html.includes('data-mock') && !html.includes('noindex'), locale.code);
    for (const other of LOCALES) assert.equal(count(html, `href="${route(other)}" hreflang="${other.code}"`), 3);
    assert.equal(count(html, 'href="/workbench/"'), count(html, 'data-enter'), locale.code);
    assert.equal(localeAt(route(locale)), locale);
  }
});

test('the FAQ is the one in the product settings, in every language', async () => {
  assert.deepEqual(faq, await build(), 'run node src/landing/i18n/faq.mjs');
  for (const { code } of LOCALES) {
    assert.ok(!/\bdoko\b/i.test(faq[code]), code);
    for (const id of ['q8', 'q3', 'q9', 'q12', 'q7', 'q13']) {
      assert.equal(count(faq[code], `data-question="${id}"`), 1, `${code}: ${id}`);
    }
    assert.equal(/飞书|飛書|Feishu/.test(faq[code]), code === 'zh-CN', code);
  }
});

test('every dictionary matches English in structure and markup', () => {
  const used = new Set([...template.matchAll(/\{\{([\w.]+)\}\}/g)].map(match => match[1]));
  const source = ['main.mjs', 'film.mjs', 'i18n/index.ts'].map(name => file(name).toString()).join('');
  for (const [, key] of source.matchAll(/'((?:meta|film)\.\w+|play|pause)'/g)) used.add(key);
  assert.deepEqual([...used].sort(), Object.keys(en.page).sort(), 'unused or missing page keys');
  const inAttributes = new Set([...template.matchAll(/="\{\{([\w.]+)\}\}"/g)].map(match => match[1]));
  const shape = flat(en.art).map(([path]) => path);
  for (const [code, { page, art }] of Object.entries(DICTS)) {
    assert.deepEqual(
      flat(art)
        .map(([path]) => path)
        .sort(),
      [...shape].sort(),
      code,
    );
    for (const [key, text] of Object.entries(page)) {
      assert.ok(text.trim(), `${code} ${key} is empty`);
      for (const tag of ['<em>', '<a ']) assert.equal(count(text, tag), count(en.page[key], tag), `${code} ${key} ${tag}`);
      if (inAttributes.has(key)) assert.ok(!/["<>]/.test(text), `${code} ${key} goes into an attribute`);
    }
    for (const [path, text] of flat(art)) {
      const value = typeof text === 'function' ? String(text('pnpm')) : text;
      assert.ok(value && !/[<>&]/.test(value), `${code} ${path} is drawn as SVG text`);
    }
    /* 对外只用 dokod */
    assert.ok(!/\bdoko\b/i.test(JSON.stringify({ page, art })), code);
  }
});

/* 直接读 woff2 里的 cmap 表，看每个要用的字在不在 */
function characters(woff2) {
  const TAGS =
    'cmap head hhea hmtx maxp name OS/2 post cvt fpgm glyf loca prep CFF VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill'.split(
      ' ',
    );
  let at = 48;
  const base128 = () => {
    let value = 0;
    for (;;) {
      const byte = woff2[at++];
      value = value * 128 + (byte & 127);
      if (byte < 128) return value;
    }
  };
  const tables = [];
  for (let i = 0; i < woff2.readUInt16BE(12); i++) {
    const flags = woff2[at++];
    const known = flags & 63;
    const tag = known === 63 ? woff2.toString('latin1', at, (at += 4)).trim() : TAGS[known];
    const length = base128();
    const glyphs = tag === 'glyf' || tag === 'loca';
    const transformed = glyphs ? flags >> 6 !== 3 : flags >> 6 !== 0;
    tables.push([tag, transformed ? base128() : length]);
  }
  const data = brotliDecompressSync(woff2.subarray(at, at + woff2.readUInt32BE(20)));
  let start = 0;
  for (const [tag, length] of tables) {
    if (tag === 'cmap') break;
    start += length;
  }
  const cmap = data.subarray(start);
  const found = new Set();
  for (let i = 0; i < cmap.readUInt16BE(2); i++) {
    const sub = cmap.subarray(cmap.readUInt32BE(8 + i * 8));
    if (sub.readUInt16BE(0) === 12) {
      for (let g = 0; g < sub.readUInt32BE(12); g++) {
        for (let c = sub.readUInt32BE(16 + g * 12); c <= sub.readUInt32BE(20 + g * 12); c++) found.add(c);
      }
    } else if (sub.readUInt16BE(0) === 4) {
      const segments = sub.readUInt16BE(6) / 2;
      for (let s = 0; s < segments; s++) {
        for (let c = sub.readUInt16BE(16 + segments * 2 + s * 2); c <= sub.readUInt16BE(14 + s * 2) && c < 0xffff; c++) found.add(c);
      }
    }
  }
  return found;
}

test('the font subsets contain every character the copy uses', () => {
  for (const { file: name, text } of NEEDS) {
    const has = characters(file(`fonts/${name}`));
    const missing = [...text].filter(c => !has.has(c.codePointAt(0)));
    /* 标点会落到拉丁字体或系统字体，只查文字 */
    assert.deepEqual(
      missing.filter(c => /\p{L}/u.test(c)),
      [],
      `${name}: run fonts/subset.mjs`,
    );
  }
});
