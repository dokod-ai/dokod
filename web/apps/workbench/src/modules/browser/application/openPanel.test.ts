import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { JSDOM } from "jsdom";

import type { ICompanionSidebar } from "../../companion-sidebar/contract";
import { deliveredPageFromLink } from "../contract.ts";
import {
  blankLinkIntent,
  desktopBrowserUrl,
  openCloudBrowserLink,
  openDesktopBrowserPanel,
  openDesktopBrowserTab,
  opensInSystemBrowser,
} from "./openPanel.ts";

const APP_ORIGIN = "https://dokod.ai";

function shellWindow(bridge: unknown): void {
  (globalThis as { window?: unknown }).window = bridge
    ? { dokodDesktop: { browserPanel: bridge } }
    : { dokodDesktop: {} };
}

function appLocation(origin: string | null): void {
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    writable: true,
    value: origin === null ? undefined : { origin },
  });
}

function sidebar(opens: boolean) {
  const calls: Array<{ scopeKey: string; content: { kind: string; key: string; payload: unknown } }> = [];
  const service = {
    open(scopeKey: string, content: { kind: string; key: string; payload: unknown }) {
      calls.push({ scopeKey, content });
      return opens;
    },
  } as unknown as ICompanionSidebar;
  return { service, calls };
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { location?: unknown }).location;
});

it("keeps the addresses a panel may show and refuses the rest", () => {
  appLocation(APP_ORIGIN);
  assert.equal(desktopBrowserUrl("https://github.com/acme/repo/pull/2570"), "https://github.com/acme/repo/pull/2570");
  assert.equal(desktopBrowserUrl("http://localhost:14523/"), "http://localhost:14523/");
  assert.equal(desktopBrowserUrl("http://LOCALHOST:5173/app?a=1"), "http://localhost:5173/app?a=1");
  assert.equal(desktopBrowserUrl("http://127.0.0.1:3000/dashboard"), "http://127.0.0.1:3000/dashboard");
  assert.equal(desktopBrowserUrl("http://[::1]:8080/"), "http://[::1]:8080/");
  assert.equal(desktopBrowserUrl("not a url"), null);
  assert.equal(desktopBrowserUrl("http://example.com/"), null);
  assert.equal(desktopBrowserUrl("http://localhost.evil.com/"), null);
  assert.equal(desktopBrowserUrl("http://127.0.0.1.evil.com/"), null);
  assert.equal(desktopBrowserUrl("http://user:secret@localhost:3000/"), null);
  assert.equal(desktopBrowserUrl("mailto:dev@example.com"), null);
  assert.equal(desktopBrowserUrl("https://user:secret@example.com/"), null);
});

it("keeps the app's own origin in a real browser", () => {
  appLocation(APP_ORIGIN);
  assert.equal(desktopBrowserUrl("https://dokod.ai/workbench/"), null);
  assert.equal(desktopBrowserUrl("https://dokod.ai:8443/workbench/"), "https://dokod.ai:8443/workbench/");
  appLocation("http://localhost:3000");
  assert.equal(desktopBrowserUrl("http://localhost:3000/workbench/"), null);
  assert.equal(desktopBrowserUrl("http://localhost:14523/"), "http://localhost:14523/");
  appLocation(null);
  assert.equal(desktopBrowserUrl("https://dokod.ai/workbench/"), "https://dokod.ai/workbench/");
});

it("does nothing where no panel can exist", () => {
  appLocation(APP_ORIGIN);
  const { service, calls } = sidebar(true);
  shellWindow(undefined);
  assert.equal(openDesktopBrowserPanel(service, "scope-1", "https://github.com/"), false);
  shellWindow({ setBounds: () => {} });
  assert.equal(openDesktopBrowserPanel(service, null, "https://github.com/"), false);
  assert.equal(openDesktopBrowserPanel(service, "scope-1", "https://dokod.ai/workbench/"), false);
  assert.deepEqual(calls, []);
});

it("asks the panel for the page and reports whether the sidebar took it", () => {
  appLocation(APP_ORIGIN);
  shellWindow({ setBounds: () => {} });
  const accepted = sidebar(true);
  assert.equal(openDesktopBrowserPanel(accepted.service, "scope-1", "https://github.com/acme/repo"), true);
  assert.equal(openDesktopBrowserPanel(accepted.service, "scope-1", "https://github.com/acme/repo"), true);
  const payloads = accepted.calls.map(({ scopeKey, content }) => {
    assert.deepEqual([scopeKey, content.kind, content.key], ["scope-1", "desktop-browser", "panel"]);
    return content.payload as { url: string; request: number };
  });
  assert.deepEqual(payloads.map(({ url }) => url), Array(2).fill("https://github.com/acme/repo"));
  assert.notEqual(payloads[0]!.request, payloads[1]!.request);

  const refused = sidebar(false);
  assert.equal(openDesktopBrowserPanel(refused.service, "scope-1", "https://github.com/"), false);
});

const delivered = (facts: Record<string, string>) =>
  `${APP_ORIGIN}/browser/live?context=c1&tab=t1#${new URLSearchParams({
    page: "https://app.live.test/a?b=1", proxy: "p1", workspace: "w1", domains: "*.live.test,cdn.test", ...facts,
  })}`;
const page = { url: "https://app.live.test/a?b=1", proxyId: "p1", domains: ["*.live.test", "cdn.test"] };

it("opens a delivered page in the desktop client, and its cloud tab everywhere else", async () => {
  appLocation(APP_ORIGIN);
  const cloudTab = { scopeKey: "scope-1", content: { kind: "cloud-browser-tab", key: "t1", payload: { tabId: "t1", contextId: "c1" }, tabbed: true } };
  for (const bridge of [undefined, { setBounds: () => {} }]) {
    shellWindow(bridge);
    const { service, calls } = sidebar(true);
    assert.equal(openDesktopBrowserPanel(service, "scope-1", delivered({})), true);
    assert.deepEqual(calls, [cloudTab]);
  }

  const asked: unknown[] = [];
  shellWindow({ setBounds: () => {}, openDeliveredPage: async (wanted: unknown) => (asked.push(wanted), { ok: true }) });
  const desktop = sidebar(true);
  assert.equal(openDesktopBrowserPanel(desktop.service, "scope-1", delivered({})), true);
  assert.deepEqual(desktop.calls, [], "the panel waits for the page");
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(asked, [page]);
  assert.deepEqual(desktop.calls, [{ scopeKey: "scope-1", content: { kind: "desktop-browser", key: "panel", payload: {}, tabbed: true } }]);
});

it("replaces a blank with a delivered page only after the desktop accepts the proxy", async () => {
  appLocation(APP_ORIGIN);
  const accepted = Promise.withResolvers<{ ok: boolean }>();
  const asked: unknown[] = [];
  shellWindow({ setBounds: () => {}, openDeliveredPage: (wanted: unknown) => {
    asked.push(wanted);
    return accepted.promise;
  } });
  const kinds: string[] = [];
  const replace = (content: { kind: string }) => {
    kinds.push(content.kind);
    return true;
  };
  assert.equal(openCloudBrowserLink("https://example.com", replace), false);
  assert.equal(openCloudBrowserLink(delivered({}), replace), true);
  assert.deepEqual(asked, [page]);
  assert.deepEqual(kinds, []);
  accepted.resolve({ ok: true });
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(kinds, ["desktop-browser"]);
  assert.equal(openCloudBrowserLink(APP_ORIGIN + "/browser/live?context=c1&tab=t2", replace), true);
  assert.deepEqual(kinds, ["desktop-browser", "cloud-browser-tab"]);
});

it("does not take a link for a delivered page whose address its domains do not cover", () => {
  const read = (facts: Record<string, string>) => deliveredPageFromLink(delivered(facts), APP_ORIGIN);
  assert.deepEqual(read({}), { ...page, workspaceId: "w1" });
  assert.equal(read({ page: "https://live.test/" })?.url, "https://live.test/");
  for (const facts of [
    { page: "https://evil.test/" }, { page: "https://notlive.test/" }, { page: "javascript:alert(1)" },
    { page: "https://user:secret@app.live.test/" }, { page: "" }, { proxy: "" }, { domains: "" },
  ]) assert.equal(read(facts), null, JSON.stringify(facts));
  assert.equal(deliveredPageFromLink(delivered({}), "https://elsewhere.test"), null);
});

it("sends authorization links to the system browser and keeps the rest", () => {
  appLocation(APP_ORIGIN);
  // A provider's sign-in page needs the session the person already has in their
  // own browser; the panel's session partition never shares it.
  assert.equal(
    blankLinkIntent("https://accounts.feishu.cn/oauth/authorize?x=1", { external: true }),
    "external",
  );
  assert.equal(blankLinkIntent("https://t.me/botfather", { external: true }), "external");
  // The marker outranks the panel even for an address the panel could show.
  assert.equal(blankLinkIntent("https://github.com/", { external: true }), "external");
  // Downloads and non-panel addresses keep the browser's own default.
  assert.equal(blankLinkIntent("https://github.com/", { download: true }), "default");
  assert.equal(blankLinkIntent("mailto:dev@example.com"), "default");
  assert.equal(blankLinkIntent(null), "default");
  assert.equal(blankLinkIntent("https://github.com/acme/repo"), "panel");
});

it("sends marked links and links inside a modal dialog to the system browser", () => {
  const anchor = (html: string): Element => new JSDOM(html).window.document.querySelector("a")!;
  assert.equal(opensInSystemBrowser(anchor('<a href="https://x.test" data-open-external></a>')), true);
  // The panel would open behind the dialog's backdrop, out of reach.
  assert.equal(
    opensInSystemBrowser(anchor('<div role="dialog" data-modal="true"><a href="https://x.test"></a></div>')),
    true,
  );
  // A side drawer has no backdrop, so the panel beside it stays usable.
  assert.equal(
    opensInSystemBrowser(anchor('<div role="dialog" data-modal="false"><a href="https://x.test"></a></div>')),
    false,
  );
  assert.equal(opensInSystemBrowser(anchor('<a href="https://x.test"></a>')), false);
});

it("selects the target tab and opens the desktop browser panel", () => {
  const selected: string[] = [];
  shellWindow({
    setBounds: () => {},
    selectTab: async (tabId: string) => {
      selected.push(tabId);
      return true;
    },
  });
  const target = sidebar(true);
  assert.equal(openDesktopBrowserTab(target.service, "scope-1", "tab-handoff-1"), true);
  assert.deepEqual(selected, ["tab-handoff-1"]);
  assert.deepEqual(target.calls, [
    {
      scopeKey: "scope-1",
      content: { kind: "desktop-browser", key: "panel", payload: {}, tabbed: true },
    },
  ]);
  assert.equal(openDesktopBrowserTab(target.service, null, "tab-handoff-1"), false);
});
