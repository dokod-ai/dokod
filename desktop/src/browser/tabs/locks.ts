/**
 * Per-Tab exclusive control registry for dokod's local browser. Main-process
 * memory is the sole authority.
 *
 * Invariants:
 *   - At most ONE actor (`none`, `agent(controllerId)`, or `human`) controls a
 *     given tab at any instant.
 *   - Multiple distinct agents may concurrently operate different tabs.
 *   - Every ownership transition monotonically increments `epoch` so delayed
 *     commands from a prior owner can never execute after human takeover.
 *   - Human takeover is explicit (button-driven) and takes effect immediately.
 */

export const DEFAULT_HUMAN_RECENT_INPUT_MS = 3_000;

export type TabCreator = "user" | "agent";
export type HumanControlReason = "user_takeover" | "agent_handoff" | "page_crashed";
export type ExecutionStage = "queued" | "in_flight";

/** Why the user has a tab whose page crashed. The Agent reads it; for the user, the workbench translates `pageCrashed`. */
const PAGE_CRASHED = "The page crashed. Reload it, then tell the Agent in the chat to continue.";

export type TabOwner =
  | { readonly kind: "none" }
  | {
      readonly kind: "agent";
      readonly controllerId: string;
      readonly threadId: string;
      readonly label: string;
    }
  | {
      readonly kind: "human";
      readonly reason: HumanControlReason;
      readonly pausedControllerId?: string;
      readonly pausedThreadId?: string;
      readonly pausedLabel?: string;
      readonly handoffReason?: string;
      readonly enteredAt: number;
      lastHumanInputAt: number;
    };

export interface TabControlState {
  readonly tabId: string;
  readonly partition: string;
  readonly createdBy: TabCreator;
  owner: TabOwner;
  epoch: number;
  unsettled: boolean;
  url: string;
  title: string;
}

export interface AgentClaimIdentity {
  readonly controllerId: string;
  readonly threadId: string;
  readonly label: string;
}

export interface BrowserControlError {
  readonly code:
    | "BROWSER_USER_CONTROL"
    | "TAB_BUSY"
    | "TAB_NOT_CLAIMED"
    | "TAB_NOT_FOUND"
    | "TAB_CLOSED"
    | "INVALID_ARGUMENT"
    | "TARGET_NOT_FOUND"
    | "EVAL_ERROR"
    | "EVAL_OUTPUT_TOO_LARGE"
    | "TIMEOUT"
    | "NAVIGATION_FAILED"
    | "UNSUPPORTED";
  readonly message: string;
  readonly details: {
    readonly tab_id: string;
    readonly controller_id?: string;
    readonly interrupted_action?: string;
    readonly execution_stage?: ExecutionStage;
    readonly uncertain?: boolean;
    readonly reason?: string;
    readonly page_url?: string;
    readonly page_title?: string;
    readonly epoch?: number;
    readonly held_by?: string;
  };
}

export interface HandbackEvent {
  readonly tabId: string;
  readonly controllerId: string;
  readonly threadId: string;
  readonly epoch: number;
  readonly pageUrl: string;
  readonly pageTitle: string;
}

export interface TabLockRegistryOptions {
  readonly now?: () => number;
  readonly humanRecentInputMs?: number;
}

export type LockResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: BrowserControlError };

const USER_CONTROL_MESSAGE =
  "The user took over this tab in dokod.app. Stop and wait for them: do not retry or open another tab.";

export class TabLockRegistry {
  private readonly tabs = new Map<string, TabControlState>();
  private readonly now: () => number;
  private readonly humanRecentInputMs: number;

  constructor(options: TabLockRegistryOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.humanRecentInputMs = options.humanRecentInputMs ?? DEFAULT_HUMAN_RECENT_INPUT_MS;
  }

  registerTab(input: {
    readonly tabId: string;
    readonly partition: string;
    readonly createdBy: TabCreator;
    readonly agent?: AgentClaimIdentity;
    /** The user has this tab as they have the one it came from, whose Agent can get both back. */
    readonly likeTab?: string;
    readonly url?: string;
    readonly title?: string;
  }): TabControlState {
    const source = input.likeTab ? this.tabs.get(input.likeTab)?.owner : undefined;
    const now = this.now();
    const state: TabControlState = {
      tabId: input.tabId,
      partition: input.partition,
      createdBy: input.createdBy,
      owner: input.agent
        ? {
            kind: "agent",
            controllerId: input.agent.controllerId,
            threadId: input.agent.threadId,
            label: input.agent.label,
          }
        : source?.kind === "human"
          ? {
              kind: "human",
              reason: "user_takeover",
              ...(source.pausedControllerId ? { pausedControllerId: source.pausedControllerId } : {}),
              ...(source.pausedThreadId ? { pausedThreadId: source.pausedThreadId } : {}),
              ...(source.pausedLabel ? { pausedLabel: source.pausedLabel } : {}),
              enteredAt: now,
              lastHumanInputAt: now,
            }
          : { kind: "none" },
      epoch: 1,
      unsettled: false,
      url: input.url ?? "",
      title: input.title ?? "",
    };
    this.tabs.set(input.tabId, state);
    return state;
  }

  get(tabId: string): TabControlState | null {
    return this.tabs.get(tabId) ?? null;
  }

  list(): readonly TabControlState[] {
    return [...this.tabs.values()];
  }

  updatePageMeta(tabId: string, meta: { readonly url?: string; readonly title?: string }): void {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    if (meta.url !== undefined) tab.url = meta.url;
    if (meta.title !== undefined) tab.title = meta.title;
  }

  agentTabCount(): number {
    let count = 0;
    for (const tab of this.tabs.values()) {
      if (tab.owner.kind === "agent") count += 1;
    }
    return count;
  }

  tabsOwnedBy(controllerId: string): TabControlState[] {
    const result: TabControlState[] = [];
    for (const tab of this.tabs.values()) {
      if (tab.owner.kind === "agent" && tab.owner.controllerId === controllerId) {
        result.push(tab);
      }
    }
    return result;
  }

  /**
   * Atomic claim of a tab whose page answers: an unclaimed one, or one that went from this
   * agent to the user, once the user has stopped using it.
   * Never takes a tab from another agent. Whether the user asked to continue is
   * for the agent to judge; the error messages tell it to wait for that.
   */
  claimForAgent(
    tabId: string,
    identity: AgentClaimIdentity,
    page: { readonly answers?: boolean; readonly crashed?: boolean } = {},
  ): LockResult<TabControlState> {
    const tab = this.tabs.get(tabId);
    if (!tab) return { ok: false, error: this.notFoundError(tabId, identity.controllerId) };
    if (tab.owner.kind === "agent") {
      if (tab.owner.controllerId === identity.controllerId) {
        return { ok: true, value: tab };
      }
      return { ok: false, error: this.busyError(tab, identity.controllerId) };
    }
    if (tab.owner.kind === "human" && tab.owner.pausedControllerId && tab.owner.pausedControllerId !== identity.controllerId) {
      return { ok: false, error: this.busyError(tab, identity.controllerId) };
    }
    const refuse = (reason: string) => ({
      ok: false as const,
      error: this.buildUserControlError(tab, { controllerId: identity.controllerId, reason }),
    });
    if (page.crashed) return refuse("page_crashed");
    if (tab.owner.kind === "human") {
      if (this.now() - tab.owner.lastHumanInputAt < this.humanRecentInputMs) return refuse("human_recently_active");
    }
    if (page.answers === false) return refuse("page_not_responding");
    if (tab.owner.kind === "human") tab.unsettled = false;
    tab.owner = {
      kind: "agent",
      controllerId: identity.controllerId,
      threadId: identity.threadId,
      label: identity.label,
    };
    tab.epoch += 1;
    return { ok: true, value: tab };
  }

  /**
   * Authorizes an agent action on `tabId`.
   * Checks ownership (requiring an explicit `claim` for default tabs) and
   * optional `expectedEpoch` to reject delayed calls.
   */
  authorizeAgentCommand(
    tabId: string,
    controllerId: string,
    options: { readonly expectedEpoch?: number; readonly action?: string } = {},
  ): LockResult<{ readonly epoch: number }> {
    const tab = this.tabs.get(tabId);
    if (!tab) return { ok: false, error: this.notFoundError(tabId, controllerId) };
    if (tab.owner.kind === "human") {
      return {
        ok: false,
        error: this.buildUserControlError(tab, {
          controllerId,
          action: options.action,
          executionStage: "queued",
          uncertain: false,
        }),
      };
    }
    if (tab.owner.kind === "none") {
      return {
        ok: false,
        error: this.notClaimedError(tab, controllerId, options.action),
      };
    }
    if (tab.owner.controllerId !== controllerId) {
      return { ok: false, error: this.busyError(tab, controllerId, options.action) };
    }
    if (options.expectedEpoch !== undefined && tab.epoch !== options.expectedEpoch) {
      return {
        ok: false,
        error: this.buildUserControlError(tab, {
          controllerId,
          action: options.action,
          executionStage: "queued",
          uncertain: false,
        }),
      };
    }
    return { ok: true, value: { epoch: tab.epoch } };
  }

  /**
   * Explicit human takeover (button-driven). Takes effect immediately with
   * monotonic `epoch++`. Marks `unsettled` when an in-flight write is interrupted.
   */
  humanTakeover(
    tabId: string,
    options: { readonly interruptedWriteInFlight?: boolean } = {},
  ): { readonly tab: TabControlState; readonly previousControllerId?: string } | null {
    const tab = this.tabs.get(tabId);
    if (!tab) return null;
    const now = this.now();
    let pausedControllerId: string | undefined;
    let pausedThreadId: string | undefined;
    let pausedLabel: string | undefined;
    if (tab.owner.kind === "agent") {
      pausedControllerId = tab.owner.controllerId;
      pausedThreadId = tab.owner.threadId;
      pausedLabel = tab.owner.label;
    } else if (tab.owner.kind === "human") {
      pausedControllerId = tab.owner.pausedControllerId;
      pausedThreadId = tab.owner.pausedThreadId;
      pausedLabel = tab.owner.pausedLabel;
    }
    tab.owner = {
      kind: "human",
      reason: "user_takeover",
      ...(pausedControllerId ? { pausedControllerId } : {}),
      ...(pausedThreadId ? { pausedThreadId } : {}),
      ...(pausedLabel ? { pausedLabel } : {}),
      enteredAt: now,
      lastHumanInputAt: now,
    };
    tab.epoch += 1;
    if (options.interruptedWriteInFlight) tab.unsettled = true;
    return { tab, ...(pausedControllerId ? { previousControllerId: pausedControllerId } : {}) };
  }

  /**
   * Agent voluntarily hands off the tab to the human (e.g. login / 2FA / Touch ID).
   * Returns `waiting_for_human` payload for the conversation stream.
   */
  agentHandoff(
    tabId: string,
    controllerId: string,
    handoffReason: string,
  ): LockResult<{
    readonly status: "waiting_for_human";
    readonly tab_id: string;
    readonly reason: string;
    readonly epoch: number;
  }> {
    const auth = this.authorizeAgentCommand(tabId, controllerId, { action: "handoff" });
    if (!auth.ok) return auth;
    const tab = this.tabs.get(tabId)!;
    if (!this.giveToUser(tab, "agent_handoff", handoffReason)) {
      return { ok: false, error: this.busyError(tab, controllerId, "handoff") };
    }
    return {
      ok: true,
      value: {
        status: "waiting_for_human",
        tab_id: tab.tabId,
        reason: handoffReason,
        epoch: tab.epoch,
      },
    };
  }

  /** The page of a tab crashed. An Agent stops there, because the user has to reload the page. */
  pageCrashed(tabId: string): boolean {
    const tab = this.tabs.get(tabId);
    return tab !== undefined && this.giveToUser(tab, "page_crashed", PAGE_CRASHED);
  }

  private giveToUser(tab: TabControlState, reason: "agent_handoff" | "page_crashed", handoffReason: string): boolean {
    const { owner } = tab;
    if (owner.kind !== "agent") return false;
    const now = this.now();
    tab.owner = {
      kind: "human",
      reason,
      pausedControllerId: owner.controllerId,
      pausedThreadId: owner.threadId,
      pausedLabel: owner.label,
      handoffReason,
      enteredAt: now,
      lastHumanInputAt: now,
    };
    tab.epoch += 1;
    return true;
  }

  /**
   * Explicit human handback ("交还给 Agent"). Clears `unsettled`, advances
   * `epoch`, restores the paused controller's ownership, and returns the handback
   * notification payload.
   */
  humanHandback(tabId: string): HandbackEvent | null {
    const tab = this.tabs.get(tabId);
    if (!tab || tab.owner.kind !== "human") return null;
    const { pausedControllerId, pausedThreadId, pausedLabel } = tab.owner;
    tab.unsettled = false;
    tab.epoch += 1;
    if (!pausedControllerId || !pausedThreadId) {
      tab.owner = { kind: "none" };
      return null;
    }
    tab.owner = {
      kind: "agent",
      controllerId: pausedControllerId,
      threadId: pausedThreadId,
      label: pausedLabel ?? `Agent (${pausedControllerId})`,
    };
    return {
      tabId: tab.tabId,
      controllerId: pausedControllerId,
      threadId: pausedThreadId,
      epoch: tab.epoch,
      pageUrl: tab.url,
      pageTitle: tab.title,
    };
  }

  /** User explicitly ends agent association and keeps the tab for themselves. */
  humanEndAgentControl(tabId: string): TabControlState | null {
    const tab = this.tabs.get(tabId);
    if (!tab) return null;
    tab.owner = { kind: "none" };
    tab.unsettled = false;
    tab.epoch += 1;
    return tab;
  }

  recordHumanInput(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    if (tab.owner.kind === "human") {
      tab.owner.lastHumanInputAt = this.now();
      tab.unsettled = false;
    }
  }

  releaseTab(tabId: string, controllerId: string): boolean {
    const tab = this.tabs.get(tabId);
    if (!tab || tab.owner.kind !== "agent" || tab.owner.controllerId !== controllerId) {
      return false;
    }
    tab.owner = { kind: "none" };
    tab.epoch += 1;
    return true;
  }

  /** Releases all active agent locks held by `controllerId` (leaves human-owned tabs paused). */
  releaseController(controllerId: string): string[] {
    const released: string[] = [];
    for (const tab of this.tabs.values()) {
      if (tab.owner.kind === "agent" && tab.owner.controllerId === controllerId) {
        tab.owner = { kind: "none" };
        tab.epoch += 1;
        released.push(tab.tabId);
      }
    }
    return released;
  }

  /** The tab that this controller last lost to the user. */
  takenFrom(controllerId: string): TabControlState | undefined {
    let last: TabControlState | undefined;
    let lastAt = -1;
    for (const tab of this.tabs.values()) {
      if (tab.owner.kind !== "human" || tab.owner.pausedControllerId !== controllerId || tab.owner.enteredAt < lastAt) continue;
      last = tab;
      lastAt = tab.owner.enteredAt;
    }
    return last;
  }

  onTabClosed(tabId: string): TabControlState | null {
    const existing = this.tabs.get(tabId) ?? null;
    if (existing) {
      existing.epoch += 1;
      this.tabs.delete(tabId);
    }
    return existing;
  }

  buildInterruptedError(
    tabId: string,
    input: {
      readonly controllerId: string;
      readonly action: string;
      readonly executionStage: ExecutionStage;
      readonly uncertain: boolean;
      readonly reason?: string;
    },
  ): BrowserControlError {
    const tab = this.tabs.get(tabId);
    if (!tab) {
      return {
        code: "TAB_CLOSED",
        message: "This tab is closed. Do not work in it any more.",
        details: {
          tab_id: tabId,
          controller_id: input.controllerId,
          interrupted_action: input.action,
          execution_stage: input.executionStage,
          uncertain: input.uncertain,
        },
      };
    }
    return this.buildUserControlError(tab, input);
  }

  /** Tells the agent how it gets the tab back. */
  private userControlMessage(
    { tabId, owner }: TabControlState,
    { controllerId, reason }: { readonly controllerId: string; readonly reason?: string },
  ): string {
    const claim = `\`dokod-browser tab claim ${tabId}\``;
    const resume = `run ${claim}, then read the page with \`dokod-browser script run --tab ${tabId}\`.`;
    const crashed = `The page crashed, and what was running may have taken effect. Stop: do not retry or open another tab. Ask the user to reload this tab in the browser panel, then tell you in the conversation to continue. When they do, ${resume}`;
    if (reason === "page_crashed") return crashed;
    if (owner.kind === "none" && reason === "page_not_responding") {
      return `The page does not respond. A dialog may be open in it. Ask the user to close the dialog or reload this tab in the browser panel, then tell you in the conversation to continue. When they do, run ${claim}.`;
    }
    if (owner.kind === "none") {
      return `This session no longer has the tab: the session released it, or the user took it back. Stop: do not retry or open another tab. Only when the user explicitly asks you to continue, run ${claim}.`;
    }
    if (owner.kind === "agent" || (owner.pausedControllerId && owner.pausedControllerId !== controllerId)) return USER_CONTROL_MESSAGE;
    if (reason === "human_recently_active") {
      return `The user was working in this tab a few seconds ago. If they explicitly asked you to continue, wait a few seconds, then run ${claim}. Otherwise stop and wait for them.`;
    }
    if (reason === "page_not_responding") {
      return `The page does not respond. Ask the user to reload this tab in the browser panel, then tell you in the conversation to continue. When they do, run ${claim}.`;
    }
    if (owner.reason === "page_crashed") return crashed;
    if (owner.reason === "user_takeover") {
      return `${USER_CONTROL_MESSAGE} Do not take it back on your own. Only when the user explicitly asks you to continue, ${resume}`;
    }
    return `You handed this tab to the user. Stop and wait for them. When they say it is done, ${resume}`;
  }

  private buildUserControlError(
    tab: TabControlState,
    input: {
      readonly controllerId: string;
      readonly action?: string;
      readonly executionStage?: ExecutionStage;
      readonly uncertain?: boolean;
      readonly reason?: string;
    },
  ): BrowserControlError {
    const { owner } = tab;
    // The names that the cloud Browser gives, too.
    const lost = owner.kind !== "human" ? "released" : owner.reason === "user_takeover" ? "human_takeover" : owner.reason;
    return {
      code: "BROWSER_USER_CONTROL",
      message: this.userControlMessage(tab, input),
      details: {
        tab_id: tab.tabId,
        controller_id: input.controllerId,
        ...(input.action ? { interrupted_action: input.action } : {}),
        ...(input.executionStage ? { execution_stage: input.executionStage } : {}),
        ...(input.uncertain !== undefined ? { uncertain: input.uncertain } : {}),
        reason: input.reason ?? lost,
        epoch: tab.epoch,
      },
    };
  }

  private busyError(
    tab: TabControlState,
    controllerId: string,
    action?: string,
  ): BrowserControlError {
    const heldBy = tab.owner.kind === "agent" ? tab.owner.label : "other";
    return {
      code: "TAB_BUSY",
      message: "Another Agent works in this tab. Open your own tab, or wait until that Agent releases this one. Do not take it.",
      details: {
        tab_id: tab.tabId,
        controller_id: controllerId,
        ...(action ? { interrupted_action: action } : {}),
        held_by: heldBy,
        epoch: tab.epoch,
      },
    };
  }

  private notClaimedError(
    tab: TabControlState,
    controllerId: string,
    action?: string,
  ): BrowserControlError {
    return {
      code: "TAB_NOT_CLAIMED",
      message: `This session has not claimed tab ${tab.tabId}, which is in the default state. Only when the user explicitly asks you to work in it, run \`dokod-browser tab claim ${tab.tabId}\` first. Otherwise open your own with \`dokod-browser tab new <url>\`.`,
      details: {
        tab_id: tab.tabId,
        controller_id: controllerId,
        ...(action ? { interrupted_action: action } : {}),
        page_url: tab.url,
        page_title: tab.title,
        epoch: tab.epoch,
      },
    };
  }

  private notFoundError(tabId: string, controllerId: string): BrowserControlError {
    return {
      code: "TAB_NOT_FOUND",
      message: "The local browser has no such tab. List the tabs, or open the page again.",
      details: { tab_id: tabId, controller_id: controllerId },
    };
  }
}
