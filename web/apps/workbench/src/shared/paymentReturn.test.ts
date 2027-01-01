import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { answerPaymentReturns, handOverPaymentReturn, parsePaymentReturn, paymentReturnPage, returnedFromDesktop, type PaymentReturn } from "./paymentReturn.ts";

/** A Workbench page that opened the payment of `orderNo`. */
function page(t: TestContext, orderNo: string) {
  const heard: PaymentReturn[] = [];
  const lifetime = new AbortController();
  t.after(() => lifetime.abort());
  answerPaymentReturns(payment => {
    heard.push(payment);
    return payment.orderNo === orderNo;
  }, lifetime.signal);
  return { heard, close: () => lifetime.abort() };
}
const paid: PaymentReturn = { orderNo: "no-1", outcome: "success", sku: "plus-month" };

test("a returned payment is taken by the page that opened it, among several open pages", async t => {
  const other = page(t, "no-2");
  const opener = page(t, "no-1");
  assert.equal(await handOverPaymentReturn(paid), true);
  assert.deepEqual(opener.heard, [paid]);
  assert.deepEqual(other.heard, [paid]);
});

test("a page that closed no longer takes payments", async t => {
  const opener = page(t, "no-1");
  opener.close();
  assert.equal(await handOverPaymentReturn(paid), false);
  assert.deepEqual(opener.heard, []);
});

test("two payments returning at once are each answered for themselves", async t => {
  page(t, "no-1");
  assert.deepEqual(await Promise.all([handOverPaymentReturn(paid), handOverPaymentReturn({ ...paid, orderNo: "no-2" })]), [true, false]);
});

test("the address a payment page returns to is read back, and says when the desktop app opened it", () => {
  for (const desktop of [false, true]) {
    const url = paymentReturnPage("https://dokod.example", desktop);
    assert.equal(url.origin, "https://dokod.example");
    for (const [key, value] of [["checkout", "cancel"], ["orderNo", "no-1"], ["skuCode", "plus-month"]]) url.searchParams.set(key, value);
    assert.deepEqual(parsePaymentReturn(url.search), { orderNo: "no-1", outcome: "cancel", sku: "plus-month" });
    assert.equal(returnedFromDesktop(url.search), desktop);
  }
});
