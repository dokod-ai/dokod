import { access, cp, lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileViewerRuntimeAssets } from '../packages/file-viewer/build/runtimeAssets.mjs';
import { punctuationModelFile, writePunctuationModel, writeVoiceInputAssets } from './voice-input-assets.mjs';
import {
  BOOT_PREFETCH_SCRIPT_ID,
  BOOT_REPORT_SCRIPT_ID,
  BOOT_THEME_SCRIPT_ID,
  extractInlineExecutableScripts,
} from '../apps/workbench/boot/inlineBootPrefetch.mjs';

const web = fileURLToPath(new URL('..', import.meta.url));
const target = process.argv[2];
const profiles = {
  app: ['web-app', ['browser-live/dist', 'workbench/output/app']],
  landing: ['web-landing', ['landing/output/landing']],
};
if (!Object.hasOwn(profiles, target)) throw new Error(`Unknown web build: ${target}`);
const [directory, apps] = profiles[target];
const output = resolve(web, '..', 'output', directory);

async function merge(source, dest) {
  for (const item of await readdir(source, { withFileTypes: true })) {
    const from = resolve(source, item.name);
    const to = resolve(dest, item.name);
    if (item.isDirectory()) {
      try {
        const stat = await lstat(to);
        if (!stat.isDirectory()) throw new Error(`Conflicting web asset: ${relative(output, to)}`);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      await mkdir(to, { recursive: true });
      await merge(from, to);
      continue;
    }
    try {
      await access(to);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await cp(from, to);
      continue;
    }
    throw new Error(`Conflicting web asset: ${relative(output, to)}`);
  }
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const app of apps) await merge(resolve(web, 'apps', app), output);
if (target === 'app') {
  const repositoryRoot = resolve(web, '..');
  await writeVoiceInputAssets(repositoryRoot, resolve(output, 'voice-input'));
  await writePunctuationModel(repositoryRoot, resolve(output, 'voice-input'), await punctuationModelFile(repositoryRoot));
}

/**
 * Extracts the minimal two-tier Workbench static asset manifest for the Landing
 * page so the website can warm the browser HTTP cache without coupling to hashed
 * Workbench filenames:
 *   - `boot`: Tier 0 critical entry chunks from the app HTML `<head>`
 *   - `home`: Tier 1 Assistant Home JS/CSS chunks (deduplicated against `boot`)
 *   - `locales`: per-locale core dictionary chunks so Landing only fetches the active locale
 */
async function writeLandingWorkbenchPrefetchManifest() {
  const assets = '/assets/';
  const indexHtml = await readFile(resolve(output, 'index.html'), 'utf8');
  const head = indexHtml.split('</head>')[0] ?? indexHtml;
  const seen = new Set();
  const boot = [];
  const pushAsset = (list, href, as) => {
    if (!href || !href.startsWith(assets) || seen.has(href)) return;
    seen.add(href);
    list.push({ href, as });
  };
  for (const match of head.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/gi)) {
    pushAsset(boot, match[1], 'script');
  }
  for (const match of head.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0];
    const href = /\bhref="([^"]+)"/i.exec(tag)?.[1];
    if (!href) continue;
    const rel = /\brel="([^"]+)"/i.exec(tag)?.[1]?.toLowerCase() ?? '';
    const asAttr = /\bas="([^"]+)"/i.exec(tag)?.[1]?.toLowerCase() ?? '';
    if (rel === 'modulepreload') {
      pushAsset(boot, href, 'script');
    } else if (rel === 'stylesheet') {
      pushAsset(boot, href, 'style');
    } else if (rel === 'preload' && (asAttr === 'font' || asAttr === 'style' || asAttr === 'script')) {
      pushAsset(boot, href, asAttr);
    }
  }

  const bootManifestMatch = /<script\b[^>]*\bid="dokod-boot-manifest"[^>]*>([\s\S]*?)<\/script>/i.exec(indexHtml);
  const bootManifest = bootManifestMatch ? JSON.parse(bootManifestMatch[1]) : {};
  const locales = {};
  if (bootManifest?.locales && typeof bootManifest.locales === 'object') {
    for (const [code, href] of Object.entries(bootManifest.locales)) {
      if (typeof href === 'string' && href.startsWith(assets)) {
        locales[code] = href;
      }
    }
  }
  const home = [];
  const homeSurface = bootManifest?.surfaceAssets?.home;
  if (homeSurface && typeof homeSurface === 'object') {
    for (const href of Array.isArray(homeSurface.css) ? homeSurface.css : []) {
      if (typeof href === 'string') pushAsset(home, href, 'style');
    }
    for (const href of Array.isArray(homeSurface.js) ? homeSurface.js : []) {
      if (typeof href === 'string') pushAsset(home, href, 'script');
    }
  }

  for (const entry of [...boot, ...home]) {
    await access(resolve(output, `.${entry.href}`));
  }
  for (const href of Object.values(locales)) {
    await access(resolve(output, `.${href}`));
  }

  const manifestPath = resolve(output, 'workbench-prefetch.json');
  await writeFile(
    manifestPath,
    `${JSON.stringify({ boot, home, locales })}\n`,
    'utf8',
  );
}
if (target === 'app') await writeLandingWorkbenchPrefetchManifest();

const INLINE_SCRIPT_ALLOWED = new Set(['file-preview.html']);
const REQUIRED_INLINE_SCRIPTS = new Map([
  ['index.html', [BOOT_THEME_SCRIPT_ID, BOOT_REPORT_SCRIPT_ID, BOOT_PREFETCH_SCRIPT_ID]],
]);

const landingLocales = target === 'landing'
  ? JSON.parse(await readFile(resolve(output, 'landing/locales/index.json'), 'utf8'))
  : null;
const landingLocalePagesByPath = new Map(
  (landingLocales?.locales ?? []).map(({ path: localePath, page }) => [localePath, page]),
);

async function check(directory) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, item.name);
    if (item.isDirectory()) { await check(path); continue; }
    if (!path.endsWith('.html')) continue;
    const html = await readFile(path, 'utf8');
    const relPath = relative(output, path).replaceAll('\\', '/');
    if (!INLINE_SCRIPT_ALLOWED.has(relPath)) {
      const requiredIds = new Set(REQUIRED_INLINE_SCRIPTS.get(relPath));
      const inlineScripts = extractInlineExecutableScripts(html);
      for (const script of inlineScripts) {
        if (!requiredIds.delete(script.id)) {
          throw new Error(`Inline executable <script> violates production CSP in ${relPath}: ${script.tag.slice(0, 120)}`);
        }
      }
      if (requiredIds.size > 0) {
        throw new Error(`Missing required inline scripts in ${relPath}: ${[...requiredIds].join(', ')}`);
      }
    }
    for (const [, link] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      if (/^(https?:|mailto:|data:|#)/.test(link)) continue;
      const url = link.replace(/[?#].*$/, '');
      // dokod-web serves the price page on the same domain.
      if (url === '/pricing') continue;
      // The Worker serves /home, localized landing paths (/, /zh/, /ja/, ...) and blog directory indexes.
      const asset = url === '/home' ? '/landing/index.html'
        : landingLocalePagesByPath.get(url)
        ?? (/^\/blog(?:\/[a-z0-9-]+){0,2}$/.test(url) ? url + '/index.html' : url);
      await access(asset.startsWith('/') ? resolve(output, `.${asset}`) : resolve(dirname(path), asset));
    }
  }
}
await check(output);
if (landingLocales) await checkLanding(landingLocales);
if (target === 'app') await checkWorkbench();

async function checkLanding(manifest) {
  // The edge Worker serves each locale page at its canonical URL; each must exist
  // and be rendered in its own locale.
  if (!manifest.locales.some(({ code }) => code === manifest.defaultLocale)) {
    throw new Error('Landing locale pages lack the default locale');
  }
  for (const { code, page } of manifest.locales) {
    const root = /<html\b[^>]*>/i.exec(await readFile(resolve(output, `.${page}`), 'utf8'))?.[0] ?? '';
    if (!root.includes(` lang="${code}"`) || !root.includes(` data-prerendered-locale="${code}"`)) {
      throw new Error(`Landing page ${page} is not prerendered for ${code}`);
    }
  }
}

async function checkWorkbench() {
  await access(resolve(output, 'index.html'));
  await access(resolve(output, 'asset-cache.js'));
  await access(resolve(output, 'browser/live/index.html'));
  // Every renderer URL must resolve to bytes, never the Workbench SPA fallback.
  for (const [name, source] of fileViewerRuntimeAssets()) {
    const built = await readFile(resolve(output, 'file-viewer', name));
    if (!built.equals(await readFile(source))) throw new Error(`Invalid viewer runtime asset: ${name}`);
  }
  for (const name of ['dokod_ooxml_import.js', 'dokod_ooxml_import.wasm', 'dokod_ooxml_calc.js', 'dokod_ooxml_calc.wasm', 'fflate.js']) await access(resolve(output, 'ooxml-convert', name));
  for (const name of ['office-navigation', 'pdf-actions', ...['card','embedded','window'].flatMap(variant=>['plain','audio','document','code'].map(kind=>`chrome-${variant}-${kind}`))]) await access(resolve(output, 'file-viewer/styles', name + '.css'));

  const config = JSON.parse(await readFile(resolve(output, 'web-config.json'), 'utf8'));
  if (new URL(config.accountLoginUrl).protocol !== 'https:') throw new Error('Login requires HTTPS');
  if (typeof config.accountAppId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(config.accountAppId)) {
    throw new Error('web-config.json requires a valid accountAppId for sign-in and the account center');
  }
}

console.log(`Web assets: ${output}`);
