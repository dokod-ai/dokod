import test from "node:test";
import assert from "node:assert/strict";

import { resolveAppUrl } from "./app-url.ts";

test("没有环境变量时用线上工作台", () => {
  assert.equal(resolveAppUrl(undefined).href, "https://app.dokod.ai/");
  assert.equal(resolveAppUrl("").href, "https://app.dokod.ai/");
});

test("本地开发允许回环地址走 http", () => {
  assert.equal(
    resolveAppUrl("http://localhost:5173/").href,
    "http://localhost:5173/",
  );
  assert.equal(
    resolveAppUrl("http://127.0.0.1:5173/").href,
    "http://127.0.0.1:5173/",
  );
});

test("任何地方都接受 https", () => {
  assert.equal(
    resolveAppUrl("https://preview.example/tasks/42?thread=t1").href,
    "https://preview.example/tasks/42?thread=t1",
  );
});

test("非回环地址的 http 被拒绝，不给悄悄降级的机会", () => {
  // The whole shell trusts `appOrigin`; loading the product over plain http
  // would put the session cookie on an insecure origin.
  assert.throws(() => resolveAppUrl("http://app.dokod.ai/"), /DOKOD_APP_URL/u);
});

test("非 Web 协议和无法解析的地址被拒绝", () => {
  assert.throws(() => resolveAppUrl("file:///tmp/index.html"), /DOKOD_APP_URL/u);
  assert.throws(() => resolveAppUrl("ftp://app.dokod.ai/"), /DOKOD_APP_URL/u);
  assert.throws(() => resolveAppUrl("not a url"), /DOKOD_APP_URL/u);
});
