import { proxy } from "valtio/vanilla";

import {
  desktopBrowserBridge,
  type DesktopBrowserAgentActivityEvent,
  type DesktopBrowserPanelBridge,
  type DesktopBrowserTabsSnapshot,
} from "../contract.ts";
import { syncLocalStripTabOrder } from "./stripTabOrder.ts";

export interface DesktopBrowserMonitorStore {
  snapshot: DesktopBrowserTabsSnapshot | null;
  activity: DesktopBrowserAgentActivityEvent | null;
  thumbnails: Record<string, string>;
}

const monitorStore = proxy<DesktopBrowserMonitorStore>({
  snapshot: null,
  activity: null,
  thumbnails: {},
});

let retainCount = 0;
let stopListening: (() => void) | null = null;
let attachedBridge: DesktopBrowserPanelBridge | null = null;
let refreshInFlight = false;

function pruneClosedTabThumbnails(snapshot: DesktopBrowserTabsSnapshot | null): void {
  if (!snapshot) {
    for (const key of Object.keys(monitorStore.thumbnails)) {
      delete monitorStore.thumbnails[key];
    }
    return;
  }
  const liveIds = new Set(snapshot.tabs.map((tab) => tab.tabId));
  for (const key of Object.keys(monitorStore.thumbnails)) {
    if (!liveIds.has(key)) {
      delete monitorStore.thumbnails[key];
    }
  }
}

function clearMonitorState(): void {
  monitorStore.snapshot = null;
  monitorStore.activity = null;
  for (const key of Object.keys(monitorStore.thumbnails)) {
    delete monitorStore.thumbnails[key];
  }
}

function attachBridgeListeners(bridge: DesktopBrowserPanelBridge | null): void {
  stopListening?.();
  stopListening = null;
  attachedBridge = bridge;
  if (!bridge) {
    clearMonitorState();
    return;
  }
  let active = true;

  void bridge.tabsState?.().then((snapshot) => {
    if (!active || !snapshot) return;
    monitorStore.snapshot = snapshot;
    syncLocalStripTabOrder(snapshot.tabs);
    pruneClosedTabThumbnails(snapshot);
  }).catch(() => undefined);

  const unsubTabs = bridge.onTabsState?.((snapshot) => {
    if (!active) return;
    monitorStore.snapshot = snapshot;
    syncLocalStripTabOrder(snapshot.tabs);
    pruneClosedTabThumbnails(snapshot);
  });

  const unsubActivity = bridge.onAgentActivity?.((event) => {
    if (!active) return;
    monitorStore.activity = event.activeCount > 0 ? event : null;
  });

  stopListening = () => {
    active = false;
    unsubTabs?.();
    unsubActivity?.();
  };
}

/**
 * Retains the shared desktop browser status subscription so every workbench
 * consumer (orb, handoff notices, desktop/cloud browser panels) shares one IPC
 * listener and sees the current tabs immediately on mount without a blank-strip jump.
 */
export function retainDesktopBrowserMonitor(): () => void {
  const bridge = desktopBrowserBridge();
  retainCount += 1;
  if (retainCount === 1 || bridge !== attachedBridge) {
    if (bridge !== attachedBridge) clearMonitorState();
    attachBridgeListeners(bridge);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    retainCount = Math.max(0, retainCount - 1);
    if (retainCount === 0) {
      stopListening?.();
      stopListening = null;
      attachedBridge = null;
    }
  };
}

/** Whether the shared monitor is currently attached to `bridge`. */
export function isMonitorAttachedTo(bridge: DesktopBrowserPanelBridge | null): boolean {
  return bridge !== null && attachedBridge === bridge;
}

export function getDesktopBrowserMonitorStore(): DesktopBrowserMonitorStore {
  return monitorStore;
}

/**
 * Fetches JPEG thumbnails for the requested tabs on demand (e.g. when the user
 * hovers the orb popover). Overlapping calls are coalesced so hover polling
 * never stacks IPC requests.
 */
export async function refreshDesktopBrowserThumbnails(
  tabIds: readonly string[],
  options?: { readonly refresh?: boolean },
): Promise<void> {
  const bridge = desktopBrowserBridge();
  if (!bridge?.tabThumbnails || tabIds.length === 0 || refreshInFlight) return;
  refreshInFlight = true;
  try {
    const next = await bridge.tabThumbnails({ tabIds, refresh: options?.refresh === true });
    if (!next || typeof next !== "object") return;
    for (const [tabId, dataUrl] of Object.entries(next)) {
      if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) {
        monitorStore.thumbnails[tabId] = dataUrl;
      }
    }
  } catch {
    // Best-effort preview refresh; retain any previously cached thumbnails.
  } finally {
    refreshInFlight = false;
  }
}

