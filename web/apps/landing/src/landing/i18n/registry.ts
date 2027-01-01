/* 语言登记表。加一门语言：在这里登记，照 en.ts 写一份同样键名的词条，再到 load.ts 里挂上 */
export type Locale = { code: string; path: string; og: string; name: string; short: string };

export const DEFAULT = 'en';
/* 工作台也读这个 cookie，两边的语言选择互相认 */
export const STORE = 'zk.locale';

export const LOCALES: readonly Locale[] = [
  { code: 'en', path: 'en', og: 'en_US', name: 'English', short: 'EN' },
  { code: 'ja', path: 'ja', og: 'ja_JP', name: '日本語', short: 'JA' },
  { code: 'es', path: 'es', og: 'es_ES', name: 'Español', short: 'ES' },
  { code: 'pt-BR', path: 'pt-br', og: 'pt_BR', name: 'Português (Brasil)', short: 'PT' },
  { code: 'ko', path: 'ko', og: 'ko_KR', name: '한국어', short: 'KO' },
  { code: 'de', path: 'de', og: 'de_DE', name: 'Deutsch', short: 'DE' },
  { code: 'zh-CN', path: 'zh', og: 'zh_CN', name: '简体中文', short: '简中' },
  { code: 'zh-TW', path: 'zh-tw', og: 'zh_TW', name: '繁體中文', short: '繁中' },
  { code: 'fr', path: 'fr', og: 'fr_FR', name: 'Français', short: 'FR' },
  { code: 'it', path: 'it', og: 'it_IT', name: 'Italiano', short: 'IT' },
  { code: 'tr', path: 'tr', og: 'tr_TR', name: 'Türkçe', short: 'TR' },
  { code: 'ru', path: 'ru', og: 'ru_RU', name: 'Русский', short: 'RU' },
];

const main = LOCALES[0];
export const find = (key: string | null | undefined): Locale | undefined =>
  LOCALES.find(locale => locale.path === key || locale.code === key);
export const fallback = (): Locale => find(DEFAULT) ?? main;
/* 英文在根目录，其他语言在自己的目录 */
export const route = (locale: Locale): string => (locale.code === DEFAULT ? '/' : `/${locale.path}/`);
/* 博客文章只有简体中文，中文页就在 /blog；其他语言在 /blog/ja 这样的目录里，只有界面跟着换 */
export const BLOG_LOCALE = 'zh-CN';
export const blogRoute = (locale: Locale, slug?: string): string =>
  ['/blog', locale.code !== BLOG_LOCALE && locale.path, slug].filter(Boolean).join('/');
/* 词条文件：zh-CN 是 zh.ts，其余和代码同名。构建时用来预先加载当前语言 */
export const dictionaryFile = (code: string): string => `i18n/${code === 'zh-CN' ? 'zh' : code}.ts`;
