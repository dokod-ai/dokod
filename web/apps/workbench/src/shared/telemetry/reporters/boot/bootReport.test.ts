import "../../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { DokodClientError } from "@dokod/sdk";
import {
  beginSurfaceTransition,
  finishBootLoaderWhenReady,
  resetSurfaceReadinessForTest,
  signalBootReady,
} from "../../../../host/bootLoader.ts";
import { receiveTelemetrySignals, signalTelemetry } from "../../signals.ts";
import type { BootSurface } from "./pageTimings.ts";
import { followBoot } from "./bootReport.ts";

const ORIGIN = "https://app.dokod.ai";
const ENTRY = `${ORIGIN}/assets/index-abc.js`;

describe("startup report", () => {
  const replaced = ["window", "document", "performance"] as const;
  let originals: (PropertyDescriptor | undefined)[];
  let clock = 0;
  let visibility = "visible";
  let window: EventTarget & Record<string, unknown>;
  let document: EventTarget;
  let reports: Record<string, unknown>[];
  let resources: { name: string; startTime: number; requestStart: number; responseStart: number; responseEnd: number; transferSize: number }[];
  let links: string[];

  const load = (url: string, requestStart: number, responseEnd: number, transferSize = 0) =>
    resources.push({ name: new URL(url, ORIGIN).href, startTime: requestStart, requestStart, responseStart: requestStart && responseEnd - 1, responseEnd, transferSize });
  const start = (surface: BootSurface = "home") => {
    receiveTelemetrySignals(followBoot(surface, { entryUrl: ENTRY, startedAt: 300 }, (properties) =>
      reports.push(Object.fromEntries(Object.entries(properties).filter(([, value]) => value !== undefined)))));
  };
  const at = (ms: number, step: () => void) => {
    clock = ms;
    step();
  };

  beforeEach(() => {
    originals = replaced.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
    visibility = "visible";
    reports = [];
    resources = [];
    links = [];
    load(ENTRY, 90, 150);
    window = Object.assign(new EventTarget(), {
      location: new URL("https://app.dokod.ai/"),
      setTimeout,
      clearTimeout,
      clearInterval,
    });
    document = Object.defineProperties(new EventTarget(), {
      visibilityState: { get: () => visibility },
      querySelectorAll: { value: () => links.map((href) => ({ href })) },
      getElementById: { value: (id: string) => (id === "dokod-boot-loader" ? { classList: { add() {} }, remove() {} } : null) },
    });
    const performance = {
      now: () => clock,
      getEntriesByType: (type: string) =>
        type === "navigation" ? [{ requestStart: 30.2, responseStart: 80.4, type: "navigate" }] : resources,
      getEntriesByName: (name: string) => (name === "first-contentful-paint" ? [{ startTime: 110.6 }] : []),
    };
    for (const [name, value] of Object.entries({ window, document, performance })) {
      Object.defineProperty(globalThis, name, { configurable: true, value });
    }
    resetSurfaceReadinessForTest();
  });

  afterEach(() => {
    receiveTelemetrySignals(null);
    resetSurfaceReadinessForTest();
    replaced.forEach((name, index) => {
      const original = originals[index];
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    });
  });

  it("reports every step on the navigation clock once the page is ready", () => {
    start("assets");
    at(400, () => signalTelemetry("react_mount_ms"));
    at(500, () => signalTelemetry("identity", "acct-1"));
    at(700, () => signalTelemetry("shell_ms"));
    at(750, () => signalTelemetry("page_mount_ms"));
    at(900, signalBootReady);
    at(916, () => signalTelemetry("loader_closed_ms"));
    at(950, signalBootReady);
    assert.equal(reports.length, 0);
    at(1_200, () => signalTelemetry("realtime_ms"));
    assert.deepEqual(reports, [{
      outcome: "ready",
      surface: "assets",
      request_ms: 30,
      html_ms: 80,
      navigation_type: "navigate",
      fcp_ms: 111,
      assets_ms: 150,
      app_start_ms: 300,
      react_mount_ms: 400,
      account_ms: 500,
      shell_ms: 700,
      page_mount_ms: 750,
      content_ms: 900,
      ready_ms: 900,
      loader_closed_ms: 916,
      realtime_ms: 1_200,
      js_cached: true,
      was_hidden: false,
      loader_timed_out: false,
    }]);
  });

  it("counts a signed-in home as ready when its data arrives, not when a cached screen shows", () => {
    start();
    at(500, () => signalTelemetry("identity", "acct-1"));
    at(600, signalBootReady);
    signalTelemetry("loader_closed_ms");
    signalTelemetry("input_ms");
    signalTelemetry("realtime_ms");
    assert.equal(reports.length, 0);
    at(1_400, () => signalTelemetry("home_data_ms"));
    assert.equal(reports[0]!.outcome, "ready");
    assert.equal(reports[0]!.content_ms, 600);
    assert.equal(reports[0]!.ready_ms, 1_400);
  });

  it("waits for typing on home only, and reports a usable page without the steps that never come", (test) => {
    test.mock.timers.enable({ apis: ["setTimeout"] });
    start();
    at(600, signalBootReady);
    signalTelemetry("loader_closed_ms");
    assert.equal(reports.length, 0);
    at(650, () => signalTelemetry("input_ms"));
    assert.deepEqual([reports[0]!.input_ms, reports[0]!.ready_ms], [650, 600]);

    start("assets");
    signalTelemetry("input_ms");
    at(900, signalBootReady);
    assert.equal(reports.length, 1);
    test.mock.timers.tick(10_000);
    const { outcome, ready_ms, input_ms, loader_closed_ms } = reports[1]!;
    assert.deepEqual([outcome, ready_ms, input_ms, loader_closed_ms], ["ready", 900, undefined, undefined]);
  });

  it("reports a usable page at once when it is hidden, and never as hidden or failed", () => {
    start("assets");
    at(900, signalBootReady);
    signalTelemetry("failed", { stage: "render", error: new Error("later") });
    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    assert.deepEqual([reports.length, reports[0]!.outcome, reports[0]!.was_hidden], [1, "ready", false]);
  });

  it("reports the account and home reads the page used, not a discarded or unfinished one", () => {
    load("/v1/account", 85, 320);
    load("/v1/assistant/home?routerConversationId=old", 86, 400);
    load("/v1/assistant/home?pageSize=20", 520, 1_300);
    load("/v1/assistant/home?pageSize=20", 1_390, 1_500);
    start();
    at(500, () => signalTelemetry("identity", "acct-1"));
    at(600, signalBootReady);
    at(1_400, () => signalTelemetry("home_data_ms"));
    signalTelemetry("left");
    const { account_request_ms, account_response_ms, data_request_ms, data_response_ms } = reports[0]!;
    assert.deepEqual([account_request_ms, account_response_ms, data_request_ms, data_response_ms], [85, 320, 520, 1_300]);
  });

  it("reports a failed page as an error with a code and no message", () => {
    start("assets");
    at(800, () => signalTelemetry("failed", { stage: "start", error: Object.assign(new Error("secret text"), { reason: "UNAVAILABLE" }) }));
    signalBootReady();
    assert.equal(reports.length, 1);
    const { outcome, error_stage, error_code, error_ms } = reports[0]!;
    assert.deepEqual([outcome, error_stage, error_code, error_ms], ["error", "account", "unavailable", 800]);
    assert.doesNotMatch(JSON.stringify(reports), /secret/);
  });

  it("treats a hidden tab as still starting, and leaving as abandoned", () => {
    start("assets");
    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(reports.length, 0);
    at(2_000, () => signalTelemetry("left"));
    const { outcome, abandoned_ms, was_hidden } = reports[0]!;
    assert.deepEqual([outcome, abandoned_ms, was_hidden], ["abandoned", 2_000, true]);
  });

  it("does not take another page's content for the opened one", () => {
    start("assets");
    beginSurfaceTransition("assets");
    beginSurfaceTransition("computers");
    signalBootReady();
    assert.deepEqual(reports.map(({ outcome, surface }) => [outcome, surface]), [["abandoned", "assets"]]);
  });
});
