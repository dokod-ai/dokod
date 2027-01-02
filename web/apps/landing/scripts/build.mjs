import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, relative, resolve } from 'node:path';
import { blogFiles } from './blog.mjs';
import { build } from 'esbuild';
import { dictionaryFile } from '../src/landing/i18n/registry.ts';
import { LOCALE_PAGES_MANIFEST_PATH, localePagesManifest, renderLocalePages } from '../src/prerender/localePages.ts';

const appRoot = resolve(import.meta.dirname, '..');
const source = resolve(appRoot, 'src/landing');
const appOrigin = process.env.DOKOD_APP_ORIGIN;
if (appOrigin !== undefined && (!appOrigin.startsWith('https://') || new URL(appOrigin).origin !== appOrigin)) {
  throw new Error('DOKOD_APP_ORIGIN must be an HTTPS origin');
}
const distRoot = resolve(appRoot, appOrigin ? 'output/landing' : 'dist');
const output = resolve(distRoot, 'landing');
const tsc = resolve(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin/tsc');

/** Public URL of the built file that came from `name`, a path under src/landing. */
function urlOf(result, name) {
  const wanted = resolve(source, name);
  for (const [file, { entryPoint, inputs }] of Object.entries(result.metafile.outputs)) {
    const from = entryPoint ?? (file.endsWith('.woff2') ? Object.keys(inputs)[0] : undefined);
    if (from && resolve(from) === wanted) return `/landing/${relative(output, resolve(file)).replace(/\\/g, '/')}`;
  }
  throw new Error(`Expected built output for ${name}`);
}

/** Public URLs of the script built from `name` and of every chunk it imports up front. */
function scriptUrls(result, name) {
  const { outputs } = result.metafile;
  const wanted = resolve(source, name);
  const files = new Set(Object.keys(outputs).filter(file => outputs[file].entryPoint && resolve(outputs[file].entryPoint) === wanted));
  for (const file of files) {
    for (const { kind, path } of outputs[file].imports) if (kind === 'import-statement') files.add(path);
  }
  return [...files].map(file => `/landing/${relative(output, resolve(file)).replace(/\\/g, '/')}`);
}

function minifyHtmlSafe(html) {
  // Strip HTML comments (keep conditional comments if any) and inter-line tag indentation
  // without touching inline spaces between sibling inline elements or <pre>/<code> content.
  const preserved = [];
  let out = html.replace(/<(pre|code|style|script)\b[\s\S]*?<\/\1>/gi, (match) => {
    const token = `__PRESERVE_${preserved.length}__`;
    preserved.push(match);
    return token;
  });
  out = out
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/>\s*\n\s*</g, '><')
    .replace(/\n\s+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  for (let i = 0; i < preserved.length; i++) {
    out = out.replace(`__PRESERVE_${i}__`, () => preserved[i]);
  }
  return out + '\n';
}

await rm(distRoot, { recursive: true, force: true });
execFileSync(process.execPath, [tsc, '-p', '.', '--noEmit', '--pretty', 'false'], {
  cwd: appRoot,
  stdio: 'inherit',
});

await mkdir(resolve(output, 'assets'), { recursive: true });
await mkdir(resolve(output, 'fonts'), { recursive: true });

// 1. Bundle, minify and content-hash the page and blog styles, with the page fonts they load
const cssResult = await build({
  entryPoints: ['styles/index.css', 'blog.css'].map(name => resolve(source, name)),
  outdir: output,
  entryNames: 'assets/[name]-[hash]',
  assetNames: 'assets/[name]-[hash]',
  publicPath: '/landing',
  loader: { '.woff2': 'file' },
  bundle: true,
  charset: 'utf8',
  minify: true,
  legalComments: 'none',
  metafile: true,
});
const cssUrl = urlOf(cssResult, 'styles/index.css');

await cp(resolve(source, 'fonts/LICENSE.txt'), resolve(output, 'fonts/LICENSE.txt'));

// 2. Bundle, code-split (one chunk per locale dictionary), and minify the page scripts as ESM.
//    The blog script is a build of its own: sharing chunks would cost the homepage a round trip.
const bundle = (name, entryNames) => build({
  entryPoints: [resolve(source, name)],
  outdir: output,
  entryNames,
  chunkNames: 'assets/[name]-[hash]',
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  loader: { '.png': 'dataurl', '.svg': 'dataurl' },
  charset: 'utf8',
  minify: true,
  legalComments: 'none',
  metafile: true,
});
const [jsResult, blogJs] = await Promise.all([
  bundle('main.mjs', 'assets/landing-[hash]'),
  bundle('blog.mjs', 'assets/blog-[hash]'),
]);
const jsUrl = urlOf(jsResult, 'main.mjs');

// 3. Rewrite index.html with hashed immutable URLs
let html = (await readFile(resolve(source, 'index.html'), 'utf8')).replace('src="/landing/main.mjs"', `src="${jsUrl}"`);
if (appOrigin) {
  html = html
    .replace('</head>', `<link rel="dns-prefetch" href="${appOrigin}" /><link rel="preconnect" href="${appOrigin}" /></head>`);
}

// 4. Prerender one page per locale (English stays /landing/index.html) plus the manifest the
//    edge Worker resolves them from. The script tag sits at the end of the page and only then
//    leads to its chunks and the dictionary, so each page preloads them all. Preload only the
//    small heading subsets.
const titleFonts = { 'zh-CN': 'GlowSansSC-Medium', 'zh-TW': 'BoboheiTC', ja: 'BoboheiJP', ru: 'BoboheiRU', ko: 'BlackHanSans' };
for (const { code, path, html: page } of renderLocalePages(html)) {
  const latinFont = ['en', 'zh-CN'].includes(code) ? 'PlusJakartaSans' : 'Bricolage';
  const head = [
    `<link rel="stylesheet" href="${cssUrl}" />`,
    ...[code !== 'ru' && latinFont, titleFonts[code]].filter(Boolean).map(name =>
      `<link rel="preload" href="${urlOf(cssResult, `fonts/${name}.woff2`)}" as="font" type="font/woff2" crossorigin />`),
    ...[...new Set([...scriptUrls(jsResult, 'main.mjs'), ...scriptUrls(jsResult, dictionaryFile(code))])].map(url => `<link rel="modulepreload" href="${url}" />`),
  ].join('');
  const file = resolve(distRoot, `.${path}`);
  await mkdir(dirname(file), { recursive: true });
  const routed = appOrigin ? page.replaceAll('href="/workbench/"', `href="${appOrigin}/"`) : page;
  await writeFile(file, minifyHtmlSafe(routed.replace('<link rel="stylesheet" href="/landing/styles/index.css">', head)));
}
const manifest = localePagesManifest();
await writeFile(resolve(distRoot, `.${LOCALE_PAGES_MANIFEST_PATH}`), `${JSON.stringify(manifest)}\n`);
const blogPages = await blogFiles({
  stylesheet: urlOf(cssResult, 'blog.css'),
  script: urlOf(blogJs, 'blog.mjs'),
  fonts: ['PlusJakartaSans', 'GlowSansSC-Medium'].map(name => urlOf(cssResult, `fonts/${name}.woff2`)),
  appOrigin,
});
for (const [path, content] of blogPages) {
  const file = resolve(distRoot, `.${path}`);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, path.endsWith('.html') ? minifyHtmlSafe(content) : content);
}
await cp(resolve(source, 'blog-figures'), resolve(output, 'blog-figures'), { recursive: true });
for (const asset of ['og-image.png', 'qr-android.jpg', 'qr-ios.jpg']) {
  await cp(resolve(source, asset), resolve(output, asset));
}

if (appOrigin) {
  await writeFile(resolve(distRoot, 'robots.txt'), 'User-agent: *\nAllow: /\nSitemap: https://dokod.ai/sitemap.xml\n');
}
