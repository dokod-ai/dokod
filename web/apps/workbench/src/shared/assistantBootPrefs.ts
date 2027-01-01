import { ACCOUNT_MARKER_KEY } from "./localReadCache";

export const ASSISTANT_TABS_STORAGE_KEY_PREFIX = "dokod.assistant.tabs.v1.";
export const ASSISTANT_HOME_LAYOUT_STORAGE_KEY_BOOT = "dokod.assistant.home-layout";
export const GENERAL_PREFERENCES_STORAGE_KEY_BOOT = "dokod.settings.general.v1";
export const RIGHT_INSPECTOR_OPEN_STORAGE_KEY_BOOT = "dokod.workbench.right-inspector-open";
/**
 * Minimum viewport width required for the Assistant right rail to dock alongside
 * the conversation column (matches `ASSISTANT_RAIL_DOCK_MIN_COLUMN_WIDTH = 440 + 280`).
 * Narrower viewports (e.g. 390px mobile) render the right rail collapsed into an
 * overlay drawer on boot, so Inbox should not be speculatively fetched on first paint.
 */
export const ASSISTANT_RAIL_DOCK_MIN_VIEWPORT_WIDTH = 720;

export interface SavedRouterTabTarget {
  readonly activeTabId: string;
  readonly savedMainId: string | undefined;
  readonly isLocalDraft: boolean;
  readonly isLikelyMain: boolean;
}

function resolveBrowserStorage(
  storage?: Pick<Storage, "getItem"> | null,
): Pick<Storage, "getItem"> | null {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function resolveViewportWidth(viewportWidth?: number | null): number | null {
  if (viewportWidth !== undefined) return viewportWidth;
  try {
    if (typeof window !== "undefined" && typeof window.innerWidth === "number" && window.innerWidth > 0) {
      return window.innerWidth;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Extracts an explicit router conversation target from the URL query string
 * (`?routerConversationId=...` or `?conversation=...`), skipping empty values
 * and ignoring local draft IDs.
 */
export function readExplicitUrlRouterConversationId(search: string): string {
  if (!search) return "";
  try {
    const params = new URLSearchParams(search);
    const primary = (params.get("routerConversationId") ?? "").trim();
    const fallback = (params.get("conversation") ?? "").trim();
    const raw = primary || fallback;
    if (!raw || raw.startsWith("draft-")) return "";
    return raw;
  } catch {
    return "";
  }
}

export type HomeRightRailPrimaryTab = "tasks" | "inbox";
export type HomeRightRailTabOrder = readonly [HomeRightRailPrimaryTab, HomeRightRailPrimaryTab];

export const DEFAULT_HOME_RIGHT_RAIL_TAB_ORDER: HomeRightRailTabOrder = ["tasks", "inbox"];

/**
 * Normalizes persisted `panelTabOrder` values into the canonical two-tab order
 * shared by boot prefetch, the Assistant right rail, and Settings layout preview.
 */
export function normalizeHomeRightRailTabOrder(raw: unknown): HomeRightRailTabOrder {
  if (!Array.isArray(raw)) return DEFAULT_HOME_RIGHT_RAIL_TAB_ORDER;
  const seen = new Set<HomeRightRailPrimaryTab>();
  const next: HomeRightRailPrimaryTab[] = [];
  for (const item of raw) {
    if ((item === "inbox" || item === "tasks") && !seen.has(item)) {
      seen.add(item);
      next.push(item);
    }
  }
  for (const item of DEFAULT_HOME_RIGHT_RAIL_TAB_ORDER) {
    if (!seen.has(item)) next.push(item);
  }
  return [next[0] ?? "tasks", next[1] ?? "inbox"];
}

/**
 * Reads the persisted order of the two primary Home right-rail tabs
 * (`tasks` / `inbox`) from `dokod.assistant.home-layout`. Safe when storage throws.
 */
export function readHomeRightRailTabOrder(
  storage?: Pick<Storage, "getItem"> | null,
): HomeRightRailTabOrder {
  try {
    const resolvedStorage = resolveBrowserStorage(storage);
    if (!resolvedStorage) return DEFAULT_HOME_RIGHT_RAIL_TAB_ORDER;
    const raw = resolvedStorage.getItem(ASSISTANT_HOME_LAYOUT_STORAGE_KEY_BOOT);
    if (!raw) return DEFAULT_HOME_RIGHT_RAIL_TAB_ORDER;
    const parsed = JSON.parse(raw) as { panelTabOrder?: unknown } | null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return DEFAULT_HOME_RIGHT_RAIL_TAB_ORDER;
    }
    return normalizeHomeRightRailTabOrder(parsed.panelTabOrder);
  } catch {
    return DEFAULT_HOME_RIGHT_RAIL_TAB_ORDER;
  }
}

/**
 * Reads whether the Home right-rail Outputs tab is effectively shown in persisted
 * browser preferences (`dokod.settings.general.v1`). Enabling Matters removes
 * the Outputs tab even if `showHomeOutputsTab` was previously turned on.
 * Safe when storage throws.
 */
export function readShowHomeOutputsTabPref(
  storage?: Pick<Storage, "getItem"> | null,
): boolean {
  try {
    const resolvedStorage = resolveBrowserStorage(storage);
    if (!resolvedStorage) return false;
    const raw = resolvedStorage.getItem(GENERAL_PREFERENCES_STORAGE_KEY_BOOT);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as {
      mattersEnabled?: unknown;
      showHomeOutputsTab?: unknown;
    } | null;
    return Boolean(
      parsed
        && typeof parsed === "object"
        && parsed.mattersEnabled !== true
        && parsed.showHomeOutputsTab === true,
    );
  } catch {
    return false;
  }
}

/**
 * Reads whether the right-hand Assistant rail is docked on the current viewport,
 * open, and restored to the Inbox tab.
 * Safe when `window.localStorage` throws `SecurityError`.
 */
export function isRestoredInboxRailVisible(
  storage?: Pick<Storage, "getItem"> | null,
  viewportWidth?: number | null,
): boolean {
  try {
    const width = resolveViewportWidth(viewportWidth);
    if (width !== null && width < ASSISTANT_RAIL_DOCK_MIN_VIEWPORT_WIDTH) {
      return false;
    }
    const resolvedStorage = resolveBrowserStorage(storage);
    if (!resolvedStorage) return false;
    if (resolvedStorage.getItem(RIGHT_INSPECTOR_OPEN_STORAGE_KEY_BOOT) === "0") {
      return false;
    }
    const raw = resolvedStorage.getItem(ASSISTANT_HOME_LAYOUT_STORAGE_KEY_BOOT);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as {
      activePanelTab?: unknown;
      panelTabOrder?: unknown;
    } | null;
    if (!parsed || typeof parsed !== "object") return false;
    if (parsed.activePanelTab === "inbox") return true;
    if (parsed.activePanelTab === "tasks") return false;
    if (parsed.activePanelTab === "outputs" && readShowHomeOutputsTabPref(resolvedStorage)) {
      return false;
    }
    return normalizeHomeRightRailTabOrder(parsed.panelTabOrder)[0] === "inbox";
  } catch {
    return false;
  }
}

/**
 * Reads an authenticated account's saved Assistant conversation tab preference
 * so Core can prefetch a restored side conversation in parallel with L1 chunk loading.
 * Safe when `window.localStorage` throws `SecurityError`.
 */
export function readSavedRouterTabTarget(
  accountId: string,
  storage?: Pick<Storage, "getItem"> | null,
): SavedRouterTabTarget {
  const empty: SavedRouterTabTarget = {
    activeTabId: "",
    savedMainId: undefined,
    isLocalDraft: false,
    isLikelyMain: true,
  };
  if (!accountId) return empty;
  try {
    const resolvedStorage = resolveBrowserStorage(storage);
    if (!resolvedStorage) return empty;
    const raw = resolvedStorage.getItem(ASSISTANT_TABS_STORAGE_KEY_PREFIX + accountId);
    if (!raw) return empty;
    const saved = JSON.parse(raw) as {
      openTabOrder?: unknown;
      activeTabId?: unknown;
      mainId?: unknown;
      drafts?: Record<string, unknown>;
    } | null;
    if (!saved || typeof saved !== "object" || !Array.isArray(saved.openTabOrder)) {
      return empty;
    }
    const order = saved.openTabOrder.filter((id): id is string => typeof id === "string" && id.length > 0);
    const activeTabId =
      typeof saved.activeTabId === "string" && order.includes(saved.activeTabId)
        ? saved.activeTabId
        : "";
    const savedMainId = typeof saved.mainId === "string" ? saved.mainId : undefined;
    const isLocalDraft = Boolean(
      activeTabId && (activeTabId.startsWith("draft-") || (saved.drafts && activeTabId in saved.drafts)),
    );
    if (!activeTabId || isLocalDraft) {
      return { activeTabId, savedMainId, isLocalDraft, isLikelyMain: !activeTabId };
    }
    const isLikelyMain =
      savedMainId !== undefined
        ? savedMainId !== "" && activeTabId === savedMainId
        : order[0] === activeTabId;
    return { activeTabId, savedMainId, isLocalDraft: false, isLikelyMain };
  } catch {
    return empty;
  }
}

/** The account's saved tab when it is a server side conversation, otherwise "". */
export function readSavedSideRouterId(
  accountId: string,
  storage?: Pick<Storage, "getItem"> | null,
): string {
  const saved = readSavedRouterTabTarget(accountId, storage);
  return saved.activeTabId && !saved.isLocalDraft && !saved.isLikelyMain ? saved.activeTabId : "";
}

/**
 * The side conversation the last confirmed account of this profile was on.
 * Read before the document confirms its account so that conversation's Home
 * starts with the account read; callers use the result only once the
 * confirmed account matches. `boot-prefetch.inline.js` applies the same rules.
 */
export function readLastAccountSideRouterId(storage?: Pick<Storage, "getItem"> | null): string {
  try {
    const resolvedStorage = resolveBrowserStorage(storage);
    return readSavedSideRouterId(resolvedStorage?.getItem(ACCOUNT_MARKER_KEY) ?? "", resolvedStorage);
  } catch {
    return "";
  }
}
