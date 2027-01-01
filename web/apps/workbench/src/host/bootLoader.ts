import { signalTelemetry } from "../shared/telemetry/signals.ts";

declare global {
  interface Window {
    __dokodBootAppSignal?: boolean;
    __dokodBootFinished?: boolean;
    __dokodBootSloganTimer?: number;
  }
}

const BOOT_READY_SELECTOR = '[data-boot-ready="true"]';
const CURSOR_DOOR_EXIT_MS = 320;
const REDUCED_MOTION_EXIT_MS = 180;

let bootReadySignaled = false;
const bootReadyListeners = new Set<() => void>();

let activeSurfaceKey: string | null = null;
let activeSurfaceReady = false;
const surfaceReadyListeners = new Set<() => void>();

let bootUnmountTimer = 0;
let bootDismissing = false;
const bootFinishedListeners = new Set<() => void>();

function notifyBootLoaderFinished(): void {
  if (bootFinishedListeners.size === 0) return;
  const listeners = [...bootFinishedListeners];
  bootFinishedListeners.clear();
  for (const listener of listeners) {
    listener();
  }
}

export function isBootLoaderActive(): boolean {
  return (
    typeof document !== "undefined" &&
    Boolean(document.getElementById("dokod-boot-loader"))
  );
}

/**
 * Runs `listener` immediately when no boot overlay is mounted, or once the
 * `#dokod-boot-loader` overlay finishes dismissing and leaves the DOM.
 */
export function onBootLoaderFinished(listener: () => void): () => void {
  if (!isBootLoaderActive()) {
    listener();
    return () => {};
  }
  const once = () => {
    bootFinishedListeners.delete(once);
    listener();
  };
  bootFinishedListeners.add(once);
  return () => {
    bootFinishedListeners.delete(once);
  };
}

function notifyActiveSurfaceReady(): void {
  activeSurfaceReady = true;
  if (surfaceReadyListeners.size === 0) return;
  const listeners = [...surfaceReadyListeners];
  surfaceReadyListeners.clear();
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Marks the start of a navigation to `surfaceKey` so background idle work waits
 * for the newly active target surface to signal readiness rather than reusing
 * the latched initial-boot ready state from a previous surface.
 */
export function beginSurfaceTransition(surfaceKey: string): void {
  if (activeSurfaceKey === surfaceKey) return;
  if (activeSurfaceKey !== null) {
    signalTelemetry("left");
    signalTelemetry("surface_transition", { from: activeSurfaceKey, to: surfaceKey });
  }
  activeSurfaceKey = surfaceKey;
  activeSurfaceReady = false;
  surfaceReadyListeners.clear();
}

/**
 * Runs `listener` once the currently active surface signals readiness.
 * Resets whenever `beginSurfaceTransition` moves to a new surface.
 */
export function onCurrentSurfaceReady(listener: () => void): () => void {
  if (activeSurfaceReady) {
    listener();
    return () => {};
  }
  const once = () => {
    surfaceReadyListeners.delete(once);
    listener();
  };
  surfaceReadyListeners.add(once);
  return () => {
    surfaceReadyListeners.delete(once);
  };
}

/**
 * Runs `listener` once the first screen is ready:
 * - If a surface transition was started (`beginSurfaceTransition`) and has not yet
 *   called `signalBootReady()`, waits for `onCurrentSurfaceReady`.
 * - If the initial `#dokod-boot-loader` overlay is still active, waits for
 *   `onBootLoaderFinished`.
 * - Otherwise (already settled or standalone test harnesses without a boot loader),
 *   invokes `listener` immediately.
 */
export function onFirstScreenReady(listener: () => void): () => void {
  let cancelled = false;
  let releaseBoot: (() => void) | null = null;
  const runIfAlive = () => {
    if (!cancelled) listener();
  };
  const waitBootDone = () => {
    if (cancelled) return;
    releaseBoot = onBootLoaderFinished(runIfAlive);
  };
  const releaseSurface =
    activeSurfaceKey !== null && !activeSurfaceReady
      ? onCurrentSurfaceReady(waitBootDone)
      : (waitBootDone(), () => {});
  return () => {
    cancelled = true;
    releaseSurface();
    releaseBoot?.();
    releaseBoot = null;
  };
}

/** Test helper for resetting surface readiness state between unit tests. */
export function resetSurfaceReadinessForTest(): void {
  bootReadySignaled = false;
  bootReadyListeners.clear();
  activeSurfaceKey = null;
  activeSurfaceReady = false;
  surfaceReadyListeners.clear();
  if (bootUnmountTimer && typeof window !== "undefined") {
    window.clearTimeout(bootUnmountTimer);
    bootUnmountTimer = 0;
  }
  bootDismissing = false;
  bootFinishedListeners.clear();
}

function isBootPreviewPinned(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("boot-preview") === "1";
  } catch {
    return false;
  }
}

function prefersReducedMotion(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  } catch {
    return false;
  }
}

function removeBootLoaderElements(): void {
  if (bootUnmountTimer) {
    window.clearTimeout(bootUnmountTimer);
    bootUnmountTimer = 0;
  }
  bootDismissing = false;
  document.getElementById("dokod-boot-loader")?.remove();
  document.getElementById("dokod-boot-style")?.remove();
  notifyBootLoaderFinished();
}

function hasBootReadyMarker(): boolean {
  const root = document.getElementById("root");
  if (!root) return false;
  return Boolean(root.querySelector(BOOT_READY_SELECTOR));
}

export function updateBootLoaderStage(_status?: string, _badge?: string): void {
  if (typeof window !== "undefined") {
    window.__dokodBootAppSignal = true;
  }
}

/**
 * Reveals the static boot-screen Reload button immediately when a fatal
 * startup error occurs before the app can render its own error boundary.
 */
export function showBootLoaderRetry(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (window.__dokodBootFinished) return;
  const retryBtn = document.getElementById("dokod-boot-retry");
  if (retryBtn) {
    retryBtn.classList.add("is-visible");
  }
}

export function getActiveSurfaceKey(): string | null {
  return activeSurfaceKey;
}

/**
 * Explicitly signals that the active primary surface has rendered its real
 * shell/content so the boot overlay can dismiss immediately without scanning
 * skeletons across the whole DOM or waiting for secondary widgets.
 */
export function signalBootReady(surface?: string): void {
  if (surface && activeSurfaceKey && surface !== activeSurfaceKey) return;
  bootReadySignaled = true;
  signalTelemetry("content_ms");
  notifyActiveSurfaceReady();
  if (bootReadyListeners.size === 0) return;
  for (const listener of [...bootReadyListeners]) {
    listener();
  }
}

/** The shell's preload object; only this field is ours. */
interface DesktopShellWindow {
  readonly dokodDesktop?: { readonly ready?: unknown };
}

/**
 * Tells the desktop shell the page has drawn its first screen. The shell offers a reload
 * when a page that declares this signal (`<meta name="dokod-desktop-ready-signal">` in
 * index.html) has not sent it in time.
 */
function notifyDesktopReady(): void {
  const ready = (window as DesktopShellWindow).dokodDesktop?.ready;
  if (typeof ready === "function") ready();
}

export function finishBootLoader(options?: { immediate?: boolean }): void {
  if (!window.__dokodBootFinished) {
    signalTelemetry("loader_closed_ms");
    notifyDesktopReady();
  }
  if (isBootPreviewPinned()) return;
  window.__dokodBootAppSignal = true;
  window.__dokodBootFinished = true;
  window.clearInterval(window.__dokodBootSloganTimer);
  delete window.__dokodBootSloganTimer;
  bootReadySignaled = true;
  if (bootReadyListeners.size > 0) {
    const listeners = [...bootReadyListeners];
    bootReadyListeners.clear();
    for (const listener of listeners) {
      listener();
    }
  }

  const loader = document.getElementById("dokod-boot-loader");
  if (!loader) {
    removeBootLoaderElements();
    return;
  }

  if (options?.immediate) {
    removeBootLoaderElements();
    return;
  }

  if (bootDismissing) return;
  bootDismissing = true;

  if (prefersReducedMotion()) {
    loader.classList.add("is-exiting");
    bootUnmountTimer = window.setTimeout(removeBootLoaderElements, REDUCED_MOTION_EXIT_MS);
    return;
  }

  loader.classList.add("is-entering");
  bootUnmountTimer = window.setTimeout(removeBootLoaderElements, CURSOR_DOOR_EXIT_MS);
}

/**
 * Dismisses the Cursor Door boot overlay as soon as the active surface explicitly
 * signals readiness (via `signalBootReady()` or `[data-boot-ready="true"]`),
 * bounded by `maxWaitMs` so slow secondary requests never trap the user.
 */
export function finishBootLoaderWhenReady({
  settleMs = 16,
  maxWaitMs = 6000,
}: {
  initialGraceMs?: number;
  settleMs?: number;
  maxWaitMs?: number;
} = {}): () => void {
  if (isBootPreviewPinned() || window.__dokodBootFinished) return () => {};
  const loader = document.getElementById("dokod-boot-loader");
  if (!loader) {
    finishBootLoader();
    return () => {};
  }

  let done = false;
  let settleTimer = 0;
  let observer: MutationObserver | null = null;

  const cleanup = () => {
    if (settleTimer) {
      window.clearTimeout(settleTimer);
      settleTimer = 0;
    }
    window.clearTimeout(maxTimer);
    bootReadyListeners.delete(scheduleComplete);
    observer?.disconnect();
    observer = null;
  };

  const complete = () => {
    if (done) return;
    done = true;
    cleanup();
    finishBootLoader();
  };

  const scheduleComplete = () => {
    if (done || settleTimer) return;
    if (settleMs <= 0) {
      complete();
      return;
    }
    settleTimer = window.setTimeout(() => {
      settleTimer = 0;
      complete();
    }, settleMs);
  };

  const maxTimer = window.setTimeout(() => {
    signalTelemetry("loader_timed_out");
    complete();
  }, maxWaitMs);

  if (bootReadySignaled || hasBootReadyMarker()) {
    scheduleComplete();
  } else {
    bootReadyListeners.add(scheduleComplete);
    const root = document.getElementById("root");
    if (root && typeof MutationObserver !== "undefined") {
      observer = new MutationObserver(() => {
        if (hasBootReadyMarker()) {
          scheduleComplete();
        }
      });
      observer.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-boot-ready"],
      });
    }
  }

  return () => {
    done = true;
    cleanup();
  };
}
