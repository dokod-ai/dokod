/* 预留给后续产品屏的「说一次，所有 Agent 都照做 / 换 Agent、换电脑都记得」。
   四个 Agent 在两台电脑上同时举牌。当前页面不导入，复用时在第二拍调用 yield* lift()。 */
/* 两台电脑共用一条规则。和编辑器共用 Live 的时钟，点卡片快进时也走同一段转场。 */
import { attr, ease, el, tf, show, T, line, fill, g, rr, circ, INK, C, word } from './stage.mjs';
import { macIcon, cloudIcon } from './kit.mjs';
import { Buddy } from './window.mjs';
import { W } from '../i18n/index.ts';
import { fitFs, textW } from '../i18n/measure.ts';

const CREW = [
  ['claude', 272, '#e88f70'],
  ['codex', 550, '#eef1f7'],
  ['anti', 890, '#8db4ff'],
  ['grok', 1168, '#6d7588'],
];
const K = 0.6, FEET = 350, BH = 104, BY = 118;
const stripShape = rr(-580, -BH / 2, 1160, BH, [44, 44, 10, 44]);

export function sharedRule(S) {
  const { c, B: [x, y, w, h] } = S;
  const scene = el(S.root);
  const scale = Math.min(w / 1440, h / 480);
  const label = (icon, s, mid) => {
    const fs = fitFs(s, 24, 430), left = mid - textW(s, fs) / 2 + 20;
    return g(T(left - 28, 430, 0, 0.82), icon(INK)) + word(left, 430, fs, INK, s);
  };
  const mac = 'M118,398H704V439Q704,458 685,458H137Q118,458 118,439Z';
  const cloud = rr(736, 398, 586, 60, 28) + [780, 830, 1010, 1057, 1240, 1282].map((x, i) => circ(x, 401, i % 2 ? 26 : 34)).join('');
  el(scene,
    [411, 1029].map(x => `<ellipse cx="${x}" cy="458" rx="307" ry="10" fill="#b9cdf6" opacity=".55"/>`).join('') +
    fill(mac, '#fff') + line(mac, 5) +
    line('M365,399v3q0,6 7,6h78q7,0 7,-6v-3', 4) +
    label(macIcon, W.mac, 411) +
    line(cloud, 10) + fill(cloud, '#fff') + label(cloudIcon, W.cloudPC, 1029)
  );
  const face = rr(-96, 0, 192, 48, 17);
  const slab = tone => fill(face, C[tone]) + line(face, 4.5) + word(0, 23.5, fitFs(W.btn, 23, 164), '#fff', W.btn, { a: 'middle' });
  const slabs = el(scene), sleeves = el(scene), bodies = el(scene), top = el(scene), palms = el(scene);
  const strip = S.prop(
    () => fill(stripShape, C.blue) + line(stripShape, 5) + word(0, 0, fitFs(W.rule, 56, 1040), '#fff', W.rule, { a: 'middle' }),
    { x: 720, y: BY, off: true }, top
  );
  let visible = false;
  /* 手有几成举在蓝条上：0 垂着，1 举着 */
  let hold = 0;
  const crew = CREW.map(([id, x, sleeve], i) => {
    const btn = S.prop(null, { x, y: FEET }, slabs),
      a = new Buddy(S, bodies, id, { x, y: FEET, k: K, face: i > 1 ? -1 : 1, beat: i * 0.7 });
    /* 平时的短胳膊够不到，换成能伸长的两条 */
    for (const arm of a.arms) show(arm, false);
    const arms = [-1, 1].map(s => ({
      s,
      tube: el(sleeves, line('M0,0', 32 * K) + line('M0,0', 32 * K - 8.4, sleeve)).querySelectorAll('path'),
      palm: el(palms, fill(circ(0, 0, 24 * K), '#fff') + line(circ(0, 0, 24 * K), 4.2)),
    }));
    S.hooks.push(() => {
      if (!visible) return;
      for (const { s, tube, palm } of arms) {
        const from = [x + s * 90 * K, a.y - a.up - 146 * K * a.sq],
          down = [x + s * 82, a.y - a.up - 58],
          up = [strip.x + (x - 720) + s * 74, strip.y + BH / 2 + 2],
          [hx, hy] = down.map((v, n) => v + (up[n] - v) * hold),
          d = `M${from.map(v => v.toFixed(1))}Q${((from[0] + hx) / 2 + s * 14).toFixed(1)},${((from[1] + hy) / 2 + 8).toFixed(1)} ${hx.toFixed(1)},${hy.toFixed(1)}`;
        for (const t of tube) attr(t, 'd', d);
        tf(palm, T(hx, hy));
      }
    });
    return { a, btn };
  });

  const mix = k => {
    visible = k > 0;
    for (const layer of [S.bg, S.mid, S.lay, S.over]) attr(layer, 'opacity', 1 - k);
    attr(scene, 'opacity', k);
    tf(scene, T(x + (w - 1440 * scale) / 2, y + (h - 480 * scale) / 2 + (1 - k) * 32, 0, scale));
    for (const { a } of crew) a.off = !visible;
  };
  mix(0);
  return function* lift() {
    S.cue(1, 3.6);
    hold = 0;
    strip.hide();
    crew.forEach(({ btn }, i) => btn.draw(() => slab(['orange', 'pink', 'yellow', 'purple'][i])));
    c.tween(0.36, mix, { ease: ease.io });
    yield 0.4;
    strip.set({ y: BY + 24 }).pop(0.3, 0.65);
    c.tween(0.32, k => (hold = k), { ease: ease.io });
    yield 0.32;
    strip.to({ y: BY }, 0.32, { e: ease.back });
    for (const { a, btn } of crew) {
      a.hop(12, 0.32);
      btn.draw(() => slab('blue')).squash(0.76, 0.36);
    }
    yield 0.58;
    S.fin = 1;
    yield S.rest(1.94);
    c.tween(0.36, k => mix(1 - k), { ease: ease.io });
    yield 0.36;
  };
}
