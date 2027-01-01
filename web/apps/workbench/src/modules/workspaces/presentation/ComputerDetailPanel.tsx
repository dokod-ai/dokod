import "../../agent/presentation/environment.css";
import { useEffect, useState } from "react";
import { useService } from "@dokod/infra/di";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { DrawerDescription, DrawerHeader, DrawerTitle } from "@dokod/ui-system/components/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CollapseLinedIcon,
  DeleteIcon,
  FolderContentsLinedIcon,
  HealthIcon,
  MoreHorizontalIcon,
  RecentLinedIcon,
  RefreshIcon,
  SuccessLinedIcon,
  TaskIcon,
  TerminalLinedIcon,
  TodoLinedIcon,
  ViewListLinedIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { formatLocaleDateTime, useDokodI18n } from "../../../i18n";
import { AgentTileAvatar } from "../../../shared/chat/agentArtwork";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useSlidingIndicator } from "../../../shared/useSlidingIndicator";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { ArchiveHistoryIcon } from "../../../shared/WorkbenchSurfaceIcons";
import { IAgentWorkbench } from "../../agent/contract";
import { agentDisplayName } from "../../agent-management/contract";
import { PanelPinButton } from "../../companion-sidebar/presentation/PanelPinButton";
import { IComputerDirectory, isLocalComputer, type LocalConnectionPath } from "../../computer-directory/contract";
import {
  IWorkspaceCatalog,
  type Computer,
  type IComputerView,
  type WorkspaceDetail as WorkspaceDetailState,
  type WorkspaceFiles as WorkspaceFilesState,
  type WorkspaceTab,
  type WorkspaceTelemetryHistory,
  type WorkspaceTerminal as WorkspaceTerminalState,
} from "../contract";
import type { WorkspaceMetrics } from "../domain/metrics";
import {
  workspaceCapacityLabel,
  workspaceDetailTabs,
  workspacePlatformLabel,
  workspaceStatusLabel,
  workspaceTaskStatusLabel,
  type WorkspaceTask,
} from "../domain/workspace";
import { useDiskResizeFor } from "./ComputerDiskResize";
import { DetailHeader, workspaceStatusDot } from "./DetailHeader";
import { WorkspaceLocationIcon, type WorkspaceDiskResize } from "./WorkspaceCard";
import { WorkspaceFileBrowser, WorkspaceTerminalPanel } from "./WorkspaceExecution";
import { WorkspaceStatus } from "./WorkspaceStatus";
import { WorkspaceUsage } from "./WorkspaceUsage";

function WorkspaceTaskStatusBadge({
  status,
  runState,
}: Pick<WorkspaceTask, "status" | "runState">) {
  useDokodI18n();
  const label = workspaceTaskStatusLabel({ status, runState });
  const isClosed = status === "closed";
  // Lifecycle states other than open and closed take precedence over the Run.
  const lifecycleOnly = status !== "open" && !isClosed;
  const isFailed =
    !isClosed && !lifecycleOnly && runState === "failed";
  const isCompleted =
    !isClosed &&
    !lifecycleOnly &&
    runState === "completed";
  const isActive =
    !isClosed &&
    !lifecycleOnly &&
    (runState === "running" ||
      runState === "pending" ||
      runState === "cancel_requested");
  const tone = isFailed
    ? "danger"
    : isCompleted
      ? "success"
      : isActive
        ? "brand"
        : isClosed
          ? "disabled"
          : undefined;
  const Icon = isCompleted
    ? SuccessLinedIcon
    : isClosed
      ? ArchiveHistoryIcon
      : isFailed
        ? WarningLinedIcon
        : isActive
          ? RecentLinedIcon
          : TodoLinedIcon;
  return (
    <span className="dokod-drawer-pill" data-tone={tone}>
      <Icon aria-hidden size={12} />
      <span>{label}</span>
    </span>
  );
}

const workspaceTabIcons = {
  tasks: RecentLinedIcon,
  status: HealthIcon,
  usage: ViewListLinedIcon,
  files: FolderContentsLinedIcon,
  terminal: TerminalLinedIcon,
} satisfies Record<WorkspaceTab, typeof TaskIcon>;

/**
 * One computer's header, tabs and content. The Computers & Agents page shows it
 * in its drawer and the assistant page in the companion sidebar; each passes the
 * view it owns, so neither moves the other.
 */
export function ComputerDetailPanel({
  computer,
  displayName: title,
  view,
  inDrawer = false,
  layoutKey = "",
  deleteDisabled,
  onSelectTab,
  onDelete,
  onBack,
  onClose,
  onAskAssistant,
}: {
  computer: Computer;
  displayName: string;
  view: IComputerView;
  /** Names the surrounding Drawer with this header. */
  inDrawer?: boolean;
  /** Changes when the container's layout moves the tabs. */
  layoutKey?: string;
  deleteDisabled: boolean;
  onSelectTab(tab: WorkspaceTab): void;
  onDelete(): void;
  onBack?(): void;
  onClose(): void;
  onAskAssistant?(prompt: string): void;
}) {
  const { t } = useDokodI18n();
  const catalog = useService(IWorkspaceCatalog);
  const directory = useService(IComputerDirectory);
  const shared = usePaneSnapshot(catalog.store);
  const directoryState = usePaneSnapshot(directory.store);
  const state = usePaneSnapshot(view.store);
  const diskResizeFor = useDiskResizeFor();
  const tabs = workspaceDetailTabs(computer.kind);
  const local = isLocalComputer(computer.kind);
  const current = state.detail.computerId === computer.computerId;
  const shownTab = tabs.includes(state.view.tab) && (!local || current) ? state.view.tab : tabs[0];
  const localMac =
    local &&
    directoryState.localMac?.phase === "started" &&
    directoryState.localMac.computerId === computer.computerId
      ? directory.localMac
      : undefined;
  useEffect(() => {
    if (!localMac || shownTab !== "status") return;
    const syncPath = () => {
      void localMac.refreshConnectionPath();
    };
    syncPath();
    window.addEventListener("focus", syncPath);
    return () => {
      window.removeEventListener("focus", syncPath);
    };
  }, [localMac, shownTab]);
  const taskCount = current ? state.detail.tasks.items.length : 0;
  const tabIndicator = useSlidingIndicator(shownTab, `${layoutKey}|${taskCount}`);
  const tone = workspaceStatusDot(computer.status);
  const statusText =
    local && computer.status === "ready"
      ? t("workspaces.common.online")
      : workspaceStatusLabel(computer.status);
  const metrics = shared.cardMetrics[computer.computerId];
  const capacity = workspaceCapacityLabel(computer, metrics?.available ? metrics.observation : undefined);
  const platformLabel = workspacePlatformLabel(computer.platform);
  const specLine = [
    ...(platformLabel ? [platformLabel] : []),
    ...(capacity ? capacity.split(/[,，]\s*/) : []),
  ].join("  ");
  const diskResize = diskResizeFor(computer);
  // Refreshes what is on screen; the files stay in the directory they show.
  const showsFiles = shownTab === "files" && state.files.computerId === computer.computerId && Boolean(state.files.path);
  const refreshing =
    shownTab === "files"
      ? showsFiles && (state.files.phase === "loading" || state.files.waking)
      : shownTab === "status"
        ? state.detail.metrics.phase === "loading" || state.detail.metrics.refreshing || Boolean(diskResize?.pendingMib)
        : shownTab === "usage"
          ? state.detail.usage.phase === "loading" || state.detail.usage.refreshing
          : state.detail.tasks.phase === "loading" || state.detail.tasks.refreshing;
  const refresh = () => {
    if (showsFiles) view.refreshFiles();
    else view.inspect(computer.computerId);
    if (localMac && shownTab === "status") void localMac.refreshConnectionPath();
  };
  const specification = specLine ? (
    <p className="m-0 mt-0.5 truncate font-mono text-[11.5px] leading-4 tabular-nums text-[var(--text-tertiary)]">
      {specLine}
    </p>
  ) : (
    <span className="sr-only">{statusText}</span>
  );

  return (
    <>
      <DrawerHeader className="dokod-detail-drawer__header">
        <div className="flex min-w-0 items-center gap-3">
          {onBack ? (
            <QuickTooltip label={t("workspaces.preview.backPreviousTitle")}>
              <BareIconButton
                aria-label={t("workspaces.preview.backPreviousAria")}
                title=""
                className="shrink-0"
                onClick={onBack}
              >
                <ArrowLeftIcon aria-hidden size={15} />
              </BareIconButton>
            </QuickTooltip>
          ) : null}
          <WorkspaceLocationIcon local={local} />
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
              {inDrawer ? (
                <DrawerTitle className="truncate type-body-strong">{title}</DrawerTitle>
              ) : (
                <h2 className="m-0 truncate type-body-strong text-foreground">{title}</h2>
              )}
              <span className="inline-flex shrink-0 items-center gap-1.5 type-meta text-[var(--text-secondary)]">
                <StatusDot tone={tone} size="xs" />
                <span>{statusText}</span>
              </span>
              {shownTab !== "terminal" ? (
                <QuickTooltip label={t("workspaces.metrics.refresh")}>
                  <BareIconButton
                    size="sm"
                    aria-label={t("workspaces.metrics.refresh")}
                    title=""
                    className="-ms-1.5 -my-0.5 shrink-0"
                    disabled={refreshing}
                    onClick={refresh}
                  >
                    <RefreshIcon
                      aria-hidden
                      size={14}
                      className={refreshing ? "animate-spin motion-reduce:animate-none" : undefined}
                    />
                  </BareIconButton>
                </QuickTooltip>
              ) : null}
            </div>
            {inDrawer ? <DrawerDescription asChild>{specification}</DrawerDescription> : specification}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <DropdownMenu modal={false}>
            <QuickTooltip label={t("common.actions.more")}>
              <DropdownMenuTrigger asChild>
                <BareIconButton
                  aria-label={t("workspaces.card.moreActionsAria", { name: title })}
                  title=""
                >
                  <MoreHorizontalIcon aria-hidden size={15} />
                </BareIconButton>
              </DropdownMenuTrigger>
            </QuickTooltip>
            <DropdownMenuContent align="end" className="min-w-[164px] p-1">
              <DropdownMenuItem
                variant="destructive"
                disabled={deleteDisabled}
                onSelect={onDelete}
              >
                <DeleteIcon aria-hidden size={14} />
                <span>{t("workspaces.card.delete")}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <span aria-hidden className="mx-0.5 h-4 w-px bg-[var(--border-1)]" />
          <PanelPinButton />
          <QuickTooltip label={t("common.actions.collapse")}>
            <BareIconButton
              aria-label={t("workspaces.page.drawerCloseAria", { name: title })}
              title=""
              sound="off"
              onClick={onClose}
            >
              <CollapseLinedIcon aria-hidden size={15} />
            </BareIconButton>
          </QuickTooltip>
        </div>
      </DrawerHeader>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <DetailHeader
          failure={
            computer.failureCode === "WORKSPACE_REGION_NO_CAPACITY"
              ? t("common.workRegion.noCapacity")
              : computer.failureCode || undefined
          }
        />
        <div
          ref={tabIndicator.containerRef}
          className="dokod-ws-tabs"
          role="tablist"
          aria-label={t("workspaces.page.tabsAria")}
          data-has-indicator={tabIndicator.style ? "true" : undefined}
        >
          {tabIndicator.style ? (
            <span
              aria-hidden="true"
              className="dokod-ws-tabs-indicator dokod-sliding-indicator"
              data-animated={tabIndicator.animated ? "true" : undefined}
              style={tabIndicator.style}
            />
          ) : null}
          {tabs.map((tab) => {
            const selected = shownTab === tab;
            const Icon = workspaceTabIcons[tab];
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={selected}
                data-active={selected ? "true" : undefined}
                data-indicator-key={tab}
                className="dokod-ws-tab"
                onClick={() => onSelectTab(tab)}
              >
                <Icon aria-hidden size={14} />
                <span>{t(`workspaces.page.tabs.${tab}`)}</span>
                {tab === "tasks" && taskCount > 0 ? (
                  <span className="dokod-ws-tab__count">
                    <RollingNumber value={taskCount} identityKey={computer.computerId} />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <WorkspaceDetail
          key={computer.computerId}
          workspace={computer}
          displayName={title}
          tab={shownTab}
          detail={state.detail}
          cardMetrics={metrics}
          metricsHistory={shared.cardMetricsHistory[computer.computerId]}
          connectionPath={localMac ? directoryState.localMac?.connectionPath : undefined}
          files={state.files}
          terminal={shared.terminal}
          diskResize={diskResize}
          onLoadOlderTasks={() => view.loadOlderTasks()}
          onLoadOlderUsage={() => view.loadOlderUsage()}
          onWakeFiles={() =>
            void view.wakeFiles(computer.computerId, state.files.path)
          }
          onRefreshFiles={() => view.refreshFiles()}
          onNavigateFiles={(nextPath) =>
            view.showFiles(computer.computerId, nextPath)
          }
          onConnectTerminal={() =>
            void catalog.connectTerminal(computer.computerId)
          }
          onRetry={() => view.inspect(computer.computerId)}
          onAskAssistant={onAskAssistant}
        />
      </div>
    </>
  );
}

type ReadonlyDetail = DeepReadonly<WorkspaceDetailState>;

type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

function WorkspaceDetail({
  workspace,
  displayName,
  tab,
  detail,
  cardMetrics,
  metricsHistory,
  connectionPath,
  files,
  terminal,
  diskResize,
  onWakeFiles,
  onRefreshFiles,
  onNavigateFiles,
  onConnectTerminal,
  onLoadOlderTasks,
  onLoadOlderUsage,
  onRetry,
  onAskAssistant,
}: {
  workspace: Computer;
  displayName: string;
  tab: WorkspaceTab;
  detail: ReadonlyDetail;
  cardMetrics?: WorkspaceMetrics;
  metricsHistory?: WorkspaceTelemetryHistory;
  connectionPath?: LocalConnectionPath;
  files: DeepReadonly<WorkspaceFilesState>;
  terminal: DeepReadonly<WorkspaceTerminalState>;
  diskResize?: WorkspaceDiskResize;
  onWakeFiles(): void;
  onRefreshFiles(): void;
  onNavigateFiles(nextPath: string): void;
  onConnectTerminal(): void;
  onLoadOlderTasks(): void;
  onLoadOlderUsage(): void;
  onRetry(): void;
  onAskAssistant?(prompt: string): void;
}) {
  const { t } = useDokodI18n();
  const local = isLocalComputer(workspace.kind);
  const [fileQuery, setFileQuery] = useState("");
  const currentFilePath = files.computerId === workspace.computerId && files.path ? files.path : "";
  useEffect(() => {
    setFileQuery("");
  }, [workspace.computerId, currentFilePath]);
  return (
    <section aria-label={displayName} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        role="tabpanel"
        aria-label={t(`workspaces.page.tabs.${tab}`)}
        className={
          tab === "files" || tab === "terminal"
            ? "dokod-environment-content dokod-workspace-execution px-6 py-5"
            : "dokod-environment-content px-6 py-5"
        }
      >
        {tab === "tasks" ? (
          <TaskList
            phase={detail.tasks.phase}
            error={detail.tasks.error}
            olderError={detail.tasks.olderError}
            refreshing={detail.tasks.refreshing}
            cursor={detail.tasks.cursor}
            items={detail.tasks.items}
            onRetry={onRetry}
            onLoadOlder={onLoadOlderTasks}
          />
        ) : tab === "usage" ? (
          <WorkspaceUsage usage={detail.usage} onRefresh={onRetry} onLoadOlder={onLoadOlderUsage} />
        ) : tab === "status" ? (
          <WorkspaceStatus
            workspace={workspace}
            displayName={displayName}
            state={detail.metrics}
            cardMetrics={cardMetrics}
            metricsHistory={metricsHistory}
            connectionPath={connectionPath}
            diskResize={diskResize}
            onAskAssistant={onAskAssistant}
          />
        ) : tab === "files" ? (
          <WorkspaceFileBrowser
            workspace={workspace}
            files={files}
            path={currentFilePath || undefined}
            query={fileQuery}
            onQueryChange={setFileQuery}
            onWake={onWakeFiles}
            onRefresh={onRefreshFiles}
            onNavigatePath={onNavigateFiles}
          />
        ) : null}
        {!local ? <WorkspaceTerminalPanel
          active={tab === "terminal"}
          workspace={workspace}
          terminal={terminal}
          onConnect={onConnectTerminal}
        /> : null}
      </div>
    </section>
  );
}

function ObservationMessage({
  phase,
  error,
  empty,
  onRetry,
}: {
  phase: "idle" | "loading" | "ready" | "error";
  error: string;
  empty: string;
  onRetry(): void;
}) {
  const { t } = useDokodI18n();
  if (phase === "loading" || phase === "idle") {
    return (
      <PanelLoadingSkeleton label={t("workspaces.page.tasks.loading")} className="max-w-sm" rows={2} />
    );
  }
  if (error) {
    return (
      <p role="alert" className="m-0 type-small">
        {error}
        <Button variant="ghost" size="sm" className="ml-2" onClick={onRetry}>
          {t("workspaces.page.retry")}
        </Button>
      </p>
    );
  }
  if (phase === "ready") {
    return (
      <p className="m-0 type-small text-[var(--text-secondary)]">{empty}</p>
    );
  }
  return null;
}

function TaskList({
  phase,
  error,
  olderError,
  refreshing,
  cursor,
  items,
  onRetry,
  onLoadOlder,
}: {
  phase: ReadonlyDetail["tasks"]["phase"];
  error: string;
  olderError: string;
  refreshing: boolean;
  cursor: string;
  items: ReadonlyDetail["tasks"]["items"];
  onRetry(): void;
  onLoadOlder(): void;
}) {
  const { t, locale } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const { threadsById } = usePaneSnapshot(workbench.store);
  if (!items.length) {
    if (phase === "ready" && !error) {
      return (
        <div className="dokod-ws-empty-card">
          <span className="dokod-ws-empty-card__icon" aria-hidden="true">
            <RecentLinedIcon size={18} />
          </span>
          <div className="type-small-strong text-[var(--text-primary)]">
            {t("workspaces.page.tasks.empty")}
          </div>
          <p className="m-0 max-w-sm type-meta text-[var(--text-tertiary)]">
            {t("workspaces.page.tasks.emptyHint")}
          </p>
        </div>
      );
    }
    return (
      <ObservationMessage
        phase={phase}
        error={error}
        empty={t("workspaces.page.tasks.empty")}
        onRetry={onRetry}
      />
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="dokod-drawer-sec-head">
        <span className="dokod-drawer-sec-title">
          {t("workspaces.page.tabs.tasks")}
        </span>
      </div>
      {error ? (
        <ObservationMessage
          phase="error"
          error={error}
          empty=""
          onRetry={onRetry}
        />
      ) : null}
      <ul aria-label={t("workspaces.page.tasks.listAria")} className="m-0 flex list-none flex-col gap-2 p-0">
        {items.map((task) => {
          const thread = threadsById[task.id];
          const agentKey = thread?.agentKey ?? task.agentKey ?? "";
          const title = thread?.title?.trim() || task.title;
          const agentLabel = agentKey ? agentDisplayName(agentKey) : "";
          const timestamp = task.createdAt
            ? formatLocaleDateTime(
                task.createdAt,
                { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false },
                locale,
              )
            : "";
          return (
            <li key={task.id}>
              <button
                type="button"
                className="dokod-workspace-task-card w-full text-left"
                aria-label={t("workspaces.page.tasks.openTaskAria", { title })}
                onMouseEnter={() => workbench.prefetchThread(task.id)}
                onFocus={() => workbench.prefetchThread(task.id)}
                onPointerDown={() => workbench.prefetchThread(task.id)}
                onClick={() => void workbench.openById(task.id)}
              >
                <span className="flex min-w-0 flex-1 items-center gap-3">
                  {agentKey ? (
                    <AgentTileAvatar agentKey={agentKey} label={agentLabel} size={30} />
                  ) : (
                    <span className="dokod-workspace-task-card__icon" aria-hidden="true">
                      <TaskIcon size={16} aria-hidden="true" className="shrink-0 text-[var(--text-primary)]" />
                    </span>
                  )}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <OverflowTooltip label={title}>
                      <span className="truncate type-small font-medium text-[var(--text-primary)]">
                        {title}
                      </span>
                    </OverflowTooltip>
                    {agentLabel || timestamp ? (
                      <span className="mt-0.5 flex flex-wrap items-center gap-2.5 type-meta text-[var(--text-tertiary)]">
                        {agentLabel ? <span>{agentLabel}</span> : null}
                        {timestamp ? (
                          <time dateTime={task.createdAt} className="tabular-nums">
                            {timestamp}
                          </time>
                        ) : null}
                      </span>
                    ) : null}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <WorkspaceTaskStatusBadge
                    status={thread?.status ?? task.status}
                    runState={thread?.currentRunState ?? task.runState}
                  />
                  <ArrowRightIcon
                    aria-hidden
                    size={14}
                    className="dokod-workspace-task-card__arrow"
                  />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {cursor ? (
        <div className="mt-1">
          {olderError ? <div role="alert" className="mb-1.5 type-small text-[var(--state-danger)]">{olderError}</div> : null}
          <Button
            className="w-full"
            size="sm"
            variant="ghost"
            disabled={refreshing}
            onClick={onLoadOlder}
          >
            {olderError ? t("workspaces.page.retry") : t("workspaces.usage.older")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

