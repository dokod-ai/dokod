import test from "node:test";
import assert from "node:assert/strict";

import { bootTimeoutMs, createBootWatchdog, type BootWatchdogTimers } from "./boot-watchdog.ts";

/** Timers that run only when the test advances the clock. */
function fakeTimers() {
  let now = 0;
  let nextId = 0;
  const pending = new Map<number, { at: number; callback: () => void }>();
  const timers: BootWatchdogTimers = {
    set(callback, ms) {
      nextId += 1;
      pending.set(nextId, { at: now + ms, callback });
      return nextId;
    },
    clear(handle) {
      pending.delete(handle as number);
    },
  };
  return {
    timers,
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...pending]) {
        if (timer.at > now) continue;
        pending.delete(id);
        timer.callback();
      }
    },
  };
}

test("页面 45 秒内没发就绪信号，交给恢复页并带上原地址", () => {
  const clock = fakeTimers();
  const stuck: string[] = [];
  const watchdog = createBootWatchdog((url) => stuck.push(url), clock.timers);
  watchdog.begin("https://app.dokod.ai/tasks/42");
  clock.advance(bootTimeoutMs - 1);
  assert.deepEqual(stuck, []);
  clock.advance(1);
  assert.deepEqual(stuck, ["https://app.dokod.ai/tasks/42"]);
});

test("就绪信号、页面不支持信号或加载另有结果时不再等待", () => {
  const clock = fakeTimers();
  const stuck: string[] = [];
  const watchdog = createBootWatchdog((url) => stuck.push(url), clock.timers);
  watchdog.begin("https://app.dokod.ai/");
  clock.advance(10_000);
  watchdog.cancel();
  clock.advance(bootTimeoutMs);
  assert.deepEqual(stuck, []);
});

test("新的导航重新计时，只为最后一次加载报告", () => {
  const clock = fakeTimers();
  const stuck: string[] = [];
  const watchdog = createBootWatchdog((url) => stuck.push(url), clock.timers);
  watchdog.begin("https://app.dokod.ai/");
  clock.advance(40_000);
  watchdog.begin("https://app.dokod.ai/settings");
  clock.advance(40_000);
  assert.deepEqual(stuck, []);
  clock.advance(5_000);
  assert.deepEqual(stuck, ["https://app.dokod.ai/settings"]);
  clock.advance(bootTimeoutMs);
  assert.equal(stuck.length, 1);
});
