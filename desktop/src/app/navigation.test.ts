import test from "node:test";
import assert from "node:assert/strict";

import { decideNavigation, opensExternally, type NavigationPolicy } from "./navigation.ts";

const policy: NavigationPolicy = {
  appOrigin: "https://app.dokod.ai",
};

test("同源工作台导航留在窗口内", () => {
  assert.equal(decideNavigation("https://app.dokod.ai/", policy), "in-window");
  assert.equal(
    decideNavigation("https://app.dokod.ai/auth/login/callback?code=x", policy),
    "in-window",
  );
});

test("其他 http(s) 站点交给系统浏览器", () => {
  assert.equal(decideNavigation("https://dokod.ai/", policy), "external");
  assert.equal(decideNavigation("https://dokod.ai/privacy", policy), "external");
  assert.equal(decideNavigation("https://example.com/x", policy), "external");
  assert.equal(decideNavigation("http://app.dokod.ai/", policy), "external");
});

test("非 http(s) 协议交给系统打开", () => {
  assert.equal(decideNavigation("mailto:a@b.c", policy), "external");
  assert.equal(
    decideNavigation(
      "x-apple.systempreferences:com.apple.preference.notifications",
      policy,
    ),
    "external",
  );
});

test("无法解析的地址被拒绝", () => {
  assert.equal(decideNavigation("not a url", policy), "blocked");
  assert.equal(decideNavigation("", policy), "blocked");
});

test("只把能交给系统浏览器的协议交出去", () => {
  assert.equal(opensExternally("https://example.com/x"), true);
  assert.equal(opensExternally("http://example.com/x"), true);
  assert.equal(opensExternally("mailto:a@b.c"), true);
  assert.equal(opensExternally("tel:+10000000000"), true);
});

test("本地文件和自定义协议一律不交给系统打开", () => {
  // openExternal on these launches whatever app claims the scheme, which a
  // remote page must not be able to trigger from inside the shell.
  assert.equal(opensExternally("file:///etc/passwd"), false);
  assert.equal(opensExternally("x-apple.systempreferences:com.apple.preference.notifications"), false);
  assert.equal(opensExternally("javascript:alert(1)"), false);
  assert.equal(opensExternally("not a url"), false);
});
