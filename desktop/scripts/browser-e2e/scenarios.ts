// Runs the rules that the cloud Browser follows too. @dokod/page-driver has them as data.
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { chromiumMajor } from "@dokod/page-driver";
import control from "@dokod/page-driver/scenarios/control.json" with { type: "json" };
import refusedCdp from "@dokod/page-driver/scenarios/refused-cdp.json" with { type: "json" };
import type { DesktopBrowserHost } from "../../src/browser/host.ts";

type Data = Record<string, any>;
type Expected = "ok" | "running" | { error: string; reason?: string; uncertain?: boolean } | { tabs: Record<string, Data> } | { recording: string };
type AgentStep = { agent: string; do: string; tab?: string; opens?: string; private?: boolean; reason?: string; expect: Expected };
type UserStep = { user: string; tab: string; opens?: string; refused?: string; then?: string };

const WORK = "for (let i = 0; i < 15; i++) { await page.locator('#count').click(); await new Promise(r => setTimeout(r, 100)); }";

async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await condition()) return;
    await delay(100);
  }
  assert.fail(`Not reached in 10 s: ${condition}`);
}

export async function scenarios({ test, raw, host, url, home }: {
  test: (name: string, run: () => Promise<void>) => Promise<void>;
  raw: (space: string, method: string, params?: Data, tab?: string) => Promise<Data>;
  host: DesktopBrowserHost;
  url: string;
  home: string;
}): Promise<void> {
  const contentsOf = (tab: string) => host.getTabWebContents(tab)!;
  const inPage = (tab: string, script: string): Promise<any> => contentsOf(tab).mainFrame.executeJavaScript(script);
  const tabIds = () => host.snapshot().tabs.map(({ tabId }) => tabId);

  /** A click as the user makes it, which lets the page open a tab. */
  const click = async (tab: string, id: string) => {
    host.setPanelBounds({ x: 0, y: 0, width: 900, height: 700 });
    host.setPanelVisible(true);
    host.selectTab(tab);
    const at = await inPage(tab, `(({ x, y, width, height }) => ({ x: Math.round(x + width / 2), y: Math.round(y + height / 2) }))(${id}.getBoundingClientRect())`);
    // The user clicks where the page shows the control, which may be smaller than its layout.
    const scale = (host as unknown as { tabs: Map<string, { pageScale: number }> }).tabs.get(tab)!.pageScale;
    for (const type of ["mouseDown", "mouseUp"] as const) contentsOf(tab).sendInputEvent({ x: Math.round(at.x * scale), y: Math.round(at.y * scale), type, button: "left", clickCount: 1 });
  };

  await test("rule: the page driver is made for the Chromium of this Electron", async () => {
    assert.equal(Number.parseInt(process.versions["chrome"]!, 10), chromiumMajor);
  });

  for (const { name, steps } of control as { name: string; steps: (AgentStep | UserStep)[] }[]) {
    await test(`rule: ${name}`, async () => {
      const ids: Record<string, string> = {};
      const working: Record<string, Promise<Data>> = {};

      const agentStep = async (step: AgentStep) => {
        const session = `rule-${step.agent}`;
        const tab = step.tab === undefined ? undefined : ids[step.tab];
        const script = (code: string) => raw(session, "script run", { script: code, timeout_ms: 20_000 }, tab);
        let reply: Data;
        switch (step.do) {
          case "open":
            reply = await raw(session, "tab new", { url: `${url}/rule`, ephemeral: step.private === true });
            ids[step.tab!] = reply.tab_id;
            break;
          case "popup":
            reply = await script("const [tab] = await Promise.all([page.waitForEvent('popup'), page.locator('#popup').click()]); return tab.tabId()");
            ids[step.opens!] = reply.data?.result;
            break;
          case "work":
            working[step.tab!] = script(WORK);
            await until(async () => Number(await inPage(tab!, "count.textContent")) > 0);
            assert.equal(step.expect, "running");
            return;
          case "finish": reply = await working[step.tab!]!; break;
          case "download":
            reply = await script("const file = page.waitForEvent('download'); await page.locator('#file').click(); await (await file).saveAs()");
            assert.equal(reply.data?.downloads?.length, 1, JSON.stringify(reply));
            break;
          case "script": reply = await script("return page.title()"); break;
          case "list": reply = await raw(session, "tab list"); break;
          case "claim": case "release": case "close": reply = await raw(session, `tab ${step.do}`, {}, tab); break;
          case "release_all": reply = await raw(session, "tab release", { all: true }); break;
          case "close_all": reply = await raw(session, "tab close", { owned: true }); break;
          case "handoff": reply = await raw(session, "tab handoff", { reason: step.reason ?? "Help" }, tab); break;
          case "record_start": case "record_stop":
            reply = await raw(session, "page record", { action: step.do.slice("record_".length) }, tab);
            break;
          default: assert.fail(`Unknown step: ${step.do}`);
        }
        const { expect } = step;
        if (step.do !== "download") assert.equal(reply.data?.events?.downloads, undefined, "a download of somebody else");
        if (typeof expect === "object" && "error" in expect) {
          assert.equal(reply.ok, false, JSON.stringify(reply));
          const { code, uncertain, details } = reply.error;
          assert.partialDeepStrictEqual({ error: code, uncertain, reason: details?.reason }, expect);
          return;
        }
        assert.ok(reply.ok, JSON.stringify(reply));
        if (typeof expect === "string") return;
        if ("recording" in expect) return assert.equal(reply.data.truncated_reason ?? "complete", expect.recording);
        const names = Object.fromEntries(Object.entries(ids).map(([alias, id]) => [id, alias]));
        const listed = (reply.data.tabs as Data[]).map((entry) => [names[entry.tab_id] ?? entry.tab_id, {
          control: entry.control_state,
          owned: entry.owned,
          address: "url" in entry || "title" in entry,
          ...(entry.handoff_reason ? { reason: entry.handoff_reason } : {}),
        }]);
        assert.deepEqual(Object.fromEntries(listed), expect.tabs);
      };

      /** Gives a tab back. ipc.ts then asks Server, and ends the work on the tab when the conversation cannot go on. */
      const handBack = async (tab: string, { refused, then = "continued" }: UserStep) => {
        let answer = await host.humanHandback(tab);
        // A busy computer may not run the page within the time that a handback waits. The user then presses the button again.
        for (let i = 0; i < 5 && !refused && !answer.ok; i++) answer = await host.humanHandback(tab);
        assert.equal(answer.ok ? undefined : answer.reason, refused);
        if (!answer.ok) return;
        assert.deepEqual([answer.event?.controllerId, answer.event?.tabId], ["rule-one", tab]);
        if (then === "taken_again") host.humanTakeover(tab);
        if (then === "continued" || then === "not_notified") return;
        const ended = { thread_ended: { tabClosed: false }, tab_closed: { tabClosed: true }, taken_again: null }[then];
        assert.notEqual(ended, undefined, `Unknown outcome: ${then}`);
        assert.deepEqual(await host.endAfterHandback(answer.event!), ended);
      };

      const userStep = async (step: UserStep) => {
        const tab = ids[step.tab]!;
        switch (step.user) {
          case "open":
            ids[step.tab] = host.openUserTab(`${url}/rule`);
            return until(() => contentsOf(ids[step.tab]!).getTitle() === "Rule");
          case "popup": {
            const before = tabIds();
            await click(tab, "popup");
            await until(() => host.snapshot().tabs.some(({ tabId, title }) => !before.includes(tabId) && title === "item1"));
            ids[step.opens!] = tabIds().find((id) => !before.includes(id))!;
            return;
          }
          case "download": {
            const folder = join(home, "Downloads");
            const before = (await readdir(folder)).length;
            await click(tab, "file");
            return until(async () => (await readdir(folder)).length > before);
          }
          case "open_dialog": {
            // With a debugger there is no window of the system, and the page waits all the same.
            const { debugger: cdp } = contentsOf(tab);
            if (!cdp.isAttached()) cdp.attach("1.3");
            await cdp.sendCommand("Page.enable");
            const opened = new Promise<void>((resolve) => cdp.on("message", (_event, method) => { if (method === "Page.javascriptDialogOpening") resolve(); }));
            await inPage(tab, "void setTimeout(() => alert('Sure?'), 0)");
            return opened;
          }
          case "close_dialog": {
            const { debugger: cdp } = contentsOf(tab);
            await cdp.sendCommand("Page.handleJavaScriptDialog", { accept: true });
            return void (await cdp.sendCommand("Page.disable"));
          }
          case "takeover": return assert.equal(host.humanTakeover(tab), true);
          case "handback": return handBack(tab, step);
          case "end": return assert.equal(await host.humanEndAgentControl(tab), true);
          case "type_password": return void (await inPage(tab, "secret.value = 'hunter2'"));
          case "pause": return void (await delay(3_100));
          default: assert.fail(`Unknown step: ${step.user}`);
        }
      };

      try {
        for (const [index, step] of steps.entries()) {
          try {
            await ("agent" in step ? agentStep(step) : userStep(step));
          } catch (error) {
            throw new Error(`Step ${index + 1}, ${JSON.stringify(step)}`, { cause: error });
          }
        }
      } finally {
        host.setPanelVisible(false);
      }
    });
  }

  await test("rule: scripts cannot send the CDP commands that reach past their tab", async () => {
    const other = (await raw("rule-other", "tab new", { url: `${url}/item1` })).tab_id;
    const { targetInfo } = await contentsOf(other).debugger.sendCommand("Target.getTargetInfo") as Data;
    const tab = (await raw("rule-cdp", "tab new", { url: `${url}/rule` })).tab_id;
    const commands = JSON.stringify(refusedCdp).replaceAll("$OTHER_TARGET", targetInfo.targetId);
    const reply = await raw("rule-cdp", "script run", { timeout_ms: 20_000, script: `
      const cdp = await context.newCDPSession(page);
      const answers = [];
      for (const { method, params } of ${commands}) answers.push([method, await cdp.send(method, params).then(() => "It worked.", error => error.message)]);
      return answers;` }, tab);
    assert.ok(reply.ok, JSON.stringify(reply));
    // Chromium says something else about the commands that get to it.
    const refused = /is not allowed|only http and https addresses are allowed/;
    assert.deepEqual((reply.data.result as string[][]).filter(([, answer]) => !refused.test(answer!)), []);
  });
}
