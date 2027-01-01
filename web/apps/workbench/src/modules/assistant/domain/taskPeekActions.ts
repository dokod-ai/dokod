import {
  compareThreadVersion,
  newestThreadVersion,
  withLatestRunModel,
  type Interaction,
  type Thread,
} from "../../agent/contract";
import { canArchiveAsTask } from "./homeTasksOrder";
import type { HomeTaskStatus } from "./homeTaskPeek";

export const TASK_PEEK_ACTIONS_MENU_CLASS = "dokod-home-task-peek__actions-menu";
export const TASK_PEEK_OVERLAY_BOUNDARY = "task-peek-overlay";
export const TASK_PEEK_OVERLAY_BOUNDARY_SELECTOR = `[data-interaction-boundary="${TASK_PEEK_OVERLAY_BOUNDARY}"]`;

export interface TaskPeekActionState {
  readonly pinned: boolean;
  readonly archived: boolean;
  readonly canStop: boolean;
  readonly stopping: boolean;
  readonly canViewDetails?: boolean;
  readonly canHandoff?: boolean;
  readonly canArchive?: boolean;
}

export interface TaskPeekActionHandlers {
  readonly onHandoffTask: (threadId: string, title: string) => void;
  /** What handing it over adds to the assistant's draft; empty when it adds nothing. */
  readonly handoffMention: (threadId: string, title: string) => string;
  readonly onTogglePinned: (threadId: string) => void;
  readonly onCopyThreadLink?: (threadId: string) => void;
  /** Set when a later reply in the conversation reports this task. */
  readonly onLocateLatest?: () => void;
  readonly onStopTask: (threadId: string, control: Element) => void;
  readonly onToggleArchive: (threadId: string, currentlyArchived: boolean) => boolean | void;
}

export type TaskPeekActions = TaskPeekActionState & TaskPeekActionHandlers;

export type TaskPeekMenuItemId =
  | "viewDetails"
  | "locateLatest"
  | "handoff"
  | "pin"
  | "copyLink"
  | "archive"
  | "stop";

export interface TaskPeekMenuItemDescriptor {
  readonly id: TaskPeekMenuItemId;
  readonly disabled?: boolean;
  readonly destructive?: boolean;
}

export interface TaskPeekMenuSections {
  readonly primary: readonly TaskPeekMenuItemDescriptor[];
  readonly manage: readonly TaskPeekMenuItemDescriptor[];
  readonly lifecycle: readonly TaskPeekMenuItemDescriptor[];
  readonly destructive: readonly TaskPeekMenuItemDescriptor[];
}

function parseThreadFreshnessMs(thread: Thread | null | undefined): number {
  if (!thread) return Number.NaN;
  const candidates = [
    thread.progress?.lastActivityAt,
    thread.activity?.activeRun?.createdAt,
    thread.activity?.latestRun?.createdAt,
  ];
  let best = Number.NaN;
  for (const iso of candidates) {
    if (!iso) continue;
    const parsed = Date.parse(iso);
    if (Number.isFinite(parsed) && (!Number.isFinite(best) || parsed > best)) {
      best = parsed;
    }
  }
  return best;
}

function mergeLiveThreadIntoBase(base: Thread, live: Thread): Thread {
  const versionCmp = compareThreadVersion(base.version, live.version);
  const baseMs = parseThreadFreshnessMs(base);
  const liveMs = parseThreadFreshnessMs(live);
  const baseStrictlyNewer =
    versionCmp !== null
      ? versionCmp > 0
      : Number.isFinite(baseMs) && Number.isFinite(liveMs) && baseMs > liveMs;

  if (baseStrictlyNewer) {
    // Keep newer configuration and execution state from `base`, while honoring local user-flag toggles.
    return withLatestRunModel(
      {
        ...base,
        version: newestThreadVersion(base.version, live.version),
        pinned: live.pinned,
        preview: base.preview ?? live.preview,
        gitSummary: base.gitSummary ?? live.gitSummary,
        pullRequests:
          base.pullRequests && base.pullRequests.length > 0
            ? base.pullRequests
            : live.pullRequests,
      },
      live.latestRunModel,
    );
  }

  const statusChanged = live.status !== base.status;
  const runStateChanged =
    live.currentRunState !== undefined && live.currentRunState !== base.currentRunState;
  const nextProgress =
    live.progress !== undefined
      ? live.progress
      : statusChanged || runStateChanged
        ? undefined
        : base.progress;
  const nextActivity =
    live.activity !== undefined
      ? live.activity
      : statusChanged || runStateChanged
        ? undefined
        : base.activity;

  return withLatestRunModel(
    {
      ...base,
      ...live,
      version: newestThreadVersion(live.version, base.version),
      title: live.title || base.title,
      status: live.status,
      pinned: live.pinned,
      currentRunState: live.currentRunState ?? base.currentRunState,
      progress: nextProgress,
      activity: nextActivity,
      preview: live.preview ?? base.preview,
      gitSummary: live.gitSummary ?? base.gitSummary,
      pullRequests:
        live.pullRequests && live.pullRequests.length > 0
          ? live.pullRequests
          : base.pullRequests,
    },
    base.latestRunModel,
  );
}

/**
 * Merges all live Thread sources available to `TaskPeekOverlay` so execution
 * state (`currentRunState`, `progress`, `activity`, active loaded runs, and
 * pending interactions) stays fresh alongside preview metadata. Prevents a
 * stale `fetchedMetadata` snapshot from hiding Stop or skipping archive
 * confirmation after a task starts running.
 */
export function resolveTaskPeekLiveThread(input: {
  readonly directoryThread?: Thread | null;
  readonly loadedThread?: Thread | null;
  readonly fetchedMetadata?: Thread | null;
  readonly loadedRuns?: readonly { readonly run: { readonly state?: string } }[];
  readonly loadedInteractions?: readonly Pick<Interaction, "status">[];
}): Thread | null {
  const {
    directoryThread,
    loadedThread,
    fetchedMetadata,
    loadedRuns,
    loadedInteractions,
  } = input;

  let current: Thread | null = null;
  for (const candidate of [fetchedMetadata, directoryThread, loadedThread]) {
    if (!candidate) continue;
    current = current ? mergeLiveThreadIntoBase(current, candidate) : candidate;
  }

  if (!current) return null;

  let resolved: Thread = current;

  if (resolved.status !== "closed") {
    const hasPendingInteraction = Boolean(
      loadedInteractions?.some((item) => item.status === "pending"),
    );
    const activeLoadedRun = loadedRuns?.find(
      (entry) =>
        entry.run.state === "pending" ||
        entry.run.state === "running" ||
        entry.run.state === "cancel_requested",
    );
    if (hasPendingInteraction && resolved.progress?.state !== "waiting") {
      const lastActivityAt =
        resolved.progress?.lastActivityAt ||
        resolved.activity?.activeRun?.createdAt ||
        resolved.activity?.latestRun?.createdAt ||
        resolved.createdAt;
      resolved = {
        ...resolved,
        progress: {
          ...resolved.progress,
          section: "needs_me",
          state: "waiting",
          lastActivityAt,
        },
      };
    } else if (activeLoadedRun) {
      const nextProgress =
        resolved.progress &&
        resolved.progress.state !== "waiting" &&
        resolved.progress.section !== "working"
          ? undefined
          : resolved.progress;
      resolved = {
        ...resolved,
        currentRunState:
          resolved.currentRunState === "cancel_requested" &&
          (activeLoadedRun.run.state === "pending" || activeLoadedRun.run.state === "running")
            ? "cancel_requested"
            : activeLoadedRun.run.state,
        progress: nextProgress,
      };
    }
  }

  const fromDirectory = withLatestRunModel(resolved, directoryThread?.latestRunModel);
  const fromMetadata = withLatestRunModel(fromDirectory, fetchedMetadata?.latestRunModel);
  return withLatestRunModel(fromMetadata, loadedThread?.latestRunModel);
}

export function resolveTaskPeekActionState(input: {
  readonly thread: Pick<Thread, "id" | "status" | "pinned" | "origin" | "readOnlyReason" | "currentRunState">;
  readonly status: HomeTaskStatus;
  readonly stoppingThreadIds: readonly string[];
}): TaskPeekActionState {
  const isStopping =
    input.status === "stopping" || input.stoppingThreadIds.includes(input.thread.id);
  const hasActiveRun =
    input.thread.currentRunState === "pending" ||
    input.thread.currentRunState === "running" ||
    input.thread.currentRunState === "cancel_requested";
  const isGuestReadOnly = input.thread.readOnlyReason === "guest_conversation";
  return {
    pinned: input.thread.pinned === true,
    archived: input.thread.status === "closed",
    canStop:
      input.status === "running" ||
      input.status === "stopping" ||
      (input.status === "waiting" && hasActiveRun),
    stopping: isStopping,
    ...(isGuestReadOnly ? { canHandoff: false } : {}),
    ...(!canArchiveAsTask(input.thread) ? { canArchive: false } : {}),
  };
}

/**
 * Resolves the grouped item structure for the TaskPeekCard `···` menu.
 * Destructive actions (`stop`) are placed in their own bottom group separated
 * from routine lifecycle actions (`archive`).
 */
export function resolveTaskPeekMenuSections(
  state: TaskPeekActionState,
  canCopyThreadLink: boolean,
  canLocateLatest = false,
): TaskPeekMenuSections {
  const primary: TaskPeekMenuItemDescriptor[] = [];
  if (state.canViewDetails !== false) primary.push({ id: "viewDetails" });
  if (canLocateLatest) primary.push({ id: "locateLatest" });

  const manage: TaskPeekMenuItemDescriptor[] = [];
  if (state.canHandoff !== false) manage.push({ id: "handoff" });
  manage.push({ id: "pin" });
  if (canCopyThreadLink) manage.push({ id: "copyLink" });

  const lifecycle: TaskPeekMenuItemDescriptor[] =
    state.canArchive === false ? [] : [{ id: "archive" }];

  const destructive: TaskPeekMenuItemDescriptor[] = state.canStop
    ? [
        {
          id: "stop",
          disabled: state.stopping,
          destructive: true,
        },
      ]
    : [];
  return {
    primary,
    manage,
    lifecycle,
    destructive,
  };
}

/**
 * Returns true while an interactive overlay owned by the peek card (its `···`
 * dropdown menu, a confirmation dialog, or the global media lightbox) must
 * keep the floating peek card alive against `pointerleave` / scroll dismissal.
 */
export function isTaskPeekHeldOpen(state: {
  readonly actionsMenuOpen: boolean;
  readonly confirmDialogOpen: boolean;
  readonly globalViewerOpen: boolean;
}): boolean {
  return state.actionsMenuOpen || state.confirmDialogOpen || state.globalViewerOpen;
}
