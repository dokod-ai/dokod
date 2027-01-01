import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { cdn, planRelease, resolveRelease, computerInputs, computerUrl } from "./plan-release.mjs";

const computer = {
  version: "0.0.3", sha256: "a".repeat(64), inputsSha256: "b".repeat(64), url: computerUrl("0.0.3"),
};
const options = { channel: "stable", current: "0.2.9", computer, inputsSha256: computer.inputsSha256 };

test("stable 默认增加 patch，可跳版本，同样的组件输入沿用原包", async () => {
  const read = async path => {
    if (path === "/stable/latest-mac.yml") return "version: 0.2.9\n";
    assert.equal(path, "/v0.2.9/components.json");
    return JSON.stringify({computer});
  };
  const plan = await resolveRelease(options, read);
  assert.equal(plan.version, "0.2.10");
  assert.equal(plan.computerVersion, "0.0.3");
  assert.equal(plan.reuseSha256, computer.sha256);
  assert.equal(planRelease({...options, version: "1.0.0"}).version, "1.0.0");
});

test("组件单独递增，多次预览不占用正式版版本", () => {
  const changed = {...options, inputsSha256: "c".repeat(64)};
  for (const run of ["12.1", "12.2"]) {
    const preview = planRelease({...changed, channel: "preview", run});
    assert.equal(preview.version, "0.2.10-preview." + run);
    assert.equal(preview.computerVersion, "0.0.4-preview." + run);
    assert.equal(preview.reuseSha256, undefined);
  }
  const stable = planRelease(changed);
  assert.equal(stable.version, "0.2.10");
  assert.equal(stable.computerVersion, "0.0.4");
  assert.equal(stable.reuseSha256, undefined);
  const preview = planRelease({...options, channel: "preview", run: "13.1"});
  assert.equal(preview.computerVersion, "0.0.3");
});

test("重复版本、回退、非法版本或无法读取已发布清单时不猜版本", async () => {
  for (const version of ["0.2.9", "0.2.8", "0.2.010", "1.1", "1.0.0-beta", "1.0.0+local", "v1.1.0"]) {
    assert.throws(() => planRelease({...options, version}));
  }
  await assert.rejects(resolveRelease(options, async () => { throw new Error("offline"); }), /offline/);
  assert.throws(() => planRelease({...options, computer: {...computer, inputsSha256: undefined}}));
});

test("仅 Computer 实际使用的构建输入改变组件摘要", async t => {
  const root = await mkdtemp(join(tmpdir(), "dokod-inputs-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  const write = async (path, text) => {
    await mkdir(dirname(join(root, path)), {recursive: true});
    await writeFile(join(root, path), text);
  };
  const files = [
    "build/icon.icns", "native/Package.swift", "native/Sources/dokod-access/main.swift",
    "native/scripts/component.mjs", "native/scripts/sign.mjs",
    "dist/cloud/native-gateway.tar.gz", "dist/cloud/tunnel-native-darwin-arm64.tar.gz",
    "native/licenses/agent-desktop.LICENSE",
    "agent-host/main_darwin.go", "agent-host/go.mod", "agent-host/go.sum", "agent-host/virtualization.entitlements",
    "native/dokod-browser/main.go", "native/dokod-browser/internal/cli/run.go", "native/dokod-browser/go.mod",
    "dist/cloud/bin/dokod-workspace-service",
  ];
  for (const path of files) await write(path, "first");
  const pin = { version: "v1.3.1", sha256: "a".repeat(64) };
  const writeRelease = (agentDesktop, agentVM = pin) =>
    write("workspace-release.json", JSON.stringify({ agentDesktop, agentVM }));
  await writeRelease(pin);
  const original = await computerInputs(root);
  await writeRelease(pin, { ...pin, sha256: "c".repeat(64) });
  assert.notEqual(await computerInputs(root), original);
  await writeRelease({ ...pin, version: "v1.3.2" });
  assert.notEqual(await computerInputs(root), original);
  await writeRelease({ ...pin, sha256: "b".repeat(64) });
  assert.notEqual(await computerInputs(root), original);
  await writeRelease(pin);
  for (const path of ["agent-host/main_test.go", "native/dokod-browser/internal/cli/cli_test.go", "src/main.ts", "native/scripts/build.mjs", "daemon/src/service-process.ts"]) {
    await write(path, "edited");
  }
  assert.equal(await computerInputs(root), original);
  for (const path of files) {
    await write(path, "changed");
    assert.notEqual(await computerInputs(root), original, path);
    await write(path, "first");
  }
});

test("首次发布 Computer 从 0.0.1 构建，不复用其他组件；拒绝未知清单", async () => {
  const read = manifest => async path => path.endsWith(".yml") ? "version: 0.0.1" : JSON.stringify(manifest);
  const initial = read({ workspace: { version: "0.0.1", sha256: "a".repeat(64) } });
  const plan = await resolveRelease(options, initial);
  assert.equal(plan.version, "0.0.2");
  assert.equal(plan.computerVersion, "0.0.1");
  assert.equal(plan.reuseSha256, undefined);
  const preview = await resolveRelease({...options, channel: "preview", run: "8.1"}, initial);
  assert.equal(preview.computerVersion, "0.0.1-preview.8.1");
  await assert.rejects(resolveRelease(options, read({})));
  await assert.rejects(resolveRelease(options, read({ workspace: { version: "0.0.1", sha256: "broken" } })));
});

test("默认使用 dokod.ai/desktop 并拒绝未知来源", async () => {
  assert.equal(cdn, "https://dokod.ai/desktop");
  assert.equal(computerUrl("0.0.3"), "https://dokod.ai/desktop/components/computer/v0.0.3/dokod-computer-0.0.3-mac-arm64.tar.xz");
  // Computer 0.0.6 and earlier were published as ZIP archives.
  const zipped = { ...computer, url: computerUrl("0.0.3", cdn, "zip"), inputsSha256: "f".repeat(64) };
  const next = await resolveRelease(options, async path =>
    path.endsWith(".yml") ? "version: 0.2.9\n" : JSON.stringify({ computer: zipped }));
  assert.equal(next.computerVersion, "0.0.4");
  assert.equal(next.reuseSha256, undefined);
  const badComputer = { ...computer, url: "https://evil.example/dokod-computer-0.0.3-mac-arm64.zip" };
  await assert.rejects(
    resolveRelease(options, async path => path.endsWith(".yml") ? "version: 0.2.9\n" : JSON.stringify({ computer: badComputer })),
    /Unexpected published computer archive/,
  );
});
