/* 演示时间线。派发、制作、交付共用同一只钟。 */
export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, k) => a + (b - a) * k;
export const E = {
  out2: k => 1 - (1 - k) ** 2,
  out3: k => 1 - (1 - k) ** 3,
  out5: k => 1 - (1 - k) ** 5,
  in2: k => k * k,
  in3: k => k ** 3,
  io: k => (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2),
  back: k => (k <= 0 ? 0 : 1 + 2.7 * (k - 1) ** 3 + 1.7 * (k - 1) ** 2),
  spring: k => (k >= 1 ? 1 : k <= 0 ? 0 : 1 - Math.exp(-6.2 * k) * Math.cos(k * 13)),
};
/* 每件一个主色，从输入框里的标签、派出去的线到成品都是它；同一批四件颜色互不相同。
   main 主色，dark 暗面，soft 尾迹和刀口，tint 标签底和脚下的影，text 标签上的字 */
export const C = {
  amber: { main: '#ffc83d', dark: '#e3a11a', soft: '#ffe08f', tint: '#fff0c2', text: '#855600' },
  blue: { main: '#5b93ff', dark: '#3a6fe0', soft: '#a9c6ff', tint: '#dfeaff', text: '#2459d6' },
  coral: { main: '#ee5f50', dark: '#cf4a3e', soft: '#ffb9b0', tint: '#ffe1dc', text: '#b1372b' },
  green: { main: '#16a765', dark: '#0f6d44', soft: '#a0e6c3', tint: '#d4f4e2', text: '#0f6d44' },
  mint: { main: '#8fe3bd', dark: '#34c784', soft: '#bcefd8', tint: '#e4f8ef', text: '#0f6d44' },
  ink: { main: '#414c65', dark: '#252c3b', soft: '#b4bfd3', tint: '#eef1f7', text: '#252c3b' },
};
/* 每轮错开一件，复用的颜色在环上至少间隔五位。 */
export const HUE = {
  site: C.blue, chart: C.amber, app: C.mint, slides: { ...C.amber, main: C.amber.dark, tint: C.amber.soft },
  pr: C.green, mail: C.blue, deploy: C.coral, report: C.mint,
  login: C.amber, sheet: C.green, test: { ...C.blue, main: C.blue.dark }, calendar: C.coral,
};
export const DECK = Object.keys(HUE);
/* 每台电脑三个 Agent 围着同一件：写的、审的、测的。四台的组合都不一样 */
export const CREW = [
  ['claude', 'codex', 'anti'],
  ['codex', 'grok', 'claude'],
  ['anti', 'claude', 'grok'],
  ['grok', 'anti', 'codex'],
];
export const PCS = [{ n: 1 }, { n: 1, mac: true }, { n: 2 }, { n: 2, mac: true }];
/* 从单件逐步加速到四台电脑同时制作。交付按这个次序轮流来 */
const ORDER = [1, 2, 0, 3], STAG = 0.028;
/* 再往上两档：×16、×32 各在这一刻一口气压上 8 件、16 件，之后交一件补一件，手上一直是 16、32 件 */
export const BOOM = [5.85, 7.65, 9.45];
/* 做好到起飞多久；空中飞多久，越往上飞得越快，同时在空中的不会越来越多 */
const HOLD = 0.14, AIR = 0.32, flight = te => lerp(0.46, AIR, clamp((te - BOOM[0]) / (BOOM[2] - BOOM[0])));
/* 传送带：整条只有一个速度，换档时一起平滑提速。一个箱子占 PITCH 宽，SPEED 是起步、×8、×16、×32 每秒走多远。 */
export const PITCH = 80;
const SPEED = [160, 171, 312, 484], SHIFT = 0.45;
const ran = t => SPEED.reduce((sum, v, i) => {
  const d = i ? t - BOOM[i - 1] : 0;
  return sum + (i ? (v - SPEED[i - 1]) * (d <= 0 ? 0 : d < SHIFT ? d * d / (2 * SHIFT) : d - SHIFT / 2) : v * t);
}, 0) / PITCH;
/* 第 3 件（从 0 数）在 T3 落进箱子。从它起，每个箱子经过一台电脑就落进一件：带子走一个箱位，四台各交一件，
   所以第 n 件几时落下由带子走到哪儿反推，落下时箱子正好到。n 是负数就是更早经过的箱子 */
const T3 = 7.15, ZERO = ran(T3);
export const shelf = t => ran(t) - ZERO;
const lands = n => {
  let a = 0, b = T3 + Math.max(0, n);
  for (let i = 0; i < 44; i++) { const m = (a + b) / 2; shelf(m) < (n - 3) / 4 ? (a = m) : (b = m); }
  return b;
};
const ready = te => te - HOLD - flight(te), made = n => ready(lands(n));
/* At full speed each computer cycles through the deck in about two seconds. Stop between
   landings at the same belt position each time, at least ROUNDS cycles after input. */
const ROUND = (DECK.length * PITCH) / SPEED[3], ROUNDS = 5, REST = lands(318.5);
export const restAfter = t => REST + ROUND * Math.max(0, Math.ceil((t - REST) / ROUND + ROUNDS - 1e-6));
const from = t => { let n = 3; while (made(n) < t) n++; return n; };
/* 头三件交给离收箱机最近的两台，第一箱走一小段就进去，机器上早早有数。
   第一件约 2.5 秒做完，正好在开场那句话让开（show.mjs 的 ASKED）之后 */
const WAVES = [
  { t: 1.07, who: [3], te: i => lands(-30) },
  { t: 3.25, who: [2, 3], te: i => lands(-16 + 2 * i) },
  { t: 4.65, who: ORDER, te: i => lands(3 + i) },
  { t: BOOM[0], who: ORDER, te: i => lands(7 + i) },
];
/* 进 d.、派到电脑各多久（第一件慢一点，看清是谁在派） */
const IN = g => (g ? 0.19 : 0.32), OUT = g => (g ? 0.26 : 0.36);
/* 补的那件提前上路，前一件刚起飞它就落到，屏幕里不留空格 */
const GAP = 0.02, LEAD = IN(1) + OUT(1) - HOLD - GAP;
/* Allow one extra frame before the earliest dispatch that needs to wait. */
export const SETTLE = AIR - GAP + IN(1) + OUT(1) + 0.05;
/* 两次大批的头一件：升档前该补的都已经派出去，接着才是这一批 */
const N16 = from(BOOM[1] + LEAD) + 8, N32 = from(BOOM[2] + LEAD) + 16;
/* 第四波以后，n 是这一波头一件的序号：N16 和 N32 是两次大批，其余一件一件补；大批刚发完时，补的几件依次跟在后面 */
const wave = (g, n) => {
  if (WAVES[g]) return WAVES[g];
  const many = n === N16 ? 8 : n === N32 ? 16 : 1;
  const t = n < N16 ? made(n - 8) - LEAD : n === N16 ? BOOM[1] : n < N32 ? Math.max(made(n - 16) - LEAD, BOOM[1] + 0.04 * (n - N16)) : n === N32 ? BOOM[2] : Math.max(made(n - 32) - LEAD, BOOM[2] + 0.022 * (n - N32));
  return { t, gap: many === 8 ? 0.04 : 0.022, who: Array.from({ length: many }, (_, i) => ORDER[(n + i - 3) % 4]), te: i => lands(n + i) };
};
/* 前 12 件照原来的次序；往后每台电脑各自按顺序轮着做，起点错开，横屏时同一箱的四件不同样也不同色 */
const TURN = [4, 6, 2, 10];
const pickW = n => DECK[n < 12 ? n : (TURN[(n - 3) % 4] + 7 * Math.floor((n - 3) / 4)) % 12];
/* 三个人各在这件活的哪一段忙（占制作时间的几成） */
export const ROLE = [[0, 0.7], [0.26, 0.86], [0.5, 1]];
export class Sim {
  constructor() {
    this.jobs = [];
    this.groups = [];
    this.at = [];
    this.delivered = 0;
    this.skipped = 0;
  }
  gen(until) {
    let grew = false;
    while (!this.groups.length || this.groups.at(-1).t < until + 9) {
      const gi = this.skipped + this.groups.length, base = this.delivered + this.jobs.length, { t, who, te, gap = STAG * (gi === 3 ? 2 : 1) } = wave(gi, base);
      const jobs = who.map((pc, i) => {
        const t0 = t + i * gap, tin = IN(gi), tout = OUT(gi), land = te(i), d = ready(land), prev = this.at[pc], j = { i: base + i, g: gi, w: pickW(base + i), pc, t0, tin, tout, tl: t0 + tin + tout, td: d, tg: d + HOLD, te: land, prev };
        /* 坐这台电脑的第几格：挑最小的空格 */
        const busy = new Set(); for (let q = prev; q && j.i - q.i < 80; q = q.prev) if (q.tg > j.tl) busy.add(q.slot);
        j.slot = 0; while (busy.has(j.slot)) j.slot++;
        if (prev) prev.next = j;
        return (this.at[pc] = j);
      });
      this.groups.push({ t });
      this.jobs.push(...jobs);
      grew = true;
    }
    if (!grew) return;
    /* 做好的顺序和派发顺序一致。避免长时间播放时逐帧遍历全部历史：只清已经离开传送带的，
       后面还有 80 件交完时，头 64 件至少又往右走了 20 个箱位，早进了收箱机。 */
    while (this.jobs[143]?.te + 0.5 < until) {
      this.jobs.splice(0, 64);
      this.delivered += 64;
      for (const j of this.jobs) if (j.prev?.i < this.delivered) j.prev = null;
      const removed = this.groups.splice(4, this.jobs[0].g - this.skipped - 4);
      this.skipped += removed.length;
    }
  }
  /* Keep the screens full and the air clear at T. Delay takeoffs and stagger replacement
     dispatches on restart without changing when each item reaches its box. */
  settle(T) {
    const late = T - AIR + GAP, end = T + 0.75;
    for (const j of this.jobs) {
      if (j.te > T && j.tg < T) j.tg = T + 0.001;
      if (j.tl <= late || j.tl >= end) continue;
      const long = j.tl - j.t0, k = (j.tl - late) / (end - late);
      j.tl = lerp(T + 0.15, end, k);
      j.t0 = lerp(T + 0.001, end - long, k);
      j.tin *= (j.tl - j.t0) / long;
      j.tout = j.tl - j.t0 - j.tin;
    }
  }
  /* 这件落进第几个箱子：落下那一刻正从这台电脑底下经过的那个。箱里的位置按电脑分，一台一个，谁也不顶谁 */
  box(j, { seat }) { return Math.round(seat[j.pc] - shelf(j.te)); }
  /* 你自己写的一句，插到下一批最前面 */
  ask(t, text, w) {
    const j = this.jobs.find(j => j.t0 > t + 0.2 && !j.label);
    if (!j) return;
    j.label = text;
    const at = j.tl;
    if (w) j.w = w;
    return at;
  }
}
/* ×16、×32 时一台电脑的屏幕分成几格，一格一件：四格是两行两列，八格是两行四列。
   原来四格往中间收，新的四格开在两边。x、y 相对电脑中线和屏幕地板，y 是格子底边 */
const UP = -61, LOW = 19, CELL4 = [[-53, UP], [53, UP], [-53, LOW], [53, LOW]], CELL8 = [[-26.5, UP], [26.5, UP], [-26.5, LOW], [26.5, LOW], [-79.5, UP], [79.5, UP], [-79.5, LOW], [79.5, LOW]];
export const cell = (slot, u) => { const b = CELL8[slot] ?? CELL8[7], a = CELL4[slot] ?? b; return { x: lerp(a[0], b[0], u), y: lerp(a[1], b[1], u), w: slot < 4 ? lerp(101, 48, u) : 48, h: 74, k: slot < 4 ? lerp(0.48, 0.365, u) : 0.365 }; };
/* 舞台比例与 styles/hero.css 同步。横屏把电脑间距放宽，窄屏保留两列。
   seat 是四台电脑各在第几个箱位上方落件，小数部分按 ORDER 依次是 0、¼、½、¾；x0 是第 0 个箱位的横坐标。
   pack 是各台落进箱里的哪一格：先经过的落后排，后经过的落前排。 */
const pcs = (cs, y) => cs.map(cx => ({ cx, top: y, w: 290, hinge: y + 206, floor: y + 234, stand: y + 178 }));
export const LAY = {
  wide: {
    id: 'wide', W: 1640, H: 578, band: [92, 422],
    bar: { x: 516, y: 16, w: 608, h: 70 }, hub: { x: 820, y: 84 },
    pcs: pcs([205, 615, 1025, 1435], 198),
    belt: { y: 552, k: 0.39, x0: 130, seat: [1.5, 6, 11.25, 15.75], pack: [0, 1, 2, 3] },
  },
  tall: {
    id: 'tall', W: 760, H: 920, band: [100, 758],
    bar: { x: 14, y: 28, w: 732, h: 66 }, hub: { x: 380, y: 92 },
    pcs: [...pcs([194, 566], 198), ...pcs([194, 566], 534)],
    belt: { y: 894, k: 0.39, x0: 84, seat: [0.5, 5, 1.25, 5.75], pack: [0, 2, 1, 3] },
  },
};
