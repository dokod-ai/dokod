import type { FileViewerHandle } from "@file-viewer/react";

type ImageViewerGestureHandle = Pick<
  FileViewerHandle,
  "applyViewState" | "getViewState" | "getZoomState"
>;

interface Point {
  readonly x: number;
  readonly y: number;
}

interface DragSession {
  readonly pointerId: number;
  readonly pointerType: string;
  readonly startLeft: number;
  readonly startTop: number;
  readonly startX: number;
  readonly startY: number;
}

interface PinchSession {
  readonly distance: number;
  readonly midpoint: Point;
  readonly scale: number;
  readonly scrollLeft: number;
  readonly scrollTop: number;
}

const TRACKPAD_ZOOM_SENSITIVITY = 0.002;

function clampScale(value: number, minScale: number, maxScale: number): number {
  return Math.min(maxScale, Math.max(minScale, value));
}

function pointerPoint(event: PointerEvent): Point {
  return { x: event.clientX, y: event.clientY };
}

function pointDistance(left: Point, right: Point): number {
  return Math.hypot(right.x - left.x, right.y - left.y);
}

function pointMidpoint(left: Point, right: Point): Point {
  return {
    x: (left.x + right.x) / 2,
    y: (left.y + right.y) / 2
  };
}

function localPoint(surface: HTMLElement, point: Point): Point {
  const rect = surface.getBoundingClientRect();
  return { x: point.x - rect.left, y: point.y - rect.top };
}

function normalizedWheelDelta(event: WheelEvent, surface: HTMLElement): number {
  // Avoid reading the browser-only WheelEvent constructor so this controller
  // also works in embedded/test runtimes that dispatch wheel-compatible events.
  if (event.deltaMode === 1) return event.deltaY * 16;
  if (event.deltaMode === 2) {
    return event.deltaY * Math.max(1, surface.clientHeight);
  }
  return event.deltaY;
}

function applyFocalZoom(
  surface: HTMLElement,
  handle: ImageViewerGestureHandle,
  input: {
    readonly focalPoint: Point;
    readonly originPoint?: Point;
    readonly fromScale: number;
    readonly nextScale: number;
    readonly scrollLeft: number;
    readonly scrollTop: number;
  }
): void {
  if (
    !Number.isFinite(input.fromScale) ||
    input.fromScale <= 0 ||
    !Number.isFinite(input.nextScale)
  ) {
    return;
  }
  const focalPoint = localPoint(surface, input.focalPoint);
  const originPoint = localPoint(
    surface,
    input.originPoint ?? input.focalPoint
  );
  const scaleRatio = input.nextScale / input.fromScale;
  const viewState = handle.getViewState() ?? { renderer: "image" };
  const nextLeft =
    (input.scrollLeft + originPoint.x) * scaleRatio - focalPoint.x;
  const nextTop = (input.scrollTop + originPoint.y) * scaleRatio - focalPoint.y;
  void handle
    .applyViewState(
      {
        ...viewState,
        scale: input.nextScale,
        scroll: {
          ...viewState.scroll,
          left: Math.max(0, nextLeft),
          top: Math.max(0, nextTop)
        }
      },
      { action: "gesture-zoom", source: "user" }
    )
    .catch(() => undefined);
}

function tryCapturePointer(surface: HTMLElement, pointerId: number): void {
  try {
    surface.setPointerCapture(pointerId);
  } catch {
    // A browser may decline capture for a pointer that has already ended.
  }
}

function tryReleasePointer(surface: HTMLElement, pointerId: number): void {
  try {
    if (surface.hasPointerCapture(pointerId)) {
      surface.releasePointerCapture(pointerId);
    }
  } catch {
    // A detached surface can lose capture before cleanup runs.
  }
}

export function installWorkspaceImageViewerGestures(
  surface: HTMLElement,
  handle: ImageViewerGestureHandle
): () => void {
  const originalCursor = surface.style.cursor;
  const originalTouchAction = surface.style.touchAction;
  const touchPointers = new Map<number, Point>();
  let drag: DragSession | null = null;
  let pinch: PinchSession | null = null;
  let disposed = false;

  surface.style.cursor = "grab";
  // Touch panning is implemented below so the same surface can distinguish a
  // one-finger pan from a two-finger pinch. Trackpad scrolling remains a wheel
  // path and is not affected by touch-action.
  surface.style.touchAction = "none";

  const beginDrag = (
    pointerId: number,
    pointerType: string,
    point: Point
  ): void => {
    drag = {
      pointerId,
      pointerType,
      startLeft: surface.scrollLeft,
      startTop: surface.scrollTop,
      startX: point.x,
      startY: point.y
    };
    if (pointerType === "mouse") surface.style.cursor = "grabbing";
  };

  const beginPinch = (): void => {
    const [first, second] = [...touchPointers.values()];
    if (!first || !second) {
      pinch = null;
      return;
    }
    const zoom = handle.getZoomState();
    if (!zoom || !Number.isFinite(zoom.scale) || zoom.scale <= 0) {
      pinch = null;
      return;
    }
    pinch = {
      distance: Math.max(1, pointDistance(first, second)),
      midpoint: pointMidpoint(first, second),
      scale: zoom.scale,
      scrollLeft: surface.scrollLeft,
      scrollTop: surface.scrollTop
    };
    drag = null;
  };

  const finishPointer = (pointerId: number, pointerType: string): void => {
    tryReleasePointer(surface, pointerId);
    if (pointerType === "touch") {
      touchPointers.delete(pointerId);
      pinch = null;
      const remaining = [...touchPointers.entries()][0];
      if (remaining) {
        beginDrag(remaining[0], "touch", remaining[1]);
      } else {
        drag = null;
      }
      return;
    }
    if (drag?.pointerId === pointerId) drag = null;
    surface.style.cursor = "grab";
  };

  const onWheel = (event: WheelEvent): void => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    const zoom = handle.getZoomState();
    if (!zoom || !Number.isFinite(zoom.scale) || zoom.scale <= 0) return;
    const minScale = zoom.minScale ?? 0.1;
    const maxScale = zoom.maxScale ?? 5;
    const factor = Math.exp(
      -normalizedWheelDelta(event, surface) * TRACKPAD_ZOOM_SENSITIVITY
    );
    const nextScale = clampScale(zoom.scale * factor, minScale, maxScale);
    if (Math.abs(nextScale - zoom.scale) < 0.0005) return;
    applyFocalZoom(surface, handle, {
      focalPoint: { x: event.clientX, y: event.clientY },
      fromScale: zoom.scale,
      nextScale,
      scrollLeft: surface.scrollLeft,
      scrollTop: surface.scrollTop
    });
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType !== "touch" && event.button !== 0) return;
    event.preventDefault();
    tryCapturePointer(surface, event.pointerId);
    const point = pointerPoint(event);
    if (event.pointerType === "touch") {
      touchPointers.set(event.pointerId, point);
      if (touchPointers.size >= 2) {
        beginPinch();
      } else {
        beginDrag(event.pointerId, event.pointerType, point);
      }
      return;
    }
    beginDrag(event.pointerId, event.pointerType, point);
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (event.pointerType === "touch" && touchPointers.has(event.pointerId)) {
      touchPointers.set(event.pointerId, pointerPoint(event));
      if (pinch && touchPointers.size >= 2) {
        const [first, second] = [...touchPointers.values()];
        if (!first || !second) return;
        event.preventDefault();
        const zoom = handle.getZoomState();
        if (!zoom) return;
        const nextScale = clampScale(
          pinch.scale * (pointDistance(first, second) / pinch.distance),
          zoom.minScale ?? 0.1,
          zoom.maxScale ?? 5
        );
        applyFocalZoom(surface, handle, {
          focalPoint: pointMidpoint(first, second),
          originPoint: pinch.midpoint,
          fromScale: pinch.scale,
          nextScale,
          scrollLeft: pinch.scrollLeft,
          scrollTop: pinch.scrollTop
        });
        return;
      }
    }
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.pointerType === "mouse" && event.buttons === 0) {
      finishPointer(event.pointerId, event.pointerType);
      return;
    }
    event.preventDefault();
    surface.scrollLeft = drag.startLeft - (event.clientX - drag.startX);
    surface.scrollTop = drag.startTop - (event.clientY - drag.startY);
  };

  const onPointerEnd = (event: PointerEvent): void => {
    finishPointer(event.pointerId, event.pointerType);
  };

  surface.addEventListener("wheel", onWheel, { passive: false });
  surface.addEventListener("pointerdown", onPointerDown);
  surface.addEventListener("pointermove", onPointerMove);
  surface.addEventListener("pointerup", onPointerEnd);
  surface.addEventListener("pointercancel", onPointerEnd);

  return () => {
    if (disposed) return;
    disposed = true;
    surface.removeEventListener("wheel", onWheel);
    surface.removeEventListener("pointerdown", onPointerDown);
    surface.removeEventListener("pointermove", onPointerMove);
    surface.removeEventListener("pointerup", onPointerEnd);
    surface.removeEventListener("pointercancel", onPointerEnd);
    for (const pointerId of touchPointers.keys()) {
      tryReleasePointer(surface, pointerId);
    }
    if (drag) tryReleasePointer(surface, drag.pointerId);
    touchPointers.clear();
    drag = null;
    pinch = null;
    surface.style.cursor = originalCursor;
    surface.style.touchAction = originalTouchAction;
  };
}
