/* 小猫的立体骨架：所有部件是 3D 球，投影后取凸包，合成一张纯色剪影 */
const Rig = (() => {
  const TAU = Math.PI * 2,
    CAM = 0.42; // 俯视角
  const THEME = {
    body: '#0B0B0E',
    line: '#3E4452',
    eye: '#2E8EFF',
    lap: '#C9D0DC',
    lapD: '#AEB7C6',
    edge: '#FFFFFF',
    shadow: '#2A3346',
    tongue: '#FF8298',
  };
  const lerp = (a, b, t) => a + (b - a) * t,
    clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ss = t => {
    t = clamp(t, 0, 1);
    return t * t * (3 - 2 * t);
  };

  /* 基准姿势：f 前后 / u 高度 / r 左右 */
  const STAND = {
    hf: -42,
    hu: 62,
    hr: 31,
    arch: 1,
    cf: 28,
    cu: 63,
    cr: 30,
    tl: 1,
    tr: 1,
    kf: 50,
    ku: 114,
    hp: 0,
    hy: 0,
    hl: 0,
    flf: 33,
    flu: 12,
    flr: -17,
    frf: 33,
    fru: 12,
    frr: 17,
    blf: -48,
    blu: 12,
    blr: -19,
    brf: -48,
    bru: 12,
    brr: 19,
    tp: 1.86,
    tc: -0.02,
    ty: 0,
    tw: 0,
    tb: 0.95,
    tk: 1.15,
    roll: 0,
    lift: 0,
    k: 0,
    sq: 0,
    tq: 0,
    ear: 0,
    earL: 0,
    earR: 0,
    open: 1,
    pup: 0.42,
    mouth: 0,
    pad: 0,
    cover: 0,
  };
  const P = o => ({ ...STAND, ...o });
  const POSE = {
    stand: STAND,
    sit: P({
      tl: 1.32,
      tb: 0,
      tk: 0,
      hf: -22,
      hu: 36,
      hr: 37,
      arch: 6,
      cf: 12,
      cu: 66,
      cr: 29,
      kf: 24,
      ku: 118,
      flf: 26,
      frf: 26,
      flr: -13,
      frr: 13,
      blf: 6,
      brf: 6,
      blr: -34,
      brr: 34,
      tp: 3.42,
      tc: 0,
      ty: 0.15,
      tw: 0.4,
    }),
    loaf: P({
      tl: 1.2,
      tb: 0,
      tk: 0,
      hf: -32,
      hu: 35,
      hr: 36,
      arch: 3,
      cf: 20,
      cu: 38,
      cr: 34,
      kf: 40,
      ku: 80,
      flf: 44,
      frf: 44,
      flr: -15,
      frr: 15,
      blf: -20,
      brf: -20,
      blr: -34,
      brr: 34,
      tp: 3.42,
      tc: 0,
      ty: 0.15,
      tw: 0.4,
      open: 0.75,
    }),
    sleep: P({
      tl: 0.94,
      tr: 0.78,
      tb: 0,
      tk: 0,
      hf: -34,
      hu: 35,
      hr: 36,
      arch: 2,
      cf: 22,
      cu: 32,
      cr: 31,
      kf: 58,
      ku: 47,
      hp: -0.3,
      hl: 0.1,
      flf: 50,
      frf: 44,
      flr: -6,
      frr: 14,
      blf: -8,
      brf: -8,
      blr: -10,
      brr: 20,
      tp: 3.5,
      tc: 0,
      ty: -0.12,
      tw: 0,
      k: 0.024,
      ear: 0.2,
      open: 0,
    }),
    crouch: P({
      tb: 0.2,
      tk: -1.0,
      hf: -40,
      hu: 46,
      hr: 30,
      arch: -3,
      cf: 26,
      cu: 33,
      cr: 27,
      kf: 56,
      ku: 66,
      hp: 0.06,
      flf: 52,
      frf: 44,
      blf: -36,
      brf: -46,
      tp: 2.5,
      tc: 0.03,
      ear: 0.12,
      pup: 0.95,
    }),
    stretch: P({
      tb: 0.8,
      tk: 0.9,
      hf: -34,
      hu: 64,
      hr: 29,
      arch: -9,
      cf: 26,
      cu: 31,
      cr: 27,
      kf: 50,
      ku: 60,
      hp: 0.12,
      flf: 92,
      frf: 88,
      flr: -17,
      frr: 17,
      blf: -42,
      brf: -42,
      tp: 1.55,
      tc: 0.12,
      ear: 0.3,
      open: 0,
    }),
    rear: P({
      tb: 0.2,
      tk: -0.9,
      hf: -22,
      hu: 46,
      hr: 36,
      arch: 2,
      cf: 4,
      cu: 86,
      cr: 30,
      kf: 16,
      ku: 136,
      hp: 0.1,
      flf: 84,
      flu: 110,
      flr: -62,
      frf: 78,
      fru: 100,
      frr: 70,
      blf: -14,
      brf: -14,
      blr: -24,
      brr: 24,
      tp: 2.6,
      tc: -0.1,
      pup: 1,
      pad: 1,
    }),
    pounce: P({
      tb: 0.5,
      tk: -0.7,
      hf: -44,
      hu: 58,
      hr: 29,
      arch: 0,
      cf: 30,
      cu: 38,
      cr: 27,
      kf: 58,
      ku: 72,
      flf: 72,
      frf: 72,
      flr: -16,
      frr: 16,
      blf: -54,
      brf: -54,
      tp: 1.9,
      tc: 0.12,
      pup: 1,
    }),
  };
  const KEYS = Object.keys(STAND);
  const mix = (a, b, t) => {
    const o = {};
    for (const k of KEYS) o[k] = lerp(a[k], b[k], t);
    return o;
  };

  /* 球的凸包（支撑函数采样），绕向一致，可直接合并 */
  function hull(path, cs, n = 44, sy = 1) {
    let first = true;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU,
        cx = Math.cos(a),
        cy = Math.sin(a);
      let m = -1e9,
        b = null;
      for (const c of cs) {
        const s = c[0] * cx + c[1] * cy + c[2];
        if (s > m) {
          m = s;
          b = c;
        }
      }
      const x = b[0] + b[2] * cx,
        y = (b[1] + b[2] * cy) * sy;
      if (first) {
        path.moveTo(x, y);
        first = false;
      } else path.lineTo(x, y);
    }
    path.closePath();
  }

  const TAILN = 18,
    TAILL = 7.2;
  /* 粗尾巴：从头到尾差不多一样粗，尾端是圆的 */
  const TAILW = { root: 13, tip: 12, len: 7.5 };
  const tailR = u => lerp(TAILW.root, TAILW.tip, ss(u));
  function tailRest(p, mus) {
    const o = [];
    for (let i = 0; i < TAILN; i++) {
      const u = i / (TAILN - 1),
        j = u * 9,
        s = mus ? mus(u) : [0, 0],
        Q = lerp(lerp(2.75, 1.75, ss(u / 0.3)), 0.55, ss((u - 0.26) / 0.16)) + 4.5 * clamp((u - 0.42) / 0.58, 0, 1),
        e = p.tq * Q + (1 - p.tq) * (p.tp + p.tc * j * (1 + j * 0.05) + p.tb * (1 - ss(u / 0.36)) + p.tk * ss((u - 0.42) / 0.58)) + s[1],
        fl = Math.abs(Math.cos(e));
      o.push([e, p.ty + p.tw * j + s[0] * fl, s[0] * (1 - fl)]);
    }
    return o;
  }
  function solve(p, o = {}) {
    const yaw = o.yaw || 0,
      cam = o.cam ?? CAM,
      ca = Math.cos(cam),
      sa = Math.sin(cam),
      pit = o.pitch || 0,
      hs = o.hs || 1;
    const k = p.k + (o.bend || 0),
      CU = 46;
    const cy = Math.cos(yaw),
      syw = Math.sin(yaw),
      cp = Math.cos(pit),
      sp = Math.sin(pit),
      cr = Math.cos(p.roll),
      sr = Math.sin(p.roll);
    const sqU = 1 - p.sq,
      sqR = 1 + p.sq * 0.55;
    // 方向变换（不含弯曲）
    const dir = (f, u, r) => {
      let f1 = f * cp - u * sp,
        u1 = f * sp + u * cp;
      const u2 = u1 * cr - r * sr,
        r2 = u1 * sr + r * cr;
      return [f1 * cy - r2 * syw, u2, f1 * syw + r2 * cy];
    };
    const bend = (f, r) => {
      if (Math.abs(k) < 1e-4) return [f, r, 0];
      const a = k * f,
        R = 1 / k;
      return [Math.sin(a) * (R - r), R - Math.cos(a) * (R - r), a];
    };
    const pt = (f, u, r) => {
      const b = bend(f, r * sqR);
      const d = dir(b[0], u * sqU - CU, b[1]);
      d[1] += CU;
      return d;
    };
    const pf = (f, u, r) => {
      let F = f,
        R = r * sqR;
      if (Math.abs(p.k) > 1e-4) {
        const q = p.k * f,
          z = 1 / p.k;
        F = Math.sin(q) * (z - R);
        R = z - Math.cos(q) * (z - R);
      }
      const d = dir(F, u * sqU - CU, R);
      d[1] += CU;
      return d;
    };
    const all = [];
    const S = (q, r) => {
      const s = [q[0], q[1], q[2], r];
      all.push(s);
      return s;
    };
    const parts = { body: [], tail: [], head: [], legs: {} };
    // 躯干
    const N = 4,
      sp5 = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      sp5.push(S(pt(lerp(p.hf, p.cf, t), lerp(p.hu, p.cu, t) + p.arch * 4 * t * (1 - t), 0), lerp(p.hr, p.cr, t) - 4.5 * 4 * t * (1 - t)));
    }
    for (let i = 0; i < N; i++) parts.body.push([sp5[i], sp5[i + 1]]);
    // 头
    const hb = bend(p.kf, 0),
      hc = S(pt(p.kf, p.ku, 0), 1);
    all.pop();
    const hy = p.hy + hb[2] + (o.lookYaw || 0),
      fc = Math.sin(yaw + hy),
      hp = p.hp + (o.lookPitch || 0) + (o.comp === 0 ? 0 : (0.06 + 0.2 * fc) * Math.cos(p.roll)),
      hl = p.hl;
    const cY = Math.cos(hy),
      sY = Math.sin(hy),
      cP = Math.cos(hp),
      sP = Math.sin(hp),
      cL = Math.cos(hl),
      sL = Math.sin(hl);
    // 头部坐标 x 右 y 上 z 前
    const hd = (x, y, z) => {
      const x1 = x * cL + y * sL,
        y1 = -x * sL + y * cL;
      const z2 = z * cP - y1 * sP,
        y2 = z * sP + y1 * cP;
      return dir(z2 * cY - x1 * sY, y2, z2 * sY + x1 * cY);
    };
    const hpnt = (x, y, z) => {
      const d = hd(x * hs, y * hs, z * hs);
      return [hc[0] + d[0], hc[1] + d[1], hc[2] + d[2]];
    };
    const H = (x, y, z, r) => S(hpnt(x, y, z), r * hs);
    // 头骨：一整颗椭球（内椭球 + 固定半径），任何角度轮廓都是连续圆弧；下半边略宽，脸颊更饱满
    const skull = [],
      R0 = 34;
    for (let la = -90; la <= 90; la += 15) {
      const a = (la * Math.PI) / 180,
        m = Math.abs(la) === 90 ? 1 : 16;
      for (let i = 0; i < m; i++) {
        const b = (i / m) * TAU,
          y = Math.sin(a);
        skull.push(H(Math.cos(a) * Math.cos(b) * 33 * (1 - 0.07 * y), y * 23 + 1, Math.cos(a) * Math.sin(b) * 19, R0));
      }
    }
    parts.head.push(skull);
    parts.skullE = { c: hpnt(0, 1, 0), ax: [hd(33 * hs, 0, 0), hd(0, 23 * hs, 0), hd(0, 0, 19 * hs)], R: R0 * hs };
    for (const s of [-1, 1]) {
      const e = clamp(p.ear + (s < 0 ? p.earL : p.earR), -0.3, 1.2);
      const tx = lerp(47, 72, e),
        ty = lerp(80, 36, e),
        tz = lerp(-7, -32, Math.max(0, e));
      const b1 = H(s * 13, 38, 9, 5.4),
        b2 = H(s * 58, 8, 8, 5.4),
        b3 = H(s * 37, 20, -30, 5.4);
      parts.head.push([b1, b2, b3, H(s * tx, ty, tz, 5.4)]);
    }
    const neck = S([lerp(sp5[N][0], hc[0], 0.62), lerp(sp5[N][1], hc[1], 0.62), lerp(sp5[N][2], hc[2], 0.62)], 25);
    parts.body.push([sp5[N], neck]);
    // 腿
    const leg = (n, front, s) => {
      const F = p[n + 'f'],
        U = p[n + 'u'],
        R = p[n + 'r'];
      const tf = front ? p.cf + 3 : p.hf - 1,
        tu = (front ? p.cu : p.hu) - (front ? 8 : 7),
        tr = s * (front ? 12 : 14);
      const L = front ? 50 : 50,
        d = Math.hypot(F - tf, U - tu, R - tr),
        slack = Math.max(0, L - d) * 0.62;
      const mf = (tf + F) / 2 + (front ? -slack * 0.55 : slack),
        mu = Math.max(12, (tu + U) / 2 + slack * 0.15),
        mr = (tr + R) / 2 + s * slack * 0.2;
      const cv = front && U > 60 ? p.cover : 0,
        top = S(pt(tf, tu + cv * 4, tr), front ? lerp(20, 13, cv) : 26),
        mid = S(pt(mf, mu, mr), front ? lerp(12.5, 11, cv) : 14),
        paw = S(pf(F, Math.max(U, -60), R), 10.5 + cv * 4);
      // 爪尖：着地朝前，抬起顺着腿
      const g = clamp((U - 14) / 34, 0, 1),
        lx = (F - mf) / (d * 0.5 + 1),
        lu = (U - mu) / (d * 0.5 + 1);
      const toe = S(pf(F + lerp(7, lx * 8, g), U + lerp(-1, lu * 8, g), R), 11 + cv * 4.5);
      parts.legs[n] = {
        h: [
          [top, mid],
          [mid, paw],
          [paw, toe],
        ],
        toe,
        paw,
        mid,
        top,
        dir: dir(
          ...(() => {
            const l = Math.hypot(F - mf, U - mu) || 1;
            return [Math.max(0.2, (F - mf) / l), 0.25 + ((U - mu) / l) * 0.3, 0];
          })(),
        ),
        up: g,
      };
    };
    leg('fl', 1, -1);
    leg('fr', 1, 1);
    leg('bl', 0, -1);
    leg('br', 0, 1);
    // 尾巴
    // 尾巴：按每节角度往后接；只跟尾根走，不吃身体转弯时的弯曲
    const NT = TAILN,
      tk0 = 1 - (o.tuck || 0),
      L = TAILW.len * p.tl * lerp(0.12, 1, tk0),
      A = o.tail || tailRest(p),
      rad = i => lerp(5, tailR(i / NT), tk0) * p.tr;
    let tf = p.hf - p.hr * 0.72,
      tu = p.hu + p.hr * 0.32,
      tr = 0;
    const kb = (f, u, r) => {
      let F = f,
        R = r * sqR;
      if (Math.abs(p.k) > 1e-4) {
        const q = p.k * f,
          z = 1 / p.k;
        F = Math.sin(q) * (z - r);
        R = z - Math.cos(q) * (z - r);
      }
      const d = dir(F, u * sqU - CU, R);
      d[1] += CU;
      return d;
    };
    const r0 = pt(tf, tu, tr),
      b0 = kb(tf, tu, tr),
      tp = [[...r0, rad(0)]];
    for (let i = 1; i <= NT; i++) {
      const [e, y, la] = A[i - 1],
        cl = Math.cos(la);
      tf += Math.cos(e) * Math.cos(y) * L * cl;
      tu += Math.sin(e) * L * cl;
      tr += (-Math.cos(e) * Math.sin(y) * cl + Math.sin(la)) * L;
      if (!p.roll && !pit) tu = Math.max(tu, 7 + (rad(i) - 7) * 0.8);
      const q = kb(tf, tu, tr);
      tp.push([q[0] - b0[0] + r0[0], q[1] - b0[1] + r0[1], q[2] - b0[2] + r0[2], rad(i)]);
    }
    for (const q of tp) all.push(q);
    for (let i = 1; i < tp.length; i++) parts.tail.push([tp[i - 1], tp[i]]);
    // 翻滚时自动贴地
    let dy = p.lift;
    if (Math.abs(p.roll) > 0.02 || Math.abs(pit) > 0.02) {
      let m = 1e9;
      for (const s of all) m = Math.min(m, s[1] - s[3]);
      const w = Math.min(1, Math.max(Math.abs(p.roll), Math.abs(Math.sin(pit / 2)) * 3));
      dy -= m * w;
    }
    const pr = q => [q[0], -(q[1] + dy) * ca + q[2] * sa];
    return { p, o, parts, all, pr, hc, hd, hs, hpnt, ca, sa, dy, dir, depth: q => q[2] * ca + q[1] * sa, tip: tp[NT] };
  }

  /* 把投影后的部件融成一条连续轮廓：局部距离场 → 平滑并集 → 等值线 */
  const ST = 2.5;
  let bufA = new Float32Array(0),
    bufB = bufA,
    bufT = bufA;
  const smin = (a, b, k) => {
    const h = k - Math.abs(a - b);
    return h > 0 ? Math.min(a, b) - (h * h) / (4 * k) : Math.min(a, b);
  };
  function curve(q, n) {
    const o = [];
    for (let i = 0; i < q.length - 1; i++) {
      const a = q[Math.max(0, i - 1)],
        b = q[i],
        c = q[i + 1],
        d = q[Math.min(q.length - 1, i + 2)];
      for (let k = 0; k < n; k++) {
        const t = k / n,
          t2 = t * t,
          t3 = t2 * t;
        o.push(
          [0, 1, 2].map(
            j => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t2 + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t3),
          ),
        );
      }
    }
    o.push(q.at(-1));
    return o;
  }
  function blend(sk, ears, torso, limbs) {
    let x0 = 1e9,
      y0 = 1e9,
      x1 = -1e9,
      y1 = -1e9;
    const eat = (x, y, r) => {
      x0 = Math.min(x0, x - r);
      y0 = Math.min(y0, y - r);
      x1 = Math.max(x1, x + r);
      y1 = Math.max(y1, y + r);
    };
    eat(sk.x, sk.y, Math.max(sk.a, sk.b));
    for (const e of ears.flat()) for (const v of e.p) eat(v[0], v[1], e.r);
    for (const c of [torso, ...limbs.map(l => l.c)]) for (const v of c) eat(...v);
    const PAD = 9;
    x0 -= PAD;
    y0 -= PAD;
    const W = Math.ceil((x1 + PAD - x0) / ST) + 1,
      H = Math.ceil((y1 + PAD - y0) / ST) + 1,
      N = W * H;
    if (bufA.length < N) {
      bufA = new Float32Array(N * 1.4);
      bufB = new Float32Array(N * 1.4);
      bufT = new Float32Array(N * 1.4);
    }
    const A = bufA,
      B = bufB,
      T = bufT;
    A.fill(99, 0, N);
    B.fill(99, 0, N);
    const box = (ax, ay, bx, by, r) => {
      const m = r + 14;
      return [
        Math.max(0, ((Math.min(ax, bx) - m - x0) / ST) | 0),
        Math.max(0, ((Math.min(ay, by) - m - y0) / ST) | 0),
        Math.min(W - 1, Math.ceil((Math.max(ax, bx) + m - x0) / ST)),
        Math.min(H - 1, Math.ceil((Math.max(ay, by) + m - y0) / ST)),
      ];
    };
    const chain = (D, c) => {
      let u = [W, H, 0, 0];
      for (let i = 1; i < c.length; i++) {
        const [ax, ay, ar] = c[i - 1],
          [bx, by, br] = c[i],
          dx = bx - ax,
          dy = by - ay,
          l = dx * dx + dy * dy || 1e-6,
          b = box(ax, ay, bx, by, Math.max(ar, br));
        u = [Math.min(u[0], b[0]), Math.min(u[1], b[1]), Math.max(u[2], b[2]), Math.max(u[3], b[3])];
        for (let j = b[1]; j <= b[3]; j++) {
          const py = y0 + j * ST - ay;
          for (let i2 = b[0]; i2 <= b[2]; i2++) {
            const px = x0 + i2 * ST - ax;
            let t = (px * dx + py * dy) / l;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const ex = px - dx * t,
              ey = py - dy * t,
              d = Math.sqrt(ex * ex + ey * ey) - ar - (br - ar) * t,
              q = j * W + i2;
            if (d < D[q]) D[q] = d;
          }
        }
      }
      return u;
    };
    chain(A, torso);
    for (const l of limbs) {
      T.fill(99, 0, N);
      const u = chain(T, l.c);
      for (let j = u[1]; j <= u[3]; j++)
        for (let i = u[0]; i <= u[2]; i++) {
          const q = j * W + i;
          A[q] = smin(A[q], T[q], l.k);
        }
    }
    // 头：椭圆 + 耳朵
    const c = Math.cos(sk.t),
      sn = Math.sin(sk.t);
    for (let j = 0; j < H; j++)
      for (let i = 0; i < W; i++) {
        const px = x0 + i * ST - sk.x,
          py = y0 + j * ST - sk.y,
          u = (px * c + py * sn) / sk.a,
          v = (-px * sn + py * c) / sk.b,
          k0 = Math.hypot(u, v),
          k1 = Math.hypot(u / sk.a, v / sk.b);
        B[j * W + i] = k1 < 1e-6 ? -Math.min(sk.a, sk.b) : (k0 * (k0 - 1)) / k1;
      }
    for (const g3 of ears) {
      const T3 = bufT;
      let U = [W, H, 0, 0];
      T3.fill(99, 0, N);
      for (const e of g3) {
        const [p, q, w] = e.p,
          b = [Math.min(p[0], q[0], w[0]), Math.min(p[1], q[1], w[1]), Math.max(p[0], q[0], w[0]), Math.max(p[1], q[1], w[1])],
          u = box(b[0], b[1], b[2], b[3], e.r),
          E = [
            [p, q],
            [q, w],
            [w, p],
          ],
          sg = Math.sign((q[0] - p[0]) * (w[1] - p[1]) - (q[1] - p[1]) * (w[0] - p[0])) || 1;
        for (let j = u[1]; j <= u[3]; j++)
          for (let i = u[0]; i <= u[2]; i++) {
            const X = x0 + i * ST,
              Y = y0 + j * ST;
            let m = 1e9,
              inn = true;
            for (const [a, z] of E) {
              const dx = z[0] - a[0],
                dy = z[1] - a[1],
                px = X - a[0],
                py = Y - a[1];
              let t = (px * dx + py * dy) / (dx * dx + dy * dy || 1e-6);
              t = t < 0 ? 0 : t > 1 ? 1 : t;
              m = Math.min(m, (px - dx * t) ** 2 + (py - dy * t) ** 2);
              if ((dx * py - dy * px) * sg < 0) inn = false;
            }
            const d = (inn ? -1 : 1) * Math.sqrt(m) - e.r,
              k = j * W + i;
            if (d < T3[k]) T3[k] = d;
          }
        U = [Math.min(U[0], u[0]), Math.min(U[1], u[1]), Math.max(U[2], u[2]), Math.max(U[3], u[3])];
      }
      for (let j = U[1]; j <= U[3]; j++)
        for (let i = U[0]; i <= U[2]; i++) {
          const k = j * W + i;
          B[k] = smin(B[k], T3[k], 7);
        }
    }
    const head = trace(B, W, H, x0, y0);
    for (let i = 0; i < N; i++) A[i] = smin(A[i], B[i], 8);
    return { head, all: trace(A, W, H, x0, y0) };
  }
  /* 行进方块，连成闭合曲线 */
  function trace(F, W, H, x0, y0) {
    const next = new Map(),
      pt = new Map();
    const e = (i, j, v) => {
      const id = (j * W + i) * 2 + v;
      if (!pt.has(id)) {
        const a = F[j * W + i],
          b = v ? F[(j + 1) * W + i] : F[j * W + i + 1],
          t = a / (a - b);
        pt.set(id, v ? [x0 + i * ST, y0 + (j + t) * ST] : [x0 + (i + t) * ST, y0 + j * ST]);
      }
      return id;
    };
    for (let j = 0; j < H - 1; j++)
      for (let i = 0; i < W - 1; i++) {
        const q = j * W + i,
          c = (F[q] < 0 ? 1 : 0) | (F[q + 1] < 0 ? 2 : 0) | (F[q + W + 1] < 0 ? 4 : 0) | (F[q + W] < 0 ? 8 : 0);
        if (!c || c === 15) continue;
        const T = () => e(i, j, 0),
          R = () => e(i + 1, j, 1),
          B = () => e(i, j + 1, 0),
          L = () => e(i, j, 1),
          l = (a, b) => next.set(a, b);
        switch (c) {
          case 1:
            l(L(), T());
            break;
          case 2:
            l(T(), R());
            break;
          case 3:
            l(L(), R());
            break;
          case 4:
            l(R(), B());
            break;
          case 5:
            l(L(), T());
            l(R(), B());
            break;
          case 6:
            l(T(), B());
            break;
          case 7:
            l(L(), B());
            break;
          case 8:
            l(B(), L());
            break;
          case 9:
            l(B(), T());
            break;
          case 10:
            l(T(), R());
            l(B(), L());
            break;
          case 11:
            l(B(), R());
            break;
          case 12:
            l(R(), L());
            break;
          case 13:
            l(R(), T());
            break;
          case 14:
            l(T(), L());
            break;
        }
      }
    const P = new Path2D();
    while (next.size) {
      const s = next.keys().next().value;
      let k = s;
      const o = [];
      while (next.has(k)) {
        o.push(pt.get(k));
        const n = next.get(k);
        next.delete(k);
        k = n;
      }
      const n = o.length;
      if (n < 4) continue;
      let ar = 0;
      for (let i = 0; i < n; i++) {
        const a = o[i],
          b = o[(i + 1) % n];
        ar += a[0] * b[1] - b[0] * a[1];
      }
      if (Math.abs(ar) < 420) continue; // 填掉部件之间的小白洞
      // 轻微平滑后用中点二次曲线
      const m = o.map((v, i) => {
        const a = o[(i + n - 1) % n],
          b = o[(i + 1) % n];
        return [(a[0] + 2 * v[0] + b[0]) / 4, (a[1] + 2 * v[1] + b[1]) / 4];
      });
      const z = m[n - 1];
      P.moveTo((z[0] + m[0][0]) / 2, (z[1] + m[0][1]) / 2);
      for (let i = 0; i < n; i++) {
        const a = m[i],
          b = m[(i + 1) % n];
        P.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      }
      P.closePath();
    }
    return P;
  }

  function draw(g, p, o = {}) {
    const T = { ...THEME, ...o.theme },
      s = solve(p, o),
      { pr, parts } = s,
      sc = o.scale || 1,
      edge = o.edge ?? 4.2;
    const c2 = q => {
      const v = pr(q);
      return [v[0], v[1], q[3]];
    };
    const path = hs => {
      const d = new Path2D();
      for (const h of hs) hull(d, h.map(c2), h.length > 9 ? 110 : h.length > 3 ? 56 : 34);
      return d;
    };
    g.save();
    g.scale(sc, sc);
    g.lineJoin = g.lineCap = 'round';
    // 影子：同一副骨架投到地面
    const lap = o.lap && o.lap.k > 0.02 ? laptop(s, T, o.lap) : null;
    if (o.shadow !== 0) {
      const d = new Path2D(),
        gs = q => {
          const y = Math.max(0, q[1] + s.dy);
          return [q[0] + y * 0.16 + 2, q[2] + y * 0.03 + 2, q[3] * 0.8];
        };
      for (const h of [
        ...parts.body,
        ...parts.tail,
        parts.head[0],
        ...parts.head.slice(1),
        ...Object.entries(parts.legs).flatMap(([n, l]) => (p.cover > 0.3 && n[0] === 'f' && l.up > 0.8 ? [] : l.h)),
      ])
        hull(d, h.map(gs), 26, s.sa);
      if (lap) hull(d, lap.ground, 26, s.sa);
      g.save();
      g.globalAlpha *= o.shadow ?? 0.17;
      if ('filter' in g) g.filter = `blur(${5 * sc * (o.dpr || 1)}px)`;
      g.fillStyle = T.shadow;
      g.fill(d);
      g.restore();
    }
    const E = parts.skullE,
      ec = pr(E.c),
      eo = pr([0, 0, 0]),
      ex = E.ax.map(v => {
        const q = pr(v);
        return [q[0] - eo[0], q[1] - eo[1]];
      });
    let mx = 0,
      my = 0,
      mz = 0;
    for (const v of ex) {
      mx += v[0] * v[0];
      my += v[1] * v[1];
      mz += v[0] * v[1];
    }
    const tr = (mx + my) / 2,
      dt = Math.sqrt(((mx - my) / 2) ** 2 + mz * mz),
      sk = { x: ec[0], y: ec[1], t: 0.5 * Math.atan2(2 * mz, mx - my), a: Math.sqrt(tr + dt) + E.R, b: Math.sqrt(Math.max(0, tr - dt)) + E.R };
    const ears = [];
    for (const h of parts.head.slice(1)) {
      const [b1, b2, b3, t] = h.map(c2),
        r = t[2];
      ears.push([
        { p: [b1, b2, t], r },
        { p: [b1, b3, t], r },
        { p: [b3, b2, t], r },
      ]);
    }
    const L = parts.legs,
      tc = curve([parts.tail[0][0], ...parts.tail.map(h => h[1])].map(c2), 2),
      lc = {};
    for (const k in L) lc[k] = curve([L[k].top, L[k].mid, L[k].paw, L[k].toe].map(c2), 3);
    const tq = [parts.body[0][0], ...parts.body.map(h => h[1])].map(c2);
    const tube = c => {
      const d = new Path2D();
      for (let i = 1; i < c.length; i++) hull(d, [c[i - 1], c[i]], 22);
      return d;
    };
    const { head, all: everything } = blend(sk, ears, tq, [...Object.values(lc).map(c => ({ c, k: 9 })), { c: tc, k: 11 }]);
    if (o.only === 'head') {
      if (edge) {
        g.strokeStyle = T.edge;
        g.lineWidth = edge * 2;
        g.stroke(head);
      }
      g.fillStyle = T.body;
      g.fill(head);
      face(g, s, T, head);
      g.restore();
      return;
    }
    const tail = tube(tc);
    const torso = tube(tq),
      legP = {};
    for (const k in lc) legP[k] = tube(lc[k]);
    if (edge) {
      g.strokeStyle = T.edge;
      g.lineWidth = edge * 2;
      g.stroke(everything);
    }
    g.fillStyle = T.body;
    g.fill(everything);
    // 内部结构线：只在部件互相遮挡处出现
    const over = (top, under, fade) => {
      g.save();
      if (under) {
        const c = new Path2D();
        under.forEach(u => c.addPath(u));
        g.clip(c);
      }
      g.lineWidth = 2.2;
      g.strokeStyle = fade || T.line;
      g.stroke(top);
      g.restore();
      g.fillStyle = T.body;
      g.fill(top);
    };
    const legLine = k => {
      const l = L[k],
        a = pr(l.toe),
        b = pr(l.top),
        gr = g.createLinearGradient(a[0], a[1], b[0], b[1]);
      gr.addColorStop(0, T.line);
      gr.addColorStop(l.up > 0.4 ? 0.7 : 0.42, T.line + (l.up > 0.4 ? 'cc' : '66'));
      gr.addColorStop(l.up > 0.4 ? 1 : 0.75, T.line + '00');
      return gr;
    };
    const tailLine = () => {
      const a = pr(parts.tail[0][0]),
        b = pr(parts.tail[6][1]),
        gr = g.createLinearGradient(a[0], a[1], b[0], b[1]);
      gr.addColorStop(0, T.line + '00');
      gr.addColorStop(0.35, T.line + '00');
      gr.addColorStop(1, T.line);
      return gr;
    };
    const cover = k => {
      const l = L[k],
        a = pr(l.toe),
        b = pr(l.top),
        R = l.toe[3];
      let dx = a[0] - b[0],
        dy = a[1] - b[1] - 14;
      const m = Math.hypot(dx, dy) || 1;
      dx /= m;
      dy /= m;
      const e = Math.max(m, R * 0.7),
        gr = g.createLinearGradient(a[0] + dx * R, a[1] + dy * R, a[0] - dx * e, a[1] - dy * e),
        C = '#8A95AB';
      gr.addColorStop(0, C);
      gr.addColorStop(0.5, C);
      gr.addColorStop(0.97, C + '00');
      g.save();
      g.globalAlpha *= clamp((p.cover - 0.1) * 2.5, 0, 1);
      g.lineWidth = 5.2;
      g.strokeStyle = gr;
      g.stroke(legP[k]);
      g.restore();
      g.fillStyle = T.body;
      g.fill(legP[k]);
      g.save();
      g.globalAlpha *= clamp((p.cover - 0.1) * 2.5, 0, 1) * ss((-dy - 0.45) / 0.4);
      g.strokeStyle = C;
      g.lineWidth = 2.4;
      for (const q of [-1, 1]) {
        const x = a[0] - dy * q * R * 0.34,
          y = a[1] + dx * q * R * 0.34;
        g.beginPath();
        g.moveTo(x + dx * R * 0.92, y + dy * R * 0.92);
        g.lineTo(x + dx * R * 0.42, y + dy * R * 0.42);
        g.stroke();
      }
      g.restore();
    };
    const hd = s.depth(s.hc),
      bd = s.depth(parts.body[1][0]),
      td = s.depth(parts.tail[8][1]);
    const fr = ['fl', 'fr'].sort((a, b) => s.depth(L[a].toe) - s.depth(L[b].toe)),
      bk = ['bl', 'br'].sort((a, b) => s.depth(L[a].toe) - s.depth(L[b].toe));
    const order = [];
    order.push({ z: td, f: () => over(tail, [torso, head, legP.bl, legP.br], tailLine()) });
    order.push({
      z: hd + 14,
      f: () => {
        over(head, [torso, tail, legP.fl, legP.fr, legP.bl, legP.br]);
        face(g, s, T, head);
      },
    });
    for (const k of fr)
      order.push({
        z: L[k].up > 0.35 ? hd + 14 + ((L[k].toe[2] + L[k].mid[2]) / 2 - s.hc[2]) : s.depth(L[k].toe) - 40,
        f: () => {
          p.cover > 0.1 && L[k].up > 0.8
            ? cover(k)
            : L[k].up < 0.1 || p.pad > 0.2 || p.cover > 0.1
              ? over(legP[k], [torso, legP[fr[0]], legP.bl, legP.br, ...(L[k].up > 0.35 ? [head] : [])], legLine(k))
              : L[k].up > 0.35 && ((g.fillStyle = T.body), g.fill(legP[k]));
          pads(g, s, T, L[k]);
        },
      });
    for (const k of bk)
      if (Math.abs(p.roll) > 0.5)
        order.push({
          z: s.depth(L[k].toe) + 20,
          f: () => {
            over(legP[k], [torso, tail], legLine(k));
            pads(g, s, T, L[k]);
          },
        });
    if (lap) {
      const rim = d => {
          g.strokeStyle = T.edge;
          g.lineWidth = edge * 2;
          g.stroke(d);
        },
        fz = Math.min(...fr.map(k => s.depth(L[k].toe) - 40));
      order.push({
        z: fz - 0.01,
        f: () => {
          rim(lap.base);
          if (o.lap.open > 0.2) rim(lap.lid);
          g.fillStyle = T.lapD;
          g.fill(lap.base);
          g.fillStyle = '#8E98AA';
          lap.keys.forEach(k => g.fill(k));
        },
      });
      order.push({
        z: o.lap.open > 0.2 ? 1e4 : fz,
        f: () => {
          g.fillStyle = T.lap;
          g.fill(lap.lid);
          g.fillStyle = T.eye;
          g.fill(lap.dot);
        },
      });
    }
    order.sort((a, b) => a.z - b.z).forEach(q => q.f());
    if (o.bones) bones(g, s);
    g.restore();
    const H = pr(s.hc);
    return {
      head: [H[0] * sc, H[1] * sc],
      top: [pr(s.hpnt(0, 58, 0))[0] * sc, pr(s.hpnt(0, 58, 0))[1] * sc],
      paws: { fl: pr(L.fl.toe).map(v => v * sc), fr: pr(L.fr.toe).map(v => v * sc) },
    };
  }

  /* 肉垫：抬爪、仰倒时露出来 */
  function pads(g, s, T, l) {
    const a = s.p.pad;
    if (a < 0.05 || (l.up < 0.3 && Math.abs(s.p.roll) < 1.6)) return;
    const face = Math.abs(s.p.roll) > 1.6 ? 1 : l.dir[2] * s.ca + l.dir[1] * s.sa;
    if (face < 0.12) return;
    const c = s.pr(l.toe);
    g.save();
    g.globalAlpha *= a * clamp((face - 0.12) * 4, 0, 1);
    g.fillStyle = T.eye;
    g.translate(c[0], c[1]);
    g.beginPath();
    g.ellipse(0, 2.2, 4.6, 3.6, 0, 0, TAU);
    g.fill();
    for (const x of [-4.6, 0, 4.6]) {
      g.beginPath();
      g.arc(x, -3.4 - (x ? 0 : 1.4), 1.75, 0, TAU);
      g.fill();
    }
    g.restore();
  }

  /* 眼睛：两颗实心胶囊，没有瞳孔。[宽, 高, 倾斜角, 弯] ×2，sp 两眼间距，dx/dy 整体偏移 */
  const eye = (a, b, o = {}) => ({
    w0: a[0],
    h0: a[1],
    t0: a[2] || 0,
    b0: a[3] || 0,
    w1: b[0],
    h1: b[1],
    t1: b[2] || 0,
    b1: b[3] || 0,
    c: o.c || 0,
    sp: o.sp || 25,
    dx: o.dx || 0,
    dy: o.dy || 0,
  });
  const two = (w, h, t = 0, b = 0, o) => eye([w, h, t, b], [w, h, -t, b], o);
  const EYES = {
    smile: two(33, 10.4, 0, 13, { sp: 28, dy: -1 }),
    tiny: two(43, 15, 0, 19, { sp: 31, dy: 2 }),
    focus: two(17, 25, 0, 0, { dy: -4 }),
    alert: two(17, 32),
    curious: eye([14, 24, 8], [19, 35, 8], { sp: 26, dy: 2 }),
    confuse: eye([27, 10.4, -10], [17, 34, -6], { sp: 27 }),
    excite: two(27, 38, 0, 0, { sp: 28 }),
    shy: two(14, 21, 0, 0, { sp: 24, dx: -5, dy: -2 }),
    startle: two(29, 42, 0, 0, { sp: 30, dy: 3 }),
    laugh: two(30, 10, -90, 15, { sp: 28, c: 1 }),
    ask: two(21, 33, 0, 0, { sp: 26, dy: 2 }),
    wink: eye([17, 32], [33, 10.4, 0, 13], { sp: 27 }),
    lick: two(30, 9, 0, -9, { sp: 28, dy: -4 }),
    sleep: two(31, 8.6, 0, -9, { sp: 28, dy: -7 }),
  };
  const eyeFlip = e => ({ ...e, w0: e.w1, h0: e.h1, t0: -e.t1, b0: e.b1, w1: e.w0, h1: e.h0, t1: -e.t0, b1: e.b0, dx: -e.dx });
  const EK = Object.keys(EYES.smile),
    eyeMix = (a, b, t) => {
      const o = {};
      for (const k of EK) o[k] = lerp(a[k], b[k], t);
      return o;
    };
  /* 没有指定表情时：平时笑眼，追和扑的时候睁开，困了合上 */
  const autoEye = p => {
    let e = eyeMix(EYES.smile, EYES.alert, ss((p.pup - 0.5) / 0.3));
    const c = 1 - ss((p.open - 0.1) / 0.55);
    return c > 0 ? eyeMix(e, EYES.sleep, c) : e;
  };
  const eyeOf = (v, p) => (!v ? autoEye(p) : typeof v === 'string' ? EYES[v] : v);

  /* 脸贴在头的椭球面上，转过去就看不见 */
  function face(g, s, T, headPath) {
    const p = s.p,
      A = 67,
      B = 57,
      C = 53,
      V = [0, s.sa, s.ca],
      E = eyeOf(s.o.eye, p),
      lid = s.o.lid ?? 1;
    const pos = (x, y) => {
      const q = Math.max(0, 1 - (x / A) ** 2 - (y / B) ** 2),
        z = C * Math.sqrt(q);
      const n = s.hd(x / A / A, y / B / B, z / C / C),
        nl = Math.hypot(...n),
        v = (n[1] * V[1] + n[2] * V[2]) / nl;
      const w = s.hpnt(x, y, z),
        c = s.pr(w);
      if (v < 0) {
        const h = s.pr(s.hc);
        c[0] += (c[0] - h[0]) * -v * 1.6;
        c[1] += (c[1] - h[1]) * -v * 1.6;
      }
      return [c[0], c[1], v];
    };
    const shape = pts => {
      const d = new Path2D();
      pts.forEach((q, i) => {
        const c = pos(q[0], q[1]);
        i ? d.lineTo(c[0], c[1]) : d.moveTo(c[0], c[1]);
      });
      d.closePath();
      return d;
    };
    g.save();
    g.clip(headPath);
    g.fillStyle = T.eye;
    const lx = (s.o.px || 0) * 5.5 + E.dx,
      ly = (s.o.py || 0) * 5 - 4 + E.dy;
    g.strokeStyle = T.eye;
    g.lineCap = g.lineJoin = 'round';
    for (const i of [0, 1]) {
      const cx = (i ? 1 : -1) * E.sp + lx,
        o = pos(cx, ly);
      if (o[2] < -0.12) continue;
      // 标准胶囊整体贴在脸上那一点的切面上，转到侧面也不变形
      const D = 5,
        x1 = pos(cx - D, ly),
        x2 = pos(cx + D, ly),
        y1 = pos(cx, ly - D),
        y2 = pos(cx, ly + D),
        w = E['w' + i],
        h0 = E['h' + i],
        b = E['b' + i] * lerp(0.1, 1, lid),
        h = Math.max(Math.min(h0, 7.5), h0 * lid),
        r = Math.min(w, h) / 2,
        L = Math.abs(w - h) / 2,
        wide = w >= h,
        N = 20;
      g.save();
      g.transform((x2[0] - x1[0]) / D / 2, (x2[1] - x1[1]) / D / 2, (y2[0] - y1[0]) / D / 2, (y2[1] - y1[1]) / D / 2, o[0], o[1]);
      g.rotate((E['t' + i] * Math.PI) / 180);
      // 横着的中线可以弯成笑眼（圆弧）或 ＞＜（折线，c=1），竖着的就是一颗胶囊
      g.beginPath();
      if (!wide) {
        g.moveTo(0, -L);
        g.lineTo(0, L + 0.01);
      } else
        for (let k = 0; k <= N; k++) {
          const u = (k / N) * 2 - 1,
            F = 1.2,
            a = (Math.cos(u * F) - Math.cos(F)) / (1 - Math.cos(F)),
            x = lerp(Math.sin(u * F) / Math.sin(F), u, E.c) * L,
            y = b * (lerp(a, 1 - Math.abs(u), E.c) - 0.42);
          k ? g.lineTo(x + 0.001, y) : g.moveTo(x, y);
        }
      g.lineWidth = r * 2;
      g.stroke();
      g.restore();
    }
    if (p.mouth > 0.04) {
      const m = p.mouth,
        d = shape(
          [...Array(24)].map((_, i) => {
            const a = (i / 24) * TAU;
            return [8.5 * (0.6 + 0.4 * m) * Math.cos(a), -27 - m * 3 + 10 * m * Math.sin(a)];
          }),
        );
      if (pos(0, -27)[2] > -0.05) {
        g.fillStyle = T.tongue;
        g.fill(d);
      }
    }
    g.restore();
  }

  /* 笔记本：和猫同一套投影。k 出现程度，open 屏幕开合 */
  function laptop(s, T, L) {
    const y = s.o.yaw || 0,
      c = Math.cos(y),
      n = Math.sin(y),
      k = L.k,
      F0 = L.f ?? 42,
      D = 48,
      HW = 55,
      q = (f, u, r) => {
        const F = F0 + D / 2 + (f - D / 2) * k,
          R = r * k;
        return s.pr([F * c - R * n, u * k - s.dy, F * n + R * c]);
      };
    const poly = v => {
      const d = new Path2D();
      v.forEach((p, i) => (i ? d.lineTo(p[0], p[1]) : d.moveTo(p[0], p[1])));
      d.closePath();
      return d;
    };
    // 圆角矩形：在平面里取点再投影
    const rr = (fn, x0, x1, y0, y1, r) => {
      const o = [];
      for (const [cx, cy, a] of [
        [x1 - r, y1 - r, 0],
        [x0 + r, y1 - r, 1],
        [x0 + r, y0 + r, 2],
        [x1 - r, y0 + r, 3],
      ])
        for (let i = 0; i <= 5; i++) {
          const t = ((a + i / 5) * Math.PI) / 2;
          o.push(fn(cx + Math.cos(t) * r, cy + Math.sin(t) * r));
        }
      return poly(o);
    };
    const an = lerp(Math.PI, 1.32, L.open),
      ld = (r, h) => q(D + Math.cos(an) * h * 1, 3 + Math.sin(an) * h + (1 - L.open) * 2, r);
    return {
      base: rr((r, f) => q(f, 3, r), -HW, HW, 0, D, 6),
      keys: [0, 1, 2].map(i => rr((r, f) => q(f, 3.2, r), -HW + 7, HW - 7, 17 + i * 8, 23 + i * 8, 2)),
      lid: rr(ld, -HW, HW, 0, 68, 8),
      dot: (() => {
        const o = [];
        for (let i = 0; i < 24; i++) {
          const a = (i / 24) * TAU;
          o.push(ld(Math.cos(a) * 7.5, 37 + Math.sin(a) * 7.5));
        }
        return poly(o);
      })(),
      ground: [
        [-HW, 2],
        [HW, 2],
        [HW, D],
        [-HW, D],
      ].map(([r, f]) => {
        const F = F0 + f,
          x = F * c - r * n,
          z = F * n + r * c;
        return [x + 3, z + 3, 5];
      }),
    };
  }

  /* 尾巴的动态：18 节都由肌肉慢慢带到位，没有回弹。身体颠它不颠；转身时从根到尖依次跟上 */
  class Tail {
    constructor() {
      this.ph = Math.random() * 6;
      this.m = { a: 0, f: 0.2, e: 2, q: 1 };
      this.fl = 9;
      this.next = 2.5 + Math.random() * 2;
      this.sd = 1;
    }
    /* a 摆幅，f 每秒几次，e 越大越只动尾尖，q 到位快慢，n 平均几秒轻轻扫一下尾尖，k 扫的幅度 */
    static MUS = {
      idle: { a: 0.34, f: 0.2, e: 1.2, q: 1, n: 4.5, k: 0.75 },
      walk: { a: 0.24, f: 0.5, e: 1.2, q: 1 },
      run: { a: 0.2, f: 0.9, e: 1.2, q: 1.25 },
      sit: { a: 0.16, f: 0.18, e: 1.8, q: 1, n: 3.5, k: 0.9 },
      lick: { a: 0.14, f: 0.18, e: 1.8, q: 1, n: 4, k: 0.7 },
      loaf: { a: 0.12, f: 0.15, e: 2, q: 1, n: 4.5, k: 0.7 },
      lie: { a: 0.03, f: 0.12, e: 2, q: 1 },
      sleep: { a: 0.02, f: 0.12, e: 2, q: 1, n: 9, k: 0.3 },
      pounce: { a: 0.24, f: 1.3, e: 2.4, q: 1.3 },
      purr: { a: 0.24, f: 0.45, e: 1.4, q: 1.1 },
      meow: { a: 0.08, f: 0.4, e: 1.5, q: 1.2 },
      curious: { a: 0.16, f: 0.25, e: 1.6, q: 1.2 },
      confuse: { a: 0.05, f: 0.22, e: 1.4, q: 1.3 },
      excite: { a: 0.3, f: 0.9, e: 2.4, q: 1.2 },
      shy: { a: 0.08, f: 0.2, e: 2, q: 1.1 },
      startle: { a: 0.02, f: 0.3, e: 2, q: 2.4 },
      work: { a: 0.14, f: 0.2, e: 1.8, q: 1, n: 3.5, k: 0.7 },
      done: { a: 0.12, f: 0.6, e: 1.5, q: 1.3 },
      ask: { a: 0.14, f: 0.35, e: 1.8, q: 1 },
      stretch: { a: 0.12, f: 0.4, e: 1.8, q: 1 },
    };
    step(dt, p, o, x, z, name) {
      const T = Tail.MUS[name] || Tail.MUS.idle,
        m = this.m,
        e = 1 - Math.exp(-dt * 3);
      for (const k in m) m[k] += (T[k] - m[k]) * (k === 'q' && T.q > 2 ? 1 : e);
      this.ph += dt * m.f * TAU;
      this.fl += dt;
      if (T.n) {
        this.next -= dt;
        if (this.next < 0) {
          this.next = T.n * (0.6 + Math.random() * 0.9);
          this.fl = 0;
          this.sd = -this.sd;
          this.fk = T.k;
        }
      }
      // 轻扫尾尖：1.6 秒，慢起慢落
      const q = clamp(this.fl / 1.6, 0, 1),
        sw = (this.fk || 0) * this.sd * Math.sin(Math.PI * 2 * ss(q)) * Math.sin(Math.PI * q),
        ph = this.ph;
      const mus = u => {
        const w = Math.pow(u, m.e),
          t = ss((u - 0.5) / 0.5);
        return [m.a * Math.sin(ph - u * 1.9) * w + sw * t, m.a * 0.8 * Math.sin(ph * 0.73 + 1 - u * 1.9) * w + sw * 0.45 * t];
      };
      const rs = tailRest(p, mus),
        yaw = o.yaw || 0,
        wr = a => ((((a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
      if (!this.s) {
        this.s = rs.map(r => [r[0], yaw - r[1], r[2]]);
        this.v = rs.map(() => [0, 0, 0]);
      }
      const N = Math.max(1, Math.ceil(dt * 120)),
        h = dt / N,
        S = this.s,
        V = this.v;
      for (let n = 0; n < N; n++)
        for (let i = 0; i < TAILN; i++) {
          const u = i / (TAILN - 1),
            c = S[i],
            v = V[i],
            w = [lerp(9, 5.5, u) * m.q, lerp(24, 9, Math.sqrt(u)) * m.q, lerp(9, 5.5, u) * m.q],
            er = [rs[i][0] - c[0], wr(yaw - rs[i][1] - c[1]), rs[i][2] - c[2]];
          for (let j = 0; j < 3; j++) {
            const W = w[j],
              d = 1 + W * h;
            v[j] = (v[j] + W * W * h * er[j]) / (d * d);
            c[j] += v[j] * h;
          } // 临界阻尼：到位就停，不弹
          // 相邻两节只能差一点，弯起来是一条顺的弧
          if (i) {
            const d = wr(c[1] - S[i - 1][1] + rs[i][1] - rs[i - 1][1]),
              M = 0.2;
            if (Math.abs(d) > M) c[1] -= d - Math.sign(d) * M;
          }
        }
      return S.map(c => [c[0], wr(yaw - c[1]), c[2]]);
    }
  }

  function bones(g, s) {
    g.save();
    const c = q => s.pr(q);
    g.lineWidth = 2;
    g.strokeStyle = '#FFB020';
    g.fillStyle = '#FFB020';
    const ln = (a, b, w = 3) => {
      const x = c(a),
        y = c(b);
      g.beginPath();
      g.moveTo(...x);
      g.lineTo(...y);
      g.stroke();
      for (const q of [x, y]) {
        g.beginPath();
        g.arc(q[0], q[1], w, 0, TAU);
        g.fill();
      }
    };
    s.parts.body.forEach(h => ln(h[0], h[1]));
    s.parts.tail.forEach(h => ln(h[0], h[1], 2.2));
    Object.values(s.parts.legs).forEach(l => l.h.forEach(h => ln(h[0], h[1])));
    const n = s.parts.body.at(-1)[1];
    ln(n, s.hc);
    for (const e of [-1, 1]) ln(s.hc, s.hpnt(e * 47, 80, -2));
    g.restore();
  }

  return { Tail, eyeFlip, EYES, eyeMix, eyeOf, THEME, STAND, POSE, KEYS, CAM, mix, draw, solve, lerp, clamp, ss, TAU };
})();
/* 小猫的动作和行为 */
const Acts = (() => {
  const { POSE, mix, lerp, clamp, ss, TAU } = Rig,
    PI = Math.PI,
    sin = Math.sin,
    cos = Math.cos;
  const seg = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
  const add = (p, o) => {
    const q = { ...p };
    for (const k in o) q[k] = (q[k] || 0) + o[k];
    return q;
  };
  const set = (p, o) => ({ ...p, ...o });
  // 关键帧：[[时刻, 姿势, 缓动]]
  const keys = (t, ks) => {
    for (let i = ks.length - 1; i >= 0; i--)
      if (t >= ks[i][0]) {
        if (i === ks.length - 1) return ks[i][1];
        const n = ks[i + 1];
        return mix(ks[i][1], n[1], (n[2] || ss)(seg(t, ks[i][0], n[0])));
      }
    return ks[0][1];
  };
  const out = t => 1 - (1 - t) ** 3,
    inn = t => t * t * t,
    back = t => {
      const c = 1.9;
      return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
    };
  const breathe = (p, t, a = 1, sp = 1) => {
    const s = sin(t * 2.1 * sp) * a;
    return add(p, { hr: s * 0.7, cr: s * 1.1, cu: s * 0.5, ku: s * 1.3 });
  };
  const foot = (ph, o, d, A, h) => {
    const t = (((ph + o) % 1) + 1) % 1;
    if (t < d) return [A * (1 - (2 * t) / d), 0];
    const q = (t - d) / (1 - d);
    return [-A + 2 * A * ss(q), h * sin(PI * q)];
  };
  function gait(ph, run, amt = 1, st = 1) {
    const S = POSE.stand,
      mk = (O, d, A, h) => {
        const o = {};
        ['bl', 'fl', 'br', 'fr'].forEach((n, i) => {
          const [f, u] = foot(ph, O[i], d, A, h);
          o[n + 'f'] = f * amt;
          o[n + 'u'] = u * amt;
        });
        return o;
      };
    const a = ph * TAU;
    const w = add(add(S, mk([0, 0.25, 0.5, 0.75], 0.58, 25 * st, 16)), {
      hu: 2.4 * sin(a * 2) * amt,
      cu: -2.4 * sin(a * 2 + 0.6) * amt,
      ku: 2.2 * sin(a * 2 - 0.4) * amt,
      kf: 1.6 * cos(a * 2) * amt,
      hl: 0.045 * sin(a) * amt,
      tp: 0,
    });
    if (run <= 0) return w;
    // 奔跑：身体拉到最长，再收成一团，每圈一次
    const e = cos(a),
      n = sin(a),
      fr = o => [30 + 48 * st * cos(a - 0.12 - o), 12 + 20 * Math.max(0, -sin(a - 0.12 - o))],
      bk = o => [-40 - 50 * st * cos(a + 0.12 - o), 12 + 18 * Math.max(0, sin(a + 0.12 - o))];
    const [f1, u1] = fr(0),
      [f2, u2] = fr(0.4),
      [b1, v1] = bk(0),
      [b2, v2] = bk(0.4);
    const r = set(S, {
      hf: -44 - 15 * e,
      cf: 28 + 13 * e,
      kf: 58 + 13 * e,
      hu: 55 - 3 * e + 4 * n,
      cu: 54 + 3 * e - 5 * n,
      ku: 94 + 2 * e - 4 * n,
      arch: 4 - 9 * e,
      hr: 32 - 2 * e,
      cr: 30 - 1.5 * e,
      lift: 5 + 7 * e,
      tp: 2.8,
      tc: 0.012,
      tb: 0,
      tk: -0.75,
      ear: 0.18,
      pup: 0.85,
      flf: f1,
      flu: u1,
      frf: f2,
      fru: u2,
      blf: b1,
      blu: v1,
      brf: b2,
      bru: v2,
      hp: 0.04 * n,
    });
    return mix(w, r, run);
  }
  const mirror = p =>
    set(p, {
      hy: -p.hy,
      earL: p.earR,
      earR: p.earL,
      k: -p.k,
      ty: -p.ty,
      tw: -p.tw,
      hl: -p.hl,
      flf: p.frf,
      frf: p.flf,
      flu: p.fru,
      fru: p.flu,
      flr: -p.frr,
      frr: -p.flr,
      blf: p.brf,
      brf: p.blf,
      blr: -p.brr,
      brr: -p.blr,
    });

  const swat = n => t => {
    const s = n === 'fl' ? -1 : 1,
      S = POSE.stand;
    const up = set(add(S, { cu: 12, cf: -9, hf: 3, ku: 11, kf: -17, hl: -0.09 * s, hu: -7, arch: 3 }), {
      [n + 'f']: s > 0 ? 92 : 98,
      [n + 'u']: s > 0 ? 84 : 96,
      [n + 'r']: s > 0 ? 50 : -34,
      pad: 1,
      pup: 1,
      tp: 2.1,
    });
    const hit = set(add(S, { cu: -15, cf: 9, ku: -24, kf: 12, hl: 0.08 * s, hu: 5, hp: -0.1 }), {
      [n + 'f']: 74,
      [n + 'u']: 11,
      [n + 'r']: 8 * s,
      pup: 1,
      tp: 2.0,
    });
    return {
      p: keys(t, [
        [0, S],
        [0.065, up, out],
        [0.085, up],
        [0.13, hit, inn],
        [0.21, hit],
        [0.42, S],
      ]),
      hit: 0.13,
      paw: n,
    };
  };

  /* 每个动作：t 秒 → 姿势；d 时长；loop 循环 */
  const A = {
    idle: {
      loop: 4,
      f: t => {
        const b = t % 4;
        return { p: breathe(set(POSE.stand, { earR: b > 2.6 && b < 2.8 ? 0.35 : 0, hl: 0.03 * sin(t * 0.8) }), t) };
      },
    },
    walk: { loop: 0.72, f: t => ({ p: gait(t / 0.72, 0) }) },
    run: { loop: 0.44, f: t => ({ p: gait(t / 0.44, 1) }) },
    sit: {
      loop: 4,
      f: t => {
        const b = t % 4;
        return { p: breathe(set(POSE.sit, { earL: b > 1.5 && b < 1.68 ? 0.35 : 0 }), t) };
      },
    },
    lick: {
      d: 3.2,
      f: t => {
        const k = ss(seg(t, 0, 0.35)) * (1 - ss(seg(t, 2.8, 3.2))),
          l = sin(t * 13);
        return {
          p: mix(
            POSE.sit,
            set(POSE.sit, { frf: 58, fru: 84 + l * 4, frr: 6, hp: 0.02 + l * 0.07, hl: 0.16, ku: 116 + l * 2, mouth: 0.4 + 0.4 * l, pad: 0 }),
            k,
          ),
          eye: k > 0.3 ? 'lick' : '',
        };
      },
    },
    loaf: { loop: 4, f: t => ({ p: breathe(set(POSE.loaf, { open: 0.62 + 0.12 * sin(t * 0.9) }), t, 1.2) }) },
    lie: {
      d: 2.1,
      f: t => ({
        p: keys(t, [
          [0, POSE.stand],
          [0.45, POSE.sit],
          [0.8, POSE.sit],
          [1.25, POSE.loaf],
          [1.5, set(POSE.loaf, { open: 0.3 })],
          [2.1, POSE.sleep],
        ]),
      }),
    },
    sleep: {
      loop: 3.6,
      f: t => {
        const s = sin(t * 1.745);
        return { p: add(POSE.sleep, { hr: s * 1.6, cr: s * 1.4, ku: s * 1.5, hu: s * 0.8 }), zz: 1 };
      },
    },
    wake: {
      d: 2.6,
      f: t => ({
        p: keys(t, [
          [0, POSE.sleep],
          [0.35, set(POSE.loaf, { open: 0.35, k: 0.008 })],
          [0.7, set(POSE.loaf, { open: 0.8, k: 0 })],
          [1.05, POSE.stretch],
          [1.65, add(POSE.stretch, { flf: 5, frf: 5, hu: 3, tc: 0.05 })],
          [2.05, POSE.stand],
          [2.2, set(POSE.stand, { hl: 0.2, open: 0 })],
          [2.32, set(POSE.stand, { hl: -0.2, open: 0 })],
          [2.44, set(POSE.stand, { hl: 0.1 })],
          [2.6, POSE.stand],
        ]),
      }),
    },
    pawL: { d: 0.42, f: swat('fl') },
    pawR: { d: 0.42, f: swat('fr') },
    paws: {
      d: 0.52,
      f: t => {
        const S = POSE.stand,
          hit = set(add(S, { cu: -19, cf: 11, ku: -29, kf: 14, hu: 7, hp: -0.12 }), {
            flf: 76,
            frf: 76,
            flu: 11,
            fru: 11,
            flr: -15,
            frr: 15,
            pup: 1,
            tp: 2.0,
          });
        return {
          p: keys(t, [
            [0, S],
            [0.05, add(POSE.crouch, { hu: -2 })],
            [0.13, POSE.rear, out],
            [0.16, POSE.rear],
            [0.21, hit, inn],
            [0.31, hit],
            [0.52, S],
          ]),
          hit: 0.21,
          paw: 'both',
          big: 1,
        };
      },
    },
    pounce: {
      d: 1.15,
      f: t => {
        const w = seg(t, 0.08, 0.5),
          wig = sin(t * 30) * (t < 0.5 ? 1 : 0);
        const C = add(POSE.crouch, { hl: 0 });
        const p = keys(t, [
          [0, POSE.stand],
          [0.14, C, out],
          [0.5, C],
          [0.6, set(POSE.pounce, { lift: 14 }), out],
          [0.74, set(POSE.pounce, { lift: 34, blf: -74, brf: -74, blu: 22, bru: 22 }), out],
          [0.88, add(POSE.crouch, { flf: 18, frf: 18 }), inn],
          [0.95, add(POSE.crouch, { flf: 18, frf: 18, sq: 0.06 })],
          [1.15, POSE.stand],
        ]);
        return { p: add(p, { blr: wig * 2 * w, brr: wig * 2 * w, tw: 0 }), yaw: wig * 0.035 * w, hit: 0.88, paw: 'both', go: ss(seg(t, 0.5, 0.88)) };
      },
    },
    stretch: {
      d: 2.4,
      f: t => {
        const S = add(POSE.stretch, {});
        return {
          p: keys(t, [
            [0, POSE.stand],
            [0.55, S],
            [1.2, add(S, { flf: 6, frf: 6, hu: 4, cu: -3, tc: 0.06, hp: 0.1 })],
            [1.7, S],
            [2.4, POSE.stand],
          ]),
        };
      },
    },
    meow: {
      d: 1.1,
      f: t => {
        const k = back(seg(t, 0, 0.16)) * (1 - ss(seg(t, 0.8, 1.05)));
        return {
          p: add(mix(POSE.stand, add(POSE.stand, { ku: 7, kf: 3, hp: 0.3, cu: 4, mouth: 1.1, ear: 0.16 }), k), {
            mouth: sin(t * 26) * 0.12 * k,
            ku: sin(t * 26) * 0.6 * k,
          }),
          eye: 'smile',
        };
      },
    },
    purr: {
      d: 2.8,
      f: t => {
        const k = ss(seg(t, 0, 0.3)) * (1 - ss(seg(t, 2.5, 2.8))),
          v = sin(t * 62) * k;
        return {
          p: add(gait(t / 0.6, 0, 0.55 * ss(seg(t, 0.25, 0.5)) * (1 - ss(seg(t, 2.1, 2.4)))), {
            hl: 0.13 * sin(t * 3.4) * k,
            hr: v * 0.7,
            cr: v * 0.7,
            ku: v * 0.6,
            tp: -0.18 * k,
          }),
          yaw: TAU * ss(seg(t, 0.3, 2.35)),
          eye: t > 1.75 && t < 2.62 ? 'laugh' : 'smile',
        };
      },
    },

    /* ── 小猫自己的八个表情：眼睛起头，全身跟上 ── */
    // 好奇：歪头，一只耳朵转过去，再换一边
    curious: {
      d: 2.9,
      f: t => {
        const k = ss(seg(t, 0, 0.32)) * (1 - ss(seg(t, 2.45, 2.9))),
          w = lerp(1, -0.8, ss(seg(t, 1.25, 1.6))),
          S = set(POSE.stand, { hl: 0.36 * w, kf: 59, ku: 112, cf: 31, earL: w > 0 ? 0 : 0.5 * -w, earR: w > 0 ? 0.5 * w : 0, tp: 2.0, flf: 38 });
        return { p: breathe(mix(POSE.stand, S, k), t), eye: t > 0.05 && t < 2.5 ? 'curious' : '' };
      },
    },
    // 疑惑：坐下，尾巴弯成问号
    confuse: {
      d: 3.4,
      f: t => {
        const k = ss(seg(t, 0, 0.4)) * (1 - ss(seg(t, 3, 3.4))),
          S = set(POSE.sit, { hl: -0.27, hp: 0.05, kf: 32, hy: 0.12, earL: 0.42, tq: 1, ty: 0, tw: 0, tl: 1.3, tr: 0.72 });
        return { p: breathe(mix(POSE.sit, S, k), t), eye: t > 0.1 && t < 3 ? 'confuse' : '' };
      },
    },
    // 兴奋：压低前身，屁股轻晃，跳一下
    excite: {
      d: 2.5,
      f: t => {
        const C = set(POSE.crouch, {
            hu: 60,
            cu: 35,
            ku: 76,
            kf: 58,
            flf: 60,
            frf: 60,
            flr: -27,
            frr: 27,
            blf: -46,
            brf: -46,
            tp: 2.0,
            tb: 0.3,
            tk: -0.5,
            ear: 0,
          }),
          w = ss(seg(t, 0.2, 0.45)) * (1 - ss(seg(t, 1.35, 1.5))),
          wig = sin(t * 15) * w,
          j = seg(t, 1.62, 2.02);
        const p = keys(t, [
          [0, POSE.stand],
          [0.24, C, out],
          [1.45, C],
          [1.6, add(C, { hu: -10, sq: 0.05 })],
          [1.72, set(POSE.stand, { flf: 44, frf: 44, flu: 20, fru: 20, pup: 1 }), out],
          [2.02, POSE.stand],
          [2.1, add(POSE.stand, { sq: 0.07, cu: -4, hu: -4 })],
          [2.5, POSE.stand],
        ]);
        return { p: add(p, { hl: -0.05 * wig, lift: sin(PI * j) * 30 }), yaw: 0.07 * wig, eye: t > 0.06 && t < 2.3 ? 'excite' : '' };
      },
    },
    // 害羞：扭开头，抬爪挡住半边脸，再偷看一眼
    shy: {
      d: 3.4,
      f: t => {
        const k = ss(seg(t, 0.05, 0.45)) * (1 - ss(seg(t, 2.9, 3.35))),
          pk = ss(seg(t, 1.35, 1.65)) * (1 - ss(seg(t, 2.25, 2.5))),
          S = set(POSE.sit, {
            hl: lerp(0.17, 0.06, pk),
            hp: lerp(-0.05, 0.05, pk),
            hy: lerp(0.14, 0, pk),
            kf: 26,
            ku: 116,
            ear: 0.24,
            cover: 1,
            frf: lerp(88, 86, pk),
            fru: lerp(121, 88, pk),
            frr: lerp(38, 40, pk),
          });
        return { p: breathe(mix(POSE.sit, S, k), t, 0.7), eye: t > 0.08 && t < 2.95 ? 'shy' : '' };
      },
    },
    // 吃惊：原地弹起，弓背，落地还愣着
    startle: {
      d: 1.9,
      f: t => {
        const j = seg(t, 0.07, 0.47),
          U = set(POSE.stand, {
            arch: 20,
            hf: -32,
            cf: 22,
            hu: 70,
            cu: 70,
            kf: 38,
            ku: 124,
            flf: 34,
            frf: 34,
            blf: -34,
            brf: -34,
            flr: -24,
            frr: 24,
            blr: -26,
            brr: 26,
            ear: 0.42,
            tp: 1.62,
            tb: 0,
            tk: 0,
            tc: 0,
          }),
          G = set(U, { hu: 58, cu: 56, ku: 108, arch: 12 });
        return {
          p: add(
            keys(t, [
              [0, POSE.stand],
              [0.07, add(POSE.crouch, { ku: 14 })],
              [0.2, U, out],
              [0.47, U],
              [0.54, add(G, { sq: 0.07 })],
              [0.66, G],
              [1.3, G],
              [1.9, POSE.stand],
            ]),
            { lift: sin(PI * j) * 40 },
          ),
          eye: t < 1.35 ? 'startle' : 'alert',
        };
      },
    },
    // 专注干活：坐在电脑后面敲键盘，边想边做
    work: {
      loop: 8,
      f: t => {
        const b = t % 8,
          ty = o => {
            const q = (t * 3.6 + o) % 1;
            return 6 * Math.max(0, sin(q * TAU));
          },
          rest = ss(seg(b, 3.1, 3.3)) * (1 - ss(seg(b, 4.3, 4.5))),
          th = ss(seg(b, 3.1, 3.5)) * (1 - ss(seg(b, 4.3, 4.7))),
          k = ss(seg(t, 0, 0.35)),
          l = 1 - rest;
        const S = set(POSE.sit, {
          cf: 17,
          cu: 62,
          kf: 27,
          ku: 111,
          hp: -0.08 + 0.12 * th,
          hl: 0.02 * sin(t * 1.3) + 0.2 * th,
          flf: 60,
          frf: 60,
          flr: -19,
          frr: 19,
          flu: 14 + ty(0) * l,
          fru: 14 + ty(0.5) * l,
          earL: 0.3 * th,
        });
        return {
          p: breathe(mix(POSE.sit, S, k), t, 0.8),
          lap: { k: clamp(back(seg(t, 0, 0.34)), 0, 1.1), open: ss(seg(t, 0.26, 0.62)) },
          eye: t < 0.3 ? '' : th > 0.4 ? 'curious' : b > 6.3 && b < 7.5 ? 'smile' : 'focus',
        };
      },
    },
    // 完成：合上电脑，小跳一下
    done: {
      d: 2,
      f: t => {
        const j = seg(t, 0.72, 1.14);
        return {
          p: add(
            keys(t, [
              [0, set(POSE.sit, { flf: 60, frf: 60 })],
              [0.16, set(POSE.sit, { flf: 84, frf: 84, flu: 46, fru: 46, ku: 112 })],
              [0.36, set(POSE.sit, { flf: 66, frf: 66, flu: 24, fru: 24, ku: 108 }), inn],
              [0.5, POSE.sit],
              [0.72, add(POSE.crouch, { ku: 12 })],
              [0.86, add(POSE.stand, { flf: 16, frf: 16, flu: 26, fru: 26, ku: 6, hp: 0.16 }), out],
              [1.14, POSE.stand],
              [1.22, add(POSE.stand, { sq: 0.08, ku: -6 })],
              [1.42, POSE.stand],
              [2, POSE.stand],
            ]),
            { lift: sin(PI * j) * 42 },
          ),
          lap: { k: 1 - ss(seg(t, 0.42, 0.62)), open: 1 - ss(seg(t, 0.12, 0.38)) },
          eye: t > 0.38 && t < 1.75 ? 'laugh' : 'smile',
        };
      },
    },
    yay: {
      d: 1.35,
      f: t => {
        const j = seg(t, 0.16, 0.58);
        return {
          p: add(
            keys(t, [
              [0, POSE.sit],
              [0.16, add(POSE.crouch, { ku: 12 })],
              [0.3, add(POSE.stand, { flf: 16, frf: 16, flu: 26, fru: 26, ku: 6, hp: 0.16 }), out],
              [0.58, POSE.stand],
              [0.66, add(POSE.stand, { sq: 0.08, ku: -6 })],
              [0.86, POSE.stand],
              [1.35, POSE.stand],
            ]),
            { lift: sin(PI * j) * 42 },
          ),
          eye: 'laugh',
        };
      },
    },
    // 等你确认：坐直，睁大眼看你，伸爪轻拍两下光标
    ask: {
      loop: 3.4,
      f: t => {
        const b = t % 3.4,
          k = ss(seg(b, 0.35, 0.62)) * (1 - ss(seg(b, 1.7, 2))),
          d = q => ss(seg(b, q, q + 0.11)) * (1 - ss(seg(b, q + 0.17, q + 0.34))),
          h = Math.max(d(0.72), d(1.16)),
          tilt = ss(seg(b, 1.9, 2.2)) * (1 - ss(seg(b, 3, 3.3))),
          S = set(POSE.sit, { ku: 121, cu: 69, hp: 0.06 });
        return {
          p: breathe(mix(S, set(S, { frf: 76, fru: lerp(52, 15, h), frr: 6, cf: 16, kf: 29, hl: -0.07 }), k), t, 0.8),
          k: 0,
          eye: 'ask',
          touch: k,
          tilt,
          tap: Math.floor(t / 3.4) * 2 + (b > 0.83) + (b > 1.27),
          paw: 'fr',
          hl: tilt * 0.16,
        };
      },
    },
    // 钻洞：缩一下，跳起，头朝下扎进去，尾巴最后消失
    dive: {
      d: 0.8,
      f: t => {
        const u = seg(t, 0.1, 0.27),
          q = seg(t, 0.27, 0.54),
          J = set(POSE.pounce, { flf: 46, frf: 46, flu: 16, fru: 16, blf: -62, brf: -62, blu: 30, bru: 30, tp: 2.7, tc: 0.03, tb: 0.1, tk: -0.2 });
        return {
          p: set(
            keys(t, [
              [0, POSE.stand],
              [0.1, add(POSE.crouch, { sq: 0.05 }), out],
              [0.25, J, out],
              [0.8, J],
            ]),
            { lift: 62 * out(u) - 390 * inn(q) * 0.35 - 390 * q * 0.65 * q },
          ),
          pitch: -0.75 * ss(u) - 0.75 * ss(q),
          eye: 'startle',
        };
      },
    },
    // 钻出来：先冒头，再整只蹦上来，落地一蹲
    pop: {
      d: 0.78,
      f: t => {
        const r = out(seg(t, 0, 0.32)),
          q = seg(t, 0.32, 0.5),
          U = set(POSE.stand, {
            flf: 40,
            frf: 40,
            flu: 40,
            fru: 40,
            flr: -26,
            frr: 26,
            ku: 122,
            hp: 0.14,
            blu: 4,
            bru: 4,
            tp: 3.6,
            tb: 0,
            tk: 0,
            ear: 0.1,
          });
        return {
          p: set(
            keys(t, [
              [0, U],
              [0.34, U],
              [0.5, add(POSE.stand, { sq: 0.02 })],
              [0.57, add(POSE.stand, { sq: 0.1, ku: -8, cu: -5, hu: -5 }), out],
              [0.78, POSE.stand],
            ]),
            { lift: lerp(-250, 48, r) * (1 - inn(q)) },
          ),
          eye: t < 0.2 ? 'startle' : t < 0.7 ? 'laugh' : 'smile',
        };
      },
    },
    // 接活：竖起耳朵，点一下头
    hear: {
      d: 1.15,
      f: t => {
        const k = ss(seg(t, 0, 0.2)) * (1 - ss(seg(t, 0.95, 1.15))),
          n = ss(seg(t, 0.42, 0.58)) * (1 - ss(seg(t, 0.62, 0.82)));
        return {
          p: mix(POSE.stand, set(POSE.stand, { ku: 120 - 9 * n, hp: 0.08 - 0.3 * n, ear: -0.12, cu: 66 }), k),
          eye: t < 0.4 ? 'ask' : 'smile',
        };
      },
    },
  };
  /* 每个表情从哪个角度看最清楚 */
  const FACE = { dive: 0.5, pop: 1.02, confuse: 0.32, excite: 0.62, startle: 0.6, shy: 1.2, ask: 0.62, work: 1, done: 0.95, yay: 0.95 };
  /* 左右不对称的表情，朝左时整个镜像 */
  const SIDED = new Set(['curious', 'confuse', 'shy', 'ask', 'work']);
  return { A, FACE, SIDED, gait, mirror, add, set, keys, seg };
})();

/* 行为。短绳牵引、眼先头后身、脚踩实、按距离迈步、带速度衔接 */
const LEGS = ['fl', 'fr', 'bl', 'br'],
  PAIR = { fl: 'fr', fr: 'fl', bl: 'br', br: 'bl' },
  PAW = { pawL: ['fl'], pawR: ['fr'], paws: ['fl', 'fr'] };
class Cat {
  constructor() {
    Object.assign(this, {
      x: 0,
      z: 0,
      ax: 0,
      az: 0,
      yaw: Math.PI - 0.95,
      w: 0,
      vx: 0,
      vz: 0,
      sp: 0,
      fwd: 0,
      state: 'free',
      t: 0,
      ph: 0,
      go: 'idle',
      slow: 0,
      quick: 0,
      idle: 0,
      seat: 'stand',
      shown: null,
      vel: null,
      off: null,
      look: 0,
      lookP: 0,
      ex: 0,
      ey: 0,
      att: 0,
      time: 0,
      blink: 2,
      ev: [],
      bend: 0,
      sleepDir: 1,
      opt: {},
      paw: null,
      q: [],
      ft: {},
      hop: 9,
      slip: 0,
      V: { x: 0, z: 0 },
      ln: { vx: 0, vz: 0, fx: 0, fz: 0, gx: 0, gz: 0 },
    });
  }
  static STAY = new Set([
    'purr',
    'lie',
    'sleep',
    'wake',
    'meow',
    'stretch',
    'lick',
    'pounce',
    'curious',
    'confuse',
    'excite',
    'shy',
    'startle',
    'work',
    'done',
    'yay',
    'ask',
    'hear',
    'dive',
    'pop',
  ]);
  static LOCK = new Set(['free', 'meow', 'curious', 'hear']);
  /* 演表情时头还跟多少光点 */
  static AIM = {
    work: 0.1,
    shy: 0,
    confuse: 0,
    curious: 0.4,
    excite: 0.6,
    startle: 0.5,
    done: 0.2,
    yay: 0.2,
    ask: 0.3,
    hear: 0.4,
    dive: 0,
    pop: 0.2,
  };
  static BLEND = {
    sit: 0.34,
    lie: 0.2,
    sleep: 0.12,
    wake: 0.14,
    purr: 0.16,
    confuse: 0.3,
    shy: 0.24,
    startle: 0.07,
    work: 0.3,
    ask: 0.28,
    done: 0.16,
    yay: 0.16,
    dive: 0.09,
    pop: 0.02,
  };
  get busy() {
    return this.state !== 'free';
  }
  get asleep() {
    return this.state === 'lie' || this.state === 'sleep';
  }
  ease(d) {
    this.off = { d, fresh: 1 };
  }
  free(d = 0.16) {
    this.state = 'free';
    this.opt = {};
    this.seat = 'stand';
    this.go = 'idle';
    this.idle = 0;
    this.ease(d);
  }
  play(n, opt = {}) {
    if (PAW[n]) return this.strike(n);
    this.state = n;
    this.t = 0;
    this.opt = opt;
    this.idle = 0;
    this.hitDone = 0;
    this.pivot = null;
    this.dash = null;
    this.paw = null;
    this.q = [];
    this.seat = 'stand';
    this.go = 'idle';
    this.ease(Cat.BLEND[n] || 0.15);
    if (n === 'lie' || n === 'sleep') this.sleepDir = Math.cos(this.yaw) >= 0 ? 1 : -1;
  }
  /* 拍：叠加在当前动作上，跑着也能拍；连点排队 */
  strike(n) {
    if (['work', 'done', 'yay', 'ask', 'startle', 'hear', 'dive', 'pop'].includes(this.state)) return;
    if (this.busy) {
      if (this.asleep) this.hop = 0;
      this.free(0.13);
    }
    if (this.seat !== 'stand') {
      this.seat = 'stand';
      this.ease(0.13);
    }
    this.idle = 0;
    this.pivot = null;
    if (this.dash || this.paw) {
      if (this.q.length < 3) this.q.push(n);
    } else this.paw = { n, t: 0 };
  }
  warpTo(x, z, yaw) {
    this.init = 1;
    Object.assign(this, {
      x,
      z,
      yaw,
      w: 0,
      vx: 0,
      vz: 0,
      sp: 0,
      fwd: 0,
      ft: {},
      lt: null,
      mk: null,
      shown: null,
      vel: null,
      off: null,
      tail: null,
      dash: null,
      pivot: null,
      paw: null,
      q: [],
      lap: null,
      hop: 9,
      V: { x: 0, z: 0 },
      ln: { vx: 0, vz: 0, fx: 0, fz: 0, gx: 0, gz: 0 },
    });
    this.ax = x + 76 * Math.cos(yaw);
    this.az = z + 76 * Math.sin(yaw);
  }
  leap(ex) {
    this.dash = { v: 0, max: Rig.clamp(ex / 0.27, 900, 9000) };
  }

  /* 一小步身体移动 */
  move(h, T, R, slack) {
    const { lerp, clamp, ss, TAU } = Rig,
      wrap = a => ((((a + Math.PI) % TAU) + TAU) % TAU) - Math.PI,
      V = this.V;
    let dx = T.x - this.x,
      dz = T.z - this.z,
      y = Math.hypot(dx, dz) || 1e-6;
    const vs = Math.hypot(V.x, V.z * 0.6);
    // 朝向：看向光点略微靠前的地方；小偏差只动头
    let e;
    if (this.pivot != null) e = wrap(this.pivot - this.yaw);
    else {
      const k = lerp(0.03, 0.09, ss((vs - 300) / 900));
      let lx = V.x * k,
        lz = V.z * k;
      const l = Math.hypot(lx, lz),
        m = 1.3 * R;
      if (l > m) {
        lx *= m / l;
        lz *= m / l;
      }
      const gx = dx + lx,
        gz = dz + lz;
      e = Math.hypot(gx, gz) > 0.42 * R ? wrap(Math.atan2(gz, gx) - this.yaw) : 0;
      if (vs > 160 || y > R * 1.12 || Math.abs(e) > 0.42) this.turning = 1;
      else if (Math.abs(e) < 0.05) this.turning = 0;
      if (!this.turning) e = 0;
    }
    if (Math.abs(e) > 2.2) {
      this.side ||= Math.sin(this.yaw + e / 2) >= -0.12 ? Math.sign(e) : -Math.sign(e);
      if (Math.sign(e) !== this.side) e += this.side * TAU;
    } else if (Math.abs(e) < 1) this.side = 0;
    const W = this.pivot != null ? 9 : 19,
      top = this.pivot != null ? 4.2 : 15;
    this.w = clamp(this.w + (W * W * e - 2 * W * this.w) * h, -top, top);
    const c0 = Math.cos(this.yaw),
      s0 = Math.sin(this.yaw);
    this.yaw += this.w * h;
    const c = Math.cos(this.yaw),
      s = Math.sin(this.yaw);
    if (this.pivot != null) {
      const ox = T.x - R * c - this.x,
        oz = T.z - R * s - this.z,
        l = Math.hypot(ox, oz) || 1e-6,
        k = Math.min(1, (620 * h) / l);
      this.x += ox * k;
      this.z += oz * k;
      return;
    }
    // 短绳：够不着才被牵着走，落后有上限；跳远用冲刺
    if (y > R) {
      let ex = y - R,
        m;
      if (this.dash) {
        const D = this.dash;
        D.max = Math.max(D.max, ex / 0.4);
        D.v = Math.min(D.v + (D.max / 0.075) * h, D.max, ex / 0.055 + 50);
        m = Math.min(ex, D.v * h);
        this.eta = ex / Math.max(D.v, 1);
        if (ex - m < 4) this.dash = null;
      } else m = ex - Math.min(ex * Math.exp(-h / 0.036), 58);
      this.x += (dx / y) * m;
      this.z += (dz / y) * m;
    } else this.dash = null;
    // 够得着：身体慢慢挪到舒服的位置
    if (!this.dash) {
      dx = T.x - this.x;
      dz = T.z - this.z;
      y = Math.hypot(dx, dz) || 1e-6;
      const ox = T.x - R * c - this.x,
        oz = T.z - R * s - this.z,
        l = Math.hypot(ox, oz),
        f = ss(((dx * c + dz * s) / y + 0.1) / 0.75) * (1 - 0.8 * ss((vs - 500) / 900)),
        k = l > slack ? (Math.min((l - slack * 0.6) * (1 - Math.exp(-h / 0.075)), 360 * h) * f) / l : 0;
      this.x += ox * k;
      this.z += oz * k;
    }
  }

  update(dt, tg, o = {}) {
    const { lerp, clamp, ss, mix, KEYS, TAU } = Rig,
      A = Acts.A,
      R = o.reach ?? 76,
      px = 1 / (o.scale || 1),
      sa = o.sa || 1,
      ez = k => 1 - Math.exp(-dt * k),
      wrap = a => ((((a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
    this.time += dt;
    this.t += dt;
    this.blink -= dt;
    this.hop += dt;
    if (this.blink < -0.13) this.blink = 1.6 + Math.random() * 3.6;
    if (!this.init) {
      this.init = 1;
      this.x = this.ax - R * Math.cos(this.yaw);
      this.z = this.az - R * Math.sin(this.yaw);
    }
    const V = this.V,
      stay = Cat.STAY.has(this.state),
      x0 = this.x,
      z0 = this.z,
      T = tg || { x: this.x + R * Math.cos(this.yaw), z: this.z + R * Math.sin(this.yaw) },
      L = (tg && this.lt) || T;
    // 光点速度；一帧跳很远算“跳远”
    const jx = T.x - L.x,
      jz = T.z - L.z,
      jump = Math.hypot(jx, jz * sa) / px;
    if (jump > 150 && !stay) {
      this.leap(Math.hypot(T.x - this.x, T.z - this.z) - R);
      V.x = V.z = 0;
    } else {
      const k = ez(28);
      V.x += (jx / dt - V.x) * k;
      V.z += (jz / dt - V.z) * k;
    }
    this.lt = tg ? { x: T.x, z: T.z } : null;
    this.mk ??= { x: T.x, z: T.z };
    const vp = Math.hypot(V.x, V.z * sa) / px,
      off = Math.hypot(T.x - this.mk.x, (T.z - this.mk.z) * sa) / px,
      ev = o.eye || T;
    this.att += ((vp > 12 ? 1 : 0) - this.att) * ez(vp > 12 ? 16 : 1.3);
    // 睡着：轻碰慢慢醒，快甩立刻弹起来
    if (this.asleep && off > 5) {
      if (vp > 420 || off > 40) {
        this.hop = 0;
        this.free(0.2);
      } else {
        this.play('wake');
      }
      this.mk = { x: T.x, z: T.z };
    } else if (this.state === 'wake' && off > 40) {
      this.hop = 0;
      this.free(0.18);
      this.mk = { x: T.x, z: T.z };
    }
    const st2 = Cat.STAY.has(this.state);
    if (st2) this.held = 1;
    if (tg && !st2) {
      const slack = this.seat === 'stand' ? 11 : 30,
        far = Math.hypot(T.x - this.x, T.z - this.z) - R;
      // 刚演完动作、光点已经走远：跑过去，不能一帧拉过去
      if (this.held && far * px > 40 && !this.dash) this.leap(far);
      this.held = 0;
      if (this.seat !== 'stand' && (far > 12 || Math.hypot(T.x - this.ax, T.z - this.az) > slack)) {
        this.seat = 'stand';
        this.idle = 0;
        this.ease(0.17);
      }
      if (this.pivot != null && off > 6) this.pivot = null;
      if (far * px > 260 && !this.dash && vp < 60) this.leap(far);
      const N = Math.max(1, Math.ceil(dt / 0.005));
      for (let i = 1; i <= N; i++) this.move(dt / N, { x: lerp(L.x, T.x, i / N), z: lerp(L.z, T.z, i / N) }, R, slack);
    } else {
      this.w = 0;
      this.dash = null;
    }
    // 演动作时原地转向：绕着光点转
    if (this.state === 'dive' || this.state === 'pop') this.yaw += wrap((this.opt.face ?? this.yaw) - this.yaw) * ez(16);
    else if (st2) {
      const cx = this.x + R * Math.cos(this.yaw),
        cz = this.z + R * Math.sin(this.yaw);
      if (this.opt.face != null) this.yaw += wrap(this.opt.face - this.yaw) * ez(12);
      if (this.asleep && (this.t > 1.35 || this.state === 'sleep'))
        this.yaw += wrap((this.sleepDir > 0 ? 0.12 : Math.PI - 0.12) - this.yaw) * ez(2.6);
      this.x = cx - R * Math.cos(this.yaw);
      this.z = cz - R * Math.sin(this.yaw);
    }
    const c = Math.cos(this.yaw),
      s = Math.sin(this.yaw);
    this.ax = this.x + R * c;
    this.az = this.z + R * s;
    this.gap = Math.hypot(T.x - this.ax, (T.z - this.az) * sa) / px;
    this.vx = st2 ? 0 : (this.x - x0) / dt;
    this.vz = st2 ? 0 : (this.z - z0) / dt;
    const v = Math.hypot(this.vx, this.vz * 0.62);
    this.sp += (v - this.sp) * ez(22);
    this.fwd += (this.vx * c + this.vz * s - this.fwd) * ez(22);

    // 停下后的节奏：0.5 秒转向你，1 秒坐下，再过 2.2 秒躺下
    if ((off > 7 && this.seat === 'stand') || this.paw || this.dash || this.busy) {
      this.idle = 0;
      if (!this.asleep && this.state !== 'wake') this.mk = { x: T.x, z: T.z };
    } else this.idle += dt;
    if (this.seat !== 'stand' && off > 7) {
      this.idle = Math.min(this.idle, 1.2);
      this.mk = { x: T.x, z: T.z };
    }
    if (!this.busy && !o.stay && !this.paw) {
      const q = this.idle;
      if (this.seat === 'stand') {
        if (q > 0.5 && this.pivot == null && this.sp < 60) {
          const g = Math.cos(this.yaw) >= 0 ? 1.02 : Math.PI - 1.02;
          if (Math.abs(wrap(g - this.yaw)) > 0.3) {
            this.pivot = g;
            this.mk = { x: T.x, z: T.z };
          }
        }
        if (this.pivot != null && Math.abs(wrap(this.pivot - this.yaw)) < 0.035) this.pivot = null;
        if (q > 1 && this.pivot == null && this.sp < 25 && this.att < 0.3) {
          this.seat = 'sit';
          this.ease(0.34);
        }
      } else if (this.seat === 'sit' && q > 9) {
        this.seat = 'loaf';
        this.ease(0.5);
      } else if (q > 14) {
        this.play('lie');
        this.t = 1.25;
      }
    }

    // 底层姿势
    let res;
    const mv = this.sp;
    if (this.busy) {
      const a = A[this.state];
      res = a.f(a.loop ? this.t : Math.min(this.t, a.d));
      if (res.hit && this.t >= res.hit && !this.hitDone) {
        this.hitDone = 1;
        this.ev.push(['hit', res.paw, res.big]);
      }
      if (res.tap > (this.tapN || 0)) this.ev.push(['hit', Math.cos(this.opt.face ?? this.yaw) < 0 ? 'fl' : 'fr']);
      this.tapN = res.tap || 0;
      if (this.state === 'lie' && this.t >= a.d) {
        this.state = 'sleep';
        this.t = 0;
      } else if ((!a.loop && this.t >= a.d) || (this.opt.for && this.t >= this.opt.for)) {
        const q = this.opt,
          was = this.state;
        this.free(0.16);
        this.mk = { x: T.x, z: T.z };
        this.ev.push(['end', was]);
        if (q.then) this.play(q.then, q.thenOpt || { face: q.face });
      }
    } else if (this.seat !== 'stand') {
      res = A[this.seat].f(this.time);
      // 坐着等的时候偶尔歪头看你、眨一只眼
      const q = this.idle,
        k = this.seat === 'sit' ? ss((q - 3.4) / 0.35) * (1 - ss((q - 5) / 0.4)) : 0;
      res.hl = 0.2 * k;
      if (k > 0.3) res.eye = 'curious';
      else if (this.seat === 'sit' && q > 7 && q < 7.7) res.eye = 'wink';
    } else {
      // 走跑两道门槛；进入时从最接近当前脚位的一拍开始
      const was = this.go;
      this.slow = mv < 24 ? this.slow + dt : 0;
      if (this.go === 'run') {
        if (mv < 300) this.go = mv < 50 ? 'idle' : 'walk';
      } else if (mv > 430 && (this.quick += dt) > 0.05) this.go = 'run';
      else if (this.go === 'walk') {
        if (this.slow > 0.05) this.go = 'idle';
      } else if (mv > 52 && this.pivot == null) this.go = 'walk';
      if (mv < 430) this.quick = 0;
      if (this.go !== was) {
        if (this.go !== 'idle') this.ph = this.match(this.go === 'run' ? 1 : 0);
        this.ease(this.go === 'idle' ? 0.18 : 0.12);
      }
      if (this.go === 'idle') {
        res = A.idle.f(this.time);
        this.slip = 0;
      } else res = { p: this.stride(dt, mv) };
    }
    let p = { ...res.p };
    const mir = this.busy && Acts.SIDED.has(this.state) && (this.opt.face != null ? Math.cos(this.opt.face) < 0 : Math.cos(this.yaw) < 0);
    let look0 = res.eye;
    if (mir) {
      p = Acts.mirror(p);
      look0 = Rig.eyeFlip(Rig.eyeOf(res.eye, p));
    } else if (this.asleep && this.sleepDir < 0 && Math.abs(p.k) > 0.0005) p = Acts.mirror(p);
    // 朝左坐、趴时尾巴也换边，始终绕在身后看得见的一侧
    else if (
      (this.seat !== 'stand' || ['lick', 'done', 'yay', 'lie'].includes(this.state)) &&
      (this.asleep ? this.sleepDir < 0 : Math.cos(this.yaw) < 0)
    ) {
      p.ty = -p.ty;
      p.tw = -p.tw;
    }

    if (res.hl) p.hl += mir ? -res.hl : res.hl;
    // 伸爪碰光点
    if (res.touch) {
      const dx = ev.x - this.x,
        dz = ev.z - this.z,
        m = Math.hypot(dx, dz) || 1,
        q = Math.min(1, 96 / m),
        f = clamp((dx * c + dz * s) * q - 6, 46, 92),
        r = clamp((dz * c - dx * s) * q, -34, 44);
      const n = mir ? 'fl' : 'fr';
      p[n + 'f'] = lerp(p[n + 'f'], f, res.touch);
      p[n + 'r'] = lerp(p[n + 'r'], mir ? Math.min(r, 34) : r, res.touch);
    }
    // 爪子叠加
    if (!this.paw && this.q.length && (!this.dash || this.eta < 0.08)) this.paw = { n: this.q.shift(), t: 0 };
    let hitLegs = [];
    if (this.paw) hitLegs = this.swipe(dt, p, ev, c, s);

    // 带速度的衔接：从当前姿势和当前速度平滑过渡，不顿不跳
    if (this.off && this.shown) {
      const q = this.off,
        W = 6.2 / q.d;
      if (q.fresh) {
        q.fresh = 0;
        q.t = 0;
        q.a = {};
        q.b = {};
        for (const k of KEYS) {
          const a = this.shown[k] - p[k];
          let v0 = this.vel?.[k] || 0;
          const lim = Math.abs(a) * W * (a * v0 > 0 ? 0.45 : 1);
          v0 = clamp(v0, -lim, lim);
          q.a[k] = a;
          q.b[k] = v0 + W * a;
        }
      }
      q.t += dt;
      const f = Math.exp(-W * q.t);
      let m = 0;
      for (const k of KEYS) {
        const d = (q.a[k] + q.b[k] * q.t) * f;
        p[k] += d;
        m = Math.max(m, Math.abs(d));
      }
      if (q.t > q.d && m < 0.05) this.off = null;
    }
    this.vel ??= {};
    if (this.shown) for (const k of KEYS) this.vel[k] = (p[k] - this.shown[k]) / dt;
    this.shown = { ...p };

    // 惯性：加速时身体微微后坐，刹车时往前送，幅度封顶
    const l = this.ln,
      cap = (a, m) => m * Math.tanh(a / m);
    for (let i = 0; i < 4; i++) {
      const h = dt / 4,
        k = 1 - Math.exp(-h / 0.03);
      l.vx += (this.vx - l.vx) * k;
      l.vz += (this.vz - l.vz) * k;
      l.gx += ((l.vx - l.fx) * 280 - l.gx * 19) * h;
      l.gz += ((l.vz - l.fz) * 280 - l.gz * 19) * h;
      l.fx += l.gx * h;
      l.fz += l.gz * h;
    }
    const lx = l.fx - l.vx,
      lz = l.fz - l.vz,
      on = this.state === 'free' && this.seat === 'stand' ? 1 : 0;
    this.lw = (this.lw || 0) + (on - (this.lw || 0)) * ez(12);
    const X = cap((lx * c + lz * s) * 0.018, 11) * this.lw,
      Y = cap((lz * c - lx * s) * 0.014, 8) * this.lw;
    p.hf += X * 0.3;
    p.cf += X * 0.65;
    p.kf += X * 1.1;
    p.ku -= Math.abs(X) * 0.25;
    p.hp += X * 0.011;
    p.hl -= Y * 0.014;
    p.ear += Math.max(0, -X) * 0.018;
    // 小跳：被惊醒、急转
    const hop = this.hop < 0.28 ? 15 * Math.sin((Math.PI * this.hop) / 0.28) : 0,
      tw = on * 9 * ss((Math.abs(this.w) - 9) / 6);
    p.lift += hop + tw;

    // 眼先、头后、身再跟
    const still = this.asleep || ['purr', 'wake', 'stretch'].includes(this.state),
      gx = ev.x + V.x * 0.09 - this.x,
      gz = ev.z + V.z * 0.09 - this.z,
      gd = Math.hypot(gx, gz),
      yy = this.yaw + (res.yaw || 0);
    const ang = gd > 0.45 * R ? wrap(Math.atan2(gz, gx) - this.yaw) : 0,
      at = lerp(this.seat === 'stand' ? 0.75 : 0.3, 1, this.att) * (this.busy ? (Cat.AIM[this.state] ?? 1) : 1),
      cam = clamp(wrap(Math.PI / 2 - yy), -1, 1),
      near = 1 - ss((gd - R * 0.8) / (R * 1.6));
    const want = still
      ? 0
      : clamp(ang, -1, 1) * 0.78 * at * (Math.abs(ang) > 2.6 ? 0.3 : 1) +
        cam * lerp(0.42, Math.sin(yy) < 0.25 ? 0.44 : 0.22, this.att) * (1 - 0.35 * Math.min(1, Math.abs(ang)));
    this.ex += ((still ? 0 : clamp((ang - this.look) * 1.5 * at, -1.5, 1.5)) - this.ex) * ez(34);
    this.ey += ((still ? 0 : -near * at * 1.1) - this.ey) * ez(34);
    this.look += (want - this.look) * ez(15);
    this.lookP += ((still ? 0 : -near * at * 0.13) - this.lookP) * ez(12);
    if (on) p.pup = clamp(p.pup + 0.3 * ss((vp - 300) / 900), 0, 1);

    const lid = this.blink < 0 && p.open > 0.4 ? Math.abs(this.blink + 0.065) / 0.065 : 1,
      want2 = Rig.eyeOf(look0 ?? res.eye, p);
    this.face = this.face ? Rig.eyeMix(this.face, want2, ez(this.state === 'startle' ? 40 : 20)) : want2;
    // 电脑：被打断时先合上再收起
    if (res.lap) this.lap = { ...res.lap };
    else if (this.lap) {
      this.lap.open *= 1 - ez(16);
      if (this.lap.open < 0.25) this.lap.k -= dt * 5;
      if (this.lap.k <= 0) this.lap = null;
    }
    this.bend += (clamp(this.w * 0.0009, -0.01, 0.01) - this.bend) * ez(16);
    this.feet(dt, p, yy, hitLegs, hop + tw);
    this.res = res;
    this.final = p;
    const name = this.busy ? this.state : this.seat !== 'stand' ? this.seat : this.go;
    this.view = {
      yaw: yy,
      pitch: res.pitch || 0,
      bend: this.bend,
      lookYaw: this.look,
      lookPitch: this.lookP,
      px: this.ex,
      py: this.ey,
      eye: this.face,
      lid,
      lap: this.lap,
      time: this.time,
    };
    this.view.tail = (this.tail ??= new Rig.Tail()).step(dt, p, this.view, this.x, this.z, name);
  }

  /* 步子由走过的距离推动；快了先拉长步幅，再到步频上限 */
  stride(dt, mv) {
    const { ss, clamp, lerp } = Rig,
      run = this.go === 'run',
      base = run ? 215 : 86,
      top = run ? 4.5 : 3.5,
      st = clamp(mv / (base * (run ? 2.9 : 2.4)), 1, run ? 1.38 : 1.32),
      dir = Math.abs(this.fwd) > 0.35 * mv && this.fwd < 0 ? -1 : 1,
      need = mv / (base * st);
    this.slip = ss((need / top - 1) / 0.35);
    let f = Math.min(need, top * (1 + 0.18 * this.slip));
    if (run) f = Math.max(f, 1.7);
    this.ph += dir * f * dt;
    const p = Acts.gait(this.ph, run ? 1 : 0, 1, st);
    if (run) p.lift += 6 * this.slip * Math.max(0, Math.sin(this.ph * TAU2));
    return p;
  }
  match(run) {
    let best = 0,
      b = 1e9;
    for (let i = 0; i < 24; i++) {
      const g = Acts.gait(i / 24, run),
        d = LEGS.reduce((m, n) => {
          const f = this.ft[n];
          return f ? m + (g[n + 'f'] - f.lf) ** 2 + 2 * (g[n + 'u'] - f.lu) ** 2 : m;
        }, 0);
      if (d < b) {
        b = d;
        best = i / 24;
      }
    }
    return best;
  }

  /* 拍一下：身体动作叠加，爪子落点对准光点 */
  swipe(dt, p, dot, c, s) {
    const { ss, lerp, clamp, KEYS, STAND } = Rig,
      w = this.paw,
      a = Acts.A[w.n],
      legs = PAW[w.n],
      big = w.n === 'paws';
    w.t += dt * (this.q.length ? 1.5 : 1);
    const t = Math.min(w.t, a.d),
      r = a.f(t),
      g = r.p,
      hit = r.hit;
    if (w.t >= hit && !w.hit) {
      w.hit = { x: dot.x, z: dot.z };
      this.ev.push(['hit', r.paw, r.big]);
    }
    const mv = this.go === 'idle' ? 0 : 1;
    w.m = w.m == null ? mv : w.m + (mv - w.m) * (1 - Math.exp(-dt * 18));
    const k = ss(w.t / 0.045) * (1 - ss((w.t - hit - 0.14) / (a.d - hit - 0.14)));
    for (const q of KEYS) {
      const n = q.slice(0, 2);
      if (/^(f|b)[lr][fur]$/.test(q)) {
        if (legs.includes(n)) p[q] = lerp(p[q], g[q], k);
        else if (big) p[q] += (g[q] - STAND[q]) * (1 - w.m);
      } else p[q] += (g[q] - STAND[q]) * (1 - (big ? 0.45 : 0.4) * w.m);
    }
    const H = w.hit || dot,
      dx = H.x - this.x,
      dz = H.z - this.z,
      lf = dx * c + dz * s - 6,
      lr = dz * c - dx * s,
      land = a.f(hit).p,
      e = ss((w.t - hit * 0.45) / (hit * 0.55)) * (1 - ss((w.t - hit - 0.08) / 0.12));
    let of = lf - land[legs[0] + 'f'],
      or = lr - (big ? 0 : land[legs[0] + 'r']);
    const m = Math.hypot(of, or);
    if (m > 44) {
      of *= 44 / m;
      or *= 44 / m;
    }
    for (const n of legs) {
      p[n + 'f'] += of * e;
      p[n + 'r'] += or * e;
    }
    p.cf += of * e * 0.22;
    p.kf += of * e * 0.2;
    if (this.q.length && w.hit && w.t > hit + 0.07) {
      this.paw = { n: this.q.shift(), t: 0.03 };
      this.ease(0.08);
    } else if (w.t >= a.d) {
      this.paw = null;
      this.idle = 0;
    }
    return legs;
  }

  /* 踩实的脚：落地就钉在地上，身体移开一段才抬脚换步，对角错开 */
  feet(dt, p, yaw, busyLegs, air) {
    const { ss, lerp, clamp } = Rig,
      c = Math.cos(yaw),
      s = Math.sin(yaw),
      lock = Cat.LOCK.has(this.state) && air < 1.5 && p.lift < (this.go === 'run' ? 13 : 5),
      ez = k => 1 - Math.exp(-dt * k),
      v = Math.hypot(this.vx, this.vz * 0.62) + Math.abs(this.w) * 40,
      dur = clamp(0.17 - v * 1.4e-4, 0.085, 0.17),
      cand = [];
    let n0 = 0;
    for (const n of LEGS) {
      const F = p[n + 'f'],
        U = p[n + 'u'],
        Q = p[n + 'r'],
        wx = this.x + F * c - Q * s,
        wz = this.z + F * s + Q * c,
        f = (this.ft[n] ??= { x: wx, z: wz, dx: 0, dz: 0, h: 0, on: 1 });
      f.wx = wx;
      f.wz = wz;
      if (!lock || U > 14.5 || busyLegs.includes(n)) {
        f.st = null;
        f.on = 0;
        const k = 1 - ez(busyLegs.includes(n) ? 34 : 22);
        f.dx *= k;
        f.dz *= k;
        f.h *= k;
      } else if (f.st) {
        const q = f.st;
        q.t = Math.min(1, q.t + dt / q.d);
        const ax = wx + clamp(this.vx * q.d * 0.5, -32, 32),
          az = wz + clamp(this.vz * q.d * 0.5, -32, 32),
          hold = q.ax == null ? 1 : 1 - ss((q.t - 0.4) / 0.35);
        q.ax = q.ax == null ? ax : lerp(q.ax, ax, hold);
        q.az = q.az == null ? az : lerp(q.az, az, hold);
        const m = ss(q.t);
        f.dx = lerp(q.x, q.ax, m) - wx;
        f.dz = lerp(q.z, q.az, m) - wz;
        f.h = q.h * Math.sin(Math.PI * q.t);
        if (q.t >= 1) {
          f.st = null;
          f.h = 0;
          f.on = 1;
          f.x = wx + f.dx;
          f.z = wz + f.dz;
        } else n0++;
      } else {
        if (!f.on) {
          f.on = 1;
          f.x = wx + f.dx;
          f.z = wz + f.dz;
        }
        f.dx = f.x - wx;
        f.dz = f.z - wz;
        f.h *= 1 - ez(30);
        if (this.slip > 0) {
          const k = 1 - ez(26 * this.slip);
          f.dx *= k;
          f.dz *= k;
          f.x = wx + f.dx;
          f.z = wz + f.dz;
        }
        cand.push([Math.hypot(f.dx, f.dz * 0.8), n, f]);
      }
    }
    cand.sort((a, b) => b[0] - a[0]);
    const calm = this.go === 'idle' && this.sp < 30 && Math.abs(this.w) < 0.5,
      lim = calm ? 6 : this.go === 'run' ? 28 : 19,
      max = this.go === 'run' ? 40 : 36;
    for (const [d, n, f] of cand)
      if (d > max || (d > lim && n0 < 2 && !this.ft[PAIR[n]].st)) {
        f.st = { t: 0, d: d > max ? dur * 0.7 : dur, x: f.x, z: f.z, h: clamp(4 + d * 0.28, 5, 14) };
        n0++;
      }
    for (const n of LEGS) {
      const f = this.ft[n],
        l = Math.hypot(f.dx, f.dz);
      if (l > 64) {
        f.dx *= 64 / l;
        f.dz *= 64 / l;
      }
      f.x = f.wx + f.dx;
      f.z = f.wz + f.dz;
      p[n + 'f'] += f.dx * c + f.dz * s;
      p[n + 'r'] += f.dz * c - f.dx * s;
      p[n + 'u'] += f.h;
      f.lf = p[n + 'f'];
      f.lu = p[n + 'u'];
    }
  }
}
const TAU2 = Math.PI * 2;
export { Rig, Acts, Cat };
