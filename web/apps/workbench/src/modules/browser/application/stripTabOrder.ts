import { proxy } from "valtio/vanilla";

import type { DesktopBrowserTabSummary } from "../contract.ts";

const STORAGE_KEY = "dokod:browser-strip-order";
const MAX_STORED_KEYS = 200;

interface StripOrderStore {
  /**
   * Unified tab order across local and cloud browser tabs (`local:<tabId>` / `cloud:<contextId>:<tabId>`).
   * Newly opened tabs are always appended at the end regardless of source or opener.
   */
  order: string[];
}

export function stripTabKey(tab: Pick<DesktopBrowserTabSummary, "tabId" | "cloudContextId">): string {
  return tab.cloudContextId ? `cloud:${tab.cloudContextId}:${tab.tabId}` : `local:${tab.tabId}`;
}

function isLocalKey(key: string): boolean {
  return key.startsWith("local:");
}

function isCloudKey(key: string): boolean {
  return key.startsWith("cloud:");
}

function loadStoredOrder(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (typeof item === "string" && (isLocalKey(item) || isCloudKey(item)) && !seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
    return out.slice(-MAX_STORED_KEYS);
  } catch {
    return [];
  }
}

function saveStoredOrder(order: readonly string[]): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(order.slice(-MAX_STORED_KEYS)));
  } catch {
    // Ignore storage quota or restricted storage failures.
  }
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function commitOrder(next: string[]): void {
  if (arraysEqual(stripOrderStore.order, next)) return;
  stripOrderStore.order = next;
  saveStoredOrder(next);
}

export const stripOrderStore = proxy<StripOrderStore>({ order: loadStoredOrder() });

/**
 * Projects `localTabs` and `cloudTabs` into a single unified strip order:
 * known tabs keep their recorded order; any newly seen tab appends at the end.
 */
export function orderBrowserStripTabs(
  localTabs: readonly DesktopBrowserTabSummary[],
  cloudTabs: readonly DesktopBrowserTabSummary[],
  order: readonly string[],
): readonly DesktopBrowserTabSummary[] {
  if (order.length === 0) {
    return [...localTabs, ...cloudTabs];
  }

  const byKey = new Map<string, DesktopBrowserTabSummary>();
  for (const tab of localTabs) byKey.set(stripTabKey(tab), tab);
  for (const tab of cloudTabs) byKey.set(stripTabKey(tab), tab);

  const result: DesktopBrowserTabSummary[] = [];
  const placed = new Set<string>();
  for (const key of order) {
    if (placed.has(key)) continue;
    const tab = byKey.get(key);
    if (!tab) continue;
    result.push(tab);
    placed.add(key);
  }

  for (const tab of localTabs) {
    const key = stripTabKey(tab);
    if (placed.has(key)) continue;
    result.push(tab);
    placed.add(key);
  }

  for (const tab of cloudTabs) {
    const key = stripTabKey(tab);
    if (placed.has(key)) continue;
    result.push(tab);
    placed.add(key);
  }

  return result;
}

/**
 * Records all open local tabs, pruning closed local tabs while leaving cloud keys intact. Takes the tabs
 * that the strip hides too: a private tab between two owners must not lose its place.
 */
export function syncLocalStripTabOrder(localTabs: readonly DesktopBrowserTabSummary[]): void {
  const liveLocal = new Set(localTabs.map(stripTabKey));
  const next: string[] = [];
  const seen = new Set<string>();
  for (const key of stripOrderStore.order) {
    if (seen.has(key)) continue;
    if (isLocalKey(key) && !liveLocal.has(key)) continue;
    next.push(key);
    seen.add(key);
  }
  for (const tab of localTabs) {
    const key = stripTabKey(tab);
    if (seen.has(key)) continue;
    next.push(key);
    seen.add(key);
  }
  commitOrder(next);
}

/**
 * Records all open cloud tabs, hidden ones too. Closed cloud tabs are pruned only when
 * `pruneMissing` is true (e.g. cloud browser is running), so paused/loading states
 * keep their recorded positions across page refreshes.
 */
export function syncCloudStripTabOrder(
  cloudTabs: readonly DesktopBrowserTabSummary[],
  pruneMissing: boolean,
): void {
  const liveCloud = new Set(cloudTabs.map(stripTabKey));
  const next: string[] = [];
  const seen = new Set<string>();
  for (const key of stripOrderStore.order) {
    if (seen.has(key)) continue;
    if (pruneMissing && isCloudKey(key) && !liveCloud.has(key)) continue;
    next.push(key);
    seen.add(key);
  }
  for (const tab of cloudTabs) {
    const key = stripTabKey(tab);
    if (seen.has(key)) continue;
    next.push(key);
    seen.add(key);
  }
  commitOrder(next);
}

/** Appends any live tabs not yet tracked in `stripOrderStore` without pruning unloaded sources. */
export function recordStripTabs(
  localTabs: readonly DesktopBrowserTabSummary[],
  cloudTabs: readonly DesktopBrowserTabSummary[],
): void {
  const next = [...stripOrderStore.order];
  const seen = new Set(next);
  let changed = false;
  for (const tab of localTabs) {
    const key = stripTabKey(tab);
    if (seen.has(key)) continue;
    next.push(key);
    seen.add(key);
    changed = true;
  }
  for (const tab of cloudTabs) {
    const key = stripTabKey(tab);
    if (seen.has(key)) continue;
    next.push(key);
    seen.add(key);
    changed = true;
  }
  if (changed) commitOrder(next);
}

/**
 * Moves `fromTab` to `toTab`'s slot in the unified strip order (works across local and cloud tabs)
 * and syncs the relative local tab order to the desktop shell when it changed.
 */
export function moveBrowserStripTab(
  fromTab: DesktopBrowserTabSummary,
  toTab: DesktopBrowserTabSummary,
  visibleTabs: readonly DesktopBrowserTabSummary[],
  reorderLocalTabs?: (orderedTabIds: readonly string[]) => Promise<boolean> | void,
): void {
  const fromKey = stripTabKey(fromTab);
  const toKey = stripTabKey(toTab);
  if (fromKey === toKey) return;

  const next = [...stripOrderStore.order];
  const seen = new Set(next);
  for (const tab of visibleTabs) {
    const key = stripTabKey(tab);
    if (!seen.has(key)) {
      next.push(key);
      seen.add(key);
    }
  }

  const fromIdx = next.indexOf(fromKey);
  const toIdx = next.indexOf(toKey);
  if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;

  const liveLocalKeys = new Set(
    visibleTabs.filter((tab) => !tab.cloudContextId).map((tab) => stripTabKey(tab)),
  );
  const prevLocalIds = next
    .filter((key) => liveLocalKeys.has(key))
    .map((key) => key.slice("local:".length));

  const [moved] = next.splice(fromIdx, 1);
  if (!moved) return;
  next.splice(toIdx, 0, moved);
  commitOrder(next);

  if (reorderLocalTabs && liveLocalKeys.size >= 2) {
    const nextLocalIds = next
      .filter((key) => liveLocalKeys.has(key))
      .map((key) => key.slice("local:".length));
    if (!arraysEqual(prevLocalIds, nextLocalIds)) {
      void reorderLocalTabs(nextLocalIds);
    }
  }
}
