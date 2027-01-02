import { useCallback, useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from "react";
import { useTooltipOncePerVisitScope } from "@dokod/ui-system/components/tooltip";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { createPointerAim, POINTER_AIM_REST_MS } from "../../../shared/pointerAim";
import { usePromptThreadPeek } from "../../../shared/chat/promptThreadPeekContext";
import { useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import type { IDriveItemViewer } from "../../drive/contract";
import type { IAssistantService } from "../contract";
import {
  createHomeTaskHoverCoordinator,
  createHomeTaskPeekController,
  createHomeTaskRowTooltipSession,
  shouldEnterTaskPeekBridge,
} from "../domain/homeTaskHoverPolicy";
import { isTaskPeekHeldOpen } from "../domain/taskPeekActions";
import type { HomeTaskContextMenuState } from "./HomeTaskRailContextMenu";
import type { SuspendedHomeTaskPeek } from "./HomeTasksTabVisibilityDriver";

const RAIL_HANDLE_CROSSING_GRACE_MS = 200;

interface HomeTaskHoverPeekOptions {
  readonly homeVisible: boolean;
  readonly waitingCollapsed?: boolean;
  readonly activeCollapsed: boolean;
  readonly doneCollapsed: boolean;
  readonly confirmDialogOpen: boolean;
  /** The rows on the list; a card or menu of a row that left it closes. */
  readonly listedRowIds: ReadonlySet<string>;
  /** The pointer rested on a row long enough to mean it. */
  readonly onRowSettled: (rowId: string) => void;
  readonly resolveCardElement: (threadId: string) => HTMLElement | null;
  readonly isAnyRightDrawerOpen: () => boolean;
  readonly assistant: IAssistantService;
  readonly driveViewer: IDriveItemViewer;
  readonly readTaskDrawerOpenSeq: () => number;
}

export function useHomeTaskHoverPeek({
  homeVisible,
  waitingCollapsed = false,
  activeCollapsed,
  doneCollapsed,
  confirmDialogOpen,
  listedRowIds,
  onRowSettled,
  resolveCardElement,
  isAnyRightDrawerOpen,
  assistant,
  driveViewer,
  readTaskDrawerOpenSeq,
}: HomeTaskHoverPeekOptions) {
  const driveViewerOpen = useVisibleSnapshot(driveViewer.store, homeVisible).open;
  const driveViewerOpenRef = useRef(driveViewerOpen);
  const driveViewerHoldUntilRef = useRef(0);
  if (driveViewerOpenRef.current && !driveViewerOpen) {
    driveViewerHoldUntilRef.current = Date.now() + 360;
  }
  driveViewerOpenRef.current = driveViewerOpen;

  const confirmDialogOpenRef = useRef(confirmDialogOpen);
  confirmDialogOpenRef.current = confirmDialogOpen;
  /** An answer is being typed on the open card, so the card stays until the field closes. */
  const [answerEditing, setAnswerEditing] = useState(false);
  const answerEditingRef = useRef(false);
  const holdPeekForAnswer = useCallback((editing: boolean) => {
    answerEditingRef.current = editing;
    setAnswerEditing(editing);
  }, []);
  const isGlobalPreviewHoldingPeek = useCallback(
    () =>
      driveViewerOpenRef.current ||
      driveViewer.store.open ||
      Date.now() < driveViewerHoldUntilRef.current ||
      confirmDialogOpenRef.current ||
      answerEditingRef.current,
    [driveViewer],
  );

  const [contextMenu, setContextMenu] = useState<HomeTaskContextMenuState | null>(null);
  const menuThreadId = contextMenu?.threadId ?? null;
  const menuThreadIdRef = useRef<string | null>(null);
  menuThreadIdRef.current = menuThreadId;
  const [peekController] = useState(createHomeTaskPeekController);
  const peekBridgeActiveRef = useRef(false);
  const peekBridgeStartedAtRef = useRef(0);
  const tooltipVisitScope = useTooltipOncePerVisitScope();
  const tooltipVisitScopeRef = useRef(tooltipVisitScope);
  tooltipVisitScopeRef.current = tooltipVisitScope;
  const [rowTooltipSession] = useState(() =>
    createHomeTaskRowTooltipSession<HTMLElement>({
      isPeekBridgeActive: () => peekBridgeActiveRef.current,
      getTooltipVisitScope: () => tooltipVisitScopeRef.current,
    }),
  );
  const clearRowTooltip = useCallback(() => {
    rowTooltipSession.clear();
  }, [rowTooltipSession]);
  const syncRowTooltipFromAnchor = useCallback(() => {
    rowTooltipSession.syncFromAnchor();
  }, [rowTooltipSession]);
  const scheduleRowTooltip = useCallback(
    (anchor: HTMLElement, immediate = false) => {
      rowTooltipSession.schedule(anchor, immediate);
    },
    [rowTooltipSession],
  );
  const clearRowTooltipForCard = useCallback((node: HTMLElement) => {
    rowTooltipSession.clearIfAnchorMatches((anchor) => node.contains(anchor));
  }, [rowTooltipSession]);

  const lastPointerPointRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const lastPointerRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const peekCloseTimerRef = useRef<number | null>(null);
  const suspendedPeekRef = useRef<SuspendedHomeTaskPeek | null>(null);
  const suspendVerifyRafRef = useRef<number | null>(null);

  const setPeekBridgeState = useCallback((active: boolean) => {
    peekBridgeActiveRef.current = active;
    if (!active) {
      peekBridgeStartedAtRef.current = 0;
    }
  }, []);

  const [pointerAim] = useState(createPointerAim);
  /** The row under a pointer that is on its way to the open card; it opens its own card only once the pointer rests or turns. */
  const heldRowRef = useRef<{ readonly threadId: string; readonly ownerId?: string } | null>(null);
  const heldRowTimerRef = useRef<number | null>(null);
  const clearHeldRow = useCallback(() => {
    if (heldRowTimerRef.current !== null) window.clearTimeout(heldRowTimerRef.current);
    heldRowTimerRef.current = null;
    heldRowRef.current = null;
  }, []);
  const isAimingAtPeek = useCallback(() => {
    const card = document.querySelector(".dokod-home-task-peek");
    return card !== null && pointerAim.isToward(card.getBoundingClientRect(), "left");
  }, [pointerAim]);

  const cancelPeekCloseOnly = useCallback(() => {
    if (peekCloseTimerRef.current !== null) {
      window.clearTimeout(peekCloseTimerRef.current);
      peekCloseTimerRef.current = null;
    }
    setPeekBridgeState(false);
  }, [setPeekBridgeState]);

  const clearSuspendVerifyRaf = useCallback(() => {
    if (suspendVerifyRafRef.current !== null) {
      window.cancelAnimationFrame(suspendVerifyRafRef.current);
      suspendVerifyRafRef.current = null;
    }
  }, []);

  const clearSuspendedPeek = useCallback(() => {
    clearSuspendVerifyRaf();
    suspendedPeekRef.current = null;
  }, [clearSuspendVerifyRaf]);

  const sharedThreadPeek = usePromptThreadPeek();

  const hoverCoordinatorCallbacksRef = useRef<{
    canOpenPeek: () => boolean;
    canSettleDwell: () => boolean;
    isAnchorValid: (threadId: string) => boolean;
    onBeforeOpen: (threadId: string, isBridging: boolean) => void;
    onPeekOpened: (threadId: string) => void;
    onDwellSettled: (threadId: string) => void;
  }>({
    canOpenPeek: () => false,
    canSettleDwell: () => false,
    isAnchorValid: () => false,
    onBeforeOpen: () => {},
    onPeekOpened: () => {},
    onDwellSettled: () => {},
  });
  hoverCoordinatorCallbacksRef.current = {
    canOpenPeek: () =>
      menuThreadIdRef.current === null &&
      !isGlobalPreviewHoldingPeek() &&
      !sharedThreadPeek?.isHeldOpen?.() &&
      document.documentElement.dataset.resizingPane !== "true",
    canSettleDwell: () =>
      menuThreadIdRef.current === null &&
      !isGlobalPreviewHoldingPeek() &&
      document.documentElement.dataset.resizingPane !== "true",
    isAnchorValid: (threadId: string) => {
      const node = resolveCardElement(threadId);
      return Boolean(node && node.isConnected);
    },
    onBeforeOpen: (_threadId: string, isBridging: boolean) => {
      if (!isBridging) {
        cancelPeekCloseOnly();
        clearSuspendedPeek();
      }
    },
    onPeekOpened: () => {
      cancelPeekCloseOnly();
      clearSuspendedPeek();
      sharedThreadPeek?.onDismiss(undefined, { respectHoldOpen: true });
    },
    onDwellSettled: onRowSettled,
  };

  const [hoverCoordinator] = useState(() =>
    createHomeTaskHoverCoordinator({
      peekController,
      canOpenPeek: () => hoverCoordinatorCallbacksRef.current.canOpenPeek(),
      canSettleDwell: () => hoverCoordinatorCallbacksRef.current.canSettleDwell(),
      isAnchorValid: (threadId) => hoverCoordinatorCallbacksRef.current.isAnchorValid(threadId),
      onBeforeOpen: (threadId, isBridging) =>
        hoverCoordinatorCallbacksRef.current.onBeforeOpen(threadId, isBridging),
      onPeekOpened: (threadId) => hoverCoordinatorCallbacksRef.current.onPeekOpened(threadId),
      onDwellSettled: (threadId) =>
        hoverCoordinatorCallbacksRef.current.onDwellSettled(threadId),
    }),
  );

  const handleCardPeekCancelOpen = useCallback(
    (threadId: string, ownerId?: string) => {
      clearHeldRow();
      hoverCoordinator.cancelPendingOpen(threadId, ownerId, true);
    },
    [clearHeldRow, hoverCoordinator],
  );

  const clearPeekTimers = useCallback(() => {
    clearHeldRow();
    hoverCoordinator.cancelPendingOpen(undefined, undefined, true);
    cancelPeekCloseOnly();
  }, [cancelPeekCloseOnly, clearHeldRow, hoverCoordinator]);

  const dismissPeekOverlay = useCallback(() => {
    clearPeekTimers();
    clearSuspendedPeek();
    hoverCoordinator.suppressUntilMove(lastPointerRef.current);
    hoverCoordinator.closePeek();
    setContextMenu(null);
  }, [clearPeekTimers, clearSuspendedPeek, hoverCoordinator]);

  const dismissPeekAndRowTooltip = useCallback(() => {
    clearRowTooltip();
    dismissPeekOverlay();
  }, [clearRowTooltip, dismissPeekOverlay]);

  const suspendPeekForDrawer = useCallback(
    (threadId: string) => {
      clearPeekTimers();
      clearSuspendVerifyRaf();
      const suspended = {
        threadId,
        taskDrawerOpenSeq: readTaskDrawerOpenSeq(),
        composerFocusRevision: assistant.store.composerFocusRevision,
        openedDrawer: isAnyRightDrawerOpen(),
      };
      suspendedPeekRef.current = suspended;
      hoverCoordinator.clearSuppression();
      hoverCoordinator.closePeek();
      suspendVerifyRafRef.current = window.requestAnimationFrame(() => {
        suspendVerifyRafRef.current = null;
        if (
          suspendedPeekRef.current === suspended &&
          !suspended.openedDrawer &&
          !isAnyRightDrawerOpen()
        ) {
          suspendedPeekRef.current = null;
        }
      });
    },
    [
      assistant,
      clearPeekTimers,
      clearSuspendVerifyRaf,
      hoverCoordinator,
      isAnyRightDrawerOpen,
      readTaskDrawerOpenSeq,
    ],
  );

  const handlePeekCancelClose = useCallback(
    (enteredPeekThreadId?: string) => {
      clearHeldRow();
      cancelPeekCloseOnly();
      if (enteredPeekThreadId) {
        hoverCoordinator.enterPeek(enteredPeekThreadId);
      } else {
        hoverCoordinator.cancelPendingOpen();
      }
    },
    [cancelPeekCloseOnly, clearHeldRow, hoverCoordinator],
  );

  const schedulePeekClose = useCallback(
    (delayMs: number) => {
      if (isGlobalPreviewHoldingPeek()) return;
      if (peekCloseTimerRef.current !== null) {
        window.clearTimeout(peekCloseTimerRef.current);
      }
      peekCloseTimerRef.current = window.setTimeout(() => {
        peekCloseTimerRef.current = null;
        if (isGlobalPreviewHoldingPeek()) return;
        setPeekBridgeState(false);
        hoverCoordinator.closePeek();
      }, delayMs);
    },
    [hoverCoordinator, isGlobalPreviewHoldingPeek, setPeekBridgeState],
  );

  useEffect(() => {
    if (driveViewerOpen) {
      handlePeekCancelClose();
    }
  }, [driveViewerOpen, handlePeekCancelClose]);

  useEffect(() => {
    if (!sharedThreadPeek?.registerExternalPeekHost) return;
    return sharedThreadPeek.registerExternalPeekHost(
      () => {
        if (isGlobalPreviewHoldingPeek()) return;
        clearPeekTimers();
        clearSuspendedPeek();
        hoverCoordinator.closePeek();
      },
      isGlobalPreviewHoldingPeek,
    );
  }, [
    clearPeekTimers,
    clearSuspendedPeek,
    hoverCoordinator,
    isGlobalPreviewHoldingPeek,
    sharedThreadPeek,
  ]);

  const releaseHeldRow = useCallback(() => {
    const row = heldRowRef.current;
    clearHeldRow();
    if (!row) return;
    setPeekBridgeState(false);
    hoverCoordinator.requestOpen(row.threadId, {
      ownerId: row.ownerId,
      pointer: lastPointerRef.current ?? undefined,
    });
  }, [clearHeldRow, hoverCoordinator, setPeekBridgeState]);

  const holdRow = useCallback(
    (row: { readonly threadId: string; readonly ownerId?: string }) => {
      clearHeldRow();
      heldRowRef.current = row;
      heldRowTimerRef.current = window.setTimeout(releaseHeldRow, POINTER_AIM_REST_MS);
      if (!peekBridgeActiveRef.current) peekBridgeStartedAtRef.current = Date.now();
      setPeekBridgeState(true);
      schedulePeekClose(340);
    },
    [clearHeldRow, releaseHeldRow, schedulePeekClose, setPeekBridgeState],
  );

  const handlePeekRequestOpen = useCallback(
    (
      threadId: string,
      pointer?: { readonly x: number; readonly y: number },
      ownerId?: string,
    ) => {
      const openId = peekController.getThreadId();
      if (pointer && openId !== null && openId !== threadId) {
        pointerAim.move(pointer.x, pointer.y);
        if (isAimingAtPeek()) {
          holdRow({ threadId, ownerId });
          return;
        }
      }
      clearHeldRow();
      hoverCoordinator.requestOpen(threadId, {
        ownerId,
        isBridging: peekBridgeActiveRef.current,
        pointer,
      });
    },
    [clearHeldRow, holdRow, hoverCoordinator, isAimingAtPeek, peekController, pointerAim],
  );

  const handlePeekClose = useCallback(
    (threadId: string) => {
      if (isGlobalPreviewHoldingPeek()) return;
      cancelPeekCloseOnly();
      hoverCoordinator.closePeek(threadId);
    },
    [cancelPeekCloseOnly, hoverCoordinator, isGlobalPreviewHoldingPeek],
  );

  const handlePeekRequestClose = useCallback(
    (
      threadId: string,
      context?: {
        readonly fromRow?: boolean;
        readonly clientX?: number;
        readonly clientY?: number;
        readonly relatedTarget?: EventTarget | null;
      },
    ) => {
      const relatedEl =
        context?.relatedTarget instanceof Element ? context.relatedTarget : null;
      const movingIntoPeek = Boolean(relatedEl?.closest(".dokod-home-task-peek"));
      clearHeldRow();
      if (context?.fromRow) {
        hoverCoordinator.leaveRow(threadId, movingIntoPeek);
      } else {
        hoverCoordinator.cancelPendingOpen(undefined, undefined, !movingIntoPeek);
      }
      if (isGlobalPreviewHoldingPeek()) return;
      const isPeekActive = peekController.getThreadId() !== null;
      if (!isPeekActive) return;
      const movingIntoRailHandle = Boolean(
        relatedEl?.closest(".dokod-assistant-home-rail-handle"),
      );
      if (movingIntoRailHandle) {
        if (context?.fromRow) {
          if (!peekBridgeActiveRef.current) {
            peekBridgeStartedAtRef.current = Date.now();
          }
          setPeekBridgeState(true);
        }
        schedulePeekClose(RAIL_HANDLE_CROSSING_GRACE_MS);
        return;
      }
      if (context?.fromRow) {
        const movingIntoOtherRow = Boolean(relatedEl?.closest(".dokod-home-task-card"));
        const prevPointer = lastPointerRef.current;
        const dx =
          typeof context.clientX === "number" && prevPointer !== null
            ? context.clientX - prevPointer.x
            : 0;
        const dy =
          typeof context.clientY === "number" && prevPointer !== null
            ? context.clientY - prevPointer.y
            : 0;
        if (
          shouldEnterTaskPeekBridge({
            movingIntoPeek,
            movingIntoOtherRow,
            dx,
            dy,
          })
        ) {
          if (!peekBridgeActiveRef.current) {
            peekBridgeStartedAtRef.current = Date.now();
          }
          setPeekBridgeState(true);
          schedulePeekClose(340);
          return;
        }
      }
      schedulePeekClose(190);
    },
    [
      clearHeldRow,
      hoverCoordinator,
      isGlobalPreviewHoldingPeek,
      peekController,
      schedulePeekClose,
      setPeekBridgeState,
    ],
  );

  const handlePeekBridgePointer = useCallback(
    (clientX: number, clientY: number, target?: EventTarget | null, buttons = 0) => {
      const hasPrev = lastPointerRef.current !== null;
      const prevX = hasPrev ? lastPointerPointRef.current.x : null;
      lastPointerPointRef.current.x = clientX;
      lastPointerPointRef.current.y = clientY;
      if (!hasPrev) {
        lastPointerRef.current = lastPointerPointRef.current;
      }
      hoverCoordinator.clearSuppressionIfMoved(lastPointerPointRef.current);
      if (
        buttons === 0 &&
        hoverCoordinator.hasPendingScrollRecovery() &&
        !hoverCoordinator.isCoolingDownFromScroll() &&
        target instanceof Element &&
        !target.closest(".dokod-home-task-card__locate-wrap")
      ) {
        const card = target.closest<HTMLElement>("[data-home-task-id]");
        const cardId = card?.dataset.homeTaskId;
        if (cardId) {
          hoverCoordinator.tryRecoverPostScrollHover(cardId, { x: clientX, y: clientY });
        }
      }
      pointerAim.move(clientX, clientY);
      if (!peekBridgeActiveRef.current || peekController.getThreadId() === null) {
        return;
      }
      const aiming = isAimingAtPeek();
      if (heldRowRef.current) {
        if (aiming) holdRow(heldRowRef.current);
        else releaseHeldRow();
        return;
      }
      if (aiming) {
        schedulePeekClose(340);
        return;
      }
      if (prevX === null || clientX >= prevX) {
        return;
      }
      const elapsed = Date.now() - peekBridgeStartedAtRef.current;
      const remainingCap = 620 - elapsed;
      if (remainingCap > 60) {
        schedulePeekClose(Math.min(260, remainingCap));
      }
    },
    [holdRow, hoverCoordinator, isAimingAtPeek, peekController, pointerAim, releaseHeldRow, schedulePeekClose],
  );
  const handleOpenContextMenu = useCallback(
    (threadId: string, point: { readonly x: number; readonly y: number }) => {
      clearPeekTimers();
      clearSuspendedPeek();
      clearRowTooltip();
      sharedThreadPeek?.onDismiss();
      hoverCoordinator.closePeek();
      setContextMenu({ threadId, x: point.x, y: point.y });
    },
    [clearPeekTimers, clearRowTooltip, clearSuspendedPeek, hoverCoordinator, sharedThreadPeek],
  );
  const handleCloseContextMenu = useCallback(
    (threadId?: string | null) => {
      hoverCoordinator.suppressUntilMove(lastPointerRef.current);
      setContextMenu((prev) => {
        if (!prev) return null;
        if (threadId !== undefined && threadId !== null && prev.threadId !== threadId) return prev;
        return null;
      });
    },
    [hoverCoordinator],
  );
  const handleDismissContextMenu = useCallback(() => {
    handleCloseContextMenu();
  }, [handleCloseContextMenu]);

  const handleLeftControlFocus = useCallback(
    (threadId: string, ownerId: string) => {
      if (peekController.getThreadId() === threadId) {
        dismissPeekOverlay();
      } else {
        hoverCoordinator.cancelPendingOpen(threadId, ownerId, true);
      }
    },
    [dismissPeekOverlay, hoverCoordinator, peekController],
  );

  const handlePullRequestOpen = useCallback(
    (threadId: string, openedInDrawer: boolean) => {
      if (openedInDrawer && peekController.getThreadId() === threadId) {
        suspendPeekForDrawer(threadId);
      } else {
        dismissPeekAndRowTooltip();
      }
    },
    [dismissPeekAndRowTooltip, peekController, suspendPeekForDrawer],
  );

  useEffect(() => {
    return () => {
      clearPeekTimers();
      hoverCoordinator.dispose();
      clearSuspendedPeek();
      clearRowTooltip();
    };
  }, [clearPeekTimers, clearRowTooltip, clearSuspendedPeek, hoverCoordinator]);

  useEffect(() => {
    if (waitingCollapsed || activeCollapsed || doneCollapsed) {
      clearSuspendedPeek();
    }
  }, [activeCollapsed, clearSuspendedPeek, doneCollapsed, waitingCollapsed]);

  const isPeekHeldOpen =
    isTaskPeekHeldOpen({
      confirmDialogOpen,
      globalViewerOpen: driveViewerOpen,
    }) || answerEditing;
  const heldByOverlay = confirmDialogOpen || answerEditing;
  const prevHeldByOverlayRef = useRef(heldByOverlay);

  useEffect(() => {
    if (isPeekHeldOpen) {
      handlePeekCancelClose();
    }
  }, [handlePeekCancelClose, isPeekHeldOpen]);

  useEffect(() => {
    const wasHeld = prevHeldByOverlayRef.current;
    prevHeldByOverlayRef.current = heldByOverlay;
    if (wasHeld && !heldByOverlay && !driveViewer.store.open) {
      const activePeekId = peekController.getThreadId();
      if (!activePeekId) return;
      window.requestAnimationFrame(() => {
        if (!document.querySelector(".dokod-home-task-peek:hover")) {
          handlePeekRequestClose(activePeekId);
        }
      });
    }
  }, [driveViewer, handlePeekRequestClose, heldByOverlay, peekController]);

  useEffect(() => {
    const activeMenuId = menuThreadIdRef.current;
    const activePeekId = peekController.getThreadId();
    if (!activeMenuId && !activePeekId) return;
    if (activeMenuId && !listedRowIds.has(activeMenuId)) {
      setContextMenu(null);
    }
    if (activePeekId && !listedRowIds.has(activePeekId)) {
      clearPeekTimers();
      clearSuspendedPeek();
      hoverCoordinator.closePeek();
    }
  }, [
    clearPeekTimers,
    clearSuspendedPeek,
    hoverCoordinator,
    listedRowIds,
    menuThreadId,
    peekController,
  ]);

  const handleRowTooltipPointerOver = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse") return;
    const target =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-task-row-tooltip]")
        : null;
    if (!target) {
      if (rowTooltipSession.getAnchor()) clearRowTooltip();
      return;
    }
    scheduleRowTooltip(target, false);
  };

  const handleRowTooltipPointerOut = (event: PointerEvent<HTMLDivElement>) => {
    const activeAnchor = rowTooltipSession.getAnchor();
    if (event.pointerType !== "mouse" || !activeAnchor) return;
    const next =
      event.relatedTarget instanceof Element
        ? event.relatedTarget.closest<HTMLElement>("[data-task-row-tooltip]")
        : null;
    if (next !== activeAnchor) {
      clearRowTooltip();
    }
  };

  const handleRowTooltipFocus = (event: FocusEvent<HTMLDivElement>) => {
    const target =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-task-row-tooltip]")
        : null;
    if (target && event.target instanceof HTMLElement && event.target.matches(":focus-visible")) {
      scheduleRowTooltip(target, true);
    }
  };

  const handleRowTooltipBlur = () => {
    if (rowTooltipSession.getAnchor()) clearRowTooltip();
  };

  const handleRowTooltipKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.key === "Escape" &&
      !isImeKeyboardEvent(event) &&
      rowTooltipSession.handleEscape()
    ) {
      event.preventDefault();
    }
  };

  const handlePeekScroll = () => {
    hoverCoordinator.notifyScroll();
    if (rowTooltipSession.getAnchor()) clearRowTooltip();
    if (isGlobalPreviewHoldingPeek()) {
      hoverCoordinator.cancelPendingOpen();
    } else if (
      peekController.getThreadId() !== null ||
      hoverCoordinator.hasPendingOpen() ||
      suspendedPeekRef.current !== null
    ) {
      dismissPeekAndRowTooltip();
    }
  };

  return {
    contextMenu,
    menuThreadId,
    menuThreadIdRef,
    peekController,
    hoverCoordinator,
    rowTooltip: rowTooltipSession.controller,
    lastPointerRef,
    suspendedPeekRef,
    sharedThreadPeek,
    isPeekHeldOpen,
    holdPeekForAnswer,
    clearRowTooltip,
    clearRowTooltipForCard,
    syncRowTooltipFromAnchor,
    clearPeekTimers,
    clearSuspendedPeek,
    clearSuspendVerifyRaf,
    dismissPeekAndRowTooltip,
    suspendPeekForDrawer,
    handleCardPeekCancelOpen,
    handlePeekCancelClose,
    handlePeekRequestOpen,
    handlePeekClose,
    handlePeekRequestClose,
    handlePeekBridgePointer,
    handleOpenContextMenu,
    handleCloseContextMenu,
    handleDismissContextMenu,
    handleLeftControlFocus,
    handlePullRequestOpen,
    handleRowTooltipPointerOver,
    handleRowTooltipPointerOut,
    handleRowTooltipFocus,
    handleRowTooltipBlur,
    handleRowTooltipKeyDown,
    handlePeekScroll,
  };
}
