// Builds and assembles the split Web targets (web-app and web-landing).
// Overlaps the independent workbench build, landing build, and locked voice-input
// punctuation model sync, then assembles both outputs in parallel.
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const webDir = resolve(scriptsDir, '..');
const repoRoot = resolve(webDir, '..');
const skipTurboBuild = process.argv.includes('--skip-turbo-build');

export function runCommand(label, command, args, { cwd = repoRoot, env = process.env } = {}) {
  const startedAt = performance.now();
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => chunks.push(chunk));
    child.on('error', (error) => {
      rejectPromise(new Error(`${label}: failed to start ${command}: ${error.message}`));
    });
    child.on('close', (code, signal) => {
      const durationMs = performance.now() - startedAt;
      resolvePromise({
        label,
        code: code ?? (signal ? 1 : 0),
        signal,
        durationMs,
        output: Buffer.concat(chunks).toString('utf8'),
      });
    });
  });
}

export function flushResult(result) {
  const status = result.code === 0 ? 'ok' : `FAILED (exit ${result.code}${result.signal ? `, signal ${result.signal}` : ''})`;
  process.stdout.write(`\n==> [${result.label}] ${status} (${(result.durationMs / 1000).toFixed(2)}s)\n`);
  if (result.output) {
    process.stdout.write(result.output);
    if (!result.output.endsWith('\n')) process.stdout.write('\n');
  }
}

export async function runParallel(steps) {
  const results = await Promise.all(
    steps.map((step) => runCommand(step.label, step.command, step.args, { cwd: step.cwd, env: step.env })),
  );
  for (const result of results) flushResult(result);
  const failed = results.find((result) => result.code !== 0);
  return { ok: !failed, results };
}

export async function buildSplit({ skipTurbo = false } = {}) {
  if (!skipTurbo) {
    const turboResult = await runCommand(
      'turbo:build-shared',
      'pnpm',
      ['exec', 'turbo', 'run', 'build', '--filter=@dokod/web-browser-live', '--filter=@dokod/telemetry'],
      { cwd: webDir },
    );
    flushResult(turboResult);
    if (turboResult.code !== 0) return false;
  }

  // Workbench build, landing build, and locked punctuation model sync write to
  // disjoint directories (workbench/output/app, landing/output/landing, output/voice-input).
  const buildPhase = await runParallel([
    {
      label: 'build:workbench',
      command: 'pnpm',
      args: ['--filter', '@dokod/web-workbench', 'build'],
      cwd: webDir,
      env: { ...process.env, DOKOD_WORKBENCH_BASE: '/' },
    },
    {
      label: 'build:landing',
      command: 'pnpm',
      args: ['--filter', '@dokod/web-landing', 'build'],
      cwd: webDir,
      env: { ...process.env, DOKOD_APP_ORIGIN: 'https://app.dokod.ai' },
    },
    {
      label: 'sync:punctuation-model',
      command: process.execPath,
      args: [resolve(repoRoot, 'tools/voice-input/sync-voice-input.mjs'), '--only=punctuation-zh-en'],
      cwd: repoRoot,
    },
  ]);
  if (!buildPhase.ok) return false;

  const assemblePhase = await runParallel([
    {
      label: 'assemble:app',
      command: process.execPath,
      args: [resolve(scriptsDir, 'assemble.mjs'), 'app'],
      cwd: webDir,
    },
    {
      label: 'assemble:landing',
      command: process.execPath,
      args: [resolve(scriptsDir, 'assemble.mjs'), 'landing'],
      cwd: webDir,
    },
  ]);
  return assemblePhase.ok;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ok = await buildSplit({ skipTurbo: skipTurboBuild });
  if (!ok) process.exit(1);
}
