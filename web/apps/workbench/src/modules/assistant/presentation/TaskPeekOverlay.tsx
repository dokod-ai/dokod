import { deliverableToViewerEntry } from "./useHomeTaskArtifactActions";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useSnapshot } from "valtio";
import { proxy } from "valtio/vanilla";
import { useService } from "@dokod/infra/di";
import { toast } from "@dokod/ui-system/components/sonner";
import { FloatingHoverPopover, resolveFloatingHoverZIndex } from "../../../shared/FloatingHoverPopover";
import { StopTaskConfirmPopover, togglePendingTaskStop, type PendingTaskStop } from "../../../shared/StopTaskConfirmPopover";
import { playUiSound } from "@dokod/ui-system/sound";
import { formatLocaleDateTime, useDokodI18n } from "../../../i18n";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import { useVisibleInterval } from "../../../shared/useVisibleInterval";
import type { TaskPeekPlacementMode } from "../../../shared/chat/promptThreadPeekContext";
import { agentRefKey } from "../../agent-management/contract";
import { requestAgentSpotlight } from "../../../shared/agentSpotlight";
import { requestWorkspaceSpotlight } from "../../../shared/workspaceSpotlight";
import {
  IAgentWorkbench,
  errorMessage,
  isWorkingAfterRunEnded,
  progressTimeLabel,
  threadLabel,
  workbenchSidebarScopeKey,
  type Interaction,
  type Thread,
  type ThreadService,
  type WorkbenchLocation,
  threadWorkDurationMs,
  threadWorkStartMs,
} from "../../agent/contract";
import { IDriveItemViewer, type DriveViewerEntry } from "../../drive/contract";
import { IWebPreview } from "../../web-preview/contract";
import {
  buildHomeTaskPeekData,
  type HomeTaskDeliverable,
  type HomeTaskPeekData,
  type HomeTaskPrimaryArtifact,
  type HomeTaskStatus,
} from "../domain/homeTaskPeek";
import { resolveHomeTaskStatus } from "../domain/homeTaskStatus";
import { resolveTaskPeekOverlayBridgeWidth } from "../domain/homeTaskHoverPolicy";
import {
  TASK_PEEK_ACTIONS_MENU_CLASS,
  TASK_PEEK_OVERLAY_BOUNDARY,
  TASK_PEEK_OVERLAY_BOUNDARY_SELECTOR,
  isTaskPeekHeldOpen,
  resolveTaskPeekActionState,
  resolveTaskPeekLiveThread,
  type TaskPeekActions,
} from "../domain/taskPeekActions";
import { useTaskArchive } from "./useTaskArchive";
import { homeTasksUnreadStore, isHomeTaskPeekRead, resolveHomeTaskPeekReadToken } from "../domain/homeTasksUnread";
import { IAssistantInbox, IAssistantMatters, IAssistantService, ILocalGitDiffDrawer } from "../contract";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { openDesktopBrowserPanel } from "../../browser/application/openPanel";
import { resolveTaskTooltipPlacement } from "./homeTaskRailShared";

import {
  TASK_PEEK_AUXILIARY_OVERLAY_SELECTOR,
  RUNNING_ONE_MINUTE_MS,
  TASK_PEEK_WIDTH,
  EMPTY_PEEK_DATA,
  useHomeTaskPeekReadDwell,
  type HomeTaskAgentMeta,
  isHomeTaskUnreadDone,
  useHomeTaskComputers,
  buildHomeTaskAgentMeta,
  formatTaskElapsed,
  resolveTaskActivityTime,
  createHomeTasksElapsedClock,
  HomeTasksElapsedClockContext,
  taskHandoffMention,
  openHomeTaskGitArtifact,
  useHomeTaskPeekProgress,
  useTaskPeekSummary,
  HomeTaskPeekCardContent,
} from "./TaskPeekCard";

const PEEK_POINTER_INSET = 48;
const PEEK_CONVERSATION_SIDE_OFFSET = 8;
const PEEK_VIEWPORT_MARGIN = 12;
const PEEK_CARD_ESTIMATED_HEIGHT = 360;

interface TaskPeekPlacement {
  readonly side: "right" | "left" | "top" | "bottom";
  readonly align: "start" | "center" | "end";
  readonly sideOffset: number;
  readonly alignOffset: number;
}

function resolvePalettePeekPlacement(anchorEl: HTMLElement | null): TaskPeekPlacement {
  if (!anchorEl || typeof window === "undefined") {
    return { side: "right", align: "start", sideOffset: 18, alignOffset: -14 };
  }
  const rowRect = anchorEl.getBoundingClientRect();
  const paletteRect = anchorEl
    .closest<HTMLElement>(".chat-mention-palette")
    ?.getBoundingClientRect();
  const rightEdge = paletteRect ? paletteRect.right : rowRect.right;
  const leftEdge = paletteRect ? paletteRect.left : rowRect.left;
  const rightSpace = window.innerWidth - rightEdge;
  const leftSpace = leftEdge;
  const sideSpace = TASK_PEEK_WIDTH + PEEK_VIEWPORT_MARGIN + 10;
  if (rightSpace >= sideSpace) {
    const gapToPaletteRight = Math.max(0, Math.round(rightEdge - rowRect.right));
    return {
      side: "right",
      align: "start",
      sideOffset: gapToPaletteRight + 10,
      alignOffset: -14,
    };
  }
  if (leftSpace >= sideSpace) {
    const gapToPaletteLeft = Math.max(0, Math.round(rowRect.left - leftEdge));
    return {
      side: "left",
      align: "start",
      sideOffset: gapToPaletteLeft + 10,
      alignOffset: -14,
    };
  }
  return {
    side: "top",
    align: "start",
    sideOffset: 8,
    alignOffset: 0,
  };
}

function resolveConversationPeekPlacement(
  anchorEl: HTMLElement | null,
  pointerX?: number,
): TaskPeekPlacement {
  if (!anchorEl || typeof window === "undefined") {
    return {
      side: "bottom",
      align: "start",
      sideOffset: PEEK_CONVERSATION_SIDE_OFFSET,
      alignOffset: 0,
    };
  }
  const rect = anchorEl.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const spaceAbove = rect.top - PEEK_VIEWPORT_MARGIN;
  const spaceBelow = vh - rect.bottom - PEEK_VIEWPORT_MARGIN;
  const spaceRight = vw - rect.right - PEEK_VIEWPORT_MARGIN;
  const spaceLeft = rect.left - PEEK_VIEWPORT_MARGIN;

  const horizontalAlign: "start" | "center" | "end" =
    rect.left + TASK_PEEK_WIDTH <= vw - PEEK_VIEWPORT_MARGIN
      ? "start"
      : rect.right - TASK_PEEK_WIDTH >= PEEK_VIEWPORT_MARGIN
        ? "end"
        : "center";

  // Past the card's right edge, slide it along the row so it still sits under the pointer.
  const horizontalOffset =
    horizontalAlign === "start" && pointerX !== undefined
      ? Math.max(
          0,
          Math.min(
            pointerX - rect.left - TASK_PEEK_WIDTH + PEEK_POINTER_INSET,
            rect.width - TASK_PEEK_WIDTH,
          ),
        )
      : 0;

  const verticalAlign: "start" | "center" | "end" =
    rect.top + PEEK_CARD_ESTIMATED_HEIGHT <= vh - PEEK_VIEWPORT_MARGIN
      ? "start"
      : rect.bottom - PEEK_CARD_ESTIMATED_HEIGHT >= PEEK_VIEWPORT_MARGIN
        ? "end"
        : "center";

  if (spaceBelow >= PEEK_CARD_ESTIMATED_HEIGHT) {
    return {
      side: "bottom",
      align: horizontalAlign,
      sideOffset: PEEK_CONVERSATION_SIDE_OFFSET,
      alignOffset: horizontalOffset,
    };
  }
  if (spaceAbove >= PEEK_CARD_ESTIMATED_HEIGHT) {
    return {
      side: "top",
      align: horizontalAlign,
      sideOffset: PEEK_CONVERSATION_SIDE_OFFSET,
      alignOffset: horizontalOffset,
    };
  }
  if (spaceRight >= TASK_PEEK_WIDTH + PEEK_CONVERSATION_SIDE_OFFSET) {
    return {
      side: "right",
      align: verticalAlign,
      sideOffset: PEEK_CONVERSATION_SIDE_OFFSET,
      alignOffset: verticalAlign === "center" ? 0 : -8,
    };
  }
  if (spaceLeft >= TASK_PEEK_WIDTH + PEEK_CONVERSATION_SIDE_OFFSET) {
    return {
      side: "left",
      align: verticalAlign,
      sideOffset: PEEK_CONVERSATION_SIDE_OFFSET,
      alignOffset: verticalAlign === "center" ? 0 : -8,
    };
  }
  return {
    side: spaceBelow >= spaceAbove ? "bottom" : "top",
    align: horizontalAlign,
    sideOffset: PEEK_CONVERSATION_SIDE_OFFSET,
    alignOffset: horizontalOffset,
  };
}

function resolveTaskPeekPlacement(
  anchorEl: HTMLElement | null,
  mode: TaskPeekPlacementMode,
  pointerX?: number,
): TaskPeekPlacement {
  if (mode === "rail") return resolveTaskTooltipPlacement(anchorEl);
  return mode === "conversation"
    ? resolveConversationPeekPlacement(anchorEl, pointerX)
    : resolvePalettePeekPlacement(anchorEl);
}

const EMPTY_LOADED_THREAD_STORE = proxy<{
  readonly thread: Thread | null;
  readonly runs: ThreadService["store"]["runs"];
  readonly interactions: readonly Interaction[];
}>({
  thread: null,
  runs: [],
  interactions: [],
});

export interface TaskPeekOverlayProps {
  readonly threadId: string;
  readonly anchorElement: HTMLElement;
  readonly placementMode: TaskPeekPlacementMode;
  readonly openNonce: number;
  /** Pointer position when the peek opened, so it opens within reach on a wide row. */
  readonly pointerX?: number;
  readonly open: boolean;
  readonly onCancelClose: () => void;
  readonly onRequestClose: (threadId?: string) => void;
  readonly onDismissImmediate: (threadId?: string) => void;
  readonly onDismissAll: () => void;
  readonly onRestoreFocus?: () => void;
  readonly onLocateLatest?: () => void;
  readonly onSuspendForDrawer: (threadId?: string) => void;
  readonly onHoldOpenChange?: (held: boolean) => void;
  readonly onNavigateLocation?: (location: WorkbenchLocation) => void;
}

export function TaskPeekOverlay({
  threadId,
  anchorElement,
  placementMode,
  openNonce,
  pointerX,
  open,
  onCancelClose,
  onRequestClose,
  onDismissImmediate,
  onDismissAll,
  onRestoreFocus,
  onLocateLatest,
  onSuspendForDrawer,
  onHoldOpenChange,
  onNavigateLocation,
}: TaskPeekOverlayProps) {
  const { locale, t } = useDokodI18n();
  const assistant = useService(IAssistantService);
  const matters = useService(IAssistantMatters);
  const inbox = useService(IAssistantInbox);
  const localGitDiff = useService(ILocalGitDiffDrawer);
  const sidebar = useService(ICompanionSidebar);
  const driveViewer = useService(IDriveItemViewer);
  const webPreview = useService(IWebPreview);
  const workbench = useService(IAgentWorkbench);

  const assistantState = useSnapshot(assistant.store);
  const handoffsState = useSnapshot(assistant.handoffs.store);
  const inboxState = useSnapshot(inbox.store);
  const workbenchState = useSnapshot(workbench.store);
  const unreadState = useSnapshot(homeTasksUnreadStore);
  const isGlobalViewerOpen = useSnapshot(driveViewer.store).open;

  const [stepsExpanded, setStepsExpanded] = useState(false);
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const [pendingStop, setPendingStop] = useState<PendingTaskStop | null>(null);
  const requestStopTask = useCallback(
    (threadId: string, control: Element) => setPendingStop(togglePendingTaskStop(threadId, control)),
    [],
  );
  const dialogLayer = anchorElement.closest(
    '[data-slot="dialog-content"], [data-slot="alert-dialog-content"]',
  )
    ? "nested"
    : "default";
  const {
    actions: taskArchive,
    dialog: taskArchiveDialog,
    confirmOpen: archiveConfirmOpen,
  } = useTaskArchive(workbench, {
    interactionBoundary: TASK_PEEK_OVERLAY_BOUNDARY,
    layer: dialogLayer,
  });
  const confirmDialogOpen = pendingStop !== null || archiveConfirmOpen;
  const peekHoldOpen = isTaskPeekHeldOpen({
    actionsMenuOpen,
    confirmDialogOpen,
    globalViewerOpen: isGlobalViewerOpen,
  });
  const peekHoldOpenRef = useRef(peekHoldOpen);
  peekHoldOpenRef.current = peekHoldOpen;
  const prevConfirmDialogOpenRef = useRef(confirmDialogOpen);
  const confirmDialogDismissedAllRef = useRef(false);

  useEffect(() => {
    onHoldOpenChange?.(peekHoldOpen);
  }, [onHoldOpenChange, peekHoldOpen]);

  useEffect(
    () => () => {
      onHoldOpenChange?.(false);
    },
    [onHoldOpenChange],
  );

  useEffect(() => {
    const wasOpen = prevConfirmDialogOpenRef.current;
    prevConfirmDialogOpenRef.current = confirmDialogOpen;
    if (confirmDialogOpen) {
      confirmDialogDismissedAllRef.current = false;
      return;
    }
    if (wasOpen && !confirmDialogOpen && open && !actionsMenuOpen && !isGlobalViewerOpen) {
      if (!confirmDialogDismissedAllRef.current && placementMode === "palette") {
        onRestoreFocus?.();
      }
      window.requestAnimationFrame(() => {
        if (typeof document === "undefined") return;
        if (!document.querySelector(".dokod-home-task-peek:hover")) {
          onRequestClose(threadId);
        }
      });
    }
  }, [
    actionsMenuOpen,
    confirmDialogOpen,
    isGlobalViewerOpen,
    onRequestClose,
    onRestoreFocus,
    open,
    placementMode,
    threadId,
  ]);

  const [fetchedMetadata, setFetchedMetadata] = useState<Thread | null>(() =>
    workbench.taskProgress.peekThreadMetadata(threadId),
  );

  const directoryThread = workbenchState.threadsById[threadId];
  const loadedTaskThread = workbench.peekLoadedThread(threadId);
  const loadedThreadState = useSnapshot(loadedTaskThread?.store ?? EMPTY_LOADED_THREAD_STORE);
  const loadedThread = loadedTaskThread ? loadedThreadState.thread : null;
  const loadedThreadRuns = loadedTaskThread ? loadedThreadState.runs : undefined;
  const loadedThreadInteractions = loadedTaskThread ? loadedThreadState.interactions : undefined;
  const hasDirectoryThread = Boolean(directoryThread);

  // Reuse the live directory first; only fetch HTTP-only read-only thread metadata when missing or refreshing preview (never wakes any sandbox).
  useEffect(() => {
    setStepsExpanded(false);
    if (hasDirectoryThread) {
      workbench.taskProgress.refreshPreview(threadId);
      return;
    }
    const cached = workbench.taskProgress.peekThreadMetadata(threadId);
    setFetchedMetadata(cached?.id === threadId ? cached : null);
    let cancelled = false;
    void workbench.taskProgress
      .readThreadMetadata(threadId)
      .then((metaThread) => {
        if (!cancelled && metaThread?.id === threadId) {
          setFetchedMetadata(metaThread);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [hasDirectoryThread, threadId, workbench]);

  useEffect(() => {
    if (!open) return;
    if (!anchorElement.isConnected) {
      if (!peekHoldOpenRef.current) {
        onDismissImmediate(threadId);
      }
      return;
    }
    const handleWindowScroll = (event: Event) => {
      if (peekHoldOpenRef.current) return;
      const target = event.target instanceof Element ? event.target : null;
      if (
        target?.closest(`.dokod-home-task-peek, ${TASK_PEEK_AUXILIARY_OVERLAY_SELECTOR}`)
      ) {
        return;
      }
      onDismissImmediate(threadId);
    };
    window.addEventListener("scroll", handleWindowScroll, { capture: true, passive: true });
    return () => {
      window.removeEventListener("scroll", handleWindowScroll, true);
    };
  }, [anchorElement, onDismissImmediate, open, threadId]);

  const thread = useMemo<Thread | null>(() => {
    const fetched = fetchedMetadata?.id === threadId ? fetchedMetadata : null;
    return resolveTaskPeekLiveThread({
      directoryThread,
      loadedThread,
      fetchedMetadata: fetched,
      loadedRuns: loadedThreadRuns,
      loadedInteractions: loadedThreadInteractions,
    });
  }, [
    directoryThread,
    fetchedMetadata,
    loadedThread,
    loadedThreadInteractions,
    loadedThreadRuns,
    threadId,
  ]);

  const homeComputers = useHomeTaskComputers(true);

  const status = useMemo<HomeTaskStatus>(
    () => (thread ? resolveHomeTaskStatus(thread) : "done"),
    [thread],
  );
  const unreadDone = Boolean(thread && isHomeTaskUnreadDone(thread, status));
  const peekRead = Boolean(thread && unreadDone && isHomeTaskPeekRead(thread, unreadState));
  useHomeTaskPeekReadDwell(
    Boolean(open && thread && status === "done" && unreadDone && !peekRead),
    thread?.id ?? "",
    thread ? resolveHomeTaskPeekReadToken(thread) : "",
    () => {
      if (thread?.progress?.canMarkDone) {
        void workbench.taskProgress.markDone(thread, true);
      }
    },
  );
  const title = thread ? threadLabel(thread) : "";
  const isCompleted = status === "done" || status === "stopped" || status === "failed";

  const runningStartedAtMs = useMemo(
    () =>
      thread && status === "running"
        ? threadWorkStartMs(thread)
        : undefined,
    [thread, status],
  );

  const [elapsedClock] = useState(createHomeTasksElapsedClock);
  const fastRunningTick =
    runningStartedAtMs !== undefined && Date.now() - runningStartedAtMs < RUNNING_ONE_MINUTE_MS;
  useLayoutEffect(() => {
    if (!open || runningStartedAtMs === undefined) return;
    elapsedClock.tick();
  }, [elapsedClock, open, runningStartedAtMs]);
  useVisibleInterval(
    () => {
      elapsedClock.tick();
    },
    runningStartedAtMs === undefined ? null : fastRunningTick ? 1000 : 15_000,
    { enabled: open && runningStartedAtMs !== undefined },
  );

  const formatTaskTime = useCallback(
    (iso: string) => {
      if (!iso) return "";
      const relative = progressTimeLabel(iso);
      const parsed = Date.parse(iso);
      if (Number.isFinite(parsed) && Date.now() - parsed >= 7 * 24 * 60 * 60 * 1000) {
        return formatLocaleDateTime(iso, { month: "short", day: "numeric" }, locale);
      }
      return relative;
    },
    [locale],
  );

  const completedDurationMs = useMemo(
    () =>
      thread && isCompleted
        ? threadWorkDurationMs(thread)
        : undefined,
    [isCompleted, thread],
  );
  const completedDurationLabel =
    completedDurationMs !== undefined
      ? formatTaskElapsed(completedDurationMs, t, { minOneSecond: true })
      : null;
  const lastActivityAt = thread ? resolveTaskActivityTime(thread) : "";
  const timeLabel =
    isCompleted || runningStartedAtMs !== undefined ? "" : formatTaskTime(lastActivityAt);
  const peekTimeLabel = isCompleted
    ? (completedDurationLabel ?? formatTaskTime(lastActivityAt))
    : timeLabel;

  const meta = useMemo<HomeTaskAgentMeta>(
    () =>
      thread
        ? buildHomeTaskAgentMeta(thread, {
            ...homeComputers,
            management: workbench.management,
            t,
          })
        : {
            agentComputerId: "",
            agentKey: "",
            agentLabel: "",
            computerLabel: "",
            computerLocation: "cloud",
            model: "",
            reasoningEffort: "",
            workspaceComputerId: "",
            workspaceLabel: "",
            workspaceLocation: "cloud",
          },
    [homeComputers, thread, t, workbench.management],
  );

  const peek = useMemo<HomeTaskPeekData>(() => {
    if (!thread) return EMPTY_PEEK_DATA;
    const handoffById = new Map<string, import("../../handoffs/contract").AgentHandoff>();
    const ingestHandoffs = (
      handoffs: readonly import("../../handoffs/contract").AgentHandoff[],
    ) => {
      for (const handoff of handoffs) {
        if (handoff.handoffId) handoffById.set(handoff.handoffId, handoff);
      }
    };
    for (const view of Object.values(assistantState.routerViews)) {
      ingestHandoffs(view.handoffs);
    }
    ingestHandoffs(handoffsState.handoffs);
    return buildHomeTaskPeekData({
      thread,
      status,
      handoffs: [...handoffById.values()],
      inboxItems: inboxState.items,
    });
  }, [
    assistantState.routerViews,
    handoffsState.handoffs,
    inboxState.items,
    thread,
    status,
  ]);

  const peekSummary = useTaskPeekSummary(peek, title, meta.workspaceLocation);
  const runningProgress = useHomeTaskPeekProgress(threadId, status, peek, open, {
    subscribeLive: status === "running" && Boolean(thread && !isWorkingAfterRunEnded(thread)),
  });

  const sidebarScopeKey = workbenchSidebarScopeKey({
    surface: workbenchState.surface,
    assistantThreadId: workbenchState.assistantThreadId,
  });

  const handleSelectThread = useCallback(
    (targetThreadId: string) => {
      onDismissAll();
      if (anchorElement.closest(".dokod-matter-dialog") && matters.store.selectedMatterId) {
        matters.controller?.selectTaskDetail(targetThreadId);
        return;
      }
      if (matters.store.selectedMatterId) matters.exitMatter();
      void workbench.openById(targetThreadId, { forceDrawer: true });
    },
    [anchorElement, matters, onDismissAll, workbench],
  );
  const handlePrefetchThread = useCallback(
    (targetThreadId: string) => {
      workbench.prefetchThread(targetThreadId);
    },
    [workbench],
  );

  const handleOpenArtifact = useCallback(
    (targetThreadId: string, artifact: HomeTaskPrimaryArtifact) => {
      if (artifact.kind === "git-diff") {
        onSuspendForDrawer(threadId);
        if (matters.store.selectedMatterId) matters.exitMatter();
        openHomeTaskGitArtifact({
          artifact,
          thread,
          meta,
          workspace: meta.workspaceComputerId ? homeComputers.computerById.get(meta.workspaceComputerId) : undefined,
          diff: peek.diff,
          localGitDiff,
          sidebar,
        });
        return;
      }
      playUiSound("tick");
      if (artifact.kind === "external-link") {
        onDismissImmediate(threadId);
        if (!openDesktopBrowserPanel(sidebar, sidebarScopeKey, artifact.url)) {
          window.open(artifact.url, "_blank", "noopener,noreferrer");
        }
        return;
      }
      if (artifact.kind === "web-preview") {
        if (openDesktopBrowserPanel(sidebar, sidebarScopeKey, artifact.url)) {
          onDismissImmediate(threadId);
        } else if (sidebarScopeKey) {
          const fallbackError = webPreview.open(artifact.url, sidebarScopeKey);
          if (fallbackError) {
            onDismissImmediate(threadId);
            window.open(artifact.url, "_blank", "noopener,noreferrer");
          } else {
            onSuspendForDrawer(threadId);
          }
        } else {
          onDismissImmediate(threadId);
          window.open(artifact.url, "_blank", "noopener,noreferrer");
        }
        return;
      }
      if (artifact.kind === "drive-item") {
        if (sidebarScopeKey) {
          onSuspendForDrawer(threadId);
          webPreview.openDriveItem({
            scopeKey: sidebarScopeKey,
            itemId: artifact.itemId,
            name: artifact.label,
            mimeType: artifact.mimeType,
          });
        } else {
          handleSelectThread(targetThreadId);
        }
        return;
      }
      if (artifact.kind === "attachment") {
        if (sidebarScopeKey) {
          onSuspendForDrawer(threadId);
          webPreview.openAttachment({
            scopeKey: sidebarScopeKey,
            attachmentId: artifact.attachmentId,
            name: artifact.label,
            mimeType: artifact.mimeType,
            resolver: workbench.previewAttachments,
          });
        } else {
          handleSelectThread(targetThreadId);
        }
      }
    },
    [
      handleSelectThread,
      localGitDiff,
      matters,
      meta,
      onDismissImmediate,
      onSuspendForDrawer,
      peek.diff,
      thread,
      threadId,
      sidebar,
      sidebarScopeKey,
      webPreview,
      workbench.previewAttachments,
      homeComputers,
    ],
  );

  const handleOpenDeliverable = useCallback(
    (targetThreadId: string, deliverable: HomeTaskDeliverable) => {
      playUiSound("tick");
      if (deliverable.kind === "web-preview" || deliverable.kind === "external-link") {
        if (!openDesktopBrowserPanel(sidebar, sidebar.store.scopeKey, deliverable.url)) {
          window.open(deliverable.url, "_blank", "noopener,noreferrer");
        }
        return;
      }
      const taskDeliverables = peek.deliverables.length > 0 ? peek.deliverables : [deliverable];
      const galleryEntries: DriveViewerEntry[] = [];
      let targetIndex = -1;
      const toViewerEntry = (item: HomeTaskDeliverable) =>
        deliverableToViewerEntry(item, workbench.previewAttachments, inbox);
      for (const item of taskDeliverables) {
        const entry = toViewerEntry(item);
        if (!entry) continue;
        if (item.key === deliverable.key) {
          targetIndex = galleryEntries.length;
        }
        galleryEntries.push(entry);
      }
      if (targetIndex === -1) {
        const fallbackEntry = toViewerEntry(deliverable);
        if (fallbackEntry) {
          targetIndex = galleryEntries.length;
          galleryEntries.push(fallbackEntry);
        }
      }
      if (galleryEntries.length > 0 && targetIndex >= 0) {
        driveViewer.openGallery(galleryEntries, targetIndex);
        return;
      }
      handleSelectThread(targetThreadId);
    },
    [driveViewer, handleSelectThread, peek.deliverables, workbench.previewAttachments],
  );

  const handleOpenAgent = useCallback(
    (computerId: string, agentKey: string) => {
      if (!computerId || !agentKey) return;
      playUiSound("tick");
      onDismissAll();
      requestAgentSpotlight(agentRefKey({ computerId, agentKey }));
      void workbench.restoreLocation({ surface: "computers" }).then(() => {
        onNavigateLocation?.(workbench.location);
      });
    },
    [onDismissAll, onNavigateLocation, workbench],
  );

  const handleOpenWorkspace = useCallback(
    (computerId: string) => {
      if (!computerId) return;
      playUiSound("tick");
      onDismissAll();
      requestWorkspaceSpotlight(computerId);
      void workbench.restoreLocation({ surface: "workspaces" }).then(() => {
        onNavigateLocation?.(workbench.location);
      });
    },
    [onDismissAll, onNavigateLocation, workbench],
  );

  const handleHandoffTask = useCallback(
    (targetThreadId: string, targetTitle: string) => {
      const mention = taskHandoffMention(targetThreadId, targetTitle);
      if (!mention) return;
      playUiSound("tick");
      onDismissAll();
      if (workbench.store.surface !== "home") matters.exitMatter();
      assistant.stageMention(mention);
      if (workbench.store.surface !== "home") {
        workbench.navigate("home");
        onNavigateLocation?.(workbench.location);
      }
    },
    [assistant, matters, onDismissAll, onNavigateLocation, workbench],
  );

  const handleTogglePinned = useCallback(
    (targetThreadId: string) => {
      playUiSound("tick");
      void workbench.toggleThreadPinned(targetThreadId);
    },
    [workbench],
  );

  const { copy: copyThreadLink } = useCopyFeedback({
    copiedLabel: t("assistant.tasksRail.toast.threadLinkCopied"),
    failedLabel: t("assistant.tasksRail.toast.copyThreadLinkFailed"),
  });

  const handleCopyThreadLink = useCallback(
    (targetThreadId: string) => {
      if (!targetThreadId || typeof window === "undefined") return;
      const url = `${window.location.origin}/tasks?thread=${encodeURIComponent(targetThreadId)}`;
      void copyThreadLink(url, { playSound: true });
    },
    [copyThreadLink],
  );

  const handleStopTask = useCallback(
    (targetThreadId: string) => {
      playUiSound("tick");
      void workbench
        .stopThread(targetThreadId)
        .then((outcome) => {
          if (outcome === "already_ended") {
            toast(t("agent.conversation.taskTrace.alreadyEndedToast"));
            return;
          }
          toast.success(t("agent.conversation.taskTrace.stopRequestedToast"));
        })
        .catch((error: unknown) => {
          toast.error(errorMessage(error, t("agent.conversation.taskTrace.stopFailed")));
        });
    },
    [t, workbench],
  );

  const handleToggleArchive = useCallback(
    (targetThreadId: string, currentlyArchived: boolean): boolean => {
      if (currentlyArchived) {
        void taskArchive.unarchive([targetThreadId]);
        return false;
      }
      // Resolve live status directly from stores at click time so a task that
      // just started running after the peek opened never skips confirmation.
      const liveDirectoryThread = workbench.store.threadsById[targetThreadId];
      const liveLoaded = workbench.peekLoadedThread(targetThreadId);
      const liveMetadata =
        workbench.taskProgress.peekThreadMetadata(targetThreadId) ??
        (fetchedMetadata?.id === targetThreadId ? fetchedMetadata : null);
      const liveThread = resolveTaskPeekLiveThread({
        directoryThread: liveDirectoryThread,
        loadedThread: liveLoaded?.store.thread ?? null,
        fetchedMetadata: liveMetadata,
        loadedRuns: liveLoaded?.store.runs,
        loadedInteractions: liveLoaded?.store.interactions,
      });
      const liveStatus = liveThread ? resolveHomeTaskStatus(liveThread) : status;
      return taskArchive.confirmThen(liveStatus, () => {
        confirmDialogDismissedAllRef.current = true;
        void taskArchive.archive([targetThreadId]);
        if (workbench.store.taskDrawerThreadId === targetThreadId) {
          workbench.closeTaskDrawer();
        }
        onDismissAll();
      });
    },
    [fetchedMetadata, onDismissAll, status, taskArchive, workbench],
  );

  // The multi-task menu is portaled outside the matter dialog.
  const inMatterOverflow =
    Boolean(useSnapshot(matters.store).selectedMatterId) &&
    anchorElement.matches(".dokod-origin-header__task-menu-item");
  const taskActions = useMemo<TaskPeekActions>(() => {
    const state = thread
      ? resolveTaskPeekActionState({
          thread,
          status,
          stoppingThreadIds: workbenchState.stoppingThreadIds,
        })
      : {
          pinned: false,
          archived: false,
          canStop: false,
          stopping: false,
        };
    return {
      ...state,
      canViewDetails: !inMatterOverflow,
      onHandoffTask: handleHandoffTask,
      handoffMention: taskHandoffMention,
      onTogglePinned: handleTogglePinned,
      onCopyThreadLink: handleCopyThreadLink,
      onLocateLatest,
      onStopTask: requestStopTask,
      onToggleArchive: handleToggleArchive,
    };
  }, [
    handleCopyThreadLink,
    handleHandoffTask,
    handleToggleArchive,
    handleTogglePinned,
    inMatterOverflow,
    onLocateLatest,
    status,
    thread,
    workbenchState.stoppingThreadIds,
  ]);

  const placement = useMemo(() => {
    void openNonce;
    return resolveTaskPeekPlacement(anchorElement, placementMode, pointerX);
  }, [anchorElement, openNonce, placementMode, pointerX]);

  const stopConfirmDialog = (
    <StopTaskConfirmPopover
      pending={pendingStop}
      zIndex={resolveFloatingHoverZIndex(anchorElement)}
      interactionBoundary={TASK_PEEK_OVERLAY_BOUNDARY}
      onClose={() => setPendingStop(null)}
      onConfirm={(id) => {
        confirmDialogDismissedAllRef.current = true;
        setPendingStop(null);
        handleStopTask(id);
        onDismissAll();
      }}
    />
  );

  if (!thread || !anchorElement.isConnected) {
    if (!confirmDialogOpen) {
      return null;
    }
    return (
      <>
        {taskArchiveDialog}
        {stopConfirmDialog}
      </>
    );
  }

  const statusLabel = t(`assistant.tasksRail.status.${status}`);
  const hasDeliverables = peek.deliverables.length > 0;
  const showHeaderDiff =
    Boolean(peek.diff) &&
    peek.pullRequests.length === 0 &&
    (hasDeliverables || peek.primaryArtifact?.kind !== "git-diff");
  const canToggleSteps =
    Boolean(peek.stepsProgress) &&
    (status === "running" || status === "stopping" || status === "waiting");

  const ignoreOutsideSelector =
    placementMode === "palette"
      ? `.chat-mention-palette, ${TASK_PEEK_AUXILIARY_OVERLAY_SELECTOR}`
      : `.dokod-origin-header__menu, ${TASK_PEEK_AUXILIARY_OVERLAY_SELECTOR}`;

  return (
    <HomeTasksElapsedClockContext.Provider value={elapsedClock}>
      <FloatingHoverPopover
        open={open}
        anchorElement={anchorElement}
        data-composer-palette-portal={placementMode === "palette" ? "true" : undefined}
        data-task-peek-source={placementMode}
        side={placement.side}
        align={placement.align}
        alignOffset={placement.alignOffset}
        sideOffset={placement.sideOffset}
        collisionPadding={PEEK_VIEWPORT_MARGIN}
        holdOpen={peekHoldOpen}
        ignoreOutsideSelector={ignoreOutsideSelector}
        className="dokod-home-task-peek"
        style={
          {
            "--dokod-task-peek-width": `${TASK_PEEK_WIDTH}px`,
            "--dokod-task-peek-bridge": resolveTaskPeekOverlayBridgeWidth(placementMode, placement),
          } as CSSProperties
        }
        onMouseDown={
          placementMode === "palette" ? (event) => event.preventDefault() : undefined
        }
        onEscapeKeyDown={(event) => {
          if (
            peekHoldOpen ||
            document.querySelector(
              `.drive-lightbox-shell, .dokod-home-task-peek__followup-popover, .${TASK_PEEK_ACTIONS_MENU_CLASS}, ${TASK_PEEK_OVERLAY_BOUNDARY_SELECTOR}`,
            )
          ) {
            event.preventDefault();
          }
        }}
        onDismiss={() => {
          if (!peekHoldOpen) {
            onDismissImmediate(threadId);
          }
        }}
        onPointerEnter={(event) => {
          if (event.pointerType !== "mouse") return;
          onCancelClose();
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "mouse") return;
          if (peekHoldOpen) return;
          const relatedEl =
            event.relatedTarget instanceof Element ? event.relatedTarget : null;
          if (
            relatedEl &&
            (anchorElement.contains(relatedEl) ||
              relatedEl.closest(TASK_PEEK_AUXILIARY_OVERLAY_SELECTOR))
          ) {
            return;
          }
          onRequestClose(threadId);
        }}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <HomeTaskPeekCardContent
          threadId={threadId}
          title={title}
          status={status}
          statusLabel={statusLabel}
          timeLabel={timeLabel}
          runningStartedAtMs={runningStartedAtMs}
          peekTimeLabel={peekTimeLabel}
          peek={peek}
          peekSummary={peekSummary}
          runningProgress={runningProgress}
          meta={meta}
          isPeekOpen={open}
          canToggleSteps={canToggleSteps}
          stepsExpanded={stepsExpanded}
          onToggleSteps={() => setStepsExpanded((prev) => !prev)}
          showHeaderDiff={showHeaderDiff}
          hasDeliverables={hasDeliverables}
          previewAttachments={workbench.previewAttachments}
          onPeekDismiss={() => onDismissImmediate(threadId)}
          onPeekDismissOutside={
            placementMode === "palette" ? onDismissAll : () => onDismissImmediate(threadId)
          }
          onRestoreFocus={placementMode === "palette" ? onRestoreFocus : undefined}
          onPeekSuspendForDrawer={() => onSuspendForDrawer(threadId)}
          onPeekCancelClose={onCancelClose}
          onPeekRequestClose={onRequestClose}
          onSelectThread={handleSelectThread}
          onPrefetchThread={handlePrefetchThread}
          onOpenDeliverable={handleOpenDeliverable}
          onOpenArtifact={handleOpenArtifact}
          onOpenAgent={handleOpenAgent}
          onOpenWorkspace={handleOpenWorkspace}
          taskActions={taskActions}
          onActionsMenuOpenChange={setActionsMenuOpen}
        />
      </FloatingHoverPopover>
      {taskArchiveDialog}
      {stopConfirmDialog}
    </HomeTasksElapsedClockContext.Provider>
  );
}
