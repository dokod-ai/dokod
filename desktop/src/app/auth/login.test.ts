import test from "node:test";
import assert from "node:assert/strict";

import { providerSignIn, signInCallback } from "./login.ts";

const appOrigin = "https://app.dokod.ai";
const callback = "https://app.dokod.ai/auth/login/callback";
const authorize = (provider: string, redirect: string) =>
  `${provider}?client_id=x&redirect_uri=${encodeURIComponent(redirect)}&state=page-state`;

test("第三方登录在浏览器打开，结果带回发起它的页面", () => {
  for (const provider of [
    "https://accounts.google.com/o/oauth2/v2/auth",
    "https://github.com/login/oauth/authorize",
    "https://appleid.apple.com/auth/authorize",
  ]) {
    const signIn = providerSignIn(authorize(provider, callback), appOrigin);
    assert.equal(signIn?.state, "page-state");
    const opened = new URL(signIn!.url);
    assert.equal(opened.origin + opened.pathname, provider);
    assert.equal(opened.searchParams.get("redirect_uri"), callback);
    assert.equal(opened.searchParams.get("state"), "mac.page-state");
  }
  const link = new URL("dokod://auth/login/callback?code=a%2Fb&state=mac.page-state#name=Ann%20Lee");
  assert.equal(signInCallback(link, "page-state", appOrigin), callback + "?code=a%2Fb&state=page-state#name=Ann%20Lee");
});

test("不是当前登录的结果不会进入窗口", () => {
  const link = (state: string) => new URL("dokod://auth/login/callback?code=x&state=" + state);
  assert.equal(signInCallback(link("mac.other"), "page-state", appOrigin), null);
  assert.equal(signInCallback(link("page-state"), "page-state", appOrigin), null);
  assert.equal(signInCallback(link("mac.undefined"), undefined, appOrigin), null);
});

test("其他授权、外链和本站页面都不是第三方登录", () => {
  for (const target of [
    authorize("https://slack.com/oauth/v2/authorize", "https://app.dokod.ai/v1/channels/slack/oauth/callback"),
    authorize("https://accounts.google.com/o/oauth2/v2/auth", "https://elsewhere.example/auth/login/callback"),
    authorize("https://app.dokod.ai/", callback),
    "https://app.dokod.ai/auth/login?redirect_uri=x",
    "https://github.com/dokod-ai/dokod",
    "https://example.com/?redirect_uri=x",
    "mailto:a@b.c",
    "not a url",
  ]) assert.equal(providerSignIn(target, appOrigin), null, target);
});
