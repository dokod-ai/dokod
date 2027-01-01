/* 官网和博客的上报：访客、点击、Core Web Vitals 及运行期全局稳定性。没配置 DataFinder 时什么都不做。
   这里不存 cookie，也不写本地存储：每打开一页算一位新访客，来源只靠链接上的参数往后带 */
import {
  attributionProperties,
  createTelemetryReporter,
  createWebId,
  normalizeTelemetryCode,
  parseDataFinderConfig,
  readAttribution,
  withAttribution,
} from '@dokod/telemetry';

/* 按钮在页面的哪一块，和定价页、订单里记的来源是同一套名字。弹窗在页面最外层，要先认 */
const SPOTS = [
  ['#desktop', 'landing_download'],
  ['#menu', 'landing_menu'],
  ['header', 'landing_nav'],
  ['.hero', 'landing_hero'],
  ['footer', 'landing_footer'],
];
export const spotOf = (node, blog) => SPOTS.find(([where]) => node.closest(where))?.[1] ?? (blog ? 'blog' : 'landing_section');

/* 点了会往下走一步的东西；其余的点击不管 */
export const targetOf = (node, site) => {
  if (node.matches('button')) return node.getAttribute('popovertarget') === 'desktop' && !node.matches('.dismiss') ? 'download_dialog' : null;
  if (node.matches('[data-enter]')) return 'workbench';
  const { origin, pathname } = new URL(node.href, site);
  if (origin !== new URL(site).origin) return null;
  if (pathname.startsWith('/download/')) return 'download';
  if (/^\/pricing\/?$/.test(pathname)) return 'pricing';
  return null;
};

const INP_EVENTS = new Set(['click', 'keydown', 'pointerdown', 'pointerup']);
const CSP_DIRECTIVES = new Set([
  'script-src', 'script-src-elem', 'style-src', 'style-src-elem', 'img-src',
  'connect-src', 'font-src', 'frame-src', 'media-src', 'worker-src', 'default-src',
]);
const IGNORED_CSP = ['chrome-extension:', 'moz-extension:', 'safari-extension:', 'safari-web-extension:', 'about:'];
const CSP_KEYWORDS = new Set(['inline', 'eval', 'wasm-eval', 'data', 'blob', 'self', 'filesystem']);
const STACK_LINE_RE = /^\s*(?:at\s|[^@\s]*@)/;
const STACK_RE = /(https?:\/\/[^\s)>"']+):(\d+):(\d+)/;
const SCRIPT_EXT_RE = /\.(?:m?js|cjs|tsx?)$/i;

const fnv1aHex = input => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};

const stripHash = pathname =>
  pathname
    .replace(/-(?:(?=[A-Za-z0-9_]*[0-9A-Z_])[A-Za-z0-9_]{6,16}|[a-f0-9]{8,16})(?=\.[a-z0-9]+$)/, '')
    .replace(/\.[a-f0-9]{8,16}(?=\.[a-z0-9]+$)/i, '');

const sanitizeAsset = (rawUrl, origin) => {
  if (!rawUrl) return { assetPath: 'unknown', sameOrigin: false };
  try {
    const parsed = new URL(rawUrl, origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { assetPath: parsed.protocol.replace(/:$/, '') || 'unknown', sameOrigin: false };
    }
    if (parsed.origin === origin) {
      const apiPrefix = /^\/(v1|api)\//.exec(parsed.pathname)?.[1];
      if (apiPrefix) return { assetPath: `/${apiPrefix}/*`, sameOrigin: true };
      return { assetPath: (stripHash(parsed.pathname) || '/').slice(0, 128), sameOrigin: true };
    }
    return { assetPath: (parsed.host || 'external').slice(0, 128), sameOrigin: false };
  } catch {
    return { assetPath: 'unknown', sameOrigin: false };
  }
};

const sanitizeFrame = (rawUrl, line, col, origin) => {
  try {
    const parsed = new URL(rawUrl, origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    if (parsed.origin === origin) {
      const stripped = stripHash(parsed.pathname);
      const file = SCRIPT_EXT_RE.test(stripped) ? (stripped.split('/').pop() || 'index.js') : 'inline';
      const l = Number(line), c = Number(col);
      const pos = Number.isFinite(l) && l > 0 ? `:${l}${Number.isFinite(c) && c > 0 ? `:${c}` : ''}` : '';
      return `${file}${pos}`.slice(0, 96);
    }
    return parsed.host ? `external:${parsed.host}`.slice(0, 96) : 'external';
  } catch {
    return undefined;
  }
};

const topFrameOf = (error, origin, filename, lineno, colno) => {
  if (filename) {
    const direct = sanitizeFrame(filename, lineno, colno, origin);
    if (direct) return direct;
  }
  const stack = error && typeof error === 'object' && typeof error.stack === 'string' ? error.stack : '';
  let ext;
  for (const line of stack.split('\n')) {
    if (!STACK_LINE_RE.test(line)) continue;
    const m = STACK_RE.exec(line);
    if (!m) continue;
    const frame = sanitizeFrame(m[1], m[2], m[3], origin);
    if (!frame) continue;
    if (!frame.startsWith('external:')) return frame;
    ext ??= frame;
  }
  return ext;
};

const classifyElement = el => {
  const tag = el?.tagName?.toUpperCase();
  if (!tag) return 'other';
  if (tag === 'IMG' || tag === 'IMAGE') return 'img';
  if (tag === 'SVG') return 'svg';
  if (tag === 'CANVAS') return 'canvas';
  if (tag === 'VIDEO') return 'video';
  if (/^(P|H[1-6]|SPAN|DIV|A|LI|BLOCKQUOTE|PRE|CODE|LABEL|STRONG|EM|SECTION|ARTICLE|MAIN|HEADER|BUTTON)$/.test(tag)) return 'text';
  return 'other';
};

const roundMs = value => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : undefined);

const sanitizeCspOrigin = (rawUri, origin) => {
  const raw = (rawUri ?? '').trim();
  if (!raw) return 'unknown';
  const lower = raw.toLowerCase();
  if (IGNORED_CSP.some(p => lower.startsWith(p))) return null;
  if (CSP_KEYWORDS.has(lower)) return lower;
  if (lower.startsWith('data:')) return 'data';
  if (lower.startsWith('blob:')) return 'blob';
  try {
    const parsed = new URL(raw, origin);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin === origin ? 'self' : `${parsed.protocol}//${parsed.host}`.slice(0, 128);
    }
    return normalizeTelemetryCode(parsed.protocol.replace(/:$/, '')) ?? 'unknown';
  } catch {
    return 'unknown';
  }
};

const resourceOf = target => {
  if (!target || typeof target !== 'object' || !('tagName' in target)) return null;
  const tag = String(target.tagName || '').toUpperCase();
  if (tag === 'SCRIPT') return target.src ? { kind: 'script', url: target.src } : null;
  if (tag === 'LINK') {
    const rel = String(target.rel || '').toLowerCase();
    if (!target.href) return null;
    if (rel === 'stylesheet') return { kind: 'style', url: target.href };
    if (rel === 'modulepreload') return { kind: 'js_chunk', url: target.href };
    return null;
  }
  if (tag === 'IMG') return target.src ? { kind: 'img', url: target.src } : null;
  if (tag === 'AUDIO' || tag === 'VIDEO') return target.src ? { kind: 'media', url: target.src } : null;
  return null;
};

const installSiteObservers = (reporter, baseMeta) => {
  const origin = location.origin;
  let errorCount = 0, assetCount = 0, imgAssetCount = 0, cspCount = 0;
  const errorDedup = new Map(), assetDedup = new Set(), cspDedup = new Set();

  let vitalsEmitted = false;
  let wasHidden = document.visibilityState === 'hidden';
  let lcpMs, lcpElementType, lcpFinalized = wasHidden;
  let clsValue, clsSession = 0, clsStart = 0, clsPrevEnd = 0;
  let interactionCount = 0;
  let firstInput;
  const byId = new Map();
  const topInp = [];
  const observers = [];

  const observe = (init, cb) => {
    if (typeof PerformanceObserver === 'undefined') return;
    try {
      const obs = new PerformanceObserver(list => cb(list.getEntries()));
      obs.observe(init);
      observers.push(obs);
    } catch {
      /* Unsupported entry type. */
    }
  };

  observe({ type: 'largest-contentful-paint', buffered: true }, entries => {
    if (lcpFinalized) return;
    for (const e of entries) {
      if (Number.isFinite(e.startTime) && e.startTime >= 0) {
        lcpMs = Math.round(e.startTime);
        lcpElementType = classifyElement(e.element);
      }
    }
  });

  observe({ type: 'layout-shift', buffered: true }, entries => {
    for (const e of entries) {
      if (e.hadRecentInput || typeof e.value !== 'number' || !Number.isFinite(e.value)) continue;
      if (clsValue === undefined) clsValue = 0;
      const end = e.startTime + e.duration;
      if (clsSession > 0 && e.startTime - clsPrevEnd <= 1000 && end - clsStart <= 5000) clsSession += e.value;
      else {
        clsSession = e.value;
        clsStart = e.startTime;
      }
      clsPrevEnd = end;
      if (clsSession > clsValue) clsValue = clsSession;
    }
  });

  observe({ type: 'first-input', buffered: true }, entries => {
    const e = entries[0];
    if (!e || !Number.isFinite(e.duration)) return;
    const name = String(e.name).toLowerCase();
    firstInput = { duration: Math.round(e.duration), eventType: INP_EVENTS.has(name) ? name : 'other' };
  });

  observe({ type: 'event', buffered: true, durationThreshold: 40 }, entries => {
    for (const e of entries) {
      const id = e.interactionId;
      if (!id || id <= 0 || !Number.isFinite(e.duration)) continue;
      const duration = Math.round(e.duration);
      const eventType = INP_EVENTS.has(String(e.name).toLowerCase()) ? String(e.name).toLowerCase() : 'other';
      const prev = byId.get(id);
      if (!prev) {
        interactionCount += 1;
        if (byId.size >= 512) byId.delete(byId.keys().next().value);
        byId.set(id, { duration, eventType });
      } else if (duration > prev.duration) {
        prev.duration = duration;
        prev.eventType = eventType;
      } else continue;
      const idx = topInp.findIndex(item => item.id === id);
      if (idx >= 0) topInp[idx] = { id, duration, eventType };
      else if (topInp.length < 10 || duration > topInp[topInp.length - 1].duration) topInp.push({ id, duration, eventType });
      topInp.sort((a, b) => b.duration - a.duration);
      if (topInp.length > 10) topInp.length = 10;
    }
  });

  const finalizeLcp = () => { lcpFinalized = true; };
  addEventListener('pointerdown', finalizeLcp, { once: true, capture: true });
  addEventListener('keydown', finalizeLcp, { once: true, capture: true });

  const emitVitals = trigger => {
    if (vitalsEmitted) return;
    vitalsEmitted = true;
    lcpFinalized = true;
    const perf = typeof performance !== 'undefined' ? performance : undefined;
    const nav = perf?.getEntriesByType?.('navigation')?.[0];
    const fcpMs = roundMs(perf?.getEntriesByName?.('first-contentful-paint', 'paint')?.[0]?.startTime);
    const ttfbMs = roundMs(nav?.responseStart);
    const cls = clsValue === undefined ? undefined : Math.round(clsValue * 10000) / 10000;
    let inpMs, inpEventType;
    const perfInteractionCount = typeof perf?.interactionCount === 'number' ? perf.interactionCount : 0;
    const totalInteractions = Math.max(interactionCount, perfInteractionCount, firstInput ? 1 : 0);
    if (topInp.length > 0) {
      const picked = topInp[Math.min(topInp.length - 1, Math.floor(totalInteractions / 50))];
      inpMs = picked.duration;
      inpEventType = picked.eventType;
    } else if (firstInput) {
      inpMs = firstInput.duration;
      inpEventType = firstInput.eventType;
    }
    for (const obs of observers) {
      try { obs.disconnect(); } catch { /* ignore */ }
    }
    observers.length = 0;
    if (lcpMs === undefined && inpMs === undefined && cls === undefined && fcpMs === undefined && ttfbMs === undefined) return;
    reporter.track('dokod.site.vitals', {
      ...baseMeta(),
      lcp_ms: lcpMs,
      lcp_element_type: lcpMs !== undefined ? lcpElementType : undefined,
      inp_ms: inpMs,
      inp_event_type: inpEventType,
      inp_interactions: totalInteractions > 0 ? totalInteractions : undefined,
      cls,
      fcp_ms: fcpMs,
      ttfb_ms: ttfbMs,
      navigation_type: nav?.type,
      network_type: typeof navigator !== 'undefined' ? navigator.connection?.effectiveType : undefined,
      was_hidden: wasHidden,
      trigger,
    });
  };

  const reportError = (source, error, filename, lineno, colno, errorCode) => {
    if (errorCount >= 20) return;
    if (source === 'unhandled_rejection' && error && typeof error === 'object' && error.name === 'AbortError') return;
    const errorName =
      error && typeof error === 'object' && typeof error.name === 'string'
        ? (normalizeTelemetryCode(error.name) ?? 'error')
        : typeof error === 'string' ? 'string_error' : 'unknown';
    const topFrame = topFrameOf(error, origin, filename, lineno, colno);
    const code = normalizeTelemetryCode(errorCode);
    const fingerprint = fnv1aHex(`${source}|runtime|${errorName}|${topFrame ?? code ?? 'none'}`);
    const now = Date.now();
    const prev = errorDedup.get(fingerprint);
    let repeatCount = 1;
    if (prev && now - prev.at < 60_000) {
      prev.skipped += 1;
      return;
    }
    if (prev) repeatCount = prev.skipped + 1;
    if (!prev && errorDedup.size >= 512) errorDedup.delete(errorDedup.keys().next().value);
    errorDedup.set(fingerprint, { at: now, skipped: 0 });
    errorCount += 1;
    reporter.track('dokod.site.error', {
      ...baseMeta(),
      source,
      phase: 'runtime',
      error_kind: 'runtime',
      error_name: errorName,
      error_code: code,
      top_frame: topFrame,
      fingerprint,
      repeat_count: repeatCount,
      was_hidden: document.visibilityState === 'hidden',
      online: typeof navigator === 'undefined' || navigator.onLine !== false,
    });
  };

  addEventListener('error', event => {
    if (event.target && event.target !== window) {
      const resource = resourceOf(event.target);
      if (!resource || /^(?:data|blob):/i.test(resource.url)) return;
      if (assetCount >= 15 || (resource.kind === 'img' && imgAssetCount >= 5)) return;
      const { assetPath, sameOrigin } = sanitizeAsset(resource.url, origin);
      const key = `${resource.kind}|${assetPath}|failed`;
      if (assetDedup.has(key)) return;
      assetDedup.add(key);
      assetCount += 1;
      if (resource.kind === 'img') imgAssetCount += 1;
      const entries = typeof performance !== 'undefined' ? performance.getEntriesByName?.(resource.url, 'resource') : undefined;
      const httpStatus = Number.isFinite(entries?.[entries.length - 1]?.responseStatus) ? entries[entries.length - 1].responseStatus : 0;
      reporter.track('dokod.site.asset_error', {
        ...baseMeta(),
        asset_kind: resource.kind,
        phase: 'runtime',
        outcome: 'failed',
        retry_count: 0,
        http_status: httpStatus,
        same_origin: sameOrigin,
        asset_path: assetPath,
        online: typeof navigator === 'undefined' || navigator.onLine !== false,
      });
      return;
    }
    const crossOrigin = event.message === 'Script error.' && !event.error;
    reportError('window_error', event.error, event.filename, event.lineno, event.colno, crossOrigin ? 'script_error_cross_origin' : undefined);
  }, true);

  addEventListener('unhandledrejection', event => {
    reportError('unhandled_rejection', event.reason);
  });

  document.addEventListener('securitypolicyviolation', event => {
    if (cspCount >= 10) return;
    const blockedOrigin = sanitizeCspOrigin(event.blockedURI, origin);
    if (blockedOrigin === null) return;
    const rawDir = String(event.effectiveDirective || '').trim().toLowerCase();
    const directive = CSP_DIRECTIVES.has(rawDir) ? rawDir : 'other';
    const key = `${directive}|${blockedOrigin}`;
    if (cspDedup.has(key)) return;
    cspDedup.add(key);
    cspCount += 1;
    let sameOriginSource = false;
    if (event.sourceFile) {
      try { sameOriginSource = new URL(event.sourceFile, origin).origin === origin; } catch { /* ignore */ }
    }
    reporter.track('dokod.site.csp_violation', {
      ...baseMeta(),
      directive,
      blocked_origin: blockedOrigin,
      disposition: event.disposition === 'report' ? 'report' : 'enforce',
      same_origin_source: sameOriginSource,
    });
  });

  return {
    onHidden: () => {
      emitVitals('hidden');
      wasHidden = true;
    },
    onPageHide: () => emitVitals('pagehide'),
  };
};

export const start = async () => {
  const response = await fetch('/landing/telemetry.json');
  const config = response.ok ? parseDataFinderConfig(await response.json()) : null;
  if (!config) return;
  const blog = /^\/blog(\/|$)/.test(location.pathname),
    visit = readAttribution(location.href, document.referrer),
    pageMeta = () => ({ page: blog ? 'blog' : 'home', locale: document.documentElement.lang }),
    about = () => ({ ...attributionProperties(visit), ...pageMeta(), page_path: location.pathname });
  const reporter = createTelemetryReporter({
    mode: 'cors',
    credentials: 'omit',
    defaultFlushOptions: { keepalive: true },
    commonProperties: { event_source: 'website', auth_state: 'unknown' },
  });
  reporter.activate({ webId: createWebId(), config });
  reporter.track('dokod.site.page_viewed', about());
  const siteObservers = installSiteObservers(reporter, pageMeta);
  /* 抢在浏览器打开链接之前把来源写上去；中键打开新标签页走 auxclick */
  const click = e => {
    const node = e.target.closest?.('a[href],button');
    const target = node && targetOf(node, location.href);
    if (!target) return;
    const spot = spotOf(node, blog);
    if (target === 'workbench' || target === 'pricing') node.href = withAttribution(node.href, { ...visit, entrySource: 'official_site', entryPoint: spot });
    reporter.track('dokod.site.cta_clicked', { ...about(), entry_point: spot, target });
  };
  addEventListener('click', click, true);
  addEventListener('auxclick', e => e.button === 1 && click(e), true);
  const flush = () => void reporter.flush({ keepalive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    siteObservers.onHidden();
    flush();
  });
  addEventListener('pagehide', () => {
    siteObservers.onPageHide();
    flush();
  });
};
