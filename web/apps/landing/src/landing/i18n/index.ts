/* 浏览器里的当前语言。构建出来的页面已经写好文字，这里只管切换。
   正式页面每种语言一个网址，切换就是打开那个网址；单文件没有网址，原地换字。
   W 是画面里的字，换语言时原地换掉内容，引用它的地方不用改 */
import { downloadFallback } from './download.en.ts';
import type { Dictionary } from './en.ts';
import { openIn, save, saved } from './choice.ts';
import '../platform.ts';
import { HERO_TASKS, enTasks } from './hero.ts';
import { LOAD } from './load.ts';
import { setZh } from './measure.ts';
import { fallback, find, type Locale } from './registry.ts';

type PageKey = keyof Dictionary['page'];

export const W = {} as Dictionary['art'];
let page = {} as Required<Dictionary['page']>;

const root = document.documentElement;
const routed = root.dataset.routed === 'true';

export const t = (key: PageKey): string => page[key];

const use = (locale: Locale, dict: Dictionary): void => {
  cur = locale;
  setZh(cur.code === 'zh-CN');
  Object.assign(W, dict.art);
  page = { ...downloadFallback, ...dict.page };
};

/* 打开页面用哪种语言。单文件：网址参数 → 上次选的 → 英文 */
const first = (): Locale => {
  if (routed) return find(root.lang) ?? fallback();
  const asked = new URLSearchParams(location.search).get('lang');
  return find(asked) ?? saved() ?? fallback();
};

export let cur: Locale = first();

/* 首屏演示任务。电脑标题栏的三道工序每格只容一个字；unit 跟在收箱机的数字后面。 */
export const heroLabels = () => HERO_TASKS[cur.code] ?? enTasks;

/* 开场：取来这一种语言的词条。选过语言的，cookie 和本机各存一份，少了哪份就补上，工作台读的是 cookie */
export const start = async (): Promise<void> => {
  const chosen = saved();
  if (chosen) save(chosen);
  use(cur, await LOAD[cur.code]());
  if (root.lang !== cur.code) paint();
};

const all = (selector: string) => document.querySelectorAll<HTMLElement>(selector);

/* 单文件里把当前语言写进页面。data-i = 换内容，data-ia = 换属性（属性名:词条，逗号隔开） */
const paint = (): void => {
  root.lang = cur.code;
  document.title = t('meta.title');
  for (const node of all('[data-i]')) node.innerHTML = t(node.dataset.i as PageKey);
  const enter = document.querySelector<HTMLAnchorElement>('a[data-enter]')!;
  for (const node of all('a[data-enter]')) node.setAttribute('href', enter.href);
  for (const node of all('[data-ia]')) {
    for (const pair of node.dataset.ia!.split(',')) {
      const [name, key] = pair.split(':');
      node.setAttribute(name, t(key as PageKey));
    }
  }
  for (const node of all('[data-now]')) node.textContent = cur.short;
  for (const node of all('[data-lang]')) {
    if (node.dataset.lang === cur.code) node.setAttribute('aria-current', 'true');
    else node.removeAttribute('aria-current');
  }
  for (const node of all('[data-pick]')) (node as unknown as HTMLSelectElement).value = cur.code;
  document.querySelector('#faq-list')!.innerHTML = document.querySelector(`template[data-faq="${cur.code}"]`)!.innerHTML;
  for (const group of all('#faq-list .qs')) {
    document.querySelector(`#faq nav a[href="#${group.id}"] b`)!.textContent = String(group.querySelectorAll('details').length);
  }
};

/* 换语言：正式页面打开那种语言的网址；单文件先记住，原地换字，再通知舞台重新搭景 */
export const choose = async (code: string, restage: () => void): Promise<void> => {
  if (routed) {
    openIn(code);
    return;
  }
  const locale = find(code) ?? fallback();
  if (locale === cur) return;
  save(locale);
  use(locale, await LOAD[locale.code]());
  paint();
  restage();
};
