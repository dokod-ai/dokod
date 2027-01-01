import { proxy, ref } from "valtio/vanilla";
import { t } from "../../../i18n";
import { combineAbortSignals } from "../../../shared/combineAbortSignals";
import {
  fetchNextDedupedOutputPage,
  mapOutputSearchItem,
  openOutputSearchItem,
} from "../../../shared/outputSearchItems";
import type { AgentWorkbenchService } from "../../agent/contract";
import {
  buildHomeOutputLocateTarget,
  mergeLatestOutputs,
  type HomeOutputItem,
} from "../domain/homeOutputs";
import type {
  HomeOutputsActionsPort,
  HomeOutputsApiPort,
  HomeOutputsThumbnailsPort,
} from "../ports/home-outputs";

/** How old the list may be before opening the tab reads it again; not every change is announced. */
const FRESH_MS = 10_000;
/** Changes announced this close together share one read. */
const SYNC_DELAY_MS = 250;
const activeRunStates = new Set(["pending", "running", "cancel_requested"]);

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export interface HomeOutputsSnapshot {
  readonly items: readonly HomeOutputItem[];
  readonly loading: boolean;
  readonly loaded: boolean;
  readonly refreshing: boolean;
  readonly error: string;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly loadMoreError: string;
  readonly loadMorePaused: boolean;
}

export interface HomeOutputOpenOptions {
  readonly openPullRequest?: (
    repository: string,
    number: number,
    externalUrl?: string,
  ) => boolean;
  readonly onBeforeOpen?: () => void;
}

function defaultOpenExternalUrl(url: string): void {
  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

/**
 * Application service for the Home right-rail Outputs tab.
 * Reuses the Search → Outputs server data source (`GET /v1/search/outputs`),
 * cursor pagination logic, and output opening router. Loads when the user views
 * the tab, or slightly earlier through `prewarm` once the tab is enabled, and
 * follows realtime hints through `watch`.
 * Pure DB snapshot read; never wakes a sandbox or renews a lease.
 */
export class HomeOutputsService {
  declare readonly _serviceBrand: undefined;

  private readonly state = proxy<Mutable<HomeOutputsSnapshot>>({
    items: ref([]),
    loading: false,
    loaded: false,
    refreshing: false,
    error: "",
    hasMore: false,
    loadingMore: false,
    loadMoreError: "",
    loadMorePaused: false,
  });
  readonly store: HomeOutputsSnapshot = this.state;

  private nextCursor = "";
  private visible = false;
  private listReadAt = 0;
  /** A change was announced since the last read started. */
  private dirty = false;
  private syncTimer: ReturnType<typeof setTimeout> | undefined;
  private syncController: AbortController | undefined;
  private readonly runStates = new Map<string, string>();
  private loadController: AbortController | undefined;
  private loadMoreController: AbortController | undefined;
  private readonly lifetime = new AbortController();
  private disposed = false;

  constructor(
    private readonly api: HomeOutputsApiPort,
    private readonly actions?: HomeOutputsActionsPort,
    private readonly thumbnails?: HomeOutputsThumbnailsPort,
  ) {}

  /** The Outputs tab came on show: reads what is missing, changed or no longer fresh, keeping the list up meanwhile. */
  activate(): void {
    if (this.disposed) return;
    this.visible = true;
    this.readIfNeeded(false);
  }

  /** The Outputs tab left the screen; changes from now on are read when it is back. */
  deactivate(): void {
    this.visible = false;
    clearTimeout(this.syncTimer);
    this.syncTimer = undefined;
  }

  /** Follows the hints that announce new, changed or removed outputs until released. */
  watch(realtime: Pick<AgentWorkbenchService, "onRealtimeHint">): () => void {
    if (this.disposed) return () => {};
    const changed = () => this.markChanged();
    const releases = [
      realtime.onRealtimeHint("dokod.thread.run.outputs.changed", { apply: changed, reread: changed }),
      realtime.onRealtimeHint("dokod.task.pull_requests.changed", { apply: changed, reread: changed }),
      // Web previews have no hint of their own; a Run that settles covers those it published.
      realtime.onRealtimeHint("dokod.thread.changed", {
        apply: ({ threadId, currentRunState, threadState }) => {
          if (this.threadChangesOutputs(threadId, currentRunState, threadState)) changed();
        },
        reread: changed,
      }),
    ];
    // Hints sent while nobody listened are lost.
    changed();
    return () => {
      for (const release of releases) release();
    };
  }

  /**
   * Reads page 1 ahead of the first open. Shares its in-flight read and result
   * with `activate`, and stays silent on failure so opening loads as usual.
   */
  prewarm(): void {
    if (this.disposed || this.visible) return;
    this.readIfNeeded(true);
  }

  /** Reloads from page 1 while keeping already-loaded items on screen. */
  refresh(): void {
    if (this.disposed) return;
    void this.fetchInitial(this.state.items.length > 0);
  }

  /** Retries initial loading after an error. */
  retry(): void {
    if (this.disposed) return;
    void this.fetchInitial(false);
  }

  /** Loads the next cursor page, deduplicating against already-loaded items. */
  loadMore(): void {
    if (this.disposed) return;
    void this.fetchMore();
  }

  /** Resumes pagination after a load-more failure or empty-dedup pause. */
  retryLoadMore(): void {
    if (this.disposed) return;
    this.state.loadMoreError = "";
    this.state.loadMorePaused = false;
    void this.fetchMore();
  }

  /** Opens an output item via the same target resolution as Search → Outputs. */
  openOutput(item: HomeOutputItem, options?: HomeOutputOpenOptions): void {
    if (this.disposed) return;
    openOutputSearchItem(item, {
      onBeforeOpen: options?.onBeforeOpen,
      openPullRequest: options?.openPullRequest,
      openDriveItem: (driveItemId) => this.actions?.openDriveItem(driveItemId),
      openAttachment: (target) => this.actions?.openAttachment(target as HomeOutputItem),
      openWebPreview: (url) => this.actions?.openWebPreview(url) ?? false,
      openExternalUrl: (url) => {
        if (this.actions) {
          this.actions.openExternalUrl(url);
        } else {
          defaultOpenExternalUrl(url);
        }
      },
      locateOutput: (target) => {
        this.locateOutput(target as HomeOutputItem, {
          onBeforeLocate: options?.onBeforeOpen,
        });
      },
    });
  }

  /** Locates an output item in the conversation or task that produced it. */
  locateOutput(
    item: HomeOutputItem,
    options?: { readonly onBeforeLocate?: () => void },
  ): void {
    if (this.disposed) return;
    const target = buildHomeOutputLocateTarget(item);
    if (!target) return;
    options?.onBeforeLocate?.();
    this.actions?.locateConversation(target);
  }

  /** Reports whether this output can resolve a preview thumbnail asynchronously. */
  canResolveThumbnail(item: HomeOutputItem): boolean {
    if (this.disposed || !this.thumbnails) return false;
    return this.thumbnails.canResolveThumbnail(item);
  }

  /** Synchronously reads an already-cached thumbnail or video poster URL. */
  peekThumbnailUrl(item: HomeOutputItem): string | null {
    if (this.disposed || !this.thumbnails) return null;
    return this.thumbnails.peekThumbnailUrl(item);
  }

  /** Resolves an existing preview thumbnail URL without downloading original files. */
  async resolveThumbnailUrl(item: HomeOutputItem, signal: AbortSignal): Promise<string | null> {
    if (this.disposed || !this.thumbnails) return null;
    const { signal: combined, dispose: releaseSignal } = combineAbortSignals([
      signal,
      this.lifetime.signal,
    ]);
    try {
      return await this.thumbnails.resolveThumbnailUrl(item, combined);
    } finally {
      releaseSignal();
    }
  }

  /** Marks a preview thumbnail URL as failed in shared caches. */
  markThumbnailFailed(item: HomeOutputItem): void {
    if (this.disposed) return;
    this.thumbnails?.markThumbnailFailed?.(item);
  }

  dispose(): void {
    this.disposed = true;
    this.loadController?.abort();
    this.loadController = undefined;
    this.deactivate();
    this.abortLoadMore();
    this.lifetime.abort();
  }

  private readIfNeeded(prewarm: boolean): void {
    if (this.state.loading || this.state.refreshing) return;
    if (!this.state.loaded) void this.fetchInitial(false, prewarm);
    else if (this.dirty || Date.now() - this.listReadAt >= FRESH_MS) void this.sync();
  }

  private threadChangesOutputs(
    threadId: string,
    runState: string | undefined,
    thread: { readonly status?: string; readonly title?: string } | undefined,
  ): boolean {
    const before = this.runStates.get(threadId);
    if (runState) this.runStates.set(threadId, runState);
    const belongs = (item: HomeOutputItem) =>
      (item.taskThreadId ?? item.sourceConversationId) === threadId;
    if (thread?.status === "deleted") {
      this.runStates.delete(threadId);
      this.state.items = ref(this.state.items.filter((item) => !belongs(item)));
      return true;
    }
    if (runState && runState !== before && !activeRunStates.has(runState)) return true;
    const title = thread?.title?.trim();
    return Boolean(title) && this.state.items.some(
      (item) => belongs(item) && (item.taskTitle ?? item.sourceConversationTitle) !== title,
    );
  }

  private markChanged(): void {
    this.dirty = true;
    this.scheduleSync();
  }

  private scheduleSync(): void {
    if (this.disposed || !this.visible || !this.dirty || this.syncTimer !== undefined) return;
    this.syncTimer = setTimeout(() => {
      this.syncTimer = undefined;
      void this.sync();
    }, SYNC_DELAY_MS);
  }

  /**
   * Reads page 1 again without a loading state and merges it into the loaded pages. A failure keeps the list and is
   * made up for by the next change, reconnect or open.
   */
  private async sync(): Promise<void> {
    // The read under way schedules another one when it ends if something changed meanwhile.
    if (this.disposed || !this.state.loaded || this.state.loading || this.state.refreshing || this.syncController) return;
    const controller = new AbortController();
    this.syncController = controller;
    this.dirty = false;
    const startedAt = Date.now();
    const { signal, dispose: releaseSignal } = combineAbortSignals([
      controller.signal,
      this.lifetime.signal,
    ]);
    let read = false;
    try {
      const result = await this.api.outputs("", signal);
      if (signal.aborted) return;
      const nextCursor = result.nextCursor ?? "";
      const { items, keptOlder } = mergeLatestOutputs(
        result.items.map(mapOutputSearchItem),
        this.state.items,
        Boolean(nextCursor),
      );
      if (!keptOlder) {
        // Paging goes on from the fresh page; otherwise it goes on from where the loaded pages end.
        this.abortLoadMore();
        this.nextCursor = nextCursor;
        this.state.hasMore = Boolean(nextCursor);
        this.state.loadMoreError = "";
        this.state.loadMorePaused = false;
      }
      this.state.items = ref(items);
      this.state.error = "";
      this.listReadAt = startedAt;
      read = true;
    } catch {
      if (!signal.aborted) this.dirty = true;
    } finally {
      releaseSignal();
      if (this.syncController === controller) {
        this.syncController = undefined;
        if (read) this.scheduleSync();
      }
    }
  }

  private abortLoadMore(): void {
    this.loadMoreController?.abort();
    this.loadMoreController = undefined;
    this.state.loadingMore = false;
  }

  private async fetchInitial(preserveItems: boolean, prewarm = false): Promise<void> {
    const controller = new AbortController();
    const startedAt = Date.now();
    this.loadController?.abort();
    this.loadController = controller;
    this.syncController?.abort();
    this.syncController = undefined;
    this.dirty = false;
    this.abortLoadMore();

    const { signal, dispose: releaseSignal } = combineAbortSignals([
      controller.signal,
      this.lifetime.signal,
    ]);
    if (preserveItems) {
      this.state.refreshing = true;
    } else {
      this.state.loading = true;
      this.state.error = "";
      this.state.hasMore = false;
    }
    this.state.loadMoreError = "";
    this.state.loadMorePaused = false;

    try {
      const result = await this.api.outputs("", signal);
      if (signal.aborted || this.loadController !== controller) return;
      this.listReadAt = startedAt;
      const mapped = result.items.map(mapOutputSearchItem);
      this.nextCursor = result.nextCursor ?? "";
      this.state.items = ref(mapped);
      this.state.loaded = true;
      this.state.error = "";
      this.state.hasMore = Boolean(this.nextCursor);
      this.state.loadMoreError = "";
      this.state.loadMorePaused = false;
    } catch {
      if (signal.aborted || this.loadController !== controller) return;
      if (prewarm) {
        // Opened while the prewarm was in flight: load again as a normal open.
        if (this.visible) void this.fetchInitial(preserveItems);
        return;
      }
      if (!preserveItems) {
        this.nextCursor = "";
        this.state.items = ref([]);
        this.state.loaded = true;
        this.state.hasMore = false;
      }
      this.state.error = t("common.commandPalette.searchFailed");
    } finally {
      releaseSignal();
      if (this.loadController === controller) {
        this.loadController = undefined;
        this.state.loading = false;
        this.state.refreshing = false;
        if (!this.state.error) this.scheduleSync();
      }
    }
  }

  private async fetchMore(): Promise<void> {
    if (
      this.state.loading ||
      this.state.refreshing ||
      this.state.loadingMore ||
      this.state.loadMoreError ||
      this.state.loadMorePaused ||
      !this.nextCursor
    ) {
      return;
    }

    const controller = new AbortController();
    this.abortLoadMore();
    this.loadMoreController = controller;
    this.state.loadingMore = true;
    this.state.loadMoreError = "";
    this.state.loadMorePaused = false;

    const { signal, dispose: releaseSignal } = combineAbortSignals([
      controller.signal,
      this.lifetime.signal,
    ]);
    try {
      const page = await fetchNextDedupedOutputPage({
        existingIds: this.state.items.map((item) => item.id),
        initialCursor: this.nextCursor,
        fetchPage: (cursor) => this.api.outputs("", signal, { cursor }),
        mapItems: (rawItems) => rawItems.map(mapOutputSearchItem),
        isCancelled: () => signal.aborted || this.loadMoreController !== controller,
        onCursorAdvance: (nextCursor) => {
          this.nextCursor = nextCursor;
        },
      });
      if (page.cancelled) return;
      if (page.added.length > 0) {
        // A change read meanwhile may already have put one of them at the top.
        const shown = new Set(this.state.items.map((item) => item.id));
        this.state.items = ref([
          ...this.state.items,
          ...page.added.filter((item) => !shown.has(item.id)),
        ]);
      }
      this.state.hasMore = Boolean(this.nextCursor);
      this.state.loadMoreError = "";
      this.state.loadMorePaused = page.paused;
    } catch {
      if (signal.aborted || this.loadMoreController !== controller) return;
      this.state.hasMore = Boolean(this.nextCursor);
      this.state.loadMoreError = t("common.commandPalette.searchFailed");
    } finally {
      releaseSignal();
      if (this.loadMoreController === controller) {
        this.loadMoreController = undefined;
        this.state.loadingMore = false;
      }
    }
  }
}
