import type { CSSProperties, JSX, KeyboardEvent, PointerEvent, ReactNode } from "react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react";

import { cn, isImeKeyboardEvent } from "#lib/utils";
import {
  prefersReducedMotion,
  type SpringBoxState
} from "../../motion/helpers";
import { playUiSound } from "#sound";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  type TooltipSide
} from "#components/tooltip";
import {
  beginHorizontalTabDrag,
  computeHorizontalTabSlotLeft,
  isHorizontalDragPointerPressed,
  reorderHorizontalTabs,
  stepHorizontalTabDrag,
  type HorizontalTabDragSession,
  type HorizontalTabMetric
} from "../underline-tabs/horizontalTabDrag";

export interface SegmentBarItem<TValue extends string> {
  id?: string;
  ariaControls?: string;
  ariaLabel?: string;
  className?: string;
  count?: ReactNode;
  disabled?: boolean;
  disabledReason?: string;
  icon?: ReactNode;
  activeIcon?: ReactNode;
  value: TValue;
  label: ReactNode;
  tooltip?: ReactNode;
  testId?: string;
  onPointerEnter?: () => void;
  onPointerDown?: () => void;
  onFocus?: () => void;
}

export type SegmentBarSize = "default" | "compact";
export type SegmentBarWidth = "equal" | "auto";
export type SegmentBarRole = "tablist" | "radiogroup";

export interface SegmentBarProps<TValue extends string> {
  segments: ReadonlyArray<SegmentBarItem<TValue>>;
  value: TValue;
  onValueChange: (value: TValue) => void;
  /** Optional drag-to-reorder callback receiving the updated segment order. */
  onReorder?: (order: TValue[]) => void;
  /** Optional accessibility description for reorderable segments. */
  reorderHintLabel?: string;
  /** Prevent default on `mousedown` so clicking or dragging never steals focus from an editor. */
  preventMouseDownDefault?: boolean;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  className?: string;
  size?: SegmentBarSize;
  width?: SegmentBarWidth;
  /** Semantic ARIA role: `tablist` for panel switching, `radiogroup` for single-choice preferences. */
  role?: SegmentBarRole;
  /** Preferred tooltip placement for segments with `tooltip`; defaults to `"top"`. */
  tooltipSide?: TooltipSide;
  testId?: string;
}

interface SlotSpringState {
  tx: number;
  vtx: number;
  tw: number;
  vtw: number;
}

interface SlotViewportSnapshot {
  left: number;
  width: number;
}

const ACTIVE_PILL_SPRING = { stiffness: 420, dampingRatio: 0.96 } as const;
const SLOT_MORPH_SPRING = { stiffness: 420, dampingRatio: 0.96 } as const;
const COUNT_ENTER_MS = 260;
const COUNT_CHANGE_MS = 280;
const COUNT_EXIT_MS = 240;

type CountDirection = "up" | "down";
type CountBump = "up-a" | "up-b" | "down-a" | "down-b";
type CountPhase = "idle" | "enter" | "change" | "exit";

interface SegmentCountState {
  readonly rendered: boolean;
  readonly open: boolean;
  readonly current: ReactNode;
  readonly previous: ReactNode | null;
  readonly direction: CountDirection | null;
  readonly phase: CountPhase;
  readonly bump: CountBump | null;
  readonly seq: number;
}

function isCountPresent(count: ReactNode): boolean {
  return count !== undefined && count !== null && count !== false && count !== "";
}

function SegmentBarCount({
  count,
  isActive,
  disabled
}: {
  count: ReactNode;
  isActive: boolean;
  disabled?: boolean;
}): JSX.Element | null {
  const present = isCountPresent(count);
  const [state, setState] = useState<SegmentCountState>(() => ({
    rendered: present,
    open: present,
    current: present ? count : null,
    previous: null,
    direction: null,
    phase: "idle",
    bump: null,
    seq: 0
  }));
  const prevCountRef = useRef<ReactNode>(count);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafRef = useRef<number | null>(null);
  const rafNestedRef = useRef<number | null>(null);

  useEffect(() => {
    const prevCount = prevCountRef.current;
    prevCountRef.current = count;
    if (Object.is(prevCount, count)) return;

    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (rafNestedRef.current !== null) {
      cancelAnimationFrame(rafNestedRef.current);
      rafNestedRef.current = null;
    }

    const wasPresent = isCountPresent(prevCount);
    const nowPresent = isCountPresent(count);

    if (prefersReducedMotion()) {
      setState((current) => ({
        rendered: nowPresent,
        open: nowPresent,
        current: nowPresent ? count : null,
        previous: null,
        direction: null,
        phase: "idle",
        bump: null,
        seq: current.seq + 1
      }));
      return;
    }

    if (!wasPresent && nowPresent) {
      setState((current) => ({
        rendered: true,
        open: false,
        current: count,
        previous: null,
        direction: "up",
        phase: "enter",
        bump: null,
        seq: current.seq + 1
      }));
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        rafNestedRef.current = requestAnimationFrame(() => {
          rafNestedRef.current = null;
          setState((current) =>
            current.phase === "enter" ? { ...current, open: true } : current
          );
        });
      });
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setState((current) =>
          current.phase === "enter"
            ? { ...current, direction: null, phase: "idle" }
            : current
        );
      }, COUNT_ENTER_MS);
      return;
    }

    if (wasPresent && !nowPresent) {
      setState((current) => ({
        ...current,
        open: false,
        previous: null,
        direction: null,
        phase: "exit",
        bump: null
      }));
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setState((current) =>
          current.phase === "exit"
            ? {
                ...current,
                rendered: false,
                current: null,
                phase: "idle"
              }
            : current
        );
      }, COUNT_EXIT_MS);
      return;
    }

    if (nowPresent) {
      const direction: CountDirection =
        typeof count === "number" && typeof prevCount === "number"
          ? count >= prevCount
            ? "up"
            : "down"
          : "up";
      setState((current) => {
        const nextSeq = current.seq + 1;
        const bump: CountBump =
          direction === "up"
            ? nextSeq % 2 === 0
              ? "up-a"
              : "up-b"
            : nextSeq % 2 === 0
              ? "down-a"
              : "down-b";
        return {
          rendered: true,
          open: true,
          current: count,
          previous: prevCount,
          direction,
          phase: "change",
          bump,
          seq: nextSeq
        };
      });
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setState((current) =>
          current.phase === "change"
            ? {
                ...current,
                previous: null,
                direction: null,
                phase: "idle",
                bump: null
              }
            : current
        );
      }, COUNT_CHANGE_MS);
    }
  }, [count]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (rafNestedRef.current !== null) cancelAnimationFrame(rafNestedRef.current);
    },
    []
  );

  if (!state.rendered) return null;

  const isEntering = state.phase === "enter";
  const isRolling = state.previous !== null && state.direction !== null;

  return (
    <span
      className="dokod-segment-count-slot shrink-0"
      data-open={state.open ? "true" : "false"}
      aria-hidden={!state.open || undefined}
    >
      <span
        className={cn(
          "dokod-segment-count-pill inline-flex h-[17px] min-w-[17px] shrink-0 items-center justify-center rounded-full px-1.5 font-mono text-[10.5px] font-medium leading-none tabular-nums transition-colors",
          disabled
            ? "bg-[var(--transparency-block)] text-[var(--text-disabled)]"
            : isActive
              ? "bg-[var(--dokod-brand-soft)] text-[var(--dokod-brand,var(--text-primary))]"
              : "bg-[color-mix(in_srgb,var(--text-primary)_7%,transparent)] text-[var(--text-tertiary)]"
        )}
        data-bump={state.bump ?? undefined}
        data-slot="segment-bar-count"
      >
        <span className="dokod-segment-count-viewport">
          {isRolling ? (
            <span
              key={`out-${state.seq}`}
              aria-hidden="true"
              className={`dokod-segment-count-digit is-out is-${state.direction}`}
            >
              {state.previous}
            </span>
          ) : null}
          <span
            key={`in-${state.seq}`}
            className={cn(
              "dokod-segment-count-digit",
              isEntering
                ? "is-enter"
                : isRolling
                  ? `is-in is-${state.direction}`
                  : undefined
            )}
          >
            {state.current}
          </span>
        </span>
      </span>
    </span>
  );
}

/**
 * Canonical segmented switcher with an enclosed recessed hairline track and
 * concentric spring-tracked floating active thumb. Generic over the segment
 * value type so callers stay type-safe for any number of segments.
 */
function SegmentBar<TValue extends string>({
  segments,
  value,
  onValueChange,
  onReorder,
  reorderHintLabel,
  preventMouseDownDefault = false,
  ariaLabel,
  ariaLabelledBy,
  className,
  size = "default",
  width = "equal",
  role = "tablist",
  tooltipSide = "top",
  testId
}: SegmentBarProps<TValue>): JSX.Element {
  const flipClampPx = 24;
  const canReorder = Boolean(onReorder && segments.length > 1);
  const [hoveredValue, setHoveredValue] = useState<TValue | null>(null);
  const [draggingValue, setDraggingValue] = useState<TValue | null>(null);
  const [previewOrder, setPreviewOrder] = useState<readonly TValue[] | null>(null);

  const renderedSegments = useMemo(() => {
    if (!previewOrder || !canReorder) return segments;
    const byValue = new Map<TValue, SegmentBarItem<TValue>>(
      segments.map((segment) => [segment.value, segment])
    );
    const ordered: SegmentBarItem<TValue>[] = [];
    const seen = new Set<TValue>();
    for (const key of previewOrder) {
      const found = byValue.get(key);
      if (found && !seen.has(key)) {
        seen.add(key);
        ordered.push(found);
      }
    }
    for (const segment of segments) {
      if (!seen.has(segment.value)) {
        seen.add(segment.value);
        ordered.push(segment);
      }
    }
    return ordered;
  }, [canReorder, previewOrder, segments]);

  const activeIndex = renderedSegments.findIndex((segment) => segment.value === value);
  const orderSignature = renderedSegments.map((segment) => segment.value).join("\0");
  // Geometry effects follow what changes the layout, not the array's identity:
  // callers often pass a fresh inline array, and re-running the FLIP on every
  // parent render replays a slide from positions measured mid-animation (for
  // example inside a popover that is still scaling open).
  const layoutSignature = renderedSegments
    .map((segment) => `${segment.value}\u0001${segment.disabled ? 1 : 0}`)
    .join("\0");
  const layoutSegments = useMemo(() => renderedSegments, [layoutSignature]);

  const containerRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const buttonRefs = useRef<Partial<Record<TValue, HTMLButtonElement>>>({});
  const backdropRefs = useRef<Partial<Record<TValue, HTMLSpanElement>>>({});
  const pillSpringRef = useRef<SpringBoxState>({ x: 0, w: 0, vx: 0, vw: 0 });
  const slotSpringsRef = useRef<Map<string, SlotSpringState>>(new Map());
  const lastContainerLeftRef = useRef<number | null>(null);
  const lastSlotSnapshotsRef = useRef<Map<string, SlotViewportSnapshot>>(new Map());
  const lastLocalLayoutsRef = useRef<Map<TValue, { offsetLeft: number; offsetWidth: number }>>(new Map());
  const lastValueRef = useRef<TValue>(value);
  const lastOrderSignatureRef = useRef<string>(orderSignature);
  const dragRef = useRef<HorizontalTabDragSession<TValue> | null>(null);
  const cleanupDragListenersRef = useRef<(() => void) | null>(null);
  const clearSuppressClickTimerRef = useRef<number | null>(null);
  const prevDocumentCursorRef = useRef<string | null>(null);
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;
  const suppressClickRef = useRef(false);
  const releaseFlipRef = useRef(false);
  const animatingRef = useRef(false);
  const mountedRef = useRef(false);
  const writeGenerationRef = useRef(0);

  const scheduleDomWrite = useCallback((write: () => void, defer: boolean) => {
    const generation = ++writeGenerationRef.current;
    if (!defer || typeof queueMicrotask !== "function") {
      write();
      return;
    }
    queueMicrotask(() => {
      if (writeGenerationRef.current !== generation) return;
      write();
    });
  }, []);

  const readActiveBox = useCallback((): { x: number; w: number } | null => {
    const button = buttonRefs.current[value];
    if (!button) return null;
    return { x: button.offsetLeft, w: button.offsetWidth };
  }, [value]);

  const paintDraggedSlot = useCallback(
    (drag: HorizontalTabDragSession<TValue>) => {
      const container = containerRef.current;
      const button = buttonRefs.current[drag.draggedValue];
      if (!container || !button) return;
      writeGenerationRef.current += 1;
      button.style.transform = `translate3d(${drag.offsetX.toFixed(2)}px, 0, 0)`;

      const liveLeft = button.offsetLeft + drag.offsetX;
      const buttonWidth = button.offsetWidth;
      const containerLeft = container.getBoundingClientRect().left;
      lastSlotSnapshotsRef.current.set(drag.draggedValue, {
        left: containerLeft + liveLeft,
        width: buttonWidth
      });
      if (drag.draggedValue === value) {
        const indicator = indicatorRef.current;
        pillSpringRef.current = { x: liveLeft, w: buttonWidth, vx: 0, vw: 0 };
        if (indicator) {
          indicator.style.transform = `translate3d(${liveLeft.toFixed(2)}px, 0, 0)`;
          indicator.style.width = `${buttonWidth}px`;
        }
      } else {
        const backdrop = backdropRefs.current[drag.draggedValue];
        if (backdrop) {
          backdrop.style.transform = `translate3d(${liveLeft.toFixed(2)}px, 0, 0)`;
          backdrop.style.width = `${buttonWidth}px`;
        }
      }
    },
    [value]
  );

  const captureSnapshots = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const containerLeft = container.getBoundingClientRect().left;
    lastContainerLeftRef.current = containerLeft;
    const activeDrag = dragRef.current?.active ? dragRef.current : null;
    for (const segment of layoutSegments) {
      const button = buttonRefs.current[segment.value];
      if (!button) continue;
      if (activeDrag && activeDrag.draggedValue === segment.value) {
        const visualLeft =
          computeHorizontalTabSlotLeft(
            activeDrag.order,
            activeDrag.widths,
            activeDrag.gapPx,
            activeDrag.originLeft,
            activeDrag.slotIndex
          ) + activeDrag.offsetX;
        lastSlotSnapshotsRef.current.set(segment.value, {
          left: containerLeft + visualLeft,
          width: button.offsetWidth
        });
        continue;
      }
      const item = slotSpringsRef.current.get(segment.value);
      const tx = item?.tx ?? 0;
      const tw = item?.tw ?? 0;
      lastSlotSnapshotsRef.current.set(segment.value, {
        left: containerLeft + button.offsetLeft + tx,
        width: Math.max(0, button.offsetWidth + tw)
      });
    }
  }, [layoutSegments]);

  const paintDraggedSlotRef = useRef(paintDraggedSlot);
  paintDraggedSlotRef.current = paintDraggedSlot;
  const captureSnapshotsRef = useRef(captureSnapshots);
  captureSnapshotsRef.current = captureSnapshots;

  const snapGeometry = useCallback(
    (options?: { deferWrite?: boolean }) => {
      const container = containerRef.current;
      const indicator = indicatorRef.current;
      if (!container) return;

      const activeDrag = dragRef.current?.active ? dragRef.current : null;

      // Phase 1: Batch all layout reads before any DOM style writes.
      const containerLeft = container.getBoundingClientRect().left;
      const measurements: Array<{
        segmentValue: TValue;
        button: HTMLButtonElement;
        backdrop: HTMLSpanElement | undefined;
        offsetLeft: number;
        offsetWidth: number;
      }> = [];
      let activeBox: { x: number; w: number } | null = null;
      let layoutChanged =
        lastLocalLayoutsRef.current.size !== layoutSegments.length ||
        lastValueRef.current !== value;

      for (const segment of layoutSegments) {
        const button = buttonRefs.current[segment.value];
        if (!button) continue;
        const offsetLeft = button.offsetLeft;
        const offsetWidth = button.offsetWidth;
        const prevLayout = lastLocalLayoutsRef.current.get(segment.value);
        if (
          !prevLayout ||
          prevLayout.offsetLeft !== offsetLeft ||
          prevLayout.offsetWidth !== offsetWidth
        ) {
          layoutChanged = true;
        }
        measurements.push({
          segmentValue: segment.value,
          button,
          backdrop: backdropRefs.current[segment.value],
          offsetLeft,
          offsetWidth
        });
        if (segment.value === value) {
          activeBox = { x: offsetLeft, w: offsetWidth };
        }
      }

      const hasResidualTransform = measurements.some(
        (item) =>
          !(activeDrag && activeDrag.draggedValue === item.segmentValue) &&
          item.button.style.transform !== ""
      );
      const indicatorReady = indicator ? indicator.dataset.ready === "true" : true;
      const pillMatches =
        activeBox !== null &&
        pillSpringRef.current.x === activeBox.x &&
        pillSpringRef.current.w === activeBox.w &&
        pillSpringRef.current.vx === 0 &&
        pillSpringRef.current.vw === 0;

      lastContainerLeftRef.current = containerLeft;
      lastValueRef.current = value;
      lastSlotSnapshotsRef.current.clear();
      lastLocalLayoutsRef.current.clear();

      for (const item of measurements) {
        lastLocalLayoutsRef.current.set(item.segmentValue, {
          offsetLeft: item.offsetLeft,
          offsetWidth: item.offsetWidth
        });
        if (activeDrag && activeDrag.draggedValue === item.segmentValue) {
          continue;
        }
        slotSpringsRef.current.set(item.segmentValue, { tx: 0, vtx: 0, tw: 0, vtw: 0 });
        lastSlotSnapshotsRef.current.set(item.segmentValue, {
          left: containerLeft + item.offsetLeft,
          width: item.offsetWidth
        });
      }

      if (activeBox && (!activeDrag || activeDrag.draggedValue !== value)) {
        pillSpringRef.current = { x: activeBox.x, w: activeBox.w, vx: 0, vw: 0 };
      }

      if (
        !activeDrag &&
        !layoutChanged &&
        !hasResidualTransform &&
        (activeBox ? indicatorReady && pillMatches : !indicatorReady)
      ) {
        return;
      }

      // Phase 2: Apply style writes after reads (deferred to microtask on cold mount
      // so sibling SegmentBars share one layout pass before first paint).
      scheduleDomWrite(() => {
        if (!container.isConnected) return;
        for (const item of measurements) {
          if (activeDrag && activeDrag.draggedValue === item.segmentValue) {
            continue;
          }
          if (item.button.style.transform) {
            item.button.style.transform = "";
          }
          if (item.backdrop) {
            item.backdrop.style.transform = `translate3d(${item.offsetLeft}px, 0, 0)`;
            item.backdrop.style.width = `${item.offsetWidth}px`;
          }
        }

        if (indicator) {
          if (activeBox && (!activeDrag || activeDrag.draggedValue !== value)) {
            indicator.style.transform = `translate3d(${activeBox.x}px, 0, 0)`;
            indicator.style.width = `${activeBox.w}px`;
            indicator.dataset.ready = "true";
          } else if (!activeBox) {
            delete indicator.dataset.ready;
          }
        }

        if (activeDrag) {
          paintDraggedSlot(activeDrag);
        }
      }, Boolean(options?.deferWrite));
    },
    [layoutSegments, value, paintDraggedSlot, scheduleDomWrite]
  );

  useLayoutEffect(() => {
    const container = containerRef.current;
    const indicator = indicatorRef.current;
    const box = readActiveBox();
    if (!container || !indicator || !box) {
      mountedRef.current = false;
      if (indicator) {
        writeGenerationRef.current += 1;
        delete indicator.dataset.ready;
      }
      return;
    }

    const orderChanged = lastOrderSignatureRef.current !== orderSignature;
    lastOrderSignatureRef.current = orderSignature;
    const activeDrag = dragRef.current?.active ? dragRef.current : null;
    const wasReleaseFlip = releaseFlipRef.current;
    const allowWideFlip = orderChanged || Boolean(activeDrag) || wasReleaseFlip;
    releaseFlipRef.current = false;

    // Snap immediately on first paint (batched via microtask) so there is never
    // a synchronous setState second render or an initial slide-in from 0.
    if (!mountedRef.current || lastContainerLeftRef.current === null) {
      mountedRef.current = true;
      snapGeometry({ deferWrite: true });
      return () => {
        writeGenerationRef.current += 1;
      };
    }

    if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
      animatingRef.current = false;
      snapGeometry();
      return;
    }

    // Measure final resting layout without residual transforms.
    for (const segment of layoutSegments) {
      if (activeDrag && activeDrag.draggedValue === segment.value) continue;
      const button = buttonRefs.current[segment.value];
      if (button && button.style.transform) button.style.transform = "";
    }

    const cachedSlotLayouts = new Map<TValue, { offsetLeft: number; offsetWidth: number }>();
    for (const segment of layoutSegments) {
      const button = buttonRefs.current[segment.value];
      if (!button) continue;
      cachedSlotLayouts.set(segment.value, {
        offsetLeft: button.offsetLeft,
        offsetWidth: button.offsetWidth
      });
    }
    const cachedTargetBox = cachedSlotLayouts.get(value)
      ? {
          x: cachedSlotLayouts.get(value)!.offsetLeft,
          w: cachedSlotLayouts.get(value)!.offsetWidth
        }
      : box;

    const valueChanged = lastValueRef.current !== value;
    lastValueRef.current = value;
    const prevLocalLayouts = lastLocalLayoutsRef.current;
    let localLayoutChanged = cachedSlotLayouts.size !== prevLocalLayouts.size;
    if (!localLayoutChanged) {
      for (const [segValue, layout] of cachedSlotLayouts) {
        const prev = prevLocalLayouts.get(segValue);
        if (
          !prev ||
          prev.offsetLeft !== layout.offsetLeft ||
          prev.offsetWidth !== layout.offsetWidth
        ) {
          localLayoutChanged = true;
          break;
        }
      }
    }

    // Skip FLIP spring when nothing inside the bar changed (e.g. parent re-renders
    // during a Dialog scale-in animation that shifts viewport rects).
    const pillState = pillSpringRef.current;
    const hasInFlightSlotSpring = layoutSegments.some((segment) => {
      const spring = slotSpringsRef.current.get(segment.value);
      return (
        spring !== undefined &&
        (Math.abs(spring.tx) >= 0.15 ||
          Math.abs(spring.vtx) >= 1.2 ||
          Math.abs(spring.tw) >= 0.15 ||
          Math.abs(spring.vtw) >= 1.2)
      );
    });
    if (
      !valueChanged &&
      !orderChanged &&
      !activeDrag &&
      !wasReleaseFlip &&
      !localLayoutChanged &&
      !hasInFlightSlotSpring &&
      Math.abs(pillState.x - cachedTargetBox.x) < 0.15 &&
      Math.abs(pillState.w - cachedTargetBox.w) < 0.15
    ) {
      animatingRef.current = false;
      snapGeometry();
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const newContainerLeft = containerRect.left;
    // When only `value` changed (no slot geometry/order/drag change), any
    // viewport shift comes from an external ancestor (e.g. a popover finishing
    // its scale-in animation). Ignore external viewport shifts while preserving
    // any in-flight slot reorder springs so labels never snap mid-tween.
    const ignoreViewportShift =
      !orderChanged && !localLayoutChanged && !activeDrag && !wasReleaseFlip;
    const prevContainerLeft = lastContainerLeftRef.current;
    const rawContainerShift = ignoreViewportShift ? 0 : newContainerLeft - prevContainerLeft;
    const maxFlipDelta = allowWideFlip ? Math.max(container.clientWidth, flipClampPx) : flipClampPx;
    const containerShift =
      Math.abs(rawContainerShift) <= flipClampPx ? rawContainerShift : 0;

    // Preserve active pill viewport continuity when container alignment shifts.
    if (!activeDrag || activeDrag.draggedValue !== value) {
      pillState.x -= containerShift;
    }

    // Preserve both position and width continuity (including equal-width bar shuffles and drag reorders).
    for (const segment of layoutSegments) {
      if (activeDrag && activeDrag.draggedValue === segment.value) {
        slotSpringsRef.current.set(segment.value, { tx: 0, vtx: 0, tw: 0, vtw: 0 });
        continue;
      }
      const layout = cachedSlotLayouts.get(segment.value);
      if (!layout) continue;
      if (ignoreViewportShift) {
        if (!slotSpringsRef.current.has(segment.value)) {
          slotSpringsRef.current.set(segment.value, { tx: 0, vtx: 0, tw: 0, vtw: 0 });
        }
        continue;
      }
      const newLeft = newContainerLeft + layout.offsetLeft;
      const newWidth = layout.offsetWidth;
      const prev = lastSlotSnapshotsRef.current.get(segment.value);
      const rawDeltaX = prev !== undefined ? prev.left - newLeft : 0;
      const rawDeltaW = prev !== undefined ? prev.width - newWidth : 0;
      const deltaX = Math.abs(rawDeltaX) <= maxFlipDelta ? rawDeltaX : 0;
      const deltaW = Math.abs(rawDeltaW) <= maxFlipDelta ? rawDeltaW : 0;
      const existing = slotSpringsRef.current.get(segment.value);
      slotSpringsRef.current.set(segment.value, {
        tx: deltaX,
        vtx: existing?.vtx ?? 0,
        tw: deltaW,
        vtw: existing?.vtw ?? 0
      });
    }

    const paintFrame = () => {
      const liveDrag = dragRef.current?.active ? dragRef.current : null;
      if (!liveDrag || liveDrag.draggedValue !== value) {
        indicator.style.transform = `translate3d(${pillState.x.toFixed(2)}px, 0, 0)`;
        indicator.style.width = `${Math.max(0, pillState.w).toFixed(2)}px`;
      }

      for (const segment of layoutSegments) {
        if (liveDrag && liveDrag.draggedValue === segment.value) continue;
        const button = buttonRefs.current[segment.value];
        const backdrop = backdropRefs.current[segment.value];
        const layout = cachedSlotLayouts.get(segment.value);
        if (!button || !layout) continue;
        const item = slotSpringsRef.current.get(segment.value) ?? {
          tx: 0,
          vtx: 0,
          tw: 0,
          vtw: 0
        };
        // Keep button label centered inside its morphing backdrop with zero text scale distortion.
        const labelOffsetX = item.tx + item.tw / 2;
        button.style.transform =
          Math.abs(labelOffsetX) < 0.02
            ? ""
            : `translate3d(${labelOffsetX.toFixed(2)}px, 0, 0)`;

        if (backdrop) {
          backdrop.style.transform = `translate3d(${(layout.offsetLeft + item.tx).toFixed(2)}px, 0, 0)`;
          backdrop.style.width = `${Math.max(0, layout.offsetWidth + item.tw).toFixed(2)}px`;
        }
      }

      if (liveDrag) {
        paintDraggedSlot(liveDrag);
      }
    };

    const recordSnapshotFromCache = () => {
      lastContainerLeftRef.current = newContainerLeft;
      lastLocalLayoutsRef.current.clear();
      for (const [segValue, layout] of cachedSlotLayouts) {
        lastLocalLayoutsRef.current.set(segValue, layout);
      }
      const liveDrag = dragRef.current?.active ? dragRef.current : null;
      for (const segment of layoutSegments) {
        const layout = cachedSlotLayouts.get(segment.value);
        if (!layout) continue;
        if (liveDrag && liveDrag.draggedValue === segment.value) {
          lastSlotSnapshotsRef.current.set(segment.value, {
            left: newContainerLeft + layout.offsetLeft + liveDrag.offsetX,
            width: layout.offsetWidth
          });
          continue;
        }
        const item = slotSpringsRef.current.get(segment.value);
        const tx = item?.tx ?? 0;
        const tw = item?.tw ?? 0;
        lastSlotSnapshotsRef.current.set(segment.value, {
          left: newContainerLeft + layout.offsetLeft + tx,
          width: Math.max(0, layout.offsetWidth + tw)
        });
      }
    };

    // Paint initial FLIP frame synchronously before browser paint to avoid any 1-frame pop.
    writeGenerationRef.current += 1;
    indicator.dataset.ready = "true";
    paintFrame();
    recordSnapshotFromCache();

    const kPill = ACTIVE_PILL_SPRING.stiffness;
    const cPill = 2 * Math.sqrt(kPill) * ACTIVE_PILL_SPRING.dampingRatio;
    const kSlot = SLOT_MORPH_SPRING.stiffness;
    const cSlot = 2 * Math.sqrt(kSlot) * SLOT_MORPH_SPRING.dampingRatio;

    animatingRef.current = true;
    let rafId = 0;
    let lastTime = 0;
    let settledFrames = 0;

    const tick = (now: number) => {
      const target = cachedTargetBox;

      const dt = lastTime ? Math.min(0.032, (now - lastTime) / 1000) : 1 / 60;
      lastTime = now;

      const liveDrag = dragRef.current?.active ? dragRef.current : null;
      if (!liveDrag || liveDrag.draggedValue !== value) {
        pillState.vx += (kPill * (target.x - pillState.x) - cPill * pillState.vx) * dt;
        pillState.vw += (kPill * (target.w - pillState.w) - cPill * pillState.vw) * dt;
        pillState.x += pillState.vx * dt;
        pillState.w += pillState.vw * dt;
      }

      let slotsQuiet = true;
      for (const segment of layoutSegments) {
        if (liveDrag && liveDrag.draggedValue === segment.value) continue;
        const item = slotSpringsRef.current.get(segment.value);
        if (!item) continue;
        item.vtx += (-kSlot * item.tx - cSlot * item.vtx) * dt;
        item.tx += item.vtx * dt;
        item.vtw += (-kSlot * item.tw - cSlot * item.vtw) * dt;
        item.tw += item.vtw * dt;
        if (
          Math.abs(item.tx) >= 0.15 ||
          Math.abs(item.vtx) >= 1.2 ||
          Math.abs(item.tw) >= 0.15 ||
          Math.abs(item.vtw) >= 1.2
        ) {
          slotsQuiet = false;
        }
      }

      paintFrame();
      recordSnapshotFromCache();

      const pillQuiet =
        (liveDrag !== null && liveDrag.draggedValue === value) ||
        (Math.abs(target.x - pillState.x) < 0.15 &&
          Math.abs(target.w - pillState.w) < 0.15 &&
          Math.abs(pillState.vx) < 1.2 &&
          Math.abs(pillState.vw) < 1.2);

      settledFrames = pillQuiet && slotsQuiet ? settledFrames + 1 : 0;
      if (settledFrames < 4) {
        rafId = requestAnimationFrame(tick);
      } else {
        animatingRef.current = false;
        snapGeometry();
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      writeGenerationRef.current += 1;
      if (rafId) cancelAnimationFrame(rafId);
      animatingRef.current = false;
    };
  }, [layoutSegments, orderSignature, value, activeIndex, draggingValue, flipClampPx, readActiveBox, snapGeometry, paintDraggedSlot, captureSnapshots]);

  const tabStopValue =
    renderedSegments.find((segment) => segment.value === value && !segment.disabled)
      ?.value ?? renderedSegments.find((segment) => !segment.disabled)?.value;

  const commitChange = (nextValue: TValue) => {
    if (nextValue === value) return;
    captureSnapshots();
    playUiSound("tick");
    onValueChange(nextValue);
  };

  const restoreDocumentCursor = useCallback(() => {
    if (prevDocumentCursorRef.current !== null && typeof document !== "undefined") {
      document.documentElement.style.cursor = prevDocumentCursorRef.current;
      prevDocumentCursorRef.current = null;
    }
  }, []);

  const detachDragListeners = useCallback(() => {
    cleanupDragListenersRef.current?.();
    cleanupDragListenersRef.current = null;
  }, []);

  const scheduleClearSuppressClick = useCallback(() => {
    if (typeof window === "undefined") {
      suppressClickRef.current = false;
      return;
    }
    if (clearSuppressClickTimerRef.current !== null) {
      window.clearTimeout(clearSuppressClickTimerRef.current);
    }
    clearSuppressClickTimerRef.current = window.setTimeout(() => {
      clearSuppressClickTimerRef.current = null;
      suppressClickRef.current = false;
    }, 0);
  }, []);

  const finishSegmentDrag = useCallback(
    (options: { pointerId?: number; cancel?: boolean } = {}): void => {
      const drag = dragRef.current;
      if (!drag) return;
      if (options.pointerId !== undefined && drag.pointerId !== options.pointerId) {
        return;
      }

      const wasActive = drag.active;
      if (wasActive) {
        captureSnapshotsRef.current();
        releaseFlipRef.current = true;
      }

      dragRef.current = null;
      detachDragListeners();
      restoreDocumentCursor();

      const container = containerRef.current;
      if (container) {
        try {
          if (container.hasPointerCapture(drag.pointerId)) {
            container.releasePointerCapture(drag.pointerId);
          }
        } catch {
          // Ignore if pointer capture was already released.
        }
      }

      if (!wasActive) {
        return;
      }

      suppressClickRef.current = true;
      scheduleClearSuppressClick();

      const cancelled = Boolean(options.cancel);
      if (!cancelled && drag.changed) {
        onReorderRef.current?.([...drag.order]);
      }

      setDraggingValue(null);
      setPreviewOrder(null);
    },
    [detachDragListeners, restoreDocumentCursor, scheduleClearSuppressClick]
  );

  useEffect(() => {
    if (!canReorder && dragRef.current) {
      finishSegmentDrag({ cancel: true });
    }
  }, [canReorder, finishSegmentDrag]);

  useEffect(() => {
    return () => {
      detachDragListeners();
      restoreDocumentCursor();
      if (clearSuppressClickTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(clearSuppressClickTimerRef.current);
        clearSuppressClickTimerRef.current = null;
      }
    };
  }, [detachDragListeners, restoreDocumentCursor]);

  const handleSegmentPointerDown = (
    event: PointerEvent<HTMLButtonElement>,
    segment: SegmentBarItem<TValue>
  ): void => {
    if (clearSuppressClickTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(clearSuppressClickTimerRef.current);
      clearSuppressClickTimerRef.current = null;
    }
    suppressClickRef.current = false;
    detachDragListeners();
    dragRef.current = null;

    if (!canReorder || segment.disabled) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;

    const metrics: HorizontalTabMetric<TValue>[] = [];
    for (const item of renderedSegments) {
      const btn = buttonRefs.current[item.value];
      if (!btn) return;
      metrics.push({
        value: item.value,
        left: btn.offsetLeft,
        width: btn.offsetWidth
      });
    }

    const session = beginHorizontalTabDrag({
      draggedValue: segment.value,
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      metrics
    });
    if (!session) return;
    dragRef.current = session;

    if (typeof window === "undefined") return;

    const handleWindowPointerMove = (moveEvent: globalThis.PointerEvent) => {
      const current = dragRef.current;
      if (!current || current.pointerId !== moveEvent.pointerId) return;

      if (!isHorizontalDragPointerPressed(moveEvent)) {
        finishSegmentDrag({ pointerId: moveEvent.pointerId });
        return;
      }

      const step = stepHorizontalTabDrag(current, {
        clientX: moveEvent.clientX,
        clientY: moveEvent.clientY
      });

      if (!step.session.active) {
        dragRef.current = step.session;
        return;
      }

      if (step.activated) {
        suppressClickRef.current = true;
        try {
          containerRef.current?.setPointerCapture(moveEvent.pointerId);
        } catch {
          // Ignore if pointer capture is unavailable.
        }
        if (typeof document !== "undefined") {
          if (prevDocumentCursorRef.current === null) {
            prevDocumentCursorRef.current = document.documentElement.style.cursor;
          }
          document.documentElement.style.cursor = "grabbing";
        }
        setHoveredValue(null);
        setDraggingValue(step.session.draggedValue);
      }

      if (step.swapped) {
        // Snapshot resting/current slot visual positions before updating dragRef
        // so FLIP animates siblings cleanly from their pre-swap locations.
        captureSnapshotsRef.current();
        dragRef.current = step.session;
        playUiSound("tick");
        setPreviewOrder(step.session.order);
        return;
      }

      dragRef.current = step.session;
      paintDraggedSlotRef.current(step.session);
    };

    const handleWindowPointerUp = (upEvent: globalThis.PointerEvent) => {
      finishSegmentDrag({ pointerId: upEvent.pointerId });
    };

    const handleWindowPointerCancel = (cancelEvent: globalThis.PointerEvent) => {
      finishSegmentDrag({ pointerId: cancelEvent.pointerId, cancel: true });
    };

    const handleWindowBlur = () => {
      finishSegmentDrag({ cancel: true });
    };

    const handleWindowKeyDown = (keyEvent: globalThis.KeyboardEvent) => {
      if (keyEvent.key === "Escape" && dragRef.current?.active) {
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        keyEvent.stopImmediatePropagation?.();
        finishSegmentDrag({ cancel: true });
      }
    };

    window.addEventListener("pointermove", handleWindowPointerMove);
    window.addEventListener("pointerup", handleWindowPointerUp);
    window.addEventListener("pointercancel", handleWindowPointerCancel);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("keydown", handleWindowKeyDown, true);

    cleanupDragListenersRef.current = () => {
      window.removeEventListener("pointermove", handleWindowPointerMove);
      window.removeEventListener("pointerup", handleWindowPointerUp);
      window.removeEventListener("pointercancel", handleWindowPointerCancel);
      window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("keydown", handleWindowKeyDown, true);
    };
  };

  const handleSegmentKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    segmentIndex: number
  ): void => {
    if (event.defaultPrevented || isImeKeyboardEvent(event)) return;
    if (canReorder && onReorder && event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      const delta = event.key === "ArrowLeft" ? -1 : 1;
      const targetIndex = segmentIndex + delta;
      if (targetIndex >= 0 && targetIndex < renderedSegments.length) {
        event.preventDefault();
        captureSnapshots();
        const nextOrder = reorderHorizontalTabs(
          renderedSegments.map((item) => item.value),
          segmentIndex,
          targetIndex
        );
        playUiSound("tick");
        onReorder(nextOrder);
      }
      return;
    }

    const enabledSegments = renderedSegments
      .map((segment, index) => ({ index, segment }))
      .filter(({ segment }) => !segment.disabled);
    if (enabledSegments.length === 0) return;

    const enabledIndex = enabledSegments.findIndex(
      ({ index }) => index === segmentIndex
    );
    let targetIndex: number | null = null;

    if (event.key === "Home") {
      targetIndex = 0;
    } else if (event.key === "End") {
      targetIndex = enabledSegments.length - 1;
    } else if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      targetIndex = (enabledIndex + 1) % enabledSegments.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      targetIndex =
        (enabledIndex - 1 + enabledSegments.length) % enabledSegments.length;
    }

    if (targetIndex === null) return;
    event.preventDefault();
    const target = enabledSegments[targetIndex]?.segment;
    if (!target) return;
    buttonRefs.current[target.value]?.focus();
    commitChange(target.value);
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") {
      return;
    }
    const sync = (): void => {
      // Ignore layout observations triggered by our own split/merge gap animation.
      if (animatingRef.current) return;
      snapGeometry();
    };
    const observer = new ResizeObserver(sync);
    for (const key of Object.keys(buttonRefs.current) as TValue[]) {
      const node = buttonRefs.current[key];
      if (node) {
        observer.observe(node);
      }
    }
    return () => observer.disconnect();
  }, [layoutSegments, snapGeometry]);

  // The resting snapshot may have been measured while an ancestor was still
  // animating (a popover scaling open); re-read it before the user can switch
  // segments so the first switch does not slide from a stale position.
  const refreshResting = (): void => {
    if (!mountedRef.current || animatingRef.current || dragRef.current?.active) return;
    captureSnapshots();
  };

  const itemRole = role === "radiogroup" ? "radio" : "tab";

  return (
    <div
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className={cn(
        "relative inline-flex max-w-full shrink-0 items-center gap-0.5 rounded-[var(--radius-row)] bg-[var(--surface-segment-track)] p-[3px] shadow-[var(--surface-segment-track-shadow)]",
        "h-[var(--control-md)]",
        className
      )}
      data-reorderable={canReorder ? "true" : undefined}
      data-size={size}
      data-slot="segment-bar"
      data-testid={testId}
      data-width={width}
      ref={containerRef}
      role={role}
      onMouseDown={
        preventMouseDownDefault
          ? (event) => event.preventDefault()
          : undefined
      }
      onPointerEnter={refreshResting}
      onFocusCapture={refreshResting}
    >
      {renderedSegments.map((segment, index) => {
        const isActive = index === activeIndex;
        const isDragging = draggingValue === segment.value;
        // The hover tint sits below the opaque thumb, so it stays on while the hovered
        // segment becomes active: the arriving thumb covers it instead of the slot
        // dimming to the bare track first.
        const isHovered =
          !segment.disabled &&
          !draggingValue &&
          hoveredValue === segment.value;
        const backdropStyle: CSSProperties = {
          opacity: isDragging || isHovered ? 1 : 0
        };
        return (
          <span
            key={`backdrop-${segment.value}`}
            ref={(node) => {
              if (node) {
                backdropRefs.current[segment.value] = node;
              } else {
                delete backdropRefs.current[segment.value];
              }
            }}
            aria-hidden="true"
            data-active={isActive ? "true" : "false"}
            data-dragging={isDragging ? "true" : undefined}
            data-hovered={isHovered ? "true" : undefined}
            data-slot="segment-bar-backdrop"
            style={backdropStyle}
            className={cn(
              "pointer-events-none absolute top-[3px] bottom-[3px] left-0 rounded-[var(--radius-control)] transition-[background-color,border-color,opacity] duration-[160ms] ease-[var(--ease-out-quart)] motion-reduce:transition-none will-change-[transform,width]",
              isDragging
                ? "z-[3] border border-[var(--border-2)] bg-[var(--surface-segment-track)] shadow-[var(--shadow-panel)]"
                : "z-0 bg-[color-mix(in_srgb,var(--text-primary)_4.5%,transparent)]"
            )}
          />
        );
      })}
      <span
        ref={indicatorRef}
        aria-hidden="true"
        data-dragging={draggingValue === value ? "true" : undefined}
        className={cn(
          "pointer-events-none absolute top-[3px] bottom-[3px] left-0 rounded-[var(--radius-control)] bg-[var(--surface-segment-active)] opacity-0 shadow-[var(--surface-segment-active-shadow)] data-[ready=true]:opacity-100 will-change-[transform,width]",
          draggingValue === value ? "z-[3] shadow-[var(--shadow-panel)]" : "z-[1]"
        )}
        data-slot="segment-bar-indicator"
      />
      {renderedSegments.map((segment, segmentIndex) => {
        const isActive = value === segment.value;
        const isDragging = draggingValue === segment.value;
        const isSegmentReorderable = canReorder && !segment.disabled;
        const resolvedTooltip =
          segment.tooltip ?? (segment.disabled ? segment.disabledReason : undefined);
        const button = (
          <button
            id={segment.id}
            aria-checked={role === "radiogroup" ? isActive : undefined}
            aria-controls={role === "tablist" ? segment.ariaControls : undefined}
            aria-description={
              segment.disabledReason ??
              (isSegmentReorderable ? reorderHintLabel : undefined)
            }
            aria-label={segment.ariaLabel}
            aria-selected={role === "tablist" ? isActive : undefined}
            className={cn(
              "group/seg relative inline-flex h-full items-center justify-center rounded-[var(--radius-control)] whitespace-nowrap select-none transition-colors duration-[var(--duration-tactile)] ease-[var(--ease-mechanical)] focus-visible:outline-none focus-visible:inset-ring focus-visible:inset-ring-[var(--border-focus)] focus-visible:shadow-[var(--focus-halo)] motion-reduce:transition-none",
              isDragging
                ? "z-[4] cursor-grabbing touch-none"
                : isSegmentReorderable
                  ? "z-[2] cursor-grab touch-pan-y"
                  : "z-[2] cursor-pointer",
              width === "equal" ? "min-w-0 flex-1" : undefined,
              size === "compact" ? "px-2.5" : "px-3.5",
              isActive
                ? "type-small-strong text-[var(--text-primary-strong,var(--text-primary))]"
                : "type-small font-normal text-[var(--surface-segment-inactive-fg,var(--text-secondary))] hover:text-[var(--text-primary)]",
              "disabled:cursor-not-allowed disabled:text-[var(--text-disabled)]",
              segment.className
            )}
            data-active={isActive ? "true" : "false"}
            data-dragging={isDragging ? "true" : undefined}
            data-reorderable={isSegmentReorderable ? "true" : undefined}
            data-slot="segment-bar-segment"
            data-testid={segment.testId}
            data-value={segment.value}
            disabled={segment.disabled}
            key={segment.value}
            ref={(node) => {
              if (node) {
                buttonRefs.current[segment.value] = node;
              } else {
                delete buttonRefs.current[segment.value];
              }
            }}
            role={itemRole}
            tabIndex={segment.value === tabStopValue ? 0 : -1}
            type="button"
            onClick={(event) => {
              if (suppressClickRef.current) {
                event.preventDefault();
                event.stopPropagation();
                return;
              }
              commitChange(segment.value);
            }}
            onKeyDown={(event) => handleSegmentKeyDown(event, segmentIndex)}
            onMouseDown={
              preventMouseDownDefault
                ? (event) => event.preventDefault()
                : undefined
            }
            onPointerDown={(event) => {
              if (!segment.disabled) {
                segment.onPointerDown?.();
              }
              handleSegmentPointerDown(event, segment);
            }}
            onFocus={() => {
              if (!segment.disabled) {
                segment.onFocus?.();
              }
            }}
            onPointerEnter={(event) => {
              if (!segment.disabled) {
                segment.onPointerEnter?.();
              }
              if (event.pointerType === "mouse" && !draggingValue) {
                setHoveredValue(segment.value);
              }
            }}
            onPointerLeave={() => {
              setHoveredValue((current) =>
                current === segment.value ? null : current
              );
            }}
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              {segment.icon ? (
                <span
                  aria-hidden="true"
                  data-slot="segment-bar-icon"
                  className={cn(
                    "inline-flex shrink-0 items-center justify-center transition-colors",
                    segment.disabled
                      ? "text-[var(--text-disabled)]"
                      : isActive
                        ? "text-[var(--text-primary-strong,var(--text-primary))]"
                        : "text-[var(--text-tertiary)] group-hover/seg:text-[var(--text-secondary)]"
                  )}
                >
                  {isActive && segment.activeIcon ? segment.activeIcon : segment.icon}
                </span>
              ) : null}
              <span className="min-w-0 truncate">{segment.label}</span>
            </span>
            <SegmentBarCount
              count={segment.count}
              isActive={isActive}
              disabled={segment.disabled}
            />
          </button>
        );
        return resolvedTooltip ? (
          <Tooltip key={segment.value}>
            <TooltipTrigger asChild>
              {segment.disabled ? (
                <span
                  className={cn(
                    "inline-flex h-full",
                    width === "equal" ? "min-w-0 flex-1" : "shrink-0"
                  )}
                >
                  {button}
                </span>
              ) : (
                button
              )}
            </TooltipTrigger>
            <TooltipContent side={tooltipSide}>{resolvedTooltip}</TooltipContent>
          </Tooltip>
        ) : (
          button
        );
      })}
    </div>
  );
}

export { SegmentBar };
