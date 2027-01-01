import type { WorkspaceUsageEntry } from "@dokod/sdk";

export interface UsageEvent {
  at: number;
  action: string;
  kind: "start" | "extend" | "platform" | "end" | "stop";
  until?: number;
}

export interface UsagePeriod {
  start: number;
  end: number;
  ongoing: boolean;
  continued: boolean;
  userMs: number;
  events: UsageEvent[];
}

export function localMidnight(at: number): number {
  return new Date(at).setHours(0, 0, 0, 0);
}

function newPeriod(start: number, end: number, continued = false): UsagePeriod {
  return { start, end, ongoing: false, continued, userMs: 0, events: [] };
}

export function usagePeriods(entries: readonly WorkspaceUsageEntry[], observedAt: number, hasMore: boolean, detailed: boolean) {
  const midnight = localMidnight(observedAt);
  const periods: UsagePeriod[] = [];
  let todayUser = 0;
  let todayRunning = 0;
  let run: UsagePeriod | undefined;
  let user: UsagePeriod | undefined;
  let deadline = 0;
  // An in_use transition identifies a user start even when the full run
  // began earlier. A renewal alone never identifies either start.
  const oldest = entries.at(-1);
  let partial = hasMore && !!oldest && (detailed
    ? oldest.target === "renewed" || oldest.target === "in_use"
    : oldest.target === "renewed" && oldest.inUseUntil > oldest.createdAt);

  function finishUser(end: number, continues: boolean, stop?: UsageEvent) {
    if (!user || !run) return;
    user.end = end;
    user.ongoing = continues && end === observedAt;
    user.userMs = end - user.start;
    run.userMs += user.userMs;
    todayUser += Math.max(0, end - Math.max(midnight, user.start));
    if (!continues) {
      const event: UsageEvent = stop ?? { at: end, kind: "end", action: "" };
      user.events.push(event);
      if (end < run.end) run.events.push(event);
    }
    if (!detailed) {
      if (!partial || user.continued) periods.push(user);
      if (!continues) partial = false;
    }
    user = undefined;
  }

  // Until the start is loaded, show each covered local day separately.
  // Carry the deadline across midnight without inventing a start or stop.
  function splitDays(at: number, ending: boolean) {
    while (partial && run) {
      const cut = new Date(run.start).setHours(24, 0, 0, 0);
      if (cut > at || (ending && cut === at)) break;
      if (user && deadline <= cut) finishUser(deadline, false);
      if (!partial) break;
      if (user) {
        finishUser(cut, true);
        user = newPeriod(cut, observedAt, true);
      }
      run.end = cut;
      if (detailed && run.continued) periods.push(run);
      run = newPeriod(cut, observedAt, true);
    }
  }

  for (let i = entries.length - 1; i >= 0; i--) {
    const row = entries[i];
    const at = row.createdAt;
    const stop = row.target === "sleeping";
    if (!run) {
      if (stop) continue;
      run = newPeriod(at, observedAt);
      deadline = 0;
    }
    splitDays(at, stop);
    if (stop) run.end = at;
    if (user && deadline <= at) finishUser(deadline, false);
    if (stop) {
      const event: UsageEvent = { at, kind: "stop", action: row.action };
      finishUser(at, false, event);
      run.events.push(event);
    } else if (row.inUseUntil > deadline && row.inUseUntil > at) {
      // A platform renewal can retain a future user deadline. Only an
      // advance extends user time, even when both entries say "renewed".
      deadline = row.inUseUntil;
      const event: UsageEvent = { at, action: row.action, kind: user ? "extend" : "start", until: deadline };
      user ??= newPeriod(at, observedAt);
      user.events.push(event);
      run.events.push(event);
    } else {
      run.events.push({ at, kind: "platform", action: row.action });
    }
    if (stop || i === 0) {
      if (!stop) {
        splitDays(observedAt, true);
        run.ongoing = true;
        finishUser(Math.min(deadline, observedAt), deadline > observedAt);
      }
      todayRunning += Math.max(0, run.end - Math.max(midnight, run.start));
      if (detailed && (!partial || run.continued)) periods.push(run);
      partial = false;
      run = undefined;
    }
  }
  const days = new Map<number, UsagePeriod[]>();
  for (const period of periods.reverse()) {
    const day = localMidnight(period.start);
    const rows = days.get(day);
    if (rows) rows.push(period);
    else days.set(day, [period]);
  }
  return { days, todayUser, todayPlatform: todayRunning - todayUser };
}
