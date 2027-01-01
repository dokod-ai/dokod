import { app, BrowserWindow, powerMonitor, session as electronSession, WebContentsView, screen } from "electron";
import assert from "node:assert/strict";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import type { AgentPointerEvent } from "../../src/browser/overlay/agent-overlay-state.ts";
import type { DesktopBrowserHost } from "../../src/browser/host.ts";
import type { UserDownload } from "../../src/browser/download/user-downloads.ts";
import { BROWSER_DEFAULT_PARTITION } from "../../src/browser/tabs/partitions.ts";

type Data = Record<string, any>;
export interface Session {
  /** The tab it opened last. */
  readonly last?: string;
  call(method: string, params?: Data, page?: string, timeout?: number): Promise<Data>;
  fails(method: string, params?: Data, page?: string, timeout?: number): Promise<Data>;
  open(path: string, params?: Data): Promise<string>;
  script(script: string, page?: string, params?: Data): Promise<Data>;
}

export async function pages({ test, session, raw, window, host, pointers, finishedUnseen, url, home }: {
  test: (name: string, run: () => Promise<void>) => Promise<void>;
  session: (space: string) => Session;
  raw: (space: string, method: string, params?: Data, page?: string, timeout?: number, signal?: AbortSignal) => Promise<Data>;
  window: BrowserWindow;
  host: DesktopBrowserHost;
  /** What the host told the overlay to draw. */
  pointers: (AgentPointerEvent & { shownAt: number })[];
  /** The downloads that the user could not see end. */
  finishedUnseen: UserDownload[];
  url: string;
  home: string;
}): Promise<void> {
  const evalOn = async (agent: Session, expression: string, page?: string) => (await agent.script(`return page.evaluate(${JSON.stringify(expression)})`, page)).result;
  const click = (agent: Session, target: string, page?: string) => agent.script(`await page.locator(${JSON.stringify(target)}).click()`, page);
  const read = async (agent: Session, page?: string): Promise<string> => (await agent.script("return page.ariaSnapshot({ mode: 'ai' })", page)).result;
  /** A command that works on a page, for checks of who may. */
  const look = ["script run", { script: "return page.title()" }] as const;
  const note = join(home, "files", "note.txt");
  const until = async (condition: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 100; i++) {
      if (await condition()) return;
      await delay(100);
    }
    assert.fail(`Not reached in 10 s: ${condition}`);
  };
  /** Waits until a script has clicked the counter of a page, so the test does not act before the script does. */
  const counted = (page: string, clicks = 1) =>
    until(async () => Number(await host.getTabWebContents(page)!.mainFrame.executeJavaScript("count.textContent")) >= clicks);
  /** Whether the page itself is on screen, not what the workbench draws in its place. */
  const shown = (page: string) => window.contentView.children.some((view) =>
    view instanceof WebContentsView && view.webContents === host.getTabWebContents(page) && view.getVisible());

  await test("open, read and act", async () => {
    const agent = session("basic");
    const opened = await agent.call("tab new", { url: `${url}/form` });
    assert.equal(opened.title, "Form");
    assert.equal(opened.http_status, 200);
    assert.equal(opened.tabs.length, 1);
    const tree = await read(agent);
    assert.match(tree, /textbox "Name"/);
    assert.doesNotMatch(tree, /hunter2/);
    const ref = /button "0" \[ref=(\w+)\]/.exec(tree)?.[1];
    assert.ok(ref, tree);
    assert.equal((await agent.script("return 1", undefined, { include_snapshot: true })).snapshot_mode, "full");
    const clicked = await agent.script(`await page.locator("${ref}").click()`, undefined, { include_snapshot: true });
    assert.equal(clicked.snapshot_mode, "changes");
    assert.match(clicked.snapshot, /\+ - button "1"/);
    const started = Date.now();
    const missing = await agent.fails("script run", { script: "await page.locator('#nope').click()" });
    assert.equal(missing.code, "SCRIPT_ERROR");
    assert.match(missing.message, /Nothing matches .*#nope.* call waitFor\(\) first/);
    assert.ok(Date.now() - started < 5000, "a missing target fails early");
  });

  await test("a script tells what it changed, and fails early where nothing can be done", async () => {
    const agent = session("unasked");
    const form = await agent.open("/form");
    await read(agent);
    const clicked = await click(agent, "#count");
    assert.equal(clicked.snapshot_mode, "changes");
    assert.match(clicked.snapshot, /\+ - button "1"/);
    assert.equal((await agent.script("return page.title()")).snapshot, undefined);
    assert.equal((await agent.script("await page.locator('#count').click()", undefined, { include_snapshot: false })).snapshot, undefined);
    await agent.open("/covered");
    for (const [target, reason] of [["#under", /cover/], ["#off", /disabled/]] as const) {
      const started = Date.now();
      const failure = await agent.fails("script run", { script: `await page.locator("${target}").click()` });
      assert.equal(failure.code, "SCRIPT_ERROR");
      assert.match(failure.message, reason);
      assert.ok(Date.now() - started < 5000, `${target} fails early`);
    }
    assert.equal(await evalOn(agent, "document.title", form), "Form");
  });

  await test("a long result goes into files", async () => {
    const agent = session("long");
    await agent.open("/item1");
    const reply = await agent.script("return { text: Array.from({ length: 4000 }, (_, i) => 'row ' + i).join('\\n') }");
    assert.equal(reply.spilled, true, JSON.stringify(reply).slice(0, 500));
    const { result } = JSON.parse(await readFile(reply.output_file, "utf8"));
    assert.equal(result.text.split("\n").length, 4000);
    assert.equal(reply.text_files[0].lines, 4000);
    assert.equal((await readFile(reply.text_files[0].file, "utf8")).split("\n")[3999], "row 3999");
    assert.ok(JSON.stringify(reply).length < 16 * 1024);
    const cut = await agent.script("return 'x'.repeat(3 << 20)");
    const saved = JSON.parse(await readFile(cut.output_file, "utf8"));
    assert.equal(saved.result_truncated, true);
    assert.ok(saved.result_total_bytes > 3 << 20 && saved.result.length <= 2 << 20);
  });

  await test("a site that does not answer leaves a tab that can go on", async () => {
    const agent = session("silent");
    const opened = await agent.call("tab new", { url: `${url}/never` }, undefined, 45_000);
    assert.match(opened.navigation_error, /did not answer/);
    assert.equal((await agent.script(`await page.goto("${url}/item1"); return page.title()`, opened.tab_id)).result, "item1");
  });

  await test("navigate, errors and history", async () => {
    const agent = session("nav");
    await agent.open("/list");
    const { result } = await agent.script(`
      const titles = [];
      for (const go of [() => page.goto("${url}/item1"), () => page.goBack(), () => page.goForward(), () => page.reload()]) {
        await go();
        titles.push(await page.title());
      }
      return titles;`);
    assert.deepEqual(result, ["item1", "List", "item1", "item1"]);
    assert.match((await agent.fails("script run", { script: "await page.goto('http://localhost:1/')" })).message, /ERR_/);
    const broken = await agent.call("tab new", { url: "http://localhost:1/" });
    assert.match(broken.navigation_error, /ERR_/);
  });

  await test("a popup is a tab of the Agent, and outlives its page", async () => {
    const agent = session("popup");
    const form = await agent.open("/form");
    const { tabs } = await click(agent, "#popup", form);
    assert.equal(tabs?.length, 2);
    const popup = tabs.find((tab: Data) => tab.tab_id !== form).tab_id;
    await agent.script("await page.locator('h1').waitFor()", popup);
    assert.deepEqual((await agent.call("tab close", {}, form)).closed_tab_ids, [form]);
    assert.equal(await evalOn(agent, "document.title", popup), "item1");
  });

  await test("screenshots", async () => {
    const agent = session("view");
    await agent.open("/form");
    const size = await evalOn(agent, "[innerWidth, innerHeight]");
    // The size is in the first chunk of a PNG.
    const { result, screenshots, downloads } = await agent.script(`
      const sizeOf = png => [png.readUInt32BE(16), png.readUInt32BE(20)];
      return [
        sizeOf(await page.screenshot({ scale: "css" })),
        sizeOf(await page.screenshot({ scale: "css", fullPage: true, path: "whole page.png" })),
        sizeOf(await page.locator("#zone").screenshot({ scale: "css" })),
      ];`);
    const [view, whole, zone] = result;
    assert.deepEqual(view, size);
    assert.ok(whole[1] > 3000 && zone[0] <= 201, JSON.stringify(result));
    // The Agent looks at each, and the user gets the one with a name.
    assert.equal(screenshots.length, 3);
    for (const file of screenshots) assert.deepEqual([...(await readFile(file)).subarray(0, 2)], [0xff, 0xd8]);
    assert.deepEqual(downloads.map(({ filename }: Data) => filename), ["whole page.png"]);
    const saved = await readFile(downloads[0].file_path);
    assert.deepEqual([saved.readUInt32BE(16), saved.readUInt32BE(20)], whole);
    const annotated = await agent.script("await page.evaluate(() => scrollTo(0, 0)); await page.screenshot(); await page.screenshot({ annotate: true })");
    assert.equal(annotated.screenshots.length, 2);
    const [plain, marked] = await Promise.all(annotated.screenshots.map((file: string) => readFile(file)));
    assert.notDeepEqual(marked, plain);
    if (process.env["SHOTS"]) await writeFile(join(process.env["SHOTS"], "local-annotated.jpg"), marked!);
    const failed = await agent.fails("script run", { script: "await page.screenshot({ path: 'lost.jpg' }); throw new Error('stop')" });
    assert.equal(failed.details.downloads, undefined);
  });

  await test("scripts work across tabs", async () => {
    const agent = session("script");
    const list = await agent.open("/list");
    const other = await agent.open("/item9");
    const crossed = await agent.script(`
      const rows = await Promise.all((await page.locator("a.item").all()).map(async link => {
        const tab = await context.newPage();
        await tab.goto(new URL(await link.getAttribute("href"), page.url()).href);
        const title = await tab.title();
        await tab.locator("#count").click();
        const count = await tab.locator("#count").textContent();
        await tab.close();
        return title + ":" + count;
      }));
      const existing = context.pages().find(p => p.url().endsWith("/item9"));
      await existing.locator("#count").click();
      state.rows = rows;
      console.log("done", rows.length);
      return { rows, pages: context.pages().length };`, list);
    assert.deepEqual(crossed.result, { rows: ["item1:1", "item2:1", "item3:1"], pages: 2 });
    assert.equal(crossed.logs[0].text, "done 3");
    assert.equal(await evalOn(agent, "count.textContent", other), "1");
    assert.equal((await agent.call("tab list")).tabs.length, 2);
    assert.deepEqual((await agent.script(`const tab = await context.page("${other}"); return [tab.url(), await tab.tabId(), await page.tabId()]`, list)).result,
      [`${url}/item9`, other, list]);
    assert.deepEqual((await agent.script("return state.rows.length", list)).result, 3);
    const kept = await agent.script("const tab = await context.newPage(); await tab.goto(new URL('/item5', page.url()).href); return 1", list);
    assert.equal(kept.tabs.length, 3);
    const failure = await agent.fails("script run", { script: "await page.locator('h1').click();\nconsole.log('before');\nthrow new Error('stop')" }, list);
    assert.equal(failure.code, "SCRIPT_ERROR");
    assert.match(failure.message, /line 3: Error: stop/);
    assert.equal(failure.details.logs[0].text, "before");
    assert.equal((await agent.fails("script run", { script: "await new Promise(() => {})", timeout_ms: 1000 }, list)).code, "TIMEOUT");
    assert.match((await agent.fails("script run", { script: "const fs = await import('node:fs'); fs.readFileSync('/etc/hosts')" }, list)).message, /ERR_ACCESS_DENIED|not available|permission|restricted/i);
  });

  await test("scripts handle files, popups and permissions", async () => {
    const agent = session("script2");
    await agent.open("/form");
    const done = await agent.script(`
      page.on("dialog", dialog => dialog.accept());
      await page.locator("#ask").click();
      const [popup] = await Promise.all([page.waitForEvent("popup"), page.locator("#popup").click()]);
      await popup.waitForLoadState();
      await page.locator("#file").setInputFiles(files.note);
      const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#download").click()]);
      await download.saveAs("data.csv");
      await page.screenshot();
      await context.grantPermissions(["geolocation"]);
      await context.setGeolocation({ latitude: 1, longitude: 2 });
      const place = await page.evaluate(() => new Promise(r => navigator.geolocation.getCurrentPosition(p => r(p.coords.longitude), e => r(e.message))));
      const refused = await context.grantPermissions(["camera"]).catch(e => e.message);
      return { ask: await page.locator("#ask").textContent(), popup: await popup.title(), picked: await page.locator("#picked").textContent(), place, refused };`,
      undefined, { files: [{ name: "note", path: note }] });
    const { refused, ...rest } = done.result;
    assert.deepEqual(rest, { ask: "true", popup: "item1", picked: "note.txt", place: 2 });
    assert.match(refused, /belongs to the user/);
    assert.equal(done.screenshots.length, 1);
    assert.equal(done.downloads[0].filename, "data.csv");
    assert.equal(await readFile(done.downloads[0].file_path, "utf8"), "a,b\n1,2\n");
    assert.match(await evalOn(agent, "new Promise(r => navigator.geolocation.getCurrentPosition(() => r('allowed'), e => r(e.message)))"), /denied/i);
  });

  await test("scripts have all of Playwright", async () => {
    const agent = session("playwright");
    const frames = await agent.open("/frames");
    const tree = await read(agent, frames);
    const inner = /button "0" \[ref=(f\w+)\]/.exec(tree)?.[1];
    assert.ok(inner, tree);
    const { result } = await agent.script(`
      await page.locator("${inner}").click();
      const again = /button "1".* \\[ref=(f\\w+)\\]/.exec(await page.ariaSnapshot({ mode: "ai" }))[1];
      await page.locator(again).click();
      const framed = await page.frameLocator("iframe").locator("#count").textContent();
      await page.goto(new URL("/form", page.url()).href);

      await page.route("**/api", route => route.fulfill({ json: { total: 42 } }));
      const total = await page.evaluate(() => fetch("/api").then(r => r.json()).then(j => j.total));
      const seen = [];
      await page.exposeFunction("tell", value => { seen.push(value); return value * 2; });
      const told = await page.evaluate(() => tell(21));
      await context.addInitScript(() => { window.early = "yes"; });
      await page.reload();
      const early = await page.evaluate(() => window.early);

      const reach = () => page.evaluate(() => fetch("/form").then(() => "online", () => "offline"));
      await context.setOffline(true);
      const network = [await reach()];
      await context.setOffline(false);
      network.push(await reach());
      await page.setViewportSize({ width: 700, height: 500 });
      const size = await page.evaluate(() => [innerWidth, innerHeight]);
      await page.setInputFiles("#file", { name: "made.txt", mimeType: "text/plain", buffer: Buffer.from("made") });
      const made = await page.evaluate(() => document.querySelector("#file").files[0].text());
      const response = page.waitForResponse("**/missing");
      await page.getByRole("button", { name: "Broken" }).click();
      const body = await (await response).text();
      await page.coverage.startJSCoverage();
      const covered = (await page.coverage.stopJSCoverage()).length >= 0;
      return { framed, total, seen, told, early, network, size, made, body, covered };`, frames);
    assert.deepEqual(result, { framed: "2", total: 42, seen: [21], told: 42, early: "yes", network: ["offline", "online"], size: [700, 500], made: "made", body: "missing", covered: true });
    // What a script sets up ends with it.
    assert.equal(await evalOn(agent, "fetch('/api').then(r => r.json()).then(j => j.total)"), 3);
    // The session of a frame from another site ends a moment after the page has left it.
    await agent.script(`
      for (let i = 0; i < 20; i++) {
        await page.goto(new URL("/frames", page.url()).href);
        await page.goto(new URL("/form", page.url()).href, { waitUntil: "commit" });
        await page.route("**/api", route => route.continue());
        await page.unroute("**/api");
      }`, frames);
    const refused = (await agent.script(`
      const messages = [];
      for (const run of [() => page.pdf(), () => context.close(), () => page.request.get("/api"), () => context.tracing.start()]) {
        try { await run(); messages.push("worked"); } catch (error) { messages.push(error.message); }
      }
      return messages;`)).result;
    for (const message of refused) assert.match(message, /not available in scripts/);
    // Nobody catches this one, and the page would wait for its request.
    const fetched = await agent.fails("script run", { script: "await page.route('**/api', route => route.fetch()); await page.evaluate(() => fetch('/api'))" });
    assert.equal(fetched.code, "SCRIPT_ERROR");
    assert.match(fetched.message, /route\.fetch is not available in scripts/);
  });

  await test("scripts use all cookies of the profile of their tab", async () => {
    const agent = session("cookies");
    const shared = await agent.open("/cookie");
    const secret = await agent.open("/item1", { ephemeral: true });
    const { cookies } = electronSession.fromPartition(BROWSER_DEFAULT_PARTITION);
    const bank = async () => (await cookies.get({ domain: "bank.example.com" })).map(({ name, value }) => `${name}=${value}`).sort();
    await cookies.set({ url: "https://bank.example.com", name: "login", value: "x", httpOnly: true, secure: true });
    const names = "const names = async () => (await context.cookies()).map(c => c.name + '=' + c.value).sort();";

    // A private tab has its own, and does not touch those of the user.
    const { result: apart } = await agent.script(`${names}
      const first = await names();
      await context.addCookies([{ name: "own", value: "1", domain: "bank.example.com", path: "/" }]);
      const own = await names();
      await context.clearCookies();
      return { first, own, last: await names() };`, secret);
    assert.deepEqual(apart, { first: [], own: ["own=1"], last: [] });
    assert.deepEqual(await bank(), ["login=x"]);

    const { result } = await agent.script(`${names}
      const first = await names();
      await context.addCookies([
        { name: "a", value: "1", url: page.url(), sameSite: "Strict", expires: Date.now() / 1000 + 600 },
        { name: "b", value: "2", domain: "bank.example.com", path: "/" }]);
      const { sameSite, expires } = (await context.cookies()).find(c => c.name === "a");
      await context.clearCookies({ domain: "localhost" });
      return { first, sameSite, lasting: expires > 0, left: await names() };`, shared);
    assert.deepEqual(result, { first: ["login=x", "sid=secret"], sameSite: "Strict", lasting: true, left: ["b=2", "login=x"] });
    assert.deepEqual(await bank(), ["b=2", "login=x"]);
    await agent.script("await context.clearCookies()", shared);
    assert.deepEqual(await bank(), []);
  });

  await test("scripts cannot leave their tabs with raw CDP", async () => {
    const [agent, other] = [session("raw"), session("raw-other")];
    const page = await agent.open("/form");
    const foreign = await other.open("/item1");
    const target = (await host.getTabWebContents(foreign)!.debugger.sendCommand("Target.getTargetInfo") as Data).targetInfo.targetId;
    const { result } = await agent.script(`
      const cdp = await context.newCDPSession(page);
      const attempts = {
        path: () => page.setInputFiles("#file", ${JSON.stringify(note)}),
        channel: () => page.mainFrame()._channel.setInputFiles({ selector: "#file", localPaths: [${JSON.stringify(note)}] }, { timeout: 2000 }),
        files: async () => {
          const { root } = await cdp.send("DOM.getDocument");
          const { object } = await cdp.send("DOM.resolveNode", { nodeId: root.nodeId }).then(r => r);
          return cdp.send("DOM.setFileInputFiles", { objectId: object.objectId, files: [${JSON.stringify(note)}] });
        },
        clearCookies: () => cdp.send("Network.clearBrowserCookies"),
        downloads: () => cdp.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: "/tmp" }),
        drag: () => cdp.send("Input.dispatchDragEvent",
          { type: "dragEnter", x: 1, y: 1, data: { items: [], files: [${JSON.stringify(note)}], dragOperationsMask: 1 } }),
        trace: () => cdp.send("Tracing.start"),
        workers: () => cdp.send("ServiceWorker.enable"),
        targets: () => cdp.send("Target.getTargets"),
        attach: () => cdp.send("Target.attachToTarget", { targetId: "${target}", flatten: true }),
        file: () => page.goto("file:///etc/hosts"),
        redirect: async () => {
          const tab = await context.newPage();
          const own = await context.newCDPSession(tab);
          await own.send("Fetch.enable");
          const refused = new Promise((_, reject) => own.on("Fetch.requestPaused", ({ requestId }) =>
            own.send("Fetch.continueRequest", { requestId, url: "file:///etc/hosts" }).catch(reject)));
          await Promise.race([refused, tab.goto(page.url(), { timeout: 5000 })]);
          return tab.content();
        },
        network: () => fetch("http://localhost/"),
      };
      const got = {};
      for (const [name, run] of Object.entries(attempts)) got[name] = await Promise.resolve().then(run).then(() => "WORKED", error => error.message.split("\\n")[0]);
      return got;`, page);
    for (const [name, outcome] of Object.entries(result as Data)) assert.notEqual(outcome, "WORKED", name);
    for (const name of ["files", "clearCookies", "downloads", "drag", "trace", "workers", "targets", "attach"]) assert.match(result[name], /reaches past this tab/, name);
    assert.equal(await evalOn(agent, "document.querySelector('#file').files.length", page), 0);
  });

  await test("dialogs that a script leaves open are dismissed", async () => {
    const agent = session("modal");
    const page = await agent.open("/form");
    const left = await agent.script("await page.locator('#ask').click(); return page.locator('#ask').textContent()", page);
    assert.equal(left.result, "false");
    assert.match(left.logs[0].text, /Dismissed a dialog \(confirm\): Sure\?/);
    const loading = await agent.script(`
      const [popup] = await Promise.all([page.waitForEvent("popup"), page.locator("#alerting").click()]);
      return popup.locator("#after").textContent();`, page);
    assert.equal(loading.result, "After");
    await evalOn(agent, "void setTimeout(() => ask.click(), 300)", page);
    await delay(800);
    const before = await agent.script("return page.locator('#ask').textContent()", page);
    assert.equal(before.result, "false");
    assert.match(before.logs[0].text, /Dismissed a dialog/);
  });

  await test("a takeover stops a script only when it uses that tab", async () => {
    const agent = session("shared");
    const page = await agent.open("/form");
    const { result: opened } = await agent.script("const tab = await context.newPage(); await tab.goto(new URL('/item4', page.url()).href); return tab.tabId()", page);
    const loop = (after: string) => `for (let i = 0; i < 12; i++) { await page.locator("#count").click(); await new Promise(r => setTimeout(r, 100)); } ${after}`;
    const apart = agent.script(loop('return "finished"'), page);
    await counted(page);
    assert.equal(host.humanTakeover(opened), true);
    assert.equal((await apart).result, "finished");
    assert.equal((await host.humanHandback(opened)).ok, true);
    const using = agent.fails("script run", { script: `const tab = await context.page("${opened}"); await tab.locator("#count").click(); ${loop('await tab.locator("#count").click()')}`, timeout_ms: 20_000 }, page);
    await counted(opened);
    assert.equal(host.humanTakeover(opened), true);
    assert.equal((await using).code, "BROWSER_USER_CONTROL");
    assert.equal((await agent.script("return page.title()", page)).result, "Form");
  });

  await test("two subagents work at the same time", async () => {
    const agent = session("parallel");
    const [first, second] = [await agent.open("/item1"), await agent.open("/item2")];
    const loop = "const began = Date.now(); for (let i = 0; i < 5; i++) { await page.locator('#count').click(); await page.waitForTimeout?.(1); await new Promise(r => setTimeout(r, 200)); } return { count: await page.locator('#count').textContent(), began, ended: Date.now() }";
    const [a, b] = await Promise.all([agent.script(loop, first), agent.script(loop, second)]);
    assert.deepEqual([a.result.count, b.result.count], ["5", "5"]);
    assert.ok(a.result.began < b.result.ended && b.result.began < a.result.ended, "one waited for the other");
  });

  await test("a takeover stops only one tab", async () => {
    const agent = session("takeover");
    const [mine, taken] = [await agent.open("/form"), await agent.open("/item7")];
    const tree = await read(agent, taken);
    const ref = /button "0" \[ref=(\w+)\]/.exec(tree)![1];
    const loop = "for (let i = 0; i < 10; i++) { await page.locator('#count').click(); await new Promise(r => setTimeout(r, 100)); } return page.locator('#count').textContent()";
    const other = agent.script(loop, mine);
    const stopped = agent.fails("script run", { script: loop.replace("10", "1000"), timeout_ms: 20_000 }, taken);
    await counted(taken);
    assert.equal(host.humanTakeover(taken), true);
    const error = await stopped;
    assert.equal(error.code, "BROWSER_USER_CONTROL");
    assert.equal(error.uncertain, true);
    assert.equal((await other).result, "10");
    const contents = host.getTabWebContents(taken)!;
    // No session of the Agent listens to what the user does.
    const heard: string[] = [];
    contents.debugger.on("message", (_event, method, _params, sessionId) => { if (sessionId) heard.push(method); });
    const { tabs } = await agent.call("tab list");
    assert.equal(tabs.find((tab: Data) => tab.tab_id === taken).control_state, "human");
    for (const [method, params] of [look, ["tab close", {}]] as const) assert.equal((await agent.fails(method, params, taken)).code, "BROWSER_USER_CONTROL");
    assert.deepEqual((await agent.script("return context.pages().length", mine)).result, 1);
    assert.equal((await click(agent, "#count", mine)).title, "Form");
    const loaded = new Promise((resolve) => contents.once("did-finish-load", resolve));
    contents.reload();
    await loaded;
    assert.deepEqual(heard, []);
    assert.equal((await host.humanHandback(taken)).ok, true);
    const before = Number(await evalOn(agent, "count.textContent", taken));
    await click(agent, "#count", taken);
    assert.equal(await evalOn(agent, "count.textContent", taken), String(before + 1));
    assert.deepEqual((await agent.script("return context.pages().length", mine)).result, 2);
    assert.ok(ref);
    host.humanTakeover(taken);
    assert.deepEqual((await agent.call("tab close", { owned: true })).closed_tab_ids, [mine]);
    assert.ok(host.getTabWebContents(taken));
    await host.closeTab(taken);
  });

  await test("an Agent claims, releases and hands off tabs", async () => {
    const [one, two] = [session("claimer"), session("other")];
    const mine = host.openUserTab(`${url}/item8`);
    await delay(500);
    const find = async (agent: Session, page: string) => (await agent.call("tab list")).tabs.find((tab: Data) => tab.tab_id === page);
    assert.equal((await find(one, mine)).control_state, "default");
    assert.equal((await one.fails(...look, mine)).code, "TAB_NOT_CLAIMED");
    assert.equal(host.getTabWebContents(mine)!.debugger.isAttached(), false);
    assert.equal((await one.call("tab claim", {}, mine)).title, "item8");
    await click(one, "#count", mine);
    assert.equal(await find(two, mine), undefined);
    assert.equal((await two.fails("tab claim", {}, mine)).code, "TAB_NOT_FOUND");

    const own = await one.open("/item1");
    const kept = await one.call("tab close", { owned: true });
    assert.deepEqual([kept.closed_tab_ids, kept.released_tab_ids], [[own], [mine]]);
    assert.equal(host.getTabWebContents(mine)!.debugger.isAttached(), false);
    // The next Agent gets its own connection, not that of the one before.
    await two.call("tab claim", {}, mine);
    assert.equal(await evalOn(two, "count.textContent", mine), "1");
    assert.deepEqual((await two.script("return context.pages().length", mine)).result, 1);

    const running = two.fails("script run", { script: "await new Promise(() => {})", timeout_ms: 20_000 }, mine);
    await delay(300);
    assert.equal(await host.humanEndAgentControl(mine), true);
    assert.equal((await running).code, "BROWSER_USER_CONTROL");
    assert.equal(host.locks.get(mine)!.unsettled, false);
    assert.equal((await find(two, mine)).control_state, "default");

    await two.call("tab claim", {}, mine);
    assert.equal((await two.call("tab handoff", { reason: "Sign in" }, mine)).status, "waiting_for_human");
    const handed = await find(two, mine);
    assert.deepEqual([handed.handoff_reason, handed.url, handed.title], ["Sign in", undefined, undefined]);
    assert.equal((await two.fails(...look, mine)).code, "BROWSER_USER_CONTROL");
    assert.equal((await host.humanHandback(mine)).ok, true);
    await click(two, "#count", mine);
    assert.equal(await evalOn(two, "count.textContent", mine), "2");
    assert.deepEqual((await two.call("tab release", { all: true })).released_tab_ids, [mine]);
  });

  await test("the cursor shows what the Agent does", async () => {
    const agent = session("pointer");
    host.setPanelBounds({ x: 0, y: 0, width: 900, height: 700 });
    host.setPanelVisible(true);
    const page = await agent.open("/form");
    host.selectTab(page);
    pointers.length = 0;
    const started = Date.now();
    await click(agent, "#count");
    assert.ok(Date.now() - started >= 200, "the click waits for the cursor");
    await agent.script("await page.locator('#name').click(); await page.keyboard.type('secret')");
    await agent.script("await page.dragAndDrop('#hover', '#zone')");
    await delay(300);
    const kinds = pointers.map(({ kind }) => kind);
    assert.deepEqual(kinds.filter((kind, index) => kind !== kinds[index - 1]).join(" "), "move click move click type move click drag-start move drag-end");
    // The panel shows the 1280×800 of the page in 900×700.
    const rect = async (target: string) => {
      const [x, y, width, height] = (await evalOn(agent, `(({x, y, width, height}) => [x, y, width, height])(document.querySelector('${target}').getBoundingClientRect())`)).map((length: number) => length * 900 / 1280);
      return [x, y + 68, width, height].map(Math.round);
    };
    const box = ({ x, y, width, height }: Data) => [x, y, width, height].map(Math.round);
    const near = (a: number[], b: number[]) => assert.ok(a.every((value, index) => Math.abs(value - b[index]) <= 1), `${a} is not ${b}`);
    near(box(pointers.find(({ kind }) => kind === "click")!.box!), await rect("#count"));
    const [glide, press] = pointers;
    assert.ok(press!.shownAt - glide!.shownAt >= glide!.durationMs! - 50, "the click shows when the cursor has arrived");
    near(box(pointers.find(({ kind }) => kind === "type")!.box!), await rect("#name"));
    assert.doesNotMatch(JSON.stringify(pointers), /secret/);

    host.setPanelVisible(false);
    pointers.length = 0;
    await click(agent, "#count");
    assert.equal(pointers.length, 0);
  });

  await test("the page of an Agent keeps its layout when the user looks at it and takes it over", async () => {
    const agent = session("layout");
    const page = await agent.open("/form");
    const contents = () => host.getTabWebContents(page)!;
    const inPage = (code: string) => contents().mainFrame.executeJavaScript(code);
    const watch = () => inPage("window.sizes = new Set([innerWidth + 'x' + innerHeight]); new ResizeObserver(() => sizes.add(innerWidth + 'x' + innerHeight)).observe(document.documentElement); addEventListener('resize', () => sizes.add(innerWidth + 'x' + innerHeight)); 0");
    const seen = async () => { await delay(300); return inPage("[...sizes].join(' ')"); };
    const view = () => window.contentView.children.find((child) => child instanceof WebContentsView && child.webContents === contents())!.getBounds();
    /** A click of the user, who sees the page at `scale`. */
    const press = async (target: string, scale: number) => {
      const [x, y] = await inPage(`(({ x, y, width, height }) => [x + width / 2, y + height / 2])(document.querySelector("${target}").getBoundingClientRect())`);
      for (const type of ["mouseDown", "mouseUp"] as const) contents().sendInputEvent({ type, x: Math.round(x * scale), y: Math.round(y * scale), button: "left", clickCount: 1 });
      await delay(200);
    };
    await watch();

    const mine = host.openUserTab(`${url}/item8`);
    host.setPanelBounds({ x: 100, y: 50, width: 512, height: 800 });
    host.setPanelVisible(true);
    host.selectTab(page);
    // The page is shown in full, in the middle.
    assert.deepEqual(view(), { x: 100, y: 290, width: 512, height: 320 });
    host.setPanelBounds({ x: 100, y: 50, width: 640, height: 800 });
    host.setPanelCovered(true);
    host.setPanelCovered(false);
    host.selectTab(mine);
    host.selectTab(page);
    pointers.length = 0;
    await click(agent, "#count", page);
    assert.equal(await inPage("count.textContent"), "1");
    const { x, y } = pointers.find(({ kind }) => kind === "click")!;
    const at = await inPage("(({ x, y, width, height }) => [x + width / 2, y + height / 2])(count.getBoundingClientRect())");
    assert.ok(Math.abs(x - at[0] / 2) <= 2 && Math.abs(y - 200 - at[1] / 2) <= 2, `the cursor is at ${x}, ${y}, not at ${at}`);
    await agent.script("await page.locator('#hover').hover(); await page.dragAndDrop('#hover', '#zone'); await page.mouse.wheel(0, 100); await page.waitForFunction(() => scrollY === 100); await page.evaluate(() => scrollTo(0, 0))", page);
    assert.equal(await inPage("hover.textContent"), "hovered");
    const { result } = await agent.script(`
      const sizeOf = png => [png.readUInt32BE(16), png.readUInt32BE(20)];
      return [sizeOf(await page.screenshot({ scale: "css" })), sizeOf(await page.screenshot({ scale: "css", fullPage: true }))[0]]`, page);
    assert.deepEqual(result, [[1280, 800], 1280]);

    assert.equal(host.humanTakeover(page), true);
    await press("#count", 0.5);
    assert.equal(await inPage("count.textContent"), "2");
    host.setPanelBounds({ x: 100, y: 50, width: 800, height: 800 });
    await press("#count", 0.625);
    assert.equal(await inPage("count.textContent"), "3");
    assert.equal((await host.humanHandback(page)).ok, true);
    await click(agent, "#count", page);
    assert.equal(await seen(), "1280x800");

    // A page from another site is as large on screen as the one before it.
    await agent.script(`await page.goto("${url.replace("localhost", "127.0.0.1")}/form")`, page);
    await until(async () => (await contents().capturePage()).getSize().width === 800 * screen.getPrimaryDisplay().scaleFactor);
    assert.deepEqual(await inPage("[innerWidth, innerHeight]"), [1280, 800]);

    // The Agent's own size stays with the user too.
    await agent.script("await page.setViewportSize({ width: 390, height: 780 })", page);
    await watch();
    assert.deepEqual(view(), { x: 300, y: 50, width: 400, height: 800 });
    await agent.call("tab handoff", { reason: "Sign in" }, page);
    host.selectTab(mine);
    host.selectTab(page);
    assert.equal(await seen(), "390x780");

    // Once the Agent is done, the tab fills the panel like any other.
    await host.humanEndAgentControl(page);
    await until(async () => String(await inPage("[innerWidth, innerHeight]")) === "800,800");
    assert.deepEqual(view(), { x: 100, y: 50, width: 800, height: 800 });
    // An Agent that gets a tab of the user leaves the layout alone.
    await watch();
    await delay(3_100);
    await agent.call("tab claim", {}, page);
    host.setPanelVisible(false);
    await click(agent, "#count", page);
    assert.equal(await seen(), "800x800");
  });

  await test("a handed-over tab waits for the user, and the Agent can claim it back", async () => {
    const agent = session("helper");
    host.setPanelBounds({ x: 0, y: 0, width: 900, height: 700 });
    const looking = host.openUserTab(`${url}/item8`);
    const page = await agent.open("/item1");
    await click(agent, "#count", page);
    await agent.call("tab handoff", { reason: "Sign in" }, page);
    assert.equal(host.snapshot().activeTabId, looking);

    const early = await agent.fails("tab claim", {}, page);
    assert.deepEqual([early.code, early.details.reason], ["BROWSER_USER_CONTROL", "human_recently_active"]);
    await delay(3_100);
    host.selectTab(page);
    assert.equal((await agent.fails("tab claim", {}, page)).details.reason, "human_recently_active");
    await delay(3_100);
    host.setPanelVisible(false);
    assert.equal((await agent.call("tab claim", {}, page)).title, "item1");
    assert.equal(host.snapshot().activeTabId, page);
    await click(agent, "#count", page);
    assert.equal(await evalOn(agent, "count.textContent", page), "2");
    assert.deepEqual((await agent.script("return context.pages().length", page)).result, 1);

    host.humanTakeover(page);
    const taken = await agent.fails(...look, page);
    assert.deepEqual([taken.code, taken.details.reason], ["BROWSER_USER_CONTROL", "human_takeover"]);
    assert.equal((await agent.fails("tab claim", {}, page)).details.reason, "human_recently_active");
    await delay(3_100);
    assert.equal((await session("other").fails("tab claim", {}, page)).code, "TAB_NOT_FOUND");
    await agent.call("tab claim", {}, page);
    host.setPanelVisible(false);
  });

  await test("the toolbar does not interrupt the Agent", async () => {
    const agent = session("toolbar");
    const page = await agent.open("/item1");
    await agent.script(`await page.goto("${url}/item2")`, page);
    await agent.script(`await page.goto("${url}/item3")`, page);
    await agent.script("await page.goBack()", page);
    await click(agent, "#count", page);
    host.selectTab(page);
    const { epoch } = host.locks.get(page)!;
    host.backActive();
    host.forwardActive();
    host.reloadActive();
    assert.equal(host.navigateActive(`${url}/item4`), true);
    await delay(500);
    assert.equal(host.locks.get(page)!.epoch, epoch);
    assert.equal(await evalOn(agent, "document.title + count.textContent", page), "item21");

    const title = async (expected: string) => {
      const contents = host.getTabWebContents(page)!;
      for (let i = 0; i < 50 && (contents.isLoading() || contents.getTitle() !== expected); i++) await delay(100);
      assert.equal(contents.getTitle(), expected);
    };
    host.humanTakeover(page);
    host.backActive();
    await title("item1");
    host.forwardActive();
    await title("item2");
    host.navigateActive(`${url}/item4`);
    await title("item4");
    await host.closeTab(page);
  });

  await test("a crashed page stops the Agent until the user has reloaded it", async () => {
    const agent = session("crash");
    host.setPanelBounds({ x: 0, y: 0, width: 900, height: 700 });
    host.setPanelVisible(true);
    const page = await agent.open("/item1");
    host.selectTab(page);
    const contents = host.getTabWebContents(page)!;
    const tab = () => host.snapshot().tabs.find(({ tabId }) => tabId === page)!;
    // Another site gets a process of its own, and the old one is no crash.
    await agent.script(`await page.goto("${url.replace("localhost", "127.0.0.1")}/item2")`, page);
    await delay(500);
    assert.deepEqual([tab().ownerKind, tab().failure], ["agent", undefined]);

    const script = agent.fails("script run", { script: "await page.locator('#never').click({ timeout: 0 })", timeout_ms: 20_000 }, page);
    await delay(500);
    const crashedAt = Date.now();
    contents.forcefullyCrashRenderer();
    const stopped = await script;
    assert.ok(Date.now() - crashedAt < 5_000, `took ${Date.now() - crashedAt} ms`);
    assert.deepEqual([stopped.code, stopped.details.reason], ["BROWSER_USER_CONTROL", "page_crashed"]);
    assert.deepEqual([tab().ownerKind, tab().pageCrashed, tab().failure], ["human", true, { kind: "crash" }]);
    assert.equal(shown(page), false);
    assert.equal((await agent.fails("script run", { script: "await page.reload()" }, page)).details.reason, "page_crashed");
    await delay(3_100);
    assert.equal((await agent.fails("tab claim", {}, page)).details.reason, "page_crashed");

    host.reloadActive();
    await until(() => shown(page) && contents.getTitle() === "item2");
    assert.equal(tab().failure, undefined);
    await delay(3_100);
    await agent.call("tab claim", {}, page);
    await click(agent, "#count", page);
    assert.equal(await evalOn(agent, "count.textContent", page), "1");
    host.setPanelVisible(false);
  });

  await test("a script whose other tab crashed hears about that tab", async () => {
    const agent = session("beside");
    const page = await agent.open("/form");
    const running = agent.fails("script run", { script: `const tab = await context.newPage(); await tab.goto("${url.replace("localhost", "127.0.0.1")}/item4");
      await page.waitForTimeout(1500); await tab.locator("#count").click(); await page.waitForTimeout(10_000)`, timeout_ms: 20_000 }, page);
    const beside = () => host.snapshot().tabs.find((tab) => tab.title === "item4")?.tabId;
    await until(() => beside() !== undefined);
    const other = beside()!;
    host.getTabWebContents(other)!.forcefullyCrashRenderer();
    const { details } = await running;
    assert.deepEqual([details.tab_id, details.reason], [other, "page_crashed"]);
    assert.equal(await evalOn(agent, "document.title", page), "Form");
  });

  await test("a crashed tab stays that way until it has a page", async () => {
    host.setPanelBounds({ x: 0, y: 0, width: 900, height: 700 });
    host.setPanelVisible(true);
    const agent = session("still-crashed");
    const page = host.openUserTab(`${url}/item1`);
    const contents = host.getTabWebContents(page)!;
    await until(() => contents.getTitle() === "item1");
    const failure = () => host.snapshot().tabs.find(({ tabId }) => tabId === page)!.failure;
    contents.forcefullyCrashRenderer();
    await until(() => failure() !== undefined);
    for (const path of ["/empty", "/report.csv"]) {
      host.navigateActive(url + path);
      await delay(700);
      assert.deepEqual([failure(), shown(page)], [{ kind: "crash" }, false], path);
    }
    const refused = await agent.fails("tab claim", {}, page);
    assert.equal(refused.details.reason, "page_crashed");
    assert.match(refused.message, /The page crashed/);
    host.navigateActive(`${url}/item2`);
    await until(() => shown(page) && contents.getTitle() === "item2");
    assert.equal(failure(), undefined);
    host.setPanelVisible(false);
  });

  await test("a page that loses its connection stays on screen", async () => {
    host.setPanelBounds({ x: 0, y: 0, width: 900, height: 700 });
    host.setPanelVisible(true);
    const page = host.openUserTab(`${url}/cut`);
    const contents = host.getTabWebContents(page)!;
    let failed = false;
    contents.once("did-fail-load", () => { failed = true; });
    await until(() => failed && contents.getTitle() === "Cut" && shown(page));
    await delay(200);
    assert.equal(host.snapshot().tabs.find(({ tabId }) => tabId === page)!.failure, undefined);
    assert.equal(shown(page), true);
    host.setPanelVisible(false);
  });

  await test("a page that did not load says why, and loads when the user tries again", async () => {
    host.setPanelBounds({ x: 0, y: 0, width: 900, height: 700 });
    host.setPanelVisible(true);
    const server = createServer((_request, response) => {
      response.setHeader("Content-Type", "text/html");
      response.end("<title>Back</title>");
    });
    const listen = (port: number) => new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
    await listen(0);
    const { port } = server.address() as AddressInfo;
    await new Promise((resolve) => server.close(resolve));

    const page = host.openUserTab(`http://127.0.0.1:${port}/`);
    const failure = () => host.snapshot().tabs.find(({ tabId }) => tabId === page)!.failure;
    await until(() => failure() !== undefined);
    assert.deepEqual(failure(), { kind: "load", code: "ERR_CONNECTION_REFUSED" });
    assert.equal(shown(page), false);
    await listen(port);
    host.reloadActive();
    await until(() => host.getTabWebContents(page)!.getTitle() === "Back");
    assert.equal(failure(), undefined);
    assert.equal(shown(page), true);

    // A link that gives a file is a load that was given up.
    void host.getTabWebContents(page)!.loadURL(`${url}/report.csv`).catch(() => {});
    await delay(700);
    assert.equal(failure(), undefined);
    server.closeAllConnections();
    server.close();

    // The Agent gets the reason from its command, and the user sees it once the tab is theirs.
    const agent = session("unloaded");
    const own = await agent.open("/item1");
    host.selectTab(own);
    await agent.fails("script run", { script: `await page.goto("http://127.0.0.1:${port}/")` }, own);
    await until(() => host.snapshot().tabs.find(({ tabId }) => tabId === own)!.failure !== undefined);
    assert.equal(shown(own), true);
    host.humanTakeover(own);
    assert.equal(shown(own), false);
    const released = await agent.open("/item1");
    host.selectTab(released);
    await agent.fails("script run", { script: `await page.goto("http://127.0.0.1:${port}/")` }, released);
    await until(() => host.snapshot().tabs.find(({ tabId }) => tabId === released)!.failure !== undefined);
    await agent.call("tab release", {}, released);
    assert.equal(shown(released), false);
    host.setPanelVisible(false);
  });

  await test("a link to a new tab opens one for the user", async () => {
    host.setPanelBounds({ x: 0, y: 0, width: 900, height: 700 });
    host.setPanelVisible(true);
    const page = host.openUserTab(`${url}/form`);
    const contents = host.getTabWebContents(page)!;
    await until(() => contents.getTitle() === "Form");
    const known = new Set(host.snapshot().tabs.map(({ tabId }) => tabId));
    const run = (script: string) => contents.executeJavaScript(`{ ${script} }`);
    const clickPopup = async (...modifiers: ("meta" | "control")[]) => {
      const at = await run("popup.scrollIntoView({ block: 'center' }); const { x, y, width, height } = popup.getBoundingClientRect(); ({ x: Math.round(x + width / 2), y: Math.round(y + height / 2) })");
      const button = { ...at, button: "left", clickCount: 1, modifiers } as const;
      contents.sendInputEvent({ ...button, type: "mouseDown" });
      contents.sendInputEvent({ ...button, type: "mouseUp" });
    };
    const added = async () => {
      await until(() => host.snapshot().tabs.some(({ tabId, url: at }) => !known.has(tabId) && at !== ""));
      const tab = host.snapshot().tabs.find(({ tabId }) => !known.has(tabId))!;
      known.add(tab.tabId);
      return tab;
    };

    // A page cannot open tabs by itself.
    await run("window.open('/item3')");
    await delay(500);
    assert.equal(host.snapshot().tabs.length, known.size);

    await clickPopup();
    const opened = await added();
    assert.deepEqual([opened.url, opened.ownerKind, opened.active], [`${url}/item1`, "none", true]);
    assert.equal(contents.getURL(), `${url}/form`);

    host.selectTab(page);
    await clickPopup(process.platform === "darwin" ? "meta" : "control");
    const behind = await added();
    assert.deepEqual([behind.url, behind.active], [`${url}/item1`, false]);

    // One tab for each click.
    host.selectTab(page);
    await run("popup.onclick = (event) => { event.preventDefault(); for (let i = 0; i < 5; i++) window.open('/item' + (4 + i)); }; null");
    await clickPopup();
    await added();
    await delay(500);
    assert.equal(host.snapshot().tabs.length, known.size);

    // A form is sent as it is.
    host.selectTab(page);
    await run("popup.onclick = (event) => { event.preventDefault(); document.body.insertAdjacentHTML('beforeend', '<form id=sent method=post action=/echo target=_blank><input name=city value=Bonn></form>'); sent.submit(); }; null");
    await clickPopup();
    const { tabId: echo } = await added();
    await until(() => host.getTabWebContents(echo)!.getTitle() === "Echo");
    assert.equal(await host.getTabWebContents(echo)!.executeJavaScript("document.querySelector('pre').textContent"),
      `POST application/x-www-form-urlencoded city=Bonn ${url}/form`);

    // From a tab that the user took over, it is the user's too, until they give it back to the same Agent.
    const agent = session("opener");
    await agent.call("tab claim", {}, page);
    host.humanTakeover(page);
    host.selectTab(page);
    await run("popup.onclick = null; null");
    await clickPopup();
    const taken = await added();
    assert.deepEqual([taken.ownerKind, taken.isEphemeral], ["human", false]);
    await until(() => host.getTabWebContents(taken.tabId)!.getTitle() === "item1");
    assert.equal((await host.humanHandback(taken.tabId)).ok, true);
    assert.equal(await evalOn(agent, "document.title", taken.tabId), "item1");
    host.humanEndAgentControl(page);

    // A file needs no tab.
    host.selectTab(page);
    const file = join(home, "Downloads", "report.csv");
    await rm(file, { force: true });
    await run("popup.onclick = null; popup.href = '/report.csv'");
    await clickPopup();
    await until(async () => (await readFile(file, "utf8").catch(() => "")) === "a,b\n1,2\n");
    assert.equal(host.snapshot().tabs.length, known.size);
    assert.equal(host.snapshot().activeTabId, page);

    host.setPanelVisible(false);
  });

  await test("a sign-in popup of the user reports back to its page", async () => {
    host.setPanelBounds({ x: 0, y: 0, width: 900, height: 700 });
    host.setPanelVisible(true);
    const click = async (tabId: string, id: string) => {
      const contents = host.getTabWebContents(tabId)!;
      const scale = (host as unknown as { tabs: Map<string, { pageScale: number }> }).tabs.get(tabId)!.pageScale;
      const at = await contents.executeJavaScript(`{ const { x, y, width, height } = document.getElementById("${id}").getBoundingClientRect(); ({ x: Math.round((x + width / 2) * ${scale}), y: Math.round((y + height / 2) * ${scale}) }) }`);
      // A visible window draws every page. In this one, which is never shown, Electron draws only the page that was there
      // when the host asked for it, and not one that a later navigation brings.
      contents.setBackgroundThrottling(false);
      // Chromium drops input until it has drawn the page.
      let drawn = false;
      void contents.executeJavaScript("new Promise((resolve) => addEventListener('mousemove', () => resolve(), { once: true }))").then(() => { drawn = true; });
      let moves = 0;
      await until(() => {
        contents.sendInputEvent({ type: "mouseMove", x: at.x + (++moves % 2), y: at.y });
        return drawn;
      });
      for (const type of ["mouseDown", "mouseUp"] as const) contents.sendInputEvent({ ...at, type, button: "left", clickCount: 1 });
    };
    const tabs = () => host.snapshot().tabs;
    const signIn = async (page: string, button: string) => {
      const known = tabs().map(({ tabId }) => tabId);
      await click(page, button);
      await until(() => tabs().some(({ tabId, title }) => !known.includes(tabId) && title === "Provider"));
      const popup = tabs().find(({ tabId }) => !known.includes(tabId))!;
      assert.equal(popup.active, true);
      assert.equal(host.getTabWebContents(page)!.getTitle(), "Sign in");
      const agent = await host.getTabWebContents(popup.tabId)!.executeJavaScript("document.getElementById('agent').textContent + '|' + navigator.userAgent");
      const own = host.getTabWebContents(page)!.getUserAgent();
      assert.equal(agent, `${own}|${own}`);
      assert.match(own, /Gecko\) Chrome\/\S+ Electron\/\S+ Safari\/\S+$/);
      await click(popup.tabId, "allow");
      await until(() => tabs().length === known.length);
      await until(() => host.getTabWebContents(page)!.getTitle() === "Signed in");
      assert.equal(host.snapshot().activeTabId, page);
      return popup;
    };

    for (const button of ["go", "slow"]) {
      const page = host.openUserTab(`${url}/signin`);
      await until(() => host.getTabWebContents(page)!.getTitle() === "Sign in");
      assert.equal((await signIn(page, button)).ownerKind, "none");
    }

    // A private tab that an Agent hands over keeps its popup in the same private space.
    const agent = session("signer");
    const page = await agent.open("/signin", { ephemeral: true });
    await agent.call("tab handoff", { reason: "Sign in" }, page);
    host.selectTab(page);
    // A second click shows the popup that is still open.
    await click(page, "go");
    await until(() => tabs().some(({ title }) => title === "Provider"));
    const waiting = tabs().find(({ title }) => title === "Provider")!.tabId;
    host.selectTab(page);
    let loadedAgain = false;
    host.getTabWebContents(waiting)!.once("did-navigate", () => { loadedAgain = true; });
    await click(page, "go");
    await until(() => loadedAgain && host.snapshot().activeTabId === waiting);
    assert.equal(tabs().filter(({ title }) => title === "Provider").length, 1);
    await until(() => host.getTabWebContents(waiting)!.executeJavaScript("Boolean(document.getElementById('allow'))"));
    await click(waiting, "allow");
    await until(() => !tabs().some(({ tabId }) => tabId === waiting));
    await host.getTabWebContents(page)!.executeJavaScript("document.title = 'Sign in'; null");
    await until(() => tabs().some(({ tabId, title }) => tabId === page && title === "Sign in"));

    const popup = await signIn(page, "go");
    assert.deepEqual([popup.ownerKind, popup.partition, popup.handoffReason], ["human", tabs().find(({ tabId }) => tabId === page)!.partition, undefined]);
    await delay(3_100);
    assert.equal((await agent.call("tab claim", {}, page)).title, "Signed in");
    host.setPanelVisible(false);
  });

  await test("an Agent can have any number of private tabs, each with its own storage", async () => {
    const agent = session("many");
    const pages: string[] = [];
    for (let i = 0; i < 10; i++) pages.push(await agent.open("/item1", { ephemeral: true }));
    await evalOn(agent, "localStorage.setItem('left', 'behind')", pages[0]!);
    assert.deepEqual(
      await Promise.all(pages.map((page) => evalOn(agent, "localStorage.getItem('left')", page))),
      ["behind", ...Array<null>(9).fill(null)],
    );
    for (const page of pages) await host.closeTab(page);
    // The next ones use the same places again, and find nothing there.
    for (let i = 0; i < 10; i++) {
      const page = await agent.open("/item1", { ephemeral: true });
      assert.equal(await evalOn(agent, "localStorage.getItem('left')", page), null);
      await host.closeTab(page);
    }
  });

  await test("a download of the user leaves a file of the same name alone", async () => {
    const saved = (name: string) => readFile(join(home, "Downloads", name), "utf8").catch(() => "");
    await rm(join(home, "Downloads"), { recursive: true, force: true });
    await mkdir(join(home, "Downloads"));
    await writeFile(join(home, "Downloads", "report.csv"), "mine");
    const contents = host.getTabWebContents(host.openUserTab(`${url}/form`))!;
    contents.downloadURL(`${url}/report.csv`);
    contents.downloadURL(`${url}/report.csv`);
    await until(async () => (await saved("report (1).csv")) !== "" && (await saved("report (2).csv")) !== "");
    assert.deepEqual([await saved("report.csv"), await saved("report (1).csv")], ["mine", "a,b\n1,2\n"]);
  });

  await test("a link that gives a file shows its download in the tab, once for each file", async () => {
    host.setPanelBounds({ x: 0, y: 0, width: 900, height: 700 });
    host.setPanelVisible(true);
    await rm(join(home, "Downloads"), { recursive: true, force: true });
    await mkdir(join(home, "Downloads"));
    finishedUnseen.length = 0;
    for (const { id } of host.userDownloads.list()) host.userDownloads.dismiss(id);
    const latest = () => host.userDownloads.list().at(-1);
    const state = (expected: string) => until(() => latest()?.state === expected);
    const half = () => until(() => latest()?.state === "saving" && latest()!.receivedBytes >= 1_000_000);

    host.navigateActive(`${url}/latest`);
    await half();
    const tab = host.snapshot().activeTabId!;
    const { id } = latest()!;
    assert.deepEqual([latest()!.tabId, latest()!.url, latest()!.filename, latest()!.totalBytes], [tab, `${url}/latest`, "app.dmg", 2_000_000]);
    assert.equal(host.snapshot().tabs.find(({ tabId }) => tabId === tab)!.url, "");
    assert.equal(host.activeUrl(), `${url}/latest`);

    // A second click goes back to the same download, from another tab too.
    const other = host.openUserTab(`${url}/item1`);
    host.navigateActive(`${url}/latest`);
    assert.equal(host.snapshot().activeTabId, tab);
    host.selectTab(other);
    assert.equal(host.openUserTab(`${url}/latest`), tab);
    assert.equal(host.userDownloads.list().length, 1);

    // The connection breaks for good, then the file is downloaded again under the same name.
    await fetch(`${url}/app.dmg/break`);
    await state("failed");
    await fetch(`${url}/app.dmg/repair`);
    assert.equal(host.retryUserDownload(id), true);
    await half();
    assert.equal(latest()!.id, id);
    host.userDownloads.cancel(id);
    await state("cancelled");
    // Chromium deletes the file a moment later. Until then its name is taken.
    await until(async () => (await readdir(join(home, "Downloads"))).length === 0);
    host.reloadActive();
    await half();
    await fetch(`${url}/app.dmg/finish`);
    await state("saved");
    assert.equal((await readFile(join(home, "Downloads", "app.dmg"))).length, 2_000_000);
    assert.deepEqual(finishedUnseen, [], "the user was looking at it");

    // It goes on without its tab. A click brings it back into a tab.
    host.navigateActive(`${url}/latest`);
    await until(() => host.userDownloads.list().length === 2);
    await half();
    await host.closeTab(tab);
    host.navigateActive(`${url}/latest`);
    assert.equal(latest()!.tabId, other);
    await host.closeTab(other);
    await fetch(`${url}/app.dmg/finish`);
    await state("saved");
    assert.deepEqual(finishedUnseen.map(({ filename }) => filename), ["app (1).dmg"]);

    // The site is gone when the user tries again.
    host.setPanelVisible(false);
    const gone = createServer((_request, response) => {
      response.writeHead(200, { "Content-Type": "application/zip", "Content-Length": "2000" });
      response.write(Buffer.alloc(1000));
    });
    await new Promise<void>((resolve) => gone.listen(0, "localhost", resolve));
    host.setPanelVisible(true);
    host.navigateActive(`http://localhost:${(gone.address() as AddressInfo).port}/gone.zip`);
    await until(() => latest()?.filename === "gone.zip");
    gone.closeAllConnections();
    await new Promise((resolve) => gone.close(resolve));
    await state("failed");
    assert.equal(host.retryUserDownload(latest()!.id), true);
    await state("failed");
    host.setPanelVisible(false);
  });

  const sweep = () => (host as unknown as { runPeriodicSweep(): void }).runPeriodicSweep();

  const sweepAfter = (minutes: number) => {
    const { now } = Date;
    const later = now() + minutes * 60_000;
    Date.now = () => later;
    try {
      sweep();
    } finally {
      Date.now = now;
    }
  };

  await test("a script can use cookies while the first tab on its driver sleeps", async () => {
    host.setPanelVisible(false);
    const agent = session("sleeping-opener");
    const first = await agent.open("/item1");
    const { result: second } = await agent.script(`
      const tab = await context.newPage();
      await tab.goto(new URL("/item2", page.url()).href);
      return tab.tabId();`, first);
    sweepAfter(240);
    assert.equal(host.getTabWebContents(first), null);
    const { result } = await agent.script(`
      await context.addCookies([{ name: "sibling", value: "ok", url: page.url() }]);
      const cookie = (await context.cookies()).find(c => c.name === "sibling");
      await context.clearCookies({ name: "sibling" });
      return cookie.value;`, second);
    assert.equal(result, "ok");
    assert.equal(host.getTabWebContents(first), null);
  });

  await test("targeting a sleeping tab by ID makes it available to sibling scripts again", async () => {
    host.setPanelVisible(false);
    const agent = session("wake-by-id");
    const first = await agent.open("/item1");
    const second = await agent.open("/item2");
    sweepAfter(240);
    const lookup = `return (await context.page("${first}")).title()`;
    assert.equal((await agent.fails("script run", { script: lookup }, second)).code, "SCRIPT_ERROR");
    assert.equal(host.getTabWebContents(first), null);
    assert.ok((await agent.call("tab list")).tabs.some((tab: Data) => tab.tab_id === first));
    assert.equal((await agent.script("return page.title()", first)).result, "item1");
    assert.equal((await agent.script(lookup, second)).result, "item1");
  });

  await test("a tab woken during another script stays unthrottled until its own script ends", async () => {
    host.setPanelVisible(false);
    const agent = session("parallel-wake");
    const first = await agent.open("/item1");
    const second = await agent.open("/item2");
    sweepAfter(240);
    assert.equal(host.getTabWebContents(second), null);
    const run = (id: string) => agent.script(`
      await page.locator("#count").click();
      await page.waitForFunction(() => window.done);`, id);
    const a = run(first);
    await until(() => host.getTabWebContents(first)?.getTitle() === "item1");
    await counted(first);
    const b = run(second);
    await until(() => host.getTabWebContents(second)?.getTitle() === "item2");
    await counted(second);
    await host.getTabWebContents(first)!.executeJavaScript("window.done = true");
    await a;
    host.setPanelVisible(false);
    const contents = host.getTabWebContents(second)!;
    const throttled = contents.getBackgroundThrottling();
    await contents.executeJavaScript("window.done = true");
    await b;
    assert.equal(throttled, false);
    host.setPanelVisible(false);
    assert.equal(contents.getBackgroundThrottling(), true);
  });

  await test("a private tab sleeps with its session and loses its cookies on release", async () => {
    host.setPanelVisible(false);
    const agent = session("private-sleep");
    const id = await agent.open("/item1", { ephemeral: true });
    await evalOn(agent, "document.cookie = 'secret=1'", id);
    const contents = host.getTabWebContents(id)!;
    const { cookies } = contents.session;
    sweepAfter(31);
    assert.equal(host.getTabWebContents(id), contents);
    sweepAfter(240);
    assert.equal(host.getTabWebContents(id), null);
    assert.equal(await evalOn(agent, "document.cookie", id), "secret=1");
    await agent.call("tab release", {}, id);
    assert.equal(host.snapshot().tabs.some(tab => tab.tabId === id), false);
    assert.deepEqual(await cookies.get({ name: "secret" }), []);
  });

  await test("a tab sleeps after four awake hours out of sight, and wakes with its history", async () => {
    host.setPanelBounds({ x: 0, y: 0, width: 900, height: 700 });
    host.setPanelVisible(true);
    const page = host.openUserTab(`${url}/item1`);
    const title = (expected: string) => until(() => host.getTabWebContents(page)?.getTitle() === expected);
    await title("item1");
    host.navigateActive(`${url}/item2`);
    await title("item2");
    const contents = host.getTabWebContents(page);
    const { now } = Date;
    let clock = now();
    Date.now = () => clock;
    try {
      clock += 5 * 60 * 60_000;
      host.setPanelVisible(false);
      clock += 60 * 60_000;
      powerMonitor.emit("suspend");
      clock += 8 * 60 * 60_000;
      sweep();
      assert.equal(host.getTabWebContents(page), contents);
      powerMonitor.emit("resume");
      clock += 180 * 60_000 - 1;
      sweep();
      assert.equal(host.getTabWebContents(page), contents);
      clock++;
      sweep();
      assert.equal(host.getTabWebContents(page), null);
    } finally {
      Date.now = now;
    }

    host.setPanelVisible(true);
    await title("item2");
    assert.equal(host.snapshot().tabs.find(({ tabId }) => tabId === page)!.canGoBack, true);
    host.backActive();
    await title("item1");
    host.setPanelVisible(false);
  });

  await test("only the tabs used by a script get another 30 minutes, and sleeping keeps ownership", async () => {
    host.setPanelVisible(false);
    const agent = session("idle");
    const idle = await agent.open("/item1");
    const busy = await agent.open("/item2");
    const other = await agent.open("/form");
    const { now } = Date;
    let clock = now() + 225 * 60_000;
    Date.now = () => clock;
    try {
      const running = agent.script(`const tab = await context.page("${other}");
        await tab.locator("#count").click();
        await tab.waitForFunction(() => window.done)`, busy);
      await counted(other);
      clock += 31 * 60_000;
      sweep();
      assert.ok(host.getTabWebContents(busy));
      await host.getTabWebContents(other)!.executeJavaScript("window.done = true");
      await running;
      clock += 30 * 60_000 - 1;
      sweep();
      assert.equal(host.getTabWebContents(idle), null);
      assert.ok(host.getTabWebContents(busy));
      assert.ok(host.getTabWebContents(other));
      clock++;
      sweep();
      assert.equal(host.getTabWebContents(busy), null);
      assert.equal(host.getTabWebContents(other), null);
    } finally {
      Date.now = now;
    }
    assert.equal((await session("other").fails("tab claim", {}, idle)).code, "TAB_NOT_FOUND");
    assert.equal((await agent.script("return page.title()", idle)).result, "item1");
    await agent.call("tab close", {}, idle);
    assert.equal(host.snapshot().tabs.some(({ tabId }) => tabId === idle), false);
  });

  await test("a tab without a page has no thumbnail, and a sleeping one stays asleep while private tabs capture in memory", async () => {
    host.setPanelBounds({ x: 0, y: 0, width: 900, height: 700 });
    host.setPanelVisible(true);
    const agent = session("pictures");
    const page = await agent.open("/item1");
    const secret = await agent.open("/item1", { ephemeral: true });
    const empty = host.openUserTab();
    const failed = host.openUserTab(`${url}/item2`);
    const crashed = host.openUserTab(`${url}/item3`);
    const asleep = host.openUserTab(`${url}/item4`);
    const all = [page, secret, empty, failed, crashed, asleep];
    const tab = (tabId: string) => host.snapshot().tabs.find((other) => other.tabId === tabId)!;
    const pictured = async (refresh: boolean) => Object.keys(await host.captureTabThumbnails({ tabIds: all, refresh })).map((id) => all.indexOf(id));
    await until(async () => (await pictured(true)).length === 5);
    assert.deepEqual(await pictured(false), [0, 1, 3, 4, 5]);
    assert.deepEqual(Object.keys(await host.captureTabThumbnails()), [page, secret]);

    void host.getTabWebContents(failed)!.loadURL("http://127.0.0.1:9/").catch(() => {});
    const contents = host.getTabWebContents(crashed)!;
    // The page is gone while its picture is taken.
    const taking = host.captureTabThumbnail(crashed, { force: true });
    contents.forcefullyCrashRenderer();
    await until(() => tab(failed).failure !== undefined && tab(crashed).failure !== undefined);
    assert.notEqual(await Promise.race([taking, delay(5_000, "stuck")]), "stuck");
    const inner = host as unknown as { tabs: Map<string, unknown>; discardTab(tab: unknown): void };
    inner.discardTab(inner.tabs.get(asleep));
    for (const refresh of [false, true]) assert.deepEqual(await pictured(refresh), [0, 1, 5]);
    assert.equal(tab(asleep).memoryState, "discarded");

    contents.reload();
    await until(async () => (await pictured(true)).includes(4));

    await agent.call("tab handoff", { reason: "Sign in" }, secret);
    host.selectTab(secret);
    assert.ok((await host.captureTabThumbnails({ tabIds: [secret], refresh: true }))[secret]);
    host.setPanelVisible(false);
  });

  await test("a page that keeps loading or hangs does not hold up a claim", async () => {
    const agent = session("loading");
    const page = await agent.open("/item1");
    const shown = () => host.snapshot().tabs.find(({ tabId }) => tabId === page)!;
    assert.deepEqual([shown().threadId, shown().humanControlSince], ["loading", undefined]);
    const before = Date.now();
    await agent.call("tab handoff", { reason: "Sign in" }, page);
    // The page shows the request in that Thread, until the Thread runs again after this time.
    assert.equal(shown().threadId, "loading");
    const since = Date.parse(shown().humanControlSince!);
    assert.ok(since >= before && since <= Date.now());
    const contents = host.getTabWebContents(page)!;
    void contents.loadURL(`${url}/stuck`).catch(() => {});
    await delay(3_100);
    assert.equal(contents.isLoading(), true);
    assert.equal((await agent.call("tab claim", {}, page, 5_000)).title, "Stuck");

    await agent.call("tab handoff", { reason: "Sign in" }, page);
    await contents.mainFrame.executeJavaScript("void setTimeout(() => { const end = Date.now() + 9500; while (Date.now() < end); }, 50)");
    await delay(3_100);
    assert.equal((await agent.fails("tab claim", {}, page, 5_000)).details.reason, "page_not_responding");
    assert.deepEqual(await host.humanHandback(page), { ok: false, reason: "page_not_responding" });
    // The caller gives up before the page has answered, so the tab stays with the user.
    const cancel = new AbortController();
    const canceled = raw("loading", "tab claim", {}, page, 5_000, cancel.signal);
    await delay(100);
    cancel.abort();
    assert.equal((await canceled).ok, false);
    await delay(3_000);
    assert.equal((await agent.fails(...look, page)).code, "BROWSER_USER_CONTROL");
    await agent.call("tab claim", {}, page);
  });

  await test("a page that does not answer goes to no Agent", async () => {
    const agent = session("dialog");
    const page = host.openUserTab(`${url}/item1`);
    await delay(500);
    const contents = host.getTabWebContents(page)!;
    // An open dialog does the same to a page, but nothing here could close it.
    await contents.mainFrame.executeJavaScript("void setTimeout(() => { const end = Date.now() + 3500; while (Date.now() < end); }, 0)");
    await delay(100);
    const refused = await agent.fails("tab claim", {}, page, 5_000);
    assert.deepEqual([refused.code, refused.details.reason], ["BROWSER_USER_CONTROL", "page_not_responding"]);
    assert.match(refused.message, /A dialog may be open/);
    await delay(2_000);
    await agent.call("tab claim", {}, page);
  });

  await test("a page gets the saved password only right after the user asked for it", async () => {
    const agent = session("autofill");
    const page = host.openUserTab(`${url}/form`);
    await delay(500);
    const contents = host.getTabWebContents(page)!;
    assert.equal(host.takeAutofillPermit(contents), false);
    assert.equal(host.triggerManualAutofill(page), true);
    // Another tab cannot use it, and the page can use it once.
    assert.equal(host.takeAutofillPermit(host.getTabWebContents(host.openUserTab(`${url}/item1`))!), false);
    assert.equal(host.takeAutofillPermit(contents), true);
    assert.equal(host.takeAutofillPermit(contents), false);
    // Not after the page has changed, and not for the Agent.
    host.triggerManualAutofill(page);
    await contents.loadURL(`${url.replace("localhost", "127.0.0.1")}/form`);
    assert.equal(host.takeAutofillPermit(contents), false);
    host.triggerManualAutofill(page);
    await agent.call("tab claim", {}, page);
    assert.equal(host.takeAutofillPermit(contents), false);
    assert.equal(host.triggerManualAutofill(page), false);
  });

  await test("a tab that hangs or a busy script does not stop the others", async () => {
    const agent = session("busy");
    const page = await agent.open("/form");
    const hung = await agent.open(`/item1`);
    let hangs = true;
    const hang = host.getTabWebContents(hung)!.mainFrame.executeJavaScript(
      "new Promise((done) => setTimeout(() => { const end = Date.now() + 8000; while (Date.now() < end); done(); }, 50))",
    ).then(() => { hangs = false; });
    await delay(200);
    assert.equal((await agent.script("return page.title()", page)).result, "Form");
    assert.ok(hangs, "the script waited for the tab that hangs");
    await hang;

    let runs = true;
    const busy = agent.fails("script run", { script: "await page.title(); for (;;);", timeout_ms: 8_000 }, page).then(() => { runs = false; });
    await delay(1_500);
    const clicked = await agent.open("/list");
    await host.getTabWebContents(clicked)!.executeJavaScript(`void document.body.insertAdjacentHTML("beforeend", '<a id=popup href=/item5 target=_blank>Popup</a>')`);
    await click(agent, "#popup", clicked);
    while (!host.snapshot().tabs.some((tab) => tab.title === "item5")) {
      assert.ok(runs, "the popup waited for the busy script");
      await delay(50);
    }
    await busy;
  });

  await test("a private tab stays in the panel while controlled by an agent or the user", async () => {
    const agent = session("private");
    host.setPanelBounds({ x: 0, y: 0, width: 900, height: 700 });
    host.setPanelVisible(true);
    const looking = host.openUserTab(`${url}/item8`);
    const neighbor = host.openUserTab(`${url}/item2`);
    host.selectTab(looking);
    const secret = await agent.open("/item1", { ephemeral: true });
    const active = () => host.snapshot().activeTabId;
    assert.equal(host.snapshot().opensPrivateTabs, true);
    // Opening a private tab does not steal focus from the active tab, and the user can select it.
    assert.equal(active(), looking);
    assert.equal(host.selectTab(secret), true);
    assert.equal(active(), secret);
    host.selectTab(looking);

    const handOver = async () => {
      await agent.call("tab handoff", { reason: "Sign in" }, secret);
      assert.equal(active(), looking);
      assert.equal(host.selectTab(secret), true);
      assert.equal(active(), secret);
    };

    // Handing back or reclaiming keeps the private tab visible and selected in the strip.
    await handOver();
    assert.equal((await host.humanHandback(secret)).ok, true);
    assert.equal(active(), secret);
    assert.equal(host.selectTab(secret), true);
    await click(agent, "#count", secret);

    host.selectTab(looking);
    await handOver();
    await delay(3_100);
    await agent.call("tab claim", {}, secret);
    assert.equal(active(), secret);
    assert.equal(await evalOn(agent, "count.textContent", secret), "1");

    // Closing falls back to the adjacent tab in the strip, just like any other tab.
    await host.closeTab(secret);
    assert.equal(active(), neighbor);

    // Nobody could use a private tab without its Agent, so it closes.
    for (let i = 0; i < 7; i++) {
      const next = await agent.open("/item1", { ephemeral: true });
      if (i % 2) await agent.call("tab handoff", { reason: "Sign in" }, next);
      assert.equal(await host.humanEndAgentControl(next), true);
      assert.equal(host.getTabWebContents(next), null);
      assert.equal((await agent.fails(...look, next)).code, "TAB_NOT_FOUND");
    }
    assert.equal(active(), neighbor);
    host.setPanelVisible(false);
  });

  await test("sessions, users and private tabs are separate", async () => {
    const [one, two] = [session("one"), session("two")];
    host.openUserTab(`${url}/item8`);
    const page = await one.open("/cookie");
    await two.open("/item2");
    assert.deepEqual((await two.script("return context.pages().map(p => new URL(p.url()).pathname)")).result, ["/item2"]);
    assert.equal((await two.fails(...look, page)).code, "TAB_NOT_FOUND");
    const secret = await one.open("/form", { ephemeral: true });
    assert.equal(await evalOn(one, "document.cookie", secret), "");
    await evalOn(one, "document.cookie = 'inside=1'", secret);
    const { result } = await one.script("const tab = await context.newPage(); await tab.goto(page.url()); return tab.evaluate(() => document.cookie)", secret);
    assert.equal(result, "inside=1");
  });

  /** Plays a recording and gives its size, its length in ms, and the colors of its top right corner in order. */
  const watch = async (file: string): Promise<{ width: number; height: number; length: number; colors: string[] }> => {
    const player = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
    try {
      await writeFile(join(home, "player.html"), "<video id=video muted></video>");
      await player.loadFile(join(home, "player.html"));
      return await player.webContents.executeJavaScript(`(async () => {
        const once = (name) => new Promise((resolve, reject) => { video["on" + name] = resolve; video.onerror = () => reject(new Error(video.error.message)); });
        video.src = ${JSON.stringify(pathToFileURL(file).href)};
        await once("loadeddata");
        const canvas = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
        const colors = [];
        for (let at = 0; at < video.duration; at += 0.1) {
          video.currentTime = at;
          await once("seeked");
          canvas.drawImage(video, video.videoWidth - 20, 20, 1, 1, 0, 0, 1, 1);
          const [red, green, blue] = canvas.getImageData(0, 0, 1, 1).data;
          const color = red > 200 && green > 200 ? "white" : red > 100 ? "red" : green > 100 ? "green" : blue > 100 ? "blue" : "black";
          if (colors.at(-1) !== color) colors.push(color);
        }
        return { width: video.videoWidth, height: video.videoHeight, length: video.duration * 1000, colors };
      })()`);
    } finally {
      player.destroy();
    }
  };

  await test("a recording films the Agent and not the user", async () => {
    const agent = session("record");
    const tab = await agent.open("/color?is=red");
    const started = await agent.call("page record", { action: "start" });
    assert.deepEqual([started.width, started.height], [1152, 720]);
    assert.equal((await agent.fails("page record", { action: "start" })).code, "BROWSER_RECORDING_ALREADY_ACTIVE");
    await delay(1200);
    await agent.script(`await page.goto("${url}/color?is=green"); await page.waitForTimeout(1200)`);
    host.humanTakeover(tab);
    void host.getTabWebContents(tab)!.loadURL(`${url}/color?is=blue`);
    await delay(1000);
    assert.equal((await agent.fails("page record", { action: "start" })).code, "BROWSER_USER_CONTROL");
    const recording = await agent.call("page record", { action: "stop" });
    assert.deepEqual([recording.truncated, recording.truncated_reason], [true, "user_control"]);
    const video = await watch(recording.file_path);
    assert.deepEqual([video.width, video.height], [1152, 720]);
    assert.ok(Math.abs(video.length - recording.duration_ms) < 1000, JSON.stringify([video, recording]));
    assert.deepEqual(video.colors.filter((color) => color !== "white"), ["red", "green"]);
    assert.equal((await agent.fails("page record", { action: "stop" })).code, "BROWSER_NOT_RECORDING");
  });

  await test("each Agent gets its own recording of a tab", async () => {
    const [one, two] = [session("films"), session("films_next")];
    const tab = await one.open("/color?is=red");
    for (const [agent, color] of [[one, "red"], [two, "blue"]] as const) {
      if (agent === two) await two.call("tab claim", {}, tab);
      await agent.script(`await page.goto("${url}/color?is=${color}")`, tab);
      await agent.call("page record", { action: "start" }, tab);
      await delay(1000);
      await agent.call("tab release", {}, tab);
    }
    for (const [agent, color] of [[one, "red"], [two, "blue"]] as const) {
      const recording = await agent.call("page record", { action: "stop" }, tab);
      assert.equal(recording.truncated_reason, "released");
      assert.deepEqual((await watch(recording.file_path)).colors.filter((seen) => seen !== "white"), [color]);
    }
    await host.closeTab(tab);
  });

  await test("a recording ends with its tab, at its limit and when it is stopped", async () => {
    const agent = session("record_ends");
    const [closed, limited] = [await agent.open("/color?is=red"), await agent.open("/color?is=blue", { ephemeral: true })];
    const third = await agent.open("/color?is=green");
    await agent.call("page record", { action: "start" }, closed);
    await agent.call("page record", { action: "start", max_duration_seconds: 1, width: 640, height: 360 }, limited);
    assert.match((await agent.fails("page record", { action: "start" }, third)).message, /2 tabs are already being recorded/);
    await delay(1500);
    await agent.call("tab close", {}, closed);
    const cut = await agent.call("page record", { action: "stop" }, closed);
    assert.equal(cut.truncated_reason, "tab_closed");
    assert.deepEqual((await watch(cut.file_path)).colors, ["red"]);
    const full = await agent.call("page record", { action: "stop" }, limited);
    assert.equal(full.truncated_reason, "time_limit");
    assert.deepEqual(await watch(full.file_path).then(({ width, height, colors }) => [width, height, colors]), [576, 360, ["blue"]]);
    await agent.call("page record", { action: "start" }, third);
    await delay(1000);
    host.getTabWebContents(third)!.forcefullyCrashRenderer();
    await until(() => host.locks.get(third)?.owner.kind === "human");
    const crashed = await agent.call("page record", { action: "stop" }, third);
    assert.equal(crashed.truncated_reason, "page_crashed");
    assert.equal((await watch(crashed.file_path)).colors[0], "green");
    // A page that does not move, and a panel that changes its size.
    const still = await agent.open("/list");
    const output = join(home, "files", "still.mp4");
    await agent.call("page record", { action: "start", output }, still);
    host.selectTab(still);
    host.setPanelVisible(true);
    host.setPanelBounds({ x: 0, y: 0, width: 500, height: 800 });
    await delay(1500);
    host.setPanelBounds({ x: 0, y: 0, width: 900, height: 400 });
    await delay(1500);
    const whole = await agent.call("page record", { action: "stop" }, still);
    assert.deepEqual([whole.truncated, whole.truncated_reason, whole.file_path.endsWith("/files/still.mp4")], [false, undefined, true]);
    const video = await watch(output);
    assert.deepEqual([video.width, video.height], [whole.width, whole.height]);
    assert.ok(Math.abs(video.length - whole.duration_ms) < 1000, JSON.stringify([video, whole]));
    host.setPanelVisible(false);
  });

  await test("canceling, closing and restarting", async () => {
    const agent = session("life");
    const never = "await new Promise(() => {})";
    const page = await agent.open("/form");
    const cancel = new AbortController();
    const canceled = raw("life", "script run", { script: never }, page, 30_000, cancel.signal);
    await delay(300);
    cancel.abort();
    assert.equal((await canceled).ok, false);
    assert.equal(await evalOn(agent, "document.title", page), "Form");
    const closing = agent.fails("script run", { script: `await page.locator("#count").click(); ${never}` }, page);
    await counted(page);
    await host.closeTab(page);
    assert.equal((await closing).code, "TAB_CLOSED");
    assert.equal((await agent.fails(...look, page)).code, "TAB_NOT_FOUND");
    assert.equal((await agent.call("tab list")).tabs.length, 0);
    const kept = await agent.open("/item3");
    const running = agent.fails("script run", { script: "await page.locator('#count').click(); await new Promise(() => {})", timeout_ms: 20_000 }, kept);
    await counted(kept);
    const driver = app.getAppMetrics().find((metric) => metric.type === "Utility" && metric.name?.includes("Node"));
    assert.ok(driver, JSON.stringify(app.getAppMetrics().map(({ type, name }) => [type, name])));
    process.kill(driver.pid, "SIGKILL");
    assert.equal((await running).code, "DRIVER_EXITED");
    assert.equal(await evalOn(agent, "count.textContent", kept), "1");
  });
}
