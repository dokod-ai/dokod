import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { appLinkScheme, parseAppLink } from "./app-link.ts";

test("dokod://open 把用户带回客户端", () => {
  assert.deepEqual(parseAppLink("dokod://open"), { action: "open" });
  assert.deepEqual(parseAppLink("dokod://open/"), { action: "open" });
  assert.deepEqual(parseAppLink("DOKOD://open"), { action: "open" });
  assert.deepEqual(parseAppLink("dokod://open?from=github"), { action: "open" });
});

test("第三方登录的结果交给登录流程核对", () => {
  const link = "dokod://auth/login/callback?code=x&state=mac.y#name=z";
  const parsed = parseAppLink(link);
  assert.equal(parsed?.action === "sign-in" && parsed.link.href, link);
  assert.equal(parseAppLink("dokod://auth/login"), null);
  assert.equal(parseAppLink("dokod://auth/device/authorize"), null);
});

test("其他 dokod 链接被忽略", () => {
  assert.equal(parseAppLink("dokod://"), null);
  assert.equal(parseAppLink("dokod://computers/new"), null);
  assert.equal(parseAppLink("dokod://open/settings"), null);
  assert.equal(parseAppLink("dokod://user:pass@open"), null);
  assert.equal(parseAppLink("dokod://open:8080"), null);
  assert.equal(parseAppLink("dokod:open"), null);
});

test("非本应用的协议与无法解析的地址被忽略", () => {
  assert.equal(parseAppLink("https://open"), null);
  assert.equal(parseAppLink("dokod-preview://open"), null);
  assert.equal(parseAppLink("not a url"), null);
  assert.equal(parseAppLink(""), null);
});

test("打包配置声明的协议就是客户端接住的协议", () => {
  const config = createRequire(import.meta.url)("../../electron-builder.cjs");
  assert.deepEqual(config.protocols, [{ name: "dokod", schemes: [appLinkScheme] }]);
});
