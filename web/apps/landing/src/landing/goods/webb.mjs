/* 韦伯望远镜：五层遮阳板摊在下面，十八块金镜子立着；一个宇航员在旁边擦镜子 */
import { line, fill, g, T, rr, circ, clip, INK } from '../art/lib.mjs';
import { vol, grad, pg, bolts, cast, ext, rod, L1, L2, L3 } from '../art/vol.mjs';
import { WH, DK, AU, astro, arm, glove, spark } from './bits.mjs';
const hx = (x, y, r) =>
  `M${(x - r).toFixed(1)},${y.toFixed(1)}L${(x - r / 2).toFixed(1)},${(y - r * 0.866).toFixed(1)}H${(x + r / 2).toFixed(1)}L${(x + r).toFixed(1)},${y.toFixed(1)}L${(x + r / 2).toFixed(1)},${(y + r * 0.866).toFixed(1)}H${(x - r / 2).toFixed(1)}Z`;
const M = (() => {
  const a = [],
    r = 33;
  for (let c = -2; c <= 2; c++) {
    const n = 5 - Math.abs(c);
    for (let i = 0; i < n; i++) {
      if (c === 0 && i === 2) continue;
      a.push([c * r * 1.5, (i - (n - 1) / 2) * r * 1.732]);
    }
  }
  return a;
})();
const ALL = M.map(([x, y]) => hx(x, y, 39)).join('') + hx(0, 0, 39);
const mirror = () =>
  ext(ALL, 17, 7, '#3a4258') +
  line(ALL, L1 * 2) +
  fill(ALL, '#7a4a0c') +
  M.map(([x, y], i) => {
    const r = 30.5,
      h = r * 0.866,
      p = [
        [-r, 0],
        [-r / 2, -h],
        [r / 2, -h],
        [r, 0],
        [r / 2, h],
        [-r / 2, h],
      ].map(([a, b]) => [x + a, y + b]),
      c = [x, y];
    const f = (a, b, k) => fill(pg(p[a], p[b], c), k);
    const lit = [2, 7, 8, 13].includes(i);
    return (
      fill(hx(x, y, r), lit ? '#ffd766' : '#f9bb36') +
      f(0, 1, lit ? '#fff3c4' : '#ffe08a') +
      f(1, 2, lit ? '#ffeaa3' : '#ffd35c') +
      f(3, 4, '#e59c22') +
      f(4, 5, '#d58a16') +
      fill(hx(x, y, r * 0.66), lit ? '#ffe28c' : '#fbc443')
    );
  }).join('') +
  fill(hx(0, 0, 30), '#2a3044') +
  line(hx(0, 0, 30), L3, '#454e66') +
  `<g ${clip(ALL)}>` +
  fill('M-150,30L20,-160H62L-150,82ZM-150,104L84,-160H98L-150,122Z', '#ffffff', 'opacity=".26"') +
  '</g>';
const LAY = ['#f4eefe', '#dccdf6', '#c6b0ec', '#eab6dc', '#fbc7cf'],
  SH = [0, '#b9a2e2', '#a488d6', '#cf8fbe', '#e59fab'];
const kite = i => {
  const y = i * 13,
    k = i * 9;
  return pg([-292 + k, -150 + y], [-62, -214 + y], [88, -214 + y], [292 - k, -156 + y], [96, -92 + y], [-92, -88 + y]);
};
export const webb = {
  id: 'webb',
  s: 0.96,
  h: 470,
  fly: true,
  pieces: [
    [
      0,
      () =>
        /* 卫星平台、太阳能板 */
        vol(pg([44, -26], [150, -44], [170, -20], [60, 0]), {
          c: '#3565c4',
          sh: '#234690',
          hi: '#9cc2ff',
          s: [-2, -4],
          inner: line('M70,-32L88,-4M96,-36L114,-8M122,-40L140,-14M50,-14L160,-32', 2.6, '#8db8ff'),
        }) +
        vol(rr(-50, -46, 102, 46, 9), {
          ...AU,
          s: [-5, -8],
          inner: line('M-50,-20L-26,-34L-8,-16L16,-36L52,-18', 2.6, '#cf8a1c'),
        }) +
        vol(circ(-66, -20, 17, 20), { ...WH, w: L2, s: [-3, -4] }) +
        line('M-66,-20L-86,-30', L2) +
        fill(circ(-88, -31, 5), INK) +
        /* 五层膜 */
        [4, 3, 2, 1].map(i => vol(kite(i), { c: LAY[i], sh: SH[i], s: [0, -5], w: L2 })).join('') +
        vol(kite(0), {
          c: grad(
            [
              [0, '#ffffff'],
              [0.45, '#ece2fc'],
              [1, '#cdb8f0'],
            ],
            [-240, -200, 240, -90],
          ),
          w: L1,
          inner:
            line('M-292,-150H292M-62,-214L-92,-88M88,-214L96,-92M0,-214V-88', 2.6, '#c0a8ea') +
            fill('M-200,-190L-140,-214H-110L-190,-120L-230,-132Z', '#ffffff', 'opacity=".6"') +
            cast('M-110,-196C-60,-176 120,-172 170,-196L230,-150C120,-128 -60,-130 -150,-152Z', 0.17, '#2a1452'),
        }) +
        bolts(
          [
            [-276, -150],
            [276, -156],
            [-90, -96],
            [94, -99],
          ],
          5,
          '#ffffff',
        ),
    ],
    [
      1,
      () =>
        vol(pg([-26, -206], [36, -206], [54, -142], [-44, -142]), {
          ...DK,
          s: [-5, -5],
          inner: line('M-34,-176H46M-40,-158H50', L3, '#2a3044'),
        }) + g('translate(2 -326) matrix(.95 -.05 0 1 0 0)', line(ALL, L1 * 2) + fill(ALL, '#454e66')),
    ],
    [
      2,
      () =>
        g(
          'translate(2 -326) matrix(.95 -.05 0 1 0 0)',
          mirror() +
            ['M4,-150L-34,8', 'M-128,78L-34,8', 'M124,84L-34,8']
              .map(d => rod(d, 11.5, '#c9d2e4', '#fff', L2))
              .join('') +
            vol(circ(-34, 8, 17), { ...DK, w: L2, s: [-2, -4] }) +
            vol(circ(-36, 6, 8), { ...AU, w: L3 }),
        ) +
        g(
          T(216, -296, 14, 0.94),
          astro({
            legs:
              arm('M-10,2C-6,30 12,36 34,44') +
              arm('M10,2C20,22 40,18 58,30') +
              vol(circ(38, 47, 12, 10), { ...DK, w: L2 }) +
              vol(circ(62, 32, 12, 10), { ...DK, w: L2 }),
            front: arm('M-8,-26L-52,-46') + glove(-54, -47),
          }) +
            rod('M-54,-47L-92,-64', 10.5, '#7de3ff', '', L2) +
            vol(rr(-107, -92, 15, 50, 5), { c: '#ff5a5f', sh: '#c8372f', s: [-1, -4], w: L2 }),
        ) +
        rod('M250,-268C300,-240 250,-200 196,-190', 7.5, '#ffd166', '', L3) +
        spark(-104, -424, 20) +
        spark(74, -262, 14),
    ],
  ],
};
