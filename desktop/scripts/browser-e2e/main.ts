// Runs the real desktop browser host in Electron against local pages: browser.sock
// requests on one side, the user's buttons on the other.
import { app, BrowserWindow } from "electron";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { inspect } from "node:util";

import type { AgentPointerEvent } from "../../src/browser/overlay/agent-overlay-state.ts";
import { configureBrowserProcess, DesktopBrowserHost } from "../../src/browser/host.ts";
import type { UserDownload } from "../../src/browser/download/user-downloads.ts";
import { ProxyEndedError, type ProxyConnection } from "../../src/browser/proxy/connection.ts";
import { createHostSockAdapter } from "../../src/browser/command/host-sock-adapter.ts";
import { BrowserSockService } from "../../src/browser/command/sock-rpc.ts";
import { pages } from "./pages.ts";
import { proxies } from "./proxies.ts";
import { scenarios } from "./scenarios.ts";

type Data = Record<string, any>;

const home = process.env["E2E_HOME"]!;
app.setPath("userData", join(home, "profile"));
app.setPath("downloads", join(home, "Downloads"));
app.dock?.hide();
app.userAgentFallback = app.userAgentFallback.replace(" Chrome/", " dokod/0.0.1 Chrome/");
configureBrowserProcess();
// Names for the proxy checks, which stand for sites that are live.
app.commandLine.appendSwitch("host-resolver-rules", "MAP *.live.test 127.0.0.1");
app.on("window-all-closed", () => {});

const results: string[] = [];
let failed = 0;
// Each of the SHARDS processes runs every SHARDS-th test, starting with its own number.
const [shard, shards] = [Number(process.env["SHARD"] ?? 0), Number(process.env["SHARDS"] ?? 1)];
let seen = 0;
async function test(name: string, run: () => Promise<void>): Promise<void> {
  const only = process.env["ONLY"];
  if (only && !new RegExp(only).test(name)) return;
  if (seen++ % shards !== shard) return;
  const started = Date.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      run(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("The test did not finish in 60 s.")), 60_000); }),
    ]);
    results.push(`PASS ${name} (${Date.now() - started} ms)`);
  } catch (error) {
    failed += 1;
    results.push(`FAIL ${name}\n${inspect(error)}`);
  } finally {
    clearTimeout(timer);
  }
  console.log(results.at(-1));
}

async function main(server: Server): Promise<void> {
  const url = `http://localhost:${(server.address() as AddressInfo).port}`;
  const window = new BrowserWindow({ show: false, width: 1400, height: 900 });
  const pointers: (AgentPointerEvent & { shownAt: number })[] = [];
  const finishedUnseen: UserDownload[] = [];
  const published = new Map<string, ProxyConnection>();
  const host = new DesktopBrowserHost({
    proxies: {
      connect: async (proxyId) => {
        const found = published.get(proxyId);
        if (!found) throw new ProxyEndedError();
        return found;
      },
      computerId: async () => "this-mac",
      resolveProxy: async () => "DIRECT",
      systemProxy: { read: async () => ({ kind: "direct" }), watch: () => () => {} },
    },
    getMainWindow: () => window, getPanelKeyHandler: () => null, onPointerEvent: (event) => pointers.push({ ...event, shownAt: Date.now() }),
    onUserDownloadFinishedUnseen: (download) => finishedUnseen.push(download),
  });
  const service = new BrowserSockService({ backend: createHostSockAdapter(() => host, () => false), homeDir: home });

  const raw = (space: string, method: string, params: Data = {}, page?: string, timeout?: number, signal = new AbortController().signal) =>
    service.handleRpc({ method, space_id: space, params, ...(page ? { tab_id: page } : {}), ...(timeout ? { timeout_ms: timeout } : {}) }, signal);
  /** A session, whose page commands act on the tab it opened last unless they name one. */
  const session = (space: string) => ({
    last: undefined as string | undefined,
    tabOf(method: string, page?: string): string | undefined {
      return page ?? (["page record", "script run"].includes(method) ? this.last : undefined);
    },
    async call(method: string, params: Data = {}, page?: string, timeout?: number): Promise<Data> {
      const reply = await raw(space, method, params, this.tabOf(method, page), timeout);
      assert.ok(reply.ok, `${method} ${JSON.stringify(params).slice(0, 200)}: ${JSON.stringify(reply)}`);
      if (method === "tab new") this.last = reply.tab_id;
      return reply.data as Data;
    },
    async fails(method: string, params: Data = {}, page?: string, timeout?: number): Promise<Data> {
      const reply = await raw(space, method, params, this.tabOf(method, page), timeout);
      assert.equal(reply.ok, false, `${method} was expected to fail: ${JSON.stringify(reply)}`);
      return (reply as unknown as { error: Data }).error;
    },
    async open(path: string, params: Data = {}): Promise<string> {
      return (await this.call("tab new", { url: url + path, ...params })).tab_id;
    },
    script(script: string, page?: string, params: Data = {}): Promise<Data> {
      return this.call("script run", { script, timeout_ms: 20_000, ...params }, page);
    },
  });
  // Each check starts without the tabs of the one before it.
  const closeTabs = async () => {
    for (const { tabId } of host.snapshot().tabs) await host.closeTab(tabId);
  };
  await scenarios({ test: (name, run) => test(name, run).then(closeTabs), raw, host, url, home });
  await pages({ test: (name, run) => test(name, run).then(closeTabs), session, raw, window, host, pointers, finishedUnseen, url, home });
  await proxies({ test: (name, run) => test(name, run).then(closeTabs), session, host, published, home });
  await host.shutdown();
}

app.whenReady().then(async () => {
  let cut: ServerResponse | undefined;
  let half: ServerResponse | undefined;
  let broken = false;
  const server = createServer((request, response) => {
    const html = (title: string, body: string) => {
      response.setHeader("Content-Type", "text/html");
      response.end(`<!doctype html><title>${title}</title><h1>${title}</h1>${body}`);
    };
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    switch (path) {
      case "/favicon.ico": return void response.writeHead(404).end();
      case "/api": response.setHeader("Content-Type", "application/json"); return void response.end('{"total":3}');
      case "/never": return;
      case "/empty": return void response.writeHead(204).end();
      // The page arrives, and then the connection breaks.
      case "/cut":
        response.writeHead(200, { "Content-Type": "text/html", "Content-Length": "100000" });
        response.write(`<!doctype html><title>Cut</title><h1>Cut</h1>${"<p>text</p>".repeat(500)}<script>void fetch("/cut/seen")</script>`);
        return void (cut = response);
      // The page asks for this once it is there, however long that takes. Cut earlier, it would not load at all.
      case "/cut/seen":
        cut?.destroy();
        return void response.end();
      case "/echo": {
        let body = "";
        request.on("data", (chunk) => { body += chunk; });
        return void request.on("end", () => html("Echo", `<pre>${request.method} ${request.headers["content-type"]?.split(";")[0]} ${body} ${request.headers.referer}</pre>`));
      }
      // Signs in through a popup, which reports back and closes itself.
      case "/signin": return html("Sign in", `<button id=go onclick="window.open('/provider', 'login', 'width=400,height=500')">Sign in</button>
        <button id=slow onclick="const popup = window.open('', 'later', 'width=400,height=500'); setTimeout(() => { popup.location = '/provider'; }, 300)">Sign in later</button>
        <script>addEventListener("message", ({ data }) => { document.title = data; })</script>`);
      case "/provider": return html("Provider", `<button id=allow onclick="opener.postMessage('Signed in', '*'); window.close()">Allow</button><p id=agent>${request.headers["user-agent"]}</p>`);
      case "/stuck": return html("Stuck", "<img src=/never>");
      case "/missing": return void response.writeHead(404, { "Content-Type": "text/plain" }).end("missing");
      // Half of the file arrives. The rest waits for one of the addresses after it. Chromium tries a
      // broken download again by itself, so it stays broken until the repair.
      case "/latest": return void response.writeHead(302, { Location: "/app.dmg" }).end();
      case "/app.dmg":
        if (broken) return void response.destroy();
        response.writeHead(200, { "Content-Type": "application/x-apple-diskimage", "Content-Length": "2000000" });
        response.write(Buffer.alloc(1_000_000));
        return void (half = response);
      case "/app.dmg/finish":
        half?.end(Buffer.alloc(1_000_000));
        return void response.end();
      case "/app.dmg/repair":
        broken = false;
        return void response.end();
      case "/app.dmg/break":
        broken = true;
        half?.destroy();
        return void response.end();
      case "/report.csv":
        response.setHeader("Content-Disposition", 'attachment; filename="report.csv"');
        // The age of a download counts from when it was saved, not from this date.
        response.setHeader("Last-Modified", "Wed, 01 Jan 2020 00:00:00 GMT");
        return void response.end("a,b\n1,2\n");
      case "/cookie":
        response.setHeader("Set-Cookie", "sid=secret; HttpOnly; Path=/");
        return html("Cookie", "");
      case "/form": return html("Form", `
        <label>Name <input id=name></label><input type=password aria-label=Secret value=hunter2>
        <button id=count onclick="this.textContent=+this.textContent+1">0</button>
        <button id=ask onclick="this.textContent=confirm('Sure?')">Ask</button>
        <div id=hover onmouseenter="this.textContent='hovered'">Hover me</div>
        <input type=file id=file onchange="this.nextElementSibling.textContent=this.files[0].name"><output id=picked></output>
        <div id=zone style="width:200px;height:60px;background:#eee" ondragover="event.preventDefault()"
          ondrop="event.preventDefault();this.textContent=event.dataTransfer.files[0]?.name??event.dataTransfer.getData('text/plain')">Zone</div>
        <a id=download href=/report.csv>Report</a><a id=popup href=/item1 target=_blank>Popup</a>
        <button id=broken onclick="console.error('broken '+Date.now());fetch('/missing')">Broken</button>
        <button id=alerting onclick="window.open('/alert')">Alerting</button>
        <ul>${"<li>One of the many rows</li>".repeat(60)}</ul><div style="height:3000px"></div>`);
      case "/rule": return html("Rule", `<input type=password id=secret><a id=popup href=/item1 target=_blank>Popup</a><a id=file href=/report.csv>File</a>
        <button id=count onclick="this.textContent=+this.textContent+1">0</button>`);
      case "/alert": return html("Alert", "<script>alert('On load')</script><p id=after>After</p>");
      // The frame is of another site, so Chromium gives it a process of its own.
      case "/frames": return html("Frames", `<iframe src="http://127.0.0.1:${request.socket.localPort}/item1"></iframe>`);
      // One color, and a bar that moves.
      case "/color": return html("Color", `<style>body { background: ${new URL(request.url!, "http://localhost").searchParams.get("is")} }
        #bar { position: fixed; bottom: 0; width: 80px; height: 40px; background: gray; animation: move 1s linear infinite }
        @keyframes move { to { transform: translateX(600px) } }</style><div id=bar></div>`);
      case "/covered": return html("Covered", `<button id=under>Under</button><button id=off disabled>Off</button>
        <div id=cover style="position:fixed;inset:0"></div>`);
      case "/list": return html("List", [1, 2, 3].map((n) => `<a class=item href=/item${n}>${n}</a> `).join(""));
      default: return html(path.slice(1) || "home", '<button id=count onclick="this.textContent=+this.textContent+1">0</button>');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  await mkdir(join(home, "files"), { recursive: true });
  await writeFile(join(home, "files", "note.txt"), "hello");
  await mkdir(join(home, "Downloads"));
  try {
    await main(server);
  } catch (error) {
    failed += 1;
    console.error(error);
  }
  console.log(failed ? `${failed} failed` : `All ${results.length} browser checks passed`);
  app.exit(failed ? 1 : 0);
});
