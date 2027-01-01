import { useMemo, useRef } from "react";
import {
  FailedLinedIcon,
  RecentLinedIcon,
  StopIcon,
  SuccessLinedIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons";
import type { DokodTranslateFn } from "../../../i18n";
import { RunningBars } from "../../../shared/RunningBars";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import {
  compareProgress,
  isWorkThreadVisible,
  type Thread,
} from "../../agent/contract";
import type { HomeTaskStatus } from "../domain/homeTaskPeek";
import { isHomeTaskPeekRead } from "../domain/homeTasksUnread";
import {
  createEmptyStableHomeTaskEntriesCache,
  projectStableHomeTaskEntries,
  type StableHomeTaskEntriesCache,
} from "../domain/homeTasksProjection";
import {
  TASK_PEEK_WIDTH,
  isHomeTaskUnreadDone,
  resolveHomeTaskStatus,
  resolveTaskActivityTime,
  type HomeTaskAgentMeta,
} from "./TaskPeekCard";

const TASK_TOOLTIP_MIN_LEFT_SPACE = TASK_PEEK_WIDTH + 10 + 12;
let lastTaskListPointerY: number | null = null;
let lastTaskListVerticalDirection: "down" | "up" = "down";

export function recordTaskListPointerY(clientY: number) {
  if (lastTaskListPointerY !== null) {
    const dy = clientY - lastTaskListPointerY;
    if (Math.abs(dy) >= 2) {
      lastTaskListVerticalDirection = dy > 0 ? "down" : "up";
    }
  }
  lastTaskListPointerY = clientY;
}

export type TaskTooltipPlacement = {
  readonly side: "left" | "top" | "bottom";
  readonly align: "center" | "start";
  readonly sideOffset: number;
  readonly alignOffset: number;
};

const DEFAULT_TASK_TOOLTIP_PLACEMENT: TaskTooltipPlacement = {
  side: "left",
  align: "start",
  sideOffset: 24,
  alignOffset: -14,
};

export function resolveTaskTooltipPlacement(trigger: HTMLElement | null): TaskTooltipPlacement {
  if (!trigger) {
    return DEFAULT_TASK_TOOLTIP_PLACEMENT;
  }
  const triggerRect = trigger.getBoundingClientRect();
  const paneRect = trigger
    .closest<HTMLElement>(".dokod-assistant-tasks-pane")
    ?.getBoundingClientRect();
  const paneLeft = paneRect ? paneRect.left : triggerRect.left;
  if (paneLeft >= TASK_TOOLTIP_MIN_LEFT_SPACE) {
    const gapToPaneEdge = Math.max(0, Math.round(triggerRect.left - paneLeft));
    return {
      side: "left",
      align: "start",
      sideOffset: gapToPaneEdge + 10,
      alignOffset: -14,
    };
  }
  return {
    side: lastTaskListVerticalDirection === "up" ? "bottom" : "top",
    align: "start",
    sideOffset: 6,
    alignOffset: 0,
  };
}

export const LazyTaskDetailConfiguration = preloadableLazy(() =>
  import("./TaskDetailConfiguration").then(({ TaskDetailConfiguration }) => ({
    default: TaskDetailConfiguration,
  })),
);

export const LazyTaskLiveWallPanel = preloadableLazy(() =>
  import("../../workspaces/presentation/TaskLiveWallPanel").then(({ TaskLiveWallPanel }) => ({
    default: TaskLiveWallPanel,
  })),
);

export function preloadTaskDetailConfiguration(): void {
  void LazyTaskDetailConfiguration.preload().catch(() => undefined);
}

export function preloadTaskLiveWallPanel(): void {
  void LazyTaskLiveWallPanel.preload().catch(() => undefined);
}

export function isDocumentForegroundVisible(): boolean {
  return document.visibilityState === "visible";
}

const taskPromptVisibilityListeners = new Map<Element, (visible: boolean) => void>();
const taskPromptDocVisibilityListeners = new Set<() => void>();
let sharedTaskPromptObserver: IntersectionObserver | null = null;
let sharedTaskPromptDocListenerBound = false;

export function handleSharedTaskPromptDocVisibility(): void {
  for (const listener of taskPromptDocVisibilityListeners) {
    listener();
  }
}

export function observeTaskPromptVisibility(
  row: Element,
  onIntersection: (visible: boolean) => void,
  onDocVisibility: () => void,
): () => void {
  if (!sharedTaskPromptObserver && typeof IntersectionObserver === "function") {
    sharedTaskPromptObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        taskPromptVisibilityListeners.get(entry.target)?.(entry.isIntersecting);
      }
    });
  }
  taskPromptVisibilityListeners.set(row, onIntersection);
  sharedTaskPromptObserver?.observe(row);
  taskPromptDocVisibilityListeners.add(onDocVisibility);
  if (!sharedTaskPromptDocListenerBound) {
    sharedTaskPromptDocListenerBound = true;
    document.addEventListener("visibilitychange", handleSharedTaskPromptDocVisibility);
  }
  return () => {
    taskPromptVisibilityListeners.delete(row);
    sharedTaskPromptObserver?.unobserve(row);
    if (taskPromptVisibilityListeners.size === 0 && sharedTaskPromptObserver) {
      sharedTaskPromptObserver.disconnect();
      sharedTaskPromptObserver = null;
    }
    taskPromptDocVisibilityListeners.delete(onDocVisibility);
    if (taskPromptDocVisibilityListeners.size === 0 && sharedTaskPromptDocListenerBound) {
      sharedTaskPromptDocListenerBound = false;
      document.removeEventListener("visibilitychange", handleSharedTaskPromptDocVisibility);
    }
  };
}

export interface HomeTaskCardDerived {
  readonly title: string;
  readonly meta: HomeTaskAgentMeta;
  readonly runningStartedAtMs: number | undefined;
  readonly timeLabel: string;
  readonly peekTimeLabel: string;
}

export interface HomeTaskEntry {
  readonly thread: Thread;
  readonly status: HomeTaskStatus;
  readonly isCompleted: boolean;
  readonly unreadDone: boolean;
  readonly peekRead?: boolean;
  readonly lastActivityAt: string;
  readonly archived: boolean;
  readonly pinned: boolean;
}

export function homeTaskEntry(
  thread: Thread,
  unreadSnapshot?: { readonly peekReadById: Readonly<Record<string, string>> },
): HomeTaskEntry {
  const status = resolveHomeTaskStatus(thread);
  const unreadDone = isHomeTaskUnreadDone(thread, status);
  return {
    thread,
    status,
    isCompleted: status === "done" || status === "stopped" || status === "failed",
    unreadDone,
    peekRead: Boolean(unreadDone && unreadSnapshot && isHomeTaskPeekRead(thread, unreadSnapshot)),
    lastActivityAt: resolveTaskActivityTime(thread),
    archived: thread.status === "closed",
    pinned: thread.pinned === true,
  };
}

export function useHomeTaskEntries({ threadsById, unreadState, showRouterThreads }: {
  readonly showRouterThreads: boolean;
  readonly threadsById: Readonly<Record<string, Thread>>;
  readonly unreadState: { readonly peekReadById: Readonly<Record<string, string>> };
}): readonly HomeTaskEntry[] {
  const rawThreads = useMemo(
    () =>
      Object.values(threadsById)
        .filter((thread) => isWorkThreadVisible(thread, showRouterThreads))
        .sort(compareProgress),
    [threadsById, showRouterThreads],
  );

  const entriesCacheRef = useRef<StableHomeTaskEntriesCache<HomeTaskEntry>>(
    createEmptyStableHomeTaskEntriesCache(),
  );
  return useMemo<readonly HomeTaskEntry[]>(() => {
    const nextCache = projectStableHomeTaskEntries({
      prev: entriesCacheRef.current,
      threads: rawThreads,
      isPeekRead: (thread) => isHomeTaskPeekRead(thread, unreadState),
      buildEntry: (thread) => homeTaskEntry(thread, unreadState),
    });
    entriesCacheRef.current = nextCache;
    return nextCache.entries;
  }, [rawThreads, unreadState]);
}

/** Second line of a Task that stopped for the owner without a question or setup request. */
export function waitingLaterLabel(progress: Thread["progress"], t: DokodTranslateFn): string {
  const reason = progress?.waitingSummary?.trim();
  return reason ? t("assistant.tasksRail.status.laterReason", { reason }) : t("assistant.tasksRail.status.later");
}

export function TaskStatusIcon({ status, size = 15 }: { status: HomeTaskStatus | "later"; size?: number }) {
  if (status === "running") {
    return (
      <span className="dokod-home-task-status-icon is-running" aria-hidden="true">
        <RunningBars className="dokod-thread-status-eq" />
      </span>
    );
  }
  if (status === "stopping") {
    return (
      <span className="dokod-home-task-status-icon is-stopping" aria-hidden="true">
        <StopIcon size={Math.max(12, size - 1)} />
      </span>
    );
  }
  if (status === "stopped") {
    return (
      <span className="dokod-home-task-status-icon is-stopped" aria-hidden="true">
        <StopIcon size={Math.max(12, size - 1)} />
      </span>
    );
  }
  if (status === "waiting") {
    return (
      <span className="dokod-home-task-status-icon is-waiting" aria-hidden="true">
        <WarningLinedIcon size={size} />
      </span>
    );
  }
  if (status === "later") {
    return (
      <span className="dokod-home-task-status-icon is-later" aria-hidden="true">
        <RecentLinedIcon size={size} />
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span className="dokod-home-task-status-icon is-failed" aria-hidden="true">
        <FailedLinedIcon size={size} />
      </span>
    );
  }
  return (
    <span className="dokod-home-task-status-icon is-done" aria-hidden="true">
      <SuccessLinedIcon size={size} />
    </span>
  );
}
