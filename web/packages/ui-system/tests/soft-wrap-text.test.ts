import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import {
  SoftWrapText,
  splitSoftWrapSegments,
} from "../src/components/soft-wrap-text/index.tsx";

describe("splitSoftWrapSegments", () => {
  it("inserts break opportunities after slashes and delimiters in long mixed-language titles without altering text", () => {
    const title = "收集 Orca/OpenBot/Comma/system_prompts_leaks 近 3 天更新";
    const segments = splitSoftWrapSegments(title);
    assert.deepEqual(segments, [
      "收集 Orca/",
      "OpenBot/",
      "Comma/",
      "system_",
      "prompts_",
      "leaks 近 3 天更新",
    ]);
    assert.equal(segments.join(""), title);
  });

  it("leaves ordinary CJK titles with short trailing English words unsplit", () => {
    const title = "采用同一格叠放占位修复详情进展行 hover 抖动并提 PR";
    assert.deepEqual(splitSoftWrapSegments(title), [title]);
  });

  it("breaks right after punctuation before paths, URLs, and long identifiers by default", () => {
    const pathText = "目录：/workspace/dokod/worktree";
    const pathSegments = splitSoftWrapSegments(pathText);
    assert.deepEqual(pathSegments, ["目录：", "/workspace/", "dokod/", "worktree"]);
    assert.equal(pathSegments.join(""), pathText);

    const urlText = "查看（https://github.com/dokod-ai/dokod/pull/4328）";
    const urlSegments = splitSoftWrapSegments(urlText);
    assert.deepEqual(urlSegments, [
      "查看（",
      "https://",
      "github.",
      "com/",
      "dokod-",
      "ai/",
      "dokod/",
      "pull/",
      "4328）",
    ]);
    assert.equal(urlSegments.join(""), urlText);
  });

  it("keeps URL schemes intact instead of splitting before double slashes", () => {
    const url = "https://example.com/foo/bar";
    const segments = splitSoftWrapSegments(url);
    assert.deepEqual(segments, ["https://", "example.", "com/", "foo/", "bar"]);
    assert.equal(segments.join(""), url);

    const labeled = "URL:https://example.com/foo/bar";
    const labeledSegments = splitSoftWrapSegments(labeled);
    assert.deepEqual(labeledSegments, [
      "URL:",
      "https://",
      "example.",
      "com/",
      "foo/",
      "bar",
    ]);
    assert.equal(labeledSegments.join(""), labeled);
  });

  it("allows opting out of punctuation prefix breaks", () => {
    const pathText = "目录：/workspace/dokod";
    const segments = splitSoftWrapSegments(pathText, {
      breakAfterPunctuation: false,
    });
    assert.deepEqual(segments, ["目录：/workspace/", "dokod"]);
    assert.equal(segments.join(""), pathText);
  });

  it("splits long camelCase and opaque alphanumeric IDs without breaking short words", () => {
    const camel = "updateTimelineMinimapPreviewCard";
    assert.deepEqual(splitSoftWrapSegments(camel), [
      "update",
      "Timeline",
      "Minimap",
      "Preview",
      "Card",
    ]);

    const opaque = "a1b2c3d4e5f6g7h8i9j0k1l2";
    assert.deepEqual(splitSoftWrapSegments(opaque), [
      "a1b2c3d4",
      "e5f6g7h8",
      "i9j0k1l2",
    ]);
  });
});

describe("SoftWrapText", () => {
  it("renders inline <wbr/> elements without extra wrapper boxes", () => {
    const html = renderToStaticMarkup(
      createElement(SoftWrapText, {
        text: "目录：/workspace/dokod/worktree",
      }),
    );
    assert.equal(html, "目录：<wbr/>/workspace/<wbr/>dokod/<wbr/>worktree");
  });

  it("preserves explicit newlines when preserveNewlines is enabled", () => {
    const html = renderToStaticMarkup(
      createElement(SoftWrapText, {
        text: "第一行：/workspace/dokod\n第二行：https://example.com/a/b",
        preserveNewlines: true,
      }),
    );
    assert.equal(
      html,
      "第一行：<wbr/>/workspace/<wbr/>dokod\n第二行：<wbr/>https://<wbr/>example.<wbr/>com/<wbr/>a/<wbr/>b",
    );
  });
});
