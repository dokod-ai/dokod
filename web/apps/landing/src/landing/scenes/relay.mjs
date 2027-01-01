/* 「人在哪，环境就在哪」的手机版，电脑版在 computers.mjs。三条卖点一条一拍。
   1 它把一行行代码送进你 Mac 的编辑器，Mac 上的代码跟着变
   2 说一句「转到其他电脑继续跑」，装着代码的文件夹送到云电脑，从原来的进度接着写；接好了 Mac 才合上，文件还留在上面
   3 走到街上，打电话交代新的任务 */
import { phoneCall } from './phoneCall.mjs';
import {
  K,
  U,
  tx,
  win,
  goldKey,
  home,
  code,
  crop,
  frame,
  room,
  SKY,
  cloudlet,
  line,
  fill,
  g,
  T,
  rr,
  circ,
  vol,
  INK,
  badge,
  cloudIcon,
  macIcon,
} from './kit.mjs';
import { W as W_ } from '../i18n/index.ts';
import { fixed, textW, fitFs } from '../i18n/measure.ts';
import { Live, ease, tf } from './live.mjs';
const Y = 132,
  HH = 794,
  FY = 850,
  L = { x: 160, w: 560 },
  R = { x: 772, w: 560 },
  /* 屋里的东西放大多少：编辑器、墙上的卡片、椅子都按它 */
  Z = 1.3,
  WX = L.x + 92,
  WY = FY + 4,
  /* 椅子的位置，坐上去以后脚离地多高 */
  CX = R.x + 400,
  CY = FY - 34,
  /* 云电脑上的编辑器小一号，摆在椅子左边 */
  VX = R.x + 14,
  VK = 0.82;
/* 装着代码的文件夹：露出来的那页和编辑器一个颜色 */
const folder = () =>
  vol('M-112,-78Q-112,-92 -98,-92H-40Q-32,-92 -27,-85L-16,-70H98Q112,-70 112,-56V78H-112Z', { c: '#4fa3e8', sh: '#2f7fc4', w: K }) +
  fill(rr(-88, -58, 176, 100, 8), '#1a2250') +
  fill(rr(-72, -44, 58, 11, 5), '#8db4ff') +
  fill(rr(-4, -44, 62, 11, 5), '#7df0c0') +
  line(rr(-88, -58, 176, 100, 8), 6) +
  vol(rr(-112, -20, 224, 112, 14), { c: '#8fd0ff', sh: '#5fb0ee', hi: '#dcf1ff', l: [4, 5], s: [-4, -8], w: K }) +
  line('M-30,14L-54,36L-30,58M30,14L54,36L30,58M9,8L-9,64', 11, '#fff');
export function relay(host) {
  const S = new Live(host, crop(1400, 1167), { grain: 30, poster: 3.42 }),
    c = S.c;
  S.put(() => frame(1400, 1167, 3));
  S.put(
    () =>
      room(L.x, Y, L.w, HH, { title: W_.mac, icon: macIcon, fy: 200 }) +
      fill(rr(WX, WY - 280 * Z, 344 * Z, 280 * Z, 20), '#c6d0e2') +
      line(rr(WX, WY - 280 * Z, 344 * Z, 280 * Z, 20), 4, '#a3b1cc', 'stroke-dasharray="14 13"'),
  );
  S.put(() =>
    room(R.x, Y, R.w, HH, {
      title: W_.cloudPC,
      icon: cloudIcon,
      fy: 200,
      ...SKY(R.x, Y, 594),
      inner:
        cloudlet(R.x + 96, Y + 176, 1, 0.16) +
        cloudlet(R.x + 150, Y + 440, 1.5, 0.13) +
        cloudlet(R.x + 520, Y + 110, 0.9, 0.14),
    }),
  );
  S.put(
    () =>
      g(
        T(CX, FY - 20, 0, Z),
        '<ellipse cx="2" cy="6" rx="98" ry="9" fill="#174ad0" opacity=".22"/><ellipse cx="-124" cy="6" rx="40" ry="7" fill="#174ad0" opacity=".22"/>' +
          home(0, 0),
      ),
  );
  const lx = R.x + 270,
    ly = Y + 190,
    kx = lx + 100 * Z,
    ky = ly + 59 * Z;
  const ring = S.prop(() => fill(rr(-166, -75, 332, 150, 30), '#ffcf3f') + line(rr(-166, -75, 332, 150, 30), 6), { x: lx, y: ly, k: Z, off: true }, S.mid);
  const SF = fitFs(W_.signedIn, 30, 126),
    card = S.prop(
      () =>
        win(-150, -59, 300, 118, {
          r: 18,
          bar: 0,
          body: '#fff',
          rim: 0,
          drop: 10,
          title:
            badge('claude', -98, 0, 28) +
            tx(-58, -22, 35, INK, 'Claude Code') +
            fill(rr(-56, 0, fixed(W_.signedIn) ? 158 : textW(W_.signedIn, SF) + 70, 46, 23), '#1fa35f') +
            line('M-36,23l8,8l14,-15', 6, '#fff') +
            tx(-6, 23, fixed(W_.signedIn) ? 31 : SF, '#fff', W_.signedIn),
        }),
      { x: lx, y: ly, k: Z },
      S.mid,
    );
  const nail = S.prop(
    () => line('M0,-60v30q0,14 0,24', 9) + goldKey(0, 0, 0, 0.92),
    { x: kx, y: ky + 58 * Z, r: 0 },
    S.mid,
  );
  // 钥匙挂着轻轻晃，被提到时猛晃一下
  let sw = 0,
    sv = 0;
  S.hooks.push((d, t) => {
    sv += (-sw * 60 - sv * 2.4) * d;
    sw += sv * d;
    const r = sw + Math.sin(t * 1.7) * 3;
    tf(nail.e, `translate(${kx} ${ky + 4}) rotate(${r.toFixed(2)}) scale(${Z}) translate(0 54)`);
  });
  const say = S.box(160, 966, 1172);
  /* 你的 Mac 不用登录：墙上只多一块小牌，跟钥匙没有来往 */
  const free = S.prop(
    () => {
      const t = W_.dk.free,
        f = fitFs(t, 40, 330),
        w = (fixed(t) ? [...t].length * f * 1.02 : textW(t, f)) + 122;
      return win(-w / 2, -44, w, 88, {
        r: 20,
        bar: 0,
        body: '#fff',
        rim: 0,
        drop: 10,
        title: fill(circ(-w / 2 + 50, 0, 25), '#1fa35f') + line(`M${-w / 2 + 38},1l9,9l16,-18`, 7, '#fff') + tx(-w / 2 + 90, -1, f, INK, t),
      });
    },
    { off: true, x: L.x + L.w / 2, y: ly },
    S.mid,
  );
  /* 编辑器：行数和进度都是活的 */
  const pad = o => {
    const p = S.prop(null, o),
      st = { done: 3, slot: 3, pct: 42 };
    p.paint = q => {
      Object.assign(st, q);
      p.draw(() => code(344, 280, { ...st, pct: Math.round(st.pct) }));
    };
    p.fillTo = (v, d) => {
      const a0 = st.pct;
      c.tween(
        d,
        k => {
          const q = a0 + (v - a0) * k;
          if (Math.round(q) !== Math.round(st.pct)) p.paint({ pct: q, done: Math.max(st.done, Math.min(7, Math.floor(q / 13))) });
        },
        { ease: ease.lin },
      );
    };
    p.paint({});
    return p;
  };
  const ed = pad({ x: WX, y: WY, k: Z }),
    ev = pad({ x: VX, y: WY, k: VK, off: true });
  const HX = R.x + 168,
    GY = FY + 20,
    AK = 0.92,
    a = S.bot('claude', AK, HX, GY, { face: -1 });
  const brick = S.prop(
      () =>
        vol(rr(-107, -20, 214, 40, 11), {
          c: U.blue,
          sh: '#1c47bf',
          hi: U.hi,
          l: [4, 4],
          s: [-3, -7],
          w: K,
          inner: fill(rr(-89, -7, 64, 13, 6), '#fff') + fill(rr(-13, -7, 92, 13, 6), '#cfe0ff'),
        }),
      { off: true },
    ),
    file = S.prop(folder, { off: true });
  const done = S.prop(
    () => fill(circ(0, 0, 44), INK) + fill(circ(0, 0, 36), '#2fc47f') + line('M-16,1L-4,13L18,-12', 12, '#fff'),
    { off: true },
  );
  /* 出门了：你的 Mac 合上，屏幕从上往下黑掉。合着的笔记本旁边，那个文件夹还在 */
  const lid = S.prop(() => fill(rr(0, 0, L.w - 18, HH - 73, 10), '#1c2650'), { off: true, x: L.x + 9, y: Y + 64 }, S.over),
    nap = S.prop(
      () =>
        g(
          T(-92, 0),
          vol(rr(-150, -14, 300, 34, 12), { c: '#dfe4ee', sh: '#9aa7c0', hi: '#fff', l: [4, 4], s: [-4, -8], w: K }) +
            fill(rr(-26, -6, 52, 9, 4), '#9aa7c0') +
            tx(70, -70, 60, '#fff', 'z') +
            tx(114, -118, 44, '#fff', 'z'),
        ) + g(T(152, -48, 0, 0.72), folder()),
      { off: true, x: L.x + L.w / 2, y: Y + 450 },
      S.over,
    );
  /* 举过头顶的东西跟着它走 */
  let held = null;
  const over = h => a.y - (247 + h) * a.k * a.sy;
  S.hooks.push(() => held && held.set({ x: a.x, y: over(held === file ? 78 : 30) }));
  /* 一行代码：举起来，送进 Mac 编辑器里空着的那一行 */
  const lineY = i => WY + (-280 + 62 + i * 24 + 6) * Z;
  function* send(i, pct) {
    a.set('hold', 0.16, ease.back);
    held = brick;
    brick.set({ k: Z, r: 0 }).pop(0.3);
    S.fx.stars(a.x, over(30), 3, 110);
    yield 0.62;
    a.set('look', 0.1);
    a.squash(0.86, 0.3);
    yield 0.1;
    a.set('give', 0.12, ease.back);
    held = null;
    const x = WX + 158 * Z,
      y = lineY(i);
    brick.arc({ x, y, k: 0.86 * Z }, 0.52, 120, {
      e: ease.io,
      trail: '#8fb4ff',
      end: () => {
        brick.hide();
        ed.paint({ slot: i === 3 ? 4 : -1, done: i + 1 });
        ed.squash(0.93, 0.32);
        ed.fillTo(pct, 0.5);
        S.hit(x, y, { r: 130, stars: 4 });
      },
    });
    yield 0.9;
  }
  const call = phoneCall(S);
  S.start(
    (function* () {
      for (;;) {
        // —— 1 人在云电脑，手伸到你的 Mac ——
        S.cue(0, 7.04);
        S.hush();
        say.set('');
        ed.paint({ done: 3, slot: 3, pct: 42 });
        Object.assign(a, { x: HX, y: GY, k: AK, face: -1 });
        a.hold(null);
        a.set('rest');
        yield 0.4;
        S.says(a, W_.talk.edit, { side: -1, hold: 1.2, dx: 40 });
        yield 0.5;
        yield* send(3, 55);
        yield* send(4, 68);
        a.set('rest');
        a.face = 1;
        a.squash(0.9, 0.3);
        a.set('point', 0.16, ease.back);
        yield 0.2;
        ring.pop(0.3, 0.9);
        card.squash(0.9);
        sv += 150;
        yield 0.3;
        free.pop(0.34, 0.4);
        S.fx.burst(free.x, free.y, { n: 9, r: 170, c: '#7df0c0', w: 11 });
        S.says(a, W_.talk.signed, { side: -1, hold: 1.7, dx: 40 });
        yield 0.4;
        ed.squash(0.95, 0.3);
        ed.fillTo(80, 1.3);
        yield 1.1;
        ring.to({ k: Z * 0.9 }, 0.14, { e: ease.in2, end: () => ring.hide().set({ k: Z }) });
        a.face = -1;
        a.set('look', 0.2);
        S.fin = 0;
        yield S.rest(0.9);
        free.hide();
        // —— 2 文件夹送过去，那边接上了，这边才合上 ——
        S.cue(1, 6.5);
        yield* say.type(W_.go, 0.062);
        yield 0.16;
        m.click(() => say.send());
        yield 0.16;
        ed.squash(0.92, 0.3);
        file.set({ x: WX + 172 * Z, y: WY - 150 * Z, k: 0.9, r: 0 }).pop(0.32, 0.3);
        yield 0.2;
        a.set('hold', 0.2, ease.back);
        yield 0.3;
        file.arc({ x: a.x, y: over(78), k: 1 }, 0.66, 130, {
          e: ease.io,
          trail: '#ffffff',
          end: () => {
            held = file;
            a.squash(0.8);
            S.hit(a.x, over(60), { r: 150, stars: 4 });
          },
        });
        yield 1.05;
        a.jump(CX, CY, { h: 130, d: 0.46, k: 0.82, end: () => (a.squash(0.86), a.set('hold', 0.1)) });
        yield 0.62;
        held = null;
        ev.paint({ done: 6, slot: -1, pct: 80 });
        a.set('sit', 0.2, ease.back);
        file.arc({ x: VX + 172 * VK, y: WY - 130 * VK, k: 0.9 }, 0.3, 40, {
          e: ease.io,
          end: () => {
            file.hide();
            ev.show().pop(0.34, 0.4);
            S.hit(VX + 172 * VK, WY - 130 * VK, { r: 180, stars: 4 });
          },
        });
        yield 0.5;
        a.hold('pencil');
        S.says(a, W_.talk.resume, { side: -1, hold: 1.15, dx: 20 });
        ev.fillTo(100, 2);
        yield 0.8;
        lid.set({ sy: 0.01 }).show().to({ sy: 1 }, 0.36, { e: ease.in2 });
        yield 0.36;
        nap.pop(0.32, 0.6);
        yield 0.9;
        ev.paint({ pct: 100, done: 7 });
        a.hold(null);
        a.set('cheer', 0.14, ease.back);
        done.set({ x: VX + 172 * VK, y: WY - 140 * VK, k: 1.3 }).pop(0.4, 2);
        S.hit(done.x, done.y, { r: 150, stars: 6, c: '#7df0c0' });
        c.hold = 0.03;
        S.fin = 1;
        yield S.rest(0.9);
        a.set('sit', 0.2);
        yield* call();
        // 收：云电脑收拾干净，Mac 掀开，又是一份新的
        done.to({ k: 0.01 }, 0.16, { e: ease.in2, end: () => done.hide() });
        ev.to({ k: 0.02 }, 0.2, { e: ease.in2, end: () => ev.hide().set({ k: VK }) });
        nap.hide();
        ed.paint({ done: 3, slot: 3, pct: 42 });
        lid.to({ sy: 0.01 }, 0.3, { e: ease.out2, end: () => lid.hide() });
        yield 0.2;
        a.set('look', 0.1);
        a.jump(HX, GY, { h: 120, d: 0.4, k: AK });
        yield 0.6;
      }
    })(),
  );
  const m = S.mouse(1268, 1024, 0.86);
  return S;
}
