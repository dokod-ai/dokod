/* 「你只管交代」那台戏的底子，画线和写字的小工具几屏共用：和「一扇横窗」同一种线、同一块浅蓝 */
import { Live, attr, ease, el, tf, show } from './live.mjs';
import { T, line, fill, g, rr, circ, clip, INK } from '../art/lib.mjs';
import { W } from '../i18n/index.ts';
export { attr, ease, el, tf, show, T, line, fill, g, rr, circ, clip, INK };

export const C = {
  blue: '#2f6bff',
  green: '#16a765',
  purple: '#a24bf0',
  orange: '#ff9a3d',
  pink: '#f2679a',
  yellow: '#ffc83d',
  red: '#ee5f50',
  bar: '#e1e8f4',
  shade: '#c5d7fb',
};
export const word = (x, y, fs, col, s, { w = 700, a = 'start' } = {}) =>
  `<text x="${x.toFixed(1)}" y="${(y + fs * 0.35).toFixed(1)}" font-size="${fs.toFixed(1)}" font-weight="${w}" fill="${col}" text-anchor="${a}">${s}</text>`;
export const pill = (x, y, w, h, c) => fill(rr(x, y, w, h, h / 2), c);
/* dokod 的小标志 */
export const mark = (x, y, r = 14) => fill(circ(x, y, r), C.blue) + word(x - r * 0.6, y - 0.04 * r, r * 1.21, '#fff', 'd.', { w: 800 });

const words = o => (typeof o === 'string' ? o : typeof o === 'object' ? Object.values(o).map(words).join('') : '');

/* 画布比例同时写在 styles/work.css，改一处要改两处，否则搭台时页面会跳。
   poster 是还没开演、或者停着动画时露出来的那一刻 */
export const stage = (host, poster) => {
  const S = new Live(host, [0, 0, 1440, 480], { poster }),
    c = S.c;
  S.pre = poster;
  /* 叠在浅蓝的底上，不要白底、硬投影和色散 */
  S.page.remove();
  S.lay.removeAttribute('filter');
  S.root.parentNode.removeAttribute('filter');
  /* 窗口比画布宽时，两边继续画出去 */
  const edge = host.querySelector('clipPath rect');
  edge.setAttribute('x', -900);
  edge.setAttribute('width', 3240);

  const family = getComputedStyle(host).fontFamily,
    ruler = document.createElement('canvas').getContext('2d'),
    measure = (s, fs) => {
      ruler.font = `700 ${fs}px ${family}`;
      return ruler.measureText(s).width;
    },
    /* 放不下就等比缩小，返回字号 */
    fit = (s, fs, room) => Math.min(fs, (fs * room) / measure(s, fs)),
    /* 整张画缩小时，小字少缩一点 */
    size = n => Math.min(n * 1.25, Math.max(n, (n * 0.86) / S.k));

  /* 物件记得自己怎么画。窗口变了、粗体刚下载好，都按真宽重画一遍 */
  const made = [];
  const prop = (f, o, to = S.mid) => {
    const p = S.prop(null, o, to),
      draw = p.draw.bind(p);
    p.draw = how => {
      p.how = how;
      return draw(how);
    };
    if (f) p.draw(f);
    made.push(p);
    return p;
  };
  const redraw = () => {
    for (const p of made) if (p.how) p.draw(p.how);
  };
  const fitBox = S.fit.bind(S);
  S.fit = () => {
    fitBox();
    redraw();
  };
  document.fonts.load(`700 18px ${family}`, words(W)).then(redraw);

  /* 画面顶上的一句话。you：蓝底白字是你说的；白底带标志的是 dokod 回的 */
  const voice = prop(null, { x: 720, y: 32, off: true }, S.over);
  const say = (s, you) => {
    if (!s) return voice.hide();
    voice.draw(() => {
      const fs = size(18),
        h = fs * 2.34,
        lead = you ? 22 : h / 2 + 27,
        w = measure(s, fs) + lead + 24,
        d = rr(-w / 2, -h / 2, w, h, h / 2);
      return (
        fill(d, you ? C.blue : '#fff') +
        line(d, 4) +
        (you ? '' : mark(-w / 2 + h / 2 + 4, 0)) +
        word(-w / 2 + lead, 0, fs, you ? '#fff' : '#1c2a55', s)
      );
    });
    voice.pop(0.28, 0.86);
  };
  const gone = (p, d = 0.14) => p.vis !== false && p.to({ k: 0.01 }, d, { e: ease.in2, end: () => p.hide().set({ k: 1 }) });
  return { S, c, prop, measure, fit, say, gone };
};
