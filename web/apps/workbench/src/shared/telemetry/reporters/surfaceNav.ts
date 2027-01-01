import { normalizeTelemetryCode, type TelemetryProperties } from "@dokod/telemetry";
import type { TelemetryGuard } from "../guard.ts";
import type { TelemetrySignal } from "../signals.ts";

const SURFACE_NAV_TIMEOUT_MS = 30_000;

export interface SurfaceNavOptions {
  readonly report: (name: string, properties: TelemetryProperties) => void;
  readonly guard: TelemetryGuard;
  readonly now?: () => number;
  readonly getResources?: () => readonly PerformanceResourceTiming[];
}

interface PendingTransition {
  readonly from: string;
  readonly to: string;
  readonly startedAt: number;
  wasHidden: boolean;
  sawMount: boolean;
  readonly timer: ReturnType<typeof setTimeout>;
}

function defaultGetResources(): readonly PerformanceResourceTiming[] {
  if (typeof performance === "undefined" || typeof performance.getEntriesByType !== "function") return [];
  return performance.getEntriesByType("resource") as PerformanceResourceTiming[];
}

function extractErrorCode(error: unknown, fallback?: string): string | undefined {
  if (error && typeof error === "object") {
    const { reason, kind, code, name } = error as Record<string, unknown>;
    const found = [reason, kind, code, name].map(normalizeTelemetryCode).find(Boolean);
    if (found) return found;
  }
  return normalizeTelemetryCode(fallback);
}

/**
 * Tracks SPA surface-to-surface transitions after initial cold boot (`dokod.web.surface_nav`),
 * distinguishing cold lazy-chunk loads from warm keep-alive pane switches.
 */
export function createSurfaceNavTracker(options: SurfaceNavOptions): {
  handleSignal(signal: TelemetrySignal): void;
  dispose(): void;
} {
  const { report, guard } = options;
  const now = options.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  const getResources = options.getResources ?? defaultGetResources;

  let pending: PendingTransition | null = null;
  let disposed = false;

  const onVisibilityChange = () => {
    if (pending && typeof document !== "undefined" && document.visibilityState === "hidden") {
      pending.wasHidden = true;
    }
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }

  const finish = (
    outcome: "ready" | "error" | "abandoned" | "timeout",
    at: number,
    errorCode?: string,
  ) => {
    const current = pending;
    if (!current) return;
    pending = null;
    clearTimeout(current.timer);

    if (!guard.consumeBudget("surface_nav")) return;

    const durationMs = Math.max(0, Math.round(at - current.startedAt));
    const resources = getResources().filter((item) => {
      if (item.startTime < current.startedAt || item.responseEnd <= 0 || item.responseEnd > at) return false;
      try {
        const { pathname } = new URL(item.name);
        return /\.(?:js|css)$/i.test(pathname);
      } catch {
        return false;
      }
    });
    const chunkLoaded = resources.length > 0;
    const assetsMs = chunkLoaded
      ? Math.max(0, Math.round(Math.max(...resources.map((item) => item.responseEnd)) - current.startedAt))
      : undefined;
    const warmMount = !current.sawMount && !chunkLoaded;

    report("dokod.web.surface_nav", {
      from_surface: current.from,
      to_surface: current.to,
      outcome,
      duration_ms: durationMs,
      assets_ms: assetsMs,
      chunk_loaded: chunkLoaded,
      warm_mount: warmMount,
      was_hidden: current.wasHidden,
      error_code: outcome === "error" ? errorCode : undefined,
    });
  };

  return {
    handleSignal(signal) {
      if (disposed) return;
      switch (signal.name) {
        case "surface_transition": {
          if (pending) finish("abandoned", signal.at);
          const timer = setTimeout(() => {
            finish("timeout", now());
          }, SURFACE_NAV_TIMEOUT_MS);
          pending = {
            from: signal.detail.from,
            to: signal.detail.to,
            startedAt: signal.at,
            wasHidden: typeof document !== "undefined" && document.visibilityState === "hidden",
            sawMount: false,
            timer,
          };
          return;
        }
        case "page_mount_ms":
          if (pending) pending.sawMount = true;
          return;
        case "content_ms":
          if (pending) finish("ready", signal.at);
          return;
        case "failed":
          if (pending && (signal.detail.stage === "surface_load" || signal.detail.stage === "surface_data")) {
            finish("error", signal.at, extractErrorCode(signal.detail.error, signal.detail.stage));
          }
          return;
        case "left":
          if (pending) finish("abandoned", signal.at);
          return;
      }
    },

    dispose() {
      disposed = true;
      if (pending) {
        clearTimeout(pending.timer);
        pending = null;
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    },
  };
}
