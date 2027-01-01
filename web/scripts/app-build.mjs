import { cp, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import { copyBrowserToolStyles } from './browser-tool-styles.mjs';

const tsc = resolve(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin/tsc');
const source = resolve('src');
const output = resolve('dist');

await rm(output, { recursive: true, force: true });
execFileSync(process.execPath, [tsc, '-p', '.', '--noEmit', '--pretty', 'false'], { stdio: 'inherit' });
const entryPoints = (await readdir(source, { recursive: true })).filter(path => path.endsWith('.ts') && !path.endsWith('.d.ts') && !path.endsWith('.test.ts')).map(path => resolve(source, path));
await build({ entryPoints, outbase: source, outdir: output, bundle: true, minify: true, format: 'iife', platform: 'browser', target: 'es2022' });
await copyAssets(source, output);
const tool = JSON.parse(await readFile(resolve('package.json'), 'utf8')).name;
if (tool === '@dokod/web-browser-live') {
  await copyBrowserToolStyles(resolve(output, 'browser', 'live'));
}
await assertClassicScripts(output);

async function copyAssets(from, to) {
  await mkdir(to, { recursive: true });
  for (const item of await readdir(from, { withFileTypes: true })) {
    const src = resolve(from, item.name);
    const dest = resolve(to, item.name);
    if (item.isDirectory()) { await copyAssets(src, dest); continue; }
    if (item.name.endsWith('.ts')) continue;
    await cp(src, dest);
  }
}

async function assertClassicScripts(directory) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, item.name);
    if (item.isDirectory()) { await assertClassicScripts(path); continue; }
    if (!path.endsWith('.js')) continue;
    const script = await readFile(path, 'utf8');
    if (/^\s*(import|export)\s/m.test(script)) throw new Error(`${path} must remain a classic script`);
  }
}
