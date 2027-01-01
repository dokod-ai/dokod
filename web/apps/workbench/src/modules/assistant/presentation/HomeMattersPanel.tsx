import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { flushSync } from "react-dom";
import { useService } from "@dokod/infra/di";
import type { MatterSummary, Thread } from "@dokod/sdk";
import { createAssistantMattersClient } from "@dokod/sdk/assistant-matters";
import { Button } from "@dokod/ui-system/components/button";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { TooltipOncePerVisitProvider } from "@dokod/ui-system/components/tooltip";
import { toast } from "@dokod/ui-system/components/sonner";
import {
  AskLinedIcon,
  ChevronDownIcon,
  Layers2LinedIcon,
  ShieldLinedIcon,
} from "@dokod/ui-system/icons";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import { ListLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { RunningBars } from "../../../shared/RunningBars";
import { usePaneVisibility, useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { computerDisplayName } from "../../../shared/chat/mentions";
import { IAgentWorkbench, progressTimeLabel, threadLabel } from "../../agent/contract";
import {
  computerTitle,
  IComputerDirectory,
  isCloudComputer,
  isLocalComputer,
} from "../../computer-directory/contract";
import { IDriveItemViewer } from "../../drive/contract";
import { IWorkspaceLiveThreads } from "../../workspaces/contract";
import { AssistantMattersController } from "../application/matters-controller";
import {
  IAssistantInbox,
  IAssistantMatters,
  IAssistantService,
  IPullRequestViewerService,
} from "../contract";
import type { ArchiveUndoPrompt } from "../domain/archiveUndo";
import {
  selectMatterCurrentTask,
  selectNewestTask,
} from "../domain/matterPeek";
import type { ConversationLocateTarget } from "../domain/taskConversationTarget";
import {
  foldNeedsYouItems,
  formatNeedsYouItemTitle,
  type NeedsYouItem,
} from "../domain/needsYouItems";
import {
  AssistantPanelHeaderActions,
  useAssistantPanelVisible,
} from "./AssistantHomeLayout";
import { ArchivedRowNotice, useArchivedRows, withArchivedRows, type ArchivePress } from "./ArchivedRows";
import { AssistantNeedsYouSection } from "./AssistantNeedsYouSection";
import { LiveOverviewAction } from "./HomeTasksHeaderActions";
import type { HomeTaskRailLocator } from "./HomeTasksPanel";
import { recordTaskListPointerY } from "./homeTaskRailShared";
import { HomeMatterDetail, type MatterTaskWorkspaceEnv } from "./HomeMatterDetail";
import { HomeMatterContextMenu, HomeMatterPeekHost } from "./HomeMatterPeekHost";
import { HomeMatterRow, type MatterRowHover } from "./HomeMatterRow";
import { HomeTaskRailTooltipHost } from "./HomeTaskRailContextMenu";
import { taskHandoffMention } from "./TaskPeekCard";
import { useHomeTaskHoverPeek } from "./useHomeTaskHoverPeek";
import { useNeedsYouItems } from "./useNeedsYouItems";
import "./assistant.css";
import "./assistantMatters.css";

/** The Tasks of a Matter that are already in memory. */
function loadedMatterTasks(
  matter: MatterSummary,
  loaded: {
    readonly threadsById: Readonly<Record<string, unknown>>;
    readonly detailById: Readonly<Record<string, { readonly tasks: readonly { readonly id: string }[] } | null | undefined>>;
  },
): readonly Thread[] {
  const detailTasks = loaded.detailById[matter.id]?.tasks;
  return matter.taskThreadIds.flatMap((taskId) => {
    const thread = (loaded.threadsById[taskId] ??
      detailTasks?.find((task) => task.id === taskId) ??
      matter.previewTasks.find((task) => task.id === taskId)) as Thread | undefined;
    return thread ? [thread] : [];
  });
}

function MatterSection({
  label,
  count,
  running = false,
  open,
  onToggle,
  onLoadMore,
  loadingMore = false,
  children,
}: {
  readonly label: string;
  readonly count?: number | string;
  readonly running?: boolean;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onLoadMore?: () => void;
  readonly loadingMore?: boolean;
  readonly children: ReactNode;
}) {
  const { t } = useDokodI18n();
  return (
    <section className="dokod-home-tasks__group">
      <div className="dokod-home-tasks__group-bar">
        <button
          type="button"
          className="dokod-home-tasks__group-head"
          aria-expanded={open}
          onClick={() => {
            playUiSound("tick");
            onToggle();
          }}
        >
          <span className="dokod-home-tasks__group-label">
            <span>{label}</span>
            {count !== undefined ? (
              <span className="dokod-home-tasks__group-count">
                <RollingNumber value={count} />
              </span>
            ) : null}
            {running ? <RunningBars className="dokod-thread-status-eq" aria-hidden="true" /> : null}
          </span>
          <ChevronDownIcon
            aria-hidden
            size={14}
            className={`dokod-home-tasks__chevron${open ? "" : " is-collapsed"}`}
          />
        </button>
      </div>
      <div className="dokod-reveal-grid" data-open={open ? "true" : "false"} inert={!open || undefined}>
        <div className="dokod-reveal-clip">
          <div className="dokod-home-tasks__group-cards">
            {children}
            {onLoadMore ? (
              <Button type="button" size="xs" variant="ghost" disabled={loadingMore} onClick={onLoadMore}>
                {t("assistant.tasksRail.loadMore")}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}

export const HomeMattersPanel = memo(function HomeMattersPanel({
  locatingMatterId = "",
  onSelectThread,
  onLocateNeedsYouItem,
  onLocateMessage,
  onLocateFailed,
  locateTaskRef,
}: {
  readonly locatingMatterId?: string;
  readonly onSelectThread: (threadId: string) => void;
  /** Shows a message in its conversation. */
  readonly onLocateMessage: (target: ConversationLocateTarget, matterId?: string) => void;
  readonly onLocateFailed: (reason: "missing" | "failed") => void;
  readonly onLocateNeedsYouItem: (
    item: NeedsYouItem,
    options?: { readonly customAnswer?: boolean },
  ) => void;
  readonly locateTaskRef?: Ref<HomeTaskRailLocator | null>;
}) {
  const { t } = useDokodI18n();
  const homeVisible = usePaneVisibility();
  const panelVisible = useAssistantPanelVisible();
  const assistant = useService(IAssistantService);
  const inbox = useService(IAssistantInbox);
  const pullRequestViewer = useService(IPullRequestViewerService);
  const matters = useService(IAssistantMatters).open(AssistantMattersController, createAssistantMattersClient);
  const liveThreads = useService(IWorkspaceLiveThreads);
  const workbench = useService(IAgentWorkbench);
  const driveViewer = useService(IDriveItemViewer);
  const computerDirectory = useService(IComputerDirectory);

  const mattersState = useVisibleSnapshot(matters.store, homeVisible);
  /** The list stands still while an open Matter covers it. */
  const listVisible = homeVisible && !mattersState.selectedMatterId;
  const listState = useVisibleSnapshot(matters.store, listVisible);
  const { threadsById } = useVisibleSnapshot(workbench.store, listVisible);
  const liveOverviewOpen = useVisibleSnapshot(liveThreads.store, homeVisible).open;
  const { computers: directoryComputers } = useVisibleSnapshot(
    computerDirectory.store.directory,
    homeVisible,
  );
  const workspaceEnvByComputerId = useMemo(() => {
    const cloudComputers = directoryComputers.filter((computer) => isCloudComputer(computer.kind));
    const map = new Map<string, MatterTaskWorkspaceEnv>();
    for (const computer of directoryComputers) {
      if (isLocalComputer(computer.kind)) {
        const label =
          computerDisplayName(computer.name.trim()) ||
          t("assistant.tasksRail.environment.localComputer");
        map.set(computer.computerId, { location: "local", label });
      } else if (isCloudComputer(computer.kind)) {
        const label = computerDisplayName(computerTitle(computer, cloudComputers));
        if (label) map.set(computer.computerId, { location: "cloud", label });
      }
    }
    return map;
  }, [directoryComputers, t]);
  /** The computer of the newest loaded Task that is in the state the Matter shows. */
  const resolveMatterWorkspaceEnv = useCallback(
    (matter: MatterSummary): MatterTaskWorkspaceEnv | undefined => {
      const task = selectMatterCurrentTask(
        matter,
        loadedMatterTasks(matter, { threadsById, detailById: listState.detailById }),
      );
      return task?.workspaceComputerId
        ? workspaceEnvByComputerId.get(task.workspaceComputerId)
        : undefined;
    },
    [listState.detailById, threadsById, workspaceEnvByComputerId],
  );
  const runningWorkspaceEnvByMatterId = useMemo(() => {
    const map = new Map<string, MatterTaskWorkspaceEnv>();
    for (const matter of listState.active) {
      if (!matter.hasRunningTask) continue;
      const env = resolveMatterWorkspaceEnv(matter);
      if (env) map.set(matter.id, env);
    }
    return map;
  }, [listState.active, resolveMatterWorkspaceEnv]);
  const { rows: archivedRows, show: showArchivedRow, hold: holdArchivedRow } = useArchivedRows<MatterSummary>();
  const displayedRowIdsRef = useRef<readonly string[]>([]);
  const lastMatterUndoKeyRef = useRef("");
  const pendingReturnFocusMatterIdRef = useRef("");

  useEffect(() => {
    if (homeVisible && panelVisible) {
      matters.activate();
    }
  }, [homeVisible, matters, panelVisible]);

  const needsYouItems = useNeedsYouItems({ visible: homeVisible && panelVisible });
  const [needsYouExpanded, setNeedsYouExpanded] = useState(false);
  const needsYouFolded = useMemo(
    () => foldNeedsYouItems(needsYouItems, { expanded: needsYouExpanded }),
    [needsYouExpanded, needsYouItems],
  );

  const [activeCollapsed, setActiveCollapsed] = useState(false);
  const [recentCollapsed, setRecentCollapsed] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [highlightedMatterId, setHighlightedMatterId] = useState("");
  const [highlightedTaskId, setHighlightedTaskId] = useState("");
  const [highlightedMilestoneId, setHighlightedMilestoneId] = useState("");
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        clearTimeout(highlightTimerRef.current);
      }
      if (lastMatterUndoKeyRef.current) {
        inbox.archiveUndo.withdraw(lastMatterUndoKeyRef.current);
        lastMatterUndoKeyRef.current = "";
      }
    };
  }, [inbox]);

  const flashLocate = useCallback(
    (kind: "matter" | "task" | "milestone", id: string, settleDelayMs = 0) => {
      if (highlightTimerRef.current !== null) {
        clearTimeout(highlightTimerRef.current);
      }
      const run = () => {
        const behavior: ScrollBehavior = prefersReducedMotion() ? "auto" : "smooth";
        if (kind === "matter") {
          setHighlightedMatterId(id);
          setHighlightedTaskId("");
          setHighlightedMilestoneId("");
          const el = panelRef.current?.querySelector<HTMLElement>(
            `.dokod-home-task-card[data-matter-id="${CSS.escape(id)}"]`,
          );
          if (!matters.store.selectedMatterId) el?.scrollIntoView({ block: "nearest", behavior });
        } else if (kind === "milestone") {
          setHighlightedMilestoneId(id);
          setHighlightedTaskId("");
          setHighlightedMatterId("");
          const el = panelRef.current?.querySelector<HTMLElement>(
            `.dokod-matter-tl-item[data-milestone-id="${CSS.escape(id)}"]`,
          );
          el?.scrollIntoView({ block: "nearest", behavior });
        } else {
          setHighlightedTaskId(id);
          setHighlightedMilestoneId("");
          setHighlightedMatterId("");
          const el = panelRef.current?.querySelector<HTMLElement>(
            `[data-task-thread-id="${CSS.escape(id)}"]`,
          );
          el?.scrollIntoView({ block: "nearest", behavior });
        }
        highlightTimerRef.current = setTimeout(() => {
          setHighlightedMatterId("");
          setHighlightedTaskId("");
          setHighlightedMilestoneId("");
          highlightTimerRef.current = null;
        }, 1800);
      };
      if (settleDelayMs > 0) {
        highlightTimerRef.current = setTimeout(run, settleDelayMs);
      } else {
        run();
      }
    },
    [matters],
  );

  useImperativeHandle(
    locateTaskRef,
    () => (taskThreadId, options) => {
      if (!taskThreadId) return false;
      const delay = options?.settleDelayMs ?? 0;
      const selected = matters.store.selectedMatterId;
      if (selected) {
        const detail = matters.store.detailById[selected];
        if (detail?.tasks.some((task) => task.id === taskThreadId)) {
          flashLocate("task", taskThreadId, delay);
          return true;
        }
      }
      const inActive = matters.store.active.find((m) => m.taskThreadIds.includes(taskThreadId));
      if (inActive) {
        setActiveCollapsed(false);
        flashLocate("matter", inActive.id, delay);
        return true;
      }
      const inRecent = matters.store.recent.find((m) => m.taskThreadIds.includes(taskThreadId));
      if (inRecent) {
        setRecentCollapsed(false);
        flashLocate("matter", inRecent.id, delay);
        return true;
      }
      const inArchived = matters.store.archived.find((m) => m.taskThreadIds.includes(taskThreadId));
      if (inArchived) {
        setArchivedOpen(true);
        flashLocate("matter", inArchived.id, delay);
        return true;
      }
      return false;
    },
    [flashLocate, matters],
  );

  const handleCardToggleArchive = useCallback(
    (item: MatterSummary, press?: ArchivePress): Promise<boolean> => {
      const nextArchived = !item.archivedAt;
      const undoKey = `matter:${item.id}`;
      if (!nextArchived) {
        inbox.archiveUndo.withdraw(undoKey);
        return matters.setArchived(item.id, false).catch((err) => {
          toast.error(errorMessage(err, t("assistant.matters.actionFailed")));
          return false;
        });
      }

      if (lastMatterUndoKeyRef.current) {
        inbox.archiveUndo.withdraw(lastMatterUndoKeyRef.current);
      }
      lastMatterUndoKeyRef.current = undoKey;

      let prompt: ArchiveUndoPrompt | undefined;
      let archivedPromise: Promise<boolean> | undefined;
      let undone = false;
      const undo = () => {
        if (undone || !archivedPromise) return false;
        undone = true;
        void archivedPromise.then((ok) => {
          if (ok) {
            void matters.setArchived(item.id, false).catch((err) => {
              toast.error(errorMessage(err, t("assistant.matters.actionFailed")));
            });
          }
          prompt?.close();
        });
        return true;
      };

      inbox.archiveUndo.offer(undoKey, undo);
      const orderedIds = displayedRowIdsRef.current;
      const showUndoRow = (from: ArchivePress) =>
        showArchivedRow(from, { id: item.id, item, orderedIds }, () => {
          inbox.archiveUndo.withdraw(undoKey);
          if (undo()) playUiSound("tick");
        });
      // Without a pressed row the list is not on screen yet, so its notice waits for the archive.
      if (press?.button) prompt = showUndoRow(press);

      archivedPromise = matters
        .setArchived(item.id, true)
        .then((ok) => {
          if (!ok) {
            prompt?.close();
            inbox.archiveUndo.withdraw(undoKey);
            return false;
          }
          if (press && !press.button) {
            if (!undone) prompt = showUndoRow(press);
          } else if (!prompt) {
            toast(item.title || t("assistant.matters.untitled"), {
              action: {
                label: t("common.actions.undo"),
                onClick: () => {
                  inbox.archiveUndo.withdraw(undoKey);
                  if (undo()) playUiSound("tick");
                },
              },
            });
          }
          return true;
        })
        .catch((err) => {
          prompt?.close();
          inbox.archiveUndo.withdraw(undoKey);
          toast.error(errorMessage(err, t("assistant.matters.actionFailed")));
          return false;
        });
      return archivedPromise;
    },
    [inbox, matters, showArchivedRow, t],
  );

  const handleCardTogglePin = useCallback(
    (matterId: string, pinned: boolean) => {
      void matters.setPinned(matterId, pinned).catch((err) => {
        toast.error(errorMessage(err, t("assistant.matters.actionFailed")));
      });
    },
    [matters, t],
  );

  const handlePrefetchTask = useCallback(
    (threadId: string) => workbench.prefetchThread(threadId),
    [workbench],
  );

  const handleToggleArchived = useCallback(() => {
    setArchivedOpen((prev) => {
      const next = !prev;
      if (next && !matters.store.archivedLoaded) {
        void matters.loadArchived(false);
      }
      return next;
    });
  }, [matters]);

  const pendingDetailKeyboardFocusMatterIdRef = useRef("");
  const handleSelectMatter = useCallback(
    (matterId: string, options?: { readonly keyboard?: boolean }) => {
      pendingDetailKeyboardFocusMatterIdRef.current = options?.keyboard ? matterId : "";
      const mainId = assistant.store.agent?.mainRouterConversationId;
      if (mainId && assistant.store.selectedRouterConversationId !== mainId) {
        assistant.selectTab(mainId);
      }
      matters.selectMatter(matterId);
    },
    [assistant, matters],
  );

  const [fallbackLocatingMatterId, setFallbackLocatingMatterId] = useState("");
  const locateSeqRef = useRef(0);
  const handleLocateLatest = useCallback(
    async (matterId: string) => {
      const seq = ++locateSeqRef.current;
      const direct = matters.resolveLoadedLatestMessageTarget(matterId);
      if (direct) {
        setFallbackLocatingMatterId("");
        onLocateMessage(direct, matterId);
        return;
      }
      setFallbackLocatingMatterId(matterId);
      try {
        const latest = await matters.readLatestMessage(matterId);
        if (seq !== locateSeqRef.current) return;
        if (latest) onLocateMessage(latest.target, matterId);
        else onLocateFailed("missing");
      } catch {
        if (seq === locateSeqRef.current) onLocateFailed("failed");
      } finally {
        if (seq === locateSeqRef.current) setFallbackLocatingMatterId("");
      }
    },
    [matters, onLocateFailed, onLocateMessage],
  );

  /** The Task a Matter row hands over, as a mention; empty when none of its Tasks is left. */
  const matterHandoffMention = useCallback(
    (matter: MatterSummary): string => {
      const tasks = loadedMatterTasks(matter, {
        threadsById: workbench.store.threadsById,
        detailById: matters.store.detailById,
      });
      const task = selectMatterCurrentTask(matter, tasks) ?? selectNewestTask(tasks);
      return task ? taskHandoffMention(task.id, threadLabel(task)) : "";
    },
    [matters, workbench],
  );
  const handleHandoffMatter = useCallback(
    (matter: MatterSummary) => {
      playUiSound("tick");
      const mention = matterHandoffMention(matter);
      if (mention) assistant.stageMention(mention);
      else toast.error(t("assistant.matters.actionFailed"));
    },
    [assistant, matterHandoffMention, t],
  );

  /** What the owner has seen the result of stops asking for a look, as a Task row does. */
  const markTasksSeen = useCallback(
    async (tasks: readonly Thread[]) => {
      const unread = tasks.filter((task) => task.progress?.canMarkDone);
      if (unread.length === 0) return;
      // One that fails still asks for a look, and is marked the next time it is seen.
      await Promise.allSettled(unread.map((task) => workbench.taskProgress.markDone(task, true)));
      void matters.refresh({ includeSelected: false });
    },
    [matters, workbench],
  );
  const handlePrefetchMatter = useCallback(
    (matterId: string) => matters.prefetchMatter(matterId),
    [matters],
  );

  const handleRowSettled = useCallback(
    (matterId: string) => {
      matters.prefetchMatter(matterId);
      const matter = matters.findSummary(matterId);
      if (matter?.previewTasks?.length) void markTasksSeen(matter.previewTasks);
    },
    [markTasksSeen, matters],
  );

  const rowByIdRef = useRef(new Map<string, HTMLElement>());
  const resolveRow = useCallback((id: string) => rowByIdRef.current.get(id) ?? null, []);
  const listed = useMemo(
    () =>
      new Map(
        [...mattersState.active, ...mattersState.recent, ...mattersState.archived].map((item) => [
          item.id,
          item,
        ]),
      ),
    [mattersState.active, mattersState.archived, mattersState.recent],
  );
  const listedRowIds = useMemo(() => new Set(listed.keys()), [listed]);
  const isAnyRightDrawerOpen = useCallback(
    () =>
      Boolean(
        inbox.store.selectedId ||
          pullRequestViewer.store.active ||
          inbox.store.preview ||
          workbench.store.taskDrawerThreadId ||
          liveThreads.store.open,
      ),
    [inbox, liveThreads, pullRequestViewer, workbench],
  );
  const readTaskDrawerOpenSeq = useCallback(() => workbench.store.taskDrawerOpenSeq, [workbench]);
  const hoverPeek = useHomeTaskHoverPeek({
    homeVisible,
    activeCollapsed,
    doneCollapsed: recentCollapsed,
    confirmDialogOpen: false,
    listedRowIds,
    onRowSettled: handleRowSettled,
    resolveCardElement: resolveRow,
    isAnyRightDrawerOpen,
    assistant,
    driveViewer,
    readTaskDrawerOpenSeq,
  });
  const { clearRowTooltipForCard, dismissPeekAndRowTooltip } = hoverPeek;
  const registerRow = useCallback(
    (id: string, node: HTMLElement) => {
      rowByIdRef.current.set(id, node);
      return () => {
        if (rowByIdRef.current.get(id) === node) rowByIdRef.current.delete(id);
        clearRowTooltipForCard(node);
      };
    },
    [clearRowTooltipForCard],
  );
  const rowHover = useMemo<MatterRowHover>(
    () => ({
      handlePeekRequestOpen: hoverPeek.handlePeekRequestOpen,
      handlePeekRequestClose: hoverPeek.handlePeekRequestClose,
      handleCardPeekCancelOpen: hoverPeek.handleCardPeekCancelOpen,
      handleLeftControlFocus: hoverPeek.handleLeftControlFocus,
      handlePullRequestOpen: hoverPeek.handlePullRequestOpen,
      handleOpenContextMenu: hoverPeek.handleOpenContextMenu,
      handleCloseContextMenu: hoverPeek.handleCloseContextMenu,
      dismissPeekAndRowTooltip,
    }),
    [
      dismissPeekAndRowTooltip,
      hoverPeek.handleCardPeekCancelOpen,
      hoverPeek.handleCloseContextMenu,
      hoverPeek.handleLeftControlFocus,
      hoverPeek.handleOpenContextMenu,
      hoverPeek.handlePeekRequestClose,
      hoverPeek.handlePeekRequestOpen,
      hoverPeek.handlePullRequestOpen,
    ],
  );
  const archivedRowById = useMemo(
    () => new Map(archivedRows.map((row) => [row.id, row])),
    [archivedRows],
  );
  const activeRows = useMemo(
    () =>
      withArchivedRows(
        listState.active,
        archivedRows.filter((row) => row.phase !== "leaving" && row.item.section === "active"),
        (item) => item.id,
      ),
    [archivedRows, listState.active],
  );
  const recentRows = useMemo(
    () =>
      withArchivedRows(
        listState.recent,
        archivedRows.filter((row) => row.phase !== "leaving" && row.item.section !== "active"),
        (item) => item.id,
      ),
    [archivedRows, listState.recent],
  );
  displayedRowIdsRef.current = [...activeRows, ...recentRows].map((item) => item.id);

  const activeLocatingMatterId = fallbackLocatingMatterId || locatingMatterId;
  const renderMatterRow = (item: MatterSummary) => (
    <HomeMatterRow
      key={item.id}
      item={item}
      runningWorkspaceEnv={
        item.section === "active" ? runningWorkspaceEnvByMatterId.get(item.id) : undefined
      }
      highlighted={item.id === highlightedMatterId}
      locating={item.id === activeLocatingMatterId}
      busy={Boolean(mattersState.busyById[item.id])}
      isMenuOpen={hoverPeek.menuThreadId === item.id}
      hover={rowHover}
      onRegisterRow={registerRow}
      onSelect={handleSelectMatter}
      onPrefetch={handlePrefetchMatter}
      onLocateLatest={handleLocateLatest}
      handoffMention={matterHandoffMention}
      onHandoff={handleHandoffMatter}
      onToggleArchive={handleCardToggleArchive}
    />
  );

  const renderRow = (item: MatterSummary) => {
    const archivedRow = archivedRowById.get(item.id);
    if (archivedRow && archivedRow.phase !== "leaving") {
      return <ArchivedRowNotice key={item.id} row={archivedRow} onHold={holdArchivedRow} />;
    }
    return renderMatterRow(item);
  };

  const handleNeedsYouClick = useCallback(
    (item: NeedsYouItem) => {
      if (matters.store.selectedMatterId) {
        matters.exitMatter();
      }
      onLocateNeedsYouItem(item);
    },
    [matters, onLocateNeedsYouItem],
  );

  const runningTaskCount = useMemo(
    () => mattersState.active.reduce((acc, m) => acc + m.runningTaskCount, 0),
    [mattersState.active],
  );

  const hasAnyRunning = useMemo(
    () => mattersState.active.some((m) => m.hasRunningTask),
    [mattersState.active],
  );

  const hostHeaderActions = useMemo(() => {
    if (runningTaskCount === 0 && !liveOverviewOpen) return null;
    return (
      <LiveOverviewAction
        open={liveOverviewOpen}
        onOpen={() => {
          if (liveThreads.store.open) liveThreads.closeWall();
          else liveThreads.openWall();
        }}
      />
    );
  }, [liveOverviewOpen, liveThreads, runningTaskCount]);

  const allUnarchived = useMemo(
    () => [...mattersState.active, ...mattersState.recent],
    [mattersState.active, mattersState.recent],
  );

  const handleExitMatter = useCallback(() => {
    const currentId = matters.store.selectedMatterId;
    if (currentId) {
      pendingReturnFocusMatterIdRef.current = currentId;
    }
    matters.exitMatter();
  }, [matters]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.defaultPrevented || isImeKeyboardEvent(event)) return;
      // Ignore synthetic events bubbled from portaled Dialogs / Menus rendered under this tree.
      if (event.target instanceof Node && panelRef.current && !panelRef.current.contains(event.target)) {
        return;
      }
      if (event.key === "Escape" && matters.store.selectedMatterId) {
        event.preventDefault();
        handleExitMatter();
        return;
      }
      if (!matters.store.selectedMatterId && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        const root = panelRef.current;
        if (!root) return;
        const rows = [...root.querySelectorAll<HTMLElement>(".dokod-home-task-card[data-matter-id]")].filter(
          (el) => !el.closest("[inert]"),
        );
        if (rows.length === 0) return;
        const activeEl = document.activeElement as HTMLElement | null;
        const currentIndex = rows.findIndex((el) => el === activeEl);
        if (currentIndex < 0 && !root.contains(activeEl)) return;
        event.preventDefault();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        const nextIndex =
          currentIndex < 0
            ? delta > 0
              ? 0
              : rows.length - 1
            : (currentIndex + delta + rows.length) % rows.length;
        rows[nextIndex]?.focus();
      }
    },
    [handleExitMatter, matters],
  );

  const selectedId = mattersState.selectedMatterId;
  const selectedSummary = selectedId ? matters.findSummary(selectedId) : null;
  const selectedDetail = selectedId ? (mattersState.detailById[selectedId] ?? null) : null;

  // The open Matter lies over the list and takes its clicks. Only Tab could still reach a row, and `inert`
  // restyles every row, so the list becomes inert at the first Tab instead of every time a Matter opens.
  const [listInert, setListInert] = useState(false);
  useEffect(() => {
    if (!selectedId) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Tab") flushSync(() => setListInert(true));
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      setListInert(false);
    };
  }, [selectedId]);

  useEffect(() => {
    if (selectedId) {
      if (pendingDetailKeyboardFocusMatterIdRef.current === selectedId) {
        pendingDetailKeyboardFocusMatterIdRef.current = "";
      }
      return;
    }
    pendingDetailKeyboardFocusMatterIdRef.current = "";
    if (!pendingReturnFocusMatterIdRef.current) return;
    const targetId = pendingReturnFocusMatterIdRef.current;
    pendingReturnFocusMatterIdRef.current = "";
    const root = panelRef.current;
    if (!root) return;
    const targetRow =
      root.querySelector<HTMLElement>(`.dokod-home-task-card[data-matter-id="${CSS.escape(targetId)}"]`) ??
      root.querySelector<HTMLElement>(".dokod-home-task-card[data-matter-id]");
    targetRow?.focus({ preventScroll: true });
  }, [selectedId]);

  // A card or menu of a row goes with the list it belongs to.
  useEffect(() => {
    if (selectedId) dismissPeekAndRowTooltip();
  }, [dismissPeekAndRowTooltip, selectedId]);

  useEffect(() => {
    if (homeVisible && panelVisible && selectedDetail) void markTasksSeen(selectedDetail.tasks as readonly Thread[]);
  }, [homeVisible, markTasksSeen, panelVisible, selectedDetail]);

  const milestoneTarget = mattersState.milestoneLocateTarget;
  useEffect(() => {
    if (!homeVisible || !panelVisible || !milestoneTarget || milestoneTarget.matterId !== selectedId) return;
    flashLocate("milestone", milestoneTarget.milestoneId);
    matters.milestoneLocated();
  }, [flashLocate, homeVisible, matters, milestoneTarget, panelVisible, selectedId]);

  const isEmpty =
    mattersState.loaded &&
    !mattersState.error &&
    activeRows.length === 0 &&
    recentRows.length === 0 &&
    needsYouItems.length === 0;

  return (
    <div
      ref={panelRef}
      className="dokod-home-tasks dokod-matters-panel"
      onKeyDown={handleKeyDown}
      onPointerMove={(event) => {
        recordTaskListPointerY(event.clientY);
        if (event.pointerType === "mouse") {
          hoverPeek.handlePeekBridgePointer(event.clientX, event.clientY, event.target, event.buttons);
        }
      }}
    >
      <AssistantPanelHeaderActions tab="tasks">{hostHeaderActions}</AssistantPanelHeaderActions>

      {selectedId ? (
        <HomeMatterDetail
          matterId={selectedId}
          summary={selectedSummary}
          detail={selectedDetail}
          loading={mattersState.detailLoading}
          error={mattersState.detailError}
          busy={Boolean(mattersState.busyById[selectedId])}
          autoFocusBack={pendingDetailKeyboardFocusMatterIdRef.current === selectedId}
          highlightedTaskId={highlightedTaskId}
          highlightedMilestoneId={highlightedMilestoneId}
          mergeCandidates={allUnarchived}
          workspaceEnvByComputerId={workspaceEnvByComputerId}
          onBack={handleExitMatter}
          onRetry={() => matters.selectMatter(selectedId)}
          onSelectThread={onSelectThread}
          onLocateMilestone={(milestone) => matters.locateMilestoneInSlice(selectedId, milestone)}
          onReadTaskPublishedFiles={(threadId) => matters.readTaskPublishedFiles(threadId)}
          onRename={(id, title) => matters.rename(id, title)}
          onTogglePin={(id, pinned) => matters.setPinned(id, pinned)}
          onToggleArchive={(id, archived) => {
            if (!archived) {
              inbox.archiveUndo.withdraw(`matter:${id}`);
              return matters.setArchived(id, false);
            }
            const item = selectedDetail?.matter ?? selectedSummary ?? listed.get(id);
            if (!item) return matters.setArchived(id, true);
            return handleCardToggleArchive(item, {
              title: item.title || t("assistant.matters.untitled"),
            });
          }}
          onMerge={(targetId, sourceId) => matters.merge(targetId, sourceId)}
        />
      ) : null}
      <div className="dokod-matters-list" aria-hidden={Boolean(selectedId)} inert={Boolean(selectedId) && listInert}>
        <div
          className="dokod-home-tasks__scroll"
          onPointerOver={hoverPeek.handleRowTooltipPointerOver}
          onPointerOut={hoverPeek.handleRowTooltipPointerOut}
          onFocusCapture={hoverPeek.handleRowTooltipFocus}
          onBlurCapture={hoverPeek.handleRowTooltipBlur}
          onPointerDownCapture={hoverPeek.clearRowTooltip}
          onKeyDownCapture={hoverPeek.handleRowTooltipKeyDown}
          onScroll={hoverPeek.handlePeekScroll}
        >
          <AssistantNeedsYouSection
            count={needsYouItems.length}
            folded={needsYouFolded}
            expanded={needsYouExpanded}
            onToggleExpanded={() => setNeedsYouExpanded((prev) => !prev)}
            renderItem={(item) => {
              const title = formatNeedsYouItemTitle(item, t);
              const time = item.timestamp ? progressTimeLabel(item.timestamp) : "";
              return (
                <button
                  key={item.attachmentId}
                  type="button"
                  className="dokod-inbox-card dokod-home-task-card"
                  onClick={() => handleNeedsYouClick(item)}
                >
                  <span className="dokod-home-task-card__row">
                    <span className="dokod-home-task-card__locate-wrap">
                      <span className="dokod-home-task-card__leading-icon is-waiting" aria-hidden="true">
                        {item.kind === "question" ? <AskLinedIcon size={15} /> : <ShieldLinedIcon size={15} />}
                      </span>
                    </span>
                    <span className="dokod-home-task-card__lead">
                      <span className="dokod-home-task-card__title" title={title}>
                        {title}
                      </span>
                    </span>
                    {time ? <span className="dokod-home-task-time">{time}</span> : null}
                  </span>
                </button>
              );
            }}
          />

          {mattersState.loading && !mattersState.loaded ? (
            <ListLoadingSkeleton label={t("assistant.matters.loading")} className="px-1 pt-1" rows={4} />
          ) : mattersState.error && !mattersState.loaded ? (
            <div className="dokod-home-tasks__empty">
              <p className="m-0">{mattersState.error}</p>
              <Button type="button" size="sm" variant="outline" onClick={() => void matters.refresh()}>
                {t("assistant.conversation.retry")}
              </Button>
            </div>
          ) : (
            <div className="dokod-home-tasks__sections">
              {activeRows.length > 0 ? (
                <MatterSection
                  label={t("assistant.matters.sections.active")}
                  count={mattersState.activeTotalCount || mattersState.active.length}
                  running={hasAnyRunning}
                  open={!activeCollapsed}
                  onToggle={() => setActiveCollapsed((prev) => !prev)}
                >
                  {activeRows.map(renderRow)}
                </MatterSection>
              ) : null}

              {recentRows.length > 0 ? (
                <MatterSection
                  label={t("assistant.matters.sections.recent")}
                  count={mattersState.recentTotalCount || mattersState.recent.length}
                  open={!recentCollapsed}
                  onToggle={() => setRecentCollapsed((prev) => !prev)}
                  onLoadMore={mattersState.nextRecentCursor ? () => void matters.loadMoreRecent() : undefined}
                  loadingMore={mattersState.loadingMoreRecent}
                >
                  {recentRows.map(renderRow)}
                </MatterSection>
              ) : null}

              {isEmpty ? (
                <div className="dokod-home-tasks__empty-plain">
                  <Layers2LinedIcon aria-hidden size={18} />
                  <span>{t("assistant.matters.empty")}</span>
                </div>
              ) : null}

              <MatterSection
                label={t("assistant.matters.sections.archived")}
                count={
                  mattersState.archivedLoaded
                    ? `${mattersState.archived.length}${mattersState.nextArchivedCursor ? "+" : ""}`
                    : undefined
                }
                open={archivedOpen}
                onToggle={handleToggleArchived}
                onLoadMore={mattersState.nextArchivedCursor ? () => void matters.loadArchived(true) : undefined}
                loadingMore={mattersState.loadingArchived}
              >
                {mattersState.loadingArchived && !mattersState.archivedLoaded ? (
                  <ListLoadingSkeleton label={t("assistant.matters.loading")} rows={2} />
                ) : listState.archived.length === 0 ? (
                  <span className="dokod-matter-empty">{t("assistant.matters.emptyArchived")}</span>
                ) : (
                  listState.archived.map(renderMatterRow)
                )}
              </MatterSection>
            </div>
          )}
          <TooltipOncePerVisitProvider scope={null}>
            <HomeTaskRailTooltipHost
              controller={hoverPeek.rowTooltip}
              onSyncFromAnchor={hoverPeek.syncRowTooltipFromAnchor}
              onDismiss={hoverPeek.clearRowTooltip}
            />
            <HomeMatterPeekHost
              hoverPeek={hoverPeek}
              resolveRow={resolveRow}
              findMatter={(id) => listed.get(id)}
              resolveWorkspaceEnv={resolveMatterWorkspaceEnv}
              onSelectMatter={handleSelectMatter}
              onLocateLatest={handleLocateLatest}
              onTogglePin={handleCardTogglePin}
              onToggleArchive={handleCardToggleArchive}
              onSelectTask={onSelectThread}
              onPrefetchTask={handlePrefetchTask}
            />
            <HomeMatterContextMenu
              menu={hoverPeek.contextMenu}
              matter={hoverPeek.contextMenu ? (listed.get(hoverPeek.contextMenu.threadId) ?? null) : null}
              onClose={hoverPeek.handleDismissContextMenu}
              onLocateLatest={handleLocateLatest}
              onTogglePin={handleCardTogglePin}
              onToggleArchive={handleCardToggleArchive}
            />
          </TooltipOncePerVisitProvider>
        </div>
      </div>
    </div>
  );
});
