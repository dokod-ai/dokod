import type {
  CompanionSidebarContent,
  CompanionSidebarScopeKey,
} from "../contract";

/** Max heavy preview panels (iframe/PDF/Office) kept mounted across scope switches. */
export const MAX_KEPT_PREVIEW_PANELS = 3;
/** Auto-unmount inactive kept preview panels after 5 minutes idle to release iframe/PDF/Office DOM. */
export const INACTIVE_IDLE_UNMOUNT_MS = 5 * 60_000;

export interface KeptPreviewPanelInput {
  readonly cacheKey: string;
  readonly scopeKey: CompanionSidebarScopeKey;
  readonly content: CompanionSidebarContent;
  readonly canGoBack: boolean;
}

export interface KeptPreviewPanelEntry extends KeptPreviewPanelInput {
  readonly mountSeq: number;
  readonly lastActiveSeq: number;
}

export interface KeptPreviewPanelsState {
  readonly panels: readonly KeptPreviewPanelEntry[];
  readonly idleUnmountedKeys: readonly string[];
}

export function previewCacheKey(
  scopeKey: CompanionSidebarScopeKey,
  content: Pick<CompanionSidebarContent, "kind" | "key">,
): string {
  return `${scopeKey}::${content.kind}:${content.key}`;
}

export function createInitialKeptPreviewPanelsState(
  initialActive: KeptPreviewPanelInput | null,
  visible: boolean,
): KeptPreviewPanelsState {
  if (!visible || !initialActive) {
    return { panels: [], idleUnmountedKeys: [] };
  }
  return {
    panels: [
      {
        ...initialActive,
        mountSeq: 1,
        lastActiveSeq: 1,
      },
    ],
    idleUnmountedKeys: [],
  };
}

export function upsertKeptPreviewPanel(
  list: readonly KeptPreviewPanelEntry[],
  nextEntry: KeptPreviewPanelInput,
): readonly KeptPreviewPanelEntry[] {
  let maxSeq = 0;
  let maxLastActiveSeq = 0;
  let existingIndex = -1;
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i]!;
    if (item.mountSeq > maxSeq) maxSeq = item.mountSeq;
    if (item.lastActiveSeq > maxSeq) maxSeq = item.lastActiveSeq;
    if (item.lastActiveSeq > maxLastActiveSeq) maxLastActiveSeq = item.lastActiveSeq;
    if (item.cacheKey === nextEntry.cacheKey) existingIndex = i;
  }

  if (existingIndex >= 0) {
    const existing = list[existingIndex]!;
    const isMostRecent = existing.lastActiveSeq === maxLastActiveSeq;
    if (
      isMostRecent &&
      existing.content === nextEntry.content &&
      existing.canGoBack === nextEntry.canGoBack &&
      list.length <= MAX_KEPT_PREVIEW_PANELS
    ) {
      return list;
    }
    const next = list.slice();
    next[existingIndex] = {
      ...existing,
      content: nextEntry.content,
      canGoBack: nextEntry.canGoBack,
      lastActiveSeq: isMostRecent ? existing.lastActiveSeq : maxSeq + 1,
    };
    while (next.length > MAX_KEPT_PREVIEW_PANELS) {
      let evictIndex = -1;
      let smallestActiveSeq = Number.POSITIVE_INFINITY;
      for (let i = 0; i < next.length; i += 1) {
        const candidate = next[i]!;
        if (candidate.cacheKey === nextEntry.cacheKey) continue;
        if (candidate.lastActiveSeq < smallestActiveSeq) {
          smallestActiveSeq = candidate.lastActiveSeq;
          evictIndex = i;
        }
      }
      if (evictIndex < 0) break;
      next.splice(evictIndex, 1);
    }
    return next;
  }

  const nextSeq = maxSeq + 1;
  const next = [
    ...list,
    {
      ...nextEntry,
      mountSeq: nextSeq,
      lastActiveSeq: nextSeq,
    },
  ];
  while (next.length > MAX_KEPT_PREVIEW_PANELS) {
    let evictIndex = -1;
    let smallestActiveSeq = Number.POSITIVE_INFINITY;
    for (let i = 0; i < next.length; i += 1) {
      const candidate = next[i]!;
      if (candidate.cacheKey === nextEntry.cacheKey) continue;
      if (candidate.lastActiveSeq < smallestActiveSeq) {
        smallestActiveSeq = candidate.lastActiveSeq;
        evictIndex = i;
      }
    }
    if (evictIndex < 0) break;
    next.splice(evictIndex, 1);
  }
  return next;
}

/**
 * Syncs the currently selected keep-mounted panel into `state`.
 * - When `visible` is true, clears any prior idle-unmount marker and upserts the panel.
 * - When `visible` is false, only updates an already-mounted entry and never remounts
 *   a panel that was previously unloaded by the idle timer or LRU eviction.
 */
export function syncActiveKeptPanel(
  state: KeptPreviewPanelsState,
  entry: KeptPreviewPanelInput,
  visible: boolean,
): KeptPreviewPanelsState {
  if (!visible) {
    if (
      state.idleUnmountedKeys.includes(entry.cacheKey) ||
      !state.panels.some((item) => item.cacheKey === entry.cacheKey)
    ) {
      return state;
    }
    const nextPanels = upsertKeptPreviewPanel(state.panels, entry);
    return nextPanels === state.panels ? state : { ...state, panels: nextPanels };
  }

  const nextPanels = upsertKeptPreviewPanel(state.panels, entry);
  const hadIdleMarker = state.idleUnmountedKeys.includes(entry.cacheKey);
  if (nextPanels === state.panels && !hadIdleMarker) {
    return state;
  }
  return {
    panels: nextPanels,
    idleUnmountedKeys: hadIdleMarker
      ? state.idleUnmountedKeys.filter((key) => key !== entry.cacheKey)
      : state.idleUnmountedKeys,
  };
}

/**
 * Atomically removes an idle panel and records its cache key as idle-unmounted so
 * subsequent collapsed renders in the same scope do not remount it before user re-open.
 */
export function markKeptPanelIdleUnmounted(
  state: KeptPreviewPanelsState,
  cacheKey: string,
): KeptPreviewPanelsState {
  const nextPanels = state.panels.filter((entry) => entry.cacheKey !== cacheKey);
  const alreadyMarked = state.idleUnmountedKeys.includes(cacheKey);
  if (nextPanels.length === state.panels.length && alreadyMarked) {
    return state;
  }
  return {
    panels: nextPanels,
    idleUnmountedKeys: alreadyMarked
      ? state.idleUnmountedKeys
      : [...state.idleUnmountedKeys, cacheKey],
  };
}

/**
 * Removes discarded content from kept panels and idle-unmounted tracking unless
 * that exact `(scopeKey, kind, key)` is still retained in active content or history.
 * For attachment previews, when a surviving duplicate entry exists (e.g. `A -> B -> A`
 * after backing out of `A2` while `A1` remains in history), re-binds the kept panel to
 * that surviving content so its `bindingId` stays valid and the mounted viewer never
 * unmounts. Non-attachment previews (such as websites) keep their latest `entry.content`
 * so refreshed `frameVersion` values never regress in the background.
 */
export function discardKeptPanel(
  state: KeptPreviewPanelsState,
  discarded: Pick<CompanionSidebarContent, "kind" | "key">,
  discardedScopeKey?: CompanionSidebarScopeKey,
  findRetainedContent?: (scopeKey: CompanionSidebarScopeKey) => CompanionSidebarContent | null,
): KeptPreviewPanelsState {
  if (state.panels.length === 0 && state.idleUnmountedKeys.length === 0) {
    return state;
  }
  const shouldRebindContent = discarded.kind === "attachment";
  if (discardedScopeKey) {
    const targetKey = previewCacheKey(discardedScopeKey, discarded);
    const retained = findRetainedContent?.(discardedScopeKey) ?? null;
    if (retained) {
      if (!shouldRebindContent) {
        return state;
      }
      let rebound = false;
      const nextPanels = state.panels.map((item) => {
        if (item.cacheKey !== targetKey || item.content === retained) {
          return item;
        }
        rebound = true;
        return { ...item, content: retained };
      });
      return rebound ? { ...state, panels: nextPanels } : state;
    }
    const nextPanels = state.panels.filter((item) => item.cacheKey !== targetKey);
    const nextIdle = state.idleUnmountedKeys.filter((key) => key !== targetKey);
    if (
      nextPanels.length === state.panels.length &&
      nextIdle.length === state.idleUnmountedKeys.length
    ) {
      return state;
    }
    return { panels: nextPanels, idleUnmountedKeys: nextIdle };
  }

  const suffix = `::${discarded.kind}:${discarded.key}`;
  let panelsChanged = false;
  const nextPanels: KeptPreviewPanelEntry[] = [];
  for (const item of state.panels) {
    if (item.content.kind === discarded.kind && item.content.key === discarded.key) {
      const retained = findRetainedContent?.(item.scopeKey) ?? null;
      if (retained) {
        if (shouldRebindContent && item.content !== retained) {
          panelsChanged = true;
          nextPanels.push({ ...item, content: retained });
        } else {
          nextPanels.push(item);
        }
      } else {
        panelsChanged = true;
      }
      continue;
    }
    nextPanels.push(item);
  }
  const nextIdle = state.idleUnmountedKeys.filter((key) => {
    if (!key.endsWith(suffix)) return true;
    const scopeKey = key.slice(0, key.length - suffix.length);
    return Boolean(findRetainedContent?.(scopeKey));
  });
  if (!panelsChanged && nextIdle.length === state.idleUnmountedKeys.length) {
    return state;
  }
  return { panels: panelsChanged ? nextPanels : state.panels, idleUnmountedKeys: nextIdle };
}

/**
 * Computes the list of kept panels to render right now.
 * - While `visible` is true, synchronously includes `activeInput` on frame #1.
 * - While `visible` is false, preserves panels still kept within the 5-minute window
 *   and refuses to re-add any panel that was idle-unmounted or evicted.
 */
export function resolveRenderedKeptPanels(
  state: KeptPreviewPanelsState,
  options: {
    readonly activeInput: KeptPreviewPanelInput | null;
    readonly visible: boolean;
    readonly isKindKeepable: (kind: string) => boolean;
  },
): readonly KeptPreviewPanelEntry[] {
  const valid = state.panels.filter((item) => options.isKindKeepable(item.content.kind));
  const { activeInput, visible } = options;
  if (!activeInput) return valid;
  if (!visible) {
    if (
      state.idleUnmountedKeys.includes(activeInput.cacheKey) ||
      !valid.some((item) => item.cacheKey === activeInput.cacheKey)
    ) {
      return valid;
    }
  }
  return upsertKeptPreviewPanel(valid, activeInput);
}
