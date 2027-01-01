import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState
} from "react";

export interface XlsxViewportSize {
  height: number;
  width: number;
}

export interface XlsxScrollOffset {
  left: number;
  top: number;
}

export type XlsxScrollFrameListener = (offset: XlsxScrollOffset) => void;

const SCROLL_STATE_SYNC_DELAY_MS = 80;

/**
 * Scroll painting should not go through React setState every frame (sheet WheelOperate pattern).
 * - `onScrollFrame` runs once per animation frame with the latest offset for imperative canvas paint.
 * - React `scrollOffset` state syncs on resize immediately, and debounces after scroll settles
 *   (for hyperlink overlays / geometry consumers).
 */
export function useScrollableViewport(
  onScrollFrame?: XlsxScrollFrameListener,
  onScrollSettle?: XlsxScrollFrameListener
): {
  scrollOffset: XlsxScrollOffset;
  scrollOffsetRef: RefObject<XlsxScrollOffset>;
  viewportRef: RefObject<HTMLDivElement | null>;
  viewportSize: XlsxViewportSize;
} {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState<XlsxViewportSize>({
    height: 0,
    width: 0
  });
  const [scrollOffset, setScrollOffset] = useState<XlsxScrollOffset>({
    left: 0,
    top: 0
  });
  const scrollOffsetRef = useRef<XlsxScrollOffset>({ left: 0, top: 0 });
  const scrollRafRef = useRef<number | undefined>(undefined);
  const scrollStateSyncTimerRef = useRef<number | undefined>(undefined);
  const onScrollFrameRef = useRef(onScrollFrame);
  const onScrollSettleRef = useRef(onScrollSettle);
  onScrollFrameRef.current = onScrollFrame;
  onScrollSettleRef.current = onScrollSettle;

  useLayoutEffect(() => {
    const element = viewportRef.current;
    if (!element) {
      return;
    }

    const updateSize = (): void => {
      const nextOffset = {
        left: element.scrollLeft,
        top: element.scrollTop
      };
      scrollOffsetRef.current = nextOffset;
      setViewportSize({
        height: element.clientHeight,
        width: element.clientWidth
      });
      setScrollOffset(nextOffset);
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) {
      return;
    }

    const flushScrollFrame = (): void => {
      scrollRafRef.current = undefined;
      const nextOffset = {
        left: element.scrollLeft,
        top: element.scrollTop
      };
      scrollOffsetRef.current = nextOffset;
      onScrollFrameRef.current?.(nextOffset);

      if (scrollStateSyncTimerRef.current !== undefined) {
        window.clearTimeout(scrollStateSyncTimerRef.current);
      }
      scrollStateSyncTimerRef.current = window.setTimeout(() => {
        scrollStateSyncTimerRef.current = undefined;
        setScrollOffset(scrollOffsetRef.current);
        // Sheet RenderDeferer scroll-end: restore deferred decorations.
        onScrollSettleRef.current?.(scrollOffsetRef.current);
      }, SCROLL_STATE_SYNC_DELAY_MS);
    };

    const handleScroll = (): void => {
      if (scrollRafRef.current !== undefined) {
        return;
      }
      scrollRafRef.current = window.requestAnimationFrame(flushScrollFrame);
    };

    element.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      element.removeEventListener("scroll", handleScroll);
      if (scrollRafRef.current !== undefined) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = undefined;
      }
      if (scrollStateSyncTimerRef.current !== undefined) {
        window.clearTimeout(scrollStateSyncTimerRef.current);
        scrollStateSyncTimerRef.current = undefined;
      }
    };
  }, []);

  return { scrollOffset, scrollOffsetRef, viewportRef, viewportSize };
}
