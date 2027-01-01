/* 电脑上，痛点里说的麻烦事画成一张张小贴纸，滚到时演一遍就停；手机上还是原来那句话。
   写法在词条 art.ache：每屏两行，[种类:词] 是一张贴纸，问号自动画成一个小标签。
   去掉记号以后和 page 里的痛点一字不差，page.test.mjs 会查 */
import { W } from '../i18n/index.ts';

const $ = s => document.querySelector(s);
const wide = matchMedia('(min-width: 760.02px) and (min-aspect-ratio: 1001/1000)');
const still = matchMedia('(prefers-reduced-motion: reduce)');
const IDS = ['work', 'relay'];

/* 滚到了演一遍，不重演。已经在屏幕里、滚过去了、或系统关了动态的，直接是演完的样子 */
export const once = (node, ms) => {
  if (still.matches || node.getBoundingClientRect().top < innerHeight * 0.8) return;
  node.classList.add('go', 'wait');
  const io = new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      node.classList.remove('wait');
      setTimeout(() => node.classList.remove('go'), ms);
    },
    { rootMargin: '0px 0px -22% 0px' },
  );
  io.observe(node);
};

/* 标题第二句前面叠着四家的标志，滚到时展开 */
const TILE = { claude: '#d97757', codex: '#fff', anti: '#fff', grok: '#000' };
const crew = () => {
  const e = document.createElement('span');
  e.className = 'crew';
  e.setAttribute('aria-hidden', 'true');
  e.innerHTML = Object.entries(TILE)
    .map(
      ([k, bg], n) =>
        `<svg viewBox="-50 -50 100 100" style="--n:${n}"><rect x="-50" y="-50" width="100" height="100" rx="24" fill="${bg}"/><use href="#badge-${k}"/>${bg === '#fff' ? '<rect x="-48.5" y="-48.5" width="97" height="97" rx="22.5" fill="none" stroke="#d9dce5" stroke-width="3"/>' : ''}</svg>`,
    )
    .join('');
  return e;
};
const ASK = (() => {
  let d = '';
  for (let i = 0; i < 28; i++) {
    const a = (i * Math.PI) / 14 - 0.1,
      q = i % 2 ? 11.6 : 14.8;
    d += (i ? 'L' : 'M') + (17 + Math.cos(a) * q * 1.1).toFixed(1) + ' ' + (15.5 + Math.sin(a) * q).toFixed(1);
  }
  return t =>
    `<span class="ask"><svg viewBox="0 0 34 31" aria-hidden="true"><path d="${d}Z" fill="#ffc64a" stroke="#101217" stroke-width="1.6" stroke-linejoin="round"/></svg>${t}</span>`;
})();
/* Lucide 及同风格组合图标，许可见 LICENSE-lucide.txt。保留各部件的动画类名。 */
const ico = (paths, extra = '') =>
  `<svg class="ic${extra}" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">${paths}</svg>`;
const WIN = ico('<rect class="wf" width="14" height="14" x="8" y="8" rx="2" ry="2"/><path class="wb" d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>');
const NUM = ico('<path d="M12.7 3H4a2 2 0 0 0-2 2v16.286a.71.71 0 0 0 1.212.502l2.202-2.202A2 2 0 0 1 6.828 19H20a2 2 0 0 0 2-2v-4.7"/><circle class="dot" cx="19" cy="6" r="3"/>');
const EYE = ico('<g class="eb"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle class="ep" cx="12" cy="12" r="3"/></g>');
const BOX = ico('<path d="m3 10 9 4 9-4v8l-9 4-9-4zM12 14v8M3 10l5-2m8 0 5 2"/><path class="arr" d="M12 2v8m-3-3 3 3 3-3"/>');
const LOCK = ico('<circle cx="12" cy="16" r="1"/><rect x="3" y="10" width="18" height="12" rx="2"/><path class="shk" d="M7 10V7a5 5 0 0 1 10 0v3"/>');
const TRANSFER = ico('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zm0 0v6h6"/><path class="out" d="M8 12h8l-2-2m2 2-2 2"/><path class="back" d="M16 17H8l2-2m-2 2 2 2"/>');
const REMOTE = ico('<path d="M12 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v6M12 17v4H8m4 0h4"/><path class="pointer" d="m13 10 9 4-4 1.5-1.5 4z"/>');
const TALK = ico('<path d="M9 17H6l-4 4V5a2 2 0 0 1 2-2h15a2 2 0 0 1 2 2v2M6 8h8m-8 4h4"/><path d="m12 21 1-4 7-7 3 3-7 7z"/>', ' lead-ic');
const RE =
  '<svg viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11.8 7A4.8 4.8 0 1 1 10 3.25"/><path d="M10.7.9v2.7H8"/></svg>';
const SH = '<span class="sh" aria-hidden="true"><i></i><i></i></span>';
/* 种类 → [样式名, 词前面画什么, 词后面画什么] */
const KIND = {
  win: ['win', WIN, ''],
  num: ['num', NUM, ''],
  eye: ['eye', EYE, ''],
  load: ['load', BOX, `<s aria-hidden="true"></s><u aria-hidden="true">${RE}</u>`],
  pass: ['pass', SH + LOCK, '<b aria-hidden="true"><i></i></b>'],
  transfer: ['transfer', TRANSFER, ''],
  rc: ['remote-tool', REMOTE, ''],
};
/* 一行词条 → 一行画。紧跟在贴纸后面的标点只占位，读屏和复制时还在 */
const line = str => {
  const parts = str.split(/(\[[^\]]+\])/).filter(Boolean);
  const html = parts.map((part, i) => {
    const [, kind, word] = part.match(/^\[(\w+):(.+)\]$/) ?? [];
    if (kind) return `<span class="bit ${KIND[kind][0]}">${KIND[kind][1]}${word}${KIND[kind][2]}</span>`;
    const after = /^\[\w+:/.test(parts[i - 1] ?? '');
    const [, mark, rest] = part.match(after ? /^([,、，.。]?)(.*)$/ : /^()(.*)$/);
    /* 问号跟着前面的字走，不会单独掉到下一行 */
    const said = rest
      .trim()
      .split(/\s*[?？]\s*/)
      .map((text, n, all) =>
        n === all.length - 1 ? text && `<span>${text}</span>` : text ? `<span class="hug">${text}${ASK('?')}</span>` : ASK('?'),
      )
      .join('');
    /* 中文的字和贴纸本来就挨着，其他语言留一个空格的距离 */
    const spaced = after && /^\s*[^\s?？]/.test(rest) && !document.documentElement.lang.startsWith('zh');
    return (mark && `<span class="gap">${mark}</span>`) + (spaced ? `<span class="sep">${said}</span>` : said);
  });
  return `<span class="row">${html.join('')}</span>`;
};
/* 第一屏的三张贴纸：第一次滚到视野内时依次动一遍，约两秒后停回原样，不耽误下面的大窗开演；鼠标移上去只重演那一张。
   种类 → [第几毫秒开始, 演多久]，动作在 work.css */
const BUSY = { win: [0, 920], num: [460, 960], eye: [980, 1020] };
const timers = new Map();
let seen = false;
const calm = () => still.matches || !wide.matches || document.body.classList.contains('held');
const rest = bit => {
  timers.get(bit)?.forEach(clearTimeout);
  timers.delete(bit);
  bit.classList.remove('hustle');
};
const play = (bit, wait = 0) => {
  const kind = Object.keys(BUSY).find(k => bit.classList.contains(k)),
    at = (ms, f) =>
      setTimeout(() => {
        if (calm()) return rest(bit);
        f();
      }, wait + ms),
    list = [at(0, () => bit.classList.add('hustle')), at(BUSY[kind][1], () => rest(bit))];
  rest(bit);
  timers.set(bit, list);
};
const bits = () => document.querySelectorAll('#work .ache .bit');
const open = () => {
  if (seen || calm()) return;
  seen = true;
  for (const bit of bits()) play(bit, BUSY[Object.keys(BUSY).find(k => bit.classList.contains(k))][0]);
};
const hustle = () => {
  const p = $('#work .ache');
  new IntersectionObserver(
    ([entry]) => {
      if (entry.intersectionRatio > 0.9) open();
      else if (!entry.isIntersecting) bits().forEach(rest);
    },
    { rootMargin: '0px 0px -22% 0px', threshold: [0, 0.95] },
  ).observe(p);
  p.addEventListener('pointerover', e => {
    const bit = e.target.closest('.bit');
    if (e.pointerType !== 'mouse' || !bit || bit.contains(e.relatedTarget) || timers.has(bit) || calm()) return;
    play(bit);
  });
};
/* 换语言、换横竖屏时重画，不重演 */
const plain = {};
export const dress = () => {
  bits().forEach(rest);
  const h = $('#work h2');
  if (!h.querySelector('.crew')) h.children[1]?.prepend(crew());
  for (const id of IDS) {
    const p = $(`#${id} .ache`);
    if (!p.querySelector('.row')) plain[id] = p.innerHTML;
    p.innerHTML = wide.matches ? W.ache[id].map(line).join('') : plain[id];
  }
  /* 副标题最前面的小图标 */
  const p = $('#delivery .ache');
  p.querySelector('.lead-ic')?.remove();
  if (wide.matches) (p.querySelector('.nb') ?? p.querySelector('.ph .ph') ?? p).insertAdjacentHTML('afterbegin', TALK);
};
export const stickers = () => {
  dress();
  wide.addEventListener('change', dress);
  hustle();
  for (const id of IDS.slice(1)) once($(`#${id} .ache`), 4600);
  const io = new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting && entry.boundingClientRect.top >= 0) return;
      io.disconnect();
      setTimeout(() => $('#work .lede').classList.add('open'), 120);
    },
    { rootMargin: '0px 0px -34% 0px', threshold: 1 },
  );
  io.observe($('#work h2'));
};
