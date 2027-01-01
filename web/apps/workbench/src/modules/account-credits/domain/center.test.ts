import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bill, CatalogProduct } from "@dokod/sdk/account-center";
import {
  customPeriod,
  orderSettled,
  paymentState,
  convertedCredits,
  csvUsage,
  dateText,
  currencyFormat,
  paidMinor,
  paidTopUp,
  periodFor,
  topupAmount,
  topupFor,
  usageDetails,
  walletFrom,
} from "./center.ts";

function product(code: string, period: string, amount: number, sort_order: number): CatalogProduct {
  return {
    product_type: "membership_subscription",
    sku_code: code,
    name: "Pro",
    can_purchase: true,
    billing_period: period,
    amount,
    currency: "usd",
    sort_order,
  };
}
test("custom top-ups use the catalog limits and integer minor units", () => {
  const terms = topupFor([
    {
      ...product("pack", "", 800, 1),
      product_type: "credits_topup",
      min_amount: 800,
      max_amount: 5000,
      amount_step: 200,
      credits_per_major_unit: 150,
    },
  ]);
  for (const text of ["", "1", "-1", "12.50", "1e1", "9", "52", "$12", "0000000000012"])
    assert.equal(topupAmount(terms, text).amount, null);
  assert.equal(topupAmount(terms, " 08 ").amount, 800);
  assert.equal(topupAmount(terms, "50").amount, 5000);
  assert.equal(convertedCredits(terms, 2600), 3900);
  for (const change of [{ min_amount: -100 }, { amount_step: 0.5 }, { credits_per_major_unit: -3 }]) {
    assert.throws(() => topupFor([{ ...terms, ...change }]));
  }
  const money = (cents: number) => new Intl.NumberFormat("en", currencyFormat(cents)).format(cents / 100);
  assert.equal(money(150), "\u00241.50");
  assert.equal(money(2500), "\u002425");
  assert.throws(() => topupFor([]));
});
test("source detail retains multiple batches, sorted by expiry, and has no synthetic balances", () => {
  const wallet = walletFrom({
    available_credits: "123.45",
    server_time: "",
    credit_assets: [
      { assets_type: "credits_pack_purchase", remaining_credits: "23.45", expire_at: "" },
      { assets_type: "membership_period_grant", remaining_credits: "25", expire_at: "2026-03-05T00:00:00Z" },
      { assets_type: "membership_period_grant", remaining_credits: "75", expire_at: "2026-03-01T00:00:00Z" },
      { assets_type: "login_free", remaining_credits: "0", expire_at: "2026-02-05T00:00:00Z" },
    ],
  });
  assert.equal(wallet.balance, 123.45);
  assert.equal(wallet.next?.value, 75);
  assert.deepEqual(
    wallet.batches.map(b => b.value),
    [75, 25, 23.45]
  );
  const summary = walletFrom({
    available_credits: "6",
    server_time: "",
    credits_by_type: [{ assets_type: "other", available_credits: "6" }],
  });
  assert.equal(summary.detailed, false);
  assert.equal(summary.batches.length, 1);
  assert.deepEqual(walletFrom({ available_credits: "0", server_time: "" }).batches, []);
});
test("calendar filters start at local midnight, including across a month boundary", () => {
  const now = new Date(2026, 2, 1, 7, 25);
  assert.equal(dateText(periodFor(7, now).start), "2026-02-23");
  assert.equal(periodFor(1, now).start, new Date(2026, 2, 1).toISOString());
  assert.equal(periodFor("month", now).start, new Date(2026, 2, 1).toISOString());
  assert.equal(periodFor("month", now).end, now.toISOString());
});
test("monthly payments ignore pending bills and count the net after refunds", () => {
  const bill = { payment_status: "paid", amount_total: 1995, amount_refunded: 200 } as Bill;
  assert.equal(paidMinor(bill), 1795);
  assert.equal(paidMinor({ ...bill, payment_status: "unpaid" }), 0);
  assert.equal(paidMinor({ ...bill, payment_status: "refunded", amount_refunded: 1995 }), 0);
});
test("usage export includes preview and request ID in one quoted field and protects against spreadsheet formulas", () => {
  const meta = { request_id: "request", model: 'name "a",b', request_preview: "=abc" };
  const csv = csvUsage(
    [{ first_created_at: "2026-03-01T12:10:00Z", total_change_credits: "-0.002", group_id: "1", meta }],
    ["时间", "积分消耗", "模型", "请求"],
    "云电脑时长"
  );
  assert.ok(csv.includes('name ""a"",b') && csv.includes("'=abc") && csv.includes("0.002"));
  assert.ok(csv.includes("'=abc\nrequest"));
  assert.equal(csv.split("\r\n")[0], '"时间","积分消耗","模型","请求"');
  assert.equal(
    csvUsage([], ["Date, time", "Credits", "Model", "Request"], "Cloud Computer time"),
    '"Date, time","Credits","Model","Request"'
  );
});
test("payment outcome follows overall status before the payment flag", () => {
  assert.equal(paymentState({ paid: true, payment_status: "paid" }), "activating");
  assert.equal(paymentState({ overall_status: "fulfilled" }), "fulfilled");
  assert.equal(paymentState({ overall_status: "expired", paid: true }), "cancelled");
  assert.equal(paymentState({ overall_status: "failed", paid: true }), "failed");
  assert.equal(paymentState({ overall_status: "refunded", payment_status: "paid" }), "refunded");
  assert.equal(paymentState({ overall_status: "pending" }), "waiting");
  assert.equal(customPeriod("2026-02-30", "2026-03-04"), null);
});
test("only a paid credit order counts as a top-up", () => {
  const bill = { product_type: "credits_topup", payment_status: "paid", amount_total: 1000, amount_refunded: 0 } as Bill;
  assert.equal(paidTopUp(bill), true);
  assert.equal(paidTopUp({ ...bill, product_type: "membership_subscription" }), false);
  assert.equal(paidTopUp({ ...bill, amount_total: 0 }), false);
  assert.equal(paidTopUp({ ...bill, payment_status: "unpaid" }), false);
});
