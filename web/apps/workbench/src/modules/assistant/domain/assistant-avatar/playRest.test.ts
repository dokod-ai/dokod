import assert from "node:assert/strict";
import { describe, it } from "node:test";

// Only the calls that ask whether to draw matter here, so the canvas accepts anything.
let scale = 1;
const canvas: object = new Proxy(() => canvas, {
  get: (_, key) => key === "getTransform" ? () => ({ a: scale, b: 0, c: 0, d: scale, e: 0, f: 0 })
    : key === Symbol.toPrimitive ? () => 1 : canvas,
  set: () => true,
});
Object.assign(globalThis, { Path2D: function () { return canvas; } });

const { createRig } = await import("./flowRig.js");

/** Plays with a light that walks away and then stays, and counts the drawn frames. */
function playing() {
  const rig = createRig();
  const play = rig.createPlay();
  const state = { draws: 0 };
  play.start(200, 300);
  const look = { coat: "08", dark: false, scale: 1 };
  const run = (seconds: number, x: (time: number) => number) => {
    state.draws = 0;
    for (let i = 0; i < seconds * 60; i += 1) {
      rig.setFrame(true, look.dark, undefined, look.coat);
      scale = look.scale;
      play.draw(canvas, 1 / 60, {
        x: x(i / 60), y: 300, in: true, avoid: false, width: 1400, height: 800, homeX: 0, homeY: 0,
        dark: look.dark, form: "full", prepare: () => { state.draws += 1; },
      });
    }
    return state.draws;
  };
  return { run, look };
}

describe("resting play layer", () => {
  it("draws every frame on the way and none once the cat sleeps", () => {
    const { run } = playing();
    assert.ok(run(2, (time) => 200 + time * 100) > 115);
    run(20, () => 400);
    assert.equal(run(10, () => 400), 0);
  });

  it("draws again as soon as the light moves", () => {
    const { run } = playing();
    run(2, (time) => 200 + time * 100);
    run(20, () => 400);
    assert.ok(run(0.5, (time) => 400 + time * 300) >= 29);
  });

  it("draws a sleeping cat again once when its coat, the theme or the screen changes", () => {
    const { run, look } = playing();
    run(2, (time) => 200 + time * 100);
    run(20, () => 400);
    // White fur has no light drawn on it, which would read the canvas back.
    for (const change of [{ coat: "07" }, { dark: true }, { scale: 1.5 }]) {
      Object.assign(look, change);
      assert.equal(run(1, () => 400), 1, JSON.stringify(change));
    }
  });
});
