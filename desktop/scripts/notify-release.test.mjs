import assert from "node:assert/strict";
import test from "node:test";
import { card, changes, send } from "./notify-release.mjs";

const env = {
  GITHUB_REPOSITORY: "dokod-ai/dokod", GITHUB_RUN_ID: "8", GITHUB_SHA: "b".repeat(40),
  GITHUB_ACTOR: "operator", DESKTOP_VERSION: "0.3.8", PREVIOUS_VERSION: "0.3.7",
  COMPUTER_VERSION: "0.1.2", PUBLISH_RESULT: "success", DMG_URL: "https://example.org/desktop.dmg",
};
const old = "a".repeat(40);
const commit = { parents: [{}], commit: { message: "fix: gateway\n\nprivate details" } };

test("按上次正式版匹配成功的发布，跳过预览、失败和当前运行", () => {
  const api = path => {
    if (path.startsWith("actions/workflows/")) return { workflow_runs: [8, 7, 6, 5].map(id => ({ id, head_sha: id === 5 ? old : "other" })) };
    if (path.startsWith("actions/runs/")) {
      const id = path.split("/")[2];
      assert.notEqual(id, "8");
      return { jobs: [{ conclusion: id === "6" ? "failure" : "success", steps: [
        { name: "Desktop stable 0.3.7", conclusion: id === "7" ? "skipped" : "success" },
      ] }] };
    }
    assert.equal(path, `compare/${old}...${env.GITHUB_SHA}`);
    return { status: "ahead", commits: [commit] };
  };
  const { card: message } = card(env, changes(env, api));
  assert.equal(message.header.template, "green");
  assert.match(message.header.title.content, /发布成功/);
  const body = message.elements[0].text.content;
  for (const part of ["0.3.8", "0.1.2", "operator", "fix: gateway"]) assert.ok(body.includes(part));
  assert.ok(!body.includes("private details"));
  assert.deepEqual(message.elements[1].actions.map(a => a.url), [
    "https://github.com/dokod-ai/dokod/actions/runs/8", env.DMG_URL,
    `https://github.com/dokod-ai/dokod/compare/${old}...${env.GITHUB_SHA}`,
  ]);
});

test("没有发布记录时标明近期提交，失败卡片不提供下载", () => {
  const history = changes(env, path => path.startsWith("commits?") ? [commit] : { workflow_runs: [] });
  const { card: message } = card({ ...env, PUBLISH_RESULT: "failure" }, history);
  assert.equal(message.header.template, "red");
  assert.match(message.elements[0].text.content, /未确认上次发布范围/);
  assert.equal(message.elements[1].actions.length, 1);
  assert.ok(!JSON.stringify(message).includes(env.DMG_URL));
});

test("飞书 HTTP 成功但机器人拒绝卡片时只请求一次", async () => {
  let calls = 0;
  await assert.rejects(send("https://open.feishu.cn/open-apis/bot/v2/hook/test", card(env), async (_, init) => {
    calls++;
    assert.equal(JSON.parse(init.body).msg_type, "interactive");
    return Response.json({ code: 19024 });
  }), /rejected/);
  assert.equal(calls, 1);
});
