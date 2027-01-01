/* 干活用的家伙：原点 = 握着的那只手，默认朝右 */
import { obj, line, fill, g, T, rr, INK, SW } from './lib.mjs';
import { Y, K, S } from '../goods/index.mjs';
const o = (d, c, x = {}) => obj(d, { c: c.c, shade: c.sh, rim: c.rim, rw: 3, sh: [0, -6], sw: SW * 0.9, ...x });
export const TOOLS = {
  /* 笔记本电脑 */
  laptop: () =>
    o('M-20,-8H112L128,10H-30Z', S, { sh: [0, -5] }) +
    g(T(112, -8, 14), o(rr(-6, -104, 14, 106, 5), K, { rw: 2 })) +
    line('M8,-2H88', 4, '#8a92a6') +
    fill('M104,-14L120,-96L108,-98L94,-14Z', '#7df0c0', 'opacity=".55"'),
  /* 大铅笔 */
  pencil: () =>
    g(
      T(0, 0, -8),
      o('M-96,-13H70L104,0L70,13H-96Z', Y, {
        sh: [0, -6],
        inner:
          fill('M-100,-16H-66V16H-100Z', '#f58a7d') +
          fill('M66,-16H110V16H66Z', '#ffe2c4') +
          fill('M90,-12H112V12H90Z', INK) +
          line('M-66,-13V13M66,-13V13', SW * 0.5),
      }),
    ),
};
/* 两种电脑：云电脑和你的电脑 */
export const cloudIcon = c =>
  `<path d="M-15,9A9,9 0 0 1 -13,-9A12,12 0 0 1 10,-11A10,10 0 0 1 14,9Z" fill="none" stroke="${c}" stroke-width="5.500" stroke-linejoin="round"/>`;
export const macIcon = c =>
  `<path d="M-13,-12H13V5H-13ZM-19,11H19" fill="none" stroke="${c}" stroke-width="5.500" stroke-linejoin="round" stroke-linecap="round"/>`;
