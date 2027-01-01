import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fstatSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, stat, symlink, truncate, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createRunFiles, runFileMaxBytes } from "./run-files.ts";

const threadId = "thread-1";
const messageId = "message-1";

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(await realpath(tmpdir()), "dokod-run-files-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const image = join(dir, "chart.png");
  await writeFile(image, "local bytes");
  const state = {
    login: { dokodOrigin: "https://dokod.test", sessionId: "session-a" } as { dokodOrigin: string; sessionId: string } | undefined,
    computerId: "mac-a" as string | undefined,
    online: true,
    asked: [] as { url: string; cookie: string | null }[],
    thread: { id: threadId, origin: "task" } as Record<string, unknown>,
    message: {
      id: messageId, threadId, runId: "run-1", role: "assistant", status: "completed", updatedAtUnixMs: String(Date.now()),
      agentItem: { item: { assistantText: { workspaceFiles: [image] } } },
    } as Record<string, unknown>,
    run: { id: "run-1", threadId, workspaceComputerId: "mac-a" } as Record<string, unknown>,
    onFetch: () => {},
    onComputerId: async () => {},
    deliver(...paths: string[]) {
      state.message.agentItem = { item: { assistantText: { workspaceFiles: paths } } };
    },
  };
  const files = createRunFiles({
    getSession: async () => state.login,
    computerId: async () => { await state.onComputerId(); return state.computerId; },
    fetch: async (url, init) => {
      state.asked.push({ url: String(url), cookie: new Headers(init?.headers).get("cookie") });
      if (!state.online) throw new TypeError("offline");
      state.onFetch();
      return Response.json({ code: "OK", data: { thread: state.thread, messages: [state.message], runs: [{ run: state.run }] } });
    },
  });
  const read = (path = image) => files.read({ threadId, messageId, path });
  return { dir, image, state, files, read };
}

test("回复从这台 Mac 交付的文件能读出内容和大小", async t => {
  const { image, state, files, read } = await fixture(t);
  assert.deepEqual(await files.stat({ threadId, messageId, path: image }), { code: "OK", data: { size: 11 } });
  const reply = await read();
  assert.equal(reply.code === "OK" && Buffer.from(reply.data.bytes).toString(), "local bytes");
  assert.equal(reply.code === "OK" && reply.data.modifiedAtMs, (await stat(image)).mtimeMs);
  assert.deepEqual(state.asked, [{
    url: "https://dokod.test/v1/threads/thread-1/conversation/messages/message-1/context?page_size=1",
    cookie: "session_id=session-a",
  }]);
});

test("回复没有交付过的路径被拒，也不透露文件是否存在", async t => {
  const { dir, read } = await fixture(t);
  await writeFile(join(dir, "secret.txt"), "secret");
  assert.deepEqual(await read(join(dir, "secret.txt")), { code: "PERMISSION_DENIED" });
  assert.deepEqual(await read(join(dir, "missing.txt")), { code: "PERMISSION_DENIED" });
});

test("带 ..、相对路径和格式不对的请求直接拒绝，不发请求", async t => {
  const { dir, image, state, files } = await fixture(t);
  for (const path of [`${dir}/sub/../chart.png`, "chart.png", `${image}\0.txt`, `${dir}//chart.png`, 1, undefined])
    assert.deepEqual(await files.read({ threadId, messageId, path }), { code: "INVALID_ARGUMENT" });
  for (const request of [null, "x", { threadId: "../x", messageId, path: image }, { threadId, messageId: "a/b", path: image }])
    assert.deepEqual(await files.read(request), { code: "INVALID_ARGUMENT" });
  assert.equal(state.asked.length, 0);
});

test("只认当前账号已完成的助手回复", async t => {
  const cases: [string, (state: Awaited<ReturnType<typeof fixture>>["state"]) => void][] = [
    ["访客对话", state => { state.thread.origin = "guest"; }],
    ["来源不明", state => { delete state.thread.origin; }],
    ["别的会话", state => { state.thread.id = "thread-2"; }],
    ["用户消息", state => { state.message.role = "user"; }],
    ["还在写", state => { state.message.status = "streaming"; }],
    ["子 Agent", state => { state.message.child = { agentSessionId: "child" }; }],
    ["别的消息", state => { state.message.id = "message-2"; }],
    ["另一台电脑", state => { state.run.workspaceComputerId = "mac-b"; }],
    ["没有电脑记录", state => { delete state.run.workspaceComputerId; }],
    ["这台 Mac 没有登记", state => { state.computerId = undefined; }],
    ["没有完成时间", state => { delete state.message.updatedAtUnixMs; }],
    ["没有登录", state => { state.login = undefined; }],
  ];
  for (const [name, change] of cases) {
    const { state, read } = await fixture(t);
    change(state);
    assert.deepEqual(await read(), { code: "PERMISSION_DENIED" }, name);
  }
});

test("核实期间换了账号就不读", async t => {
  const { state, read } = await fixture(t);
  state.onFetch = () => { state.login = { dokodOrigin: "https://dokod.test", sessionId: "session-b" }; };
  assert.deepEqual(await read(), { code: "PERMISSION_DENIED" });
});

test("读的过程中退出登录或换了登记，读到的内容也不交出去", async t => {
  const changes: ((state: Awaited<ReturnType<typeof fixture>>["state"]) => void)[] = [
    state => { state.login = undefined; },
    state => { state.computerId = "mac-b"; },
    // Signed out while the last check waits for the registration.
    state => { setImmediate(() => { state.login = undefined; }); },
  ];
  for (const change of changes) {
    const { state, files, image } = await fixture(t);
    let checks = 0;
    state.onComputerId = async () => {
      if (++checks !== 2) return;
      change(state);
      await new Promise(resolve => setImmediate(resolve));
    };
    assert.deepEqual(await files.read({ threadId, messageId, path: image }), { code: "PERMISSION_DENIED" });
    assert.equal(checks, 2);
  }
});

test("最后一次核对登录时文件已经关好，之后不再等待任何事", async t => {
  const { image, state, read } = await fixture(t);
  const { ino } = await stat(image);
  const isOpen = () => readdirSync("/dev/fd").some(fd => {
    try { return fstatSync(Number(fd)).ino === ino; } catch { return false; }
  });
  const open: boolean[] = [];
  state.onComputerId = async () => { open.push(isOpen()); };
  assert.equal((await read()).code, "OK");
  assert.deepEqual(open, [false, false]);
});

test("回复完成之后又写过的文件不读", async t => {
  const { image, read } = await fixture(t);
  const later = new Date(Date.now() + 5 * 60_000);
  await utimes(image, later, later);
  assert.deepEqual(await read(), { code: "NOT_FOUND" });
});

test("核实过的文件断线后仍能读，没核实过的不行，换登录要重新核实", async t => {
  const { state, read } = await fixture(t);
  state.online = false;
  assert.deepEqual(await read(), { code: "UNAVAILABLE" });
  state.online = true;
  assert.equal((await read()).code, "OK");
  state.online = false;
  assert.equal((await read()).code, "OK");
  state.login = { dokodOrigin: "https://dokod.test", sessionId: "session-b" };
  assert.deepEqual(await read(), { code: "UNAVAILABLE" });
});

test("路径任何一层是符号链接都不读", async t => {
  const { dir, image, state, read } = await fixture(t);
  const link = join(dir, "link.png");
  await symlink(image, link);
  await mkdir(join(dir, "real"));
  await writeFile(join(dir, "real", "a.png"), "a");
  await symlink(join(dir, "real"), join(dir, "alias"));
  state.deliver(link, join(dir, "alias", "a.png"), join(dir, "real", "a.png"));
  assert.deepEqual(await read(link), { code: "NOT_FOUND" });
  if (process.platform === "darwin") assert.deepEqual(await read(join(dir, "alias", "a.png")), { code: "NOT_FOUND" });
  assert.equal((await read(join(dir, "real", "a.png"))).code, "OK");
});

test("系统自带的 /tmp 链接可以用", { skip: process.platform !== "darwin" }, async t => {
  const { state, read } = await fixture(t);
  const dir = await mkdtemp("/tmp/dokod-run-files-");
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "a.txt"), "a");
  state.deliver(join(dir, "a.txt"));
  assert.equal((await read(join(dir, "a.txt"))).code, "OK");
});

test("目录、管道、已删除和过大的文件不读", async t => {
  const { dir, state, read } = await fixture(t);
  const pipe = join(dir, "pipe");
  execFileSync("mkfifo", [pipe]);
  const large = join(dir, "large.bin");
  await writeFile(large, "");
  await truncate(large, runFileMaxBytes + 1);
  state.deliver(dir, pipe, join(dir, "gone.png"), large);
  assert.deepEqual(await read(dir), { code: "NOT_FOUND" });
  assert.deepEqual(await read(pipe), { code: "NOT_FOUND" });
  assert.deepEqual(await read(join(dir, "gone.png")), { code: "NOT_FOUND" });
  assert.deepEqual(await read(large), { code: "RESOURCE_EXHAUSTED" });
});
