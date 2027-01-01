import assert from "node:assert/strict";
import test from "node:test";

import { DocumentProxyState } from "./document-proxy-state.ts";

test("DocumentProxyState snapshots proxy status at main-frame commit and preserves it across rule removal, expiry, and same-document navigation", () => {
  const activeHosts = new Set<string>(["app.dev.test"]);
  const state = new DocumentProxyState((_partition, url) => {
    const parsed = URL.parse(url);
    return parsed !== null && (parsed.protocol === "http:" || parsed.protocol === "https:") && activeHosts.has(parsed.hostname);
  });

  // Uncommitted tab cannot be confirmed -> undefined.
  assert.equal(state.get("tab_1", "https://app.dev.test/"), undefined);

  // Main-frame navigation commits with fresh network response while rule is active -> true.
  // Hash fragments are stripped in webRequest URLs and must still match the committed URL.
  state.onNavigationStart("tab_1", "persist:dokod-browser", "https://app.dev.test/home#welcome");
  state.onMainFrameResponse("tab_1", "https://app.dev.test/home", false);
  state.onNavigationCommit("tab_1", "persist:dokod-browser", "https://app.dev.test/home#welcome");
  assert.equal(state.get("tab_1", "https://app.dev.test/home#welcome"), true);

  // Removing or expiring the rule without reloading must NOT flip the loaded document to false.
  activeHosts.clear();
  assert.equal(state.get("tab_1", "https://app.dev.test/home"), true);
  // Same-document navigation (pushState / hash) keeps the loaded document snapshot.
  assert.equal(state.get("tab_1", "https://app.dev.test/settings?tab=2#top"), true);

  // An aborted provisional load (e.g. download, even after headers arrived) leaves the loaded document intact.
  state.onNavigationStart("tab_1", "persist:dokod-browser", "https://public.example.org/file.csv");
  state.onMainFrameResponse("tab_1", "https://public.example.org/file.csv", false);
  state.onNavigationAborted("tab_1");
  assert.equal(state.get("tab_1", "https://app.dev.test/settings"), true);

  // Only the next fresh main-frame network commit updates the status.
  state.onNavigationStart("tab_1", "persist:dokod-browser", "https://app.dev.test/home");
  state.onMainFrameResponse("tab_1", "https://app.dev.test/home", false);
  state.onNavigationCommit("tab_1", "persist:dokod-browser", "https://app.dev.test/home");
  assert.equal(state.get("tab_1", "https://app.dev.test/home"), false);
});

test("DocumentProxyState handles concurrent rule removal during navigation, cross-domain redirects, failures, and discards", () => {
  const activeHosts = new Set<string>(["app.dev.test"]);
  const state = new DocumentProxyState((_partition, url) => {
    const parsed = URL.parse(url);
    return parsed !== null && (parsed.protocol === "http:" || parsed.protocol === "https:") && activeHosts.has(parsed.hostname);
  });

  // 1. Rule active at navigation start, removed concurrently before commit -> stays true.
  state.onNavigationStart("tab_race", "persist:dokod-browser", "https://app.dev.test/slow");
  state.onMainFrameResponse("tab_race", "https://app.dev.test/slow", false);
  activeHosts.delete("app.dev.test");
  state.onNavigationCommit("tab_race", "persist:dokod-browser", "https://app.dev.test/slow");
  assert.equal(state.get("tab_race", "https://app.dev.test/slow"), true);

  // 2. Cross-domain redirect: proxied -> direct commits as false; direct -> proxied commits as true.
  activeHosts.add("app.dev.test");
  state.onNavigationStart("tab_redir", "persist:dokod-browser", "https://app.dev.test/go");
  state.onNavigationRedirect("tab_redir", "persist:dokod-browser", "https://public.example.org/landed");
  state.onMainFrameResponse("tab_redir", "https://public.example.org/landed", false);
  state.onNavigationCommit("tab_redir", "persist:dokod-browser", "https://public.example.org/landed");
  assert.equal(state.get("tab_redir", "https://public.example.org/landed"), false);

  state.onNavigationStart("tab_redir", "persist:dokod-browser", "https://public.example.org/go");
  state.onNavigationRedirect("tab_redir", "persist:dokod-browser", "https://app.dev.test/landed");
  state.onMainFrameResponse("tab_redir", "https://app.dev.test/landed", false);
  activeHosts.delete("app.dev.test"); // removed concurrently after redirect hop started
  state.onNavigationCommit("tab_redir", "persist:dokod-browser", "https://app.dev.test/landed");
  assert.equal(state.get("tab_redir", "https://app.dev.test/landed"), true);

  // 3. Origin mismatch, navigation failure, chrome-error page, and discard/crash -> undefined.
  assert.equal(state.get("tab_redir", "https://other.example.org/"), undefined);

  state.onNavigationStart("tab_redir", "persist:dokod-browser", "https://public.example.org/broken");
  state.onNavigationFailed("tab_redir");
  assert.equal(state.get("tab_redir", "https://app.dev.test/landed"), undefined);
  assert.equal(state.get("tab_redir", "https://public.example.org/broken"), undefined);

  state.onNavigationCommit("tab_err", "persist:dokod-browser", "chrome-error://chromewebdata/");
  assert.equal(state.get("tab_err", "chrome-error://chromewebdata/"), undefined);

  // Non-HTTP(S) documents (about:blank) commit as false without needing an HTTP response.
  state.onNavigationCommit("tab_blank", "persist:dokod-browser", "about:blank");
  assert.equal(state.get("tab_blank", "about:blank"), false);
  state.clear("tab_blank");
  assert.equal(state.get("tab_blank", "about:blank"), undefined);
});

test("DocumentProxyState returns undefined when HTTP(S) main document comes from HTTP cache or BFCache", () => {
  const activeHosts = new Set<string>(["app.dev.test"]);
  const state = new DocumentProxyState((_partition, url) => {
    const parsed = URL.parse(url);
    return parsed !== null && (parsed.protocol === "http:" || parsed.protocol === "https:") && activeHosts.has(parsed.hostname);
  });

  // 1. Proxied page loaded fresh -> true.
  state.onNavigationStart("tab_1", "persist:dokod-browser", "https://app.dev.test/cached");
  state.onMainFrameResponse("tab_1", "https://app.dev.test/cached", false);
  state.onNavigationCommit("tab_1", "persist:dokod-browser", "https://app.dev.test/cached");
  assert.equal(state.get("tab_1", "https://app.dev.test/cached"), true);

  // 2. Rule removed; a new tab opening the same URL hits HTTP disk cache (fromCache=true) -> undefined (NOT false).
  activeHosts.clear();
  state.onNavigationStart("tab_2", "persist:dokod-browser", "https://app.dev.test/cached");
  state.onMainFrameResponse("tab_2", "https://app.dev.test/cached", true);
  state.onNavigationCommit("tab_2", "persist:dokod-browser", "https://app.dev.test/cached");
  assert.equal(state.get("tab_2", "https://app.dev.test/cached"), undefined);

  // 3. History back via BFCache (no webRequest response emitted at all) -> undefined (NOT false).
  state.onNavigationStart("tab_1", "persist:dokod-browser", "https://public.example.org/other");
  state.onMainFrameResponse("tab_1", "https://public.example.org/other", false);
  state.onNavigationCommit("tab_1", "persist:dokod-browser", "https://public.example.org/other");
  assert.equal(state.get("tab_1", "https://public.example.org/other"), false);

  state.onNavigationStart("tab_1", "persist:dokod-browser", "https://app.dev.test/cached");
  state.onNavigationCommit("tab_1", "persist:dokod-browser", "https://app.dev.test/cached");
  assert.equal(state.get("tab_1", "https://app.dev.test/cached"), undefined);

  // 4. Subsequent fresh direct network fetch (fromCache=false) confirms false again.
  state.onNavigationStart("tab_1", "persist:dokod-browser", "https://app.dev.test/cached");
  state.onMainFrameResponse("tab_1", "https://app.dev.test/cached", false);
  state.onNavigationCommit("tab_1", "persist:dokod-browser", "https://app.dev.test/cached");
  assert.equal(state.get("tab_1", "https://app.dev.test/cached"), false);

  // 5. Even when a proxy rule is currently active, a cached response cannot be confirmed -> undefined.
  activeHosts.add("app.dev.test");
  state.onNavigationStart("tab_3", "persist:dokod-browser", "https://app.dev.test/cached");
  state.onMainFrameResponse("tab_3", "https://app.dev.test/cached", true);
  state.onNavigationCommit("tab_3", "persist:dokod-browser", "https://app.dev.test/cached");
  assert.equal(state.get("tab_3", "https://app.dev.test/cached"), undefined);
});

test("DocumentProxyState returns undefined when a rule is added while the page is loading", () => {
  const activeHosts = new Set<string>();
  const state = new DocumentProxyState((_partition, url) => activeHosts.has(URL.parse(url)?.hostname ?? ""));
  const partition = "persist:dokod-browser";
  const url = "https://app.dev.test/slow";

  // A direct page is loaded first, so a stale snapshot would show.
  state.onNavigationStart("tab_1", partition, url);
  state.onMainFrameResponse("tab_1", url, false);
  state.onNavigationCommit("tab_1", partition, url);
  assert.equal(state.get("tab_1", url), false);

  // 1. Rule added after the response arrived, before commit -> neither true nor the old false.
  state.onNavigationStart("tab_1", partition, url);
  state.onMainFrameResponse("tab_1", url, false);
  activeHosts.add("app.dev.test");
  state.onNavigationCommit("tab_1", partition, url);
  assert.equal(state.get("tab_1", url), undefined);

  // 2. Rule added between the start and the response -> the route is just as unknown.
  activeHosts.clear();
  state.onNavigationStart("tab_1", partition, url);
  activeHosts.add("app.dev.test");
  state.onMainFrameResponse("tab_1", url, false);
  state.onNavigationCommit("tab_1", partition, url);
  assert.equal(state.get("tab_1", url), undefined);

  // 3. Rule added after the redirect to its host -> undefined.
  activeHosts.clear();
  state.onNavigationStart("tab_1", partition, "https://public.example.org/go");
  state.onNavigationRedirect("tab_1", partition, url);
  activeHosts.add("app.dev.test");
  state.onMainFrameResponse("tab_1", url, false);
  state.onNavigationCommit("tab_1", partition, url);
  assert.equal(state.get("tab_1", url), undefined);

  // 4. Loading again with the rule in place confirms true.
  state.onNavigationStart("tab_1", partition, url);
  state.onMainFrameResponse("tab_1", url, false);
  state.onNavigationCommit("tab_1", partition, url);
  assert.equal(state.get("tab_1", url), true);
});
