export type PinHubTab = "all" | "tasks" | "inbox";

export const PIN_HUB_ALL_GROUP_LIMIT = 3;
export const PIN_HUB_SEARCH_THRESHOLD = 4;

export interface PinHubCountsInput {
  readonly taskCount: number;
  readonly inboxCount: number;
}

export interface PinHubCounts {
  readonly all: number;
  readonly tasks: number;
  readonly inbox: number;
}

export interface HighlightSegment {
  readonly text: string;
  readonly match: boolean;
}

export interface CappedPinGroup<T> {
  readonly visible: readonly T[];
  readonly total: number;
  readonly overflowCount: number;
}

/**
 * Computes accurate Pin Hub counts across account-wide pinned tasks and inbox
 * items, independent of right-rail pagination.
 */
export function computePinHubCounts(input: PinHubCountsInput): PinHubCounts {
  const tasks = Math.max(0, Math.floor(input.taskCount));
  const inbox = Math.max(0, Math.floor(input.inboxCount));
  return {
    all: tasks + inbox,
    tasks,
    inbox,
  };
}

/** A complete list determines the total. Partial lists only establish a lower bound. */
export function resolvePinnedTaskTotalCount(
  serverCount: number | undefined,
  loadedCount: number,
  incomplete: boolean,
): number {
  const safeLoaded = Math.max(0, Math.floor(loadedCount));
  if (incomplete && typeof serverCount === "number" && Number.isFinite(serverCount)) {
    return Math.max(Math.floor(serverCount), safeLoaded);
  }
  return safeLoaded;
}

/** Caps a Pin Hub category list in the "All" view to at most `limit` items (default 3). */
export function slicePinHubAllGroup<T>(
  items: readonly T[],
  limit = PIN_HUB_ALL_GROUP_LIMIT,
): CappedPinGroup<T> {
  const total = items.length;
  if (total <= limit) {
    return { visible: items, total, overflowCount: 0 };
  }
  return {
    visible: items.slice(0, limit),
    total,
    overflowCount: total - limit,
  };
}

/** Returns whether a Pin Hub item matches a search query (case-insensitive). */
export function matchesPinHubQuery(
  searchableText: string,
  query: string,
  locale?: string,
): boolean {
  const normalized = query.trim();
  if (!normalized) return true;
  return searchableText
    .toLocaleLowerCase(locale)
    .includes(normalized.toLocaleLowerCase(locale));
}

/**
 * Splits text into plain and matched segments for safe React keyword highlighting
 * without using dangerouslySetInnerHTML.
 */
export function splitHighlightSegments(
  text: string,
  query: string,
): readonly HighlightSegment[] {
  const trimmed = query.trim();
  if (!trimmed || !text) {
    return [{ text, match: false }];
  }
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(${escaped})`, "gi");
  const parts = text.split(regex);
  if (parts.length <= 1) {
    return [{ text, match: false }];
  }
  const segments: HighlightSegment[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (!part) continue;
    segments.push({ text: part, match: i % 2 === 1 });
  }
  return segments.length > 0 ? segments : [{ text, match: false }];
}

export type PinHubEmptyKey =
  | "agent.conversation.pins.emptyAll"
  | "agent.conversation.pins.emptyTasks"
  | "agent.conversation.pins.emptyInbox"
  | "agent.conversation.pins.emptySearchAll"
  | "agent.conversation.pins.emptySearchTasks"
  | "agent.conversation.pins.emptySearchInbox";

/** Resolves the tab-specific empty state i18n key for both default and search-filtered views. */
export function resolvePinHubEmptyKey(tab: PinHubTab, hasQuery: boolean): PinHubEmptyKey {
  if (hasQuery) {
    switch (tab) {
      case "tasks":
        return "agent.conversation.pins.emptySearchTasks";
      case "inbox":
        return "agent.conversation.pins.emptySearchInbox";
      default:
        return "agent.conversation.pins.emptySearchAll";
    }
  }
  switch (tab) {
    case "tasks":
      return "agent.conversation.pins.emptyTasks";
    case "inbox":
      return "agent.conversation.pins.emptyInbox";
    default:
      return "agent.conversation.pins.emptyAll";
  }
}

export interface PinHubTaskPaginationInput {
  readonly open: boolean;
  readonly unifiedMode: boolean;
  readonly nextCursor?: string;
  readonly hasMore?: boolean;
  readonly loading?: boolean;
  readonly error?: string;
  readonly lastRequestedCursor: string | null;
}

/**
 * Returns the next pinned-task cursor token to load while the Pin Hub popover is
 * open, or null when no additional page should be requested right now.
 * Keying on the actual cursor string ensures pages 3+ are fetched as each page
 * advances the cursor, while preventing duplicate/looping requests on the same
 * cursor or after a page load error.
 */
export function nextPinHubTaskCursorToLoad(input: PinHubTaskPaginationInput): string | null {
  if (!input.open || !input.unifiedMode || input.loading || input.error) return null;
  const cursorKey = input.nextCursor?.trim() || (input.hasMore ? "__more__" : "");
  if (!cursorKey || input.lastRequestedCursor === cursorKey) return null;
  return cursorKey;
}

export type PinHubInboxHintMode =
  | "none"
  | "closed-empty-probe"
  | "open-full-reload";

export interface PinHubInboxRefreshPolicyInput {
  readonly readOnly?: boolean;
  readonly paneVisible: boolean;
  readonly hubOpen: boolean;
  readonly totalPinnedCount?: number;
  readonly documentVisible: boolean;
}

/**
 * Determines how `ConnectedThreadPinHub` should react to generic
 * `dokod.inbox.changed` realtime hints:
 * - `"none"` when read-only, hidden in keep-alive, or closed with an already
 *   visible Pin Hub pill (`totalPinnedCount > 0`) — avoiding background full
 *   reloads on every generic inbox event.
 * - `"open-full-reload"` when the popover is actively open on a visible pane.
 * - `"closed-empty-probe"` when the popover is closed on a visible pane AND
 *   both pin categories are currently 0 (`counts.all === 0`), so a 0→1
 *   inbox pin created in another tab can still surface the hidden Pin Hub pill
 *   via a single throttled lightweight probe instead of leaving it permanently
 *   unreachable.
 */
export function resolvePinHubInboxHintMode(
  input: Omit<PinHubInboxRefreshPolicyInput, "documentVisible">,
): PinHubInboxHintMode {
  if (input.readOnly || !input.paneVisible) return "none";
  if (input.hubOpen) return "open-full-reload";
  return input.totalPinnedCount === 0 ? "closed-empty-probe" : "none";
}

/**
 * Ref-counted coordinator for singleton `TaskProgressViewService.showPinned`
 * visibility so multiple mounted Pin Hub instances (e.g. Home + Task Drawer)
 * never clobber each other's active pinned-list subscription.
 */
export function createPinHubVisibilityCoordinator(
  setPinnedVisible: (visible: boolean) => void,
) {
  let activeCount = 0;
  return {
    acquire(): () => void {
      let released = false;
      activeCount += 1;
      if (activeCount === 1) {
        setPinnedVisible(true);
      }
      return () => {
        if (released) return;
        released = true;
        activeCount = Math.max(0, activeCount - 1);
        if (activeCount === 0) {
          setPinnedVisible(false);
        }
      };
    },
    get activeCount(): number {
      return activeCount;
    },
  };
}
