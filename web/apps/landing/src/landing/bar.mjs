/* 顶栏菜单、下载弹窗、换语言，首页和博客共用。不等词条和动画，页面一到就能用 */
const $ = s => document.querySelector(s),
  $$ = s => [...document.querySelectorAll(s)];
const dl = $('#desktop');
/* 弹窗开着时后面的东西都不能操作 */
export const seal = (open = dl.matches(':popover-open')) => {
  for (const x of document.body.children) if (x !== dl) x.inert = open;
};
/* choose(code)：访客选了哪种语言 */
export const bindBar = choose => {
  /* 关之前先放开，焦点才回得到原来的按钮 */
  dl.addEventListener('beforetoggle', e => seal(e.newState === 'open'));
  /* 脚本到之前弹窗可能已经点开了 */
  seal();
  const drop = (button, panel, root, order = () => {}) => {
    const set = v => {
      if (v) order();
      panel.hidden = !v;
      button.setAttribute('aria-expanded', v);
    };
    button.onclick = () => set(panel.hidden);
    addEventListener('pointerdown', e => {
      if (!panel.hidden && !root.contains(e.target)) set(false);
    });
    addEventListener('keydown', e => {
      if (e.key !== 'Escape' || panel.hidden) return;
      set(false);
      button.focus();
    });
    /* 窗口拉宽后按钮收起来了，菜单跟着关 */
    addEventListener('resize', () => {
      if (!panel.hidden && !button.offsetWidth) set(false);
    });
    return set;
  };
  const menu = $('#menu'),
    more = $('.more'),
    setMenu = drop(more, menu, $('#bar'));
  /* 从菜单里打开弹窗，菜单随手收起；弹窗关掉后焦点回到菜单按钮 */
  let back = false;
  menu.addEventListener('click', e => {
    const hit = e.target.closest('a,button');
    if (!hit) return;
    back = hit.hasAttribute('popovertarget');
    setMenu(false);
  });
  dl.addEventListener('toggle', e => {
    if (e.newState === 'open' || !back) return;
    back = false;
    more.focus();
  });
  /* 下载链接复制按钮：只复制完整网址，不触发下载，成功后短暂显示对勾 */
  const copyTimers = new WeakMap();
  dl.addEventListener('click', async e => {
    const btn = e.target.closest?.('[data-copy-url]');
    if (!btn) return;
    const url = new URL(btn.dataset.copyUrl, location.href).href;
    let ok = false;
    try {
      await navigator.clipboard.writeText(url);
      ok = true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      dl.append(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } catch {}
      ta.remove();
    }
    if (!ok) return;
    btn.classList.add('copied');
    clearTimeout(copyTimers.get(btn));
    copyTimers.set(btn, setTimeout(() => btn.classList.remove('copied'), 1600));
  });
  /* 语言菜单：当前语言排第一个，正好盖住按钮 */
  const b = $('#lang'),
    m = $('#langs'),
    root = $('.lang'),
    items = [...m.querySelectorAll('a')],
    setLangs = drop(b, m, root, () =>
      m.append(...items.toSorted((x, y) => y.hasAttribute('aria-current') - x.hasAttribute('aria-current'))),
    );
  root.addEventListener('keydown', e => {
    const list = [...m.querySelectorAll('a')],
      at = list.indexOf(document.activeElement);
    let to;
    if (m.hidden) {
      if (e.key !== 'ArrowDown') return;
      setLangs(true);
      to = m.querySelector('a');
    } else if (e.key === 'ArrowDown') to = list[(at + 1) % list.length];
    else if (e.key === 'ArrowUp') to = list.at(at < 1 ? -1 : at - 1);
    else if (e.key === 'Home') to = list[0];
    else if (e.key === 'End') to = list.at(-1);
    if (!to) return;
    e.preventDefault();
    to.focus();
  });
  root.addEventListener('focusout', e => {
    if (e.relatedTarget && !root.contains(e.relatedTarget)) setLangs(false);
  });
  const picks = $$('[data-pick]');
  for (const s of picks) s.onchange = () => choose(s.value);
  /* 退回上一页时，浏览器会留着选过的那一项 */
  addEventListener('pageshow', () => picks.forEach(s => (s.value = document.documentElement.lang)));
  for (const a of $$('[data-lang]'))
    a.addEventListener('click', e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      if (!m.hidden) b.focus();
      setLangs(false);
      choose(a.dataset.lang);
    });
};
