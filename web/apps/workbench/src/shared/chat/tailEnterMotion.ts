export interface LiveTailRowMeta {
  readonly key: string;
  readonly kind:
    | "message"
    | "tool-group"
    | "run-fold"
    | "working-header"
    | "live-work"
    | "memory-sync";
  readonly role: "user" | "assistant" | "system" | "other";
  readonly messageIds: readonly string[];
  readonly attachmentIds: readonly string[];
}

export type LiveTailEnterTarget =
  | {
      readonly kind: "row";
      readonly key: string;
      readonly staggerIndex: number;
    }
  | {
      readonly kind: "attachment";
      readonly id: string;
      readonly staggerIndex: number;
    };

export interface LiveTailEnterTracker {
  threadId: string | null;
  baselineSettled: boolean;
  lastBaselineRevision: number | undefined;
  wasVisible: boolean;
  wasHistoryFocused: boolean;
  lastLaterCount: number;
  lastWindowJumpRevision: number;
  lastExpansionKey: string;
  seenRowKeys: Set<string>;
  seenMessageIds: Set<string>;
  seenAttachmentIds: Set<string>;
  lastRowKey: string | null;
}

export interface CollectLiveTailEnterOptions {
  readonly threadId: string;
  readonly visible: boolean;
  readonly baselineReady: boolean;
  /**
   * Optional monotonic server baseline revision (`liveSyncRevision`). When it
   * changes (e.g. fast WS reconnect catch-up), absorb the new state silently
   * even if React batched `baselineReady: true -> false -> true`.
   */
  readonly baselineRevision?: number;
  readonly historyFocused: boolean;
  readonly expansionKey: string;
  readonly windowStart: number;
  readonly windowEnd: number;
  readonly laterCount: number;
  readonly windowJumpRevision: number;
  readonly rows: readonly LiveTailRowMeta[];
  readonly trailingAttachmentIds: readonly string[];
  readonly excludedMessageIds?: ReadonlySet<string>;
}

const MAX_STAGGER_INDEX = 3;
const MAX_ANIMATED_TARGETS_PER_COMMIT = 8;

const NON_ENTERING_ROW_KINDS = new Set<LiveTailRowMeta["kind"]>([
  "run-fold",
  "working-header",
  "live-work",
]);

export function createLiveTailEnterTracker(): LiveTailEnterTracker {
  return {
    threadId: null,
    baselineSettled: false,
    lastBaselineRevision: undefined,
    wasVisible: false,
    wasHistoryFocused: false,
    lastLaterCount: 0,
    lastWindowJumpRevision: 0,
    lastExpansionKey: "",
    seenRowKeys: new Set(),
    seenMessageIds: new Set(),
    seenAttachmentIds: new Set(),
    lastRowKey: null,
  };
}

function absorbState(
  tracker: LiveTailEnterTracker,
  options: CollectLiveTailEnterOptions,
): void {
  for (const row of options.rows) {
    tracker.seenRowKeys.add(row.key);
    for (const messageId of row.messageIds) {
      tracker.seenMessageIds.add(messageId);
    }
    for (const attachmentId of row.attachmentIds) {
      tracker.seenAttachmentIds.add(attachmentId);
    }
  }
  for (const attachmentId of options.trailingAttachmentIds) {
    tracker.seenAttachmentIds.add(attachmentId);
  }
  tracker.lastRowKey =
    options.rows.length > 0 ? options.rows[options.rows.length - 1]!.key : null;
  tracker.lastLaterCount = options.laterCount;
  tracker.lastWindowJumpRevision = options.windowJumpRevision;
  tracker.lastExpansionKey = options.expansionKey;
  tracker.wasVisible = options.visible;
  tracker.wasHistoryFocused = options.historyFocused;
}

/**
 * Identifies newly arrived live tail rows and standalone tail attachment cards
 * that should play a lightweight compositor-only entrance transition.
 *
 * Strictly suppresses entrance animations on:
 * - initial mount / baseline hydration before the thread settles,
 * - thread switches and keep-alive tab visibility transitions (`false -> true`),
 * - upward history pagination prepends and `historyFocus` entry/exit,
 * - virtual sliding-window recycling, off-tail views, and window jumps,
 * - manual work-log / run-fold expand/collapse toggles (`expansionKey`),
 * - mid-thread insertions (handled by `ConversationMessagesInsertFlipBoundary`),
 * - promoted rows containing previously seen messages (e.g. tool-group merges),
 * - transient run chrome rows (`run-fold`, `working-header`, `live-work`), and
 * - messages already animated by local send motion or preview handover.
 */
export function collectLiveTailEnterTargets(
  tracker: LiveTailEnterTracker,
  options: CollectLiveTailEnterOptions,
): LiveTailEnterTarget[] {
  const {
    threadId,
    visible,
    baselineReady,
    baselineRevision,
    historyFocused,
    expansionKey,
    windowStart,
    windowEnd,
    laterCount,
    windowJumpRevision,
    rows,
    trailingAttachmentIds,
    excludedMessageIds,
  } = options;

  if (tracker.threadId !== threadId) {
    tracker.threadId = threadId;
    tracker.seenRowKeys = new Set();
    tracker.seenMessageIds = new Set();
    tracker.seenAttachmentIds = new Set();
    tracker.lastBaselineRevision = baselineRevision;
    tracker.baselineSettled = baselineReady && visible && !historyFocused;
    absorbState(tracker, options);
    return [];
  }

  if (
    baselineRevision !== undefined &&
    tracker.lastBaselineRevision !== baselineRevision
  ) {
    tracker.lastBaselineRevision = baselineRevision;
    tracker.baselineSettled = baselineReady && visible && !historyFocused;
    absorbState(tracker, options);
    return [];
  }

  if (!baselineReady) {
    tracker.baselineSettled = false;
    absorbState(tracker, options);
    return [];
  }

  if (!tracker.baselineSettled) {
    if (visible && !historyFocused) {
      tracker.baselineSettled = true;
    }
    absorbState(tracker, options);
    return [];
  }

  if (!visible || !tracker.wasVisible) {
    absorbState(tracker, options);
    return [];
  }

  if (historyFocused || tracker.wasHistoryFocused) {
    absorbState(tracker, options);
    return [];
  }

  if (
    laterCount > 0 ||
    tracker.lastLaterCount > 0 ||
    windowJumpRevision !== tracker.lastWindowJumpRevision ||
    expansionKey !== tracker.lastExpansionKey
  ) {
    absorbState(tracker, options);
    return [];
  }

  let lastSurvivingIndex = -1;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (tracker.seenRowKeys.has(rows[i]!.key)) {
      lastSurvivingIndex = i;
      break;
    }
  }

  // Full list replacement where zero previously seen rows survive (e.g. thread
  // snapshot reset) must never animate the entire transcript.
  if (tracker.seenRowKeys.size > 0 && lastSurvivingIndex === -1 && rows.length > 0) {
    absorbState(tracker, options);
    return [];
  }

  const rawTargets: Array<
    | { readonly kind: "row"; readonly key: string }
    | { readonly kind: "attachment"; readonly id: string }
  > = [];
  const emittedAttachmentIds = new Set<string>();
  const pushAttachmentIfUnseen = (attachmentId: string) => {
    if (
      !tracker.seenAttachmentIds.has(attachmentId) &&
      !emittedAttachmentIds.has(attachmentId)
    ) {
      emittedAttachmentIds.add(attachmentId);
      rawTargets.push({ kind: "attachment", id: attachmentId });
    }
  };

  if (
    lastSurvivingIndex >= windowStart &&
    lastSurvivingIndex < windowEnd &&
    lastSurvivingIndex < rows.length
  ) {
    const tailSurvivingRow = rows[lastSurvivingIndex]!;
    const tailRowExcluded =
      excludedMessageIds !== undefined &&
      tailSurvivingRow.messageIds.some((id) => excludedMessageIds.has(id));
    if (!tailRowExcluded) {
      for (const attachmentId of tailSurvivingRow.attachmentIds) {
        pushAttachmentIfUnseen(attachmentId);
      }
    }
  }

  const firstCandidateIndex = Math.max(lastSurvivingIndex + 1, windowStart);
  const clampedEnd = Math.min(windowEnd, rows.length);
  for (let i = firstCandidateIndex; i < clampedEnd; i += 1) {
    const row = rows[i]!;
    if (tracker.seenRowKeys.has(row.key)) continue;

    const hasAnySeenMessage = row.messageIds.some((id) =>
      tracker.seenMessageIds.has(id),
    );
    const hasExcludedMessage =
      excludedMessageIds !== undefined &&
      row.messageIds.some((id) => excludedMessageIds.has(id));

    const canAnimateRow =
      !NON_ENTERING_ROW_KINDS.has(row.kind) &&
      !hasAnySeenMessage &&
      !hasExcludedMessage &&
      !row.key.startsWith("hidden-attach:");

    if (canAnimateRow) {
      rawTargets.push({ kind: "row", key: row.key });
    } else if (!hasExcludedMessage) {
      for (const attachmentId of row.attachmentIds) {
        pushAttachmentIfUnseen(attachmentId);
      }
    }
  }

  for (const attachmentId of trailingAttachmentIds) {
    pushAttachmentIfUnseen(attachmentId);
  }

  absorbState(tracker, options);

  if (rawTargets.length === 0) return [];
  const bounded =
    rawTargets.length > MAX_ANIMATED_TARGETS_PER_COMMIT
      ? rawTargets.slice(-MAX_ANIMATED_TARGETS_PER_COMMIT)
      : rawTargets;

  return bounded.map((target, index) => ({
    ...target,
    staggerIndex: Math.min(index, MAX_STAGGER_INDEX),
  }));
}
