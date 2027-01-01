/* 过山车：一座小模型。钢轨是一根粗脊梁加横枕加轨道，车正好倒挂在圈顶 */
import { line, fill, g, T, rr, circ, INK } from '../art/lib.mjs';
import { vol, cast, L1, L2, L3 } from '../art/vol.mjs';
const RD = { c: '#ff4d67', sh: '#c22a48', hi: '#ffb3bf' },
  WH = { c: '#eef2fb', sh: '#b5c1d9', hi: '#ffffff' };
/* 轨道中心线：Catmull-Rom 过点，等距重采样 */
const K = [
  [-420, -84],
  [-292, -84],
  [-176, -84],
  [-60, -95],
  [52, -131],
  [122, -188],
  [148, -264],
  [121, -349],
  [46, -404],
  [-46, -404],
  [-121, -349],
  [-148, -264],
  [-122, -188],
  [-52, -131],
  [60, -95],
  [176, -84],
  [292, -84],
  [420, -84],
];
const P = (() => {
  let r = [];
  for (let i = 1; i < K.length - 2; i++) {
    const [a, b, c, d] = [K[i - 1], K[i], K[i + 1], K[i + 2]];
    for (let k = 0; k < 40; k++) {
      const t = k / 40,
        f = j =>
          0.5 *
          (2 * b[j] +
            (-a[j] + c[j]) * t +
            (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t +
            (-a[j] + 3 * b[j] - 3 * c[j] + d[j]) * t * t * t);
      r.push([f(0), f(1)]);
    }
  }
  r.push(K[K.length - 2]);
  let L = [0];
  for (let i = 1; i < r.length; i++) L.push(L[i - 1] + Math.hypot(r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1]));
  const n = Math.round(L.at(-1) / 4),
    o = [];
  let j = 0;
  for (let i = 0; i <= n; i++) {
    const s = (L.at(-1) * i) / n;
    while (j < L.length - 2 && L[j + 1] < s) j++;
    const t = (s - L[j]) / (L[j + 1] - L[j]);
    o.push([r[j][0] + (r[j + 1][0] - r[j][0]) * t, r[j][1] + (r[j + 1][1] - r[j][1]) * t]);
  }
  return o;
})();
const N = P.map((_, i) => {
  const a = P[Math.max(0, i - 2)],
    b = P[Math.min(P.length - 1, i + 2)],
    h = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [(b[1] - a[1]) / h, -(b[0] - a[0]) / h];
});
const off = (i, d) => [P[i][0] + N[i][0] * d, P[i][1] + N[i][1] * d];
const path = (a, b, d) =>
  'M' +
  Array.from({ length: b - a + 1 }, (_, k) =>
    off(a + k, d)
      .map(v => v.toFixed(1))
      .join(','),
  ).join('L');
const X0 = P.findIndex(p => p[0] > -130),
  X1 = P.findIndex(p => p[0] > 120);
const RAIL = 30;
const track = (a, b, front) => {
  let ties = '';
  for (let i = a + 3; i < b; i += 6)
    ties += `M${off(i, 6).map(v => v.toFixed(1))}L${off(i, RAIL).map(v => v.toFixed(1))}`;
  const s = path(a, b, 0),
    r = path(a, b, RAIL),
    e = x => (front ? x.replaceAll('stroke-linecap="round"', 'stroke-linecap="butt"') : x);
  return (
    line(ties, 12) +
    line(ties, 5, '#ffd166') +
    e(
      line(s, 27) +
        line(s, 14.5, RD.c) +
        line(path(a, b, -4.5), 5, RD.sh) +
        line(path(a, b, 4), 3.5, RD.hi) +
        line(r, 15) +
        line(r, 7, '#ffd166') +
        line(path(a, b, RAIL + 1.5), 2, '#fff0bd'),
    )
  );
};
/* 一节车和一个人；坐标：原点在轨上，上方是 -y。头发都往后飘 */
const SKIN = ['#ffd9bf', '#ffe0c8', '#a9683f'],
  SH = ['#ffffff', '#3ddc97', '#ffd166'];
const HAIR = [
  () =>
    vol(
      'M-21,-62C-34,-60 -44,-66 -50,-76C-42,-74 -40,-76 -38,-80C-44,-84 -46,-90 -46,-96C-38,-90 -32,-90 -28,-92C-14,-104 14,-104 21,-84Q23,-76 21,-68C16,-72 14,-76 13,-80C8,-74 0,-72 -8,-72C-6,-76 -6,-78 -7,-81C-12,-74 -18,-70 -21,-62Z',
      { c: '#2f4a86', hi: '#7fa0e6', l: [2, 3], w: L2 },
    ),
  () =>
    vol(
      'M-19,-58C-30,-50 -46,-50 -60,-58C-52,-60 -50,-62 -50,-66C-60,-68 -66,-76 -68,-84C-58,-78 -50,-78 -44,-80C-46,-84 -46,-90 -44,-94C-34,-86 -30,-90 -24,-94C-10,-104 16,-102 21,-82Q23,-74 21,-66C14,-72 12,-78 10,-82C2,-72 -10,-70 -19,-58Z',
      { c: '#ffb13b', hi: '#ffe09a', sh: '#d9861a', l: [2, 3], s: [0, -3], w: L2 },
    ),
  () =>
    vol('M-22,-71Q-23,-95 0,-97Q20,-97 22,-79L38,-77Q42,-71 36,-69L-22,-71Z', {
      c: '#ff4d67',
      sh: '#c22a48',
      hi: '#ffb3bf',
      l: [2, 3],
      s: [-1, -4],
      w: L2,
    }),
];
const rider = i =>
  line('M-13,-38L-27,-86M13,-38L27,-86', 14.5) +
  line('M-13,-38L-27,-86M13,-38L27,-86', 7, SH[i]) +
  [-28, 28].map(x => vol(circ(x, -91, 7), { c: SKIN[i], w: L2 })).join('') +
  vol(rr(-16, -48, 32, 34, 9), { c: SH[i], w: L2 }) +
  vol(circ(0, -65, 21, 19.5), { c: SKIN[i], w: L2 }) +
  fill(circ(-11, -58, 4.5, 3.2), '#ff8f7a') +
  fill(circ(13, -58, 4.5, 3.2), '#ff8f7a') +
  fill(circ(-5, -65, 2.8, 4), INK) +
  fill(circ(10, -65, 2.8, 4), INK) +
  fill('M-5,-58H10Q9,-48 2.500,-48Q-4,-48 -5,-58Z', '#8a1f2f') +
  HAIR[i]();
const CAR = 'M-35,-8Q-38,-36 -28,-40L-18,-32H16L30,-42Q38,-38 36,-8Q34,1 26,1H-26Q-34,1 -35,-8Z',
  NOSE = 'M-35,-8Q-38,-36 -28,-40L-18,-32H16C40,-32 58,-22 61,-8Q61,1 50,1H-26Q-34,1 -35,-8Z';
const car = (i, head) =>
  rider(i) +
  vol(head ? NOSE : CAR, {
    c: '#5b5ff0',
    sh: '#3636b0',
    hi: '#b3b6ff',
    s: [-3, -8],
    inner: fill('M-44,-19H70V-13H-44Z', '#ffd166'),
  }) +
  (head ? vol(circ(46, -18, 6, 5), { c: '#fff6c9', w: L3 }) : '') +
  [-20, 20].map(x => vol(circ(x, 5, 8), { c: '#8791a6', hi: '#e6ebf5', l: [2, 2], w: L2 })).join('');
const put = (i, s, ...c) => {
  const [x, y] = off(i, RAIL + 14),
    a = (Math.atan2(N[i][0], -N[i][1]) * 180) / Math.PI;
  return g(T(x, y, a, s), ...c);
};
const post = (x, y0, y1) =>
  line(`M${x},${y0}V${y1}`, 19) +
  line(`M${x},${y0}V${y1}`, 9.5, WH.c) +
  line(`M${x - 13},${y0}h26`, 11) +
  line(`M${x - 13},${y0}h26`, 4, '#b5c1d9');
/* 桁架塔：一格一格的斜撑 */
const truss = (x, y0, y1, w, n) => {
  const h = (y0 - y1) / n;
  let d = '',
    e = '';
  for (let i = 0; i < n; i++) {
    const a = y0 - h * i,
      b = a - h;
    d += `M${x - w},${a}L${x + w},${b}M${x + w},${a}L${x - w},${b}`;
    e += `M${x - w},${b}H${x + w}`;
  }
  const v = `M${x - w},${y0}V${y1}M${x + w},${y0}V${y1}`;
  return (
    line(d, 8.5) +
    line(d, 3.2, '#b5c1d9') +
    line(e, 9) +
    line(e, 3.6, WH.c) +
    line(v, 14) +
    line(v, 6.5, WH.c) +
    line(`M${x - w - 8},${y0}h${2 * w + 16}`, 13) +
    line(`M${x - w - 8},${y0}h${2 * w + 16}`, 5, '#b5c1d9')
  );
};
const flag = (x, y, f, c, sh) =>
  line(`M${x},${y}V${y - 52}`, 9) +
  line(`M${x},${y}V${y - 52}`, 3, '#ffffff') +
  vol(`M${x},${y - 52}Q${x + f * 20},${y - 60} ${x + f * 42},${y - 46}Q${x + f * 24},${y - 36} ${x},${y - 28}Z`, {
    c,
    sh,
    s: [0, -5],
    w: L2,
  });
const tree = (x, y, s) =>
  g(
    T(x, y, 0, s),
    fill(circ(4, 0, 26, 7), '#0b3a2a', 'opacity=".28"') +
      vol(rr(-6, -22, 12, 22, 3), { c: '#a8683a', w: L2 }) +
      vol('M-26,-18Q-32,-20 -26,-30L-6,-80Q0,-90 6,-80L26,-30Q32,-20 26,-18Z', {
        c: '#27b58a',
        sh: '#15805f',
        hi: '#8cf0cc',
        s: [-5, -5],
        w: (L1 / s) * 0.8,
        inner: line('M-10,-38l6,6M4,-50l6,6M2,-28l6,5', 3.5, '#15805f'),
      }),
  );
export const coaster = {
  id: 'coaster',
  s: 0.98,
  h: 470,
  pieces: [
    [
      1,
      () =>
        /* 底座：草地顶面、土层正面 */
        vol('M-262,-74H262Q276,-74 282,-64L302,-30H-302L-282,-64Q-276,-74 -262,-74Z', {
          c: '#8be07a',
          hi: '#d3ffb8',
          l: [0, 5],
          inner:
            fill('M-120,-80C-60,-60 60,-60 140,-80L190,-20H-170Z', '#74cf66') +
            cast('M-300,-62C-160,-54 160,-54 300,-62V-52C160,-44 -160,-44 -300,-52Z', 0.2, '#0b3a2a'),
        }) +
        vol('M-304,-34H304V-14Q304,0 290,0H-290Q-304,0 -304,-14Z', {
          c: '#b97845',
          sh: '#8a5229',
          hi: '#e8b585',
          s: [-3, -8],
          inner:
            fill(
              'M-310,-36H310V-24Q296,-18 282,-24T254,-24T226,-24T198,-24T170,-24T142,-24T114,-24T86,-24T58,-24T30,-24T2,-24T-26,-24T-54,-24T-82,-24T-110,-24T-138,-24T-166,-24T-194,-24T-222,-24T-250,-24T-278,-24T-310,-24Z',
              '#5fbe57',
            ) +
            [
              [-240, -10],
              [-150, -8],
              [-40, -11],
              [70, -8],
              [170, -11],
              [250, -8],
            ]
              .map(([x, y]) => fill(circ(x, y, 5, 3), '#8a5229'))
              .join(''),
        }) +
        /* 桁架塔和立柱 */
        [-1, 1]
          .map(
            f =>
              line(`M${f * 190},-300L${f * 140},-312M${f * 190},-196L${f * 146},-226`, 19) +
              line(`M${f * 190},-300L${f * 140},-312M${f * 190},-196L${f * 146},-226`, 9, WH.c) +
              flag(f * 200, -344, -1, f < 0 ? '#ffd166' : '#36c5bd', f < 0 ? '#d79d28' : '#1f8f8c') +
              truss(f * 200, -60, -344, 17, 7),
          )
          .join('') +
        [-262, -96, 96, 262].map(x => post(x, -50, -92)).join(''),
    ],
    [0, () => track(0, P.length - 1) + track(X0, X1, true)],
    [
      2,
      () =>
        [
          [24, 0],
          [46, 1],
          [68, 2],
        ]
          .map(([k, i]) => put(k, 1.08, car(i, i === 2)))
          .join('') +
        tree(-258, -28, 0.68) +
        tree(208, -30, 1.05) +
        tree(250, -24, 0.72),
    ],
  ],
};
