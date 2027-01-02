import {
  conversationMessageText,
  type DokodTranscriptMessage,
} from "./conversation";
import {
  type ThreadReadHighWaterStore,
  type ThreadReadWaterState,
  type UnreadReply,
  normalizeMessageOrdinal,
  threadReadHighWaterStore,
} from "./threadReadPosition";

export const MAX_UNREAD_ASSISTANT_MESSAGE_IDS = 32;
export const UNREAD_SHIMMER_MIN_RATIO = 0.35;
export const UNREAD_SHIMMER_MIN_VISIBLE_PX = 120;
export const UNREAD_SHIMMER_MIN_VIEWPORT_RATIO = 0.5;
export const UNREAD_JUMP_TOP_OFFSET_PX = 56;
export const UNREAD_DIVIDER_HOLD_MS = 1_600;
export const UNREAD_DIVIDER_FADE_MS = 480;
export const UNREAD_SHIMMER_DWELL_MS = 140;
export const UNREAD_SHIMMER_STAGGER_MS = 75;
export const UNREAD_SHIMMER_STAGGER_BATCH_WINDOW_MS = 180;
export const UNREAD_SHIMMER_MAX_STAGGER_STEPS = 4;
export const UNREAD_SHIMMER_VEIL_DURATION_MS = 840;
export const UNREAD_SHIMMER_REDUCED_DURATION_MS = 900;
export const UNREAD_SHIMMER_CLEANUP_BUFFER_MS = 80;

const NO_UNREAD_REPLIES: readonly UnreadReply[] = [];
const NO_UNREAD_IDS: readonly string[] = [];

export function isEligibleUnreadAssistantReply(
  message: DokodTranscriptMessage,
  threadId: string,
  silentRunIds?: ReadonlySet<string>,
): boolean {
  if (message.role !== "assistant" || message.kind !== "text") return false;
  if (message.runId && silentRunIds?.has(message.runId)) return false;
  if (message.child || message.status === "failed" || message.status === "canceled") return false;
  if (message.threadId && threadId && message.threadId !== threadId) {
    return false;
  }
  const item = message.agentItem?.item;
  if (message.notice || item?.notice || item?.compaction ||
      item?.assistantText?.phase === "ASSISTANT_PHASE_COMMENTARY") return false;
  if (message.semantics?.memorySync === true) return false;
  if (message.semantics && !message.semantics.userVisibleAssistantResponse) return false;
  if (message.bodyTruncated) return true;
  const text = conversationMessageText(message);
  return typeof text === "string" && text.trim().length > 0;
}

export function isOwnUserTranscriptMessage(
  message: DokodTranscriptMessage,
  threadId: string,
  focusedMatterByInputId?: Readonly<Record<string, string>>,
): boolean {
  if (message.role !== "user" || message.kind !== "text") return false;
  if (message.child?.agentSessionId || message.notice || message.input?.guestSender) {
    return false;
  }
  // An automation wrote it, so it does not tell that the owner was here.
  if (message.input?.inputOrigin === "automation") return false;
  // A focused Matter slice send does not clear unread replies on other Matters in the full stream.
  // An input without an entry has not been checked yet: hold off treating an unconfirmed input as a free send
  // until its Matter focus binding has been verified from the server or local send state.
  const inputId = message.input?.inputId;
  if (inputId) {
    if (focusedMatterByInputId && focusedMatterByInputId[inputId] !== "") return false;
  }
  if (message.threadId && threadId && message.threadId !== threadId) {
    return false;
  }
  return true;
}

function findLastOwnUserMessage(
  messages: readonly DokodTranscriptMessage[],
  threadId: string,
  focusedMatterByInputId?: Readonly<Record<string, string>>,
): { readonly index: number; readonly message: DokodTranscriptMessage } | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]!;
    if (isOwnUserTranscriptMessage(msg, threadId, focusedMatterByInputId)) {
      return { index: i, message: msg };
    }
  }
  return null;
}

/**
 * The first reply the reader has not seen: the earliest eligible assistant
 * reply after both their last own message and what they have already read.
 * `read` is the stored read position; without one (first visit) nothing counts
 * as unread.
 */
export function resolveFirstUnreadReplyId(input: {
  readonly messages: readonly DokodTranscriptMessage[];
  readonly threadId: string;
  readonly read: ThreadReadWaterState | null | undefined;
  readonly silentRunIds?: ReadonlySet<string>;
  readonly focusedMatterByInputId?: Readonly<Record<string, string>>;
}): string | null {
  const { messages, threadId, read, silentRunIds, focusedMatterByInputId } = input;
  if (!read) return null;
  const lastOwnUser = findLastOwnUserMessage(messages, threadId, focusedMatterByInputId);
  const floorOrdinal = Math.max(
    normalizeMessageOrdinal(read.lastReadOrdinal),
    lastOwnUser ? normalizeMessageOrdinal(lastOwnUser.message.ordinal) : 0,
  );
  for (let i = (lastOwnUser?.index ?? -1) + 1; i < messages.length; i += 1) {
    const msg = messages[i]!;
    const ord = normalizeMessageOrdinal(msg.ordinal);
    if (ord <= floorOrdinal || read.readOrdinalsAbove.includes(ord)) continue;
    if (isEligibleUnreadAssistantReply(msg, threadId, silentRunIds)) return msg.id;
  }
  return null;
}

/**
 * True while messages between the reader's read position and the oldest loaded
 * one are still on the server, so an earlier unread reply may exist there.
 */
export function mayHaveEarlierUnreadReply(input: {
  readonly messages: readonly DokodTranscriptMessage[];
  readonly rawMessages?: readonly DokodTranscriptMessage[];
  readonly threadId: string;
  readonly read: ThreadReadWaterState | null | undefined;
  readonly hasMoreOlder: boolean;
  readonly focusedMatterByInputId?: Readonly<Record<string, string>>;
}): boolean {
  const { messages, rawMessages = messages, threadId, read, hasMoreOlder, focusedMatterByInputId } = input;
  if (!read || !hasMoreOlder || findLastOwnUserMessage(messages, threadId, focusedMatterByInputId)) return false;
  let oldest = 0;
  for (const msg of rawMessages) {
    if (msg.threadId && threadId && msg.threadId !== threadId) continue;
    const ord = normalizeMessageOrdinal(msg.ordinal);
    if (ord > 0 && (oldest === 0 || ord < oldest)) oldest = ord;
  }
  return oldest === 0 || oldest > normalizeMessageOrdinal(read.lastReadOrdinal) + 1;
}

/** True once the reader has sent a message after `messageId`; false when that message is not loaded. */
export function hasOwnUserMessageAfter(
  messages: readonly DokodTranscriptMessage[],
  threadId: string,
  messageId: string,
  focusedMatterByInputId?: Readonly<Record<string, string>>,
): boolean {
  const index = messages.findIndex((message) => message.id === messageId);
  return index >= 0 && (findLastOwnUserMessage(messages, threadId, focusedMatterByInputId)?.index ?? -1) > index;
}

/**
 * Whether a placed unread divider has served its purpose: the reader is at the
 * live bottom and has either read every reply or come back there after
 * scrolling away.
 */
export function shouldDismissUnreadDivider(input: {
  readonly isAtLiveBottom: boolean;
  readonly unreadCount: number;
  readonly wasAwayFromBottom: boolean;
}): boolean {
  return input.isAtLiveBottom && (input.unreadCount === 0 || input.wasAwayFromBottom);
}

export interface UnreadReplyIntersectionLike {
  readonly isIntersecting: boolean;
  readonly intersectionRatio: number;
  readonly boundingClientRect: { readonly height: number };
  readonly intersectionRect: { readonly height: number };
}

export interface ViewportRectLike {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly width: number;
  readonly height: number;
}

export interface WindowFocusSnapshot {
  readonly documentHidden: boolean;
  readonly hasFocus: boolean;
}

export interface UserAttentionSnapshot extends WindowFocusSnapshot {
  readonly paneVisible: boolean;
  readonly viewportInert?: boolean;
}

export interface InertCheckableNodeLike {
  readonly inert?: boolean;
  hasAttribute?(name: string): boolean;
  closest?(selector: string): unknown;
  readonly parentElement?: InertCheckableNodeLike | null;
}

/**
 * Returns true when `node` or any of its ancestors carries the HTML `inert`
 * attribute/property (e.g. `<section class="dokod-assistant-conversation" inert>`
 * while a narrow-screen overlay drawer obscures the conversation).
 */
export function isElementOrAncestorInert(
  node: InertCheckableNodeLike | null | undefined,
): boolean {
  if (!node) return false;
  if (typeof node.closest === "function" && node.closest("[inert]")) {
    return true;
  }
  let current: InertCheckableNodeLike | null | undefined = node;
  while (current) {
    if (current.inert === true || current.hasAttribute?.("inert") === true) {
      return true;
    }
    current = current.parentElement;
  }
  return false;
}

/**
 * Determines whether the top-level browser window currently holds user
 * attention.
 *
 * Per the HTML spec, top-level `document.hasFocus()` remains `true` when focus
 * moves into a same-page inline HTML `<iframe>`, and turns `false` when the
 * user switches to another browser window or desktop application (even if
 * `document.activeElement` still points to that `<iframe>`).
 */
export function isDocumentWindowFocused(
  snapshot: WindowFocusSnapshot,
): boolean {
  return !snapshot.documentHidden && snapshot.hasFocus;
}

/**
 * Determines whether the user is actively present on this conversation pane
 * (visible pane, non-inert/unobscured conversation, and foreground focused
 * window).
 */
export function isUserAttentive(snapshot: UserAttentionSnapshot): boolean {
  return (
    snapshot.paneVisible &&
    !snapshot.viewportInert &&
    isDocumentWindowFocused(snapshot)
  );
}

/**
 * Trims the bottom edge of `.chat-viewport` by any overlapping floating
 * `.chat-dock` composer so replies occluded behind the composer are not
 * treated as visible in the viewport.
 */
export function computeEffectiveViewportRect(
  viewportRect: ViewportRectLike,
  dockRect: ViewportRectLike | null,
): ViewportRectLike {
  if (
    !dockRect ||
    !Number.isFinite(dockRect.height) ||
    dockRect.height <= 0 ||
    !Number.isFinite(viewportRect.height) ||
    viewportRect.height <= 0
  ) {
    return viewportRect;
  }
  const overlap = Math.max(0, viewportRect.bottom - dockRect.top);
  if (overlap <= 0) return viewportRect;
  const clampedOverlap = Math.min(overlap, viewportRect.height);
  const effectiveBottom = Math.max(
    viewportRect.top,
    viewportRect.bottom - clampedOverlap,
  );
  return {
    top: viewportRect.top,
    bottom: effectiveBottom,
    left: viewportRect.left,
    right: viewportRect.right,
    width: viewportRect.width,
    height: Math.max(0, effectiveBottom - viewportRect.top),
  };
}

/**
 * Computes the minimum visible height (px) required for an unread assistant
 * reply to qualify for dwell read acknowledgement.
 *
 * Normally this is `min(120px, 35% of target height)`. When a tall floating
 * `.chat-dock` composer shrinks the effective viewport below 240px, the
 * absolute pixel floor scales down to `50%` of the effective viewport height
 * so a reply filling the visible band remains readable and acknowledgeable.
 */
export function computeMinVisibleHeightForUnread(
  targetHeight: number,
  effectiveViewportHeight?: number,
): number {
  if (!Number.isFinite(targetHeight) || targetHeight <= 0) return 0;
  let minVisiblePx = Math.min(
    UNREAD_SHIMMER_MIN_VISIBLE_PX,
    targetHeight * UNREAD_SHIMMER_MIN_RATIO,
  );
  if (
    typeof effectiveViewportHeight === "number" &&
    Number.isFinite(effectiveViewportHeight) &&
    effectiveViewportHeight > 0
  ) {
    minVisiblePx = Math.min(
      minVisiblePx,
      Math.max(1, effectiveViewportHeight * UNREAD_SHIMMER_MIN_VIEWPORT_RATIO),
    );
  }
  return minVisiblePx;
}

/**
 * Qualifies an unread assistant reply for dwell acknowledgement when at least
 * 35% of its height or >= 120px (scaled down for narrow effective viewports)
 * is visible inside the effective `.chat-viewport`.
 */
export function isUnreadReplyEntryQualified(
  entry: UnreadReplyIntersectionLike,
  effectiveViewportHeight?: number,
): boolean {
  if (!entry.isIntersecting) return false;
  const rectHeight = entry.boundingClientRect.height;
  if (!Number.isFinite(rectHeight) || rectHeight <= 0) return false;
  const minVisiblePx = computeMinVisibleHeightForUnread(
    rectHeight,
    effectiveViewportHeight,
  );
  return (
    entry.intersectionRatio >= UNREAD_SHIMMER_MIN_RATIO ||
    entry.intersectionRect.height >= minVisiblePx
  );
}

/**
 * Re-verifies exact pixel/ratio overlap between a reply element and its scroll
 * viewport using bounding rects (called once after dwell, never per scroll frame).
 */
export function isRectQualifiedInViewport(
  targetRect: ViewportRectLike,
  viewportRect: ViewportRectLike,
): boolean {
  if (
    !Number.isFinite(targetRect.height) ||
    targetRect.height <= 0 ||
    !Number.isFinite(targetRect.width) ||
    targetRect.width <= 0 ||
    !Number.isFinite(viewportRect.height) ||
    viewportRect.height <= 0 ||
    !Number.isFinite(viewportRect.width) ||
    viewportRect.width <= 0
  ) {
    return false;
  }
  const visibleHeight = Math.max(
    0,
    Math.min(targetRect.bottom, viewportRect.bottom) -
      Math.max(targetRect.top, viewportRect.top),
  );
  const visibleWidth = Math.max(
    0,
    Math.min(targetRect.right, viewportRect.right) -
      Math.max(targetRect.left, viewportRect.left),
  );
  if (visibleHeight <= 0 || visibleWidth <= 0) return false;
  return isUnreadReplyEntryQualified(
    {
      isIntersecting: true,
      intersectionRatio: visibleHeight / targetRect.height,
      boundingClientRect: { height: targetRect.height },
      intersectionRect: { height: visibleHeight },
    },
    viewportRect.height,
  );
}

export interface RevealAlignmentOptions {
  /** Alignment mode inside the effective (dock-trimmed) viewport. Defaults to "center". */
  readonly align?: "center" | "top";
  /** Preferred top inset (px) when `align === "top"` (clamped to fit the effective viewport). */
  readonly topOffset?: number;
  /** Space (px) kept free below the target when `align` is "center", if it fits. */
  readonly bottomClearance?: number;
}

/**
 * Computes the single-pass scroll delta needed to land `targetRect` inside the
 * effective (dock-trimmed) viewport.
 *
 * When `align === "top"` (used by the unread jump pill), `topOffset` leaves
 * room for the unread divider above the reply on spacious viewports while
 * clamping automatically on narrow effective viewports so the landed target
 * always exposes enough height to satisfy `isRectQualifiedInViewport`.
 */
export function computeRevealScrollDeltaInViewport(
  effectiveViewportRect: ViewportRectLike,
  targetRect: ViewportRectLike,
  options?: RevealAlignmentOptions,
): number {
  const effectiveHeight = effectiveViewportRect.height;
  if (!Number.isFinite(effectiveHeight) || effectiveHeight <= 0) {
    return 0;
  }
  if (options?.align === "top") {
    const requestedTop = Math.max(0, options.topOffset ?? 24);
    const requiredVisible = computeMinVisibleHeightForUnread(
      targetRect.height,
      effectiveHeight,
    );
    const bottomMargin = Math.min(24, Math.floor(effectiveHeight * 0.12));
    let desiredOffset: number;
    if (
      Number.isFinite(targetRect.height) &&
      targetRect.height > 0 &&
      targetRect.height + bottomMargin <= effectiveHeight
    ) {
      desiredOffset = Math.min(
        requestedTop,
        Math.max(0, effectiveHeight - targetRect.height - bottomMargin),
      );
    } else {
      const minExposed = Math.min(
        effectiveHeight,
        Math.max(requiredVisible + 12, effectiveHeight * 0.65),
      );
      desiredOffset = Math.min(
        requestedTop,
        Math.max(0, effectiveHeight - minExposed),
      );
    }
    return targetRect.top - effectiveViewportRect.top - desiredOffset;
  }
  const preferredOffset = effectiveHeight / 3;
  const topMargin = Math.min(24, Math.floor(effectiveHeight * 0.15));
  const bottomMargin = options?.bottomClearance ?? Math.min(24, Math.floor(effectiveHeight * 0.15));
  const desiredOffset =
    targetRect.height + topMargin + bottomMargin <= effectiveHeight
      ? Math.min(
          preferredOffset,
          Math.max(
            topMargin,
            effectiveHeight - targetRect.height - bottomMargin,
          ),
        )
      : topMargin;
  return targetRect.top - effectiveViewportRect.top - desiredOffset;
}

/**
 * Returns true when an already-mounted target is comfortably visible inside
 * the effective (dock-trimmed) viewport AND satisfies the unread visibility
 * threshold, so revealing it does not need to scroll.
 */
export function isTargetComfortablyVisibleInViewport(
  effectiveViewportRect: ViewportRectLike,
  targetRect: ViewportRectLike,
): boolean {
  if (
    !Number.isFinite(effectiveViewportRect.height) ||
    effectiveViewportRect.height <= 0
  ) {
    return false;
  }
  if (!isRectQualifiedInViewport(targetRect, effectiveViewportRect)) {
    return false;
  }
  const padTop = Math.min(20, Math.floor(effectiveViewportRect.height * 0.15));
  const padBottom = Math.min(
    28,
    Math.floor(effectiveViewportRect.height * 0.15),
  );
  const fullyVisible =
    targetRect.top >= effectiveViewportRect.top + padTop &&
    targetRect.bottom <= effectiveViewportRect.bottom - padBottom;
  const tallBubbleVisible =
    targetRect.top >= effectiveViewportRect.top + padTop &&
    targetRect.top <=
      effectiveViewportRect.top + effectiveViewportRect.height * 0.65 &&
    targetRect.bottom > effectiveViewportRect.bottom - padBottom;
  return fullyVisible || tallBubbleVisible;
}

export interface UnreadTargetCandidateNode {
  readonly offsetHeight?: number;
  getBoundingClientRect(): { readonly height: number };
}

/**
 * Picks the first non-empty candidate element (e.g. `.chat-markdown`) inside
 * an assistant reply row for scroll alignment, falling back to `fallbackRow`
 * when inner markdown is 0-height (such as a `bodyTruncated` reply before
 * full-body hydration).
 */
export function selectUnreadReplyTargetNode<T extends UnreadTargetCandidateNode>(
  fallbackRow: T,
  candidates: readonly (T | null | undefined)[],
): T {
  for (const candidate of candidates) {
    if (!candidate) continue;
    const offsetHeight = candidate.offsetHeight ?? 0;
    if (offsetHeight > 0 || candidate.getBoundingClientRect().height > 0) {
      return candidate;
    }
  }
  return fallbackRow;
}

/**
 * Selects the readable content node for unread dwell read-acknowledgement.
 *
 * Unlike scroll alignment, read acknowledgement must NEVER fall back to the
 * outer row when an empty `.chat-markdown` container exists or `bodyTruncated`
 * is still true with no rendered body text—otherwise an "Expand full reply"
 * button or row padding could advance read state while the real reply body is
 * completely unseen. Only pure non-markdown rows (no markdown candidate present
 * and not `bodyTruncated`) fall back to `fallbackRow`.
 */
export function selectUnreadReplyReadTargetNode<
  T extends UnreadTargetCandidateNode,
>(
  fallbackRow: T,
  candidates: readonly (T | null | undefined)[],
  options?: { readonly bodyTruncated?: boolean },
): T | null {
  let hasPresentCandidate = false;
  for (const candidate of candidates) {
    if (!candidate) continue;
    hasPresentCandidate = true;
    const offsetHeight = candidate.offsetHeight ?? 0;
    if (offsetHeight > 0 || candidate.getBoundingClientRect().height > 0) {
      return candidate;
    }
  }
  if (hasPresentCandidate || options?.bodyTruncated) {
    return null;
  }
  const rowOffsetHeight = fallbackRow.offsetHeight ?? 0;
  if (rowOffsetHeight > 0 || fallbackRow.getBoundingClientRect().height > 0) {
    return fallbackRow;
  }
  return null;
}

export type RevealGlideOutcome = "none" | "smooth" | "instant" | "cancelled";

/**
 * Determines whether a reveal request may install a post-glide scroll pin and
 * highlight after `glideToRevealedTarget` settles. Cancelled or aborted glides
 * MUST NOT install a pin (which would cancel a newer competing glide) or claim
 * a successful landing.
 */
export function shouldCommitRevealedLanding(input: {
  readonly aborted: boolean;
  readonly outcome: RevealGlideOutcome;
}): boolean {
  return !input.aborted && input.outcome !== "cancelled";
}

/**
 * Returns true when an unread reply rect sits above the visible scroll viewport
 * (either completely above or peeking into the top edge without qualifying as
 * readable inside the viewport).
 */
export function isUnreadMessageAboveViewport(
  targetRect: ViewportRectLike,
  viewportRect: ViewportRectLike,
): boolean {
  if (
    !Number.isFinite(targetRect.height) ||
    targetRect.height <= 0 ||
    !Number.isFinite(viewportRect.height) ||
    viewportRect.height <= 0
  ) {
    return false;
  }
  if (targetRect.bottom <= viewportRect.top + 12) {
    return true;
  }
  return (
    targetRect.top < viewportRect.top &&
    !isRectQualifiedInViewport(targetRect, viewportRect)
  );
}

/**
 * Returns true when an unread reply rect sits below the visible scroll viewport
 * (even after a slight upward scroll that is smaller than `scrolledPastScreen`).
 */
export function isUnreadMessageBelowViewport(
  targetRect: ViewportRectLike,
  viewportRect: ViewportRectLike,
): boolean {
  if (
    !Number.isFinite(targetRect.height) ||
    targetRect.height <= 0 ||
    !Number.isFinite(viewportRect.height) ||
    viewportRect.height <= 0
  ) {
    return false;
  }
  if (targetRect.top >= viewportRect.bottom - 12) {
    return true;
  }
  return (
    targetRect.bottom > viewportRect.bottom &&
    !isRectQualifiedInViewport(targetRect, viewportRect)
  );
}

export interface ThreadUnreadAssistantReplySyncInput {
  /** The loaded transcript before channel suppression. */
  readonly rawMessages?: readonly DokodTranscriptMessage[];
  readonly silentRunIds?: ReadonlySet<string>;
  readonly focusedMatterByInputId?: Readonly<Record<string, string>>;
  /**
   * When true (focused Matter slice view), viewed replies are recorded only in
   * `readOrdinalsAbove` (when a read record already exists) without advancing
   * the full-stream `lastReadOrdinal`, clearing unread replies of other Matters,
   * or pruning unseen replies omitted from the filtered slice.
   */
  readonly readAboveOnly?: boolean;
  readonly paneVisible?: boolean;
  readonly messages: readonly DokodTranscriptMessage[];
  readonly baselineReady: boolean;
  /**
   * True only when the user is actively following the live tail (`following`),
   * the pane is visible, and the page is foreground (`!document.hidden`).
   */
  readonly isActivelyFollowing: boolean;
  /**
   * True while the transcript is temporarily showing a focused historical slice
   * (`historyFocus`), so baseline settlement and absent-tail pruning pause.
   */
  readonly historyFocused?: boolean;
  /**
   * True when the server still has earlier paginated messages before the
   * currently loaded slice (`state.hasMore`). Used to prevent advancing
   * `lastReadOrdinal` across an unverified earlier gap `(lastReadOrdinal, minLoadedOrdinal)`.
   */
  readonly hasMoreOlder?: boolean;
}

export interface UnreadAssistantDigest {
  readonly count: number;
  readonly overflowed: boolean;
  readonly maxCount: number;
  readonly firstUnreadId: string | null;
  readonly unreadIds: readonly string[];
  /** Unread replies further down than the reader can see, earliest first. */
  readonly belowUnreadIds?: readonly string[];
}

export interface UnreadBelowViewportInput {
  readonly digest: UnreadAssistantDigest;
  readonly historyFocused?: boolean;
  /**
   * True when the viewport is actively following the live tail (`followEndMode === "following"`,
   * `isAtLiveBottom`, and `!historyFocused`). Suppresses downward jumps for unread hints
   * beyond the loaded tail until the transcript catches up. Loaded tail messages remain
   * eligible for dwell shimmer on refocus without triggering a false `"below"` jump pill.
   */
  readonly isFollowingLiveTail?: boolean;
  readonly viewportRect: ViewportRectLike | null;
  readonly dockRect?: ViewportRectLike | null;
  readonly windowEnd: number;
  readonly getRowRect: (messageId: string) => ViewportRectLike | null;
  readonly getRowIndex: (messageId: string) => number | undefined;
  readonly getUnreadOrdinal?: (messageId: string) => number;
  readonly loadedMinOrdinal?: number;
  readonly loadedMaxOrdinal?: number;
}

function resolveValidEffectiveViewportRect(
  viewportRect: ViewportRectLike | null,
  dockRect: ViewportRectLike | null,
): ViewportRectLike | null {
  return viewportRect && Number.isFinite(viewportRect.height) && viewportRect.height > 0
    ? computeEffectiveViewportRect(viewportRect, dockRect)
    : null;
}

/**
 * The tracked unread replies further down than the unobscured scroll viewport:
 * DOM rects decide for mounted rows, rendered row coordinates for unmounted
 * rows, and page ordinal bounds for unloaded pages.
 */
export function collectUnreadIdsBelowViewport(
  input: UnreadBelowViewportInput,
): readonly string[] {
  const {
    digest,
    historyFocused = false,
    isFollowingLiveTail = false,
    viewportRect,
    dockRect = null,
    windowEnd,
    getRowRect,
    getRowIndex,
    getUnreadOrdinal,
    loadedMinOrdinal = 0,
    loadedMaxOrdinal = 0,
  } = input;
  if (digest.unreadIds.length === 0) return NO_UNREAD_IDS;
  const effectiveViewportRect = resolveValidEffectiveViewportRect(viewportRect, dockRect);
  if (!effectiveViewportRect && !historyFocused) return NO_UNREAD_IDS;

  const isBelow = (id: string): boolean => {
    const rect = effectiveViewportRect ? getRowRect(id) : null;
    if (rect && effectiveViewportRect && Number.isFinite(rect.height) && rect.height > 0) {
      return !isFollowingLiveTail &&
        !isUnreadMessageAboveViewport(rect, effectiveViewportRect) &&
        isUnreadMessageBelowViewport(rect, effectiveViewportRect);
    }
    const rowIndex = getRowIndex(id);
    if (rowIndex !== undefined) return rowIndex >= windowEnd;
    const ord = getUnreadOrdinal?.(id) ?? 0;
    if (ord > 0 && loadedMinOrdinal > 0 && ord < loadedMinOrdinal) return false;
    // Background unread hints can precede the resumed transcript.
    if (ord > 0 && loadedMaxOrdinal > 0 && ord > loadedMaxOrdinal) return !isFollowingLiveTail;
    return historyFocused;
  };
  return digest.unreadIds.filter(isBelow);
}

export interface ThreadScopedUnreadDigestState {
  readonly threadId: string;
  readonly digest: UnreadAssistantDigest;
}

export function createUnreadDigestPublishKey(
  threadId: string,
  digest: UnreadAssistantDigest,
): string {
  return [
    threadId,
    digest.count,
    digest.overflowed ? 1 : 0,
    digest.belowUnreadIds?.join(",") ?? "",
    digest.firstUnreadId ?? "",
    digest.unreadIds.join(","),
  ].join(":");
}

export function selectThreadScopedUnreadDigest(
  state: ThreadScopedUnreadDigestState,
  activeThreadId: string,
  emptyDigest: UnreadAssistantDigest,
): UnreadAssistantDigest {
  return state.threadId === activeThreadId ? state.digest : emptyDigest;
}

export function collectLoadedUnreadIdsAboveViewport(
  input: Pick<
    UnreadBelowViewportInput,
    "digest" | "viewportRect" | "dockRect" | "getRowRect" | "getRowIndex"
  > & { readonly windowStart: number },
): readonly string[] {
  const { digest, viewportRect, dockRect = null, windowStart, getRowRect, getRowIndex } = input;
  if (digest.count === 0) return [];
  const effectiveViewportRect = resolveValidEffectiveViewportRect(viewportRect, dockRect);
  if (!effectiveViewportRect || effectiveViewportRect.height <= 0) return [];

  return digest.unreadIds.filter((id) => {
    const rect = getRowRect(id);
    if (rect && Number.isFinite(rect.height) && rect.height > 0) {
      return isUnreadMessageAboveViewport(rect, effectiveViewportRect);
    }
    const rowIndex = getRowIndex(id);
    return rowIndex !== undefined && rowIndex < windowStart;
  });
}

export interface ThreadUnreadAssistantReplyTracker {
  sync(input: ThreadUnreadAssistantReplySyncInput): {
    readonly changed: boolean;
    readonly unreadIds: ReadonlySet<string>;
  };
  markAllRead(through?: number): void;
  markRead(messageId: string): boolean;
  markManyRead(messageIds: Iterable<string>): number;
  isUnread(messageId: string): boolean;
  isShimmerEligible(messageId: string): boolean;
  getUnreadIds(): ReadonlySet<string>;
  getShimmerUnreadIds(): ReadonlySet<string>;
  getUnreadOrdinal(messageId: string): number;
  getDigest(): UnreadAssistantDigest;
  getLastReadOrdinal(): number;
}

export function createThreadUnreadAssistantReplyTracker(options: {
  readonly threadId: string;
  readonly highWaterStore?: ThreadReadHighWaterStore;
  readonly maxUnreadIds?: number;
}): ThreadUnreadAssistantReplyTracker {
  const { threadId } = options;
  const highWaterStore = options.highWaterStore ?? threadReadHighWaterStore;
  const maxUnreadIds = Math.max(
    1,
    options.maxUnreadIds ?? MAX_UNREAD_ASSISTANT_MESSAGE_IDS,
  );

  let paneVisible = true;
  let currentReadAboveOnly = false;
  let baselineSettled = false;
  let baselineMinOrdinal = 0;
  let lastReadOrdinal = 0;
  let unverifiedEarlierCeiling = Infinity;
  let maxContiguousObservedOrdinal = 0;
  let orderCounter = 0;
  let lastOwnUserId = "";
  let lastOwnUserOrdinal = 0;
  const readOrdinalsAboveWatermark = new Set<number>();
  const seenIds = new Set<string>();
  const consumedIds = new Set<string>();
  const unreadIds = new Set<string>();
  const shimmerUnreadIds = new Set<string>();
  const ordinalById = new Map<string, number>();
  const orderById = new Map<string, number>();

  const advanceHighWater = (ordinal: number): void => {
    if (ordinal <= lastReadOrdinal) return;
    lastReadOrdinal = highWaterStore.advance(threadId, ordinal);
    if (ordinal > lastReadOrdinal) {
      lastReadOrdinal = ordinal;
    }
  };

  const recordReadOrdinal = (ordinal: number): void => {
    if (ordinal > lastReadOrdinal) {
      readOrdinalsAboveWatermark.add(ordinal);
    }
  };

  const persistRemainingReadOrdinalsAbove = (): void => {
    if (!highWaterStore.syncReadOrdinalsAbove) return;
    if (currentReadAboveOnly && highWaterStore.read(threadId) === null) return;
    highWaterStore.syncReadOrdinalsAbove(
      threadId,
      [...readOrdinalsAboveWatermark],
      lastReadOrdinal,
    );
  };

  /**
   * Advances persisted `lastReadOrdinal` only up to the highest contiguous read
   * ordinal strictly below both the smallest pending unread reply ordinal AND
   * any unverified earlier-page ordinal ceiling. Out-of-order read ordinals
   * above that boundary are persisted in `readOrdinalsAbove` so refreshes never
   * re-notify already-read replies while still protecting earlier unreads.
   */
  const flushContiguousHighWater = (): void => {
    if (currentReadAboveOnly) {
      persistRemainingReadOrdinalsAbove();
      return;
    }
    let minUnreadOrdinal = Infinity;
    let hasUnorderedUnread = false;
    for (const id of unreadIds) {
      const ord = ordinalById.get(id) ?? 0;
      if (ord <= 0) {
        hasUnorderedUnread = true;
        break;
      }
      if (ord < minUnreadOrdinal) {
        minUnreadOrdinal = ord;
      }
    }
    // A background refresh may have added earlier replies since the last sync.
    for (const [, ord] of highWaterStore.readUnreadReplies?.(threadId) ?? NO_UNREAD_REPLIES) {
      if (!readOrdinalsAboveWatermark.has(ord)) minUnreadOrdinal = Math.min(minUnreadOrdinal, ord);
    }
    if (!hasUnorderedUnread) {
      const effectiveCeiling = Math.min(minUnreadOrdinal, unverifiedEarlierCeiling);
      let maxSafeRead = lastReadOrdinal;
      for (const ord of readOrdinalsAboveWatermark) {
        if (ord < effectiveCeiling && ord > maxSafeRead) {
          maxSafeRead = ord;
        }
      }
      if (maxSafeRead > lastReadOrdinal) {
        advanceHighWater(maxSafeRead);
      }
    }
    for (const ord of [...readOrdinalsAboveWatermark]) {
      if (ord <= lastReadOrdinal) {
        readOrdinalsAboveWatermark.delete(ord);
      }
    }
    persistRemainingReadOrdinalsAbove();
  };

  const orderedUnreadIds = (): string[] =>
    [...unreadIds].sort((a, b) => {
      const ordA = ordinalById.get(a) ?? 0;
      const ordB = ordinalById.get(b) ?? 0;
      if (ordA > 0 && ordB > 0 && ordA !== ordB) return ordA - ordB;
      if (ordA > 0 && ordB <= 0) return -1;
      if (ordB > 0 && ordA <= 0) return 1;
      return (orderById.get(a) ?? 0) - (orderById.get(b) ?? 0);
    });

  /**
   * Keeps the shimmer animation set bounded to the newest `maxUnreadIds` replies
   * WITHOUT ever evicting or falsely marking the earliest unread replies as read.
   */
  const syncShimmerCap = (): void => {
    shimmerUnreadIds.clear();
    if (unreadIds.size === 0) return;
    if (unreadIds.size <= maxUnreadIds) {
      for (const id of unreadIds) shimmerUnreadIds.add(id);
      return;
    }
    const ordered = orderedUnreadIds();
    const start = Math.max(0, ordered.length - maxUnreadIds);
    for (let i = start; i < ordered.length; i += 1) {
      shimmerUnreadIds.add(ordered[i]!);
    }
  };

  const enqueueUnread = (messageId: string, ord: number): boolean => {
    const added = !unreadIds.has(messageId);
    if (added) {
      unreadIds.add(messageId);
      orderById.set(messageId, ++orderCounter);
    }
    ordinalById.set(messageId, ord);
    return added;
  };

  const removeUnread = (id: string): void => {
    unreadIds.delete(id);
    shimmerUnreadIds.delete(id);
    ordinalById.delete(id);
    orderById.delete(id);
  };

  const forgetUnread = (id: string): void => {
    removeUnread(id);
    consumedIds.add(id);
  };

  const clearThrough = (ordinal: number, includeUnordered: boolean): boolean => {
    let changed = false;
    for (const id of unreadIds) {
      const ord = ordinalById.get(id) ?? 0;
      if (ord > 0 ? ord <= ordinal : includeUnordered) {
        forgetUnread(id);
        changed = true;
      }
    }
    advanceHighWater(ordinal);
    return changed;
  };

  const computeDigest = (): UnreadAssistantDigest => {
    if (unreadIds.size === 0) {
      return {
        count: 0,
        overflowed: false,
        maxCount: maxUnreadIds,
        firstUnreadId: null,
        unreadIds: [],
      };
    }
    const ordered = orderedUnreadIds();
    return {
      count: ordered.length,
      overflowed: ordered.length > maxUnreadIds,
      maxCount: maxUnreadIds,
      firstUnreadId: ordered[0] ?? null,
      unreadIds: ordered,
    };
  };

  return {
    sync(input) {
      const {
        messages,
        rawMessages = messages,
        silentRunIds,
        focusedMatterByInputId,
        readAboveOnly = false,
        paneVisible: visible = true,
        baselineReady,
        historyFocused = false,
        hasMoreOlder = false,
      } = input;
      const resumed = !paneVisible && visible;
      const exitedReadAboveOnly = currentReadAboveOnly && !readAboveOnly;
      const returnedToFullStream = resumed || exitedReadAboveOnly;
      paneVisible = visible;
      currentReadAboveOnly = readAboveOnly;
      if (!baselineSettled && !baselineReady) return { changed: false, unreadIds };
      let changed = false;
      const stored = highWaterStore.readState?.(threadId);
      const pending = new Map(highWaterStore.readUnreadReplies?.(threadId));
      if (stored) {
        lastReadOrdinal = Math.max(lastReadOrdinal, stored.lastReadOrdinal);
        for (const ord of stored.readOrdinalsAbove) readOrdinalsAboveWatermark.add(ord);
        for (const id of unreadIds) {
          const ord = ordinalById.get(id) ?? 0;
          if (ord > 0 && (ord <= lastReadOrdinal || readOrdinalsAboveWatermark.has(ord) ||
              (highWaterStore.readUnreadReplies && !pending.has(id)))) {
            forgetUnread(id);
            changed = true;
          }
        }
      }
      if (!readAboveOnly) {
        for (const [id, ord] of pending) {
          if (ord > lastReadOrdinal && !readOrdinalsAboveWatermark.has(ord) && !consumedIds.has(id)) {
            changed = enqueueUnread(id, ord) || changed;
          }
        }
      }

      // A kept-alive pane has a frozen transcript. Only mirror shared state until
      // it becomes visible, without seeding, pruning or acknowledging anything.
      if (!visible) {
        syncShimmerCap();
        return { changed, unreadIds };
      }

      // In readAboveOnly mode (focused Matter slice), track only replies present in
      // this slice that sit above an existing full-stream watermark, so viewing them
      // via IntersectionObserver dwell marks only their own ordinals in
      // `readOrdinalsAbove` without advancing `lastReadOrdinal` or touching other Matters.
      if (readAboveOnly) {
        const previous = stored?.lastReadOrdinal ?? highWaterStore.read(threadId);
        if (previous === null) {
          return { changed, unreadIds };
        }
        lastReadOrdinal = Math.max(lastReadOrdinal, previous);
        const sliceEligible = new Set<string>();
        for (const msg of messages) {
          if (!isEligibleUnreadAssistantReply(msg, threadId, silentRunIds)) continue;
          const ord = normalizeMessageOrdinal(msg.ordinal);
          if (ord <= lastReadOrdinal || readOrdinalsAboveWatermark.has(ord) || consumedIds.has(msg.id)) {
            continue;
          }
          sliceEligible.add(msg.id);
          changed = enqueueUnread(msg.id, ord) || changed;
        }
        for (const id of [...unreadIds]) {
          if (!sliceEligible.has(id)) {
            removeUnread(id);
            changed = true;
          }
        }
        syncShimmerCap();
        return { changed, unreadIds };
      }

      const presentIds = new Set<string>();
      const silentIds = new Set<string>();
      let currentPageMinOrdinal = 0;
      let currentPageMaxOrdinal = 0;
      for (const msg of rawMessages) {
        if (msg.threadId && msg.threadId !== threadId) continue;
        presentIds.add(msg.id);
        if (msg.runId && silentRunIds?.has(msg.runId)) silentIds.add(msg.id);
        const ord = normalizeMessageOrdinal(msg.ordinal);
        if (ord > 0 && (!currentPageMinOrdinal || ord < currentPageMinOrdinal)) {
          currentPageMinOrdinal = ord;
        }
        currentPageMaxOrdinal = Math.max(currentPageMaxOrdinal, ord);
      }
      const eligibleIds = new Set<string>();
      const additions: UnreadReply[] = [];
      const removed: string[] = [];
      const initial = !baselineSettled;
      const own = historyFocused
        ? null
        : findLastOwnUserMessage(messages, threadId, focusedMatterByInputId);
      const ownOrdinal = normalizeMessageOrdinal(own?.message.ordinal);
      if (initial && historyFocused) {
        // A deep link can open a history slice before we know the live tail.
        // Prune explicit hidden IDs, but never advance across the unknown gap.
        unverifiedEarlierCeiling = lastReadOrdinal + 1;
      } else if (initial) {
        baselineSettled = true;
        baselineMinOrdinal = currentPageMinOrdinal;
        maxContiguousObservedOrdinal = currentPageMaxOrdinal;
        const previous = stored?.lastReadOrdinal ?? highWaterStore.read(threadId);
        if (previous === null) {
          // Seed only from visible replies. Higher tool ordinals may precede
          // the first readable token of an earlier streaming reply.
          let maxEligibleOrdinal = 0;
          for (const msg of messages) {
            if (!isEligibleUnreadAssistantReply(msg, threadId, silentRunIds)) continue;
            maxEligibleOrdinal = Math.max(maxEligibleOrdinal, normalizeMessageOrdinal(msg.ordinal));
            seenIds.add(msg.id);
            consumedIds.add(msg.id);
          }
          const seed = maxEligibleOrdinal || Math.max(0, baselineMinOrdinal - 1);
          lastReadOrdinal = highWaterStore.seedIfMissing(threadId, seed);
          lastOwnUserId = own?.message.id ?? "";
          lastOwnUserOrdinal = ownOrdinal;
          return { changed, unreadIds };
        }
        lastReadOrdinal = previous;
        unverifiedEarlierCeiling = hasMoreOlder && (!baselineMinOrdinal || baselineMinOrdinal > lastReadOrdinal + 1)
          ? lastReadOrdinal + 1
          : Infinity;
      }
      if (own) {
        if (unreadIds.size > 0 && !own.message.optimisticPrompt &&
            own.message.id !== lastOwnUserId && ownOrdinal > lastOwnUserOrdinal) {
          changed = clearThrough(ownOrdinal, true) || changed;
        }
        lastOwnUserId = own.message.id;
        lastOwnUserOrdinal = Math.max(lastOwnUserOrdinal, ownOrdinal);
      }

      const beforeOwnInput = own?.message.optimisticPrompt ? 0 : ownOrdinal;
      for (const msg of messages) {
        if (!isEligibleUnreadAssistantReply(msg, threadId, silentRunIds)) continue;
        eligibleIds.add(msg.id);
        const ord = normalizeMessageOrdinal(msg.ordinal);
        if (unreadIds.has(msg.id)) {
          seenIds.add(msg.id);
          if (ord > 0 && ordinalById.get(msg.id) !== ord) {
            ordinalById.set(msg.id, ord);
            additions.push([msg.id, ord]);
            changed = true;
          }
          continue;
        }
        if (historyFocused) continue;
        if (seenIds.has(msg.id)) {
          if (consumedIds.has(msg.id)) recordReadOrdinal(ord);
          continue;
        }
        seenIds.add(msg.id);
        if (initial && !ord) continue;
        if ((ord > 0 && (ord <= lastReadOrdinal || ord < beforeOwnInput || readOrdinalsAboveWatermark.has(ord))) ||
            consumedIds.has(msg.id)) {
          consumedIds.add(msg.id);
          continue;
        }

        // Catch-up and earlier history still need dwell, even at the live tail.
        const earlier = ord > 0 && (ord < baselineMinOrdinal ||
          (unverifiedEarlierCeiling < Infinity && ord < maxContiguousObservedOrdinal));
        if (!initial && !returnedToFullStream && !earlier && input.isActivelyFollowing) {
          consumedIds.add(msg.id);
          recordReadOrdinal(ord);
        } else {
          enqueueUnread(msg.id, ord);
          if (ord > 0) additions.push([msg.id, ord]);
          changed = true;
        }
      }

      // A raw page edge can itself be hidden (e.g. a tool-settled sign-off).
      // Only absent IDs can belong to a different page.
      for (const id of unreadIds) {
        if (eligibleIds.has(id)) continue;
        const present = presentIds.has(id);
        const ord = ordinalById.get(id) ?? 0;
        if (!present && (historyFocused || (ord > 0 &&
            (ord > currentPageMaxOrdinal || ord < currentPageMinOrdinal)))) continue;
        if (silentIds.has(id)) {
          removeUnread(id);
        } else {
          forgetUnread(id);
          if (present) recordReadOrdinal(ord);
        }
        removed.push(id);
        changed = true;
      }
      if (additions.length || removed.length) {
        highWaterStore.updateUnreadReplies?.(threadId, additions, removed);
      }
      if (historyFocused) {
        syncShimmerCap();
        if (changed) flushContiguousHighWater();
        return { changed, unreadIds };
      }

      // Update unverified earlier-page ceiling on non-historyFocused syncs:
      // - If a reconnect/resync snapshot jumps past previously observed history
      //   while `hasMoreOlder` is still true, protect the skipped range starting
      //   at `maxContiguousObservedOrdinal + 1`.
      // - Once upward pagination reaches `unverifiedEarlierCeiling` (or
      //   `lastReadOrdinal + 1`) or exhausts earlier pages (`!hasMoreOlder`),
      //   lift the ceiling so contiguous high-water advancement can resume.
      if (
        hasMoreOlder &&
        maxContiguousObservedOrdinal > 0 &&
        currentPageMinOrdinal > maxContiguousObservedOrdinal + 1
      ) {
        unverifiedEarlierCeiling = Math.min(
          unverifiedEarlierCeiling,
          maxContiguousObservedOrdinal + 1,
        );
      }
      if (!hasMoreOlder) {
        unverifiedEarlierCeiling = Infinity;
      } else if (
        unverifiedEarlierCeiling < Infinity &&
        currentPageMinOrdinal > 0 &&
        currentPageMinOrdinal <= Math.max(unverifiedEarlierCeiling, lastReadOrdinal + 1)
      ) {
        unverifiedEarlierCeiling = Infinity;
      }
      if (currentPageMaxOrdinal > maxContiguousObservedOrdinal) {
        maxContiguousObservedOrdinal = currentPageMaxOrdinal;
      }

      syncShimmerCap();
      flushContiguousHighWater();
      return { changed, unreadIds };
    },

    markAllRead(through) {
      if (!paneVisible || currentReadAboveOnly) return;
      if (through === undefined) {
        through = lastReadOrdinal;
        for (const ord of ordinalById.values()) through = Math.max(through, ord);
        for (const [, ord] of highWaterStore.readUnreadReplies?.(threadId) ?? NO_UNREAD_REPLIES) {
          through = Math.max(through, ord);
        }
      }
      clearThrough(through, true);
      flushContiguousHighWater();
    },

    markRead(messageId) {
      return this.markManyRead([messageId]) > 0;
    },

    markManyRead(messageIds) {
      if (!paneVisible) return 0;
      const marked: string[] = [];
      for (const messageId of messageIds) {
        if (!messageId || !unreadIds.has(messageId)) continue;
        const ord = ordinalById.get(messageId) ?? 0;
        forgetUnread(messageId);
        recordReadOrdinal(ord);
        marked.push(messageId);
      }
      if (marked.length > 0) {
        syncShimmerCap();
        flushContiguousHighWater();
        // The bounded list of out-of-order ordinals may not retain every
        // acknowledgement in a large batch. Always remove those exact IDs.
        highWaterStore.updateUnreadReplies?.(threadId, [], marked);
      }
      return marked.length;
    },

    isUnread(messageId) {
      return unreadIds.has(messageId);
    },

    isShimmerEligible(messageId) {
      return shimmerUnreadIds.has(messageId);
    },

    getUnreadIds() {
      return unreadIds;
    },

    getShimmerUnreadIds() {
      return shimmerUnreadIds;
    },

    getUnreadOrdinal(messageId) {
      return ordinalById.get(messageId) ?? 0;
    },

    getDigest() {
      return computeDigest();
    },

    getLastReadOrdinal() {
      return lastReadOrdinal;
    },
  };
}

// Dense low-range thresholds ensure tall replies reliably cross the 120px
// visibility gate without polling scroll events on the main thread.
export const UNREAD_SHIMMER_INTERSECTION_THRESHOLDS: readonly number[] = [
  0, 0.005, 0.01, 0.015, 0.02, 0.025, 0.03, 0.035, 0.04, 0.045, 0.05,
  ...Array.from({ length: 30 }, (_, index) => (index + 6) / 100),
  0.5,
];

export interface UnreadShimmerTargetNode {
  readonly isConnected: boolean;
  getBoundingClientRect(): ViewportRectLike;
}

export interface UnreadShimmerRowNode {
  readonly isConnected: boolean;
  hasAttribute(name: string): boolean;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

export interface UnreadShimmerIntersectionEntry
  extends UnreadReplyIntersectionLike {
  readonly target: UnreadShimmerTargetNode;
}

export interface UnreadShimmerObserverLike {
  observe(target: UnreadShimmerTargetNode): void;
  unobserve(target: UnreadShimmerTargetNode): void;
  disconnect(): void;
}

export interface UnreadShimmerMessageDomBinding {
  readonly row: UnreadShimmerRowNode;
  readonly target: UnreadShimmerTargetNode;
}

export interface UnreadReplyViewportControllerOptions<
  TViewport extends UnreadShimmerTargetNode = UnreadShimmerTargetNode,
> {
  readonly checkUserAttentive: () => boolean;
  readonly createObserver: (
    callback: (entries: readonly UnreadShimmerIntersectionEntry[]) => void,
    options: {
      readonly root: TViewport;
      readonly rootMargin: string;
      readonly threshold: readonly number[];
    },
  ) => UnreadShimmerObserverLike | null;
  readonly getDockRect?: (viewport: TViewport) => ViewportRectLike | null;
  /** Returns true while a programmatic reveal glide is driving the viewport. */
  /** Returns true while programmatic locate/reveal (glide or pin) owns viewport scrolling. */
  readonly isProgrammaticRevealActive?: (viewport: TViewport) => boolean;
  readonly onUnreadChanged?: (tracker: ThreadUnreadAssistantReplyTracker) => void;
  readonly prefersReducedMotion?: () => boolean;
  readonly setTimeout?: (callback: () => void, ms: number) => number;
  readonly clearTimeout?: (timerId: number) => void;
  readonly dwellMs?: number;
  readonly staggerMs?: number;
  readonly staggerBatchWindowMs?: number;
  readonly maxStaggerSteps?: number;
  readonly veilDurationMs?: number;
  readonly reducedDurationMs?: number;
  readonly cleanupBufferMs?: number;
}

export interface UnreadReplyViewportController<
  TViewport extends UnreadShimmerTargetNode = UnreadShimmerTargetNode,
> {
  sync(input: {
    readonly tracker: ThreadUnreadAssistantReplyTracker;
    readonly isUserAttentive: boolean;
    readonly viewport: TViewport | null;
    readonly resolveMessageDom: (
      messageId: string,
    ) => UnreadShimmerMessageDomBinding | null;
  }): void;
  /**
   * Re-evaluates all currently observed unread targets against the live
   * effective viewport. Returns `true` when active and `onUnreadChanged` was
   * notified.
   */
  recheck(): boolean;
  tearDown(clearActiveShimmers: boolean): void;
}

/**
 * Coordinates IntersectionObserver visibility gating, dwell/stagger timers,
 * rect re-verification, and `data-unread-shimmer` lifecycle so only unread
 * replies currently inside the unobscured viewport shimmer and advance read
 * state.
 */
export function createUnreadReplyViewportController<
  TViewport extends UnreadShimmerTargetNode = UnreadShimmerTargetNode,
>(
  options: UnreadReplyViewportControllerOptions<TViewport>,
): UnreadReplyViewportController<TViewport> {
  const scheduleTimeout =
    options.setTimeout ??
    ((callback: () => void, ms: number) => globalThis.setTimeout(callback, ms) as unknown as number);
  const cancelTimeout =
    options.clearTimeout ??
    ((timerId: number) => {
      globalThis.clearTimeout(timerId);
    });
  const getDockRect = options.getDockRect ?? (() => null);
  const isProgrammaticRevealActive =
    options.isProgrammaticRevealActive ?? (() => false);
  const readReducedMotion = options.prefersReducedMotion ?? (() => false);
  const dwellMs = options.dwellMs ?? UNREAD_SHIMMER_DWELL_MS;
  const staggerStepMs = options.staggerMs ?? UNREAD_SHIMMER_STAGGER_MS;
  const staggerBatchWindowMs =
    options.staggerBatchWindowMs ?? UNREAD_SHIMMER_STAGGER_BATCH_WINDOW_MS;
  const maxStaggerSteps =
    options.maxStaggerSteps ?? UNREAD_SHIMMER_MAX_STAGGER_STEPS;
  const veilDurationMs =
    options.veilDurationMs ?? UNREAD_SHIMMER_VEIL_DURATION_MS;
  const reducedDurationMs =
    options.reducedDurationMs ?? UNREAD_SHIMMER_REDUCED_DURATION_MS;
  const cleanupBufferMs =
    options.cleanupBufferMs ?? UNREAD_SHIMMER_CLEANUP_BUFFER_MS;

  let observerGeneration = 0;
  let shimmerGeneration = 0;
  let observer: UnreadShimmerObserverLike | null = null;
  let root: TViewport | null = null;
  let activeTracker: ThreadUnreadAssistantReplyTracker | null = null;
  let rootMarginBottomInset = -1;
  const observedById = new Map<string, UnreadShimmerTargetNode>();
  const metaByTarget = new WeakMap<
    UnreadShimmerTargetNode,
    { readonly messageId: string; readonly row: UnreadShimmerRowNode }
  >();
  const dwellTimers = new Map<string, number>();
  const staggerTimers = new Map<string, number>();
  const cleanupTimers = new Map<
    string,
    { readonly timer: number; readonly row: UnreadShimmerRowNode }
  >();
  let batchCount = 0;
  let batchResetTimer: number | null = null;

  const cancelPendingDwell = (messageId: string): void => {
    const dwell = dwellTimers.get(messageId);
    if (dwell !== undefined) {
      cancelTimeout(dwell);
      dwellTimers.delete(messageId);
    }
  };

  /**
   * Disconnects unread observation and pending dwell timers without cancelling
   * already-earned decorative shimmer stagger animations for the same viewport.
   */
  const disconnectObserverOnly = (): void => {
    observerGeneration += 1;
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    activeTracker = null;
    rootMarginBottomInset = -1;
    observedById.clear();
    for (const timer of dwellTimers.values()) {
      cancelTimeout(timer);
    }
    dwellTimers.clear();
  };

  const tearDown = (clearActiveShimmers: boolean): void => {
    disconnectObserverOnly();
    shimmerGeneration += 1;
    root = null;
    for (const timer of staggerTimers.values()) {
      cancelTimeout(timer);
    }
    staggerTimers.clear();
    if (batchResetTimer !== null) {
      cancelTimeout(batchResetTimer);
      batchResetTimer = null;
    }
    batchCount = 0;
    if (clearActiveShimmers) {
      for (const { timer, row } of cleanupTimers.values()) {
        cancelTimeout(timer);
        if (row.isConnected) {
          row.removeAttribute("data-unread-shimmer");
        }
      }
      cleanupTimers.clear();
    }
  };

  /**
   * Verifies that an unread reply still satisfies read-acknowledgement rules.
   * Deliberately decoupled from `data-chat-reveal-highlight` so jump-reveal
   * animation never blocks advancing `firstUnreadId` / read state.
   */
  const canAcknowledgeReadNow = (
    generation: number,
    tracker: ThreadUnreadAssistantReplyTracker,
    messageId: string,
    row: UnreadShimmerRowNode,
    target: UnreadShimmerTargetNode,
    observerViewport: TViewport,
  ): boolean => {
    if (generation !== observerGeneration) return false;
    if (!options.checkUserAttentive()) return false;
    if (isProgrammaticRevealActive(observerViewport)) return false;
    if (!tracker.isUnread(messageId)) return false;
    if (
      !row.isConnected ||
      !target.isConnected ||
      !observerViewport.isConnected
    ) {
      return false;
    }
    const effectiveViewportRect = computeEffectiveViewportRect(
      observerViewport.getBoundingClientRect(),
      getDockRect(observerViewport),
    );
    return isRectQualifiedInViewport(
      target.getBoundingClientRect(),
      effectiveViewportRect,
    );
  };

  const isRevealHighlightActiveOrPending = (row: UnreadShimmerRowNode): boolean =>
    row.hasAttribute("data-chat-reveal-highlight") ||
    row.hasAttribute("data-chat-reveal-pending");

  const playShimmerNow = (
    expectedShimmerGeneration: number,
    messageId: string,
    row: UnreadShimmerRowNode,
    target: UnreadShimmerTargetNode,
    observerViewport: TViewport,
    reduced: boolean,
  ): void => {
    if (expectedShimmerGeneration !== shimmerGeneration) return;
    if (!options.checkUserAttentive()) return;
    if (isProgrammaticRevealActive(observerViewport)) return;
    if (!row.isConnected || !target.isConnected || !observerViewport.isConnected) {
      return;
    }
    if (isRevealHighlightActiveOrPending(row)) return;
    const effectiveViewportRect = computeEffectiveViewportRect(
      observerViewport.getBoundingClientRect(),
      getDockRect(observerViewport),
    );
    if (!isRectQualifiedInViewport(target.getBoundingClientRect(), effectiveViewportRect)) {
      return;
    }

    const prevCleanup = cleanupTimers.get(messageId);
    if (prevCleanup) {
      cancelTimeout(prevCleanup.timer);
      cleanupTimers.delete(messageId);
    }
    row.setAttribute("data-unread-shimmer", "active");
    const durationMs =
      (reduced ? reducedDurationMs : veilDurationMs) + cleanupBufferMs;
    const timer = scheduleTimeout(() => {
      if (row.isConnected) {
        row.removeAttribute("data-unread-shimmer");
      }
      cleanupTimers.delete(messageId);
    }, durationMs);
    cleanupTimers.set(messageId, { timer, row });
  };

  /**
   * Commits read progression immediately after dwell, decoupled from decorative
   * shimmer stagger so stagger delays never block `markRead` or high-water
   * advancement.
   */
  const commitReadAndScheduleShimmer = (
    generation: number,
    tracker: ThreadUnreadAssistantReplyTracker,
    messageId: string,
    row: UnreadShimmerRowNode,
    target: UnreadShimmerTargetNode,
    observerViewport: TViewport,
  ): void => {
    if (
      !canAcknowledgeReadNow(
        generation,
        tracker,
        messageId,
        row,
        target,
        observerViewport,
      )
    ) {
      return;
    }

    const shouldAnimateShimmer =
      tracker.isShimmerEligible(messageId) &&
      !isRevealHighlightActiveOrPending(row);
    const expectedShimmerGeneration = shimmerGeneration;

    if (!tracker.markRead(messageId)) return;
    if (observer) {
      observer.unobserve(target);
    }
    observedById.delete(messageId);
    if (tracker.getUnreadIds().size === 0) {
      disconnectObserverOnly();
    }
    options.onUnreadChanged?.(tracker);

    if (!shouldAnimateShimmer || expectedShimmerGeneration !== shimmerGeneration) {
      return;
    }

    const reduced = readReducedMotion();
    const delayMs = reduced
      ? 0
      : Math.min(batchCount, maxStaggerSteps) * staggerStepMs;
    batchCount += 1;
    if (batchResetTimer !== null) {
      cancelTimeout(batchResetTimer);
    }
    batchResetTimer = scheduleTimeout(() => {
      batchCount = 0;
      batchResetTimer = null;
    }, staggerBatchWindowMs);

    if (delayMs > 0) {
      const staggerTimer = scheduleTimeout(() => {
        staggerTimers.delete(messageId);
        playShimmerNow(
          expectedShimmerGeneration,
          messageId,
          row,
          target,
          observerViewport,
          reduced,
        );
      }, delayMs);
      staggerTimers.set(messageId, staggerTimer);
    } else {
      playShimmerNow(
        expectedShimmerGeneration,
        messageId,
        row,
        target,
        observerViewport,
        reduced,
      );
    }
  };

  const evaluateObservedNode = (
    generation: number,
    tracker: ThreadUnreadAssistantReplyTracker,
    messageId: string,
    row: UnreadShimmerRowNode,
    target: UnreadShimmerTargetNode,
    observerViewport: TViewport,
    effectiveViewportRect: ViewportRectLike,
  ): void => {
    if (!tracker.isUnread(messageId) || !row.isConnected || !target.isConnected) {
      observer?.unobserve(target);
      observedById.delete(messageId);
      cancelPendingDwell(messageId);
      return;
    }
    if (
      isRectQualifiedInViewport(
        target.getBoundingClientRect(),
        effectiveViewportRect,
      )
    ) {
      if (!dwellTimers.has(messageId)) {
        const dwellTimer = scheduleTimeout(() => {
          dwellTimers.delete(messageId);
          commitReadAndScheduleShimmer(
            generation,
            tracker,
            messageId,
            row,
            target,
            observerViewport,
          );
        }, dwellMs);
        dwellTimers.set(messageId, dwellTimer);
      }
    } else {
      cancelPendingDwell(messageId);
    }
  };

  const computeDockBottomInset = (viewport: TViewport): number => {
    const vpRect = viewport.getBoundingClientRect();
    if (!Number.isFinite(vpRect.height) || vpRect.height <= 0) return 0;
    const effectiveRect = computeEffectiveViewportRect(
      vpRect,
      getDockRect(viewport),
    );
    const rawBottomInset = Math.max(
      0,
      Math.round(vpRect.bottom - effectiveRect.bottom),
    );
    // Isolate IntersectionObserver's technical >= 1px root-box requirement here
    // so `computeEffectiveViewportRect` still reports true `height: 0` when
    // fully occluded by `.chat-dock` and `isRectQualifiedInViewport` rejects it.
    return Math.min(rawBottomInset, Math.max(0, Math.floor(vpRect.height - 1)));
  };

  return {
    sync({ tracker, isUserAttentive: attentive, viewport, resolveMessageDom }) {
      const unreadIds = tracker.getUnreadIds();
      if (!attentive || !viewport) {
        tearDown(false);
        return;
      }
      if (root && root !== viewport) {
        tearDown(false);
      }
      if (unreadIds.size === 0) {
        disconnectObserverOnly();
        return;
      }

      const nextDockBottomInset = computeDockBottomInset(viewport);
      if (observer) {
        if (activeTracker !== tracker) {
          tearDown(false);
        } else if (Math.abs(nextDockBottomInset - rootMarginBottomInset) >= 4) {
          disconnectObserverOnly();
        }
      }

      if (!observer) {
        observerGeneration += 1;
        const generation = observerGeneration;
        const observerViewport = viewport;
        const dockBottomInset = nextDockBottomInset;
        const rootMargin =
          dockBottomInset > 0 ? `0px 0px -${dockBottomInset}px 0px` : "0px";

        const created = options.createObserver(
          (entries) => {
            if (generation !== observerGeneration) return;
            if (!options.checkUserAttentive()) return;
            if (!observerViewport.isConnected) return;
            if (isProgrammaticRevealActive(observerViewport)) return;
            const effectiveViewportRect = computeEffectiveViewportRect(
              observerViewport.getBoundingClientRect(),
              getDockRect(observerViewport),
            );
            for (const entry of entries) {
              const meta = metaByTarget.get(entry.target);
              if (!meta) continue;
              evaluateObservedNode(
                generation,
                tracker,
                meta.messageId,
                meta.row,
                entry.target,
                observerViewport,
                effectiveViewportRect,
              );
            }
            options.onUnreadChanged?.(tracker);
          },
          {
            root: observerViewport,
            rootMargin,
            threshold: UNREAD_SHIMMER_INTERSECTION_THRESHOLDS,
          },
        );
        if (!created) {
          return;
        }
        observer = created;
        root = observerViewport;
        activeTracker = tracker;
        rootMarginBottomInset = dockBottomInset;
      }

      // Unobserve nodes that are no longer unread or detached from DOM.
      for (const [id, el] of [...observedById.entries()]) {
        if (!unreadIds.has(id) || !el.isConnected) {
          observer.unobserve(el);
          observedById.delete(id);
          cancelPendingDwell(id);
        }
      }

      // Observe mounted unread assistant reply readable nodes, rebinding cleanly
      // whenever a message's target node changes (e.g. truncated body hydration
      // replacing or populating `.chat-markdown`) or temporarily disappears.
      for (const id of unreadIds) {
        const dom = resolveMessageDom(id);
        const prevTarget = observedById.get(id);
        if (!dom) {
          if (prevTarget) {
            observer.unobserve(prevTarget);
            observedById.delete(id);
            cancelPendingDwell(id);
          }
          continue;
        }
        if (prevTarget && prevTarget === dom.target && prevTarget.isConnected) {
          metaByTarget.set(dom.target, { messageId: id, row: dom.row });
          continue;
        }
        if (prevTarget) {
          observer.unobserve(prevTarget);
          observedById.delete(id);
          cancelPendingDwell(id);
        }
        metaByTarget.set(dom.target, { messageId: id, row: dom.row });
        observedById.set(id, dom.target);
        observer.observe(dom.target);
      }
    },
    recheck() {
      if (!observer || !root || !activeTracker) return false;
      const generation = observerGeneration;
      const tracker = activeTracker;
      const observerViewport = root;
      if (
        !observerViewport.isConnected ||
        !options.checkUserAttentive() ||
        isProgrammaticRevealActive(observerViewport)
      ) {
        return false;
      }
      const effectiveViewportRect = computeEffectiveViewportRect(
        observerViewport.getBoundingClientRect(),
        getDockRect(observerViewport),
      );
      for (const [messageId, target] of [...observedById.entries()]) {
        const meta = metaByTarget.get(target);
        if (!meta) continue;
        evaluateObservedNode(
          generation,
          tracker,
          messageId,
          meta.row,
          target,
          observerViewport,
          effectiveViewportRect,
        );
      }
      options.onUnreadChanged?.(tracker);
      return true;
    },
    tearDown,
  };
}
