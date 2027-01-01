/* 「云端本地都好用」三张卡的配图。静态画，没有动画；main.mjs 快滚到时才下载。
   词条由 main.mjs 传进来：这里自己去引用的话，首屏要多下载一个文件。
   画布 380×226，颜色跟着卡片走的部分在 tech.css */

const svg = inner => `<svg viewBox="0 0 380 226" aria-hidden="true">${inner}</svg>`;
const at = (x, y, inner) => `<g transform="translate(${x} ${y})">${inner}</g>`;
const label = (x, y, words) => `<text class="tag" x="${x}" y="${y}">${words}</text>`;
const icon = inner => `<svg viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;

/* 算力、存储、运行时、网络、画面 */
const LAYERS = [
  `<path d="M-9-20v40M0-20v40M9-20v40M-20-9h40M-20 0h40M-20 9h40"/>
   <rect x="-15" y="-15" width="30" height="30" rx="5" fill="#93b7fa"/>
   <rect x="-9" y="-9" width="18" height="18" rx="2.6" fill="#fff"/>
   <path d="M-4-4h4M-4-4v4" stroke="#5582d9"/>`,
  `<path d="M-16-12V12a16 6 0 0 0 32 0V-12Z" fill="#a3c1fc"/>
   <path d="M-16-12v14a16 6 0 0 0 32 0v-14" fill="#fff"/>
   <path d="M-16-7v1a16 6 0 0 0 32 0v-1" fill="#edf5ff"/>
   <ellipse cy="-12" rx="16" ry="6.4" fill="#fff"/>
   <path d="M8 2h.5M8 10h.5" stroke-width="2.8"/>`,
  `<rect x="-19" y="-15" width="38" height="30" rx="5" fill="#fff"/>
   <path d="M-19-7h38v-3q0-5-5-5h-28q-5 0-5 5Z" fill="#9cbafa"/>
   <path d="M-13-11h.1m4.3 0h.1" stroke-width="2.2"/>
   <path d="M-10-1l5 5-5 5M0 8H8" stroke="#3764bf" stroke-width="2.2"/>`,
  `<circle r="18" fill="#fff"/>
   <ellipse rx="8.5" ry="18" fill="#c8dcff"/>
   <path d="M-15-9Q0-5 15-9M-15 9Q0 5 15 9M-18 0h36"/>
   <circle cx="14" cy="-11" r="4.3" fill="#ffc83d"/>`,
  `<path d="M-6 8l-1 8H7L6 8" fill="#a3c1fc"/>
   <rect x="-20" y="-15" width="40" height="27" rx="4" fill="#fff"/>
   <path d="M-12 17h24"/>
   <path d="M-13 5l8-10 6 7 4-4 7 7" stroke="#4e7bd3" stroke-width="2"/>
   <circle cx="9" cy="-8" r="2.6" fill="#ffc83d" stroke="none"/>`,
];
const cloud = W => {
  const x = i => 44 + i * 73,
    { tuned, layers } = W.tech;
  return svg(
    `<text class="total" x="38" y="91">160<tspan font-size="57" dy="-5">+</tspan></text>` +
      `<g class="tuned">${tuned.map((line, i) => `<text x="211" y="${75 + (i - (tuned.length - 1) / 2) * 24}">${line}</text>`).join('')}</g>` +
      `<g class="pen"><path d="M52 150H331" stroke="#507ac7" stroke-width="2.2"/><path d="M80 146l4 4-4 4m73-8 4 4-4 4m73-8 4 4-4 4m73-8 4 4-4 4" stroke="#507ac7"/>` +
      `${LAYERS.map((art, i) => at(x(i), 150, art)).join('')}</g>` +
      layers.map((name, i) => label(x(i), 195, name)).join(''),
  );
};

/* 三行任务：等人回复、正在做、做完了 */
const JOBS = [
  ['claude', 'Claude Code', '<path d="M6 17H5a2 2 0 0 1-2-2V6q0-2 2-2h14q2 0 2 2v9q0 2-2 2h-7l-6 4z" fill="#ffe09a"/><path d="M8 10.5h.1m3.9 0h.1m3.9 0h.1" stroke-width="2.4"/>'],
  ['codex', 'Codex', '<circle cx="12" cy="12" r="9" stroke="#c9d8f3" stroke-width="3.3"/><path d="M12 3a9 9 0 0 1 8.6 11.8" stroke-width="3.3"/>'],
  ['grok', 'Grok', '<circle cx="12" cy="12" r="10" fill="#26936d" stroke="none"/><path d="M7.4 12l3.2 3.1 6.1-6.4" stroke="#fff" stroke-width="2.5"/>'],
];
const local = W =>
  `<div class="desk" aria-hidden="true"><div class="top"><i></i><i></i><i></i><b>${W.tech.computer}</b>${icon('<rect x="2.3" y="3.6" width="19.4" height="16.8" rx="2.4"/><path d="M8.5 3.6v16.8"/>')}</div>` +
  JOBS.map(([id, name, mark], i) => {
    const [task, status] = W.tech.jobs[i];
    return `<div class="job"><svg viewBox="-52 -52 104 104"><use href="#badge-${id}"/></svg><p>${task}<small>${name}</small></p><span>${icon(mark)}${status}</span></div>`;
  }).join('') +
  '</div>';

/* 64 根细线：从你的电脑出来，八根一束，最后并成一根 */
const threads = () =>
  Array.from({ length: 64 }, (_, n) => {
    const row = Math.floor(n / 8),
      y = 114 + (row - 3.5) * 11.8 + ((n % 8) - 3.5) * 1.05,
      z = (114 + (y - 114) * 0.38).toFixed(2),
      Y = y.toFixed(2);
    return `<path d="M83 ${z}C108 ${z} 103 ${Y} 126 ${Y}H159C198 ${Y} 202 114 243 114" stroke="${['#277f6e', '#53b497', '#1b8d6c', '#339a88'][row % 4]}"/>`;
  }).join('');
const LAPTOP = `<rect x="-31" y="-21" width="62" height="42" rx="4" fill="#c1e9de"/>
  <rect x="-27" y="-17" width="54" height="34" rx="1.5" fill="#fff" stroke-width="1.1"/>
  <path d="M-37 21h74q-1 6-8 6h-58q-7 0-8-6Z" fill="#fff"/>
  <path d="M-5 23.8H5" stroke-width="1.3"/>
  <path d="M-12 9V-8q0-2 2-2h7l3 3h10q2 0 2 2V9Z" fill="#ffdf85" stroke-width="1.5"/>
  <path d="M-12 9l2-12h24L12 9Z" fill="#ffe7a6" stroke-width="1.5"/>`;
const SCREEN = `<path d="M-6 16l-2 11h16l-2-11Z" fill="#96d9c4"/>
  <rect x="-33" y="-23" width="66" height="42" rx="5" fill="#fff"/>
  <path d="M-33 12h66v2q0 5-5 5h-56q-5 0-5-5Z" fill="#c1e9de"/>
  <path d="M-13 27h26"/>
  <path d="M-7 5a5.5 5.5 0 0 1-1.1-10.9A8.2 8.2 0 0 1 8-6.3a5.7 5.7 0 0 1-.4 11.3Z" fill="#8fb4ff" stroke-width="1.55"/>`;
const both = W => {
  const { writes, requests, ends, measured } = W.tech;
  return svg(
    `<g class="formula">` +
      `<text class="num n64" x="61" y="57">64</text><text class="unit u64" x="119" y="54">${writes}</text>` +
      `<path class="pen arr" d="M177 44h31m-8-8 8 8-8 8" stroke="#18745e" stroke-width="2.4"/>` +
      `<text class="num n1" x="239" y="57" text-anchor="end">1</text><text class="unit u1" x="247" y="54">${requests}</text>` +
      `</g>` +
      `<g class="pen"><g stroke-width=".57">${threads()}</g>` +
      `<path d="M239 114H306m-31-6 6 6-6 6" stroke="#178263" stroke-width="3"/>${at(54, 114, LAPTOP)}${at(325, 114, SCREEN)}</g>` +
      `${label(54, 168, ends[0])}${label(325, 168, ends[1])}<text class="how" x="190" y="201">${measured}</text>`,
  );
};

/* 按实测字宽摆好「64 → 1」一行，超宽的短句按比例微缩，不撞箭头也不裁边 */
const fit = () => {
  const tuned = document.querySelector('#pic-cloud .tuned');
  if (tuned) {
    tuned.removeAttribute('transform');
    const b = tuned.getBBox();
    if (b.width > 158) {
      const k = 158 / b.width;
      tuned.setAttribute('transform', `translate(211 75) scale(${k.toFixed(4)}) translate(-211 -75)`);
    }
  }
  const f = document.querySelector('#pic-both .formula');
  if (f) {
    f.removeAttribute('transform');
    const n64 = f.querySelector('.n64'),
      u64 = f.querySelector('.u64'),
      arr = f.querySelector('.arr'),
      n1 = f.querySelector('.n1'),
      u1 = f.querySelector('.u1'),
      w64 = n64.getBBox().width,
      wu64 = u64.getBBox().width,
      w1 = n1.getBBox().width,
      wu1 = u1.getBBox().width;
    if (w64 && w1) {
      const gap = 6,
        pad = 12,
        aw = 28,
        total = w64 + gap + wu64 + pad + aw + pad + w1 + gap + wu1,
        x0 = 190 - total / 2;
      n64.setAttribute('x', x0.toFixed(1));
      u64.setAttribute('x', (x0 + w64 + gap).toFixed(1));
      const ax = x0 + w64 + gap + wu64 + pad;
      arr.setAttribute('d', `M${ax.toFixed(1)} 44h${aw}m-8-8 8 8-8 8`);
      const x1 = ax + aw + pad + w1;
      n1.setAttribute('x', x1.toFixed(1));
      u1.setAttribute('x', (x1 + gap).toFixed(1));
      if (total > 356) {
        const k = 356 / total;
        f.setAttribute('transform', `translate(190 46) scale(${k.toFixed(4)}) translate(-190 -46)`);
      }
    }
  }
  const how = document.querySelector('#pic-both .how');
  if (how) {
    how.removeAttribute('transform');
    const w = how.getBBox().width;
    if (w > 356) {
      const k = 356 / w;
      how.setAttribute('transform', `translate(190 201) scale(${k.toFixed(4)}) translate(-190 -201)`);
    }
  }
};

/* W 是当前语言画面里的字，见 i18n/index.ts */
export const draw = W => {
  for (const [id, art] of Object.entries({ cloud, local, both })) document.getElementById(`pic-${id}`).innerHTML = art(W);
  fit();
  document.fonts?.ready.then(fit);
};
