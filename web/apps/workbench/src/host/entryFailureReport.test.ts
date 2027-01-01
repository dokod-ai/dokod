import "../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { JSDOM } from "jsdom";
import { BOOT_REPORT_SCRIPT_ID, extractInlineExecutableScripts } from "../../boot/inlineBootPrefetch.mjs";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) {
      return { url: "data:text/javascript,export function t(k){return k}", shortCircuit: true };
    }
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier)) {
      const base = new URL(specifier, context.parentURL).href;
      const file = [`${base}.ts`, `${base}/index.ts`].find((candidate) => existsSync(new URL(candidate)));
      if (file) return { url: file, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { bootSurface } = await import("../shared/telemetry/index.ts");
const { createWebAnalytics } = await import("../shared/telemetry/analytics.ts");

const SCRIPT = extractInlineExecutableScripts(readFileSync(new URL("../../index.html", import.meta.url), "utf8"))
  .find(({ id }) => id === BOOT_REPORT_SCRIPT_ID)!.body;
const dataFinder = { appId: 1234, channelDomain: "https://analytics.example", environment: "test" };
const ENTRY = "/assets/index-abc.js";

interface Sent {
  readonly url: string;
  readonly init: RequestInit;
  readonly user: Record<string, string>;
  readonly header: Record<string, unknown>;
  readonly event: string;
  readonly params: Record<string, unknown>;
}

function openPage(path = "/", { config = { dataFinder } as object, resources = [] as object[], cookie = "" } = {}) {
  const { window } = new JSDOM(
    `<!doctype html><head><script type="application/json" id="dokod-web-config">${JSON.stringify(config)}</script></head><body></body>`,
    { url: `https://app.dokod.ai${path}`, runScripts: "outside-only" },
  );
  if (cookie) window.document.cookie = cookie;
  const sent: Sent[] = [];
  const fetch = async (url: string, init: RequestInit = {}) => {
    if (url.startsWith(dataFinder.channelDomain)) {
      const [{ events: [{ event, params }], user, header }] = JSON.parse(String(init.body));
      sent.push({ url, init, user, header, event, params: JSON.parse(params) });
    }
    return { status: 200, json: async () => ({ e: 0 }) };
  };
  Object.defineProperty(window, "fetch", { value: fetch });
  Object.defineProperty(window, "performance", {
    value: {
      now: () => 1_500.4,
      getEntriesByType: (type: string) =>
        type === "navigation" ? [{ requestStart: 30.2, responseStart: 80.4, type: "navigate" }] : resources,
    },
  });
  window.eval(SCRIPT);
  // The browser reads the entry's tag after the inline script has run.
  const entry = window.document.createElement("script");
  entry.type = "module";
  entry.setAttribute("src", ENTRY);
  window.document.head.append(entry);
  return {
    window,
    sent,
    entryFails: () => entry.dispatchEvent(new window.Event("error")),
    throws: (error: Error, filename: string) => window.dispatchEvent(new window.ErrorEvent("error", { error, filename })),
    leave: () => window.dispatchEvent(new window.Event("pagehide")),
  };
}

describe("startups whose entry script never runs", () => {
  it("reports an entry that did not load once, with the status the server refused a file with", () => {
    const page = openPage("/drive", {
      resources: [
        { name: "https://app.dokod.ai/v1/account", responseStatus: 401 },
        { name: "https://app.dokod.ai/assets/vendor-1.js", responseStatus: 404 },
      ],
    });
    page.entryFails();
    page.leave();
    assert.equal(page.sent.length, 1);
    const { event, params } = page.sent[0]!;
    const { event_id, ...rest } = params;
    assert.equal(event, "dokod.web.boot");
    assert.ok(event_id);
    assert.deepEqual(rest, {
      outcome: "error",
      surface: "assets",
      request_ms: 30,
      html_ms: 80,
      navigation_type: "navigate",
      was_hidden: false,
      error_stage: "entry_load",
      error_code: "http_404",
      error_ms: 1_500,
      event_source: "web",
      shell_kind: "web",
      web_build: "index-abc.js",
      environment: "test",
      auth_state: "unknown",
    });
  });

  it("reports start code that breaks by the error's name only, and no one else's errors", () => {
    const page = openPage();
    page.window.document.head.append(page.window.document.createElement("link"));
    page.window.document.querySelector("link")!.dispatchEvent(new page.window.Event("error"));
    page.throws(new Error("extension"), "chrome-extension://abc/inject.js");
    page.throws(new Error("third party"), "https://static.example/beacon.js");
    assert.equal(page.sent.length, 0);
    page.throws(new SyntaxError("secret text"), "https://app.dokod.ai/assets/vendor-1.js");
    const { outcome, error_stage, error_code } = page.sent[0]!.params;
    assert.deepEqual([outcome, error_stage, error_code], ["error", "entry_run", "syntaxerror"]);
    assert.doesNotMatch(JSON.stringify(page.sent), /secret/);
  });

  it("reports leaving before the entry runs as abandoned", () => {
    const page = openPage();
    page.leave();
    const { outcome, abandoned_ms } = page.sent[0]!.params;
    assert.deepEqual([outcome, abandoned_ms], ["abandoned", 1_500]);
  });

  it("leaves everything to the app once the entry runs, and does nothing without DataFinder", () => {
    const started = openPage();
    started.window.__dokodBootAppSignal = true;
    const unconfigured = openPage("/", { config: {} });
    for (const page of [started, unconfigured]) {
      page.entryFails();
      page.throws(new Error("later"), "https://app.dokod.ai/assets/index-abc.js");
      page.leave();
      assert.equal(page.sent.length, 0);
    }
    assert.equal(unconfigured.window.document.cookie, "");
  });

  it("names the opened page as the app does", () => {
    const queries = [
      "", "?view=transcript&thread=t-1", "?assistantSettings=channels", "?assistantSettings=%20IM%20", "?assistantSettings=memory",
      "?checkout=success&orderNo=1", "?checkout=paid", "?billingPortalReturn=1",
    ];
    const paths = [
      "/", "/activity", "/tasks", "/tasks/", "/tasks/x", "/drive", "/drive/", "/drive/folder/1", "/usage", "/usage/x", "/computers",
      "/computers/x", "/workspaces", "/channels", "/extensions", "/extensions/skills", "/automations", "/auth-popup/start",
      "/ui-showcase", "/unknown", "/constructor", "/workbenches",
    ];
    for (const path of paths.flatMap((path) => [path, `/workbench${path}`]).concat("/workbench")) {
      for (const query of queries) {
        const page = openPage(path + query);
        page.leave();
        assert.equal(page.sent[0]?.params.surface ?? null, bootSurface(path, query), path + query);
      }
    }
  });

  it("counts as the same visitor, application and kind of event as the app's own report", async () => {
    const inline = openPage();
    inline.leave();
    const [webIdCookie] = inline.window.document.cookie.match(/dokod_web_id=\d{19}/)!;
    const app = openPage("/", { cookie: `${webIdCookie}; domain=.dokod.ai` });
    const names = ["window", "document"] as const;
    const originals = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
    for (const [name, value] of Object.entries({ window: app.window, document: app.window.document })) {
      Object.defineProperty(globalThis, name, { configurable: true, value });
    }
    try {
      const analytics = createWebAnalytics({ webBuild: "index-abc.js", fetcher: app.window.fetch as never });
      analytics.flushOnLeave();
      analytics.track("dokod.web.boot");
      app.window.__dokodBootAppSignal = true;
      app.leave();
    } finally {
      names.forEach((name, index) => Object.defineProperty(globalThis, name, originals[index] ?? { configurable: true, value: undefined }));
    }
    const [own, reported] = [app.sent[0]!, inline.sent[0]!];
    assert.deepEqual([reported.url, reported.user, reported.header], [own.url, own.user, own.header]);
    assert.equal(reported.init.credentials, own.init.credentials);
    for (const [name, value] of Object.entries(own.params)) {
      if (name !== "event_id") assert.equal(reported.params[name], value, name);
    }

    const returning = openPage("/", { cookie: `${webIdCookie}; domain=.dokod.ai` });
    returning.leave();
    assert.equal(`dokod_web_id=${returning.sent[0]!.user.web_id}`, webIdCookie);
  });
});
