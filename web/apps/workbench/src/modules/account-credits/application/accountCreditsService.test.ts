import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { mock, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { MachineMinutes } from "../domain/credits";
import type { PlanTiers } from "../domain/plans";

const { transformSync } = createRequire(new URL("../../../../package.json", import.meta.url))("esbuild") as typeof import("esbuild");

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (/^\.{1,2}\//.test(specifier) && !/\.tsx?$/.test(specifier) && context.parentURL?.startsWith("file:")) {
      for (const suffix of [".ts", ".tsx", "/index.ts", "/index.tsx"]) {
        const url = new URL(specifier + suffix, context.parentURL);
        if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
      }
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.startsWith("file:") || !/\.tsx?$/.test(url) || url.includes("/node_modules/")) return next(url, context);
    const file = fileURLToPath(url);
    const { code } = transformSync(readFileSync(file, "utf8"), { loader: url.endsWith("x") ? "tsx" : "ts", format: "esm", jsx: "automatic", sourcefile: file });
    return { format: "module", source: code, shortCircuit: true };
  },
});
const { AccountCreditsService } = await import("./accountCreditsService.ts");
hooks.deregister();

const plans: PlanTiers = {
  unitMemoryGib: 4,
  overageUsdPerUnitHour: 0.075,
  tiers: [{ plan: "free", monthlyMinutes: 0, signupMinutes: 600, maxRunning: 1, maxRetained: 1, diskCapGib: 20, diskTotalGib: 20, maxWeight: 2, macos: false, defaultSizeHours: 5 }],
  computerSizes: [{ cpuCount: 4, memoryMib: 8192, weight: 2, default: true, overageUsdPerHour: 0.15, minPlan: "free" }],
};

function service(readPlans: () => Promise<PlanTiers>) {
  const unexpected = (name: string) => () => { throw new Error(`unexpected ${name}`); };
  return new AccountCreditsService(
    {
      read: unexpected("read"),
      readMachineMinutes: unexpected("readMachineMinutes"),
      readPlans,
      claimLoginReward: unexpected("claimLoginReward"),
    } as never,
    { observe: () => () => {}, onForeground: () => () => {} },
    "account",
    unexpected("createSession") as never,
    { shown: () => false, remember() {}, show: () => () => {}, error() {} },
    { memoryMib: () => [], subscribe: () => () => {} },
  );
}

test("reads the published plans once for any number of callers and tries again after a failed read", async () => {
  let reads = 0;
  let fail = true;
  const credits = service(async () => {
    reads += 1;
    if (fail) throw new Error("offline");
    return plans;
  });
  await credits.loadPlans();
  assert.equal(credits.store.plans, null);
  fail = false;
  await Promise.all([credits.loadPlans(), credits.loadPlans()]);
  assert.equal(reads, 2);
  assert.deepEqual(credits.store.plans?.computerSizes, plans.computerSizes);
  await credits.loadPlans();
  assert.equal(reads, 2);
  credits.dispose();
  assert.equal(credits.store.plans, null);
});

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
/** The service over a session that records what it is asked. */
function center({ failSession = false, tiers = plans } = {}) {
  const calls: string[] = [];
  const state = { failSession, sessions: 0, minutes: null as MachineMinutes | null, running: [] as number[], reads: 0, from: null as string | null };
  const computers = new Set<() => void>();
  const returns = new Set<(foreground: boolean) => void>();
  const shown = new Set<string>();
  const session = {
    preload: (view: string) => { calls.push("preload:" + view); },
    showUsageTab: (tab: string) => { calls.push("tab:" + tab); },
    visit: (view: string, from: string | null) => { calls.push("visit:" + view); state.from = from; },
    resumePayment: (payment: { orderNo?: string }) => { calls.push("resume:" + (payment.orderNo ?? "")); },
    followMembership: () => { calls.push("membership"); },
    followMinutes: async () => { calls.push("minutes"); },
    dispose: () => { calls.push("dispose"); },
  };
  const notices: { message: string; run(): void }[] = [];
  const errors: string[] = [];
  const credits: InstanceType<typeof AccountCreditsService> = new AccountCreditsService(
    {
      read: async () => ({ accountId: "account", availableCredits: "1", observedAt: "" }),
      readMachineMinutes: async () => { state.reads += 1; return state.minutes; },
      readPlans: async () => tiers,
      resumeBlockedInputs: async () => { calls.push("resumeBlocked"); },
      claimLoginReward: async () => ({ creditsChanged: false }),
    } as never,
    { observe: () => () => {}, onForeground: (changed: (foreground: boolean) => void) => { returns.add(changed); changed(true); return () => returns.delete(changed); } },
    "account",
    async () => {
      state.sessions += 1;
      if (state.failSession) throw new Error("chunk");
      return session as never;
    },
    { shown: key => shown.has(key), remember: key => { shown.add(key); }, show: notice => { notices.push(notice); return () => { notices.splice(notices.indexOf(notice), 1); }; }, error: message => { errors.push(message); } },
    { memoryMib: () => state.running, subscribe: changed => { computers.add(changed); return () => computers.delete(changed); } },
  );
  /** The Cloud Computers now running, by memory. */
  const run = (...memoryMib: number[]) => { state.running = memoryMib; computers.forEach(changed => changed()); };
  /** Shows or hides the page. */
  const foreground = (visible: boolean) => { returns.forEach(changed => changed(visible)); };
  return { credits, calls, state, notices, errors, run, foreground };
}

test("choosing a plan opens the plans dialog without Settings, over one session per account", async () => {
  const { credits, calls, state } = center();
  credits.preloadCenter("plan");
  credits.openCenter("plan", "plan_row");
  assert.equal(credits.panel.plans, true);
  assert.equal(credits.panel.ready, false);
  await tick();
  assert.equal(credits.panel.ready, true);
  assert.deepEqual(calls, ["preload:plan", "visit:plan"]);
  credits.closePlans();
  assert.equal(credits.panel.plans, false);
  credits.openCenter("plan", "plan_row");
  assert.equal(state.sessions, 1);
  assert.equal(calls.includes("dispose"), false, "closing the dialog keeps the session");
  assert.equal(calls.includes("settings"), false);
  credits.dispose();
  assert.equal(calls.at(-1), "dispose");
  assert.equal(credits.panel.plans, false);
  assert.equal(credits.session, null);
});

test("top-up replaces plans over the usage page and returns to the page", async () => {
  const { credits, calls } = center();
  credits.showUsage(true);
  credits.openCenter("plan", "plan_row");
  credits.openCenter("credit", "usage_page");
  await tick();
  assert.equal(credits.panel.plans, false);
  assert.equal(credits.panel.topup, true);
  assert.equal(calls.at(-1), "visit:credit");
  credits.closeTopUp();
  assert.equal(credits.panel.topup, false);
  assert.equal(calls.at(-1), "visit:usage");
  credits.dispose();
});

test("switching between the cloud computer tabs visits the selected view", async () => {
  const { credits, calls } = center();
  credits.showUsage(true, "billing");
  await tick();
  credits.showUsage(true, "usage");
  assert.deepEqual(calls, ["visit:billing", "visit:usage"]);
  credits.dispose();
});

test("a center that did not load says so and opens where the user was on retry", async () => {
  const { credits, calls, state } = center({ failSession: true });
  credits.showUsage(true);
  await tick();
  assert.equal(credits.panel.failed, true);
  assert.equal(credits.panel.ready, false);
  state.failSession = false;
  credits.retryCenter();
  assert.equal(credits.panel.failed, false);
  await tick();
  assert.equal(credits.panel.ready, true);
  assert.ok(calls.length > 0 && calls.every(call => call === "visit:usage"));
  credits.dispose();
});

test("a usage page whose session did not load is read once another entry loads it", async () => {
  const { credits, calls, state } = center({ failSession: true });
  credits.showUsage(true);
  await tick();
  state.failSession = false;
  credits.preloadCenter("plan");
  await tick();
  assert.deepEqual(calls, ["visit:usage", "preload:plan"]);
  credits.dispose();
});

test("the session handles both checkout and portal returns without opening Settings", async () => {
  const { credits, calls } = center();
  credits.resumePayment({ orderNo: "no-1", outcome: "success" });
  await tick();
  assert.deepEqual(calls, ["resume:no-1"]);
  credits.resumePayment({});
  assert.deepEqual(calls.slice(1), ["resume:"]);
  credits.dispose();
  credits.resumePayment({ orderNo: "no-2" });
  credits.openCenter("plan", "plan_row");
  assert.equal(calls.at(-1), "dispose", "nothing opens once the account signed out");
  assert.equal(credits.panel.plans, false);
});

test("a plan limit met anywhere and the low minutes notice both open the plans dialog", async () => {
  const { requestPlanUpgrade } = await import("../../../shared/planUpgrade.ts");
  const { credits, state, notices } = center();
  requestPlanUpgrade("computers_page");
  await tick();
  assert.equal(credits.panel.plans, true);
  assert.equal(state.from, "computers_page");
  credits.openCenter("plan", null);
  assert.equal(state.from, "computers_page", "going back to the plans keeps where the user set out from");
  credits.closePlans();
  state.minutes = {
    plan: "plus", allowanceMinutes: 1000, usedMinutes: 900, leftMinutes: 100, exhausted: false,
    overageMinutes: 0, windowEnd: "2027-01-01T00:00:00Z", creditsShort: false,
  };
  await credits.refresh();
  await tick();
  assert.equal(notices.length, 1);
  notices[0].run();
  assert.equal(credits.panel.plans, true);
  assert.equal(state.from, "minutes_low_notice");
  credits.dispose();
});

const paid = (overrides: Partial<MachineMinutes>) => ({
  plan: "plus", allowanceMinutes: 1000, usedMinutes: 0, leftMinutes: 1000, exhausted: false,
  overageMinutes: 0, windowEnd: "2027-01-01T00:00:00Z", trialDays: 0, trialEndsAt: null, creditsShort: false, ...overrides,
}) as MachineMinutes;

test("returning to a paid badge refreshes the period even when the tier stays the same", async () => {
  const { credits, state, foreground, calls } = center();
  state.minutes = paid({});
  await credits.refresh();
  credits.preloadCenter("badge");
  await tick();
  foreground(false);
  assert.deepEqual(calls, ["preload:badge"]);
  foreground(true);
  assert.deepEqual(calls, ["preload:badge", "membership"]);
  credits.dispose();
});

test("messages held back by the plan continue once the minutes no longer refuse work, and only then", async () => {
  const { credits, calls, state } = center();
  state.minutes = paid({ plan: "free", leftMinutes: 0, exhausted: true, windowEnd: null });
  await credits.refresh();
  await credits.refresh();
  assert.equal(calls.includes("resumeBlocked"), false);
  state.minutes = paid({});
  await credits.refresh();
  await credits.refresh();
  assert.deepEqual(calls.filter(call => call === "resumeBlocked"), ["resumeBlocked"]);
  credits.dispose();
});

/** A server that spends the minutes of what runs as the mocked clock goes, and `pass` to let minutes go by. */
function metered(leftMinutes: number, overrides: Partial<MachineMinutes> = {}) {
  const made = center();
  const server = { left: leftMinutes, weight: 0, overrides };
  const answer = () => {
    const left = Math.max(0, server.left);
    made.state.minutes = paid({ allowanceMinutes: 1000, usedMinutes: 1000 - left, leftMinutes: Math.floor(left), exhausted: left <= 0, ...server.overrides });
  };
  answer();
  const pass = async (minutes: number) => {
    for (let step = 0; step < minutes * 12; step += 1) {
      server.left -= server.weight / 12;
      answer();
      mock.timers.tick(5_000);
      await tick();
    }
  };
  const run = async (...memoryMib: number[]) => {
    server.weight = memoryMib.reduce((sum, mib) => sum + mib / 4096, 0);
    made.run(...memoryMib);
    await tick();
  };
  return { ...made, server, pass, run };
}

const withClock = async (use: () => Promise<void>) => {
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.parse("2026-12-24T00:00:00Z") });
  try {
    await use();
  } finally {
    mock.timers.reset();
  }
};

test("the countdown warns on reaching 30 and again 10 minutes, by how fast the running computers use time", () => withClock(async () => {
  const { credits, state, pass, run } = metered(100);
  await credits.refresh();
  assert.equal(credits.store.timeLeft, null, "nothing runs");
  await run(8192);
  await pass(19);
  assert.equal(credits.store.timeLeft, null, "31 minutes at two a minute");
  await pass(1.5);
  assert.deepEqual([credits.store.timeLeft?.stage, credits.store.timeLeft?.minutes, credits.store.timeLeft?.paid], [30, 29, true], "not only at half of the 50 minutes");
  credits.dismissTimeLeft();
  assert.equal(credits.store.timeLeft, null);
  await pass(18);
  assert.equal(credits.store.timeLeft, null);
  await pass(2);
  assert.equal(credits.store.timeLeft?.stage, 10, "the later warning shows after the earlier was dismissed");
  await pass(8.2);
  assert.equal(credits.store.timeLeft?.minutes, 1, "the last minute is under one whole minute, not used up");
  await pass(2);
  assert.equal(credits.store.timeLeft, null);
  assert.equal(credits.store.machineMinutes?.exhausted, true, "read again until the time is used up");
  assert.ok(state.reads < 60, `${state.reads} reads`);
  credits.dispose();
}));

test("a computer that starts changes the countdown at once and has the minutes read again", () => withClock(async () => {
  const { credits, state, pass, run } = metered(50);
  await credits.refresh();
  await run(4096);
  await pass(1);
  assert.equal(credits.store.timeLeft, null);
  const { reads } = state;
  await run(4096, 8192);
  await pass(0.2);
  assert.equal(credits.store.timeLeft?.stage, 30);
  assert.equal(state.reads, reads + 1);
  credits.dispose();
}));

test("the reading decides whether to warn, since a computer may have been idle, and a failed one leaves the estimate", () => withClock(async () => {
  const { credits, server, state, pass, run } = metered(50);
  await credits.refresh();
  await run(4096);
  await pass(1);
  server.weight = 0;
  await pass(20);
  assert.equal(credits.store.timeLeft, null, "49 minutes are still left");
  Object.defineProperty(state, "minutes", { get: () => { throw new Error("offline"); }, set() {} });
  await pass(40);
  assert.equal(credits.store.timeLeft?.stage, 10);
  credits.dispose();
}));

test("the last computer stopping tells at once whether time ran out, and then nothing is read", () => withClock(async () => {
  const { credits, server, state, pass, run } = metered(20);
  await credits.refresh();
  await run(8192);
  server.left = 0;
  await pass(0.1);
  assert.equal(credits.store.machineMinutes?.exhausted, false);
  await run();
  assert.equal(credits.store.timeLeft, null);
  assert.equal(credits.store.machineMinutes?.exhausted, true);
  const { reads } = state;
  await pass(120);
  assert.equal(state.reads, reads, "nothing is read while no computer runs");
  credits.dispose();
}));

test("returning to the page reads the plan and minutes again without a running computer, at most every 30 seconds", () => withClock(async () => {
  const { credits, server, state, foreground, pass } = metered(0);
  await credits.refresh();
  assert.equal(credits.store.machineMinutes?.exhausted, true);
  await pass(5);
  const { reads } = state;
  foreground(false);
  server.left = 500;
  server.overrides = { plan: "plus" };
  await pass(5);
  assert.equal(state.reads, reads, "nothing is read while the page is hidden");
  foreground(true);
  await tick();
  assert.deepEqual([credits.store.machineMinutes?.plan, credits.store.machineMinutes?.leftMinutes], ["plus", 500]);
  for (let i = 0; i < 5; i += 1) { foreground(false); foreground(true); }
  await tick();
  assert.equal(state.reads, reads + 1);
  await pass(1);
  assert.equal(state.reads, reads + 2, "the returns in between are made up for once");
  credits.dispose();
}));

test("minutes that are only counted are not read again on return", () => withClock(async () => {
  const { credits, state, foreground } = center();
  await credits.refresh();
  foreground(false);
  mock.timers.tick(60 * 60_000);
  foreground(true);
  mock.timers.tick(60_000);
  await tick();
  assert.equal(state.reads, 1);
  credits.dispose();
}));

test("the top plan's low minutes notice offers a top-up, since no plan is higher", async () => {
  const { credits, calls, state, notices } = center({ tiers: { ...plans, tiers: [{ ...plans.tiers[0]!, plan: "ultra" }] } });
  state.minutes = paid({ plan: "ultra", usedMinutes: 900, leftMinutes: 100 });
  await credits.refresh();
  await tick();
  notices[0]!.run();
  await tick();
  assert.ok(calls.includes("visit:credit"));
  assert.equal(credits.panel.plans, false);
  credits.dispose();
});

test("a send refused for used-up time opens the plans once per exhaustion and says why", async () => {
  const { reportRefusedSend } = await import("../../../shared/planUpgrade.ts");
  const { credits, state, errors } = center();
  state.minutes = paid({ plan: "free", windowEnd: null, usedMinutes: 990, leftMinutes: 10 });
  await credits.refresh();
  reportRefusedSend("limit");
  await tick();
  assert.equal(credits.panel.plans, false, "a running limit ends by itself");
  const spent = paid({ plan: "free", windowEnd: null, usedMinutes: 1000, leftMinutes: 0, exhausted: true });
  state.minutes = spent;
  reportRefusedSend("time");
  await tick();
  assert.equal(credits.panel.plans, true);
  assert.equal(state.from, "composer_send");
  assert.equal(errors.length, 1);
  credits.closePlans();
  reportRefusedSend("time");
  await tick();
  assert.equal(credits.panel.plans, false, "later sends leave it to the composer's notice");
  state.minutes = paid({ plan: "free", windowEnd: null, usedMinutes: 900, leftMinutes: 100 });
  await credits.refresh();
  state.minutes = spent;
  reportRefusedSend("time");
  await tick();
  assert.equal(credits.panel.plans, true, "time came back and ran out again");
  credits.dispose();
});

test("every refused send reads the minutes again, also after the way past it was offered", async () => {
  const { reportRefusedSend } = await import("../../../shared/planUpgrade.ts");
  const { credits, state } = center();
  state.minutes = paid({ plan: "free", windowEnd: null, usedMinutes: 1000, leftMinutes: 0, exhausted: true });
  reportRefusedSend("time");
  await tick();
  // Four minutes were granted and spent since.
  state.minutes = paid({ plan: "free", windowEnd: null, allowanceMinutes: 1004, usedMinutes: 1004, leftMinutes: 0, exhausted: true });
  reportRefusedSend("time");
  await tick();
  assert.equal(credits.store.machineMinutes?.allowanceMinutes, 1004);
  credits.dispose();
});

test("usage refreshes the selected tab on foreground without polling either tab", async () => {
  mock.timers.enable({ apis: ["setInterval"] });
  const { credits, calls, foreground } = center();
  try {
    credits.showUsage(true);
    await tick();
    calls.length = 0;
    mock.timers.tick(120_000);
    assert.deepEqual(calls, []);
    foreground(false);
    foreground(true);
    assert.deepEqual(calls, ["minutes"]);
    credits.selectUsageTab("token");
    calls.length = 0;
    mock.timers.tick(120_000);
    assert.deepEqual(calls, []);
    foreground(false);
    foreground(true);
    assert.deepEqual(calls, ["tab:token"]);
    credits.showUsage(false);
    foreground(false);
    foreground(true);
    assert.deepEqual(calls, ["tab:token"]);
  } finally {
    credits.dispose();
    mock.timers.reset();
  }
});

test("a send refused on a paid plan opens top-up, and one the account no longer refuses opens nothing", async () => {
  const { reportRefusedSend } = await import("../../../shared/planUpgrade.ts");
  const { credits, calls, state, errors } = center();
  state.minutes = paid({ usedMinutes: 500, leftMinutes: 500 });
  reportRefusedSend("time");
  await tick();
  assert.deepEqual([calls.includes("settings"), errors.length], [false, 0]);
  state.minutes = paid({ usedMinutes: 1000, leftMinutes: 0, exhausted: true, creditsShort: true });
  reportRefusedSend("time");
  await tick();
  assert.ok(calls.includes("visit:credit"));
  assert.deepEqual([credits.panel.plans, credits.panel.topup, errors.length], [false, true, 1]);
  credits.dispose();
});

test("whether a Cloud Computer still runs follows the directory", () => {
  const { credits, run } = center();
  assert.equal(credits.store.computersRunning, false);
  run(8192);
  assert.equal(credits.store.computersRunning, true);
  run();
  assert.equal(credits.store.computersRunning, false);
  credits.dispose();
});
