/* 小猫：平时待在右下角的洞里。点一下说句话，它就去干活；选了「跟着我」才跟着光标跑。
   来去都走任意门。只在本页演示，不请求账号、不运行任务 */
import { make } from '../goods/index.mjs';
import { W as words } from '../i18n/index.ts';
import { Acts, Cat, Rig } from './engine.mjs';
const { TAU, lerp, clamp, ss, CAM } = Rig,
  SA = Math.sin(CAM),
  CA = Math.cos(CAM),
  E = Rig.THEME,
  root = document.documentElement,
  $ = s => document.querySelector(s);
const still = matchMedia('(prefers-reduced-motion: reduce)'),
  mouse = matchMedia('(hover:hover) and (pointer:fine)');
const copy = () => words.cat;
const cat = new Cat(),
  ptr = { x: 0, y: 0, in: 0, down: 0, out: 0 },
  fx = [],
  hist = [];
let W,
  H,
  D,
  S,
  now = 0,
  place = 'none',
  hm = null,
  warp = null,
  job = null,
  say = null,
  aim = null,
  follow = false;
/* 默认待在角落；选过「跟着我」的人，下次来还跟着 */
try {
  follow = localStorage.getItem('dokod.follow') === 'on';
} catch {}
const S0 = () => 0.4,
  Sh = () => 0.38,
  on = () => follow && mouse.matches && !still.matches;

/* 画布只有小猫身边那一小块，跟着它走，不铺满整页 */
const BW = 600,
  BH = 440;
let cv,
  g,
  ox = 0,
  oy = 0;
const size = () => {
  D = Math.min(2, devicePixelRatio || 1);
  W = root.clientWidth;
  H = innerHeight;
  if (cv) {
    cv.width = BW * D;
    cv.height = BH * D;
  }
  S = place === 'home' ? Sh() : S0();
};
/* 首屏看不到它，第一次露面才建画布，不提前占显存 */
const mount = () => {
  if (cv) return;
  cv = Object.assign(document.createElement('canvas'), { id: 'cat' });
  cv.setAttribute('aria-hidden', 'true');
  g = cv.getContext('2d');
  FONT = getComputedStyle(document.body).fontFamily;
  size();
  box.before(cv);
};
const gnd = (x, y) => ({ x: x / S, z: y / SA / S }),
  scr = (x, z, y = 0) => [x * S, z * SA * S - y * CA * S];

/* ---- 它身边的气泡：点一下出输入框，做完出成品 ---- */
const el = (t, c, x) => {
  const e = document.createElement(t);
  if (c) e.className = c;
  if (x != null) e.textContent = x;
  return e;
};
/* 只有这三个示例，随机出现，不连着重复。成品图按顺序对应，词条换哪种语言都一样 */
const TRY = () => copy().tries,
  GOOD = ['chess', 'bugs', 'os'];
const box = el('div');
box.id = 'catbox';
box.hidden = true;
box.style.left = box.style.top = 0;
box.innerHTML = `<form><input type="text" maxlength="60" autocomplete="off" enterkeyhint="send"><button type="submit" class="go"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 16V4.500M4.800 9.500 10 4.300l5.200 5.200"/></svg></button></form><div class="opt"><small></small><button type="button" class="fol"></button></div><div class="card" role="status"><figure></figure><p><b></b><small></small></p></div><a class="try" target="_blank" rel="noopener noreferrer"></a><b class="tail" aria-hidden="true"></b>`;
const q = s => box.querySelector(s),
  form = q('form'),
  inp = q('input'),
  folB = q('.fol'),
  key = el('button', 'cat-key');
key.type = 'button';
let mode = null,
  ti = Math.floor(Math.random() * 3);
const nextTry = () => {
  ti = (ti + 1 + Math.floor(Math.random() * 2)) % 3;
  hintPh();
};
function paint() {
  inp.setAttribute('aria-label', copy().label);
  q('.go').setAttribute('aria-label', copy().send);
  q('.opt small').textContent = copy().play;
  folB.textContent = follow ? copy().stay : copy().follow;
  folB.hidden = !mouse.matches || still.matches;
  q('.card b').textContent = copy().done;
  q('.card small').textContent = copy().fake;
  q('.try').textContent = copy().go;
  key.textContent = copy().open;
  hintPh();
}
const hintPh = () => {
  const L = TRY();
  inp.placeholder = copy().hint(L[ti % L.length]);
};
/* 输入框开着、页面在前台，才轮换示例 */
let hintT = 0;
const hints = () => {
  clearInterval(hintT);
  hintT = mode === 'ask' && !document.hidden ? setInterval(() => inp.value || nextTry(), 2600) : 0;
};
/* 气泡贴着它的头顶，上面放不下就放到脚下；打开后位置不动，不跟着呼吸晃 */
function anchor() {
  if (place === 'home' && hm) {
    const [x, y] = homeAt();
    return [x, y - 92 * S, y + 34 * S];
  }
  const b = warp?.b;
  if (b && place !== 'out') {
    const [x, y] = scr(b.x, b.z);
    return [x, y - 196 * S, y + 44 * S];
  }
  const [x, y] = scr(cat.x, cat.z);
  return [x + 44 * S * Math.cos(cat.yaw), Math.min(y - 172 * S, earY - 4), y + 26 * S];
}
let earY = 1e9,
  bx = 0,
  by = 0,
  bw = 0,
  bh = 0,
  slide = 0;
/* 不带 dt：重新量尺寸，直接就位；带 dt：用量好的尺寸，跟着它滑过去 */
function put(dt = 0) {
  if (!mode) return;
  if (!dt) {
    bw = box.offsetWidth;
    bh = box.offsetHeight;
  }
  const [x, a, b] = anchor(),
    w = bw,
    h = bh,
    X = clamp(x - w / 2, 12, W - w - 12),
    up = a - h - 10 > 66,
    Y = up ? a - h - 10 : Math.min(b + 10, H - h - 12);
  if (dt) {
    const d = Math.hypot(X - bx, Y - by);
    if (d > 7) slide = 1;
    else if (d < 0.6) slide = 0;
    if (!slide) return;
    const k = 1 - Math.exp(-dt * 14);
    bx += (X - bx) * k;
    by += (Y - by) * k;
  } else {
    bx = X;
    by = Y;
    slide = 0;
  }
  box.style.translate = `${Math.round(bx)}px ${Math.round(by)}px`;
  box.classList.toggle('cat-down', !up);
  box.style.setProperty('--tip', clamp(x - X, 24, w - 24) + 'px');
}
function open(m) {
  mode = m;
  say = null;
  intro = null;
  rouse();
  box.className = 'cat-' + m;
  box.hidden = false;
  paint();
  put();
  box.classList.remove('cat-in');
  void box.offsetWidth;
  box.classList.add('cat-in');
  if (m === 'ask') {
    byKey = called;
    called = false;
    inp.value = '';
    nextTry();
    inp.focus({ preventScroll: true });
  }
  hints();
}
function close() {
  if (!mode) return;
  mode = null;
  box.hidden = true;
  hot = 0;
  hints();
  if (still.matches) sync();
}
/* 收起气泡。成品卡要连任务一起收尾，只关卡片会让它一直停在「等你看」 */
const shut = () => (mode === 'card' ? finish() : close());
function ask() {
  if (job?.p === 'yay') job = null;
  if (job || warp || mode) return;
  if (place === 'out') {
    aim = null;
    cat.q = [];
    cat.paw = null;
    if (cat.asleep) {
      cat.hop = 0;
      cat.free(0.2);
    } else if (cat.busy) cat.free();
  }
  open('ask');
}
/* 从键盘入口叫它：还没钻出来就先记着，出来了再开 */
let called = false,
  byKey = false;
key.onclick = () => {
  key.focus({ preventScroll: true });
  called = true;
  if (place !== 'none') ask();
};
box.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || mode !== 'ask') return;
  if (byKey) key.focus({ preventScroll: true });
  close();
});
addEventListener('keydown', e => {
  if (e.key === 'Escape' && mode === 'card') finish();
});
form.onsubmit = e => {
  e.preventDefault();
  const L = TRY();
  send(inp.value.trim() || L[ti % L.length]);
};
folB.onclick = () => setFollow(!follow);
q('.card').onclick = q('.try').onclick = () => finish();
function setFollow(v) {
  follow = v;
  try {
    localStorage.setItem('dokod.follow', v ? 'on' : 'off');
  } catch {}
  paint();
  close();
  if (!v && place === 'out' && !job) {
    aim = null;
    talk(copy().park, 1.2);
    leaveT = 0.9;
  } else if (v && place === 'home') talk(copy().coming, 0.9);
}
let leaveT = 0;

/* 自我介绍只有两句：我能做什么，怎么用我 */
let intro = null;
const LINES = () => [copy().hi, mouse.matches ? copy().click : copy().tap];
const introduce = asked => {
  intro = { i: -1, t: 0, asked };
};
function introStep(dt) {
  if (!intro || mode || job || warp) return;
  /* 主动打招呼不盖住正文：字滚到气泡底下就不说了。你问它的，说完 */
  if (!intro.asked && place === 'home' && crowd.size) {
    intro = say = null;
    return;
  }
  intro.t -= dt;
  if (intro.t > 0) return;
  const L = LINES();
  if (++intro.i >= L.length) {
    intro = null;
    return;
  }
  const d = 2.4;
  talk(L[intro.i], d);
  intro.t = d + 0.35;
}

/* ---- 小东西：画法照原稿 ---- */
function ell(g, x, y, rx, ry, c) {
  g.fillStyle = c;
  g.beginPath();
  g.ellipse(x, y, rx, ry, 0, 0, TAU);
  g.fill();
}
const talk = (t, d = 1.8) => (say = { t, k: 0, d, a: 0 });
let FONT = 'sans-serif';
function bubble(g, s, x, y) {
  const k = ss(s.k);
  g.save();
  g.globalAlpha = k;
  g.font = `600 13px ${FONT}`;
  const w = g.measureText(s.t).width + 24,
    h = 30,
    X = clamp(x, w / 2 + 12, W - w / 2 - 12),
    Y = Math.max(y, 72 + h);
  g.translate(X, Y + (1 - k) * 6);
  const t = clamp(x - X, -w / 2 + 20, w / 2 - 20),
    body = () => {
      g.beginPath();
      g.roundRect(-w / 2, -h, w, h, 15);
      g.moveTo(t - 7, -2);
      g.quadraticCurveTo(t, -1, t + 2, 9);
      g.quadraticCurveTo(t + 8, 4, t + 9, -2);
    };
  body();
  g.strokeStyle = '#1012171f';
  g.lineWidth = 2;
  g.stroke();
  g.fillStyle = '#fff';
  g.fill();
  g.fillStyle = E.body;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(s.t, 0, -h / 2 + 1);
  g.restore();
}
function effects(g, a, res, k, dt, ox, oy, time) {
  const hx = ox + a.head[0],
    hy = oy + a.head[1];
  if (res.zz) {
    for (let i = 0; i < 3; i++) {
      const q = (time / 2.7 + i / 3) % 1,
        s = (7 + q * 8) * k,
        x = hx + (60 + q * 34 + Math.sin(q * 6) * 5) * k,
        y = hy - (44 + q * 92) * k;
      g.save();
      g.globalAlpha = Math.min(1, q * 5) * (1 - q ** 3);
      g.strokeStyle = E.body;
      g.lineWidth = (2.6 + q * 1.6) * k;
      g.lineJoin = g.lineCap = 'round';
      g.beginPath();
      g.moveTo(x - s, y - s);
      g.lineTo(x + s * 0.9, y - s * 1.15);
      g.lineTo(x - s * 0.9, y + s * 0.9);
      g.lineTo(x + s, y + s * 0.8);
      g.stroke();
      g.restore();
    }
  }
  for (let i = fx.length; i--;) {
    const f = fx[i];
    f.t += dt;
    const q = f.t / f.d;
    if (q >= 1) {
      fx.splice(i, 1);
      continue;
    }
    g.save();
    const e = 1 - (1 - q) ** 3,
      R = (14 + e * f.r) * k;
    g.globalAlpha = (1 - q) * 0.9;
    g.strokeStyle = E.eye;
    g.lineWidth = 2.6 * k;
    g.beginPath();
    g.ellipse(f.x, f.y, R, R * SA * 0.95, 0, 0, TAU);
    g.stroke();
    g.restore();
  }
}
const tapFx = (a, ox, oy, paw, k, big) => {
  const p = paw === 'fl' ? a.paws.fl : paw === 'fr' ? a.paws.fr : [(a.paws.fl[0] + a.paws.fr[0]) / 2, (a.paws.fl[1] + a.paws.fr[1]) / 2];
  fx.push({ x: ox + p[0], y: oy + p[1] + 6 * k, t: 0, d: 0.5, r: big ? 100 : 58 });
};
const side = () => (Math.cos(cat.yaw) >= 0 ? 1 : -1),
  faceTo = n => {
    const a = Acts.FACE[n] || 1;
    return side() > 0 ? a : Math.PI - a;
  },
  act = (n, o = {}) => cat.play(n, { face: faceTo(n), ...o });

/* ---- 任意门 ---- */
const HR = 96,
  IN = '#10275E',
  holes = [];
const openHole = (x, z, r = 1) => {
  const h = { x, z, r: 0, v: 0, to: r };
  holes.push(h);
  return h;
};
function holeStep(dt) {
  for (let i = holes.length; i--;) {
    const h = holes[i],
      n = 4,
      d = dt / n;
    for (let j = 0; j < n; j++) {
      h.v += ((h.to - h.r) * (h.to ? 520 : 900) - h.v * (h.to ? 27 : 60)) * d;
      h.r = Math.max(0, h.r + h.v * d);
    }
    if (!h.to && h.r < 0.02) holes.splice(i, 1);
  }
}
function drawHole(g, x, y, k, r) {
  const a = HR * r * k,
    b = a * SA * 0.92;
  if (a < 2) return;
  ell(g, x, y, a + 9 * k, b + 8 * k, '#fff');
  ell(g, x, y, a + 4.5 * k, b + 4 * k, E.eye);
  if (b > 4 * k) ell(g, x, y, a - 4 * k, b - 3.5 * k, IN);
}
function inHole(g, x, y, k, r, f) {
  const a = Math.max(0, HR * r * k - 4 * k),
    b = a * SA * 0.92;
  g.save();
  g.beginPath();
  g.rect(x - 4000, y - 4000, 8000, 4000);
  g.ellipse(x, y, a, Math.max(0, b - 1.5 * k), 0, 0, Math.PI);
  g.clip();
  f();
  g.restore();
}
/* 出口：光标旁边，脸朝着你，不出屏幕 */
function exitSpot(px, py) {
  const s = px < W * 0.5 ? -1 : 1,
    yaw = s > 0 ? 1.02 : Math.PI - 1.02,
    m = (70 * S) / 0.62,
    sx = clamp(px, m, W - m),
    sy = clamp(py, (150 * S) / 0.62, H - 60),
    q = gnd(sx, sy);
  return { x: q.x - 76 * Math.cos(yaw), z: q.z - 76 * Math.sin(yaw), yaw };
}
/* 家：右下角。只有一个洞和半个头，没有别的框 */
const homeAt = () => [W - HR * Sh() - 18, H - 24];
const small = () => W <= 760;
const homeSpot = () => {
  const [x, y] = homeAt();
  return { ...gnd(x, y), yaw: Math.PI - 1.02 };
};
const cornerSpot = () => {
  const [x, y] = homeAt();
  return { ...gnd(x - 40, y - 6), yaw: Math.PI - 1.02 };
};
/* o：home 回家；paper 先递成品；at 指定出口；ready 等页面滚到位；then 出来以后 */
function startWarp(o = {}) {
  if (warp) return false;
  if (place === 'out') {
    if (cat.lap && !o.force) return false;
    if (cat.asleep || cat.busy || cat.seat !== 'stand') cat.free(0.1);
    cat.play('dive', { face: side() > 0 ? 0.5 : Math.PI - 0.5 });
    warp = { ph: 'in', t: 0, ...o, a: null };
  } else if (place === 'home') {
    if (o.home && !o.paper) return false;
    warp = { ph: 'duck', t: 0, ...o };
  } else warp = { ph: 'gone', t: 0, ...o };
  return true;
}
function warpStep(dt) {
  const w = warp;
  if (!w) return;
  w.t += dt;
  if (w.ph === 'in') {
    if (!w.a && w.t > 0.07) w.a = openHole(cat.x + 20 * Math.cos(cat.opt.face), cat.z + 20 * Math.sin(cat.opt.face));
    if (w.t > 0.56) {
      w.ph = 'gone';
      w.t = 0;
      w.a.to = 0;
      place = 'none';
      cat.free();
      w.go?.();
    }
  } else if (w.ph === 'duck') {
    hm.k *= Math.exp(-dt * 20);
    if (hm.k < 0.03) {
      hm.b.to = 0;
      hm = null;
      place = 'none';
      w.ph = 'gone';
      w.t = 0;
      w.go?.();
    }
  } else if (w.ph === 'gone') {
    const n = hist.at(-1),
      p = hist.at(-3),
      fast =
        !w.at &&
        !w.home &&
        ptr.in &&
        n &&
        p &&
        performance.now() - n[0] < 45 &&
        Math.hypot(n[1] - p[1], n[2] - p[2]) / Math.max(1, n[0] - p[0]) > 1.1;
    if (w.t > 0.1 && !holes.length && (!w.ready || w.ready() || w.t > 2.5) && (!fast || w.t > 0.8)) {
      /* 该让位了：钻进去就不再出来 */
      if (w.home && !job && away()) {
        warp = null;
        hide();
        return;
      }
      S = w.home ? Sh() : S0();
      if (w.home) {
        const e = homeSpot();
        hm = { b: openHole(e.x, e.z), k: 0, t: 0, e };
        place = 'home';
        w.b = hm.b;
        w.e = e;
        if (w.paper) {
          w.ph = 'paper';
          w.t = 0;
          w.k = 0;
        } else {
          warp = null;
          w.then?.();
        }
      } else {
        const e = w.at ? w.at() : exitSpot(ptr.x, ptr.y);
        w.e = e;
        w.b = openHole(e.x, e.z);
        w.ph = w.paper ? 'paper' : 'wait';
        w.t = 0;
        w.k = 0;
      }
    }
  } else if (w.ph === 'paper') {
    w.k = ss((w.t - 0.1) / 0.24);
    if (!w.flew && w.t > 1.1) {
      w.flew = 1;
      w.show?.();
    }
    if (w.t > 1.7) {
      w.paid?.();
      if (w.home) {
        hm.k = 1;
        hm.t = 1;
        warp = null;
        w.then?.();
        return;
      }
      w.ph = 'wait';
      w.t = 0;
    }
  }
  if (w.ph === 'wait' && w.k) w.k *= Math.exp(-dt * 24);
  if (w.ph === 'wait' && w.t > 0.13) {
    w.ph = 'out';
    w.t = 0;
    place = 'out';
    cat.warpTo(w.e.x, w.e.z, w.e.yaw);
    cat.play('pop', { face: w.e.yaw });
  } else if (w.ph === 'out') {
    if (w.t > 0.3) w.b.to = 0;
    if (w.t > 0.5 && !w.land) {
      w.land = 1;
      const [x, y] = scr(cat.x, cat.z);
      fx.push({ x, y, t: 0, d: 0.45, r: 70 });
    }
    const go =
      !job &&
      !aim &&
      on() &&
      ptr.in &&
      w.t > 0.52 &&
      (() => {
        const [x, y] = scr(cat.ax, cat.az);
        return Math.hypot(ptr.x - x, ptr.y - y) > 24;
      })();
    if (w.t > 0.74 || go) {
      warp = null;
      if (cat.state === 'pop') cat.free(0.14);
      w.then?.();
    }
  }
}
const PEEK = Rig.POSE.sit;
const toes = (g, x, y, d = 1) => {
  g.strokeStyle = '#8A95AB';
  g.lineWidth = 2 * S;
  g.lineCap = 'round';
  for (const q of [-5, 5]) {
    g.beginPath();
    g.moveTo(x + q * S, y + d * 5 * S);
    g.lineTo(x + q * S, y + d * 11.5 * S);
    g.stroke();
  }
};
function rimPaw(g, x, y, k) {
  if (k < 0.05) return;
  const r = 14 * S * k;
  g.save();
  g.translate(x, y - 4 * S * k);
  for (const [c, e] of [
    ['#fff', 4.2 * S],
    [E.body, 0],
  ]) {
    g.fillStyle = c;
    g.beginPath();
    g.roundRect(-r - e, -r * 0.9 - e, 2 * (r + e), r * 1.9 + 2 * e, r + e);
    g.fill();
  }
  toes(g, 0, 0);
  g.restore();
}
function drawPeek(g, w) {
  const b = w.b;
  if (!b || (!w.k && w.ph !== 'peek')) return;
  const [x, y] = scr(b.x, b.z),
    pp = w.ph === 'paper',
    bob = (still.matches ? 0 : Math.sin(now * 3) * 2.5) - (w.nod || 0) * 16,
    oX = pp ? -23 * S : 0;
  if (w.k > 0.01)
    inHole(g, x, y, S, b.r, () => {
      g.translate(x + oX, y);
      Rig.draw(
        g,
        { ...PEEK, kf: 0, lift: -235 + (142 + bob) * w.k, hl: pp ? 0.06 : w.tilt || 0, earL: Math.sin(now * 1.7) > 0.93 ? 0.3 : 0 },
        {
          tuck: 1,
          yaw: Math.PI / 2 - (pp ? 0.1 : w.e.yaw < 1.57 ? 0.16 : -0.16) - (w.turn || 0),
          scale: S,
          dpr: D,
          shadow: 0,
          eye: Rig.eyeMix(Rig.EYES.ask, Rig.eyeOf('smile', PEEK), pp ? 1 : (w.smile ?? 1)),
          px: pp ? 0 : w.px || 0,
          py: w.py || 0,
          lid: cat.blink < 0 ? 0.1 : 1,
        },
      );
    });
  const pk = ss((w.t - 0.24) / 0.14) * (w.ph === 'wait' ? 0 : 1) * ss(w.k * 2 - 1),
    lip = q => y + HR * SA * 0.92 * S * b.r * Math.sqrt(1 - (q / HR) ** 2) - 3 * S;
  if (!pp) rimPaw(g, x + 48 * S, lip(48), pk);
  rimPaw(g, x - (pp ? 62 : 48) * S, lip(pp ? 62 : 48), pk);
  return [x, y];
}
function sheet(g, x, y, k, r) {
  g.save();
  g.translate(x, y);
  g.rotate(r);
  g.scale(k, k);
  g.fillStyle = '#fff';
  g.strokeStyle = '#1012172e';
  g.lineWidth = 1.5;
  g.beginPath();
  g.roundRect(-30, -38, 60, 76, 8);
  g.fill();
  g.stroke();
  g.fillStyle = E.eye;
  g.beginPath();
  g.roundRect(-18, -24, 22, 8, 4);
  g.fill();
  g.fillStyle = '#C3CCDA';
  for (const [i, l] of [
    [0, 36],
    [1, 36],
    [2, 24],
  ]) {
    g.beginPath();
    g.roundRect(-18, -6 + i * 12, l, 5, 2.5);
    g.fill();
  }
  g.restore();
}
const paperAt = w => {
  const [x, y] = scr(w.b.x, w.b.z),
    t = w.t,
    up = ss((t - 0.2) / 0.26) * (1 - ss((t - 1.36) / 0.2)),
    wv = Math.sin(t * 8) * up,
    bx = x + 68 * S,
    px = bx + (14 + wv * 5) * S,
    top = y + lerp(70, -92, up) * S;
  return { x, y, up, wv, bx, px, top };
};
function drawPaper(g, w) {
  const { x, y, up, wv, bx, px, top } = paperAt(w);
  drawPeek(g, w);
  inHole(g, x, y, S, w.b.r, () => {
    if (!w.flew && up > 0.02) sheet(g, px + 4 * S, top - 30 * S, S * 1.35, 0.12 + wv * 0.05);
    for (const [c, e] of [
      ['#fff', 4.2],
      [E.body, 0],
    ]) {
      g.strokeStyle = g.fillStyle = c;
      g.lineCap = 'round';
      g.lineWidth = (25 + 2 * e) * S;
      g.beginPath();
      g.moveTo(bx - 4 * S, y + 80 * S);
      g.quadraticCurveTo(bx - 8 * S, lerp(y, top, 0.45), px, top + 4 * S);
      g.stroke();
      g.beginPath();
      g.ellipse(px, top, (17 + e) * S, (16 + e) * S, 0, 0, TAU);
      g.fill();
    }
    toes(g, px, top, -1);
  });
}
/* ---- 听懂一句话 ---- */
const MAKE =
    /^(please |can you |could you |帮我|幫我|给我|給我|请|請)?\s*(build|make|create|write|design|draw|fix|add|code|ship|turn|clean|translate|做|写|寫|建|画|畫|设计|設計|修|改|加|生成|开发|開發|搭|整理|翻译|翻譯|搞|bau|mach|erstell|schreib|haz|crea|escribe|arregla|fais|crée|écris|corrige|faça|crie|escreva|conserte|fai|scrivi|sistema|correggi|yap|yaz|düzelt|сделай|создай|напиши|исправь)/i,
  ISQ =
    /[?？]|吗|嗎|呢|怎么|怎麼|哪|多少|what|where|how|is |are |can |do |does |will |wie|was |wo |cómo|dónde|comment|où|como|onde|come |dove|nasıl|nerede|как|где|ですか|ますか|나요|어디|어떻게/i;
const faq = id => () => {
  const d = document.querySelector(`#faq-list details[data-question="${id}"]`);
  if (d) {
    d.open = true;
  }
  return d;
};
const SITE = [
  [
    /who are you|what (can|do) you do|^(hi|hello|hey|hallo|hola|bonjour|salut|olá|oi|ciao|merhaba|selam|привет)\b|^привет|你是谁|你是誰|你能做什么|你能做什麼|你会什么|怎么玩|怎麼玩|^(你好|嗨|哈喽|哈囉|こんにちは|안녕)|誰ですか|何ができ|누구|뭐 할 수/i,
    () => {
      introduce(1);
      return 1;
    },
  ],
  [/(switch|change).*(chinese|中文)|(chinese|中文)(版|页面)?$|切.*中文/i, () => lang('zh')],
  [/(switch|change).*(english|英文)|^(english|英文)|切.*(英文|英语)/i, () => lang('en')],
  [
    /(stop|don.?t|quit).*(follow)|别跟|別跟|不要跟|别过来/i,
    () => {
      setFollow(false);
      return 1;
    },
  ],
  [
    /^(follow|come)|跟着我|过来/i,
    () => {
      setFollow(true);
      return 1;
    },
  ],
  [
    /download|install|下载|下載|安装|安裝|herunterlad|descarg|télécharg|baixar|scaric|indir|скача|ダウンロード|インストール|다운로드|설치/i,
    () => [...document.querySelectorAll('[popovertarget="desktop"]')].find(e => e.offsetParent && e.closest('header')) || $('#start [popovertarget="desktop"]'),
  ],
  [
    /cost|pric|free|charge|pay|收费|收費|价格|價格|多少钱|多少錢|免费|免費|付费|付費|kost|preis|gratis|cuesta|precio|prix|tarif|gratuit|preço|quanto|prezz|ücret|fiyat|цен|сколько|стоит|料金|無料|いくら|요금|가격|무료|얼마/i,
    faq('q12'),
  ],
  [/open.?source|self.?host|开源|開源|私有化|código abierto|código aberto|açık kaynak|открыт.*код|オープンソース|오픈소스/i, faq('q7')],
  [
    /secur|privacy|safe|credential|password|安全|隐私|隱私|密码|密碼|凭据|憑證|sicher|passwor|segur|contrase|sécur|mot de passe|senha|sicur|güven|şifre|безопас|парол|パスワード|보안|비밀번호/i,
    faq('q3'),
  ],
  [/sign.?in|log.?in|登录|登入|anmeld|iniciar sesión|connexion|connecter|accesso|giriş|вход|войти|ログイン|로그인/i, faq('q8')],
  [/conflict|overwrite|parallel|冲突|覆盖|并行/i, faq('q9')],
  [/differen|compare|区别|不一样/i, faq('q13')],
  [/slack|discord|telegram|lark|phone|mobile|手机|飞书|打电话/i, () => $('#relay h2')],
  [/how.*work|怎么用|如何用/i, () => $('#work h2')],
  [/question|faq|help|问题|帮助/i, () => $('#faq h2')],
];
function lang(l) {
  const a = document.querySelector(`[data-lang${l === 'zh' ? '="zh-CN"' : '="en"'}]`);
  setTimeout(() => a?.click(), 350);
  return 1;
}

/* ---- 接活 ---- */
function send(v) {
  v = v.trim();
  if (!v || job) return;
  const short = MAKE.test(v) || TRY().includes(v) ? null : SITE.find(([r]) => r.test(v) && (ISQ.test(v) || v.length < 40));
  job = { text: v, good: GOOD[TRY().indexOf(v)], p: 'hear', t: 0, site: short || null };
  /* 先接下活再收输入框，免得中间那一下被当成没事干，让位走掉 */
  close();
  intro = null;
  if (still.matches) return calmJob();
  if (place === 'out') {
    aim = null;
    cat.q = [];
    cat.paw = null;
    if (cat.asleep || cat.busy || cat.seat !== 'stand') cat.free();
    act('hear');
  }
  talk(copy().got, 1);
}
const STEPS = () => copy().steps;
/* 进度就挂在它头顶，换字不闪 */
const note = t => {
  if (say?.t !== t) say = { t, k: say?.k || 0, a: 0, d: 9 };
};
/* 修 bug 的成品要是修完的样子：没有红波浪线，虫数归零，右下角一个绿勾 */
const fixed = v =>
  /<text[^>]*>100<\/text>/.test(v)
    ? v.replace(/<path [^>]*stroke="#ff5a5f" stroke-width="3\.5"[^>]*\/>/g, '').replace(/>100<\/text>/, '>0</text>') +
      `<g transform="translate(176 -50)" stroke="#17181c" stroke-linecap="round" stroke-linejoin="round"><circle r="50" fill="#2fbf71" stroke-width="7"/><path d="M-22,2L-6,18L23,-15" fill="none" stroke-width="25"/><path d="M-22,2L-6,18L23,-15" fill="none" stroke="#fff" stroke-width="13"/></g>`
    : v;
/* 成品图：和首屏流水线上的是同一批 */
function card() {
  const m = make(job.text, job.good),
    f = q('figure');
  f.innerHTML = m ? `<svg viewBox="-310 ${-m.h - 40} 620 ${m.h + 90}" role="img">${fixed(m.svg)}</svg>` : '';
  if (m) f.firstChild.setAttribute('aria-label', m.tag);
  /* 工作台的地址跟着页面上的「在线使用」走 */
  q('.try').href = $('#cta').href;
  step('ask');
  open('card');
}
function step(p) {
  if (!job) return;
  job.p = p;
  job.t = 0;
  job.on = 0;
}
function finish() {
  if (job?.p !== 'ask') return;
  if (still.matches) job = null;
  close();
  if (!job) return;
  step('yay');
  if (place === 'out') act('yay');
}
/* 切到后台就停在这一步，回来再接着数 */
let stillT = 0;
function calmJob() {
  const j = job;
  j.p = 'static';
  clearTimeout(stillT);
  if (document.hidden) return;
  stillT = setTimeout(() => {
    if (job !== j || j.p !== 'static') return;
    if (!shown) job = null;
    else if (j.site) {
      const t = j.target || j.site[1]();
      if (t?.scrollIntoView) t.scrollIntoView({ block: 'center' });
      job = null;
      sync();
    } else card();
  }, 400);
}
const idleCat = () => place !== 'out' || (!cat.busy && !cat.lap);
/* 正文里站在左边的空白处，不挡字；顶栏的按钮就站在底下 */
const spotOf = e => {
  const b = (e.tagName === 'DETAILS' ? e.firstElementChild : e).getBoundingClientRect();
  return e.closest('header')
    ? [b.left + b.width * 0.5, b.bottom + 172]
    : b.left > 170
      ? [b.left - 44, b.top + b.height * 0.72]
      : [b.left + b.width * (small() ? 0.8 : 0.5), b.bottom - 2];
};
const near = e => () => {
  const [x, y] = spotOf(e),
    l = !e.closest('header') && x > 110;
  if (!l) return exitSpot(x, y);
  const q = gnd(x, Math.max(y, (150 * S) / 0.62)),
    w = 1.02;
  return { x: q.x - 76 * Math.cos(w), z: q.z - 76 * Math.sin(w), yaw: w };
};
function jobStep(dt) {
  const j = job;
  if (!j) return;
  j.t += dt;
  if (j.p === 'hear') {
    if (j.t < 1.05 || (cat.busy && place === 'out')) return;
    if (!j.site) {
      if (place === 'out') {
        step('work');
        act('work', { for: 5.2, face: faceTo('work') });
      } else step('go');
      return;
    }
    /* 官网上的事：真的带你过去 */
    const t = j.site[1]();
    if (!t || t === 1) {
      job = null;
      return;
    }
    j.target = t;
    j.p = 'show';
    j.t = 0;
    const top = () => {
      const r = t.getBoundingClientRect();
      return r.top > 90 && r.bottom < H - 120;
    };
    let y = -1,
      n = 0;
    startWarp({
      go: () => {
        if (!top()) t.scrollIntoView({ block: 'center', behavior: 'smooth' });
      },
      ready: () => {
        const s = scrollY;
        n = s === y ? n + 1 : 0;
        y = s;
        return n > 5;
      },
      at: near(t),
      then: () => {
        aim = { f: () => spotOf(t), e: t.closest('header') && t, t: 3.6, tap: 0.5 };
        talk(copy().here, 2.4);
        job = null;
      },
    });
    return;
  }
  if (j.p === 'go') {
    if (
      !j.on &&
      idleCat() &&
      startWarp({
        at: cornerSpot,
        then: () => {
          step('work');
          act('work', { for: 5.2, face: faceTo('work') });
        },
      })
    )
      j.on = 1;
    return;
  }
  if (j.p === 'work') {
    if (warp) return;
    if (cat.state === 'work') note(STEPS()[Math.min(3, Math.floor(j.t / 1.3))]);
    /* 做完：从这头钻进去，在你身边拿着成品冒出来 */
    else if (j.t > 0.5 && !cat.lap) {
      say = null;
      startWarp({ paper: 1, home: !on() || !ptr.in, show: card });
    }
    return;
  }
  if (j.p === 'ask') {
    if (mode !== 'card') return;
    if (box.matches(':hover, :focus-within')) j.t = Math.min(j.t, 4);
    if (j.t > 7) finish();
    return;
  }
  if (j.p === 'yay' && (place !== 'out' || !cat.busy) && j.t > 0.6) job = null;
}

/* ---- 鼠标 ---- */
let clickT = -1e4,
  shook = -1e4,
  seen = false;
/* 待在角落时，鼠标靠近了才看过去；在别处读正文，它不用跟着重画 */
const glance = () => {
  const was = seen;
  seen = !!ptr.in && W - ptr.x < 340 && H - ptr.y < 320;
  return seen || was;
};
addEventListener(
  'pointermove',
  e => {
    if (e.pointerType !== 'mouse') return;
    ptr.x = e.clientX;
    ptr.y = e.clientY;
    ptr.in = 1;
    ptr.out = 0;
    const t = performance.now();
    hist.push([t, ptr.x, ptr.y]);
    while (hist.length && t - hist[0][0] > 750) hist.shift();
    if (shown && place === 'out') shake(t);
  },
  { passive: true },
);
root.addEventListener('pointerleave', e => {
  if (e.pointerType === 'mouse') {
    ptr.in = 0;
    ptr.out = 0;
  }
});
let shk = { k: 0, x: 0, y: 0, t: -1e4, r: 0 };
function sway(t) {
  let rev = 0,
    sx = 0,
    run = 0,
    a = 1e9,
    b = -1e9,
    ya = 0,
    n = 0;
  for (let i = hist.length - 1; i > 0; i--) {
    if (t - hist[i][0] > 520) break;
    const dx = hist[i][1] - hist[i - 1][1];
    a = Math.min(a, hist[i][1]);
    b = Math.max(b, hist[i][1]);
    ya += hist[i][2];
    n++;
    const s = Math.sign(dx);
    if (s && s !== sx) {
      if (run > 7) rev++;
      run = 0;
      sx = s;
    }
    run += Math.abs(dx);
  }
  if (rev >= 2 && b - a < 640) {
    shk.x = (a + b) / 2;
    shk.y = ya / n;
    shk.r = (b - a) / 2;
    shk.t = t;
  }
}
function shake(t) {
  sway(t);
  if (place !== 'out' || job || aim || warp || (cat.busy && Cat.STAY.has(cat.state)) || t - shook < 1500 || hist.length < 8) return;
  let rev = 0,
    len = 0,
    sx = 0,
    run = 0;
  for (let i = 1; i < hist.length; i++) {
    const dx = hist[i][1] - hist[i - 1][1];
    len += Math.hypot(dx, hist[i][2] - hist[i - 1][2]);
    const s = Math.sign(dx);
    if (s && s !== sx) {
      if (run > 22) rev++;
      run = 0;
      sx = s;
    }
    run += Math.abs(dx);
  }
  const v = (len / (hist.at(-1)[0] - hist[0][0] || 1)) * 1000;
  if (rev >= 4) {
    shook = t;
    hist.length = 0;
    if (v > 1900) act('startle', { then: 'confuse', thenOpt: { face: faceTo('confuse') } });
    else act('purr');
  }
}
/* 鼠标移到它身上，它就停下来等你；点一下就能说话；点别处跟着你拍一下 */
let head = null,
  hot = 0,
  wait = false,
  calmT = 0,
  tapT = -1e4;
const LIVE = 'a,button,input,select,textarea,summary,label,#desktop,#catbox';
const over = (x, y, m = 0) => {
  if (place === 'home' && hm) {
    const [a, b] = scr(hm.b.x, hm.b.z);
    return Math.abs(x - a) < HR * S + 4 + m && y > b - 112 * S - m && y < b + 44 * S + m;
  }
  if (place !== 'out' || !head) return false;
  const [a, b] = scr(cat.x, cat.z);
  return Math.hypot(x - head[0], y - head[1] + 4) < 28 + m || Math.hypot(x - a, y - b + 17) < 17 + m;
};
let live = null;
addEventListener(
  'pointermove',
  e => {
    live = e.target.closest?.(LIVE) || null;
  },
  { passive: true },
);
/* 它歇着的时候，鼠标朝它靠过来，它就站住等你，不往后躲；离开或转向就接着跟 */
let calmAt = -1e4,
  comeAt = -1e4;
function coming(t) {
  if (place !== 'out' || hist.length < 2) return 0;
  const n = hist.at(-1);
  let p = n;
  for (let i = hist.length - 2; i >= 0 && t - hist[i][0] < 90; i--) p = hist[i];
  const [a, b] = scr(cat.x, cat.z),
    cx = a,
    cy = b - 60 * CA * S,
    vx = n[1] - p[1],
    vy = n[2] - p[2],
    m = Math.hypot(vx, vy),
    v = m / Math.max(16, n[0] - p[0]),
    dx = cx - n[1],
    dy = cy - n[2],
    d = Math.hypot(dx, dy);

  if (m <= 1 || t - n[0] > 90) return 0;
  return d < 78 && v < 0.15 + d * 0.006 && (d < 16 || (vx * dx + vy * dy) / (m * d) > 0.45) ? 1 : -1;
}
function sense(dt) {
  const t = performance.now();
  calmT = place === 'home' || (cat.sp < 30 && cat.gap < 14 && !cat.dash && !cat.paw) ? calmT + dt : 0;
  if (calmT > 0.12) calmAt = t;
  const free = ptr.in && !mode && !job && !warp && !aim && mouse.matches && !Cat.STAY.has(cat.state),
    rested = place === 'home' || t - calmAt < 260 || stay;
  const c = free && rested ? coming(t) : 0;
  if (c > 0) comeAt = t;
  else if (c < 0) comeAt = -1e4;
  wait = !!(free && place === 'out' && rested && (t - comeAt < 320 || (c >= 0 && stay && over(ptr.x, ptr.y, 9))));
  const v = !!(free && !live && rested && over(ptr.x, ptr.y, hot ? 9 : 0));
  if (v !== !!hot) {
    hot = v ? 1 : 0;
    root.classList.toggle('cat-hot', v);
  }
}
addEventListener('mousedown', e => {
  if (shown && hot && !box.contains(e.target)) e.preventDefault();
});
addEventListener('pointerdown', e => {
  if (!shown || e.button || box.contains(e.target) || e.target === key) return;
  const x = e.clientX,
    y = e.clientY,
    on2 = !e.target.closest?.(LIVE) && (hot || over(x, y, 4)),
    t = performance.now();
  /* 点它就能说话；习惯性双击也一样，第二下不会把输入框关掉。点别处收起 */
  if (mode) {
    if (!on2 || t - tapT > 500) shut();
    return;
  }
  if (on2 && !warp && (!job || job.p === 'yay')) {
    if (e.pointerType === 'mouse') {
      tapT = t;
      setTimeout(ask);
    }
    return;
  }
  if (place !== 'out' || warp || job || e.pointerType !== 'mouse' || aim || lure.lag) return;
  const n = t - clickT < 300 ? 'paws' : 'pawL';
  clickT = t;
  cat.strike(n);
});
/* 它正好站在按钮上：单击归按钮，双击归它 */
addEventListener('dblclick', e => {
  if (shown && !mode && !box.contains(e.target) && e.target.closest?.(LIVE) && !document.querySelector('#desktop:popover-open') && over(e.clientX, e.clientY, 4)) ask();
});
/* 手指点一下 */
let upT = 0;
addEventListener('click', e => {
  if (!shown || e.pointerType === 'mouse' || mode || e.target.closest?.(LIVE)) return;
  if (over(e.clientX, e.clientY, 6)) ask();
});
/* 手机上滚动时缩回洞里，停下再探出来 */
let scrT = -1e4;
addEventListener(
  'scroll',
  () => {
    scrT = performance.now();
  },
  { passive: true },
);

/* 它追的点：慢慢移动时就是鼠标本身；鼠标甩得快，这个点最多按正常奔跑的速度走，起步加速、快到时收住 */
const RUN = 1300,
  lure = { x: 0, y: 0, v: 0, lag: 1 };
function chase(dt) {
  const VM = RUN * S,
    dx = ptr.x - lure.x,
    dy = ptr.y - lure.y,
    d = Math.hypot(dx, dy * 1.5);
  if (!lure.lag) {
    if (d <= VM * dt * 1.05) {
      lure.x = ptr.x;
      lure.y = ptr.y;
      lure.v = d / dt;
      return;
    }
    lure.lag = 1;
    lure.v = Math.min(lure.v, VM);
  }
  lure.v = Math.min(VM, lure.v + VM * 4.5 * dt, 70 + d * 6);
  const m = lure.v * dt;
  if (m >= d) {
    lure.x = ptr.x;
    lure.y = ptr.y;
    lure.lag = 0;
  } else {
    lure.x += (dx / d) * m;
    lure.y += (dy / d) * m;
  }
}
let stay = null;
const park = () => {
  [lure.x, lure.y] = scr(cat.ax, cat.az);
  lure.v = 0;
  lure.lag = 1;
};

/* ---- 每一帧 ---- */
function outCat(dt) {
  const o = { reach: 76, scale: S, sa: SA },
    fr = on() && ptr.in && !mode && !hot && !wait && !job && !warp && !aim;
  let real = null;
  if (fr && cat.asleep) {
    const [x, y] = scr(cat.ax, cat.az);
    if (Math.hypot(ptr.x - x, ptr.y - y) > 40) {
      cat.hop = 0;
      cat.free(0.2);
    } else real = gnd(ptr.x, ptr.y);
  }
  if (fr && !real && !Cat.STAY.has(cat.state)) {
    chase(dt);
    real = gnd(lure.x, lure.y);
    if (lure.lag) o.eye = gnd(ptr.x, ptr.y);
  } else if ((hot || wait || mode === 'ask') && !Cat.STAY.has(cat.state)) {
    /* 停下来，转过来看你 */ if (!stay) {
      park();
      stay = [lure.x, lure.y];
      cat.idle = Math.max(cat.idle, 0.5);
    }
    real = gnd(...stay);
  } else park();
  if (!hot && !wait && mode !== 'ask' && stay) {
    stay = null;
    const n = hist.at(-1),
      p = hist.at(-4);
    if (n && p && performance.now() - n[0] < 60)
      lure.v = Math.min(RUN * S, (Math.hypot(n[1] - p[1], n[2] - p[2]) / Math.max(16, n[0] - p[0])) * 1000);
  }
  if (mode) cat.idle = Math.min(cat.idle, 8);
  let tg = real;
  if (aim) {
    aim.t -= dt;
    const [x, y] = aim.f();
    tg = gnd(x, y);
    if (aim.e) {
      const b = aim.e.getBoundingClientRect();
      o.eye = gnd(b.left + b.width / 2, b.bottom);
    }
    if (aim.tap != null && (aim.tap -= dt) < 0) {
      aim.tap = null;
      cat.strike('pawR');
    }
    if (aim.t <= 0) {
      aim = null;
      tg = null;
      if (!on() || !ptr.in) startWarp({ home: 1 });
    }
  }
  if (warp) tg = null;
  if (tg && tg === real && !lure.lag && !stay) {
    const on = performance.now() - shk.t < 240 && Math.abs(ptr.x - shk.x) < shk.r * 1.3 + 40;
    shk.k += ((on ? 1 : 0) - shk.k) * (1 - Math.exp(-dt * 18));
    if (shk.k < 0.01) shk.k = 0;
    if (shk.k) {
      o.eye = tg;
      const c = gnd(shk.x, shk.y);
      tg = { x: lerp(tg.x, c.x, shk.k), z: lerp(tg.z, c.z, shk.k) };
    }
  } else shk.k = 0;
  cat.update(dt, tg, o);
  const [x, y] = scr(cat.x, cat.z);
  aimBox(x, y - 50);
  let a;
  const hw = warp && (warp.ph === 'in' ? warp.t > 0.2 && warp.a : warp.ph === 'out' && warp.t < 0.3 && warp.b),
    pt = () => {
      g.save();
      g.translate(x, y);
      a = Rig.draw(g, cat.final, {
        ...cat.view,
        scale: S,
        dpr: D,
        tuck: warp?.ph === 'out' ? 1 - ss((warp.t - 0.1) / 0.2) : 0,
        ...(hw ? { shadow: 0 } : {}),
      });
      g.restore();
    };
  for (const q of holes) drawHole(g, ...scr(q.x, q.z), S, q.r);
  if (hw) inHole(g, ...scr(hw.x, hw.z), S, Math.max(hw.r, 0.9), pt);
  else pt();
  head = [x + a.head[0], y + a.head[1]];
  earY = y + a.top[1];
  for (const [k, paw, big] of cat.ev.splice(0)) if (k === 'hit') tapFx(a, x, y, paw, S, big);
  effects(g, a, cat.res, S, dt, x, y, cat.time);
  speak(dt, x + a.top[0], y + a.top[1] - 44 * S);
}
function speak(dt, x, y) {
  if (!say) return;
  say.a += dt;
  say.k += ((say.a < say.d ? 1 : 0) - say.k) * (1 - Math.exp(-dt * 16));
  if (say.a > say.d && say.k < 0.02) say = null;
  else bubble(g, say, x, y);
}
function homeCat(dt) {
  const h = hm,
    e = homeSpot(),
    k = 1 - Math.exp(-dt * 18);
  h.t += dt;
  h.b.x += (e.x - h.b.x) * k;
  h.b.z += (e.z - h.b.z) * k;
  h.e = e;
  const [x, y] = scr(h.b.x, h.b.z);
  aimBox(x, y - 90);
  drawHole(g, x, y, S, h.b.r);
  if (warp?.ph === 'paper') {
    drawPaper(g, Object.assign(warp, { e }));
    return;
  }
  /* 鼠标靠近了就看着它；偶尔缩回去一下再出来 */
  h.idle = (h.idle || 0) + dt;
  const hide = mouse.matches ? h.idle > 14 && h.idle < 14.7 : performance.now() - scrT < 260 && !mode;
  if (h.idle > 14.7) h.idle = 0;
  if (hot || mode) h.idle = 0;
  if (warp?.ph !== 'duck' && h.t > 0.16) h.k += ((hide && !job ? 0 : 1) - h.k) * (1 - Math.exp(-dt * (hide ? 20 : 13)));
  const dx = seen ? clamp((ptr.x - x) / 420, -1, 1) : -0.25,
    dy = seen ? clamp((ptr.y - y + 60) / 420, -1, 1) : 0,
    z = 1 - Math.exp(-dt * 9);
  h.px = (h.px || 0) + (dx * 0.8 - (h.px || 0)) * z;
  h.py = (h.py || 0) + (dy * 0.6 - (h.py || 0)) * z;
  h.turn = h.px * -0.32;
  h.tilt = 0;
  h.nod = job?.p === 'hear' ? Math.sin(clamp((job.t - 0.15) / 0.5, 0, 1) * Math.PI) : 0;
  h.smile = job?.p === 'hear' && job.t < 0.5 ? 0 : 1;
  h.ph = 'peek';
  drawPeek(g, h);
  speak(dt, x, y - 112 * S);
}
function aimBox(x, y) {
  /* 横向不出屏幕：靠边时整块往里收，它说的长句子才画得全 */
  const nx = clamp(Math.round(x - BW / 2), 0, Math.max(0, W - BW)),
    ny = Math.round(y - BH / 2);
  if (nx !== ox || ny !== oy) {
    ox = nx;
    oy = ny;
    cv.style.transform = `translate(${ox}px,${oy}px)`;
  }
  g.setTransform(D, 0, 0, D, -ox * D, -oy * D);
}
/* ---- 露面和让位 ----
   首屏不出来；常见问题里已经有一只，从那里到页尾也不出来；别处，角落底下压着字或按钮就先躲开。
   跟着鼠标跑的时候不在角落，只看前两条 */
let shown = false,
  onTop = true,
  zone = false,
  backT = 0,
  eyes = [];
const ZONES = '#faq, .end, .foot',
  WORDS = '.film .ctl, .sec h2, .ache, .turn, .says li, .quotes figure',
  under = new Set(),
  crowd = new Set();
/* 键盘正停在它的入口上，就是在叫它，在哪都出来 */
const away = () => document.activeElement !== key && (onTop || zone || (under.size > 0 && !(on() && ptr.in)));
/* 只在有东西进出这几块地方时才算一次，滚动时不读布局 */
function watch() {
  for (const o of eyes) o.disconnect();
  const all = [...document.querySelectorAll(`${ZONES}, ${WORDS}`)],
    eye = (set, w, h) => {
      const o = new IntersectionObserver(
        L => {
          for (const e of L) set[e.isIntersecting ? 'add' : 'delete'](e.target);
          zone = [...under].some(e => e.matches(ZONES));
          if (shown && !hello) wake();
          sync();
        },
        { rootMargin: `${Math.min(0, h - H)}px 0px 0px ${Math.min(0, w - W)}px` },
      );
      for (const e of all) o.observe(e);
      return o;
    },
    hero = $('.hero'),
    top = new IntersectionObserver(
      L => {
        const was = onTop;
        onTop = L.at(-1).isIntersecting;
        /* 刚滚回首屏才马上收；本来就在首屏（比如改了窗口大小），等这一轮说完 */
        if (onTop && !was && shown && away()) hide();
        else sync();
      },
      { rootMargin: '-35% 0px 0px 0px' },
    );
  hero ? top.observe(hero) : (onTop = false);
  /* 角落那半个头，和它主动打招呼的气泡 */
  eyes = [top, eye(under, 100, 84), eye(crowd, 380, 110)];
}
/* 你正和它说话、它正干活，就等这一轮完了再让位；只有滚回首屏是马上收 */
function sync() {
  if (away()) {
    clearTimeout(backT);
    backT = 0;
    if (!shown) return;
    if (still.matches && !mode && !job) hide();
    else wake();
  } else if (!shown && !backT && !document.hidden)
    backT = setTimeout(() => {
      backT = 0;
      if (!shown && !away()) show();
    }, 400);
}
function hide() {
  shown = false;
  cv.classList.add('cat-off');
  shut();
  hot = 0;
  root.classList.remove('cat-hot');
  halt();
}
function show() {
  mount();
  shown = true;
  cv.classList.remove('cat-off');
  syncMotion();
}
let hello = 0;
function brain(dt) {
  if (place === 'none' && !warp) startWarp({ home: 1 });
  if (ptr.in) ptr.out = 0;
  else ptr.out += dt;
  sense(dt);
  if (called) ask();
  introStep(dt);
  if (warp || job || aim || mode) return;
  if (away() && !intro?.asked) {
    intro = say = null;
    if (place === 'home') warp = { ph: 'duck', t: 0, home: 1 };
    else startWarp({ home: 1 });
    return;
  }
  /* 没有鼠标的设备、关掉跟随的人：它在角落里介绍自己 */
  if (place === 'home' && !hello && !crowd.size && hm.t > (on() ? 6 : 1.2)) {
    hello = 1;
    introduce();
  }
  if (place === 'home' && on() && ptr.in && hm.t > 0.9 && !hot)
    startWarp({
      then: () => {
        if (!hello) {
          hello = 1;
          introduce();
        }
      },
    });
  else if (place === 'out') {
    if (leaveT) {
      leaveT -= dt;
      if (leaveT <= 0) {
        leaveT = 0;
        if (!follow) startWarp({ home: 1 });
      }
    } else if (!on() || ptr.out > 2.2) startWarp({ home: 1 });
  }
}
let last = 0,
  raf = 0,
  nap = 0,
  settleUntil = 0,
  odd = 0,
  cost = 0;
// 角落静置时保留最后一帧，只在眨眼、位置或交互变化时再画。
function wake() {
  if (!shown) return;
  settleUntil = performance.now() + 550;
  rouse();
}
function rouse() {
  if (!shown || !nap) return;
  clearTimeout(nap);
  nap = 0;
  const t = performance.now();
  cat.blink -= (t - last) / 1000;
  last = t;
  raf = requestAnimationFrame(tick);
}
function halt() {
  cancelAnimationFrame(raf);
  clearTimeout(nap);
  raf = nap = 0;
}
function run() {
  halt();
  last = performance.now();
  settleUntil = last + 550;
  raf = requestAnimationFrame(tick);
}
function tick(t) {
  raf = requestAnimationFrame(tick);
  if (place === 'home' && (hello || crowd.size) && !away() && !intro && !warp && !job && !say && !aim && !mode &&
      !hot && !(on() && ptr.in) && hm?.k > .98 && t > settleUntil && cat.blink > .05) {
    cat.blink -= (t - last) / 1000;
    last = t;
    /* 睡到下一次眨眼，不逐帧空转 */
    cancelAnimationFrame(raf);
    nap = setTimeout(rouse, Math.max(0, cat.blink - 0.05) * 1000);
    return;
  }
  const c0 = performance.now();
  let dt = clamp((t - last) / 1000 || 0.016, 0.004, 0.034);
  /* 在家待着不动的时候，一秒画三十帧就够 */
  if (place === 'home' && !warp && !job && !say && !hot && hm?.k > 0.98 && (odd ^= 1)) {
    return;
  }
  if (place === 'home' && !warp) dt = clamp((t - last) / 1000 || 0.016, 0.004, 0.05);
  last = t;
  frame(dt);
  cost += (performance.now() - c0 - cost) * 0.05;
}
function frame(dt) {
  now += dt;
  if (mode && !still.matches && !warp) put(dt);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, cv.width, cv.height);
  brain(dt);
  jobStep(dt);
  warpStep(dt);
  holeStep(dt);
  if (place === 'out') return outCat(dt);
  cat.blink -= dt;
  if (cat.blink < -0.13) cat.blink = 2 + Math.random() * 2.5;
  cat.ev.length = 0;
  head = null;
  fx.length = 0;
  if (place === 'home' && hm) return homeCat(dt);
  const h = warp?.b || holes[0];
  if (h) {
    const [x, y] = scr(h.x, h.z);
    aimBox(x, y - 60);
    for (const q of holes) drawHole(g, ...scr(q.x, q.z), S, q.r);
    if (warp?.ph === 'paper') drawPaper(g, warp);
    else if (warp?.k) drawPeek(g, warp);
  }
}
/* 不要动态的人：只在角落里待着，不跟、不跑、不眨眼，点一下照样能说话 */
function calm() {
  place = 'home';
  S = Sh();
  const e = homeSpot();
  holes.length = 0;
  hm = { b: openHole(e.x, e.z), k: 1, t: 9, e };
  hm.b.r = 1;
  hello = 1;
  const d = () => {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cv.width, cv.height);
    now = 0;
    say = null;
    cat.blink = 1;
    holeStep(0.016);
    hm.k = 1;
    hm.idle = 0;
    homeCat(0.5);
  };
  d();
}
function syncMotion() {
  halt();
  if (!shown) return;
  if (still.matches) {
    warp = aim = intro = null;
    hot = 0;
    root.classList.remove('cat-hot');
    calm();
    if (job?.p === 'yay') job = null;
    else if (job && job.p !== 'ask') calmJob();
  } else if (!document.hidden) run();
  paint();
  put();
}
export function start() {
  document.body.append(box);
  /* 键盘入口排在它第一次露面的影片后面，走到了就叫它出来，不必等它先露面 */
  const film = $('#film');
  film ? film.after(key) : document.body.append(key);
  key.addEventListener('focus', () => {
    if (shown) return;
    clearTimeout(backT);
    backT = 0;
    show();
  });
  key.addEventListener('blur', () => {
    called = false;
    sync();
  });
  size();
  paint();
  watch();
  addEventListener('resize', () => {
    size();
    put();
    watch();
    if (shown && still.matches) calm();
    wake();
  });
  new MutationObserver(() => {
    paint();
    put();
  }).observe(root, { attributeFilter: ['lang'] });
  mouse.addEventListener('change', () => {
    paint();
    sync();
  });
  addEventListener(
    'pointermove',
    () => {
      const near = glance();
      if (!shown) sync();
      else if (near || on()) wake();
    },
    { passive: true },
  );
  root.addEventListener('pointerleave', () => glance() && wake());
  /* 角落的位置不随滚动变；只有触屏要在滚动时缩回洞里 */
  addEventListener('scroll', () => mouse.matches || wake(), { passive: true });
  /* 切到后台全停，回来接着演 */
  document.addEventListener('visibilitychange', () => {
    hints();
    if (document.hidden) {
      halt();
      clearTimeout(backT);
      clearTimeout(stillT);
      backT = 0;
      return;
    }
    if (shown && !still.matches) run();
    if (job?.p === 'static') calmJob();
    sync();
  });
  still.addEventListener('change', () => {
    syncMotion();
    sync();
  });
}
/* 给检查脚本用 */
export const mascot = {
  cat,
  ptr,
  hist,
  holes,
  lure,
  send,
  ask,
  close,
  setFollow,
  frame,
  over,
  get mode() {
    return mode;
  },
  get say() {
    return say;
  },
  get hot() {
    return hot;
  },
  get head() {
    return head;
  },
  get place() {
    return place;
  },
  get warp() {
    return warp;
  },
  get job() {
    return job;
  },
  get cost() {
    return cost;
  },
  get S() {
    return S;
  },
  SA,
  gnd,
  force(p, k) {
    mount();
    place = p;
    warp = null;
    hm = null;
    holes.length = 0;
    hello = 1;
    intro = null;
    S = k || S0();
  },
};
