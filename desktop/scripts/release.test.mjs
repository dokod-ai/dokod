import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";

const root = fileURLToPath(new URL("../", import.meta.url));
const hash = (data, algorithm = "sha512") =>
  createHash(algorithm).update(data).digest(algorithm === "sha512" ? "base64" : "hex");

test("发布前核对更新 ZIP，按装订后的 DMG 重算摘要，组件版本独立", async t => {
  const cwd = await mkdtemp(join(tmpdir(), "dokod-release-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(join(cwd, "release"));
  await mkdir(join(cwd, "dist/computer"), {recursive: true});
  await symlink(join(root, "node_modules"), join(cwd, "node_modules"));
  for (const file of ["scripts/prepare-release.mjs", "daemon/src/computer/release.ts"]) {
    await cp(join(root, file), join(cwd, file));
  }
  const save = (name, data) => writeFile(join(cwd, name), data);
  const zip = "dokod-1.0.1-mac-arm64.zip";
  const dmg = "dokod-1.0.1-mac-arm64.dmg";
  const component = "dokod-computer-1.0.0-mac-arm64.tar.xz";
  await save("package.json", JSON.stringify({ version: "1.0.1", type: "module" }));
  await save("dist/computer/" + component, "component");
  await save("dist/computer/components.json", JSON.stringify({
    computer: { version: "1.0.0", url: "https://dokod.test/" + component, sha256: hash("component", "sha256") },
  }));
  await save("release/" + zip, "zip");
  await save("release/" + dmg, "stapled");
  await save("release/latest-mac.yml", JSON.stringify({
    version: "1.0.1", path: zip, sha512: hash("zip"),
    files: [{url: zip, sha512: hash("zip")}, {url: dmg, sha512: hash("unstapled")}],
  }));
  const prepare = () => execFileSync(process.execPath, ["scripts/prepare-release.mjs"], { cwd, stdio: "pipe" });
  prepare();
  const feed = load(await readFile(join(cwd, "release/latest-mac.yml"), "utf8"));
  assert.equal(feed.files[1].sha512, hash("stapled"));
  assert.equal(feed.files[1].size, 7);
  assert.equal(await readFile(join(cwd, "release", component), "utf8"), "component");
  await save("release/" + zip, "modified");
  assert.throws(prepare);
});
