/* 软件界面当舞台：窗口、按键、鼠标都是实物。几个内容板块共用这一套 */
import { T, line, fill, g, rr, circ, clip, text, scoped, INK } from '../art/lib.mjs';
import { vol, grad } from '../art/vol.mjs';

import { badge, dMark } from '../art/kit.mjs';
import { cloudIcon, macIcon } from '../art/tools.mjs';
import { W as W_ } from '../i18n/index.ts';
import { fixed, textW } from '../i18n/measure.ts';
export { T, line, fill, g, rr, circ, scoped, INK, vol, grad, badge, dMark, cloudIcon, macIcon };
export const K = 8,
  K2 = 6,
  K3 = 4.4;
export const U = {
  bar: '#aebacd',
  barD: '#8391ab',
  face: '#dfe4ee',
  body: '#ccd5e6',
  lo: '#8d9ab4',
  mac: '#eef1f7',
  macF: '#d5dcea',
  cl: '#2f6bff',
  clF: '#1f51d6',
  blue: '#2f6bff',
  hi: '#8fb4ff',
  navy: '#17204a',
};
export const tx = (x, y, s, c, str, a = 'start', w = 800) => text(x, y + s * 0.35, s, c, str, w, a);
export const lights = (x, y, r = 11, gp = 34) =>
  ['#ff5b56', '#ffc83d', '#3fd07a']
    .map((c, i) => fill(circ(x + i * gp, y, r + K2 / 2), INK) + fill(circ(x + i * gp, y, r - K2 / 2 + 1), c))
    .join('');
/* 一个窗口：黑边、里面一圈白、标题栏、底下一条硬投影 */
export const win = (
  x,
  y,
  w,
  h,
  { r = 20, bar = 58, barC = U.bar, body = U.face, inner = '', title = '', drop = 14, rim = 7, k = K } = {},
) => {
  const d = rr(x, y, w, h, r),
    i = rim + k / 2 - 1,
    q = rr(x + i, y + i, w - i * 2, h - i * 2, Math.max(4, r - i));
  return (
    (drop ? fill(rr(x - k / 2, y + drop, w + k, h + k / 2, r + 3), '#1b2a66', 'opacity=".28"') : '') +
    fill(d, '#fff') +
    `<g ${clip(q)}>` +
    fill(rr(x, y, w, h, 0), body) +
    (bar ? fill(rr(x, y, w, bar, 0), barC) : '') +
    inner +
    '</g>' +
    (bar ? line(`M${x},${y + bar}H${x + w}`, k * 0.8) : '') +
    title +
    line(d, k)
  );
};
/* 3D 按键 */
export const key = (x, y, w, h, { c = U.blue, hi = U.hi, sh = '#1c47bf', r = 18, down = 0, inner = '' } = {}) =>
  fill(rr(x - 3, y + 6, w + 6, h + 6, r + 2), INK) +
  g(
    T(0, down),
    fill(rr(x, y, w, h, r), sh) +
      `<g ${clip(rr(x, y, w, h, r))}>` +
      fill(rr(x, y, w, h - 10 + down, r), hi) +
      fill(rr(x + 8, y + 8, w - 8, h - 18 + down, r - 6), c) +
      inner +
      '</g>' +
      line(rr(x, y, w, h, r), K),
  );
/* 侧栏图标：对话、任务、Agent、电脑、云盘、连接 */
const ic = [
  () =>
    fill('M-19,-15H19V10H-2L-12,20V10H-19Z', '#fff') +
    line('M-19,-15H19V10H-2L-12,20V10H-19Z', 5) +
    line('M-8,-3H8', 4.5),
  () =>
    [-13, 0, 13]
      .map(
        (y, i) =>
          fill(rr(-19, y - 5, 10, 10, 2), i < 2 ? U.blue : '#fff') +
          line(rr(-19, y - 5, 10, 10, 2), 4) +
          line(`M-2,${y}H19`, 5),
      )
      .join(''),
  () =>
    line('M0,-22V-14', 5) +
    fill(circ(0, -23, 4), INK) +
    fill(rr(-19, -14, 38, 30, 9), '#fff') +
    line(rr(-19, -14, 38, 30, 9), 5) +
    fill(circ(-7, 0, 3.6), INK) +
    fill(circ(7, 0, 3.6), INK) +
    line('M-5,8H5', 4),
  () => fill(rr(-17, -17, 34, 23, 4), U.blue) + line(rr(-17, -17, 34, 23, 4), 5) + line('M-23,15H23', 6),
  () =>
    g(
      T(0, 3, 0, 1.25),
      fill('M-15,9A9,9 0 0 1 -13,-9A12,12 0 0 1 10,-11A10,10 0 0 1 14,9Z', '#fff') +
        line('M-15,9A9,9 0 0 1 -13,-9A12,12 0 0 1 10,-11A10,10 0 0 1 14,9Z', 4),
    ),
  () =>
    line('M-10,10L10,-10', 6) +
    [
      [-13, 13],
      [13, -13],
    ]
      .map(([a, b]) => fill(circ(a, b, 8), '#fff') + line(circ(a, b, 8), 5))
      .join(''),
];
/* 代码窗口：左下角为原点往上长，w×h */
const COD = ['#8db4ff', '#ffffff', '#7df0c0', '#ffb86b', '#c9a6ff'];
const LN = [
  [0, 64, 46],
  [22, 46, 84],
  [44, 96, 0],
  [44, 60, 58],
  [22, 120, 0],
  [44, 52, 70],
  [22, 88, 30],
  [0, 30, 0],
];
export const code = (w, h, { done = 5, slot = -1, pct = 68, name = 'landing.ts' } = {}) =>
  win(0, -h, w, h, {
    r: 16,
    bar: 46,
    barC: '#4a5788',
    body: '#1a2250',
    drop: 0,
    rim: 0,
    inner: (() => {
      const n = 7,
        top = -h + 62,
        st = (h - 62 - 50) / n;
      let s = '';
      s += fill(rr(0, -h + 46, 46, h, 0), '#141a40');
      for (let i = 0; i < n; i++) {
        const [d, a, b] = LN[i],
          y = top + i * st,
          q = st * 0.5;
        s += line(`M16,${y + q / 2}H28`, 4.5, '#5a689e');
        if (i === slot) {
          s += line(rr(60 + d - 4, y - 4, 190, q + 8, 6), 4, '#8fb4ff', 'stroke-dasharray="10 9"');
          continue;
        }
        s +=
          i < done
            ? fill(rr(60 + d, y, a, q, 5), COD[i % 5]) +
              (b ? fill(rr(60 + d + a + 12, y, b, q, 5), COD[(i + 2) % 5]) : '')
            : fill(rr(60 + d, y, a + b * 0.8, q, 5), '#33407f');
      }
      return (
        s +
        fill(rr(0, -42, w, 42, 0), '#0e1330') +
        fill(rr(0, -42, (w * pct) / 100, 42, 0), U.blue) +
        fill(rr(0, -42, (w * pct) / 100, 9, 0), U.hi) +
        line(`M0,-42H${w}`, K2)
      );
    })(),
    title:
      lights(28, -h + 23, 9, 27) +
      tx(114, -h + 23, 27, '#fff', name) +
      tx(18, -18, 28, '#fff', pct + '%'),
  });
/* 鼠标：你 */
export const cursor = (x, y, s = 1) =>
  g(
    T(x, y, 0, s),
    fill('M4,12L4,88L25,70L41,102L63,91L47,60L76,58Z', '#1b2a66', 'opacity=".3" transform="translate(8 10)"') +
      line('M0,0L0,76L21,58L37,90L59,79L43,48L72,46Z', K * 2) +
      fill('M0,0L0,76L21,58L37,90L59,79L43,48L72,46Z', '#fff') +
      line('M8,18V60', 4, '#d5dcea'),
  );
export const goldKey = (x, y, r = 0, s = 1) =>
  g(
    T(x, y, r, s),
    line('M0,26V112M0,84h24M0,106h18', 24) +
      line('M0,26V112M0,84h24M0,106h18', 11, '#ffcf3f') +
      vol(circ(0, 0, 30) + circ(0, 0, 11), {
        c: '#ffcf3f',
        sh: '#d99a2b',
        hi: '#fff2bd',
        l: [4, 4],
        s: [-4, -7],
        w: K,
      }),
  );

/* 云电脑里的家：扶手椅和绿植，椅子全用一个色相，只有叶子是绿的 */
export const home = (x, y) => {
  const c = { c: '#a9c6ff', sh: '#7ba5f5', hi: '#dbe8ff', w: K2 };
  return (
    line(`M${x - 52},${y - 8}V${y + 4}M${x + 52},${y - 8}V${y + 4}`, 12) +
    vol(rr(x - 54, y - 138, 108, 110, 22), c) +
    vol(rr(x - 58, y - 66, 116, 36, 12), { ...c, c: '#c4d8ff' }) +
    vol(rr(x - 76, y - 86, 34, 80, 15), c) +
    vol(rr(x + 42, y - 86, 34, 80, 15), c) +
    vol(rr(x - 46, y - 34, 92, 28, 8), c) +
    g(
      T(x - 124, y),
      line('M0,-60C-2,-110 4,-140 0,-176M0,-84C-14,-104 -26,-112 -36,-116M0,-104C14,-122 24,-130 36,-134', 6) +
        [
          [-38, -116, -62],
          [38, -136, 58],
          [0, -178, 0],
          [-26, -152, -34],
          [30, -92, 74],
        ]
          .map(([a, b, r]) =>
            g(
              T(a, b, r),
              vol('M0,16C-20,4 -18,-26 0,-42C18,-26 20,4 0,16Z', {
                c: '#36b37e',
                sh: '#1f8a5c',
                hi: '#8fe3bd',
                l: [3, 3],
                s: [-3, -4],
                w: K2 - 1,
              }) + line('M0,10V-24', 3, '#1f8a5c'),
            ),
          )
          .join('') +
        vol('M-28,-62H28L21,2H-21Z', { c: '#ffffff', sh: '#c3d4f7', s: [-5, -5], w: K2 }) +
        vol(rr(-32, -70, 64, 17, 5), { c: '#ffffff', sh: '#c3d4f7', s: [-3, -5], w: K2 }),
    )
  );
};

/* 大窗口的取景框 [x, y, 宽, 高]：正好裁到窗口外沿，窗口边就能和文字左右对齐 */
/* 手机上窗口去掉左边那列图标，里面的东西就能画大一圈。main.mjs 搭台前定 */
export const phone = { on: false };
const left = () => (phone.on ? 126 : 34);
export const crop = (W, H) => [left() - K / 2 - 1, 30 - K / 2 - 1, W - 34 - left() + K + 2, H - 69 + K + 20];
/* dokod 的大窗口：标题栏、左边一列图标。on = 亮着的是第几个 */
export const frame = (W, H, on = 3) =>
  win(left(), 30, W - 34 - left(), H - 69, {
    r: 30,
    bar: 72,
    body: U.body,
    drop: 18,
    rim: 9,
    inner: phone.on ? '' : fill(rr(34, 102, 96, H, 0), '#b9c4d8') + fill(rr(48, 120 + on * 84, 72, 72, 14), U.barD),
    title: lights(left() + 42, 67, 13, 42) + tx((W - 34 + left()) / 2, 66, 40, INK, 'dokod', 'middle'),
  }) +
  (phone.on ? '' : line(`M130,102V${H - 39}`, K2) +
  ic.map((f, i) => (156 + i * 84 < H - 80 ? g(T(84, 156 + i * 84), f()) : '')).join(''));
/* 空着的对话框里那句话：地方不够就用短的；中文字号照旧 */
export const blankOf = (w, fs = 36) => {
  const room = w - 190;
  if (phone.on && w > 1000) fs = fixed(W_.ph) ? Math.min(46, room / ([...W_.ph].length + 0.5)) : 46;
  if (fixed(W_.ph) || textW(W_.ph, fs) <= room) return [W_.ph, fs];
  const s = textW(W_.ph, fs * 0.8) <= room ? W_.ph : W_.phShort;
  return [s, Math.min(fs, (fs * room) / textW(s, fs))];
};
/* 对话框。said = 已经打好的话 */
export const composer = (x, y, w, said, { fs = 42, h = 112 } = {}) =>
  win(x, y, w, h, {
    r: 30,
    bar: 0,
    body: '#fff',
    rim: 0,
    drop: 12,
    title: tx(
      x + 40,
      y + h / 2,
      said ? fs : blankOf(w)[1],
      said ? INK : '#8d98ad',
      said || blankOf(w)[0],
      'start',
      said ? 800 : 600,
    ),
  }) +
  (k =>
    key(k, y + (h - 76) / 2, 88, 70, {
      down: said ? 6 : 0,
      c: said ? U.blue : '#c3ccdc',
      hi: said ? U.hi : '#e4e9f2',
      sh: said ? '#1c47bf' : '#98a5bd',
      inner: line(
        `M${k + 44},${y + h / 2 + 10}V${y + h / 2 - 20}M${k + 30},${y + h / 2 - 7}L${k + 44},${y + h / 2 - 21}L${k + 58},${y + h / 2 - 7}`,
        9,
        '#fff',
      ),
    }))(x + w - 110);
/* 一间屋子：面板里有墙有地 */
export const room = (
  x,
  y,
  w,
  h,
  {
    title,
    icon,
    bd,
    barC = U.bar,
    ink = INK,
    wall = U.mac,
    ground = U.macF,
    seam = '#c0cadd',
    edge = '#a7b4cd',
    fy = 62 + 36,
    inner = '',
    fs = 36,
    right = '',
  } = {},
) => {
  const G = y + h - fy;
  let k = '';
  for (let i = 0; i * 86 < w + 60; i++) k += `M${x + 40 + i * 86},${G}l-26,130`;
  return win(x, y, w, h, {
    r: 18,
    bar: 60,
    barC,
    body: '#fff',
    drop: 12,
    inner:
      fill(rr(x, y + 60, w, h, 0), wall) +
      inner +
      fill(rr(x, G, w, h, 0), ground) +
      line(k, 4, seam) +
      line(`M${x},${G}H${x + w}`, K3, edge),
    title:
      (bd
        ? badge(bd, x + 44, y + 33, bd === 'grok' ? 15 : 20, 5)
        : icon
          ? g(T(x + 46, y + 35, 0, 0.92), icon(ink))
          : '') +
      tx(x + (bd || icon ? 78 : 30), y + 34, fs, ink, title) +
      right,
  });
};
/* 云电脑的蓝天墙 */
export const SKY = (x, y, h) => ({
  barC: '#1b46c4',
  ink: '#fff',
  wall: grad(
    [
      [0, '#2f6bff'],
      [1, '#6aa0ff'],
    ],
    [0, y, 0, y + h],
  ),
  ground: '#dbe8ff',
  seam: '#b9cffb',
  edge: '#174ad0',
});
export const cloudlet = (x, y, k, o) =>
  g(
    T(x, y, 0, k),
    fill(
      [
        [-60, 0, 34],
        [-14, -20, 46],
        [42, -6, 38],
        [82, 6, 24],
      ]
        .map(a => circ(...a))
        .join('') + rr(-92, 0, 196, 32, 16),
      '#fff',
      `opacity="${o}"`,
    ),
  );
