/* 火花、速度线和倍率牌都根据时间直接绘制，暂停、跳转时保持同一帧。 */
import { BOOM, E, clamp } from './sim.mjs';
import { INK, RR, rnd } from './set.mjs';
const TAU = Math.PI * 2, CK = 1.14, RATE = 480, SPARK_BURST = 1.2, SPARK_TAIL = 0.58;
const HOT = ['#ffe9ae', '#ffd257', '#ffb03a', '#ff8a3c'], EDGE = ['#ea7434', '#cf4a3e'], STARS = ['#ffc83d', '#ee5f50', '#ffe08f', '#ffc83d', '#5b93ff'];
/* 最近一次大炸：×8、×16、×32 */
const boom = t => (t > BOOM[2] ? BOOM[2] : t > BOOM[1] ? BOOM[1] : BOOM[0]);
const unit = L => (L.id === 'tall' ? 0.537 : 0.365);
/* 喷得多猛：×2、×4 各噗一口，×8 之前憋半秒，炸开以后一直喷，每派一件再顶一下 */
const jet = (G, t) => {
  let v = 0;
  for (const g of [1, 2]) { const a = t - G[g].t; if (a > 0 && a < 0.7) v = Math.max(v, [0, 0.8, 1.3][g] * Math.exp(-5 * a)); }
  const a = t - G[3].t;
  if (a > -0.54 && a <= 0) v = 0.12 + 0.6 * (1 + a / 0.54) ** 2;
  if (a > 0) { let last = G[3].t; for (let i = G.length - 1; i > 3; i--) if (G[i].t <= t) { last = G[i].t; break; } v = 1.08 + 2.1 * Math.exp(-3.6 * a) + 0.45 * Math.exp(-7 * (t - last)); }
  /* ×16、×32：先收一口气，再炸一次，之后一直喷得比上一档猛 */
  for (const k of [1, 2]) { const b = t - BOOM[k]; if (b > -0.3 && b <= 0) v *= 1 - 0.75 * (1 + b / 0.3); if (b > 0) v += 0.26 * clamp(b / 0.3) + 1.7 * Math.exp(-3.6 * b); }
  return v;
};
/* 输入框的抖动、闪白，全场的震动 */
export const shock = (G, t) => {
  const j = jet(G, t), m = Math.min(0.6, j * 0.24) * 0.9, o = { x: Math.sin(t * 186) * m * 0.55, y: Math.cos(t * 158) * m, q: 0, white: 0 };
  for (const g of [1, 2]) { const b = t - G[g].t; if (b > 0) o.y -= 3 * g * Math.exp(-14 * b) * Math.cos(b * 48); }
  for (const T of BOOM) { const a = t - T; if (a > -0.54 && a <= 0) o.q = Math.max(o.q, 2.5 * (1 + a / 0.54) ** 2);
  if (a > 0) { o.q = 7 * Math.exp(-5 * a); o.y += 6 * Math.exp(-13 * a) * Math.cos(a * 50); o.white = 0.8 * Math.exp(-24 * a); } }
  o.qx = Math.sin(t * 111) * o.q * 0.3; o.qy = Math.cos(t * 138) * o.q * 0.36;
  return o;
};
const spikes = (c, x, y, R, r0, n, r) => { c.beginPath(); for (let i = 0; i < n * 2; i++) { const a = r + (i * Math.PI) / n, m = i % 2 ? r0 : R * (0.62 + 0.38 * Math.abs(Math.sin(i * 2.7 + r * 5))); c.lineTo(x + Math.cos(a) * m, y + Math.sin(a) * m); } c.closePath(); };
const spark = (out, seed, x, y, age, { a, sp, v, g, d, w }) => {
  const s = age * CK, life = d * (0.6 + 0.7 * rnd(seed + 0.3));
  if (s < 0 || s >= life) return;
  const q = ((a + (rnd(seed + 0.7) - 0.5) * 2 * sp) * Math.PI) / 180, m = v * (0.35 + 0.65 * rnd(seed + 1.1)), vx = Math.cos(q) * m, vy = Math.sin(q) * m + g * s, k = s / life;
  out.push([x + vx * s, y + Math.sin(q) * m * s + (g * s * s) / 2, vx, vy, k, w * (0.7 + 0.55 * rnd(seed + 1.9))]);
};
/* 只在各档升档后喷 SPARK_BURST 秒（×2/×4 按原 jet 自然 0.7 秒），已喷出的自然飞完淡出。 */
const sparkOn = (G, ts, pad = 0) =>
  (ts > G[1].t && ts < G[1].t + 0.7 + pad) ||
  (ts > G[2].t && ts < G[2].t + 0.7 + pad) ||
  (ts > BOOM[0] - 0.54 && ts < BOOM[0] + SPARK_BURST + pad) ||
  (ts > BOOM[1] && ts < BOOM[1] + SPARK_BURST + pad) ||
  (ts > BOOM[2] && ts < BOOM[2] + SPARK_BURST + pad);
/* 从框的哪里往哪喷。宽屏在左边；窄屏框贴着两边，改成从左下角往下喷 */
const nozzle = (L, t) => (L.id === 'tall' ? [L.bar.x + 26, L.bar.y + L.bar.h - 4, 72, 40] : [L.bar.x + 1, L.bar.y + L.bar.h * (0.62 + 0.2 * Math.sin(t * 10.4)), 181 + 9 * Math.sin(t * 6), 21]);
/* 火花画在电脑后面：天上随便飞，不挡小人和作品 */
export const sparks = (c, S, edge) => {
  const { L, t } = S, G = S.sim.groups, a = t - boom(t);
  if (!sparkOn(G, t, SPARK_TAIL) && !(a > 0 && a < 0.9)) return;
  const u = unit(L), list = [], b = L.bar, n1 = Math.floor(t * RATE);
  for (let i = Math.max(0, n1 - Math.ceil(SPARK_TAIL * RATE)); i <= n1; i++) {
    const ts = i / RATE;
    if (!sparkOn(G, ts)) continue;
    const j = jet(G, ts);
    if (rnd(i * 1.37 + 5) * RATE > j * 120 * CK) continue;
    const [x, y, ang, sp] = nozzle(L, ts);
    spark(list, i * 2.13, x, y, t - ts, { a: ang, sp, v: (1750 + 600 * Math.min(1.6, j)) * u, g: 1500 * u, d: 0.5, w: 10 * u });
  }
  if (a > 0 && a < 0.9) for (const s of L.id === 'tall' ? [] : [-1, 1]) for (let i = 0; i < 60; i++) spark(list, 9000 + i * 3.7 + s * 400, b.x + b.w / 2 + (s * b.w) / 2, b.y + b.h / 2, a, { a: s < 0 ? 180 : 0, sp: 58, v: 2300 * u, g: 2300 * u, d: 0.75, w: 11 * u });
  for (let pass = 0; pass < 2; pass++) for (const [x, y, vx, vy, k, w0] of list) {
    if (x < edge[0] - 40 || x > edge[1] + 40) continue;
    const l = 0.024 * (1 - k * 0.4), w = w0 * (1 - k * 0.6);
    c.beginPath(); c.moveTo(x, y); c.lineTo(x - vx * l, y - vy * l);
    c.lineWidth = pass ? w : w + 1.9; c.strokeStyle = pass ? HOT[Math.min(3, (k * 4) | 0)] : EDGE[k > 0.6 ? 1 : 0]; c.stroke();
  }
};
/* 喷口那团蓝白的电焊光，一秒换 24 个形状 */
export const weld = (c, S) => {
  const { L, t } = S, j = jet(S.sim.groups, t), f = Math.floor(t * 27);
  if (j < 0.1 || (t * 27) % 1 > 0.66) return;
  const [x, y] = nozzle(L, t), s = (0.8 + 0.42 * Math.min(2.4, j)) * (0.75 + 0.5 * rnd(f)) * unit(L) * 1.05, r = rnd(f + 9) * TAU;
  for (const [R, r0, n, q, col] of [[64, 16, 8, 0, '#4a8bff'], [46, 13, 8, 0, '#cfe6ff'], [28, 11, 6, 0.4, '#fff']]) { spikes(c, x, y, R * s, r0 * s, n, r + q); c.fillStyle = col; c.fill(); }
};
/* 发令那一刻从框里向外炸开的速度线，×8 连炸三圈 */
export const rays = (c, S, edge) => {
  const { L, t } = S, G = S.sim.groups, x = L.bar.x + L.bar.w * 0.5, y = L.bar.y + L.bar.h / 2, W = edge[1] - edge[0];
  const all = [[G[0].t, 0.125], [G[1].t, 0.25], [G[2].t, 0.5], ...BOOM.flatMap(T => [[T, 1.5], [T + 0.15, 1.2], [T + 0.28, 1]])];
  c.save(); c.beginPath(); c.rect(edge[0], L.bar.y - 4, W, L.ground - L.bar.y); c.clip(); c.fillStyle = '#c3d3f8';
  all.forEach(([t0, p], z) => {
    const q = ((t - t0) * CK) / (0.34 + 0.12 * p); if (q <= 0 || q >= 1) return;
    const k = E.out3(q), n = Math.round(26 + 20 * p), R = Math.hypot(W, L.H) * 0.62;
    c.globalAlpha = (1 - q) * 0.9; c.beginPath();
    for (let i = 0; i < n; i++) {
      const e = z * 97 + i, a = (i / n) * TAU + (rnd(e) - 0.5) * 0.1, m = 0.8 + 0.45 * rnd(e + 0.4), r0 = (90 + W * 0.13) * (1 + k * 1.6) * m, r1 = R * (0.45 + 0.75 * k) * m, s = 0.011 * (0.5 + 0.5 * rnd(e + 0.8)) * (1 + p * 0.5);
      c.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * 0.62 * r0); for (const w of [-s, s]) c.lineTo(x + Math.cos(a + w) * r1, y + Math.sin(a + w) * 0.62 * r1); c.closePath();
    }
    c.fill();
  });
  c.restore();
};
/* ×8 炸开：一圈黄条，两头两团亮光，几颗星。压扁一点，不盖住上面的按钮 */
export const blast = (c, S) => {
  const { L, t } = S, a = (t - boom(t)) * CK, b = L.bar, x = b.x + b.w / 2, y = b.y + b.h / 2, u = unit(L);
  if (a <= 0 || a > 0.9) return;
  for (const [t0, d, n, R, col, w] of [[0, 0.42, 22, b.w * 0.34, '#ffd257', 7], [0.12, 0.4, 18, b.w * 0.25, '#a9c6ff', 5.6]]) {
    const q = (a - t0) / d; if (q <= 0 || q >= 1) continue;
    const k = E.out3(q); c.beginPath();
    for (let i = 0; i < n; i++) { const an = 0.4 + (i / n) * TAU, m = 0.8 + 0.45 * rnd(i + n), p = R * m * (0.45 + 0.65 * k), l = R * 0.42 * (1 - q) * m, X = Math.cos(an), Y = Math.sin(an) * 0.45; c.moveTo(x + X * p, y + Y * p); c.lineTo(x + X * (p + l), y + Y * (p + l)); }
    c.lineWidth = w + 3.2; c.strokeStyle = INK; c.stroke(); c.lineWidth = w; c.strokeStyle = col; c.stroke();
  }
  if (a < 0.1) for (const s of [-1, 1]) { const X = x + (s * b.w) / 2; spikes(c, X, y, 150 * u, 54 * u, 7, 1 + s); c.lineWidth = 4.5; c.strokeStyle = INK; c.stroke(); c.fillStyle = '#ffe9ae'; c.fill(); spikes(c, X, y, 75 * u, 30 * u, 6, 1.3 + s); c.fillStyle = '#fff'; c.fill(); }
  for (let i = 0; i < 18; i++) {
    const d = 0.5 + 0.3 * rnd(i + 50); if (a >= d) continue;
    const g = i % 3, X0 = x + (g - 1) * b.w * 0.5, an = ((-155 + 130 * rnd(i + 60)) * Math.PI) / 180, v = 330 * u * (3 + 2.2 * rnd(i + 70)), f = (1 - Math.exp(-2.4 * a)) / 2.4;
    const X = X0 + Math.cos(an) * v * f, Y = y + Math.sin(an) * v * f * 0.55 + 450 * u * a * a, s = (0.75 + 0.5 * rnd(i + 80)) * u * 1.15 * Math.min(1, (d - a) / 0.15);
    c.save(); c.translate(X, Y); c.rotate(i + a * 7 * (i % 2 ? 1 : -1)); c.scale(s, s); c.beginPath();
    for (let k = 0; k < 10; k++) { const r = k % 2 ? 10.5 : 23, q = (k * Math.PI) / 5 - Math.PI / 2; c.lineTo(Math.cos(q) * r, Math.sin(q) * r); }
    c.closePath(); c.lineWidth = 7.7; c.strokeStyle = INK; c.stroke(); c.fillStyle = STARS[i % 5]; c.fill(); c.restore();
  }
};
/* ×2 ×4 ×8：一出来就贴在框的左上角，之后位置、角度、大小都不变，升档只换数字。写的是同时在做几件 */
const EDGE_ = (() => { const p = new Path2D(); for (let i = 0; i < 32; i++) { const a = (i * Math.PI) / 16, r = i % 2 ? 98 : 128; p.lineTo(Math.cos(a) * r * 1.22, Math.sin(a) * r); } p.closePath(); return p; })();
export const badge = (c, S, family) => {
  const { L, t } = S, G = S.sim.groups, g = t > BOOM[2] + 0.088 ? 5 : t > BOOM[1] + 0.088 ? 4 : t > G[3].t + 0.088 ? 3 : t > G[2].t + 0.088 ? 2 : t > G[1].t + 0.088 ? 1 : 0;
  if (!g) return;
  const n = 2 ** g, b = L.bar, tall = L.id === 'tall', s = 0.66 * unit(L) * (tall ? 0.72 : 1) * Math.max(0.01, E.out3(clamp((t - G[1].t - 0.088) / 0.16)));
  c.save(); c.translate(b.x + (tall ? 26 : -4), b.y + (tall ? 2 : 3)); c.rotate((-10 * Math.PI) / 180); c.scale(s, s);
  c.lineWidth = 6.3 / s; c.strokeStyle = INK; c.stroke(EDGE_);
  c.fillStyle = '#ffc83d'; c.fill(EDGE_);
  c.save(); c.clip(EDGE_); c.fillStyle = '#eda92a'; c.fillRect(-200, -200, 400, 400); c.translate(-4, -13); c.fillStyle = '#ffc83d'; c.fill(EDGE_); c.restore();
  const col = INK;
  /* 两位数：叉和数字都小一号，整体仍居中 */
  const two = n > 9, [x0, x1, y0, y1] = two ? [-93, -61, -11, 21] : [-82, -38, -18, 26];
  c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.moveTo(x1, y0); c.lineTo(x0, y1); c.lineWidth = two ? 16 : 19; c.strokeStyle = col; c.stroke();
  c.font = `800 ${two ? 118 : 146}px ${family}`; c.textAlign = 'center'; c.fillStyle = col; c.fillText(n, two ? 25 : 32, two ? 41 : 49);
  c.restore();
};
export const white = (c, L, v) => { if (v < 0.05) return; const b = L.bar; c.globalAlpha = v; RR(c, b.x + 3, b.y + 3, b.w - 6, b.h - 6, 18); c.fillStyle = '#fff'; c.fill(); c.globalAlpha = 1; };
