import test from "node:test";
import assert from "node:assert/strict";

import { decideWindowOpen } from "./popup.ts";

test("about:blank 与空目标不再放行", () => {
  assert.deepEqual(decideWindowOpen("about:blank"), { action: "deny" });
  assert.deepEqual(decideWindowOpen(""), { action: "deny" });
});

test("http(s) 弹窗交给系统浏览器", () => {
  assert.deepEqual(decideWindowOpen("https://dokod.ai/terms"), {
    action: "external",
    url: "https://dokod.ai/terms",
  });
  assert.deepEqual(decideWindowOpen("https://accounts.google.com/x"), {
    action: "external",
    url: "https://accounts.google.com/x",
  });
  assert.deepEqual(decideWindowOpen("https://github.com/login/oauth/authorize?client_id=x"), {
    action: "external",
    url: "https://github.com/login/oauth/authorize?client_id=x",
  });
  assert.deepEqual(decideWindowOpen("http://example.com/x"), {
    action: "external",
    url: "http://example.com/x",
  });
});

test("http(s) 与 mailto/tel 弹窗交给系统", () => {
  assert.deepEqual(decideWindowOpen("mailto:a@b.c"), { action: "external", url: "mailto:a@b.c" });
  assert.deepEqual(decideWindowOpen("tel:+10000000000"), { action: "external", url: "tel:+10000000000" });
});

test("非 Web 协议与无法解析的地址被拒绝", () => {
  assert.deepEqual(decideWindowOpen("file:///etc/passwd"), { action: "deny" });
  assert.deepEqual(decideWindowOpen("javascript:alert(1)"), { action: "deny" });
  assert.deepEqual(decideWindowOpen("not a url"), { action: "deny" });
});
