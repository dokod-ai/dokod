import "./taskPeekCard.css";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { useService } from "@dokod/infra/di";
import { Badge } from "@dokod/ui-system/components/badge";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import {
  CodeXmlIcon,
  FileTextIcon,
  ImageFileIcon,
} from "@dokod/ui-system/icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { formatLocaleDateTime, useDokodI18n } from "../../../i18n";
import { FloatingHoverPopover } from "../../../shared/FloatingHoverPopover";
import {
  canResolveOutputPreview,
  OutputContentPreview,
  resolveOutputPreviewTarget,
} from "../../../shared/OutputContentPreview";
import { outputKindLabelKey } from "../../../shared/outputSearchPresentation";
import { createPointerAim, POINTER_AIM_REST_MS } from "../../../shared/pointerAim";
import { useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAgentWorkbench } from "../../agent/contract";
import { IDriveItemViewer } from "../../drive/contract";
import {
  isHomeOutputFileKind,
  type HomeOutputItem,
} from "../domain/homeOutputs";
import {
  createHomeTaskHoverCoordinator,
  createHomeTaskPeekController,
  shouldEnterTaskPeekBridge,
  type HomeTaskPeekController,
} from "../domain/homeTaskHoverPolicy";
import { TASK_PEEK_WIDTH } from "./TaskPeekCard";
import {
  recordTaskListPointerY,
  resolveTaskTooltipPlacement,
  type TaskTooltipPlacement,
} from "./homeTaskRailShared";

const RAIL_HANDLE_CROSSING_GRACE_MS = 200;

function resolveOutputPeekBridgeWidth({ side, sideOffset }: TaskTooltipPlacement): string {
  // On left placement, bridge only the external 10px gap to the rail border so
  // the invisible bridge never intrudes over the row's left locate button.
  return side === "left" ? "10px" : `${Math.max(2, sideOffset + 1)}px`;
}

function OutputPeekTypeIcon({ item }: { readonly item: HomeOutputItem }) {
  if (item.kind === "image") return <ImageFileIcon aria-hidden size={14} />;
  if (item.kind === "html") return <CodeXmlIcon aria-hidden size={14} />;
  return <FileTextIcon aria-hidden size={14} />;
}

export interface HomeOutputHoverPeekRequestCloseContext {
  readonly fromRow?: boolean;
  readonly clientX?: number;
  readonly clientY?: number;
  readonly relatedTarget?: EventTarget | null;
}

export function useHomeOutputHoverPeek({
  isRailVisible,
  resolveRowElement,
}: {
  readonly isRailVisible: boolean;
  readonly resolveRowElement: (itemId: string) => HTMLElement | null;
}) {
  const driveViewer = useService(IDriveItemViewer);
  const driveViewerOpen = useVisibleSnapshot(driveViewer.store, isRailVisible).open;
  const driveViewerOpenRef = useRef(driveViewerOpen);
  driveViewerOpenRef.current = driveViewerOpen;

  const [peekController] = useState(createHomeTaskPeekController);
  const [pointerAim] = useState(createPointerAim);
  const peekBridgeActiveRef = useRef(false);
  const lastPointerPointRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const lastPointerRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const peekCloseTimerRef = useRef<number | null>(null);
  const heldRowRef = useRef<string | null>(null);
  const heldRowTimerRef = useRef<number | null>(null);

  const clearHeldRow = useCallback(() => {
    if (heldRowTimerRef.current !== null) window.clearTimeout(heldRowTimerRef.current);
    heldRowTimerRef.current = null;
    heldRowRef.current = null;
  }, []);

  const cancelPeekCloseOnly = useCallback(() => {
    if (peekCloseTimerRef.current !== null) {
      window.clearTimeout(peekCloseTimerRef.current);
      peekCloseTimerRef.current = null;
    }
    peekBridgeActiveRef.current = false;
  }, []);

  const isAimingAtPeek = useCallback(() => {
    const card = document.querySelector(".dokod-home-output-peek");
    return card !== null && pointerAim.isToward(card.getBoundingClientRect(), "left");
  }, [pointerAim]);

  const callbacksRef = useRef<{
    canOpenPeek: () => boolean;
    isAnchorValid: (itemId: string) => boolean;
    onBeforeOpen: (itemId: string, isBridging: boolean) => void;
    onPeekOpened: () => void;
  }>({
    canOpenPeek: () => false,
    isAnchorValid: () => false,
    onBeforeOpen: () => {},
    onPeekOpened: () => {},
  });
  callbacksRef.current = {
    canOpenPeek: () =>
      isRailVisible &&
      !driveViewerOpenRef.current &&
      !driveViewer.store.open &&
      document.documentElement.dataset.resizingPane !== "true",
    isAnchorValid: (itemId: string) => {
      const node = resolveRowElement(itemId);
      return Boolean(node && node.isConnected);
    },
    onBeforeOpen: (_itemId: string, isBridging: boolean) => {
      if (!isBridging) {
        cancelPeekCloseOnly();
      }
    },
    onPeekOpened: () => {
      cancelPeekCloseOnly();
    },
  };

  const [hoverCoordinator] = useState(() =>
    createHomeTaskHoverCoordinator({
      peekController,
      canOpenPeek: () => callbacksRef.current.canOpenPeek(),
      canSettleDwell: () => callbacksRef.current.canOpenPeek(),
      isAnchorValid: (itemId) => callbacksRef.current.isAnchorValid(itemId),
      onBeforeOpen: (itemId, isBridging) =>
        callbacksRef.current.onBeforeOpen(itemId, isBridging),
      onPeekOpened: () => callbacksRef.current.onPeekOpened(),
      onDwellSettled: () => {},
    }),
  );

  const schedulePeekClose = useCallback(
    (delayMs: number) => {
      if (peekCloseTimerRef.current !== null) {
        window.clearTimeout(peekCloseTimerRef.current);
      }
      peekCloseTimerRef.current = window.setTimeout(() => {
        peekCloseTimerRef.current = null;
        peekBridgeActiveRef.current = false;
        hoverCoordinator.closePeek();
      }, delayMs);
    },
    [hoverCoordinator],
  );

  const releaseHeldRow = useCallback(() => {
    const itemId = heldRowRef.current;
    clearHeldRow();
    if (!itemId) return;
    peekBridgeActiveRef.current = false;
    hoverCoordinator.requestOpen(itemId, {
      pointer: lastPointerRef.current ?? undefined,
    });
  }, [clearHeldRow, hoverCoordinator]);

  const holdRow = useCallback(
    (itemId: string) => {
      clearHeldRow();
      heldRowRef.current = itemId;
      heldRowTimerRef.current = window.setTimeout(releaseHeldRow, POINTER_AIM_REST_MS);
      peekBridgeActiveRef.current = true;
      schedulePeekClose(340);
    },
    [clearHeldRow, releaseHeldRow, schedulePeekClose],
  );

  const handleRowPointerEnter = useCallback(
    (item: HomeOutputItem, clientX: number, clientY: number) => {
      recordTaskListPointerY(clientY);
      lastPointerPointRef.current.x = clientX;
      lastPointerPointRef.current.y = clientY;
      lastPointerRef.current = lastPointerPointRef.current;
      hoverCoordinator.clearSuppressionIfMoved(lastPointerPointRef.current);

      if (!isHomeOutputFileKind(item.kind)) {
        clearHeldRow();
        hoverCoordinator.cancelPendingOpen(undefined, undefined, true);
        if (peekController.getThreadId() !== null && !isAimingAtPeek()) {
          schedulePeekClose(120);
        }
        return;
      }

      const openId = peekController.getThreadId();
      if (openId !== null && openId !== item.id) {
        pointerAim.move(clientX, clientY);
        if (isAimingAtPeek()) {
          holdRow(item.id);
          return;
        }
      }
      clearHeldRow();
      hoverCoordinator.requestOpen(item.id, {
        isBridging: peekBridgeActiveRef.current,
        pointer: { x: clientX, y: clientY },
      });
    },
    [
      clearHeldRow,
      holdRow,
      hoverCoordinator,
      isAimingAtPeek,
      peekController,
      pointerAim,
      schedulePeekClose,
    ],
  );

  const handleRowPointerLeave = useCallback(
    (itemId: string, context?: HomeOutputHoverPeekRequestCloseContext) => {
      const relatedEl =
        context?.relatedTarget instanceof Element ? context.relatedTarget : null;
      const movingIntoPeek = Boolean(relatedEl?.closest(".dokod-home-output-peek"));
      clearHeldRow();
      if (context?.fromRow) {
        hoverCoordinator.leaveRow(itemId, movingIntoPeek);
      } else {
        hoverCoordinator.cancelPendingOpen(undefined, undefined, !movingIntoPeek);
      }
      if (peekController.getThreadId() === null) return;
      if (movingIntoPeek) {
        cancelPeekCloseOnly();
        return;
      }
      const movingIntoRailHandle = Boolean(
        relatedEl?.closest(".dokod-assistant-home-rail-handle"),
      );
      if (movingIntoRailHandle) {
        if (context?.fromRow) {
          peekBridgeActiveRef.current = true;
        }
        schedulePeekClose(RAIL_HANDLE_CROSSING_GRACE_MS);
        return;
      }
      if (context?.fromRow) {
        const movingIntoOtherRow = Boolean(relatedEl?.closest(".dokod-home-output-row"));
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
          peekBridgeActiveRef.current = true;
          schedulePeekClose(340);
          return;
        }
      }
      schedulePeekClose(190);
    },
    [cancelPeekCloseOnly, clearHeldRow, hoverCoordinator, peekController, schedulePeekClose],
  );

  const handleListPointerMove = useCallback(
    (clientX: number, clientY: number, target: EventTarget | null, buttons: number) => {
      recordTaskListPointerY(clientY);
      lastPointerPointRef.current.x = clientX;
      lastPointerPointRef.current.y = clientY;
      lastPointerRef.current = lastPointerPointRef.current;
      hoverCoordinator.clearSuppressionIfMoved(lastPointerPointRef.current);

      if (
        buttons === 0 &&
        hoverCoordinator.hasPendingScrollRecovery() &&
        !hoverCoordinator.isCoolingDownFromScroll() &&
        target instanceof Element &&
        !target.closest("[data-home-output-row-action]")
      ) {
        const row = target.closest<HTMLElement>("[data-home-output-peek-id]");
        const itemId = row?.dataset.homeOutputPeekId;
        if (itemId) {
          hoverCoordinator.tryRecoverPostScrollHover(itemId, { x: clientX, y: clientY });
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
      }
    },
    [
      holdRow,
      hoverCoordinator,
      isAimingAtPeek,
      peekController,
      pointerAim,
      releaseHeldRow,
      schedulePeekClose,
    ],
  );

  const handlePeekCancelClose = useCallback(
    (itemId?: string) => {
      clearHeldRow();
      cancelPeekCloseOnly();
      if (itemId) {
        hoverCoordinator.enterPeek(itemId);
      } else {
        hoverCoordinator.cancelPendingOpen();
      }
    },
    [cancelPeekCloseOnly, clearHeldRow, hoverCoordinator],
  );

  const handlePeekClose = useCallback(
    (itemId: string) => {
      clearHeldRow();
      cancelPeekCloseOnly();
      hoverCoordinator.closePeek(itemId);
    },
    [cancelPeekCloseOnly, clearHeldRow, hoverCoordinator],
  );

  const dismissPeek = useCallback(() => {
    clearHeldRow();
    hoverCoordinator.cancelPendingOpen(undefined, undefined, true);
    cancelPeekCloseOnly();
    hoverCoordinator.suppressUntilMove(lastPointerRef.current);
    hoverCoordinator.closePeek();
  }, [cancelPeekCloseOnly, clearHeldRow, hoverCoordinator]);

  const toggleKeyboardPeek = useCallback(
    (item: HomeOutputItem) => {
      if (!isHomeOutputFileKind(item.kind)) {
        dismissPeek();
        return;
      }
      if (peekController.getThreadId() === item.id) {
        dismissPeek();
        return;
      }
      clearHeldRow();
      cancelPeekCloseOnly();
      hoverCoordinator.cancelPendingOpen(undefined, undefined, true);
      if (!callbacksRef.current.canOpenPeek() || !callbacksRef.current.isAnchorValid(item.id)) {
        return;
      }
      peekController.set({ threadId: item.id, syncEnabled: true });
    },
    [cancelPeekCloseOnly, clearHeldRow, dismissPeek, hoverCoordinator, peekController],
  );

  const handleListScroll = useCallback(() => {
    hoverCoordinator.notifyScroll();
    if (
      peekController.getThreadId() !== null ||
      hoverCoordinator.hasPendingOpen() ||
      heldRowRef.current !== null
    ) {
      dismissPeek();
    }
  }, [dismissPeek, hoverCoordinator, peekController]);

  useEffect(() => {
    if (!isRailVisible || driveViewerOpen) {
      clearHeldRow();
      hoverCoordinator.cancelPendingOpen(undefined, undefined, true);
      cancelPeekCloseOnly();
      hoverCoordinator.closePeek();
    }
  }, [cancelPeekCloseOnly, clearHeldRow, driveViewerOpen, hoverCoordinator, isRailVisible]);

  useEffect(
    () => () => {
      clearHeldRow();
      cancelPeekCloseOnly();
      hoverCoordinator.dispose();
    },
    [cancelPeekCloseOnly, clearHeldRow, hoverCoordinator],
  );

  return {
    peekController,
    handleRowPointerEnter,
    handleRowPointerLeave,
    handleListPointerMove,
    handleListScroll,
    handlePeekCancelClose,
    handlePeekClose,
    dismissPeek,
    toggleKeyboardPeek,
  };
}

const HomeOutputPeekCardContent = memo(function HomeOutputPeekCardContent({
  item,
  onOpen,
}: {
  readonly item: HomeOutputItem;
  readonly onOpen: (item: HomeOutputItem) => void;
}) {
  const { t, locale } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const driveViewer = useService(IDriveItemViewer);
  const [unsupportedTargetKey, setUnsupportedTargetKey] = useState("");

  const kindLabel = t(outputKindLabelKey(item.kind));
  const formattedTime = item.timestampMs
    ? formatLocaleDateTime(
        new Date(item.timestampMs),
        { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" },
        locale,
      )
    : "";
  const canOpenDirect = Boolean(item.driveItemId || item.attachmentId || item.url);
  const previewTarget = useMemo(() => resolveOutputPreviewTarget(item), [item]);
  const showContentPreview = Boolean(
    previewTarget &&
      unsupportedTargetKey !== previewTarget.key &&
      canResolveOutputPreview(previewTarget, workbench.previewAttachments, driveViewer),
  );

  const handleUnsupported = useCallback(() => {
    if (previewTarget) {
      setUnsupportedTargetKey(previewTarget.key);
    }
  }, [previewTarget]);

  const handleOpenPreview = useCallback(() => {
    if (canOpenDirect) onOpen(item);
  }, [canOpenDirect, item, onOpen]);

  const compactMeta: Array<{ readonly key: string; readonly label: string; readonly value: string; readonly mono?: boolean }> = [];
  if (item.sourceConversationTitle) {
    compactMeta.push({
      key: "conversation",
      label: t("common.commandPalette.outputs.metaConversation"),
      value: item.sourceConversationTitle,
    });
  } else if (item.taskTitle) {
    compactMeta.push({
      key: "task",
      label: t("common.commandPalette.outputs.metaTask"),
      value: item.taskTitle,
    });
  }
  if (formattedTime) {
    compactMeta.push({
      key: "updated",
      label: t("common.commandPalette.outputs.metaUpdated"),
      value: formattedTime,
      mono: true,
    });
  }

  const infoRows: Array<{ readonly label: string; readonly value: string; readonly mono?: boolean }> = [
    { label: t("common.commandPalette.outputs.metaType"), value: kindLabel },
  ];
  if (item.sourceConversationTitle) {
    infoRows.push({
      label: t("common.commandPalette.outputs.metaConversation"),
      value: item.sourceConversationTitle,
    });
  }
  if (item.taskTitle) {
    infoRows.push({
      label: t("common.commandPalette.outputs.metaTask"),
      value: item.taskTitle,
    });
  }
  if (item.mimeType) {
    infoRows.push({
      label: t("common.commandPalette.outputs.metaFormat"),
      value: item.mimeType,
      mono: true,
    });
  }
  if (formattedTime) {
    infoRows.push({
      label: t("common.commandPalette.outputs.metaUpdated"),
      value: formattedTime,
      mono: true,
    });
  }

  return (
    <div className="dokod-home-output-peek__inner">
      <div className="dokod-home-output-peek__head">
        <span className="dokod-home-output-peek__title-wrap">
          <span className="dokod-home-output-peek__icon" aria-hidden="true">
            <OutputPeekTypeIcon item={item} />
          </span>
          <OverflowTooltip label={item.title}>
            <span className="dokod-home-output-peek__title">
              {item.title}
            </span>
          </OverflowTooltip>
        </span>
        <Badge variant="outline" size="sm" className="shrink-0">
          {kindLabel}
        </Badge>
      </div>

      {showContentPreview && previewTarget ? (
        <div
          className={
            item.kind === "image"
              ? "dokod-home-output-peek__stage dokod-home-output-peek__stage--image"
              : "dokod-home-output-peek__stage dokod-home-output-peek__stage--document"
          }
        >
          <OutputContentPreview
            key={previewTarget.key}
            target={previewTarget}
            attachments={workbench.previewAttachments}
            driveViewer={driveViewer}
            onOpen={canOpenDirect ? handleOpenPreview : undefined}
            onUnsupported={handleUnsupported}
          />
        </div>
      ) : (
        <dl className="dokod-home-output-peek__kv">
          {infoRows.map((row) => (
            <div key={row.label} className="dokod-home-output-peek__kv-row">
              <dt className="dokod-home-output-peek__kv-label">{row.label}</dt>
              <dd
                className={
                  row.mono
                    ? "dokod-home-output-peek__kv-value dokod-home-output-peek__kv-value--mono"
                    : "dokod-home-output-peek__kv-value"
                }
              >
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {showContentPreview && compactMeta.length > 0 ? (
        <dl className="dokod-home-output-peek__meta">
          {compactMeta.map((entry) => (
            <div key={entry.key} className="dokod-home-output-peek__meta-item">
              <dt className="dokod-home-output-peek__meta-label">{entry.label}</dt>
              <dd
                className={
                  entry.mono
                    ? "dokod-home-output-peek__meta-value dokod-home-output-peek__meta-value--mono"
                    : "dokod-home-output-peek__meta-value"
                }
              >
                {entry.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
});

export const HomeOutputRailPeekHost = memo(function HomeOutputRailPeekHost({
  peekController,
  itemById,
  resolveRowElement,
  onPeekClose,
  onPeekDismiss,
  onPeekEscape,
  onPeekCancelClose,
  onPeekRequestClose,
  onOpen,
}: {
  readonly peekController: HomeTaskPeekController;
  readonly itemById: ReadonlyMap<string, HomeOutputItem>;
  readonly resolveRowElement: (itemId: string) => HTMLElement | null;
  readonly onPeekClose: (itemId: string) => void;
  readonly onPeekDismiss?: () => void;
  readonly onPeekEscape?: (itemId: string) => void;
  readonly onPeekCancelClose: (itemId?: string) => void;
  readonly onPeekRequestClose: (
    itemId: string,
    context?: HomeOutputHoverPeekRequestCloseContext,
  ) => void;
  readonly onOpen: (item: HomeOutputItem) => void;
}) {
  const peekState = useSyncExternalStore(
    peekController.subscribe,
    peekController.get,
    peekController.get,
  );
  const activeId = peekState.threadId;
  const item = activeId ? itemById.get(activeId) : undefined;
  const anchorElement = activeId ? resolveRowElement(activeId) : null;
  const placement = useMemo(
    () => resolveTaskTooltipPlacement(anchorElement),
    [anchorElement, activeId],
  );

  if (!activeId || !item || !isHomeOutputFileKind(item.kind) || !anchorElement || !anchorElement.isConnected) {
    return null;
  }

  return (
    <FloatingHoverPopover
      open
      anchorElement={anchorElement}
      side={placement.side}
      align={placement.align}
      alignOffset={placement.alignOffset}
      sideOffset={placement.sideOffset}
      collisionPadding={12}
      className="dokod-home-task-peek dokod-home-output-peek"
      data-testid="home-output-hover-peek"
      style={
        {
          "--dokod-task-peek-width": `${TASK_PEEK_WIDTH}px`,
          "--dokod-task-peek-bridge": resolveOutputPeekBridgeWidth(placement),
        } as CSSProperties
      }
      onDismiss={() => onPeekClose(activeId)}
      onPointerEnter={(event) => {
        if (event.pointerType !== "mouse") return;
        onPeekCancelClose(activeId);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== "mouse") return;
        onPeekRequestClose(activeId, { relatedTarget: event.relatedTarget });
      }}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented && !isImeKeyboardEvent(event)) {
          event.preventDefault();
          event.stopPropagation();
          if (onPeekDismiss) {
            onPeekDismiss();
          } else {
            onPeekClose(activeId);
          }
          onPeekEscape?.(activeId);
          return;
        }
        event.stopPropagation();
      }}
      onBlur={(event) => {
        const nextTarget = event.relatedTarget instanceof Element ? event.relatedTarget : null;
        if (
          nextTarget &&
          (event.currentTarget.contains(nextTarget) ||
            nextTarget.closest(".dokod-home-outputs__list"))
        ) {
          return;
        }
        if (onPeekDismiss) {
          onPeekDismiss();
        } else {
          onPeekClose(activeId);
        }
      }}
    >
      <HomeOutputPeekCardContent
        key={item.id}
        item={item}
        onOpen={onOpen}
      />
    </FloatingHoverPopover>
  );
});
