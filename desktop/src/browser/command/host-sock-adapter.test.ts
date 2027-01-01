import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import type { DesktopBrowserHost } from "../host.ts";
import { BrowserProxies, type ProxiedSession, type ProxyPlan } from "../proxy/browser-proxies.ts";
import { ProxyEndedError } from "../proxy/connection.ts";
import { DocumentProxyState } from "../proxy/document-proxy-state.ts";
import { TabLockRegistry, type AgentClaimIdentity } from "../tabs/locks.ts";
import { BROWSER_DEFAULT_PARTITION, EphemeralSlotPool, isEphemeralPartition } from "../tabs/partitions.ts";
import { createHostSockAdapter } from "./host-sock-adapter.ts";
import { BrowserRpcError, BrowserSockService } from "./sock-rpc.ts";

interface NavigateOutcome {
  readonly redirectTo?: string;
  readonly url?: string;
  readonly title?: string;
  readonly error?: BrowserRpcError;
  readonly beforeCommit?: () => Promise<void>;
  readonly skipCommit?: boolean;
  readonly fromCache?: boolean;
  readonly skipResponse?: boolean;
}

interface ScriptOutcome {
  readonly url: string;
  readonly title?: string;
  readonly result?: unknown;
  /** True when the script performs a full cross-document main-frame navigation (e.g. reload / page.goto / goBack). */
  readonly navigate?: boolean;
  readonly redirectTo?: string;
  readonly fromCache?: boolean;
  readonly skipResponse?: boolean;
}

interface HarnessOptions {
  readonly onNavigate?: (tabId: string, url: string) => NavigateOutcome | Promise<NavigateOutcome>;
  readonly onRunScript?: (tabId: string, script: string) => ScriptOutcome | Promise<ScriptOutcome>;
}

async function createAdapterHarness(t: TestContext, options: HarnessOptions = {}) {
  const home = await realpath(await mkdtemp(join(tmpdir(), "dokod-adapter-")));
  t.after(() => rm(home, { recursive: true, force: true }));

  const locks = new TabLockRegistry();
  const ephemeralPool = new EphemeralSlotPool();
  const endedProxies = new Set<string>();
  const proxies = new BrowserProxies({
    sessionOf: (): ProxiedSession => ({
      setCertificateVerifyProc() {},
      async setProxy() {},
      async forceReloadProxyConfig() {},
    }),
    connect: async (proxyId) => {
      if (endedProxies.has(proxyId)) throw new ProxyEndedError();
      return { computerId: "mac", port: 8899, tunnel: { url: "wss://relay.test/ws", token: "tok" } };
    },
    computerId: async () => "mac",
    resolveProxy: async () => "DIRECT",
    systemProxy: { read: async () => ({ kind: "direct" }), watch: () => () => {} },
  });
  t.after(() => proxies.shutdown());
  const documentProxyState = new DocumentProxyState((partition, url) => proxies.matchesUrl(partition, url));

  let seq = 0;
  const openTabs = new Map<string, { readonly tabId: string; readonly partition: string; readonly ephemeralContextId?: string; readonly createdBy: "user" | "agent" }>();

  const registerTab = (input: {
    readonly partition: string;
    readonly createdBy: "user" | "agent";
    readonly ephemeralContextId?: string;
    readonly agent?: AgentClaimIdentity;
    readonly url?: string;
    readonly title?: string;
    readonly committed?: boolean;
  }) => {
    seq += 1;
    const tabId = `tab_${seq}`;
    locks.registerTab({
      tabId,
      partition: input.partition,
      createdBy: input.createdBy,
      ...(input.agent ? { agent: input.agent } : {}),
      url: input.url ?? "",
      title: input.title ?? "",
    });
    openTabs.set(tabId, {
      tabId,
      partition: input.partition,
      ...(input.ephemeralContextId ? { ephemeralContextId: input.ephemeralContextId } : {}),
      createdBy: input.createdBy,
    });
    if (input.committed && input.url) {
      documentProxyState.onNavigationStart(tabId, input.partition, input.url);
      documentProxyState.onMainFrameResponse(tabId, input.url, false);
      documentProxyState.onNavigationCommit(tabId, input.partition, input.url);
    }
    return tabId;
  };

  const fakeHost = {
    locks,
    proxies,
    documentProxyActive(tabId: string, url: string): boolean | undefined {
      return documentProxyState.get(tabId, url);
    },
    snapshot() {
      return {
        tabs: [...openTabs.values()].map((tab) => {
          const state = locks.get(tab.tabId)!;
          return {
            tabId: tab.tabId,
            url: state.url,
            title: state.title,
            partition: tab.partition,
            isEphemeral: isEphemeralPartition(tab.partition),
            createdBy: tab.createdBy,
            ownerKind: state.owner.kind,
          };
        }),
      };
    },
    openAgentTab(input: { readonly identity: AgentClaimIdentity; readonly mode?: "persistent" | "ephemeral" }) {
      let partition = BROWSER_DEFAULT_PARTITION;
      let ephemeralContextId: string | undefined;
      if (input.mode === "ephemeral") {
        ephemeralContextId = `eph_${seq + 1}`;
        partition = ephemeralPool.acquire(ephemeralContextId);
      }
      const tabId = registerTab({ partition, createdBy: "agent", ephemeralContextId, agent: input.identity });
      return { tabId, epoch: locks.get(tabId)!.epoch };
    },
    async setTabProxy(tabId: string, plan: ProxyPlan) {
      const tab = openTabs.get(tabId);
      if (!tab) throw new BrowserRpcError("TAB_CLOSED", "The tab has closed.");
      await proxies.set(tab.partition, plan, () => openTabs.has(tabId));
    },
    async claimAgentTab(tabId: string, controllerId: string) {
      return locks.claimForAgent(tabId, { controllerId, threadId: controllerId, label: `Agent (${controllerId})` });
    },
    async closeTab(tabId: string) {
      const tab = openTabs.get(tabId);
      if (!tab) return false;
      openTabs.delete(tabId);
      locks.onTabClosed(tabId);
      documentProxyState.clear(tabId);
      if (tab.ephemeralContextId && ![...openTabs.values()].some((other) => other.ephemeralContextId === tab.ephemeralContextId)) {
        await ephemeralPool.release(tab.ephemeralContextId, async (slot) => {
          await proxies.clear(slot);
        });
      }
      return true;
    },
    async runAgentOperation(tabId: string, controllerId: string, method: string, input: Record<string, unknown>) {
      const auth = locks.authorizeAgentCommand(tabId, controllerId, { action: method });
      if (!auth.ok) throw new BrowserRpcError(auth.error.code, auth.error.message, { details: { ...auth.error.details } });
      const partition = openTabs.get(tabId)!.partition;
      if (method === "Navigate") {
        const targetUrl = String(input.url);
        documentProxyState.onNavigationStart(tabId, partition, targetUrl);
        const nav = (await options.onNavigate?.(tabId, targetUrl)) ?? {};
        if (nav.redirectTo) documentProxyState.onNavigationRedirect(tabId, partition, nav.redirectTo);
        if (nav.beforeCommit) await nav.beforeCommit();
        if (nav.error) {
          documentProxyState.onNavigationFailed(tabId);
          throw nav.error;
        }
        const landedUrl = nav.url ?? nav.redirectTo ?? targetUrl;
        const title = nav.title ?? "Loaded";
        if (!nav.skipResponse) documentProxyState.onMainFrameResponse(tabId, landedUrl, nav.fromCache ?? false);
        if (!nav.skipCommit) documentProxyState.onNavigationCommit(tabId, partition, landedUrl);
        locks.updatePageMeta(tabId, { url: landedUrl, title });
        return { page: { url: landedUrl, title }, httpStatus: 200 };
      }
      if (method === "RunScript") {
        const current = locks.get(tabId)!;
        const out = (await options.onRunScript?.(tabId, String(input.script))) ?? { url: current.url, title: current.title };
        if (out.navigate) {
          documentProxyState.onNavigationStart(tabId, partition, out.url);
          if (out.redirectTo) documentProxyState.onNavigationRedirect(tabId, partition, out.redirectTo);
          const committedUrl = out.redirectTo ?? out.url;
          if (!out.skipResponse) documentProxyState.onMainFrameResponse(tabId, committedUrl, out.fromCache ?? false);
          documentProxyState.onNavigationCommit(tabId, partition, committedUrl);
        }
        const landedUrl = out.redirectTo ?? out.url;
        const title = out.title ?? current.title;
        locks.updatePageMeta(tabId, { url: landedUrl, title });
        const hasResult = out.result !== undefined;
        return {
          page: { url: landedUrl, title },
          ...(hasResult ? { hasResult: true, resultJson: Buffer.from(JSON.stringify(out.result)).toString("base64") } : {}),
        };
      }
      throw new Error(`Unexpected driver method: ${method}`);
    },
    stageFile: () => "staged_1",
    unstageFile: () => {},
  };

  const backend = createHostSockAdapter(() => fakeHost as unknown as DesktopBrowserHost, () => false);
  const service = new BrowserSockService({ backend, homeDir: home });
  const rpc = (method: string, params: Record<string, unknown> = {}, tab_id?: string, space_id = "ps_1") =>
    service.handleRpc({ method, space_id, tab_id, params }, new AbortController().signal);

  /** Registers an existing user tab or popup tab inheriting an existing partition. */
  const seedTab = (input: {
    readonly url: string;
    readonly title?: string;
    readonly partition?: string;
    readonly parentTabId?: string;
    readonly spaceId?: string;
    readonly committed?: boolean;
  }) => {
    const parent = input.parentTabId ? openTabs.get(input.parentTabId) : undefined;
    const partition = input.partition ?? parent?.partition ?? BROWSER_DEFAULT_PARTITION;
    const ephemeralContextId = parent?.ephemeralContextId;
    return registerTab({
      partition,
      createdBy: "user",
      ...(ephemeralContextId ? { ephemeralContextId } : {}),
      ...(input.spaceId ? { agent: { controllerId: input.spaceId, threadId: input.spaceId, label: `Agent (${input.spaceId})` } } : {}),
      url: input.url,
      title: input.title ?? "Seeded",
      committed: input.committed ?? true,
    });
  };

  return { rpc, proxies, locks, documentProxyState, endedProxies, seedTab };
}

test("explicit proxy, inherited partition rules, ephemeral direct isolation, and omitting proxy_active on navigation failure or unknown commit", async (t) => {
  const navOutcomes = new Map<string, NavigateOutcome>();
  const { rpc, seedTab } = await createAdapterHarness(t, {
    onNavigate: (_tabId, url) => navOutcomes.get(url) ?? {},
  });

  // 1. Clean persistent tab with no rules -> proxy_active=false.
  const blank = await rpc("tab new", {});
  assert.equal(blank.ok, true);
  assert.equal((blank.data as { proxy_active?: boolean }).proxy_active, false);

  const clean = await rpc("tab new", { url: "https://public.example.org/" });
  assert.equal(clean.ok, true);
  assert.equal((clean.data as { proxy_active?: boolean }).proxy_active, false);

  // 2. Explicit proxy_id + proxy_domains on persistent tab -> proxy_active=true when landed host matches.
  const explicit = await rpc("tab new", {
    url: "https://app.dev.example.com/home",
    proxy_id: "p_dev",
    proxy_domains: ["*.dev.example.com"],
  });
  assert.equal(explicit.ok, true);
  assert.equal((explicit.data as { proxy_active?: boolean }).proxy_active, true);

  // 3. Another persistent tab without proxy_id inherits persist:dokod-browser rules:
  //    matching host -> true, unmatched public host -> false.
  const inheritedHit = await rpc("tab new", { url: "https://admin.dev.example.com/settings" });
  assert.equal(inheritedHit.ok, true);
  assert.equal((inheritedHit.data as { proxy_active?: boolean }).proxy_active, true);

  const inheritedMiss = await rpc("tab new", { url: "https://docs.example.org/guide" });
  assert.equal(inheritedMiss.ok, true);
  assert.equal((inheritedMiss.data as { proxy_active?: boolean }).proxy_active, false);

  // 4. Ephemeral tab without proxy does NOT inherit persistent partition rules -> proxy_active=false.
  const ephemeralDirect = await rpc("tab new", { url: "https://app.dev.example.com/home", ephemeral: true });
  assert.equal(ephemeralDirect.ok, true);
  assert.equal((ephemeralDirect.data as { proxy_active?: boolean }).proxy_active, false);

  // 5. Existing user tabs claimed via `tab claim` report committed main-document proxy status.
  const userProxiedTab = seedTab({ url: "https://portal.dev.example.com/orders" });
  const claimedProxied = await rpc("tab claim", {}, userProxiedTab);
  assert.equal(claimedProxied.ok, true);
  assert.equal((claimedProxied.data as { proxy_active?: boolean }).proxy_active, true);

  const userDirectTab = seedTab({ url: "https://github.com/dokod-ai/dokod" });
  const claimedDirect = await rpc("tab claim", {}, userDirectTab);
  assert.equal(claimedDirect.ok, true);
  assert.equal((claimedDirect.data as { proxy_active?: boolean }).proxy_active, false);

  // Uncommitted tab cannot be confirmed -> omit proxy_active so server fails closed.
  const uncommittedTab = seedTab({ url: "https://github.com/dokod-ai/dokod", committed: false });
  const claimedUnknown = await rpc("tab claim", {}, uncommittedTab);
  assert.equal(claimedUnknown.ok, true);
  assert.equal("proxy_active" in (claimedUnknown.data as Record<string, unknown>), false);

  // 6. Explicit proxy_domains that do NOT match the landed main document -> matches resolver (false).
  const subresourceOnly = await rpc("tab new", {
    url: "https://frontend.example.org/",
    ephemeral: true,
    proxy_id: "p_api",
    proxy_domains: ["api.internal.example.com"],
  });
  assert.equal(subresourceOnly.ok, true);
  assert.equal((subresourceOnly.data as { proxy_active?: boolean }).proxy_active, false);

  // 7. Navigation error / timeout fallback MUST omit proxy_active (never judge by initial request URL).
  navOutcomes.set("https://broken.dev.example.com/", {
    redirectTo: "https://public.example.org/failed",
    error: new BrowserRpcError("NAVIGATION_FAILED", "ERR_CONNECTION_REFUSED"),
  });
  const failedProxied = await rpc("tab new", { url: "https://broken.dev.example.com/" });
  assert.equal(failedProxied.ok, true);
  assert.equal((failedProxied.data as { navigation_error?: string }).navigation_error, "ERR_CONNECTION_REFUSED");
  assert.equal("proxy_active" in (failedProxied.data as Record<string, unknown>), false);

  navOutcomes.set("https://public.example.org/to-proxied", {
    redirectTo: "https://broken.dev.example.com/failed",
    error: new BrowserRpcError("TIMEOUT", "timed out"),
  });
  const failedDirect = await rpc("tab new", { url: "https://public.example.org/to-proxied" });
  assert.equal(failedDirect.ok, true);
  assert.equal((failedDirect.data as { navigation_error?: string }).navigation_error, "timed out");
  assert.equal("proxy_active" in (failedDirect.data as Record<string, unknown>), false);
});

test("loaded document snapshot survives rule removal/expiry without reload and concurrent rule removal during tab new", async (t) => {
  const navOutcomes = new Map<string, NavigateOutcome>();
  let nextScriptResult: ScriptOutcome = { url: "https://public.example.org/", result: "ok" };
  const { rpc, proxies, endedProxies, documentProxyState, seedTab } = await createAdapterHarness(t, {
    onNavigate: (_tabId, url) => navOutcomes.get(url) ?? {},
    onRunScript: () => nextScriptResult,
  });

  // 1. Ephemeral parent tab with proxy -> popup/child tab sharing the same ephemeral partition inherits it.
  const parent = await rpc("tab new", {
    url: "https://start.priv.example.com/",
    ephemeral: true,
    proxy_id: "p_priv",
    proxy_domains: ["*.priv.example.com"],
  });
  assert.equal(parent.ok, true);
  assert.equal((parent.data as { proxy_active?: boolean }).proxy_active, true);

  const childTab = seedTab({ parentTabId: parent.tab_id!, url: "https://popup.priv.example.com/callback", spaceId: "ps_1" });
  const claimedChild = await rpc("tab claim", {}, childTab);
  assert.equal(claimedChild.ok, true);
  assert.equal((claimedChild.data as { proxy_active?: boolean }).proxy_active, true);

  nextScriptResult = { url: "https://popup.priv.example.com/done", result: { ok: true } };
  const childScriptProxied = await rpc("script run", { script: "return 1" }, childTab);
  assert.equal(childScriptProxied.ok, true);
  assert.equal((childScriptProxied.data as { proxy_active?: boolean }).proxy_active, true);

  nextScriptResult = { url: "https://public.example.org/done", result: { ok: true }, navigate: true };
  const childScriptDirect = await rpc("script run", { script: "return 1" }, childTab);
  assert.equal(childScriptDirect.ok, true);
  assert.equal((childScriptDirect.data as { proxy_active?: boolean }).proxy_active, false);

  // 2. Cross-domain redirects on `tab new` are judged by the committed landed URL.
  const setupPersist = await rpc("tab new", { url: "https://stage.example.com/", proxy_id: "p_stage" });
  assert.equal(setupPersist.ok, true);

  navOutcomes.set("https://public.example.org/go", { redirectTo: "https://stage.example.com/landed" });
  const redirectIntoProxy = await rpc("tab new", { url: "https://public.example.org/go" });
  assert.equal(redirectIntoProxy.ok, true);
  assert.equal((redirectIntoProxy.data as { url?: string }).url, "https://stage.example.com/landed");
  assert.equal((redirectIntoProxy.data as { proxy_active?: boolean }).proxy_active, true);

  navOutcomes.set("https://stage.example.com/out", { redirectTo: "https://sso.public.example.org/login" });
  const redirectOutOfProxy = await rpc("tab new", { url: "https://stage.example.com/out" });
  assert.equal(redirectOutOfProxy.ok, true);
  assert.equal((redirectOutOfProxy.data as { url?: string }).url, "https://sso.public.example.org/login");
  assert.equal((redirectOutOfProxy.data as { proxy_active?: boolean }).proxy_active, false);

  // 3. Long `script run` result spilled to output_file reports proxy_active in both data and data.summary (true & false).
  nextScriptResult = { url: "https://stage.example.com/big", result: "a".repeat(20_000) };
  const longProxied = await rpc("script run", { script: "return big()" }, setupPersist.tab_id!);
  assert.equal(longProxied.ok, true);
  const longProxiedData = longProxied.data as { output_file?: string; proxy_active?: boolean; summary?: { proxy_active?: boolean } };
  assert.ok(longProxiedData.output_file);
  assert.equal(longProxiedData.proxy_active, true);
  assert.equal(longProxiedData.summary?.proxy_active, true);
  assert.equal(JSON.parse(await readFile(longProxiedData.output_file!, "utf8")).proxy_active, true);

  // 4. Removing a rule WITHOUT reloading keeps the already-loaded document proxied (B1).
  const removed = await rpc("proxy write", { action: "remove", domains: ["stage.example.com"] }, setupPersist.tab_id!);
  assert.equal(removed.ok, true);

  nextScriptResult = { url: "https://stage.example.com/big#spa", result: "still-dev" };
  const afterRemoveNoReload = await rpc("script run", { script: "return 1" }, setupPersist.tab_id!);
  assert.equal(afterRemoveNoReload.ok, true);
  assert.equal((afterRemoveNoReload.data as { proxy_active?: boolean }).proxy_active, true);

  const claimAfterRemoveNoReload = await rpc("tab claim", {}, setupPersist.tab_id!);
  assert.equal(claimAfterRemoveNoReload.ok, true);
  assert.equal((claimAfterRemoveNoReload.data as { proxy_active?: boolean }).proxy_active, true);

  // Reloading (main-frame commit) after rule removal flips proxy_active to false.
  nextScriptResult = { url: "https://stage.example.com/after-reload", result: "b".repeat(20_000), navigate: true };
  const afterReload = await rpc("script run", { script: "await page.reload(); return big()" }, setupPersist.tab_id!);
  assert.equal(afterReload.ok, true);
  const afterReloadData = afterReload.data as { output_file?: string; proxy_active?: boolean; summary?: { proxy_active?: boolean } };
  assert.ok(afterReloadData.output_file);
  assert.equal(afterReloadData.proxy_active, false);
  assert.equal(afterReloadData.summary?.proxy_active, false);
  assert.equal(JSON.parse(await readFile(afterReloadData.output_file!, "utf8")).proxy_active, false);

  // 5. Expiring a proxy_id WITHOUT reloading keeps the already-loaded document proxied until reloaded.
  const readded = await rpc("proxy write", { action: "set", domains: ["stage.example.com"], proxy_id: "p_expiring" }, setupPersist.tab_id!);
  assert.equal(readded.ok, true);
  nextScriptResult = { url: "https://stage.example.com/reloaded-proxied", result: "dev", navigate: true };
  const loadedWhileActive = await rpc("script run", { script: "await page.reload()" }, setupPersist.tab_id!);
  assert.equal(loadedWhileActive.ok, true);
  assert.equal((loadedWhileActive.data as { proxy_active?: boolean }).proxy_active, true);

  endedProxies.add("p_expiring");
  await proxies.check();

  nextScriptResult = { url: "https://stage.example.com/reloaded-proxied", result: "still-dev" };
  const afterExpiryNoReload = await rpc("script run", { script: "return 1" }, setupPersist.tab_id!);
  assert.equal(afterExpiryNoReload.ok, true);
  assert.equal((afterExpiryNoReload.data as { proxy_active?: boolean }).proxy_active, true);

  nextScriptResult = { url: "https://stage.example.com/reloaded-direct", result: "live", navigate: true };
  const afterExpiryReload = await rpc("script run", { script: "await page.reload()" }, setupPersist.tab_id!);
  assert.equal(afterExpiryReload.ok, true);
  assert.equal((afterExpiryReload.data as { proxy_active?: boolean }).proxy_active, false);

  // 6. Concurrent rule removal during `tab new` navigation still commits as proxy_active=true.
  const readdedRace = await rpc("proxy write", { action: "set", domains: ["race.example.com"], proxy_id: "p_race" }, setupPersist.tab_id!);
  assert.equal(readdedRace.ok, true);
  navOutcomes.set("https://race.example.com/slow", {
    beforeCommit: async () => {
      await proxies.remove(BROWSER_DEFAULT_PARTITION, ["race.example.com"]);
    },
  });
  const raceTab = await rpc("tab new", { url: "https://race.example.com/slow" });
  assert.equal(raceTab.ok, true);
  assert.equal((raceTab.data as { proxy_active?: boolean }).proxy_active, true);

  // 7. When committed document state is cleared/unknown, `script run` omits proxy_active.
  documentProxyState.clear(raceTab.tab_id!);
  nextScriptResult = { url: "https://race.example.com/slow", result: "unknown" };
  const unknownScript = await rpc("script run", { script: "return 1" }, raceTab.tab_id!);
  assert.equal(unknownScript.ok, true);
  assert.equal("proxy_active" in (unknownScript.data as Record<string, unknown>), false);

  // 8. HTTP cache hit (new tab) and history back (fromCache or BFCache) after rule removal omit proxy_active.
  const cachedSetup = await rpc("tab new", { url: "https://cache.example.com/page", proxy_id: "p_cache" });
  assert.equal(cachedSetup.ok, true);
  assert.equal((cachedSetup.data as { proxy_active?: boolean }).proxy_active, true);

  await rpc("proxy write", { action: "remove", domains: ["cache.example.com"] }, cachedSetup.tab_id!);
  navOutcomes.set("https://cache.example.com/page", { fromCache: true });
  const newTabCached = await rpc("tab new", { url: "https://cache.example.com/page" });
  assert.equal(newTabCached.ok, true);
  assert.equal("proxy_active" in (newTabCached.data as Record<string, unknown>), false);

  const claimCached = await rpc("tab claim", {}, newTabCached.tab_id!);
  assert.equal(claimCached.ok, true);
  assert.equal("proxy_active" in (claimCached.data as Record<string, unknown>), false);

  // History back via HTTP cache (fromCache=true) omits proxy_active.
  nextScriptResult = { url: "https://cache.example.com/page", result: "dev", navigate: true, fromCache: true };
  const backFromHttpCache = await rpc("script run", { script: "await page.goBack(); return page.title()" }, cachedSetup.tab_id!);
  assert.equal(backFromHttpCache.ok, true);
  assert.equal("proxy_active" in (backFromHttpCache.data as Record<string, unknown>), false);

  // History back via BFCache (no webRequest response) also omits proxy_active.
  nextScriptResult = { url: "https://cache.example.com/page", result: "dev", navigate: true, skipResponse: true };
  const backFromBfCache = await rpc("script run", { script: "await page.goBack(); return page.title()" }, cachedSetup.tab_id!);
  assert.equal(backFromBfCache.ok, true);
  assert.equal("proxy_active" in (backFromBfCache.data as Record<string, unknown>), false);
});
