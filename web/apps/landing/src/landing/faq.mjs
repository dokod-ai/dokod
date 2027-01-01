/* 常见问题左边的小窗：滚到哪一组，哪一行就亮；点哪一行就去哪一组 */
const links = [...document.querySelectorAll('#faq nav a')];
const groupOf = link => document.querySelector(link.hash);
let picked = null,
  /* 点完以后页面停在哪儿，还没停下时是 null */
  rest = null,
  timer = 0;
const mark = link => {
  for (const a of links) a === link ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current');
};
const settle = () => {
  clearTimeout(timer);
  timer = setTimeout(() => (rest = scrollY), 160);
};
const pick = link => {
  if (!link) return;
  picked = link;
  rest = null;
  mark(link);
  settle();
};
const HASH_PREFIX = '#faq-';
let navSeq = Date.now();
let activeParentToken = null;
let lastKnownHash = location.hash;
let suppressNextHashChange = false;
let suppressResetTimer = 0;
let pendingRestoreState = null;
let restoreRaf = 0;
const returnTargets = new Map();
const escapeAttr = value =>
  typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(value)
    : value.replace(/["\\]/g, '\\$&');
const findQuestion = id => {
  if (!id) return null;
  return document.querySelector(`#faq-list details[data-question="${escapeAttr(id)}"]`);
};
const questionIdFromHash = hash => {
  if (!hash || !hash.startsWith(HASH_PREFIX)) return null;
  try {
    const id = decodeURIComponent(hash.slice(HASH_PREFIX.length));
    return findQuestion(id) ? id : null;
  } catch {
    return null;
  }
};
const clearPendingRestore = () => {
  pendingRestoreState = null;
  if (restoreRaf) {
    cancelAnimationFrame(restoreRaf);
    restoreRaf = 0;
  }
};
const resolveTriggerElement = state => {
  if (!state || typeof state !== 'object') return null;
  const token = typeof state.faqReturnToken === 'number' ? state.faqReturnToken : null;
  const cached = token !== null ? returnTargets.get(token) : null;
  if (cached && cached.isConnected) return cached;
  const allTriggers = [...document.querySelectorAll('[data-faq]')];
  if (typeof state.faqTriggerIndex === 'number') {
    const byIndex = allTriggers[state.faqTriggerIndex];
    if (byIndex instanceof HTMLElement && (!state.faqTriggerFaq || byIndex.dataset.faq === state.faqTriggerFaq)) {
      return byIndex;
    }
  }
  if (typeof state.faqTriggerFaq === 'string' && state.faqTriggerFaq) {
    const byFaq = document.querySelector(`[data-faq="${escapeAttr(state.faqTriggerFaq)}"]`);
    if (byFaq instanceof HTMLElement) return byFaq;
  }
  return null;
};
const applyDeparture = state => {
  const returnY = state && typeof state === 'object' ? state.faqReturnY : null;
  if (typeof returnY !== 'number') return false;
  picked = null;
  window.scrollTo({ top: returnY, behavior: 'instant' });
  const triggerEl = resolveTriggerElement(state);
  if (triggerEl && triggerEl.isConnected) {
    triggerEl.focus({ preventScroll: true });
  } else if (
    document.activeElement instanceof HTMLElement &&
    document.querySelector('#faq')?.contains(document.activeElement)
  ) {
    document.activeElement.blur();
  }
  return true;
};
const restoreDeparture = (state, { deferForAnchor = false } = {}) => {
  if (!applyDeparture(state)) return false;
  clearPendingRestore();
  if (deferForAnchor) {
    pendingRestoreState = state;
    restoreRaf = requestAnimationFrame(() => {
      restoreRaf = 0;
      if (pendingRestoreState !== state) return;
      applyDeparture(state);
      restoreRaf = requestAnimationFrame(() => {
        restoreRaf = 0;
        if (pendingRestoreState !== state) return;
        applyDeparture(state);
        pendingRestoreState = null;
      });
    });
  }
  return true;
};
/* 打开指定问题并滚动定位，复用 .qs / details 的 scroll-margin-top 与左侧分组高亮 */
export const open = (id, { recordHistory = false, trigger = null } = {}) => {
  const item = findQuestion(id);
  if (!item) return null;
  clearPendingRestore();
  suppressNextHashChange = false;
  clearTimeout(suppressResetTimer);
  if (recordHistory && typeof history !== 'undefined') {
    const targetHash = `${HASH_PREFIX}${encodeURIComponent(id)}`;
    const triggerEl =
      trigger instanceof HTMLElement
        ? trigger
        : document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    try {
      const prevState = history.state && typeof history.state === 'object' ? history.state : {};
      const returnToken = ++navSeq;
      const triggerIndex = triggerEl ? [...document.querySelectorAll('[data-faq]')].indexOf(triggerEl) : -1;
      if (triggerEl) returnTargets.set(returnToken, triggerEl);
      history.replaceState(
        {
          ...prevState,
          faqReturnY: scrollY,
          faqReturnToken: returnToken,
          faqTriggerFaq: triggerEl?.dataset?.faq ?? null,
          faqTriggerIndex: triggerIndex >= 0 ? triggerIndex : null,
        },
        '',
      );
      history.pushState({ faqQuestion: id, faqParentToken: returnToken }, '', targetHash);
      activeParentToken = returnToken;
      lastKnownHash = targetHash;
    } catch {
      // Ignore restricted history origins.
    }
  }
  item.open = true;
  const group = item.closest('.qs');
  if (group?.id) pick(links.find(a => a.hash === `#${group.id}`));
  item.scrollIntoView({ block: 'start' });
  item.querySelector('summary')?.focus({ preventScroll: true });
  return item;
};
/* 屏幕附近没有问答时不用量。main.mjs 滚动时每帧叫一次 */
let near = false;
export const scroll = () => {
  if (near) sync();
};
const sync = () => {
  /* 屏幕很高时末组滚不到顶，点了它也要一直亮着，直到访客自己再滚 */
  if (picked) {
    if (rest === null) return settle();
    if (Math.abs(scrollY - rest) < 4) return;
    picked = null;
  }
  const line = Math.min(200, innerHeight / 3);
  mark(links.findLast(a => groupOf(a).getBoundingClientRect().top <= line) ?? links[0]);
};
export const start = () => {
  for (const a of links)
    a.addEventListener('click', e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      clearPendingRestore();
      pick(a);
    });
  const jump = e => {
    const trigger = e.target.closest?.('[data-faq]');
    if (!trigger) return;
    e.preventDefault();
    e.stopPropagation();
    open(trigger.dataset.faq, { recordHistory: true, trigger });
  };
  document.addEventListener(
    'click',
    e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      jump(e);
    },
    true,
  );
  document.addEventListener(
    'keydown',
    e => {
      if (e.key !== 'Enter') return;
      jump(e);
    },
    true,
  );
  const syncFromHash = () => {
    const qId = questionIdFromHash(location.hash);
    if (!qId) return false;
    open(qId);
    return true;
  };
  lastKnownHash = location.hash;
  if (typeof history !== 'undefined' && history.state && typeof history.state === 'object') {
    if (typeof history.state.faqParentToken === 'number') {
      activeParentToken = history.state.faqParentToken;
    }
  }
  syncFromHash();
  window.addEventListener('popstate', e => {
    const st = e.state && typeof e.state === 'object' ? e.state : null;
    const hashChanged = location.hash !== lastKnownHash;
    lastKnownHash = location.hash;
    if (
      st &&
      typeof st.faqReturnY === 'number' &&
      activeParentToken !== null &&
      st.faqReturnToken === activeParentToken
    ) {
      activeParentToken = typeof st.faqParentToken === 'number' ? st.faqParentToken : null;
      if (hashChanged) {
        suppressNextHashChange = true;
        clearTimeout(suppressResetTimer);
        suppressResetTimer = setTimeout(() => (suppressNextHashChange = false), 0);
      }
      restoreDeparture(st, { deferForAnchor: hashChanged || Boolean(location.hash) });
      return;
    }
    clearPendingRestore();
    activeParentToken = typeof st?.faqParentToken === 'number' ? st.faqParentToken : null;
    if (syncFromHash()) return;
    restoreDeparture(st, { deferForAnchor: hashChanged || Boolean(location.hash) });
  });
  window.addEventListener('hashchange', () => {
    lastKnownHash = location.hash;
    if (suppressNextHashChange) {
      suppressNextHashChange = false;
      clearTimeout(suppressResetTimer);
      if (pendingRestoreState) {
        restoreDeparture(pendingRestoreState, { deferForAnchor: true });
      }
      return;
    }
    clearPendingRestore();
    syncFromHash();
  });
  new IntersectionObserver(
    ([entry]) => {
      near = entry.isIntersecting;
      sync();
    },
    { rootMargin: '50% 0px' },
  ).observe(document.querySelector('#faq'));
};
