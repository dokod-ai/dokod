// 绘制工具：一种线粗、平色、内侧亮边、底部暗边
export const INK = '#17181c';
export let SW = 11.4;

export const withSW = (v, f) => {
  const o = SW;
  SW = v;
  const r = f();
  SW = o;
  return r;
};
/* clip 的 id 按零件分区，重画时原地替换 */
export const ctx = { p: 's', n: 0, defs: [] };
export const uid = () => ctx.p + ++ctx.n;
export const scoped = (p, f) => {
  const o = { p: ctx.p, n: ctx.n, defs: ctx.defs };
  ctx.p = p;
  ctx.n = 0;
  ctx.defs = [];
  const h = f();
  const d = ctx.defs.length ? `<defs>${ctx.defs.join('')}</defs>` : '';
  Object.assign(ctx, o);
  return d + h;
};
/* 蓝图模式：只留轮廓虚线 */
export let GHOST = null;
export const ghost = (o, f) => {
  GHOST = o;
  const r = f();
  GHOST = null;
  return r;
};
export const clip = d => {
  const i = uid();
  ctx.defs.push(`<clipPath id="${i}"><path d="${d}"/></clipPath>`);
  return `clip-path="url(#${i})"`;
};
export const g = (t, ...c) => `<g transform="${t}">${c.flat(9).join('')}</g>`;
export const T = (x, y, r = 0, s = 1, sy = s) =>
  `translate(${+(+x).toFixed(2)} ${+(+y).toFixed(2)}) rotate(${+(+r).toFixed(2)}) scale(${+(+s).toFixed(4)} ${+(+sy).toFixed(4)})`;
export const fill = (d, c, extra = '') => (GHOST ? '' : `<path d="${d}" fill="${c}" ${extra}/>`);
export const line = (d, w = SW, c = INK, extra = '') =>
  GHOST
    ? c === INK
      ? `<path d="${d}" fill="none" stroke="${GHOST.s}" stroke-width="${GHOST.w * 0.7}" stroke-linecap="round" opacity=".55"/>`
      : ''
    : `<path d="${d}" fill="none" stroke="${c}" stroke-width="${+(+w).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
export const text = (x, y, s, c, str, w = 700, a = 'start', extra = '') =>
  GHOST
    ? ''
    : `<text x="${x}" y="${y}" font-size="${s}" font-weight="${w}" fill="${c}" text-anchor="${a}" ${extra}>${str}</text>`;
/* 一个物件：底色 → 底部暗边 → 内侧亮边(可断开) → 内部细节 → 外线 */
export function obj(d, o) {
  const { c, shade, sh = [0, -9], rim, rw = 5, dash, inner = '', sw = SW, ink = INK, rimMask } = o;
  if (GHOST)
    return `<path d="${d}" fill="${GHOST.f}" stroke="${GHOST.s}" stroke-width="${GHOST.w}" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="${GHOST.d}"/>`;
  let s = '',
    k = '';
  s += fill(d, shade || c);
  if (shade) k += `<path d="${d}" fill="${c}" transform="translate(${sh[0]} ${sh[1]})"/>`;
  k += inner && o.under ? inner : '';
  if (rim)
    k += `<path d="${d}" fill="none" stroke="${rim}" stroke-width="${(sw + rw * 2).toFixed(1)}" stroke-linejoin="round" ${dash ? (dash[0] === '%' ? `pathLength="100" stroke-dasharray="${dash.slice(1)}"` : `stroke-dasharray="${dash}"`) : ''} stroke-linecap="${dash ? 'round' : 'butt'}" ${rimMask || ''}/>`;
  k += inner && !o.under ? inner : '';
  if (k) s += `<g ${clip(d)}>${k}</g>`;
  if (sw) s += line(d, sw, ink);
  return s;
}
export const rr = (x, y, w, h, r = 8) => {
  const a = Array.isArray(r) ? r : [r, r, r, r];
  return `M${x + a[0]},${y}H${x + w - a[1]}Q${x + w},${y} ${x + w},${y + a[1]}V${y + h - a[2]}Q${x + w},${y + h} ${x + w - a[2]},${y + h}H${x + a[3]}Q${x},${y + h} ${x},${y + h - a[3]}V${y + a[0]}Q${x},${y} ${x + a[0]},${y}Z`;
};
export const circ = (x, y, r, ry = r) =>
  `M${x - r},${y}A${r},${ry} 0 1 1 ${x + r},${y}A${r},${ry} 0 1 1 ${x - r},${y}Z`;

/* 三次贝塞尔，直接展开（每帧要算几千次） */
export const at = (P, t) => {
  const u = 1 - t,
    a = u * u * u,
    b = 3 * u * u * t,
    c = 3 * u * t * t,
    d = t * t * t;
  return [a * P[0][0] + b * P[1][0] + c * P[2][0] + d * P[3][0], a * P[0][1] + b * P[1][1] + c * P[2][1] + d * P[3][1]];
};
const nrm = (P, t) => {
  const u = 1 - t,
    a = u * u,
    b = 2 * u * t,
    c = t * t;
  let x = a * (P[1][0] - P[0][0]) + b * (P[2][0] - P[1][0]) + c * (P[3][0] - P[2][0]),
    y = a * (P[1][1] - P[0][1]) + b * (P[2][1] - P[1][1]) + c * (P[3][1] - P[2][1]);
  const l = Math.hypot(x, y) || 1;
  return [-y / l, x / l];
};
export const ang = (P, t) => {
  const n = nrm(P, t);
  return (Math.atan2(-n[0], n[1]) * 180) / Math.PI;
};
const f = n => n.toFixed(1);
/* 肢体：中心线 + 半宽函数；手是末端更大的圆，与前臂同一条轮廓 */
export function limb(P, w, { t0 = 0, t1 = 1, hand = 0, cap = false, cap0 = false, n = 20 } = {}) {
  const L = [],
    R = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n;
    const p = at(P, t),
      m = nrm(P, t),
      h = w(t);
    L.push(f(p[0] + m[0] * h) + ',' + f(p[1] + m[1] * h));
    R.push(f(p[0] - m[0] * h) + ',' + f(p[1] - m[1] * h));
  }
  R.reverse();
  if (cap0) {
    const h = f(w(t0));
    return `M${L.join('L')}L${R.join('L')}A${h},${h} 0 0 0 ${L[0]}Z`;
  }
  if (cap) {
    const h = f(w(t1));
    return `M${L.join('L')}A${h},${h} 0 0 0 ${R[0]}L${R.join('L')}Z`;
  }
  return `M${L.join('L')}L${R.join('L')}Z`;
}
export function scallop(pts, k = 0.62) {
  let s = `M${pts[0].join(',')}`;
  for (let i = 1; i <= pts.length; i++) {
    const a = pts[i - 1],
      b = pts[i % pts.length];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    s += `A${f(d * k)},${f(d * k)} 0 0 1 ${b.join(',')}`;
  }
  return s + 'Z';
}
