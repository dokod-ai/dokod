export const HORIZONTAL_TAB_DRAG_THRESHOLD_PX = 5;
export const HORIZONTAL_TAB_SWAP_THRESHOLD_RATIO = 0.55;

export interface HorizontalTabMetric<TValue extends string> {
  readonly value: TValue;
  readonly left: number;
  readonly width: number;
}

export interface HorizontalTabDragSession<TValue extends string> {
  readonly draggedValue: TValue;
  readonly pointerId: number;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly anchorClientX: number;
  readonly initialOrder: readonly TValue[];
  readonly order: readonly TValue[];
  readonly widths: Readonly<Record<string, number>>;
  readonly gapPx: number;
  readonly originLeft: number;
  readonly minLeft: number;
  readonly maxRight: number;
  readonly slotIndex: number;
  readonly active: boolean;
  readonly cancelledByVertical: boolean;
  readonly offsetX: number;
  readonly changed: boolean;
}

export interface HorizontalTabDragStep<TValue extends string> {
  readonly session: HorizontalTabDragSession<TValue>;
  readonly activated: boolean;
  readonly swapped: boolean;
  readonly displacedValues: readonly TValue[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function reorderHorizontalTabs<TValue extends string>(
  order: readonly TValue[],
  fromIndex: number,
  toIndex: number
): TValue[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= order.length ||
    toIndex >= order.length ||
    fromIndex === toIndex
  ) {
    return [...order];
  }
  const next = [...order];
  const [moved] = next.splice(fromIndex, 1);
  if (moved !== undefined) {
    next.splice(toIndex, 0, moved);
  }
  return next;
}

export function computeHorizontalTabSlotLeft<TValue extends string>(
  order: readonly TValue[],
  widths: Readonly<Record<string, number>>,
  gapPx: number,
  originLeft: number,
  slotIndex: number
): number {
  let cursor = originLeft;
  const boundedIndex = Math.max(0, Math.min(slotIndex, order.length - 1));
  for (let i = 0; i < boundedIndex; i += 1) {
    const key = order[i];
    cursor += (key !== undefined ? (widths[key] ?? 0) : 0) + gapPx;
  }
  return cursor;
}

function measureAverageGap<TValue extends string>(
  metrics: readonly HorizontalTabMetric<TValue>[]
): number {
  if (metrics.length < 2) return 0;
  let totalGap = 0;
  let count = 0;
  for (let i = 0; i < metrics.length - 1; i += 1) {
    const current = metrics[i]!;
    const next = metrics[i + 1]!;
    totalGap += Math.max(0, next.left - (current.left + current.width));
    count += 1;
  }
  return count > 0 ? totalGap / count : 0;
}

export function beginHorizontalTabDrag<TValue extends string>(params: {
  readonly draggedValue: TValue;
  readonly pointerId: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly metrics: readonly HorizontalTabMetric<TValue>[];
}): HorizontalTabDragSession<TValue> | null {
  if (params.metrics.length < 2) return null;
  const slotIndex = params.metrics.findIndex(
    (metric) => metric.value === params.draggedValue
  );
  if (slotIndex < 0) return null;

  const order = params.metrics.map((metric) => metric.value);
  const widths: Record<string, number> = {};
  for (const metric of params.metrics) {
    widths[metric.value] = Math.max(0, metric.width);
  }

  const first = params.metrics[0]!;
  const last = params.metrics[params.metrics.length - 1]!;
  const originLeft = first.left;
  const maxRight = Math.max(originLeft, last.left + Math.max(0, last.width));

  return {
    draggedValue: params.draggedValue,
    pointerId: params.pointerId,
    startClientX: params.clientX,
    startClientY: params.clientY,
    anchorClientX: params.clientX,
    initialOrder: order,
    order,
    widths,
    gapPx: measureAverageGap(params.metrics),
    originLeft,
    minLeft: originLeft,
    maxRight,
    slotIndex,
    active: false,
    cancelledByVertical: false,
    offsetX: 0,
    changed: false
  };
}

export function stepHorizontalTabDrag<TValue extends string>(
  session: HorizontalTabDragSession<TValue>,
  pointer: { readonly clientX: number; readonly clientY: number }
): HorizontalTabDragStep<TValue> {
  if (session.cancelledByVertical) {
    return { session, activated: false, swapped: false, displacedValues: [] };
  }

  let activated = false;
  if (!session.active) {
    const rawDx = pointer.clientX - session.startClientX;
    const rawDy = pointer.clientY - session.startClientY;
    if (
      Math.abs(rawDy) >= HORIZONTAL_TAB_DRAG_THRESHOLD_PX &&
      Math.abs(rawDy) > Math.abs(rawDx)
    ) {
      return {
        session: { ...session, cancelledByVertical: true },
        activated: false,
        swapped: false,
        displacedValues: []
      };
    }
    if (Math.abs(rawDx) < HORIZONTAL_TAB_DRAG_THRESHOLD_PX) {
      return { session, activated: false, swapped: false, displacedValues: [] };
    }
    activated = true;
  }

  const draggedWidth = session.widths[session.draggedValue] ?? 0;
  let order = [...session.order];
  let slotIndex = session.slotIndex;
  let anchorClientX = session.anchorClientX;
  const displacedValues: TValue[] = [];
  let swapped = false;

  const computeOffset = (
    nextOrder: readonly TValue[],
    nextSlot: number,
    nextAnchor: number
  ): number => {
    const currentLeft = computeHorizontalTabSlotLeft(
      nextOrder,
      session.widths,
      session.gapPx,
      session.originLeft,
      nextSlot
    );
    const minOffset = session.minLeft - currentLeft;
    const maxOffset = Math.max(
      minOffset,
      session.maxRight - draggedWidth - currentLeft
    );
    return clamp(pointer.clientX - nextAnchor, minOffset, maxOffset);
  };

  let offsetX = computeOffset(order, slotIndex, anchorClientX);

  for (let guard = 0; guard < order.length; guard += 1) {
    if (slotIndex < order.length - 1) {
      const rightNeighbor = order[slotIndex + 1]!;
      const stepDist = (session.widths[rightNeighbor] ?? 0) + session.gapPx;
      if (
        stepDist > 0 &&
        offsetX >= stepDist * HORIZONTAL_TAB_SWAP_THRESHOLD_RATIO
      ) {
        order = reorderHorizontalTabs(order, slotIndex, slotIndex + 1);
        slotIndex += 1;
        anchorClientX += stepDist;
        displacedValues.push(rightNeighbor);
        swapped = true;
        offsetX = computeOffset(order, slotIndex, anchorClientX);
        continue;
      }
    }

    if (slotIndex > 0) {
      const leftNeighbor = order[slotIndex - 1]!;
      const stepDist = (session.widths[leftNeighbor] ?? 0) + session.gapPx;
      if (
        stepDist > 0 &&
        offsetX <= -stepDist * HORIZONTAL_TAB_SWAP_THRESHOLD_RATIO
      ) {
        order = reorderHorizontalTabs(order, slotIndex, slotIndex - 1);
        slotIndex -= 1;
        anchorClientX -= stepDist;
        displacedValues.push(leftNeighbor);
        swapped = true;
        offsetX = computeOffset(order, slotIndex, anchorClientX);
        continue;
      }
    }

    break;
  }

  const changed =
    order.length === session.initialOrder.length &&
    order.some((value, index) => value !== session.initialOrder[index]);

  return {
    session: {
      ...session,
      active: true,
      order,
      slotIndex,
      anchorClientX,
      offsetX,
      changed
    },
    activated,
    swapped,
    displacedValues
  };
}

export function isHorizontalDragPointerPressed(pointer: {
  readonly pointerType?: string;
  readonly buttons?: number;
}): boolean {
  if (pointer.pointerType === "mouse" && typeof pointer.buttons === "number") {
    return (pointer.buttons & 1) === 1;
  }
  return true;
}
