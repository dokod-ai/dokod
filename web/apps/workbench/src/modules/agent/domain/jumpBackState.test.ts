import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  EMPTY_JUMP_BACK_POINTS,
  commitJumpBackPoint,
  computeJumpBackSameScreenThresholdPx,
  settleJumpBackPoints,
  type JumpBackPoint,
} from "./jumpBackState.ts";

const VIEWPORT_HEIGHT = 600;
const first: JumpBackPoint = { messageId: "first", offset: 10, expanded: true };
const second: JumpBackPoint = { messageId: "second", offset: -40, expanded: true, historyFocus: "h-1" };

/** Builds a view that draws only the given messages, at the given offsets. */
function viewOf(drawn: Readonly<Record<string, number>>) {
  return {
    offsetOf: (messageId: string) => drawn[messageId] ?? null,
    viewportHeight: VIEWPORT_HEIGHT,
  };
}

describe("jumpBackState", () => {
  it("scales the same-screen distance with the view, within bounds", () => {
    assert.equal(computeJumpBackSameScreenThresholdPx(200), 80);
    assert.equal(computeJumpBackSameScreenThresholdPx(600), 90);
    assert.equal(computeJumpBackSameScreenThresholdPx(1200), 140);
  });

  it("commits a departure only when it landed off screen, and spends it once the reader returns", () => {
    let points = commitJumpBackPoint(EMPTY_JUMP_BACK_POINTS, first, viewOf({ first: 400 }));
    assert.deepEqual(points, [first]);
    // Farther than the drawn rows reach.
    points = settleJumpBackPoints(points, viewOf({}));
    assert.deepEqual(points, [first]);
    assert.deepEqual(settleJumpBackPoints(points, viewOf({ first: 60 })), EMPTY_JUMP_BACK_POINTS);
  });

  it("drops a same-screen jump at landing so later manual scrolling cannot summon a phantom way back", () => {
    const afterSameScreen = commitJumpBackPoint(EMPTY_JUMP_BACK_POINTS, first, viewOf({ first: 30 }));
    assert.deepEqual(afterSameScreen, EMPTY_JUMP_BACK_POINTS);
    // Even if the user immediately wheels far past the threshold, nothing was stacked.
    assert.deepEqual(settleJumpBackPoints(afterSameScreen, viewOf({ first: 500 })), EMPTY_JUMP_BACK_POINTS);
  });

  it("preserves an older off-screen point when a second jump lands in the same screen", () => {
    const afterFirst = commitJumpBackPoint(EMPTY_JUMP_BACK_POINTS, first, viewOf({}));
    const afterSameScreenSecond = commitJumpBackPoint(afterFirst, second, viewOf({ second: -20 }));
    assert.deepEqual(afterSameScreenSecond, [first]);
  });

  it("goes back one jump at a time", () => {
    let points = commitJumpBackPoint(EMPTY_JUMP_BACK_POINTS, first, viewOf({}));
    points = commitJumpBackPoint(points, second, viewOf({}));
    assert.deepEqual(points, [first, second]);
    points = settleJumpBackPoints(points, viewOf({ second: -40 }));
    assert.deepEqual(points, [first]);
    assert.deepEqual(settleJumpBackPoints(points, viewOf({ first: 10 })), EMPTY_JUMP_BACK_POINTS);
  });
});
