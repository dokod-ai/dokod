import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it, type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) {
      return { url: "data:text/javascript,export function t(key){return key;}", shortCircuit: true };
    }
    if (/^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const { READ_POSITION_REPORT_DELAY_MS, ReadPositionSync } = await import("./readPositionSync.ts");

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const reports: Array<[threadId: string, ordinal: string, keepalive: boolean | undefined]> = [];
  const lifetime = new AbortController();
  let online = true;
  let read!: (threadId: string, ordinal: number, serverOrdinal?: number) => void;
  let foreground!: (visible: boolean) => void;
  let hide!: () => void;
  const signals: AbortSignal[] = [];
  let subscribed = true;
  new ReadPositionSync(
    {
      reportReadPosition: async (threadId, ordinal, signal, options) => {
        signals.push(signal);
        reports.push([threadId, ordinal, options?.keepalive]);
        if (!online) throw new Error("offline");
      },
    },
    lifetime.signal,
    {
      onForeground: (changed) => { foreground = changed; return () => undefined; },
      onPageHide: (hidden) => { hide = hidden; return () => undefined; },
    },
    { subscribeReadPosition: (listener) => { read = listener; return () => { subscribed = false; }; } },
  );
  return {
    reports, signals, lifetime, read, foreground, hide,
    setOnline: (value: boolean) => { online = value; },
    isSubscribed: () => subscribed,
    async wait() {
      t.mock.timers.tick(READ_POSITION_REPORT_DELAY_MS);
      await new Promise<void>((resolve) => setImmediate(resolve));
    },
  };
}

describe("ReadPositionSync", () => {
  it("sends one report per conversation for what was read meanwhile", async (t) => {
    const page = setup(t);
    page.read("a", 3);
    page.read("a", 4);
    page.read("b", 9);
    assert.deepEqual(page.reports, []);
    await page.wait();
    assert.deepEqual(page.reports, [["a", "4", false], ["b", "9", false]]);
    page.read("a", 4);
    await page.wait();
    assert.equal(page.reports.length, 2);
  });

  it("stays quiet when the server already has the position", async (t) => {
    const page = setup(t);
    page.read("a", 7, 7);
    page.read("b", 0, 0);
    await page.wait();
    assert.deepEqual(page.reports, []);
  });

  it("reports what this device had read before the server knew", async (t) => {
    const page = setup(t);
    page.read("a", 7);
    await page.wait();
    assert.deepEqual(page.reports, [["a", "7", false]]);
  });

  it("reports at once when the page is hidden", (t) => {
    const page = setup(t);
    page.read("a", 5);
    page.foreground(false);
    assert.deepEqual(page.reports, [["a", "5", true]]);
  });

  it("lets the last report outlive the account when a visible tab closes", (t) => {
    const page = setup(t);
    page.read("a", 5);
    page.hide();
    page.lifetime.abort();
    assert.deepEqual(page.reports, [["a", "5", true]]);
    assert.equal(page.signals[0]!.aborted, false);
  });

  it("reports that nothing was read yet, once", async (t) => {
    const page = setup(t);
    page.read("a", 0);
    await page.wait();
    page.read("a", 0);
    await page.wait();
    assert.deepEqual(page.reports, [["a", "0", false]]);
  });

  it("reports again when the conversation is next read after a failure", async (t) => {
    const page = setup(t);
    page.setOnline(false);
    page.read("a", 5);
    await page.wait();
    await page.wait();
    assert.equal(page.reports.length, 1);
    page.setOnline(true);
    page.read("a", 5, 2);
    await page.wait();
    assert.deepEqual(page.reports.slice(1), [["a", "5", false]]);
  });

  it("sends nothing once the account is closed", async (t) => {
    const page = setup(t);
    page.read("a", 5);
    page.lifetime.abort();
    await page.wait();
    assert.deepEqual(page.reports, []);
    assert.equal(page.isSubscribed(), false);
  });
});
