import { HOVER_OPEN_DELAY_MS } from "@dokod/ui-system/hover-timing";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { InstantiationContext, useService, type IInstantiationService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { FallbackErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import {
  PromptThreadPeekContext,
  type PromptThreadPeekController,
  type TaskPeekDismissOptions,
  type TaskPeekPlacementMode,
} from "../../../shared/chat/promptThreadPeekContext";
import { IAgentWorkbench, type WorkbenchLocation, type WorkbenchSurface } from "../../agent/contract";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { IDriveItemViewer } from "../../drive/contract";
import { IWorkspaceLiveThreads } from "../../workspaces/contract";
import {
  IAssistantInbox,
  ILocalGitDiffDrawer,
  IPullRequestViewerService,
  type IAssistantService,
} from "../contract";
import { TASK_PEEK_OVERLAY_BOUNDARY_SELECTOR } from "../domain/taskPeekActions";

const taskPeekOverlay = preloadableLazy(() =>
  import("./TaskPeekOverlay").then(({ TaskPeekOverlay }) => ({
    default: TaskPeekOverlay,
  })),
  "taskPeek",
);
const LazyTaskPeekOverlay = taskPeekOverlay.Component;

interface ActiveTaskPeekTarget {
  readonly threadId: string;
  readonly anchorElement: HTMLElement;
  readonly fallbackAnchorElement?: HTMLElement | null;
  readonly placementMode: TaskPeekPlacementMode;
  readonly openNonce: number;
  /** Whether the card may refresh and subscribe; until then it shows what the page holds. */
  readonly syncEnabled: boolean;
  readonly pointerX?: number;
  readonly onDismissPalette?: () => void;
}

interface SuspendedTaskPeekState {
  readonly target: ActiveTaskPeekTarget;
  readonly surface: WorkbenchSurface;
  readonly assistantThreadId: string;
  readonly taskDrawerOpenSeq: number;
  readonly composerFocusRevision: number;
  openedDrawer: boolean;
}

/** A card opened from a conversation shows the page's data at once and refreshes after this rest. */
const TASK_PEEK_CONVERSATION_SYNC_DELAY_MS = 500;
const TASK_PEEK_SCROLL_COOLDOWN_MS = 220;
const TASK_PEEK_SWITCH_DELAY_MS = 45;
const TASK_PEEK_CLOSE_DELAY_MS = 190;
const TASK_PEEK_CLOSE_UNMOUNT_MS = 220;

const PEEK_KEEP_OPEN_SELECTOR =
  `.dokod-home-task-peek, .dokod-home-task-peek__deliverable-preview, .dokod-home-task-peek__followup-popover, ${TASK_PEEK_OVERLAY_BOUNDARY_SELECTOR}, .drive-lightbox-shell, .drive-lightbox-overlay`;

function isAnchorVisibleInViewport(element: HTMLElement | null | undefined): element is HTMLElement {
  if (!element || !element.isConnected || typeof window === "undefined") return false;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 && rect.height <= 0) return false;
  return (
    rect.bottom > 0 &&
    rect.top < window.innerHeight &&
    rect.right > 0 &&
    rect.left < window.innerWidth
  );
}

function ActiveTaskPeekHost({
  target,
  open,
  getInstantiationService,
  onCancelClose,
  onRequestClose,
  onDismissImmediate,
  onDismissAll,
  onSuspendForDrawer,
  onHoldOpenChange,
  onNavigateLocation,
}: {
  target: ActiveTaskPeekTarget;
  open: boolean;
  getInstantiationService: () => IInstantiationService;
  onCancelClose: () => void;
  onRequestClose: (threadId?: string) => void;
  onDismissImmediate: (threadId?: string) => void;
  onDismissAll: () => void;
  onSuspendForDrawer: (threadId?: string) => void;
  onHoldOpenChange: (held: boolean) => void;
  onNavigateLocation?: (location: WorkbenchLocation) => void;
}) {
  const scope = useMemo(() => getInstantiationService(), [getInstantiationService]);
  return (
    <InstantiationContext instantiationService={scope}>
      <FallbackErrorBoundary fallback={null} resetKey={String(target.openNonce)}>
        <Suspense fallback={null}>
          <LazyTaskPeekOverlay
            threadId={target.threadId}
            anchorElement={target.anchorElement}
            placementMode={target.placementMode}
            openNonce={target.openNonce}
            syncEnabled={target.syncEnabled}
            pointerX={target.pointerX}
            open={open}
            onCancelClose={onCancelClose}
            onRequestClose={onRequestClose}
            onDismissImmediate={onDismissImmediate}
            onDismissAll={onDismissAll}
            onSuspendForDrawer={onSuspendForDrawer}
            onHoldOpenChange={onHoldOpenChange}
            onNavigateLocation={onNavigateLocation}
          />
        </Suspense>
      </FallbackErrorBoundary>
    </InstantiationContext>
  );
}

export interface ThreadMentionPeekProviderProps {
  readonly assistantService?: IAssistantService;
  readonly getInstantiationService: () => IInstantiationService;
  readonly onNavigateLocation?: (location: WorkbenchLocation) => void;
  readonly children: ReactNode;
}

export function ThreadMentionPeekProvider({
  assistantService,
  getInstantiationService,
  onNavigateLocation,
  children,
}: ThreadMentionPeekProviderProps) {
  const driveViewer = useService(IDriveItemViewer);
  const inbox = useService(IAssistantInbox);
  const pullRequestViewer = useService(IPullRequestViewerService);
  const localGitDiff = useService(ILocalGitDiffDrawer);
  const sidebar = useService(ICompanionSidebar);
  const workbench = useService(IAgentWorkbench);
  const liveThreads = useService(IWorkspaceLiveThreads);

  const inboxState = useSnapshot(inbox.store);
  const prDrawerOpen = Boolean(useSnapshot(pullRequestViewer.store).active);
  const localDiffOpen = useSnapshot(localGitDiff.store).open;
  const sidebarState = useSnapshot(sidebar.store);
  const workbenchState = useSnapshot(workbench.store);
  const liveOverviewOpen = useSnapshot(liveThreads.store).open;

  const temporaryRightPaneOpen = Boolean(
    inboxState.selectedId ||
      prDrawerOpen ||
      inboxState.preview ||
      localDiffOpen ||
      (sidebarState.scopeKey && sidebarState.open),
  );
  const anyRightDrawerOpen = Boolean(
    temporaryRightPaneOpen || workbenchState.taskDrawerThreadId || liveOverviewOpen,
  );

  const [activeTarget, setActiveTarget] = useState<ActiveTaskPeekTarget | null>(null);
  const [isOpen, setIsOpen] = useState(false);

  const activeTargetRef = useRef<ActiveTaskPeekTarget | null>(null);
  activeTargetRef.current = activeTarget;
  const isOpenRef = useRef(false);
  isOpenRef.current = isOpen;
  const openNonceRef = useRef(0);
  const suspendedTargetRef = useRef<SuspendedTaskPeekState | null>(null);
  const suspendVerifyRafRef = useRef<number | null>(null);
  const anyRightDrawerOpenRef = useRef(anyRightDrawerOpen);
  anyRightDrawerOpenRef.current = anyRightDrawerOpen;

  const openTimerRef = useRef<number | null>(null);
  const syncTimerRef = useRef<number | null>(null);
  const pendingPlacementModeRef = useRef<TaskPeekPlacementMode | null>(null);
  const lastScrollAtRef = useRef(0);
  const closeTimerRef = useRef<number | null>(null);
  const unmountTimerRef = useRef<number | null>(null);
  const peekHeldOpenRef = useRef(false);
  const externalPeekHostsRef = useRef<
    Set<{ readonly dismiss: () => void; readonly isHeldOpen?: () => boolean }>
  >(new Set());

  const clearSuspendVerifyRaf = useCallback(() => {
    if (suspendVerifyRafRef.current !== null) {
      window.cancelAnimationFrame(suspendVerifyRafRef.current);
      suspendVerifyRafRef.current = null;
    }
  }, []);

  const clearSuspended = useCallback(() => {
    clearSuspendVerifyRaf();
    suspendedTargetRef.current = null;
  }, [clearSuspendVerifyRaf]);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    pendingPlacementModeRef.current = null;
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (unmountTimerRef.current !== null) {
      window.clearTimeout(unmountTimerRef.current);
      unmountTimerRef.current = null;
    }
  }, []);

  const enableSync = useCallback((openNonce?: number) => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    setActiveTarget((prev) =>
      prev && !prev.syncEnabled && (openNonce === undefined || prev.openNonce === openNonce)
        ? { ...prev, syncEnabled: true }
        : prev,
    );
  }, []);

  useEffect(() => {
    const handleScrollActivity = (event: Event) => {
      if (
        event.target instanceof Element &&
        event.target.closest(PEEK_KEEP_OPEN_SELECTOR)
      ) {
        return;
      }
      lastScrollAtRef.current = performance.now();
      if (
        openTimerRef.current !== null &&
        pendingPlacementModeRef.current === "conversation"
      ) {
        window.clearTimeout(openTimerRef.current);
        openTimerRef.current = null;
        pendingPlacementModeRef.current = null;
      }
    };
    window.addEventListener("wheel", handleScrollActivity, { capture: true, passive: true });
    window.addEventListener("scroll", handleScrollActivity, { capture: true, passive: true });
    return () => {
      window.removeEventListener("wheel", handleScrollActivity, true);
      window.removeEventListener("scroll", handleScrollActivity, true);
    };
  }, []);

  useEffect(
    () => () => {
      clearTimers();
      clearSuspended();
    },
    [clearSuspended, clearTimers],
  );

  const isAnyExternalPeekHostHeldOpen = useCallback(() => {
    for (const host of externalPeekHostsRef.current) {
      if (host.isHeldOpen?.()) return true;
    }
    return false;
  }, []);

  const dismissExternalPeekHosts = useCallback(() => {
    for (const host of externalPeekHostsRef.current) {
      if (host.isHeldOpen?.()) continue;
      host.dismiss();
    }
  }, []);

  const keepOpen = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (unmountTimerRef.current !== null) {
      window.clearTimeout(unmountTimerRef.current);
      unmountTimerRef.current = null;
    }
    if (activeTargetRef.current && !isOpenRef.current) {
      isOpenRef.current = true;
      setIsOpen(true);
    }
  }, []);

  const closeImmediately = useCallback(
    (onlyThreadId?: string, options?: TaskPeekDismissOptions) => {
      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current);
        openTimerRef.current = null;
      }
      pendingPlacementModeRef.current = null;
      if (options?.respectHoldOpen && peekHeldOpenRef.current) {
        return;
      }
      if (!options?.preserveSuspended) {
        const suspended = suspendedTargetRef.current;
        if (suspended && (!onlyThreadId || suspended.target.threadId === onlyThreadId)) {
          clearSuspended();
        }
      }
      const current = activeTargetRef.current;
      if (!current) return;
      if (onlyThreadId && current.threadId !== onlyThreadId) return;
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      if (unmountTimerRef.current !== null) {
        window.clearTimeout(unmountTimerRef.current);
        unmountTimerRef.current = null;
      }
      setIsOpen(false);
      setActiveTarget(null);
    },
    [clearSuspended],
  );

  const handleHoldOpenChange = useCallback(
    (held: boolean) => {
      peekHeldOpenRef.current = held;
      if (held) {
        keepOpen();
      }
    },
    [keepOpen],
  );

  const scheduleClose = useCallback(
    (onlyThreadId?: string) => {
      if (driveViewer.store.open || peekHeldOpenRef.current) return;
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        if (driveViewer.store.open || peekHeldOpenRef.current) return;
        const current = activeTargetRef.current;
        if (!current) return;
        if (onlyThreadId && current.threadId !== onlyThreadId) return;
        setIsOpen(false);
        if (unmountTimerRef.current !== null) {
          window.clearTimeout(unmountTimerRef.current);
        }
        unmountTimerRef.current = window.setTimeout(() => {
          unmountTimerRef.current = null;
          if (!isOpenRef.current) {
            setActiveTarget((prev) => {
              if (!prev) return null;
              if (onlyThreadId && prev.threadId !== onlyThreadId) return prev;
              return null;
            });
          }
        }, TASK_PEEK_CLOSE_UNMOUNT_MS);
      }, TASK_PEEK_CLOSE_DELAY_MS);
    },
    [driveViewer],
  );

  const dismissAll = useCallback(() => {
    const dismissPalette = activeTargetRef.current?.onDismissPalette;
    clearTimers();
    clearSuspended();
    setIsOpen(false);
    setActiveTarget(null);
    dismissPalette?.();
  }, [clearSuspended, clearTimers]);

  const suspendForDrawer = useCallback(
    (onlyThreadId?: string) => {
      const current = activeTargetRef.current;
      if (!current) return;
      if (onlyThreadId && current.threadId !== onlyThreadId) return;
      clearTimers();
      clearSuspendVerifyRaf();
      const suspended: SuspendedTaskPeekState = {
        target: current,
        surface: workbench.store.surface,
        assistantThreadId: workbench.store.assistantThreadId,
        taskDrawerOpenSeq: workbench.store.taskDrawerOpenSeq,
        composerFocusRevision: assistantService?.store.composerFocusRevision ?? 0,
        openedDrawer: anyRightDrawerOpenRef.current,
      };
      suspendedTargetRef.current = suspended;
      setIsOpen(false);
      setActiveTarget(null);
      if (current.placementMode === "palette") {
        current.onDismissPalette?.();
      }
      // If no right-side drawer actually opened by the next frame, drop the pending suspension.
      suspendVerifyRafRef.current = window.requestAnimationFrame(() => {
        suspendVerifyRafRef.current = null;
        if (
          suspendedTargetRef.current === suspended &&
          !suspended.openedDrawer &&
          !anyRightDrawerOpenRef.current
        ) {
          suspendedTargetRef.current = null;
        }
      });
    },
    [assistantService, clearSuspendVerifyRaf, clearTimers, workbench],
  );

  useEffect(() => {
    const suspended = suspendedTargetRef.current;
    if (!suspended) return;

    const composerFocusRevision = assistantService?.store.composerFocusRevision ?? 0;
    const contextChanged =
      workbenchState.surface !== suspended.surface ||
      workbenchState.assistantThreadId !== suspended.assistantThreadId ||
      workbenchState.taskDrawerOpenSeq !== suspended.taskDrawerOpenSeq ||
      composerFocusRevision !== suspended.composerFocusRevision ||
      liveOverviewOpen ||
      (!temporaryRightPaneOpen && Boolean(workbenchState.taskDrawerThreadId));

    if (contextChanged) {
      clearSuspended();
      return;
    }

    if (anyRightDrawerOpen) {
      suspended.openedDrawer = true;
      clearSuspendVerifyRaf();
      return;
    }

    if (!suspended.openedDrawer) return;

    clearSuspended();
    const restoreAnchor = isAnchorVisibleInViewport(suspended.target.anchorElement)
      ? suspended.target.anchorElement
      : isAnchorVisibleInViewport(suspended.target.fallbackAnchorElement)
        ? suspended.target.fallbackAnchorElement
        : null;
    if (!restoreAnchor) return;

    dismissExternalPeekHosts();
    openNonceRef.current += 1;
    setActiveTarget({
      ...suspended.target,
      anchorElement: restoreAnchor,
      openNonce: openNonceRef.current,
    });
    setIsOpen(true);
  }, [
    anyRightDrawerOpen,
    assistantService,
    clearSuspendVerifyRaf,
    clearSuspended,
    dismissExternalPeekHosts,
    liveOverviewOpen,
    temporaryRightPaneOpen,
    workbenchState.assistantThreadId,
    workbenchState.surface,
    workbenchState.taskDrawerOpenSeq,
    workbenchState.taskDrawerThreadId,
  ]);

  const registerExternalPeekHost = useCallback(
    (dismiss: () => void, isHeldOpen?: () => boolean) => {
      const entry = { dismiss, isHeldOpen };
      externalPeekHostsRef.current.add(entry);
      return () => {
        externalPeekHostsRef.current.delete(entry);
      };
    },
    [],
  );

  const controller = useMemo<PromptThreadPeekController>(
    () => ({
      onRowPointerEnter(threadId, rowElement, options) {
        if (!threadId || !rowElement.isConnected) return;
        if (peekHeldOpenRef.current || isAnyExternalPeekHostHeldOpen()) return;
        if (
          typeof document !== "undefined" &&
          document.documentElement.dataset.resizingPane === "true"
        ) {
          return;
        }
        const placementMode = options?.placementMode ?? "palette";
        if (
          placementMode === "conversation" &&
          performance.now() - lastScrollAtRef.current < TASK_PEEK_SCROLL_COOLDOWN_MS
        ) {
          return;
        }
        if (openTimerRef.current !== null) {
          window.clearTimeout(openTimerRef.current);
          openTimerRef.current = null;
        }
        pendingPlacementModeRef.current = null;
        const current = activeTargetRef.current;
        if (
          current &&
          current.threadId === threadId &&
          (current.anchorElement === rowElement ||
            // Several rail rows can belong to one Task; its open card stays put across them.
            (placementMode === "rail" &&
              current.placementMode === "rail" &&
              isOpenRef.current &&
              current.anchorElement.isConnected))
        ) {
          keepOpen();
          return;
        }
        const switchingFromOpen = Boolean(current && isOpenRef.current);
        if (switchingFromOpen && closeTimerRef.current !== null) {
          window.clearTimeout(closeTimerRef.current);
          closeTimerRef.current = null;
        }
        // A conversation card with nothing on the page to show waits until it can load its own data.
        const holdsData =
          placementMode !== "conversation" ||
          Boolean(
            workbench.store.threadsById[threadId] ||
              workbench.peekLoadedThread(threadId) ||
              workbench.taskProgress.peekThreadMetadata(threadId),
          );
        const delayMs = switchingFromOpen
          ? TASK_PEEK_SWITCH_DELAY_MS
          : holdsData
            ? HOVER_OPEN_DELAY_MS
            : TASK_PEEK_CONVERSATION_SYNC_DELAY_MS;
        const deferSync = placementMode === "conversation" && holdsData;
        pendingPlacementModeRef.current = placementMode;
        void taskPeekOverlay.preload().catch(() => undefined);
        openTimerRef.current = window.setTimeout(() => {
          openTimerRef.current = null;
          pendingPlacementModeRef.current = null;
          if (!rowElement.isConnected) return;
          if (peekHeldOpenRef.current || isAnyExternalPeekHostHeldOpen()) return;
          if (
            placementMode === "conversation" &&
            performance.now() - lastScrollAtRef.current < TASK_PEEK_SCROLL_COOLDOWN_MS
          ) {
            return;
          }
          if (
            typeof document !== "undefined" &&
            document.documentElement.dataset.resizingPane === "true"
          ) {
            return;
          }
          clearSuspended();
          dismissExternalPeekHosts();
          if (unmountTimerRef.current !== null) {
            window.clearTimeout(unmountTimerRef.current);
            unmountTimerRef.current = null;
          }
          openNonceRef.current += 1;
          const nonce = openNonceRef.current;
          if (syncTimerRef.current !== null) {
            window.clearTimeout(syncTimerRef.current);
            syncTimerRef.current = null;
          }
          if (deferSync) {
            // Counted from the pointer entering the row: a pointer that has gone by then starts nothing.
            syncTimerRef.current = window.setTimeout(() => {
              syncTimerRef.current = null;
              if (rowElement.matches(":hover")) enableSync(nonce);
            }, Math.max(0, TASK_PEEK_CONVERSATION_SYNC_DELAY_MS - delayMs));
          }
          setActiveTarget({
            threadId,
            anchorElement: rowElement,
            syncEnabled: !deferSync,
            fallbackAnchorElement: options?.fallbackAnchorElement ?? null,
            placementMode,
            openNonce: openNonceRef.current,
            pointerX: options?.pointerX?.(),
            onDismissPalette: options?.onDismissPalette,
          });
          setIsOpen(true);
        }, delayMs);
      },
      onRowPointerLeave(threadId, relatedTarget) {
        if (openTimerRef.current !== null) {
          window.clearTimeout(openTimerRef.current);
          openTimerRef.current = null;
        }
        pendingPlacementModeRef.current = null;
        if (peekHeldOpenRef.current) {
          keepOpen();
          return;
        }
        const current = activeTargetRef.current;
        if (
          relatedTarget instanceof Element &&
          (relatedTarget.closest(PEEK_KEEP_OPEN_SELECTOR) ||
            (current?.placementMode === "palette" &&
              relatedTarget.closest("[data-composer-palette-portal='true']")))
        ) {
          keepOpen();
          return;
        }
        // The open card may still be another task's, when the pointer only passed over this one.
        scheduleClose(current?.threadId ?? threadId);
      },
      onDismiss(threadId, options) {
        closeImmediately(threadId, options);
      },
      isHeldOpen() {
        return peekHeldOpenRef.current;
      },
      registerExternalPeekHost,
    }),
    [
      clearSuspended,
      closeImmediately,
      dismissExternalPeekHosts,
      enableSync,
      isAnyExternalPeekHostHeldOpen,
      keepOpen,
      registerExternalPeekHost,
      scheduleClose,
      workbench,
    ],
  );

  return (
    <PromptThreadPeekContext.Provider value={controller}>
      {children}
      {activeTarget ? (
        <ActiveTaskPeekHost
          target={activeTarget}
          open={isOpen}
          getInstantiationService={getInstantiationService}
          onCancelClose={() => {
            keepOpen();
            // The pointer is on the card itself: it wants the live view.
            enableSync();
          }}
          onRequestClose={scheduleClose}
          onDismissImmediate={closeImmediately}
          onDismissAll={dismissAll}
          onSuspendForDrawer={suspendForDrawer}
          onHoldOpenChange={handleHoldOpenChange}
          onNavigateLocation={onNavigateLocation}
        />
      ) : null}
    </PromptThreadPeekContext.Provider>
  );
}
