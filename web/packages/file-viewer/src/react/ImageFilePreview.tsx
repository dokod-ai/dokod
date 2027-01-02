import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type SyntheticEvent
} from "react";
import {
  WorkspaceFileViewerZoomSlider,
  type WorkspaceFileViewerZoomLabels
} from "./WorkspaceFileViewerZoomSlider.tsx";

/** `slider` opens at actual size with a continuous zoom slider for full-window previews. */
export type ImageFilePreviewZoomControl = "none" | "slider";

export interface ImageFilePreviewHandle {
  zoomIn(): void;
  zoomOut(): void;
  reset(): void;
  toggleActualSize(): void;
  setScale(scale: number): void;
}

export interface ImageFilePreviewMetrics {
  readonly scale: number | null;
  readonly minScale: number | null;
  readonly maxScale: number;
  readonly fitScale: number | null;
  readonly scalePercent: number | null;
  readonly isAtFitScale: boolean;
  readonly naturalWidth: number | null;
  readonly naturalHeight: number | null;
  /** True only after the displayed image URL has genuinely decoded via onLoad or external decoded cache. */
  readonly decoded: boolean;
}

interface ImageModel {
  objectUrl: string;
  title: string;
  width?: number;
  height?: number;
}

export interface ImageFilePreviewProps {
  model: ImageModel;
  /** Optional logical identity for the current image; changing objectUrl with the same viewKey preserves zoom/pan on resolution upgrades. */
  viewKey?: string;
  /** Position in a gallery. When it changes together with viewKey, the images slide past in that direction. */
  slideIndex?: number;
  /** Optional external decoded-image lookup (e.g. shared preload cache) for zero-flash first paint. */
  isImageDecoded?: (url: string) => boolean;
  onError?: () => void;
  onLoad?: (size?: { width: number; height: number }) => void;
  onMetricsChange?: (metrics: ImageFilePreviewMetrics) => void;
  referrerPolicy?: "no-referrer";
  remote?: boolean;
  zoomControl?: ImageFilePreviewZoomControl;
  /** Opens filled along the short side from the top left; plain wheel scrolls and ctrl+wheel zooms. */
  longImage?: boolean;
  zoomLabels?: WorkspaceFileViewerZoomLabels;
}

const MAX_LOCAL_DECODED_URLS = 256;
const localDecodedImageUrls = new Set<string>();

function rememberLocalDecodedImage(url: string): void {
  const trimmed = url.trim();
  if (!trimmed) return;
  localDecodedImageUrls.delete(trimmed);
  localDecodedImageUrls.add(trimmed);
  while (localDecodedImageUrls.size > MAX_LOCAL_DECODED_URLS) {
    const oldest = localDecodedImageUrls.values().next().value;
    if (oldest === undefined) break;
    localDecodedImageUrls.delete(oldest);
  }
}

export function isImagePreviewDecoded(
  url: string | null | undefined,
  externalCheck?: (url: string) => boolean,
): boolean {
  const trimmed = url?.trim();
  if (!trimmed) return false;
  return Boolean(externalCheck?.(trimmed) || localDecodedImageUrls.has(trimmed));
}

interface Size {
  width: number;
  height: number;
}

interface Offset {
  x: number;
  y: number;
}

const FIT_MARGIN_PX = 24;
const MAX_SCALE = 8;
const WHEEL_ZOOM_SENSITIVITY = 0.0015;
const ACTUAL_SIZE_SCALE = 1;
const DOUBLE_CLICK_FALLBACK_SCALE = 2;
const SCALE_EPSILON = 0.005;
const MIN_SLIDER_SCALE = 0.1;
const DISCRETE_TRANSITION_MS = 150;
// Same values as --duration-split and --ease-drawer in theme.css.
const SLIDE_MS = 240;
const SLIDE_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
const SLIDE_GAP_PX = 32;
// Enough that holding an arrow key never leaves a gap, even across a dropped frame.
const MAX_LEAVING_IMAGES = 8;

interface DisplayedImage {
  readonly model: ImageModel;
  readonly viewKey: string;
  readonly slideIndex?: number;
}

/** An image sliding out, frozen as it last looked; offset counts slides from the current image. */
interface LeavingImage {
  readonly key: string;
  readonly url: string;
  readonly style: CSSProperties;
  readonly offset: number;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function computeFitScale(natural: Size, container: Size): number {
  const margin = container.width <= 640 ? 12 : FIT_MARGIN_PX;
  const usableWidth = Math.max(container.width - margin * 2, 1);
  const usableHeight = Math.max(container.height - margin * 2, 1);
  return Math.min(
    usableWidth / natural.width,
    usableHeight / natural.height,
    1
  );
}

/** Lowest scale reachable by wheel, pinch or slider. */
function computeMinScale(fitScale: number): number {
  return Math.min(fitScale, MIN_SLIDER_SCALE);
}

function clampOffset(
  offset: Offset,
  scale: number,
  natural: Size,
  container: Size
): Offset {
  const maxX = Math.max(0, (natural.width * scale - container.width) / 2);
  const maxY = Math.max(0, (natural.height * scale - container.height) / 2);
  return { x: clamp(offset.x, -maxX, maxX), y: clamp(offset.y, -maxY, maxY) };
}

/** Scale and offset an image opens at and returns to on reset. */
function computeRestView(
  natural: Size,
  container: Size,
  longImage: boolean
): { scale: number; offset: Offset } {
  if (!longImage) {
    return { scale: computeFitScale(natural, container), offset: { x: 0, y: 0 } };
  }
  const scale =
    natural.height > natural.width
      ? Math.min(Math.max(container.width - FIT_MARGIN_PX * 2, 1) / natural.width, 1)
      : Math.min(Math.max(container.height - FIT_MARGIN_PX * 2, 1) / natural.height, 1);
  return {
    scale,
    offset: clampOffset({ x: Infinity, y: Infinity }, scale, natural, container)
  };
}

interface ImageViewport {
  viewportRef: RefObject<HTMLDivElement | null>;
  imageStyle: CSSProperties;
  canPan: boolean;
  scale: number | null;
  minScale: number | null;
  fitScale: number | null;
  scalePercent: number | null;
  scaleIdentityKey: string;
  isAtFitScale: boolean;
  naturalSize: Size | null;
  syncNaturalSize: (width: number, height: number) => void;
  onImageLoad: (event: SyntheticEvent<HTMLImageElement>) => void;
  onDoubleClick: (event: ReactMouseEvent<HTMLDivElement>) => void;
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => void;
  reset: () => void;
  setScaleAroundCenter: (scale: number) => void;
  stepScale: (factor: number) => void;
  toggleZoom: (focal?: { clientX: number; clientY: number }) => void;
}

function useImageViewport(
  model: ImageModel,
  viewKey: string,
  zoomControl: ImageFilePreviewZoomControl,
  decoded: boolean,
  skipOpacityFade: boolean,
  longImage: boolean,
): ImageViewport {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [naturalSize, setNaturalSize] = useState<Size | null>(
    model.width && model.height
      ? { width: model.width, height: model.height }
      : null
  );
  const [containerSize, setContainerSize] = useState<Size | null>(null);
  const logicalIdentity = viewKey || model.objectUrl;
  const [scaleIdentityKey, setScaleIdentityKey] = useState<string>(logicalIdentity);
  const [scale, setScale] = useState<number | null>(null);
  const [offset, setOffset] = useState<Offset>({ x: 0, y: 0 });
  const [animateTransform, setAnimateTransform] = useState(false);
  const animateTimerRef = useRef<number | null>(null);
  // Until the user zooms, the scale follows the fit size of the current container,
  // so a first measurement taken while the host panel is still opening is corrected.
  const userZoomedRef = useRef(false);
  const modelKey = `${viewKey}\u0000${model.objectUrl}\u0000${model.width ?? ""}\u0000${model.height ?? ""}`;
  const prevModelRef = useRef<{
    modelKey: string;
    viewKey: string;
    naturalWidth: number | null;
  }>({
    modelKey,
    viewKey,
    naturalWidth: model.width && model.height ? model.width : null,
  });

  const stopTransformAnimation = useCallback(() => {
    if (animateTimerRef.current !== null) {
      window.clearTimeout(animateTimerRef.current);
      animateTimerRef.current = null;
    }
    setAnimateTransform(false);
  }, []);

  const triggerTransformAnimation = useCallback(() => {
    if (prefersReducedMotion()) {
      stopTransformAnimation();
      return;
    }
    if (animateTimerRef.current !== null) {
      window.clearTimeout(animateTimerRef.current);
    }
    setAnimateTransform(true);
    animateTimerRef.current = window.setTimeout(() => {
      animateTimerRef.current = null;
      setAnimateTransform(false);
    }, DISCRETE_TRANSITION_MS + 30);
  }, [stopTransformAnimation]);

  useEffect(
    () => () => {
      if (animateTimerRef.current !== null) {
        window.clearTimeout(animateTimerRef.current);
      }
    },
    []
  );

  const fitScale =
    naturalSize && containerSize
      ? computeFitScale(naturalSize, containerSize)
      : null;
  const effectiveScale = scale ?? fitScale;
  const canPan = Boolean(
    effectiveScale !== null &&
    naturalSize &&
    containerSize &&
    (naturalSize.width * effectiveScale > containerSize.width ||
      naturalSize.height * effectiveScale > containerSize.height)
  );

  const stateRef = useRef({
    scale: effectiveScale,
    offset,
    naturalSize,
    containerSize,
    zoomControl,
    longImage
  });
  stateRef.current = {
    scale: effectiveScale,
    offset,
    naturalSize,
    containerSize,
    zoomControl,
    longImage
  };

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  useLayoutEffect(() => {
    const prev = prevModelRef.current;
    if (prev.modelKey === modelKey) return;
    const sameLogicalImage = Boolean(viewKey) && prev.viewKey === viewKey;
    const prevNaturalWidth = stateRef.current.naturalSize?.width ?? prev.naturalWidth;
    const nextNatural =
      model.width && model.height
        ? { width: model.width, height: model.height }
        : null;
    prevModelRef.current = {
      modelKey,
      viewKey,
      naturalWidth: nextNatural?.width ?? null,
    };
    stopTransformAnimation();

    if (
      sameLogicalImage &&
      nextNatural &&
      prevNaturalWidth &&
      prevNaturalWidth > 0 &&
      stateRef.current.scale !== null &&
      stateRef.current.containerSize
    ) {
      const container = stateRef.current.containerSize;
      const nextFit = computeFitScale(nextNatural, container);
      setNaturalSize(nextNatural);
      setScaleIdentityKey(logicalIdentity);
      if (!userZoomedRef.current) {
        const rest = computeRestView(nextNatural, container, longImage);
        setScale(rest.scale);
        setOffset(rest.offset);
      } else {
        const preservedScale = clamp(
          stateRef.current.scale * (prevNaturalWidth / nextNatural.width),
          computeMinScale(nextFit),
          MAX_SCALE,
        );
        setScale(preservedScale);
        setOffset(clampOffset(stateRef.current.offset, preservedScale, nextNatural, container));
      }
      return;
    }

    setNaturalSize(nextNatural);
    setScaleIdentityKey(logicalIdentity);
    const rest =
      nextNatural && stateRef.current.containerSize
        ? computeRestView(nextNatural, stateRef.current.containerSize, longImage)
        : null;
    setScale(rest?.scale ?? null);
    setOffset(rest?.offset ?? { x: 0, y: 0 });
    userZoomedRef.current = false;
  }, [logicalIdentity, modelKey, viewKey, model.width, model.height, longImage, stopTransformAnimation]);

  useLayoutEffect(() => {
    const element = viewportRef.current;
    if (!element) {
      return;
    }

    const measure = () => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (width <= 0 || height <= 0) return;
      setContainerSize((prev) =>
        prev && prev.width === width && prev.height === height
          ? prev
          : { width, height }
      );
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (scale !== null || fitScale === null || !naturalSize || !containerSize)
      return;
    // Every preview except a long image opens with the whole image in view.
    const rest = computeRestView(naturalSize, containerSize, longImage);
    setScale(rest.scale);
    setOffset(rest.offset);
  }, [scale, fitScale, naturalSize, containerSize, longImage]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-clamp on container resize; latest scale/offset are read from stateRef.
  useEffect(() => {
    const current = stateRef.current;
    if (
      current.scale === null ||
      !current.naturalSize ||
      !current.containerSize
    ) {
      return;
    }

    if (!userZoomedRef.current) {
      const rest = computeRestView(current.naturalSize, current.containerSize, current.longImage);
      setScale(rest.scale);
      setOffset(rest.offset);
      return;
    }

    const boundedScale = Math.max(
      current.scale,
      computeMinScale(
        computeFitScale(current.naturalSize, current.containerSize)
      )
    );
    const clamped = clampOffset(
      current.offset,
      boundedScale,
      current.naturalSize,
      current.containerSize
    );
    if (boundedScale !== current.scale) {
      setScale(boundedScale);
    }
    if (clamped.x !== current.offset.x || clamped.y !== current.offset.y) {
      setOffset(clamped);
    }
  }, [containerSize]);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) {
      return;
    }

    const handleWheel = (event: WheelEvent) => {
      const current = stateRef.current;
      if (
        current.scale === null ||
        !current.naturalSize ||
        !current.containerSize
      ) {
        return;
      }

      event.preventDefault();
      stopTransformAnimation();
      // With a slider available, plain wheel scrolls the image like a page;
      // pinch (reported as ctrl+wheel) still zooms at the pointer.
      if ((current.zoomControl === "slider" || current.longImage) && !event.ctrlKey) {
        const nextOffset = clampOffset(
          {
            x:
              current.offset.x - (event.shiftKey ? event.deltaY : event.deltaX),
            y: current.offset.y - (event.shiftKey ? 0 : event.deltaY)
          },
          current.scale,
          current.naturalSize,
          current.containerSize
        );
        if (
          nextOffset.x !== current.offset.x ||
          nextOffset.y !== current.offset.y
        )
          setOffset(nextOffset);
        return;
      }
      const fit = computeFitScale(current.naturalSize, current.containerSize);
      const nextScale = clamp(
        current.scale * Math.exp(-event.deltaY * WHEEL_ZOOM_SENSITIVITY),
        computeMinScale(fit),
        MAX_SCALE
      );
      if (nextScale === current.scale) {
        return;
      }

      const rect = element.getBoundingClientRect();
      const pointerX = event.clientX - rect.left - rect.width / 2;
      const pointerY = event.clientY - rect.top - rect.height / 2;
      const ratio = nextScale / current.scale;
      const nextOffset = clampOffset(
        {
          x: pointerX - (pointerX - current.offset.x) * ratio,
          y: pointerY - (pointerY - current.offset.y) * ratio
        },
        nextScale,
        current.naturalSize,
        current.containerSize
      );

      userZoomedRef.current = true;
      setScale(nextScale);
      setOffset(nextOffset);
    };

    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [stopTransformAnimation]);

  const syncNaturalSize = useCallback((width: number, height: number) => {
    if (width > 0 && height > 0) {
      setNaturalSize((prev) =>
        prev && prev.width === width && prev.height === height
          ? prev
          : { width, height }
      );
    }
  }, []);

  const onImageLoad = (event: SyntheticEvent<HTMLImageElement>) => {
    const image = event.currentTarget;
    syncNaturalSize(image.naturalWidth, image.naturalHeight);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!canPan) {
      return;
    }

    stopTransformAnimation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: offset.x,
      originY: offset.y
    };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (
      !drag ||
      drag.pointerId !== event.pointerId ||
      scale === null ||
      !naturalSize ||
      !containerSize
    ) {
      return;
    }

    const next = {
      x: drag.originX + (event.clientX - drag.startX),
      y: drag.originY + (event.clientY - drag.startY)
    };
    setOffset(clampOffset(next, scale, naturalSize, containerSize));
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag && drag.pointerId === event.pointerId) {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      dragRef.current = null;
    }
  };

  const reset = () => {
    if (naturalSize && containerSize) {
      triggerTransformAnimation();
      userZoomedRef.current = false;
      const rest = computeRestView(naturalSize, containerSize, longImage);
      setScale(rest.scale);
      setOffset(rest.offset);
    }
  };

  const applyScaleAroundCenter = (nextScale: number, animate: boolean) => {
    const current = stateRef.current;
    if (
      current.scale === null ||
      !current.naturalSize ||
      !current.containerSize
    ) {
      return;
    }
    const fit = computeFitScale(current.naturalSize, current.containerSize);
    const bounded = clamp(
      nextScale,
      computeMinScale(fit),
      MAX_SCALE
    );
    if (Math.abs(bounded - current.scale) < SCALE_EPSILON / 10) return;
    if (animate) triggerTransformAnimation();
    else stopTransformAnimation();
    const ratio = bounded / current.scale;
    userZoomedRef.current = true;
    setScale(bounded);
    setOffset(
      clampOffset(
        { x: current.offset.x * ratio, y: current.offset.y * ratio },
        bounded,
        current.naturalSize,
        current.containerSize
      )
    );
  };

  const setScaleAroundCenter = (nextScale: number) => {
    applyScaleAroundCenter(nextScale, false);
  };

  const stepScale = (factor: number) => {
    const current = stateRef.current.scale;
    if (current === null) return;
    applyScaleAroundCenter(current * factor, true);
  };

  // Toggle between fit and actual size (100%), or 200% on double-click when the
  // image already fits at 100%, zooming toward the pointer when a focal point is given.
  const toggleZoom = (focal?: { clientX: number; clientY: number }) => {
    const current = stateRef.current;
    if (
      fitScale === null ||
      current.scale === null ||
      !current.naturalSize ||
      !current.containerSize
    ) {
      return;
    }
    const isAtFit = Math.abs(current.scale - fitScale) < SCALE_EPSILON;
    let next: number;
    if (isAtFit) {
      if (fitScale < ACTUAL_SIZE_SCALE - SCALE_EPSILON) {
        next = ACTUAL_SIZE_SCALE;
      } else if (focal) {
        next = Math.min(DOUBLE_CLICK_FALLBACK_SCALE, MAX_SCALE);
      } else {
        next = fitScale;
      }
    } else {
      next = fitScale;
    }
    if (Math.abs(next - current.scale) < SCALE_EPSILON) {
      return;
    }
    triggerTransformAnimation();
    userZoomedRef.current = isAtFit || longImage;
    let nextOffset: Offset = { x: 0, y: 0 };
    if (isAtFit && focal && viewportRef.current) {
      const rect = viewportRef.current.getBoundingClientRect();
      const pointerX = focal.clientX - rect.left - rect.width / 2;
      const pointerY = focal.clientY - rect.top - rect.height / 2;
      const ratio = next / current.scale;
      nextOffset = clampOffset(
        {
          x: pointerX - (pointerX - current.offset.x) * ratio,
          y: pointerY - (pointerY - current.offset.y) * ratio
        },
        next,
        current.naturalSize,
        current.containerSize
      );
    }
    setScale(next);
    setOffset(nextOffset);
  };

  const onDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    toggleZoom({ clientX: event.clientX, clientY: event.clientY });
  };

  const reducedMotion = prefersReducedMotion();
  const opacityTransition = reducedMotion || skipOpacityFade ? "" : "opacity 120ms ease-out";
  const transition = reducedMotion
    ? "none"
    : animateTransform
      ? opacityTransition
        ? `transform ${DISCRETE_TRANSITION_MS}ms cubic-bezier(0.2, 0, 0, 1), ${opacityTransition}`
        : `transform ${DISCRETE_TRANSITION_MS}ms cubic-bezier(0.2, 0, 0, 1)`
      : opacityTransition || "none";

  const imageStyle: CSSProperties =
    naturalSize && effectiveScale !== null
      ? {
          width: naturalSize.width,
          height: naturalSize.height,
          flexShrink: 0,
          maxWidth: "none",
          maxHeight: "none",
          transformOrigin: "center center",
          transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${effectiveScale})`,
          // The hint keeps the bitmap of an earlier scale, which blurs an enlarged vector image.
          willChange: model.objectUrl.startsWith("data:image/svg+xml") ? undefined : "transform",
          opacity: decoded ? 1 : 0,
          transition
        }
      : {
          maxWidth: "100%",
          maxHeight: "100%",
          objectFit: "contain",
          opacity: decoded ? 1 : 0,
          transition: opacityTransition || "none"
        };

  return {
    viewportRef,
    imageStyle,
    canPan,
    scale: effectiveScale,
    minScale: fitScale !== null ? computeMinScale(fitScale) : null,
    fitScale,
    scalePercent: effectiveScale !== null ? Math.round(effectiveScale * 100) : null,
    scaleIdentityKey,
    isAtFitScale:
      effectiveScale !== null &&
      fitScale !== null &&
      Math.abs(effectiveScale - fitScale) < SCALE_EPSILON,
    naturalSize,
    syncNaturalSize,
    onImageLoad,
    onDoubleClick,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    reset,
    setScaleAroundCenter,
    stepScale,
    toggleZoom
  };
}

const ZOOM_STEP_FACTOR = 1.25;

export const ImageFilePreview = forwardRef<
  ImageFilePreviewHandle,
  ImageFilePreviewProps
>(function ImageFilePreview(
  {
    model,
    viewKey = "",
    slideIndex,
    isImageDecoded: checkImageDecoded,
    onError,
    onLoad,
    onMetricsChange,
    referrerPolicy,
    remote,
    zoomControl = "none",
    longImage = false,
    zoomLabels
  },
  ref
) {
  const initialDecoded = isImagePreviewDecoded(model.objectUrl, checkImageDecoded);
  const [displayed, setDisplayed] = useState<DisplayedImage>(() => ({
    model,
    viewKey,
    slideIndex,
  }));
  const [leaving, setLeaving] = useState<readonly LeavingImage[]>([]);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const slideRef = useRef<Animation | null>(null);
  const [decodedUrl, setDecodedUrl] = useState(() =>
    initialDecoded ? model.objectUrl : "",
  );
  const isDisplayedDecoded =
    Boolean(displayed.model.objectUrl) &&
    (decodedUrl === displayed.model.objectUrl ||
      isImagePreviewDecoded(displayed.model.objectUrl, checkImageDecoded));
  const skipOpacityFade =
    isDisplayedDecoded &&
    (initialDecoded || isImagePreviewDecoded(displayed.model.objectUrl, checkImageDecoded));
  const viewport = useImageViewport(
    displayed.model,
    displayed.viewKey,
    zoomControl,
    isDisplayedDecoded,
    skipOpacityFade,
    longImage,
  );
  const imgElementRef = useRef<HTMLImageElement | null>(null);
  const imageStyleRef = useRef(viewport.imageStyle);
  imageStyleRef.current = viewport.imageStyle;
  const onLoadRef = useRef(onLoad);
  onLoadRef.current = onLoad;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const checkImageDecodedRef = useRef(checkImageDecoded);
  checkImageDecodedRef.current = checkImageDecoded;
  const metricsCallbackRef = useRef(onMetricsChange);
  metricsCallbackRef.current = onMetricsChange;

  // Keep the currently decoded image on screen while pre-decoding the next
  // target image via img.decode() so gallery switches and preview->original
  // upgrades swap atomically without a blank frame or flash.
  const targetUrl = model.objectUrl;
  const targetTitle = model.title;
  const targetWidth = model.width;
  const targetHeight = model.height;
  useEffect(() => {
    if (!targetUrl) return;
    const show = (nextModel: ImageModel) => {
      if (displayed.viewKey !== viewKey) {
        const direction = Math.sign(
          (slideIndex ?? 0) - (displayed.slideIndex ?? slideIndex ?? 0),
        );
        if (direction === 0 || !isDisplayedDecoded || prefersReducedMotion()) {
          setLeaving([]);
        } else {
          const outgoing: LeavingImage = {
            key: displayed.viewKey,
            url: displayed.model.objectUrl,
            style: imageStyleRef.current,
            offset: -direction,
          };
          setLeaving((prev) =>
            [
              ...prev
                .map((image) => ({ ...image, offset: image.offset - direction }))
                // Turning back mid-slide brings the current image to this spot.
                .filter((image) => image.offset !== 0),
              outgoing,
            ].slice(-MAX_LEAVING_IMAGES),
          );
        }
      }
      setDisplayed({ model: nextModel, viewKey, slideIndex });
    };
    if (targetUrl === displayed.model.objectUrl) {
      if (
        displayed.model.title !== targetTitle ||
        displayed.viewKey !== viewKey ||
        displayed.slideIndex !== slideIndex
      ) {
        setDisplayed((prev) => ({
          model: { ...prev.model, title: targetTitle },
          viewKey,
          slideIndex,
        }));
      }
      return;
    }

    const nextModel: ImageModel = {
      objectUrl: targetUrl,
      title: targetTitle,
      ...(targetWidth && targetHeight
        ? { width: targetWidth, height: targetHeight }
        : {}),
    };

    // If the currently displayed image has not decoded yet, or the next image
    // is already decoded in memory, swap immediately with zero waiting.
    const nextAlreadyDecoded = isImagePreviewDecoded(
      targetUrl,
      checkImageDecodedRef.current,
    );
    if (!isDisplayedDecoded || nextAlreadyDecoded) {
      if (nextAlreadyDecoded) {
        rememberLocalDecodedImage(targetUrl);
        setDecodedUrl(targetUrl);
      }
      show(nextModel);
      return;
    }

    if (typeof Image === "undefined") {
      show(nextModel);
      return;
    }

    let cancelled = false;
    const preloader = new Image();
    if (remote) preloader.crossOrigin = "anonymous";
    const resolvedReferrer = referrerPolicy ?? (remote ? "no-referrer" : undefined);
    if (resolvedReferrer) preloader.referrerPolicy = resolvedReferrer;
    preloader.decoding = "async";

    const commit = () => {
      if (cancelled) return;
      const width = preloader.naturalWidth > 0 ? preloader.naturalWidth : targetWidth;
      const height = preloader.naturalHeight > 0 ? preloader.naturalHeight : targetHeight;
      rememberLocalDecodedImage(targetUrl);
      setDecodedUrl(targetUrl);
      show({
        objectUrl: targetUrl,
        title: targetTitle,
        ...(width && height ? { width, height } : {}),
      });
      onLoadRef.current?.(width && height ? { width, height } : undefined);
    };

    preloader.onload = () => {
      if (cancelled) return;
      if (typeof preloader.decode === "function") {
        void preloader.decode().catch(() => undefined).finally(commit);
      } else {
        commit();
      }
    };
    preloader.onerror = () => {
      if (cancelled) return;
      onErrorRef.current?.();
    };
    preloader.src = targetUrl;
    if (preloader.complete && preloader.naturalWidth > 0) {
      if (typeof preloader.decode === "function") {
        void preloader.decode().catch(() => undefined).finally(commit);
      } else {
        commit();
      }
    }

    return () => {
      cancelled = true;
      preloader.onload = null;
      preloader.onerror = null;
    };
  }, [
    displayed.model.objectUrl,
    displayed.model.title,
    displayed.slideIndex,
    displayed.viewKey,
    isDisplayedDecoded,
    referrerPolicy,
    remote,
    slideIndex,
    targetHeight,
    targetTitle,
    targetUrl,
    targetWidth,
    viewKey,
  ]);

  useLayoutEffect(() => {
    const img = imgElementRef.current;
    const activeUrl = displayed.model.objectUrl;
    if (!activeUrl) return;
    if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      rememberLocalDecodedImage(activeUrl);
      setDecodedUrl(activeUrl);
      viewport.syncNaturalSize(img.naturalWidth, img.naturalHeight);
      onLoadRef.current?.({ width: img.naturalWidth, height: img.naturalHeight });
    }
  }, [displayed.model.objectUrl, viewport.syncNaturalSize]);

  // One slide at a time: another switch mid-slide continues from where the
  // track is now instead of queueing or jumping back.
  useLayoutEffect(() => {
    const track = trackRef.current;
    const newest = leaving[leaving.length - 1];
    if (!track || !newest) {
      slideRef.current?.cancel();
      slideRef.current = null;
      return;
    }
    const current = new DOMMatrixReadOnly(getComputedStyle(track).transform).m41;
    slideRef.current?.cancel();
    const from = current - newest.offset * (track.clientWidth + SLIDE_GAP_PX);
    const slide = track.animate(
      [{ transform: `translateX(${from}px)` }, { transform: "translateX(0)" }],
      { duration: SLIDE_MS, easing: SLIDE_EASING },
    );
    slide.onfinish = () => {
      if (slideRef.current === slide) {
        setLeaving([]);
      }
    };
    slideRef.current = slide;
  }, [leaving]);

  useEffect(() => () => slideRef.current?.cancel(), []);

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => viewport.stepScale(ZOOM_STEP_FACTOR),
      zoomOut: () => viewport.stepScale(1 / ZOOM_STEP_FACTOR),
      reset: viewport.reset,
      toggleActualSize: () => viewport.toggleZoom(),
      setScale: viewport.setScaleAroundCenter
    }),
    [
      viewport.reset,
      viewport.setScaleAroundCenter,
      viewport.stepScale,
      viewport.toggleZoom
    ]
  );

  useEffect(() => {
    metricsCallbackRef.current?.({
      scale: viewport.scale,
      minScale: viewport.minScale,
      maxScale: MAX_SCALE,
      fitScale: viewport.fitScale,
      scalePercent: viewport.scalePercent,
      isAtFitScale: viewport.isAtFitScale,
      naturalWidth: viewport.naturalSize?.width ?? null,
      naturalHeight: viewport.naturalSize?.height ?? null,
      decoded: isDisplayedDecoded
    });
  }, [
    isDisplayedDecoded,
    viewport.fitScale,
    viewport.isAtFitScale,
    viewport.minScale,
    viewport.naturalSize?.height,
    viewport.naturalSize?.width,
    viewport.scale,
    viewport.scalePercent
  ]);

  return (
    <div className="file-image-preview relative h-full w-full bg-[var(--file-viewer-surface,var(--background-panel))]">
      <div ref={trackRef} className="absolute inset-0">
        <div
          className={`absolute inset-0 flex items-center justify-center overflow-hidden ${
            viewport.canPan ? "cursor-grab active:cursor-grabbing" : ""
          }`}
          onDoubleClick={viewport.onDoubleClick}
          onPointerCancel={viewport.onPointerUp}
          onPointerDown={viewport.onPointerDown}
          onPointerMove={viewport.onPointerMove}
          onPointerUp={viewport.onPointerUp}
          ref={viewport.viewportRef}
          style={{ touchAction: "none" }}
        >
          <img
            ref={imgElementRef}
            decoding={slideIndex === undefined ? undefined : "sync"}
            alt={displayed.model.title}
            className="select-none rounded-md bg-[var(--background-fronted)] shadow-panel"
            draggable={false}
            crossOrigin={remote ? "anonymous" : undefined}
            referrerPolicy={referrerPolicy ?? (remote ? "no-referrer" : undefined)}
            onError={() => {
              onErrorRef.current?.();
            }}
            onLoad={(event) => {
              const img = event.currentTarget;
              const loadedSrc = displayed.model.objectUrl;
              const finish = () => {
                rememberLocalDecodedImage(loadedSrc);
                setDecodedUrl(loadedSrc);
                viewport.syncNaturalSize(img.naturalWidth, img.naturalHeight);
                const size =
                  img.naturalWidth > 0 && img.naturalHeight > 0
                    ? { width: img.naturalWidth, height: img.naturalHeight }
                    : undefined;
                onLoadRef.current?.(size);
              };
              if (
                !isDisplayedDecoded &&
                typeof img.decode === "function"
              ) {
                const isCurrent = () => img.isConnected && img.getAttribute("src") === loadedSrc;
                void img.decode().then(
                  () => { if (isCurrent()) finish(); },
                  () => { if (isCurrent()) onErrorRef.current?.(); },
                );
              } else {
                finish();
              }
            }}
            src={displayed.model.objectUrl}
            style={viewport.imageStyle}
          />
        </div>
        {leaving.map((image) => (
          <div
            key={image.key}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden"
            style={{
              transform: `translateX(calc(${image.offset} * (100% + ${SLIDE_GAP_PX}px)))`,
            }}
          >
            <img
              alt=""
              className="select-none rounded-md bg-[var(--background-fronted)] shadow-panel"
              crossOrigin={remote ? "anonymous" : undefined}
              decoding="sync"
              referrerPolicy={referrerPolicy ?? (remote ? "no-referrer" : undefined)}
              src={image.url}
              style={{ ...image.style, animation: "none", transition: "none" }}
            />
          </div>
        ))}
      </div>

      {zoomControl === "slider" &&
      viewport.scale !== null &&
      viewport.minScale !== null ? (
        <WorkspaceFileViewerZoomSlider
          identityKey={viewport.scaleIdentityKey}
          labels={zoomLabels}
          maxScale={MAX_SCALE}
          minScale={viewport.minScale}
          scale={viewport.scale}
          onScaleChange={viewport.setScaleAroundCenter}
        />
      ) : null}
    </div>
  );
});
