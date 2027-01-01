import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { afterEach, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { CatalogProduct, MembershipInfo, PlanChange } from "@dokod/sdk/account-center";
import type { BillingPeriod, PlanTiers } from "../../domain/plans";

const requireFromWeb = createRequire(new URL("../../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");

const bought: CatalogProduct[] = [];
const minutes: { data?: unknown } = {};
const changeState: { data?: PlanChange | null } = {};
let portalOpens = 0;
let keepPlanCalls = 0;
const paidChanges: PlanChange[] = [];
Object.assign(globalThis, {
  planCardsBought: bought,
  planCardsMinutes: minutes,
  planCardsChange: changeState,
  planCardsOpenPortal: () => { portalOpens++; },
  planCardsKeepPlan: () => { keepPlanCalls++; },
  planCardsPayChange: (c: PlanChange) => { paidChanges.push(c); },
});
const stubs: Record<string, string> = {
  "../../../../i18n": `
    export const useDokodI18n = () => ({ locale: "en", t: (key, values) => values ? key + JSON.stringify(values) : key });
    export const formatLocaleDateTime = String;
    export const formatLocaleNumber = String;`,
  "@dokod/ui-system/components/segment-bar": `
    import { createElement } from "${import.meta.resolve("react")}";
    export const SegmentBar = ({ segments }) => segments.map(s => createElement("div", { key: s.value, "data-period": s.value }, s.label));`,
  "./Common": `
    import { createElement } from "${import.meta.resolve("react")}";
    const state = { member: {}, plans: {}, tiers: {}, change: globalThis.planCardsChange, minutes: globalThis.planCardsMinutes, topup: {}, busyAction: null, actionError: "", planChange: null };
    export const useCenter = () => ({
      clearError() {},
      checkout: async ({ product }) => { globalThis.planCardsBought.push(product); return true; },
      portal: async () => { globalThis.planCardsOpenPortal(); },
      keepPlan: async () => { globalThis.planCardsKeepPlan(); },
      payChange: async (c) => { globalThis.planCardsPayChange(c); },
    });
    export const useCenterState = () => state;
    export const Details = ({ rows }) => createElement("dl", { "data-testid": "details" }, rows.map(([k, v]) => createElement("div", { key: k }, createElement("dt", null, k), createElement("dd", null, v))));
    export const DetailDialog = ({ title, note, children, confirm, cancel, onClose, onConfirm, disabled, busy }) => createElement(
      "div",
      { role: "dialog", "data-testid": "detail-dialog" },
      createElement("h2", null, title),
      children,
      note && createElement("p", { "data-testid": "dialog-note" }, note),
      createElement("button", { type: "button", "data-testid": "dialog-cancel", disabled: busy, onClick: onClose }, cancel ?? "common.actions.cancel"),
      onConfirm && createElement("button", { type: "button", "data-testid": "dialog-confirm", disabled: disabled || busy, onClick: onConfirm }, confirm),
    );`,
  "./PlanArt": "export const PlanSparkle = () => null; export const PlusCat = () => null;",
  // Its details stay closed until the line is pointed at.
  "../DetailHover": `
    import { createElement } from "${import.meta.resolve("react")}";
    export const DetailHover = ({ label, children }) => [createElement("span", { key: "line" }, label), createElement("div", { key: "details", "data-details": true }, children)];`,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = stubs[specifier];
    if (stub) return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
    if (/^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const base = new URL(specifier, context.parentURL).href;
      for (const url of [`${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`]) {
        if (existsSync(fileURLToPath(url))) return { url: pathToFileURL(fileURLToPath(url)).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.startsWith("file:")) return nextLoad(url, context);
    const path = fileURLToPath(url);
    if (/\.(?:svg|png|webp|css)$/.test(path)) return { format: "module", source: 'export default "asset";', shortCircuit: true };
    if (!/\.tsx?$/.test(path) || path.includes("/node_modules/")) return nextLoad(url, context);
    const { code } = esbuild.transformSync(readFileSync(path, "utf8"), { loader: path.endsWith("x") ? "tsx" : "ts", jsx: "automatic", format: "esm", target: "es2022" });
    return { format: "module", source: code, shortCircuit: true };
  },
});

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: "http://localhost" });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Cycle, PlanCards } = await import("./PlanCards.tsx");
const { AccountStanding } = await import("./AccountStanding.tsx");
const { tierCatalog } = await import("../../domain/plans.ts");

const plan = (tier_key: string, billing_period: BillingPeriod, amount: number, extra: Partial<CatalogProduct> = {}) =>
  ({ product_type: "membership_subscription", sku_code: `${tier_key}-${billing_period}`, name: tier_key, tier_key, billing_period, amount, currency: "usd", can_purchase: true, ...extra }) as CatalogProduct;
const firstMonth = { key: "launch", name: { en: "Launch" }, ends_at: "2099-01-01T00:00:00Z", regular_amount: 5000, first_period_only: true } as CatalogProduct["campaign"];
const newMember = { ...firstMonth, key: "lite", regular_amount: 1500, new_members_only: true } as CatalogProduct["campaign"];
const catalog = (trial?: CatalogProduct["trial"], newMembers?: boolean) =>
  tierCatalog([
    newMembers ? plan("lite", "month", 100, { campaign: newMember }) : plan("lite", "month", 1500, { trial }),
    plan("lite", "year", 14400),
    plan("plus", "month", 4500, { campaign: firstMonth }),
    plan("plus", "year", 45600),
  ]);
const paidTrial = { days: 7, amount: 100, regular_amount: 1500 } as CatalogProduct["trial"];
const tier = (name: string, monthlyMinutes: number) =>
  ({ plan: name, monthlyMinutes, signupMinutes: 400, trialDays: name === "free" ? 3 : 0, idleDeletionDays: 0, maxRunning: 2, maxRetained: 2, diskCapGib: 40, diskTotalGib: 100, maxWeight: 2, defaultSizeHours: 200 });
const plans = {
  tiers: [tier("free", 0), tier("lite", 24000), tier("plus", 80000)],
  computerSizes: [{ cpuCount: 4, memoryMib: 8192, weight: 2, overageUsdPerHour: 0.1, default: true, minPlan: "free" }],
} as unknown as PlanTiers;
const free = { is_vip: false } as MembershipInfo;
const liteMonthly = { is_vip: true, currentSubscription: { tier_key: "lite", billing_period: "month", sku_code: "lite-month" } } as unknown as MembershipInfo;

let root: ReturnType<typeof createRoot> | undefined;
afterEach(() => {
  act(() => root?.unmount());
  bought.length = 0;
  portalOpens = 0;
  keepPlanCalls = 0;
  paidChanges.length = 0;
  delete minutes.data;
  delete changeState.data;
});
function show(member: MembershipInfo, period: BillingPeriod, trial?: CatalogProduct["trial"], newMembers?: boolean, customCatalog?: ReturnType<typeof tierCatalog>) {
  const container = document.getElementById("root")!;
  root = createRoot(container);
  const props = { member, catalog: customCatalog ?? catalog(trial, newMembers), period };
  act(() => root!.render([
    createElement(Cycle, { ...props, key: "cycle", onCycle() {} }),
    createElement(PlanCards, { ...props, key: "cards", plans }),
  ]));
  const card = (name: string) => container.querySelector<HTMLElement>(`[data-tier="${name}"]`)!;
  const dialog = () => container.querySelector<HTMLElement>('[data-testid="detail-dialog"]');
  return { card, dialog, monthly: () => container.querySelector('[data-period="month"]')!.textContent!, button: (name: string) => card(name).querySelector<HTMLButtonElement>(".ac-tier-action")! };
}

it("sells the yearly plan on the yearly card while a trial is on offer, and the trial on the monthly one", () => {
  const yearly = show(free, "year", paidTrial);
  assert.match(yearly.button("lite").textContent!, /^accountCenter\.getPlan/);
  assert.doesNotMatch(yearly.card("lite").textContent!, /paidTrial/);
  act(() => yearly.button("lite").click());
  assert.deepEqual(bought.map(p => p.sku_code), ["lite-year"]);
  act(() => root!.unmount());

  const monthly = show(free, "month", paidTrial);
  assert.match(monthly.button("lite").textContent!, /^accountCenter\.paidTrial\.try/);
  act(() => monthly.button("lite").click());
  assert.deepEqual(bought.map(p => p.sku_code), ["lite-year", "lite-month"]);
});

it("sells the first month at $1 with one button and says what follows", () => {
  const { button, card, monthly } = show(free, "month", undefined, true);
  assert.match(monthly(), /firstMonth\.tag\{"price":"1"\}/);
  assert.match(card("lite").querySelector(".ac-pricing")!.textContent!, /^1 accountCenter\.firstMonth\.period.*renewsNextMonth\{"price":"15"\}/);
  assert.equal(card("lite").querySelector(".ac-campaign-tag"), null);
  assert.ok(card("plus").querySelector(".ac-campaign-tag"));
  assert.match(button("lite").textContent!, /^accountCenter\.firstMonth\.start/);
  assert.equal(card("lite").querySelectorAll(".ac-tier-action").length, 1);
  act(() => button("lite").click());
  assert.deepEqual(bought.map(p => p.sku_code), ["lite-month"]);
});

it("tells what the trial includes in the minutes' details only", () => {
  const { card } = show(free, "month", paidTrial);
  const told = [...card("lite").querySelectorAll("p")].filter(p => p.textContent!.startsWith("accountCenter.paidTrial.includes"));
  assert.equal(told.length, 1);
  assert.ok(told[0]!.closest("[data-details]"));
});

for (const period of ["month", "year"] as const) {
  it(`marks the member's plan on the ${period} cards`, () => {
    const { card } = show(liteMonthly, period);
    assert.ok(card("lite").querySelector(".ac-current-plan"));
    assert.equal(card("plus").querySelector(".ac-current-plan"), null);
  });
}

it("names the monthly discount on the switch once no trial is on offer", () => {
  assert.match(show(free, "year", paidTrial).monthly(), /offerTrial/);
  act(() => root!.unmount());
  assert.match(show(free, "year").monthly(), /firstMonthSave\{"percent":10\}/);
});

it("lists the largest computer size on every tier, including Lite when it matches Free", () => {
  const { card } = show(free, "month");
  for (const name of ["free", "lite", "plus"]) {
    assert.match(card(name).textContent!, /accountCenter\.benefit\.largest/);
  }
});

it("says whose plans these are and leaves the minutes to the cards", () => {
  const container = document.getElementById("root")!;
  root = createRoot(container);
  act(() => root!.render(createElement(AccountStanding, { owner: { name: "Ada", avatar: "A" }, member: liteMonthly })));
  const line = container.querySelector(".ac-plans-account")!;
  assert.equal(line.querySelector("strong")!.textContent, "Ada");
  assert.match(line.textContent!, /lite/i);
  assert.doesNotMatch(line.textContent!, /minutes/i);
});

it("lets a self-ending member upgrade purchasable higher tiers after confirming, while keeping lower or current tiers disabled", async () => {
  const grantedPlus = {
    is_vip: true,
    vip_level: "plus",
    vip_billing_period: "month",
    vip_cancel_at_period_end: true,
    billing_portal_enabled: false,
  } as MembershipInfo;
  const grantedCatalog = tierCatalog([
    plan("lite", "month", 1500, { can_purchase: false }),
    plan("lite", "year", 14400, { can_purchase: false }),
    plan("plus", "month", 5000, { current_plan: true, can_purchase: false }),
    plan("plus", "year", 45600, { can_purchase: true }),
    plan("ultra", "month", 17000, {
      can_purchase: true,
      campaign: { key: "launch", name: { en: "Launch" }, ends_at: "2099-01-01T00:00:00Z", regular_amount: 20000, first_period_only: true },
    }),
  ]);
  const monthly = show(grantedPlus, "month", undefined, undefined, grantedCatalog);
  // Lower tier stays disabled as afterEnd; current plan stays disabled as current.
  assert.equal(monthly.button("lite").disabled, true);
  assert.equal(monthly.button("lite").textContent, "accountCenter.afterEnd");
  assert.equal(monthly.button("plus").disabled, true);
  assert.equal(monthly.button("plus").textContent, "accountCenter.current");

  // Higher tier is enabled and opens a confirmation dialog before checkout.
  const ultraBtn = monthly.button("ultra");
  assert.equal(ultraBtn.disabled, false);
  assert.match(ultraBtn.textContent!, /^accountCenter\.upgradeTo/);
  act(() => ultraBtn.click());
  assert.deepEqual(bought, []);
  const dlg = monthly.dialog()!;
  assert.ok(dlg);
  assert.match(dlg.querySelector("h2")!.textContent!, /^accountCenter\.upgradeTitle/);
  assert.equal(dlg.querySelector('[data-testid="dialog-note"]')!.textContent, "accountCenter.grantedUpgradeNote");
  // Displays target plan, first-month discounted price (170), renewal price (200), and due today (170).
  assert.match(dlg.textContent!, /accountCenter\.planPeriod\.month/);
  assert.match(dlg.textContent!, /accountCenter\.dueToday170/);
  assert.match(dlg.textContent!, /accountCenter\.renewalPriceaccountCenter\.pricePer\{"amount":"200","period":"accountCenter\.month"\}/);

  // Cancelling closes the dialog without triggering checkout.
  act(() => dlg.querySelector<HTMLButtonElement>('[data-testid="dialog-cancel"]')!.click());
  assert.equal(monthly.dialog(), null);
  assert.deepEqual(bought, []);

  // Re-opening and confirming triggers checkout and closes the dialog.
  act(() => ultraBtn.click());
  await act(async () => {
    monthly.dialog()!.querySelector<HTMLButtonElement>('[data-testid="dialog-confirm"]')!.click();
  });
  assert.deepEqual(bought.map(p => p.sku_code), ["ultra-month"]);
  assert.equal(monthly.dialog(), null);
  act(() => root!.unmount());

  // Same tier monthly -> yearly also opens confirmation and triggers checkout.
  const yearly = show(grantedPlus, "year", undefined, undefined, grantedCatalog);
  assert.equal(yearly.button("lite").disabled, true);
  assert.equal(yearly.button("lite").textContent, "accountCenter.afterEnd");
  const plusYearBtn = yearly.button("plus");
  assert.equal(plusYearBtn.disabled, false);
  assert.equal(plusYearBtn.textContent, "accountCenter.toYearly");
  act(() => plusYearBtn.click());
  const yearDlg = yearly.dialog()!;
  assert.ok(yearDlg);
  assert.match(yearDlg.querySelector("h2")!.textContent!, /^accountCenter\.monthToYear/);
  assert.match(yearDlg.textContent!, /accountCenter\.dueToday456/);
  await act(async () => {
    yearDlg.querySelector<HTMLButtonElement>('[data-testid="dialog-confirm"]')!.click();
  });
  assert.deepEqual(bought.map(p => p.sku_code), ["ultra-month", "plus-year"]);
  assert.equal(yearly.dialog(), null);
});

it("renders inline status and contextual actions in AccountStanding for every subscription state", () => {
  const container = document.getElementById("root")!;
  const offers = catalog();
  const renderStanding = (member: MembershipInfo, change?: PlanChange) => {
    changeState.data = change;
    root = createRoot(container);
    act(() => root!.render(createElement(AccountStanding, { owner: { name: "Ada", avatar: "A" }, member, catalog: offers })));
    return {
      status: container.querySelector<HTMLElement>(".ac-plans-status"),
      dot: container.querySelector<HTMLElement>(".ac-plans-status-dot"),
      manage: container.querySelector<HTMLButtonElement>(".ac-plans-manage"),
      buttons: [...container.querySelectorAll<HTMLButtonElement>(".ac-plans-actions button")],
    };
  };

  // 1. Active Stripe subscription: only Manage subscription link, no status text.
  const active = renderStanding({ ...liteMonthly, billing_portal_enabled: true });
  assert.equal(active.status, null);
  assert.ok(active.manage);
  assert.equal(active.buttons.length, 1);
  assert.match(active.manage.textContent!, /accountCenter\.manage/);
  act(() => active.manage!.click());
  assert.equal(portalOpens, 1);
  act(() => root!.unmount());

  // 2. Cancelled at period end (Stripe): quiet endsOn status + Resume button, no Manage link.
  const cancelled = renderStanding({
    ...liteMonthly,
    billing_portal_enabled: true,
    vip_cancel_at_period_end: true,
    vip_valid_until: "2027-01-30T00:00:00Z",
  });
  assert.ok(cancelled.status);
  assert.equal(cancelled.status.dataset.tone, "quiet");
  assert.equal(cancelled.dot, null);
  assert.match(cancelled.status.textContent!, /accountCenter\.endsOn/);
  assert.equal(cancelled.manage, null);
  assert.equal(cancelled.buttons.length, 1);
  assert.match(cancelled.buttons[0]!.textContent!, /accountCenter\.resume/);
  act(() => cancelled.buttons[0]!.click());
  assert.equal(portalOpens, 2);
  act(() => root!.unmount());

  // 3. Redeemed code / manual membership: quiet lastsUntil status, no buttons.
  const manual = renderStanding({
    ...liteMonthly,
    billing_portal_enabled: false,
    vip_cancel_at_period_end: true,
    vip_valid_until: "2027-01-30T00:00:00Z",
  });
  assert.ok(manual.status);
  assert.equal(manual.status.dataset.tone, "quiet");
  assert.match(manual.status.textContent!, /accountCenter\.lastsUntil/);
  assert.equal(manual.buttons.length, 0);
  act(() => root!.unmount());

  // 4. Scheduled plan change: quiet scheduledNotice + Keep plan button + Manage link.
  const scheduled = renderStanding(
    { ...liteMonthly, billing_portal_enabled: true },
    { status: "scheduled", to_sku_code: "plus-month", to_tier_key: "plus", effective_at: "2027-01-30T00:00:00Z" } as PlanChange,
  );
  assert.ok(scheduled.status);
  assert.equal(scheduled.status.dataset.tone, "quiet");
  assert.match(scheduled.status.textContent!, /accountCenter\.scheduledNotice/);
  assert.ok(scheduled.manage);
  assert.equal(scheduled.buttons.length, 2);
  assert.match(scheduled.buttons[0]!.textContent!, /accountCenter\.keepPlan/);
  act(() => scheduled.buttons[0]!.click());
  assert.equal(keepPlanCalls, 1);
  act(() => root!.unmount());

  // 5. Upgrade pending payment: warning paymentNotice with dot + Pay invoice + Manage link.
  const pendingChange = {
    status: "pending_payment",
    to_sku_code: "plus-month",
    to_tier_key: "plus",
    hosted_invoice_url: "https://invoice.stripe.test/inv_1",
  } as PlanChange;
  const pending = renderStanding({ ...liteMonthly, billing_portal_enabled: true }, pendingChange);
  assert.ok(pending.status);
  assert.equal(pending.status.dataset.tone, "warning");
  assert.ok(pending.dot);
  assert.match(pending.status.textContent!, /accountCenter\.paymentNotice/);
  assert.ok(pending.manage);
  assert.equal(pending.buttons.length, 2);
  assert.match(pending.buttons[0]!.textContent!, /accountCenter\.payInvoice/);
  act(() => pending.buttons[0]!.click());
  assert.deepEqual(paidChanges, [pendingChange]);
  act(() => root!.unmount());

  // 6. Unpaid renewal: warning unpaidNotice with dot + Pay invoice via portal, no Manage link.
  const unpaid = renderStanding({ ...free, billing_portal_enabled: true, unpaid_renewal_tier: "lite" });
  assert.ok(unpaid.status);
  assert.equal(unpaid.status.dataset.tone, "warning");
  assert.ok(unpaid.dot);
  assert.match(unpaid.status.textContent!, /accountCenter\.unpaidNotice/);
  assert.equal(unpaid.manage, null);
  assert.equal(unpaid.buttons.length, 1);
  assert.match(unpaid.buttons[0]!.textContent!, /accountCenter\.payInvoice/);
  act(() => unpaid.buttons[0]!.click());
  assert.equal(portalOpens, 3);
  act(() => root!.unmount());

  // 7. Free account: no status text, no buttons.
  const freeView = renderStanding({ ...free, billing_portal_enabled: true });
  assert.equal(freeView.status, null);
  assert.equal(freeView.buttons.length, 0);
});
