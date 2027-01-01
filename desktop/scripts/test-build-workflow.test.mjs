import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";
import semver from "semver";

const root = fileURLToPath(new URL("../", import.meta.url));
const workflowPath = join(root, "../.github/workflows/desktop-test-build.yml");

async function readWorkflow() {
  const raw = await readFile(workflowPath, "utf8");
  return { raw, doc: load(raw) };
}

test("Desktop Test Build 工作流支持任意分支手动打包且严格隔离正式发布链路", async () => {
  const { raw, doc } = await readWorkflow();
  assert.equal(doc.name, "Desktop Test Build");
  assert.deepEqual(Object.keys(doc.on), ["workflow_dispatch"]);
  assert.equal(doc.on.workflow_dispatch.inputs.ref.required, false);
  assert.equal(doc.on.workflow_dispatch.inputs.ref.type, "string");

  assert.deepEqual(doc.permissions, { contents: "read" });
  assert.equal(doc.concurrency.group, "desktop-test-build-${{ inputs.ref || github.ref }}");

  assert.deepEqual(Object.keys(doc.jobs), ["build"]);
  const job = doc.jobs.build;
  assert.equal(job["runs-on"], "macos-latest");
  assert.equal(job.if, undefined);
  assert.equal(job.environment, undefined);

  const checkout = job.steps.find(step => step.uses === "actions/checkout@v4");
  assert.ok(checkout, "expected actions/checkout@v4 step");
  assert.equal(checkout.with.ref, "${{ inputs.ref || github.ref }}");
  assert.equal(checkout.with["persist-credentials"], false);

  assert.ok(
    job.steps.some(step => step.uses === "./.github/actions/verify-desktop"),
    "expected ./.github/actions/verify-desktop composite action",
  );

  const computerStep = job.steps.find(step => typeof step.run === "string" && step.run.includes("pnpm run build:computer"));
  assert.ok(computerStep, "expected pnpm run build:computer step");
  assert.ok(!computerStep.run.includes("--release"), "test build must not use --release mode");

  const packageStep = job.steps.find(step => typeof step.run === "string" && step.run.includes("electron-builder"));
  assert.ok(packageStep, "expected electron-builder packaging step");
  assert.match(packageStep.run, /--mac --arm64/);
  assert.match(packageStep.run, /--config electron-builder\.cjs/);
  assert.match(packageStep.run, /--publish never/);
  assert.match(packageStep.run, /-c\.mac\.identity=-/);
  assert.match(packageStep.run, /-c\.mac\.timestamp=none/);
  assert.match(packageStep.run, /-c\.mac\.notarize=false/);
  assert.match(packageStep.run, /-c\.dmg\.sign=false/);

  const verifyStep = job.steps.find(step => typeof step.run === "string" && step.run.includes("verify-desktop.mjs"));
  assert.ok(verifyStep, "expected packaged app verification step");
  assert.match(verifyStep.run, /codesign --verify --deep --strict/);
  assert.match(verifyStep.run, /verify-computer\.mjs --ad-hoc/);
  assert.match(verifyStep.run, /node scripts\/verify-dmg\.mjs release\/\*\.dmg/);
  assert.match(verifyStep.run, /rm -f release\/latest-mac\.yml/);

  const uploadStep = job.steps.find(step => step.uses === "actions/upload-artifact@v4");
  assert.ok(uploadStep, "expected actions/upload-artifact@v4 step");
  assert.equal(uploadStep.with.name, "${{ steps.meta.outputs.artifact_name }}");
  assert.equal(uploadStep.with["if-no-files-found"], "error");
  const uploadedPaths = uploadStep.with.path.trim().split(/\r?\n/).map(line => line.trim());
  assert.deepEqual(uploadedPaths, ["desktop/release/*.dmg", "desktop/release/*.zip"]);

  // Never touch release environments, signing secrets, update feeds, or GitHub Releases.
  for (const forbidden of [
    "refs/heads/main",
    "dokod-desktop-release",
    "publish.sh",
    "publish-gcs.sh",
    "gh release",
    "MACOS_CSC_",
    "APPLE_API_",
    "DOKOD_GCP_DESKTOP_PUBLISHER_SA",
    "DOKOD_DESKTOP_PUBLISH_ROLE_ARN",
  ]) {
    assert.ok(!raw.includes(forbidden), `test build workflow must not reference ${forbidden}`);
  }
});

test("测试包元数据步骤为不同分支和引用生成合法 semver 与安全的 artifact 名称", async t => {
  const { doc } = await readWorkflow();
  const metaStep = doc.jobs.build.steps.find(step => step.id === "meta");
  assert.ok(metaStep && typeof metaStep.run === "string", "expected meta step");

  const repo = await mkdtemp(join(tmpdir(), "dokod-test-build-meta-"));
  t.after(() => rm(repo, { recursive: true, force: true }));
  await writeFile(join(repo, "package.json"), JSON.stringify({ name: "@dokod/desktop", version: "0.0.1" }) + "\n");
  const git = args => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git(["init", "-q"]);
  git(["config", "user.name", "Test"]);
  git(["config", "user.email", "test@example.com"]);
  git(["add", "package.json"]);
  git(["commit", "-q", "-m", "init"]);
  const shortSha = git(["rev-parse", "--short=7", "HEAD"]);
  const fullSha = git(["rev-parse", "HEAD"]);

  async function runMeta(env) {
    const outFile = join(repo, `output-${Math.random().toString(16).slice(2)}.txt`);
    execFileSync("bash", ["-euo", "pipefail", "-c", metaStep.run], {
      cwd: repo,
      env: { ...process.env, GITHUB_OUTPUT: outFile, ...env },
      stdio: "pipe",
    });
    const text = await readFile(outFile, "utf8");
    return Object.fromEntries(
      text.trim().split("\n").map(line => {
        const index = line.indexOf("=");
        return [line.slice(0, index), line.slice(index + 1)];
      }),
    );
  }

  const forbiddenArtifactChars = /[":<>|*?\r\n\\/]/;

  const feature = await runMeta({
    TARGET_REF: "dokod/dock-onboarding-pr-f26621",
    DEFAULT_REF_NAME: "main",
    RUN_NUMBER: "42",
    RUN_ATTEMPT: "1",
  });
  assert.equal(feature.short_sha, shortSha);
  assert.equal(feature.full_sha, fullSha);
  assert.equal(feature.display_ref, "dokod/dock-onboarding-pr-f26621");
  assert.equal(feature.version, `0.0.1-preview.42.1.g${shortSha}`);
  assert.equal(semver.valid(feature.version), feature.version);
  assert.ok(feature.version.includes("-preview."));
  assert.equal(feature.artifact_name, `desktop-test-mac-arm64-dokod-dock-onboarding-pr-f26621-${shortSha}`);
  assert.doesNotMatch(feature.artifact_name, forbiddenArtifactChars);

  const fallback = await runMeta({
    TARGET_REF: "",
    DEFAULT_REF_NAME: "refs/heads/feat/foo:bar?baz",
    RUN_NUMBER: "007",
    RUN_ATTEMPT: "02",
  });
  assert.equal(fallback.display_ref, "feat/foo:bar?baz");
  assert.equal(fallback.version, `0.0.1-preview.7.2.g${shortSha}`);
  assert.equal(semver.valid(fallback.version), fallback.version);
  assert.equal(fallback.artifact_name, `desktop-test-mac-arm64-feat-foo-bar-baz-${shortSha}`);
  assert.doesNotMatch(fallback.artifact_name, forbiddenArtifactChars);

  const directSha = await runMeta({
    TARGET_REF: shortSha,
    DEFAULT_REF_NAME: "main",
    RUN_NUMBER: "10",
    RUN_ATTEMPT: "1",
  });
  assert.equal(directSha.artifact_name, `desktop-test-mac-arm64-${shortSha}`);
});

test("构建与打包步骤按目标提交的锁文件分别使用 pnpm 或 npm/npx", async t => {
  const { doc } = await readWorkflow();
  const steps = doc.jobs.build.steps;
  const computerStep = steps.find(step => typeof step.run === "string" && step.run.includes("build:computer"));
  const packageStep = steps.find(step => typeof step.run === "string" && step.run.includes("electron-builder"));
  assert.ok(computerStep && packageStep);

  async function exercise(lockfile, stubs) {
    const dir = await mkdtemp(join(tmpdir(), "dokod-test-build-pm-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const bin = join(dir, "bin");
    const log = join(dir, "calls.log");
    await mkdir(bin);
    await writeFile(join(dir, lockfile), "");
    for (const name of stubs) {
      const script = join(bin, name);
      await writeFile(script, `#!/usr/bin/env bash\nprintf '%s\\n' "${name} $*" >> "${log}"\n`);
      await chmod(script, 0o755);
    }
    const env = { PATH: `${bin}:/usr/bin:/bin`, TEST_VERSION: "0.0.1-preview.1.1.gabcdef0" };
    execFileSync("bash", ["-euo", "pipefail", "-c", computerStep.run], { cwd: dir, env, stdio: "pipe" });
    execFileSync("bash", ["-euo", "pipefail", "-c", packageStep.run], { cwd: dir, env, stdio: "pipe" });
    return (await readFile(log, "utf8")).trim().split("\n");
  }

  // pnpm branch: succeeds even without npm/npx on PATH
  const pnpmCalls = await exercise("pnpm-lock.yaml", ["pnpm"]);
  assert.deepEqual(pnpmCalls, [
    "pnpm version 0.0.1-preview.1.1.gabcdef0 --no-git-tag-version --allow-same-version --no-git-checks",
    "pnpm run build:computer",
    "pnpm exec electron-builder --mac --arm64 --config electron-builder.cjs --publish never -c.mac.identity=- -c.mac.timestamp=none -c.mac.notarize=false -c.dmg.sign=false",
  ]);

  // Legacy npm branch: succeeds without pnpm on PATH
  const npmCalls = await exercise("package-lock.json", ["npm", "npx"]);
  assert.deepEqual(npmCalls, [
    "npm version 0.0.1-preview.1.1.gabcdef0 --no-git-tag-version --allow-same-version --ignore-scripts",
    "npm run build:computer",
    "npx electron-builder --mac --arm64 --config electron-builder.cjs --publish never -c.mac.identity=- -c.mac.timestamp=none -c.mac.notarize=false -c.dmg.sign=false",
  ]);
});
