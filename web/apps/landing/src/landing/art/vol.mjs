/* 物件的画法：两个面、单向光（左上来）、三种线粗、同色深线画细节 */
import { fill, line, clip, obj, uid, ctx, GHOST, INK, circ } from './lib.mjs';
export const L1 = 7,
  L2 = 4.6,
  L3 = 3;
/* 投影：上面的东西落在下面的面上，用同色深一档的硬边 */
export const cast = (d, o = 0.16, c = '#0b1330') => fill(d, c, `opacity="${o}"`);
export const grad = (stops, [x1, y1, x2, y2]) => {
  const i = uid();
  ctx.defs.push(
    `<linearGradient id="${i}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}"${a === undefined ? '' : ` stop-opacity="${a}"`}/>`).join('')}</linearGradient>`,
  );
  return `url(#${i})`;
};
const BIG = 'M-6000,-6000H6000V6000H-6000Z';
/* 一个面：亮边只在受光侧，暗边只在背光侧 */
export const vol = (d, { c, sh, hi, l = [4, 4], s = [-7, -10], inner = '', top = '', w = L1, ink = INK } = {}) => {
  if (GHOST) return obj(d, { c: c || '#fff' });
  let k = hi ? fill(d, hi) + `<path d="${d}" fill="${c}" transform="translate(${l[0]} ${l[1]})"/>` : '';
  if (sh) k += `<path d="${BIG}${d}" fill="${sh}" fill-rule="evenodd" transform="translate(${s[0]} ${s[1]})"/>`;
  return fill(d, c) + `<g ${clip(d)}>${k}${inner}</g>` + (w ? line(d, w, ink) : '') + top;
};
/* 云气：一堆圆合成一团，只有外圈有线 */
export const puffs = (
  cs,
  { c = '#ffffff', sh = '#cfdbf3', hi = '#ffffff', w = L1, s = [-4, -11], inner = '' } = {},
) => {
  const d = cs.map(([x, y, r]) => circ(x, y, r)).join('');
  if (GHOST) return cs.map(([x, y, r]) => obj(circ(x, y, r), { c })).join('');
  return (
    line(d, w * 2) +
    fill(d, sh) +
    `<g ${clip(d)}>${cs.map(([x, y, r]) => fill(circ(x + s[0], y + s[1], r), c)).join('')}${inner}</g>`
  );
};
export const bolts = (ps, r, c = '#fff', d = INK) =>
  ps
    .map(
      ([x, y]) =>
        `<circle cx="${x}" cy="${y}" r="${r}" fill="${d}"/><circle cx="${(x - r * 0.25).toFixed(1)}" cy="${(y - r * 0.3).toFixed(1)}" r="${(r * 0.5).toFixed(1)}" fill="${c}"/>`,
    )
    .join('');
export const pg = (...p) => 'M' + p.map(a => a.join(',')).join('L') + 'Z';

export const tubeC = (d, c, hi, w = 17) =>
  line(d, w) + line(d, w - 9, c) + line(d, 2.5, hi, 'transform="translate(-1.500 -1.800)"');
/* 挤出厚度：同一个形状往 (dx,dy) 方向推出一个侧面，正面再用 vol 盖上 */
export const ext = (d, dx, dy, c, w = L1) => {
  if (GHOST) return '';
  const n = Math.max(2, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 2.2));
  let a = '',
    b = '';
  for (let i = n; i >= 1; i--) {
    const t = `transform="translate(${((dx * i) / n).toFixed(1)} ${((dy * i) / n).toFixed(1)})"`;
    a += line(d, w, INK, t);
    b += `<path d="${d}" fill="${c}" stroke="${c}" stroke-width="2.500" ${t}/>`;
  }
  return a + b;
};
/* 圆头杆：外线加芯加一条高光 */
export const rod = (d, w, c, hi, k = L1) =>
  line(d, w) +
  line(d, w - k * 1.7, c) +
  (hi ? line(d, Math.max(2, (w - k * 1.7) * 0.22), hi, 'transform="translate(-1.500 -2)"') : '');
/* 两点之间的胶囊 */
export const caps = ([x1, y1], [x2, y2], r1, r2 = r1) => {
  const a = Math.atan2(y2 - y1, x2 - x1),
    nx = -Math.sin(a),
    ny = Math.cos(a),
    f = v => v.toFixed(1);
  return `M${f(x1 + nx * r1)},${f(y1 + ny * r1)}A${r1},${r1} 0 0 1 ${f(x1 - nx * r1)},${f(y1 - ny * r1)}L${f(x2 - nx * r2)},${f(y2 - ny * r2)}A${r2},${r2} 0 0 1 ${f(x2 + nx * r2)},${f(y2 + ny * r2)}Z`;
};
