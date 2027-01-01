/* 一个 dokod 窗口：dokod app 的四块分头做，再合窗成同一个 app。
   三拍正好是下面三张卡，换拍的同时换卡，进度条走的就是这一拍的时长：
   1 一句话启动几个任务：左下搭任务进度，左上写代码，右上做和 doko 的对话，右下改登录按钮，四个一起动手。
   2 简单活：右下的 Grok 换个颜色就完工，说一句，扛起钳子歇着；另外三位接着做完，各打一个勾，再一起说也做完了。
   3 复杂改动，一件事接力：先写，写好了才审，审完了才实测，每完一步亮一块绿牌。右边那个只搭手拽一把，不打勾。
   手机上还是 work.mjs 那台戏 */
import { HOLD, Live, attr, ease, el, tf, show } from './live.mjs';
import { T, line, fill, g, rr, circ, clip, INK } from '../art/lib.mjs';
import { blackCat } from '../art/cats.mjs';
import { mark } from './stage.mjs';
import { W } from '../i18n/index.ts';

const BLUE = '#2f6bff',
  ORANGE = '#ff9a3d',
  GREEN = '#16a765',
  YELLOW = '#ffc83d',
  RED = '#ee5f50',
  /* 身上的线：按 Agent 自己的 200 见方算 */
  SW = 7;
/* 对话的底色 */
const SKY = '#dfe8ff';
const DAY = { ink: INK, sub: '#b4bfd3', card: '#f5f7fb' },
  NIGHT = { ink: '#fff', sub: '#7f8cc0', card: '#414c65' };

/* 两种排法，尺寸都是画布里的单位。窗里的 app 跟着换：宽的排三栏，窄的排两栏。
   画布比例同时写在 styles/work.css，改一处要改两处，否则搭台时页面会跳 */
const compact = matchMedia('(max-width: 1000px)');
const WIDE = {
  size: [1440, 480],
  win: [236, 118, 968, 318],
  floor: 446,
  /* 标题栏里那句话：中心、能用多宽 */
  says: [704, 470],
  links: 330,
  head: [[56, 284, 27], [95, 206, 27]],
  sub: [[136, 248], [155, 190]],
  btn: [66, 205],
  chat: [344, 46, 252, 182],
  cards: { x: 628, w: 260, y: [46, 110, 174] },
  sides: [158, 1290],
  /* 审的坐在标题左边，实测的坐在标题右边、右上角那个按钮上头，手从标题两头伸下来 */
  top: { x: [396, 1128], y: 152, k: 0.5, sit: true },
};
const COMPACT = {
  size: [880, 580],
  win: [172, 138, 536, 398],
  floor: 546,
  says: [482, 410],
  head: [[56, 196, 25], [92, 150, 25], [128, 172, 25]],
  sub: [[176, 186], [195, 140], [214, 164]],
  btn: [66, 285],
  chat: [226, 46, 250, 130],
  cards: { x: 226, w: 250, y: [190, 254] },
  sides: [100, 780],
  top: { x: [212, 652], y: 137, k: 0.46, sit: false },
};
const CARD = 54;

const pill = (x, y, w, h, c) => fill(rr(x, y, w, h, h / 2), c);
const button = c =>
  fill(rr(-66, -23, 132, 46, 15), c) +
  line(rr(-66, -23, 132, 46, 15), 4) +
  pill(-42, -5, 48, 10, '#fff') +
  line('M20,0h22m-9,-9l9,9l-9,9', 5, '#fff');
const row = (w, c, p, bg = p.card) =>
  fill(rr(-w / 2, -CARD / 2, w, CARD, 14), bg) +
  line(rr(-w / 2, -CARD / 2, w, CARD, 14), 4) +
  fill(circ(-w / 2 + 29, 0, 13), c) +
  pill(-w / 2 + 54, -12, 116, 10, p.ink) +
  pill(-w / 2 + 54, 5, 150, 9, p.sub);
/* 对话里的两句，你一句、它一句：各自的中心（从对话左上角算起）和画法，原点在自己中心 */
const linesOf = ([, , w, h]) => {
  const k = h / 182,
    room = w - 16 - 136 * k,
    mine = room * 0.72,
    bubble = (bw, bh, c) => fill(rr(-bw / 2, -bh / 2, bw, bh, 13 * k), c) + line(rr(-bw / 2, -bh / 2, bw, bh, 13 * k), 3.4);
  return [
    [w - 16 - mine / 2, 38 * k, () => bubble(mine, 36 * k, BLUE) + pill(14 * k - mine / 2, -5 * k, mine - 28 * k, 9 * k, '#fff')],
    [
      w - 16 - room / 2,
      105 * k,
      () => bubble(room, 62 * k, '#fff') + pill(14 * k - room / 2, -15 * k, room - 28 * k, 9 * k, INK) + pill(14 * k - room / 2, 5 * k, room * 0.5, 9 * k, DAY.sub),
    ],
  ];
};
/* 和 doko 的对话，它坐在左下角。bare 是先不画那两句 */
const chat = (x, y, box, night, bare) => {
  const [, , w, h] = box,
    d = rr(x, y, w, h, 18),
    k = h / 182;
  return (
    fill(d, night ? '#2a2f7a' : SKY) +
    g(T(x + 82 * k, y + h - 16 * k, 0, 0.58 * k), blackCat()) +
    (bare ? '' : linesOf(box).map(([dx, dy, f]) => g(T(x + dx, y + dy), f())).join('')) +
    line(d, 4)
  );
};
/* app 右上角那个按钮，实测时点的就是它 */
const nav = c => line(rr(-43, -17, 86, 34, 12), 4, c) + pill(-19, -5, 38, 10, c);
const navAt = ({ win: [X, Y, w], links }) => [X + w - (links ? 40 : 30) - 43, Y + 84];
/* 合窗后 app 的页眉和对话 */
const page = (L, night, bare) => {
  const p = night ? NIGHT : DAY,
    [X, Y] = L.win,
    x = X + (L.links ? 40 : 30),
    y = Y + 72;
  return (
    mark(x + 11, y + 11, 12) +
    pill(x + 32, y + 6, 56, 11, p.ink) +
    (L.links ? [0, 1, 2].map(i => pill(x + L.links + i * 58, y + 7, 40, 9, p.sub)).join('') : '') +
    chat(x + L.chat[0], y + L.chat[1], L.chat, night, bare)
  );
};

/* 标题和正文那几条：[往下多少, 多长, 多粗, 是不是标题] */
const barsOf = L => [...L.head.map(b => [...b, true]), ...L.sub.map(([dy, l]) => [dy, l, 11, false])];
const dot = (L, i) => [RED, YELLOW, '#2fc47f'][i + 3 - L.cards.y.length];
/* 一件事做完打一个勾 */
const TICK = fill(circ(0, 0, 15), GREEN) + line(circ(0, 0, 15), 3.5) + line('M-6.4,0.6l4.6,4.6l8.2,-9.2', 4, '#fff');

/* 一个 Agent：零件只画一次，动的时候只改每一节的位置和角度。原点在两脚之间的地面 */
const LOOK = {
  claude: { bg: '#d97757', lip: '#a94f33', arm: '#e88f70', shoe: '#7c3521' },
  codex: { bg: '#fff', lip: '#b7c1d4', arm: '#eef1f7', shoe: '#3a3f4b' },
  anti: { bg: '#fff', lip: '#b7c1d4', arm: '#8db4ff', shoe: '#2f6bff' },
  grok: { bg: '#141413', lip: '#5b6272', arm: '#6d7588', shoe: '#e8ecf4' },
};
const LENS =
  line('M0,34V-34', 24) +
  line('M0,34V-34', 14, '#f7a02a') +
  fill(circ(0, -78, 44), '#dcecff') +
  line('M-20,-84Q-14,-104 6,-104', 9, '#fff') +
  line(circ(0, -78, 44), 21) +
  line(circ(0, -78, 44), 6, '#ffcf3f');
/* 钳子的半边：左边的把手连着右边的钳口，另外半边照着翻过来。张合绕着 PIN 转 */
const PIN = -40,
  GRIP = 92,
  half = side =>
    `<g><g transform="scale(${side} 1)">` +
    line(`M-17,44Q-25,2 0,${PIN}`, 25) +
    line(`M-17,44Q-25,2 0,${PIN}`, 13, '#ffcf3f') +
    fill('M-10,-34Q26,-46 25,-72Q22,-96 3,-106V-82Q9,-70 -4,-58Z', '#d5deec') +
    line('M-10,-34Q26,-46 25,-72Q22,-96 3,-106V-82Q9,-70 -4,-58Z', SW) +
    '</g></g>',
  PLIERS = half(-1) + half(1) + `<g>${fill(circ(0, PIN, 9), '#f7a02a') + line(circ(0, PIN, 9), 6)}</g>`;
/* r 身子歪多少，y 踮多高，L、R 两只手抬多高，l、q 两条腿，t 手里的东西歪多少，z 拿到多近（越近越大），
   s 往前那只手多伸出去多长，b 伸出去的胳膊往哪边弯 */
const REST = { r: 0, y: 0, L: 6, R: 6, l: 0, q: 0, t: 0, z: 1, s: 0, b: 24 },
  /* 手在胳膊里的位置，离肩膀多远 */
  PALM = [43, 58],
  SPAN = Math.hypot(...PALM),
  SIT = { ...REST, r: -3, L: 18, R: 10, l: 24, q: -24 };
const turn = ([x, y], deg) => {
  const a = (deg * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
};
export class Buddy {
  constructor(S, layer, id, o) {
    Object.assign(this, { S, face: 1, k: 0.55, up: 0, sq: 1, home: REST, beat: 0, calm: 0, idle: 0 }, o);
    const c = LOOK[id],
      tube = (d, w) => line(d, w) + line(d, w - SW * 2, c.arm),
      shoe = 'M-21,52V44Q-20,28 -2,28H8Q32,30 33,52Z',
      leg = tube('M0,-10V34', 34) + fill(shoe, c.shoe) + line(shoe, SW),
      arm = tube('M-14,-8Q26,-2 38,42', 32),
      hand = fill(circ(43, 58, 24), '#fff') + line(circ(43, 58, 24), SW);
    this.e = el(layer);
    this.legs = [el(this.e, leg), el(this.e, leg)];
    this.body = el(this.e);
    this.arms = [el(this.body, arm + hand), el(this.body, arm)];
    this.sleeve = [...this.arms[1].children];
    this.tool = el(this.arms[1], this.kit ?? (id === 'codex' ? LENS : ''));
    this.palm = el(this.arms[1], hand);
    el(
      this.body,
      fill(rr(-100, -200, 200, 213, 47), c.lip) +
        line(rr(-100, -200, 200, 213, 47), SW) +
        `<g transform="scale(${this.face} 1)">${fill(rr(-100, -200, 200, 200, 47), c.bg)}<use href="#badge-${id}" transform="translate(0 -100) scale(2)"/>${line(rr(-100, -200, 200, 200, 47), SW)}</g>`,
    );
    this.p = { ...this.home };
    S.A.push(this);
  }
  /* 换个姿势，没写到的回到平时的样子 */
  pose(o = {}, d = 0.32, e = ease.back) {
    if (this.tw) this.tw.dead = true;
    const from = { ...this.p },
      to = { ...this.home, ...o };
    this.tw = this.S.c.tween(
      d,
      k => {
        for (const n in to) this.p[n] = from[n] + (to[n] - from[n]) * k;
      },
      { ease: e },
    );
  }
  hop(h = 16, d = 0.34) {
    this.S.c.tween(d, (_, q) => (this.up = Math.sin(q * Math.PI) * h), { ease: ease.lin, end: () => this.squash() });
  }
  squash(a = 0.88, d = 0.4) {
    this.S.c.tween(d, k => (this.sq = a + (1 - a) * k), { ease: ease.spring });
  }
  cheer(t = this.p.t) {
    this.pose({ L: 114, R: 114, l: this.home.l || 8, q: this.home.q || -8, t }, 0.24);
    this.hop();
    this.S.c.at(0.8, () => this.pose());
  }
  /* 眼下的姿势。停着没事干时，身子轻轻起伏、手里的东西小幅晃，隔几秒往前探一下；快慢跟着 beat 错开 */
  now() {
    const { p, idle, beat } = this;
    if (idle < 0.01) return p;
    const t = this.S.c.t,
      w = t * (1.9 + ((beat * 0.7) % 0.6)) + beat * 2,
      slow = Math.sin(w * 0.6 + 1),
      peek = Math.max(0, Math.sin(t * 0.8 + beat * 3)) ** 3;
    return {
      ...p,
      y: p.y + idle * (2.5 + 2.5 * Math.sin(w)),
      r: p.r + idle * (1.5 * slow + 2.2 * peek),
      L: p.L + idle * 4 * slow,
      R: p.R + idle * 4 * Math.sin(w + 2),
      t: p.t + idle * 5 * slow,
    };
  }
  /* 往前那只手在画布里的位置 */
  hand() {
    const p = this.now(),
      far = 1 + (p.s ?? 0) / SPAN,
      [ax, ay] = turn([PALM[0] * far, PALM[1] * far], -p.R),
      [x, y] = turn([94 + ax, ay - 88], p.r);
    return [this.x + x * this.k * this.face, this.y - this.up + (y - 61 - p.y) * this.k * this.sq];
  }
  /* 手里的东西离手 d 远的那一点在画布里的位置 */
  tip(d) {
    const [x, y] = this.hand(),
      p = this.now(),
      a = ((p.t + p.r) * Math.PI) / 180,
      l = d * this.k * (this.p.z ?? 1);
    return [x + Math.sin(a) * l * this.face, y - Math.cos(a) * l * this.sq];
  }
  /* 要让那一点落在 (x, y)，手抬多高、东西歪多少。o 是身子的姿势，at 是到时候站在哪 */
  aim([x, y], d, o = {}, at = {}) {
    const now = { p: this.p, x: this.x, y: this.y, up: this.up, sq: this.sq, idle: this.idle },
      pose = { ...REST, ...o };
    Object.assign(this, { p: pose, up: 0, sq: 1, idle: 0 }, at);
    let best = Infinity;
    for (let R = 0; R <= 130; R++) {
      pose.R = R;
      const [hx, hy] = this.hand(),
        off = Math.abs(Math.hypot(x - hx, y - hy) - d * this.k * pose.z);
      if (off < best - 0.4) {
        best = off;
        Object.assign(o, { R, t: (Math.atan2((x - hx) * this.face, hy - y) * 180) / Math.PI - pose.r });
      }
    }
    Object.assign(this, now);
    return o;
  }
  /* 伸长胳膊，把手放到 (x, y)。o 是身子的姿势 */
  stretch([x, y], o) {
    const p = { ...REST, ...o },
      [hx, hy] = turn([((x - this.x) / this.k) * this.face, (y - this.y) / this.k + 61 + p.y], -p.r),
      dx = hx - 94,
      dy = hy + 88,
      deg = (Math.atan2(PALM[1], PALM[0]) - Math.atan2(dy, dx)) * (180 / Math.PI);
    return { ...o, R: deg, s: Math.hypot(dx, dy) - SPAN };
  }
  /* 姿势一会儿没变，才慢慢开始待机；一动手马上收住。still 的一直不动 */
  update(d) {
    if (this.still) return;
    const { p } = this,
      sum = p.r + p.y * 3 + p.L * 5 + p.R * 7 + p.t * 11 + (p.s ?? 0) * 13;
    this.calm = sum === this.sum ? this.calm + d : 0;
    this.sum = sum;
    const on = this.calm > 0.25;
    this.idle += (on - this.idle) * Math.min(1, d * (on ? 4 : 16));
  }
  render() {
    const { k, sq } = this,
      p = this.now(),
      t = this.S.c.t + this.beat,
      /* 闲着也有一点动静：坐着的晃腿，站着的轻轻起伏；still 的不动 */
      swing = this.home.l ? Math.sin(t * 2.4) * 7 : 0,
      lift = this.home.l || this.still ? 0 : 1.5 + Math.sin(t * 2.8) * 1.5;
    tf(this.e, T(this.x, this.y - this.up, 0, (k * this.face) / Math.sqrt(sq), k * sq));
    tf(this.legs[0], T(-46, -52, p.l + swing));
    tf(this.legs[1], T(40, -52, p.q + swing));
    tf(this.body, T(0, -61 - p.y - lift, p.r));
    tf(this.arms[0], `translate(-94 -88) scale(-1 1) rotate(${(-p.L).toFixed(2)})`);
    tf(this.arms[1], `translate(94 -88) rotate(${(-p.R).toFixed(2)})`);
    /* 胳膊伸长了就重画一根，粗细不变 */
    const s = p.s ?? 0,
      far = 1 + s / SPAN,
      [px, py] = [PALM[0] * far, PALM[1] * far],
      [ex, ey] = [px - 5 / far, py - 16 / far],
      b = p.b ?? 24,
      d = s ? `M-14,-8Q${((ex - 14) / 2 + 0.8 * b).toFixed(1)},${((ey - 8) / 2 - 0.6 * b).toFixed(1)} ${ex.toFixed(1)},${ey.toFixed(1)}` : 'M-14,-8Q26,-2 38,42';
    for (const e of this.sleeve) attr(e, 'd', d);
    tf(this.palm, T(px - PALM[0], py - PALM[1]));
    tf(this.tool, T(px, py, p.t + p.R, p.z ?? 1));
  }
}

/* 前两拍各多长。第一拍四个一起开工；第二拍 EASY 里 Grok 先完工、说完收起气泡，另外三位也做完了，
   再停 ALL 秒看「都做完了」和三位说的那句 */
const OPEN = 1.5,
  EASY = 2.66,
  ALL = 1.6,
  /* 静止画面：Grok 说完工的那一刻，在第二拍的第几秒 */
  SAID = 0.85;
export function oneWindow(host) {
  const L = compact.matches ? COMPACT : WIDE,
    [VW, VH] = L.size,
    [X, Y, w, h] = L.win,
    x0 = X + (L.links ? 40 : 30),
    y0 = Y + 72;
  /* 借用四个板块共用的钟、物件和火花。这一屏叠在浅蓝的底上，不要白底、硬投影和色散 */
  const S = new Live(host, [0, 0, VW, VH], { poster: OPEN + SAID }),
    c = S.c;
  S.pre = 0.3;
  S.through = true;
  S.page.remove();
  S.lay.removeAttribute('filter');
  S.root.parentNode.removeAttribute('filter');
  /* 窗口变窄、变宽到另一种排法时，main.mjs 会重搭 */
  S.stale = () => (compact.matches ? COMPACT : WIDE) !== L;

  /* ---- 窗 ---- */
  const frame = rr(X, Y, w, h, 26);
  S.put(
    () =>
      `<ellipse cx="${VW / 2}" cy="${L.floor - 2}" rx="${w * 0.58}" ry="13" fill="#b9cdf6" opacity=".55"/>` +
      fill(frame, '#fff') +
      `<g ${clip(frame)}>${fill(rr(X, Y, w, 46, 0), '#e1e8f4')}</g>` +
      line(`M${X},${Y + 46}H${X + w}`, 3.5) +
      ['#ff5b56', YELLOW, '#3fd07a'].map((v, i) => fill(circ(X + 30 + i * 24, Y + 23.5, 8), v) + line(circ(X + 30 + i * 24, Y + 23.5, 8), 3)).join(''),
  );
  const bars = barsOf(L),
    at = { btn: [x0 + L.btn[0], y0 + L.btn[1]], cards: L.cards.y.map(dy => [x0 + L.cards.x + L.cards.w / 2, y0 + dy + CARD / 2]), nav: navAt(L) },
    inside = el(S.mid);
  S.put(() => page(L, false) +
    at.cards.map((p, i) => g(T(...p), row(L.cards.w, dot(L, i), DAY))).join('') +
    g(T(...at.nav), nav(DAY.ink)), inside);
  /* 标题和正文先是短短一截，写的人一条条拉出来 */
  const STUB = 0.3,
    text = bars.map(([dy, l, h, big]) => S.prop(() => pill(0, 0, l, h, big ? DAY.ink : DAY.sub), { x: x0, y: y0 + dy, sx: STUB }, inside));
  const btn = S.prop(() => button(BLUE), { x: at.btn[0], y: at.btn[1] }, inside);
  /* 深色那张盖在上面，靠一块会伸缩的裁切从左推到右 */
  const cut = S.id();
  el(S.mid, `<clipPath id="${cut}"><rect y="${Y}" height="${h}" width="0"/></clipPath>`);
  const veil = S.mid.lastChild.querySelector('rect'),
    dark = el(S.mid);
  dark.setAttribute('clip-path', `url(#${cut})`);
  S.put(() => fill(rr(X, Y + 47, w, h - 47, [0, 0, 26, 26]), '#232938') + page(L, true, true) + bars.map(([dy, l, h, big]) => pill(x0, y0 + dy, l, h, big ? NIGHT.ink : NIGHT.sub)).join(''), dark);
  const lamp = S.prop(() => button(ORANGE), { x: at.btn[0], y: at.btn[1] }, dark),
    moon = S.prop(() => nav(NIGHT.ink), { x: at.nav[0], y: at.nav[1] }, dark),
    nightCards = at.cards.map(([x, y], i) => S.prop(() => row(L.cards.w, dot(L, i), NIGHT), { x, y }, dark)),
    [ask, reply] = linesOf(L.chat).map(([dx, dy, f]) => S.prop(f, { x: x0 + L.chat[0] + dx, y: y0 + L.chat[1] + dy }, dark));
  const cover = k => {
    attr(veil, 'x', X);
    attr(veil, 'width', (w * k).toFixed(1));
    show(dark, k > 0);
  };
  cover(0);
  const grid = el(S.mid);
  S.put(() => line(frame, 4.5), S.mid);

  /* ---- 四个 Agent，和他们手里的东西 ---- */
  const seat = { y: L.top.y, k: L.top.k, home: L.top.sit ? SIT : REST },
    claude = new Buddy(S, S.mid, 'claude', { x: L.sides[0], y: L.floor, kit: PLIERS, home: { ...REST, R: 16, t: 6, z: 1.15 } }),
    grok = new Buddy(S, S.mid, 'grok', { x: L.sides[1], y: L.floor, face: -1, beat: 1.3 }),
    codex = new Buddy(S, S.mid, 'codex', { x: L.top.x[0], beat: 0.6, kit: '', ...seat }),
    anti = new Buddy(S, S.mid, 'anti', { x: L.top.x[1], beat: 2, ...seat }),
    all = [claude, codex, anti, grok];
  const ARROW = 'M0,0L0,44L11.5,33L20,52L30,47.5L22,29L38,28Z',
    mouse = S.prop(() => g('scale(1.05)', fill(ARROW, '#fff'), line(ARROW, 5.5)), { off: true }, S.over);
  S.mid.insertBefore(mouse.e, anti.e);
  S.hooks.push(() => {
    if (!mouse.vis) return;
    const [x, y] = anti.hand();
    mouse.set({ x: x - 25, y: y - 46 });
  });
  /* 钳子随手腕动，换工具时只缩放手里的物件。 */
  const lensTool = el(codex.tool, LENS);
  const pliers = all.map(a => a === claude ? a.tool : el(a.tool, PLIERS));
  const grips = pliers.map(tool => {
    let angle = 3;
    return (to, d = 0.1) => {
      const from = angle;
      c.tween(d, k => {
        angle = from + (to - from) * k;
        tf(tool.children[0], `rotate(${-angle} 0 ${PIN})`);
        tf(tool.children[1], `rotate(${angle} 0 ${PIN})`);
      }, { ease: ease.io });
    };
  });
  const [bite] = grips;
  /* 镜片里：同一个 app，照着镜片正中放大 */
  const ZOOM = 1.55,
    lens = S.id(),
    glass = el(S.mid);
  el(S.mid, `<clipPath id="${lens}"><circle/></clipPath>`);
  const rim = S.mid.lastChild.querySelector('circle'),
    seen = el(glass);
  glass.setAttribute('clip-path', `url(#${lens})`);
  S.put(() =>
    fill(rr(X, Y + 46, w, h - 46, 0), '#232938') + page(L, true) +
    bars.map(([dy, l, h, big]) => pill(x0, y0 + dy, l, h, big ? NIGHT.ink : NIGHT.sub)).join('') +
    at.cards.map((p, i) => g(T(...p), row(L.cards.w, dot(L, i), NIGHT))).join('') +
    g(T(...at.btn), button(ORANGE)) + g(T(...at.nav), nav(NIGHT.ink)), seen);
  const shine = el(glass, line('M-20,-6Q-14,-26 6,-26', 6, '#fff'));
  let looking = false;
  const look = on => {
    looking = on;
    show(glass, on);
  };
  look(false);
  S.hooks.push(() => {
    if (!looking) return;
    const [x, y] = codex.tip(78),
      k = codex.k * codex.p.z;
    attr(rim, 'cx', x.toFixed(1));
    attr(rim, 'cy', y.toFixed(1));
    attr(rim, 'r', (34 * k).toFixed(1));
    tf(seen, T(x * (1 - ZOOM), y * (1 - ZOOM), 0, ZOOM));
    tf(shine, T(x, y, 0, k));
  });
  /* 歇着的时候，放大镜和鼠标都举在窗沿上面，不压标题栏 */
  const LOOKING = { R: 62, t: 38 },
    POINTING = { R: 66 };
  const outfit = split => {
    codex.home = { ...seat.home, ...(split ? { R: 62, t: 44 } : LOOKING) };
    anti.home = { ...seat.home, ...(split ? { R: 66, t: 44 } : POINTING) };
    grok.home = split ? claude.home : REST;
    for (const a of [codex, anti, grok]) a.pose();
    mouse.show();
    c.tween(0.36, k => {
      const q = split ? k : 1 - k,
        scale = Math.max(0, 2 * q - 1),
        other = Math.max(0, 1 - 2 * q);
      for (const tool of pliers.slice(1)) tf(tool, `scale(${scale})`);
      tf(lensTool, `scale(${other})`);
      mouse.set({ k: other });
    }, { ease: ease.io, end: () => { if (split) mouse.hide(); } });
  };

  /* ---- 字 ---- */
  const family = getComputedStyle(host).fontFamily,
    ruler = document.createElement('canvas').getContext('2d'),
    measure = (s, fs) => {
      ruler.font = `700 ${fs}px ${family}`;
      return ruler.measureText(s).width;
    },
    word = (x, y, fs, col, s, w = 700) => `<text x="${x.toFixed(1)}" y="${(y + fs * 0.35).toFixed(1)}" font-size="${fs.toFixed(1)}" font-weight="${w}" fill="${col}">${s}</text>`,
    /* 整张画缩小时，字少缩一点 */
    size = n => Math.min(n * 1.25, Math.max(n, (n * 0.86) / S.k));
  let said = '';
  const title = S.prop(null, { x: L.says[0], y: Y + 23.5 }, S.mid);
  const drawTitle = () => {
    const room = L.says[1] - 36,
      full = measure(said, size(18)),
      fs = size(18) * Math.min(1, room / full),
      len = Math.min(full, room) + 36,
      x = -len / 2;
    title.draw(() => fill(circ(x + 14, 0, 14), BLUE) + word(x + 5.6, -0.6, 17, '#fff', 'd.', 800) + word(x + 36, 0, fs, '#1c2a55', said));
  };
  const say = s => {
    said = s;
    drawTitle();
    title.pop(0.3, 0.88);
  };
  /* 小牌子：side 是从哪边铺开，-1 往左，0 居中，1 往右 */
  const sign = (s, [bg, col], x, y, side, tick) => {
    const p = S.prop(null, { x, y, off: true }, S.mid);
    p.write = () => {
      const fs = size(17),
        lead = tick ? 33 : 17,
        len = measure(s, fs) + lead + 16,
        /* 居中的那种：往左让开窗，又不出画布 */
        l = side < 0 ? -len : side > 0 ? 0 : Math.max(8 - x, Math.min(-len / 2, X - 8 - x - len));
      p.draw(
        () =>
          fill(rr(l, -fs, len, fs * 2, fs), bg) +
          (tick ? line(`M${l + 14.5},0l4.1,4.1l7.4,-8.2`, 3, col) : '') +
          word(l + lead, 0, fs, col, s),
      );
    };
    p.write();
    return p;
  };
  /* 说话的气泡，尾巴尖在 (x, y)，待在 l0 和 r0 之间。beside 是待在这人左边、尾巴朝右 */
  const balloon = (lines, x, y, l0, r0, beside) => {
    const p = S.prop(null, { x, y, off: true }, S.mid);
    p.write = () => {
      const widest = fs => Math.max(...lines.map(s => measure(s, fs))),
        fs = size(25) * Math.min(1, (r0 - l0 - 32) / widest(size(25))),
        len = widest(fs) + 32,
        high = fs * 1.25 * lines.length + 20,
        foot = beside ? 18 : -16,
        top = foot - high,
        l = beside ? r0 - x - len : Math.max(l0, Math.min(x - len / 2, r0 - len)) - x,
        box = rr(l, top, len, high, 16),
        [tail, seal] = beside
          ? [`M${r0 - x - 2},-12L0,0L${r0 - x - 2},6`, 'h-3V-12Z']
          : ['M-9,-18L0,0L11,-18', 'V-20H-9Z'];
      p.draw(
        () =>
          fill(box, '#fff') + line(box, 4) + fill(tail + seal, '#fff') + line(tail, 4) +
          lines.map((s, i) => word(l + (len - measure(s, fs)) / 2, top + 10 + fs * (0.625 + i * 1.25), fs, INK, s)).join(''),
      );
    };
    p.write();
    return p;
  };
  /* Grok 说的那句待在窗和画布右边之间，尾巴尖对着它的头顶 */
  const bubble = balloon(W.talk.easy, grok.x, L.floor - 150, X + w + 10, VW - 8);
  const crown = L.floor - 181,
    brow = L.top.y - 98,
    reach = L.top.k * 138,
    done = [
      sign(W.dk.s1[3], [GREEN, '#fff'], claude.x, crown, 0, true),
      sign(W.dk.s2[2], [GREEN, '#fff'], codex.x - reach, brow, -1, true),
      sign(W.dk.s3[1], [GREEN, '#fff'], anti.x - reach, brow, -1, true),
    ],
    /* 另外三位说的那句。左边那位的在头顶，窗沿上两位的在头的左边，不往上碰标题下面那行字 */
    cheek = L.top.k * 104,
    too = [
      balloon([W.talk.too], claude.x, L.floor - 150, 8, X - 10),
      ...[codex, anti].map(a => balloon([W.talk.too], a.x - cheek, brow - 8, a.x - codex.x + 8, a.x - cheek - 12, true)),
    ];
  const write = () => {
    if (said) drawTitle();
    for (const p of [...done, bubble, ...too]) p.write();
  };
  const fit = S.fit.bind(S);
  S.fit = () => {
    fit();
    write();
  };
  /* 这一屏的粗体可能还没下载，到了再按真宽摆一次 */
  document.fonts.load(`700 18px ${family}`, W.dk.split + W.dk.all + W.dk.big + W.talk.easy.join('') + W.talk.too).then(write);

  /* ---- 戏 ---- */
  const spark = (x, y, r, col) => S.fx.burst(x, y, { n: 8, r, c: col, w: 6 });
  /* 每组图形对应一次落钳，原点在小窗内容正中。 */
  const login = color => g(T(45, 0, 0, 1.15), button(color));
  const jobs = [
    [
      /* 任务列表：侧栏和上面的分段筛选器。 */
      fill(rr(-153, -39, 306, 78, 10), DAY.card) + line(rr(-153, -39, 306, 78, 10), 3) +
        fill(rr(-153, -39, 54, 78, [10, 0, 0, 10]), INK) +
        mark(-126, -23, 10) + pill(-142, -5, 30, 7, '#fff') + pill(-142, 12, 22, 7, DAY.sub) +
        pill(-87, -32, 66, 19, DAY.sub),
      '',
      [0, 1, 2].map(i => pill(14, -7 + i * 16, 100, 10, '#dbe2ee')).join(''),
      /* 一起做的几个人，和加任务的按钮 */
      ['#e88f70', '#8db4ff', YELLOW].map((c, i) => fill(circ(62 + i * 15, -23, 9), c) + line(circ(62 + i * 15, -23, 9), 3)).join(''),
      fill(rr(110, -33, 34, 20, 7), BLUE) + line(rr(110, -33, 34, 20, 7), 3) + line('M121,-23h12m-6,-6v12', 3, '#fff'),
    ],
    [
      line('M-111,-24l-30,24 30,24M-59,-24l30,24 -30,24M-75,-32l-20,64', 10, BLUE),
      pill(6, -31, 116, 12, INK) + pill(6, -5, 72, 10, DAY.sub),
      /* 接着一个词一个词往后写 */
      pill(128, -31, 22, 12, DAY.sub),
      pill(84, -5, 32, 10, BLUE),
      pill(122, -5, 28, 10, ORANGE),
      pill(6, 20, 62, 12, GREEN),
      pill(74, 20, 42, 12, GREEN),
      pill(122, 20, 28, 12, GREEN),
    ],
    [
      /* 和 doko 的对话：先摆好 doko，再是你的一句、它回的两行、你点个头。 */
      () => {
        const room = rr(-153, -39, 306, 78, 12);
        return `<g ${clip(room)}>` + fill(room, SKY) + g(T(-108, 34, 0, 0.35), blackCat()) + '</g>' + line(room, 3);
      },
      fill(rr(36, -32, 106, 25, 10), BLUE) + line(rr(36, -32, 106, 25, 10), 3) + pill(49, -23, 80, 7, '#fff'),
      fill(rr(-68, 0, 146, 32, 10), '#fff') + line(rr(-68, 0, 146, 32, 10), 3),
      pill(-55, 7, 116, 7, INK),
      pill(-55, 19, 70, 6, DAY.sub),
      fill(rr(92, 4, 50, 25, 10), BLUE) + line(rr(92, 4, 50, 25, 10), 3) + line('M109,16.5l5.5,5.5l10,-11', 4, '#fff'),
    ],
    [
      mark(-100, 0, 30) + line(circ(-100, 0, 30), 4) +
        fill(rr(-86, 11, 32, 23, 6), YELLOW) + line(rr(-86, 11, 32, 23, 6), 3.5) +
        line('M-79,11v-5a9,9 0 0 1 18,0v5', 4) + line('M-70,20v5', 4) + login(ORANGE),
      login(BLUE),
    ],
  ];
  const pw = w / 2 - 24, ph = (h - 46) / 2 - 16,
    scale = Math.min((pw - 26) / 320, (ph - 29) / 84),
    panes = jobs.map((job, i) => {
      const side = i < 2 ? -1 : 1, row = i === 1 || i === 2 ? -1 : 1,
        x = X + w / 2 + side * (pw / 2 + 7), y = Y + 46 + (h - 46) / 2 + row * (ph / 2 + 5),
        pane = el(grid), left = -pw / 2, top = -ph / 2,
        box = rr(left, top, pw, ph, 13);
      S.put(() => fill(box, '#fff') + fill(rr(left, top, pw, 21, [13,13,0,0]), DAY.card) +
        line(box, 3.5) + line(`M${left},${top + 21}h${pw}`, 2.5) +
        [RED, YELLOW, GREEN].map((color, j) => fill(circ(left + 15 + j * 13, top + 11, 4), color)).join(''), pane);
      const art = el(pane);
      tf(art, T(0, 10, 0, scale));
      const pieces = job.map(svg => S.prop(typeof svg === 'function' ? svg : () => svg, { off: true }, art)),
        tick = S.prop(() => TICK, { x: pw / 2 - 14, y: top + 11, off: true }, pane);
      return { pane, pieces, tick, x, y, side, row };
    });
  /* 三件任务各一条进度。切换筛选时往前走，走满的变绿、打勾。 */
  const [shell, list, track] = panes[0].pieces,
    selector = S.prop(() => pill(0, 0, 33, 19, BLUE), { x: -87, y: -32 }, shell.i),
    tasks = [0, 1, 2].map(i => {
      const y = -2 + i * 16,
        bar = c => S.prop(() => pill(0, -5, 100, 10, c), { x: 14, y }, track.i);
      S.put(() => fill(circ(-81, y, 5), [ORANGE, BLUE, YELLOW][i]) + pill(-69, y - 4, [66, 50, 58][i], 8, INK), list.i);
      return {
        bars: [bar(BLUE), bar(GREEN)],
        done: S.prop(() => g(T(0, 0, 0, 0.42), TICK), { x: 131, y }, track.i),
      };
    });
  const filter = k => {
    selector.set({ x: -87 + 33 * k });
    tasks.forEach(({ bars, done }, i) => {
      const amount = [0.7, 0.45, 0.2][i] + k * [0.3, 0.55, 0.4][i],
        full = amount > 0.99;
      bars.forEach((bar, j) => {
        bar.set({ sx: amount });
        show(bar.e, full === !!j);
      });
      show(done.e, full);
    });
  };
  /* 四格往中间靠拢，边框接上时淡出，重播沿原路展开。 */
  const layout = q => {
    const pageOpacity = Math.max(0, 1 - q * 1.8);
    attr(grid, 'opacity', Math.min(1, q * 1.2));
    attr(inside, 'opacity', pageOpacity);
    attr(dark, 'opacity', pageOpacity);
    for (const { pane, x, y, side, row } of panes)
      tf(pane, T(x - side * 7 * (1 - q), y - row * 5 * (1 - q), 0, 1 + 0.03 * (1 - q), 1 + 0.08 * (1 - q)));
  };
  /* 落钳时刻从这一拍开头算起，后面是钳口落点，相对各自小窗的内容中心。
     分两拍排：第一拍一起起手，第二拍从 Grok 换颜色开始，它先完工。点第一张卡多停几秒时，第二拍的活跟着往后等 */
  const filterTime = 0.36;
  const moves = [
    [
      // 搭框架、列任务。
      [[0.9, -136, 0], [1.38, -78, 14]],
      // 匀速逐行写。
      [[1.02, -26, -24], [1.36, 16, -5]],
      // 铺好对话，停一下看构图。
      [[0.92, 145, 0]],
      // 摆好登录按钮。
      [[1.36, 139, 0]],
    ],
    [
      // 接进度、摆头像和按钮，最后切换筛选，三条一起往前走。
      [[0.39, 55, 14], [0.9, 62, -23], [1.41, 112, -23], [1.92, -38, -22]],
      [[0.2, 132, -25], [0.54, 92, 0], [0.88, 128, 0], [1.22, 30, 26], [1.56, 88, 26], [1.9, 130, 26]],
      // 放你的一句，再是 doko 的那一格、两行字，最后你点个头。
      [[0.14, 110, -20], [0.57, 62, 14], [1, 40, 10], [1.43, 0, 22], [1.86, 110, 16]],
      // 快速换色：夹住登录按钮，轻轻拧一下。
      [[0.1, 112, 0]],
    ],
  ];
  /* 夹着的地方松一下再夹紧，等下一步时手上不停 */
  const held = [];
  const nip = i => {
    const { hand, wrist } = held[i];
    grips[i](12, 0.07);
    all[i].pose({ ...hand, t: wrist + 4 }, 0.1, ease.io);
    c.at(0.12, () => {
      grips[i](3, 0.07);
      all[i].pose({ ...hand, t: wrist - 6 }, 0.1, ease.io);
    });
  };
  /* 一次落钳：路上花 duration 秒，at 那一刻夹住，hit 是夹住时画面上的变化 */
  const strike = (i, at, hand, wrist, duration, hit) => {
    const a = all[i], pinch = grips[i], wag = 0.055;
    c.at(at - duration, () => {
      pinch(14, 0.05);
      a.pose({ ...hand, t: wrist }, duration, ease.io);
    });
    c.at(at, () => {
      // 落钳后短促回腕，再夹紧一次。内容仍按原时刻出现。
      held[i] = { hand, wrist };
      pinch(3, 0.05);
      a.pose({ ...hand, t: wrist - (a === grok ? 16 : 9) }, wag, ease.io);
      c.at(wag, () => {
        pinch(11, 0.05);
        a.pose({ ...hand, s: hand.s - 14, t: wrist + 3 }, wag, ease.io);
      });
      c.at(2 * wag, () => {
        pinch(3, 0.05);
        a.pose({ ...hand, t: wrist - 6 }, wag, ease.io);
      });
      hit();
    });
  };
  const build = ({ pieces, tick, x, y, row }, i, beat) => {
    const a = all[i], steps = moves[beat][i],
      made = beat ? moves[0][i].length : 0,
      pose = row < 0 ? { r: 4, y: -26, L: 32, b: -44, z: 1.35 } : { r: 7, L: 30, b: 24, z: 1.32 };
    steps.forEach(([at, dx, dy], n) => {
      const j = made + n,
        tilt = [83, 156, 220, 86][i] + dy * 0.45,
        rad = tilt * Math.PI / 180, length = GRIP * a.k * pose.z,
        hand = a.stretch([x + dx * scale - a.face * Math.sin(rad) * length, y + 10 + dy * scale + Math.cos(rad) * length], pose),
        duration = !j ? 0.13 : a === claude ? 0.17 : a === grok ? 0.08 : 0.12,
        wrist = tilt - pose.r;
      strike(i, at, hand, wrist, duration, () => {
        if (a === claude && beat && n === steps.length - 1) c.tween(filterTime, filter, { ease: ease.io });
        else if (a === grok && j) pieces[j].show().squash(0.82);
        else pieces[j].pop(0.24, 0.65);
      });
    });
    if (beat) c.at(steps.at(-1)[0] + (a === claude ? filterTime + 0.08 : 0.17), () => {
      a.pose({}, 0.16, ease.io);
      tick.set({ k: 1 }).pop(0.26, 1.6);
      if (a === grok) c.at(0.12, relax);
    });
  };
  /* 完工：蹦一下，钳子在手上转一圈，说一句，再往肩上一扛歪着歇 */
  const relax = () => {
    const spin = grok.home.t - 360;
    grok.hop(14, 0.3);
    grok.pose({ r: -4, L: 40, R: 52, t: spin }, 0.4, ease.io);
    c.at(0.12, () => bubble.pop(0.3, 0.3));
    c.at(0.42, () => {
      grok.p.t += 360;
      grok.pose({ r: -7, L: -26, R: 72, t: -44 }, 0.3);
    });
  };
  /* 钳子夹在按钮的左头 */
  const LEAN = { r: 9, L: 30, z: 1.4 },
    END = 56,
    clamp = (dy = 0) => claude.aim([at.btn[0] - END, at.btn[1] + dy], GRIP, { ...LEAN });
  /* 写字：第一行标题、剩下的标题、正文，一钳子拉出一组 */
  const HEADS = L.head.length,
    PULL = { r: 9, L: 30, b: 24, z: 1.4 },
    pull = (at, from, to) => {
      const [dy, l, h] = bars[from],
        tilt = 62,
        rad = (tilt * Math.PI) / 180,
        length = GRIP * claude.k * PULL.z,
        hand = claude.stretch([x0 + l * STUB - Math.sin(rad) * length, y0 + dy + h / 2 + Math.cos(rad) * length], PULL);
      strike(0, at, hand, tilt - PULL.r, 0.17, () => text.slice(from, to).forEach((p, i) => p.to({ sx: 1 }, 0.3, { delay: i * 0.08, e: ease.back })));
    };
  /* 夹着拧 n 下，夹住的那几样跟着一歪一歪 */
  const wring = (n, d, things) => {
    if (claude.tw) claude.tw.dead = true;
    const { t } = claude.p;
    claude.tw = c.tween(
      d,
      (_, q) => {
        const a = Math.sin(q * n * Math.PI * 2);
        claude.p.t = t + a * 9;
        for (const p of things) p.set({ r: a * 4 });
      },
      { ease: ease.lin },
    );
  };
  const release = () => {
    bite(15, 0.08);
    c.at(0.1, () => (claude.pose(), bite(3, 0.2)));
  };
  /* 猫下身子把放大镜伸进来，一处看完移到下一处，看过的地方闪一下 */
  const NEAR = { r: 6, y: -34, L: 34, l: 24, q: -24, z: 1.9, b: -70 },
    TILT = 112,
    EYE = {
      doko: [L.chat[0] + L.chat[3] * 0.58, L.chat[1] + L.chat[3] * 0.57],
      sub: [L.sub[0][1] - 40, L.sub[0][0] + 14],
      btn: [L.btn[0] + 36, L.btn[1]],
      ask: [ask.x - x0, ask.y - y0],
      ...Object.fromEntries(L.head.map(([dy, l, h], i) => ['head' + i, [l - 24, dy + h / 2]])),
    },
    /* 进出都先竖着过标题栏，不从那句话上扫过去 */
    dip = () => ({ ...codex.stretch([codex.x + 58, Y + 26], NEAR), t: 168, z: 1 }),
    peer = (name, d = 0.18) => {
      const a = (TILT * Math.PI) / 180,
        l = 78 * codex.k * NEAR.z,
        [x, y] = EYE[name];
      codex.pose({ ...codex.stretch([x0 + x - Math.sin(a) * l, y0 + y + Math.cos(a) * l], NEAR), t: TILT - NEAR.r }, d, ease.io);
    },
    /* tour 是一站一站：[第几秒到, 看哪] */
    inspect = (tour, out) => {
      const [first] = tour[0];
      c.at(first - 0.28, () => codex.pose(dip(), 0.12, ease.io));
      c.at(first - 0.08, () => look(true));
      tour.forEach(([t, name], i) => {
        c.at(t - 0.16, () => peer(name));
        c.at(i + 1 < tour.length ? tour[i + 1][0] - 0.12 : out, () => spark(x0 + EYE[name][0], y0 + EYE[name][1], 36, '#8fe3bd'));
      });
      c.at(out, () => {
        look(false);
        codex.pose(dip(), 0.14, ease.io);
      });
      c.at(out + 0.14, () => codex.pose({}, 0.2, ease.out3));
    };
  /* 猫下身子把鼠标伸进来，一处按完移到下一处。stops 是一站一站：[第几秒按, 按谁, 按在离它中心多远] */
  const DIP = { r: 4, y: -34, L: 34, l: 24, q: -24, b: 60 },
    test = (stops, end) => {
      const reach = ([, p, dx], up) => anti.stretch([p.x + dx + 25, p.y - 2 + 46 - up], DIP);
      stops.forEach((s, i) => {
        const [t, p, dx] = s;
        c.at(t - 0.22, () => anti.pose(reach(s, 10), 0.18, ease.io));
        c.at(t - 0.04, () => {
          anti.pose(reach(s, 0), 0.05, ease.lin);
          mouse.to({ k: 0.86 }, 0.05, { n: 'ck' });
          p.to({ k: 0.9 }, 0.05, { n: 'ck' });
        });
        c.at(t + 0.03, () => {
          mouse.to({ k: 1 }, 0.18, { n: 'ck', e: ease.spring });
          p.to({ k: 1 }, 0.3, { n: 'ck', e: ease.spring });
          spark(p.x + dx, p.y, 44, '#ffe27a');
        });
        c.at(t + 0.1, () => {
          if (i + 1 < stops.length) return;
          anti.pose({}, 0.24, ease.io);
          end && end();
        });
      });
    };
  /* 按在卡的右半边 */
  const TAP = L.cards.w / 2 - 74;
  /* 深色拧到这儿，右边那只手接过边，一直拽到头 */
  const MEET = 0.78,
    TOW = { r: 8, L: 30, b: 20 },
    seam = k => grok.stretch([X + w * k, y0 + (L.cards.y[0] + CARD + L.cards.y[1]) / 2], TOW),
    tow = d => {
      if (grok.tw) grok.tw.dead = true;
      grok.tw = c.tween(
        d,
        k => {
          const q = MEET + (1 - MEET) * k;
          cover(q);
          Object.assign(grok.p, seam(q));
        },
        {
          ease: ease.io,
          /* 只是搭把手：松开就退回去站着 */
          end: () => grok.pose({}, 0.3, ease.out3),
        },
      );
    };
  const away = p => p.vis && p.to({ k: 0.01 }, 0.16, { e: ease.in2, end: () => p.hide().set({ k: 1 }) });
  /* 另外三位一起说也做完了。Grok 已经在歇着了，不跟着蹦 */
  const wave = () =>
    [claude, codex, anti].forEach((a, i) =>
      c.at(i * 0.09, () => {
        a.cheer([38, 76, 76][i]);
        too[i].pop(0.3, 0.3);
      }),
    );

  /* 第三拍：先花 TURN 秒合窗，快合上时就伸手接力。写到 WROTE 秒开始拧按钮，REVIEW 起审，TEST 起实测，到 over 秒收尾 */
  const TURN = 0.4,
    WROTE = 1.2,
    REVIEW = WROTE + 1.42,
    tour = ['head0', 'head1', 'ask', 'doko', 'sub', 'btn'].map((name, i) => [REVIEW + i * 0.34, name]),
    seenAll = tour.at(-1)[0] + 0.24,
    TEST = seenAll + 0.42,
    /* 先点右上角和几张卡，再伸到对话那边 */
    taps = [moon, ...nightCards, reply, ask].map((p, i) => {
      const talk = p === reply || p === ask;
      return [TEST + i * 0.26 + (talk ? 0.12 : 0), p, talk ? 0 : i ? TAP : 20];
    }),
    over = taps.at(-1)[0] + 0.34;
  S.start(
    (function* () {
      for (let round = 1; ; round++) {
        /* —— 1 一句话启动几个任务 —— */
        S.cue(0, OPEN);
        say(W.dk.split);
        done.forEach(away);
        panes.forEach(({ pieces }) => pieces.forEach(p => p.hide()));
        outfit(true);
        if (round === 1) layout(1);
        else c.tween(0.46, layout, { ease: ease.io, end: () => cover(0) });
        filter(0);
        panes.forEach((p, i) => build(p, i, 0));
        yield OPEN - 0.02;
        S.fin = 0;
        yield 0.02;
        /* 点了这张卡就多停几秒，四个手上不停 */
        for (let left = S.rest(0); left > 0; left -= 0.5) {
          all.forEach((_, i) => c.at(0.05 + i * 0.1, () => nip(i)));
          yield Math.min(0.5, left);
        }

        /* —— 2 简单活 —— */
        S.cue(1, EASY + ALL);
        panes.forEach((p, i) => build(p, i, 1));
        yield SAID;
        S.fin = 1;
        /* 说过了就收起来，把话头让给另外三位 */
        yield EASY - 0.16 - SAID;
        away(bubble);
        yield 0.16;
        say(W.dk.all);
        wave();
        yield S.rest(ALL);

        /* —— 3 复杂改动 —— */
        S.cue(2, TURN + over + 0.9 + HOLD);
        too.forEach(away);
        panes.forEach(({ tick }, i) => c.at(i * 0.04, () => away(tick)));
        say(W.dk.big);
        for (const p of text) p.set({ sx: STUB });
        yield 0.04;
        outfit(false);
        c.tween(0.46, k => layout(1 - k), { ease: ease.io });
        yield TURN - 0.04;
        /* 写：先把几行字拉出来 */
        pull(0.2, 0, 1);
        pull(0.6, 1, HEADS);
        pull(1, HEADS, bars.length);
        c.at(WROTE, () => {
          bite(15);
          claude.pose(clamp(), 0.2, ease.io);
        });
        c.at(WROTE + 0.16, () => bite(3, 0.06));
        /* 再夹住按钮拧两下，每拧一下深色往右推一截；剩下那截右边的搭手拽到头 */
        c.at(WROTE + 0.22, () => {
          wring(2, 0.8, [btn, lamp]);
          c.tween(0.8, k => cover((MEET * (k < 0.5 ? ease.io(k * 2) : 1 + ease.io(k * 2 - 1))) / 2), { ease: ease.lin });
        });
        c.at(WROTE + 0.78, () => grok.pose(seam(MEET), 0.24, ease.out3));
        c.at(WROTE + 1.02, () => {
          tow(0.32);
          release();
        });
        const pass = (i, who) => {
          done[i].pop(0.34, 0.4);
          who.cheer(who === claude ? 38 : undefined);
        };
        c.at(WROTE + 1.14, () => pass(0, claude));
        /* 审 */
        inspect(tour, seenAll);
        c.at(seenAll + 0.22, () => pass(1, codex));
        /* 实测 */
        test(taps);
        c.at(over, () => pass(2, anti));
        yield over + 0.9;
        S.fin = 2;
        yield* S.hold();
      }
    })(),
  );
  return S;
}
