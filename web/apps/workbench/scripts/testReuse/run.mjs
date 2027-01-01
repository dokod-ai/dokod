// Runs the Workbench tests. See docs/ops/ci.md, "Reused Workbench test results".
//   DOKOD_TEST_SHARD=2/4             run one part of the test files
//   DOKOD_TEST_RESULTS=a.json,b.json skip a file that passed before with the same inputs
//   DOKOD_TEST_RESULTS_OUT=out.json  write the results that later runs can reuse
//   DOKOD_TEST_FILE_TIMEOUT_MS=60000 fail a file that takes longer; two minutes unless set
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createDigest, environmentDigest, workbench } from './inputs.mjs';

const DEFAULT_CI_CONCURRENCY = 4;

function defaultLocalCachePath() {
  if (process.env.CI || process.env.DOKOD_TEST_REUSE === '0') return '';
  const xdg = process.env.XDG_CACHE_HOME?.trim();
  const home = process.env.HOME?.replace(/\/+$/, '');
  const cacheBase = xdg || (home && home !== '/nonexistent' ? path.join(home, '.cache') : '');
  return cacheBase ? path.join(cacheBase, 'dokod', 'workbench-tests.json') : '';
}

const useLocalDefault = process.env.DOKOD_TEST_RESULTS === undefined && process.env.DOKOD_TEST_RESULTS_OUT === undefined;
const localDefault = useLocalDefault ? defaultLocalCachePath() : '';
const {
  DOKOD_TEST_SHARD: shard,
  DOKOD_TEST_CONCURRENCY: configuredConcurrency,
} = process.env;
const earlierFiles = (process.env.DOKOD_TEST_RESULTS ?? localDefault)
  .split(',')
  .filter(Boolean)
  .map((filename) => path.resolve(filename));
const outRaw = process.env.DOKOD_TEST_RESULTS_OUT ?? localDefault;
const outPath = outRaw ? path.resolve(outRaw) : '';
process.chdir(workbench);

let files = fs.globSync(['src/**/*.test.ts', 'scripts/**/*.test.mjs', 'asset-cache/**/*.test.mjs']).sort();
if (shard) {
  const [part, parts] = shard.split('/').map(Number);
  if (!(part >= 1 && part <= parts)) throw new Error(`DOKOD_TEST_SHARD must look like 2/4, not ${shard}`);
  // The parts depend only on the file names, so together they always hold every file.
  files = files.filter((_, index) => index % parts === part - 1);
}
if (files.length === 0) throw new Error('No Workbench test files found');

const record = Boolean(earlierFiles.length > 0 || outPath);
const environment = record && environmentDigest();
function readPassed(filename, { bestEffort = false } = {}) {
  try {
    const results = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (results?.environment === environment) return results.passed;
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return undefined;
    if (bestEffort) return undefined;
    throw error;
  }
  return undefined;
}

const reused = {};
if (earlierFiles.length > 0) {
  const digest = createDigest();
  for (const filename of earlierFiles) {
    const previous = readPassed(filename, { bestEffort: useLocalDefault });
    if (!previous) continue;
    for (const file of files) {
      const inputs = previous[file];
      if (inputs && Object.entries(inputs).every(([input, value]) => digest(input) === value)) reused[file] ??= inputs;
    }
  }
}
const pending = files.filter((file) => !reused[file]);
console.log(`Workbench test files: ${files.length}, unchanged since they passed: ${files.length - pending.length}, to run: ${pending.length}`);

const passed = new Set();
const directory = record && fs.mkdtempSync(path.join(os.tmpdir(), 'dokod-test-inputs-'));

async function writeResults(targetPath, saved, executedFiles) {
  const outDir = path.dirname(targetPath);
  fs.mkdirSync(outDir, { recursive: true });
  const lock = `${targetPath}.lock`;
  const lockStaleMs = 10_000;
  const deadline = Date.now() + 15_000;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const stat = fs.statSync(lock, { throwIfNoEntry: false });
      if (stat && Date.now() - stat.mtimeMs > lockStaleMs) {
        fs.rmSync(lock, { recursive: true, force: true });
        continue;
      }
      if (Date.now() >= deadline) throw new Error(`Timed out waiting for Workbench test results lock: ${lock}`);
      await delay(25);
    }
  }

  const tmp = path.join(outDir, `.workbench-tests-${randomUUID()}.tmp`);
  try {
    const merged = { ...readPassed(targetPath) };
    for (const file of executedFiles) delete merged[file];
    fs.writeFileSync(tmp, JSON.stringify({ environment, passed: { ...merged, ...saved } }), { flag: 'wx' });
    fs.renameSync(tmp, targetPath);
  } finally {
    fs.rmSync(tmp, { force: true });
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

try {
  if (pending.length > 0) {
    const preload = (name) => ['--import', fileURLToPath(new URL(name, import.meta.url))];
    if (directory) process.env.DOKOD_TEST_INPUTS_DIR = directory;
    let concurrency = process.env.CI ? Math.max(DEFAULT_CI_CONCURRENCY, os.availableParallelism()) : true;
    if (configuredConcurrency) {
      const parsed = Number(configuredConcurrency);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`DOKOD_TEST_CONCURRENCY must be a positive integer, not ${configuredConcurrency}`);
      }
      concurrency = parsed;
    }
    const events = run({
      files: pending,
      concurrency,
      execArgv: [...preload('../releaseLongTimers.mjs'), ...(directory ? preload('./recordInputs.mjs') : [])],
    });
    const failed = new Set();
    const summarised = new Set();
    let complete = false;
    events.on('test:fail', ({ file }) => failed.add(file && path.relative(workbench, file)));
    events.on('test:summary', ({ file, success }) => {
      if (!file) {
        complete = success;
        return;
      }
      summarised.add(path.relative(workbench, file));
      if (!success) failed.add(path.relative(workbench, file));
    });
    await new Promise((resolve, reject) => {
      events.compose(spec).on('error', reject).on('end', resolve).pipe(process.stdout);
    });
    for (const file of pending) if (summarised.has(file) && !failed.has(file)) passed.add(file);
    if (!complete || failed.size > 0 || passed.size !== pending.length) {
      process.exitCode = 1;
      console.error(`Failed or incomplete: ${pending.filter((file) => !passed.has(file)).join(', ')}`);
    }
  }

  if (outPath) {
    const digest = createDigest();
    const saved = { ...reused };
    for (const name of fs.readdirSync(directory)) {
      const { file, inputs, unseen } = JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'));
      const test = path.relative(workbench, file);
      if (!passed.has(test)) continue;
      if (unseen.length > 0) console.log(`Always runs: ${test} (${unseen.join(', ')})`);
      else saved[test] = Object.fromEntries([...inputs, `read:web/apps/workbench/${test}`].map((input) => [input, digest(input)]));
    }
    try {
      await writeResults(outPath, saved, pending);
    } catch (error) {
      if (!useLocalDefault) throw error;
      console.warn(`Workbench test cache write skipped (${outPath}): ${error.message}`);
    }
  }
} finally {
  if (directory) fs.rmSync(directory, { recursive: true, force: true });
}
