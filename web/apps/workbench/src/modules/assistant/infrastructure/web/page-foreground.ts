import { scheduleDeferredWhenVisible } from "../../../../shared/deferredForegroundTask";

/** Calls once the page has been open for `settledMs`, and on every return to it. */
export function observePageForeground(settledMs: number, returned: () => void): () => void {
  let settled = false;
  const cancel = scheduleDeferredWhenVisible(settledMs, () => {
    settled = true;
    returned();
  });
  const foreground = () => {
    if (settled && document.visibilityState === "visible") returned();
  };
  document.addEventListener("visibilitychange", foreground);
  window.addEventListener("focus", foreground);
  return () => {
    cancel();
    document.removeEventListener("visibilitychange", foreground);
    window.removeEventListener("focus", foreground);
  };
}
