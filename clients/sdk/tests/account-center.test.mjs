import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AccountCenterError,
  createAccountCenterClient,
  fetchAccountLoginIdentities,
} from "../output/account/center.js";

const signal = new AbortController().signal;
const product = {
  name: "Test plan",
  sku_code: "plan-1",
  product_type: "membership_subscription",
  currency: "usd",
  amount: 2100,
  can_purchase: true,
};
function clientWith(reply, page = "https://app.dokod.example/workbench/") {
  const requests = [];
  const client = createAccountCenterClient(new URL(page), "233749", async (input, init) => {
    const url = new URL(input, "https://app.dokod.example");
    assert.equal(url.origin, "https://app.dokod.example");
    assert.equal(init.credentials, "same-origin");
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "error");
    assert.equal(new Headers(init.headers).has("authorization"), false);
    requests.push({
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      method: init.method,
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    return reply instanceof Response ? reply.clone() : Response.json(reply);
  });
  return { client, requests };
}

test("only the public catalog omits the account session", async () => {
  const requests = [];
  const client = createAccountCenterClient(new URL("https://app.dokod.example/"), "233749", async (url, init) => {
    requests.push([url, init.credentials]);
    return Response.json({ products: [product] });
  });
  await client.publicPlanPrices(signal);
  await client.products("membership_subscription", signal);
  assert.equal(requests[0][0], requests[1][0]);
  assert.deepEqual(requests.map(([, credentials]) => credentials), ["omit", "same-origin"]);
});

test("invalid prices and usage fail locally before formatting the account panel", async () => {
  for (const currency of ["?", "invalid"]) {
    const items = [{ ...product, amount_total: 1000, currency }];
    await assert.rejects(clientWith({ items }).client.billing({ size: 5 }, signal), { reason: "invalid" });
    await assert.rejects(clientWith({ products: items }).client.products("membership_subscription", signal), {
      reason: "invalid",
    });
  }
  for (const value of ["", "NaN", "Infinity", null]) {
    const { client } = clientWith({ items: [{ total_change_credits: value }] });
    await assert.rejects(client.usage({ size: 5 }, signal), { reason: "invalid" });
  }
  const valid = [{ total_change_credits: "-0.01" }];
  assert.deepEqual((await clientWith({ items: valid }).client.usage({ size: 5 }, signal)).items, valid);
});

test("hosted pages return to the page given, with its own query kept", async () => {
  const { client, requests } = clientWith({ order_no: "o-1", url: "https://billing.stripe.com/" }, "https://app.dokod.example/computers?paymentFrom=desktop");
  await client.portal(signal);
  await client.makeOrder({ product }, "intent", signal);
  const [portal, paid] = [requests[0].body.return_url, requests[1].body.success_url].map(url => new URL(url));
  for (const url of [portal, paid]) {
    assert.equal(url.pathname, "/computers");
    assert.equal(url.searchParams.get("paymentFrom"), "desktop");
  }
  assert.equal(portal.searchParams.get("billingPortalReturn"), "1");
  assert.equal(paid.searchParams.get("checkout"), "success");
});

test("failed auth, rejected writes and non-JSON bodies never become successful operations", async () => {
  const auth = clientWith(new Response("", { status: 401 }));
  await assert.rejects(auth.client.membership(signal), { reason: "session" });
  const denied = clientWith({ code: 403, errmsg: "private response" });
  await assert.rejects(
    denied.client.rename("River", signal),
    e => e.reason === "rejected" && !e.message.includes("private response")
  );
  const failure = clientWith(new Response("", { status: 503 }));
  await assert.rejects(failure.client.makeOrder({ product }, "one", signal), { reason: "unavailable" });
  assert.equal(failure.requests.length, 1);
  await assert.rejects(clientWith(new Response("<html>error</html>")).client.billing({ size: 10 }, signal));
});

test("fetchAccountLoginIdentities reads /api/account/user/v1/login-identities and filters valid entries", async () => {
  const requests = [];
  const identities = await fetchAccountLoginIdentities(signal, async (input, init) => {
    requests.push({ input, method: init?.method, credentials: init?.credentials });
    return Response.json({
      code: 0,
      data: {
        identities: [
          { provider: "email", display: "xiaoman@example.com" },
          { provider: "github", display: "xiaoman" },
          { provider: 123, display: "ignored" },
        ],
      },
    });
  });
  assert.deepEqual(requests, [
    { input: "/api/account/user/v1/login-identities", method: "GET", credentials: "same-origin" },
  ]);
  assert.deepEqual(identities, [
    { provider: "email", display: "xiaoman@example.com" },
    { provider: "github", display: "xiaoman" },
  ]);
});

test("plan changes preview, apply with the explicit intent and keep commerce's refusal reason", async () => {
  const preview = {
    kind: "upgrade",
    from_sku_code: "lite-m",
    to_sku_code: "plus-m",
    currency: "usd",
    new_plan_amount: 3000,
    renewal_amount: 3500,
    proration_credit: -500,
    total: 2500,
    amount_due: 2500,
    proration_date: 1700000000,
    keeps_period: true,
    current_period_start: "2023-11-01T00:00:00Z",
    new_period_end: "2023-12-01T00:00:00Z",
  };
  const previewed = clientWith({ preview });
  assert.deepEqual(await previewed.client.previewPlanChange("plus-m", signal), preview);
  assert.deepEqual(previewed.requests[0], {
    path: "/api/commerce/v1/payment/subscription/change/preview",
    query: {},
    method: "POST",
    body: { sku_code: "plus-m" },
  });
  await assert.rejects(clientWith({ preview }).client.previewPlanChange("ultra-m", signal), { reason: "invalid" });

  const change = { change_no: "c1", kind: "upgrade", status: "pending_payment", from_sku_code: "lite-m", to_sku_code: "plus-m" };
  const applied = clientWith({ change });
  assert.deepEqual(await applied.client.changePlan({ skuCode: "plus-m", prorationDate: 1700000000 }, "k1", signal), change);
  assert.deepEqual(applied.requests[0].body, { sku_code: "plus-m", proration_date: 1700000000, idempotency_key: "k1" });
  assert.equal(await clientWith({ change: null }).client.planChange(signal), null);
  assert.equal(await clientWith({}).client.cancelPlanChange(signal), null);

  const refused = clientWith(Response.json({ message: "resume first", reason: "cancel_at_period_end" }, { status: 400 }));
  await assert.rejects(refused.client.changePlan({ skuCode: "plus-m" }, "k2", signal), {
    reason: "rejected",
    refusal: "cancel_at_period_end",
  });
  const bare = clientWith(new Response("nope", { status: 400 }));
  await assert.rejects(bare.client.cancelPlanChange(signal), error => error.reason === "rejected" && error.refusal === undefined);
});

test("membership codes are previewed, redeemed and refused with their reason", async () => {
  const offer = { tier_key: "plus", plan_name: "Plus", months: 3, redeem_before: "2027-02-01T00:00:00Z" };
  const previewed = clientWith({ offer });
  assert.deepEqual(await previewed.client.previewMembershipCode("AAAA-BBBB-CCCC", signal), offer);
  assert.deepEqual(previewed.requests[0], {
    path: "/api/commerce/v1/payment/membership-code/preview",
    query: {},
    method: "POST",
    body: { code: "AAAA-BBBB-CCCC" },
  });
  const redeemed = clientWith({ offer: { ...offer, expires_at: "2027-04-05T00:00:00Z" } });
  assert.equal((await redeemed.client.redeemMembershipCode("AAAA-BBBB-CCCC", signal)).expires_at, "2027-04-05T00:00:00Z");
  assert.equal(redeemed.requests[0].path, "/api/commerce/v1/payment/membership-code/redeem");
  await assert.rejects(clientWith({}).client.previewMembershipCode("AAAA-BBBB-CCCC", signal), { reason: "invalid" });
  const used = clientWith(Response.json({ message: "used", reason: "code_used" }, { status: 400 }));
  await assert.rejects(used.client.redeemMembershipCode("AAAA-BBBB-CCCC", signal), { reason: "rejected", refusal: "code_used" });
});
