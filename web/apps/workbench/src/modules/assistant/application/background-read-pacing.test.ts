import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { it } from "node:test";

const {
  BackgroundReadPacing,
  backgroundReadBreakerLimit,
  backgroundReadMaxIntervalMs,
  backgroundReadMinIntervalMs,
} = await import("./background-read-pacing.ts");

/** Runs one background pass as soon as the pacing allows, returning when it started. */
function nextPass(pacing: InstanceType<typeof BackgroundReadPacing>, requestedAt: number): number {
  const delay = pacing.delay(requestedAt);
  assert.notEqual(delay, Number.POSITIVE_INFINITY);
  const startedAt = requestedAt + delay;
  assert.equal(pacing.delay(startedAt), 0);
  pacing.started(startedAt);
  return startedAt;
}

it("doubles the spacing for passes requested back to back, caps it, and starts over after a quiet gap", () => {
  const pacing = new BackgroundReadPacing();
  let now = nextPass(pacing, 0);
  const gaps: number[] = [];
  for (let pass = 0; pass < 8; pass++) {
    const startedAt = nextPass(pacing, now + 1);
    gaps.push(startedAt - now);
    now = startedAt;
  }
  assert.deepEqual(gaps, [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
  assert.equal(Math.max(...gaps), backgroundReadMaxIntervalMs);

  // A pass requested after the current spacing elapsed runs at once and resets the spacing.
  now = nextPass(pacing, now + backgroundReadMaxIntervalMs + 1);
  assert.equal(pacing.delay(now + 1), backgroundReadMinIntervalMs - 1);
});

it("holds background passes once too many run within a minute until reset", () => {
  const pacing = new BackgroundReadPacing();
  // Passes just over the minimum spacing never back off, so only the breaker stops them.
  let now = 0;
  for (let pass = 0; pass <= backgroundReadBreakerLimit; pass++) {
    assert.equal(pacing.delay(now), 0);
    pacing.started(now);
    now += backgroundReadMinIntervalMs + 100;
  }
  assert.equal(pacing.delay(now), Number.POSITIVE_INFINITY);
  assert.equal(pacing.delay(now + 10 * 60_000), Number.POSITIVE_INFINITY);

  pacing.reset();
  assert.equal(pacing.delay(now), 0);
});
