import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { appendFile, copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { load } from "js-yaml";

const root = fileURLToPath(new URL("../", import.meta.url));
const builder = createRequire(import.meta.url)("../electron-builder.cjs");
const verify = (...images) =>
  spawnSync(process.execPath, [join(root, "scripts/verify-dmg.mjs"), ...images], { encoding: "utf8" });

test("打包配置将 DMG 设为 LZMA，并保留签名设置", () => {
  const packager = { config: { dmg: { ...builder.dmg } } };
  builder.beforePack({ packager });
  assert.deepEqual(packager.config.dmg, { sign: true, format: "ULMO" });
});

test("正式流水线在装订之后、计算更新清单之前校验 DMG", async () => {
  const { jobs } = load(await readFile(join(root, "../.github/workflows/desktop-build.yml"), "utf8"));
  const step = text => jobs.build.steps.findIndex(({ run }) => run?.includes(text));
  const check = step("node scripts/verify-dmg.mjs release/*.dmg");
  assert.ok(step("stapler staple") >= 0 && step("stapler staple") < check);
  assert.ok(check < step("scripts/prepare-release.mjs"));
  assert.match(jobs.build.steps[check].run, /codesign --verify --strict --verbose=2 release\/\*\.dmg/);
});

test("只接受 LZMA 压缩且包内 App 签名有效的 DMG", async t => {
  const cwd = await mkdtemp(join(tmpdir(), "dokod-verify-dmg-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const source = join(cwd, "source");
  const app = join(source, "dokod.app");
  const program = join(app, "Contents/MacOS/dokod");
  await mkdir(join(app, "Contents/MacOS"), { recursive: true });
  await mkdir(join(app, "Contents/Resources"));
  await copyFile("/usr/bin/true", program);
  await writeFile(join(app, "Contents/Resources/data"), "signed");
  await writeFile(join(app, "Contents/Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleExecutable</key><string>dokod</string>
<key>CFBundleIdentifier</key><string>ai.dokod.test</string></dict></plist>`);
  execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", app], { stdio: "pipe" });
  const changed = join(cwd, "changed");
  await cp(source, changed, { recursive: true });
  await appendFile(join(changed, "dokod.app/Contents/Resources/data"), "changed");
  const create = async (name, format, folder) => {
    const image = join(cwd, name);
    await promisify(execFile)("/usr/bin/hdiutil",
      ["create", "-quiet", "-srcfolder", folder, "-volname", name, "-format", format, image]);
    return image;
  };
  const [lzma, zlib, tampered] = await Promise.all([
    create("lzma.dmg", "ULMO", source),
    create("zlib.dmg", "UDZO", source),
    create("tampered.dmg", "ULMO", changed),
  ]);

  const good = verify(lzma);
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /ULMO/);

  const wrongFormat = verify(zlib);
  assert.notEqual(wrongFormat.status, 0);
  assert.match(wrongFormat.stderr, /is UDZO, expected ULMO/);

  const badSignature = verify(tampered);
  assert.notEqual(badSignature.status, 0);
  assert.match(badSignature.stderr, /a sealed resource is missing or invalid/);

  for (const images of [[], [lzma, lzma]]) {
    const wrongCount = verify(...images);
    assert.notEqual(wrongCount.status, 0);
    assert.match(wrongCount.stderr, /Expected exactly one disk image/);
  }
});
