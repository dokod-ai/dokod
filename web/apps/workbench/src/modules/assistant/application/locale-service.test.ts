import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DokodLocale } from "../../../i18n/locale.ts";
import { AssistantLocaleService, type AgreedLocale } from "./locale-service.ts";

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

/** One browser's storage, which its tabs share, and the account behind it. */
function world(account = "", stored: DokodLocale | null = null) {
  const shared = { stored, agreed: null as (AgreedLocale & { accountId: string }) | null };
  const calls: string[] = [];
  const server = { locale: account, failing: false, hold: null as Promise<void> | null };
  const answer = async (call: string, locale: () => string) => {
    calls.push(call);
    if (server.failing) throw new Error("offline");
    const reply = locale();
    await server.hold;
    return { locale: reply };
  };

  /** Opens the page: `shown` is the language it started in. */
  function tab(shown: DokodLocale, accountId = "alice") {
    const listeners = new Set<(locale: DokodLocale) => void>();
    const page = {
      shown,
      changes: 0,
      loading: null as Promise<void> | null,
      loadFails: false,
      returned: () => {},
      switches: 0,
      /** The language menu, and what the service itself calls: like `setDokodLocale`, the last switch wins. */
      async show(locale: DokodLocale) {
        const turn = ++page.switches;
        await page.loading;
        if (turn !== page.switches) return;
        if (page.loadFails) throw new Error("chunk");
        shared.stored = locale;
        page.shown = locale;
        for (const listener of listeners) listener(locale);
      },
    };
    const service = new AssistantLocaleService({
      api: {
        get: () => answer("get", () => server.locale),
        save: (locale) => answer(`save ${locale}`, () => (server.locale = locale)),
      },
      ui: {
        current: () => page.shown,
        stored: () => shared.stored,
        show: page.show,
        keep: (locale) => { shared.stored = locale; },
        onShown: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      },
      agreed: {
        read: () => (shared.agreed?.accountId === accountId ? { locale: shared.agreed.locale } : null),
        write: ({ locale }) => { shared.agreed = { accountId, locale }; },
      },
      onForeground: (returned) => { page.returned = returned; return () => { page.returned = () => {}; }; },
      changed: () => { page.changes++; },
    });
    return { page, service, listeners };
  }
  return { shared, calls, server, tab };
}

describe("AssistantLocaleService", () => {
  it("gives the account this browser's language when it has none, and keeps it here", async () => {
    const { shared, calls, server, tab } = world();
    await tab("ja").service.sync();
    assert.deepEqual(calls, ["get", "save ja"]);
    assert.equal(server.locale, "ja");
    assert.equal(shared.stored, "ja");
    assert.equal(shared.agreed?.locale, "ja");
  });

  it("takes the account's language on a new browser without reporting it back", async () => {
    const { shared, calls, tab } = world("zh-CN");
    const { page, service } = tab("en");
    await service.sync();
    assert.equal(page.shown, "zh-CN");
    assert.equal(shared.stored, "zh-CN");
    assert.equal(page.changes, 1);
    assert.deepEqual(calls, ["get"]);
  });

  it("follows a language chosen on another device, once per return", async () => {
    const { calls, server, tab } = world("zh-CN", "zh-CN");
    const { page, service } = tab("zh-CN");
    await service.sync(true);
    server.locale = "en";
    page.returned();
    await tick();
    assert.equal(page.shown, "zh-CN", "the same return is not asked twice");
    await service.sync(true);
    assert.equal(page.shown, "en");
    await service.sync(true);
    assert.equal(page.shown, "en");
    assert.equal(calls.some((call) => call.startsWith("save")), false);
  });

  it("sends a choice made offline later, even one back to the language last agreed on", async () => {
    const { server, tab } = world("zh-CN", "zh-CN");
    const { page, service } = tab("zh-CN");
    await service.sync(true);
    server.failing = true;
    await page.show("en");
    await page.show("zh-CN");
    await tick();
    server.failing = false;
    server.locale = "ja"; // The phone changed it meanwhile; the choice here is the one still to be sent.
    await service.sync(true);
    assert.equal(server.locale, "zh-CN");
    assert.equal(page.shown, "zh-CN");
  });

  it("sends a choice made offline before this browser ever reached the account", async () => {
    const { server, tab } = world("zh-CN");
    server.failing = true;
    const { page, service } = tab("en");
    await page.show("fr");
    await tick();
    server.failing = false;
    await service.sync(true);
    assert.equal(server.locale, "fr");
    assert.equal(page.shown, "fr");
  });

  it("keeps the choice made while the account was being read", async () => {
    const { server, tab } = world("zh-CN", "en");
    const { page, service } = tab("en");
    let release = () => {};
    server.hold = new Promise((resolve) => { release = resolve; });
    const run = service.sync();
    await tick();
    await page.show("ko");
    server.hold = null;
    release();
    await run;
    assert.equal(page.shown, "ko");
    assert.equal(server.locale, "ko");
  });

  it("keeps the choice made while the account's language was loading", async () => {
    const { server, tab } = world("zh-CN", "en");
    const { page, service } = tab("en");
    let release = () => {};
    page.loading = new Promise((resolve) => { release = resolve; });
    const run = service.sync();
    await tick();
    page.loading = null;
    await page.show("ko");
    release();
    await run;
    assert.equal(page.shown, "ko");
    assert.equal(server.locale, "ko");
  });

  it("does not let an older tab undo a choice made in another", async () => {
    const { server, tab } = world("zh-CN", "zh-CN");
    const [older, newer] = [tab("zh-CN"), tab("zh-CN")];
    await older.service.sync(true);
    await newer.page.show("en");
    await newer.service.sync(true);
    await older.service.sync(true);
    assert.equal(server.locale, "en");
    assert.equal(older.page.shown, "en");
    assert.equal(older.page.changes > 1, true, "texts from the server are read again there too");
  });

  it("does not undo another tab's choice with an answer read before it", async () => {
    const { server, tab } = world("zh-CN", "zh-CN");
    const [older, newer] = [tab("zh-CN"), tab("zh-CN")];
    await older.service.sync(true);
    let release = () => {};
    server.hold = new Promise((resolve) => { release = resolve; });
    const run = older.service.sync(true);
    await tick();
    server.hold = null;
    await newer.page.show("en");
    await newer.service.sync(true);
    release();
    await run;
    assert.equal(server.locale, "en");
    assert.equal(older.page.shown, "en");
  });

  it("keeps the language on screen when the account cannot be read or its texts do not load", async () => {
    const { calls, shared, server, tab } = world("zh-CN", "en");
    const { page, service } = tab("en");
    server.failing = true;
    await service.sync();
    assert.equal(page.shown, "en");
    server.failing = false;
    page.loadFails = true;
    await service.sync(true);
    assert.equal(page.shown, "en");
    assert.equal(shared.agreed, null, "nothing was agreed on");
    page.loadFails = false;
    await service.sync(true);
    assert.equal(page.shown, "zh-CN");
    assert.deepEqual(calls, ["get", "get", "get"]);
  });

});
