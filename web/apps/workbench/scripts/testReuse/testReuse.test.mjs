import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scripts = fileURLToPath(new URL('../', import.meta.url));
const web = fileURLToPath(new URL('../../../../', import.meta.url));
const repositories = [];
after(() => repositories.forEach((directory) => fs.rmSync(directory, { recursive: true, force: true })));

/** A small repository with the real scripts, and a function that runs its tests. */
function repository(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dokod-test-reuse-')));
  repositories.push(root);
  const app = path.join(root, 'web/apps/workbench');
  const write = (name, content) => {
    fs.mkdirSync(path.dirname(path.join(app, name)), { recursive: true });
    fs.writeFileSync(path.join(app, name), content);
  };
  fs.cpSync(scripts, path.join(app, 'scripts'), { recursive: true, filter: (file) => !/\.test\.mjs$/.test(file) });
  fs.symlinkSync(path.join(web, 'node_modules'), path.join(root, 'web/node_modules'));
  write('../../package.json', '{}');
  write('package.json', '{"type":"module"}');
  for (const [name, content] of Object.entries(files)) write(name, content);
  const run = async (env = {}) => {
    const { NODE_TEST_CONTEXT: _, DOKOD_TEST_INPUTS_DIR: __, ...inherited } = process.env;
    const mergedEnv = Object.fromEntries(
      Object.entries({
        ...inherited,
        DOKOD_TEST_SHARD: '',
        DOKOD_TEST_RESULTS: path.join(root, 'r.json'),
        DOKOD_TEST_RESULTS_OUT: path.join(root, 'r.json'),
        ...env,
      }).filter(([, value]) => value !== undefined)
    );
    const child = spawn(process.execPath, [path.join(app, 'scripts/testReuse/run.mjs')], {
      env: mergedEnv,
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
    const code = await new Promise((resolve) => child.on('close', resolve));
    const ran = Number(/to run: (\d+)/.exec(output)?.[1]);
    return { code, ran, output };
  };
  return { app, write, run };
}
const testFile = (body) => `import assert from 'node:assert/strict'; import { test } from 'node:test'; ${body}`;

test('a test file runs again only when something that it read has changed', async () => {
  const bundled = (statement) => testFile(`${statement}
    test('bundle', async () => {
      const { outputFiles } = await build({ entryPoints: [new URL('./entry.ts', import.meta.url).pathname], bundle: true, write: false });
      assert.match(outputFiles[0].text, /part/);
    });`);
  const { app, write, run } = repository({
    'src/value.ts': 'export const value = 1;',
    'src/imports.test.ts': testFile(`import { value } from './value.ts'; test('imports', () => assert.ok(value));`),
    'src/entry.ts': `import './part'; console.log('entry');`,
    'src/part.ts': `console.log('part');`,
    'src/imported.test.ts': bundled(`import { build } from 'esbuild';`),
    'src/required.test.ts': bundled(`import { createRequire } from 'node:module'; const { build } = createRequire(import.meta.url)('esbuild');`),
    'src/list/one.txt': '',
    'src/files.test.ts': testFile(`import fs from 'node:fs'; test('files', () => {
      assert.ok(fs.readdirSync(new URL('./list', import.meta.url)).length);
      assert.equal(fs.existsSync(new URL('./absent.txt', import.meta.url)), false);
    });`),
  });
  const expectRuns = async (count, why) => {
    const result = await run();
    assert.equal(result.code, 0, result.output);
    assert.equal(result.ran, count, why);
  };
  await expectRuns(4, 'nothing has passed yet');
  await expectRuns(0, 'nothing changed');
  write('src/value.ts', 'export const value = 2;');
  await expectRuns(1, 'an imported module changed');
  write('src/part.ts', `console.log('part two');`);
  await expectRuns(2, 'a bundled module changed, for both ways to load esbuild');
  write('src/part.tsx', `console.log('part three');`);
  await expectRuns(2, 'a new file takes the place of a bundled module');
  write('src/list/two.txt', '');
  await expectRuns(1, 'a listed directory has a new file');
  write('src/unrelated.ts', '');
  await expectRuns(0, 'no test reads the new file');
  write('package.json', '{"type":"module","version":"2.0.0"}');
  await expectRuns(4, 'a package file changed');
  assert.ok(fs.existsSync(app));
});

test('a failed, stuck or untraceable test file always runs again', async () => {
  const { write, run } = repository({
    'src/passes.test.ts': testFile(`test('passes', () => {});`),
    'src/fails.test.ts': testFile(`test('fails', () => assert.fail('broken'));`),
    'src/throws.test.ts': `throw new Error('broken before any test');`,
    'src/process.test.ts': testFile(`import { execFileSync } from 'node:child_process'; test('process', () => { execFileSync(process.execPath, ['--version']); });`),
    'src/stuck.test.ts': testFile(`test('stuck', () => { setInterval(() => {}, 1000); });`),
  });
  const first = await run({ DOKOD_TEST_FILE_TIMEOUT_MS: '3000' });
  assert.equal(first.code, 1);
  assert.match(first.output, /Failed or incomplete: src\/fails\.test\.ts, src\/stuck\.test\.ts, src\/throws\.test\.ts/);
  const second = await run({ DOKOD_TEST_FILE_TIMEOUT_MS: '3000' });
  assert.equal(second.code, 1);
  assert.equal(second.ran, 4, 'only the file that passed and could be traced is reused');
  for (const name of ['fails', 'throws', 'stuck']) write(`src/${name}.test.ts`, testFile(`test('fixed', () => {});`));
  assert.equal((await run()).code, 0);
});

test('the parts together hold every test file once', async () => {
  const names = Array.from({ length: 7 }, (_, index) => `src/${index}.test.ts`);
  const { run } = repository(Object.fromEntries(names.map((name) => [name, testFile(`test('${name}', () => {});`)])));
  const parts = await Promise.all([1, 2, 3].map((part) => run({ DOKOD_TEST_SHARD: `${part}/3`, DOKOD_TEST_RESULTS: '', DOKOD_TEST_RESULTS_OUT: '' })));
  assert.deepEqual(parts.map(({ code }) => code), [0, 0, 0]);
  assert.deepEqual(parts.flatMap(({ output }) => [...output.matchAll(/✔ (src\/\d\.test\.ts)/g)].map((match) => match[1])).sort(), names);
});

test('overlapping shards preserve other passes, remove failed passes and replace a corrupt cache', async () => {
  const firstFile = 'src/first.test.ts';
  const secondFile = 'src/second.test.ts';
  const passing = testFile(`test('passes', () => {});`);
  const { app, write, run } = repository({ [firstFile]: passing, [secondFile]: passing });
  const cache = path.resolve(app, '../../..', 'r.json');
  const cachedFiles = () => Object.keys(JSON.parse(fs.readFileSync(cache, 'utf8')).passed).sort();

  const shards = await Promise.all(['1/2', '2/2'].map((shard) => run({ DOKOD_TEST_SHARD: shard, DOKOD_TEST_RESULTS: '' })));
  for (const result of shards) {
    assert.equal(result.code, 0, result.output);
    assert.equal(result.ran, 1);
  }
  assert.deepEqual(cachedFiles(), [firstFile, secondFile]);
  assert.equal((await run()).ran, 0);

  write(firstFile, testFile(`test('fails', () => assert.fail('broken'));`));
  const failed = await run({ DOKOD_TEST_SHARD: '1/2' });
  assert.equal(failed.code, 1, failed.output);
  assert.match(failed.output, /Failed or incomplete: src\/first\.test\.ts/);
  assert.deepEqual(cachedFiles(), [secondFile]);

  write(firstFile, passing);
  fs.writeFileSync(cache, '{"environment":');
  const recovered = await run();
  assert.equal(recovered.code, 0, recovered.output);
  assert.equal(recovered.ran, 2);
  assert.deepEqual(cachedFiles(), [firstFile, secondFile]);

  const lock = `${cache}.lock`;
  fs.mkdirSync(lock);
  const staleAt = new Date(Date.now() - 60_000);
  fs.utimesSync(lock, staleAt, staleAt);
  const staleRecovered = await run();
  assert.equal(staleRecovered.code, 0, staleRecovered.output);
  assert.equal(staleRecovered.ran, 0);
  assert.equal(fs.existsSync(lock), false);
  assert.deepEqual(cachedFiles(), [firstFile, secondFile]);
});

test('local runs reuse XDG cache by default and honor DOKOD_TEST_REUSE=0', async () => {
  const { app, run } = repository({ 'src/only.test.ts': testFile(`test('only', () => {});`) });
  const xdg = path.resolve(app, '../../..', 'xdg-cache');
  const directEnv = {
    CI: '',
    XDG_CACHE_HOME: xdg,
    DOKOD_TEST_RESULTS: undefined,
    DOKOD_TEST_RESULTS_OUT: undefined,
  };
  const first = await run(directEnv);
  assert.equal(first.code, 0, first.output);
  assert.equal(first.ran, 1);
  assert.equal(fs.existsSync(path.join(xdg, 'dokod', 'workbench-tests.json')), true);

  const second = await run(directEnv);
  assert.equal(second.code, 0, second.output);
  assert.equal(second.ran, 0);

  const disabled = await run({ ...directEnv, DOKOD_TEST_REUSE: '0' });
  assert.equal(disabled.code, 0, disabled.output);
  assert.equal(disabled.ran, 1);
});

test('local default cache degrades cleanly when cache location is unwritable or relative', async () => {
  const { app, run } = repository({ 'src/only.test.ts': testFile(`test('only', () => {});`) });
  const root = path.resolve(app, '../../..');
  const blocked = path.join(root, 'blocked-xdg');
  fs.writeFileSync(blocked, 'not-a-dir');

  const unwritable = await run({
    CI: '',
    HOME: '/nonexistent',
    XDG_CACHE_HOME: blocked,
    DOKOD_TEST_RESULTS: undefined,
    DOKOD_TEST_RESULTS_OUT: undefined,
  });
  assert.equal(unwritable.code, 0, unwritable.output);
  assert.equal(unwritable.ran, 1);
  assert.match(unwritable.output, /Workbench test cache write skipped/);

  const nonexistentHome = await run({
    CI: '',
    HOME: '/nonexistent',
    XDG_CACHE_HOME: '',
    DOKOD_TEST_RESULTS: undefined,
    DOKOD_TEST_RESULTS_OUT: undefined,
  });
  assert.equal(nonexistentHome.code, 0, nonexistentHome.output);
  assert.equal(nonexistentHome.ran, 1);

  const relativeXdg = path.relative(process.cwd(), path.join(root, 'rel-xdg'));
  const relRun = await run({
    CI: '',
    XDG_CACHE_HOME: relativeXdg,
    DOKOD_TEST_RESULTS: undefined,
    DOKOD_TEST_RESULTS_OUT: undefined,
  });
  assert.equal(relRun.code, 0, relRun.output);
  assert.equal(fs.existsSync(path.join(root, 'rel-xdg', 'dokod', 'workbench-tests.json')), true);
});
