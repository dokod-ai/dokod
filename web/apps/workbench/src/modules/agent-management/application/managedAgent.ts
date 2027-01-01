import { proxy } from "valtio/vanilla";
import type { ExtraUsageRefresh, ManagedAgent as Contract, ManagedAgentState } from "../contract";
import type { AgentRef } from "../domain/agentRef";
import type { AgentManagement } from "../domain/models";
import { errorMessage } from "../domain/models";
import {
  actionErrorMessage,
  actionPending,
  actionPollMs,
  expireAction,
  isInstalled,
  type InstallationAction,
} from "../domain/installation";
import {
  transition,
  type OperationGate,
  type OperationKind,
} from "../domain/operation";
import type { AgentChange } from "../domain/agentChange";
import {
  ComputerUnavailable,
  agentChangeRefusal,
  type AgentManagementPort,
} from "../ports/agentManagementPort";
import type { LoginTerminalPort } from "../ports/loginTerminal";
import { AgentAccountService } from "./agentAccountService";
import { AgentSourcesService } from "./agentSourcesService";
import type { AgentManagementService } from "./agentManagementService";
import { agentDisplayName } from "../domain/agentOrder";

/**
 * How long an install waits before each repeat when the computer cannot be
 * reached: its Agent service may restart right after the computer starts.
 */
const installRetryDelaysMs = [2000, 4000, 8000];

type Mutable<T> = { -readonly [Key in keyof T]: T[Key] };

function equalJsonValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!equalJsonValue(a[i], b[i])) return false;
    }
    return true;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(objB, key) || !equalJsonValue(objA[key], objB[key])) {
      return false;
    }
  }
  return true;
}

/**
 * One owner per adapter follows its computer action. AgentManagement admission is
 * scoped to this Agent. Fixed state comes from the Agent service directory;
 * it is reread once when an action ends, never polled.
 */
export class ManagedAgent implements Contract {
  readonly store: Mutable<ManagedAgentState>;
  readonly account: AgentAccountService;
  readonly sources: AgentSourcesService;
  private readonly lifetime = new AbortController();
  private observers = 0;
  private watchers = 0;
  /** The action this page's own change started; followed even with no row shown. */
  private ownedActionId = "";
  private timer: ReturnType<typeof setTimeout> | null = null;
  private following: Promise<void> | null = null;
  private labelValue: string;
  private online = false;
  private directoryReady = false;
  private readonly operationObservers = new Set<() => void>();
  constructor(
    readonly ref: AgentRef,
    initial: AgentManagement,
    private readonly management: AgentManagementService,
    private readonly port: AgentManagementPort,
    terminal: LoginTerminalPort,
    local = false,
  ) {
    this.labelValue = agentDisplayName(ref.agentKey, initial.displayName);
    this.store = proxy({
      sourceSummary: [],
      management: this.project(initial),
      availability: initial.availability,
      operation: { phase: "idle" },
      action: null,
      agentBusy: null,
      error: "",
    } as Mutable<ManagedAgentState>);
    const owner = this;
    const gate: OperationGate = {
      get state() {
        return owner.store.operation;
      },
      observe: (listener) => {
        this.operationObservers.add(listener);
        return () => this.operationObservers.delete(listener);
      },
      begin: (kind) => this.begin(kind),
      resubmit: (kind) => {
        if (
          this.store.operation.phase !== "running" ||
          this.store.operation.kind !== kind
        )
          return false;
        this.event("resubmit", kind);
        return true;
      },
      accepted: (kind) => this.event("accepted", kind),
      settled: (kind) => this.event("settled", kind),
      isInstalled: () => isInstalled(this.store.management.state),
      canObserve: () =>
        this.directoryReady &&
        this.online &&
        isInstalled(this.store.management.state),
    };
    this.account = new AgentAccountService(
      ref,
      port,
      terminal,
      gate,
      () => management.refreshComputer(ref.computerId),
      local ? { adapterDigest: () => this.store.management.adapterDigest } : undefined,
    );
    this.sources = new AgentSourcesService(
      ref,
      port,
      management,
      () => management.refreshComputer(ref.computerId),
      () =>
        (this.store.operation.phase === "idle" ||
          this.store.operation.kind === "login" ||
          this.store.operation.kind === "logout") &&
        !actionPending(this.store.action) &&
        isInstalled(this.store.management.state),
      () => isInstalled(this.store.management.state),
    );
  }
  get label(): string {
    return this.labelValue;
  }
  async refreshExtraUsage(modelSourceId: string, wakeConfirmed: boolean): Promise<ExtraUsageRefresh> {
    const usage = await this.account.refreshUsageLimits(wakeConfirmed ? "confirmed" : "manual");
    if (usage !== "refreshed") return usage;
    await this.sources.refreshModels(modelSourceId, false, undefined, { revalidate: true });
    const catalog = this.sources.store.modelCatalogs[modelSourceId];
    if (catalog?.phase !== "ready") return;
    return catalog.models.some((model) => model.extraUsage === "off") ? "locked" : "unlocked";
  }
  private project(value: AgentManagement): ManagedAgentState["management"] {
    return {
      state: value.installationState,
      errorCode: value.installationErrorCode ?? "",
      adapterDigest: value.adapterDigest ?? "",
      version: value.version ?? "",
      agentVersion: value.agentVersion ?? "",
      upgradeAvailable:
        isInstalled(value.installationState) &&
        value.upgradeAvailable === true &&
        !!value.agentVersion?.trim() &&
        !!value.availableAgentVersion?.trim() &&
        value.agentVersion !== value.availableAgentVersion,
      availableVersion: value.availableVersion ?? "",
      availableAgentVersion: value.availableAgentVersion ?? "",
      account: value.officialAccount?.state ?? "unknown",
      accountPlan: value.officialAccount?.state === "signed_in" ? (value.officialAccount.plan ?? "") : "",
      promptSuggestions: value.promptSuggestions === true,
    };
  }
  reconcile(value: AgentManagement, online: boolean, ready: boolean, sources: ManagedAgentState["sourceSummary"]): void {
    if (this.lifetime.signal.aborted) return;
    const wasObservable =
      this.directoryReady &&
      this.online &&
      isInstalled(this.store.management.state);
    const accountChanged =
      this.store.management.account !== (value.officialAccount?.state ?? "unknown");
    this.labelValue = agentDisplayName(this.ref.agentKey, value.displayName);
    this.online = online;
    this.directoryReady = ready;
    const sourcesChanged = !equalJsonValue(this.store.sourceSummary, sources);
    const becameAvailable = this.store.availability.status !== "available" && value.availability.status === "available";
    if (sourcesChanged) {
      this.store.sourceSummary = sources;
    }
    const nextManagement = this.project(value);
    if (!nextManagement.upgradeAvailable && this.store.agentBusy?.change === "upgrade") {
      this.dismissAgentBusy();
    }
    if (!equalJsonValue(this.store.management, nextManagement)) {
      this.store.management = nextManagement;
    }
    if (!equalJsonValue(this.store.availability, value.availability)) {
      this.store.availability = value.availability;
    }
    this.account.reconcile(value);
    // Bindings may be reported after the account. Invalidate stale details
    // when the directory publishes either fact, including an available Agent.
    if (isInstalled(value.installationState)) {
      if (accountChanged || sourcesChanged || becameAvailable) {
        void this.sources.refreshAfterDirectoryChange(accountChanged).then(() => this.sources.directoryObserved());
      } else {
        this.sources.directoryObserved();
      }
    }
    // Losing computer presence does not close the panel or end its accepted
    // login. Recovering a login still requires the computer to run.
    if (!isInstalled(value.installationState))
      this.account.suspend();
    else if (!wasObservable && this.observers > 0)
      void this.account.refresh();
  }
  directoryPending(): void {
    this.directoryReady = false;
  }
  observe(): () => void {
    if (this.lifetime.signal.aborted) return () => {};
    this.observers += 1;
    if (this.observers === 1) void this.account.refresh();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.observers -= 1;
      if (this.observers === 0) this.account.suspend();
    };
  }
  watch(): () => void {
    if (this.lifetime.signal.aborted) return () => {};
    this.watchers += 1;
    if (this.watchers === 1) void this.recover();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.watchers -= 1;
      if (this.watchers === 0 && !this.followsOwnAction()) this.stopFollow();
    };
  }
  /** Recovers an in-progress action once; a stopped computer has none. */
  private async recover(): Promise<void> {
    if (actionPending(this.store.action)) {
      this.follow();
      return;
    }
    await this.management.readActions(this.ref.computerId).catch(() => {});
  }
  /** A computer action read recovers every Agent owner, including hidden rows. */
  recoverAction(action: InstallationAction): void {
    if (this.lifetime.signal.aborted) return;
    if (!actionPending(this.store.action) || this.store.action.id === action.id)
      this.acceptAction(action);
  }
  computerStopped(): void {
    if (this.store.action?.state === "pending") {
      this.store.action = null;
      this.stopFollow();
    }
  }
  private begin(kind: OperationKind): boolean {
    if (
      this.lifetime.signal.aborted ||
      this.store.operation.phase !== "idle" ||
      actionPending(this.store.action) ||
      ((kind === "install" || kind === "uninstall") && this.sources?.store.busy)
    )
      return false;
    this.store.operation = transition(this.store.operation, {
      type: "submit",
      kind,
    });
    for (const listener of this.operationObservers) listener();
    return true;
  }
  private event(
    type: "accepted" | "settled" | "resubmit",
    kind: OperationKind,
  ): void {
    this.store.operation = transition(this.store.operation, { type, kind });
    for (const listener of this.operationObservers) listener();
  }
  private pendingUninstallClearRouterProfile = false;
  install(): Promise<void> {
    return this.mutate("install", "install");
  }
  uninstall(options?: { readonly clearRouterProfile?: boolean }): Promise<void> {
    this.pendingUninstallClearRouterProfile = Boolean(options?.clearRouterProfile);
    return this.mutate("uninstall", "uninstall", false, this.pendingUninstallClearRouterProfile);
  }
  /**
   * Forced update to the releases dokod's public channels name; the computer
   * stops the Agent's tasks first.
   */
  upgrade(): Promise<void> {
    if (!this.store.management.upgradeAvailable) return Promise.resolve();
    return this.mutate("upgrade", "upgrade");
  }
  retry(): Promise<void> {
    const { management, error } = this.store;
    // A refused install leaves nothing on the computer, only its error here.
    const refused = management.state === "not_installed" && error !== "";
    if (management.state !== "failed" && !refused) return Promise.resolve();
    return this.install();
  }
  /** Repeats the change refused with AGENT_BUSY; the Server stops the Agent's tasks first. */
  interrupt(): Promise<void> {
    const prompt = this.store.agentBusy;
    if (!prompt) return Promise.resolve();
    if (prompt.change === "upgrade") return this.upgrade();
    return this.mutate(
      prompt.change === "uninstall" ? "uninstall" : "install",
      prompt.change,
      true,
      prompt.change === "uninstall" ? this.pendingUninstallClearRouterProfile : false,
    );
  }
  dismissAgentBusy(): void {
    this.pendingUninstallClearRouterProfile = false;
    this.store.agentBusy = null;
  }
  /**
   * The Server wakes the computer when needed and forwards the change; nothing
   * is saved for later, so a failed change is retried by the user. While the
   * Agent has tasks in progress the Server refuses it and the user decides
   * whether to interrupt them.
   */
  private async mutate(
    request: "install" | "uninstall" | "upgrade",
    change: AgentChange,
    interrupt = false,
    clearRouterProfile = false,
  ): Promise<void> {
    const kind = request === "uninstall" ? "uninstall" : "install";
    if (!this.begin(kind)) return;
    this.store.error = "";
    this.store.agentBusy = null;
    let acceptedAction: InstallationAction | null = null;
    try {
      const result =
        request === "upgrade"
          ? await this.port.upgrade(this.ref.computerId, this.ref.agentKey, this.lifetime.signal)
          : request === "uninstall"
            ? await this.port.uninstall(
                this.ref.computerId,
                this.ref.agentKey,
                this.lifetime.signal,
                clearRouterProfile ? { interrupt, clearRouterProfile: true } : { interrupt },
              )
            : await this.requestInstall(interrupt);
      if (!result) return;
      if (request === "uninstall") {
        this.pendingUninstallClearRouterProfile = false;
      }
      if (this.lifetime.signal.aborted) return;
      const action = result.action;
      if (action) {
        acceptedAction = action;
        this.ownedActionId = action.id;
        this.store.action = action;
        if (action.state === "failed")
          this.store.error = actionErrorMessage(action.errorCode);
      }
    } catch (error) {
      if (this.lifetime.signal.aborted) return;
      const refusal = agentChangeRefusal(error);
      if (refusal?.code === "AGENT_BUSY")
        this.store.agentBusy = { change };
      else {
        this.store.error = errorMessage(error);
      }
    } finally {
      if (!this.lifetime.signal.aborted) {
        // Retain admission through the final fixed-state read, even without an action.
        this.event("accepted", kind);
        await this.management.refreshComputer(this.ref.computerId).catch(() => {});
        if (this.lifetime.signal.aborted) return;
        if (
          acceptedAction &&
          this.store.action?.id === acceptedAction.id &&
          actionPending(this.store.action)
        ) {
          this.follow();
        }
        this.event("settled", kind);
      }
    }
  }
  /**
   * Requests the install, repeating it a few times while a running computer
   * cannot be reached. The computer joins a repeat to the installation it
   * already has, and the state is read again first: an Agent found installed
   * needs none (null), and a computer that stopped is not woken again.
   */
  private async requestInstall(
    interrupt: boolean,
  ): Promise<Awaited<ReturnType<AgentManagementPort["install"]>> | null> {
    const { computerId, agentKey } = this.ref;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.port.install(computerId, agentKey, this.lifetime.signal, { interrupt });
      } catch (error) {
        const delay = installRetryDelaysMs[attempt];
        if (!(error instanceof ComputerUnavailable) || delay === undefined) throw error;
        if (!(await this.sleep(delay))) return null;
        await this.management.refreshComputer(computerId).catch(() => {});
        if (this.lifetime.signal.aborted) return null;
        if (isInstalled(this.store.management.state)) return null;
        if (!this.management.computerRunning(computerId)) throw error;
      }
    }
  }
  private acceptAction(action: InstallationAction): void {
    this.store.action = action;
    if (action.state === "failed")
      this.store.error = actionErrorMessage(action.errorCode);
    if (actionPending(action)) this.follow();
  }
  /**
   * Follows a pending action until it ends, bounded by its deadline: one this
   * page started is followed wherever it was started (a layout may show no
   * row for an Agent being installed); one recovered from the computer only
   * while its row is shown.
   */
  private follow(): void {
    if (
      this.timer !== null ||
      this.following ||
      (this.watchers === 0 && !this.followsOwnAction()) ||
      this.lifetime.signal.aborted
    )
      return;
    const action = this.store.action;
    if (!action || action.state !== "pending") return;
    const remaining = Date.parse(action.expiresAt) - Date.now();
    this.timer = setTimeout(
      () => {
        this.timer = null;
        this.following = this.step().finally(() => {
          this.following = null;
          this.follow();
        });
      },
      Math.max(0, Math.min(actionPollMs, Number.isFinite(remaining) ? remaining : 0)),
    );
  }
  private async step(): Promise<void> {
    const current = this.store.action;
    if (!current || current.state !== "pending") return;
    if (!actionPending(current)) {
      // The computer did not end it in time; it ends here.
      await this.ended(expireAction(current));
      return;
    }
    let actions: InstallationAction[];
    try {
      actions = await this.management.readActions(this.ref.computerId, {
        requireDirectoryRunning: false,
      });
    } catch (error) {
      // A computer that is starting or recomposing does not answer yet: keep
      // following until the deadline. Only a computer the refreshed directory
      // shows stopped has no action left. Other failures keep it until then.
      if (!(error instanceof ComputerUnavailable)) return;
      await this.management.refreshComputer(this.ref.computerId).catch(() => {});
      if (
        this.store.action?.id === current.id &&
        !this.management.computerRunning(this.ref.computerId)
      ) {
        this.store.action = null;
      }
      return;
    }
    if (this.lifetime.signal.aborted || this.store.action?.id !== current.id)
      return;
    const next =
      actions.find((action) => action.id === current.id) ??
      actions.find(
        (action) =>
          action.agentKey === this.ref.agentKey && actionPending(action),
      );
    if (!next) {
      // The computer restarted and forgot it: the fixed state tells the result.
      await this.ended(null);
      return;
    }
    if (next.state === "pending") {
      this.store.action = next;
      return;
    }
    await this.ended(next);
  }
  private sleep(ms: number): Promise<boolean> {
    if (this.lifetime.signal.aborted) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const done = (ok: boolean) => {
        clearTimeout(timer);
        this.lifetime.signal.removeEventListener("abort", onAbort);
        resolve(ok);
      };
      const onAbort = () => done(false);
      const timer = setTimeout(() => done(true), ms);
      this.lifetime.signal.addEventListener("abort", onAbort, { once: true });
    });
  }
  private async ended(action: InstallationAction | null): Promise<void> {
    const previousId = this.store.action?.id;
    const operation = this.store.operation;
    let error =
      action?.state === "failed" ? actionErrorMessage(action.errorCode) : "";
    const stateSettled = () => {
      if (action?.state !== "succeeded") return true;
      return action.kind === "uninstall"
        ? !isInstalled(this.store.management.state)
        : isInstalled(this.store.management.state);
    };
    const retryDelaysMs = [600, 1000, 1500, 2000];
    for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
      if (attempt > 0) {
        const waited = await this.sleep(retryDelaysMs[attempt - 1]!);
        if (
          !waited ||
          this.store.action?.id !== previousId ||
          this.store.operation !== operation
        )
          return;
      }
      error =
        action?.state === "failed" ? actionErrorMessage(action.errorCode) : "";
      await this.management.refreshComputer(this.ref.computerId).catch((failure) => {
        error = errorMessage(failure);
      });
      if (
        this.lifetime.signal.aborted ||
        this.store.action?.id !== previousId ||
        this.store.operation !== operation
      )
        return;
      if (error || stateSettled()) break;
    }
    this.store.action = action;
    this.store.error = error;
  }
  private followsOwnAction(): boolean {
    return !!this.ownedActionId && this.store.action?.id === this.ownedActionId;
  }
  private stopFollow(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
  dispose(): void {
    this.lifetime.abort();
    this.stopFollow();
    this.account.dispose();
    this.sources.dispose();
    this.operationObservers.clear();
  }
}
