/**
 * Whether the user is on this window. Decorative motion stops while they are in another one.
 *
 * Top-level `document.hasFocus()` stays true while focus is inside a page `<iframe>`, but moving
 * between that iframe and another window fires no event on the top-level window, so focus is
 * re-read on a slow timer for as long as an iframe holds it.
 */

const IFRAME_FOCUS_CHECK_MS = 1_000;

const listeners = new Set<() => void>();
let focused = true;
let checkTimer: ReturnType<typeof setTimeout> | null = null;

export function isWindowFocused(): boolean {
  return focused;
}

export function subscribeWindowFocus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function syncWindowFocus(): void {
  if (checkTimer !== null) clearTimeout(checkTimer);
  checkTimer =
    document.activeElement instanceof HTMLIFrameElement && document.visibilityState === "visible"
      ? setTimeout(syncWindowFocus, IFRAME_FOCUS_CHECK_MS)
      : null;
  const next = document.hasFocus();
  if (next === focused) return;
  focused = next;
  // Read by the running-bars rule in workbench.css.
  document.documentElement.toggleAttribute("data-window-blurred", !focused);
  for (const listener of [...listeners]) listener();
}

/** Tracks focus for the lifetime of the page. */
export function startWindowFocusTracking(): void {
  window.addEventListener("focus", syncWindowFocus);
  // `hasFocus()` and `activeElement` settle after `blur` when focus moves into an iframe.
  window.addEventListener("blur", () => setTimeout(syncWindowFocus, 0));
  document.addEventListener("visibilitychange", syncWindowFocus);
  syncWindowFocus();
}
