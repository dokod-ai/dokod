const SEND_MOTION_TTL_MS = 2500;
const MAX_PENDING_PULSES = 16;

export type UserSendMotionKind = "spring" | "settle";

interface PendingSendPulse {
  readonly scopeKey: string;
  readonly kind: UserSendMotionKind;
  readonly inputId?: string;
  readonly at: number;
}

const pendingPulses: PendingSendPulse[] = [];

function pruneExpired(now: number): void {
  while (
    pendingPulses.length > 0 &&
    now - pendingPulses[0]!.at > SEND_MOTION_TTL_MS
  ) {
    pendingPulses.shift();
  }
}

/**
 * Records a user-initiated send so the matching newly inserted user bubble
 * plays its entrance animation once (never on history loads, server echo
 * replacement, thread switches, or virtualizer remounts):
 * - `"spring"` (default): composer sends paired with upward `gpuPush`.
 * - `"settle"`: inline choice-pill quick replies that settle in place without
 *   pushing the transcript upward, bound to their exact `inputId` so concurrent
 *   composer sends or remote messages never cross-consume pulses.
 */
export function markRecentUserSend(
  scopeKey?: string,
  options?: {
    readonly kind?: UserSendMotionKind;
    readonly inputId?: string;
  },
): void {
  if (typeof performance === "undefined") return;
  const now = performance.now();
  pruneExpired(now);
  pendingPulses.push({
    scopeKey: scopeKey ?? "",
    kind: options?.kind ?? "spring",
    ...(options?.inputId ? { inputId: options.inputId } : {}),
    at: now,
  });
  if (pendingPulses.length > MAX_PENDING_PULSES) {
    pendingPulses.splice(0, pendingPulses.length - MAX_PENDING_PULSES);
  }
}

/**
 * Consumes one pending send pulse for `threadId` and returns its motion kind,
 * or `null` when no matching pulse exists.
 *
 * Pulses bound to an explicit `inputId` only match a message with that exact
 * `inputId` (checked first), while unscoped composer `"spring"` pulses never
 * match a message whose `inputId` already owns an explicit pulse.
 * When `allowDraftScope` is true (a freshly created thread mounting with its
 * first user message), also matches a pulse recorded under a draft composer
 * scope key (such as `computerId:agentKey` or `assistant:...`).
 */
export function consumeRecentUserSend(
  threadId: string,
  allowDraftScope = false,
  inputId?: string,
): UserSendMotionKind | null {
  if (typeof performance === "undefined") return null;
  const now = performance.now();
  pruneExpired(now);
  const scopeMatches = (item: PendingSendPulse): boolean =>
    item.scopeKey === threadId || (allowDraftScope && item.scopeKey !== "");

  if (inputId) {
    const exactIdx = pendingPulses.findIndex(
      (item) => item.inputId === inputId && scopeMatches(item),
    );
    if (exactIdx >= 0) {
      const [matched] = pendingPulses.splice(exactIdx, 1);
      return matched!.kind;
    }
  }

  let idx = pendingPulses.findIndex(
    (item) => !item.inputId && item.scopeKey === threadId,
  );
  if (idx < 0 && allowDraftScope) {
    idx = pendingPulses.findIndex(
      (item) => !item.inputId && item.scopeKey !== "",
    );
  }
  if (idx < 0) return null;
  const [matched] = pendingPulses.splice(idx, 1);
  return matched!.kind;
}

/** Clears queued send pulses for one scope (e.g. when entering or leaving a historical slice). */
export function clearRecentUserSends(scopeKey: string): void {
  if (!scopeKey) return;
  for (let i = pendingPulses.length - 1; i >= 0; i--) {
    if (pendingPulses[i]!.scopeKey === scopeKey) {
      pendingPulses.splice(i, 1);
    }
  }
}

/** Clears queued send pulses between unit tests. */
export function resetRecentUserSendsForTest(): void {
  pendingPulses.length = 0;
}

export interface UserSendEnterMessage {
  readonly id: string;
  readonly role: string;
  readonly input?: { readonly inputId?: string };
}

export interface UserSendEnterAnimation {
  readonly id: string;
  readonly kind: UserSendMotionKind;
}

export interface UserSendEnterTracker {
  threadId: string | null;
  historyFocused: boolean;
  seenUserIds: Set<string>;
  lastMessageId: string | null;
}

export function createUserSendEnterTracker(): UserSendEnterTracker {
  return {
    threadId: null,
    historyFocused: false,
    seenUserIds: new Set(),
    lastMessageId: null,
  };
}

function sendEnterIdentity(message: UserSendEnterMessage): string {
  return message.role === "user" && message.input?.inputId
    ? `client-submit:user:${message.input.inputId}`
    : message.id;
}

/**
 * Advances `tracker` for the currently rendered transcript slice and returns
 * the newly inserted live user messages that should play a send-enter
 * animation (`"spring"` or `"settle"`).
 *
 * Historical locate slices (`historyFocused: true`) and the restoration pass
 * returning from a historical slice back to the live transcript never consume
 * send pulses or replay entrance animations, and clear any stale pulses queued
 * for `threadId` while viewing history.
 */
export function collectUserSendEnterAnimations(
  tracker: UserSendEnterTracker,
  options: {
    readonly threadId: string;
    readonly messages: readonly UserSendEnterMessage[];
    readonly historyFocused?: boolean;
  },
): UserSendEnterAnimation[] {
  const { threadId, messages } = options;
  const historyFocused = Boolean(options.historyFocused);
  const sameThread = tracker.threadId === threadId;
  const wasHistoryFocused = sameThread && tracker.historyFocused;

  if (historyFocused || wasHistoryFocused) {
    clearRecentUserSends(threadId);
    tracker.threadId = threadId;
    tracker.historyFocused = historyFocused;
    tracker.seenUserIds = new Set();
    for (const m of messages) {
      if (m.role === "user") tracker.seenUserIds.add(sendEnterIdentity(m));
    }
    tracker.lastMessageId = messages.length
      ? sendEnterIdentity(messages[messages.length - 1]!)
      : null;
    return [];
  }

  const toAnimate: UserSendEnterAnimation[] = [];
  if (!sameThread) {
    tracker.threadId = threadId;
    tracker.historyFocused = false;
    tracker.seenUserIds = new Set();
    if (messages.length === 1 && messages[0]!.role === "user") {
      const motionKind = consumeRecentUserSend(
        threadId,
        true,
        messages[0]!.input?.inputId,
      );
      if (motionKind) {
        toAnimate.push({ id: messages[0]!.id, kind: motionKind });
      }
    }
    for (const m of messages) {
      if (m.role === "user") tracker.seenUserIds.add(sendEnterIdentity(m));
    }
  } else {
    const prevLastId = tracker.lastMessageId;
    const prevLastIndex = prevLastId
      ? messages.findIndex((m) => sendEnterIdentity(m) === prevLastId)
      : -1;
    const startIndex = prevLastIndex >= 0 ? prevLastIndex + 1 : 0;
    const allowDraftFallback = prevLastId === null && messages.length === 1;
    for (let i = messages.length - 1; i >= startIndex; i--) {
      const m = messages[i]!;
      if (m.role !== "user" || tracker.seenUserIds.has(sendEnterIdentity(m))) {
        continue;
      }
      const motionKind = consumeRecentUserSend(
        threadId,
        allowDraftFallback,
        m.input?.inputId,
      );
      if (motionKind) {
        toAnimate.push({ id: m.id, kind: motionKind });
      }
    }
    for (const m of messages) {
      if (m.role === "user") tracker.seenUserIds.add(sendEnterIdentity(m));
    }
  }
  tracker.lastMessageId = messages.length
    ? sendEnterIdentity(messages[messages.length - 1]!)
    : null;
  return toAnimate;
}

export const SEND_PUSH_EASING = "cubic-bezier(0.16, 1, 0.3, 1)";

export function computeSendPushDurationMs(pushPx: number): number {
  if (!Number.isFinite(pushPx) || pushPx <= 0) return 140;
  return Math.round(Math.min(175, Math.max(140, 130 + pushPx * 0.1)));
}
