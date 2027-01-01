import { attributionProperties, readAttribution } from "@dokod/telemetry";
import { readPaymentReturn, resolveBootTarget, taskTranscriptTarget } from "../../host/workbench-location.ts";
import { peekWebConfig } from "../webConfig.ts";
import { createWebAnalytics } from "./analytics.ts";
import { createTelemetryGuard, readRuntimeTelemetryConfig } from "./guard.ts";
import { followBoot } from "./reporters/boot/bootReport.ts";
import type { BootSurface } from "./reporters/boot/pageTimings.ts";
import { createHttpTelemetry } from "./reporters/http.ts";
import { startRuntimeStability } from "./reporters/stability.ts";
import { createSurfaceNavTracker } from "./reporters/surfaceNav.ts";
import { startWebVitals } from "./reporters/vitals.ts";
import { receiveTelemetrySignals, type PageStart } from "./signals.ts";

/**
 * The page this address opens; null for payment returns and authorization callbacks, which open none.
 * The startup report script in `index.html` applies the same rules.
 */
export function bootSurface(pathname: string, search: string): BootSurface | null {
  if (readPaymentReturn(pathname, search)) return null;
  if (taskTranscriptTarget(pathname, search) !== null) return "task_transcript";
  return resolveBootTarget(pathname, search).surface;
}

/** Reports this page's startup, runtime vitals/stability, and who it belongs to. Loaded on demand, only where DataFinder is configured. */
export function startWebTelemetry(page: PageStart): void {
  const { pathname, search, entryUrl } = page;
  const analytics = createWebAnalytics({ webBuild: new URL(entryUrl).pathname.split("/").pop() ?? "" });
  const surface = bootSurface(pathname, search);
  const config = readRuntimeTelemetryConfig(peekWebConfig());
  const guard = createTelemetryGuard();
  let currentSurface: string = surface ?? "unknown";
  let postBoot = surface === null;

  // Only the visit says where it came from: later events of the visit name their own entry point.
  const visit = attributionProperties(readAttribution(new URL(search, window.location.origin).href, document.referrer));
  const boot = surface
    ? followBoot(surface, page, (properties) => {
        postBoot = true;
        analytics.track("dokod.web.boot", { ...visit, ...properties });
      })
    : null;

  const disposers: (() => void)[] = [];
  const track = (name: string, properties: Parameters<typeof analytics.track>[1]) => analytics.track(name, properties);

  // Register vitals BEFORE `analytics.flushOnLeave()` so its hidden/pagehide event enters the final keepalive batch.
  if (config.runtimeEnabled && surface) {
    disposers.push(
      startWebVitals({
        eventName: "dokod.web.vitals",
        scopeProperties: { surface },
        report: track,
        guard,
      }),
    );
  }

  const surfaceNav = config.runtimeEnabled ? createSurfaceNavTracker({ report: track, guard }) : null;
  if (surfaceNav) disposers.push(() => surfaceNav.dispose());

  const httpTelemetry = config.runtimeEnabled
    ? createHttpTelemetry({ report: track, guard, config, getSurface: () => currentSurface })
    : null;

  const stability = config.runtimeEnabled
    ? startRuntimeStability({
        eventPrefix: "dokod.web",
        report: track,
        guard,
        getScopeProperties: () => ({ surface: currentSurface }),
        isPostBoot: () => postBoot,
      })
    : null;
  if (stability) disposers.push(() => stability.dispose());

  analytics.flushOnLeave();
  let identified = false;

  receiveTelemetrySignals(
    (signal) => {
      if (signal.name === "event") return analytics.track(signal.detail.name, signal.detail.properties);
      if (signal.name === "surface_transition") {
        currentSurface = signal.detail.to;
      }
      if (signal.name === "runtime_error") {
        stability?.handleRuntimeError(signal.detail);
        return;
      }
      if (signal.name === "asset_error") {
        stability?.handleAssetError(signal.detail);
        return;
      }
      if (signal.name === "http_observation") {
        httpTelemetry?.(signal.detail);
        return;
      }

      // First: a startup still waiting to be reported belongs to whoever opened the page.
      boot?.(signal);
      surfaceNav?.handleSignal(signal);

      if (signal.name === "identity") {
        identified = true;
        if (signal.detail === null) analytics.identify("signed_out");
        else analytics.identify("signed_in", signal.detail);
      } else if (signal.name === "failed" && !identified) {
        analytics.identify("unknown");
      }
    },
    () => {
      for (const dispose of disposers) dispose();
      disposers.length = 0;
    },
  );
}
