import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CONVERGENCE_ACTIVE_RUN_MS,
  CONVERGENCE_FAILURE_NOTICE_THRESHOLD,
  CONVERGENCE_HIDDEN_MIN_MS,
  CONVERGENCE_MAX_BACKOFF_MS,
  CONVERGENCE_TRANSIENT_WORK_MS,
  CONVERGENCE_VERSION_GRACE_MS,
  SyncConvergence,
  type ConvergenceEvidence,
  type ConvergencePollRequest,
} from "./syncConvergence.ts";

function makeEvidence(overrides: Partial<ConvergenceEvidence> = {}): ConvergenceEvidence {
  return {
    observing: true,
    hasCursor: true,
    hidden: false,
    syncing: false,
    hasVersionGap: false,
    hasTransientWork: false,
    hasActiveRun: false,
    ...overrides,
  };
}

describe("SyncConvergence", () => {
  it("never gives up on an unreached version gap, preserves backoff across rounds, and resets on a newer version", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const evidence = makeEvidence({ hasVersionGap: true });
    const pollTimes: number[] = [];
    let now = 0;

    const convergence = new SyncConvergence(
      () => evidence,
      () => {
        pollTimes.push(now);
        convergence.onSyncFinished({ ok: true, cursorAdvanced: false, wasWorkPoll: false });
        convergence.sync();
      },
    );
    t.after(() => convergence.stop());

    convergence.sync();
    // Advance 10 minutes in 100ms steps.
    for (let step = 0; step < 6_000; step += 1) {
      now += 100;
      t.mock.timers.tick(100);
    }

    // Backoff: 1.8s, 3.6s, 7.2s, 14.4s, 28.8s, 57.6s, 115.2s, 230.4s (total 459s),
    // then capped at 300s (next at 759s > 600s) -> 8 bounded reads, zero read storm.
    assert.equal(pollTimes.length, 8);
    assert.equal(pollTimes[0], CONVERGENCE_VERSION_GRACE_MS);
    assert.equal(pollTimes[1]! - pollTimes[0]!, CONVERGENCE_VERSION_GRACE_MS * 2);

    // Advance another 10 minutes: must keep polling at the 5-minute cap rather than abandoning.
    const countAt10m = pollTimes.length;
    for (let step = 0; step < 6_000; step += 1) {
      now += 100;
      t.mock.timers.tick(100);
    }
    assert.equal(pollTimes.length, countAt10m + 2);
    assert.equal(
      pollTimes.at(-1)! - pollTimes.at(-2)!,
      CONVERGENCE_MAX_BACKOFF_MS,
    );

    // A strictly newer target resets backoff back to 1.8s immediately.
    const beforeNewTarget = pollTimes.length;
    const resetAt = now;
    convergence.onNewHigherTarget();
    convergence.sync();
    now += CONVERGENCE_VERSION_GRACE_MS;
    t.mock.timers.tick(CONVERGENCE_VERSION_GRACE_MS);
    assert.equal(pollTimes.length, beforeNewTarget + 1);
    assert.equal(pollTimes.at(-1), resetAt + CONVERGENCE_VERSION_GRACE_MS);
  });

  it("slows down to >= 60s when hidden instead of stalling indefinitely, and reschedules promptly on foreground", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const evidence = makeEvidence({ hasVersionGap: true, hidden: true });
    const polls: ConvergencePollRequest[] = [];

    const convergence = new SyncConvergence(
      () => evidence,
      (req) => {
        polls.push(req);
        convergence.onSyncFinished({ ok: true, cursorAdvanced: false, wasWorkPoll: false });
        convergence.sync();
      },
    );
    t.after(() => convergence.stop());

    convergence.sync();
    t.mock.timers.tick(CONVERGENCE_HIDDEN_MIN_MS - 1_000);
    assert.equal(polls.length, 0);

    t.mock.timers.tick(1_000);
    assert.equal(polls.length, 1);

    // Returning to foreground cancels the slow hidden timer and runs at fast grace delay.
    evidence.hidden = false;
    convergence.onForeground();
    convergence.sync();
    t.mock.timers.tick(CONVERGENCE_VERSION_GRACE_MS);
    assert.equal(polls.length, 2);
  });

  it("polls transient work (e.g. preparingInputId) with full checks and escalates unchanged active runs to full checks", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const evidence = makeEvidence({ hasTransientWork: true });
    const polls: ConvergencePollRequest[] = [];

    const convergence = new SyncConvergence(
      () => evidence,
      (req) => {
        polls.push(req);
        convergence.onSyncFinished({ ok: true, cursorAdvanced: false, wasWorkPoll: req.wasWorkPoll });
        convergence.sync();
      },
    );
    t.after(() => convergence.stop());

    convergence.sync();
    t.mock.timers.tick(CONVERGENCE_TRANSIENT_WORK_MS);
    assert.equal(polls.length, 1);
    assert.equal(polls[0]?.kind, "transient");
    assert.equal(polls[0]?.fromCursor, false);

    // Switch to steady active run after progress clears transient work.
    evidence.hasTransientWork = false;
    evidence.hasActiveRun = true;
    convergence.onProgress();
    convergence.sync();

    // First active-run poll is lightweight (fromCursor=true) at 30s.
    t.mock.timers.tick(CONVERGENCE_ACTIVE_RUN_MS);
    assert.equal(polls.length, 2);
    assert.equal(polls[1]?.kind, "active");
    assert.equal(polls[1]?.fromCursor, true);

    // Because cursor did not advance while active run persisted, the second poll
    // upgrades to fromCursor=false so Thread/queue contradiction detection runs.
    t.mock.timers.tick(CONVERGENCE_ACTIVE_RUN_MS);
    assert.equal(polls.length, 3);
    assert.equal(polls[2]?.kind, "active");
    assert.equal(polls[2]?.fromCursor, false);

    // Once all evidence clears, zero further timers fire.
    evidence.hasActiveRun = false;
    convergence.sync();
    t.mock.timers.tick(10 * 60_000);
    assert.equal(polls.length, 3);
  });

  it("backs off while an active run stays quiet, and returns to 30s on progress or foreground", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const evidence = makeEvidence({ hasActiveRun: true });
    let now = 0;
    let last = 0;
    let gaps: number[] = [];
    const convergence = new SyncConvergence(
      () => evidence,
      (req) => {
        gaps.push((now - last) / 1_000);
        last = now;
        convergence.onSyncFinished({ ok: true, cursorAdvanced: false, wasWorkPoll: req.wasWorkPoll });
        convergence.sync();
      },
    );
    t.after(() => convergence.stop());
    const pass = (seconds: number) => {
      for (let step = 0; step < seconds; step += 1) {
        now += 1_000;
        t.mock.timers.tick(1_000);
      }
    };

    convergence.sync();
    pass(1_080);
    assert.deepEqual(gaps, [30, 30, 60, 120, 240, 300, 300]);

    for (const reset of [() => convergence.onProgress(), () => convergence.onForeground()]) {
      gaps = [];
      last = now;
      reset();
      convergence.sync();
      pass(120);
      assert.deepEqual(gaps, [30, 30, 60]);
    }
  });

  it("surfaces sustainedFailure only after consecutive sync errors while work/gap evidence holds", () => {
    const evidence = makeEvidence({ hasActiveRun: true });
    const convergence = new SyncConvergence(() => evidence, () => undefined);

    for (let i = 1; i < CONVERGENCE_FAILURE_NOTICE_THRESHOLD; i += 1) {
      assert.equal(
        convergence.onSyncFinished({ ok: false, cursorAdvanced: false, wasWorkPoll: true }).sustainedFailure,
        false,
      );
    }
    assert.equal(
      convergence.onSyncFinished({ ok: false, cursorAdvanced: false, wasWorkPoll: true }).sustainedFailure,
      true,
    );
    // Any healthy sync resets the consecutive failure counter.
    assert.equal(
      convergence.onSyncFinished({ ok: true, cursorAdvanced: false, wasWorkPoll: true }).sustainedFailure,
      false,
    );
  });
});
