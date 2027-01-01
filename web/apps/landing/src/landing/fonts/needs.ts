/* 每份字体子集该有哪些字。subset.mjs 照着做，page.test.mjs 照着查 */
import { readFileSync, readdirSync } from 'node:fs';
import { BLOG } from '../i18n/blog.ts';
import { DICTS } from '../i18n/dicts.ts';
import faq from '../i18n/faq.json' with { type: 'json' };
import { HERO_TASKS } from '../i18n/hero.ts';
import { LOCALES } from '../i18n/registry.ts';

/* 词条里的所有文字；带参数的词条用真实会填的值取一遍 */
const words = (entry: unknown): string => {
  if (typeof entry === 'function') return words(entry('pnpm'));
  if (entry && typeof entry === 'object') return Object.values(entry).map(words).join('');
  return String(entry);
};
const pick = (text: string, wanted: RegExp): string => [...new Set(text)].filter(c => wanted.test(c)).sort().join('');

const CJK = /[\u2000-\uffff]/;
/* 标题和痛点贴纸：这两处用标题字体 */
const heads = (code: string): string => {
  const { page, art } = DICTS[code];
  const titles = Object.entries(page).filter(([key]) => key === 'nav.faq' || (/\.title$/.test(key) && !/^(meta|dl)\./.test(key)));
  return (words(titles.map(([, text]) => text)) + words(art.ache)).replace(/<[^>]*>/g, '');
};
/* 博客的大标题和头版插画里两台电脑的名字，也是标题字体 */
const blogHeads = (code: string): string => DICTS[code].page['nav.blog'] + DICTS[code].art.mac + DICTS[code].art.cloudPC;
const questions = (code: string): string => (faq as Record<string, string>)[code];
/* 顶栏语言按钮和手机菜单上写着当前语言的名字，不在词条里 */
const own = (code: string): string => words(LOCALES.filter(locale => locale.code === code).map(({ name, short }) => name + short));
const page = (code: string): string =>
  own(code) + words(DICTS[code].page) + words(DICTS[code].art.cat);
/* 正文按字重分开，各自只留用得到的字：常规给网页正文，中等给网页上的重点，粗给画里的字。繁体和日文后两种合成一份 */
const regular = (code: string): string => page(code) + questions(code);
const medium = (code: string): string =>
  page(code) + (questions(code).match(/<(summary|strong)\b[\s\S]*?<\/\1>/g) ?? []).join('');
const bold = (code: string): string => words(DICTS[code].art);
const codes = Object.keys(DICTS);
const all = codes.map(code => page(code) + questions(code) + bold(code)).join('');
/* 访客会自己打字，拉丁字母和西里尔字母整套都留 */
const range = (from: number, to: number): string => Array.from({ length: to - from }, (_, i) => String.fromCodePoint(from + i)).join('');
const latin = range(0x20, 0x7f) + range(0xa0, 0x100) + pick(all + 'ĞğŞşİı', /[\u0100-\u017f\u0218-\u021b\u2000-\u2122]/);
const cyrillic = range(0x410, 0x450) + 'Ёё';
/* 语言菜单里的名字：每种语言的页面都要显示，单独一小份，省得英文页去下载整套中文 */
const names = LOCALES.map(locale => locale.name + locale.short).join('');
const marks = '，。、；：「」（）？！…—“”\u00b7×✓';

/* 首页覆盖菜单、弹窗、动画和 FAQ，文章独有的字只随博客下载。 */
const siteText = (code: string) =>
  (page(code) + bold(code) + questions(code) + words(HERO_TASKS[code]) + own(code) + words(BLOG[code])).replace(/<[^>]*>/g, '');
const chinese = siteText('zh-CN');
const blog = new URL('../../blog/', import.meta.url);
const articles = readdirSync(blog)
  .filter(name => name.endsWith('.md'))
  .map(name => readFileSync(new URL(name, blog), 'utf8'))
  .join('');
/* 键盘符号（如 ⌘）由系统字体补齐。 */
const articleExtras = pick(articles, /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u)
  .split('').filter(c => !chinese.includes(c)).join('');

type Need = {
  file: string;
  from: string;
  text: string;
  /* 可变字体各轴的固定值或保留范围 */
  axes?: string;
  /* 原字体把名字列为保留名，子集里改用别的名字 */
  rename?: string;
};
export const NEEDS: Need[] = [
  { file: 'GlowSansSC-Regular.woff2', from: 'GlowSansSC-Normal-Regular.otf', text: pick(chinese, CJK) },
  { file: 'GlowSansSC-Medium.woff2', from: 'GlowSansSC-Normal-Medium.otf', text: pick(chinese, CJK) },
  { file: 'PlusJakartaSans.woff2', from: 'PlusJakartaSans.ttf', text: range(0x20, 0x7f) + pick(siteText('en') + chinese + articles + names, /[\u00a0-\u017f\u2000-\u206f]/), axes: 'wght=400:700' },
  /* 标题和贴纸 */
  { file: 'Bricolage.woff2', from: 'BricolageGrotesque.ttf', text: latin, axes: 'opsz=96 wdth=100 wght=730' },
  { file: 'BoboheiSC.woff2', from: 'KNBobohei-Bold.ttf', text: pick(heads('zh-CN'), CJK) },
  { file: 'BoboheiTC.woff2', from: 'KNBobohei-Bold.ttf', text: pick(heads('zh-TW') + blogHeads('zh-TW'), CJK) },
  { file: 'BoboheiJP.woff2', from: 'KNBobohei-Bold.ttf', text: pick(heads('ja') + blogHeads('ja'), CJK) },
  /* 俄文整句都用波波黑，拉丁字母也带上，一个标题里不混两种字 */
  { file: 'BoboheiRU.woff2', from: 'KNBobohei-Bold.ttf', text: range(0x20, 0x7f) + cyrillic + pick(heads('ru'), CJK) },
  { file: 'BlackHanSans.woff2', from: 'BlackHanSans-Regular.ttf', text: pick(heads('ko') + blogHeads('ko'), CJK) },
  /* 正文 */
  { file: 'Nunito.woff2', from: 'Nunito.ttf', text: latin, axes: 'wght=500' },
  { file: 'NunitoBold.woff2', from: 'Nunito.ttf', text: latin, axes: 'wght=760' },
  { file: 'NunitoCyr.woff2', from: 'Nunito.ttf', text: cyrillic, axes: 'wght=500' },
  { file: 'NunitoCyrBold.woff2', from: 'Nunito.ttf', text: cyrillic, axes: 'wght=760' },
  { file: 'SC400.woff2', from: 'LXGW975YuanSC-400W.ttf', text: pick(regular('zh-CN') + marks, CJK), rename: 'Site Round SC' },
  { file: 'SC500.woff2', from: 'LXGW975YuanSC-500W.ttf', text: pick(medium('zh-CN') + marks, CJK), rename: 'Site Round SC' },
  { file: 'SC700.woff2', from: 'LXGW975YuanSC-700W.ttf', text: pick(bold('zh-CN') + words(HERO_TASKS['zh-CN']) + marks, CJK), rename: 'Site Round SC' },
  { file: 'TC400.woff2', from: 'ChironGoRoundTC.ttf', text: pick(regular('zh-TW'), CJK), axes: 'wght=450' },
  { file: 'TC700.woff2', from: 'ChironGoRoundTC.ttf', text: pick(medium('zh-TW') + bold('zh-TW') + words(HERO_TASKS['zh-TW']), CJK), axes: 'wght=640' },
  { file: 'JP400.woff2', from: 'MPLUSRounded1c-Medium.ttf', text: pick(regular('ja'), CJK) },
  { file: 'JP700.woff2', from: 'MPLUSRounded1c-Bold.ttf', text: pick(medium('ja') + bold('ja') + words(HERO_TASKS.ja), CJK) },
  { file: 'KR.woff2', from: 'NotoSansKR.ttf', text: pick(regular('ko') + bold('ko') + words(HERO_TASKS.ko), CJK) },
  /* 博客文章 */
  { file: 'GlowSansSC-BlogRegular.woff2', from: 'GlowSansSC-Normal-Regular.otf', text: articleExtras },
  { file: 'GlowSansSC-BlogMedium.woff2', from: 'GlowSansSC-Normal-Medium.otf', text: articleExtras },
  { file: 'Names.woff2', from: 'LXGW975YuanSC-500W.ttf', text: pick(names, /[\u3000-\u9fff]/), rename: 'Site Round SC' },
  { file: 'NamesKR.woff2', from: 'NotoSansKR.ttf', text: pick(names, /[\uac00-\ud7af]/), axes: 'wght=500' },
  /* 画里的西里尔字母，拉丁字母是 Dosis */
  { file: 'NunitoCyrillic.woff2', from: 'Nunito.ttf', text: cyrillic },
];
