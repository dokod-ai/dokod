import assert from "node:assert/strict";
import { test } from "node:test";

import { canOpenNativeApp, nativeAppLink, openNativeApp, type NativeAppSystem } from "./native-app.ts";

const chat = "https://applink.feishu.cn/client/chat/open?openChatId=oc_41e7bdf4877cfc316136f4ccf6c32613";
const nativeChat = "lark://applink.feishu.cn/client/chat/open?openChatId=oc_41e7bdf4877cfc316136f4ccf6c32613";

function system(name: string, open: (url: string) => Promise<void> = async () => {}) {
  const opened: string[] = [];
  const value: NativeAppSystem = {
    applicationName: scheme => (scheme === "lark://" ? name : ""),
    open: async url => { opened.push(url); await open(url); },
  };
  return { value, opened };
}

test("a Feishu or Lark chat link becomes the client's own link", () => {
  assert.deepEqual(nativeAppLink(chat), { url: nativeChat, scheme: "lark://" });
  assert.equal(
    nativeAppLink("https://applink.larksuite.com/client/chat/open?openChatId=oc_abc")?.url,
    "lark://applink.larksuite.com/client/chat/open?openChatId=oc_abc",
  );
});

test("only the chat survives; other parameters are not passed on", () => {
  assert.equal(nativeAppLink(`${chat}&redirect=https%3A%2F%2Fevil.example#x`)?.url, nativeChat);
});

test("anything but a known chat link names no app", () => {
  for (const target of [
    "https://applink.feishu.cn/client/mini_program/open?appId=cli_1",
    "https://applink.feishu.cn/client/chat/open",
    "https://applink.feishu.cn/client/chat/open?openChatId=",
    "https://applink.feishu.cn/client/chat/open?openChatId=oc_a%26b%3Dc",
    "https://applink.feishu.cn/client/chat/open?openId=ou_1",
    "https://applink.feishu.cn.evil.example/client/chat/open?openChatId=oc_abc",
    "https://user:secret@applink.feishu.cn/client/chat/open?openChatId=oc_abc",
    "https://applink.feishu.cn:8443/client/chat/open?openChatId=oc_abc",
    "http://applink.feishu.cn/client/chat/open?openChatId=oc_abc",
    "lark://applink.feishu.cn/client/chat/open?openChatId=oc_abc",
    "https://app.slack.com/archives/C1/p1",
    "file:///etc/passwd",
    "not a url",
    undefined,
    { href: chat },
  ]) assert.equal(nativeAppLink(target), null, String(target));
});

test("the link opens in the app when one is installed", async () => {
  const { value, opened } = system("Lark");
  assert.equal(canOpenNativeApp(chat, value), true);
  assert.equal(await openNativeApp(chat, value), true);
  assert.deepEqual(opened, [nativeChat]);
});

test("nothing is opened without an installed app or for an unknown link", async () => {
  const missing = system("");
  assert.equal(canOpenNativeApp(chat, missing.value), false);
  assert.equal(await openNativeApp(chat, missing.value), false);
  const installed = system("Lark");
  assert.equal(canOpenNativeApp("https://example.com/", installed.value), false);
  assert.equal(await openNativeApp("https://example.com/", installed.value), false);
  assert.deepEqual([...missing.opened, ...installed.opened], []);
});

test("a launch the system refuses is reported, not thrown", async () => {
  const { value } = system("Lark", async () => { throw new Error("refused"); });
  assert.equal(await openNativeApp(chat, value), false);
});
