/* 日常项目共用的画具：厚板、窗口、铅笔。比大招简单，笔触一样 */
import { line, fill, g, T, rr, circ, text, INK } from '../art/lib.mjs';
import { vol, ext, pg, L1, L2 } from '../art/vol.mjs';
export const C = {
  R: { c: '#ff5a5f', sh: '#c8303a', hi: '#ffb8b4' },
  Y: { c: '#ffc53a', sh: '#d8921a', hi: '#ffeaa8' },
  E: { c: '#2fc08c', sh: '#17875f', hi: '#a4f2d0' },
  P: { c: '#9468f2', sh: '#6540c4', hi: '#d6c4ff' },
  B: { c: '#4a8bf0', sh: '#2c62bd', hi: '#b8d6ff' },
  K: { c: '#3d4560', sh: '#232840', hi: '#7f8cb0' },
  W: { c: '#f6f8fd', sh: '#cdd6e6', hi: '#ffffff' },
  O: { c: '#ff8a3c', sh: '#d15f16', hi: '#ffc79c' },
  S: { c: '#c9d2e4', sh: '#93a0ba', hi: '#ffffff' },
  N: { c: '#2b3a8c', sh: '#1b2563', hi: '#7f93f0' },
  T: { c: '#e0a566', sh: '#b0733a', hi: '#ffdcae' },
  G: { c: '#58c94e', sh: '#33902f', hi: '#c1f2a4' },
  I: { c: '#ff8fb1', sh: '#d95f88', hi: '#ffd3e0' },
  M: { c: '#7fd8d0', sh: '#469f9c', hi: '#dcfbf5' },
};
export const slab = (
  x,
  y,
  w,
  h,
  r,
  c,
  { dx = 18, dy = -10, inner = '', side = c.sh, s = [-4, -8], top = '', l } = {},
) => {
  const d = rr(x, y, w, h, r);
  return ext(d, dx, dy, side) + vol(d, { ...c, s, inner, top, ...(l ? { l } : {}) });
};
export const dots = (x, y) =>
  ['#ff5a5f', '#ffd23f', '#3ecf7a']
    .map((c, i) => vol(circ(x + i * 30, y, 9.5), { c, w: L2, hi: '#ffffff', l: [2, 2] }))
    .join('');
export const pane = (
  x,
  y,
  w,
  h,
  { bar = '#4a8bf0', hi = '#8fbaff', bh = 54, body = C.W, side = '#8fa6d6', inner = '' } = {},
) =>
  slab(x, y, w, h, 24, body, {
    side,
    inner: fill(rr(x - 9, y - 9, w + 18, bh + 9, 0), bar) + fill(rr(x - 9, y - 9, w + 18, 22, 0), hi) + inner,
  }) +
  line(`M${x},${y + bh}H${x + w}`, L1) +
  dots(x + 32, y + bh / 2 + 2);
export const pencil = (x, y, r, s = 1) =>
  g(
    T(x, y, r, s),
    vol(pg([-17, -44], [0, 0], [17, -44]), { c: '#ffe0b0', w: L1 }) +
      fill(pg([-6, -15], [0, 0], [6, -15]), INK) +
      vol(rr(-17, -190, 34, 148, 3), { ...C.Y, s: [-9, 0] }) +
      vol(rr(-17, -206, 34, 18, 2), { ...C.S, s: [-7, 0] }) +
      vol(rr(-17, -236, 34, 32, [10, 10, 2, 2]), { ...C.I, s: [-6, -3] }),
  );
export const check = (x, y, s, c = '#fff', w = 9) =>
  line(`M${x - s},${y}L${x - s * 0.25},${y + s * 0.75}L${x + s},${y - s * 0.8}`, w, c);
export const coin = (x, y, r, t = '$') =>
  ext(circ(x, y, r), 8, -3, C.Y.sh) +
  vol(circ(x, y, r), {
    ...C.Y,
    s: [-4, -6],
    inner: line(circ(x, y, r * 0.72), 4, C.Y.sh) + text(x, y + r * 0.42, r * 1.2, '#a86a10', t, 800, 'middle'),
  });
export const ped = (w = 150, h = 26) => vol(rr(-w / 2, -h, w, h, 10), { ...C.K, s: [-3, -6] });
