import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const sha256 = data => createHash("sha256").update(data).digest("hex");

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "dokod-setup-workspace-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "scripts"), { recursive: true });
  await mkdir(join(root, "bin"), { recursive: true });
  await mkdir(join(root, "fixtures"), { recursive: true });
  await copyFile(new URL("setup-workspace.sh", import.meta.url), join(root, "scripts/setup-workspace.sh"));

  const gatewayBytes = "gateway-tar-gz";
  const tunnelBytes = "tunnel-tar-gz";
  const serviceBytes = "#!/usr/bin/env bash\necho v0.0.21\n";
  const manifestBytes = '{"version":"test"}\n';

  await writeFile(join(root, "fixtures/gateway"), gatewayBytes);
  await writeFile(join(root, "fixtures/tunnel"), tunnelBytes);
  await writeFile(join(root, "fixtures/service"), serviceBytes);
  await writeFile(join(root, "fixtures/manifest.json"), manifestBytes);

  await writeFile(
    join(root, "workspace-release.json"),
    JSON.stringify({
      nativeGateway: { version: "v0.3.50", sha256: sha256(gatewayBytes) },
      tunnelNative: { version: "v0.1.10", sha256: sha256(tunnelBytes) },
      workspaceService: { version: "v0.0.21", sha256: sha256(serviceBytes) },
      agentVM: { version: "sha-test", sha256: sha256(manifestBytes) },
    }),
  );

  // Mock oras CLI to verify exact public ghcr.io/dokod-ai/* references and anonymous invocations.
  await writeFile(
    join(root, "bin/oras"),
    `#!/usr/bin/env bash
set -euo pipefail
echo "$*" >> "$MOCK_LOG"
case "$1" in
  blob)
    [[ "$2" == "fetch" && "$3" == "--output" ]] || exit 1
    out="$4"
    ref="$5"
    case "$ref" in
      ghcr.io/dokod-ai/tsh-runtime@sha256:*) cp "$MOCK_FIXTURES/gateway" "$out" ;;
      ghcr.io/dokod-ai/tunnel-native@sha256:*) cp "$MOCK_FIXTURES/tunnel" "$out" ;;
      ghcr.io/dokod-ai/dokod-workspace-service-darwin-arm64@sha256:*) cp "$MOCK_FIXTURES/service" "$out" ;;
      *) echo "unexpected ref: $ref" >&2; exit 1 ;;
    esac
    ;;
  pull)
    ref="$2"
    [[ "$3" == "-o" ]] || exit 1
    out="$4"
    [[ "$ref" == "ghcr.io/dokod-ai/dokod-agent-vm:sha-test" ]] || { echo "unexpected pull ref: $ref" >&2; exit 1; }
    cp "$MOCK_FIXTURES/manifest.json" "$out/manifest.json"
    ;;
  *)
    echo "unexpected oras subcommand: $1" >&2
    exit 1
    ;;
esac
`,
    { mode: 0o755 },
  );

  const run = (args = []) =>
    spawnSync("bash", ["scripts/setup-workspace.sh", ...args], {
      cwd: root,
      encoding: "utf8",
      env: {
        PATH: join(root, "bin") + ":" + process.env.PATH,
        MOCK_LOG: join(root, "oras.log"),
        MOCK_FIXTURES: join(root, "fixtures"),
      },
    });

  return { root, run };
}

test("默认模式从公开 ghcr.io/dokod-ai/* 匿名拉取全部 4 个组件", async t => {
  const { root, run } = await fixture(t);
  const result = run();
  assert.equal(result.status, 0, result.stderr);

  const log = (await readFile(join(root, "oras.log"), "utf8")).trim().split("\n");
  assert.equal(log.length, 4);
  assert.match(log[0], /^pull ghcr\.io\/dokod-ai\/dokod-agent-vm:sha-test -o /);
  assert.match(log[1], /^blob fetch --output dist\/cloud\/native-gateway\.tar\.gz ghcr\.io\/dokod-ai\/tsh-runtime@sha256:/);
  assert.match(log[2], /^blob fetch --output dist\/cloud\/tunnel-native-darwin-arm64\.tar\.gz ghcr\.io\/dokod-ai\/tunnel-native@sha256:/);
  assert.match(log[3], /^blob fetch --output dist\/cloud\/bin\/dokod-workspace-service ghcr\.io\/dokod-ai\/dokod-workspace-service-darwin-arm64@sha256:/);
  assert.equal(existsSync(join(root, "dist/agent-vm/manifest.json")), true);
  assert.equal(existsSync(join(root, "dist/cloud/native-gateway.tar.gz")), true);
  assert.equal(existsSync(join(root, "dist/cloud/tunnel-native-darwin-arm64.tar.gz")), true);
  assert.equal(existsSync(join(root, "dist/cloud/bin/dokod-workspace-service")), true);
});

test("--daemon 模式仅拉取 tunnel-native 与 workspace-service", async t => {
  const { root, run } = await fixture(t);
  const result = run(["--daemon"]);
  assert.equal(result.status, 0, result.stderr);

  const log = (await readFile(join(root, "oras.log"), "utf8")).trim().split("\n");
  assert.equal(log.length, 2);
  assert.match(log[0], /ghcr\.io\/dokod-ai\/tunnel-native@sha256:/);
  assert.match(log[1], /ghcr\.io\/dokod-ai\/dokod-workspace-service-darwin-arm64@sha256:/);
  assert.equal(existsSync(join(root, "dist/agent-vm")), false);
  assert.equal(existsSync(join(root, "dist/cloud/native-gateway.tar.gz")), false);
  assert.equal(existsSync(join(root, "dist/cloud/tunnel-native-darwin-arm64.tar.gz")), true);
  assert.equal(existsSync(join(root, "dist/cloud/bin/dokod-workspace-service")), true);
});

test("未知参数立即报错退出", async t => {
  const { run } = await fixture(t);
  const result = run(["--unknown"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Usage:/);
});
