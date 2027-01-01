/* 成品：每件拆成几块，who = 由第几个 agent 装上去（0 搭主体，1 装动力，2 装灵魂）。原点 = 落地中心 */
import { obj, line, fill, g, T, rr, circ, text, scoped, INK, SW } from '../art/lib.mjs';
import { C as DC } from './day.mjs';
import { LV1 } from './lv1.mjs';
import { LV2 } from './lv2.mjs';
import { W as WORDS } from '../i18n/index.ts';

export const R = { c: '#ee5f50', sh: '#c4453a', rim: '#ff9f8c' },
  Y = { c: '#f7c04a', sh: '#dc9a30', rim: '#ffe39a' },
  B = { c: '#4a8bd6', sh: '#336db3', rim: '#8fd0f5' },
  W = { c: '#eff2f8', sh: '#b9c2d2', rim: '#ffffff' },
  K = { c: '#3a3f4b', sh: '#262a33', rim: '#6b7488' },
  P = { c: '#8a74cc', sh: '#6c58ad', rim: '#cbbdf2' },
  E = { c: '#3aa886', sh: '#2a8468', rim: '#7fdcbb' },
  S = { c: '#c3cbdb', sh: '#97a2ba', rim: '#ffffff' };
const o = (d, c, x = {}) => obj(d, { c: c.c, shade: c.sh, rim: c.rim, rw: 4, sh: [0, -9], ...x });
export const cursor = () =>
  obj('M4,4Q-4,-4 -3,8L6,112Q8,124 17,115L38,92L62,136Q67,144 75,140L92,130Q99,126 95,118L72,77L102,70Q113,67 104,59Z', {
    c: '#fff',
    shade: '#c6cbd8',
    sh: [-7, -7],
  });
export const tick = (s = 1) =>
  g(
    T(0, 0, 0, s),
    obj(circ(0, 0, 34), { c: '#2fcf86', shade: '#1fa568', sh: [-2, -6], rim: '#8df0c0', rw: 3 }) + line('M-14,1L-4,12L16,-11', 11, '#fff'),
  );

/* 访客自己写的需求：一个写着原话的窗口 */
export const custom = str => {
  const q = str.replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
  const wide = /[^\x00-\u052f\u2000-\u206f]/.test(str) ? 46 : /[\u0400-\u052f]/.test(str) ? 30 : 25;
  const lim = Math.floor(360 / wide);
  const cut = (a, n) => (a.length > n ? a.slice(0, n - 1) + '…' : a);
  const words = /\s/.test(str) ? str.split(/\s+/) : [...str],
    join = /\s/.test(str) ? ' ' : '';
  const L = [''];
  for (const w of words) {
    const n = L.length - 1;
    if ((L[n] + join + w).length > lim && L[n]) L.push(w);
    else L[n] += (L[n] ? join : '') + w;
  }
  const esc = s => s.replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]);
  const rows = L.slice(0, 3).map((s, i) => cut(i === 2 && L.length > 3 ? s + '…' : s, lim + 1));
  return {
    id: 'custom',
    ask: str,
    tag: cut(str, wide === 46 ? 8 : 15).replace(/[<>&]/g, ''),
    s: 1,
    h: 400,
    col: P,
    pieces: [
      [
        0,
        () =>
          o(
            rr(-216, -392, 432, 392, 26),
            { c: '#eef2f9', sh: '#c3cbdb', rim: '#fff' },
            { rw: 6, inner: fill('M-230,-400H230V-332H-230Z', P.c) + line('M-230,-332H230', SW * 0.8) },
          ) + ['#ff5a5f', '#ffd23f', '#3ecf7a'].map((c, i) => obj(circ(-180 + i * 36, -362, 11), { c, sw: SW * 0.55 })).join(''),
      ],
      [
        1,
        () =>
          obj(rr(-184, -300, 368, 170, 14), {
            c: '#fff3cf',
            shade: Y.c,
            sh: [0, -12],
            sw: SW * 0.7,
            inner: rows.map((s, i) => text(0, -215 + (i - (rows.length - 1) / 2) * 50 + 16, 46, INK, esc(s), 700, 'middle')).join(''),
          }),
      ],
      [
        2,
        () =>
          o(rr(-184, -104, 172, 66, 14), R, { inner: text(-98, -58, 42, '#fff', 'GO', 800, 'middle') }) +
          line('M20,-88H180M20,-56H130', 14, '#aeb8cc') +
          g(T(-60, -66, 0, 0.8), cursor()),
      ],
    ],
  };
};
/* 先有 LV1、LV2，其余的等 stock() 取来再补上 */
export const GOODS = {};
/* 每个项目一种颜色：对话框里的标签、底座的进度、都用它 */
const COL = {
  ship: K,
  webb: Y,
  rover: B,
  coaster: R,
  hand: R,
  sneaker: { c: '#f2762e', sh: '#c4531a', rim: '#ffbd92' },
  album: { c: '#d858a4', sh: '#a83a7c', rim: '#ffb4dc' },
  car: { c: '#8f98ab', sh: '#666e83', rim: '#d5dbe6' },
  dog: B,
  arcade: P,
  bark: Y,
  bugs: R,
  chess: K,
  phone: B,
  drone: E,
  custom: P,
  villa: { c: '#e08a2e', sh: '#b0621a', rim: '#ffd29b' },
};
/* 日常项目：画得比大招简单，个头也小一点，越往后越大 */
const col = (c, sh, rim) => ({ c, sh, rim }),
  q = c => col(c.c, c.sh, c.hi),
  IND = col('#4b5fd0', '#31419c', '#a9b8ff'),
  TEAL = col('#1f9e94', '#12716b', '#8fe6da'),
  SKYB = col('#2f9be8', '#1a6fb0', '#a8dcff'),
  BLUR = col('#6c78f5', '#454fc4', '#c3c9ff'),
  PINK = col('#ee5f8c', '#b83a66', '#ffc0d4');
const DAY = {
  todo: q(DC.E),
  me: q(DC.B),
  dark: IND,
  tomato: q(DC.R),
  nf: Y,
  ledger: col('#3fae3a', '#277a26', '#b5ee9e'),
  qr: SKYB,
  link: q(DC.O),
  tip: TEAL,
  habit: q(DC.E),
  photo: TEAL,
  bot: BLUR,
  plug: q(DC.B),
  word: q(DC.E),
  bird: SKYB,
  kanban: q(DC.P),
  pod: q(DC.R),
  cli: TEAL,
  keys: IND,
  money: PINK,
  watch: q(DC.O),
  pixel: PINK,
  nfl: col('#a4562c', '#74381a', '#e39a6c'),
  lab: IND,
  home: q(DC.B),
  emu: q(DC.P),
  print: q(DC.O),
  lang: q(DC.P),
  nn: SKYB,
  voxel: col('#3fae3a', '#277a26', '#b5ee9e'),
  racer: q(DC.R),
  os: col('#b0894a', '#836328', '#ecd5a0'),
  cat: q(DC.O),
  fridge: TEAL,
  voice: IND,
};
const add = (L, s) => {
  for (const k in L) GOODS[k] = { s, ...L[k], col: DAY[k] };
};
add(LV1, 0.9);
add(LV2, 0.94);
/* 每件作品的叫法跟着语言走。换了语言、补了新作品，都要再来一遍 */
export const dress = () => {
  for (const k in WORDS.goods) if (GOODS[k]) [GOODS[k].ask, GOODS[k].tag] = WORDS.goods[k];
};
/* 取其余的作品，只取一次。取不到就算了，只演已有的 */
let stocking;
export const stock = () =>
  (stocking ??= import('./late.mjs')
    .then(
      ({ LV3, ...big }) => {
        for (const k in big) GOODS[k] = { ...big[k], col: COL[k] };
        add(LV3, 0.97);
      },
      () => {},
    ).then(dress));
/* 访客自己写的话，对得上就给对应的作品；对不上走 custom */
const DAYS = [
  [/\bto-?do\b|待办/, 'todo'],
  [/portfolio|个人主页|个人网站/, 'me'],
  [/dark mode|深色|暗色|夜间模式/, 'dark'],
  [/pomodoro|番茄/, 'tomato'],
  [/\b404\b/, 'nf'],
  [/expense app|记账应用/, 'ledger'],
  [/\bqr\b|二维码/, 'qr'],
  [/url shorten|short ?link|短链/, 'link'],
  [/\btip\b|小费/, 'tip'],
  [/habit|打卡/, 'habit'],
  [/discord|聊天机器人/, 'bot'],
  [/extension|plug-?in|插件/, 'plug'],
  [/wordle|猜词|猜单词/, 'word'],
  [/flappy|小鸟/, 'bird'],
  [/kanban|看板/, 'kanban'],
  [/podcast|播客/, 'pod'],
  [/\bcli\b|command.?line|命令行/, 'cli'],
  [/keyboard|键盘/, 'keys'],
  [/budget|expense|记账/, 'money'],
  [/\b5k\b|running|跑步/, 'watch'],
  [/pixel|像素/, 'pixel'],
  [/football|橄榄球/, 'nfl'],
  [/photo|相册|照片/, 'photo'],
  [/home ?lab|\bserver\b|服务器/, 'lab'],
  [/smart ?home|智能家居/, 'home'],
  [/emulator|模拟器|掌机/, 'emu'],
  [/3d print|3d ?打印/, 'print'],
  [/programming language|编程语言/, 'lang'],
  [/neural|神经网络/, 'nn'],
  [/voxel|minecraft|方块世界/, 'voxel'],
  [/self.driving|自动驾驶/, 'racer'],
  [/operating system|操作系统/, 'os'],
  [/\bcat\b|猫/, 'cat'],
  [/fridge|冰箱/, 'fridge'],
  [/voice assistant|语音助手/, 'voice'],
];
export const match = s => {
  const t = s.toLowerCase();
  for (const [r, k] of DAYS) if (r.test(t)) return GOODS[k];
  const soft = [
    [/\b(dog|bark|pet)\b.*\b(translat\w*|say\w*)\b|\btranslat\w*\b.*\b(dog|bark|pet)\b|(狗|宠物).*(翻译|说什么|说话)|翻译.*(狗|宠物)/, 'bark'],
    [/\bbugs?\b|报错|修复/, 'bugs'],
    [/\bweather\b|天气/, 'phone'],
    [/\bchess\b|象棋|围棋|下棋/, 'chess'],
    [/\barcade\b|\bgames?\b|游戏|街机/, 'arcade'],
  ];
  const hard = [
    [/\brover\b|月球车|火星车/, 'rover'],
    [/star ?ship\b|\brocket\b|\bspace ?ship\b|火箭|飞船|星舰/, 'ship'],
    [/\bwebb\b|\btelescope\b|望远镜/, 'webb'],
    [/\b(robo\w*|cyber)[ -]?dog\b|机器狗|机械狗/, 'dog'],
    [/\bfly\w* car\b|飞行汽车|会飞的车/, 'car'],
    [/\broller ?coaster\b|过山车/, 'coaster'],
    [/\bsneakers?\b|\bshoes?\b|球鞋|鞋子|运动鞋/, 'sneaker'],
    [/\b(bionic|robo\w*) hand\b|仿生手|机械手/, 'hand'],
    [/\bdrones?\b|无人机/, 'drone'],
    [/\balbum\b|\bsynth\w*\b|专辑|合成器/, 'album'],
  ];
  // 要的是网站、应用这类东西，就别给实物
  const app = /\b(web ?sites?|sites?|pages?|apps?|dashboards?|tools?|api|bot|blog|reminder)\b|网站|网页|应用|小程序|看板|工具|后台|博客|页面/.test(t);
  for (const [r, k] of app ? soft : [...hard, ...soft]) if (r.test(t)) return GOODS[k];
  return null;
};

/* 一句话对应的成品图，单独拿出来用；没有现成的就把这句话画进一个窗口里。知道是哪件就直接给 key */
let made = 0;
export const make = (str, key) => {
  const it = GOODS[key] || match(str) || custom(str);
  const svg = scoped(`mk${++made}-`, () =>
    it.pieces
      .filter(p => p[2] !== 'kill')
      .map(p => p[1]())
      .join(''),
  );
  return { tag: it.tag, h: it.h, svg };
};
