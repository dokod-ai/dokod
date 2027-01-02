/* index.html 是所有语言共用的模板：{{键}} 换成词条，{{@…}} 换成下面这几个值 */
import { DICTS } from './i18n/dicts.ts';
import faq from './i18n/faq.json' with { type: 'json' };
import { faqGroups } from './i18n/faqGroups.ts';
import { LOCALES, blogRoute, route, type Locale } from './i18n/registry.ts';

const link = (locale: Locale, current: Locale): string =>
  `<a href="${route(locale)}" hreflang="${locale.code}" lang="${locale.code}" data-lang="${locale.code}"` +
  `${locale === current ? ' aria-current="true"' : ''}>${locale.name}</a>`;

/* 还是假数据的板块（带 data-mock）不上正式页面 */
const MOCK = /<section\b[^>]* data-mock\b[\s\S]*?<\/section>\n*/g;
const SITE = 'https://dokod.ai';
export const GITHUB_URL = 'https://github.com/dokod-ai/dokod';
export const MAC_DOWNLOAD_URL = 'https://dokod.ai/download/mac';
export const WINDOWS_DOWNLOAD_URL = MAC_DOWNLOAD_URL;
const ALTERNATES = [
  `<link rel="alternate" hreflang="x-default" href="${SITE}/" />`,
  ...LOCALES.map(locale => `<link rel="alternate" hreflang="${locale.code}" href="${SITE}${route(locale)}" />`),
].join('');

export function render(template: string, locale: Locale): string {
  const words: Record<string, string> = {
    ...DICTS.en.page,
    ...DICTS[locale.code].page,
    '@code': locale.code,
    '@og': locale.og,
    '@short': locale.short,
    '@url': SITE + route(locale),
    '@blog': blogRoute(locale),
    '@github': GITHUB_URL,
    '@downloadMac': MAC_DOWNLOAD_URL,
    '@downloadWindows': WINDOWS_DOWNLOAD_URL,
    '@alternates': ALTERNATES,
    ...Object.fromEntries(Object.entries(faqGroups(locale.code)).map(([group, items]) => [`@faqCount.${group}`, String(items.length)])),
    '@faq': (faq as Record<string, string>)[locale.code],
    '@options': LOCALES.map(item => `<option value="${item.code}"${item === locale ? ' selected' : ''}>${item.name}</option>`).join(''),
    '@langs': LOCALES.map(item => link(item, locale)).join(''),
  };
  return template.replace(MOCK, '').replace(/\{\{(@?[\w.]+)\}\}/g, (_, key: string) => {
    if (!(key in words)) throw new Error(`${locale.code}: no text for ${key}`);
    return words[key];
  });
}

/* /、/ja/ → 语言；不是首页的网址返回 undefined */
export function localeAt(path: string): Locale | undefined {
  return LOCALES.find(locale => route(locale) === path);
}
