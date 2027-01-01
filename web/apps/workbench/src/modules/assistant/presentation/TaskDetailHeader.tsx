import { Suspense, type ReactNode } from "react";
import { proxy } from "valtio/vanilla";
import { useService } from "@dokod/infra/di";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import {
  DrawerDescription,
  DrawerTitle,
} from "@dokod/ui-system/components/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { toast } from "@dokod/ui-system/components/sonner";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import {
  ArchiveRestoreLinedIcon,
  CheckAllLinedIcon,
  CollapseLinedIcon,
  CopyIcon,
  LocateCrosshairLinedIcon,
  MoreHorizontalIcon,
  PinIcon,
  SendToChatLinedIcon,
  SplitDockLinedIcon,
} from "@dokod/ui-system/icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { splitWaitingStatus, useNeedsYouTasks } from "../../../shared/needsYouTasks";
import { InlineLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useWorkbenchShell } from "../../workbench-shell/presentation";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { SurfaceErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import type { ThreadSettingsService } from "../../threads/contract";
import {
  IAgentWorkbench,
  isWorkingAfterRunEnded,
  threadLabel,
  withLatestRunModel,
  type Thread,
  type ThreadService,
} from "../../agent/contract";
import { canQuickArchiveHomeTask } from "../domain/homeTasksOrder";
import type { HomeTaskStatus } from "../domain/homeTaskPeek";
import {
  copyTextToClipboard,
  resolveHomeTaskStatus,
  type HomeTaskAgentMeta,
} from "./TaskPeekCard";
import {
  LazyTaskDetailConfiguration,
  TaskStatusIcon,
} from "./homeTaskRailShared";

const EMPTY_THREAD_HEADER_STORE = proxy<{
  readonly thread?: ThreadService["store"]["thread"];
  readonly inputBusy?: boolean;
  readonly command?: ThreadService["store"]["command"];
  readonly stopOutcome?: ThreadService["store"]["stopOutcome"];
}>({});

export function HomeTaskDetailHeader({
  observed,
  settings,
  fallbackThread,
  fallbackStatus,
  archived,
  composerShown,
  canPinSplit,
  backButton,
  locating = false,
  modelPickerRequested,
  onConsumeModelPickerRequest,
  resolveAgentMeta,
  onLocateInConversation,
  onHandoffTask,
  onSwitchComputer,
  onPreviewSwitchComputer,
  onTogglePinned,
  onToggleArchive,
  onClose,
}: {
  observed: ThreadService | null;
  settings?: ThreadSettingsService;
  fallbackThread: Thread | undefined;
  fallbackStatus: HomeTaskStatus;
  archived: boolean;
  composerShown: boolean;
  canPinSplit: boolean;
  backButton?: ReactNode;
  locating?: boolean;
  modelPickerRequested: boolean;
  onConsumeModelPickerRequest(): void;
  resolveAgentMeta(thread: Thread): HomeTaskAgentMeta;
  onLocateInConversation?(threadId: string): void;
  onHandoffTask(threadId: string, title: string): void;
  onSwitchComputer?(threadId: string, title: string): void;
  onPreviewSwitchComputer?(threadId: string, title: string, trigger: HTMLElement): (() => void) | undefined;
  onTogglePinned(): void;
  onToggleArchive(): void;
  onClose(): void;
}) {
  const snapshot = usePaneSnapshot(observed?.store ?? EMPTY_THREAD_HEADER_STORE);
  const workbench = useService(IAgentWorkbench);
  const workbenchState = usePaneSnapshot(workbench.store);
  const liveThread = observed && snapshot.thread?.id ? snapshot.thread as Thread : undefined;
  const thread = liveThread
    ? withLatestRunModel(liveThread, fallbackThread?.latestRunModel)
    : fallbackThread;
  const threadId = thread?.id ?? "";
  const activeRun = observed?.activeRun;
  const isStopping =
    snapshot.stopOutcome === "stopping" ||
    activeRun?.stopRequested === true ||
    activeRun?.state === "cancel_requested" ||
    thread?.currentRunState === "cancel_requested" ||
    (Boolean(threadId) && workbenchState.stoppingThreadIds.includes(threadId));
  const displayStatus: HomeTaskStatus = activeRun
    ? isStopping
      ? "stopping"
      : "running"
    : thread
      ? resolveHomeTaskStatus(thread)
      : fallbackStatus;
  const runActive =
    (displayStatus === "running" || displayStatus === "stopping") &&
    !(thread && !activeRun && isWorkingAfterRunEnded(thread));
  const meta = thread ? resolveAgentMeta(thread) : null;

  return (
    <TaskDetailHeaderView
      thread={thread}
      status={displayStatus}
      archived={archived}
      composerShown={composerShown}
      pinned={(fallbackThread ?? liveThread)?.pinned === true}
      canPinSplit={canPinSplit}
      backButton={backButton}
      locating={locating}
      configuration={thread && meta ? (
        <SurfaceErrorBoundary resetKey={threadId}>
          <Suspense fallback={
            <div className="dokod-home-task-detail__config-bar flex items-center">
              <InlineLoadingSkeleton className="h-[26px] w-32" delayMs={0} />
            </div>
          }>
            <LazyTaskDetailConfiguration.Component
              meta={meta}
              settings={settings}
              thread={thread}
              archived={archived}
              running={runActive}
              modelPickerRequested={modelPickerRequested}
              onConsumeModelPickerRequest={onConsumeModelPickerRequest}
              onSwitchComputer={
                onSwitchComputer
                  ? () => onSwitchComputer(thread.id, threadLabel(thread))
                  : undefined
              }
              onPreviewSwitchComputer={(trigger) =>
                onPreviewSwitchComputer?.(thread.id, threadLabel(thread), trigger)
              }
            />
          </Suspense>
        </SurfaceErrorBoundary>
      ) : null}
      onLocateInConversation={onLocateInConversation}
      onHandoffTask={onHandoffTask}
      onTogglePinned={onTogglePinned}
      onToggleArchive={onToggleArchive}
      onClose={onClose}
    />
  );
}

function TaskDetailHeaderView({
  thread,
  status,
  archived,
  composerShown,
  pinned,
  canPinSplit,
  backButton,
  locating = false,
  configuration,
  onLocateInConversation,
  onHandoffTask,
  onTogglePinned,
  onToggleArchive,
  onClose,
}: {
  thread: Thread | undefined;
  status: HomeTaskStatus;
  archived: boolean;
  composerShown: boolean;
  pinned: boolean;
  canPinSplit: boolean;
  backButton?: ReactNode;
  locating?: boolean;
  configuration: ReactNode;
  onLocateInConversation?(threadId: string): void;
  onHandoffTask(threadId: string, title: string): void;
  onTogglePinned(): void;
  onToggleArchive(): void;
  onClose(): void;
}) {
  const { t } = useDokodI18n();
  const { detailDrawerPinned, toggleDetailDrawerPinned } = useWorkbenchShell();
  const needsYou = useNeedsYouTasks();
  const title = thread ? threadLabel(thread) : t("assistant.layout.sideThreadFallbackTitle");
  const heading = <h3 className="dokod-home-task-detail__title">{title}</h3>;
  const locateLabel = locating
    ? t("assistant.tasksRail.actions.locating")
    : t("assistant.tasksRail.actions.locateInChat");
  const isGuestReadOnly = thread?.readOnlyReason === "guest_conversation";
  const canArchive = thread && canQuickArchiveHomeTask(thread, status, archived);

  return (
    <>
      <div className="dokod-home-task-detail__head">
        <div className="dokod-home-task-detail__head-inner">
          <div className="dokod-home-task-detail__head-left">
            {backButton}
            <TaskStatusIcon status={splitWaitingStatus(status, thread?.id, needsYou)} />
            <OverflowTooltip label={title}>
              {backButton ? heading : <DrawerTitle asChild>{heading}</DrawerTitle>}
            </OverflowTooltip>
            {status === "stopping" || status === "stopped" ? (
              <StatusBadge
                tone="idle"
                size="sm"
                label={t(`assistant.tasksRail.status.${status}`)}
                data-status={status}
              />
            ) : null}
            {!backButton && <DrawerDescription className="sr-only">{title}</DrawerDescription>}
          </div>
          <div className="dokod-home-task-detail__head-actions">
            {onLocateInConversation && thread?.id ? (
              <QuickTooltip label={locateLabel}>
                <BareIconButton
                  sound={false}
                  disabled={locating}
                  aria-busy={locating}
                  aria-label={locateLabel}
                  data-testid="task-detail-locate"
                  title=""
                  onClick={() => onLocateInConversation(thread.id)}
                >
                  {locating ? <Spinner size={14} /> : <LocateCrosshairLinedIcon aria-hidden size={15} />}
                </BareIconButton>
              </QuickTooltip>
            ) : null}
            <DropdownMenu modal={false}>
              <QuickTooltip label={t("assistant.inbox.moreAria")}>
                <DropdownMenuTrigger asChild>
                  <BareIconButton
                    aria-label={t("assistant.inbox.moreAria")}
                    title=""
                  >
                    <MoreHorizontalIcon aria-hidden size={15} />
                  </BareIconButton>
                </DropdownMenuTrigger>
              </QuickTooltip>
              <DropdownMenuContent align="end" className="min-w-[176px] p-1">
                {thread?.id && !composerShown && !isGuestReadOnly ? (
                  <DropdownMenuItem onSelect={() => onHandoffTask(thread.id, title)}>
                    <SendToChatLinedIcon aria-hidden size={14} />
                    <span>{t("assistant.inbox.handoffAction")}</span>
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem onSelect={onTogglePinned}>
                  <PinIcon
                    aria-hidden
                    size={14}
                    className={pinned ? "text-[var(--brand-ink)]" : undefined}
                  />
                  <span>
                    {pinned
                      ? t("agent.tasks.actions.unpin")
                      : t("agent.tasks.actions.pin")}
                  </span>
                </DropdownMenuItem>
                {thread?.id ? (
                  <DropdownMenuItem
                    onSelect={() => {
                      const url = `${window.location.origin}/tasks?thread=${encodeURIComponent(thread.id)}`;
                      void copyTextToClipboard(url).then((ok) => {
                        if (ok) {
                          playUiSound("tick");
                          toast.success(t("assistant.tasksRail.toast.threadLinkCopied"));
                        } else {
                          toast.error(t("assistant.tasksRail.toast.copyThreadLinkFailed"));
                        }
                      });
                    }}
                  >
                    <CopyIcon aria-hidden size={14} />
                    <span>{t("assistant.tasksRail.actions.copyThreadLink")}</span>
                  </DropdownMenuItem>
                ) : null}
                {canArchive ? <DropdownMenuSeparator /> : null}
                {canArchive ? (
                  <DropdownMenuItem onSelect={onToggleArchive}>
                    {archived ? (
                      <ArchiveRestoreLinedIcon aria-hidden size={14} />
                    ) : (
                      <CheckAllLinedIcon aria-hidden size={14} />
                    )}
                    <span>
                      {archived
                        ? t("assistant.tasksRail.actions.unarchive")
                        : t("assistant.tasksRail.actions.archive")}
                    </span>
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
            <span aria-hidden className="mx-0.5 h-4 w-px bg-[var(--border-1)]" />
            {canPinSplit ? (
              <QuickTooltip label={t(detailDrawerPinned ? "assistant.inbox.unpinSplit" : "assistant.inbox.pinSplit")}>
                <BareIconButton
                  aria-label={t(detailDrawerPinned ? "assistant.inbox.unpinSplit" : "assistant.inbox.pinSplit")}
                  aria-pressed={detailDrawerPinned}
                  title=""
                  className={
                    detailDrawerPinned
                      ? "rounded-full bg-[var(--nav-active-bg)] text-[var(--text-primary-strong,var(--text-primary))] hover:bg-[var(--nav-active-bg)]"
                      : undefined
                  }
                  onClick={toggleDetailDrawerPinned}
                >
                  <SplitDockLinedIcon aria-hidden size={15} />
                </BareIconButton>
              </QuickTooltip>
            ) : null}
            <QuickTooltip label={t("common.actions.collapse")}>
              <BareIconButton
                aria-label={t("assistant.layout.collapseRail", {
                  label: t("assistant.tasksRail.title"),
                })}
                title=""
                onClick={onClose}
              >
                <CollapseLinedIcon aria-hidden size={15} />
              </BareIconButton>
            </QuickTooltip>
          </div>
        </div>
      </div>

      {configuration}
    </>
  );
}
