/* 上报的代码等页面静下来再取，取不到就算了 */
export const reportVisits = () => {
  const load = () => void import('./visits.mjs').then(visits => visits.start()).catch(() => {});
  window.requestIdleCallback ? requestIdleCallback(load, { timeout: 3000 }) : setTimeout(load, 1000);
};

/* 「在线使用」指向工作台的域名。页头的 preconnect 没用上，浏览器过十来秒就断开，
   所以指到或聚焦按钮时重新连一次。打开工作台会带 cookie，这里不能写 crossorigin，否则连的不是同一条 */
const IDLE = 8000;
export const keepWarm = () => {
  let at = performance.now(),
    hint;
  const warm = e => {
    const link = e.target.closest?.('a[data-enter]');
    if (!link || link.origin === location.origin || performance.now() - at < IDLE) return;
    at = performance.now();
    /* 同一个 link 不会再连第二次，每次换一个新的 */
    hint?.remove();
    hint = document.createElement('link');
    hint.rel = 'preconnect';
    hint.href = link.origin;
    document.head.append(hint);
  };
  for (const type of ['pointerover', 'focusin']) addEventListener(type, warm, { passive: true });
};
