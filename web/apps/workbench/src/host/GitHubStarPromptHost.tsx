import { Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { snapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { IAgentWorkbench, type Thread } from "../modules/agent/contract";
import { preloadableLazy } from "../shared/preloadableLazy";
import { subscribeStoreFields } from "../shared/valtioFieldSubscribe";
import {
  GITHUB_STAR_PREVIEW_FALLBACK_URL,
  GITHUB_STAR_RECENT_COMPLETION_WINDOW_MS,
  dismissGitHubStarPrompt,
  ensureGitHubStarRecord,
  isGitHubStarEligible,
  isGitHubStarPreviewVisible,
  isStrictlySucceededTask,
  markGitHubStarred,
  readGitHubStarRecord,
  recordGitHubStarPromptShown,
  recordGitHubStarSucceededTasks,
  resolveGitHubStarRepoUrl,
  setGitHubStarPreviewVisible,
  snoozeGitHubStarPrompt,
  subscribeGitHubStarPreview,
  subscribeGitHubStarPrompt,
} from "../shared/githubStarPrompt";
import { hasFloatingHintBlocker } from "./firstCloudAgentLocalWorkspaceHintState";

const starPromptCard = preloadableLazy(() =>
  import("./GitHubStarPromptCard").then(({ GitHubStarPromptCard }) => ({
    default: GitHubStarPromptCard,
  })),
);

const NON_TASK_ORIGINS = new Set(["router", "guest", "memory_dream", "subtask"]);

function isTaskThread(thread: Thread): boolean {
  return !thread.origin || !NON_TASK_ORIGINS.has(thread.origin);
}

function isActiveTask(thread: Thread): boolean {
  if (!isTaskThread(thread) || thread.status === "closed") return false;
  if (thread.progress?.section === "working") return true;
  if (thread.progress?.state === "running" || thread.progress?.state === "waiting") return true;
  if (thread.currentRunState === "running" || thread.currentRunState === "cancel_requested") {
    return true;
  }
  return Boolean(thread.activity?.activeRun);
}

function finishedRunKey(thread: Thread): string {
  const anchor =
    thread.progress?.runId?.trim() ||
    thread.preview?.currentRun?.runId?.trim() ||
    thread.activity?.latestRun?.runId?.trim() ||
    thread.progress?.lastActivityAt ||
    "";
  return `${thread.id}:${anchor}`;
}

function GitHubStarPromptActive({
  accountId,
  repoUrl,
  externalModalOpen,
}: {
  readonly accountId: string;
  readonly repoUrl: string;
  readonly externalModalOpen: boolean;
}) {
  const workbench = useService(IAgentWorkbench);
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  openRef.current = open;
  const externalModalOpenRef = useRef(externalModalOpen);
  externalModalOpenRef.current = externalModalOpen;

  const baselineCapturedRef = useRef(false);
  const baselineFinishedKeysRef = useRef(new Set<string>());
  const activeTaskIdsRef = useRef(new Set<string>());
  const recentSucceededAtByThreadRef = useRef(new Map<string, number>());
  const shownForCurrentOpenRef = useRef(false);

  const evaluate = useCallback(() => {
    const now = Date.now();
    const record = ensureGitHubStarRecord(accountId, now);
    if (record.status !== "active") {
      if (openRef.current) setOpen(false);
      return;
    }

    if (workbench.store.directoryFromNetwork !== true) return;

    const threadsById = snapshot(workbench.store.threadsById) as Readonly<Record<string, Thread>>;
    const threads = Object.values(threadsById);
    const succeededTaskIds: string[] = [];

    if (!baselineCapturedRef.current) {
      baselineCapturedRef.current = true;
      for (const thread of threads) {
        if (!isTaskThread(thread)) continue;
        if (isActiveTask(thread)) {
          activeTaskIdsRef.current.add(thread.id);
        }
        if (isStrictlySucceededTask(thread)) {
          succeededTaskIds.push(thread.id);
          baselineFinishedKeysRef.current.add(finishedRunKey(thread));
        }
      }
      if (succeededTaskIds.length > 0) {
        recordGitHubStarSucceededTasks(accountId, succeededTaskIds, now);
      }
      return;
    }

    for (const thread of threads) {
      if (!isTaskThread(thread)) continue;
      if (isActiveTask(thread)) {
        activeTaskIdsRef.current.add(thread.id);
        continue;
      }
      if (isStrictlySucceededTask(thread)) {
        succeededTaskIds.push(thread.id);
        const key = finishedRunKey(thread);
        if (activeTaskIdsRef.current.has(thread.id) || !baselineFinishedKeysRef.current.has(key)) {
          activeTaskIdsRef.current.delete(thread.id);
          baselineFinishedKeysRef.current.add(key);
          recentSucceededAtByThreadRef.current.set(thread.id, now);
        }
      } else {
        activeTaskIdsRef.current.delete(thread.id);
        recentSucceededAtByThreadRef.current.delete(thread.id);
      }
    }

    const latestRecord =
      succeededTaskIds.length > 0
        ? recordGitHubStarSucceededTasks(accountId, succeededTaskIds, now)
        : readGitHubStarRecord(accountId);

    if (openRef.current) return;
    if (!isGitHubStarEligible(latestRecord, now)) return;
    if (externalModalOpenRef.current || hasFloatingHintBlocker()) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;

    const viewedThreadId = workbench.store.taskDrawerThreadId;
    if (!viewedThreadId) return;
    const completedAtMs = recentSucceededAtByThreadRef.current.get(viewedThreadId);
    if (completedAtMs === undefined) return;
    if (now - completedAtMs > GITHUB_STAR_RECENT_COMPLETION_WINDOW_MS) {
      recentSucceededAtByThreadRef.current.delete(viewedThreadId);
      return;
    }
    const viewedThread = threadsById[viewedThreadId];
    if (!viewedThread || !isStrictlySucceededTask(viewedThread)) return;

    setOpen(true);
  }, [accountId, workbench]);

  useEffect(() => {
    let disposed = false;
    let scheduled = false;
    const scheduleEvaluate = () => {
      if (disposed || scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        if (!disposed) evaluate();
      });
    };

    const unsubStore = subscribeStoreFields(
      workbench.store,
      ["threadsById", "directoryFromNetwork", "taskDrawerThreadId"],
      scheduleEvaluate,
    );
    const unsubRecord = subscribeGitHubStarPrompt(accountId, () => {
      const latest = readGitHubStarRecord(accountId);
      if (latest && latest.status !== "active" && openRef.current) {
        setOpen(false);
      }
    });
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") scheduleEvaluate();
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }

    evaluate();

    return () => {
      disposed = true;
      unsubStore();
      unsubRecord();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    };
  }, [accountId, evaluate, workbench]);

  useEffect(() => {
    if (!externalModalOpen) {
      evaluate();
    }
  }, [evaluate, externalModalOpen]);

  const handleShown = useCallback(() => {
    if (shownForCurrentOpenRef.current) return;
    shownForCurrentOpenRef.current = true;
    recordGitHubStarPromptShown(accountId);
  }, [accountId]);

  const handleStar = useCallback(() => {
    markGitHubStarred(accountId);
    shownForCurrentOpenRef.current = false;
    setOpen(false);
  }, [accountId]);

  const handleLater = useCallback(() => {
    snoozeGitHubStarPrompt(accountId);
    shownForCurrentOpenRef.current = false;
    setOpen(false);
  }, [accountId]);

  const handleDismiss = useCallback(() => {
    dismissGitHubStarPrompt(accountId);
    shownForCurrentOpenRef.current = false;
    setOpen(false);
  }, [accountId]);

  if (!open) return null;

  return (
    <Suspense fallback={null}>
      <starPromptCard.Component
        open={open && !externalModalOpen}
        repoUrl={repoUrl}
        onShown={handleShown}
        onStar={handleStar}
        onLater={handleLater}
        onDismiss={handleDismiss}
      />
    </Suspense>
  );
}

const noop = () => undefined;

/**
 * Coordinates the bottom-left GitHub Star invitation card.
 * Completely inactive (no storage writes, no timers, no subscriptions) while
 * `GITHUB_STAR_REPO_URL` is unconfigured, except when explicitly previewed via
 * the Developer Settings toggle (which never touches formal prompt storage).
 */
export function GitHubStarPromptHost({
  accountId,
  externalModalOpen = false,
}: {
  readonly accountId: string;
  readonly externalModalOpen?: boolean;
}) {
  const previewVisible = useSyncExternalStore(
    subscribeGitHubStarPreview,
    isGitHubStarPreviewVisible,
    () => false,
  );

  useEffect(() => () => {
    setGitHubStarPreviewVisible(false);
  }, [accountId]);

  const closePreview = useCallback(() => {
    setGitHubStarPreviewVisible(false);
  }, []);

  const repoUrl = resolveGitHubStarRepoUrl();

  if (previewVisible) {
    return (
      <Suspense fallback={null}>
        <starPromptCard.Component
          open
          preview
          repoUrl={repoUrl ?? GITHUB_STAR_PREVIEW_FALLBACK_URL}
          onShown={noop}
          onStar={closePreview}
          onLater={closePreview}
          onDismiss={closePreview}
        />
      </Suspense>
    );
  }

  if (!repoUrl || !accountId) {
    return null;
  }
  return (
    <GitHubStarPromptActive
      key={accountId}
      accountId={accountId}
      repoUrl={repoUrl}
      externalModalOpen={externalModalOpen}
    />
  );
}
