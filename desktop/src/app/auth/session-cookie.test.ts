import assert from "node:assert/strict";
import test from "node:test";

import { sessionCookie } from "./session-cookie.ts";

test("会话 cookie 与浏览器登录得到的是同一枚", () => {
  const cookie = sessionCookie("https://app.dokod.ai", "abc.DEF-123");
  assert.equal(cookie.name, "session_id");
  assert.equal(cookie.value, "abc.DEF-123");
  assert.equal(cookie.url, "https://app.dokod.ai");
  assert.equal(cookie.domain, ".dokod.ai");
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.sameSite, "lax");
  assert.equal(cookie.secure, true);
});

test("会话 cookie 带过期时间，网络服务重启后能从磁盘读回", () => {
  const now = Date.UTC(2026, 11, 17);
  const cookie = sessionCookie("https://app.dokod.ai", "abc", now);
  // A cookie without an expiry stays in the network service's memory only.
  assert.equal(cookie.expirationDate, now / 1000 + 365 * 24 * 60 * 60);
});

test("回环地址上的开发部署不要 secure", () => {
  const local = sessionCookie("http://localhost:5173", "abc");
  assert.equal(local.secure, false);
  assert.equal(local.domain, undefined);
});

test("主站和子域名共享实时连接需要的会话 cookie", () => {
  for (const origin of ["https://dokod.ai", "https://preview.app.dokod.ai:8443"]) {
    assert.equal(sessionCookie(origin, "abc").domain, ".dokod.ai");
  }
});

test("相似域名和其他部署的 cookie 仅限当前主机", () => {
  for (const origin of ["https://notdokod.ai", "https://dokod.ai.example", "https://example.com"]) {
    assert.equal(sessionCookie(origin, "abc").domain, undefined);
  }
});

test("支持覆写或关闭共享 cookie 域", () => {
  assert.equal(sessionCookie("https://app.corp.example", "abc", 0, ".corp.example").domain, ".corp.example");
  assert.equal(sessionCookie("https://app.dokod.ai", "abc", 0, null).domain, undefined);
});
