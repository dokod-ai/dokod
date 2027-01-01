import assert from "node:assert/strict";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import type { AccountCenterPort, CenterBrowser } from "../ports/accountCenter";
import type { PaymentReturn } from "../../../shared/paymentReturn";
import type { CatalogProduct, MembershipInfo } from "@dokod/sdk/account-center";

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return next(specifier.startsWith("../domain/") ? specifier + ".ts" : specifier, context);
  },
  load(url, context, next) {
    const file = next(url, context);
    if (!url.endsWith("accountCenterSession.ts")) return file;
    return {
      format: "module",
      source: stripTypeScriptTypes(String(file.source), { mode: "transform" }),
      shortCircuit: true,
    };
  },
});
const { AccountCenterSession } = await import("./accountCenterSession.ts");
hooks.deregister();

const product: CatalogProduct = {
  sku_code: "first",
  product_type: "membership_subscription",
  name: "Lite",
  tier_key: "lite",
  amount: 2000,
  billing_period: "month",
  currency: "usd",
  can_purchase: true,
};
const member: MembershipInfo = {
  user_id: "user",
  available_credits: "35.2",
  is_vip: false,
  vip_level: "free",
  billing_portal_enabled: false,
  vip_cancel_at_period_end: false,
};
const tiers = {
  unitMemoryGib: 4,
  overageUsdPerUnitHour: 0.075,
  tiers: [{ plan: "free", monthlyMinutes: 0, signupMinutes: 600, maxRunning: 1, maxRetained: 1, diskCapGib: 20, diskTotalGib: 20, maxWeight: 2, macos: false, defaultSizeHours: 5 }],
  computerSizes: [],
};
const minutes = {
  plan: "free", allowanceMinutes: 600, usedMinutes: 180, leftMinutes: 420, exhausted: false,
  overageMinutes: 0, windowEnd: null, creditsShort: false,
};
const tokenUsage = (firstDate: string) => ({ firstDate, lastDate: "2026-02-18", entries: [], conversations: [] });
const makeOrder = async () => ({ order_no: "no-1", checkout_url: "https://checkout.stripe.com/safe" });
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const URL_SAFE = "https://checkout.stripe.com/safe";
const credit: CatalogProduct = {
  sku_code: "wallet",
  amount: 0,
  product_type: "credits_topup",
  name: "Credits",
  currency: "usd",
  can_purchase: true,
  min_amount: 500,
  max_amount: 10000,
  amount_step: 100,
  credits_per_major_unit: 175,
  credits_expire_days: 90,
};
const plan = { kind: "plan" as const, product };
const plus: CatalogProduct = { ...product, sku_code: "plus-month", name: "Plus", tier_key: "plus", amount: 5000 };
function setup(api: Partial<AccountCenterPort> = {}, { canOpen = true, desktop = false } = {}) {
  const calls: string[] = [];
  const back: { action: () => void; signal: AbortSignal }[] = [];
  const clock = { ms: new Date(2026, 1, 18, 11, 49).getTime() };
  let sequence = 0;
  let saved: Promise<void> | undefined;
  let otherTab: (payment: PaymentReturn) => boolean = () => false;
  const browser: CenterBrowser = {
    now: () => new Date(clock.ms),
    orderKey: () => "intent-" + ++sequence,
    reserveTab() {
      calls.push("reserve");
      return {
        go(url) {
          calls.push(url);
          return canOpen;
        },
        cancel() {
          calls.push("closed");
        },
      };
    },
    opensExternally: () => desktop,
    openExternal(url) {
      calls.push("external:" + url);
    },
    whenBack(action, signal) {
      back.push({ action, signal });
    },
    onPaymentReturn(handle, signal) {
      otherTab = payment => !signal.aborted && handle(payment);
    },
    async saveCsv(_name, csv) {
      calls.push(csv);
      await saved;
    },
  };
  const port = {
    async membership() {
      calls.push("membership");
      return member;
    },
    async products(kind: string) {
      calls.push(kind);
      return [product, plus];
    },
    async publicPlanPrices() {
      calls.push("publicPlanPrices");
      return [product, plus];
    },
    async planChange() {
      calls.push("change");
      return null;
    },
    plans: async () => tiers,
    machineMinutes: async () => minutes,
    machineMinutesUsage: async () => null,
    tokenUsage: async () => tokenUsage("2026-02-12"),
    tokenOverview: async () => ({ days: [] }),
    resumeBlockedInputs: async () => { calls.push("resumeBlocked"); },
    makeOrder,
    ...api,
  };
  const session = new AccountCenterSession(port as AccountCenterPort, browser, "user", async () => {
    calls.push("refresh");
  });
  return {
    session,
    calls,
    clock,
    /** The user comes back to this page. */
    focus: () => back.filter(b => !b.signal.aborted).forEach(b => b.action()),
    /** Exports from now on are not saved before `until`. */
    saving: (until: Promise<void>) => { saved = until; },
    /** A payment page came back in another tab; answers whether this page takes it. */
    returned: (payment: PaymentReturn) => otherTab(payment),
  };
}
test("only a zero-price membership needs public prices and a failed lookup preserves the account offers", async () => {
  const paid = setup();
  await paid.session.read("plans");
  assert.equal(paid.calls.includes("publicPlanPrices"), false);
  paid.session.dispose();

  const grant = { ...plus, amount: 0, current_plan: true, can_purchase: false };
  const products = async () => [grant, product];
  const { session, calls } = setup({ products });
  await session.read("plans");
  assert.equal(calls.includes("publicPlanPrices"), true);
  assert.equal(session.store.plans.data?.[0].displayAmount, plus.amount);
  assert.equal(session.store.plans.data?.[0].amount, 0);
  session.dispose();

  const offline = setup({ products, publicPlanPrices: async () => { throw new Error("offline"); } });
  await offline.session.read("plans");
  assert.equal(offline.session.store.plans.error, "");
  assert.deepEqual(offline.session.store.plans.data, [grant, product]);
  offline.session.dispose();
});

/** Commerce answers about orders with whatever `status` holds. */
function commerce(status = "pending") {
  const answer = { status, paid: false, asked: [] as string[] };
  const order: AccountCenterPort["order"] = async order_no => {
    answer.asked.push(order_no);
    return { order_no, overall_status: answer.status, paid: answer.paid };
  };
  return { answer, order };
}

test("the rail badge reads only membership and shares it with Settings", async () => {
  const { session, calls } = setup();
  session.preload("badge");
  session.preload("badge");
  await tick();
  assert.deepEqual(calls, ["membership"]);
  session.visit("plan");
  await tick();
  assert.equal(calls.filter(call => call === "membership").length, 1);
});

test("returning to the badge updates a changed billing period and shares the pending read", async () => {
  let period = "month";
  let reads = 0;
  const { session } = setup({ membership: async () => {
    reads++;
    return { ...member, is_vip: true, vip_level: "plus", vip_billing_period: period };
  } });
  session.preload("badge");
  await tick();
  assert.equal(session.store.member.data?.vip_billing_period, "month");
  period = "year";
  session.followMembership();
  session.followMembership();
  await tick();
  assert.equal(reads, 2);
  assert.equal(session.store.member.data?.vip_billing_period, "year");
  session.dispose();
});

test("a late badge response cannot replace the membership confirmed after payment", async () => {
  const pending = Promise.withResolvers<MembershipInfo>();
  const paid = { ...member, is_vip: true, vip_level: "lite" };
  const { session } = setup({
    membership: async (_signal, refresh) => refresh ? { ...paid, vip_billing_period: "year" } : pending.promise,
  });
  session.preload("badge");
  await session.refreshPurchase();
  pending.resolve({ ...paid, vip_billing_period: "month" });
  await tick();
  assert.equal(session.store.member.data?.vip_billing_period, "year");
  session.dispose();
});

test("a badge response for another account invalidates the signed-in membership", async () => {
  let user = member.user_id;
  const { session } = setup({ membership: async () => ({ ...member, user_id: user }) });
  await session.read("member");
  user = "other";
  session.followMembership();
  await tick();
  assert.equal(session.store.member.data, undefined);
  assert.equal(session.store.member.error, "common.credits.sessionExpired");
  session.dispose();
});

test("the offer announced outside the plans reads only the membership and what is sold", async () => {
  const { session, calls } = setup();
  session.preload("offer");
  await tick();
  assert.deepEqual(calls, ["membership", "membership_subscription"]);
});

test("preloads only what is missing and reads a view again once it is no longer fresh", async () => {
  const { session, calls, clock } = setup({ membership: async () => member });
  session.preload("plan");
  session.preload("plan");
  await tick();
  session.visit("plan");
  assert.equal(session.store.member.data?.user_id, "user");
  assert.equal(session.store.member.busy, false);
  const first = calls.filter(c => c === "membership_subscription").length;
  assert.equal(first, 1);
  session.visit("plan");
  await tick();
  assert.equal(calls.filter(c => c === "membership_subscription").length, 1);

  clock.ms += 60_000;
  session.visit("plan");
  assert.equal(session.store.plans.busy, true);
  assert.equal(session.store.plans.data?.length, 2, "what was read stays up meanwhile");
  await tick();
  assert.equal(calls.filter(c => c === "membership_subscription").length, 2);
  session.dispose();
});

test("the usage view reads where the minutes went, and a purchase re-reads it only once it was read", async () => {
  const usage = {
    windowStart: "2026-02-01T00:00:00Z",
    windowEnd: "2026-03-01T00:00:00Z",
    allowanceMinutes: 12000,
    usedMinutes: 180,
    overageMinutes: 0,
    overageCredits: "0",
    days: [{ date: "2026-02-18", minutes: 180 }],
    computers: [{ computerId: "c1", name: "Main", spec: "4C8G", minutes: 180, weight: 2, runtimeMillis: 5400000, periods: [] }],
  };
  let reads = 0;
  const { session } = setup({
    machineMinutesUsage: async () => {
      reads++;
      return usage;
    },
    overview: async () => ({}) as never,
    usage: async () => ({ items: [] }) as never,
  });
  session.visit("plan");
  await tick();
  await session.refreshPurchase();
  assert.equal(reads, 0);
  session.visit("usage");
  await tick();
  assert.deepEqual(session.store.minutesUsage.data, usage);
  await session.refreshPurchase();
  assert.equal(reads, 2);
  session.dispose();
});

test("following usage refreshes both the allowance summary and the computer breakdown", async () => {
  let usedMinutes = 180;
  const { session } = setup({
    machineMinutes: async () => ({ ...minutes, usedMinutes, leftMinutes: minutes.allowanceMinutes - usedMinutes }),
    machineMinutesUsage: async () => ({
      windowStart: "2026-02-01T00:00:00Z", windowEnd: "2026-03-01T00:00:00Z",
      allowanceMinutes: minutes.allowanceMinutes, usedMinutes, overageMinutes: 0, overageCredits: "0",
      days: [{ date: "2026-02-18", minutes: usedMinutes }], computers: [],
    }),
  });
  session.visit("usage");
  await tick();
  usedMinutes = 200;
  await session.followMinutes();
  assert.equal(session.store.minutes.data?.leftMinutes, 400);
  assert.equal(session.store.minutesUsage.data?.days[0]?.minutes, 200);
  session.dispose();
});

test("following the minutes keeps what is shown after a failed read, and reads only what the view shows", async () => {
  let left = 420;
  let fail = false;
  const { session } = setup({
    machineMinutes: async () => {
      if (fail) throw new Error("offline");
      return { ...minutes, leftMinutes: left };
    },
  });
  await session.followMinutes();
  assert.equal(session.store.minutes.data, undefined, "nothing is on show yet");
  session.visit("plan");
  await tick();
  left = 400;
  await session.followMinutes();
  assert.equal(session.store.minutes.data?.leftMinutes, 400);
  fail = true;
  await session.followMinutes();
  assert.deepEqual([session.store.minutes.data?.leftMinutes, session.store.minutes.error], [400, ""]);
  session.dispose();
});

test("the plan view reads dokod's plan tiers and the account's minutes, and a purchase re-reads the minutes", async () => {
  let reads = 0;
  const { session, focus } = setup({
    machineMinutes: async () => {
      reads++;
      return minutes;
    },
    order: commerce("fulfilled").order,
  });
  session.visit("plan");
  await tick();
  assert.deepEqual(session.store.tiers.data, tiers);
  assert.equal(session.store.minutes.data?.leftMinutes, 420);
  assert.equal(reads, 1);
  await session.checkout(plan);
  focus();
  await tick();
  assert.equal(session.store.order?.phase, "fulfilled");
  assert.equal(reads, 2);
  session.dispose();
});

test("reads only data for the opened section, keeps previous data on error, and retries the failed read", async () => {
  let failed = false;
  const { session, calls } = setup({
    overview: async () => ({ available_credits: "1", server_time: "" }),
    membership: async () => {
      if (failed) throw new Error();
      return member;
    },
  });
  assert.deepEqual(calls, []);
  session.visit("plan");
  await tick();
  assert.deepEqual(calls.sort(), ["change", "membership_subscription"]);
  assert.equal(session.store.member.data?.user_id, "user");
  failed = true;
  await session.read("member");
  assert.ok(session.store.member.error);
  assert.equal(session.store.member.data?.user_id, "user");
  failed = false;
  await session.read("member");
  assert.equal(session.store.member.error, "");
  session.dispose();
});

test("does not create an order after account change", async () => {
  let ordered = false;
  const { session, calls } = setup({
    membership: async () => ({ ...member, user_id: "another" }),
    makeOrder: async () => {
      ordered = true;
      return makeOrder();
    },
  });
  await session.checkout({ kind: "plan", product });
  assert.equal(ordered, false);
  assert.ok(calls.includes("closed"));
  assert.ok(session.store.actionError);
  session.dispose();
});

test("closing during the identity check discards a late response before creating an order", async () => {
  let orders = 0;
  const check = Promise.withResolvers<MembershipInfo>();
  const { session, calls } = setup({
    membership: () => check.promise,
    async makeOrder() {
      orders++;
      return makeOrder();
    },
  });
  const pending = session.checkout({ kind: "plan", product });
  session.dispose();
  check.resolve(member);
  await pending;
  assert.equal(orders, 0);
  assert.deepEqual([...new Set(calls)], ["reserve", "closed"]);
});

test("in the desktop shell checkout opens in the system browser without reserving a tab", async () => {
  const { answer, order } = commerce();
  const { session, calls, focus } = setup({ order }, { desktop: true });
  assert.equal(await session.checkout(plan), true);
  assert.equal(calls.includes("reserve"), false);
  assert.ok(calls.includes("external:" + URL_SAFE));
  assert.equal(session.store.order?.phase, "waiting");
  assert.equal(session.store.order?.blocked, false);
  // The desktop app never hears the payment page come back: returning to it asks about the order.
  focus();
  await tick();
  assert.deepEqual(answer.asked, ["no-1"]);
  assert.equal(session.store.order?.phase, "unpaid");
  session.dispose();
});

test("one order on double tap, asked about on return, and the plan is read again only once it is paid", async () => {
  let orders = 0;
  const { answer, order } = commerce();
  const { session, calls, focus } = setup({
    order,
    async makeOrder() {
      orders++;
      return makeOrder();
    },
  });
  await Promise.all([session.checkout(plan), session.checkout(plan)]);
  assert.equal(orders, 1);
  assert.equal(calls.filter(c => c === "reserve").length, 1);
  assert.deepEqual({ ...session.store.order }, {
    phase: "waiting", kind: "plan", tier: "lite", trial: undefined, firstMonth: undefined, checkoutUrl: URL_SAFE, blocked: false, shown: true,
  });
  focus();
  await tick();
  assert.equal(orders, 1);
  assert.equal(calls.includes("refresh"), false);
  assert.equal(session.store.order?.checkoutUrl, URL_SAFE);

  answer.status = "fulfilled";
  focus();
  await tick();
  assert.equal(session.store.order?.phase, "fulfilled");
  assert.equal(session.store.order?.checkoutUrl, "", "a paid order cannot be paid again");
  assert.equal(calls.filter(c => c === "refresh").length, 1);
  session.closeOrder();
  assert.equal(session.store.order, null);
  focus();
  await tick();
  assert.equal(answer.asked.length, 2, "a settled order is no longer asked about");
  session.dispose();
});

test("a blocked pop-up keeps the order and its payment page to open by hand", async () => {
  let orders = 0;
  const { session, calls } = setup(
    {
      async makeOrder() {
        orders++;
        return makeOrder();
      },
    },
    { canOpen: false },
  );
  await session.checkout(plan);
  assert.equal(session.store.order?.phase, "waiting");
  assert.equal(session.store.order?.blocked, true);
  assert.equal(session.store.order?.checkoutUrl, URL_SAFE);
  assert.equal(session.store.actionError, "");
  assert.equal(orders, 1);
  assert.equal(calls.filter(c => c === "reserve").length, 1);
  session.dispose();
});

test("another plan can be bought while one order is waiting, and only the new order is followed", async () => {
  const { answer, order } = commerce();
  const keys: string[] = [];
  const { session, focus, returned } = setup({
    order,
    async makeOrder({ product: bought }, key) {
      keys.push(key);
      return { order_no: "no-" + bought.sku_code, checkout_url: URL_SAFE };
    },
  });
  await session.checkout(plan);
  session.closeOrder();
  assert.equal(session.store.order?.shown, false, "closing the dialog does not drop an open order");
  await session.checkout({ kind: "plan", product: plus });
  assert.equal(session.store.order?.tier, "plus");
  assert.equal(session.store.order?.shown, true);
  assert.deepEqual(keys, ["intent-1", "intent-2"]);
  focus();
  await tick();
  assert.deepEqual(answer.asked, ["no-plus-month"]);
  assert.equal(returned({ orderNo: "no-first", outcome: "success" }), false);
  session.dispose();
});

test("another plan that commerce refuses leaves the waiting order as it was", async () => {
  const { session } = setup({
    async makeOrder({ product: bought }) {
      if (bought === product) return makeOrder();
      throw Object.assign(new Error("refused"), { reason: "rejected" });
    },
  });
  await session.checkout(plan);
  await session.checkout({ kind: "plan", product: plus });
  assert.equal(session.store.actionError, "accountCenter.openError");
  assert.equal(session.store.order?.tier, "lite");
  assert.equal(session.store.order?.phase, "waiting");
  session.dispose();
});

test("a replaced checkout that was already paid is followed instead of taking a second payment", async () => {
  const { answer, order } = commerce("fulfilled");
  const { session, calls } = setup({
    order,
    async makeOrder({ product: bought }) {
      if (bought === product) return makeOrder();
      throw Object.assign(new Error("paid"), { reason: "rejected", refusal: "checkout_paid" });
    },
  });
  await session.checkout(plan);
  await session.checkout({ kind: "plan", product: plus });
  await tick();
  assert.deepEqual(answer.asked, ["no-1"]);
  assert.equal(session.store.order?.phase, "fulfilled");
  assert.equal(session.store.order?.tier, "lite");
  assert.equal(session.store.actionError, "");
  assert.equal(calls.filter(c => c === URL_SAFE).length, 1);
  assert.ok(calls.includes("closed"), "the tab reserved for the second payment closes");
  session.dispose();
});

test("an already paid checkout this page does not know is said and the plan read again", async () => {
  const { session, calls } = setup({
    makeOrder: async () => {
      throw Object.assign(new Error("paid"), { reason: "rejected", refusal: "checkout_paid" });
    },
  });
  await session.checkout(plan);
  await tick();
  assert.equal(session.store.notice, "accountCenter.alreadyPaid");
  assert.equal(session.store.actionError, "");
  assert.equal(session.store.order, null);
  assert.ok(calls.includes("closed"));
  assert.ok(calls.includes("refresh"));
  session.dispose();
});

const trialProduct: CatalogProduct = { ...product, trial: { days: 7, amount: 100, regular_amount: 2000 } };

test("a plan offered with a paid trial is ordered and followed as the trial", async () => {
  const bought: unknown[] = [];
  const { session } = setup({
    products: async () => [trialProduct, plus],
    async makeOrder({ product: ordered }) {
      bought.push(ordered.trial);
      return makeOrder();
    },
  });
  await session.checkout({ kind: "plan", product: trialProduct });
  assert.deepEqual(bought, [trialProduct.trial]);
  assert.deepEqual(session.store.order?.trial, trialProduct.trial);
  session.dispose();
});

test("a refused paid trial shows the regular price and buys nothing until the user chooses again", async () => {
  const keys: string[] = [];
  const { session, calls } = setup({
    products: async () => [product, plus],
    async makeOrder({ product: ordered }, key) {
      keys.push(key);
      if (!ordered.trial) return makeOrder();
      throw Object.assign(new Error("trial"), { reason: "rejected", refusal: "trial_unavailable" });
    },
  });
  await session.checkout({ kind: "plan", product: trialProduct });
  assert.equal(session.store.notice, "accountCenter.paidTrial.unavailable");
  assert.equal(session.store.actionError, "");
  assert.equal(session.store.order, null);
  assert.equal(session.store.plans.data?.[0].trial, undefined);
  assert.ok(calls.includes("closed"));
  await session.checkout(plan);
  assert.deepEqual(keys, ["intent-1", "intent-2"]);
  assert.equal(session.store.order?.trial, undefined);
  session.dispose();
});

const launch = { key: "lite", name: { en: "Launch" }, ends_at: "2099-01-01T00:00:00Z", regular_amount: 1500, first_period_only: true, new_members_only: true };

test("a first month at the price for new members is followed with what comes after it, and a refusal sells nothing", async () => {
  const newMember: CatalogProduct = { ...product, amount: 100, campaign: launch };
  let refused = false;
  const { session, calls } = setup({
    products: async () => [refused ? product : newMember, plus],
    async makeOrder({ product: ordered }) {
      if (!refused || !ordered.campaign) return makeOrder();
      throw Object.assign(new Error("price"), { reason: "rejected", refusal: "new_member_price_unavailable" });
    },
  });
  await session.checkout({ kind: "plan", product: newMember });
  assert.deepEqual(session.store.order?.firstMonth, { amount: 100, renewal: 1500, currency: product.currency });
  refused = true;
  await session.checkout({ kind: "plan", product: newMember });
  assert.equal(session.store.notice, "accountCenter.firstMonth.unavailable");
  assert.equal(session.store.order, null);
  assert.equal(session.store.plans.data?.[0].campaign, undefined);
  assert.ok(calls.includes("closed"));
  session.dispose();
});

test("an order without a payment page is confirmed at once and closes the reserved tab", async () => {
  const { order } = commerce("fulfilled");
  const { session, calls } = setup({ order, makeOrder: async () => ({ order_no: "no-1" }) });
  await session.checkout(plan);
  await tick();
  assert.ok(calls.includes("closed"));
  assert.equal(session.store.order?.phase, "fulfilled");
  session.dispose();
});

test("a returned payment page asks commerce and each outcome is said as it is", async () => {
  for (const status of ["fulfilled", "refunded", "cancelled", "failed"] as const) {
    const { answer, order } = commerce(status);
    const { session, calls, returned } = setup({ order });
    await session.checkout(plan);
    const orders = calls.filter(c => c === "reserve").length;
    assert.equal(returned({ orderNo: "no-1", outcome: "success" }), true);
    assert.equal(session.store.order?.phase, "confirming");
    await tick();
    assert.equal(session.store.order?.phase, status);
    assert.equal(session.store.order?.checkoutUrl, "");
    assert.deepEqual(answer.asked, ["no-1"]);
    assert.equal(calls.filter(c => c === "reserve").length, orders);
    assert.equal(calls.includes("refresh"), status === "fulfilled" || status === "refunded");
    session.dispose();
  }
});

test("only the page that opened a payment takes its return", async () => {
  const { answer, order } = commerce();
  const { session, returned } = setup({ order });
  assert.equal(returned({ orderNo: "no-1", outcome: "success" }), false);
  await session.checkout(plan);
  assert.equal(returned({ orderNo: "no-2", outcome: "success" }), false);
  assert.equal(returned({}), false, "this page did not open the billing portal");
  assert.equal(session.store.order?.phase, "waiting");
  assert.deepEqual(answer.asked, []);
  session.dispose();
  assert.equal(returned({ orderNo: "no-1", outcome: "success" }), false);
});

test("a paid order is asked about until it takes effect", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { answer, order } = commerce("payment_confirmed");
  answer.paid = true;
  const { session, calls, clock, returned } = setup({ order });
  await session.checkout(plan);
  returned({ orderNo: "no-1", outcome: "success" });
  await tick();
  assert.equal(session.store.order?.phase, "activating");
  assert.equal(session.store.order?.checkoutUrl, "");
  assert.equal(calls.includes("refresh"), false);
  answer.status = "fulfilled";
  clock.ms += 5000;
  t.mock.timers.tick(5000);
  await tick();
  assert.equal(session.store.order?.phase, "fulfilled");
  assert.equal(calls.filter(c => c === "refresh").length, 1);
  session.dispose();
});

for (const [name, phase] of [["stays open", "pending"], ["cannot be read", "unknown"], ["belongs to another order", "unknown"]] as const)
  test(`an order that ${name} for a minute ends as ${phase} and can be asked about again`, async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let settled = false;
    let asked = 0;
    const { session, calls, clock, returned } = setup({
      async order(order_no) {
        asked++;
        if (settled) return { order_no, overall_status: "fulfilled" };
        if (name === "cannot be read") throw new Error("offline");
        return name === "stays open" ? { order_no, overall_status: "pending" } : { order_no: "another", overall_status: "fulfilled" };
      },
    });
    await session.checkout(plan);
    returned({ orderNo: "no-1", outcome: "success" });
    await tick();
    assert.equal(session.store.order?.phase, "confirming");
    for (let i = 0; i < 20; i++) {
      clock.ms += 5000;
      t.mock.timers.tick(5000);
      await tick();
    }
    assert.equal(session.store.order?.phase, phase);
    assert.equal(calls.includes("refresh"), false);
    const before = asked;
    t.mock.timers.tick(60_000);
    await tick();
    assert.equal(asked, before, "asking stops after the minute");

    settled = true;
    session.refreshOrder();
    assert.equal(session.store.order?.phase, "confirming");
    await tick();
    assert.equal(session.store.order?.phase, "fulfilled");
    session.dispose();
  });

test("an order paid while its dialog is closed shows its result, one that lapsed there does not", async () => {
  for (const [status, shown] of [["fulfilled", true], ["failed", true], ["expired", false]] as const) {
    const { order } = commerce(status);
    const { session, focus } = setup({ order });
    await session.checkout(plan);
    session.closeOrder();
    focus();
    await tick();
    assert.equal(session.store.order?.shown ?? false, shown, status);
    session.dispose();
  }
});

test("leaving the payment page without paying offers the same page again", async () => {
  let orders = 0;
  const { answer, order } = commerce();
  const { session, calls, returned } = setup({
    order,
    async makeOrder() {
      orders++;
      return makeOrder();
    },
  });
  await session.checkout(plan);
  assert.equal(returned({ orderNo: "no-1", outcome: "cancel" }), true);
  await tick();
  assert.deepEqual(answer.asked, ["no-1"]);
  assert.equal(session.store.order?.phase, "unpaid");
  assert.equal(session.retryOrder(), "opened");
  assert.equal(session.store.order?.phase, "waiting");
  assert.equal(calls.at(-1), "external:" + URL_SAFE);
  assert.equal(orders, 1);
  session.dispose();
});

test("leaving the payment page is still said when the user is back on this page before commerce answers", async () => {
  const { order } = commerce();
  const { session, focus, returned } = setup({ order });
  await session.checkout(plan);
  returned({ orderNo: "no-1", outcome: "cancel" });
  // The payment tab closes right after it handed over, which gives this page the focus.
  focus();
  await tick();
  assert.equal(session.store.order?.phase, "unpaid");
  session.dispose();
});

test("coming back without having paid asks whether to go on, and paying later still shows its result", async () => {
  const { answer, order } = commerce();
  const { session, focus } = setup({ order }, { desktop: true });
  await session.checkout(plan);
  focus();
  await tick();
  assert.equal(session.store.order?.phase, "unpaid");
  assert.equal(session.retryOrder(), "opened");
  assert.equal(session.store.order?.phase, "waiting");
  focus();
  await tick();
  assert.equal(session.store.order?.phase, "unpaid");
  answer.status = "fulfilled";
  focus();
  await tick();
  assert.equal(session.store.order?.phase, "fulfilled");
  session.dispose();
});

test("an order whose dialog was closed is not brought up again until it has a result", async () => {
  const { answer, order } = commerce();
  const { session, focus } = setup({ order });
  await session.checkout(plan);
  focus();
  await tick();
  session.closeOrder("other_plan");
  focus();
  await tick();
  assert.equal(session.store.order?.shown, false);
  answer.status = "fulfilled";
  focus();
  await tick();
  assert.equal(session.store.order?.shown, true);
  assert.equal(session.store.order?.phase, "fulfilled");
  session.dispose();
});

test("a payment page the browser blocked still waits to be opened", async () => {
  const { order } = commerce();
  const { session, focus } = setup({ order }, { canOpen: false });
  await session.checkout(plan);
  assert.equal(session.store.order?.blocked, true);
  focus();
  await tick();
  assert.equal(session.store.order?.phase, "waiting");
  session.openedOrder();
  focus();
  await tick();
  assert.equal(session.store.order?.phase, "unpaid");
  session.dispose();
});

test("an order commerce cannot answer for is never said to be unpaid", async () => {
  let offline = true;
  const { session, focus, returned } = setup({
    async order(order_no) {
      if (offline) throw new Error("offline");
      return { order_no, overall_status: "pending" };
    },
  });
  await session.checkout(plan);
  focus();
  await tick();
  assert.equal(session.store.order?.phase, "waiting");
  returned({ orderNo: "no-1", outcome: "cancel" });
  await tick();
  assert.equal(session.store.order?.phase, "unknown");
  offline = false;
  session.refreshOrder();
  await tick();
  assert.equal(session.store.order?.phase, "unpaid");
  session.dispose();
});

test("a payment page left without paying never hides a payment that went through", async () => {
  const { answer, order } = commerce("paid");
  answer.paid = true;
  const { session, returned } = setup({ order });
  await session.checkout(plan);
  returned({ orderNo: "no-1", outcome: "cancel" });
  await tick();
  assert.equal(session.store.order?.phase, "activating");
  answer.status = "fulfilled";
  session.refreshOrder();
  await tick();
  assert.equal(session.store.order?.phase, "fulfilled");
  session.dispose();
});

test("a pending badge refresh keeps the failed order's retry and selection", async () => {
  const { order } = commerce("failed");
  const pending = Promise.withResolvers<MembershipInfo>();
  const paid = { ...member, is_vip: true, vip_level: "lite", vip_billing_period: "month" };
  const purchases: string[] = [];
  let refresh = false;
  const { session, focus } = setup({
    order,
    membership: async () => {
      if (!refresh) return paid;
      refresh = false;
      return pending.promise;
    },
    async makeOrder({ product }) {
      purchases.push(product.sku_code);
      return makeOrder();
    },
  }, { desktop: true });
  await session.read("member");
  await session.checkout({ kind: "plan", product: plus });
  refresh = true;
  session.followMembership();
  focus();
  await tick();
  assert.equal(session.store.order?.phase, "failed");
  assert.equal(session.retryOrder(), "opened");
  await tick();
  pending.resolve(paid);
  await tick();
  assert.deepEqual(purchases, ["plus-month", "plus-month"]);
  assert.equal(session.store.order?.phase, "waiting");
  session.dispose();
});

test("a late badge response cannot undo the plan confirmed before a retry", async () => {
  const { order } = commerce("failed");
  const pending = Promise.withResolvers<MembershipInfo>();
  const lite = { ...member, is_vip: true, vip_level: "lite", currentSubscription: product };
  const upgraded = { ...lite, vip_level: "plus", currentSubscription: plus };
  let membership: Promise<MembershipInfo> = Promise.resolve(lite);
  let orders = 0;
  const { session, focus } = setup({
    order,
    membership: () => membership,
    async makeOrder() {
      orders++;
      return makeOrder();
    },
  }, { desktop: true });
  await session.read("member");
  await session.checkout({ kind: "plan", product: plus });
  focus();
  await tick();
  assert.equal(session.store.order?.phase, "failed");
  membership = pending.promise;
  session.followMembership();
  membership = Promise.resolve(upgraded);
  assert.equal(session.retryOrder(), "opened");
  await tick();
  assert.equal(orders, 1);
  assert.equal(session.store.member.data?.vip_level, "plus");
  pending.resolve(lite);
  await tick();
  assert.equal(session.store.member.data?.vip_level, "plus");
  session.dispose();
});

test("a failed badge refresh does not block retrying a credit top-up", async () => {
  const { order } = commerce("failed");
  const paid = { ...member, is_vip: true, vip_level: "lite" };
  let offline = false;
  const amounts: (number | undefined)[] = [];
  const { session, focus, clock } = setup({
    order,
    membership: async () => {
      if (offline) throw new Error("offline");
      return paid;
    },
    async makeOrder({ amount }) {
      amounts.push(amount);
      return makeOrder();
    },
  });
  await session.read("member");
  await session.checkout({ kind: "topup", product: credit, amount: 700 });
  focus();
  await tick();
  assert.equal(session.store.order?.phase, "failed");
  clock.ms += 60_000;
  offline = true;
  session.preload("badge");
  await tick();
  offline = false;
  assert.equal(session.retryOrder(), "opened");
  await tick();
  assert.deepEqual(amounts, [700, 700]);
  assert.equal(session.store.order?.phase, "waiting");
  session.dispose();
});

test("trying a failed order again takes a new order for the same plan at its current price", async () => {
  const bought: { amount: number; key: string }[] = [];
  const { order } = commerce("failed");
  let price = product.amount;
  const { session, focus } = setup({
    order,
    products: async () => [{ ...product, amount: price }],
    async makeOrder({ product: chosen }, key) {
      bought.push({ amount: chosen.amount, key });
      return makeOrder();
    },
  });
  await session.read("plans");
  await session.checkout(plan);
  focus();
  await tick();
  assert.equal(session.store.order?.phase, "failed");
  price = 1500;
  await session.read("plans");
  assert.equal(session.retryOrder(), "opened");
  await tick();
  assert.deepEqual(bought, [{ amount: 2000, key: "intent-1" }, { amount: 1500, key: "intent-2" }]);
  assert.equal(session.store.order?.phase, "waiting");
  session.dispose();
});

test("a payment that came back with no page following it is taken over and named from the catalog", async () => {
  const { answer, order } = commerce("fulfilled");
  const { session, calls } = setup({ order });
  await session.read("plans");
  session.resumePayment({ orderNo: "no-9", outcome: "success", sku: "plus-month" });
  assert.equal(session.store.order?.phase, "confirming");
  await tick();
  assert.deepEqual(answer.asked, ["no-9"]);
  assert.equal(session.store.order?.phase, "fulfilled");
  assert.equal(session.store.order?.kind, "plan");
  assert.equal(session.store.order?.tier, "plus");
  assert.equal(calls.includes("reserve"), false);
  session.dispose();
});

test("a taken over payment is named even when commerce answers about the order before the catalog", async () => {
  const catalog = Promise.withResolvers<void>();
  const { order } = commerce("fulfilled");
  const { session } = setup({
    order,
    // Like fetch: a superseded read ends at once.
    products: (_kind, signal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
        void catalog.promise.then(() => resolve([product, plus]));
      }),
  });
  session.resumePayment({ orderNo: "no-9", outcome: "success", sku: "plus-month" });
  await tick();
  catalog.resolve();
  await tick();
  await tick();
  assert.equal(session.store.order?.phase, "fulfilled");
  assert.equal(session.store.order?.kind, "plan");
  assert.equal(session.store.order?.tier, "plus");
  session.dispose();
});

test("a cancelled payment taken over from another page starts over with the same choice", async () => {
  for (const [sku, next] of [["first", "opened"], ["credits", "topup"]] as const) {
    const sold: string[] = [];
    const { order } = commerce("expired");
    const { session } = setup({
      order,
      async makeOrder({ product: chosen }) {
        sold.push(chosen.sku_code);
        return makeOrder();
      },
    });
    await session.read("plans");
    session.resumePayment({ orderNo: "no-9", outcome: "cancel", sku });
    await tick();
    assert.equal(session.store.order?.phase, "cancelled");
    assert.equal(session.retryOrder(), next);
    await tick();
    assert.deepEqual(sold, next === "opened" ? ["first"] : []);
    assert.equal(session.store.order?.phase, next === "opened" ? "waiting" : undefined);
    session.dispose();
  }
  // With no catalog to name it, the user chooses again.
  const { session } = setup({
    order: commerce("expired").order,
    products: async () => { throw new Error("offline"); },
  });
  session.resumePayment({ orderNo: "no-9", outcome: "cancel", sku: "first" });
  await tick();
  assert.equal(session.retryOrder(), "plans");
  assert.equal(session.store.order, null);
  session.dispose();
});

test("the billing portal coming back only reads the plan again, without claiming a purchase", async () => {
  let fresh = 0;
  const { session, returned } = setup({
    async membership(_signal, refresh) {
      if (refresh) fresh++;
      return { ...member, billing_portal_enabled: true };
    },
    portal: async () => ({ url: "https://billing.stripe.com/session" }),
  });
  session.resumePayment({});
  await tick();
  assert.equal(fresh, 1);
  assert.equal(await session.portal(), true);
  assert.equal(returned({}), true);
  await tick();
  assert.equal(fresh, 2);
  assert.equal(returned({}), false, "one return per opened portal");
  assert.equal(session.store.notice, "");
  assert.equal(session.store.order, null);
  session.dispose();
});

test("a plan activated elsewhere cannot be purchased again from an old confirmation", async () => {
  const { session, calls } = setup({
    membership: async () => ({ ...member, is_vip: true, currentSubscription: product }),
    makeOrder,
  });
  assert.equal(await session.checkout({ kind: "plan", product }), undefined);
  assert.equal(session.store.member.data?.is_vip, true);
  assert.equal(session.store.order, null);
  assert.deepEqual(calls, ["reserve", "closed"]);
  session.dispose();
});

test("stale prices block checkout until retry finishes, and expired identity clears prior data", async () => {
  let failure = false;
  const { session, calls } = setup({
    products: async () => {
      if (failure) throw new Error("offline");
      return [product];
    },
    membership: async () => {
      if (failure) throw { reason: "session" };
      return member;
    },
  });
  await session.read("member");
  await session.read("plans");
  failure = true;
  await session.read("plans");
  assert.equal(session.store.plans.data?.[0]?.amount, product.amount);
  await session.checkout({ kind: "plan", product });
  assert.ok(!calls.includes("reserve"));
  failure = false;
  assert.ok(session.store.plans.error);
  const retry = session.read("plans");
  assert.equal(session.store.plans.error, "");
  assert.equal(session.store.plans.busy, true);
  await session.checkout({ kind: "plan", product });
  await retry;
  assert.ok(!calls.includes("reserve"));
  assert.equal(session.store.plans.error, "");
  failure = true;
  await session.read("member");
  assert.equal(session.store.member.data, undefined);
  assert.equal(session.store.member.error, "common.credits.sessionExpired");
  session.dispose();
});

test("an invalid link closes the empty tab and never becomes the visible payment target", async () => {
  const { session, calls } = setup({
    async makeOrder() {
      return { order_no: "n", checkout_url: "http://untrusted.invalid/pay" };
    },
  });
  assert.equal(await session.checkout({ kind: "plan", product }), undefined);
  assert.deepEqual(calls, ["reserve", "membership", "closed"]);
  assert.equal(session.store.order, null);
  assert.equal(session.store.externalLink, "");
  session.dispose();
});

test("dokod.ai payment links are trusted, look-alike hosts are not", async () => {
  for (const [url, trusted] of [
    ["https://dokod.ai/pay/1", true],
    ["https://pay.dokod.ai/pay/1", true],
    ["https://evildokod.ai/pay/1", false],
    ["https://dokod.ai.evil.example/pay/1", false],
    ["https://dokod.ai:8443/pay/1", false],
  ] as const) {
    const { session, calls } = setup({
      async makeOrder() {
        return { order_no: "n", checkout_url: url };
      },
    });
    await session.checkout({ kind: "plan", product });
    assert.equal(calls.includes(url), trusted, url);
    assert.equal(calls.includes("closed"), !trusted, url);
    session.dispose();
  }
});

test("manual retry uses the same checkout intent after a timeout and never retries in the background", async () => {
  const keys: string[] = [];
  const { session } = setup({
    async makeOrder(_, key) {
      keys.push(key);
      if (keys.length === 1) throw new Error("timeout");
      return makeOrder();
    },
  });
  await session.checkout({ kind: "plan", product });
  assert.ok(session.store.actionError);
  assert.equal(keys.length, 1);
  await session.checkout({ kind: "plan", product });
  assert.deepEqual(keys, ["intent-1", "intent-1"]);
  session.dispose();
});

test("cancels late results when a tab is dismissed or a new usage period supersedes a request", async () => {
  const reads: Array<{ signal: AbortSignal; complete: (c: string) => void }> = [];
  const { session } = setup({
    usage: async (_, signal) =>
      new Promise(resolve => reads.push({ signal, complete: c => resolve({ items: [], next_cursor: c }) })),
  });
  const prior = session.read("usage");
  session.changePeriod(30);
  assert.equal(reads[0].signal.aborted, true);
  reads[1].complete("latest");
  await tick();
  reads[0].complete("first");
  await prior;
  assert.equal(session.store.usage.data?.next, "latest");
  const closing = session.read("usage");
  session.dispose();
  assert.equal(reads[2].signal.aborted, true);
  reads[2].complete("old");
  await closing;
  assert.equal(session.store.usage.data?.next, "latest");
});


test("exports the selected period across all cursors without mutating the visible page", async () => {
  const cursors: Array<string | undefined> = [];
  const { session, calls, saving } = setup({
    async usage(filter) {
      cursors.push(filter.cursor);
      return {
        items: [
          {
            group_id: "row",
            first_created_at: "2026-02-14T03:00:00Z",
            total_change_credits: "-0.1",
            meta: { model: filter.cursor ? "second" : "first" },
          },
        ],
        next_cursor: filter.cursor ? undefined : "next",
      };
    },
  });
  const save = Promise.withResolvers<void>();
  saving(save.promise);
  const exporting = session.exportUsage(["Time", "Credits", "Model", "Request"], "Cloud Computer time");
  await new Promise(resolve => setImmediate(resolve));
  await session.exportUsage(["Time", "Credits", "Model", "Request"], "Cloud Computer time");
  assert.equal(session.store.busyAction, "export");
  save.resolve();
  await exporting;
  assert.equal(session.store.busyAction, "");
  assert.deepEqual(cursors, [undefined, "next"]);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes("first") && calls[0].includes("second"));
  assert.equal(session.store.usage.data, undefined);
  session.dispose();
});
test("disposing before an order is sent sends none, while disposing mid-order keeps the request alive and drops its answer", async () => {
  let sent = 0;
  const check = Promise.withResolvers<MembershipInfo>();
  const early = setup({
    membership: () => check.promise,
    async makeOrder() {
      sent++;
      return makeOrder();
    },
  });
  const unsent = early.session.checkout(plan);
  // Closing right after the identity check resolves (microtask boundary) must not send it either.
  check.resolve(member);
  early.session.dispose();
  await unsent;
  assert.equal(sent, 0);

  const started = Promise.withResolvers<AbortSignal>();
  const answer = Promise.withResolvers<{ order_no: string; checkout_url?: string }>();
  const late = setup({
    makeOrder(_selection, _key, signal) {
      started.resolve(signal);
      return answer.promise;
    },
  });
  const pending = late.session.checkout(plan);
  const signal = await started.promise;
  late.session.dispose();
  assert.equal(signal.aborted, false);
  assert.ok(late.calls.includes("closed"), "the blank tab closes at once");
  answer.resolve(await makeOrder());
  await pending;
  assert.equal(late.session.store.order, null);
  assert.equal(late.calls.includes(URL_SAFE), false);
});

test("disposing drops a late order status and never closes a payment tab already handed over", async () => {
  const status = Promise.withResolvers<{ order_no: string; overall_status: string }>();
  const { session, calls, focus } = setup({ order: () => status.promise });
  await session.checkout(plan);
  focus();
  session.dispose();
  status.resolve({ order_no: "no-1", overall_status: "fulfilled" });
  await tick();
  assert.equal(session.store.order, null);
  assert.equal(calls.includes("refresh"), false);
  assert.equal(calls.includes("closed"), false);
});

const vip: MembershipInfo = {
  ...member,
  is_vip: true,
  vip_level: "plus",
  vip_billing_period: "month",
  currentSubscription: { ...product, sku_code: "plus-month", tier_key: "plus" },
};
const preview = {
  from_sku_code: "plus-month",
  to_sku_code: "lite-month",
  kind: "downgrade",
  currency: "usd",
  new_plan_amount: 1000,
  proration_credit: 0,
  amount_due: 0,
  proration_date: 1771400000,
  effective_at: "2026-03-18T00:00:00Z",
};

test("a downgrade previews, then schedules with the previewed price and one idempotency key", async () => {
  const sent: unknown[] = [];
  let fail = true;
  const scheduled = { change_no: "c1", kind: "downgrade", status: "scheduled", from_sku_code: "plus-month", to_sku_code: "lite-month", effective_at: preview.effective_at };
  const { session } = setup({
    membership: async () => vip,
    previewPlanChange: async () => preview,
    planChange: async () => (fail ? null : scheduled),
    changePlan: async (selection, key) => {
      sent.push([selection, key]);
      if (fail) throw new Error("timeout");
      return scheduled;
    },
  });
  await session.read("member");
  const lite = { ...product, sku_code: "lite-month", change_action: "downgrade" as const };
  await session.previewChange(lite, "Lite");
  assert.equal(session.store.planChange?.phase, "preview");
  assert.equal(session.store.planChange?.kind, "downgrade");

  // An uncertain failure that commerce has no record of stays an error; retrying reuses the key.
  await session.confirmChange();
  assert.equal(session.store.planChange?.phase, "error");
  assert.equal(session.store.planChange?.error, "accountCenter.changeFailed");
  session.store.planChange!.phase = "preview";
  fail = false;
  await session.confirmChange();
  assert.equal(session.store.planChange?.phase, "done");
  assert.equal(session.store.change.data?.status, "scheduled");
  assert.deepEqual(sent, [
    [{ skuCode: "lite-month", prorationDate: preview.proration_date, entry: { source: "workbench", point: undefined } }, "intent-1"],
    [{ skuCode: "lite-month", prorationDate: preview.proration_date, entry: { source: "workbench", point: undefined } }, "intent-1"],
  ]);
  session.closeChange();
  assert.equal(session.store.planChange, null);
  session.dispose();
});

test("a refused change shows the commerce reason and a free account cannot open a change", async () => {
  const { session } = setup({
    membership: async () => vip,
    previewPlanChange: async () => {
      throw Object.assign(new Error("refused"), { refusal: "cancel_at_period_end" });
    },
  });
  await session.read("member");
  await session.previewChange({ ...product, sku_code: "ultra-month", tier_key: "ultra" }, "Ultra");
  assert.equal(session.store.planChange?.error, "accountCenter.changeRefused.cancel_at_period_end");
  session.dispose();

  const free = setup({ previewPlanChange: async () => assert.fail("free accounts subscribe through checkout") });
  await free.session.read("member");
  await free.session.previewChange(product, "Lite");
  assert.equal(free.session.store.planChange, null);
  free.session.dispose();
});

test("an expired preview is priced again and confirmed in place", async () => {
  const sent: number[] = [];
  let priced = 0;
  const { session } = setup({
    membership: async () => vip,
    previewPlanChange: async () => ({ ...preview, kind: "upgrade", to_sku_code: "ultra-month", amount_due: 9000 + ++priced, proration_date: priced }),
    changePlan: async selection => {
      sent.push(selection.prorationDate ?? 0);
      if (sent.length === 1) throw Object.assign(new Error("expired"), { reason: "rejected", refusal: "proration_date_invalid" });
      return { change_no: "c2", kind: "upgrade", status: "applied", from_sku_code: "plus-month", to_sku_code: "ultra-month" };
    },
  });
  await session.read("member");
  await session.previewChange({ ...product, sku_code: "ultra-month", tier_key: "ultra", change_action: "upgrade" as const }, "Ultra");
  await session.confirmChange();
  assert.equal(session.store.planChange?.phase, "preview");
  assert.equal(session.store.planChange?.preview?.amount_due, 9002);
  assert.equal(session.store.planChange?.error, "accountCenter.changeRefused.proration_date_invalid");
  await session.confirmChange();
  assert.equal(session.store.planChange?.phase, "done");
  assert.equal(session.store.planChange?.error, undefined);
  assert.deepEqual(sent, [1, 2]);
  session.dispose();
});

test("an applied upgrade reports done only once the new membership is shown", async () => {
  let current = vip;
  let answer = () => {};
  const { session } = setup({
    membership: async (_signal, refresh) => {
      if (refresh) await new Promise<void>(resolve => (answer = resolve));
      return current;
    },
    previewPlanChange: async () => ({ ...preview, kind: "upgrade", to_sku_code: "ultra-month" }),
    changePlan: async () => {
      current = { ...vip, vip_level: "ultra", currentSubscription: { ...product, sku_code: "ultra-month", tier_key: "ultra" } };
      return { change_no: "c3", kind: "upgrade", status: "applied", from_sku_code: "plus-month", to_sku_code: "ultra-month" };
    },
  });
  await session.read("member");
  await session.previewChange({ ...product, sku_code: "ultra-month", tier_key: "ultra", change_action: "upgrade" as const }, "Ultra");
  const confirming = session.confirmChange();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(session.store.planChange?.phase, "applying");
  answer();
  await confirming;
  assert.equal(session.store.planChange?.phase, "done");
  assert.equal(session.store.member.data?.vip_level, "ultra");
  // The new membership is on the bought tier; the change still came from another one.
  assert.equal(session.store.planChange?.sameTier, false);
  session.dispose();
});

test("keeping the plan cancels the scheduled change", async () => {
  let scheduled = true;
  const { session } = setup({
    membership: async () => vip,
    planChange: async () =>
      scheduled
        ? { change_no: "c1", kind: "downgrade", status: "scheduled", from_sku_code: "plus-month", to_sku_code: "lite-month" }
        : null,
    cancelPlanChange: async () => {
      scheduled = false;
      return { change_no: "c1", kind: "downgrade", status: "canceled", from_sku_code: "plus-month", to_sku_code: "lite-month" };
    },
  });
  await session.read("change");
  assert.equal(session.store.change.data?.status, "scheduled");
  await session.keepPlan();
  assert.equal(session.store.notice, "accountCenter.kept");
  assert.equal(session.store.change.data, null);
  session.dispose();
});

test("the token period switch re-reads only the token usage, keeps the old numbers meanwhile and drops a late answer", async () => {
  const reads: { days: number; signal: AbortSignal; answer(): void }[] = [];
  let others = 0;
  const { session } = setup({
    machineMinutesUsage: async () => {
      others++;
      return null;
    },
    overview: async () => ({}) as never,
    usage: async () => ({ items: [] }) as never,
    tokenUsage: (days, signal) =>
      new Promise(resolve => {
        reads.push({ days, signal, answer: () => resolve(tokenUsage(days === 7 ? "2026-02-12" : "2026-01-20")) });
      }),
  });
  session.visit("usage");
  assert.equal(session.store.tokenDays, 7);
  assert.equal(reads[0]!.days, 7);
  reads[0]!.answer();
  await tick();

  session.changeTokenPeriod(30);
  assert.equal(session.store.tokenUsage.busy, true);
  assert.equal(session.store.tokenUsage.data?.firstDate, "2026-02-12");
  session.changeTokenPeriod(7);
  assert.equal(reads[1]!.signal.aborted, true);
  assert.equal(session.store.tokenUsage.data?.firstDate, "2026-02-12");
  assert.equal(session.store.tokenUsage.busy, false);
  reads[1]!.answer();
  await tick();

  session.changeTokenPeriod(30);
  reads[2]!.answer();
  await tick();
  assert.equal(session.store.tokenUsage.data?.firstDate, "2026-01-20");
  assert.equal(session.store.tokenUsage.busy, false);
  session.changeTokenPeriod(7);
  assert.equal(session.store.tokenUsage.data?.firstDate, "2026-02-12");
  session.changeTokenPeriod(30);
  assert.equal(session.store.tokenUsage.data?.firstDate, "2026-01-20");
  assert.deepEqual(reads.map(read => read.days), [7, 30, 30]);
  assert.equal(others, 1);
  session.dispose();
});

test("a purchase carries and reports where the buyer set out from, through to its result", async () => {
  const { receiveTelemetrySignals } = await import("../../../shared/telemetry/signals.ts");
  const events: [string, Record<string, unknown>][] = [];
  // Drops what the earlier tests left waiting.
  receiveTelemetrySignals(() => {});
  receiveTelemetrySignals(signal => {
    if (signal.name === "event") events.push([signal.detail.name, signal.detail.properties]);
  });
  const entries: unknown[] = [];
  let refuse = true;
  const { session, focus } = setup({
    order: async orderNo => ({ order_no: orderNo, overall_status: "fulfilled" }),
    async makeOrder({ entry }) {
      entries.push(entry);
      if (refuse) throw Object.assign(new Error("refused"), { reason: "rejected", refusal: "not_for_sale" });
      return { ...(await makeOrder()), orderRef: "or_1" };
    },
  });
  try {
    session.visit("plan", "composer_banner");
    await tick();
    await session.checkout(plan);
    refuse = false;
    await session.checkout(plan);
    focus();
    await tick();
    await tick();
  } finally {
    receiveTelemetrySignals(null);
    session.dispose();
  }
  assert.deepEqual(entries, Array(2).fill({ source: "workbench", point: "composer_banner" }));
  const about = { entry_point: "composer_banner", kind: "plan", sku_code: product.sku_code };
  assert.deepEqual(events, [
    ["dokod.web.checkout_failed", { ...about, error_code: "not_for_sale" }],
    ["dokod.web.checkout_started", { ...about, order_ref: "or_1" }],
    ["dokod.web.order_settled", { ...about, outcome: "fulfilled", order_ref: "or_1" }],
  ]);
  assert.equal(JSON.stringify(events).includes("no-1"), false, "the order number stays out of the reports");
});

test("an unpaid order is reported once, with every answer the buyer gives", async () => {
  const { receiveTelemetrySignals } = await import("../../../shared/telemetry/signals.ts");
  const events: [string, Record<string, unknown>][] = [];
  receiveTelemetrySignals(() => {});
  receiveTelemetrySignals(signal => {
    if (signal.name === "event") events.push([signal.detail.name, signal.detail.properties]);
  });
  const { session, focus } = setup({
    order: commerce().order,
    makeOrder: async () => ({ ...(await makeOrder()), orderRef: "or_1" }),
  });
  try {
    session.visit("plan", "composer_banner");
    await tick();
    await session.checkout(plan);
    focus();
    await tick();
    session.retryOrder();
    focus();
    await tick();
    session.closeOrder("other_plan");
  } finally {
    receiveTelemetrySignals(null);
    session.dispose();
  }
  const about = { entry_point: "composer_banner", kind: "plan", sku_code: product.sku_code, order_ref: "or_1" };
  assert.deepEqual(events, [
    ["dokod.web.checkout_started", about],
    ["dokod.web.checkout_unpaid", about],
    ["dokod.web.checkout_answered", { ...about, choice: "continue", outcome: "unpaid" }],
    ["dokod.web.checkout_answered", { ...about, choice: "other_plan", outcome: "unpaid" }],
  ]);
});

test("a top-up receipt keeps the purchased conversion and validity through settlement", async () => {
  const { answer, order } = commerce();
  const { session, focus } = setup({ order });
  await session.checkout({ kind: "topup", product: credit, amount: 700 });
  assert.equal(session.store.order?.phase, "waiting");
  answer.status = "fulfilled";
  focus();
  await tick();
  assert.equal(session.store.order?.phase, "fulfilled");
  assert.equal(session.store.order?.topup?.credits, 1225);
  assert.equal(session.store.order?.topup?.validity?.credits_expire_days, 90);
  session.dispose();
});

for (const [scenario, sku] of [
  ["no return SKU", undefined],
  ["the original SKU but no order terms", "wallet"],
  ["a different available top-up SKU", "other"],
  ["a subscription SKU", product.sku_code],
] as const) {
  test(`a standalone top-up with ${scenario} uses the bill and balance without guessing validity`, async () => {
    const bill = {
      id: "b1", order_no: "no-9", time: "2026-12-20T01:02:03Z", product_type: "credits_topup", product_name: "Credits",
      amount_total: 700, amount_refunded: 0, currency: "usd", payment_status: "paid", status: "fulfilled", credits_amount: 1200,
    };
    const { session } = setup({
      order: commerce("fulfilled").order,
      billing: async () => ({ items: [{ ...bill, order_no: "another", credits_amount: 9000 }, bill] }),
      products: async kind => kind === "credits_topup"
        ? [
            { ...product, product_type: "credits_topup", sku_code: "wallet", credits_expire_days: 90 },
            { ...product, product_type: "credits_topup", sku_code: "other", credits_expire_days: 7 },
          ]
        : [product],
    });
    session.resumePayment({ orderNo: "no-9", outcome: "success", sku });
    await tick();
    assert.equal(session.store.order?.phase, "fulfilled");
    assert.equal(session.store.order?.kind, "topup");
    assert.equal(session.store.order?.tier, undefined);
    assert.equal(session.store.order?.topup?.credits, 1200);
    assert.equal(session.store.order?.topup?.validity, undefined);
    assert.equal(session.store.member.data?.available_credits, "35.2");
    session.dispose();
  });
}

test("a missing receipt never substitutes another bill or undoes settlement", async () => {
  const { session } = setup({
    order: commerce("fulfilled").order,
    billing: async () => ({ items: [{
      id: "b1", order_no: "another", time: "2026-12-20T01:02:03Z", product_type: "credits_topup", product_name: "Credits",
      amount_total: 700, amount_refunded: 0, currency: "usd", payment_status: "paid", status: "fulfilled", credits_amount: 1200,
    }] }),
  });
  session.resumePayment({ orderNo: "no-9", outcome: "success", sku: "wallet" });
  await tick();
  assert.equal(session.store.order?.phase, "fulfilled");
  assert.equal(session.store.order?.topup, undefined);
  session.dispose();
});

const codeOffer = { tier_key: "plus", plan_name: "Plus", months: 3, redeem_before: "2026-03-01T00:00:00Z" };
const codeMember: MembershipInfo = { ...member, is_vip: true, vip_level: "plus", vip_valid_until: "2026-05-18T00:00:00Z" };

test("a membership code shows what it gives and is redeemed once confirmed, with the new plan already read", async () => {
  let current = member;
  const sent: string[] = [];
  const { session, calls } = setup({
    membership: async () => current,
    previewMembershipCode: async code => { sent.push("preview " + code); return codeOffer; },
    redeemMembershipCode: async code => {
      sent.push("redeem " + code);
      current = codeMember;
      return { ...codeOffer, expires_at: "2026-05-18T00:00:00Z" };
    },
  });
  await session.read("member");
  session.openRedeem();
  await session.checkCode("  ");
  await session.redeemCode();
  assert.deepEqual(sent, []);
  await session.checkCode(" AAAA-BBBB-CCCC ");
  assert.equal(session.store.codeRedeem?.phase, "confirm");
  assert.deepEqual(sent, ["preview AAAA-BBBB-CCCC"]);
  await Promise.all([session.redeemCode(), session.redeemCode()]);
  assert.deepEqual(sent, ["preview AAAA-BBBB-CCCC", "redeem AAAA-BBBB-CCCC"]);
  assert.deepEqual(session.store.codeRedeem, { phase: "done", offer: { ...codeOffer, expires_at: "2026-05-18T00:00:00Z" } });
  assert.equal(session.store.member.data?.vip_level, "plus");
  assert.equal(session.store.busyAction, "");
  assert.ok(calls.includes("resumeBlocked"));
  session.closeRedeem();
  assert.equal(session.store.codeRedeem, null);
  session.dispose();
});

test("a refused membership code says why and can be typed again", async () => {
  const refuse = (refusal: string) => Object.assign(new Error("refused"), { reason: "rejected", refusal });
  let known = false;
  const { session } = setup({
    previewMembershipCode: async () => {
      if (!known) throw refuse("code_invalid");
      return codeOffer;
    },
    redeemMembershipCode: async () => { throw refuse("code_used"); },
  });
  session.openRedeem();
  await session.checkCode("AAAA");
  assert.deepEqual(session.store.codeRedeem, { phase: "enter", error: "accountCenter.redeemCode.refused.code_invalid" });
  session.clearCodeError();
  assert.deepEqual(session.store.codeRedeem, { phase: "enter" });
  known = true;
  await session.checkCode("AAAA-BBBB-CCCC");
  await session.redeemCode();
  assert.deepEqual(session.store.codeRedeem, { phase: "enter", error: "accountCenter.redeemCode.refused.code_used" });
  session.dispose();
});

test("a lost redemption answer is settled by the membership, else tried again in place", async () => {
  let current = member;
  const { session } = setup({
    membership: async () => current,
    previewMembershipCode: async () => codeOffer,
    redeemMembershipCode: async () => { throw new Error("timeout"); },
  });
  session.openRedeem();
  await session.checkCode("AAAA-BBBB-CCCC");
  await session.redeemCode();
  assert.deepEqual(session.store.codeRedeem, { phase: "confirm", code: "AAAA-BBBB-CCCC", offer: codeOffer, error: "accountCenter.redeemCode.failed" });
  current = codeMember;
  await session.redeemCode();
  assert.deepEqual(session.store.codeRedeem, { phase: "done", offer: { ...codeOffer, expires_at: codeMember.vip_valid_until } });
  session.dispose();
});

test("closing the code while it is checked drops the answer, and closing waits for a redemption", async () => {
  let answer = (_offer: typeof codeOffer) => {};
  let redeemed = () => {};
  const { session } = setup({
    previewMembershipCode: () => new Promise(resolve => (answer = resolve)),
    redeemMembershipCode: () => new Promise(resolve => (redeemed = () => resolve(codeOffer))),
  });
  session.openRedeem();
  const dropped = session.checkCode("AAAA");
  session.closeRedeem();
  session.openRedeem();
  answer(codeOffer);
  await dropped;
  assert.equal(session.store.codeRedeem?.phase, "enter");
  const checked = session.checkCode("BBBB");
  answer(codeOffer);
  await checked;
  const redeeming = session.redeemCode();
  session.closeRedeem();
  assert.equal(session.store.codeRedeem?.phase, "redeeming");
  redeemed();
  await redeeming;
  assert.equal(session.store.codeRedeem?.phase, "done");
  session.dispose();
});
