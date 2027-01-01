/* 白模：真 3D。白底、浅蓝暗面、墨线描边，和下面那台 Mac 的机身同一种材料；每件挑一个主色和一两个点缀上在大件上。从下往上一层层打印出来，切面发它的主色 */
import { C, E, HUE, clamp } from './sim.mjs';
const PHI = 0.36, CP = Math.cos(PHI), SP = Math.sin(PHI);
const rgb = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16) / 255);
const [AM, BL, CO, GR, MI, INK] = [C.amber, C.blue, C.coral, C.green, C.mint, C.ink].map(color => rgb(color.main));
const W = [1, 1, 1], P = [0.812, 0.871, 0.992], D = [0.11, 0.165, 0.333], L = [0.56, 0.71, 1];
/* ===== 模型：几种圆角基本形拼出来 ===== */
const BOX = 0, CYL = 1, TOR = 2;
const eul = (rx = 0, ry = 0, rz = 0) => {
  const [a, b, c, d, e, f] = [Math.cos(rx), Math.sin(rx), Math.cos(ry), Math.sin(ry), Math.cos(rz), Math.sin(rz)];
  return [c * e, -c * f, d, b * d * e + a * f, a * e - b * d * f, -b * c, b * f - a * d * e, a * d * f + b * e, a * c];
};
const mul = (A, B) => { const o = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o.push(A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]); return o; };
const app = (M, x, y, z) => [M[0] * x + M[1] * y + M[2] * z, M[3] * x + M[4] * y + M[5] * z, M[6] * x + M[7] * y + M[8] * z];
const prim = (m, p, core, r, o = {}) => ({ m, p, core, r, R: o.R ?? eul(o.rx, o.ry, o.rz), c: o.c ?? W });
const b = (x, y, z, w, h, d, o = {}) => { const r = Math.min(o.r ?? 3, w / 2, h / 2, d / 2); return prim(BOX, [x, y, z], [w / 2 - r, h / 2 - r, d / 2 - r], r, o); };
const cy = (x, y, z, R, h, o = {}) => { const r = Math.min(o.r ?? 2, R, h / 2); return prim(CYL, [x, y, z], [R - r, h / 2 - r, R - r], r, o); };
const sp = (x, y, z, r, o) => prim(BOX, [x, y, z], [0, 0, 0], r, o);
const to = (x, y, z, R, r, o) => prim(TOR, [x, y, z], [R, R, 0], r, o);
const rod = (p, q, r, o = {}) => {
  const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], l = Math.hypot(...d) || 1, u = d.map(v => v / l), a = Math.abs(u[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
  let s = [a[1] * u[2] - a[2] * u[1], a[2] * u[0] - a[0] * u[2], a[0] * u[1] - a[1] * u[0]]; const n = Math.hypot(...s); s = s.map(v => v / n);
  const f = [s[1] * u[2] - s[2] * u[1], s[2] * u[0] - s[0] * u[2], s[0] * u[1] - s[1] * u[0]];
  return prim(BOX, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2], [0, l / 2, 0], r, { ...o, R: [s[0], u[0], f[0], s[1], u[1], f[1], s[2], u[2], f[2]] });
};
const H = Math.PI / 2;
const disc = (x, y, z, r, c) => cy(x, y, z, r, 6, { rx: H, c });
const line = (x, y, z, w, h, c) => b(x, y, z, w, h, 5, { c });
const stroke = (x, y, u, v, z, r, c) => rod([x, y, z], [u, v, z], r, { c });
const check = (x, y, z) => [
  disc(x, y, z, 26, GR),
  stroke(x - 13, y, x - 4, y - 9, z + 5, 4.5, W), stroke(x - 4, y - 9, x + 14, y + 11, z + 5, 4.5, W),
];
const foot = c => b(0, 6, 0, 105, 12, 44, { c, r: 6 });
/* 装配时只切高度。让手机、支架、活页环等轮廓在最小的分格里也能分开。 */
const models = {
  site: [
    b(0, 54, 0, 130, 106, 22, { r: 10 }), b(0, 96, 0, 130, 26, 23, { r: 9, c: BL }),
    ...[CO, AM, GR].map((c, i) => disc(i * 16 - 48, 97, 12, 6, c)),
    line(20, 97, 12, 60, 8, W), line(-29, 52, 12, 50, 42, BL),
    line(29, 64, 12, 46, 11, D), line(23, 46, 12, 34, 8, P),
    line(23, 25, 12, 36, 13, AM), line(-29, 19, 12, 47, 8, P),
  ],
  chart: [
    foot(W),
    ...[32, 54, 83].map((h, i) => b(i * 36 - 36, 10 + h / 2, 0, 28, h, 32, { c: [P, L, AM][i], r: 5 })),
    stroke(-54, 58, -17, 90, 14, 5, CO), stroke(-17, 90, 3, 79, 14, 5, CO),
    stroke(3, 79, 46, 121, 14, 5, CO), stroke(46, 121, 46, 98, 14, 5, CO), stroke(46, 121, 23, 121, 14, 5, CO),
  ],
  app: [
    b(0, 64, 0, 74, 128, 19, { r: 9, c: D }), b(0, 64, 9, 62, 116, 6, { c: MI }),
    line(0, 116, 13, 25, 6, D), disc(9, 88, 14, 14, AM),
    b(-5, 75, 17, 42, 14, 12, { r: 6 }), sp(-9, 81, 18, 10),
    ...[W, W, W].map((c, i) => b(i * 18 - 18, 39, 14, 14, 15, 7, { c })),
    line(0, 15, 13, 26, 5, W),
  ],
  slides: [
    b(6, 55, -13, 120, 78, 10, { rz: -0.11, c: AM }),
    b(-5, 49, -3, 120, 78, 10, { rz: 0.08 }),
    b(0, 40, 9, 128, 80, 14, { r: 7, c: rgb(HUE.slides.main) }),
    disc(-29, 40, 17, 25, W), line(-21, 48, 20, 16, 16, AM),
    line(27, 56, 17, 46, 11, W), line(27, 38, 17, 46, 7, W), line(20, 23, 17, 32, 7, W),
  ],
  pr: [
    b(-6, 57, 0, 94, 112, 20, { r: 10 }), line(-25, 58, 12, 10, 68, GR),
    stroke(17, 86, 17, 71, 13, 5, GR), stroke(17, 71, -25, 47, 13, 5, GR),
    ...[[-25, 90], [-25, 26], [17, 90]].flatMap(([x, y]) => [disc(x, y, 14, 13, GR), disc(x, y, 18, 6, W)]),
    ...check(33, 30, 20),
  ],
  report: [
    /* 两片纸压住斜放的方块，只露出右上角的三角折页。 */
    b(8, 94, 0, 38, 38, 13, { rz: H / 2, c: MI }),
    b(-22, 61, 0, 61, 119, 15, { r: 5 }), b(-9, 48, 0, 87, 93, 15, { r: 5 }),
    line(-22, 95, 9, 39, 10, D), line(-8, 77, 9, 66, 6, P), line(-16, 64, 9, 50, 6, P),
    ...[18, 28, 39].map((v, i) => line(-35 + i * 16, 16 + v / 2, 9, 11, v, [MI, AM, INK][i])),
    stroke(32, 34, 54, 9, 23, 8, D), disc(18, 52, 19, 24, P), to(18, 52, 22, 23, 5, { c: BL }),
    stroke(11, 55, 18, 62, 26, 3, W),
  ],
  test: [
    foot(rgb(HUE.test.main)), b(0, 25, 0, 26, 36, 16), b(0, 70, 0, 128, 85, 21, { r: 10 }),
    b(0, 70, 11, 115, 72, 5, { c: D }), stroke(-42, 91, -24, 74, 16, 5, MI),
    stroke(-24, 74, -42, 57, 16, 5, MI), line(-4, 55, 16, 23, 8, W), ...check(41, 42, 19),
  ],
  mail: [
    b(0, 43, 0, 124, 82, 23, { r: 9, c: BL }),
    b(0, 78, 9, 94, 72, 8, { rz: -0.07 }), line(-8, 98, 15, 57, 9, INK), line(0, 81, 15, 70, 7, P),
    b(0, 32, 15, 123, 60, 10, { c: BL }), stroke(-56, 66, 0, 30, 21, 5, W), stroke(0, 30, 56, 66, 21, 5, W),
    disc(0, 31, 24, 11, AM),
  ],
  deploy: [
    ...[11, 35].flatMap(y => [b(0, y, 0, 108, 21, 49, { r: 7, c: y === 11 ? D : INK }), disc(-38, y, 25, 5, GR), line(18, y, 25, 42, 6, W)]),
    sp(-32, 75, -3, 25), sp(2, 87, -3, 35), sp(34, 74, -3, 23), b(0, 65, -3, 91, 31, 38, { r: 15 }),
    stroke(0, 58, 0, 106, 36, 7, CO), stroke(-20, 86, 0, 106, 36, 7, CO), stroke(20, 86, 0, 106, 36, 7, CO),
  ],
  sheet: [
    b(-7, 57, 0, 105, 110, 17, { r: 8, c: GR }),
    ...Array.from({ length: 9 }, (_, i) => line(-39 + i % 3 * 32, 22 + Math.floor(i / 3) * 28, 10, 26, 22, i === 4 ? AM : W)),
    line(-18, 99, 10, 64, 7, W), b(33, 35, 22, 49, 67, 16, { r: 7, c: D }),
    line(33, 54, 31, 36, 14, MI), ...[W, W, W, AM].map((c, i) => line(24 + i % 2 * 18, i < 2 ? 33 : 16, 31, 13, 11, c)),
  ],
  login: [
    to(0, 86, 0, 32, 9, { c: L }), b(0, 39, 0, 98, 77, 41, { r: 13, c: AM }),
    disc(0, 47, 22, 13, D), line(0, 30, 22, 12, 22, D), ...check(39, 27, 29),
  ],
  calendar: [
    b(0, 53, -10, 112, 104, 13, { rx: 0.25, c: CO }), b(0, 53, 9, 112, 104, 19, { r: 9 }),
    b(0, 91, 9, 113, 31, 21, { r: 8, c: CO }),
    ...[-30, 30].map(x => to(x, 105, 6, 15, 6, { ry: H, c: D })),
    ...Array.from({ length: 6 }, (_, i) => line((i % 3 - 1) * 30, i < 3 ? 56 : 26, 20, 20, 18, i === 2 ? CO : P)),
  ],
};
/* ===== 渲染：先画一圈放大的墨色背面当描边，再用两档平色盖上 ===== */
const VS = `#version 300 es
layout(location=0) in vec3 a; layout(location=1) in vec3 n;
layout(location=2) in vec4 m0; layout(location=3) in vec4 m1; layout(location=4) in vec4 m2; layout(location=5) in vec4 co; layout(location=6) in vec4 cl; layout(location=7) in vec4 ex;
uniform mat4 V; uniform float ol; out vec3 N, C; out vec2 G; out float Y; flat out vec3 Q;
void main(){ vec3 p = a * co.xyz + n * co.w;
 vec4 h = vec4(p, 1.); vec3 X = vec3(dot(m0, h), dot(m1, h), dot(m2, h)); N = normalize(vec3(dot(m0.xyz, n), dot(m1.xyz, n), dot(m2.xyz, n))); X += N * ol * ex.z; C = cl.rgb; G = ex.xy; Q = vec3(floor(ex.w / 65536.), floor(mod(ex.w, 65536.) / 256.), mod(ex.w, 256.)) / 255.; Y = X.y;
 gl_Position = V * vec4(X, 1.); }`;
const FS = `#version 300 es
precision highp float; in vec3 N, C; in vec2 G; in float Y; flat in vec3 Q; uniform float ol; out vec4 o;
void main(){ if (Y > G.x) discard; if (ol > 0.) { o = vec4(.216, .231, .275, 1.); return; }
 if (!gl_FrontFacing) { o = vec4(Q, 1.); return; }
 float d = dot(normalize(N), normalize(vec3(-.5, .74, .62))), w = fwidth(d) + .004;
 /* 白的地方暗下去偏蓝；上了颜色的地方暗下去仍是自己的颜色，不发灰 */
 float sat = max(C.r, max(C.g, C.b)) - min(C.r, min(C.g, C.b)); vec3 sh = C * mix(vec3(.772, .843, .984), vec3(.87, .76, .84), smoothstep(.05, .45, sat)); vec3 c = mix(sh, C, smoothstep(.30 - w, .30 + w, d));
 o = vec4(c, 1.); }`;
let gl, cv, prog, U = {}, mesh = [], dead = false;
const rested = new Map();
const mkMesh = (pos, idx) => {
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const v = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, v); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), gl.STATIC_DRAW);
  for (const [i, o] of [[0, 0], [1, 12]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, o); }
  const e = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, e); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
  const ib = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ib);
  for (let i = 0; i < 6; i++) { gl.enableVertexAttribArray(2 + i); gl.vertexAttribPointer(2 + i, 4, gl.FLOAT, false, 96, i * 16); gl.vertexAttribDivisor(2 + i, 1); }
  gl.bindVertexArray(null);
  return { vao, ib, n: idx.length, list: [] };
};
/* 一圈截面绕一圈：anchor + normal */
const grid = (nu, nv, f, wrapU, wrapV) => {
  const pos = [], idx = [];
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) pos.push(...f(i / nu, j / nv));
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const p = i * (nv + 1) + j, q = p + nv + 1; idx.push(p, q, p + 1, q, q + 1, p + 1); }
  return [pos, idx];
};
const lathe = seg => {
  /* 从底心到顶心的侧影 */
  const pr = [[0, -1, 0, -1]], F = 5;
  for (let i = 0; i <= F; i++) { const a = -H + (i / F) * H; pr.push([1, -1, Math.cos(a), Math.sin(a)]); }
  for (let i = 0; i <= F; i++) { const a = (i / F) * H; pr.push([1, 1, Math.cos(a), Math.sin(a)]); }
  pr.push([0, 1, 0, 1]);
  const pos = [], idx = [], np = pr.length;
  for (let s = 0; s < seg; s++) for (const e of [0, 1]) {
    const th = ((s + e) / seg) * Math.PI * 2;
    for (const [ar, ay, nr, ny] of pr) pos.push(ar * Math.cos(th), ay, ar * Math.sin(th), nr * Math.cos(th), ny, nr * Math.sin(th));
  }
  for (let s = 0; s < seg; s++) for (let j = 0; j < np - 1; j++) { const p = s * 2 * np + j, q = p + np; idx.push(p, p + 1, q, q, p + 1, q + 1); }
  return [pos, idx];
};
const cube = () => {
  /* 圆角方块：把球面按八个角推开 */
  const nu = 24, nv = 16, us = [], vs = [];
  for (let q = 0; q < 4; q++) for (let i = 0; i <= nu / 4; i++) us.push([q, (q + i / (nu / 4)) * H]);
  for (let q = 0; q < 2; q++) for (let i = 0; i <= nv / 2; i++) vs.push([q, -H + (q + i / (nv / 2)) * H]);
  const pos = [], idx = [];
  us.push([0, Math.PI * 2]);
  for (const [qu, u] of us) for (const [qv, v] of vs) pos.push(qu === 0 || qu === 3 ? 1 : -1, qv ? 1 : -1, qu < 2 ? 1 : -1, Math.cos(v) * Math.cos(u), Math.sin(v), Math.cos(v) * Math.sin(u));
  const m = vs.length;
  for (let i = 0; i < us.length - 1; i++) for (let j = 0; j < m - 1; j++) { const p = i * m + j, q = p + m; idx.push(p, p + 1, q, q, p + 1, q + 1); }
  /* 上下两个盖 */
  for (const s of [-1, 1]) { const k = pos.length / 6; for (const [x, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) pos.push(x, s, z, 0, s, 0); idx.push(...(s > 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]).map(i => i + k)); }
  return [pos, idx];
};
const init = () => {
  cv = document.createElement('canvas');
  gl = cv.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
  if (!gl) { dead = true; return; }
  const sh = (k, s) => { const o = gl.createShader(k); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(o)); return o; };
  prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) console.error(gl.getProgramInfoLog(prog));
  for (const u of ['V', 'ol']) U[u] = gl.getUniformLocation(prog, u);
  mesh = [mkMesh(...cube()), mkMesh(...lathe(28)), mkMesh(...grid(40, 10, (u, v) => { const a = u * Math.PI * 2, q = v * Math.PI * 2; return [Math.cos(a), Math.sin(a), 0, Math.cos(q) * Math.cos(a), Math.cos(q) * Math.sin(a), Math.sin(q)]; }))];
};
export const fit = V => {
  cv || init();
  if (dead) return;
  const { vw, H, dpr } = V.v;
  cv.width = Math.round(vw * dpr); cv.height = Math.round(H * dpr);
  rested.clear();
};
const FACE = {
  site: -0.36, chart: 0.32, app: -0.35, slides: 0.3, pr: -0.28, report: 0.26,
  test: -0.36, mail: 0.35, deploy: -0.34, sheet: 0.31, login: -0.38, calendar: 0.35,
};
const put = (key, x, sy, k, yaw, cut, tilt = 0, sq = 1, z = 0) => {
  const Y = [Math.cos(yaw), 0, Math.sin(yaw), 0, 1, 0, -Math.sin(yaw), 0, Math.cos(yaw)], A = tilt ? mul(eul(0, 0, tilt), Y) : Y, y0 = (z * SP - sy) / CP;
  const hue = parseInt(HUE[key].main.slice(1), 16);
  const outline = 0.7 * (0.45 + 0.55 * k);
  for (const p of models[key]) {
    const { p: q, R } = p;
    const w = app(A, q[0] * k, q[1] * k * sq, q[2] * k), M = mul(A, R);
    mesh[p.m].list.push(M[0], M[1], M[2], w[0] + x, M[3], M[4], M[5], w[1] + y0, M[6], M[7], M[8], w[2] + z, p.core[0] * k, p.core[1] * k, p.core[2] * k, p.r * k, p.c[0], p.c[1], p.c[2], 1, y0 + cut * k, 0, outline, hue);
  }
};
const flush = (c, V) => {
  const { vw, H: hh, k, ox, oy, dpr } = V.v, sx = (2 * k) / vw, sy = (2 * k) / hh, dz = 1 / 4000;
  gl.viewport(0, 0, cv.width, cv.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.useProgram(prog); gl.enable(gl.DEPTH_TEST);
  gl.uniformMatrix4fv(U.V, false, [sx, 0, 0, 0, 0, sy * CP, -SP * dz, 0, 0, -sy * SP, -CP * dz, 0, (2 * ox) / vw - 1, 1 - (2 * oy) / hh, 0, 1]);
  for (const m of mesh) if (m.list.length) { gl.bindBuffer(gl.ARRAY_BUFFER, m.ib); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.list), gl.DYNAMIC_DRAW); }
  const all = () => { for (const m of mesh) if (m.list.length) { gl.bindVertexArray(m.vao); gl.drawElementsInstanced(gl.TRIANGLES, m.n, gl.UNSIGNED_SHORT, 0, m.list.length / 24); } };
  gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT); gl.uniform1f(U.ol, 2.7); all();
  gl.disable(gl.CULL_FACE); gl.uniform1f(U.ol, 0); all();
  gl.bindVertexArray(null);
  for (const m of mesh) m.list.length = 0;
  c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(cv, 0, 0); c.restore();
};
export const live = (c, S, V) => {
  if (dead) return;
  for (const o of S.live) {
    c.beginPath(); c.ellipse(o.x, o.y - 6, 60 * o.mk, 15 * o.mk, 0, 0, 7); c.fillStyle = HUE[o.j.w].tint; c.fill();
    const u = clamp(o.b / 0.72), q = clamp(o.done / 0.13);
    put(o.j.w, o.x, o.y - 8, 0.94 * o.mk, FACE[o.j.w] - (1 - E.out3(u)) * 5, u >= 1 ? 1e4 : 3 + E.out2(u) * 128, 0, 1 - 0.1 * q, -140 * o.back);
  }
  if (S.live.length) flush(c, V);
};
/* 箱里的都落稳以后只跟着带子平移，样子不再变：整箱先原样画好一张，前后遮挡都在里面，以后装着同样几件的箱子贴这张。
   横向按 1/4 个设备像素各存一格，贴的时候对齐整像素，边缘和现画的一样清楚，走得也一样匀。
   落下 STILL 秒后，剩下的起伏不到 1/8 个设备像素，当作落稳 */
const LAND = 0.34, STILL = 0.2, STEP = 4, KEEP = 100;
const rest = (c, V, x, list) => {
  const { vw, H: hh, k: K, ox, oy } = V.v, { y: floor, k } = V.L.belt, rx = cv.width / vw, ry = cv.height / hh;
  const q = Math.round((ox + x * K) * rx * STEP), X = Math.floor(q / STEP), y = (oy + floor * K) * ry, Y = Math.floor(y);
  const half = Math.ceil((84 * k + 17) * K * rx), up = Math.ceil((150 * k + 29) * K * ry), w = 2 * half, h = up + Math.ceil(24 * k * K * ry);
  const key = list.map(o => o.j.w + o.z).join();
  let m = rested.get(key);
  if (!m) {
    m = document.createElement('canvas'); m.width = w * STEP; m.height = h;
    for (let i = 0; i < STEP; i++) for (const o of list) put(o.j.w, ((w * i + half + i / STEP) / rx - ox) / K + o.dx, ((up + y - Y) / ry - oy) / K + o.by + 2 - floor, k, FACE[o.j.w], 1e4, 0, 1, o.z);
    flush(m.getContext('2d'), V);
    rested.set(key, m);
    /* 默认演示用不到这么多；访客一直换着花样派活时，最早的先丢 */
    if (rested.size > KEEP) rested.delete(rested.keys().next().value);
  }
  c.drawImage(m, w * (q - X * STEP), 0, w, h, X - half, Y - up, w, h);
};
/* 落稳的箱子先贴；还有东西在动、或者正有产物从面前落下来的箱子整箱现画，和飞着的一起，前后由 z 分 */
export const out = (c, S, V) => {
  if (dead) return;
  const full = new Map(), moving = [], { y: floor, k } = V.L.belt;
  const near = x => S.out.some(o => o.fy + 70 * o.fk > floor - 150 * k - 29 && Math.abs(o.fx - x) < 84 * (k + o.fk) + 21);
  for (const o of S.goods) full.has(o.x) ? full.get(o.x).push(o) : full.set(o.x, [o]);
  c.save(); c.setTransform(1, 0, 0, 1, 0, 0);
  for (const [x, list] of full) list.every(o => o.on >= STILL) && !near(x) ? rest(c, V, x, list) : moving.push(...list);
  c.restore();
  for (const o of moving) put(o.j.w, o.x + o.dx, o.by + E.spring(clamp(o.on / LAND)) * 2, o.k, FACE[o.j.w], 1e4, 0, 1, o.z);
  for (const o of S.out) put(o.j.w, o.fx, o.fy + 46 * o.fk, o.fk, FACE[o.j.w], 1e4, 0, 1, o.z);
  if (moving.length + S.out.length) flush(c, V);
};
