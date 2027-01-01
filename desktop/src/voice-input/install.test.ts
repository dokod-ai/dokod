import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { createVoiceInputInstaller } from "./install.ts";
import type { VoiceInputRelease } from "./release.ts";

const runtimeBodies: Record<string, Buffer> = {
  "sherpa-onnx-wasm-web.js": Buffer.from("export default {};"),
  "sherpa-onnx-wasm-web.wasm": Buffer.from("wasm".repeat(64)),
};

interface PackageFixture {
  kind: "streaming" | "offline";
  modelType: "transducer" | "senseVoice";
  languages: string[];
  files: Record<string, { role: "encoder" | "model" | "tokens"; body: Buffer }>;
}

const packageFixtures: Record<string, PackageFixture> = {
  "zh-en-streaming": {
    kind: "streaming",
    modelType: "transducer",
    languages: ["zh", "en"],
    files: {
      "encoder.onnx": { role: "encoder", body: Buffer.from("a".repeat(4096)) },
      "tokens.txt": { role: "tokens", body: Buffer.from("hello\nworld\n") },
    },
  },
  "ja-offline": {
    kind: "offline",
    modelType: "senseVoice",
    languages: ["ja"],
    files: {
      "model.onnx": { role: "model", body: Buffer.from("b".repeat(2048)) },
      "tokens.txt": { role: "tokens", body: Buffer.from("a\nb\n") },
    },
  },
};

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function releaseFor(origin: string, version = "2.0.0"): VoiceInputRelease {
  return {
    version,
    origin,
    runtime: Object.entries(runtimeBodies).map(([name, body]) => ({
      name,
      sizeBytes: body.length,
      sha256: sha256(body),
    })),
    packages: Object.entries(packageFixtures).map(([id, fixture]) => ({
      id,
      kind: fixture.kind,
      modelType: fixture.modelType,
      languages: fixture.languages,
      files: Object.entries(fixture.files).map(([name, file]) => ({
        role: file.role,
        name,
        sizeBytes: file.body.length,
        sha256: sha256(file.body),
      })),
    })),
  };
}

async function publish(corrupt: ReadonlySet<string> = new Set()) {
  const requests: string[] = [];
  const bodies = new Map<string, Buffer>();
  for (const [name, body] of Object.entries(runtimeBodies)) bodies.set(`runtime/${name}`, body);
  for (const [id, fixture] of Object.entries(packageFixtures)) {
    for (const [name, file] of Object.entries(fixture.files)) bodies.set(`packages/${id}/${name}`, file.body);
  }
  for (const path of corrupt) {
    const body = bodies.get(path)!;
    // Same length, different bytes: only the digest can catch this.
    bodies.set(path, Buffer.from("z".repeat(body.length)));
  }
  const server = createServer((request, response) => {
    const path = decodeURIComponent((request.url ?? "/").slice(1));
    requests.push(path);
    const body = bodies.get(path);
    if (!body) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-length": String(body.length) });
    response.end(body);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}/`,
    requests,
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}

const roots: string[] = [];
async function root(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "dokod-voice-root-"));
  roots.push(directory);
  return directory;
}

test.after(async () => {
  await Promise.all(roots.map((directory) => rm(directory, { recursive: true, force: true })));
});

const runtimeRequests = Object.keys(runtimeBodies).map((name) => `runtime/${name}`).sort();

test("下载运行时和所选的语言包、逐个校验后落盘", async () => {
  const source = await publish();
  try {
    const directory = await root();
    const seen: number[] = [];
    const installer = createVoiceInputInstaller({
      root: directory,
      release: releaseFor(source.origin),
      onChange: (state) => seen.push(state.progress),
    });
    await installer.refresh();
    assert.equal(installer.state("zh-en-streaming").status, "absent");

    const state = await installer.prepare("zh-en-streaming");
    assert.equal(state.status, "ready");
    assert.equal(state.packageId, "zh-en-streaming");
    assert.equal(state.progress, 1);
    const base = join(directory, "voice-input");
    assert.match(installer.file("runtime/sherpa-onnx-wasm-web.wasm")!, new RegExp(`^${base}/runtime/2\\.0\\.0/`));
    assert.match(
      installer.file("packages/zh-en-streaming/tokens.txt")!,
      new RegExp(`^${base}/packages/zh-en-streaming/[0-9a-f]{16}/tokens\\.txt$`),
    );
    assert.equal(await readFile(installer.file("packages/zh-en-streaming/tokens.txt")!, "utf8"), "hello\nworld\n");
    assert.equal(seen.length > 0, true);
    assert.deepEqual(seen, [...seen].sort((a, b) => a - b), "进度只向前走");
    assert.equal(seen.at(-1), 1);
    assert.deepEqual(
      source.requests.sort(),
      [...runtimeRequests, "packages/zh-en-streaming/encoder.onnx", "packages/zh-en-streaming/tokens.txt"].sort(),
      "只下载所选的语言包",
    );
  } finally {
    await source.close();
  }
});

test("再选另一个语言包时共用已装好的运行时", async () => {
  const source = await publish();
  try {
    const directory = await root();
    const installer = createVoiceInputInstaller({ root: directory, release: releaseFor(source.origin) });
    await installer.prepare("zh-en-streaming");
    const before = source.requests.length;
    const state = await installer.prepare("ja-offline");
    assert.equal(state.status, "ready");
    assert.deepEqual(source.requests.slice(before).sort(), [
      "packages/ja-offline/model.onnx",
      "packages/ja-offline/tokens.txt",
    ]);
  } finally {
    await source.close();
  }
});

test("哈希对不上就失败，不留半成品", async () => {
  const source = await publish(new Set(["packages/ja-offline/model.onnx"]));
  try {
    const directory = await root();
    const installer = createVoiceInputInstaller({ root: directory, release: releaseFor(source.origin) });
    await assert.rejects(installer.prepare("ja-offline"), /voice input/u);
    assert.equal(installer.state("ja-offline").status, "failed");
    assert.equal(installer.file("packages/ja-offline/model.onnx"), undefined);
    assert.equal(installer.file("runtime/sherpa-onnx-wasm-web.js") !== undefined, true, "运行时本身是好的，仍然可用");
    const base = join(directory, "voice-input");
    assert.deepEqual(await readdir(base), ["packages", "runtime"], "暂存目录不该留下");
    assert.deepEqual(await readdir(join(base, "packages", "ja-offline")), [], "没下完的语言包不留目录");
  } finally {
    await source.close();
  }
});

test("装好以后不再重复下载", async () => {
  const source = await publish();
  try {
    const directory = await root();
    const installer = createVoiceInputInstaller({ root: directory, release: releaseFor(source.origin) });
    await installer.prepare("zh-en-streaming");
    const first = source.requests.length;
    const again = await installer.prepare("zh-en-streaming");
    assert.equal(again.status, "ready");
    assert.equal(source.requests.length, first, "第二次准备不该再发请求");
  } finally {
    await source.close();
  }
});

test("运行时换了版本后旧目录被清掉，语言包内容没变就不必重下", async () => {
  const source = await publish();
  try {
    const directory = await root();
    const first = createVoiceInputInstaller({ root: directory, release: releaseFor(source.origin, "2.0.0") });
    await first.prepare("zh-en-streaming");
    const downloaded = source.requests.length;
    const second = createVoiceInputInstaller({ root: directory, release: releaseFor(source.origin, "3.0.0") });
    await second.refresh();
    assert.equal(second.catalog().find((pkg) => pkg.id === "zh-en-streaming")?.installed, true);
    const state = await second.prepare("zh-en-streaming");
    assert.equal(state.status, "ready");
    assert.deepEqual(await readdir(join(directory, "voice-input", "runtime")), ["3.0.0"]);
    assert.deepEqual(source.requests.slice(downloaded).sort(), runtimeRequests);
  } finally {
    await source.close();
  }
});

test("下载失败后可以重试", async () => {
  let failing = true;
  const bodies = new Map<string, Buffer>();
  for (const [name, body] of Object.entries(runtimeBodies)) bodies.set(`runtime/${name}`, body);
  for (const [name, file] of Object.entries(packageFixtures["zh-en-streaming"]!.files)) {
    bodies.set(`packages/zh-en-streaming/${name}`, file.body);
  }
  const server = createServer((request, response) => {
    const path = decodeURIComponent((request.url ?? "/").slice(1));
    const body = bodies.get(path);
    if (!body || (failing && path === "packages/zh-en-streaming/tokens.txt")) {
      response.writeHead(503).end();
      return;
    }
    response.writeHead(200, { "content-length": String(body.length) });
    response.end(body);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  try {
    const directory = await root();
    const installer = createVoiceInputInstaller({
      root: directory,
      release: releaseFor(`http://127.0.0.1:${port}/`),
    });
    await assert.rejects(installer.prepare("zh-en-streaming"), /voice input/u);
    assert.equal(installer.state("zh-en-streaming").status, "failed");
    failing = false;
    const state = await installer.prepare("zh-en-streaming");
    assert.equal(state.status, "ready");
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
});

test("没有随包清单时是不可用，而不是当成空发布去下载", async () => {
  const directory = await root();
  const installer = createVoiceInputInstaller({ root: directory, release: null });
  await installer.refresh();
  assert.equal(installer.state("zh-en-streaming").status, "unavailable");
  assert.equal((await installer.prepare("zh-en-streaming")).status, "unavailable");
  assert.deepEqual(installer.catalog(), []);
  assert.equal(installer.file("runtime/sherpa-onnx-wasm-web.js"), undefined);
});

test("未知的语言包不下载", async () => {
  const source = await publish();
  try {
    const directory = await root();
    const installer = createVoiceInputInstaller({ root: directory, release: releaseFor(source.origin) });
    await assert.rejects(installer.prepare("fr-streaming"), /Unknown voice input package/u);
    assert.deepEqual(source.requests, []);
    assert.equal(installer.file("packages/zh-en-streaming/tokens.txt"), undefined);
  } finally {
    await source.close();
  }
});

test("目录清单给出每个语言包的语言、类型、大小和是否已装", async () => {
  const source = await publish();
  try {
    const directory = await root();
    const installer = createVoiceInputInstaller({ root: directory, release: releaseFor(source.origin) });
    await installer.refresh();
    const before = installer.catalog();
    assert.deepEqual(
      before.map((pkg) => [pkg.id, pkg.kind, pkg.modelType, pkg.languages, pkg.installed]),
      [
        ["zh-en-streaming", "streaming", "transducer", ["zh", "en"], false],
        ["ja-offline", "offline", "senseVoice", ["ja"], false],
      ],
    );
    assert.equal(before[0]?.sizeBytes, 4096 + "hello\nworld\n".length);
    assert.deepEqual(before[0]?.files, [
      { role: "encoder", name: "encoder.onnx", sizeBytes: 4096 },
      { role: "tokens", name: "tokens.txt", sizeBytes: "hello\nworld\n".length },
    ]);
    await installer.prepare("zh-en-streaming");
    assert.deepEqual(installer.catalog().map((pkg) => pkg.installed), [true, false]);
  } finally {
    await source.close();
  }
});

test("卸载中断后重启清理残余模型，重选时重新下载", async () => {
  const source = await publish();
  try {
    const directory = await root();
    const installer = createVoiceInputInstaller({ root: directory, release: releaseFor(source.origin) });
    await installer.prepare("zh-en-streaming");
    const file = installer.file("packages/zh-en-streaming/encoder.onnx")!;
    await rm(installer.file("packages/zh-en-streaming/tokens.txt")!);
    const again = createVoiceInputInstaller({ root: directory, release: releaseFor(source.origin) });
    await again.refresh();
    assert.equal(again.catalog().find((pkg) => pkg.id === "zh-en-streaming")?.installed, false);
    await assert.rejects(stat(file), { code: "ENOENT" });
    const before = source.requests.length;
    assert.equal((await again.prepare("zh-en-streaming")).status, "ready");
    assert.equal((await stat(file)).isFile(), true);
    assert.deepEqual(source.requests.slice(before).sort(), [
      "packages/zh-en-streaming/encoder.onnx",
      "packages/zh-en-streaming/tokens.txt",
    ]);
  } finally {
    await source.close();
  }
});

test("卸载一个多语言包释放文件，同步目录和状态，重启后仅重新下载选中的包", async (t) => {
  const source = await publish();
  t.after(source.close);
  const options = { root: await root(), release: releaseFor(source.origin) };
  const changes: unknown[] = [];
  const installer = createVoiceInputInstaller({ ...options, onChange: (state) => changes.push(state) });
  const id = "zh-en-streaming";
  const model = "packages/zh-en-streaming/encoder.onnx";
  const other = "packages/ja-offline/model.onnx";
  await installer.prepare(id);
  await installer.prepare("ja-offline");
  const path = installer.file(model)!;
  assert.equal((await stat(path)).size, 4096);
  const before = source.requests.length;
  const absent = { packageId: id, status: "absent", progress: 0 };
  assert.deepEqual(await installer.removePackage(id), absent);
  assert.deepEqual(changes.at(-1), absent);
  assert.deepEqual(installer.state(id), absent);
  assert.equal(installer.catalog().find((pkg) => pkg.id === id)?.installed, false);
  assert.equal(installer.file(model), undefined);
  await assert.rejects(stat(path), { code: "ENOENT" });
  const restarted = createVoiceInputInstaller(options);
  await restarted.refresh();
  assert.deepEqual(restarted.state(id), absent);
  assert.equal(restarted.state("ja-offline").status, "ready");
  assert.deepEqual(await readFile(restarted.file(other)!), packageFixtures["ja-offline"].files["model.onnx"].body);
  for (const [name, body] of Object.entries(runtimeBodies)) {
    assert.deepEqual(await readFile(restarted.file("runtime/" + name)!), body);
  }
  assert.equal(source.requests.length, before);
  assert.equal((await restarted.prepare(id)).status, "ready");
  assert.equal((await stat(path)).size, 4096);
  assert.deepEqual(source.requests.slice(before).sort(), [model, "packages/zh-en-streaming/tokens.txt"]);
});

test("卸载拒绝清单外和下载中的包，卸载期间重选同包等待文件删除完成", async (t) => {
  const source = await publish();
  t.after(source.close);
  const installer = createVoiceInputInstaller({ root: await root(), release: releaseFor(source.origin) });
  const id = "ja-offline";
  const installing = installer.prepare(id);
  assert.equal(await installer.removePackage(id), null);
  await installing;
  assert.equal(await installer.removePackage("../runtime"), null);
  const removing = installer.removePackage(id);
  const reinstalling = installer.prepare(id);
  assert.equal((await removing)?.status, "absent");
  assert.equal((await reinstalling).status, "ready");
  assert.ok(installer.file("packages/ja-offline/model.onnx"));
  assert.equal(source.requests.filter((path) => path === "packages/ja-offline/model.onnx").length, 2);
});

test("删除中断时根据磁盘完整性保留就绪或允许重试清理", async (t) => {
  if (process.getuid?.() === 0) return t.skip("root bypasses directory permissions");
  const source = await publish();
  t.after(source.close);
  const installer = createVoiceInputInstaller({ root: await root(), release: releaseFor(source.origin) });
  const id = "ja-offline";
  await installer.prepare(id);
  const model = installer.file("packages/ja-offline/model.onnx")!;
  const directory = dirname(model);
  const refuseDeletion = async () => {
    await chmod(directory, 0o500);
    try {
      await assert.rejects(installer.removePackage(id), { code: "EACCES" });
    } finally {
      await chmod(directory, 0o700);
    }
  };
  await refuseDeletion();
  assert.equal(installer.state(id).status, "ready");
  await rm(model);
  await refuseDeletion();
  assert.equal(installer.state(id).status, "failed");
  assert.equal((await installer.removePackage(id))?.status, "absent");
  await assert.rejects(stat(directory), { code: "ENOENT" });
});

test("启动时清不掉的残包报告失败并可重试，不影响其他残留的清理", async (t) => {
  if (process.getuid?.() === 0) return t.skip("root bypasses directory permissions");
  const source = await publish();
  t.after(source.close);
  const options = { root: await root(), release: releaseFor(source.origin) };
  const base = join(options.root, "voice-input");
  const first = createVoiceInputInstaller(options);
  await first.prepare("zh-en-streaming");
  await first.prepare("ja-offline");
  const directory = dirname(first.file("packages/ja-offline/model.onnx")!);
  await rm(join(directory, "tokens.txt"));
  // Listed after the stuck package, or in later steps of the scan.
  const outdated = [join(base, "packages/zh-en-streaming/outdated"), join(base, "packages/zz-unknown"), join(base, "1.0.0")];
  const stuckStage = join(base, ".stage-stuck");
  for (const path of [...outdated, stuckStage]) {
    await mkdir(path);
    await writeFile(join(path, "model.onnx"), "old");
  }
  await chmod(directory, 0o500);
  await chmod(stuckStage, 0o500);
  t.after(async () => {
    for (const path of [directory, stuckStage]) await chmod(path, 0o700).catch(() => {});
  });

  const again = createVoiceInputInstaller(options);
  await again.refresh();
  assert.deepEqual(again.state("ja-offline"), { packageId: "ja-offline", status: "failed", progress: 0 });
  assert.equal(again.catalog().find((pkg) => pkg.id === "ja-offline")?.installed, false);
  assert.equal(again.state("zh-en-streaming").status, "ready");
  for (const path of outdated) await assert.rejects(stat(path), { code: "ENOENT" });

  // Still refused: the package stays failed. Once the folder can be written, the retry frees the disk.
  await assert.rejects(again.removePackage("ja-offline"), { code: "EACCES" });
  assert.equal(again.state("ja-offline").status, "failed");
  await chmod(directory, 0o700);
  assert.equal((await again.removePackage("ja-offline"))?.status, "absent");
  await assert.rejects(stat(directory), { code: "ENOENT" });
});

test("启动时读不了的包不自动删除，报告失败后可由用户卸载或重新下载", async (t) => {
  if (process.getuid?.() === 0) return t.skip("root bypasses directory permissions");
  const source = await publish();
  t.after(source.close);
  const options = { root: await root(), release: releaseFor(source.origin) };
  const first = createVoiceInputInstaller(options);
  await first.prepare("ja-offline");
  const model = first.file("packages/ja-offline/model.onnx")!;
  const directory = dirname(model);
  t.after(() => chmod(directory, 0o700).catch(() => {}));
  for (const retry of ["prepare", "removePackage"] as const) {
    await chmod(directory, 0o000);
    const again = createVoiceInputInstaller(options);
    await again.refresh();
    assert.equal(again.state("ja-offline").status, "failed");
    await chmod(directory, 0o700);
    assert.equal((await stat(model)).size, 2048);
    assert.equal((await again[retry]("ja-offline"))?.status, retry === "prepare" ? "ready" : "absent");
  }
  await assert.rejects(stat(directory), { code: "ENOENT" });
});
