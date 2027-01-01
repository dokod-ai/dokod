import test from "node:test";
import assert from "node:assert/strict";

import { decideBrowserNavigation, normalizeAddress } from "./address.ts";

test("裸域名补成 https", () => {
  assert.equal(normalizeAddress("github.com")?.href, "https://github.com/");
  assert.equal(normalizeAddress("  feishu.cn/login  ")?.href, "https://feishu.cn/login");
});

test("保留显式协议与端口", () => {
  assert.equal(
    normalizeAddress("http://localhost:5173/")?.href,
    "http://localhost:5173/",
  );
});

test("空输入不是地址", () => {
  assert.equal(normalizeAddress(""), null);
  assert.equal(normalizeAddress("   "), null);
});

test("可执行协议一律拒绝，不当作搜索", () => {
  for (const input of [
    "javascript:alert(1)",
    "JavaScript:void(0)",
    "data:text/html,<b>x</b>",
    "file:///etc/passwd",
    "dokod://open",
    "mailto:a@b.c",
  ]) {
    assert.equal(normalizeAddress(input), null, input);
  }
});

test("非法输入不是地址", () => {
  assert.equal(normalizeAddress("https://"), null);
  assert.equal(normalizeAddress("https://exa mple.com"), null);
});

test("多斜杠按浏览器的方式解析，不当成搜索", () => {
  assert.equal(normalizeAddress("http:///path")?.href, "http://path/");
});

test("浏览器内的导航只认 http(s)", () => {
  assert.equal(decideBrowserNavigation("https://github.com"), "keep");
  assert.equal(decideBrowserNavigation("http://localhost:3000"), "keep");
  assert.equal(decideBrowserNavigation("file:///etc/passwd"), "external");
  assert.equal(decideBrowserNavigation("about:blank"), "external");
  assert.equal(decideBrowserNavigation("not a url"), "external");
});
