import { subscribe } from "valtio";
import type { AgentWorkbenchService, WorkbenchSurface } from "../../agent/contract";
import type { ICompanionSidebar } from "../../companion-sidebar/contract";
import type { IWorkspaceLiveThreads } from "../../workspaces/contract";
import type { IPullRequestViewerService, LocalGitDiffController } from "../contract";
import type { InboxService } from "./inbox-service";

export const RIGHT_PANE_SUSPEND_TASK_DRAWER = "task-drawer";
export const RIGHT_PANE_SUSPEND_LOCAL_GIT_DIFF = "local-git-diff";
export const RIGHT_PANE_SUSPEND_INBOX_DETAIL = "inbox-detail";
export const RIGHT_PANE_SUSPEND_PR_DRAWER = "pr-drawer";

const TEMPORARY_PANE_SUSPEND_REASONS = [
  RIGHT_PANE_SUSPEND_LOCAL_GIT_DIFF,
  RIGHT_PANE_SUSPEND_INBOX_DETAIL,
  RIGHT_PANE_SUSPEND_PR_DRAWER,
] as const;

const ALL_SUSPEND_REASONS = [
  RIGHT_PANE_SUSPEND_TASK_DRAWER,
  ...TEMPORARY_PANE_SUSPEND_REASONS,
] as const;

interface RightPaneSnapshot {
  readonly surface: WorkbenchSurface;
  readonly taskDrawerThreadId: string;
  readonly taskDrawerOpenSeq: number;
  readonly liveOverviewOpen: boolean;
  readonly inboxDetailOpen: boolean;
  readonly prDrawerOpen: boolean;
  readonly activeInboxItemId: string | null;
  readonly localDiffOpen: boolean;
  readonly sidebarScopeKey: string | null;
  readonly sidebarOpen: boolean;
  readonly sidebarContentKey: string;
}

/**
 * Single acyclic coordinator for mutually exclusive right-side panes
 * (Task Detail drawer, Live Overview drawer, Inbox detail drawer, PR drawer,
 * Local Git Diff drawer, and CompanionSidebar).
 *
 * Suspend/restore semantics:
 * - Opening a temporary pane (Inbox detail, PR drawer, Local Git Diff, or
 *   CompanionSidebar) suspends an open Task Detail drawer visually (preserving
 *   `taskDrawerThreadId`) so closing the temporary pane restores Task Detail
 *   automatically.
 * - Opening Task Detail, Local Git Diff, PR drawer, or Inbox detail suspends an
 *   open CompanionSidebar without discarding its content so closing that pane
 *   restores CompanionSidebar automatically.
 * - Surface switches and explicit Live Overview open clear all suspensions so
 *   stale panes never reappear unexpectedly.
 */
export function bindRightPaneCoordination(input: {
  readonly workbench: AgentWorkbenchService;
  readonly inbox: InboxService;
  readonly pullRequestViewer: IPullRequestViewerService;
  readonly localGitDiff: LocalGitDiffController;
  readonly liveThreads: IWorkspaceLiveThreads;
  readonly sidebar: ICompanionSidebar;
}): () => void {
  const { workbench, inbox, pullRequestViewer, localGitDiff, liveThreads, sidebar } = input;

  const readState = (): RightPaneSnapshot => ({
    surface: workbench.store.surface,
    taskDrawerThreadId: workbench.store.taskDrawerThreadId,
    taskDrawerOpenSeq: workbench.store.taskDrawerOpenSeq,
    liveOverviewOpen: liveThreads.store.open,
    inboxDetailOpen: Boolean(inbox.store.selectedId || inbox.store.preview),
    prDrawerOpen: Boolean(pullRequestViewer.store.active),
    activeInboxItemId:
      inbox.store.selectedId ?? pullRequestViewer.store.active?.sourceInboxItemId ?? null,
    localDiffOpen: localGitDiff.store.open,
    sidebarScopeKey: sidebar.store.scopeKey,
    sidebarOpen: Boolean(sidebar.store.scopeKey && sidebar.store.open),
    sidebarContentKey: sidebar.store.content
      ? `${sidebar.store.content.kind}:${sidebar.store.content.key}`
      : "",
  });

  let prev = readState();
  let reconciling = false;

  const clearAllSuspends = (except?: string) => {
    for (const reason of ALL_SUSPEND_REASONS) {
      if (reason !== except) sidebar.clearSuspend(reason);
    }
  };

  const suspendTemporaryPane = (reason: (typeof TEMPORARY_PANE_SUSPEND_REASONS)[number]) => {
    sidebar.suspend(reason);
    for (const other of TEMPORARY_PANE_SUSPEND_REASONS) {
      if (other !== reason) sidebar.clearSuspend(other);
    }
  };

  const closeInbox = () => {
    if (inbox.store.preview) inbox.closePreview();
    if (inbox.store.selectedId) {
      inbox.select(null);
    } else if (prev.activeInboxItemId) {
      inbox.releaseOrderLock();
    }
  };

  const closePullRequest = () => {
    if (pullRequestViewer.store.active) pullRequestViewer.close();
  };

  const reconcile = () => {
    if (reconciling) return;
    const next = readState();
    if (
      next.surface === prev.surface &&
      next.taskDrawerThreadId === prev.taskDrawerThreadId &&
      next.taskDrawerOpenSeq === prev.taskDrawerOpenSeq &&
      next.liveOverviewOpen === prev.liveOverviewOpen &&
      next.inboxDetailOpen === prev.inboxDetailOpen &&
      next.prDrawerOpen === prev.prDrawerOpen &&
      next.activeInboxItemId === prev.activeInboxItemId &&
      next.localDiffOpen === prev.localDiffOpen &&
      next.sidebarScopeKey === prev.sidebarScopeKey &&
      next.sidebarOpen === prev.sidebarOpen &&
      next.sidebarContentKey === prev.sidebarContentKey
    ) {
      return;
    }

    reconciling = true;
    try {
      // 1. Surface switch: clear transient drawers and all sidebar suspensions.
      if (next.surface !== prev.surface) {
        clearAllSuspends();
        if (workbench.store.taskDrawerThreadId) workbench.closeTaskDrawer();
        if (liveThreads.store.open) liveThreads.closeWall();
        if (localGitDiff.store.open) localGitDiff.close();
        return;
      }

      // 2. Explicit Task Detail open (new thread or re-opening a suspended task).
      // When CompanionSidebar opens or switches content in the same batch (e.g. inspecting
      // a subtask from Command Palette while anchoring its parent Task underneath), keep the
      // new sidebar visible so Task Detail remains visually suspended until the sidebar closes.
      const taskDrawerOpened = Boolean(
        next.taskDrawerThreadId &&
          (next.taskDrawerThreadId !== prev.taskDrawerThreadId ||
            next.taskDrawerOpenSeq !== prev.taskDrawerOpenSeq),
      );
      const sidebarOpenedOrChanged =
        next.sidebarOpen &&
        next.sidebarScopeKey === prev.sidebarScopeKey &&
        (!prev.sidebarOpen || next.sidebarContentKey !== prev.sidebarContentKey);
      if (taskDrawerOpened) {
        if (!sidebarOpenedOrChanged) {
          sidebar.suspend(RIGHT_PANE_SUSPEND_TASK_DRAWER);
          clearAllSuspends(RIGHT_PANE_SUSPEND_TASK_DRAWER);
        } else {
          clearAllSuspends();
        }
        if (liveThreads.store.open) liveThreads.closeWall();
        if (localGitDiff.store.open) localGitDiff.close();
        closeInbox();
        closePullRequest();
        return;
      }

      // 3. Live Overview wall opened: replaces any competing right pane.
      if (next.liveOverviewOpen && !prev.liveOverviewOpen) {
        clearAllSuspends();
        if (workbench.store.taskDrawerThreadId) workbench.closeTaskDrawer();
        if (localGitDiff.store.open) localGitDiff.close();
        closeInbox();
        closePullRequest();
        if (sidebar.store.open) sidebar.close();
        return;
      }

      // 4. Local Git Diff drawer opened: suspend Task Detail (visually) & CompanionSidebar.
      if (next.localDiffOpen && !prev.localDiffOpen) {
        suspendTemporaryPane(RIGHT_PANE_SUSPEND_LOCAL_GIT_DIFF);
        if (liveThreads.store.open) liveThreads.closeWall();
        closeInbox();
        closePullRequest();
        return;
      }

      // 5. PR drawer opened: suspend Task Detail (visually) & CompanionSidebar.
      if (next.prDrawerOpen && !prev.prDrawerOpen) {
        suspendTemporaryPane(RIGHT_PANE_SUSPEND_PR_DRAWER);
        if (liveThreads.store.open) liveThreads.closeWall();
        if (localGitDiff.store.open) localGitDiff.close();
        // From the Inbox, its detail drawer is closed already and the list keeps its order.
        if (!pullRequestViewer.store.active?.sourceInboxItemId) closeInbox();
        return;
      }

      // 6. Inbox detail / preview drawer opened: suspend Task Detail (visually) & CompanionSidebar.
      if (next.inboxDetailOpen && !prev.inboxDetailOpen) {
        suspendTemporaryPane(RIGHT_PANE_SUSPEND_INBOX_DETAIL);
        if (liveThreads.store.open) liveThreads.closeWall();
        if (localGitDiff.store.open) localGitDiff.close();
        closePullRequest();
        return;
      }

      // 7. CompanionSidebar opened: suspend Task Detail (visually) and dismiss other temporary panes.
      if (next.sidebarOpen && !prev.sidebarOpen) {
        if (liveThreads.store.open) liveThreads.closeWall();
        if (localGitDiff.store.open) localGitDiff.close();
        closeInbox();
        closePullRequest();
        return;
      }

      // 8. Normal close of a suspending drawer: resume CompanionSidebar if no other reason remains.
      if (prev.localDiffOpen && !next.localDiffOpen) {
        sidebar.resume(RIGHT_PANE_SUSPEND_LOCAL_GIT_DIFF);
      }
      if (prev.prDrawerOpen && !next.prDrawerOpen) {
        sidebar.resume(RIGHT_PANE_SUSPEND_PR_DRAWER);
      }
      if (prev.inboxDetailOpen && !next.inboxDetailOpen) {
        sidebar.resume(RIGHT_PANE_SUSPEND_INBOX_DETAIL);
      }
      if (prev.taskDrawerThreadId && !next.taskDrawerThreadId) {
        sidebar.resume(RIGHT_PANE_SUSPEND_TASK_DRAWER);
      }
      if (prev.activeInboxItemId && !next.activeInboxItemId) {
        inbox.releaseOrderLock();
      }
    } finally {
      prev = readState();
      reconciling = false;
    }
  };

  const unsubscribers = [
    subscribe(workbench.store, reconcile),
    subscribe(inbox.store, reconcile),
    subscribe(pullRequestViewer.store, reconcile),
    subscribe(localGitDiff.store, reconcile),
    subscribe(liveThreads.store, reconcile),
    subscribe(sidebar.store, reconcile),
  ];

  return () => {
    for (const unsubscribe of unsubscribers) {
      unsubscribe();
    }
  };
}
