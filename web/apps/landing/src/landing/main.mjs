import { badges } from './art/badges.mjs';
import { batch } from './art/engine.mjs';
import { ctx } from './art/lib.mjs';
import { Show } from './hero/show.mjs';
import { Film } from './film.mjs';
import * as faq from './faq.mjs';
import { dress, stickers } from './scenes/stickers.mjs';
import * as I from './i18n/index.ts';
import { bind, seal } from './nav.mjs';
const $ = s => document.querySelector(s),
  $$ = s => [...document.querySelectorAll(s)];
let restage;
bind(() => restage?.());
/* 先取这一种语言的词条，再搭台 */
await I.start();
document.documentElement.classList.remove('swap');
/* 几处画面共用的标志和裁切形状 */
{
  const d = $('#shared');
  d.innerHTML += badges + ctx.defs.join('');
  ctx.defs = [];
}
/* 用户反馈的日期跟着语言写 */
const dates = () => {
  for (const t of $$('.quotes time'))
    t.textContent = new Date(t.dateTime + 'T12:00:00').toLocaleDateString(document.documentElement.lang, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
};
dates();
new MutationObserver(dates).observe(document.documentElement, { attributeFilter: ['lang'] });
/* ?hold 定格在代表画面，?hold&t=秒 定格在指定时刻 */
const Q = new URLSearchParams(location.search),
  still = matchMedia('(prefers-reduced-motion: reduce)'),
  narrow = matchMedia('(max-width: 760px),(max-aspect-ratio: 1/1)');
let held = still.matches || Q.has('hold');
/* ===== 首屏 ===== */
const box = $('#stage'),
  hero = $('.hero'),
  form = $('#ask'),
  input = $('#prompt');
const POSTER = 10.5;
let show;
const pc = (v, b) => ((v / b) * 100).toFixed(3) + '%';
const place = () => {
  const { F, L } = show,
    btn = show.boxes.btn;
  const H = L.H;
  form.style.cssText = `left:${pc(F.x, L.W)};top:${pc(F.y, H)};width:${pc(btn.x + btn.w - F.x, L.W)};height:${pc(F.h, H)};--fs1:${((19 / L.W) * 100).toFixed(3)}cqw;--bw:${pc(btn.w, btn.x + btn.w - F.x)}`;
  const I = L.bar;
  $('#scope').style.cssText =
    L.id === 'tall'
      ? `left:${pc(I.x + L.W * 0.02, L.W)};top:${pc(I.y + I.h + 4, H)}`
      : `left:50%;margin-left:-86px;top:calc(${pc(I.y, H)} - 36px)`;
};
const fit = () => {
  const L = show.L,
    vw = document.documentElement.clientWidth,
    r = box.getBoundingClientRect(),
    h = hero.getBoundingClientRect(),
    k = r.width / L.W,
    ox = r.left,
    dpr = Math.min(2, devicePixelRatio || 1);
  const up = Math.min(L.id === 'tall' ? 60 : 120, Math.max(0, r.top - h.top - 64)),
    H = r.height + up;
  show.fit(vw, H, dpr, k, ox, up);
};
const seek = t => show.seek(t);
const startHero = () => {
  const current = show = new Show(narrow.matches ? 'tall' : 'wide', still.matches && held);
  show.writing = box.classList.contains('writing');
  if (held) show.clock = Q.has('t') ? Math.max(0, Math.min(+Q.get('t') || 0, 120)) : POSTER;
  place();
  fit();
  current.ready.then(() => {
    if (current === show) show.draw();
  });
};
input.addEventListener('focus', () => {
  show.setFocus(true);
  box.classList.add('writing');
});
input.addEventListener('blur', () => {
  if (!input.value) {
    show.setFocus(false);
    box.classList.remove('writing');
  }
});
form.addEventListener('submit', e => {
  e.preventDefault();
  const v = input.value;
  if (!v.trim()) {
    input.focus();
    return;
  }
  input.value = '';
  input.blur();
  box.classList.remove('writing');
  show.submit(v);
  if (held && !still.matches) setHeld(false);
});
const film = new Film($('#film'));
/* ===== 内容板块：快滚到了才下载、搭台，看得见才开演，滚走就停在原处 ===== */
/* 下到了就再摆一遍；没下到过几秒再试 */
const lazy = get => {
  let asked, got;
  return () => {
    asked ??= get().then(
      m => {
        got = m;
        later();
      },
      () =>
        setTimeout(() => {
          asked = null;
          later();
        }, 4000),
    );
    return got;
  };
};
/* 下面的插画和小猫共用 SVG 作品，首屏白模不需要这批资源。 */
const goods = lazy(async () => {
  const catalog = await import('./goods/index.mjs');
  await catalog.stock();
  return catalog;
});
const PACKS = {
    wide: lazy(() => import('./scenes/wide.mjs')),
    narrow: lazy(() => import('./scenes/narrow.mjs')),
  },
  DELIVERY = lazy(() => import('./scenes/delivery.mjs')),
  SIGN = lazy(() => import('./scenes/sign.mjs')),
  TECH = lazy(() => import('./scenes/tech.mjs')),
  /* 小猫手里会拿作品，等作品都到了再请出来 */
  CAT = lazy(() =>
    import('./mascot/stage.mjs').then(cat => {
      cat.start();
      /* 它往页面里添了东西，弹窗要是开着，一起封住 */
      seal();
      return cat;
    }),
  );
const mode = () => (narrow.matches ? 'narrow' : 'wide');
const ART = ['#pic-work', '#pic-relay', '#pic-delivery'].map(selector => {
  const e = $(selector),
    sec = e.closest('.sec');
  return { e, sec, delivery: e.id === 'pic-delivery', rows: [...sec.querySelectorAll('.says > li')], S: [] };
});
/* 卡片底下的进度条 */
for (const a of ART)
  a.bars = a.rows.map(row => {
    const run = document.createElement('i');
    run.className = 'run';
    run.append(document.createElement('b'));
    row.querySelector('button').append(run);
    return run.firstChild;
  });
/* 每屏一个暂停键，和首屏那个是同一个开关 */
for (const a of ART) a.e.parentNode.prepend($('.pz').cloneNode(true));
/* 三张卡的配图不会动，快滚到时画一次就行 */
const trio = $('#tech .trio');
let drawn = false;
/* 页尾的字标和 Agent */
let sign;
const signOff = () => {
  const { Sign } = SIGN();
  sign?.dispose();
  sign = new Sign($('#sign'), $('.logo svg').innerHTML, { narrow: narrow.matches });
};
const strike = a => {
  for (const { host } of a.S) {
    host.replaceChildren();
    host.style.aspectRatio = '';
  }
  a.S = [];
  a.mode = null;
};
const build = a => {
  const id = mode(),
    pack = PACKS[id]();
  if (a.mode !== id) strike(a);
  a.mode = id;
  pack.phone.on = narrow.matches;
  const scene = a.delivery ? DELIVERY().delivery : pack.scenes[ART.indexOf(a)];
  a.S = [scene(a.e)];
  for (const s of a.S) held ? s.seek(s.poster) : s.pre ? s.seek(s.pre) : s.frame(0.001);
  tell(a);
};
const mark = (row, on) => {
  if (!row) return;
  row.classList.toggle('now', on);
  const b = row.querySelector('button');
  if (on) b?.setAttribute('aria-current', 'true');
  else b?.removeAttribute('aria-current');
};
const choose = (a, n) => {
  if (a.row === n) return;
  mark(a.rows[a.row], false);
  mark(a.rows[n], true);
  a.row = n;
};
/* 文字领着画面走：演到哪一句，哪一句就是选中的；一拍演完歇着的时候也不撤，直到下一句接上。 */
const tell = a => {
  if (!a.rows.length) return;
  const s = a.S[0], n = s?.at ?? -1;
  if (n < 0) {
    if (a.row === undefined) choose(a, 0);
    return fill(a, a.row, 1);
  }
  choose(a, n);
  /* 停在结果上的那几秒，进度条默认已经走满；through 的戏把这几秒也算进了 long，走满时正好换下一拍 */
  fill(a, n, s.done && !s.through ? 1 : Math.min(1, (s.c.t - s.t0) / s.long));
};
/* 走到几成。电脑上是卡片底下那根条，只挪位置，圆头不变形，最短露出 20px */
const fill = (a, n, p) => {
  if (!narrow.matches) a.bars[n].style.transform = `translateX(calc(max(20px, ${(p * 100).toFixed(1)}%) - 100%))`;
};
/* 点哪一句就演哪一句，演完多停几秒；动画停着的时候，直接给出那一拍演完的样子 */
const jump = (a, n) => {
  const s = a.S[0],
    from = s.cues,
    skip = (limit, stop) => {
      for (let i = 0; i < limit && !stop?.(); i++) s.frame(1 / 60, false);
    };
  s.kept = null;
  batch(() => {
    /* 最长的一台戏一轮 40 秒出头 */
    skip(3600, () => s.cues !== from && s.at === n);
    /* 最后一句演完本来就会停一停，不另外加 */
    if (!held) return s.at === n && n < a.rows.length - 1 && s.stay();
    /* 新编排一拍一个画面：演到这一拍的定格（fin）就停；老编排没有 fin，照旧多走半秒 */
    const now = s.cues;
    s.fin = -1;
    skip(900, () => s.fin === n || s.cues !== now);
    if (s.fin !== n) skip(30);
    s.paint(true);
  });
  /* through 的戏留着最后那段停留，继续播放时进度条走满才换 */
  if (!s.through) s.done = false;
  tell(a);
};
/* 点过、鼠标移进去过的那一屏：在页面滚动之前，轮到它演 */
let picked = null;
const press = (a, n) => {
  /* 这种排法的画面还没到：先记着，搭好了就演这一句 */
  if (a.mode !== mode()) a.ask = n;
  if (!a.S.length) {
    choose(a, n);
    return later();
  }
  a.begun = true;
  picked = a;
  jump(a, n);
  /* 歇着的画面点一下就接着演，露得少也演；整个在视野外的，sync 会让它停下 */
  if (!narrow.matches) a.S[0].on = true;
  sync();
};
for (const a of ART) a.rows.forEach((row, n) => (row.querySelector('button').onclick = () => press(a, n)));
/* 鼠标上一次真的动到了哪儿；移出窗口记成窗口外，还没动过是 null */
let mouse = null;
addEventListener('pointermove', e => e.pointerType === 'mouse' && (mouse = [e.clientX, e.clientY]), { passive: true });
document.documentElement.addEventListener('pointerleave', e => e.pointerType === 'mouse' && (mouse = [-1, -1]));
/* 演完停着的戏，鼠标移进画面就马上从头再演，不等那 2 秒；正在演的不打断。
   画面滚到不动的鼠标底下也会触发 pointerenter，这时鼠标原来的位置已经在画面里，不算移进来 */
for (const a of ART)
  a.e.addEventListener('pointerenter', e => {
    const s = a.S[0];
    if (held || e.pointerType !== 'mouse' || !s) return;
    if (!mouse || a.e.contains(document.elementFromPoint(...mouse))) return;
    picked = a;
    if (s.done) {
      s.done = false;
      s.on = true;
    }
    sync();
  });
/* 手机：在画面上左右滑，换上一句、下一句。上下滑照常滚页面 */
for (const a of ART) {
  if (!a.rows.length) continue;
  let from = null;
  a.e.addEventListener('touchstart', e => (from = e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null), { passive: true });
  a.e.addEventListener('touchend', e => {
    if (!from || !narrow.matches || !a.S.length) return;
    const dx = e.changedTouches[0].clientX - from[0],
      dy = e.changedTouches[0].clientY - from[1],
      n = a.rows.length;
    from = null;
    if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.6) {
      jump(a, ((a.row || 0) + (dx < 0 ? 1 : n - 1)) % n);
      later();
    }
  });
}
/* spots 是刚量好的位置。一帧最多搭一台，搭完下一帧接着看 */
const mount = (spots, cards, tail, H) => {
  const id = mode();
  let built = false;
  ART.forEach((a, i) => {
    const { top, bottom } = spots[i].box,
      near = top < H * 2 && bottom > -H;
    if (a.mode !== id) {
      if (!near) a.ask = null;
      if (!near && a.S.length) return strike(a);
      if (near && goods() && PACKS[id]() && (!a.delivery || DELIVERY())) {
        if (!built) build(a);
        built = true;
        return later();
      }
      /* 换了排法：新的下到之前，旧画面照常演 */
    }
  });
  /* 同时只演一屏：露得最多的那屏，一样多就取离屏幕中间最近的；刚点过、鼠标刚移进去的优先。
     电脑上第一次开演要等画面基本露全，第一拍不会演在视野外；演过或点过以后，回来露出四成就接着演 */
  let front = null,
    best = -Infinity;
  ART.forEach((a, i) => {
    const r = spots[i].seen[0];
    if (!a.S.length || !r) return;
    const v = (Math.min(r.bottom, H) - Math.max(r.top, 0)) / Math.min(r.height, H),
      h = narrow.matches ? (Math.min(r.right, innerWidth) - Math.max(r.left, 0)) / r.width : 1;
    if (h <= 0.6 || v <= (a.S[0].on ? 0.08 : a.begun || narrow.matches ? 0.4 : 0.9)) return;
    const score = a === picked ? Infinity : Math.round(v * 20) - Math.abs((r.top + r.bottom) / 2 - H / 2) / (H * 4);
    if (score > best) [front, best] = [a, score];
  });
  for (const a of ART) for (const s of a.S) s.on = a === front;
  if (front) front.begun = true;
  if (!drawn && cards.top < H * 2 && cards.bottom > -H && TECH()) {
    TECH().draw(I.W);
    drawn = true;
  }
  if (!sign && tail.top < H * 2 && SIGN()) signOff();
  if (sign) sign.on = tail.top < H && tail.bottom > 0;
};
let live = true;
const bar = $('#bar'),
  download = $('.acts .btn'),
  heroBtn = $('.lead .actions');
let ly = scrollY,
  queued = 0;
/* 滚动时不管来多少次，一帧只算一遍：先把要用的位置一次量完，再动画面 */
const later = () => (queued ||= requestAnimationFrame(sync));
const sync = () => {
  cancelAnimationFrame(queued);
  queued = 0;
  const rect = e => e.getBoundingClientRect(),
    id = mode(),
    y = scrollY,
    H = innerHeight,
    d = y - ly,
    top = rect(hero).bottom,
    lead = rect(heroBtn).bottom,
    stage = rect(box),
    spots = ART.map(a => ({ box: rect(a.e), seen: a.S.map(s => rect(s.host)) })),
    cards = rect(trio),
    tail = rect($('#sign'));
  film.scroll();
  faq.scroll();
  if (Math.abs(d) > 6) picked = null;
  if (Math.abs(d) > 6 || y < 8) {
    bar.classList.toggle('away', narrow.matches && d > 0 && y > 120 && $('#menu').hidden);
    ly = y;
  }
  bar.classList.toggle('solid', y > 24);
  download.classList.toggle('on', lead < 0);
  mount(spots, cards, tail, H);
  if (top < H * 0.6 && goods()) CAT();
  const visible = stage.bottom > 60 && stage.top < H;
  if (visible && !live) show.wake();
  live = visible;
  raf || run();
  /* 画面没到时点过的那一句，现在补上 */
  for (const a of ART)
    if (a.ask != null && a.mode === id) {
      const n = a.ask;
      a.ask = null;
      press(a, n);
    }
};
addEventListener('scroll', later, { passive: true });
let rz = 0,
  lw = innerWidth,
  lh = innerHeight;
addEventListener('resize', () => {
  /* 手机的地址栏收放不算换尺寸；从横排拉成竖排的要重搭 */
  if (narrow.matches && show.L.id === 'tall' && innerWidth === lw && Math.abs(innerHeight - lh) < 140) return;
  clearTimeout(rz);
  rz = setTimeout(() => {
    lw = innerWidth;
    lh = innerHeight;
    const nw = show.L.id !== (narrow.matches ? 'tall' : 'wide');
    if (nw) show.layout(narrow.matches ? 'tall' : 'wide');
    place();
    fit();
    for (const a of ART) a.mode === mode() && a.S.some(s => s.stale?.()) ? build(a) : a.S.forEach(s => s.fit());
    if (nw && sign) signOff();
    sync();
  }, 140);
});
let raf = 0,
  last = 0,
  nextFrame = 0;
/* Let the hero rest independently of the other scenes. */
const acting = () => live && !show.resting;
const step = dt => {
  if (acting()) show.frame(dt);
  for (const a of ART) {
    const s = a.S[0];
    if (!s?.on) continue;
    s.frame(dt);
    tell(a);
  }
  if (sign?.on) sign.frame(dt);
};
/* 没有画面在演就停下，滚动、交互再叫醒 */
const playing = () => acting() || ART.some(a => a.S[0]?.on) || sign?.on;
const tick = n => {
  raf = playing() ? requestAnimationFrame(tick) : 0;
  if (!raf) return;
  if (n < nextFrame - 0.5) return;
  nextFrame = (n - nextFrame > 1000 / 60 ? n : nextFrame) + 1000 / 60;
  /* 刚叫醒时，这一帧的时间戳可能早于 last */
  const dt = Math.min(0.045, Math.max(0, n - last) / 1000 || 0.016);
  last = n;
  step(dt);
};
const run = () => {
  cancelAnimationFrame(raf);
  raf = 0;
  if (!held && !document.hidden) {
    nextFrame = 0;
    last = performance.now();
    raf = requestAnimationFrame(tick);
  }
};
const wake = () => {
  if (!live || held) return;
  show.wake();
  raf || run();
};
for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'scroll']) addEventListener(type, wake, { passive: true });
const setHeld = v => {
  held = v;
  if (!held) show.wake();
  $$('.pz').forEach(b => b.setAttribute('aria-label', I.t(held ? 'play' : 'pause')));
  document.body.classList.toggle('held', held);
  const calm = held && still.matches;
  /* 开场就是定格的，startHero 已经按这个样子画过了 */
  if (calm !== show.calm) {
    show.calm = calm;
    if (calm) show.draw();
  }
  later();
  run();
};
$$('.pz').forEach(b => (b.onclick = () => setHeld(!held)));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && live && !held) show.wake();
  run();
});
still.addEventListener('change', () => {
  setHeld(still.matches);
  if (still.matches) seek(POSTER);
});
/* 单文件里换了语言：首屏从头演，搭过的内容画面重搭 */
restage = () => {
  dress();
  goods()?.dress();
  startHero();
  for (const a of ART) if (a.S.length && PACKS[mode()]()) build(a);
  if (drawn) TECH().draw(I.W);
  sync();
  setHeld(held);
};
startHero();
stickers();
faq.start();
sync();
setHeld(held);
seal();
/* 给检查脚本用：定格、逐帧推进、取某一刻的画面 */
window.site = {
  step,
  ART,
  hold: setHeld,
  seek,
  film,
  get mascot() {
    return CAT()?.mascot;
  },
  get show() {
    return show;
  },
};
