import type { SurfaceAssetManifest } from "./surfaceAssetPrefetch.ts";
import { createElement, lazy, type ComponentProps, type ComponentType } from "react";
import {
  installCssChunkFailureTracker,
  recordFailedStylesheetFromError,
  recoverFailedStylesheets,
} from "./cssChunkRecovery.ts";
import { signalTelemetry } from "./telemetry/signals.ts";

const failedByLoader = new WeakMap<() => Promise<unknown>, Set<string>>();
const LAZY_RETRY_DELAYS_MS = [250, 750] as const;
const UNSEEN_FAILURE_RESET_MS = 2_000;
// The browser hands one error object to simultaneous imports of the same file.
const resetsByError = new WeakMap<object, Array<() => void>>();

/**
 * Lets a component whose load failed load again on its next render. An error
 * boundary calls this once it shows `error`: any earlier, the render that
 * should surface the failure would start another load instead.
 */
export function allowReloadAfter(error: unknown): void {
  if (error instanceof Object) resetsByError.get(error)?.forEach((reset) => reset());
}

export function isLazyLoadFailure(error: unknown): boolean {
  return error instanceof Object && resetsByError.has(error);
}

const FAILED_MODULE_URL_RE = /(?:dynamically imported module|module script)[^h]*(https?:\/\/[^\s'"]+)/i;

function extractFailedModuleUrl(error: unknown): string | null {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return FAILED_MODULE_URL_RE.exec(message)?.[1] ?? null;
}

/**
 * Retries transient dynamic-import failures (flaky network / proxy hiccups)
 * with short backoff before surfacing the error to the surrounding boundary.
 * Also tracks and recovers failed CSS chunk stylesheets so retrying after a
 * CSS preload failure never resolves into an unstyled surface.
 */
export async function retryDynamicImport<T>(
  loader: () => Promise<T>,
  surface?: keyof SurfaceAssetManifest,
): Promise<T> {
  installCssChunkFailureTracker();
  // Include shared chunks Vite may skip on this target after another
  // surface failed. Non-manifest imports retain their own errors on retry.
  const dependencies = failedByLoader.get(loader) ?? new Set<string>();
  if (surface && typeof window !== "undefined") {
    for (const url of window.__dokodSurfaceAssets?.[surface]?.css ?? []) dependencies.add(url);
  }
  let lastError: unknown;
  let lastFailedCssUrl: string | null = null;
  let lastFailedModuleUrl: string | null = null;
  const fallbackUrl = () => {
    const origin = typeof window !== "undefined" ? window.location?.origin ?? "" : "";
    const path = surface ? `/surface/${surface}` : "/assets/lazy-chunk";
    return origin ? `${origin}${path}` : path;
  };
  for (let attempt = 0; attempt <= LAZY_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      await recoverFailedStylesheets(dependencies, { report: false });
      const loaded = await loader();
      await recoverFailedStylesheets(dependencies, { report: false });
      failedByLoader.delete(loader);
      if (attempt > 0) {
        signalTelemetry("asset_error", {
          assetKind: lastFailedCssUrl ? "css_chunk" : "js_chunk",
          url: lastFailedCssUrl ?? lastFailedModuleUrl ?? fallbackUrl(),
          outcome: "recovered",
          retryCount: attempt,
        });
      }
      return loaded;
    } catch (error) {
      const url = recordFailedStylesheetFromError(error);
      if (url) {
        lastFailedCssUrl = url;
        dependencies.add(url);
        failedByLoader.set(loader, dependencies);
      } else {
        lastFailedModuleUrl ??= extractFailedModuleUrl(error);
      }
      lastError = error;
      if (attempt >= LAZY_RETRY_DELAYS_MS.length) break;
      const delayMs = LAZY_RETRY_DELAYS_MS[attempt]!;
      await new Promise<void>((resolve) => {
        setTimeout(resolve, delayMs);
      });
    }
  }
  signalTelemetry("asset_error", {
    assetKind: lastFailedCssUrl ? "css_chunk" : "js_chunk",
    url: lastFailedCssUrl ?? lastFailedModuleUrl ?? fallbackUrl(),
    outcome: "failed",
    retryCount: LAZY_RETRY_DELAYS_MS.length,
  });
  throw lastError;
}

/**
 * Wraps a dynamically imported component so calling `preload()` caches the
 * resolved component reference. Once preloaded, rendering `Component` is
 * synchronous and never trips a surrounding `<Suspense>` fallback skeleton.
 *
 * A load that still fails after its retries is thrown to the nearest error
 * boundary, so every use needs one that covers no more than this component.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function preloadableLazy<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
  surface?: keyof SurfaceAssetManifest,
): {
  Component: ComponentType<ComponentProps<T>>;
  preload: () => Promise<void>;
} {
  let resolved: T | null = null;
  let request: Promise<{ default: T }> | null = null;

  const load = (): Promise<{ default: T }> => {
    request ??= retryDynamicImport(loader, surface).then(
      (mod) => {
        resolved = mod.default;
        return mod;
      },
      (error) => {
        request = null;
        if (error instanceof Object) {
          resetsByError.set(error, [...(resetsByError.get(error) ?? []), reset]);
        }
        // A place that closed while loading never shows the error, so no boundary resets for it.
        setTimeout(reset, UNSEEN_FAILURE_RESET_MS);
        throw error;
      },
    );
    return request;
  };

  let Lazy = lazy(load);
  const reset = () => {
    Lazy = lazy(load);
  };

  function PreloadableLazy(props: ComponentProps<T>) {
    if (resolved) return createElement(resolved, props);
    return createElement(Lazy, props);
  }

  return {
    Component: PreloadableLazy,
    preload: () => {
      if (!request) reset();
      return load().then(() => undefined);
    },
  };
}
