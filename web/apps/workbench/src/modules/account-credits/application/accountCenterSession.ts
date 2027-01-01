import type { TelemetryProperties } from "@dokod/telemetry";
import { proxy } from "valtio/vanilla";
import type {
  AccountPage,
  AccountPeriod,
  Bill,
  CatalogProduct,
  PlanChange,
  UsageItem,
} from "@dokod/sdk/account-center";
import {
  checkoutBlocked,
  convertedCredits,
  csvUsage,
  customPeriod,
  paymentState,
  dateText,
  orderSettled,
  paidTopUp,
  periodFor,
  topupAmount,
  topupFor,
  walletFrom,
  type CenterData,
  type CenterState,
  type Checkout,
  type Dataset,
  type OrderFlow,
  type OrderPhase,
  type Resource,
  type UsageTab,
  type View,
} from "../domain/center";
import type { CreditsHistoryPresence } from "../domain/credits";
import { changeRefusalKey, codeRefusalKey, firstMonthTerms, isCurrentProduct, openChange, periodOnly, planAction, tierCatalog, withPlanPrices, zeroPriceMembership } from "../domain/plans";
import { tokenTrendFrom } from "../domain/tokenTrend";
import type { TokenPeriod } from "../domain/tokenUsage";
import type { AccountCenterPort, CenterBrowser } from "../ports/accountCenter";
import type { PaymentReturn } from "../../../shared/paymentReturn";
import type { UpgradePoint } from "../../../shared/planUpgrade";
import { signalTelemetry } from "../../../shared/telemetry/signals.ts";

const empty = () => ({ busy: false, error: "" });
const accessError = "common.credits.sessionExpired";
function describe(error: unknown, fallback: string) {
  return error && typeof error === "object" && "reason" in error && error.reason === "session"
    ? accessError
    : fallback;
}
const PREVIEW_EXPIRED = "accountCenter.changeRefused.proration_date_invalid";
// A write whose outcome is unknown (timeout, network, server fault) is checked by one re-read.
function uncertain(error: unknown) {
  const reason = error && typeof error === "object" && "reason" in error ? error.reason : "";
  return reason !== "rejected" && reason !== "session";
}
const datasets: Record<View, Dataset[]> = {
  plan: ["member", "plans", "tiers", "minutes", "change", "wallet"],
  credit: ["member", "topup", "plans", "tiers"],
  usage: ["member", "plans", "tiers", "change", "minutes", "minutesUsage", "tokenUsage", "tokenTrend", "wallet", "usage"],
  billing: ["member", "month", "billing"],
};
/** What tells whether a campaign is open to the account, and how much it saves. */
const offerDatasets: Dataset[] = ["member", "plans"];
/** How long a reopened view shows what it last read before reading it again. */
const FRESH_MS = 15_000;
/**
 * Midnight falls on a quarter hour in every time zone. Token usage counts days in the account's statistics time zone,
 * which this page is not told, so nothing read before a quarter hour counts as fresh after it.
 */
const QUARTER_HOUR_MS = 900_000;
/** How long a returned payment is asked about before the user is told it is still open. */
const CONFIRM_MS = 60_000;
/** Commerce's refusal when the order this one would replace has been paid. */
const alreadyPaid = (error: unknown) =>
  !!error && typeof error === "object" && "refusal" in error && error.refusal === "checkout_paid";

/** What to say when commerce refuses an offer the account cannot get, or can no longer get. */
const refusedOffers: Record<string, string> = {
  trial_unavailable: "accountCenter.paidTrial.unavailable",
  new_member_price_unavailable: "accountCenter.firstMonth.unavailable",
};

/** Why commerce, or the connection to it, did not take a request. */
function refusalCode(error: unknown): string {
  if (!error || typeof error !== "object") return "unknown";
  const { refusal, reason } = error as { refusal?: unknown; reason?: unknown };
  return typeof refusal === "string" ? refusal : typeof reason === "string" ? reason : "unknown";
}

function paymentLink(value?: string) {
  const url = new URL(value || "");
  const host = url.hostname;
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !(
      host === "dokod.ai" ||
      host.endsWith(".dokod.ai") ||
      host === "stripe.com" ||
      host.endsWith(".stripe.com")
    )
  )
    throw new Error("Invalid payment link");
  return url.href;
}

async function collect<T>(
  read: (range: AccountPeriod, signal: AbortSignal) => Promise<AccountPage<T>>,
  range: AccountPeriod,
  signal: AbortSignal
) {
  const rows: T[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    signal.throwIfAborted();
    const page = await read({ ...range, cursor }, signal);
    rows.push(...page.items);
    cursor = page.next_cursor;
    if (cursor && seen.has(cursor)) throw new Error("Invalid cursor");
    if (cursor) seen.add(cursor);
  } while (cursor);
  return rows;
}

/** One signed-in account's plan, credits, usage and bills, kept for as long as the account stays signed in. */
export class AccountCenterSession {
  private readonly lifetime = new AbortController();
  private readonly loads = new Map<Dataset, AbortController>();
  private topUpsRead?: Promise<CreditsHistoryPresence>;
  private readonly readAt = new Map<Dataset, number>();
  private readonly tokenCache = new Map<TokenPeriod, { data: CenterData["tokenUsage"]; readAt: number }>();
  private readonly usageCache = new Map<
    number,
    {
      range: Pick<AccountPeriod, "start" | "end">;
      dates: { start: string; end: string };
      data: CenterData["usage"];
      cursors: string[];
      paging: { index: number; size: number };
      readAt: number;
    }
  >();
  private tokenRead?: Promise<unknown>;
  private readonly cursors = { usage: [""], billing: [""] };
  private readonly paging = { usage: { index: 0, size: 5 }, billing: { index: 0, size: 5 } };
  private usageRange: Pick<AccountPeriod, "start" | "end">;
  /** When that range was chosen; reading its other pages does not make it any newer. */
  private usageRangeAt: number;
  /** The idempotency key of the last purchase that has no answer yet, so a repeated click never buys twice. */
  private intent?: { selection: string; key: string };
  /** `left` is a payment page the user went back from without paying; `unpaid`, that the user was told of it. */
  private order?: { standalone: boolean; number: string; sku: string; selection?: Checkout; ref?: string; left?: boolean; unpaid?: boolean; following: AbortController };
  private orderTimer?: ReturnType<typeof setTimeout>;
  private orderCheck?: AbortController;
  /** Until when an open order is asked about again. */
  private askUntil = 0;
  private portalOpen = false;
  private changeRequest?: AbortController;
  private codeRequest?: AbortController;
  private view: View = "plan";
  private openedFrom: UpgradePoint | null = null;
  private readonly state: CenterState;
  readonly store: Readonly<CenterState>;
  constructor(
    private readonly api: AccountCenterPort,
    private readonly browser: CenterBrowser,
    private readonly accountId: string,
    private readonly refreshCredits: () => Promise<void>,
  ) {
    const now = browser.now();
    this.usageRange = periodFor(7, now);
    this.usageRangeAt = now.getTime();
    this.state = proxy<CenterState>({
      member: empty(),
      plans: empty(),
      tiers: empty(),
      minutes: empty(),
      minutesUsage: empty(),
      tokenUsage: empty(),
      tokenTrend: empty(),
      change: empty(),
      topup: empty(),
      wallet: empty(),
      usage: empty(),
      month: empty(),
      billing: empty(),
      days: 7,
      tokenDays: 7,
      usageDates: { start: dateText(this.usageRange.start), end: dateText(this.usageRange.end) },
      everUsedCredits: "unknown",
      everToppedUp: "unknown",
      busyAction: "",
      actionError: "",
      externalLink: "",
      notice: "",
      order: null,
      currentMonth: dateText(now.toISOString()).slice(0, 7),
      planChange: null,
      codeRedeem: null,
    });
    this.store = this.state;
    browser.onPaymentReturn(payment => this.onOtherTabReturn(payment), this.lifetime.signal);
  }

  preload(view: View | "offer" | "badge") {
    // The visible rail needs the billing period, without opening a view or reading the catalog.
    if (view === "badge") {
      if (!this.state.member.data || !this.fresh(this.readAt.get("member"))) this.followMembership();
      return;
    }
    for (const part of view === "offer" ? offerDatasets : datasets[view]) {
      const cell = this.state[part];
      if (cell.data === undefined && !cell.busy) void this.read(part);
    }
  }

  /** Shows the view: what is missing, failed or no longer fresh is read, and earlier data stays up meanwhile. */
  visit(view: View, openedFrom: UpgradePoint | null = null) {
    if (this.lifetime.signal.aborted) return;
    this.openedFrom = openedFrom;
    if (view !== this.view) this.dismissFeedback();
    this.view = view;
    this.refreshStale(datasets[view]);
  }

  /** Reads what the usage tab now shown lists when it is no longer fresh. */
  showUsageTab(tab: UsageTab) {
    if (this.lifetime.signal.aborted) return;
    this.refreshStale(tab === "token" ? ["tokenUsage", "tokenTrend"] : ["minutes", "minutesUsage", "usage"]);
  }

  /** A change of billing period in another window need not change the tier. */
  followMembership() {
    // Badge reads must never put checkout into a loading or retry state.
    if (!this.loads.has("member")) void this.reread("member");
  }

  /** Reads the machine minutes on show again. What is shown stays up meanwhile, and after a failure. */
  async followMinutes() {
    if (this.view === "usage") await Promise.all([this.reread("minutes"), this.reread("minutesUsage")]);
    else if (this.view === "plan") await this.reread("minutes");
  }

  private async reread<K extends "member" | "minutes" | "minutesUsage">(kind: K) {
    const cell = this.state[kind] as Resource<CenterData[K]>;
    if (this.lifetime.signal.aborted || (kind !== "member" && !cell.data) || cell.busy) return;
    const request = new AbortController();
    this.loads.get(kind)?.abort();
    this.loads.set(kind, request);
    const askedAt = this.browser.now().getTime();
    const data = await this.readers[kind](request.signal, false).catch(error => {
      if (kind === "member" && !request.signal.aborted && describe(error, "") === accessError) {
        cell.data = undefined;
        cell.error = accessError;
      }
      return undefined;
    });
    if (this.loads.get(kind) === request) this.loads.delete(kind);
    if (data === undefined || request.signal.aborted || this.lifetime.signal.aborted) return;
    cell.data = data;
    cell.error = "";
    this.readAt.set(kind, askedAt);
  }

  private refreshStale(parts: readonly Dataset[]) {
    for (const part of parts) {
      const { busy, error } = this.state[part];
      if (busy || (!error && this.fresh(this.readAt.get(part)))) continue;
      // A relative range ends now, so its pages start over.
      if (part === "usage" && this.state.days !== "custom") {
        this.applyRange(this.state.days, periodFor(this.state.days, this.browser.now()));
        continue;
      }
      if (part === "usage") this.usageRangeAt = this.browser.now().getTime();
      void this.read(part);
    }
  }

  /** Whether what was read then can still be shown as it is. */
  private fresh(readAt = -Infinity) {
    const now = this.browser.now().getTime();
    return now - readAt < FRESH_MS && Math.floor(now / QUARTER_HOUR_MS) === Math.floor(readAt / QUARTER_HOUR_MS);
  }

  private async member(signal: AbortSignal, refresh = false) {
    const info = await this.api.membership(signal, refresh);
    signal.throwIfAborted();
    if (info.user_id !== this.accountId) throw { reason: "session" };
    return info;
  }

  private async list(kind: "usage" | "billing", signal: AbortSignal) {
    const { index, size } = this.paging[kind];
    const cursor = this.cursors[kind][index];
    const result =
      kind === "usage"
        ? await this.api.usage({ ...this.usageRange, size, cursor }, signal)
        : await this.api.billing({ size, cursor }, signal);
    signal.throwIfAborted();
    if (kind === "usage") {
      if (result.items.length > 0 || result.next_cursor) {
        this.state.everUsedCredits = "yes";
      } else if (this.state.everUsedCredits === "unknown") {
        try {
          const anyUsage = await this.api.usage({ size: 1 }, signal);
          signal.throwIfAborted();
          this.state.everUsedCredits = anyUsage.items.length > 0 ? "yes" : "no";
        } catch (err) {
          if (signal.aborted) throw err;
          // On probe failure, assume historical usage exists so the time filter stays accessible.
          this.state.everUsedCredits = "yes";
        }
      }
    }
    this.cursors[kind].length = index + 1;
    if (result.next_cursor) this.cursors[kind].push(result.next_cursor);
    return { items: result.items, next: result.next_cursor, index, size };
  }

  private readonly readers: {
    [K in Dataset]: (signal: AbortSignal, refresh: boolean) => Promise<CenterData[K]>;
  } = {
    member: (signal, refresh) => this.member(signal, refresh),
    plans: async signal => {
      const catalog = tierCatalog(await this.api.products("membership_subscription", signal));
      if (!catalog.some(zeroPriceMembership)) return catalog;
      // A missing public price should not hide the rest of the account's offers.
      const prices = await this.api.publicPlanPrices(signal).catch(() => []);
      return withPlanPrices(catalog, prices);
    },
    tiers: signal => this.api.plans(signal),
    minutes: signal => this.api.machineMinutes(signal),
    minutesUsage: signal => this.api.machineMinutesUsage(signal),
    tokenUsage: signal => (this.tokenRead = this.api.tokenUsage(this.state.tokenDays, signal)),
    tokenTrend: async signal => {
      // The server answers two usage reads at a time for everyone and refuses the rest, so this page asks one by one.
      let read: typeof this.tokenRead;
      do {
        read = this.tokenRead;
        await read?.catch(() => {});
        signal.throwIfAborted();
      } while (read !== this.tokenRead);
      return tokenTrendFrom(await this.api.tokenOverview(signal));
    },
    change: signal => this.api.planChange(signal),
    topup: async signal => topupFor(await this.api.products("credits_topup", signal)),
    wallet: async signal => walletFrom(await this.api.overview(signal)),
    usage: signal => this.list("usage", signal) as Promise<CenterData["usage"]>,
    billing: signal => this.list("billing", signal) as Promise<CenterData["billing"]>,
    month: signal => {
      const now = this.browser.now();
      this.state.currentMonth = dateText(now.toISOString()).slice(0, 7);
      return collect<Bill>(this.api.billing, { size: 50, ...periodFor("month", now) }, signal);
    },
  };

  /** Whether the account ever paid for credits, from all its bills. A failed read is tried again by the next caller. */
  async readTopUps(): Promise<CreditsHistoryPresence> {
    if (this.state.everToppedUp !== "unknown") return this.state.everToppedUp;
    const read = (this.topUpsRead ??= collect<Bill>(this.api.billing, { size: 50 }, this.lifetime.signal).then(
      rows => (rows.some(paidTopUp) ? "yes" : "no"),
      () => "unknown",
    ));
    const result = await read;
    // A purchase meanwhile makes this answer out of date.
    if (this.topUpsRead === read) {
      this.topUpsRead = undefined;
      this.state.everToppedUp = result;
    }
    return this.state.everToppedUp;
  }

  async read<K extends Dataset>(kind: K, refresh = false) {
    if (this.lifetime.signal.aborted) return;
    this.loads.get(kind)?.abort();
    const request = new AbortController();
    this.loads.set(kind, request);
    const cell = this.state[kind] as Resource<CenterData[K]>;
    const tokenDays = kind === "tokenUsage" ? this.state.tokenDays : null;
    const usageDays = kind === "usage" && typeof this.state.days === "number" ? this.state.days : null;
    const usageRange = kind === "usage" ? this.usageRange : null;
    const usageDates = kind === "usage" ? { ...this.state.usageDates } : null;
    // The answer covers up to when it was asked for, not when it arrived.
    const readAt = kind === "usage" ? this.usageRangeAt : this.browser.now().getTime();
    cell.busy = true;
    cell.error = "";
    try {
      const data = await this.readers[kind](request.signal, refresh);
      if (request.signal.aborted) return;
      cell.data = data;
      this.readAt.set(kind, readAt);
      if (kind === "tokenUsage" && tokenDays !== null) {
        this.tokenCache.set(tokenDays, { data: data as CenterData["tokenUsage"], readAt });
      }
      if (kind === "usage" && usageDays !== null && usageRange && usageDates) {
        this.usageCache.set(usageDays, {
          range: usageRange,
          dates: usageDates,
          data: data as CenterData["usage"],
          cursors: [...this.cursors.usage],
          paging: { ...this.paging.usage },
          readAt,
        });
      }
    } catch (e) {
      if (request.signal.aborted) return;
      cell.error = describe(e, "accountCenter.retry");
      if (cell.error === accessError) cell.data = undefined;
    } finally {
      if (this.loads.get(kind) === request) {
        cell.busy = false;
        this.loads.delete(kind);
      }
    }
  }

  /** A period read before shows at once, and is read again when no longer fresh. */
  changeTokenPeriod(days: TokenPeriod) {
    if (days === this.state.tokenDays) return;
    this.state.tokenDays = days;
    const cached = this.tokenCache.get(days);
    if (cached) {
      this.loads.get("tokenUsage")?.abort();
      this.loads.delete("tokenUsage");
      this.state.tokenUsage.data = cached.data;
      this.state.tokenUsage.busy = false;
      this.state.tokenUsage.error = "";
      this.readAt.set("tokenUsage", cached.readAt);
      if (this.fresh(cached.readAt)) return this.refreshStale(["tokenTrend"]);
    }
    void this.read("tokenUsage");
    this.refreshStale(["tokenTrend"]);
  }
  changePeriod(days: number) {
    if (days === this.state.days) return;
    const cached = this.usageCache.get(days);
    if (cached) {
      this.loads.get("usage")?.abort();
      this.loads.delete("usage");
      this.state.days = days;
      this.usageRange = cached.range;
      this.usageRangeAt = cached.readAt;
      this.state.usageDates = cached.dates;
      this.cursors.usage = [...cached.cursors];
      this.paging.usage = { ...cached.paging };
      this.state.usage.data = cached.data;
      this.state.usage.busy = false;
      this.state.usage.error = "";
      this.readAt.set("usage", cached.readAt);
      if (this.fresh(cached.readAt)) return;
    }
    this.applyRange(days, periodFor(days, this.browser.now()));
  }
  setCustomDates(start: string, end: string) {
    const range = customPeriod(start, end);
    if (range) this.applyRange("custom", range);
  }
  private applyRange(days: CenterState["days"], range: Pick<AccountPeriod, "start" | "end">) {
    this.state.days = days;
    this.usageRange = range;
    this.usageRangeAt = this.browser.now().getTime();
    this.state.usageDates = { start: dateText(range.start), end: dateText(range.end) };
    this.cursors.usage = [""];
    this.changePage("usage", 0);
  }
  changePage(kind: "usage" | "billing", index: number, size = this.paging[kind].size) {
    if (index < 0 || index >= this.cursors[kind].length) return;
    this.paging[kind] = { index, size };
    void this.read(kind);
  }
  clearError() {
    this.state.actionError = "";
  }
  private clearNotice() {
    this.state.notice = "";
    this.state.externalLink = "";
  }
  dismissFeedback() {
    this.clearError();
    this.clearNotice();
  }

  private async run<T>(
    name: string,
    fail: string,
    action: (signal: AbortSignal) => Promise<T>
  ): Promise<T | undefined> {
    const signal = this.lifetime.signal;
    if (signal.aborted || this.state.busyAction) return;
    this.clearError();
    this.clearNotice();
    this.state.busyAction = name;
    try {
      const result = await action(signal);
      if (!signal.aborted) return result;
    } catch (e) {
      if (!signal.aborted) {
        this.state.actionError = describe(e, fail);
      }
    } finally {
      this.state.busyAction = "";
    }
  }

  async exportUsage(columns: readonly string[], machineLabel: string) {
    const range = this.usageRange;
    const { start, end } = this.state.usageDates;
    await this.run("export", "accountCenter.exportError", async signal => {
      const items = await collect<UsageItem>(this.api.usage, { ...range, size: 100 }, signal);
      signal.throwIfAborted();
      await this.browser.saveCsv("dokod-usage-" + start + "_" + end + ".csv", csvUsage(items, columns, machineLabel));
    });
  }

  /**
   * Opens a payment page in a new tab, reserved within the click so the browser allows it. `link` answers no address
   * when there is nothing to open. `blocked` runs when the browser refused the tab.
   */
  private async external(
    name: string,
    fail: string,
    link: (signal: AbortSignal) => Promise<string | undefined>,
    blocked = (url: string) => {
      this.state.externalLink = url;
      this.state.notice = "accountCenter.blocked";
    }
  ) {
    return this.run(name, fail, async signal => {
      const system = this.browser.opensExternally();
      const target = system ? null : this.browser.reserveTab();
      const cancelTarget = () => target?.cancel();
      signal.addEventListener("abort", cancelTarget, { once: true });
      try {
        const destination = await link(signal);
        signal.throwIfAborted();
        if (!destination) {
          cancelTarget();
          return true;
        }
        const url = paymentLink(destination);
        if (system) this.browser.openExternal(url);
        else if (!target?.go(url)) blocked(url);
        return true;
      } catch (error) {
        cancelTarget();
        throw error;
      } finally {
        signal.removeEventListener("abort", cancelTarget);
      }
    });
  }
  /** Reads the purchase again the next time the user comes back. */
  private refreshOnReturn() {
    const waiting = new AbortController();
    this.browser.whenBack(() => {
      waiting.abort();
      void this.refreshPurchase();
    }, AbortSignal.any([waiting.signal, this.lifetime.signal]));
  }
  async portal() {
    if (!this.state.member.data?.billing_portal_enabled) return;
    const opened = await this.external("portal", "accountCenter.openError", async signal => {
      await this.member(signal);
      return (await this.api.portal(signal)).url;
    });
    if (!opened) return;
    this.portalOpen = true;
    this.refreshOnReturn();
    return true;
  }
  invoice(row: Bill) {
    return this.external("invoice", "accountCenter.openError", async signal => {
      await this.member(signal);
      if (row.invoice_url || row.invoice_pdf_url) return row.invoice_url || row.invoice_pdf_url;
      const info = await this.api.invoice(row.order_no, signal);
      return info.invoice_url || info.invoice_pdf_url;
    });
  }

  /** Reads the account again after something was paid or changed, once the messages the plan held back were continued. */
  async refreshPurchase() {
    if (this.lifetime.signal.aborted) return;
    this.usageCache.clear();
    if (this.state.everToppedUp === "no") this.state.everToppedUp = "unknown";
    this.topUpsRead = undefined;
    // Refused while the plan would still hold them back; asking also makes the server look at the membership again.
    await this.api.resumeBlockedInputs(this.lifetime.signal).catch(() => {});
    if (this.lifetime.signal.aborted) return;
    await Promise.all([
      this.read("member", true),
      this.read("plans"),
      this.read("minutes"),
      this.read("change"),
      this.refreshCredits(),
      ...(["minutesUsage", "wallet", "month", "billing"] as const)
        .filter(key => this.state[key].data)
        .map(key => this.read(key)),
    ]);
  }
  /** A payment page came back in its own tab; true when this page opened it and takes it from here. */
  private onOtherTabReturn(payment: PaymentReturn): boolean {
    if (!payment.orderNo) {
      if (!this.portalOpen) return false;
      this.portalOpen = false;
      void this.refreshPurchase();
      return true;
    }
    if (payment.orderNo !== this.order?.number) return false;
    this.confirmOrder(payment.outcome);
    return true;
  }

  /** Takes over a payment page that came back with no other page following its order. */
  resumePayment(payment: PaymentReturn) {
    if (this.lifetime.signal.aborted) return;
    if (!payment.orderNo) return void this.refreshPurchase();
    this.follow({ number: payment.orderNo, sku: payment.sku ?? "" }, { phase: "confirming", checkoutUrl: "", blocked: false, shown: true });
    // The catalog names what was bought, for the result and for another try.
    if (!this.state.plans.data && !this.state.plans.busy) void this.read("plans").then(() => this.nameOrder());
    else this.nameOrder();
    if (!this.state.tiers.data) void this.read("tiers");
    this.confirmOrder(payment.outcome);
  }

  private nameOrder() {
    const flow = this.state.order;
    if (!flow || flow.kind || !this.order || !this.state.plans.data) return;
    const product = this.state.plans.data.find(p => p.sku_code === this.order?.sku);
    flow.kind = product ? "plan" : "topup";
    flow.tier = product?.tier_key;
    flow.trial = product?.trial;
    flow.firstMonth = product && firstMonthTerms(product);
    if (product) this.order.selection = { kind: "plan", product };
  }

  private follow(order: { number: string; sku: string; selection?: Checkout; ref?: string }, flow: OrderFlow) {
    this.forgetOrder();
    const following = new AbortController();
    // Only the initiating checkout has purchase-time terms. A URL can suggest a plan for retry.
    this.order = { ...order, following, standalone: !order.selection };
    this.askUntil = 0;
    this.state.order = flow;
    this.browser.whenBack(() => {
      if (this.state.order && !orderSettled(this.state.order.phase)) void this.checkOrder(true);
    }, AbortSignal.any([following.signal, this.lifetime.signal]));
  }

  private forgetOrder() {
    clearTimeout(this.orderTimer);
    this.orderCheck?.abort();
    this.order?.following.abort();
    this.order = undefined;
    this.state.order = null;
  }

  private confirmOrder(outcome?: PaymentReturn["outcome"]) {
    const flow = this.state.order;
    if (!flow || !this.order) return;
    this.order.left = outcome === "cancel";
    if (this.order.left) return void this.checkOrder();
    flow.phase = "confirming";
    flow.shown = true;
    this.askUntil = this.browser.now().getTime() + CONFIRM_MS;
    void this.checkOrder();
  }

  /** Asks again about an order whose result did not arrive. */
  refreshOrder() {
    if (!this.order?.left || !this.state.order) return this.confirmOrder();
    this.state.order.phase = "confirming";
    void this.checkOrder();
  }

  /** The blocked payment page was opened by hand. */
  openedOrder() {
    if (this.state.order) this.state.order.blocked = false;
  }

  /** Closes the order's dialog; an order that is not settled is still followed and its result reopens the dialog. */
  closeOrder(choice: "close" | "other_plan" = "close") {
    const flow = this.state.order;
    if (!flow) return;
    this.reportAnswer(choice);
    if (orderSettled(flow.phase)) return this.forgetOrder();
    flow.shown = false;
    if (this.order) this.order.left = false;
  }

  /** What the user did when told that an order is not paid. */
  private reportAnswer(choice: "continue" | "close" | "other_plan") {
    const flow = this.state.order;
    if (flow?.phase !== "unpaid" && flow?.phase !== "cancelled" && flow?.phase !== "failed") return;
    this.report("checkout_answered", { choice, outcome: flow.phase, kind: flow.kind, sku_code: this.order?.sku, order_ref: this.order?.ref });
  }

  /** Opens the payment page again while it can be paid, otherwise starts over with the same choice. */
  retryOrder(): "opened" | "plans" | "topup" {
    const flow = this.state.order;
    this.reportAnswer("continue");
    if (flow?.checkoutUrl) {
      this.browser.openExternal(flow.checkoutUrl);
      flow.phase = "waiting";
      if (this.order) this.order.left = false;
      return "opened";
    }
    const selection = this.order?.selection;
    if (!selection || checkoutBlocked(this.state, selection.kind)) {
      const back = flow?.kind === "topup" ? "topup" : "plans";
      this.forgetOrder();
      return back;
    }
    const product = this.state.plans.data?.find(p => p.sku_code === selection.product.sku_code) ?? selection.product;
    void this.checkout({ ...selection, product });
    return "opened";
  }

  /**
   * Asks commerce where the order stands, and again until `askUntil` while it is open. `back`: because the user came
   * back to this page, which is all that tells of a payment page that was closed or opened outside the desktop app.
   */
  private async checkOrder(back = false) {
    const order = this.order;
    if (!order || this.lifetime.signal.aborted) return;
    clearTimeout(this.orderTimer);
    this.orderCheck?.abort();
    const check = (this.orderCheck = new AbortController());
    const signal = AbortSignal.any([check.signal, order.following.signal, this.lifetime.signal]);
    let found: OrderPhase = "unknown";
    let delay = 2000;
    try {
      const info = await this.api.order(order.number, signal);
      if (info.order_no !== order.number) throw new Error("Order mismatch");
      found = paymentState(info);
      delay = Math.min(5000, Math.max(1000, (info.retry_after_seconds ?? 2) * 1000));
    } catch {
      // Said below, once asking again does not help.
    }
    const flow = this.state.order;
    if (signal.aborted || !flow) return;
    if (found === "fulfilled" || found === "refunded") {
      flow.checkoutUrl = "";
      // The page behind the result already shows the purchase when the result appears.
      await this.refreshPurchase();
      if (signal.aborted || this.state.order !== flow) return;
      this.nameOrder();
      this.settleOrder(found);
      if (found === "fulfilled" && order.standalone) {
        void this.readReceipt(order.number, flow, signal);
      }
    } else if (found === "failed") {
      flow.checkoutUrl = "";
      this.settleOrder(found);
    } else if (found === "cancelled") {
      flow.checkoutUrl = "";
      // Nobody waits for an order that lapsed in the background.
      if (flow.shown) this.settleOrder(found);
      else this.forgetOrder();
    } else if (found === "waiting" && (order.left || (back && flow.phase === "waiting" && flow.shown && !flow.blocked))) {
      order.left = false;
      flow.phase = "unpaid";
      flow.shown = true;
      if (!order.unpaid) this.report("checkout_unpaid", { kind: flow.kind, sku_code: order.sku, order_ref: order.ref });
      order.unpaid = true;
    } else if (order.left && found === "unknown") {
      flow.phase = found;
      flow.shown = true;
    } else {
      if (found === "activating") {
        flow.checkoutUrl = "";
        flow.shown = true;
        this.askUntil ||= this.browser.now().getTime() + CONFIRM_MS;
      }
      if (this.browser.now().getTime() + delay <= this.askUntil) {
        if (found === "activating") flow.phase = found;
        this.orderTimer = setTimeout(() => void this.checkOrder(), delay);
      } else if ((flow.phase !== "waiting" && flow.phase !== "unpaid") || found === "activating") {
        flow.phase = found === "unknown" ? "unknown" : "pending";
      }
    }
  }

  /** A standalone return has no checkout selection. Only commerce can supply the amount credited.
   * The order is already fulfilled even if the bill has not appeared yet. */
  private async readReceipt(number: string, flow: OrderFlow, signal: AbortSignal) {
    try {
      const page = await this.api.billing({ size: 50 }, signal);
      if (signal.aborted || this.state.order !== flow) return;
      const bill = page.items.find(row => row.order_no === number && row.product_type.startsWith("credits_"));
      const credits = Number(bill?.credits_amount);
      if (!Number.isFinite(credits) || credits <= 0) return;
      // The bill identifies this top-up but carries no purchase-time expiry.
      flow.kind = "topup";
      flow.tier = undefined;
      flow.trial = undefined;
      flow.firstMonth = undefined;
      flow.topup = { credits };
    } catch {
      // A missing bill does not undo settlement.
    }
  }

  private entry() {
    return { source: "workbench", point: this.openedFrom ?? undefined };
  }

  /** Reports a step of a purchase or plan change, with where the user set out for it. */
  private report(step: "checkout_started" | "checkout_failed" | "checkout_unpaid" | "checkout_answered" | "order_settled" | "change_previewed" | "change_settled", properties: TelemetryProperties) {
    signalTelemetry("event", {
      name: `dokod.web.${step}`,
      properties: { entry_point: this.openedFrom ?? undefined, ...properties },
    });
  }

  private settleOrder(phase: OrderPhase) {
    if (!this.state.order) return;
    this.report("order_settled", { outcome: phase, kind: this.state.order.kind, sku_code: this.order?.sku, order_ref: this.order?.ref });
    this.state.order.phase = phase;
    this.state.order.shown = true;
  }

  /** Opens the payment page for a first plan or a top-up. A new choice replaces one that was not paid. */
  async checkout(selection: Checkout) {
    const { product, amount, kind } = selection;
    if (this.state.busyAction || this.lifetime.signal.aborted) return;
    if (checkoutBlocked(this.state, kind) || !product.can_purchase) {
      this.state.actionError = "accountCenter.unavailable";
      return;
    }
    if (
      kind === "topup" &&
      (!amount || topupAmount(product, String(amount / 100)).amount !== amount)
    ) {
      this.state.actionError = "accountCenter.invalidAmount";
      return;
    }
    // Commerce explicitly requires an idempotency key. Retry an interrupted
    // confirmation with the same key and never replay a charge on focus.
    const signature = JSON.stringify([kind, product.sku_code, amount, product.trial, firstMonthTerms(product)]);
    if (this.intent?.selection !== signature) this.intent = { selection: signature, key: this.browser.orderKey() };
    const key = this.intent.key;
    return this.external(
      "checkout",
      "accountCenter.openError",
      async signal => {
        const latest = await this.member(signal);
        signal.throwIfAborted();
        if (kind === "plan" && isCurrentProduct(latest, product)) {
          // Supersede a pending badge read, leaving explicit purchase refreshes in charge.
          if (!this.state.member.busy) {
            this.loads.get("member")?.abort();
            this.loads.delete("member");
          }
          this.state.member.data = latest;
          throw new Error("Subscription changed");
        }
        let created: { order_no: string; checkout_url?: string; orderRef?: string };
        try {
          created = await this.api.makeOrder({ product, amount, entry: this.entry() }, key, new AbortController().signal);
        } catch (error) {
          if (signal.aborted || !alreadyPaid(error)) {
            this.report("checkout_failed", { kind, sku_code: product.sku_code, error_code: refusalCode(error) });
            const notice = refusedOffers[refusalCode(error)];
            if (signal.aborted || !notice) throw error;
            // The plans now show the regular price, which the user chooses anew.
            this.intent = undefined;
            this.forgetOrder();
            this.state.notice = notice;
            await this.read("plans");
            return undefined;
          }
          this.intent = undefined;
          // The payment this one would have replaced went through: follow it instead of taking another.
          if (this.order) this.confirmOrder("success");
          else {
            this.state.notice = "accountCenter.alreadyPaid";
            void this.refreshPurchase();
          }
          return undefined;
        }
        if (!created.order_no) throw new Error("Missing order");
        const checkoutUrl = created.checkout_url ? paymentLink(created.checkout_url) : "";
        this.intent = undefined;
        this.report("checkout_started", { kind, sku_code: product.sku_code, order_ref: created.orderRef });
        signal.throwIfAborted();
        this.follow(
          { number: created.order_no, sku: product.sku_code, selection, ref: created.orderRef },
          {
            phase: checkoutUrl ? "waiting" : "confirming",
            kind,
            tier: kind === "plan" ? product.tier_key : undefined,
            trial: product.trial,
            firstMonth: firstMonthTerms(product),
            ...(kind === "topup" && amount ? {
              topup: {
                credits: convertedCredits(product, amount),
                validity: {
                  credits_expire_months: product.credits_expire_months,
                  credits_expire_days: product.credits_expire_days,
                },
              },
            } : {}),
            checkoutUrl,
            blocked: false,
            shown: true,
          }
        );
        if (!checkoutUrl) this.confirmOrder("success");
        return checkoutUrl;
      },
      () => {
        if (this.state.order) this.state.order.blocked = true;
      }
    );
  }

  /** Prices a change to another tier for the member to confirm. */
  async previewChange(product: CatalogProduct, name: string) {
    const member = this.state.member.data;
    if (this.lifetime.signal.aborted || this.state.busyAction || !member) return;
    const kind = planAction(member, product);
    if (kind !== "upgrade" && kind !== "downgrade") return;
    this.changeRequest?.abort();
    const request = (this.changeRequest = new AbortController());
    const signal = AbortSignal.any([request.signal, this.lifetime.signal]);
    this.clearError();
    const sameTier = periodOnly(member, product);
    this.state.planChange = { sku: product.sku_code, name, sameTier, kind, phase: "loading" };
    try {
      const preview = await this.api.previewPlanChange(product.sku_code, signal);
      if (signal.aborted || this.state.planChange?.sku !== product.sku_code) return;
      const known = preview.kind === "upgrade" || preview.kind === "downgrade" ? preview.kind : kind;
      this.state.planChange = { sku: product.sku_code, name, sameTier, kind: known, phase: "preview", preview };
      this.report("change_previewed", { kind: known, sku_code: product.sku_code });
    } catch (error) {
      if (signal.aborted || this.state.planChange?.sku !== product.sku_code) return;
      this.state.planChange.phase = "error";
      this.state.planChange.error = describe(error, changeRefusalKey(error));
    }
  }

  /**
   * Applies the previewed change with the price the member saw. An upgrade switches the plan only
   * after its payment succeeds; when the bank asks for confirmation the change waits with a hosted
   * invoice link. A downgrade is scheduled for the end of the paid period.
   */
  async confirmChange() {
    const flow = this.state.planChange;
    const preview = flow?.preview;
    if (!flow || flow.phase !== "preview" || !preview || this.lifetime.signal.aborted || this.state.busyAction) return;
    const signal = this.lifetime.signal;
    const signature = JSON.stringify(["change", flow.sku, preview.proration_date]);
    if (this.intent?.selection !== signature)
      this.intent = { selection: signature, key: this.browser.orderKey() };
    const key = this.intent.key;
    flow.phase = "applying";
    flow.error = undefined;
    this.state.busyAction = "change";
    let change: PlanChange | null = null;
    try {
      try {
        change = await this.api.changePlan(
          { skuCode: flow.sku, prorationDate: preview.proration_date, entry: this.entry() },
          key,
          new AbortController().signal
        );
      } catch (error) {
        if (signal.aborted || !uncertain(error)) throw error;
        const latest = await this.api.planChange(signal).catch(() => null);
        const member = await this.member(signal).catch(() => undefined);
        if (latest?.to_sku_code === flow.sku && latest.status !== "failed" && latest.status !== "canceled") change = latest;
        else if (member?.currentSubscription?.sku_code === flow.sku)
          change = { change_no: "", kind: flow.kind, status: "applied", from_sku_code: "", to_sku_code: flow.sku };
        else throw error;
      }
      if (signal.aborted) return;
      this.intent = undefined;
      this.report("change_settled", { outcome: change.status, kind: flow.kind, sku_code: flow.sku });
      // The page behind the result already shows the new plan when the result appears.
      if (change.status === "applied") await this.refreshPurchase();
      if (signal.aborted) return;
      if (this.state.planChange === flow) {
        flow.phase = "done";
        flow.change = change;
      }
      this.state.change.data = openChange(change) ?? null;
      if (change.status !== "applied") void this.refreshPurchase();
    } catch (error) {
      if (signal.aborted) return;
      this.report("change_settled", { outcome: "failed", kind: flow.kind, sku_code: flow.sku, error_code: refusalCode(error) });
      const refused = changeRefusalKey(error);
      // A preview only holds for a few minutes: price it again so the member can confirm in place.
      const fresh =
        refused === PREVIEW_EXPIRED ? await this.api.previewPlanChange(flow.sku, signal).catch(() => null) : null;
      if (signal.aborted) return;
      if (this.state.planChange === flow) {
        flow.phase = fresh ? "preview" : "error";
        if (fresh) flow.preview = fresh;
        flow.error = describe(error, refused);
      }
    } finally {
      if (this.state.busyAction === "change") this.state.busyAction = "";
    }
  }

  closeChange() {
    if (this.state.planChange?.phase === "applying") return;
    this.changeRequest?.abort();
    this.state.planChange = null;
  }

  /** Opens the hosted invoice of an upgrade that waits for the bank's confirmation. */
  async payChange(change: PlanChange) {
    const url = change.hosted_invoice_url;
    if (!url) return;
    if (await this.external("invoice", "accountCenter.openError", async () => url)) this.refreshOnReturn();
  }

  /** Takes back a scheduled downgrade; the current plan simply renews. */
  async keepPlan() {
    return this.run("keepPlan", "accountCenter.keepFailed", async signal => {
      try {
        await this.api.cancelPlanChange(new AbortController().signal);
      } catch (error) {
        if (signal.aborted || !uncertain(error)) throw error;
        await this.read("change");
        if (this.state.change.error || openChange(this.state.change.data)?.status === "scheduled") throw error;
      }
      signal.throwIfAborted();
      this.state.notice = "accountCenter.kept";
      await Promise.all([this.read("change"), this.read("plans"), this.read("member", true)]);
      return true;
    });
  }

  openRedeem() {
    if (this.lifetime.signal.aborted || this.state.codeRedeem) return;
    this.dismissFeedback();
    this.state.codeRedeem = { phase: "enter" };
  }

  /** Drops the previous validation error once the user edits the code. */
  clearCodeError() {
    if (this.state.codeRedeem?.phase === "enter" && this.state.codeRedeem.error) {
      this.state.codeRedeem = { phase: "enter" };
    }
  }

  /** Reads what a membership code gives, for the user to confirm. */
  async checkCode(input: string) {
    const code = input.trim();
    if (this.state.codeRedeem?.phase !== "enter" || !code || this.lifetime.signal.aborted) return;
    const request = (this.codeRequest = new AbortController());
    const signal = AbortSignal.any([request.signal, this.lifetime.signal]);
    this.state.codeRedeem = { phase: "checking" };
    try {
      const offer = await this.api.previewMembershipCode(code, signal);
      if (!signal.aborted) this.state.codeRedeem = { phase: "confirm", code, offer };
    } catch (error) {
      if (signal.aborted) return;
      this.state.codeRedeem = { phase: "enter", error: describe(error, codeRefusalKey(error) ?? "accountCenter.redeemCode.failed") };
    }
  }

  /** Redeems the confirmed code. A refusal goes back to the code; any other failure can be tried again in place. */
  async redeemCode() {
    const flow = this.state.codeRedeem;
    const signal = this.lifetime.signal;
    if (flow?.phase !== "confirm" || signal.aborted || this.state.busyAction) return;
    const { code, offer } = flow;
    this.state.codeRedeem = { phase: "redeeming", code, offer };
    this.state.busyAction = "redeemCode";
    try {
      let redeemed = offer;
      try {
        redeemed = await this.api.redeemMembershipCode(code, new AbortController().signal);
      } catch (error) {
        if (signal.aborted || !uncertain(error)) throw error;
        const latest = await this.member(signal).catch(() => undefined);
        if (!latest?.is_vip || latest.vip_level !== offer.tier_key) throw error;
        redeemed = { ...offer, expires_at: latest.vip_valid_until };
      }
      if (signal.aborted) return;
      // The page behind the result already shows the new plan. The code is used by now, so a failed read is no failure here.
      await this.refreshPurchase().catch(() => {});
      if (!signal.aborted) this.state.codeRedeem = { phase: "done", offer: redeemed };
    } catch (error) {
      if (signal.aborted) return;
      const refused = codeRefusalKey(error);
      this.state.codeRedeem = refused
        ? { phase: "enter", error: refused }
        : { phase: "confirm", code, offer, error: describe(error, "accountCenter.redeemCode.failed") };
    } finally {
      if (this.state.busyAction === "redeemCode") this.state.busyAction = "";
    }
  }

  closeRedeem() {
    if (this.state.codeRedeem?.phase === "redeeming") return;
    this.codeRequest?.abort();
    this.state.codeRedeem = null;
  }

  dispose() {
    this.changeRequest?.abort();
    this.codeRequest?.abort();
    this.lifetime.abort();
    this.forgetOrder();
    for (const load of this.loads.values()) load.abort();
    this.loads.clear();
    this.tokenCache.clear();
    this.usageCache.clear();
    this.state.externalLink = "";
  }
}
