/* 「人在哪，环境就在哪」的电脑版：左边你的 Mac，右边云电脑，Claude Code 一直站在云电脑里
   1 手臂伸过去，把两行代码装进 Mac 上的编辑器
   2 你说一句，它把写到一半的编辑器整个拉过来接着写；Mac 合上，空出来的地方放你们俩的对话
   3 走到街上，打电话交代新的任务。窄窗版见 relay.mjs */
import { phoneCall, MINE, balloon, bubble } from './phoneCall.mjs';
import { Live, attr, ease, el, tf, show } from './live.mjs';
import { T, line, fill, g, rr, circ, clip, INK } from '../art/lib.mjs';
import { goldKey, macIcon, cloudIcon } from './kit.mjs';
import { Buddy } from './window.mjs';
import { W } from '../i18n/index.ts';

const BLUE = '#2f6bff',
  GREEN = '#16a765',
  YELLOW = '#ffc83d',
  BAR = '#e1e8f4';

/* 两种排法，尺寸都是画布里的单位；窄的那种两台电脑都收小，仍然左右并排。
   画布比例同时写在 styles/work.css，改一处要改两处，否则搭台时页面会跳 */
const compact = matchMedia('(max-width: 1000px)');
const WIDE = {
  size: [1440, 480],
  /* 屏幕底边、桌面 */
  hinge: 414,
  floor: 446,
  mac: { x: 152, y: 92, w: 536, h: 322, foot: 56 },
  pc: { x: 822, y: 92, w: 508, h: 322 },
  /* 编辑器在 Mac 上、搬到云电脑以后 */
  home: { x: 420, y: 268, k: 1 },
  away: { x: 1157, y: 318, k: 0.62 },
  claude: { x: 926, y: 410, k: 0.68 },
  /* 登录牌的右边缘，钥匙挂在哪 */
  card: { right: 1273, y: 176, k: 1 },
  key: { x: 1296, y: 138, k: 1 },
  /* 「不用再登录」离 Mac 正中多远 */
  tag: 0,
  /* 第二拍的两句话：你说的先在 Mac 上面，合上以后落下来，回的接在下面 */
  talk: { fs: 40, up: 42, you: 138, it: 246 },
};
const COMPACT = {
  size: [880, 408],
  hinge: 342,
  floor: 374,
  mac: { x: 34, y: 92, w: 360, h: 250, foot: 24 },
  pc: { x: 478, y: 92, w: 336, h: 250 },
  home: { x: 214, y: 233, k: 0.72 },
  away: { x: 706, y: 265, k: 0.46 },
  claude: { x: 548, y: 338, k: 0.5 },
  card: { right: 746, y: 164, k: 0.8 },
  key: { x: 780, y: 138, k: 0.75 },
  tag: 50,
  talk: { fs: 27, up: 46, you: 124, it: 198 },
};
const ED = { w: 436, h: 232 };

const word = (x, y, fs, col, s, w = 700) => `<text x="${x.toFixed(1)}" y="${(y + fs * 0.35).toFixed(1)}" font-size="${fs.toFixed(1)}" font-weight="${w}" fill="${col}">${s}</text>`;
const pill = (x, y, w, h, c) => fill(rr(x, y, w, h, h / 2), c);
/* 编辑器里的六行：缩进，前后两截多长、什么颜色 */
const CODE = [
  [0, 92, 64, '#8db4ff', '#8fe3bd'],
  [26, 70, 120, '#ffffff', '#ffcf3f'],
  [52, 134, 0, '#8fe3bd'],
  [52, 88, 86, '#ffcf3f', '#8db4ff'],
  [26, 168, 0, '#ffffff'],
  [0, 58, 96, '#8db4ff', '#ffffff'],
];
const LEFT = -ED.w / 2 + 62,
  rowY = i => -ED.h / 2 + 57 + i * 24,
  rowW = i => CODE[i][1] + (CODE[i][2] ? CODE[i][2] + 12 : 0);
/* done 写好几行，slot 哪一行空着等装，pct 进度 */
const editor = ({ done, slot, pct }) => {
  const { w, h } = ED,
    x = -w / 2,
    y = -h / 2,
    d = rr(x, y, w, h, 16);
  return (
    fill(d, '#232938') +
    `<g ${clip(d)}>` +
    fill(rr(x, y, w, 36, 0), '#414c65') +
    fill(rr(x, h / 2 - 30, w, 30, 0), '#17181c') +
    fill(rr(x, h / 2 - 30, (w * pct) / 100, 30, 0), BLUE) +
    '</g>' +
    ['#ff5b56', YELLOW, '#3fd07a'].map((c, i) => fill(circ(x + 24 + i * 21, y + 18, 6.5), c)).join('') +
    CODE.map(([ind, a, b, c1, c2], i) => {
      const X = LEFT + ind,
        Y = rowY(i),
        dim = i < done ? '' : '#414c65';
      return (
        pill(x + 24, Y - 2.5, 14, 5, '#75809a') +
        (i === slot
          ? line(rr(X - 7, Y - 11, rowW(i) + 14, 22, 8), 2.6, '#8fb4ff', 'stroke-dasharray="7 7"')
          : pill(X, Y - 5.5, a, 11, dim || c1) + (b ? pill(X + a + 12, Y - 5.5, b, 11, dim || c2) : ''))
      );
    }).join('') +
    word(x + 92, y + 18, 15, '#fff', 'landing.ts') +
    word(x + 16, h / 2 - 15, 16, '#fff', pct + '%', 800) +
    line(d, 4)
  );
};
/* 手里那行代码，和装进去以后一样长 */
const brick = i => {
  const [, a, b] = CODE[i],
    w = rowW(i) + 28,
    d = rr(-w / 2, -16, w, 32, 11);
  return fill(d, BLUE) + line(d, 4) + pill(-w / 2 + 14, -5.5, a, 11, '#fff') + (b ? pill(-w / 2 + 26 + a, -5.5, b, 11, '#cfe0ff') : '');
};
const puff = (x, y, k) => g(T(x, y, 0, k), fill([[-48, 0, 26], [-10, -16, 36], [36, -4, 28]].map(a => circ(...a)).join('') + rr(-74, 0, 138, 26, 13), '#fff', 'opacity=".75"'));

export function twoComputers(host) {
  const L = compact.matches ? COMPACT : WIDE,
    { mac: m, pc: p, home, away, hinge, floor } = L,
    ground = hinge - 22;
  /* 和「一扇横窗」一样叠在浅蓝的底上，不要白底、硬投影和色散 */
  const S = new Live(host, [0, 0, ...L.size], { poster: 3.2 }),
    c = S.c;
  S.pre = 1.1;
  S.page.remove();
  /* 让第三拍的街景延伸到窗口两侧。 */
  const bounds = host.querySelector('clipPath rect');
  bounds.setAttribute('x', -900);
  bounds.setAttribute('width', 3240);
  S.lay.removeAttribute('filter');
  S.root.parentNode.removeAttribute('filter');
  /* 窗口变窄、变宽到另一种排法时，main.mjs 会重搭 */
  S.stale = () => (compact.matches ? COMPACT : WIDE) !== L;

  /* ---- 字 ---- */
  const family = getComputedStyle(host).fontFamily,
    ruler = document.createElement('canvas').getContext('2d'),
    measure = (s, fs) => {
      ruler.font = `700 ${fs}px ${family}`;
      return ruler.measureText(s).width;
    },
    /* 整张画缩小时，字少缩一点 */
    size = n => Math.min(n * 1.25, Math.max(n, (n * 0.86) / S.k)),
    /* 有字的都登记在这里：画布大小变了、字体到了，按真宽再写一遍 */
    words = [],
    written = f => {
      words.push(f);
      f();
    };

  /* ---- 你的 Mac ---- */
  const shade = (x, r) => `<ellipse cx="${x}" cy="${floor - 1}" rx="${r}" ry="11" fill="#b9cdf6" opacity=".55"/>`;
  S.put(() => shade(m.x + m.w / 2, m.w / 2 + m.foot + 46 * (m.foot / 56)) + shade(p.x + p.w / 2, p.w / 2 + 48));
  const mac = el(S.bg),
    lid = el(mac),
    face = rr(m.x + 13, m.y + 13, m.w - 26, m.h - 26, 10);
  S.put(
    () =>
      fill(rr(m.x, m.y, m.w, m.h + 6, 24), '#fff') +
      line(rr(m.x, m.y, m.w, m.h + 6, 24), 4.5) +
      `<g ${clip(face)}>${fill(face, '#f5f7fb')}${fill(rr(m.x, m.y + 13, m.w, 32, 0), BAR)}</g>` +
      line(face, 3.5) +
      g(T(m.x + 36, m.y + 30, 0, 0.56), macIcon(INK)),
    lid,
  );
  const macName = el(lid);
  written(() => (macName.innerHTML = word(m.x + 54, m.y + 29.5, size(16.5), INK, W.mac)));
  /* 代码搬走以后，Mac 上那份还在 */
  const left = S.put(() => g(T(home.x, home.y, 0, home.k), editor({ done: 5, slot: -1, pct: 80 })), lid);
  left.setAttribute('opacity', '.18');
  show(left, false);
  const x0 = m.x - m.foot,
    x1 = m.x + m.w + m.foot,
    mid = m.x + m.w / 2;
  S.put(() => {
    const d = `M${x0},${hinge}H${x1}V${floor - 16}Q${x1},${floor} ${x1 - 16},${floor}H${x0 + 16}Q${x0},${floor} ${x0},${floor - 16}Z`;
    return (
      fill(d, '#fff') +
      `<g ${clip(d)}>${fill(rr(x0 - 6, floor - 11, x1 - x0 + 12, 14, 0), '#c5d7fb')}</g>` +
      line(d, 4.5) +
      fill(rr(mid - 50, hinge, 100, 10, [0, 0, 8, 8]), '#c5d7fb') +
      line(`M${mid - 50},${hinge}V${hinge + 3}Q${mid - 50},${hinge + 10} ${mid - 42},${hinge + 10}H${mid + 42}Q${mid + 50},${hinge + 10} ${mid + 50},${hinge + 3}V${hinge}`, 3.5)
    );
  }, mac);
  const shut = S.prop(
    () => {
      const d = rr(x0 + 8, hinge - 15, x1 - x0 - 16, 15, 7);
      return fill(d, '#fff') + line(d, 4.5) + word(mid + 140 * home.k, hinge - 48, 34, '#7f9be0', 'z', 800) + word(mid + 140 * home.k + 28, hinge - 76, 25, '#7f9be0', 'z', 800);
    },
    { off: true },
    mac,
  );
  let open = 1;
  const fold = (to, d, e) => {
    const from = open;
    show(lid, true);
    c.tween(
      d,
      k => {
        open = from + (to - from) * k;
        tf(lid, `translate(0 ${hinge}) scale(1 ${Math.max(0.001, open).toFixed(3)}) translate(0 ${-hinge})`);
        if (k >= 1) show(lid, to > 0);
      },
      { ease: e },
    );
  };

  /* ---- 云电脑：一扇窗，坐在云上 ---- */
  const frame = rr(p.x, p.y, p.w, p.h, 24),
    far = p.x + p.w;
  S.put(() => {
    const d =
      [[p.x - 10, ground + 6, 40], [p.x + 38, ground + 16, 38], [far - 18, ground, 46], [far + 26, ground + 22, 32], [far - 66, ground + 20, 34]].map(a => circ(...a)).join('') +
      rr(p.x - 44, ground, p.w + 102, floor - ground, 27);
    return (
      line(d, 9) +
      fill(d, '#fff') +
      `<g ${clip(d)}>${fill(rr(p.x - 62, floor - 13, p.w + 142, 20, 0), '#dbe6ff')}</g>` +
      fill(frame, '#eef4ff') +
      `<g ${clip(frame)}>${puff(p.x + p.w * 0.32, p.y + p.h * 0.37, 0.95)}${puff(p.x + p.w * 0.82, p.y + p.h * 0.65, 1.25)}${fill(rr(p.x, ground, p.w, 40, 0), '#fff')}${fill(rr(p.x, p.y, p.w, 44, 0), BAR)}</g>` +
      line(`M${p.x},${p.y + 44}H${far}`, 3.5) +
      line(frame, 4.5) +
      g(T(p.x + 32, p.y + 25, 0, 0.7), cloudIcon(INK))
    );
  });
  const pcName = el(S.bg);
  written(() => (pcName.innerHTML = word(p.x + 54, p.y + 22.5, size(18), INK, W.cloudPC)));
  /* 登录过的牌子和钥匙，一直挂在云电脑里 */
  const card = S.prop(null, {}, S.mid);
  written(() => {
    const n = measure('Claude Code', 17.5),
      l = measure(W.signedIn, 15),
      w = n + l + 122,
      k = size(L.card.k),
      x = -w / 2;
    card.draw(() => {
      const d = rr(x, -28, w, 56, 15);
      return (
        fill(d, '#fff') +
        line(d, 4) +
        g(T(x + 30, 0, 0, 0.36), '<circle r="50" fill="#d97757"/><use href="#badge-claude"/>') +
        word(x + 56, 0, 17.5, INK, 'Claude Code') +
        pill(x + n + 69, -14, l + 40, 28, GREEN) +
        line(`M${x + n + 80},0l3.6,3.6l6.6,-7.4`, 2.8, '#fff') +
        word(x + n + 97, 0, 15, '#fff', W.signedIn)
      );
    });
    card.set({ k, x: L.card.right - (w * k) / 2, y: L.card.y });
  });
  const key = S.prop(() => line('M0,-34V-14', 4) + goldKey(0, 0, 0, 0.56), {}, S.mid);
  /* 钥匙轻轻晃，被提到时猛晃一下 */
  let sw = 0,
    sv = 0;
  S.hooks.push((d, t) => {
    sv += (-sw * 60 - sv * 2.2) * d;
    sw += sv * d;
    tf(key.e, `translate(${L.key.x} ${L.key.y}) rotate(${(sw + Math.sin(t * 1.7) * 2.5).toFixed(2)}) scale(${L.key.k}) translate(0 34)`);
  });

  /* ---- 编辑器：能从 Mac 搬到云电脑 ---- */
  const st = { done: 3, slot: 3, pct: 42 },
    ed = S.prop(null, { ...home }, S.mid),
    paint = q => {
      Object.assign(st, q);
      ed.draw(() => editor({ ...st, pct: Math.round(st.pct) }));
    },
    run = (to, d) => {
      const from = st.pct;
      c.tween(d, k => paint({ pct: from + (to - from) * k }), { ease: ease.lin });
    };
  paint({});

  /* ---- Claude Code：右手是自己的，左手能一直伸到 Mac ---- */
  const arm = el(S.mid),
    me = new Buddy(S, S.mid, 'claude', { ...L.claude }),
    z = me.k / 0.68;
  show(me.arms[0], false);
  const rest = { x: me.x - 88 * z, y: me.y - 44 * z },
    hand = { ...rest },
    held = S.prop(null, { off: true }, S.mid),
    palm = el(S.mid, fill(circ(0, 0, 14 * z), '#fff') + line(circ(0, 0, 14 * z), 4.2)),
    tube = [el(arm, line('M0,0', 18.6 * z)), el(arm, line('M0,0', 18.6 * z - 8.2, '#e88f70'))].map(e => e.firstElementChild);
  let grab = null;
  S.hooks.push(() => {
    const x = me.x - 57 * z,
      y = me.y - me.up - 100 * z,
      l = Math.hypot(hand.x - x, hand.y - y),
      idle = l < 90 * z,
      cx = (x + hand.x) / 2 - (idle ? 14 * z : 0),
      cy = (y + hand.y) / 2 + (idle ? -6 : Math.min(46, 8 + l * 0.1)),
      d = `M${x.toFixed(1)},${y.toFixed(1)}Q${cx.toFixed(1)},${cy.toFixed(1)} ${hand.x.toFixed(1)},${hand.y.toFixed(1)}`;
    for (const t of tube) attr(t, 'd', d);
    tf(palm, T(hand.x, hand.y));
    if (grab) grab();
  });
  let going = null;
  const reach = (to, d, e = ease.io, end) => {
    if (going) going.dead = true;
    const from = { ...hand };
    going = c.tween(
      d,
      k => {
        hand.x = from.x + (to.x - from.x) * k;
        hand.y = from.y + (to.y - from.y) * k;
      },
      { ease: e, end },
    );
  };
  const spark = (x, y, r, col) => S.fx.burst(x, y, { n: 8, r, c: col, w: 6 });

  /* ---- 小牌子、对话 ---- */
  /* 小牌子：y 是下边缘，字放大时只往上长 */
  const sign = (s, x, y) => {
    const e = S.prop(null, { x, off: true }, S.over);
    written(() => {
      const fs = size(17),
        w = measure(s, fs) + fs * 2.94,
        d = rr(-w / 2, -fs * 1.06, w, fs * 2.12, fs * 1.06);
      e.draw(() => fill(d, GREEN) + line(`M${-w / 2 + fs * 0.88},0l4.2,4.2l7.6,-8.4`, 3, '#fff') + word(-w / 2 + fs * 2, 0, fs, '#fff', s));
      e.set({ y: y - fs * 1.06 });
    });
    return e;
  };
  const free = sign(W.dk.free, mid + L.tag, m.y + 18),
    done = sign(W.dk.s4[1], away.x + 60 * (away.k / 0.62), away.y - (ED.h / 2) * away.k + 20);
  /* 你说的和 dokod 回的，和手机那一拍同一种气泡，摆在 Mac 正上方 */
  const speech = (s, mine) => {
    const e = S.prop(null, { x: mid, off: true }, S.over);
    written(() => {
      const wide = Math.max(measure(W.go, L.talk.fs), measure(W.dk.moved, L.talk.fs)),
        fs = L.talk.fs * Math.min(1, (m.w * 0.86) / wide),
        w = measure(s, fs) + fs * 1.6;
      e.draw(() => g(T(-w / 2, 0), (mine ? fill(balloon(w, fs * 2), MINE) : bubble(w, fs * 2)) + `<g text-anchor="middle">${word(w / 2, 0, fs, INK, s)}</g>`));
    });
    return e;
  };
  const you = speech(W.go, true),
    it = speech(W.dk.moved);
  const write = () => words.forEach(f => f()),
    fit = S.fit.bind(S);
  S.fit = () => {
    fit();
    write();
  };
  /* 这一屏的粗体可能还没下载，到了再按真宽摆一次 */
  document.fonts.load(`700 18px ${family}`, W.go + W.dk.moved + W.dk.free + W.signedIn).then(write);
  document.fonts.ready.then(write);

  /* ---- 戏 ---- */
  /* 拿起一行，伸过去装好 */
  function* install(i, pct) {
    const x = home.x + (LEFT + CODE[i][0] + rowW(i) / 2) * home.k,
      y = home.y + rowY(i) * home.k,
      off = (rowW(i) / 2 + 22) * home.k;
    held.draw(() => brick(i));
    grab = () => held.set({ x: hand.x - off, y: hand.y - 4 });
    reach({ x: rest.x - 2, y: rest.y - 120 * z }, 0.26, ease.out3);
    held.set({ k: home.k }).pop(0.3, 0.3);
    me.pose({ r: 5, R: 30 }, 0.26);
    yield 0.34;
    me.pose({ r: -9, R: 44 }, 0.4);
    reach({ x: x + off, y: y + 4 }, 0.5, ease.io, () => {
      grab = null;
      held.hide();
      paint({ done: i + 1, slot: i < 4 ? i + 1 : -1 });
      ed.squash(0.96, 0.3);
      run(pct, 0.4);
      spark(x, y, 100, '#8fb4ff');
    });
    yield 0.62;
  }
  const call = phoneCall(S);
  S.start(
    (function* () {
      for (;;) {
        // —— 1 人在云电脑，手伸到你的 Mac ——
        S.cue(0, 3.78);
        yield* install(3, 62);
        yield* install(4, 80);
        /* 装完往回收手的时候，登录牌和钥匙就跟着应一声 */
        reach(rest, 0.4);
        me.pose();
        yield 0.2;
        card.squash(0.86);
        sv += 210;
        spark(L.key.x, L.key.y + 52 * L.key.k, 78, '#ffcf3f');
        free.pop(0.34, 0.4);
        spark(free.x, free.y, 120, '#8fe3bd');
        yield 0.9;
        S.fin = 0;
        yield S.rest(0.74);
        // —— 2 说一句，写到一半的代码跟着走 ——
        S.cue(1, 4);
        free.hide();
        you.set({ y: L.talk.up, k: 0.86 }).pop(0.2, 0.8);
        /* 话一出来手就过去了，那句话一直留着，不用等人读完 */
        yield 0.28;
        me.pose({ r: -9, R: 40 }, 0.4);
        const edge = ED.w / 2 - 4;
        reach({ x: home.x + edge * home.k, y: home.y + 10 }, 0.46);
        yield 0.5;
        ed.squash(0.95, 0.3);
        show(left, true);
        grab = () => ed.set({ x: hand.x - edge * ed.k, y: hand.y - 10 * ed.k });
        me.pose({ r: 9, R: 24 }, 0.5);
        ed.to({ k: away.k }, 0.56, { e: ease.io, n: 'size' });
        reach({ x: me.x - 46 * z, y: me.y - 174 * z }, 0.56);
        yield 0.58;
        grab = null;
        ed.arc({ ...away }, 0.4, 60, {
          e: ease.io,
          end: () => {
            ed.squash(0.88);
            spark(away.x, away.y, 170, '#8fb4ff');
          },
        });
        reach(rest, 0.36);
        me.pose({ r: 6, R: 52 }, 0.3);
        yield 0.42;
        // 一落下那边就接着写，这边才合上
        run(100, 0.9);
        for (let i = 0; i < 4; i++) c.at(i * 0.22, () => me.pose({ r: 6, R: i % 2 ? 58 : 40 }, 0.18));
        c.at(0.5, () => paint({ done: 6 }));
        fold(0, 0.4, ease.in2);
        yield 0.4;
        shut.show();
        you.to({ y: L.talk.you, k: 1 }, 0.24, { e: ease.io });
        yield 0.52;
        done.pop(0.34, 0.4);
        spark(done.x, done.y, 110, '#8fe3bd');
        me.cheer();
        yield 0.3;
        it.set({ y: L.talk.it }).pop(0.22, 0.6);
        yield 0.7;
        S.fin = 1;
        yield S.rest(0.7);
        yield* call();
        // 收：手机放下，这边一露面就是 Mac 正掀开，又是一份新的
        for (const e of [you, it, done, shut, ed]) e.hide();
        show(left, false);
        paint({ done: 3, slot: 3, pct: 42 });
        fold(1, 0.34, ease.out3);
        yield 0.26;
        ed.set({ ...home }).pop(0.3, 0.6);
        yield 0.1;
      }
    })(),
  );
  return S;
}
