import { useEffect } from "react";

import { usePaneSnapshot, usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import {
  getDesktopBrowserMonitorStore,
  isMonitorAttachedTo,
  retainDesktopBrowserMonitor,
} from "../application/desktopBrowserMonitor";
import {
  desktopBrowserBridge,
  type DesktopBrowserTabsSnapshot,
} from "../contract";

/**
 * The shell's tabs, backed by the shared monitor subscription so switching
 * between local and cloud panels never flashes an empty tab strip on frame #1.
 * Automatically freezes subscriptions while inside a collapsed keep-alive pane.
 */
export function useDesktopBrowserTabs(): DesktopBrowserTabsSnapshot | null {
  const bridge = desktopBrowserBridge();
  const visible = usePaneVisibility();
  const monitor = usePaneSnapshot(getDesktopBrowserMonitorStore());
  useEffect(() => {
    if (!bridge || !visible) return undefined;
    return retainDesktopBrowserMonitor();
  }, [bridge, visible]);
  if (!bridge || !isMonitorAttachedTo(bridge)) return null;
  return monitor.snapshot;
}
