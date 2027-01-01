import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";

// The cloud Browser runs the same cases.
import cases from "@dokod/page-driver/scenarios/proxy-rules.json" with { type: "json" };
import { pacScript, type SystemProxy } from "./pac.ts";
import { comparePatterns, findPattern, isImplicitProxyBypassHost, normalizePattern } from "./rules.ts";

/** Runs a PAC script as Chromium does, and gives what it answers for an address. */
function evaluate(script: string, url: string): string {
  const shExpMatch = (text: string, glob: string) =>
    new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/gu, "\\$&").replaceAll("*", ".*").replaceAll("?", ".")}$`, "u").test(text);
  const host = new URL(url).hostname.replace(/^\[|\]$/gu, "");
  return runInNewContext(`${script};FindProxyForURL(url, host)`, { url, host, shExpMatch }) as string;
}

test("a rule is for the hosts that the cloud Browser takes it for", () => {
  for (const { input, pattern } of cases.patterns) assert.equal(normalizePattern(input), pattern, input);
  for (const { rules, hosts } of cases.routes) {
    const sorted = [...rules].sort(comparePatterns);
    const script = pacScript(sorted, 4000, { kind: "direct" });
    for (const [host, pattern] of Object.entries(hosts)) {
      assert.equal(findPattern(sorted, host) ?? null, pattern, host);
      assert.equal(evaluate(script, `https://${host}/`), pattern ? "PROXY 127.0.0.1:4000" : "DIRECT", host);
    }
  }
});

test("Chromium implicit proxy bypass hosts (loopback, link-local, IPv6, and IPv4-mapped IPv6) are rejected and never matched", () => {
  for (const host of [
    "localhost",
    "sub.localhost",
    "127.0.0.1",
    "127.0.0.2",
    "127.255.255.254",
    "169.254.0.1",
    "169.254.1.2",
    "169.254.169.254",
    "::1",
    "0:0:0:0:0:0:0:1",
    "fe80::",
    "fe80::1",
    "febf:ffff::1",
    "::ffff:127.0.0.1",
    "::ffff:127.0.0.2",
    "::ffff:7f00:2",
    "::ffff:169.254.1.2",
    "::ffff:a9fe:102",
    "0:0:0:0:0:ffff:127.0.0.2",
  ]) {
    assert.equal(isImplicitProxyBypassHost(host), true, `isImplicitProxyBypassHost(${host})`);
    assert.equal(normalizePattern(host), null, `normalizePattern(${host})`);
    assert.equal(findPattern(["*.0.2", "*.254.1.2", "*.localhost", host], host), undefined, `findPattern(${host})`);
  }
  for (const nonBypassIpv6 of [
    "fe8::1",
    "fe9::1",
    "fea::1",
    "feb::1",
    "fe7f::1",
    "fec0::1",
    "::ffff:10.0.0.8",
    "::ffff:169.253.1.2",
    "::ffff:0.127.0.1",
    "::ffff:0:127.0.0.2",
    "2001:db8::1",
  ]) {
    assert.equal(isImplicitProxyBypassHost(nonBypassIpv6), false, `isImplicitProxyBypassHost(${nonBypassIpv6})`);
  }
  for (const allowed of ["10.0.0.8", "169.253.1.2", "169.255.1.2", "128.0.0.1", "intranet", "app.example.com"]) {
    assert.equal(isImplicitProxyBypassHost(allowed), false, `isImplicitProxyBypassHost(${allowed})`);
    assert.equal(normalizePattern(allowed), allowed, `normalizePattern(${allowed})`);
  }
});

test("other sites go where the system sends them", () => {
  const manual: SystemProxy = {
    kind: "manual", http: "web.corp:3128", https: "secure.corp:3129", socks: "socks.corp:1080",
    exceptions: ["*.local", ".intra.corp", "169.254/16", "10.1.2.0/24", "build.corp:8080"], excludeSimpleHostnames: true,
  };
  const script = pacScript(["app.example.com"], 4000, manual);
  for (const [url, route] of Object.entries({
    "https://app.example.com/": "PROXY 127.0.0.1:4000",
    "wss://app.example.com/socket": "PROXY 127.0.0.1:4000",
    "http://example.com/": "PROXY web.corp:3128",
    "https://example.com/": "PROXY secure.corp:3129",
    "wss://example.com/": "SOCKS5 socks.corp:1080",
    "http://printer.local/": "DIRECT",
    "http://wiki.intra.corp/": "DIRECT",
    "http://169.254.3.4/": "DIRECT",
    "http://10.1.2.200/": "DIRECT",
    "http://10.1.3.1/": "PROXY web.corp:3128",
    "http://build.corp:8080/": "DIRECT",
    "http://build.corp/": "PROXY web.corp:3128",
    "http://intranet/": "DIRECT",
  })) assert.equal(evaluate(script, url), route, url);

  const onlySocks = pacScript(["app.example.com"], 4000, { kind: "manual", socks: "socks.corp:1080", exceptions: [], excludeSimpleHostnames: false });
  assert.equal(evaluate(onlySocks, "https://example.com/"), "SOCKS5 socks.corp:1080");

  const text = "var __patterns = 'mine'; function FindProxyForURL(url, host) { return host === 'a.test' ? 'PROXY a:1; DIRECT' : __patterns; }";
  const own = pacScript(["app.example.com"], 4000, { kind: "script", text });
  assert.equal(evaluate(own, "https://a.test/"), "PROXY a:1; DIRECT");
  assert.equal(evaluate(own, "https://b.test/"), "mine");
  assert.equal(evaluate(own, "https://app.example.com/"), "PROXY 127.0.0.1:4000");
});
