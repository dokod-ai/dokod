import {
  Component,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { snapshot, subscribe } from "valtio";
import { useService } from "@dokod/infra/di";
import { IAgentWorkbench } from "../modules/agent/contract";
import {
  IAgentManagement,
  isInstalled,
  type ManagedAgentState,
} from "../modules/agent-management/contract";
import { IComputerDirectory, isLocalComputer } from "../modules/computer-directory/contract";
import { imConnectionStore } from "../shared/imConnectionState";
import { preloadableLazy } from "../shared/preloadableLazy";
import { subscribeStoreFields } from "../shared/valtioFieldSubscribe";
import {
  UX_HINT_DISMISS_KEYS,
  useDismissedUxHint,
  useProactiveUxHintSession,
} from "../shared/uxDiscoveryGuidance";
import { onFirstScreenReady } from "./bootLoader";
import type { InitialManagementBaseline } from "./firstCloudAgentLocalWorkspaceHintState";
import type { EarlyImTaskSnapshot, ImDeliveryThreadLike } from "./ProactiveUxHintObserver";

interface EarlyTaskCaptureBuffer {
  baseline: EarlyImTaskSnapshot | null;
  readonly activeByThread: Map<string, ImDeliveryThreadLike>;
  latest: EarlyImTaskSnapshot | null;
}

function isEarlyActiveTask(thread: ImDeliveryThreadLike): boolean {
  if (thread.origin === "router" || thread.status === "closed") return false;
  if (thread.progress?.section === "working") return true;
  if (
    thread.progress?.state === "waiting" ||
    thread.progress?.state === "running"
  ) {
    return true;
  }
  if (
    thread.currentRunState === "running" ||
    thread.currentRunState === "cancel_requested"
  ) {
    return true;
  }
  return Boolean(thread.activity?.activeRun);
}

function earlyTaskRunId(thread: ImDeliveryThreadLike): string {
  return (
    thread.progress?.runId?.trim() ||
    thread.activity?.activeRun?.runId?.trim() ||
    thread.preview?.currentRun?.runId?.trim() ||
    ""
  );
}

function hasExplicitActiveStart(thread: ImDeliveryThreadLike): boolean {
  return Boolean(
    thread.activity?.activeRun?.createdAt ||
      thread.preview?.currentRun?.input?.createdAt,
  );
}

function recordActiveTasks(
  activeByThread: Map<string, ImDeliveryThreadLike>,
  threads: readonly ImDeliveryThreadLike[],
): void {
  for (const thread of threads) {
    if (!isEarlyActiveTask(thread)) continue;
    const prev = activeByThread.get(thread.id);
    if (!prev) {
      activeByThread.set(thread.id, thread);
      continue;
    }
    const prevRunId = earlyTaskRunId(prev);
    const nextRunId = earlyTaskRunId(thread);
    // Replace when entering a newer run or when richer start-time metadata arrives for the same run.
    if (
      (nextRunId && prevRunId && nextRunId !== prevRunId) ||
      (!hasExplicitActiveStart(prev) && hasExplicitActiveStart(thread))
    ) {
      activeByThread.set(thread.id, thread);
    }
  }
}

function buildReplaySnapshots(
  buffer: EarlyTaskCaptureBuffer,
): readonly EarlyImTaskSnapshot[] {
  const snapshots: EarlyImTaskSnapshot[] = [];
  if (buffer.baseline) {
    snapshots.push(buffer.baseline);
  }
  if (buffer.activeByThread.size > 0) {
    const activeThreads = [...buffer.activeByThread.values()];
    snapshots.push({
      threads: activeThreads,
      showRouterThreads: buffer.latest?.showRouterThreads ?? buffer.baseline?.showRouterThreads ?? false,
      workingCount: activeThreads.length,
      fromNetwork: true,
    });
  }
  if (buffer.latest && buffer.latest !== buffer.baseline) {
    snapshots.push(buffer.latest);
  }
  return snapshots;
}

const hintObserver = preloadableLazy(
  () =>
    import("./ProactiveUxHintObserver").then(({ ProactiveUxHintObserver }) => ({
      default: ProactiveUxHintObserver,
    })),
);

function hasAnyInstalledAgent(
  store: {
    readonly agentsByComputer: Readonly<
      Record<string, Readonly<Record<string, Pick<ManagedAgentState, "management">>>>
    >;
  },
): boolean {
  return Object.values(store.agentsByComputer).some((entries) =>
    Object.values(entries).some((entry) => isInstalled(entry.management.state)),
  );
}

export class RecoverableSilentHintBoundary extends Component<
  { resetKey: string; onRetry?(): void; onError?: (error: unknown) => void; children: ReactNode },
  { hasError: boolean }
> {
  override state = { hasError: false };
  private cleanupOnline: (() => void) | null = null;

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  override componentDidCatch(error: unknown) {
    this.props.onError?.(error);
    if (this.cleanupOnline || typeof window === "undefined") return;
    const onOnline = () => this.triggerRetry();
    window.addEventListener("online", onOnline, { once: true });
    this.cleanupOnline = () => window.removeEventListener("online", onOnline);
  }

  override componentDidUpdate(prevProps: { resetKey: string }) {
    if (
      this.state.hasError &&
      this.props.resetKey &&
      prevProps.resetKey !== this.props.resetKey
    ) {
      this.triggerRetry();
    }
  }

  override componentWillUnmount() {
    this.cleanupOnline?.();
    this.cleanupOnline = null;
  }

  private triggerRetry() {
    this.cleanupOnline?.();
    this.cleanupOnline = null;
    this.props.onRetry?.();
    this.setState({ hasError: false });
  }

  override render(): ReactNode {
    return this.state.hasError ? null : this.props.children;
  }
}

function WorkbenchProactiveHintActive({
  accountId,
  localWorkspaceDismissed,
  dismissLocalWorkspace,
  imDeliveryDismissed,
  dismissImDelivery,
  confirmedBoundIm,
  externalModalOpen,
  delayMs,
  onConnectLocal,
  onPreloadConnectLocal,
  onOpenChannels,
}: {
  readonly accountId: string;
  readonly localWorkspaceDismissed: boolean;
  readonly dismissLocalWorkspace: () => void;
  readonly imDeliveryDismissed: boolean;
  readonly dismissImDelivery: () => void;
  readonly confirmedBoundIm: boolean;
  readonly externalModalOpen: boolean;
  readonly delayMs?: number;
  readonly onConnectLocal: () => void;
  readonly onPreloadConnectLocal?: () => void;
  readonly onOpenChannels: () => void;
}) {
  const management = useService(IAgentManagement);
  const workbench = useService(IAgentWorkbench);

  const baselineRef = useRef<InitialManagementBaseline>(
    management.store.directory.phase === "ready"
      ? hasAnyInstalledAgent(management.store)
        ? "nonzero"
        : "zero"
      : "unknown",
  );
  const sawInstallAfterZeroRef = useRef(false);
  const [initialBaseline, setInitialBaseline] =
    useState<InitialManagementBaseline>(() => baselineRef.current);
  const [installRetrySeq, setInstallRetrySeq] = useState(0);
  const [observerReady, setObserverReady] = useState(false);
  const hostMountedAtMsRef = useRef<number>(Date.now());
  const earlyTaskBufferRef = useRef<EarlyTaskCaptureBuffer>({
    baseline: null,
    activeByThread: new Map(),
    latest: null,
  });
  const [earlyCaptureStopped, setEarlyCaptureStopped] = useState(false);

  const clearEarlyTaskCapture = useCallback(() => {
    const buffer = earlyTaskBufferRef.current;
    buffer.baseline = null;
    buffer.activeByThread.clear();
    buffer.latest = null;
  }, []);

  // Capture O(tasks) baseline + active-transition state while waiting for the
  // first screen / lazy observer chunk so arbitrary numbers of updates never
  // overflow or drop a task's active -> completed transition.
  useEffect(() => {
    if (earlyCaptureStopped || imDeliveryDismissed || confirmedBoundIm) return;
    let disposed = false;
    let scheduled = false;
    const captureSnapshot = () => {
      if (disposed || workbench.store.directoryFromNetwork !== true) return;
      const progressSnap = snapshot(workbench.taskProgress.store);
      const threads = Object.values(snapshot(workbench.store.threadsById)) as readonly ImDeliveryThreadLike[];
      const entry: EarlyImTaskSnapshot = {
        threads,
        showRouterThreads: workbench.view.store.showRouterThreads,
        workingCount: progressSnap.counts.working,
        fromNetwork: true,
      };
      const buffer = earlyTaskBufferRef.current;
      buffer.baseline ??= entry;
      recordActiveTasks(buffer.activeByThread, threads);
      buffer.latest = entry;
    };
    const scheduleCapture = () => {
      if (disposed || scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        if (!disposed) captureSnapshot();
      });
    };
    const unsubProgress = subscribe(workbench.taskProgress.store, scheduleCapture);
    const unsubThreads = subscribeStoreFields(
      workbench.store,
      ["threadsById", "directoryFromNetwork"],
      scheduleCapture,
    );
    const unsubView = subscribe(workbench.view.store, scheduleCapture);
    captureSnapshot();
    return () => {
      disposed = true;
      unsubProgress();
      unsubThreads();
      unsubView();
    };
  }, [confirmedBoundIm, earlyCaptureStopped, imDeliveryDismissed, workbench]);

  const consumeEarlyTaskSnapshots = useCallback((): readonly EarlyImTaskSnapshot[] => {
    setEarlyCaptureStopped(true);
    const replayed = buildReplaySnapshots(earlyTaskBufferRef.current);
    clearEarlyTaskCapture();
    return replayed;
  }, [clearEarlyTaskCapture]);

  const handleObserverError = useCallback(() => {
    clearEarlyTaskCapture();
    setEarlyCaptureStopped(true);
  }, [clearEarlyTaskCapture]);

  // Defer dynamically importing the 1300-line ProactiveUxHintObserver until
  // after the first screen is ready so it never competes with initial boot.
  useEffect(() => {
    let cancelled = false;
    let settled = false;
    let fallbackTimer: number | undefined;
    const markReady = () => {
      if (cancelled || settled) return;
      settled = true;
      if (fallbackTimer !== undefined) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = undefined;
      }
      setObserverReady(true);
    };
    const releaseReady = onFirstScreenReady(markReady);
    if (!settled && typeof window !== "undefined") {
      fallbackTimer = window.setTimeout(markReady, 4500);
    }
    return () => {
      cancelled = true;
      releaseReady();
      if (fallbackTimer !== undefined) {
        window.clearTimeout(fallbackTimer);
      }
    };
  }, []);

  // Capture the first authoritative management baseline synchronously in the
  // shell so a fast 0 -> >= 1 cloud Agent install is never missed while the
  // lazy observer chunk loads.
  useEffect(() => {
    if (localWorkspaceDismissed) return;
    const syncBaseline = () => {
      if (management.store.directory.phase !== "ready") return;
      const installed = hasAnyInstalledAgent(management.store);
      if (baselineRef.current === "unknown") {
        baselineRef.current = installed ? "nonzero" : "zero";
        setInitialBaseline(baselineRef.current);
        if (baselineRef.current === "nonzero") {
          unsubManagement();
        }
      } else if (
        baselineRef.current === "zero" &&
        installed &&
        !sawInstallAfterZeroRef.current
      ) {
        sawInstallAfterZeroRef.current = true;
        setInstallRetrySeq((n) => n + 1);
        unsubManagement();
      }
    };
    const unsubManagement = subscribe(management.store, syncBaseline);
    syncBaseline();
    return () => {
      unsubManagement();
    };
  }, [localWorkspaceDismissed, management]);

  const handleObserverRetry = useCallback(() => {
    void hintObserver.preload().catch(() => undefined);
  }, []);

  if (!observerReady) {
    return null;
  }

  return (
    <RecoverableSilentHintBoundary
      resetKey={`${accountId}:${installRetrySeq}`}
      onRetry={handleObserverRetry}
      onError={handleObserverError}
    >
      <Suspense fallback={null}>
        <hintObserver.Component
          key={accountId}
          accountId={accountId}
          localWorkspaceDismissed={localWorkspaceDismissed}
          dismissLocalWorkspace={dismissLocalWorkspace}
          imDeliveryDismissed={imDeliveryDismissed}
          dismissImDelivery={dismissImDelivery}
          initialBaseline={initialBaseline}
          initialMountedAtMs={hostMountedAtMsRef.current}
          consumeEarlyTaskSnapshots={consumeEarlyTaskSnapshots}
          externalModalOpen={externalModalOpen}
          delayMs={delayMs}
          onConnectLocal={onConnectLocal}
          onPreloadConnectLocal={onPreloadConnectLocal}
          onOpenChannels={onOpenChannels}
        />
      </Suspense>
    </RecoverableSilentHintBoundary>
  );
}

/**
 * Unified Workbench bottom-right proactive hint host.
 * Coordinates cross-page event-triggered recommendations (`firstCloudAgentLocalWorkspace`
 * and `imDelivery`) behind a single bottom-right floating card slot and the global
 * 1-hint-per-session budget in `uxDiscoveryGuidance.ts`.
 */
export function WorkbenchProactiveHintHost({
  accountId,
  externalModalOpen = false,
  delayMs,
  onConnectLocal,
  onPreloadConnectLocal,
  onOpenChannels,
}: {
  readonly accountId: string;
  readonly externalModalOpen?: boolean;
  readonly delayMs?: number;
  readonly onConnectLocal: () => void;
  readonly onPreloadConnectLocal?: () => void;
  readonly onOpenChannels: () => void;
}) {
  const computers = useService(IComputerDirectory);
  const {
    dismissed: localWorkspaceDismissed,
    dismiss: dismissLocalWorkspace,
  } = useDismissedUxHint(
    UX_HINT_DISMISS_KEYS.firstCloudAgentLocalWorkspaceHint,
    accountId,
  );
  const {
    dismissed: imDeliveryDismissed,
    dismiss: dismissImDelivery,
  } = useDismissedUxHint(UX_HINT_DISMISS_KEYS.imDelivery, accountId);
  const session = useProactiveUxHintSession(accountId);
  const confirmedBoundIm = useSyncExternalStore(
    useCallback((notify) => subscribe(imConnectionStore, notify), []),
    () =>
      imConnectionStore.accountId === accountId &&
      imConnectionStore.authoritative &&
      imConnectionStore.hasBoundIm,
    () => false,
  );

  // Persist permanent local-workspace hint retirement whenever an authoritative
  // directory snapshot includes a local computer, even if this session's
  // proactive hint budget is already exhausted.
  useEffect(() => {
    if (localWorkspaceDismissed) return;
    const syncLocalWorkspace = () => {
      if (
        !computers.store.directory.synced ||
        !computers.store.directory.computers.some((computer) =>
          isLocalComputer(computer.kind),
        )
      ) {
        return;
      }
      dismissLocalWorkspace();
      unsubWorkspaces();
    };
    const unsubWorkspaces = subscribe(computers.store.directory, syncLocalWorkspace);
    syncLocalWorkspace();
    return () => {
      unsubWorkspaces();
    };
  }, [computers, dismissLocalWorkspace, localWorkspaceDismissed]);

  // Zero active hint observer subscriptions, DOM observers, or hint chunk
  // downloads once the session budget is exhausted or all floating hints are retired.
  if (
    session.exhausted ||
    (localWorkspaceDismissed && (imDeliveryDismissed || confirmedBoundIm))
  ) {
    return null;
  }

  return (
    <WorkbenchProactiveHintActive
      key={accountId}
      accountId={accountId}
      localWorkspaceDismissed={localWorkspaceDismissed}
      dismissLocalWorkspace={dismissLocalWorkspace}
      imDeliveryDismissed={imDeliveryDismissed}
      dismissImDelivery={dismissImDelivery}
      confirmedBoundIm={confirmedBoundIm}
      externalModalOpen={externalModalOpen}
      delayMs={delayMs}
      onConnectLocal={onConnectLocal}
      onPreloadConnectLocal={onPreloadConnectLocal}
      onOpenChannels={onOpenChannels}
    />
  );
}
