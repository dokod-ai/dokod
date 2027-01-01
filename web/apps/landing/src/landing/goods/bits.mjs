/* 几件共用的小东西：宇航员、音符、像素块 */
import { line, fill, g, T, rr, circ, INK } from '../art/lib.mjs';
import { vol, grad, L2, L3 } from '../art/vol.mjs';
export const WH = { c: '#f3f6fc', sh: '#c1cbde', hi: '#ffffff' },
  DK = { c: '#454e66', sh: '#2a3044', hi: '#8390b2' },
  AU = { c: '#f8bf3d', sh: '#cf8a1c', hi: '#ffe9a6' },
  BL = { c: '#4a8bf0', sh: '#2c62bd', hi: '#b3d4ff' },
  OG = { c: '#ff8a3c', sh: '#d15f16', hi: '#ffc79c' };
/* 原点在腰；头朝右 */
export const astro = ({ arms = '', legs = '', front = '' } = {}) =>
  legs +
  arms +
  vol(rr(-42, -62, 32, 58, 10), { c: '#c9d2e4', sh: '#97a2ba', s: [-3, -6], w: L2 + 1 }) +
  vol('M-24,-40Q-27,2 -18,8H18Q28,2 25,-40Z', { ...WH, s: [-4, -6], w: L2 + 1 }) +
  vol(rr(-6, -26, 24, 17, 4), { c: '#454e66', w: L3 }) +
  fill(circ(1, -18, 3), '#ff5a5f') +
  fill(circ(10, -18, 3), '#7de3ff') +
  vol(circ(4, -70, 38, 36), { ...WH, s: [-4, -7] }) +
  vol('M-10,-72C-10,-92 4,-96 20,-95C36,-94 42,-84 41,-70C40,-56 32,-48 16,-48C0,-48 -10,-54 -10,-72Z', {
    c: grad(
      [
        [0, '#ffe08a'],
        [0.5, '#f6a93a'],
        [1, '#b8611c'],
      ],
      [0, -96, 20, -46],
    ),
    w: L2,
    inner: fill('M-6,-60L12,-98H22L2,-46ZM12,-52L30,-94H35L18,-50Z', '#ffffff', 'opacity=".55"'),
  }) +
  vol(circ(-30, -68, 7, 10), { c: '#ff8a3c', w: L3 }) +
  front;
export const arm = d => line(d, 23) + line(d, 14, '#f3f6fc') + line(d, 3, '#ffffff', 'transform="translate(-2 -3)"');
export const glove = (x, y, c = '#ff8a3c') => vol(circ(x, y, 10), { c, w: L2 });
export const note2 = (x, y, c, s = 1, r = 8) =>
  g(
    T(x, y, r, s),
    line('M0,0V-52L34,-60V-10', 17) +
      fill(circ(-9, 2, 13, 10), INK) +
      fill(circ(25, -8, 13, 10), INK) +
      line('M0,0V-52L34,-60V-10', 7, c) +
      fill(circ(-9, 2, 8.5, 6), c) +
      fill(circ(25, -8, 8.5, 6), c),
  );
export const note1 = (x, y, c, s = 1, r = -8) =>
  g(
    T(x, y, r, s),
    fill(circ(-9, 2, 13, 10), INK) +
      line('M0,0V-50C6,-34 24,-36 20,-16', 17) +
      line('M0,0V-50C6,-34 24,-36 20,-16', 7, c) +
      fill(circ(-9, 2, 8.5, 6), c),
  );
export const spark = (x, y, r) =>
  g(T(x, y), fill(`M0,${-r}Q3,-3 ${r},0Q3,3 0,${r}Q-3,3 ${-r},0Q-3,-3 0,${-r}Z`, '#fff'));
