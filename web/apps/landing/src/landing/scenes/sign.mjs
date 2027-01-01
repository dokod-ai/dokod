/* 页尾的大字标：四个 Agent 收工了，坐的坐、站的站，都在字上。
   第一次看见时从上面掉到各自的位置；平时只有呼吸和晃腿，鼠标碰到谁谁就跳一下。
   能抓起来扔：落地会弹，互相会撞，停稳了自己跳回字上。
   看不见、暂停、减少动态效果时都不动，四个就待在字上 */
import { Clock, ease, el } from '../art/engine.mjs';
import { Agent } from '../art/agents.mjs';

/* 字标每一画的位置，单位是 logo 自己的坐标：左边 10，顶 10，底 82 */
const S = 1280 / 331.5,
  X = v => (v - 10) * S,
  Y = v => (v - 10) * S;
const ASC = Y(10),
  LOW = Y(30);
/* 谁、在哪、朝哪边、怎么待着。sit = 坐着晃腿，up = 站着 */
const CREW = [
  ['claude', X(42), LOW, 1, 'sit'],
  ['codex', X(141.7), ASC, 1, 'up'],
  ['anti', X(220), LOW, -1, 'sit'],
  ['grok', X(303.2), ASC, -1, 'up'],
];
const FLOOR = Y(82),
  GRAV = 2600,
  D2R = Math.PI / 180;
/* 身子中心离脚底多高、坐着时脚底比字低多少，都按 Agent 自己的尺寸 */
const MID = 150,
  SIT = 46;

export class Sign {
  constructor(host, logo, { narrow = false } = {}) {
    const k = narrow ? 0.86 : 0.62,
      top = narrow ? 330 : 214;
    Object.assign(this, { host, c: new Clock(), on: false, grab: null, at: null, fell: false });
    host.innerHTML = `<svg viewBox="0 ${-top} 1280 ${top + Y(82) + 2}"><g transform="translate(${-10 * S} ${-10 * S}) scale(${S})">${logo}</g></svg>`;
    const svg = host.firstElementChild,
      front = el(svg);
    /* x y 是身子中心，a 是转了几度；home 是字上的位置。free = 被抓起来或扔出去了，归物理管 */
    this.T = CREW.map(([id, x, y, face, how], i) => {
      const a = new Agent(this.c, id, 'sign-' + id, { face }),
        g = el(front),
        t = { a: 0, g, bot: a, k, how, s: 236 * k, home: [x, how === 'sit' ? y + SIT * k : y], vx: 0, vy: 0, w: 0, i, free: false };
      Object.assign(a, { k, x, y: t.home[1], every: 1 / 24 });
      a.set(how === 'sit' ? 'perch' : 'rest', 0.001);
      g.appendChild(a.g);
      g.setAttribute('class', 'tile');
      g.addEventListener('pointerenter', () => this.on && this.hop(t));
      g.addEventListener('pointerdown', e => {
        if (!this.on) return;
        e.preventDefault();
        this.down = [t, e.clientX, e.clientY];
        this.at = this.pt(e);
      });
      return t;
    });
    this.events = new AbortController();
    const { signal } = this.events;
    addEventListener('pointermove', e => {
      if (!this.down) return;
      this.at = this.pt(e);
      const [t, x, y] = this.down;
      if (!this.grab && Math.hypot(e.clientX - x, e.clientY - y) > 6) this.lift(t);
    }, { signal });
    const drop = e => {
      /* 只点一下，没拖：跳一下 */
      if (this.down && !this.grab && e.type === 'pointerup') this.hop(this.down[0]);
      this.down = this.grab = null;
    };
    addEventListener('pointerup', drop, { signal });
    addEventListener('pointercancel', drop, { signal });
    this.svg = svg;
    this.c.step(0.01);
    this.draw(true);
  }
  dispose() {
    this.events.abort();
  }
  hop(t) {
    const a = t.bot;
    if (!t.free && !a.at) a.jump(a.x, a.y, { h: 46, d: 0.36 });
  }
  /* 离开字标，交给物理 */
  loose(t) {
    if (t.free) return;
    const a = t.bot;
    if (a.at) {
      a.at.dead = true;
      a.at = null;
    }
    Object.assign(t, { free: true, x: a.x, y: a.y - MID * t.k, vx: 0, vy: 0, w: 0, a: 0, still: 0 });
    a.set('cheer', 0.12, ease.back);
  }
  lift(t) {
    this.loose(t);
    this.grab = t;
  }
  /* 停稳了：跳回字上自己的位置 */
  back(t) {
    const a = t.bot,
      [x, y] = t.home;
    Object.assign(t, { free: false, a: 0 });
    a.x = t.x;
    a.y = t.y + MID * t.k;
    a.set('rest', 0.1);
    a.jump(x, y, { h: 150, d: 0.5, end: () => t.how === 'sit' && a.set('perch', 0.2) });
  }
  /* 屏幕上的点换成画里的坐标 */
  pt(e) {
    const m = this.svg.getScreenCTM();
    return m ? [(e.clientX - m.e) / m.a, (e.clientY - m.f) / m.d] : [0, 0];
  }
  /* 第一次看见页尾：四个挨个从上面掉到字上 */
  rain() {
    this.fell = true;
    for (const t of this.T) {
      const a = t.bot,
        y = t.home[1],
        y0 = -420;
      a.y = y0;
      a.at = this.c.tween(0.42, k => (a.y = y0 + (y - y0) * k), {
        ease: ease.in2,
        delay: 0.1 + t.i * 0.14,
        end: () => {
          a.at = null;
          a.squash(0.7, 0.44);
        },
      });
    }
  }
  /* 按圆来撞；贴地时脚朝下就站在脚上，横过来就躺在身子上 */
  physics(dt) {
    const T = this.T,
      G = this.grab;
    for (const t of T) {
      if (!t.free) {
        t.x = t.bot.x;
        t.y = t.bot.y - MID * t.k;
        continue;
      }
      if (t === G) {
        const [px, py] = this.at;
        t.vx = (px - t.x) * 16;
        t.vy = (py - t.y) * 16;
        t.w *= 0.9;
      } else t.vy += GRAV * dt;
      t.x += t.vx * dt;
      t.y += t.vy * dt;
      t.a += t.w * dt;
      const r = t.s / 2,
        rf = (108 + (MID - 108) * Math.max(0, Math.cos(t.a * D2R))) * t.k;
      let down = false;
      if (t.y + rf > FLOOR) {
        t.y = FLOOR - rf;
        if (t.vy > 0) t.vy = t.vy > 140 ? -t.vy * 0.4 : 0;
        t.vx *= 1 - 3 * dt;
        t.w += ((t.vx / r / D2R) * 0.6 - t.w) * Math.min(1, 10 * dt);
        down = true;
      }
      if (t.x < r) {
        t.x = r;
        t.vx = Math.abs(t.vx) * 0.5;
      } else if (t.x > 1280 - r) {
        t.x = 1280 - r;
        t.vx = -Math.abs(t.vx) * 0.5;
      }
      /* 快停下的时候站直，站稳一会儿就回去 */
      if (down && t !== G && Math.abs(t.vx) < 40 && Math.abs(t.vy) < 60) {
        const flat = Math.round(t.a / 360) * 360;
        t.w = 0;
        t.a += (flat - t.a) * Math.min(1, 14 * dt);
        t.vx *= 1 - 8 * dt;
        if (Math.abs(flat - t.a) < 1 && (t.still += dt) > 0.35) this.back(t);
      } else t.still = 0;
    }
    for (let i = 0; i < T.length; i++)
      for (let j = i + 1; j < T.length; j++) {
        const p = T[i],
          q = T[j];
        if (!p.free && !q.free) continue;
        const dx = q.x - p.x,
          dy = q.y - p.y,
          d = Math.hypot(dx, dy) || 1,
          need = (p.s + q.s) * 0.5;
        if (d >= need) continue;
        /* 待在字上的不会被撞下来，只是跳一下 */
        const nx = dx / d,
          ny = dy / d,
          kp = p === G || !p.free ? 0 : q === G || !q.free ? 1 : 0.5,
          kq = q === G || !q.free ? 0 : 1 - kp,
          o = need - d;
        if (!p.free) this.hop(p);
        if (!q.free) this.hop(q);
        p.x -= nx * o * kp;
        p.y -= ny * o * kp;
        q.x += nx * o * kq;
        q.y += ny * o * kq;
        const rv = ((q.free ? q.vx : 0) - (p.free ? p.vx : 0)) * nx + ((q.free ? q.vy : 0) - (p.free ? p.vy : 0)) * ny;
        if (rv < 0) {
          const jn = -1.5 * rv;
          p.vx -= nx * jn * kp;
          p.vy -= ny * jn * kp;
          q.vx += nx * jn * kq;
          q.vy += ny * jn * kq;
          p.w -= rv * 0.2 * kp;
          q.w += rv * 0.2 * kq;
        }
      }
  }
  draw(force) {
    for (const t of this.T) {
      const a = t.bot;
      if (t.free) {
        a.x = t.x;
        a.y = t.y + MID * t.k;
      }
      const turn = t.free ? `rotate(${t.a.toFixed(1)} ${t.x.toFixed(1)} ${t.y.toFixed(1)})` : '';
      if (turn !== t.turn) t.g.setAttribute('transform', (t.turn = turn));
      // 只有坐稳时降频，起跳或被抓起时立即恢复。
      const every = t.free || a.at || !this.fell ? 1 / 24 : 1 / 10;
      if (a.every !== every) {
        a.every = every;
        a.due = 0;
      }
      a.render(force);
    }
  }
  frame(dt) {
    const d = this.c.step(dt);
    if (!this.fell) this.rain();
    if (this.T.some(t => t.free)) {
      const n = d > 0.02 ? 3 : 2,
        h = Math.min(d, 0.05) / n;
      for (let i = 0; i < n; i++) this.physics(h);
    }
    this.draw();
  }
}
