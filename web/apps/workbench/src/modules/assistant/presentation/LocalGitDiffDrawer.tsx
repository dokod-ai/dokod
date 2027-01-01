import "./inboxDetailDrawer.css";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { Drawer, DrawerContent } from "@dokod/ui-system/components/drawer";
import { SearchInput } from "@dokod/ui-system/components/search-input";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { Spinner } from "@dokod/ui-system/components/spinner";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  FileCodeIcon,
  FileIcon,
  FolderFailedIcon,
  FolderIcon,
  GitCommitHorizontalIcon,
  ImageFileIcon,
  PlayIcon,
  RefreshIcon,
  SuccessLinedIcon,
  ViewListLinedIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import {
  RIGHT_PANEL_MAIN_HARD_MIN_WIDTH,
  RIGHT_PANEL_MAX_VIEWPORT_RATIO,
  RIGHT_PANEL_TIERS,
  resolveRightPanelSplitDefaultWidth,
} from "../../../shared/companionLayoutGeometry";
import { requestWorkspaceSpotlight } from "../../../shared/workspaceSpotlight";
import { IAgentWorkbench, type WorkbenchLocation } from "../../agent/contract";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { IDriveItemViewer } from "../../drive/contract";
import { IWorkspaceLiveThreads } from "../../workspaces/contract";
import { useSplitDrawerEdgeMotion, useWorkbenchShell } from "../../workbench-shell/presentation";
import {
  IAssistantInbox,
  ILocalGitDiffDrawer,
  IPullRequestViewerService,
  type LocalGitDiffTarget,
  type LocalGitFileDiffEntry,
} from "../contract";
import {
  extractUnifiedGitPatch,
  resolveLiveLocalGitDiffTarget,
  splitRelativeFilePath,
  type LocalGitFileEntry,
} from "../domain/local-git-diff";
import { ResizableDrawerHandle, useResizableDrawerWidth } from "../../../shared/ResizableDrawerHandle";
import { UnifiedDiff } from "./InboxPullRequestFiles";
import { isLocalComputer } from "../../computer-directory/contract";
import { LocalGitDiffDrawerHeader } from "./LocalGitDiffDrawerHeader";
import { LocalGitDiffPaneHeader } from "./LocalGitDiffPaneHeader";
import { LocalGitFileList } from "./LocalGitFileList";
import { useLocalGitFileBrowser } from "./useLocalGitFileBrowser";

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i;

function LocalGitStatePlate({
  icon,
  title,
  description,
  error,
  actions,
  role = "status",
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly description?: string;
  readonly error?: string;
  readonly actions?: ReactNode;
  readonly role?: "status" | "alert";
}) {
  return (
    <div className="dokod-git-state-stage">
      <div className="dokod-git-state-card" role={role}>
        <div className="dokod-git-state-icon" aria-hidden="true">
          {icon}
        </div>
        <div className="dokod-git-state-copy">
          <p className="dokod-git-state-title">{title}</p>
          {description ? <p className="dokod-git-state-desc">{description}</p> : null}
          {error ? (
            <p className="dokod-git-state-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        {actions ? <div className="dokod-git-state-actions">{actions}</div> : null}
      </div>
    </div>
  );
}

function LocalGitLoadingSkeleton({ label }: { readonly label: string }) {
  return (
    <div className="dokod-git-skeleton" role="status" aria-busy="true" aria-label={label}>
      <div className="dokod-git-skeleton-bar">
        <Skeleton className="h-7 w-44 rounded-[var(--radius-input)]" />
        <Skeleton className="h-7 w-24 rounded-[var(--radius-row)]" />
      </div>
      <div className="dokod-git-skeleton-workspace">
        <div className="dokod-git-skeleton-list">
          {["72%", "58%", "84%", "64%", "50%"].map((width, index) => (
            <div key={index} className="dokod-git-skeleton-row">
              <Skeleton className="size-[18px] shrink-0 rounded-[var(--radius-badge)]" />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Skeleton className="h-3 rounded" style={{ width }} />
                <Skeleton className="h-2.5 w-2/3 rounded opacity-65" />
              </div>
            </div>
          ))}
        </div>
        <div className="dokod-git-skeleton-diff">
          <div className="dokod-git-skeleton-diff-head">
            <Skeleton className="h-3.5 w-52 rounded" />
            <Skeleton className="h-3.5 w-16 rounded" />
          </div>
          <div className="dokod-git-skeleton-code">
            {["42%", "76%", "64%", "88%", "52%", "70%", "46%", "80%"].map((width, index) => (
              <Skeleton key={index} className="h-3 rounded" style={{ width }} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function LocalGitFileDiffCanvas({
  file,
  entry,
  resetKey,
  wrapped = false,
  onRetry,
}: {
  readonly file: LocalGitFileEntry;
  readonly entry: LocalGitFileDiffEntry | undefined;
  readonly resetKey: string;
  readonly wrapped?: boolean;
  readonly onRetry: () => void;
}) {
  const { t } = useDokodI18n();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fileDiffLoading = !entry || entry.status === "loading";
  const showFileDiffSkeleton = useDelayedLoading(fileDiffLoading, 120);

  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTop = 0;
    node.scrollLeft = 0;
  }, [file.absolutePath, resetKey]);

  if (fileDiffLoading) {
    if (!showFileDiffSkeleton) return null;
    return (
      <div
        className="dokod-git-diff-loading"
        role="status"
        aria-busy="true"
        aria-label={t("assistant.localGitDiff.loadingFileDiff")}
      >
        {["38%", "74%", "62%", "85%", "48%", "68%", "55%"].map((width, index) => (
          <Skeleton key={index} className="h-3.5 rounded" style={{ width }} />
        ))}
      </div>
    );
  }

  if (entry.status === "error") {
    return (
      <LocalGitStatePlate
        role="alert"
        icon={<WarningLinedIcon size={17} />}
        title={t("assistant.localGitDiff.errors.fileDiffFailed")}
        description={entry.error || undefined}
        actions={
          <Button size="xs" variant="outline" onClick={onRetry}>
            <RefreshIcon aria-hidden size={12.5} />
            {t("common.actions.retry")}
          </Button>
        }
      />
    );
  }

  const parsed = extractUnifiedGitPatch(entry.diff);
  if (parsed.kind === "binary") {
    const isImage = IMAGE_EXT_RE.test(file.relativePath);
    return (
      <LocalGitStatePlate
        icon={isImage ? <ImageFileIcon size={17} /> : <FileIcon size={17} />}
        title={t("assistant.inbox.pullRequestDetail.diffBinaryOrOmitted")}
        description={file.relativePath}
      />
    );
  }

  if (parsed.kind === "empty") {
    return (
      <LocalGitStatePlate
        icon={<FileCodeIcon size={17} />}
        title={t("assistant.localGitDiff.noLineDiff")}
        description={file.relativePath}
      />
    );
  }

  return (
    <div ref={scrollRef} className="dokod-git-diff-scroll">
      <UnifiedDiff path={file.relativePath} patch={parsed.patch} variant="flush" wrapped={wrapped} />
      {entry.truncated ? (
        <p className="dokod-git-diff-truncated" role="status">
          {t("assistant.localGitDiff.diffTruncated")}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Shared right-side read-only drawer for inspecting local branch working-tree
 * changes and unified diffs from TaskPeekCard.
 */
export function LocalGitDiffDrawer({
  onNavigateLocation,
}: {
  readonly onNavigateLocation?: (location: WorkbenchLocation) => void;
}) {
  const { t, locale } = useDokodI18n();
  const localGitDiff = useService(ILocalGitDiffDrawer);
  const inbox = useService(IAssistantInbox);
  const pullRequestViewer = useService(IPullRequestViewerService);
  const workbench = useService(IAgentWorkbench);
  const liveThreads = useService(IWorkspaceLiveThreads);
  const sidebar = useService(ICompanionSidebar);
  const driveViewer = useService(IDriveItemViewer);
  const state = useSnapshot(localGitDiff.store);
  const inboxState = useSnapshot(inbox.store);
  const prDrawerOpen = Boolean(useSnapshot(pullRequestViewer.store).active);
  const workbenchState = useSnapshot(workbench.store);
  const liveOverviewOpen = useSnapshot(liveThreads.store).open;
  const sidebarOpen = useSnapshot(sidebar.store).open;
  const driveViewerOpen = useSnapshot(driveViewer.store).open;
  const workbenchSurface = workbenchState.surface;
  const drawerId = useId();
  const contentRef = useRef<HTMLDivElement | null>(null);

  const [wrapped, setWrapped] = useState(false);

  const inboxActive = Boolean(inboxState.selectedId || prDrawerOpen || inboxState.preview);
  const taskDrawerActive = Boolean(workbenchState.taskDrawerThreadId);

  const [retainedTarget, setRetainedTarget] = useState<LocalGitDiffTarget | null>(state.target);
  useEffect(() => {
    if (state.open && state.target) {
      setRetainedTarget(state.target);
      return;
    }
    if (!state.open && retainedTarget) {
      const timer = window.setTimeout(() => setRetainedTarget(null), 550);
      return () => window.clearTimeout(timer);
    }
  }, [retainedTarget, state.open, state.target]);

  const {
    detailDrawerPinned,
    toggleDetailDrawerPinned,
    workbenchColumnWidth,
    detailSplitSlot,
    setActiveDetailDrawerWidth,
    setLiveDetailDrawerWidth,
  } = useWorkbenchShell();

  const diffTier = RIGHT_PANEL_TIERS["code-preview"];
  const splitAvailableWidth =
    workbenchSurface === "home" && workbenchColumnWidth > 0
      ? Math.max(0, workbenchColumnWidth - RIGHT_PANEL_MAIN_HARD_MIN_WIDTH)
      : 0;
  const canPinSplit = splitAvailableWidth >= diffTier.minWidth;
  const maxSplitWidth = detailDrawerPinned ? splitAvailableWidth : 0;
  const canSplit = maxSplitWidth >= diffTier.minWidth && Boolean(detailSplitSlot);
  const splitEdge = useSplitDrawerEdgeMotion({
    open: state.open,
    canSplit,
    hasOtherRightPane: inboxActive || taskDrawerActive || liveOverviewOpen || sidebarOpen,
  });

  const handleLiveWidthChange = useCallback(
    (nextWidth: number | null) => {
      setLiveDetailDrawerWidth(canSplit ? nextWidth : null);
    },
    [canSplit, setLiveDetailDrawerWidth],
  );

  const responsiveDefaultWidth = canPinSplit
    ? resolveRightPanelSplitDefaultWidth("code-preview", workbenchColumnWidth)
    : diffTier.overlayDefaultWidth;

  const drawerSize = useResizableDrawerWidth({
    storageKey: diffTier.storageKey,
    defaultWidth: diffTier.overlayDefaultWidth,
    minWidth: diffTier.minWidth,
    maxViewportRatio: RIGHT_PANEL_MAX_VIEWPORT_RATIO,
    responsiveDefaultWidth,
    maxWidthOverride: canSplit ? maxSplitWidth : undefined,
    onLiveWidthChange: handleLiveWidthChange,
  });

  useLayoutEffect(() => {
    if (!state.open || !canSplit) return;
    setActiveDetailDrawerWidth(drawerSize.width, "local-git-diff");
    return () => {
      setActiveDetailDrawerWidth(0, "local-git-diff");
      setLiveDetailDrawerWidth(null);
    };
  }, [canSplit, drawerSize.width, setActiveDetailDrawerWidth, setLiveDetailDrawerWidth, state.open]);

  const drawerRef = drawerSize.drawerRef;
  const setContentRef = useCallback(
    (node: HTMLDivElement | null) => {
      contentRef.current = node;
      drawerRef(node);
    },
    [drawerRef],
  );

  const baseTarget = state.open ? state.target : retainedTarget;
  const liveSummary = baseTarget?.threadId
    ? workbenchState.threadsById[baseTarget.threadId]?.gitSummary
    : undefined;
  const displayTarget = useMemo(
    () => resolveLiveLocalGitDiffTarget(baseTarget, liveSummary),
    [baseTarget, liveSummary],
  );
  const targetKey = baseTarget
    ? `${baseTarget.threadId}:${baseTarget.computerId}:${baseTarget.branch ?? ""}`
    : "";

  const {
    fileRowRefs,
    viewMode,
    setViewMode,
    filterQuery,
    setFilterQuery,
    normalizedFilter,
    fileTrayCollapsed,
    setFileTrayCollapsed,
    allFiles,
    visibleTreeNodes,
    visibleFiles,
    effectiveCollapsedDirs,
    navigableFiles,
    loadedFileStats,
    handleLoadFileDiff,
    activeFile,
    activeFileIndex,
    selectFile,
    stepFile,
    handleFileKeyDown,
    toggleDirectory,
  } = useLocalGitFileBrowser({ localGitDiff, state, locale, targetKey });

  const isLocal = Boolean(
    displayTarget &&
      (displayTarget.workspaceLocation === "local" ||
        isLocalComputer(state.computer?.kind ?? displayTarget.computerKind ?? "")),
  );
  const workspaceLabel =
    state.computer?.name?.trim() ||
    displayTarget?.workspaceLabel?.trim() ||
    t("assistant.localGitDiff.localBranch");

  const hasLineStats = Boolean(
    displayTarget && (displayTarget.additions > 0 || displayTarget.deletions > 0),
  );
  const displayedFileCount =
    state.phase === "ready" && state.entries.length > 0
      ? Math.max(displayTarget?.files ?? 0, state.entries.length)
      : (displayTarget?.files ?? 0);

  const hasCommittedBranchChanges = (displayTarget?.branchFiles ?? 0) > 0;
  const busy = state.phase === "loading" || state.phase === "waking" || state.refreshing;
  const showDrawerLoadingSkeleton = useDelayedLoading(state.open && state.phase === "loading", 120);

  const { copy: copyBranchFeedback } = useCopyFeedback({
    copiedLabel: t("assistant.tasksRail.toast.branchCopied"),
    failedLabel: t("assistant.tasksRail.toast.branchCopyFailed"),
  });

  const { copiedKey: copiedFilePath, copy: copyPathFeedback } = useCopyFeedback({
    copiedLabel: t("assistant.localGitDiff.pathCopied"),
    failedLabel: t("assistant.localGitDiff.pathCopyFailed"),
  });

  const handleCopyBranch = useCallback(
    async (branchName: string, anchor?: HTMLElement | null): Promise<boolean> => {
      const branch = branchName.trim();
      if (!branch) return false;
      return copyBranchFeedback(branch, {
        anchor,
        playSound: anchor == null,
      });
    },
    [copyBranchFeedback],
  );

  const handleCopyFilePath = useCallback(
    (relativePath: string, anchor: HTMLElement | null) => {
      if (!relativePath) return;
      void copyPathFeedback(relativePath, { key: relativePath, anchor });
    },
    [copyPathFeedback],
  );

  const handleOpenTaskDetail = useCallback(() => {
    const threadId = displayTarget?.threadId;
    if (!threadId) return;
    playUiSound("tick");
    localGitDiff.close();
    void workbench.openById(threadId, { forceDrawer: true });
  }, [displayTarget?.threadId, localGitDiff, workbench]);

  const handleOpenWorkspace = useCallback(() => {
    const computerId = displayTarget?.computerId;
    if (!computerId) return;
    playUiSound("tick");
    localGitDiff.close();
    requestWorkspaceSpotlight(computerId, { tab: "status" });
    const location = { surface: "workspaces", computerId, tab: "status" } as const;
    void workbench.restoreLocation(location).then(() => onNavigateLocation?.(location));
  }, [displayTarget?.computerId, localGitDiff, onNavigateLocation, workbench]);


  const viewSegments = useMemo(
    () => [
      {
        value: "flat" as const,
        label: t("assistant.localGitDiff.viewFlat"),
        icon: <ViewListLinedIcon aria-hidden size={12.5} />,
      },
      {
        value: "tree" as const,
        label: t("assistant.localGitDiff.viewTree"),
        icon: <FolderIcon aria-hidden size={12.5} />,
      },
    ],
    [t],
  );

  const closeLabel = t("assistant.layout.collapseRail", {
    label: t("assistant.localGitDiff.title"),
  });

  const activeFileParts = activeFile ? splitRelativeFilePath(activeFile.relativePath) : null;
  const activeFileStats = activeFile ? loadedFileStats.get(activeFile.absolutePath) : undefined;
  const activePathCopied = Boolean(activeFile && copiedFilePath === activeFile.relativePath);
  const footerRepoPath = state.root || displayTarget?.repoRoot || displayTarget?.cwd || "";

  return (
    <Drawer
      direction="right"
      modal={false}
      handleOnly
      open={state.open}
      onOpenChange={(open) => {
        if (!open) localGitDiff.close();
      }}
      onAnimationEnd={(open) => {
        if (!open && !state.open) setRetainedTarget(null);
      }}
    >
      <DrawerContent
        ref={setContentRef}
        id={drawerId}
        tabIndex={-1}
        withOverlay={false}
        data-split-mode={canSplit ? "true" : undefined}
        data-split-edge={splitEdge ? "true" : undefined}
        portalContainer={canSplit && detailSplitSlot ? detailSplitSlot : undefined}
        className="dokod-inbox-detail-drawer dokod-local-git-diff-drawer"
        style={{ "--drawer-width": `${drawerSize.width}px` } as CSSProperties}
        onEscapeKeyDown={(event) => {
          if (driveViewerOpen || document.querySelector(".drive-lightbox-shell")) {
            event.preventDefault();
          }
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          contentRef.current?.focus({ preventScroll: true });
        }}
      >
        <ResizableDrawerHandle
          className="dokod-drawer-resize-handle"
          label={t("assistant.localGitDiff.title")}
          controls={drawerId}
          resizing={drawerSize.resizing}
          width={drawerSize.width}
          minWidth={drawerSize.minWidth}
          maxWidth={drawerSize.maxWidth}
          onToggle={() => localGitDiff.close()}
          onDragCollapse={() => {
            drawerSize.onResizeCancel();
            localGitDiff.close();
          }}
          onResizeStart={drawerSize.onResizeStart}
          onResize={drawerSize.onResize}
          onResizeEnd={drawerSize.onResizeEnd}
          onResetWidth={drawerSize.onResetWidth}
        />
        {displayTarget ? (
          <>
            <LocalGitDiffDrawerHeader
              displayTarget={displayTarget}
              isLocal={isLocal}
              workspaceLabel={workspaceLabel}
              busy={busy}
              refreshing={state.refreshing}
              onRefresh={() => localGitDiff.refresh()}
              handleCopyBranch={handleCopyBranch}
              handleOpenWorkspace={handleOpenWorkspace}
              canPinSplit={canPinSplit}
              detailDrawerPinned={detailDrawerPinned}
              toggleDetailDrawerPinned={toggleDetailDrawerPinned}
              closeLabel={closeLabel}
              hasLineStats={hasLineStats}
              displayedFileCount={displayedFileCount}
            />

            <div className="dokod-git-body">
              {state.phase === "loading" ? (
                showDrawerLoadingSkeleton ? (
                  <LocalGitLoadingSkeleton label={t("assistant.localGitDiff.loading")} />
                ) : null
              ) : state.phase === "waking" ? (
                <LocalGitStatePlate
                  icon={<Spinner size={16} />}
                  title={t("assistant.localGitDiff.waking")}
                  description={workspaceLabel}
                />
              ) : state.phase === "stopped" ? (
                <LocalGitStatePlate
                  icon={
                    isLocal ? (
                      <LocalRuntimeLinedIcon size={17} />
                    ) : (
                      <CloudRuntimeLinedIcon size={17} />
                    )
                  }
                  title={t(
                    isLocal
                      ? "assistant.localGitDiff.offlineTitle"
                      : "assistant.localGitDiff.pausedTitle",
                  )}
                  description={t(
                    isLocal
                      ? "assistant.localGitDiff.offlineDescription"
                      : "assistant.localGitDiff.pausedDescription",
                  )}
                  error={state.error || undefined}
                  actions={
                    <>
                      {isLocal ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => localGitDiff.refresh()}
                        >
                          <RefreshIcon aria-hidden size={13} />
                          {t("assistant.inbox.pullRequestDetail.refresh")}
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void localGitDiff.wakeAndLoad()}
                        >
                          <PlayIcon aria-hidden size={13} />
                          {t("assistant.localGitDiff.wakeAndRead")}
                        </Button>
                      )}
                      {displayTarget.computerId ? (
                        <Button size="sm" variant="ghost" onClick={handleOpenWorkspace}>
                          {t("assistant.localGitDiff.openWorkspace")}
                        </Button>
                      ) : null}
                    </>
                  }
                />
              ) : state.phase === "not_repository" ? (
                <LocalGitStatePlate
                  icon={<FolderFailedIcon size={17} />}
                  title={t("assistant.localGitDiff.notRepositoryTitle")}
                  description={t("assistant.localGitDiff.notRepositoryDescription")}
                />
              ) : state.phase === "error" ? (
                <LocalGitStatePlate
                  role="alert"
                  icon={<WarningLinedIcon size={17} />}
                  title={t("assistant.localGitDiff.errors.loadFailed")}
                  description={state.error || undefined}
                  actions={
                    <Button size="sm" variant="outline" onClick={() => localGitDiff.refresh()}>
                      <RefreshIcon aria-hidden size={13} />
                      {t("common.actions.retry")}
                    </Button>
                  }
                />
              ) : allFiles.length > 0 ? (
                <section
                  className="dokod-git-ready"
                  aria-busy={state.refreshing}
                >
                  {state.error ? (
                    <div className="dokod-git-error-banner" role="alert">
                      <WarningLinedIcon aria-hidden size={14} className="shrink-0 text-[var(--status-danger-strong)]" />
                      <span className="min-w-0 flex-1 truncate">{state.error}</span>
                      <Button size="xs" variant="ghost" onClick={() => localGitDiff.refresh()}>
                        {t("common.actions.retry")}
                      </Button>
                    </div>
                  ) : null}

                  <div className="dokod-git-toolbar">
                    <SearchInput
                      size="sm"
                      containerClassName="dokod-git-search"
                      value={filterQuery}
                      onValueChange={setFilterQuery}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          if (isImeKeyboardEvent(event)) return;
                          event.preventDefault();
                          event.stopPropagation();
                          if (filterQuery) setFilterQuery("");
                          else event.currentTarget.blur();
                        }
                      }}
                      placeholder={t("assistant.localGitDiff.filterPlaceholder")}
                      aria-label={t("assistant.localGitDiff.filterPlaceholder")}
                      clearLabel={t("common.commandPalette.clearAriaLabel")}
                    />
                    <div className="dokod-git-toolbar-controls">
                      <SegmentBar
                        size="compact"
                        width="auto"
                        role="radiogroup"
                        ariaLabel={t("assistant.localGitDiff.viewModeLabel")}
                        segments={viewSegments}
                        value={viewMode}
                        onValueChange={setViewMode}
                      />
                      <QuickTooltip label={t("assistant.localGitDiff.toggleFileList")}>
                        <button
                          type="button"
                          className="dokod-git-tray-toggle"
                          aria-expanded={!fileTrayCollapsed}
                          aria-label={t("assistant.localGitDiff.toggleFileList")}
                          onClick={() => setFileTrayCollapsed((prev) => !prev)}
                        >
                          <span className="dokod-git-tray-toggle-count">
                            {normalizedFilter
                              ? `${visibleFiles.length}/${allFiles.length}`
                              : allFiles.length}
                          </span>
                          <ChevronDownIcon aria-hidden size={12.5} className="dokod-git-tray-toggle-chevron" />
                        </button>
                      </QuickTooltip>
                    </div>
                  </div>

                  <div
                    className="dokod-git-workspace"
                    data-tray-collapsed={fileTrayCollapsed || undefined}
                  >
                    <LocalGitFileList
                      visibleFiles={visibleFiles}
                      visibleTreeNodes={visibleTreeNodes}
                      viewMode={viewMode}
                      filterQuery={filterQuery}
                      activeFile={activeFile}
                      loadedFileStats={loadedFileStats}
                      effectiveCollapsedDirs={effectiveCollapsedDirs}
                      truncated={state.truncated}
                      fileRowRefs={fileRowRefs}
                      selectFile={selectFile}
                      handleFileKeyDown={handleFileKeyDown}
                      toggleDirectory={toggleDirectory}
                    />

                    <div className="dokod-git-diff-pane">
                      {activeFile && activeFileParts ? (
                        <>
                          <LocalGitDiffPaneHeader
                            activeFile={activeFile}
                            activeFileParts={activeFileParts}
                            activeFileStats={activeFileStats}
                            activePathCopied={activePathCopied}
                            wrapped={wrapped}
                            setWrapped={setWrapped}
                            navigableFiles={navigableFiles}
                            activeFileIndex={activeFileIndex}
                            handleCopyFilePath={handleCopyFilePath}
                            stepFile={stepFile}
                          />

                          <LocalGitFileDiffCanvas
                            file={activeFile}
                            entry={state.diffs[activeFile.absolutePath]}
                            resetKey={targetKey}
                            wrapped={wrapped}
                            onRetry={() => handleLoadFileDiff(activeFile.absolutePath, true)}
                          />
                        </>
                      ) : (
                        <LocalGitStatePlate
                          icon={<FileCodeIcon size={17} />}
                          title={t("assistant.localGitDiff.selectFilePrompt")}
                        />
                      )}
                    </div>
                  </div>
                </section>
              ) : hasCommittedBranchChanges ? (
                <LocalGitStatePlate
                  icon={<GitCommitHorizontalIcon size={17} />}
                  title={t("assistant.localGitDiff.committedOnlyTitle")}
                  description={
                    displayTarget.baseRef
                      ? t("assistant.localGitDiff.committedOnlyDescriptionWithBase", {
                          count: displayTarget.branchFiles || displayTarget.files,
                          baseRef: displayTarget.baseRef,
                        })
                      : t("assistant.localGitDiff.committedOnlyDescription", {
                          count: displayTarget.branchFiles || displayTarget.files,
                        })
                  }
                />
              ) : (
                <LocalGitStatePlate
                  icon={<SuccessLinedIcon size={17} />}
                  title={t("assistant.localGitDiff.empty")}
                />
              )}
            </div>

            {displayTarget.threadId || footerRepoPath ? (
              <div className="dokod-git-footer">
                {footerRepoPath ? (
                  <OverflowTooltip label={footerRepoPath}>
                    <span className="dokod-git-footer-repo">{footerRepoPath}</span>
                  </OverflowTooltip>
                ) : (
                  <span />
                )}
                {displayTarget.threadId ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="shrink-0"
                    onClick={handleOpenTaskDetail}
                  >
                    <span>{t("assistant.localGitDiff.viewTaskDetails")}</span>
                    <ArrowUpRightIcon aria-hidden size={13.5} />
                  </Button>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
      </DrawerContent>
    </Drawer>
  );
}
