import { lazy, Suspense, type ComponentType, type RefObject } from "react";

import { retryDynamicImport } from "../../../shared/preloadableLazy";
import { useOrbProjection } from "./useOrbProjection";

type OrbModule = typeof import("./DesktopBrowserOrb");

// Without these the workbench goes on: they only tell of tabs and lead to those that the panel shows.
function lazyOrb<Props extends object>(pick: (module: OrbModule) => ComponentType<Props>) {
  return lazy(async (): Promise<{ default: ComponentType<Props> }> => {
    try {
      return { default: pick(await retryDynamicImport(() => import("./DesktopBrowserOrb"))) };
    } catch {
      return { default: () => null };
    }
  });
}

const LazyOrb = lazyOrb((module) => module.DesktopBrowserOrb);
const LazyDesk = lazyOrb((module) => module.BrowserDesk);
const LazyPreview = lazyOrb((module) => module.BrowserActivityPreview);

/** Whether there are tabs that the orb should show. */
export function useDesktopBrowserOrbActive(): boolean {
  return useOrbProjection().totalCount > 0;
}

/** The orb, which loads once there is a tab for it. */
export function DesktopBrowserOrb() {
  if (!useDesktopBrowserOrbActive()) return null;
  return (
    <Suspense fallback={null}>
      <LazyOrb />
    </Suspense>
  );
}

/** The small browser of the cat as an entry, which loads once there is a tab for it. */
export function BrowserDesk() {
  if (!useDesktopBrowserOrbActive()) return null;
  return (
    <Suspense fallback={null}>
      <LazyDesk />
    </Suspense>
  );
}

/** What Agents do in the browser, shown while the pointer is on `anchor`. */
export function BrowserActivityPreview({ anchor }: { readonly anchor: RefObject<HTMLElement | null> }) {
  return (
    <Suspense fallback={null}>
      <LazyPreview anchor={anchor} />
    </Suspense>
  );
}
