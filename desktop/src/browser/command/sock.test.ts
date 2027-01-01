import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  utimes,
} from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import {
  atomicWriteArtifact,
  formatArtifactFilename,
  pruneArtifactsCache,
  validateCustomOutputPath,
} from "../download/artifacts.ts";
import {
  DebuggerLeaseManager,
  PageQueueRegistry,
} from "./concurrency.ts";
import {
  BrowserRpcError,
  BrowserSockService,
  type AgentActivityEvent,
  type BrowserBackend,
  type SockProxyRule,
} from "./sock-rpc.ts";
import type { RecordingOptions } from "../recording/recording.ts";
import { BrowserSockServer } from "./sock-server.ts";

function createFakeBackend(options: { readonly composing?: () => boolean } = {}): BrowserBackend & {
  composing: boolean;
  maxConcurrentScripts: number;
  closedTabs: string[];
  scripts: Record<string, unknown>[];
} {
  let seq = 0;
  let activeScripts = 0;
  const tabs = new Map<string, { url: string; title: string; spaceId: string; ephemeral: boolean }>();

  const recordings = new Map<string, RecordingOptions>();
  const proxies = new Map<string, readonly SockProxyRule[]>();

  const backend = {
    composing: false,
    maxConcurrentScripts: 0,
    closedTabs: [] as string[],
    scripts: [] as Record<string, unknown>[],
    isHostComposing: () => (options.composing ? options.composing() : backend.composing),

    async openTab({ spaceId, url, ephemeral, proxy }: Parameters<BrowserBackend["openTab"]>[0]) {
      seq += 1;
      const tab_id = `page_${seq}`;
      if (proxy) await backend.changeProxyRules(spaceId, tab_id, { domains: [new URL(url).hostname], ...proxy });
      tabs.set(tab_id, { url, title: `Title ${seq}`, spaceId, ephemeral });
      return { tab_id, url, title: `Title ${seq}`, ephemeral };
    },
    async closeTab(pageId: string) {
      backend.closedTabs.push(pageId);
      tabs.delete(pageId);
    },
    async listSpaceTabs(space: string) {
      return [...tabs].filter(([, { spaceId }]) => spaceId === space).map(([tab_id, { url, title }]) =>
        ({ tab_id, url, title, owned: true, created_by: "agent" as const, control_state: "agent" as const }));
    },
    claimTab: async () => assert.fail("unexpected claimTab"),
    handoffTab: async () => assert.fail("unexpected handoffTab"),
    releaseTab: async () => ({ released: true, closed: false }),
    releaseSpace: async () => ({ released_tab_ids: [], closed_tab_ids: [] }),
    async startRecording(pageId: string, options: RecordingOptions) {
      recordings.set(pageId, options);
      return { width: options.width, height: options.height };
    },
    async stopRecording(pageId: string) {
      const options = recordings.get(pageId);
      if (!options) return null;
      recordings.delete(pageId);
      return { ...options, durationMs: 1200, ...(tabs.has(pageId) ? {} : { cut: "tab_closed" as const }) };
    },
    async runScript(pageId: string, params: Record<string, unknown>) {
      backend.scripts.push(params);
      activeScripts += 1;
      backend.maxConcurrentScripts = Math.max(backend.maxConcurrentScripts, activeScripts);
      await delay(10);
      activeScripts -= 1;
      return {
        page: { tab_id: pageId, url: "https://example.com", title: "Example", result: "done", tabs_changed: true as const },
        screenshots: [Buffer.from("jpeg-bytes")],
        downloads: [{ download_id: "dl_1", filename: "report.csv" }, { filename: "home.png", error: "It is too large." }],
      };
    },
    async readDownload() {
      return Buffer.from("a,b\n1,2\n");
    },
    async proxyRules(_spaceId: string, tabId: string) {
      return proxies.get(tabId) ?? [];
    },
    async changeProxyRules(_spaceId: string, tabId: string, { domains, proxyId }: { domains: readonly string[]; proxyId?: string }) {
      const kept = (proxies.get(tabId) ?? []).filter(({ domain }) => !domains.includes(domain));
      const added = proxyId
        ? domains.map((domain) => ({ domain, proxy_id: proxyId, scope: "browser" as const, status: "active" as const, runs_on: "workspace" as const, port: 8899 }))
        : [];
      proxies.set(tabId, [...kept, ...added]);
      return proxies.get(tabId)!;
    },
  };
  return backend;
}

function postUnixRpc(
  sockPath: string,
  body: unknown,
  options: { method?: string; path?: string; signal?: AbortSignal } = {},
): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolvePromise, reject) => {
    let gotResponse = false;
    const req = http.request(
      {
        socketPath: sockPath,
        path: options.path ?? "/v1/rpc",
        method: options.method ?? "POST",
        headers: { "Content-Type": "application/json" },
        signal: options.signal,
      },
      (res) => {
        gotResponse = true;
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(Buffer.from(c)));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolvePromise({ status: res.statusCode ?? 0, json: JSON.parse(text) });
        });
      },
    );
    req.on("error", (err) => {
      if (!gotResponse) reject(err);
    });
    if (body !== undefined) {
      req.end(typeof body === "string" ? body : JSON.stringify(body));
    } else {
      req.end();
    }
  });
}

test("BrowserSockServer enforces 0700/0600, stale socket probe, conflict safety, 405/413, 4 MiB cap, and disconnect abort", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "dokod-bsock-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const sockDir = join(dir, "app-support");
  const sockPath = join(sockDir, "browser.sock");

  await mkdir(sockDir, { recursive: true, mode: 0o700 });
  // Dangling symlink at browser.sock should be cleaned up on start.
  await symlink(join(dir, "nonexistent.sock"), sockPath);

  let abortedObserved = false;
  const server = new BrowserSockServer(async (req, signal) => {
    if (req.method === "hang") {
      await new Promise<void>((r) => {
        signal.addEventListener("abort", () => {
          abortedObserved = true;
          r();
        }, { once: true });
      });
      return { ok: false, error: { code: "CANCELLED", message: "aborted", retryable: false, uncertain: false } };
    }
    if (req.method === "huge") {
      return { ok: true, space_id: "default", data: { blob: "a".repeat(4 * 1024 * 1024 + 100) } };
    }
    return { ok: true, space_id: "default", data: { echoed: req.method } };
  }, sockPath);

  await server.start();
  t.after(() => server.close());

  const dirStat = await stat(sockDir);
  assert.equal(dirStat.mode & 0o077, 0);
  const sockStat = await lstat(sockPath);
  assert.equal(sockStat.mode & 0o077, 0);

  // Active socket must NOT be overwritten, and failed second.close() must NOT unlink first server's socket.
  const second = new BrowserSockServer(async () => ({ ok: true, space_id: "default", data: {} }), sockPath);
  await assert.rejects(() => second.start(), /already active/);
  await second.close();
  assert.ok(await lstat(sockPath));

  // Non-POST returns 405.
  const getRes = await postUnixRpc(sockPath, undefined, { method: "GET" });
  assert.equal(getRes.status, 405);

  // Body > 8 MiB returns 413.
  const tooBig = await postUnixRpc(sockPath, `{"method":"x","pad":"${"a".repeat(8 * 1024 * 1024 + 64)}"}`);
  assert.equal(tooBig.status, 413);

  // Response > 4 MiB is capped with RESPONSE_TOO_LARGE.
  const hugeRes = await postUnixRpc(sockPath, { method: "huge" });
  assert.equal(hugeRes.status, 200);
  assert.equal(hugeRes.json.ok, false);
  assert.equal((hugeRes.json.error as { code: string }).code, "RESPONSE_TOO_LARGE");

  // Client disconnect aborts handler.
  const ac = new AbortController();
  const hangPromise = postUnixRpc(sockPath, { method: "hang" }, { signal: ac.signal }).catch(() => {});
  await delay(30);
  ac.abort();
  await hangPromise;
  await delay(30);
  assert.equal(abortedObserved, true);

  await server.close();
  await assert.rejects(() => lstat(sockPath));
});

test("BrowserSockService enforces space isolation, active-tab no-switch, ephemeral isolation, guards, concurrency, and IME/activity", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "dokod-bhome-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const backend = createFakeBackend();
  const activities: AgentActivityEvent[] = [];
  const service = new BrowserSockService({
    backend,
    homeDir: home,
    onAgentActivity: (ev) => activities.push(ev),
  });

  // Invalid space_id rejected.
  const badSpace = await service.handleRpc({ method: "tab list", space_id: "../etc" }, new AbortController().signal);
  assert.equal(badSpace.ok, false);
  assert.equal(badSpace.error.code, "INVALID_ARGUMENT");

  // Default space rejects close --owned.
  const badDefaultClose = await service.handleRpc(
    { method: "tab close", space_id: "default", params: { owned: true } },
    new AbortController().signal,
  );
  assert.equal(badDefaultClose.ok, false);
  assert.equal(badDefaultClose.error.code, "INVALID_ARGUMENT");

  const openPersist = await service.handleRpc(
    { method: "tab new", space_id: "ps_1", params: { url: "https://a.test" } },
    new AbortController().signal,
  );
  assert.equal(openPersist.ok, true);
  const page1 = openPersist.tab_id!;

  const openEphem = await service.handleRpc(
    { method: "tab new", space_id: "ps_1", params: { url: "https://b.test", ephemeral: true } },
    new AbortController().signal,
  );
  assert.equal(openEphem.ok, true);
  const page2 = openEphem.tab_id!;
  assert.notEqual(page2, page1);

  // A command names its tab, and never gets another one instead.
  const closed = await service.handleRpc(
    { method: "tab close", space_id: "ps_1", tab_id: page2, params: {} },
    new AbortController().signal,
  );
  assert.equal(closed.ok, true);
  for (const [tab_id, code] of [[page2, "TAB_NOT_FOUND"], [undefined, "INVALID_ARGUMENT"]] as const) {
    for (const [method, params] of Object.entries({
      "page record": { action: "stop" }, "script run": { script: "return 1" }, "tab handoff": { reason: "Sign in" }, "tab claim": {}, "tab close": {}, "tab release": {},
    })) {
      const refused = await service.handleRpc({ method, space_id: "ps_1", tab_id, params }, new AbortController().signal);
      assert.equal(refused.ok, false);
      assert.equal(refused.error.code, code, method);
    }
  }

  // Scripts of one tab run one after the other.
  const run = () => service.handleRpc({ method: "script run", space_id: "ps_1", tab_id: page1, params: { script: "return 1" } }, new AbortController().signal);
  assert.ok((await Promise.all([run(), run()])).every(({ ok }) => ok));
  assert.equal(backend.maxConcurrentScripts, 1);

  // IME composing guard.
  backend.composing = true;
  const imeRes = await service.handleRpc(
    { method: "script run", space_id: "ps_1", tab_id: page1, params: { script: "await page.click('#go')" } },
    new AbortController().signal,
  );
  assert.equal(imeRes.ok, false);
  assert.equal(imeRes.error.code, "BROWSER_USER_COMPOSING");
  assert.equal(imeRes.error.retryable, true);
  backend.composing = false;

  // Unknown method -> UNSUPPORTED.
  const unsupported = await service.handleRpc(
    { method: "future_method", space_id: "ps_1", future_field: 123, params: {} },
    new AbortController().signal,
  );
  assert.equal(unsupported.ok, false);
  assert.equal(unsupported.error.code, "UNSUPPORTED");

  assert.ok(activities.some((e) => e.activeCount > 0));
  assert.equal(activities[activities.length - 1].activeCount, 0);
});

test("run_script checks its files, saves what the script made, and lists tabs that changed", async (t) => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "dokod-script-")));
  t.after(() => rm(home, { recursive: true, force: true }));
  const backend = createFakeBackend();
  const service = new BrowserSockService({ backend, homeDir: home });
  let tab_id: string | undefined;
  const call = (method: string, params: Record<string, unknown>) =>
    service.handleRpc({ method, space_id: "ps_1", tab_id, params }, new AbortController().signal);
  const opened = await call("tab new", { url: "https://example.com" });
  assert.ok(opened.ok);
  tab_id = opened.tab_id;

  const report = { name: "report", path: join(home, "report.pdf") };
  for (const params of [
    { script: "  " },
    { script: "return 1", files: [{ name: "not-a-name", path: report.path }] },
    { script: "return 1", files: [report, report] },
    { script: "return 1", files: [{ name: "report" }] },
    { script: "return 1", files: [{ name: "key", path: join(home, ".ssh", "id_ed25519") }] },
  ]) {
    const refused = await call("script run", params);
    assert.equal(refused.ok, false);
    assert.equal(refused.error.code, "INVALID_ARGUMENT");
  }
  assert.deepEqual(backend.scripts, []);

  const done = await call("script run", { script: "return 1", files: [report] });
  assert.equal(done.ok, true);
  assert.deepEqual(backend.scripts, [{ script: "return 1", files: [report], timeout_ms: 60_000, include_snapshot: undefined }]);
  const data = done.data as { result: string; tabs: unknown[]; screenshots: string[]; downloads: { file_path?: string }[] };
  assert.equal(data.result, "done");
  assert.equal(data.tabs.length, 1);
  assert.equal(await readFile(data.screenshots[0]!, "utf8"), "jpeg-bytes");
  assert.equal(await readFile(data.downloads[0]!.file_path!, "utf8"), "a,b\n1,2\n");
  assert.deepEqual(data.downloads[1], { filename: "home.png", error: "It is too large." });
});

test("proxy rules are checked, set and removed", async () => {
  const service = new BrowserSockService({ backend: createFakeBackend() });
  const call = (method: string, params: Record<string, unknown> = {}, tab_id?: string) =>
    service.handleRpc({ method, space_id: "ps_1", tab_id, params }, new AbortController().signal);
  const opened = await call("tab new", { url: "https://app.example.com", proxy_id: "p1" });
  assert.ok(opened.ok);
  const tab = opened.tab_id;
  const rule = { proxy_id: "p1", scope: "browser", status: "active", runs_on: "workspace", port: 8899 };
  const rules = async (method: string, params: Record<string, unknown> = {}) => {
    const reply = await call(method, params, tab);
    assert.ok(reply.ok, JSON.stringify(reply));
    return (reply.data as { rules: unknown }).rules;
  };
  assert.deepEqual(await rules("proxy list"), [{ domain: "app.example.com", ...rule }]);
  assert.deepEqual(await rules("proxy write", { action: "remove", domains: ["app.example.com"] }), []);
  assert.deepEqual(await rules("proxy write", { action: "set", domains: ["a.test"], proxy_id: "p1" }), [{ domain: "a.test", ...rule }]);

  for (const [method, params, tabId] of [
    ["tab new", { url: "https://a.test", proxy_domains: ["a.test"] }, undefined],
    ["tab new", { url: "https://a.test", proxy_id: "p1", proxy_domains: [] }, undefined],
    ["proxy write", { action: "set", domains: ["a.test"] }, tab],
    ["proxy write", { action: "remove", domains: ["a.test"], proxy_id: "p1" }, tab],
    ["proxy write", { action: "remove" }, tab],
    ["proxy write", { action: "clear", domains: ["a.test"] }, tab],
    ["proxy write", { action: "remove", domains: Array.from({ length: 33 }, () => "a.test") }, tab],
    ["proxy list", {}, undefined],
  ] as const) {
    const refused = await call(method, params, tabId);
    assert.ok(!refused.ok && refused.error.code === "INVALID_ARGUMENT", `${method} ${JSON.stringify(params)}`);
  }
});

test("排队的命令到时限立即返回并说明没有执行，后面的命令仍等前一条结束；不同标签页的脚本互不等待", async () => {
  const backend = createFakeBackend();
  const running: string[] = [];
  let finish!: () => void;
  let [active, together] = [0, 0];
  backend.runScript = async (pageId, { script }) => {
    running.push(script);
    together = Math.max(together, ++active);
    await (script === "slow" ? new Promise<void>((resolve) => (finish = resolve)) : delay(10));
    active -= 1;
    return { page: { tab_id: pageId, url: "https://a.test", title: "" }, screenshots: [], downloads: [] };
  };
  const service = new BrowserSockService({ backend });
  const call = (method: string, request: Record<string, unknown>) =>
    service.handleRpc({ method, space_id: "ps_1", ...request }, new AbortController().signal);
  const open = async () => {
    const opened = await call("tab new", { params: { url: "https://a.test" } });
    assert.ok(opened.ok);
    return opened.tab_id!;
  };
  const run = (pageId: string, script: string, timeoutMs = 30_000) =>
    call("script run", { tab_id: pageId, timeout_ms: timeoutMs, params: { script } });
  const [first, second] = [await open(), await open()];

  const slow = run(first, "slow");
  const queued = await run(first, "queued", 1_000);
  assert.ok(!queued.ok);
  assert.deepEqual([queued.error.code, queued.error.retryable, queued.error.uncertain], ["TIMEOUT", true, false]);
  assert.match(queued.error.message, /did not run/);

  const next = run(first, "next");
  await delay(20);
  assert.deepEqual(running, ["slow"]);
  finish();
  assert.ok((await slow).ok && (await next).ok);
  assert.deepEqual([running, together], [["slow", "next"], 1]);

  await Promise.all([first, second].map((pageId) => run(pageId, "last")));
  assert.equal(together, 2);
});

test("Concurrency primitives (PageQueueRegistry & DebuggerLeaseManager) and Artifact cache pruning", async (t) => {
  const queues = new PageQueueRegistry();
  const order: string[] = [];
  const ac = new AbortController();
  const p1 = queues.enqueue("p1", async () => {
    await delay(15);
    order.push("first");
  });
  const p2 = queues.enqueue("p1", async () => {
    order.push("second-skipped");
  }, ac.signal);
  ac.abort();
  const p3 = queues.enqueue("p1", async () => {
    order.push("third");
  });
  await assert.rejects(p2);
  assert.deepEqual(order, []);
  await p1;
  await p3;
  assert.deepEqual(order, ["first", "third"]);

  const leases = new DebuggerLeaseManager();
  let attached = false;
  let attachCount = 0;
  let detachCount = 0;
  const dbg = {
    isAttached: () => attached,
    attach: () => {
      attached = true;
      attachCount += 1;
    },
    detach: () => {
      attached = false;
      detachCount += 1;
    },
  };
  const r1 = leases.acquire("tab1", dbg);
  const r2 = leases.acquire("tab1", dbg);
  assert.equal(attachCount, 1);
  assert.equal(leases.activeLeases("tab1"), 2);
  r1();
  assert.equal(detachCount, 0);
  r2();
  assert.equal(detachCount, 1);

  // macOS links /var to /private/var, and validated paths are canonical.
  const home = await realpath(await mkdtemp(join(tmpdir(), "dokod-art-")));
  const outside = await mkdtemp(join(tmpdir(), "dokod-out-"));
  t.after(async () => {
    await rm(home, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });

  await assert.rejects(() => validateCustomOutputPath("/tmp/bad.png", home), /must be inside/);
  await assert.rejects(() => validateCustomOutputPath(join(home, ".ssh", "k.png"), home), /hidden directory/);
  await assert.rejects(
    () => validateCustomOutputPath(join(home, "Library", "Application Support", "ai.dokod.mac", "auth.json"), home),
    /protected directory/,
  );
  await assert.rejects(
    () => validateCustomOutputPath(join(home, "Library", "LaunchAgents", "x.plist"), home),
    /protected directory/,
  );
  const dangling = join(home, "dangling-link");
  await symlink(join(outside, "missing"), dangling);
  await assert.rejects(() => validateCustomOutputPath(join(dangling, "x.png"), home), /must be inside/);

  const valid = await validateCustomOutputPath("~/dokod/ok.png", home);
  assert.equal(valid, join(home, "dokod", "ok.png"));

  const cacheDir = join(home, "cache", "ps_1");
  const recentFile = join(cacheDir, formatArtifactFilename("shot", "png", 1000, "aaaaaaaa"));
  const oldTtlFile = join(cacheDir, formatArtifactFilename("shot", "png", 2000, "bbbbbbbb"));
  const lruOldFile = join(cacheDir, formatArtifactFilename("shot", "png", 3000, "cccccccc"));
  await atomicWriteArtifact(recentFile, Buffer.alloc(100));
  await atomicWriteArtifact(oldTtlFile, Buffer.alloc(100));
  await atomicWriteArtifact(lruOldFile, Buffer.alloc(100));

  const now = Date.now();
  await utimes(oldTtlFile, new Date(now - 25 * 3600 * 1000), new Date(now - 25 * 3600 * 1000));
  await utimes(lruOldFile, new Date(now - 10 * 60 * 1000), new Date(now - 10 * 60 * 1000));

  const { deletedPaths } = await pruneArtifactsCache(join(home, "cache"), {
    nowMs: now,
    maxBytes: 150,
  });
  assert.ok(deletedPaths.includes(oldTtlFile));
  assert.ok(deletedPaths.includes(lruOldFile));
  assert.ok(!deletedPaths.includes(recentFile));
});

test("A recording has limits, and outlives its tab", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "dokod-record-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const service = new BrowserSockService({ backend: createFakeBackend(), homeDir: home });
  const rpc = (method: string, tab_id?: string, params = {}) =>
    service.handleRpc({ method, space_id: "ps_1", tab_id, params }, new AbortController().signal);
  const opened = await rpc("tab new", undefined, { url: "https://a.test" });
  assert.ok(opened.ok);
  const tab = opened.tab_id!;
  const code = async (params: object) => ((await rpc("page record", tab, params)) as { error?: { code: string } }).error?.code;

  for (const params of [{}, { action: "pause" }, ...[{ fps: 0 }, { fps: 16 }, { fps: 1.5 }, { width: 319 }, { height: 1081 },
    { max_duration_seconds: 301 }, { max_duration_seconds: "60" }, { output: "/etc/a.mp4" }].map((bad) => ({ action: "start", ...bad }))]) {
    assert.equal(await code(params), "INVALID_ARGUMENT", JSON.stringify(params));
  }
  assert.equal(await code({ action: "stop" }), "BROWSER_NOT_RECORDING");

  const started = await rpc("page record", tab, { action: "start" });
  assert.deepEqual(started.ok && started.data, { tab_id: tab, width: 1280, height: 720, max_duration_seconds: 180 });
  await rpc("tab close", tab);
  const stopped = await rpc("page record", tab, { action: "stop" });
  const { file_path: file, ...rest } = (stopped.ok && stopped.data) as { file_path: string };
  assert.match(file, /browser-artifacts\/ps_1\/recording-\d+-\w+\.mp4$/);
  assert.deepEqual(rest, { mime_type: "video/mp4", width: 1280, height: 720, duration_ms: 1200, truncated: true, truncated_reason: "tab_closed" });
  assert.equal(await code({ action: "stop" }), "TAB_NOT_FOUND");
});

test("All golden vectors execute against BrowserSockServer + BrowserSockService and Go CLI builds", async (t) => {
  const vectorsRaw = await readFile(resolve("contract/browser-sock/golden-vectors.json"), "utf8");
  const { vectors } = JSON.parse(vectorsRaw) as {
    vectors: Array<{
      name: string;
      request: Record<string, unknown>;
      response: { ok: boolean; error?: { code: string; uncertain?: boolean } };
    }>;
  };
  assert.ok(vectors.length > 0);

  const dir = await mkdtemp(join(tmpdir(), "dokod-e2e-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await chmod(dir, 0o700);
  const sockPath = join(dir, "browser.sock");

  const home = await mkdtemp(join(tmpdir(), "dokod-e2e-home-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  await mkdir(join(home, "dokod"), { recursive: true });

  let currentVectorName = "";
  const baseBackend = createFakeBackend();
  const vectorBackend: BrowserBackend = {
    ...baseBackend,
    isHostComposing: () => currentVectorName === "error_browser_user_composing",
    async runScript(pageId, params, signal, spaceId) {
      if (currentVectorName === "error_timeout_uncertain_write") {
        throw new BrowserRpcError("TIMEOUT", "script run timed out after 70000ms", {
          retryable: false,
          uncertain: true,
        });
      }
      return baseBackend.runScript(pageId, params, signal, spaceId);
    },
  };

  const service = new BrowserSockService({ backend: vectorBackend, homeDir: home });
  const server = new BrowserSockServer((body, signal) => service.handleRpc(body, signal), sockPath);
  await server.start();
  t.after(() => server.close());

  const rpc = (method: string, tab_id?: unknown, params = {}) => postUnixRpc(sockPath, { method, space_id: "ps_01JABC", tab_id, params });
  for (const vec of vectors) {
    currentVectorName = vec.name;
    // Each request finds one tab, or none when it is about that.
    const { tab_id } = (await rpc("tab new", undefined, { url: "https://example.com" })).json;
    if (vec.name === "record_stop") await rpc("page record", tab_id, { action: "start" });
    if (vec.name === "error_tab_not_found") await rpc("tab close", tab_id);
    const req = structuredClone(vec.request);
    if (req.tab_id) req.tab_id = tab_id;
    for (const file of ((req.params as { files?: Record<string, unknown>[] }).files ?? [])) file.path = join(home, "dokod", "doc.pdf");

    const res = await postUnixRpc(sockPath, req);
    assert.equal(res.status, 200, vec.name);
    assert.equal(res.json.ok, vec.response.ok, `${vec.name}: ${JSON.stringify(res.json)}`);
    if (!vec.response.ok) {
      const err = res.json.error as { code: string; uncertain: boolean };
      assert.equal(err.code, vec.response.error!.code, vec.name);
      assert.equal(err.uncertain, Boolean(vec.response.error!.uncertain), vec.name);
    }
    await rpc("tab close", undefined, { owned: true });
  }

  const goBin = ["/workspace/.toolchain/go/bin/go", "go"].find((candidate) => {
    try {
      execFileSync(candidate, ["version"], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  });
  if (goBin) {
    const cliBin = join(dir, "dokod-browser");
    execFileSync(goBin, ["build", "-o", cliBin, "."], {
      cwd: resolve("native/dokod-browser"),
      stdio: "inherit",
    });
    const helpOut = execFileSync(cliBin, ["--help"], { encoding: "utf8" });
    assert.match(helpOut, /dokod-browser/);
  }
});

test("3-state sock lifecycle: explicit claim required, close --owned protects user & human tabs, open does not hijack released tabs", async () => {
  const closed: string[] = [];
  const released: string[] = [];
  const seenSpaceIds: string[] = [];
  let openedSeq = 0;
  const tabState = new Map<
    string,
    {
      url: string;
      title: string;
      ephemeral: boolean;
      createdBy: "user" | "agent";
      owner: "none" | "agent" | "human";
      controllerId?: string;
      reason?: string;
      epoch: number;
    }
  >([
    ["user_1", { url: "http://localhost:3000", title: "User Tab", ephemeral: false, createdBy: "user", owner: "none", epoch: 1 }],
  ]);

  const backend: BrowserBackend = {
    ...createFakeBackend(),
    async listSpaceTabs(spaceId) {
      const out = [];
      for (const [tab_id, t] of tabState) {
        if (t.owner === "agent" && t.controllerId === spaceId) {
          out.push({ tab_id, url: t.url, title: t.title, owned: true, created_by: t.createdBy, control_state: "agent" as const });
        } else if (t.owner === "human" && t.controllerId === spaceId) {
          out.push({ tab_id, url: t.url, title: t.title, owned: true, created_by: t.createdBy, control_state: "human" as const, handoff_reason: t.reason });
        } else if (t.owner === "none" && !t.ephemeral) {
          out.push({ tab_id, url: t.url, title: t.title, owned: false, created_by: t.createdBy, control_state: "default" as const });
        }
      }
      return out;
    },
    async claimTab(spaceId, pageId) {
      seenSpaceIds.push(spaceId);
      const t = tabState.get(pageId)!;
      if (t.owner === "human") {
        throw new BrowserRpcError("BROWSER_USER_CONTROL", "human in control");
      }
      if (t.owner === "agent" && t.controllerId !== spaceId) {
        throw new BrowserRpcError("TAB_BUSY", "tab busy");
      }
      if (t.owner === "none") {
        t.owner = "agent";
        t.controllerId = spaceId;
        t.epoch += 1;
      }
      return { tab_id: pageId, url: t.url, title: t.title, epoch: t.epoch };
    },
    async openTab({ spaceId, url, ephemeral }) {
      openedSeq += 1;
      const tab_id = ephemeral ? `eph_${openedSeq}` : `agent_${openedSeq}`;
      tabState.set(tab_id, { url, title: "Agent Tab", ephemeral, createdBy: "agent", owner: "agent", controllerId: spaceId, epoch: 1 });
      return { tab_id, url, title: "Agent Tab", ephemeral };
    },
    async closeTab(pageId, spaceId) {
      seenSpaceIds.push(spaceId ?? "");
      closed.push(pageId);
      tabState.delete(pageId);
    },
    async releaseTab(spaceId, pageId) {
      const t = tabState.get(pageId);
      if (!t) return { released: false, closed: false };
      if (t.ephemeral) {
        closed.push(pageId);
        tabState.delete(pageId);
        return { released: false, closed: true };
      }
      released.push(`${spaceId}:${pageId}`);
      t.owner = "none";
      t.controllerId = undefined;
      t.epoch += 1;
      return { released: true, closed: false };
    },
    async releaseSpace(spaceId) {
      const rel: string[] = [];
      const cls: string[] = [];
      for (const [id, t] of tabState) {
        if (t.owner !== "agent" || t.controllerId !== spaceId) continue;
        if (t.ephemeral) {
          cls.push(id);
          closed.push(id);
          tabState.delete(id);
        } else {
          t.owner = "none";
          t.controllerId = undefined;
          t.epoch += 1;
          rel.push(id);
          released.push(`${spaceId}:${id}`);
        }
      }
      return { released_tab_ids: rel, closed_tab_ids: cls };
    },
    async handoffTab(spaceId, pageId, reason) {
      const t = tabState.get(pageId)!;
      if (t.owner === "none") {
        throw new BrowserRpcError("TAB_NOT_CLAIMED", "claim first");
      }
      if (t.owner !== "agent" || t.controllerId !== spaceId) {
        throw new BrowserRpcError("TAB_BUSY", "tab busy");
      }
      t.owner = "human";
      t.controllerId = spaceId;
      t.reason = reason;
      t.epoch += 1;
      return { status: "waiting_for_human", tab_id: pageId, reason, epoch: t.epoch };
    },
    async runScript(pageId, _params, _signal, spaceId) {
      seenSpaceIds.push(spaceId ?? "");
      const t = tabState.get(pageId)!;
      if (t.owner === "none") {
        throw new BrowserRpcError("TAB_NOT_CLAIMED", "claim first");
      }
      if (t.owner === "human") {
        throw new BrowserRpcError("BROWSER_USER_CONTROL", "human in control");
      }
      return { page: { tab_id: pageId, url: t.url, title: t.title }, screenshots: [], downloads: [] };
    },
  };

  const service = new BrowserSockService({ backend });
  const ac = new AbortController();

  // A direct script or handoff on State 1 user tab fails with TAB_NOT_CLAIMED.
  const directSnap = await service.handleRpc(
    { method: "script run", space_id: "ps_a", tab_id: "user_1", params: { script: "return 1" } },
    ac.signal,
  );
  assert.equal(directSnap.ok, false);
  if (!directSnap.ok) assert.equal(directSnap.error.code, "TAB_NOT_CLAIMED");

  const directHandoff = await service.handleRpc(
    { method: "tab handoff", space_id: "ps_a", tab_id: "user_1", params: { reason: "login" } },
    ac.signal,
  );
  assert.equal(directHandoff.ok, false);
  if (!directHandoff.ok) assert.equal(directHandoff.error.code, "TAB_NOT_CLAIMED");

  // tab_list exposes created_by, owned, and control_state.
  const listBefore = await service.handleRpc(
    { method: "tab list", space_id: "ps_a", params: {} },
    ac.signal,
  );
  assert.equal(listBefore.ok, true);
  assert.deepEqual(
    (listBefore.data as { tabs: Array<{ tab_id: string; owned: boolean; created_by: string; control_state: string }> }).tabs.map((t) => [t.tab_id, t.owned, t.created_by, t.control_state]),
    [["user_1", false, "user", "default"]],
  );

  // An explicit claim allows a script.
  const claimUser = await service.handleRpc(
    { method: "tab claim", space_id: "ps_a", tab_id: "user_1", params: {} },
    ac.signal,
  );
  assert.equal(claimUser.ok, true);
  assert.equal(tabState.get("user_1")!.owner, "agent");
  const snapUser = await service.handleRpc(
    { method: "script run", space_id: "ps_a", tab_id: "user_1", params: { script: "return 1" } },
    ac.signal,
  );
  assert.equal(snapUser.ok, true);
  assert.equal(snapUser.tab_id, "user_1");
  assert.equal(seenSpaceIds.at(-1), "ps_a");

  // close --owned releases user_1 (created_by: "user") without closing it,
  // closes agent_1 (created_by: "agent"), and leaves human-paused agent_2 untouched.
  await service.handleRpc(
    { method: "tab new", space_id: "ps_a", params: { url: "https://example.com/1" } },
    ac.signal,
  );
  await service.handleRpc(
    { method: "tab new", space_id: "ps_a", params: { url: "https://example.com/login" } },
    ac.signal,
  );
  const handoffRes = await service.handleRpc(
    { method: "tab handoff", space_id: "ps_a", tab_id: "agent_2", params: { reason: "请完成登录" } },
    ac.signal,
  );
  assert.equal(handoffRes.ok, true);

  const closeOwned = await service.handleRpc(
    { method: "tab close", space_id: "ps_a", params: { owned: true } },
    ac.signal,
  );
  assert.equal(closeOwned.ok, true);
  assert.deepEqual(closeOwned.data, { closed_tab_ids: ["agent_1"], released_tab_ids: ["user_1"] });
  assert.deepEqual(closed, ["agent_1"]);
  assert.equal(tabState.has("user_1"), true);
  assert.equal(tabState.get("user_1")!.owner, "none");
  assert.equal(tabState.get("agent_2")!.owner, "human");

  // Re-operating released user_1 fails with TAB_NOT_CLAIMED until explicitly claimed again.
  const snapAfterRelease = await service.handleRpc(
    { method: "script run", space_id: "ps_a", tab_id: "user_1", params: { script: "return 1" } },
    ac.signal,
  );
  assert.equal(snapAfterRelease.ok, false);
  if (!snapAfterRelease.ok) assert.equal(snapAfterRelease.error.code, "TAB_NOT_CLAIMED");

  // tab_list keeps handed-off tab visible with control_state="human" and created_by="agent".
  const listAfterHandoff = await service.handleRpc(
    { method: "tab list", space_id: "ps_a", params: {} },
    ac.signal,
  );
  assert.equal(listAfterHandoff.ok, true);
  const handed = (listAfterHandoff.data as { tabs: Array<{ tab_id: string; owned: boolean; created_by: string; control_state: string; handoff_reason?: string }> }).tabs.find((t) => t.tab_id === "agent_2");
  assert.deepEqual(handed, {
    tab_id: "agent_2",
    owned: true,
    created_by: "agent",
    control_state: "human",
    handoff_reason: "请完成登录",
  });

  // After a release, `open` makes a fresh tab instead of taking the released one.
  const open3 = await service.handleRpc(
    { method: "tab new", space_id: "ps_a", params: { url: "https://example.com/3" } },
    ac.signal,
  );
  assert.equal(open3.ok, true);
  assert.equal(open3.tab_id, "agent_3");
  const releaseRes = await service.handleRpc(
    { method: "tab release", space_id: "ps_a", params: { all: true } },
    ac.signal,
  );
  assert.equal(releaseRes.ok, true);
  assert.equal(tabState.get("agent_3")!.owner, "none");

  const snapReleasedAgent = await service.handleRpc(
    { method: "script run", space_id: "ps_a", tab_id: "agent_3", params: { script: "return 1" } },
    ac.signal,
  );
  assert.equal(snapReleasedAgent.ok, false);
  if (!snapReleasedAgent.ok) assert.equal(snapReleasedAgent.error.code, "TAB_NOT_CLAIMED");

  const openAfterRelease = await service.handleRpc(
    { method: "tab new", space_id: "ps_a", params: { url: "https://example.com/4" } },
    ac.signal,
  );
  assert.equal(openAfterRelease.ok, true);
  assert.equal(openAfterRelease.tab_id, "agent_4");
  assert.equal(tabState.get("agent_3")!.owner, "none");
  assert.equal(tabState.get("agent_3")!.url, "https://example.com/3");
  assert.ok(released.includes("ps_a:user_1"));
});

test("BrowserSockService preserves proxy_active on tab new, tab claim, inline script run, and spilled long script run", async (t) => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "dokod-proxy-active-")));
  t.after(() => rm(home, { recursive: true, force: true }));

  let scriptMode: "inline-true" | "inline-false" | "spilled-summary" | "spilled-preview" = "inline-true";
  const base = createFakeBackend();
  const backend: BrowserBackend = {
    ...base,
    async openTab(input) {
      const opened = await base.openTab(input);
      return { ...opened, proxy_active: Boolean(input.proxy) };
    },
    async claimTab(_spaceId, tabId) {
      return { tab_id: tabId, url: "https://app.example.com", title: "App", epoch: 2, proxy_active: true };
    },
    async runScript(tabId) {
      if (scriptMode === "inline-true") {
        return {
          page: { tab_id: tabId, url: "https://app.example.com", title: "App", proxy_active: true, result: "ok" },
          screenshots: [],
          downloads: [],
        };
      }
      if (scriptMode === "inline-false") {
        return {
          page: { tab_id: tabId, url: "https://public.example.org", title: "Public", proxy_active: false, result: "ok" },
          screenshots: [],
          downloads: [],
        };
      }
      if (scriptMode === "spilled-summary") {
        return {
          page: {
            tab_id: tabId,
            url: "https://app.example.com/report",
            title: "Report",
            proxy_active: true,
            result: "x".repeat(20_000),
          },
          screenshots: [],
          downloads: [],
        };
      }
      // Forces boundOutput's summary over 6 KiB so it falls back to `preview` without `summary`.
      const wideResult = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`k${i}`, "v".repeat(350)]));
      return {
        page: {
          tab_id: tabId,
          url: "https://public.example.org/huge",
          title: "Huge",
          proxy_active: false,
          result: wideResult,
          snapshot: "s".repeat(20_000),
        },
        screenshots: [],
        downloads: [],
      };
    },
  };

  const service = new BrowserSockService({ backend, homeDir: home });
  const rpc = (method: string, params: Record<string, unknown> = {}, tab_id?: string) =>
    service.handleRpc({ method, space_id: "ps_1", tab_id, params }, new AbortController().signal);

  const openedDirect = await rpc("tab new", { url: "https://public.example.org" });
  assert.equal(openedDirect.ok, true);
  assert.equal((openedDirect.data as { proxy_active?: boolean }).proxy_active, false);

  const openedProxied = await rpc("tab new", { url: "https://app.example.com", proxy_id: "p1" });
  assert.equal(openedProxied.ok, true);
  assert.equal((openedProxied.data as { proxy_active?: boolean }).proxy_active, true);
  const tabId = openedProxied.tab_id!;

  const claimed = await rpc("tab claim", {}, tabId);
  assert.equal(claimed.ok, true);
  assert.equal((claimed.data as { proxy_active?: boolean }).proxy_active, true);

  scriptMode = "inline-true";
  const inlineTrue = await rpc("script run", { script: "return 1" }, tabId);
  assert.equal(inlineTrue.ok, true);
  assert.equal((inlineTrue.data as { proxy_active?: boolean }).proxy_active, true);

  scriptMode = "inline-false";
  const inlineFalse = await rpc("script run", { script: "return 1" }, tabId);
  assert.equal(inlineFalse.ok, true);
  assert.equal((inlineFalse.data as { proxy_active?: boolean }).proxy_active, false);

  scriptMode = "spilled-summary";
  const spilledSummary = await rpc("script run", { script: "return 1" }, tabId);
  assert.equal(spilledSummary.ok, true);
  const summaryData = spilledSummary.data as { output_file?: string; proxy_active?: boolean; summary?: { proxy_active?: boolean; url?: string } };
  assert.ok(summaryData.output_file, "expected long output to spill to output_file");
  assert.equal(summaryData.summary?.proxy_active, true);
  assert.equal(summaryData.proxy_active, true);

  scriptMode = "spilled-preview";
  const spilledPreview = await rpc("script run", { script: "return 1" }, tabId);
  assert.equal(spilledPreview.ok, true);
  const previewData = spilledPreview.data as { output_file?: string; summary?: unknown; preview?: string; proxy_active?: boolean };
  assert.ok(previewData.output_file, "expected oversized summary output to spill to output_file");
  assert.equal(previewData.summary, undefined);
  assert.ok(previewData.preview);
  assert.equal(previewData.proxy_active, false);
});

test("BrowserSockService hoists top-level url on spilled script run for >400 B URLs and >6 KiB preview-only summaries", async (t) => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "dokod-spilled-url-")));
  t.after(() => rm(home, { recursive: true, force: true }));

  const longUrl = `https://www.pypi.org/search/?q=ruff&filter=${"a".repeat(450)}`;
  assert.ok(Buffer.byteLength(longUrl) > 400);
  const previewUrl = "https://www.pypi.org/project/ruff/#history";

  let scriptMode: "long-url-summary" | "oversized-summary-preview" | "empty-url-spilled" = "long-url-summary";
  const base = createFakeBackend();
  const backend: BrowserBackend = {
    ...base,
    async runScript(tabId) {
      if (scriptMode === "long-url-summary") {
        return {
          page: {
            tab_id: tabId,
            url: longUrl,
            title: "PyPI Search",
            proxy_active: false,
            result: "x".repeat(20_000),
          },
          screenshots: [],
          downloads: [],
        };
      }
      if (scriptMode === "oversized-summary-preview") {
        const wideResult = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`k${i}`, "v".repeat(350)]));
        return {
          page: {
            tab_id: tabId,
            url: previewUrl,
            title: "Ruff",
            proxy_active: false,
            result: wideResult,
            snapshot: "s".repeat(20_000),
          },
          screenshots: [],
          downloads: [],
        };
      }
      return {
        page: {
          tab_id: tabId,
          url: "",
          title: "Blank",
          proxy_active: false,
          result: "x".repeat(20_000),
        },
        screenshots: [],
        downloads: [],
      };
    },
  };

  const service = new BrowserSockService({ backend, homeDir: home });
  const rpc = (method: string, params: Record<string, unknown> = {}, tab_id?: string) =>
    service.handleRpc({ method, space_id: "ps_1", tab_id, params }, new AbortController().signal);

  const opened = await rpc("tab new", { url: "https://www.pypi.org/" });
  assert.equal(opened.ok, true);
  const tabId = opened.tab_id!;

  await t.test("URL > 400 B degrades summary.url to descriptor object but preserves full top-level url", async () => {
    scriptMode = "long-url-summary";
    const longUrlRes = await rpc("script run", { script: "return 1" }, tabId);
    assert.equal(longUrlRes.ok, true);
    const longUrlData = longUrlRes.data as {
      spilled?: boolean;
      output_file?: string;
      url?: string;
      proxy_active?: boolean;
      summary?: { url?: unknown };
    };
    assert.equal(longUrlData.spilled, true);
    assert.ok(longUrlData.output_file);
    assert.equal(typeof longUrlData.summary?.url, "object");
    assert.equal((longUrlData.summary?.url as { _type?: string })._type, "string");
    assert.equal(longUrlData.url, longUrl);
    assert.equal(longUrlData.proxy_active, false);
    assert.equal(JSON.parse(await readFile(longUrlData.output_file!, "utf8")).url, longUrl);
  });

  await t.test("summary > 6 KiB falls back to preview-only envelope but preserves full top-level url", async () => {
    scriptMode = "oversized-summary-preview";
    const previewRes = await rpc("script run", { script: "return 1" }, tabId);
    assert.equal(previewRes.ok, true);
    const previewData = previewRes.data as {
      spilled?: boolean;
      output_file?: string;
      url?: string;
      proxy_active?: boolean;
      summary?: unknown;
      preview?: string;
    };
    assert.equal(previewData.spilled, true);
    assert.ok(previewData.output_file);
    assert.equal(previewData.summary, undefined);
    assert.ok(previewData.preview);
    assert.equal(previewData.url, previewUrl);
    assert.equal(previewData.proxy_active, false);
    assert.equal(JSON.parse(await readFile(previewData.output_file!, "utf8")).url, previewUrl);
  });

  await t.test("empty landed URL omits top-level url on spilled envelope", async () => {
    scriptMode = "empty-url-spilled";
    const emptyUrlRes = await rpc("script run", { script: "return 1" }, tabId);
    assert.equal(emptyUrlRes.ok, true);
    const emptyUrlData = emptyUrlRes.data as Record<string, unknown>;
    assert.equal(emptyUrlData.spilled, true);
    assert.equal("url" in emptyUrlData, false);
  });
});
