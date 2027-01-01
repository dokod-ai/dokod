export const CHANNEL_REPLY_PREFIX = "channel-reply:";
export const QUESTION_PREFIX = "question:";
export const REQUEST_CARD_PREFIX = "request-card:";
export const ROUTER_REPLY_REF_KIND = "router_reply";

const DRAWN_ONLY_PREFIXES = [
  "guest-conversation:",
  "proactive-suggestion:",
  "deliverables:",
  "dispatch:",
] as const;

export interface MessageContextCandidate {
  readonly id: string;
  readonly kind?: string;
  readonly runId?: string;
  readonly reference?: { readonly refKind?: string; readonly refId?: string } | null;
  readonly requestCard?: { readonly cardKind?: string; readonly requestId?: string } | null;
}

export type MessageContextTarget =
  | { readonly kind: "message"; readonly messageId: string }
  | { readonly kind: "reference"; readonly referenceKind: typeof ROUTER_REPLY_REF_KIND; readonly refId: string }
  | { readonly kind: "request_card"; readonly requestCardKind: string; readonly requestId: string };

/**
 * Parses a transcript jump target into the server MessageContext anchor kind.
 * Published channel replies and historical questions resolve through their
 * persisted `router_reply` reference items; request cards resolve through their
 * persisted `request_card` items.
 */
export function parseMessageContextTarget(targetId: string): MessageContextTarget {
  if (targetId.startsWith(CHANNEL_REPLY_PREFIX)) {
    const refId = targetId.slice(CHANNEL_REPLY_PREFIX.length).trim();
    if (refId) return { kind: "reference", referenceKind: ROUTER_REPLY_REF_KIND, refId };
  }
  if (targetId.startsWith(QUESTION_PREFIX)) {
    const refId = targetId.slice(QUESTION_PREFIX.length).trim();
    if (refId) return { kind: "reference", referenceKind: ROUTER_REPLY_REF_KIND, refId };
  }
  if (targetId.startsWith(REQUEST_CARD_PREFIX)) {
    const rest = targetId.slice(REQUEST_CARD_PREFIX.length);
    const sep = rest.indexOf(":");
    if (sep > 0) {
      const requestCardKind = rest.slice(0, sep).trim();
      const requestId = rest.slice(sep + 1).trim();
      if (requestCardKind && requestId) {
        return { kind: "request_card", requestCardKind, requestId };
      }
    }
  }
  return { kind: "message", messageId: targetId };
}

/** Whether `targetId` names a persisted attachment anchor (`channel-reply:`, `question:`, `request-card:`). */
export function isPersistedAttachmentTargetId(targetId: string): boolean {
  return parseMessageContextTarget(targetId).kind !== "message";
}

/**
 * Targets that exist only as client-synthesized timeline attachments with no
 * persisted Thread item, so the server cannot load a history page around them.
 */
export function isDrawnOnlyTarget(targetId: string): boolean {
  if (!targetId) return true;
  if (DRAWN_ONLY_PREFIXES.some((prefix) => targetId.startsWith(prefix))) return true;
  return (
    targetId === CHANNEL_REPLY_PREFIX ||
    targetId === QUESTION_PREFIX ||
    targetId === REQUEST_CARD_PREFIX
  );
}

/** Whether a loaded conversation message represents the requested jump target. */
export function matchesMessageContextTarget(
  message: MessageContextCandidate,
  target: MessageContextTarget,
): boolean {
  if (target.kind === "reference") {
    return (
      message.kind === "reference" &&
      message.reference?.refKind === target.referenceKind &&
      message.reference.refId === target.refId
    );
  }
  if (target.kind === "request_card") {
    return (
      message.kind === "request_card" &&
      message.requestCard?.cardKind === target.requestCardKind &&
      message.requestCard.requestId === target.requestId
    );
  }
  return message.id === target.messageId;
}

/** Finds the persisted message/reference/request_card backing `targetId` in a loaded window. */
export function findMessageForJumpTarget<T extends MessageContextCandidate>(
  messages: readonly T[],
  targetId: string,
): T | undefined {
  const target = parseMessageContextTarget(targetId);
  return messages.find((item) => matchesMessageContextTarget(item, target));
}

/** Returns the Run ID and reply ID of a loaded `router_reply` reference for `targetId`, if any. */
export function resolveRouterReplyTarget(
  messages: readonly MessageContextCandidate[],
  targetId: string,
): { readonly runId: string; readonly replyId: string } | undefined {
  const match = findMessageForJumpTarget(messages, targetId);
  if (
    match?.kind === "reference" &&
    match.reference?.refKind === ROUTER_REPLY_REF_KIND &&
    match.runId &&
    match.reference.refId
  ) {
    return { runId: match.runId, replyId: match.reference.refId };
  }
  return undefined;
}
