import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { messages } from "./i18n/messages.ts";
import { createRelocation, onReadOnlyVolume, type RelocationHost } from "./install-location.ts";

async function temporary(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), "dokod-location-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function fixture(t: test.TestContext, options: {
  installed?: string; answers?: number[]; move?: () => boolean;
} = {}) {
  const applications = await temporary(t);
  if (options.installed !== undefined) {
    const contents = join(applications, "dokod.app/Contents");
    await mkdir(contents, { recursive: true });
    await writeFile(join(contents, "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>${options.installed}</string></dict></plist>`);
  }
  const events: string[] = [];
  const answers = options.answers ?? [1];
  const host: RelocationHost = {
    bundle: "/Volumes/dokod/dokod.app", version: "0.0.10", applications,
    text: () => messages["zh-CN"],
    async ask({ message, buttons }) {
      events.push(message);
      return answers.shift() ?? buttons.length - 1;
    },
    move() { events.push("move"); return options.move?.() ?? true; },
    open(bundle) { events.push("open " + bundle.slice(applications.length)); },
    async log() { events.push("log"); },
  };
  return { events, relocation: createRelocation(host) };
}

const offerMove = "将 dokod 移到「应用程序」？";

test("磁盘映像算只读位置，普通目录和仅缺少权限的目录不算", { skip: process.platform !== "darwin" }, async t => {
  const root = await temporary(t);
  const bundle = join(root, "source/dokod.app");
  await mkdir(bundle, { recursive: true });
  assert.equal(await onReadOnlyVolume(bundle), false);
  await chmod(bundle, 0o555);
  assert.equal(await onReadOnlyVolume(bundle), false);
  await chmod(bundle, 0o755);
  assert.equal(await onReadOnlyVolume(join(root, "missing.app")), false);

  const image = join(root, "dokod.dmg");
  const mount = join(root, "mount");
  execFileSync("hdiutil", ["create", "-quiet", "-srcfolder", join(root, "source"), "-format", "UDZO", image]);
  execFileSync("hdiutil", ["attach", "-quiet", "-nobrowse", "-mountpoint", mount, image]);
  try {
    assert.equal(await onReadOnlyVolume(join(mount, "dokod.app")), true);
  } finally {
    execFileSync("hdiutil", ["detach", "-quiet", "-force", mount]);
  }
});

test("没有安装或安装的版本更旧时移动", async t => {
  for (const installed of [undefined, "0.0.9", "0.0.10-preview.1", "unreadable"]) {
    const { events, relocation } = await fixture(t, { installed });
    assert.equal(await relocation.offer(), true);
    assert.deepEqual(events, [offerMove, "move"], installed);
  }
});

test("已安装相同或更新的版本时改为打开它，不覆盖", async t => {
  for (const installed of ["0.0.10", "0.1.0"]) {
    const { events, relocation } = await fixture(t, { installed });
    assert.equal(await relocation.offer(), true);
    assert.deepEqual(events, [`「应用程序」中已安装 dokod ${installed}`, "open /dokod.app"]);
  }
});

test("选择暂不时留在当前位置，之后可以再次询问", async t => {
  const { events, relocation } = await fixture(t, { answers: [0, 1] });
  assert.equal(await relocation.offer(), false);
  assert.equal(await relocation.offer(), true);
  assert.deepEqual(events, [offerMove, offerMove, "move"]);
});

test("移动失败或取消管理员授权时提示手动拖动", async t => {
  const failed = await fixture(t, { move: () => { throw new Error("User rejected the authorization request"); } });
  assert.equal(await failed.relocation.offer(), false);
  assert.deepEqual(failed.events, [offerMove, "move", "log", "未能移动 dokod"]);
  const refused = await fixture(t, { move: () => false });
  assert.equal(await refused.relocation.offer(), false);
  assert.deepEqual(refused.events, [offerMove, "move", "未能移动 dokod"]);
});

test("弹窗打开期间的重复请求共用同一次询问", async t => {
  const { events, relocation } = await fixture(t);
  assert.deepEqual(await Promise.all([relocation.offer(), relocation.offer()]), [true, true]);
  assert.deepEqual(events, [offerMove, "move"]);
});
