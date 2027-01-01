// dokod pre-push validation for the public repository.
// Plans validation per pushed ref: every push must have the pushed commit
// checked out at HEAD and pass every verify target whose domain changed
// (remote tip..head for main; merge-base(origin/main, head)..head for topic
// branches). Pushes to main additionally require a clean working tree.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { createGitDiscoveryEnvironment } from "./git-environment.mjs";

const zero = /^0+$/u;
const sha = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;

const isScriptTestRelevant = (file) =>
  file.startsWith(".husky/") ||
  file === "scripts/git-environment.mjs" ||
  file === "scripts/install-git-hooks.mjs" ||
  file === "scripts/pre-push.mjs" ||
  file === "scripts/check-oss-hygiene.py" ||
  file === "scripts/check-dependency-patches.py" ||
  file.startsWith("scripts/tests/");

const isWebBuildOrWasmFile = (file) =>
  file.startsWith("tools/voice-input/") ||
  file === "tools/asset-cache.mjs" ||
  file.startsWith("web/packages/file-viewer/") ||
  file.startsWith("web/packages/ooxml-convert/") ||
  file.startsWith("web/packages/office-preview/") ||
  file.startsWith("web/packages/office-render/") ||
  file.startsWith("web/packages/office-formula-calc/") ||
  file === "web/scripts/assemble.mjs" ||
  file === "web/scripts/file-viewer-assets.mjs" ||
  file === "web/scripts/voice-input-assets.mjs" ||
  file === "web/scripts/app-build.mjs" ||
  file === "web/scripts/browser-tool-styles.mjs" ||
  file === "web/scripts/prepare-viewer-styles.mjs" ||
  file === "web/apps/workbench/vite.config.ts" ||
  file === "web/apps/workbench/index.html" ||
  file === "web/apps/workbench/src/shared/fileViewerAssets.ts" ||
  file.startsWith("web/apps/workbench/scripts/") ||
  file.startsWith("web/apps/workbench/boot/") ||
  file.startsWith("web/apps/workbench/asset-cache/") ||
  file.startsWith("web/apps/workbench/static/") ||
  file.startsWith("web/apps/workbench/public/") ||
  file.startsWith("web/apps/workbench/voice-input/") ||
  file.startsWith("web/apps/landing/scripts/") ||
  file.startsWith("web/packages/webview-annotations/scripts/") ||
  file.startsWith("web/styles/") ||
  /^web\/(?:(?:apps|packages)\/[^/]+\/)?package\.json$/u.test(file);

const isRootConfigFile = (file) =>
  /^(?:Makefile|package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|turbo\.json)$/u.test(
    file
  );

const verifyTargets = [
  {
    name: "verify-oss-hygiene",
    relevant: () => true
  },
  {
    name: "verify-docs",
    relevant: (file) => file.endsWith(".md") || file === "scripts/check-docs.py"
  },
  {
    name: "verify-scripts",
    relevant: (file) => isScriptTestRelevant(file)
  },
  {
    name: "verify-clients",
    relevant: (file) =>
      file.startsWith("clients/") ||
      file.startsWith("contracts/server/") ||
      file === "scripts/check-client-api-boundaries.py" ||
      isRootConfigFile(file)
  },
  {
    name: "verify-web",
    relevant: (file) =>
      file.startsWith("web/") ||
      file.startsWith("clients/") ||
      file.startsWith("contracts/") ||
      file.startsWith("tools/voice-input/") ||
      file === "tools/asset-cache.mjs" ||
      file.startsWith("patches/") ||
      isRootConfigFile(file)
  },
  {
    name: "verify-web-tests",
    relevant: (file) =>
      file.startsWith("web/") ||
      file.startsWith("clients/") ||
      file.startsWith("contracts/server/") ||
      isRootConfigFile(file)
  },
  {
    name: "verify-web-worker",
    relevant: (file) =>
      file.startsWith("deployment/web-worker/") ||
      file === "package.json" ||
      file === "Makefile"
  },
  {
    name: "verify-desktop-source",
    relevant: (file) =>
      file.startsWith("desktop/") ||
      file.startsWith("clients/auth/") ||
      file.startsWith("clients/sdk/")
  }
];

export function selectTargets(files, options = {}) {
  const { strict = false, platform = process.platform } = options;
  if (!files || files.length === 0) return [];
  const selected = [];
  for (const target of verifyTargets) {
    if (target.name === "verify-desktop-source" && platform !== "darwin") {
      continue;
    }
    if (!files.some(target.relevant)) continue;
    if (
      target.name === "verify-web" &&
      !strict &&
      !files.some(isWebBuildOrWasmFile) &&
      !files.some(isRootConfigFile)
    ) {
      selected.push("web-check");
      continue;
    }
    selected.push(target.name);
  }
  return selected;
}

export function planPushValidation({ input, root }) {
  const env = createGitDiscoveryEnvironment();
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: root,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    }).trim();

  const plans = [];
  for (const rawLine of input.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line) continue;
    const [localRef, localSha, remoteRef, remoteSha] = line.split(/\s+/u);
    if (!localSha || zero.test(localSha)) continue;
    assert.match(localSha, sha, `invalid local sha: ${localSha}`);
    const strict = remoteRef === "refs/heads/main";
    let base = "";
    if (remoteSha && !zero.test(remoteSha)) {
      base = remoteSha;
    } else {
      try {
        base = git("merge-base", "origin/main", localSha);
      } catch {
        base = "";
      }
    }
    plans.push({
      base,
      head: localSha,
      localRef,
      remoteRef,
      strict
    });
  }
  return plans;
}

export function runPushValidation({ input, root }) {
  const env = createGitDiscoveryEnvironment();
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: root,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    }).trim();

  const plans = planPushValidation({ input, root });
  if (plans.length === 0) return 0;

  const head = git("rev-parse", "HEAD");
  for (const plan of plans) {
    if (plan.head !== head) {
      console.error(
        `pre-push: pushed commit ${plan.head} does not match checked-out HEAD ${head}`
      );
      return 1;
    }
    if (plan.strict) {
      const status = git("status", "--porcelain");
      if (status) {
        console.error("pre-push: pushing to main requires a clean working tree");
        return 1;
      }
    }
    const diffRange = plan.base ? [`${plan.base}..${plan.head}`] : [plan.head];
    const files = plan.base
      ? git("diff", "--name-only", ...diffRange)
          .split(/\r?\n/u)
          .filter(Boolean)
      : git("ls-files")
          .split(/\r?\n/u)
          .filter(Boolean);

    const targets = selectTargets(files, { strict: plan.strict });
    if (targets.length === 0) continue;

    const started = performance.now();
    const times = {};
    let stage = "";
    let exitCode = 0;
    try {
      for (const target of targets) {
        stage = target;
        const t0 = performance.now();
        console.log(`pre-push: running make ${target}`);
        const res = spawnSync("make", [target], {
          cwd: root,
          env,
          stdio: "inherit"
        });
        times[target] = Number(((performance.now() - t0) / 1000).toFixed(3));
        if (res.status !== 0) {
          exitCode = res.status ?? 1;
          return exitCode;
        }
      }
    } finally {
      const total = Number(((performance.now() - started) / 1000).toFixed(3));
      console.log(
        exitCode === 0
          ? `pre-push: passed in ${total}s; returning to Git for upload`
          : `pre-push: failed during ${stage} after ${total}s; push stopped`
      );
      console.log(`pre-push timings: ${JSON.stringify({ ...times, total })}`);
    }
  }
  return 0;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  process.exitCode = runPushValidation({
    input: readFileSync(0, "utf8"),
    root
  });
}
