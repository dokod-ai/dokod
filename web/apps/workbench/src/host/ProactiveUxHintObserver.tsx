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
import { subscribe } from "valtio";
import { useService } from "@dokod/infra/di";
import { playUiSound } from "@dokod/ui-system/sound";
import { preloadableLazy } from "../shared/preloadableLazy";
import { subscribeStoreFields } from "../shared/valtioFieldSubscribe";
import { imConnectionStore } from "../shared/imConnectionState";
import {
  PROACTIVE_UX_HINT_TOPICS,
  TASKS_RAIL_IM_HINT_DELAY_MS,
  claimProactiveUxHint,
  exhaustProactiveUxHintSession,
  hasLongRunningTask,
  resolveFloatingProactiveUxHint,
  shouldShowImDeliveryHint,
  useProactiveUxHintSession,
  type FloatingProactiveUxHintTopic,
} from "../shared/uxDiscoveryGuidance";
import {
  IAgentWorkbench,
  type Thread,
  threadWorkStartMs,
} from "../modules/agent/contract";
import { IAgentManagement } from "../modules/agent-management/contract";
import { IComputerDirectory } from "../modules/computer-directory/contract";
import { IComputers } from "../modules/computers/contract";
import { resolveHomeTaskStatus } from "../modules/assistant/domain/homeTaskStatus";
import {
  parsePositiveTimestampMs,
  resolveMatchingPreviewRunStartMs,
  resolveProgressRunStartMs,
} from "../modules/assistant/domain/taskRunTiming";
import {
  FIRST_CLOUD_AGENT_LOCAL_WORKSPACE_HINT_DELAY_MS,
  advanceFirstCloudAgentHintState,
  countInstalledAgentsOnComputers,
  hasFloatingHintBlocker,
  initialFirstCloudAgentHintState,
  recordsTouchHintBlocker,
  type FirstCloudAgentHintTrackerState,
  type InitialManagementBaseline,
} from "./firstCloudAgentLocalWorkspaceHintState";

const hintCard = preloadableLazy(
  () =>
    import("./ProactiveUxHintCard").then(({ ProactiveUxHintCard }) => ({
      default: ProactiveUxHintCard,
    })),
);

export type ImDeliveryThreadLike = Partial<Thread> & { readonly id: string };

export interface EarlyImTaskSnapshot {
  readonly threads: readonly ImDeliveryThreadLike[];
  readonly showRouterThreads: boolean;
  readonly workingCount?: number;
  readonly fromNetwork: boolean;
}

export interface ImDeliveryTaskSignal {
  readonly runningTaskCount: number;
  readonly singleRunningStartedAtMs: number | undefined;
  readonly completedWithDeliverable: boolean;
}

export interface PendingImDeliveryCompletion {
  readonly threadId: string;
  readonly runId: string;
  readonly signature: string;
  readonly preRunKnownPullRequestKeys: ReadonlySet<string>;
  readonly runStartMs: number | undefined;
}

export interface ObservedActiveRunMeta {
  readonly runId: string;
  readonly startMs: number | undefined;
  readonly authoritative: boolean;
  readonly active: boolean;
}

export interface ImDeliveryCompletionTracker {
  readonly observerMountedAtMs: number;
  baselineCaptured: boolean;
  readonly baselineSeenThreadIds: Set<string>;
  readonly baselineFinishedRunKeys: Set<string>;
  readonly seenActiveThreadIds: Set<string>;
  readonly activeRunMetaByThread: Map<string, ObservedActiveRunMeta>;
  readonly knownPullRequestKeysByThread: Map<string, Set<string>>;
  readonly pendingCompletionsByThread: Map<string, PendingImDeliveryCompletion>;
}

export function createImDeliveryCompletionTracker(
  observerMountedAtMs = Date.now(),
): ImDeliveryCompletionTracker {
  return {
    observerMountedAtMs,
    baselineCaptured: false,
    baselineSeenThreadIds: new Set<string>(),
    baselineFinishedRunKeys: new Set<string>(),
    seenActiveThreadIds: new Set<string>(),
    activeRunMetaByThread: new Map<string, ObservedActiveRunMeta>(),
    knownPullRequestKeysByThread: new Map<string, Set<string>>(),
    pendingCompletionsByThread: new Map<string, PendingImDeliveryCompletion>(),
  };
}

function resolveCompletedRunId(thread: Thread): string {
  return (
    thread.progress?.runId?.trim() ||
    thread.preview?.currentRun?.runId?.trim() ||
    thread.activity?.latestRun?.runId?.trim() ||
    ""
  );
}

function resolveActiveRunId(thread: Thread): string {
  return (
    thread.progress?.runId?.trim() ||
    thread.activity?.activeRun?.runId?.trim() ||
    thread.preview?.currentRun?.runId?.trim() ||
    ""
  );
}

function resolveExplicitRunStartMs(
  thread: Thread,
  runId: string,
  options: { readonly active: boolean },
): number | undefined {
  const progressRunStartMs = resolveProgressRunStartMs(thread, runId);
  if (progressRunStartMs !== undefined) return progressRunStartMs;
  const { activeRun, latestRun } = thread.activity ?? {};
  const activeRunMs =
    !runId || !activeRun?.runId || activeRun.runId === runId
      ? parsePositiveTimestampMs(activeRun?.createdAt)
      : undefined;
  const latestRunMs = (requireMatchingRunId: boolean) => {
    const matches = requireMatchingRunId
      ? Boolean(runId) && latestRun?.runId === runId
      : !runId || !latestRun?.runId || latestRun.runId === runId;
    return matches ? parsePositiveTimestampMs(latestRun?.createdAt) : undefined;
  };
  const previewRunMs = resolveMatchingPreviewRunStartMs(thread, runId);
  return options.active
    ? (activeRunMs ?? previewRunMs ?? latestRunMs(true))
    : (latestRunMs(false) ?? activeRunMs ?? previewRunMs);
}

function pullRequestDeliverableKey(
  pr: NonNullable<Thread["pullRequests"]>[number],
): string {
  const url = pr.url?.trim();
  if (url) return url;
  if (pr.repository && typeof pr.number === "number") {
    return `${pr.repository}#${pr.number}`;
  }
  return "";
}

function ensureKnownPullRequestSet(
  tracker: ImDeliveryCompletionTracker,
  threadId: string,
): Set<string> {
  let known = tracker.knownPullRequestKeysByThread.get(threadId);
  if (!known) {
    known = new Set<string>();
    tracker.knownPullRequestKeysByThread.set(threadId, known);
  }
  return known;
}

function recordKnownPullRequests(
  tracker: ImDeliveryCompletionTracker,
  thread: Thread,
): void {
  const known = ensureKnownPullRequestSet(tracker, thread.id);
  const prs = thread.pullRequests;
  if (!prs?.length) return;
  for (const pr of prs) {
    const key = pullRequestDeliverableKey(pr);
    if (key) known.add(key);
  }
}

/**
 * Records PRs already attached to a thread when it first enters observation or
 * transitions into a new active Run. Any PR whose `linkedAt` is provably at or
 * after `currentRunStartMs` is left unrecorded so a PR created mid-run still
 * counts as a new deliverable when that Run completes.
 */
function recordPreExistingPullRequests(
  tracker: ImDeliveryCompletionTracker,
  thread: Thread,
  currentRunStartMs: number | undefined,
): void {
  const known = ensureKnownPullRequestSet(tracker, thread.id);
  const prs = thread.pullRequests;
  if (!prs?.length) return;
  for (const pr of prs) {
    const key = pullRequestDeliverableKey(pr);
    if (!key) continue;
    const linkedAtMs = parsePositiveTimestampMs(pr.linkedAt);
    if (
      currentRunStartMs !== undefined &&
      linkedAtMs !== undefined &&
      linkedAtMs >= currentRunStartMs
    ) {
      continue;
    }
    known.add(key);
  }
}

/**
 * Once an authoritative Run start time (`activeRun.createdAt`,
 * `latestRun.createdAt`, or `preview.currentRun.input.createdAt`) arrives for
 * the current Run, remove any PR from `knownPullRequestKeysByThread` whose
 * `linkedAt` proves it was created during this Run rather than historically.
 */
function reconcileRunPullRequests(
  tracker: ImDeliveryCompletionTracker,
  thread: Thread,
  authoritativeRunStartMs: number,
): void {
  const known = tracker.knownPullRequestKeysByThread.get(thread.id);
  const prs = thread.pullRequests;
  if (!known || !prs?.length) return;
  for (const pr of prs) {
    const key = pullRequestDeliverableKey(pr);
    if (!key || !known.has(key)) continue;
    const linkedAtMs = parsePositiveTimestampMs(pr.linkedAt);
    if (linkedAtMs !== undefined && linkedAtMs >= authoritativeRunStartMs) {
      known.delete(key);
    }
  }
}

function markObservedRunInactive(
  tracker: ImDeliveryCompletionTracker,
  threadId: string,
): void {
  const prev = tracker.activeRunMetaByThread.get(threadId);
  if (prev?.active) {
    tracker.activeRunMetaByThread.set(threadId, { ...prev, active: false });
  }
}

function hasThreadDeliverables(
  thread: Thread,
  options?: {
    readonly knownPullRequestKeys?: ReadonlySet<string>;
    readonly runStartMs?: number;
  },
): boolean {
  const completedRunId = resolveCompletedRunId(thread);
  const hasRunScopedFile =
    completedRunId !== "" &&
    (thread.preview?.files ?? []).some(
      (file) => file.runId?.trim() === completedRunId,
    );
  if (hasRunScopedFile) return true;

  const hasRunScopedWebPreview =
    completedRunId !== "" &&
    (thread.preview?.webPreviews ?? []).some(
      (preview) => preview.runId?.trim() === completedRunId,
    );
  if (hasRunScopedWebPreview) return true;

  const prs = thread.pullRequests ?? [];
  if (prs.length === 0) return false;
  const runStartMs =
    options?.runStartMs ??
    resolveExplicitRunStartMs(thread, completedRunId, { active: false });
  return prs.some((pr) => {
    const key = pullRequestDeliverableKey(pr);
    if (!key) return false;
    if (options?.knownPullRequestKeys?.has(key)) return false;
    const linkedAtMs = parsePositiveTimestampMs(pr.linkedAt);
    if (
      linkedAtMs !== undefined &&
      runStartMs !== undefined &&
      linkedAtMs < runStartMs
    ) {
      return false;
    }
    return true;
  });
}

function hasPositiveExecutionEvidence(thread: Thread): boolean {
  const latestStatus = thread.activity?.latestRun?.status;
  if (
    latestStatus &&
    ["completed", "succeeded", "done", "finished"].includes(latestStatus)
  ) {
    return true;
  }
  if (thread.progress?.runId) return true;
  if (thread.preview?.currentRun?.runId) return true;
  if (thread.preview?.currentRun?.reply) return true;
  return false;
}

function isFreshSinceObserverMount(
  thread: Thread,
  observerMountedAtMs: number,
): boolean {
  const createdAtMs = parsePositiveTimestampMs(thread.createdAt);
  const explicitRunMs =
    parsePositiveTimestampMs(thread.preview?.currentRun?.reply?.updatedAt) ??
    parsePositiveTimestampMs(thread.activity?.latestRun?.createdAt);
  if (createdAtMs !== undefined) {
    if (createdAtMs >= observerMountedAtMs) return true;
    return explicitRunMs !== undefined && explicitRunMs >= observerMountedAtMs;
  }
  const anyRunMs =
    explicitRunMs ?? parsePositiveTimestampMs(thread.progress?.lastActivityAt);
  return anyRunMs !== undefined && anyRunMs >= observerMountedAtMs;
}

/**
 * True only when a non-router task landed in `needs_me / finished` with clear
 * successful execution evidence and at least one deliverable belonging to the
 * completed Run — excluding failed, stopped, waiting, closed, and "Mark as
 * handled" (`section === "done"`) threads.
 */
export function isSuccessfulDeliverableCompletion(
  thread: ImDeliveryThreadLike,
  options?: {
    readonly knownPullRequestKeys?: ReadonlySet<string>;
    readonly runStartMs?: number;
  },
): boolean {
  if (thread.origin === "router") return false;
  if (thread.status === "closed") return false;
  const typed = thread as Thread;
  if (resolveHomeTaskStatus(typed) !== "done") return false;
  if (
    typed.progress?.section !== "needs_me" ||
    typed.progress?.state !== "finished"
  ) {
    return false;
  }
  return (
    hasPositiveExecutionEvidence(typed) && hasThreadDeliverables(typed, options)
  );
}

function finishedRunSignature(thread: Thread): string {
  const runAnchor =
    resolveCompletedRunId(thread) || thread.progress?.lastActivityAt || "";
  return `${thread.id}:${runAnchor}`;
}

type PendingCompletionValidity =
  | "valid"
  | "missing_deliverables"
  | "invalidated";

function evaluatePendingCompletionValidity(
  pending: PendingImDeliveryCompletion,
  thread: Thread | undefined,
): PendingCompletionValidity {
  if (!thread || thread.origin === "router" || thread.status === "closed") {
    return "invalidated";
  }
  if (resolveHomeTaskStatus(thread) !== "done") return "invalidated";
  if (
    thread.progress?.section !== "needs_me" ||
    thread.progress?.state !== "finished"
  ) {
    return "invalidated";
  }
  if (
    resolveCompletedRunId(thread) !== pending.runId ||
    finishedRunSignature(thread) !== pending.signature
  ) {
    return "invalidated";
  }
  if (!hasPositiveExecutionEvidence(thread)) {
    return "invalidated";
  }
  if (
    !hasThreadDeliverables(thread, {
      knownPullRequestKeys: pending.preRunKnownPullRequestKeys,
      runStartMs: pending.runStartMs,
    })
  ) {
    return "missing_deliverables";
  }
  return "valid";
}

/**
 * Pure cross-page signal extractor for the unified `imDelivery` recommendation.
 *
 * - Excludes `waiting` / `needs_me` / `failed` / `stopped` / `router` threads
 *   from running count.
 * - Triggers `completedWithDeliverable` only for newly completed successful
 *   deliverables (`needs_me / finished`), never historical snapshots, failed
 *   runs, or "Mark as handled" (`section === "done"`) transitions.
 */
export function computeImDeliveryTaskSignal(input: {
  readonly threads: readonly ImDeliveryThreadLike[];
  readonly showRouterThreads: boolean;
  readonly workingCount?: number;
  readonly fromNetwork?: boolean;
  readonly completionTracker?: ImDeliveryCompletionTracker;
}): ImDeliveryTaskSignal {
  // Never derive running-task counts, 45s timers, or completion baselines from
  // unauthoritative cold cache or pre-network snapshots (including when a
  // single-thread realtime push arrived before the full directory snapshot).
  // Wait until `directoryFromNetwork === true`.
  if (input.fromNetwork === false) {
    return {
      runningTaskCount: 0,
      singleRunningStartedAtMs: undefined,
      completedWithDeliverable: false,
    };
  }

  const threads = input.threads.filter((thread) => thread.origin !== "router") as Thread[];
  const running: Thread[] = [];
  const tracker = input.completionTracker;
  let completedWithDeliverable = false;

  if (tracker) {
    const threadById = new Map(threads.map((thread) => [thread.id, thread]));
    for (const [threadId, pending] of [...tracker.pendingCompletionsByThread.entries()]) {
      const current = threadById.get(threadId);
      const validity = evaluatePendingCompletionValidity(pending, current);
      if (validity === "invalidated") {
        tracker.pendingCompletionsByThread.delete(threadId);
        tracker.baselineFinishedRunKeys.add(pending.signature);
      } else if (validity === "missing_deliverables") {
        // Sole PR unlinked while the same Run stays in `needs_me / finished`:
        // drop pending state without retiring the Run permanently so delayed
        // valid files/web previews belonging to this Run can still trigger.
        tracker.pendingCompletionsByThread.delete(threadId);
      }
    }
  }

  for (const thread of threads) {
    const status = resolveHomeTaskStatus(thread);
    if (status === "running" || status === "waiting" || status === "stopping") {
      if (status === "running") {
        running.push(thread);
      }
      if (tracker) {
        tracker.seenActiveThreadIds.add(thread.id);
        const currentRunId = resolveActiveRunId(thread);
        const explicitRunStartMs = resolveExplicitRunStartMs(thread, currentRunId, { active: true });
        const prevRun = tracker.activeRunMetaByThread.get(thread.id);
        const isFirstObservation = !tracker.knownPullRequestKeysByThread.has(
          thread.id,
        );
        const isNewRun =
          prevRun !== undefined &&
          (prevRun.active
            ? Boolean(currentRunId) &&
              Boolean(prevRun.runId) &&
              prevRun.runId !== currentRunId
            : !currentRunId || !prevRun.runId || prevRun.runId !== currentRunId);
        const isSameRun = prevRun !== undefined && !isNewRun;

        let mergedRunId = currentRunId;
        let mergedStartMs: number | undefined;
        let mergedAuthoritative: boolean;

        if (isSameRun && prevRun) {
          mergedRunId = currentRunId || prevRun.runId;
          if (explicitRunStartMs !== undefined) {
            mergedStartMs =
              prevRun.authoritative && prevRun.startMs !== undefined
                ? Math.min(prevRun.startMs, explicitRunStartMs)
                : explicitRunStartMs;
            mergedAuthoritative = true;
          } else if (prevRun.startMs !== undefined) {
            // Preserve the first trusted start time for the same Run so a
            // newer progress.lastActivityAt after waiting/resume does not push
            // runStartMs past mid-run PRs.
            mergedStartMs = prevRun.startMs;
            mergedAuthoritative = prevRun.authoritative;
          } else {
            mergedStartMs = undefined;
            mergedAuthoritative = false;
          }
        } else {
          mergedStartMs = explicitRunStartMs;
          mergedAuthoritative = explicitRunStartMs !== undefined;
        }

        if (isFirstObservation || isNewRun || !tracker.baselineCaptured) {
          recordPreExistingPullRequests(tracker, thread, mergedStartMs);
        }
        if (mergedAuthoritative && mergedStartMs !== undefined) {
          reconcileRunPullRequests(tracker, thread, mergedStartMs);
        }

        tracker.activeRunMetaByThread.set(thread.id, {
          runId: mergedRunId,
          startMs: mergedStartMs,
          authoritative: mergedAuthoritative,
          active: true,
        });
      }
      continue;
    }

    if (!tracker) {
      if (isSuccessfulDeliverableCompletion(thread)) {
        completedWithDeliverable = true;
      }
      continue;
    }

    markObservedRunInactive(tracker, thread.id);

    if (thread.progress?.section === "done" || thread.status === "closed") {
      // Closed and handled Threads never count as fresh completion.
      tracker.baselineSeenThreadIds.add(thread.id);
      tracker.baselineFinishedRunKeys.add(finishedRunSignature(thread));
      recordKnownPullRequests(tracker, thread);
      continue;
    }

    if (!tracker.baselineCaptured) {
      tracker.baselineSeenThreadIds.add(thread.id);
      if (thread.progress?.state === "finished" || status === "done") {
        tracker.baselineFinishedRunKeys.add(finishedRunSignature(thread));
      }
      recordKnownPullRequests(tracker, thread);
      continue;
    }

    const sig = finishedRunSignature(thread);
    if (tracker.pendingCompletionsByThread.get(thread.id)?.signature === sig) {
      continue;
    }

    const isHistorical = tracker.baselineFinishedRunKeys.has(sig);
    const isLiveTransition =
      tracker.seenActiveThreadIds.has(thread.id) ||
      (!tracker.baselineSeenThreadIds.has(thread.id) &&
        isFreshSinceObserverMount(thread, tracker.observerMountedAtMs));

    if (!isLiveTransition) {
      tracker.baselineSeenThreadIds.add(thread.id);
      if (thread.progress?.state === "finished" || status === "done") {
        tracker.baselineFinishedRunKeys.add(sig);
      }
      recordKnownPullRequests(tracker, thread);
      continue;
    }

    const completedRunId = resolveCompletedRunId(thread);
    const observedRun = tracker.activeRunMetaByThread.get(thread.id);
    const matchingObservedRun =
      observedRun &&
      (!completedRunId || !observedRun.runId || observedRun.runId === completedRunId)
        ? observedRun
        : undefined;
    const explicitCompletedStartMs = resolveExplicitRunStartMs(thread, completedRunId, { active: false });
    const authoritativeRunStartMs =
      explicitCompletedStartMs !== undefined
        ? matchingObservedRun?.authoritative &&
          matchingObservedRun.startMs !== undefined
          ? Math.min(matchingObservedRun.startMs, explicitCompletedStartMs)
          : explicitCompletedStartMs
        : matchingObservedRun?.authoritative
          ? matchingObservedRun.startMs
          : undefined;
    const runStartMs =
      authoritativeRunStartMs ?? matchingObservedRun?.startMs;
    if (!isHistorical && authoritativeRunStartMs !== undefined) {
      reconcileRunPullRequests(tracker, thread, authoritativeRunStartMs);
    }
    if (observedRun) {
      tracker.activeRunMetaByThread.set(thread.id, {
        runId: completedRunId || observedRun.runId,
        startMs: runStartMs,
        authoritative: authoritativeRunStartMs !== undefined,
        active: false,
      });
    }
    const preRunKnownPullRequestKeys = new Set(
      tracker.knownPullRequestKeysByThread.get(thread.id) ?? [],
    );
    if (
      !isHistorical &&
      isSuccessfulDeliverableCompletion(thread, {
        knownPullRequestKeys: preRunKnownPullRequestKeys,
        runStartMs,
      })
    ) {
      tracker.pendingCompletionsByThread.set(thread.id, {
        threadId: thread.id,
        runId: completedRunId,
        signature: sig,
        preRunKnownPullRequestKeys,
        runStartMs,
      });
    }
    recordKnownPullRequests(tracker, thread);
  }

  if (tracker) {
    if (!tracker.baselineCaptured) {
      for (const { id } of threads) tracker.baselineSeenThreadIds.add(id);
      tracker.baselineCaptured = true;
    }
    completedWithDeliverable = tracker.pendingCompletionsByThread.size > 0;
  }

  const countFromProgress =
    !input.showRouterThreads && typeof input.workingCount === "number"
      ? input.workingCount
      : 0;
  const runningTaskCount = Math.max(running.length, countFromProgress);
  const singleRunningStartedAtMs =
    runningTaskCount === 1 && running.length === 1
      ? threadWorkStartMs(running[0]!)
      : undefined;

  return {
    runningTaskCount,
    singleRunningStartedAtMs,
    completedWithDeliverable,
  };
}

class RecoverableSilentCardBoundary extends Component<
  { resetKey: string; onRetry(): void; children: ReactNode },
  { hasError: boolean }
> {
  override state = { hasError: false };
  private cleanupOnline: (() => void) | null = null;

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  override componentDidCatch() {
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
    this.props.onRetry();
    this.setState({ hasError: false });
  }

  override render(): ReactNode {
    return this.state.hasError ? null : this.props.children;
  }
}

function ProactiveUxHintFloatingPresenter({
  accountId,
  localWorkspaceReady,
  localWorkspacePending,
  imDeliveryReady,
  externalModalOpen,
  onConnectLocal,
  onPreloadConnectLocal,
  onOpenChannels,
  onDismissLocalWorkspace,
  onDismissImDelivery,
}: {
  readonly accountId: string;
  readonly localWorkspaceReady: boolean;
  readonly localWorkspacePending: boolean;
  readonly imDeliveryReady: boolean;
  readonly externalModalOpen: boolean;
  readonly onConnectLocal: () => void;
  readonly onPreloadConnectLocal?: () => void;
  readonly onOpenChannels: () => void;
  readonly onDismissLocalWorkspace: () => void;
  readonly onDismissImDelivery: () => void;
}) {
  const workbench = useService(IAgentWorkbench);
  const session = useProactiveUxHintSession(accountId);

  const surface = useSyncExternalStore(
    useCallback(
      (notify) => subscribeStoreFields(workbench.store, ["surface"], notify),
      [workbench.store],
    ),
    () => workbench.store.surface,
    () => workbench.store.surface,
  );

  // Unified channels-surface gate: keep all cross-page floating hints quiet on /channels.
  const surfaceBlocked = surface === "channels";
  const resolvedTopic = surfaceBlocked
    ? null
    : resolveFloatingProactiveUxHint({
        candidates: {
          firstCloudAgentLocalWorkspace: localWorkspaceReady,
          imDelivery: imDeliveryReady,
        },
        pending: {
          firstCloudAgentLocalWorkspace: localWorkspacePending,
        },
        session,
      });

  const [domBlocked, setDomBlocked] = useState(false);
  const preloadedLocalDialogRef = useRef(false);

  const wantsPresentation = resolvedTopic !== null;

  useEffect(() => {
    if (!wantsPresentation) return;
    void hintCard.preload().catch(() => undefined);
  }, [wantsPresentation]);

  // Observe covering panels and modal dialogs only while a floating card is ready to show,
  // filtering out streaming chat text mutations.
  useEffect(() => {
    if (!wantsPresentation || typeof document === "undefined") {
      setDomBlocked(false);
      return;
    }
    const syncBlockedState = () => {
      setDomBlocked(hasFloatingHintBlocker());
    };
    syncBlockedState();
    let rafId = 0;
    const observer = new MutationObserver((records) => {
      if (!recordsTouchHintBlocker(records)) return;
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        syncBlockedState();
      });
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-state", "aria-modal", "role", "data-slot", "data-overlay", "data-companion-visible"],
    });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [wantsPresentation]);

  const blockedByDom = domBlocked || (wantsPresentation && hasFloatingHintBlocker());
  const canPresent =
    resolvedTopic !== null &&
    !blockedByDom &&
    !externalModalOpen;

  const candidateTopic: FloatingProactiveUxHintTopic | null = canPresent
    ? resolvedTopic
    : null;
  const claimed =
    candidateTopic !== null &&
    !session.exhausted &&
    session.claimedTopic === candidateTopic;

  const handleClaimTopic = useCallback(
    (topic: FloatingProactiveUxHintTopic) => {
      if (
        !canPresent ||
        topic !== resolvedTopic ||
        hasFloatingHintBlocker()
      ) {
        return;
      }
      if (session.claimedTopic === topic && !session.exhausted) return;
      claimProactiveUxHint(topic, accountId);
    },
    [accountId, canPresent, resolvedTopic, session.claimedTopic, session.exhausted],
  );

  const activeTopic: FloatingProactiveUxHintTopic | null = claimed
    ? candidateTopic
    : null;

  useEffect(() => {
    if (
      activeTopic !== PROACTIVE_UX_HINT_TOPICS.firstCloudAgentLocalWorkspace ||
      preloadedLocalDialogRef.current
    ) {
      return;
    }
    preloadedLocalDialogRef.current = true;
    onPreloadConnectLocal?.();
  }, [activeTopic, onPreloadConnectLocal]);

  const handleDismiss = useCallback(() => {
    playUiSound("tick");
    if (activeTopic === PROACTIVE_UX_HINT_TOPICS.firstCloudAgentLocalWorkspace) {
      onDismissLocalWorkspace();
    } else if (activeTopic === PROACTIVE_UX_HINT_TOPICS.imDelivery) {
      onDismissImDelivery();
    }
    exhaustProactiveUxHintSession(accountId);
  }, [accountId, activeTopic, onDismissImDelivery, onDismissLocalWorkspace]);

  const handleConnectLocal = useCallback(() => {
    playUiSound("tick");
    onDismissLocalWorkspace();
    exhaustProactiveUxHintSession(accountId);
    onConnectLocal();
  }, [accountId, onConnectLocal, onDismissLocalWorkspace]);

  const handleOpenChannels = useCallback(() => {
    playUiSound("tick");
    onDismissImDelivery();
    exhaustProactiveUxHintSession(accountId);
    onOpenChannels();
  }, [accountId, onDismissImDelivery, onOpenChannels]);

  const handleCardRetry = useCallback(() => {
    void hintCard.preload().catch(() => undefined);
  }, []);

  const [hasCardMounted, setHasCardMounted] = useState(
    () => candidateTopic !== null,
  );
  useEffect(() => {
    if (candidateTopic !== null && !hasCardMounted) {
      setHasCardMounted(true);
    }
  }, [candidateTopic, hasCardMounted]);

  if (candidateTopic === null && !hasCardMounted) {
    return null;
  }

  return (
    <RecoverableSilentCardBoundary
      resetKey={candidateTopic ?? ""}
      onRetry={handleCardRetry}
    >
      <Suspense fallback={null}>
        <hintCard.Component
          candidateTopic={candidateTopic}
          claimed={claimed}
          surfaceKey={surface}
          onClaimTopic={handleClaimTopic}
          onConnectLocal={handleConnectLocal}
          onOpenChannels={handleOpenChannels}
          onDismiss={handleDismiss}
        />
      </Suspense>
    </RecoverableSilentCardBoundary>
  );
}

export function ProactiveUxHintObserver({
  accountId,
  localWorkspaceDismissed,
  dismissLocalWorkspace,
  imDeliveryDismissed,
  dismissImDelivery,
  initialBaseline = "unknown",
  initialMountedAtMs,
  consumeEarlyTaskSnapshots,
  externalModalOpen,
  delayMs = FIRST_CLOUD_AGENT_LOCAL_WORKSPACE_HINT_DELAY_MS,
  onConnectLocal,
  onPreloadConnectLocal,
  onOpenChannels,
}: {
  readonly accountId: string;
  readonly localWorkspaceDismissed: boolean;
  readonly dismissLocalWorkspace: () => void;
  readonly imDeliveryDismissed: boolean;
  readonly dismissImDelivery: () => void;
  readonly initialBaseline?: InitialManagementBaseline;
  readonly initialMountedAtMs?: number;
  readonly consumeEarlyTaskSnapshots?: () => readonly EarlyImTaskSnapshot[];
  readonly externalModalOpen: boolean;
  readonly delayMs?: number;
  readonly onConnectLocal: () => void;
  readonly onPreloadConnectLocal?: () => void;
  readonly onOpenChannels: () => void;
}) {
  const management = useService(IAgentManagement);
  const directory = useService(IComputerDirectory);
  const computersService = useService(IComputers);
  const workbench = useService(IAgentWorkbench);
  const session = useProactiveUxHintSession(accountId);

  // ── Candidate 1: First Cloud Agent -> Local Workspace Hint ────────────────
  const trackerRef = useRef<FirstCloudAgentHintTrackerState>({
    ...initialFirstCloudAgentHintState(),
    initialManagementBaseline: initialBaseline,
  });
  const [tracker, setTracker] = useState<FirstCloudAgentHintTrackerState>(
    () => trackerRef.current,
  );
  const [hasInstalledCloudAgent, setHasInstalledCloudAgent] = useState(false);

  useEffect(() => {
    if (localWorkspaceDismissed || trackerRef.current.phase === "suppressed") return;

    const evaluate = () => {
      const mgmtStore = management.store;
      const { computers } = directory.store.directory;
      const managementReady = mgmtStore.directory.phase === "ready";
      const directorySynced = directory.store.directory.synced;

      const base =
        trackerRef.current.initialManagementBaseline === "unknown" &&
        initialBaseline !== "unknown"
          ? { ...trackerRef.current, initialManagementBaseline: initialBaseline }
          : trackerRef.current;
      const next = advanceFirstCloudAgentHintState(base, {
        managementReady,
        directorySynced,
        computers,
        agentsByComputer: mgmtStore.agentsByComputer,
        // The conversation's setup already asked whether to use the cloud or a Mac.
        dismissed: localWorkspaceDismissed || computersService.store.chatSetup?.place === "cloud",
      });

      if (next !== trackerRef.current) {
        trackerRef.current = next;
        setTracker(next);
      }

      if (next.shouldPersistDismiss) {
        dismissLocalWorkspace();
      }

      const nextHasCloudAgent =
        next.phase === "triggered" &&
        managementReady &&
        directorySynced &&
        countInstalledAgentsOnComputers(computers, mgmtStore.agentsByComputer) >= 1;
      setHasInstalledCloudAgent((prev) =>
        prev === nextHasCloudAgent ? prev : nextHasCloudAgent,
      );

      if (next.phase === "suppressed") {
        unsubMgmt();
        unsubWs();
      }
    };

    const unsubMgmt = subscribe(management.store, evaluate);
    const unsubWs = subscribe(directory.store.directory, evaluate);
    evaluate();
    return () => {
      unsubMgmt();
      unsubWs();
    };
  }, [computersService, dismissLocalWorkspace, initialBaseline, localWorkspaceDismissed, management, directory]);

  const localTriggered =
    !localWorkspaceDismissed &&
    tracker.phase === "triggered" &&
    hasInstalledCloudAgent;

  const [localDelayElapsed, setLocalDelayElapsed] = useState(delayMs <= 0);
  useEffect(() => {
    if (!localTriggered) {
      setLocalDelayElapsed(delayMs <= 0);
      return;
    }
    void hintCard.preload().catch(() => undefined);
    if (delayMs <= 0) {
      setLocalDelayElapsed(true);
      return;
    }
    const timer = window.setTimeout(() => {
      setLocalDelayElapsed(true);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [delayMs, localTriggered]);

  const localWorkspaceReady = localTriggered && localDelayElapsed;
  const localWorkspacePending = localTriggered && !localDelayElapsed;

  // ── Candidate 2: Unified IM Delivery Hint ─────────────────────────────────
  const [imState, setImState] = useState(() => ({
    authoritative:
      imConnectionStore.accountId === accountId && imConnectionStore.authoritative,
    hasBoundIm:
      imConnectionStore.accountId === accountId && imConnectionStore.hasBoundIm,
  }));

  useEffect(() => {
    if (imDeliveryDismissed || session.exhausted) return;
    const syncIm = () => {
      const sameAccount = imConnectionStore.accountId === accountId;
      const nextAuthoritative = sameAccount && imConnectionStore.authoritative;
      const nextBound = sameAccount && imConnectionStore.hasBoundIm;
      setImState((prev) =>
        prev.authoritative === nextAuthoritative && prev.hasBoundIm === nextBound
          ? prev
          : { authoritative: nextAuthoritative, hasBoundIm: nextBound },
      );
    };
    const unsub = subscribe(imConnectionStore, syncIm);
    syncIm();
    return unsub;
  }, [accountId, imDeliveryDismissed, session.exhausted]);

  const imConfirmedBound = imState.authoritative && imState.hasBoundIm;
  const imHintSuppressed =
    imDeliveryDismissed || imConfirmedBound || session.exhausted;

  const completionTrackerRef = useRef<ImDeliveryCompletionTracker>(
    createImDeliveryCompletionTracker(initialMountedAtMs),
  );
  const earlySnapshotsReplayedRef = useRef(false);
  const [taskSignal, setTaskSignal] = useState<ImDeliveryTaskSignal>({
    runningTaskCount: 0,
    singleRunningStartedAtMs: undefined,
    completedWithDeliverable: false,
  });

  useEffect(() => {
    if (imHintSuppressed) {
      if (!earlySnapshotsReplayedRef.current && consumeEarlyTaskSnapshots) {
        earlySnapshotsReplayedRef.current = true;
        consumeEarlyTaskSnapshots();
      }
      return;
    }
    if (!earlySnapshotsReplayedRef.current && consumeEarlyTaskSnapshots) {
      earlySnapshotsReplayedRef.current = true;
      const earlySnapshots = consumeEarlyTaskSnapshots();
      for (const snap of earlySnapshots) {
        computeImDeliveryTaskSignal({
          ...snap,
          completionTracker: completionTrackerRef.current,
        });
      }
    }
    let disposed = false;
    let scheduled = false;
    const syncTasks = () => {
      if (disposed) return;
      const progress = workbench.taskProgress.store;
      const next = computeImDeliveryTaskSignal({
        threads: Object.values(workbench.store.threadsById) as readonly Thread[],
        showRouterThreads: workbench.view.store.showRouterThreads,
        workingCount: progress.counts.working,
        fromNetwork: workbench.store.directoryFromNetwork === true,
        completionTracker: completionTrackerRef.current,
      });
      setTaskSignal((prev) =>
        prev.runningTaskCount === next.runningTaskCount &&
        prev.singleRunningStartedAtMs === next.singleRunningStartedAtMs &&
        prev.completedWithDeliverable === next.completedWithDeliverable
          ? prev
          : next,
      );
    };
    const scheduleSyncTasks = () => {
      if (disposed || scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        if (!disposed) syncTasks();
      });
    };
    const unsubProgress = subscribe(workbench.taskProgress.store, scheduleSyncTasks);
    const unsubThreads = subscribeStoreFields(
      workbench.store,
      ["threadsById", "directoryFromNetwork"],
      scheduleSyncTasks,
    );
    const unsubView = subscribe(workbench.view.store, scheduleSyncTasks);
    syncTasks();
    return () => {
      disposed = true;
      unsubProgress();
      unsubThreads();
      unsubView();
    };
  }, [consumeEarlyTaskSnapshots, imHintSuppressed, workbench]);

  const [longRunning, setLongRunning] = useState(() =>
    hasLongRunningTask(taskSignal.singleRunningStartedAtMs, Date.now()),
  );

  useEffect(() => {
    if (
      imHintSuppressed ||
      taskSignal.runningTaskCount !== 1 ||
      taskSignal.singleRunningStartedAtMs === undefined
    ) {
      setLongRunning(false);
      return;
    }
    const now = Date.now();
    if (hasLongRunningTask(taskSignal.singleRunningStartedAtMs, now)) {
      setLongRunning(true);
      return;
    }
    setLongRunning(false);
    const remainingMs = Math.max(
      1,
      taskSignal.singleRunningStartedAtMs + TASKS_RAIL_IM_HINT_DELAY_MS + 1 - now,
    );
    const timer = window.setTimeout(() => {
      setLongRunning(true);
    }, remainingMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [
    imHintSuppressed,
    taskSignal.runningTaskCount,
    taskSignal.singleRunningStartedAtMs,
  ]);

  const imDeliveryReady = shouldShowImDeliveryHint({
    runningTaskCount: taskSignal.runningTaskCount,
    longRunning,
    completedWithDeliverable: taskSignal.completedWithDeliverable,
    // Require server-authoritative IM state so stale cached "0" never flashes on cold start.
    imKnown: imState.authoritative,
    hasBoundIm: imState.hasBoundIm,
    dismissed: imDeliveryDismissed,
  });

  if (!localWorkspaceReady && !imDeliveryReady) {
    return null;
  }

  return (
    <ProactiveUxHintFloatingPresenter
      accountId={accountId}
      localWorkspaceReady={localWorkspaceReady}
      localWorkspacePending={localWorkspacePending}
      imDeliveryReady={imDeliveryReady}
      externalModalOpen={externalModalOpen}
      onConnectLocal={onConnectLocal}
      onPreloadConnectLocal={onPreloadConnectLocal}
      onOpenChannels={onOpenChannels}
      onDismissLocalWorkspace={dismissLocalWorkspace}
      onDismissImDelivery={dismissImDelivery}
    />
  );
}
