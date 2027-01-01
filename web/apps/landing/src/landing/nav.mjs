/* 首页的顶栏：单文件版换语言时原地换字，再加上工作台预加载 */
import { bindBar } from './bar.mjs';
import { keepWarm, reportVisits } from './enter.mjs';
import * as I from './i18n/index.ts';
import { createWorkbenchPrefetcher } from './workbenchPrefetch.ts';
export { seal } from './bar.mjs';
export const bind = restage => {
  bindBar(code => I.choose(code, restage));
  if (!location.protocol.startsWith('http')) return;
  keepWarm();
  reportVisits();
  /* 工作台预加载：页面静下来以后悄悄取工作台的首屏文件，指到「在线使用」就加紧取。
     两个网站同属 dokod.ai，浏览器的缓存是同一份 */
  const enter = [...document.querySelectorAll('a[data-enter]')],
    { origin } = enter[0],
    workbench = createWorkbenchPrefetcher({ appOrigin: origin === location.origin ? undefined : origin });
  workbench.scheduleIdle(I.cur.code);
  for (const a of enter)
    for (const type of ['pointerenter', 'focus', 'click'])
      a.addEventListener(type, () => void workbench.boost(I.cur.code), { passive: true });
};
