import assert from "node:assert/strict";
import test from "node:test";

import { systemProxyOf } from "./system-proxy.ts";

const pac = "function FindProxyForURL() { return 'DIRECT'; }";
const manual = { HTTPEnable: 1, HTTPProxy: "web.corp", HTTPPort: 3128, SOCKSEnable: 1, SOCKSProxy: "::1", HTTPSEnable: 0, HTTPSProxy: "unused", ExceptionsList: ["*.local"] };

test("reads the settings in the order of Chromium", async () => {
  const none = async () => { throw new Error("not found"); };
  assert.deepEqual(await systemProxyOf({ ExceptionsList: ["*.local"], FTPPassive: 1 }, none), { kind: "direct" });
  const fixed = { kind: "manual", http: "web.corp:3128", socks: "[::1]:1080", exceptions: ["*.local"], excludeSimpleHostnames: false };
  assert.deepEqual(await systemProxyOf(manual, none), fixed);

  const asked: string[] = [];
  const settings = { ...manual, ProxyAutoDiscoveryEnable: 1, ProxyAutoConfigEnable: 1, ProxyAutoConfigURLString: "http://corp/proxy.pac" };
  const only = (known: string) => async (url: string) => {
    asked.push(url);
    if (url !== known) throw new Error("not found");
    return pac;
  };
  assert.deepEqual(await systemProxyOf(settings, only("http://corp/proxy.pac")), { kind: "script", text: pac });
  assert.deepEqual(asked, ["http://wpad/wpad.dat", "http://corp/proxy.pac"]);
  assert.deepEqual(await systemProxyOf(settings, none), fixed);
  // A sign-in page of a network is not a script.
  assert.deepEqual(await systemProxyOf(settings, async () => "<html>"), fixed);
  assert.deepEqual(await systemProxyOf({ ProxyAutoConfigEnable: 1, ProxyAutoConfigJavaScript: pac }, none), { kind: "script", text: pac });
});
