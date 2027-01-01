import test from "node:test";
import assert from "node:assert/strict";

import { recoveryStep, retryTarget, showsErrorPage } from "./recovery.ts";

test("第一次渲染进程崩溃直接重载", () => {
  assert.equal(recoveryStep(0), "reload");
});

test("再次崩溃不再重载，落到本地错误页", () => {
  assert.equal(recoveryStep(1), "error-page");
  assert.equal(recoveryStep(5), "error-page");
});

test("主框架加载失败显示错误页", () => {
  assert.equal(
    showsErrorPage({
      url: "https://app.dokod.ai/",
      isMainFrame: true,
      errorCode: -106,
      errorPageUrl: "file:///app/documents/error.html",
    }),
    true,
  );
});

test("子框架失败不影响主页面", () => {
  assert.equal(
    showsErrorPage({
      url: "https://evil.example/frame",
      isMainFrame: false,
      errorCode: -106,
      errorPageUrl: "file:///app/documents/error.html",
    }),
    false,
  );
});

test("页面主动放弃的导航不算失败", () => {
  assert.equal(
    showsErrorPage({
      url: "https://app.dokod.ai/",
      isMainFrame: true,
      errorCode: -3,
      errorPageUrl: "file:///app/documents/error.html",
    }),
    false,
  );
});

test("错误页自己加载失败时不重复加载，避免死循环", () => {
  assert.equal(
    showsErrorPage({
      url: "file:///app/documents/error.html?app=https%3A%2F%2Fapp.dokod.ai%2F",
      isMainFrame: true,
      errorCode: -106,
      errorPageUrl: "file:///app/documents/error.html",
    }),
    false,
  );
});

test("重试回到出错的工作台地址，其他地址回到工作台首页", () => {
  const origin = "https://app.dokod.ai";
  const home = "https://app.dokod.ai/";
  assert.equal(retryTarget("https://app.dokod.ai/tasks/42?thread=t1", origin, home), "https://app.dokod.ai/tasks/42?thread=t1");
  assert.equal(retryTarget("https://dokod.ai/terms", origin, home), home);
  assert.equal(retryTarget("file:///app/recovery.html?app=x", origin, home), home);
  assert.equal(retryTarget("", origin, home), home);
});
