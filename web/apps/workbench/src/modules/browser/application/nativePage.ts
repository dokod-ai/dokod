import type { CSSProperties } from "react";

import type { DesktopBrowserPanelBridge } from "../contract.ts";

/** A panel, known by the element that the native page covers. */
export interface NativePagePanel {
  readonly current: Element | null;
}

/**
 * The panel that shows the native page. Each conversation keeps a panel of its
 * own, and all of them share that one page, so a panel that leaves must not hide
 * the page of the one that has just taken its place.
 */
let shownBy: NativePagePanel | null = null;

export function claimNativePage(panel: NativePagePanel): void {
  shownBy = panel;
}

export function showNativePage(
  bridge: DesktopBrowserPanelBridge | null,
  panel: NativePagePanel,
  visible: boolean,
): void {
  if (!visible && shownBy !== null && shownBy !== panel) return;
  shownBy = visible ? panel : null;
  bridge?.setVisible(visible);
}

type PageCorner = Pick<DOMRect, "left" | "top">;

/** Where the native page is, which paints above everything the workbench draws there. */
export function nativePageRect(): PageCorner | null {
  return shownBy?.current?.getBoundingClientRect() ?? null;
}

/** The widest a toast gets, with its margins. */
const TOAST_SPACE = 472;

/** The top offset of the workbench's toaster. */
const TOASTER_TOP = 60;

/** Moves a toast off the native page: beside it, or above it when there is no room beside. */
export function clearOfNativePage(page: PageCorner | null, windowWidth: number): CSSProperties {
  if (!page) return {};
  if (page.left >= TOAST_SPACE) return { translate: `${(page.left - windowWidth) / 2}px 0` };
  // Above the page is the panel's top bar, which drags the window.
  const style = { translate: `0 calc(${page.top - TOASTER_TOP}px - 100%)`, WebkitAppRegion: "no-drag" };
  return style;
}
