import type { ConversationMessage } from "./models";
import { requestCardAttachmentId } from "../../../shared/chat/requestCardAttachmentId";
import {
  CHANNEL_REPLY_PREFIX,
  QUESTION_PREFIX,
  ROUTER_REPLY_REF_KIND,
} from "../../../shared/chat/messageContextTarget";

/** What the transcript draws right now. */
export interface DrawnTranscript {
  /** Loaded messages, including those the transcript shows as a card or a published reply instead. */
  readonly loadedMessages: readonly ConversationMessage[];
  hasMessage(messageId: string): boolean;
  /** A published reply, a card, or a question drawn between or after the messages. */
  hasAttachment(attachmentId: string): boolean;
}

export interface JumpDestination {
  readonly kind: "message" | "attachment";
  readonly id: string;
}

function drawnIdsOf(targetId: string, messages: readonly ConversationMessage[]): readonly string[] {
  const message = messages.find((item) => item.id === targetId);
  if (message?.kind === "reference" && message.reference?.refKind === ROUTER_REPLY_REF_KIND && message.reference.refId) {
    return [
      `${CHANNEL_REPLY_PREFIX}${message.reference.refId}`,
      message.id,
      `${QUESTION_PREFIX}${message.reference.refId}`,
    ];
  }
  if (message?.kind === "reference") {
    return [message.id];
  }
  if (message?.kind === "request_card" && message.requestCard?.cardKind && message.requestCard.requestId) {
    return [requestCardAttachmentId(message.requestCard.cardKind, message.requestCard.requestId)];
  }
  if (targetId.startsWith(CHANNEL_REPLY_PREFIX) || targetId.startsWith(QUESTION_PREFIX)) {
    const refId = targetId.startsWith(CHANNEL_REPLY_PREFIX)
      ? targetId.slice(CHANNEL_REPLY_PREFIX.length)
      : targetId.slice(QUESTION_PREFIX.length);
    const refMessage = refId
      ? messages.find(
          (item) =>
            item.kind === "reference" &&
            item.reference?.refKind === ROUTER_REPLY_REF_KIND &&
            item.reference.refId === refId,
        )
      : undefined;
    if (refMessage) {
      return [targetId, refMessage.id];
    }
  }
  return [targetId];
}

/** Where a target is drawn, or null when it is not on the current page. */
export function resolveJumpDestination(targetId: string, drawn: DrawnTranscript): JumpDestination | null {
  for (const id of drawnIdsOf(targetId, drawn.loadedMessages)) {
    if (drawn.hasMessage(id)) return { kind: "message", id };
    if (drawn.hasAttachment(id)) return { kind: "attachment", id };
  }
  return null;
}
