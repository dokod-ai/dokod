import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { removeDispatchLinks } from "./threadLink.ts";

describe("removeDispatchLinks", () => {
  const origin = "https://dokod.example";

  it("removes a trailing standalone session mention line when the task card renders that thread", () => {
    const body = [
      "已更新 PR #2159，CI 全绿。",
      "",
      "[@排查飞书收到的 HTML 流程图图片模糊原因](mention://agent-session/task-1?scopeId=dokod)",
    ].join("\n");

    const got = removeDispatchLinks(body, new Set(["task-1"]), origin);
    assert.equal(got, "已更新 PR #2159，CI 全绿。");
  });

  it("removes standalone bullet lines for rendered threads while preserving links to other threads", () => {
    const body = [
      "已并行处理：",
      "",
      "- [任务 A](mention://agent-session/task-a?scopeId=dokod)",
      "- [任务 B](mention://agent-session/task-b?scopeId=dokod)",
    ].join("\n");

    assert.equal(
      removeDispatchLinks(body, new Set(["task-a", "task-b"]), origin),
      "已并行处理：",
    );
    assert.equal(
      removeDispatchLinks(body, new Set(["task-a"]), origin),
      [
        "已并行处理：",
        "",
        "- [任务 B](mention://agent-session/task-b?scopeId=dokod)",
      ].join("\n"),
    );
  });

  it("degrades inline mentions in prose to plain text titles without dropping the line", () => {
    const body =
      "已在 [@排查飞书图片模糊](mention://agent-session/task-1?scopeId=dokod) 里更新了 PR。";

    assert.equal(
      removeDispatchLinks(body, new Set(["task-1"]), origin),
      "已在 排查飞书图片模糊 里更新了 PR。",
    );
  });

  it("keeps plain text title when the entire reply consists solely of a standalone mention", () => {
    const body = "[@排查飞书图片模糊](mention://agent-session/task-1?scopeId=dokod)";
    assert.equal(
      removeDispatchLinks(body, new Set(["task-1"]), origin),
      "排查飞书图片模糊",
    );
  });

  it("collapses extra blank lines when removing a standalone mention between paragraphs", () => {
    const body = [
      "第一段结论。",
      "",
      "[@任务 A](https://dokod.example/workbench/tasks?thread=task-a)",
      "",
      "第二段说明。",
    ].join("\n");

    assert.equal(
      removeDispatchLinks(body, new Set(["task-a"]), origin),
      "第一段结论。\n\n第二段说明。",
    );
  });

  it("does not touch standalone mentions inside fenced code blocks", () => {
    const body = [
      "示例：",
      "",
      "```markdown",
      "[@任务 A](mention://agent-session/task-a?scopeId=dokod)",
      "```",
    ].join("\n");

    assert.equal(removeDispatchLinks(body, new Set(["task-a"]), origin), body);
  });
});
