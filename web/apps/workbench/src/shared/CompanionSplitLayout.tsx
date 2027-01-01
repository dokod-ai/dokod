import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../i18n";
import { ResizableDrawerHandle } from "./ResizableDrawerHandle";
import {
  COMPANION_CLOSE_DURATION_MS,
  COMPANION_MAIN_MINIMUM_WIDTH,
  COMPANION_OPEN_DURATION_MS,
  RIGHT_PANEL_TIERS,
  companionSplitGeometry,
  type CompanionWidthTier,
} from "./companionLayoutGeometry";
import {
  compensateTranscriptLayoutInScope,
  runWithTranscriptLayoutLock,
  settleClosedPanelLayout,
} from "./chat/layoutScrollLock";
import {
  isSplitTransitionActive,
  subscribeSplitTransitionEnd,
  subscribeSplitTransitionStart,
} from "./splitTransition";

function readPreferredCompanionWidth(storageKey: string, minWidth: number): number | null {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= minWidth) {
      return Math.round(parsed);
    }
  } catch {
    // Ignore storage failures.
  }
  return null;
}

function writePreferredCompanionWidth(storageKey: string, width: number | null): void {
  try {
    if (width === null) {
      localStorage.removeItem(storageKey);
    } else {
      localStorage.setItem(storageKey, String(Math.round(width)));
    }
  } catch {
    // Ignore storage failures.
  }
}

export interface CompanionPanelRenderProps {
  compact: boolean;
  overlay: boolean;
  maximized: boolean;
  toggleMaximized(): void;
  /** Closed already, but its content stays on screen while the panel fades out. */
  closing: boolean;
}

/**
 * Shared right-hand companion layout used across workbench surfaces
 * (website/attachment preview, Task side thread, etc.).
 * Uses a lightweight native flex split + pointer-capture separator, so `{children}`
 * never remounts when toggling the companion sidebar.
 */
export function CompanionSplitLayout({
  panelId,
  scopeKey,
  contentKey,
  visible,
  mounted = visible,
  panelLabel,
  handleLabel,
  widthTier = "code-preview",
  minPanelWidth,
  minMainWidth = COMPANION_MAIN_MINIMUM_WIDTH,
  className = "",
  skipOpenAnimation = false,
  onSplitDockedChange,
  onOverlayChange,
  onSplitTrackWidthChange,
  onClose,
  onAfterClose,
  renderPanel,
  children,
}: {
  panelId?: string;
  /** The conversation the panel belongs to; another one starts from the split layout. */
  scopeKey?: string | null;
  contentKey?: string;
  visible: boolean;
  mounted?: boolean;
  panelLabel: string;
  handleLabel: string;
  widthTier?: CompanionWidthTier;
  minPanelWidth?: number;
  minMainWidth?: number;
  className?: string;
  /** Suppresses the split slide-in when replacing an already-open right sidebar. */
  skipOpenAnimation?: boolean;
  onSplitDockedChange?(docked: boolean): void;
  onOverlayChange?(overlay: boolean): void;
  onSplitTrackWidthChange?(width: number | null): void;
  onClose(options?: { restoreFocus?: boolean }): void;
  onAfterClose?(): void;
  renderPanel(props: CompanionPanelRenderProps): ReactNode;
  children: ReactNode;
}) {
  const { t } = useDokodI18n();
  const layoutId = useId();
  const resolvedPanelId = panelId ?? `${layoutId}-companion`;
  const tierSpec = RIGHT_PANEL_TIERS[widthTier];
  const resolvedMinPanelWidth = minPanelWidth ?? tierSpec.minWidth;
  const widthStorageKey = tierSpec.storageKey;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const panelElementRef = useRef<HTMLDivElement | null>(null);
  const dividerRef = useRef<HTMLDivElement | null>(null);
  const resizingRef = useRef(false);
  const resizedWidthRef = useRef<number | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [preferredEntry, setPreferredEntry] = useState<{
    readonly key: string;
    readonly width: number | null;
  }>(() => ({
    key: widthStorageKey,
    width: readPreferredCompanionWidth(widthStorageKey, resolvedMinPanelWidth),
  }));
  const [requestedMaximized, setMaximized] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [opening, setOpening] = useState(false);
  const wasVisibleRef = useRef(visible);
  const skipOpenAnimationRef = useRef(skipOpenAnimation);
  skipOpenAnimationRef.current = skipOpenAnimation;

  const preferredWidth =
    preferredEntry.key === widthStorageKey
      ? preferredEntry.width
      : readPreferredCompanionWidth(widthStorageKey, resolvedMinPanelWidth);

  useEffect(() => {
    setPreferredEntry((prev) => {
      if (prev.key === widthStorageKey) return prev;
      return {
        key: widthStorageKey,
        width: readPreferredCompanionWidth(widthStorageKey, resolvedMinPanelWidth),
      };
    });
  }, [resolvedMinPanelWidth, widthStorageKey]);

  const geometry = companionSplitGeometry({
    containerWidth,
    preferredWidth,
    visible,
    maximized: requestedMaximized,
    widthTier,
    minMainWidth,
    minPanelWidth: resolvedMinPanelWidth,
  });
  const maximized = visible && requestedMaximized;
  const isOverlayOpen = visible && geometry.overlay;
  const maxPanelWidth = Math.max(resolvedMinPanelWidth, containerWidth - minMainWidth);
  const isSplitDocked = visible && !geometry.overlay;
  const effectivePanelWidth = Math.max(
    resolvedMinPanelWidth,
    Math.min(maxPanelWidth, geometry.panelWidth),
  );

  // The page takes its final layout at once. The panel fades out over it, where it was, and only
  // then lets go of its content.
  const dockedWidthRef = useRef<number | null>(null);
  const [closing, setClosing] = useState(false);
  const [shown, setShown] = useState({ visible, scopeKey, contentKey });
  if (shown.visible !== visible || shown.scopeKey !== scopeKey || shown.contentKey !== contentKey) {
    setShown({ visible, scopeKey, contentKey });
    setClosing(
      shown.visible &&
        !visible &&
        shown.scopeKey === scopeKey &&
        shown.contentKey === contentKey &&
        dockedWidthRef.current !== null &&
        !prefersReducedMotion(),
    );
  }
  useLayoutEffect(() => {
    if (visible) dockedWidthRef.current = isSplitDocked ? effectivePanelWidth : null;
  }, [effectivePanelWidth, isSplitDocked, visible]);
  useEffect(() => {
    if (!closing) return;
    // The fade starts with the first frame, which the new layout may hold up.
    let timer = 0;
    let frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(() => {
        timer = window.setTimeout(() => setClosing(false), COMPANION_CLOSE_DURATION_MS);
      });
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [closing]);

  const cancelDragFrame = useCallback(() => {
    if (dragRafRef.current !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
  }, []);

  const clearResizingGuard = useCallback(() => {
    if (resizingRef.current && typeof document !== "undefined") {
      delete document.documentElement.dataset.resizingPane;
    }
  }, []);

  const commitPreferredWidth = useCallback(
    (nextWidth: number) => {
      const rounded = Math.round(nextWidth);
      setPreferredEntry({ key: widthStorageKey, width: rounded });
      writePreferredCompanionWidth(widthStorageKey, rounded);
    },
    [widthStorageKey],
  );

  const resetPreferredWidth = useCallback(() => {
    cancelDragFrame();
    clearResizingGuard();
    resizingRef.current = false;
    resizedWidthRef.current = null;
    setPreferredEntry({ key: widthStorageKey, width: null });
    writePreferredCompanionWidth(widthStorageKey, null);
    setDragging(false);
  }, [cancelDragFrame, clearResizingGuard, widthStorageKey]);

  const finishResize = useCallback(() => {
    cancelDragFrame();
    if (resizingRef.current && visible && !geometry.overlay) {
      const width = resizedWidthRef.current ?? panelElementRef.current?.getBoundingClientRect().width;
      if (width !== null && width !== undefined && width >= resolvedMinPanelWidth) {
        commitPreferredWidth(width);
      }
    }
    clearResizingGuard();
    resizingRef.current = false;
    resizedWidthRef.current = null;
    setDragging(false);
  }, [cancelDragFrame, clearResizingGuard, commitPreferredWidth, visible, geometry.overlay, resolvedMinPanelWidth]);

  const beginResize = useCallback(() => {
    if (!visible || geometry.overlay) return;
    resizingRef.current = true;
    resizedWidthRef.current = null;
    if (typeof document !== "undefined") {
      document.documentElement.dataset.resizingPane = "true";
    }
    setDragging(true);
  }, [visible, geometry.overlay]);

  const handleCollapse = useCallback(() => {
    cancelDragFrame();
    clearResizingGuard();
    resizingRef.current = false;
    // A drag sets the width past React, which has to know it to undo it on the next opening.
    if (resizedWidthRef.current !== null) dockedWidthRef.current = resizedWidthRef.current;
    resizedWidthRef.current = null;
    setDragging(false);
    onClose({ restoreFocus: true });
  }, [cancelDragFrame, clearResizingGuard, onClose]);

  const syncWorkbenchColumnSplit = useCallback(
    (width: number | null) => {
      onSplitTrackWidthChange?.(width !== null && width > 0 ? Math.round(width) : null);
    },
    [onSplitTrackWidthChange],
  );

  const resizeFromHandle = useCallback(
    (width: number) => {
      resizedWidthRef.current = width;
      if (typeof window === "undefined") {
        runWithTranscriptLayoutLock(containerRef.current, () => {
          if (panelElementRef.current) panelElementRef.current.style.width = `${width}px`;
          syncWorkbenchColumnSplit(width);
        });
        return;
      }
      if (dragRafRef.current !== null) return;
      dragRafRef.current = window.requestAnimationFrame(() => {
        dragRafRef.current = null;
        const next = resizedWidthRef.current;
        if (next === null) return;
        runWithTranscriptLayoutLock(containerRef.current, () => {
          if (panelElementRef.current) {
            panelElementRef.current.style.width = `${next}px`;
          }
          syncWorkbenchColumnSplit(next);
          dividerRef.current?.setAttribute("aria-valuenow", String(next));
        });
      });
    },
    [syncWorkbenchColumnSplit],
  );

  const finishHandleResize = useCallback(
    (width?: number) => {
      cancelDragFrame();
      const target = width ?? resizedWidthRef.current ?? undefined;
      if (target !== undefined && target >= resolvedMinPanelWidth && containerWidth > 0) {
        if (panelElementRef.current) {
          panelElementRef.current.style.width = `${Math.round(target)}px`;
        }
        syncWorkbenchColumnSplit(target);
        commitPreferredWidth(target);
      }
      clearResizingGuard();
      resizingRef.current = false;
      resizedWidthRef.current = null;
      setDragging(false);
    },
    [
      cancelDragFrame,
      clearResizingGuard,
      commitPreferredWidth,
      containerWidth,
      resolvedMinPanelWidth,
      syncWorkbenchColumnSplit,
    ],
  );

  const toggleMaximized = useCallback(() => {
    setMaximized((value) => !value);
  }, []);

  useEffect(
    () => () => {
      cancelDragFrame();
      clearResizingGuard();
    },
    [cancelDragFrame, clearResizingGuard],
  );

  const prevCompanionSplitTrackRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    const nextTrack = isSplitDocked && effectivePanelWidth > 0 ? effectivePanelWidth : null;
    const prevTrack = prevCompanionSplitTrackRef.current;
    prevCompanionSplitTrackRef.current = nextTrack;
    syncWorkbenchColumnSplit(nextTrack);
    onSplitDockedChange?.(nextTrack !== null);
    // A maximized panel has no track, but the conversation behind it may be unsettled too.
    const closed = !visible && wasVisibleRef.current;
    if (closed && containerRef.current) {
      settleClosedPanelLayout(containerRef.current);
    } else if (prevTrack !== nextTrack) {
      compensateTranscriptLayoutInScope(containerRef.current);
    }
  }, [effectivePanelWidth, isSplitDocked, onSplitDockedChange, syncWorkbenchColumnSplit, visible]);

  useLayoutEffect(() => {
    onOverlayChange?.(isOverlayOpen);
  }, [isOverlayOpen, onOverlayChange]);

  useLayoutEffect(() => {
    return () => {
      onSplitDockedChange?.(false);
      onOverlayChange?.(false);
      onSplitTrackWidthChange?.(null);
    };
  }, [onOverlayChange, onSplitDockedChange, onSplitTrackWidthChange]);

  const lastCommittedWidthRef = useRef(0);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let pendingTransitionFlush = false;
    const commitWidth = (rawWidth: number) => {
      const width = Math.round(rawWidth);
      if (width > 0 && width !== lastCommittedWidthRef.current) {
        lastCommittedWidthRef.current = width;
        setContainerWidth((prev) => (prev === width ? prev : width));
      }
    };
    commitWidth(container.getBoundingClientRect().width);
    const unsubscribeSplitStart = subscribeSplitTransitionStart(() => {
      // Single-frame FLIP transitions (e.g. left-rail expand/collapse) already
      // committed the final container width in the DOM before GPU glide begins.
      // Sync target split geometry once right away so the docked panel never
      // clips during the 160–200ms glide, while coalescing duplicate ResizeObserver
      // callbacks until the transition settles.
      commitWidth(container.getBoundingClientRect().width);
    });
    const unsubscribeSplitEnd = subscribeSplitTransitionEnd(() => {
      if (!pendingTransitionFlush) return;
      pendingTransitionFlush = false;
      commitWidth(container.getBoundingClientRect().width);
    });
    if (typeof ResizeObserver !== "function") {
      return () => {
        unsubscribeSplitStart();
        unsubscribeSplitEnd();
      };
    }
    const observer = new ResizeObserver(([entry]) => {
      if (isSplitTransitionActive()) {
        pendingTransitionFlush = true;
        return;
      }
      commitWidth(entry?.contentRect.width ?? 0);
    });
    observer.observe(container);
    return () => {
      unsubscribeSplitStart();
      unsubscribeSplitEnd();
      observer.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    const container = containerRef.current;
    // Closing leaves the container as wide as it was, so only opening measures it.
    if (!container || !visible) return;
    const width = Math.round(container.getBoundingClientRect().width);
    if (width > 0 && width !== lastCommittedWidthRef.current) {
      lastCommittedWidthRef.current = width;
      setContainerWidth((prev) => (prev === width ? prev : width));
    }
  }, [visible]);

  useLayoutEffect(() => {
    const opened = visible && !wasVisibleRef.current;
    const closed = !visible && wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (closed) {
      setOpening(false);
      onAfterClose?.();
      return;
    }
    if (!opened) return;
    if (skipOpenAnimationRef.current) {
      setOpening(false);
      return;
    }
    setOpening(true);
  }, [onAfterClose, visible]);

  useLayoutEffect(() => {
    if (!opening) return;
    const timer = window.setTimeout(() => setOpening(false), COMPANION_OPEN_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [opening]);

  useLayoutEffect(() => {
    if (!visible) {
      cancelDragFrame();
      clearResizingGuard();
      resizingRef.current = false;
      resizedWidthRef.current = null;
      setDragging(false);
      setMaximized(false);
    }
  }, [cancelDragFrame, clearResizingGuard, visible]);

  useLayoutEffect(() => {
    setMaximized(false);
  }, [scopeKey]);

  useLayoutEffect(() => {
    if (!visible || !geometry.overlay) return;
    const panel = panelElementRef.current;
    if (!panel || panel.contains(document.activeElement)) return;
    panel.focus({ preventScroll: true });
  }, [visible, geometry.overlay, contentKey]);

  const handleOverlayEscape = useCallback(
    (event: {
      key: string;
      defaultPrevented: boolean;
      target: EventTarget | null;
      preventDefault(): void;
      stopPropagation(): void;
    }) => {
      if (event.key !== "Escape" || event.defaultPrevented || isImeKeyboardEvent(event as KeyboardEvent)) {
        return false;
      }
      const target = event.target as HTMLElement | null;
      const isPassthroughInput =
        target?.tagName === "INPUT" && target.dataset.escapePassthrough === "true";
      if (
        target &&
        !isPassthroughInput &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          Boolean(
            target.closest(
              '.xterm, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
            ),
          ))
      ) {
        return false;
      }
      if (
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-slot="popover-content"][data-state="open"], [data-slot="combobox-content"][data-state="open"]',
        )
      ) {
        return false;
      }
      event.preventDefault();
      event.stopPropagation();
      if (requestedMaximized) {
        setMaximized(false);
      } else {
        handleCollapse();
      }
      return true;
    },
    [handleCollapse, requestedMaximized],
  );

  useEffect(() => {
    if (!isOverlayOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      handleOverlayEscape(event);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleOverlayEscape, isOverlayOpen]);

  useLayoutEffect(() => {
    if (!dragging) return;
    const finish = () => finishResize();
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    window.addEventListener("blur", finish);
    return () => {
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      window.removeEventListener("blur", finish);
    };
  }, [dragging, finishResize]);

  return (
    <div
      ref={containerRef}
      className={`dokod-companion-split relative flex h-full min-h-0 min-w-0 flex-1 ${className}`.trim()}
      data-companion-open={visible ? "true" : undefined}
      onPointerCancelCapture={() => {
        if (resizingRef.current) finishResize();
      }}
      onKeyUpCapture={() => {
        if (resizingRef.current) finishResize();
      }}
      onBlurCapture={(event) => {
        if (resizingRef.current && !event.currentTarget.contains(event.relatedTarget as Node | null)) {
          finishResize();
        }
      }}
    >
      <div
        id={`${layoutId}-companion-layout`}
        className={`relative flex h-full min-h-0 min-w-0 flex-1 overflow-hidden ${dragging ? "[&_iframe]:pointer-events-none" : ""}`}
        data-companion-layout={geometry.compact ? "compact" : "split"}
        data-companion-visible={visible || undefined}
        data-resizing={dragging || undefined}
      >
        <div
          id={`${layoutId}-main`}
          className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${geometry.compact ? "!absolute inset-0 !h-full !w-full" : ""} ${geometry.mainHidden ? "invisible pointer-events-none" : ""}`}
          style={isSplitDocked ? { minWidth: `${geometry.mainMinimumWidth}px` } : undefined}
          aria-hidden={geometry.mainHidden || undefined}
          inert={geometry.mainHidden || undefined}
        >
          {children}
        </div>

        {isSplitDocked ? (
          <div
            ref={dividerRef}
            id={`${layoutId}-companion-resize`}
            role="separator"
            aria-orientation="vertical"
            aria-controls={resolvedPanelId}
            aria-valuemin={resolvedMinPanelWidth}
            aria-valuemax={maxPanelWidth}
            aria-valuenow={effectivePanelWidth}
            className="dokod-companion-divider relative z-[32] -ms-px w-px shrink-0 border-l border-[var(--border-1)]"
          >
            <ResizableDrawerHandle
              className="dokod-drawer-resize-handle"
              label={handleLabel}
              ariaLabel={t("common.companionSidebar.collapseAction", { label: handleLabel })}
              controls={resolvedPanelId}
              resizable
              resizing={dragging}
              readWidth={() =>
                Math.round(
                  panelElementRef.current?.getBoundingClientRect().width ?? effectivePanelWidth,
                )
              }
              minWidth={resolvedMinPanelWidth}
              maxWidth={maxPanelWidth}
              onToggle={handleCollapse}
              onDragCollapse={handleCollapse}
              onResizeStart={beginResize}
              onResize={resizeFromHandle}
              onResizeEnd={finishHandleResize}
              onResetWidth={resetPreferredWidth}
            />
          </div>
        ) : null}

        {visible || mounted || closing ? (
          <div
            ref={panelElementRef}
            id={resolvedPanelId}
            data-companion-panel="true"
            className={`relative min-h-0 min-w-0 shrink-0 overflow-hidden bg-[var(--background)] outline-none ${
              geometry.overlay ? "!absolute inset-0 z-10 !h-full !w-full" : ""
            } ${closing ? "!absolute inset-y-0 right-0 z-10 pointer-events-none" : !visible ? "hidden invisible pointer-events-none" : ""}`}
            style={
              isSplitDocked
                ? { width: `${effectivePanelWidth}px` }
                : closing
                  ? { width: `${dockedWidthRef.current}px` }
                  : undefined
            }
            data-companion-closing={closing || undefined}
            data-companion-opening={opening && visible && !geometry.overlay ? "split" : undefined}
            data-companion-overlay={isOverlayOpen ? "true" : undefined}
            data-companion-maximized={maximized ? "true" : undefined}
            aria-label={panelLabel}
            aria-hidden={!visible || undefined}
            inert={!visible || undefined}
            tabIndex={visible && geometry.overlay ? -1 : undefined}
            onKeyDown={isOverlayOpen ? (event) => { handleOverlayEscape(event); } : undefined}
          >
            {mounted || closing
              ? renderPanel({
                  compact: geometry.compact,
                  overlay: geometry.overlay,
                  maximized,
                  toggleMaximized,
                  closing,
                })
              : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export { CompanionPanelHeader } from "./CompanionPanelHeader";
