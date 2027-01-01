// Runs the Web / CI `verify` job checks, builds, and non-workbench tests with
// bounded concurrency and without repeating duplicate boundary, UI-system, or SDK build steps.
// All Turbo invocations stay serialized in one lane so `.turbo/runs` and `.turbo/cache`
// have a single writer before `prune-turbo-cache.mjs` runs.
import { globSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { flushResult, runCommand } from './build-split.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const webDir = resolve(scriptsDir, '..');
const repoRoot = resolve(webDir, '..');

function listTests(pattern, cwd) {
  const files = globSync(pattern, { cwd }).sort();
  if (files.length === 0) {
    throw new Error(`No test files matched ${pattern} in ${cwd}`);
  }
  return files;
}

async function runSequence(steps) {
  const results = [];
  let ok = true;
  for (const step of steps) {
    const result = await runCommand(step.label, step.command, step.args, { cwd: step.cwd, env: step.env });
    results.push(result);
    if (result.code !== 0) {
      ok = false;
      break;
    }
  }
  return { ok, results };
}

async function main() {
  const startedAt = performance.now();

  // Start syncing the locked punctuation model immediately in the background so its
  // network download overlaps with prebuild, static checks, and the Vite build.
  const punctuationSync = runCommand(
    'sync:punctuation-model',
    process.execPath,
    [resolve(repoRoot, 'tools/voice-input/sync-voice-input.mjs'), '--only=punctuation-zh-en'],
    { cwd: repoRoot },
  );

  // Phase 0: build workspace packages imported by downstream checks, builds, and tests.
  const prebuild = await runCommand(
    'turbo:prebuild',
    'pnpm',
    ['exec', 'turbo', 'run', 'build', '--filter=@dokod/sdk', '--filter=@dokod/telemetry', '--filter=@dokod/web-browser-live'],
    { cwd: repoRoot },
  );
  flushResult(prebuild);
  if (prebuild.code !== 0) {
    flushResult(await punctuationSync);
    process.exit(1);
  }

  const webScriptTests = listTests('scripts/*.test.mjs', webDir);
  const voiceInputTests = listTests('tools/voice-input/*.test.mjs', repoRoot);
  const webWorkerTests = listTests('deployment/web-worker/*.test.mjs', repoRoot);
  const baselineRefArgs = process.env.BASELINE_REF ? ['--baseline-ref', process.env.BASELINE_REF] : [];

  // Phase 1: run at most two CPU lanes concurrently so Vite/Rolldown never contends
  // for RAM/CPU with a second Vite dev server or unbounded parallel tasks.
  //   Lane A: workbench build -> landing build -> wait for punctuation sync -> parallel assemble
  //   Lane B: static/UI-release/boundary/voice-input checks -> Turbo typechecks & package tests
  const buildLane = (async () => {
    const results = [];
    for (const step of [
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
    ]) {
      const result = await runCommand(step.label, step.command, step.args, { cwd: step.cwd, env: step.env });
      results.push(result);
      if (result.code !== 0) {
        results.push(await punctuationSync);
        return { ok: false, results };
      }
    }

    const syncResult = await punctuationSync;
    results.push(syncResult);
    if (syncResult.code !== 0) return { ok: false, results };

    const assembleResults = await Promise.all([
      runCommand('assemble:app', process.execPath, [resolve(scriptsDir, 'assemble.mjs'), 'app'], { cwd: webDir }),
      runCommand('assemble:landing', process.execPath, [resolve(scriptsDir, 'assemble.mjs'), 'landing'], { cwd: webDir }),
    ]);
    results.push(...assembleResults);
    return { ok: assembleResults.every((r) => r.code === 0), results };
  })();

  const checksAndTurboLane = runSequence([
    {
      label: 'check:web-ui-release',
      command: 'python3',
      args: ['web/scripts/check-web-ui-system.py', '--release', '--strict-ratchet', ...baselineRefArgs],
      cwd: repoRoot,
    },
    {
      label: 'test:web-ui-system-script',
      command: 'python3',
      args: ['-B', '-m', 'unittest', 'web/scripts/tests/test_check_web_ui_system.py'],
      cwd: repoRoot,
    },
    {
      label: 'check:client-api-boundaries',
      command: 'python3',
      args: ['scripts/check-client-api-boundaries.py'],
      cwd: repoRoot,
    },
    {
      label: 'check:sdk-generated',
      command: process.execPath,
      args: ['clients/sdk/scripts/sync-ts-contracts.mjs', '--check'],
      cwd: repoRoot,
    },
    {
      label: 'check:tool-presentation',
      command: 'python3',
      args: ['web/scripts/check-tool-presentation.py'],
      cwd: repoRoot,
    },
    {
      label: 'check:inline-html-theme',
      command: 'python3',
      args: ['web/scripts/generate-inline-html-theme.py', '--check'],
      cwd: repoRoot,
    },
    {
      label: 'check:im-copy',
      command: process.execPath,
      args: ['web/scripts/export-im-copy.mjs', '--check'],
      cwd: repoRoot,
    },
    {
      label: 'check:viewer-styles',
      command: process.execPath,
      args: ['web/scripts/prepare-viewer-styles.mjs', '--check'],
      cwd: repoRoot,
    },
    {
      label: 'test:voice-input',
      command: process.execPath,
      args: ['--test', ...voiceInputTests],
      cwd: repoRoot,
    },
    {
      label: 'turbo:web-check',
      command: 'pnpm',
      args: [
        'exec', 'turbo', 'run', 'check',
        '--concurrency=2',
        '--filter=@dokod/web-*',
        '--filter=@dokod/ui-system',
        '--filter=@dokod/file-viewer',
        '--filter=@dokod/html-preview',
        '--filter=@dokod/office-preview',
        '--filter=@dokod/office-render',
        '--filter=@dokod/office-formula-calc',
        '--filter=@dokod/ooxml-convert',
        '--filter=@dokod/webview-annotations',
        '--filter=@dokod/remote-tab',
      ],
      cwd: webDir,
    },
  ]);

  const [buildOutcome, checksOutcome] = await Promise.all([buildLane, checksAndTurboLane]);
  for (const result of buildOutcome.results) flushResult(result);
  for (const result of checksOutcome.results) flushResult(result);

  // Phase 2: run web script tests (which boot a Vite dev server), Turbo package tests,
  // and web-worker tests (which read output/web-app and output/web-landing) after the
  // production Vite build finishes so heavy memory consumers do not overlap.
  const phase2Tasks = [
    runSequence([
      {
        label: 'test:web-scripts',
        command: process.execPath,
        args: ['--test', ...webScriptTests],
        cwd: webDir,
      },
    ]),
    runSequence([
      {
        label: 'turbo:sdk-test',
        command: 'pnpm',
        args: ['exec', 'turbo', 'run', 'test:only', 'test:contracts:only', '--filter=@dokod/sdk'],
        cwd: repoRoot,
      },
      {
        label: 'turbo:shared-test',
        command: 'pnpm',
        args: [
          'exec', 'turbo', 'run', 'test',
          '--concurrency=2',
          '--filter=@dokod/ui-system',
          '--filter=@dokod/ui-react-hooks',
          '--filter=@dokod/file-viewer',
          '--filter=@dokod/html-preview',
          '--filter=@dokod/office-preview',
        ],
        cwd: webDir,
      },
    ]),
  ];
  if (buildOutcome.ok) {
    phase2Tasks.push(
      runSequence([
        {
          label: 'test:web-worker',
          command: process.execPath,
          args: ['--test', ...webWorkerTests],
          cwd: repoRoot,
        },
      ]),
    );
  }
  const phase2Outcomes = await Promise.all(phase2Tasks);
  for (const outcome of phase2Outcomes) {
    for (const result of outcome.results) flushResult(result);
  }
  const phase2Ok = buildOutcome.ok && phase2Outcomes.every((outcome) => outcome.ok);

  const totalSec = ((performance.now() - startedAt) / 1000).toFixed(2);
  const allResults = [
    ...buildOutcome.results,
    ...checksOutcome.results,
    ...phase2Outcomes.flatMap((outcome) => outcome.results),
  ];
  const failedLabels = allResults.filter((r) => r.code !== 0).map((r) => r.label);
  const allOk = buildOutcome.ok && checksOutcome.ok && phase2Ok;
  process.stdout.write(
    `\n[web-ci-verify] ${allOk ? 'OK' : `FAILED (${failedLabels.join(', ') || 'unknown'})`} in ${totalSec}s\n`,
  );
  if (!allOk) process.exit(1);
}

await main();
