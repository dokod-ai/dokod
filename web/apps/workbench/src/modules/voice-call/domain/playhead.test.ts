import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Playhead } from "./playhead.ts";

const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

describe("Playhead", () => {
  it("plays pieces one after another, however they arrive", () => {
    const head = new Playhead();
    const first = head.place(0.5, 10);
    assert.ok(first > 10);
    assert.equal(head.place(0.5, 10.01), first + 0.5);
    assert.equal(head.remaining(first), 1);
    assert.equal(head.remaining(20), 0);
  });

  it("waits longer after a gap and recovers with answers that play well", () => {
    const head = new Playhead();
    const wait = (now: number) => head.place(1, now) - now;
    const usual = wait(0);
    const afterGap = wait(2);
    assert.ok(afterGap > usual);
    head.finishAnswer();
    close(wait(10), afterGap);
    head.finishAnswer();
    for (let now = 20; now < 120; now += 10) {
      wait(now);
      head.finishAnswer();
    }
    close(wait(200), usual);
  });

  it("starts over once silenced", () => {
    const head = new Playhead();
    const wait = head.place(60, 0);
    head.silence();
    assert.equal(head.remaining(1), 0);
    close(head.place(1, 1) - 1, wait);
  });
});
