/* 会动的舞台：几个内容板块共用。
   一张 SVG 分四层：bg 不动的底、mid 贴在界面上会变的东西、lay 有硬投影的演员和物件、over 鼠标；上面盖一块画布放火花和烟。
   每屏的戏写成 *script()，yield 一个数字＝等几秒；全挂在一只钟上，可以快进、定格。 */
import { U, INK, phone, blankOf, dMark, T, line, fill, rr, scoped, win, key, tx, cursor } from './kit.mjs';
import { Clock, attr, batch, ease, el, html, ruler, show, tf, words } from '../art/engine.mjs';
import { wide, fitFs, fixed, textW } from '../i18n/measure.ts';
import { FX } from '../art/fx.mjs';
import { Agent } from '../art/agents.mjs';
export { attr, ease, el, html, tf, show, scoped, words };
const lerp = (a, b, k) => a + (b - a) * k;
/* 手机不要颗粒和色散；Safari 留颗粒，只省掉色散 */
const SAFARI = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);
/* 手动点的那一拍，演完多停几秒 */
const STAY = 4;
/* 演完一遍，停在结果上几秒，再从头演 */
export const HOLD = 2;
const PAGE = '#fff',
  PAD = 44;
let N = 0;
/* 一个会动的物件 */
export class Prop {
  constructor(S, p, f, o = {}) {
    Object.assign(this, { S, x: 0, y: 0, r: 0, k: 1, sx: 1, sy: 1, pv: 0, tw: {} }, o);
    this.id = S.id();
    this.e = el(p);
    this.i = el(this.e);
    if (f) this.draw(f);
    this.put();
    if (o.off) this.hide();
  }
  draw(f) {
    const h = scoped(this.id, f);
    if (h !== this.h) {
      this.h = h;
      html(this.i, h);
    }
    return this;
  }
  put() {
    tf(this.e, T(this.x, this.y, this.r, Math.max(0.001, this.k * this.sx), Math.max(0.001, this.k * this.sy)));
    return this;
  }
  set(o) {
    Object.assign(this, o);
    return this.put();
  }
  hide() {
    show(this.e, false);
    this.vis = false;
    return this;
  }
  show() {
    show(this.e, true);
    this.vis = true;
    return this;
  }
  kill(n) {
    if (this.tw[n]) {
      this.tw[n].dead = true;
      this.tw[n] = null;
    }
  }
  /* 同一个物件的几组动作互不打架：n 是动作名，后来的顶掉前面的 */
  to(o, d = 0.3, { e = ease.out3, delay = 0, end, n = 'mv' } = {}) {
    this.kill(n);
    const A = {};
    for (const k in o) A[k] = this[k];
    let first = true;
    this.tw[n] = this.S.c.tween(
      d,
      k => {
        if (first) {
          first = false;
          for (const q in o) A[q] = this[q];
        }
        for (const q in o) this[q] = lerp(A[q], o[q], k);
        this.put();
      },
      { ease: e, delay, end },
    );
    return this;
  }
  pop(d = 0.36, from = 0.2) {
    this.show();
    this.kill('sq');
    this.tw.sq = this.S.c.tween(
      d,
      k => {
        this.sx = this.sy = from + (1 - from) * k;
        this.put();
      },
      { ease: ease.spring },
    );
    return this;
  }
  squash(a = 0.78, d = 0.36) {
    this.kill('sq');
    this.tw.sq = this.S.c.tween(
      d,
      k => {
        this.sy = a + (1 - a) * k;
        this.sx = 1 / Math.sqrt(Math.max(0.3, this.sy));
        this.put();
      },
      { ease: ease.spring },
    );
    return this;
  }
  /* 抛过去：h 是弧高 */
  arc(o, d = 0.36, h = 160, { spin = 0, e = ease.lin, end, trail, lag = 80 } = {}) {
    this.kill('mv');
    const A = { x: this.x, y: this.y, r: this.r, k: this.k },
      Z = { r: this.r, k: this.k, ...o };
    let px = A.x,
      py = A.y;
    this.tw.mv = this.S.c.tween(
      d,
      (k, q) => {
        this.x = lerp(A.x, Z.x, k);
        this.y = lerp(A.y, Z.y, k) - Math.sin(q * Math.PI) * h;
        this.r = lerp(A.r, Z.r + spin, k);
        this.k = lerp(A.k, Z.k, k);
        if (trail && q > 0.1 && q < 0.97) {
          const u = this.x - px,
            v = this.y - py,
            l = Math.hypot(u, v) || 1,
            g_ = lag * this.k;
          this.S.tr.trail(
            px - (u / l) * g_,
            py - (v / l) * g_,
            this.x - (u / l) * g_,
            this.y - (v / l) * g_,
            trail,
            30,
          );
        }
        px = this.x;
        py = this.y;
        this.put();
      },
      {
        ease: e,
        end: () => {
          this.r = Z.r;
          this.put();
          end && end();
        },
      },
    );
    return this;
  }
}
let noise;
const grainURL = () => {
  if (noise) return noise;
  const n = 192,
    c = document.createElement('canvas');
  c.width = c.height = n;
  const x = c.getContext('2d'),
    d = x.createImageData(n, n);
  let s = 6;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < n * n; i++) {
    d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = 188;
    d.data[i * 4 + 3] = Math.max(0, Math.min(1, 0.45 + (r() + r() + r() - 1.5) * 0.62)) * 255;
  }
  x.putImageData(d, 0, 0);
  return (noise = c.toDataURL());
};
export class Live {
  constructor(host, B, { grain = 0, poster = 0 } = {}) {
    Object.assign(this, { host, B, poster });
    const q = (this.q = 'v' + ++N),
      [bx, by_, W, H] = B,
      x0 = bx - PAD,
      y0 = by_ - PAD,
      W0 = W + PAD * 2,
      H0 = H + PAD * 2,
      R = `filterUnits="userSpaceOnUse" x="${x0 - 20}" y="${y0 - 20}" width="${W0 + 40}" height="${H0 + 40}" color-interpolation-filters="sRGB"`;
    this.R = R;
    host.classList.add('live');
    host.style.aspectRatio = W + '/' + H;
    host.innerHTML = `<svg viewBox="${B.join(' ')}" xmlns="http://www.w3.org/2000/svg" class="app" aria-hidden="true"><defs>
  <filter id="${q}sh" ${R}><feOffset in="SourceAlpha" dx="21" dy="15"/><feColorMatrix values="0 0 0 0 .09  0 0 0 0 .14  0 0 0 0 .38  0 0 0 .22 0" result="s"/><feMerge><feMergeNode in="s"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  <filter id="${q}ca" ${R}><feColorMatrix in="SourceGraphic" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="r"/><feOffset in="r" dx="-.75" result="r1"/><feColorMatrix in="SourceGraphic" values="0 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0" result="gb"/><feOffset in="gb" dx=".75" result="gb1"/><feBlend in="r1" in2="gb1" mode="screen"/></filter>
  <clipPath id="${q}bx"><rect x="${x0}" y="${y0}" width="${W0}" height="${H0}"/></clipPath></defs><g clip-path="url(#${q}bx)"><g class="ca"><g></g></g></g></svg>${grain && !phone.on ? `<div class="grain" style="border-radius:${((grain / W) * 100).toFixed(2)}% / ${((grain / (H - 20)) * 100).toFixed(2)}%;bottom:${((18 / H) * 100).toFixed(2)}%;background-image:url(${grainURL()})"></div>` : ''}<canvas aria-hidden="true"></canvas>`;
    const ca = host.querySelector('.ca');
    if (!phone.on && !SAFARI) ca.setAttribute('filter', `url(#${q}ca)`);
    this.root = ca.firstElementChild;
    this.n = 0;
    this.c = new Clock();
    this.A = [];
    this.hooks = [];
    this.t = 0;
    this.page = el(this.root, fill(`M${x0 - 60},${y0 - 60}h${W0 + 120}v${H0 + 120}h${-W0 - 120}Z`, PAGE));
    this.bg = el(this.root);
    this.mid = el(this.root);
    this.lay = this.shadow(el(this.root));
    this.over = el(this.root);
    this.air = el(this.over);
    this.bubs = [];
    this.cv = host.querySelector('canvas');
    this.fx = this.tr = new FX(this.cv);
    this.fit();
    this.wt = 0;
  }
  id() {
    return this.q + '-' + ++this.n + '-';
  }
  /* 小范围的硬投影：只算一格，省力气 */
  shade(e, x, y, w, h) {
    const i = this.id() + 'f';
    el(
      this.root,
      `<defs><filter id="${i}" filterUnits="userSpaceOnUse" x="${x}" y="${y}" width="${w}" height="${h}" color-interpolation-filters="sRGB"><feOffset in="SourceAlpha" dx="21" dy="15"/><feColorMatrix values="0 0 0 0 .09  0 0 0 0 .14  0 0 0 0 .38  0 0 0 .22 0" result="s"/><feMerge><feMergeNode in="s"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`,
    );
    e.setAttribute('filter', `url(#${i})`);
    return e;
  }
  shadow(e) {
    e.setAttribute('filter', `url(#${this.q}sh)`);
    return e;
  }
  fit() {
    const [bx, by_, W, H] = this.B,
      r = this.host.getBoundingClientRect(),
      k = (r.width || W) / W,
      p = PAD * k;
    this.k = k;
    this.cv.style.cssText = `left:${-p}px;top:${-p}px;width:${W * k + p * 2}px;height:${H * k + p * 2}px`;
    this.fx.fit(W * k + p * 2, H * k + p * 2, Math.min(2, devicePixelRatio || 1), k, p - bx * k, p - by_ * k);
  }
  put(f, to = this.bg) {
    return el(to, scoped(this.id(), f));
  }
  prop(f, o = {}, to = this.lay) {
    return new Prop(this, to, f, o);
  }
  /* 一个 Agent 上台：id 是哪家，tool 是手里拿的东西 */
  bot(id, k, x, y, { face = 1, tool, to = this.lay } = {}) {
    const a = new Agent(this.c, id, this.id(), { face, tool });
    Object.assign(a, { k, x, y });
    to.appendChild(a.g);
    this.A.push(a);
    return a;
  }
  hop(a, h = 60, d = 0.34) {
    const y = a.y;
    if (a.ht) a.ht.dead = true;
    a.ht = this.c.tween(
      d,
      (k, r) => {
        a.y = y - Math.sin(r * Math.PI) * h;
      },
      {
        ease: ease.lin,
        end: () => {
          a.y = y;
          a.squash(0.84);
        },
      },
    );
  }
  /* 打击：白光、星星，只在落点上 */
  hit(x, y, { r = 120, n = 10, c = '#fff', stars = 0 } = {}) {
    this.fx.burst(x, y, { n, r, c, w: 12 });
    if (stars) this.fx.stars(x, y, stars, r * 1.2);
  }
  /* 说话：头顶冒一个气泡，尾巴尖在 (x, y)。side = 往哪边铺开；出了 [x0, x1] 就往回挪。hold 秒后自己收 */
  talk(x, y, s, { side = 1, hold = 1.3, fs = 38, x0 = 172, x1 = 1320 } = {}) {
    if (phone.on) fs *= 1.36;
    let b = this.bubs.find(o => !o.vis);
    if (!b) this.bubs.push((b = this.prop(null, { off: true }, this.air)));
    const w = (fixed(s) ? [...s].reduce((n, c) => n + (c > '\u2e80' ? 1.02 : 0.54), 0) * fs : textW(s, fs)) + 52,
      h = fs + 30,
      l = Math.max(x0 - x, Math.min(x1 - x - w, side > 0 ? -w * 0.24 : -w * 0.76)),
      top = -h - 22,
      tail = `M-4,${top + h - 4}L0,0L26,${top + h - 4}Z`,
      n = (b.n_ = (b.n_ || 0) + 1);
    b.draw(
      () =>
        line(tail, 13) +
        fill(rr(l, top, w, h, 22), '#fff') +
        line(rr(l, top, w, h, 22), 7) +
        fill(tail, '#fff') +
        tx(l + w / 2, top + h / 2, fs, INK, s, 'middle'),
    );
    b.who = null;
    b.set({ x, y, k: 1, r: 0 }).pop(0.32, 0.3);
    if (hold)
      this.c.at(hold, () => b.n_ === n && b.vis && b.to({ k: 0.01 }, 0.12, { e: ease.in2, end: () => b.n_ === n && b.hide() }));
    return b;
  }
  /* 谁说的：尾巴对准这个人的头顶 */
  says(a, s, o = {}) {
    /* Agent 不跟用户搭话，只在互审时彼此说 */
    if (this.only && !this.only.includes(s)) return null;
    const [ox, oy] = a.org ? a.org() : [0, 0];
    const b = this.talk(ox + a.x + (o.dx || 0), oy + a.y - (a.tall ?? a.c.body.leg + 336) * a.k, s, o);
    /* 人走到哪，气泡跟到哪 */
    b.who = a;
    b.off = [b.x - a.x, b.y - a.y];
    return b;
  }
  follow() {
    for (const b of this.bubs) if (b.vis && b.who) b.set({ x: b.who.x + b.off[0], y: b.who.y + b.off[1] });
  }
  hush() {
    for (const b of this.bubs) {
      b.n_++;
      b.hide();
    }
  }
  /* dokod 的回话：全场只有它跟你说话 */
  voice(x, y, w) {
    this.only = [];
    tf(this.put(() => dMark(44), this.mid), T(x + 44, y));
    const p = this.prop(null, { x: x + 104, y, off: true }, this.mid);
    return s => {
      if (!s) return p.hide();
      const fs = fitFs(s, 45, w - 170),
        bw = (fixed(s) ? [...s].reduce((n, c) => n + (c > '\u2e80' ? 1.02 : 0.56), 0) * fs : textW(s, fs)) + 60;
      p.draw(() => fill(rr(0, -44, bw, 88, 28), '#fff') + line(rr(0, -44, bw, 88, 28), 6) + tx(30, 0, fs, INK, s, 'start', 700));
      p.pop(0.3, 0.85);
    };
  }
  /* 对话框：能打字、能按 */
  box(x, y, w, { h = 112, fs = phone.on ? 52 : 42 } = {}) {
    const S = this,
      [blank, bs] = blankOf(w),
      s = S.put(() => win(x, y, w, h, { r: 30, bar: 0, body: '#fff', rim: 0, drop: 12 }), S.mid),
      k = x + w - 110,
      ky = y + (h - 76) / 2,
      ar = d =>
        line(
          `M${k + 44},${y + h / 2 + 10 + d}V${y + h / 2 - 20 + d}M${k + 30},${y + h / 2 - 7 + d}L${k + 44},${y + h / 2 - 21 + d}L${k + 58},${y + h / 2 - 7 + d}`,
          9,
          '#fff',
        );
    const K_ = { gray: { c: '#c3ccdc', hi: '#e4e9f2', sh: '#98a5bd' }, blue: {} },
      st = ['gray', 'blue', 'down'].map(n =>
        S.put(
          () => key(k, ky, 88, 70, { ...(n === 'gray' ? K_.gray : {}), down: n === 'down' ? 7 : 0, inner: ar(0) }),
          S.mid,
        ),
      );
    const t = S.put(() => tx(x + 40, y + h / 2, fs, INK, '', 'start', 800), S.mid).querySelector('text'),
      b = S.put(() => tx(x + 40, y + h / 2, bs, '#8d98ad', blank, 'start', 600), S.mid),
      cr = S.put(() => line(`M0,${y + h / 2 - 22}V${y + h / 2 + 22}`, 6, U.blue), S.mid),
      measure = ruler(t, 800);
    let size = fs;
    const o = {
      x: k + 44,
      y: ky + 35,
      str: '',
      key(n) {
        st.forEach((e, i) => show(e, ['gray', 'blue', 'down'][i] === n));
      },
      set(v, ghost) {
        o.str = v;
        words(t, v);
        show(b, !v);
        o.key(v ? 'blue' : 'gray');
        o.cx = x + 40 + measure(v, size) + (v ? 14 : -6);
        tf(cr, T(o.cx, 0));
      },
      *type(v, per = 0.07) {
        const c = [...v];
        attr(t, 'font-size', (size = fitFs(v, fs, w - 190)));
        if (!wide(v)) per *= 0.42;
        for (let i = 0; i < c.length; i++) {
          o.set(c.slice(0, i + 1).join(''));
          yield per;
        }
      },
      send(w = 0.05) {
        o.key('down');
        S.fx.burst(o.x, o.y, { n: 9, r: 84, c: '#fff', w: 11 });
        S.c.at(0.03, () => o.set2(''));
        S.c.at(w, () => show(b, !o.str));
        S.c.at(0.16, () => o.key('gray'));
      },
      set2(v) {
        words(t, v);
        o.str = v;
        tf(cr, T(x + 34, 0));
      },
    };
    S.hooks.push(() => show(cr, S.c.t % 1 < 0.6 || !!o.str));
    o.set('');
    return o;
  }
  mouse(x, y, s = 0.92) {
    const m = this.prop(() => cursor(0, 0, s), { x, y }, this.over);
    m.click = fn => {
      m.to({ k: 0.84, r: -9 }, 0.07, {
        n: 'ck',
        e: ease.out2,
        end: () => {
          fn && fn();
          m.to({ k: 1, r: 0 }, 0.3, { n: 'ck', e: ease.spring });
        },
      });
    };
    return m;
  }
  /* 演到第几句文案了，这一拍多长。-1 = 演完歇着。页面拿去给那一句划线 */
  cue(i, d = 0) {
    this.at = i;
    this.t0 = this.c.t;
    this.long = d;
    this.cues = (this.cues || 0) + 1;
  }
  /* 这一拍是手动点的：进度条跟着放慢，走满时正好换下一拍 */
  stay() {
    this.kept = this.at;
    this.long += STAY;
  }
  /* 每一拍最后那段停留。这一拍是手动点的，就多停一会儿 */
  rest(d) {
    const more = this.kept === this.at ? STAY : 0;
    this.kept = null;
    return d + more;
  }
  /* 演完一遍：停满 HOLD 秒就从头再来，每屏的戏都在这里收尾。
     停着的时候 done 立着，点卡片、鼠标移进画面会放下它，马上接着演；画面滚走了钟不走，回来接着数 */
  *hold() {
    this.done = true;
    for (const end = this.c.t + HOLD; this.done && this.c.t < end; ) yield 0.02;
    this.done = false;
  }
  start(gen) {
    this.sc = gen;
    this.wt = 0;
  }
  frame(dt, draw = true) {
    const d = this.c.step(dt),
      t = this.c.t;
    for (let n = 0; n < 8 && this.sc; n++) {
      if (t < this.wt) break;
      const r = this.sc.next();
      if (r.done) {
        this.sc = null;
        break;
      }
      this.wt = Math.max(this.wt, t - 0.05) + (r.value || 0);
    }
    for (const a of this.A) a.update(d);
    for (const h of this.hooks) h(d, t);
    this.follow();
    this.fx.step(d);
    if (draw) this.paint();
  }
  paint(force) {
    for (const a of this.A) if (!a.off) a.render(force);
    this.fx.draw();
  }
  /* 快进：中间只记账，走完再把画面写一次、画布画一次。演完一遍的停在结果上，不会快进到下一轮 */
  seek(t) {
    batch(() => {
      for (let i = Math.round(t * 60); i > 0 && !this.done; i--) this.frame(1 / 60, false);
      this.paint(true);
    });
  }
}
