import { base, outDir } from './buildPaths.mjs';
import { buildAnnotationAssets } from '@dokod/webview-annotations/build';
import { writeAssetCacheWorker } from '../asset-cache/build.mjs';
import { cp, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

const app = resolve(import.meta.dirname, '..');
const vite = resolve(dirname(createRequire(import.meta.url).resolve('vite/package.json')), 'bin/vite.js');
const target = resolve(app, outDir);
await rm(base === '/' ? target : resolve(app, 'dist'), { recursive: true, force: true });
execFileSync(process.execPath, [vite, 'build'], { cwd: app, stdio: 'inherit' });
// Runs after Vite has written the final index.html, whose asset tags are the precache list.
await writeAssetCacheWorker(target, base);
if (base === '/') await cp(resolve(app, 'static/web-config.app.json'), resolve(target, 'web-config.json'));
else await cp(resolve(app, 'static/web-config.json'), resolve(app, 'dist/web-config.json'));

await buildAnnotationAssets(resolve(target, 'annotation-assets'));
