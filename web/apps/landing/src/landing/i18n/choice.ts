/* 记住选了哪种语言，打开那种语言的页面。博客也用这一份，所以这里不引用词条 */
import { STORE, find, type Locale } from './registry.ts';

/* 上次选的语言。cookie 优先，没有或认不出来再看本机存的 */
export const saved = (): Locale | undefined => {
  try {
    const cookie = document.cookie.match(/(?:^|; )zk\.locale=([^;]+)/)?.[1];
    return find(cookie && decodeURIComponent(cookie)) ?? find(localStorage.getItem(STORE));
  } catch {
    return undefined;
  }
};

export const save = (locale: Locale): void => {
  try {
    localStorage.setItem(STORE, locale.path);
    const domain = /(^|\.)dokod\.ai$/.test(location.hostname) ? '; Domain=.dokod.ai' : '';
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${STORE}=${locale.path}; Path=/; Max-Age=31536000; SameSite=Lax${secure}${domain}`;
  } catch {
    /* 隐私模式下存不了，本次切换照常生效 */
  }
};

/* 先记住，再打开那种语言的页面，网址里的参数和位置都带着 */
export const openIn = (code: string): void => {
  const locale = find(code);
  if (!locale || locale.code === document.documentElement.lang) return;
  save(locale);
  /* 每个页面的语言菜单里都写着自己在那种语言下的网址 */
  location.assign(document.querySelector(`[data-lang="${locale.code}"]`)!.getAttribute('href') + location.search + location.hash);
};
