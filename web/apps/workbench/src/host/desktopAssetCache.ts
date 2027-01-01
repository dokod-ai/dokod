import { signalTelemetry } from "../shared/telemetry/signals.ts";
import { workbenchBase } from "../shared/workbenchBase.ts";
/**
 * The desktop shell keeps the workbench's hashed build assets on disk through a service
 * worker (`asset-cache.js`), so a launch reads its scripts, styles and fonts
 * without the network. The shell offers it (`dokodDesktop.assetCache`) and each deployment
 * can turn it off (`assetCache` in the web config); ordinary browsers never install it.
 */

const assetCacheScript = `${workbenchBase}asset-cache.js`;
const assetCacheScope = "/";
/** Shared with the worker script, which stores every copy under this name. */
export const assetCacheName = "dokod-workbench-assets";

/** The shell's preload object; only this field is ours. */
interface DesktopShellWindow {
  readonly dokodDesktop?: { readonly assetCache?: unknown };
}

export interface DesktopAssetCacheHost {
  readonly window: object;
  /** The deployment's `assetCache` web config value. */
  readonly enabled: boolean;
  readonly serviceWorker: Pick<ServiceWorkerContainer, "register" | "getRegistrations"> | undefined;
  readonly caches: Pick<CacheStorage, "delete"> | undefined;
}

/**
 * Installs the asset cache in a desktop shell that offers it while the deployment enables it.
 * With the deployment's switch off it removes an earlier installation and its copies, so
 * turning the switch off reaches every desktop on its next launch.
 */
export async function syncDesktopAssetCache(host: DesktopAssetCacheHost): Promise<void> {
  if ((host.window as DesktopShellWindow).dokodDesktop?.assetCache !== true || !host.serviceWorker) return;
  if (host.enabled) {
    await host.serviceWorker.register(assetCacheScript, { scope: assetCacheScope, updateViaCache: "none" });
    const registrations = await host.serviceWorker.getRegistrations();
    await Promise.all(
      registrations
        .filter((registration) => {
          const worker = registration.active ?? registration.waiting ?? registration.installing;
          if (worker === null || new URL(worker.scriptURL).pathname !== assetCacheScript) return false;
          const scope = typeof registration.scope === "string" && registration.scope
            ? new URL(registration.scope).pathname
            : "";
          return Boolean(scope) && scope !== assetCacheScope;
        })
        .map((registration) => registration.unregister()),
    );
    return;
  }
  const registrations = await host.serviceWorker.getRegistrations();
  await Promise.all(
    registrations
      .filter((registration) => {
        const worker = registration.active ?? registration.waiting ?? registration.installing;
        return worker !== null && new URL(worker.scriptURL).pathname === assetCacheScript;
      })
      .map((registration) => registration.unregister()),
  );
  await host.caches?.delete(assetCacheName);
}

/**
 * Syncs the asset cache once the page has loaded and gone idle, so installing it (and its
 * precache of the page's own assets) never competes with the first screen.
 */
export function startDesktopAssetCache(enabled: () => boolean): void {
  const run = () => {
    syncDesktopAssetCache({
      window,
      enabled: enabled(),
      serviceWorker: navigator.serviceWorker,
      caches: globalThis.caches,
    }).catch((error: unknown) => {
      signalTelemetry("asset_error", {
        assetKind: "sw",
        url: assetCacheScript,
        outcome: "failed",
        retryCount: 0,
      });
      console.warn("[dokod] Desktop asset cache unavailable:", error);
    });
  };
  const idle = () => {
    if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(run, { timeout: 10_000 });
    else window.setTimeout(run, 2_000);
  };
  if (document.readyState === "complete") idle();
  else window.addEventListener("load", idle, { once: true });
}
