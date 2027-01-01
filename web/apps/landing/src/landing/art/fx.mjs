/* 内容板块的特效。粒子全部走同一只钟，能定格 */
import { INK } from './lib.mjs';
const TAU = Math.PI * 2;
let sd = 77;
export const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
const rr = (a, b) => a + (b - a) * rnd();
const HOT = ['#fff7c2', '#ffe25a', '#ffc02e', '#ff8f1f', '#ee5f50'];
const STAR = [
  [0, -22],
  [6.5, -8],
  [22, -6],
  [10, 5],
  [14, 20],
  [0, 12],
  [-14, 20],
  [-10, 5],
  [-22, -6],
  [-6.5, -8],
];
export class FX {
  constructor(cv) {
    this.cv = cv;
    this.c = cv.getContext('2d');
    this.p = [];
    this.k = 1;
    this.ox = 0;
    this.oy = 0;
    this.dpr = 1;
  }
  fit(w, h, dpr, k, ox, oy) {
    this.cv.width = Math.round(w * dpr);
    this.cv.height = Math.round(h * dpr);
    Object.assign(this, { k, ox, oy, dpr, w, h });
  }
  add(o) {
    if (this.p.length < 520) this.p.push({ t: 0, x: 0, y: 0, vx: 0, vy: 0, g: 0, d: 0.5, w: 8, ...o });
  }
  step(dt) {
    if (dt <= 0) return;
    const a = this.p;
    let n = 0;
    for (const o of a) {
      o.t += dt;
      if (o.t >= o.d) continue;
      if (o.drag) {
        const q = Math.exp(-o.drag * dt);
        o.vx *= q;
        o.vy *= q;
      }
      o.vy += o.g * dt;
      o.x += o.vx * dt;
      o.y += o.vy * dt;
      if (o.r !== undefined) o.r += (o.vr || 0) * dt;
      if (o.fl && o.y > o.fl && o.vy > 0) {
        o.y = o.fl;
        o.vy *= -0.42;
        o.vx *= 0.62;
        o.d -= 0.05;
      }
      a[n++] = o;
    }
    a.length = n;
  }
  /* ===== 发射 ===== */
  sparks(x, y, n, { a = -90, sp = 60, v = 900, g = 2600, fl, d = 0.5, w = 7 } = {}) {
    for (let i = 0; i < n; i++) {
      const q = ((a + (rnd() - 0.5) * 2 * sp) * Math.PI) / 180,
        m = v * rr(0.35, 1);
      this.add({
        k: 'spark',
        x,
        y,
        vx: Math.cos(q) * m,
        vy: Math.sin(q) * m,
        g,
        fl,
        d: d * rr(0.6, 1.3),
        w: w * rr(0.7, 1.25),
      });
    }
  }
  weld(x, y, s = 1, flat = false) {
    this.add({ k: 'weld', flat, x, y, d: 0.045, s: s * rr(0.75, 1.25), r: rnd() * TAU });
  }
  burst(x, y, { n = 9, r = 120, c = '#fff', w = 14, up = false, ink = true, d = 0.3, arc } = {}) {
    const a0 = rnd() * 1;
    const q = [];
    for (let i = 0; i < n; i++) {
      const a =
        ((arc
          ? arc[0] + (i * (arc[1] - arc[0])) / (n - 1)
          : up
            ? -160 + i * (140 / (n - 1))
            : a0 * 57 + (i * 360) / n) *
          Math.PI) /
        180;
      q.push([Math.cos(a), Math.sin(a), rr(0.8, 1.25)]);
    }
    this.add({ k: 'burst', x, y, q, R: r, c, w, ink, d });
  }
  stars(x, y, n = 4, r = 190, cs = ['#f7c04a', '#ee5f50', '#7df0c0', '#8a74cc']) {
    for (let i = 0; i < n; i++) {
      const a = ((-155 + (130 * (i + 0.5)) / n + rr(-8, 8)) * Math.PI) / 180,
        m = r * rr(3, 5.4);
      this.add({
        k: 'star',
        x,
        y,
        vx: Math.cos(a) * m,
        vy: Math.sin(a) * m,
        g: 900,
        drag: 2.4,
        r: rnd() * 6,
        vr: rr(-7, 7),
        s: rr(0.75, 1.3),
        c: cs[i % cs.length],
        d: rr(0.5, 0.75),
      });
    }
  }
  puff(x, y, n = 6, s = 1) {
    for (let i = 0; i < n; i++) {
      const a = n > 1 ? (i / (n - 1)) * 2 - 1 : 0;
      this.add({
        k: 'dust',
        x: x + a * 20 * s,
        y: y - rr(0, 8),
        vx: a * rr(260, 420) * s,
        vy: -rr(20, 130) * s,
        drag: 5,
        d: rr(0.32, 0.5),
        s: rr(15, 30) * s,
      });
    }
  }
  sweat(x, y, dir) {
    for (const a of [-1, 0, 1])
      this.add({
        k: 'sweat',
        x: x + a * 20,
        y: y - Math.abs(a) * -6,
        vx: dir * rr(60, 150) + a * 120,
        vy: -rr(230, 330),
        g: 1100,
        d: rr(0.4, 0.55),
        s: rr(0.8, 1.15),
      });
  }
  trail(x0, y0, x1, y1, c, w = 22) {
    this.add({ k: 'trail', x: x0, y: y0, x1, y1, c, w, d: 0.17 });
  }
  flash(x, y, s, c = '#ffe25a') {
    this.add({ k: 'flash', x, y, s, c, r: rnd() * TAU, d: 0.07 });
  }
  /* ===== 画 ===== */
  poly(pts, x, y, s, r) {
    const c = this.c,
      a = Math.cos(r) * s,
      b = Math.sin(r) * s;
    c.beginPath();
    for (const [i, j] of pts) c.lineTo(x + i * a - j * b, y + i * b + j * a);
    c.closePath();
  }
  spikes(x, y, R, r0, n, r) {
    const c = this.c;
    c.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const a = r + (i * Math.PI) / n,
        m = i % 2 ? r0 : R * (0.62 + 0.38 * Math.abs(Math.sin(i * 2.7 + r * 5)));
      c.lineTo(x + Math.cos(a) * m, y + Math.sin(a) * m);
    }
    c.closePath();
  }
  draw() {
    if (!this.p.length && !this.painted) return;
    this.painted = this.p.length > 0;
    const c = this.c,
      z = this.dpr * this.k;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.cv.width, this.cv.height);
    if (!this.p.length) return;
    c.setTransform(z, 0, 0, z, this.ox * this.dpr, this.oy * this.dpr);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    const S = (w, s) => {
        c.lineWidth = w;
        c.strokeStyle = s;
        c.stroke();
      },
      F = s => {
        c.fillStyle = s;
        c.fill();
      };
    // 焊接的光晕
    for (const o of this.p)
      if (o.k === 'weld' && !o.flat) {
        c.globalAlpha = 0.3;
        c.beginPath();
        c.arc(o.x, o.y, 84 * o.s, 0, TAU);
        F('#8fdcff');
        c.globalAlpha = 0.42;
        c.beginPath();
        c.arc(o.x, o.y, 50 * o.s, 0, TAU);
        F('#c9f0ff');
        c.globalAlpha = 1;
      }
    // 火花先描橙边，再画亮芯，浅底上也看得清
    for (let pass = 0; pass < 2; pass++)
      for (const o of this.p)
        if (o.k === 'spark') {
          const q = o.t / o.d,
            l = 0.024 * (1 - q * 0.4);
          c.beginPath();
          c.moveTo(o.x, o.y);
          c.lineTo(o.x - o.vx * l, o.y - o.vy * l);
          const w = o.w * (1 - q * 0.6);
          pass ? S(w, HOT[Math.min(3, (q * 4) | 0)]) : S(w + 7, q > 0.6 ? '#c4453a' : '#ee6a2a');
        }
    for (const o of this.p) {
      const q = o.t / o.d;
      switch (o.k) {
        case 'weld':
          this.spikes(o.x, o.y, 64 * o.s, 16 * o.s, 8, o.r);
          F('#3a9cff');
          this.spikes(o.x, o.y, 46 * o.s, 13 * o.s, 8, o.r);
          F('#bfefff');
          this.spikes(o.x, o.y, 28 * o.s, 11 * o.s, 6, o.r + 0.4);
          F('#fff');
          break;
        case 'flash':
          this.spikes(o.x, o.y, o.s, o.s * 0.36, 7, o.r);
          c.lineWidth = 11;
          c.strokeStyle = INK;
          c.stroke();
          F(o.c);
          this.spikes(o.x, o.y, o.s * 0.5, o.s * 0.2, 6, o.r + 0.3);
          F('#fff');
          break;
        case 'burst': {
          const k = 1 - (1 - q) ** 3;
          c.beginPath();
          for (const [u, v, m] of o.q) {
            const b = o.R * m * (0.45 + 0.65 * k),
              l = o.R * 0.42 * (1 - q) * m;
            c.moveTo(o.x + u * b, o.y + v * b);
            c.lineTo(o.x + u * (b + l), o.y + v * (b + l));
          }
          if (o.ink) S(o.w + 13, INK);
          S(o.w, o.c);
          break;
        }
        case 'star': {
          const s = o.s * (q > 0.7 ? (1 - q) / 0.3 : 1);
          this.poly(STAR, o.x, o.y, s * 1.1, o.r);
          S(12 * s, INK);
          F(o.c);
          break;
        }
        case 'dust': {
          const s = o.s * (q > 0.4 ? 1 - (q - 0.4) / 0.6 : 0.5 + q * 1.25);
          if (s < 1) break;
          c.beginPath();
          c.arc(o.x, o.y - s * 0.5, s, 0, TAU);
          S(12, INK);
          F('#fff');
          break;
        }
        case 'sweat': {
          const s = o.s * (q > 0.7 ? (1 - q) / 0.3 : 1),
            a = Math.atan2(o.vy, o.vx) - Math.PI / 2;
          c.save();
          c.translate(o.x, o.y);
          c.rotate(a);
          c.scale(s, s);
          c.beginPath();
          c.moveTo(0, -20);
          c.quadraticCurveTo(12, 0, 9, 8);
          c.arc(0, 8, 9, 0, Math.PI);
          c.quadraticCurveTo(-12, 0, 0, -20);
          S(10, INK);
          F('#8fd8ff');
          c.restore();
          break;
        }
        case 'trail': {
          const w = o.w * (1 - q);
          c.beginPath();
          c.moveTo(o.x + (o.x1 - o.x) * q * 0.6, o.y + (o.y1 - o.y) * q * 0.6);
          c.lineTo(o.x1, o.y1);
          S(w, o.c);
          break;
        }
      }
    }
  }
}
