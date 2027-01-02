/* 博客页：顶栏和首页共用一份，这里只多出分类筛选和文章目录。不预加载工作台 */
import { bindBar } from './bar.mjs';
import { keepWarm, reportVisits } from './enter.mjs';
import { openIn } from './i18n/choice.ts';
const $$ = s => [...document.querySelectorAll(s)];
bindBar(openIn);
keepWarm();
reportVisits();

/* 分类：网址记着选了哪一类，从文章退回来还在原来的分类里 */
const topics = $$('.b-bar nav a');
if (topics.length) {
  const lead = document.querySelector('.b-lead'),
    note = document.querySelector('.b-bar p');
  const idOf = link => new URL(link.href).searchParams.get('topic');
  const show = link => {
    const id = idOf(link);
    for (const a of topics) a === link ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current');
    lead.hidden = !!id;
    for (const row of $$('[data-topic]')) row.hidden = id ? row.dataset.topic !== id : 'lead' in row.dataset;
    note.textContent = link.dataset.note;
  };
  for (const a of topics)
    a.addEventListener('click', e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      history.replaceState(null, '', a.href);
      show(a);
    });
  const syncTopic = () => {
    const asked = new URLSearchParams(location.search).get('topic');
    show(topics.find(a => idOf(a) === asked) ?? topics[0]);
  };
  addEventListener('popstate', syncTopic);
  syncTopic();
}

/* 目录：读到哪一节，哪一行就亮 */
const toc = $$('.b-toc a');
if (toc.length) {
  const heads = toc.map(a => document.querySelector(a.hash));
  let lit = -1,
    due = 0;
  const sync = () => {
    due = 0;
    const at = Math.max(0, heads.findLastIndex(h => h.getBoundingClientRect().top <= 112));
    if (at === lit) return;
    toc[lit]?.removeAttribute('aria-current');
    toc[at].setAttribute('aria-current', 'true');
    lit = at;
  };
  /* 一帧最多量一次，换了节才改页面 */
  const queue = () => (due ||= requestAnimationFrame(sync));
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue);
  sync();
}
