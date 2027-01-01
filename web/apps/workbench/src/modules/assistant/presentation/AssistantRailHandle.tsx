import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
export { useResizableDrawerWidth } from "../../../shared/ResizableDrawerHandle";

const BADGE_ENTER_MS = 280;
const BADGE_CHANGE_MS = 340;
const BADGE_EXIT_MS = 200;

type BadgeDirection = "up" | "down";
type BadgePhase = "idle" | "enter" | "change" | "exit";
type BadgeBump = "up-a" | "up-b" | "down-a" | "down-b";

interface BadgeTransitionState {
  visible: boolean;
  displayCount: number;
  currentText: string;
  previousText: string | null;
  direction: BadgeDirection | null;
  phase: BadgePhase;
  bump: BadgeBump | null;
  seq: number;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
}

function formatBadgeCount(count: number): string {
  return count > 99 ? "99+" : String(count);
}

export function AssistantTasksCountBadge({
  count,
  waitingCount = 0,
  unreadDoneCount = 0,
  tone = "tasks",
}: {
  count: number;
  waitingCount?: number;
  unreadDoneCount?: number;
  tone?: "tasks" | "neutral";
}) {
  const normalizedCount = Math.max(0, count);
  const isNeutral = tone === "neutral";
  const hasWaiting = !isNeutral && waitingCount > 0;
  const hasUnreadDone = !isNeutral && unreadDoneCount > 0;
  const [state, setState] = useState<BadgeTransitionState>(() => ({
    visible: normalizedCount > 0,
    displayCount: normalizedCount,
    currentText: normalizedCount > 0 ? formatBadgeCount(normalizedCount) : "",
    previousText: null,
    direction: null,
    phase: "idle",
    bump: null,
    seq: 0,
  }));
  const prevCountRef = useRef(normalizedCount);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    [],
  );

  useLayoutEffect(() => {
    const prevCount = prevCountRef.current;
    if (normalizedCount === prevCount) return;
    prevCountRef.current = normalizedCount;

    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    if (prefersReducedMotion()) {
      setState((current) => ({
        visible: normalizedCount > 0,
        displayCount: normalizedCount,
        currentText: normalizedCount > 0 ? formatBadgeCount(normalizedCount) : "",
        previousText: null,
        direction: null,
        phase: "idle",
        bump: null,
        seq: current.seq,
      }));
      return;
    }

    if (prevCount === 0 && normalizedCount > 0) {
      const nextText = formatBadgeCount(normalizedCount);
      setState((current) => ({
        visible: true,
        displayCount: normalizedCount,
        currentText: nextText,
        previousText: null,
        direction: "up",
        phase: "enter",
        bump: null,
        seq: current.seq + 1,
      }));
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setState((current) =>
          current.phase === "enter"
            ? { ...current, direction: null, phase: "idle" }
            : current,
        );
      }, BADGE_ENTER_MS);
      return;
    }

    if (prevCount > 0 && normalizedCount === 0) {
      setState((current) => ({
        ...current,
        displayCount: 0,
        previousText: null,
        direction: null,
        phase: "exit",
        bump: null,
      }));
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setState((current) =>
          current.phase === "exit"
            ? {
                ...current,
                visible: false,
                currentText: "",
                phase: "idle",
              }
            : current,
        );
      }, BADGE_EXIT_MS);
      return;
    }

    const prevText = formatBadgeCount(prevCount);
    const nextText = formatBadgeCount(normalizedCount);
    if (prevText === nextText) {
      setState((current) => ({
        ...current,
        displayCount: normalizedCount,
      }));
      return;
    }

    const direction: BadgeDirection = normalizedCount > prevCount ? "up" : "down";
    setState((current) => {
      const nextSeq = current.seq + 1;
      const bump: BadgeBump =
        direction === "up"
          ? nextSeq % 2 === 0
            ? "up-a"
            : "up-b"
          : nextSeq % 2 === 0
            ? "down-a"
            : "down-b";
      return {
        visible: true,
        displayCount: normalizedCount,
        currentText: nextText,
        previousText: prevText,
        direction,
        phase: "change",
        bump,
        seq: nextSeq,
      };
    });
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setState((current) =>
        current.phase === "change"
          ? {
              ...current,
              previousText: null,
              direction: null,
              phase: "idle",
              bump: null,
            }
          : current,
      );
    }, BADGE_CHANGE_MS);
  }, [normalizedCount]);

  if (!state.visible) {
    if (!hasUnreadDone) return null;
    return (
      <span className="dokod-assistant-tasks-badge is-dot-only" aria-hidden="true">
        <span className="dokod-assistant-tasks-badge__dot" />
      </span>
    );
  }

  const isExiting = state.phase === "exit";
  const isEntering = state.phase === "enter";
  const isRolling = state.previousText !== null && state.direction !== null;

  return (
    <span
      className={isNeutral ? "dokod-assistant-tasks-badge is-neutral" : "dokod-assistant-tasks-badge"}
      aria-hidden="true"
    >
      <span
        className={`dokod-topbar-tasks-badge-pill dokod-assistant-tasks-badge__pill${
          isNeutral ? " is-neutral" : ""
        }${
          hasWaiting ? " is-needs-me" : ""
        }${!hasWaiting && hasUnreadDone ? " has-unread-done" : ""}${
          isEntering ? " is-entering" : ""
        }${isExiting ? " is-exiting" : ""}`}
        data-bump={state.bump ?? undefined}
      >
        <span className="dokod-topbar-tasks-badge-viewport">
          {isRolling ? (
            <span
              key={`out-${state.seq}`}
              aria-hidden="true"
              className={`dokod-topbar-tasks-badge-digit is-out is-${state.direction}`}
            >
              {state.previousText}
            </span>
          ) : null}
          <span
            key={`in-${state.seq}`}
            className={`dokod-topbar-tasks-badge-digit${
              isEntering
                ? " is-enter"
                : isRolling
                  ? ` is-in is-${state.direction}`
                  : ""
            }`}
          >
            {state.currentText}
          </span>
        </span>
      </span>
    </span>
  );
}

type ResizeGesture = {
  pointerId: number;
  anchorX: number;
  anchorWidth: number;
  initialWidth: number;
  width?: number;
  moved: boolean;
  active: boolean;
  approaching: boolean;
};

const COLLAPSE_DRAG_OVERSHOOT_PX = 60;
/** Below this a press is still a click: trackpads drift a few pixels while tapping. */
const DRAG_START_THRESHOLD_PX = 6;

export function AssistantRailHandle({
  label, controls, collapsed, disabled, resizing = false, collapseApproaching = false, width, minWidth, maxWidth, direction,
  collapsedContent, collapsedBadgeCount = 0, className, style,
  onToggle, onDragCollapse, onResizeStart, onResize, onResizeEnd, onDoubleClick,
}: {
  label: string;
  controls: string;
  collapsed: boolean;
  disabled: boolean;
  resizing?: boolean;
  collapseApproaching?: boolean;
  width: number;
  minWidth: number;
  maxWidth: number;
  direction: 1 | -1;
  collapsedContent?: ReactNode;
  collapsedBadgeCount?: number;
  className?: string;
  style?: CSSProperties;
  onToggle(): void;
  onDragCollapse?(): void;
  onResizeStart?(): void;
  onResize(width: number): void;
  onResizeEnd(width?: number): void;
  onDoubleClick?(): void;
}) {
  const { t } = useDokodI18n();
  const gesture = useRef<ResizeGesture | null>(null);
  const [dragging, setDragging] = useState(false);
  const [approachingCollapse, setApproachingCollapse] = useState(false);
  const action = t(collapsed ? "assistant.layout.expandRail" : "assistant.layout.collapseRail", { label });
  const showCollapsedIcon = collapsed && Boolean(collapsedContent);
  const hasActiveBadge = showCollapsedIcon && collapsedBadgeCount > 0;
  const isResizing = resizing || dragging;
  const isCollapseApproaching = collapseApproaching || approachingCollapse;

  return (
    <button
      type="button"
      className={className ? `dokod-assistant-rail-handle ${className}` : "dokod-assistant-rail-handle"}
      style={style}
      data-resizing={isResizing ? "true" : undefined}
      data-collapse-approaching={isCollapseApproaching ? "true" : undefined}
      data-has-collapsed-icon={showCollapsedIcon ? "true" : undefined}
      data-has-active-badge={hasActiveBadge ? "true" : undefined}
      disabled={disabled}
      aria-label={action}
      aria-controls={controls}
      aria-expanded={!collapsed}
      onMouseDown={event => {
        event.preventDefault();
      }}
      onClick={event => {
        if (event.detail > 0) event.currentTarget.blur();
        const moved = gesture.current?.moved ?? false;
        gesture.current = null;
        if (event.detail === 0) {
          playUiSound(collapsed ? "tick" : "off", { volume: 0.72 });
          onToggle();
          return;
        }
        if (moved) return;
        if (!collapsed && event.altKey && onDoubleClick) {
          playUiSound("detent", { volume: 0.75 });
          onDoubleClick();
          return;
        }
        playUiSound(collapsed ? "tick" : "off", { volume: 0.72 });
        onToggle();
      }}
      onDoubleClick={event => {
        if (collapsed || !onDoubleClick) return;
        event.stopPropagation();
        playUiSound("detent", { volume: 0.75 });
        onDoubleClick();
      }}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        event.stopPropagation();
        if (document.activeElement === event.currentTarget) event.currentTarget.blur();
        const startWidth = collapsed ? 0 : width;
        gesture.current = {
          pointerId: event.pointerId,
          anchorX: event.clientX,
          anchorWidth: startWidth,
          initialWidth: startWidth,
          moved: false,
          active: true,
          approaching: false,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const drag = gesture.current;
        if (!drag?.active || drag.pointerId !== event.pointerId) return;
        const delta = (event.clientX - drag.anchorX) * direction;
        if (!drag.moved && Math.abs(delta) < DRAG_START_THRESHOLD_PX) return;
        if (collapsed) {
          if (delta >= 20) {
            drag.moved = true;
            drag.active = false;
            playUiSound("tick", { volume: 0.75 });
            onToggle();
          }
          return;
        }
        if (!drag.moved) {
          drag.moved = true;
          setDragging(true);
          onResizeStart?.();
        }
        const requested = Math.round(drag.anchorWidth + delta);
        if (requested < minWidth - COLLAPSE_DRAG_OVERSHOOT_PX) {
          const restoredWidth = drag.initialWidth;
          drag.active = false;
          drag.width = restoredWidth;
          setDragging(false);
          setApproachingCollapse(false);
          if (restoredWidth >= minWidth) {
            onResize(restoredWidth);
          }
          playUiSound("off", { volume: 0.75 });
          (onDragCollapse ?? onToggle)();
          return;
        }
        const nextApproaching = requested < minWidth;
        if (nextApproaching !== drag.approaching) {
          drag.approaching = nextApproaching;
          setApproachingCollapse(nextApproaching);
          if (nextApproaching) {
            playUiSound("detent", { volume: 0.65 });
          }
        }
        const next = Math.max(minWidth, Math.min(maxWidth, requested));
        if (requested > maxWidth) {
          drag.anchorX = event.clientX;
          drag.anchorWidth = maxWidth;
        }
        if (next === (drag.width ?? width)) return;
        drag.width = next;
        onResize(next);
      }}
      onPointerUp={event => {
        const drag = gesture.current;
        if (!drag?.active || drag.pointerId !== event.pointerId) return;
        drag.active = false;
        if (drag.moved) {
          setDragging(false);
          setApproachingCollapse(false);
          onResizeEnd(drag.width);
        }
      }}
      onLostPointerCapture={event => {
        const drag = gesture.current;
        if (!drag?.active || drag.pointerId !== event.pointerId) return;
        drag.active = false;
        if (drag.moved) {
          setDragging(false);
          setApproachingCollapse(false);
          onResizeEnd(drag.width);
        }
      }}
      onKeyDown={event => {
        if (collapsed) return;
        const step = 16 * direction;
        const sizes: Record<string, number | undefined> = {
          ArrowLeft: width - step,
          ArrowRight: width + step,
          Home: minWidth,
          End: maxWidth,
        };
        const next = sizes[event.key];
        if (next === undefined) return;
        event.preventDefault();
        const bounded = Math.max(minWidth, Math.min(maxWidth, next));
        if (width !== bounded) onResizeEnd(bounded);
      }}
    >
      {showCollapsedIcon ? (
        <span className="dokod-assistant-rail-handle__pill" aria-hidden="true">
          {collapsedContent}
          <AssistantTasksCountBadge count={collapsedBadgeCount} />
        </span>
      ) : null}
    </button>
  );
}
