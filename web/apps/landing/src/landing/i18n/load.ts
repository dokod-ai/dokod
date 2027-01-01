/* 12 份词条，各成一个文件，浏览器只取正在用的那一种 */
import type { Dictionary } from './en.ts';

export const LOAD: Record<string, () => Promise<Dictionary>> = {
  en: () => import('./en.ts').then(file => file.en),
  'zh-CN': () => import('./zh.ts').then(file => file.zh),
  'zh-TW': () => import('./zh-TW.ts').then(file => file.zhTW),
  ja: () => import('./ja.ts').then(file => file.ja),
  ko: () => import('./ko.ts').then(file => file.ko),
  es: () => import('./es.ts').then(file => file.es),
  'pt-BR': () => import('./pt-BR.ts').then(file => file.ptBR),
  de: () => import('./de.ts').then(file => file.de),
  fr: () => import('./fr.ts').then(file => file.fr),
  it: () => import('./it.ts').then(file => file.it),
  tr: () => import('./tr.ts').then(file => file.tr),
  ru: () => import('./ru.ts').then(file => file.ru),
};
