import { nextThreadRequestSequence } from "../../../shared/threadRequestSequence";
import { DokodClientError, DokodServerError } from "@dokod/sdk";
import type { ThreadService as AgentThreadService } from "../../agent/contract";
import { proxy } from "valtio/vanilla";
import { subscribeKey } from "valtio/vanilla/utils";
import type { ThreadSettingsOptimisticResult, ThreadSettingsService, ThreadSettingsSnapshot } from "../contract";
import { settingsFailureMessage, settingsThreadOf, type MoveExecutionRequest, type MoveExecutionResult, type ThreadSettingsValues, type ThreadSettingsFailure, type ThreadSettingsOperation, type SettingsThread, type SettingsSource, type SettingsModelGroup } from "../domain/thread-settings";
import { InvalidSettingsResponse, type ThreadSettingsChange, type ThreadSettingsPort } from "../ports/thread-settings";
import { t } from "../../../i18n";
import { carryReasoningEffort, rememberAgentModel } from "../../../shared/chat/defaultModelSelection";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

interface PendingOptimisticChange {
  readonly modelSourceId: string;
  readonly model: string;
  /** Undefined omits reasoningEffort so the server retains or resets against its catalog. */
  readonly reasoningEffort?: string;
}

function failureOf(error: unknown, operation: ThreadSettingsOperation): ThreadSettingsFailure {
  if (error instanceof DokodServerError) return { reason: error.reason, uncertain: error.uncertain, operation };
  if (error instanceof DokodClientError) {
    const message = error.kind === "REQUEST_TIMEOUT" ? t("common.threadSettings.errorTimeout")
      : error.kind === "NETWORK_UNCONFIRMED" ? t("common.threadSettings.errorNetwork")
      : t("common.threadSettings.errorRequestFailed");
    return { message, uncertain: error.uncertain, operation };
  }
  return { message: t("common.threadSettings.errorRequestFailed"), uncertain: !(error instanceof InvalidSettingsResponse), operation };
}

function draftOf(thread: SettingsThread): ThreadSettingsValues {
  return {
    modelSourceId: thread.modelSourceId,
    model: thread.model,
    reasoningEffort: thread.reasoningEffort,
  };
}

function differsFromThread(draft: ThreadSettingsValues, thread: SettingsThread): boolean {
  return draft.modelSourceId !== thread.modelSourceId
    || draft.model !== thread.model
    || (draft.reasoningEffort ?? "") !== thread.reasoningEffort;
}

function modelGroupsOf(
  thread: SettingsThread,
  sources: readonly (SettingsSource & { readonly models?: NonNullable<SettingsModelGroup["models"]> })[],
  previous: readonly SettingsModelGroup[] = [],
): SettingsModelGroup[] {
  return sources
    .filter(source => !source.agentKey || source.agentKey === thread.agentKey)
    .sort((left, right) => sourceDisplayRank(left.kind) - sourceDisplayRank(right.kind))
    .map(({ value, label, kind, models }) => {
      const old = previous.find(group => group.value === value);
      return { value, label, kind, models: models ?? old?.models ?? null, loading: false, error: old?.error ?? null };
    });
}

export class ThreadSettingsServiceImpl implements ThreadSettingsService {
  declare readonly _serviceBrand: undefined;
  private readonly state: Mutable<ThreadSettingsSnapshot>;
  readonly store: ThreadSettingsSnapshot;
  private readonly lifetime = new AbortController();
  private catalogRequest: AbortController | null = null;
  private readonly groupRequests = new Map<string, AbortController>();
  private loading: Promise<void> | null = null;
  private loaded = false;
  private optimisticRequest: Promise<void> | null = null;
  private execution = new AbortController();
  private executionCommitted = false;
  get executionSignal() { return this.execution.signal; }
  private executionRequest: Promise<MoveExecutionResult> | null = null;
  private optimisticGeneration = 0;
  private desiredOptimistic: PendingOptimisticChange | null = null;
  private optimisticWaiters: Array<{
    generation: number;
    resolve: (result: ThreadSettingsOptimisticResult) => void;
  }> = [];
  private confirmedSequence = 0;
  private readonly stopThreadObservation: (() => void) | undefined;

  constructor(
    private readonly threadId: string,
    private readonly api: ThreadSettingsPort,
    private readonly threadService?: Pick<AgentThreadService, "store" | "refresh">,
    private readonly onConfirmed?: (thread: SettingsThread) => void,
  ) {
    this.state = proxy({
      threadId,
      phase: "idle",
      thread: null,
      readOnly: false,
      draft: { modelSourceId: "", model: "", reasoningEffort: "" },
      modelGroups: [],
      modelSourcesLoading: false,
      modelsLoading: false,
      switchingExecution: false,
      catalogError: null,
      error: null,
    });
    this.store = this.state;
    this.syncReadOnly();
    if (threadService) {
      const syncThread = (read: AgentThreadService["store"]["threadConfirmation"]) => {
        if (!read || read.thread.id !== this.threadId) return;
        this.acceptThread(settingsThreadOf(read.thread), read.sequence);
        this.syncConfirmedDraft();
      };
      const stopRead = subscribeKey(threadService.store, "threadConfirmation", syncThread, true);
      const stopReadOnly = subscribeKey(threadService.store, "thread", () => this.syncReadOnly(), true);
      this.stopThreadObservation = () => { stopRead(); stopReadOnly(); };
      syncThread(threadService.store.threadConfirmation);
      const known = this.state.thread ?? settingsThreadOf(threadService.store.thread);
      if (known.id === threadId) {
        const groups = this.state.thread ? this.state.modelGroups : this.cachedModelGroups(known);
        if (groups.length) {
          this.state.thread = known;
          this.state.draft = draftOf(known);
          this.state.modelGroups = groups;
          this.state.phase = "ready";
          this.syncReadOnly();
        }
      }
    }
  }

  private cachedModelGroups(thread: SettingsThread): SettingsModelGroup[] {
    return modelGroupsOf(thread, this.api.peekModelCatalogs?.(thread) ?? []);
  }

  private acceptThread(thread: SettingsThread, sequence: number): SettingsThread {
    if (sequence > this.confirmedSequence) {
      const firstConfirmation = this.confirmedSequence === 0;
      this.confirmedSequence = sequence;
      const confirmed = this.state.thread;
      this.state.thread = thread;
      const agentChanged = !confirmed || confirmed.agentComputerId !== thread.agentComputerId || confirmed.agentKey !== thread.agentKey;
      if (firstConfirmation || agentChanged || differsFromThread(draftOf(thread), confirmed)) {
        rememberAgentModel({
          computerId: thread.agentComputerId,
          agentKey: thread.agentKey,
          modelSourceId: thread.modelSourceId,
          model: thread.model,
        });
      }
      this.syncReadOnly();
      if (agentChanged) {
        this.state.modelGroups = this.cachedModelGroups(thread);
        this.state.catalogError = null;
        if (this.loaded) void this.refreshCatalog();
        else this.cancelCatalogReads();
      }
      this.onConfirmed?.(thread);
    }
    return this.state.thread ?? thread;
  }

  private syncConfirmedDraft(): void {
    const thread = this.state.thread;
    if (!thread || this.state.phase !== "ready" || this.optimisticRequest) return;
    if (differsFromThread(this.state.draft, thread)) this.state.draft = draftOf(thread);
  }

  private async getThread(): Promise<SettingsThread> {
    const sequence = nextThreadRequestSequence();
    const thread = await this.api.getThread(this.threadId, this.lifetime.signal);
    this.lifetime.signal.throwIfAborted();
    return this.acceptThread(thread, sequence);
  }

  private async saveThread(values: ThreadSettingsChange): Promise<SettingsThread> {
    const sequence = nextThreadRequestSequence();
    const thread = await this.api.save(this.threadId, values, new AbortController().signal);
    this.lifetime.signal.throwIfAborted();
    return this.acceptThread(thread, sequence);
  }

  private readOnlyFailure(): ThreadSettingsFailure {
    const guest = this.threadService?.store.thread?.readOnlyReason === "guest_conversation";
    return { message: t(guest ? "agent.errors.threadGuestConversation" : "common.threadSettings.errorRouterArchived"), uncertain: false };
  }

  private syncReadOnly(): boolean {
    const thread = this.threadService?.store.thread;
    this.state.readOnly = this.state.thread?.readOnly === true
      || !!thread?.readOnlyReason
      || this.state.error?.reason === "ROUTER_ARCHIVED";
    return this.state.readOnly;
  }

  load(): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    if (this.loading) return this.loading;
    if (this.loaded) return Promise.resolve();
    this.loading = this.read().finally(() => { this.loading = null; });
    return this.loading;
  }

  private async read(): Promise<void> {
    if (this.state.phase !== "ready") this.state.phase = "loading";
    try {
      const known = this.threadService
        ? (this.state.thread ?? settingsThreadOf(this.threadService.store.thread))
        : null;
      if (known && known.id === this.threadId && known.agentComputerId && known.agentKey) {
        if (!this.state.thread) {
          this.state.thread = known;
          this.state.draft = draftOf(known);
        }
      } else {
        await this.getThread();
      }
      if (this.lifetime.signal.aborted) return;
      this.loaded = true;
      this.state.phase = "ready";
      this.state.error = null;
      this.syncConfirmedDraft();
      this.syncReadOnly();
      await this.refreshCatalog();
    } catch (error) {
      if (this.lifetime.signal.aborted) return;
      this.state.error = failureOf(error, "read");
      if (this.state.phase !== "ready") this.state.phase = "failed";
    }
  }

  async retryComposer(): Promise<void> {
    if (!this.loaded) await this.load();
    else await this.refreshCatalog(undefined, true);
  }

  async refreshCatalog(modelSourceId?: string, forceRefresh = false): Promise<void> {
    const thread = this.state.thread;
    if (!thread || this.lifetime.signal.aborted) return;
    if (modelSourceId !== undefined) {
      if (this.state.modelGroups.some(group => group.value === modelSourceId))
        await this.readModelGroup(thread, modelSourceId, undefined, forceRefresh);
      return;
    }
    this.cancelCatalogReads();
    const request = new AbortController();
    this.catalogRequest = request;
    this.state.modelSourcesLoading = !this.state.modelGroups.some(group => group.models !== null);
    this.updateCatalogLoading();
    try {
      let catalogError: ThreadSettingsFailure | null = null;
      try {
        const sources = thread.agentKey
          ? await this.api.listSources(thread, request.signal, forceRefresh)
          : [];
        if (request.signal.aborted || this.lifetime.signal.aborted) return;
        this.state.modelGroups = modelGroupsOf(thread, sources, this.state.modelGroups);
      } catch (error) {
        if (request.signal.aborted || this.lifetime.signal.aborted) return;
        catalogError = failureOf(error, "read");
      }
      // A saved source remains readable even after unbinding or a source-list failure.
      if (thread.modelSourceId && !this.state.modelGroups.some(group => group.value === thread.modelSourceId))
        this.state.modelGroups = [...this.state.modelGroups, { value: thread.modelSourceId, label: t("common.threadSettings.currentSource"), models: null, loading: false, error: null }];
      this.state.catalogError = catalogError;
      this.state.modelSourcesLoading = false;
      await Promise.all(this.state.modelGroups.map(group => this.readModelGroup(thread, group.value, request.signal, forceRefresh)));
    } finally {
      if (this.catalogRequest === request && !this.lifetime.signal.aborted) {
        this.state.modelSourcesLoading = false;
        this.updateCatalogLoading();
      }
    }
  }

  private cancelCatalogReads(): void {
    this.catalogRequest?.abort();
    this.catalogRequest = null;
    for (const request of this.groupRequests.values()) request.abort();
    this.groupRequests.clear();
  }

  private async readModelGroup(selected: SettingsThread, modelSourceId: string, parentSignal?: AbortSignal, forceRefresh = false): Promise<void> {
    this.groupRequests.get(modelSourceId)?.abort();
    const request = new AbortController();
    this.groupRequests.set(modelSourceId, request);
    const signal = AbortSignal.any([this.lifetime.signal, request.signal, ...(parentSignal ? [parentSignal] : [])]);
    const active = () => !signal.aborted && this.groupRequests.get(modelSourceId) === request;
    this.state.modelGroups = this.state.modelGroups.map(group => group.value === modelSourceId
      ? { ...group, loading: forceRefresh || group.models === null }
      : group);
    this.updateCatalogLoading();
    try {
      const models = await this.api.listModels(selected, modelSourceId, signal, forceRefresh);
      if (!active()) return;
      this.state.modelGroups = this.state.modelGroups.map(group => group.value === modelSourceId ? { ...group, models, error: null } : group);
    } catch (error) {
      if (active()) this.state.modelGroups = this.state.modelGroups.map(group => group.value === modelSourceId ? { ...group, error: { ...failureOf(error, "read"), sourceKind: group.kind } } : group);
    } finally {
      if (this.groupRequests.get(modelSourceId) === request) {
        this.groupRequests.delete(modelSourceId);
        if (!this.lifetime.signal.aborted) {
          this.state.modelGroups = this.state.modelGroups.map(group => group.value === modelSourceId ? { ...group, loading: false } : group);
          this.updateCatalogLoading();
        }
      }
    }
  }

  private updateCatalogLoading(): void {
    this.state.modelsLoading = this.state.modelSourcesLoading || this.state.modelGroups.some(group => group.loading);
  }

  moveExecution(target: MoveExecutionRequest): Promise<MoveExecutionResult> {
    return this.changeExecution(target.agentKey, target);
  }

  private changeExecution(agentKey: string, move?: MoveExecutionRequest): Promise<MoveExecutionResult> {
    if (this.executionRequest) {
      return Promise.resolve({ ok: false, failure: { reason: "ABORTED", uncertain: false } });
    }
    this.executionCommitted = false;
    this.executionRequest = this.writeExecution(agentKey, move).then(result => {
      if (!result.ok) {
        const previous = this.execution;
        this.execution = new AbortController();
        previous.abort(new Error(settingsFailureMessage(result.failure)));
      }
      return result;
    }).finally(() => {
      this.executionRequest = null;
      this.state.switchingExecution = false;
    });
    this.state.switchingExecution = true;
    return this.executionRequest;
  }

  private async writeExecution(agentKey: string, move?: MoveExecutionRequest): Promise<MoveExecutionResult> {
    while (this.optimisticRequest) await this.optimisticRequest;
    const signal = this.lifetime.signal;
    let current: SettingsThread;
    let target: Pick<SettingsThread, "agentComputerId" | "workspaceComputerId" | "agentKey">;
    try {
      signal.throwIfAborted();
      current = this.state.thread ?? await this.getThread();
      if (this.syncReadOnly()) return { ok: false, failure: this.readOnlyFailure() };
      target = { agentComputerId: move?.agentComputerId ?? current.agentComputerId, workspaceComputerId: move?.workspaceComputerId ?? current.workspaceComputerId, agentKey };
      if (executionMatches(current, target)) {
        this.executionCommitted = true;
        return { ok: true };
      }
      signal.throwIfAborted();
    } catch (error) {
      return { ok: false, failure: failureOf(error, "read") };
    }
    try {
      const sequence = nextThreadRequestSequence();
      const writeSignal = new AbortController().signal;
      // Server's ExecutionSolver resolves modelSourceId and model on the target
      // computer/Agent when omitted, and the handler carries supported reasoningEffort.
      const saved = move
        ? await this.api.moveExecution(this.threadId, move, writeSignal)
        : await this.api.save(this.threadId, { agentKey }, writeSignal);
      signal.throwIfAborted();
      this.executionCommitted = true;
      this.acceptThread(saved, sequence);
    } catch (error) {
      const failure = failureOf(error, "write");
      if (signal.aborted) return { ok: false, failure };
      const observed = failure.uncertain ? await this.getThread().catch(() => null) : null;
      this.executionCommitted = !!observed && executionMatches(observed, target);
      if (observed) this.syncConfirmedDraft();
      if (!this.executionCommitted) {
        const busy = !!move && !move.stopRunning &&
          (failure.reason === "ROUTER_BUSY" || failure.reason === "AGENT_BUSY");
        if (failure.reason === "ROUTER_ARCHIVED") {
          this.state.error = failure;
          this.syncReadOnly();
          void this.threadService?.refresh();
        }
        return { ok: false, busy, failure };
      }
    }
    this.state.error = null;
    this.syncConfirmedDraft();
    await this.threadService?.refresh();
    return { ok: true };
  }

  applyOptimistic(
    values: Partial<ThreadSettingsValues>,
  ): Promise<ThreadSettingsOptimisticResult> {
    const thread = this.state.thread;
    if (!thread || this.lifetime.signal.aborted) {
      return Promise.resolve({ ok: true });
    }
    if (this.executionRequest) {
      return Promise.resolve({ ok: false, failure: { reason: "ABORTED", uncertain: false } });
    }
    if (this.syncReadOnly()) {
      return Promise.resolve({
        ok: false,
        failure: this.readOnlyFailure(),
      });
    }
    const base = this.state.draft;
    const modelSourceId = values.modelSourceId ?? base.modelSourceId;
    const model = values.model ?? base.model;
    if (!modelSourceId || !model) {
      return Promise.resolve({ ok: true });
    }
    const modelChanged = modelSourceId !== base.modelSourceId || model !== base.model;
    const targetGroup = modelChanged
      ? this.state.modelGroups.find(group => group.value === modelSourceId)
      : undefined;
    const targetModel = targetGroup && !targetGroup.error
      ? targetGroup.models?.find(option => option.value === model)
      : undefined;
    const pendingExplicitEffort = this.desiredOptimistic?.reasoningEffort;
    const effortSource = pendingExplicitEffort !== undefined
      ? pendingExplicitEffort
      : this.desiredOptimistic
        ? (this.state.thread?.reasoningEffort ?? base.reasoningEffort)
        : base.reasoningEffort;
    const reasoningEffort = values.reasoningEffort !== undefined
      ? values.reasoningEffort
      : modelChanged
        ? carryReasoningEffort(effortSource, targetModel)
        : (base.reasoningEffort ?? "");
    const nextDraft: ThreadSettingsValues = {
      modelSourceId,
      model,
      reasoningEffort,
    };

    const generation = ++this.optimisticGeneration;
    // Omit reasoningEffort when switching model/source with no unsubmitted
    // explicit effort pick so the server decides against its authoritative
    // catalog. Preserve unsubmitted explicit picks (including Default ""),
    // carrying non-empty ones against the new target model.
    const desiredEffort = values.reasoningEffort !== undefined
      ? values.reasoningEffort
      : modelChanged
        ? pendingExplicitEffort !== undefined
          ? (pendingExplicitEffort === "" ? "" : carryReasoningEffort(pendingExplicitEffort, targetModel))
          : undefined
        : this.desiredOptimistic
          ? this.desiredOptimistic.reasoningEffort
          : base.reasoningEffort;
    this.desiredOptimistic = {
      modelSourceId,
      model,
      reasoningEffort: desiredEffort,
    };
    this.state.draft = nextDraft;
    this.state.error = null;

    const result = new Promise<ThreadSettingsOptimisticResult>((resolve) => {
      this.optimisticWaiters.push({ generation, resolve });
    });

    if (!this.optimisticRequest) {
      this.startOptimisticFlush();
    }

    return result;
  }

  private startOptimisticFlush(): void {
    let run!: Promise<void>;
    run = (async () => {
      try {
        while (!this.lifetime.signal.aborted && this.desiredOptimistic) {
          await this.flushOptimistic();
          // Yield one microtask so a caller awoken by resolveOptimisticWaiters
          // can enqueue a follow-up applyOptimistic into this same flush promise.
          await Promise.resolve();
        }
      } finally {
        if (this.optimisticRequest === run) {
          this.optimisticRequest = null;
          this.desiredOptimistic = null;
          this.syncConfirmedDraft();
          this.resolveOptimisticWaiters(this.optimisticGeneration, { ok: true });
        }
      }
    })();
    this.optimisticRequest = run;
  }

  private resolveOptimisticWaiters(upToGeneration: number, result: ThreadSettingsOptimisticResult): void {
    if (!this.optimisticWaiters.length) return;
    const remaining: Array<{
      generation: number;
      resolve: (result: ThreadSettingsOptimisticResult) => void;
    }> = [];
    for (const waiter of this.optimisticWaiters) {
      if (waiter.generation <= upToGeneration) waiter.resolve(result);
      else remaining.push(waiter);
    }
    this.optimisticWaiters = remaining;
  }

  private async flushOptimistic(): Promise<void> {
    while (!this.lifetime.signal.aborted && this.desiredOptimistic) {
      const thread = this.state.thread;
      if (!thread || this.syncReadOnly()) {
        this.desiredOptimistic = null;
        this.resolveOptimisticWaiters(this.optimisticGeneration, {
          ok: false,
          failure: this.readOnlyFailure(),
        });
        return;
      }
      const generation = this.optimisticGeneration;
      const desired = this.desiredOptimistic;
      const sourceChanged = thread.modelSourceId !== desired.modelSourceId;
      const modelChanged = sourceChanged || thread.model !== desired.model;
      const reasoningEffort = desired.reasoningEffort;
      const values: ThreadSettingsChange = {
        ...(sourceChanged ? { modelSourceId: desired.modelSourceId } : {}),
        ...(modelChanged ? { model: desired.model } : {}),
        ...(reasoningEffort !== undefined && (modelChanged || reasoningEffort !== thread.reasoningEffort)
          ? { reasoningEffort }
          : {}),
      };

      if (Object.keys(values).length === 0) {
        if (generation === this.optimisticGeneration) {
          this.state.draft = draftOf(thread);
          this.state.error = null;
          this.desiredOptimistic = null;
        }
        this.resolveOptimisticWaiters(generation, { ok: true });
        continue;
      }

      try {
        const saved = await this.saveThread(values);
        if (this.lifetime.signal.aborted) return;
        if (generation === this.optimisticGeneration) {
          this.state.draft = draftOf(saved);
          this.state.error = null;
          this.desiredOptimistic = null;
          this.resolveOptimisticWaiters(generation, { ok: true });
          void this.threadService?.refresh();
          break;
        }
        this.resolveOptimisticWaiters(generation, { ok: true });
      } catch (error) {
        if (this.lifetime.signal.aborted) return;
        const failure = failureOf(error, "write");
        if (generation !== this.optimisticGeneration) {
          this.resolveOptimisticWaiters(generation, { ok: true });
          continue;
        }
        if (failure.uncertain) {
          const confirmed = await this.reconcileOptimistic(desired, generation);
          if (this.lifetime.signal.aborted) return;
          if (generation !== this.optimisticGeneration) {
            this.resolveOptimisticWaiters(generation, { ok: true });
            continue;
          }
          if (confirmed) {
            this.desiredOptimistic = null;
            this.resolveOptimisticWaiters(generation, { ok: true });
            void this.threadService?.refresh();
            break;
          }
        }
        if (failure.reason === "ROUTER_ARCHIVED") {
          this.state.error = failure;
          this.syncReadOnly();
          void this.threadService?.refresh();
          try {
            await this.getThread();
          } catch {
            // Keep authoritative archived state.
          }
        }
        const rollbackBase = this.state.thread;
        if (rollbackBase && generation === this.optimisticGeneration) {
          this.state.draft = draftOf(rollbackBase);
          if (failure.reason !== "ROUTER_ARCHIVED") {
            this.state.error = null;
          }
        }
        this.desiredOptimistic = null;
        this.resolveOptimisticWaiters(generation, { ok: false, failure });
        break;
      }
    }
  }

  private async reconcileOptimistic(desired: PendingOptimisticChange, generation: number): Promise<boolean> {
    try {
      const current = await this.getThread();
      if (this.lifetime.signal.aborted) return false;
      if (
        desired.modelSourceId === current.modelSourceId &&
        desired.model === current.model &&
        (desired.reasoningEffort === undefined || desired.reasoningEffort === current.reasoningEffort)
      ) {
        if (generation === this.optimisticGeneration) {
          this.state.draft = draftOf(current);
          this.state.error = null;
        }
        return true;
      }
      void this.threadService?.refresh();
    } catch {
      // Fall back to rolling back to the last server-confirmed snapshot.
    }
    return false;
  }

  hasPendingSave(): boolean {
    return this.optimisticRequest !== null || this.executionRequest !== null;
  }

  async prepareSend(): Promise<MoveExecutionResult> {
    while (this.optimisticRequest) await this.optimisticRequest;
    return this.executionRequest ?? { ok: true };
  }

  dispose(): void {
    this.stopThreadObservation?.();
    this.desiredOptimistic = null;
    this.optimisticGeneration += 1;
    this.resolveOptimisticWaiters(this.optimisticGeneration, { ok: true });
    this.lifetime.abort();
    // Refresh only updates the view. Once the write is confirmed, closing
    // the drawer cannot turn it into a failed switch for waiting inputs.
    if (this.executionRequest && !this.executionCommitted) {
      this.execution.abort(new Error(t("common.threadSettings.errorRequestFailed")));
    }
    this.cancelCatalogReads();
  }
}

function executionMatches(
  thread: SettingsThread,
  target: Pick<SettingsThread, "agentComputerId" | "workspaceComputerId" | "agentKey">,
): boolean {
  return thread.agentComputerId === target.agentComputerId && thread.workspaceComputerId === target.workspaceComputerId && thread.agentKey === target.agentKey;
}

function sourceDisplayRank(kind?: string): number {
  return kind === "official_subscription" ? 0 : 1;
}
