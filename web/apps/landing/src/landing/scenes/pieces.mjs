/* 几块内容共用的小零件 */
import { K2, U, tx, T, line, fill, g, rr, phone } from './kit.mjs';
import { fitFs } from '../i18n/measure.ts';
import { GOODS } from '../goods/index.mjs';
import { withSW } from '../art/lib.mjs';
/* 代码行的配色 */
export const COD = ['#8db4ff', '#ffffff', '#7df0c0', '#ffb86b', '#c9a6ff'];
/* 首屏做出来的成品，等比缩小了用 */
export const good = (id, k) =>
  g(
    T(0, 0, 0, k),
    withSW(9.6, () => GOODS[id].pieces.map(p => p[1]()).join('')),
  );
/* 面板底下的进度条：蓝＝在跑，绿＝做完 */
export const strip = (x, y, w, h, t, k) =>
  fill(rr(x, y, w, h, 0), '#141a40') +
  fill(rr(x, y, w * k, h, 0), k >= 1 ? '#1fa35f' : U.blue) +
  fill(rr(x, y, w * k, 10, 0), k >= 1 ? '#6fe0a4' : U.hi) +
  line(`M${x},${y}H${x + w}`, K2) +
  tx(x + 22, y + h / 2 + 2, phone.on ? fitFs(t, 42, w - 140) : 34, '#fff', t) +
  (k >= 1
    ? line(`M${x + w - 54},${y + h / 2 + 2}l9,9l17,-19`, 7, '#fff')
    : tx(x + w - 20, y + h / 2 + 2, phone.on ? 40 : 33, '#fff', Math.round(k * 100) + '%', 'end'));
