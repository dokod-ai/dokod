import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { get } from 'node:http';
import { createServer } from 'node:net';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { test } from 'node:test';

test('app serves the workbench without a session while the website keeps its landing page', { timeout: 30000 }, async (t) => {
  async function freePort() {
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const { port } = probe.address();
    await new Promise((resolve) => probe.close(resolve));
    return port;
  }
  const port = await freePort();
  const cacheDir = await mkdtemp(fileURLToPath(new URL('../apps/workbench/node_modules/.vite-test-', import.meta.url)));
  const child = spawn(process.execPath, [
    'scripts/dev.mjs', '--port', String(port), '--realtime-port', String(await freePort()),
    '--api', 'http://127.0.0.1:18100',
  ], {
    env: { ...process.env, DOKOD_VITE_CACHE_DIR: cacheDir },
    cwd: new URL('../', import.meta.url), stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    await rm(cacheDir, { recursive: true, force: true });
  });
  for await (const line of createInterface({ input: child.stdout })) {
    if (line.includes('"event":"ready"')) break;
    if (line.includes('"event":"failed"')) assert.fail(line);
  }
  function read(host, path) {
    return new Promise((resolve, reject) => {
      get({ hostname: '127.0.0.1', port, path, headers: { host }, agent: false }, (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => { body += chunk; });
        response.on('end', () => response.statusCode === 200 ? resolve(body) : reject(new Error(body)));
      }).on('error', reject);
    });
  }
  assert.match(await read('app.dokod.ai', '/?from=test'), /@vite\/client/);
  assert.match(await read('1c43c883d1f2a3138e79-preview.dokod.dev', '/workbench/'), /@vite\/client/);
  await assert.rejects(() => read('evil.example.test', '/workbench/'));
  const hasher = fileURLToPath(new URL('../../clients/sdk/src/resources/hash.ts', import.meta.url));
  const module = await read('app.dokod.ai', '/workbench/@fs/' + hasher);
  const dependency = module.match(/["'](\/workbench\/[^"']+\/hash-wasm\.js[^"']*)["']/)?.[1];
  assert.ok(dependency?.includes('/' + basename(cacheDir) + '/'), 'upload dependency must use the test cache');
  await read('app.dokod.ai', dependency);
  assert.match(await read('dokod.ai', '/'), /<html lang="en" data-prerendered-locale="en"/);
  assert.match(await read('dokod.ai', '/zh/'), /<html lang="zh-CN" data-prerendered-locale="zh-CN"/);
  assert.ok(await read('dokod.ai', '/landing/main.mjs'));
  for (const [host, filename] of [['app.dokod.ai', 'web-config.app.json'], ['dokod.ai', 'web-config.json']]) {
    assert.equal(await read(host, '/web-config.json'), await readFile(new URL('../apps/workbench/static/' + filename, import.meta.url), 'utf8'));
  }
});
