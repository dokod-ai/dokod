import { W, heroLabels } from '../i18n/index.ts';
import anti from '../../../../workbench/src/shared/chat/artwork/antigravity-solid-badge.png';
import claude from '../../../../workbench/src/shared/chat/artwork/claude-code-solid-badge.svg';
import codex from '../../../../workbench/src/shared/chat/artwork/codex-solid-badge.svg';
import grok from '../../../../workbench/src/shared/chat/artwork/grok-solid-badge.svg';
import { BOOM, DECK, HUE, Sim, LAY, PCS, PITCH, SETTLE, E, cell, clamp, lerp, restAfter, shelf } from './sim.mjs';
import { INK, BLUE, SHADE, band, belt, bounce, boxes, buddy, computer, crew, inked, lane, mouse, pace, packer, packerBack, packerFront, RR, trail, whip } from './set.mjs';
import { badge as sticker, blast, rays, shock, sparks, weld, white } from './boom.mjs';
import * as clay from './clay.mjs';

const cv = document.querySelector('#scene'), c = cv.getContext('2d');
const sprites = new Map();
const badge = Object.fromEntries(Object.entries({ anti, claude, codex, grok }).map(([k, src]) => {
  const m = new Image();
  m.src = src;
  return [k, m];
}));
let family;
const font = (w, s) => `${w} ${s}px ${family}`;
const grid = t => ({ u16: E.io(clamp((t - BOOM[1]) / 0.34)), u32: E.io(clamp((t - BOOM[2]) / 0.34)) });
const wide = new Map();
/* 开场那句话留到这一刻再让队列接上。它在 0.75 秒打完、1.07 秒派出去，留着才看得清是哪台电脑接了它 */
const ASKED = 2.3;
/* 箱里四格：后排两格垫高，露出上半截；前排两格下半截被箱子前沿挡住。z 越大越靠前 */
const PACK = [{ x: -13, y: 27, z: -78 }, { x: 13, y: 27, z: -52 }, { x: -13, y: 8, z: -26 }, { x: 13, y: 8, z: 0 }];
const PILL_LOOP = Array.from({ length: DECK.length }, (_, i) => DECK[(7 + i) % DECK.length]);
/* ×8 起输入框药丸的显示滚动与派发频率解耦，按档平滑提速并封顶在可读速度（宽屏 520px 停留约 2.9 秒）。 */
const PILL_RAMP = 0.35, PILL_V8 = 110, PILL_V16 = 145, PILL_V32 = 180;
const pillRamp = d => (d <= 0 ? 0 : d < PILL_RAMP ? (d * d) / (2 * PILL_RAMP) : d - PILL_RAMP / 2);
const pillScroll = t => PILL_V8 * pillRamp(t - BOOM[0]) + (PILL_V16 - PILL_V8) * pillRamp(t - BOOM[1]) + (PILL_V32 - PILL_V16) * pillRamp(t - BOOM[2]);
/* Ease to a stop over the last BRAKE seconds of scene time, then ramp back up on wake. */
const BRAKE = 0.6, START = 0.8;
const tw = (s, size, w = 700) => {
  const k = s + '/' + size + '/' + w;
  if (wide.size > 512) wide.clear();
  if (!wide.has(k)) { c.font = font(w, size); wide.set(k, c.measureText(s).width); }
  return wide.get(k);
};
export class Show {
  constructor(mode, calm) {
    this.clock = 0;
    this.speed = 1;
    /* Track the committed stop separately so input during braking can schedule the next one. */
    this.rest = this.settled = 0;
    this.wake();
    this.sim = new Sim();
    this.calm = calm;
    this.writing = false;
    this.asked = ASKED;
    this.layout(mode);
    family = getComputedStyle(cv).fontFamily;
    this.badgeFont = cv.matches(':lang(zh-CN), :lang(en)') ? family : 'Nun, sans-serif';
    wide.clear();
    const { steps, done, unit, prompt, making = '', labels } = heroLabels();
    this.prompt = prompt;
    this.making = making;
    this.labels = labels;
    this.steps = steps;
    this.done = done;
    this.unit = unit;
    // 只取当前语言的字体。定格时字体、标志到齐也要重画。
    this.ready = Promise.allSettled([
      document.fonts.load(font(700, 16), W.local + W.cloudTag + prompt + making + Object.values(labels).join('')),
      ...Object.values(badge).map(image => image.decode()),
    ]).then(() => wide.clear());
  }
  layout(mode) {
    this.L = LAY[mode];
    const b = this.L.bar;
    const side = b.h - 18;
    this.F = { x: b.x + 9, y: b.y + 9, w: b.w - 18 - side, h: side };
    this.boxes = { btn: { x: this.F.x + this.F.w, y: this.F.y, w: side, h: side } };
  }
  fit(vw, H, dpr, k, ox, oy) {
    cv.width = Math.round(vw * dpr);
    cv.height = Math.round(H * dpr);
    cv.style.cssText = `left:${-ox}px;top:${-oy}px;width:${vw}px;height:${H}px`;
    this.v = { vw, H, dpr, k, ox, oy };
    clay.fit(this);
    sprites.clear();
    this.draw();
  }
  get resting() { return this.clock >= this.rest; }
  /* Finish any landing sequence already in progress before resuming. */
  wake() { this.rest = Math.max(this.rest, restAfter(this.clock)); }
  frame(dt) {
    if (this.settled < this.rest && this.clock >= this.rest - SETTLE) this.sim.settle(this.settled = this.rest);
    const left = this.settled - this.clock;
    this.speed = Math.min(1, this.speed + dt / START, left > 0 ? Math.sqrt(left / BRAKE) : 1);
    this.clock = left > 0 ? Math.min(this.settled, this.clock + dt * this.speed) : this.clock + dt * this.speed;
    this.draw();
  }
  seek(t) {
    if (t < this.clock) this.sim = new Sim();
    this.clock = t;
    this.speed = 1;
    this.rest = this.settled = 0;
    this.wake();
    this.draw();
  }
  setFocus(v) {
    this.writing = v;
    /* 访客要自己写了，已经派出去的那句不再留着。往前算一点，暂停着点开又离开，框里也已经有排好的 */
    if (v) this.asked = Math.min(this.asked, Math.max(this.clock - 0.3, this.sim.jobs[0].t0));
    this.draw();
  }
  submit(v) {
    const w = DECK.find(k => v.includes(this.labels[k]));
    const at = this.sim.ask(this.clock, v.trim(), w);
    this.writing = false;
    if (this.calm && at) this.seek(at + 0.5);
  }
  name(j) { return j.label ?? this.labels[j.w]; }
  W(pc) { return pc.mac ? W.local : W.cloudTag; }
  /* 整张画缩小时，字少缩一点（下面几屏同款算法） */
  size(n) { return Math.min(n * 1.25, Math.max(n, (n * 0.86) / this.v.k)); }

  /* ×8 起示例标签独立匀速滚动。访客提交的那句仍跟随实际队列，直到从发送键下滑出。 */
  queue(t) {
    const { F } = this, out = [], fs = this.size(16), end = F.x + F.w - 18;
    const { jobs } = this.sim;
    if (t >= BOOM[0] && !jobs.some(j => j.label && t < j.t0 + j.tin)) {
      const items = PILL_LOOP.map(key => ({ j: { w: key }, w: tw(this.labels[key], fs) + 36 }));
      const total = items.reduce((sum, item) => sum + item.w + 6, 0);
      const scroll = pillScroll(t), left = F.x - 4, right = F.x + F.w + 4;
      const startLoop = Math.max(0, Math.floor((scroll - (right - end)) / total));
      for (let loop = startLoop; ; loop++) {
        let rx = end + scroll - loop * total;
        if (rx <= left) break;
        for (const item of items) {
          const x = rx - item.w;
          if (rx <= left) break;
          if (x < right) out.push({ j: item.j, x, w: item.w, fs, pop: 1 });
          rx = x - 6;
        }
      }
      return out;
    }
    let rx = end;
    for (const [n, j] of jobs.entries()) {
      const gone = t >= j.t0, gap = gone ? (jobs[n + 1]?.t0 ?? 9e9) - j.t0 : 0, u = gone ? (t - j.t0) / Math.min(0.26, gap) : 0;
      /* 刚发走的还要用出发点画派发线 */
      if (t - j.t0 > 0.26 && u >= 1) continue;
      if (rx < F.x - 60 && !gone) break;
      const w = tw(this.name(j), fs) + 36;
      j.px = Math.max(end - w / 2, F.x + 30);
      if (u >= 1) continue;
      /* 连着发时匀速走，停下来等时才缓住 */
      if (gone) rx += (w + 6) * (gap < 0.26 ? u : E.out3(u));
      const x = rx - w;
      /* 开场那句话让出位置后一颗颗排进来；派得比这更快以后，至少提前将近一秒排好，框里不会空 */
      const show = j.g ? Math.min(this.asked + (j.i - 1) * 0.06, j.t0 - 0.95) : 9e9;
      if (j.g && t >= show) out.push({ j, x, w, fs, pop: E.back(clamp((t - show) / 0.18)) });
      rx = x - 6;
    }
    return out;
  }
  state() {
    const { clock: t, L, sim } = this;
    sim.gen(t);
    const now = pace(sim.groups, t, sim.skipped), was = pace(sim.groups, t - 1 / 60, sim.skipped);
    const S = { t, L, sim, live: [], out: [], goods: [], boxes: [], fly: [], tossed: {}, count: sim.delivered, shelf: shelf(t), queue: this.queue(t),
      heat: now.heat, run: now.run, rush: clamp((now.run - was.run) * 60 / 3600 - 0.5), lines: !this.calm, fx: !this.calm,
      ...grid(t) };
    const belt = L.belt, gone = this.packer.face + 50, at = (box, t) => belt.x0 + (box + shelf(t)) * PITCH;
    /* 收箱机上的数：一箱整个被机身遮住，才加上这一箱的件数。越晚的箱子编号越小，into 是刚收进去的那箱；
       ×32 起一秒要进六箱，两箱并作一次加，等后一箱也进去才变 */
    const last = t => Math.ceil((gone - belt.x0) / PITCH - shelf(t)), into = last(t) + (t > BOOM[2] ? (last(BOOM[2]) - last(t)) % 2 : 0);
    /* 空箱子从画面左边外面一路排进来，连箱带货滑进收箱机；整个被机身遮住了才不再画。 */
    for (let x = at(Math.ceil((this.edge[0] - 60 - belt.x0) / PITCH - S.shelf), t); x < gone; x += PITCH) S.boxes.push(x);
    for (const j of this.sim.jobs) {
      if (t < j.t0) continue;
      const p = L.pcs[j.pc], box = sim.box(j, belt), spot = PACK[belt.pack[j.pc]];
      if (t >= j.tg) S.tossed[j.pc] = Math.max(S.tossed[j.pc] ?? -9, j.tg);
      if (t >= j.te) {
        const x = at(box, t);
        if (box >= into) S.count++;
        if (x < gone) S.goods.push({ j, x, dx: spot.x, by: belt.y - spot.y, z: spot.z, k: belt.k, on: t - j.te });
        continue;
      }
      const o = { j, x: p.cx, y: p.stand - 3, by: belt.y - spot.y, z: spot.z, k: belt.k, name: this.name(j), b: clamp((t - j.tl) / (j.td - j.tl)), done: t - j.td, land: t - j.tl };
      /* 起飞后锁定出发格，分屏切换不再拖动已飞出的作品。 */
      if (t >= j.tg) this.seat(o, j.tg, grid(j.tg));
      else this.seat(o, t, S);
      if (t < j.tl) { o.st = 'in'; o.u1 = clamp((t - j.t0) / j.tin); o.u2 = clamp((t - j.t0 - j.tin) / j.tout); S.fly.push(o); }
      else if (t < j.tg) { o.st = 'make'; S.live.push(o); }
      else {
        const go = j.te - j.tg;
        o.u = clamp((t - j.tg) / go);
        /* 落点固定，落地那一刻箱子正好到，速度也和带子一致 */
        o.bx = at(box, j.te) + spot.x; o.vx = (at(box, j.te) - at(box, j.te - 0.01)) * 100 * go;
        S.out.push(o);
      }
    }
    return S;
  }
  /* 一台电脑只有一件时站正中；压上第二件，做到一半的往右让，新来的在左边开工，前面那件一走就补到位 */
  seat(o, t, S) {
    const { prev: p, next: n, tl, tg } = o.j, ONE = [0, 1], FRONT = [24, 0.84], BACK = [-49, 0.57];
    let a = ONE, b = ONE, u = 0;
    if (p && p.tg > tl) { a = BACK; b = FRONT; u = E.out3(clamp((t - p.tg - 0.03) / 0.32)); }
    else if (n && n.tl < tg) { b = FRONT; u = E.out3(clamp((t - n.tl + 0.12) / 0.32)); }
    o.x += lerp(a[0], b[0], u); o.mk = lerp(a[1], b[1], u); o.back = a === BACK ? 1 - u : 0;
    if (!S.u16) return;
    /* ×16 起各归各的格子 */
    const s = cell(o.j.slot, S.u32), m = o.j.tl > BOOM[1] ? 1 : S.u16, pc = this.L.pcs[o.j.pc];
    o.x = lerp(o.x, pc.cx + s.x, m); o.y = lerp(o.y, pc.stand + s.y - 10, m); o.mk = lerp(o.mk, s.k, m); o.back *= 1 - m; o.to = o.y - 20;
  }
  draw() {
    const { dpr, k, ox, oy } = this.v, L = this.L;
    this.edge = [-ox / k, (this.v.vw - ox) / k];
    this.packer = packer(L, this.edge[1]);
    const S = this.state();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, cv.width, cv.height);
    c.setTransform(dpr * k, 0, 0, dpr * k, ox * dpr, oy * dpr);
    c.lineCap = c.lineJoin = 'round';
    const G = S.sim.groups, Z = S.fx ? shock(G, S.t) : { x: 0, y: 0, qx: 0, qy: 0, white: 0 };
    band(c, S, this);
    if (S.fx) rays(c, S, this.edge);
    c.save(); c.translate(Z.qx, Z.qy);
    /* 从输入框到四台电脑的固定线路 */
    c.lineWidth = 3; c.strokeStyle = SHADE;
    L.pcs.forEach((p, i) => { const [a, b, d] = lane(L, i); c.beginPath(); c.moveTo(...a); c.quadraticCurveTo(...b, ...d); c.stroke(); });
    if (S.fx) sparks(c, S, this.edge);
    const P = L.pcs.map((_, i) => i), men = P.map(i => crew(S, i));
    const at = (i, f) => { const p = L.pcs[i], q = bounce(S, i); c.save(); c.translate(p.cx, p.floor); c.scale(1 + (1 - q) * 0.5, q); c.translate(-p.cx, -p.floor); f(); c.restore(); };
    for (const i of P) at(i, () => computer(c, S, this, i));
    /* 派发线从标题栏后面经过，电脑名称和工序始终可读。 */
    c.save(); c.beginPath(); c.rect(0, 0, L.W, L.H);
    for (const i of P) at(i, () => {
      const p = L.pcs[i];
      c.roundRect(p.cx - p.w / 2, p.top, p.w, 37, [20, 20, 0, 0]);
    });
    c.clip('evenodd'); this.trails(S); c.restore();
    clay.live(c, S, this);
    for (const i of P) { for (const m of men[i]) buddy(c, this, m.id, m); mouse(c, S, i, men[i][2]); }
    /* 从后到前：收箱机的入口、带子、箱子里侧、箱里的和正落下来的、箱子前沿、收箱机的机身 */
    packerBack(c, this);
    belt(c, S, this);
    boxes(c, S, false);
    this.tosses(S);
    boxes(c, S, true);
    packerFront(c, this, S.count);
    if (S.fx) blast(c, S);
    c.save(); c.translate(Z.x, Z.y);
    this.bar(S);
    white(c, L, Z.white);
    if (S.fx) weld(c, S);
    c.restore();
    c.restore();
    if (S.fx) sticker(c, S, this.badgeFont); // 在抖动之外画，框怎么震它都不动
  }
  /* 派活：框里 → 框底 → 电脑 */
  trails(S) {
    const { hub: H, bar: b } = this.L, { F } = this, end = F.x + F.w - 18, fs = this.size(16);
    for (const o of S.fly) {
      const [a, m, d] = lane(this.L, o.j.pc, o.x, o.to), col = HUE[o.j.w].main;
      if (o.u1 < 1) {
        const px = o.j.px ?? Math.max(end - (tw(o.name, fs) + 36) / 2, F.x + 30);
        const from = [px, b.y + b.h / 2];
        whip(c, from, [lerp(from[0], H.x, 0.7), from[1] + 6], [H.x, H.y], clamp(E.io(o.u1) - 0.5), E.io(o.u1), 12, col);
      }
      else { const u = E.io(o.u2) * 0.35 + o.u2 * 0.65; whip(c, a, m, d, clamp(u - 0.7), u, 17 - 5 * S.u32, col); }
    }
    for (const o of S.live) if (o.land < 0.12) { const [a, m, d] = lane(this.L, o.j.pc, o.x, o.to), u = o.land / 0.12; whip(c, a, m, d, lerp(0.35, 1, u), 1, (17 - 5 * S.u32) * (1 - u), HUE[o.j.w].main); }
  }
  /* 以作品中心为锚点，从屏幕落进箱子：竖直方向越落越快，横向一条弧线；快到箱口时已经和箱子同速，直直落进去，碰不到旁边的箱子 */
  drop(o) {
    const y = o.y - 8 - 46 * o.mk, h = o.by - 46 * o.k - y, d = o.x - o.bx + o.vx;
    return u => [o.bx - o.vx * (1 - u) + (1 - u) ** 3 * (d + (3 * d - o.vx) * u), y + h * u * u];
  }
  tosses(S) {
    for (const o of S.out) {
      const at = this.drop(o);
      trail(c, at, clamp(o.u - 0.4), o.u, (40 - 8 * S.u16) * Math.sin(o.u * Math.PI) ** 0.6, HUE[o.j.w].soft, false);
      [o.fx, o.fy] = at(o.u);
      o.fk = lerp(0.94 * o.mk, o.k, E.out2(o.u));
    }
    clay.out(c, S, this);
  }
  text(s, x, y, size, col, { w = 700, a = 'left', max } = {}) {
    let z = size;
    if (max && tw(s, size, w) > max) z = Math.max(size * 0.7, (size * max) / tw(s, size, w));
    c.font = font(w, z);
    c.textAlign = a;
    c.fillStyle = col;
    if (max && tw(s, size, w) * (z / size) > max + 1) { while (s.length > 2 && c.measureText(s + '…').width > max) s = s.slice(0, -1); s += '…'; }
    c.fillText(s, x, y);
  }
  /* 官方标志，裁成圆，和 #badge-* 一样 */
  badge(c, id, x, y, r) {
    const m = badge[id];
    if (!m.complete || !m.naturalWidth) return;
    const px = Math.min(512, Math.max(48, Math.ceil(2 * r * 0.335 * this.v.k * this.v.dpr))), key = id + px;
    let s = sprites.get(key);
    if (!s) {
      s = document.createElement('canvas'); s.width = s.height = px;
      const q = s.getContext('2d'); q.beginPath(); q.arc(px / 2, px / 2, px / 2, 0, 7); q.clip(); q.imageSmoothingQuality = 'high'; q.drawImage(m, 0, 0, px, px);
      sprites.set(key, s);
    }
    c.drawImage(s, x - r, y - r, r * 2, r * 2);
  }
  pill(s, key, x, cy, w, fs, pop) {
    c.save(); c.translate(x + w / 2, cy); c.scale(pop, pop);
    RR(c, -w / 2, -17, w, 34, 11); c.fillStyle = HUE[key].tint; c.fill();
    RR(c, -w / 2 + 10, -5.5, 11, 11, 4); c.fillStyle = HUE[key].main; c.fill();
    this.text(s, -w / 2 + 26, fs * 0.35, fs, HUE[key].text);
    c.restore();
  }
  bar(S) {
    const { bar: b } = this.L, { F, boxes: { btn } } = this, t = S.t, cy = b.y + b.h / 2;
    /* 越密越稳，收小按钮的按压幅度 */
    const calmer = 1 - 0.55 * S.u16 - 0.35 * S.u32;
    const hit = calmer * S.sim.groups.reduce((m, g) => (t >= g.t && t - g.t < 0.28 ? Math.max(m, 1 - (t - g.t) / 0.28) : m), 0);
    RR(c, b.x, b.y, b.w, b.h, 21); inked(c, '#fff');
    c.save();
    /* 右边留到发送键底下，发走的标签从那里滑进去，由后画的键盖住 */
    RR(c, F.x, F.y, F.w + btn.w / 2, F.h, 15); c.clip();
    if (!this.writing) {
      const first = S.sim.jobs[0], q = S.queue;
      if (!first.i && t < this.asked) {
        /* 右边标出接活的电脑，叫法和它标题栏上的一样 */
        const pc = PCS[first.pc], who = `${this.W(pc)} ${pc.n}${this.making && ' ' + this.making}`, ps = this.size(16), pw = tw(who, ps) + 36, end = F.x + F.w - 18;
        const s = [...this.prompt], n = Math.floor(clamp((t - 0.2) / 0.55) * s.length), str = s.slice(0, n).join('');
        /* 字号一开始就按标签出来以后的宽度定，标签出来时句子不缩 */
        let fs = this.size(18); fs *= Math.min(1, (end - pw - 12 - F.x - 12) / tw(this.prompt, fs));
        c.globalAlpha = clamp((this.asked - t) / 0.12);
        if (n) this.text(str, F.x + 12, cy + fs * 0.35, fs, INK);
        else this.text(W.ph, F.x + 18, cy + fs * 0.32, fs * 0.92, '#8d98ad', { w: 600, max: F.w - 40 });
        if (t < first.t0) { c.fillStyle = BLUE; c.fillRect(F.x + 12 + (n ? tw(str, fs) + 3 : 0), cy - 11, 2.4, 22); }
        else this.pill(who, first.w, end - pw, cy, pw, ps, E.back(clamp((t - first.t0) / 0.18)));
        c.globalAlpha = 1;
      }
      for (const { j, x, w, fs, pop } of q) this.pill(this.name(j), j.w, x, cy, w, fs, pop);
      /* 左边淡出，不把字切一半 */
      if (q.length) { const e = F.x, f = c.createLinearGradient(e + 64, 0, e, 0); f.addColorStop(0, '#ffffff00'); f.addColorStop(0.8, '#fff'); c.fillStyle = f; c.fillRect(e - 1, F.y, 65, F.h); }
    }
    c.restore();
    /* 发送 */
    c.save(); c.translate(btn.x + btn.w / 2, cy); c.scale(1 - 0.14 * hit, 1 - 0.14 * hit);
    RR(c, -btn.w / 2, -btn.h / 2, btn.w, btn.h, 14); c.fillStyle = BLUE; c.fill();
    c.beginPath(); c.moveTo(0, 9); c.lineTo(0, -8); c.moveTo(-7.5, -1); c.lineTo(0, -8.5); c.lineTo(7.5, -1); c.lineWidth = 4; c.strokeStyle = '#fff'; c.stroke();
    c.restore();
  }
}
