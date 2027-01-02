import type { WorkspaceMetrics as ListedMetrics } from "@dokod/sdk";
import { proxy, subscribe } from "valtio/vanilla";
import { subscribeKey } from "valtio/vanilla/utils";
import type { IComputerDirectory } from "../../computer-directory/contract";
import type {
  ComputerViewSnapshot,
  IComputerView,
  IWorkspaceCatalog,
  WorkspaceSnapshot,
  WorkspaceTerminalSink,
} from "../contract";
import {
  createDiskResizeMetricsGuard,
  expireMetrics,
  isStalePostResizeMetrics,
  projectOptimisticDiskResizeMetrics,
  selectFreshestAvailableMetrics,
  type DiskResizeMetricsGuard,
  type WorkspaceMetrics,
} from "../domain/metrics";
import {
  SPARKLINE_SAMPLE_CAPACITY,
  WorkspaceTelemetryHistoryBuffer,
} from "../domain/telemetrySparkline";
import { workspaceDirectory, type WorkspaceTab } from "../domain/workspace";
import type { TerminalTransport } from "../ports/terminalTransport";
import type { WorkspacePort } from "../ports/workspacePort";
import { ComputerView, emptyComputerView } from "./computerView";
import { emptyDiskResize, WorkspaceDiskResize } from "./diskResize";
import { WorkspaceTerminalSession, type RuntimeDirectory } from "./terminal";
import { WorkspaceResourceStatus } from "./resourceStatus";

const DEFAULT_DISK_RESIZE_RECONCILE_RETRY_DELAYS_MS: readonly number[] = [1_500, 3_500];

export interface WorkspaceServiceOptions {
  readonly diskResizeReconcileRetryDelaysMs?: readonly number[];
}

/**
 * The Workspace page. Computers come from the computer directory; each slice
 * of the store has one owner:
 * - `activity.diskResize`: {@link WorkspaceDiskResize}
 * - `view`, `detail` and `files`: the page's {@link ComputerView}
 * - `terminal`: {@link WorkspaceTerminalSession}
 * The file view and terminal each track their own start; neither blocks the other.
 * The assistant chat shows a computer through a second {@link ComputerView} with a
 * store of its own; the one terminal and the disk expansion are shared by both.
 * This class owns `cardMetrics` and routes intents between the slices.
 */
export class WorkspaceService implements IWorkspaceCatalog {
  readonly _serviceBrand = undefined;
  readonly store: WorkspaceSnapshot;
  private readonly port: WorkspacePort;
  private readonly lifetime = new AbortController();
  private readonly runtime: RuntimeDirectory;
  private readonly disk: WorkspaceDiskResize;
  private readonly page: ComputerView;
  private readonly chat: ComputerView;
  private readonly terminal: WorkspaceTerminalSession;
  private readonly resources: WorkspaceResourceStatus;
  private readonly metricsHistory = new WorkspaceTelemetryHistoryBuffer(SPARKLINE_SAMPLE_CAPACITY);
  private readonly lastObservedDiskMib = new Map<string, number>();
  private readonly diskResizeGuards = new Map<string, DiskResizeMetricsGuard>();
  private readonly diskResizeReconcileControllers = new Map<string, AbortController>();
  private readonly diskResizeRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly diskResizeRetryDelaysMs: readonly number[];
  private readonly releaseDirectory: () => void;

  constructor(
    private readonly directory: IComputerDirectory,
    port: WorkspacePort,
    transport: TerminalTransport,
    options?: WorkspaceServiceOptions,
  ) {
    this.port = port;
    this.diskResizeRetryDelaysMs =
      options?.diskResizeReconcileRetryDelaysMs ?? DEFAULT_DISK_RESIZE_RECONCILE_RETRY_DELAYS_MS;
    this.store = proxy<WorkspaceSnapshot>({
      activity: { diskResize: emptyDiskResize() },
      ...emptyComputerView(),
      cardMetrics: {},
      cardMetricsRefreshing: {},
      cardMetricsHistory: {},
      diskResizes: {},
      terminal: { computerId: "", directory: "", phase: "idle", error: "", refusal: "", exitCode: null, waking: false },
    });
    const signal = this.lifetime.signal;
    const acceptMetrics = (id: string, metrics: WorkspaceMetrics): boolean =>
      !isStalePostResizeMetrics(this.activeDiskResizeGuard(id, Date.now()), metrics, Date.now());
    this.runtime = {
      find: (id) => directory.find(id),
      statusOf: (id) => directory.find(id)?.status ?? "",
      markRunning: (id) => {
        // The server just answered for the running Workspace; show it running until the record says otherwise.
        const record = directory.find(id);
        if (record && record.status !== "ready") directory.accept({ ...record, status: "ready" });
        void directory.refreshComputer(id);
      },
    };
    this.disk = new WorkspaceDiskResize(this.store, port, directory, signal, (event) => this.handleDiskResized(event));
    const observedMetrics = (id: string, metrics: WorkspaceMetrics): void => {
      const guard = this.activeDiskResizeGuard(id, Date.now());
      if (guard && !guard.settled && metrics.available) {
        this.settleDiskResizeGuard(id, guard);
      }
      this.store.cardMetrics[id] = metrics;
      this.recordMetricsHistory(id, metrics);
      this.resources.applyMetrics(id, metrics);
    };
    const viewOver = (store: ComputerViewSnapshot) =>
      new ComputerView(store, directory, port, this.runtime, signal, observedMetrics, acceptMetrics);
    this.page = viewOver(this.store);
    this.chat = viewOver(proxy(emptyComputerView()));
    this.resources = new WorkspaceResourceStatus(port, signal, acceptMetrics);
    this.terminal = new WorkspaceTerminalSession(this.store, port, transport, this.runtime, signal);
    let present = new Set(directory.store.directory.computers.map((item) => item.computerId));
    this.observeDiskSizes(directory.store.directory.computers);
    const releaseComputers = subscribe(directory.store.directory, () => {
      const next = new Set(directory.store.directory.computers.map((item) => item.computerId));
      for (const id of present) if (!next.has(id)) this.forget(id);
      present = next;
      this.observeDiskSizes(directory.store.directory.computers);
    });
    const listMetrics = () =>
      this.recordListMetrics(
        new Set(directory.store.directory.computers.map((item) => item.computerId)),
        directory.store.listed.metrics,
      );
    const releaseListed = subscribeKey(directory.store.listed, "revision", listMetrics);
    if (directory.store.listed.revision > 0) listMetrics();
    this.releaseDirectory = () => {
      releaseComputers();
      releaseListed();
    };
  }

  /** Drops a Workspace that left the directory, with everything shown for it. */
  private forget(id: string): void {
    this.page.forget(id);
    this.chat.forget(id);
    this.resources.forget(id);
    this.disk.forget(id);
    this.clearDiskResizeReconcile(id);
    this.diskResizeGuards.delete(id);
    this.lastObservedDiskMib.delete(id);
    delete this.store.diskResizes[id];
    delete this.store.cardMetrics[id];
    this.deleteMetricsHistory(id);
    this.terminal.forget(id);
  }

  /**
   * Records a disk expansion whenever a computer's recorded disk size grows,
   * whether this page expanded it or a later directory read revealed it.
   */
  private observeDiskSizes(computers: readonly { readonly computerId: string; readonly diskMib: number }[]): void {
    if (this.disposed) return;
    const now = Date.now();
    for (const { computerId: id, diskMib } of computers) {
      if (!Number.isFinite(diskMib) || diskMib <= 0) continue;
      const previousDiskMib = this.lastObservedDiskMib.get(id);
      if (previousDiskMib !== undefined && previousDiskMib > 0 && diskMib > previousDiskMib) {
        const existing = this.store.diskResizes[id];
        if (!existing || diskMib > existing.newDiskMib) {
          this.store.diskResizes[id] = { resizedAt: now, oldDiskMib: previousDiskMib, newDiskMib: diskMib };
        }
      }
      this.lastObservedDiskMib.set(id, diskMib);
    }
  }

  private get disposed(): boolean {
    return this.lifetime.signal.aborted;
  }

  private recordListMetrics(
    present: ReadonlySet<string>,
    listed: Readonly<Record<string, ListedMetrics | undefined>>,
  ): void {
    if (this.disposed) return;
    const now = Date.now();
    for (const id of present) {
      const metrics = listed[id];
      const current = this.store.cardMetrics[id];
      const guard = this.activeDiskResizeGuard(id, now);
      if (!metrics || (current?.available && !metrics.available && metrics.reason === "no_observation")) {
        if (current) this.store.cardMetrics[id] = expireMetrics(current, now);
        continue;
      }
      if (isStalePostResizeMetrics(guard, metrics, now)) {
        if (current) this.store.cardMetrics[id] = expireMetrics(current, now);
        continue;
      }
      if (guard && !guard.settled && metrics.available) {
        this.settleDiskResizeGuard(id, guard);
        const next = expireMetrics(metrics, now);
        this.store.cardMetrics[id] = next;
        this.recordMetricsHistory(id, next);
        this.applyMetrics(id, next);
        continue;
      }
      if (current?.available && metrics.available && current.observation.sampledAt > metrics.observation.sampledAt) {
        this.store.cardMetrics[id] = expireMetrics(current, now);
        continue;
      }
      const next = expireMetrics(metrics, now);
      this.store.cardMetrics[id] = next;
      this.recordMetricsHistory(id, next);
    }
    for (const id of Object.keys(this.store.cardMetrics)) {
      if (!present.has(id)) {
        delete this.store.cardMetrics[id];
        this.clearDiskResizeReconcile(id);
        this.diskResizeGuards.delete(id);
      }
    }
    this.pruneMetricsHistory(present);
  }

  async refreshCardMetrics(computerId: string): Promise<"updated" | "unchanged" | "failed" | undefined> {
    if (this.disposed || !this.directory.find(computerId) || this.store.cardMetricsRefreshing[computerId]) return;
    this.store.cardMetricsRefreshing[computerId] = true;
    try {
      const raw = await this.port.metrics(computerId, this.lifetime.signal);
      if (this.disposed || !this.directory.find(computerId)) return;
      const now = Date.now();
      const current = this.store.cardMetrics[computerId];
      if (
        !raw.available ||
        (current?.available && raw.observation.sampledAt < current.observation.sampledAt) ||
        isStalePostResizeMetrics(this.activeDiskResizeGuard(computerId, now), raw, now)
      ) {
        return "unchanged";
      }
      const next = expireMetrics(raw, now);
      if (!current?.available || raw.observation.sampledAt > current.observation.sampledAt) {
        this.store.cardMetrics[computerId] = next;
        this.recordMetricsHistory(computerId, next);
      }
      return next.available && !next.stale ? "updated" : "unchanged";
    } catch {
      if (!this.disposed && this.directory.find(computerId)) return "failed";
    } finally {
      delete this.store.cardMetricsRefreshing[computerId];
    }
  }

  /** Shows a newer snapshot wherever this computer's metrics are on screen or remembered. */
  private applyMetrics(id: string, metrics: WorkspaceMetrics): void {
    this.page.details.applyMetrics(id, metrics);
    this.chat.details.applyMetrics(id, metrics);
    this.resources.applyMetrics(id, metrics);
  }

  private recordMetricsHistory(id: string, metrics: Parameters<WorkspaceTelemetryHistoryBuffer["recordMetrics"]>[1]): void {
    if (this.metricsHistory.recordMetrics(id, metrics)) {
      this.store.cardMetricsHistory[id] = this.metricsHistory.get(id);
    }
  }

  private activeDiskResizeGuard(id: string, now: number): DiskResizeMetricsGuard | undefined {
    const guard = this.diskResizeGuards.get(id);
    if (!guard) return undefined;
    if (now >= guard.expiresAt) {
      this.diskResizeGuards.delete(id);
      return undefined;
    }
    return guard;
  }

  private clearDiskResizeRetry(id: string): void {
    const timer = this.diskResizeRetryTimers.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.diskResizeRetryTimers.delete(id);
    }
  }

  private clearDiskResizeReconcile(id: string): void {
    this.clearDiskResizeRetry(id);
    const controller = this.diskResizeReconcileControllers.get(id);
    if (controller) {
      controller.abort();
      this.diskResizeReconcileControllers.delete(id);
    }
  }

  private settleDiskResizeGuard(id: string, guard: DiskResizeMetricsGuard): void {
    // Keep the guard active until `guard.expiresAt` so late-arriving pre-resize
    // requests cannot roll disk usage back after new capacity is confirmed,
    // while stopping further post-resize reconciliation retries immediately.
    this.diskResizeGuards.set(id, { ...guard, settled: true });
    this.clearDiskResizeReconcile(id);
  }

  private isReconcileRetryEligible(computerId: string): boolean {
    const status = this.runtime.statusOf(computerId);
    return status !== "" && status !== "paused" && status !== "pausing" && status !== "offline";
  }

  private handleDiskResized(event: {
    computerId: string;
    oldDiskMib: number;
    newDiskMib: number;
  }): void {
    if (this.disposed || !event.computerId) return;
    const { computerId, oldDiskMib, newDiskMib } = event;
    this.clearDiskResizeReconcile(computerId);
    this.page.details.supersedeMetrics(computerId);
    this.chat.details.supersedeMetrics(computerId);
    this.resources.supersedeMetrics(computerId);

    const card = this.store.cardMetrics[computerId];
    const detail =
      this.store.detail.computerId === computerId
        ? this.store.detail.metrics.items
        : this.page.details.cachedMetrics(computerId);
    const resource = this.resources.cachedMetrics(computerId);
    const base = selectFreshestAvailableMetrics(detail, card, resource);
    const now = Date.now();
    if (Number.isFinite(newDiskMib) && newDiskMib > 0) {
      this.store.diskResizes[computerId] = {
        resizedAt: now,
        oldDiskMib: Number.isFinite(oldDiskMib) && oldDiskMib > 0 ? oldDiskMib : 0,
        newDiskMib,
      };
      this.lastObservedDiskMib.set(computerId, newDiskMib);
    }

    const guard = createDiskResizeMetricsGuard(base, { oldDiskMib, newDiskMib, now });
    if (guard) {
      this.diskResizeGuards.set(computerId, guard);
    } else {
      this.diskResizeGuards.delete(computerId);
    }

    const optimisticRaw = projectOptimisticDiskResizeMetrics(base, {
      oldDiskMib,
      newDiskMib,
    });
    const optimistic = optimisticRaw ? expireMetrics(optimisticRaw, now) : null;
    if (optimistic) {
      // Update displayed metrics only; keep the real telemetry history buffer
      // untouched so resolveAlignedSparklineSeries() aligns the temporary tail
      // while preserving pre-resize real samples once the new snapshot arrives.
      this.store.cardMetrics[computerId] = optimistic;
      this.applyMetrics(computerId, optimistic);
    }

    void this.reconcileDiskResizeMetrics(computerId, 0);
  }

  private scheduleDiskResizeReconcileRetry(computerId: string, attempt: number): void {
    if (this.disposed || attempt >= this.diskResizeRetryDelaysMs.length) return;
    if (!this.isReconcileRetryEligible(computerId)) return;
    this.clearDiskResizeRetry(computerId);
    const delay = this.diskResizeRetryDelaysMs[attempt]!;
    const timer = setTimeout(() => {
      this.diskResizeRetryTimers.delete(computerId);
      const guard = this.activeDiskResizeGuard(computerId, Date.now());
      if (this.disposed || !guard || guard.settled || !this.isReconcileRetryEligible(computerId)) {
        return;
      }
      void this.reconcileDiskResizeMetrics(computerId, attempt + 1);
    }, delay);
    this.diskResizeRetryTimers.set(computerId, timer);
  }

  /**
   * Immediately fetches a real read-only metrics snapshot after disk expansion
   * (never wakes sleeping sandboxes), ignoring lagging pre-resize snapshots.
   */
  private async reconcileDiskResizeMetrics(computerId: string, attempt: number): Promise<void> {
    if (this.disposed || !this.directory.find(computerId)) return;
    const previous = this.diskResizeReconcileControllers.get(computerId);
    previous?.abort();
    const controller = new AbortController();
    this.diskResizeReconcileControllers.set(computerId, controller);
    const signal = AbortSignal.any([this.lifetime.signal, controller.signal]);
    try {
      const raw = await this.port.metrics(computerId, signal);
      if (this.disposed || controller.signal.aborted || !this.directory.find(computerId)) return;
      const now = Date.now();
      const next = expireMetrics(raw, now);
      const guard = this.activeDiskResizeGuard(computerId, now);
      if (isStalePostResizeMetrics(guard, next, now)) {
        this.scheduleDiskResizeReconcileRetry(computerId, attempt);
        return;
      }
      if (!next.available) {
        if (guard && !guard.settled) this.scheduleDiskResizeReconcileRetry(computerId, attempt);
        return;
      }
      if (guard) {
        this.settleDiskResizeGuard(computerId, guard);
      } else {
        this.clearDiskResizeRetry(computerId);
      }
      this.store.cardMetrics[computerId] = next;
      this.recordMetricsHistory(computerId, next);
      this.applyMetrics(computerId, next);
    } catch {
      // Post-resize telemetry reconciliation is best-effort and never interrupts resize completion;
      // transient network failures reuse the bounded retry budget while the guard is still unsettled.
      if (this.disposed || controller.signal.aborted || !this.directory.find(computerId)) return;
      const guard = this.activeDiskResizeGuard(computerId, Date.now());
      if (guard && !guard.settled) {
        this.scheduleDiskResizeReconcileRetry(computerId, attempt);
      }
    } finally {
      if (this.diskResizeReconcileControllers.get(computerId) === controller) {
        this.diskResizeReconcileControllers.delete(computerId);
      }
    }
  }

  private deleteMetricsHistory(id: string): void {
    this.metricsHistory.delete(id);
    delete this.store.cardMetricsHistory[id];
  }

  private pruneMetricsHistory(present: ReadonlySet<string>): void {
    for (const removedId of this.metricsHistory.prune(present)) {
      delete this.store.cardMetricsHistory[removedId];
    }
    for (const id of Object.keys(this.store.cardMetricsHistory)) {
      if (!present.has(id)) delete this.store.cardMetricsHistory[id];
    }
  }

  get chatView(): IComputerView {
    return this.chat;
  }

  select(id: string): void {
    this.page.select(id);
  }

  inspect(computerId: string): void {
    this.page.inspect(computerId);
  }

  showTab(tab: WorkspaceTab, directory?: string): void {
    this.page.showTab(tab, directory);
  }

  showFiles(id: string, directory?: string): void {
    this.page.showFiles(id, directory);
  }

  wakeFiles(id: string, directory?: string): Promise<void> {
    return this.page.wakeFiles(id, directory);
  }

  refreshFiles(): void {
    this.page.refreshFiles();
  }

  readDirectory: WorkspacePort["files"] = (id, path, offset, signal) =>
    this.port.files(id, path, offset, signal);

  async wakeDirectory(id: string): Promise<void> {
    await this.port.prepareFiles(id, this.lifetime.signal);
    this.runtime.markRunning(id);
  }

  loadOlderUsage(): void {
    this.page.loadOlderUsage();
  }

  loadOlderTasks(): void {
    this.page.loadOlderTasks();
  }

  connectTerminal(id: string, directory = "."): Promise<void> {
    if (this.disposed) return Promise.resolve();
    // Views offer no connect for a directory outside the Workspace; nothing is dialed.
    const path = workspaceDirectory(directory, this.directory.find(id));
    if (!path) return Promise.resolve();
    return this.terminal.connect(id, path);
  }

  subscribeTerminal(sink: WorkspaceTerminalSink): () => void {
    return this.terminal.subscribe(sink);
  }

  writeTerminal(bytes: Uint8Array): void {
    this.terminal.write(bytes);
  }

  resizeTerminal(cols: number, rows: number): void {
    this.terminal.resize(cols, rows);
  }

  openDiskResize(id: string): void {
    if (!this.disposed) void this.disk.open(id);
  }

  closeDiskResize(): void {
    if (!this.disposed) this.disk.close();
  }

  resizeDisk(diskMib: number): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false);
    return this.disk.resize(diskMib);
  }

  dispose(): void {
    if (this.disposed) return;
    for (const id of [...this.diskResizeReconcileControllers.keys()]) {
      this.clearDiskResizeReconcile(id);
    }
    for (const id of [...this.diskResizeRetryTimers.keys()]) {
      this.clearDiskResizeRetry(id);
    }
    this.diskResizeGuards.clear();
    this.page.details.cancelMetrics();
    this.chat.details.cancelMetrics();
    this.resources.close();
    this.lifetime.abort();
    this.releaseDirectory();
    this.disk.clear();
    this.metricsHistory.clear();
    this.terminal.dispose();
  }
}
