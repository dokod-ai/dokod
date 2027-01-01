import { DokodRequestError, DokodServerError } from "@dokod/sdk";
import type { AgentRef } from "../domain/agentRef";
import type { OperationGate } from "../domain/operation";
import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import type { AgentAccountService as AgentAccountContract } from "../contract";
import {
  errorMessage,
  type AgentAccountState,
  type AgentLogin,
  type AgentManagement,
  type AgentUsageLimits,
} from "../domain/models";
import { actionPollMs } from "../domain/installation";
import {
  agentChangeRefusal,
  type AgentManagementPort,
} from "../ports/agentManagementPort";
import { localLoginTerminal, TargetMacLoginError } from "../ports/localLoginTerminal";
import type { LoginTerminalPort } from "../ports/loginTerminal";
import { LoginTerminalService } from "./agentLoginTerminalService";

type AccountPort = Pick<
  AgentManagementPort,
  | "logoutAgentAccount"
  | "startAgentLogin"
  | "agentLogin"
  | "currentAgentLogin"
  | "submitAgentLoginCode"
  | "cancelAgentLogin"
  | "agentLoginTerminal"
  | "refreshAgentUsageLimits"
>;
type AccountReport = Required<Omit<NonNullable<AgentManagement["officialAccount"]>, "usageLimits">>;

/**
 * Shows the official account last reported by the selected computer. Reading
 * the directory never wakes it. The page follows only a pending login until its
 * deadline; one that signed in and is still reporting its account gets a fixed
 * wait instead. The Server answers a login succeeded once that account is
 * recorded, so a single directory read then shows it.
 */
export class AgentAccountService implements AgentAccountContract {
  readonly store = proxy<AgentAccountState>({
    status: "unknown",
    accountLabel: "",
    plan: "",
    loginMethods: [],
    refreshing: false,
    error: "",
    mutationError: null,
    errorCode: "",
    unsupported: false,
    busy: "",
    cancelPendingStart: false,
    login: null,
    loginCancellationRevision: 0,
    agentBusy: null,
    usageLimits: null,
    usageRefreshing: false,
    usageError: "",
  });
  readonly terminal: LoginTerminalService;
  readonly isLocal: boolean;
  private readonly lifetime = new AbortController();
  private observation = new AbortController();
  private active = true;
  private generation = 0;
  private consecutivePollFailures = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private deadline: ReturnType<typeof setTimeout> | null = null;
  /** When the page stops waiting for a reporting login's account; 0 until that wait starts. */
  private accountWaitEndsAt = 0;
  /** The login's final answer waits for its directory read: nothing polls or expires it. */
  private settling = false;
  private reading: Promise<void> | null = null;
  private readonly requests = new Set<Promise<void>>();
  private readonly computerId: string;
  private readonly agentKey: string;
  private readonly releaseGate: () => void;
  private report: AccountReport | null = null;
  /** When the panel last read the usage limits on its own. */
  private usageAutoReadAt = 0;
  private usageLifetime = new AbortController();
  /** The refused login/logout, repeated with interrupt on the user's choice. */
  private refused: { kind: "login"; methodId: string } | { kind: "logout" } | null = null;
  private cancelPendingStart = false;

  constructor(
    ref: AgentRef,
    private readonly port: AccountPort,
    terminalTransport: LoginTerminalPort,
    private readonly gate: OperationGate,
    private readonly onChanged: () => Promise<void>,
    local?: { adapterDigest: () => string },
  ) {
    this.isLocal = !!local;
    this.computerId = ref.computerId;
    this.agentKey = ref.agentKey;
    const syncBusy = () => {
      const state = gate.state;
      this.store.busy =
        state.phase !== "submitting"
          ? ""
          : state.kind === "logout"
            ? "logout"
            : state.kind === "login"
              ? "login"
              : "";
    };
    this.releaseGate = gate.observe(syncBusy);
    syncBusy();
    this.terminal = new LoginTerminalService(
      this.computerId,
      this.agentKey,
      () => {
        const login = this.store.login;
        return login?.state === "pending" && login.methodKind === "terminal"
          ? login.id
          : null;
      },
      port,
      terminalTransport,
      local?.adapterDigest,
    );
  }

  private current(generation: number): boolean {
    return !this.lifetime.signal.aborted && generation === this.generation;
  }

  /**
   * Takes the recorded account and declared login methods from the directory
   * or a logout reply; an unchanged account keeps the shown errors.
   */
  reconcile(management: AgentManagement): void {
    const reported = management.officialAccount;
    const next: AccountReport = {
      state: reported?.state ?? "unknown",
      accountLabel: reported?.accountLabel ?? "",
      plan: reported?.plan ?? "",
    };
    const previous = this.report;
    this.report = next;
    this.store.loginMethods = (management.loginMethods ?? []).map((method) => ({ ...method }));
    const changed = previous?.state !== next.state ||
      previous.accountLabel !== next.accountLabel || previous.plan !== next.plan;
    if (changed) {
      this.usageLifetime.abort();
      this.usageLifetime = new AbortController();
      this.usageAutoReadAt = 0;
      this.store.usageRefreshing = false;
      this.store.usageError = "";
      this.store.usageLimits = null;
    }
    if (next.state === "signed_in" && reported?.usageLimits) this.reconcileUsageLimits(reported.usageLimits);
    if (changed) {
      this.store.status = next.state;
      this.store.accountLabel = next.accountLabel;
      this.store.plan = next.plan;
      this.clearError();
    }
    // A request in flight does this itself when its reply arrives.
    if (next.state === "signed_in" && this.store.busy === "") this.confirmLogin();
  }

  /** Recovers a pending login; never wakes. */
  refresh(silent = true): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    this.active = true;
    if (this.observation.signal.aborted)
      this.observation = new AbortController();
    if (this.store.login?.state === "pending") this.scheduleDeadline();
    if (this.gate.state.phase === "submitting") return Promise.resolve();
    if (this.store.login?.state === "pending") return this.refreshLogin();
    if (!this.gate.canObserve()) return Promise.resolve();
    return this.read(async (signal) => {
      await this.readCurrentLogin(signal);
    }, silent);
  }

  private async readCurrentLogin(signal: AbortSignal): Promise<void> {
    const login = await this.port.currentAgentLogin(
      this.computerId,
      this.agentKey,
      signal,
    );
    if (signal.aborted) return;
    if (login?.state === "pending") this.acceptLogin(login);
  }

  refreshLogin(background = false): Promise<void> {
    const login = this.store.login;
    if (
      login?.state !== "pending" ||
      this.settling ||
      this.lifetime.signal.aborted ||
      this.gate.state.phase === "submitting"
    )
      return Promise.resolve();
    if (!this.loginLive(login)) {
      this.expireLogin();
      return Promise.resolve();
    }
    this.stopPolling();
    return this.read(async (signal) => {
      let next: AgentLogin;
      try {
        next = await this.port.agentLogin(
          this.computerId,
          this.agentKey,
          login.id,
          signal,
        );
      } catch (error) {
        if (
          signal.aborted ||
          this.store.login?.id !== login.id ||
          this.store.login.state !== "pending"
        ) return;
        if (loginGone(error)) {
          // The computer no longer runs it: the directory tells the result.
          await this.settleLogin(null);
          return;
        }
        const terminalAuthFailure =
          error instanceof DokodServerError &&
          (error.reason === "UNAUTHENTICATED" || error.reason === "PERMISSION_DENIED");
        this.consecutivePollFailures += 1;
        // Tolerate transient poll hiccups; surface immediately on explicit refresh, auth errors, or repeated failures.
        if (!background || terminalAuthFailure || this.consecutivePollFailures >= MAX_SILENT_LOGIN_POLL_FAILURES) {
          this.store.error = errorMessage(error);
        }
        this.schedulePoll();
        return;
      }
      if (
        signal.aborted ||
        this.store.login?.id !== login.id ||
        this.store.login.state !== "pending"
      ) return;
      this.consecutivePollFailures = 0;
      if (next.state === "pending") {
        this.acceptLogin(next);
        return;
      }
      await this.settleLogin(next);
    });
  }

  private read(
    operation: (signal: AbortSignal) => Promise<void>,
    silent = false,
  ): Promise<void> {
    if (!this.active || this.lifetime.signal.aborted) return Promise.resolve();
    if (this.reading) return this.reading;
    const signal = AbortSignal.any([
      this.lifetime.signal,
      this.observation.signal,
    ]);
    const generation = this.generation;
    this.store.refreshing = true;
    const promise = this.track(
      (async () => {
        try {
          await operation(signal);
        } catch (error) {
          if (!silent && !signal.aborted && generation === this.generation)
            this.fail(error);
        } finally {
          if (!signal.aborted && generation === this.generation)
            this.store.refreshing = false;
        }
      })(),
    );
    this.reading = promise;
    void promise.finally(() => {
      if (this.reading === promise) this.reading = null;
    });
    return promise;
  }

  /**
   * Starts login with the Agent's sole declared login method when the computer is
   * already online, recovering a login in progress; never wakes an offline computer.
   */
  startDefaultLogin(): Promise<void> {
    const methods = this.store.loginMethods;
    if (
      this.lifetime.signal.aborted ||
      this.store.busy ||
      this.store.unsupported ||
      methods.length !== 1 ||
      !this.gate.canObserve()
    )
      return Promise.resolve();
    // StartLogin reuses a pending challenge. CurrentLogin cannot start a stopped Mac VM.
    return this.startLogin(methods[0].id);
  }

  startLogin(methodId: string): Promise<void> {
    return this.login(methodId, false);
  }

  private login(methodId: string, interrupt: boolean): Promise<void> {
    if (this.store.login?.state === "pending" || this.store.status === "signed_in")
      return Promise.resolve();
    this.cancelPendingStart = false;
    this.store.cancelPendingStart = false;
    this.refused = { kind: "login", methodId };
    return this.mutate("login", async (generation) => {
      if (this.isLocal && this.store.loginMethods.find(method => method.id === methodId)?.kind === "terminal") {
        await localLoginTerminal(this.computerId);
        if (!this.current(generation)) return;
      }
      this.store.login = null;
      if (this.cancelPendingStart) {
        this.cancelPendingStart = false;
        this.store.cancelPendingStart = false;
        return;
      }
      const login = await this.port.startAgentLogin(
        this.computerId,
        this.agentKey,
        methodId,
        this.lifetime.signal,
        { interrupt },
      );
      if (!this.current(generation)) return;
      if (login.state === "pending") {
        if (!this.cancelPendingStart) {
          this.acceptLogin(login);
          return;
        }
        this.cancelPendingStart = false;
        this.store.cancelPendingStart = false;
        try {
          await this.port.cancelAgentLogin(
            this.computerId,
            this.agentKey,
            login.id,
            this.lifetime.signal,
          );
        } catch (error) {
          if (!loginGone(error)) {
            this.acceptLogin(login);
            throw error;
          }
        }
        if (this.current(generation)) this.endLogin(null);
        return;
      }
      await this.settleLogin(login, false);
    });
  }

  async submitCode(code: string): Promise<boolean> {
    const login = this.store.login;
    const value = code.trim();
    if (!value || login?.state !== "pending" || login.phase !== "waiting_code")
      return false;
    let accepted = false;
    await this.mutate("code", async (generation) => {
      // A login that already took a code answers with its state, so a retry
      // never sends the code twice.
      const next = await this.port.submitAgentLoginCode(
        this.computerId,
        this.agentKey,
        login.id,
        value,
        this.lifetime.signal,
      );
      if (!this.current(generation) || this.store.login?.id !== login.id) return;
      accepted = true;
      if (next.state === "pending") {
        this.acceptLogin(next);
        return;
      }
      await this.settleLogin(next);
    });
    return accepted;
  }

  /** Never wakes: a computer that is not running has no login to cancel. */
  cancelLogin(): Promise<void> {
    const login = this.store.login;
    if (login?.state !== "pending") {
      if (this.store.busy === "login" && !this.cancelPendingStart) {
        this.cancelPendingStart = true;
        this.store.cancelPendingStart = true;
        this.store.loginCancellationRevision = (this.store.loginCancellationRevision ?? 0) + 1;
      }
      return Promise.resolve();
    }
    if (login.phase === "reporting" && !this.settling) return Promise.resolve();
    this.cancelPendingStart = false;
    this.store.cancelPendingStart = false;
    this.store.loginCancellationRevision = (this.store.loginCancellationRevision ?? 0) + 1;
    return this.mutate("cancel", async (generation) => {
      let result: AgentLogin | null;
      try {
        result = await this.port.cancelAgentLogin(
          this.computerId,
          this.agentKey,
          login.id,
          this.lifetime.signal,
        );
      } catch (error) {
        if (!loginGone(error)) throw error;
        result = null;
      }
      if (!this.current(generation) || this.store.login?.id !== login.id) return;
      if (result?.state === "pending") {
        this.acceptLogin(result);
        return;
      }
      await this.settleLogin(result);
    });
  }

  logout(): Promise<void> {
    return this.signOut(false);
  }

  private signOut(interrupt: boolean): Promise<void> {
    if (this.store.login?.state === "pending") return Promise.resolve();
    this.refused = { kind: "logout" };
    return this.mutate("logout", async (generation) => {
      const management = await this.port.logoutAgentAccount(
        this.computerId,
        this.agentKey,
        this.lifetime.signal,
        { interrupt },
      );
      if (!this.current(generation)) return;
      this.reconcile(management);
      this.endLogin(null);
    });
  }

  /** Repeats the refused login/logout; the Server stops the Agent's tasks first. */
  interrupt(): Promise<void> {
    const refused = this.refused;
    if (!this.store.agentBusy || !refused) return Promise.resolve();
    return refused.kind === "login"
      ? this.login(refused.methodId, true)
      : this.signOut(true);
  }

  dismissAgentBusy(): void {
    this.store.agentBusy = null;
  }

  /** Keeps the newest snapshot: a directory read can race a refresh reply. */
  private reconcileUsageLimits(next: AgentUsageLimits): void {
    const current = this.store.usageLimits;
    if (current && Date.parse(next.checkedAt) < Date.parse(current.checkedAt)) return;
    if (JSON.stringify(current) === JSON.stringify(next)) return;
    this.store.usageLimits = next;
  }

  private matchesUsageAccount(account: AgentManagement["officialAccount"]): boolean {
    return account?.state === "signed_in" &&
      (account.accountLabel ?? "") === this.store.accountLabel &&
      (account.plan ?? "") === this.store.plan;
  }

  async refreshUsageLimits(mode: "auto" | "manual" | "confirmed"): Promise<"refreshed" | "needs-wake" | void> {
    if (this.lifetime.signal.aborted || this.store.status !== "signed_in" || this.store.usageRefreshing) return;
    if (mode === "auto") {
      if (Date.now() - this.usageAutoReadAt < USAGE_AUTO_READ_MS) return;
      this.usageAutoReadAt = Date.now();
    }
    const { signal } = this.usageLifetime;
    const syncDirectory = () => { void this.onChanged().catch(() => {}); };
    const unavailable = () => {
      syncDirectory();
      if (!this.isLocal) return "needs-wake" as const;
      this.store.usageError = t("common.requestErrors.agentUnavailable");
    };
    this.store.usageRefreshing = true;
    this.store.usageError = "";
    try {
      const { agent: management, refreshed } = await this.port.refreshAgentUsageLimits(
        this.computerId,
        this.agentKey,
        mode === "confirmed" || (this.isLocal && mode === "manual"),
        signal,
      );
      if (signal.aborted) return;
      const account = management.officialAccount;
      if (!account || !this.matchesUsageAccount(account)) {
        syncDirectory();
        return;
      }
      if (mode === "manual" && !refreshed) return unavailable();
      if (account.usageLimits) this.reconcileUsageLimits(account.usageLimits);
      if (mode === "confirmed") syncDirectory();
      return "refreshed";
    } catch (error) {
      if (signal.aborted || mode === "auto") return;
      if (mode === "manual" && error instanceof DokodServerError && error.reason === "COMPUTER_UNAVAILABLE")
        return unavailable();
      this.store.usageError =
        error instanceof DokodServerError && error.reason === "UNIMPLEMENTED"
          ? t("computers.management.officialAccount.usageUnsupported")
          : errorMessage(error);
    } finally {
      if (!signal.aborted) this.store.usageRefreshing = false;
    }
  }

  private mutate(
    busy: AgentAccountState["busy"],
    operation: (generation: number) => Promise<void>,
  ): Promise<void> {
    const kind = busy === "logout" ? "logout" : "login";
    const continuing =
      (busy === "cancel" || busy === "code") &&
      this.gate.state.phase === "running" &&
      this.gate.state.kind === "login";
    if (
      this.lifetime.signal.aborted ||
      !this.gate.isInstalled() ||
      !(continuing ? this.gate.resubmit(kind) : this.gate.begin(kind))
    )
      return Promise.resolve();
    this.store.busy = busy;
    this.store.mutationError = null;
    this.store.agentBusy = null;
    const generation = ++this.generation;
    this.settling = false;
    this.consecutivePollFailures = 0;
    this.stopPolling();
    this.observation.abort();
    this.observation = new AbortController();
    this.reading = null;
    this.store.refreshing = false;
    let unconfirmedLogout = false;
    return this.track(
      (async () => {
        try {
          await operation(generation);
        } catch (error) {
          if (!this.current(generation)) return;
          unconfirmedLogout =
            busy === "logout" && error instanceof DokodRequestError && error.uncertain;
          if (busy === "login" || busy === "logout") {
            const refusal = agentChangeRefusal(error);
            if (refusal?.code === "AGENT_BUSY")
              this.store.agentBusy = { change: busy };
            else {
              if (
                error instanceof DokodServerError &&
                error.reason === "UNIMPLEMENTED"
              )
                this.store.unsupported = true;
              this.store.mutationError = {
                kind,
                code: error instanceof DokodServerError ? error.reason : "",
                message: errorMessage(error),
                ...(error instanceof TargetMacLoginError ? { onTargetMac: true } : {}),
              };
            }
          } else this.fail(error);
        } finally {
          if (this.current(generation)) {
            if (kind === "login" && this.store.status === "signed_in") {
              this.clearError();
              this.confirmLogin();
            }
            if (this.store.login?.state === "pending") {
              this.gate.accepted(kind);
              this.schedulePoll();
              // A failed change may have replaced a settling login, whose deadline was stopped.
              this.scheduleDeadline();
            } else if (this.gate.state.phase === "submitting") this.gate.settled(kind);
            this.cancelPendingStart = false;
            this.store.cancelPendingStart = false;
            this.store.busy = "";
            if (busy === "login" || busy === "logout") {
              try {
                await this.onChanged();
              } catch (error) {
                if (this.current(generation))
                  this.store.error = errorMessage(error);
              }
              // A sign-out whose reply was lost has usually finished: close it
              // as done when the directory shows it signed out.
              if (unconfirmedLogout && this.current(generation) && this.store.status === "signed_out")
                this.store.mutationError = null;
            }
          }
        }
      })(),
    );
  }

  /** The directory shows the account: a login error that came late or a login still followed is moot. */
  private confirmLogin(): void {
    if (this.store.mutationError?.kind === "login") this.store.mutationError = null;
    if (this.store.agentBusy?.change === "login") this.store.agentBusy = null;
    if (this.store.login?.state === "pending") this.endLogin(null);
  }

  private acceptLogin(login: AgentLogin): void {
    this.consecutivePollFailures = 0;
    // Set once per login: later polls and reopening the panel keep it.
    if (login.phase === "reporting" && !this.accountWaitEndsAt)
      this.accountWaitEndsAt = Date.now() + ACCOUNT_WAIT_MS;
    if (login.state === "pending" && !this.loginLive(login)) {
      this.store.login = login;
      this.expireLogin();
      return;
    }
    this.store.login = login;
    this.clearError();
    if (login.state !== "pending") {
      this.endLogin(login);
      return;
    }
    if (this.gate.state.phase === "idle") {
      this.gate.begin("login");
      this.gate.accepted("login");
    }
    this.scheduleDeadline();
    this.schedulePoll();
  }

  /**
   * Keeps an ended login in progress until the directory is read again, so the
   * card never shows a finished login beside the previous account. A login with
   * no result of its own is told by that read, so its failure is shown.
   */
  private async settleLogin(login: AgentLogin | null, refreshDirectory = true): Promise<void> {
    // The answer is final: only a newer change replaces it, not a deadline or a closed panel.
    const generation = this.generation;
    this.settling = true;
    this.stopPolling();
    this.stopDeadline();
    this.clearError();
    const current = this.store.login;
    const reporting = current?.phase === "reporting";
    let readError = "";
    if (refreshDirectory) {
      if (current?.state === "pending") {
        this.store.login = {
          ...current,
          phase: reporting || login?.state === "succeeded" ? "reporting" : "verifying",
          verificationUri: "",
          userCode: "",
        };
      }
      await this.onChanged().catch((error) => { readError = errorMessage(error); });
    }
    if (!this.current(generation)) return;
    this.endLogin(login);
    if (this.store.status === "signed_in" || (login && login.state !== "succeeded")) return;
    if (readError) this.store.error = readError;
    else if (reporting && !login) this.store.error = t("computers.management.errors.loginNotRecorded");
  }

  /**
   * A login ended (or vanished): stop following and release the gate. A success
   * stays for first install to continue on; the page shows only the directory's account.
   */
  private endLogin(login: AgentLogin | null): void {
    this.consecutivePollFailures = 0;
    this.accountWaitEndsAt = 0;
    this.settling = false;
    this.store.login = login;
    this.terminal.detach();
    this.stopPolling();
    this.stopDeadline();
    if (this.gate.state.phase !== "idle" && this.gate.state.kind === "login")
      this.gate.settled("login");
  }

  /** Follows a pending login while observed, never past its deadline. */
  private schedulePoll(): void {
    this.stopPolling();
    const login = this.store.login;
    if (!this.active || this.lifetime.signal.aborted || login?.state !== "pending")
      return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.refreshLogin(true);
    }, actionPollMs);
  }

  /** The authorization deadline, until the page's own account wait replaces it. */
  private loginDeadline(login: AgentLogin): number {
    return this.accountWaitEndsAt || Date.parse(login.expiresAt);
  }

  private loginLive(login: AgentLogin): boolean {
    return this.loginDeadline(login) > Date.now();
  }

  /** A pending login cannot outlive its deadline, even if unobserved or the computer never answers. */
  private scheduleDeadline(): void {
    this.stopDeadline();
    const login = this.store.login;
    if (this.settling || this.lifetime.signal.aborted || login?.state !== "pending") return;
    const remaining = this.loginDeadline(login) - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0) {
      this.expireLogin();
      return;
    }
    this.deadline = setTimeout(() => this.expireLogin(), remaining);
  }

  private expireLogin(): void {
    const login = this.store.login;
    if (login?.state !== "pending") return;
    this.observation.abort();
    this.observation = new AbortController();
    this.reading = null;
    this.store.refreshing = false;
    if (this.store.status === "signed_in") {
      this.endLogin(null);
      return;
    }
    if (login.phase === "reporting") {
      this.endLogin(null);
      this.store.error = t("computers.management.errors.loginNotRecorded");
      // A closed panel stopped polling: the account may be recorded by now.
      void this.track(this.onChanged().catch(() => {}));
      return;
    }
    this.endLogin({
      ...login,
      state: "expired",
      phase: "",
      verificationUri: "",
      userCode: "",
      errorCode: "",
    });
    this.store.error = t("computers.management.errors.loginExpired");
  }

  private stopPolling(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private stopDeadline(): void {
    if (this.deadline !== null) clearTimeout(this.deadline);
    this.deadline = null;
  }

  private clearError(): void {
    this.store.error = "";
    this.store.errorCode = "";
    this.store.unsupported = false;
  }

  private fail(error: unknown): void {
    this.store.error = errorMessage(error);
    this.store.errorCode =
      error instanceof DokodServerError ? error.reason : "";
    this.store.unsupported =
      error instanceof DokodServerError &&
      error.reason === "UNIMPLEMENTED";
  }

  private track(promise: Promise<void>): Promise<void> {
    this.requests.add(promise);
    void promise.finally(() => this.requests.delete(promise));
    return promise;
  }

  suspend(): void {
    this.active = false;
    this.observation.abort();
    this.reading = null;
    this.stopPolling();
    this.terminal.detach();
    this.store.refreshing = false;
  }

  dispose(): void {
    this.suspend();
    this.stopDeadline();
    this.usageLifetime.abort();
    this.lifetime.abort();
    this.releaseGate();
  }
}

const MAX_SILENT_LOGIN_POLL_FAILURES = 3;
/** The panel reads the usage limits on its own at most this often. */
const USAGE_AUTO_READ_MS = 5 * 60_000;

/** How long a reporting login waits: an older adapter reads the account for up to 30 seconds before its report is sent. */
const ACCOUNT_WAIT_MS = 45_000;

/**
 * A missing login or a computer that is no longer running ends the attempt.
 * Temporary service errors leave the login pending.
 */
function loginGone(error: unknown): boolean {
  return (
    error instanceof DokodServerError &&
    ["NOT_FOUND", "COMPUTER_UNAVAILABLE", "FAILED_PRECONDITION"].includes(
      error.reason,
    )
  );
}
