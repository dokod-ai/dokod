import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { load } from "js-yaml";

const workflowRaw = path => readFile(new URL("../../.github/" + path, import.meta.url), "utf8");
const workflow = async path => load(await workflowRaw(path));
const { jobs: { build, publish } } = await workflow("workflows/desktop-build.yml");
const gate = publish.steps[0];

test("只有 stable 复用 main CI，所有渠道仍构建并验证签名包", async () => {
  const action = await workflow("actions/verify-desktop/action.yml");
  const actionRaw = await workflowRaw("actions/verify-desktop/action.yml");
  const buildRaw = await workflowRaw("workflows/desktop-build.yml");
  const ci = await workflow("workflows/desktop-ci.yml");

  assert.equal(action.inputs["run-tests"].default, "true");
  assert.equal(action.inputs["with-workspace"].default, "true");
  assert.ok(!actionRaw.includes("oras login"), "verify-desktop must pull public GHCR anonymously without oras login");
  assert.ok(!buildRaw.includes("publish.sh"), "desktop-build must not reference removed legacy CloudFront publish.sh");
  assert.ok(!buildRaw.includes("cloudfront.net"), "desktop-build must not reference CloudFront");
  assert.doesNotMatch(buildRaw, /TeamIdentifier=[A-Z0-9]{10}|\([A-Z0-9]{10}\)/, "desktop-build must inject Apple Team ID via vars.DOKOD_APPLE_TEAM_ID");
  assert.equal(build.env.DOKOD_APPLE_TEAM_ID, "${{ vars.DOKOD_APPLE_TEAM_ID }}");

  const checks = action.runs.steps.filter(step => step.if).map(step => step.run).join("\n");
  for (const cmd of ["go test", "pnpm run typecheck", "tsc -p daemon", "pnpm test", "pnpm run test:daemon"]) {
    assert.ok(checks.includes(cmd), cmd);
  }
  assert.ok(action.runs.steps.some(s => !s.if && s.run === "pnpm run build"));
  assert.ok(action.runs.steps.some(s => typeof s.run === "string" && s.run.includes("@dokod/auth... build")));

  // Desktop CI runs the same checks in one job, with the source checks next to the daemon tests.
  const prepareCi = ci.jobs.checks.steps.find(s => s.uses === "./.github/actions/verify-desktop");
  assert.equal(prepareCi.with["with-workspace"], "true");
  assert.ok(ci.jobs.checks.steps.some(s => s.run === "bash scripts/ci-checks.sh"));

  const prepare = build.steps.find(s => s.uses === "./.github/actions/verify-desktop");
  assert.equal(prepare.with["run-tests"], "${{ inputs.channel != 'stable' }}");
  for (const script of ["verify-desktop.mjs", "verify-computer.mjs"]) {
    assert.ok(build.steps.some(s => !s.if && s.run?.includes(script)));
  }
  assert.equal(publish.needs, "build");
  assert.equal(gate.if, "inputs.channel == 'stable'");
  assert.equal(publish.permissions.actions, "read");
});

// Exercise the actual publish step without a GitHub token or a network call.
function check(state) {
  return spawnSync("bash", ["-c", `
    gh() {
      [[ "$1" == api && "$2" == 'repos/org/desktop/actions/workflows/desktop-ci.yml/runs?branch=main&event=push&head_sha=abc123&per_page=1' ]] || return 42
      if [[ "$STATE" == missing ]]; then return 0; fi
      if [[ "$STATE" == unavailable ]]; then return 1; fi
      echo "test-url $STATE"
    }
    sleep() { STATE=success; }
    ${gate.run}
  `], { encoding: "utf8", timeout: 3000, env: {
    PATH: process.env.PATH, STATE: state, GITHUB_REPOSITORY: "org/desktop", GITHUB_SHA: "abc123",
  } });
}

test("只放行当前提交成功的 main push CI，未完成时等待", () => {
  for (const state of ["success", "queued", "in_progress"]) {
    const result = check(state);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /success/);
  }
  for (const state of ["failure", "cancelled", "skipped", "missing", "unavailable"]) {
    assert.equal(check(state).status, 1, state);
  }
});
