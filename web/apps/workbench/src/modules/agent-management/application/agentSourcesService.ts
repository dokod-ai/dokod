import { DokodRequestError, DokodServerError } from "@dokod/sdk";
import type { AgentRef } from "../domain/agentRef";
import type { AgentManagementService } from "./agentManagementService";
import { proxy, subscribe } from "valtio/vanilla";
import { toast } from "@dokod/ui-system/components/sonner";
import { t } from "../../../i18n";
import type { AgentSourcesService as AgentSourcesContract } from "../contract";
import {
  errorMessage,
  type AgentModelSources,
  type AgentSourcesState,
  type ModelSource,
  type ModelSourceWrite,
  type SourceModelCatalog,
} from "../domain/models";
import {
  type AgentManagementPort,
} from "../ports/agentManagementPort";

const AGENT_SOURCES_CACHE_TTL_MS = 60_000;

/** One installed Agent owns its bindings; API credentials remain Account resources. */
export class AgentSourcesService implements AgentSourcesContract {
  readonly store = proxy<AgentSourcesState>({
    sources: [],
    modelCatalogs: {},
    phase: "idle",
    refreshing: false,
    busy: false,
    error: "",
    errorCode: "",
  });
  private readonly lifetime = new AbortController();
  private sourceObservation = new AbortController();
  private directoryRefresh: Promise<void> | undefined;
  private reading: { signal: AbortSignal; promise: Promise<void> } | null = null;
  private writing: Promise<boolean> | null = null;
  private bindingFlush: Promise<boolean> | null = null;
  private bindingDesiredIds: string[] | null = null;
  private bindingConfirmed: ModelSource[] | null = null;
  private readonly modelsReadings = new Map<string, {
    modelSourceId: string;
    forceRefresh: boolean;
    callerSignal?: AbortSignal;
    signal: AbortSignal;
    promise: Promise<void>;
  }>();
  private readonly modelObservationWaiters = new Map<string, number>();
  private readonly modelCatalogFetchedAt = new Map<string, number>();
  private readonly modelCatalogErrors = new Map<string, unknown>();
  private sourcesFetchedAt = 0;
  private sourcesError: unknown = null;
  private generation = 0;
  constructor(
    private readonly ref: AgentRef,
    private readonly port: AgentManagementPort,
    private readonly management: AgentManagementService,
    private readonly onChanged: () => Promise<void>,
    private readonly canMutateCheck: () => boolean,
    private readonly canRead: () => boolean,
  ) {}
  get computerId(): string {
    return this.ref.computerId;
  }
  get agentKey(): string {
    return this.ref.agentKey;
  }
  canMutate(): boolean {
    return this.canMutateCheck();
  }
  clearError(): void {
    if (this.lifetime.signal.aborted) return;
    this.store.error = "";
    this.store.errorCode = "";
  }
  evictSource(id: string): void {
    if (this.lifetime.signal.aborted) return;
    const involved =
      this.store.sources.some((item) => item.modelSourceId === id) ||
      (this.bindingConfirmed?.some((item) => item.modelSourceId === id) ?? false) ||
      (this.bindingDesiredIds?.includes(id) ?? false);
    if (this.bindingFlush === null || involved) {
      this.generation += 1;
    }
    this.store.sources = this.store.sources.filter((item) => item.modelSourceId !== id);
    delete this.store.modelCatalogs[id];
    this.modelCatalogFetchedAt.delete(id);
    this.modelCatalogErrors.delete(id);
    if (this.bindingConfirmed) {
      this.bindingConfirmed = this.bindingConfirmed.filter((item) => item.modelSourceId !== id);
    }
    if (this.bindingDesiredIds) {
      this.bindingDesiredIds = this.bindingDesiredIds.filter((item) => item !== id);
    } else if (this.bindingFlush !== null && involved) {
      this.bindingDesiredIds = this.store.sources.map((item) => item.modelSourceId);
    }
  }
  private syncBusy(): void {
    if (!this.lifetime.signal.aborted) {
      this.store.busy = this.writing !== null;
    }
  }
  private setError(error: unknown): void {
    this.store.error = errorMessage(error);
    this.store.errorCode = error instanceof DokodServerError ? error.reason : "";
  }
  async refreshConfiguration(): Promise<void> {
    try {
      await Promise.all([this.management.refreshSourceCatalog(), this.refresh()]);
    } catch (error) {
      if (this.lifetime.signal.aborted) return;
      this.store.phase = "error";
      this.setError(error);
    }
  }
  refresh(): Promise<void> {
    if (
      this.lifetime.signal.aborted ||
      !this.canRead() ||
      this.store.busy ||
      this.bindingFlush
    )
      return Promise.resolve();
    if (this.reading && !this.reading.signal.aborted) return this.reading.promise;
    const generation = ++this.generation;
    const signal = AbortSignal.any([
      this.lifetime.signal,
      this.sourceObservation.signal,
    ]);
    if (this.store.phase === "idle") this.store.phase = "loading";
    this.store.refreshing = true;
    this.sourcesError = null;
    const operation = this.port
      .agentSources(this.ref.computerId, this.ref.agentKey, signal)
      .then((value) => {
        if (signal.aborted || generation !== this.generation) return;
        this.accept(value);
        this.store.error = "";
        this.store.errorCode = "";
      })
      .catch((error) => {
        if (signal.aborted || generation !== this.generation) return;
        this.sourcesFetchedAt = 0;
        this.sourcesError = error;
        this.store.phase = "error";
        this.setError(error);
      });
    const promise = settledOrAborted(operation, signal).finally(() => {
      if (this.reading === reading) this.reading = null;
      if (!this.lifetime.signal.aborted && generation === this.generation)
        this.store.refreshing = false;
    });
    const reading = { signal, promise };
    this.reading = reading;
    return promise;
  }
  /** The directory reported an account or binding change. */
  async refreshAfterDirectoryChange(accountChanged: boolean): Promise<void> {
    if (this.lifetime.signal.aborted) return;
    this.generation += 1;
    this.sourcesFetchedAt = 0;
    this.sourceObservation.abort();
    this.sourceObservation = new AbortController();
    this.store.refreshing = false;
    if (accountChanged) {
      for (const source of this.store.sources) {
        if (source.kind !== "official_subscription") continue;
        delete this.store.modelCatalogs[source.modelSourceId];
        this.modelCatalogFetchedAt.delete(source.modelSourceId);
        this.modelCatalogErrors.delete(source.modelSourceId);
      }
    }
    // Leave unvisited Agents lazy on the initial directory load.
    if (this.store.phase === "idle" && !this.reading) return;
    const signal = AbortSignal.any([
      this.lifetime.signal,
      this.sourceObservation.signal,
    ]);
    const refresh = (async () => {
      while (!signal.aborted) {
        const pending =
          this.writing ?? this.bindingFlush ?? this.modelsReadings.values().next().value?.promise;
        if (!pending) return this.refresh();
        await settledOrAborted(pending, signal);
      }
    })();
    this.directoryRefresh = refresh;
    try {
      await refresh;
    } finally {
      if (this.directoryRefresh === refresh) this.directoryRefresh = undefined;
    }
  }
  /** Follow the official catalog through existing observations, without a polling loop. */
  waitForModelObservation(modelSourceId: string, signal: AbortSignal): Promise<boolean> {
    const lifetime = AbortSignal.any([this.lifetime.signal, signal]);
    if (lifetime.aborted) return Promise.resolve(false);
    const waiters = this.modelObservationWaiters;
    waiters.set(modelSourceId, (waiters.get(modelSourceId) ?? 0) + 1);
    return new Promise(resolve => {
      const finish = (ready: boolean) => {
        stop();
        lifetime.removeEventListener("abort", abort);
        const remaining = (waiters.get(modelSourceId) ?? 1) - 1;
        if (remaining) waiters.set(modelSourceId, remaining);
        else waiters.delete(modelSourceId);
        resolve(ready);
      };
      const abort = () => finish(false);
      const check = () => {
        const catalog = this.store.modelCatalogs[modelSourceId];
        if (catalog?.refreshing) return;
        if (catalog?.phase === "ready") finish(true);
        else if (catalog?.phase === "error" && catalog.errorCode !== "MODEL_CATALOG_UNOBSERVED") finish(false);
      };
      const stop = subscribe(this.store, check);
      lifetime.addEventListener("abort", abort, { once: true });
      check();
    });
  }
  directoryObserved(): void {
    if (!this.canRead() || this.store.refreshing || this.store.phase !== "ready") return;
    for (const modelSourceId of this.modelObservationWaiters.keys()) {
      if (this.store.modelCatalogs[modelSourceId]?.errorCode === "MODEL_CATALOG_UNOBSERVED") {
        void this.refreshModels(modelSourceId);
      }
    }
  }
  private accept(value: AgentModelSources): void {
    this.store.sources = value.modelSources
      .filter((source) => !this.management.isDeletedSource?.(source.modelSourceId))
      .map((source) => {
        const known = this.management.store.sources.find(
          (item) => item.modelSourceId === source.modelSourceId,
        );
        if (known) return known;
        this.management.acceptSource(source);
        return source;
      });
    this.store.phase = "ready";
    this.sourcesFetchedAt = Date.now();
    this.sourcesError = null;
  }
  private hasFreshSources(): boolean {
    return (
      this.store.phase === "ready" &&
      !this.store.refreshing &&
      this.sourcesFetchedAt > 0 &&
      Date.now() - this.sourcesFetchedAt < AGENT_SOURCES_CACHE_TTL_MS
    );
  }
  private hasFreshModelCatalog(modelSourceId: string): boolean {
    const previous = this.store.modelCatalogs[modelSourceId];
    const fetchedAt = this.modelCatalogFetchedAt.get(modelSourceId) ?? 0;
    return (
      previous?.phase === "ready" &&
      !previous.refreshing &&
      fetchedAt > 0 &&
      Date.now() - fetchedAt < AGENT_SOURCES_CACHE_TTL_MS
    );
  }
  async readSources(options?: {
    readonly forceRefresh?: boolean;
    readonly signal?: AbortSignal;
  }): Promise<readonly ModelSource[] | null> {
    const forceRefresh = options?.forceRefresh === true;
    const callerSignal = options?.signal;
    if (this.lifetime.signal.aborted) return null;
    if (callerSignal?.aborted) throw abortError();
    if (this.directoryRefresh) await waitOrAbort(this.directoryRefresh, callerSignal);
    if (!forceRefresh && this.hasFreshSources()) {
      return this.store.sources;
    }
    if (this.reading && !this.reading.signal.aborted) {
      await waitOrAbort(this.reading.promise, callerSignal);
      if (this.lifetime.signal.aborted) return null;
      if (this.store.phase === "ready") return this.store.sources;
      if (this.sourcesError) throw this.sourcesError;
      return null;
    }
    if (!this.canRead() || this.store.busy || this.bindingFlush) {
      if (!forceRefresh && this.store.phase === "ready") {
        return this.store.sources;
      }
      return null;
    }
    await waitOrAbort(this.refresh(), callerSignal);
    if (this.lifetime.signal.aborted) return null;
    if (this.store.phase === "ready") return this.store.sources;
    if (this.sourcesError) throw this.sourcesError;
    return null;
  }
  async readModels(
    modelSourceId: string,
    options?: {
      readonly forceRefresh?: boolean;
      readonly signal?: AbortSignal;
    },
  ): Promise<SourceModelCatalog | null> {
    const forceRefresh = options?.forceRefresh === true;
    const callerSignal = options?.signal;
    if (this.lifetime.signal.aborted) return null;
    if (callerSignal?.aborted) throw abortError();
    if (!forceRefresh && this.hasFreshModelCatalog(modelSourceId)) {
      return this.store.modelCatalogs[modelSourceId] ?? null;
    }
    if (this.directoryRefresh) {
      await waitOrAbort(this.directoryRefresh, callerSignal);
      if (this.lifetime.signal.aborted) return null;
      if (!forceRefresh && this.hasFreshModelCatalog(modelSourceId)) {
        return this.store.modelCatalogs[modelSourceId] ?? null;
      }
    }
    if (this.reading && !this.reading.signal.aborted) {
      await waitOrAbort(this.reading.promise, callerSignal);
      if (this.lifetime.signal.aborted) return null;
      if (!forceRefresh && this.hasFreshModelCatalog(modelSourceId)) {
        return this.store.modelCatalogs[modelSourceId] ?? null;
      }
    }
    if (this.writing) {
      await waitOrAbort(this.writing, callerSignal);
      if (this.lifetime.signal.aborted) return null;
      if (!forceRefresh && this.hasFreshModelCatalog(modelSourceId)) {
        return this.store.modelCatalogs[modelSourceId] ?? null;
      }
    }
    const existingRead = this.modelsReadings.get(modelSourceId);
    if (
      existingRead &&
      existingRead.forceRefresh === forceRefresh &&
      !existingRead.signal.aborted
    ) {
      await waitOrAbort(existingRead.promise, callerSignal);
      if (this.lifetime.signal.aborted) return null;
      if (!existingRead.signal.aborted) {
        const catalog = this.store.modelCatalogs[modelSourceId];
        if (catalog?.phase === "ready") return catalog;
        const error = this.modelCatalogErrors.get(modelSourceId);
        if (error) throw error;
        return null;
      }
    }
    const source =
      this.store.sources.find((value) => value.modelSourceId === modelSourceId) ??
      this.management.store.sources.find(
        (value) => value.modelSourceId === modelSourceId,
      );
    if (
      !this.canRead() ||
      this.writing !== null ||
      this.store.refreshing ||
      this.store.phase !== "ready" ||
      !source
    ) {
      return null;
    }
    await waitOrAbort(this.refreshModels(modelSourceId, forceRefresh), callerSignal);
    if (this.lifetime.signal.aborted) return null;
    const catalog = this.store.modelCatalogs[modelSourceId];
    if (catalog?.phase === "ready") return catalog;
    const error = this.modelCatalogErrors.get(modelSourceId);
    if (error) throw error;
    return null;
  }
  seedSources(value: AgentModelSources): void {
    if (
      this.lifetime.signal.aborted ||
      this.writing !== null ||
      this.bindingFlush !== null ||
      this.store.refreshing
    ) {
      return;
    }
    this.accept(value);
    this.clearError();
  }
  seedModelCatalog(modelSourceId: string, value: SourceModelCatalog): void {
    if (this.lifetime.signal.aborted || this.modelsReadings.has(modelSourceId)) {
      return;
    }
    this.modelCatalogFetchedAt.set(modelSourceId, Date.now());
    this.modelCatalogErrors.delete(modelSourceId);
    this.store.modelCatalogs[modelSourceId] = {
      ...value,
      phase: "ready",
      refreshing: false,
      error: "",
      errorCode: "",
    };
  }
  refreshModels(
    modelSourceId: string,
    forceRefresh = false,
    callerSignal?: AbortSignal,
    options?: { readonly revalidate?: boolean },
  ): Promise<void> {
    const revalidate = options?.revalidate === true;
    if (this.lifetime.signal.aborted || callerSignal?.aborted)
      return Promise.resolve();
    const existingRead = this.modelsReadings.get(modelSourceId);
    if (existingRead) {
      if (
        existingRead.forceRefresh === forceRefresh &&
        !existingRead.signal.aborted
      ) {
        if (existingRead.callerSignal === callerSignal) return existingRead.promise;
        return existingRead.promise.then(() => {
          if (
            existingRead.signal.aborted &&
            !callerSignal?.aborted &&
            !this.lifetime.signal.aborted
          )
            return this.refreshModels(modelSourceId, forceRefresh, callerSignal, options);
        });
      }
      return existingRead.promise.then(() =>
        this.refreshModels(modelSourceId, forceRefresh, callerSignal, options),
      );
    }
    const previous = this.store.modelCatalogs[modelSourceId];
    if (!forceRefresh && !revalidate && this.hasFreshModelCatalog(modelSourceId)) {
      return Promise.resolve();
    }
    if (!this.canRead()) {
      this.writeCatalogPreconditionError(modelSourceId, undefined);
      return Promise.resolve();
    }
    const prerequisite = this.pendingModelsPrerequisite(forceRefresh);
    if (prerequisite) {
      return this.waitAndRefreshModels(
        prerequisite,
        modelSourceId,
        forceRefresh,
        callerSignal,
        options,
      );
    }
    const source =
      this.store.sources.find((value) => value.modelSourceId === modelSourceId) ??
      this.management.store.sources.find(
        (value) => value.modelSourceId === modelSourceId,
      );
    if (
      this.writing !== null ||
      this.store.refreshing ||
      this.store.phase !== "ready" ||
      !source
    ) {
      this.writeCatalogPreconditionError(modelSourceId, source);
      return Promise.resolve();
    }
    this.store.modelCatalogs[modelSourceId] = previous
      ? { ...previous, refreshing: true, error: "" }
      : {
          phase: "loading",
          refreshing: true,
          models: [],
          cached: false,
          observedAt: "",
          defaultModelId: "",
          error: "",
          errorCode: "",
        };
    const catalog = this.store.modelCatalogs[modelSourceId]!;
    const observation = this.sourceObservation.signal;
    const signal = AbortSignal.any(callerSignal
      ? [this.lifetime.signal, observation, callerSignal]
      : [this.lifetime.signal, observation]);
    const operation = (async () => {
      if (this.bindingFlush) {
        await settledOrAborted(this.bindingFlush, signal);
        if (signal.aborted) return;
      }
      let needsBindingReconcile = forceRefresh;
      try {
        const result = await this.port.sourceModels(
          this.ref.computerId,
          this.ref.agentKey,
          modelSourceId,
          forceRefresh,
          signal,
        );
        if (signal.aborted) return;
        this.modelCatalogFetchedAt.set(modelSourceId, Date.now());
        this.modelCatalogErrors.delete(modelSourceId);
        Object.assign(catalog, result, {
          phase: "ready",
          error: "",
          errorCode: "",
        });
      } catch (error) {
        if (!signal.aborted) {
          this.modelCatalogFetchedAt.delete(modelSourceId);
          this.modelCatalogErrors.set(modelSourceId, error);
          const reason = error instanceof DokodServerError ? error.reason : "";
          if (
            reason === "MODEL_SOURCE_CREDENTIALS_REJECTED" ||
            reason === "FAILED_PRECONDITION" ||
            reason === "UNAUTHENTICATED" ||
            reason === "PERMISSION_DENIED"
          ) {
            needsBindingReconcile = true;
          }
          if (
            source.kind === "official_subscription" &&
            error instanceof DokodServerError &&
            [
              "MODEL_CATALOG_UNOBSERVED",
              "MODEL_SOURCE_CREDENTIALS_REJECTED",
              "ABORTED",
              "FAILED_PRECONDITION",
            ].includes(error.reason)
          ) {
            catalog.models = [];
            catalog.observedAt = "";
            catalog.cached = false;
            catalog.defaultModelId = "";
          }
          catalog.phase = "error";
          catalog.error =
            source.kind === "api" && reason === "UNAVAILABLE"
              ? t("common.threadSettings.errorModelCatalogUnavailable")
              : errorMessage(error);
          catalog.errorCode = reason;
        }
      }
      if (signal.aborted || !needsBindingReconcile) return;
      // Key preparation/rejection is persisted by the server. Read the facts;
      // a model response alone never changes computer credentials in the browser.
      // A binding may start while sourceModels is pending. Read after that
      // queue drains, and let any subsequent binding own its own result.
      while (this.bindingFlush || this.writing) {
        await settledOrAborted(this.bindingFlush ?? this.writing!, signal);
        if (signal.aborted) return;
      }
      const bindingGeneration = this.generation;
      const observations = await Promise.allSettled([
        this.port.agentSources(this.ref.computerId, this.ref.agentKey, signal),
        this.onChanged(),
      ]);
      if (signal.aborted || bindingGeneration !== this.generation) return;
      const [bindings] = observations;
      if (bindings.status === "fulfilled") this.accept(bindings.value);
      const reconcileError = observations
        .filter(
          (value): value is PromiseRejectedResult =>
            value.status === "rejected",
        )
        .map((value) => errorMessage(value.reason))
        .join(t("computers.management.errors.listSeparator"));
      if (reconcileError && !this.store.error) {
        this.store.error = reconcileError;
        this.store.errorCode = "";
      }
    })();
    // A superseded UI intent releases its slot even if a transport's rejected
    // or late reply has not reached us yet. Its aborted signal fences all writes.
    const promise = new Promise<void>((resolve) => {
      const stopped = () => resolve();
      if (signal.aborted) stopped();
      else signal.addEventListener("abort", stopped, { once: true });
      operation.then(
        () => {
          signal.removeEventListener("abort", stopped);
          resolve();
        },
        (error) => {
          signal.removeEventListener("abort", stopped);
          if (!signal.aborted && !this.store.error) this.setError(error);
          resolve();
        },
      );
    }).finally(() => {
      if (this.modelsReadings.get(modelSourceId)?.promise === promise) {
        this.modelsReadings.delete(modelSourceId);
      }
      if (!this.lifetime.signal.aborted) {
        if (signal.aborted && !observation.aborted) {
          if (previous) this.store.modelCatalogs[modelSourceId] = previous;
          else delete this.store.modelCatalogs[modelSourceId];
        } else if (observation.aborted && this.store.modelCatalogs[modelSourceId] === catalog && catalog.phase === "loading") {
          delete this.store.modelCatalogs[modelSourceId];
        }
        catalog.refreshing = false;
      }
    });
    this.modelsReadings.set(modelSourceId, {
      modelSourceId,
      forceRefresh,
      callerSignal,
      signal,
      promise,
    });
    return promise;
  }
  private pendingModelsPrerequisite(forceRefresh: boolean): Promise<unknown> | null {
    if (this.directoryRefresh) return this.directoryRefresh;
    if (this.reading) return this.reading.promise;
    if (this.writing) return this.writing;
    if (
      (this.store.phase === "idle" || (forceRefresh && this.store.phase === "error")) &&
      !this.store.busy &&
      !this.bindingFlush
    ) {
      const refresh = this.refresh();
      if (this.reading) return refresh;
    }
    return null;
  }
  private async waitAndRefreshModels(
    prerequisite: Promise<unknown>,
    modelSourceId: string,
    forceRefresh: boolean,
    callerSignal?: AbortSignal,
    options?: { readonly revalidate?: boolean },
  ): Promise<void> {
    const signal = callerSignal
      ? AbortSignal.any([this.lifetime.signal, callerSignal])
      : this.lifetime.signal;
    await settledOrAborted(prerequisite, signal);
    if (signal.aborted) return;
    if (
      this.store.phase !== "ready" &&
      !this.directoryRefresh &&
      !this.reading &&
      !this.writing
    ) {
      const source =
        this.store.sources.find((value) => value.modelSourceId === modelSourceId) ??
        this.management.store.sources.find(
          (value) => value.modelSourceId === modelSourceId,
        );
      this.writeCatalogPreconditionError(modelSourceId, source);
      return;
    }
    return this.refreshModels(modelSourceId, forceRefresh, callerSignal, options);
  }
  private writeCatalogPreconditionError(
    modelSourceId: string,
    source?: ModelSource,
  ): void {
    const previous = this.store.modelCatalogs[modelSourceId];
    const unavailable = !this.canRead();
    this.store.modelCatalogs[modelSourceId] = {
      models: previous?.models ?? [],
      cached: previous?.cached ?? false,
      observedAt: previous?.observedAt ?? "",
      defaultModelId: previous?.defaultModelId ?? "",
      phase: "error",
      refreshing: false,
      error: unavailable
        ? t("computers.management.errors.agentNotInstalled")
        : !source
          ? t("computers.management.errors.modelSourceNotFound")
          : this.store.error || t("computers.management.errors.agentBusyModels"),
      errorCode: unavailable
        ? "AGENT_NOT_INSTALLED"
        : !source
          ? "MODEL_SOURCE_NOT_FOUND"
          : "AGENT_BUSY",
    };
  }
  private mutate(action: () => Promise<void>): Promise<boolean> {
    if (
      this.lifetime.signal.aborted ||
      !this.canMutate() ||
      this.writing !== null ||
      this.store.phase !== "ready"
    )
      return Promise.resolve(false);
    this.store.busy = true;
    this.store.error = "";
    this.store.errorCode = "";
    const writing = (async () => {
      try {
        if (this.reading && !this.reading.signal.aborted) {
          await settledOrAborted(this.reading.promise, this.lifetime.signal);
          if (this.lifetime.signal.aborted || !this.canMutate() || this.store.phase !== "ready") {
            return false;
          }
        }
        if (this.bindingFlush) {
          await settledOrAborted(this.bindingFlush, this.lifetime.signal);
          if (this.lifetime.signal.aborted) return false;
        }
        this.generation += 1;
        await action();
        if (!this.lifetime.signal.aborted) {
          await this.management.refresh({ silent: true }).catch(() => {});
        }
        return !this.lifetime.signal.aborted;
      } catch (error) {
        if (!this.lifetime.signal.aborted) this.setError(error);
        return false;
      } finally {
        this.writing = null;
        this.syncBusy();
      }
    })();
    this.writing = writing;
    this.syncBusy();
    return writing;
  }
  private async replace(modelSourceIds: string[]): Promise<void> {
    const value = await this.port.setAgentSources(
      this.ref.computerId,
      this.ref.agentKey,
      { modelSourceIds },
      this.lifetime.signal,
    );
    if (!this.lifetime.signal.aborted) this.accept(value);
  }
  private resolveSources(sources: readonly ModelSource[]): ModelSource[] {
    return sources
      .filter((source) => !this.management.isDeletedSource?.(source.modelSourceId))
      .map((source) => {
        const known = this.management.store.sources.find(
          (item) => item.modelSourceId === source.modelSourceId,
        );
        if (known) return { ...known };
        this.management.acceptSource(source);
        return { ...source };
      });
  }
  private ensureBindingBaseline(): void {
    if (this.bindingConfirmed) return;
    this.bindingConfirmed = this.store.sources.map((item) => ({ ...item }));
  }
  private flushBindings(): Promise<boolean> {
    let run!: Promise<boolean>;
    run = (async () => {
      let lastOk = true;
      try {
        while (!this.lifetime.signal.aborted && this.bindingDesiredIds !== null) {
          const targetIds = this.bindingDesiredIds;
          this.bindingDesiredIds = null;
          const generation = this.generation;
          let succeeded = false;
          try {
            const value = await this.port.setAgentSources(
              this.ref.computerId,
              this.ref.agentKey,
              { modelSourceIds: targetIds },
              this.lifetime.signal,
            );
            if (this.lifetime.signal.aborted) return false;
            this.bindingConfirmed = this.resolveSources(value.modelSources);
            if (this.bindingDesiredIds === null && generation === this.generation) {
              this.accept(value);
              succeeded = true;
            }
            lastOk = true;
          } catch (error) {
            if (this.lifetime.signal.aborted) return false;
            if (this.bindingDesiredIds !== null || generation !== this.generation) {
              continue;
            }
            if (
              error instanceof DokodServerError &&
              error.reason === "NOT_FOUND" &&
              targetIds.some((id) => this.management.isDeletedSource?.(id))
            ) {
              this.bindingDesiredIds = targetIds.filter(
                (id) => !this.management.isDeletedSource?.(id),
              );
              continue;
            }
            if (error instanceof DokodRequestError && error.uncertain) {
              try {
                const latest = await this.port.agentSources(
                  this.ref.computerId,
                  this.ref.agentKey,
                  this.lifetime.signal,
                );
                if (this.lifetime.signal.aborted) return false;
                this.bindingConfirmed = this.resolveSources(latest.modelSources);
                if (this.bindingDesiredIds !== null || generation !== this.generation) {
                  continue;
                }
                this.accept(latest);
                if (
                  sameIdSet(
                    latest.modelSources.map((item) => item.modelSourceId),
                    targetIds,
                  )
                ) {
                  this.clearError();
                  succeeded = true;
                  lastOk = true;
                } else {
                  this.setError(error);
                  toast.error(this.store.error);
                  lastOk = false;
                }
              } catch {
                if (this.lifetime.signal.aborted) return false;
                if (this.bindingDesiredIds !== null || generation !== this.generation) {
                  continue;
                }
                if (this.bindingConfirmed) {
                  this.store.sources = this.bindingConfirmed.map((item) => ({ ...item }));
                }
                this.setError(error);
                toast.error(this.store.error);
                lastOk = false;
              }
            } else {
              if (this.bindingConfirmed) {
                this.store.sources = this.bindingConfirmed.map((item) => ({ ...item }));
              }
              this.setError(error);
              toast.error(this.store.error);
              lastOk = false;
            }
          }
          if (
            succeeded &&
            !this.lifetime.signal.aborted &&
            this.bindingDesiredIds === null &&
            generation === this.generation
          ) {
            try {
              await this.onChanged();
            } catch (error) {
              if (
                !this.lifetime.signal.aborted &&
                this.bindingDesiredIds === null &&
                generation === this.generation
              ) {
                this.setError(error);
              }
            }
          }
        }
        return lastOk;
      } finally {
        if (this.bindingFlush === run) {
          this.bindingFlush = null;
          this.bindingConfirmed = null;
          this.syncBusy();
        }
      }
    })();
    this.bindingFlush = run;
    this.syncBusy();
    return run;
  }
  bind(id: string): Promise<boolean> {
    if (
      this.lifetime.signal.aborted ||
      !this.canMutate() ||
      this.writing !== null ||
      this.store.phase !== "ready" ||
      this.store.refreshing
    ) {
      return Promise.resolve(false);
    }
    if (this.store.sources.some((item) => item.modelSourceId === id)) {
      return this.bindingFlush ?? Promise.resolve(true);
    }
    this.ensureBindingBaseline();
    const known = this.management.store.sources.find(
      (item) => item.modelSourceId === id,
    );
    if (known) {
      this.store.sources = [...this.store.sources, known];
    }
    this.clearError();
    this.generation += 1;
    this.bindingDesiredIds = [
      ...new Set([...this.store.sources.map((item) => item.modelSourceId), id]),
    ];
    return this.bindingFlush ?? this.flushBindings();
  }
  unbind(id: string): Promise<boolean> {
    if (
      this.lifetime.signal.aborted ||
      !this.canMutate() ||
      this.writing !== null ||
      this.store.phase !== "ready" ||
      this.store.refreshing
    ) {
      return Promise.resolve(false);
    }
    if (!this.store.sources.some((item) => item.modelSourceId === id)) {
      return this.bindingFlush ?? Promise.resolve(true);
    }
    this.ensureBindingBaseline();
    this.store.sources = this.store.sources.filter(
      (item) => item.modelSourceId !== id,
    );
    this.clearError();
    this.generation += 1;
    this.bindingDesiredIds = this.store.sources.map((item) => item.modelSourceId);
    return this.bindingFlush ?? this.flushBindings();
  }
  save(
    input: ModelSourceWrite,
    options?: { readonly bind?: boolean },
  ): Promise<boolean> {
    const shouldBind = options?.bind ?? true;
    return this.mutate(async () => {
      const source = await this.port.saveSource(input, this.lifetime.signal);
      if (this.lifetime.signal.aborted) return;
      this.management.acceptSource(source, true);
      if (
        this.store.sources.some((item) => item.modelSourceId === source.modelSourceId)
      ) {
        this.accept({
          modelSources: this.store.sources.map((item) =>
            item.modelSourceId === source.modelSourceId ? source : item,
          ),
        });
        return;
      }
      if (!shouldBind) {
        return;
      }
      try {
        await this.replace([
          ...this.store.sources.map((item) => item.modelSourceId),
          source.modelSourceId,
        ]);
      } catch (error) {
        throw new Error(
          t("computers.management.errors.apiSavedBindFailed", {
            message: errorMessage(error),
          }),
        );
      }
    });
  }
  dispose(): void {
    this.lifetime.abort();
    this.sourcesFetchedAt = 0;
    this.sourcesError = null;
    this.modelCatalogFetchedAt.clear();
    this.modelCatalogErrors.clear();
  }
}

function abortError(): Error {
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

function waitOrAbort(
  operation: Promise<unknown>,
  signal?: AbortSignal,
): Promise<void> {
  if (!signal) return operation.then(() => undefined);
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      signal.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      cleanup();
      reject(abortError());
    };
    const onSettled = () => {
      cleanup();
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
    void operation.then(onSettled, onSettled);
  });
}

function sameIdSet(left: readonly string[], right: readonly string[]): boolean {
  const a = new Set(left);
  const b = new Set(right);
  if (a.size !== b.size) return false;
  for (const id of a) {
    if (!b.has(id)) return false;
  }
  return true;
}

/** Cancellation releases observation ownership even if the transport replies late. */
function settledOrAborted(
  operation: Promise<unknown>,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      signal.removeEventListener("abort", finish);
      resolve();
    };
    if (signal.aborted) finish();
    else signal.addEventListener("abort", finish, { once: true });
    void operation.then(finish, finish);
  });
}
