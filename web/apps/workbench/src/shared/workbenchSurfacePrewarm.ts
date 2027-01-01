import type { WorkbenchSurface } from "../modules/agent/contract";
import { getBootPrefetchConfirmedAccountId, onBootPrefetchPoolCleared } from "./dokodClient";
import { shouldSkipBackgroundPreload } from "./fileContentPreloadCache";
import { startIdlePreloadQueue, type IdlePreloadQueueHandle } from "./idlePreloadQueue";

/**
 * Priority order for universal background surface prewarming.
 * `home` always comes first whenever the user landed on a non-Home subpage.
 */
export const ALL_WORKBENCH_SURFACES: readonly WorkbenchSurface[] = [
  "home",
  "workspaces",
  "computers",
  "connectors",
  "assets",
  "usage",
  "automations",
  "channels",
] as const;

export type SurfacePrewarmIntent = "idle" | "hover" | "pointerdown";

/**
 * Computes the ordered list of unmounted, unwarmed surfaces to prewarm during
 * idle time from `currentSurface`.
 */
export function buildIdleSurfacePrewarmOrder(
  currentSurface: WorkbenchSurface,
  mountedSurfaces: ReadonlySet<WorkbenchSurface>,
  isAlreadyWarm?: (surface: WorkbenchSurface) => boolean,
): WorkbenchSurface[] {
  const ordered: WorkbenchSurface[] = [];
  for (const surface of ALL_WORKBENCH_SURFACES) {
    if (surface === currentSurface) continue;
    if (mountedSurfaces.has(surface)) continue;
    if (isAlreadyWarm?.(surface)) continue;
    ordered.push(surface);
  }
  return ordered;
}

export interface WorkbenchSurfacePrewarmerOptions {
  readonly accountId: string;
  readonly initialSurface: WorkbenchSurface;
  /** Loads the overlays that open from every surface. Runs right after `home`, or first when `home` needs no prewarm. */
  readonly preloadOverlays?: () => Promise<unknown>;
  readonly signal: AbortSignal;
  /**
   * Executes the strictly read-only chunk + list-data prewarm for `surface`.
   * Must NEVER wake any sandbox or start background polling.
   * Return `false` (or reject) if the prewarm was skipped or partially failed
   * so future hovers/idle passes can retry cleanly.
   */
  readonly prewarmSurface: (
    surface: WorkbenchSurface,
    intent: SurfacePrewarmIntent,
  ) => Promise<boolean | void> | boolean | void;
  /** Optional live freshness check (e.g. TTL-bounded bootPrefetch slot or store readiness). */
  readonly isSurfaceWarm?: (surface: WorkbenchSurface) => boolean;
  /** Optional auth check override (defaults to confirmed account matching `accountId`). */
  readonly isAuthenticated?: () => boolean;
  /** Optional visibility check override (defaults to `document.visibilityState === "visible"`). */
  readonly isVisible?: () => boolean;
  /** Optional Save-Data / slow-network skip check for idle background prewarming. */
  readonly shouldSkipBackground?: () => boolean;
  /** Optional deferral predicate (e.g. pause idle prewarming during active typing / CJK IME). */
  readonly getDeferDelayMs?: () => number;
  readonly onDispose?: () => void;
  readonly initialDelayMs?: number;
  readonly stepGapMs?: number;
  readonly idleTimeoutMs?: number;
  readonly idleFallbackDelayMs?: number;
  readonly scheduleIdle?: (cb: () => void, timeoutMs: number, fallbackDelayMs: number) => () => void;
  readonly setTimeoutFn?: typeof setTimeout;
  readonly clearTimeoutFn?: typeof clearTimeout;
}

/**
 * Account-scoped universal surface prewarm coordinator.
 *
 * Guarantees:
 * - Works from ANY landing surface (`home` or any subpage) without slowing
 *   initial render of the current surface.
 * - Never prewarms the active surface or any surface already mounted in this
 *   account session.
 * - Deduplicates concurrent `idle`, `hover`, and `pointerdown` prewarms for the
 *   same surface and retries cleanly if an attempt rejects.
 * - Strictly enforces authenticated + visible guards and immediately cancels
 *   pending work and invalidates caches on logout, account switch, or dispose.
 */
export class WorkbenchSurfacePrewarmer {
  private overlaysLoaded = false;
  private readonly mountedSurfaces = new Set<WorkbenchSurface>();
  private readonly completedSurfaces = new Set<WorkbenchSurface>();
  private readonly inFlight = new Map<WorkbenchSurface, Promise<boolean>>();
  private activeSurface: WorkbenchSurface;
  private idleHandle: IdlePreloadQueueHandle | null = null;
  private disposed = false;
  private readonly options: WorkbenchSurfacePrewarmerOptions;
  private readonly releasePoolCleared: () => void;
  private readonly releaseAbort: () => void;

  constructor(options: WorkbenchSurfacePrewarmerOptions) {
    this.options = options;
    this.activeSurface = options.initialSurface;
    this.mountedSurfaces.add(options.initialSurface);

    this.releasePoolCleared = onBootPrefetchPoolCleared(() => {
      this.dispose();
    });

    if (options.signal.aborted) {
      this.releaseAbort = () => {};
      this.dispose();
    } else {
      const onAbort = () => this.dispose();
      options.signal.addEventListener("abort", onAbort, { once: true });
      this.releaseAbort = () => options.signal.removeEventListener("abort", onAbort);
    }
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  get currentSurface(): WorkbenchSurface {
    return this.activeSurface;
  }

  isMounted(surface: WorkbenchSurface): boolean {
    return this.mountedSurfaces.has(surface);
  }

  private isAuthenticated(): boolean {
    if (this.disposed || this.options.signal.aborted) return false;
    if (this.options.isAuthenticated) return this.options.isAuthenticated();
    return (
      Boolean(this.options.accountId) &&
      getBootPrefetchConfirmedAccountId() === this.options.accountId
    );
  }

  private isVisible(): boolean {
    if (this.options.isVisible) return this.options.isVisible();
    if (typeof document === "undefined") return true;
    return document.visibilityState === "visible";
  }

  private shouldSkipBackground(): boolean {
    return (this.options.shouldSkipBackground ?? shouldSkipBackgroundPreload)();
  }

  private isAlreadyWarm(surface: WorkbenchSurface): boolean {
    if (this.options.isSurfaceWarm) {
      return this.options.isSurfaceWarm(surface);
    }
    return this.completedSurfaces.has(surface);
  }

  /** Marks `surface` as the active mounted surface and cancels any active idle queue. */
  markActiveSurface(surface: WorkbenchSurface): void {
    if (this.disposed) return;
    const changed = this.activeSurface !== surface;
    this.activeSurface = surface;
    this.mountedSurfaces.add(surface);
    if (changed) {
      this.cancelIdle();
    }
  }

  /**
   * Immediately prewarms a sidebar target on hover, focus, or pointerdown.
   * Deduplicated against idle and concurrent intent triggers.
   *
   * Returns `true` only when the target is actually warm (already mounted,
   * already warm, or successfully prewarmed). Returns `false` when skipped
   * (unauthenticated, hidden, disposed) or when prewarm fails/partially fails
   * so callers such as `NavigationPreloadController` do not falsely lock out
   * subsequent retries.
   */
  prewarmIntent(
    surface: WorkbenchSurface,
    intent: Exclude<SurfacePrewarmIntent, "idle">,
  ): Promise<boolean> {
    if (!this.isAuthenticated() || !this.isVisible()) {
      return Promise.resolve(false);
    }
    if (surface === this.activeSurface || this.mountedSurfaces.has(surface)) {
      return Promise.resolve(true);
    }
    if (this.isAlreadyWarm(surface)) {
      return Promise.resolve(true);
    }
    return this.runSurfacePrewarm(surface, intent);
  }

  /**
   * Schedules low-concurrency staggered idle prewarming for all remaining
   * unmounted surfaces after the active surface has settled.
   */
  scheduleIdlePrewarm(): boolean {
    this.cancelIdle();
    if (
      !this.isAuthenticated() ||
      !this.isVisible() ||
      this.shouldSkipBackground()
    ) {
      return false;
    }

    const targets: (WorkbenchSurface | "overlays")[] = buildIdleSurfacePrewarmOrder(
      this.activeSurface,
      this.mountedSurfaces,
      (surface) => this.isAlreadyWarm(surface),
    );
    const preloadOverlays = this.options.preloadOverlays;
    if (preloadOverlays && !this.overlaysLoaded) {
      targets.splice(targets[0] === "home" ? 1 : 0, 0, "overlays");
    }
    if (targets.length === 0) return false;

    this.idleHandle = startIdlePreloadQueue({
      items: targets,
      maxConcurrent: 1,
      maxItems: targets.length,
      initialDelayMs: this.options.initialDelayMs ?? 400,
      stepGapMs: this.options.stepGapMs ?? 350,
      idleTimeoutMs: this.options.idleTimeoutMs ?? 2000,
      idleFallbackDelayMs: this.options.idleFallbackDelayMs ?? 250,
      signal: this.options.signal,
      scheduleIdle: this.options.scheduleIdle,
      setTimeoutFn: this.options.setTimeoutFn,
      clearTimeoutFn: this.options.clearTimeoutFn,
      shouldSkip: () =>
        !this.isAuthenticated() ||
        !this.isVisible() ||
        this.shouldSkipBackground(),
      shouldSkipItem: (surface) =>
        surface !== "overlays" && !this.canPrewarmTarget(surface, "idle"),
      getDeferDelayMs: this.options.getDeferDelayMs,
      run: (surface) => {
        if (surface === "overlays") {
          return preloadOverlays?.().then(() => {
            this.overlaysLoaded = true;
          });
        }
        if (!this.canPrewarmTarget(surface, "idle")) {
          return Promise.resolve();
        }
        return this.runSurfacePrewarm(surface, "idle").then(() => undefined);
      },
    });
    return true;
  }

  cancelIdle(): void {
    if (!this.idleHandle) return;
    this.idleHandle.cancel();
    this.idleHandle = null;
  }

  private canPrewarmTarget(
    surface: WorkbenchSurface,
    intent: SurfacePrewarmIntent,
  ): boolean {
    if (!this.isAuthenticated() || !this.isVisible()) return false;
    if (intent === "idle" && this.shouldSkipBackground()) return false;
    if (surface === this.activeSurface || this.mountedSurfaces.has(surface)) {
      return false;
    }
    if (this.isAlreadyWarm(surface)) return false;
    return true;
  }

  private runSurfacePrewarm(
    surface: WorkbenchSurface,
    intent: SurfacePrewarmIntent,
  ): Promise<boolean> {
    const existing = this.inFlight.get(surface);
    if (existing) return existing;

    let result: Promise<boolean | void> | boolean | void;
    try {
      result = this.options.prewarmSurface(surface, intent);
    } catch {
      return Promise.resolve(false);
    }

    const tracked = Promise.resolve(result).then(
      (outcome) => {
        if (this.inFlight.get(surface) === tracked) {
          this.inFlight.delete(surface);
        }
        if (!this.isAuthenticated() || outcome === false) {
          return false;
        }
        const warmed = this.options.isSurfaceWarm
          ? this.options.isSurfaceWarm(surface)
          : true;
        if (warmed) {
          this.completedSurfaces.add(surface);
        }
        return warmed;
      },
      () => {
        if (this.inFlight.get(surface) === tracked) {
          this.inFlight.delete(surface);
        }
        return false;
      },
    );
    this.inFlight.set(surface, tracked);
    return tracked;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelIdle();
    this.releasePoolCleared();
    this.releaseAbort();
    this.completedSurfaces.clear();
    this.inFlight.clear();
    this.options.onDispose?.();
  }
}
