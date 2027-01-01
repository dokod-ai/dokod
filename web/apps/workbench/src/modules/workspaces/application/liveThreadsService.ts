import { proxy, subscribe } from "valtio/vanilla";
import { observeDocumentVisibility } from "../../../shared/useVisibleInterval";
import type { AgentWorkbenchService } from "../../agent/contract";
import {
  errorMessage,
  type ConversationChange,
  type ConversationMessage,
  type ConversationSnapshot,
  type Thread,
} from "../../agent/domain/models";
import type {
  IWorkspaceLiveThreads,
  LiveThreadTileSnapshot,
  LiveTelemetryEntry,
  LiveWallLayout,
  LiveWorkspaceThreadsSnapshot,
} from "../contract";
import {
  activeSubagentLabels,
  MAX_LIVE_OBSERVED_THREADS,
  projectLiveTelemetry,
  selectWorkingThreads,
} from "../domain/liveTelemetry";

export const LIVE_TILE_UPDATE_INTERVAL_MS = 2_000;
const OFFSCREEN_RELEASE_MS = 1_500;
const SLIM_SNAPSHOT_PAGE_SIZE = 4;
const SLIM_SNAPSHOT_MAX_BODY_BYTES = 256;
const MAX_WINDOW_MESSAGES = 8;

interface StreamHandle {
  readonly controller: AbortController;
  unsubscribe: () => void;
  flushTimer: ReturnType<typeof setTimeout> | null;
  hydrated: boolean;
  lastLatestId: string;
  lastEntriesSignature: string;
  lastSignature: string;
  lastActivityShownAtMs: number | null;
  thread: Thread;
  messages: ConversationMessage[];
}

function tileEntriesSignature(entries: readonly LiveTelemetryEntry[]): string {
  return entries
    .map(
      (entry) =>
        `${entry.id}\u0000${entry.badge}\u0000${entry.text}\u0000${entry.additions ?? 0}\u0000${entry.deletions ?? 0}\u0000${entry.streaming ? 1 : 0}`,
    )
    .join("\u0001");
}

function tileContentSignature(
  entriesSignature: string,
  subagents: readonly string[],
): string {
  return `${entriesSignature}\u0002${subagents.join("\u0001")}`;
}

function upsertBoundedMessage(
  messages: ConversationMessage[],
  incoming: ConversationMessage,
): ConversationMessage[] {
  const index = messages.findIndex((item) => item.id === incoming.id);
  const next =
    index >= 0
      ? messages.map((item, idx) => (idx === index ? incoming : item))
      : [...messages, incoming];
  return next.length > MAX_WINDOW_MESSAGES
    ? next.slice(next.length - MAX_WINDOW_MESSAGES)
    : next;
}

/**
 * Lightweight read-only observer for currently running Tasks across all Workspaces.
 * Uses bounded 4-message/256-byte tail snapshots + viewport-gated LiveDemand leases
 * (skipping queued-inputs, GetThread and Computer refreshes); never wakes a sandbox.
 */
export class WorkspaceLiveThreadsService implements IWorkspaceLiveThreads {
  readonly _serviceBrand = undefined;
  readonly store = proxy<LiveWorkspaceThreadsSnapshot>({
    open: false,
    layout: "grouped",
    tick: 0,
    observedCount: 0,
    tiles: {},
  });

  private readonly handles = new Map<string, StreamHandle>();
  private readonly visibleIds = new Set<string>();
  private readonly offscreenTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private unsubscribeProgress: (() => void) | null = null;
  private unsubscribeThreads: (() => void) | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private stopTickVisibility: (() => void) | null = null;
  private disposed = false;

  constructor(private readonly workbench: AgentWorkbenchService) {}

  ensureCounts(): void {
    if (this.disposed) return;
    this.workbench.taskProgress.activateCounts();
  }

  openWall(): void {
    if (this.disposed) return;
    this.workbench.taskProgress.activate();
    if (this.store.open) {
      this.reconcile();
      return;
    }
    this.store.open = true;
    this.subscribeDirectories();
    this.startTicker();
    this.reconcile();
  }

  closeWall(): void {
    if (!this.store.open && this.handles.size === 0 && this.visibleIds.size === 0) return;
    this.store.open = false;
    this.stopTicker();
    this.unsubscribeDirectories();
    this.clearOffscreenTimers();
    this.visibleIds.clear();
    this.releaseAll();
  }

  setLayout(layout: LiveWallLayout): void {
    if (this.disposed || this.store.layout === layout) return;
    this.store.layout = layout;
  }

  setTileVisible(threadId: string, visible: boolean): void {
    if (this.disposed || !this.store.open) return;
    const pendingRelease = this.offscreenTimers.get(threadId);
    if (visible) {
      if (pendingRelease !== undefined) {
        clearTimeout(pendingRelease);
        this.offscreenTimers.delete(threadId);
      }
      if (!this.visibleIds.has(threadId)) {
        this.visibleIds.add(threadId);
        this.reconcile();
      }
      return;
    }
    if (!this.visibleIds.has(threadId) || pendingRelease !== undefined) return;
    // Debounce off-screen lease release so fast scroll flicks don't thrash HTTP leases.
    const timer = setTimeout(() => {
      this.offscreenTimers.delete(threadId);
      this.visibleIds.delete(threadId);
      if (!this.disposed && this.store.open) {
        this.reconcile();
      }
    }, OFFSCREEN_RELEASE_MS);
    this.offscreenTimers.set(threadId, timer);
  }

  retry(): void {
    if (this.disposed) return;
    this.workbench.taskProgress.activate();
    void this.workbench.taskProgress.loadAll("active");
    if (this.store.open) {
      this.releaseAll();
      this.reconcile();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.closeWall();
  }

  private currentWorkingThreads(): readonly Thread[] {
    return selectWorkingThreads(
      this.workbench.store.threadsById,
      this.workbench.taskProgress.store.sections.active,
      this.workbench.view.store.showRouterThreads,
    );
  }

  private subscribeDirectories(): void {
    if (!this.unsubscribeProgress) {
      this.unsubscribeProgress = subscribe(
        this.workbench.taskProgress.store,
        () => {
          if (this.store.open && !this.disposed) this.reconcile();
        },
      );
    }
    if (!this.unsubscribeThreads) {
      this.unsubscribeThreads = subscribe(this.workbench.store, () => {
        if (this.store.open && !this.disposed) this.reconcile();
      });
    }
  }

  private unsubscribeDirectories(): void {
    this.unsubscribeProgress?.();
    this.unsubscribeProgress = null;
    this.unsubscribeThreads?.();
    this.unsubscribeThreads = null;
  }

  private startTicker(): void {
    if (this.tickTimer !== null || this.stopTickVisibility !== null) return;
    const ensureInterval = () => {
      if (this.tickTimer !== null || this.disposed || !this.store.open) return;
      this.tickTimer = setInterval(() => {
        if (this.disposed || !this.store.open) {
          this.stopTicker();
          return;
        }
        if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
        this.store.tick += 1;
      }, 1000);
    };
    const clearIntervalOnly = () => {
      if (this.tickTimer !== null) {
        clearInterval(this.tickTimer);
        this.tickTimer = null;
      }
    };
    this.stopTickVisibility = observeDocumentVisibility((visible) => {
      if (this.disposed || !this.store.open) {
        this.stopTicker();
        return;
      }
      if (visible) {
        this.store.tick += 1;
        ensureInterval();
      } else {
        clearIntervalOnly();
      }
    });
    if (typeof document === "undefined" || document.visibilityState === "visible") {
      ensureInterval();
    }
  }

  private stopTicker(): void {
    this.stopTickVisibility?.();
    this.stopTickVisibility = null;
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private clearOffscreenTimers(): void {
    for (const timer of this.offscreenTimers.values()) clearTimeout(timer);
    this.offscreenTimers.clear();
  }

  private reconcile(): void {
    if (!this.store.open || this.disposed) return;
    const working = this.currentWorkingThreads();
    const workingIds = new Set(working.map((thread) => thread.id));

    // Only subscribe to Threads that are currently working AND inside the viewport.
    const visibleWorking = working
      .filter((thread) => this.visibleIds.has(thread.id))
      .slice(0, MAX_LIVE_OBSERVED_THREADS);
    const targetIds = new Set(visibleWorking.map((thread) => thread.id));

    for (const id of [...this.handles.keys()]) {
      if (!targetIds.has(id)) {
        // Keep last rendered lines when merely scrolled off-screen; drop completely if no longer working.
        this.releaseOne(id, workingIds.has(id));
      }
    }

    for (const id of Object.keys(this.store.tiles)) {
      if (!workingIds.has(id)) {
        delete this.store.tiles[id];
      }
    }

    for (const thread of visibleWorking) {
      const existing = this.handles.get(thread.id);
      if (existing) {
        existing.thread = thread;
        continue;
      }
      this.subscribeOne(thread);
    }

    this.store.observedCount = this.handles.size;
  }

  private subscribeOne(thread: Thread): void {
    const threadId = thread.id;
    const controller = new AbortController();
    const cached = this.store.tiles[threadId];

    // Preserve cached preview entries when scrolling back into view to avoid skeleton flicker.
    if (cached) {
      cached.observed = true;
      cached.error = "";
    } else {
      this.store.tiles[threadId] = {
        phase: "loading",
        error: "",
        observed: true,
        entries: [],
        subagents: activeSubagentLabels(thread, []),
        pulseRevision: 0,
      };
    }

    const cachedEntries = cached?.entries ?? [];
    const cachedSubagents = cached?.subagents ?? [];
    const cachedEntriesSignature = tileEntriesSignature(cachedEntries);
    const handle: StreamHandle = {
      controller,
      unsubscribe: () => {},
      flushTimer: null,
      hydrated: cachedEntries.length > 0,
      lastLatestId:
        cachedEntries.length > 0 ? cachedEntries[cachedEntries.length - 1]!.id : "",
      lastEntriesSignature: cachedEntriesSignature,
      lastSignature: tileContentSignature(cachedEntriesSignature, cachedSubagents),
      lastActivityShownAtMs: null,
      thread,
      messages: [],
    };

    const scheduleFlush = () => {
      if (controller.signal.aborted || this.handles.get(threadId) !== handle) return;
      if (handle.flushTimer !== null) return;
      const now = Date.now();
      const lastShown = handle.lastActivityShownAtMs;
      const elapsed = lastShown === null ? LIVE_TILE_UPDATE_INTERVAL_MS : now - lastShown;
      if (lastShown === null || elapsed < 0 || elapsed >= LIVE_TILE_UPDATE_INTERVAL_MS) {
        this.commitTile(threadId, handle);
        return;
      }
      const remainingMs = LIVE_TILE_UPDATE_INTERVAL_MS - elapsed;
      handle.flushTimer = setTimeout(() => {
        handle.flushTimer = null;
        if (controller.signal.aborted || this.handles.get(threadId) !== handle) return;
        this.commitTile(threadId, handle);
      }, remainingMs);
    };

    const unsubscribe = this.workbench.subscribeThreadLive(
      threadId,
      {
        onSnapshot: (snapshot: ConversationSnapshot) => {
          if (controller.signal.aborted || this.handles.get(threadId) !== handle) return;
          handle.thread = snapshot.thread;
          handle.messages = snapshot.messages.slice(-MAX_WINDOW_MESSAGES);
          if (!handle.hydrated) {
            if (handle.flushTimer !== null) {
              clearTimeout(handle.flushTimer);
              handle.flushTimer = null;
            }
            this.commitTile(threadId, handle);
          } else {
            scheduleFlush();
          }
        },
        onChanges: (changes: readonly ConversationChange[]) => {
          if (controller.signal.aborted || this.handles.get(threadId) !== handle) return;
          let changed = false;
          for (const change of changes) {
            if (change.message) {
              handle.messages = upsertBoundedMessage(handle.messages, change.message);
              changed = true;
            }
            if (change.thread) {
              handle.thread = change.thread;
              changed = true;
            }
          }
          if (changed) scheduleFlush();
        },
        onError: (error: unknown) => {
          if (controller.signal.aborted || this.handles.get(threadId) !== handle) return;
          const current = this.store.tiles[threadId];
          if (current && current.entries.length === 0) {
            current.phase = "error";
            current.error = errorMessage(error);
          }
        },
      },
      controller.signal,
      {
        pageSize: SLIM_SNAPSHOT_PAGE_SIZE,
        maxBodyBytes: SLIM_SNAPSHOT_MAX_BODY_BYTES,
      },
    );

    handle.unsubscribe = unsubscribe;
    this.handles.set(threadId, handle);
  }

  private commitTile(threadId: string, handle: StreamHandle): void {
    const entries = projectLiveTelemetry(handle.messages, 4);
    const subagents = activeSubagentLabels(handle.thread, handle.messages);
    const latestId = entries.length > 0 ? entries[entries.length - 1]!.id : "";
    const entriesSignature = tileEntriesSignature(entries);
    const signature = tileContentSignature(entriesSignature, subagents);

    const previous = this.store.tiles[threadId];
    let pulseRevision = previous?.pulseRevision ?? 0;
    if (handle.hydrated && latestId && latestId !== handle.lastLatestId) {
      pulseRevision += 1;
    }

    const entriesChanged = entriesSignature !== handle.lastEntriesSignature;

    handle.hydrated = true;
    if (latestId) {
      handle.lastLatestId = latestId;
    }

    if (
      previous &&
      previous.phase === "ready" &&
      previous.error === "" &&
      previous.observed &&
      pulseRevision === previous.pulseRevision &&
      signature === handle.lastSignature
    ) {
      return;
    }

    if (entries.length > 0 && (entriesChanged || handle.lastActivityShownAtMs === null)) {
      handle.lastActivityShownAtMs = Date.now();
    }
    handle.lastEntriesSignature = entriesSignature;
    handle.lastSignature = signature;

    const next: LiveThreadTileSnapshot = {
      phase: "ready",
      error: "",
      observed: true,
      entries: [...entries],
      subagents: [...subagents],
      pulseRevision,
    };
    this.store.tiles[threadId] = next;
  }

  private releaseOne(threadId: string, preservePreview: boolean): void {
    const handle = this.handles.get(threadId);
    if (!handle) return;
    this.handles.delete(threadId);
    if (handle.flushTimer !== null) {
      clearTimeout(handle.flushTimer);
      handle.flushTimer = null;
    }
    handle.controller.abort();
    handle.unsubscribe();
    if (preservePreview && this.store.tiles[threadId]) {
      this.store.tiles[threadId]!.observed = false;
    } else {
      delete this.store.tiles[threadId];
    }
  }

  private releaseAll(): void {
    for (const id of [...this.handles.keys()]) {
      this.releaseOne(id, false);
    }
    this.store.observedCount = 0;
    this.store.tiles = {};
  }
}
