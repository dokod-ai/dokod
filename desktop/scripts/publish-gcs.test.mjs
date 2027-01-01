import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { computerUrl } from "./plan-release.mjs";

const imageLayers = ["vmlinuz.xz", "initrd.xz", "root.img.xz"];
const imageManifest = JSON.stringify({ kernel_xz_sha256: "k", initrd_sha256: "i", initrd_xz_sha256: "i", root_xz_sha256: "r" });
const feed = "gcs/test-bucket/desktop/stable/latest-mac.yml";

async function fixture(t, component = "0.0.2") {
  const root = await mkdtemp(join(tmpdir(), "dokod-gcs-publication-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const save = (name, data) => mkdir(join(root, name, ".."), {recursive: true}).then(() => writeFile(join(root, name), data, {mode: 0o755}));
  const read = name => readFile(join(root, name), "utf8");
  await mkdir(join(root, "scripts"), {recursive: true});
  await copyFile(new URL("publish-gcs.sh", import.meta.url), join(root, "scripts/publish-gcs.sh"));
  // Keep the production shell script and replace only gcloud and curl; the bucket is a local directory.
  await save("bin/gcloud", `#!/bin/bash
set -eu
[[ "$1" == storage ]] || exit 1
op=$2
shift 2
match= clobber=1 mime=
args=()
for arg in "$@"; do
  case "$arg" in
    --no-clobber) clobber=0 ;;
    --if-generation-match=*) match=\${arg#*=} ;;
    --content-type=*) mime=\${arg#*=} ;;
    --*) ;;
    *) args+=("$arg") ;;
  esac
done
path() { echo "$RUNNER_TEMP/gcs/\${1#gs://}"; }
case "$op" in
  objects) [[ "\${args[0]}" == describe && -e "$(path "\${args[1]}")" ]] || exit 1; cat "$(path "\${args[1]}").generation" ;;
  cat) cat "$(path "\${args[0]}")" ;;
  cp)
    dest=$(path "\${args[1]}")
    current=0
    [[ ! -e "$dest.generation" ]] || current=$(cat "$dest.generation")
    [[ -z "$match" || "$match" == "$current" ]] || exit 1
    if [[ $clobber == 0 && -e "$dest" ]]; then exit 0; fi
    mkdir -p "$(dirname "$dest")"
    cp "\${args[0]}" "$dest"
    echo $((current + 1)) > "$dest.generation"
    echo "$mime $dest" >> "$RUNNER_TEMP/puts"
    ;;
  *) exit 1 ;;
esac
`);
  await save("bin/curl", `#!/bin/bash
set -eu
for arg in "$@"; do
  case "$arg" in https://dokod.ai/desktop/*) path="\${arg#https://dokod.ai/desktop/}" ;; esac
done
cp "$RUNNER_TEMP/gcs/test-bucket/desktop/$path" "\${!#}"
`);
  await save("workspace-release.json", JSON.stringify({ agentVM: { version: "sha-test" } }));
  await copyFile(new URL("agent-vm-layers.mjs", import.meta.url), join(root, "scripts/agent-vm-layers.mjs"));
  await save("release/agent-vm/manifest.json", imageManifest);
  for (const file of imageLayers) await save("release/agent-vm/" + file, file);
  const componentArchive = `dokod-computer-${component}-mac-arm64.tar.xz`;
  const sha256 = createHash("sha256").update("component").digest("hex");
  await save("release/latest-mac.yml", "version: 0.0.2\n");
  await save("release/components.json", JSON.stringify({
    computer: { version: component, url: computerUrl(component), sha256 },
  }));
  await save("release/" + componentArchive, "component");
  await save("release/dokod-0.0.2-mac-arm64.dmg", "dmg");
  await save("release/dokod-0.0.2-mac-arm64.zip", "zip");
  const run = (env = {}) => spawnSync("bash", ["scripts/publish-gcs.sh"], {cwd: root, encoding: "utf8", env: {
    PATH: join(root, "bin") + ":" + process.env.PATH, RUNNER_TEMP: root, GITHUB_STEP_SUMMARY: join(root, "summary"),
    RELEASE_CHANNEL: "stable", DESKTOP_VERSION: "0.0.2", DOKOD_DESKTOP_RELEASE_BUCKET: "test-bucket", ...env,
  }});
  return {run, read, save, root};
}

test("首次发布先放组件与安装包，最后才创建 feed", async t => {
  const {run, read} = await fixture(t);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await read(feed), "version: 0.0.2\n");
  assert.equal(await read("gcs/test-bucket/desktop/components/computer/v0.0.2/dokod-computer-0.0.2-mac-arm64.tar.xz"), "component");
  assert.equal(await read("gcs/test-bucket/desktop/components/agent-vm/sha-test/manifest.json"), imageManifest);
  for (const file of imageLayers) {
    assert.equal(await read("gcs/test-bucket/desktop/components/agent-vm/sha-test/" + file), file);
  }
  assert.equal(await read("gcs/test-bucket/desktop/stable/dokod-0.0.2-mac-arm64.zip"), "zip");
  assert.equal(await read("gcs/test-bucket/desktop/v0.0.2/dokod-0.0.2-mac-arm64.dmg"), "dmg");
  const puts = (await read("puts")).trim().split("\n");
  assert.match(puts[0], /^application\/x-xz .*components\/computer\/v0\.0\.2\/dokod-computer-0\.0\.2-mac-arm64\.tar\.xz$/u);
  assert.ok(puts.some(line => /^application\/x-xz .*components\/agent-vm\/sha-test\/root\.img\.xz$/u.test(line)));
  assert.match(puts.at(-1), /^text\/yaml .*stable\/latest-mac\.yml$/u);
  const summary = await read("summary");
  assert.equal(
    summary,
    "Desktop 0.0.2 · Computer 0.0.2\n\n[DMG](https://dokod.ai/desktop/v0.0.2/dokod-0.0.2-mac-arm64.dmg) · [ZIP](https://dokod.ai/desktop/v0.0.2/dokod-0.0.2-mac-arm64.zip)\n",
  );
  assert.doesNotMatch(summary, /cloudfront\.net/u);
});

test("从旧版本升级，重试不动 feed，更新的 feed 不被回滚", async t => {
  const {run, read, save, root} = await fixture(t);
  await save(feed, "version: 0.0.1\n");
  await save(feed + ".generation", "7\n");
  const upgrade = run();
  assert.equal(upgrade.status, 0, upgrade.stderr);
  assert.equal(await read(feed), "version: 0.0.2\n");
  const puts = (await read("puts")).split("\n").length;
  assert.equal(run().status, 0);
  assert.equal((await read("puts")).split("\n").length, puts);
  await save(feed, "version: 0.0.10\n");
  assert.equal(run({GITHUB_OUTPUT: join(root, "output")}).status, 0);
  assert.equal(await read("output"), "superseded=true\n");
  assert.equal(await read(feed), "version: 0.0.10\n");
});

test("同版本 feed 内容不同，或已有组件/安装包内容不同，都不继续", async t => {
  const {run, save} = await fixture(t);
  await save(feed, "version: 0.0.2\nsha512: other\n");
  await save(feed + ".generation", "1\n");
  assert.notEqual(run().status, 0);
  const second = await fixture(t);
  await second.save("gcs/test-bucket/desktop/stable/dokod-0.0.2-mac-arm64.zip", "different");
  await second.save("gcs/test-bucket/desktop/stable/dokod-0.0.2-mac-arm64.zip.generation", "1\n");
  assert.notEqual(second.run().status, 0);
  assert.equal(existsSync(join(second.root, feed)), false);
  const third = await fixture(t);
  await third.save("gcs/test-bucket/desktop/components/computer/v0.0.2/dokod-computer-0.0.2-mac-arm64.tar.xz", "different");
  await third.save("gcs/test-bucket/desktop/components/computer/v0.0.2/dokod-computer-0.0.2-mac-arm64.tar.xz.generation", "1\n");
  assert.notEqual(third.run().status, 0);
  assert.equal(existsSync(join(third.root, feed)), false);
});

const preview = { RELEASE_CHANNEL: "preview", DESKTOP_VERSION: "0.0.3-preview.30.1" };
const previewDmg = "dokod-0.0.3-preview.30.1-mac-arm64.dmg";

test("preview 发布独立的 DMG 与组件，保留正式更新源和已有镜像", async t => {
  const component = "0.0.5-preview.30.1";
  const {run, read, save} = await fixture(t, component);
  await save(feed, "version: 0.0.2\n");
  await save(feed + ".generation", "7\n");
  const image = "gcs/test-bucket/desktop/components/agent-vm/sha-test/root.img.xz";
  await save(image, "root.img.xz");
  await save(image + ".generation", "3\n");
  await save("release/" + previewDmg, "signed preview");
  const result = run(preview);
  assert.equal(result.status, 0, result.stderr);
  const key = "v" + preview.DESKTOP_VERSION + "/" + previewDmg;
  assert.equal(await read("gcs/test-bucket/desktop/" + key), "signed preview");
  const summary = await read("summary");
  assert.ok(summary.includes(`Desktop ${preview.DESKTOP_VERSION} · Computer ${component}`));
  assert.ok(summary.includes("https://dokod.ai/desktop/" + key));
  assert.equal(await read("gcs/test-bucket/" + new URL(computerUrl(component)).pathname.slice(1)), "component");
  assert.equal(await read(image + ".generation"), "3\n");
  assert.equal(await read(feed), "version: 0.0.2\n");
  assert.equal(await read(feed + ".generation"), "7\n");
  const puts = await read("puts");
  assert.doesNotMatch(puts, /\/stable\/|latest-mac\.yml/);
  assert.equal(run(preview).status, 0);
  assert.equal(await read("puts"), puts);
  await save("release/" + previewDmg, "different bytes");
  assert.notEqual(run(preview).status, 0);
});

test("preview 复用已发布的组件时也不创建正式更新源", async t => {
  const {run, root, read, save} = await fixture(t);
  await save("release/" + previewDmg, "signed preview");
  await save("gcs/test-bucket/desktop/components/computer/v0.0.2/dokod-computer-0.0.2-mac-arm64.tar.xz", "component");
  const result = run(preview);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(join(root, feed)), false);
  assert.doesNotMatch(await read("puts"), /\/stable\/|\/computer\//);
});

test("渠道与版本不匹配时，发布前即拒绝", async t => {
  const {run, root} = await fixture(t);
  for (const env of [{RELEASE_CHANNEL: "preview"}, {DESKTOP_VERSION: preview.DESKTOP_VERSION}, {RELEASE_CHANNEL: ""}]) {
    assert.notEqual(run(env).status, 0);
    assert.equal(existsSync(join(root, "puts")), false);
  }
});
