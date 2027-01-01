import { signalTelemetry } from "./telemetry/signals.ts";

const FAILED_CSS_ERROR_RE = /unable to preload css for\s+([^\s'"]+)/i;

const failedStylesheetUrls = new Set<string>();
const recovering = new Map<string, Promise<void>>();
let listenerInstalled = false;

function normalizeStylesheetHref(rawHref: string): string {
  if (!rawHref) return "";
  if (typeof window === "undefined") return rawHref;
  try {
    return new URL(rawHref, window.location.href).href;
  } catch {
    return rawHref;
  }
}

function isStylesheetLink(target: EventTarget | null): target is HTMLLinkElement {
  return (
    typeof HTMLLinkElement !== "undefined" &&
    target instanceof HTMLLinkElement &&
    target.rel.toLowerCase() === "stylesheet"
  );
}

/**
 * Extracts a failed CSS asset URL from Vite's `__vitePreload` error message
 * (`Unable to preload CSS for <href>`), if present.
 */
export function extractFailedCssUrl(error: unknown): string | null {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  const match = FAILED_CSS_ERROR_RE.exec(message);
  if (!match?.[1]) return null;
  return normalizeStylesheetHref(match[1]);
}

/**
 * Installs a capture-phase stylesheet error listener so failed CSS chunk loads
 * are tracked even though Vite's internal preload `seen` set remembers the URL
 * and skips re-inserting `<link rel="stylesheet">` on subsequent retries.
 */
export function installCssChunkFailureTracker(): void {
  if (listenerInstalled || typeof document === "undefined") return;
  listenerInstalled = true;
  document.addEventListener(
    "error",
    (event) => {
      if (!isStylesheetLink(event.target)) return;
      const href = normalizeStylesheetHref(
        event.target.href || event.target.getAttribute("href") || "",
      );
      if (href) {
        failedStylesheetUrls.add(href);
      }
    },
    true,
  );
}

export function recordFailedStylesheetFromError(error: unknown): string | null {
  const url = extractFailedCssUrl(error);
  if (url) {
    failedStylesheetUrls.add(url);
  }
  return url;
}

function findStylesheetLinksByHref(href: string): HTMLLinkElement[] {
  if (typeof document === "undefined") return [];
  const links = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'));
  return links.filter((link) => {
    const candidate = normalizeStylesheetHref(link.href || link.getAttribute("href") || "");
    return candidate === href;
  });
}

function reloadSingleStylesheet(href: string, reportTelemetry: boolean): Promise<void> {
  if (typeof document === "undefined" || !document.head) {
    return Promise.resolve();
  }
  // Chromium may retain a non-null sheet on a link that emitted error.
  // Only a successful replacement load can clear a recorded failure.
  let preservedCrossOrigin: string | null = null;
  for (const existing of findStylesheetLinksByHref(href)) {
    if (!preservedCrossOrigin && existing.crossOrigin) {
      preservedCrossOrigin = existing.crossOrigin;
    }
    existing.remove();
  }

  return new Promise<void>((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    if (link.dataset) link.dataset.dokodCssRecovery = "1";
    if (preservedCrossOrigin) {
      link.crossOrigin = preservedCrossOrigin;
    }

    const cleanup = () => {
      link.onload = null;
      link.onerror = null;
    };

    link.onload = () => {
      cleanup();
      // Verify the stylesheet actually parsed/attached before clearing failure state.
      if (link.sheet != null || typeof document.styleSheets === "undefined") {
        failedStylesheetUrls.delete(href);
        if (reportTelemetry) {
          signalTelemetry("asset_error", {
            assetKind: "css_chunk",
            url: href,
            outcome: "recovered",
            retryCount: 1,
          });
        }
        resolve();
        return;
      }
      link.remove();
      failedStylesheetUrls.add(href);
      if (reportTelemetry) {
        signalTelemetry("asset_error", {
          assetKind: "css_chunk",
          url: href,
          outcome: "failed",
          retryCount: 1,
        });
      }
      reject(new Error(`Unable to preload CSS for ${href}`));
    };

    link.onerror = () => {
      cleanup();
      link.remove();
      failedStylesheetUrls.add(href);
      if (reportTelemetry) {
        signalTelemetry("asset_error", {
          assetKind: "css_chunk",
          url: href,
          outcome: "failed",
          retryCount: 1,
        });
      }
      reject(new Error(`Unable to preload CSS for ${href}`));
    };

    document.head.appendChild(link);
  });
}

// Vite remembers even failed preloads. Recover only dependencies of this
// import, sharing a replacement link across targets that need the same URL.
export async function recoverFailedStylesheets(
  dependencies: Iterable<string>,
  options?: { readonly report?: boolean },
): Promise<void> {
  if (!failedStylesheetUrls.size) return;
  const reportTelemetry = options?.report !== false;
  const pending = [];
  for (const raw of dependencies) {
    const href = normalizeStylesheetHref(raw);
    if (!failedStylesheetUrls.has(href)) continue;
    let request = recovering.get(href);
    if (!request) {
      request = reloadSingleStylesheet(href, reportTelemetry).finally(() => recovering.delete(href));
      recovering.set(href, request);
    }
    pending.push(request);
  }
  await Promise.all(pending);
}
