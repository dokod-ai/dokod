import { proxy } from "valtio/vanilla";
import { subscribeKey } from "valtio/vanilla/utils";
import { DokodServerError, type ThreadProgress, type ThreadProgressCounts } from "@dokod/sdk";
import type {
  TaskProgressCountKey,
  TaskProgressListSection,
  TaskProgressSectionState,
  TaskProgressState,
  TaskProgressViewService,
} from "../contract";
import type { DokodPort } from "../ports/dokodPort";
import { errorMessage, type Thread } from "../domain/models";
import { compareThreadVersion, newestThreadVersion, withMergedVersion } from "../domain/threadVersion";
import { isWorkThreadVisible } from "../domain/threadNavigation";
import {
  ActiveTaskOrderTracker,
  compareProgress,
  isInThreadList,
  progressSections,
} from "../domain/threadProgress";
import { placeInSortedList, removeFromList } from "../domain/taskProgressGrouping";
import type { WorkbenchView } from "./workbenchView";

/** The one directory of Threads (`threadsById`), which AccountService owns and merges into. */
export interface ThreadDirectoryBridge {
  getThread(id: string): Thread | undefined;
  getThreads(): readonly Thread[];
  /** The Thread with the newest version seen for it; a stored copy may carry an older one. */
  atNewestVersion(thread: Thread): Thread;
  requestDirectoryRefresh(options?: {
    readonly clearExisting?: boolean;
    readonly silent?: boolean;
    readonly forceReread?: boolean;
  }): Promise<void>;
  acceptThread(
    thread: Thread,
    options?: { readonly suppressCounts?: boolean },
  ): void;
  /** Merges a Thread a later page returned; `undefined` when no list may show it. */
  acceptListedThread(thread: Thread): Thread | undefined;
  /** Whether an open conversation or a pending change still needs the Thread. */
  isInUse(id: string): boolean;
  removeThread(id: string): void;
  reconcileThread?(thread: Thread): Thread;
}

const emptySection = (): TaskProgressSectionState => ({
  ids: [],
  cursor: "",
  loaded: false,
  loading: false,
  error: "",
});
const listSections = ["active", "completed", "pinned"] as const;
const countKeys = [...progressSections, "active", "completed", "pinned"] as const;
const pinCountKeys = ["pinned"] as const;
const markCountKeys = ["needs_me", "done"] as const;
const waitMarkCountKeys = [...markCountKeys, "active", "completed"] as const;
const perCountKey = <T,>(make: () => T): Record<TaskProgressCountKey, T> => ({
  working: make(),
  needs_me: make(),
  done: make(),
  active: make(),
  completed: make(),
  pinned: make(),
});
const perList = <T,>(make: () => T): Record<TaskProgressListSection, T> => ({
  active: make(),
  completed: make(),
  pinned: make(),
});
const PAGE_SIZE = 20;
const FILL_PAGE_SIZE = 100;

/**
 * Orders and pages the Task lists over AccountService's one Thread directory
 * (`threadsById`). A list holds only ids; every Thread, whichever page it came
 * from, is stored once in the directory.
 *
 * A new first page with more to load keeps the rows of later pages on screen
 * until they are read again.
 */
export class TaskProgressService implements TaskProgressViewService {
  readonly store = proxy<TaskProgressState>({
    sections: perList(emptySection),
    counts: {},
    activeOrderAnchors: {},
    previewRefreshing: {},
  });
  private readonly activeOrderTracker = new ActiveTaskOrderTracker();
  /** Rows each list holds from beyond its latest first page, until the Thread changes. */
  private laterRows = perList(() => new Set<string>());
  /** How many other rows those pages returned, which the directory holds anyway. */
  private coveredLater = perList(() => 0);
  /** Where each list continues after its latest first page, and which page that is. */
  private heads = perList(() => ({ cursor: "", revision: 0 }));
  /** One read of a list at a time, so a click and a refresh never overlap. */
  private reads = perList(() => Promise.resolve());
  private readonly loads = new Map<string, Promise<void>>();
  private activated = false;
  private countsActivated = false;
  private directoryNetworkLoaded = false;
  private workingTimer: ReturnType<typeof setTimeout> | null = null;
  private listVisible = true;
  private workingConsumers = 0;
  private staleForRecovery = false;
  private disposed = false;
  private generation = 0;
  // Directory and count requests share a clock. A late response cannot replace
  // totals from a later successful read. Cache hydration precedes both.
  private readSequence = 0;
  private appliedCountsSequence = 0;
  private countsPending = false;
  private countsAgain = false;
  private readonly keyLocks = perCountKey(() => 0);
  private readonly keyRevisions = perCountKey(() => 0);
  private needsCountsReconcile = false;
  private countsDirty = false;
  private readonly pinning = new Set<string>();
  private readonly marking = new Set<string>();
  /** Wait marks being sent, and whether Server has told the progress since. */
  private readonly waitMarks = new Map<string, { told: boolean }>();
  private readonly lifecycleLocks = new Map<symbol, readonly TaskProgressCountKey[]>();
  private readonly metadataCache = new Map<string, { thread: Thread; fetchedAt: number }>();
  private readonly metadataInflight = new Map<string, Promise<Thread | null>>();
  private readonly timesForgotten = new Map<string, number>();
  private readonly previewRefreshInflight = new Set<string>();
  private readonly previewRefreshAgain = new Set<string>();
  private readonly previewRefreshedAt = new Map<string, number>();
  private readonly releaseView: () => void;

  private readonly port: DokodPort;
  private readonly view: WorkbenchView;
  private readonly bridge: ThreadDirectoryBridge;
  private readonly signal: AbortSignal;

  constructor(
    port: DokodPort,
    view: WorkbenchView,
    bridge: ThreadDirectoryBridge,
    signal: AbortSignal,
  ) {
    this.port = port;
    this.view = view;
    this.bridge = bridge;
    this.signal = signal;
    this.releaseView = subscribeKey(
      view.store,
      "showRouterThreads",
      () => this.reload({ clearExisting: true }),
      true,
    );
  }

  get isListVisible(): boolean {
    return this.listVisible;
  }

  get hasWorkingConsumer(): boolean {
    return this.workingConsumers > 0;
  }

  isMarking(id: string): boolean {
    return this.marking.has(id) && !this.waitMarks.has(id);
  }

  /** Whether only a later page lists this Thread. */
  isLaterRow(id: string): boolean {
    return listSections.some((section) => this.laterRows[section].has(id));
  }

  setListVisible(visible: boolean): void {
    if (this.disposed || this.listVisible === visible) return;
    this.listVisible = visible;
    this.watchWorkingTasks();
    if (visible && this.staleForRecovery) {
      this.flushStale();
    }
  }

  retainWorkingSectionConsumer(): () => void {
    if (this.disposed) return () => {};
    this.workingConsumers += 1;
    this.watchWorkingTasks();
    if (this.staleForRecovery) {
      this.flushStale();
    }
    this.fillForWorkingConsumers();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.workingConsumers = Math.max(0, this.workingConsumers - 1);
    };
  }

  private get hasVisibleWork(): boolean {
    return !this.disposed && ((this.activated && this.listVisible) || this.workingConsumers > 0)
      && this.workingRows.length > 0;
  }

  /** Running Tasks follow the waiting ones in "active", so their consumers need the whole list. */
  private fillForWorkingConsumers(): void {
    if (this.workingConsumers > 0 && this.store.sections.active.loaded) void this.loadAll("active");
  }

  private get workingRows(): Thread[] {
    return this.store.sections.active.ids.flatMap((id) => {
      const row = this.bridge.getThread(id);
      return row?.progress?.section === "working" ? [row] : [];
    });
  }

  private watchWorkingTasks(): void {
    if (this.workingTimer !== null || !this.hasVisibleWork) return;
    const versionOf = (row: Thread) => this.bridge.atNewestVersion(row).version;
    const versions = new Map(this.workingRows.map(row => [row.id, versionOf(row)]));
    this.workingTimer = setTimeout(() => {
      this.workingTimer = null;
      if (!this.hasVisibleWork) return;
      const stalled = this.workingRows.some(
        row => versions.has(row.id) && versions.get(row.id) === versionOf(row),
      );
      if (stalled && (typeof document === "undefined" || !document.hidden)) this.recoverVisibleSections();
      this.watchWorkingTasks();
    }, 60_000);
  }

  markStaleForRecovery(): void {
    if (this.disposed) return;
    if (!this.activated && !this.countsActivated && this.workingConsumers === 0) return;
    if (this.workingConsumers > 0) {
      this.staleForRecovery = false;
      void this.bridge.requestDirectoryRefresh({
        silent: true,
        forceReread: true,
      });
      return;
    }
    this.staleForRecovery = true;
    void this.refreshCounts();
  }

  recoverVisibleSections(listCurrentlyVisible: boolean = this.listVisible): void {
    if (this.disposed) return;
    if (listCurrentlyVisible || this.workingConsumers > 0) {
      this.staleForRecovery = false;
      void this.bridge.requestDirectoryRefresh({
        silent: true,
        forceReread: true,
      });
      return;
    }
    this.markStaleForRecovery();
  }

  flushStale(): void {
    if (this.disposed || !this.staleForRecovery) return;
    if (!this.activated && this.workingConsumers === 0) return;
    this.staleForRecovery = false;
    void this.bridge.requestDirectoryRefresh({
      silent: true,
      forceReread: true,
    });
  }

  activateCounts(): void {
    if (this.countsActivated || this.activated || this.disposed) return;
    this.countsActivated = true;
    void this.refreshCounts();
  }

  activate(): void {
    if (this.activated || this.disposed) return;
    this.activated = true;
    this.watchWorkingTasks();
    this.countsActivated = true;
    if (this.staleForRecovery) {
      this.flushStale();
    } else if (!this.directoryNetworkLoaded) {
      void this.bridge.requestDirectoryRefresh({ silent: true });
    } else if (this.countsDirty || this.needsCountsReconcile) {
      void this.refreshCounts();
    }
  }

  showPinned(visible: boolean): void {
    if (visible && !this.store.sections.pinned.loaded) {
      void this.loadMore("pinned");
    }
  }

  reloadPinned(): void {
    if (this.disposed) return;
    if (!this.directoryNetworkLoaded) {
      void this.bridge.requestDirectoryRefresh({ silent: true });
      return;
    }
    // Start the pinned list over from its first page, after any read in flight.
    void this.enqueue("pinned", async () => {
      const dropped = [...this.laterRows.pinned];
      this.laterRows.pinned.clear();
      this.coveredLater.pinned = 0;
      this.store.sections.pinned.cursor = this.heads.pinned.cursor;
      this.removeUnlisted(dropped);
      this.rebuildSection("pinned");
    });
  }

  beginDirectoryRead(): number {
    // Only a read started after a reconnect can satisfy its deferred recovery.
    this.staleForRecovery = false;
    return ++this.readSequence;
  }

  /**
   * Lays out a first page of every list (from network or cache), already merged
   * into the directory. A newer network one keeps the rows shown beyond it and
   * reads them again.
   */
  applyDirectorySnapshot(
    firstPage: readonly Thread[],
    meta: {
      readonly readSequence?: number;
      readonly cursors: Partial<Record<TaskProgressListSection, string>>;
      readonly counts?: Partial<ThreadProgressCounts> | Partial<Record<TaskProgressCountKey, number>>;
      readonly fromCache?: boolean;
      /** Threads updated after this page was requested: leaving one out says nothing about it. */
      readonly newerThreadIds?: ReadonlySet<string>;
    },
  ): void {
    if (this.disposed) return;
    const fromCache = meta.fromCache === true;
    const isInitialLoad = !this.directoryNetworkLoaded || fromCache;
    if (!fromCache) this.directoryNetworkLoaded = true;
    const sequence = fromCache ? 0 : meta.readSequence ?? this.beginDirectoryRead();
    if (meta.counts && sequence >= this.appliedCountsSequence) {
      this.appliedCountsSequence = sequence;
      this.applyCounts(meta.counts, { fromCache });
    }
    if (
      this.activeOrderTracker.observeBatch(
        firstPage.filter((thread) => this.isVisibleInSections(thread)),
        { isInitialLoad, fromCache },
      )
    ) {
      this.syncActiveOrderStore();
    }
    if (fromCache) {
      for (const section of listSections) this.rebuildSection(section);
      return;
    }
    this.activeOrderTracker.markSeeded();
    const activeBefore = [...this.store.sections.active.ids];
    const held = new Set([...firstPage.map((thread) => thread.id), ...(meta.newerThreadIds ?? [])]);
    // A conversation in use keeps its Thread without belonging to any page.
    const covered = (id: string) => held.has(id) || (this.bridge.isInUse(id) && !this.isLaterRow(id));
    const shown = perList<readonly string[]>(() => []);
    const later = perList(() => new Set<string>());
    for (const section of listSections) {
      const cursor = meta.cursors[section] ?? "";
      this.heads[section] = { cursor, revision: this.heads[section].revision + 1 };
      if (!isInitialLoad) shown[section] = this.store.sections[section].ids;
      if (cursor) later[section] = new Set(shown[section].filter((id) => !covered(id)));
    }
    this.laterRows = later;
    this.removeUnlisted(this.bridge.getThreads().map((thread) => thread.id).filter((id) => !held.has(id)));
    for (const section of listSections) {
      const group = this.store.sections[section];
      const { cursor, revision } = this.heads[section];
      const wanted = shown[section].length;
      group.loaded = true;
      group.error = "";
      this.rebuildSection(section);
      if (cursor && (later[section].size > 0 || wanted > this.countCovered(section))) {
        // The old cursor stays until the rows are read again, so a failure keeps both.
        group.cursor ||= cursor;
        void this.enqueue(section, () => this.reread(section, revision, wanted)).catch(() => {});
      } else {
        group.cursor = cursor;
        this.coveredLater[section] = 0;
      }
    }
    this.releaseGone(activeBefore);
    this.fillForWorkingConsumers();
  }

  /**
   * Places one updated Thread (from realtime hint or local mutation) in the
   * lists. Never calls back into AccountService.
   */
  projectThread(
    thread: Thread,
    previous?: Thread,
    options?: { readonly suppressCounts?: boolean; readonly fromCache?: boolean },
  ): void {
    if (this.disposed) return;
    if (this.metadataCache.has(thread.id)) {
      this.metadataCache.set(thread.id, { thread, fetchedAt: Date.now() });
    }
    if (this.activeOrderTracker.observe(thread)) {
      this.syncActiveOrderStore();
    }
    const visible = this.isVisibleInSections(thread);
    for (const section of listSections) {
      const group = this.store.sections[section];
      const shouldInclude =
        visible &&
        isInThreadList(thread, section) &&
        (group.loaded || group.ids.length > 0);
      placeInSortedList(group.ids, thread, shouldInclude, (id) => this.bridge.getThread(id)!);
      // A page read before this change must not drop the row again.
      this.laterRows[section].delete(thread.id);
    }
    this.watchWorkingTasks();
    const prevVisible = previous ? this.isVisibleInSections(previous) : false;
    if (!options?.fromCache) {
      const prevPinned = prevVisible && previous ? isInThreadList(previous, "pinned") : false;
      const nextPinned = visible && isInThreadList(thread, "pinned");
      if (
        (previous || !options?.suppressCounts) &&
        prevPinned !== nextPinned &&
        typeof this.store.counts.pinned === "number"
      ) {
        this.store.counts.pinned = Math.max(0, this.store.counts.pinned + (nextPinned ? 1 : -1));
      }
      if (!options?.suppressCounts) {
        for (const key of countKeys) {
          if (key === "pinned") continue;
          const prevIn = prevVisible && previous ? isInThreadList(previous, key) : false;
          const nextIn = visible && isInThreadList(thread, key);
          if (prevIn !== nextIn && typeof this.store.counts[key] === "number") {
            this.store.counts[key] = Math.max(0, this.store.counts[key] + (nextIn ? 1 : -1));
          }
        }
      }
    }
    if (!options?.suppressCounts && !options?.fromCache && this.hasUnlockedCountChange(previous, thread)) {
      void this.refreshCounts();
    }
    const prevRunId = previous?.progress?.runId ?? "";
    const nextRunId = thread.progress?.runId ?? "";
    const prevState = previous?.progress?.state ?? "";
    const nextState = thread.progress?.state ?? "";
    const previewUnchanged = !thread.preview || thread.preview === previous?.preview;
    const previewMissingCurrentRun =
      Boolean(nextRunId) && thread.preview?.currentRun?.runId !== nextRunId;
    if (
      this.activated &&
      !options?.fromCache &&
      (previewUnchanged || previewMissingCurrentRun) &&
      isWorkThreadVisible(thread, false) &&
      (prevRunId !== nextRunId || prevState !== nextState || !thread.preview)
    ) {
      this.refreshPreview(thread.id);
    }
  }

  /** Loads the next page of a list. */
  loadMore(section: TaskProgressListSection): Promise<void> {
    return this.load(section, false);
  }

  loadAll(section: TaskProgressListSection): Promise<void> {
    return this.load(section, true);
  }

  private load(section: TaskProgressListSection, all: boolean): Promise<void> {
    const group = this.store.sections[section];
    const initial = !this.directoryNetworkLoaded && !group.cursor;
    if (this.disposed || (!initial && group.loaded && !group.cursor)) return Promise.resolve();
    const key = `${section}:${all}`;
    const running = this.loads.get(key);
    if (running) return running;
    group.loading = true;
    group.error = "";
    const generation = this.generation;
    const current = () => !this.disposed && generation === this.generation;
    const load = (initial
      ? this.bridge.requestDirectoryRefresh({ silent: true })
      : this.enqueue(section, () => this.readRest(section, all))
    )
      .catch((error: unknown) => {
        if (current()) group.error = errorMessage(error);
      })
      .finally(() => {
        if (!current()) return;
        this.loads.delete(key);
        if (!this.loads.has(`${section}:${!all}`)) group.loading = false;
      });
    this.loads.set(key, load);
    return load;
  }

  private enqueue(section: TaskProgressListSection, read: () => Promise<void>): Promise<void> {
    const generation = this.generation;
    const next = this.reads[section].then(() =>
      this.disposed || generation !== this.generation ? undefined : read(),
    );
    this.reads[section] = next.catch(() => {});
    return next;
  }

  private async readPage(section: TaskProgressListSection, cursor: string, limit: number) {
    const forgottenAtStart = new Map(this.timesForgotten);
    const page = await this.port.threadsByProgress(
      {
        section,
        includeRouter: this.view.store.showRouterThreads,
        cursor: cursor || undefined,
        limit,
        includePreview: true,
      },
      this.signal,
    );
    // A Thread deleted during the read must not come back.
    const threads = page.threads.filter(({ id }) => this.timesForgotten.get(id) === forgottenAtStart.get(id));
    return { threads, nextCursor: page.nextCursor ?? "" };
  }

  /** Reads the next page, or every remaining one. */
  private async readRest(section: TaskProgressListSection, all: boolean): Promise<void> {
    const group = this.store.sections[section];
    const generation = this.generation;
    do {
      if (group.loaded && !group.cursor) return;
      const { revision } = this.heads[section];
      const page = await this.readPage(section, group.cursor, all ? FILL_PAGE_SIZE : PAGE_SIZE);
      if (this.disposed || generation !== this.generation) return;
      // A newer first page that holds the whole list supersedes this read.
      if (revision !== this.heads[section].revision && !this.heads[section].cursor) return;
      group.cursor = page.nextCursor;
      group.loaded = true;
      this.mergeRows(section, page.threads);
    } while (all && group.cursor);
  }

  /**
   * Reads the rows a new first page does not cover again from its cursor, and
   * replaces them and the cursor together. At least `shown` rows stay listed.
   */
  private async reread(section: TaskProgressListSection, revision: number, shown: number): Promise<void> {
    const head = this.heads[section];
    if (head.revision !== revision) return;
    const group = this.store.sections[section];
    const generation = this.generation;
    // Counted now, so a page loaded since the refresh is read again too.
    const wanted = Math.max(this.laterRows[section].size, shown - this.countCovered(section));
    const rows: Thread[] = [];
    let missing = wanted;
    // Covered rows in between must not cost the last rows their place.
    let limit = wanted + this.coveredLater[section];
    let cursor = head.cursor;
    while (cursor && missing > 0) {
      const page = await this.readPage(section, cursor, Math.min(FILL_PAGE_SIZE, limit));
      if (this.disposed || generation !== this.generation || this.heads[section].revision !== revision) return;
      rows.push(...page.threads);
      missing -= page.threads.filter((row) => !this.isCovered(row.id)).length;
      limit = Math.max(missing, limit - page.threads.length);
      cursor = page.nextCursor;
    }
    group.cursor = cursor;
    this.mergeRows(section, rows, true);
    if (section === "active") this.fillForWorkingConsumers();
  }

  /** Whether the directory holds this Thread without help from a later page. */
  private isCovered(id: string): boolean {
    return this.bridge.getThread(id) !== undefined && !this.isLaterRow(id);
  }

  private countCovered(section: TaskProgressListSection): number {
    return this.store.sections[section].ids.filter((id) => this.isCovered(id)).length;
  }

  private mergeRows(section: TaskProgressListSection, incoming: readonly Thread[], replace = false): void {
    const activeBefore = [...this.store.sections.active.ids];
    const listed = new Set(this.store.sections[section].ids);
    const later = new Set(replace ? [] : this.laterRows[section]);
    if (replace) this.coveredLater[section] = 0;
    const added: Thread[] = [];
    for (const raw of incoming) {
      const covered = this.isCovered(raw.id);
      const row = this.bridge.acceptListedThread(raw);
      if (!row) continue;
      if (covered) this.coveredLater[section] += 1;
      else later.add(row.id);
      if (!listed.has(row.id)) added.push(row);
    }
    const dropped = [...this.laterRows[section]].filter((id) => !later.has(id));
    this.laterRows[section] = later;
    this.removeUnlisted(dropped);
    // Rows already on screen never swap: a later page of "active" goes below them.
    if (section === "active" && this.activeOrderTracker.observeBatch(added, { append: true })) {
      this.syncActiveOrderStore();
    }
    // A newer version may belong in another list than the one read.
    for (const each of listSections) this.rebuildSection(each);
    this.releaseGone(activeBefore);
  }

  /** Removes the Threads no page lists any more; one in use stays. */
  private removeUnlisted(ids: readonly string[]): void {
    for (const id of ids) {
      if (this.isLaterRow(id)) continue;
      if (!this.bridge.isInUse(id)) {
        this.bridge.removeThread(id);
      } else if (isInThreadList(this.bridge.getThread(id)!, "active")) {
        // No page lists it as active, so the held Thread may miss that it ended.
        this.metadataCache.delete(id);
        void this.readThreadMetadata(id);
      }
    }
  }

  /** Releases the anchor of a Thread that left "active", so a later Run enters at the top again. */
  private releaseGone(before: readonly string[]): void {
    const active = this.store.sections.active;
    const listed = new Set(active.ids);
    let changed = false;
    for (const id of before) {
      if (listed.has(id)) continue;
      const held = this.bridge.getThread(id);
      // With more to load, a row that is only further down keeps its anchor.
      if (active.cursor && (!held || isInThreadList(held, "active"))) continue;
      if (this.activeOrderTracker.release(id)) changed = true;
    }
    if (changed) this.syncActiveOrderStore();
  }

  /** Synchronously reads in-memory Thread metadata/preview without network or sandbox activation. */
  peekThreadMetadata(threadId: string): Thread | null {
    if (this.disposed || !threadId) return null;
    const held = this.bridge.getThread(threadId);
    if (held) return held;
    const cached = this.metadataCache.get(threadId);
    if (!cached) return null;
    if (Date.now() - cached.fetchedAt > 30_000) {
      this.metadataCache.delete(threadId);
      return null;
    }
    return cached.thread;
  }

  /** Reads HTTP-only Thread metadata with preview on demand without waking any sandbox. */
  readThreadMetadata(threadId: string): Promise<Thread | null> {
    if (this.disposed || !threadId) return Promise.resolve(null);
    const cached = this.metadataCache.get(threadId);
    if (cached && Date.now() - cached.fetchedAt <= 30_000) {
      return Promise.resolve(cached.thread);
    }
    const inflight = this.metadataInflight.get(threadId);
    if (inflight) return inflight;
    const generation = this.generation;
    const forgottenAtStart = this.timesForgotten.get(threadId) ?? 0;
    const task = this.port
      .thread(threadId, this.signal, { includePreview: true })
      .then((fresh) => {
        if (
          this.disposed ||
          generation !== this.generation ||
          (this.timesForgotten.get(threadId) ?? 0) !== forgottenAtStart ||
          fresh.status === "deleted"
        ) {
          return null;
        }
        const effective = this.bridge.reconcileThread ? this.bridge.reconcileThread(fresh) : fresh;
        if (this.bridge.getThread(threadId)) {
          this.bridge.acceptThread(effective, { suppressCounts: true });
          const merged = this.bridge.atNewestVersion(this.bridge.getThread(threadId) ?? effective);
          this.cacheMetadata(threadId, merged);
          return merged;
        }
        this.cacheMetadata(threadId, effective);
        return effective;
      })
      .catch(() => null)
      .finally(() => {
        if (this.metadataInflight.get(threadId) === task) {
          this.metadataInflight.delete(threadId);
        }
      });
    this.metadataInflight.set(threadId, task);
    return task;
  }

  refreshPreview(threadId: string): void {
    if (this.disposed || !threadId) return;
    if (this.previewRefreshInflight.has(threadId)) {
      this.previewRefreshAgain.add(threadId);
      return;
    }
    const lastAt = this.previewRefreshedAt.get(threadId) ?? 0;
    const known = this.peekThreadMetadata(threadId);
    const knownRunId = known?.progress?.runId ?? "";
    const hasCurrentRunPreview =
      Boolean(known?.preview) &&
      (!knownRunId || known?.preview?.currentRun?.runId === knownRunId);
    if (hasCurrentRunPreview && Date.now() - lastAt < 3_000) {
      return;
    }
    this.previewRefreshInflight.add(threadId);
    const trackLoading = Boolean(known && !known.preview);
    if (trackLoading) {
      this.store.previewRefreshing[threadId] = true;
    }
    const generation = this.generation;
    void (async () => {
      try {
        do {
          this.previewRefreshAgain.delete(threadId);
          const fresh = await this.port.thread(threadId, this.signal, { includePreview: true });
          if (this.disposed || generation !== this.generation || !fresh.preview) return;
          if (this.bridge.getThread(threadId)) {
            this.previewRefreshedAt.set(threadId, Date.now());
            this.bridge.acceptThread(fresh, { suppressCounts: true });
          }
        } while (!this.disposed && generation === this.generation && this.previewRefreshAgain.has(threadId));
      } catch {
        // Read-only preview refresh failure leaves existing thread state intact.
      } finally {
        this.previewRefreshInflight.delete(threadId);
        if (trackLoading) {
          delete this.store.previewRefreshing[threadId];
        }
      }
    })();
  }

  /** Applies one fact to the cached metadata. */
  patchMetadata(transform: (thread: Thread) => Thread, targetId?: string): void {
    if (this.disposed) return;
    for (const [id, entry] of this.metadataCache) {
      if (targetId !== undefined && id !== targetId) continue;
      const next = transform(entry.thread);
      if (next !== entry.thread) this.metadataCache.set(id, { ...entry, thread: next });
    }
  }

  /** Drops a deleted Thread; `removed` is the copy the directory held. */
  forget(id: string, removed?: Thread): void {
    if (this.disposed) return;
    this.metadataCache.delete(id);
    this.metadataInflight.delete(id);
    this.timesForgotten.set(id, (this.timesForgotten.get(id) ?? 0) + 1);
    this.previewRefreshedAt.delete(id);
    this.previewRefreshAgain.delete(id);
    if (this.activeOrderTracker.forget(id)) {
      this.syncActiveOrderStore();
    }
    let listed = false;
    for (const section of listSections) {
      this.laterRows[section].delete(id);
      if (removeFromList(this.store.sections[section].ids, id)) listed = true;
    }
    if (!removed || (!listed && !this.isVisibleInSections(removed))) return;
    let changed = listed;
    for (const key of countKeys) {
      const count = this.store.counts[key];
      if (typeof count === "number" && isInThreadList(removed, key)) {
        this.store.counts[key] = Math.max(0, count - 1);
        changed = true;
      }
    }
    if (changed) void this.refreshCounts();
  }

  beginPinChange(id: string): void {
    if (this.pinning.has(id)) return;
    this.pinning.add(id);
    this.lockCountKeys(pinCountKeys);
  }

  endPinChange(id: string): void {
    if (!this.pinning.delete(id)) return;
    this.unlockCountKeys(pinCountKeys);
    if (!this.pinning.size) void this.refreshCounts();
  }

  beginLifecycleChange(thread?: Thread): symbol {
    const token = Symbol("lifecycle");
    const keys = this.resolveLifecycleLockKeys(thread);
    if (keys.length > 0) {
      this.lifecycleLocks.set(token, keys);
      this.lockCountKeys(keys);
    }
    return token;
  }

  endLifecycleChange(token: symbol): void {
    const keys = this.lifecycleLocks.get(token);
    if (!keys) return;
    this.lifecycleLocks.delete(token);
    this.unlockCountKeys(keys);
    if (!this.lifecycleLocks.size) {
      void this.refreshCounts();
    }
  }

  private resolveLifecycleLockKeys(thread?: Thread): readonly TaskProgressCountKey[] {
    if (!thread) return countKeys;
    const candidates: Thread[] = [thread];
    const listed = this.bridge.getThread(thread.id);
    if (listed && listed !== thread) candidates.push(listed);
    const locked = new Set<TaskProgressCountKey>();
    for (const candidate of candidates) {
      const openCopy: Thread = { ...candidate, status: "open" };
      if (!this.isVisibleInSections(openCopy)) continue;
      if (!openCopy.progress) return countKeys;
      for (const key of countKeys) {
        if (isInThreadList(openCopy, key)) locked.add(key);
      }
    }
    return [...locked];
  }

  async refreshCounts(): Promise<void> {
    if (this.disposed) return;
    if (!this.activated && !this.countsActivated && !this.needsCountsReconcile) {
      this.countsDirty = true;
      return;
    }
    if (this.countsPending) {
      this.countsAgain = true;
      return;
    }
    this.countsPending = true;
    try {
      do {
        this.countsAgain = false;
        const generation = this.generation;
        const sequence = ++this.readSequence;
        const revisionsAtStart = { ...this.keyRevisions };
        try {
          const counts = await this.port.progressCounts(
            this.view.store.showRouterThreads,
            this.signal,
          );
          if (!this.disposed && generation === this.generation && sequence > this.appliedCountsSequence) {
            this.appliedCountsSequence = sequence;
            this.applyCounts(counts, { lockedRevisions: revisionsAtStart });
          }
        } catch {
          // Background badge count refresh keeps existing counts silently on failure.
        }
      } while (!this.disposed && this.countsAgain);
    } finally {
      this.countsPending = false;
    }
  }

  reload(options?: { clearExisting?: boolean }): void {
    if ((!this.activated && !this.countsActivated && this.workingConsumers === 0) || this.disposed) return;
    const clearExisting = options?.clearExisting === true;
    this.staleForRecovery = false;
    this.previewRefreshedAt.clear();
    if (clearExisting) {
      this.generation += 1;
      this.directoryNetworkLoaded = false;
      this.needsCountsReconcile = false;
      this.countsDirty = false;
      const dropped = listSections.flatMap((section) => [...this.laterRows[section]]);
      this.resetPages();
      this.removeUnlisted(dropped);
      if (this.activeOrderTracker.reset()) {
        this.syncActiveOrderStore();
      }
      this.store.sections = perList(emptySection);
      this.store.counts = {};
    }
    if (this.activated || this.workingConsumers > 0) {
      void this.bridge.requestDirectoryRefresh({
        clearExisting,
        silent: true,
        forceReread: true,
      });
    } else {
      void this.refreshCounts();
    }
  }

  async markDone(thread: Thread, done: boolean): Promise<void> {
    const original = thread.progress;
    if (this.disposed || !original?.runId || this.marking.has(thread.id)) return;
    if (done ? !original.canMarkDone : !original.canUnmarkDone) return;
    this.marking.add(thread.id);
    this.lockCountKeys(markCountKeys);
    const section = done ? "done" : "needs_me";
    const listed = this.bridge.getThread(thread.id);
    // An open conversation may hand in a copy older than the listed one; it stays late.
    const late = compareThreadVersion(thread.version, listed?.version) === -1;
    const optimistic: Thread = {
      ...(listed && !late ? withMergedVersion(thread, this.bridge.atNewestVersion(listed).version) : thread),
      progress: { ...original, section, canMarkDone: !done, canUnmarkDone: done },
    };
    this.bridge.acceptThread(optimistic, { suppressCounts: true });
    let decFrom = 0;
    let incTo = 0;
    if (original.section !== section) {
      if (this.store.counts[original.section] !== undefined) {
        const prev = this.store.counts[original.section]!;
        const next = Math.max(0, prev - 1);
        decFrom = prev - next;
        this.store.counts[original.section] = next;
      }
      if (this.store.counts[section] !== undefined) {
        this.store.counts[section]! += 1;
        incTo = 1;
      }
    }
    const revertOptimisticCount = () => {
      if (incTo > 0 && this.store.counts[section] !== undefined) {
        this.store.counts[section]! = Math.max(0, this.store.counts[section]! - incTo);
      }
      if (decFrom > 0 && this.store.counts[original.section] !== undefined) {
        this.store.counts[original.section]! += decFrom;
      }
      decFrom = 0;
      incTo = 0;
    };
    let shouldReconcile = false;
    try {
      const { threadVersion: _, ...progress } = await this.port.markThreadDone(thread.id, original.runId, done, this.signal);
      if (this.disposed) return;
      const current = this.peekThreadMetadata(thread.id);
      if (current?.progress?.runId === original.runId) {
        this.mergeMarkProgress(current, progress);
      }
    } catch (error) {
      if (this.disposed) return;
      shouldReconcile = true;
      if (error instanceof DokodServerError && error.reason === "PROGRESS_CHANGED") {
        const previous = this.peekThreadMetadata(thread.id);
        try {
          const latest = await this.port.thread(thread.id, this.signal);
          if (this.disposed) return;
          if (latest.progress && this.peekThreadMetadata(thread.id) === previous) {
            revertOptimisticCount();
            this.mergeMarkProgress(previous ?? latest, latest.progress);
          }
          return;
        } catch {
          if (this.disposed) return;
        }
      }
      const current = this.peekThreadMetadata(thread.id);
      if (
        current?.progress?.runId === original.runId &&
        current.progress.state === original.state &&
        current.progress.lastActivityAt === original.lastActivityAt &&
        current.progress.section === section
      ) {
        revertOptimisticCount();
        this.mergeMarkProgress(current, original);
      }
    } finally {
      this.marking.delete(thread.id);
      this.unlockCountKeys(markCountKeys);
      if (shouldReconcile && this.hasInitializedCounts()) {
        this.needsCountsReconcile = true;
      }
      if (!this.marking.size) void this.refreshCounts();
    }
  }

  async markWaitDone(thread: Thread): Promise<boolean> {
    const { id } = thread;
    if (this.disposed) return false;
    // The press being sent tells how it went.
    if (this.marking.has(id)) return true;
    // A row may hand in a copy older than the one the directory holds.
    const held = this.bridge.getThread(id);
    const newest = held && this.bridge.atNewestVersion(held);
    const current = newest && compareThreadVersion(thread.version, newest.version) !== 1 ? newest : thread;
    const original = current.progress;
    const runId = original?.runId;
    if (!runId || runId !== thread.progress?.runId) return false;
    if (original.state === "finished" && original.canUnmarkDone) return true;
    if (!original.canMarkWaitDone) return false;

    this.marking.add(id);
    this.lockCountKeys(waitMarkCountKeys);
    this.bridge.acceptThread(
      {
        ...current,
        progress: {
          ...original,
          section: "done",
          state: "finished",
          canMarkWaitDone: false,
          canUnmarkDone: true,
          waitingSummary: undefined,
        },
      },
      { suppressCounts: true },
    );
    const mark = { told: false };
    this.waitMarks.set(id, mark);
    const counted = ([["needs_me", -1], ["done", 1], ["active", -1], ["completed", 1]] as const).filter(([key, by]) => {
      const count = this.store.counts[key];
      if (count === undefined || count + by < 0) return false;
      this.store.counts[key] = count + by;
      return true;
    });
    const settle = (progress: ThreadProgress, version?: string) => {
      const shown = this.bridge.getThread(id);
      if (shown?.progress?.runId === runId) {
        // The directory leaves out a version older than what Server has told since.
        const settled = mark.told ? version : newestThreadVersion(version, this.bridge.atNewestVersion(shown).version);
        mark.told = true;
        this.bridge.acceptThread({ ...shown, version: settled, progress }, { suppressCounts: true });
      }
    };
    let shouldReconcile = false;
    try {
      const { threadVersion, ...progress } = await this.port.markThreadDone(id, runId, true, this.signal);
      if (!this.disposed) settle(progress, threadVersion);
      return true;
    } catch {
      if (this.disposed) return false;
      shouldReconcile = true;
      if (!mark.told && this.bridge.getThread(id)) {
        for (const [key, by] of counted) this.store.counts[key] = Math.max(0, (this.store.counts[key] ?? 0) - by);
        settle(original);
      }
      // It usually went on in a new Run, or only the reply was lost.
      await this.readAfterRefusal(id);
      const now = this.bridge.getThread(id)?.progress;
      return now?.runId === runId && now.state !== "waiting";
    } finally {
      this.waitMarks.delete(id);
      this.marking.delete(id);
      this.unlockCountKeys(waitMarkCountKeys);
      if (shouldReconcile && this.hasInitializedCounts()) {
        this.needsCountsReconcile = true;
      }
      if (!this.marking.size) void this.refreshCounts();
    }
  }

  private async readAfterRefusal(id: string): Promise<void> {
    const forgottenAtStart = this.timesForgotten.get(id);
    try {
      const latest = await this.port.thread(id, this.signal, { includeActivity: true });
      const held = this.bridge.getThread(id);
      if (this.disposed || !held || this.timesForgotten.get(id) !== forgottenAtStart) return;
      this.bridge.acceptThread({ ...held, ...latest });
    } catch {
      // The next push or refresh shows what became of it.
    }
  }

  /** Whether the progress of `held` stays: a wait mark being sent gives way only to newer facts from Server. */
  keepsWaitMark(incoming: Thread, held: Thread): boolean {
    const mark = this.waitMarks.get(held.id);
    if (!mark || mark.told) return false;
    if (compareThreadVersion(incoming.version, held.version) !== 1 && incoming.progress?.runId === held.progress?.runId) {
      return true;
    }
    // A push that leaves the progress out comes with the one held.
    mark.told = incoming.progress !== held.progress;
    return false;
  }

  dispose(): void {
    this.disposed = true;
    if (this.workingTimer !== null) clearTimeout(this.workingTimer);
    this.generation += 1;
    this.releaseView();
    this.resetPages();
    this.activeOrderTracker.reset();
    this.metadataCache.clear();
    this.metadataInflight.clear();
    this.previewRefreshInflight.clear();
    this.previewRefreshAgain.clear();
    this.previewRefreshedAt.clear();
    this.store.previewRefreshing = {};
  }

  private resetPages(): void {
    this.laterRows = perList(() => new Set<string>());
    this.coveredLater = perList(() => 0);
    this.heads = perList(() => ({ cursor: "", revision: 0 }));
    this.reads = perList(() => Promise.resolve());
    this.loads.clear();
  }

  private isVisibleInSections(thread: Thread): boolean {
    return isWorkThreadVisible(thread, this.view.store.showRouterThreads);
  }

  private rebuildSection(section: TaskProgressListSection): void {
    const ids = this.bridge
      .getThreads()
      .filter(
        (thread) =>
          this.isVisibleInSections(thread) &&
          isInThreadList(thread, section) &&
          // Another list's later page says nothing about how far this one was read.
          (this.laterRows[section].has(thread.id) || !this.isLaterRow(thread.id)),
      )
      .sort(compareProgress)
      .map((thread) => thread.id);
    const group = this.store.sections[section];
    if (ids.length !== group.ids.length || ids.some((id, index) => id !== group.ids[index])) group.ids = ids;
    if (section === "active") this.watchWorkingTasks();
  }

  private syncActiveOrderStore(): void {
    this.store.activeOrderAnchors = this.activeOrderTracker.snapshot();
  }

  private cacheMetadata(threadId: string, thread: Thread): void {
    this.metadataCache.delete(threadId);
    this.metadataCache.set(threadId, { thread, fetchedAt: Date.now() });
    if (this.metadataCache.size > 40) {
      this.metadataCache.delete(this.metadataCache.keys().next().value!);
    }
  }

  private lockCountKeys(keys: readonly TaskProgressCountKey[]): void {
    for (const key of keys) {
      this.keyLocks[key] += 1;
      this.keyRevisions[key] += 1;
    }
  }

  private unlockCountKeys(keys: readonly TaskProgressCountKey[]): void {
    for (const key of keys) {
      this.keyLocks[key] = Math.max(0, this.keyLocks[key] - 1);
      this.keyRevisions[key] += 1;
    }
  }

  private hasInitializedCounts(): boolean {
    return countKeys.some((key) => typeof this.store.counts[key] === "number");
  }

  private hasUnlockedCountChange(previous: Thread | undefined, next: Thread): boolean {
    const prevVisible = previous ? this.isVisibleInSections(previous) : false;
    const nextVisible = this.isVisibleInSections(next);
    let anyChanged = false;
    for (const key of countKeys) {
      const prevIn = prevVisible && previous ? isInThreadList(previous, key) : false;
      const nextIn = nextVisible && isInThreadList(next, key);
      if (prevIn !== nextIn) {
        anyChanged = true;
        if (this.keyLocks[key] === 0) return true;
      }
    }
    if (!previous && !anyChanged) {
      return countKeys.some((key) => this.keyLocks[key] === 0);
    }
    return false;
  }

  private applyCounts(
    counts: Partial<ThreadProgressCounts> | Partial<Record<TaskProgressCountKey, number>>,
    options?: {
      readonly fromCache?: boolean;
      readonly lockedRevisions?: Readonly<Record<TaskProgressCountKey, number>>;
    },
  ): void {
    const next = options?.fromCache ? storeCachedCounts(counts) : storeCounts(counts);
    const lockedRevisions = options?.lockedRevisions;
    let skipped = false;
    for (const key of countKeys) {
      const value = next[key];
      if (value === undefined) continue;
      const isProtected =
        this.keyLocks[key] > 0 ||
        (lockedRevisions !== undefined && lockedRevisions[key] !== this.keyRevisions[key]);
      if (isProtected) {
        skipped = true;
        continue;
      }
      this.store.counts[key] = value;
    }
    if (skipped) {
      this.needsCountsReconcile = true;
    } else if (!options?.fromCache) {
      this.needsCountsReconcile = false;
      this.countsDirty = false;
    }
  }

  private mergeMarkProgress(current: Thread, progress: ThreadProgress): void {
    const next = { ...this.bridge.atNewestVersion(current), progress };
    if (compareProgress(current, next) < 0) return;
    this.bridge.acceptThread(next, { suppressCounts: true });
  }
}

function finiteCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : undefined;
}

function storeCounts(
  counts: Partial<ThreadProgressCounts & Record<TaskProgressCountKey, number>>,
): Record<TaskProgressCountKey, number> {
  return {
    needs_me: finiteCount(counts.needs_me ?? counts.needsMe) ?? 0,
    working: finiteCount(counts.working) ?? 0,
    done: finiteCount(counts.done) ?? 0,
    active: finiteCount(counts.active) ?? 0,
    completed: finiteCount(counts.completed) ?? 0,
    pinned: finiteCount(counts.pinned) ?? 0,
  };
}

function storeCachedCounts(
  counts: Partial<ThreadProgressCounts & Record<TaskProgressCountKey, number>>,
): Partial<Record<TaskProgressCountKey, number>> {
  const next: Partial<Record<TaskProgressCountKey, number>> = {};
  const needsMe = finiteCount(counts.needs_me ?? counts.needsMe);
  const working = finiteCount(counts.working);
  const done = finiteCount(counts.done);
  const active = finiteCount(counts.active);
  const completed = finiteCount(counts.completed);
  const pinned = finiteCount(counts.pinned);
  if (needsMe !== undefined) next.needs_me = needsMe;
  if (working !== undefined) next.working = working;
  if (done !== undefined) next.done = done;
  if (active !== undefined) next.active = active;
  if (completed !== undefined) next.completed = completed;
  if (pinned !== undefined) next.pinned = pinned;
  return next;
}
