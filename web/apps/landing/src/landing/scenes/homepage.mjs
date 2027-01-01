/* 新首页设计稿：第一个板块三拍用的都是这一张网页，外面套一个浏览器窗口。
   整张只画一次，之后只改几个零件的 transform / opacity / display，不重建 */
import { K, INK, U, lights, win, cursor, T, line, fill, g, rr, circ } from './kit.mjs';
import { clip } from '../art/lib.mjs';
import { ease, tf, show } from '../art/engine.mjs';
/* 网页按 500 宽画，再缩到窗口里 */
const PW = 500,
  SCROLL = 128,
  CTA = [24, 176, 138, 46],
  LOGIN = [398, 11, 78, 34],
  SWITCH = [318, 12, 62, 32],
  mid = ([x, y, w, h]) => [x + w / 2, y + h / 2],
  bar = (x, y, w, h, c) => fill(rr(x, y, w, h, h / 2), c);
export const sizeOf = w => [w, Math.round(w / 1.305)];
const LIGHT = { page: '#fff', ink: INK, sub: '#b4bfd3', card: '#eef1f7', edge: INK, sky: '#ffe9c2', far: '#8fdcb0', near: '#3fae6b', wall: '#fff', pane: '#aebacd' },
  DARK = { page: '#141a40', ink: '#fff', sub: '#7f8cc0', card: '#26306a', edge: '#0a0d24', sky: '#2a2f7a', far: '#2d6f78', near: '#1c4a5c', wall: '#c9d3f2', pane: '#ffcf3f' };
/* 右边那张插画：山坡上一座小房子，白天是太阳，夜里是月亮、星星和亮着的窗 */
const picture = (c, night) => {
  const d = rr(256, 66, 220, 160, 18);
  return (
    `<g ${clip(d)}>` +
    fill(d, c.sky) +
    (night
      ? fill(circ(306, 108, 21), '#ffe9a8') +
        fill(circ(315, 101, 18), c.sky) +
        [[356, 90], [440, 88], [404, 104], [284, 146]].map(([x, y], i) => fill(circ(x, y, i % 2 ? 3 : 4), '#fff')).join('')
      : fill(circ(306, 108, 21), '#ffb52e')) +
    fill('M240,196Q300,140 372,182T500,166V240H240Z', c.far) +
    fill('M240,214Q330,176 400,196T500,200V240H240Z', c.near) +
    '</g>' +
    fill('M380,146H440V200H380Z', c.wall) +
    line('M380,146V200H440V146', 6, c.edge) +
    fill('M368,150L410,114L452,150Z', '#ee5f50') +
    line('M368,150L410,114L452,150Z', 6, c.edge) +
    fill(rr(400, 164, 20, 20, 3), c.pane) +
    line(rr(400, 164, 20, 20, 3), 5, c.edge) +
    line(d, 6, c.edge)
  );
};
const CARDS = ['#ee5f50', '#ffc83d', '#2fc47f'];
const cards = c =>
  CARDS.map((q, i) => {
    const x = 24 + i * 156,
      d = rr(x, 246, 140, 60, 14);
    return fill(d, c.card) + line(d, 5, c.edge) + fill(circ(x + 30, 276, 14), q) + bar(x + 54, 262, 66, 10, c.ink) + bar(x + 54, 281, 48, 9, c.sub);
  }).join('');
/* 主按钮：橙底上盖一层蓝，蓝从左往右推过去 */
const button = blue => {
  const [x, y, w, h] = CTA,
    d = rr(x, y, w, h, 15);
  return (
    `<g ${clip(d)}>` +
    fill(d, '#ff9a3d') +
    fill(rr(x, y, w, 9, 0), '#ffd09a') +
    `<g data-h="blue" transform="${T(x, 0, 0, blue ? 1 : 0, 1)}">` +
    fill(rr(0, y, w, h, 0), U.blue) +
    fill(rr(0, y, w, 9, 0), U.hi) +
    '</g></g>' +
    line(d, 6) +
    bar(x + 24, y + 18, 50, 11, '#fff') +
    line(`M${x + 90},${y + 23.5}h22m-10,-10l10,10l-10,10`, 6, '#fff')
  );
};
const toggle = night => {
  const [x, y, w, h] = SWITCH,
    kx = night ? x + w - 16 : x + 16,
    ky = y + 16;
  return (
    fill(rr(x, y, w, h, 16), night ? U.blue : '#dfe4ee') +
    line(rr(x, y, w, h, 16), 5, night ? '#0a0d24' : INK) +
    fill(circ(kx, ky, 10), night ? '#fff' : '#ffb52e') +
    (night ? fill(circ(kx + 5, ky - 3, 8), U.blue) : '')
  );
};
const part = (n, s) => `<g data-h="${n}">${s}</g>`;
/* 一页：导航、标题、按钮、插画、三张卡片，往下滚还有一段 */
const page = (c, { night = false, sw = false, blue = false } = {}) =>
  fill(rr(0, -4, PW, 480, 0), c.page) +
  part(
    'nav',
    fill(rr(24, 16, 24, 24, 8), '#ee5f50') +
      bar(58, 22, 58, 12, c.ink) +
      [150, 200, 250].map(x => bar(x, 23, 36, 9, c.sub)).join('') +
      (sw ? toggle(night) : '') +
      line(rr(...LOGIN, 12), 5, c.ink) +
      bar(LOGIN[0] + 20, 23, 38, 10, c.ink),
  ) +
  part('head', bar(24, 76, 200, 24, c.ink) + bar(24, 110, 146, 24, c.ink) + bar(24, 148, 178, 10, c.sub)) +
  part('cta', button(blue)) +
  part('pic', picture(c, night)) +
  part('cards', cards(c)) +
  fill(rr(24, 340, 452, 96, 18), night ? '#26306a' : '#dfe8ff') +
  bar(52, 362, 180, 16, c.ink) +
  bar(52, 390, 240, 10, c.sub) +
  bar(52, 408, 200, 10, c.sub) +
  fill(circ(420, 388, 26), '#ffc83d') +
  line(circ(420, 388, 26), 5, c.edge);
/* 还没画的地方：虚线框占位 */
const HOLES = { nav: [20, 10, 460, 36], head: [20, 70, 212, 92], cta: CTA, pic: [256, 66, 220, 160], cards: [24, 246, 452, 60] };
const holes = () =>
  Object.entries(HOLES)
    .map(([n, a]) => part('hole-' + n, line(rr(...a, 14), 5, '#aebad2', 'stroke-dasharray="14 13"')))
    .join('');
/* 登录小窗：点登录弹出来，登上了打勾 */
const popup = () =>
  part(
    'login',
    fill(rr(-104, -76, 208, 152, 20), '#fff') +
      line(rr(-104, -76, 208, 152, 20), 7) +
      [-52, -10].map(y => fill(rr(-80, y, 160, 30, 9), '#e6ebf4') + bar(-66, y + 10, 80, 10, '#8d98ad')).join('') +
      fill(rr(-80, 32, 160, 28, 9), '#ff9a3d') +
      line(rr(-80, 32, 160, 28, 9), 5),
  ) + part('pass', fill(circ(0, 0, 44), INK) + fill(circ(0, 0, 36), '#2fc47f') + line('M-17,1L-5,13L19,-13', 11, '#fff'));
const MIDS = { nav: [250, 28], head: [128, 116], cta: mid(CTA), pic: [366, 146], cards: [250, 276] };
/* 画成到第几步，多出哪几块 */
const STEPS = [[], ['nav', 'head'], ['pic', 'cta'], ['cards']];
/* 在物件 p 里画一张 w 宽的首页，原点在正中（corner 时在左上角）。
   blue 按钮一开始就是蓝的；sw 带深浅色开关；night 一开始就是深色；use 有鼠标和登录小窗 */
export const homepage = (p, w, { corner = false, blue = false, sw = false, night = false, use = false } = {}) => {
  const [W, H] = sizeOf(w),
    B = Math.max(38, W * 0.09),
    k = W / PW,
    c = p.S.c,
    own = p.id + 'wipe';
  p.draw(() =>
    g(
      corner ? T(0, 0) : T(-W / 2, -H / 2),
      win(0, 0, W, H, {
        r: 14,
        bar: B,
        drop: 0,
        rim: 0,
        body: '#fff',
        title: lights(B * 0.63, B * 0.53, B * 0.21, B * 0.63) + fill(rr(B * 2.5, B * 0.24, W - B * 2.9, B * 0.54, B * 0.27), '#eef1f7'),
        inner: g(
          T(0, B + K / 2, 0, k),
          /* 往下滚的时候别盖住窗口的标题栏 */
          `<g ${use ? clip(rr(0, 0, PW, 400, 0)) : ''}>${part('scroll', page(night ? DARK : LIGHT, { night, sw, blue }) + holes())}</g>` +
            (sw && !night
              ? `<defs><clipPath id="${own}"><circle data-h="wipe" cx="${mid(SWITCH)[0]}" cy="${mid(SWITCH)[1]}" r="0"/></clipPath></defs>` +
                `<g data-h="dark" clip-path="url(#${own})">${page(DARK, { night: true, sw, blue })}</g>`
              : '') +
            (use ? popup() : '') +
            (use || (sw && !night) ? part('mouse', cursor(0, 0, 0.6)) : ''),
        ),
      }),
    ),
  );
  const q = n => p.i.querySelector(`[data-h="${n}"]`),
    H_ = Object.fromEntries(['nav', 'head', 'cta', 'pic', 'cards', 'scroll', 'blue', 'dark', 'wipe', 'login', 'pass', 'mouse'].map(n => [n, q(n)])),
    hole = Object.fromEntries(Object.keys(HOLES).map(n => [n, q('hole-' + n)])),
    /* 绕着自己的中心放大缩小 */
    zoom = (e, [x, y], s) => tf(e, `translate(${x} ${y}) scale(${Math.max(0.001, s).toFixed(3)}) translate(${-x} ${-y})`),
    grow = (e, at, d = 0.32, delay = 0) => {
      show(e, true);
      zoom(e, at, 0.4);
      c.tween(d, s => zoom(e, at, 0.4 + 0.6 * s), { ease: ease.spring, delay });
    },
    press = () => c.tween(0.24, s => zoom(H_.cta, MIDS.cta, 0.86 + 0.14 * s), { ease: ease.spring });
  const o = {
    k,
    /* 按钮在物件坐标里的位置 */
    cta: [MIDS.cta[0] * k - (corner ? 0 : W / 2), MIDS.cta[1] * k + B + K / 2 - (corner ? 0 : H / 2)],
    ctaW: CTA[2] * k,
    /* 画到第 n 步 */
    stage(n) {
      if (n === o.n) return;
      const was = o.n ?? 9;
      o.n = n;
      STEPS.forEach((l, i) =>
        l.forEach((m, j) => {
          show(hole[m], i > n);
          if (i <= n && i > was) grow(H_[m], MIDS[m], 0.34, j * 0.1);
          else if (i > n) show(H_[m], false);
          else zoom(H_[m], MIDS[m], 1);
        }),
      );
    },
    /* 蓝色推到几成 */
    blue(v) {
      tf(H_.blue, T(CTA[0], 0, 0, v, 1));
    },
    press,
    /* 深色从开关那里铺开 */
    dark(on, d = 0.42) {
      const r = v => {
        H_.wipe.setAttribute('r', v.toFixed(0));
        show(H_.dark, v > 0);
      };
      if (!d) return r(on ? 620 : 0);
      c.tween(d, s => r(620 * (on ? s : 1 - s)), { ease: ease.io });
    },
    mouse(x, y, s = 1) {
      tf(H_.mouse, T(x, y, 0, s));
    },
    /* 真的去用一遍：v 从 0 到 1。点主按钮、往下滚、滚回来、点登录、登上了 */
    use(v) {
      const at = (a, b) => ease.io(Math.min(1, Math.max(0, (v - a) / (b - a)))),
        A = [440, 300],
        [bx, by] = mid(CTA),
        [lx, ly] = mid(LOGIN),
        a = at(0.02, 0.16),
        b = at(0.52, 0.66),
        tap = (m, n = 0.03) => (Math.abs(v - m) < n ? 0.82 : 1);
      o.mouse(A[0] + (bx - A[0]) * a + (lx - bx) * b, A[1] + (by - A[1]) * a + (ly - by) * b, tap(0.18) * tap(0.68));
      zoom(H_.cta, MIDS.cta, tap(0.18) < 1 ? 0.9 : 1);
      tf(H_.scroll, T(0, -SCROLL * (at(0.24, 0.34) - at(0.42, 0.52))));
      const l = ease.out3(Math.min(1, Math.max(0, (v - 0.7) / 0.05))),
        g_ = ease.back(Math.min(1, Math.max(0, (v - 0.86) / 0.06)));
      show(H_.login, l > 0);
      show(H_.pass, g_ > 0);
      if (l) tf(H_.login, T(250, 156, 0, l));
      if (g_) tf(H_.pass, T(346, 88, 0, g_));
    },
    /* 去拨一下深浅色开关 */
    flip(on, d = 0.3) {
      const [x, y] = mid(SWITCH);
      if (on) c.tween(d, s => o.mouse(430 + (x - 430) * s, 290 + (y - 290) * s), { ease: ease.io });
      c.at(on ? d : 0, () => {
        c.tween(0.2, s => o.mouse(x, y, 0.78 + 0.22 * s), { ease: ease.out3 });
        o.dark(on);
      });
    },
  };
  o.stage(3);
  if (use) o.use(0);
  if (sw && !night) {
    o.dark(false, 0);
    o.mouse(430, 290);
  }
  return o;
};
