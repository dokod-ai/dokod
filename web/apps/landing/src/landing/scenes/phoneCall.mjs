/* 「人在哪，环境就在哪」第三拍：一只手机，两句话。先看手机，再看你说的，最后停在 dokod 的答复上。
   同一时间只有一处在动；画面里只有手机是蓝的、描粗边。 */
import { attr, ease, el, tf, T, line, fill, g, rr, circ, INK, C, word } from './stage.mjs';
import { blackCat, catHead } from '../art/cats.mjs';
import { W } from '../i18n/index.ts';

const HANG_UP =
  'M0,-2.6C-1.6,-2.6 -3.15,-2.35 -4.6,-1.88V1.22C-4.6,1.61 -4.83,1.96 -5.16,2.12C-6.14,2.61 -7.03,3.24 -7.82,3.97C-8,4.15 -8.25,4.25 -8.52,4.25C-8.8,4.25 -9.05,4.14 -9.23,3.96L-11.71,1.48C-11.89,1.31 -12,1.06 -12,0.78C-12,0.5 -11.89,0.25 -11.71,0.07C-8.66,-2.82 -4.54,-4.6 0,-4.6S8.66,-2.82 11.71,0.07C11.89,0.25 12,0.5 12,0.78C12,1.06 11.89,1.31 11.71,1.49L9.23,3.97C9.05,4.15 8.8,4.26 8.52,4.26C8.25,4.26 8,4.15 7.82,3.98C7.03,3.24 6.13,2.62 5.15,2.13C4.82,1.97 4.59,1.63 4.59,1.23V-1.87C3.15,-2.35 1.6,-2.6 0,-2.6Z';

const HW = 118, HH = 205, GROUND = 446;
/* 主次两档线：主角用墨线，配角用细灰线 */
const EDGE = '#c3ccdc';

/* 你在电话这头说的：无框浅底，尾巴朝右，和 dokod 的话分得开 */
export const MINE = '#dfe7f7';
export const balloon = (w, h) => {
  const r = Math.min(34, h / 2);
  return `M${r},${-h / 2}H${w - r}Q${w},${-h / 2} ${w},${-h / 2 + r}V${h / 2 - r - 8}Q${w + 4},${h / 2 - 14} ${w + 30},${h / 2 + 10}Q${w + 8},${h / 2 + 4} ${w - r - 6},${h / 2}H${r}Q0,${h / 2} 0,${h / 2 - r}V${-h / 2 + r}Q0,${-h / 2} ${r},${-h / 2}Z`;
};

/* dokod 说的：白底细灰线，原点在左边中点，尾巴朝左 */
export const bubble = (w, h) => {
  const r = Math.min(34, h / 2),
    d = `M${r},${-h / 2}H${w - r}Q${w},${-h / 2} ${w},${-h / 2 + r}V${h / 2 - r}Q${w},${h / 2} ${w - r},${h / 2}H${r + 6}Q-8,${h / 2 + 4} -34,${h / 2 + 12}Q-4,${h / 2 - 14} 0,${h / 2 - r - 8}V${-h / 2 + r}Q0,${-h / 2} ${r},${-h / 2}Z`;
  return fill(d, '#fff') + line(d, 2.5, EDGE);
};
const white = d => fill(d, '#fff') + line(d, 4.5);

/* 通话中的动静，三样：名字下面走着的计时、小猫头像外面扩散的光圈、下面的声波。
   你说话时声波细碎、浅蓝，小猫安静听着；dokod 说话时声波变白、中间高两头低，头像跟着一圈圈往外扩；
   没人说话时计时照走，声波轻轻起伏 */
const BARS = 7, HEARD = '#a9c4ff';
const onCall = (S, to) => {
  const halo = [0, 1].map(() => el(to, fill(catHead, '#fff')));
  el(to, g(T(0, 66, 0, 0.94), blackCat(true)));
  const clock = S.prop(null, { y: -113, off: true }, to),
    wave = Array.from({ length: BARS }, () => el(to, line('M0,0', 7, '#fff')).firstElementChild);
  /* you、it 是两边各自的音量，慢慢跟到 say 上；ring 是光圈走到第几圈 */
  let t = 0, ring = 0, on = false, who = null, until = 0, you = 0, it = 0;
  const follow = (v, to, d) => v + (to - v) * Math.min(1, d * 12);
  const draw = () => {
    if (on) {
      const s = Math.floor(t), text = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
      /* 每个数字占一样宽，走字时不左右晃 */
      clock.draw(() => [...text].map((n, i) => word([-22, -10.5, 0, 10.5, 22][i], 0, 19, '#fff', n, { a: 'middle' })).join(''));
    }
    halo.forEach((e, i) => {
      const k = (ring + i / 2) % 1;
      tf(e, `translate(1.9 -40) scale(${(0.94 * (1 + 0.27 * k)).toFixed(3)}) translate(-2 113)`);
      attr(e, 'opacity', on ? ((0.16 + 0.44 * it) * (1 - k) * Math.min(1, k * 8)).toFixed(3) : 0);
    });
    wave.forEach((e, i) => {
      const x = i - (BARS - 1) / 2,
        rest = 2.5 + 2 * Math.sin(t * 3 - i * 0.8),
        mine = 7 + 6 * Math.sin(t * 19 + i * 2.4) + 4 * Math.sin(t * 31 + i * 4.1),
        its = (19 - Math.abs(x) * 4) * (0.62 + 0.38 * Math.sin(t * 11 - Math.abs(x) * 0.9)),
        h = Math.max(0.5, rest + you * mine + it * its);
      attr(e, 'd', `M${x * 13},${(66 - h).toFixed(1)}V${(66 + h).toFixed(1)}`);
      attr(e, 'stroke', who === 'you' ? HEARD : '#fff');
      attr(e, 'opacity', on ? 1 : 0.55);
    });
  };
  draw();
  return {
    /* 拨出去：还没有计时，声波压成一排小点 */
    dial() {
      t = ring = you = it = 0;
      who = null;
      on = false;
      clock.hide();
      draw();
    },
    /* 接通，从 00:00 走起 */
    answer() {
      t = 0;
      on = true;
      draw();
      clock.pop(0.24, 0.6);
    },
    /* 谁在说，说几秒 */
    say(name, d) {
      who = name;
      until = t + d;
    },
    tick(d) {
      t += d;
      if (who && t > until + 0.25) who = null;
      const talking = t < until ? who : null;
      you = follow(you, +(talking === 'you'), d);
      it = follow(it, +(talking === 'it'), d);
      ring += d * (0.35 + 0.65 * it);
      draw();
    },
  };
};

export function phoneCall(S) {
  const { c, B: [x, y, w, h] } = S;
  const scene = el(S.root), scale = Math.min(w / 1440, h / 480);
  tf(scene, T(x + (w - 1440 * scale) / 2, y + (h - 480 * scale) / 2, 0, scale));
  /* 手从地面那条线后面伸上来 */
  const cut = S.id();
  el(S.root, `<clipPath id="${cut}"><rect x="-900" y="-60" width="3240" height="${GROUND + 60}"/></clipPath>`);
  scene.setAttribute('clip-path', `url(#${cut})`);
  const prop = (f, o, parent = scene) => S.prop(f, o, parent);
  const others = (from, to, d) => c.tween(d, k => {
    for (const layer of [S.bg, S.mid, S.lay, S.over]) attr(layer, 'opacity', from + (to - from) * k);
  });

  /* 手机与通话界面 */
  const phone = prop(null, { off: true });
  S.put(() => white('M-86,330L-92,196Q-150,120 -122,52L-20,-20L112,60L118,190L92,330Z') + fill(rr(-HW, -HH, HW * 2, HH * 2, 38), INK), phone.i);
  const screen = rr(-HW + 10, -HH + 10, HW * 2 - 20, HH * 2 - 20, 29);
  S.put(
    () =>
      fill(screen, C.blue) +
      word(0, -144, 30, '#fff', 'dokod', { a: 'middle' }) +
      fill(circ(0, 128, 25), '#f0503f') +
      g(T(0, 128, 0, 1.36), fill(HANG_UP, '#fff')),
    phone.i,
  );
  const talk = onCall(S, phone.i);
  /* 前面的拇指和三根手指，压在手机上 */
  S.put(
    () =>
      fill(rr(-34, -HH + 18, 68, 16, 8), INK) +
      white('M-104,336L-90,200Q-138,128 -128,66Q-122,24 -96,34Q-74,42 -80,86L-70,150Q-28,186 -46,240L-40,336Z') +
      [0, 1, 2].map(i => white(rr(84 - i * 3, 6 + i * 48, 60, 46, 22))).join(''),
    phone.i,
  );

  /* 按真字体量宽：手机和两句话算成一组，整组居中，最长的一句也放得下 */
  const { fontFamily } = getComputedStyle(S.host),
    ruler = document.createElement('canvas').getContext('2d'),
    measure = (s, fs) => {
      ruler.font = `700 ${fs}px ${fontFamily}`;
      return ruler.measureText(s).width;
    };
  const LEFT = 128, GAP = 226, ROOM = 1040;
  const speech = (s, fs0, mine) => {
    const fs = Math.min(fs0, (fs0 * (ROOM - 2 * fs0 * 0.8)) / measure(s, fs0)),
      w = measure(s, fs) + fs0 * 1.6;
    return { w, art: () => (mine ? fill(balloon(w, fs0 * 2), MINE) : bubble(w, fs0 * 2)) + word(w / 2, 0, fs, INK, s, { a: 'middle' }) };
  };
  const you = prop(null, { off: true }), it = prop(null, { off: true });
  const place = () => {
    const a = speech(W.ok, 42, true), b = speech(W.reply, 42),
      px = 720 - (LEFT + GAP + Math.max(a.w, b.w)) / 2 + LEFT;
    you.draw(a.art).set({ x: px + GAP - 22, y: 134 });
    it.draw(b.art).set({ x: px + GAP, y: 256 });
    return px;
  };

  /* 停在答复上的时候电话还通着，计时照走 */
  S.hooks.push(d => phone.vis && talk.tick(d));

  return function* play() {
    S.cue(2, 3.1);
    talk.dial();
    /* 那边还没淡完，手机已经伸上来，中间不空一拍 */
    others(1, 0, 0.24);
    yield 0.08;
    phone.set({ x: place(), y: 700, r: 8 }).show().to({ y: 238, r: 0 }, 0.5, { e: ease.out3 });
    yield 0.5;
    talk.answer();
    yield 0.25;
    you.pop(0.26, 0.7);
    talk.say('you', 0.85);
    yield 1;
    it.pop(0.3, 0.5);
    talk.say('it', 1.2);
    yield 0.4;
    S.fin = 2;
    /* 等它把话说完 */
    yield 0.85;
    yield* S.hold();
    for (const part of [you, it]) part.to({ k: 0.01 }, 0.14, { e: ease.in2, end: () => part.hide().set({ k: 1 }) });
    phone.to({ y: 700, r: 8 }, 0.24, { e: ease.in2, end: () => phone.hide() });
    others(0, 1, 0.3);
  };
}
