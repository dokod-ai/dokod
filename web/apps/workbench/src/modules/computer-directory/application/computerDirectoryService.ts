import {
  DokodClientError,
  DokodRequestError,
  DokodServerError,
  requestTimeoutReason,
  type Computer,
  type ComputerPage,
  type DeleteComputerOptions,
  type RemovedComputer,
  type WorkRegion,
  type WorkspaceMetrics,
} from "@dokod/sdk";
import { toast } from "@dokod/ui-system/components/sonner";
import { proxy, subscribe } from "valtio/vanilla";
import { t } from "../../../i18n";
import { computerTimeShortMessage, errorMessage, localizeError, planUpgradeRefusalOf } from "../../../shared/errors";
import { readLocalReadCache, writeLocalReadCache } from "../../../shared/localReadCache";
import { computerEntryCurrent, type ComputerDirectoryState, type IComputerDirectory } from "../contract";
import { acceptedComputerName, isCloudComputer, isLocalComputer, type ComputerRecord } from "../domain/computer";
import type { ComputerChangeHints } from "../ports/computerChangeHints";
import type { CloudComputerSize, ComputerDirectoryPort } from "../ports/computerDirectoryPort";
import { LocalMac, type LocalMacBridge } from "./localMac";

const pageLimit = 20;
/**
 * A Cloud Computer is recorded and answered before it starts; the Server
 * bounds its start at five minutes and then records ready or a startup
 * failure, each pushed as `dokod.computer.changed`. Only a start the Server
 * lost outlives this deadline and reports a timed-out start.
 */
const startupDeadlineMs = 5 * 60_000 + 30_000;

export interface ComputerDirectoryOptions {
  readonly startupDeadlineMs?: number;
  readonly localMac?: LocalMacBridge;
  /** Where a new Cloud Computer goes when none is picked; "" leaves it to the server. */
  readonly workRegion?: () => Promise<WorkRegion | "">;
}

/**
 * Owns the computer directory store. Writes bump `revision`, so a list read
 * that started before them is dropped and read again instead of bringing an
 * old name or a deleted computer back.
 */
export class ComputerDirectoryService implements IComputerDirectory {
  readonly _serviceBrand = undefined;
  readonly store = proxy<ComputerDirectoryState>({
    directory: { phase: "loading", synced: false, refreshing: false, error: "", staleIds: {}, answeredIds: {}, computers: [], removed: [] },
    listed: { revision: 0, metrics: {} },
    activity: {
      creating: false,
      createError: "",
      createRefusal: "",
      createPlanRefused: false,
      createLimitReached: false,
      deletingId: "",
      deleteError: "",
      keeping: false,
      keepError: "",
      renameTargetId: "",
      renameError: "",
    },
  });
  readonly localMac?: LocalMac;
  private readonly lifetime = new AbortController();
  private revision = 0;
  private reading: Promise<void> | null = null;
  private readQueued = false;
  /** Every caller waiting for the current read is a background one. */
  private backgroundRead = false;
  /** Computers whose own read answered since the current list read started. */
  private readonly answeredDuringRead = new Set<string>();
  private listReads = 0;
  /** The list read shown now; a record read started before it leaves what the list says. */
  private shownListRead = 0;
  /** Latest per-record read; an older reply, or one started before a delete, is dropped. */
  private readonly recordGeneration = new Map<string, number>();
  /** Latest rename attempt per computer. An older reply cannot roll a newer name back. */
  private readonly renameGeneration = new Map<string, number>();
  /** In-flight optimistic renames: reads keep the pending name, rollback uses the confirmed one. */
  private readonly pendingRenames = new Map<string, { generation: number; name: string; confirmedName: string }>();
  /** Hint-driven record reads; a hint during one reads the record once more after it. */
  private readonly hintReads = new Map<string, Promise<void>>();
  private readonly invalidated = new Set<string>();
  private readonly startups = new Map<string, Promise<ComputerRecord | null>>();
  private readonly startupDeadlineMs: number;
  private readonly workRegion: () => Promise<WorkRegion | "">;

  constructor(
    private readonly port: ComputerDirectoryPort,
    private readonly accountId = "",
    options?: ComputerDirectoryOptions,
  ) {
    if (accountId && options?.localMac) {
      this.localMac = new LocalMac(accountId, options.localMac, this);
      this.store.localMac = this.localMac.store;
    }
    this.startupDeadlineMs = options?.startupDeadlineMs ?? startupDeadlineMs;
    this.workRegion = options?.workRegion ?? (async () => "");
    if (this.accountId) {
      void readLocalReadCache<ComputerRecord[]>(this.accountId, "computers", "list").then((cached) => {
        const { directory } = this.store;
        if (this.disposed || directory.synced || this.revision > 0 || directory.computers.length > 0) return;
        if (!Array.isArray(cached)) return;
        const computers = cached.filter((item) => Boolean(item?.computerId));
        if (computers.length === 0) return;
        directory.computers = computers;
        directory.phase = "ready";
      });
    }
  }

  private get disposed(): boolean {
    return this.lifetime.signal.aborted;
  }

  find(id: string): ComputerRecord | undefined {
    return this.store.directory.computers.find((item) => item.computerId === id);
  }

  isLocalMacOnline(id: string): boolean {
    if (!computerEntryCurrent(this.store.directory, id)) return false;
    const record = this.find(id);
    return record?.kind === "local" && record.status === "ready";
  }

  load(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.reading) return this.reading;
    const { synced, error } = this.store.directory;
    if (synced && !error) return Promise.resolve();
    return this.refresh();
  }

  refresh(options?: { background?: boolean }): Promise<void> {
    if (this.disposed) return Promise.resolve();
    const background = options?.background === true;
    if (this.reading) {
      this.readQueued = true;
      this.backgroundRead &&= background;
      return this.reading;
    }
    this.backgroundRead = background;
    this.store.directory.refreshing = true;
    this.reading = this.drainReads();
    return this.reading;
  }

  private async drainReads(): Promise<void> {
    try {
      do {
        this.readQueued = false;
        await this.readList();
      } while (this.readQueued && !this.disposed);
    } finally {
      this.reading = null;
      this.readQueued = false;
      if (!this.disposed) this.store.directory.refreshing = false;
    }
  }

  private async readList(): Promise<void> {
    const revision = this.revision;
    const { directory, listed } = this.store;
    const listRead = ++this.listReads;
    this.answeredDuringRead.clear();
    try {
      const { items: page, removed, pendingSuspension } = await this.readAll();
      if (this.localMac && page.some(item => isLocalComputer(item.kind) && !this.find(item.computerId))) {
        await this.localMac.reconcileRegistration();
      }
      if (this.disposed) return;
      if (revision !== this.revision) {
        // A write landed during the read; read again so it is not undone.
        this.readQueued = true;
        return;
      }
      const computers: ComputerRecord[] = [];
      const metrics: Record<string, WorkspaceMetrics | undefined> = {};
      for (const { metrics: sample, ...record } of page) {
        const pending = this.pendingRenames.get(record.computerId);
        computers.push(pending ? { ...record, name: pending.name } : record);
        if (sample) metrics[record.computerId] = sample;
      }
      this.shownListRead = listRead;
      directory.computers = computers;
      directory.removed = removed;
      directory.pendingSuspension = pendingSuspension;
      directory.phase = "ready";
      directory.synced = true;
      directory.error = "";
      directory.staleIds = {};
      directory.answeredIds = {};
      this.localMac?.reconcileOnline();
      listed.metrics = metrics;
      listed.revision += 1;
      this.persistCache();
    } catch (error) {
      if (this.disposed) return;
      if (this.backgroundRead && directory.synced) {
        const answered = (id: string) => this.answeredDuringRead.has(id);
        const flags = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, true as const]));
        const listedIds = directory.computers.map((item) => item.computerId);
        directory.staleIds = flags(listedIds.filter((id) => !answered(id)));
        directory.answeredIds = flags(listedIds.filter(answered));
        return;
      }
      if (directory.computers.length === 0) directory.phase = "failed";
      directory.error = errorMessage(error);
    }
  }

  async refreshComputer(id: string, signal?: AbortSignal): Promise<ComputerRecord | null> {
    if (this.disposed || !id) return null;
    const generation = (this.recordGeneration.get(id) ?? 0) + 1;
    this.recordGeneration.set(id, generation);
    const renameGeneration = this.renameGeneration.get(id) ?? 0;
    const startName = this.find(id)?.name;
    const current = () => !this.disposed && !signal?.aborted && this.recordGeneration.get(id) === generation;
    const listReadsAtStart = this.listReads;
    const overtaken = () => this.shownListRead > listReadsAtStart;
    try {
      const { metrics: sample, ...latest } = await this.port.get(
        id,
        signal ? AbortSignal.any([this.lifetime.signal, signal]) : this.lifetime.signal,
      );
      if (!current()) return null;
      // Still the answer to whoever asked, such as a write confirming its outcome.
      if (overtaken()) return latest;
      const known = this.find(id);
      const renamed =
        (this.renameGeneration.get(id) ?? 0) !== renameGeneration ||
        (known !== undefined && startName !== undefined && known.name !== startName);
      const record = renamed && known ? { ...latest, name: known.name } : latest;
      this.revision += 1;
      this.store.directory.computers = known
        ? this.store.directory.computers.map((item) => (item.computerId === id ? record : item))
        : [...this.store.directory.computers, record];
      if (this.store.directory.staleIds?.[id]) {
        const nextStale = { ...this.store.directory.staleIds };
        delete nextStale[id];
        this.store.directory.staleIds = nextStale;
      }
      this.markAnswered(id);
      if (id === this.localMac?.store.computerId) this.localMac.reconcileOnline();
      if (sample) {
        this.store.listed.metrics = { ...this.store.listed.metrics, [id]: sample };
      }
      this.persistCache();
      return record;
    } catch (error) {
      if (current() && !overtaken()) {
        if (error instanceof DokodServerError && error.reason === "NOT_FOUND") {
          this.forget(id);
        } else if (error instanceof DokodServerError && error.reason === "COMPUTER_DELETED") {
          this.forget(id);
          // The list says whether its scheduled deletion removed it.
          void this.refresh();
        } else {
          this.answeredDuringRead.delete(id);
          this.store.directory.staleIds = { ...this.store.directory.staleIds, [id]: true };
          if (this.store.directory.answeredIds?.[id]) {
            const nextAnswered = { ...this.store.directory.answeredIds };
            delete nextAnswered[id];
            this.store.directory.answeredIds = nextAnswered;
          }
        }
      }
      // Metadata reads are best-effort; a hint or the next list read catches up.
      return null;
    }
  }

  accept(record: Computer): void {
    if (this.disposed) return;
    const { metrics: sample, ...latest } = record;
    this.store.directory.computers = this.store.directory.computers.map((item) =>
      item.computerId === latest.computerId ? { ...latest, name: item.name } : item,
    );
    if (this.store.directory.staleIds?.[latest.computerId]) {
      const nextStale = { ...this.store.directory.staleIds };
      delete nextStale[latest.computerId];
      this.store.directory.staleIds = nextStale;
    }
    if (sample) {
      this.store.listed.metrics = { ...this.store.listed.metrics, [latest.computerId]: sample };
    }
    this.persistCache();
  }

  follow(hints: ComputerChangeHints): () => void {
    return hints.onChanged({
      apply: (computerId) => this.applyHint(computerId),
      reread: () => void this.refresh(),
    });
  }

  private applyHint(id: string): void {
    if (this.disposed || !id) return;
    if (this.reading || !this.find(id)) {
      void this.refresh();
      return;
    }
    if (this.hintReads.has(id)) {
      this.invalidated.add(id);
      return;
    }
    const read = (async () => {
      try {
        do {
          this.invalidated.delete(id);
          await this.refreshComputer(id);
        } while (!this.disposed && this.invalidated.has(id) && this.find(id));
      } finally {
        this.hintReads.delete(id);
        this.invalidated.delete(id);
      }
    })();
    this.hintReads.set(id, read);
  }

  prepareRename(): void {
    this.store.activity.renameTargetId = "";
    this.store.activity.renameError = "";
  }

  async rename(id: string, name: string): Promise<boolean> {
    const { activity } = this.store;
    const accepted = acceptedComputerName(name);
    if (!accepted.ok) {
      activity.renameTargetId = id;
      activity.renameError = accepted.reason;
      return false;
    }
    if (!id || this.disposed) return false;
    const current = this.find(id);
    if (current?.name === accepted.name && !this.pendingRenames.has(id)) {
      if (activity.renameTargetId === id) activity.renameError = "";
      return true;
    }
    const previousName = this.pendingRenames.get(id)?.confirmedName ?? current?.name;
    const generation = (this.renameGeneration.get(id) ?? 0) + 1;
    this.renameGeneration.set(id, generation);
    this.revision += 1;
    if (previousName !== undefined) {
      this.pendingRenames.set(id, { generation, name: accepted.name, confirmedName: previousName });
      this.replaceName(id, accepted.name);
    }
    activity.renameTargetId = id;
    activity.renameError = "";
    const latest = () => !this.disposed && this.renameGeneration.get(id) === generation;
    try {
      const updated = await this.port.rename(id, accepted.name, this.lifetime.signal);
      if (!latest()) return false;
      this.revision += 1;
      if (this.find(id)) this.replaceName(id, updated.name);
      if (activity.renameTargetId === id) activity.renameError = "";
      return true;
    } catch (error) {
      if (!latest()) return false;
      if (outcomeUnknown(error)) {
        const refreshed = await this.refreshComputer(id);
        if (!latest()) return false;
        if (refreshed?.name === accepted.name) {
          if (activity.renameTargetId === id) activity.renameError = "";
          return true;
        }
        const savedName = refreshed?.name ?? previousName;
        if (savedName !== undefined && this.find(id)) this.replaceName(id, savedName);
      } else if (previousName !== undefined && this.find(id)) {
        this.replaceName(id, previousName);
      }
      const message = renameMessage(error);
      activity.renameTargetId = id;
      activity.renameError = message;
      toast.error(message);
      return false;
    } finally {
      if (this.pendingRenames.get(id)?.generation === generation) this.pendingRenames.delete(id);
    }
  }

  async createCloud(name: string, size?: CloudComputerSize, workRegion?: WorkRegion): Promise<ComputerRecord | null> {
    const { activity } = this.store;
    if (this.disposed || activity.creating || activity.deletingId) return null;
    const existing = new Set(this.store.directory.computers.map((item) => item.computerId));
    activity.creating = true;
    activity.createError = "";
    activity.createRefusal = "";
    activity.createPlanRefused = false;
    activity.createLimitReached = false;
    try {
      const { metrics: _metrics, ...created } = await this.port.create(name, this.lifetime.signal, size, (workRegion ?? await this.workRegion()) || undefined);
      if (this.disposed) return null;
      this.revision += 1;
      if (!this.find(created.computerId)) {
        this.store.directory.computers = [...this.store.directory.computers, created];
        this.persistCache();
      }
      void this.started(created.computerId);
      return this.find(created.computerId) ?? created;
    } catch (error) {
      if (this.disposed) return null;
      if (error instanceof DokodServerError && error.reason === "RESOURCE_EXHAUSTED") {
        activity.createError = localizeError(error, t("computers.computer.errors.computerLimitReached")).message;
        activity.createLimitReached = true;
        return null;
      }
      // A plan limit the top plan also has offers no upgrade, but is still the plan's refusal.
      if (planUpgradeRefusalOf(error) || (error instanceof DokodServerError && error.reason === "PLAN_LIMIT_REACHED")) {
        activity.createRefusal = planUpgradeRefusalOf(error);
        activity.createError = activity.createRefusal === "time" ? computerTimeShortMessage() : errorMessage(error);
        activity.createPlanRefused = true;
        activity.createLimitReached = true;
        return null;
      }
      await this.refresh();
      if (this.disposed) return null;
      // A computer new since the create began is shown and followed, but an
      // unconfirmed reply is never returned as this create's result.
      const recovered = this.store.directory.computers.find(
        (item) => isCloudComputer(item.kind) && !existing.has(item.computerId),
      );
      if (recovered) void this.started(recovered.computerId);
      else activity.createError = errorMessage(error);
      return null;
    } finally {
      if (!this.disposed) activity.creating = false;
    }
  }

  dismissCreateError(): void {
    this.store.activity.createError = "";
    this.store.activity.createRefusal = "";
    this.store.activity.createPlanRefused = false;
    this.store.activity.createLimitReached = false;
  }

  started(id: string): Promise<ComputerRecord | null> {
    const known = this.startups.get(id);
    if (known) return known;
    const startup = new Promise<ComputerRecord | null>((resolve) => {
      let settled = false;
      const finish = (record: ComputerRecord | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        release();
        this.lifetime.signal.removeEventListener("abort", abandon);
        this.startups.delete(id);
        resolve(record);
      };
      const abandon = () => finish(null);
      // Hints bring every change before the deadline; nothing polls.
      const check = () => {
        const record = this.find(id);
        if (!record || record.startupErrorCode) finish(null);
        else if (!starting(record)) finish(record);
      };
      const release = subscribe(this.store.directory, check);
      this.lifetime.signal.addEventListener("abort", abandon, { once: true });
      const deadline = setTimeout(() => {
        void this.refreshComputer(id).then(() => {
          if (settled) return;
          if (!this.disposed && starting(this.find(id))) {
            this.store.activity.createError = t("computers.management.errors.computerStartTimedOut");
            this.store.activity.createLimitReached = false;
            finish(null);
          } else check();
        });
      }, this.startupDeadlineMs);
      if (this.disposed) abandon();
      else check();
    });
    if (this.startups.has(id) || !starting(this.find(id))) return startup;
    this.startups.set(id, startup);
    return startup;
  }

  prepareRemove(): void {
    if (this.store.activity.deletingId) return;
    this.store.activity.deleteError = "";
  }

  prepareKeep(): void {
    this.store.activity.keepError = "";
  }

  async keep(ids: readonly string[]): Promise<boolean> {
    const { activity } = this.store;
    if (this.disposed || activity.keeping || ids.length === 0) return false;
    activity.keeping = true;
    activity.keepError = "";
    let saved = false;
    try {
      await this.port.keep(ids, this.lifetime.signal);
      saved = true;
    } catch (error) {
      if (this.disposed) return false;
      activity.keepError = errorMessage(error);
    }
    // Read after a failure too: the plan, or a computer in the choice, may have changed.
    this.revision += 1;
    await this.refresh();
    if (this.disposed) return false;
    activity.keeping = false;
    return saved;
  }

  async remove(id: string, options?: DeleteComputerOptions): Promise<boolean> {
    const { activity } = this.store;
    if (!id || this.disposed || activity.deletingId) return false;
    activity.deletingId = id;
    activity.deleteError = "";
    this.revision += 1;
    this.recordGeneration.set(id, (this.recordGeneration.get(id) ?? 0) + 1);
    try {
      try {
        await this.port.remove(id, this.lifetime.signal, options);
      } catch (error) {
        // Already deleted, for example by an earlier attempt whose reply was lost.
        if (!(error instanceof DokodServerError && error.reason === "NOT_FOUND")) throw error;
      }
      if (this.disposed) return false;
      this.localMac?.forget(id);
      this.forget(id);
      return true;
    } catch (error) {
      if (this.disposed) return false;
      if (outcomeUnknown(error)) {
        await this.refresh();
        if (this.disposed) return false;
        if (!this.store.directory.error && !this.find(id)) {
          this.localMac?.forget(id);
          this.forget(id);
          return true;
        }
      }
      activity.deletingId = "";
      activity.deleteError = deleteMessage(error);
      return false;
    }
  }

  /** Drops a computer that left the directory. */
  private forget(id: string): void {
    const { activity, directory, listed } = this.store;
    this.revision += 1;
    this.recordGeneration.set(id, (this.recordGeneration.get(id) ?? 0) + 1);
    directory.computers = directory.computers.filter((item) => item.computerId !== id);
    if (directory.staleIds?.[id]) {
      // The Server's answer that the computer is gone replaces an earlier failed read of it.
      const nextStale = { ...directory.staleIds };
      delete nextStale[id];
      directory.staleIds = nextStale;
    }
    this.markAnswered(id);
    delete listed.metrics[id];
    if (activity.deletingId === id) activity.deletingId = "";
    this.persistCache();
  }

  /** The Server answered for this computer; its entry stays current through a failed list read. */
  private markAnswered(id: string): void {
    this.answeredDuringRead.add(id);
    if (this.store.directory.answeredIds?.[id]) return;
    this.store.directory.answeredIds = { ...this.store.directory.answeredIds, [id]: true };
  }

  private replaceName(id: string, name: string): void {
    this.store.directory.computers = this.store.directory.computers.map((item) =>
      item.computerId === id ? { ...item, name } : item,
    );
    this.persistCache();
  }

  private persistCache(): void {
    if (!this.accountId) return;
    writeLocalReadCache(this.accountId, "computers", "list", this.store.directory.computers.slice(0, 50));
  }

  private async readAll(): Promise<{ items: Computer[]; removed: RemovedComputer[]; pendingSuspension?: ComputerPage["pendingSuspension"] }> {
    const seen = new Set<string>();
    const items: Computer[] = [];
    let removed: RemovedComputer[] = [];
    let pendingSuspension: ComputerPage["pendingSuspension"];
    let offset = 0;
    for (let page = 0; page < pageLimit; page += 1) {
      const result = await this.port.list(offset, this.lifetime.signal);
      if (page === 0) ({ removed, pendingSuspension } = result);
      for (const computer of result.computers) {
        if (seen.has(computer.computerId)) continue;
        seen.add(computer.computerId);
        items.push(computer);
      }
      if (!result.hasMore) return { items, removed, pendingSuspension };
      if (result.computers.length === 0) throw new Error(t("workspaces.errors.paginationStalled"));
      offset += result.computers.length;
    }
    throw new Error(t("workspaces.errors.directoryTooLarge"));
  }

  dispose(): void {
    if (this.disposed) return;
    this.localMac?.dispose();
    this.lifetime.abort();
  }
}

/** A Cloud Computer still being created, started or woken, with no recorded startup failure. */
function starting(computer: Pick<ComputerRecord, "status" | "startupErrorCode"> | undefined): boolean {
  if (!computer || computer.startupErrorCode) return false;
  return (
    computer.status === "pending" ||
    computer.status === "creating" ||
    computer.status === "starting" ||
    computer.status === "waking"
  );
}

/** The change may or may not have been applied: the reply never arrived or the server failed mid-way. */
function outcomeUnknown(error: unknown): boolean {
  return (
    error instanceof DokodRequestError &&
    (error.uncertain || (error instanceof DokodClientError && error.kind === requestTimeoutReason))
  );
}

function renameMessage(error: unknown): string {
  if (error instanceof DokodServerError && error.reason === "PERMISSION_DENIED") {
    return t("workspaces.errors.renameOwnerOnly");
  }
  if (error instanceof DokodServerError && error.reason === "NOT_FOUND") {
    return t("workspaces.errors.workspaceNotFound");
  }
  return errorMessage(error);
}

function deleteMessage(error: unknown): string {
  if (error instanceof DokodServerError && error.reason === "PERMISSION_DENIED") {
    return t("workspaces.errors.deleteOwnerOnly");
  }
  return errorMessage(error);
}
