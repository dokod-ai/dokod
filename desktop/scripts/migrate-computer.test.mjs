import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { computerDirectory } from "../daemon/src/account.ts";

test("macOS 脚本按客户端的账号目录迁移两种域名，预览和重复执行不覆盖", { skip: process.platform !== "darwin" }, async t => {
  const home = await mkdtemp("/tmp/dokod-move-");
  t.after(() => rm(home, { recursive: true, force: true }));
  const root = join(home, "Library/Application Support/ai.dokod.mac");
  const run = (...args) => promisify(execFile)("/bin/bash", ["scripts/migrate-computer.sh", ...args],
    { env: { ...process.env, HOME: home } });
  const seed = async (accountId, origin) => {
    const hash = createHash("sha256").update(origin + "\0" + accountId).digest("hex");
    const dir = join(root, "owners", hash, "computer");
    await mkdir(join(dir, "agent"), { recursive: true, mode: 0o700 });
    await writeFile(join(dir, "agent/data.img"), origin);
    return dir;
  };
  const old = await seed("A", "https://dokod.ai");
  const recent = await seed("A", "https://app.dokod.ai");
  await seed("B", "https://dokod.ai");
  await writeFile(join(root, "auth.json"), JSON.stringify({ accountId: "A" }));
  const target = computerDirectory(root, { accountId: "A" });
  const disk = dir => readFile(join(dir, "agent/data.img"), "utf8");
  const original = await stat(recent);
  const calls = [];
  const server = createServer((req, res) => {
    calls.push(req.method + " " + req.url);
    res.end(JSON.stringify({ code: "OK" }));
  });
  await new Promise(resolve => server.listen(join(root, "daemon.sock"), resolve));
  t.after(() => server.close());
  await run();
  assert.deepEqual(calls, []);
  await assert.rejects(stat(target), { code: "ENOENT" });
  await run("--apply");
  assert.deepEqual(calls, ["POST /exit"]);
  assert.equal((await stat(target)).ino, original.ino);
  await run("--apply", "A", "B");
  assert.equal(await disk(target), "https://app.dokod.ai");
  assert.equal(await disk(old), "https://dokod.ai");
  assert.equal(await disk(computerDirectory(root, { accountId: "B" })), "https://dokod.ai");
});
