import { startTransition, useEffect, useRef, useState, type RefObject } from "react";

const composerHeights = new Map<string, { height: string; windowWidth: number }>();

/** The room a Matter's composer last took from its transcript; a draft makes it taller. */
export function readMatterComposerHeight(matterId: string): string | undefined {
  const last = composerHeights.get(matterId);
  return last?.windowWidth === window.innerWidth ? last.height : undefined;
}

/** Without a height, the next opening does not rely on an earlier one. */
export function rememberMatterComposerHeight(matterId: string, height: string | undefined): void {
  if (height) composerHeights.set(matterId, { height, windowWidth: window.innerWidth });
  else composerHeights.delete(matterId);
}

/**
 * Paints the Matter dialog's frame before anything expensive happens, in both directions.
 * `shownId` follows `openId` once a frame with the new state was painted, `settledId` once
 * the dialog's motion is over, and `displayId` keeps the dialog mounted until it has closed.
 */
export function useMatterDialogStage(
  openId: string,
  dialogRef: RefObject<HTMLElement | null>,
  /** Called right before `shownId` changes, outside of rendering. */
  onShow: (matterId: string) => void,
) {
  const [shownId, setShownId] = useState("");
  const [settledId, setSettledId] = useState("");
  const [displayId, setDisplayId] = useState(openId);
  if (openId && displayId !== openId) setDisplayId(openId);
  const onShowRef = useRef(onShow);
  onShowRef.current = onShow;
  useEffect(() => {
    let cancelled = false;
    let frame = 0;
    const afterPaint = () => {
      // The dialog's own code may still be loading.
      if (openId && !dialogRef.current) {
        frame = requestAnimationFrame(afterPaint);
        return;
      }
      const dialog = dialogRef.current;
      const motion = [dialog, dialog?.previousElementSibling].flatMap((node) => node?.getAnimations() ?? []);
      // Work that begins before the motion is running would swallow its first frames.
      void Promise.allSettled(motion.map((animation) => animation.ready)).then(() => {
        if (cancelled) return;
        frame = requestAnimationFrame(() => {
          onShowRef.current(openId);
          startTransition(() => setShownId(openId));
          void Promise.allSettled(motion.map((animation) => animation.finished)).then(() => {
            if (cancelled) return;
            setSettledId(openId);
            if (!openId) setDisplayId("");
          });
        });
      });
    };
    frame = requestAnimationFrame(afterPaint);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [dialogRef, openId]);
  return { shownId, settledId, displayId };
}
