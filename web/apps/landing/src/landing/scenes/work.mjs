/* 「一个窗口，所有 Agent 同时开工」：三句话
   1 说一声：“一边修登录 bug，一边出新首页设计稿”拆成四格。上面两格同时开工；首页画好了交给下面实测，bug 修好了交给下面审查，四格都打勾再一起交给 dokod
   2 简单活：“把按钮改成蓝色”，先来一个 Agent，再给它挂上快速模型，一眨眼按钮就蓝了
   3 复杂改动：“加个深色模式”，写的交给审的，审出错退回去改，改好了真点一遍，带着图来找你点勾 */
import { K, K3, U, INK, phone, tx, lights, win, key, crop, frame, room, cloudIcon, T, line, fill, g, rr, circ, vol } from './kit.mjs';
import { strip, COD } from './pieces.mjs';
import { homepage, sizeOf } from './homepage.mjs';
import { W as W_ } from '../i18n/index.ts';
import { fixed, textW, fitFs } from '../i18n/measure.ts';
import { Live, Prop, ease, el, html, tf, show } from './live.mjs';
import { scoped } from '../art/lib.mjs';
import { badge } from '../art/kit.mjs';
/* 两行两列。交接是直着往下的：画首页的下面是实测，修 bug 的下面是审查 */
const SLOT = [0, 1, 3, 2];
const PW = 573,
  HH = 384,
  ST = 54,
  X = i => 160 + (SLOT[i] % 2) * (PW + 26),
  Y = i => 132 + (SLOT[i] >> 1) * (HH + 26),
  FY = HH - ST - 20,
  GY = 874,
  /* 每格里那件活儿摆在哪 */
  JX = 252;
const pillW = t => (fixed(t) ? [...t].length * 38 + 52 : textW(t, 37) + 52);
const code = (n, { bad = false, w = 280, h = 214 } = {}) =>
  win(0, 0, w, h, {
    r: 14,
    bar: 38,
    barC: '#4a5788',
    body: '#1a2250',
    drop: 0,
    rim: 0,
    title: lights(24, 20, 8, 24),
    inner:
      (bad ? fill(rr(0, 109, w, 30, 0), '#a8323a') : '') +
      [
        [0, 70, 60],
        [24, 60, 90],
        [48, 118, 0],
        [48, 74, 50],
        [24, 130, 0],
      ]
        .slice(0, n)
        .map(
          ([d, a, b], i) =>
            fill(rr(26 + d, 57 + i * 30, a, 15, 6), COD[i % 5]) +
            (b ? fill(rr(26 + d + a + 12, 57 + i * 30, b, 15, 6), COD[(i + 2) % 5]) : ''),
        )
        .join(''),
  });
const DIFF = [
  ['#ffd9d6', '#ee5f50', 130],
  ['#d5f6e4', '#1fa35f', 170],
  ['#d5f6e4', '#1fa35f', 104],
  ['#fff', '#aeb9cf', 146],
  ['#d5f6e4', '#1fa35f', 156],
];
const diff = n =>
  win(0, 0, 280, 214, {
    r: 14,
    bar: 38,
    barC: '#c9d3e6',
    body: '#fff',
    drop: 0,
    rim: 0,
    title: lights(24, 20, 8, 24),
    inner: DIFF.map(([a, b, w], i) =>
      i < n
        ? fill(rr(0, 46 + i * 33, 280, 31, 0), a) +
          fill(rr(52, 55 + i * 33, w, 13, 6), b) +
          (a === '#fff' ? '' : line(b === '#1fa35f' ? `M18,${61.5 + i * 33}h18m-9,-9v18` : `M18,${61.5 + i * 33}h18`, 5, b))
        : (i === n ? fill(rr(0, 46 + i * 33, 280, 31, 0), '#e6eefe') : '') + fill(rr(52, 55 + i * 33, w, 13, 6), '#c9d2e2'),
    ).join(''),
  });
/* 选模型：两行，一行快又省，一行强又贵 */
const MW = 480;
const picker = sel =>
  win(-MW / 2, -100, MW, 200, {
    r: 24,
    bar: 0,
    rim: 0,
    drop: 0,
    body: '#fff',
    inner: [0, 1]
      .map(i => {
        const y = -100 + 12 + i * 90,
          on = sel === i,
          name = [W_.fast, W_.strong][i];
        return (
          (on ? fill(rr(-MW / 2 + 12, y, MW - 24, 86, 16), i ? '#e4e9f2' : '#fff0c0') : '') +
          (i
            ? fill('M0,-24L7,-8L24,-6L11,5L15,22L0,13L-15,22L-11,5L-24,-6L-7,-8Z', '#aeb9cf', `transform="translate(${-MW / 2 + 54} ${y + 43})"`)
            : fill('M8,-30L-20,6H-3L-9,30L20,-7H3Z', '#f2a91c', `transform="translate(${-MW / 2 + 54} ${y + 43})"`)) +
          tx(-MW / 2 + 92, y + 44, fitFs(name, 38, 240), on ? INK : '#8d98ad', name) +
          [...Array(i ? 3 : 1)]
            .map((_, n) => {
              const cx = MW / 2 - 46 - n * 34;
              return fill(circ(cx, y + 43, 17), on ? INK : '#aeb9cf') + fill(circ(cx, y + 43, 12.5), on ? '#ffcf3f' : '#e4e9f2');
            })
            .join('')
        );
      })
      .join(''),
  });
/* 挂在 Agent 头顶的任务卡：官方标志 + 名字 + 正在干什么。蓝＝在干，灰＝等着，红＝有问题，绿＝好了 */
const TC = { wait: ['#66728f', '#8b98b4'], work: [U.blue, U.hi], bad: ['#d9483c', '#ff9a90'], ok: ['#1fa35f', '#6fe0a4'] },
  CW = 322,
  CH = 124;
const task = (n, bd, s, st) =>
  win(-CW / 2, -CH / 2, CW, CH, {
    r: 18,
    bar: 0,
    rim: 0,
    drop: 10,
    body: '#fff',
    inner:
      fill(rr(-CW / 2, 8, CW, CH / 2, 0), TC[st][0]) + fill(rr(-CW / 2, 8, CW, 9, 0), TC[st][1]) + line(`M${-CW / 2},8H${CW / 2}`, 6),
    title:
      badge(bd, -CW / 2 + 42, -28, bd === 'grok' ? 17 : 21, 4) +
      tx(-CW / 2 + 78, -26, fitFs(n, 36, CW - 100), INK, n) +
      tx(-CW / 2 + 22, 37, fitFs(s, 32, CW - 112), '#fff', s) +
      (st === 'ok'
        ? line(`M${CW / 2 - 52},37l10,10l18,-20`, 7, '#fff')
        : st === 'bad'
          ? line(`M${CW / 2 - 48},27l20,20M${CW / 2 - 28},27l-20,20`, 7, '#fff')
          : st === 'work'
            ? [0, 1, 2].map(i => fill(circ(CW / 2 - 60 + i * 17, 37, 5), '#fff')).join('')
            : ''),
  });
/* 模型标签：先从选模型的框里飞出来，再挂到 Agent 身上，两处是同一张 */
const model = () => {
  const n = W_.fast,
    f = fitFs(n, 36, 170),
    w = (fixed(n) ? [...n].length * f * 1.02 : textW(n, f)) + 74;
  return (
    vol(rr(-w / 2, -29, w, 58, 16), { c: '#ffcf3f', sh: '#e0a21f', hi: '#fff2bd', l: [3, 4], s: [-2, -6], w: K }) +
    fill('M7,-24L-16,5H-2L-7,24L16,-6H2Z', INK, `transform="translate(${-w / 2 + 34} 0)"`) +
    tx(-w / 2 + 56, -1, f, INK, n)
  );
};
/* 空着的位置：要接手的东西还没来 */
const empty = () => fill(rr(0, 0, 280, 214, 14), '#fff', 'opacity=".55"') + line(rr(0, 0, 280, 214, 14), 6, '#8d9ab4', 'stroke-dasharray="16 15"');
export function work(host) {
  const desk = !phone.on,
    DY = desk ? 122 : 0;
  const S = new Live(host, crop(1400, 1167 + DY), { grain: 30, poster: 7.1 }),
    c = S.c;
  S.put(() => frame(1400, 1167 + DY, 1));
  const dk = desk ? S.voice(160, 1010, 1172) : () => {};
  const say = S.box(160, 966 + DY, 1172);
  const lay = el(null);
  S.root.insertBefore(lay, S.lay);
  /* ---- 四格 ---- */
  const P = [
    ['Grok Build', 'grok', 'pencil'],
    ['Claude Code', 'claude', 'laptop'],
    ['Codex', 'codex', 'lens'],
    ['Antigravity', 'anti', 'list'],
  ];
  const cells = P.map(([n, bd], i) => {
    /* 原点在底边正中，砸下来才有分量 */
    const p = new Prop(S, lay, null, { x: X(i) + PW / 2, y: Y(i) + HH, off: true }),
      o = T(-PW / 2, -HH);
    const b = el(p.i);
    tf(b, o);
    b.innerHTML = scoped(S.id(), () => room(0, 0, PW, HH, { title: n, bd, fy: ST + 62, fs: phone.on ? 43 : 36 }));
    p.in = S.shade(el(p.i), -6, -6, PW + 40, HH + 20);
    tf(p.in, o);
    p.ft = el(p.i);
    tf(p.ft, o);
    p.org = () => [p.x - PW / 2, p.y - HH];
    p.go = k => {
      const q = k >= 1 ? 1 : Math.floor(k * 100) / 100;
      if (q === p.k0) return;
      p.k0 = q;
      html(p.ft, scoped(p.id + 'f', () => strip(10, HH - ST - 6, PW - 20, ST - 4, W_.jobs[i], Math.max(0.001, q))));
    };
    /* 没活的时候：绿灯亮着 */
    p.wait = () => {
      p.k0 = -1;
      html(
        p.ft,
        scoped(p.id + 'f', () => {
          const x = 10,
            y = HH - ST - 6,
            h = ST - 4,
            t = W_.dk.ready4;
          return (
            fill(rr(x, y, PW - 20, h, 0), '#141a40') +
            line(`M${x},${y}H${x + PW - 20}`, K3) +
            fill(circ(x + 34, y + h / 2 + 2, 10), '#2fc47f') +
            tx(x + 58, y + h / 2 + 2, fitFs(t, phone.on ? 42 : 34, PW - 120), '#fff', t)
          );
        }),
      );
    };
    /* 派到了但还不能动手：左边是要干的活，右边写在等什么 */
    p.queue = t => {
      p.k0 = -1;
      html(
        p.ft,
        scoped(p.id + 'f', () => {
          const x = 10,
            y = HH - ST - 6,
            h = ST - 4,
            m = y + h / 2 + 2,
            a = W_.jobs[i],
            f = fitFs(a, phone.on ? 40 : 34, 262),
            /* 右边能用的地方：整条减去左边的活儿 */
            e = fitFs(t, phone.on ? 38 : 32, PW - 96 - (fixed(a) ? [...a].length * f * 1.02 : textW(a, f)));
          return (
            fill(rr(x, y, PW - 20, h, 0), '#66728f') +
            fill(rr(x, y, PW - 20, 10, 0), '#8b98b4') +
            line(`M${x},${y}H${x + PW - 20}`, K3) +
            tx(x + 22, m, f, '#fff', a) +
            tx(PW - 28, m, e, '#ffe27a', t, 'end')
          );
        }),
      );
    };
    p.wait();
    return p;
  });
  const job = cells.map(p => new Prop(S, p.in, null, { x: JX, y: 88 })),
    /* 一格在画新首页，一格在真浏览器里用它 */
    draft = homepage(job[0], 280, { corner: true }),
    trial = homepage(job[3], 280, { corner: true, use: true });
  const hole = cells.map(p => new Prop(S, p.in, empty, { x: JX, y: 88, off: true }));
  const crew = P.map(([, bd, tool], i) => {
    const a = S.bot(bd, 0.7, 130, FY + 6, { tool, to: cells[i].in });
    a.org = cells[i].org;
    return a;
  });
  /* 待命时站在格子中间，手里先空着 */
  const MID = PW / 2 - 12;
  const standby = () => {
    crew.forEach((a, i) => {
      Object.assign(a, { x: MID, y: FY + 6, k: 0.84, off: false });
      a.hold(null);
      a.set('rest', 0.001);
      job[i].hide();
      hole[i].hide();
      cells[i].show().set({ k: 1, r: 0 }).wait();
    });
  };
  /* 你一开口，四个同时看过来 */
  const listen = () => crew.forEach((a, i) => c.at(i * 0.05, () => (a.set('look', 0.16), a.jump(a.x, a.y, { h: 24, d: 0.26 }))));
  /* 接到活：让到左边，拿上家伙。画首页、修 bug 马上开工；实测、审查先等着 */
  const take = i => {
    const a = crew[i];
    a.jump(130, a.y, { h: 30, d: 0.24, k: 0.7 });
    a.hold(P[i][2]);
    cells[i].squash(0.965, 0.32);
    if (i < 2) return begin(i);
    a.set('wait');
    cells[i].queue(W_.dk.need[i - 2]);
    hole[i].pop(0.3, 0.6);
  };
  const begin = i => {
    hole[i].hide();
    draw[i](0);
    cells[i].go(0);
    job[i].pop(0.32, 0.4);
    crew[i].set('work');
    c.at(0.12, () => {
      run = run || [];
      run[i] = { t0: c.t, n: 0 };
    });
  };
  /* 做好的东西往下递：自己那份留着，下面那格接住才开工 */
  const pass = (i, j) => {
    const at = q => [cells[q].org()[0] + JX + 140, cells[q].org()[1] + 88 + 107],
      [x, y] = at(i),
      [u, v] = at(j),
      f = mail[i];
    crew[i].set('give', 0.14, ease.back);
    if (i === 1) S.says(crew[1], W_.talk.wrote, { hold: 1.3, fs: 34, dx: 10 });
    f.set({ x, y, k: 1, r: 0 }).show();
    f.to({ k: 0.8 }, 0.16, {
      end: () =>
        f.arc({ x: u, y: v, k: 1 }, 0.5, 30, {
          e: ease.io,
          trail: '#7df0c0',
          end: () => {
            f.hide();
            S.hit(u, v, { r: 150, n: 10, stars: 3 });
            cells[j].squash(0.965, 0.32);
            begin(j);
          },
        }),
    });
    c.at(0.9, () => crew[i].set('rest'));
  };
  /* 每格的活：k 从 0 到 1 */
  const draw = [
    k => draft.stage(k < 0.2 ? 0 : k < 0.5 ? 1 : k < 0.78 ? 2 : 3),
    k => job[1].draw(() => code(Math.min(5, Math.floor(k * 5.8)))),
    k => job[2].draw(() => diff(Math.min(5, Math.floor(k * 5.8)))),
    k => trial.use(k),
  ];
  const steps = [
    k => (k < 0.2 ? 0 : k < 0.5 ? 1 : k < 0.78 ? 2 : 3),
    k => Math.min(5, Math.floor(k * 5.8)),
    k => Math.min(5, Math.floor(k * 5.8)),
    () => 0,
  ];
  /* 四件活各干多久 */
  const LAST = [2, 2.6, 1.9, 2.1];
  let run = null;
  S.hooks.push((d, t) => {
    if (!run) return;
    run.forEach((q, i) => {
      if (!q || q.done) return;
      const k = Math.min(1, Math.max(0, (t - q.t0) / LAST[i])),
        n = steps[i](k),
        p = cells[i];
      p.go(Math.min(0.99, k));
      draw[i](k);
      if (n !== q.n) {
        q.n = n;
        if (n) {
          const [ox, oy] = p.org();
          if (i === 0) {
            job[0].squash(0.94, 0.26);
            S.hit(ox + JX + 130, oy + 190, { r: 130, n: 9, stars: 2 });
          } else S.fx.burst(ox + JX + 236, oy + 122 + n * 31, { n: 6, r: 50, c: i === 1 ? '#8db4ff' : '#7df0c0', w: 9 });
        }
      }
      if (k >= 1) {
        q.done = true;
        p.go(1);
        crew[i].cheer(36);
        if (i < 2) c.at(0.3, () => pass(i, 3 - i));
        S.fx.burst(p.x + PW / 2 - 60, p.y - ST / 2 - 8, { n: 9, r: 80, c: '#7df0c0', w: 11 });
        S.fx.stars(p.x, p.y - HH * 0.6, 4, 210);
      }
    });
  });
  /* ---- 大画面：后两句用 ---- */
  const big = new Prop(
    S,
    lay,
    () =>
      g(
        T(-746, -926),
        room(160, 132, 1172, 794, {
          title: W_.cloudPC,
          icon: cloudIcon,
          fy: 200,
          wall: '#d3dcf5',
          ground: '#b9c5ea',
          seam: '#a3b1de',
          edge: '#8496cf',
          inner: fill('M580,192H960L720,926H340Z', '#fff', 'opacity=".3"'),
        }),
      ),
    { x: 746, y: 926, off: true },
  );
  const G = [],
    P_ = f => {
      const p = S.prop(f, { off: true });
      G.push(p);
      return p;
    };
  /* 两份往下递的东西：画好的首页、修好的代码；四个小勾最后飞到 dokod 那里 */
  const mail = [P_(null), P_(() => g(T(-140, -107), code(5)))];
  homepage(mail[0], 280);
  const mini = P.map(() => P_(() => fill(circ(0, 0, 27), INK) + fill(circ(0, 0, 20), '#2fc47f') + line('M-9,0L-3,7L10,-7', 7, '#fff')));
  const men = P.map(([, bd, tool]) => S.bot(bd, 0.9, 0, GY, { tool }));
  const badge_ = men[0].wear();
  badge_.innerHTML = scoped(S.id(), () => g(T(0, 8, -3, 0.94), model()));
  show(badge_, false);
  const rest = a => a.set('rest');
  const top = a => GY - a.tall * a.k;
  const put = (a, x, k, face = 1) => {
    Object.assign(a, { x, y: GY, k, face, off: false });
    show(a.g, true);
    a.set('rest', 0.001);
  };
  const [bw, bh] = sizeOf(520),
    screen = P_(null),
    pick = P_(null),
    chip = P_(model),
    ask = P_(() => {
      const w = pillW(W_.say2);
      return (
        vol(rr(-w / 2, -30, w, 60, 30), { c: U.blue, sh: '#1c47bf', hi: U.hi, l: [3, 4], s: [-2, -6], w: K }) +
        tx(0, -1, 37, '#fff', W_.say2, 'middle')
      );
    }),
    C = { w: 280, h: 214 },
    card = P_(null),
    tryIt = P_(null),
    shot = P_(null),
    tick = P_(() => fill(circ(0, 0, 40), INK) + fill(circ(0, 0, 32), '#2fc47f') + line('M-14,1L-4,11L16,-11', 10, '#fff')),
    cross = P_(() => fill(circ(0, 0, 40), INK) + fill(circ(0, 0, 32), '#ee5f50') + line('M-12,-12L12,12M12,-12L-12,12', 10, '#fff')),
    ok = [0, 8].map(d =>
      P_(() =>
        key(-120, -46, 240, 92, {
          c: '#2fc47f',
          hi: '#a5f3cd',
          sh: '#1b8f58',
          down: d,
          inner: line('M-30,-2l19,19l37,-42', 14, '#fff'),
        }),
      ),
    );
  /* 每个 Agent 一张卡，换状态时轻轻弹一下 */
  const tag = P.map(([n, bd]) => {
    const p = P_(null);
    p.say = (s, st) => {
      if (!desk) return;
      p.draw(() => task(n, bd, s, st));
      p.vis ? p.squash(0.9, 0.3) : p.pop(0.3, 0.3);
    };
    return p;
  });
  /* 后两句用的三张首页：改按钮颜色的、试深色的、截下来给你看的 */
  const site = homepage(screen, bw),
    both = homepage(tryIt, 290, { blue: true, sw: true });
  homepage(shot, 394, { blue: true, sw: true, night: true });
  const sheet = o => card.draw(() => g(T(-C.w / 2, -C.h / 2), code(5, { ...C, ...o })));
  const m = S.mouse(1268, 1024 + DY, 0.86);
  const clear = () => {
    run = null;
    S.hush();
    crew.forEach(a => (a.off = true));
    cells.forEach(p => p.hide());
    G.forEach(p => p.hide().set({ k: 1, r: 0, sx: 1, sy: 1 }));
    men.forEach(a => {
      a.off = true;
      show(a.g, false);
    });
    show(badge_, false);
  };
  const chips = W_.jobs.map(t => {
    const w = pillW(t);
    return P_(
      () =>
        vol(rr(-w / 2, -29, w, 58, 29), { c: U.blue, sh: '#1c47bf', hi: U.hi, l: [3, 4], s: [-2, -6], w: K }) +
        tx(0, -1, 37, '#fff', t, 'middle'),
    );
  });
  const CK = Math.min(1, 1000 / W_.jobs.reduce((n, t) => n + pillW(t) + 18, 0));
  S.start(
    (function* () {
      for (;;) {
        // —— 1 说一声：拆成四格，两格先开工，做好了往下交 ——
        S.cue(0, 10);
        clear();
        big.hide();
        draw.forEach(f => f(0));
        standby();
        say.set('');
        dk(W_.dk.hi);
        m.set({ x: 1268, y: 1024 + DY });
        yield 1.3;
        listen();
        yield 0.3;
        yield* say.type(W_.say, 0.035);
        yield 0.2;
        m.click(() => say.send());
        yield 0.12;
        dk(W_.dk.split);
        if (desk) {
          S.only = [W_.talk.wrote, W_.talk.bug, W_.talk.fix];
          yield 0.5;
        }
        let cx = 190;
        W_.jobs.forEach((t, i) => {
          const ch = chips[i],
            p = cells[i],
            w = pillW(t) * CK;
          /* 每件活都从 dokod 那里派出去 */
          if (desk) c.at(0.3 + i * 0.16, () => ch.set({ x: 204, y: 1000, k: 0.5 }).show());
          else ch.set({ x: cx + w / 2, y: 1022, k: CK }).pop(0.22, 0.3);
          cx += w + 18 * CK;
          c.at(0.34 + i * 0.16, () =>
            ch.arc({ x: p.x, y: p.y - 40, k: 1.1 }, 0.3, 90, {
              e: ease.io,
              trail: '#8fb4ff',
              end: () => {
                ch.hide();
                take(i);
                c.at(0.2, () => S.says(crew[i], W_.talk.four[i], { hold: 1.5, fs: 36, dx: 10 }));
              },
            }),
          );
        });
        while (!cells.every((_, i) => run?.[i]?.done)) yield 0.05;
        yield 0.25;
        /* 四格都好了，一起交到 dokod 手里 */
        if (desk) {
          mini.forEach((q, i) => {
            q.set({ x: cells[i].x + PW / 2 - 54, y: cells[i].y - ST / 2 - 4, k: 1 }).pop(0.2, 0.4);
            q.arc({ x: 204, y: 1010, k: 0.7 }, 0.4 + i * 0.07, 60, { e: ease.io, trail: '#7df0c0', end: () => q.hide() });
          });
          yield 0.62;
          S.hit(204, 1010, { r: 100, n: 10, c: '#7df0c0' });
        }
        dk(W_.dk.all);
        yield desk ? 0.5 : 0.3;
        S.fin = 0;
        yield S.rest(1.4);
        // —— 2 简单活：挑快的那个 ——
        S.cue(1, 8.4);
        yield* say.type(W_.say2, 0.07);
        yield 0.2;
        m.click(() => say.send());
        yield 0.1;
        clear();
        big.show().set({ k: 1 }).squash(0.95, 0.3);
        dk(W_.dk.small);
        const b = men[0];
        site.blue(0);
        screen.set({ x: 180 + bw / 2 + 20, y: 214 + bh / 2 }).show();
        // 先来一个 Agent，活儿派到它手里
        put(b, 1080, 0.98, -1);
        b.hold(null);
        b.squash(0.6, 0.4);
        S.fx.puff(b.x, GY - 6, 6, 1);
        c.at(0.1, () => tag[0].set({ x: 1080, y: 512, k: 1 }).say(W_.dk.fit, 'wait'));
        ask.set({ x: desk ? 204 : 620, y: 1010, k: 0.4 }).pop(0.2, 0.3);
        ask.arc({ x: b.x - 60, y: GY - 150, k: 0.7 }, 0.4, 120, {
          e: ease.io,
          trail: '#8fb4ff',
          end: () => {
            ask.hide();
            b.set('look');
            b.jump(b.x, GY, { h: 26, d: 0.26 });
          },
        });
        yield 0.75;
        // 再给它挑模型：看一眼最强的，落到快的上
        pick.draw(() => picker(1));
        pick.set({ x: 1080, y: 318 }).pop(0.3, 0.3);
        yield 0.7;
        pick.draw(() => picker(0));
        pick.squash(0.92, 0.3);
        S.hit(868, 273, { r: 90, n: 9, c: '#ffe27a', stars: 2 });
        yield 0.6;
        // 快速模型挂到它身上，选模型的框收走
        chip.set({ x: 1010, y: 273, k: 0.9, r: 0 }).pop(0.2, 0.6);
        pick.to({ k: 0.01 }, 0.2, { delay: 0.14, e: ease.in2, end: () => pick.hide().set({ k: 1 }) });
        chip.arc({ x: b.x, y: GY - 44 * b.k, k: 0.94 * b.k, r: 3 }, 0.42, 40, {
          e: ease.io,
          trail: '#ffe27a',
          end: () => {
            chip.hide();
            show(badge_, true);
            b.squash(0.84);
            S.hit(b.x, GY - 56, { r: 150, n: 10, c: '#ffe27a', stars: 3 });
          },
        });
        yield 0.8;
        tag[0].say(W_.dk.s4[0], 'work');
        b.hold('pencil');
        b.set('work');
        S.says(b, W_.talk.me, { side: -1, hold: 1.2 });
        yield 0.55;
        /* 蓝色从左往右推过按钮 */
        const [ax, ay] = [screen.x + site.cta[0], screen.y + site.cta[1]];
        c.tween(0.48, k => site.blue(k), { ease: ease.lin });
        for (let i = 0; i < 4; i++) {
          S.fx.burst(ax + site.ctaW * (i / 3 - 0.5), ay, { n: 7, r: 90, c: '#8fb4ff', w: 11 });
          yield 0.12;
        }
        site.press();
        screen.squash(0.95, 0.3);
        tick.set({ x: screen.x + bw / 2 - 10, y: screen.y - bh / 2 + 10, k: 1.3 }).pop(0.34, 2.2);
        S.hit(tick.x, tick.y, { r: 150, n: 12, c: '#7df0c0', stars: 5 });
        b.cheer(44);
        tag[0].say(W_.dk.s4[1], 'ok');
        yield 0.3;
        S.says(b, W_.talk.done, { side: -1, hold: 0 });
        dk(W_.dk.blue);
        if (desk) yield 0.5;
        S.fin = 1;
        yield S.rest(2.6);
        // —— 3 复杂改动：写、审、退回去改、真玩一遍、带图来找你 ——
        S.cue(2, 13);
        yield* say.type(W_.say3, 0.07);
        yield 0.2;
        m.click(() => say.send());
        yield 0.1;
        clear();
        dk(W_.dk.big);
        const [w1, w2, w3] = [men[1], men[2], men[3]],
          CY = GY - 92;
        put(w1, 314, 0.86, 1);
        put(w2, 690, 0.86, 1);
        put(w3, 1178, 0.86, -1);
        [340, 746, 1152].forEach((x, i) => tag[i + 1].set({ x, y: 274, k: 1 }));
        tag[1].say(W_.dk.s1[0], 'work');
        c.at(0.12, () => tag[2].say(W_.dk.wait, 'wait'));
        c.at(0.24, () => tag[3].say(W_.dk.wait, 'wait'));
        yield 0.3;
        sheet({});
        card.set({ x: w1.x + 196, y: CY, k: 0.8 }).pop(0.3, 0.3);
        w1.set('work');
        yield 0.9;
        rest(w1);
        S.says(w1, W_.talk.wrote, { hold: 1.2 });
        tag[1].say(W_.dk.s1[1], 'ok');
        yield 1;
        const hand = (a, x) =>
          card.arc({ x, y: CY, k: 0.8, r: 0 }, 0.36, 210, {
            e: ease.io,
            trail: '#8fb4ff',
            end: () => {
              card.squash(0.84);
              S.hit(x, CY, { r: 130, n: 9 });
              a.set('work');
            },
          });
        hand(w2, w2.x + 196);
        c.at(0.36, () => tag[2].say(W_.dk.s2[0], 'work'));
        yield 1.1;
        sheet({ bad: true });
        cross.set({ x: card.x + 104, y: CY - 78 }).pop(0.3, 2.2);
        S.hit(cross.x, cross.y, { r: 110, n: 9, c: '#ff9f8c' });
        rest(w2);
        S.says(w2, W_.talk.bug, { hold: 1.4 });
        tag[2].say(W_.dk.s2[1], 'bad');
        c.at(0.3, () => S.fx.sweat(w1.x + 40, top(w1) + 30, 1));
        yield 1.4;
        cross.hide();
        hand(w1, w1.x + 196);
        c.at(0.36, () => tag[1].say(W_.dk.s1[2], 'work'));
        yield 0.95;
        sheet({});
        card.squash(0.9);
        S.fx.burst(card.x, CY, { n: 8, r: 120, c: '#7df0c0', w: 10 });
        rest(w1);
        S.says(w1, W_.talk.fix, { hold: 0.9 });
        tag[1].say(W_.dk.s1[3], 'ok');
        yield 0.75;
        hand(w2, w2.x + 196);
        c.at(0.36, () => tag[2].say(W_.dk.s2[0], 'work'));
        yield 0.75;
        tick.set({ x: card.x + 104, y: CY - 78, k: 1 }).pop(0.3, 2.2);
        S.hit(tick.x, tick.y, { r: 120, n: 9, c: '#7df0c0' });
        w2.cheer(40);
        tag[2].say(W_.dk.s2[2], 'ok');
        yield 0.6;
        tick.hide();
        rest(w2);
        rest(w1);
        card.arc({ x: w3.x - 238, y: CY, k: 0.7, r: 0 }, 0.36, 210, {
          e: ease.io,
          trail: '#7df0c0',
          end: () => {
            card.hide();
            both.dark(false, 0);
            both.mouse(430, 290);
            tryIt.set({ x: w3.x - 238, y: CY - 10, k: 1 }).show();
            /* 切到深色、切回来、再切过去 */
            c.at(0.15, () => both.flip(true));
            c.at(1, () => both.flip(false));
            c.at(1.48, () => both.flip(true, 0));
            tryIt.squash(0.84);
            w3.set('work');
            S.says(w3, W_.talk.test, { side: -1, hold: 1.5 });
            tag[3].say(W_.dk.s3[0], 'work');
          },
        });
        yield 2.4;
        // 咔嚓一张，举到你面前
        S.fx.flash(tryIt.x, tryIt.y, 120, '#fff');
        yield 0.1;
        tryIt.hide();
        shot.set({ x: tryIt.x, y: tryIt.y, k: 0.62, r: 0 }).show();
        shot.arc({ x: 480, y: 360, k: 1 }, 0.42, 60, {
          e: ease.io,
          trail: '#ffffff',
          end: () => {
            shot.squash(0.88);
            S.hit(480, 360, { r: 300, n: 14, stars: 6 });
          },
        });
        rest(w3);
        tag[3].say(W_.dk.s3[1], 'ok');
        for (const q of [tag[1], tag[2]]) q.to({ k: 0.01 }, 0.16, { delay: 0.12, e: ease.in2, end: () => q.hide().set({ k: 1 }) });
        yield 0.55;
        ok[0].set({ x: desk ? 940 : 1000, y: desk ? 412 : 372 }).pop(0.3, 0.3);
        dk(W_.dk.ready);
        S.says(w3, W_.talk.ready, { side: -1, hold: 0 });
        yield 0.9;
        m.to({ x: desk ? 980 : 1040, y: desk ? 424 : 384 }, 0.45, { e: ease.io });
        yield 0.55;
        m.click(() => {
          ok[0].hide();
          ok[1].set({ x: desk ? 940 : 1000, y: desk ? 412 : 372 }).show();
          S.hit(desk ? 940 : 1000, desk ? 412 : 372, { r: 230, n: 14, c: '#7df0c0' });
          for (const q of [-260, 0, 260]) S.fx.stars(746 + q, 480, 5, 240);
          c.hold = 0.04;
          [w1, w2, w3].forEach((a, i) => c.at(i * 0.08, () => a.cheer(70)));
          c.at(0.2, () => {
            ok[1].hide();
            ok[0].show();
          });
        });
        yield S.rest(0.6);
        S.fin = 2;
        yield* S.hold();
        m.to({ x: 1268, y: 1024 + DY }, 0.3, { e: ease.io });
        yield 0.2;
      }
    })(),
  );
  return S;
}
