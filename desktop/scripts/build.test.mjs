import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { access, cp, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));

async function buildInScratchProject(t, env = {}) {
  const directory = await mkdtemp(join(tmpdir(), "dokod-desktop-build-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await cp(join(root, "src"), join(directory, "src"), { recursive: true });
  await cp(join(root, "daemon/src"), join(directory, "daemon/src"), { recursive: true });
  await cp(join(root, "tsconfig.json"), join(directory, "tsconfig.json"));
  await cp(join(root, "workspace-release.json"), join(directory, "workspace-release.json"));
  await cp(join(root, "scripts"), join(directory, "scripts"), { recursive: true });
  await symlink(join(root, "node_modules"), join(directory, "node_modules"));
  const result = spawnSync(process.execPath, ["scripts/build.mjs"], {
    cwd: directory,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  assert.equal(result.status, 0, result.stderr);
  return directory;
}

test("构建产出主进程与全部本地页面", async (t) => {
  const directory = await buildInScratchProject(t);

  await access(join(directory, "dist/main.mjs"));
  const recovery = await readFile(join(directory, "dist/recovery.html"), "utf8");
  assert.match(recovery, /id="retry"/u);
});

test("本地页面由 src 目录决定，不靠脚本里的清单", async (t) => {
  const directory = await buildInScratchProject(t);

  const sources = await readFile(join(directory, "dist/main.mjs"), "utf8");
  // A surface the main process loads but the build forgot would only show up
  // as a broken offline start, so the build copies whatever is there.
  assert.match(sources, /recovery\.html/u);
  await access(join(directory, "dist/recovery.html"));
});

test("构建期注入 Team ID 与默认端点配置", async (t) => {
  const directory = await buildInScratchProject(t, {
    DOKOD_APPLE_TEAM_ID: "TEAM123456",
    DOKOD_DEFAULT_APP_ORIGIN: "https://app.custom.example",
  });
  const bundle = await readFile(join(directory, "dist/main.mjs"), "utf8");
  assert.match(bundle, /TEAM123456/u);
  assert.match(bundle, /https:\/\/app\.custom\.example/u);
});
