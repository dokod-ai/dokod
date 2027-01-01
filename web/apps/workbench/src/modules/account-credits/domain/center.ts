import type {
  AccountPeriod,
  CatalogProduct,
  CreditOverview,
  UsageItem,
  Bill,
  MembershipInfo,
  PlanChange,
} from "@dokod/sdk/account-center";
import type { CodeRedeemFlow, FirstMonthTerms, PlanChangeFlow, PlanTiers, TierCatalog } from "./plans";
import type { CreditsHistoryPresence, MachineMinutes, MachineMinutesUsage } from "./credits";
import type { TokenTrend } from "./tokenTrend";
import type { TokenPeriod } from "./tokenUsage";
import type { AccountTokenUsage } from "@dokod/sdk";

/** What the rest of the Workbench opens: the plans, or credits top-up. */
export type CenterEntry = "plan" | "credit";
/** What is on show and so what is read; the account section and the plans dialog read the same. */
export type View = CenterEntry | "usage" | "billing";
/** The tabs of the usage page. */
export type UsageTab = "token" | "credits";
export type CreditBatch = {
  label: string;
  packageInfo?: { name: string; tier?: string; cycle?: string };
  value: number;
  expires?: string;
  initial?: number;
  granted?: string;
};
export type Wallet = ReturnType<typeof walletFrom>;
export type UsagePage = ListPage<UsageItem>;
export type BillingPage = ListPage<Bill>;
export type ListPage<T> = { items: T[]; next?: string; index: number; size: number };
export type Checkout = { kind: "plan" | "topup"; product: CatalogProduct; amount?: number };
/**
 * Where a checkout stands. `waiting`: the payment page is open; `unpaid`: the user came back and commerce says it is
 * not paid, but it still can be; `cancelled`: it lapsed unpaid; `confirming`: it came back and commerce is asked;
 * `activating`: paid, the purchase takes effect; `pending`: still open after a minute of asking; `unknown`: commerce
 * could not be asked.
 */
export type OrderPhase =
  | "waiting"
  | "unpaid"
  | "confirming"
  | "activating"
  | "pending"
  | "unknown"
  | "fulfilled"
  | "refunded"
  | "cancelled"
  | "failed";
export const orderSettled = (phase: OrderPhase) =>
  phase === "fulfilled" || phase === "refunded" || phase === "cancelled" || phase === "failed";
/** The checkout the account center follows, one at a time. */
export type OrderFlow = {
  phase: OrderPhase;
  /** Unknown until the catalog names what a payment page that came back alone was for. */
  kind?: Checkout["kind"];
  /** Terms of a top-up placed here. A standalone return may not have them. */
  topup?: { credits: number; validity?: Pick<CatalogProduct, "credits_expire_months" | "credits_expire_days"> };
  /** The bought plan's tier. */
  tier?: string;
  /** The paid trial the order buys. */
  trial?: CatalogProduct["trial"];
  /** The first month at the price for new members the order buys. */
  firstMonth?: FirstMonthTerms;
  /** The payment page while it can still be paid. */
  checkoutUrl: string;
  /** The browser refused to open the payment page. */
  blocked: boolean;
  /** Whether its dialog is open; closed, the order is still followed until it settles. */
  shown: boolean;
};
export interface CenterData {
  member: MembershipInfo;
  plans: TierCatalog;
  /** dokod's published plan tiers: what each tier grants and allows. */
  tiers: PlanTiers;
  /** The account's machine minutes this month (or of its free allowance). */
  minutes: MachineMinutes | null;
  /** Where those minutes went; null while dokod only counts them. */
  minutesUsage: MachineMinutesUsage | null;
  tokenUsage: AccountTokenUsage;
  /** The last 30 days, whichever period is shown. */
  tokenTrend: TokenTrend;
  change: PlanChange | null;
  topup: CatalogProduct;
  wallet: Wallet;
  usage: UsagePage;
  billing: BillingPage;
  month: Bill[];
}
export type Dataset = keyof CenterData;
export type Resource<T> = { data?: T; busy: boolean; error: string };
export type CenterState = { [K in Dataset]: Resource<CenterData[K]> } & {
  days: number | "custom";
  tokenDays: TokenPeriod;
  usageDates: { start: string; end: string };
  everUsedCredits: CreditsHistoryPresence;
  everToppedUp: CreditsHistoryPresence;
  busyAction: string;
  actionError: string;
  notice: string;
  externalLink: string;
  order: OrderFlow | null;
  currentMonth: string;
  planChange: PlanChangeFlow | null;
  codeRedeem: CodeRedeemFlow | null;
};

// A stale summary can remain readable while its price or eligibility is rechecked.
export function checkoutBlocked(
  state: Pick<CenterState, "busyAction"> &
    Record<"member" | "plans" | "topup", Pick<Resource<unknown>, "busy" | "error">>,
  kind: Checkout["kind"]
) {
  const stale = (cell: Pick<Resource<unknown>, "busy" | "error">) => cell.busy || !!cell.error;
  if (state.busyAction || stale(state.member)) return true;
  if (kind === "topup") return stale(state.topup);
  return stale(state.plans);
}
export const currencyFormat = (cents: number, currency = "usd", fixed = false): Intl.NumberFormatOptions => ({
  style: "currency",
  currency: currency.toUpperCase(),
  currencyDisplay: currency.toLowerCase() === "usd" ? "narrowSymbol" : "symbol",
  minimumFractionDigits: fixed || cents % 100 ? 2 : 0,
  maximumFractionDigits: 2,
});
const pad = (value: number) => String(value).padStart(2, "0");
export function dateText(iso?: string) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isFinite(d.getTime())
    ? [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join("-")
    : "";
}
export function dateTime(iso: string) {
  const d = new Date(iso);
  return dateText(iso) ? dateText(iso) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) : "";
}
export function periodFor(days: number | "month", now: Date): Pick<AccountPeriod, "start" | "end"> {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(days === "month" ? 1 : start.getDate() + 1 - days);
  return { start: start.toISOString(), end: now.toISOString() };
}

/** Local calendar days, including the last day even across a DST transition. */
export function customPeriod(start: string, end: string) {
  const from = new Date(start + "T00:00:00");
  const to = new Date(end + "T23:59:59.999");
  if (!start || !end || dateText(from.toString()) !== start || dateText(to.toString()) !== end || from > to)
    return null;
  return { start: from.toISOString(), end: to.toISOString() };
}

export function paymentState(order: {
  overall_status?: string;
  payment_status?: string;
  status?: string;
  paid?: boolean;
}) {
  const status = (order.overall_status || order.payment_status || order.status || "").toLowerCase();
  if (status === "fulfilled") return "fulfilled";
  if (status === "refunded") return "refunded";
  if (["expired", "cancelled", "canceled"].includes(status)) return "cancelled";
  if (["failed", "payment_failed"].includes(status)) return "failed";
  return order.paid || ["payment_confirmed", "paid", "succeeded", "success"].includes(status)
    ? "activating"
    : "waiting";
}

export function topupFor(products: CatalogProduct[]) {
  const product = products.find(
    p => p.product_type === "credits_topup" && p.currency.toLowerCase() === "usd"
  );
  if (
    !product ||
    !positiveInteger(product.min_amount) ||
    !positiveInteger(product.amount_step) ||
    !positiveInteger(product.max_amount) ||
    !positiveInteger(product.credits_per_major_unit) ||
    product.max_amount < product.min_amount
  ) {
    throw new Error("Missing top-up terms");
  }
  return product;
}

function positiveInteger(value?: number): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value > 0;
}

export function topupAmount(product: CatalogProduct, text: string) {
  const min = product.min_amount!,
    max = product.max_amount!,
    step = product.amount_step!;
  if (!text.trim()) return { amount: null, invalidFormat: false };
  if (!/^\d{1,9}$/.test(text.trim())) return { amount: null, invalidFormat: true };
  const amount = Number(text.trim()) * 100;
  return { amount: amount < min || amount > max || amount % step ? null : amount, invalidFormat: false };
}

export const convertedCredits = (product: CatalogProduct, cents: number) =>
  Math.floor((cents * (product.credits_per_major_unit ?? 0)) / 100);

function labelFor(kind: string) {
  switch (kind) {
    case "first_login_free":
    case "login_free":
    case "new_user_free":
      return "accountCenter.signup";
    case "daily_free":
      return "accountCenter.daily";
    case "ops_grant":
    case "manual_grant":
    case "event_free":
    case "campaign_free":
      return "accountCenter.campaign";
    case "membership_period_grant":
      return "accountCenter.planCredits";
    case "paid_purchase":
    case "credits_topup_purchase":
    case "credits_pack_purchase":
    case "credits_topup":
      return "accountCenter.purchased";
    default:
      return "accountCenter.other";
  }
}
function creditPackage(kind: string, tier?: string, period?: string) {
  const labels: Record<string, string> = {
    login_free: "accountCenter.first",
    first_login_free: "accountCenter.first",
    new_user_free: "accountCenter.newUser",
    daily_free: "accountCenter.daily",
    campaign_free: "accountCenter.campaign",
    event_free: "accountCenter.event",
    ops_grant: "accountCenter.ops",
    manual_grant: "accountCenter.manualGrant",
    credits_pack_purchase: "accountCenter.pack",
    paid_purchase: "accountCenter.paygo",
  };
  if (kind !== "membership_period_grant") {
    const name = labels[kind];
    return name ? { name } : undefined;
  }
  const cycle =
    period === "month" || period === "monthly"
      ? "accountCenter.monthly"
      : period === "year" || period === "yearly"
        ? "accountCenter.yearly"
        : "";
  return { name: "accountCenter.planCredits", tier: tier && tier[0].toUpperCase() + tier.slice(1), cycle };
}
export function walletFrom(overview: CreditOverview) {
  const balance = Number(overview.available_credits);
  const batches: CreditBatch[] = [];
  const detailed = Boolean(overview.credit_assets?.length);
  if (detailed) {
    for (const asset of overview.credit_assets ?? []) {
      const value = Number(asset.remaining_credits);
      if (!Number.isFinite(value)) throw new Error("Invalid points");
      if (value <= 0) continue;
      const expires = asset.expire_at || undefined;
      batches.push({
        label: labelFor(asset.assets_type),
        packageInfo: creditPackage(asset.assets_type, asset.metadata?.tier, asset.metadata?.billing_period),
        value,
        expires,
        granted: asset.effective_at || undefined,
        initial: asset.initial_credits ? Number(asset.initial_credits) : undefined,
      });
    }
  } else {
    for (const group of overview.credits_by_type ?? []) {
      const value = Number(group.available_credits);
      if (value > 0) batches.push({ label: labelFor(group.assets_type), value });
    }
  }
  batches.sort(
    (a, b) => (a.expires ? Date.parse(a.expires) : Infinity) - (b.expires ? Date.parse(b.expires) : Infinity)
  );
  return { balance, batches, next: batches.find(b => b.expires), detailed };
}

export function paidMinor(row: Bill) {
  if (!["paid", "succeeded", "refunded", "partially_refunded"].includes(row.payment_status || row.status))
    return 0;
  return Math.max(0, row.amount_total - (row.amount_refunded || 0));
}

/** Whether the bill is a paid credit top-up; plans and seats are bought as other product types. */
export const paidTopUp = (row: Bill) => row.product_type.startsWith("credits_") && paidMinor(row) > 0;

/** Machine usage names what it was spent on; its title is only a rule key. */
export function usageDetails(row: UsageItem, machineLabel: string) {
  const machine = row.meta?.usage_type === "machine";
  return {
    model: machine ? machineLabel : row.model || row.meta?.model || "",
    request: machine ? "" : row.user_prompt || row.meta?.request_preview || row.title || "",
    requestId: row.request_id || row.meta?.request_id || "",
    credits: Math.abs(Number(row.total_change_credits)),
  };
}

export function csvUsage(items: UsageItem[], columns: readonly string[], machineLabel: string) {
  const escape = (str: string) => '"' + str.replace(/^\s*[=+@\-\t\r]/, "'$&").replaceAll('"', '""') + '"';
  return [
    columns.map(escape).join(","),
    ...items.map(row => {
      const { model, request, requestId, credits } = usageDetails(row, machineLabel);
      return [
        dateTime(row.first_created_at),
        String(credits),
        model,
        [request, requestId].filter(Boolean).join("\n"),
      ]
        .map(escape)
        .join(",");
    }),
  ].join("\r\n");
}
