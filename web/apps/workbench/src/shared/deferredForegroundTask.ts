/**
 * Schedules a one-shot deferred callback that executes only while the document
 * is foreground-visible.
 *
 * If the timer fires while the tab is in the background (`visibilityState !== "visible"`),
 * the callback is NOT dropped: it listens for `visibilitychange` and runs once
 * as soon as the tab returns to the foreground (provided cleanup has not run
 * and `shouldRun()` still returns `true`).
 */
export function scheduleDeferredWhenVisible(
  delayMs: number,
  task: () => void,
  options?: {
    readonly shouldRun?: () => boolean;
  },
): () => void {
  let cancelled = false;
  let completed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let visibilityAttached = false;

  const isForeground = (): boolean =>
    typeof document === "undefined" || document.visibilityState === "visible";

  const detachVisibility = () => {
    if (!visibilityAttached || typeof document === "undefined") return;
    visibilityAttached = false;
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };

  const runIfEligible = () => {
    if (cancelled || completed) return;
    if (!isForeground()) {
      if (!visibilityAttached && typeof document !== "undefined") {
        visibilityAttached = true;
        document.addEventListener("visibilitychange", onVisibilityChange);
      }
      return;
    }
    detachVisibility();
    completed = true;
    if (options?.shouldRun && !options.shouldRun()) return;
    task();
  };

  const onVisibilityChange = () => {
    if (isForeground()) {
      runIfEligible();
    }
  };

  timer = setTimeout(() => {
    timer = null;
    runIfEligible();
  }, Math.max(0, delayMs));

  return () => {
    cancelled = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    detachVisibility();
  };
}
