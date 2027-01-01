import type { WorkbenchSurface } from "../contract";

export type NavigationPreloadIntent = "hover" | "pointerdown";

/**
 * Return `false` (or a Promise resolving to `false`) when the preload attempt
 * was skipped (e.g. hidden tab, missing prewarmer, unauthenticated) or only
 * partially succeeded so the controller does NOT lock out subsequent hovers.
 */
export type NavigationPreloadResult = boolean | void;

export type NavigationPreloadHandler = (
  surface: WorkbenchSurface,
  intent: NavigationPreloadIntent,
) => Promise<NavigationPreloadResult> | NavigationPreloadResult;

interface TimerHandle {
  readonly surface: WorkbenchSurface;
  readonly id: ReturnType<typeof setTimeout>;
}

/**
 * Pure state machine for primary navigation preloading.
 *
 * Guarantees:
 * - Never marks a surface as warmed before the preload attempt actually succeeds.
 * - Releases in-flight tracking on rejection or synchronous throw so subsequent
 *   hover, pointerdown, or foreground navigation retries cleanly.
 * - Allows pointerdown to upgrade an in-flight hover resource boost to immediate
 *   module execution, while deduplicating identical in-flight intents.
 */
export class NavigationPreloadController {
  private readonly visited = new Set<WorkbenchSurface>();
  private readonly hoverWarmed = new Set<WorkbenchSurface>();
  private readonly pointerdownWarmed = new Set<WorkbenchSurface>();
  private readonly inFlightHover = new Map<WorkbenchSurface, Promise<void>>();
  private readonly inFlightPointerdown = new Map<WorkbenchSurface, Promise<void>>();
  private readonly hoverDelayMs: number;
  private readonly setTimeoutFn: typeof setTimeout;
  private readonly clearTimeoutFn: typeof clearTimeout;
  private activeSurface: WorkbenchSurface;
  private hoverTimer: TimerHandle | null = null;
  private disposed = false;

  constructor(
    initialSurface: WorkbenchSurface,
    hoverDelayMs = 200,
    setTimeoutFn: typeof setTimeout = globalThis.setTimeout,
    clearTimeoutFn: typeof clearTimeout = globalThis.clearTimeout,
  ) {
    this.hoverDelayMs = hoverDelayMs;
    this.setTimeoutFn = setTimeoutFn.bind(globalThis);
    this.clearTimeoutFn = clearTimeoutFn.bind(globalThis);
    this.activeSurface = initialSurface;
    this.markVisited(initialSurface);
  }

  isWarmed(surface: WorkbenchSurface, intent: NavigationPreloadIntent = "hover"): boolean {
    if (intent === "pointerdown") return this.pointerdownWarmed.has(surface);
    return this.hoverWarmed.has(surface) || this.pointerdownWarmed.has(surface);
  }

  setActiveSurface(surface: WorkbenchSurface): void {
    this.activeSurface = surface;
    this.markVisited(surface);
    this.cancelHover(surface);
  }

  markVisited(surface: WorkbenchSurface): void {
    this.visited.add(surface);
  }

  cancelHover(target?: WorkbenchSurface): void {
    const pending = this.hoverTimer;
    if (!pending) return;
    if (target && pending.surface !== target) return;
    this.clearTimeoutFn(pending.id);
    this.hoverTimer = null;
  }

  scheduleHover(
    target: WorkbenchSurface,
    handler: NavigationPreloadHandler | undefined,
  ): void {
    if (this.disposed || !handler) return;
    if (target === this.activeSurface) return;
    if (this.isWarmed(target, "hover") || this.inFlightHover.has(target) || this.inFlightPointerdown.has(target)) {
      return;
    }
    this.cancelHover();
    const id = this.setTimeoutFn(() => {
      this.hoverTimer = null;
      if (this.disposed || target === this.activeSurface) return;
      void this.trigger(target, "hover", handler);
    }, this.hoverDelayMs);
    this.hoverTimer = { surface: target, id };
  }

  trigger(
    target: WorkbenchSurface,
    intent: NavigationPreloadIntent,
    handler: NavigationPreloadHandler | undefined,
  ): Promise<void> {
    if (this.disposed || !handler || target === this.activeSurface) {
      return Promise.resolve();
    }
    if (intent === "pointerdown") {
      this.cancelHover();
      if (this.pointerdownWarmed.has(target)) return Promise.resolve();
      const existing = this.inFlightPointerdown.get(target);
      if (existing) return existing;
    } else {
      if (this.isWarmed(target, "hover")) return Promise.resolve();
      const existing =
        this.inFlightPointerdown.get(target) ?? this.inFlightHover.get(target);
      if (existing) return existing;
    }

    const inFlightMap =
      intent === "pointerdown" ? this.inFlightPointerdown : this.inFlightHover;

    let result: Promise<NavigationPreloadResult> | NavigationPreloadResult;
    try {
      result = handler(target, intent);
    } catch {
      return Promise.resolve();
    }

    if (!result || typeof (result as Promise<NavigationPreloadResult>).then !== "function") {
      if (result !== false) {
        this.markWarmed(target, intent);
      }
      return Promise.resolve();
    }

    const tracked = Promise.resolve(result).then(
      (outcome) => {
        if (inFlightMap.get(target) === tracked) {
          inFlightMap.delete(target);
        }
        if (!this.disposed && outcome !== false) {
          this.markWarmed(target, intent);
        }
      },
      () => {
        // Failure releases in-flight state without marking warmed, so subsequent
        // hover, pointerdown, or foreground click retries cleanly.
        if (inFlightMap.get(target) === tracked) {
          inFlightMap.delete(target);
        }
      },
    );
    inFlightMap.set(target, tracked);
    return tracked;
  }

  private markWarmed(target: WorkbenchSurface, intent: NavigationPreloadIntent): void {
    this.hoverWarmed.add(target);
    if (intent === "pointerdown") {
      this.pointerdownWarmed.add(target);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.cancelHover();
    this.inFlightHover.clear();
    this.inFlightPointerdown.clear();
  }
}
