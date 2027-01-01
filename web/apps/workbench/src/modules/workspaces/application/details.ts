import type { WorkspaceDetail, WorkspaceSnapshot } from "../contract";
import {
  assessResources,
  expireMetrics,
  metricsFreshnessMs,
  type WorkspaceMetrics,
} from "../domain/metrics";
import type { WorkspacePort } from "../ports/workspacePort";
import { localMidnight } from "../domain/usage";
import { errorMessage } from "../../../shared/errors";
import { t } from "../../../i18n";

const DETAIL_CACHE_LIMIT = 8;

interface CachedWorkspaceDetail {
  tasks?: { items: WorkspaceDetail["tasks"]["items"]; cursor: string };
  metrics?: WorkspaceMetrics;
}

/** Tasks, metrics and usage of the shown Workspace. Owns `detail`; reads never start it. */
export class WorkspaceDetails {
  private readonly reads = { tasks: 0 };
  private usageRequest?: AbortController;
  private readonly cache = new Map<string, CachedWorkspaceDetail>();
  private metricsRequest: AbortController | null = null;
  private metricsExpiry: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly store: Pick<WorkspaceSnapshot, "detail">,
    private readonly port: WorkspacePort,
    private readonly signal: AbortSignal,
    private readonly onMetrics?: (
      computerId: string,
      metrics: WorkspaceMetrics,
    ) => void,
    private readonly acceptMetrics?: (
      computerId: string,
      metrics: WorkspaceMetrics,
    ) => boolean,
  ) {}

  cachedMetrics(computerId: string): WorkspaceMetrics | null {
    return this.cache.get(computerId)?.metrics ?? null;
  }

  forget(computerId: string): void {
    this.cache.delete(computerId);
  }

  /**
   * Aborts any in-flight metrics fetch for `computerId` when superseded by a
   * disk resize so pre-resize responses cannot overwrite post-resize state.
   */
  supersedeMetrics(computerId: string): void {
    if (!computerId || !this.shown(computerId) || !this.metricsRequest) return;
    this.metricsRequest.abort();
    this.metricsRequest = null;
    const latest = this.store.detail.metrics;
    latest.refreshing = false;
    latest.error = "";
    if (latest.phase === "loading") {
      latest.phase = "ready";
      if (!latest.items) {
        latest.assessment = assessResources(null);
      }
    }
  }

  /** Applies an optimistic or reconciled metrics snapshot into cache and the active detail view. */
  applyMetrics(computerId: string, metrics: WorkspaceMetrics): void {
    if (!computerId || this.signal.aborted) return;
    this.rememberCache(computerId, { metrics });
    if (!this.shown(computerId)) return;
    if (this.metricsExpiry !== null) {
      clearTimeout(this.metricsExpiry);
      this.metricsExpiry = null;
    }
    this.store.detail.metrics = {
      phase: "ready",
      error: "",
      refreshing: this.store.detail.metrics.refreshing,
      items: metrics,
      assessment: assessResources(metrics),
    };
    this.scheduleMetricsExpiry(computerId, metrics);
  }

  private scheduleMetricsExpiry(
    computerId: string,
    items: WorkspaceMetrics,
    controller?: AbortController,
  ): void {
    if (!items.available || items.observationOrigin !== "live" || items.stale) return;
    const remaining = Math.max(0, items.observation.sampledAt + metricsFreshnessMs - Date.now());
    this.metricsExpiry = setTimeout(() => {
      this.metricsExpiry = null;
      if (this.signal.aborted || controller?.signal.aborted || !this.shown(computerId)) return;
      const latest = this.store.detail.metrics;
      if (!latest.items) return;
      latest.items = expireMetrics(latest.items, Date.now());
      latest.assessment = assessResources(latest.items);
    }, remaining);
  }

  private rememberCache(computerId: string, patch: Partial<CachedWorkspaceDetail>): void {
    if (!computerId) return;
    const existing = this.cache.get(computerId) ?? {};
    this.cache.delete(computerId);
    this.cache.set(computerId, { ...existing, ...patch });
    while (this.cache.size > DETAIL_CACHE_LIMIT) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  /** Switches to `computerId`, seeding from a small LRU cache when available while fresh reads revalidate. */
  show(computerId: string): void {
    if (this.store.detail.computerId === computerId) return;
    this.reads.tasks += 1;
    this.cancelUsage();
    this.cancelMetrics();
    const next = emptyDetail(computerId);
    const cached = computerId ? this.cache.get(computerId) : undefined;
    if (cached) {
      this.cache.delete(computerId);
      this.cache.set(computerId, cached);
      if (cached.tasks) {
        next.tasks = {
          phase: "ready",
          error: "",
          olderError: "",
          refreshing: false,
          items: cached.tasks.items,
          cursor: cached.tasks.cursor,
        };
      }
      if (cached.metrics) {
        const items = expireMetrics(cached.metrics, Date.now());
        next.metrics = {
          phase: "ready",
          error: "",
          refreshing: false,
          items,
          assessment: assessResources(items),
        };
      }
    }
    Object.assign(this.store.detail, next);
  }

  loadTasks(computerId: string, older = false): void {
    void this.readTasks(computerId, older);
  }

  cancelUsage(): void {
    this.usageRequest?.abort();
    this.usageRequest = undefined;
  }

  async loadUsage(computerId: string, older = false): Promise<void> {
    this.cancelUsage();
    this.usageRequest = new AbortController();
    const signal = AbortSignal.any([this.signal, this.usageRequest.signal]);
    const usage = this.store.detail.usage;
    if (usage.phase === "ready") usage.refreshing = true;
    else usage.phase = "loading";
    let cursor = older ? usage.cursor : "";
    let observedAt = older ? usage.observedAt : 0;
    const items: typeof usage.items = [];
    // Window minutes come from the account's usage record; failing to read
    // them leaves the figure unknown and never fails the event history.
    const windowMinutes = older ? undefined : this.port.windowMinutes(computerId, signal).catch(() => null);
    try {
      // The last event before midnight carries the state into today.
      // A history click always appends just one page.
      do {
        const page = await this.port.usage(computerId, cursor, signal);
        if (signal.aborted) return;
        observedAt ||= page.observedAt;
        cursor = page.nextCursor;
        items.push(...page.entries);
      } while (!older && cursor && items.at(-1)!.createdAt >= localMidnight(observedAt));
      usage.items = older ? usage.items.concat(items) : items;
      if (windowMinutes) {
        const minutes = await windowMinutes;
        if (signal.aborted) return;
        usage.windowMinutes = minutes;
      }
      Object.assign(usage, { phase: "ready", error: "", olderError: "", refreshing: false, cursor, observedAt });
    } catch (error) {
      if (signal.aborted) return;
      if (older) {
        usage.refreshing = false;
        usage.olderError = errorMessage(error);
      } else {
        failSlice(usage, errorMessage(error));
      }
    }
  }

  cancelMetrics(): void {
    this.metricsRequest?.abort();
    this.metricsRequest = null;
    if (this.metricsExpiry !== null) clearTimeout(this.metricsExpiry);
    this.metricsExpiry = null;
  }


  async loadMetrics(computerId: string): Promise<void> {
    this.cancelMetrics();
    const controller = new AbortController();
    this.metricsRequest = controller;
    const current = this.store.detail.metrics;
    if (current.items) {
      current.items = expireMetrics(current.items, Date.now());
      current.assessment = assessResources(current.items);
    }
    if (current.phase === "idle" || current.phase === "error") current.phase = "loading";
    else current.refreshing = true;
    const live = () => !this.signal.aborted && !controller.signal.aborted && this.shown(computerId);
    try {
      const result = await this.port.metrics(computerId, controller.signal);
      if (!live()) return;
      const items = expireMetrics(result, Date.now());
      if (this.acceptMetrics && !this.acceptMetrics(computerId, items)) {
        const latest = this.store.detail.metrics;
        latest.refreshing = false;
        latest.error = "";
        latest.phase = "ready";
        if (latest.items) {
          latest.items = expireMetrics(latest.items, Date.now());
          latest.assessment = assessResources(latest.items);
          this.scheduleMetricsExpiry(computerId, latest.items, controller);
        } else {
          latest.assessment = assessResources(null);
        }
        return;
      }
      this.rememberCache(computerId, { metrics: items });
      this.onMetrics?.(computerId, items);
      this.store.detail.metrics = {
        phase: "ready",
        error: "",
        refreshing: false,
        items,
        assessment: assessResources(items),
      };
      this.scheduleMetricsExpiry(computerId, items, controller);
    } catch (error) {
      if (!live()) return;
      failSlice(this.store.detail.metrics, errorMessage(error));
      this.store.detail.metrics.assessment = {
        tone: "neutral",
        label: t("workspaces.metrics.assessment.fetchFailed"),
        message: t("workspaces.metrics.assessment.fetchFailedMessage"),
      };
    } finally {
      if (this.metricsRequest === controller) this.metricsRequest = null;
    }
  }

  private async readTasks(computerId: string, older = false): Promise<void> {
    const token = ++this.reads.tasks;
    const tasks = this.store.detail.tasks;
    const cursor = older ? tasks.cursor : "";
    if (older && !cursor) return;
    if (tasks.phase === "idle") tasks.phase = "loading";
    else tasks.refreshing = true;
    try {
      const page = await this.port.tasks(computerId, this.signal, { cursor: cursor || undefined, limit: 30 });
      if (!this.current(computerId, "tasks", token)) return;
      const items = older
        ? appendUniqueTasks(tasks.items, page.items)
        : page.items;
      if (!older) {
        this.rememberCache(computerId, { tasks: { items: page.items, cursor: page.nextCursor } });
      }
      this.store.detail.tasks = {
        phase: "ready",
        error: "",
        olderError: "",
        refreshing: false,
        items,
        cursor: page.nextCursor,
      };
    } catch (error) {
      if (!this.current(computerId, "tasks", token)) return;
      if (older) {
        tasks.refreshing = false;
        tasks.olderError = errorMessage(error);
      } else {
        failSlice(this.store.detail.tasks, errorMessage(error));
      }
    }
  }


  private shown(computerId: string): boolean {
    return !this.signal.aborted && this.store.detail.computerId === computerId;
  }

  private current(computerId: string, slice: keyof typeof this.reads, token: number): boolean {
    return this.shown(computerId) && token === this.reads[slice];
  }
}

export function emptyDetail(computerId: string): WorkspaceDetail {
  return {
    computerId,
    usage: { phase: "idle", error: "", olderError: "", refreshing: false, items: [], cursor: "", observedAt: 0, windowMinutes: null },
    tasks: { phase: "idle", error: "", olderError: "", refreshing: false, items: [], cursor: "" },
    metrics: emptyMetrics(),
  };
}

function appendUniqueTasks(
  existing: WorkspaceDetail["tasks"]["items"],
  incoming: WorkspaceDetail["tasks"]["items"],
): WorkspaceDetail["tasks"]["items"] {
  const seen = new Set(existing.map((item) => item.id));
  const merged = [...existing];
  for (const item of incoming) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

function emptyMetrics(): WorkspaceDetail["metrics"] {
  return { phase: "idle", error: "", refreshing: false, items: null, assessment: assessResources(null) };
}

function failSlice(slice: { phase: string; error: string; refreshing: boolean }, message: string): void {
  slice.refreshing = false;
  slice.error = message;
  if (slice.phase !== "ready") slice.phase = "error";
}
