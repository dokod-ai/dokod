import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTelemetryReporter, createWebId, isWebId, parseDataFinderConfig } from "@dokod/telemetry";

const ACCEPTED = { status: 200, json: async () => ({ e: 0, message: "success" }) };
const refusedWith = (status) => ({ status, json: async () => ({ e: 1, message: "refused" }) });

/** Decodes each `/list` request into who it is for and its events. */
function makeFakeFetch(responder) {
  const requests = [];
  const fetcher = async (input, init) => {
    const [batch, ...rest] = JSON.parse(init.body);
    assert.equal(rest.length, 0);
    const request = {
      url: input,
      init,
      user: batch.user,
      header: batch.header,
      events: batch.events.map((event) => ({ ...event, params: JSON.parse(event.params) })),
    };
    requests.push(request);
    return responder ? responder(request, requests.length) : ACCEPTED;
  };
  return { fetcher, requests };
}

const names = (request) => request.events.map((event) => event.event);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const WEB_ID = "7000000000000000001";
const CONFIG = parseDataFinderConfig({
  appId: 1234,
  channelDomain: "https://analytics.example",
  environment: "production",
});

describe("parseDataFinderConfig", () => {
  it("accepts a numeric application at an HTTPS origin and rejects everything else", () => {
    assert.deepEqual(CONFIG, {
      appId: 1234,
      channelDomain: "https://analytics.example",
      environment: "production",
    });
    const valid = { appId: 1234, channelDomain: "https://analytics.example" };
    for (const raw of [
      null,
      {},
      { ...valid, enabled: false },
      { ...valid, appId: "1234" },
      { ...valid, appId: 0 },
      { ...valid, appId: 1.5 },
      { ...valid, channelDomain: "http://analytics.example" },
      { ...valid, channelDomain: "https://analytics.example/path" },
      { ...valid, channelDomain: "https://user:pass@analytics.example" },
    ]) {
      assert.equal(parseDataFinderConfig(raw), null, JSON.stringify(raw));
    }
  });
});

describe("web id", () => {
  it("is purely numeric and fits a signed 64-bit integer", () => {
    for (let round = 0; round < 200; round += 1) {
      const id = createWebId();
      assert.equal(isWebId(id), true, id);
      assert.ok(BigInt(id) < 2n ** 63n, id);
    }
    for (const value of [undefined, "", "123", "0000000000000000001", "9999999999999999999", `${WEB_ID}0`, "7f00000000000000001"]) {
      assert.equal(isWebId(value), false, String(value));
    }
  });
});

describe("TelemetryReporter", () => {
  it("keeps the web_id while the user changes from visitor to account and back", async () => {
    const { fetcher, requests } = makeFakeFetch();
    const reporter = createTelemetryReporter({ fetcher, now: () => 1_730_000_000_000, randomUUID: () => "evt" });

    reporter.activate({ webId: WEB_ID, config: CONFIG });
    reporter.track("page.visit");
    reporter.activate({ webId: WEB_ID, accountId: "acct-1", config: CONFIG });
    reporter.track("page.use", { n: 1 });
    reporter.activate({ webId: WEB_ID, config: CONFIG });
    reporter.track("page.left");
    await reporter.close();

    assert.deepEqual(requests.map((request) => [request.user, names(request)]), [
      [{ user_unique_id: WEB_ID, web_id: WEB_ID }, ["page.visit"]],
      [{ user_unique_id: "acct-1", web_id: WEB_ID }, ["page.use"]],
      [{ user_unique_id: WEB_ID, web_id: WEB_ID }, ["page.left"]],
    ]);
    const [visit, use] = requests;
    assert.equal(visit.url, "https://analytics.example/list");
    assert.deepEqual(visit.header, { app_id: 1234 });
    assert.deepEqual(visit.events[0], {
      event: "page.visit",
      local_time_ms: 1_730_000_000_000,
      params: { environment: "production", event_id: "evt" },
    });
    assert.deepEqual(use.events[0].params, { n: 1, environment: "production", event_id: "evt", account_id: "acct-1" });
  });

  it("sends only headers DataFinder's CORS policy allows from a browser", async () => {
    const { fetcher, requests } = makeFakeFetch();
    const reporter = createTelemetryReporter({ fetcher });
    reporter.activate({ webId: WEB_ID, config: CONFIG });
    reporter.track("ev");
    await reporter.close();
    assert.deepEqual(requests[0].init.headers, { "Content-Type": "application/json" });
  });

  it("buffers events until the identity is known, keeping when they happened", async () => {
    let clock = 1_000;
    const { fetcher, requests } = makeFakeFetch();
    const reporter = createTelemetryReporter({
      fetcher,
      now: () => clock,
      maxPendingBufferSize: 2,
      commonProperties: { app_version: "1.2.3" },
    });
    reporter.track("step.1");
    clock = 2_000;
    reporter.track("step.2", {}, { occurredAtMs: 1_500 });
    reporter.track("step.over_cap");
    reporter.setCommonProperties({ client_os: "macos" });
    assert.equal(reporter.isActive(), false);
    assert.equal(
      reporter.activate({ webId: WEB_ID, accountId: "acct-1", config: CONFIG, commonProperties: { client_platform: "desktop" } }),
      true,
    );
    clock = 3_000;
    reporter.track("step.3");
    await reporter.close();

    assert.deepEqual(
      requests[0].events.map((event) => [event.event, event.local_time_ms]),
      [["step.1", 1_000], ["step.2", 1_500], ["step.3", 3_000]],
    );
    const { app_version, client_os, client_platform, account_id } = requests[0].events[0].params;
    assert.deepEqual([app_version, client_os, client_platform, account_id], ["1.2.3", "macos", "desktop", "acct-1"]);
  });

  it("lets no event override a common property or forge a reserved one", async () => {
    const dropped = [];
    const { fetcher, requests } = makeFakeFetch();
    const reporter = createTelemetryReporter({
      fetcher,
      randomUUID: () => "evt",
      commonProperties: { client_platform: "web" },
      onReservedKeyDropped: (key) => dropped.push(key),
    });
    reporter.activate({ webId: WEB_ID, accountId: "acct-1", config: CONFIG });
    reporter.track("ev", {
      environment: "forged",
      client_platform: "forged",
      account_id: "forged",
      web_id: "forged",
      $secret: "forged",
      note: "  trimmed  ",
      blank: "   ",
      nan: Number.NaN,
    });
    await reporter.close();
    assert.deepEqual(requests[0].events[0].params, {
      note: "trimmed",
      client_platform: "web",
      environment: "production",
      event_id: "evt",
      account_id: "acct-1",
    });
    assert.deepEqual(dropped, ["account_id", "web_id", "$secret"]);
  });

  it("reports nothing without a config or after deactivate, and is permanently closed by dispose", async () => {
    const { fetcher, requests } = makeFakeFetch();
    const reporter = createTelemetryReporter({ fetcher });
    reporter.track("before");
    assert.equal(reporter.activate({ webId: WEB_ID, config: null }), false);
    reporter.track("while_disabled");
    reporter.activate({ webId: WEB_ID, config: CONFIG });
    await reporter.deactivate();
    reporter.track("while_inactive");
    assert.equal(requests.length, 0);

    reporter.activate({ webId: WEB_ID, config: CONFIG });
    reporter.track("last");
    assert.equal(reporter.dispose.length, 0);
    assert.equal(reporter.dispose(), undefined);
    assert.equal(reporter.isActive(), false);
    assert.equal(reporter.activate({ webId: WEB_ID, config: CONFIG }), false);
    reporter.track("after_dispose");
    await reporter.close();
    assert.deepEqual(requests.map(names), [["last"]]);
  });

  it("waits for requests under way when it stops", async () => {
    const gate = Promise.withResolvers();
    const { fetcher } = makeFakeFetch(() => gate.promise);
    const reporter = createTelemetryReporter({ fetcher });
    reporter.activate({ webId: WEB_ID, config: CONFIG });
    reporter.track("ev");
    let stopped = false;
    const stopping = reporter.deactivate().then(() => { stopped = true; });
    await wait(5);
    assert.equal(stopped, false);
    gate.resolve(ACCEPTED);
    await stopping;
    assert.equal(stopped, true);
  });

  it("uses the host's fetch options, and keepalive only when asked", async () => {
    const { fetcher, requests } = makeFakeFetch();
    const reporter = createTelemetryReporter({
      fetcher,
      mode: "cors",
      credentials: "omit",
      defaultFlushOptions: { keepalive: true },
    });
    reporter.activate({ webId: WEB_ID, config: CONFIG });
    reporter.track("ev.1");
    await reporter.flush();
    reporter.track("ev.2");
    await reporter.close();
    assert.deepEqual(
      requests.map(({ init }) => [init.mode, init.credentials, init.keepalive]),
      [["cors", "omit", undefined], ["cors", "omit", true]],
    );
  });

  it("retries network errors, 429 and 5xx with the same event_id", async () => {
    const failures = [];
    const { fetcher, requests } = makeFakeFetch((_request, attempt) => {
      if (attempt === 1) throw new Error("network down");
      return attempt === 2 ? refusedWith(429) : attempt === 3 ? refusedWith(503) : ACCEPTED;
    });
    const reporter = createTelemetryReporter({
      fetcher,
      initialRetryDelayMs: 2,
      onDeliveryFailed: (reason) => failures.push(reason),
    });
    reporter.activate({ webId: WEB_ID, config: CONFIG });
    reporter.track("ev");
    await reporter.flush();
    await wait(60);
    assert.equal(requests.length, 4);
    assert.equal(new Set(requests.map((request) => request.events[0].params.event_id)).size, 1);
    assert.deepEqual(failures, []);
    await reporter.close();
    assert.equal(requests.length, 4);
  });

  it("sends a batch that is waiting for its retry when it flushes or closes", async () => {
    const { fetcher, requests } = makeFakeFetch((_request, attempt) => (attempt < 3 ? refusedWith(503) : ACCEPTED));
    const reporter = createTelemetryReporter({ fetcher, initialRetryDelayMs: 60_000 });
    reporter.activate({ webId: WEB_ID, config: CONFIG });
    reporter.track("ev");
    await reporter.flush();
    assert.equal(requests.length, 1);
    await reporter.flush();
    assert.equal(requests.length, 2);
    await reporter.close();
    assert.deepEqual(requests.map(names), [["ev"], ["ev"], ["ev"]]);
  });

  it("does not retry a refused batch, and says so even when the HTTP status is 200", async () => {
    for (const status of [200, 400]) {
      const failures = [];
      const { fetcher, requests } = makeFakeFetch(() => refusedWith(status));
      const reporter = createTelemetryReporter({
        fetcher,
        initialRetryDelayMs: 1,
        onDeliveryFailed: (reason, count) => failures.push([reason, count]),
      });
      reporter.activate({ webId: WEB_ID, config: CONFIG });
      reporter.track("ev.1");
      reporter.track("ev.2");
      await reporter.flush();
      await wait(20);
      assert.equal(requests.length, 1);
      assert.deepEqual(failures, [["refused", 2]]);
      await reporter.close();
    }
  });

  it("holds a bounded number of events while the network hangs, then accepts more", async () => {
    const gate = Promise.withResolvers();
    const { fetcher, requests } = makeFakeFetch(() => gate.promise);
    const reporter = createTelemetryReporter({ fetcher, maxQueueSize: 20, flushBatchSize: 10 });
    reporter.activate({ webId: WEB_ID, config: CONFIG });
    for (let index = 0; index < 100; index += 1) reporter.track("ev");
    assert.equal(requests.length, 2);
    gate.resolve(ACCEPTED);
    await reporter.flush();
    reporter.track("later");
    await reporter.close();
    assert.deepEqual(names(requests[2]), ["later"]);
  });
});
