import "../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { JSDOM } from "jsdom";
import { supportedDokodLocales } from "../i18n/locale.ts";
import {
  finishBootLoader,
  resetSurfaceReadinessForTest,
  showBootLoaderRetry,
  updateBootLoaderStage,
} from "./bootLoader.ts";

describe("bootLoader failure fallback", () => {
  it("reveals the static retry button on fatal startup failure even after updateBootLoaderStage ran", () => {
    const dom = new JSDOM(
      '<!doctype html><body><div id="root"></div><div id="dokod-boot-loader"><button id="dokod-boot-retry" class="dokod-boot-retry">Reload</button></div></body>',
      { url: "https://app.dokod.ai/workbench/" },
    );
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    Object.defineProperty(globalThis, "window", { configurable: true, value: dom.window });
    Object.defineProperty(globalThis, "document", { configurable: true, value: dom.window.document });
    try {
      resetSurfaceReadinessForTest();
      updateBootLoaderStage("INIT", "INIT");
      assert.equal(dom.window.__dokodBootAppSignal, true);
      const retryBtn = dom.window.document.getElementById("dokod-boot-retry")!;
      assert.equal(retryBtn.classList.contains("is-visible"), false);

      showBootLoaderRetry();
      assert.equal(retryBtn.classList.contains("is-visible"), true);

      finishBootLoader({ immediate: true });
      assert.equal(dom.window.__dokodBootFinished, true);
      assert.equal(dom.window.document.getElementById("dokod-boot-loader"), null);
    } finally {
      Object.defineProperty(globalThis, "window", { configurable: true, value: prevWindow });
      Object.defineProperty(globalThis, "document", { configurable: true, value: prevDocument });
    }
  });

  it("tells the desktop shell once that the first screen is drawn", () => {
    const dom = new JSDOM('<!doctype html><body><div id="root"></div><div id="dokod-boot-loader"></div></body>', {
      url: "https://dokod.ai/workbench/",
    });
    let readySignals = 0;
    Object.defineProperty(dom.window, "dokodDesktop", { value: { ready: () => (readySignals += 1) } });
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    Object.defineProperty(globalThis, "window", { configurable: true, value: dom.window });
    Object.defineProperty(globalThis, "document", { configurable: true, value: dom.window.document });
    try {
      resetSurfaceReadinessForTest();
      finishBootLoader({ immediate: true });
      finishBootLoader({ immediate: true });
      assert.equal(readySignals, 1);
    } finally {
      Object.defineProperty(globalThis, "window", { configurable: true, value: prevWindow });
      Object.defineProperty(globalThis, "document", { configurable: true, value: prevDocument });
    }
  });

  it("inline boot-prefetch 18s failsafe reveals Reload even when __dokodBootAppSignal is already set", async () => {
    const script = readFileSync(new URL("../../boot/boot-prefetch.inline.js", import.meta.url), "utf8");
    const dom = new JSDOM(
      '<!doctype html><head></head><body><div id="root"></div><div id="dokod-boot-loader"><button id="dokod-boot-retry" class="dokod-boot-retry">Reload</button></div></body>',
      { url: "https://app.dokod.ai/workbench/", runScripts: "outside-only" },
    );
    const scheduled: Array<{ fn: () => void; ms: number }> = [];
    Object.defineProperty(dom.window, "setTimeout", {
      configurable: true,
      writable: true,
      value: (fn: () => void, ms: number) => {
        scheduled.push({ fn, ms });
        return scheduled.length;
      },
    });
    dom.window.eval(script);
    await new Promise(resolve => dom.window.document.addEventListener("DOMContentLoaded", resolve, { once: true }));

    // Simulate main.tsx calling updateBootLoaderStage() then hanging/failing before finishBootLoader().
    dom.window.__dokodBootAppSignal = true;
    const failsafe = scheduled.find((item) => item.ms === 18000);
    assert.ok(failsafe, "18s failsafe timer must be scheduled");
    failsafe.fn();

    const retryBtn = dom.window.document.getElementById("dokod-boot-retry")!;
    assert.equal(retryBtn.classList.contains("is-visible"), true);
  });
});

describe("boot slogans", () => {
  const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  const script = readFileSync(new URL("../../boot/boot-prefetch.inline.js", import.meta.url), "utf8");
  const chinese = [
    "0配置，人在哪，环境就在哪",
    "一个对话框，搞定你所有任务、Agent和电脑",
    "出门一句「转到其他电脑继续跑」，进度不中断",
    "脏活累活交给后台任务，你只管提需求和验收",
  ];

  async function cycle(locale: string, random: number) {
    const { window } = new JSDOM(html, { url: "https://dokod.ai/workbench/", runScripts: "outside-only" });
    try {
      window.localStorage.setItem("zk.locale", locale);
      window.Math.random = () => random;
      let tick: () => void;
      let period = 0;
      window.setInterval = (callback, ms) => {
        tick = callback as () => void;
        period = ms!;
        return 1;
      };
      window.eval(script);
      await new Promise(resolve => window.document.addEventListener("readystatechange", resolve, { once: true }));
      assert.ok(period >= 3000 && period <= 3500);
      return Array.from({ length: 5 }, (_, index) => {
        if (index) tick();
        const current = window.document.querySelectorAll("#dokod-boot-slogans .is-active");
        assert.equal(current.length, 1);
        return current[0].textContent!.trim();
      });
    } finally {
      window.close();
    }
  }

});
