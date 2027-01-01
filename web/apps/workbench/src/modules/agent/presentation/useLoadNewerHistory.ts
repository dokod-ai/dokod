import { startTransition, useEffect, useRef, type RefObject } from "react";
import { isProgrammaticLayoutScroll } from "../../../shared/chat/layoutScrollLock";
import { isProgrammaticRevealActive } from "../../../shared/chat/revealScrollMotion";
import {
  canNestedScrollableConsume,
  isEditableTarget,
  isInteractiveSpaceTarget,
  scrollDirectionFromEvent,
} from "../../../shared/chat/scrollGestureIntent";
import { normalizeWheelDeltaPx } from "../domain/scrollHotPath";

/** Start loading this far from the end, so a steady scroll does not run into it. */
const LOAD_AHEAD_VIEWPORTS = 1.6;

/**
 * An earlier page (`historyFocus`) holds only the messages around the one the reader jumped to. Loads what follows as
 * the reader nears its end, until it meets the live conversation. Landing near the end loads nothing: only the
 * reader's own downward scrolling does.
 */
export function useLoadNewerHistory({
  historyFocus,
  locating = false,
  paused,
  viewportRef,
  hasLaterRows,
  loadNewer,
}: {
  readonly historyFocus: string | undefined;
  readonly locating?: boolean;
  readonly paused: boolean;
  readonly viewportRef: RefObject<HTMLElement | null>;
  /** Loaded rows below the drawn ones: they are drawn before more are loaded. */
  readonly hasLaterRows: () => boolean;
  readonly loadNewer: () => Promise<void>;
}): void {
  const latest = useRef({ hasLaterRows, loadNewer });
  latest.current = { hasLaterRows, loadNewer };
  const scrolledPage = useRef<string | undefined>(undefined);

  // Reset downward scroll intent whenever entering, leaving, switching, or re-locating a history page.
  useEffect(() => {
    scrolledPage.current = undefined;
  }, [historyFocus, locating]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (historyFocus === undefined || locating || paused || !viewport) return;
    let frame: number | null = null;
    let touchStartY: number | null = null;
    let touchStartX: number | null = null;

    const check = () => {
      frame = null;
      if (scrolledPage.current !== historyFocus || viewport.clientHeight <= 0) return;
      if (
        isProgrammaticRevealActive(viewport) ||
        viewport.dataset.chatProgrammaticReveal === "true" ||
        isProgrammaticLayoutScroll(viewport, viewport.scrollTop) ||
        latest.current.hasLaterRows()
      ) {
        return;
      }
      const below = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
      if (below > viewport.clientHeight * LOAD_AHEAD_VIEWPORTS) return;
      startTransition(() => {
        void latest.current.loadNewer();
      });
    };
    const schedule = () => {
      frame ??= window.requestAnimationFrame(check);
    };
    // At the very end the browser sends no scroll event, only the gesture.
    const onScrollDown = () => {
      scrolledPage.current = historyFocus;
      schedule();
    };
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      const deltaX = normalizeWheelDeltaPx(event.deltaX, event.deltaMode, viewport.clientHeight);
      const deltaY = normalizeWheelDeltaPx(event.deltaY, event.deltaMode, viewport.clientHeight);
      if (Math.abs(deltaX) > Math.abs(deltaY) || deltaY < 2) return;
      if (canNestedScrollableConsume(event.target, viewport, "toward-end")) return;
      onScrollDown();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (isEditableTarget(event.target)) return;
      if (event.key === " " && isInteractiveSpaceTarget(event.target)) return;
      if (scrollDirectionFromEvent(event) !== "toward-end") return;
      if (canNestedScrollableConsume(event.target, viewport, "toward-end")) return;
      onScrollDown();
    };
    const onTouchStart = (event: TouchEvent) => {
      const firstTouch = event.touches?.[0];
      touchStartY = firstTouch ? firstTouch.clientY : null;
      touchStartX = firstTouch ? firstTouch.clientX : null;
    };
    const onTouchMove = (event: TouchEvent) => {
      if (touchStartY === null) return;
      const firstTouch = event.touches?.[0];
      if (!firstTouch) return;
      const dy = firstTouch.clientY - touchStartY;
      const dx = touchStartX !== null ? firstTouch.clientX - touchStartX : 0;
      if (Math.abs(dy) < 6 || Math.abs(dx) > Math.abs(dy)) return;
      if (dy >= 0) return;
      if (canNestedScrollableConsume(event.target, viewport, "toward-end")) return;
      onScrollDown();
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches && event.touches.length > 0) return;
      touchStartY = null;
      touchStartX = null;
    };
    const passive = { passive: true } as const;
    viewport.addEventListener("scroll", schedule, passive);
    viewport.addEventListener("wheel", onWheel, passive);
    viewport.addEventListener("touchstart", onTouchStart, passive);
    viewport.addEventListener("touchmove", onTouchMove, passive);
    viewport.addEventListener("touchend", onTouchEnd, passive);
    viewport.addEventListener("touchcancel", onTouchEnd, passive);
    viewport.addEventListener("keydown", onKeyDown);
    // The page just loaded may still end within reach.
    schedule();
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      viewport.removeEventListener("scroll", schedule);
      viewport.removeEventListener("wheel", onWheel);
      viewport.removeEventListener("touchstart", onTouchStart);
      viewport.removeEventListener("touchmove", onTouchMove);
      viewport.removeEventListener("touchend", onTouchEnd);
      viewport.removeEventListener("touchcancel", onTouchEnd);
      viewport.removeEventListener("keydown", onKeyDown);
    };
  }, [historyFocus, locating, paused, viewportRef]);
}
