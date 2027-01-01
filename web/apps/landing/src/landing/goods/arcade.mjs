/* 街机：斜前方看得到侧板；像素怪物是立体方块，正从屏幕里爬出来 */
import { line, fill, g, T, rr, circ, clip, text, INK } from '../art/lib.mjs';
import { vol, grad, pg, cast, ext, rod, L1, L2, L3 } from '../art/vol.mjs';
import { DK } from './bits.mjs';
const PU = { c: '#8b63f0', sh: '#6440c4', hi: '#d3c0ff' };
const PX = (rows, cs, u) => {
  let d = '';
  rows.forEach((r, y) => {
    let x = 0;
    while (x < r.length) {
      if (cs.includes(r[x])) {
        let e = x;
        while (e < r.length && cs.includes(r[e])) e++;
        d += `M${(x - r.length / 2) * u},${y * u}h${(e - x) * u}v${u}h${-(e - x) * u}z`;
        x = e;
      } else x++;
    }
  });
  return d;
};
const MON = [
  '..xx....xx..',
  '...xx..xx...',
  '..xxxxxxxx..',
  '.xxxxxxxxxx.',
  'xxxoxxxxoxxx',
  'xxxoxxxxoxxx',
  'xxxxxxxxxxxx',
  'xxxwwwwwwxxx',
  'xxxwxwwxwxxx',
  'gxxxxxxxxxxg',
];
const SIDE = pg(
  [72, 0],
  [72, -150],
  [47, -158],
  [47, -180],
  [93, -216],
  [107, -376],
  [80, -386],
  [80, -448],
  [156, -476],
  [156, -32],
);
export const arcade = {
  id: 'arcade',
  s: 0.97,
  h: 476,
  pieces: [
    [
      0,
      () =>
        vol(SIDE, {
          c: '#6f49d6',
          sh: '#5233a6',
          s: [-6, -6],
          inner:
            fill('M60,-20L170,-150V-96L90,20Z', '#ffd23e') +
            fill('M60,-74L170,-204V-172L60,-42Z', '#ff5fa2') +
            fill('M60,-114L170,-244V-226L60,-96Z', '#5de8e0') +
            fill('M128,-330l7,17l18,1l-14,12l5,18l-16,-10l-15,11l4,-18l-14,-11l18,-2z', '#ffffff'),
        }) +
        vol(pg([-128, 0], [72, 0], [72, -150], [-128, -150]), {
          ...PU,
          s: [-4, -10],
          inner:
            fill('M-140,-30H80V-14H-140Z', '#5233a6') +
            line(
              [0, 1, 2, 3, 4].map(i => `M${40},${-128 + i * 9}h20`).join('') +
                [0, 1, 2, 3, 4].map(i => `M${-116},${-128 + i * 9}h20`).join(''),
              4,
              '#5233a6',
            ),
        }) +
        vol(pg([-153, -158], [47, -158], [72, -150], [-128, -150]), { c: '#3a2380', w: L2 }) +
        vol(rr(-78, -130, 100, 92, 8), {
          ...DK,
          s: [-4, -7],
          w: L2 + 1,
          inner:
            fill(rr(-68, -122, 36, 48, 5), '#1f2540') +
            fill(rr(-24, -122, 36, 48, 5), '#1f2540') +
            fill(rr(-60, -114, 20, 26, 3), '#ff8a3c') +
            fill(rr(-16, -114, 20, 26, 3), '#ff8a3c') +
            line('M-50,-108V-94M-6,-108V-94', 4, '#ffe9a6') +
            line('M-52,-56H-4', 7, '#1f2540'),
        }),
    ],
    [
      1,
      () =>
        /* 屏幕斜面 */
        vol(pg([-107, -216], [93, -216], [107, -376], [-93, -376]), { c: '#2c1a66', w: L1 }) +
        vol(pg([-92, -226], [78, -226], [91, -362], [-79, -362]), {
          c: grad(
            [
              [0, '#101a4a'],
              [1, '#2a3f9a'],
            ],
            [0, -362, 0, -226],
          ),
          w: L2 + 1,
          inner:
            [
              [-70, -346],
              [-52, -320],
              [-66, -292],
              [-40, -350],
              [64, -344],
              [-78, -262],
            ]
              .map(([x, y], i) => fill(`M${x},${y}h5v5h-5z`, i % 2 ? '#ffd23e' : '#ffffff'))
              .join('') +
            fill('M-100,-246H100V-220H-100Z', '#2fbf8f') +
            fill('M-96,-246h16v-10h16v10h30v-8h14v8h20v-14h16v14z', '#5df0c0') +
            fill(pg([-80, -366], [-46, -366], [-78, -220], [-112, -220]), '#ffffff', 'opacity=".16"'),
        }) +
        vol(pg([-93, -376], [107, -376], [80, -386], [-120, -386]), { c: '#3a2380', w: L2 }) +
        /* 灯箱 */
        vol(pg([-120, -448], [80, -448], [156, -476], [-44, -476]), { c: '#b79cff', hi: '#e8dcff', l: [0, 4] }) +
        vol(pg([-120, -386], [80, -386], [80, -448], [-120, -448]), {
          c: '#ffcf3f',
          sh: '#e09b1a',
          hi: '#fff0b0',
          s: [-4, -7],
          inner:
            fill(rr(-104, -438, 168, 42, 6), '#ff4d67') +
            text(-20, -405, 33, '#ffffff', 'PLAY', 800, 'middle', 'letter-spacing="3"'),
        }) +
        Array.from({ length: 9 }, (_, i) => [-110 + i * 22.5, -443])
          .concat(Array.from({ length: 9 }, (_, i) => [-110 + i * 22.5, -391]))
          .map(([x, y], i) => fill(circ(x, y, 3.2), i % 2 ? '#ffffff' : '#fff6c9'))
          .join(''),
    ],
    [
      2,
      () =>
        /* 操作台 */
        vol(pg([-153, -180], [47, -180], [93, -216], [-107, -216]), { ...DK, hi: '#8390b2', l: [0, 4], s: [0, -3] }) +
        vol(pg([-153, -158], [47, -158], [47, -180], [-153, -180]), {
          c: '#ffcf3f',
          sh: '#e09b1a',
          s: [0, -6],
          w: L1,
        }) +
        fill(circ(-94, -194, 16, 6), '#1f2540') +
        rod('M-94,-196L-100,-228', 12, '#c9d2e4', '#fff', L2) +
        vol(circ(-101, -238, 16), { c: '#ff4d67', sh: '#c22a48', hi: '#ffc0c8', l: [3, 4], s: [-3, -4], w: L2 + 1 }) +
        [
          [-46, -190, '#ff5fa2', '#c93466'],
          [-18, -190, '#ffd23e', '#d79d28'],
          [-34, -206, '#5df0c0', '#2fae88'],
          [-6, -206, '#5aa8ff', '#2c62bd'],
        ]
          .map(
            ([x, y, c, s]) =>
              vol(`M${x - 10},${y - 4}V${y}A10,5 0 0 0 ${x + 10},${y}V${y - 4}Z`, { c: s, w: L2 }) +
              vol(circ(x, y - 4, 10, 5), { c, w: L3 }),
          )
          .join('') +
        /* 怪物：立体像素 */
        cast('M20,-216L108,-216L98,-330L40,-300Z', 0.35) +
        g(
          T(96, -352, 6),
          (() => {
            const u = 14.2,
              a = PX(MON, ['x', 'o', 'w', 'g'], u);
            return (
              ext(a, 14, 8, '#1f9a73') +
              line(a, L1 * 1.7) +
              fill(a, '#5df0b4') +
              `<g ${clip(a)}>` +
              fill(PX(MON, ['x'], u), '#5df0b4') +
              line(
                Array.from({ length: 13 }, (_, i) => `M${(i - 6) * u},0V${11 * u}M${-6 * u},${i * u}H${6 * u}`).join(
                  '',
                ),
                1.8,
                '#46d69c',
              ) +
              fill('M-90,0H-74V150H-90ZM-60,-2H60V5H-60Z', '#c9ffe6', 'opacity=".8"') +
              fill('M56,40H90V150H56ZM-90,128H90V150H-90Z', '#2fc08c') +
              '</g>' +
              fill(PX(MON, ['o'], u), INK) +
              fill('M-42.600,57h6v7h-6zM28.400,57h6v7h-6z', '#ffffff') +
              fill(PX(MON, ['w'], u), '#ffffff') +
              line(
                'M-14.2,99.400V113.600M0,99.400V127.800M14.2,99.400V113.600M-28.4,99.4V127.8M28.4,99.4V127.8M-42.6,113.6H42.6',
                1.8,
                '#a9b5cb',
              )
            );
          })(),
        ) +
        [
          [28, -216],
          [150, -206],
        ]
          .map(
            ([x, y]) =>
              ext(`M${x - 22},${y - 16}h44v24h-10v8h-8v-8h-7v8h-8v-8h-7v8h-4z`, 5, 5, '#1f9a73', L2 + 1) +
              vol(`M${x - 22},${y - 16}h44v24h-10v8h-8v-8h-7v8h-8v-8h-7v8h-4z`, {
                c: '#5df0b4',
                sh: '#2fc08c',
                hi: '#d8ffec',
                s: [-3, -5],
                w: L2 + 1,
              }),
          )
          .join('') +
        line('M186,-376L206,-390M200,-336H224M188,-300L208,-288', 5, '#ffffff'),
    ],
  ],
};
