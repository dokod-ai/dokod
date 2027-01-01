import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  observeUserTypingActivity,
  startIdlePreloadQueue,
} from "./idlePreloadQueue.ts";

describe("startIdlePreloadQueue", () => {
  it("enforces maxItems and maxConcurrent limits", async () => {
    const started: string[] = [];
    let currentInFlight = 0;
    let peakInFlight = 0;
    const resolvers: Array<() => void> = [];

    const handle = startIdlePreloadQueue({
      items: ["a", "b", "c", "d", "e", "f"],
      maxItems: 3,
      maxConcurrent: 1,
      initialDelayMs: 0,
      stepGapMs: 0,
      shouldSkip: () => false,
      scheduleIdle: (cb) => {
        cb();
        return () => {};
      },
      run: (item) =>
        new Promise<void>((resolve) => {
          started.push(item);
          currentInFlight += 1;
          peakInFlight = Math.max(peakInFlight, currentInFlight);
          resolvers.push(() => {
            currentInFlight -= 1;
            resolve();
          });
        }),
    });

    assert.deepEqual(started, ["a"]);
    assert.equal(peakInFlight, 1);

    resolvers.shift()!();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(started, ["a", "b"]);
    assert.equal(peakInFlight, 1);

    resolvers.shift()!();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(started, ["a", "b", "c"]);

    resolvers.shift()!();
    await Promise.resolve();
    await Promise.resolve();
    // Bounded at maxItems = 3; items d/e/f are never started.
    assert.deepEqual(started, ["a", "b", "c"]);
    assert.equal(handle.completedCount, 3);
    assert.equal(peakInFlight, 1);
  });

  it("skips completely when shouldSkip() is true (Save-Data / slow network)", () => {
    const started: string[] = [];
    const handle = startIdlePreloadQueue({
      items: ["workspaces", "assets"],
      initialDelayMs: 0,
      stepGapMs: 0,
      shouldSkip: () => true,
      scheduleIdle: (cb) => {
        cb();
        return () => {};
      },
      run: (item) => {
        started.push(item);
      },
    });

    assert.deepEqual(started, []);
    assert.equal(handle.startedCount, 0);
  });

  it("stops remaining items mid-queue when shouldSkip() flips to true", async () => {
    const started: string[] = [];
    let skip = false;
    let resolveFirst!: () => void;

    const handle = startIdlePreloadQueue({
      items: ["workspaces", "assets", "automations"],
      initialDelayMs: 0,
      stepGapMs: 0,
      shouldSkip: () => skip,
      scheduleIdle: (cb) => {
        cb();
        return () => {};
      },
      run: (item) =>
        new Promise<void>((resolve) => {
          started.push(item);
          resolveFirst = resolve;
        }),
    });

    assert.deepEqual(started, ["workspaces"]);
    skip = true;
    resolveFirst();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(started, ["workspaces"]);
    assert.equal(handle.cancelled, true);
  });

  it("cancels queued work and aborts signal on navigation, page hide, or account sign-out", () => {
    const started: string[] = [];
    const receivedSignals: AbortSignal[] = [];
    const accountAbort = new AbortController();

    const handle = startIdlePreloadQueue({
      items: ["workspaces", "assets"],
      initialDelayMs: 0,
      stepGapMs: 0,
      signal: accountAbort.signal,
      shouldSkip: () => false,
      scheduleIdle: (cb) => {
        cb();
        return () => {};
      },
      run: (item, signal) =>
        new Promise<void>(() => {
          started.push(item);
          receivedSignals.push(signal);
        }),
    });

    assert.deepEqual(started, ["workspaces"]);
    assert.equal(receivedSignals[0]?.aborted, false);

    accountAbort.abort();
    assert.equal(handle.cancelled, true);
    assert.equal(receivedSignals[0]?.aborted, true);
  });

  it("defers gracefully while getDeferDelayMs() > 0 without cancelling and resumes once quiet", () => {
    const started: string[] = [];
    const scheduled: Array<{ delay: number; fn: () => void }> = [];
    let deferMs = 650;

    const handle = startIdlePreloadQueue({
      items: ["computers", "workspaces"],
      initialDelayMs: 0,
      stepGapMs: 100,
      shouldSkip: () => false,
      getDeferDelayMs: () => deferMs,
      scheduleIdle: (cb) => {
        cb();
        return () => {};
      },
      setTimeoutFn: ((fn: () => void, delay?: number) => {
        scheduled.push({ delay: delay ?? 0, fn });
        return scheduled.length as unknown as ReturnType<typeof setTimeout>;
      }) as typeof setTimeout,
      clearTimeoutFn: (() => {}) as typeof clearTimeout,
      run: (item) => {
        started.push(item);
      },
    });

    assert.deepEqual(started, []);
    assert.equal(handle.cancelled, false);
    assert.equal(scheduled.length, 1);
    assert.equal(scheduled[0]?.delay, 650);

    deferMs = 0;
    scheduled.shift()!.fn();
    assert.deepEqual(started, ["computers"]);
    assert.equal(scheduled.length, 1);
    assert.equal(scheduled[0]?.delay, 100);

    scheduled.shift()!.fn();
    assert.deepEqual(started, ["computers", "workspaces"]);
    assert.equal(handle.completedCount, 2);
  });

  it("fast-skips items matched by shouldSkipItem without consuming a stepGapMs slot", () => {
    const started: string[] = [];
    const delays: number[] = [];

    const handle = startIdlePreloadQueue({
      items: ["loaded-a", "loaded-b", "fresh-c"],
      initialDelayMs: 0,
      stepGapMs: 180,
      shouldSkip: () => false,
      shouldSkipItem: (item) => item.startsWith("loaded-"),
      scheduleIdle: (cb) => {
        cb();
        return () => {};
      },
      setTimeoutFn: ((fn: () => void, delay?: number) => {
        delays.push(delay ?? 0);
        fn();
        return 1 as unknown as ReturnType<typeof setTimeout>;
      }) as typeof setTimeout,
      clearTimeoutFn: (() => {}) as typeof clearTimeout,
      run: (item) => {
        started.push(item);
      },
    });

    assert.deepEqual(started, ["fresh-c"]);
    assert.deepEqual(delays, []);
    assert.equal(handle.startedCount, 1);
    assert.equal(handle.completedCount, 1);
  });
});

describe("observeUserTypingActivity", () => {
  it("defers throughout active CJK IME composition and for quietWindowMs after typing", () => {
    const listeners = new Map<string, Set<(event: Event) => void>>();
    const fakeTarget = {
      addEventListener(type: string, cb: EventListenerOrEventListenerObject) {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(cb as (event: Event) => void);
      },
      removeEventListener(type: string, cb: EventListenerOrEventListenerObject) {
        listeners.get(type)?.delete(cb as (event: Event) => void);
      },
    };
    const emit = (type: string, event: Partial<KeyboardEvent> = {}) => {
      for (const fn of listeners.get(type) ?? []) {
        fn(event as Event);
      }
    };

    let currentMs = 1_000;
    const tracker = observeUserTypingActivity({
      quietWindowMs: 800,
      target: fakeTarget,
      now: () => currentMs,
    });

    assert.equal(tracker.getDeferDelayMs(), 0);

    emit("compositionstart");
    currentMs += 2_000;
    assert.equal(tracker.getDeferDelayMs(), 800, "stays deferred while composing");

    emit("compositionend");
    assert.equal(tracker.getDeferDelayMs(), 800);
    currentMs += 300;
    assert.equal(tracker.getDeferDelayMs(), 500);
    currentMs += 500;
    assert.equal(tracker.getDeferDelayMs(), 0);

    emit("input");
    assert.equal(tracker.getDeferDelayMs(), 800);

    tracker.dispose();
    assert.equal(tracker.getDeferDelayMs(), 0);
  });
});
