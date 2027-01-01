import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, it } from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const file = fileURLToPath(new URL(`${specifier}.ts`, context.parentURL));
      if (existsSync(file)) return { url: pathToFileURL(file).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { CatAvatarDirector } = await import("./catChoreography.ts");
const { createAvatarFrameScheduler } = await import("./avatarTicker.ts");
const { createRig } = await import("./flowRig.js");

const FRAME = 1 / 60;

describe("resting hero", () => {
  it("never announces a quiet time that a blink or another motion falls into", () => {
    const director = new CatAvatarDirector({ activity: "idle", ambientCycle: "hero", cycleSeed: "rest" });
    let blinks = 0;
    let motions = 0;
    for (let time = 0; time < 120; ) {
      const quiet = director.quietFor();
      // Back a frame early, as the avatar is.
      const frames = Math.max(0, Math.floor(quiet / FRAME) - 1);
      const motion = director.sample().motionId;
      for (let i = 0; i < frames; i += 1) {
        director.step(FRAME);
        const pose = director.sample();
        const open = director.sample({ forceEyesOpen: true });
        assert.equal(pose.motionId, motion);
        assert.equal(pose.eyes[0].h, open.eyes[0].h, "blinked during a quiet time");
      }
      director.step(FRAME);
      if (director.sample().motionId !== motion) motions += 1;
      else if (frames > 1) blinks += 1;
      time += (frames + 1) * FRAME;
    }
    assert.ok(blinks > 10, `expected blinks between the motions, got ${blinks}`);
    assert.ok(motions > 10, `expected the ambient motions to go on, got ${motions}`);
  });

  it("is not quiet while a reaction is being played", () => {
    const director = new CatAvatarDirector({ activity: "idle", ambientCycle: "hero", cycleSeed: "rest" });
    director.step(FRAME);
    assert.ok(director.quietFor() > 0);
    director.triggerBounce(0.3);
    assert.equal(director.quietFor(), 0);
  });

  it("does not wait for blinks that the picture does not show", () => {
    const director = new CatAvatarDirector({ activity: "waiting", ambientCycle: "hero", cycleSeed: "rest" });
    let hidden = 0;
    for (let time = 0; time < 30; time += FRAME) {
      director.step(FRAME);
      const blinking = director.sample().eyes[0].h !== director.sample({ forceEyesOpen: true }).eyes[0].h;
      if (blinking && director.quietFor(false) > 0) hidden += 1;
      if (blinking) assert.equal(director.quietFor(), 0);
    }
    assert.ok(hidden > 0, "expected quiet times that go on through a blink");
  });

  it("draws the floating head again before it is further off than asked", () => {
    const { Lull } = createRig();
    let drawn = Lull.pose(10, "head", false).rise;
    let draws = 0;
    for (let time = 10; time < 40; draws += 1) {
      time += Lull.floats(time, 0.25);
      const { rise } = Lull.pose(time, "head", false);
      // One frame of its fastest movement may come on top.
      assert.ok(Math.abs(rise - drawn) < 0.25 + 0.05, `moved by ${rise - drawn}`);
      drawn = rise;
    }
    assert.ok(draws < 30 * 10, `expected far fewer than 60 frames a second, drew ${draws} in 30s`);
  });

  it("wakes from a long wait with the next frame and counts time from there", () => {
    let now = 0;
    let frame: ((nowMs: number) => void) | null = null;
    let timer: (() => void) | null = null;
    let interval = 5_000;
    const ticks: number[] = [];
    const scheduler = createAvatarFrameScheduler({
      env: {
        requestAnimationFrame: (cb) => { frame = cb; return 1; },
        cancelAnimationFrame: () => { frame = null; },
        setTimeout: (cb) => { timer = cb; return 1 as unknown as ReturnType<typeof setTimeout>; },
        clearTimeout: () => { timer = null; },
        now: () => now,
      },
    });
    const run = () => { const cb = frame; frame = null; cb?.(now); };
    const unsubscribe = scheduler.subscribe({ onTick: (dt) => ticks.push(dt), getMinIntervalMs: () => interval });
    run();
    assert.equal(ticks.length, 1);
    assert.equal(scheduler.hasPendingDelay, true);

    now = 1_000;
    interval = 1000 / 60;
    scheduler.wake();
    assert.equal(timer, null, "the long wait is given up");
    assert.equal(scheduler.hasPendingRaf, true);
    now = 1_010;
    run();
    assert.deepEqual(ticks, [0, 0.01], "counts from the wake, not from the last frame");

    unsubscribe();
    scheduler.wake();
    assert.equal(scheduler.hasPendingRaf || scheduler.hasPendingDelay, false);
  });
});
