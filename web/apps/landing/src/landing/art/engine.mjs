/* 时间：所有动作挂在同一只钟上，可以快进、定格、逐帧检查 */
export const ease = {
  lin: k => k,
  in2: k => k * k,
  in3: k => k * k * k,
  out2: k => 1 - (1 - k) * (1 - k),
  out3: k => 1 - (1 - k) ** 3,
  out4: k => 1 - (1 - k) ** 4,
  io: k => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2),
  back: k => {
    const c = 2.1;
    return 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2;
  },
  big: k => {
    const c = 3.4;
    return 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2;
  },
  spring: k => (k >= 1 ? 1 : 1 - Math.exp(-5.6 * k) * Math.cos(k * 15)),
};
export class Clock {
  constructor() {
    this.t = 0;
    this.ev = [];
    this.tw = [];
    this.hold = 0;
    this.n = 0;
  }
  at(d, fn) {
    this.ev.push({ t: this.t + Math.max(0, d), n: this.n++, fn });
  }
  tween(d, on, { ease: e = ease.out3, delay = 0, end } = {}) {
    const w = { t0: this.t + delay, d: Math.max(0.001, d), on, e, end, dead: false };
    this.tw.push(w);
    if (!delay) on(e(0), 0);
    return w;
  }
  step(dt) {
    if (this.hold > 0) {
      const h = Math.min(dt, this.hold);
      this.hold -= h;
      dt = dt - h + h * 0.04;
    }
    const T = this.t + dt;
    for (;;) {
      let b = null;
      for (const e of this.ev) if (e.t <= T && (!b || e.t < b.t || (e.t === b.t && e.n < b.n))) b = e;
      if (!b) break;
      this.ev.splice(this.ev.indexOf(b), 1);
      this.t = Math.max(this.t, b.t);
      b.fn();
    }
    this.t = T;
    for (const w of [...this.tw]) {
      if (w.dead || T < w.t0) continue;
      const k = Math.min(1, (T - w.t0) / w.d);
      w.on(w.e(k), k);
      if (k >= 1) {
        w.dead = true;
        w.end && w.end();
      }
    }
    if (this.tw.length) this.tw = this.tw.filter(w => !w.dead);
    return dt;
  }
}
const NS = 'http://www.w3.org/2000/svg';
export const el = (p, html = '', cls) => {
  const e = document.createElementNS(NS, 'g');
  if (html) e.innerHTML = html;
  if (cls) e.setAttribute('class', cls);
  p && p.appendChild(e);
  return e;
};
/* 改画面都从这里走：值没变就不写。
   快进时（batch）只记账，同一处改了几百次也只在最后写一次 */
let later = null;
const write = (e, n) => {
  if (n === 'display') e.style.display = e._v.display;
  else if (n === 'html') e.innerHTML = e._v.html;
  else if (n === 'text') e.textContent = e._v.text;
  else e.setAttribute(n, e._v[n]);
};
export const attr = (e, n, v) => {
  const now = (e._v ??= {});
  if (now[n] === v) return;
  /* 第一次画马上写：搭台的代码会接着去里面找零件 */
  const first = n === 'html' && now.html === undefined;
  now[n] = v;
  if (!later || first) return write(e, n);
  const names = later.get(e);
  names ? names.add(n) : later.set(e, new Set([n]));
};
export const batch = f => {
  if (later) return f();
  later = new Map();
  try {
    return f();
  } finally {
    const todo = later;
    later = null;
    for (const [e, names] of todo) for (const n of names) write(e, n);
  }
};
export const tf = (e, v) => attr(e, 'transform', v);
export const show = (e, v) => attr(e, 'display', v ? '' : 'none');
export const html = (e, v) => attr(e, 'html', v);
export const words = (e, v) => attr(e, 'text', v);
/* 量字宽：用画布量，不让页面重排。字体从 node 上取一次 */
let pen;
export const ruler = (node, weight) => {
  const family = getComputedStyle(node).fontFamily;
  return (s, size) => {
    pen ??= document.createElement('canvas').getContext('2d');
    pen.font = `${weight} ${size}px ${family}`;
    return pen.measureText(s).width;
  };
};
