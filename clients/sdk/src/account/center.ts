/**
 * Browser client for the configured account APIs. The site routes /api through
 * the same-origin gateway. The browser supplies the session, never a user id.
 * Commerce returns JSON directly. Account uses a numeric envelope.
 */
export interface CatalogProduct {
  sku_code: string;
  product_type: string;
  name: string;
  billing_period?: string;
  currency: string;
  amount: number;
  list_amount?: number;
  sort_order?: number;
  can_purchase: boolean;
  current_plan?: boolean;
  not_available_reason?: string;
  region?: string;
  channel?: string;
  min_quantity?: number;
  max_quantity?: number;
  min_amount?: number;
  max_amount?: number;
  amount_step?: number;
  presets?: number[];
  credits_per_major_unit?: number;
  credits_expire_days?: number;
  credits_expire_months?: number;
  /** Membership tier (`lite`, `plus`, `ultra`); the free tier has no product. */
  tier_key?: string;
  description?: string;
  /** What the tier includes, one human-readable line each, as the catalog sends them. */
  benefits?: string[];
  recommended?: boolean;
  /** Set while a limited-time campaign sells the product: `amount` is the campaign's price. */
  campaign?: {
    key: string;
    /** Display name by locale; `en` is always there. */
    name: Readonly<Record<string, string>>;
    ends_at: string;
    /** The price outside the campaign, in minor units. */
    regular_amount: number;
    /** The campaign's price is for the first period only: renewals cost `regular_amount`. */
    first_period_only?: boolean;
    /** Only an account that never paid for a membership gets the price; listed only while the account is one. */
    new_members_only?: boolean;
  };
  /**
   * Set while the buyer can start the plan with a paid trial: `amount` for `days` days, then `regular_amount` every
   * period. An order for the product then buys the trial.
   */
  trial?: { days: number; amount: number; regular_amount: number };
  /** What a yearly price saves against twelve months of the tier's monthly price; absent when it saves nothing. */
  yearly_saving?: { monthly_amount: number; amount: number; percent: number };
  /** Set when the member reaches this product through the plan change API rather than Checkout. */
  change_action?: "upgrade" | "downgrade";
  /** The member's open plan change goes to this product. */
  pending_change?: boolean;
}

/**
 * One requested plan change. An upgrade is `pending_payment` until its invoice is paid, then
 * `applied`; a downgrade is `scheduled` until the paid period ends.
 */
export interface PlanChange {
  change_no: string;
  kind: string;
  status: string;
  from_sku_code: string;
  to_sku_code: string;
  to_tier_key?: string;
  to_billing_period?: string;
  expected_total?: number;
  currency?: string;
  effective_at?: string;
  expires_at?: string;
  hosted_invoice_url?: string;
}

/** What the member confirms. Amounts are minor units; `proration_credit` is negative. */
export interface PlanChangePreview {
  kind: string;
  from_sku_code: string;
  to_sku_code: string;
  to_tier_key?: string;
  to_billing_period?: string;
  currency: string;
  new_plan_amount: number;
  /** What each later period costs; below it, `new_plan_amount` is a first-period price. */
  renewal_amount?: number;
  proration_credit: number;
  total: number;
  amount_due: number;
  proration_date?: number;
  effective_at?: string;
  new_period_start?: string;
  new_period_end?: string;
  /** The upgrade is charged for the time left and keeps the paid period; without it the period restarts. */
  keeps_period?: boolean;
  /** Start of the member's current paid period; only read with `keeps_period`. */
  current_period_start?: string;
}

/** What a membership code gives. The membership takes no card and ends by itself. */
export interface MembershipCodeOffer {
  tier_key: string;
  plan_name: string;
  months: number;
  /** The last moment the code can be redeemed. */
  redeem_before: string;
  /** When the membership ends; only told once the code is redeemed. */
  expires_at?: string;
}

export interface MembershipInfo {
  user_id: string;
  is_vip: boolean;
  vip_level: string;
  vip_billing_period?: string;
  vip_renew_at?: string;
  vip_valid_until?: string;
  vip_cancel_at_period_end: boolean;
  /** The plan is in its paid trial; `vip_valid_until` is when it ends and the plan's price is first charged. */
  vip_trial?: boolean;
  billing_portal_enabled: boolean;
  /** The paid tier whose renewal is not settled; the account is on Free until it is. */
  unpaid_renewal_tier?: string;
  currentSubscription?: CatalogProduct | null;
  available_credits: string;
}

export interface SeatPack {
  quantity: number;
  currency: string;
  unit_amount: number;
  max_seats?: number;
  status: string;
  manual?: boolean;
  cancel_at_period_end?: boolean;
  current_period_end?: string;
  paused_reason?: string;
}

export interface CreditAsset {
  assets_type: string;
  remaining_credits: string;
  initial_credits?: string;
  metadata?: { tier?: string; billing_period?: string };
  effective_at?: string;
  expire_at?: string;
}
export interface CreditOverview {
  available_credits: string;
  server_time: string;
  credits_by_type?: { assets_type: string; available_credits: string }[];
  credit_assets?: CreditAsset[];
}

export interface UsageItem {
  group_id: string;
  first_created_at: string;
  total_change_credits: string;
  title?: string;
  record_count?: number;
  user_prompt?: string;
  request_id?: string;
  model?: string;
  meta?: { model?: string; request_id?: string; usage_type?: string; request_preview?: string };
}
export interface Bill {
  id: string;
  order_no: string;
  time: string;
  product_type: string;
  product_name: string;
  amount_total: number;
  amount_refunded: number;
  currency: string;
  payment_status: string;
  status: string;
  credits_amount?: number;
  invoice_available?: boolean;
  invoice_url?: string;
  invoice_pdf_url?: string;
}

export interface LoginIdentity {
  provider: string;
  display: string;
}
export interface AccountPage<T> {
  items: T[];
  next_cursor?: string;
}
export interface AccountPeriod {
  start?: string;
  end?: string;
  cursor?: string;
  size: number;
}
export interface OrderSelection {
  product: CatalogProduct;
  quantity?: number;
  amount?: number;
  entry?: PurchaseEntry;
}
/** Where the buyer set out from. Commerce only reports it. */
export interface PurchaseEntry {
  source: string;
  point?: string;
}
const entryFields = (entry?: PurchaseEntry) => ({
  ...(entry ? { entrySource: entry.source } : {}),
  ...(entry?.point ? { entryPoint: entry.point } : {}),
});
export type CatalogKind = "membership_subscription" | "seat_pack_subscription" | "credits_topup";

/** Public catalog prices carry no account-specific purchase or trial eligibility. */
export type PublicPlanPrice = Pick<CatalogProduct,
  "sku_code" | "tier_key" | "billing_period" | "currency" | "amount" | "campaign" | "yearly_saving"
>;

export class AccountCenterError extends Error {
  /** The owner's stable refusal code (commerce `reason`), when a rejected request carried one. */
  readonly refusal?: string;
  constructor(readonly reason: "session" | "unavailable" | "invalid" | "rejected", refusal?: string) {
    super("Account center request failed");
    if (refusal) this.refusal = refusal;
  }
}

async function refusalOf(response: Response) {
  try {
    const body = (await response.json()) as { reason?: unknown };
    return typeof body?.reason === "string" && /^[a-z_]{1,64}$/.test(body.reason) ? body.reason : undefined;
  } catch {
    return undefined;
  }
}

const commerce = "/api/commerce/v1";
const account = "/api/account";
function query(period: AccountPeriod) {
  const params = new URLSearchParams({ page_size: String(period.size) });
  if (period.start) params.set("start_time", period.start);
  if (period.end) params.set("end_time", period.end);
  if (period.cursor) params.set("cursor", period.cursor);
  return "?" + params;
}

function returnPage(page: URL, kind: "success" | "cancel", sku: string) {
  const url = new URL(page);
  url.searchParams.set("checkout", kind);
  url.searchParams.set("orderNo", "{ORDER_NO}");
  url.searchParams.set("productId", sku);
  url.searchParams.set("skuCode", sku);
  return url.href;
}

function portalReturnPage(page: URL) {
  const url = new URL(page);
  url.searchParams.set("billingPortalReturn", "1");
  return url.href;
}

const validCurrency = (value: string) => typeof value === "string" && /^[a-z]{3}$/i.test(value);
const validAmount = (value: number) => Number.isSafeInteger(value) && value >= 0;
const validChange = (change: PlanChange) =>
  !!change && typeof change.change_no === "string" && typeof change.status === "string" && !!change.to_sku_code;
const validOffer = (offer?: MembershipCodeOffer): offer is MembershipCodeOffer =>
  !!offer && !!offer.tier_key && Number.isSafeInteger(offer.months) && offer.months > 0;
const validCredits = (value: string) => /^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value));

function validProduct(product: CatalogProduct) {
  return (
    !!product?.sku_code &&
    !!product.name &&
    validCurrency(product.currency) &&
    validAmount(product.amount) &&
    (product.presets == null || Array.isArray(product.presets)) &&
    (product.trial == null ||
      (product.trial.days > 0 && validAmount(product.trial.amount) && validAmount(product.trial.regular_amount)))
  );
}

async function fetchAccountGatewayJson<T>(
  path: string,
  signal: AbortSignal,
  fetcher: typeof fetch = globalThis.fetch,
  body?: object,
  credentials: "same-origin" | "omit" = "same-origin",
): Promise<T> {
  const accountCall = path.startsWith(account + "/");
  const response = await fetcher(path, {
    method: body === undefined ? "GET" : "POST",
    headers:
      body === undefined
        ? { Accept: "application/json" }
        : { Accept: "application/json", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials,
    redirect: "error",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
  });
  if (!response.ok)
    throw new AccountCenterError(
      response.status === 401 ? "session" : response.status >= 500 ? "unavailable" : "rejected",
      response.status === 400 && !accountCall ? await refusalOf(response) : undefined
    );
  if (response.status === 204 && body) return undefined as T;
  const json = (await response.json()) as { code?: number; data?: T };
  if (!json || typeof json !== "object") throw new AccountCenterError("invalid");
  if (!accountCall) return json as T;
  if (json.code !== 0) throw new AccountCenterError("rejected");
  return json.data as T;
}

export async function fetchAccountLoginIdentities(
  signal: AbortSignal,
  fetcher: typeof fetch = globalThis.fetch,
): Promise<LoginIdentity[]> {
  const data = await fetchAccountGatewayJson<{ identities?: unknown }>(
    account + "/user/v1/login-identities",
    signal,
    fetcher,
  );
  if (!data || !Array.isArray(data.identities)) throw new AccountCenterError("invalid");
  return data.identities.filter(
    (item): item is LoginIdentity =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as LoginIdentity).provider === "string" &&
      typeof (item as LoginIdentity).display === "string",
  );
}

export function createAccountCenterClient(
  paymentReturn: URL,
  accountAppId: string,
  fetcher: typeof fetch = globalThis.fetch
) {
  function request<T>(path: string, signal: AbortSignal, body?: object): Promise<T> {
    return fetchAccountGatewayJson<T>(path, signal, fetcher, body);
  }

  async function records<T>(
    path: string,
    period: AccountPeriod,
    signal: AbortSignal,
    valid: (row: T) => boolean
  ) {
    const page = await request<AccountPage<T>>(commerce + path + query(period), signal);
    if (!Array.isArray(page.items) || !page.items.every(row => row && valid(row)))
      throw new AccountCenterError("invalid");
    return page;
  }

  async function products(kind: CatalogKind, signal: AbortSignal, credentials: "same-origin" | "omit") {
    const params = new URLSearchParams({ channel: "web", productType: kind, region: "GLOBAL" });
    const { products } = await fetchAccountGatewayJson<{ products: CatalogProduct[] }>(
      commerce + "/products?" + params, signal, fetcher, undefined, credentials
    );
    if (!Array.isArray(products) || !products.every(validProduct)) throw new AccountCenterError("invalid");
    return products;
  }

  return {
    async membership(signal: AbortSignal, refresh = false) {
      const data = await request<MembershipInfo>(
        commerce + "/user-info" + (refresh ? "?refresh=true" : ""),
        signal
      );
      if (
        !data.user_id ||
        typeof data.is_vip !== "boolean" ||
        !validCredits(data.available_credits) ||
        (data.currentSubscription && !validProduct(data.currentSubscription))
      )
        throw new AccountCenterError("invalid");
      return data;
    },
    products: (kind: CatalogKind, signal: AbortSignal) => products(kind, signal, "same-origin"),
    publicPlanPrices: (signal: AbortSignal): Promise<PublicPlanPrice[]> =>
      products("membership_subscription", signal, "omit"),
    async seats(signal: AbortSignal) {
      const res = await request<{ seat_pack: SeatPack | null }>(commerce + "/payment/seat-pack", signal);
      const pack = res.seat_pack;
      if (
        pack !== null &&
        (!pack ||
          !validAmount(pack.quantity) ||
          (!pack.manual && (!validCurrency(pack.currency) || !validAmount(pack.unit_amount))))
      )
        throw new AccountCenterError("invalid");
      return pack;
    },
    async overview(signal: AbortSignal) {
      const result = await request<CreditOverview>(commerce + "/credits/overview", signal);
      if (!validCredits(result.available_credits)) throw new AccountCenterError("invalid");
      return result;
    },
    usage: (period: AccountPeriod, signal: AbortSignal) =>
      records<UsageItem>(
        "/credits/usage-history",
        period,
        signal,
        row =>
          /^-?\d+(?:\.\d+)?$/.test(row.total_change_credits) &&
          Number.isFinite(Number(row.total_change_credits))
      ),
    billing: (period: AccountPeriod, signal: AbortSignal) =>
      records<Bill>(
        "/payment/billing-records",
        period,
        signal,
        row =>
          typeof row.product_type === "string" &&
          validCurrency(row.currency) &&
          validAmount(row.amount_total) &&
          (row.amount_refunded == null || validAmount(row.amount_refunded))
      ),
    invoice: (orderNo: string, signal: AbortSignal) =>
      request<{ invoice_url?: string; invoice_pdf_url?: string }>(
        commerce + "/payment/invoice-link",
        signal,
        {
          order_no: orderNo,
        }
      ),
    portal: (signal: AbortSignal) =>
      request<{ url: string }>(commerce + "/payment/billing-portal/session", signal, {
        return_url: portalReturnPage(paymentReturn),
      }),
    makeOrder({ product, amount, quantity, entry }: OrderSelection, key: string, signal: AbortSignal) {
      return request<{
        order_no: string;
        checkout_url?: string;
        /** Names the order in commerce's reports. */
        orderRef?: string;
      }>(commerce + "/payment/make-order", signal, {
        sku_code: product.sku_code,
        quantity: quantity ?? 1,
        region: product.region || "GLOBAL",
        channel: "web",
        success_url: returnPage(paymentReturn, "success", product.sku_code),
        cancel_url: returnPage(paymentReturn, "cancel", product.sku_code),
        ...(amount === undefined ? {} : { amount }),
        // The buyer saw this price: commerce refuses the order rather than sell at the regular one.
        ...(product.trial ? { trial: true } : product.campaign?.new_members_only ? { new_member_price: true } : {}),
        ...entryFields(entry),
        idempotency_key: key,
      });
    },
    order: (orderNo: string, signal: AbortSignal) =>
      request<{
        order_no: string;
        paid?: boolean;
        overall_status?: string;
        payment_status?: string;
        retry_after_seconds?: number;
        status?: string;
      }>(commerce + "/payment/query-order?" + new URLSearchParams({ order_no: orderNo }), signal),
    /** The member's open plan change (scheduled downgrade or unpaid upgrade), or null. */
    async planChange(signal: AbortSignal) {
      const { change } = await request<{ change?: PlanChange | null }>(commerce + "/payment/subscription/change", signal);
      if (change != null && !validChange(change)) throw new AccountCenterError("invalid");
      return change ?? null;
    },
    async previewPlanChange(skuCode: string, signal: AbortSignal) {
      const { preview } = await request<{ preview?: PlanChangePreview }>(
        commerce + "/payment/subscription/change/preview",
        signal,
        { sku_code: skuCode }
      );
      if (
        !preview ||
        preview.to_sku_code !== skuCode ||
        !validCurrency(preview.currency) ||
        !Number.isSafeInteger(preview.amount_due) ||
        !Number.isSafeInteger(preview.new_plan_amount) ||
        !Number.isSafeInteger(preview.proration_credit)
      )
        throw new AccountCenterError("invalid");
      return preview;
    },
    /** Applies a previewed change: an upgrade is charged now, a downgrade is scheduled for the period end. */
    async changePlan(
      { skuCode, prorationDate, entry }: { skuCode: string; prorationDate?: number; entry?: PurchaseEntry },
      key: string,
      signal: AbortSignal
    ) {
      const { change } = await request<{ change?: PlanChange }>(commerce + "/payment/subscription/change", signal, {
        sku_code: skuCode,
        proration_date: prorationDate ?? 0,
        ...entryFields(entry),
        idempotency_key: key,
      });
      if (!change || !validChange(change)) throw new AccountCenterError("invalid");
      return change;
    },
    /** Takes back a scheduled downgrade. */
    async cancelPlanChange(signal: AbortSignal) {
      const { change } = await request<{ change?: PlanChange | null }>(
        commerce + "/payment/subscription/change/cancel",
        signal,
        {}
      );
      return change ?? null;
    },
    /** Reads what a membership code gives; refused when this account cannot redeem it. */
    async previewMembershipCode(code: string, signal: AbortSignal) {
      const { offer } = await request<{ offer?: MembershipCodeOffer }>(commerce + "/payment/membership-code/preview", signal, { code });
      if (!validOffer(offer)) throw new AccountCenterError("invalid");
      return offer;
    },
    /** Starts the plan of the code now. The account that redeemed a code gets the same answer again. */
    async redeemMembershipCode(code: string, signal: AbortSignal) {
      const { offer } = await request<{ offer?: MembershipCodeOffer }>(commerce + "/payment/membership-code/redeem", signal, { code });
      if (!validOffer(offer)) throw new AccountCenterError("invalid");
      return offer;
    },
    increaseSeats: (quantity: number, key: string, signal: AbortSignal) =>
      request<void>(commerce + "/payment/seat-pack/increase", signal, { quantity, idempotency_key: key }),
    async identities(signal: AbortSignal) {
      const [{ methods }, identities] = await Promise.all([
        request<{ methods: string[] }>(account + "/auth/v1/login-methods?appId=" + encodeURIComponent(accountAppId), signal),
        fetchAccountLoginIdentities(signal, fetcher),
      ]);
      if (!Array.isArray(methods)) throw new AccountCenterError("invalid");
      return { methods, identities };
    },
    rename: (name: string, signal: AbortSignal) =>
      request<{ name?: string }>(account + "/user/v1/update_user_profile", signal, { name }),
  };
}
export type AccountCenterClient = ReturnType<typeof createAccountCenterClient>;
