/* 舞台：全部照下面几屏的画法。窗和云照 computers.mjs，小人照 window.mjs 的 Buddy，胶囊照 stage.mjs */
import { E, clamp, lerp, BOOM, CREW, HUE, ROLE, PCS, PITCH, cell } from './sim.mjs';
export const INK = '#373b46', BLUE = '#2f6bff', GREEN = '#16a765', YELLOW = '#ffc83d', RED = '#ee5f50', BAR = '#e1e8f4', SHADE = '#c5d7fb', NAVY = '#1c2a55', FACE = '#f5f7fb', SKY = '#eef4ff', GROUND = '#b9cdf6';
const cache = new Map();
const P2 = d => cache.get(d) ?? (cache.set(d, new Path2D(d)), cache.get(d));
export const RR = (c, x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, r); };
export const inked = (c, col, lw = 4.5) => { c.fillStyle = col; c.fill(); c.lineWidth = lw * 0.7; c.strokeStyle = INK; c.stroke(); };
const S = Math.sin, RAD = Math.PI / 180;

/* ---- 小人 ---- */
const LOOK = {
  claude: { bg: '#d97757', lip: '#a94f33', arm: '#e88f70', shoe: '#7c3521' },
  codex: { bg: '#fff', lip: '#b7c1d4', arm: '#eef1f7', shoe: '#3a3f4b' },
  anti: { bg: '#fff', lip: '#b7c1d4', arm: '#8db4ff', shoe: '#2f6bff' },
  grok: { bg: '#141413', lip: '#5b6272', arm: '#6d7588', shoe: '#e8ecf4' },
};
const SW = 7, ARM = P2('M-14,-8Q26,-2 38,42'), LEG = P2('M0,-10V34'), SHOE = P2('M-21,52V44Q-20,28 -2,28H8Q32,30 33,52Z');
const WRENCH = P2('M-13,34V-44C-40,-58 -44,-92 -20,-110V-78L0,-66L20,-78V-110C44,-92 40,-58 13,-44V34Q0,50 -13,34Z'), ARROW = P2('M0,0L0,44L11.5,33L20,52L30,47.5L22,29L38,28Z'), GLINT = P2('M-20,-84Q-14,-104 6,-104');
const tube = (c, p, w, col) => { c.lineWidth = w; c.strokeStyle = INK; c.stroke(p); c.lineWidth = w - SW * 2; c.strokeStyle = col; c.stroke(p); };
const dot = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, 7); };
const TOOL = {
  wrench: c => { c.fillStyle = '#cdd4e1'; c.fill(WRENCH); c.lineWidth = SW; c.strokeStyle = INK; c.stroke(WRENCH); },
  lens: c => {
    c.beginPath(); c.moveTo(0, 34); c.lineTo(0, -34); c.lineWidth = 21.5; c.strokeStyle = INK; c.stroke(); c.lineWidth = 11; c.strokeStyle = '#f7a02a'; c.stroke();
    dot(c, 0, -78, 44); c.fillStyle = '#dcecffcc'; c.fill(); c.lineWidth = 9; c.strokeStyle = '#fff'; c.stroke(GLINT);
    dot(c, 0, -78, 44); c.lineWidth = 19.6; c.strokeStyle = INK; c.stroke(); c.lineWidth = 7; c.strokeStyle = '#ffcf3f'; c.stroke();
  },
};
/* o: x y k face up sq，姿势 r y L R l q t，tool */
export const buddy = (c, V, id, o) => {
  const a = LOOK[id], { x, y, k, face = 1, up = 0, sq = 1, r = 0, dy = 0, L = 6, R = 6, l = 0, q = 0, t = 0, tool, blur = 0 } = o;
  c.save();
  c.translate(x, y - up); c.scale((k * face) / Math.sqrt(sq), k * sq);
  for (const [lx, an] of [[-46, l], [40, q]]) {
    c.save(); c.translate(lx, -52); c.rotate(an * RAD); tube(c, LEG, 34, a.arm);
    c.fillStyle = a.shoe; c.fill(SHOE); c.lineWidth = SW; c.strokeStyle = INK; c.stroke(SHOE); c.restore();
  }
  c.translate(0, -61 - dy); c.rotate(r * RAD);
  const hand = () => { dot(c, 43, 58, 24); c.fillStyle = '#fff'; c.fill(); c.lineWidth = SW; c.strokeStyle = INK; c.stroke(); };
  c.save(); c.translate(-94, -88); c.scale(-1, 1); c.rotate(-L * RAD); tube(c, ARM, 32, a.arm); hand(); c.restore();
  c.save(); c.translate(94, -88); c.rotate(-R * RAD); tube(c, ARM, 32, a.arm);
  if (tool) { c.save(); c.translate(43, 58); c.rotate((t + R) * RAD); TOOL[tool](c); c.restore(); }
  hand(); c.restore();
  RR(c, -100, -200, 200, 213, 47); c.fillStyle = a.lip; c.fill(); c.lineWidth = SW; c.strokeStyle = INK; c.stroke();
  RR(c, -100, -200, 200, 200, 47); c.fillStyle = a.bg; c.fill();
  c.save(); c.scale(face, 1); V.badge(c, id, 0, -100, 100); c.restore();
  RR(c, -100, -200, 200, 200, 47); c.lineWidth = SW; c.stroke();
  c.restore();
};
/* 手在画布里的位置，和 Buddy.hand() 同一个算法 */
const handAt = o => {
  const turn = ([x, y], a) => [x * Math.cos(a) - y * S(a), x * S(a) + y * Math.cos(a)], [ax, ay] = turn([43, 58], -(o.R ?? 6) * RAD), [x, y] = turn([94 + ax, ay - 88], (o.r ?? 0) * RAD);
  return [o.x + x * o.k * (o.face ?? 1), o.y - (o.up ?? 0) + (y - 61 - (o.dy ?? 0)) * o.k * (o.sq ?? 1)];
};
const mix = (a, b, k) => { const o = { ...a }; for (const n in b) if (typeof b[n] === 'number') o[n] = lerp(a[n] ?? 0, b[n], k); return o; };
const K = 0.256;
/* 一台电脑里的三个人：左边写，右边审，窗沿上那个拿鼠标点。job 是正在做的那件 */
export const crew = (S_, i) => {
  const p = S_.L.pcs[i], t = S_.t, o = S_.live.find(o => o.j.pc === i), last = S_.tossed[i], air = last === undefined ? 9 : t - last;
  const at = [
    { id: CREW[i][0], role: 0, x: p.cx - 110, y: p.stand + 1, k: K, face: 1, L: 6, R: 14, tool: 'wrench' },
    { id: CREW[i][1], role: 1, x: p.cx + 110, y: p.stand + 1, k: K, face: -1, L: 6, R: 34, t: 20, tool: 'lens' },
    { id: CREW[i][2], role: 2, x: p.cx + 17, y: p.top + 19, k: K, face: 1, r: -3, L: 18, R: 34, l: 24, q: -24 },
  ];
  /* 分格以后左右两个人往外站，把屏幕让出来；手上一直有活，抛一件只轻轻颠一下 */
  const m = S_.u16, calm = 1 - 0.8 * m;
  if (m > 0) { const dy = (p.hinge + 3 - p.stand) * m; at[0].x -= 21 * m; at[1].x += 21 * m; at[0].y += dy; at[1].y += dy; at[0].k = at[1].k = K * (1 - 0.16 * m); }
  return at.map((a, n) => {
    const ph = i * 1.3 + n * 2.1;
    let b = { ...a };
    /* 等活的时候：身子轻轻起伏、手里的东西小幅晃，隔几秒往活要落下的地方探一下。
       各有各的快慢；开工的姿势是从这里慢慢混过去的，不跳 */
    const pace = 2 + ((i * 3 + n * 2) % 5) * 0.22, sway = S(t * pace + ph), slow = S(t * pace * 0.6 + ph * 2), peek = Math.max(0, S(t * 0.9 + ph * 1.7)) ** 3;
    b.r = (b.r ?? 0) + slow * 2.4 + peek * (n === 2 ? 3 : 5); b.R += sway * 6; b.L += slow * 5;
    if (n === 2) { const w = S(t * 3 + ph) * 8; b.l += w; b.q += w; } else { b.dy = 5 + sway * 5 + peek * 3; b.t = (b.t ?? 0) + slow * 9; }
    if (o) {
      const [s, e] = ROLE[n], two = S_.live.find(q => q !== o && q.j.pc === i);
      /* 旁边那件开工了，写的那个先去写它；审的、测的还在这件上 */
      const on = m > 0.5 ? 1 : n === 0 && two ? clamp(two.b / 0.05) : clamp((o.b - s) / 0.05) * clamp((e - o.b) / 0.05), w = t * 46 + ph;
      if (n === 0) b = mix(b, { r: 9 + S(w * 0.5) * 2, dy: Math.abs(S(w * 0.5)) * 9, L: 22, R: 66 + S(w) * 26, t: 14 + S(w + 0.7) * 16 }, on);
      if (n === 1) { const q = m > 0.5 ? (t * 0.8 + i * 0.3) % 1 * 4 / 3 : clamp((o.b - s) / (e - s)); b = mix(b, { r: 5, R: 74 - 40 * S(q * Math.PI * 1.5) ** 2, t: 36 - 24 * S(q * Math.PI * 1.5) ** 2, L: 16, dy: 3 }, on); }
      if (n === 2) b = mix(b, { r: 7, R: 20, L: 40 }, on);
      /* 蹲一下 */
      const c = clamp((o.done) / 0.12);
      if (o.done > 0 && m < 0.5) { b = mix(b, { L: -12, R: -12, r: 0, t: 0 }, c); b.sq = 1 - 0.14 * c; }
      /* 新活砸到脸上，往后一仰 */
      const z = 1 - clamp(o.land / 0.16);
      if (z > 0 && n < 2 && air > 0.3 && m < 0.5) b.r -= 8 * z;
    }
    /* 一起抛出去：手全举起来，蹦一下 */
    if (air >= 0 && air < 0.34) {
      const u = air / 0.34, up = (1 - E.in2(clamp((u - 0.45) / 0.55))) * (1 - m);
      b = mix(b, { L: 118, R: 118, r: 0, l: a.l ?? 8, q: a.q ?? -8, t: 0 }, up);
      b.up = S(clamp(u) * Math.PI) * (n === 2 ? 9 : 14) * calm;
      b.sq = 1 + 0.08 * calm * S(clamp(u * 2) * Math.PI);
    }
    return b;
  });
};
/* 鼠标：平时在手里，轮到它时飞过去点两下 */
export const mouse = (c, S_, i, me) => {
  const o = S_.live.find(o => o.j.pc === i), p = S_.L.pcs[i], [hx, hy] = handAt(me), home = [hx - 2, hy - 6];
  let [x, y] = home, s = 1, ring = -1;
  if (S_.u16 >= 1) {
    /* 分格以后挨个去点：前半程飞过去，后半程点一下 */
    const N = S_.u32 >= 1 ? 8 : 4, T = S_.t / 0.72 + i * 0.27, n = Math.floor(T), q = T - n, spot = n => { const s = cell((n * 3 + i) % N, S_.u32); return [p.cx + s.x + 4, p.stand + s.y - 34]; }, a = spot(n), b = spot(n + 1), go = E.io(clamp(q / 0.55)), hit = (q - 0.6) / 0.36;
    x = lerp(a[0], b[0], go); y = lerp(a[1], b[1], go);
    if (hit >= 0 && hit < 1) { s = 1 - 0.22 * S(hit * Math.PI); ring = hit; }
  } else if (o && o.b > ROLE[2][0] && o.done < 0.1) {
    const q = (o.b - ROLE[2][0]) / (1 - ROLE[2][0]), go = E.io(clamp(q / 0.3)) * (1 - E.io(clamp(o.done / 0.1))), to = [o.x - 24 + 14 * (q > 0.62), p.stand - 84 + 22 * (q > 0.62)];
    x = lerp(home[0], to[0], go); y = lerp(home[1], to[1], go);
    const hit = q > 0.66 ? (q - 0.66) / 0.22 : q > 0.36 ? (q - 0.36) / 0.22 : -1;
    if (hit >= 0 && hit < 1) { s = 1 - 0.22 * S(hit * Math.PI); ring = hit; }
  }
  if (ring >= 0) { c.beginPath(); c.arc(x, y, 7 + 20 * E.out2(ring), 0, 7); c.lineWidth = 4 * (1 - ring); c.strokeStyle = BLUE; c.stroke(); }
  c.save(); c.translate(x, y); c.scale(0.56 * s, 0.56 * s); c.fillStyle = '#fff'; c.fill(ARROW); c.lineWidth = 4.9; c.strokeStyle = INK; c.stroke(ARROW); c.restore();
};

/* ---- 横向速度线：和原版一样往左掠，像整个框在往前冲。快慢用原版的两个数（起步 520、全速再加 2900） ----
   同时做的件数一档一档往上走；每派一批再往前冲一下。位置是时间的函数，暂停、重播、跳时刻都对得上 */
const GEAR = [0.1, 0.14, 0.28, 0.48];
/* 从第 g 批起加上去的那一档，0.45 秒内提到位；to 是走过的路程 */
const gear = d => clamp(d / 0.45), to = d => (d <= 0 ? 0 : d < 0.45 ? d * d / 0.9 : d - 0.225);
export const pace = (groups, t, skipped) => {
  let heat = 0, run = 520 * t + 45 * skipped;
  for (let g = 0; g < groups.length && groups[g].t < t; g++) {
    const d = t - groups[g].t;
    if (g < GEAR.length) { heat += GEAR[g] * gear(d); run += 2900 * GEAR[g] * to(d); }
    run += (g < 4 ? 90 + 90 * g : 45) * E.out3(clamp(d / 0.5));
  }
  /* ×16、×32：再快、再密两档 */
  for (const [k, v] of [[1, 0.4], [2, 0.6]]) { const d = t - BOOM[k]; if (d > 0) { heat += v * gear(d); run += 2900 * v * to(d) + 420 * E.out3(clamp(d / 0.5)); } }
  return { heat, run };
};
/* n 几条，more 是 ×16、×32 再添的几条，v 快慢，h 粗细，len 长短，浅底上和蓝底上各什么颜色 */
const LAYERS = [
  { n: 13, more: 4, v: 0.55, h: [8, 13], len: [260, 520], up: '#e3ecff', low: '#f6f9ff' },
  { n: 15, more: 7, v: 1, h: [4, 6], len: [200, 430], up: '#b7cefb', low: '#ffffff' },
  { n: 7, more: 6, v: 1.5, h: [3, 4], len: [130, 300], up: '#6f9bff', low: '#6f9bff' },
];
const speed = (c, S_, V) => {
  const { L } = S_, [x0, x1] = V.edge, [y0, y1] = L.band, { heat, run, rush } = S_, top = y0 + 16;
  LAYERS.forEach((q, z) => {
    const span = x1 - x0 + 900;
    for (let i = 0; i < q.n + q.more; i++) {
      const on = clamp(i < q.n ? (0.1 + 0.9 * Math.min(1, heat)) * (q.n + 1) - i : (heat - 1) * q.more - (i - q.n)); if (on <= 0) continue;
      const id = i + z * 40, at = rnd(id + 1) * span + run * q.v * (0.85 + 0.3 * rnd(id + 2)), lap = Math.floor(at / span), r = k => rnd(id * 7 + lap * 13 + k);
      /* 每层把高度均分成几格，一格一条，不会挤成一团 */
      const y = lerp(top, y1 - 12, (((i * 5) % q.n) + 0.15 + 0.7 * r(3)) / q.n), h = lerp(...q.h, r(4)), len = lerp(...q.len, r(5)) * (0.45 + 0.35 * heat + 0.55 * rush), x = x1 + 60 - (at % span), tail = x + len;
      c.save();
      c.globalAlpha = on; c.fillStyle = y > lerp(y0, y1, 0.55) ? q.low : q.up;
      c.beginPath(); c.moveTo(tail, y); c.lineTo(x + h / 2, y - h / 2); c.arc(x + h / 2, y, h / 2, -Math.PI / 2, Math.PI / 2, true); c.closePath(); c.fill();
      c.restore();
    }
  });
};

/* ---- 地带、地面、飞驰的白线 ---- */
export const rnd = n => { const v = S(n * 127.1) * 43758.5453; return v - Math.floor(v); };
export const band = (c, S_, V) => {
  const { L, t } = S_, [x0, x1] = V.edge, [y0, y1] = L.band, g = c.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.6, '#f4f7fc'); g.addColorStop(1, '#e7edf8');
  c.fillStyle = g; c.fillRect(x0 - 2, y0, x1 - x0 + 4, y1 - y0);
  if (S_.lines) speed(c, S_, V);
  for (const p of L.pcs) { c.beginPath(); c.ellipse(p.cx, p.floor - 1, p.w / 2 + 40, 8, 0, 0, 7); c.fillStyle = 'rgba(185,205,246,.7)'; c.fill(); }
};
/* 派活的线路，从输入框底下出去 */
export const lane = (L, i, x = L.pcs[i].cx, y = L.pcs[i].stand - 30) => { const p = { ...L.pcs[i], cx: x }, a = [L.hub.x, L.hub.y], tall = L.id === 'tall', d = [p.cx, y]; return tall ? [a, [lerp(a[0], p.cx, 0.9), a[1] + 10], d] : [a, [p.cx, a[1] + 26], d]; };

/* ---- 电脑 ---- */
const CLOUD = 'M-15,9A9,9 0 0 1 -13,-9A12,12 0 0 1 10,-11A10,10 0 0 1 14,9Z', MACI = 'M-13,-12H13V5H-13ZM-19,11H19';
const icon = (c, d, x, y, k) => { c.save(); c.translate(x, y); c.scale(k, k); c.lineWidth = 3.85; c.strokeStyle = INK; c.stroke(P2(d)); c.restore(); };
const puff = (c, x, y, k) => { c.save(); c.translate(x, y); c.scale(k, k); c.fillStyle = 'rgba(255,255,255,.8)'; c.beginPath(); for (const [a, b, r] of [[-48, 0, 26], [-10, -16, 36], [36, -4, 28]]) { c.moveTo(a + r, b); c.arc(a, b, r, 0, 7); } c.roundRect(-74, 0, 138, 26, 13); c.fill(); c.restore(); };
const squash = (c, p, k) => { c.translate(p.cx, p.floor); c.scale(1 + (1 - k) * 0.5, k); c.translate(-p.cx, -p.floor); };
/* 落地压一下，抛出去弹一下 */
export const bounce = (S_, i) => {
  const o = S_.live.find(o => o.j.pc === i), t = S_.t, last = S_.tossed[i], a = last === undefined ? 9 : t - last;
  let k = 1;
  const m = 1 - 0.8 * S_.u16;
  if (o && S_.u16 < 0.5) { k -= 0.035 * S(clamp(o.land / 0.16) * Math.PI); if (o.done > 0) k -= 0.03 * clamp(o.done / 0.12); }
  if (a < 0.3) k += 0.03 * m * S(clamp(a / 0.3) * Math.PI * 1.5) * (1 - a / 0.3);
  return k;
};
/* 屏幕分格：空格是白的，有活就换成那件的浅色，底下一条是它自己的进度 */
const cells = (c, S_, i) => {
  const p = S_.L.pcs[i], N = S_.u32 > 0 ? 8 : 4;
  c.save();
  for (let n = 0; n < N; n++) {
    const s = cell(n, S_.u32), o = S_.live.find(o => o.j.pc === i && o.j.slot === n), x = p.cx + s.x - s.w / 2, y = p.stand + s.y - s.h, a = n < 4 ? S_.u16 : S_.u32;
    c.globalAlpha = a * 0.72; RR(c, x, y, s.w, s.h, 9); c.fillStyle = '#fff'; c.fill();
    if (!o) continue;
    c.globalAlpha = a; c.fillStyle = HUE[o.j.w].tint; c.fill();
    RR(c, x + 6, y + s.h - 8, s.w - 12, 4, 2); c.fillStyle = '#fff'; c.fill();
    RR(c, x + 6, y + s.h - 8, Math.max(4, (s.w - 12) * o.b), 4, 2); c.fillStyle = HUE[o.j.w].main; c.fill();
  }
  c.restore();
};
export const computer = (c, S_, V, i) => {
  const p = S_.L.pcs[i], pc = PCS[i], w = p.w, x = p.cx - w / 2, { top: y, hinge, floor } = p, o = S_.live.find(o => o.j.pc === i);
  const m = pc.mac ? 9 : 0, fx = x + m, fy = y + m, fw = w - 2 * m, fh = hinge - y - (pc.mac ? m + 3 : 0), tb = pc.mac ? 28 : 34, r = pc.mac ? 9 : 20;
  if (pc.mac) { RR(c, x, y, w, hinge - y + 5, 20); inked(c, '#fff'); }
  else {
    c.beginPath();
    for (const [a, b, q] of [[x - 4, floor - 24, 23], [x + 26, floor - 20, 22], [x + w - 16, floor - 26, 27], [x + w + 9, floor - 16, 17], [x + w - 48, floor - 20, 20]]) { c.moveTo(a + q, b); c.arc(a, b, q, 0, 7); }
    c.roundRect(x - 27, floor - 34, w + 54, 34, 17);
    c.lineWidth = 6.3; c.strokeStyle = INK; c.stroke(); c.fillStyle = '#fff'; c.fill();
    c.save(); c.clip(); c.fillStyle = '#dbe6ff'; c.fillRect(x - 60, floor - 9, w + 120, 12); c.restore();
  }
  /* 屏幕里：天、两朵云、地板、标题栏 */
  RR(c, fx, fy, fw, fh, r); c.save(); c.clip();
  c.fillStyle = pc.mac ? FACE : SKY; c.fillRect(fx, fy, fw, fh);
  if (!pc.mac) { puff(c, p.cx - 62, y + 82, 0.62); puff(c, p.cx + 78, y + 112, 0.8); }
  /* 分格以后地板和底下那条进度都收走，整块屏幕让给格子 */
  c.globalAlpha = 1 - S_.u16; c.fillStyle = '#fff'; c.fillRect(fx, p.stand - 6, fw, 60); c.globalAlpha = 1;
  if (S_.u16 > 0) cells(c, S_, i);
  c.fillStyle = BAR; c.fillRect(fx, fy, fw, tb);
  /* 底下一条进度，和「人在哪」那屏的编辑器同一种 */
  const by = lerp(p.stand + 2, fy + fh, S_.u16), bh = fy + fh - by, many = S_.u16 > 0;
  if (o) {
    c.fillStyle = '#0e1330'; c.fillRect(fx, by, fw, bh);
    c.fillStyle = o.done > 0 ? GREEN : BLUE; c.fillRect(fx, by, fw * (o.done > 0 ? 1 : Math.max(0.03, o.b)), bh);
  } else { c.fillStyle = '#dbe6ff'; c.fillRect(fx, by, fw, bh); }
  c.restore();
  c.lineWidth = 2.45; c.strokeStyle = INK;
  if (!pc.mac) { c.beginPath(); c.moveTo(fx, fy + tb); c.lineTo(fx + fw, fy + tb); c.stroke(); }
  if (S_.u16 < 1) { c.beginPath(); c.moveTo(fx, by); c.lineTo(fx + fw, by); c.stroke(); }
  RR(c, fx, fy, fw, fh, r); c.lineWidth = pc.mac ? 2.45 : 3.15; c.stroke();
  if (pc.mac) {
    const a = x - 20, b = x + w + 20, h = floor - hinge;
    c.beginPath(); c.moveTo(a, hinge); c.lineTo(b, hinge); c.lineTo(b, floor - 12); c.quadraticCurveTo(b, floor, b - 12, floor); c.lineTo(a + 12, floor); c.quadraticCurveTo(a, floor, a, floor - 12); c.closePath();
    c.fillStyle = '#fff'; c.fill(); c.save(); c.clip(); c.fillStyle = SHADE; c.fillRect(a, floor - 9, b - a, 12); c.restore();
    c.lineWidth = 3.15; c.strokeStyle = INK; c.stroke();
    RR(c, p.cx - 32, hinge, 64, 8, [0, 0, 6, 6]); c.fillStyle = SHADE; c.fill(); c.lineWidth = 2.1; c.stroke();
  }
  /* 标题栏：名字在左，写、审、测三格在右，没做完是白底细边，做完一格绿一格 */
  const ty = fy + tb / 2;
  pc.mac ? icon(c, MACI, fx + 20, ty + 0.5, 0.46) : icon(c, CLOUD, fx + 25, ty + 1.5, 0.56);
  const fs = V.size(15);
  V.text(`${V.W(pc)} ${pc.n}`, fx + (pc.mac ? 36 : 42), ty + fs * 0.35, fs, INK, { max: 84 });
  V.steps.forEach((s, n) => {
    const q = o && !many ? (o.done > 0 ? 1 : clamp((o.b - ROLE[n][1]) / 0.05)) : 0, on = many || o && o.b >= ROLE[n][0], sx = fx + fw - 16 - (2 - n) * 23.5, pop = q > 0 && o.done <= 0 ? E.back(q) : 1;
    dot(c, sx, ty, 10 * pop); c.fillStyle = q > 0 ? GREEN : '#fff'; c.fill();
    if (q <= 0) { c.lineWidth = 1.5; c.strokeStyle = '#a9bfee'; c.stroke(); }
    if (q > 0) { c.beginPath(); c.moveTo(sx - 4.6, ty + 0.2); c.lineTo(sx - 1.4, ty + 3.6); c.lineTo(sx + 4.8, ty - 3.4); c.lineWidth = 2.8; c.strokeStyle = '#fff'; c.stroke(); }
    else V.text(s, sx, ty + 4.9, 14, on ? NAVY : '#8d98ad', { a: 'center' });
  });
  if (o && !many) {
    const s = V.size(14), yy = by + bh / 2 + s * 0.35;
    V.text(o.name, fx + 14, yy, s, '#fff', { max: 170 });
    V.text(o.done > 0 ? V.done : Math.round(o.b * 100) + '%', fx + fw - 14, yy, s, '#fff', { a: 'right', max: 58 });
  }
};
/* 传送带：一条白板，底下一道浅蓝，花纹和箱子同速，走到收箱机里为止 */
export const belt = (c, S_, V) => {
  const { belt: b } = S_.L, x0 = V.edge[0] - 20, x1 = V.packer.face + 10;
  c.beginPath(); c.rect(x0, b.y, x1 - x0, 16); c.fillStyle = '#fff'; c.fill();
  c.save(); c.clip();
  c.fillStyle = BAR; const d = PITCH / 2, off = (((b.x0 - x0 + S_.shelf * PITCH) % d) + d) % d;
  for (let x = x0 - d + off; x < x1; x += d) { c.beginPath(); c.moveTo(x, b.y + 16); c.lineTo(x + 8, b.y); c.lineTo(x + 18, b.y); c.lineTo(x + 10, b.y + 16); c.fill(); }
  c.restore();
  c.beginPath(); c.moveTo(x0, b.y); c.lineTo(x1, b.y); c.moveTo(x0, b.y + 16); c.lineTo(x1, b.y + 16); c.lineWidth = 2.8; c.strokeStyle = INK; c.stroke();
};
/* 开口浅箱：先画里侧，中间隔着产物，再画前沿。壁矮、线细，让产物当主角 */
const BOX = { w: 70, h: 14, back: 11, in: 5 };
export const boxes = (c, S_, front) => {
  const { w, h, back, in: q } = BOX, top = S_.L.belt.y - h;
  c.beginPath();
  for (const x of S_.boxes) {
    const a = x - w / 2, b = x + w / 2;
    if (front) c.roundRect(a, top, w, h, 4);
    else { c.moveTo(a, top + 2); c.lineTo(a + q, top - back); c.lineTo(b - q, top - back); c.lineTo(b, top + 2); c.closePath(); }
  }
  c.fillStyle = front ? '#fff' : BAR; c.fill();
  c.lineWidth = 1.75; c.strokeStyle = INK; c.stroke();
};
/* 收箱机：带子尽头的白模机器，和四台电脑同一套描边和暗面。左边是入口，机身从 face 起，比最高的产物还高，
   箱子连货滑进去全被它遮住。整台静止，只有屏上的数字会变。
   站在最后一台电脑的右边外面；edge 是屏幕右边缘，放不下时贴着它留一点边 */
const PACKER = { w: 164, mouth: 26, h: 92, low: 14 };
export const packer = (L, edge) => {
  const p = L.pcs.at(-1), x = Math.min(p.cx + p.w / 2 + 40, edge - 12 - PACKER.w);
  return { x, face: x + PACKER.mouth, r: x + PACKER.w, top: L.belt.y - PACKER.h, low: L.belt.y + PACKER.low };
};
export const packerBack = (c, V) => {
  const { x, face, r, top, low } = V.packer, h = low - top;
  c.beginPath(); c.ellipse((x + r) / 2 + 8, low + 5, (r - x) / 2, 5, 0, 0, 7); c.fillStyle = 'rgba(185,205,246,.7)'; c.fill();
  for (const a of [face + 12, r - 38]) { RR(c, a, low - 4, 26, 10, [0, 0, 5, 5]); inked(c, SHADE, 3.5); }
  /* 顶盖 */
  c.beginPath(); c.moveTo(x + 26, top + 2); c.lineTo(x + 36, top - 7); c.lineTo(r - 28, top - 7); c.lineTo(r - 18, top + 2); c.closePath(); inked(c, FACE, 3.5);
  /* 入口：浅蓝的边框，里面是黑的 */
  RR(c, x, top, face - x + 30, h, [26, 0, 0, 0]); inked(c, SHADE);
  RR(c, x + 8, top + 8, face - x + 20, h - 8, [19, 0, 0, 0]); c.fillStyle = NAVY; c.fill(); c.lineWidth = 2.1; c.strokeStyle = INK; c.stroke();
};
export const packerFront = (c, V, n) => {
  const { face, r, top, low } = V.packer, w = r - face, h = low - top;
  RR(c, face, top, w, h, [9, 20, 11, 5]); c.fillStyle = '#fff'; c.fill();
  c.save(); c.clip(); c.fillStyle = SHADE; c.fillRect(face, low - 9, w, 12); c.fillRect(face, top, 8, h); c.restore();
  c.lineWidth = 3.15; c.strokeStyle = INK; c.stroke();
  /* 屏：留够六位，一位一格，靠着单位往左长，换数时哪一位都不挪 */
  const sw = 118, sx = face + 8 + (w - 8 - sw) / 2, sy = top + 13, sh = 37, fs = 21, cell = 12.6, us = V.unit.length > 1 ? 12.5 : 16;
  RR(c, sx, sy, sw, sh, 8); inked(c, NAVY, 3.5);
  const uw = V.unit.length > 1 ? 32 : 16, ux = sx + sw - 6 - uw, base = sy + sh / 2 + fs * 0.35;
  V.text(V.unit, ux, base - (V.unit.length > 1 ? 0 : 0.5), us, BAR, { max: uw });
  [...String(n)].reverse().forEach((d, i) => V.text(d, ux - 5 - cell * (i + 0.5), base, fs, '#fff', { a: 'center' }));
  /* 常亮的小绿灯，两道散热缝 */
  const ly = (sy + sh + low - 9) / 2;
  dot(c, sx + 10, ly, 6.5); inked(c, HUE.pr.main, 3);
  c.beginPath(); for (const y of [ly - 4, ly + 4]) { c.moveTo(sx + sw - 26, y); c.lineTo(sx + sw - 3, y); } c.lineWidth = 2.1; c.stroke();
};
/* 一道甩出去的尾迹：头粗尾细 */
export const qp = (a, b, d, u) => [(1 - u) ** 2 * a[0] + 2 * u * (1 - u) * b[0] + u * u * d[0], (1 - u) ** 2 * a[1] + 2 * u * (1 - u) * b[1] + u * u * d[1]];
export const whip = (c, a, b, d, ...rest) => trail(c, u => qp(a, b, d, u), ...rest);
export const trail = (c, at, u0, u1, wd, col, cap = true) => {
  if (u1 <= u0 || wd <= 0) return;
  const N = 16, up = [], dn = [];
  for (let i = 0; i <= N; i++) {
    const u = lerp(u0, u1, i / N), [x, y] = at(u), [x2, y2] = at(Math.min(1, u + 0.01)), [x1, y1] = at(u - 0.01);
    const dx = x2 - x1, dy = y2 - y1, m = Math.hypot(dx, dy) || 1, q = (wd * (i / N) ** 1.3) / 2;
    up.push([x - (dy / m) * q, y + (dx / m) * q]); dn.push([x + (dy / m) * q, y - (dx / m) * q]);
  }
  const [hx, hy] = at(u1);
  c.beginPath(); c.moveTo(...up[0]); for (const p of [...up, ...dn.reverse()]) c.lineTo(...p); c.closePath(); c.fillStyle = col; c.fill();
  if (cap) { c.beginPath(); c.arc(hx, hy, wd / 2, 0, 7); c.fill(); }
};
