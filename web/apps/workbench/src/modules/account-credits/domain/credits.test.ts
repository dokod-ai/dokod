import assert from "node:assert/strict";
import { test } from "node:test";
import { freePlanTerms, isTopPlan, minutesStanding, pendingNotice, planRefusalStands, refusalOffers, resolveCreditsDisplay, runningWeight, timeLeft, timeLeftWarning, trialStanding, type MachineMinutes } from "./credits.ts";
import type { PlanTiers } from "./plans.ts";

const now = Date.parse("2026-12-24T00:00:00Z");
const minutes = (overrides: Partial<MachineMinutes>): MachineMinutes => ({
  plan: "plus",
  allowanceMinutes: 1000,
  usedMinutes: 0,
  leftMinutes: 1000,
  exhausted: false,
  overageMinutes: 0,
  windowEnd: "2027-01-01T00:00:00Z",
  trialDays: 0,
  trialEndsAt: null,
  creditsShort: false,
  ...overrides,
});

test("the low-usage notice shows once per allowance window from 80% used", () => {
  const shown = new Set<string>();
  const seen = (key: string) => shown.has(key);
  assert.equal(pendingNotice("a", minutes({ usedMinutes: 799 }), seen, now), null);

  const low = pendingNotice("a", minutes({ usedMinutes: 800 }), seen, now);
  assert.deepEqual(low, { kind: "minutesLow", key: "minutes-low:a:2027-01-01T00:00:00Z", free: false });
  shown.add(low!.key);
  assert.equal(pendingNotice("a", minutes({ usedMinutes: 900 }), seen, now), null);
  // The next window shows it again; another account has its own.
  assert.ok(pendingNotice("a", minutes({ usedMinutes: 900, windowEnd: "2027-02-01T00:00:00Z" }), seen, now));
  assert.ok(pendingNotice("b", minutes({ usedMinutes: 900 }), seen, now));
  // Used up is shown by the refusal itself, not as "almost used up".
  assert.equal(pendingNotice("b", minutes({ usedMinutes: 1000, exhausted: true }), seen, now), null);
});

test("where an account stands with its minutes follows its plan and its credits", () => {
  const used = (usedMinutes: number, overrides: Partial<MachineMinutes> = {}) =>
    minutesStanding(minutes({ usedMinutes, exhausted: usedMinutes >= 1000, ...overrides }));
  assert.deepEqual([used(799), used(800), used(1000)], ["ok", "low", "overage"]);
  assert.equal(used(1000, { creditsShort: true }), "creditsShort");
  assert.equal(used(1000, { plan: "free", windowEnd: null, creditsShort: true }), "freeExhausted");
});

test("a trial is announced before it starts and on its first day, not while it runs out", () => {
  const trial = (trialEndsAt: string | null) =>
    pendingNotice("a", minutes({ plan: "free", allowanceMinutes: 200, windowEnd: null, trialDays: 7, trialEndsAt }), () => false, now)?.kind;
  const inDays = (days: number) => new Date(now + days * 86_400_000).toISOString();
  assert.deepEqual([trial(null), trial(inDays(6.5)), trial(inDays(5.9)), trial(inDays(0.2))], ["signupGrant", "signupGrant", undefined, undefined]);
});

test("a free account sees its signup grant once, then the free low-usage notice", () => {
  const shown = new Set<string>();
  const seen = (key: string) => shown.has(key);
  const free = minutes({ plan: "free", allowanceMinutes: 300, windowEnd: null });

  const grant = pendingNotice("a", free, seen, now);
  assert.deepEqual(grant, { kind: "signupGrant", key: "signup-grant:a", minutes: 300, trialDays: 0 });
  shown.add(grant!.key);
  assert.equal(pendingNotice("a", free, seen, now), null);

  const low = pendingNotice("a", { ...free, usedMinutes: 250 }, seen, now);
  assert.deepEqual(low, { kind: "minutesLow", key: "minutes-low:a:free:300", free: true });
  shown.add(low!.key);
  assert.equal(pendingNotice("a", { ...free, usedMinutes: 290 }, seen, now), null);
  // Minutes granted later are a new allowance: spending 80% of it is told again.
  assert.equal(pendingNotice("a", { ...free, allowanceMinutes: 760, usedMinutes: 600 }, seen, now), null);
  assert.equal(pendingNotice("a", { ...free, allowanceMinutes: 760, usedMinutes: 611 }, seen, now)?.kind, "minutesLow");
  assert.equal(pendingNotice("a", { ...free, allowanceMinutes: 0 }, seen, now), null);
  assert.equal(pendingNotice("a", minutes({}), seen, now), null);
});

test("a refused send offers what lifts it: a plan limit only a plan, used-up time credits first on a paid plan", () => {
  assert.deepEqual(refusalOffers("free", "time"), ["upgrade", "local"]);
  assert.deepEqual(refusalOffers(undefined, "time"), ["upgrade", "local"]);
  assert.deepEqual(refusalOffers("lite", "time"), ["topUp", "upgrade"]);
  assert.deepEqual(refusalOffers("free", "limit"), ["upgrade"]);
  assert.deepEqual(refusalOffers("lite", "limit"), ["upgrade"]);
});

test("a refusal stands until the account recovers or its plan changes", () => {
  const free = minutes({ plan: "free", leftMinutes: 0, usedMinutes: 1000, exhausted: true, windowEnd: null });
  assert.equal(planRefusalStands("time", null, undefined), true);
  assert.equal(planRefusalStands("time", free, "free"), true);
  // Minutes granted again, or an upgrade, lift used-up time.
  assert.equal(planRefusalStands("time", { ...free, leftMinutes: 100, exhausted: false }, "free"), false);
  assert.equal(planRefusalStands("time", minutes({ plan: "lite" }), "free"), false);
  // A paid plan stands while its credits are short; covered overage runs again.
  const short = minutes({ plan: "lite", exhausted: true, leftMinutes: 0, creditsShort: true });
  assert.equal(planRefusalStands("time", short, "lite"), true);
  assert.equal(planRefusalStands("time", { ...short, creditsShort: false }, "lite"), false);
  // A plan limit stands until the plan changes.
  assert.equal(planRefusalStands("limit", minutes({ plan: "free", windowEnd: null }), "free"), true);
  assert.equal(planRefusalStands("limit", minutes({ plan: "lite" }), "free"), false);
});

test("a free trial waits for the first start, counts its days down, and ends with minutes unspent", () => {
  const now = Date.parse("2026-12-24T08:00:00Z");
  const trial = (overrides: Partial<MachineMinutes>) =>
    trialStanding(minutes({ plan: "free", allowanceMinutes: 200, windowEnd: null, trialDays: 7, ...overrides }), now);
  assert.deepEqual(trial({}), { kind: "notStarted", days: 7 });
  assert.deepEqual(trial({ trialEndsAt: "2026-12-31T08:00:00Z" }), { kind: "left", days: 7 });
  assert.deepEqual(trial({ trialEndsAt: "2026-12-24T09:00:00Z" }), { kind: "left", days: 1 });
  const over = { exhausted: true, leftMinutes: 0, trialEndsAt: "2026-12-24T07:00:00Z" };
  assert.deepEqual(trial({ ...over, usedMinutes: 80 }), { kind: "ended" });
  // Spent minutes are used up, whatever the date.
  assert.equal(trial({ ...over, usedMinutes: 200 }), null);
  // Minutes without an end, a paid plan, and a paid window still usable after leaving it have no trial to tell.
  assert.equal(trial({ trialDays: 0 }), null);
  assert.equal(trial({ plan: "lite" }), null);
  assert.equal(trial({ windowEnd: "2027-01-01T00:00:00Z" }), null);
});

test("the top plan is the last one published, unknown while either is unread", () => {
  const plans = { tiers: [{ plan: "free" }, { plan: "ultra" }] } as unknown as PlanTiers;
  assert.deepEqual([isTopPlan(plans, "ultra"), isTopPlan(plans, "free"), isTopPlan(plans, undefined), isTopPlan(null, "ultra")], [true, false, false, false]);
});

test("the time left follows the running sizes and ends with a free trial", () => {
  const plans = { unitMemoryGib: 4, computerSizes: [{ weight: 2, default: true }] } as unknown as PlanTiers;
  assert.equal(runningWeight(plans, [4096, 16384]), 5);
  assert.equal(runningWeight(plans, [0]), 2);
  const left = minutes({ leftMinutes: 60 });
  assert.deepEqual(timeLeft(left, 2, now, now + 5 * 60_000), { minutes: 25, machineMinutes: 50, trialEndsAt: null });
  assert.equal(timeLeft(left, 0, now, now), null);
  assert.equal(timeLeft(minutes({ leftMinutes: 0, exhausted: true }), 2, now, now), null);
  const trial = minutes({ plan: "free", windowEnd: null, leftMinutes: 60, trialEndsAt: new Date(now + 8 * 60_000).toISOString() });
  assert.deepEqual(timeLeft(trial, 2, now, now), { minutes: 8, machineMinutes: 60, trialEndsAt: trial.trialEndsAt });
  assert.equal(timeLeft(trial, 10, now, now)?.trialEndsAt, null, "the minutes run out before the trial does");
  const warning = (minutes: number) => timeLeftWarning("a", left, { minutes, machineMinutes: minutes * 2, trialEndsAt: null });
  assert.equal(warning(31), null);
  assert.deepEqual([warning(29.2)?.stage, warning(29.2)?.minutes, warning(29.2)?.machineMinutes], [30, 30, 59]);
  assert.deepEqual([warning(0)?.stage, warning(0)?.minutes, warning(0)?.machineMinutes], [10, 1, 1]);
  assert.notEqual(warning(10)?.key, warning(11)?.key);
});

test("the free plan's terms are told only to accounts they limit, in minutes of the default size", () => {
  const plans = {
    computerSizes: [{ weight: 1 }, { weight: 2, default: true }],
    tiers: [{ plan: "free", idleDeletionDays: 3 }, { plan: "plus", idleDeletionDays: 0 }],
  } as unknown as PlanTiers;
  const free = minutes({ plan: "free", allowanceMinutes: 200, windowEnd: null, trialDays: 7 });
  assert.deepEqual(freePlanTerms(free, plans), { days: 7, minutes: 100, idleDeletionDays: 3 });
  assert.equal(freePlanTerms(minutes({}), plans), null);
  assert.equal(freePlanTerms({ ...free, allowanceMinutes: 0 }, plans), null);
  assert.equal(freePlanTerms(null, plans), null);
  assert.equal(freePlanTerms(free, null), null);
});

test("credits show with a balance, and at zero only once the account paid for some", () => {
  assert.equal(resolveCreditsDisplay(12, "no"), "balance");
  assert.equal(resolveCreditsDisplay(0, "yes"), "empty");
  assert.equal(resolveCreditsDisplay(0, "no"), "hidden");
  assert.equal(resolveCreditsDisplay(0, "unknown"), "hidden");
  assert.equal(resolveCreditsDisplay(undefined, "yes"), "hidden");
});
