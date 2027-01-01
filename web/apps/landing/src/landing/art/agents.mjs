/* 四个 Agent：官方图标就是身子，外面接手脚。图标的图形、颜色和比例不动，朝左走也不镜像。
   每个零件只画一次，之后只改位置和角度，不重建节点 */
import { line, fill, circ, rr, g, T, scoped } from './lib.mjs';
import { ease, el, tf } from './engine.mjs';
import { TOOLS } from './tools.mjs';

const W = 9.5,
  /* 身子边长、脚底到身子底边 */
  B = 200,
  UP = 52,
  LIP = 13;
/* bg 图标自己的底色；lip 身子的厚度；arm 手脚；shoe 鞋 */
const LOOK = {
  claude: { bg: '#d97757', lip: '#a94f33', arm: '#e88f70', shoe: '#7c3521' },
  codex: { bg: '#fff', lip: '#b7c1d4', arm: '#eef1f7', shoe: '#3a3f4b' },
  anti: { bg: '#fff', lip: '#b7c1d4', arm: '#8db4ff', shoe: '#2f6bff' },
  grok: { bg: '#141413', lip: '#5b6272', arm: '#6d7588', shoe: '#e8ecf4' },
};
const tube = (d, c, w = 32) => line(d, w) + line(d, w - W * 2, c);
const leg = c =>
  tube('M0,-10V34', c.arm, 34) + fill('M-21,52V44Q-20,28 -2,28H8Q32,30 33,52Z', c.shoe) + line('M-21,52V44Q-20,28 -2,28H8Q32,30 33,52Z', W);
const arm = c => tube('M-14,-8Q26,-2 38,42', c.arm) + fill(circ(43, 58, 24), '#fff') + line(circ(43, 58, 24), W);
const body = (id, c) => {
  const x = -B / 2,
    y = -B,
    r = B * 0.235;
  return (
    fill(rr(x, y, B, B + LIP, r), c.lip) +
    line(rr(x, y, B, B + LIP, r), W) +
    `<g data-n="face">${fill(rr(x, y, B, B, r), c.bg)}<use href="#badge-${id}" transform="translate(0 ${-B / 2}) scale(${B / 100})"/>${line(rr(x, y, B, B, r), W)}</g>`
  );
};
/* 手里的东西，原点是握着的地方 */
const KIT = {
  pencil: () => g(T(44, 0, 0, 0.94), TOOLS.pencil()),
  laptop: () => g(T(-6, -4, 0, 0.86), TOOLS.laptop()),
  wrench: () => {
    const d = 'M-13,34V-44C-40,-58 -44,-92 -20,-110V-78L0,-66L20,-78V-110C44,-92 40,-58 13,-44V34Q0,50 -13,34Z';
    return fill(d, '#cdd4e1') + line('M5,28V-46', 6, '#fff') + line(d, W);
  },
  lens: () =>
    line('M0,34V-34', 24) +
    line('M0,34V-34', 24 - W * 2 + 4, '#f7a02a') +
    fill(circ(0, -78, 44), '#dcecff') +
    line('M-20,-84Q-14,-104 6,-104', 9, '#fff') +
    line(circ(0, -78, 44), 21) +
    line(circ(0, -78, 44), 6, '#ffcf3f'),
  list: () =>
    fill(rr(-42, -98, 84, 112, 12), '#fff') +
    [-66, -38, -10].map(y => line(`M-27,${y}l6,6l11,-13`, 6.5, '#1fa35f') + line(`M4,${y}H25`, 7, '#aeb9cf')).join('') +
    line(rr(-42, -98, 84, 112, 12), W) +
    fill(rr(-19, -110, 38, 22, 7), '#f7a02a') +
    line(rr(-19, -110, 38, 22, 7), 7.5),
};
/* 姿势：r 身子歪几度，y 身子离地多高，L R 两只胳膊抬几度，l q 两条腿，t 手里的东西朝哪 */
const P = (o = {}) => ({ r: 0, y: 0, L: 0, R: 0, l: 0, q: 0, t: 0, ...o });
const S = Math.sin;
export const POSE = {
  rest: P({ L: 4, R: 4 }),
  look: P({ r: 7, L: 14, R: 22 }),
  wait: P({ r: -3, L: 34, R: 10 }),
  work: P({ r: 5, L: 26, R: 74 }),
  hold: P({ L: 112, R: 112 }),
  give: P({ r: 12, y: 4, L: 40, R: 96 }),
  point: P({ r: -5, L: 14, R: 112 }),
  cheer: P({ L: 114, R: 114, y: 6, l: 8, q: -8 }),
  oops: P({ r: -10, L: 70, R: 70 }),
  sit: P({ r: -3, L: 24, R: 62, l: 24, q: -34 }),
  perch: P({ r: -2, L: 16, R: 16, l: 12, q: -12 }),
};
const LOOP = {
  /* 闲坐着晃腿 */
  perch: (p, t) => {
    p.l += S(t * 1.7) * 12;
    p.q += S(t * 1.7 + 2) * 12;
    p.r += S(t * 1.1) * 1.6;
  },
  rest: (p, t) => {
    p.y += S(t * 1.9) * 2.4;
    p.L += S(t * 1.9 - 0.6) * 3;
    p.R += S(t * 1.9 - 1) * 3;
  },
  /* 等着接手：身子左右晃，脚尖点地 */
  wait: (p, t) => {
    p.r += S(t * 1.5) * 4;
    p.q -= Math.max(0, S(t * 5)) * 16;
    p.R += S(t * 1.5) * 5;
  },
  work: (p, t) => {
    p.y += Math.abs(S(t * 5)) * 5;
    p.r += S(t * 5) * 1.6;
    p.R += S(t * 10) * 9;
    p.t += S(t * 10 + 0.8) * 9;
    p.L += S(t * 10 + 1.6) * 5;
  },
  sit: (p, t) => {
    p.l += S(t * 1.7) * 9;
    p.q += S(t * 1.7 + 2) * 9;
    p.R += S(t * 11) * 7;
    p.y += Math.abs(S(t * 5.5)) * 3;
  },
};
const KEYS = Object.keys(P());
const n1 = v => +v.toFixed(1);
export class Agent {
  constructor(clock, id, uid, { face = 1, tool = null } = {}) {
    const c = LOOK[id];
    Object.assign(this, { clock, id, face, x: 0, y: 0, k: 1, sx: 1, sy: 1, tall: UP + B + 14, ph: uid.length + id.length * 1.7, every: 1 / 40, due: 0 });
    this.g = el(null, '', 'agent');
    const part = f => el(this.in, scoped(uid + this.in.childNodes.length, f));
    this.in = el(this.g);
    this.lL = part(() => leg(c));
    this.lR = part(() => leg(c));
    this.up = el(this.in);
    const inside = (f, n) => el(this.up, scoped(uid + n, f));
    this.aL = inside(() => arm(c), 'a');
    this.aR = inside(() => arm(c), 'b');
    this.tl = el(this.aR);
    this.aR.insertBefore(this.tl, this.aR.children[2]);
    this.uid = uid;
    this.bd = inside(() => body(id, c), 'c');
    this.mark = this.bd.querySelector('[data-n]');
    if (tool) this.hold(tool);
    this.from = this.to = POSE.rest;
    this.p0 = 0;
    this.pd = 0.001;
    this.pe = ease.out3;
    this.loop = LOOP.rest;
  }
  /* 换一件手里的东西 */
  hold(tool) {
    if (this.tool === tool) return;
    this.tool = tool;
    this.tl.innerHTML = tool ? scoped(this.uid + 't', KIT[tool]) : '';
  }
  /* 挂在身上的标签：跟着身子走，字不镜像 */
  wear() {
    return el(this.mark, '');
  }
  now() {
    const k = this.pe(Math.min(1, (this.clock.t - this.p0) / this.pd)),
      o = {};
    for (const n of KEYS) o[n] = this.from[n] + (this.to[n] - this.from[n]) * k;
    return o;
  }
  /* 摆一个姿势，名字见 POSE；loop 不写就用同名的循环动作 */
  set(name, d = 0.2, e = ease.out3, loop = name) {
    this.from = this.now();
    this.to = POSE[name];
    this.p0 = this.clock.t;
    this.pd = d;
    this.pe = e;
    this.loop = LOOP[loop] || LOOP.rest;
  }
  squash(a = 0.78, d = 0.34) {
    if (this.sq) this.sq.dead = true;
    this.sq = this.clock.tween(
      d,
      k => {
        this.sy = a + (1 - a) * k;
        this.sx = 1 / Math.sqrt(this.sy);
      },
      { ease: ease.spring },
    );
  }
  /* 蹦一下，举手 */
  cheer(h = 60) {
    this.set('cheer', 0.12, ease.back);
    this.jump(this.x, this.y, { h, d: 0.34 });
  }
  /* 跳到别处 */
  jump(x, y, { h = 160, d = 0.42, k = this.k, end } = {}) {
    const x0 = this.x,
      y0 = this.at ? this.at.y : this.y,
      k0 = this.k;
    if (this.at) this.at.dead = true;
    if (x === x0 && this.at) y = y0;
    this.at = this.clock.tween(
      d,
      (_, r) => {
        this.x = x0 + (x - x0) * r;
        this.y = y0 + (y - y0) * r - S(r * Math.PI) * h;
        this.k = k0 + (k - k0) * r;
      },
      {
        ease: ease.lin,
        end: () => {
          this.at = null;
          this.squash(0.84);
          end && end();
        },
      },
    );
    this.at.y = y0;
  }
  update() {}
  render(force) {
    const t = this.clock.t;
    tf(
      this.g,
      `translate(${n1(this.x)} ${n1(this.y)}) scale(${(this.face * this.k * this.sx).toFixed(4)} ${(this.k * this.sy).toFixed(4)})`,
    );
    if (!force && t < this.due) return;
    this.due = t + this.every;
    const p = this.now();
    this.loop(p, t + this.ph);
    tf(this.lL, `translate(-46 ${-UP}) rotate(${n1(p.l)})`);
    tf(this.lR, `translate(40 ${-UP}) rotate(${n1(p.q)})`);
    tf(this.up, `translate(0 ${n1(-UP - LIP + 4 - p.y)}) rotate(${n1(p.r)})`);
    tf(this.aL, `translate(-94 -88) scale(-1 1) rotate(${n1(-p.L)})`);
    tf(this.aR, `translate(94 -88) rotate(${n1(-p.R)})`);
    tf(this.tl, `translate(43 58) rotate(${n1(p.t + p.R)})`);
    tf(this.mark, this.face < 0 ? 'scale(-1 1)' : 'scale(1 1)');
  }
}
