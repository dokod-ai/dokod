import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { start } from './visits.mjs';

const names = ['window', 'document', 'location', 'fetch', 'addEventListener'];
const before = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
afterEach(() =>
  names.forEach((name, i) => (before[i] ? Object.defineProperty(globalThis, name, before[i]) : delete globalThis[name])),
);

const PAGE = `<html lang="zh-CN"><header id="bar"><div id="menu"><button popovertarget="desktop">下载</button></div></header>
  <section class="hero"><a id="enter" data-enter href="https://app.dokod.ai/"><span id="label">在线使用</span></a></section>
  <section class="end"><a id="end" data-enter href="https://app.dokod.ai/">在线使用</a></section>
  <footer><a id="pricing" href="/pricing">定价</a><a id="x" href="https://x.com/">X</a><a id="faq" href="#faq">FAQ</a></footer>
  <div id="desktop"><button class="dismiss" popovertarget="desktop">关</button><a id="mac" href="https://dokod.ai/download/mac">Mac</a></div>`;

async function open(url, config, referrer) {
  const { window } = new JSDOM(PAGE, { url, referrer });
  /* jsdom 不会真的跳转，拦下来免得刷一屏报错 */
  window.addEventListener('click', e => e.preventDefault());
  const events = [];
  const fetch = async (address, init) => {
    if (address === '/landing/telemetry.json') return Response.json(config);
    for (const { user, events: batch } of JSON.parse(init.body)) {
      for (const { event, params } of batch) events.push({ event, user, params: JSON.parse(params) });
    }
    return Response.json({ e: 0 });
  };
  const globals = { window, document: window.document, location: window.location, fetch, addEventListener: window.addEventListener.bind(window) };
  for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: globals[name] });
  await start();
  const at = id => window.document.getElementById(id);
  const click = node => node.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const leave = async () => {
    window.dispatchEvent(new window.Event('pagehide'));
    await new Promise(setImmediate);
    return events;
  };
  return { window, at, click, leave };
}
const config = { appId: 1234, channelDomain: 'https://collector.example.com' };

test('without a DataFinder app nothing is reported and links stay as they are', async () => {
  const { at, click, leave } = await open('https://dokod.ai/?utm_source=x', {});
  click(at('enter'));
  assert.equal(at('enter').href, 'https://app.dokod.ai/');
  assert.deepEqual(await leave(), []);
});

test('a visit and its clicks say where they came from, and links carry it on', async () => {
  const { window, at, click, leave } = await open('https://dokod.ai/zh/?utm_source=x&utm_campaign=launch', config, 'https://news.example.com/item');
  click(at('label'));
  click(at('end'));
  click(at('pricing'));
  click(at('mac'));
  click(window.document.querySelector('#menu button'));
  for (const node of [at('x'), at('faq'), window.document.querySelector('.dismiss')]) click(node);
  const query = 'entrySource=official_site&entryPoint=landing_hero&entryReferrer=news.example.com&utm_source=x&utm_campaign=launch';
  assert.equal(at('enter').href, `https://app.dokod.ai/?${query}`);
  assert.equal(new URL(at('pricing').href).searchParams.get('entryPoint'), 'landing_footer');
  assert.equal(at('mac').href, 'https://dokod.ai/download/mac');
  assert.equal(at('x').href, 'https://x.com/');

  const events = await leave();
  assert.deepEqual(
    events.map(({ event, params }) => [event, params.target, params.entry_point]),
    [
      ['dokod.site.page_viewed', undefined, undefined],
      ['dokod.site.cta_clicked', 'workbench', 'landing_hero'],
      ['dokod.site.cta_clicked', 'workbench', 'landing_section'],
      ['dokod.site.cta_clicked', 'pricing', 'landing_footer'],
      ['dokod.site.cta_clicked', 'download', 'landing_download'],
      ['dokod.site.cta_clicked', 'download_dialog', 'landing_menu'],
    ],
  );
  for (const { params } of events) {
    assert.deepEqual([params.utm_campaign, params.entry_referrer, params.page, params.locale], ['launch', 'news.example.com', 'home', 'zh-CN']);
  }
  assert.equal(window.document.cookie, '', 'the website stores nothing');
});

test('a link in an article is told from the bar around it', async () => {
  const { at, click, leave } = await open('https://dokod.ai/blog/zh/hello', config);
  click(at('end'));
  assert.deepEqual((await leave()).map(({ params }) => [params.page, params.page_path, params.entry_point]), [
    ['blog', '/blog/zh/hello', undefined],
    ['blog', '/blog/zh/hello', 'blog'],
  ]);
});

test('reports site vitals, runtime errors, asset errors, and CSP violations with dedup and sanitization', async () => {
  const origPerf = Object.getOwnPropertyDescriptor(globalThis, 'performance');
  const origPO = Object.getOwnPropertyDescriptor(globalThis, 'PerformanceObserver');
  const callbacks = new Map();
  class FakePO {
    constructor(cb) { this.cb = cb; }
    observe(init) { callbacks.set(init.type, this.cb); }
    disconnect() {}
  }
  Object.defineProperty(globalThis, 'PerformanceObserver', { configurable: true, value: FakePO });
  Object.defineProperty(globalThis, 'performance', {
    configurable: true,
    value: {
      now: () => 500,
      getEntriesByType: type => (type === 'navigation' ? [{ responseStart: 75.2, type: 'navigate' }] : []),
      getEntriesByName: name => (name === 'first-contentful-paint' ? [{ startTime: 160.8 }] : []),
    },
  });
  try {
    const { window, leave } = await open('https://dokod.ai/zh/', config);
    callbacks.get('largest-contentful-paint')?.({ getEntries: () => [{ startTime: 420.4, element: { tagName: 'CANVAS' } }] });
    callbacks.get('layout-shift')?.({ getEntries: () => [{ startTime: 100, duration: 0, value: 0.025, hadRecentInput: false }] });

    // Runtime error (deduplicated)
    const err = new TypeError('secret email a@b.com');
    err.stack = 'TypeError: secret\n    at init (https://dokod.ai/landing/main-a1b2c3d4.mjs:10:5)';
    window.dispatchEvent(Object.assign(new window.Event('unhandledrejection'), { reason: err }));
    window.dispatchEvent(Object.assign(new window.Event('unhandledrejection'), { reason: err }));

    // CSP violation (extension ignored, real violation deduplicated)
    window.document.dispatchEvent(Object.assign(new window.Event('securitypolicyviolation'), {
      blockedURI: 'chrome-extension://abc/inject.js',
      effectiveDirective: 'script-src',
      disposition: 'enforce',
    }));
    window.document.dispatchEvent(Object.assign(new window.Event('securitypolicyviolation'), {
      blockedURI: 'https://evil.example.com/x.js?token=secret',
      effectiveDirective: 'script-src-elem',
      disposition: 'enforce',
      sourceFile: 'https://dokod.ai/landing/main.mjs',
    }));
    window.document.dispatchEvent(Object.assign(new window.Event('securitypolicyviolation'), {
      blockedURI: 'https://evil.example.com/y.js',
      effectiveDirective: 'script-src-elem',
      disposition: 'enforce',
    }));

    const events = await leave();
    assert.deepEqual(events.map(e => e.event), [
      'dokod.site.page_viewed',
      'dokod.site.error',
      'dokod.site.csp_violation',
      'dokod.site.vitals',
    ]);
    assert.equal(events[1].params.error_name, 'typeerror');
    assert.equal(events[1].params.top_frame, 'main.mjs:10:5');
    assert.equal(events[2].params.blocked_origin, 'https://evil.example.com');
    assert.equal(events[2].params.same_origin_source, true);
    assert.equal(events[3].params.lcp_ms, 420);
    assert.equal(events[3].params.lcp_element_type, 'canvas');
    assert.equal(events[3].params.cls, 0.025);
    assert.equal(events[3].params.fcp_ms, 161);
    assert.equal(events[3].params.ttfb_ms, 75);
    assert.doesNotMatch(JSON.stringify(events), /secret|a@b\.com/);
  } finally {
    if (origPerf) Object.defineProperty(globalThis, 'performance', origPerf);
    else delete globalThis.performance;
    if (origPO) Object.defineProperty(globalThis, 'PerformanceObserver', origPO);
    else delete globalThis.PerformanceObserver;
  }
});
