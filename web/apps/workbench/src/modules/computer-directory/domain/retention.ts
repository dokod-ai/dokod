import type { Computer, RemovedComputer, ScheduledDeletion } from "@dokod/sdk";

const dayMs = 24 * 60 * 60 * 1000;

/** Whole days until a scheduled deletion, rounded up and at least 1 while it is pending. */
export function deletionDaysLeft(deletion: ScheduledDeletion, now: number): number {
  const at = Date.parse(deletion.deleteAt);
  if (!Number.isFinite(at)) return 1;
  return Math.max(1, Math.ceil((at - now) / dayMs));
}

/**
 * Whether an owner is told of a scheduled deletion now: a suspension always, an idle one a day ahead, or at once
 * when the free time is spent (`exhausted`) and using the computer can no longer end it.
 */
export function deletionShown(deletion: ScheduledDeletion, now: number, exhausted: boolean): boolean {
  return deletion.reason === "plan_limit" || exhausted || Date.parse(deletion.deleteAt) - now <= dayMs;
}

export interface RetentionNotices {
  /** Computers suspended past the plan's limits, and the earliest of their deletions. */
  suspended: { computers: Computer[]; deleteAt: string } | null;
  /** Free computers whose idle deletion is shown now, soonest first. */
  idle: Computer[];
}

/** The page notices for the owner's computers with a scheduled deletion. */
export function retentionNotices(computers: readonly Computer[], now: number, exhausted: boolean): RetentionNotices {
  const suspended = computers.filter((c) => c.scheduledDeletion?.reason === "plan_limit");
  const idle = computers
    .filter((c) => c.scheduledDeletion?.reason === "idle" && deletionShown(c.scheduledDeletion, now, exhausted))
    .sort((a, b) => Date.parse(a.scheduledDeletion!.deleteAt) - Date.parse(b.scheduledDeletion!.deleteAt));
  const deleteAt = suspended
    .map((c) => c.scheduledDeletion!.deleteAt)
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  return { suspended: deleteAt ? { computers: suspended, deleteAt } : null, idle };
}

/** What the main composer tells about computers deleted, or about to be deleted, by their schedule. */
export type RetentionBanner =
  | { kind: "removed"; reason: RemovedComputer["reason"]; computers: RemovedComputer[]; at: string }
  | { kind: "suspended"; computers: Computer[]; at: string }
  | { kind: "idle"; computers: Computer[]; at: string };

/**
 * One banner at a time, the news the owner can no longer act on first: deletions not dismissed yet
 * (gone once a newer Cloud Computer shows the owner moved on), then a suspension, then the
 * idle computers ordered by their deletion times.
 */
export function retentionBanner(
  computers: readonly Computer[],
  removed: readonly RemovedComputer[],
  dismissedAt: string,
  now: number,
  exhausted: boolean,
): RetentionBanner | null {
  const seen = Math.max(
    Date.parse(dismissedAt) || 0,
    ...computers.filter((c) => c.kind === "cloud").map((c) => Date.parse(c.createdAt) || 0),
  );
  const news = removed.filter((c) => Date.parse(c.deletedAt) > seen);
  if (news[0]) {
    const { reason, deletedAt } = news[0];
    return { kind: "removed", reason, computers: news.filter((c) => c.reason === reason), at: deletedAt };
  }
  const { suspended, idle } = retentionNotices(computers, now, exhausted);
  if (suspended) return { kind: "suspended", computers: suspended.computers, at: suspended.deleteAt };
  return idle[0] ? { kind: "idle", computers: idle, at: idle[0].scheduledDeletion!.deleteAt } : null;
}

/** Which Cloud Computers the owner can choose to keep on a plan that suspends some for their number. */
export interface ComputerChoice {
  /** Kept now first, then the suspended ones that fit the plan. */
  candidates: Computer[];
  keptIds: string[];
  /** Suspended ones past the plan's disk or size limit, which only a higher plan restores. */
  oversized: Computer[];
  /** How many the owner chooses. */
  count: number;
  /** When the ones left out are deleted. */
  deleteAt: string;
  /** Changes when the owner is asked again: for another deletion time, and once more shortly before it. */
  occasion: string;
}

const nothingToKeep = new Set(["pending", "creating", "failed", "lost"]);
const lastCallMs = 3 * dayMs;

/**
 * Null while no suspended computer could take a kept one's place, and while more are kept than the plan covers: the
 * suspension of the others is still being applied, so neither list is final.
 */
export function computerChoice(computers: readonly Computer[], maxRetained: number, now: number): ComputerChoice | null {
  const cloud = computers.filter((c) => c.kind === "cloud" && !nothingToKeep.has(c.status));
  const suspended = cloud.filter((c) => c.scheduledDeletion?.reason === "plan_limit");
  const swappable = suspended.filter((c) => c.scheduledDeletion!.keepable);
  const deleteAt = swappable.map((c) => c.scheduledDeletion!.deleteAt).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  if (!deleteAt || maxRetained <= 0) return null;
  const kept = cloud.filter((c) => c.scheduledDeletion?.reason !== "plan_limit");
  if (kept.length > maxRetained) return null;
  const candidates = [...kept, ...swappable];
  return {
    candidates,
    keptIds: kept.map((c) => c.computerId),
    oversized: suspended.filter((c) => !c.scheduledDeletion!.keepable),
    count: Math.min(maxRetained, candidates.length),
    deleteAt,
    occasion: Date.parse(deleteAt) - now <= lastCallMs ? `${deleteAt}#last` : deleteAt,
  };
}
