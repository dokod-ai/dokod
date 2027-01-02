import type { AccountCenterSession } from "./accountCenterSession";
import type { CenterEntry, UsageTab, View } from "../domain/center";
import { proxy, subscribe } from "valtio/vanilla";
import type {
  AccountCreditsService as AccountCreditsServiceContract,
  AccountCreditsState,
  PaymentReturn,
} from "../contract";
import type {
  AccountCreditsPort,
  CreditsNoticePort,
  CreditsVisibilityPort,
  RunningComputersPort,
} from "../ports/accountCreditsPort";
import { hasNoCredits, isTopPlan, minutesRefuse, pendingNotice, sendBlockedKey, type ComputerUsage, type MachineMinutes } from "../domain/credits";
import { TimeLeftWatch } from "./timeLeftWatch";
import type { PlanTiers } from "../domain/plans";
import { t } from "../../../i18n";
import { accountPlanStore, planUpgradeStore, refusedSendStore, type UpgradePoint } from "../../../shared/planUpgrade";
import { signalTelemetry } from "../../../shared/telemetry/signals.ts";

/** How long an observed credits read stays fresh before a reopened menu reads it again. */
const OBSERVE_FRESH_MS = 15_000;

export class AccountCreditsService implements AccountCreditsServiceContract {
  declare readonly _serviceBrand: undefined;
  private readonly state = proxy<{
    -readonly [Key in keyof AccountCreditsState]: AccountCreditsState[Key];
  }>({ result: null, plans: null, machineMinutes: null, computersRunning: false, timeLeft: null, refreshing: false, error: "", everToppedUp: "unknown" });
  readonly store: AccountCreditsState = this.state;
  private readonly lifetime = new AbortController();
  private readonly views = new Map<object, { visible: boolean; release(): void }>();
  private releaseForeground: (() => void) | null = null;
  private foreground = false;
  private claim: Promise<void> | null = null;
  private request: { controller: AbortController; promise: Promise<void> } | null = null;
  private observedAt = 0;

  constructor(
    private readonly port: AccountCreditsPort,
    private readonly visibility: CreditsVisibilityPort,
    private readonly accountId: string,
    private readonly createSession: (refresh: () => Promise<void>) => Promise<AccountCenterSession>,
    private readonly notices: CreditsNoticePort,
    computers: RunningComputersPort,
  ) {
    // A plan limit or used-up Cloud Computer time anywhere in the Workbench opens the plan view or top-up.
    this.releaseUpgrade = subscribe(planUpgradeStore, () => this.openCenter(planUpgradeStore.entry, planUpgradeStore.from));
    this.releaseRefusedSend = subscribe(refusedSendStore, () => void this.offerAfterRefusedSend());
    this.releasePlan = subscribe(this.state, () => {
      const plan = this.state.machineMinutes?.plan ?? "";
      Object.assign(accountPlanStore, { plan, paid: !!plan && plan !== "free", top: isTopPlan(this.state.plans, plan) });
    });
    const noteRunning = () => { this.state.computersRunning = computers.memoryMib().length > 0; };
    noteRunning();
    this.releaseComputers = computers.subscribe(noteRunning);
    this.releasePageForeground = visibility.onForeground(foreground => {
      const minutes = this.state.machineMinutes;
      if (foreground && minutes && minutes.plan !== "free" && !minutes.paidTrial) {
        this.activeSession?.followMembership();
      }
      if (!foreground || !this.usageView) return;
      if (this.panel.usageTab === "token") this.activeSession?.showUsageTab("token");
      else void this.activeSession?.followMinutes();
    });
    this.timeLeft = new TimeLeftWatch({
      accountId,
      computers,
      onForeground: changed => visibility.onForeground(changed),
      refresh: () => this.readMinutes(),
      plans: () => this.readPlans(),
      dismissed: key => notices.shown(key),
      show: warning => { this.state.timeLeft = warning; },
    });
  }

  private readonly timeLeft: TimeLeftWatch;

  private readonly releaseUpgrade: () => void;
  private readonly releasePlan: () => void;
  private readonly releaseRefusedSend: () => void;
  private readonly releaseComputers: () => void;
  private readonly releasePageForeground: () => void;
  /** A refused send already opened the way past this exhaustion; its later ones only show the composer's notice. */
  private refusedSendOffered = false;

  readonly panel = proxy<AccountCreditsServiceContract["panel"]>({
    plans: false, topup: false, usageTab: "credits", usageComputer: null, ready: false, failed: false,
  });
  private clearNotice?: () => void;
  private activeSession: AccountCenterSession | null = null;
  private opening: Promise<AccountCenterSession> | null = null;
  private usageView: "usage" | "billing" | null = null;

  /** Where the user last set out for the plans or top-up; a purchase there is attributed to it. */
  private openedFrom: UpgradePoint | null = null;

  get session() {
    return this.activeSession;
  }

  /** The account's one session, created the first time something needs it. */
  private withSession(use: (session: AccountCenterSession) => void): void {
    if (this.lifetime.signal.aborted) return;
    if (this.activeSession) return use(this.activeSession);
    // Whatever makes up for a session that did not load also reads for the usage page still waiting on it.
    const usageMissed = this.panel.failed && this.usageView;
    this.panel.failed = false;
    this.opening ??= this.createSession(() => this.refresh())
      .then(session => {
        if (this.lifetime.signal.aborted) session.dispose();
        else {
          this.activeSession = session;
          this.panel.ready = true;
          if (usageMissed && this.usageView) session.visit(this.usageView);
        }
        return session;
      })
      .finally(() => { this.opening = null; });
    this.opening.then(
      session => { if (session === this.activeSession) use(session); },
      () => { this.panel.failed = true; },
    );
  }

  preloadCenter(entry: View | "offer" | "badge") {
    this.withSession(session => session.preload(entry));
  }

  openCenter(entry: CenterEntry, from: UpgradePoint | null) {
    if (this.lifetime.signal.aborted) return;
    if (from) {
      this.openedFrom = from;
      signalTelemetry("event", {
        name: "dokod.web.plans_opened",
        properties: { entry_point: from, view: entry === "plan" ? "plans" : "topup", plan: this.state.machineMinutes?.plan },
      });
    }
    if (entry === "plan") {
      // Every notice leads to the plans, which are open now.
      this.clearNotice?.();
      this.panel.plans = true;
      this.panel.topup = false;
      this.visit("plan");
      return;
    }
    this.panel.plans = false;
    this.panel.topup = true;
    this.visit("credit");
  }

  closePlans() {
    this.panel.plans = false;
  }

  closeTopUp() {
    this.panel.topup = false;
    if (this.usageView) this.visit(this.usageView);
  }

  selectUsageTab(tab: UsageTab) {
    this.panel.usageTab = tab;
    this.panel.usageComputer = null;
    if (tab === "credits" && this.usageView === "billing") this.visit("billing");
    else this.activeSession?.showUsageTab(tab);
  }

  showUsageComputer(computer: ComputerUsage | null) {
    this.panel.usageComputer = computer;
  }

  showUsage(shown: boolean, view: "usage" | "billing" = "usage") {
    this.usageView = shown ? view : null;
    if (!shown) {
      this.panel.usageTab = "credits";
      this.panel.usageComputer = null;
    }
    if (this.usageView) this.visit(this.usageView);
  }

  retryCenter() {
    this.visit(this.panel.plans ? "plan" : this.panel.topup ? "credit" : this.usageView ?? "plan");
  }

  resumePayment(payment: PaymentReturn) {
    if (this.lifetime.signal.aborted) return;
    this.withSession(session => session.resumePayment(payment));
    // A result that cannot load is said where loading can be retried.
    this.opening?.catch(() => { this.panel.plans = true; });
  }

  private visit(view: View) {
    this.withSession(session => session.visit(view, this.openedFrom));
  }

  observe(element: Element): () => void {
    if (this.lifetime.signal.aborted) return () => {};
    const key = {};
    const view = { visible: false, release: () => {} };
    this.views.set(key, view);
    this.releaseForeground ??= this.visibility.onForeground((foreground) => {
      this.foreground = foreground;
      if (foreground && this.hasVisibleView()) this.refreshIfStale();
      else this.cancelWhenHidden();
    });
    view.release = this.visibility.observe(element, (visible) => {
      if (!this.views.has(key)) return;
      const returned = !view.visible && visible;
      view.visible = visible;
      if (returned && this.foreground) this.refreshIfStale();
      else this.cancelWhenHidden();
    });
    return () => {
      if (!this.views.delete(key)) return;
      view.release();
      this.cancelWhenHidden();
      if (!this.views.size) {
        this.releaseForeground?.();
        this.releaseForeground = null;
        this.foreground = false;
      }
    };
  }

  private refreshIfStale(): void {
    if (
      this.observedAt > 0 &&
      !this.state.error &&
      this.state.result !== null &&
      Date.now() - this.observedAt < OBSERVE_FRESH_MS
    ) {
      return;
    }
    void this.refresh();
  }

  refresh(): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    if (this.request) return this.request.promise;
    this.state.refreshing = true;
    const request = { controller: new AbortController(), promise: Promise.resolve() };
    this.request = request;
    request.promise = this.load(request);
    return request.promise;
  }

  claimLoginReward(): Promise<void> {
    this.claim ??= this.runClaim();
    return this.claim;
  }

  private async runClaim(): Promise<void> {
    const signal = this.lifetime.signal;
    // A failed response cannot prove the server did not commit the grant, so re-read after any failure.
    let changed = true;
    for (let attempt = 0; attempt < 2 && !signal.aborted; attempt += 1) {
      try {
        changed = (await this.port.claimLoginReward(signal)).creditsChanged || attempt > 0;
        break;
      } catch {
        if (signal.aborted) return;
      }
    }
    if (signal.aborted) return;
    if (changed) return this.refresh();
    // Sign-in reads the saved minutes once so the account sees its usage notices without opening the menu.
    const minutes = await this.port.readMachineMinutes(signal).catch(() => null);
    if (!minutes || signal.aborted) return;
    if (!this.state.machineMinutes) this.accept(minutes);
  }

  /** Reads only the machine minutes; a failed read keeps the last ones. */
  private async readMinutes(): Promise<void> {
    const minutes = await this.port.readMachineMinutes(this.lifetime.signal).catch(() => undefined);
    if (minutes !== undefined && !this.lifetime.signal.aborted) this.accept(minutes);
  }

  /** Takes the minutes as just read, and continues the messages they held back once they no longer refuse work. */
  private accept(minutes: MachineMinutes | null): void {
    const before = this.state.machineMinutes;
    this.state.machineMinutes = minutes;
    this.timeLeft.read(minutes);
    if (!minutes || !minutesRefuse(minutes)) this.refusedSendOffered = false;
    if (before && minutesRefuse(before) && !(minutes && minutesRefuse(minutes))) {
      void this.port.resumeBlockedInputs(this.lifetime.signal).catch(() => {});
    }
    if (!minutes) return;
    if (minutes.plan === "free") return this.remind(minutes);
    // What a paid plan is offered depends on whether a higher one exists.
    void this.readPlans().then(() => {
      if (!this.lifetime.signal.aborted) this.remind(minutes);
    });
  }

  dismissTimeLeft(): void {
    if (!this.state.timeLeft) return;
    this.notices.remember(this.state.timeLeft.key);
    this.timeLeft.changed();
  }

  /** Opens the plans, or top-up on a paid plan, for the first send refused since the time was used up. */
  private async offerAfterRefusedSend(): Promise<void> {
    const offered = this.refusedSendOffered;
    this.refusedSendOffered = true;
    // The minutes as last read may be from before they ran out, or the trial ended. Every refusal reads them, so
    // what the page says is left never contradicts it.
    if (this.usageView) void this.activeSession?.followMinutes();
    await this.readMinutes();
    const minutes = this.state.machineMinutes;
    if (this.lifetime.signal.aborted) return;
    if (!minutes || !minutesRefuse(minutes)) {
      this.refusedSendOffered = false;
      return;
    }
    if (offered) return;
    this.openCenter(minutes.plan === "free" ? "plan" : "credit", "composer_send");
    // What opens covers the composer's notice, so the reason is said over it too.
    this.notices.error(t(sendBlockedKey(minutes, Date.now())));
  }

  private plansRead: Promise<PlanTiers | null> | null = null;

  /** One read of the published plans at a time; a failed read is tried again by the next caller. */
  private readPlans(): Promise<PlanTiers | null> {
    if (this.state.plans) return Promise.resolve(this.state.plans);
    this.plansRead ??= this.port.readPlans(this.lifetime.signal)
      .then(plans => {
        if (!this.lifetime.signal.aborted) this.state.plans = plans;
        return plans;
      })
      .catch(() => null)
      .finally(() => { this.plansRead = null; });
    return this.plansRead;
  }

  async loadPlans(): Promise<void> {
    await this.readPlans();
  }

  /** Shows the usage or signup grant notice these minutes call for, once per browser. */
  private remind(minutes: MachineMinutes): void {
    if (this.panel.plans) return;
    const notice = pendingNotice(this.accountId, minutes, key => this.notices.shown(key), Date.now());
    if (!notice) return;
    this.notices.remember(notice.key);
    const from = notice.kind === "minutesLow" ? "minutes_low_notice" : "trial_notice";
    const open = () => this.openCenter("plan", from);
    const top = isTopPlan(this.state.plans, minutes.plan);
    this.clearNotice = this.notices.show(
      notice.kind === "minutesLow"
        ? {
            message: t(notice.free ? "common.credits.freeMinutesLowNotice" : "common.credits.minutesLowNotice"),
            action: t(top ? "common.credits.topUp" : "common.requestErrors.upgradePlan"),
            run: top ? () => this.openCenter("credit", from) : open,
          }
        : {
            message: notice.trialDays > 0
              ? t("common.credits.trialNotice", { count: notice.trialDays, minutes: notice.minutes.toLocaleString() })
              : t("common.credits.signupGrantNotice", { minutes: notice.minutes.toLocaleString() }),
            action: t("common.credits.viewPlan"),
            run: open,
          },
    );
  }

  private async load(request: { controller: AbortController }): Promise<void> {
    try {
      // Machine minutes come from dokod-server and stay readable while credits are not.
      const [credits, minutes] = await Promise.allSettled([
        this.port.read(request.controller.signal),
        this.port.readMachineMinutes(request.controller.signal),
      ]);
      if (this.request !== request || request.controller.signal.aborted) return;
      // What a failed read would show stays: the account's sections must not vanish while they are open.
      if (minutes.status === "fulfilled") this.accept(minutes.value);
      if (credits.status === "rejected") throw credits.reason;
      const result = credits.value;
      if (result.accountId !== this.accountId) {
        this.state.result = null;
        this.state.error = t("common.credits.sessionExpired");
        return;
      }
      this.state.result = result;
      this.state.error = "";
      if (minutes.status === "fulfilled") this.observedAt = Date.now();
      const balance = Number(result.availableCredits.replace(/,/g, ""));
      if (hasNoCredits(balance)) this.readTopUps();
    } catch (error) {
      if (this.request !== request || request.controller.signal.aborted) return;
      const expired = error && typeof error === "object" && "reason" in error && error.reason === "UNAUTHENTICATED";
      if (expired) this.state.result = null;
      this.state.error = expired ? t("common.credits.sessionExpired") : t("common.credits.refreshFailed");
    } finally {
      if (this.request === request) {
        this.request = null;
        this.state.refreshing = false;
      }
    }
  }

  /** The session keeps the answer until the next purchase. */
  private readTopUps(): void {
    this.withSession(session => {
      void session.readTopUps().then(result => {
        if (!this.lifetime.signal.aborted) this.state.everToppedUp = result;
      });
    });
  }

  private hasVisibleView(): boolean {
    return [...this.views.values()].some((view) => view.visible);
  }

  private cancelWhenHidden(): void {
    if (this.foreground && this.hasVisibleView()) return;
    this.cancelRequest();
  }

  private cancelRequest(): void {
    const request = this.request;
    this.request = null;
    request?.controller.abort();
    this.state.refreshing = false;
  }

  dispose(): void {
    if (this.lifetime.signal.aborted) return;
    this.lifetime.abort();
    this.releaseUpgrade();
    this.releasePlan();
    this.releaseRefusedSend();
    this.releaseComputers();
    this.releasePageForeground();
    this.timeLeft.dispose();
    Object.assign(accountPlanStore, { plan: "", paid: false, top: false });
    this.activeSession?.dispose();
    this.activeSession = null;
    Object.assign(this.panel, { plans: false, topup: false, usageTab: "credits", usageComputer: null, ready: false, failed: false });
    this.cancelRequest();
    for (const view of this.views.values()) view.release();
    this.views.clear();
    this.releaseForeground?.();
    this.releaseForeground = null;
    this.state.result = null;
    this.state.machineMinutes = null;
    this.state.plans = null;
    this.state.computersRunning = false;
    this.state.timeLeft = null;
    this.state.error = "";
    this.state.refreshing = false;
    this.state.everToppedUp = "unknown";
    this.observedAt = 0;
  }
}
