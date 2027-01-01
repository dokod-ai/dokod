import { DokodServerError } from "@dokod/sdk";
import { proxy, subscribe } from "valtio/vanilla";
import { t } from "../../../i18n";
import {
  isLocalComputer,
  type ComputerRecord,
  type IComputerDirectory,
} from "../../computer-directory/contract";
import type {
  AgentFocusOptions,
  AgentManagementService as Contract,
  AgentManagementState,
  AgentRef,
  ManagedAgentState,
} from "../contract";
import { agentRefKey, isSelectable } from "../contract";
import {
  errorMessage,
  type AgentDirectory,
  type ModelSource,
  type ManagedAgentEntry,
} from "../domain/models";
import type { AgentManagementPort } from "../ports/agentManagementPort";
import type { LoginTerminalPort } from "../ports/loginTerminal";
import {
  actionPending,
  computerOnline,
  computerRunning,
  type InstallationAction,
} from "../domain/installation";
import { ManagedAgent } from "./managedAgent";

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

export class AgentManagementService implements Contract {
  readonly _serviceBrand = undefined;
  readonly store = proxy<AgentManagementState>({
    agentsByComputer: {},
    directory: { phase: "loading", refreshing: false, error: "", catalog: [], defaultAgentKey: "" },
    sources: [],
    focusedAgentKey: "",
    focusRevision: 0,
  });
  private pendingFocusIntent: { key: string; options: AgentFocusOptions } | null = null;
  private readonly lifetime = new AbortController();
  private readonly identityMap = new Map<string, ManagedAgent>();
  private readonly computerGenerations = new Map<string, number>();
  /** The last Agent entries read per computer; presence changes reapply them. */
  private readonly entries = new Map<string, readonly ManagedAgentEntry[]>();
  /** The computer status each reconcile last applied. */
  private readonly presence = new Map<string, string>();
  private readonly actionReads = new Map<string, Promise<InstallationAction[]>>();
  private refreshing: Promise<void> | null = null;
  private postDeleteRefresh: Promise<void> | null = null;
  private sourceCatalogRead: Promise<void> | null = null;
  private sourceCatalogLoaded = false;
  private readonly deletedSourceIds = new Set<string>();
  private generation = 0;
  private fullGeneration = 0;
  /** The read that last wrote the catalog and default Agent; an older reply leaves them. */
  private catalogGeneration = 0;
  private sourceGeneration = 0;
  private readonly releasePresence: () => void;
  constructor(
    private readonly computers: IComputerDirectory,
    private readonly port: AgentManagementPort,
    private readonly terminal: LoginTerminalPort,
  ) {
    this.releasePresence = subscribe(computers.store.directory, () => this.followPresence());
  }
  agent(ref: AgentRef): ManagedAgent {
    const agent = this.identityMap.get(agentRefKey(ref));
    if (!agent) throw new Error(t("computers.management.errors.agentNotInDirectory"));
    return agent;
  }
  agents(computerId: string): readonly ManagedAgent[] {
    return Object.keys(this.store.agentsByComputer[computerId] ?? {}).map(
      (agentKey) => this.identityMap.get(agentRefKey({ computerId, agentKey }))!,
    );
  }
  selectable(computerId: string): readonly ManagedAgent[] {
    return this.agents(computerId).filter((agent) => isSelectable(agent.store));
  }
  focus(ref?: AgentRef, options?: AgentFocusOptions): void {
    const key = ref ? agentRefKey(ref) : "";
    this.store.focusedAgentKey = key;
    if (key && options && (options.tab !== undefined || options.startOfficialLogin)) {
      this.pendingFocusIntent = { key, options: { ...options } };
      this.store.focusRevision = (this.store.focusRevision ?? 0) + 1;
    } else {
      this.pendingFocusIntent = null;
    }
  }
  consumeFocusIntent(ref: AgentRef): AgentFocusOptions | null {
    const key = agentRefKey(ref);
    if (!this.pendingFocusIntent || this.pendingFocusIntent.key !== key) return null;
    const intent = this.pendingFocusIntent.options;
    this.pendingFocusIntent = null;
    return intent;
  }
  start(): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    if (this.refreshing) return this.refreshing;
    if (this.store.directory.phase === "ready" && !this.store.directory.error) {
      return Promise.resolve();
    }
    return this.refresh();
  }
  refresh(options?: { silent?: boolean }): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    if (this.refreshing) return this.refreshing;
    const generation = ++this.generation;
    this.fullGeneration = generation;
    for (const id of Object.keys(this.store.agentsByComputer))
      this.computerGenerations.set(id, generation);
    const silent =
      options?.silent === true &&
      this.store.directory.phase === "ready" &&
      !this.store.directory.error;
    if (!silent) {
      this.store.directory.refreshing = true;
    }
    if (this.store.directory.phase !== "ready") {
      for (const agent of this.identityMap.values()) agent.directoryPending();
    }
    this.refreshing = (async () => {
      try {
        const [, agentDirectory] = await Promise.all([
          this.computers.load(),
          this.port.listAgents(this.lifetime.signal),
        ]);
        if (this.lifetime.signal.aborted || generation !== this.fullGeneration) return;
        const listed = this.computers.store.directory;
        if (!listed.synced && listed.error) throw new Error(listed.error);
        this.applyAgentDirectory(agentDirectory, generation);
        if (this.store.directory.phase !== "ready") {
          this.store.directory.phase = "ready";
        }
        if (this.store.directory.error !== "") {
          this.store.directory.error = "";
        }
      } catch (error) {
        if (this.lifetime.signal.aborted || generation !== this.fullGeneration) return;
        if (this.computers.store.directory.computers.length === 0) {
          this.store.directory.phase = "error";
        }
        this.store.directory.error = errorMessage(error);
      }
    })().finally(() => {
      this.refreshing = null;
      if (!this.lifetime.signal.aborted && this.store.directory.refreshing)
        this.store.directory.refreshing = false;
    });
    return this.refreshing;
  }
  async refreshComputers(): Promise<void> {
    if (this.lifetime.signal.aborted) return;
    const generation = ++this.generation;
    const [, agentDirectory] = await Promise.all([
      this.computers.refresh({ background: true }),
      this.port.listAgents(this.lifetime.signal),
    ]);
    if (this.lifetime.signal.aborted || generation < this.fullGeneration) return;
    this.applyAgentDirectory(agentDirectory, generation);
  }
  private applyAgentDirectory(
    { agents, catalog, defaultAgentKey }: AgentDirectory,
    generation: number,
  ): void {
    if (generation >= this.catalogGeneration) {
      this.catalogGeneration = generation;
      if (!equalJsonValue(this.store.directory.catalog, catalog)) {
        this.store.directory.catalog = [...catalog];
      }
      const nextDefaultAgentKey = defaultAgentKey ?? "";
      if (this.store.directory.defaultAgentKey !== nextDefaultAgentKey) {
        this.store.directory.defaultAgentKey = nextDefaultAgentKey;
      }
    }
    const entries = new Map<string, ManagedAgentEntry[]>();
    for (const agent of agents) {
      const group = entries.get(agent.computerId);
      if (group) group.push(agent);
      else entries.set(agent.computerId, [agent]);
    }
    for (const computer of this.computers.store.directory.computers)
      if ((this.computerGenerations.get(computer.computerId) ?? 0) <= generation) {
        this.computerGenerations.set(computer.computerId, generation);
        this.reconcile(computer, entries.get(computer.computerId) ?? []);
      }
  }
  async refreshComputer(
    id: string,
    signal: AbortSignal = this.lifetime.signal,
  ): Promise<void> {
    if (this.lifetime.signal.aborted || signal.aborted) return;
    const generation = ++this.generation;
    this.computerGenerations.set(id, generation);
    const [, { agents, catalog, defaultAgentKey }] = await Promise.all([
      this.computers.refreshComputer(id, signal),
      this.port.listAgents(signal, id),
    ]);
    if (
      !this.lifetime.signal.aborted &&
      !signal.aborted &&
      generation === this.computerGenerations.get(id) &&
      generation >= this.fullGeneration
    ) {
      if (generation >= this.catalogGeneration) {
        if (catalog.length > 0) this.catalogGeneration = generation;
        if (catalog.length > 0 && !equalJsonValue(this.store.directory.catalog, catalog)) {
          this.store.directory.catalog = [...catalog];
        }
        if (defaultAgentKey && this.store.directory.defaultAgentKey !== defaultAgentKey) {
          this.store.directory.defaultAgentKey = defaultAgentKey;
        }
      }
      // The directory keeps a newer list read's record over this read's own.
      const current = this.computers.find(id);
      if (current) this.reconcile(current, agents);
    }
  }
  /**
   * Reads a running computer's installation actions; concurrent readers of one
   * computer share a request. Passive reads never ask a computer that the directory
   * shows stopped; callers following an accepted action pass
   * `requireDirectoryRunning: false` so a stale local directory cannot cancel
   * tracking early.
   */
  readActions(
    computerId: string,
    { requireDirectoryRunning = true }: { requireDirectoryRunning?: boolean } = {},
  ): Promise<InstallationAction[]> {
    const read = this.port.installationActions;
    if (
      this.lifetime.signal.aborted ||
      !read ||
      (requireDirectoryRunning && !this.computerRunning(computerId))
    )
      return Promise.resolve([]);
    let running = this.actionReads.get(computerId);
    if (!running) {
      const owners = this.agents(computerId).map((agent) => ({
        agent,
        action: agent.store.action,
        operation: agent.store.operation,
      }));
      running = read
        .call(this.port, computerId, this.lifetime.signal)
        .then((actions) => {
          if (
            !this.lifetime.signal.aborted &&
            this.actionReads.get(computerId) === running
          )
            for (const { agent, action, operation } of owners) {
              // A read started before a new mutation cannot overwrite its action.
              if (
                agent.store.action !== action ||
                agent.store.operation !== operation
              )
                continue;
              const pending = actions.find(
                (value) =>
                  value.agentKey === agent.ref.agentKey && actionPending(value),
              );
              if (pending) agent.recoverAction(pending);
            }
          return actions;
        })
        .finally(() => {
          if (this.actionReads.get(computerId) === running)
            this.actionReads.delete(computerId);
        });
      this.actionReads.set(computerId, running);
    }
    return running;
  }
  /** True while the directory shows the computer running or starting. */
  computerRunning(computerId: string): boolean {
    const computer = this.computers.find(computerId);
    return !!computer && computerRunning(computer);
  }
  /**
   * Computer presence comes from the directory: a computer that left it takes
   * its Agents along, a status change reapplies the last Agent entries.
   */
  private followPresence(): void {
    if (this.lifetime.signal.aborted) return;
    const present = new Map(this.computers.store.directory.computers.map((computer) => [computer.computerId, computer]));
    for (const id of Object.keys(this.store.agentsByComputer)) {
      const computer = present.get(id);
      if (!computer) {
        if (this.computers.store.directory.synced) this.removeComputer(id);
      } else if (this.presence.get(id) !== computer.status) {
        this.reconcile(computer, this.entries.get(id) ?? []);
      }
    }
    if (this.store.directory.phase !== "ready") return;
    for (const [id, computer] of present)
      if (!this.store.agentsByComputer[id]) this.reconcile(computer, []);
  }
  private reconcile(computer: ComputerRecord, entries: readonly ManagedAgentEntry[]): void {
    this.entries.set(computer.computerId, entries);
    this.presence.set(computer.computerId, computer.status);
    const stopped =
      computer.status === "deleted" || computer.status === "offline" ||
      computer.status === "paused";
    if (stopped) this.actionReads.delete(computer.computerId);
    const keys = new Set(
      entries.map(({ management }) =>
        agentRefKey({ computerId: computer.computerId, agentKey: management.agentKey }),
      ),
    );
    for (const agentKey of Object.keys(this.store.agentsByComputer[computer.computerId] ?? {})) {
      const key = agentRefKey({ computerId: computer.computerId, agentKey });
      if (!keys.has(key)) {
        this.identityMap.get(key)?.dispose();
        this.identityMap.delete(key);
      }
    }
    const states: Record<string, ManagedAgentState> = {};
    for (const { management, modelSources } of entries) {
      const ref = { computerId: computer.computerId, agentKey: management.agentKey },
        key = agentRefKey(ref);
      let agent = this.identityMap.get(key);
      if (!agent) {
        agent = new ManagedAgent(
          ref,
          management,
          this,
          this.port,
          this.terminal,
          isLocalComputer(computer.kind),
        );
        this.identityMap.set(key, agent);
      }
      agent.reconcile(management, computerOnline(computer), true, modelSources ?? []);
      if (stopped) agent.computerStopped();
      states[management.agentKey] = agent.store;
    }
    const existingStates = this.store.agentsByComputer[computer.computerId];
    const nextAgentKeys = Object.keys(states);
    const sameAgentMap =
      Boolean(existingStates) &&
      Object.keys(existingStates).length === nextAgentKeys.length &&
      nextAgentKeys.every((agentKey) => existingStates[agentKey] === states[agentKey]);
    if (!sameAgentMap) {
      this.store.agentsByComputer[computer.computerId] = states;
    }

  }
  private removeComputer(id: string): void {
    this.entries.delete(id);
    this.presence.delete(id);
    for (const agentKey of Object.keys(this.store.agentsByComputer[id] ?? {})) {
      const key = agentRefKey({ computerId: id, agentKey });
      this.identityMap.get(key)?.dispose();
      this.identityMap.delete(key);
    }
    delete this.store.agentsByComputer[id];
  }
  refreshSourceCatalog(options?: { force?: boolean }): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    if (this.sourceCatalogRead) return this.sourceCatalogRead;
    if (options?.force === false && this.sourceCatalogLoaded) {
      return Promise.resolve();
    }
    const generation = this.sourceGeneration;
    const read = (async () => {
      const sources = await this.port.sources(this.lifetime.signal);
      if (this.lifetime.signal.aborted || generation !== this.sourceGeneration) return;
      this.store.sources = sources
        .filter((source) => !this.deletedSourceIds.has(source.modelSourceId))
        .map(source => {
          const known = this.store.sources.find(item => item.modelSourceId === source.modelSourceId);
          return known ? Object.assign(known, source) : source;
        });
      this.sourceCatalogLoaded = true;
    })().finally(() => {
      if (this.sourceCatalogRead === read) {
        this.sourceCatalogRead = null;
      }
    });
    this.sourceCatalogRead = read;
    return read;
  }
  isDeletedSource(id: string): boolean {
    return this.deletedSourceIds.has(id);
  }
  acceptSource(source: ModelSource, saved = false): void {
    if (saved) {
      this.deletedSourceIds.delete(source.modelSourceId);
      this.sourceGeneration += 1;
    } else if (this.deletedSourceIds.has(source.modelSourceId)) {
      return;
    }
    const index = this.store.sources.findIndex(
      (value) => value.modelSourceId === source.modelSourceId,
    );
    if (index < 0) this.store.sources.push(source);
    else Object.assign(this.store.sources[index]!, source);
  }
  removeSource(id: string): void {
    this.deletedSourceIds.add(id);
    this.sourceGeneration += 1;
    this.store.sources = this.store.sources.filter(
      (value) => value.modelSourceId !== id,
    );
    for (const agent of this.identityMap.values()) {
      agent.sources.evictSource(id);
    }
  }
  private schedulePostDeleteRefresh(): void {
    const currentRefresh = this.refreshing;
    const previousFollowUp = this.postDeleteRefresh;
    const followUp = (async () => {
      if (previousFollowUp) await previousFollowUp.catch(() => {});
      if (currentRefresh) await currentRefresh.catch(() => {});
      if (this.lifetime.signal.aborted) return;
      await this.refresh({ silent: true });
    })().finally(() => {
      if (this.postDeleteRefresh === followUp) {
        this.postDeleteRefresh = null;
      }
    });
    this.postDeleteRefresh = followUp;
  }
  async deleteSource(
    id: string,
  ): Promise<
    | { readonly ok: true }
    | { readonly ok: false; readonly error: string; readonly errorCode: string }
  > {
    if (this.lifetime.signal.aborted) {
      return { ok: false, error: t("common.requestErrors.defaultFallback"), errorCode: "" };
    }
    try {
      await this.port.deleteSource(id, this.lifetime.signal);
    } catch (error) {
      if (this.lifetime.signal.aborted) {
        return { ok: false, error: t("common.requestErrors.defaultFallback"), errorCode: "" };
      }
      return {
        ok: false,
        error: errorMessage(error),
        errorCode: error instanceof DokodServerError ? error.reason : "",
      };
    }
    if (this.lifetime.signal.aborted) return { ok: true };
    this.removeSource(id);
    this.schedulePostDeleteRefresh();
    return { ok: true };
  }
  dispose(): void {
    this.lifetime.abort();
    this.releasePresence();
    for (const agent of this.identityMap.values()) agent.dispose();
    this.identityMap.clear();
    this.store.agentsByComputer = {};
  }
}
