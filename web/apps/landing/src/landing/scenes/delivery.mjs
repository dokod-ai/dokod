/* 你一直说，它一直做：左边你只跟 dokod 说话，右边从头到尾只有一个 dokod app，在原地越长越全。
   你说的词从气泡里飞过去，落在 app 上就成了那个按钮；Claude Code 站在旁边画、装、点、修，一直不停手。
   自己测出对话发不出，修好再测。最后盖上「已验收」，app 和测试报告回到对话里，停住。 */
import { stage, mark as logo, attr, ease, el, T, line, fill, g, rr, circ, clip, INK, C, word } from './stage.mjs';
import { Buddy } from './window.mjs';
import { blackCat, catBody } from '../art/cats.mjs';
import { W } from '../i18n/index.ts';

const white = '#fff', pale = '#eef1f7', MINE = '#dfe7f7';
const PENCIL = '#97a3b8', FAINT = '#d3dae6';
const shape = (d, col, w = 4) => fill(d, col) + line(d, w);
const block = (x, y, w, h, col) => fill(rr(x, y, w, h, h / 2), col);
const product = 'dokod';
/* 右栏：你一句、doko 一句，doko 坐在下面。real 为假时是铅笔草图 */
const chat = real => {
  const [x, y, w] = SHOW,
    bubble = (bx, by, bw, bh, c) => fill(rr(bx, by, bw, bh, 15), real ? c : white) + line(rr(bx, by, bw, bh, 15), 4, real ? INK : PENCIL),
    cat = T(MID + 14, 320, 0, 0.66);
  return bubble(x + w - 134, y + 18, 116, 34, C.blue) + bubble(x + 18, y + 64, 170, 50, white) +
    (real ? block(x + w - 118, y + 30, 84, 10, white) + block(x + 34, y + 77, 136, 9, INK) + block(x + 34, y + 94, 84, 8, '#b4bfd3') : '') +
    g(cat, real ? blackCat() : fill(catBody, white) + line(catBody, 5, PENCIL));
};

/* ---- dokod app：一扇窗，左栏是按钮，右栏是和 doko 的对话 ---- */
const WIN = [838, 14, 566, 414], BAR = 46, SHOW = [1138, 76, 246, 336];
const LEFT = 872, RIGHT = 1106, MID = SHOW[0] + SHOW[2] / 2;
const TITLE = [1121, 38];
const badge = (x, y, good, k = 1) => g(T(x, y, 0, k), fill(circ(0, 0, 19), good ? C.green : C.red) + line(circ(0, 0, 19), 4) +
  line(good ? 'M-8,0l6,6 11,-12' : 'M-7,-7L7,7M7,-7L-7,7', 5, white));

/* 手里的家伙，原点是握着的地方，都朝上 */
const TOOL = {
  pencil: [104, fill('M-12,34V-66L0,-104L12,-66V34Z', C.yellow) + fill('M-12,-66L0,-104L12,-66Z', '#ffe2c4') + fill('M-5,-88L0,-104L5,-88Z', INK) +
    fill('M-12,18H12V34H-12Z', '#f58a7d') + line('M-12,34V-66L0,-104L12,-66V34ZM-12,-66H12M-12,18H12', 7)],
  wrench: [92, (d => fill(d, '#cdd4e1') + line('M5,28V-46', 6, white) + line(d, 8))('M-13,34V-44C-40,-58 -44,-92 -20,-110V-78L0,-66L20,-78V-110C44,-92 40,-58 13,-44V34Q0,50 -13,34Z')],
  arrow: [62, (d => fill(d, white) + line(d, 8))('M0,-66L-30,-6L-10,-12L-3,18L15,13L8,-15L30,-16Z')],
};

/* 对话框：干活时三百高；交活时长高一截，下面放做好的两样东西。you、it 是两句话的中线 */
const TALK = { x: 54, y: 76, w: 584, h: 290, you: 78, it: 206 };
const END = { x: 54, y: 44, w: 584, h: 356, you: 74, it: 184 };
const FILES = 288;
const FS = 30, SIDE = 30, SAY = 142;
const WHO = { x: 748, y: 446, k: 0.68 };
/* 每句话里的词落到哪：-1 是窗口的标题栏，其余是第几个按钮 */
const LAND = [[-1], [0, 1], [2, 3], [-1]];

/* 一句话最多两行：中文优先断在逗号后面，其他按词断 */
const wrap = (s, fits) => {
  if (fits(s)) return [s];
  const comma = s.indexOf('，') + 1;
  if (comma && fits(s.slice(0, comma)) && fits(s.slice(comma))) return [s.slice(0, comma), s.slice(comma)];
  const parts = s.split(' ');
  let n = Math.ceil(parts.length / 2);
  while (parts.slice(0, n).join(' ').length < s.length / 2) n++;
  while (n > 1 && !fits(parts.slice(0, n).join(' '))) n--;
  return [parts.slice(0, n).join(' '), parts.slice(n).join(' ')];
};

export function delivery(host) {
  const { S, c, prop, measure, fit } = stage(host, 30);
  S.pre = 0.05;
  const { requests, picks, replies, done, titles, steps, testing, failed, fixed, stamp: passed } = W.delivery;
  /* 四个功能的按钮，按说到的先后：中心、宽、高。登录那个靠右，字长就往左放宽 */
  const enter = Math.max(88, Math.min(110, measure(steps[0], 26) + 30)),
    SPOT = [[RIGHT - enter / 2, 100, enter, 46], [989, 222, 234, 68], [926, 312, 108, 58], [1050, 312, 112, 58]];
  const fade = (node, from, to, d = 0.16) =>
    c.tween(d, k => attr(node, 'opacity', from + (to - from) * k), { ease: ease.io });

  /* ---- 对话框 ---- */
  const at = { ...TALK };
  const panel = prop(() => shape(rr(at.x, at.y, at.w, at.h, 34), white, 5.5), {}, S.over);
  const cat = prop(() => g(T(0, 70, 0, 0.62), blackCat(true)), {}, S.over);
  const you = prop(null, { off: true }, S.over), it = prop(null, { off: true }, S.over);
  const place = () => {
    panel.draw(panel.how);
    cat.set({ x: at.x + 80, y: at.y + at.it });
    you.set({ x: at.x + at.w - SIDE, y: at.y + at.you });
    it.set({ x: at.x + SAY, y: at.y + at.it });
  };
  /* 你的话在右边，一直是同一种淡蓝。words 记着要飞走的词在气泡里的位置 */
  let words = {};
  const mine = i => you.draw(() => {
    const lines = wrap(requests[i], t => measure(t, FS) <= at.w - SIDE * 2 - 48),
      w = Math.max(...lines.map(l => measure(l, FS))) + 48,
      h = 24 + lines.length * 38,
      Y = n => (n - (lines.length - 1) / 2) * 38;
    words = {};
    for (const s of picks[i]) lines.forEach((l, n) => {
      const p = l.indexOf(s);
      if (p >= 0) words[s] = [24 - w + measure(l.slice(0, p), FS) + measure(s, FS) / 2, Y(n)];
    });
    return fill(rr(-w, -h / 2, w, h, 26), MINE) + lines.map((l, n) => word(24 - w, Y(n), FS, INK, l)).join('');
  });
  const reply = s => it.draw(() => {
    const fs = fit(s, FS, TALK.w - SAY - SIDE - 48), w = measure(s, fs) + 48;
    return fill(rr(0, -31, w, 62, 26), pale) + word(24, 0, fs, INK, s);
  });

  /* ---- dokod app ---- */
  const site = el(S.over), frame = rr(...WIN, 26), [wx, wy, ww] = WIN;
  S.put(() => fill(frame, white) + `<g ${clip(frame)}>${fill(rr(wx, wy, ww, BAR, 0), C.bar)}</g>` + line(`M${wx},${wy + BAR}H${wx + ww}`, 3.5) +
    ['#ff5b56', C.yellow, '#3fd07a'].map((v, i) => shape(circ(wx + 30 + i * 24, wy + 23, 8), v, 3)).join('') + line(frame, 5), site);
  const title = prop(null, { x: TITLE[0], y: TITLE[1], off: true }, site);
  const name = s => title.draw(() => word(0, 0, 26, INK, s, { a: 'middle' }));
  /* 对比的 5 家：每家一种版式 */
  const rivals = [C.yellow, '#8db4ff', '#7fd6ab', '#c9a6ff', C.orange].map((col, i) => prop(() => {
    const d = rr(-46, -58, 92, 116, 12);
    return fill(d, white) + `<g ${clip(d)}>${fill(rr(-46, -58, 92, 18, 0), C.bar)}</g>` +
      (i % 2 ? fill(rr(-34, -30, 30, 44, 6), col) + block(4, -26, 30, 8, PENCIL) + block(4, -10, 22, 7, FAINT) : fill(rr(-34, -30, 68, 36, 6), col) + block(-34, 14, 44, 8, PENCIL)) +
      block(-34, 32, 56, 7, FAINT) + line(d, 4);
  }, { off: true }, site));
  /* 草图和成品是同一张版面。成品靠一块会变宽的裁切，从左到右上色 */
  const draft = prop(() => line(rr(...SHOW, 22), 4, PENCIL, 'stroke-dasharray="13 12"') + chat(false), { off: true }, site);
  const lines = prop(() => block(LEFT, 88, 104, 18, PENCIL) + block(LEFT, 138, 224, 12, FAINT) + block(LEFT, 160, 160, 12, FAINT) +
    [0, 1, 2].map(i => line(rr(LEFT + i * 80, 372, 66, 34, 10), 3.5, FAINT)).join(''), { off: true }, site);
  const cut = S.id();
  el(site, `<clipPath id="${cut}"><rect x="${wx}" y="${wy}" height="414" width="0"/></clipPath>`);
  const veil = site.lastChild.querySelector('rect'), real = el(site);
  real.setAttribute('clip-path', `url(#${cut})`);
  S.put(() => fill(rr(wx + 4, wy + BAR + 3, ww - 8, 360, [0, 0, 22, 22]), white) + fill(rr(...SHOW, 22), '#dfe8ff') + chat(true) +
    logo(LEFT + 15, 99, 15) + word(LEFT + 39, 99, fit(product, 26, RIGHT - LEFT - enter - 53), INK, product) + block(LEFT, 138, 224, 12, '#b4bfd3') + block(LEFT, 160, 160, 12, FAINT) +
    [C.yellow, '#7fd6ab', '#c9a6ff'].map((col, i) => fill(rr(LEFT + i * 80, 372, 66, 34, 10), pale) + fill(circ(LEFT + 17 + i * 80, 389, 7), col) + block(LEFT + 30 + i * 80, 385, 26, 8, '#b4bfd3')).join(''), real);
  /* 对话那个按钮旁边写着测出来的结果：null、false 发不出、true 修好了 */
  let paid = null;
  const btn = SPOT.map(([x, y, w, h], i) => prop(() => {
    const main = i === 1, d = rr(-w / 2, -h / 2, w, h, main ? 20 : 16), note = main && paid !== null,
      fs = main ? fit(steps[1], 34, note ? 86 : 190) : i ? Math.min(fit(steps[2], 28, 86), fit(steps[3], 28, 90)) : fit(steps[0], 26, w - 26);
    return shape(d, main ? C.blue : white, 4.5) + word(note ? -58 : 0, 0, fs, main ? white : INK, steps[i], { a: 'middle' }) +
      (note ? fill(rr(-10, -20, 104, 40, 14), white) + word(42, 0, Math.min(fit(failed, 26, 84), fit(fixed, 26, 84)), paid ? C.green : '#d9483c', paid ? fixed : failed, { a: 'middle' }) : '');
  }, { x, y, off: true }, site));
  /* 勾都挂在按钮右上角外面一点，不压字 */
  const marks = SPOT.map(([x, y, w, h]) => prop(null, { x: x + w / 2 + 6, y: y - h / 2 - 4, off: true }, site));
  const stamp = prop(() => {
    const fs = fit(passed, 42, 170), w = measure(passed, fs) + 52, d = rr(-w / 2, -36, w, 72, 16);
    return fill(d, white) + line(d, 12) + line(d, 5, C.green) + word(0, 0, fs, C.green, passed, { a: 'middle' });
  }, { x: MID, y: 364, r: -7, off: true }, S.over);

  /* 交到对话里的两样：挨着排在 dokod 那句话下面，字长就从更靠左的地方排起 */
  const card = i => {
    const fs = Math.min(28, (28 * 340) / (measure(titles[1], 28) + measure(titles[2], 28))),
      [a, b] = [1, 2].map(n => 90 + measure(titles[n], fs)),
      x = Math.min(SAY, END.w - 22 - a - b - 12);
    return { fs, w: i ? b : a, x: END.x + x + (i ? a + 12 : 0) };
  };
  const files = [
    () => logo(36, 0, 20) + line(circ(36, 0, 20), 3.5),
    () => fill(rr(18, -23, 36, 46, 7), white) + line(rr(18, -23, 36, 46, 7), 3.5) + [-9, 7].map(y => line(`M25,${y}l4,4 7,-8`, 3.5, C.green) + line(`M41,${y}h6`, 3.5, PENCIL)).join(''),
  ].map((icon, i) => prop(() => {
    const { fs, w } = card(i), d = rr(0, -33, w, 66, 18);
    return fill(d, white) + line(d, 4) + icon() + word(70, 0, fs, INK, titles[i + 1]);
  }, { off: true }, S.over));

  /* ---- Claude Code：站在 app 左边，伸手进去干 ---- */
  const crew = prop(null, {}, S.over), claude = new Buddy(S, crew.e, 'claude', { ...WHO, still: true });
  S.over.insertBefore(stamp.e, crew.e);
  let hold = 'pencil', lean = 0, swing = null;
  const take = n => {
    hold = n;
    claude.tool.innerHTML = n ? TOOL[n][1] : '';
  };
  /* 把手里东西的尖头放到 (x, y)。tilt 是东西往右歪几度；swing 是干活时怎么晃：[幅度, 快慢] */
  const reach = (x, y, { tilt = 34, d = 0.16, r = 7, up = 6, work = null, L = 22, b = 24 } = {}) => {
    const len = TOOL[hold][0] * claude.k, a = (tilt * Math.PI) / 180;
    lean = tilt - r;
    swing = work;
    claude.pose({ ...claude.stretch([x - Math.sin(a) * len, y + Math.cos(a) * len], { r, y: up, L, b, l: 6, q: -10 }), t: lean }, d, ease.out3);
  };
  const ready = (d = 0.16) => {
    swing = null;
    claude.pose({ R: 58, L: 14, t: 12 }, d, ease.out3);
  };
  S.hooks.push((_, t) => {
    if (!swing) return;
    claude.p.t = lean + swing[0] * Math.sin(t * swing[1]);
    claude.p.y = 6 + 4 * Math.abs(Math.sin(t * swing[1] * 0.5));
  });

  /* 减弱动态效果时，一次给出全部四句 */
  const transcript = prop(() => requests.map((s, i) => {
    const fs = fit(s, 32, 900), w = measure(s, fs) + 60;
    return g(T(720 - w / 2, 240 + (i - 1.5) * 104), fill(rr(0, -36, w, 72, 30), MINE) + word(30, 0, fs, INK, s));
  }).join(''), {}, host.querySelector('svg'));
  transcript.e.classList.add('dialogue');

  /* ---- 动作 ---- */
  const chips = [0, 1].map(() => prop(null, { off: true }, S.over));
  const say = i => {
    it.hide();
    mine(i);
    you.pop(0.18, 0.88);
  };
  const answer = i => {
    reply(replies[i]);
    it.pop(0.16, 0.88);
  };
  /* 第 n 个词从气泡里浮出来，飞到 app 上，落下就是那个按钮 */
  const send = (i, n) => {
    const s = picks[i][n], to = LAND[i][n], chip = chips[n], [x, y] = words[s] ?? [-120, 0], [X, Y] = to < 0 ? TITLE : SPOT[to];
    chip.draw(() => {
      const w = measure(s, FS) + 36;
      return shape(rr(-w / 2, -27, w, 54, 20), MINE, 4.5) + word(0, 0, FS, INK, s, { a: 'middle' });
    });
    chip.set({ x: you.x + x, y: you.y + y, k: 1, r: 0 }).pop(0.16, 0.8);
    chip.to({ y: you.y + y - 16 }, 0.12);
    c.at(0.15, () => chip.arc({ x: X, y: Y }, 0.42, 70, {
      e: ease.io,
      end: () => {
        chip.hide();
        S.fx.burst(X, Y, { n: 9, r: 74, c: C.yellow, w: 7 });
        if (to < 0) {
          name(i ? testing : titles[0]);
          return title.pop(0.26, 0.6);
        }
        btn[to].draw(btn[to].how).pop(0.32, 0.55);
      },
    }));
  };
  const click = i => {
    btn[i].squash(0.8, 0.3);
    S.fx.burst(btn[i].x, btn[i].y, { n: 7, r: 60, c: '#8fb4ff', w: 6 });
  };
  const mark = (i, good) => {
    marks[i].draw(() => badge(0, 0, good)).pop(0.28, 1.9);
  };
  /* 指到按钮上、伸手去拧。胳膊绕着走，不挡别的按钮上的字：
     登录从左边绕上去，对话和任务从左边伸进来，文件从下面伸上来 */
  const WAY = [{ b: 250, r: 11, up: 12, tilt: 58 }, { b: 60, tilt: 62 }, { tilt: 66 }, { b: -70, tilt: 12 }];
  const point = i => {
    const [x, y, w, h] = SPOT[i];
    if (i === 3) return reach(x - w * 0.2, y + h * 0.28, { ...WAY[i], d: 0.13 });
    reach(x - w / 2 + (i ? 20 : 14), y + 8, { ...WAY[i], d: 0.13 });
  };
  const fixAt = (i, work = [16, 30]) => {
    const [x, y, w, h] = SPOT[i];
    if (i === 3) return reach(x - w * 0.3, y + h * 0.42, { ...WAY[i], work });
    reach(x - w / 2 + (i === 1 ? 14 : 8), y + h * 0.3, { ...WAY[i], work });
  };
  const PLAY = [
    /* 1 对比 5 家，画出方案 */
    [0.1, say, 0], [0.55, answer, 0], [0.6, send, 0, 0],
    [0.7, () => rivals.forEach((p, i) => c.at(i * 0.07, () => p.set({ x: 912 + i * 104, y: 226, r: [-5, 3, -2, 4, -4][i], k: 1 }).pop(0.26, 0.4)))],
    [1.0, () => reach(890, 250, { work: [8, 20] })],
    [1.12, () => rivals.forEach((p, i) => c.at(i * 0.09, () => p.to({ y: 206 }, 0.09, { end: () => p.to({ y: 226 }, 0.1) })))],
    [1.3, () => reach(1010, 250, { work: [8, 20], d: 0.3 })],
    [1.66, () => rivals.forEach(p => p.to({ x: 1090, y: 236, k: 0.2, r: 0 }, 0.2, { e: ease.in2, end: () => p.hide() }))],
    [1.84, () => {
      S.fx.burst(1090, 236, { n: 12, r: 130, c: C.yellow, w: 9 });
      lines.show();
      fade(lines.e, 0, 1, 0.16);
      reach(900, 160, { work: [22, 34], d: 0.12 });
    }],
    [2.05, () => {
      draft.show().pop(0.3, 0.8);
      reach(1080, 200, { work: [22, 34], d: 0.3, r: 12 });
    }],
    /* 2 照方案做：上色，装上登录和对话 */
    [1.95, say, 1], [2.45, answer, 1],
    [2.6, () => {
      name(titles[1]);
      title.pop(0.26, 0.7);
      reach(1090, 230, { work: [14, 30], d: 0.4, r: 12 });
      c.tween(0.42, k => attr(veil, 'width', (ww * k).toFixed(1)), { ease: ease.io });
    }],
    [2.7, send, 1, 0], [2.92, send, 1, 1],
    [3.1, () => { take('wrench'); fixAt(0); }],
    [3.52, fixAt, 1],
    /* 3 还拧着对话，你又补了一句 */
    [3.85, say, 2], [4.35, answer, 2], [4.42, send, 2, 0], [4.64, send, 2, 1],
    [4.9, fixAt, 2], [5.28, fixAt, 3],
    /* 4 挨个点一遍，发不出，修好再点 */
    [5.45, say, 3], [5.95, answer, 3], [6.0, send, 3, 0],
    [6.2, () => { take('arrow'); point(0); }], [6.52, click, 0], [6.6, mark, 0, true],
    [6.72, point, 1], [6.92, click, 1],
    [7.0, () => {
      paid = false;
      btn[1].draw(btn[1].how);
      mark(1, false);
      c.tween(0.36, (_, q) => btn[1].set({ x: SPOT[1][0] + Math.sin(q * 30) * 8 * (1 - q) }), { ease: ease.lin, end: () => btn[1].set({ x: SPOT[1][0] }) });
    }],
    [7.3, () => { take('wrench'); fixAt(1, [24, 26]); }],
    [7.62, () => S.fx.burst(900, 252, { n: 8, r: 60, c: C.yellow, w: 7 })],
    [7.92, () => S.fx.burst(900, 252, { n: 8, r: 60, c: C.yellow, w: 7 })],
    [8.1, () => { take('arrow'); point(1); }], [8.28, click, 1],
    [8.34, () => { paid = true; btn[1].draw(btn[1].how); mark(1, true); }],
    [8.5, point, 2], [8.66, click, 2], [8.7, mark, 2, true],
    [8.82, point, 3], [8.98, click, 3], [9.02, mark, 3, true],
  ];
  /* 三张卡各管一段：头两句交代、中途补一句、测试到交付 */
  const MORE = 3.8, TEST = 5.4, TESTED = 9.25;
  const play = (from, to) => {
    for (const [t, act, ...what] of PLAY) if (t >= from && t < to) c.at(t - from, () => act(...what));
  };
  const inside = [title, draft, lines, ...rivals, ...btn, ...marks];
  const ending = [you.e, it.e, stamp.e, real, ...inside.map(p => p.e), ...files.map(p => p.e)];

  S.start((function* () {
    for (;;) {
      S.cue(0, MORE);
      Object.assign(at, TALK);
      place();
      paid = null;
      for (const p of [you, it, stamp, ...inside, ...files, ...chips]) p.hide();
      for (const p of rivals) p.set({ k: 1 });
      attr(veil, 'width', '0');
      for (const e of ending) attr(e, 'opacity', 1);
      take('pencil');
      ready(0.01);
      play(0, MORE);
      yield MORE - 0.05;
      S.fin = 0;
      yield S.rest(0.05);

      S.cue(1, TEST - MORE);
      play(MORE, TEST);
      yield TEST - MORE - 0.05;
      S.fin = 1;
      yield S.rest(0.05);

      S.cue(2, TESTED - TEST + 1.3);
      play(TEST, TESTED);
      yield TESTED - TEST;

      /* 收：盖章，对话框长高，做好的两样从 app 回到对话里 */
      name(titles[1]);
      take(null);
      swing = null;
      it.hide();
      reply(done);
      it.pop(0.18, 0.86);
      const from = { ...at };
      c.tween(0.28, k => {
        for (const n in at) at[n] = from[n] + (END[n] - from[n]) * k;
        place();
      }, { ease: ease.io });
      yield 0.24;
      stamp.set({ k: 1.8 }).show().to({ k: 1 }, 0.14, { e: ease.in2, end: () => S.fx.burst(MID, 364, { n: 14, r: 130, c: '#7fd6ab', w: 9 }) });
      claude.pose({ L: 114, R: 114, l: 8, q: -8 }, 0.24);
      claude.hop(26, 0.4);
      yield 0.2;
      files.forEach((p, i) => {
        p.set({ x: 980 + i * 60, y: 230, k: 0.5 });
        c.at(i * 0.14, () => p.show().arc({ x: card(i).x, y: END.y + FILES, k: 1 }, 0.42, -34, { e: ease.io, end: () => p.squash(0.86, 0.3) }));
      });
      yield 0.86;
      S.fin = 2;
      yield* S.hold();

      /* 再演一遍：app 清空，对话框退回原样 */
      for (const e of ending) fade(e, 1, 0, 0.16);
      const home = { ...at };
      c.tween(0.28, k => {
        for (const n in at) at[n] = home[n] + (TALK[n] - home[n]) * k;
        place();
      }, { ease: ease.io });
      ready(0.2);
      yield 0.3;
    }
  })());
  return S;
}
