import {
  DokodServerError,
  type MatterConversationReply,
  type MatterDetail,
  type MatterMilestone,
  type MatterSummary,
  type ThreadPublishedFilePreview,
  type ThreadSummary,
  type UpdateMatterInput,
} from "@dokod/sdk";
import type { MatterLocateSource } from "../../../shared/chat/bubbleMatterContext";
import { errorMessage } from "../../../shared/errors";
import {
  resolveMilestoneSliceTargetId,
  resolveSliceMessageId,
  resolveSourceMilestoneId,
} from "../domain/matterLocalFastPath";
import {
  matterLocationToLocateTarget,
  resolveMatterLatestMessage,
  type MatterLatestMessage,
} from "../domain/matterPeek";
import type { ConversationLocateTarget } from "../domain/taskConversationTarget";
import { mergeBy, mergeRouterContexts } from "../domain/mergeRouterContexts";
import type {
  AssistantMattersClient,
  MatterDrafts,
  MattersRealtimeSource,
  MattersStoreSnapshot,
  MutableMattersStore,
  ReadTaskPublishedFiles,
} from "./matters-service";

function isNotFoundMatterError(err: unknown): boolean {
  return err instanceof DokodServerError && err.reason === "NOT_FOUND";
}

const RECENT_PAGE_SIZE = 30;
const MAX_PAGE_SIZE = 100;
const ARCHIVED_PAGE_SIZE = 30;
const SLICE_PAGE_SIZE = 20;
const SLICE_MAX_BODY_BYTES = 2048;
const REALTIME_REFRESH_DEBOUNCE_MS = 150;
const PREFETCH_FRESH_MS = 15_000;
const ADOPT_FRESH_MS = PREFETCH_FRESH_MS;
const MAX_LOCATE_OLDER_PAGES = 5;
const MAX_CACHED_UNSELECTED = 10;
const MAX_CACHED_TASK_FILES = 24;

/** The parts of a Task that decide how its Matter looks; the open Matter also shows its to-do steps. */
function taskLook(change: ThreadSummary, open: boolean): string {
  const { currentRunState, progress, threadState } = change;
  return JSON.stringify([
    currentRunState,
    progress?.runId,
    progress?.state,
    progress?.canMarkDone,
    progress?.waitingSummary,
    open && [progress?.todoProgress?.completedSteps, progress?.todoProgress?.totalSteps],
    threadState?.title,
    threadState?.status,
  ]);
}

/** The page that rereads a list: everything loaded so far, up to one full page. */
function rereadPageSize(loaded: readonly MatterSummary[], pageSize: number): number {
  return Math.min(MAX_PAGE_SIZE, Math.max(pageSize, loaded.length));
}

/**
 * Puts a reread first page over a list that was paged further than one page
 * holds. The rows after it stay, with the cursor that continues them, so the
 * list keeps its length while the user reads far down.
 */
function mergeRereadPage(
  loaded: readonly MatterSummary[],
  loadedCursor: string,
  page: { readonly matters: readonly MatterSummary[]; readonly nextCursor: string },
  section: MatterSummary["section"],
  shownElsewhere: readonly MatterSummary[] = [],
): { matters: MatterSummary[]; nextCursor: string } {
  if (!page.nextCursor || loaded.length <= MAX_PAGE_SIZE) {
    return { matters: [...page.matters], nextCursor: page.nextCursor };
  }
  const shown = new Set([...page.matters, ...shownElsewhere].map((m) => m.id));
  // Lists run from the latest activity down: a loaded row newer than the page's
  // end that the page leaves out is gone from this list.
  const end = Date.parse(page.matters.at(-1)?.lastActivityAt ?? "");
  const after = loaded.filter(
    (m) => m.section === section && !shown.has(m.id) && Date.parse(m.lastActivityAt) <= end,
  );
  return { matters: [...page.matters, ...after], nextCursor: loadedCursor };
}

/**
 * Puts the newest page over a slice whose older pages were loaded already. The
 * older pages stay when the two meet; a gap between them starts over from the
 * newest page.
 */
function mergeNewestSliceReply(
  existing: MatterConversationReply | undefined,
  newest: MatterConversationReply,
): MatterConversationReply {
  if (!existing || !newest.nextCursor) return newest;
  const newestRuns = new Set(newest.segments.flatMap((seg) => seg.runs.map((r) => r.run.id)));
  const meets = existing.segments.some((seg) => seg.runs.some((r) => newestRuns.has(r.run.id)));
  if (!meets) return newest;
  // A Run in the newest page is shown as that page has it.
  const older = {
    ...existing,
    segments: existing.segments.map((seg) => ({
      ...seg,
      messages: seg.messages.filter((m) => !newestRuns.has(m.runId)),
      runs: seg.runs.filter((r) => !newestRuns.has(r.run.id)),
      interactions: seg.interactions.filter((i) => !newestRuns.has(i.runId)),
    })),
  };
  return mergeOlderSliceReply(older, newest);
}

function mergeOlderSliceReply(
  older: MatterConversationReply,
  existing: MatterConversationReply,
): MatterConversationReply {
  const byRouter = new Map<
    string,
    MatterConversationReply["segments"][number]
  >();
  const order: string[] = [];
  const mergeSegment = (seg: MatterConversationReply["segments"][number]) => {
    const key = seg.routerConversationId || (seg.isCurrentMain ? "__current__" : "__unknown__");
    const prev = byRouter.get(key);
    if (!prev) {
      byRouter.set(key, seg);
      order.push(key);
      return;
    }
    byRouter.set(key, {
      ...prev,
      isCurrentMain: prev.isCurrentMain || seg.isCurrentMain,
      messages: mergeBy([prev.messages, seg.messages], (m) => m.id),
      runs: mergeBy([prev.runs, seg.runs], (r) => r.run.id),
      interactions: mergeBy([prev.interactions, seg.interactions], (i) => i.id),
      context: mergeRouterContexts([prev.context, seg.context]),
    });
  };
  for (const seg of older.segments) mergeSegment(seg);
  for (const seg of existing.segments) mergeSegment(seg);
  return {
    ...existing,
    segments: order.map((k) => byRouter.get(k)!),
    nextCursor: older.nextCursor,
  };
}

/** The next page may repeat rows that moved down since the last one was read. */
function appendNew(loaded: readonly MatterSummary[], page: readonly MatterSummary[]): MatterSummary[] {
  const seen = new Set(loaded.map((m) => m.id));
  return [...loaded, ...page.filter((m) => !seen.has(m.id))];
}

interface CacheMeta {
  fetchedAt: number;
  dirty: boolean;
}

/** One read on its way. Everyone waiting on it sees whether what it returns is already out of date. */
interface InFlightRead<T> {
  readonly promise: Promise<T>;
  /** Something it reads changed after it was sent. */
  dirty: boolean;
  /** A newer read of the same Matter was sent. */
  superseded: boolean;
}

function startRead<T>(
  inFlight: Map<string, InFlightRead<T>>,
  matterId: string,
  send: () => Promise<T>,
  forceNew: boolean,
): InFlightRead<T> {
  const pending = inFlight.get(matterId);
  if (pending && !forceNew) return pending;
  if (pending) pending.superseded = true;
  const read: InFlightRead<T> = {
    promise: send().finally(() => {
      if (inFlight.get(matterId) === read) inFlight.delete(matterId);
    }),
    dirty: false,
    superseded: false,
  };
  inFlight.set(matterId, read);
  return read;
}

/** Nothing takes up a read of a Matter that is gone, and the next one starts afresh. */
function dropRead<T>(inFlight: Map<string, InFlightRead<T>>, matterId: string): void {
  const read = inFlight.get(matterId);
  if (read) read.superseded = true;
  inFlight.delete(matterId);
}

function markReadDirty(inFlight: ReadonlyMap<string, InFlightRead<unknown>>, matterId: string): void {
  const read = inFlight.get(matterId);
  if (read) read.dirty = true;
}

/** Reads and changes Matters. It ships with the Matters panel, which opens it on the shared state. */
export class AssistantMattersController {
  readonly store: MattersStoreSnapshot;

  private readonly state: MutableMattersStore;
  private readonly api: AssistantMattersClient;
  private readonly drafts?: MatterDrafts;
  private readonly readTaskFiles?: ReadTaskPublishedFiles;
  private readonly realtimeDebounceMs: number;
  private readonly lifetime = new AbortController();
  private readonly taskLooks = new Map<string, string>();
  private readonly detailMeta = new Map<string, CacheMeta>();
  private readonly sliceMeta = new Map<string, CacheMeta>();
  private readonly detailLru: string[] = [];
  private readonly sliceLru: string[] = [];
  private readonly inFlightDetail = new Map<string, InFlightRead<MatterDetail>>();
  private readonly inFlightSlice = new Map<string, InFlightRead<MatterConversationReply>>();
  private readonly inFlightOlderSlice = new Map<string, Promise<void>>();
  private readonly taskFilesCache = new Map<string, readonly ThreadPublishedFilePreview[]>();
  private readonly inFlightTaskFiles = new Map<string, Promise<readonly ThreadPublishedFilePreview[]>>();
  private refreshInFlight: Promise<void> | null = null;
  private refreshDirty = false;
  private refreshSelectedDirty = false;
  private pendingDebounceSelected = false;
  private refreshDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private detailReloadTimer: ReturnType<typeof setTimeout> | null = null;
  private selectionSeq = 0;
  private sliceLocateSeq = 0;
  private sliceLocateRevision = 0;
  private detailTaskLocateNonce = 0;
  /** The click whose message and timeline entry are still being looked for. */
  private locating: { readonly matterId: string; readonly source: MatterLocateSource } | null = null;
  /** The latest read of the open Matter. */
  private selectedLoad: Promise<void> | null = null;
  private releaseRealtime?: () => void;
  private activated = false;
  private pageVisible = true;
  private hiddenRefreshDirty = false;

  constructor(
    state: MutableMattersStore,
    api: AssistantMattersClient,
    realtime?: MattersRealtimeSource,
    drafts?: MatterDrafts,
    realtimeDebounceMs = REALTIME_REFRESH_DEBOUNCE_MS,
    readTaskPublishedFiles?: ReadTaskPublishedFiles,
  ) {
    this.state = state;
    this.store = state;
    this.api = api;
    this.drafts = drafts;
    this.readTaskFiles = readTaskPublishedFiles;
    this.realtimeDebounceMs = realtimeDebounceMs;
    if (realtime) {
      const refreshAll = () => {
        this.markAllCachedDirty();
        if (this.activated) this.scheduleRefresh(true);
      };
      const releases = [
        realtime.onRealtimeHint("dokod.assistant.matter.changed", {
          apply: (value) => {
            const changedId = value?.matterId?.trim() ?? "";
            if (changedId) this.markMatterDirty(changedId);
            else this.markAllCachedDirty();
            if (!this.activated) return;
            const affectsSelected =
              !changedId ||
              !this.state.selectedMatterId ||
              changedId === this.state.selectedMatterId;
            this.scheduleRefresh(affectsSelected);
          },
          reread: refreshAll,
        }),
        // A question asked or answered, which the timeline and "waiting" show.
        realtime.onRealtimeHint("dokod.router.state.changed", {
          apply: ({ resource, routerConversationId }) => {
            if (resource === "replies") {
              this.routerRepliesChanged(routerConversationId?.trim() ?? "");
            } else if (resource === "pending_items") {
              this.markAllCachedDetailsDirty();
              if (this.activated) this.scheduleRefresh(true);
            }
          },
          reread: refreshAll,
        }),
        realtime.onRealtimeHint("dokod.thread.changed", {
          apply: (change) => this.taskChanged(change),
          reread: refreshAll,
        }),
        realtime.onRealtimeHint("dokod.task.pull_requests.changed", {
          apply: ({ threadId }) => this.taskPullRequestsChanged(threadId),
          reread: refreshAll,
        }),
        realtime.onRealtimeHint("dokod.thread.run.outputs.changed", {
          apply: ({ threadId }) => this.taskOutputsChanged(threadId),
          reread: () => {
            this.taskFilesCache.clear();
            const openId = this.state.selectedMatterId;
            if (openId && this.activated) {
              this.markDetailDirty(openId);
              this.scheduleSelectedDetailReload(openId);
            }
          },
        }),
      ];
      this.releaseRealtime = () => releases.forEach((release) => release());
    }
  }

  private markAllCachedDirty(): void {
    this.markAllCachedDetailsDirty();
    for (const meta of this.sliceMeta.values()) meta.dirty = true;
    for (const read of this.inFlightSlice.values()) read.dirty = true;
  }

  private markAllCachedDetailsDirty(): void {
    for (const meta of this.detailMeta.values()) meta.dirty = true;
    for (const read of this.inFlightDetail.values()) read.dirty = true;
  }

  private matterTouchesRouter(matterId: string, routerConversationId: string): boolean {
    const slice = this.state.sliceById[matterId];
    if (slice?.segments.some((seg) => seg.routerConversationId === routerConversationId)) {
      return true;
    }
    const detail = this.state.detailById[matterId];
    if (detail?.matter.latestMessageLocation?.routerConversationId === routerConversationId) {
      return true;
    }
    const summary = this.findSummary(matterId);
    if (summary?.latestMessageLocation?.routerConversationId === routerConversationId) {
      return true;
    }
    // Conservative when a Matter has no loaded slice or location metadata yet.
    return !slice && !detail?.matter.latestMessageLocation && !summary?.latestMessageLocation;
  }

  private routerRepliesChanged(routerConversationId: string): void {
    if (!routerConversationId) {
      this.markAllCachedDirty();
      if (this.activated) this.scheduleRefresh(true);
      return;
    }
    for (const mid of new Set([
      ...this.detailMeta.keys(),
      ...this.sliceMeta.keys(),
      ...this.inFlightDetail.keys(),
      ...this.inFlightSlice.keys(),
    ])) {
      if (this.inFlightDetail.has(mid) || this.inFlightSlice.has(mid) || this.matterTouchesRouter(mid, routerConversationId)) {
        this.markMatterDirty(mid);
      }
    }
    if (!this.activated) return;
    const selectedId = this.state.selectedMatterId;
    const affectsSelected = !selectedId || this.matterTouchesRouter(selectedId, routerConversationId);
    this.scheduleRefresh(affectsSelected);
  }

  private markMatterDirty(matterId: string): void {
    this.markDetailDirty(matterId);
    const sm = this.sliceMeta.get(matterId);
    if (sm) sm.dirty = true;
    markReadDirty(this.inFlightSlice, matterId);
  }

  private markDetailDirty(matterId: string): void {
    const dm = this.detailMeta.get(matterId);
    if (dm) dm.dirty = true;
    markReadDirty(this.inFlightDetail, matterId);
  }

  private markMattersContainingTaskDirty(threadId: string, includeSlice: boolean): void {
    // A Matter read for the first time has no detail yet; its row names its Tasks.
    for (const mid of new Set([...Object.keys(this.state.detailById), ...this.inFlightDetail.keys()])) {
      const detail = this.state.detailById[mid];
      if (
        detail?.tasks.some((t) => t.id === threadId) ||
        detail?.matter.taskThreadIds.includes(threadId) ||
        this.findSummary(mid)?.taskThreadIds.includes(threadId)
      ) {
        if (includeSlice) this.markMatterDirty(mid);
        else this.markDetailDirty(mid);
      }
    }
  }

  private touchLru(list: string[], id: string): void {
    const idx = list.indexOf(id);
    if (idx >= 0) list.splice(idx, 1);
    list.push(id);
  }

  private evictLru(): void {
    const selected = this.state.selectedMatterId;
    const evictFrom = <T,>(
      list: string[],
      record: Readonly<Record<string, T>>,
      meta: Map<string, CacheMeta>,
    ): Record<string, T> | null => {
      const unselected = list.filter((id) => id !== selected && id in record);
      if (unselected.length <= MAX_CACHED_UNSELECTED) return null;
      const toDrop = unselected.slice(0, unselected.length - MAX_CACHED_UNSELECTED);
      const next = { ...record };
      for (const id of toDrop) {
        delete next[id];
        meta.delete(id);
        const idx = list.indexOf(id);
        if (idx >= 0) list.splice(idx, 1);
      }
      return next;
    };
    const nextDetails = evictFrom(this.detailLru, this.state.detailById, this.detailMeta);
    if (nextDetails) this.state.detailById = nextDetails;
    const nextSlices = evictFrom(this.sliceLru, this.state.sliceById, this.sliceMeta);
    if (nextSlices) this.state.sliceById = nextSlices;
  }

  private taskChanged(change: ThreadSummary): void {
    const { threadId } = change;
    this.markMattersContainingTaskDirty(threadId, false);
    const { active, recent, archived, detailById, selectedMatterId } = this.state;
    const open = detailById[selectedMatterId]?.tasks.some((task) => task.id === threadId) ?? false;
    if (!open && ![active, recent, archived].some((list) => list.some((m) => m.taskThreadIds.includes(threadId)))) {
      return;
    }
    const look = taskLook(change, open);
    if (this.taskLooks.get(threadId) === look) return;
    this.taskLooks.set(threadId, look);
    this.scheduleRefresh(open);
  }

  private taskPullRequestsChanged(threadId: string): void {
    if (!threadId) return;
    this.markMattersContainingTaskDirty(threadId, false);
    const { active, recent, archived, detailById, selectedMatterId } = this.state;
    const open = detailById[selectedMatterId]?.tasks.some((task) => task.id === threadId) ?? false;
    if (!open && ![active, recent, archived].some((list) => list.some((m) => m.taskThreadIds.includes(threadId)))) {
      return;
    }
    this.scheduleRefresh(open);
  }

  /**
   * Output publications only affect milestone deliverables inside the open Matter
   * detail (never the active/recent lists or conversation slice), so reload only
   * the selected Matter's detail.
   */
  private taskOutputsChanged(threadId: string): void {
    if (!threadId) return;
    this.taskFilesCache.delete(threadId);
    this.markMattersContainingTaskDirty(threadId, false);
    const selectedId = this.state.selectedMatterId;
    if (!selectedId || !this.activated) return;
    const detail = this.state.detailById[selectedId];
    const summary = this.findSummary(selectedId);
    const affectsOpen =
      Boolean(detail?.tasks.some((t) => t.id === threadId)) ||
      Boolean(summary?.taskThreadIds.includes(threadId));
    if (affectsOpen) {
      this.scheduleSelectedDetailReload(selectedId);
    }
  }

  private scheduleSelectedDetailReload(matterId: string): void {
    if (this.lifetime.signal.aborted || !this.activated) return;
    if (!this.canRefresh()) {
      this.hiddenRefreshDirty = true;
      return;
    }
    if (this.realtimeDebounceMs <= 0) {
      void this.reloadSelectedDetail(matterId);
      return;
    }
    if (this.detailReloadTimer !== null) clearTimeout(this.detailReloadTimer);
    this.detailReloadTimer = setTimeout(() => {
      this.detailReloadTimer = null;
      if (this.lifetime.signal.aborted || !this.activated || this.state.selectedMatterId !== matterId) return;
      if (!this.canRefresh()) {
        this.hiddenRefreshDirty = true;
        return;
      }
      void this.reloadSelectedDetail(matterId);
    }, this.realtimeDebounceMs);
  }

  private async reloadSelectedDetail(matterId: string): Promise<void> {
    if (this.lifetime.signal.aborted || this.state.selectedMatterId !== matterId) return;
    try {
      const detail = await this.fetchDetail(matterId, true).promise;
      if (this.lifetime.signal.aborted || this.state.selectedMatterId !== matterId) return;
      if (detail.matter.id !== matterId) {
        this.follow(matterId, detail.matter.id);
        return;
      }
      this.commitDetail(matterId, detail);
    } catch {
      // Best-effort detail refresh on output change never blanks the current view.
    }
  }

  private scheduleRefresh(includeSelected = true): void {
    if (this.lifetime.signal.aborted || !this.activated) return;
    if (!this.canRefresh()) {
      this.hiddenRefreshDirty = true;
      return;
    }
    if (this.refreshInFlight) {
      this.refreshDirty = true;
      if (includeSelected) this.refreshSelectedDirty = true;
      return;
    }
    if (this.realtimeDebounceMs <= 0) {
      void this.refresh({ includeSelected });
      return;
    }
    if (includeSelected) this.pendingDebounceSelected = true;
    if (this.refreshDebounceTimer !== null) return;
    this.refreshDebounceTimer = setTimeout(() => {
      this.refreshDebounceTimer = null;
      const shouldReloadSelected = this.pendingDebounceSelected;
      this.pendingDebounceSelected = false;
      if (this.lifetime.signal.aborted || !this.activated) return;
      if (!this.canRefresh()) {
        this.hiddenRefreshDirty = true;
        return;
      }
      void this.refresh({ includeSelected: shouldReloadSelected });
    }, this.realtimeDebounceMs);
  }

  private canRefresh(): boolean {
    return this.pageVisible && !(typeof document !== "undefined" && document.hidden);
  }

  /**
   * Holds back realtime refreshes while nobody sees the page, and catches up once on return.
   * A folded rail still counts as visible: the conversation shows the titles from these lists.
   */
  setPageVisible(visible: boolean): void {
    if (this.lifetime.signal.aborted) return;
    this.pageVisible = visible;
    if (visible && this.activated && this.hiddenRefreshDirty) {
      this.hiddenRefreshDirty = false;
      void this.refresh();
    }
  }

  activate(): void {
    if (this.lifetime.signal.aborted) return;
    if (!this.activated) {
      this.activated = true;
      void this.refresh();
    } else if (!this.state.loaded && !this.state.loading) {
      void this.refresh();
    }
  }

  deactivate(): void {
    this.activated = false;
    this.hiddenRefreshDirty = false;
    this.refreshDirty = false;
    this.refreshSelectedDirty = false;
    this.pendingDebounceSelected = false;
    if (this.refreshDebounceTimer !== null) {
      clearTimeout(this.refreshDebounceTimer);
      this.refreshDebounceTimer = null;
    }
    if (this.detailReloadTimer !== null) {
      clearTimeout(this.detailReloadTimer);
      this.detailReloadTimer = null;
    }
    this.exitMatter();
    this.state.loading = false;
    this.state.loadingMoreRecent = false;
    this.state.loadingArchived = false;
  }

  async refresh(options?: { readonly includeSelected?: boolean }): Promise<void> {
    if (this.lifetime.signal.aborted) return;
    const includeSelected = options?.includeSelected ?? true;
    if (this.refreshInFlight) {
      this.refreshDirty = true;
      if (includeSelected) this.refreshSelectedDirty = true;
      return this.refreshInFlight;
    }
    const run = async () => {
      this.state.loading = !this.state.loaded;
      this.state.error = "";
      try {
        const recentPageSize = rereadPageSize(this.state.recent, RECENT_PAGE_SIZE);
        const [activePage, recentPage] = await Promise.all([
          this.api.list({ section: "active", pageSize: 100 }, this.lifetime.signal),
          this.api.list({ section: "recent", pageSize: recentPageSize }, this.lifetime.signal),
        ]);
        if (this.lifetime.signal.aborted) return;
        this.state.active = [...activePage.matters];
        this.state.activeTotalCount = activePage.activeCount;
        const recent = mergeRereadPage(
          this.state.recent,
          this.state.nextRecentCursor,
          recentPage,
          "recent",
          activePage.matters,
        );
        this.state.recent = recent.matters;
        this.state.recentTotalCount = recentPage.recentCount;
        this.state.nextRecentCursor = recent.nextCursor;
        this.state.loaded = true;
        this.state.loading = false;

        if (this.state.archivedLoaded) {
          try {
            const archivedPage = await this.api.list(
              { section: "archived", pageSize: rereadPageSize(this.state.archived, ARCHIVED_PAGE_SIZE) },
              this.lifetime.signal,
            );
            if (!this.lifetime.signal.aborted) {
              const archived = mergeRereadPage(
                this.state.archived,
                this.state.nextArchivedCursor,
                archivedPage,
                "archived",
              );
              this.state.archived = archived.matters;
              this.state.nextArchivedCursor = archived.nextCursor;
            }
          } catch {
            // Archived list refresh is best-effort.
          }
        }

        const selectedId = this.state.selectedMatterId;
        if (selectedId && includeSelected) {
          await this.loadSelected(selectedId, true);
        }
      } catch (err) {
        if (this.lifetime.signal.aborted) return;
        this.state.loading = false;
        this.state.error = errorMessage(err);
      }
    };

    const p = run().finally(() => {
      this.refreshInFlight = null;
      if (this.refreshDirty && !this.lifetime.signal.aborted) {
        const nextIncludeSelected = this.refreshSelectedDirty;
        this.refreshDirty = false;
        this.refreshSelectedDirty = false;
        if (this.activated && !this.canRefresh()) this.hiddenRefreshDirty = true;
        else void this.refresh({ includeSelected: nextIncludeSelected });
      }
    });
    this.refreshInFlight = p;
    return p;
  }

  /** Rereads the lists after a change; a read already under way may be from before it, so that one does not count. */
  async refreshAfterChange(): Promise<void> {
    const before = this.refreshInFlight;
    await this.refresh({ includeSelected: false });
    if (before) await this.refreshInFlight;
  }

  async loadMoreRecent(): Promise<void> {
    if (this.lifetime.signal.aborted || this.state.loadingMoreRecent || !this.state.nextRecentCursor) {
      return;
    }
    this.state.loadingMoreRecent = true;
    try {
      const page = await this.api.list(
        { section: "recent", cursor: this.state.nextRecentCursor, pageSize: RECENT_PAGE_SIZE },
        this.lifetime.signal,
      );
      if (this.lifetime.signal.aborted) return;
      this.state.recent = appendNew(this.state.recent, page.matters);
      this.state.recentTotalCount = page.recentCount;
      this.state.nextRecentCursor = page.nextCursor;
    } catch (err) {
      if (!this.lifetime.signal.aborted) {
        this.state.error = errorMessage(err);
      }
    } finally {
      if (!this.lifetime.signal.aborted) {
        this.state.loadingMoreRecent = false;
      }
    }
  }

  async loadArchived(more = false): Promise<void> {
    if (this.lifetime.signal.aborted || this.state.loadingArchived) return;
    if (more && !this.state.nextArchivedCursor) return;
    this.state.loadingArchived = true;
    try {
      const page = await this.api.list(
        {
          section: "archived",
          cursor: more ? this.state.nextArchivedCursor : undefined,
          pageSize: ARCHIVED_PAGE_SIZE,
        },
        this.lifetime.signal,
      );
      if (this.lifetime.signal.aborted) return;
      if (more) {
        this.state.archived = appendNew(this.state.archived, page.matters);
      } else {
        this.state.archived = [...page.matters];
      }
      this.state.nextArchivedCursor = page.nextCursor;
      this.state.archivedLoaded = true;
    } catch (err) {
      if (!this.lifetime.signal.aborted) {
        this.state.error = errorMessage(err);
      }
    } finally {
      if (!this.lifetime.signal.aborted) {
        this.state.loadingArchived = false;
      }
    }
  }

  private isFresh(meta: CacheMeta | undefined, ttlMs: number): boolean {
    return Boolean(meta && !meta.dirty && Date.now() - meta.fetchedAt <= ttlMs);
  }

  private fetchDetail(matterId: string, forceNew = false): InFlightRead<MatterDetail> {
    return startRead(
      this.inFlightDetail,
      matterId,
      () => this.api.get(matterId, this.lifetime.signal),
      forceNew,
    );
  }

  private fetchSlice(matterId: string, forceNew = false): InFlightRead<MatterConversationReply> {
    return startRead(
      this.inFlightSlice,
      matterId,
      () =>
        this.api.conversation(
          matterId,
          { pageSize: SLICE_PAGE_SIZE, maxBodyBytes: SLICE_MAX_BODY_BYTES },
          this.lifetime.signal,
        ),
      forceNew,
    );
  }

  private commitDetail(matterId: string, detail: MatterDetail, dirty = false): void {
    this.state.detailById = { ...this.state.detailById, [matterId]: detail };
    this.detailMeta.set(matterId, { fetchedAt: Date.now(), dirty });
    this.touchLru(this.detailLru, matterId);
    this.upsertSummary(detail.matter);
    this.evictLru();
  }

  private commitSlice(matterId: string, slice: MatterConversationReply, dirty = false): void {
    this.state.sliceById = {
      ...this.state.sliceById,
      [matterId]: mergeNewestSliceReply(this.state.sliceById[matterId], slice),
    };
    this.sliceMeta.set(matterId, { fetchedAt: Date.now(), dirty });
    this.touchLru(this.sliceLru, matterId);
    this.evictLru();
  }

  /**
   * Hover / pointer-down warm prefetch for both detail and conversation slice.
   * Pure read-only (never wakes sandboxes, never marks tasks read, never writes
   * errors or exits an open Matter, and refuses caching under a merged old ID).
   */
  prefetchMatter(matterId: string): Promise<void> {
    const id = matterId.trim();
    if (!id || this.lifetime.signal.aborted || this.state.selectedMatterId === id) {
      return Promise.resolve();
    }
    const needDetail =
      !this.state.detailById[id] || !this.isFresh(this.detailMeta.get(id), PREFETCH_FRESH_MS);
    const needSlice =
      !this.state.sliceById[id] || !this.isFresh(this.sliceMeta.get(id), PREFETCH_FRESH_MS);
    if (!needDetail && !needSlice) return Promise.resolve();

    const pending: Array<Promise<unknown>> = [];
    if (needDetail) {
      const read = this.fetchDetail(id);
      pending.push(
        read.promise
          .then((detail) => {
            if (this.lifetime.signal.aborted || read.superseded || detail.matter.id !== id) return;
            this.commitDetail(id, detail, read.dirty);
          })
          .catch(() => {
            // Silent prefetch isolation.
          }),
      );
    }
    if (needSlice) {
      const read = this.fetchSlice(id);
      pending.push(
        read.promise
          .then((slice) => {
            if (this.lifetime.signal.aborted || read.superseded) return;
            if (slice.matterId && slice.matterId !== id) return;
            this.commitSlice(id, slice, read.dirty);
          })
          .catch(() => {
            // Silent prefetch isolation.
          }),
      );
    }
    return Promise.all(pending).then(() => undefined);
  }

  /** Reads and caches path-deduplicated published deliverables of one Task for +N expansion. */
  async readTaskPublishedFiles(taskThreadId: string): Promise<readonly ThreadPublishedFilePreview[]> {
    const id = taskThreadId.trim();
    if (!id || !this.readTaskFiles || this.lifetime.signal.aborted) return [];
    const cached = this.taskFilesCache.get(id);
    if (cached) return cached;
    const pending = this.inFlightTaskFiles.get(id);
    if (pending) return pending;
    const p = this.readTaskFiles(id, this.lifetime.signal)
      .then((files) => {
        if (!this.lifetime.signal.aborted) {
          this.taskFilesCache.delete(id);
          this.taskFilesCache.set(id, files);
          if (this.taskFilesCache.size > MAX_CACHED_TASK_FILES) {
            const oldest = this.taskFilesCache.keys().next();
            if (!oldest.done) this.taskFilesCache.delete(oldest.value);
          }
        }
        return files;
      })
      .finally(() => {
        if (this.inFlightTaskFiles.get(id) === p) {
          this.inFlightTaskFiles.delete(id);
        }
      });
    this.inFlightTaskFiles.set(id, p);
    return p;
  }

  selectMatter(matterId: string, locate?: MatterLocateSource): void {
    const id = matterId.trim();
    if (!id) {
      this.exitMatter();
      return;
    }
    if (this.state.selectedMatterId !== id) this.selectedLoad = null;
    if (locate || this.state.selectedMatterId !== id) this.clearLocate();
    this.state.detailTaskThreadId = undefined;
    this.state.detailTaskLocate = undefined;
    this.state.selectedMatterId = id;
    if (locate) {
      this.state.sliceLocateTarget = {
        matterId: id,
        messageId: locate.messageId,
        inputId: locate.inputId,
        revision: ++this.sliceLocateRevision,
      };
    }

    const hasDetail = Boolean(this.state.detailById[id]);
    const hasSlice = Boolean(this.state.sliceById[id]);
    if (
      hasDetail &&
      hasSlice &&
      this.isFresh(this.detailMeta.get(id), ADOPT_FRESH_MS) &&
      this.isFresh(this.sliceMeta.get(id), ADOPT_FRESH_MS)
    ) {
      this.state.detailLoading = false;
      this.state.sliceLoading = false;
      this.state.detailError = "";
      this.state.sliceError = "";
    } else {
      void this.loadSelected(id);
    }
    if (locate) void this.locateSource(id, locate);
  }

  selectTaskDetail(
    threadId?: string,
    locate?: { readonly taskRunIds?: readonly string[]; readonly followLive?: boolean },
  ): void {
    if (!this.state.selectedMatterId) return;
    this.state.detailTaskThreadId = threadId;
    if (!threadId) {
      this.state.detailTaskLocate = undefined;
      return;
    }
    const taskRunIds = locate?.taskRunIds?.filter(Boolean);
    if (locate?.followLive) {
      this.state.detailTaskLocate = {
        nonce: ++this.detailTaskLocateNonce,
        threadId,
        followLive: true,
      };
    } else if (taskRunIds && taskRunIds.length > 0) {
      this.state.detailTaskLocate = {
        nonce: ++this.detailTaskLocateNonce,
        threadId,
        taskRunIds,
      };
    } else {
      this.state.detailTaskLocate = undefined;
    }
  }

  consumeTaskDetailLocate(nonce: number): void {
    if (this.state.detailTaskLocate?.nonce === nonce) {
      this.state.detailTaskLocate = undefined;
    }
  }

  exitMatter(): void {
    this.selectionSeq += 1;
    this.clearLocate();
    if (this.detailReloadTimer !== null) {
      clearTimeout(this.detailReloadTimer);
      this.detailReloadTimer = null;
    }
    this.state.detailTaskThreadId = undefined;
    this.state.detailTaskLocate = undefined;
    this.state.selectedMatterId = "";
    this.state.detailLoading = false;
    this.state.detailError = "";
    this.state.sliceLoading = false;
    this.state.sliceError = "";
    this.state.loadingMoreSlice = false;
    this.drafts?.leave();
    this.evictLru();
  }

  private clearLocate(): void {
    this.sliceLocateSeq += 1;
    this.locating = null;
    this.state.sliceLocateTarget = undefined;
    this.state.milestoneLocateTarget = undefined;
  }

  /** The timeline entry was scrolled to and highlighted. */
  milestoneLocated(): void {
    this.state.milestoneLocateTarget = undefined;
  }

  /** The reader was told that the message could not be found. */
  missingMessageReported(): void {
    if (this.state.sliceLocateTarget?.missing) this.state.sliceLocateTarget = undefined;
  }

  /**
   * Brings the clicked message and its timeline entry into the open Matter. What
   * is cached may predate the click, so a miss counts only after the read under
   * way, and older pages are read after that one.
   */
  private async locateSource(matterId: string, source: MatterLocateSource): Promise<void> {
    this.locating = { matterId, source };
    const isCurrent = this.trackLocate(matterId);
    const markMilestone = () => {
      const milestoneId = resolveSourceMilestoneId(source, this.state.detailById[matterId]?.milestones);
      if (milestoneId) this.state.milestoneLocateTarget = { matterId, milestoneId };
      return Boolean(milestoneId);
    };
    const marked = markMilestone();
    await this.selectedSettled();
    if (!isCurrent()) return;
    if (!marked) markMilestone();
    const found = await this.pageSliceUntil(matterId, (slice) => resolveSliceMessageId(source, slice), isCurrent);
    if (!isCurrent()) return;
    this.locating = null;
    const target = this.state.sliceLocateTarget;
    // Without any page the conversation shows its own error and a way to retry.
    if (!found && target && this.state.sliceById[matterId]) {
      this.state.sliceLocateTarget = { ...target, missing: true };
    }
  }

  private trackLocate(matterId: string): () => boolean {
    const seq = this.sliceLocateSeq;
    return () =>
      !this.lifetime.signal.aborted &&
      this.sliceLocateSeq === seq &&
      this.state.selectedMatterId === matterId;
  }

  /** Reads older pages, up to a limit, until one holds what `find` looks for. */
  private async pageSliceUntil(
    matterId: string,
    find: (slice: MatterConversationReply | undefined) => string | null,
    isCurrent: () => boolean,
  ): Promise<string | null> {
    let slice = this.state.sliceById[matterId];
    let found = find(slice);
    for (let page = 0; !found && slice?.nextCursor && page < MAX_LOCATE_OLDER_PAGES; page += 1) {
      await this.loadMoreSlice(matterId);
      if (!isCurrent()) return null;
      const next = this.state.sliceById[matterId];
      if (!next || next === slice) break;
      slice = next;
      found = find(slice);
    }
    return found;
  }

  /**
   * Locates a progress milestone's bubble inside the currently focused Matter
   * conversation view. Uses loaded pages immediately (0 requests) and pages
   * older history on demand up to a bounded limit when needed.
   */
  async locateMilestoneInSlice(
    matterId: string,
    milestone: Pick<
      MatterMilestone,
      "id" | "kind" | "status" | "sourceInputId" | "sourceRunId" | "taskThreadId"
    >,
  ): Promise<"located" | "missing" | "canceled"> {
    const id = matterId.trim();
    if (!id || this.lifetime.signal.aborted || this.state.selectedMatterId !== id) {
      return "canceled";
    }
    this.clearLocate();
    const isCurrent = this.trackLocate(id);

    if (!this.state.sliceById[id]) {
      const read = this.fetchSlice(id);
      const fetched = await read.promise;
      if (!isCurrent()) return "canceled";
      if (!read.superseded && (!fetched.matterId || fetched.matterId === id)) {
        this.commitSlice(id, fetched, read.dirty);
      }
    }

    const targetId = await this.pageSliceUntil(
      id,
      (slice) => resolveMilestoneSliceTargetId(milestone, slice),
      isCurrent,
    );
    if (!isCurrent()) return "canceled";
    if (!targetId) return "missing";
    this.sliceLocateRevision += 1;
    this.state.sliceLocateTarget = {
      matterId: id,
      messageId: targetId,
      revision: this.sliceLocateRevision,
    };
    return "located";
  }

  /** Jumps the open Matter conversation to a message already present in its slice. */
  locateSliceMessage(matterId: string, messageId: string): void {
    const id = matterId.trim();
    const msgId = messageId.trim();
    if (!id || !msgId || this.lifetime.signal.aborted || this.state.selectedMatterId !== id) {
      return;
    }
    this.clearLocate();
    this.sliceLocateRevision += 1;
    this.state.sliceLocateTarget = {
      matterId: id,
      messageId: msgId,
      revision: this.sliceLocateRevision,
    };
  }

  /** Synchronous fast path: latest message target from loaded summary or cached slice. */
  resolveLoadedLatestMessageTarget(matterId: string): ConversationLocateTarget | null {
    if (!matterId) return null;
    const fromSummary = matterLocationToLocateTarget(this.findSummary(matterId)?.latestMessageLocation);
    if (fromSummary) return fromSummary;
    const cachedSlice = this.state.sliceById[matterId];
    return cachedSlice ? (resolveMatterLatestMessage(cachedSlice)?.target ?? null) : null;
  }

  /** The newest message of a Matter, or `null` when it has none. */
  async readLatestMessage(matterId: string): Promise<MatterLatestMessage | null> {
    const page = await this.api.conversation(
      matterId,
      { pageSize: 1, maxBodyBytes: SLICE_MAX_BODY_BYTES },
      this.lifetime.signal,
    );
    return resolveMatterLatestMessage(page);
  }

  /** Loads the next older page of a slice; a page already on its way is shared, so the caller can wait for it. */
  loadMoreSlice(matterId: string): Promise<void> {
    const pending = this.inFlightOlderSlice.get(matterId);
    if (pending) return pending;
    const cursor = this.state.sliceById[matterId]?.nextCursor;
    if (!matterId || this.lifetime.signal.aborted || !cursor) return Promise.resolve();
    const load = this.loadOlderSlicePage(matterId, cursor).finally(() => {
      this.inFlightOlderSlice.delete(matterId);
      if (!this.lifetime.signal.aborted) {
        this.state.loadingMoreSlice = this.inFlightOlderSlice.has(this.state.selectedMatterId);
      }
    });
    this.inFlightOlderSlice.set(matterId, load);
    this.state.loadingMoreSlice = true;
    return load;
  }

  private async loadOlderSlicePage(matterId: string, cursor: string): Promise<void> {
    try {
      const older = await this.api.conversation(
        matterId,
        { cursor, pageSize: SLICE_PAGE_SIZE, maxBodyBytes: SLICE_MAX_BODY_BYTES },
        this.lifetime.signal,
      );
      if (this.lifetime.signal.aborted) return;
      const current = this.state.sliceById[matterId];
      if (!current) {
        this.state.sliceById = { ...this.state.sliceById, [matterId]: older };
        return;
      }
      this.state.sliceById = {
        ...this.state.sliceById,
        [matterId]: mergeOlderSliceReply(older, current),
      };
    } catch (err) {
      if (!this.lifetime.signal.aborted) {
        this.state.sliceError = errorMessage(err);
      }
    }
  }

  /** Waits for the read of the open Matter, and for any that replaced it meanwhile. */
  private async selectedSettled(): Promise<void> {
    let load: Promise<void> | null;
    do {
      load = this.selectedLoad;
      await load;
    } while (load !== this.selectedLoad);
  }

  private loadSelected(matterId: string, forceNew = false): Promise<void> {
    this.selectedLoad = this.readSelected(matterId, forceNew);
    return this.selectedLoad;
  }

  private async readSelected(matterId: string, forceNew: boolean): Promise<void> {
    const seq = ++this.selectionSeq;
    const adoptDetail =
      !forceNew &&
      Boolean(this.state.detailById[matterId]) &&
      this.isFresh(this.detailMeta.get(matterId), ADOPT_FRESH_MS);
    const adoptSlice =
      !forceNew &&
      Boolean(this.state.sliceById[matterId]) &&
      this.isFresh(this.sliceMeta.get(matterId), ADOPT_FRESH_MS);
    this.state.detailLoading = !adoptDetail && !this.state.detailById[matterId];
    this.state.sliceLoading = !adoptSlice && !this.state.sliceById[matterId];
    this.state.detailError = "";
    this.state.sliceError = "";

    const reusedDetail = !adoptDetail && !forceNew && this.inFlightDetail.has(matterId);
    const reusedSlice = !adoptSlice && !forceNew && this.inFlightSlice.has(matterId);
    const detailRead = adoptDetail ? null : this.fetchDetail(matterId, forceNew);
    const sliceRead = adoptSlice ? null : this.fetchSlice(matterId, forceNew);

    const isCurrent = () =>
      !this.lifetime.signal.aborted &&
      seq === this.selectionSeq &&
      this.state.selectedMatterId === matterId;

    let terminal = false;

    const detailDone = detailRead
      ? detailRead.promise.then(
          (detail) => {
            if (!isCurrent() || terminal) return;
            if (detail.matter.id !== matterId) {
              terminal = true;
              this.follow(matterId, detail.matter.id);
              return;
            }
            // A newer read that came back first stays.
            if (!detailRead.superseded || !this.state.detailById[matterId]) {
              this.commitDetail(matterId, detail, detailRead.dirty);
            }
            this.state.detailLoading = false;
          },
          (reason) => {
            if (!isCurrent() || terminal) return;
            if (isNotFoundMatterError(reason)) {
              terminal = true;
              this.drafts?.move(matterId, "");
              this.forget(matterId);
              this.exitMatter();
              return;
            }
            this.state.detailError = errorMessage(reason);
            this.state.detailLoading = false;
          },
        )
      : Promise.resolve();

    const sliceDone = sliceRead
      ? sliceRead.promise.then(
          (slice) => {
            if (!isCurrent() || terminal) return;
            if (slice.matterId && slice.matterId !== matterId) {
              terminal = true;
              this.follow(matterId, slice.matterId);
              return;
            }
            if (!sliceRead.superseded || !this.state.sliceById[matterId]) {
              this.commitSlice(matterId, slice, sliceRead.dirty);
            }
            this.state.sliceLoading = false;
          },
          (reason) => {
            if (!isCurrent() || terminal) return;
            this.state.sliceError = errorMessage(reason);
            this.state.sliceLoading = false;
          },
        )
      : Promise.resolve();

    await Promise.all([detailDone, sliceDone]);
    if (!isCurrent() || terminal) return;
    this.state.detailLoading = false;
    this.state.sliceLoading = false;

    // If a reused prefetch became dirty while in flight, render immediately
    // and do one silent authoritative reread.
    if ((reusedDetail && detailRead?.dirty) || (reusedSlice && sliceRead?.dirty)) {
      void this.loadSelected(matterId, true);
    }
  }

  async rename(matterId: string, title: string): Promise<boolean> {
    const trimmed = title.trim();
    return trimmed ? this.update(matterId, { title: trimmed }) : false;
  }

  setPinned(matterId: string, pinned: boolean): Promise<boolean> {
    return this.update(matterId, { pinned }, () => void this.refresh());
  }

  /**
   * A running Task keeps its Matter on the list even once archived, so `stopTasks` gets the Matter's Tasks as
   * they are now and stops them first; when it cannot, nothing is archived.
   */
  setArchived(
    matterId: string,
    archived: boolean,
    stopTasks?: (tasks: MatterDetail["tasks"]) => Promise<boolean>,
  ): Promise<boolean> {
    return this.update(
      matterId,
      { archived },
      () => {
        if (archived && this.state.selectedMatterId === matterId) this.exitMatter();
        return this.refresh();
      },
      stopTasks &&
        (async () => {
          const tasks = await this.readAllTasks(matterId);
          return tasks ? stopTasks(tasks) : false;
        }),
    );
  }

  /** Every Task of a Matter as Server has it now; the lists hold only the newest ones. */
  async readAllTasks(matterId: string): Promise<MatterDetail["tasks"] | null> {
    const { matter, tasks } = await this.api.get(matterId, this.lifetime.signal);
    if (matter.id === matterId) return tasks;
    // Merged on another page meanwhile: these are the Tasks of the target, which nobody asked about.
    this.follow(matterId, matter.id);
    return null;
  }

  private async update(
    matterId: string,
    change: UpdateMatterInput,
    then?: () => Promise<void> | void,
    first?: () => Promise<boolean>,
  ): Promise<boolean> {
    if (!matterId) return false;
    return this.withMatterBusy(matterId, async () => {
      if (first && !(await first())) return false;
      const updated = await this.api.update(matterId, change, this.lifetime.signal);
      this.upsertSummary(updated);
      const detail = this.state.detailById[matterId];
      if (detail) {
        this.state.detailById = { ...this.state.detailById, [matterId]: { ...detail, matter: updated } };
      }
      await then?.();
      return true;
    });
  }

  /** A Matter was merged, here or on another device: what was open or written in it goes on in the target. */
  private follow(mergedMatterId: string, targetMatterId: string): void {
    this.removeSummary(mergedMatterId);
    this.drafts?.move(mergedMatterId, targetMatterId);
    if (this.state.selectedMatterId === mergedMatterId) {
      const { locating } = this;
      this.selectMatter(targetMatterId, locating?.matterId === mergedMatterId ? locating.source : undefined);
    }
    this.forget(mergedMatterId);
  }

  private forget(matterId: string): void {
    const { [matterId]: _detail, ...details } = this.state.detailById;
    const { [matterId]: _slice, ...slices } = this.state.sliceById;
    this.state.detailById = details;
    this.state.sliceById = slices;
    this.detailMeta.delete(matterId);
    this.sliceMeta.delete(matterId);
    dropRead(this.inFlightDetail, matterId);
    dropRead(this.inFlightSlice, matterId);
  }

  async merge(targetMatterId: string, sourceMatterId: string): Promise<boolean> {
    if (!targetMatterId || !sourceMatterId || targetMatterId === sourceMatterId) return false;
    return this.withMatterBusy(sourceMatterId, async () => {
      const updated = await this.api.merge(targetMatterId, sourceMatterId, this.lifetime.signal);
      this.upsertSummary(updated);
      // The merged messages fall between the loaded ones: read them again from the newest.
      const { [targetMatterId]: _, ...slices } = this.state.sliceById;
      this.state.sliceById = slices;
      this.sliceMeta.delete(targetMatterId);
      this.follow(sourceMatterId, targetMatterId);
      await this.refresh();
      return true;
    });
  }

  async deleteMatter(matterId: string): Promise<boolean> {
    if (!matterId) return false;
    return this.withMatterBusy(matterId, async () => {
      await this.api.remove(matterId, this.lifetime.signal);
      this.removeSummary(matterId);
      this.drafts?.move(matterId, "");
      if (this.state.selectedMatterId === matterId) {
        this.exitMatter();
      }
      this.forget(matterId);
      await this.refresh();
      return true;
    });
  }

  findSummary(matterId: string): MatterSummary | null {
    if (!matterId) return null;
    // Reading a detail updates its row too, so the row is never the older one.
    return (
      this.state.active.find((m) => m.id === matterId) ??
      this.state.recent.find((m) => m.id === matterId) ??
      this.state.archived.find((m) => m.id === matterId) ??
      this.state.detailById[matterId]?.matter ??
      null
    );
  }

  private upsertSummary(summary: MatterSummary): void {
    const replaceIn = (list: MatterSummary[]): MatterSummary[] | null => {
      const idx = list.findIndex((item) => item.id === summary.id);
      if (idx < 0) return null;
      const next = [...list];
      next[idx] = summary;
      return next;
    };
    const nextActive = replaceIn(this.state.active);
    if (nextActive) this.state.active = nextActive;
    const nextRecent = replaceIn(this.state.recent);
    if (nextRecent) this.state.recent = nextRecent;
    const nextArchived = replaceIn(this.state.archived);
    if (nextArchived) this.state.archived = nextArchived;
  }

  private removeSummary(matterId: string): void {
    const without = (list: MatterSummary[]) => list.filter((m) => m.id !== matterId);
    this.state.active = without(this.state.active);
    this.state.recent = without(this.state.recent);
    this.state.archived = without(this.state.archived);
  }

  hydrateSliceMessageBody(
    matterId: string,
    sourceThreadId: string,
    messageId: string,
    version: string,
    text: string,
  ): void {
    const existing = this.state.sliceById[matterId];
    if (!existing) return;
    let changed = false;
    const nextSegments = existing.segments.map((seg) => {
      if (sourceThreadId && seg.routerConversationId && seg.routerConversationId !== sourceThreadId) {
        return seg;
      }
      let segChanged = false;
      const nextMessages = seg.messages.map((msg) => {
        if (msg.id !== messageId || (version && msg.version !== version)) return msg;
        segChanged = true;
        return {
          ...msg,
          text,
          bodyTruncated: false,
          bodyHydrated: true,
        };
      });
      if (!segChanged) return seg;
      changed = true;
      return { ...seg, messages: nextMessages };
    });
    if (changed) {
      this.state.sliceById = {
        ...this.state.sliceById,
        [matterId]: { ...existing, segments: nextSegments },
      };
    }
  }

  private async withMatterBusy(matterId: string, fn: () => Promise<boolean>): Promise<boolean> {
    if (this.lifetime.signal.aborted || this.state.busyById[matterId]) return false;
    this.state.busyById = { ...this.state.busyById, [matterId]: true };
    try {
      return await fn();
    } finally {
      if (!this.lifetime.signal.aborted) {
        const next = { ...this.state.busyById };
        delete next[matterId];
        this.state.busyById = next;
      }
    }
  }

  dispose(): void {
    if (this.refreshDebounceTimer !== null) {
      clearTimeout(this.refreshDebounceTimer);
      this.refreshDebounceTimer = null;
    }
    if (this.detailReloadTimer !== null) {
      clearTimeout(this.detailReloadTimer);
      this.detailReloadTimer = null;
    }
    this.selectionSeq += 1;
    this.lifetime.abort();
    this.inFlightDetail.clear();
    this.inFlightSlice.clear();
    this.inFlightOlderSlice.clear();
    this.inFlightTaskFiles.clear();
    this.taskFilesCache.clear();
    this.taskLooks.clear();
    this.releaseRealtime?.();
    this.releaseRealtime = undefined;
  }
}
