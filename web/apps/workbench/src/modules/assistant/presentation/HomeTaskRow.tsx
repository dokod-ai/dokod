import { memo, type ComponentProps } from "react";
import { useDokodI18n } from "../../../i18n";
import type { TaskWorkspaceEnvironment } from "../../../shared/taskWorkspaceLocation";
import type { HomeTaskPeekData } from "../domain/homeTaskPeek";
import { canArchiveAsTask, canQuickArchiveHomeTask, isTakenByArchiveAll } from "../domain/homeTasksOrder";
import { HomeTaskCard } from "./HomeTaskCard";
import { waitingLaterLabel, type HomeTaskCardDerived, type HomeTaskEntry } from "./homeTaskRailShared";
import { TaskHeightRowSlot, type HeightPresencePhase } from "./HomeTasksHeightMotion";

/** What a row can do. One object for all rows, so a changed Task redraws only its own row. */
export type HomeTaskRowActions = Pick<
  ComponentProps<typeof HomeTaskCard>,
  | "canPrefetchRef"
  | "onRegisterCardElement"
  | "onUnregisterCardElement"
  | "onPeekRequestOpen"
  | "onPeekRequestClose"
  | "onPeekCancelOpen"
  | "onPeekClose"
  | "onPeekDismiss"
  | "onLeftControlFocus"
  | "onPullRequestOpen"
  | "onOpenContextMenu"
  | "onCloseContextMenu"
  | "onSelectThread"
  | "onLocateInConversation"
  | "onPrefetchThread"
  | "onHandoffTask"
  | "handoffMention"
  | "onToggleArchive"
  | "onMarkDone"
  | "onStopTask"
>;

export const HomeTaskRow = memo(function HomeTaskRow({
  entry,
  phase,
  exitingGhost,
  waitingSection = false,
  completedSection,
  derived,
  peek,
  workspaceEnvironment,
  stopping,
  justCompleted,
  collapsing,
  archiving,
  isMenuOpen,
  locating,
  prefetchPrompt,
  actions,
  onExitCompleteId,
  onTransitionSettled,
}: {
  entry: HomeTaskEntry;
  phase: HeightPresencePhase;
  exitingGhost: boolean;
  waitingSection?: boolean;
  completedSection: boolean;
  derived: HomeTaskCardDerived;
  peek: HomeTaskPeekData;
  workspaceEnvironment: TaskWorkspaceEnvironment | undefined;
  stopping: boolean;
  justCompleted: boolean;
  collapsing: boolean;
  archiving: boolean;
  isMenuOpen: boolean;
  locating: boolean;
  prefetchPrompt: boolean;
  actions: HomeTaskRowActions;
  onExitCompleteId(threadId: string): void;
  onTransitionSettled(): void;
}) {
  const { thread, status, unreadDone, peekRead, archived, pinned } = entry;
  const hasActiveRun =
    thread.currentRunState === "pending" ||
    thread.currentRunState === "running" ||
    thread.currentRunState === "cancel_requested";
  const { t } = useDokodI18n();
  // Archiving a Task that waits stays in its menu; what its row offers is to set the wait aside.
  const canArchive = canQuickArchiveHomeTask(thread, status, archived);
  const canMarkDone =
    waitingSection && status === "waiting" && Boolean(thread.progress?.canMarkWaitDone) && canArchiveAsTask(thread);
  return (
    <TaskHeightRowSlot
      itemId={thread.id}
      phase={phase}
      onExitCompleteId={onExitCompleteId}
      onTransitionSettled={onTransitionSettled}
    >
      <div
        className="dokod-row-collapse"
        inert={archiving || undefined}
        data-archiving={archiving ? "true" : undefined}
        data-exiting={!exitingGhost && collapsing ? "true" : undefined}
        data-archive-target={
          completedSection && !exitingGhost && !collapsing && isTakenByArchiveAll(entry) ? "true" : undefined
        }
      >
        <div className="dokod-row-collapse__inner">
          <div className="dokod-home-tasks__row-slot-body">
            <HomeTaskCard
              {...actions}
              threadId={thread.id}
              title={derived.title}
              status={status}
              stopping={stopping}
              detail={status === "waiting" ? waitingLaterLabel(thread.progress, t) : undefined}
              timeLabel={derived.timeLabel}
              runningStartedAtMs={derived.runningStartedAtMs}
              canArchive={canArchive}
              canMarkDone={canMarkDone}
              peek={peek}
              justCompleted={!exitingGhost && justCompleted}
              unreadDone={unreadDone}
              peekRead={peekRead}
              pinned={pinned}
              pullRequests={thread.pullRequests}
              archived={archived}
              readOnlyReason={thread.readOnlyReason}
              hasActiveRun={hasActiveRun}
              isMenuOpen={!exitingGhost && isMenuOpen}
              exitingGhost={exitingGhost}
              workspaceLabel={derived.meta.workspaceLabel}
              workspaceEnvironment={workspaceEnvironment}
              locating={locating}
              prefetchPrompt={!exitingGhost && prefetchPrompt}
            />
          </div>
        </div>
      </div>
    </TaskHeightRowSlot>
  );
});
