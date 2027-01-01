import { conversationMessageText, isAssistantCommentary, type DokodTranscriptMessage } from "../../../shared/chat/conversation";
import { t } from "../../../i18n";
import type { GuestParticipant } from "../contract";

function hasUserMediaBlocks(message: DokodTranscriptMessage): boolean {
  return (
    message.role === "user" &&
    Array.isArray(message.input?.content) &&
    message.input.content.some(block => block.type === "image" || block.type === "file")
  );
}

/**
 * Groups the transcript by sender account. Names, ownership and avatars come
 * from the channel's participants; a sender it does not know shows as a guest.
 */
export function projectGuestTranscript(messages: readonly DokodTranscriptMessage[], known: readonly GuestParticipant[]) {
  const byId = new Map(known.map(participant => [participant.userId, participant]));
  const participants = new Map<string, { name: string; owner: boolean; avatarUrl?: string }>();
  const transcript = messages.flatMap(message => {
    const text = conversationMessageText(message) ?? "";
    const hasMedia = hasUserMediaBlocks(message);
    if (!text.trim() && !hasMedia) return [];
    if (message.role === "assistant" && message.semantics?.userVisibleAssistantResponse && !isAssistantCommentary(message)) return [message];
    if (message.role !== "user") return [];

    const id = message.input?.guestSender?.userId ?? "";
    const actorUserId = JSON.stringify(["im", id]);
    const participant = byId.get(id);
    const owner = participant?.isOwner === true;
    const name = participant?.displayName || (owner ? t("assistant.guest.ownerFallback") : t("assistant.guest.guestFallback"));
    participants.set(actorUserId, { name, owner, avatarUrl: participant?.avatarUrl || undefined });
    return [{ ...message, actorUserId }];
  });
  return { transcript, participants };
}
