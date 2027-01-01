import { useLayoutEffect, useState } from "react";
import type { DokodTranscriptMessage } from "../../../shared/chat/conversation";
import { hasOwnUserMessageAfter } from "../../../shared/chat/unreadAssistantReplyState";

interface UnreadRecapPlacementInput {
  readonly threadId: string;
  readonly visible: boolean;
  readonly messages: readonly DokodTranscriptMessage[];
  readonly focusedMatterByInputId?: Readonly<Record<string, string>>;
  /** Where the unread replies begin, while the unread divider shows. */
  readonly dividerMessageId: string | null;
  /** The last reply the recap covers; undefined without a recap. */
  readonly throughOrdinal: number | undefined;
  readonly unreadCount: number;
}

/**
 * The reply an UnreadRecap sits above: the first unread one, when the recap covers it. It stays there after the divider
 * is gone, so the reader can come back for the next item, until they write, close it, or leave with nothing unread.
 */
export function useUnreadRecapPlacement({
  threadId,
  visible,
  messages,
  focusedMatterByInputId,
  dividerMessageId,
  throughOrdinal,
  unreadCount,
}: UnreadRecapPlacementInput): string | null {
  const [placement, setPlacement] = useState<{ readonly threadId: string; readonly messageId: string } | null>(null);
  const messageId = placement?.threadId === threadId ? placement.messageId : null;

  useLayoutEffect(() => {
    if (!dividerMessageId || throughOrdinal === undefined) return;
    const ordinal = Number(messages.find((message) => message.id === dividerMessageId)?.ordinal);
    if (!(ordinal > 0)) return;
    if (ordinal > throughOrdinal) setPlacement(null);
    else if (messageId !== dividerMessageId) setPlacement({ threadId, messageId: dividerMessageId });
  }, [dividerMessageId, messageId, messages, threadId, throughOrdinal]);

  useLayoutEffect(() => {
    if (messageId && hasOwnUserMessageAfter(messages, threadId, messageId, focusedMatterByInputId)) setPlacement(null);
  }, [focusedMatterByInputId, messageId, messages, threadId]);

  useLayoutEffect(() => {
    if (!visible && unreadCount === 0) setPlacement(null);
  }, [unreadCount, visible]);

  return throughOrdinal === undefined ? null : messageId;
}
