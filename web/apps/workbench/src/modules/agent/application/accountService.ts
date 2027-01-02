import { raceWithAbort } from "../../../shared/raceWithAbort";
import type { TaskDrawerLocation } from "../domain/models";
import { DokodRequestError, DokodServerError, type ThreadDirectorySnapshot } from "@dokod/sdk";
import { proxy } from "valtio/vanilla";
import { toast } from "@dokod/ui-system/components/sonner";
import { playTaskCompletionSound } from "@dokod/ui-system/sound";
import { t } from "../../../i18n";
import {
  readLocalReadCache,
  writeLocalReadCache,
} from "../../../shared/localReadCache";
import type { AgentWorkbenchService, TaskProgressState } from "../contract";
import { WorkbenchView } from "./workbenchView";
import { newestRunModel, withLatestRunModel } from "../domain/latestRunModel";
import { type DokodPort, type RealtimeHintName, type RealtimeHintSubscription, type RealtimePort, type ThreadSummary, type WorkspaceGitSummaryChange } from "../ports/dokodPort";
import type { WorkbenchVisibilityPort } from "../ports/workbenchVisibility";
import {
  errorMessage,
  type Account,
  type ConversationChange,
  type ConversationSnapshot,
  type PushedChangesPage,
  type Thread,
  type TaskDrawerLocateRequest,
  type WorkbenchSurface,
  type WorkbenchLocation,
  type WorkbenchExtensionsTab,
  type DriveItemSummary,
} from "../domain/models";
import { AgentDraftService, type PendingSetupSubmissionBox } from "./agentDraftService";
import { HistoricalAttachmentService, SharedAttachmentCache } from "./historicalAttachmentService";
import { AttachmentDeliveries } from "./attachmentDeliveries";
import { LOCAL_COPY_WAIT_MS, LocalRunFilesService } from "./localRunFilesService";
import { isLocalRunFileId } from "../domain/localRunFile";
import { desktopRunFilesBridge } from "../../../shared/desktopRunFiles";
import { PageResourcePreloader } from "./pageResourcePreloader";
import { KeyedSerialQueue } from "./threadLifecycleQueue";
import { SharedDeliveredRunOutputs, RunOutputsService } from "./runOutputsService";
import { isWorkThreadVisible } from "../domain/threadNavigation";
import {
  applyObservedPullRequest,
  preserveMergedPullRequests,
  withPullRequests,
  type ObservedPullRequest,
} from "../domain/threadPullRequests";
import {
  applyGitSummaryChange,
  applyGitSummaryOverride,
  canonicalGitSummaryDir,
  compareThreadVersion,
  gitSummaryKey,
  mergeThreadPreview,
  mergeThreadProgress,
  newestThreadVersion,
  normalizeThreadVersion,
  preferNewerGitSummary,
  sameThreadContent,
  withMergedThreadFields,
  withMergedVersion,
  type GitSummaryOverride,
} from "../domain/threadVersion";
import { isEndedRunState } from "../domain/taskExecutionStatus";
import { TaskCompletionSoundTracker } from "../domain/taskCompletionSoundTracker";
import { TaskProgressService } from "./taskProgressService";
import {
  INITIAL_DIALOGUE_PAGE_SIZE,
  INITIAL_OUTLINE_PAGE_SIZE,
  ThreadService,
  isSignInRefusal,
  liveDemandRenewDelayMs,
  liveDemandTtlMs,
  type ConversationViewMode,
} from "./threadService";
import { signalTelemetry } from "../../../shared/telemetry/signals";
import { isTransientReadError } from "../../../shared/transientError";
import {
  ComposerDraftRegistry,
  ROUTER_SETUP_DRAFT_KEY,
  threadDraftKey,
} from "../../../shared/chat/composerDraftStore";
import { workbenchDraftSlotConfig } from "../../../shared/chat/workbenchDraftSlotConfig";
import { ReadPositionSync } from "./readPositionSync";
import {
  agentRefKey,
  type AgentManagementService,
  type AgentRef,
} from "../../agent-management/contract";
import { isLocalComputer, type IComputerDirectory } from "../../computer-directory/contract";

const UNKNOWN_THREAD_RETRY_MS = 1_000;

type PreferenceWrite = {
  readonly startVersion: string | undefined;
  confirmed?: { version: string; value: boolean };
};
type PendingPreference = Map<string, PreferenceWrite | null>;

export class AccountService implements AgentWorkbenchService {
  readonly _serviceBrand = undefined;
  readonly store = proxy({
    surface: "home" as WorkbenchSurface,
    threadsById: {} as Record<string, Thread>,
    loading: true,
    error: "",
    taskDrawerThreadId: "",
    taskDrawerOpenSeq: 0,
    taskDrawerLocate: null as TaskDrawerLocateRequest | null,
    assistantThreadId: "",
    stoppingThreadIds: [] as string[],
    threadsFromNetwork: false,
    directoryFromNetwork: false,
    automationId: "",
    extensionsTab: "" as WorkbenchExtensionsTab | "",
    realtime: "connecting",
    realtimeReconnecting: false,
    signedOut: false,
    driveItems: [] as DriveItemSummary[],
    driveItemsLoading: false,
    driveItemsError: "",
  });
  readonly taskProgress: TaskProgressService;
  readonly previewAttachments: HistoricalAttachmentService;
  readonly draftRegistry: ComposerDraftRegistry;
  onTaskAttention(listener: Parameters<AgentWorkbenchService["onTaskAttention"]>[0]) {
    return this.taskCompletionSoundTracker.onTaskAttention(listener);
  }
  private readonly taskCompletionSoundTracker = new TaskCompletionSoundTracker({
    onComplete: () => playTaskCompletionSound(),
  });
  private readonly sharedAttachmentCache = new SharedAttachmentCache();
  private readonly localRunFiles = new LocalRunFilesService();
  /** Apart from what Tasks show: the main conversation only shows copies compared with their uploads. */
  private readonly routerLocalRunFiles = new LocalRunFilesService();
  private readonly verifiedMacAttachmentPaths = new Map<string, string | null>();
  private readonly verifyingMacAttachmentPaths = new Map<string, Promise<string | null>>();
  private readonly attachmentDeliveries: AttachmentDeliveries;
  private readonly sharedDeliveredRunOutputs = new SharedDeliveredRunOutputs();
  private readonly prefetchRunOutputs: RunOutputsService;
  private readonly prefetchResourcePreloader: PageResourcePreloader;
  private readonly lifetime = new AbortController();
  private readonly agents = new Map<string, AgentDraftService>();
  private readonly threads = new Map<string, ThreadService>();
  private readonly websiteBindings = new Map<ThreadService, () => void>();
  private retirement: Promise<void> | null = null;
  private readonly observedThreads = new Map<ThreadService, number>();
  private readonly retainedThreads = new Map<string, number>();
  private readonly pendingSetupSubmission: PendingSetupSubmissionBox = { current: null };
  private readonly lastAgentKeys = new Map<string, string>();
  private lastDraftComputerId = "";
  private locateNonce = 0;
  private disposed = false;
  private refreshGeneration = 0;
  private networkThreadsLoaded = false;
  private runStateRevision = 0;
  /**
   * Newest version the Server sent for a stored Thread. Kept out of the store: most
   * pushes change only the version, and storing it would draw the whole page again.
   * A Thread edited here has no entry, so its next version is stored and outranks older copies.
   */
  private readonly serverVersions = new WeakMap<Thread, string>();
  private readonly threadRunStateRevisions = new Map<
    string,
    {
      readonly revision: number;
      readonly hasProgress: boolean;
      readonly runId?: string;
      readonly lastActivityAt?: string;
    }
  >();
  private readonly pausedThreadRunStateRevisions = new WeakMap<ThreadService, number>();
  private deferredDirectoryTimer: ReturnType<typeof setTimeout> | null = null;
  private deferredDirectoryPending = false;
  private deferredDirectoryReread = false;
  private readonly summaryDetails = new Set<string>();
  private readonly queuedSummaries = new Map<string, ThreadSummary>();
  private readonly summaryRequests = new Set<Promise<void>>();
  private readonly computerReads = new Map<string, Promise<void>>();
  private readonly computerInvalidated = new Set<string>();
  private readonly computerRefreshedAt = new Map<string, number>();
  // Only paused views count. Reopening removes a view, so insertion order is LRU.
  private readonly preservedRouterThreads = new Set<ThreadService>();
  private readonly preservedTaskThreads = new Set<ThreadService>();
  private static readonly MAX_PRESERVED_ROUTER_THREADS = 8;
  private static readonly MAX_PRESERVED_TASK_THREADS = 4;
  private readonly prefetchedSnapshots = new Map<
    string,
    { readonly snapshot: ConversationSnapshot; readonly readAt: number; readonly savedAt: number }
  >();
  private readonly inflightPrefetches = new Map<string, Promise<ConversationSnapshot | null>>();
  private foreground = true;
  private hiddenAt: number | null = null;
  private realtimeWasReady = false;
  private reconnectNoticeTimer: ReturnType<typeof setTimeout> | null = null;
  private lastForegroundRecovery = -Infinity;
  private foregroundTimer: ReturnType<typeof setTimeout> | null = null;
  private foregroundTimerDueAt = 0;
  /** When a visible return was reported, until its own `focus` has been seen. */
  private returnedAt = -Infinity;
  /** The pending foreground recovery was asked for before a reconnect's reread began, which answers it. */
  private foregroundTimerCovered = false;
  /** The pending foreground recovery already gave way to a reconnect's reread once. */
  private foregroundTimerExtended = false;
  private releaseReconnectReread: (() => void) | null = null;
  private releaseForeground: (() => void) | null = null;
  private releaseOnline: (() => void) | null = null;
  private releaseDeliveryGap: (() => void) | null = null;
  private driveLookup: AbortController | null = null;
  private driveLookupGeneration = 0;
  private lastDriveQuery: string | null = null;
  private readonly savingPins: PendingPreference = new Map();
  private readonly forgottenRevisions = new Map<string, number>();
  private directoryRefreshSeq = 0;
  private readonly forgottenAtRefreshSeq = new Map<string, number>();
  /** Threads updated since the directory read in flight was sent, which its reply may predate. */
  private readonly acceptedDuringRefresh = new Set<string>();
  private readonly lifecycleGenerations = new Map<string, number>();
  private readonly lifecycleQueue = new KeyedSerialQueue();
  private readonly confirmedThreads = new Map<string, Thread>();
  private optimisticStopSeq = 0;
  private readonly optimisticStops = new Map<
    string,
    {
      readonly token: number;
      readonly runId: string;
      readonly previousRunState: string | undefined;
    }
  >();
  private agentDirectory: Promise<void> | null = null;
  private releaseSummaries: (() => void) | null = null;
  private releaseConversationDeltas: (() => void) | null = null;
  private releaseGitSummaries: (() => void) | null = null;
  private releaseTaskPullRequests: (() => void) | null = null;
  private releaseUsageLimits: (() => void) | null = null;
  private readonly pullRequestReads = new Set<string>();
  private readonly pullRequestRereads = new Set<string>();
  private gitSummaryRevision = 0;
  private readonly gitSummaryOverrides = new Map<string, GitSummaryOverride>();
  private staleOnReconnect = {
    taskPullRequests: false,
    directory: false,
  };
  private computersVisible = false;
  /** Lightweight read-only live telemetry listeners keyed by Thread ID. */
  private readonly liveTileSubscribers = new Map<
    string,
    Set<{
      receive(changes: readonly ConversationChange[]): void;
      recover(): void;
      dispose(): void;
    }>
  >();
  constructor(
    readonly account: Account,
    private readonly port: DokodPort,
    private readonly realtime: RealtimePort,
    readonly computers: IComputerDirectory,
    readonly management: AgentManagementService,
    readonly view: WorkbenchView,
    initialSurface: WorkbenchSurface = "home",
    private readonly visibility?: WorkbenchVisibilityPort,
    private readonly bindWebsiteThread?: (thread: ThreadService) => () => void,
    ensureDriveSummary?: (itemId: string) => void,
  ) {
    this.store.surface = initialSurface;
    new ReadPositionSync(port, this.lifetime.signal, visibility);
    this.taskProgress = new TaskProgressService(
      port,
      view,
      {
        getThread: (id) => this.store.threadsById[id],
        getThreads: () => Object.values(this.store.threadsById),
        atNewestVersion: (thread) => this.atNewestVersion(thread),
        requestDirectoryRefresh: async (options) =>
          options?.forceReread && options.silent && !options.clearExisting
            ? this.scheduleDirectoryRefresh(options)
            : this.refreshThreads(options),
        acceptThread: (thread, options) => this.acceptThread(thread, options),
        acceptListedThread: (thread) => this.acceptListedThread(thread),
        isInUse: (id) => this.threads.has(id) || this.confirmedThreads.has(id),
        removeThread: (id) => {
          delete this.store.threadsById[id];
        },
        reconcileThread: (thread) => this.reconcileOptimisticStop(thread),
      },
      this.lifetime.signal,
    );
    this.attachmentDeliveries = new AttachmentDeliveries(
      port,
      {
        thisComputerId: () => this.routerLocalRunFiles.computerId,
        thread: (id) => this.findKnownThread(id),
        conversations: (threadId) => this.loadedConversations(threadId),
        output: (attachmentId) => this.sharedDeliveredRunOutputs.published(attachmentId),
        screenshot: (attachmentId) =>
          this.sharedDeliveredRunOutputs.isScreenshot(attachmentId) || this.sharedAttachmentCache.isScreenshot(attachmentId),
      },
      this.lifetime.signal,
    );
    this.previewAttachments = new HistoricalAttachmentService(port, this.sharedAttachmentCache, this.localRunFiles);
    this.draftRegistry = new ComposerDraftRegistry({
      accountId: account.id,
      uploadFile: port.uploadFile ? (file, signal) => port.uploadFile(file, signal) : undefined,
      lifetimeSignal: this.lifetime.signal,
      resolveSlotConfig: workbenchDraftSlotConfig,
      onUploadError: (msg) => {
        toast.error(msg, { id: `draft-upload-error:${msg}` });
      },
    });
    this.prefetchRunOutputs = new RunOutputsService(port, this.sharedDeliveredRunOutputs);
    this.prefetchResourcePreloader = new PageResourcePreloader(
      this.previewAttachments,
      this.prefetchRunOutputs,
    );
    if (ensureDriveSummary) {
      this.prefetchResourcePreloader.configure({ ensureDriveSummary });
    }
    if (account.id) {
      const cacheKey = this.directoryCacheKey();
      void readLocalReadCache<CachedThreadDirectory>(account.id, "taskProgress", cacheKey).then((cached) => {
        if (
          this.disposed ||
          this.networkThreadsLoaded ||
          cacheKey !== this.directoryCacheKey() ||
          Object.keys(this.store.threadsById).length > 0 ||
          !cached ||
          !Array.isArray(cached.threads) ||
          cached.threads.length === 0
        ) {
          return;
        }
        const hydrated: Thread[] = [];
        for (const thread of cached.threads) {
          if (!thread.id || !isWorkThreadVisible(thread, true)) continue;
          this.store.threadsById[thread.id] = thread;
          hydrated.push(thread);
        }
        this.taskCompletionSoundTracker.observeBatch(hydrated, { fromCache: true });
        this.taskProgress.applyDirectorySnapshot(hydrated, {
          cursors: {},
          counts: cached.counts,
          fromCache: true,
        });
      });
    }
  }
  setAssistantThread(threadId: string): void {
    if (!this.disposed) this.store.assistantThreadId = threadId;
  }
  get preferredDraftComputerId(): string {
    return this.lastDraftComputerId;
  }
  get location(): WorkbenchLocation {
    if (this.store.surface === "automations") {
      return this.store.automationId
        ? { surface: "automations", automationId: this.store.automationId }
        : { surface: "automations" };
    }
    if (this.store.surface === "connectors") {
      return this.store.extensionsTab === "skills"
        ? { surface: "connectors", extensionsTab: "skills" }
        : { surface: "connectors" };
    }
    return { surface: this.store.surface };
  }
  async restoreLocation(location: WorkbenchLocation): Promise<void> {
    if (this.disposed) return;
    this.store.automationId = location.surface === "automations" ? (location.automationId ?? "") : "";
    this.store.extensionsTab = location.surface === "connectors" ? (location.extensionsTab ?? "") : "";
    this.enter(location.surface);
  }
  /** Registers a consumer for pushed Router state; returns the release. */
  private acceptSummary(summary: ThreadSummary): void {
    if (this.disposed) return;
    const known = this.threadAtNewestVersion(summary.threadId);
    if (known && summary.threadState?.status === "deleted") {
      // A deletion that completed after its receipt: the Thread is gone.
      this.forgetThread(known.id);
      return;
    }
    if (summary.threadState) this.noteRemotePreferences(summary.threadId, summary.version, summary.threadState);
    if (known) {
      const versionCmp = compareThreadVersion(summary.version, known.version);
      if (versionCmp === -1) return;
      const ts = summary.threadState;
      // Only facts present in this summary replace the directory record.
      const next = withLatestRunModel({ ...known }, ts?.latestRunModel);
      const version = newestThreadVersion(summary.version, known.version);
      if (version) next.version = version;
      if (ts) {
        for (const key of ["agentComputerId", "workspaceComputerId", "agentKey", "status", "title"] as const) {
          if (ts[key] !== undefined) next[key] = ts[key] as never;
        }
        // A Git summary describes one Workspace's directory.
        if (next.workspaceComputerId !== known.workspaceComputerId) delete next.gitSummary;
        if (ts.pinned !== undefined && !this.savingPins.has(known.id))
          next.pinned = ts.pinned;
      }
      const hasLoadedThread = this.threads.has(known.id);
      if (summary.currentRunState !== undefined) {
        next.currentRunState = summary.currentRunState;
        if (hasLoadedThread) {
          this.threadRunStateRevisions.set(
            known.id,
            summary.progress
              ? {
                  revision: ++this.runStateRevision,
                  hasProgress: true,
                  runId: summary.progress.runId,
                  lastActivityAt: summary.progress.lastActivityAt,
                }
              : {
                  revision: ++this.runStateRevision,
                  hasProgress: false,
                },
          );
        }
      } else if (summary.progress && hasLoadedThread) {
        const existingMeta = this.threadRunStateRevisions.get(known.id);
        if (existingMeta?.hasProgress && existingMeta.runId !== summary.progress.runId) {
          this.threadRunStateRevisions.set(known.id, {
            revision: existingMeta.revision,
            hasProgress: false,
          });
        }
      }
      if (summary.progress) {
        next.progress = mergeThreadProgress(summary.progress, known.progress);
      }
      const reconciled = this.reconcileOptimisticStop(next);
      const runChanged = reconciled.currentRunState !== known.currentRunState;
      const executionChanged = reconciled.agentComputerId !== known.agentComputerId || reconciled.workspaceComputerId !== known.workspaceComputerId ||
        reconciled.agentKey !== known.agentKey;
      this.acceptThread(reconciled);
      const loaded = this.threads.get(known.id);
      if (executionChanged) {
        // The hint names the new computers but not the directory that goes with
        // them, so a Thread no page is showing is read again.
        if (loaded && this.observedThreads.has(loaded)) void loaded.refresh();
        else void this.port.thread(known.id, this.lifetime.signal).then(
          (thread) => { if (!this.disposed) this.acceptThreadEntity(thread); },
          () => undefined,
        );
      }
      if (runChanged) this.refreshComputerForRun(known.agentComputerId, reconciled.currentRunState);
      if (loaded && this.observedThreads.has(loaded) && reconciled.version) {
        loaded.observeServerVersion(reconciled.version);
      }
      if (loaded && !this.observedThreads.has(loaded)) {
        if (this.isArchivedThread(loaded)) {
          this.removePreservedThread(loaded);
          this.pauseOrReclaimColdThread(loaded);
        } else if (!this.isPreservedThread(loaded) && this.canReclaimThread(loaded)) {
          this.reclaimThread(loaded);
        }
      }
    }
    if (!known) {
      const observedLoaded = this.threads.get(summary.threadId);
      if (observedLoaded && this.observedThreads.has(observedLoaded) && summary.version) {
        observedLoaded.observeServerVersion(summary.version);
      }
      this.taskCompletionSoundTracker.observeSummaryHint(summary);
      if (this.summaryDetails.has(summary.threadId)) {
        const previousSummary = this.queuedSummaries.get(summary.threadId);
        if (
          previousSummary &&
          summary.threadState?.status !== "deleted" &&
          compareThreadVersion(summary.version, previousSummary.version) === -1
        ) {
          return;
        }
        const previous = previousSummary?.threadState;
        const latestRunModel = newestRunModel(previous?.latestRunModel, summary.threadState?.latestRunModel);
        const version = newestThreadVersion(summary.version, previousSummary?.version);
        this.queuedSummaries.set(summary.threadId, {
          ...summary,
          ...(version ? { version } : {}),
          threadState: previous || summary.threadState ? {
            id: summary.threadId,
            ...previous,
            ...summary.threadState,
            ...(latestRunModel ? { latestRunModel } : {}),
          } : undefined,
        });
        return;
      }
      this.summaryDetails.add(summary.threadId);
      const request = this.readUnknownThread(summary);
      this.summaryRequests.add(request);
      void request.finally(() => this.summaryRequests.delete(request));
    }
  
  }
  /** Reads a Thread the directory does not hold; summaries pushed meanwhile are applied after it. */
  private async readUnknownThread(summary: ThreadSummary): Promise<void> {
    const id = summary.threadId;
    const revision = this.forgottenRevisions.get(id) ?? 0;
    const deleted = () =>
      (this.forgottenRevisions.get(id) ?? 0) !== revision ||
      this.queuedSummaries.get(id)?.threadState?.status === "deleted";
    let thread: Thread | null = null;
    try {
      thread = await this.port.thread(id, this.lifetime.signal).catch(async (error: unknown) => {
        if (this.disposed || deleted() || !isTransientReadError(error)) throw error;
        await new Promise((resolve) => setTimeout(resolve, UNKNOWN_THREAD_RETRY_MS));
        if (this.disposed || deleted()) throw error;
        return this.port.thread(id, this.lifetime.signal);
      });
    } catch {
      // A background read stays silent; the next summary or directory read brings the Thread.
    }
    const gone = deleted();
    const queued = this.queuedSummaries.get(id);
    this.summaryDetails.delete(id);
    this.queuedSummaries.delete(id);
    if (this.disposed) return;
    if (!thread || gone) {
      this.taskCompletionSoundTracker.clearSummaryHint(id);
      if (queued?.threadState?.status === "deleted") this.forgetThread(id);
      return;
    }
    if (thread.currentRunState !== undefined && this.threads.has(thread.id)) {
      this.threadRunStateRevisions.set(thread.id, {
        revision: ++this.runStateRevision,
        hasProgress: Boolean(thread.progress),
        runId: thread.progress?.runId,
        lastActivityAt: thread.progress?.lastActivityAt,
      });
    }
    this.acceptThread(withLatestRunModel(thread, summary.threadState?.latestRunModel));
    const loaded = this.threads.get(thread.id);
    const observedVersion = newestThreadVersion(thread.version, summary.version);
    if (loaded && this.observedThreads.has(loaded) && observedVersion) {
      loaded.observeServerVersion(observedVersion);
    }
    if (thread.currentRunState !== undefined)
      this.refreshComputerForRun(thread.agentComputerId, thread.currentRunState);
    if (queued) this.acceptSummary(queued);
  }
  onRealtimeHint<N extends RealtimeHintName>(name: N, subscription: RealtimeHintSubscription<N>): () => void {
    return this.realtime.on(name, subscription);
  }
  draftAgent(computerId: string, agentKey?: string, allowedAgentKeys?: readonly string[]): AgentDraftService | null {
    const targets = this.management.selectable(computerId)
      .map(agent => agent.ref)
      .filter(target => !allowedAgentKeys || allowedAgentKeys.includes(target.agentKey));
    const preferred = agentKey ?? this.lastAgentKeys.get(computerId);
    const target = targets.find(target => target.agentKey === preferred) ?? targets[0];
    if (!target) return null;
    this.lastDraftComputerId = computerId;
    if (agentKey) this.lastAgentKeys.set(computerId, target.agentKey);
    return this.agentFor(target);
  }
  pendingDraftAgent(): AgentDraftService | null {
    return [...this.agents.values()].find((agent) => agent.draftSubmission !== null) ?? null;
  }
  setComputersVisible(visible: boolean): void {
    if (this.disposed) return;
    const wasVisible = this.computersVisible;
    this.computersVisible = visible;
    if (visible && !wasVisible && this.store.surface !== "computers") {
      setTimeout(() => {
        if (!this.disposed && this.isComputersVisible()) {
          void this.management.refresh({ silent: true });
        }
      }, 0);
    }
  }

  private isComputersVisible(): boolean {
    return this.store.surface === "computers" || this.computersVisible;
  }

  navigate(surface: WorkbenchSurface): void {
    this.store.automationId = "";
    this.store.extensionsTab = "";
    this.enter(surface);
  }

  openExtensionsTab(tab: WorkbenchExtensionsTab): void {
    this.store.automationId = "";
    this.store.extensionsTab = tab;
    this.enter("connectors");
  }

  openAutomation(automationId: string): void {
    const id = automationId.trim();
    if (!id) return;
    this.store.automationId = id;
    this.enter("automations");
  }

  private enter(surface: WorkbenchSurface): void {
    if (this.disposed) return;
    if (this.store.surface === surface) return;
    this.store.surface = surface;
    if (surface !== "home" && this.deferredDirectoryPending) {
      this.clearDeferredDirectory();
      if (this.deferredDirectoryReread) this.staleOnReconnect.directory = true;
    }
    if (
      surface === "home" &&
      (this.staleOnReconnect.taskPullRequests ||
        this.staleOnReconnect.directory ||
        !this.networkThreadsLoaded)
    ) {
      this.staleOnReconnect.taskPullRequests = false;
      if (!this.networkThreadsLoaded) {
        this.scheduleDeferredDirectory(this.refreshGeneration, false);
      } else if (this.taskProgress.isListVisible) {
        this.staleOnReconnect.directory = false;
        if (!this.deferredDirectoryPending) {
          this.scheduleDirectoryRefresh({ forceReread: true });
        }
      } else {
        this.staleOnReconnect.directory = true;
        this.taskProgress.markStaleForRecovery();
      }
    }
    if (surface === "computers" || (this.computersVisible && surface === "workspaces")) {
      // Defer background directory revalidation past the tab-switch paint frame,
      // and keep it silent when ready so clicking Agent never broadcasts a
      // directory.refreshing storm across management.store subscribers.
      setTimeout(() => {
        if (!this.disposed && this.isComputersVisible()) {
          void this.management.refresh({ silent: true });
        }
      }, 0);
    }
  }
  async start(): Promise<void> {
    if (this.disposed) return;
    let connected = false;
    // The SDK reports no state until the replacement socket opens, which a slow endpoint can delay.
    const reconnect = () => {
      this.realtime.reconnect();
      if (connected) this.watchReconnect();
    };
    if (this.visibility && !this.releaseForeground) {
      let observed = false;
      this.releaseForeground = this.visibility.onForeground((visible) => {
        if (this.disposed) return;
        const wasHidden = !this.foreground;
        this.foreground = visible;
        if (!visible) {
          observed = true;
          this.hiddenAt ??= Date.now();
          return;
        }
        const hiddenMs = this.hiddenAt === null ? 0 : Date.now() - this.hiddenAt;
        this.hiddenAt = null;
        if (observed) {
          const connectionUnhealthy =
            !this.realtime.isReady || this.realtime.isHealthy?.(STALE_REALTIME_CONNECTION_MS) === false;
          const deliveryGap = this.realtime.hasDeliveryGap?.(STALE_REALTIME_CONNECTION_MS) === true;
          if (deliveryGap || hiddenMs >= STALE_REALTIME_CONNECTION_MS) this.beginCatchUp();
          if (wasHidden && connectionUnhealthy) reconnect();
          // One return reports both `visibilitychange` and `focus`.
          const sameReturn = !wasHidden && Date.now() - this.returnedAt < SAME_RETURN_MS;
          this.returnedAt = wasHidden ? Date.now() : -Infinity;
          if (deliveryGap) this.scheduleForegroundRecovery(0);
          else if (wasHidden) this.scheduleForegroundRecovery(FOREGROUND_RECOVERY_INTERVAL_MS);
          else if (!sameReturn) this.scheduleForegroundRecovery(FOCUS_CALIBRATION_INTERVAL_MS);
        }
        observed = true;
      });
    }
    this.releaseDeliveryGap ??=
      this.realtime.onDeliveryGap?.(() => {
        if (this.disposed || !this.foreground) return;
        this.beginCatchUp();
        this.scheduleForegroundRecovery(0);
      }) ?? null;
    if (this.visibility && !this.releaseOnline) {
      this.releaseOnline = this.visibility.onOnline(() => {
        if (this.disposed) return;
        this.beginCatchUp();
        reconnect();
      });
    }
    let initialWideRecoveryDone = false;
    // Like realtime.start, subscribe once however often start runs.
    this.releaseSummaries ??= this.realtime.on("dokod.thread.changed", {
      apply: (summary) => this.acceptSummary(summary),
      // A missed or unreadable summary: coalesce onto one bounded directory
      // refresh when visible, or defer to counts-only until returning to view.
      // Computers and their Agents reread on their own hints.
      reread: () => {
        if (this.disposed) return;
        this.handleDirectoryReconnectReread("thread");
      },
    });
    this.releaseReconnectReread ??= this.realtime.on("dokod.computer.changed", {
      apply: () => {},
      // Computers come in the reread's last tier.
      reread: () => {
        if (this.foregroundTimerCovered) this.clearForegroundTimer();
      },
    });
    this.releaseGitSummaries ??= this.realtime.on("dokod.workspace.git_summary.changed", {
      apply: (change) => this.acceptGitSummary(change),
      reread: () => {
        if (this.disposed) return;
        this.handleDirectoryReconnectReread("git");
      },
    });
    this.releaseTaskPullRequests ??= this.realtime.on("dokod.task.pull_requests.changed", {
      apply: (change) => this.refreshTaskPullRequests(change.threadId),
      reread: () => {
        if (this.disposed) return;
        this.handleDirectoryReconnectReread("pr");
      },
    });
    this.releaseUsageLimits ??= this.realtime.on("dokod.agent.usage_limits.changed", {
      // Quota is watched on the computers page, and entering it reads every computer again.
      apply: ({ computerId }) => {
        if (this.isComputersVisible()) this.refreshComputerMetadata(computerId, { force: true });
      },
      reread: () => void this.management.refresh({ silent: true }),
    });
    this.releaseConversationDeltas ??= this.onRealtimeHint("dokod.thread.conversation.delta", {
      apply: (delta) => this.threads.get(delta.threadId)?.receivePreview(delta),
      // Ranges sent while disconnected are lost; the conversation reread and the running
      // item's next durable checkpoint (at most a few seconds away) carry the text.
      reread: () => {},
    });
    this.realtime.start(
      (pages) => {
        if (this.disposed || pages.length === 0) return;
        const byThread = new Map<string, PushedChangesPage[]>();
        for (const page of pages) {
          const bucket = byThread.get(page.threadId);
          if (bucket) bucket.push(page);
          else byThread.set(page.threadId, [page]);
        }
        for (const [sid, threadPages] of byThread.entries()) {
          const thread = this.threads.get(sid);
          if (thread) thread.receive(threadPages);
          const subscribers = this.liveTileSubscribers.get(sid);
          if (subscribers) {
            const flattened = threadPages.flatMap((page) => page.changes);
            if (flattened.length > 0) {
              for (const sub of subscribers) sub.receive(flattened);
            }
          }
        }
      },
      (threadId) => {
        if (this.disposed) return;
        if (!threadId && connected) {
          initialWideRecoveryDone = true;
          if (this.foreground) this.lastForegroundRecovery = Date.now();
          this.foregroundTimerCovered = this.foregroundTimer !== null;
        }
        // Without a Thread the whole connection recovered: each hint
        // subscription (the Thread directory included) rereads on its own.
        if (threadId) this.refreshComputerMetadata(this.threadComputer(threadId));
        for (const thread of this.observedThreads.keys()) {
          if (!threadId || thread.store.thread.id === threadId) {
            thread.noteRecoveryTargetVersion(
              this.knownServerVersion(thread.store.thread.id),
            );
            void thread.open();
          }
        }
        this.recoverLiveTiles(threadId);
      },
      (state) => {
        this.store.realtime = state;
        const ready = this.realtime.isReady;
        // A visible page wakes from sleep to a connection that is found dead long after its last message.
        const lastActivityAt = this.realtime.lastInboundActivityAt;
        if (this.realtimeWasReady && !ready && lastActivityAt &&
            Date.now() - lastActivityAt >= STALE_REALTIME_CONNECTION_MS) this.beginCatchUp();
        this.realtimeWasReady = ready;
        if (ready) this.clearReconnectNotice();
        else if (connected) this.watchReconnect();
        if (state !== "ready") {
          if (!ready) this.foregroundTimerCovered = false;
          return;
        }
        if (connected) {
          this.giveWayToReconnectReread();
          return;
        }
        connected = true;
        signalTelemetry("realtime_ms");
        initialWideRecoveryDone = false;
        // A slow or retried first connection may already trigger SDK-wide recovery. Let
        // that schedule its refresh before checking for Threads and live tiles that still need one.
        queueMicrotask(() => {
          if (this.disposed || !this.realtime.isReady) return;
          for (const thread of this.observedThreads.keys()) {
            thread.recoverInitialConnection();
          }
          if (!initialWideRecoveryDone) this.recoverLiveTiles();
        });
      },
    );
    await this.refresh();
  }
  /** Reports a lost connection once it stays down for a while and only while it is still being re-established. */
  private watchReconnect(): void {
    const settle = () => {
      this.store.realtimeReconnecting =
        !this.disposed && !this.realtime.isReady && this.realtime.isConnecting === true;
    };
    if (this.store.realtimeReconnecting) {
      // A failed attempt reports its state before it schedules the next one.
      queueMicrotask(settle);
      return;
    }
    this.reconnectNoticeTimer ??= setTimeout(() => {
      this.reconnectNoticeTimer = null;
      settle();
    }, RECONNECT_NOTICE_DELAY_MS);
  }
  private clearReconnectNotice(): void {
    if (this.reconnectNoticeTimer) clearTimeout(this.reconnectNoticeTimer);
    this.reconnectNoticeTimer = null;
    this.store.realtimeReconnecting = false;
  }
  private clearDeferredDirectory(): void {
    if (this.deferredDirectoryTimer) {
      clearTimeout(this.deferredDirectoryTimer);
      this.deferredDirectoryTimer = null;
    }
    this.deferredDirectoryPending = false;
  }
  private scheduleDeferredDirectory(generation: number, reread: boolean): void {
    this.clearDeferredDirectory();
    this.deferredDirectoryPending = true;
    this.deferredDirectoryReread = reread;
    this.deferredDirectoryTimer = setTimeout(() => {
      const pending = this.deferredDirectoryPending;
      this.clearDeferredDirectory();
      if (!pending || this.disposed || generation !== this.refreshGeneration || this.store.surface !== "home") return;
      if (this.deferredDirectoryReread || !this.networkThreadsLoaded) {
        void this.refreshThreads({ silent: true });
      }
    }, 250);
  }
  async refresh(): Promise<void> {
    if (this.disposed) return;
    const generation = ++this.refreshGeneration;
    this.clearDeferredDirectory();
    const rereadDirectory = this.networkThreadsLoaded;
    this.store.loading = true;
    const agents = this.management.refresh();
    this.agentDirectory ??= agents.then(() => undefined, () => undefined);
    const [agentResult] = await Promise.allSettled([agents]);
    if (this.disposed || generation !== this.refreshGeneration) return;
    if (agentResult.status === "fulfilled") this.markAllComputersFresh();
    this.store.error =
      agentResult.status === "rejected" ? errorMessage(agentResult.reason) : "";
    this.store.loading = false;
    // Only Assistant Home proactively loads the Thread directory (deferred past
    // first paint so it does not compete for connection slots). Non-Home surfaces
    // skip /v1/threads/directory unless a consumer explicitly activates it.
    if (this.store.surface === "home") {
      this.scheduleDeferredDirectory(generation, rereadDirectory);
    }
  }

  private markAllComputersFresh(): void {
    const now = Date.now();
    for (const computer of this.computers.store.directory.computers) {
      this.computerRefreshedAt.set(computer.computerId, now);
    }
  }

  private threadComputer(id: string): string | undefined {
    return this.store.threadsById[id]?.agentComputerId ??
      [...this.observedThreads.keys()].find((thread) => thread.store.thread.id === id)?.store.thread.agentComputerId;
  }

  private refreshVisibleComputers(): void {
    const computers = new Set(this.isComputersVisible()
      ? this.computers.store.directory.computers.map((computer) => computer.computerId)
      : [...this.observedThreads.keys()].map((thread) => thread.store.thread.agentComputerId));
    if (computers.size > 1) {
      // Background computer reads stay silent and wait for the next refresh.
      void this.management.refreshComputers().then(() => this.markAllComputersFresh(), () => {});
      return;
    }
    for (const id of computers) this.refreshComputerMetadata(id, { force: true });
  }

  /**
   * A computer's own changes push their own hint. A Run's change matters to the
   * computers page, and a Run may have failed because of its computer or Agent account.
   */
  private refreshComputerForRun(id: string | undefined, state: Thread["currentRunState"]): void {
    if (this.isComputersVisible() || state === "failed" || state === "interrupted") this.refreshComputerMetadata(id);
  }

  // Execution state invalidates an observation; only GET computer metadata can
  // establish online. Retain a later invalidation while an older read is pending.
  private refreshComputerMetadata(id: string | undefined, options?: { force?: boolean }): void {
    if (!id || this.disposed || !this.foreground) return;
    const force = options?.force === true;
    if (!force) {
      if (this.management.store.directory.refreshing) return;
      const refreshedAt = this.computerRefreshedAt.get(id) ?? 0;
      if (refreshedAt > 0 && Date.now() - refreshedAt < 5_000) return;
    }
    if (this.computerReads.has(id)) {
      this.computerInvalidated.add(id);
      return;
    }
    const reading = (async () => {
      try {
        do {
          this.computerInvalidated.delete(id);
          try {
            await this.management.refreshComputer(id, this.lifetime.signal);
            this.computerRefreshedAt.set(id, Date.now());
          } catch {
            // Background computer metadata refresh stays silent and waits for the next refresh.
          }
        } while (!this.disposed && this.foreground && this.computerInvalidated.has(id));
      } finally {
        this.computerReads.delete(id);
      }
    })();
    this.computerReads.set(id, reading);
  }

  notePullRequest(pr: ObservedPullRequest): void {
    if (this.disposed) return;
    const storeChanged = this.patchThreads((current) => applyObservedPullRequest(current, pr));
    for (const service of this.threads.values()) {
      const next = applyObservedPullRequest(service.store.thread, pr);
      if (next !== service.store.thread) {
        service.noteThreadPullRequests(next.pullRequests);
      }
    }
    if (storeChanged) {
      this.persistDirectoryCache();
    }
  }
  private preferenceThread(id: string): Thread | undefined {
    return this.threadAtNewestVersion(id) ?? this.peekThread(id);
  }

  private noteRemotePreferences(id: string, version: string | undefined, facts: Pick<Thread, "pinned">): void {
    if (!version || !this.savingPins.has(id)) return;
    if (!normalizeThreadVersion(version)) return;
    const write = this.savingPins.get(id);
    if (facts.pinned === undefined || !write) return;
    const baseline = newestThreadVersion(write.startVersion, write.confirmed?.version);
    if (!baseline || compareThreadVersion(version, baseline) === 1) {
      write.confirmed = { version, value: facts.pinned };
    }
  }

  private finishPreference(id: string, revision: number): void {
    const confirmed = this.savingPins.get(id)?.confirmed;
    this.savingPins.delete(id);
    if (this.disposed || (this.forgottenRevisions.get(id) ?? 0) !== revision) return;
    const current = this.preferenceThread(id);
    if (!current) return;
    if (confirmed && current.pinned !== confirmed.value) {
      this.acceptThread({
        ...current,
        version: newestThreadVersion(current.version, confirmed.version),
        pinned: confirmed.value,
      });
    }
    this.threads.get(id)?.noteThreadPinned(confirmed?.value ?? current.pinned);
  }

  async toggleThreadPinned(id: string): Promise<void> {
    await this.updateThreadPinned(id, null);
  }

  async setThreadPinned(id: string, pinned: boolean, options?: { readonly silent?: boolean }): Promise<void> {
    await this.updateThreadPinned(id, pinned, options);
  }

  private async updateThreadPinned(
    id: string,
    nextPinned: boolean | null,
    options?: { readonly silent?: boolean },
  ): Promise<void> {
    if (this.disposed || this.savingPins.has(id)) return;
    this.savingPins.set(id, null);
    const forgetRevAtStart = this.forgottenRevisions.get(id) ?? 0;
    let known: Thread | undefined;
    let previousPinned = false;
    let pinned = false;
    let appliedOptimistic = false;
    try {
      known = this.preferenceThread(id);
      if (!known) {
        const fetched = await this.port.thread(id, this.lifetime.signal);
        if (
          this.disposed ||
          (this.forgottenRevisions.get(id) ?? 0) !== forgetRevAtStart
        ) {
          return;
        }
        if (fetched.status === "deleted") {
          this.forgetThread(id);
          return;
        }
        known = this.preferenceThread(id) ?? fetched;
      }
      this.savingPins.set(id, { startVersion: known.version });
      previousPinned = known.pinned === true;
      pinned = nextPinned === null ? !previousPinned : nextPinned;
      if (previousPinned === pinned) return;
      if (!this.store.threadsById[id]) {
        this.acceptThread(known, { suppressCounts: true });
      }
      this.taskProgress.beginPinChange(id);
      appliedOptimistic = true;
      this.acceptThread({ ...known, pinned });
      const updated = await this.port.setThreadPinned(id, pinned, this.lifetime.signal);
      if (
        this.disposed ||
        (this.forgottenRevisions.get(id) ?? 0) !== forgetRevAtStart
      ) {
        return;
      }
      this.noteRemotePreferences(id, updated.version, updated);
      this.acceptThread(updated);
    } catch (error) {
      if (
        this.disposed ||
        (this.forgottenRevisions.get(id) ?? 0) !== forgetRevAtStart
      ) {
        return;
      }
      if (error instanceof DokodServerError && error.reason === "NOT_FOUND") {
        this.forgetThread(id);
        toast.error(errorMessage(error));
        return;
      }
      let restoredFromServer = false;
      if (appliedOptimistic && error instanceof DokodRequestError && error.uncertain) {
        try {
          const latest = await this.port.thread(id, this.lifetime.signal);
          if (
            this.disposed ||
            (this.forgottenRevisions.get(id) ?? 0) !== forgetRevAtStart
          ) {
            return;
          }
          if (latest.status === "deleted") {
            this.forgetThread(id);
            toast.error(errorMessage(error));
            return;
          }
          this.noteRemotePreferences(id, latest.version, latest);
          this.acceptThread(latest);
          restoredFromServer = true;
          const confirmed = this.savingPins.get(id)?.confirmed;
          if ((latest.pinned === true) === pinned && (confirmed?.value ?? this.preferenceThread(id)?.pinned) === pinned) {
            if (!options?.silent) showPinnedSaved(pinned);
            return;
          }
        } catch (readError) {
          if (
            this.disposed ||
            (this.forgottenRevisions.get(id) ?? 0) !== forgetRevAtStart
          ) {
            return;
          }
          if (readError instanceof DokodServerError && readError.reason === "NOT_FOUND") {
            this.forgetThread(id);
            toast.error(errorMessage(error));
            return;
          }
        }
      }
      if (appliedOptimistic && known && !restoredFromServer) {
        const currentLocal = this.preferenceThread(id) ?? known;
        this.acceptThread({ ...currentLocal, pinned: previousPinned });
      }
      toast.error(errorMessage(error));
      return;
    } finally {
      this.finishPreference(id, forgetRevAtStart);
      if (appliedOptimistic) this.taskProgress.endPinChange(id);
    }
    if (!this.disposed && !options?.silent && this.preferenceThread(id)?.pinned === pinned) showPinnedSaved(pinned);
  }

  private clearOptimisticStop(id: string): void {
    this.optimisticStops.delete(id);
    if (!this.disposed && this.store.stoppingThreadIds.includes(id)) {
      this.store.stoppingThreadIds = this.store.stoppingThreadIds.filter((item) => item !== id);
    }
  }

  private patchKnownThreadRunState(
    id: string,
    nextRunState: string | undefined,
    options?: { readonly onlyIfCurrentRunState?: string },
  ): void {
    if (this.disposed || !id) return;
    const expected = options?.onlyIfCurrentRunState;
    this.patchThreads(
      (current) =>
        current.currentRunState === nextRunState ||
        (expected !== undefined && current.currentRunState !== expected)
          ? current
          : { ...current, currentRunState: nextRunState },
      id,
    );
  }

  /** Applies one fact outside a Thread's version to the directory and to cached metadata. */
  private patchThreads(transform: (thread: Thread) => Thread, targetId?: string): boolean {
    let changed = false;
    for (const id of targetId === undefined ? Object.keys(this.store.threadsById) : [targetId]) {
      const current = this.threadAtNewestVersion(id);
      const next = current && transform(current);
      if (!next || next === current) continue;
      this.store.threadsById[id] = next;
      changed = true;
    }
    this.taskProgress.patchMetadata(transform, targetId);
    return changed;
  }

  private reconcileOptimisticStop(thread: Thread): Thread {
    const entry = this.optimisticStops.get(thread.id);
    if (!entry) return thread;
    if (isThreadSettledFromOptimisticStop(thread, entry.runId)) {
      this.clearOptimisticStop(thread.id);
      return thread;
    }
    if (thread.currentRunState === "cancel_requested") return thread;
    return { ...thread, currentRunState: "cancel_requested" };
  }

  private beginOptimisticStop(
    id: string,
    options?: { readonly runId?: string; readonly syncThreadService?: boolean },
  ): number | null {
    if (!id || this.disposed || this.optimisticStops.has(id)) return null;
    const known = this.preferenceThread(id);
    if (known && !this.store.threadsById[id]) {
      this.acceptThread(known, { suppressCounts: true });
    }
    const runId =
      options?.runId ||
      known?.progress?.runId ||
      known?.activity?.activeRun?.runId ||
      "";
    const token = ++this.optimisticStopSeq;
    this.optimisticStops.set(id, {
      token,
      runId,
      previousRunState: known?.currentRunState,
    });
    if (!this.store.stoppingThreadIds.includes(id)) {
      this.store.stoppingThreadIds = [...this.store.stoppingThreadIds, id];
    }
    this.patchKnownThreadRunState(id, "cancel_requested");
    if (options?.syncThreadService !== false) {
      this.threads.get(id)?.noteExternalStopRequested();
    }
    return token;
  }

  private rollbackOptimisticStop(
    id: string,
    token: number,
    options?: { readonly syncThreadService?: boolean },
  ): void {
    const entry = this.optimisticStops.get(id);
    if (!entry || entry.token !== token) return;
    this.clearOptimisticStop(id);
    this.patchKnownThreadRunState(id, entry.previousRunState, {
      onlyIfCurrentRunState: "cancel_requested",
    });
    if (options?.syncThreadService !== false) {
      this.threads.get(id)?.rollbackExternalStopRequested(entry.previousRunState);
    }
  }

  private settleOptimisticStopFromThread(id: string, settledRunState?: string): void {
    if (!id || this.disposed) return;
    const hadOptimistic = this.optimisticStops.has(id);
    if (hadOptimistic) {
      this.clearOptimisticStop(id);
    }
    if (isEndedRunState(settledRunState)) {
      this.patchKnownThreadRunState(id, settledRunState, {
        onlyIfCurrentRunState: "cancel_requested",
      });
    }
  }

  private rereadThreadAfterStop(id: string, fallbackRunState?: string): void {
    if (this.disposed || typeof this.port.thread !== "function") return;
    void this.port
      .thread(id, this.lifetime.signal)
      .then((fresh) => {
        if (!this.disposed) {
          this.acceptThread(
            fresh,
            this.store.threadsById[fresh.id] ? undefined : { suppressCounts: true },
          );
        }
      })
      .catch(() => {
        if (!this.disposed && !this.optimisticStops.has(id)) {
          this.patchKnownThreadRunState(id, fallbackRunState, {
            onlyIfCurrentRunState: "cancel_requested",
          });
        }
      });
  }

  async stopThread(id: string): Promise<"stopped" | "already_ended"> {
    if (!id || this.disposed) throw new Error(t("agent.errors.workbenchClosed"));
    if (this.optimisticStops.has(id) || this.store.stoppingThreadIds.includes(id)) {
      return "stopped";
    }
    const previousRunState = this.preferenceThread(id)?.currentRunState;
    const token = this.beginOptimisticStop(id);
    try {
      const result = await this.port.stopThread(id, this.lifetime.signal);
      const stopped = Boolean(result.receipt || result.stopped);
      if (this.disposed) {
        return stopped ? "stopped" : "already_ended";
      }
      if (!stopped) {
        this.clearOptimisticStop(id);
        this.taskProgress.reload();
        void this.threads.get(id)?.refresh();
        this.rereadThreadAfterStop(id, previousRunState);
        return "already_ended";
      }
      if (!result.receipt) {
        // Non-Run work (background tasks, SubTasks, waits, or held result) was
        // stopped. Keep the optimistic stopping state until authoritative reload
        // observes progress leaving "working" so online async background-task
        // stops do not flash back to "working", while synchronous releases
        // converge immediately on reread.
        this.taskProgress.reload();
        void this.threads.get(id)?.refresh();
        this.rereadThreadAfterStop(id, previousRunState);
        return "stopped";
      }
      if (isEndedRunState(result.receipt.state)) {
        this.settleOptimisticStopFromThread(id, result.receipt.state);
        this.taskProgress.reload();
        void this.threads.get(id)?.refresh();
        this.rereadThreadAfterStop(id, result.receipt.state);
        return "stopped";
      }
      this.taskProgress.reload();
      void this.threads.get(id)?.refresh();
      return "stopped";
    } catch (error) {
      if (!this.disposed) {
        if (error instanceof DokodServerError && error.reason === "NOT_FOUND") {
          this.forgetThread(id);
        } else if (token !== null) {
          this.rollbackOptimisticStop(id, token);
        }
      }
      throw error;
    }
  }
  async closeThread(id: string): Promise<Thread> {
    return this.changeLifecycle(id, "closed", (signal) => this.port.closeThread(id, signal));
  }
  subTask(
    rootThreadId: string,
    childId: string,
    signal: AbortSignal,
    options?: { readonly cursor?: string; readonly includeConversation?: boolean; readonly pageSize?: number },
  ) {
    return this.port.subTask(rootThreadId, childId, signal, {
      cursor: options?.cursor,
      includeConversation: options?.includeConversation,
      pageSize: options?.pageSize,
    });
  }
  stopSubTask(rootThreadId: string, childId: string, signal: AbortSignal) {
    return this.port.stopSubTask(rootThreadId, childId, signal);
  }
  async reopenThread(id: string): Promise<Thread> {
    return this.changeLifecycle(id, "open", (signal) => this.port.reopenThread(id, signal));
  }
  private async changeLifecycle(
    id: string,
    targetStatus: "closed" | "open",
    change: (signal: AbortSignal) => Promise<Thread>,
  ): Promise<Thread> {
    if (this.disposed) throw new Error(t("agent.errors.workbenchClosed"));
    const generation = (this.lifecycleGenerations.get(id) ?? 0) + 1;
    this.lifecycleGenerations.set(id, generation);
    const directoryKnown = this.threadAtNewestVersion(id);
    const loadedKnown = this.threads.get(id)?.store.thread;
    const known =
      directoryKnown &&
      loadedKnown &&
      compareThreadVersion(loadedKnown.version, directoryKnown.version) === 1
        ? {
            ...loadedKnown,
            progress: loadedKnown.progress ?? directoryKnown.progress,
            pinned: loadedKnown.pinned ?? directoryKnown.pinned,
          }
        : (directoryKnown ?? this.peekThread(id));
    if (known && !this.confirmedThreads.has(id)) {
      this.confirmedThreads.set(id, known);
    }
    const lifecycleToken = this.taskProgress.beginLifecycleChange(known);
    if (known) {
      if (!this.store.threadsById[id]) {
        this.acceptThread(known, { suppressCounts: true });
      }
      this.acceptLifecycle(
        {
          ...known,
          status: targetStatus,
          ...(targetStatus === "closed" ? { pinned: false } : {}),
        },
        { authoritative: false },
      );
    } else {
      this.threads.get(id)?.noteThreadStatus(targetStatus);
    }
    return this.lifecycleQueue.enqueue(id, async () => {
      try {
        if (this.disposed) throw new Error(t("agent.errors.workbenchClosed"));
        const updated = await change(this.lifetime.signal);
        if (this.disposed) return updated;
        if (this.lifecycleGenerations.get(id) === generation) {
          this.confirmedThreads.delete(id);
          this.acceptLifecycle(updated);
        } else {
          this.confirmedThreads.set(id, updated);
        }
        return updated;
      } catch (error) {
        if (this.disposed || this.lifecycleGenerations.get(id) !== generation) {
          throw error;
        }
        if (error instanceof DokodRequestError && error.uncertain) {
          try {
            const latest = await this.port.thread(id, this.lifetime.signal);
            if (this.disposed || this.lifecycleGenerations.get(id) !== generation) throw error;
            this.confirmedThreads.delete(id);
            this.acceptLifecycle(latest);
            if (latest.status === targetStatus) {
              return latest;
            }
            toast.error(errorMessage(error));
            throw error;
          } catch (readError) {
            if (readError === error) throw error;
            if (this.disposed || this.lifecycleGenerations.get(id) !== generation) throw error;
            if (readError instanceof DokodServerError && readError.reason === "NOT_FOUND") {
              this.confirmedThreads.delete(id);
              this.forgetThread(id);
              toast.error(errorMessage(error));
              throw error;
            }
            /* fall through to rollback with the original error */
          }
        }
        const confirmed = this.confirmedThreads.get(id);
        this.confirmedThreads.delete(id);
        if (confirmed !== undefined) {
          const current = this.threadAtNewestVersion(id);
          if (current && current.status === targetStatus) {
            this.acceptLifecycle(
              { ...current, status: confirmed.status, pinned: confirmed.pinned },
              { authoritative: false },
            );
          } else if (!current) {
            this.acceptLifecycle(confirmed, { authoritative: false });
          }
        }
        toast.error(errorMessage(error));
        throw error;
      } finally {
        this.taskProgress.endLifecycleChange(lifecycleToken);
      }
    });
  }
  private acceptLifecycle(
    thread: Thread,
    options?: { readonly authoritative?: boolean },
  ): void {
    const authoritative = options?.authoritative !== false;
    const known = this.threadAtNewestVersion(thread.id);
    const existing = this.threads.get(thread.id);
    const stale =
      compareThreadVersion(
        thread.version,
        newestThreadVersion(known?.version, existing?.store.thread.version),
      ) === -1;
    const merged: Thread = {
      ...thread,
      ...(thread.currentRunState === undefined && known?.currentRunState !== undefined
        ? { currentRunState: known.currentRunState }
        : {}),
      ...(thread.progress === undefined && known?.progress !== undefined
        ? { progress: known.progress }
        : {}),
    };
    if (!stale || known) {
      this.acceptThreadReply(merged);
    }
    if (!existing) return;
    if (authoritative && !stale && thread.currentRunState !== undefined) {
      this.threadRunStateRevisions.set(
        thread.id,
        thread.progress
          ? {
              revision: ++this.runStateRevision,
              hasProgress: true,
              runId: thread.progress.runId,
              lastActivityAt: thread.progress.lastActivityAt,
            }
          : {
              revision: ++this.runStateRevision,
              hasProgress: false,
            },
      );
    }
    existing.noteThreadStatus(
      stale ? (known?.status ?? existing.store.thread.status) : merged.status,
    );
    if (!this.observedThreads.has(existing) && this.isArchivedThread(existing)) {
      this.removePreservedThread(existing);
      this.pauseOrReclaimColdThread(existing);
    }
  }
  /** Removes a deleted Thread from the directory; closes the Task Detail Drawer if open on it. */
  private forgetThread(id: string): void {
    this.clearOptimisticStop(id);
    this.forgottenRevisions.set(id, (this.forgottenRevisions.get(id) ?? 0) + 1);
    this.forgottenAtRefreshSeq.set(id, ++this.directoryRefreshSeq);
    this.prefetchedSnapshots.delete(prefetchKey(id, "outline"));
    this.prefetchedSnapshots.delete(prefetchKey(id, "dialogue"));
    this.inflightPrefetches.delete(prefetchKey(id, "outline"));
    this.inflightPrefetches.delete(prefetchKey(id, "dialogue"));
    const removed = this.store.threadsById[id];
    delete this.store.threadsById[id];
    this.taskCompletionSoundTracker.forget(id);
    this.taskProgress.forget(id, removed);
    if (this.store.taskDrawerThreadId === id) {
      this.store.taskDrawerThreadId = "";
    }
    if (this.store.taskDrawerLocate?.threadId === id) {
      this.store.taskDrawerLocate = null;
    }
    this.draftRegistry.clearSlot(threadDraftKey(id), { clearPersisted: true });
    const existing = this.threads.get(id);
    this.threadRunStateRevisions.delete(id);
    if (existing) {
      this.pausedThreadRunStateRevisions.delete(existing);
      this.removePreservedThread(existing);
      if (!this.observedThreads.has(existing)) {
        this.threads.delete(id);
        this.websiteBindings.get(existing)?.();
        this.websiteBindings.delete(existing);
        existing.dispose();
      }
    }
  }
  private directoryRefreshScheduled = false;
  private directoryRefreshForceReread = false;
  private foregroundTaskRecoveryScheduled = false;
  private threadsRefreshInflight: Promise<void> | null = null;
  private threadsRefreshAgain = false;
  private threadsRefreshAgainOptions = { silent: true, clearExisting: false };
  private handleDirectoryReconnectReread(source: "thread" | "git" | "pr"): void {
    if (this.store.surface === "home") {
      if (source === "pr") this.staleOnReconnect.taskPullRequests = false;
      if (this.taskProgress.isListVisible) {
        this.staleOnReconnect.directory = false;
        if (!this.deferredDirectoryPending) {
          this.scheduleDirectoryRefresh({ forceReread: true });
        }
      } else {
        this.staleOnReconnect.directory = true;
        this.taskProgress.markStaleForRecovery();
      }
      return;
    }
    if (source === "pr") this.staleOnReconnect.taskPullRequests = true;
    this.staleOnReconnect.directory = true;
    this.taskProgress.markStaleForRecovery();
  }
  private scheduleDirectoryRefresh(options?: { readonly forceReread?: boolean }): void {
    if (this.disposed) return;
    if (options?.forceReread) this.directoryRefreshForceReread = true;
    if (this.directoryRefreshScheduled) return;
    this.directoryRefreshScheduled = true;
    queueMicrotask(() => {
      const forceReread = this.directoryRefreshForceReread;
      this.directoryRefreshForceReread = false;
      this.directoryRefreshScheduled = false;
      if (!this.disposed) {
        void this.refreshThreads({ silent: true, forceReread });
      }
    });
  }
  /** Only a visible page reports its catch-up; the recovery itself runs either way. */
  private beginCatchUp(): void {
    if (!this.foreground) return;
    for (const thread of this.observedThreads.keys()) thread.beginCatchUp();
  }
  /**
   * Rereads what the page shows, at least `intervalMs` after the previous recovery.
   * A connection being re-established rereads all of it once it is back, so the
   * recovery only runs on its own when that takes too long.
   */
  private scheduleForegroundRecovery(intervalMs: number): void {
    if (this.disposed || !this.foreground || this.foregroundTaskRecoveryScheduled) return;
    // A reread already under way may have read some of this before it changed.
    this.foregroundTimerCovered = false;
    const now = Date.now();
    const elapsed = now - this.lastForegroundRecovery;
    const reconnecting = !this.realtime.isReady && this.realtime.isConnecting === true;
    const delay = Math.max(
      elapsed >= 0 ? intervalMs - elapsed : 0,
      reconnecting ? RECONNECT_RECOVERY_WAIT_MS : 0,
    );
    if (delay <= 0) {
      this.recoverForeground();
      return;
    }
    if (this.foregroundTimer !== null) {
      if (this.foregroundTimerDueAt <= now + delay) return;
      clearTimeout(this.foregroundTimer);
    }
    this.foregroundTimerDueAt = now + delay;
    this.foregroundTimer = setTimeout(() => this.recoverForeground(), delay);
  }
  /** Once per recovery, so a flapping connection cannot put it off for good. */
  private giveWayToReconnectReread(): void {
    if (this.foregroundTimer === null || this.foregroundTimerExtended) return;
    const dueAt = Date.now() + RECONNECT_RECOVERY_WAIT_MS;
    if (this.foregroundTimerDueAt >= dueAt) return;
    this.foregroundTimerExtended = true;
    clearTimeout(this.foregroundTimer);
    this.foregroundTimerDueAt = dueAt;
    this.foregroundTimer = setTimeout(() => this.recoverForeground(), RECONNECT_RECOVERY_WAIT_MS);
  }
  private clearForegroundTimer(): void {
    if (this.foregroundTimer !== null) clearTimeout(this.foregroundTimer);
    this.foregroundTimer = null;
    this.foregroundTimerExtended = false;
    this.foregroundTimerCovered = false;
  }
  private recoverForeground(): void {
    this.clearForegroundTimer();
    this.lastForegroundRecovery = Date.now();
    if (this.foregroundTaskRecoveryScheduled) return;
    this.foregroundTaskRecoveryScheduled = true;
    queueMicrotask(() => {
      this.foregroundTaskRecoveryScheduled = false;
      if (this.disposed || !this.foreground) return;
      this.realtime.acknowledgeDeliveryGap?.();
      if (this.store.signedOut) this.recoverLiveTiles();
      this.refreshVisibleComputers();
      const listVisibleOnSurface =
        this.store.surface === "home" && this.taskProgress.isListVisible;
      this.staleOnReconnect.directory =
        !listVisibleOnSurface && !this.taskProgress.hasWorkingConsumer;
      this.taskProgress.recoverVisibleSections(listVisibleOnSurface);
      for (const thread of this.observedThreads.keys()) {
        thread.recoverAfterForegroundOrGap();
      }
    });
  }
  private directoryCacheKey(): string {
    return this.view.store.showRouterThreads ? "router" : "default";
  }
  private persistDirectoryCache(): void {
    if (!this.account.id || !this.networkThreadsLoaded || this.disposed) return;
    const threads = Object.values(this.store.threadsById)
      .filter((thread) => !this.taskProgress.isLaterRow(thread.id))
      .slice(0, 50);
    writeLocalReadCache<CachedThreadDirectory>(
      this.account.id,
      "taskProgress",
      this.directoryCacheKey(),
      {
        threads,
        counts: { ...this.taskProgress.store.counts },
      },
      500,
    );
  }
  async refreshThreads(options?: {
    silent?: boolean;
    clearExisting?: boolean;
    forceReread?: boolean;
  }): Promise<void> {
    if (this.disposed) return;
    const silent = options?.silent === true;
    const clearExisting = options?.clearExisting === true;
    if (this.threadsRefreshInflight) {
      if (clearExisting || options?.forceReread) {
        this.threadsRefreshAgain = true;
        this.threadsRefreshAgainOptions = {
          silent: this.threadsRefreshAgainOptions.silent && silent,
          clearExisting: this.threadsRefreshAgainOptions.clearExisting || clearExisting,
        };
      }
      return this.threadsRefreshInflight;
    }
    this.threadsRefreshAgain = false;
    this.threadsRefreshAgainOptions = { silent: true, clearExisting: false };
    let run: Promise<void> | null = null;
    run = (async () => {
      let currentSilent = silent;
      let currentClear = clearExisting;
      try {
        do {
          this.threadsRefreshAgain = false;
          this.threadsRefreshAgainOptions = { silent: true, clearExisting: false };
          this.staleOnReconnect.directory = false;
          this.staleOnReconnect.taskPullRequests = false;
          const gitRevAtStart = this.gitSummaryRevision;
          const requestSeq = ++this.directoryRefreshSeq;
          this.acceptedDuringRefresh.clear();
          const readSequence = this.taskProgress.beginDirectoryRead();
          const includeRouter = this.view.store.showRouterThreads;
          try {
            const snapshot = await this.port.directory(
              {
                includeRouter,
                includePreview: true,
              },
              this.lifetime.signal,
            );
            if (!this.disposed && includeRouter === this.view.store.showRouterThreads) {
              this.networkThreadsLoaded = true;
              this.applyDirectorySnapshot(snapshot, {
                gitRevAtStart,
                requestSeq,
                readSequence,
                clearExisting: currentClear,
              });
              if (!currentSilent) this.store.error = "";
            }
          } catch (error) {
            if (!this.disposed && !currentSilent) this.store.error = errorMessage(error);
          }
          currentSilent = this.threadsRefreshAgainOptions.silent;
          currentClear = this.threadsRefreshAgainOptions.clearExisting;
        } while (!this.disposed && this.threadsRefreshAgain);
      } finally {
        this.threadsRefreshAgain = false;
        this.acceptedDuringRefresh.clear();
        if (this.threadsRefreshInflight === run) {
          this.threadsRefreshInflight = null;
        }
      }
    })();
    this.threadsRefreshInflight = run;
    return run;
  }
  async refreshDriveItems(query?: string): Promise<void> {
    if (this.disposed || !this.port.driveItems) return;
    const normalized = (query ?? this.lastDriveQuery ?? "").trim();
    if (query !== undefined && normalized === this.lastDriveQuery && this.store.driveItemsLoading) {
      return;
    }
    this.lastDriveQuery = normalized;
    this.driveLookup?.abort();
    const controller = new AbortController();
    this.driveLookup = controller;
    const generation = ++this.driveLookupGeneration;
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
    this.store.driveItemsLoading = true;
    this.store.driveItemsError = "";
    try {
      const items = await this.port.driveItems(normalized, signal);
      if (!this.disposed && generation === this.driveLookupGeneration) {
        this.store.driveItems = [...items];
      }
    } catch (error) {
      if (!this.disposed && generation === this.driveLookupGeneration && !signal.aborted) {
        this.store.driveItemsError = errorMessage(error);
      }
    } finally {
      if (!this.disposed && generation === this.driveLookupGeneration) {
        this.store.driveItemsLoading = false;
      }
    }
  }
  private agentFor(target: AgentRef): AgentDraftService {
    const key = agentRefKey(target);
    let agent = this.agents.get(key);
    if (!agent) {
      const setupDraft = this.draftRegistry.get(ROUTER_SETUP_DRAFT_KEY);
      agent = new AgentDraftService(
        target,
        () =>
          this.management
            .agents(target.computerId)
            .find((item) => item.ref.agentKey === target.agentKey) ?? null,
        setupDraft,
        () => this.latestThreadSelection(target),
        this.pendingSetupSubmission,
      );
      this.agents.set(key, agent);
    }
    return agent;
  }
  private isPreservedThread(thread: ThreadService): boolean {
    return this.preservedRouterThreads.has(thread) || this.preservedTaskThreads.has(thread);
  }
  private removePreservedThread(thread: ThreadService): void {
    this.preservedRouterThreads.delete(thread);
    this.preservedTaskThreads.delete(thread);
  }
  private isArchivedThread(thread: ThreadService): boolean {
    const id = thread.store.thread.id;
    if (this.confirmedThreads.has(id)) return false;
    const listed = this.store.threadsById[id];
    const status = listed?.status ?? thread.store.thread.status;
    return (
      status === "closed" ||
      status === "deleted" ||
      Boolean(listed?.readOnlyReason || thread.store.thread.readOnlyReason)
    );
  }
  retainThread(id: string): () => void {
    if (!id || this.disposed) return () => {};
    this.retainedThreads.set(id, (this.retainedThreads.get(id) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = (this.retainedThreads.get(id) ?? 0) - 1;
      if (next > 0) {
        this.retainedThreads.set(id, next);
        return;
      }
      this.retainedThreads.delete(id);
      if (this.disposed) return;
      const candidate = this.threads.get(id);
      if (
        candidate &&
        !this.observedThreads.has(candidate) &&
        (!this.isPreservedThread(candidate) || this.isArchivedThread(candidate)) &&
        this.canReclaimThread(candidate)
      ) {
        this.reclaimThread(candidate);
      }
    };
  }
  private canReclaimThread(thread: ThreadService): boolean {
    if (this.observedThreads.has(thread)) return false;
    const id = thread.store.thread.id;
    if (this.retainedThreads.has(id) || this.confirmedThreads.has(id)) return false;
    const listed = this.store.threadsById[id];
    if (listed && listed.status !== "closed" && listed.progress?.section === "working") {
      return false;
    }
    const meta = this.threadRunStateRevisions.get(id);
    const currentRev = meta?.revision ?? 0;
    const pausedRev = this.pausedThreadRunStateRevisions.get(thread) ?? currentRev;
    const directoryRunStateUpdatedAfterPause = currentRev > pausedRev;
    const sameSourceProgress = meta?.hasProgress
      ? { runId: meta.runId, lastActivityAt: meta.lastActivityAt }
      : undefined;
    return !thread.hasRetainedLocalState(
      listed?.currentRunState !== undefined
        ? {
            currentRunState: listed.currentRunState,
            runId: sameSourceProgress?.runId,
            lastActivityAt: sameSourceProgress?.lastActivityAt,
            runStateUpdatedAfterPause: directoryRunStateUpdatedAfterPause,
          }
        : undefined,
    );
  }
  private reclaimThread(thread: ThreadService): void {
    if (this.disposed) return;
    this.removePreservedThread(thread);
    const id = thread.store.thread.id;
    if (this.threads.get(id) === thread) {
      this.threads.delete(id);
    }
    this.threadRunStateRevisions.delete(id);
    this.pausedThreadRunStateRevisions.delete(thread);
    const releaseWebsiteBinding = this.websiteBindings.get(thread);
    if (releaseWebsiteBinding) {
      this.websiteBindings.delete(thread);
      releaseWebsiteBinding();
    }
    thread.dispose();
  }
  private pauseOrReclaimColdThread(thread: ThreadService): void {
    if (this.canReclaimThread(thread)) {
      this.reclaimThread(thread);
      return;
    }
    thread.pauseLive(false);
  }
  private sweepEvictedColdThreads(): void {
    if (this.disposed || this.threads.size === 0) return;
    for (const candidate of [...this.threads.values()]) {
      if (this.observedThreads.has(candidate)) {
        continue;
      }
      if (this.isPreservedThread(candidate) && !this.isArchivedThread(candidate)) {
        continue;
      }
      if (this.canReclaimThread(candidate)) {
        this.reclaimThread(candidate);
      }
    }
  }
  private pauseThreadWithLru(thread: ThreadService, preserveView: boolean): void {
    if (this.disposed) return;
    this.removePreservedThread(thread);
    const id = thread.store.thread.id;
    this.pausedThreadRunStateRevisions.set(thread, this.threadRunStateRevisions.get(id)?.revision ?? 0);
    if (!preserveView || this.isArchivedThread(thread)) {
      this.pauseOrReclaimColdThread(thread);
      this.sweepEvictedColdThreads();
      return;
    }
    thread.pauseLive(true);
    const router = thread.store.thread.origin === "router";
    const pool = router ? this.preservedRouterThreads : this.preservedTaskThreads;
    const limit = router ? AccountService.MAX_PRESERVED_ROUTER_THREADS : AccountService.MAX_PRESERVED_TASK_THREADS;
    pool.add(thread);
    while (pool.size > limit) {
      const oldest = pool.values().next().value!;
      pool.delete(oldest);
      if (oldest === thread || this.observedThreads.has(oldest)) {
        continue;
      }
      this.pauseOrReclaimColdThread(oldest);
    }
    this.sweepEvictedColdThreads();
  }
  private peekPrefetchedThread(id: string): Thread | undefined {
    for (const mode of ["dialogue", "outline"] as const) {
      const cached = this.prefetchedSnapshots.get(prefetchKey(id, mode));
      if (
        cached &&
        Date.now() - cached.savedAt < PREFETCH_SNAPSHOT_TTL_MS &&
        cached.snapshot.thread?.id === id
      ) {
        return cached.snapshot.thread;
      }
    }
    return undefined;
  }
  hasPrefetchedSnapshot(id: string, viewMode: ConversationViewMode = "outline"): boolean {
    if (!id || this.disposed) return false;
    const cached = this.prefetchedSnapshots.get(prefetchKey(id, viewMode));
    return Boolean(cached && Date.now() - cached.savedAt < PREFETCH_SNAPSHOT_TTL_MS);
  }
  pendingThreadPrefetch(id: string, viewMode: ConversationViewMode) {
    return this.inflightPrefetches.get(prefetchKey(id, viewMode));
  }
  peekPrefetchedSnapshot(id: string): ConversationSnapshot | null {
    if (!id || this.disposed) return null;
    const now = Date.now();
    for (const mode of ["outline", "dialogue"] as const) {
      const cached = this.prefetchedSnapshots.get(prefetchKey(id, mode));
      if (cached && now - cached.savedAt < PREFETCH_SNAPSHOT_TTL_MS) {
        return cached.snapshot;
      }
    }
    return null;
  }
  /** What this page holds of a Thread, wherever it was read for. */
  private *loadedConversations(id: string) {
    const store = this.threads.get(id)?.store;
    if (store) yield { messages: store.messages, runs: store.runs, readAt: store.liveSynced ? Date.now() : 0 };
    for (const mode of ["dialogue", "outline"] as const) {
      const cached = this.prefetchedSnapshots.get(prefetchKey(id, mode));
      if (cached) yield { ...cached.snapshot, readAt: cached.readAt };
    }
  }
  /** Speculatively warms a Thread's recent conversation snapshot (read-only, never wakes sandboxes). */
  prefetchThread(id: string, options?: { viewMode?: ConversationViewMode }): Promise<void> {
    if (!id || this.disposed) return Promise.resolve();
    const viewMode = options?.viewMode ?? "outline";
    if (viewMode === "outline" && this.store.taskDrawerThreadId === id) return Promise.resolve();
    const existing = this.threads.get(id);
    if (existing?.hasLoadedSnapshot) return Promise.resolve();
    const key = prefetchKey(id, viewMode);
    const cached = this.prefetchedSnapshots.get(key);
    if (cached && Date.now() - cached.savedAt < PREFETCH_SNAPSHOT_TTL_MS) {
      return Promise.resolve();
    }
    const inflight = this.inflightPrefetches.get(key);
    if (inflight) return inflight.then(() => undefined);
    const readAt = Date.now();
    const work = this.port
      .snapshot(id, undefined, this.lifetime.signal, {
        viewMode,
        maxBodyBytes: 2048,
        pageSize: viewMode === "dialogue" ? INITIAL_DIALOGUE_PAGE_SIZE : INITIAL_OUTLINE_PAGE_SIZE,
      })
      .then((snapshot) => {
        if (this.disposed || this.inflightPrefetches.get(key) !== work || snapshot.thread?.id !== id || !snapshot.changeCursor) {
          return null;
        }
        this.prefetchedSnapshots.delete(key);
        this.prefetchedSnapshots.set(key, { snapshot, readAt, savedAt: Date.now() });
        while (this.prefetchedSnapshots.size > MAX_PREFETCHED_SNAPSHOTS) {
          const oldestKey = this.prefetchedSnapshots.keys().next().value;
          if (!oldestKey) break;
          this.prefetchedSnapshots.delete(oldestKey);
        }
        if (snapshot.messages.length > 0) {
          this.prefetchResourcePreloader.warmPage({
            pageKey: `prefetch:${viewMode}:${id}:${snapshot.changeCursor}`,
            threadId: id,
            messages: snapshot.messages,
            parentSignal: this.lifetime.signal,
            priority: "ahead",
          });
        }
        return snapshot;
      })
      .catch(() => null)
      .finally(() => {
        if (this.inflightPrefetches.get(key) === work) {
          this.inflightPrefetches.delete(key);
        }
      });
    this.inflightPrefetches.set(key, work);
    return work.then(() => undefined);
  }
  private consumePrefetchedSnapshot(
    id: string,
    viewMode: ConversationViewMode,
  ): ConversationSnapshot | Promise<ConversationSnapshot | null> | null {
    const key = prefetchKey(id, viewMode);
    const cached = this.prefetchedSnapshots.get(key);
    if (cached) {
      this.prefetchedSnapshots.delete(key);
      if (Date.now() - cached.savedAt < PREFETCH_SNAPSHOT_TTL_MS) {
        return cached.snapshot;
      }
    }
    const inflight = this.inflightPrefetches.get(key);
    if (inflight) {
      return inflight;
    }
    return null;
  }
  closeTaskDrawer(): void {
    if (this.disposed) return;
    if (this.store.taskDrawerThreadId) {
      this.store.taskDrawerThreadId = "";
    }
    if (this.store.taskDrawerLocate) {
      this.store.taskDrawerLocate = null;
    }
  }
  consumeTaskDrawerLocate(nonce: number): void {
    if (this.disposed) return;
    if (this.store.taskDrawerLocate?.nonce === nonce) {
      this.store.taskDrawerLocate = null;
    }
  }
  async openById(
    id: string,
    options?: TaskDrawerLocation,
  ): Promise<void> {
    const trimmed = id.trim();
    if (!trimmed || this.disposed) return;
    if (
      !options?.forceDrawer &&
      trimmed === this.store.assistantThreadId &&
      this.store.surface === "home"
    ) {
      this.closeTaskDrawer();
      if (options?.messageId) {
        const routerThread = this.threads.get(trimmed);
        if (routerThread) {
          await routerThread.locateMessage(options.messageId, options.terms, undefined, options.quote);
        }
      }
      return;
    }
    this.store.taskDrawerThreadId = trimmed;
    this.store.taskDrawerOpenSeq += 1;
    this.store.taskDrawerLocate = options && (options.messageId || options.attachmentId || options.runId || options.reply)
      ? {
          nonce: ++this.locateNonce,
          threadId: trimmed,
          messageId: options.messageId,
          attachmentId: options.attachmentId,
          runId: options.runId,
          reply: options.reply,
          toolSettledRunIds: options.toolSettledRunIds,
          suppressedNativeReplyRunIds: options.suppressedNativeReplyRunIds,
          terms: options.terms ? [...options.terms] : [],
          quote: options.quote,
        }
      : null;
  }
  verifiedMacAttachmentPath(attachmentId: string): string | undefined {
    if (!attachmentId || this.disposed || !this.localRunFiles.available()) return undefined;
    const cached = this.verifiedMacAttachmentPaths.get(attachmentId);
    if (cached !== undefined) return cached ?? undefined;
    const verified =
      this.localRunFiles.verifiedPathOf(attachmentId) ??
      this.routerLocalRunFiles.verifiedPathOf(attachmentId);
    if (verified) {
      this.verifiedMacAttachmentPaths.set(attachmentId, verified);
      return verified;
    }
    return undefined;
  }
  async verifyMacAttachmentPath(
    attachmentId: string,
    options?: { readonly forceRefresh?: boolean },
  ): Promise<string | null> {
    if (!attachmentId || this.disposed || !this.localRunFiles.available()) return null;
    if (options?.forceRefresh) {
      this.verifiedMacAttachmentPaths.delete(attachmentId);
    } else if (this.verifiedMacAttachmentPaths.has(attachmentId)) {
      return this.verifiedMacAttachmentPaths.get(attachmentId) ?? null;
    }
    const alreadyVerified =
      this.localRunFiles.verifiedPathOf(attachmentId) ??
      this.routerLocalRunFiles.verifiedPathOf(attachmentId);
    if (alreadyVerified && !options?.forceRefresh) {
      this.verifiedMacAttachmentPaths.set(attachmentId, alreadyVerified);
      return alreadyVerified;
    }
    if (isLocalRunFileId(attachmentId)) {
      return alreadyVerified ?? null;
    }
    const pending = this.verifyingMacAttachmentPaths.get(attachmentId);
    if (pending) return pending;
    const work = (async (): Promise<string | null> => {
      const attachment = this.sharedAttachmentCache.get(attachmentId)?.attachment;
      if (!attachment) return null;
      if (!this.attachmentDeliveries.possible(attachment)) {
        this.verifiedMacAttachmentPaths.set(attachmentId, null);
        return null;
      }
      const delivery = await this.attachmentDeliveries.find(
        attachment,
        Date.now() + LOCAL_COPY_WAIT_MS,
        this.lifetime.signal,
      );
      if (this.disposed) return null;
      if (!delivery) {
        this.verifiedMacAttachmentPaths.set(attachmentId, null);
        return null;
      }
      const reply = await desktopRunFilesBridge()
        ?.stat({ threadId: delivery.threadId, messageId: delivery.messageId, path: delivery.path })
        .catch(() => null);
      if (this.disposed) return null;
      if (
        reply?.code === "OK" &&
        reply.data &&
        (!attachment.sizeBytes || String(reply.data.size) === attachment.sizeBytes)
      ) {
        this.verifiedMacAttachmentPaths.set(attachmentId, delivery.path);
        return delivery.path;
      }
      if (reply && reply.code !== "UNAVAILABLE") {
        this.verifiedMacAttachmentPaths.set(attachmentId, null);
      }
      return null;
    })().finally(() => {
      if (this.verifyingMacAttachmentPaths.get(attachmentId) === work) {
        this.verifyingMacAttachmentPaths.delete(attachmentId);
      }
    });
    this.verifyingMacAttachmentPaths.set(attachmentId, work);
    return work;
  }
  attachmentSourceIsCloud(attachmentId: string, threadId?: string): boolean | undefined {
    if (!attachmentId || this.disposed) return undefined;
    if (isLocalRunFileId(attachmentId) || this.verifiedMacAttachmentPath(attachmentId)) {
      return false;
    }
    const resolvedThreadId =
      threadId ||
      this.sharedAttachmentCache.get(attachmentId)?.attachment.threadId ||
      this.previewAttachments.peekContent(attachmentId)?.threadId;
    if (!resolvedThreadId) return undefined;
    let computerId: string | undefined;
    const published = this.sharedDeliveredRunOutputs.published(attachmentId);
    if (published?.runId) {
      for (const { runs } of this.loadedConversations(resolvedThreadId)) {
        const match = runs.find(({ run }) => run.id === published.runId);
        if (match?.run.workspaceComputerId) {
          computerId = match.run.workspaceComputerId;
          break;
        }
      }
    }
    if (!computerId) {
      const thread = this.findKnownThread(resolvedThreadId);
      computerId = thread?.workspaceComputerId || thread?.agentComputerId || undefined;
    }
    if (!computerId) return undefined;
    const computer = this.computers.find(computerId);
    if (computer) {
      return !isLocalComputer(computer.kind);
    }
    if (this.localRunFiles.computerId && computerId === this.localRunFiles.computerId) {
      return false;
    }
    return undefined;
  }
  peekLoadedThread(id: string): ThreadService | null {
    if (!id || this.disposed) return null;
    return this.threads.get(id) ?? null;
  }
  peekThread(id: string): Thread | undefined {
    if (!id || this.disposed) return undefined;
    return this.findKnownThread(id);
  }
  searchThreads(
    query: string,
    signal: AbortSignal,
    options?: { readonly includeRouter?: boolean; readonly limit?: number },
  ) {
    return this.port.searchThreads(query, signal, options);
  }
  private knownServerVersion(id: string, fallback?: string): string | undefined {
    let best = fallback;
    best = newestThreadVersion(best, this.threadAtNewestVersion(id)?.version);
    best = newestThreadVersion(
      best,
      this.taskProgress.peekThreadMetadata(id)?.version,
    );
    best = newestThreadVersion(best, this.threads.get(id)?.store.thread.version);
    return best;
  }
  private findKnownThread(id: string): Thread | undefined {
    const loaded = this.threads.get(id)?.store.thread;
    if (loaded) return loaded;
    const held = this.threadAtNewestVersion(id);
    if (held) return held;
    return this.taskProgress.peekThreadMetadata(id) ?? undefined;
  }
  async observeThread(
    id: string,
    signal: AbortSignal,
    initialConversation?: import("@dokod/sdk").ConversationSnapshot | null,
    options?: {
      readonly viewMode?: ConversationViewMode;
      readonly conversationReader?: import("../ports/dokodPort").ConversationReadPort;
    },
  ) {
    const observation = AbortSignal.any([this.lifetime.signal, signal]);
    let openingConversation =
      initialConversation?.thread?.id === id && initialConversation.changeCursor
        ? initialConversation
        : null;
    if (openingConversation && options?.viewMode) {
      // Either Home or the matching prefetch supplied the opening page. Do not
      // let a late speculative read repopulate a snapshot we already opened.
      const key = prefetchKey(id, options.viewMode);
      this.inflightPrefetches.delete(key);
      this.prefetchedSnapshots.delete(key);
    }
    let seededThread =
      openingConversation?.thread ?? (options?.conversationReader ? undefined : this.peekPrefetchedThread(id));
    const known = this.findKnownThread(id);
    if (!known && !seededThread && options?.viewMode) {
      const viewMode = options.viewMode;
      const key = prefetchKey(id, viewMode);
      const inflight = options?.conversationReader ? undefined : this.inflightPrefetches.get(key);
      const reader = options?.conversationReader ?? this.port;
      const fetched = inflight
        ? await raceWithAbort(inflight, observation)
        : await reader.snapshot(id, undefined, observation, {
            viewMode,
            maxBodyBytes: 2048,
            pageSize:
              viewMode === "dialogue"
                ? INITIAL_DIALOGUE_PAGE_SIZE
                : INITIAL_OUTLINE_PAGE_SIZE,
          });
      observation.throwIfAborted();
      if (fetched?.thread?.id === id && fetched.changeCursor) {
        if (this.prefetchedSnapshots.get(key)?.snapshot === fetched) {
          this.prefetchedSnapshots.delete(key);
        }
        openingConversation = fetched;
        seededThread = fetched.thread;
      }
    }
    const snapshot = known ?? seededThread ?? (await this.port.thread(id, observation));
    observation.throwIfAborted();
    if (!this.store.threadsById[snapshot.id]) {
      this.acceptThread(snapshot, { suppressCounts: true });
    }
    const thread = this.threadFor(snapshot);
    if (options?.conversationReader) {
      thread.configureConversationReader(options.conversationReader);
    }
    this.observedThreads.set(thread, (this.observedThreads.get(thread) ?? 0) + 1);
    this.refreshComputerMetadata(snapshot.agentComputerId);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      observation.removeEventListener("abort", release);
      const count = this.observedThreads.get(thread);
      if (!count) return;
      if (count > 1) this.observedThreads.set(thread, count - 1);
      else this.observedThreads.delete(thread);
      if (!this.observedThreads.has(thread)) {
        this.pauseThreadWithLru(thread, true);
      }
    };
    observation.addEventListener("abort", release, { once: true });
    thread.noteRecoveryTargetVersion(
      this.knownServerVersion(id, seededThread?.version),
    );
    const opened = known
      ? thread.open(undefined, openingConversation)
      : thread.open(snapshot, openingConversation);
    return { thread, opened, release };
  }
  /** Registers live tiles again and rereads them: those of one Thread, or all of them. */
  private recoverLiveTiles(threadId?: string): void {
    for (const [id, subscribers] of this.liveTileSubscribers) {
      if (threadId && id !== threadId) continue;
      for (const subscriber of subscribers) subscriber.recover();
    }
  }
  subscribeThreadLive(
    threadId: string,
    callbacks: {
      onSnapshot(snapshot: ConversationSnapshot): void;
      onChanges(changes: readonly ConversationChange[]): void;
      onError(error: unknown): void;
    },
    signal: AbortSignal,
    options?: { readonly pageSize?: number; readonly maxBodyBytes?: number; readonly viewMode?: ConversationViewMode },
  ): () => void {
    if (this.disposed || signal.aborted) return () => {};
    const controller = new AbortController();
    const combinedSignal = AbortSignal.any([this.lifetime.signal, signal, controller.signal]);
    const pageSize = options?.pageSize ?? 4;
    const maxBodyBytes = options?.maxBodyBytes ?? 256;
    const clientId = this.realtime.clientId;
    const leaseId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? `livewall-${crypto.randomUUID()}`
        : `livewall-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

    let closed = false;
    let leaseHeld = false;
    let leaseTimer: ReturnType<typeof setTimeout> | null = null;
    let snapshotInFlight = false;
    let snapshotAgain = false;

    const scheduleRenew = (expiresAtIso?: string) => {
      if (closed || combinedSignal.aborted) return;
      if (leaseTimer !== null) clearTimeout(leaseTimer);
      const expiresAt = expiresAtIso ? Date.parse(expiresAtIso) : NaN;
      const delayMs = expiresAtIso ? liveDemandRenewDelayMs(liveDemandTtlMs(expiresAtIso, Date.now())) : 40_000;
      leaseTimer = setTimeout(() => {
        leaseTimer = null;
        const missedDelivery = options?.viewMode === "dialogue" && !(expiresAt > Date.now());
        void retainLease().then((retained) => {
          if (retained && missedDelivery) void fetchSnapshot();
        });
      }, delayMs);
    };

    const retainLease = async (): Promise<boolean> => {
      if (closed || combinedSignal.aborted) return false;
      try {
        const result = await this.port.demand(threadId, clientId, leaseId, combinedSignal);
        this.store.signedOut = false;
        if (closed || combinedSignal.aborted) return false;
        leaseHeld = true;
        scheduleRenew(result.expiresAt);
        return true;
      } catch (error) {
        if (isSignInRefusal(error)) this.store.signedOut = true;
        else scheduleRenew();
        return false;
      }
    };

    const fetchSnapshot = async (): Promise<void> => {
      if (closed || combinedSignal.aborted) return;
      if (snapshotInFlight) {
        snapshotAgain = true;
        return;
      }
      snapshotInFlight = true;
      try {
        do {
          snapshotAgain = false;
          const snapshot = await this.port.snapshot(
            threadId,
            undefined,
            combinedSignal,
            {
              pageSize,
              maxBodyBytes,
              viewMode: options?.viewMode,
            },
          );
          if (closed || combinedSignal.aborted) return;
          callbacks.onSnapshot(snapshot);
        } while (snapshotAgain && !closed && !combinedSignal.aborted);
      } catch (error) {
        if (!closed && !combinedSignal.aborted) {
          callbacks.onError(error);
        }
      } finally {
        snapshotInFlight = false;
      }
    };

    const refresh = () => {
      // Dialogue readers need a snapshot after registration to cover the initial delivery gap.
      const registering = retainLease();
      if (options?.viewMode === "dialogue") void registering.then(fetchSnapshot);
      else void fetchSnapshot();
    };
    const subscriber = {
      receive: (changes: readonly ConversationChange[]) => {
        if (!closed && !combinedSignal.aborted) callbacks.onChanges(changes);
      },
      recover: refresh,
      dispose: () => {
        unsubscribe();
      },
    };

    let bucket = this.liveTileSubscribers.get(threadId);
    if (!bucket) {
      bucket = new Set();
      this.liveTileSubscribers.set(threadId, bucket);
    }
    bucket.add(subscriber);

    const unsubscribe = () => {
      if (closed) return;
      closed = true;
      signal.removeEventListener("abort", unsubscribe);
      if (leaseTimer !== null) {
        clearTimeout(leaseTimer);
        leaseTimer = null;
      }
      controller.abort();
      const set = this.liveTileSubscribers.get(threadId);
      if (set) {
        set.delete(subscriber);
        if (set.size === 0) this.liveTileSubscribers.delete(threadId);
      }
      if (leaseHeld)
        void this.port.releaseDemand(threadId, clientId, leaseId, AbortSignal.timeout(3000)).catch(() => {});
    };

    signal.addEventListener("abort", unsubscribe, { once: true });

    refresh();

    return unsubscribe;
  }
  private latestThreadSelection(target: AgentRef): {
    modelSourceId: string;
    model: string;
    reasoningEffort: string;
  } | null {
    let latest: Thread | null = null;
    for (const thread of Object.values(this.store.threadsById)) {
      if (!isWorkThreadVisible(thread, false)) continue;
      if (thread.agentComputerId !== target.computerId || thread.agentKey !== target.agentKey)
        continue;
      if (!thread.modelSourceId || !thread.model) continue;
      if (!latest || thread.createdAt > latest.createdAt) latest = thread;
    }
    return latest
      ? {
          modelSourceId: latest.modelSourceId,
          model: latest.model,
          reasoningEffort: latest.reasoningEffort ?? "",
        }
      : null;
  }
  private threadFor(snapshot: Thread): ThreadService {
    let thread = this.threads.get(snapshot.id);
    if (!thread) {
      thread = new ThreadService(
        this.port,
        snapshot,
        this.realtime.clientId,
        (value) =>
          this.acceptThreadEntity(
            value,
            !this.store.threadsById[value.id] ? { suppressCounts: true } : undefined,
          ),
        (thread, response) => {
          this.noteRemotePreferences(response.id, response.version, response);
          this.acceptThreadReply(
            thread,
            !this.store.threadsById[thread.id] ? { suppressCounts: true } : undefined,
          );
        },
        () => this.realtime.isReady,
        this.account.id,
        (id, viewMode) => this.consumePrefetchedSnapshot(id, viewMode),
        this.sharedAttachmentCache,
        this.sharedDeliveredRunOutputs,
        (name, subscription) => this.onRealtimeHint(name, subscription),
        {
          onStart: (threadId, runId) =>
            this.beginOptimisticStop(threadId, { runId, syncThreadService: false }),
          onRollback: (threadId, token) =>
            this.rollbackOptimisticStop(threadId, token, { syncThreadService: false }),
          onSettled: (threadId, settledRunState) =>
            this.settleOptimisticStopFromThread(threadId, settledRunState),
        },
        snapshot.origin === "router" ? this.routerLocalRunFiles : this.localRunFiles,
        (signedOut) => { this.store.signedOut = signedOut; },
        () => { this.realtime.reconnect(); },
        this.attachmentDeliveries,
        this.draftRegistry,
      );
      this.threads.set(snapshot.id, thread);
      if (this.bindWebsiteThread) this.websiteBindings.set(thread, this.bindWebsiteThread(thread));
    } else {
      this.removePreservedThread(thread);
      this.pausedThreadRunStateRevisions.delete(thread);
    }
    return thread;
  }
  private acceptThreadReply(
    thread: Thread,
    options?: { readonly suppressCounts?: boolean },
  ): void {
    const known = this.store.threadsById[thread.id];
    this.acceptThread(thread, options);
    if (known && (known.agentComputerId !== thread.agentComputerId || known.agentKey !== thread.agentKey))
      this.refreshComputerMetadata(thread.agentComputerId);
  }
  private acceptGitSummary(change: WorkspaceGitSummaryChange): void {
    if (this.disposed) return;
    const targetDir = canonicalGitSummaryDir(change.dir);
    this.gitSummaryOverrides.set(gitSummaryKey(change.computerId, targetDir), {
      summary: change.summary,
      revision: ++this.gitSummaryRevision,
    });
    const storeChanged = this.patchThreads((current) =>
      applyGitSummaryChange(current, change.computerId, targetDir, change.summary),
    );
    if (storeChanged) {
      this.persistDirectoryCache();
    }
  }
  private acceptThreadEntity(
    thread: Thread,
    options?: { readonly suppressCounts?: boolean },
  ): void {
    this.noteRemotePreferences(thread.id, thread.version, thread);
    const known = this.threadAtNewestVersion(thread.id);
    if (!known) {
      this.acceptThreadReply(thread, options);
      return;
    }
    const versionCmp = compareThreadVersion(thread.version, known.version);
    if (versionCmp === -1) {
      const next = mergeLowerVersionThread(known, thread, false);
      if (next !== known) this.acceptThreadReply(next, options);
      return;
    }
    const pullRequests =
      known.pullRequests !== undefined
        ? preserveMergedPullRequests(known.pullRequests, thread.pullRequests)
        : thread.pullRequests;
    const current = known.progress;
    let progress = thread.progress;
    if (!progress || (versionCmp !== 1 && current && Date.parse(current.lastActivityAt) >= Date.parse(progress.lastActivityAt))) {
      progress = mergeThreadProgress(current, progress);
    } else {
      progress = mergeThreadProgress(progress, current);
    }
    this.acceptThreadReply(withMergedThreadFields({
      ...thread,
      currentRunState: versionCmp === 1 && thread.currentRunState !== undefined ? thread.currentRunState : known.currentRunState,
      pinned: versionCmp === 1 && !this.savingPins.has(thread.id) ? thread.pinned : known.pinned,
      progress,
    }, {
      gitSummary: known.workspaceComputerId === thread.workspaceComputerId
        ? preferNewerGitSummary(thread.gitSummary, known.gitSummary, true)
        : thread.gitSummary,
      pullRequests,
    }), options);
  }
  /** Merges a Thread read from a list, whichever page returned it, with the copy already held. */
  private mergeListedThread(raw: Thread, gitRevAtStart: number): Thread {
    const incoming = applyGitSummaryOverride(this.gitSummaryOverrides, raw, gitRevAtStart);
    this.noteRemotePreferences(incoming.id, incoming.version, incoming);
    const current = this.threadAtNewestVersion(incoming.id);
    if (!current) return this.reconcileOptimisticStop(incoming);
    const versionCmp = compareThreadVersion(incoming.version, current.version);
    if (versionCmp === -1) {
      return this.reconcileOptimisticStop(mergeLowerVersionThread(current, incoming, true));
    }
    let base = withLatestRunModel(incoming, current.latestRunModel);
    const keepPinned = this.savingPins.has(incoming.id);
    const keepStatus = versionCmp !== 1 && this.confirmedThreads.has(incoming.id);
    const keepMarking =
      this.taskProgress.keepsWaitMark(incoming, current) ||
      (this.taskProgress.isMarking(incoming.id) &&
        current.progress?.runId &&
        current.progress.runId === incoming.progress?.runId);
    if (keepPinned || keepStatus || keepMarking) {
      base = {
        ...base,
        ...(keepPinned ? { pinned: current.pinned } : {}),
        ...(keepStatus ? { status: current.status } : {}),
        ...(keepMarking ? { progress: current.progress } : {}),
      };
    }
    return this.reconcileOptimisticStop(
      withMergedThreadFields(base, {
        version: versionCmp === 1 ? undefined : newestThreadVersion(base.version, current.version),
        pullRequests: preserveMergedPullRequests(base.pullRequests, current.pullRequests),
        gitSummary: preferNewerGitSummary(base.gitSummary, current.gitSummary),
        preview: mergeThreadPreview(base, current.preview),
      }),
    );
  }
  private acceptListedThread(raw: Thread): Thread | undefined {
    if (!raw.id || !isWorkThreadVisible(raw, true)) return undefined;
    const stored = this.store.threadsById[raw.id];
    const merged = this.mergeListedThread(raw, this.gitSummaryRevision);
    const kept = this.keepStoredNotingVersion(merged);
    if (kept !== stored) {
      this.store.threadsById[raw.id] = kept;
      this.noteServerVersion(raw.id, stored);
    }
    this.threads.get(raw.id)?.noteThreadPullRequests(merged.pullRequests);
    // Reading further back must not announce a Task that ended before.
    if (merged.progress?.section === "working") this.taskCompletionSoundTracker.observeThread(merged);
    return merged;
  }
  private applyDirectorySnapshot(
    snapshot: ThreadDirectorySnapshot,
    options: {
      readonly gitRevAtStart: number;
      readonly requestSeq: number;
      readonly readSequence: number;
      readonly clearExisting?: boolean;
    },
  ): void {
    const previousById = { ...this.store.threadsById };
    const nextById: Record<string, Thread> = {};
    const keptCurrentRunStateIds = new Set<string>();
    const firstPage: Thread[] = [];

    for (const raw of snapshot.threads) {
      if (!raw.id || !isWorkThreadVisible(raw, true)) continue;
      if ((this.forgottenAtRefreshSeq.get(raw.id) ?? 0) > options.requestSeq) continue;
      const current = this.threadAtNewestVersion(raw.id);
      if (current && compareThreadVersion(raw.version, current.version) === -1) keptCurrentRunStateIds.add(raw.id);
      const merged = this.mergeListedThread(raw, options.gitRevAtStart);
      nextById[merged.id] = this.keepStoredNotingVersion(merged);
      firstPage.push(merged);
    }
    // The Task lists remove, below, the other Threads that no page lists and nothing uses.
    if (!options.clearExisting) {
      for (const [id, existing] of Object.entries(previousById)) nextById[id] ??= existing;
    }

    this.store.threadsFromNetwork = true;
    for (const thread of firstPage) {
      if (
        thread.currentRunState === undefined ||
        !this.threads.has(thread.id) ||
        keptCurrentRunStateIds.has(thread.id)
      ) {
        continue;
      }
      const previous = previousById[thread.id];
      const prevMeta = this.threadRunStateRevisions.get(thread.id);
      const runStateChanged = previous?.currentRunState !== thread.currentRunState;
      const progressRunChanged =
        Boolean(thread.progress?.runId) &&
        thread.progress?.runId !== previous?.progress?.runId;
      const revision =
        runStateChanged || progressRunChanged
          ? ++this.runStateRevision
          : (prevMeta?.revision ?? 0);
      this.threadRunStateRevisions.set(
        thread.id,
        thread.progress
          ? {
              revision,
              hasProgress: true,
              runId: thread.progress.runId,
              lastActivityAt: thread.progress.lastActivityAt,
            }
          : {
              revision,
              hasProgress: false,
            },
      );
    }

    const ids = Object.keys(nextById);
    const changedIds = ids.filter((id) => nextById[id] !== previousById[id]);
    if (changedIds.length > 0 || ids.length !== Object.keys(previousById).length) {
      this.store.threadsById = nextById;
      for (const id of changedIds) this.noteServerVersion(id, previousById[id]);
    }
    this.store.directoryFromNetwork = true;
    for (const thread of firstPage) {
      this.threads.get(thread.id)?.noteThreadPullRequests(thread.pullRequests);
    }
    this.taskCompletionSoundTracker.observeBatch(firstPage, { fromCache: false });
    this.taskProgress.applyDirectorySnapshot(firstPage, {
      readSequence: options.readSequence,
      cursors: {
        active: snapshot.olderActiveCursor,
        completed: snapshot.olderCompletedCursor,
        pinned: snapshot.olderPinnedCursor,
      },
      counts: snapshot.counts,
      fromCache: false,
      newerThreadIds: options.clearExisting ? undefined : this.acceptedDuringRefresh,
    });
    this.persistDirectoryCache();
    this.sweepEvictedColdThreads();
  }
  /** Reads one shown Thread again after its linked pull requests changed; a read already running reads once more after it. */
  private refreshTaskPullRequests(threadId: string): void {
    if (this.disposed) return;
    if (!this.taskProgress.peekThreadMetadata(threadId)) return;
    if (this.pullRequestReads.has(threadId)) {
      this.pullRequestRereads.add(threadId);
      return;
    }
    this.pullRequestReads.add(threadId);
    void (async () => {
      try {
        do {
          this.pullRequestRereads.delete(threadId);
          const fresh = await this.port.thread(threadId, this.lifetime.signal);
          if (this.disposed) return;
          const currentPRs =
            this.store.threadsById[threadId]?.pullRequests ??
            this.threads.get(threadId)?.store.thread.pullRequests;
          const nextPRs = preserveMergedPullRequests(fresh.pullRequests, currentPRs);
          const storeChanged = this.patchThreads(
            (current) => withPullRequests(current, preserveMergedPullRequests(nextPRs, current.pullRequests)),
            threadId,
          );
          if (storeChanged) this.persistDirectoryCache();
          this.threads.get(threadId)?.noteThreadPullRequests(nextPRs);
        } while (!this.disposed && this.pullRequestRereads.has(threadId));
      } catch {
        // A failed read keeps the shown links; the next hint or reconnect reads again.
      } finally {
        this.pullRequestReads.delete(threadId);
        this.pullRequestRereads.delete(threadId);
      }
    })();
  }
  private threadAtNewestVersion(id: string): Thread | undefined {
    const stored = this.store.threadsById[id];
    return stored && this.atNewestVersion(stored);
  }
  private atNewestVersion(stored: Thread): Thread {
    return withMergedVersion(stored, this.serverVersions.get(stored));
  }
  private keepStoredNotingVersion(next: Thread): Thread {
    const stored = this.store.threadsById[next.id];
    if (!stored || !sameThreadContent(stored, next)) return next;
    if (!next.version || next.version === this.atNewestVersion(stored).version) return stored;
    if (!this.serverVersions.has(stored)) return next;
    this.serverVersions.set(stored, next.version);
    return stored;
  }
  private noteServerVersion(id: string, previous: Thread | undefined): void {
    if (this.optimisticStops.has(id)) return;
    const stored = this.store.threadsById[id];
    if (stored?.version && stored.version !== (previous && this.atNewestVersion(previous).version)) {
      this.serverVersions.set(stored, stored.version);
    }
  }
  private acceptThread(
    thread: Thread,
    options?: { readonly fromCache?: boolean; readonly suppressCounts?: boolean },
  ): void {
    if (thread.status === "deleted") {
      this.forgetThread(thread.id);
      return;
    }
    if (!isWorkThreadVisible(thread, true)) return;
    if (this.threadsRefreshInflight) this.acceptedDuringRefresh.add(thread.id);
    const stored = this.store.threadsById[thread.id];
    const existing = this.threadAtNewestVersion(thread.id);
    if (existing && compareThreadVersion(thread.version, existing.version) === -1) {
      if (options?.fromCache !== true) {
        this.store.threadsFromNetwork = true;
      }
      const merged = mergeLowerVersionThread(existing, thread, true);
      if (merged !== existing) {
        this.store.threadsById[merged.id] = merged;
        this.threads.get(merged.id)?.noteThreadPullRequests(merged.pullRequests);
        this.taskProgress.projectThread(merged, existing, options);
      }
      return;
    }
    const reconciledThread = this.reconcileOptimisticStop(
      existing && this.taskProgress.keepsWaitMark(thread, existing) ? { ...thread, progress: existing.progress } : thread,
    );
    const withModel = withLatestRunModel(reconciledThread, existing?.latestRunModel);
    const next = withMergedThreadFields(withModel, {
      version: newestThreadVersion(withModel.version, existing?.version),
      preview: existing ? mergeThreadPreview(withModel, existing.preview) : withModel.preview,
      pullRequests: preserveMergedPullRequests(withModel.pullRequests, existing?.pullRequests),
    });
    if (options?.fromCache !== true) {
      this.store.threadsFromNetwork = true;
    }
    const changed = this.keepStoredNotingVersion(next) !== stored;
    if (changed) {
      this.store.threadsById[next.id] = next;
      this.noteServerVersion(next.id, stored);
    }
    this.threads.get(next.id)?.noteThreadPullRequests(next.pullRequests);
    this.taskCompletionSoundTracker.observeThread(next, options);
    if (changed) this.taskProgress.projectThread(next, existing, options);
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearDeferredDirectory();
    this.prefetchedSnapshots.clear();
    this.inflightPrefetches.clear();
    if (this.foregroundTimer !== null) clearTimeout(this.foregroundTimer);
    this.releaseForeground?.();
    this.releaseForeground = null;
    this.releaseOnline?.();
    this.releaseOnline = null;
    this.releaseDeliveryGap?.();
    this.releaseDeliveryGap = null;
    this.releaseSummaries?.();
    this.releaseSummaries = null;
    this.releaseConversationDeltas?.();
    this.releaseConversationDeltas = null;
    this.releaseReconnectReread?.();
    this.releaseReconnectReread = null;
    this.releaseGitSummaries?.();
    this.releaseGitSummaries = null;
    this.releaseTaskPullRequests?.();
    this.releaseTaskPullRequests = null;
    this.releaseUsageLimits?.();
    this.releaseUsageLimits = null;
    this.gitSummaryOverrides.clear();
    this.threadRunStateRevisions.clear();
    this.computerInvalidated.clear();
    this.lifetime.abort();
    this.driveLookup?.abort();
    this.clearReconnectNotice();
    this.realtime.dispose();
    this.taskCompletionSoundTracker.dispose();
    this.taskProgress.dispose();
    this.view.dispose();
    this.prefetchResourcePreloader.dispose();
    this.prefetchRunOutputs.dispose();
    this.previewAttachments.dispose();
    this.sharedAttachmentCache.dispose();
    this.sharedDeliveredRunOutputs.clear();
    for (const subscribers of [...this.liveTileSubscribers.values()]) {
      for (const sub of [...subscribers]) sub.dispose();
    }
    this.liveTileSubscribers.clear();
    this.observedThreads.clear();
    this.retainedThreads.clear();
    this.preservedRouterThreads.clear();
    this.preservedTaskThreads.clear();
    for (const agent of this.agents.values()) agent.dispose();
    this.agents.clear();
    const retiringThreads = [...this.threads.values()];
    for (const thread of retiringThreads) thread.dispose();
    this.localRunFiles.dispose();
    this.routerLocalRunFiles.dispose();
    this.verifiedMacAttachmentPaths.clear();
    this.verifyingMacAttachmentPaths.clear();
    this.retirement = Promise.allSettled(retiringThreads.map(thread => thread.settled())).then(() => undefined);
    for (const release of this.websiteBindings.values()) release();
    this.websiteBindings.clear();
    this.threads.clear();
    this.pendingSetupSubmission.current = null;
    this.draftRegistry.dispose();
    this.lastAgentKeys.clear();
    this.lifecycleGenerations.clear();
    this.lifecycleQueue.clear();
    this.confirmedThreads.clear();
    this.optimisticStops.clear();
  }
  async settled(): Promise<void> {
    await this.retirement;
  }
}
interface CachedThreadDirectory {
  readonly threads: Thread[];
  readonly counts: TaskProgressState["counts"];
}

function mergeLowerVersionThread(kept: Thread, incoming: Thread, includePreview: boolean): Thread {
  const pullRequests =
    kept.pullRequests !== undefined
      ? preserveMergedPullRequests(kept.pullRequests, incoming.pullRequests)
      : incoming.pullRequests;
  const progress = mergeThreadProgress(kept.progress, incoming.progress);
  const base = progress !== kept.progress ? { ...kept, progress } : kept;
  return withMergedThreadFields(withLatestRunModel(base, incoming.latestRunModel), {
    pullRequests,
    gitSummary: preferNewerGitSummary(kept.gitSummary, incoming.gitSummary, true),
    preview: includePreview ? mergeThreadPreview(kept, incoming.preview) : undefined,
  });
}

const MAX_PREFETCHED_SNAPSHOTS = 12;
const PREFETCH_SNAPSHOT_TTL_MS = 45_000;
// Strictly below the 75s tsh-websocket device route lease (3 * 25s heartbeat)
// so a lapsed route is never treated as gap-free when returning to foreground.
const STALE_REALTIME_CONNECTION_MS = 60_000;
/** A dropped connection usually comes back within seconds; only a longer one is worth telling the user about. */
const RECONNECT_NOTICE_DELAY_MS = 5_000;
const FOREGROUND_RECOVERY_INTERVAL_MS = 5_000;
/**
 * Focusing a page that stayed visible on a healthy connection only has to catch a push
 * lost without a trace, so it rereads as rarely as a running Run without progress does.
 */
const FOCUS_CALIBRATION_INTERVAL_MS = 30_000;
/** The browser reports a return's `focus` right after its `visibilitychange`; a later one is its own. */
const SAME_RETURN_MS = 100;
/** Longer than an endpoint read and a handshake, or the SDK's staggered reread, usually take. */
const RECONNECT_RECOVERY_WAIT_MS = 2_000;

function prefetchKey(id: string, viewMode: ConversationViewMode): string {
  return `${viewMode}:${id}`;
}

function showPinnedSaved(pinned: boolean): void {
  toast.success(t(pinned ? "agent.tasks.actions.pinnedToast" : "agent.tasks.actions.unpinnedToast"));
}

function isThreadSettledFromOptimisticStop(thread: Thread, expectedRunId: string): boolean {
  if (thread.status === "closed" || thread.status === "deleted") return true;
  const progress = thread.progress;
  // A Thread whose latest Run already ended can still be "working" on non-Run
  // work (e.g. an online background subagent whose stop report is still in
  // flight). Do not clear the optimistic stop until progress leaves "working"
  // or a different Run starts.
  if (progress?.state === "working") {
    const incomingRunId = progress.runId || thread.activity?.activeRun?.runId || "";
    return Boolean(incomingRunId && expectedRunId && incomingRunId !== expectedRunId);
  }
  if (isEndedRunState(thread.currentRunState)) return true;
  if (
    progress &&
    (progress.state === "finished" ||
      progress.state === "waiting" ||
      progress.section === "done" ||
      progress.section === "needs_me")
  ) {
    return true;
  }
  const incomingRunId = progress?.runId || thread.activity?.activeRun?.runId || "";
  return Boolean(incomingRunId && expectedRunId && incomingRunId !== expectedRunId);
}
