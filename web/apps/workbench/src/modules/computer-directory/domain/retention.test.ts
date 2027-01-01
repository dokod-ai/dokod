import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Computer, RemovedComputer } from "@dokod/sdk";
import { computerChoice, deletionDaysLeft, deletionShown, retentionBanner, retentionNotices } from "./retention.ts";

const computer = (computerId: string, scheduledDeletion?: Computer["scheduledDeletion"]) =>
  ({ computerId, kind: "cloud", status: "paused", ...(scheduledDeletion ? { scheduledDeletion } : {}) }) as Computer;

const now = Date.parse("2026-12-21T08:00:00Z");

describe("computer retention", () => {
  it("shows an idle deletion a day ahead, or at once when the free time is spent", () => {
    const idle = { reason: "idle", deleteAt: "2026-12-24T08:00:00Z" } as const;
    assert.equal(deletionShown(idle, now, false), false);
    assert.equal(deletionShown(idle, Date.parse("2026-12-23T07:59:59Z"), false), false);
    assert.equal(deletionShown(idle, Date.parse("2026-12-23T08:00:00Z"), false), true);
    assert.equal(deletionShown(idle, now, true), true);
    assert.equal(deletionShown({ reason: "plan_limit", deleteAt: "2027-01-20T08:00:00Z" }, now, false), true);
    const sleeping = computer("c", idle);
    assert.deepEqual(retentionNotices([sleeping], now, false).idle, []);
    assert.equal(retentionBanner([sleeping], [], "", now, false), null);
    assert.equal(retentionBanner([sleeping], [], "", now, true)?.kind, "idle");
  });

  it("counts whole days left, rounding up, never below one", () => {
    const now = Date.parse("2026-12-21T08:00:00Z");
    assert.equal(deletionDaysLeft({ reason: "plan_limit", deleteAt: "2027-01-20T08:00:00Z" }, now), 30);
    assert.equal(deletionDaysLeft({ reason: "idle", deleteAt: "2026-12-22T09:00:00Z" }, now), 2);
    assert.equal(deletionDaysLeft({ reason: "idle", deleteAt: "2026-12-21T07:00:00Z" }, now), 1);
  });

  it("groups suspended computers under their earliest deletion and orders idle reminders", () => {
    const notices = retentionNotices([
      computer("kept"),
      computer("held-late", { reason: "plan_limit", deleteAt: "2027-01-21T00:00:00Z" }),
      computer("held-early", { reason: "plan_limit", deleteAt: "2027-01-20T00:00:00Z" }),
      computer("idle-late", { reason: "idle", deleteAt: "2026-12-23T00:00:00Z" }),
      computer("idle-early", { reason: "idle", deleteAt: "2026-12-22T00:00:00Z" }),
    ], now, true);
    assert.deepEqual(notices.suspended?.computers.map((c) => c.computerId), ["held-late", "held-early"]);
    assert.equal(notices.suspended?.deleteAt, "2027-01-20T00:00:00Z");
    assert.deepEqual(notices.idle.map((c) => c.computerId), ["idle-early", "idle-late"]);
    assert.deepEqual(retentionNotices([computer("kept")], now, true), { suspended: null, idle: [] });
  });

  it("tells one thing at the composer: a deletion first, then a suspension, then an idle reminder", () => {
    const removed = (computerId: string, deletedAt: string, reason: RemovedComputer["reason"] = "idle"): RemovedComputer =>
      ({ computerId, name: computerId, reason, deletedAt });
    const gone = [removed("b", "2026-12-20T00:00:00Z"), removed("a", "2026-12-10T00:00:00Z"), removed("p", "2026-12-09T00:00:00Z", "plan_limit")];
    const held = computer("held", { reason: "plan_limit", deleteAt: "2027-01-20T00:00:00Z" });
    const idle = computer("idle", { reason: "idle", deleteAt: "2026-12-22T00:00:00Z" });
    const told = (computers: Parameters<typeof retentionBanner>[0], removals: RemovedComputer[], dismissed: string) => {
      const banner = retentionBanner(computers, removals, dismissed, now, false);
      return banner && [banner.kind, ...banner.computers.map((c) => c.computerId)];
    };
    assert.deepEqual(told([held, idle], gone, ""), ["removed", "b", "a"]);
    assert.deepEqual(told([held, idle], gone, "2026-12-15T00:00:00Z"), ["removed", "b"]);
    assert.deepEqual(told([held, idle], gone, "2026-12-20T00:00:00Z"), ["suspended", "held"]);
    assert.deepEqual(told([idle], [], ""), ["idle", "idle"]);
    assert.equal(told([{ ...computer("new"), createdAt: "2026-12-21T00:00:00Z" }], gone, ""), null);
    assert.equal(told([], [], ""), null);
  });
});

describe("choice of kept computers", () => {
  const deleteAt = "2027-01-04T08:00:00Z";
  const held = (id: string, extra: Partial<NonNullable<Computer["scheduledDeletion"]>> = { keepable: true }) =>
    computer(id, { reason: "plan_limit", deleteAt, ...extra });

  it("offers the kept ones first, then those suspended for their number, and sets the oversized apart", () => {
    const choice = computerChoice(
      [held("a"), computer("b"), held("big", { requiredPlan: "plus" }), computer("c"), computer("d"), { ...computer("mac"), kind: "local" }],
      3,
      now,
    )!;
    assert.deepEqual(choice.candidates.map((c) => c.computerId), ["b", "c", "d", "a"]);
    assert.deepEqual(choice.keptIds, ["b", "c", "d"]);
    assert.deepEqual(choice.oversized.map((c) => c.computerId), ["big"]);
    assert.equal(choice.count, 3);
    assert.equal(choice.deleteAt, deleteAt);
  });

  it("offers nothing without a computer that could take a place", () => {
    assert.equal(computerChoice([computer("a"), computer("b")], 3, now), null);
    assert.equal(computerChoice([computer("a"), held("big", { requiredPlan: "plus" })], 3, now), null);
    assert.equal(computerChoice([computer("a"), computer("b", { reason: "idle", deleteAt })], 1, now), null);
    assert.equal(computerChoice([computer("a"), held("b")], 0, now), null);
  });

  it("waits while more are kept than the plan covers: their suspension is still being applied", () => {
    assert.equal(computerChoice([computer("a"), computer("b"), held("c")], 1, now), null);
    assert.deepEqual(computerChoice([computer("a"), held("b"), held("c")], 1, now)?.keptIds, ["a"]);
  });

  it("leaves out computers that hold nothing", () => {
    const choice = computerChoice([computer("a"), { ...computer("lost"), status: "lost" }, held("b")], 1, now)!;
    assert.deepEqual(choice.candidates.map((c) => c.computerId), ["a", "b"]);
  });

  it("asks once per deletion time, and again within its last three days", () => {
    const at = (time: string) => computerChoice([computer("a"), held("b")], 1, Date.parse(time))!.occasion;
    assert.equal(at("2026-12-21T08:00:00Z"), at("2027-01-01T07:59:59Z"));
    assert.notEqual(at("2027-01-01T07:59:59Z"), at("2027-01-01T08:00:00Z"));
    assert.equal(at("2027-01-01T08:00:00Z"), at("2027-01-04T07:00:00Z"));
  });
});
