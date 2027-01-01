import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { createGitDiscoveryEnvironment } from "../git-environment.mjs";
import { planPushValidation, selectTargets } from "../pre-push.mjs";

describe("pre-push target selection", () => {
  it("selects hygiene and docs checks for markdown-only changes", () => {
    assert.deepEqual(selectTargets(["README.md"], { platform: "linux" }), [
      "verify-oss-hygiene",
      "verify-docs"
    ]);
  });

  it("uses fast web-check on topic branches for ordinary frontend edits", () => {
    assert.deepEqual(
      selectTargets(["web/apps/workbench/src/App.tsx"], {
        strict: false,
        platform: "linux"
      }),
      ["verify-oss-hygiene", "web-check", "verify-web-tests"]
    );
  });

  it("uses full verify-web on main pushes or web build edits", () => {
    assert.deepEqual(
      selectTargets(["web/apps/workbench/src/App.tsx"], {
        strict: true,
        platform: "linux"
      }),
      ["verify-oss-hygiene", "verify-web", "verify-web-tests"]
    );
    assert.deepEqual(
      selectTargets(["tools/voice-input/lock.json"], {
        strict: false,
        platform: "linux"
      }),
      ["verify-oss-hygiene", "verify-web"]
    );
  });

  it("selects desktop source checks only on macOS", () => {
    assert.deepEqual(
      selectTargets(["desktop/src/main.ts"], { platform: "darwin" }),
      ["verify-oss-hygiene", "verify-desktop-source"]
    );
    assert.deepEqual(
      selectTargets(["desktop/src/main.ts"], { platform: "linux" }),
      ["verify-oss-hygiene"]
    );
  });

  it("plans topic vs main push validations against origin/main", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "dokod-pre-push-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const git = (...args) =>
      execFileSync("git", args, {
        cwd: dir,
        env: createGitDiscoveryEnvironment(),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"]
      }).trim();

    git("init", "-b", "main");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test");

    writeFileSync(join(dir, "README.md"), "v1\n");
    git("add", ".");
    git("commit", "-m", "initial");
    const mainSha = git("rev-parse", "HEAD");
    git("update-ref", "refs/remotes/origin/main", mainSha);

    git("checkout", "-b", "chore/topic");
    writeFileSync(join(dir, "README.md"), "v2\n");
    git("add", ".");
    git("commit", "-m", "topic change");
    const topicSha = git("rev-parse", "HEAD");

    const zeroSha = "0".repeat(40);
    const topicPlans = planPushValidation({
      input: [
        `refs/heads/chore/topic ${topicSha} refs/heads/chore/topic ${zeroSha}`,
        `(delete) ${zeroSha} refs/heads/old-branch ${mainSha}`
      ].join("\n"),
      root: dir
    });
    assert.deepEqual(topicPlans, [
      {
        base: mainSha,
        head: topicSha,
        localRef: "refs/heads/chore/topic",
        remoteRef: "refs/heads/chore/topic",
        strict: false
      }
    ]);

    const mainPlans = planPushValidation({
      input: `refs/heads/main ${topicSha} refs/heads/main ${mainSha}\n`,
      root: dir
    });
    assert.deepEqual(mainPlans, [
      {
        base: mainSha,
        head: topicSha,
        localRef: "refs/heads/main",
        remoteRef: "refs/heads/main",
        strict: true
      }
    ]);
  });
});
